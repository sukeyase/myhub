'use strict'

const crypto = require('node:crypto')
const path = require('node:path')
const {
  CONTAINER_IDENTITIES,
  LEAF_IDENTITIES,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')

const TRASHABLE_IDENTITIES = new Set([...LEAF_IDENTITIES, ...CONTAINER_IDENTITIES])
const DIRECTORY_IDENTITIES = new Set(['manga', ...CONTAINER_IDENTITIES])

const PREVIEW_CHANNEL = 'resource-trash-preview'
const COMMIT_CHANNEL = 'resource-trash-commit'
const DEFAULT_PREVIEW_TTL_MS = 60_000
const MAX_ACTIVE_PREVIEWS = 128
const IDENTITY_FIELDS = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink']
const BINDING_FIELDS = [
  'version', 'stableId', 'identitySource', 'identityReliable', 'relativePath',
  'entryKind', 'originalDriveLetter', 'volumeLabelHint', 'createdAt', 'updatedAt',
]

function isRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(value, keys) {
  if (!isRecord(value)) return false
  const actual = Reflect.ownKeys(value)
  return actual.length === keys.length && keys.every(key => actual.includes(key))
}

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

function safeFailure(error, fallback = 'OPERATION_FAILED') {
  return error && typeof error === 'object' && typeof error.code === 'string'
    ? error.code
    : fallback
}

function normalizeResourceId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) fail('INVALID_ARGUMENT')
    return String(value)
  }
  if (typeof value !== 'string' || value.length === 0 || value.length > 256 ||
      value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('INVALID_ARGUMENT')
  }
  return value
}

function normalizeResourceReference(value) {
  if (!hasExactKeys(value, ['resourceType', 'resourceId']) || typeof value.resourceType !== 'string') {
    fail('INVALID_ARGUMENT')
  }
  const identity = canonicalResourceIdentity(value.resourceType)
  if (!identity || !TRASHABLE_IDENTITIES.has(identity)) fail('RESOURCE_KIND_UNSUPPORTED')
  const tableName = identityToTableName(identity)
  if (!tableName) fail('RESOURCE_KIND_UNSUPPORTED')
  return Object.freeze({ resourceType: identity, resourceId: normalizeResourceId(value.resourceId), tableName })
}

function readField(value) {
  if (typeof value === 'string') return value
  if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, 'value')) return value.value
  return value
}

function normalizeBinding(value) {
  const raw = value == null ? null : readField(value)
  if (raw == null) return null
  if (!hasExactKeys(raw, BINDING_FIELDS) || raw.version !== 1 ||
      typeof raw.stableId !== 'string' || raw.stableId.length === 0 ||
      !['volume-guid', 'volume-serial'].includes(raw.identitySource) ||
      typeof raw.identityReliable !== 'boolean' || typeof raw.relativePath !== 'string' ||
      !['file', 'directory'].includes(raw.entryKind) ||
      (raw.originalDriveLetter !== null && typeof raw.originalDriveLetter !== 'string') ||
      (raw.volumeLabelHint !== null && typeof raw.volumeLabelHint !== 'string') ||
      typeof raw.createdAt !== 'string' || raw.createdAt.length === 0 ||
      typeof raw.updatedAt !== 'string' || raw.updatedAt.length === 0) {
    fail('INVALID_BINDING')
  }
  if (raw.identityReliable !== true) fail('VOLUME_UNRELIABLE')
  return Object.freeze(Object.fromEntries(BINDING_FIELDS.map(field => [field, raw[field]])))
}

function isWindowsDrivePath(value) {
  return typeof value === 'string' && /^[a-z]:[\\/]/i.test(value) &&
    !value.startsWith('\\\\') && !value.startsWith('//')
}

function normalizeWindowsFilePath(value, pathApi = path.win32) {
  if (!isWindowsDrivePath(value) || value.length > 30000 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('LOCAL_FILE_REQUIRED')
  }
  const segments = value.slice(3).split(/[\\/]+/)
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes(':') || /[<>"|?*]/.test(segment) || /[ .]$/.test(segment)) {
      fail('PATH_INVALID')
    }
    const deviceName = segment.replace(/[ .]+$/g, '').split('.')[0]
    if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(deviceName)) fail('PATH_INVALID')
  }
  const normalized = pathApi.normalize(value)
  const root = pathApi.parse(normalized).root
  if (!/^[a-z]:\\$/i.test(root) || normalized.startsWith('\\\\')) fail('PATH_INVALID')
  if (normalized.length <= root.length) fail('VOLUME_ROOT')
  return normalized.replace(/[\\/]+$/g, '')
}

