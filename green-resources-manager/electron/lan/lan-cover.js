const fs = require('node:fs/promises')
const path = require('node:path')
const { fileURLToPath } = require('node:url')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('../database/resource-identity')
const {
  ALLOWED_EXTENSIONS,
  ALLOWED_MIMES,
  COVER_FIELDS,
  MAX_COVER_FILE_SIZE,
  MAX_DECODED_DATAURL,
  detectImageFormat,
  validateImageLayer2,
} = require('../utils/folder-cover-cache')
const { readCoverOverride, readCoverAsset } = require('../database/cover-override-repository')
const { resolveLocalResourcePath } = require('../services/local-resource-path')
const { hasPrivateBoundary, isPrivatePathAsync } = require('../private/ordinary-boundary')

const MAX_THUMBNAIL_EDGE = 320
const MAX_THUMBNAIL_BYTES = 512 * 1024
const MAX_EMBEDDED_LENGTH = Math.ceil(MAX_DECODED_DATAURL / 3) * 4 + 100
const RESOURCE_COVER_ROOTS = new Set([
  'game', 'games', 'software', 'image', 'images', 'manga', 'singleimage',
  'video', 'videos', 'animeseries', 'videofolder', 'novel', 'novels',
  'website', 'websites', 'audio', 'audios', 'audiofolder', 'other',
])

function fieldValue(field) {
  return field && typeof field === 'object' && Object.hasOwn(field, 'value') ? field.value : field
}

function isLocalAbsolutePath(source) {
  if (typeof source !== 'string' || source.includes('\0')) return false
  return process.platform === 'win32'
    ? /^[a-z]:[\\/]/i.test(source) && !source.slice(2).includes(':')
    : source.startsWith('/') && !source.startsWith('//')
}

function hasImageExtension(source) {
  return ALLOWED_EXTENSIONS.has(path.extname(source).toLowerCase())
}

function parseCoverPath(source, root) {
  if (source.length > 4096 || source.includes('\0')) return null
  if (/^file:/i.test(source)) {
    try {
      const url = new URL(source)
      if (url.hostname || url.search || url.hash) return null
      source = fileURLToPath(url)
    } catch {
      return null
    }
  }
  if (isLocalAbsolutePath(source)) return source
  if (source.startsWith('/') || source.startsWith('\\') || source.includes(':')) return null
  const parts = source.split(/[\\/]/)
  if (parts[0].toLowerCase() === 'savedata') parts.shift()
  if (parts.some(part => !part || part === '...' || part === '..' || part === '.')) return null
  return path.join(root, ...parts)
}

function isSavedCover(file, root) {
  const relative = path.relative(root, file)
  if (path.isAbsolute(relative)) return false
  const [parent, child, ...rest] = relative.toLowerCase().split(path.sep)
  return rest.length > 0 && (
    (parent === 'covers' && child === 'generated-video') ||
    (RESOURCE_COVER_ROOTS.has(parent) && child === 'covers')
  )
}

function resolveSavedCoverPath(value, root) {
  if (typeof value !== 'string' || !value.trim()) return null
  const file = parseCoverPath(value.trim(), root)
  return file && hasImageExtension(file) && isSavedCover(file, root) ? file : null
}

function hasSavedCoverHint(value, root) {
  if (typeof value !== 'string' || !value.trim()) return false
  const source = value.trim()
  const mime = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(source)?.[1].toLowerCase()
  if (mime) return ALLOWED_MIMES.has(mime)
  return Boolean(resolveSavedCoverPath(source, root))
}

function hasOriginalImageHint(source) {
  return isLocalAbsolutePath(source) && hasImageExtension(source)
}

