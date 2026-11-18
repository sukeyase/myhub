/**
 * recommendation-scoring 测试（Phase 18 Round 1，设计报告 v6 §四）
 *
 * 覆盖：加权 Jaccard（context/home）；weights 默认/边界/全 0 回退/非法；
 * 无 Tag 降级；排除自身；fav/act/fresh；include/exclude/any 硬过滤不评分；
 * resource_tags 0 行不回退；typeDivPenalty 基于 pageId 非 RecommendationKind；
 * finalScore∈[0,1]；三级排序键；drive-offline 整体尾排。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createRecommendationService, DEFAULT_WEIGHTS, computeTagSimContext, computeTagSimHome, computeFresh, weightedScore, clamp01, normalizeWeights, validateTags, IDENTITY_TO_DEFAULT_PAGE_ID } = require('../../electron/services/recommendation-service')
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
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `folder-${id}`, description: '', ...overrides }
  db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run(id, pageId, resourceType, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'folder', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function seedActivity(db, id, resourceType, resourceId, occurredAt) {
  db.prepare(`INSERT INTO resource_activity (id,resourceId,resourceType,pageId,action,occurredAt) VALUES (?,?,?,?,?,?)`).run(id, resourceId, resourceType, 'games', 'view', occurredAt)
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

function makeService(db, resolver?: any, nowFn: () => number = () => NOW) {
  // 服务每次 query 后 finally 关闭连接；测试共享同一连接，垫片 close 保持可用
  const shim = db as any
  if (shim.__shimmed !== true) {
    shim.__shimmed = true
    shim.close = () => {}
  }
  return createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver ?? makeResolver(), nowFn })
}

async function queryAll(db, ctx, opts: Record<string, unknown> = {}, resolver?: any) {
  const svc = makeService(db, resolver)
  const r = await svc.query({ context: ctx, limit: 50, ...opts })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}

describe('加权 Jaccard — context 模式', () => {
  it('SC-01: 完全重叠 → tagSim = 1', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg', 'action'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg', 'action'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(1, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-02: 部分重叠 → 交集/并集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b', 'c'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(2 / 3, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-03: 无交集 → tagSim = 0，仍可因 fav/act/fresh 得分', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['zzz'], isFavorite: true })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(0, 1, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-04: 来源无 Tag → tagSim 恒 0', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: [] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    // 两候选同 pageId=games → share=1 → 惩罚 0.05；baseScore=0.0417 < 0.05 → clamp 到 0
    for (const h of data.hits) {
      expect(h.score).toBe(0)
    }
    // 无 Tag 来源 → 全部候选 tagSim=0（仅非 Tag 信号）
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    if (!r.ok) throw new Error(r.code)
    for (const h of r.data.hits) {
      // tagSim=0 无 tag-overlap，但 fresh>0 + freshness 权重>0 → recently-added
    expect(h.reasons.map(r=>r.code)).toContain('recently-added')
    }
  })

  it('SC-05: home 模式 — 兴趣加权 Jaccard 按 W 计算', async () => {
    const db = createRecDb()
    // 最近活动资源 tags: [a, b]
    seedResource(db, 'games', 'act1', 'game', { tags: ['a', 'b'] })
    seedActivity(db, 'act-1', 'game', 'act1', '2026-07-31T00:00:00Z')
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })      // W(a)/U
    seedResource(db, 'games', 'c2', 'game', { tags: ['a', 'b'] }) // (W(a)+W(b))/U
    seedResource(db, 'games', 'c3', 'game', { tags: ['x'] })      // 0
    const data = await queryAll(db, { kind: 'home' })
    // idx=0 → w=1.0；U = {a:1, b:1}，UTotal=2
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const c2 = data.hits.find(x => x.entityKey === 'resource::games::c2')
    expect(c1.score).toBeCloseTo(weightedScore(0.5, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
    expect(c2.score).toBeCloseTo(weightedScore(1, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
    expect(data.hits.find(x => x.entityKey === 'resource::games::c3').score)
      .toBeLessThan(c1.score)
  })

  it('SC-06: home 模式 — 同资源多动作只留最新（去重后前 10）', async () => {
    const db = createRecDb()
    // 同一资源两次动作 → 只保留最新一条
    seedResource(db, 'games', 'act1', 'game', { tags: ['a'] })
    seedActivity(db, 'a1', 'game', 'act1', '2026-07-10T00:00:00Z')
    seedActivity(db, 'a2', 'game', 'act1', '2026-07-30T00:00:00Z')
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'home' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    // 去重后只有 1 条活动，idx=0 → w=1.0
    expect(c1.score).toBeCloseTo(weightedScore(1, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-07: home 模式 — 收藏 +0.2 且上限 1.0；0.9 衰减', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'act1', 'game', { tags: ['a'] })
    seedActivity(db, 'a1', 'game', 'act1', '2026-07-31T00:00:00Z')
    seedResource(db, 'games', 'act2', 'game', { tags: ['b'] })
    seedActivity(db, 'a2', 'game', 'act2', '2026-07-30T00:00:00Z')
    seedResource(db, 'games', 'act3', 'game', { tags: ['c'], isFavorite: true })
    seedActivity(db, 'a3', 'game', 'act3', '2026-07-29T00:00:00Z')
    seedResource(db, 'games', 'cA', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'cB', 'game', { tags: ['b'] })
    seedResource(db, 'games', 'cC', 'game', { tags: ['c'] })
    const data = await queryAll(db, { kind: 'home' })
    const a = data.hits.find(x => x.entityKey === 'resource::games::cA')
    const b = data.hits.find(x => x.entityKey === 'resource::games::cB')
    const c = data.hits.find(x => x.entityKey === 'resource::games::cC')
    // idx0 w=1.0；idx1 w=0.9；idx2 w=0.9^2=0.81 +0.2 → min(1.0, 1.01)=1.0
    const UTotal = 1.0 + 0.9 + 1.0
    const tagA = computeTagSimHome(new Map([['a', 1], ['b', 0.9], ['c', 1]]), UTotal, new Set(['a']))
    const tagB = computeTagSimHome(new Map([['a', 1], ['b', 0.9], ['c', 1]]), UTotal, new Set(['b']))
    const tagC = computeTagSimHome(new Map([['a', 1], ['b', 0.9], ['c', 1]]), UTotal, new Set(['c']))
    expect(a.score).toBeCloseTo(weightedScore(tagA, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
    expect(b.score).toBeCloseTo(weightedScore(tagB, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
    expect(c.score).toBeCloseTo(weightedScore(tagC, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-08: home 模式 — U 为空（无活动）→ tagSim 恒 0', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'home' })
    // U 空 → tagSim=0；无其他信号 → baseScore = 0.1*0.5/1 = 0.05 → finalScore 0.05-0.05=0，仍产生候选
    expect(data.hits.length).toBe(1)
    expect(data.hits[0].score).toBeCloseTo(0, 10)
  })
})

describe('weights', () => {
  it('SC-09: 默认权重生效', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(1, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-10: 部分覆盖合并（未指定项用默认值）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { weights: { tag: 1.0 } })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const w = { tag: 1.0, favorite: 0.2, activity: 0.15, freshness: 0.1 }
    expect(h.score).toBeCloseTo(weightedScore(1, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), w) - 0.05, 10)
  })

  it('SC-11: 全 0 权重 → 回退默认 + warning', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, weights: { tag: 0, favorite: 0, activity: 0, freshness: 0 } })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.warnings).toContain('weights_all_zero_fallback')
  })

  it('SC-12: 负数权重 → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'home' }, weights: { tag: -0.1 } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })

  it('SC-13: NaN 权重 → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'home' }, weights: { tag: NaN } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })

  it('SC-14: 权重 > 1 → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'home' }, weights: { activity: 1.5 } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })

  it('SC-15: 非数字权重 → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'home' }, weights: { favorite: 'yes' } } as any)
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })

  it('SC-16: normalizeWeights 全 0 回退 + 默认值快照', async () => {
    const r1 = normalizeWeights({ tag: 0, favorite: 0, activity: 0, freshness: 0 })
    expect(r1.warnings).toContain('weights_all_zero_fallback')
    expect(r1.weights).toEqual({ ...DEFAULT_WEIGHTS })
    const r2 = normalizeWeights(undefined)
    expect(r2.warnings).toEqual([])
    expect(r2.weights).toEqual({ ...DEFAULT_WEIGHTS })
  })
})

describe('信号 — fav / act / fresh', () => {
  it('SC-17: 收藏信号提升得分', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'fav1', 'game', { tags: ['a'], isFavorite: true })
    seedResource(db, 'games', 'nofav', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const fav = data.hits.find(x => x.entityKey === 'resource::games::fav1')
    const nofav = data.hits.find(x => x.entityKey === 'resource::games::nofav')
    expect(fav.score).toBeGreaterThan(nofav.score)
  })

  it('SC-18: 活动信号 cap 3', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    for (let i = 0; i < 7; i++) seedActivity(db, `x${i}`, 'game', 'c1', `2026-07-${String(10 + i).padStart(2, '0')}T00:00:00Z`)
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(1, 0, 3 / 3, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-19: freshness 时间衰减', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'old1', 'game', { tags: ['a'], addedDate: '2020-01-01' })
    seedResource(db, 'games', 'new1', 'game', { tags: ['a'], addedDate: '2026-07-01' })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const old = data.hits.find(x => x.entityKey === 'resource::games::old1')
    const nw = data.hits.find(x => x.entityKey === 'resource::games::new1')
    expect(nw.score).toBeGreaterThan(old.score)
  })

  it('SC-20: 缺 createdAt → fresh = 0.5', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    db.prepare(`UPDATE games SET jsonData=? WHERE id='c1'`).run(JSON.stringify({ resourceType: 'game', name: 'c1', tags: ['a'] }))
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(1, 0, 0, 0.5, DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-21: computeFresh 纯函数边界', async () => {
    expect(computeFresh(null, NOW)).toBe(0.5)
    expect(computeFresh(NOW, NOW)).toBe(1)
    expect(computeFresh(NOW - YEAR, NOW)).toBe(0)
    expect(computeFresh(NOW - YEAR / 2, NOW)).toBe(0.5)
    expect(computeFresh(NOW + 100000, NOW)).toBe(1) // 未来时间 → 0 天龄
  })
})

describe('Tag 硬过滤（不参与评分）', () => {
  it('SC-22: includeTags AND 过滤', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, includeTags: ['a', 'b'], limit: 50 })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.hits.map(h => h.entityKey)).toEqual(['resource::games::c1'])
  })

  it('SC-23: anyTags OR 过滤', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['x'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['b'] })
    seedResource(db, 'games', 'c3', 'game', { tags: ['c'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, anyTags: ['a', 'b'], limit: 50 })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.hits.map(h => h.entityKey).sort()).toEqual(['resource::games::c1', 'resource::games::c2'])
  })

  it('SC-24: excludeTags 剔除', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['x'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'z'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, excludeTags: ['z'], limit: 50 })
    if (!r.ok) throw new Error(r.code)
    expect(r.data.hits.map(h => h.entityKey)).toEqual(['resource::games::c2'])
  })

  it('SC-25: 硬过滤后匹配度满分也不因过滤加分（评分与过滤独立）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    // tagSim 按 Jaccard = 1/2，过滤参数不进入评分
    expect(h.score).toBeCloseTo(weightedScore(0.5, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-26: resource_tags 0 行 → 不回退 jsonData.tags（tagSim=0）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    // c1 的 jsonData.tags=['a'] 但 resource_tags 无行
    const obj = { resourceType: 'game', name: 'c1', tags: ['a'] }
    db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('c1', JSON.stringify(obj), new Date().toISOString(), 1)
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.tags).toEqual([])
    // baseScore = 0.1*0.4167 = 0.0417 < 惩罚 0.05 → clamp 到 0
    expect(h.score).toBe(0)
  })

  it('SC-27: 非法 tag 输入 → INVALID_INPUT（非字符串/不可规范化）', async () => {
    const svc = makeService(createRecDb())
    const r1 = await svc.query({ context: { kind: 'home' }, includeTags: ['ok', 42] } as any)
    expect(r1.ok).toBe(false)
    const r2 = await svc.query({ context: { kind: 'home' }, anyTags: ['Bad\x00Tag'] })
    expect(r2.ok).toBe(false)
  })

  it('SC-28: 超过 10 个 tag → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'home' }, excludeTags: Array.from({ length: 11 }, (_, i) => `t${i}`) })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })
})

describe('排除自身与 context', () => {
  it('SC-29: resource context 排除自身', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    expect(data.hits.find(x => x.entityKey === 'resource::games::src')).toBeUndefined()
  })

  it('SC-30: folder context 排除自身', async () => {
    const db = createRecDb()
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a'], physicalFolderPath: 'D:\\folders\\f1' })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'folder', folderId: 'f1', pageId: 'games' })
    expect(data.hits.find(x => x.entityKey === 'folder::f1')).toBeUndefined()
  })

  it('SC-31: mediaGroup context 排除自身 + 全体 allValidMembers', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'm1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'm2', 'game', { tags: ['b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','games','k1','组1',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','g1','game','m1','gallery',0,'2026-01-01','2026-01-01'),('gm2','g1','game','m2','gallery',1,'2026-01-01','2026-01-01')`).run()
    const data = await queryAll(db, { kind: 'mediaGroup', groupId: 'g1', pageId: 'games' })
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::m1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::m2')).toBeUndefined()
    // T_c = 成员并集 {a,b}
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1).toBeDefined()
  })

  it('SC-32: 来源文件夹 Tag 来自 entityKind=folder', async () => {
    const db = createRecDb()
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b', 'c'] })
    const data = await queryAll(db, { kind: 'folder', folderId: 'f1', pageId: 'games' })
    const h = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h.score).toBeCloseTo(weightedScore(2 / 3, 0, 0, computeFresh(Date.parse('2026-01-01'), NOW), DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('SC-33: CONTEXT_NOT_FOUND', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'ghost' } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('CONTEXT_NOT_FOUND')
  })

  it('SC-34: CONTEXT_TYPE_MISMATCH（同 id 但身份不同）', async () => {
    const db = createRecDb()
    // 真实行是 audioFolder，context 声称 audio
    seedResource(db, 'audio', 'a1', 'audioFolder', { tags: ['x'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'audio', resourceId: 'a1' } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('CONTEXT_TYPE_MISMATCH')
  })

  it('SC-35: folder context 类型不匹配（pageId 不一致）', async () => {
    const db = createRecDb()
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r = await svc.query({ context: { kind: 'folder', folderId: 'f1', pageId: 'audio' } })
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('CONTEXT_TYPE_MISMATCH')
  })

  it('SC-36: 非法 context kind → INVALID_INPUT', async () => {
    const svc = makeService(createRecDb())
    const r = await svc.query({ context: { kind: 'bogus' } } as any)
    expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
  })

  it('SC-37: 非法 limit → INVALID_INPUT（0 / 51 / 非整数）', async () => {
    const svc = makeService(createRecDb())
    for (const bad of [0, 51, 2.5, '10']) {
      const r = await svc.query({ context: { kind: 'home' }, limit: bad } as any)
      expect(r.ok).toBe(false); if (!r.ok) expect(r.code).toBe('INVALID_INPUT')
    }
  })
})

describe('空 Tag 约束等价（无硬过滤时不构造过滤集合）', () => {
  /** 组 fixture：与既有 media-group spec 的 seedGroup 同构（本文件独立可运行） */
  function seedGroupLocal(db, id, pageId, displayName, memberDefs: Array<{ resourceId: string; resourceType: string }>) {
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`)
      .run(id, pageId, `key-${id}`, displayName, '2026-01-01', '2026-01-01')
    memberDefs.forEach((m, i) => {
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`)
        .run(`gm-${id}-${i}`, id, m.resourceType, m.resourceId, 'gallery', i, '2026-01-01', '2026-01-01')
    })
  }

  it('SC-45: 三组约束全为显式空数组 → 与缺省结果逐项一致（资源/文件夹/媒体组 eligibility）', async () => {
    const db = createRecDb()
    const close = db.close.bind(db)
    try {
      seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
      seedResource(db, 'games', 'c1', 'game', { tags: ['rpg', 'action'] })
      seedResource(db, 'games', 'c2', 'game', { tags: [] })
      seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\st\\f1', createdAt: '2026-01-01' })
      seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
      seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
      seedGroupLocal(db, 'mg1', 'games', 'G1', [
        { resourceId: 'm1', resourceType: 'game' },
        { resourceId: 'm2', resourceType: 'game' },
      ])
      // m2 缺盘：hard eligibility 仍只保留 available/drive-offline 成员
      const resolver = makeResolver((e: any) => (e.resourcePath === 'D:\\st\\m2' ? 'missing' : 'available'))
      const rctx = { kind: 'resource', resourceType: 'game', resourceId: 'src' }
      const fctx = { kind: 'folder', folderId: 'f1', pageId: 'games' }
      const gctx = { kind: 'mediaGroup', groupId: 'mg1', pageId: 'games' }

      const baseR = await queryAll(db, rctx, {}, resolver)
      const emptyR = await queryAll(db, rctx, { includeTags: [], anyTags: [], excludeTags: [] }, resolver)
      expect(emptyR).toEqual(baseR)
      expect(baseR.hits.some(h => h.entityKey === 'resource::games::m2')).toBe(false)
      expect(baseR.hits.some(h => h.entityKey === 'folder::f1')).toBe(true)

      const baseF = await queryAll(db, fctx, {}, resolver)
      const emptyF = await queryAll(db, fctx, { includeTags: [], anyTags: [], excludeTags: [] }, resolver)
      expect(emptyF).toEqual(baseF)

      // mediaGroup context：T_c = eligibleMembers 并集也在 eligibility 走同一判断
      const baseG = await queryAll(db, gctx, {}, resolver)
      const emptyG = await queryAll(db, gctx, { includeTags: [], anyTags: [], excludeTags: [] }, resolver)
      expect(emptyG).toEqual(baseG)
    } finally {
      close()
    }
  })

  it('SC-46: 任一单组约束非空 → 仍走原硬过滤（includeTags 排除全部）', async () => {
    const db = createRecDb()
    const close = db.close.bind(db)
    try {
      seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
      seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'] })
      const rctx = { kind: 'resource', resourceType: 'game', resourceId: 'src' }
      const none = await queryAll(db, rctx, { includeTags: [], anyTags: [], excludeTags: [] })
      expect(none.hits.map(h => h.entityKey)).toEqual(['resource::games::c1'])
      const blocked = await queryAll(db, rctx, { includeTags: ['never'], anyTags: [], excludeTags: [] })
      expect(blocked.hits).toEqual([])
      expect(blocked.total).toBe(0)
      const hit = await queryAll(db, rctx, { includeTags: [], anyTags: ['rpg'], excludeTags: [] })
      expect(hit.hits.map(h => h.entityKey)).toEqual(['resource::games::c1'])
    } finally {
      close()
    }
  })

  it('SC-47: include/any/exclude 组合仍正确（资源候选）', async () => {
    const db = createRecDb()
    const close = db.close.bind(db)
    try {
      seedResource(db, 'games', 'src', 'game', { tags: ['src'] })
      seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
      seedResource(db, 'games', 'c2', 'game', { tags: ['a', 'e'] })
      seedResource(db, 'games', 'c3', 'game', { tags: ['a', 'c'] })
      // 文件夹自身 tags ['c','z']：缺少 includeTags['a']，先被硬过滤排除
      seedFolder(db, 'f1', 'games', 'game', { tags: ['c', 'z'], createdAt: '2026-01-01' })
      const ctx = { kind: 'resource', resourceType: 'game', resourceId: 'src' }
      const data = await queryAll(db, ctx, { includeTags: ['a'], anyTags: ['b', 'c'], excludeTags: ['e'] })
      // c1（a+b）与 c3（a+c）满足 includeTags/anyTags；c2 被 excludeTags['e']，f1 缺少 includeTags['a']
      expect(data.hits.map(h => h.entityKey).sort()).toEqual(['resource::games::c1', 'resource::games::c3'])
      expect(data.total).toBe(2)
    } finally {
      close()
    }
  })

  it('SC-48: 媒体组成员 hard filter — excludeTags 剔除成员后保留组且只保留 m2（无硬过滤时行为不变）', async () => {
    const db = createRecDb()
    const close = db.close.bind(db)
    try {
      seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
      seedResource(db, 'games', 'm1', 'game', { tags: ['rpg', 'nsfw'] })
      seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'] })
      seedGroupLocal(db, 'mg1', 'games', 'G1', [
        { resourceId: 'm1', resourceType: 'game' },
        { resourceId: 'm2', resourceType: 'game' },
      ])
      const ctx = { kind: 'resource', resourceType: 'game', resourceId: 'src' }
      const all = await queryAll(db, ctx, { includeTags: [], anyTags: [], excludeTags: [] })
      const gAll = all.hits.find(h => h.entityKey === 'group::mg1')
      expect(gAll).toBeDefined()
      expect(gAll.matchedMembers.map((m: any) => m.resourceId).sort()).toEqual(['m1', 'm2'])

      const excl = await queryAll(db, ctx, { excludeTags: ['nsfw'] })
      const gExcl = excl.hits.find(h => h.entityKey === 'group::mg1')
      expect(gExcl).toBeDefined()
      expect(gExcl.matchedMembers.map((m: any) => m.resourceId)).toEqual(['m2'])
      expect(excl.hits.find(h => h.entityKey === 'resource::games::m1')).toBeUndefined()
    } finally {
      close()
    }
  })
})

