const fs = require('node:fs/promises')
const path = require('node:path')
const AdmZip = require('adm-zip')
const { hasPrivateBoundary, isPrivatePathAsync } = require('../private/ordinary-boundary')

const MAX_CACHED_BYTES = 48 * 1024 * 1024
const MAX_ARCHIVES = 2
const EOCD_FIXED_SIZE = 22
const EOCD_MAX_COMMENT_SIZE = 0xffff
const EOCD_MAX_TAIL_SIZE = EOCD_FIXED_SIZE + EOCD_MAX_COMMENT_SIZE
const MAX_CENTRAL_DIRECTORY_BYTES = 128 * 1024 * 1024
const MAX_PREVIEW_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024
const MAX_PREVIEW_ARCHIVE_FALLBACK_BYTES = 16 * 1024 * 1024
const DEFAULT_MAX_PREVIEW_ENTRY_BYTES = 20 * 1024 * 1024
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50
const cachedArchives = new Map()
const pendingArchives = new Map()

function archiveIdentity(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

async function openArchive(archivePath) {
  if (hasPrivateBoundary() && await isPrivatePathAsync(archivePath)) throw new Error('RESOURCE_NOT_AVAILABLE')
  const stat = await fs.stat(archivePath, { bigint: true })
  const identity = archiveIdentity(stat)
  const cached = cachedArchives.get(archivePath)
  if (cached?.identity === identity) {
    cachedArchives.delete(archivePath)
    cachedArchives.set(archivePath, cached)
    return cached.archive
  }
  cachedArchives.delete(archivePath)

  const pending = pendingArchives.get(archivePath)
  if (pending?.identity === identity) return pending.result

  const result = (async () => {
    const file = await fs.open(archivePath)
    try {
      if (archiveIdentity(await file.stat({ bigint: true })) !== identity) {
        throw new Error('压缩包已变化，请重新打开')
      }
      const bytes = await file.readFile()
      if (archiveIdentity(await file.stat({ bigint: true })) !== identity) {
        throw new Error('压缩包已变化，请重新打开')
      }

      const archive = new AdmZip(bytes)
      if (bytes.length <= MAX_CACHED_BYTES && pendingArchives.get(archivePath)?.result === result) {
        cachedArchives.set(archivePath, { identity, archive, bytes: bytes.length })
        let total = Array.from(cachedArchives.values()).reduce((sum, current) => sum + current.bytes, 0)
        for (const [key, value] of cachedArchives) {
          if (total <= MAX_CACHED_BYTES && cachedArchives.size <= MAX_ARCHIVES) break
          total -= value.bytes
          cachedArchives.delete(key)
        }
      }
      return archive
    } finally {
      await file.close()
    }
  })()
  pendingArchives.set(archivePath, { identity, result })
  try {
    return await result
  } finally {
    if (pendingArchives.get(archivePath)?.result === result) pendingArchives.delete(archivePath)
  }
}

async function readExactly(file, byteLength, position) {
  const buffer = Buffer.alloc(byteLength)
  let offset = 0
  while (offset < byteLength) {
    const { bytesRead } = await file.read(buffer, offset, byteLength - offset, position + offset)
    if (bytesRead === 0) return null
    offset += bytesRead
  }
  return buffer
}

function findEndOfCentralDirectory(tail, absoluteTailOffset) {
  for (let offset = tail.length - EOCD_FIXED_SIZE; offset >= 0; offset -= 1) {
    if (tail.readUInt32LE(offset) !== EOCD_SIGNATURE) continue
    const commentLength = tail.readUInt16LE(offset + 20)
    if (offset + EOCD_FIXED_SIZE + commentLength !== tail.length) continue

    const diskNumber = tail.readUInt16LE(offset + 4)
    const centralDirectoryDisk = tail.readUInt16LE(offset + 6)
    const diskEntryCount = tail.readUInt16LE(offset + 8)
    const entryCount = tail.readUInt16LE(offset + 10)
    const centralDirectorySize = tail.readUInt32LE(offset + 12)
    const centralDirectoryOffset = tail.readUInt32LE(offset + 16)
    const endOffset = absoluteTailOffset + offset

    if (diskNumber !== 0 || centralDirectoryDisk !== 0 || diskEntryCount !== entryCount) return null
    if (diskEntryCount === 0xffff || entryCount === 0xffff || centralDirectorySize === 0xffffffff || centralDirectoryOffset === 0xffffffff) return null
    if (centralDirectoryOffset + centralDirectorySize !== endOffset) return null
    return { entryCount, centralDirectorySize, centralDirectoryOffset, endOffset }
  }
  return null
}

function containsSpecialNameExtraField(extra) {
  let offset = 0
  while (offset + 4 <= extra.length) {
    const identifier = extra.readUInt16LE(offset)
    const fieldLength = extra.readUInt16LE(offset + 2)
    offset += 4
    if (offset + fieldLength > extra.length) return true
    if (identifier === 0x0001 || identifier === 0x7075) return true
    offset += fieldLength
  }
  return offset !== extra.length
}

async function readStandardZipDirectory(file, fileSize, maxDirectoryBytes = MAX_CENTRAL_DIRECTORY_BYTES, includeEntries = false) {
  if (!Number.isSafeInteger(fileSize) || fileSize < EOCD_FIXED_SIZE) return null
  const tailLength = Math.min(fileSize, EOCD_MAX_TAIL_SIZE)
  const tailOffset = fileSize - tailLength
  const tail = await readExactly(file, tailLength, tailOffset)
  if (!tail) return null

  const end = findEndOfCentralDirectory(tail, tailOffset)
  if (!end || end.centralDirectorySize > maxDirectoryBytes) return null
  if (end.centralDirectoryOffset + end.centralDirectorySize > fileSize) return null

  const bytes = await readExactly(file, end.centralDirectorySize, end.centralDirectoryOffset)
  if (!bytes) return null

  const names = []
  const entries = includeEntries ? [] : null
  let offset = 0
  for (let index = 0; index < end.entryCount; index += 1) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== CENTRAL_DIRECTORY_SIGNATURE) return null
    const flags = bytes.readUInt16LE(offset + 8)
    const method = bytes.readUInt16LE(offset + 10)
    const compressedSize = bytes.readUInt32LE(offset + 20)
    const uncompressedSize = bytes.readUInt32LE(offset + 24)
    const nameLength = bytes.readUInt16LE(offset + 28)
    const extraLength = bytes.readUInt16LE(offset + 30)
    const commentLength = bytes.readUInt16LE(offset + 32)
    const diskStart = bytes.readUInt16LE(offset + 34)
    const localHeaderOffset = bytes.readUInt32LE(offset + 42)
    const recordLength = 46 + nameLength + extraLength + commentLength
    if (offset + recordLength > bytes.length) return null
    if ((flags & 0x2061) !== 0) return null
    if (diskStart !== 0 || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) return null

    const nameStart = offset + 46
    const name = bytes.subarray(nameStart, nameStart + nameLength).toString('utf8')
    const extra = bytes.subarray(nameStart + nameLength, nameStart + nameLength + extraLength)
    if (containsSpecialNameExtraField(extra)) return null
    if (name.includes('\ufffd')) return null
    names.push(name)
    const unixMode = bytes.readUInt32LE(offset + 38) >>> 16
    const linked = (unixMode & 0xf000) === 0xa000
    entries?.push({ name, flags, method, compressedSize, uncompressedSize, localHeaderOffset, linked })
    offset += recordLength
  }
  if (offset !== bytes.length) return null
  return { names, entries, centralDirectorySize: end.centralDirectorySize }
}

