/**
 * Smart-import work-package discovery and sender-bound scan manifests.
 *
 * Discovery consumes only candidate objects produced by import-scanner after
 * main-process path validation. Commit callers resolve opaque IDs back through
 * this module; renderer supplied paths never become import authority.
 */

'use strict'

const crypto = require('crypto')
const fs = require('node:fs')
const path = require('path')
const sourceTokens = require('./import-source-token')
const { CLASS_IMPORT_POLICY } = require('./import-policy')

const STILL_EXTENSIONS = new Set(CLASS_IMPORT_POLICY.SingleImage.extensions.filter(extension => extension !== '.gif'))
const VIDEO_EXTENSIONS = new Set(CLASS_IMPORT_POLICY.Video.extensions)
const SMART_AUTO_POLICY_ID = 'smart-auto-package'
const MANIFEST_TTL_MS = sourceTokens.SOURCE_TOKEN_TTL_MS
const CATEGORY_DIRS = new Map([
  ['图', 'still'], ['图片', 'still'], ['静态图', 'still'], ['静态图片', 'still'],
  ['image', 'still'], ['images', 'still'], ['picture', 'still'], ['pictures', 'still'],
  ['photo', 'still'], ['photos', 'still'], ['still', 'still'], ['stills', 'still'],
  ['视频', 'video'], ['video', 'video'], ['videos', 'video'], ['clips', 'video'],
  ['gif', 'gif'], ['gifs', 'gif'], ['动图', 'gif'], ['动态图片', 'gif'], ['动画', 'gif'],
])

let manifests = new Map()

function normalizePathForComparison(value) {
  if (typeof value !== 'string' || !value) return ''
  const resolved = path.resolve(value).replace(/[\\/]+/g, '/')
  return process.platform === 'win32' ? resolved.toLocaleLowerCase('en-US') : resolved
}

function normalizedSegments(value) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value)) return []
  const segments = value.replace(/\\/g, '/').split('/').filter(Boolean)
  if (segments.some(segment => segment === '.' || segment === '..')) return []
  return segments
}

function extensionOf(candidate) {
  const raw = typeof candidate.extension === 'string' && candidate.extension
    ? candidate.extension
    : path.extname(candidate.name || candidate.absolutePath || '')
  return String(raw || '').toLowerCase()
}

function mediaKind(candidate) {
  if (!candidate || candidate.kind !== 'file') return null
  const extension = extensionOf(candidate)
  if (extension === '.gif') return 'gif'
  if (STILL_EXTENSIONS.has(extension)) return 'still'
  if (VIDEO_EXTENSIONS.has(extension)) return 'video'
  return null
}

function normalizeDirectoryName(value) {
  return String(value || '')
    .toLocaleLowerCase('en-US')
    .replace(/^\s*\d+[\s._-]*/u, '')
    .replace(/[\s._\-—–()[\]{}（）【】「」『』]+/gu, '')
}

function categoryMarkerIndex(segments) {
  // The first media-category directory owns all nested layout branches. This
  // keeps e.g. work/图/GIF/... in the same work unit as work/图/*.png instead
  // of accidentally promoting an inner label to a second package.
  for (let index = 0; index < segments.length - 1; index += 1) {
    const kind = CATEGORY_DIRS.get(normalizeDirectoryName(segments[index]))
    if (kind) return { index, kind }
  }
  return null
}

function relativeSegments(rootPath, absolutePath) {
  if (typeof rootPath !== 'string' || !rootPath) return null
  const relative = path.relative(path.resolve(rootPath), path.resolve(absolutePath))
  if (!relative || relative === '.') return []
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) return null
  const segments = relative.replace(/\\/g, '/').split('/').filter(Boolean)
  if (segments.some(segment => segment === '.' || segment === '..')) return null
  return segments
}

function selectedRootFor(candidatePath, completeDirectoryRoots, fallbackRoot) {
  let best = ''
  for (const root of Array.isArray(completeDirectoryRoots) ? completeDirectoryRoots : []) {
    if (isPathWithin(root, candidatePath) && normalizePathForComparison(root).length > normalizePathForComparison(best).length) best = root
  }
  return best || fallbackRoot || ''
}

