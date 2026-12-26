const https = require('node:https')
const { isIPv4 } = require('node:net')
const { networkInterfaces } = require('node:os')
const { createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto')
const { createLanTlsIdentity, createLanPairingAddress } = require('./lan-tls-identity')
const { LAN_RESOURCE_TYPES, PAGE_SIZE } = require('./lan-library')
const { MAX_THUMBNAIL_BYTES } = require('./lan-cover')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { SIMILAR_LIMIT } = require('./lan-similar')
const { HOME_RECOMMENDATION_LIMIT } = require('./lan-discovery')
const { validateCategoryId } = require('../database/category-ids')
const { canonicalResourceIdentity } = require('../database/resource-identity')

const CODE_TTL = 5 * 60 * 1000
const SESSION_TTL = 12 * 60 * 60 * 1000
const MAX_ATTEMPTS = 8
const MAX_SESSIONS = 8
const MAX_BODY_BYTES = 1024
const MAX_SESSION_REFERENCES = 192
const MAX_SESSION_COLLECTION_REFERENCES = 192
const MAX_RETAINED_RESOURCE_REFERENCES = 6
const MAX_RECENT_CANDIDATES = 32
const MAX_SESSION_RESOURCE_COVER_LINKS = MAX_SESSION_REFERENCES + MAX_RECENT_CANDIDATES + MAX_RETAINED_RESOURCE_REFERENCES
const RECENT_HANDLES_CAPABILITY = 'recent-handles-v1'
const READER_CAPABILITY = 'visual-reader-v1'
const PLAYBACK_SYNC_CAPABILITY = 'playback-sync-v1'
const MAX_MEDIA_STREAMS_PER_DEVICE = 4
const PAIRED_HANDLE = /^[A-Za-z0-9_-]{22}$/
const COLLECTION_ROLES = new Set([
  'main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment',
])

function ipNumber(address) {
  return address.split('.').reduce((total, part) => (total << 8) | Number(part), 0)
}

function isPrivateIPv4(address) {
  if (typeof address !== 'string' || !isIPv4(address)) return false
  const [first, second] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
}

function privateInterfaces(getInterfaces) {
  const known = new Map()
  for (const [name, addresses] of Object.entries(getInterfaces())) {
    for (const entry of addresses ?? []) {
      if (entry.internal || !isPrivateIPv4(entry.address) || !isIPv4(entry.netmask)) continue
      const mask = ipNumber(entry.netmask)
      if (!mask || known.has(entry.address)) continue
      known.set(entry.address, { address: entry.address, name, mask, subnet: ipNumber(entry.address) & mask })
    }
  }
  return [...known.values()]
}

function isLocalPeer(address, adapter) {
  return isPrivateIPv4(address) && (ipNumber(address) & adapter.mask) === adapter.subnet
}

function sendBody(response, status, body, contentType) {
  if (response.destroyed) return
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Connection: 'close',
  })
  response.end(body)
}

function send(response, status, data) {
  return sendBody(response, status, JSON.stringify(data), 'application/json; charset=utf-8')
}

function tokenFromRequest(request) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
}

function hasExactJsonKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const ownKeys = Reflect.ownKeys(value)
  return ownKeys.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function playbackErrorStatus(code) {
  if (code === 'INVALID_INPUT') return 400
  if (code === 'NOT_FOUND' || code === 'RESOURCE_INVALID') return 404
  if (code === 'PROFILE_CHANGED' || code === 'STALE_LEASE' || code === 'STALE_SEQUENCE' ||
      code === 'SEQUENCE_CONFLICT' || code === 'STALE_UPDATE') return 409
  return 503
}

function sameReference(previous, reference) {
  return previous.id === reference.id && previous.type === reference.type &&
    previous.databasePath === reference.databasePath
}

function stableReferenceId(session, kind, reference) {
  if (!session?.referenceSalt || typeof reference?.id !== 'string' || !reference.id ||
      typeof reference?.databasePath !== 'string' || !reference.databasePath) return null
  let tuple
  if (kind === 'collection') {
    if (!['folder', 'group'].includes(reference.kind) ||
        typeof reference.pageId !== 'string' || !validateCategoryId(reference.pageId)) return null
    tuple = JSON.stringify([kind, reference.databasePath, reference.pageId, reference.kind, reference.id])
  } else if (kind === 'cover' && reference.kind === 'group-cover-override') {
    if (!validateCategoryId(reference.pageId) || !Number.isSafeInteger(reference.groupVersion) ||
        !Number.isSafeInteger(reference.coverVersion)) return null
    tuple = JSON.stringify([kind, reference.databasePath, reference.pageId, reference.kind, reference.id,
      reference.groupVersion, reference.coverVersion, reference.coverFileName])
  } else if (kind === 'cover' && ['folder-cover', 'group-cover'].includes(reference.kind)) {
    if (typeof reference.pageId !== 'string' || !validateCategoryId(reference.pageId)) return null
    tuple = JSON.stringify([kind, reference.databasePath, reference.pageId, reference.kind, reference.id])
  } else {
    const type = canonicalResourceIdentity(reference?.type)
    if (!type) return null
    tuple = JSON.stringify([kind, reference.databasePath, type, reference.id])
  }
  // Stable names survive listing-LRU churn; route authorization still requires a live bounded reference map entry.
  return createHmac('sha256', session.referenceSalt).update(tuple, 'utf8').digest().subarray(0, 16)
    .toString('base64url')
}

function registerReference(session, kind, references, reference, retainedReferences, candidateMaps = []) {
  const id = stableReferenceId(session, kind, reference)
  if (!id) return null
  if (retainedReferences?.has(id) || candidateMaps.some(map => map.has(id))) return id
  if (references.has(id)) references.delete(id)
  references.set(id, reference)
  const maximum = kind === 'collection' ? MAX_SESSION_COLLECTION_REFERENCES : MAX_SESSION_REFERENCES
  if (references.size > maximum) references.delete(references.keys().next().value)
  return id
}

function rebuildRetainedCovers(session) {
  session.retainedCovers.clear()
  for (const cover of session.retainedResourceCovers.values()) {
    session.retainedCovers.set(cover.coverId, cover.reference)
  }
}

function retainResourceReference(session, resourceId, reference, cover) {
  session.resources.delete(resourceId)
  removeRecentCandidate(session, resourceId)
  session.retainedResources.delete(resourceId)
  session.retainedResources.set(resourceId, reference)
  session.retainedResourceCovers.delete(resourceId)
  if (cover) session.retainedResourceCovers.set(resourceId, cover)
  if (session.retainedResources.size > MAX_RETAINED_RESOURCE_REFERENCES) {
    const oldest = session.retainedResources.keys().next().value
    session.retainedResources.delete(oldest)
    session.retainedResourceCovers.delete(oldest)
  }
  rebuildRetainedCovers(session)
}

