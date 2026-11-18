/**
 * ============================================================================
 * 文本阅读 Session / Cursor 注册表 — 第 20 阶段 Round 2（Codex 验收修复版）
 * ============================================================================
 *
 * 管理 TextSession 与 ReadCursor 生命周期、文件身份校验、并发与原子提交基础设施。
 *
 * 主要导出:
 * - createTextSession({ resourceRef, encoding?, resolvePath? })
 * - closeTextSession(sessionId)
 * - createCursor(sessionId, { encoding })
 * - closeCursor(sessionId, cursorId)
 * - getSession / getCursor / requireCursor
 * - checkFingerprint(sessionId)          → null | FILE_CHANGED
 * - withCursorLock(sessionId, cursorId, fn)   // per-cursor 串行锁（真实异步）
 * - allocateAnchor / resolveAnchor
 * - createOperation / completeOperation / cancelOperation / getOperation
 * - openFileHandle / closeFileHandle
 * - __reset()                            // 测试专用
 *
 * v7 §2.6 / §8 要点（写死）:
 * - cursor.lockChain 为真实 Promise 链；同 cursor 串行、不同 cursor 并行
 * - closeCursor / session stale / closeTextSession 均使旧 generation 失效
 * - stale 时全部 cursor generation++ 并释放持久队列
 * - LRU 跳过存在活动 operation / indexTask / 订阅者的 session
 * - session.encoding 绝不可能是 null / 'auto'（自动检测在 createTextSession 完成）
 * ============================================================================
 */
'use strict'

const path = require('path')
const fs = require('fs')
const { normalizeEncodingName, detectBom, detectEncoding } = require('./text-encoding')
const { TEXT_SESSION_FORMATS } = require('../utils/constants')
const { getOwnerFrameId, getOwnerWebContentsId } = require('../utils/text-session-owner')

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 文件扩展名白名单（文本类，v7 §十二；单一来源 electron/utils/constants.js） */
const TEXT_EXTENSIONS = new Set(TEXT_SESSION_FORMATS)

/** 会话最大数（LRU 阈值） */
const MAX_SESSIONS = 32

/** session 空闲超时（ms，写死 30 分钟） */
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000

/** 自动编码检测的探测缓冲上限（64 KiB） */
const DETECT_PROBE_BYTES = 64 * 1024

/** 生成 ID 的计数器 */
let _idCounter = 0

// ---------------------------------------------------------------------------
// 内部状态
// ---------------------------------------------------------------------------

/** @type {Map<string, TextSession>} */
const sessions = new Map()

// ---------------------------------------------------------------------------
// 生成 ID
// ---------------------------------------------------------------------------

function genSessionId() { return `ts-${Date.now().toString(36)}-${(++_idCounter).toString(36)}` }
function genCursorId() { return `tc-${Date.now().toString(36)}-${(++_idCounter).toString(36)}` }
function genOperationId() { return `op-${Date.now().toString(36)}-${(++_idCounter).toString(36)}` }
function genAnchorId() { return ++_idCounter }

// ---------------------------------------------------------------------------
// 指纹
// ---------------------------------------------------------------------------

/** 根据 fs.Stats 构造 fingerprint（严格两键，v7 §七） */
function makeFingerprint(stat) {
  return { size: stat.size, mtimeMs: stat.mtimeMs }
}

function fingerprintEqual(a, b) {
  if (!a || !b) return false
  return a.size === b.size && a.mtimeMs === b.mtimeMs
}

// ---------------------------------------------------------------------------
// 路径解析与校验
// ---------------------------------------------------------------------------

function resolveCanonicalPath(resourceRef, resolvePath) {
  if (typeof resolvePath !== 'function') {
    const err = new Error('资源路径解析器不可用')
    err.code = 'RESOURCE_NOT_FOUND'
    throw err
  }
  const p = resolvePath(resourceRef)
  if (!p || typeof p !== 'string') {
    const err = new Error('资源路径解析失败')
    err.code = 'RESOURCE_NOT_FOUND'
    throw err
  }
  const resolved = path.resolve(p)
  const ext = path.extname(resolved).toLowerCase()
  if (!TEXT_EXTENSIONS.has(ext)) {
    const err = new Error('不支持的文件类型，请用外部程序打开')
    err.code = 'UNSUPPORTED_FILE_TYPE'
    throw err
  }
  return resolved
}