async function withStandardZipDirectory(archivePath, readDirectory, maxDirectoryBytes = MAX_CENTRAL_DIRECTORY_BYTES, includeEntries = false) {
  if (hasPrivateBoundary() && await isPrivatePathAsync(archivePath)) throw new Error('RESOURCE_NOT_AVAILABLE')
  const initialStat = await fs.stat(archivePath, { bigint: true })
  const identity = archiveIdentity(initialStat)
  const file = await fs.open(archivePath, 'r')
  try {
    const openedStat = await file.stat({ bigint: true })
    if (archiveIdentity(openedStat) !== identity) throw new Error('压缩包已变化，请重新打开')
    const directory = await readStandardZipDirectory(file, Number(openedStat.size), maxDirectoryBytes, includeEntries)
    if (!directory) return null
    const result = await readDirectory(file, directory)
    if (archiveIdentity(await file.stat({ bigint: true })) !== identity) throw new Error('压缩包已变化，请重新打开')
    return result
  } finally {
    await file.close()
  }
}

async function listArchiveEntriesFast(archivePath) {
  const fastNames = await withStandardZipDirectory(archivePath, async (_file, directory) => directory.names)
  if (fastNames !== null) return fastNames
  const archive = await openArchive(archivePath)
  return archive.getEntries().map(entry => entry.entryName)
}

