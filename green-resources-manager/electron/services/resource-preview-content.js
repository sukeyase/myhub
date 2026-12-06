const fs = require('node:fs/promises')
const path = require('node:path')
const {
  readArchiveEntryBufferBounded,
  readFirstArchiveEntryBufferBounded,
} = require('../utils/archive-protocol')

const MAX_EMBEDDED_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_AUDIO_METADATA_BYTES = 32 * 1024 * 1024
const MAX_EBOOK_METADATA_BYTES = 2 * 1024 * 1024
const MAX_MP4_ATOMS = 4096
const MAX_MP4_DEPTH = 8
const IMAGE_EXTENSION = /\.(?:jpe?g|png|gif|webp|bmp|svg|tiff?|avif|heic)$/i
const MANGA_TYPES = new Set(['manga', 'comic', 'comics', 'comicbook', '漫画', '漫画资源'])
const ROLE_COMPANION_TYPES = new Set([
  'anime', 'audio', 'audiofolder', 'book', 'comic', 'comics', 'comicbook', 'ebook', 'game', 'image', 'imagefolder', 'manga',
  'novel', 'photo', 'photofolder', 'picture', 'picturefolder', 'singleimage', 'soft', 'software', 'song', 'video', 'videofolder',
  '漫画', '漫画资源', '图片', '图片文件', '音频', '小说', '番剧', '游戏', '软件',
])
const COVER_NAMES = ['cover', 'poster', 'folder', 'thumb', 'front']

async function readExactly(file, byteLength, position) {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0 || !Number.isSafeInteger(position) || position < 0) return null
  const buffer = Buffer.alloc(byteLength)
  let offset = 0
  while (offset < byteLength) {
    const { bytesRead } = await file.read(buffer, offset, byteLength - offset, position + offset)
    if (bytesRead === 0) return null
    offset += bytesRead
  }
  return buffer
}

function portableBasename(filePath) {
  return String(filePath).split(/[\\/]/).filter(Boolean).at(-1) || ''
}

function portableStem(filePath) {
  const basename = portableBasename(filePath)
  const extensionIndex = basename.lastIndexOf('.')
  return extensionIndex > 0 ? basename.slice(0, extensionIndex) : basename
}

function compareNames(left, right) {
  const a = left.toLowerCase()
  const b = right.toLowerCase()
  if (a < b) return -1
  if (a > b) return 1
  return left < right ? -1 : left > right ? 1 : 0
}