function pathKey(value, pathApi = path.win32) {
  return pathApi.normalize(value).replace(/\//g, '\\').toLowerCase()
}

function samePath(left, right, pathApi = path.win32) {
  return pathKey(left, pathApi) === pathKey(right, pathApi)
}

function isWithinRoot(target, root, pathApi = path.win32) {
  const normalizedTarget = pathApi.normalize(target)
  const normalizedRoot = pathApi.normalize(root)
  if (!pathApi.isAbsolute(normalizedTarget) || !pathApi.isAbsolute(normalizedRoot)) return false
  const relative = pathApi.relative(normalizedRoot.toLowerCase(), normalizedTarget.toLowerCase())
  return relative === '' || (relative !== '..' && !relative.startsWith('..\\') && !pathApi.isAbsolute(relative))
}

function getDefaultProtectedRoots() {
  const { app } = require('electron')
  const sqlite = require('../database/sqlite')
  const roots = [
    app.getAppPath(),
    app.getPath('userData'),
    sqlite.getSaveDataDirectory(),
    process.resourcesPath,
    path.win32.dirname(process.execPath),
    process.env.SystemRoot,
    process.env.WINDIR,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432,
    process.env.ProgramData,
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
  ]
  return roots.filter(value => typeof value === 'string' && value.length > 0)
}

function assertOutsideProtectedRoots(filePath, getProtectedRoots, pathApi, directoryTarget = false) {
  let roots
  try { roots = getProtectedRoots() } catch (_) { fail('PROTECTED_PATHS_UNAVAILABLE') }
  if (!Array.isArray(roots) || roots.length === 0) fail('PROTECTED_PATHS_UNAVAILABLE')
  for (const root of roots) {
    if (typeof root !== 'string' || !pathApi.isAbsolute(root)) fail('PROTECTED_PATHS_UNAVAILABLE')
    if (isWithinRoot(filePath, root, pathApi)) fail('PROTECTED_PATH')
    if (directoryTarget && isWithinRoot(root, filePath, pathApi)) fail('PROTECTED_PATH')
  }
  const volumeRoot = pathApi.parse(filePath).root
  for (const systemDirectory of ['$Recycle.Bin', 'System Volume Information']) {
    const protectedPath = pathApi.join(volumeRoot, systemDirectory)
    if (isWithinRoot(filePath, protectedPath, pathApi) ||
        (directoryTarget && isWithinRoot(protectedPath, filePath, pathApi))) fail('PROTECTED_PATH')
  }
}

function sameBinding(left, right) {
  if (left === null || right === null) return left === right
  return BINDING_FIELDS.every(field => left[field] === right[field])
}

function sameFileIdentity(left, right) {
  if (!isRecord(left) || !isRecord(right)) return false
  return IDENTITY_FIELDS.every(field => left[field] === right[field])
}

function sameDirectoryInspection(left, right) {
  if (!left || !right || left.fileCount !== right.fileCount || left.sizeBytes !== right.sizeBytes ||
      !sameFileIdentity(left.rootIdentity, right.rootIdentity) ||
      !Array.isArray(left.parentChain) || !Array.isArray(right.parentChain) ||
      left.parentChain.length !== right.parentChain.length ||
      !Array.isArray(left.manifest) || !Array.isArray(right.manifest) ||
      left.manifest.length !== right.manifest.length) return false

  for (let index = 0; index < left.parentChain.length; index += 1) {
    const prior = left.parentChain[index]
    const current = right.parentChain[index]
    if (!samePath(prior.path, current.path) || !isRecord(prior.identity) || !isRecord(current.identity) ||
        prior.identity.dev !== current.identity.dev || prior.identity.ino !== current.identity.ino) return false
  }
  for (let index = 0; index < left.manifest.length; index += 1) {
    const prior = left.manifest[index]
    const current = right.manifest[index]
    if (prior.relativePath !== current.relativePath || prior.kind !== current.kind ||
        !sameFileIdentity(prior, current)) return false
  }
  return true
}

function validateDirectoryInspection(inspected, candidatePath, pathApi) {
  if (!inspected || inspected.ok !== true || inspected.targetKind !== 'directory' ||
      typeof inspected.path !== 'string' || !samePath(inspected.path, candidatePath, pathApi) ||
      !isRecord(inspected.rootIdentity) ||
      !IDENTITY_FIELDS.every(field => Object.prototype.hasOwnProperty.call(inspected.rootIdentity, field)) ||
      !Number.isSafeInteger(inspected.fileCount) || inspected.fileCount < 0 || inspected.fileCount > 5000 ||
      !Number.isSafeInteger(inspected.sizeBytes) || inspected.sizeBytes < 0 ||
      !Array.isArray(inspected.parentChain) || inspected.parentChain.length < 1 ||
      !Array.isArray(inspected.manifest) || inspected.manifest.length > 5199) {
    fail(inspected && typeof inspected.code === 'string' ? inspected.code : 'DIRECTORY_INSPECTION_FAILED')
  }
  if (!inspected.parentChain.every(entry => entry && typeof entry.path === 'string' && isRecord(entry.identity) &&
      IDENTITY_FIELDS.every(field => Object.prototype.hasOwnProperty.call(entry.identity, field)))) {
    fail('DIRECTORY_INSPECTION_FAILED')
  }
  let actualFileCount = 0
  let actualDirectoryCount = 0
  let actualSizeBytes = 0
  const relativeNames = new Set()
  for (const entry of inspected.manifest) {
    if (!isRecord(entry) || typeof entry.relativePath !== 'string' || entry.relativePath.length === 0 ||
        entry.relativePath.startsWith('/') || entry.relativePath.includes('\\') ||
        entry.relativePath.split('/').some(segment => segment === '' || segment === '.' || segment === '..') ||
        (entry.kind !== 'file' && entry.kind !== 'directory') ||
        !IDENTITY_FIELDS.every(field => Object.prototype.hasOwnProperty.call(entry, field))) {
      fail('DIRECTORY_INSPECTION_FAILED')
    }
    const relativeKey = entry.relativePath.toLowerCase()
    if (relativeNames.has(relativeKey)) fail('DIRECTORY_INSPECTION_FAILED')
    relativeNames.add(relativeKey)
    const entrySize = Number(entry.size)
    const entryLinks = Number(entry.nlink)
    if (!Number.isSafeInteger(entrySize) || entrySize < 0 || !Number.isSafeInteger(entryLinks) || entryLinks < 1) {
      fail('DIRECTORY_INSPECTION_FAILED')
    }
    if (entry.kind === 'file') {
      if (entryLinks !== 1 || actualSizeBytes > Number.MAX_SAFE_INTEGER - entrySize) fail('DIRECTORY_INSPECTION_FAILED')
      actualFileCount += 1
      actualSizeBytes += entrySize
    } else {
      actualDirectoryCount += 1
    }
  }
  if (actualFileCount !== inspected.fileCount || actualDirectoryCount > 199 ||
      actualSizeBytes !== inspected.sizeBytes) fail('DIRECTORY_INSPECTION_FAILED')
  return inspected
}

function normalizeVolumeResult(result) {
  if (!result || result.success !== true || !Array.isArray(result.data)) fail('VOLUME_ENUMERATION_FAILED')
  return result.data
}

function normalizeDriveLetters(volume) {
  if (!volume || !Array.isArray(volume.driveLetters)) return []
  return volume.driveLetters.map(letter => {
    if (typeof letter !== 'string') return null
    const match = letter.match(/^([a-z]):?\\?$/i)
    return match ? `${match[1].toUpperCase()}:` : null
  }).filter(Boolean)
}

function volumeSnapshot(volume, driveLetter) {
  return {
    stableId: volume.stableId,
    identitySource: volume.identitySource,
    identityReliable: volume.identityReliable,
    driveLetter,
    driveLetters: normalizeDriveLetters(volume).sort(),
    fileSystem: volume.fileSystem,
  }
}

function volumeDisplay(volume, driveLetter) {
  return {
    driveLetter,
    label: typeof volume.volumeLabel === 'string' ? volume.volumeLabel : '',
    fileSystem: volume.fileSystem,
  }
}

function sameVolumeSnapshot(left, right) {
  return left.stableId === right.stableId &&
    left.identitySource === right.identitySource &&
    left.identityReliable === right.identityReliable &&
    left.driveLetter === right.driveLetter &&
    left.driveLetters.join('\0') === right.driveLetters.join('\0') &&
    left.fileSystem === right.fileSystem
}

function defaultReadResource(reference) {
  const sqlite = require('../database/sqlite')
  const Database = require('better-sqlite3')
  const databasePath = sqlite.getExistingDatabasePathForSnapshot()
  const db = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const row = db.prepare(`SELECT id, jsonData FROM "${reference.tableName}" WHERE id = ?`).get(reference.resourceId)
    if (!row) return null
    if (typeof row.id !== 'string' && typeof row.id !== 'number') fail('RESOURCE_RECORD_INVALID')
    if (String(row.id) !== reference.resourceId || typeof row.jsonData !== 'string') fail('RESOURCE_RECORD_INVALID')
    let payload
    try { payload = JSON.parse(row.jsonData) } catch (_) { fail('RESOURCE_RECORD_INVALID') }
    if (!isRecord(payload)) fail('RESOURCE_RECORD_INVALID')
    return { rowId: String(row.id), payload }
  } finally {
    try { if (db.open) db.close() } catch (_) { /* Read-only close failure never exposes database details. */ }
  }
}

