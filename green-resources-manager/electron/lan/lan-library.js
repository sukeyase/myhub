const { identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { COVER_FIELDS } = require('../utils/folder-cover-cache')
const { LAN_RESOURCE_TYPES, projectCatalogItem, readLanThemePack, selectCatalogTable } = require('./lan-catalog')
const { hasSavedCoverHint, hasOriginalImageHint } = require('./lan-cover')
const { FAVORITE_FILTER_SQL } = require('./lan-favorites')
const path = require('node:path')

const PAGE_SIZE = 24

const coverHintFields = [...COVER_FIELDS, 'favicon', 'resourcePath']
// Only a small prefix of each possible source is needed for a hint. Full image
// data and file access are deferred until a paired device requests the cover.
const coverHintSql = coverHintFields.map(field => {
  const key = '$.' + field
  return "substr(CASE json_type(jsonData, '" + key + "') WHEN 'object' THEN json_extract(jsonData, '" +
    key + ".value') ELSE json_extract(jsonData, '" + key + "') END, 1, 4097) AS " + field
}).join(', ')

// Durations are stored in seconds as a number or a resource field's value.
const durationSql = `CASE WHEN type IN ('audio', 'video') THEN CASE
  WHEN json_type(jsonData, '$.duration') IN ('integer', 'real') THEN json_extract(jsonData, '$.duration')
  WHEN json_type(jsonData, '$.duration.value') IN ('integer', 'real') THEN json_extract(jsonData, '$.duration.value')
END END AS duration`

function createLanLibraryReader({
  Database,
  resolveDatabasePath,
  includeCoverReferences = false,
  includeResourceReferences = false,
}) {
  return function readLanLibrary({ type, query, page, favoriteOnly = false }) {
    if (type && !LAN_RESOURCE_TYPES.has(type)) throw new Error('INVALID_RESOURCE_TYPE')
    const databasePath = resolveDatabasePath()
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const tables = type ? [identityToTableName(type)] : [...RESOURCE_TABLES]
      const from = ' FROM (' + tables.map(selectCatalogTable).join(' UNION ALL ') + ') WHERE type IS NOT NULL' +
        " AND typeof(name) = 'text' AND length(trim(name)) > 0" +
        " AND (@type = '' OR type = @type) AND (@query = '' OR instr(lower(name), lower(@query)) > 0)" +
        (favoriteOnly ? FAVORITE_FILTER_SQL : '')
      const filters = { type, query }
      return database.transaction(() => {
        const { total } = database.prepare('SELECT COUNT(*) AS total' + from).get(filters)
        const pageQuery = 'SELECT name, type, tags, id, jsonData' + from +
          ' ORDER BY name COLLATE NOCASE, type, id LIMIT @limit OFFSET @offset'
        const rows = database.prepare(
          'SELECT name, type, tags, id, ' + durationSql + (includeCoverReferences ? ', ' + coverHintSql : '') +
            ' FROM (' + pageQuery + ')',
        ).all({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
        const root = path.dirname(databasePath)
        return {
          items: rows.map(row => {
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
            const hasCover = coverFields.some(field => hasSavedCoverHint(row[field], root)) ||
              (row.type === 'singleImage' && hasOriginalImageHint(row.resourcePath))
            if (hasCover) item.coverReference = reference
            return item
          }),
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

module.exports = { createLanLibraryReader, LAN_RESOURCE_TYPES, PAGE_SIZE }
