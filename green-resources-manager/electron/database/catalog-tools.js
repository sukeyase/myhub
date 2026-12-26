'use strict'

const { randomUUID } = require('node:crypto')
const { extname } = require('node:path')
const { performance } = require('node:perf_hooks')
const { setImmediate: yieldToMain } = require('node:timers/promises')
const { scanOrdinary, scanOrdinaryCandidates, scanPrivate } = require('./catalog-scan')
const { createQueryIndex } = require('./catalog-query-index')
const {
  canonicalResourceIdentity, identityToTableName, TABLE_LEGACY_DEFAULT_TYPE, LEAF_IDENTITIES,
} = require('./resource-identity')
const { assertOrdinaryLibraryWrite } = require('./library-policy-repository')
const { assertOrdinaryTransferClear } = require('../private/library-transfer')
const { syncEntityTagsTx } = require('./tag-index-repository')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { LOCKABLE_FIELDS, readFieldLocks, setFieldLock } = require('./field-locks')
const {
  AVAILABILITY, record, fail, plainText, values, tagValues, dateOnly, progressValue, validateFilters, compileFilters, memoizeTagField,
} = require('./catalog-filters')

const READ_ACTIONS = new Set(['query', 'savedFilters', 'statistics'])
const WRITE_ACTIONS = new Set(['saveFilter', 'deleteFilter', 'batchTags', 'setLock', 'favorite'])
const SAFE_CODES = new Set([
  'INVALID_INPUT', 'PROFILE_CHANGED', 'RESOURCE_NOT_FOUND', 'FIELD_LOCKED',
  'PRIVATE_LOCKED', 'PRIVATE_BUSY', 'PRIVATE_STORAGE_ERROR', 'TRANSFER_PAUSED',
  'CATALOG_INVALID_INPUT',
])
const FILTER_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u
const POLICY_FIELDS = [
  'private', 'isPrivate', 'visibility', 'scope', 'libraryScope', 'libraryKind', 'libraryType', 'library',
  'contentRating', 'classification', 'adult', 'isAdult', 'rating', 'mode',
]
const SUMMARY_FILTERS = new Set(['resourceTypes', 'availability', 'favorite'])
const SLICED_ACTIONS = new Set(['query', 'statistics'])
const SLICE_MS = 8
const MAX_SLICE_BATCHES = 64
const CONTINUATION_MS = 30_000

function tablesIn(db) {
  return new Set(db.prepare("SELECT name FROM main.sqlite_schema WHERE type = 'table'").pluck().all())
}

function storedRecord(raw) {
  try {
    const value = JSON.parse(raw)
    return record(value) ? value : null
  } catch {
    return null
  }
}

function safeTagDisplay(raw) {
  const entry = canonicalizeTag(raw)
  return entry && plainText(entry.tagDisplay) ? entry.tagDisplay : null
}

function displayTags(tags, safeDisplay = safeTagDisplay) {
  if (!Array.isArray(tags)) return []
  const display = new Set()
  for (const tag of tags) {
    const safe = safeDisplay(tag)
    if (safe) display.add(safe)
  }
  return [...display]
}

function referenceId(value) {
  if (typeof value !== 'string') return false
  if (value.length > 0 && value.length <= 256 && !/[^A-Za-z0-9_-]/.test(value)) return true
  return plainText(value, 256) === value
}

function validateRef(ref, libraryId) {
  if (!record(ref) || !referenceId(ref.resourceId) ||
      typeof ref.resourceType !== 'string' || canonicalResourceIdentity(ref.resourceType) !== ref.resourceType) fail()
  if (ref.libraryId !== libraryId) fail('PROFILE_CHANGED')
  return { libraryId, resourceType: ref.resourceType, resourceId: ref.resourceId }
}

function valueOf(value) {
  // These values come directly from JSON; arrays cannot carry a value field.
  return value !== null && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
}

function normalizedDeclaration(declaration, libraryId) {
  const declaredId = valueOf(declaration.libraryId)
  if (declaredId !== undefined && declaredId !== libraryId) fail('PROFILE_CHANGED')
  // The transaction has already verified the database identity.
  let normalized
  for (const key of POLICY_FIELDS) {
    if (Object.hasOwn(declaration, key)) {
      normalized ??= {}
      normalized[key] = valueOf(declaration[key])
    }
  }
  return normalized
}

