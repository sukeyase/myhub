/**
 * ============================================================================
 * DraftSession（主进程内存 store，CAS 状态机）
 * ============================================================================
 *
 * 23B-02 —— 原子完成受信扫描与 DraftSession 创建；只向 renderer 返回安全投影
 * 与 opaque draftSessionToken。
 *
 * 状态机：active → committing → consumed（成功）/ failed（失败终态）
 *          active/committing → revoked（关闭/级联） / expired（TTL）
 * 终态不复活、不覆盖；所有终态转换都走 compare-and-set：
 *   - 仅 state==='committing' 且 commitAttemptId===当前请求 才可 committing→consumed/failed。
 *   - revoked/consumed/failed/expired/不存在 时完成回写返回 stale 错误码，绝不覆盖。
 *
 * 容量/GC：
 *   - active + committing + 所有未过保留期的终态 tombstone 都计入容量。
 *   - GC/容量控制只能删除 now > tombstoneUntil 的终态记录；保留期内绝不因容量压力删除。
 *   - 创建与容量检查位于同一无 await 同步段（createDraftSession 内无 await）。
 * ============================================================================
 */

const { assertSourceAlive, captureLibrarySession, isLibrarySessionCurrent } = require('./import-source-token')
const crypto = require('crypto')

const DRAFT_SESSION_TTL_MS = 15 * 60 * 1000   // session 活跃期
const SESSION_GC_TTL_MS = 10 * 60 * 1000      // 终态 tombstone 保留期
const MAX_SESSIONS = 40

const STATES = Object.freeze({
  ACTIVE: 'active', COMMITTING: 'committing', CONSUMED: 'consumed',
  FAILED: 'failed', REVOKED: 'revoked', EXPIRED: 'expired',
})
const TERMINAL_STATES = new Set([STATES.CONSUMED, STATES.FAILED, STATES.REVOKED, STATES.EXPIRED])

let store = new Map()

function isTerminal(state) { return TERMINAL_STATES.has(state) }

function staleCode(state) {
  switch (state) {
    case STATES.REVOKED: return 'DRAFT_SESSION_REVOKED'
    case STATES.EXPIRED: return 'DRAFT_SESSION_EXPIRED'
    case STATES.CONSUMED: return 'DRAFT_SESSION_CONSUMED'
    case STATES.FAILED: return 'DRAFT_SESSION_FAILED'
    case STATES.COMMITTING: return 'DRAFT_SESSION_COMMITTING'
    default: return 'DRAFT_SESSION_ATTEMPT_STALE'
  }
}

function expireSession(s) {
  s.state = STATES.EXPIRED
  s.commitAttemptId = null
  s.terminalReason = 'expired'
  s.tombstoneUntil = Date.now() + SESSION_GC_TTL_MS
}

/** GC：迁移过期 active/committing → expired；删除已过保留期的终态 tombstone。 */
function evictExpired() {
  const now = Date.now()
  for (const [, s] of store) {
    if ((s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) && now > s.expiresAt) {
      expireSession(s)
    }
  }
  for (const [token, s] of store) {
    if (isTerminal(s.state) && s.tombstoneUntil && now > s.tombstoneUntil) {
      store.delete(token)
    }
  }
}

/**
 * 创建 DraftSession（容量检查 + 创建，同一同步段，无 await）。
 * 失败（容量/非法输入）返回错误码，绝不删除任何现存记录。
 */