function getResourceReference(session, resourceId) {
  return session.retainedResources.get(resourceId) ?? session.recentCandidates.get(resourceId) ??
    session.resources.get(resourceId)
}

function getCoverReference(session, coverId) {
  return session.retainedCovers.get(coverId) ?? session.recentCandidateCovers.get(coverId) ??
    session.coverCandidates.get(coverId) ?? session.covers.get(coverId)
}

function getResourceCover(session, resourceId) {
  return session.retainedResourceCovers.get(resourceId) ?? session.recentCandidateCoversByResource.get(resourceId) ??
    session.resourceCovers.get(resourceId)
}

function rememberResourceCover(session, resourceId, coverId, reference) {
  if (!resourceId || !coverId || !reference) return
  const cover = { coverId, reference }
  session.resourceCovers.delete(resourceId)
  session.resourceCovers.set(resourceId, cover)
  session.coverCandidates.delete(coverId)
  session.coverCandidates.set(coverId, reference)
  if (session.resourceCovers.size > MAX_SESSION_RESOURCE_COVER_LINKS) {
    session.resourceCovers.delete(session.resourceCovers.keys().next().value)
  }
  if (session.coverCandidates.size > MAX_SESSION_RESOURCE_COVER_LINKS) {
    session.coverCandidates.delete(session.coverCandidates.keys().next().value)
  }
}

function removeRecentCandidate(session, resourceId) {
  session.recentCandidates.delete(resourceId)
  const cover = session.recentCandidateCoversByResource.get(resourceId)
  session.recentCandidateCoversByResource.delete(resourceId)
  if (cover && ![...session.recentCandidateCoversByResource.values()].some(item => item.coverId === cover.coverId)) {
    session.recentCandidateCovers.delete(cover.coverId)
  }
}

function rememberRecentCandidate(session, resourceId, reference, cover) {
  removeRecentCandidate(session, resourceId)
  session.recentCandidates.set(resourceId, reference)
  if (cover) {
    session.recentCandidateCoversByResource.set(resourceId, cover)
    session.recentCandidateCovers.set(cover.coverId, cover.reference)
  }
  if (session.recentCandidates.size > MAX_RECENT_CANDIDATES) {
    removeRecentCandidate(session, session.recentCandidates.keys().next().value)
  }
}

function readJsonBody(request) {
  return new Promise(resolve => {
    const chunks = []
    let size = 0
    request.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) resolve({ error: 'PAYLOAD_TOO_LARGE' })
      else chunks.push(chunk)
    })
    request.once('end', () => {
      if (size > MAX_BODY_BYTES) return
      try {
        resolve({ data: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
      } catch {
        resolve({})
      }
    })
    const interrupted = () => resolve({ error: 'INVALID_REQUEST' })
    request.once('error', interrupted)
    request.once('close', interrupted)
  })
}

function libraryFilter(params) {
  const requestedType = params.get('type') ?? ''
  const type = requestedType === 'all' ? '' : requestedType
  const query = (params.get('q') ?? '').trim()
  const rawPage = params.get('page') ?? '1'
  const page = Number(rawPage)
  if ((type && !LAN_RESOURCE_TYPES.has(type)) || query.length > 120 ||
      !/^\d{1,6}$/.test(rawPage) || page < 1) return null
  const favorite = params.get('favorite')
  if (favorite !== null && favorite !== '1') return null
  const rawTag = params.get('tag')
  const tag = rawTag === null ? null : canonicalizeTag(rawTag)
  if (rawTag !== null && (!tag || params.getAll('tag').length !== 1)) return null
  const category = params.get('category')
  if (category !== null && (!validateCategoryId(category) || params.getAll('category').length !== 1)) return null
  return {
    type, query, page, pageSize: PAGE_SIZE,
    ...(favorite === '1' ? { favoriteOnly: true } : {}),
    ...(tag ? { tag: tag.tagCanonical } : {}),
    ...(category !== null ? { category } : {}),
  }
}