function ordinaryRowAllowed(db, libraryId, data) {
  try {
    const normalized = normalizedDeclaration(data, libraryId)
    const rawPolicy = valueOf(data.policy)
    const rawLibraryPolicy = valueOf(data.libraryPolicy)
    const policy = record(rawPolicy) ? normalizedDeclaration(rawPolicy, libraryId) : undefined
    const libraryPolicy = record(rawLibraryPolicy) ? normalizedDeclaration(rawLibraryPolicy, libraryId) : undefined
    if (normalized || policy || libraryPolicy) {
      assertOrdinaryLibraryWrite(db, { ...normalized, policy, libraryPolicy })
    }
    return true
  } catch (error) {
    if (error.bizCode === 'LIBRARY_POLICY_DENIED' || error.code === 'PROFILE_CHANGED') return false
    throw error
  }
}

function rowFromOrdinary(db, libraryId, table, id, jsonData, timestamp) {
  if (!referenceId(id)) return null
  const data = storedRecord(jsonData)
  if (!data) return null
  const rawType = valueOf(data.resourceType)
  const identity = canonicalResourceIdentity(
    rawType === '' ? TABLE_LEGACY_DEFAULT_TYPE[table] : rawType ?? TABLE_LEGACY_DEFAULT_TYPE[table]
  )
  if (!identity || identityToTableName(identity) !== table) return null
  if (!ordinaryRowAllowed(db, libraryId, data)) return null
  return { id, type: identity, table, data, timestamp }
}

function rowFromPrivate(row) {
  const data = storedRecord(row.metadata_json)
  if (!data || !referenceId(row.id) || !['general', 'adult'].includes(row.classification) ||
      canonicalResourceIdentity(row.resource_type) !== row.resource_type) return null
  const projected = data.transferVersion === 1
    ? data.projection?.[identityToTableName(row.resource_type)]?.rows?.find(item => item?.id === row.id)
    : null
  const original = projected ? storedRecord(projected.jsonData) : null
  const projectedTags = original && Array.isArray(data.projection?.resource_tags?.rows)
    ? data.projection.resource_tags.rows.filter(item =>
      item?.entityKind === 'resource' && item.resourceType === row.resource_type && item.resourceId === row.id
    ).map(item => item.tagDisplay) : []
  return {
    id: row.id, type: row.resource_type, data, displayName: row.display_name,
    classification: row.classification, storageMode: row.storage_mode, sourcePath: row.source_path,
    original, projectedTags, timestamp: projected?.timestamp,
    originalProgress: original ? data.projection?.media_playback_state?.rows?.find(
      item => item?.resourceType === row.resource_type && item.resourceId === row.id
    ) : null,
  }
}

function getValue(resource, key) {
  if (Object.hasOwn(resource.data, key)) return valueOf(resource.data[key])
  const original = valueOf(resource.original?.[key])
  if (key === 'tags' && resource.projectedTags?.length) {
    const tags = Array.isArray(original) ? original : []
    const byCanonical = new Set(tags.map(tag => canonicalizeTag(tag)?.tagCanonical))
    return [...tags, ...resource.projectedTags.filter(tag => !byCanonical.has(canonicalizeTag(tag)?.tagCanonical))]
  }
  return original
}

function sourcePathOf(resource) {
  if (Object.hasOwn(resource, 'sourcePath')) return resource.sourcePath
  const source = valueOf(resource.data.resourcePath)
  if (typeof source === 'string' && source.length) return source
  const file = valueOf(resource.data.filePath)
  return typeof file === 'string' ? file : ''
}

function setValue(resource, key, value) {
  const existing = resource.data[key]
  resource.data[key] = record(existing) && Object.hasOwn(existing, 'value') ? { ...existing, value } : value
}

function getResource(db, tables, scope, ref, storedKey) {
  const id = storedKey ?? ref.resourceId
  const idParameter = storedKey ? 'CAST(? AS TEXT)' : '?'
  let resource
  if (scope === 'private') {
    if (tables.has('private_resources')) {
      const row = db.prepare(`
        SELECT id, resource_type, classification, display_name, storage_mode, metadata_json, source_path
        FROM main.private_resources WHERE library_id = ? AND resource_type = ? AND id = ${idParameter}
        AND classification IN ('general', 'adult')
      `).get(ref.libraryId, ref.resourceType, id)
      if (row) resource = rowFromPrivate(row)
    }
  } else {
    const table = identityToTableName(ref.resourceType)
    if (tables.has(table)) {
      const row = db.prepare(`SELECT id, jsonData, timestamp FROM main."${table}" WHERE id = ${idParameter}`).get(id)
      if (row) resource = rowFromOrdinary(db, ref.libraryId, table, row.id, row.jsonData, row.timestamp)
    }
  }
  if (resource?.type !== ref.resourceType) fail('RESOURCE_NOT_FOUND')
  return resource
}

