const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('../database/resource-identity')
const { resolveLocalResourcePath } = require('../services/local-resource-path')
const { isPrivatePathAsync } = require('../private/ordinary-boundary')

const MAX_PATH_LENGTH = 4096
const SIGNATURE_LENGTH = 16
const STREAM_CHUNK_SIZE = 64 * 1024
const STREAM_IDLE_TIMEOUT = 30_000
const OPEN_FLAGS = constants.O_RDONLY |
  (process.platform === 'win32' ? 0 : (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))

function isoMedia(bytes) {
  return bytes.toString('ascii', 4, 8) === 'ftyp'
}

function matroska(bytes) {
  return bytes.readUInt32BE(0) === 0x1a45dfa3
}

const MEDIA_TYPES = {
  video: new Map([
    ['.mp4', ['video/mp4', isoMedia]],
    ['.m4v', ['video/mp4', isoMedia]],
    ['.mov', ['video/quicktime', isoMedia]],
    ['.3gp', ['video/3gpp', isoMedia]],
    ['.webm', ['video/webm', matroska]],
    ['.mkv', ['video/x-matroska', matroska]],
  ]),
  audio: new Map([
    ['.m4a', ['audio/mp4', isoMedia]],
    ['.mp3', ['audio/mpeg', bytes => bytes.toString('ascii', 0, 3) === 'ID3' ||
      (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)]],
    ['.aac', ['audio/aac', bytes => bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0]],
    ['.wav', ['audio/wav', bytes => bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WAVE']],
    ['.flac', ['audio/flac', bytes => bytes.toString('ascii', 0, 4) === 'fLaC']],
    ['.ogg', ['audio/ogg', bytes => bytes.toString('ascii', 0, 4) === 'OggS']],
    ['.opus', ['audio/ogg', bytes => bytes.toString('ascii', 0, 4) === 'OggS']],
  ]),
}

function fieldValue(field) {
  return field && typeof field === 'object' && Object.hasOwn(field, 'value') ? field.value : field
}

function isLocalPath(value) {
  if (typeof value !== 'string' || value.length > MAX_PATH_LENGTH || value.includes('\0')) return false
  return process.platform === 'win32'
    ? /^[a-z]:[\\/]/i.test(value) && !value.slice(2).includes(':')
    : value.startsWith('/') && !value.startsWith('//')
}

function comparablePath(file) {
  const normalized = path.normalize(file)
  return process.platform === 'win32' ? normalized.toUpperCase() : normalized
}

function createMediaPathResolver() {
  if (process.platform !== 'win32') return resolveLocalResourcePath
  const { createStorageBindingService } = require('../services/storage-binding-service')
  const { listStorageVolumes, getStorageInfoForPath, normalizeDriveLetter } = require('../services/storage-resolver')
  const service = createStorageBindingService({ listVolumes: listStorageVolumes, getPathInfo: getStorageInfoForPath, normalizeDriveLetter })
  return (binding, source) => service.resolveResourcePath(binding, source, false, { recommendBinding: false })
}

// A single byte range is enough for native playback and avoids multipart responses.
function mediaRange(header, size) {
  const match = typeof header === 'string' && /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  if (!match[1]) {
    const length = Number(match[2])
    return length > 0 ? { start: Math.max(0, size - length), end: size - 1 } : null
  }
  const start = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start < size && end >= start ? { start, end } : null
}

function createLanMedia({ Database, resolveDatabasePath, resolveMediaPath = createMediaPathResolver() }) {
  function readRecord(reference) {
    const { id, type, databasePath } = reference
    const table = identityToTableName(type)
    if (databasePath !== resolveDatabasePath()) return null
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const row = database.prepare('SELECT jsonData FROM "' + table + '" WHERE id = ?').get(id)
      if (!row) return null
      const record = JSON.parse(row.jsonData)
      return canonicalResourceIdentity(record?.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]) === type
        ? record : null
    } finally {
      database.close()
    }
  }

  async function openMedia(reference, signal) {
    const mediaTypes = reference && Object.hasOwn(MEDIA_TYPES, reference.type) ? MEDIA_TYPES[reference.type] : null
    if (!mediaTypes || typeof reference.id !== 'string' || typeof reference.databasePath !== 'string' ||
        signal?.aborted) return null

    let handle
    let media
    try {
      if (await isPrivatePathAsync(reference.databasePath)) return null
      const record = readRecord(reference)
      const originalPath = fieldValue(record?.resourcePath)
      if (!isLocalPath(originalPath) || await isPrivatePathAsync(originalPath)) return null
      const binding = fieldValue(record?.storageBinding) ?? null
      if (binding !== null && (binding.version !== 1 || !binding.stableId)) return null
      const resolved = await resolveMediaPath(binding, originalPath)
      const file = resolved?.resolvedPath
      if (!resolved?.success || resolved.status !== 'AVAILABLE' || !isLocalPath(file) || signal?.aborted) return null
      if (await isPrivatePathAsync(file)) return null
      const format = mediaTypes.get(path.extname(file).toLowerCase())
      if (!format) return null

      // A registered local file may later be replaced by a symbolic link or a mounted path.
      const expected = await fs.lstat(file)
      if (!expected.isFile() || comparablePath(await fs.realpath(file)) !== comparablePath(file) || signal?.aborted) {
        return null
      }
      handle = await fs.open(file, OPEN_FLAGS)
      const opened = await handle.stat()
      if (!opened.isFile() || !Number.isSafeInteger(opened.size) || opened.size < SIGNATURE_LENGTH ||
          opened.dev !== expected.dev || opened.ino !== expected.ino) return null
      const signature = Buffer.alloc(SIGNATURE_LENGTH)
      const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
      if (bytesRead !== signature.length || !format[1](signature) || signal?.aborted ||
          reference.databasePath !== resolveDatabasePath()) return null

      media = { handle, size: opened.size, mime: format[0] }
      return media
    } catch {
      return null
    } finally {
      if (handle && !media) await handle.close().catch(() => {})
    }
  }

  async function readMediaKind(reference, signal) {
    const media = await openMedia(reference, signal)
    if (!media) return undefined
    await media.handle.close()
    return reference.type
  }

  async function serveMedia({ reference, request, response, signal }) {
    const media = await openMedia(reference, signal)
    if (!media) return !!(response.destroyed || signal?.aborted)

    const { handle, size, mime } = media
    try {
      if (response.destroyed || signal?.aborted) return true
      const headers = {
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        Connection: 'close',
      }
      const rangeHeader = request.method === 'GET' ? request.headers.range : undefined
      const range = rangeHeader === undefined ? null : mediaRange(rangeHeader, size)
      if (rangeHeader !== undefined && !range) {
        response.writeHead(416, { ...headers, 'Content-Length': 0, 'Content-Range': 'bytes */' + size })
        response.end()
        return true
      }

      const { start, end } = range ?? { start: 0, end: size - 1 }
      headers['Content-Type'] = mime
      headers['Content-Length'] = end - start + 1
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
      response.writeHead(range ? 206 : 200, headers)
      if (request.method === 'HEAD') {
        response.end()
        return true
      }

      response.setTimeout(STREAM_IDLE_TIMEOUT, () => response.destroy())
      const stream = handle.createReadStream({ start, end, highWaterMark: STREAM_CHUNK_SIZE, autoClose: false })
      try {
        await pipeline(stream, response, { signal })
      } catch {
        // Once streaming has begun, a short or cancelled response must not append a JSON error.
        if (!response.destroyed) response.destroy()
      }
      return true
    } finally {
      await handle.close().catch(() => {})
    }
  }

  return { readMediaKind, serveMedia }
}

module.exports = { createLanMedia, createMediaPathResolver, isLocalPath, comparablePath, OPEN_FLAGS }
