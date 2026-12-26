'use strict'

const fs = require('fs')
const path = require('path')
const { isDeepStrictEqual } = require('node:util')
const { prepareLibraryDirectoryProofs } = require('../services/library-write-policy')
const mixedPackageScanner = require('../services/mixed-package-scanner')
const { matchesLibraryDatabase } = require('../services/import-source-token')
const { secureHandle } = require('../utils/ipc-gate')
const { canonicalResourceIdentity } = require('../database/resource-identity')

const INPUT_KEYS = new Set([
  'manifestToken', 'sourceToken', 'operationId', 'selectedCandidateIds',
  'packages', 'categoryIds', 'commonTags', 'allowedResourceTypes', 'confirmedGeneralCandidateIds',
])
const PACKAGE_KEYS = new Set(['packageId', 'title', 'creatorName', 'displayName', 'staticMode', 'creatorCategoryName'])
const CLASS_IDENTITIES = Object.freeze({
  Game: 'games', Software: 'software', Image: 'manga', Manga: 'manga',
  SingleImage: 'singleImage', Video: 'video', Anime: 'videoFolder',
  Novel: 'novel', Audio: 'audio', AudioFolder: 'audioFolder',
  Website: 'website', Other: 'other',
})

function strictRecord(value, allowedKeys, requiredKeys = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !allowedKeys.has(key))) return false
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || descriptor.enumerable !== true) return false
  }
  return requiredKeys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function validateInput(input) {
  const required = ['manifestToken', 'sourceToken', 'operationId', 'selectedCandidateIds', 'packages', 'categoryIds', 'commonTags']
  if (!strictRecord(input, INPUT_KEYS, required)) return false
  if (typeof input.manifestToken !== 'string' || !input.manifestToken || input.manifestToken.length > 256 ||
      typeof input.sourceToken !== 'string' || !input.sourceToken || input.sourceToken.length > 256 ||
      !Number.isSafeInteger(input.operationId) || input.operationId <= 0 ||
      !Array.isArray(input.selectedCandidateIds) || input.selectedCandidateIds.length < 1 || input.selectedCandidateIds.length > 5000 ||
      !Array.isArray(input.packages) || input.packages.length > 5000 ||
      !Array.isArray(input.categoryIds) || input.categoryIds.length > 32 ||
      !Array.isArray(input.commonTags) || input.commonTags.length > 200 ||
      (input.allowedResourceTypes !== undefined && (!Array.isArray(input.allowedResourceTypes) || input.allowedResourceTypes.length > 32))) return false
  const selected = new Set()
  for (const id of input.selectedCandidateIds) {
    if (typeof id !== 'string' || !id || id.length > 128 || selected.has(id)) return false
    selected.add(id)
  }
  const confirmed = input.confirmedGeneralCandidateIds
  if (confirmed !== undefined && (!Array.isArray(confirmed) || new Set(confirmed).size !== confirmed.length ||
      confirmed.length > selected.size || !confirmed.every(id => selected.has(id)))) return false
  const packageIds = new Set()
  for (const plan of input.packages) {
    if (!strictRecord(plan, PACKAGE_KEYS, ['packageId', 'title', 'creatorName', 'staticMode']) ||
        typeof plan.packageId !== 'string' || !plan.packageId || plan.packageId.length > 128 ||
        typeof plan.title !== 'string' || typeof plan.creatorName !== 'string' ||
        (plan.displayName !== undefined && typeof plan.displayName !== 'string') ||
        !['album', 'singles'].includes(plan.staticMode) ||
        (plan.creatorCategoryName !== undefined && typeof plan.creatorCategoryName !== 'string') || packageIds.has(plan.packageId)) return false
    packageIds.add(plan.packageId)
  }
  return true
}

function pathWithin(parentPath, candidatePath) {
  const normalize = mixedPackageScanner.normalizePathForComparison
  const parent = normalize(parentPath)
  const candidate = normalize(candidatePath)
  return !!parent && !!candidate && (candidate === parent || candidate.startsWith(parent.endsWith('/') ? parent : `${parent}/`))
}

