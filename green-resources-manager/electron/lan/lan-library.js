const {
  IDENTITY_ALIAS_MAP,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { COVER_FIELDS } = require('../utils/folder-cover-cache')
const { hasSavedCoverHint, hasOriginalImageHint } = require('./lan-cover')
const path = require('node:path')

const PAGE_SIZE = 24
const LAN_RESOURCE_TYPES = new Set(Object.values(IDENTITY_ALIAS_MAP))

// Interpolated identifiers and aliases exclusively come from the existing resource registry.
function selectTable(table) {
  const cases = Object.entries(IDENTITY_ALIAS_MAP)
    .filter(([, type]) => identityToTableName(type) === table)
    .map(([alias, type]) => "WHEN '" + alias + "' THEN '" + type + "'")
    .join(' ')
  const defaultType = canonicalResourceIdentity(TABLE_LEGACY_DEFAULT_TYPE[table])
  const value = field => "CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$." + field + "') END"
  return "SELECT id, " + value('name') + " AS name, " + value('tags') + " AS tags, " +
    "CASE coalesce(" + value('resourceType') + ", '" + defaultType + "') " + cases +
    " END AS type, jsonData FROM \"" + table + "\""
}

const coverHintFields = [...COVER_FIELDS, 'favicon', 'resourcePath']
// Only a small prefix of each possible source is needed for a hint. Full image
// data and file access are deferred until a paired device requests the cover.
const coverHintSql = coverHintFields.map(field => {
  const key = '$.' + field
  return "substr(CASE json_type(jsonData, '" + key + "') WHEN 'object' THEN json_extract(jsonData, '" +
    key + ".value') ELSE json_extract(jsonData, '" + key + "') END, 1, 4097) AS " + field
}).join(', ')

function readTags(tagsJson) {
  if (typeof tagsJson !== 'string') return []
  try {
    const tags = JSON.parse(tagsJson)
    return Array.isArray(tags)
      ? tags.filter(tag => typeof tag === 'string').slice(0, 12).map(tag => tag.slice(0, 80))
      : []
  } catch {
    return []
  }
}

function createLanLibraryReader({ Database, resolveDatabasePath, includeCoverReferences = false }) {
  return function readLanLibrary({ type, query, page }) {
    if (type && !LAN_RESOURCE_TYPES.has(type)) throw new Error('INVALID_RESOURCE_TYPE')
    const databasePath = resolveDatabasePath()
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const tables = type ? [identityToTableName(type)] : [...RESOURCE_TABLES]
      const from = ' FROM (' + tables.map(selectTable).join(' UNION ALL ') + ') WHERE type IS NOT NULL' +
        " AND typeof(name) = 'text' AND length(trim(name)) > 0" +
        " AND (@type = '' OR type = @type) AND (@query = '' OR instr(lower(name), lower(@query)) > 0)"
      const filters = { type, query }
      return database.transaction(() => {
        const { total } = database.prepare('SELECT COUNT(*) AS total' + from).get(filters)
        const pageQuery = 'SELECT name, type, tags, id, jsonData' + from +
          ' ORDER BY name COLLATE NOCASE, type, id LIMIT @limit OFFSET @offset'
        const rows = database.prepare(
          'SELECT name, type, tags, id' + (includeCoverReferences ? ', ' + coverHintSql : '') +
            ' FROM (' + pageQuery + ')',
        ).all({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
        const root = path.dirname(databasePath)
        return {
          items: rows.map(row => {
            const item = { name: row.name.slice(0, 180), type: row.type, tags: readTags(row.tags) }
            if (!includeCoverReferences) return item
            const coverFields = row.type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
            const hasCover = coverFields.some(field => hasSavedCoverHint(row[field], root)) ||
              (row.type === 'singleImage' && hasOriginalImageHint(row.resourcePath))
            return hasCover ? { ...item, coverReference: { id: row.id, type: row.type, databasePath } } : item
          }),
          total,
          page,
          pageSize: PAGE_SIZE,
        }
      })()
    } finally {
      database.close()
    }
  }
}

module.exports = { createLanLibraryReader, LAN_RESOURCE_TYPES, PAGE_SIZE }
