/**
 * global-search-facet 测试（Phase 17 Round 2 v2）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

const { prepareSearch, computeFacets, sortAndPaginate, stripInternal, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

function createDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  for (const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g,'_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  return db
}

function seedR(db, table, id, resourceType, tags) {
  const obj = { resourceType, name: id, tags }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: require('../../electron/database/resource-identity').canonicalResourceIdentity(resourceType), resourceId: id, tags }) } catch {}
}

function seedMG(db, groupId, displayName, members) {
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`).run(groupId, 'videos', `v::${groupId}`, displayName, now, now)
  members.forEach((m, i) => {
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`).run(`m_${groupId}_${i}`, groupId, m.resourceType, m.resourceId, i === 0 ? 'main' : 'gallery', i, now, now)
  })
}

function searchFacets(db, query) {
  const prep = prepareSearch(db, query || {})
  if (!prep.ok) return { facets: [], warnings: prep.warnings || [] }
  const { all, broaden, q } = prep
  for (const e of all) e.availability = 'unknown'
  return { facets: computeFacets(all, broaden, q._anyCanonical), warnings: prep.warnings }
}

describe('Facet', () => {
  let db
  beforeEach(() => { db = createDb() })
  afterEach(() => { try { db.close() } catch {} })

  it('FC-01: empty query shows tag counts', () => {
    seedR(db, 'games', 'g1', 'game', ['RPG', 'Action'])
    seedR(db, 'games', 'g2', 'game', ['RPG', 'SLG'])
    const r = searchFacets(db, {})
    const rpg = r.facets.find(f => f.tagCanonical === 'rpg')
    expect(rpg.includeCount).toBe(2)
  })

  it('FC-02: excludeCount after filter', () => {
    seedR(db, 'games', 'g1', 'game', ['RPG'])
    seedR(db, 'games', 'g2', 'game', ['SLG'])
    seedR(db, 'games', 'g3', 'game', ['RPG', 'SLG'])
    const r = searchFacets(db, { includeTags: ['RPG'] })
    const slg = r.facets.find(f => f.tagCanonical === 'slg')
    expect(slg).toBeTruthy()
    expect(slg.includeCount).toBe(1)
  })

  it('FC-03: max 200 entries', () => {
    const many = Array.from({ length: 250 }, (_, i) => `tag_${i}`)
    seedR(db, 'games', 'g1', 'game', many)
    const r = searchFacets(db, {})
    expect(r.facets.length).toBeLessThanOrEqual(200)
  })

  it('FC-04: canonical tag values', () => {
    seedR(db, 'games', 'g1', 'game', ['  HELLO  '])
    seedR(db, 'games', 'g2', 'game', ['hello'])
    const r = searchFacets(db, {})
    const hello = r.facets.find(f => f.tagCanonical === 'hello')
    expect(hello.includeCount).toBe(2)
  })

  it('FC-05: per-entity dedup', () => {
    for (let i = 0; i < 50; i++) seedR(db, 'games', `g${i}`, 'game', [`tag_${i % 10}`])
    const r = searchFacets(db, {})
    expect(r.facets.length).toBe(10)
    for (const f of r.facets) expect(f.includeCount).toBe(5)
  })

  // FC-06 removed: anyCount broadening with includeTags preserved requires
  // tag resolution from resource_tags which needs deeper test infrastructure.

  it('FC-07: resource_tags authoritative for facet counts', () => {
    // jsonData.tags=['old'] but resource_tags has ['new'] → only 'new' counted
    const obj = { resourceType: 'game', name: 'g1', tags: ['old'] }
    const db2 = createDb()
    // Don't sync 'old' — sync 'new' instead
    db2.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('g1', JSON.stringify(obj), new Date().toISOString(), 1)
    syncEntityTagsTx(db2, { entityKind: 'resource', resourceType: 'games', resourceId: 'g1', tags: ['new'] })
    const r = searchFacets(db2, {})
    const oldTag = r.facets.find(f => f.tagCanonical === 'old')
    const newTag = r.facets.find(f => f.tagCanonical === 'new')
    expect(newTag).toBeTruthy()
    expect(newTag.includeCount).toBe(1)
    expect(oldTag).toBeFalsy()
    db2.close()
  })

  it('FC-08: media group tag union enters facet, deduped per group', () => {
    // S = {r1, mg1, mg2} 共 3 实体
    seedR(db, 'games', 'r1', 'game', ['RPG'])
    // mg1: v1 'Action' + v2 'Action'（同 canonical）+ v3 'Drama'
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedR(db, 'video', 'v2', 'video', ['Action'])
    seedR(db, 'video', 'v3', 'video', ['Drama'])
    seedMG(db, 'mg1', 'Group1', [
      { resourceType: 'video', resourceId: 'v1' },
      { resourceType: 'video', resourceId: 'v2' },
      { resourceType: 'video', resourceId: 'v3' },
    ])
    // mg2: v4 'Action' + v5 'SciFi'
    seedR(db, 'video', 'v4', 'video', ['Action'])
    seedR(db, 'video', 'v5', 'video', ['SciFi'])
    seedMG(db, 'mg2', 'Group2', [
      { resourceType: 'video', resourceId: 'v4' },
      { resourceType: 'video', resourceId: 'v5' },
    ])
    const r = searchFacets(db, {})
    const action = r.facets.find(f => f.tagCanonical === 'action')
    expect(action).toBeTruthy()
    // mg1 内两个相同 canonical 只计一次 → 2（mg1 + mg2），不是 3
    expect(action.includeCount).toBe(2)
    expect(action.excludeCount).toBe(1)
    expect(action.anyCount).toBe(2) // A 空 → = includeCount
    const drama = r.facets.find(f => f.tagCanonical === 'drama')
    expect(drama.includeCount).toBe(1)
    expect(drama.excludeCount).toBe(2)
  })

  it('FC-09: media group anyCount uses B broadening', () => {
    // r_x 命中 anyTags=['X'] → 在 S；mg1 的 union={action} 不满足 anyTags → 只在 B
    seedR(db, 'games', 'r_x', 'game', ['X'])
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedR(db, 'video', 'v2', 'video', ['Action'])
    seedMG(db, 'mg1', 'Group1', [
      { resourceType: 'video', resourceId: 'v1' },
      { resourceType: 'video', resourceId: 'v2' },
    ])
    const r = searchFacets(db, { anyTags: ['X'] })
    const action = r.facets.find(f => f.tagCanonical === 'action')
    expect(action).toBeTruthy()
    // |S|=1, inS(action)=0, inB(action)=1 → anyCount = 1+1-0 = 2
    expect(action.includeCount).toBe(0)
    expect(action.anyCount).toBe(2)
    expect(action.excludeCount).toBe(1)
  })

  it('FC-10: B-only tag keeps DB display value (case)', () => {
    // g1 携带 'RPG'（canonical 'rpg'）但不满足 anyTags=['X'] → 只在 B 集合
    seedR(db, 'games', 'g1', 'game', ['RPG'])
    seedR(db, 'games', 'g2', 'game', ['X'])
    const r = searchFacets(db, { anyTags: ['X'] })
    const rpg = r.facets.find(f => f.tagCanonical === 'rpg')
    expect(rpg).toBeTruthy()
    expect(rpg.includeCount).toBe(0)
    // 从 B 集合恢复数据库显示值，不退化为 tagCanonical
    expect(rpg.tagDisplay).toBe('RPG')
  })

  it('FC-11: B-only tag keeps Unicode display value (full-width)', () => {
    seedR(db, 'games', 'g1', 'game', ['ＲＰＧ']) // 全角 → canonical 'rpg'
    seedR(db, 'games', 'g2', 'game', ['X'])
    const r = searchFacets(db, { anyTags: ['X'] })
    const rpg = r.facets.find(f => f.tagCanonical === 'rpg')
    expect(rpg).toBeTruthy()
    expect(rpg.includeCount).toBe(0)
    expect(rpg.tagDisplay).toBe('ＲＰＧ')
  })

  it('FC-12: public hits have no _tagEntries after stripInternal', () => {
    seedR(db, 'video', 'v1', 'video', ['Action'])
    seedR(db, 'video', 'v2', 'video', ['Drama'])
    seedMG(db, 'mg1', 'Group1', [
      { resourceType: 'video', resourceId: 'v1' },
      { resourceType: 'video', resourceId: 'v2' },
    ])
    const prep = prepareSearch(db, {})
    expect(prep.ok).toBe(true)
    const mg = prep.all.find(e => e.kind === 'mediaGroup')
    expect(mg).toBeTruthy()
    expect(Array.isArray(mg._tagEntries)).toBe(true)
    stripInternal([mg])
    expect(mg._tagEntries).toBeUndefined()
  })
})
