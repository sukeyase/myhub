'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { StringDecoder } = require('node:string_decoder')
const { pathToFileURL } = require('node:url')
const { readPreviewContent, findPreviewSidecar } = require('./resource-preview-content')
const { createStorageBindingService } = require('./storage-binding-service')
const {
  listStorageVolumes,
  listStorageVolumesFresh,
  getStorageInfoForPath,
  getStorageInfoForPathFresh,
  normalizeDriveLetter,
} = require('./storage-resolver')
const { resolveLocalResourcePath } = require('./local-resource-path')
const { hasPrivateBoundary, isPrivatePathAsync } = require('../private/ordinary-boundary')

const MAX_CONCURRENT_PREVIEWS = 3
const MAX_PENDING_PREVIEWS = 96
const MAX_MEMORY_RESULTS = 256
const MAX_CONTENT_IMAGE_BYTES = 32 * 1024 * 1024
const MAX_CACHED_JPEG_BYTES = 8 * 1024 * 1024
const MAX_ANIMATED_GIF_BYTES = 8 * 1024 * 1024
const MAX_ANIMATED_GIF_DIMENSION = 4096
const MAX_FORMAT_ICON_BYTES = 256 * 1024
const MAX_TEXT_EXCERPT_BYTES = 16 * 1024
const MAX_BATCH_PREVIEWS = 64
const THUMBNAIL_WIDTH = 480
const THUMBNAIL_HEIGHT = 480
const EXE_ICON_SIZE = 256

