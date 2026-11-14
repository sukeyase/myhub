/**
 * global-search-category-media-group 测试（Phase 17 Round 2 v2）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

const { prepareSearch, computeFacets, sortAndPaginate, collectMediaGroups, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
const { validateCategoryId } = require('../../electron/database/category-ids')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const CUSTOM_CATEGORY_IDS = {
  cg02: 'custom-1700000000000-abcdef12',
  cg03: 'custom-1700000000001-abcdef13',
  cg07: 'custom-1700000000002-abcdef14',
}

function createDb() {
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

function seedR(db, table, id, resourceType, tags = [], opts = {}) {
  const obj = { resourceType, name: id, tags, ...opts }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: require('../../electron/database/resource-identity').canonicalResourceIdentity(resourceType), resourceId: id, tags }) } catch {}
}

function seedPageIdx(db, pageId, resourceType, resourceId) {
  const tn = pageId.replace(/-/g, '_') + '_page'
  db.prepare(`INSERT INTO "${tn}" (id, resourceType, resourceId) VALUES (?,?,?)`).run(`${pageId}_${resourceId}`, resourceType, resourceId)
}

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

describe('Category & Media Group', () => {
  let db
  beforeEach(() => { db = createDb() })
  afterEach(() => { try { db.close() } catch {} })

  it('batches page and category metadata for large results while retaining membership semantics', () => {
    db.transaction(() => {
      for (let index = 0; index < 500; index++) {
        const id = 'game-' + index
        seedR(db, 'games', id, 'game')
        seedPageIdx(db, 'games', 'game', id)
      }
      seedPageIdx(db, 'websites', 'games', 'game-0')
      seedPageIdx(db, 'websites', 'website', 'game-1')
      seedR(db, 'games', 'without-page', 'game')
      seedR(db, 'audio', 'same-id', 'audioFolder')
      seedR(db, 'video', 'same-id', 'video')
      seedPageIdx(db, 'videos', 'video', 'same-id')
      seedPageIdx(db, 'anime-series', 'audio', 'same-id')
      const addCategory = db.prepare('INSERT INTO category_members (id,categoryId,resourceType,resourceId) VALUES (?,?,?,?)')
      addCategory.run('first', CUSTOM_CATEGORY_IDS.cg07, 'audioFolder', 'same-id')
      addCategory.run('second', CUSTOM_CATEGORY_IDS.cg02, 'audioFolder', 'same-id')
      addCategory.run('duplicate', CUSTOM_CATEGORY_IDS.cg07, 'audioFolder', 'same-id')
      addCategory.run('other-identity', CUSTOM_CATEGORY_IDS.cg03, 'video', 'same-id')
      addCategory.run('system-id', 'audio', 'audioFolder', 'same-id')
    })()

    const prepare = vi.spyOn(db, 'prepare')
    try {
      const result = prepareSearch(db, {})
      expect(result.ok).toBe(true)
      expect(result.all).toHaveLength(503)
      const pageIds = new Map(result.all.map(hit => [hit.resourceType + ':' + hit.id, hit.pageId]))
      const expectedLastPage = [...ALLOWED_PAGE_IDS].filter(id => id === 'games' || id === 'websites').pop()
      expect(pageIds.get('games:game-0')).toBe(expectedLastPage)
      expect(pageIds.get('games:game-1')).toBe('games')
      expect(pageIds.get('games:without-page')).toBe('games')
      expect(pageIds.get('audioFolder:same-id')).toBe('audio')
      expect(pageIds.get('video:same-id')).toBe('videos')
      const categories = new Map(result.all.map(hit => [hit.resourceType + ':' + hit.id, hit.customCategoryIds]))
      expect(categories.get('audioFolder:same-id')).toEqual([CUSTOM_CATEGORY_IDS.cg07, CUSTOM_CATEGORY_IDS.cg02])
      expect(categories.get('video:same-id')).toEqual([CUSTOM_CATEGORY_IDS.cg03])
      expect(categories.get('games:game-0')).toEqual([])

      const membershipStatements = prepare.mock.calls.filter(([sql]) =>
        typeof sql === 'string' && /\bFROM\s+"[^"]+_page"/.test(sql)
      )
      expect(membershipStatements).toHaveLength(3 * ALLOWED_PAGE_IDS.size)
      const categoryQueries = prepare.mock.calls.filter(([sql]) =>
        typeof sql === 'string' && /\bFROM\s+category_members\b/.test(sql)
      )
      expect(categoryQueries).toHaveLength(3)
    } finally {
      prepare.mockRestore()
    }
  })

  it('CG-01: system category by page index', () => {
    seedR(db, 'games', 'g1', 'game', ['RPG'])
    seedR(db, 'games', 'g2', 'game', ['SLG'])
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedPageIdx(db, 'games', 'games', 'g1')
    const r = searchSync(db, { categoryIds: ['games'] })
    expect(r.hits.length).toBe(1)
  })

  it('CG-02: custom category by category_members', () => {
    const categoryId = CUSTOM_CATEGORY_IDS.cg02
    expect(validateCategoryId(categoryId)).toBe(true)
    seedR(db, 'games', 'g1', 'game', ['RPG'])
    db.prepare(`INSERT INTO category_members (id,categoryId,resourceType,resourceId) VALUES (?,?,?,?)`).run('cm1', categoryId, 'games', 'g1')
    const r = searchSync(db, { categoryIds: [categoryId] })
    expect(r).not.toHaveProperty('error')
    expect(r.hits.length).toBe(1)
  })

  it('CG-03: folders not in custom categories', () => {
    const categoryId = CUSTOM_CATEGORY_IDS.cg03
    expect(validateCategoryId(categoryId)).toBe(true)
    db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run('f1', 'videos', 'video', JSON.stringify({ name: 'F', tags: [] }), new Date().toISOString(), 1)
    db.prepare(`INSERT INTO category_members (id,categoryId,resourceType,resourceId) VALUES (?,?,?,?)`).run('cm1', categoryId, 'video', 'f1')
    const r = searchSync(db, { categoryIds: [categoryId] })
    expect(r).not.toHaveProperty('error')
    expect(r.hits.filter(h => h.kind === 'folder').length).toBe(0)
    expect(searchSync(db, { categoryIds: ['custom-abc'] })).toHaveProperty('error', 'INVALID_INPUT')
  })

  it('CG-04: media group matched member count', () => {
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedR(db, 'video', 'v2', 'video', ['Drama'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::t', 'Test', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'video', 'v2', 'gallery', 1, now, now)
    const r = searchSync(db, { includeTags: ['Action'] })
    const mg = r.hits.find(h => h.kind === 'mediaGroup')
    expect(mg).toBeTruthy()
    expect(mg.memberCount).toBe(2)
  })

  it('CG-05: media group tag union', () => {
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedR(db, 'video', 'v2', 'video', ['Drama', 'SciFi'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::u', 'Union', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'video', 'v2', 'cover', 1, now, now)
    const r = searchSync(db, {})
    const mg = r.hits.find(h => h.kind === 'mediaGroup')
    expect(mg).toBeTruthy()
    expect(mg.tags.some((t: string) => t.includes('Action') || t.includes('action'))).toBe(true)
  })

  it('CG-06: orphan resource searchable', () => {
    seedR(db, 'games', 'g_orphan', 'game', ['Orphan'])
    const r = searchSync(db, {})
    expect(r.hits.some(h => h.id === 'g_orphan')).toBe(true)
  })

  it('CG-08: media group resourceTypes + anyTags combination (eligible members only)', () => {
    // video 成员 Tag=A, singleImage 成员 Tag=B
    seedR(db, 'video', 'v1', 'video', ['A'])
    seedR(db, 'singleImage', 's1', 'singleImage', ['B'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::combo', 'Combo', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'singleImage', 's1', 'gallery', 1, now, now)

    // resourceTypes=['video'], anyTags=['B']：B 只在不满足 resourceTypes 的 singleImage 成员上 → 不得命中
    const r1 = searchSync(db, { resourceTypes: ['video'], anyTags: ['B'] })
    expect(r1.hits.filter(h => h.kind === 'mediaGroup').length).toBe(0)

    // resourceTypes=['video'], anyTags=['A'] → 命中；matchedMembers 只含 video 成员
    const r2 = searchSync(db, { resourceTypes: ['video'], anyTags: ['A'] })
    const mg2 = r2.hits.find(h => h.kind === 'mediaGroup')
    expect(mg2).toBeTruthy()
    expect(mg2.matchedMembers.map(m => m.resourceId)).toEqual(['v1'])
    expect(mg2.matchedMemberCount).toBe(1)
    // 公开 memberCount 按全组展示契约（展示集合与匹配集合分离）
    expect(mg2.memberCount).toBe(2)

    // resourceTypes=['singleImage'], anyTags=['B'] → 命中
    const r3 = searchSync(db, { resourceTypes: ['singleImage'], anyTags: ['B'] })
    expect(r3.hits.filter(h => h.kind === 'mediaGroup').length).toBe(1)

    // 未指定 resourceTypes 时，A 或 B 均可命中
    const r4 = searchSync(db, { anyTags: ['A'] })
    expect(r4.hits.filter(h => h.kind === 'mediaGroup').length).toBe(1)
    const r5 = searchSync(db, { anyTags: ['B'] })
    expect(r5.hits.filter(h => h.kind === 'mediaGroup').length).toBe(1)
  })

  it('CG-09: forged member cannot hit, cause match, or be folded', () => {
    // 声明 video 但真实行是 audio（身份不匹配的伪造成员）
    seedR(db, 'video', 'v1', 'video', ['A'])
    seedR(db, 'audio', 'a_fake', 'audio', ['FakeTag'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::forged', 'Forged', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'video', 'a_fake', 'gallery', 1, now, now)

    // 伪造成员的 Tag 不得促成命中
    const r1 = searchSync(db, { includeTags: ['FakeTag'] })
    expect(r1.hits.filter(h => h.kind === 'mediaGroup').length).toBe(0)
    // 真实成员的 Tag 正常命中
    const r2 = searchSync(db, { includeTags: ['A'] })
    const mg = r2.hits.find(h => h.kind === 'mediaGroup')
    expect(mg).toBeTruthy()
    expect(mg.matchedMembers.map(m => m.resourceId)).toEqual(['v1'])
    // 伪造成员不被折叠——空查询下 a_fake 作为独立 audio 资源仍可搜索
    const r3 = searchSync(db, {})
    expect(r3.hits.some(h => h.kind === 'mediaGroup' && h.id === 'mg1')).toBe(true)
    expect(r3.hits.some(h => h.kind === 'resource' && h.id === 'a_fake')).toBe(true)
  })

  it('CG-10: forged member tag never enters media group facet entries', () => {
    seedR(db, 'video', 'v1', 'video', ['A'])
    seedR(db, 'audio', 'a_fake', 'audio', ['FakeTag'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::forged2', 'Forged2', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m2', 'mg1', 'video', 'a_fake', 'gallery', 1, now, now)
    // 媒体组 _tagEntries 只含真实验证成员的 Tag 并集（伪造成员的 FakeTag 不得进入）
    const prep = prepareSearch(db, {})
    expect(prep.ok).toBe(true)
    const { mgs } = collectMediaGroups(db, prep.q)
    const mg = mgs.find(m => m.id === 'mg1')
    expect(mg).toBeTruthy()
    expect(mg._tagEntries.map(e => e.tagCanonical)).toEqual(['a'])
    expect(mg._tagEntries.some(e => e.tagCanonical === 'faketag')).toBe(false)
  })

  it('CG-07: media group hits custom category once', () => {
    const categoryId = CUSTOM_CATEGORY_IDS.cg07
    expect(validateCategoryId(categoryId)).toBe(true)
    seedR(db, 'video', 'v1', 'video', ['Action'])
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg1', 'videos', 'v::cc', 'CC', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m1', 'mg1', 'video', 'v1', 'main', 0, now, now)
    db.prepare(`INSERT INTO category_members (id,categoryId,resourceType,resourceId) VALUES (?,?,?,?)`).run('cm1', categoryId, 'video', 'v1')
    const r = searchSync(db, { categoryIds: [categoryId] })
    expect(r).not.toHaveProperty('error')
    expect(r.hits.filter(h => h.kind === 'mediaGroup').length).toBe(1)
  })
})
