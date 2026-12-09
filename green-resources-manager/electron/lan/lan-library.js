const { identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { COVER_FIELDS } = require('../utils/folder-cover-cache')
const { canonicalizeTag } = require('../utils/tag-normalization')
const {
  LAN_RESOURCE_TYPES, hasCatalogTagIndex, catalogTagCanonicalIndex,
  projectCatalogItem, readLanThemePack, selectCatalogTable,
  visibleCatalogFrom, VISIBLE_CATALOG_RESOURCE,
} = require('./lan-catalog')
const { readLanCategory, categoryScope, hasIndexedCategoryMembers } = require('./lan-categories')
const {
  hasSavedCoverHint,
  hasOriginalImageHint,
  hasLocalPreviewHint,
  hasExplicitCoverValue,
  readDisguiseMode,
} = require('./lan-cover')
const { FAVORITE_FILTER_SQL } = require('./lan-favorites')
const path = require('node:path')

const PAGE_SIZE = 24

const coverHintFields = [...COVER_FIELDS, 'favicon']
// Only a small prefix of each possible source is needed for a hint. Full image
// data and file access are deferred until a paired device requests the cover.
const coverHintSql = coverHintFields.map(field => {
  const key = '$.' + field
  return "substr(CASE json_type(jsonData, '" + key + "') WHEN 'object' THEN json_extract(jsonData, '" +
    key + ".value') ELSE json_extract(jsonData, '" + key + "') END, 1, 4097) AS " + field
}).join(', ')

const resourcePreviewHintSql = [
  "substr(CASE WHEN json_valid(jsonData) THEN CASE json_type(jsonData, '$.resourcePath') " +
    "WHEN 'object' THEN json_extract(jsonData, '$.resourcePath.value') " +
    "ELSE json_extract(jsonData, '$.resourcePath') END END, 1, 32769) AS resourcePath",
  "substr(CASE WHEN json_valid(jsonData) AND json_type(jsonData, '$.storageBinding') = 'object' " +
    "THEN json_extract(jsonData, '$.storageBinding') END, 1, 8193) AS storageBinding",
].join(', ')

// Durations are stored in seconds as a number or a resource field's value.
const durationSql = `CASE WHEN type IN ('audio', 'video') THEN CASE
  WHEN json_type(jsonData, '$.duration') IN ('integer', 'real') THEN json_extract(jsonData, '$.duration')
  WHEN json_type(jsonData, '$.duration.value') IN ('integer', 'real') THEN json_extract(jsonData, '$.duration.value')
END END AS duration`

const listColumns = 'name, type, tags, id, ' + durationSql

function tagFilter(database) {
  if (hasCatalogTagIndex(database)) {
    return " AND EXISTS (SELECT 1 FROM resource_tags WHERE entityKind = 'resource' AND " +
      'resourceType = catalog.type AND resourceId = catalog.id AND tagCanonical = @tag)'
  }
  database.function('lan_canonical_tag', { deterministic: true }, value => canonicalizeTag(value)?.tagCanonical ?? null)
  return " AND EXISTS (SELECT 1 FROM json_each(catalog.tags) " +
    "WHERE json_each.type = 'text' AND lan_canonical_tag(json_each.value) = @tag)"
}

function projectLibraryRow(row, databasePath, includeCoverReferences, includeResourceReferences, automaticCoversAllowed = false) {
  const item = projectCatalogItem(row)
  const seconds = Math.floor(row.duration)
  if (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 2147483647) {
    item.durationSeconds = seconds
  }
  const reference = { id: row.id, type: row.type, databasePath }
  if (includeResourceReferences && typeof row.id === 'string' && row.id) {
    item.resourceReference = reference
  }
  if (!includeCoverReferences) return item
  const coverFields = row.type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
  const root = path.dirname(databasePath)
  const hasManualCover = coverFields.some(field => hasSavedCoverHint(row[field], root))
  const hasAutomaticCover = automaticCoversAllowed && !hasExplicitCoverValue(row, row.type) &&
    ((row.type === 'singleImage' && hasOriginalImageHint(row.resourcePath)) ||
      hasLocalPreviewHint(row.resourcePath, row.storageBinding))
  const hasCover = hasManualCover || hasAutomaticCover
  if (hasCover) item.coverReference = reference
  return item
}

function readRankedCatalogItems(database, databasePath, hits) {
  const automaticCoversAllowed = readDisguiseMode(database) === false
  const rowsByTable = new Map()
  const rows = []
  for (const hit of hits) {
    const table = identityToTableName(hit.resourceType)
    if (!table) continue
    let select = rowsByTable.get(table)
    if (!select) {
      select = database.prepare('SELECT ' + listColumns + ', ' + coverHintSql +
        ', ' + resourcePreviewHintSql +
        ' FROM (' + selectCatalogTable(table) + ') WHERE id = ? AND type = ? AND ' + VISIBLE_CATALOG_RESOURCE)
      rowsByTable.set(table, select)
    }
    const row = select.get(hit.resourceId, hit.resourceType)
    if (row) rows.push(projectLibraryRow(row, databasePath, true, true, automaticCoversAllowed))
  }
  return rows
}

function createLanLibraryReader({
  Database,
  resolveDatabasePath,
  includeCoverReferences = false,
  includeResourceReferences = false,
}) {
  return function readLanLibrary({ type, query, page, favoriteOnly = false, tag, category }) {
    if (type && !LAN_RESOURCE_TYPES.has(type)) throw new Error('INVALID_RESOURCE_TYPE')
    const normalizedTag = tag === undefined ? undefined : canonicalizeTag(tag)
    if (normalizedTag === null) throw new Error('INVALID_TAG')
    const databasePath = resolveDatabasePath()
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const tables = type ? [identityToTableName(type)] : [...RESOURCE_TABLES]
      return database.transaction(() => {
        const automaticCoversAllowed = includeCoverReferences && readDisguiseMode(database) === false
        const scopedCategory = category === undefined ? null : readLanCategory(database, category)
        if (category !== undefined && !scopedCategory) return null
        const tagIndex = normalizedTag ? catalogTagCanonicalIndex(database) : null
        const candidateScope = {
          ...(normalizedTag && tagIndex
            ? { tagCanonical: normalizedTag.tagCanonical, tagCanonicalIndex: tagIndex } : {}),
          ...(scopedCategory?.kind === 'custom' && hasIndexedCategoryMembers(database)
            ? { categoryId: category } : {}),
        }
        const from = visibleCatalogFrom(tables, candidateScope) +
          " AND (@type = '' OR type = @type) AND (@query = '' OR instr(lower(name), lower(@query)) > 0)" +
          (favoriteOnly ? FAVORITE_FILTER_SQL : '') + (normalizedTag ? tagFilter(database) : '') +
          (scopedCategory ? categoryScope(database, scopedCategory) : '')
        const filters = {
          type, query,
          ...(normalizedTag ? { tag: normalizedTag.tagCanonical } : {}),
          ...(scopedCategory?.kind === 'custom' ? { category } : {}),
        }
        const { total } = database.prepare('SELECT COUNT(*) AS total' + from).get(filters)
        const pageQuery = 'SELECT name, type, tags, id, jsonData' + from +
          ' ORDER BY name COLLATE NOCASE, type, id LIMIT @limit OFFSET @offset'
        const rows = database.prepare(
          'SELECT ' + listColumns + (includeCoverReferences ? ', ' + coverHintSql + ', ' + resourcePreviewHintSql : '') +
            ' FROM (' + pageQuery + ')',
        ).all({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
        return {
          items: rows.map(row => projectLibraryRow(
            row, databasePath, includeCoverReferences, includeResourceReferences, automaticCoversAllowed,
          )),
          total,
          page,
          pageSize: PAGE_SIZE,
          ...(includeResourceReferences ? { themePack: readLanThemePack(database) } : {}),
        }
      })()
    } finally {
      database.close()
    }
  }
}

// Read one canonical catalog item through the same bounded metadata and cover
// hint projection used by library pages, so playback recents can reuse saved
// covers without returning a local path to a paired client.
function createLanCatalogItemReader({ Database, resolveDatabasePath }) {
  return function readLanCatalogItem(reference) {
    const type = reference?.type
    const table = LAN_RESOURCE_TYPES.has(type) ? identityToTableName(type) : null
    const activePath = resolveDatabasePath()
    if (!table || typeof reference.id !== 'string' || !reference.id ||
        typeof reference.databasePath !== 'string' || reference.databasePath !== activePath) return null
    const database = new Database(activePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const row = database.prepare(
        'SELECT ' + listColumns + ', ' + coverHintSql + ', ' + resourcePreviewHintSql +
          ' FROM (' + selectCatalogTable(table) + ')' +
          ' WHERE id = ? AND type = ? AND ' + VISIBLE_CATALOG_RESOURCE,
      ).get(reference.id, type)
      return row ? projectLibraryRow(
        row, activePath, true, true, readDisguiseMode(database) === false,
      ) : null
    } finally {
      database.close()
    }
  }
}

module.exports = {
  createLanLibraryReader, createLanCatalogItemReader, LAN_RESOURCE_TYPES, PAGE_SIZE, readRankedCatalogItems,
}