function defaultListStorageVolumes() {
  return require('../services/storage-resolver').listStorageVolumesFresh()
}

function defaultInspectPath(filePath) {
  return require('../services/database-restore-windows-files').inspectWindowsRegularFilePath(filePath)
}

function defaultInspectDirectory(filePath) {
  return require('../services/database-restore-windows-files').inspectWindowsDirectoryManifest(filePath)
}

function resolveDirectoryCandidatePath(row, volumes, pathApi) {
  if (!row.binding) {
    return { success: true, status: 'AVAILABLE', resolvedPath: row.normalizedOriginalPath }
  }

  const { validateRelativePath } = require('../utils/storage-path-validation')
  if (!validateRelativePath(row.binding.relativePath, pathApi)) fail('PATH_INVALID')
  let classification
  try {
    const { classifyEntity } = require('../services/availability-resolver')
    classification = classifyEntity({
      resourcePath: row.originalPath,
      storageBinding: row.binding,
    }, volumes, true, pathApi)
  } catch (_) { fail('PATH_RESOLUTION_FAILED') }
  if (classification && classification.status === 'needs_fs_check' &&
      typeof classification.candidatePath === 'string') {
    return { success: true, status: 'AVAILABLE', resolvedPath: classification.candidatePath }
  }
  if (classification && classification.status === 'drive-offline') fail('VOLUME_UNAVAILABLE')
  if (classification && classification.status === 'unknown') fail('VOLUME_UNRELIABLE')
  fail('PATH_RESOLUTION_FAILED')
}

