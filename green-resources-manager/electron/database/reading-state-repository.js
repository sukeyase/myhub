/**
 * ============================================================================
 * 阅读状态 Repository — 第 20 阶段 Round 3（Codex 验收修复版）
 * ============================================================================
 *
 * 只对 novel 表执行 UPDATE 语义（单 IMMEDIATE 事务）：
 * - 不 INSERT OR REPLACE、不创建不存在的资源
 * - 不覆盖收藏、Tag、归属、StorageBinding 或其他元数据（只改阅读状态 8 键）
 *
 * Codex 验收修复（2026-08-05）：
 * 1. 完整 expectedOldState CAS：8 字段统一严格比较（compareState8），
 *    不再只比较 fingerprint/encoding；修复 file-change-recovery 永假条件。
 * 2. 事务 COMMIT 与内存副作用顺序：事务回调内只读/校验/reserve/计算/UPDATE，
 *    返回 postCommit 描述；COMMIT 成功后才 consumeToken / 写幂等缓存 / closeSession；
 *    COMMIT 失败 → reserved 回 issued、不写缓存、不关 session、DB 不变。
 * 3. per-resource 串行队列（resourceChains 真正使用）：同 resourceId 严格串行，
 *    不同 resourceId 并行；成功/失败路径都清理链，不形成 rejected chain。
 * 4. fingerprint 的 size/mtimeMs 必须是有限非负数；非法输入不静默转 0（返回 null）。
 * 5. 测试环境未注入数据库工厂时抛 TEST_DB_NOT_CONFIGURED（fail-closed）。
 * ============================================================================
 */
'use strict'

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const NUMERIC_FIELDS = ['readProgress', 'currentPage', 'currentChapter', 'readTime', 'totalWords', 'totalChars']

const MODES = new Set(['bootstrap', 'normal-progress', 'explicit-reset', 'file-change-recovery', 'explicit-encoding-change'])
const RECOVERY_ACTIONS = new Set(['reset', 'keep-percentage'])
const ENCODINGS = new Set(['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis', 'auto'])

/** token TTL（ms，写死 60s） */
const TOKEN_TTL_MS = 60 * 1000

/** 数值字段上限 */
const FIELD_LIMITS = {
  readProgress: 100,
  currentPage: 100000000,
  currentChapter: 100000000,
  readTime: 1000000000,
  totalWords: 1000000000,
  totalChars: 1000000000,
}

/** 幂等缓存（resourceId:sourceOpId → 最终响应）；仅 COMMIT 成功后写入 */
const idempotencyCache = new Map()

/** per-resource 串行链（真正使用） */
const resourceChains = new Map()

// ---------------------------------------------------------------------------
// 数据库工厂（fail-closed）
// ---------------------------------------------------------------------------

let dbFactory = null

function __setDbFactory(factory) {
  dbFactory = typeof factory === 'function' ? factory : null
}

function __resetDbFactory() {
  dbFactory = null
}

/** 测试专用：清空幂等缓存与串行链 */
function __reset() {
  idempotencyCache.clear()
  resourceChains.clear()
}

function getDb() {
  if (!dbFactory) {
    const err = new Error('测试环境未注入数据库工厂')
    err.code = 'TEST_DB_NOT_CONFIGURED'
    throw err
  }
  return dbFactory()
}

// ---------------------------------------------------------------------------
// 消毒工具
// ---------------------------------------------------------------------------

function sanitizeNumber(key, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  const limit = FIELD_LIMITS[key]
  if (limit !== undefined && value > limit) return limit
  return Math.floor(value)
}

function sanitizeEncoding(value) {
  if (typeof value === 'string' && ENCODINGS.has(value)) return value
  return 'auto'
}

/**
 * fingerprint 消毒：严格 {size, mtimeMs} 或 null。
 * size/mtimeMs 必须有限非负数；非法输入不静默转 0，整个 fingerprint 返回 null。
 */
function sanitizeFingerprint(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Object.keys(value)
  if (keys.length !== 2 || !('size' in value) || !('mtimeMs' in value)) return null
  const size = value.size
  const mtimeMs = value.mtimeMs
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return null
  if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs) || mtimeMs < 0) return null
  return { size, mtimeMs }
}