function resourceKey(type, id) {
  return type + '\0' + id
}

function progressRatio(position, duration, completed) {
  if (completed === 1) return 100
  if (Number.isFinite(position) && position >= 0 && Number.isFinite(duration) && duration > 0) {
    return Math.min(100, position / duration * 100)
  }
  return null
}

function createLookup(db, tables, scope, libraryId) {
  const health = tables.has('catalog_resource_health') && db.prepare(
    'SELECT 1 FROM main.catalog_resource_health WHERE library_id = ? LIMIT 1'
  ).pluck().get(libraryId) && db.prepare(
    'SELECT status, source_path FROM main.catalog_resource_health WHERE library_id = ? AND resource_type = ? AND resource_id = ?'
  )
  const interest = tables.has('catalog_interest') && db.prepare(
    'SELECT position, duration FROM main.catalog_interest WHERE libraryId = ? AND resourceType = ? AND resourceId = ? AND occurredAt IS NOT NULL'
  )
  const playback = scope === 'public' && tables.has('media_playback_state') && db.prepare(
    'SELECT positionMs, durationMs, completed FROM main.media_playback_state WHERE resourceType = ? AND resourceId = ? AND revision > 0'
  )

  return {
    availability(resource) {
      const row = health ? health.get(libraryId, resource.type, resource.id) : undefined
      return row && row.source_path === sourcePathOf(resource) && AVAILABILITY.has(row.status) ? row.status : 'unchecked'
    },
    progress(type, id) {
      const played = playback ? playback.get(type, id) : undefined
      const position = played && progressRatio(played.positionMs, played.durationMs, played.completed)
      if (position != null) return position
      const row = interest ? interest.get(libraryId, type, id) : undefined
      return row ? progressRatio(row.position, row.duration) : null
    },
  }
}

function isFavorite(resource) {
  const value = getValue(resource, 'isFavorite')
  return value === true || value === 1
}

const itemFields = {
  name: resource => plainText(resource.displayName) || plainText(getValue(resource, 'name')) ||
    plainText(getValue(resource, 'title')) || '',
  tags: (resource, _lookup, safeDisplay) => displayTags(getValue(resource, 'tags'), safeDisplay),
  authors: resource => [...new Set(['author', 'authors', 'artist', 'developer', 'developers']
    .flatMap(field => values(getValue(resource, field))))],
  series: resource => plainText(getValue(resource, 'series')) || plainText(getValue(resource, 'seriesName')),
  format(resource) {
    const explicit = plainText(getValue(resource, 'format'))
    if (explicit) return explicit
    const path = sourcePathOf(resource)
    const ext = typeof path === 'string' ? extname(path) : ''
    return /^\.[a-z0-9]{1,10}$/i.test(ext) ? ext.slice(1).toLowerCase() : null
  },
  source: resource => plainText(getValue(resource, 'sourceName')) || plainText(getValue(resource, 'source')) ||
    plainText(getValue(resource, 'provider')) || resource.storageMode || null,
  date: resource => [getValue(resource, 'addedDate'), resource.timestamp, getValue(resource, 'createdAt'), getValue(resource, 'date')]
    .map(dateOnly).find(Boolean) || null,
  progress(resource, lookup) {
    const { type, id, originalProgress } = resource
    const projected = originalProgress
      ? progressRatio(originalProgress.positionMs, originalProgress.durationMs, originalProgress.completed) : null
    return lookup.progress(type, id) ?? projected ??
      ['progress', 'readProgress', 'progressPercent'].map(field => getValue(resource, field)).find(progressValue) ?? null
  },
}

function toItem(resource, libraryId, lookup) {
  const { id, type } = resource
  const classification = resource.classification ?? (valueOf(resource.data.contentRating) === 'general' ? 'general' : null)
  return {
    ref: { libraryId, resourceType: type, resourceId: id },
    name: itemFields.name(resource),
    tags: itemFields.tags(resource),
    authors: itemFields.authors(resource),
    series: itemFields.series(resource),
    format: itemFields.format(resource),
    source: itemFields.source(resource),
    date: itemFields.date(resource),
    progress: itemFields.progress(resource, lookup),
    availability: lookup.availability(resource), favorite: isFavorite(resource), classification,
  }
}

