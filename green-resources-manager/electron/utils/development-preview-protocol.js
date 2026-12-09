'use strict'

const crypto = require('node:crypto')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const DEVELOPMENT_PREVIEW_SCHEME = 'myhub-preview'
const MAX_CAPABILITIES = 256
const CAPABILITY_TTL_MS = 15 * 60 * 1000
const TOKEN_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const FILE_URL_PATTERN = /^file:\/\/([^/?#]*)(\/[^?#]*)(?:\?v=\d+)?$/i

function resolveLocalJpegPath(fileUrl) {
  if (typeof fileUrl !== 'string' || fileUrl !== fileUrl.trim()) return null
  const match = FILE_URL_PATTERN.exec(fileUrl)
  if (!match || (match[1] !== '' && match[1].toLowerCase() !== 'localhost')) return null

  const rawPath = match[2]
  if (!rawPath || rawPath === '/' || rawPath.startsWith('//') || /[\\\s\u0000-\u001f\u007f]/.test(rawPath)) return null
  if (/%(?![a-f\d]{2})/i.test(rawPath)) return null

  let decodedPath
  let parsed
  try {
    decodedPath = decodeURIComponent(rawPath)
    parsed = new URL(fileUrl)
  } catch {
    return null
  }

  if (decodedPath.startsWith('//') || decodedPath.includes('\\') || decodedPath.includes('\0')) return null
  if (decodedPath.split('/').some(segment => segment === '.' || segment === '..')) return null
  if (parsed.protocol !== 'file:' || parsed.hostname !== '' || parsed.username || parsed.password || parsed.port) return null

  parsed.search = ''
  parsed.hash = ''
  let localPath
  try {
    localPath = fileURLToPath(parsed)
  } catch {
    return null
  }

  if (!path.isAbsolute(localPath) || localPath.startsWith('\\\\') || localPath.startsWith('//')) return null
  const extension = path.extname(localPath).toLowerCase()
  if (extension !== '.jpg' && extension !== '.jpeg') return null
  return path.normalize(localPath)
}

function parseCapabilityToken(requestUrl) {
  if (typeof requestUrl !== 'string') return null
  const match = new RegExp(`^${DEVELOPMENT_PREVIEW_SCHEME}://cache/(${TOKEN_PATTERN})$`).exec(requestUrl)
  return match ? match[1] : null
}

function createDevelopmentPreviewProtocol(options = {}) {
  const enabled = options.enabled === true
  const now = typeof options.now === 'function' ? options.now : Date.now
  const createToken = typeof options.createToken === 'function' ? options.createToken : crypto.randomUUID
  const maxCapabilities = Number.isInteger(options.maxCapabilities) && options.maxCapabilities > 0
    ? Math.min(options.maxCapabilities, MAX_CAPABILITIES)
    : MAX_CAPABILITIES
  const ttlMs = Number.isInteger(options.ttlMs) && options.ttlMs > 0
    ? Math.min(options.ttlMs, CAPABILITY_TTL_MS)
    : CAPABILITY_TTL_MS
  const capabilities = new Map()
  let registered = false

  function issueDevelopmentThumbnailUrl(fileUrl) {
    if (!enabled || !registered) return null
    const filePath = resolveLocalJpegPath(fileUrl)
    if (!filePath) return null

    let token
    try { token = createToken() } catch { return null }
    if (typeof token !== 'string' || !new RegExp(`^${TOKEN_PATTERN}$`).test(token)) return null
    const issuedAt = now()
    const existing = capabilities.get(token)
    if (existing && existing.expiresAt > issuedAt) return null
    if (existing) capabilities.delete(token)

    while (capabilities.size >= maxCapabilities) {
      const oldestToken = capabilities.keys().next().value
      if (oldestToken === undefined) break
      capabilities.delete(oldestToken)
    }
    capabilities.set(token, { filePath, expiresAt: issuedAt + ttlMs })
    return `${DEVELOPMENT_PREVIEW_SCHEME}://cache/${token}`
  }

  function resolveFilePath(requestUrl) {
    if (!enabled) return null
    const token = parseCapabilityToken(requestUrl)
    if (!token) return null
    const capability = capabilities.get(token)
    if (!capability) return null
    if (capability.expiresAt <= now()) {
      capabilities.delete(token)
      return null
    }
    return capability.filePath
  }

  function register(protocol) {
    if (!enabled || !protocol || typeof protocol.registerFileProtocol !== 'function') return false
    if (registered) return true
    try {
      const result = protocol.registerFileProtocol(DEVELOPMENT_PREVIEW_SCHEME, (request, callback) => {
        const filePath = resolveFilePath(request?.url)
        callback(filePath ? { path: filePath } : { error: -6 })
      })
      if (result === false) return false
      registered = true
      return true
    } catch {
      return false
    }
  }

  return {
    enabled,
    register,
    issueDevelopmentThumbnailUrl,
    resolveFilePath,
    getCapabilityCount: () => capabilities.size,
  }
}

module.exports = {
  DEVELOPMENT_PREVIEW_SCHEME,
  createDevelopmentPreviewProtocol,
}