const CATEGORY_BY_EXTENSION = new Map()
function addExtensions(category, extensions) {
  for (const extension of extensions) CATEGORY_BY_EXTENSION.set(extension, category)
}
addExtensions('archive', ['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.cab', '.iso'])
addExtensions('executable', ['.exe', '.msi', '.apk', '.appx', '.com', '.bat', '.cmd'])
addExtensions('document', ['.pdf', '.epub', '.doc', '.docx', '.odt', '.rtf', '.ppt', '.pptx', '.xls', '.xlsx', '.psd'])
addExtensions('media', ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.heic', '.tif', '.tiff', '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.mp3', '.flac', '.m4a', '.wav', '.aac', '.ogg'])
addExtensions('code', ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.h', '.cpp', '.hpp', '.go', '.rs', '.php', '.rb', '.sql', '.html', '.css', '.vue', '.sh'])
addExtensions('data', ['.json', '.jsonl', '.yaml', '.yml', '.toml', '.xml', '.csv', '.tsv', '.db', '.sqlite', '.sqlite3', '.ttf', '.otf', '.log'])

const FORMAT_ONLY_EXTENSIONS = new Set([
  '.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.cab', '.iso',
  '.exe', '.msi', '.apk', '.appx', '.com', '.bat', '.cmd',
  '.ttf', '.otf', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.xml',
  '.csv', '.tsv', '.db', '.sqlite', '.sqlite3', '.log',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.c',
  '.h', '.cpp', '.hpp', '.go', '.rs', '.php', '.rb', '.sql', '.html',
  '.css', '.vue', '.sh', '.txt', '.md', '.markdown',
])

const DIRECTORY_BADGES = new Map([
  ['game', ['GAME', 'executable']],
  ['software', ['APP', 'executable']],
  ['manga', ['MANGA', 'media']],
  ['comic', ['COMIC', 'media']],
  ['singleimage', ['IMAGE', 'media']],
  ['image', ['IMAGE', 'media']],
  ['video', ['VIDEO', 'media']],
  ['anime', ['ANIME', 'media']],
  ['audio', ['AUDIO', 'media']],
  ['novel', ['BOOK', 'document']],
  ['other', ['FOLDER', 'data']],
])

function failure(code, message) {
  return { success: false, error: { code, message } }
}

function normalizeResourceType(resourceType) {
  return typeof resourceType === 'string'
    ? resourceType.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
    : ''
}

function getFormatMetadata(filePath, resourceType, isDirectory) {
  if (isDirectory) {
    const directory = DIRECTORY_BADGES.get(normalizeResourceType(resourceType))
    return directory
      ? { formatBadge: directory[0], formatCategory: directory[1] }
      : { formatBadge: 'FOLDER', formatCategory: 'data' }
  }

  const lowerPath = filePath.toLowerCase()
  const extension = path.extname(lowerPath)
  const archiveCompound = lowerPath.endsWith('.tar.gz') ? '.tgz' : extension
  const labels = new Map([
    ['.jpeg', 'JPG'], ['.tiff', 'TIF'], ['.mpeg', 'MPEG'],
    ['.markdown', 'MD'], ['.sqlite3', 'SQLITE'],
  ])
  const formatBadge = labels.get(archiveCompound) || archiveCompound.replace(/^\./, '').toUpperCase() || 'FILE'
  const formatCategory = CATEGORY_BY_EXTENSION.get(archiveCompound) || 'data'
  return { formatBadge: formatBadge.slice(0, 12), formatCategory }
}

function safeIsEmpty(image) {
  if (!image) return true
  try {
    return typeof image.isEmpty === 'function' ? image.isEmpty() : false
  } catch {
    return true
  }
}

function statVersion(stat) {
  const time = value => Number.isFinite(Number(value)) ? Number(value) : 0
  return {
    kind: stat.isDirectory() ? 'directory' : 'file',
    size: time(stat.size),
    mtimeMs: time(stat.mtimeMs ?? stat.mtime?.getTime?.()),
    ctimeMs: time(stat.ctimeMs ?? stat.ctime?.getTime?.()),
    birthtimeMs: time(stat.birthtimeMs ?? stat.birthtime?.getTime?.()),
  }
}

function createStoragePathResolver() {
  const bindingService = createStorageBindingService({
    listVolumes: listStorageVolumes,
    listVolumesFresh: listStorageVolumesFresh,
    getPathInfo: getStorageInfoForPath,
    getPathInfoFresh: getStorageInfoForPathFresh,
    normalizeDriveLetter,
    pathApi: path.win32,
  })

  return (storageBinding, resourcePath) => {
    if (process.platform === 'win32') {
      return bindingService.resolveResourcePath(storageBinding, resourcePath, false, { recommendBinding: false })
    }
    return resolveLocalResourcePath(storageBinding, resourcePath)
  }
}

function createResourcePreviewService(dependencies = {}) {
  const fsApi = dependencies.fs || fs
  const pathApi = dependencies.path || path
  const platform = dependencies.platform || process.platform
  const nativeImage = dependencies.nativeImage || null
  const app = dependencies.app || null
  const contentReader = dependencies.readPreviewContent || readPreviewContent
  const sidecarSelector = dependencies.findPreviewSidecar || findPreviewSidecar
  const resolvePath = dependencies.resolveResourcePath || createStoragePathResolver()
  const authorizeAnimatedGif = dependencies.authorizeAnimatedGif
  const sourceAccess = dependencies.sourceAccess
  const hasCustomSaveDataDirectory = typeof dependencies.getSaveDataDirectory === 'function'
  const getSaveDataDirectory = hasCustomSaveDataDirectory
    ? dependencies.getSaveDataDirectory
    : () => require('../database/sqlite').getSaveDataDirectory()
  const hasCustomCacheRoot = typeof dependencies.getCacheRoot === 'function'
  const hasCustomLegacyCacheRoot = typeof dependencies.getLegacyCacheRoot === 'function'
  const getCustomCacheRoot = hasCustomCacheRoot ? dependencies.getCacheRoot : null
  const getCustomLegacyCacheRoot = hasCustomLegacyCacheRoot ? dependencies.getLegacyCacheRoot : null
  const useDefaultLegacyCacheRoot = !hasCustomLegacyCacheRoot &&
    (!hasCustomCacheRoot || hasCustomSaveDataDirectory)
  const maxConcurrent = Math.min(
    MAX_CONCURRENT_PREVIEWS,
    Math.max(1, Number.isInteger(dependencies.maxConcurrent) ? dependencies.maxConcurrent : MAX_CONCURRENT_PREVIEWS),
  )
  const maxPending = Math.max(0, Number.isInteger(dependencies.maxPending) ? dependencies.maxPending : MAX_PENDING_PREVIEWS)
  const requestInFlight = new Map()
  const cacheLookupInFlight = new Map()
  const preparedInFlight = new Map()
  const memoryResults = new Map()
  const queue = []
  let active = 0

  async function verifySource(access, source) {
    if (hasPrivateBoundary() && await isPrivatePathAsync(source, { includeAncestors: true })) return false
    return !sourceAccess || Boolean(access?.isCurrent() && await access.allows(source) && access.isCurrent())
  }

  function sourceDenied() {
    return failure('RESOURCE_NOT_AVAILABLE', '资源当前不可用')
  }

  function normalizePathForIdentity(filePath) {
    let normalized = pathApi.normalize(pathApi.resolve(filePath))
    if (platform === 'win32') normalized = normalized.toLowerCase()
    return normalized
  }

  function stableSerialize(value, seen = new WeakSet()) {
    if (value === undefined) return '"<undefined>"'
    if (typeof value === 'bigint') return JSON.stringify(String(value))
    if (value === null || typeof value !== 'object') {
      const serialized = JSON.stringify(value)
      return serialized === undefined ? JSON.stringify(String(value)) : serialized
    }
    if (seen.has(value)) throw new Error('Cyclic preview binding')
    seen.add(value)
    let serialized
    if (Array.isArray(value)) {
      serialized = '[' + value.map(item => stableSerialize(item, seen)).join(',') + ']'
    } else {
      serialized = '{' + Object.keys(value).sort().map(key =>
        JSON.stringify(key) + ':' + stableSerialize(value[key], seen)
      ).join(',') + '}'
    }
    seen.delete(value)
    return serialized
  }

  function makeRequestFlightKey(cacheRoot, input) {
    return JSON.stringify({
      version: 1,
      cacheRoot: normalizePathForIdentity(cacheRoot),
      resourcePath: input.resourcePath,
      resourceType: input.resourceType ?? null,
      animatedGif: input.animatedGif === true,
      resourceId: input.animatedGif ? input.resourceId : null,
      storageBinding: stableSerialize(input.storageBinding ?? null),
    })
  }

  async function readStat(filePath) {
    return fsApi.promises.stat(filePath)
  }

  async function readLstat(filePath) {
    return fsApi.promises.lstat(filePath)
  }

  async function selectSidecar(filePath, resourceType, isDirectory) {
    if (typeof sidecarSelector !== 'function') return null
    try {
      const selected = await sidecarSelector({ filePath, resourceType, isDirectory })
      return typeof selected === 'string' && selected.length > 0 ? selected : null
    } catch {
      return null
    }
  }

  async function sidecarSourceSignature(sidecarPath) {
    if (!sidecarPath || (hasPrivateBoundary() && await isPrivatePathAsync(sidecarPath))) return ''
    try {
      const stat = await readStat(sidecarPath)
      return JSON.stringify({
        path: normalizePathForIdentity(sidecarPath),
        version: statVersion(stat),
      })
    } catch {
      return JSON.stringify({ path: normalizePathForIdentity(sidecarPath), version: null })
    }
  }

  function makeCacheIdentity({ cacheRoot, resolvedPath, binding, version, sidecarSignature, resourceType }) {
    const source = binding && typeof binding.stableId === 'string' && typeof binding.relativePath === 'string'
      ? { stableId: binding.stableId, relativePath: binding.relativePath, entryKind: binding.entryKind || null }
      : { resolvedPath: normalizePathForIdentity(resolvedPath) }
    const identity = JSON.stringify({
      version: 1,
      cacheRoot: normalizePathForIdentity(cacheRoot),
      source,
      fileVersion: version,
      sidecarSignature,
      resourceType: normalizeResourceType(resourceType),
    })
    const hash = crypto.createHash('sha256').update(identity).digest('hex')
    return { identity, cachePath: pathApi.join(cacheRoot, hash + '.jpg') }
  }

  function remember(key, result) {
    if (memoryResults.has(key)) memoryResults.delete(key)
    memoryResults.set(key, result)
    if (memoryResults.size > MAX_MEMORY_RESULTS) {
      const oldest = memoryResults.keys().next().value
      if (oldest !== undefined) memoryResults.delete(oldest)
    }
  }

  function schedule(task) {
    if (active < maxConcurrent) {
      active += 1
      return runTask(task)
    }
    if (queue.length >= maxPending) return Promise.resolve(failure('PREVIEW_QUEUE_FULL', '预览队列繁忙'))
    return new Promise(resolve => {
      queue.push({ task, resolve })
    })
  }

  function runTask(task) {
    return Promise.resolve()
      .then(task)
      .catch(() => failure('PREVIEW_FAILED', '预览生成失败'))
      .finally(() => {
        active -= 1
        const next = queue.shift()
        if (next) {
          active += 1
          runTask(next.task).then(next.resolve)
        }
      })
  }

  function isWithinDirectory(directory, filePath) {
    const relative = pathApi.relative(pathApi.resolve(directory), pathApi.resolve(filePath))
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + pathApi.sep) &&
      !pathApi.isAbsolute(relative)
  }

  function getMtimeMs(stat) {
    const value = Number(stat?.mtimeMs ?? stat?.mtime?.getTime?.())
    return Number.isFinite(value) ? value : 0
  }

  function isSameStatVersion(before, after) {
    return JSON.stringify(statVersion(before)) === JSON.stringify(statVersion(after))
  }

  function isSameFile(before, after) {
    return isSameStatVersion(before, after) &&
      (before.dev === undefined || after.dev === undefined || before.dev === after.dev) &&
      (before.ino === undefined || after.ino === undefined || before.ino === after.ino)
  }

  function thumbnailDimensions(size) {
    const { width, height } = size || {}
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) return {}
    return { width, height, aspectRatio: Math.round(width / height * 10000) / 10000 || width / height }
  }

  function jpegDimensions(head) {
    let offset = 2
    while (offset < head.length && head[offset++] === 0xff) {
      while (head[offset] === 0xff) offset += 1
      const marker = head[offset++]
      if (marker === 0xd9 || marker === 0xda || marker === 0x00) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > head.length) break
      const length = head.readUInt16BE(offset)
      if (length < 2 || offset + length > head.length) break
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (length < 11 || head[offset + 7] === 0 || length !== 8 + 3 * head[offset + 7]) break
        return thumbnailDimensions({ height: head.readUInt16BE(offset + 3), width: head.readUInt16BE(offset + 5) })
      }
      offset += length
    }
    return {}
  }

  async function inspectCachedJpeg(cachePath, cacheRoot) {
    if (typeof cachePath !== 'string' || typeof cacheRoot !== 'string' ||
        !/^[a-f0-9]{64}\.jpg$/i.test(pathApi.basename(cachePath)) ||
        !isWithinDirectory(cacheRoot, cachePath)) return null
    if (hasPrivateBoundary() && await isPrivatePathAsync(cachePath)) return null

    let before
    try {
      before = await readLstat(cachePath)
    } catch {
      return null
    }
    if (!before.isFile() || before.isSymbolicLink?.() || before.size < 4 || before.size > MAX_CACHED_JPEG_BYTES) return null

    let handle
    let openedStat
    let dimensions = {}
    try {
      handle = await fsApi.promises.open(cachePath, 'r')
      openedStat = await handle.stat()
      if (!openedStat.isFile() || !isSameFile(before, openedStat)) return null
      const head = Buffer.alloc(3)
      const tail = Buffer.alloc(2)
      const headRead = await handle.read(head, 0, head.length, 0)
      const tailRead = await handle.read(tail, 0, tail.length, Math.max(0, before.size - tail.length))
      if (headRead.bytesRead !== head.length || tailRead.bytesRead !== tail.length ||
          head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff ||
          tail[0] !== 0xff || tail[1] !== 0xd9) return null
      try {
        const length = Math.min(before.size, 8192)
        const header = Buffer.alloc(length)
        head.copy(header)
        const remainder = await handle.read(header, head.length, length - head.length, head.length)
        dimensions = jpegDimensions(header.subarray(0, head.length + remainder.bytesRead))
      } catch {
        // A valid cache entry can still be used without dimensions.
      }
    } catch {
      return null
    } finally {
      if (handle) {
        try { await handle.close() } catch {}
      }
    }

    let after
    try {
      after = await readLstat(cachePath)
    } catch {
      return null
    }
    if (!after.isFile() || after.isSymbolicLink?.() || !isSameFile(before, after) ||
        !openedStat || !isSameFile(openedStat, after)) return null
    return { stat: after, version: Math.trunc(getMtimeMs(after)), dimensions }
  }

  function thumbnailUrl(cachePath, version) {
    return pathToFileURL(cachePath).href + '?v=' + String(Math.trunc(version))
  }

  function metadataForPreview(prepared) {
    return getFormatMetadata(prepared.resolvedPath, prepared.resourceType, prepared.isDirectory)
  }

  function rememberThumbnail(prepared, cachePath) {
    remember(prepared.key, {
      kind: 'thumbnail',
      thumbnailPath: cachePath,
      cacheRoot: cachePath === prepared.cachePath ? prepared.cacheRoot : prepared.legacyCacheRoot,
      ...metadataForPreview(prepared),
    })
  }

  function forget(key) {
    memoryResults.delete(key)
  }

  async function memoryResult(prepared) {
    const cached = memoryResults.get(prepared.key)
    if (!cached) return null
    if (cached.kind !== 'thumbnail') return { success: true, data: cached }

    const inspected = await inspectCachedJpeg(cached.thumbnailPath, cached.cacheRoot)
    if (!inspected) {
      forget(prepared.key)
      return null
    }
    if (!await ensureSourceUnchanged(
      prepared.resolvedPath,
      prepared.resourceType,
      prepared.isDirectory,
      prepared.version,
      prepared.sidecarPath,
      prepared.sidecarSignature,
    )) return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
    return {
      success: true,
      data: {
        kind: 'thumbnail',
        thumbnailUrl: thumbnailUrl(cached.thumbnailPath, inspected.version),
        ...inspected.dimensions,
        formatBadge: cached.formatBadge,
        formatCategory: cached.formatCategory,
      },
    }
  }

  function resizeJpeg(image) {
    if (safeIsEmpty(image) || typeof image.toJPEG !== 'function') return null
    try {
      let size = null
      try { size = image.getSize?.() } catch {}
      let outputImage = image
      if (size && typeof image.resize === 'function' &&
          Number.isFinite(size.width) && size.width > 0 &&
          Number.isFinite(size.height) && size.height > 0) {
        const scale = Math.min(1, THUMBNAIL_WIDTH / size.width, THUMBNAIL_HEIGHT / size.height)
        if (scale < 1) {
          outputImage = image.resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
            quality: 'best',
          })
        }
      }
      if (safeIsEmpty(outputImage)) return null
      const bytes = outputImage.toJPEG(88)
      const jpeg = bytes && bytes.length > 0
        ? Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
        : null
      if (!isJpegBuffer(jpeg)) return null
      let dimensions = {}
      try {
        dimensions = thumbnailDimensions(outputImage === image ? size : outputImage.getSize?.())
      } catch {
        // The encoded thumbnail can still be used without dimensions.
      }
      return { bytes: jpeg, dimensions }
    } catch {
      return null
    }
  }

  function isJpegBuffer(bytes) {
    return Buffer.isBuffer(bytes) && bytes.length >= 4 && bytes.length <= MAX_CACHED_JPEG_BYTES &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
  }

  async function createContentImage(filePath, resourceType, isDirectory, sidecarPath, access) {
    let candidate = null
    try {
      candidate = await contentReader({ filePath, resourceType, isDirectory, sidecarPath })
    } catch {
      candidate = null
    }

    if (candidate && candidate.imageBytes != null && nativeImage && typeof nativeImage.createFromBuffer === 'function') {
      try {
        const bytes = Buffer.isBuffer(candidate.imageBytes)
          ? candidate.imageBytes
          : candidate.imageBytes instanceof Uint8Array
            ? Buffer.from(candidate.imageBytes)
            : null
        if (bytes && bytes.length > 0 && bytes.length <= MAX_CONTENT_IMAGE_BYTES) {
          const image = nativeImage.createFromBuffer(bytes)
          if (!safeIsEmpty(image)) return image
        }
      } catch {
        // Use a sibling image path or the platform thumbnail fallback.
      }
    }

    if (candidate && typeof candidate.imagePath === 'string' && candidate.imagePath.trim() &&
        await verifySource(access, candidate.imagePath) &&
        nativeImage && typeof nativeImage.createFromPath === 'function') {
      try {
        const image = nativeImage.createFromPath(candidate.imagePath)
        if (!safeIsEmpty(image)) return image
      } catch {
        // Use the platform thumbnail fallback.
      }
    }

    return null
  }

  async function createShellThumbnail(filePath, isDirectory) {
    const extension = pathApi.extname(filePath).toLowerCase()
    if (!isDirectory && FORMAT_ONLY_EXTENSIONS.has(extension)) return null
    if (!nativeImage || typeof nativeImage.createThumbnailFromPath !== 'function') return null
    try {
      const image = await nativeImage.createThumbnailFromPath(filePath, {
        width: THUMBNAIL_WIDTH,
        height: THUMBNAIL_HEIGHT,
      })
      return safeIsEmpty(image) ? null : image
    } catch {
      return null
    }
  }

  function normalizeFormatIcon(image) {
    if (safeIsEmpty(image)) return null
    let outputImage = image
    try {
      const size = typeof image.getSize === 'function' ? image.getSize() : null
      if (size && typeof image.resize === 'function' &&
          Number.isFinite(size.width) && size.width > 0 &&
          Number.isFinite(size.height) && size.height > 0 &&
          Math.max(size.width, size.height) > EXE_ICON_SIZE) {
        const scale = EXE_ICON_SIZE / Math.max(size.width, size.height)
        outputImage = image.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
          quality: 'best',
        })
      }
      if (safeIsEmpty(outputImage)) return null
      if (typeof outputImage.toJPEG === 'function') {
        for (const quality of [82, 68, 54]) {
          const bytes = outputImage.toJPEG(quality)
          if (bytes && bytes.length > 0 && bytes.length <= MAX_FORMAT_ICON_BYTES) {
            return 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64')
          }
        }
      }
      if (typeof outputImage.toDataURL === 'function') {
        const dataUrl = outputImage.toDataURL()
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') &&
            dataUrl.length <= Math.ceil(MAX_FORMAT_ICON_BYTES * 4 / 3) + 64) return dataUrl
      }
    } catch {
      return null
    }
    return null
  }

  async function createFormatIcon(filePath) {
    if (pathApi.extname(filePath).toLowerCase() === '.exe' &&
        nativeImage && typeof nativeImage.createThumbnailFromPath === 'function') {
      try {
        const thumbnail = await nativeImage.createThumbnailFromPath(filePath, {
          width: EXE_ICON_SIZE,
          height: EXE_ICON_SIZE,
        })
        const size = !safeIsEmpty(thumbnail) && typeof thumbnail.getSize === 'function'
          ? thumbnail.getSize()
          : null
        const isLargeEnough = size && Number.isFinite(size.width) && Number.isFinite(size.height) &&
          size.width >= 128 && size.height >= 128
        const normalized = isLargeEnough ? normalizeFormatIcon(thumbnail) : null
        if (normalized) return normalized
      } catch {
        // Fall back to the regular large application icon.
      }
    }
    if (!app || typeof app.getFileIcon !== 'function') return null
    try {
      const image = await app.getFileIcon(filePath, { size: 'large' })
      return normalizeFormatIcon(image)
    } catch {
      return null
    }
  }

  async function readTextExcerpt(filePath) {
    if (typeof fsApi.createReadStream !== 'function') return undefined
    let stream
    const bytes = await new Promise(resolve => {
      const chunks = []
      let total = 0
      try {
        stream = fsApi.createReadStream(filePath, { start: 0, end: MAX_TEXT_EXCERPT_BYTES - 1 })
        stream.on('data', chunk => {
          const remaining = MAX_TEXT_EXCERPT_BYTES - total
          if (remaining <= 0) return
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          const selected = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer
          chunks.push(selected)
          total += selected.length
        })
        stream.once('error', () => resolve(null))
        stream.once('end', () => resolve(Buffer.concat(chunks, total)))
      } catch {
        resolve(null)
      }
    })
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) return undefined

    const extension = pathApi.extname(filePath).toLowerCase()
    // At the byte limit, the final UTF-8 code point may continue beyond the read.
    const decoded = bytes.length === MAX_TEXT_EXCERPT_BYTES
      ? new StringDecoder('utf8').write(bytes)
      : bytes.toString('utf8')
    let text = decoded.replace(/^\uFEFF/, '')
    text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
      .replace(/\r\n?/g, '\n')
    if (extension === '.md' || extension === '.markdown') {
      text = text
        .replace(/^\s*```[^\n]*\n|^\s*~~~[^\n]*\n/gm, '')
        .replace(/^\s*(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+[.)]\s+)/gm, '')
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/<[^>\n]+>/g, '')
        .replace(/[`*_~]/g, '')
    }
    text = text.replace(/\n[\t ]*\n(?:[\t ]*\n)+/g, '\n\n').trim()
    const excerpt = Array.from(text).slice(0, 160).join('')
    return excerpt || undefined
  }

  async function ensureSourceUnchanged(filePath, resourceType, isDirectory, expectedVersion, expectedSidecarPath, expectedSidecarSignature) {
    try {
      if (hasPrivateBoundary() && await isPrivatePathAsync(filePath, { includeAncestors: isDirectory })) return false
      const stat = await readStat(filePath)
      if (JSON.stringify(statVersion(stat)) !== JSON.stringify(expectedVersion)) return false
      const currentSidecarPath = await selectSidecar(filePath, resourceType, isDirectory)
      const currentSignature = await sidecarSourceSignature(currentSidecarPath)
      const sameSelectedSidecar = currentSidecarPath
        ? normalizePathForIdentity(currentSidecarPath) === normalizePathForIdentity(expectedSidecarPath || '')
        : !expectedSidecarPath
      return sameSelectedSidecar && currentSignature === expectedSidecarSignature
    } catch {
      return false
    }
  }

  async function writeAtomicThumbnail(cacheRoot, cachePath, thumbnailBytes) {
    if (!isJpegBuffer(thumbnailBytes) || (hasPrivateBoundary() &&
        (await isPrivatePathAsync(cacheRoot) || await isPrivatePathAsync(cachePath)))) return null
    try {
      await fsApi.promises.mkdir(cacheRoot, { recursive: true })
      const tempPath = pathApi.join(cacheRoot, '.' + pathApi.basename(cachePath) + '.' + crypto.randomUUID() + '.tmp')
      try {
        await fsApi.promises.writeFile(tempPath, thumbnailBytes, { flag: 'wx' })
        await fsApi.promises.rename(tempPath, cachePath)
      } finally {
        try { await fsApi.promises.unlink(tempPath) } catch {}
      }
    } catch {
      return null
    }
    const inspected = await inspectCachedJpeg(cachePath, cacheRoot)
    return inspected ? { cachePath, inspected } : null
  }

  async function findCachedThumbnail(prepared) {
    for (const candidate of prepared.cacheCandidates) {
      const inspected = await inspectCachedJpeg(candidate.path, candidate.root)
      if (!inspected) continue
      if (!await ensureSourceUnchanged(
        prepared.resolvedPath,
        prepared.resourceType,
        prepared.isDirectory,
        prepared.version,
        prepared.sidecarPath,
        prepared.sidecarSignature,
      )) return { changed: true }
      return { cachePath: candidate.path, cacheRoot: candidate.root, inspected }
    }
    return null
  }

  async function renderPreview(prepared) {
    const { resolvedPath, resourceType, isDirectory, sidecarPath, version, sidecarSignature } = prepared
    if (!await verifySource(prepared.access, resolvedPath) ||
        (sidecarPath && !await verifySource(prepared.access, sidecarPath))) return sourceDenied()
    const contentImage = await createContentImage(resolvedPath, resourceType, isDirectory, sidecarPath, prepared.access)
    const restrictDirectoryShell = isDirectory && (hasPrivateBoundary() || prepared.access?.restrictDirectoryShell)
    const image = contentImage || (restrictDirectoryShell ? null : await createShellThumbnail(resolvedPath, isDirectory))
    const thumbnail = image ? resizeJpeg(image) : null
    if (!await verifySource(prepared.access, resolvedPath)) return sourceDenied()

    if (thumbnail) {
      const persisted = await writeAtomicThumbnail(prepared.cacheRoot, prepared.cachePath, thumbnail.bytes)
      if (!persisted) return failure('PREVIEW_CACHE_WRITE_FAILED', '预览缓存写入失败，请重试')
      if (!await ensureSourceUnchanged(resolvedPath, resourceType, isDirectory, version, sidecarPath, sidecarSignature)) {
        return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
      }
      const result = {
        kind: 'thumbnail',
        thumbnailUrl: thumbnailUrl(persisted.cachePath, persisted.inspected.version),
        ...persisted.inspected.dimensions,
        ...thumbnail.dimensions,
        ...metadataForPreview(prepared),
      }
      rememberThumbnail(prepared, persisted.cachePath)
      return { success: true, data: result }
    }

    const result = {
      kind: 'format',
      iconDataUrl: await createFormatIcon(resolvedPath),
      ...metadataForPreview(prepared),
    }
    if (['.txt', '.md', '.markdown'].includes(pathApi.extname(resolvedPath).toLowerCase())) {
      const textExcerpt = await readTextExcerpt(resolvedPath)
      if (textExcerpt) result.textExcerpt = textExcerpt
    }
    if (!await ensureSourceUnchanged(resolvedPath, resourceType, isDirectory, version, sidecarPath, sidecarSignature)) {
      return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
    }
    remember(prepared.key, result)
    return { success: true, data: result }
  }

  async function executePreparedPreview(prepared) {
    const remembered = await memoryResult(prepared)
    if (remembered) return remembered

    const cached = await findCachedThumbnail(prepared)
    if (cached?.changed) return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
    if (cached) {
      const result = {
        kind: 'thumbnail',
        thumbnailUrl: thumbnailUrl(cached.cachePath, cached.inspected.version),
        ...cached.inspected.dimensions,
        ...metadataForPreview(prepared),
      }
      rememberThumbnail(prepared, cached.cachePath)
      return { success: true, data: result }
    }

    return renderPreview(prepared)
  }

  async function prepareDescriptor(input, cacheRoots, access) {
    if (hasPrivateBoundary() && await isPrivatePathAsync(input.resourcePath, { includeAncestors: true })) return sourceDenied()
    let resolution
    try {
      resolution = await resolvePath(input.storageBinding, input.resourcePath)
    } catch {
      return failure('RESOURCE_NOT_AVAILABLE', '资源当前不可用')
    }
    if (!resolution || resolution.success !== true || resolution.status !== 'AVAILABLE' ||
        typeof resolution.resolvedPath !== 'string' || resolution.resolvedPath.length === 0) {
      return failure('RESOURCE_NOT_AVAILABLE', '资源当前不可用')
    }

    const resolvedPath = resolution.resolvedPath
    if ((resolvedPath !== input.resourcePath && !await verifySource(access, input.resourcePath)) ||
        !await verifySource(access, resolvedPath)) return sourceDenied()
    let stat
    try {
      stat = await readStat(resolvedPath)
    } catch {
      return failure('RESOURCE_NOT_AVAILABLE', '资源当前不可用')
    }
    if (!stat.isFile() && !stat.isDirectory()) {
      return failure('RESOURCE_NOT_AVAILABLE', '资源当前不可用')
    }

    const isDirectory = stat.isDirectory()
    const version = statVersion(stat)
    const sidecarPath = await selectSidecar(resolvedPath, input.resourceType, isDirectory)
    if (sidecarPath && !await verifySource(access, sidecarPath)) return sourceDenied()
    const sidecarSignature = await sidecarSourceSignature(sidecarPath)
    const cacheIdentity = makeCacheIdentity({
      cacheRoot: cacheRoots.cacheRoot,
      resolvedPath,
      binding: input.storageBinding,
      version,
      sidecarSignature,
      resourceType: input.resourceType,
    })
    const cacheCandidates = [{ path: cacheIdentity.cachePath, root: cacheRoots.cacheRoot }]
    if (cacheRoots.legacyCacheRoot &&
        normalizePathForIdentity(cacheRoots.legacyCacheRoot) !== normalizePathForIdentity(cacheRoots.cacheRoot)) {
      const legacyIdentity = makeCacheIdentity({
        cacheRoot: cacheRoots.legacyCacheRoot,
        resolvedPath,
        binding: input.storageBinding,
        version,
        sidecarSignature,
        resourceType: input.resourceType,
      })
      cacheCandidates.push({ path: legacyIdentity.cachePath, root: cacheRoots.legacyCacheRoot })
    }
    const prepared = {
      resolvedPath,
      resourceType: input.resourceType,
      isDirectory,
      sidecarPath,
      version,
      sidecarSignature,
      cacheRoot: cacheRoots.cacheRoot,
      legacyCacheRoot: cacheRoots.legacyCacheRoot,
      cachePath: cacheIdentity.cachePath,
      cacheCandidates,
      key: JSON.stringify([access?.key, cacheIdentity.identity]),
      access,
    }

    return { success: true, prepared }
  }

  async function loadAnimatedGif(input, access) {
    const unavailable = () => failure('RESOURCE_NOT_AVAILABLE', '动图当前不可用')
    if (typeof authorizeAnimatedGif !== 'function' || !/^single-?image$/i.test(input.resourceType?.trim() || '')) return unavailable()
    let handle
    try {
      const authorized = await authorizeAnimatedGif(input.resourceId, input.resourcePath)
      if (!authorized || typeof authorized.isCurrent !== 'function' ||
          (hasPrivateBoundary() && await isPrivatePathAsync(authorized.resourcePath))) return unavailable()
      const resolution = await resolvePath(authorized.storageBinding, authorized.resourcePath)
      const file = resolution?.resolvedPath
      if (resolution?.success !== true || resolution.status !== 'AVAILABLE' || typeof file !== 'string' || !/\.gif$/i.test(file)) return unavailable()
      if ((file !== authorized.resourcePath && !await verifySource(access, authorized.resourcePath)) ||
          !await verifySource(access, file)) return unavailable()
      const before = await readLstat(file)
      if (!before.isFile() || before.isSymbolicLink?.() || before.size < 14 || before.size > MAX_ANIMATED_GIF_BYTES) return unavailable()
      handle = await fsApi.promises.open(file, 'r')
      if (!isSameFile(before, await handle.stat())) return unavailable()
      const bytes = Buffer.alloc(before.size)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
      if (bytesRead !== bytes.length || !/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) || bytes.at(-1) !== 0x3b) return unavailable()
      const width = bytes.readUInt16LE(6)
      const height = bytes.readUInt16LE(8)
      if (width === 0 || width > MAX_ANIMATED_GIF_DIMENSION || height === 0 || height > MAX_ANIMATED_GIF_DIMENSION) return unavailable()
      if (!isSameFile(before, await handle.stat()) || !isSameFile(before, await readLstat(file))) return unavailable()
      if (!await authorized.isCurrent()) return unavailable()
      return { success: true, data: { kind: 'animated-gif', gifDataUrl: 'data:image/gif;base64,' + bytes.toString('base64') } }
    } catch {
      return unavailable()
    } finally {
      if (handle) {
        try { await handle.close() } catch {}
      }
    }
  }

  async function preparePreview(input, cacheRoots, access) {
    if (input.animatedGif) return loadAnimatedGif(input, access)
    const descriptor = await prepareDescriptor(input, cacheRoots, access)
    if (!descriptor.success) return descriptor
    const prepared = descriptor.prepared
    const existing = preparedInFlight.get(prepared.key)
    if (existing) return existing

    const work = Promise.resolve().then(() => executePreparedPreview(prepared))
    preparedInFlight.set(prepared.key, work)
    try {
      return await work
    } finally {
      if (preparedInFlight.get(prepared.key) === work) preparedInFlight.delete(prepared.key)
    }
  }

  function isValidInput(input) {
    return !!input && typeof input === 'object' && !Array.isArray(input) &&
      typeof input.resourcePath === 'string' && input.resourcePath.trim() !== '' &&
      input.resourcePath.length <= 32768 &&
      (input.animatedGif === undefined || typeof input.animatedGif === 'boolean') &&
      (!input.animatedGif || (typeof input.resourceId === 'string' && input.resourceId.length <= 255 && input.resourceId.trim() !== '')) &&
      (input.resourceType === undefined || typeof input.resourceType === 'string') &&
      (input.storageBinding === undefined || input.storageBinding === null ||
        (typeof input.storageBinding === 'object' && !Array.isArray(input.storageBinding)))
  }

  function cloneRequestInput(input) {
    return {
      resourcePath: input.resourcePath,
      resourceType: input.resourceType,
      animatedGif: input.animatedGif === true,
      resourceId: input.animatedGif ? input.resourceId : undefined,
      storageBinding: input.storageBinding == null
        ? null
        : JSON.parse(JSON.stringify(input.storageBinding)),
    }
  }

  async function resolveCacheRoots() {
    let saveDataDirectory = null
    if (!hasCustomCacheRoot || useDefaultLegacyCacheRoot) {
      try {
        const candidate = await getSaveDataDirectory()
        if (typeof candidate === 'string' && candidate.trim()) saveDataDirectory = candidate
      } catch {
        if (!hasCustomCacheRoot) return null
      }
    }

    let cacheRoot
    try {
      const candidate = hasCustomCacheRoot
        ? await getCustomCacheRoot()
        : saveDataDirectory
          ? pathApi.join(saveDataDirectory, 'Thumbnails', 'auto-previews')
          : null
      if (typeof candidate !== 'string' || !candidate.trim()) throw new Error('Invalid cache root')
      cacheRoot = pathApi.resolve(candidate)
      if (hasPrivateBoundary() && await isPrivatePathAsync(cacheRoot, { includeAncestors: true })) return null
    } catch {
      return null
    }

    let legacyCacheRoot = null
    try {
      const legacyPath = hasCustomLegacyCacheRoot
        ? await getCustomLegacyCacheRoot()
        : useDefaultLegacyCacheRoot && saveDataDirectory
          ? pathApi.join(saveDataDirectory, 'Thumbnails', 'auto')
          : null
      if (typeof legacyPath === 'string' && legacyPath.trim()) {
        const legacy = pathApi.resolve(legacyPath)
        if (!hasPrivateBoundary() || !await isPrivatePathAsync(legacy, { includeAncestors: true })) legacyCacheRoot = legacy
      }
    } catch {
      legacyCacheRoot = null
    }
    return { cacheRoot, legacyCacheRoot }
  }

  async function getResourcePreview(input, cacheRootsPromise) {
    if (!isValidInput(input)) return failure('INVALID_ARGUMENT', '预览参数无效')

    const cacheRoots = await (cacheRootsPromise === undefined ? resolveCacheRoots() : cacheRootsPromise)
    if (!cacheRoots) return failure('PREVIEW_CACHE_UNAVAILABLE', '预览缓存不可用')

    let requestInput
    let requestKey
    let access
    try {
      requestInput = cloneRequestInput(input)
      access = await sourceAccess?.()
      if (sourceAccess && !access?.isCurrent()) return sourceDenied()
      requestKey = JSON.stringify([access?.key, makeRequestFlightKey(cacheRoots.cacheRoot, requestInput)])
    } catch {
      return sourceAccess ? sourceDenied() : failure('INVALID_ARGUMENT', '预览参数无效')
    }

    const existing = requestInFlight.get(requestKey)
    if (existing) return existing

    const scheduled = Promise.resolve().then(() => schedule(async () => {
      const result = await preparePreview(requestInput, cacheRoots, access)
      return !sourceAccess || access.isCurrent() ? result : sourceDenied()
    }))
    requestInFlight.set(requestKey, scheduled)
    try {
      return await scheduled
    } finally {
      if (requestInFlight.get(requestKey) === scheduled) requestInFlight.delete(requestKey)
    }
  }

  async function getCachedResourcePreviewPath(input) {
    if (!isValidInput(input) || input.animatedGif) return null
    const cacheRoots = await resolveCacheRoots()
    if (!cacheRoots) return null

    let requestInput
    let requestKey
    let access
    try {
      requestInput = cloneRequestInput(input)
      access = await sourceAccess?.()
      if (sourceAccess && !access?.isCurrent()) return null
      requestKey = JSON.stringify([access?.key, makeRequestFlightKey(cacheRoots.cacheRoot, requestInput)])
    } catch {
      return null
    }

    const existing = cacheLookupInFlight.get(requestKey)
    if (existing) return existing
    const lookup = Promise.resolve().then(() => schedule(async () => {
      const descriptor = await prepareDescriptor(requestInput, cacheRoots, access)
      if (!descriptor.success) return null
      const cached = await findCachedThumbnail(descriptor.prepared)
      if (!cached || cached.changed || (sourceAccess && !access.isCurrent())) return null
      return { path: cached.cachePath, version: cached.inspected.version }
    }))
    cacheLookupInFlight.set(requestKey, lookup)
    try {
      const result = await lookup
      return result && typeof result.path === 'string' && Number.isFinite(result.version) ? result : null
    } catch {
      return null
    } finally {
      if (cacheLookupInFlight.get(requestKey) === lookup) cacheLookupInFlight.delete(requestKey)
    }
  }

  async function getResourcePreviewsBatch(inputs) {
    if (!Array.isArray(inputs)) return []
    if (inputs.length > MAX_BATCH_PREVIEWS) return []
    if (inputs.length === 0) return []
    const cacheRootsPromise = resolveCacheRoots()
    return Promise.all(inputs.map(input => Promise.resolve()
      .then(() => input?.animatedGif === true
        ? failure('INVALID_ARGUMENT', '动图预览须单独请求')
        : getResourcePreview(input, cacheRootsPromise))
      .catch(() => failure('PREVIEW_FAILED', '预览生成失败'))))
  }

  return { getResourcePreview, getResourcePreviewsBatch, getCachedResourcePreviewPath }
}

module.exports = {
  MAX_CONCURRENT_PREVIEWS,
  MAX_BATCH_PREVIEWS,
  FORMAT_ONLY_EXTENSIONS,
  createResourcePreviewService,
}