function authorizePath(manifest, candidatePath, expectedKind, completeDirectoryOnly = false, sourceRootCache = new Map()) {
  if (typeof candidatePath !== 'string' || !(path.isAbsolute(candidatePath) || path.win32.isAbsolute(candidatePath))) {
    return { ok: false, code: 'PATH_OUTSIDE_ROOT' }
  }
  let realPath
  let stats
  try {
    realPath = fs.realpathSync(candidatePath)
    stats = fs.statSync(realPath)
  } catch (_) { return { ok: false, code: 'FILE_CHANGED' } }
  if (mixedPackageScanner.normalizePathForComparison(realPath) !== mixedPackageScanner.normalizePathForComparison(candidatePath)) {
    return { ok: false, code: 'FILE_CHANGED' }
  }
  if ((expectedKind === 'file' && !stats.isFile()) || (expectedKind === 'folder' && !stats.isDirectory())) {
    return { ok: false, code: 'FILE_CHANGED' }
  }
  let authorized = false
  if (completeDirectoryOnly) {
    for (const rawRoot of Array.isArray(manifest.completeDirectoryRoots) ? manifest.completeDirectoryRoots : []) {
      let root = sourceRootCache.get(rawRoot)
      if (root === undefined) {
        try { root = fs.realpathSync(rawRoot) } catch (_) { root = null }
        sourceRootCache.set(rawRoot, root)
      }
      if (!root) continue
      if (stats.isDirectory() && pathWithin(root, realPath)) { authorized = true; break }
    }
  } else {
    for (const source of Array.isArray(manifest.authorizedSources) ? manifest.authorizedSources : []) {
      if (!source || !['file', 'folder'].includes(source.kind) || typeof source.absolutePath !== 'string') continue
      let sourcePath = sourceRootCache.get(source.absolutePath)
      if (sourcePath === undefined) {
        try { sourcePath = fs.realpathSync(source.absolutePath) } catch (_) { sourcePath = null }
        sourceRootCache.set(source.absolutePath, sourcePath)
      }
      if (!sourcePath) continue
      if (source.kind === 'file' ?
        mixedPackageScanner.normalizePathForComparison(sourcePath) === mixedPackageScanner.normalizePathForComparison(realPath) :
        pathWithin(sourcePath, realPath)) {
        authorized = true
        break
      }
    }
  }
  return authorized ? { ok: true, realPath, stats } : { ok: false, code: 'PATH_OUTSIDE_ROOT' }
}

function checkCandidate(manifest, candidateId, cache, expectedKind, sourceRootCache) {
  const record = manifest.candidateById.get(candidateId)
  if (!record || typeof record.normalizedPath !== 'string' || !record.candidate || typeof record.candidate !== 'object') {
    return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
  }
  const candidate = record.candidate
  if (typeof candidate.absolutePath !== 'string' || !['file', 'folder'].includes(candidate.kind) ||
      (expectedKind && candidate.kind !== expectedKind)) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
  let resolved = cache.get(candidateId)
  if (!resolved) {
    resolved = authorizePath(manifest, candidate.absolutePath, candidate.kind, false, sourceRootCache)
    if (!resolved.ok) return resolved
    if (Object.hasOwn(record, 'sourceIdentity') &&
        !isDeepStrictEqual(record.sourceIdentity, mixedPackageScanner.sourceIdentity(resolved.stats))) {
      return { ok: false, code: 'FILE_CHANGED' }
    }
    if (mixedPackageScanner.normalizePathForComparison(candidate.absolutePath) !== record.normalizedPath) {
      return { ok: false, code: 'FILE_CHANGED' }
    }
    cache.set(candidateId, resolved)
  }
  return { ok: true, candidate, path: resolved.realPath, stats: resolved.stats }
}

function commonResultData(skippedCandidateResults = []) {
  return {
    resourceResults: [], resourceIds: [], groupIds: [], createdGroupIds: [], pageIds: [], groupPageIds: [],
    categoryIds: [], createdCreatorCategoryIds: [], resourceCount: 0, createdResourceCount: 0,
    reusedResourceCount: 0, groupCount: 0, categoryMemberCount: 0, categoryCreatedCount: 0,
    categoryLinkResult: { ok: true, addedCount: 0, skippedCount: 0 },
    createdGroupMemberCount: 0, createdGroupResourceCount: 0, createdGroupCompanionCount: 0,
    referencedExistingGroupMemberCount: 0, categoryChanged: false, tagChanged: false,
    skippedCandidateResults,
  }
}

