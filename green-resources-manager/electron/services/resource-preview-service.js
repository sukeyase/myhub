'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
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

const MAX_CONCURRENT_PREVIEWS = 3
const MAX_PENDING_PREVIEWS = 96
const MAX_MEMORY_RESULTS = 256
const MAX_CONTENT_IMAGE_BYTES = 32 * 1024 * 1024
const THUMBNAIL_WIDTH = 480
const THUMBNAIL_HEIGHT = 480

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
  '.css', '.vue', '.sh', '.txt', '.md',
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
  const getSaveDataDirectory = typeof dependencies.getSaveDataDirectory === 'function'
    ? dependencies.getSaveDataDirectory
    : () => require('../database/sqlite').getSaveDataDirectory()
  const getCacheRoot = typeof dependencies.getCacheRoot === 'function'
    ? dependencies.getCacheRoot
    : async () => pathApi.join(await getSaveDataDirectory(), 'Thumbnails', 'auto')
  const maxConcurrent = Math.min(
    MAX_CONCURRENT_PREVIEWS,
    Math.max(1, Number.isInteger(dependencies.maxConcurrent) ? dependencies.maxConcurrent : MAX_CONCURRENT_PREVIEWS),
  )
  const maxPending = Math.max(0, Number.isInteger(dependencies.maxPending) ? dependencies.maxPending : MAX_PENDING_PREVIEWS)
  const requestInFlight = new Map()
  const preparedInFlight = new Map()
  const memoryResults = new Map()
  const queue = []
  let active = 0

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
      storageBinding: stableSerialize(input.storageBinding ?? null),
    })
  }

  async function readStat(filePath) {
    return fsApi.promises.stat(filePath)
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
    if (!sidecarPath) return ''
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

  async function loadCachedThumbnail(cachePath) {
    let bytes
    try {
      bytes = await fsApi.promises.readFile(cachePath)
    } catch {
      return null
    }
    if (!bytes || bytes.length === 0) return null

    if (nativeImage && typeof nativeImage.createFromBuffer === 'function') {
      try {
        if (safeIsEmpty(nativeImage.createFromBuffer(bytes))) return null
      } catch {
        return null
      }
    }
    return 'data:image/jpeg;base64,' + bytes.toString('base64')
  }

  function resizeJpeg(image) {
    if (safeIsEmpty(image) || typeof image.toJPEG !== 'function') return null
    try {
      const size = typeof image.getSize === 'function' ? image.getSize() : null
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
      return bytes && bytes.length > 0 ? Buffer.from(bytes) : null
    } catch {
      return null
    }
  }

  async function createContentImage(filePath, resourceType, isDirectory, sidecarPath) {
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

  async function createFormatIcon(filePath) {
    if (!app || typeof app.getFileIcon !== 'function') return null
    try {
      const image = await app.getFileIcon(filePath, { size: 'large' })
      return safeIsEmpty(image) ? null : image.toDataURL()
    } catch {
      return null
    }
  }

  async function ensureSourceUnchanged(filePath, resourceType, isDirectory, expectedVersion, expectedSidecarPath, expectedSidecarSignature) {
    try {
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

  async function renderPreview({ resolvedPath, resourceType, isDirectory, sidecarPath, version, sidecarSignature, cacheRoot, cachePath, key }) {
    const contentImage = await createContentImage(resolvedPath, resourceType, isDirectory, sidecarPath)
    const image = contentImage || await createShellThumbnail(resolvedPath, isDirectory)
    const thumbnailBytes = image ? resizeJpeg(image) : null

    if (!await ensureSourceUnchanged(resolvedPath, resourceType, isDirectory, version, sidecarPath, sidecarSignature)) {
      return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
    }

    if (thumbnailBytes) {
      try {
        await fsApi.promises.mkdir(cacheRoot, { recursive: true })
        const tempPath = pathApi.join(cacheRoot, '.' + pathApi.basename(cachePath) + '.' + crypto.randomUUID() + '.tmp')
        try {
          await fsApi.promises.writeFile(tempPath, thumbnailBytes)
          await fsApi.promises.rename(tempPath, cachePath)
        } finally {
          try { await fsApi.promises.unlink(tempPath) } catch {}
        }
      } catch {
        // A generated data URL remains useful if the cache volume is temporarily read-only.
      }
      const result = {
        kind: 'thumbnail',
        thumbnailUrl: 'data:image/jpeg;base64,' + thumbnailBytes.toString('base64'),
        ...getFormatMetadata(resolvedPath, resourceType, isDirectory),
      }
      remember(key, result)
      return { success: true, data: result }
    }

    const result = {
      kind: 'format',
      iconDataUrl: await createFormatIcon(resolvedPath),
      ...getFormatMetadata(resolvedPath, resourceType, isDirectory),
    }
    remember(key, result)
    return { success: true, data: result }
  }

  async function executePreparedPreview(prepared) {
    if (memoryResults.has(prepared.key)) {
      return { success: true, data: memoryResults.get(prepared.key) }
    }

    const cachedThumbnail = await loadCachedThumbnail(prepared.cachePath)
    if (cachedThumbnail) {
      if (!await ensureSourceUnchanged(
        prepared.resolvedPath,
        prepared.resourceType,
        prepared.isDirectory,
        prepared.version,
        prepared.sidecarPath,
        prepared.sidecarSignature,
      )) {
        return failure('RESOURCE_CHANGED', '资源在预览期间发生变化')
      }
      const result = {
        kind: 'thumbnail',
        thumbnailUrl: cachedThumbnail,
        ...getFormatMetadata(prepared.resolvedPath, prepared.resourceType, prepared.isDirectory),
      }
      remember(prepared.key, result)
      return { success: true, data: result }
    }

    return renderPreview(prepared)
  }

  async function preparePreview(input, cacheRoot) {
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
    const sidecarSignature = await sidecarSourceSignature(sidecarPath)
    const cacheIdentity = makeCacheIdentity({
      cacheRoot,
      resolvedPath,
      binding: input.storageBinding,
      version,
      sidecarSignature,
      resourceType: input.resourceType,
    })
    const prepared = {
      resolvedPath,
      resourceType: input.resourceType,
      isDirectory,
      sidecarPath,
      version,
      sidecarSignature,
      cacheRoot,
      cachePath: cacheIdentity.cachePath,
      key: cacheIdentity.identity,
    }

    if (memoryResults.has(prepared.key)) {
      return { success: true, data: memoryResults.get(prepared.key) }
    }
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

  async function getResourcePreview(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.resourcePath !== 'string' || input.resourcePath.trim() === '' ||
        input.resourcePath.length > 32768 ||
        (input.resourceType !== undefined && typeof input.resourceType !== 'string') ||
        (input.storageBinding !== undefined && input.storageBinding !== null &&
          (typeof input.storageBinding !== 'object' || Array.isArray(input.storageBinding)))) {
      return failure('INVALID_ARGUMENT', '预览参数无效')
    }

    let cacheRoot
    try {
      cacheRoot = await getCacheRoot()
      if (typeof cacheRoot !== 'string' || !cacheRoot.trim()) throw new Error('Invalid cache root')
      cacheRoot = pathApi.resolve(cacheRoot)
    } catch {
      return failure('PREVIEW_CACHE_UNAVAILABLE', '预览缓存不可用')
    }

    let requestInput
    let requestKey
    try {
      requestInput = {
        resourcePath: input.resourcePath,
        resourceType: input.resourceType,
        storageBinding: input.storageBinding == null
          ? null
          : JSON.parse(JSON.stringify(input.storageBinding)),
      }
      requestKey = makeRequestFlightKey(cacheRoot, requestInput)
    } catch {
      return failure('INVALID_ARGUMENT', '预览参数无效')
    }

    const existing = requestInFlight.get(requestKey)
    if (existing) return existing

    const scheduled = Promise.resolve().then(() => schedule(() => preparePreview(requestInput, cacheRoot)))
    requestInFlight.set(requestKey, scheduled)
    try {
      return await scheduled
    } finally {
      if (requestInFlight.get(requestKey) === scheduled) requestInFlight.delete(requestKey)
    }
  }

  return { getResourcePreview }
}

module.exports = {
  MAX_CONCURRENT_PREVIEWS,
  FORMAT_ONLY_EXTENSIONS,
  createResourcePreviewService,
}
