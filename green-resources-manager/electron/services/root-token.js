/**
 * Phase 16: rootToken manager — single-use directory authorization tokens.
 *
 * Usage:
 *   A. media-group-select-scan-root → native dialog → createRootToken(senderId, rootRealPath)
 *      → returns { success: true, rootToken, displayName }
 *   B. media-group-start-scan → consumeRootToken(rootToken, senderId) → rootRealPath
 *      Token is immediately deleted; cannot be replayed.
 *
 * Security:
 *   - Token bound to webContentsId; cross-sender → ROOT_TOKEN_EXPIRED
 *   - TTL 300s
 *   - Single-use; consumed independently of scan success/failure
 *   - crypto.randomUUID for unpredictability
 */

const crypto = require('crypto')

const TTL_MS = 300_000   // 5 minutes
const MAX_TOKENS = 50

/** @type {Map<string, { webContentsId: number, rootRealPath: string, createdAt: number, used: boolean }>} */
let tokens = new Map()

/**
 * Clean up expired tokens (call on every access).
 */
function evictExpired() {
  const now = Date.now()
  for (const [id, t] of tokens) {
    if (now - t.createdAt > TTL_MS) tokens.delete(id)
  }
}

/**
 * Create a single-use rootToken bound to a webContents.
 * @param {number} webContentsId - event.sender.id
 * @param {string} rootRealPath - fs.realpathSync result
 * @returns {string} rootToken
 */
function createRootToken(webContentsId, rootRealPath) {
  evictExpired()
  if (tokens.size >= MAX_TOKENS) {
    // Evict oldest
    let oldest = null
    for (const [id, t] of tokens) {
      if (!oldest || t.createdAt < oldest.createdAt) oldest = { id, createdAt: t.createdAt }
    }
    if (oldest) tokens.delete(oldest.id)
  }
  const token = crypto.randomUUID()
  tokens.set(token, { webContentsId, rootRealPath, createdAt: Date.now(), used: false })
  return token
}

/**
 * Consume a rootToken (one-time use). Returns rootRealPath on success.
 * @param {string} token
 * @param {number} webContentsId - event.sender.id
 * @returns {{ ok: false, code: 'ROOT_TOKEN_EXPIRED' } | { ok: true, rootRealPath: string }}
 */
function consumeRootToken(token, webContentsId) {
  evictExpired()
  const record = tokens.get(token)
  if (!record) return { ok: false, code: 'ROOT_TOKEN_EXPIRED' }
  if (record.webContentsId !== webContentsId) return { ok: false, code: 'ROOT_TOKEN_EXPIRED' }  // don't delete other owner's token
  if (record.used) return { ok: false, code: 'ROOT_TOKEN_EXPIRED' }
  if (Date.now() - record.createdAt > TTL_MS) { tokens.delete(token); return { ok: false, code: 'ROOT_TOKEN_EXPIRED' } }

  record.used = true
  const rootRealPath = record.rootRealPath
  tokens.delete(token)
  return { ok: true, rootRealPath }
}

/**
 * Clean up all tokens belonging to a destroyed webContents.
 * @param {number} webContentsId
 */
function deleteTokensByWebContentsId(webContentsId) {
  for (const [id, t] of tokens) {
    if (t.webContentsId === webContentsId) tokens.delete(id)
  }
}

/** Test-only: reset all state */
function __reset() { tokens = new Map() }

module.exports = { createRootToken, consumeRootToken, deleteTokensByWebContentsId, __reset }