function packageKeyFor(candidate, rootPath, completeDirectoryRoots) {
  const absolutePath = path.resolve(candidate.absolutePath)
  const scanRoot = selectedRootFor(absolutePath, completeDirectoryRoots, rootPath)
  const segments = relativeSegments(scanRoot, absolutePath)
  if (!segments || segments.length === 0) return path.dirname(absolutePath)
  const directorySegments = segments.slice(0, -1)
  for (let index = 0; index < directorySegments.length; index += 1) {
    const kind = CATEGORY_DIRS.get(normalizeDirectoryName(directorySegments[index]))
    if (kind) return path.resolve(scanRoot, ...directorySegments.slice(0, index))
  }
  // Unlabelled media files share a work unit only when they live in the same
  // actual directory. Relative-path fallbacks can never merge distant drops.
  return path.dirname(absolutePath)
}

function stripDecoration(value) {
  let result = String(value || '').trim()
  result = result.replace(/^\s*\d+[\s._-]+/u, '')
  result = result.replace(/\s*\[[^\]]*(?:1080p|720p|4k|web|rip|scan|digital|完结|全本)[^\]]*\]\s*$/iu, '')
  result = result.replace(/\s*[（(](?:第?\d+[集话巻册]?|vol\.?\s*\d+)[）)]\s*$/iu, '')
  return result.trim()
}

function cleanCreator(value) {
  const clean = stripDecoration(value)
    .replace(/^[\[【（(「『]\s*/u, '')
    .replace(/[\]】）)」』]\s*$/u, '')
    .replace(/^[-—–:：\s]+|[-—–:：\s]+$/gu, '')
  return clean.trim()
}

function foldedPackageName(value) {
  return String(value || '').normalize('NFC').toLocaleLowerCase('en-US').replace(/\s+/gu, '')
}

function suggestedPackageDisplayName(creator, title) {
  const cleanCreatorName = String(creator || '').trim()
  const cleanTitle = String(title || '').trim()
  const creatorAppearsInTitle = cleanCreatorName && cleanTitle &&
    foldedPackageName(cleanTitle).includes(foldedPackageName(cleanCreatorName))
  const suggested = cleanCreatorName && cleanTitle && !creatorAppearsInTitle
    ? `${cleanCreatorName} · ${cleanTitle}`
    : cleanTitle
  return Array.from(suggested).slice(0, 240).join('')
}

function parseWorkName(workName, parentSegments, rootPath) {
  const raw = stripDecoration(workName)
  const bracketPattern = /^\s*[\[【（(「『]\s*([^\]】）)」』]+?)\s*[\]】）)」』]\s*[-—–_：:]?\s*(.*?)\s*$/u
  const bracketed = raw.match(bracketPattern)
  if (bracketed) {
    const creator = cleanCreator(bracketed[1])
    const title = stripDecoration(bracketed[2])
    if (creator && title) return { title, creator }
  }

  const dashed = raw.match(/^\s*(.{1,80}?)\s+[-—–]\s+(.{1,160}?)\s*$/u)
  if (dashed) {
    const creator = cleanCreator(dashed[1])
    const title = stripDecoration(dashed[2])
    if (creator && title) return { title, creator }
  }

  const title = raw || path.basename(rootPath || '') || 'Untitled'
  const creator = cleanCreator(parentSegments[parentSegments.length - 1] || path.basename(rootPath || ''))
  return { title, creator }
}

function safeCountByKind(members) {
  const counts = { still: 0, gif: 0, video: 0 }
  for (const member of members) counts[member.kind] += 1
  return counts
}

function getPackageNameAndParent(packagePath, rootPath, completeDirectoryRoots) {
  const selectedRoot = selectedRootFor(packagePath, completeDirectoryRoots, rootPath)
  const relative = relativeSegments(selectedRoot, packagePath)
  const segments = relative || []
  const workName = path.basename(packagePath) || path.basename(rootPath || '')
  let parentName = segments.length > 1 ? segments[segments.length - 2] : ''
  // A selected creator directory is the root of the relative inventory, so
  // its name remains a useful author fallback for each direct work child.
  if (!parentName && normalizePathForComparison(packagePath) !== normalizePathForComparison(selectedRoot)) {
    parentName = path.basename(selectedRoot || '')
  }
  if (!parentName && normalizePathForComparison(packagePath) === normalizePathForComparison(selectedRoot)) {
    parentName = path.basename(selectedRoot || '')
  }
  return { workName, parentSegments: parentName ? [parentName] : [], segments }
}