function pageParameters(input) {
  const { page = 1, pageSize = 30 } = input
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) ||
      pageSize < 1 || pageSize > 100 || !Number.isSafeInteger(page * pageSize)) fail()
  return { page, pageSize }
}

function summarize(resource, lookup) {
  return { ref: { resourceType: resource.type }, availability: lookup.availability(resource), favorite: isFavorite(resource) }
}

function catalogRequest(input, scope) {
  const filters = validateFilters(input.filters)
  const keys = Object.keys(filters).filter(key => !Array.isArray(filters[key]) || filters[key].length)
  const detailed = keys.some(key => !SUMMARY_FILTERS.has(key))
  const statistical = input.action === 'statistics'
  const paging = statistical ? {} : pageParameters(input)
  const memoizeTags = detailed && scope === 'public'
  const safeDisplay = memoizeTags ? memoizeTagField(safeTagDisplay) : undefined
  return {
    detailed, statistical, paging, filters,
    match: keys.length ? compileFilters(filters, memoizeTags) : null,
    read: (key, resource, lookup) => itemFields[key](resource, lookup, safeDisplay),
    detailKey: detailed ? JSON.stringify(filters) : undefined,
    start: statistical ? 0 : (paging.page - 1) * paging.pageSize,
  }
}

function includeStatistics(output, summary, count = 1) {
  const { ref, favorite, availability } = summary
  const type = ref.resourceType
  output.total += count
  if (favorite) output.favorites += count
  output.byType[type] = (output.byType[type] || 0) + count
  output.byAvailability[availability] = (output.byAvailability[availability] || 0) + count
}

function newStatistics() {
  return { total: 0, favorites: 0, byType: {}, byAvailability: {} }
}

function storedKeyOf(row) {
  // A decoded replacement character can stand for invalid UTF-8 bytes. Keep
  // the original ID only in this case so rehydration targets the same row.
  return row.id.includes('�') ? row.scan_key : undefined
}

function* scanPublicCatalog(db, tables, libraryId, request, lookup, cache, preview, indexTags, candidates) {
  const { detailed, statistical, match, read, start, paging, filters } = request
  const types = detailed && filters.resourceTypes?.length ? new Set(filters.resourceTypes) : undefined
  const index = cache && createQueryIndex(indexTags)
  const fallback = statistical ? newStatistics() : { total: 0, refs: [] }
  if (preview) preview.refs = fallback.refs
  function visit(table, id, data, timestamp, key) {
    const resource = rowFromOrdinary(db, libraryId, table, id, data, timestamp)
    if (!resource || (types && !types.has(resource.type))) return
    const availability = lookup.availability(resource)
    const favorite = isFavorite(resource)
    const summary = match || statistical ? { ref: { resourceType: resource.type }, availability, favorite } : undefined
    const matched = !match || match(summary, read, resource, lookup)
    const storedKey = key !== undefined && id.includes('\uFFFD') ? key : undefined
    if (index && (!detailed || matched)) {
      index.add(resource.type, availability, favorite, id, storedKey, table, indexTags ? getValue(resource, 'tags') : undefined)
    }
    if (!matched) return
    if (statistical) {
      includeStatistics(fallback, summary)
    } else if (fallback.total++ >= start && fallback.refs.length < paging.pageSize) {
      fallback.refs.push({ resourceType: resource.type, resourceId: resource.id, storedKey })
    }
  }
  if (candidates) yield* scanOrdinaryCandidates(db, candidates, visit)
  else {
    // A detailed index contains only matches. A summary index still needs
    // every table, even when this request displays only one resource type.
    const compatible = types && new Set([...types].map(identityToTableName))
    yield* scanOrdinary(db, tables, visit, preview && (() => preview.enabled), compatible)
  }
  if (index) index.seal()
  return { result: fallback, index: index && index.usable() ? index : undefined }
}