function statFile(canonicalPath) {
  let stat
  try {
    stat = fs.statSync(canonicalPath)
  } catch (e) {
    const err = new Error('文件不存在或无法读取')
    err.code = e.code === 'ENOENT' ? 'FILE_NOT_FOUND' : 'FILE_UNREADABLE'
    throw err
  }
  if (!stat.isFile()) {
    const err = new Error('路径不是常规文件')
    err.code = 'FILE_NOT_FOUND'
    throw err
  }
  return stat
}

// ---------------------------------------------------------------------------
// Session 创建（含自动编码检测）
// ---------------------------------------------------------------------------

/**
 * 创建文本 session。
 * encoding 未传或为 'auto' → 调用 R1 detectEncoding 自动检测（探测 ≤64KiB）；
 * 明确 encoding → normalizeEncodingName，无效抛 ENCODING_UNSUPPORTED。
 * 返回 { ok, sessionId, detected, encoding, confidence, candidates, fileInfo }
 */
function createTextSession(opts) {
  if (!opts || !opts.resourceRef) {
    const err = new Error('缺少 resourceRef')
    err.code = 'INVALID_INPUT'
    throw err
  }
  const { resourceRef, encoding, resolvePath } = opts

  const canonicalPath = resolveCanonicalPath(resourceRef, resolvePath)
  const stat = statFile(canonicalPath)
  const fingerprint = makeFingerprint(stat)

  // BOM 检测（只读文件头，BOM 只在文件开头处理一次）
  let bomLength = 0
  try {
    const fd = fs.openSync(canonicalPath, 'r')
    try {
      const head = Buffer.alloc(4)
      const n = fs.readSync(fd, head, 0, 4, 0)
      const bom = detectBom(head.subarray(0, n))
      if (bom) bomLength = bom.length
    } finally {
      fs.closeSync(fd)
    }
  } catch (_) { /* 读头失败则视为无 BOM */ }

  // 编码解析
  let sessionEncoding = null
  let detected = null
  let confidence = null
  let candidates = null
  if (encoding && encoding !== 'auto') {
    sessionEncoding = normalizeEncodingName(encoding)
    if (!sessionEncoding) {
      const err = new Error('不支持的编码')
      err.code = 'ENCODING_UNSUPPORTED'
      throw err
    }
    detected = sessionEncoding
  } else {
    // 自动检测：读取有限探测缓冲（≤64KiB，含 BOM），交给 R1 detectEncoding
    const probeSize = Math.min(stat.size, DETECT_PROBE_BYTES)
    const probe = Buffer.alloc(probeSize)
    if (probeSize > 0) {
      const fd = fs.openSync(canonicalPath, 'r')
      try {
        fs.readSync(fd, probe, 0, probeSize, 0)
      } finally {
        fs.closeSync(fd)
      }
    }
    const det = detectEncoding(probe)
    if (!det.ok) {
      const err = new Error('编码检测失败')
      err.code = det.code || 'DECODE_FAILED'
      throw err
    }
    sessionEncoding = det.encoding
    detected = det.encoding
    confidence = det.confidence || 'high'
    candidates = (det.candidates || []).map((c) => ({
      encoding: c.encoding,
      score: c.score,
      preview: c.preview,
    }))
  }

  // LRU 淘汰（跳过活动 session）
  if (sessions.size >= MAX_SESSIONS) {
    evictLRU()
  }

  const sessionId = genSessionId()
  /** @type {TextSession} */
  const session = {
    sessionId,
    resourceRef: Object.freeze({ resourceType: resourceRef.resourceType, resourceId: String(resourceRef.resourceId) }),
    canonicalPath,
    encoding: sessionEncoding,
    fingerprint,
    size: stat.size,
    bomLength,
    stale: false,
    closed: false,
    cursorRegistry: new Map(),
    foregroundOperations: new Map(),
    indexTask: null,
    indexSubscribers: new Map(),
    activeFileHandles: new Set(),
    anchorRegistry: new Map(),
    actionTokens: new Map(),
    lastUsedAt: Date.now(),
    createdAt: Date.now(),
  }

  sessions.set(sessionId, session)

  return {
    ok: true,
    sessionId,
    detected,
    encoding: sessionEncoding,
    confidence,
    candidates,
    fileInfo: { size: stat.size },
  }
}

// ---------------------------------------------------------------------------
// Session 查询与关闭
// ---------------------------------------------------------------------------