function isPathWithin(parentPath, candidatePath) {
  const parent = normalizePathForComparison(parentPath)
  const candidate = normalizePathForComparison(candidatePath)
  if (!parent || !candidate) return false
  return candidate === parent || candidate.startsWith(parent.endsWith('/') ? parent : `${parent}/`)
}

function buildPackageDrafts({ rootPath, candidates, completeDirectoryRoots = [] }) {
  if (!Array.isArray(candidates)) return []
  const byPath = new Map()
  for (const candidate of candidates) {
    const absolutePath = typeof candidate?.absolutePath === 'string' ? candidate.absolutePath : ''
    if (!absolutePath || candidate.kind !== 'file') continue
    const candidateKey = normalizePathForComparison(absolutePath)
    const kind = mediaKind(candidate)
    if (!candidateKey || !kind || byPath.has(candidateKey)) continue
    const relativePath = typeof candidate.relativePath === 'string' ? candidate.relativePath : path.basename(absolutePath)
    if (!normalizedSegments(relativePath).length && relativePath !== path.basename(absolutePath)) continue
    byPath.set(candidateKey, { candidate, candidateKey, kind, relativePath })
  }

  const groups = new Map()
  const directMediaByDirectory = new Map()
  for (const member of byPath.values()) {
    const key = packageKeyFor(member.candidate, rootPath, completeDirectoryRoots)
    const normalizedKey = normalizePathForComparison(key)
    if (!groups.has(normalizedKey)) groups.set(normalizedKey, { keyPath: key, members: [] })
    groups.get(normalizedKey).members.push(member)

    const directoryKey = normalizePathForComparison(path.dirname(member.candidate.absolutePath))
    if (!directMediaByDirectory.has(directoryKey)) directMediaByDirectory.set(directoryKey, [])
    directMediaByDirectory.get(directoryKey).push(member)
  }

  const drafts = []
  for (const group of groups.values()) {
    const key = group.keyPath
    const members = group.members
    members.sort((a, b) => String(a.relativePath).localeCompare(String(b.relativePath), undefined, { numeric: true, sensitivity: 'base' }))
    const counts = safeCountByKind(members)
    const mediaKinds = ['still', 'gif', 'video'].filter(kind => counts[kind] > 0)
    const autoEligible = mediaKinds.length >= 2
    const sameKindEligible = mediaKinds.length === 1 && members.length >= 1
    if (!autoEligible && !sameKindEligible) continue

    const name = getPackageNameAndParent(key, rootPath, completeDirectoryRoots)
    const parsed = parseWorkName(name.workName, name.parentSegments, rootPath)
    const stillMembers = members.filter(member => member.kind === 'still')
    let albumPath = ''
    let albumEligible = false
    if (stillMembers.length >= 2) {
      const parentKeys = new Set(stillMembers.map(member => normalizePathForComparison(path.dirname(member.candidate.absolutePath))))
      if (parentKeys.size === 1) {
        const candidateAlbumPath = path.dirname(stillMembers[0].candidate.absolutePath)
        const isFullyScanned = Array.isArray(completeDirectoryRoots) && completeDirectoryRoots.some(root =>
          isPathWithin(root, candidateAlbumPath),
        )
        const albumContents = directMediaByDirectory.get(normalizePathForComparison(candidateAlbumPath)) || []
        const albumStillPaths = new Set(albumContents.filter(member => member.kind === 'still').map(member => member.candidateKey))
        const selectedStillPaths = new Set(stillMembers.map(member => member.candidateKey))
        // The Manga viewer enumerates direct supported images only: direct GIFs
        // would leak into the album, while a direct video remains an individual
        // Video resource and does not change the selected still set.
        const hasDirectGif = albumContents.some(member => member.kind === 'gif')
        albumEligible = isFullyScanned && !hasDirectGif && albumStillPaths.size === selectedStillPaths.size &&
          [...selectedStillPaths].every(candidateKey => albumStillPaths.has(candidateKey))
        if (albumEligible) albumPath = candidateAlbumPath
      }
    }

    drafts.push({
      key,
      relativePath: relativeSegments(selectedRootFor(key, completeDirectoryRoots, rootPath), key)?.join('/') || path.basename(key),
      title: parsed.title,
      creator: parsed.creator,
      displayName: suggestedPackageDisplayName(parsed.creator, parsed.title),
      mediaKinds,
      counts,
      autoEligible,
      sameKindEligible,
      albumEligible,
      albumPath,
      members,
      ...(members.some(member => member.candidate.contentRating !== undefined)
        ? { contentRating: members.every(member => member.candidate.contentRating === 'general') ? 'general' : 'unknown' }
        : {}),
    })
  }
  drafts.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: 'base' }))
  return drafts
}