function coverNameRank(name, stem) {
  const basename = portableBasename(name)
  const extensionIndex = basename.lastIndexOf('.')
  const imageStem = (extensionIndex > 0 ? basename.slice(0, extensionIndex) : basename).toLowerCase()
  const normalizedStem = String(stem || '').toLowerCase()
  if (normalizedStem && imageStem === normalizedStem) return 0
  if (normalizedStem && new RegExp(`^${escapeRegExp(normalizedStem)}[-_. ](?:${COVER_NAMES.join('|')})(?:[-_. ]|$)`).test(imageStem)) return 1
  const roleIndex = COVER_NAMES.findIndex(role => imageStem === role || imageStem.startsWith(`${role}-`) || imageStem.startsWith(`${role}_`) || imageStem.startsWith(`${role}.`) || imageStem.startsWith(`${role} `))
  return roleIndex >= 0 ? 2 + roleIndex : 10
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function selectPreferredImage(items, stem = '', { allowGenericRoles = true, allowArbitrary = true } = {}) {
  const images = items
    .filter(item => IMAGE_EXTENSION.test(item.name || item))
    .filter(item => {
      const rank = coverNameRank(item.name || item, stem)
      return rank < 2 || (allowGenericRoles && rank < 10) || allowArbitrary
    })
    .sort((left, right) => {
      const leftName = left.name || left
      const rightName = right.name || right
      return coverNameRank(leftName, stem) - coverNameRank(rightName, stem) || compareNames(leftName, rightName)
    })
  return images[0] ?? null
}

function normalizedResourceType(resourceType) {
  const normalized = String(resourceType || '').trim().toLowerCase().replace(/[\s_-]/g, '')
  if (normalized.includes('漫画') || normalized.includes('manga')) return 'manga'
  if (['comic', 'comics', 'comicbook'].includes(normalized)) return 'manga'
  if (['soft', 'software', '应用', '软件'].includes(normalized)) return 'software'
  if (['book', 'ebook', 'novel', '小说'].includes(normalized)) return 'novel'
  if (['audio', 'audiofolder', 'music', 'song', '音频'].includes(normalized)) return 'audio'
  if (['game', '游戏'].includes(normalized)) return 'game'
  if (['video', 'videofolder', 'movie', 'animation', 'anime', '番剧'].includes(normalized)) return 'video'
  if (['image', 'imagefolder', 'singleimage', 'photo', 'photofolder', 'picture', 'picturefolder', '图片', '图片文件'].includes(normalized)) return 'image'
  return normalized
}

async function findSidecarImage(filePath, isDirectory, resourceType) {
  const containingDirectory = isDirectory ? filePath : path.dirname(filePath)
  const stem = isDirectory ? portableBasename(filePath) : portableStem(filePath)
  const entries = await fs.readdir(containingDirectory, { withFileTypes: true })
  const type = normalizedResourceType(resourceType)
  const isManga = type === 'manga'
  const allowGenericRoles = isDirectory || ROLE_COMPANION_TYPES.has(type)
  const candidate = selectPreferredImage(entries
    .filter(entry => entry.isFile())
    .map(entry => ({ name: entry.name, isImage: IMAGE_EXTENSION.test(entry.name) }))
    .filter(entry => entry.isImage), stem, {
    allowGenericRoles,
    allowArbitrary: isDirectory && isManga,
  })
  if (!candidate) return null
  return path.join(containingDirectory, candidate.name)
}

async function findPreviewSidecar({ filePath, resourceType, isDirectory } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null
  try {
    const stat = await fs.stat(filePath)
    const directory = Boolean(isDirectory || stat.isDirectory())
    if (!directory && stat.isFile() && IMAGE_EXTENSION.test(filePath)) return null
    if (!directory && !stat.isFile()) return null
    return await findSidecarImage(filePath, directory, resourceType)
  } catch {
    return null
  }
}

function readNullTerminated(bytes, offset, wide = false) {
  if (wide) {
    for (let cursor = offset; cursor + 1 < bytes.length; cursor += 2) {
      if (bytes[cursor] === 0 && bytes[cursor + 1] === 0) return cursor + 2
    }
    return -1
  }
  const end = bytes.indexOf(0, offset)
  return end < 0 ? -1 : end + 1
}

function parseApicFrame(frame, unsynchronized = false) {
  if (frame.length < 5) return null
  const encoding = frame[0]
  const mimeEnd = readNullTerminated(frame, 1)
  if (mimeEnd < 0 || mimeEnd >= frame.length) return null
  const pictureType = frame[mimeEnd]
  const imageOffset = readNullTerminated(frame, mimeEnd + 1, encoding === 1 || encoding === 2)
  if (imageOffset < 0 || imageOffset >= frame.length) return null
  const rawImageBytes = frame.subarray(imageOffset)
  const imageBytes = unsynchronized ? removeId3Unsynchronization(rawImageBytes) : rawImageBytes
  if (imageBytes.length === 0 || imageBytes.length > MAX_EMBEDDED_IMAGE_BYTES) return null
  return { pictureType, imageBytes: Buffer.from(imageBytes) }
}

function removeId3Unsynchronization(bytes) {
  const output = Buffer.allocUnsafe(bytes.length)
  let writeOffset = 0
  for (let readOffset = 0; readOffset < bytes.length; readOffset += 1) {
    const value = bytes[readOffset]
    output[writeOffset++] = value
    if (value === 0xff && bytes[readOffset + 1] === 0x00) readOffset += 1
  }
  return output.subarray(0, writeOffset)
}

function readSynchsafe32(bytes, offset) {
  if (offset + 4 > bytes.length || [0, 1, 2, 3].some(index => (bytes[offset + index] & 0x80) !== 0)) return null
  return (bytes[offset] << 21) | (bytes[offset + 1] << 14) | (bytes[offset + 2] << 7) | bytes[offset + 3]
}

async function extractId3Cover(filePath) {
  const file = await fs.open(filePath, 'r')
  try {
    const header = await readExactly(file, 10, 0)
    if (!header || header.toString('ascii', 0, 3) !== 'ID3') return null
    const majorVersion = header[3]
    if (majorVersion < 2 || majorVersion > 4) return null
    const tagSize = readSynchsafe32(header, 6)
    if (tagSize == null || tagSize > MAX_AUDIO_METADATA_BYTES) return null
    const payload = await readExactly(file, tagSize, 10)
    if (!payload) return null

    let offset = 0
    if ((header[5] & 0x40) !== 0) {
      if (payload.length < 4) return null
      const extendedSize = majorVersion === 4 ? readSynchsafe32(payload, 0) : payload.readUInt32BE(0)
      if (extendedSize == null) return null
      const skip = majorVersion === 4 ? extendedSize : 4 + extendedSize
      if (skip > payload.length) return null
      offset = skip
    }

    let firstCover = null
    while (offset + 10 <= payload.length) {
      const frameId = payload.toString('ascii', offset, offset + 4)
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break
      const size = majorVersion === 4
        ? readSynchsafe32(payload, offset + 4)
        : payload.readUInt32BE(offset + 4)
      if (size == null || size > payload.length - offset - 10) break
      const frameFlags = payload.readUInt16BE(offset + 8)
      const frame = payload.subarray(offset + 10, offset + 10 + size)
      if (frameId === 'APIC' && (frameFlags & 0x00cc) === 0) {
        const unsynchronized = (header[5] & 0x80) !== 0 || (majorVersion === 4 && (frameFlags & 0x0002) !== 0)
        const cover = parseApicFrame(frame, unsynchronized)
        if (cover) {
          if (cover.pictureType === 3) return cover.imageBytes
          if (!firstCover) firstCover = cover.imageBytes
        }
      }
      offset += 10 + size
    }
    return firstCover
  } finally {
    await file.close()
  }
}

function parseFlacPicture(bytes) {
  if (bytes.length < 32) return null
  let offset = 4
  const mimeLength = bytes.readUInt32BE(offset)
  offset += 4
  if (mimeLength > bytes.length - offset) return null
  const mime = bytes.toString('ascii', offset, offset + mimeLength)
  offset += mimeLength
  if (offset + 4 > bytes.length) return null
  const descriptionLength = bytes.readUInt32BE(offset)
  offset += 4
  if (descriptionLength > bytes.length - offset) return null
  offset += descriptionLength
  if (offset + 20 > bytes.length) return null
  offset += 16
  const imageLength = bytes.readUInt32BE(offset)
  offset += 4
  if (imageLength === 0 || imageLength > MAX_EMBEDDED_IMAGE_BYTES || imageLength > bytes.length - offset) return null
  if (!mime || mime === '-->') return null
  return Buffer.from(bytes.subarray(offset, offset + imageLength))
}

async function extractFlacCover(filePath) {
  const file = await fs.open(filePath, 'r')
  try {
    const marker = await readExactly(file, 4, 0)
    if (!marker || marker.toString('ascii') !== 'fLaC') return null
    let offset = 4
    let totalMetadataBytes = 0
    for (let count = 0; count < 1024; count += 1) {
      const header = await readExactly(file, 4, offset)
      if (!header) return null
      const isLast = (header[0] & 0x80) !== 0
      const type = header[0] & 0x7f
      const blockLength = header.readUIntBE(1, 3)
      offset += 4
      totalMetadataBytes += blockLength
      if (totalMetadataBytes > MAX_AUDIO_METADATA_BYTES) return null
      if (type === 6 && blockLength <= MAX_EMBEDDED_IMAGE_BYTES + 1024 * 1024) {
        const block = await readExactly(file, blockLength, offset)
        const cover = block && parseFlacPicture(block)
        if (cover) return cover
      }
      offset += blockLength
      if (!Number.isSafeInteger(offset)) return null
      if (isLast) return null
    }
    return null
  } finally {
    await file.close()
  }
}

async function readMp4Atom(file, offset, parentEnd) {
  if (offset + 8 > parentEnd) return null
  const header = await readExactly(file, 8, offset)
  if (!header) return null
  const size32 = header.readUInt32BE(0)
  const type = header.toString('ascii', 4, 8)
  let size = size32
  let headerSize = 8
  if (size32 === 1) {
    const largeSize = await readExactly(file, 8, offset + 8)
    if (!largeSize) return null
    const bigSize = largeSize.readBigUInt64BE(0)
    if (bigSize > BigInt(Number.MAX_SAFE_INTEGER)) return null
    size = Number(bigSize)
    headerSize = 16
  } else if (size32 === 0) {
    size = parentEnd - offset
  }
  const end = offset + size
  if (!Number.isSafeInteger(end) || size < headerSize || end > parentEnd) return null
  return { type, offset, size, headerSize, bodyStart: offset + headerSize, end }
}

async function readCovrAtom(file, atom) {
  let offset = atom.bodyStart
  while (offset + 8 <= atom.end) {
    const child = await readMp4Atom(file, offset, atom.end)
    if (!child) return null
    if (child.type === 'data') {
      const payloadStart = child.bodyStart + 8
      const payloadLength = child.end - payloadStart
      if (payloadLength > 0 && payloadLength <= MAX_EMBEDDED_IMAGE_BYTES) {
        return readExactly(file, payloadLength, payloadStart)
      }
    }
    offset = child.end
  }
  return null
}

async function findMp4CoverInRange(file, start, end, depth, counter) {
  if (depth > MAX_MP4_DEPTH) return null
  let offset = start
  while (offset + 8 <= end) {
    counter.count += 1
    if (counter.count > MAX_MP4_ATOMS) return null
    const atom = await readMp4Atom(file, offset, end)
    if (!atom) return null
    if (atom.type === 'covr') {
      const cover = await readCovrAtom(file, atom)
      if (cover) return cover
    } else if (atom.type === 'moov' || atom.type === 'udta' || atom.type === 'ilst') {
      const cover = await findMp4CoverInRange(file, atom.bodyStart, atom.end, depth + 1, counter)
      if (cover) return cover
    } else if (atom.type === 'meta') {
      const cover = await findMp4CoverInRange(file, Math.min(atom.bodyStart + 4, atom.end), atom.end, depth + 1, counter)
      if (cover) return cover
    }
    offset = atom.end
  }
  return null
}

async function extractM4aCover(filePath) {
  const file = await fs.open(filePath, 'r')
  try {
    const stat = await file.stat()
    if (!Number.isSafeInteger(stat.size)) return null
    return await findMp4CoverInRange(file, 0, stat.size, 0, { count: 0 })
  } finally {
    await file.close()
  }
}

function decodeXml(value) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&#x([\da-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)))
}