function inspectFailureCode(code) {
  if (code === 'SOURCE_TOKEN_EXPIRED') return 'SOURCE_TOKEN_EXPIRED'
  if (code === 'SOURCE_TOKEN_REVOKED') return 'SOURCE_TOKEN_REVOKED'
  if (code === 'SOURCE_TOKEN_NOT_FOUND') return 'SOURCE_TOKEN_NOT_FOUND'
  if (code === 'OPERATION_MISMATCH') return 'DRAFT_SESSION_ATTEMPT_STALE'
  return 'DRAFT_SESSION_NOT_FOUND'
}

function storageBindingFromResult(result) {
  return result && result.success === true && result.data && result.data.binding && typeof result.data.binding === 'object'
    ? result.data.binding : null
}

async function createStorageBindings(paths, getStorageBindingService) {
  const bindings = new Map()
  if (process.platform !== 'win32' || paths.length === 0) return bindings
  const service = getStorageBindingService()
  if (typeof service.createStorageBindingsBatch === 'function') {
    try {
      const result = await service.createStorageBindingsBatch(paths)
      const entries = result && result.success && result.data && Array.isArray(result.data.results) ? result.data.results : []
      for (let i = 0; i < paths.length; i++) bindings.set(paths[i], storageBindingFromResult(entries[i]))
      return bindings
    } catch (_) { return bindings }
  }
  if (typeof service.createStorageBinding === 'function') {
    for (const sourcePath of paths) {
      try { bindings.set(sourcePath, storageBindingFromResult(await service.createStorageBinding(sourcePath))) }
      catch (_) { bindings.set(sourcePath, null) }
    }
  }
  return bindings
}

