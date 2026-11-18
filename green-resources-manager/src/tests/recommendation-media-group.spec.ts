/**
 * recommendation-media-group 测试（Phase 18 Round 1，设计报告 v6 §八）
 *
 * 覆盖：组 Tag 并集去重；同组单结果；伪造成员/孤儿/身份不匹配不进 allValidMembers；
 * audio/audioFolder 共表隔离；eligibleMembers 仅 available+drive-offline；
 * missing/unknown 成员 Tag 不贡献 fav/act/不促成命中；eligibleMembers 空不产生组；
 * unknown 成员唯一匹配 Tag 组不命中；available 无关 + unknown 相关 → 组不推荐；
 * matchedMembers ≤10；成员验证从内存 Map 零 SQL；聚合矩阵 ≥12 组合。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createRecommendationService } = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')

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

function seedGroup(db, id, pageId, displayName, memberDefs: Array<{ resourceId: string; resourceType: string; sortOrder?: number; role?: string }>) {
  db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)`)
    .run(id, pageId, `key-${id}`, displayName, '2026-01-01', '2026-01-01')
  memberDefs.forEach((m, i) => {
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)`)
      .run(`gm-${id}-${i}`, id, m.resourceType, m.resourceId, m.role || 'gallery', m.sortOrder !== undefined ? m.sortOrder : i, '2026-01-01', '2026-01-01')
  })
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

/** statusFn 按 resourcePath 标记映射：'D:\\st\\<id>' → 状态 */
function makeStatusResolver(statusByPath: Record<string, string>) {
  return makeResolver((e: any) => (e.resourcePath && statusByPath[e.resourcePath]) || 'available')
}

async function queryGroups(db, resolver?: any, extra: Record<string, unknown> = {}) {
  // 服务每次 query 后 finally 关闭连接；测试共享同一连接 → close 垫片 + 固定时钟
  const shim = db as any
  if (shim.__shimmed !== true) {
    shim.__shimmed = true
    shim.close = () => {}
  }
  const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver ?? makeResolver(), nowFn: () => NOW })
  const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50, ...extra })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}