function defaultResolveCandidatePath({ binding, originalPath, volumes, pathApi }) {
  const { createStorageBindingService } = require('../services/storage-binding-service')
  const storageResolver = require('../services/storage-resolver')
  const getPathInfo = async filePath => {
    const root = pathApi.parse(filePath).root.toUpperCase()
    const driveLetter = root.slice(0, 2)
    const matches = volumes.filter(volume => normalizeDriveLetters(volume).includes(driveLetter))
    if (matches.length !== 1) return { success: false, error: { code: 'VOLUME_NOT_UNIQUE' } }
    return { success: true, data: { matchedVolume: matches[0], matchedBy: 'driveLetter' } }
  }
  const service = createStorageBindingService({
    listVolumes: async () => ({ success: true, data: volumes }),
    getPathInfo,
    normalizeDriveLetter: storageResolver.normalizeDriveLetter,
    pathApi,
  })
  return service.resolveResourcePath(binding, originalPath, false)
}

function mapResolutionFailure(result) {
  const code = result && result.error && result.error.code
  if (code === 'UNSUPPORTED' || code === 'INVALID_ARGUMENT' || code === 'INVALID_BINDING' || code === 'PATH_TRAVERSAL_REJECTED') {
    return code === 'PATH_TRAVERSAL_REJECTED' ? 'PATH_INVALID' : code
  }
  if (result && result.status === 'RESOURCE_NOT_FOUND') return 'FILE_MISSING'
  if (result && result.status === 'DRIVE_NOT_CONNECTED') return 'VOLUME_UNAVAILABLE'
  if (result && result.status === 'BINDING_UNRELIABLE') return 'VOLUME_UNRELIABLE'
  return 'PATH_RESOLUTION_FAILED'
}