// ID keysets use the existing primary key. The per-type counts reconstruct
// resource_type, id order without a SQL sort or storing every private match.
function* scanPrivateCatalog(db, tables, libraryId, request, lookup) {
  const { statistical, match, read, paging } = request
  const groups = new Map()
  function select(row) {
    const resource = rowFromPrivate(row)
    if (!resource) return null
    const summary = summarize(resource, lookup)
    return !match || match(summary, read, resource, lookup) ? summary : null
  }

  yield* scanPrivate(db, tables, libraryId, row => {
    const summary = select(row)
    if (!summary) return
    let group = groups.get(row.resource_type)
    if (!group) {
      group = { count: 0, buckets: new Map(), first: [] }
      groups.set(row.resource_type, group)
    }
    group.count += 1
    if (statistical) {
      const key = summary.availability + ':' + summary.favorite
      let bucket = group.buckets.get(key)
      if (!bucket) {
        bucket = { summary: {
          ref: { resourceType: row.resource_type }, availability: summary.availability, favorite: summary.favorite,
        }, count: 0 }
        group.buckets.set(key, bucket)
      }
      bucket.count += 1
    } else if (group.first.length < paging.pageSize) {
      group.first.push({ resourceId: row.id, storedKey: storedKeyOf(row) })
    }
  })

  const order = [...groups.keys()].sort()
  if (statistical) {
    const result = newStatistics()
    for (const type of order) {
      for (const { summary, count } of groups.get(type).buckets.values()) includeStatistics(result, summary, count)
    }
    return { result }
  }

  let total = 0
  const windows = new Map()
  for (const type of order) {
    const { count, first } = groups.get(type)
    const start = Math.max(0, request.start - total)
    const end = Math.min(count, request.start + paging.pageSize - total)
    if (start < end) windows.set(type, { start, end, seen: 0, ids: end <= first.length ? first.slice(start, end) : [] })
    total += count
  }
  const pending = new Map([...windows].filter(([, window]) => !window.ids.length))
  if (pending.size) {
    yield* scanPrivate(db, tables, libraryId, row => {
      const window = pending.get(row.resource_type)
      if (window && window.seen < window.end && select(row) && window.seen++ >= window.start) window.ids.push({ resourceId: row.id, storedKey: storedKeyOf(row) })
    })
  }
  const refs = [...windows].flatMap(([resourceType, window]) =>
    window.ids.map(ref => ({ ...ref, resourceType })))
  return { result: { total, refs } }
}

function hydratePage(db, tables, scope, libraryId, request, lookup, result) {
  if (request.statistical) return result
  const items = result.refs.map(({ storedKey, ...ref }) => {
    const resource = getResource(db, tables, scope, { libraryId, ...ref }, storedKey)
    const item = toItem(resource, libraryId, lookup)
    if (request.match && !request.match(item)) fail('PROFILE_CHANGED')
    const lockedFields = tables.has('catalog_field_locks')
      ? readFieldLocks(db, resource.type, resource.id).filter(field => LOCKABLE_FIELDS.includes(field)) : []
    return { ...item, lockedFields }
  })
  return { ...request.paging, total: result.total, items }
}

function readStamp(db) {
  const data = db.pragma('main.data_version', { simple: true })
  const schema = db.pragma('main.schema_version', { simple: true })
  const changes = db.prepare('SELECT total_changes()').safeIntegers().pluck().get()
  return { data, schema, changes }
}

function sameStamp(left, right) {
  return left?.data === right.data && left.schema === right.schema && left.changes === right.changes
}

function savedFilters(db, tables, input) {
  if (input.action === 'savedFilters') {
    if (!tables.has('catalog_saved_filters')) return { items: [] }
    const items = []
    for (const row of db.prepare('SELECT id, name, filters_json FROM main.catalog_saved_filters ORDER BY name, id').iterate()) {
      if (!FILTER_ID.test(row.id) || !plainText(row.name)) continue
      try {
        const filters = validateFilters(JSON.parse(row.filters_json))
        items.push({ id: row.id, name: row.name, filters })
      } catch {
        // A malformed definition is never exposed.
      }
    }
    return { items }
  }
  if (input.filterId !== undefined && (typeof input.filterId !== 'string' || !FILTER_ID.test(input.filterId))) fail()
  if (input.action === 'deleteFilter') {
    if (!input.filterId) fail()
    const deleted = tables.has('catalog_saved_filters') &&
      db.prepare('DELETE FROM main.catalog_saved_filters WHERE id = ?').run(input.filterId).changes === 1
    return { deleted }
  }
  const name = plainText(input.name, 80)
  if (!name) fail()
  const filters = validateFilters(input.filters)
  if (!tables.has('catalog_saved_filters')) {
    db.exec(`
      CREATE TABLE main.catalog_saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, filters_json TEXT NOT NULL)
    `)
  }
  const id = input.filterId || randomUUID()
  if (input.filterId) {
    const updated = db.prepare('UPDATE main.catalog_saved_filters SET name = ?, filters_json = ? WHERE id = ?')
      .run(name, JSON.stringify(filters), id)
    if (!updated.changes) fail('RESOURCE_NOT_FOUND')
  } else {
    db.prepare('INSERT INTO main.catalog_saved_filters VALUES (?, ?, ?)').run(id, name, JSON.stringify(filters))
  }
  return { filter: { id, name, filters } }
}