describe('排序与多样性', () => {
  it('SC-38: 三级排序键 — availabilityRank → finalScore DESC → entityKey ASC', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'x2', 'game', { tags: ['a'], resourcePath: 'D:\\x\\x2' })
    seedResource(db, 'games', 'x1', 'game', { tags: ['a'], resourcePath: 'D:\\x\\x1' })
    seedResource(db, 'games', 'y1', 'game', { tags: ['b'], resourcePath: 'D:\\y\\y1' }) // tagSim=0 → 低分
    const svc = makeService(db, makeResolver((e: any) => (e.resourcePath && e.resourcePath.includes('x1') ? 'drive-offline' : 'available')))
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    if (!r.ok) throw new Error(r.code)
    const order = r.data.hits.map(h => h.entityKey)
    // x1 drive-offline 整体尾排；x2/y1 available 按分数；y1 低分在 x2 后
    expect(order[order.length - 1]).toBe('resource::games::x1')
    expect(order[0]).toBe('resource::games::x2')
  })

  it('SC-39: 同分按 entityKey ASC（localeCompare）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'b1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'a1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    expect(data.hits[0].entityKey).toBe('resource::games::a1')
    expect(data.hits[1].entityKey).toBe('resource::games::b1')
  })

  it('SC-40: finalScore clamp 0..1', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { weights: { tag: 1, favorite: 1, activity: 1, freshness: 1 } })
    for (const h of data.hits) expect(h.score).toBeGreaterThanOrEqual(0)
    expect(Math.max(...data.hits.map(h => h.score))).toBeLessThanOrEqual(1)
  })

  it('SC-41: typeDivPenalty 基于 pageId 而非 kind', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    // 同 pageId=games 的两类实体：资源 + 文件夹 → 同桶
    seedResource(db, 'games', 'g1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'g2', 'game', { tags: ['a'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['a'] })
    seedResource(db, 'video', 'v1', 'video', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const g = data.hits.filter(x => x.entityKey.startsWith('resource::games::g'))
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    const v = data.hits.find(x => x.entityKey === 'resource::video::v1')
    // games 桶 3 个 / 4 个候选 → 惩罚 0.05*0.75；videos 桶 1/4 → 0.05*0.25
    const fresh = computeFresh(Date.parse('2026-01-01'), NOW)
    const base = weightedScore(1, 0, 0, fresh, DEFAULT_WEIGHTS)
    // 文件夹 jsonData 无 createdAt → fresh=0.5
    const baseFolder = weightedScore(1, 0, 0, 0.5, DEFAULT_WEIGHTS)
    expect(g[0].score).toBeCloseTo(base - 0.05 * 0.75, 10)
    expect(f.score).toBeCloseTo(baseFolder - 0.05 * 0.75, 10) // 文件夹按 folder.pageId 入桶
    expect(v.score).toBeCloseTo(base - 0.05 * 0.25, 10)
  })

  it('SC-42: limit 截断 + 默认 10', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    for (let i = 0; i < 15; i++) seedResource(db, 'games', `c${i}`, 'game', { tags: ['a'] })
    const svc = makeService(db)
    const r1 = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
    if (!r1.ok) throw new Error(r1.code)
    expect(r1.data.hits.length).toBe(10)
    expect(r1.data.total).toBe(10)
    const r2 = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 3 })
    if (!r2.ok) throw new Error(r2.code)
    expect(r2.data.hits.length).toBe(3)
  })

  it('SC-43: IDENTITY_TO_DEFAULT_PAGE_ID 与 SYSTEM_CATEGORY_SEED 逆映射一致', async () => {
    const { SYSTEM_CATEGORY_SEED } = require('../../electron/database/category-ids')
    for (const seed of SYSTEM_CATEGORY_SEED) {
      for (const rt of seed.allowedResourceTypes) {
        // 每个系统分类允许的身份，其默认 pageId 应回到该分类
        expect(IDENTITY_TO_DEFAULT_PAGE_ID[rt]).toBe(seed.id)
      }
    }
    // audio 页面允许 audio + audioFolder 两个身份，两者都映射回 audio
    expect(IDENTITY_TO_DEFAULT_PAGE_ID['audio']).toBe('audio')
    expect(IDENTITY_TO_DEFAULT_PAGE_ID['audioFolder']).toBe('audio')
  })

  it('SC-44: validateTags 去重 + 规范化', async () => {
    const r = validateTags(['RPG', 'rpg', '　ＡＣＴＩＯＮ　', 'ok tag'])
    expect(r.tags).toEqual(['rpg', 'action', 'ok tag'])
    const r2 = validateTags([])
    expect(r2.tags).toEqual([])
    const r3 = validateTags(undefined)
    expect(r3.tags).toEqual([])
  })
})

