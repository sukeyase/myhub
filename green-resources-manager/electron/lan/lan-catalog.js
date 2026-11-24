const {
  IDENTITY_ALIAS_MAP,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')
const { canonicalizeTag } = require('../utils/tag-normalization')

const LAN_RESOURCE_TYPES = new Set(Object.values(IDENTITY_ALIAS_MAP))
const MAX_DESCRIPTION_LENGTH = 1000
const MAX_WEBSITE_URL_LENGTH = 2048
const VISIBLE_CATALOG_RESOURCE = "type IS NOT NULL AND typeof(name) = 'text' AND length(trim(name)) > 0"

// Interpolated identifiers and aliases exclusively come from the resource registry.
function selectCatalogTable(table, candidateScope) {
  const cases = Object.entries(IDENTITY_ALIAS_MAP)
    .filter(([, type]) => identityToTableName(type) === table)
    .map(([alias, type]) => "WHEN '" + alias + "' THEN '" + type + "'")
    .join(' ')
  const defaultType = canonicalResourceIdentity(TABLE_LEGACY_DEFAULT_TYPE[table])
  const tableTypes = [...new Set(Object.values(IDENTITY_ALIAS_MAP)
    .filter(type => identityToTableName(type) === table))]
  const candidateFilters = []
  if (candidateScope?.categoryId) {
    candidateFilters.push('id IN (SELECT resourceId FROM category_members WHERE categoryId = @category' +
      ' AND resourceType IN (' + tableTypes.map(type => "'" + type + "'").join(', ') + '))')
  }
  if (candidateScope?.tagCanonical) {
    const indexHint = candidateScope.tagCanonicalIndex
      ? ' INDEXED BY "' + String(candidateScope.tagCanonicalIndex).replace(/"/g, '""') + '"'
      : ''
    candidateFilters.push("id IN (SELECT resourceId FROM resource_tags" + indexHint + " WHERE entityKind = 'resource'" +
      ' AND tagCanonical = @tag AND resourceType IN (' +
      tableTypes.map(type => "'" + type + "'").join(', ') + '))')
  }
  const value = field => "CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$." + field + "') END"
  const tags = "CASE WHEN json_valid(jsonData) THEN CASE WHEN json_type(jsonData, '$.tags') = 'array' " +
    "THEN json_extract(jsonData, '$.tags') END END"
  const source = candidateFilters.length
    ? '(SELECT id, jsonData FROM "' + table + '" WHERE ' + candidateFilters.join(' AND ') + ')'
    : '"' + table + '"'
  return "SELECT id, " + value('name') + " AS name, " + tags + " AS tags, " +
    "CASE coalesce(" + value('resourceType') + ", '" + defaultType + "') " + cases +
    " END AS type, jsonData FROM " + source
}

function catalogFrom(tables, candidateScope) {
  return ' FROM (' + [...tables].map(table => selectCatalogTable(table, candidateScope)).join(' UNION ALL ') + ') AS catalog'
}

function visibleCatalogFrom(tables, candidateScope) {
  return catalogFrom(tables, candidateScope) + ' WHERE ' + VISIBLE_CATALOG_RESOURCE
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

function projectCatalogItem(row) {
  return { name: row.name.slice(0, 180), type: row.type, tags: readTags(row.tags) }
}

function hasCatalogTagIndex(database) {
  return !!database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'resource_tags'").get()
}

function catalogTagCanonicalIndex(database) {
  if (!hasCatalogTagIndex(database)) return null
  const indexes = database.prepare('PRAGMA index_list("resource_tags")').all()
  for (const index of indexes) {
    if (Number(index.partial) === 1) continue
    const name = String(index.name).replace(/"/g, '""')
    const columns = database.prepare('PRAGMA index_info("' + name + '")').all().map(row => row.name)
    if (columns[0] === 'tagCanonical') return index.name
  }
  return null
}

function readCatalogTags(database, id, type, tagsJson) {
  if (hasCatalogTagIndex(database)) {
    return database.prepare(`
      SELECT tagDisplay FROM resource_tags
      WHERE entityKind = 'resource' AND resourceType = ? AND resourceId = ?
      ORDER BY tagCanonical LIMIT 12
    `).pluck().all(type, id)
  }
  const parsed = tagsJson ? JSON.parse(tagsJson) : []
  const tags = new Map()
  for (const value of parsed) {
    const tag = canonicalizeTag(value)
    if (tag && !tags.has(tag.tagCanonical)) tags.set(tag.tagCanonical, tag.tagDisplay)
    if (tags.size === 12) break
  }
  return [...tags.values()]
}

function readLanThemePack(database) {
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'settings'").get()) {
    return 'b'
  }
  const settings = database.prepare(`
    SELECT json_type(jsonData, '$.appearance') AS appearanceType,
      json_type(jsonData, '$.appearance.themeId') AS appearanceThemeType,
      json_extract(jsonData, '$.appearance.themeId') AS themeId,
      json_extract(jsonData, '$.theme') AS legacyTheme
    FROM settings WHERE id = 'main' AND json_valid(jsonData)
  `).get()
  if (!settings) return 'b'

  // Match desktop theme precedence and the retired "light" alias.
  const hasAppearance = settings.appearanceType === 'object' || settings.appearanceType === 'array'
  const hasLegacyLight = settings.appearanceThemeType === null && settings.legacyTheme === 'light'
  let theme = settings.themeId
  if (!hasAppearance || hasLegacyLight) theme = settings.legacyTheme
  if (theme === 'auto' || theme === 'light') return 'a'
  return theme === 'a' || theme === 'b' || theme === 'd' ? theme : 'b'
}

function boundedTextColumn(field, maxLength) {
  const value = "json_extract(jsonData, '$." + field + "')"
  const wrapped = "json_extract(jsonData, '$." + field + ".value')"
  // Preserve rejection of NUL characters when SQLite bounds length.
  const text = sql => "CASE WHEN instr(" + sql + ", char(0)) = 0 THEN substr(" + sql + ", 1, " + maxLength + ") END"
  return "CASE WHEN json_valid(jsonData) THEN CASE" +
    " WHEN json_type(jsonData, '$." + field + "') = 'text' THEN " + text(value) +
    " WHEN json_type(jsonData, '$." + field + ".value') = 'text' THEN " + text(wrapped) +
    " END END"
}

function normalizeWebsiteUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_WEBSITE_URL_LENGTH) return undefined
  const text = value.trim()
  if (!/^https?:\/\/[^/?#]/i.test(text) || /[\\\u0000-\u0020\u007f]/.test(text)) return undefined
  try {
    const url = new URL(text)
    if (!url.hostname || url.username || url.password || url.href.length > MAX_WEBSITE_URL_LENGTH) return undefined
    return url.href
  } catch {
    return undefined
  }
}

function createLanResourceReader({ Database, resolveDatabasePath }) {
  return function readLanResource({ id, type, databasePath }) {
    const table = LAN_RESOURCE_TYPES.has(type) ? identityToTableName(type) : null
    if (!table || typeof id !== 'string' || typeof databasePath !== 'string' ||
        databasePath !== resolveDatabasePath()) return null
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const websiteColumn = type === 'website'
        ? ', ' + boundedTextColumn('resourcePath', MAX_WEBSITE_URL_LENGTH + 1) + ' AS websiteUrl'
        : ''
      const row = database.prepare(
        'SELECT name, type, tags, ' + boundedTextColumn('description', MAX_DESCRIPTION_LENGTH) + ' AS description' +
          websiteColumn + ' FROM (' + selectCatalogTable(table) + ')' +
          " WHERE id = ? AND type = ? AND typeof(name) = 'text' AND length(trim(name)) > 0",
      ).get(id, type)
      if (!row) return null
      const resource = projectCatalogItem(row)
      resource.tags = readCatalogTags(database, id, type, row.tags)
      const description = row.description?.slice(0, MAX_DESCRIPTION_LENGTH).trim()
      if (description) resource.description = description
      const websiteUrl = normalizeWebsiteUrl(row.websiteUrl)
      if (websiteUrl) resource.websiteUrl = websiteUrl
      return resource
    } finally {
      database.close()
    }
  }
}

module.exports = {
  createLanResourceReader, LAN_RESOURCE_TYPES, hasCatalogTagIndex, catalogTagCanonicalIndex, projectCatalogItem,
  readLanThemePack, selectCatalogTable, catalogFrom, visibleCatalogFrom, VISIBLE_CATALOG_RESOURCE,
}