/** 完整状态（恰好 8 键）消毒 */
function sanitizeState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    readProgress: sanitizeNumber('readProgress', src.readProgress),
    currentPage: sanitizeNumber('currentPage', src.currentPage),
    currentChapter: sanitizeNumber('currentChapter', src.currentChapter),
    readTime: sanitizeNumber('readTime', src.readTime),
    totalWords: sanitizeNumber('totalWords', src.totalWords),
    totalChars: sanitizeNumber('totalChars', src.totalChars),
    encoding: sanitizeEncoding(src.encoding),
    textFileFingerprint: sanitizeFingerprint(src.textFileFingerprint),
  }
}

/** fingerprint 相等（null==null 视为相等） */
function fingerprintEqual(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined
  if (b === null || b === undefined) return false
  return a.size === b.size && a.mtimeMs === b.mtimeMs
}

/**
 * 完整 8 字段严格比较（Codex 验收修复：统一 CAS，不只看 fingerprint/encoding）。
 */
function compareState8(a, b) {
  if (!a || !b) return false
  for (const key of NUMERIC_FIELDS) {
    if (a[key] !== b[key]) return false
  }
  if (a.encoding !== b.encoding) return false
  return fingerprintEqual(a.textFileFingerprint, b.textFileFingerprint)
}

/** expectedOldState 校验：恰好 8 键且类型正确（fingerprint 允许 null，非法 → false） */
function validateExpectedOldState(expected) {
  if (typeof expected !== 'object' || expected === null || Array.isArray(expected)) return false
  const keys = Object.keys(expected)
  if (keys.length !== 8) return false
  for (const key of NUMERIC_FIELDS) {
    if (!(key in expected)) return false
    if (typeof expected[key] !== 'number' || !Number.isFinite(expected[key]) || expected[key] < 0) return false
  }
  if (typeof expected.encoding !== 'string' || !ENCODINGS.has(expected.encoding)) return false
  const fp = expected.textFileFingerprint
  if (fp === null || fp === undefined) {
    return fp === null // null 合法；undefined 拒绝
  }
  if (typeof fp !== 'object' || Array.isArray(fp)) return false
  const fpKeys = Object.keys(fp)
  if (fpKeys.length !== 2 || !('size' in fp) || !('mtimeMs' in fp)) return false
  if (typeof fp.size !== 'number' || !Number.isFinite(fp.size) || fp.size < 0) return false
  if (typeof fp.mtimeMs !== 'number' || !Number.isFinite(fp.mtimeMs) || fp.mtimeMs < 0) return false
  return true
}