// ===== Round 3: penalty 数值测试 =====
describe('Penalty 评分（computeTagSim 纯函数）', () => {
  const Tc = new Set(['rpg', 'action', 'puzzle'])
  const Ta = new Set(['rpg', 'action'])

  it('无 penalty → 与旧结果一致: 2/3', () => {
    expect(computeTagSimContext(Tc, Ta, null)).toBeCloseTo(2 / 3, 5)
  })

  it('penalty=0 → 无影响', () => {
    expect(computeTagSimContext(Tc, Ta, { rpg: 0, action: 0 })).toBeCloseTo(2 / 3, 5)
  })

  it('penalty=0.5 on both → adjusted=(0.5+0.5)/3=0.333', () => {
    expect(computeTagSimContext(Tc, Ta, { rpg: 0.5, action: 0.5 })).toBeCloseTo(1 / 3, 5)
  })

  it('penalty=0.99 → 不低于 0.01', () => {
    const score = computeTagSimContext(Tc, new Set(['action']), { action: 0.99 })
    expect(score).toBeGreaterThan(0)
    expect(score).toBeCloseTo(0.01 / 3, 3)
  })

  it('部分 penalty: rpg=0.5, action=0 → adjusted=(0.5+1)/3=0.5', () => {
    expect(computeTagSimContext(Tc, Ta, { rpg: 0.5 })).toBeCloseTo(1.5 / 3, 5)
  })

  it('分母不因 penalty 变化: Ta 相同、penalty 不同 → rawUnion 相同', () => {
    const s1 = computeTagSimContext(Tc, Ta, null)
    const s2 = computeTagSimContext(Tc, Ta, { rpg: 0.9, action: 0.9 })
    // rawUnion = 3, adjusted varies but denominator stays 3
    expect(s1).toBeGreaterThan(s2) // penalty reduces score
    expect(s2).toBeGreaterThan(0)  // but > 0 due to 0.01 clamp
  })

  // Home 模式测试
  it('home: 无 penalty → 原始权重', () => {
    const W = new Map([['rpg', 3], ['action', 2], ['puzzle', 1]])
    expect(computeTagSimHome(W, 6, Ta, null)).toBeCloseTo(5 / 6, 5)
  })

  it('home: rpg=0.5 → weight 3×(1-0.5)=1.5, action=2 → (1.5+2)/6=0.583', () => {
    const W = new Map([['rpg', 3], ['action', 2], ['puzzle', 1]])
    expect(computeTagSimHome(W, 6, Ta, { rpg: 0.5 })).toBeCloseTo(3.5 / 6, 5)
  })

  it('home: 全 penalty=0.99 → min 0.01 clamp', () => {
    const W = new Map([['rpg', 3], ['action', 2]])
    const score = computeTagSimHome(W, 5, Ta, { rpg: 0.99, action: 0.99 })
    expect(score).toBeGreaterThan(0)
  })
})

