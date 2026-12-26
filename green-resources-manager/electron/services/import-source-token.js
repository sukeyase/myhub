/**
 * ============================================================================
 * 受信导入源 token（主进程内存 store）
 * ============================================================================
 *
 * 23B-02 —— 文件/文件夹来源只能由主进程选择器铸造 opaque source token。
 * token 绑定：sender(webContentsId)、canonical realPath、source kind、
 * canonicalPageId、canonicalPageResourceType 与不可变 policy snapshot。
 * renderer 回传的路径/resourceType/tableName/resourceId/StorageBinding 均不作为授权依据。
 *
 * 容量/GC：
 * - 只允许删除 now > tombstoneUntil 的终态记录；保留期内绝不因容量压力删除。
 * - 清理已过保留期记录后仍满载 → 拒绝创建，返回 SOURCE_TOKEN_CAPACITY_EXCEEDED。
 * - 创建 + 容量检查位于同一无 await 同步段（createSourceToken 内，内部无 await）。
 * ============================================================================
 */

const crypto = require('crypto')
const path = require('node:path')

const SOURCE_TOKEN_TTL_MS = 10 * 60 * 1000   // 活跃期
const SOURCE_GC_TTL_MS = 10 * 60 * 1000      // 终态 tombstone 保留期
const MAX_SOURCE_TOKENS = 40

let store = new Map()

const legacyLibrarySession = Object.freeze({})
let librarySessionReader = null
function setLibrarySessionReader(reader) {
  librarySessionReader = typeof reader === 'function' ? reader : null
}

function normalizedDatabasePath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return null
  const normalized = path.normalize(value)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function captureLibrarySession() {
  if (!librarySessionReader) return legacyLibrarySession
  try {
    const current = librarySessionReader()
    if (!current || typeof current.libraryId !== 'string' || !current.libraryId ||
        !Number.isSafeInteger(current.generation) || current.generation < 0) return null
    let databasePath
    if (current.databasePath !== undefined) {
      databasePath = normalizedDatabasePath(current.databasePath)
      if (!databasePath) return null
    }
    return Object.freeze({ libraryId: current.libraryId, generation: current.generation, databasePath })
  } catch {
    return null
  }
}

function isLibrarySessionCurrent(expected) {
  if (expected === undefined) return !librarySessionReader
  if (!expected) return false
  const current = captureLibrarySession()
  if (current === legacyLibrarySession || expected === legacyLibrarySession) return current === expected
  return Boolean(current && expected.libraryId === current.libraryId &&
    expected.generation === current.generation && expected.databasePath === current.databasePath)
}