function isSafePreviewLimit(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

async function inflateRawBounded(bytes, maxOutputBytes) {
  return new Promise((resolve, reject) => {
    require('node:zlib').inflateRaw(bytes, { maxOutputLength: maxOutputBytes }, (error, output) => {
      if (error) reject(error)
      else resolve(output)
    })
  })
}

async function readStandardZipEntry(file, fileSize, entry, maxOutputBytes) {
  if (!entry || entry.uncompressedSize > maxOutputBytes || entry.compressedSize > maxOutputBytes) return null
  if ((entry.flags & 0x2061) !== 0 || (entry.flags & 0x0001) !== 0) return null

  const localHeader = await readExactly(file, 30, entry.localHeaderOffset)
  if (!localHeader || localHeader.readUInt32LE(0) !== LOCAL_FILE_HEADER_SIGNATURE) return null
  const localFlags = localHeader.readUInt16LE(6)
  const localMethod = localHeader.readUInt16LE(8)
  const nameLength = localHeader.readUInt16LE(26)
  const extraLength = localHeader.readUInt16LE(28)
  if (localMethod !== entry.method || (localFlags & 0x2061) !== 0 || (localFlags & 0x0001) !== 0) return null

  const localName = await readExactly(file, nameLength, entry.localHeaderOffset + 30)
  if (!localName || localName.toString('utf8') !== entry.name) return null
  const dataOffset = entry.localHeaderOffset + 30 + nameLength + extraLength
  if (!Number.isSafeInteger(dataOffset) || dataOffset + entry.compressedSize > fileSize) return null
  const compressed = await readExactly(file, entry.compressedSize, dataOffset)
  if (!compressed) return null

  let output
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) return null
    output = compressed
  } else if (entry.method === 8) {
    output = await inflateRawBounded(compressed, maxOutputBytes)
  } else {
    return null
  }
  if (output.length !== entry.uncompressedSize || output.length > maxOutputBytes) return null
  return output
}

/**
 * Reads one selected ZIP entry without loading the archive body. ZIP64 and
 * unsupported central directories fall back only when the complete archive
 * is small enough to keep the fallback bounded.
 */