function getSession(sessionId) {
  const s = sessions.get(sessionId)
  if (!s) return null
  s.lastUsedAt = Date.now()
  return s
}

function requireSession(sessionId) {
  const s = getSession(sessionId)
  if (!s) {
    const err = new Error('会话不存在')
    err.code = 'SESSION_NOT_FOUND'
    throw err
  }
  if (s.closed) {
    const err = new Error('会话已关闭')
    err.code = 'SESSION_CLOSED'
    throw err
  }
  return s
}

/**
 * Session owner 隔离（Codex 验收修复，完整 fail-closed）：
 * 保存的两个 owner（frameId + webContentsId）必须都存在；
 * event 侧两个 owner 也必须都存在；
 * 两者逐项完全相等。
 * 任一缺失或不匹配 → SESSION_OWNER_MISMATCH（绝不因 undefined 跳过）。
 * 返回 session（校验通过）。
 */
function requireSessionOwner(sessionId, event) {
  const s = requireSession(sessionId)
  const ownerFrameId = s.ownerFrameId
  const ownerWebContentsId = s.ownerWebContentsId
  if (ownerFrameId === undefined || ownerWebContentsId === undefined) {
    const err = new Error('会话缺少归属标识')
    err.code = 'SESSION_OWNER_MISMATCH'
    throw err
  }
  const frameId = getOwnerFrameId(event)
  const wcId = getOwnerWebContentsId(event)
  if (frameId === undefined || wcId === undefined) {
    const err = new Error('调用来源缺少归属标识')
    err.code = 'SESSION_OWNER_MISMATCH'
    throw err
  }
  if (frameId !== ownerFrameId || wcId !== ownerWebContentsId) {
    const err = new Error('会话归属不匹配')
    err.code = 'SESSION_OWNER_MISMATCH'
    throw err
  }
  return s
}

function closeTextSession(sessionId) {
  const s = sessions.get(sessionId)
  if (!s) return { ok: false, code: 'SESSION_NOT_FOUND' }
  // generation 全部失效（旧结果不得提交）
  for (const [, cursor] of s.cursorRegistry) {
    cursor.generation += 1
    cursor.closed = true
    releaseCursorQueue(cursor)
  }
  s.cursorRegistry.clear()
  // 取消所有操作（含 FileHandle）
  for (const [, op] of s.foregroundOperations) {
    try { op.abortController && op.abortController.abort() } catch (_) { /* ignore */ }
    if (op.fh) { try { op.fh.close() } catch (_) { /* ignore */ } op.fh = null }
    if (op.fd !== null && op.fd !== undefined) {
      try { fs.closeSync(op.fd) } catch (_) { /* ignore */ }
    }
  }
  s.foregroundOperations.clear()
  // 索引与订阅
  if (s.indexTask) {
    try { s.indexTask.abortController && s.indexTask.abortController.abort() } catch (_) { /* ignore */ }
    s.indexTask = null
  }
  s.indexSubscribers.clear()
  // 文件句柄
  for (const fd of s.activeFileHandles) {
    try { fs.closeSync(fd) } catch (_) { /* ignore */ }
  }
  s.activeFileHandles.clear()
  s.anchorRegistry.clear()
  s.actionTokens.clear()
  s.closed = true
  sessions.delete(sessionId)
  return { ok: true }
}

/** 释放 cursor 的持久队列（块引用与内存） */
function releaseCursorQueue(cursor) {
  for (const block of cursor.unitQueue) {
    if (block) {
      block.byteView = null
      block.text = ''
    }
  }
  cursor.unitQueue.length = 0
  cursor.queueBudget = 0
  cursor.pendingBytes = null
}

// ---------------------------------------------------------------------------
// 指纹校验
// ---------------------------------------------------------------------------

/**
 * 重新 stat 文件，与会话 fingerprint 比较。
 * 不一致 → 标记 stale + 全部 cursor generation++ + 释放持久队列 + 签发 recoveryToken。
 * 返回 null（一致）或 { code, recoveryToken }。
 */
