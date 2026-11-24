const { SYSTEM_CATEGORY_SEED, legacyPageIdToPageTableName, validateCategoryId } = require('../database/category-ids')
const { IDENTITY_ALIAS_MAP, identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { catalogFrom, visibleCatalogFrom, VISIBLE_CATALOG_RESOURCE } = require('./lan-catalog')

const systemCategories = new Map(SYSTEM_CATEGORY_SEED.map(seed => [seed.id, seed]))
const categoryColumns = 'id, displayName, kind'

function hasTable(database, name) {
  return !!database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name)
}

function hasIndexedCategoryMembers(database) {
  if (!hasTable(database, 'category_members')) return false
  const indexes = database.prepare('PRAGMA index_list("category_members")').all()
  return indexes.some(index => {
    const name = String(index.name).replace(/"/g, '""')
    const columns = database.prepare('PRAGMA index_info("' + name + '")').all().map(row => row.name)
    return columns[0] === 'categoryId'
  })
}

function categoryKindMatches(row) {
  return row && validateCategoryId(row.id) &&
    row.kind === (systemCategories.has(row.id) ? 'system' : 'custom')
}

function readLanCategory(database, id) {
  if (!validateCategoryId(id) || !hasTable(database, 'categories')) return null
  const row = database.prepare(
    'SELECT ' + categoryColumns + ' FROM categories WHERE id = ? AND isHidden = 0',
  ).get(id)
  return categoryKindMatches(row) ? row : null
}

function categoryScope(database, category) {
  if (category.kind === 'custom') {
    return hasTable(database, 'category_members')
      ? ' AND EXISTS (SELECT 1 FROM category_members AS member WHERE member.categoryId = @category' +
        ' AND member.resourceId = catalog.id AND member.resourceType = catalog.type)'
      : ' AND 0'
  }
  const page = legacyPageIdToPageTableName(category.id)
  if (!hasTable(database, page)) return ' AND 0'
  const seed = systemCategories.get(category.id)
  const clauses = seed.allowedResourceTypes.map(type => {
    const aliases = Object.entries(IDENTITY_ALIAS_MAP).filter(([, canonical]) => canonical === type)
      .map(([alias]) => "'" + alias + "'").join(', ')
    return "(catalog.type = '" + type + "' AND member.resourceType IN (" + aliases + '))'
  })
  return ' AND EXISTS (SELECT 1 FROM "' + page + '" AS member WHERE member.resourceId = catalog.id' +
    ' AND (' + clauses.join(' OR ') + '))'
}

function readLanCategories(database) {
  if (!hasTable(database, 'categories')) return []
  const rows = database.prepare(
    'SELECT ' + categoryColumns + ' FROM categories WHERE isHidden = 0 ORDER BY sortOrder, id',
  ).all().filter(categoryKindMatches)
  let customCounts = new Map()
  if (rows.some(row => row.kind === 'custom') && hasTable(database, 'category_members')) {
    const counts = database.prepare(
      'SELECT member.categoryId, COUNT(*) AS count' + catalogFrom(RESOURCE_TABLES) +
      ' JOIN category_members AS member ON member.resourceType = catalog.type AND member.resourceId = catalog.id' +
      ' WHERE ' + VISIBLE_CATALOG_RESOURCE + ' GROUP BY member.categoryId',
    ).all()
    customCounts = new Map(counts.map(({ categoryId, count }) => [categoryId, count]))
  }
  return rows.map(row => {
    const { id, kind, displayName } = row
    const seed = systemCategories.get(id)
    const title = displayName.trim().slice(0, 100) || seed?.displayName || id
    if (!seed) return { id, title, kind, count: customCounts.get(id) ?? 0 }
    const tables = new Set(seed.allowedResourceTypes.map(identityToTableName))
    const { count } = database.prepare(
      'SELECT COUNT(*) AS count' + visibleCatalogFrom(tables) + categoryScope(database, row),
    ).get()
    return {
      id, title, kind, count,
      ...(seed.allowedResourceTypes.length === 1 ? { type: seed.allowedResourceTypes[0] } : {}),
    }
  })
}

module.exports = { readLanCategory, categoryScope, readLanCategories, hasIndexedCategoryMembers }
