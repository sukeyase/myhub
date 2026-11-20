const { LEAF_IDENTITIES, identityToTableName } = require('../database/resource-identity')
const favoriteRepository = require('../database/favorites-repository')
const { broadcastFavoriteChanged } = require('../ipc/favorites-handlers')
const { selectCatalogTable } = require('./lan-catalog')

const FAVORITE_VALUE_SQL = `CASE WHEN json_valid(jsonData) THEN
  json_type(jsonData, '$.isFavorite') IN ('true', 'integer', 'real')
  AND json_extract(jsonData, '$.isFavorite') = 1
  ELSE 0 END`

const leafTypes = [...LEAF_IDENTITIES].map(type => `'${type}'`).join(', ')
const FAVORITE_FILTER_SQL = ` AND type IN (${leafTypes}) AND (${FAVORITE_VALUE_SQL}) = 1`
const STALE_RESOURCE_CODES = new Set([
  'RESOURCE_NOT_FOUND', 'RESOURCE_TYPE_MISMATCH', 'UNSUPPORTED_RESOURCE_TYPE',
])

function createLanFavorites({
  Database,
  resolveDatabasePath,
  notifyFavoriteChanged = broadcastFavoriteChanged,
}) {
  function databasePathFor(reference) {
    if (!reference || !LEAF_IDENTITIES.has(reference.type) ||
        typeof reference.id !== 'string' || !reference.id.trim() || reference.id.length > 256 ||
        typeof reference.databasePath !== 'string') return null
    const databasePath = resolveDatabasePath()
    return databasePath === reference.databasePath ? databasePath : null
  }

  function readFavorite(reference) {
    const databasePath = databasePathFor(reference)
    if (!databasePath) return undefined
    const table = identityToTableName(reference.type)
    const database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      const row = database.prepare(
        'SELECT ' + FAVORITE_VALUE_SQL + ' AS favorite FROM (' + selectCatalogTable(table) + ')' +
          " WHERE id = ? AND type = ? AND typeof(name) = 'text' AND length(trim(name)) > 0",
      ).get(reference.id, reference.type)
      return row ? row.favorite === 1 : undefined
    } finally {
      database.close()
    }
  }

  function setFavorite(reference, favorite) {
    const databasePath = databasePathFor(reference)
    if (!databasePath) return null
    const result = favoriteRepository.setFavorite({
      resourceType: reference.type,
      resourceId: reference.id,
      isFavorite: favorite,
    }, {
      openDatabase: () => new Database(databasePath, { fileMustExist: true, timeout: 200 }),
    })
    if (!result.ok) {
      if (STALE_RESOURCE_CODES.has(result.code)) return null
      const failure = new Error('Could not update favorite.')
      failure.code = result.code
      throw failure
    }
    try { notifyFavoriteChanged(result.data) } catch (_) { /* The database commit succeeded. */ }
    return { favorite: result.data.isFavorite }
  }

  return { readFavorite, setFavorite }
}

module.exports = { createLanFavorites, FAVORITE_FILTER_SQL }
