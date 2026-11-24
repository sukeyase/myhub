const { createRecommendationService, readRecommendationsEnabled } = require('../services/recommendation-service')
const { createAsyncAvailabilityResolver } = require('../services/availability-resolver')
const { listStorageVolumes } = require('../services/storage-resolver')
const { readRankedCatalogItems } = require('./lan-library')
const { readLanCategories } = require('./lan-categories')
const { readLanThemePack } = require('./lan-catalog')

const HOME_RECOMMENDATION_LIMIT = 6

function createLanDiscoveryReader({
  Database,
  resolveDatabasePath,
  availabilityResolver = createAsyncAvailabilityResolver({ listVolumes: listStorageVolumes }),
}) {
  const openDatabase = databasePath => new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })

  return async function readLanDiscovery() {
    const databasePath = resolveDatabasePath()
    const settings = openDatabase(databasePath)
    let enabled
    try {
      enabled = readRecommendationsEnabled(settings)
    } finally {
      settings.close()
    }

    let result
    if (enabled) {
      const service = createRecommendationService({
        acquireDb: () => openDatabase(databasePath),
        availabilityResolver,
      })
      try {
        // Desktop ranking can collapse folders and groups. Request its larger window
        // so this resource-only projection can still fill the mobile section.
        result = await service.query({ context: { kind: 'home' }, limit: 50 })
      } catch {
        // Category browsing remains useful when availability or ranking is offline.
      }
    }
    if (databasePath !== resolveDatabasePath()) throw new Error('LAN_DISCOVERY_LIBRARY_CHANGED')

    const catalog = openDatabase(databasePath)
    try {
      return catalog.transaction(() => {
        const browsing = { categories: readLanCategories(catalog), themePack: readLanThemePack(catalog) }
        if (!readRecommendationsEnabled(catalog) || !enabled) {
          return { ...browsing, recommendations: [], recommendationsStatus: 'disabled' }
        }
        if (!result?.ok) return { ...browsing, recommendations: [], recommendationsStatus: 'unavailable' }
        const hits = result.data.hits.filter(hit => hit.kind === 'resource')
        const recommendations = readRankedCatalogItems(catalog, databasePath, hits).slice(0, HOME_RECOMMENDATION_LIMIT)
        return { ...browsing, recommendations, recommendationsStatus: 'ready' }
      })()
    } finally {
      catalog.close()
    }
  }
}

module.exports = { createLanDiscoveryReader, HOME_RECOMMENDATION_LIMIT }
