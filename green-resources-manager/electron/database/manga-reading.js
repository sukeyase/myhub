'use strict'

const { validateCategoryId, SYSTEM_CATEGORY_IDS, legacyPageIdToPageTableName } = require('./category-ids')
const { canonicalResourceIdentity } = require('./resource-identity')

const fail = code => ({ ok: false, code })
const field = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name)

function hasPageMembership(db, pageId, resourceId) {
  if (!SYSTEM_CATEGORY_IDS.includes(pageId)) {
    if (!hasTable(db, 'categories') || !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(pageId)) return false
    if (hasTable(db, 'category_members') && db.prepare(
      "SELECT 1 FROM category_members WHERE categoryId = ? AND resourceType = 'manga' AND resourceId = ?",
    ).get(pageId, resourceId)) return true
  }
  const table = legacyPageIdToPageTableName(pageId)
  if (!table || !hasTable(db, table)) return false
  return db.prepare('SELECT resourceType FROM "' + table + '" WHERE resourceId = ?').all(resourceId)
    .some(link => canonicalResourceIdentity(link.resourceType) === 'manga')
}

function matchesFolder(db, folderId, pageId, record) {
  if (typeof folderId !== 'string' || field(record.parentFolderId) !== folderId || !hasTable(db, 'resource_folders')) return false
  const folder = db.prepare('SELECT pageId, resourceType FROM resource_folders WHERE id = ?').get(folderId)
  return folder?.pageId === pageId && canonicalResourceIdentity(folder.resourceType) === 'manga'
}

function validVisit(value) {
  if (typeof value !== 'string' || value.length !== 24) return false
  const timestamp = new Date(value)
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString() === value
}

function validInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      !Reflect.ownKeys(input).every(key => ['resourceId', 'sourcePageId', 'sourcePath', 'currentPage', 'visitedAt'].includes(key))) return false
  const { resourceId, sourcePageId, sourcePath, currentPage, visitedAt } = input
  return typeof resourceId === 'string' && resourceId.length > 0 && resourceId.length <= 255 &&
    !/[\x00-\x1f\x7f]/.test(resourceId) && validateCategoryId(sourcePageId) &&
    typeof sourcePath === 'string' && sourcePath.length > 0 && sourcePath.length <= 4096 && !sourcePath.includes('\0') &&
    (currentPage !== undefined || visitedAt !== undefined) &&
    (currentPage === undefined || (Number.isSafeInteger(currentPage) && currentPage >= 1 && currentPage <= 1_000_000)) &&
    (visitedAt === undefined || validVisit(visitedAt))
}

function fieldPath(record, key) {
  const original = record[key]
  return '$.' + key + (original && typeof original === 'object' && Object.hasOwn(original, 'value') ? '.value' : '')
}

function createMangaReadingWriter({ Database, resolveDatabasePath }) {
  return function saveMangaReading(input, folderId) {
    if (!validInput(input)) return fail('INVALID_INPUT')
    const { resourceId, sourcePageId, sourcePath, currentPage, visitedAt } = input
    let db
    try {
      db = new Database(resolveDatabasePath(), { fileMustExist: true, timeout: 200 })
      return db.transaction(() => {
        const row = db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(resourceId)
        const record = row && JSON.parse(row.jsonData)
        if (!record || canonicalResourceIdentity(field(record.resourceType) ?? 'manga') !== 'manga' ||
            !hasPageMembership(db, sourcePageId, resourceId) ||
            (folderId !== undefined && !matchesFolder(db, folderId, sourcePageId, record))) return fail('RESOURCE_SCOPE_CHANGED')
        if ((field(record.resourcePath) ?? field(record.filePath)) !== sourcePath) return fail('RESOURCE_SOURCE_CHANGED')

        const patch = []
        if (currentPage !== undefined) patch.push([fieldPath(record, 'currentPage'), currentPage])
        let visitedSessions
        if (visitedAt !== undefined) {
          const original = field(record.visitedSessions) ?? []
          if (!Array.isArray(original) || !original.every(value => typeof value === 'string')) return fail('INVALID_VISIT_HISTORY')
          visitedSessions = original.includes(visitedAt) ? original : [...original, visitedAt]
          if (visitedSessions !== original) patch.push([fieldPath(record, 'visitedSessions'), visitedSessions])
        }
        if (patch.length) {
          const args = patch.flatMap(([key, value]) => [key, JSON.stringify(value)])
          const paths = patch.map(() => '?, json(?)').join(', ')
          db.prepare('UPDATE manga SET jsonData = json_set(jsonData, ' + paths + ') WHERE id = ?').run(...args, resourceId)
        }
        return { ok: true, ...(visitedSessions ? { visitedSessions } : {}) }
      }).immediate()
    } catch {
      return fail('MANGA_READING_UNAVAILABLE')
    } finally { db?.close() }
  }
}

module.exports = { createMangaReadingWriter }
