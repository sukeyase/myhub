'use strict'

const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { createHmac, randomBytes } = require('node:crypto')
const { createMediaPathResolver, isLocalPath, comparablePath, OPEN_FLAGS } = require('./lan-media')
const { selectCatalogTable, VISIBLE_CATALOG_RESOURCE } = require('./lan-catalog')
const { identityToTableName } = require('../database/resource-identity')
const { readDisguiseMode } = require('./lan-cover')
const { detectImageFormat } = require('../utils/folder-cover-cache')
const { readZipAlbum } = require('../utils/archive-protocol')
const { hasPrivateBoundary, isPrivatePathAsync } = require('../private/ordinary-boundary')
const { readWindowAsync } = require('../services/text-chunk-reader')
const { detectBom, detectEncoding, scanEncodedUnits } = require('../services/text-encoding')

const DIMENSION_LIMIT = 8192
const IMAGE_LIMIT = 20 * 1024 * 1024
const TEXT_LIMIT = 8 * 1024 * 1024
const PAGE_LIMIT = 2048
const DIRECTORY_LIMIT = 4096
const BLOCK_LENGTH = 3600
const CHAPTER_LIMIT = 256
const TYPES = { image: 'singleImage', album: 'manga', text: 'novel' }
const FORMATS = new Map([
  ['.jpg', ['jpeg', 'image/jpeg']], ['.jpeg', ['jpeg', 'image/jpeg']],
  ['.png', ['png', 'image/png']], ['.webp', ['webp', 'image/webp']],
  ['.gif', ['gif', 'image/gif']], ['.bmp', ['bmp', 'image/bmp']],
])
const sortNames = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const fieldValue = field => field && typeof field === 'object' && Object.hasOwn(field, 'value') ? field.value : field
const extension = name => path.extname(name).toLowerCase()
const fingerprint = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')

async function checkedStat(file) {
  if (!isLocalPath(file) ||
      (hasPrivateBoundary() && await isPrivatePathAsync(file, { includeAncestors: true }))) return null
  const stat = await fs.lstat(file, { bigint: true })
  return !stat.isSymbolicLink() &&
    comparablePath(await fs.realpath(file)) === comparablePath(file) ? stat : null
}

async function withFile(file, expected, maximum, read) {
  if (!expected?.isFile() || expected.size > BigInt(maximum)) return null
  const fd = await fs.open(file, OPEN_FLAGS)
  try {
    const identity = fingerprint(expected)
    if (fingerprint(await fd.stat({ bigint: true })) !== identity) return null
    const result = await read(fd, Number(expected.size))
    const after = await checkedStat(file)
    return after && fingerprint(after) === identity ? result : null
  } finally {
    await fd.close()
  }
}

function jpegDimensions(bytes) {
  for (let i = 2; i + 3 < bytes.length;) {
    if (bytes[i++] !== 0xff) return null
    while (bytes[i] === 0xff) i++
    const marker = bytes[i++]
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(i)
    if (length < 2 || i + length > bytes.length) return null
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return length >= 8 ? [bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3)] : null
    }
    i += length
  }
  return null
}

function dimensions(bytes, kind) {
  if (kind === 'jpeg') return jpegDimensions(bytes)
  if (kind === 'png' && bytes.length >= 24 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  }
  if (kind === 'gif' && bytes.length >= 13) return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)]
  if (kind === 'bmp' && bytes.length >= 26) {
    const headerSize = bytes.readUInt32LE(14)
    if (headerSize === 12) return [bytes.readUInt16LE(18), bytes.readUInt16LE(20)]
    if (headerSize >= 40 && bytes.length >= 14 + headerSize) return [bytes.readInt32LE(18), Math.abs(bytes.readInt32LE(22))]
  }
  if (kind === 'webp' && bytes.length >= 30) {
    const header = bytes.toString('ascii', 12, 16)
    if (header === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1]
    if (header === 'VP8L' && bytes[20] === 0x2f) {
      const encoded = bytes.readUInt32LE(21)
      return [(encoded & 0x3fff) + 1, ((encoded >>> 14) & 0x3fff) + 1]
    }
    if (header === 'VP8 ' && bytes.readUIntBE(23, 3) === 0x9d012a) {
      return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
    }
  }
  return null
}