function matchesLibraryDatabase(librarySession, databasePath) {
  return isLibrarySessionCurrent(librarySession) &&
    (!librarySession?.databasePath || librarySession.databasePath === normalizedDatabasePath(databasePath))
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------
function isTerminal(revoked) { return !!revoked }

// 生产接线：source 过期时级联把其子 draft 迁到 expired（由 media-group-handlers 注册，
// 避免 source-token 与 draft-session 之间循环依赖）。
let onSourceExpire = null
function setOnSourceExpire(cb) { onSourceExpire = typeof cb === 'function' ? cb : null }

function expireSource(tokenId) {
  const t = store.get(tokenId)
  if (!t) return
  if (t.revoked) return
  t.revoked = true
  t.revokeReason = 'expired'
  t.tombstoneUntil = Date.now() + SOURCE_GC_TTL_MS
  if (onSourceExpire) onSourceExpire(tokenId)
}

/** GC：只删除已过保留期的终态记录；未过期源到期 → 置为 expired tombstone。 */
function evictExpired() {
  const now = Date.now()
  for (const [id, t] of store) {
    if (t.revoked && t.tombstoneUntil && now > t.tombstoneUntil) {
      store.delete(id)
    } else if (!t.revoked && now > t.expiresAt) {
      expireSource(id)
    }
  }
}

function assertSourceAlive(tokenId, senderId) {
  const t = store.get(tokenId)
  if (!t) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  if (t.webContentsId !== senderId) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  evictExpired()
  const cur = store.get(tokenId)
  if (!cur) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  if (cur.revoked) return { ok: false, code: cur.revokeReason === 'expired' ? 'SOURCE_TOKEN_EXPIRED' : 'SOURCE_TOKEN_REVOKED' }
  if (!isLibrarySessionCurrent(cur.librarySession)) {
    revokeSource(tokenId, 'library-session-changed')
    return { ok: false, code: 'SOURCE_TOKEN_REVOKED' }
  }
  return { ok: true, source: cur }
}

function revokeSource(tokenId, reason) {
  const t = store.get(tokenId)
  if (!t) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  if (t.revoked) return { ok: true, source: t }
  t.revoked = true
  t.revokeReason = reason || 'revoked'
  t.tombstoneUntil = Date.now() + SOURCE_GC_TTL_MS
  return { ok: true, source: t }
}

function deleteBySender(webContentsId) {
  for (const [id, t] of store) {
    if (t.webContentsId === webContentsId) store.delete(id)
  }
}

/**
 * 创建受信源 token。容量检查与创建位于同一同步段（本函数内无 await）。
 * @param {{ webContentsId:number }} owner
 * @param {'file'|'folder'} kind
 * @param {string} canonicalPageId
 * @param {string} canonicalPageResourceType
 * @param {{policyId:string,policyVersion:number,strategy:string,extensionsSnapshot:string[]}} policySnapshot
 * @param {string} realPath
 * @param {string} name
 * @param {string} extension
 */
function createSourceToken(owner, kind, canonicalPageId, canonicalPageResourceType, policySnapshot, realPath, name, extension, librarySession = captureLibrarySession()) {
  if (!isLibrarySessionCurrent(librarySession)) return { ok: false, code: 'SOURCE_TOKEN_REVOKED' }
  evictExpired()
  if (store.size >= MAX_SOURCE_TOKENS) {
    return { ok: false, code: 'SOURCE_TOKEN_CAPACITY_EXCEEDED' }
  }
  if (!policySnapshot || typeof policySnapshot.policyId !== 'string') {
    return { ok: false, code: 'INVALID_POLICY' }
  }
  const id = crypto.randomUUID()
  const now = Date.now()
  const snap = Object.freeze({
    policyId: policySnapshot.policyId,
    policyVersion: policySnapshot.policyVersion,
    strategy: policySnapshot.strategy,
    extensionsSnapshot: Object.freeze(Array.isArray(policySnapshot.extensionsSnapshot)
      ? policySnapshot.extensionsSnapshot.slice()
      : []),
  })
  store.set(id, {
    tokenId: id,
    librarySession,
    webContentsId: owner ? owner.webContentsId : 0,
    kind,
    canonicalPageId,
    canonicalPageResourceType,
    policySnapshot: snap,
    realPath,
    name,
    extension,
    createdAt: now,
    expiresAt: now + SOURCE_TOKEN_TTL_MS,
    revoked: false,
    revokeReason: null,
    tombstoneUntil: null,
  })
  return { ok: true, sourceToken: id }
}

function getSourceToken(tokenId) {
  const t = store.get(tokenId)
  if (!t) return { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  return { ok: true, source: t }
}

function __reset() { store = new Map() }
function __size() { return store.size }
function __resetOnSourceExpire() { onSourceExpire = null }

module.exports = {
  SOURCE_TOKEN_TTL_MS, SOURCE_GC_TTL_MS, MAX_SOURCE_TOKENS,
  createSourceToken, getSourceToken, assertSourceAlive,
  revokeSource, expireSource, deleteBySender, evictExpired,
  setOnSourceExpire, __resetOnSourceExpire,
  setLibrarySessionReader, captureLibrarySession, isLibrarySessionCurrent, matchesLibraryDatabase,
  __reset, __size,
}