function parseStorageBinding(value) {
  if (typeof value === 'string') {
    if (value.length > 8192) return null
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (Object.hasOwn(value, 'value') && value.stableId === undefined) {
    value = value.value
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function hasLocalPreviewHint(source, storageBinding) {
  if (typeof source !== 'string' || !source.trim() || source.length > 32768 || source.includes('\0')) return false
  const value = source.trim()
  if (isLocalAbsolutePath(value)) return true
  if (process.platform !== 'win32' || value.startsWith('/') || value.startsWith('\\') || value.includes(':')) return false
  const binding = parseStorageBinding(storageBinding)
  return binding?.version === 1 && typeof binding.stableId === 'string' && binding.stableId.trim().length > 0 &&
    binding.stableId.length <= 512 && typeof binding.relativePath === 'string' &&
    binding.relativePath.length <= 32768 && !binding.relativePath.includes('\0')
}

function hasExplicitCoverValue(record, type) {
  const fields = type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
  return fields.some(field => {
    const value = fieldValue(record?.[field])
    return typeof value === 'string' && value.trim().length > 0
  })
}

// A missing profile row is normal during first launch and uses the app's false default.
// Malformed or unreadable settings are unknown, so automatic local previews stay hidden.
function readDisguiseMode(database) {
  try {
    const table = database.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'settings'",
    ).get()
    if (!table) return false
    const row = database.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main')
    if (!row) return false
    if (typeof row.jsonData !== 'string') return null
    const settings = JSON.parse(row.jsonData)
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
    if (settings.disguiseMode !== undefined && typeof settings.disguiseMode !== 'boolean') return null
    return settings.disguiseMode === true
  } catch {
    return null
  }
}

async function readRasterFile(file, coverRoot) {
  if (!isLocalAbsolutePath(file) || !hasImageExtension(file) || (coverRoot && !isSavedCover(file, coverRoot))) {
    return null
  }
  let handle
  try {
    if ((hasPrivateBoundary() && await isPrivatePathAsync(file)) || !(await fs.lstat(file)).isFile()) return null
    const resolved = await fs.realpath(file)
    if (!isLocalAbsolutePath(resolved) ||
        (resolved !== file && hasPrivateBoundary() && await isPrivatePathAsync(resolved))) return null
    if (coverRoot && !isSavedCover(resolved, await fs.realpath(coverRoot))) return null
    handle = await fs.open(resolved, 'r')
    const info = await handle.stat()
    if (!info.isFile() || info.size <= 0 || info.size > MAX_COVER_FILE_SIZE) return null
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) return null
      offset += bytesRead
    }
    const format = detectImageFormat(bytes)
    const extension = path.extname(file).toLowerCase().replace(/^\.jpeg$/, '.jpg')
    return format && format.ext === extension ? { bytes, extension } : null
  } catch {
    return null
  } finally {
    if (handle) await handle.close()
  }
}

function embeddedRaster(source) {
  if (source.length > MAX_EMBEDDED_LENGTH) return null
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/]+={0,2})$/i.exec(source)
  if (!match) return null
  const mime = match[1].toLowerCase()
  if (!ALLOWED_MIMES.has(mime)) return null
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.length > MAX_DECODED_DATAURL) return null
  const format = detectImageFormat(bytes)
  return format?.mime === mime ? { bytes, extension: format.ext } : null
}

function createSingleImageResolver() {
  if (process.platform !== 'win32') return resolveLocalResourcePath
  const { createStorageBindingService } = require('../services/storage-binding-service')
  const resolver = require('../services/storage-resolver')
  const service = createStorageBindingService({
    listVolumes: resolver.listStorageVolumes,
    getPathInfo: resolver.getStorageInfoForPath,
    normalizeDriveLetter: resolver.normalizeDriveLetter,
  })
  return (binding, original) => service.resolveResourcePath(binding, original, false, { recommendBinding: false })
}

