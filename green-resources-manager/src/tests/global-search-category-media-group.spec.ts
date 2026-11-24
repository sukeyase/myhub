/**
 * global-search-category-media-group 测试（Phase 17 Round 2 v2）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

const { prepareSearch, computeFacets, sortAndPaginate, collectMediaGroups, buildAncestors, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
const { validateCategoryId } = require('../../electron/database/category-ids')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const CUSTOM_CATEGORY_IDS = {
  cg02: 'custom-1700000000000-abcdef12',
  cg03: 'custom-1700000000001-abcdef13',
  cg07: 'custom-1700000000002-abcdef14',
}

function createDb(verbose?: (sql: string) => void) {
  const db = new Database(':memory:', verbose ? { verbose } : undefined)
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

function seedFolder(db, id: string, pageId: string, payload: unknown, resourceType = 'games') {
  db.prepare('INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)')
    .run(id, pageId, resourceType, JSON.stringify(payload), '2026-01-01', 1)
}

function ancestorLookups(statements: string[]) {
  return statements.filter(sql => /\bFROM\s+resource_folders\s+WHERE\s+id\s*=/i.test(sql))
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

  it('bounds actual ancestor lookups for 503 siblings across selected and broadened results', () => {
    const statements: string[] = []
    db.close()
    db = createDb(sql => statements.push(sql))
    db.transaction(() => {
      seedFolder(db, 'root', 'games', { name: 'Root' })
      seedFolder(db, 'branch', 'games', { name: 'Branch', parentFolderId: 'root' })
      for (let index = 0; index < 503; index++) {
        seedR(db, 'games', `sibling-${index}`, 'game', ['focus'], { parentFolderId: 'branch' })
      }
    })()
    statements.length = 0

    const result = prepareSearch(db, { anyTags: ['focus'] })
    expect(result.ok).toBe(true)
    const selected = result.all.filter(hit => hit.kind === 'resource')
    const broadened = result.broaden.filter(hit => hit.kind === 'resource')
    const expected = [{ folderId: 'branch', name: 'Branch' }, { folderId: 'root', name: 'Root' }]
    expect(selected).toHaveLength(503)
    expect(broadened).toHaveLength(503)
    expect(selected.every(hit => JSON.stringify(hit.ancestors) === JSON.stringify(expected))).toBe(true)
    expect(broadened.every(hit => JSON.stringify(hit.ancestors) === JSON.stringify(expected))).toBe(true)
    expect(selected[0].ancestors).not.toBe(selected[1].ancestors)
    expect(selected[0].ancestors).not.toBe(broadened[0].ancestors)
    const lookups = ancestorLookups(statements)
    expect(lookups).toHaveLength(2)
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${lookups[0]}`).all()
    expect(plan.some(row => /\bSEARCH\b.*\bUSING\b.*\bINDEX\b/i.test(row.detail))).toBe(true)
  })

  it('caches missing and invalid rows without crossing page boundaries, then reads changes next request', () => {
    const statements: string[] = []
    db.close()
    db = createDb(sql => statements.push(sql))
    seedFolder(db, 'shared', 'games', { name: 'Before' })
    db.prepare('INSERT INTO resource_folders (id,pageId,resourceType,jsonData) VALUES (?,?,?,?)')
      .run('invalid', 'games', 'games', '{broken')
    for (const id of ['missing-a', 'missing-b']) seedR(db, 'games', id, 'game', [], { parentFolderId: 'missing' })
    for (const id of ['invalid-a', 'invalid-b']) seedR(db, 'games', id, 'game', [], { parentFolderId: 'invalid' })
    seedR(db, 'games', 'same-page', 'game', [], { parentFolderId: 'shared' })
    seedR(db, 'video', 'other-page', 'video', [], { parentFolderId: 'shared' })
    statements.length = 0

    const first = prepareSearch(db, {})
    expect(first.ok).toBe(true)
    const firstById = new Map(first.all.filter(hit => hit.kind === 'resource').map(hit => [hit.id, hit.ancestors]))
    expect(firstById.get('missing-a')).toBeNull()
    expect(firstById.get('missing-b')).toBeNull()
    expect(firstById.get('invalid-a')).toBeNull()
    expect(firstById.get('invalid-b')).toBeNull()
    expect(firstById.get('same-page')).toEqual([{ folderId: 'shared', name: 'Before' }])
    expect(firstById.get('other-page')).toBeNull()
    expect(ancestorLookups(statements)).toHaveLength(3)

    seedFolder(db, 'missing', 'games', { name: 'Added' })
    db.prepare('UPDATE resource_folders SET jsonData=? WHERE id=?').run(JSON.stringify({ name: 'Fixed' }), 'invalid')
    db.prepare('UPDATE resource_folders SET jsonData=? WHERE id=?').run(JSON.stringify({ name: 'After' }), 'shared')
    statements.length = 0
    const second = prepareSearch(db, {})
    expect(second.ok).toBe(true)
    const secondById = new Map(second.all.filter(hit => hit.kind === 'resource').map(hit => [hit.id, hit.ancestors]))
    expect(secondById.get('missing-a')).toEqual([{ folderId: 'missing', name: 'Added' }])
    expect(secondById.get('invalid-a')).toEqual([{ folderId: 'invalid', name: 'Fixed' }])
    expect(secondById.get('same-page')).toEqual([{ folderId: 'shared', name: 'After' }])
    expect(secondById.get('other-page')).toBeNull()
    expect(ancestorLookups(statements)).toHaveLength(3)
  })

  it('does not share mutable malformed folder names between results', () => {
    seedFolder(db, 'unusual', 'games', { name: { label: 'Original' } })
    seedR(db, 'games', 'one', 'game', [], { parentFolderId: 'unusual' })
    seedR(db, 'games', 'two', 'game', [], { parentFolderId: 'unusual' })
    const result = prepareSearch(db, {})
    const one = result.all.find(hit => hit.kind === 'resource' && hit.id === 'one').ancestors[0]
    const two = result.all.find(hit => hit.kind === 'resource' && hit.id === 'two').ancestors[0]
    expect(one.name).toEqual({ label: 'Original' })
    expect(one.name).not.toBe(two.name)
    one.name.label = 'Changed'
    expect(two.name).toEqual({ label: 'Original' })
  })

  it('retains the exported ancestor contract for null, invalid rows, page boundaries, cycles and depth', () => {
    seedFolder(db, 'cycle-a', 'games', { name: 'A', parentFolderId: 'cycle-b' })
    seedFolder(db, 'cycle-b', 'games', { name: 'B', parentFolderId: 'cycle-a' })
    seedFolder(db, 'other-page', 'videos', { name: 'Other' }, 'video')
    seedFolder(db, 'boundary', 'games', { name: 'Boundary', parentFolderId: 'other-page' })
    seedFolder(db, 'invalid-array', 'games', [])
    seedFolder(db, 'invalid-parent', 'games', { name: 'Valid', parentFolderId: 'invalid-array' })
    for (let index = 0; index < 70; index++) {
      seedFolder(db, `depth-${index}`, 'games', { name: `Depth ${index}`, parentFolderId: `depth-${index + 1}` })
    }
    expect(buildAncestors(db, null, 'games')).toBeNull()
    expect(buildAncestors(db, 'missing', 'games')).toBeNull()
    expect(buildAncestors(db, 'invalid-array', 'games')).toBeNull()
    expect(buildAncestors(db, 'invalid-parent', 'games')).toEqual([{ folderId: 'invalid-parent', name: 'Valid' }])
    expect(buildAncestors(db, 'other-page', 'games')).toBeNull()
    expect(buildAncestors(db, 'boundary', 'games')).toEqual([{ folderId: 'boundary', name: 'Boundary' }])
    expect(buildAncestors(db, 'cycle-a', 'games')).toEqual([
      { folderId: 'cycle-a', name: 'A' }, { folderId: 'cycle-b', name: 'B' },
    ])
    const chain = buildAncestors(db, 'depth-0', 'games')
    expect(chain).toHaveLength(64)
    expect(chain[0]).toEqual({ folderId: 'depth-0', name: 'Depth 0' })
    expect(chain[63]).toEqual({ folderId: 'depth-63', name: 'Depth 63' })
  })

  it('shares the request cache across scoped selected and broadened sets without reading other-page ancestors', () => {
    const statements: string[] = []
    db.close()
    db = createDb(sql => statements.push(sql))
    db.exec('ALTER TABLE categories ADD COLUMN kind TEXT')
    db.prepare('INSERT INTO categories (id,kind) VALUES (?,?)').run('games', 'system')
    seedFolder(db, 'root', 'games', { name: 'Root' })
    seedFolder(db, 'branch', 'games', { name: 'Branch', parentFolderId: 'root' })
    seedFolder(db, 'outside', 'videos', { name: 'Outside' }, 'video')
    seedR(db, 'games', 'selected', 'game', ['focus', 'pick'], { parentFolderId: 'branch' })
    seedR(db, 'games', 'broadened', 'game', ['focus'], { parentFolderId: 'branch' })
    seedR(db, 'video', 'excluded', 'video', ['focus', 'pick'], { parentFolderId: 'outside' })
    seedPageIdx(db, 'games', 'games', 'selected')
    seedPageIdx(db, 'games', 'games', 'broadened')
    seedPageIdx(db, 'videos', 'video', 'excluded')
    statements.length = 0

    const result = prepareSearch(db, { categoryIds: ['games'], includeTags: ['focus'], anyTags: ['pick'] })
    expect(result.ok).toBe(true)
    expect(result.all.map(hit => hit.id)).toEqual(['selected'])
    expect(result.broaden.map(hit => hit.id).sort()).toEqual(['broadened', 'selected'])
    expect(result.all[0].ancestors).toEqual([{ folderId: 'branch', name: 'Branch' }, { folderId: 'root', name: 'Root' }])
    expect(result.broaden.every(hit => hit.ancestors.length === 2)).toBe(true)
    const lookups = ancestorLookups(statements)
    expect(lookups).toHaveLength(2)
    expect(lookups.some(sql => sql.includes('outside'))).toBe(false)
  })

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

  it('CG-11: media group display title uses trimmed explicit name then the real main resource name', () => {
    seedR(db, 'video', 'v-main', 'video', [], { name: ' 海岸慢镜 ' })
    seedR(db, 'video', 'v-main-explicit', 'video', [], { name: '另一段素材' })
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg-derived', 'videos', 'videos::manual::mg_internal', '   ', now, now)
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run('mg-explicit', 'videos', 'videos::manual::mg_explicit', '  自定义标题  ', now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m-derived', 'mg-derived', 'video', 'v-main', 'main', 0, now, now)
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run('m-explicit', 'mg-explicit', 'video', 'v-main-explicit', 'main', 0, now, now)

    const derivedResult = searchSync(db, { keyword: '海岸慢镜' })
    const derived = derivedResult.hits.find(h => h.kind === 'mediaGroup')
    expect(derivedResult.total).toBe(1)
    expect(derived).toMatchObject({ id: 'mg-derived', groupId: 'mg-derived', displayName: '海岸慢镜', memberCount: 1 })
    expect(derived.matchedMembers.map(m => m.resourceId)).toEqual(['v-main'])

    const explicitResult = searchSync(db, { keyword: '另一段素材' })
    const explicit = explicitResult.hits.find(h => h.kind === 'mediaGroup')
    expect(explicitResult.total).toBe(1)
    expect(explicit).toMatchObject({ id: 'mg-explicit', groupId: 'mg-explicit', displayName: '自定义标题', memberCount: 1 })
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