function checkFingerprint(sessionId) {
  const s = getSession(sessionId)
  if (!s) return { code: 'SESSION_NOT_FOUND' }
  if (s.closed) return { code: 'SESSION_CLOSED' }
  let stat
  try {
    stat = statFile(s.canonicalPath)
  } catch (e) {
    s.stale = true
    invalidateAllCursors(s)
    return { code: e.code }
  }
  const current = makeFingerprint(stat)
  if (!fingerprintEqual(current, s.fingerprint)) {
    s.stale = true
    invalidateAllCursors(s)
    const token = `rt-${Date.now().toString(36)}-${(++_idCounter).toString(36)}`
    s.actionTokens.set(token, {
      kind: 'recovery',
      ownerSessionId: sessionId,
      resourceId: null,
      oldValue: s.fingerprint,
      newValue: current,
      canonicalPath: s.canonicalPath,
      expiresAt: Date.now() + 60000,
      state: 'issued',
    })
    return { code: 'FILE_CHANGED', recoveryToken: token }
  }
  return null
}

/** stale：全部 cursor generation++ 并释放持久队列（v7 §2.6 第 6 条） */
function invalidateAllCursors(s) {
  for (const [, cursor] of s.cursorRegistry) {
    cursor.generation += 1
    releaseCursorQueue(cursor)
  }
}

function markStale(sessionId) {
  const s = getSession(sessionId)
  if (s) {
    s.stale = true
    invalidateAllCursors(s)
  }
}

// ---------------------------------------------------------------------------
// Cursor 管理
// ---------------------------------------------------------------------------

function createCursor(sessionId, opts = {}) {
  const s = requireSession(sessionId)
  if (s.stale) {
    const err = new Error('会话已过期（文件已更改）')
    err.code = 'SESSION_STALE'
    throw err
  }
  const enc = opts.encoding || s.encoding
  // cursor.encoding 绝不允许为 null / 'auto'（避免进入扫描器）
  if (enc !== 'auto' && normalizeEncodingName(enc) === null) {
    const err = new Error('编码无效')
    err.code = 'ENCODING_UNSUPPORTED'
    throw err
  }
  // seek 初始位置（anchor 定位，R3）：byteOffset/charOffset/line/column/readPos 可指定
  const seek = opts.seek && typeof opts.seek === 'object' ? opts.seek : null
  /** @type {ReadCursor} */
  const cursor = {
    cursorId: genCursorId(),
    sessionId,
    encoding: enc === 'auto' ? s.encoding : normalizeEncodingName(enc),
    generation: 0,
    byteCursor: seek ? seek.byteOffset || 0 : 0,
    charCursor: seek ? seek.charOffset || 0 : 0,
    lineCursor: seek ? seek.line || 0 : 0,
    columnCursor: seek ? seek.column || 0 : 0,
    readPos: seek && typeof seek.readPos === 'number' ? seek.readPos : s.bomLength || 0,
    pendingBytes: null,
    unitQueue: [],
    queueBudget: 0,
    pendingCR: null,
    lockChain: Promise.resolve(),
    headUnitIndex: 0,
    headBlockIndex: 0,
    closed: false,
    lastAnchorRef: null,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
  }
  if (!cursor.encoding) {
    const err = new Error('会话编码不可用，无法创建 cursor')
    err.code = 'ENCODING_UNSUPPORTED'
    throw err
  }
  s.cursorRegistry.set(cursor.cursorId, cursor)
  s.lastUsedAt = Date.now()
  return { ok: true, cursorId: cursor.cursorId, sessionId }
}

function getCursor(sessionId, cursorId) {
  const s = getSession(sessionId)
  if (!s) return null
  return s.cursorRegistry.get(cursorId) || null
}

function requireCursor(sessionId, cursorId) {
  const s = requireSession(sessionId)
  const c = s.cursorRegistry.get(cursorId)
  if (!c) {
    const err = new Error('cursor 不存在')
    err.code = 'CURSOR_NOT_FOUND'
    throw err
  }
  if (c.closed) {
    const err = new Error('cursor 已关闭')
    err.code = 'CURSOR_STALE'
    throw err
  }
  c.lastUsedAt = Date.now()
  return { session: s, cursor: c }
}

