/**
 * 文本阅读 IPC — 会话、分块、目录及阅读状态。
 *
 * Codex 修复（2026-08-05）：
 * - Session owner 隔离：close/read/search/index/update 前 requireSessionOwner
 *   （精确核对 frameId + webContentsId；owner 绑定或 event 缺失均拒绝）
 * - 嵌套 safePick：patch/expectedOldState/resourceRef/expectedStorageBinding
 * - 生产 dbFactory 注入（deps 末端）
 * - per-resource 串行由 readingStateRepo.withResourceChain 保证
 * - 所有 IPC handler 在 finally 用捕获对象清理 operation
 */
'use strict'

const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')
const { getOwnerFrameId, getOwnerWebContentsId } = require('../utils/text-session-owner')
const sessionRegistry = require('../services/text-session-registry')
const chunkReader = require('../services/text-chunk-reader')
const { scanTextChapters } = require('../services/text-chapters')
const readingStateRepo = require('../database/reading-state-repository')
const sqlite = require('../database/sqlite')
const { canonicalResourceIdentity } = require('../database/resource-identity')
const { createStorageBindingService } = require('../services/storage-binding-service')
const { resolveLocalResourcePath } = require('../services/local-resource-path')
const { listStorageVolumes, getStorageInfoForPath, normalizeDriveLetter } = require('../services/storage-resolver')

