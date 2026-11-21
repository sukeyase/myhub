const { createRecommendationService, readRecommendationsEnabled } = require('../services/recommendation-service')
const { createAsyncAvailabilityResolver } = require('../services/availability-resolver')
const { listStorageVolumes } = require('../services/storage-resolver')
const { LAN_RESOURCE_TYPES, readRankedCatalogItems } = require('./lan-library')

const SIMILAR_LIMIT = 6

function createLanSimilarReader({
  Database,
  resolveDatabasePath,
  availabilityResolver = createAsyncAvailabilityResolver({ listVolumes: listStorageVolumes }),
}) {
  const openDatabase = databasePath => new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })

  return async function readLanSimilar({ id, type, databasePath }) {
    if (!LAN_RESOURCE_TYPES.has(type) || databasePath !== resolveDatabasePath()) return null
    const settings = openDatabase(databasePath)
    try {
      if (!readRecommendationsEnabled(settings)) return []
    } finally {
      settings.close()
    }

    const service = createRecommendationService({
      acquireDb: () => openDatabase(databasePath),
      availabilityResolver,
      resourceTagMatchesOnly: true,
    })
    const result = await service.query({
      context: { kind: 'resource', resourceType: type, resourceId: id },
      limit: SIMILAR_LIMIT,
    })
    if (databasePath !== resolveDatabasePath()) return null
    if (!result.ok) {
      if (result.code === 'CONTEXT_NOT_FOUND') return null
      throw new Error('LAN_RECOMMENDATIONS_UNAVAILABLE')
    }

    const catalog = openDatabase(databasePath)
    try {
      return catalog.transaction(() => readRecommendationsEnabled(catalog)
        ? readRankedCatalogItems(catalog, databasePath, result.data.hits)
        : [])()
    } finally {
      catalog.close()
    }
  }
}

module.exports = { createLanSimilarReader, SIMILAR_LIMIT }