function closeCursor(sessionId, cursorId) {
  const s = sessions.get(sessionId)
  if (!s) return { ok: false, code: 'SESSION_NOT_FOUND' }
  const c = s.cursorRegistry.get(cursorId)
  if (!c) return { ok: false, code: 'CURSOR_NOT_FOUND' }
  // generation++ 使旧结果失效（v7 §2.6 第 6 条）
  c.generation += 1
  c.closed = true
  releaseCursorQueue(c)
  s.cursorRegistry.delete(cursorId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// per-cursor 串行锁（真实异步 lockChain）
// ---------------------------------------------------------------------------

/**
 * 通过 cursor.lockChain 串行执行 fn。
 * 同一 cursor 的后续调用排队；不同 cursor 的锁互不相关（并行）。
 * 链上任何失败不会破坏锁（catch 吞掉，链继续可用）。
 */
function withCursorLock(sessionId, cursorId, fn) {
  // async 包装：requireCursor 的同步错误也以 rejection 形式返回（rejects 可捕获）
  return (async () => {
    const { cursor } = requireCursor(sessionId, cursorId)
    const prev = cursor.lockChain
    const next = prev.then(
      () => fn(),
      () => fn()
    )
    // 失败后链仍可继续（下一调用从 resolved 状态开始）
    cursor.lockChain = next.then(
      () => undefined,
      () => undefined
    )
    return next
  })()
}

// ---------------------------------------------------------------------------
// Anchor 管理
// ---------------------------------------------------------------------------

function allocateAnchor(sessionId, anchorData) {
  const s = requireSession(sessionId)
  const anchorId = genAnchorId()
  s.anchorRegistry.set(anchorId, { anchorId, sessionId, ...anchorData })
  return { anchorId }
}

function resolveAnchor(sessionId, anchorId) {
  const s = getSession(sessionId)
  if (!s || !s.anchorRegistry) return null
  return s.anchorRegistry.get(anchorId) || null
}

// ---------------------------------------------------------------------------
// Operation 管理
// ---------------------------------------------------------------------------

function createOperation(sessionId, opId, opType) {
  const s = requireSession(sessionId)
  // 方案 A（写死）：重复 operationId 直接拒绝，绝不覆盖旧对象——
  // 旧异步任务可能仍在运行，覆盖会使其通过 tryCommit 提交（身份替换漏洞）。
  if (s.foregroundOperations.has(opId)) {
    const err = new Error('operationId 已存在')
    err.code = 'INVALID_INPUT'
    throw err
  }
  const ac = new AbortController()
  const op = {
    opId,
    identity: genOperationId(), // 不可复用的内部 identity/token
    type: opType,
    abortController: ac,
    staging: null,
    fd: null,
    fh: null,
    cancelled: false,
    createdAt: Date.now(),
  }
  s.foregroundOperations.set(opId, op)
  return op
}

function getOperation(sessionId, opId) {
  const s = getSession(sessionId)
  if (!s) return null
  return s.foregroundOperations.get(opId) || null
}

/**
 * 完成（清理）操作。identity 强制检查（Codex 验收修复，写死）：
 *
 * 1. expectedOperation 缺失/null/不是合法 operation 对象 → 抛 INVALID_INPUT，
 *    不得删除任何操作（禁止无条件删除，防止旧 finally 误删新操作）。
 * 2. 仅当 session 存在且 foregroundOperations.get(opId) === expectedOperation 且
 *    expectedOperation.opId === opId 且 expectedOperation.identity 存在时删除。
 * 3. 身份不匹配 → 返回 false，不得删除。
 * 4. 成功删除 → 返回 true。
 *
 * 调用方必须传入 createOperation 返回的真实对象；禁止两参数调用。
 */
function completeOperation(sessionId, opId, expectedOperation) {
  // 强制必传 expectedOperation（缺失/null/非对象 → 拒绝，防止无条件删除）
  if (!expectedOperation || typeof expectedOperation !== 'object') {
    const err = new Error('completeOperation 必须传入 operation 对象（缺 expectedOperation 不得删除）')
    err.code = 'INVALID_INPUT'
    throw err
  }
  if (expectedOperation.opId !== opId || !expectedOperation.identity) {
    return false // 身份不匹配
  }
  const s = sessions.get(sessionId)
  if (!s) return false
  if (s.foregroundOperations.get(opId) !== expectedOperation) {
    return false // 已被替换或移除
  }
  s.foregroundOperations.delete(opId)
  return true
}

function cancelOperation(sessionId, opId) {
  const s = sessions.get(sessionId)
  if (!s) return
  const op = s.foregroundOperations.get(opId)
  if (op) {
    try { op.abortController.abort() } catch (_) { /* ignore */ }
    // 不在此关闭 fh/fd：操作可能在读取中，由操作自身 finally 关闭，
    // 避免把进行中的操作错误地变成 FILE_UNREADABLE（应抛 READ_CANCELLED）。
    op.cancelled = true
  }
}

// ---------------------------------------------------------------------------
// LRU 淘汰
// ---------------------------------------------------------------------------

/** LRU：跳过存在活动 operation / indexTask / 订阅者的 session（v7 §8） */
function evictLRU() {
  let oldest = null
  let oldestTime = Infinity
  for (const [, s] of sessions) {
    if (s.closed) continue
    if (s.foregroundOperations.size > 0) continue
    if (s.indexTask) continue
    if (s.indexSubscribers.size > 0) continue
    if (s.lastUsedAt < oldestTime) {
      oldest = s
      oldestTime = s.lastUsedAt
    }
  }
  if (oldest) closeTextSession(oldest.sessionId)
}

// ---------------------------------------------------------------------------
// 文件句柄管理（同步 fd 与异步 FileHandle）
// ---------------------------------------------------------------------------

function openFileHandle(sessionId) {
  const s = requireSession(sessionId)
  let fd
  try {
    fd = fs.openSync(s.canonicalPath, 'r')
  } catch (e) {
    const code = e.code === 'ENOENT' ? 'FILE_NOT_FOUND' : 'FILE_UNREADABLE'
    const err = new Error(code === 'FILE_NOT_FOUND' ? '文件不存在或无法读取' : '文件无法读取')
    err.code = code
    throw err
  }
  s.activeFileHandles.add(fd)
  return fd
}

function closeFileHandle(sessionId, fd) {
  const s = sessions.get(sessionId)
  if (s) s.activeFileHandles.delete(fd)
  try { fs.closeSync(fd) } catch (_) { /* ignore */ }
}

/** 异步打开（返回 FileHandle）；op.fh 记录以便取消时关闭 */
async function openFileHandleAsync(sessionId, op) {
  const s = requireSession(sessionId)
  let fh
  try {
    fh = await fs.promises.open(s.canonicalPath, 'r')
  } catch (e) {
    const code = e.code === 'ENOENT' ? 'FILE_NOT_FOUND' : 'FILE_UNREADABLE'
    const err = new Error(code === 'FILE_NOT_FOUND' ? '文件不存在或无法读取' : '文件无法读取')
    err.code = code
    throw err
  }
  if (op) op.fh = fh
  return fh
}

async function closeFileHandleAsync(op) {
  if (op && op.fh) {
    try { await op.fh.close() } catch (_) { /* ignore */ }
    op.fh = null
  }
}

// ---------------------------------------------------------------------------
// 测试专用
// ---------------------------------------------------------------------------

function __reset() {
  for (const [, s] of sessions) {
    for (const [, c] of s.cursorRegistry) {
      releaseCursorQueue(c)
    }
    s.cursorRegistry.clear()
    for (const [, op] of s.foregroundOperations) {
      if (op.fh) { try { op.fh.close() } catch (_) { /* ignore */ } }
      if (op.fd !== null && op.fd !== undefined) {
        try { fs.closeSync(op.fd) } catch (_) { /* ignore */ }
      }
    }
    s.foregroundOperations.clear()
    for (const fd of s.activeFileHandles) {
      try { fs.closeSync(fd) } catch (_) { /* ignore */ }
    }
    s.activeFileHandles.clear()
    if (s.indexTask) s.indexTask = null
    s.indexSubscribers.clear()
  }
  sessions.clear()
  _idCounter = 0
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

module.exports = {
  TEXT_EXTENSIONS,
  MAX_SESSIONS,
  SESSION_IDLE_TIMEOUT_MS,
  DETECT_PROBE_BYTES,
  createTextSession,
  closeTextSession,
  getSession,
  requireSession,
  requireSessionOwner,
  checkFingerprint,
  markStale,
  invalidateAllCursors,
  makeFingerprint,
  fingerprintEqual,
  createCursor,
  closeCursor,
  getCursor,
  requireCursor,
  withCursorLock,
  allocateAnchor,
  resolveAnchor,
  createOperation,
  completeOperation,
  cancelOperation,
  getOperation,
  openFileHandle,
  closeFileHandle,
  openFileHandleAsync,
  closeFileHandleAsync,
  statFile,
  resolveCanonicalPath,
  releaseCursorQueue,
  genSessionId,
  genCursorId,
  genOperationId,
  genAnchorId,
  __reset,
}
