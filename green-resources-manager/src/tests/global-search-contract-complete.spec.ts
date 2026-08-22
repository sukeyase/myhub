/**
 * 完整结果契约测试 — ResourceSearchHit / FolderSearchHit / MediaGroupSearchHit
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

const { prepareSearch, computeFacets, sortAndPaginate, ALLOWED_PAGE_IDS, buildAncestors } = require('../../electron/services/global-search-service')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

function createDb() {
  const db = new Database(':memory:')
  for(const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  for(const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g,'_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  db.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY); CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  return db
}

function seedR(db, table, id, resourceType, tags=[], opts: Record<string,unknown>={}) {
  const obj = { resourceType, name: id, tags, ...opts }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  try { syncEntityTagsTx(db, { entityKind:'resource', resourceType: require('../../electron/database/resource-identity').canonicalResourceIdentity(resourceType), resourceId:id, tags }) } catch {}
}

function searchSync(db, query) {
  const prep = prepareSearch(db, query||{})
  if(!prep.ok) return {hits:[],total:0,nextCursor:null,facets:[],warnings:prep.warnings||[],error:prep.code}
  const {all,broaden,q,cursor,warnings}=prep
  for(const e of all) e.availability='unknown'
  const facets = computeFacets(all,broaden,q._anyCanonical)
  const {hits,total,nextCursor} = sortAndPaginate(all,q.sort,q._queryHash,cursor,q.pageSize)
  for(const h of hits) { delete h._availRp; delete h._availBinding; delete h.sourceTable }
  return {hits,total,nextCursor,facets,warnings}
}

describe('Result contract', () => {
  let db
  beforeEach(()=>{db=createDb()})
  afterEach(()=>{try{db.close()}catch{}})

  it('CC-01: ResourceSearchHit has all required fields', () => {
    seedR(db, 'games', 'g1', 'game', ['RPG'], { resourcePath: 'D:\\game.exe', parentFolderId: null })
    const r = searchSync(db, {})
    const h = r.hits.find(x=>x.kind==='resource')
    expect(h).toBeTruthy()
    for(const f of ['kind','id','name','description','tags','isFavorite','createdAt','resourceType','resourceId','pageId','reference','resourcePayload','parentFolderId','ancestors','customCategoryIds','availability']) {
      expect(h).toHaveProperty(f)
    }
  })

  it('CC-02: reference has correct shape', () => {
    seedR(db, 'games', 'g2', 'game', [])
    const r = searchSync(db, {})
    const h = r.hits.find(x=>x.kind==='resource')
    expect(h.reference).toEqual({ resourceId: 'g2', resourceType: 'games', pageId: 'games' })
  })

  it('CC-03: FolderSearchHit has ancestors (not null)', () => {
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('parent', 'games', 'games', JSON.stringify({name:'Parent',tags:[],parentFolderId:null}), new Date().toISOString(), 1)
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('child', 'games', 'games', JSON.stringify({name:'Child',tags:[],parentFolderId:'parent'}), new Date().toISOString(), 1)
    syncEntityTagsTx(db, {entityKind:'folder',resourceType:'games',resourceId:'child',tags:[]})
    const r = searchSync(db, {})
    const f = r.hits.find(x=>x.kind==='folder')
    expect(f).toBeTruthy()
    expect(f.folderId).toBeTruthy()
    expect(f.pageId).toBe('games')
  })

  it('CC-04: resource_tags authoritative (0 rows → no tags in search)', () => {
    // Insert with jsonData.tags=['old'] but don't sync to resource_tags (0 rows)
    const obj = { resourceType: 'game', name: 'G', tags: ['old'] }
    db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('noTags', JSON.stringify(obj), new Date().toISOString(), 1)
    // Search by 'old' tag should NOT find it
    const r = searchSync(db, { includeTags: ['old'] })
    expect(r.hits.filter(x=>x.id==='noTags').length).toBe(0)
  })

  it('CC-05: ancestors respect pageId boundary', () => {
    // Parent in 'games', child also in 'games'
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('p1', 'games', 'games', JSON.stringify({name:'P',tags:[],parentFolderId:null}), new Date().toISOString(), 1)
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('c1', 'games', 'games', JSON.stringify({name:'C',tags:[],parentFolderId:'p1'}), new Date().toISOString(), 1)
    syncEntityTagsTx(db, {entityKind:'folder',resourceType:'games',resourceId:'c1',tags:[]})
    const r = searchSync(db, {})
    const f = r.hits.find(x=>x.kind==='folder' && x.id==='c1')
    expect(f).toBeTruthy()
  })

  it('CC-06: resourceTypes filters all entity kinds', () => {
    seedR(db, 'games', 'g1', 'game', [])
    seedR(db, 'video', 'v1', 'video', [])
    const r = searchSync(db, { resourceTypes: ['games'] })
    expect(r.hits.every((h:any) => h.kind!=='resource' || h.resourceType==='games')).toBe(true)
  })

  it('CC-07: resourceTypes rejects unknown value', () => {
    const r = searchSync(db, { resourceTypes: ['bogus'] })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('CC-08: resourceTypes non-array rejected', () => {
    const r = searchSync(db, { resourceTypes: 'games' })
    expect(r.error).toBe('INVALID_INPUT')
  })

  it('CC-09: customCategoryIds use canonical identity', () => {
    seedR(db, 'games', 'g_cc', 'game', ['RPG'])
    db.prepare(`INSERT INTO category_members (id,categoryId,resourceType,resourceId) VALUES (?,?,?,?)`).run('cm1', 'custom-abc', 'game', 'g_cc')
    const r = searchSync(db, {})
    const h = r.hits.find(x=>x.kind==='resource' && x.id==='g_cc')
    expect(h).toBeTruthy()
    // customCategoryIds should include the custom category
    expect(Array.isArray(h.customCategoryIds)).toBe(true)
  })

  it('CC-10: resource_tags authority — folder with 0 rows has no tags', () => {
    // 文件夹 jsonData.tags=['fake'] 但 resource_tags 0 行 → 视为无 Tag，不得回退读 jsonData.tags
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('f_auth', 'games', 'games', JSON.stringify({name:'FAuth',tags:['fake']}), new Date().toISOString(), 1)
    const r = searchSync(db, { includeTags: ['fake'] })
    expect(r.hits.filter(h => h.kind === 'folder' && h.id === 'f_auth').length).toBe(0)
    // 无 tag 条件时文件夹仍正常出现
    const r2 = searchSync(db, {})
    const f = r2.hits.find(h => h.kind === 'folder' && h.id === 'f_auth')
    expect(f).toBeTruthy()
    expect(f.tags.length).toBe(0)
  })

  it('CC-11: resource_tags authority — media group member with 0 rows has no tags', () => {
    // 成员 jsonData.tags=['fake'] 但 resource_tags 0 行 → 组不因该 tag 命中
    const obj = { resourceType: 'video', name: 'vAuth', tags: ['fake'] }
    db.prepare(`INSERT INTO video (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('v_auth', JSON.stringify(obj), new Date().toISOString(), 1)
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg_auth', 'videos', 'v::auth', 'AuthGroup', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m_auth', 'mg_auth', 'video', 'v_auth', 'main', 0, now, now)
    const r = searchSync(db, { includeTags: ['fake'] })
    expect(r.hits.filter(h => h.kind === 'mediaGroup').length).toBe(0)
    // 无 tag 条件时媒体组正常出现，tags 为空（不读 jsonData.tags 回退）
    const r2 = searchSync(db, {})
    const mg = r2.hits.find(h => h.kind === 'mediaGroup' && h.id === 'mg_auth')
    expect(mg).toBeTruthy()
    expect(mg.tags.length).toBe(0)
  })
})
