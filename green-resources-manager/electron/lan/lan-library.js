const {
  IDENTITY_ALIAS_MAP,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')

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
    " END AS type FROM \"" + table + "\""
}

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

function createLanLibraryReader({ Database, resolveDatabasePath }) {
  return function readLanLibrary({ type, query, page }) {
    if (type && !LAN_RESOURCE_TYPES.has(type)) throw new Error('INVALID_RESOURCE_TYPE')
    const database = new Database(resolveDatabasePath(), { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const tables = type ? [identityToTableName(type)] : [...RESOURCE_TABLES]
      const from = ' FROM (' + tables.map(selectTable).join(' UNION ALL ') + ') WHERE type IS NOT NULL' +
        " AND typeof(name) = 'text' AND length(trim(name)) > 0" +
        " AND (@type = '' OR type = @type) AND (@query = '' OR instr(lower(name), lower(@query)) > 0)"
      const filters = { type, query }
      return database.transaction(() => {
        const { total } = database.prepare('SELECT COUNT(*) AS total' + from).get(filters)
        const rows = database.prepare(
          'SELECT name, type, tags' + from + ' ORDER BY name COLLATE NOCASE, type, id LIMIT @limit OFFSET @offset',
        ).all({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
        return {
          items: rows.map(row => ({ name: row.name.slice(0, 180), type: row.type, tags: readTags(row.tags) })),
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
