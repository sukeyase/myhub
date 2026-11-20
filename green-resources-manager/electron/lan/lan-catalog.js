const {
  IDENTITY_ALIAS_MAP,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')

const LAN_RESOURCE_TYPES = new Set(Object.values(IDENTITY_ALIAS_MAP))
const MAX_DESCRIPTION_LENGTH = 1000
const MAX_WEBSITE_URL_LENGTH = 2048

// Interpolated identifiers and aliases exclusively come from the resource registry.
function selectCatalogTable(table) {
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

module.exports = { createLanResourceReader, LAN_RESOURCE_TYPES, projectCatalogItem, readLanThemePack, selectCatalogTable }