function projectManifestImport(manifest, input) {
  const selectedIds = new Set(input.selectedCandidateIds)
  const resolved = new Map()
  const sourceRootCache = new Map()
  for (const candidateId of selectedIds) {
    const checked = checkCandidate(manifest, candidateId, resolved, undefined, sourceRootCache)
    if (!checked.ok) return { ok: false, code: checked.code, failures: [{ candidateId, code: checked.code }] }
  }
  const allowed = new Set(input.allowedResourceTypes || [])
  for (const identity of allowed) {
    if (canonicalResourceIdentity(identity) !== identity) return { ok: false, code: 'INVALID_INPUT' }
  }
  const isAllowed = identity => allowed.size === 0 || allowed.has(identity)
  const skipped = []
  const addSkipped = (candidateIds, reason) => {
    if (candidateIds.length) skipped.push({ candidateIds: [...new Set(candidateIds)], reason })
  }
  const resources = []
  const groups = []
  const approvedAlbums = []
  const claimedIds = new Set()
  const seenPackageIds = new Set()
  const candidateToResource = new Map()
  const addResource = (candidateIds, identity, name, resourcePath, extras = {}) => {
    const resource = {
      resourceType: identity,
      name,
      resourcePath,
      storageBinding: null,
      tags: input.commonTags,
      candidateIds,
      ...extras,
    }
    const index = resources.push(resource) - 1
    for (const candidateId of candidateIds) candidateToResource.set(candidateId, index)
    return index
  }

  for (const plan of input.packages) {
    if (seenPackageIds.has(plan.packageId)) return { ok: false, code: 'INVALID_INPUT' }
    seenPackageIds.add(plan.packageId)
    const pkg = manifest.packageById.get(plan.packageId)
    if (!pkg || !pkg.members || !['still', 'gif', 'video'].every(kind => Array.isArray(pkg.members[kind])) ||
        (pkg.autoEligible !== true && pkg.sameKindEligible !== true)) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
    const allMemberIds = [...pkg.members.still, ...pkg.members.gif, ...pkg.members.video]
    if (new Set(allMemberIds).size !== allMemberIds.length) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
    const chosen = allMemberIds.filter(candidateId => selectedIds.has(candidateId))
    if (!chosen.length) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
    for (const candidateId of chosen) {
      if (claimedIds.has(candidateId)) return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED' }
      claimedIds.add(candidateId)
      const kind = pkg.members.still.includes(candidateId) ? 'still' : pkg.members.gif.includes(candidateId) ? 'gif' : 'video'
      const checked = checkCandidate(manifest, candidateId, resolved, 'file', sourceRootCache)
      const expectedIdentity = kind === 'video' ? 'video' : 'singleImage'
      if (!checked.ok) return { ok: false, code: checked.code, failures: [{ candidateId, code: checked.code }] }
      if (CLASS_IDENTITIES[checked.candidate.classifiedResourceType] !== expectedIdentity ||
          mixedPackageScanner.mediaKind(checked.candidate) !== kind) {
        return { ok: false, code: 'CANDIDATE_VALIDATION_FAILED', failures: [{ candidateId, code: 'CANDIDATE_VALIDATION_FAILED' }] }
      }
    }
    const stillIds = pkg.members.still.filter(id => selectedIds.has(id))
    const gifIds = pkg.members.gif.filter(id => selectedIds.has(id))
    const videoIds = pkg.members.video.filter(id => selectedIds.has(id))
    const fullAlbumStillSet = pkg.albumEligible === true && stillIds.length > 0 && stillIds.length === pkg.members.still.length
    const useAlbum = plan.staticMode === 'album' && fullAlbumStillSet && isAllowed('manga')
    const indices = []

    if (useAlbum) {
      const album = authorizePath(manifest, pkg.albumPath, 'folder', true, sourceRootCache)
      if (!album.ok) return { ok: false, code: album.code }
      const expectedStillPaths = new Set()
      for (const candidateId of stillIds) {
        const checked = checkCandidate(manifest, candidateId, resolved, 'file', sourceRootCache)
        if (!checked.ok) return { ok: false, code: checked.code, failures: [{ candidateId, code: checked.code }] }
        if (mixedPackageScanner.normalizePathForComparison(path.dirname(checked.path)) !==
            mixedPackageScanner.normalizePathForComparison(album.realPath)) return { ok: false, code: 'FILE_CHANGED' }
        expectedStillPaths.add(mixedPackageScanner.normalizePathForComparison(checked.path))
      }
      const actualStillPaths = []
      let hasDirectGif = false
      try {
        for (const entry of fs.readdirSync(album.realPath, { withFileTypes: true })) {
          const extension = path.extname(entry.name).toLowerCase()
          if (entry.isSymbolicLink() && (mixedPackageScanner.STILL_EXTENSIONS.has(extension) || extension === '.gif')) {
            return { ok: false, code: 'FILE_CHANGED' }
          }
          if (!entry.isFile()) continue
          if (extension === '.gif') hasDirectGif = true
          else if (mixedPackageScanner.STILL_EXTENSIONS.has(extension)) {
            actualStillPaths.push(mixedPackageScanner.normalizePathForComparison(path.join(album.realPath, entry.name)))
          }
        }
      } catch (_) { return { ok: false, code: 'FILE_CHANGED' } }
      if (hasDirectGif || actualStillPaths.length !== expectedStillPaths.size ||
          actualStillPaths.some(filePath => !expectedStillPaths.has(filePath))) return { ok: false, code: 'FILE_CHANGED' }
      approvedAlbums.push({ path: album.realPath, stillIds: stillIds.slice() })
      const firstStill = checkCandidate(manifest, stillIds[0], resolved, 'file', sourceRootCache)
      const index = addResource(stillIds, 'manga', plan.title, album.realPath, {
        author: plan.creatorName,
        pagesCount: stillIds.length,
        coverPath: firstStill.path,
      })
      indices.push(index)
    } else if (stillIds.length && isAllowed('singleImage')) {
      for (const candidateId of stillIds) {
        const source = resolved.get(candidateId)
        indices.push(addResource([candidateId], 'singleImage', path.basename(source.realPath), source.realPath, {
          author: plan.creatorName,
        }))
      }
    } else if (stillIds.length) addSkipped(stillIds, 'RESOURCE_TYPE_NOT_ALLOWED')

    if (gifIds.length && isAllowed('singleImage')) {
      for (const candidateId of gifIds) {
        const source = resolved.get(candidateId)
        indices.push(addResource([candidateId], 'singleImage', path.basename(source.realPath), source.realPath, {
          author: plan.creatorName,
        }))
      }
    } else if (gifIds.length) addSkipped(gifIds, 'RESOURCE_TYPE_NOT_ALLOWED')

    if (videoIds.length && isAllowed('video')) {
      for (const candidateId of videoIds) {
        const source = resolved.get(candidateId)
        indices.push(addResource([candidateId], 'video', path.basename(source.realPath), source.realPath, {
          series: plan.title,
        }))
      }
    } else if (videoIds.length) addSkipped(videoIds, 'RESOURCE_TYPE_NOT_ALLOWED')

    if (indices.length) {
      let mainIndex = null
      if (indices.length >= 2) {
        for (const identity of ['manga', 'singleImage', 'video']) {
          mainIndex = indices.find(index => resources[index].resourceType === identity)
          if (mainIndex !== undefined) break
          mainIndex = null
        }
      } else if (resources[indices[0]].resourceType === 'manga' && resources[indices[0]].pagesCount >= 2) {
        // A selected static directory is one Manga resource, but still has a
        // valid main identity for its media-group owner page.
        mainIndex = indices[0]
      } else if (pkg.sameKindEligible === true && indices.length === 1 &&
          ['singleImage', 'video'].includes(resources[indices[0]].resourceType)) {
        // A one-file work unit is an explicit same-kind package. Keep the
        // singleton group opt-in tied to scanner eligibility so an automatic
        // mixed package reduced to one selected member is not promoted.
        mainIndex = indices[0]
      }
      const mainResource = mainIndex === null ? null : resources[mainIndex]
      const mainIsStatic = mainResource && (mainResource.resourceType === 'manga' ||
        (mainResource.resourceType === 'singleImage' &&
          (path.win32.extname(mainResource.resourcePath).toLowerCase() || path.extname(mainResource.resourcePath).toLowerCase()) !== '.gif'))
      const coverIndex = mainIndex === null || mainIsStatic
        ? null
        : indices.find(index => index !== mainIndex && resources[index].resourceType === 'singleImage' &&
            (path.win32.extname(resources[index].resourcePath).toLowerCase() || path.extname(resources[index].resourcePath).toLowerCase()) !== '.gif') ?? null
      const group = {
        title: plan.title,
        creatorName: plan.creatorName,
      // New renderers send an explicit, editable display name. Older renderers
      // omit it; leave the repository to derive one from their final title and
      // creator edits instead of reusing a stale scanner suggestion.
      ...(plan.displayName === undefined ? {} : { displayName: plan.displayName }),
        resourceIndices: indices,
        mainIndex,
        coverIndex,
        ...(plan.creatorCategoryName ? { creatorCategoryName: plan.creatorCategoryName } : {}),
      }
      if (mainIndex !== null && resources[mainIndex].resourceType === 'manga' && resources[mainIndex].coverPath) {
        group.coverPath = resources[mainIndex].coverPath
      }
      groups.push(group)
    }
  }

  for (const candidateId of input.selectedCandidateIds) {
    if (claimedIds.has(candidateId)) continue
    const checked = checkCandidate(manifest, candidateId, resolved, undefined, sourceRootCache)
    if (!checked.ok) return { ok: false, code: checked.code, failures: [{ candidateId, code: checked.code }] }
    const candidate = checked.candidate
    const identity = CLASS_IDENTITIES[candidate.classifiedResourceType]
    if (!identity || (candidate.kind === 'folder' && !['manga', 'videoFolder', 'audioFolder'].includes(identity)) ||
        (candidate.kind === 'file' && ['videoFolder', 'audioFolder'].includes(identity))) {
      addSkipped([candidateId], 'UNSUPPORTED_CANDIDATE_TYPE')
      continue
    }
    if (!isAllowed(identity)) {
      addSkipped([candidateId], 'RESOURCE_TYPE_NOT_ALLOWED')
      continue
    }
    const extras = {}
    if (identity === 'manga') {
      let pagesCount = 0
      if (candidate.kind === 'folder') {
        const seenPages = new Set()
        for (const record of manifest.candidates || []) {
          const child = record && record.candidate
          if (!child || child.kind !== 'file' || canonicalResourceIdentity(child.classifiedResourceType) !== 'singleImage' ||
              path.dirname(child.absolutePath || '') !== checked.path) continue
          if (!mixedPackageScanner.STILL_EXTENSIONS.has(path.extname(child.absolutePath).toLowerCase())) continue
          const pagePath = mixedPackageScanner.normalizePathForComparison(child.absolutePath)
          if (!seenPages.has(pagePath)) { seenPages.add(pagePath); pagesCount++ }
        }
      }
      extras.pagesCount = pagesCount
    }
    addResource([candidateId], identity, candidate.name, checked.path, extras)
  }

  if (!resources.length) return { ok: true, data: commonResultData(skipped) }
  const distinctPaths = [...new Set(resources.map(resource => resource.resourcePath))]
  return {
    ok: true,
    transactionInput: {
      resources,
      groups,
      categoryIds: input.categoryIds,
      allowedResourceTypes: input.allowedResourceTypes || [],
    },
    skipped,
    resolved,
    distinctPaths,
    approvedAlbums,
  }
}