function imageBody(file, bytes) {
  const format = FORMATS.get(extension(file))
  if (!format || !bytes || bytes.length > IMAGE_LIMIT) return null
  const detected = detectImageFormat(bytes)
  if (format[0] === 'gif' && !['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return null
  if (detected?.mime !== format[1]) return null
  const size = dimensions(bytes, format[0])
  return size?.every(edge => edge > 0 && edge <= DIMENSION_LIMIT) ? { bytes, mime: format[1] } : null
}

async function readImage(file, stat) {
  return withFile(file, stat, IMAGE_LIMIT, async (fd, size) => {
    const bytes = Buffer.alloc(size)
    let position = 0
    while (position < size) {
      const { bytesRead } = await fd.read(bytes, position, size - position, position)
      if (!bytesRead) return null
      position += bytesRead
    }
    return imageBody(file, bytes)
  })
}

function makePages(count) {
  if (!count) return null
  return { json: { pageCount: count, pages: Array.from({ length: count }, (_, index) => ({ index })) } }
}

function orderedNames(names) {
  return names.sort((a, b) => sortNames.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0))
}

async function readAlbum(file, stat, index, signal) {
  if (stat.isDirectory()) {
    const names = []
    let scanned = 0
    const directory = await fs.opendir(file)
    for await (const entry of directory) {
      if (signal.aborted || ++scanned > DIRECTORY_LIMIT) return null
      if (entry.isFile() && FORMATS.has(extension(entry.name))) names.push(entry.name)
      if (names.length > PAGE_LIMIT) return null
    }
    if (index === undefined) return makePages(names.length)
    const name = orderedNames(names)[index]
    if (!name) return null
    const page = path.join(file, name)
    return readImage(page, await checkedStat(page))
  }
  if (!['.cbz', '.zip'].includes(extension(file))) return null
  return withFile(file, stat, Number.MAX_SAFE_INTEGER, async (fd, size) => {
    return readZipAlbum(fd, size, entries => {
      if (signal.aborted) return null
      const names = entries.filter(name => name.length <= 512 && !name.includes('\\') &&
        name.split('/').every(part => part && part !== '.' && part !== '..') &&
        FORMATS.has(extension(name)))
      if (names.length > PAGE_LIMIT || new Set(names).size !== names.length) return null
      return index === undefined ? makePages(names.length) : orderedNames(names)[index]
    }, (name, bytes) => imageBody(name, bytes))
  })
}

function scalarBoundary(text, index) {
  const unit = text.charCodeAt(index)
  return unit >= 0xdc00 && unit <= 0xdfff ? index - 1 : index
}

async function decodeNovel(fd, size, start, encoding, signal) {
  const decoder = new TextDecoder(encoding, { fatal: true, ignoreBOM: true })
  const parts = []
  for (let position = start; position < size;) {
    if (signal.aborted) return null
    const window = await readWindowAsync(fd, position, null)
    if (!window.bytesRead || position + window.bytesRead > size) return null
    position += window.bytesRead
    parts.push(decoder.decode(window.buffer, { stream: position < size }))
  }
  return parts.join('')
}

async function indexNovel(fd, size, signal) {
  const probe = Buffer.alloc(Math.min(16384, size))
  const { bytesRead } = await fd.read(probe, 0, probe.length, 0)
  const sample = probe.subarray(0, bytesRead)
  const bom = detectBom(sample)
  const detected = bom ? null : detectEncoding(sample, { previewLength: 0 })
  const utf8 = scanEncodedUnits(sample, 'utf-8', { final: bytesRead === size })
  const wide = detected?.encoding === 'utf-16le' || detected?.encoding === 'utf-16be'
  const encoding = bom?.encoding ?? (wide ? detected.encoding : utf8.failed ? 'gb18030' : 'utf-8')
  if (!['utf-8', 'utf-16le', 'utf-16be', 'gb18030'].includes(encoding)) return null
  let text
  try {
    text = await decodeNovel(fd, size, bom?.length ?? 0, encoding, signal)
  } catch (error) {
    if (bom || encoding !== 'utf-8' || error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error
    text = await decodeNovel(fd, size, 0, 'gb18030', signal)
  }
  if (text === null || text.includes('\0')) return null
  const boundaries = [0]
  for (let cursor = 0; cursor < text.length;) {
    cursor = scalarBoundary(text, Math.min(cursor + BLOCK_LENGTH, text.length))
    boundaries.push(cursor)
  }
  const chapters = []
  const headings = /^(?:#{1,6}[ \t]+([^\r\n]{1,180})|(第[^\r\n]{1,40}[章节卷回部][^\r\n]{0,130}))[ \t]*$/gmu
  for (const match of text.matchAll(headings)) {
    chapters.push({ title: (match[1] ?? match[2]).trim(), offset: match.index })
    if (chapters.length >= CHAPTER_LIMIT) break
  }
  return { text, chapters, boundaries }
}

function novelPage(index, offset) {
  const { text, chapters, boundaries } = index
  if (offset > text.length || scalarBoundary(text, offset) !== offset) return { invalid: true }
  const following = boundaries.findIndex(boundary => boundary > offset)
  const nextOffset = following < 0 ? text.length : boundaries[following]
  const previous = boundaries.findLast(boundary => boundary < offset)
  return { json: {
    text: text.slice(offset, nextOffset), offset, nextOffset,
    prevOffset: previous ?? null,
    eof: nextOffset === text.length,
    progress: text.length ? nextOffset * 100 / text.length : 100,
    chapters,
  } }
}

function createLanReadingKey(keyPath) {
  let key
  let pending
  async function initialize() {
    try {
      await fs.writeFile(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code !== 'EEXIST') return null
    }
    const stat = await checkedStat(keyPath)
    if (stat?.size !== 32n) return null
    const candidate = await withFile(keyPath, stat, 32, fd => fd.readFile())
    if (candidate?.length !== 32) return null
    key = candidate
    return key
  }
  return async () => {
    if (key) return key
    pending ??= initialize().catch(() => null).finally(() => { pending = undefined })
    return pending
  }
}

function createLanReader({ Database, resolveDatabasePath, resolveMediaPath = createMediaPathResolver(), getReadingKey }) {
  // Reuse the decoded index across neighboring requests for one verified file generation.
  let cachedNovel

  function readSource(reference) {
    const { databasePath, type, id } = reference
    if (resolveDatabasePath() !== databasePath) return null
    const table = identityToTableName(type)
    const db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      if (readDisguiseMode(db) !== false) return null
      const row = db.prepare('SELECT jsonData FROM (' + selectCatalogTable(table) + ')' +
        ' WHERE id = ? AND type = ? AND ' + VISIBLE_CATALOG_RESOURCE).get(id, type)
      const record = row && JSON.parse(row.jsonData)
      const storedPath = fieldValue(record?.resourcePath) || fieldValue(record?.filePath)
      const binding = fieldValue(record?.storageBinding) ?? null
      if (!isLocalPath(storedPath) || (binding !== null && (binding.version !== 1 || !binding.stableId))) return null
      return { storedPath, binding }
    } finally {
      db.close()
    }
  }

  async function resolve(reference, signal) {
    if (hasPrivateBoundary() && await isPrivatePathAsync(reference.databasePath)) return null
    const source = readSource(reference)
    if (!source || signal?.aborted ||
        (hasPrivateBoundary() && await isPrivatePathAsync(source.storedPath))) return null
    const resolved = await resolveMediaPath(source.binding, source.storedPath)
    if (!resolved?.success || resolved.status !== 'AVAILABLE' || signal?.aborted) return null
    const file = resolved.resolvedPath
    const stat = await checkedStat(file)
    return stat && { file, stat, source }
  }

  async function stillCurrent(reference, opened, signal) {
    if (signal?.aborted || (hasPrivateBoundary() &&
        (await isPrivatePathAsync(reference.databasePath) || await isPrivatePathAsync(opened.source.storedPath)))) return false
    const stat = await checkedStat(opened.file)
    return stat && fingerprint(stat) === fingerprint(opened.stat) &&
      !signal?.aborted && JSON.stringify(readSource(reference)) === JSON.stringify(opened.source)
  }

  async function readReaderKind(reference) {
    if (!Object.values(TYPES).includes(reference.type)) return undefined
    try {
      const opened = await resolve(reference)
      if (!opened || !await stillCurrent(reference, opened)) return undefined
      const { file, stat } = opened
      if (reference.type === TYPES.image && stat.isFile() && FORMATS.has(extension(file))) {
        return extension(file) === '.gif' ? 'gif' : 'image'
      }
      if (reference.type === TYPES.album && (stat.isDirectory() ||
          (stat.isFile() && ['.cbz', '.zip'].includes(extension(file))))) return 'album'
      if (reference.type === TYPES.text && stat.isFile() && stat.size <= BigInt(TEXT_LIMIT) &&
          ['.txt', '.md'].includes(extension(file))) return 'text'
    } catch {
      return undefined
    }
  }

  async function readLanReader({ reference, kind, index, offset, libraryId, signal }) {
    if (reference.type !== TYPES[kind]) return null
    try {
      const opened = await resolve(reference, signal)
      if (!opened) return null
      const { file, stat } = opened
      let result
      if (kind === 'image' && FORMATS.has(extension(file))) result = await readImage(file, stat)
      if (kind === 'album') result = await readAlbum(file, stat, index, signal)
      if (kind === 'text' && ['.txt', '.md'].includes(extension(file))) {
        const identity = JSON.stringify([reference.databasePath, file, fingerprint(stat)])
        let indexed = cachedNovel?.identity === identity ? cachedNovel.indexed : null
        if (!indexed) {
          indexed = await withFile(file, stat, TEXT_LIMIT, (fd, size) => indexNovel(fd, size, signal))
        }
        if (indexed && await stillCurrent(reference, opened, signal)) {
          cachedNovel = { identity, indexed }
          result = novelPage(indexed, offset)
        }
        if (result?.json && !signal.aborted) {
          const readingId = await readReadingId(reference, libraryId)
          if (readingId) result.json.readingId = readingId
        }
      }
      return result && await stillCurrent(reference, opened, signal) ? result : null
    } catch {
      return null
    }
  }

  async function readReadingId(reference, libraryId) {
    if (!libraryId || !getReadingKey || reference.type !== TYPES.text) return undefined
    const key = await getReadingKey().catch(() => null)
    return key ? createHmac('sha256', key)
      .update(JSON.stringify([libraryId, reference.type, reference.id]))
      .digest().subarray(0, 16).toString('base64url') : undefined
  }

  return { readLanReader, readReaderKind, readReadingId }
}

module.exports = { createLanReader, createLanReadingKey, checkedStat, withFile, dimensions }
