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
const MAX_RETAINED_RESOURCE_REFERENCES = 6
const MAX_RECENT_CANDIDATES = 32
const MAX_SESSION_RESOURCE_COVER_LINKS = MAX_SESSION_REFERENCES + MAX_RECENT_CANDIDATES + MAX_RETAINED_RESOURCE_REFERENCES
const RECENT_HANDLES_CAPABILITY = 'recent-handles-v1'
const MAX_MEDIA_STREAMS_PER_DEVICE = 4
const PAIRED_HANDLE = /^[A-Za-z0-9_-]{22}$/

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

function sameReference(previous, reference) {
  return previous.id === reference.id && previous.type === reference.type &&
    previous.databasePath === reference.databasePath
}

function stableReferenceId(session, kind, reference) {
  const type = canonicalResourceIdentity(reference?.type)
  if (!session?.referenceSalt || !type || typeof reference?.id !== 'string' || !reference.id ||
      typeof reference?.databasePath !== 'string' || !reference.databasePath) return null
  // Stable names survive listing-LRU churn; route authorization still requires a live bounded reference map entry.
  const tuple = JSON.stringify([kind, reference.databasePath, type, reference.id])
  return createHmac('sha256', session.referenceSalt).update(tuple, 'utf8').digest().subarray(0, 16)
    .toString('base64url')
}