async function readFirstArchiveEntryBufferBounded(archivePath, selectEntryName, options = {}) {
  if (typeof selectEntryName !== 'function') return null
  const maxEntryBytes = Math.min(isSafePreviewLimit(options.maxEntryBytes, DEFAULT_MAX_PREVIEW_ENTRY_BYTES), DEFAULT_MAX_PREVIEW_ENTRY_BYTES)
  const maxFallbackArchiveBytes = Math.min(isSafePreviewLimit(options.maxFallbackArchiveBytes, MAX_PREVIEW_ARCHIVE_FALLBACK_BYTES), MAX_PREVIEW_ARCHIVE_FALLBACK_BYTES)

  const fastResult = await withStandardZipDirectory(archivePath, async (file, directory) => {
    const entryName = selectEntryName(directory.entries.map(entry => ({
      name: entry.name,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      method: entry.method,
    })))
    const entry = directory.entries.find(candidate => candidate.name === entryName)
    if (!entry) return null
    const stat = await file.stat({ bigint: true })
    return readStandardZipEntry(file, Number(stat.size), entry, maxEntryBytes)
  }, MAX_PREVIEW_CENTRAL_DIRECTORY_BYTES, true)
  if (fastResult !== null) return fastResult

  if (hasPrivateBoundary() && await isPrivatePathAsync(archivePath)) throw new Error('RESOURCE_NOT_AVAILABLE')
  const stat = await fs.stat(archivePath)
  if (!Number.isSafeInteger(stat.size) || stat.size > maxFallbackArchiveBytes) return null
  const archive = await openArchive(archivePath)
  const entries = archive.getEntries()
  const entryName = selectEntryName(entries.map(entry => ({
    name: entry.entryName,
    compressedSize: entry.header.compressedSize,
    uncompressedSize: entry.header.size,
    method: entry.header.method,
  })))
  const entry = entries.find(candidate => candidate.entryName === entryName)
  if (!entry || entry.header.size > maxEntryBytes || entry.header.compressedSize > maxEntryBytes) return null
  const output = entry.getData()
  return output.length <= maxEntryBytes && output.length === entry.header.size ? output : null
}

async function readArchiveEntryBufferBounded(archivePath, entryName, options = {}) {
  if (typeof entryName !== 'string') return null
  return readFirstArchiveEntryBufferBounded(archivePath, entries => (
    entries.some(entry => entry.name === entryName) ? entryName : null
  ), options)
}

function parseArchiveRequestUrl(requestUrl, platform = process.platform) {
  const url = new URL(requestUrl)
  if (url.protocol !== 'archive:' || url.host || !url.hash) return null
  let archivePath = decodeURIComponent(url.pathname)
  const entryName = decodeURIComponent(url.hash.slice(1))
  const nativePath = platform === 'win32' ? path.win32 : path.posix
  if (platform === 'win32' && /^\/[A-Za-z]:/.test(archivePath)) archivePath = archivePath.slice(1)
  archivePath = nativePath.normalize(archivePath)
  if (!nativePath.isAbsolute(archivePath) || !entryName) return null
  return { archivePath, entryName }
}

async function readArchiveEntryBuffer(requestUrl) {
  const entry = parseArchiveRequestUrl(requestUrl)
  if (!entry) return Buffer.alloc(0)
  const archive = await openArchive(entry.archivePath)
  const file = archive.getEntry(entry.entryName)
  return file ? file.getData() : Buffer.alloc(0)
}

async function readZipAlbum(file, size, select, projectImage) {
  const directory = await readStandardZipDirectory(file, size, MAX_PREVIEW_CENTRAL_DIRECTORY_BYTES, true)
  if (!directory) return null
  const entries = directory.entries.filter(entry => !entry.linked && [0, 8].includes(entry.method) &&
    entry.uncompressedSize > 0 && entry.uncompressedSize <= DEFAULT_MAX_PREVIEW_ENTRY_BYTES &&
    entry.compressedSize <= DEFAULT_MAX_PREVIEW_ENTRY_BYTES)
  const selected = select(entries.map(entry => entry.name))
  if (typeof selected !== 'string') return selected ?? null
  const entry = entries.find(candidate => candidate.name === selected)
  const bytes = await readStandardZipEntry(file, size, entry, DEFAULT_MAX_PREVIEW_ENTRY_BYTES)
  return bytes && projectImage(selected, bytes)
}

module.exports = {
  readZipAlbum,
  parseArchiveRequestUrl,
  readArchiveEntryBuffer,
  listArchiveEntriesFast,
  openArchive,
  readFirstArchiveEntryBufferBounded,
  readArchiveEntryBufferBounded,
}