/** 输入校验（§10.2 写死） */
function validateInput(input) {
  if (!input || typeof input !== 'object') return { ok: false, code: 'INVALID_INPUT' }
  if (typeof input.resourceId !== 'string' || input.resourceId === '') return { ok: false, code: 'INVALID_INPUT' }
  if (typeof input.sessionId !== 'string' || input.sessionId === '') return { ok: false, code: 'INVALID_INPUT' }
  if (typeof input.mode !== 'string' || !MODES.has(input.mode)) return { ok: false, code: 'INVALID_INPUT' }
  if (typeof input.sourceOpId !== 'string' || input.sourceOpId === '') return { ok: false, code: 'INVALID_INPUT' }

  if (!validateExpectedOldState(input.expectedOldState)) return { ok: false, code: 'INVALID_INPUT' }

  const patch = input.patch && typeof input.patch === 'object' ? input.patch : {}
  const patchKeys = Object.keys(patch)
  for (const key of patchKeys) {
    if (!NUMERIC_FIELDS.includes(key)) return { ok: false, code: 'INVALID_INPUT' }
    if (typeof patch[key] !== 'number' || !Number.isFinite(patch[key]) || patch[key] < 0) return { ok: false, code: 'INVALID_INPUT' }
  }
  if (input.mode === 'file-change-recovery' && 'readProgress' in patch) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  if (input.mode === 'explicit-reset') {
    if (input.reset !== true) return { ok: false, code: 'INVALID_INPUT' }
  } else if (input.reset !== undefined) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  if (input.resumeAnchorId !== undefined && (input.mode !== 'normal-progress' || !Number.isSafeInteger(input.resumeAnchorId) || input.resumeAnchorId < 0)) return { ok: false, code: 'INVALID_INPUT' }

  const hasRecovery = input.recoveryToken !== undefined
  const hasEncoding = input.encodingChangeToken !== undefined
  if (hasRecovery && hasEncoding) return { ok: false, code: 'INVALID_INPUT' }

  if (input.mode === 'file-change-recovery') {
    if (!hasRecovery || typeof input.recoveryToken !== 'string') return { ok: false, code: 'INVALID_INPUT' }
    if (typeof input.recoveryAction !== 'string' || !RECOVERY_ACTIONS.has(input.recoveryAction)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
  } else if (hasRecovery || input.recoveryAction !== undefined) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  if (input.mode === 'explicit-encoding-change') {
    if (!hasEncoding || typeof input.encodingChangeToken !== 'string') return { ok: false, code: 'INVALID_INPUT' }
  } else if (hasEncoding) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  return { ok: true }
}

// ---------------------------------------------------------------------------
// token 状态机（§10.4）
// ---------------------------------------------------------------------------

/**
 * 领取 token：issued && 未过期 && owner/session/resource/canonicalPath 精确匹配 → reserved。
 * owner 校验（Codex 修复）：token 绑定的 ownerFrameId/ownerWebContentsId 存在时，
 * context 对应值缺失或不同 → 拒绝；绝不放行绑定 token。
 */
function claimToken(context, tokenValue, expectedKind) {
  const store = context && context.tokenStore
  if (!store) return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  const token = store.get(tokenValue)
  if (!token) return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  if (token.kind !== expectedKind) return { ok: false, code: 'INVALID_INPUT' }
  if (token.state !== 'issued') {
    return { ok: false, code: token.state === 'reserved' ? 'TOKEN_RESERVED' : 'RECOVERY_TOKEN_INVALID' }
  }
  if (token.expiresAt && token.expiresAt < Date.now()) {
    return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  }
  if (token.ownerSessionId !== context.sessionId) {
    return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  }
  // owner 精确校验：token 绑定值存在时，context 缺失或不同 → 拒绝
  if (token.ownerFrameId !== undefined) {
    if (context.ownerFrameId === undefined || context.ownerFrameId !== token.ownerFrameId) {
      return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
    }
  }
  if (token.ownerWebContentsId !== undefined) {
    if (context.ownerWebContentsId === undefined || context.ownerWebContentsId !== token.ownerWebContentsId) {
      return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
    }
  }
  if (token.resourceId !== undefined && String(token.resourceId) !== String(context.resourceId)) {
    return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  }
  if (token.canonicalPath && context.canonicalPath && token.canonicalPath !== context.canonicalPath) {
    return { ok: false, code: expectedKind === 'recovery' ? 'RECOVERY_TOKEN_INVALID' : 'ENCODING_CHANGE_TOKEN_INVALID' }
  }
  token.state = 'reserved'
  return { ok: true, token }
}

/** 释放 reserved → issued（事务失败回退） */
function releaseToken(store, tokenValue) {
  if (!store || tokenValue === undefined) return
  const token = store.get(tokenValue)
  if (token && token.state === 'reserved') token.state = 'issued'
}

/** COMMIT 成功后 → consumed */
function consumeToken(store, tokenValue) {
  if (!store || tokenValue === undefined) return
  const token = store.get(tokenValue)
  if (token && token.state === 'reserved') token.state = 'consumed'
}

// ---------------------------------------------------------------------------
// 五模式矩阵（§10.3，完整 CAS 修复版）
// ---------------------------------------------------------------------------

/**
 * 模式分支。返回 { ok, state, postCommit } 或 { ok:false, code, currentState?, recoveryToken? }。
 * 完整 CAS：除模式允许的字段外，其余旧状态必须与数据库严格一致。
 */
function applyMode(input, cur, expected, session, context, token) {
  const patch = input.patch || {}
  const fingerprint = session ? session.fingerprint : null
  const sessionEncoding = session ? session.encoding : null
  const fpConflict = () => ({ ok: false, code: 'READING_STATE_CONFLICT', currentState: cur })
  const encConflict = () => ({ ok: false, code: 'ENCODING_CHANGED', currentState: cur })

  switch (input.mode) {
    case 'bootstrap': {
      // 并发语义：DB fingerprint 必须 null
      if (cur.textFileFingerprint !== null) return fpConflict()
      // 完整 CAS：expected 8 字段与 DB 当前一致（首读快照）
      if (!compareState8(cur, expected)) return fpConflict()
      // 提交前重新 stat 验证 session 未变化
      if (context && typeof context.statFile === 'function') {
        let stat
        try {
          stat = context.statFile()
        } catch (_) {
          return { ok: false, code: 'FILE_CHANGED' }
        }
        const currentFp = { size: stat.size, mtimeMs: stat.mtimeMs }
        if (!fingerprint || !fingerprintEqual(currentFp, fingerprint)) {
          return { ok: false, code: 'FILE_CHANGED' }
        }
      }
      const next = { ...cur }
      next.textFileFingerprint = fingerprint
      next.encoding = sessionEncoding || 'auto'
      for (const key of NUMERIC_FIELDS) {
        if (key in patch) next[key] = sanitizeNumber(key, patch[key])
      }
      return { ok: true, state: next }
    }

    case 'normal-progress': {
      // 完整 8 字段 CAS：DB === expected
      if (!compareState8(cur, expected)) {
        // fingerprint 相同但 encoding 不同 → ENCODING_CHANGED
        if (fingerprintEqual(cur.textFileFingerprint, expected.textFileFingerprint) && cur.encoding !== expected.encoding) {
          return encConflict()
        }
        return fpConflict()
      }
      // session 一致（fingerprint/encoding）
      if (fingerprint && !fingerprintEqual(cur.textFileFingerprint, fingerprint)) return fpConflict()
      if (sessionEncoding && cur.encoding !== sessionEncoding) return encConflict()
      const next = { ...cur }
      if ('readProgress' in patch) {
        next.readProgress = Math.max(cur.readProgress, sanitizeNumber('readProgress', patch.readProgress))
      }
      for (const key of NUMERIC_FIELDS) {
        if (key === 'readProgress') continue
        if (key in patch) next[key] = sanitizeNumber(key, patch[key])
      }
      return { ok: true, state: next }
    }

    case 'explicit-reset': {
      // 完整 8 字段 CAS：DB === expected（绝不让过期窗口清零新进度）
      if (!compareState8(cur, expected)) {
        if (fingerprintEqual(cur.textFileFingerprint, expected.textFileFingerprint) && cur.encoding !== expected.encoding) {
          return encConflict()
        }
        return fpConflict()
      }
      if (fingerprint && !fingerprintEqual(cur.textFileFingerprint, fingerprint)) return fpConflict()
      if (sessionEncoding && cur.encoding !== sessionEncoding) return encConflict()
      const next = { ...cur }
      next.readProgress = 0
      for (const key of NUMERIC_FIELDS) {
        if (key === 'readProgress') continue
        if (key in patch) next[key] = sanitizeNumber(key, patch[key])
      }
      return { ok: true, state: next }
    }

    case 'file-change-recovery': {
      // 事务受控流程中重新 stat === token.newValue
      if (context && typeof context.statFile === 'function') {
        let stat
        try {
          stat = context.statFile()
        } catch (_) {
          const newToken = issueNewToken(context, token)
          return { ok: false, code: 'FILE_CHANGED', recoveryToken: newToken }
        }
        const currentFp = { size: stat.size, mtimeMs: stat.mtimeMs }
        if (!fingerprintEqual(currentFp, token.newValue)) {
          const newToken = issueNewToken(context, token)
          return { ok: false, code: 'FILE_CHANGED', recoveryToken: newToken }
        }
      }
      // DB fingerprint === token.oldValue
      if (!fingerprintEqual(cur.textFileFingerprint, token.oldValue)) return fpConflict()
      // expectedOldState fingerprint === token.oldValue
      if (!fingerprintEqual(expected.textFileFingerprint, token.oldValue)) {
        return { ok: false, code: 'INVALID_INPUT' }
      }
      // 其余 7 字段（数值 + encoding）：expected 必须与 DB 严格一致（修复永假条件）
      for (const key of NUMERIC_FIELDS) {
        if (cur[key] !== expected[key]) return fpConflict()
      }
      if (cur.encoding !== expected.encoding) return encConflict()
      const next = { ...cur }
      if (input.recoveryAction === 'reset') {
        next.readProgress = 0
      } else {
        next.readProgress = cur.readProgress // keep-percentage
      }
      next.textFileFingerprint = token.newValue
      for (const key of NUMERIC_FIELDS) {
        if (key === 'readProgress') continue
        if (key in patch) next[key] = sanitizeNumber(key, patch[key])
      }
      return { ok: true, state: next }
    }

    case 'explicit-encoding-change': {
      // 除 encoding 外其余 7 字段必须与 DB 严格一致（fingerprint 完全不变）
      for (const key of NUMERIC_FIELDS) {
        if (cur[key] !== expected[key]) return fpConflict()
      }
      if (!fingerprintEqual(cur.textFileFingerprint, expected.textFileFingerprint)) return fpConflict()
      if (fingerprint && !fingerprintEqual(cur.textFileFingerprint, fingerprint)) return fpConflict()
      // 只允许 old encoding → token.newValue
      if (cur.encoding !== token.oldValue) {
        return { ok: false, code: 'ENCODING_CHANGE_TOKEN_INVALID' }
      }
      const next = { ...cur }
      next.encoding = token.newValue
      if ('readProgress' in patch) {
        next.readProgress = Math.max(cur.readProgress, sanitizeNumber('readProgress', patch.readProgress))
      }
      for (const key of NUMERIC_FIELDS) {
        if (key === 'readProgress') continue
        if (key in patch) next[key] = sanitizeNumber(key, patch[key])
      }
      return { ok: true, state: next }
    }

    default:
      return { ok: false, code: 'INVALID_INPUT' }
  }
}

/** 文件再次变化：旧 token 失效（删除）并签发新 token */
function issueNewToken(context, oldToken) {
  const store = context.tokenStore
  if (store && oldToken) {
    for (const [k, v] of store) {
      if (v === oldToken) store.delete(k)
    }
  }
  if (!context || typeof context.statFile !== 'function') return undefined
  let stat
  try {
    stat = context.statFile()
  } catch (_) {
    return undefined
  }
  const newFp = { size: stat.size, mtimeMs: stat.mtimeMs }
  const tokenValue = `rt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const newToken = {
    kind: 'recovery',
    ownerSessionId: context.sessionId,
    ownerFrameId: context.ownerFrameId,
    ownerWebContentsId: context.ownerWebContentsId,
    resourceId: context.resourceId,
    oldValue: oldToken ? oldToken.oldValue : null,
    newValue: newFp,
    canonicalPath: context.canonicalPath,
    expiresAt: Date.now() + TOKEN_TTL_MS,
    state: 'issued',
  }
  if (store) store.set(tokenValue, newToken)
  return tokenValue
}

// ---------------------------------------------------------------------------
// 事务执行（副作用顺序修复版）
// ---------------------------------------------------------------------------

/** 测试钩子：COMMIT 前调用；抛错即模拟 COMMIT 失败 */
let beforeCommitHook = null
function __setBeforeCommitHook(fn) { beforeCommitHook = fn }

/**
 * 事务执行体。返回 { ok, response, postCommit } 或 { ok:false, code, ... }。
 * 事务回调内只读/校验/reserve/计算/UPDATE；COMMIT 成功后才执行内存副作用。
 */
function executeTransaction(db, input, context) {
  const resourceId = input.resourceId
  // 1. 读取
  const row = db.prepare('SELECT jsonData FROM novel WHERE id = ?').get(resourceId)
  if (!row) {
    return { ok: false, code: 'RESOURCE_NOT_FOUND' }
  }
  let raw
  try {
    raw = JSON.parse(row.jsonData)
  } catch (_) {
    raw = {}
  }
  const cur = sanitizeState(raw)

  // 2. token 领取（reserve）
  let token = null
  if (input.mode === 'file-change-recovery') {
    const claimed = claimToken(context, input.recoveryToken, 'recovery')
    if (!claimed.ok) return { ok: false, code: claimed.code, currentState: cur }
    token = claimed.token
  } else if (input.mode === 'explicit-encoding-change') {
    const claimed = claimToken(context, input.encodingChangeToken, 'encoding-change')
    if (!claimed.ok) return { ok: false, code: claimed.code, currentState: cur }
    token = claimed.token
  }

  // 3. 模式矩阵
  const result = applyMode(input, cur, input.expectedOldState, context.session, context, token)
  if (!result.ok) {
    if (token) releaseToken(context.tokenStore, input.mode === 'file-change-recovery' ? input.recoveryToken : input.encodingChangeToken)
    return result
  }

  // 4. 合并（只改阅读状态 8 键）
  const nextRaw = { ...raw, ...result.state }
  // Bookmark is separate from the eight-field high-water/CAS state. Only a
  // validated session anchor may set it; recovery invalidates old coordinates.
  if (input.resumeAnchorId !== undefined) {
    const anchor = context.resumeAnchor
    if (!anchor || !['byteOffset', 'charOffset', 'line', 'column'].every(key => Number.isSafeInteger(anchor[key]) && anchor[key] >= 0)) return { ok: false, code: 'INVALID_INPUT' }
    nextRaw.textResumeAnchor = { ...anchor }
  } else if (input.mode !== 'normal-progress') {
    delete nextRaw.textResumeAnchor
  }
  const jsonData = JSON.stringify(nextRaw)
  const timestamp = new Date().toISOString()

  // 5. UPDATE 语义
  db.prepare('UPDATE novel SET jsonData = ?, timestamp = ? WHERE id = ?').run(jsonData, timestamp, resourceId)

  // 6. 返回 postCommit 描述（COMMIT 成功后执行）
  return {
    ok: true,
    state: result.state,
    postCommit: {
      mode: input.mode,
      tokenValue: input.mode === 'file-change-recovery' ? input.recoveryToken
        : input.mode === 'explicit-encoding-change' ? input.encodingChangeToken
        : undefined,
      idemKey: `${resourceId}:${input.sourceOpId}`,
      response: { ok: true, state: result.state },
      closeSession: input.mode === 'file-change-recovery',
    },
  }
}

/**
 * 更新阅读状态（async：per-resource 串行）。
 */
function updateNovelReadingState(input, context) {
  const validated = validateInput(input)
  if (!validated.ok) return Promise.resolve({ ok: false, code: validated.code })

  const resourceId = input.resourceId
  const idemKey = `${resourceId}:${input.sourceOpId}`

  return withResourceChain(resourceId, () => {
    if (idempotencyCache.has(idemKey)) {
      return Promise.resolve(idempotencyCache.get(idemKey))
    }
    let db = null
    try {
      db = getDb()
      // 单 IMMEDIATE 事务（手动 BEGIN IMMEDIATE ... COMMIT）
      db.exec('BEGIN IMMEDIATE')
      let outcome
      try {
        outcome = executeTransaction(db, input, context)
        // 模拟 COMMIT 抛错钩子（测试专用）
        if (beforeCommitHook) beforeCommitHook()
        db.exec('COMMIT')
      } catch (txErr) {
        // ROLLBACK：reserved → issued；不写缓存；不关 session
        try { db.exec('ROLLBACK') } catch (_) { /* ignore */ }
        if (context && context.tokenStore && outcome && outcome.postCommit && outcome.postCommit.tokenValue !== undefined) {
          releaseToken(context.tokenStore, outcome.postCommit.tokenValue)
        } else if (context && context.tokenStore) {
          if (input.mode === 'file-change-recovery') releaseToken(context.tokenStore, input.recoveryToken)
          if (input.mode === 'explicit-encoding-change') releaseToken(context.tokenStore, input.encodingChangeToken)
        }
        if (txErr && txErr.code) return { ok: false, code: txErr.code }
        return { ok: false, code: 'INTERNAL' }
      }
      // COMMIT 失败（事务内异常已回滚）→ 同 ROLLBACK 路径
      if (!outcome.ok) {
        // 校验/模式失败（未提交）：token 已在 applyMode 失败路径释放
        return outcome
      }
      // COMMIT 成功 → 内存副作用
      const pc = outcome.postCommit
      if (pc) {
        if (pc.tokenValue !== undefined) consumeToken(context.tokenStore, pc.tokenValue)
        idempotencyCache.set(pc.idemKey, pc.response)
        if (pc.closeSession && context && typeof context.closeSession === 'function') {
          try { context.closeSession(context.sessionId) } catch (_) { /* ignore */ }
        }
      }
      return pc.response
    } catch (err) {
      // 打开/预备阶段失败
      if (context && context.tokenStore) {
        if (input.mode === 'file-change-recovery') releaseToken(context.tokenStore, input.recoveryToken)
        if (input.mode === 'explicit-encoding-change') releaseToken(context.tokenStore, input.encodingChangeToken)
      }
      if (err && err.code) return { ok: false, code: err.code }
      return { ok: false, code: 'INTERNAL' }
    } finally {
      if (db) {
        try { db.close() } catch (_) { /* ignore */ }
      }
    }
  })
}

/**
 * 同资源串行（不同资源并行）；成功/失败路径都清理链。
 * result：执行结果 Promise（返回给调用方）；
 * tail：队列尾 Promise（存入 Map，catch 吞掉使链不 rejected）；
 * 清理时与存入的同一个 tail 引用比较（Codex 修复：之前比较 next ≠ 存入的 tail，永不清除）。
 */
function withResourceChain(resourceId, fn) {
  const prev = resourceChains.get(resourceId) || Promise.resolve()
  const result = prev.then(fn, fn) // 前序失败也继续执行（fn 在 rejected 分支同样运行）
  const tail = result.then(
    () => undefined,
    () => undefined
  )
  resourceChains.set(resourceId, tail)
  tail.finally(() => {
    if (resourceChains.get(resourceId) === tail) resourceChains.delete(resourceId)
  }).catch(() => { /* 防止 unhandled rejection */ })
  return result
}

/** 只读测试钩子：当前串行链条目数（仅用于验证清理；不修改内部 Map） */
function __getResourceChainCount() {
  return resourceChains.size
}

/**
 * 读取阅读状态（不存在资源 → RESOURCE_NOT_FOUND）。
 */
function getNovelReadingState(resourceId) {
  let db = null
  try {
    db = getDb()
    const row = db.prepare('SELECT jsonData FROM novel WHERE id = ?').get(String(resourceId))
    if (!row) return { ok: false, code: 'RESOURCE_NOT_FOUND' }
    let raw
    try {
      raw = JSON.parse(row.jsonData)
    } catch (_) {
      raw = {}
    }
    const resumeCharOffset = raw.textResumeAnchor && Number.isSafeInteger(raw.textResumeAnchor.charOffset) && raw.textResumeAnchor.charOffset >= 0
      ? raw.textResumeAnchor.charOffset : null
    return { ok: true, state: sanitizeState(raw), resumeCharOffset }
  } catch (err) {
    if (err && err.code) return { ok: false, code: err.code }
    return { ok: false, code: 'INTERNAL' }
  } finally {
    if (db) {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

module.exports = {
  NUMERIC_FIELDS,
  MODES,
  RECOVERY_ACTIONS,
  TOKEN_TTL_MS,
  updateNovelReadingState,
  getNovelReadingState,
  sanitizeState,
  validateInput,
  claimToken,
  releaseToken,
  consumeToken,
  fingerprintEqual,
  compareState8,
  withResourceChain,
  __setDbFactory,
  __resetDbFactory,
  __reset,
  __setBeforeCommitHook,
  __getResourceChainCount,
}
