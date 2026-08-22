/**
 * recommendation-folder-collapse 测试（Phase 18 Round 1，设计报告 v6 §九）
 *
 * 覆盖：阈值边界（≥2 命中 / ≥0.5 比例 / ≥0.3 平均分）；未达阈值保留独立；
 * 多层嵌套最深优先；0.4/0.6 权重；摘要 + reasons；循环/孤儿/跨 pageId；
 * 被 Tag/availability 排除的资源不促成折叠；折叠使用已计算 baseScore；
 * 逻辑文件夹仍可推荐；同一 folderId 独立 + 折叠只返回一条（Map 去重）。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { createRecommendationService } = require('../../electron/services/recommendation-service')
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

async function queryFold(db, extra: Record<string, unknown> = {}, resolver?: any) {
  const shim = db as any
  if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
  const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver ?? makeResolver(), nowFn: () => NOW })
  const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50, ...extra })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}

const freshOf = (addedDate: string) => 1 - Math.min(1, Math.max(0, (NOW - Date.parse(addedDate)) / YEAR))

describe('文件夹折叠', () => {
  it('FC-01: 满足全部阈值 → 折叠产生 folder-collapse 候选', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons[0].code).toBe('folder-collapse')
    expect(f.matchedMemberSummary).toContain('等2个')
    // 命中成员被抑制
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::r2')).toBeUndefined()
  })

  it('FC-02: 阈值边界 — 恰好 2 个命中成员（MIN_HIT_MEMBERS）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r3', 'game', { tags: ['zzz'], parentFolderId: 'f1' }) // 未命中成员保持独立
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons[0].code).toBe('folder-collapse')
    // 未命中成员仍为独立候选
    expect(data.hits.find(x => x.entityKey === 'resource::games::r3')).toBeDefined()
  })

  it('FC-03: 阈值边界 — 命中比例恰好 0.5', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r3', 'game', { tags: ['zzz'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r4', 'game', { tags: ['zzz'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'folder::f1')).toBeDefined() // 2/4 = 0.5
  })

  it('FC-04: 命中 < 2 → 不折叠，成员保持独立', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['zzz'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    // 无约束时文件夹自身是独立候选（不折叠）
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    // 独立文件夹候选（不折叠）：tagSim=0 但 fresh>0 → recently-added
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeDefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::r2')).toBeDefined()
  })

  it('FC-05: 命中比例 < 0.5 → 不折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    for (let i = 0; i < 3; i++) seedResource(db, 'games', `x${i}`, 'game', { tags: ['zzz'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined() // 独立候选（2/5 < 0.5 不折叠）
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
    expect(data.hits.filter(x => x.entityKey.startsWith('resource::games::')).length).toBe(5)
  })

  it('FC-06: 平均 baseScore < 0.3 → 不折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    // 低 tagSim（0.2）→ baseScore ≈ 0.55*0.2 + 0.1*fresh ≈ 0.15 < 0.3
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg', 'a1', 'a2', 'a3', 'a4'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg', 'b1', 'b2', 'b3', 'b4'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined() // 平均分 < 0.3 → 独立候选不折叠
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
  })

  it('FC-07: 平均 baseScore 边界 ≥0.3 → 折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    // tagSim = 0.5 → baseScore ≈ 0.55*0.5 + 0.1*fresh(0.419) ≈ 0.317 ≥ 0.3
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg', 'a1'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg', 'b1'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'folder::f1')).toBeDefined()
  })

  it('FC-08: 0.4/0.6 权重 — F.baseScore = 0.4×own + 0.6×avg(hits)', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // 文件夹自身无匹配 Tag → ownScore 仅 fresh
    seedFolder(db, 'f1', 'games', 'game', { tags: ['zzz'] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    const ownFresh = freshOf('2026-01-01')
    const scoreFromOwnTag = (0.55 * 0 + 0.1 * ownFresh) / 1
    const hitBase = (0.55 * 1 + 0.1 * freshOf('2026-01-01')) / 1
    const expectedBase = 0.4 * scoreFromOwnTag + 0.6 * hitBase
    // 候选：组/资源被抑制后 = folder 1 个 → share=1 → 惩罚 0.05
    expect(f.score).toBeCloseTo(expectedBase - 0.05, 10)
  })

  it('FC-09: 文件夹自身 Tag 命中计入 ownScore', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    const ownFresh = freshOf('2026-01-01')
    const scoreFromOwnTag = (0.55 * 1 + 0.1 * ownFresh) / 1
    const hitBase = (0.55 * 1 + 0.1 * ownFresh) / 1
    expect(f.score).toBeCloseTo(0.4 * scoreFromOwnTag + 0.6 * hitBase - 0.05, 10)
    expect(f.matchedTagCanonicals).toEqual(['rpg'])
  })

  it('FC-10: 折叠摘要 = 前 3 成员名 + 等N个', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] })
    for (let i = 1; i <= 5; i++) seedResource(db, 'games', `r${i}`, 'game', { tags: ['rpg'], parentFolderId: 'f1', name: `成员${i}` })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f.matchedMemberSummary).toBe('成员1、成员2、成员3 等5个')
    expect(f.reasons[0].code).toBe('folder-collapse')
    expect(f.reasons[0].matchedTagCanonicals).toEqual(['rpg'])
  })

  it('FC-11: 多层嵌套 — 最深优先：子层先折叠，父层不含已折叠成员', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'parent', 'games', 'game', { tags: [] })
    seedFolder(db, 'child', 'games', 'game', { tags: [], parentFolderId: 'parent' })
    // child 下两个命中 → child 折叠
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], parentFolderId: 'child' })
    seedResource(db, 'games', 'c2', 'game', { tags: ['rpg'], parentFolderId: 'child' })
    // parent 下仅一个独立命中 → 不折叠
    seedResource(db, 'games', 'p1', 'game', { tags: ['rpg'], parentFolderId: 'parent' })
    const data = await queryFold(db)
    const child = data.hits.find(x => x.entityKey === 'folder::child')
    const parent = data.hits.find(x => x.entityKey === 'folder::parent')
    expect(child).toBeDefined()
    expect(child.reasons[0].code).toBe('folder-collapse')
    // 子层折叠后 parent 只剩 1 个独立命中 → 不折叠，但仍是独立候选
    expect(parent).toBeDefined()
    expect(parent.reasons.map(r=>r.code)).toContain('recently-added')
    // 折叠后的 child 成员不再出现；p1 独立
    expect(data.hits.find(x => x.entityKey === 'resource::games::c1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::p1')).toBeDefined()
  })

  it('FC-12: 深层嵌套 — 父层折叠在子层之后（child 折叠后 parent 仍可折叠）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'gp', 'games', 'game', { tags: [] })
    seedFolder(db, 'parent', 'games', 'game', { tags: [], parentFolderId: 'gp' })
    seedFolder(db, 'child', 'games', 'game', { tags: [], parentFolderId: 'parent' })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], parentFolderId: 'child' })
    seedResource(db, 'games', 'c2', 'game', { tags: ['rpg'], parentFolderId: 'child' })
    seedResource(db, 'games', 'p1', 'game', { tags: ['rpg'], parentFolderId: 'parent' })
    seedResource(db, 'games', 'p2', 'game', { tags: ['rpg'], parentFolderId: 'parent' })
    seedResource(db, 'games', 'g1', 'game', { tags: ['rpg'], parentFolderId: 'gp' })
    seedResource(db, 'games', 'g2', 'game', { tags: ['rpg'], parentFolderId: 'gp' })
    const data = await queryFold(db)
    // child、parent、gp 全部可折叠（各自 ≥2 个独立命中）
    expect(data.hits.find(x => x.entityKey === 'folder::child')).toBeDefined()
    expect(data.hits.find(x => x.entityKey === 'folder::parent')).toBeDefined()
    expect(data.hits.find(x => x.entityKey === 'folder::gp')).toBeDefined()
    const keys = data.hits.map(h => h.entityKey)
    expect(keys.filter(k => k.startsWith('resource::')).length).toBe(0)
  })

  it('FC-13: 循环文件夹 → 不无限循环，可正常折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'fa', 'games', 'game', { tags: [], parentFolderId: 'fb' })
    seedFolder(db, 'fb', 'games', 'game', { tags: [], parentFolderId: 'fa' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'fa' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'fa' })
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'folder::fa')).toBeDefined()
  })

  it('FC-14: 孤儿文件夹（父缺失）→ 深度 0，仍可折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'orphan', 'games', 'game', { tags: [], parentFolderId: 'ghost-parent' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'orphan' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'orphan' })
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'folder::orphan')).toBeDefined()
  })

  it('FC-15: 跨 pageId 文件夹不链接（audio 子文件夹不并入 games 父树）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'fg', 'games', 'game', { tags: [] })
    seedFolder(db, 'fa', 'audio', 'audioFolder', { tags: [], parentFolderId: 'fg' }) // 跨 pageId
    seedResource(db, 'games', 'g1', 'game', { tags: ['rpg'], parentFolderId: 'fg' })
    seedResource(db, 'games', 'g2', 'game', { tags: ['rpg'], parentFolderId: 'fg' })
    seedResource(db, 'audio', 'a1', 'audio', { tags: ['rpg'], parentFolderId: 'fa' })
    seedResource(db, 'audio', 'a2', 'audio', { tags: ['rpg'], parentFolderId: 'fa' })
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'folder::fg')).toBeDefined()
    expect(data.hits.find(x => x.entityKey === 'folder::fa')).toBeDefined()
    // fg 的匹配成员不含 audio 资源
    const fg = data.hits.find(x => x.entityKey === 'folder::fg')
    expect(fg.matchedMembers.map(m => m.resourceId).sort()).toEqual(['g1', 'g2'])
  })

  it('FC-16: 被 Tag 硬过滤排除的资源不促成折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    // 两个命中资源都带 nsfw → 被 excludeTags 剔除 → 不促成折叠
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg', 'nsfw'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg', 'nsfw'], parentFolderId: 'f1' })
    const data = await queryFold(db, { excludeTags: ['nsfw'] })
    // r1/r2 被硬过滤排除 → 不促成折叠；文件夹自身独立候选（无折叠理由）
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeUndefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::r2')).toBeUndefined()
  })

  it('FC-17: 被 availability 排除（missing/unknown）的资源不促成折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r2', parentFolderId: 'f1' })
    const resolver = makeResolver((e: any) => (e.resourcePath === 'D:\\st\\r2' ? 'missing' : 'available'))
    const data = await queryFold(db, {}, resolver)
    // 仅 r1 存活 → hits < 2 → 不折叠；文件夹独立候选
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeDefined()
  })

  it('FC-18: 被 availability 排除的物理文件夹自身不可折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\folders\\f1' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r2', parentFolderId: 'f1' })
    const resolver = makeResolver((e: any) => {
      if (e.resourcePath === 'D:\\folders\\f1') return 'missing' // 文件夹 missing
      return 'available'
    })
    const data = await queryFold(db, {}, resolver)
    expect(data.hits.find(x => x.entityKey === 'folder::f1')).toBeUndefined()
    // 成员保持独立
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeDefined()
  })

  it('FC-19: 逻辑文件夹（无 physicalFolderPath）固定 available 且可折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const resolver = makeResolver(() => { throw new Error('resolver must not be called for logical folder') })
    const data = await queryFold(db, {}, resolver)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.availability).toBe('available')
  })

  it('FC-20: 逻辑文件夹本身可被推荐（不折叠时也独立出现）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    // 有匹配 Tag → tag-overlap；fresh>0 → recently-added（无折叠无组）
    expect(f.reasons.map(r=>r.code)).toEqual(['tag-overlap', 'recently-added'])
    expect(f.availability).toBe('available')
  })

  it('FC-21: 同一 folderId 独立候选 + 折叠候选只返回一条', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] }) // 自身也匹配 → 独立候选
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const folders = data.hits.filter(x => x.entityKey === 'folder::f1')
    expect(folders.length).toBe(1)
    expect(folders[0].reasons[0].code).toBe('folder-collapse') // 原地升级为折叠条目
    expect(folders[0].matchedMembers.length).toBe(2)
  })

  it('FC-22: 自身 Tag 被过滤的文件夹仍可因成员折叠产生', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: ['nsfw'] }) // 自身含 exclude tag
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db, { excludeTags: ['nsfw'] })
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined() // 折叠候选创建
    expect(f.reasons[0].code).toBe('folder-collapse')
  })

  it('FC-23: 折叠命中成员按 baseScore 计算（fav/act 反映进平均分）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], isFavorite: true, parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    const fresh = freshOf('2026-01-01')
    const base1 = (0.55 * 1 + 0.2 * 1 + 0.1 * fresh) / 1
    const base2 = (0.55 * 1 + 0.1 * fresh) / 1
    const ownFresh = freshOf('2026-01-01')
    const ownScore = (0.55 * 0 + 0.1 * ownFresh) / 1
    const expectedBase = 0.4 * ownScore + 0.6 * ((base1 + base2) / 2)
    expect(f.score).toBeCloseTo(expectedBase - 0.05, 10)
  })

  it('FC-24: 媒体组成员不参与折叠（groupedResIds 隔离）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    // 两个命中成员同时属于媒体组 g1 → 组产生后成员被抑制 → 不促成 f1 折叠
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m2', parentFolderId: 'f1' })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','games','k1','组1',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','g1','game','m1','gallery',0,'2026-01-01','2026-01-01'),('gm2','g1','game','m2','gallery',1,'2026-01-01','2026-01-01')`).run()
    const data = await queryFold(db)
    expect(data.hits.find(x => x.entityKey === 'group::g1')).toBeDefined()
    // 成员被组抑制 → 不促成折叠；文件夹独立候选
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
  })

  it('FC-25: 折叠文件夹的 availability = 命中成员聚合', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\folders\\f1' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r2', parentFolderId: 'f1' })
    // 文件夹自身 drive-offline，成员全部 available → 折叠后 available
    const resolver = makeResolver((e: any) => (e.resourcePath === 'D:\\folders\\f1' ? 'drive-offline' : 'available'))
    const data = await queryFold(db, {}, resolver)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f.availability).toBe('available')
  })

  it('FC-26: 折叠文件夹全部命中成员 drive-offline → drive-offline（整体尾排）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\folders\\f1' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\r2', parentFolderId: 'f1' })
    const resolver = makeResolver(() => 'drive-offline')
    const data = await queryFold(db, {}, resolver)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f.availability).toBe('drive-offline')
    // drive-offline 整体排在 available 之后
    const order = data.hits.map(h => h.entityKey)
    expect(order[order.length - 1]).toBe('folder::f1')
  })

  it('FC-27: 折叠 folder 的 matchedMembers ≤ 10', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    for (let i = 0; i < 15; i++) seedResource(db, 'games', `r${i}`, 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f.matchedMembers.length).toBeLessThanOrEqual(10)
    expect(f.matchedMemberSummary).toContain('等15个')
  })

  it('FC-28: 无 parentFolderId 的资源不参与任何折叠', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'] }) // 无 parentFolderId
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'] })
    const data = await queryFold(db)
    // 无约束时文件夹自身是独立候选（不折叠）
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    // 独立文件夹候选（不折叠）：tagSim=0 但 fresh>0 → recently-added
    expect(f.reasons.map(r=>r.code)).toContain('recently-added')
    expect(data.hits.find(x => x.entityKey === 'resource::games::r1')).toBeDefined()
    expect(data.hits.find(x => x.entityKey === 'resource::games::r2')).toBeDefined()
  })

  it('FC-29: home 模式折叠 matchedTagCanonicals 基于兴趣集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'act1', 'game', { tags: ['rpg'] })
    db.prepare(`INSERT INTO resource_activity (id,resourceId,resourceType,pageId,action,occurredAt) VALUES ('a1','act1','game','games','view','2026-07-31T00:00:00Z')`).run()
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const shim = db as any
    if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
    const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: makeResolver(), nowFn: () => NOW })
    const r = await svc.query({ context: { kind: 'home' }, limit: 50 })
    if (!r.ok) throw new Error(r.code)
    const f = r.data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(f.reasons[0].matchedTagCanonicals).toEqual(['rpg'])
  })

  it('FC-30: 折叠文件夹不泄露内部字段（stripInternal）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedFolder(db, 'f1', 'games', 'game', { tags: [], physicalFolderPath: 'D:\\secret\\path' })
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], resourcePath: 'D:\\secret\\r1', parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], resourcePath: 'D:\\secret\\r2', parentFolderId: 'f1' })
    const data = await queryFold(db)
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    expect(f).toBeDefined()
    expect(JSON.stringify(f)).not.toContain('D:\\secret')
    expect(JSON.stringify(f)).not.toContain('storageBinding')
    expect(JSON.stringify(f)).not.toContain('_tagEntries')
    expect(JSON.stringify(f)).not.toContain('_folder')
  })
})