function expireManifests(now = Date.now()) {
  for (const [token, manifest] of manifests) {
    if (manifest.expiresAt <= now || manifest.consumed || manifest.revoked) manifests.delete(token)
  }
}

function sourceIdentity(stat) {
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, birthtimeMs: stat.birthtimeMs }
}

function captureSourceIdentity(sourcePath) {
  try {
    const stat = fs.lstatSync(sourcePath)
    if (stat.isSymbolicLink()) return null
    return sourceIdentity(stat)
  } catch (_) {
    return null
  }
}

function createMixedPackageManifest({ ownerId, sourceToken, operationId, rootPath, candidates, completeDirectoryRoots = [], authorizedSources = [], drafts: suppliedDrafts }) {
  if (!Number.isInteger(ownerId) || ownerId <= 0 || typeof sourceToken !== 'string' || !sourceToken ||
      !Number.isSafeInteger(operationId) || operationId <= 0) return null
  const sourceAuth = sourceTokens.assertSourceAlive(sourceToken, ownerId)
  if (!sourceAuth.ok) return null
  expireManifests()

  const uniqueCandidates = []
  const candidateByPath = new Map()
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate || typeof candidate.absolutePath !== 'string' || !candidate.absolutePath) continue
    const key = normalizePathForComparison(candidate.absolutePath)
    if (!key || candidateByPath.has(key)) continue
    const candidateId = crypto.randomUUID()
    const record = {
      candidateId, candidate: { ...candidate }, normalizedPath: key,
      sourceIdentity: captureSourceIdentity(candidate.absolutePath),
    }
    candidateByPath.set(key, record)
    uniqueCandidates.push(record)
  }

  const drafts = Array.isArray(suppliedDrafts) ? suppliedDrafts : buildPackageDrafts({
    rootPath,
    candidates: uniqueCandidates.map(item => item.candidate),
    completeDirectoryRoots,
  })
  if (drafts.length === 0) return null

  const packageRecords = []
  const publicPackages = []
  for (const draft of drafts) {
    const packageId = crypto.randomUUID()
    const memberIds = { still: [], gif: [], video: [] }
    const members = []
    for (const member of draft.members) {
      const record = candidateByPath.get(member.candidateKey)
      if (!record) continue
      memberIds[member.kind].push(record.candidateId)
      members.push({
        candidateId: record.candidateId,
        relativePath: record.candidate.relativePath,
        name: record.candidate.name,
        extension: extensionOf(record.candidate),
        kind: member.kind,
        ...(record.candidate.contentRating ? { contentRating: record.candidate.contentRating } : {}),
      })
    }
    const albumCandidateId = draft.albumEligible ? crypto.randomUUID() : undefined
    const packageRecord = {
      packageId,
      relativePath: draft.relativePath,
      title: draft.title,
      creatorName: draft.creator,
      suggestedDisplayName: draft.displayName,
      mediaKinds: draft.mediaKinds.slice(),
      counts: { ...draft.counts },
      members: memberIds,
      albumEligible: draft.albumEligible,
      albumPath: draft.albumPath,
      albumCandidateId,
      autoEligible: draft.autoEligible,
      sameKindEligible: draft.sameKindEligible,
      ...(draft.contentRating ? { contentRating: draft.contentRating } : {}),
    }
    packageRecords.push(packageRecord)
    publicPackages.push({
      packageId,
      relativePath: draft.relativePath,
      suggestedTitle: draft.title,
      suggestedCreator: draft.creator,
      suggestedDisplayName: draft.displayName,
      mediaKinds: draft.mediaKinds.slice(),
      counts: { ...draft.counts },
      members: memberIds,
      memberDetails: members,
      albumCandidateId,
      albumEligible: draft.albumEligible,
      autoEligible: draft.autoEligible,
      sameKindEligible: draft.sameKindEligible,
      ...(draft.contentRating ? { contentRating: draft.contentRating } : {}),
      defaultStaticMode: draft.albumEligible && draft.counts.still >= 2 ? 'album' : 'singles',
    })
  }

  const librarySession = sourceAuth.source.librarySession
  if (!sourceTokens.isLibrarySessionCurrent(librarySession)) return null
  const manifestToken = crypto.randomUUID()
  const record = {
    manifestToken,
    librarySession,
    ownerId,
    sourceToken,
    operationId,
    rootPath,
    authorizedSources: Array.isArray(authorizedSources)
      ? authorizedSources.filter(source => source && (source.kind === 'file' || source.kind === 'folder') && typeof source.absolutePath === 'string').map(source => ({ ...source }))
      : [],
    completeDirectoryRoots: Array.isArray(completeDirectoryRoots) ? completeDirectoryRoots.slice() : [],
    createdAt: Date.now(),
    expiresAt: Date.now() + MANIFEST_TTL_MS,
    consumed: false,
    revoked: false,
    candidates: uniqueCandidates,
    candidateById: new Map(uniqueCandidates.map(candidate => [candidate.candidateId, candidate])),
    candidateIdByPath: new Map(uniqueCandidates.map(candidate => [candidate.normalizedPath, candidate.candidateId])),
    packages: packageRecords,
    packageById: new Map(packageRecords.map(work => [work.packageId, work])),
  }
  manifests.set(manifestToken, record)

  return {
    manifestToken,
    sourceToken,
    operationId,
    packages: publicPackages,
    candidates: uniqueCandidates.map(({ candidateId, candidate }) => ({ candidateId, candidate })),
  }
}