function readXmlAttribute(tag, name) {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'))
  return match ? decodeXml(match[2]) : ''
}

function resolveEpubEntry(packagePath, href) {
  const withoutFragment = href.split(/[?#]/, 1)[0]
  let decodedHref
  try {
    decodedHref = decodeURIComponent(withoutFragment)
  } catch {
    decodedHref = withoutFragment
  }
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(packagePath), decodedHref))
  if (!resolved || resolved === '.' || resolved === '..' || resolved.startsWith('../') || resolved.startsWith('/')) return ''
  return resolved
}

async function extractEpubCover(filePath) {
  const options = { maxEntryBytes: MAX_EBOOK_METADATA_BYTES }
  const containerPath = await readFirstArchiveEntryBufferBounded(filePath, entries => (
    entries.find(entry => entry.name.toLowerCase() === 'meta-inf/container.xml')?.name ?? null
  ), options)
  if (!containerPath) return null
  const containerXml = containerPath.toString('utf8')
  const rootfileTag = containerXml.match(/<rootfile\b[^>]*>/i)?.[0]
  const packagePath = rootfileTag && readXmlAttribute(rootfileTag, 'full-path')
  if (!packagePath) return null
  const packageBytes = await readArchiveEntryBufferBounded(filePath, packagePath, options)
  if (!packageBytes) return null
  const packageXml = packageBytes.toString('utf8')
  const coverMeta = [...packageXml.matchAll(/<meta\b[^>]*>/gi)]
    .map(match => match[0])
    .find(tag => readXmlAttribute(tag, 'name').toLowerCase() === 'cover')
  const coverId = coverMeta ? readXmlAttribute(coverMeta, 'content') : ''
  const items = [...packageXml.matchAll(/<item\b[^>]*>/gi)].map(match => {
    const tag = match[0]
    return {
      id: readXmlAttribute(tag, 'id'),
      href: readXmlAttribute(tag, 'href'),
      mediaType: readXmlAttribute(tag, 'media-type').toLowerCase(),
      properties: readXmlAttribute(tag, 'properties').toLowerCase().split(/\s+/),
    }
  }).filter(item => item.href && (item.mediaType.startsWith('image/') || IMAGE_EXTENSION.test(item.href)))
  const coverItems = items.filter(item => item.id === coverId || item.properties.includes('cover-image'))
  const selected = coverItems.length
    ? coverItems
    : items.filter(item => /(?:^|[/_. -])cover(?:[/_. -]|$)/i.test(item.href))
  for (const item of selected) {
    const entryName = resolveEpubEntry(packagePath, item.href)
    if (!entryName) continue
    const cover = await readArchiveEntryBufferBounded(filePath, entryName, { maxEntryBytes: MAX_EMBEDDED_IMAGE_BYTES })
    if (cover) return cover
  }
  return null
}