const UNAUTHORIZED = Object.freeze({ ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' })
const OWNER_MISMATCH = Object.freeze({ ok: false, code: 'SESSION_OWNER_MISMATCH', message: '会话归属不匹配' })
const INVALID = Object.freeze({ ok: false, code: 'INVALID_INPUT', message: '缺少必填参数或参数不合法' })

/** 顶层白名单输入校验：只接受可枚举自有 data property */
function pickAllowed(input, allowedKeys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const proto = Object.getPrototypeOf(input)
  if (proto !== null && proto !== Object.prototype) return null
  const descriptors = Object.getOwnPropertyDescriptors(input)
  const out = {}
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string') return null
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') return null
    if (!allowedKeys.includes(key)) return null
    const desc = descriptors[key]
    if (!desc || !desc.enumerable || !('value' in desc)) return null
    out[key] = desc.value
  }
  return out
}

/** 失败哨兵（唯一 Symbol，避免与合法值混淆） */
const PICK_FAIL = Symbol('pick-fail')

/** 安全取值限制（Codex 修复：遇到任一危险节点整个输入立即失败） */
const PICK_LIMITS = { maxDepth: 6, maxKeys: 64, maxStringLength: 10000, maxArrayLength: 500 }

/**
 * 嵌套安全取值（fail-closed）：
 * 返回 { ok:true, value } 或 { ok:false }。
 * 递归中遇到 getter/setter、危险键、Symbol key、非普通对象、非法叶子、
 * 超深/超键数/超长/超大数组 → 整个输入失败（不静默跳过）。
 * 绝不调用 getter。
 */
function pickNested(descValue, depth = 0) {
  if (depth > PICK_LIMITS.maxDepth) return { ok: false }
  if (descValue === undefined) return { ok: false } // 嵌套 undefined 拒绝（Codex 修复）
  if (descValue === null) return { ok: true, value: null } // null 合法（fingerprint/storageBinding）
  const t = typeof descValue
  if (t === 'string') {
    if (descValue.length > PICK_LIMITS.maxStringLength) return { ok: false }
    return { ok: true, value: descValue }
  }
  if (t === 'number' || t === 'boolean') {
    return { ok: true, value: descValue }
  }
  // 函数、bigint、symbol 等非法叶子
  if (t !== 'object') return { ok: false }

  // 数组整体拒绝（四种受保护输入均不需要数组；绝不读取索引值避免触发 getter）
  if (Array.isArray(descValue)) return { ok: false }

  // 原型只允许 Object.prototype 或 null
  const proto = Object.getPrototypeOf(descValue)
  if (proto !== null && proto !== Object.prototype) return { ok: false }

  const descriptors = Object.getOwnPropertyDescriptors(descValue)
  const out = {}
  let count = 0
  for (const key of Reflect.ownKeys(descValue)) {
    if (typeof key !== 'string') return { ok: false } // Symbol key → 整个失败
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') return { ok: false }
    if (count >= PICK_LIMITS.maxKeys) return { ok: false }
    const d = descriptors[key]
    if (!d || !d.enumerable || !('value' in d)) return { ok: false } // accessor/非枚举 → 失败
    const r = pickNested(d.value, depth + 1)
    if (!r.ok) return { ok: false }
    out[key] = r.value
    count += 1
  }
  return { ok: true, value: out }
}

/** 顶层白名单校验 + 嵌套 fail-closed：失败统一 INVALID_INPUT */
function validateInputWithNested(input, allowedKeys, nestedKeys) {
  const allowed = pickAllowed(input, allowedKeys)
  if (!allowed) return { ok: false, code: 'INVALID_INPUT' }
  for (const key of nestedKeys) {
    if (allowed[key] !== undefined) {
      const r = pickNested(allowed[key])
      if (!r.ok) return { ok: false, code: 'INVALID_INPUT' }
      allowed[key] = r.value
    }
  }
  return { ok: true, input: allowed }
}

/** 统一脱敏：未知异常 → INTERNAL */
function sanitizeError(e, fallbackCode = 'INTERNAL') {
  if (e && typeof e.code === 'string' && /^[A-Z_]+$/.test(e.code)) {
    const r = { ok: false, code: e.code, message: '操作失败' }
    // v7 §14：FILE_CHANGED/SESSION_STALE 响应携带 recoveryToken（仅透传脱敏 token 字符串）
    if (typeof e.recoveryToken === 'string' && e.recoveryToken.length > 0 && e.recoveryToken.length <= 128) {
      r.recoveryToken = e.recoveryToken
    }
    return r
  }
  return { ok: false, code: fallbackCode, message: '操作失败' }
}

function requireString(obj, key) {
  return typeof obj[key] === 'string' && obj[key] !== '' ? obj[key] : null
}

/**
 * 注册文本阅读 IPC。
 * @param {Electron.IpcMain} ipcMain
 * @param {object} [deps] — { validateSender?, sessionRegistry?, chunkReader?, readingStateRepo?, sqlite?, bindingService?, dbFactory? }
 */
function registerTextIpcHandlers(ipcMain, deps = {}) {
  const validate = deps.validateSender || validateSenderFrame
  const registry = deps.sessionRegistry || sessionRegistry
  const reader = deps.chunkReader || chunkReader
  const repo = deps.readingStateRepo || readingStateRepo

  /** Session owner 校验（必须使用当前注入的 registry；失败返回 OWNER_MISMATCH） */
  const checkOwner = (event, sessionId) => {
    try {
      registry.requireSessionOwner(sessionId, event)
      return null
    } catch (e) {
      if (e && e.code) return { ok: false, code: e.code, message: '操作失败' }
      return { ok: false, code: 'INTERNAL', message: '操作失败' }
    }
  }
  const db = deps.sqlite || sqlite
  // Match storage-binding IPC: Windows resolves volume bindings; POSIX only
  // accepts unbound local absolute paths. The service module exports a factory,
  // not a ready-made resolver (dependency-injected tests must not hide this).
  const binding = deps.bindingService || (process.platform === 'win32'
    ? createStorageBindingService({ listVolumes: listStorageVolumes, getPathInfo: getStorageInfoForPath, normalizeDriveLetter })
    : { resolveResourcePath: resolveLocalResourcePath })
  // 生产 dbFactory 注入（仅 main 启动链传入；测试缺省则 repo fail-closed）
  if (deps.dbFactory) {
    repo.__setDbFactory(deps.dbFactory)
  }

  // ---- 1. createTextSession ----
  secureHandle(ipcMain, 'createTextSession', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    // 创建 session 前必须取得两个 owner ID；任一缺失 → 不创建（fail-closed）
    const ownerFrameId = getOwnerFrameId(event)
    const ownerWebContentsId = getOwnerWebContentsId(event)
    if (ownerFrameId === undefined || ownerWebContentsId === undefined) {
      return { ok: false, code: 'SESSION_OWNER_MISMATCH', message: '缺少会话归属标识' }
    }
    const allowed = pickAllowed(input, ['resourceRef', 'encoding', 'expectedStorageBinding'])
    if (!allowed) return INVALID
    // 全部嵌套输入先完成安全克隆（不触发任何业务副作用）
    const resourceRef = allowed.resourceRef
    if (!resourceRef || typeof resourceRef !== 'object') return INVALID
    const refResult = pickNested(resourceRef)
    if (!refResult.ok) return INVALID
    const ref = refResult.value
    if (!ref || typeof ref.resourceType !== 'string' || ref.resourceId === undefined) return INVALID
    let expectedStorageBinding = undefined
    if (allowed.expectedStorageBinding !== undefined) {
      const pickResult = pickNested(allowed.expectedStorageBinding)
      if (!pickResult.ok) return INVALID
      expectedStorageBinding = pickResult.value
    }
    try {
      const resource = await db.getResourceById(ref.resourceType, ref.resourceId)
      if (!resource || resource.id === undefined) return { ok: false, code: 'RESOURCE_NOT_FOUND', message: '资源不存在' }
      const resolveResult = await binding.resolveResourcePath(
        resource.storageBinding || null,
        resource.resourcePath || '',
        ref.resourceType === 'website',
        { recommendBinding: false }
      )
      if (!resolveResult || !resolveResult.success) {
        return { ok: false, code: 'FILE_UNREADABLE', message: '资源路径解析失败' }
      }
      if (resolveResult.status === 'RESOURCE_NOT_FOUND') {
        return { ok: false, code: 'FILE_NOT_FOUND', message: '文件不存在' }
      }
      if (resolveResult.status === 'STORAGE_BINDING_MISMATCH') {
        return { ok: false, code: 'STORAGE_STATE_CHANGED', message: '存储绑定已变化' }
      }
      const resolvedPath = resolveResult.resolvedPath
      if (expectedStorageBinding !== undefined) {
        const expected = JSON.stringify(expectedStorageBinding ?? null)
        const actual = JSON.stringify(resource.storageBinding ?? null)
        if (expected !== actual) {
          return { ok: false, code: 'STORAGE_STATE_CHANGED', message: '存储绑定已变化' }
        }
      }
      const session = registry.createTextSession({
        resourceRef: ref,
        encoding: allowed.encoding,
        resolvePath: () => resolvedPath,
      })
      const s = registry.getSession(session.sessionId)
      if (s) {
        s.ownerFrameId = ownerFrameId
        s.ownerWebContentsId = ownerWebContentsId
      }
      // Restore only a server-written bookmark for this exact file/encoding.
      // Session anchor IDs are ephemeral; reissue one in the new owner session.
      let resumeAnchorRef
      const bookmark = resource.textResumeAnchor
      if (bookmark && s && resource.encoding === s.encoding &&
          repo.fingerprintEqual(resource.textFileFingerprint, s.fingerprint) &&
          ['byteOffset', 'charOffset', 'line', 'column'].every(key => Number.isSafeInteger(bookmark[key]) && bookmark[key] >= 0) &&
          bookmark.byteOffset <= s.size) {
        const anchorId = registry.allocateAnchor(session.sessionId, {
          byteOffset: bookmark.byteOffset, charOffset: bookmark.charOffset,
          line: bookmark.line, column: bookmark.column,
        }).anchorId
        resumeAnchorRef = { anchorId, sessionId: session.sessionId }
      }
      let encodingChangeToken
      const persistedEncoding = typeof resource.encoding === 'string' && resource.encoding !== '' ? resource.encoding : null
      if (persistedEncoding && session.encoding && persistedEncoding !== session.encoding) {
        const tokenValue = `ec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
        s.actionTokens.set(tokenValue, {
          kind: 'encoding-change',
          ownerSessionId: session.sessionId,
          ownerFrameId,
          ownerWebContentsId,
          resourceId: String(ref.resourceId),
          oldValue: persistedEncoding,
          newValue: session.encoding,
          canonicalPath: resolvedPath,
          expiresAt: Date.now() + 60 * 1000,
          state: 'issued',
        })
        encodingChangeToken = tokenValue
      }
      return {
        ok: true,
        sessionId: session.sessionId,
        detected: session.detected,
        encoding: session.encoding,
        confidence: session.confidence,
        candidates: session.candidates || [],
        fileInfo: session.fileInfo,
        encodingChangeToken,
        ...(resumeAnchorRef ? { resumeAnchorRef, resumeCharOffset: bookmark.charOffset } : {}),
      }
    } catch (e) {
      return sanitizeError(e, 'INTERNAL')
    }
  })

  // ---- 2. closeTextSession ----
  secureHandle(ipcMain, 'closeTextSession', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    try { return registry.closeTextSession(sessionId) }
    catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  // ---- 3. closeTextCursor ----
  secureHandle(ipcMain, 'closeTextCursor', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'cursorId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    try { return registry.closeCursor(sessionId, requireString(allowed, 'cursorId')) }
    catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  // ---- 4. cancelTextOperation ----
  secureHandle(ipcMain, 'cancelTextOperation', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'operationId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    try { registry.cancelOperation(sessionId, requireString(allowed, 'operationId')); return { ok: true } }
    catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  // ---- 5. readTextChunk ----
  secureHandle(ipcMain, 'readTextChunk', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'cursorId', 'maxChars', 'anchorId', 'charOffset', 'byteOffset', 'operationId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    const operationId = requireString(allowed, 'operationId')
    if (!sessionId || !operationId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    let cursorId = allowed.cursorId
    let returnedCursor = false
    try {
      if (!cursorId && (allowed.anchorId !== undefined || allowed.charOffset !== undefined)) {
        const session = registry.getSession(sessionId)
        if (!session) return { ok: false, code: 'SESSION_NOT_FOUND' }
        if (allowed.anchorId !== undefined) {
          const anchor = registry.resolveAnchor(sessionId, allowed.anchorId)
          if (!anchor) return { ok: false, code: 'INVALID_INPUT' }
          cursorId = registry.createCursor(sessionId, {
            encoding: session.encoding,
            seek: { byteOffset: anchor.byteOffset || 0, charOffset: anchor.charOffset || 0, line: anchor.line || 0, column: anchor.column || 0, readPos: (session.bomLength || 0) + (anchor.byteOffset || 0) },
          }).cursorId
        } else if (typeof allowed.charOffset === 'number' && allowed.charOffset >= 0) {
          // A bounded Quick Look asks only for the beginning of the file. Do
          // not build or require the reader's potentially large sparse index
          // for this common offset; the session already knows the encoding
          // and BOM length, so a cursor at the true first decoded character is
          // sufficient. Non-zero offsets retain the indexed navigation path.
          if (allowed.charOffset === 0) {
            cursorId = registry.createCursor(sessionId, {
              encoding: session.encoding,
              seek: { byteOffset: 0, charOffset: 0, line: 0, column: 0, readPos: session.bomLength || 0 },
            }).cursorId
          } else {
            const located = reader.locateIndexAnchor(registry, sessionId, { charOffset: allowed.charOffset })
            if (located && located.ok && session.indexTask) {
              cursorId = registry.createCursor(sessionId, {
                encoding: session.encoding,
                seek: { byteOffset: located.anchor.byteOffset || 0, charOffset: located.anchor.charOffset || 0, line: (located.anchor.line || 1) - 1, column: 0, readPos: (session.bomLength || 0) + (located.anchor.byteOffset || 0) },
              }).cursorId
            } else return { ok: false, code: 'INVALID_INPUT' }
          }
        }
      }
      if (!cursorId) return INVALID
      const maxChars = typeof allowed.maxChars === 'number' ? allowed.maxChars : 2000
      const op = registry.createOperation(sessionId, operationId, 'read')
      try {
        const result = await reader.readTextChunk(registry, require('../services/text-encoding'), { sessionId, cursorId, maxChars, operationId })
        returnedCursor = result.ok
        return result
      }
      finally { registry.completeOperation(sessionId, operationId, op) }
    } catch (e) { return sanitizeError(e, 'INTERNAL') }
    finally {
      if (!allowed.cursorId && cursorId && !returnedCursor) registry.closeCursor(sessionId, cursorId)
    }
  })

  // ---- 6. buildTextIndex ----
  secureHandle(ipcMain, 'buildTextIndex', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'operationId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    const operationId = requireString(allowed, 'operationId')
    try {
      const op = registry.createOperation(sessionId, operationId, 'index')
      try { return await reader.buildTextIndex(registry, require('../services/text-encoding'), { sessionId, operationId }) }
      finally { registry.completeOperation(sessionId, operationId, op) }
    } catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  secureHandle(ipcMain, 'scanTextChapters', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'operationId', 'bookmark', 'bookmarkAnchorId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    const operationId = requireString(allowed, 'operationId')
    if (!sessionId || !operationId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    try {
      const session = registry.requireSession(sessionId)
      if (allowed.bookmarkAnchorId !== undefined) {
        if (allowed.bookmark !== undefined || !Number.isSafeInteger(allowed.bookmarkAnchorId)) return INVALID
        const anchor = registry.resolveAnchor(sessionId, allowed.bookmarkAnchorId)
        if (!anchor) return INVALID
        const changed = session.stale ? { code: 'SESSION_STALE' } : registry.checkFingerprint(sessionId)
        if (changed) return { ok: false, ...changed }
        return { ok: true, savedBookmark: { charOffset: anchor.charOffset, ...session.fingerprint, encoding: session.encoding } }
      }
      let bookmarkOffset
      if (allowed.bookmark !== undefined) {
        const bookmark = pickAllowed(allowed.bookmark, ['charOffset', 'size', 'mtimeMs', 'encoding'])
        if (!bookmark || !Number.isSafeInteger(bookmark.charOffset) || bookmark.charOffset < 0) return INVALID
        if (bookmark.encoding !== session.encoding || !registry.fingerprintEqual(bookmark, session.fingerprint)) {
          return { ok: false, code: 'BOOKMARK_STALE' }
        }
        bookmarkOffset = bookmark.charOffset
      }
      const op = registry.createOperation(sessionId, operationId, 'chapter')
      try { return await scanTextChapters(registry, sessionId, op, bookmarkOffset) }
      finally { registry.completeOperation(sessionId, operationId, op) }
    } catch (e) { return sanitizeError(e, 'FILE_UNREADABLE') }
  })

  // ---- 7. searchText ----
  secureHandle(ipcMain, 'searchText', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['sessionId', 'operationId', 'query', 'maxResults'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    const operationId = requireString(allowed, 'operationId')
    try {
      const op = registry.createOperation(sessionId, operationId, 'search')
      try { return await reader.searchText(registry, require('../services/text-encoding'), { sessionId, operationId, query: allowed.query, maxResults: allowed.maxResults || 20 }) }
      finally { registry.completeOperation(sessionId, operationId, op) }
    } catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  // ---- 8. updateNovelReadingState ----
  secureHandle(ipcMain, 'updateNovelReadingState', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['resourceId', 'sessionId', 'mode', 'patch', 'expectedOldState', 'sourceOpId', 'reset', 'recoveryToken', 'recoveryAction', 'encodingChangeToken', 'resumeAnchorId'])
    if (!allowed) return INVALID
    const sessionId = requireString(allowed, 'sessionId')
    if (!sessionId) return INVALID
    const ownerErr = checkOwner(event, sessionId)
    if (ownerErr) return ownerErr
    // 嵌套安全取值
    if (allowed.patch !== undefined) {
      const patchResult = pickNested(allowed.patch)
      if (!patchResult.ok) return INVALID
      allowed.patch = patchResult.value
    }
    if (allowed.expectedOldState !== undefined) {
      const stateResult = pickNested(allowed.expectedOldState)
      if (!stateResult.ok) return INVALID
      allowed.expectedOldState = stateResult.value
    }
    try {
      const session = registry.getSession(sessionId)
      if (!session) return { ok: false, code: 'SESSION_NOT_FOUND' }
      if (!session.resourceRef || canonicalResourceIdentity(session.resourceRef.resourceType) !== 'novel' ||
          session.resourceRef.resourceId !== allowed.resourceId) return OWNER_MISMATCH
      // Resolve the opaque anchor only within the already verified owner session.
      let resumeAnchor
      if (allowed.resumeAnchorId !== undefined) {
        if (allowed.mode !== 'normal-progress' || !Number.isSafeInteger(allowed.resumeAnchorId)) return INVALID
        const anchor = registry.resolveAnchor(sessionId, allowed.resumeAnchorId)
        if (!anchor || !Number.isSafeInteger(anchor.charOffset) || anchor.charOffset < 0) return INVALID
        resumeAnchor = { byteOffset: anchor.byteOffset, charOffset: anchor.charOffset, line: anchor.line, column: anchor.column }
      }
      // await per-resource 串行
      return await repo.updateNovelReadingState(allowed, {
        tokenStore: session.actionTokens,
        resumeAnchor,
        sessionId,
        resourceId: String(allowed.resourceId),
        canonicalPath: session.canonicalPath,
        ownerFrameId: getOwnerFrameId(event),
        ownerWebContentsId: getOwnerWebContentsId(event),
        session,
        statFile: deps.statFile || (() => { const fs = require('fs'); const s = fs.statSync(session.canonicalPath); return { size: s.size, mtimeMs: s.mtimeMs } }),
        closeSession: (sid) => registry.closeTextSession(sid),
      })
    } catch (e) { return sanitizeError(e, 'INTERNAL') }
  })

  // ---- 9. getNovelReadingState ----
  secureHandle(ipcMain, 'getNovelReadingState', async (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    const allowed = pickAllowed(input, ['resourceId'])
    if (!allowed) return INVALID
    const resourceId = requireString(allowed, 'resourceId')
    if (!resourceId) return INVALID
    try { return repo.getNovelReadingState(resourceId) }
    catch (e) { return sanitizeError(e, 'INTERNAL') }
  })
}

module.exports = { registerTextIpcHandlers }