function writeMetadata(db, tables, scope, ref, resource, field) {
  const serialized = JSON.stringify(resource.data)
  if (scope === 'private') {
    const { changes } = db.prepare(`
      UPDATE main.private_resources SET metadata_json = ? WHERE library_id = ? AND resource_type = ? AND id = ?
      AND classification IN ('general', 'adult')
    `).run(serialized, ref.libraryId, ref.resourceType, ref.resourceId)
    if (changes !== 1) fail('RESOURCE_NOT_FOUND')
    return
  }
  const { changes } = db.prepare(`UPDATE main."${resource.table}" SET jsonData = ? WHERE id = ?`)
    .run(serialized, ref.resourceId)
  if (changes !== 1) fail('RESOURCE_NOT_FOUND')
  if (field === 'tags' && tables.has('resource_tags')) {
    syncEntityTagsTx(db, {
      entityKind: 'resource', resourceType: ref.resourceType, resourceId: ref.resourceId, tags: getValue(resource, 'tags'),
    })
  }
}

function applyTagChanges(existing, additions, removals) {
  const tags = Array.isArray(existing) ? existing : []
  const result = tags.filter(tag => !removals.has(canonicalizeTag(tag)?.tagCanonical))
  const canonical = new Set(result.map(tag => canonicalizeTag(tag)?.tagCanonical))
  for (const addition of additions) {
    const key = canonicalizeTag(addition).tagCanonical
    if (canonical.has(key)) continue
    result.push(addition)
    canonical.add(key)
  }
  return { tags: result, changed: tags.length !== result.length || tags.some((tag, index) => tag !== result[index]) }
}

function batchTags(db, tables, scope, libraryId, input) {
  if (!Array.isArray(input.refs) || input.refs.length < 1 || input.refs.length > 500) fail()
  const refs = new Map(input.refs.map(value => {
    const ref = validateRef(value, libraryId)
    return [resourceKey(ref.resourceType, ref.resourceId), ref]
  }))
  const additions = tagValues(input.addTags)
  const removals = new Set(tagValues(input.removeTags).map(tag => canonicalizeTag(tag).tagCanonical))
  if ((!additions.length && !removals.size) || additions.some(tag => removals.has(canonicalizeTag(tag).tagCanonical))) fail()
  let changed = 0
  for (const ref of refs.values()) {
    const resource = getResource(db, tables, scope, ref)
    const tags = applyTagChanges(getValue(resource, 'tags'), additions, removals)
    if (!tags.changed) continue
    if (readFieldLocks(db, ref.resourceType, ref.resourceId).includes('tags')) fail('FIELD_LOCKED')
    setValue(resource, 'tags', tags.tags)
    writeMetadata(db, tables, scope, ref, resource, 'tags')
    changed += 1
  }
  return { changed }
}

function verifyCatalogDatabase(db, tables, scope, libraryId) {
  const version = db.pragma('main.user_version', { simple: true })
  if (scope === 'private') {
    if (version !== 1 || !tables.has('private_library') || tables.has('media_playback_library') ||
        db.prepare('SELECT library_id FROM main.private_library WHERE singleton = 1').pluck().get() !== libraryId) {
      fail('PROFILE_CHANGED')
    }
    if (tables.has('private_transfer_journal') &&
        db.prepare("SELECT 1 FROM main.private_transfer_journal WHERE phase <> 'done' LIMIT 1").get()) {
      fail('TRANSFER_PAUSED')
    }
  } else {
    if (version !== 8 || !tables.has('media_playback_library') || !tables.has('library_policy') ||
        tables.has('private_library') ||
        db.prepare('SELECT libraryId FROM main.media_playback_library WHERE singleton = 1').pluck().get() !== libraryId) {
      fail('PROFILE_CHANGED')
    }
    const state = db.prepare('SELECT reviewState FROM main.library_policy WHERE singleton = 1').pluck().get()
    if (!['completed', 'skipped'].includes(state)) fail('PROFILE_CHANGED')
    assertOrdinaryTransferClear(db)
  }
}