// ===== Round 3 v3: penalty 服务集成测试（:memory: DB + createRecommendationService().query()）=====
describe('Penalty 服务集成（query 全链路）', () => {
  it('PEN-INT-1: context query 精确 penalty 分数（weightedScore 期望值）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    const fresh = computeFresh(Date.parse('2026-01-01'), NOW)
    // 无 penalty：tagSim=1 → score = weightedScore(1,0,0,fresh) - sharePenalty(0.05)
    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const hBase = base.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hBase.score).toBeCloseTo(weightedScore(1, 0, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 10)
    // penalty a=0.5,b=0.5 → adjusted=(0.5+0.5)/2=0.5 → tagSim=0.5
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.5, b: 0.5 } })
    const hPen = pen.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hPen.score).toBeCloseTo(weightedScore(0.5, 0, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 10)
    // penalty=0.99 → adjusted=(0.01+0.01)/2=0.01 → 保留最低正贡献（高 freshness 资源避免 clamp）
    const db2 = createRecDb()
    seedResource(db2, 'games', 'src', 'game', { tags: ['a', 'b'], addedDate: '2026-07-20' })
    seedResource(db2, 'games', 'c1', 'game', { tags: ['a', 'b'], addedDate: '2026-07-20' })
    const fresh2 = computeFresh(Date.parse('2026-07-20'), NOW)
    const pen99 = await queryAll(db2, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.99, b: 0.99 } })
    const h99 = pen99.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(h99.score).toBeCloseTo(weightedScore(0.01, 0, 0, fresh2, DEFAULT_WEIGHTS) - 0.05, 10)
    expect(h99.score).toBeGreaterThan(0)
  })

  it('PEN-INT-1b: favorite 分量不被 penalty 修改（无 activity 干扰）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], isFavorite: true })
    const fresh = computeFresh(Date.parse('2026-01-01'), NOW)
    // 无 penalty → tagSim=1, fav=1
    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const hBase = base.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hBase.score).toBeCloseTo(weightedScore(1, 1, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 10)
    // penalty 应用于无关 tag → score 完全一致
    const penUnrelated = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { zzz: 0.9 } })
    const hU = penUnrelated.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hU.score).toBeCloseTo(hBase.score, 10)
    // penalty a=0.9 → adjusted=(0.1)/1=0.1；fav=1 保持
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.9 } })
    const hP = pen.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hP.score).toBeCloseTo(weightedScore(0.1, 1, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 10)
  })

  it('PEN-INT-8: 文件夹折叠使用 penalty 后的成员分数', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    // 无 penalty → 折叠候选存在
    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const fBase = base.hits.find(x => x.entityKey === 'folder::f1')
    expect(fBase).toBeDefined()
    // penalty rpg=0.9 → 成员 tagSim 降权 → 折叠分数应低于无 penalty
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { rpg: 0.9 } })
    const fPen = pen.hits.find(x => x.entityKey === 'folder::f1')
    expect(fPen).toBeDefined()
    expect(fPen.score).toBeLessThan(fBase.score)
  })

  it('PEN-INT-2: penalty=0 与未提供 penalty 结果一致', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    const noPen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const zeroPen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0, b: 0 } })
    expect(noPen.hits.find(x => x.entityKey === 'resource::games::c1')!.score)
      .toBeCloseTo(zeroPen.hits.find(x => x.entityKey === 'resource::games::c1')!.score, 10)
  })

  it('PEN-INT-3: 不同 tag 只惩罚对应 tag', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    // 只惩罚 a（0.9）→ adjusted=(0.1+1)/2=0.55
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.9 } })
    const h = pen.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(h.score).toBeGreaterThan(0)
    // 惩罚无关 tag z 不影响
    const penZ = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { zzz: 0.9 } })
    const hZ = penZ.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hZ.score).toBeCloseTo((await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })).hits.find(x => x.entityKey === 'resource::games::c1')!.score, 10)
  })

  it('PEN-INT-4: excludeEntityKeys 排除目标', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { excludeEntityKeys: ['resource::games::c1'] })
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeUndefined()
  })

  it('PEN-INT-5: excludeEntityKeys + tagPenalties 同时生效', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a', 'b'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['a', 'b'] })
    const data = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, {
      excludeEntityKeys: ['resource::games::c1'],
      tagPenalties: { a: 0.5 },
    })
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::c2')).toBeDefined()
  })

  it('PEN-INT-6: 多次查询排序稳定', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a', 'b', 'c'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c2', 'game', { tags: ['a', 'b'] })
    const r1 = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.5 } })
    const r2 = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.5 } })
    expect(r1.hits.map(h => h.entityKey)).toEqual(r2.hits.map(h => h.entityKey))
  })

  it('PEN-INT-7: home query penalty 生效', async () => {
    const db = createRecDb()
    // home 兴趣：需要 seed 活动/收藏
    // 构造真实兴趣：act1/act2 有活动（tags a/a+b），c1 与兴趣共享 tag a
    seedResource(db, 'games', 'act1', 'game', { tags: ['a'] })
    seedActivity(db, 'act-1', 'game', 'act1', '2026-07-31T00:00:00Z')
    seedResource(db, 'games', 'act2', 'game', { tags: ['a', 'b'] })
    seedActivity(db, 'act-2', 'game', 'act2', '2026-07-31T00:00:00Z')
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await queryAll(db, { kind: 'home' })
    const h1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h1).toBeDefined()
    const dataPen = await queryAll(db, { kind: 'home' }, { tagPenalties: { a: 0.9 } })
    const h1Pen = dataPen.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h1Pen).toBeDefined()
    // penalty 降低 tag 分量 → score 严格下降
    expect(h1Pen.score).toBeLessThan(h1.score)
    // 无关 tag penalty 不影响
    const dataPenZ = await queryAll(db, { kind: 'home' }, { tagPenalties: { zzz: 0.9 } })
    const h1Z = dataPenZ.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h1Z!.score).toBeCloseTo(h1.score, 10)
  })
})