function readDefaultResourceIdentity(reference, payload, rowId) {
  const storedId = readField(payload.id)
  if (storedId !== undefined && storedId !== null && String(storedId) !== rowId) fail('RESOURCE_ID_MISMATCH')

  const storedType = readField(payload.resourceType)
  const tableDefault = TABLE_LEGACY_DEFAULT_TYPE[reference.tableName]
  const actualIdentity = storedType == null
    ? canonicalResourceIdentity(tableDefault)
    : canonicalResourceIdentity(storedType)
  if (!actualIdentity || actualIdentity !== reference.resourceType ||
      identityToTableName(actualIdentity) !== reference.tableName) fail('RESOURCE_TYPE_MISMATCH')
  return actualIdentity
}

function makeOwner(event) {
  if (!event || !event.sender || !event.senderFrame || event.senderFrame.parent !== null) return null
  return Object.freeze({ sender: event.sender, frame: event.senderFrame })
}

function sameOwner(left, right) {
  return !!left && !!right && left.sender === right.sender && left.frame === right.frame
}

function createResourceTrashService(options = {}) {
  const platform = options.platform || process.platform
  const pathApi = options.pathApi || path.win32
  const now = options.now || Date.now
  const previewTtlMs = Number.isFinite(options.previewTtlMs) && options.previewTtlMs > 0
    ? options.previewTtlMs
    : DEFAULT_PREVIEW_TTL_MS
  const readResource = options.readResource || defaultReadResource
  const listStorageVolumes = options.listStorageVolumes || defaultListStorageVolumes
  const resolveCandidatePath = options.resolveCandidatePath || defaultResolveCandidatePath
  const inspectPath = options.inspectPath || defaultInspectPath
  const inspectDirectory = options.inspectDirectory || defaultInspectDirectory
  const getProtectedRoots = options.getProtectedRoots || getDefaultProtectedRoots
  const trashItem = options.trashItem
  const createPreviewToken = options.createPreviewToken || (() => crypto.randomBytes(32).toString('hex'))
  if (typeof trashItem !== 'function') throw new TypeError('TRASH_ITEM_REQUIRED')

  const previews = new Map()
  let executionBusy = false

  function pruneExpired(currentTime) {
    for (const [token, entry] of previews) {
      if (currentTime >= entry.expiresAt) previews.delete(token)
    }
  }

  function readClock() {
    const value = now()
    if (!Number.isFinite(value) || value < 0) fail('CLOCK_UNAVAILABLE')
    return value
  }

  async function readCurrentResource(reference) {
    let row
    try { row = await readResource(reference) } catch (_) { fail('RESOURCE_LOOKUP_FAILED') }
    if (row == null) fail('RESOURCE_NOT_FOUND')
    const rowId = typeof row.rowId === 'string' ? row.rowId : (typeof row.id === 'string' ? row.id : null)
    const payload = row.payload || row.resource || row
    if (!rowId || rowId !== reference.resourceId || !isRecord(payload)) fail('RESOURCE_RECORD_INVALID')
    const identity = readDefaultResourceIdentity(reference, payload, rowId)

    const originalPath = readField(payload.resourcePath)
    if (typeof originalPath !== 'string' || originalPath.length === 0) fail('RESOURCE_PATH_MISSING')
    const normalizedOriginalPath = normalizeWindowsFilePath(originalPath, pathApi)
    const binding = normalizeBinding(payload.storageBinding)
    return { rowId, payload, identity, originalPath, normalizedOriginalPath, binding }
  }

  async function readVolumes() {
    let result
    try { result = await listStorageVolumes() } catch (_) { fail('VOLUME_ENUMERATION_FAILED') }
    return normalizeVolumeResult(result)
  }

  function findCurrentVolume(volumes, candidatePath, binding) {
    const root = pathApi.parse(candidatePath).root
    if (!/^[a-z]:\\$/i.test(root)) fail('PATH_INVALID')
    const driveLetter = root.slice(0, 2).toUpperCase()
    const matches = binding
      ? volumes.filter(volume => volume && volume.stableId === binding.stableId)
      : volumes.filter(volume => normalizeDriveLetters(volume).includes(driveLetter))
    if (matches.length !== 1) fail(matches.length === 0 ? 'VOLUME_UNAVAILABLE' : 'VOLUME_NOT_UNIQUE')

    const volume = matches[0]
    const driveMatches = volumes.filter(candidate => normalizeDriveLetters(candidate).includes(driveLetter))
    if (driveMatches.length !== 1) fail(driveMatches.length === 0 ? 'VOLUME_UNAVAILABLE' : 'VOLUME_NOT_UNIQUE')
    if (driveMatches[0] !== volume) fail('VOLUME_MISMATCH')
    const driveLetters = normalizeDriveLetters(volume)
    if (!volume.isReady || typeof volume.fileSystem !== 'string' || volume.fileSystem.length === 0 ||
        !driveLetters.includes(driveLetter)) fail('VOLUME_UNAVAILABLE')
    if (typeof volume.stableId !== 'string' || volume.stableId.length === 0 ||
        volume.identityReliable !== true || !['volume-guid', 'volume-serial'].includes(volume.identitySource)) {
      fail('VOLUME_UNRELIABLE')
    }
    if (binding && (binding.identityReliable !== true || binding.stableId !== volume.stableId ||
        binding.identitySource !== volume.identitySource)) fail('VOLUME_MISMATCH')
    return { volume, driveLetter, snapshot: volumeSnapshot(volume, driveLetter) }
  }

  async function resolveCurrent(reference) {
    if (platform !== 'win32') fail('UNSUPPORTED_PLATFORM')
    const row = await readCurrentResource(reference)
    const directoryCapable = DIRECTORY_IDENTITIES.has(reference.resourceType)
    const containerRequiresDirectory = CONTAINER_IDENTITIES.has(reference.resourceType)
    if (row.binding && row.binding.entryKind === 'directory' && !directoryCapable) fail('DIRECTORY_UNSUPPORTED')

    let volumes
    try { volumes = await readVolumes() } catch (error) { throw error }
    let resolved
    if (directoryCapable) {
      try { resolved = resolveDirectoryCandidatePath(row, volumes, pathApi) } catch (error) { throw error }
    } else {
      try {
        resolved = await resolveCandidatePath({
          binding: row.binding,
          originalPath: row.originalPath,
          volumes,
          pathApi,
          resourceRef: reference,
        })
      } catch (_) { fail('PATH_RESOLUTION_FAILED') }
    }
    if (!resolved || resolved.success !== true || resolved.status !== 'AVAILABLE' ||
        typeof resolved.resolvedPath !== 'string') fail(mapResolutionFailure(resolved))

    const candidatePath = normalizeWindowsFilePath(resolved.resolvedPath, pathApi)
    assertOutsideProtectedRoots(candidatePath, getProtectedRoots, pathApi)
    const currentVolume = findCurrentVolume(volumes, candidatePath, row.binding)

    async function inspectDirectoryTarget() {
      if (!directoryCapable) fail('DIRECTORY_UNSUPPORTED')
      assertOutsideProtectedRoots(candidatePath, getProtectedRoots, pathApi, true)
      let inspected
      try { inspected = await inspectDirectory(candidatePath) } catch (_) { fail('DIRECTORY_INSPECTION_FAILED') }
      inspected = validateDirectoryInspection(inspected, candidatePath, pathApi)

      // A directory walk can take time; ensure the authoritative row and current volume
      // still describe the same target before returning any previewable manifest.
      const latestRow = await readCurrentResource(reference)
      if (latestRow.rowId !== row.rowId || latestRow.identity !== row.identity ||
          latestRow.originalPath !== row.originalPath || !sameBinding(latestRow.binding, row.binding)) {
        fail('PREVIEW_STALE')
      }
      const latestVolumes = await readVolumes()
      const latestVolume = findCurrentVolume(latestVolumes, candidatePath, row.binding)
      if (!sameVolumeSnapshot(currentVolume.snapshot, latestVolume.snapshot)) fail('VOLUME_CHANGED')

      return {
        reference,
        rowId: row.rowId,
        identity: row.identity,
        originalPath: row.originalPath,
        normalizedOriginalPath: row.normalizedOriginalPath,
        binding: row.binding,
        candidatePath,
        volume: latestVolume.snapshot,
        displayVolume: volumeDisplay(latestVolume.volume, latestVolume.driveLetter),
        targetKind: 'directory',
        size: inspected.sizeBytes,
        fileCount: inspected.fileCount,
        fileIdentity: inspected.rootIdentity,
        directoryInspection: inspected,
      }
    }

    if (row.binding && row.binding.entryKind === 'directory') return inspectDirectoryTarget()

    let inspected
    try { inspected = await inspectPath(candidatePath) } catch (_) { fail('FILE_INSPECTION_FAILED') }
    if (inspected && inspected.ok === false && inspected.code === 'DIRECTORY_TARGET') {
      if (row.binding && row.binding.entryKind === 'file') fail('BINDING_KIND_MISMATCH')
      return inspectDirectoryTarget()
    }
    if (!inspected || inspected.ok !== true || typeof inspected.path !== 'string' ||
        !samePath(inspected.path, candidatePath, pathApi) || !Number.isSafeInteger(inspected.size) ||
        inspected.size < 0 || !isRecord(inspected.identity)) {
      fail(inspected && typeof inspected.code === 'string' ? inspected.code : 'FILE_INSPECTION_FAILED')
    }
    if (containerRequiresDirectory) fail('DIRECTORY_REQUIRED')
    if (!IDENTITY_FIELDS.every(field => Object.prototype.hasOwnProperty.call(inspected.identity, field))) {
      fail('FILE_INSPECTION_FAILED')
    }
    const identitySize = Number(inspected.identity.size)
    const identityLinks = Number(inspected.identity.nlink)
    if (!Number.isSafeInteger(identitySize) || identitySize !== inspected.size || identityLinks !== 1) {
      fail('FILE_INSPECTION_FAILED')
    }

    return {
      reference,
      rowId: row.rowId,
      identity: row.identity,
      originalPath: row.originalPath,
      normalizedOriginalPath: row.normalizedOriginalPath,
      binding: row.binding,
      candidatePath,
      volume: currentVolume.snapshot,
      displayVolume: volumeDisplay(currentVolume.volume, currentVolume.driveLetter),
      targetKind: 'file',
      size: inspected.size,
      fileIdentity: inspected.identity,
      directoryInspection: null,
    }
  }

  function sameResolvedTarget(left, right) {
    const sameBase = left.reference.resourceType === right.reference.resourceType &&
      left.reference.resourceId === right.reference.resourceId &&
      left.rowId === right.rowId && left.identity === right.identity &&
      left.originalPath === right.originalPath &&
      samePath(left.candidatePath, right.candidatePath, pathApi) &&
      sameBinding(left.binding, right.binding) &&
      sameVolumeSnapshot(left.volume, right.volume) &&
      left.targetKind === right.targetKind &&
      left.size === right.size && sameFileIdentity(left.fileIdentity, right.fileIdentity)
    if (!sameBase) return false
    return left.targetKind === 'directory'
      ? left.fileCount === right.fileCount && sameDirectoryInspection(left.directoryInspection, right.directoryInspection)
      : true
  }

  async function preview(event, request) {
    let reference
    try {
      if (!hasExactKeys(request, ['resourceRef'])) fail('INVALID_ARGUMENT')
      reference = normalizeResourceReference(request.resourceRef)
      const owner = makeOwner(event)
      if (!owner) fail('UNAUTHORIZED')
      const currentTime = readClock()
      pruneExpired(currentTime)
      if (previews.size >= MAX_ACTIVE_PREVIEWS) fail('PREVIEW_LIMIT')

      const target = await resolveCurrent(reference)
      let token
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const candidate = createPreviewToken()
        if (typeof candidate === 'string' && candidate.length >= 16 && candidate.length <= 256 && !previews.has(candidate)) {
          token = candidate
          break
        }
      }
      if (!token) fail('TOKEN_GENERATION_FAILED')
      const insertTime = readClock()
      pruneExpired(insertTime)
      if (previews.size >= MAX_ACTIVE_PREVIEWS) fail('PREVIEW_LIMIT')
      const expiresAt = insertTime + previewTtlMs
      previews.set(token, { owner, reference, target, expiresAt })
      const response = {
        ok: true,
        previewToken: token,
        targetPath: target.candidatePath,
        volume: target.displayVolume,
        count: 1,
        sizeBytes: target.size,
        expiresAt,
      }
      if (target.targetKind === 'directory') {
        response.targetKind = 'directory'
        response.fileCount = target.fileCount
      }
      return response
    } catch (error) {
      return { ok: false, code: safeFailure(error) }
    }
  }

  async function commit(event, request) {
    let token
    try {
      if (!hasExactKeys(request, ['previewToken']) || typeof request.previewToken !== 'string' ||
          request.previewToken.length < 16 || request.previewToken.length > 256) fail('INVALID_ARGUMENT')
      token = request.previewToken
      const owner = makeOwner(event)
      if (!owner) fail('UNAUTHORIZED')
      const currentTime = readClock()
      const entry = previews.get(token)
      if (!entry) fail('TOKEN_INVALID')
      if (currentTime >= entry.expiresAt) {
        previews.delete(token)
        fail('TOKEN_EXPIRED')
      }
      if (!sameOwner(entry.owner, owner)) fail('TOKEN_OWNER_MISMATCH')
      if (executionBusy) fail('BUSY')

      // Claim and acquire the single execution lease before the first await.
      previews.delete(token)
      executionBusy = true
      try {
        const current = await resolveCurrent(entry.reference)
        if (current.targetKind === 'directory' && readClock() >= entry.expiresAt) fail('TOKEN_EXPIRED')
        if (!sameResolvedTarget(entry.target, current)) fail('PREVIEW_STALE')
        if (current.targetKind === 'directory' && readClock() >= entry.expiresAt) fail('TOKEN_EXPIRED')
        let result
        try { result = trashItem(current.candidatePath) } catch (_) { fail('TRASH_FAILED') }
        try { await result } catch (_) { fail('TRASH_FAILED') }
        const response = {
          ok: true,
          targetPath: current.candidatePath,
          volume: current.displayVolume,
          count: 1,
          sizeBytes: current.size,
        }
        if (current.targetKind === 'directory') {
          response.targetKind = 'directory'
          response.fileCount = current.fileCount
        }
        return response
      } finally {
        executionBusy = false
      }
    } catch (error) {
      return { ok: false, code: safeFailure(error) }
    }
  }

  return Object.freeze({ preview, commit })
}

function registerResourceTrashIpcHandlers(ipcMain, options = {}) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') throw new TypeError('IPC_MAIN_REQUIRED')
  const secureHandle = options.secureHandle || require('../utils/ipc-gate').secureHandle
  const service = options.service || createResourceTrashService({
    ...options.serviceOptions,
    trashItem: options.trashItem || (options.shell && typeof options.shell.trashItem === 'function'
      ? filePath => options.shell.trashItem(filePath)
      : undefined),
  })

  secureHandle(ipcMain, PREVIEW_CHANNEL, (event, request, ...extra) => {
    if (extra.length !== 0) return { ok: false, code: 'INVALID_ARGUMENT' }
    return service.preview(event, request)
  }, { allowedRoles: ['main', 'folder'] })

  secureHandle(ipcMain, COMMIT_CHANNEL, (event, request, ...extra) => {
    if (extra.length !== 0) return { ok: false, code: 'INVALID_ARGUMENT' }
    return service.commit(event, request)
  }, { allowedRoles: ['main', 'folder'] })

  return service
}

module.exports = {
  PREVIEW_CHANNEL,
  COMMIT_CHANNEL,
  createResourceTrashService,
  registerResourceTrashIpcHandlers,
}