function createLanCoverReader({
  Database,
  resolveDatabasePath,
  decode = validateImageLayer2,
  resolveSingleImage,
  resourcePreviewService,
}) {
  function thumbnail(raster) {
    if (!raster) return null
    const decoded = decode(raster.bytes, raster.extension)
    if (!decoded.ok) return null
    const { width, height } = decoded.size
    const edge = Math.max(width, height)
    const image = edge > MAX_THUMBNAIL_EDGE
      ? decoded.image.resize(width >= height ? { width: MAX_THUMBNAIL_EDGE } : { height: MAX_THUMBNAIL_EDGE })
      : decoded.image
    const result = image.toPNG()
    return result.length > 0 && result.length <= MAX_THUMBNAIL_BYTES ? result : null
  }

  async function readSavedCover(record, type, root) {
    const fields = type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
    for (const field of fields) {
      const value = fieldValue(record[field])
      if (typeof value !== 'string' || !value) continue
      const source = value.trim()
      let raster
      if (/^data:/i.test(source)) {
        raster = embeddedRaster(source)
      } else {
        const file = parseCoverPath(source, root)
        if (file) raster = await readRasterFile(file, root)
      }
      const preview = thumbnail(raster)
      if (preview) return preview
    }
    return null
  }

  async function readOriginalImage(record) {
    const originalPath = fieldValue(record.resourcePath)
    if (!hasOriginalImageHint(originalPath)) return null
    const binding = fieldValue(record.storageBinding) ?? null
    if (binding && (!binding.stableId || binding.version !== 1)) return null
    resolveSingleImage ??= createSingleImageResolver()
    const resolved = await resolveSingleImage(binding, originalPath)
    if (!resolved?.success || resolved.status !== 'AVAILABLE') return null
    return thumbnail(await readRasterFile(resolved.resolvedPath))
  }

  function databaseIsCurrent(databasePath) {
    try { return resolveDatabasePath() === databasePath } catch { return false }
  }

  async function readCurrentDisguiseMode(databasePath) {
    if (!databaseIsCurrent(databasePath) || (hasPrivateBoundary() && await isPrivatePathAsync(databasePath))) return null
    let database
    try {
      database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
      if (!databaseIsCurrent(databasePath)) return null
      const mode = readDisguiseMode(database)
      return databaseIsCurrent(databasePath) ? mode : null
    } catch {
      return null
    } finally {
      if (database) {
        try { database.close() } catch {}
      }
    }
  }

  async function readCachedPreview(record, cacheResourceType, databasePath) {
    const lookup = resourcePreviewService?.getCachedResourcePreviewPath
    const resourcePath = fieldValue(record.resourcePath)
    const rawBinding = fieldValue(record.storageBinding) ?? null
    const binding = parseStorageBinding(rawBinding)
    if (typeof lookup !== 'function' || !hasLocalPreviewHint(resourcePath, binding)) return null

    let cached
    try {
      cached = await lookup.call(resourcePreviewService, {
        resourcePath,
        resourceType: cacheResourceType,
        ...(binding ? { storageBinding: binding } : {}),
      })
    } catch {
      return null
    }
    if (!cached || !isLocalAbsolutePath(cached.path) || cached.path.length > 4096 ||
        path.extname(cached.path).toLowerCase() !== '.jpg' ||
        !Number.isSafeInteger(cached.version) || cached.version < 0 ||
        !databaseIsCurrent(databasePath)) return null

    const preview = thumbnail(await readRasterFile(cached.path))
    if (!preview || !databaseIsCurrent(databasePath) || (await readCurrentDisguiseMode(databasePath)) !== false) return null
    return preview
  }

  async function withCurrentGroupOverride(reference, read) {
    const { id, pageId, databasePath, groupVersion, coverVersion, coverFileName } = reference
    if (!databaseIsCurrent(databasePath) || (hasPrivateBoundary() && await isPrivatePathAsync(databasePath))) return null
    let database
    try {
      database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
      // Categories depend on catalog projection, which itself imports the cover helpers.
      const { readLanCategory } = require('./lan-categories')
      if (readDisguiseMode(database) !== false || !readLanCategory(database, pageId) ||
          !database.prepare('SELECT 1 FROM media_groups WHERE id = ? AND pageId = ? AND version = ?')
            .get(id, pageId, groupVersion)) return null
      const override = readCoverOverride(database, { targetKind: 'media_group', targetType: '', targetId: id })
      if (!override?.coverFileName || override.coverFileName !== coverFileName ||
          override.updatedAtMs !== coverVersion || !databaseIsCurrent(databasePath)) return null
      return read(database, override.coverFileName)
    } catch {
      return null
    } finally {
      if (database) database.close()
    }
  }

  async function readGroupOverride(reference) {
    const result = await withCurrentGroupOverride(reference, (database, filename) => ({
      bytes: readCoverAsset(database, filename),
    }))
    if (!result) return null
    let preview = result.bytes && thumbnail({ bytes: result.bytes, extension: '.jpg' })
    for (const candidate of reference.candidates ?? []) {
      if (preview) break
      if (!await withCurrentGroupOverride(reference, () => true)) return null
      preview = await readLanCover(candidate)
    }
    return preview && await withCurrentGroupOverride(reference, () => true) ? preview : null
  }

  async function readLanCover(reference) {
    if (reference.kind === 'group-cover-override') return readGroupOverride(reference)
    const { id, type, databasePath } = reference
    const currentPath = resolveDatabasePath()
    if (databasePath !== currentPath || (hasPrivateBoundary() && await isPrivatePathAsync(databasePath))) return null
    const table = identityToTableName(type)
    if (!table || typeof id !== 'string') return null
    const database = new Database(currentPath, { readonly: true, fileMustExist: true, timeout: 200 })
    let record
    let disguiseMode = null
    try {
      const row = database.prepare('SELECT jsonData FROM "' + table + '" WHERE id = ?').get(id)
      if (!row) return null
      record = JSON.parse(row.jsonData)
      disguiseMode = readDisguiseMode(database)
    } catch {
      return null
    } finally {
      database.close()
    }
    if (!record || canonicalResourceIdentity(record.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]) !== type) return null
    const resourcePath = fieldValue(record.resourcePath)
    if (hasPrivateBoundary() && (isLocalAbsolutePath(resourcePath) || /^file:/i.test(resourcePath || '')) &&
        await isPrivatePathAsync(resourcePath)) return null
    const cacheResourceType = record.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]
    const manualCover = hasExplicitCoverValue(record, type)
    const root = path.dirname(currentPath)
    if (manualCover) {
      const savedPreview = await readSavedCover(record, type, root)
      return databaseIsCurrent(currentPath) ? savedPreview : null
    }
    if (disguiseMode !== false || !databaseIsCurrent(currentPath)) return null
    if (type === 'singleImage') {
      const preview = await readOriginalImage(record)
      if ((await readCurrentDisguiseMode(currentPath)) !== false) return null
      if (preview) return preview
    }
    return readCachedPreview(record, cacheResourceType, currentPath)
  }

  return readLanCover
}

module.exports = {
  createLanCoverReader,
  hasSavedCoverHint,
  resolveSavedCoverPath,
  hasOriginalImageHint,
  hasLocalPreviewHint,
  hasExplicitCoverValue,
  readDisguiseMode,
  MAX_THUMBNAIL_BYTES,
}