function collectionFilter(params, allowCategory) {
  const allowedKeys = allowCategory ? new Set(['category', 'page', 'creator', 'media']) : new Set(['page', 'media'])
  for (const key of params.keys()) {
    if (!allowedKeys.has(key)) return null
  }
  const rawPage = params.get('page') ?? '1'
  const page = Number(rawPage)
  if (params.getAll('page').length > 1 || !/^[0-9]{1,6}$/.test(rawPage) || page < 1) return null
  const category = params.get('category')
  if (category !== null &&
      (!allowCategory || params.getAll('category').length !== 1 ||
        (category !== '' && !validateCategoryId(category)))) return null
  const creator = params.get('creator')?.normalize('NFC').trim()
  const media = params.get('media')
  if (params.getAll('creator').length > 1 || (creator !== undefined &&
      (!creator || Array.from(creator).length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(creator)))) return null
  if (params.getAll('media').length > 1 || (media !== null && !['images', 'gif', 'video'].includes(media))) return null
  return { page, ...(category ? { category } : {}), ...(creator ? { creator } : {}), ...(media ? { media } : {}) }
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function publishGroupMetadata(source) {
  return {
    creatorName: typeof source.creatorName === 'string' ? Array.from(source.creatorName).slice(0, 120).join('') : '',
    mediaCounts: {
      still: safeCount(source.mediaCounts?.still),
      gif: safeCount(source.mediaCounts?.gif),
      video: safeCount(source.mediaCounts?.video),
    },
  }
}

function safeCollectionCounts(kind, counts) {
  if (kind === 'folder') {
    return {
      folders: safeCount(counts?.folders),
      resources: safeCount(counts?.resources),
    }
  }
  const roles = {}
  for (const role of COLLECTION_ROLES) {
    if (Object.prototype.hasOwnProperty.call(counts?.roles ?? {}, role)) {
      roles[role] = safeCount(counts.roles[role])
    }
  }
  return { members: safeCount(counts?.members), roles }
}

function createLanMobileHost({
  readLibrary,
  readCover,
  readResource,
  readPlaybackResource,
  readSimilar,
  readHome,
  readCollections,
  readCollection,
  tagFilterEnabled = false,
  categoryFilterEnabled = false,
  readFavorite,
  setFavorite,
  readMediaKind,
  serveMedia,
  readLanReader,
  readReaderKind,
  readReadingId,
  playbackService,
  getInterfaces = networkInterfaces,
  now = Date.now,
}) {
  const readerEnabled = typeof readLanReader === 'function' && typeof readResource === 'function'
  const favoritesEnabled = typeof readFavorite === 'function' && typeof setFavorite === 'function'
  const similarEnabled = typeof readSimilar === 'function' && typeof readResource === 'function'
  const homeEnabled = typeof readHome === 'function' && typeof readResource === 'function'
  const recentAckAvailable = typeof readResource === 'function'
  const playbackAvailable = !!playbackService &&
    ['getLibraryId', 'ensureIdentity', 'resolvePlaybackId', 'listRecent', 'readProgress', 'begin', 'update', 'close', 'closeOwner']
      .every(name => typeof playbackService[name] === 'function') &&
    typeof readResource === 'function' && typeof readMediaKind === 'function' && typeof serveMedia === 'function'
  const collectionBrowseEnabled = typeof readCollections === 'function' &&
    typeof readCollection === 'function' && typeof readResource === 'function'
  const collectionCapabilities = collectionBrowseEnabled
    ? { folderBrowseEnabled: true, mediaGroupsEnabled: true }
    : {}
  const discoveryCapabilities = {
    ...(tagFilterEnabled ? { tagFilterEnabled: true } : {}),
    ...(similarEnabled ? { similarEnabled: true } : {}),
    ...(homeEnabled ? { homeEnabled: true } : {}),
    ...(categoryFilterEnabled ? { categoryFilterEnabled: true } : {}),
  }
  let current = null
  const failure = error => ({ ok: false, error })

  function publishCoverReference(session, coverReference) {
    if (!readCover || !coverReference) return null
    const coverId = registerReference(
        session, 'cover', session.covers, coverReference, session.retainedCovers,
        [session.coverCandidates, session.recentCandidateCovers],
      )
    if (coverId) {
      session.coverCandidates.delete(coverId)
      session.coverCandidates.set(coverId, coverReference)
      if (session.coverCandidates.size > MAX_SESSION_RESOURCE_COVER_LINKS) {
        session.coverCandidates.delete(session.coverCandidates.keys().next().value)
      }
    }
    return coverId
  }

  function publishCatalogItem(session, { name, type, tags, durationSeconds, mediaKind, coverReference, resourceReference }) {
    const item = { name, type, tags }
    if (durationSeconds) item.durationSeconds = durationSeconds
    if ((type === 'singleImage' && ['image', 'gif'].includes(mediaKind)) ||
        (type === 'manga' && mediaKind === 'album') || (type === 'video' && mediaKind === 'video')) item.mediaKind = mediaKind
    const coverId = publishCoverReference(session, coverReference)
    if (coverId) item.coverId = coverId
    if (readResource && resourceReference) {
      const resourceId = registerReference(
        session, 'resource', session.resources, resourceReference, session.retainedResources,
        [session.recentCandidates],
      )
      if (resourceId) {
        item.resourceId = resourceId
        if (coverId && coverReference && sameReference(coverReference, resourceReference)) {
          rememberResourceCover(session, resourceId, coverId, coverReference)
        }
      }
    }
    return item
  }

  function publishCollectionHandle(session, reference) {
    if (!reference || !['folder', 'group'].includes(reference.kind) ||
        !validateCategoryId(reference.pageId)) return null
    return registerReference(session, 'collection', session.collections, reference)
  }

  function publishCollectionCover(session, source, reference) {
    if (reference.kind !== 'group' || !source.coverReference || source.coverReference.kind === 'group-cover-override' ||
        !Array.isArray(source.fallbackCoverReferences) || !source.fallbackCoverReferences.length) {
      return publishCoverReference(session, source.coverReference)
    }
    return publishCoverReference(session, {
      ...reference, kind: 'group-cover',
      candidates: [source.coverReference, ...source.fallbackCoverReferences.slice(0, 11)],
    })
  }

  function publishCollectionSummary(session, source) {
    const kind = source?.kind
    const reference = source?.collectionReference
    if ((kind !== 'folder' && kind !== 'group') || reference?.kind !== kind ||
        source.pageId !== reference.pageId) return null
    const collectionId = publishCollectionHandle(session, reference)
    if (!collectionId) return null
    const item = {
      kind,
      title: typeof source.title === 'string' ? source.title.slice(0, 180) : '',
      pageId: reference.pageId,
      counts: safeCollectionCounts(kind, source.counts),
      ...(kind === 'group' ? publishGroupMetadata(source) : {}),
      collectionId,
    }
    if (kind === 'folder') {
      const type = canonicalResourceIdentity(source.type)
      if (type && LAN_RESOURCE_TYPES.has(type)) item.type = type
    }
    const coverId = publishCollectionCover(session, source, reference)
    if (coverId) item.coverId = coverId
    return item
  }

  function publishCollectionItem(session, source, collectionKind, pageId) {
    if (!source || !['folder', 'group'].includes(collectionKind)) return null
    if (source.kind === 'folder' && collectionKind === 'folder' &&
        source.collectionReference?.kind === 'folder' && source.collectionReference.pageId === pageId &&
        source.pageId === pageId) {
      const collectionId = publishCollectionHandle(session, source.collectionReference)
      if (!collectionId) return null
      const item = {
        kind: 'folder',
        title: typeof source.title === 'string' ? source.title.slice(0, 180) : '',
        type: canonicalResourceIdentity(source.type),
        pageId,
        counts: safeCollectionCounts('folder', source.counts),
        collectionId,
      }
      if (!item.type || !LAN_RESOURCE_TYPES.has(item.type)) delete item.type
      const coverId = publishCoverReference(session, source.coverReference)
      if (coverId) item.coverId = coverId
      return item
    }
    if (source.kind !== 'resource') return null
    if (collectionKind === 'folder' && source.status === 'ready' && source.resourceReference && source.resource) {
      const resource = publishCatalogItem(session, {
        ...source.resource,
        resourceReference: source.resourceReference,
        coverReference: source.coverReference,
      })
      if (!resource.resourceId) return null
      return { kind: 'resource', status: 'ready', resource }
    }
    if (collectionKind === 'group' && source.status === 'ready' && source.resourceReference && source.resource &&
        COLLECTION_ROLES.has(source.role) && Number.isSafeInteger(source.sortOrder)) {
      const resource = publishCatalogItem(session, {
        ...source.resource,
        resourceReference: source.resourceReference,
        coverReference: source.coverReference,
      })
      if (!resource.resourceId) return null
      return {
        kind: 'resource',
        status: 'ready',
        resource,
        role: source.role,
        sortOrder: source.sortOrder,
      }
    }
    if (collectionKind === 'group' && (source.status === 'missing' || source.status === 'invalid') &&
        COLLECTION_ROLES.has(source.role) && Number.isSafeInteger(source.sortOrder)) {
      return {
        kind: 'resource',
        status: source.status,
        role: source.role,
        sortOrder: source.sortOrder,
      }
    }
    return null
  }

  function publishCollectionDetail(session, collectionId, detail, page) {
    if (!detail || (detail.kind !== 'folder' && detail.kind !== 'group') ||
        !validateCategoryId(detail.pageId)) return null
    const result = {
      kind: detail.kind,
      title: typeof detail.title === 'string' ? detail.title.slice(0, 180) : '',
      collectionId,
      pageId: detail.pageId,
      counts: safeCollectionCounts(detail.kind, detail.counts),
      ...(detail.kind === 'group' ? publishGroupMetadata(detail) : {}),
      items: Array.isArray(detail.items)
        ? detail.items.slice(0, PAGE_SIZE)
          .map(item => publishCollectionItem(session, item, detail.kind, detail.pageId))
          .filter(Boolean)
        : [],
      total: safeCount(detail.total),
      page,
      pageSize: PAGE_SIZE,
    }
    if (detail.kind === 'folder') {
      const type = canonicalResourceIdentity(detail.type)
      if (type && LAN_RESOURCE_TYPES.has(type)) result.type = type
      if (detail.parentReference?.kind === 'folder' && detail.parentReference.pageId === detail.pageId) {
        const parentId = publishCollectionHandle(session, detail.parentReference)
        if (parentId) result.parentId = parentId
      }
    }
    const reference = session.collections.get(collectionId)
    const coverId = reference && publishCollectionCover(session, detail, reference)
    if (coverId) result.coverId = coverId
    return result
  }

  async function updateRecentReferences(state, token, session, request, response) {
    if (!session.recentAckMode) return send(response, 404, { error: 'NOT_FOUND' })
    if ((request.headers['content-type'] ?? '').split(';')[0].trim() !== 'application/json') {
      return send(response, 415, { error: 'INVALID_REQUEST' })
    }
    const body = await readJsonBody(request)
    if (state.stopping || response.destroyed) return
    if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
    if (body.error) return send(response, body.error === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: body.error })
    const revision = body.data?.revision
    const resourceIds = body.data?.resourceIds
    if (!Number.isSafeInteger(revision) || revision < 1 || !Array.isArray(resourceIds) ||
        resourceIds.length > MAX_RETAINED_RESOURCE_REFERENCES ||
        resourceIds.some(id => typeof id !== 'string' || !PAIRED_HANDLE.test(id)) ||
        new Set(resourceIds).size !== resourceIds.length) {
      return send(response, 400, { error: 'INVALID_REQUEST' })
    }

    if (revision < session.recentRevision) {
      return send(response, 409, { error: 'STALE_RECENT_REVISION', revision: session.recentRevision })
    }
    if (revision === session.recentRevision) {
      if (resourceIds.length !== session.recentSnapshotIds.length ||
          resourceIds.some((id, index) => id !== session.recentSnapshotIds[index])) {
        return send(response, 409, { error: 'RECENT_REVISION_CONFLICT', revision: session.recentRevision })
      }
      return send(response, 200, { ok: true, revision })
    }

    const nextResources = new Map()
    const nextCoversByResource = new Map()
    const nextCovers = new Map()
    for (const resourceId of resourceIds) {
      const reference = session.recentCandidates.get(resourceId) ?? session.retainedResources.get(resourceId)
      if (!reference) return send(response, 404, { error: 'NOT_FOUND' })
      const cover = session.recentCandidateCoversByResource.get(resourceId) ??
        session.retainedResourceCovers.get(resourceId) ?? session.resourceCovers.get(resourceId)
      nextResources.set(resourceId, reference)
      if (cover) {
        nextCoversByResource.set(resourceId, cover)
        nextCovers.set(cover.coverId, cover.reference)
      }
    }

    const selected = new Set(resourceIds)
    for (const oldId of session.retainedResources.keys()) {
      if (!selected.has(oldId)) removeRecentCandidate(session, oldId)
    }
    for (const resourceId of resourceIds) {
      session.resources.delete(resourceId)
      removeRecentCandidate(session, resourceId)
    }
    session.retainedResources = nextResources
    session.retainedResourceCovers = nextCoversByResource
    session.retainedCovers = nextCovers
    session.recentSnapshotIds = [...resourceIds]
    session.recentRevision = revision
    return send(response, 200, { ok: true, revision })
  }

  function revokeSession(state, token) {
    const session = state.sessions.get(token)
    if (!session) return
    state.sessions.delete(token)
    if (playbackAvailable) playbackService.closeOwner(token)
    for (const operation of session.media) operation.abort()
  }

  function pruneSessions(state) {
    const time = now()
    for (const [token, session] of state.sessions) {
      if (session.expiresAt <= time) revokeSession(state, token)
    }
  }

  function sessionIsActive(state, token, session) {
    return !state.stopping && state.sessions.get(token) === session && session.expiresAt > now()
  }

  function trackTransfer(state, session, response, reader) {
    const operation = new AbortController()
    const expiry = setTimeout(() => operation.abort(), Math.max(0, session.expiresAt - now()))
    expiry.unref()
    function cleanup() {
      if (!session.media.delete(operation)) return
      if (reader) state.activeReaderRequests--
      clearTimeout(expiry)
      operation.signal.removeEventListener('abort', onAbort)
      response.removeListener('finish', cleanup)
      response.removeListener('close', disconnected)
    }
    function disconnected() {
      cleanup()
      if (!response.writableFinished) operation.abort()
    }
    function finishAbortedResponse() {
      if (response.destroyed || response.writableFinished) return
      if (response.headersSent) response.destroy()
      else if (!state.stopping) send(response, 401, { error: 'UNAUTHORIZED' })
    }
    function onAbort() {
      cleanup()
      // Let the media transport's own abort listener interrupt the GET first.
      if (reader) finishAbortedResponse()
      else queueMicrotask(finishAbortedResponse)
    }
    operation.signal.addEventListener('abort', onAbort, { once: true })
    if (reader) response.once('finish', cleanup)
    response.once('close', disconnected)
    session.media.add(operation)
    if (reader) state.activeReaderRequests++
    return { signal: operation.signal, cleanup }
  }

  function eligibleAdapters() {
    const adapters = privateInterfaces(getInterfaces)
    if (current && !current.stopping) {
      const { address, mask, subnet } = current.adapter
      if (!adapters.some(adapter => adapter.address === address && adapter.mask === mask && adapter.subnet === subnet)) {
        // stop() revokes sessions before waiting for the listener to close.
        void stop().catch(() => {})
      }
    }
    return adapters
  }

  function status() {
    return describeStatus(eligibleAdapters())
  }

  function describeStatus(adapters) {
    const interfaces = adapters.map(({ address, name }) => ({ address, name }))
    const state = current
    if (!state?.url || state.stopping) return { ok: true, enabled: false, interfaces }
    pruneSessions(state)
    const code = state.code && state.failedAttempts < MAX_ATTEMPTS && state.codeExpiresAt > now()
      ? { code: state.code, codeExpiresAt: state.codeExpiresAt }
      : {}
    return {
      ok: true, enabled: true, interfaces, url: state.url, fingerprint: state.fingerprint,
      connectedDevices: state.sessions.size, ...code,
    }
  }

  function issueCode(state) {
    let code
    do {
      code = String(randomInt(1000000)).padStart(6, '0')
    } while (code === state.lastCode)
    state.code = state.lastCode = code
    state.codeExpiresAt = now() + CODE_TTL
    state.failedAttempts = 0
  }

  function renewCode() {
    const adapters = eligibleAdapters()
    if (!current?.url || current.stopping) return failure('LAN_DISABLED')
    issueCode(current)
    return describeStatus(adapters)
  }

  async function pair(state, request, response) {
    if ((request.headers['content-type'] ?? '').split(';')[0].trim() !== 'application/json') {
      return send(response, 415, { error: 'INVALID_REQUEST' })
    }
    const body = await readJsonBody(request)
    const code = body.data?.code
    if (response.destroyed || state.stopping) return
    if (body.error) return send(response, body.error === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: body.error })
    if (state.failedAttempts >= MAX_ATTEMPTS) return send(response, 429, { error: 'RATE_LIMITED' })
    if (!state.code || state.codeExpiresAt <= now()) return send(response, 409, { error: 'CODE_UNAVAILABLE' })
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !timingSafeEqual(Buffer.from(code), Buffer.from(state.code))) {
      state.failedAttempts += 1
      return send(response, 403, { error: 'INVALID_CODE' })
    }

    pruneSessions(state)
    const address = request.socket.remoteAddress
    const existingToken = [...state.sessions].find(([, session]) => session.address === address)?.[0]
    if (!existingToken && state.sessions.size >= MAX_SESSIONS) {
      return send(response, 409, { error: 'DEVICE_LIMIT' })
    }
    if (existingToken) revokeSession(state, existingToken)
    state.code = null
    const token = randomBytes(32).toString('base64url')
    const clientCapabilities = body.data?.clientCapabilities
    const recentAckMode = recentAckAvailable && Array.isArray(clientCapabilities) &&
      clientCapabilities.includes(RECENT_HANDLES_CAPABILITY)
    let libraryId = null
    if (playbackAvailable) {
      try {
        const identity = playbackService.getLibraryId()
        if (identity?.ok === true && typeof identity.libraryId === 'string') libraryId = identity.libraryId
      } catch { /* Pairing and library browsing remain available without playback storage. */ }
    }
    const playbackSyncEnabled = !!libraryId && Array.isArray(clientCapabilities) &&
      clientCapabilities.includes(PLAYBACK_SYNC_CAPABILITY)
    const serverCapabilities = []
    if (recentAckMode) serverCapabilities.push(RECENT_HANDLES_CAPABILITY)
    if (libraryId) serverCapabilities.push(PLAYBACK_SYNC_CAPABILITY)
    if (readerEnabled) serverCapabilities.push(READER_CAPABILITY)
    state.sessions.set(token, {
      address, expiresAt: now() + SESSION_TTL, referenceSalt: randomBytes(32),
      covers: new Map(), resources: new Map(),
      collections: new Map(),
      coverCandidates: new Map(), resourceCovers: new Map(), retainedCovers: new Map(),
      retainedResources: new Map(), retainedResourceCovers: new Map(),
      recentCandidates: new Map(), recentCandidateCovers: new Map(), recentCandidateCoversByResource: new Map(),
      recentAckMode, recentRevision: 0, recentSnapshotIds: [], media: new Set(),
      libraryId, playbackSyncEnabled,
    })
    return send(response, 200, {
      ok: true, token,
      ...(serverCapabilities.length ? { serverCapabilities } : {}),
      ...(libraryId ? { libraryId } : {}),
    })
  }

  async function handle(state, request, response) {
    const address = request.socket.remoteAddress
    if (!state.url || state.stopping || request.headers.host !== state.host ||
        request.headers.origin !== undefined || !isLocalPeer(address, state.adapter)) {
      return send(response, 403, { error: 'FORBIDDEN' })
    }

    const queryStart = request.url.indexOf('?')
    const route = queryStart === -1 ? request.url : request.url.slice(0, queryStart)
    if (route === '/api/pair') {
      if (request.method !== 'POST') return send(response, 405, { error: 'METHOD_NOT_ALLOWED' })
      return pair(state, request, response)
    }
    const coverId = queryStart === -1 && /^\/api\/cover\/([A-Za-z0-9_-]{22})$/.exec(route)?.[1]
    const resourceRoute = queryStart === -1 && /^\/api\/resource\/([A-Za-z0-9_-]{22})(?:\/(favorite|media|similar))?$/.exec(route)
    const readerRoute = /^\/api\/(image|album|text)\/([A-Za-z0-9_-]{22})(?:\/page\/(0|[1-9][0-9]{0,5}))?$/.exec(route)
    const resourceId = resourceRoute?.[1]
    const action = resourceRoute?.[2]
    const home = queryStart === -1 && route === '/api/home'
    const recent = queryStart === -1 && route === '/api/recent'
    const playbackList = queryStart === -1 && route === '/api/playback'
    const playbackResolveId = queryStart === -1 && /^\/api\/playback\/resolve\/([A-Za-z0-9_-]{22})$/.exec(route)?.[1]
    const playbackResourceId = queryStart === -1 && /^\/api\/resources\/([A-Za-z0-9_-]{22})\/playback$/.exec(route)?.[1]
    const collectionsRoute = route === '/api/collections'
    const collectionId = /^\/api\/collection\/([A-Za-z0-9_-]{22})$/.exec(route)?.[1]
    if (!home && !recent && !playbackList && !playbackResolveId && !playbackResourceId && !collectionsRoute && !collectionId &&
        route !== '/api/library' && route !== '/api/unpair' && !coverId && !resourceId && !readerRoute) {
      return send(response, 404, { error: 'NOT_FOUND' })
    }
    const methods = action === 'media' ? ['GET', 'HEAD']
      : action === 'favorite' ? ['PUT']
        : route === '/api/unpair' || recent || playbackResourceId ? ['POST'] : ['GET']
    if (!methods.includes(request.method)) return send(response, 405, { error: 'METHOD_NOT_ALLOWED' })

    pruneSessions(state)
    const token = tokenFromRequest(request)
    const session = state.sessions.get(token)
    if (!session || session.address !== address) return send(response, 401, { error: 'UNAUTHORIZED' })

    if (route === '/api/unpair') {
      revokeSession(state, token)
      return send(response, 200, { ok: true })
    }
    if (readerRoute) {
      const [, kind, id, page] = readerRoute
      if (!readerEnabled || (page !== undefined && kind !== 'album')) {
        return send(response, 404, { error: 'NOT_FOUND' })
      }
      const query = queryStart === -1 ? '' : request.url.slice(queryStart + 1)
      if ((kind !== 'text' && queryStart !== -1) ||
          (kind === 'text' && queryStart !== -1 && !/^offset=(0|[1-9][0-9]{0,14})$/.test(query))) {
        return send(response, 400, { error: 'INVALID_REQUEST' })
      }
      const reference = getResourceReference(session, id)
      if (!reference) return send(response, 404, { error: 'NOT_FOUND' })
      // Allow one replacement cohort while cancelled reads settle, but bound work
      // even if the underlying resource lookup never observes cancellation.
      if (session.media.size >= MAX_MEDIA_STREAMS_PER_DEVICE ||
          state.activeReaderRequests >= MAX_MEDIA_STREAMS_PER_DEVICE ||
          state.pendingReaderTasks >= 2 * MAX_MEDIA_STREAMS_PER_DEVICE) {
        return send(response, 429, { error: 'MEDIA_STREAM_LIMIT' })
      }
      const { signal, cleanup } = trackTransfer(state, session, response, true)
      state.pendingReaderTasks++
      try {
        const resource = await readResource(reference)
        if (signal.aborted || state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        const admittedReference = getResourceReference(session, id)
        if (!resource || !admittedReference || !sameReference(admittedReference, reference)) {
          return send(response, 404, { error: 'NOT_FOUND' })
        }
        const result = await readLanReader({
          reference, kind, index: page === undefined ? undefined : Number(page),
          offset: query ? Number(query.slice(7)) : 0, libraryId: session.libraryId, signal,
        })
        if (signal.aborted || state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        const currentReference = getResourceReference(session, id)
        if (!result || !currentReference || !sameReference(currentReference, reference)) {
          return send(response, 404, { error: 'NOT_FOUND' })
        }
        if (result.invalid) return send(response, 400, { error: 'INVALID_REQUEST' })
        if (result.json) return send(response, 200, result.json)
        return sendBody(response, 200, result.bytes, result.mime)
      } finally {
        state.pendingReaderTasks--
        if (!response.headersSent || response.writableFinished || response.destroyed) cleanup()
      }
    }
    if (recent) return updateRecentReferences(state, token, session, request, response)

    const playbackFailure = code => send(response, playbackErrorStatus(code), { ok: false, error: code })
    const playbackScope = () => {
      if (!playbackAvailable || typeof session.libraryId !== 'string') return { ok: false, code: 'PLAYBACK_UNAVAILABLE' }
      const identity = playbackService.getLibraryId()
      if (!identity?.ok) return { ok: false, code: identity?.code || 'PLAYBACK_UNAVAILABLE' }
      if (identity.libraryId !== session.libraryId) return { ok: false, code: 'PROFILE_CHANGED' }
      return { ok: true }
    }
    const publishPlaybackResource = async (reference, playbackId) => {
      const detail = await (typeof readPlaybackResource === 'function'
        ? readPlaybackResource(reference)
        : readResource(reference))
      if (state.stopping || response.destroyed || !sessionIsActive(state, token, session)) return null
      if (!detail || detail.type !== reference.type || !['audio', 'video'].includes(detail.type)) return null
      if (await readMediaKind(reference) !== reference.type) return null
      if (state.stopping || response.destroyed || !sessionIsActive(state, token, session)) return null
      const resource = publishCatalogItem(session, {
        name: detail.name,
        type: detail.type,
        tags: detail.tags,
        durationSeconds: detail.durationSeconds,
        coverReference: detail.coverReference,
        resourceReference: detail.resourceReference || reference,
      })
      if (!resource) return null
      resource.playbackIdentity = { libraryId: session.libraryId, playbackId }
      return resource
    }

    if (playbackList) {
      if (!session.playbackSyncEnabled) return send(response, 404, { error: 'NOT_FOUND' })
      const scope = playbackScope()
      if (!scope.ok) return playbackFailure(scope.code)
      const snapshot = playbackService.listRecent({ libraryId: session.libraryId, limit: 12 })
      if (!snapshot?.ok) return playbackFailure(snapshot?.code || 'PLAYBACK_UNAVAILABLE')
      const recentItems = []
      for (const item of snapshot.items) {
        const resource = await publishPlaybackResource(item.reference, item.playbackId)
        if (state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        if (!resource || !item.progress) continue
        recentItems.push({ resource, ...item.progress })
        if (recentItems.length === 6) break
      }
      return send(response, 200, { ok: true, libraryId: session.libraryId, recent: recentItems })
    }

    if (playbackResolveId) {
      const scope = playbackScope()
      if (!scope.ok) return playbackFailure(scope.code)
      const resolved = playbackService.resolvePlaybackId({ libraryId: session.libraryId, playbackId: playbackResolveId })
      if (!resolved?.ok) return playbackFailure(resolved?.code || 'NOT_FOUND')
      const resource = await publishPlaybackResource(resolved.reference, playbackResolveId)
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      if (!resource) return send(response, 404, { error: 'NOT_FOUND' })
      return send(response, 200, { ok: true, resource })
    }

    if (playbackResourceId) {
      if (!session.playbackSyncEnabled) return send(response, 404, { error: 'NOT_FOUND' })
      const scope = playbackScope()
      if (!scope.ok) return playbackFailure(scope.code)
      const reference = getResourceReference(session, playbackResourceId)
      if (!reference || !['audio', 'video'].includes(reference.type)) return send(response, 404, { error: 'NOT_FOUND' })
      if ((request.headers['content-type'] ?? '').split(';')[0].trim() !== 'application/json') {
        return send(response, 415, { error: 'INVALID_REQUEST' })
      }
      const body = await readJsonBody(request)
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      if (body.error) return send(response, body.error === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: body.error })
      const data = body.data
      if (!data || typeof data.action !== 'string') return send(response, 400, { error: 'INVALID_INPUT' })
      if (data.action === 'read') {
        if (!hasExactJsonKeys(data, ['action'])) return send(response, 400, { error: 'INVALID_INPUT' })
        const mediaKind = await readMediaKind(reference)
        if (state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        if (mediaKind !== reference.type) return send(response, 404, { error: 'NOT_FOUND' })
        const snapshot = playbackService.readProgress({
          resourceType: reference.type, resourceId: reference.id, libraryId: session.libraryId,
        })
        if (!snapshot?.ok) return playbackFailure(snapshot?.code || 'PLAYBACK_UNAVAILABLE')
        return send(response, 200, { ok: true, progress: snapshot.progress })
      }
      if (data.action === 'begin') {
        if (!hasExactJsonKeys(data, ['action'])) return send(response, 400, { error: 'INVALID_INPUT' })
        const mediaKind = await readMediaKind(reference)
        if (state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        if (mediaKind !== reference.type) return send(response, 404, { error: 'NOT_FOUND' })
        const begun = playbackService.begin({
          resourceType: reference.type,
          resourceId: reference.id,
          libraryId: session.libraryId,
          owner: token,
          recordActivity: true,
        })
        if (!begun?.ok) return playbackFailure(begun?.code || 'PLAYBACK_UNAVAILABLE')
        return send(response, 200, begun)
      }
      if (data.action === 'position') {
        if (!hasExactJsonKeys(data, ['action', 'lease', 'sequence', 'positionMs', 'durationMs', 'completed'])) {
          return send(response, 400, { error: 'INVALID_INPUT' })
        }
        const updated = playbackService.update({
          lease: data.lease,
          sequence: data.sequence,
          positionMs: data.positionMs,
          durationMs: data.durationMs,
          completed: data.completed,
        }, token)
        if (!updated?.ok) return playbackFailure(updated?.code || 'PLAYBACK_UNAVAILABLE')
        return send(response, 200, { ok: true, ...(Number.isSafeInteger(updated.revision) ? { revision: updated.revision } : {}) })
      }
      if (data.action === 'close') {
        if (!hasExactJsonKeys(data, ['action', 'lease'])) return send(response, 400, { error: 'INVALID_INPUT' })
        const closed = playbackService.close({ lease: data.lease }, token)
        if (!closed?.ok) return playbackFailure(closed?.code || 'PLAYBACK_UNAVAILABLE')
        return send(response, 200, { ok: true })
      }
      return send(response, 400, { error: 'INVALID_INPUT' })
    }

    if (collectionsRoute) {
      if (!collectionBrowseEnabled) return send(response, 404, { error: 'NOT_FOUND' })
      const filter = collectionFilter(
        new URLSearchParams(queryStart === -1 ? '' : request.url.slice(queryStart + 1)),
        true,
      )
      if (!filter) return send(response, 400, { error: 'INVALID_REQUEST' })
      const catalog = await readCollections(filter)
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      if (!catalog) return send(response, 404, { error: 'NOT_FOUND' })
      const items = Array.isArray(catalog.items)
        ? catalog.items.slice(0, PAGE_SIZE)
          .map(item => publishCollectionSummary(session, item))
          .filter(Boolean)
        : []
      return send(response, 200, {
        items,
        total: safeCount(catalog.total),
        ...(Array.isArray(catalog.creators) ? {
          creators: catalog.creators.filter(creator => typeof creator === 'string').slice(0, 256),
        } : {}),
        page: filter.page,
        pageSize: PAGE_SIZE,
      })
    }
    if (collectionId) {
      if (!collectionBrowseEnabled) return send(response, 404, { error: 'NOT_FOUND' })
      const filter = collectionFilter(
        new URLSearchParams(queryStart === -1 ? '' : request.url.slice(queryStart + 1)),
        false,
      )
      if (!filter) return send(response, 400, { error: 'INVALID_REQUEST' })
      const reference = session.collections.get(collectionId)
      if (!reference) return send(response, 404, { error: 'NOT_FOUND' })
      session.collections.delete(collectionId)
      session.collections.set(collectionId, reference)
      const detail = await readCollection({ collectionReference: reference, page: filter.page, ...(filter.media ? { media: filter.media } : {}) })
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      if (!detail || detail.kind !== reference.kind || detail.pageId !== reference.pageId) {
        return send(response, 404, { error: 'NOT_FOUND' })
      }
      const body = publishCollectionDetail(session, collectionId, detail, filter.page)
      if (!body) return send(response, 404, { error: 'NOT_FOUND' })
      return send(response, 200, body)
    }
    if (home) {
      if (!homeEnabled) return send(response, 404, { error: 'NOT_FOUND' })
      const discovery = await readHome()
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      const recommendations = discovery.recommendations.slice(0, HOME_RECOMMENDATION_LIMIT)
        .map(item => publishCatalogItem(session, item))
      const themePack = ['a', 'b', 'd'].includes(discovery.themePack) ? discovery.themePack : undefined
      return send(response, 200, {
        recommendations, recommendationsStatus: discovery.recommendationsStatus, categories: discovery.categories, themePack,
        ...collectionCapabilities,
      })
    }
    if (coverId) {
      const reference = getCoverReference(session, coverId)
      if (!reference || !readCover) return send(response, 404, { error: 'NOT_FOUND' })
      let preview
      const candidates = reference.kind === 'group-cover' ? reference.candidates : [reference]
      for (const candidate of candidates) {
        if (state.stopping || response.destroyed || !sessionIsActive(state, token, session)) break
        preview = await readCover(candidate)
        if (Buffer.isBuffer(preview) && preview.length > 0 && preview.length <= MAX_THUMBNAIL_BYTES) break
      }
      if (state.stopping || response.destroyed) return
      if (state.sessions.get(token) !== session || session.expiresAt <= now()) {
        return send(response, 401, { error: 'UNAUTHORIZED' })
      }
      if (!Buffer.isBuffer(preview) || preview.length === 0 || preview.length > MAX_THUMBNAIL_BYTES) {
        return send(response, 404, { error: 'NOT_FOUND' })
      }
      return sendBody(response, 200, preview, 'image/png')
    }
    if (resourceId) {
      const reference = getResourceReference(session, resourceId)
      if (!reference) return send(response, 404, { error: 'NOT_FOUND' })
      const cover = getResourceCover(session, resourceId)
      if (action === 'similar') {
        if (!similarEnabled) return send(response, 404, { error: 'NOT_FOUND' })
        const similar = await readSimilar(reference)
        if (state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        if (!similar) return send(response, 404, { error: 'NOT_FOUND' })
        const items = similar.slice(0, SIMILAR_LIMIT).map(item => publishCatalogItem(session, item))
        return send(response, 200, { items })
      }
      if (action === 'media') {
        if (!serveMedia) return send(response, 404, { error: 'NOT_FOUND' })
        if (session.media.size >= MAX_MEDIA_STREAMS_PER_DEVICE) {
          return send(response, 429, { error: 'MEDIA_STREAM_LIMIT' })
        }
        const { signal, cleanup } = trackTransfer(state, session, response, false)
        try {
          const handled = await serveMedia({ reference, request, response, signal })
          if (signal.aborted || state.stopping || response.headersSent || response.destroyed) return
          if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
          if (!handled) return send(response, 404, { error: 'NOT_FOUND' })
        } finally {
          cleanup()
        }
        return
      }
      if (action === 'favorite') {
        if (!favoritesEnabled) return send(response, 404, { error: 'NOT_FOUND' })
        if ((request.headers['content-type'] ?? '').split(';')[0].trim() !== 'application/json') {
          return send(response, 415, { error: 'INVALID_REQUEST' })
        }
        const body = await readJsonBody(request)
        if (state.stopping || response.destroyed) return
        if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
        if (body.error) return send(response, body.error === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: body.error })
        if (typeof body.data?.favorite !== 'boolean') return send(response, 400, { error: 'INVALID_REQUEST' })
        const result = setFavorite(reference, body.data.favorite)
        if (!result) return send(response, 404, { error: 'NOT_FOUND' })
        return send(response, 200, { favorite: result.favorite })
      }
      if (!readResource) return send(response, 404, { error: 'NOT_FOUND' })
      const resource = await readResource(reference)
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      if (!resource) return send(response, 404, { error: 'NOT_FOUND' })
      const favorite = favoritesEnabled ? readFavorite(reference) : undefined
      const mediaKind = readMediaKind && serveMedia ? await readMediaKind(reference) : undefined
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      const readerKind = readerEnabled && readReaderKind ? await readReaderKind(reference) : undefined
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      const readingId = readerKind === 'text' && readReadingId ? await readReadingId(reference, session.libraryId) : undefined
      if (state.stopping || response.destroyed) return
      if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
      const { name, type, tags, description, websiteUrl } = resource
      let playbackIdentity
      if (playbackAvailable && session.playbackSyncEnabled && type === mediaKind &&
          (mediaKind === 'audio' || mediaKind === 'video')) {
        const identity = playbackService.ensureIdentity({
          resourceType: mediaKind,
          resourceId: reference.id,
          databasePath: reference.databasePath,
          libraryId: session.libraryId,
        })
        if (identity?.ok) playbackIdentity = { libraryId: identity.libraryId, playbackId: identity.playbackId }
      }
      if (session.recentAckMode) rememberRecentCandidate(session, resourceId, reference, cover)
      else retainResourceReference(session, resourceId, reference, cover)
      return send(response, 200, {
        name, type, tags, description, websiteUrl: type === 'website' ? websiteUrl : undefined,
        ...(typeof favorite === 'boolean' ? { favorite } : {}),
        ...(type === mediaKind && (mediaKind === 'audio' || mediaKind === 'video') ? { mediaKind } : {}),
        ...(readerKind ? { readerKind } : {}),
        ...(PAIRED_HANDLE.test(readingId ?? '') ? { readingId } : {}),
        ...(playbackIdentity ? { playbackIdentity } : {}),
        ...discoveryCapabilities,
      })
    }
    const filter = libraryFilter(new URLSearchParams(queryStart === -1 ? '' : request.url.slice(queryStart + 1)))
    if (!filter) return send(response, 400, { error: 'INVALID_REQUEST' })
    if (filter.favoriteOnly && !favoritesEnabled) return send(response, 404, { error: 'NOT_FOUND' })
    if (filter.tag && !tagFilterEnabled) return send(response, 404, { error: 'NOT_FOUND' })
    if (filter.category && !categoryFilterEnabled) return send(response, 404, { error: 'NOT_FOUND' })
    const catalog = await readLibrary(filter)
    if (state.stopping || response.destroyed) return
    if (state.sessions.get(token) !== session || session.expiresAt <= now()) {
      return send(response, 401, { error: 'UNAUTHORIZED' })
    }
    if (!catalog) return send(response, 404, { error: 'NOT_FOUND' })
    const items = catalog.items.map(item => publishCatalogItem(session, item))
    const themePack = ['a', 'b', 'd'].includes(catalog.themePack) ? catalog.themePack : undefined
    return send(response, 200, {
      items, total: catalog.total, page: catalog.page, pageSize: catalog.pageSize, themePack,
      ...(favoritesEnabled ? { favoritesEnabled: true } : {}),
      ...discoveryCapabilities,
      ...collectionCapabilities,
    })
  }

  async function start(input) {
    const address = input?.address
    if (!isPrivateIPv4(address)) return failure('INTERFACE_UNAVAILABLE')
    const adapters = eligibleAdapters()
    const adapter = adapters.find(entry => entry.address === address)
    if (current?.url && !current.stopping) {
      return current.adapter.address === address ? describeStatus(adapters) : failure('LAN_ALREADY_ENABLED')
    }
    if (!adapter) return failure('INTERFACE_UNAVAILABLE')
    if (current) return failure('LAN_BUSY')

    let identity
    try {
      identity = createLanTlsIdentity(address)
    } catch {
      return failure('LAN_START_FAILED')
    }
    const state = {
      adapter, sessions: new Map(), failedAttempts: 0, code: null, stopping: false,
      fingerprint: identity.fingerprint, sockets: new Set(), activeReaderRequests: 0, pendingReaderTasks: 0,
    }
    let server
    try {
      server = https.createServer({
        key: identity.key,
        cert: identity.cert,
        maxHeaderSize: 8192,
        requestTimeout: 10000,
        headersTimeout: 5000,
        connectionsCheckingInterval: 1000,
      }, (request, response) => {
        void handle(state, request, response).catch(() => {
          if (state.stopping || response.destroyed || response.headersSent) return
          const token = tokenFromRequest(request)
          const session = state.sessions.get(token)
          if (token && (!session || !sessionIsActive(state, token, session))) {
            return send(response, 401, { error: 'UNAUTHORIZED' })
          }
          return send(response, 503, { error: 'LAN_UNAVAILABLE' })
        })
      })
    } catch {
      identity.key.fill(0)
      return failure('LAN_START_FAILED')
    }
    identity.key.fill(0)
    state.server = server
    current = state
    // Track the underlying TCP socket before the handshake reaches HTTP.
    server.on('connection', socket => {
      if (state.stopping) {
        socket.destroy()
        return
      }
      state.sockets.add(socket)
      socket.once('close', () => state.sockets.delete(socket))
    })
    server.maxConnections = 32
    state.opening = new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: address, port: 0 }, resolve)
    })

    try {
      await state.opening
      if (state.stopping) return failure('LAN_BUSY')
      const adapters = eligibleAdapters()
      if (state.stopping) return failure('INTERFACE_UNAVAILABLE')
      state.host = address + ':' + server.address().port
      state.url = createLanPairingAddress(address, server.address().port, state.fingerprint)
      issueCode(state)
      return describeStatus(adapters)
    } catch {
      if (current === state && !state.stopping) current = null
      return failure('LAN_START_FAILED')
    }
  }

  async function stop() {
    const state = current
    if (!state) return status()
    if (!state.closing) {
      state.stopping = true
      state.code = null
      for (const token of state.sessions.keys()) revokeSession(state, token)
      state.closing = state.opening.catch(() => {}).then(() => new Promise(resolve => {
        const listening = state.server.listening
        if (listening) {
          state.server.close(resolve)
          state.server.closeAllConnections()
        }
        for (const socket of state.sockets) {
          if (!socket.destroyed) socket.destroy()
        }
        if (!listening) resolve()
      })).finally(() => {
        if (current === state) current = null
      })
    }
    await state.closing
    return status()
  }

  return { status, start, stop, renewCode }
}

module.exports = { createLanMobileHost, isLocalPeer }