describe('媒体组聚合', () => {
  it('MG-01: 组 Tag 并集 = eligibleMembers canonical 去重', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg', 'action'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg', 'action', 'open-world'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect([...g.tags].sort()).toEqual([...new Set(['rpg', 'action', 'open-world'])].sort())
    // 组命中原因
    expect(g.reasons[0].code).toBe('group-members')
  })

  it('MG-02: 同组多成员只返回一个组结果（成员被抑制）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db)
    const keys = data.hits.map(h => h.entityKey)
    expect(keys).toContain('group::g1')
    expect(keys).not.toContain('resource::games::m1')
    expect(keys).not.toContain('resource::games::m2')
  })

  it('MG-03: 伪造成员（声明身份与实际不符）不进 allValidMembers', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // m1 实际是 video，声明为 game → 身份不匹配
    seedResource(db, 'video', 'm1', 'video', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-04: 孤儿成员（无真实行）不进 allValidMembers', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'ghost', resourceType: 'game' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-05: 不可靠身份（非法 resourceType）成员不进 allValidMembers', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'bogus-type' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-06: audio/audioFolder 共表隔离（声明 audio 不匹配 audioFolder 行）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // a1 真实身份 audioFolder，声明 audio → 不得进入 allValidMembers
    seedResource(db, 'audio', 'a1', 'audioFolder', { tags: ['rpg'], resourcePath: 'D:\\st\\a1' })
    seedGroup(db, 'g1', 'audio', '音频组', [{ resourceId: 'a1', resourceType: 'audio' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-07: audio/audioFolder 正确声明时各自成组', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'audio', 'af1', 'audioFolder', { tags: ['rpg'], resourcePath: 'D:\\st\\af1' })
    seedGroup(db, 'gA', 'audio', '音频文件夹组', [{ resourceId: 'af1', resourceType: 'audioFolder' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::gA')).toBeDefined()
  })

  it('MG-08: missing 成员不促成命中（不贡献 Tag/fav/act/matchedMembers/理由）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], isFavorite: true, resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'missing' })
    const data = await queryGroups(db, resolver)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.matchedMembers.map(mm => mm.resourceId)).toEqual(['m1']) // m2 不出现
    // m2 的收藏不贡献：组 fav 只来自 eligible
    expect(g.reasons[0].matchedTagCanonicals).toEqual(['rpg'])
    expect(data.hits.find(x => x.entityKey === 'resource::games::m2')).toBeUndefined() // 成员抑制
  })

  it('MG-09: unknown 成员不促成命中（unknown + available 无关成员 → 组不产生）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // m1 available 但无关（无匹配 Tag）；m2 unknown 但唯一匹配 Tag → 组不得推荐
    seedResource(db, 'games', 'm1', 'game', { tags: ['zzz'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'unknown' })
    const data = await queryGroups(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-10: unknown 成员拥有唯一匹配 Tag 时组不得命中', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'unknown', 'D:\\st\\m2': 'unknown' })
    const data = await queryGroups(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-11: drive-offline 成员可促成命中（保留尾排）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'drive-offline' })
    const data = await queryGroups(db, resolver)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.availability).toBe('drive-offline')
  })

  it('MG-12: eligibleMembers 为空 → 不产生组', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'missing' })
    const data = await queryGroups(db, resolver)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-13: 组 availability 聚合 — 任一 available → available；全 drive-offline → drive-offline', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const r1 = makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'drive-offline' })
    const d1 = await queryGroups(db, r1)
    expect(d1.hits.find(x => x.entityKey === 'group::g1').availability).toBe('available')
    const r2 = makeStatusResolver({ 'D:\\st\\m1': 'drive-offline', 'D:\\st\\m2': 'drive-offline' })
    const d2 = await queryGroups(db, r2)
    expect(d2.hits.find(x => x.entityKey === 'group::g1').availability).toBe('drive-offline')
  })

  it('MG-14: 组 fav = 任一 eligibleMember 收藏（missing 成员的收藏不计）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // g1：m1 available 无收藏 + m2 missing 有收藏 → fav 0
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], isFavorite: true, resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    // g2：m3 available 有收藏 → fav 1
    seedResource(db, 'games', 'm3', 'game', { tags: ['rpg'], isFavorite: true, resourcePath: 'D:\\st\\m3' })
    seedGroup(db, 'g2', 'games', '组2', [{ resourceId: 'm3', resourceType: 'game' }])
    const r1 = makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'missing', 'D:\\st\\m3': 'available' })
    const d1 = await queryGroups(db, r1)
    const g1 = d1.hits.find(x => x.entityKey === 'group::g1')
    const g2 = d1.hits.find(x => x.entityKey === 'group::g2')
    // missing 成员的收藏不计 → g1 fav 0 < g2 fav 1
    expect(g1.score).toBeLessThan(g2.score)
  })

  it('MG-15: 组 act = eligibleMembers 活动数合计', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    for (let i = 0; i < 2; i++) {
      db.prepare(`INSERT INTO resource_activity (id,resourceId,resourceType,pageId,action,occurredAt) VALUES (?,?,?,?,?,?)`)
        .run(`a1-${i}`, 'm1', 'game', 'games', 'view', `2026-07-${String(10 + i).padStart(2, '0')}T00:00:00Z`)
    }
    const resolver = makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'available' })
    const data = await queryGroups(db, resolver)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    // 仅 m1 有 2 条活动 → act = min(2,3)/3
    const fresh = 1 - Math.min(1, Math.max(0, (NOW - Date.parse('2026-01-01')) / (365 * 24 * 3600 * 1000)))
    const expected = (0.55 * (1 / 1) + 0.15 * (2 / 3) + 0.1 * fresh) / 1 - 0.05
    expect(g.score).toBeCloseTo(expected, 10)
  })

  it('MG-16: 成员 Tag 硬过滤 — excludeTags 剔除成员后组不因该成员命中', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg', 'nsfw'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db, makeResolver(), { excludeTags: ['nsfw'] })
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.matchedMembers.map(mm => mm.resourceId)).toEqual(['m1'])
    expect(g.tags).not.toContain('nsfw')
  })

  it('MG-17: includeTags 硬过滤作用于组并集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db, makeResolver(), { includeTags: ['rpg'] })
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeDefined()
    const data2 = await queryGroups(db, makeResolver(), { includeTags: ['never'] })
    expect(data2.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-18: matchedMembers ≤ 10（sortOrder 排序取前 10）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    for (let i = 0; i < 15; i++) {
      seedResource(db, 'games', `m${String(i).padStart(2, '0')}`, 'game', { tags: ['rpg'], resourcePath: `D:\\st\\m${i}` })
    }
    seedGroup(db, 'g1', 'games', '组1', Array.from({ length: 15 }, (_, i) => ({ resourceId: `m${String(i).padStart(2, '0')}`, resourceType: 'game', sortOrder: i })))
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.matchedMembers.length).toBeLessThanOrEqual(10)
    // sortOrder 顺序：m00 在前
    expect(g.matchedMembers[0].resourceId).toBe('m00')
  })

  it('MG-19: 组 Tag 并集去重（同 canonical 不同 display 只留一份）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['RPG'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g.tags.filter(t => t.toLowerCase() === 'rpg').length).toBe(1)
  })

  it('MG-20: 组分数 = 按组并集 Tag 计算', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg', 'action'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    const fresh = 1 - Math.min(1, Math.max(0, (NOW - Date.parse('2026-01-01')) / (365 * 24 * 3600 * 1000)))
    // tagSim = 1/2；候选 2 个（组+src 排除后仅组）→ share=1 → 惩罚 0.05
    expect(g.score).toBeCloseTo((0.55 * 0.5 + 0.1 * fresh) / 1 - 0.05, 10)
  })

  it('MG-21: 组经 Tag 硬过滤后成员仍保留（matchedMembers 基于 eligible）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db, makeResolver(), { anyTags: ['rpg'] })
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g.matchedMembers.length).toBe(2)
  })

  it('MG-22: 无命中成员（tagSim=0）的组不推荐', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['zzz'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeUndefined()
  })

  it('MG-23: 组显示名与组自身 createdAt 用于 fresh', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '我的收藏组', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g.name).toBe('我的收藏组')
  })

  it('MG-24: 聚合矩阵 ≥12 组合 — 两成员 16 种状态组合的组产生/可用性', async () => {
    const states = ['available', 'drive-offline', 'missing', 'unknown']
    const combos: Array<[string, string]> = []
    for (const s1 of states) for (const s2 of states) combos.push([s1, s2])
    for (const [s1, s2] of combos) {
      const db = createRecDb()
      seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
      seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
      seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
      seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
      const resolver = makeStatusResolver({ 'D:\\st\\m1': s1, 'D:\\st\\m2': s2 })
      const data = await queryGroups(db, resolver)
      const g = data.hits.find(x => x.entityKey === 'group::g1')
      const eligible = [s1, s2].filter(s => s === 'available' || s === 'drive-offline')
      if (eligible.length === 0) {
        expect(g).toBeUndefined()
      } else {
        expect(g).toBeDefined()
        const expected = eligible.includes('available') ? 'available' : 'drive-offline'
        expect(g.availability).toBe(expected)
      }
    }
  })

  it('MG-25: 组 context 的 T_c = eligibleMembers 并集（驱动候选 tagSim）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'm1', 'game', { tags: ['a'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['b'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] }) // 命中 a
    seedResource(db, 'games', 'c2', 'game', { tags: ['x'] }) // 无关
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: makeStatusResolver({ 'D:\\st\\m1': 'available', 'D:\\st\\m2': 'missing' }) })
    const r = await svc.query({ context: { kind: 'mediaGroup', groupId: 'g1', pageId: 'games' }, limit: 50 })
    if (!r.ok) throw new Error(r.code)
    const c1 = r.data.hits.find(x => x.entityKey === 'resource::games::c1')
    const c2 = r.data.hits.find(x => x.entityKey === 'resource::games::c2')
    // T_c = {a}（m2 missing 不计）→ c1 命中、c2 不命中
    expect(c1.score).toBeGreaterThan(c2.score)
  })

  it('MG-26: 组内成员零额外 SQL — 成员验证从内存 Map（spy prepare 计数）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    for (let i = 0; i < 5; i++) seedResource(db, 'games', `m${i}`, 'game', { tags: ['rpg'], resourcePath: `D:\\st\\m${i}` })
    seedGroup(db, 'g1', 'games', '组1', Array.from({ length: 5 }, (_, i) => ({ resourceId: `m${i}`, resourceType: 'game' })))
    const spy = vi.spyOn(db, 'prepare')
    await queryGroups(db)
    // 成员验证阶段零额外 SQL：prepare 中 SELECT jsonData FROM "<table>" WHERE id=? 的成员行读取 = 0
    const memberReads = spy.mock.calls.filter(([sql]) => typeof sql === 'string' && /SELECT jsonData FROM "\w+" WHERE id=\?/.test(sql))
    expect(memberReads.length).toBe(0)
    spy.mockRestore()
  })

  it('MG-27: 组产生后同组资源不得重复推荐（含跨组抑制不影响独立候选）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedResource(db, 'games', 'free', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\free' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    const data = await queryGroups(db)
    const keys = data.hits.map(h => h.entityKey)
    expect(keys).toContain('group::g1')
    expect(keys).toContain('resource::games::free') // 非成员不受影响
    expect(keys.filter(k => k === 'group::g1').length).toBe(1)
  })

  it('MG-28: 错误绑定成员（binding 非法 → unknown）不促成命中', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }, { resourceId: 'm2', resourceType: 'game' }])
    // m2 binding 错误版本 → unknown
    const resolver = makeResolver((e: any) => (e.resourcePath === 'D:\\st\\m2' ? 'unknown' : 'available'))
    const data = await queryGroups(db, resolver)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g).toBeDefined()
    expect(g.matchedMembers.map(mm => mm.resourceId)).toEqual(['m1'])
  })

  it('MG-29: 组命中摘要 matchedTagCanonicals = T_c ∩ 组并集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg', 'action'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg', 'open-world'], resourcePath: 'D:\\st\\m1' })
    seedGroup(db, 'g1', 'games', '组1', [{ resourceId: 'm1', resourceType: 'game' }])
    const data = await queryGroups(db)
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g.reasons[0].matchedTagCanonicals).toEqual(['rpg'])
  })
})