function revalidateProjection(manifest, projection) {
  const sourceRootCache = new Map()
  for (const [candidateId, prior] of projection.resolved) {
    const checked = checkCandidate(manifest, candidateId, new Map(), undefined, sourceRootCache)
    if (!checked.ok || checked.path !== prior.realPath ||
        !isDeepStrictEqual(mixedPackageScanner.sourceIdentity(checked.stats), mixedPackageScanner.sourceIdentity(prior.stats))) {
      return checked.ok ? 'FILE_CHANGED' : checked.code
    }
  }
  const resolvedPathSet = new Set([...projection.resolved.values()].map(item => item.realPath))
  for (const resourcePath of projection.distinctPaths) {
    if (resolvedPathSet.has(resourcePath)) continue
    const check = authorizePath(manifest, resourcePath, 'folder', true, sourceRootCache)
    if (!check.ok) return check.code
  }
  for (const album of projection.approvedAlbums || []) {
    const directory = authorizePath(manifest, album.path, 'folder', true, sourceRootCache)
    if (!directory.ok) return directory.code
    const expectedStillPaths = new Set()
    for (const candidateId of album.stillIds) {
      const checked = checkCandidate(manifest, candidateId, new Map(), 'file', sourceRootCache)
      if (!checked.ok) return checked.code
      if (mixedPackageScanner.normalizePathForComparison(path.dirname(checked.path)) !==
          mixedPackageScanner.normalizePathForComparison(directory.realPath)) return 'FILE_CHANGED'
      expectedStillPaths.add(mixedPackageScanner.normalizePathForComparison(checked.path))
    }
    const actualStillPaths = []
    let hasDirectGif = false
    try {
      for (const entry of fs.readdirSync(directory.realPath, { withFileTypes: true })) {
        const extension = path.extname(entry.name).toLowerCase()
        if (entry.isSymbolicLink() && (mixedPackageScanner.STILL_EXTENSIONS.has(extension) || extension === '.gif')) return 'FILE_CHANGED'
        if (!entry.isFile()) continue
        if (extension === '.gif') hasDirectGif = true
        else if (mixedPackageScanner.STILL_EXTENSIONS.has(extension)) {
          actualStillPaths.push(mixedPackageScanner.normalizePathForComparison(path.join(directory.realPath, entry.name)))
        }
      }
    } catch (_) { return 'FILE_CHANGED' }
    if (hasDirectGif || actualStillPaths.length !== expectedStillPaths.size ||
        actualStillPaths.some(filePath => !expectedStillPaths.has(filePath))) return 'FILE_CHANGED'
  }
  return null
}

