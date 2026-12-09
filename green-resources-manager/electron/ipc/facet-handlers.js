'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { readDisguiseMode } = require('../lan/lan-cover')
const { LEAF_IDENTITIES, CONTAINER_IDENTITIES } = require('../database/resource-identity')

const KINDS = new Set(['tag', 'character', 'creator', 'series'])
const SORTS = new Set(['name', 'updated', 'added'])
const RESOURCE_TYPES = new Set([...LEAF_IDENTITIES, ...CONTAINER_IDENTITIES, 'mediaGroup'])
const ACCEPTED_ERRORS = new Set(['INVALID_INPUT', 'NOT_FOUND'])

const failure = error => ({ success: false, error })
const hasShape = (input, fields) => input && typeof input === 'object' &&
  !Array.isArray(input) && Object.keys(input).every(key => Object.hasOwn(fields, key))
const isText = (value, limit) => typeof value === 'string' && value.length <= limit && !value.includes('\0')
const nonEmptyText = (value, limit) => isText(value, limit) && value.trim().length > 0
const listOf = validate => value => Array.isArray(value) && value.length <= 32 &&
  [...value].every(validate)
const kind = value => KINDS.has(value)
const facetValue = value => nonEmptyText(value, 256)
const referenceFields = { dimension: kind, canonical: facetValue }
const refs = listOf(value => hasShape(value, referenceFields) && kind(value.dimension) && facetValue(value.canonical))
const filters = {
  offset: value => Number.isSafeInteger(value) && value >= 0,
  limit: value => Number.isInteger(value) && value > 0 && value <= 100,
}

function validated(input, fields, required) {
  if (!hasShape(input, fields)) return null
  if (required.some(key => !Object.hasOwn(input, key))) return null
  if (!Object.entries(input).every(([key, value]) => value === undefined
    ? !required.includes(key)
    : fields[key](value))) return null
  return input
}

function resourceProjection(row, disguise) {
  if (disguise) return { name: '••••', masked: true }
  const { entityKind, resourceType, resourceId, id, name } = row
  const { description, updatedAt, addedAt, pageId, coverPath, resourcePath, isFavorite } = row
  const { actors, author, creator, creatorName, series, duration, pagesCount } = row
  const { tags, developers, artist } = row
  return {
    entityKind, resourceType, resourceId, id, name, description, updatedAt, addedAt, pageId, coverPath, resourcePath,
    isFavorite, storageBinding: bindingProjection(row.storageBinding),
    actors, author, creator, creatorName, series, duration, pagesCount, tags, developers, artist,
  }
}

function bindingProjection(binding) {
  if (!binding || typeof binding !== 'object') return undefined
  const {
    version, stableId, identitySource, identityReliable, relativePath, entryKind,
    originalDriveLetter, volumeLabelHint, createdAt, updatedAt,
  } = binding
  return {
    version, stableId, identitySource, identityReliable, relativePath, entryKind,
    originalDriveLetter, volumeLabelHint, createdAt, updatedAt,
  }
}

function summaryProjection(row) {
  const {
    dimension, canonical, display, resourceCount, countsByType, dossierId,
    pinned, sampleResources, related, customCoverPath,
  } = row
  return {
    dimension, canonical, display, resourceCount, countsByType, dossierId, pinned, customCoverPath,
    sampleResources: sampleResources.map(sample => resourceProjection(sample, false)),
    related: related.map(({ dimension, canonical, display, resourceCount }) => ({
      dimension, canonical, display, resourceCount,
    })),
  }
}

function registerFacetIpcHandlers(ipcMain, {
  resolveDatabasePath,
  openDatabase = file => new (require('better-sqlite3'))(file, { fileMustExist: true }),
  repository = require('../database/facet-index-repository'),
}) {
  const register = (channel, fields, required, operation, projection) => {
    secureHandle(ipcMain, channel, (_event, input) => {
      const request = validated(input === undefined ? {} : input, fields, required)
      if (!request) return failure('INVALID_INPUT')
      let database
      try {
        database = openDatabase(resolveDatabasePath())
      } catch {
        return failure('SOURCE_UNAVAILABLE')
      }
      try {
        const disguise = readDisguiseMode(database) !== false
        if (disguise && !projection) return failure('DISGUISE_ACTIVE')
        if (disguise && (projection === summaryProjection || request.include?.length || request.exclude?.length)) {
          return { success: true, items: [], total: 0 }
        }
        const result = repository[operation](database, request, { disguise })
        if (!result.ok) return failure(ACCEPTED_ERRORS.has(result.code) ? result.code : 'FACETS_UNAVAILABLE')
        if (!projection) return { success: true }
        return {
          success: true,
          items: result.items.map(row => projection(row, disguise)),
          total: result.total,
        }
      } catch {
        return failure('FACETS_UNAVAILABLE')
      } finally {
        try { database.close() } catch {}
      }
    }, { allowedRoles: ['main'], deny: () => failure('UNAUTHORIZED') })
  }
  register('facets:listSummary', {
    ...filters, dimension: kind, query: value => isText(value, 256),
    sortBy: value => value === 'count' || value === 'recent' || value === 'name',
  }, [], 'listSummary', summaryProjection)
  register('facets:queryResources', {
    ...filters, include: refs, exclude: refs, sortBy: value => SORTS.has(value),
    keyword: value => isText(value, 256),
    resourceTypes: listOf(value => RESOURCE_TYPES.has(value)),
  }, [], 'queryResources', resourceProjection)
  register('facets:reclassify', {
    ...referenceFields, dimension: value => value === 'tag', targetDimension: kind,
  }, ['dimension', 'canonical', 'targetDimension'], 'reclassify')
  register('facets:pin', {
    ...referenceFields, pinned: value => typeof value === 'boolean',
  }, ['dimension', 'canonical', 'pinned'], 'pin')
}

module.exports = { registerFacetIpcHandlers }