function isMangaType(resourceType) {
  return normalizedResourceType(resourceType) === 'manga' || MANGA_TYPES.has(String(resourceType || '').trim().toLowerCase())
}

async function extractMangaArchiveCover(filePath) {
  return readFirstArchiveEntryBufferBounded(filePath, entries => {
    const selected = selectPreferredImage(entries
      .filter(entry => entry.name && !entry.name.endsWith('/') && entry.uncompressedSize <= MAX_EMBEDDED_IMAGE_BYTES), portableStem(filePath), {
      allowArbitrary: true,
    })
    return selected?.name ?? null
  }, { maxEntryBytes: MAX_EMBEDDED_IMAGE_BYTES })
}

async function readPreviewContent({ filePath, resourceType, isDirectory, sidecarPath } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null
  try {
    const stat = await fs.stat(filePath)
    const directory = Boolean(isDirectory || stat.isDirectory())
    if (!directory && stat.isFile() && IMAGE_EXTENSION.test(filePath)) return { imagePath: filePath }
    const sidecar = sidecarPath === undefined
      ? await findSidecarImage(filePath, directory, resourceType)
      : sidecarPath
    if (sidecar) return { imagePath: sidecar }
    if (directory || !stat.isFile()) return null

    const extension = path.extname(filePath).toLowerCase()
    let imageBytes = null
    if (extension === '.epub') imageBytes = await extractEpubCover(filePath)
    else if (extension === '.mp3') imageBytes = await extractId3Cover(filePath)
    else if (extension === '.flac') imageBytes = await extractFlacCover(filePath)
    else if (extension === '.m4a') imageBytes = await extractM4aCover(filePath)
    else if ((extension === '.cbz' || extension === '.zip') && (extension === '.cbz' || isMangaType(resourceType))) {
      imageBytes = await extractMangaArchiveCover(filePath)
    }
    return imageBytes?.length ? { imageBytes } : null
  } catch {
    return null
  }
}

module.exports = { readPreviewContent, findPreviewSidecar }