function publicWriteError(error, fail, mapPublicError) {
  return ['SOURCE_PROTECTED', 'SOURCE_REVIEW_REQUIRED', 'SOURCE_DIRECTORY_LIMIT', 'SOURCE_TOKEN_REVOKED'].includes(error?.bizCode)
    ? fail(error.bizCode)
    : mapPublicError(error)
}

function registerSmartPackageCommitHandler(ipcMain, dependencies) {
  const { validateSenderFrame, openDb, getStorageBindingService, fail, mapPublicError, publishSmartImportCommitted } = dependencies
  secureHandle(ipcMain, 'media-group-commit-smart-packages', async (event, input) => {
    if (!validateSenderFrame(event)) return fail('UNAUTHORIZED')
    if (!validateInput(input)) return fail('INVALID_INPUT')
    let mixedScanner
    try { mixedScanner = require('../services/mixed-package-scanner') } catch (_) { return fail('DATABASE_ERROR') }
    const senderId = event.sender.id
    const inspected = mixedScanner.inspectMixedPackageManifest(
      input.manifestToken, senderId, input.sourceToken, input.operationId,
    )
    if (!inspected.ok) return fail(inspectFailureCode(inspected.code))

    const projected = projectManifestImport(inspected.manifest, input)
    if (!projected.ok) return { ...fail(projected.code), ...(projected.failures ? { failures: projected.failures } : {}) }
    if (!projected.transactionInput) {
      try { mixedScanner.consumeMixedPackageManifest(input.manifestToken, senderId, input.sourceToken, input.operationId) } catch (_) {}
      return { ok: true, data: projected.data }
    }

    const bindings = await createStorageBindings(projected.distinctPaths, getStorageBindingService)
    for (const resource of projected.transactionInput.resources) {
      resource.storageBinding = bindings.get(resource.resourcePath) || null
    }

    const validateLatestProjection = () => {
      const current = mixedScanner.inspectMixedPackageManifest(
        input.manifestToken, senderId, input.sourceToken, input.operationId,
      )
      if (!current.ok || current.manifest !== inspected.manifest) return inspectFailureCode(current.code)
      return revalidateProjection(inspected.manifest, projected)
    }
    const initialPathFailure = validateLatestProjection()
    if (initialPathFailure) return fail(initialPathFailure)

    let db
    let directoryProofs
    try {
      db = openDb()
      if (!matchesLibraryDatabase(inspected.manifest.librarySession, db.name)) {
        throw Object.assign(new Error('SOURCE_TOKEN_REVOKED'), { bizCode: 'SOURCE_TOKEN_REVOKED' })
      }
      const confirmed = new Set(input.confirmedGeneralCandidateIds || [])
      directoryProofs = await prepareLibraryDirectoryProofs(db, projected.transactionInput.resources.map(candidate => ({
        candidate, confirmedGeneral: candidate.candidateIds.length > 0 && candidate.candidateIds.every(id => confirmed.has(id)),
      })))
    } catch (error) {
      try { if (db?.open) db.close() } catch (_) {}
      return publicWriteError(error, fail, mapPublicError)
    }

    // Recheck sender/source/op and scanner-authorized file identity after async
    // binding discovery, immediately before entering the synchronous T1 write.
    const pathFailure = validateLatestProjection()
    if (pathFailure) {
      try { if (db?.open) db.close() } catch (_) {}
      return fail(pathFailure)
    }

    let committed = false
    let data = null
    let writeFailure = null
    try {
      const apply = db.transaction(() => {
        if (!matchesLibraryDatabase(inspected.manifest.librarySession, db.name)) {
          throw Object.assign(new Error('SOURCE_TOKEN_REVOKED'), { bizCode: 'SOURCE_TOKEN_REVOKED' })
        }
        return dependencies.repo.applySmartPackageImportTx(db, projected.transactionInput, {
          confirmedGeneralCandidateIds: input.confirmedGeneralCandidateIds || [],
          directoryProofs,
        })
      })
      data = apply.immediate()
      committed = true
    } catch (error) {
      writeFailure = error
    } finally {
      try { if (db && db.open) db.close() } catch (error) { if (!committed) writeFailure = writeFailure || error }
    }
    if (!committed) return publicWriteError(writeFailure, fail, mapPublicError)

    // These are in-memory operations and intentionally follow a successful T1
    // commit. Failure to refresh a view must never turn a committed import into
    // an error that invites the user to retry and duplicate it.
    try { mixedScanner.consumeMixedPackageManifest(input.manifestToken, senderId, input.sourceToken, input.operationId) } catch (_) {}
    if (projected.skipped.length) {
      data.skippedCandidateResults = [...(Array.isArray(data.skippedCandidateResults) ? data.skippedCandidateResults : []), ...projected.skipped]
    }
    try { publishSmartImportCommitted(data, null) } catch (_) {}
    return { ok: true, data }
  })
}

module.exports = { registerSmartPackageCommitHandler, validateInput, projectManifestImport }