function createCatalogTools({ withDatabase, withQueryDatabase = withDatabase, libraryId, scope, assertCurrent } = {}) {
  if (!referenceId(libraryId) || !['public', 'private'].includes(scope) ||
      typeof withDatabase !== 'function' || typeof withQueryDatabase !== 'function' || typeof assertCurrent !== 'function') fail()

  let disposed = false
  let indexes = new WeakMap()
  let latestConnection
  let continuation

  function clearContinuation() {
    if (!continuation) return
    clearTimeout(continuation.timer)
    continuation = undefined
  }

  function checkCurrent() {
    if (disposed) fail('PROFILE_CHANGED')
    try {
      assertCurrent()
    } catch {
      fail('PROFILE_CHANGED')
    }
  }

  function dispose() {
    disposed = true
    clearContinuation()
    indexes = new WeakMap()
    latestConnection = undefined
  }

  function rejection(error) {
    if (error?.code !== 'CATALOG_INVALID_INPUT') indexes = new WeakMap()
    return { ok: false, code: SAFE_CODES.has(error?.code) ? error.code : 'DATABASE_ERROR' }
  }

  function checkInput(input) {
    if (input.libraryId !== libraryId) fail('PROFILE_CHANGED')
    checkCurrent()
  }

  function prepareQuery(input, progressive = false) {
    checkInput(input)
    const request = catalogRequest(input, scope)
    const preview = progressive && request.paging.page === 1 ? { enabled: true } : undefined
    let connection
    let stamp
    let operation
    let completed
    let publishIndex
    let indexState

    function readSlice(db, validateSlice, segmented, verifyOnly) {
      const outer = db.inTransaction
      if ((outer && segmented) || (connection && connection !== db)) fail('PROFILE_CHANGED')
      connection = db

      const run = db.transaction(() => {
        checkCurrent()
        const current = readStamp(db)
        validateSlice?.()
        const tables = tablesIn(db)
        verifyCatalogDatabase(db, tables, scope, libraryId)
        if (stamp && !sameStamp(stamp, current)) fail('PROFILE_CHANGED')
        stamp = current
        if (verifyOnly) return

        if (!operation) {
          const cache = scope === 'public' && !outer
          if (cache) {
            if (latestConnection?.deref() !== db) {
              indexes = new WeakMap()
              latestConnection = new WeakRef(db)
            }
            indexState = indexes.get(db)
            if (!sameStamp(indexState?.stamp, stamp)) {
              indexState = { stamp }
              indexes.set(db, indexState)
            }
          }

          const entry = request.detailed
            ? indexState?.detail?.key === request.detailKey && indexState.detail.index
            : indexState?.summary
          const lookup = createLookup(db, tables, scope, libraryId)
          const indexed = entry && entry.select(
            request.detailed ? null : request.match, request.statistical, request.start, request.paging.pageSize
          )
          if (indexed) {
            completed = hydratePage(db, tables, scope, libraryId, request, lookup, indexed)
            return true
          }
          operation = scope === 'public'
            ? scanPublicCatalog(db, tables, libraryId, request, lookup, cache, preview,
              segmented && !request.detailed, request.detailed && indexState?.summary?.candidates(request.filters))
            : scanPrivateCatalog(db, tables, libraryId, request, lookup)
        }

        // Reserve the scan budget after mandatory checks. Otherwise a slow
        // validator makes every slice fetch just one batch and repeat the checks.
        const deadline = segmented ? performance.now() + SLICE_MS : Infinity
        let remainingBatches = segmented ? MAX_SLICE_BATCHES : Infinity
        while (true) {
          const step = operation.next()
          if (step.done) {
            publishIndex = step.value.index
            completed = hydratePage(db, tables, scope, libraryId, request,
              createLookup(db, tables, scope, libraryId), step.value.result)
            return true
          }
          if (--remainingBatches > 0 && performance.now() < deadline) continue
          if (step.value && preview?.enabled && preview.refs.length === request.paging.pageSize) {
            preview.enabled = false
            const { items } = hydratePage(db, tables, scope, libraryId, request,
              createLookup(db, tables, scope, libraryId), { refs: preview.refs })
            return { partial: true, ...request.paging, items }
          }
          return false
        }
      })
      const done = run.deferred()
      if (!segmented && !verifyOnly && !outer) {
        db.transaction(() => {
          checkCurrent()
          if (!sameStamp(stamp, readStamp(db))) fail('PROFILE_CHANGED')
          validateSlice?.()
          verifyCatalogDatabase(db, tablesIn(db), scope, libraryId)
        }).deferred()
      }
      return done
    }

    function slice(segmented, verifyOnly = false) {
      checkCurrent()
      let failureCode
      const done = withQueryDatabase((db, validateSlice) => {
        try {
          return readSlice(db, validateSlice, segmented, verifyOnly)
        } catch (error) {
          // Only private storage needs codes carried across its callback.
          // The ordinary host closes the read connection on failed validation.
          if (scope !== 'private' || !SAFE_CODES.has(error?.code)) throw error
          failureCode = error.code
          return false
        }
      })
      if (failureCode) fail(failureCode)
      return done
    }

    function finish(segmented) {
      // A fresh transaction sees commits that landed during a WAL snapshot.
      if (segmented) slice(false, true)
      checkCurrent()
      if (publishIndex && indexes.get(connection) === indexState) {
        if (request.detailed) indexState.detail = { key: request.detailKey, index: publishIndex }
        else indexState.summary = publishIndex
      }
      return { ok: true, ...completed }
    }

    return { slice, finish }
  }

  function execute(input) {
    if (!record(input) || (!READ_ACTIONS.has(input.action) && !WRITE_ACTIONS.has(input.action))) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    try {
      if (SLICED_ACTIONS.has(input.action)) {
        if (input.action === 'query') {
          if (Object.hasOwn(input, 'continuationId')) fail('CATALOG_INVALID_INPUT')
          clearContinuation()
        }
        const query = prepareQuery(input)
        query.slice(false)
        return query.finish()
      }
      checkInput(input)
      return withDatabase(db => {
        const run = db.transaction(() => {
          checkCurrent()
          const tables = tablesIn(db)
          verifyCatalogDatabase(db, tables, scope, libraryId)

          let output
          switch (input.action) {
            case 'savedFilters':
            case 'saveFilter':
            case 'deleteFilter':
              output = savedFilters(db, tables, input)
              break
            case 'batchTags':
              output = batchTags(db, tables, scope, libraryId, input)
              break
            case 'setLock': {
              if (!LOCKABLE_FIELDS.includes(input.field) || typeof input.locked !== 'boolean') fail()
              const ref = validateRef(input.ref, libraryId)
              getResource(db, tables, scope, ref)
              setFieldLock(db, ref.resourceType, ref.resourceId, input.field, input.locked)
              output = { lockedFields: readFieldLocks(db, ref.resourceType, ref.resourceId) }
              break
            }
            case 'favorite': {
              if (scope !== 'private' || typeof input.favorite !== 'boolean') fail()
              const ref = validateRef(input.ref, libraryId)
              if (!LEAF_IDENTITIES.has(ref.resourceType)) fail()
              const resource = getResource(db, tables, scope, ref)
              setValue(resource, 'isFavorite', input.favorite)
              writeMetadata(db, tables, scope, ref, resource, 'isFavorite')
              output = { favorite: input.favorite }
              break
            }
          }
          checkCurrent()
          return { ok: true, ...output }
        })
        return READ_ACTIONS.has(input.action) ? run.deferred() : run.immediate()
      })
    } catch (error) {
      return rejection(error)
    }
  }

  async function executeAsync(input, ownsQuery = () => true) {
    if (!record(input) || !SLICED_ACTIONS.has(input.action)) return execute(input)
    try {
      let query
      if (Object.hasOwn(input, 'continuationId')) {
        checkInput(input)
        if (input.action !== 'query' || Object.keys(input).length !== 3 || !continuation ||
            input.continuationId !== continuation.id) fail('CATALOG_INVALID_INPUT')
        const { expires, query: paused } = continuation
        clearContinuation()
        if (performance.now() >= expires) fail('CATALOG_INVALID_INPUT')
        query = paused
      } else {
        if (input.action === 'query') clearContinuation()
        query = prepareQuery(input, scope === 'public' && input.action === 'query' && input.progressive === true)
      }
      let result
      do {
        if (!ownsQuery()) fail('CATALOG_INVALID_INPUT')
        result = query.slice(true)
        if (!result) await yieldToMain()
      } while (!result)
      if (result.partial) {
        query.slice(false, true)
        checkCurrent()
        const id = randomUUID()
        const expires = performance.now() + CONTINUATION_MS
        const timer = setTimeout(clearContinuation, CONTINUATION_MS)
        timer.unref()
        continuation = { id, expires, query, timer }
        return { ok: true, ...result, continuationId: id }
      }
      return query.finish(true)
    } catch (error) {
      return rejection(error)
    }
  }

  return { execute, executeAsync, dispose }
}

module.exports = { createCatalogTools }