function registerReference(session, kind, references, reference, retainedReferences, candidateMaps = []) {
  const id = stableReferenceId(session, kind, reference)
  if (!id) return null
  if (retainedReferences?.has(id) || candidateMaps.some(map => map.has(id))) return id
  if (references.has(id)) references.delete(id)
  references.set(id, reference)
  if (references.size > MAX_SESSION_REFERENCES) references.delete(references.keys().next().value)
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

function createLanMobileHost({
  readLibrary,
  readCover,
  readResource,
  readSimilar,
  readHome,
  tagFilterEnabled = false,
  categoryFilterEnabled = false,
  readFavorite,
  setFavorite,
  readMediaKind,
  serveMedia,
  getInterfaces = networkInterfaces,
  now = Date.now,
}) {
  const favoritesEnabled = typeof readFavorite === 'function' && typeof setFavorite === 'function'
  const similarEnabled = typeof readSimilar === 'function' && typeof readResource === 'function'
  const homeEnabled = typeof readHome === 'function' && typeof readResource === 'function'
  const recentAckAvailable = typeof readResource === 'function'
  const discoveryCapabilities = {
    ...(tagFilterEnabled ? { tagFilterEnabled: true } : {}),
    ...(similarEnabled ? { similarEnabled: true } : {}),
    ...(homeEnabled ? { homeEnabled: true } : {}),
    ...(categoryFilterEnabled ? { categoryFilterEnabled: true } : {}),
  }
  let current = null
  const failure = error => ({ ok: false, error })

  function publishCatalogItem(session, { name, type, tags, durationSeconds, coverReference, resourceReference }) {
    const item = { name, type, tags }
    if (durationSeconds) item.durationSeconds = durationSeconds
    let coverId
    if (readCover && coverReference) {
      coverId = registerReference(
        session, 'cover', session.covers, coverReference, session.retainedCovers,
        [session.coverCandidates, session.recentCandidateCovers],
      )
      if (coverId) {
        item.coverId = coverId
        session.coverCandidates.delete(coverId)
        session.coverCandidates.set(coverId, coverReference)
        if (session.coverCandidates.size > MAX_SESSION_RESOURCE_COVER_LINKS) {
          session.coverCandidates.delete(session.coverCandidates.keys().next().value)
        }
      }
    }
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

  function status() {
    const interfaces = privateInterfaces(getInterfaces).map(({ address, name }) => ({ address, name }))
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
    if (!current?.url || current.stopping) return failure('LAN_DISABLED')
    issueCode(current)
    return status()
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
    state.sessions.set(token, {
      address, expiresAt: now() + SESSION_TTL, referenceSalt: randomBytes(32),
      covers: new Map(), resources: new Map(),
      coverCandidates: new Map(), resourceCovers: new Map(), retainedCovers: new Map(),
      retainedResources: new Map(), retainedResourceCovers: new Map(),
      recentCandidates: new Map(), recentCandidateCovers: new Map(), recentCandidateCoversByResource: new Map(),
      recentAckMode, recentRevision: 0, recentSnapshotIds: [], media: new Set(),
    })
    return send(response, 200, {
      ok: true, token,
      ...(recentAckMode ? { serverCapabilities: [RECENT_HANDLES_CAPABILITY] } : {}),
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
    const resourceId = resourceRoute?.[1]
    const action = resourceRoute?.[2]
    const home = queryStart === -1 && route === '/api/home'
    const recent = queryStart === -1 && route === '/api/recent'
    if (!home && !recent && route !== '/api/library' && route !== '/api/unpair' && !coverId && !resourceId) {
      return send(response, 404, { error: 'NOT_FOUND' })
    }
    const methods = action === 'media' ? ['GET', 'HEAD']
      : action === 'favorite' ? ['PUT']
        : route === '/api/unpair' || recent ? ['POST'] : ['GET']
    if (!methods.includes(request.method)) return send(response, 405, { error: 'METHOD_NOT_ALLOWED' })

    pruneSessions(state)
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
    const session = state.sessions.get(token)
    if (!session || session.address !== address) return send(response, 401, { error: 'UNAUTHORIZED' })

    if (route === '/api/unpair') {
      revokeSession(state, token)
      return send(response, 200, { ok: true })
    }
    if (recent) return updateRecentReferences(state, token, session, request, response)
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
      })
    }
    if (coverId) {
      const reference = getCoverReference(session, coverId)
      if (!reference || !readCover) return send(response, 404, { error: 'NOT_FOUND' })
      const preview = await readCover(reference)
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
        const operation = new AbortController()
        const abort = () => operation.abort()
        const expiry = setTimeout(abort, Math.max(0, session.expiresAt - now()))
        expiry.unref()
        const abortBeforeFinish = () => {
          if (!response.writableFinished) abort()
        }
        response.once('close', abortBeforeFinish)
        session.media.add(operation)
        try {
          const handled = await serveMedia({ reference, request, response, signal: operation.signal })
          if (!handled && !response.headersSent && !response.destroyed) {
            if (!sessionIsActive(state, token, session)) return send(response, 401, { error: 'UNAUTHORIZED' })
            return send(response, 404, { error: 'NOT_FOUND' })
          }
        } finally {
          clearTimeout(expiry)
          response.removeListener('close', abortBeforeFinish)
          session.media.delete(operation)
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
      const { name, type, tags, description, websiteUrl } = resource
      if (session.recentAckMode) rememberRecentCandidate(session, resourceId, reference, cover)
      else retainResourceReference(session, resourceId, reference, cover)
      return send(response, 200, {
        name, type, tags, description, websiteUrl: type === 'website' ? websiteUrl : undefined,
        ...(typeof favorite === 'boolean' ? { favorite } : {}),
        ...(type === mediaKind && (mediaKind === 'audio' || mediaKind === 'video') ? { mediaKind } : {}),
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
    })
  }

  async function start(input) {
    const address = input?.address
    if (!isPrivateIPv4(address)) return failure('INTERFACE_UNAVAILABLE')
    if (current) {
      if (current.stopping || !current.url) return failure('LAN_BUSY')
      return current.adapter.address === address ? status() : failure('LAN_ALREADY_ENABLED')
    }
    const adapter = privateInterfaces(getInterfaces).find(entry => entry.address === address)
    if (!adapter) return failure('INTERFACE_UNAVAILABLE')

    let identity
    try {
      identity = createLanTlsIdentity(address)
    } catch {
      return failure('LAN_START_FAILED')
    }
    const state = {
      adapter, sessions: new Map(), failedAttempts: 0, code: null, stopping: false,
      fingerprint: identity.fingerprint,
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
          if (!response.headersSent) send(response, 503, { error: 'LAN_UNAVAILABLE' })
        })
      })
    } catch {
      identity.key.fill(0)
      return failure('LAN_START_FAILED')
    }
    identity.key.fill(0)
    state.server = server
    current = state
    server.maxConnections = 32
    state.opening = new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: address, port: 0 }, resolve)
    })

    try {
      await state.opening
      if (state.stopping) return failure('LAN_BUSY')
      state.host = address + ':' + server.address().port
      state.url = createLanPairingAddress(address, server.address().port, state.fingerprint)
      issueCode(state)
      return status()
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
        if (!state.server.listening) {
          resolve()
          return
        }
        state.server.close(resolve)
        state.server.closeAllConnections()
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