function createDraftSession(owner, parentSourceTokenId, pageId, pageResourceType, policySnapshot, rootRealPath, internalGroups, contentRating) {
  evictExpired()
  if (store.size >= MAX_SESSIONS) {
    return { ok: false, code: 'DRAFT_SESSION_CAPACITY_EXCEEDED' }
  }
  if (!policySnapshot || typeof policySnapshot.policyId !== 'string') {
    return { ok: false, code: 'INVALID_POLICY' }
  }
  const librarySession = captureLibrarySession()
  if (!librarySession) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (librarySession.libraryId && !assertSourceAlive(parentSourceTokenId, owner?.webContentsId).ok) {
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }
  const token = crypto.randomUUID()
  const now = Date.now()
  const snap = Object.freeze({
    policyId: policySnapshot.policyId,
    policyVersion: policySnapshot.policyVersion,
    strategy: policySnapshot.strategy,
    extensionsSnapshot: Object.freeze(Array.isArray(policySnapshot.extensionsSnapshot)
      ? policySnapshot.extensionsSnapshot.slice()
      : []),
  })
  store.set(token, {
    draftSessionToken: token,
    librarySession,
    webContentsId: owner ? owner.webContentsId : 0,
    parentSourceTokenId,
    canonicalPageId: pageId,
    canonicalPageResourceType: pageResourceType,
    policySnapshot: snap,
    rootRealPath,
    internalGroups: Array.isArray(internalGroups) ? internalGroups : [],
    ...(contentRating === 'general' || contentRating === 'unknown' ? { contentRating } : {}),
    createdAt: now,
    expiresAt: now + DRAFT_SESSION_TTL_MS,
    state: STATES.ACTIVE,
    commitAttemptId: null,
    revision: 0,
    terminalReason: null,
    tombstoneUntil: null,
    sourceOpId: crypto.randomUUID(),
  })
  return { ok: true, draftSessionToken: token }
}

function getSession(token) {
  const s = store.get(token)
  return s || null
}

/** 只读取得权威 session + 当前 revision；含惰性 TTL 检查。 */
function inspectActiveSession(token, senderId) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (!isLibrarySessionCurrent(s.librarySession)) {
    revokeDraftSession(token, senderId)
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }
  if ((s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) && Date.now() > s.expiresAt) {
    expireSession(s)
  }
  if (s.state !== STATES.ACTIVE) return { ok: false, code: staleCode(s.state) }
  return { ok: true, session: s, revision: s.revision }
}

/** 原子 active → committing；校验 expectedRevision（防检查/使用分离）。 */
function beginCommit(token, senderId, expectedRevision) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (!isLibrarySessionCurrent(s.librarySession)) {
    revokeDraftSession(token, senderId)
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }
  if ((s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) && Date.now() > s.expiresAt) {
    expireSession(s)
  }
  if (s.state === STATES.COMMITTING) return { ok: false, code: 'DRAFT_SESSION_COMMITTING' }
  if (s.state !== STATES.ACTIVE) return { ok: false, code: staleCode(s.state) }
  if (typeof expectedRevision === 'number' && expectedRevision !== s.revision) {
    return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  }
  s.state = STATES.COMMITTING
  s.commitAttemptId = crypto.randomUUID()
  s.revision = s.revision + 1
  return { ok: true, commitAttemptId: s.commitAttemptId }
}

/** 事务前同步再授权（CAS 判定 + 父 source/sender/TTL/policy 复核）。 */
function assertCommitStillAuthorized(token, commitAttemptId, senderId, sourceStore) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }

  if (s.state !== STATES.COMMITTING) return { ok: false, code: staleCode(s.state) }
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }

  if (s.webContentsId !== senderId) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (!isLibrarySessionCurrent(s.librarySession)) {
    revokeDraftSession(token, senderId)
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }

  if (Date.now() > s.expiresAt) {
    expireSession(s)
    return { ok: false, code: 'DRAFT_SESSION_EXPIRED' }
  }

  // 父 source 复核
  const pt = sourceStore && sourceStore.getSourceToken ? sourceStore.getSourceToken(s.parentSourceTokenId) : { ok: false, code: 'SOURCE_TOKEN_NOT_FOUND' }
  const parent = pt.ok ? pt.source : null
  if (!parent || parent.revoked || !isLibrarySessionCurrent(parent.librarySession)) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (Date.now() > parent.expiresAt) {
    if (sourceStore && typeof sourceStore.expireSource === 'function') {
      sourceStore.expireSource(s.parentSourceTokenId)
    }
    // 父 source TTL 到期：把该 source 全部 active/committing 子 draft 迁到 expired tombstone，
    // 清空 commitAttemptId；保留期内 begin/assert/finish 唯一返回 DRAFT_SESSION_EXPIRED。
    expireBySource(s.parentSourceTokenId)
    return { ok: false, code: 'DRAFT_SESSION_EXPIRED' }
  }

  // 父 source 与 session 绑定关系一致
  if (parent.realPath !== s.rootRealPath) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (parent.canonicalPageId !== s.canonicalPageId) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  if (parent.canonicalPageResourceType !== s.canonicalPageResourceType) return { ok: false, code: 'DRAFT_SESSION_REVOKED' }

  // policy snapshot 未变化（以父 token 为权威）
  const ps = parent.policySnapshot
  const ss = s.policySnapshot
  if (!ps || !ss || ps.policyId !== ss.policyId ||
      ps.policyVersion !== ss.policyVersion ||
      ps.strategy !== ss.strategy ||
      !arraysEqual(ps.extensionsSnapshot, ss.extensionsSnapshot)) {
    return { ok: false, code: 'DRAFT_SESSION_REVOKED' }
  }

  return { ok: true, session: s }
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** CAS：仅当前 attempt 可 committing → consumed。 */
function finishCommitConsumed(token, commitAttemptId) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.state !== STATES.COMMITTING) return { ok: false, code: staleCode(s.state) }
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  s.state = STATES.CONSUMED
  s.commitAttemptId = null
  s.terminalReason = 'consumed'
  s.tombstoneUntil = Date.now() + SESSION_GC_TTL_MS
  return { ok: true }
}

