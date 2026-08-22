/**
 * 公共搜索流水线测试 — 验证 availability batch、连接生命周期、分页顺序
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createGlobalSearchService, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { createAvailabilityResolver } = require('../../electron/services/availability-resolver')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

function createDb() {
  const db = new Database(':memory:')
  for(const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  for(const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g,'_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  db.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY)`)
  db.exec(`CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  return db
}

describe('Public pipeline', () => {
  it('PP-01: single resolveAvailabilityBatch call per search', async () => {
    const lv = vi.fn().mockResolvedValue({ success: true, data: [] })
    const av = createAvailabilityResolver({ listVolumes: lv })
    const svc = createGlobalSearchService({ acquireDb: () => createDb(), availabilityResolver: av })
    await svc.search({ anyTags: ['a'] })
    // resolveAvailabilityBatch should be called at most 1 time for the entire search
    // (listVolumes may be called once inside that batch)
    expect(lv.mock.calls.length).toBeLessThanOrEqual(1)
  })

  it('PP-02: S and B entities merged into single batch', async () => {
    const calls: number[] = []
    const av = { resolveAvailabilityBatch: vi.fn(async (ents: any[]) => { calls.push(ents.length); return new Map() }) }
    const svc = createGlobalSearchService({ acquireDb: () => createDb(), availabilityResolver: av })
    await svc.search({ anyTags: ['test'] })
    expect(av.resolveAvailabilityBatch).toHaveBeenCalledTimes(1)
  })

  it('PP-03: db connection closed before await availability', async () => {
    const db = createDb()
    const dbOpenSpy = vi.spyOn(db, 'close')
    const av = { resolveAvailabilityBatch: vi.fn(async () => { await new Promise(r => setTimeout(r, 10)); return new Map() }) }
    const svc = createGlobalSearchService({ acquireDb: () => db, availabilityResolver: av })
    await svc.search({})
    expect(dbOpenSpy).toHaveBeenCalled()
  })

  it('PP-04: resolver error downgrades gracefully', async () => {
    const av = { resolveAvailabilityBatch: vi.fn().mockRejectedValue(new Error('BOOM')) }
    const svc = createGlobalSearchService({ acquireDb: () => createDb(), availabilityResolver: av })
    const r = await svc.search({})
    expect(r.hits).toBeDefined()
    expect(r.error).toBeUndefined()
  })

  it('PP-05: availability filter before pagination', async () => {
    const db = createDb()
    // seed a resource with a specific path
    db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('g1', JSON.stringify({resourceType:'game',name:'G1',tags:[],resourcePath:'D:\\Games\\g1.exe',storageBinding:{version:1,stableId:'guid-1',identitySource:'volume-guid',identityReliable:true,relativePath:'Games\\g1.exe'}}), new Date().toISOString(), 1)
    // Use a resolver that makes this resource 'missing'
    const av = { resolveAvailabilityBatch: vi.fn(async () => new Map([[0, 'missing']])) }
    const svc = createGlobalSearchService({ acquireDb: () => db, availabilityResolver: av })
    const r = await svc.search({ availability: 'available' })
    expect(r.total).toBe(0)
    expect(r.hits.length).toBe(0)
  })
})
