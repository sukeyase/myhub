/**
 * recommendation-diversity-bucket 测试（Phase 18 Round 1，设计报告 v6 §4.4）
 *
 * 覆盖：diversityBucket = pageId 非 RecommendationKind；高分全 games + 低分
 * videos/audio → 确定性影响；文件夹按 folder.pageId、媒体组按 group.pageId 入桶；
 * folder/mediaGroup 不被误认为新类型；pageId 映射与
 * IDENTITY_TO_DEFAULT_PAGE_ID / SYSTEM_CATEGORY_SEED 一致。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createRecommendationService, IDENTITY_TO_DEFAULT_PAGE_ID } = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')
const YEAR = 365 * 24 * 3600 * 1000

function createRecDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  return db
}

function seedResource(db, table, id, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `res-${id}`, description: '', tags: overrides.tags || [], isFavorite: false, addedDate: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function seedFolder(db, id, pageId, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `folder-${id}`, description: '', createdAt: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run(id, pageId, resourceType, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'folder', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function makeResolver(statusFn: ((e: any) => string) | string = 'available') {
  return {
    resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
      const m = new Map()
      entities.forEach((e, i) => m.set(i, typeof statusFn === 'function' ? statusFn(e) : statusFn))
      return m
    }),
  }
}

async function queryAll(db, ctx: any, extra: Record<string, unknown> = {}) {
  const shim = db as any
  if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
  const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: makeResolver(), nowFn: () => NOW })
  const r = await svc.query({ context: ctx, limit: 50, ...extra })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}

const freshOf = (addedDate: string) => 1 - Math.min(1, Math.max(0, (NOW - Date.parse(addedDate)) / YEAR))
const baseOf = (tagSim: number) => (0.55 * tagSim + 0.1 * freshOf('2026-01-01')) / 1

describe('内容类型多样性（pageId 桶）', () => {
  it('DIV-01: bucket 是 pageId 而非 kind — 资源与文件夹同 pageId 同桶', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g2', 'game', { tags: ['a'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a'] }) // pageId games 的文件夹
    seedResource(db, 'video', 'v1', 'video', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    // games 桶 3 个 / 4 候选 → 0.05*0.75；videos 1/4 → 0.05*0.25
    const g = data.hits.find(x => x.entityKey === 'resource::games::g1')
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    const v = data.hits.find(x => x.entityKey === 'resource::video::v1')
    expect(g.score).toBeCloseTo(baseOf(1) - 0.05 * 0.75, 10)
    expect(f.score).toBeCloseTo(baseOf(1) - 0.05 * 0.75, 10)
    expect(v.score).toBeCloseTo(baseOf(1) - 0.05 * 0.25, 10)
  })

  it('DIV-02: 媒体组按 group.pageId 入桶（与资源分桶一致）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'audio', 'm1', 'audio', { tags: ['a'], resourcePath: 'D:\\st\\m1' })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('ga','audio','k1','音频组',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','ga','audio','m1','gallery',0,'2026-01-01','2026-01-01')`).run()
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const grp = data.hits.find(x => x.entityKey === 'group::ga')
    const res = data.hits.find(x => x.entityKey === 'resource::games::g1')
    // 2 候选：games(resource) 与 audio(group) → 各 share 0.5
    expect(res.score).toBeCloseTo(baseOf(1) - 0.05 * 0.5, 10)
    expect(grp.score).toBeCloseTo(baseOf(1) - 0.05 * 0.5, 10)
  })

  it('DIV-03: 高分全 games + 低分 videos/audio → 惩罚确定性压低 games', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    for (let i = 0; i < 8; i++) seedResource(db, 'games', `g${i}`, 'game', { tags: ['a'] })
    seedResource(db, 'video', 'v1', 'video', { tags: ['zzz'] }) // tagSim 0
    seedResource(db, 'audio', 'a1', 'audio', { tags: ['zzz'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const games = data.hits.filter(h => h.entityKey.startsWith('resource::games::'))
    expect(games.length).toBe(8)
    // 8 games / 10 候选 → 惩罚 0.04；videos/audio 各 0.1/10 → 0.005
    expect(games[0].score).toBeCloseTo(baseOf(1) - 0.04, 10)
    const v = data.hits.find(x => x.entityKey === 'resource::video::v1')
    expect(v.score).toBeCloseTo(baseOf(0) - 0.005, 10)
  })

  it('DIV-04: 惩罚对排序有确定性影响（重跑结果一致）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'video', 'v1', 'video', { tags: ['a'] })
    const d1 = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const d2 = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    expect(d1.hits.map(h => `${h.entityKey}:${h.score}`)).toEqual(d2.hits.map(h => `${h.entityKey}:${h.score}`))
  })

  it('DIV-05: folder/mediaGroup 不产生新类型（pageId 恒为 10 系统之一）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['a'], resourcePath: 'D:\\st\\m1' })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('ga','audio','k1','组',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','ga','game','m1','gallery',0,'2026-01-01','2026-01-01')`).run()
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const ALLOWED = new Set(['games','software','images','single-image','videos','anime-series','novels','websites','audio','other'])
    for (const h of data.hits) {
      expect(ALLOWED.has(h.pageId)).toBe(true)
      expect(h.pageId).not.toMatch(/^custom-/)
    }
  })

  it('DIV-06: 资源 pageId 映射 = IDENTITY_TO_DEFAULT_PAGE_ID（含 audioFolder→audio）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'manga', 'i1', 'manga', { tags: ['a'] })
    seedResource(db, 'singleImage', 's1', 'singleImage', { tags: ['a'] })
    seedResource(db, 'video', 'v1', 'video', { tags: ['a'] })
    seedResource(db, 'videoFolder', 'vf1', 'videoFolder', { tags: ['a'] })
    seedResource(db, 'audio', 'af1', 'audioFolder', { tags: ['a'] })
    seedResource(db, 'audio', 'au1', 'audio', { tags: ['a'] })
    seedResource(db, 'novel', 'n1', 'novel', { tags: ['a'] })
    seedResource(db, 'website', 'w1', 'website', { tags: ['a'] })
    seedResource(db, 'other', 'o1', 'other', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const byKey = new Map(data.hits.map(h => [h.entityKey, h.pageId]))
    expect(byKey.get('resource::manga::i1')).toBe(IDENTITY_TO_DEFAULT_PAGE_ID['manga'])
    expect(byKey.get('resource::singleImage::s1')).toBe(IDENTITY_TO_DEFAULT_PAGE_ID['singleImage'])
    expect(byKey.get('resource::video::v1')).toBe(IDENTITY_TO_DEFAULT_PAGE_ID['video'])
    expect(byKey.get('resource::videoFolder::vf1')).toBe(IDENTITY_TO_DEFAULT_PAGE_ID['videoFolder'])
    expect(byKey.get('resource::audioFolder::af1')).toBe('audio') // 共表身份收束
    expect(byKey.get('resource::audio::au1')).toBe('audio')
    expect(byKey.get('resource::novel::n1')).toBe('novels')
    expect(byKey.get('resource::website::w1')).toBe('websites')
    expect(byKey.get('resource::other::o1')).toBe('other')
  })

  it('DIV-07: IDENTITY_TO_DEFAULT_PAGE_ID 与 SYSTEM_CATEGORY_SEED 严格互逆', () => {
    const { SYSTEM_CATEGORY_SEED } = require('../../electron/database/category-ids')
    for (const seed of SYSTEM_CATEGORY_SEED) {
      for (const rt of seed.allowedResourceTypes) {
        expect(IDENTITY_TO_DEFAULT_PAGE_ID[rt]).toBe(seed.id)
      }
    }
    // 每个身份都映射到一个系统 pageId
    for (const rt of Object.keys(IDENTITY_TO_DEFAULT_PAGE_ID)) {
      const pid = IDENTITY_TO_DEFAULT_PAGE_ID[rt]
      expect(SYSTEM_CATEGORY_SEED.find(s => s.id === pid).allowedResourceTypes).toContain(rt)
    }
  })

  it('DIV-08: share 基于过滤后的 S_final（被硬过滤的候选不计入分母）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g2', 'game', { tags: ['a', 'nsfw'] }) // 被 exclude 剔除
    seedResource(db, 'video', 'v1', 'video', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { excludeTags: ['nsfw'] })
    const g = data.hits.find(x => x.entityKey === 'resource::games::g1')
    const v = data.hits.find(x => x.entityKey === 'resource::video::v1')
    // S_final = {g1, v1} → games 1/2、videos 1/2
    expect(g.score).toBeCloseTo(baseOf(1) - 0.05 * 0.5, 10)
    expect(v.score).toBeCloseTo(baseOf(1) - 0.05 * 0.5, 10)
  })

  it('DIV-09: finalScore = clamp(baseScore − 0.05×share, 0, 1)', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g2', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    for (const h of data.hits) {
      expect(h.score).toBeGreaterThanOrEqual(0)
      expect(h.score).toBeLessThanOrEqual(1)
      expect(h.score).toBeCloseTo(baseOf(1) - 0.05, 10) // 2 候选同桶 → share 1
    }
  })

  it('DIV-10: 组/折叠文件夹的 pageId 用于多样性（入桶不误判）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    // 媒体组 pageId=audio + 资源 pageId=games + 折叠文件夹 pageId=games
    seedResource(db, 'audio', 'm1', 'audio', { tags: ['a'], resourcePath: 'D:\\st\\m1' })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('ga','audio','k1','音频组',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','ga','audio','m1','gallery',0,'2026-01-01','2026-01-01')`).run()
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['a'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['a'], parentFolderId: 'f1' })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const grp = data.hits.find(x => x.entityKey === 'group::ga')
    const fld = data.hits.find(x => x.entityKey === 'folder::f1')
    // 3 候选：group(audio) + folder(games) + ... 折叠后资源被抑制 → folder + group + g1?
    expect(grp).toBeDefined()
    expect(fld).toBeDefined()
    expect(grp.pageId).toBe('audio')
    expect(fld.pageId).toBe('games')
  })
})