function inspectMixedPackageManifest(manifestToken, ownerId, sourceToken, operationId) {
  if (typeof manifestToken !== 'string' || !manifestToken || !Number.isInteger(ownerId) ||
      !Number.isSafeInteger(operationId) || operationId <= 0) {
    return { ok: false, code: 'MANIFEST_NOT_FOUND' }
  }
  expireManifests()
  const manifest = manifests.get(manifestToken)
  if (!manifest || manifest.ownerId !== ownerId || manifest.revoked || manifest.consumed) {
    return { ok: false, code: 'MANIFEST_NOT_FOUND' }
  }
  if (typeof sourceToken !== 'string' || sourceToken !== manifest.sourceToken) {
    return { ok: false, code: 'SOURCE_TOKEN_MISMATCH' }
  }
  if (operationId !== manifest.operationId) return { ok: false, code: 'OPERATION_MISMATCH' }
  const sourceAuth = sourceTokens.assertSourceAlive(sourceToken, ownerId)
  if (!sourceAuth.ok) return { ok: false, code: sourceAuth.code }
  if (!sourceTokens.isLibrarySessionCurrent(manifest.librarySession)) return { ok: false, code: 'SOURCE_TOKEN_REVOKED' }
  return { ok: true, manifest }
}

function consumeMixedPackageManifest(manifestToken, ownerId, sourceToken, operationId) {
  const result = inspectMixedPackageManifest(manifestToken, ownerId, sourceToken, operationId)
  if (!result.ok) return result
  result.manifest.consumed = true
  manifests.delete(manifestToken)
  return { ok: true }
}

function revokeMixedPackageManifest(manifestToken, ownerId) {
  const manifest = manifests.get(manifestToken)
  if (!manifest || manifest.ownerId !== ownerId) return { ok: false, code: 'MANIFEST_NOT_FOUND' }
  manifests.delete(manifestToken)
  return { ok: true }
}

function revokeBySource(sourceToken) {
  if (typeof sourceToken !== 'string' || !sourceToken) return 0
  let removed = 0
  for (const [token, manifest] of manifests) {
    if (manifest.sourceToken === sourceToken) {
      manifests.delete(token)
      removed += 1
    }
  }
  return removed
}

function deleteBySender(ownerId) {
  let removed = 0
  for (const [token, manifest] of manifests) {
    if (manifest.ownerId === ownerId) {
      manifests.delete(token)
      removed += 1
    }
  }
  return removed
}

function __reset() { manifests = new Map() }
function __size() { expireManifests(); return manifests.size }

module.exports = {
  sourceIdentity,
  MANIFEST_TTL_MS,
  SMART_AUTO_POLICY_ID,
  STILL_EXTENSIONS,
  VIDEO_EXTENSIONS,
  normalizePathForComparison,
  mediaKind,
  buildPackageDrafts,
  createMixedPackageManifest,
  inspectMixedPackageManifest,
  consumeMixedPackageManifest,
  revokeMixedPackageManifest,
  revokeBySource,
  deleteBySender,
  __reset,
  __size,
}
