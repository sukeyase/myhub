/**
 * global-search-service 测试（Phase 17 Round 2 验收整改 v2）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

const {
  createGlobalSearchService, prepareSearch, normalizeQuery, sortAndPaginate,
  collectEntities, collectMediaGroups, filterByCategories, computeFacets,
  encodeCursor, validateCursor,
  ALLOWED_PAGE_IDS,
} = require('../../electron/services/global-search-service')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

function createDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  for (const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g,'_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  db.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY)`)
  db.exec(`CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  return db
}

function seedR(db: any, table: string, id: string, resourceType: string, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `${table}-${id}`, description: overrides.description || '', tags: overrides.tags || [], isFavorite: overrides.isFavorite || false, addedDate: overrides.addedDate || '2024-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  // Also sync to resource_tags
  if (table !== 'resource_folders') {
    try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentityP(resourceType), resourceId: id, tags: obj.tags }) } catch {}
  }
}

const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
function canonicalResourceIdentityP(rt) { return require('../../electron/database/resource-identity').canonicalResourceIdentity(rt) }

/** Run prepareSearch + sortAndPaginate (no availability) */
function searchSync(db, query) {
  const prep = prepareSearch(db, query || {})
  if (!prep.ok) return { hits: [], total: 0, nextCursor: null, facets: [], warnings: prep.warnings || [], error: prep.code }
  const { all, broaden, q, cursor, warnings } = prep
  for (const e of all) e.availability = 'unknown'
  const facets = computeFacets(all, broaden, q._anyCanonical)
  const { hits, total, nextCursor } = sortAndPaginate(all, q.sort, q._queryHash, cursor, q.pageSize)
  for (const h of hits) { delete h._availRp; delete h._availBinding; delete h.sourceTable }
  return { hits, total, nextCursor, facets, warnings }
}

