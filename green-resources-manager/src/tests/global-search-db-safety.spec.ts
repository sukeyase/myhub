/**
 * global-search-db-safety 测试（Phase 17 Round 2 v2）
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createGlobalSearchService, __setSearchDbFactory, __resetSearchDbFactory, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

function createSchemaDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY)`)
  db.exec(`CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  for (const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g,'_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  return db
}

describe('DB safety', () => {
  it('DS-01: TEST_DB_NOT_CONFIGURED', async () => {
    __resetSearchDbFactory()
    const svc = createGlobalSearchService()
    await expect(svc.search({})).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
  })

  it('DS-02: factory returns new connections', async () => {
    const dbs = []
    const svc = createGlobalSearchService({ acquireDb: () => { const db = createSchemaDb(); dbs.push(db); return db } })
    await svc.search({ keyword: 't1' })
    await svc.search({ keyword: 't2' })
    expect(dbs.length).toBe(2)
    for (const db of dbs) expect(db.open).toBe(false)
  })

  it('DS-03: injected factory called', async () => {
    const spy = vi.fn().mockImplementation(() => createSchemaDb())
    const svc = createGlobalSearchService({ acquireDb: spy })
    await svc.search({})
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