// ===== Round 3 v5: media group / 文件夹 / Home 精确分数 =====
describe('Penalty 服务集成 v5（精确分数）', () => {
  function seedGroup(db, id, pageId, displayName, memberDefs) {
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`)
      .run(id, pageId, `key-${id}`, displayName, '2026-01-01', '2026-01-01')
    memberDefs.forEach((m, i) => {
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`)
        .run(`gm-${id}-${i}`, id, m.resourceType, m.resourceId, m.role || 'gallery', m.sortOrder !== undefined ? m.sortOrder : i, '2026-01-01', '2026-01-01')
    })
  }

  it('MGP-1: media group 聚合精确分数（独立计算期望，非 toBeLessThan）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'g1m1', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'g1m2', 'game', { tags: ['rpg'] })
    seedGroup(db, 'g1', 'games', 'G1', [
      { resourceId: 'g1m1', resourceType: 'game' },
      { resourceId: 'g1m2', resourceType: 'game' },
    ])
    // 生产公式（独立表达）：unionCanon={rpg}；tagSim = computeTagSim(union)
    // fav = 0（无 favorite）；act = 0（无 activity）；fresh = computeFresh(group.createdAt='2026-01-01')
    // baseScore = weightedScore(tagSim,0,0,freshG)；finalScore = clamp01(baseScore - 0.05*share)
    // 仅 group 一个候选 → share=1
    const freshG = computeFresh(Date.parse('2026-01-01'), NOW)
    const expectedBase = clamp01(weightedScore(1, 0, 0, freshG, DEFAULT_WEIGHTS) - 0.05)
    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const gBase = base.hits.find(x => x.entityKey === 'group::g1')
    expect(gBase).toBeDefined()
    expect(gBase.score).toBeCloseTo(expectedBase, 10)

    // penalty rpg=0.9 → tagSim = max(0.01,1-0.9) = 0.1
    const expectedPen = clamp01(weightedScore(0.1, 0, 0, freshG, DEFAULT_WEIGHTS) - 0.05)
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { rpg: 0.9 } })
    const gPen = pen.hits.find(x => x.entityKey === 'group::g1')
    expect(gPen).toBeDefined()
    expect(gPen.score).toBeCloseTo(expectedPen, 10)
    // 成员被折叠抑制
    expect(pen.hits.find(x => x.entityKey === 'resource::games::g1m1')).toBeUndefined()
    expect(pen.hits.find(x => x.entityKey === 'resource::games::g1m2')).toBeUndefined()
  })

  it('FCP-1: 文件夹折叠精确分数（独立计算期望，非 toBeLessThan）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const fresh = computeFresh(Date.parse('2026-01-01'), NOW)
    // 生产公式（独立表达，不调用被测聚合）：
    // member tagSim（无 penalty）= 1；memberBase = weightedScore(1,0,0,fresh)
    // avgScore = memberBase（两成员相同）
    // folder 无 own tags 且 seedFolder 未设 createdAt → createdAtMsOf(undefined) → ownFresh=0.5
    // scoreFromOwnTag = weightedScore(0,0,0,0.5)
    // baseScore = 0.4*scoreFromOwnTag + 0.6*avgScore
    // finalScore = clamp01(baseScore - 0.05*share)；仅 folder 一个候选 → share=1
    const memberBase = weightedScore(1, 0, 0, fresh, DEFAULT_WEIGHTS)
    const ownTagScore = weightedScore(0, 0, 0, 0.5, DEFAULT_WEIGHTS)
    const baseScore = 0.4 * ownTagScore + 0.6 * memberBase
    const expectedBase = clamp01(baseScore - 0.05)

    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const fBase = base.hits.find(x => x.entityKey === 'folder::f1')
    expect(fBase).toBeDefined()
    expect(fBase.score).toBeCloseTo(expectedBase, 10)

    // penalty rpg=0.5 → member tagSim = max(0.01,1-0.5) = 0.5
    const memberBasePen = weightedScore(0.5, 0, 0, fresh, DEFAULT_WEIGHTS)
    const baseScorePen = 0.4 * ownTagScore + 0.6 * memberBasePen
    const expectedPen = clamp01(baseScorePen - 0.05)

    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { rpg: 0.5 } })
    const fPen = pen.hits.find(x => x.entityKey === 'folder::f1')
    expect(fPen).toBeDefined()
    expect(fPen.score).toBeCloseTo(expectedPen, 10)
    // 折叠仍成立：成员被抑制
    expect(pen.hits.find(x => x.entityKey === 'resource::games::r1')).toBeUndefined()
    expect(pen.hits.find(x => x.entityKey === 'resource::games::r2')).toBeUndefined()
  })

  it('HOME-1: home 精确分数（activity 权重 + penalty 只改 tag 分量）', async () => {
    const db = createRecDb()
    // 兴趣源：act1 tags [a]（最近活动）
    seedResource(db, 'games', 'act1', 'game', { tags: ['a'], addedDate: '2026-07-01' })
    seedActivity(db, 'act-1', 'game', 'act1', '2026-07-31T00:00:00Z')
    // 候选：c1 tags [a]（与兴趣共享 tag a）+ isFavorite
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], addedDate: '2026-07-01', isFavorite: true })
    const fresh = computeFresh(Date.parse('2026-07-01'), NOW)
    const base = await queryAll(db, { kind: 'home' })
    const h1 = base.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h1).toBeDefined()
    // home 兴趣：act1 有活动 → W(a)>0，UTotal = W(a)
    // c1 tagSim = W(a)/UTotal = 1
    // fav=1, fresh=fresh → score = weightedScore(1,1,0,fresh) - sharePenalty
    expect(h1.score).toBeCloseTo(weightedScore(1, 1, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 6)
    // penalty a=0.9 → tagSim = (1-0.9)/1 = 0.1；fav/fresh 不变
    const pen = await queryAll(db, { kind: 'home' }, { tagPenalties: { a: 0.9 } })
    const h1Pen = pen.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(h1Pen).toBeDefined()
    expect(h1Pen.score).toBeCloseTo(weightedScore(0.1, 1, 0, fresh, DEFAULT_WEIGHTS) - 0.05, 6)
  })
})

  it('ACT-1: 候选自身 activity 分量 penalty 前后不变（精确断言）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    // 候选 c1：tags [a] + isFavorite + 自身 activity（act=1 于 2026-07-31，窗口内）
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], addedDate: '2026-07-01', isFavorite: true })
    seedActivity(db, 'act-c1', 'game', 'c1', '2026-07-31T00:00:00Z')
    const fresh = computeFresh(Date.parse('2026-07-01'), NOW)
    // 生产公式：tagSim=1；fav=1；act = min(activityCount,3)/3 = 1/3
    // baseScore = weightedScore(1, 1, 1/3, fresh)；finalScore = clamp01(baseScore - 0.05*share)
    // 候选 = c1 一个 → share=1
    const act = 1 / 3
    const expectedBase = clamp01(weightedScore(1, 1, act, fresh, DEFAULT_WEIGHTS) - 0.05)
    const base = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const hBase = base.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hBase.score).toBeCloseTo(expectedBase, 10)

    // penalty a=0.5 → tagSim=0.5；fav/act/fresh 不变
    const expectedPen = clamp01(weightedScore(0.5, 1, act, fresh, DEFAULT_WEIGHTS) - 0.05)
    const pen = await queryAll(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' }, { tagPenalties: { a: 0.5 } })
    const hPen = pen.hits.find(x => x.entityKey === 'resource::games::c1')!
    expect(hPen.score).toBeCloseTo(expectedPen, 10)
    // act 分量非零且 penalty 未改变它：若 act 为 0 则 expectedPen 不同
    expect(weightedScore(0.5, 1, act, fresh, DEFAULT_WEIGHTS)).not.toBeCloseTo(weightedScore(0.5, 1, 0, fresh, DEFAULT_WEIGHTS), 10)
  })