/** CAS：仅当前 attempt 可 committing → failed（终态，不覆盖 revoked/expired/consumed）。 */
function finishCommitFailed(token, commitAttemptId) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (s.state !== STATES.COMMITTING) return { ok: false, code: staleCode(s.state) }
  if (s.commitAttemptId !== commitAttemptId) return { ok: false, code: 'DRAFT_SESSION_ATTEMPT_STALE' }
  s.state = STATES.FAILED
  s.commitAttemptId = null
  s.terminalReason = 'failed'
  s.tombstoneUntil = Date.now() + SESSION_GC_TTL_MS
  return { ok: true }
}

/**
 * 普通 Close / ESC / 遮罩 —— 仅撤销当前 draft；不影响同 sender 其他 draft。
 */
function revokeDraftSession(token, expectedSenderId) {
  const s = store.get(token)
  if (!s) return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  if (typeof expectedSenderId === 'number' && s.webContentsId !== expectedSenderId) {
    return { ok: false, code: 'DRAFT_SESSION_NOT_FOUND' }
  }
  if (s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) {
    s.state = STATES.REVOKED
    s.commitAttemptId = null
    s.terminalReason = 'revoked'
    s.tombstoneUntil = Date.now() + SESSION_GC_TTL_MS
  }
  // 终态不复活
  return { ok: true, state: s.state }
}

/** Back/重新选源/source release —— 仅级联撤销该 source 的子 draft。 */
function revokeBySource(parentSourceTokenId) {
  for (const [, s] of store) {
    if (s.parentSourceTokenId !== parentSourceTokenId) continue
    if (s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) {
      s.state = STATES.REVOKED
      s.commitAttemptId = null
      s.terminalReason = 'revoked'
      s.tombstoneUntil = Date.now() + SESSION_GC_TTL_MS
    }
  }
}

/** 父 source TTL 到期 —— 该 source 的子 draft → expired tombstone。 */
function expireBySource(parentSourceTokenId) {
  for (const [, s] of store) {
    if (s.parentSourceTokenId !== parentSourceTokenId) continue
    if (s.state === STATES.ACTIVE || s.state === STATES.COMMITTING) {
      expireSession(s)
    }
    // 终态不复活
  }
}

/** webContents destroyed —— 删除该 sender 全部 DraftSession。 */
function deleteBySender(webContentsId) {
  for (const [token, s] of store) {
    if (s.webContentsId === webContentsId) store.delete(token)
  }
}

function countSessions() { return store.size }

// ---------------------------------------------------------------------------
// Test introspection (only used by targeted tests; not production contract)
// ---------------------------------------------------------------------------
function __reset() { store = new Map() }
function __size() { return store.size }
function __get(token) { return store.get(token) || null }

module.exports = {
  DRAFT_SESSION_TTL_MS, SESSION_GC_TTL_MS, MAX_SESSIONS, STATES,
  createDraftSession, getSession, inspectActiveSession, beginCommit,
  assertCommitStillAuthorized, finishCommitConsumed, finishCommitFailed,
  revokeDraftSession, revokeBySource, expireBySource, deleteBySender,
  evictExpired, staleCode, countSessions,
  __reset, __size, __get,
}