describe('Global Search Service', () => {
  let db
  beforeEach(() => { db = createDb() })
  afterEach(() => { try { db.close() } catch {} })

  it('GS-01: empty query returns resources', () => {
    seedR(db, 'games', 'g1', 'game', { name: 'Elden Ring' })
    seedR(db, 'video', 'v1', 'video', { name: 'Inception' })
    const r = searchSync(db, {})
    expect(r.hits.length).toBe(2)
  })

  it('GS-02: dedup by (canonicalIdentity, resourceId)', () => {
    seedR(db, 'games', 'dup1', 'game', { name: 'Same' })
    const r = searchSync(db, {})
    expect(r.hits.length).toBe(1)
  })

  it('GS-03: keyword search by name', () => {
    seedR(db, 'games', 'g1', 'game', { name: 'Elden Ring' })
    seedR(db, 'games', 'g2', 'game', { name: 'Dark Souls' })
    const r = searchSync(db, { keyword: 'elden' })
    expect(r.hits.length).toBe(1)
  })

  it('GS-04: includeTags AND', () => {
    seedR(db, 'games', 'g1', 'game', { tags: ['RPG', 'Action'] })
    seedR(db, 'games', 'g2', 'game', { tags: ['RPG'] })
    const r = searchSync(db, { includeTags: ['RPG', 'Action'] })
    expect(r.hits.length).toBe(1)
  })

  it('GS-05: anyTags OR', () => {
    seedR(db, 'games', 'g1', 'game', { tags: ['RPG'] })
    seedR(db, 'games', 'g2', 'game', { tags: ['SLG'] })
    seedR(db, 'games', 'g3', 'game', { tags: ['FPS'] })
    const r = searchSync(db, { anyTags: ['RPG', 'SLG'] })
    expect(r.hits.length).toBe(2)
  })

  it('GS-06: excludeTags', () => {
    seedR(db, 'games', 'g1', 'game', { tags: ['RPG'] })
    seedR(db, 'games', 'g2', 'game', { tags: ['SLG'] })
    const r = searchSync(db, { excludeTags: ['RPG'] })
    expect(r.hits.length).toBe(1)
  })

  it('GS-07: favorite filter', () => {
    seedR(db, 'games', 'g1', 'game', { isFavorite: true })
    seedR(db, 'games', 'g2', 'game', { isFavorite: false })
    const r = searchSync(db, { favorite: true })
    expect(r.hits.length).toBe(1)
  })

  it('GS-08: resourceTypes filter', () => {
    seedR(db, 'games', 'g1', 'game', { isFavorite: true })
    seedR(db, 'video', 'v1', 'video', { isFavorite: true })
    const r = searchSync(db, { favorite: true, resourceTypes: ['games'] })
    expect(r.hits.length).toBe(1)
  })

  it('GS-09: pagination', () => {
    for (let i = 0; i < 60; i++) seedR(db, 'games', `g${i}`, 'game', { name: `Game ${i}` })
    const r = searchSync(db, { sort: 'name' })
    expect(r.hits.length).toBe(50)
    expect(r.total).toBe(60)
  })

  it('GS-10: keyset cursor', () => {
    for (let i = 0; i < 55; i++) seedR(db, 'games', `g${i}`, 'game', { name: `Game ${String(i).padStart(3, '0')}` })
    const r1 = searchSync(db, { sort: 'name', pageSize: 50 })
    expect(r1.nextCursor).toBeTruthy()
    const r2 = searchSync(db, { sort: 'name', pageSize: 50, cursor: r1.nextCursor })
    expect(r2.hits.length).toBe(5)
    expect(r2.total).toBe(55)
  })

  it('GS-11: name sort full set', () => {
    for (let i = 0; i < 100; i++) seedR(db, 'games', `g${i}`, 'game', { name: `Z${String(i).padStart(3, '0')}` })
    seedR(db, 'games', 'g_first', 'game', { name: 'AAA' })
    const r = searchSync(db, { sort: 'name', pageSize: 10 })
    expect(r.hits[0].name).toBe('AAA')
    expect(r.total).toBe(101)
  })

  it('GS-12: non-string tag skipped with warning', () => {
    seedR(db, 'games', 'g1', 'game', { tags: ['RPG'] })
    const r = searchSync(db, { includeTags: ['RPG', 42, null] })
    expect(r.warnings).toContain('non_string_tag_skipped')
    expect(r.hits.length).toBe(1)
  })

  it('GS-13: >10 tags rejected', () => {
    const r = searchSync(db, { includeTags: Array.from({ length: 11 }, (_, i) => `tag${i}`) })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('GS-14: invalid sort rejected', () => {
    const r = searchSync(db, { sort: 'bogus' })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('GS-15: cursor with wrong queryHash → INVALID_CURSOR', () => {
    const c = encodeCursor('name', 'wronghash', 'a', 'b')
    const r = searchSync(db, { sort: 'name', cursor: c })
    expect(r.error).toBe('INVALID_CURSOR')
  })

  it('GS-16: media group with matched member', () => {
    seedR(db, 'video', 'v_main', 'video', { name: 'Main', tags: ['Action'] })
    seedR(db, 'video', 'v_sub', 'video', { name: 'Sub', tags: ['Drama'] })
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::t', 'Test', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v_main', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'video', 'v_sub', 'gallery', 1, now, now)
    const r = searchSync(db, { includeTags: ['Action'] })
    expect(r.hits.some(h => h.kind === 'mediaGroup')).toBe(true)
  })

  it('GS-17: folder search hit', () => {
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('f1', 'videos', 'video', JSON.stringify({ name: 'My Folder', tags: ['collection'] }), new Date().toISOString(), 1)
    syncEntityTagsTx(db, { entityKind: 'folder', resourceType: 'video', resourceId: 'f1', tags: ['collection'] })
    const r = searchSync(db, {})
    expect(r.hits.some(h => h.kind === 'folder' && h.name === 'My Folder')).toBe(true)
  })

  it('GS-18: INVALID_INPUT for non-array tags', () => {
    const r = searchSync(db, { includeTags: 'not-an-array' })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('GS-19: keyword >128 chars rejected', () => {
    const r = searchSync(db, { keyword: 'x'.repeat(129) })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('GS-20: favorite non-boolean rejected', () => {
    const r = searchSync(db, { favorite: 'yes' })
    expect(r.error).toBe('INVALID_INPUT')
  })
})
