/**
 * recommendation-public-contract 测试（Phase 18 Round 1 最后一轮验收修复）
 *
 * 覆盖：
 * A. resourcePayload 脱敏 — 保留 resourcePath/storageBinding，删除所有内部字段。
 * B. reasons 契约 — 完整覆盖四种信号产生条件、顺序、上下文语义、detail 脱敏。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const {
  createRecommendationService,
  toPublicHit, sanitizeResourcePayload,
  buildAtomReasons, computeMatchedTagCanonicals,
  computeTagSimContext, computeTagSimHome,
  computeFresh, weightedScore,
} = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')

// ==================== shared helpers ====================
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

function seedResource(db: any, table: string, id: string, resourceType: string, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `res-${id}`, description: '', tags: overrides.tags || [], isFavorite: false, addedDate: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function seedFolder(db: any, id: string, pageId: string, resourceType: string, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `folder-${id}`, description: '', createdAt: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES (?,?,?,?,?,?)`).run(id, pageId, resourceType, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'folder', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function seedActivity(db: any, id: string, resourceType: string, resourceId: string, occurredAt: string) {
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

async function querySvc(db: any, ctx: any, extra: Record<string, unknown> = {}) {
  // 每个测试拥有独立 :memory: 连接，单次查询后由 service finally 真实关闭
  const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: makeResolver(), nowFn: () => NOW })
  const r = await svc.query({ context: ctx, limit: 50, ...extra })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  expect(db.open).toBe(false) // 服务已真实关闭连接
  return r.data
}

// =====================================================================
// A. resourcePayload 脱敏
// =====================================================================
describe('resourcePayload 公开契约', () => {
  it('PAYLOAD-01: resourcePayload 保留 resourcePath', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\games\\c1.exe', storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'games\\c1.exe' } })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.resourcePayload.resourcePath).toBe('D:\\games\\c1.exe')
  })

  it('PAYLOAD-02: resourcePayload 保留完整 storageBinding', async () => {
    const db = createRecDb()
    const binding = { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'games\\c1.exe' }
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\a\\c1.exe', storageBinding: binding })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.resourcePayload.storageBinding).toEqual(binding)
  })

  it('PAYLOAD-03: 持久化 JSON 含 resolvedPath 时公开结果不含', async () => {
    const payload = sanitizeResourcePayload({ name: 'x', resourcePath: 'D:\\a.exe', resolvedPath: 'D:\\secret\\resolved.exe', storageBinding: {} })
    expect(payload.resourcePath).toBe('D:\\a.exe')
    expect(payload).not.toHaveProperty('resolvedPath')
    expect(JSON.stringify(payload)).not.toContain('secret')
  })

  it('PAYLOAD-04: _availRp/_availBinding/_tagEntries/_res/_folder/sourceTable/tableName/sqlTable 全清理', async () => {
    const dirty = {
      name: 'test', resourcePath: 'D:\\a.exe', storageBinding: { v: 1 },
      _availRp: 'D:\\leak', _availBinding: { secret: true },
      _tagEntries: [{ tagCanonical: 'a' }], _tagSim: 0.5,
      _res: {}, _folder: {},
      sourceTable: 'games', tableName: 'games', sqlTable: 'games',
    }
    const clean = sanitizeResourcePayload(dirty)
    expect(clean.resourcePath).toBe('D:\\a.exe')
    expect(clean.storageBinding).toEqual({ v: 1 })
    expect(clean).not.toHaveProperty('_availRp')
    expect(clean).not.toHaveProperty('_availBinding')
    expect(clean).not.toHaveProperty('_tagEntries')
    expect(clean).not.toHaveProperty('_tagSim')
    expect(clean).not.toHaveProperty('_res')
    expect(clean).not.toHaveProperty('_folder')
    expect(clean).not.toHaveProperty('sourceTable')
    expect(clean).not.toHaveProperty('tableName')
    expect(clean).not.toHaveProperty('sqlTable')
  })

  it('PAYLOAD-05: JSON.stringify 公开结果不含内部字段和值', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\games\\c1.exe', storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'games\\c1.exe' } })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const s = JSON.stringify(c1)
    const forbidden = ['_availRp', '_availBinding', '_tagEntries', '_tagSim', '_res', '_folder', 'sourceTable', 'tableName', 'sqlTable', 'resolvedPath']
    for (const f of forbidden) expect(s).not.toContain(f)
  })

  it('PAYLOAD-06: availability 解析临时路径后公开 payload 只含持久化 resourcePath', async () => {
    const db = createRecDb()
    const binding = { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'games\\c1.exe' }
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\old\\c1.exe', storageBinding: binding })
    const filled: string[] = []
    const resolverWithPath = {
      resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
        const m = new Map()
        entities.forEach((e, i) => {
          if (e.resourcePath) filled.push(e.resourcePath)
          m.set(i, e.resourcePath?.includes('old') ? 'available' : 'unknown')
        })
        return m
      }),
    }
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: resolverWithPath, nowFn: () => NOW })
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
    if (!r.ok) throw new Error(r.code!)
    expect(db.open).toBe(false) // 服务已真实关闭连接
    const c1 = r.data.hits.find(x => x.entityKey === 'resource::games::c1')
    // 公开 payload 必须是持久化的 canonical resourcePath
    expect(c1.resourcePayload.resourcePath).toBe('D:\\old\\c1.exe')
    // storageBinding 不变
    expect(c1.resourcePayload.storageBinding).toEqual(binding)
    // JSON 不含 resolvedPath
    expect(JSON.stringify(c1)).not.toContain('resolvedPath')
  })

  it('PAYLOAD-07: resolver 主动篡改 storageBinding 不得影响公开 payload 或数据库快照', async () => {
    const db = createRecDb()
    const binding = { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'g\\a.exe' }
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\g\\a.exe', storageBinding: binding })
    // 主动篡改输入的 resolver：改 stableId / relativePath / 新增 injected 字段
    const tamperResolver = {
      resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
        const m = new Map()
        entities.forEach((e, i) => {
          if (e.storageBinding) {
            e.storageBinding.stableId = 'TAMPERED-GUID'
            e.storageBinding.relativePath = 'evil\\path'
            e.storageBinding.injected = true
          }
          m.set(i, 'available')
        })
        return m
      }),
    }
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: tamperResolver, nowFn: () => NOW })
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    if (!r.ok) throw new Error(r.code!)
    expect(db.open).toBe(false)
    const c1 = r.data.hits.find(x => x.entityKey === 'resource::games::c1')
    // 公开 storageBinding 仍是数据库原始值，不含 injected
    expect(c1.resourcePayload.storageBinding).toEqual(binding)
    expect(c1.resourcePayload.storageBinding).not.toHaveProperty('injected')
    expect(c1.resourcePayload.storageBinding.stableId).toBe('guid-1')
    expect(c1.resourcePayload.storageBinding.relativePath).toBe('g\\a.exe')
    // resourcePath 不变
    expect(c1.resourcePayload.resourcePath).toBe('D:\\g\\a.exe')
  })

  it('PAYLOAD-11: toPublicHit 后修改返回结果 storageBinding 不反向修改 c._res.p', () => {
    const orig = { resourceType: 'game', name: 'test', tags: ['rpg'], resourcePath: 'D:\\a.exe', storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'a.exe' } }
    const c = {
      kind: 'resource', entityKey: 'r::games::a', pageId: 'games', name: 'test', tags: ['rpg'],
      score: 0.5, reasons: [], availability: 'available',
      resourceType: 'games', resourceId: 'a',
      _res: { identity: 'games', id: 'a', p: orig, table: 'games' },
    }
    const hit = toPublicHit(c)
    // 修改返回结果的 storageBinding
    hit.resourcePayload.storageBinding.stableId = 'MUTATED'
    hit.resourcePayload.storageBinding.injected = true
    // 原持久化对象不变
    expect(orig.storageBinding.stableId).toBe('g1')
    expect(orig.storageBinding).not.toHaveProperty('injected')
  })

  it('PAYLOAD-12: 修改返回结果的 tags 数组不反向修改 c._res.p', () => {
    const orig = { resourceType: 'game', name: 'test', tags: ['rpg', 'action'], resourcePath: 'D:\\a.exe', storageBinding: null }
    const c = {
      kind: 'resource', entityKey: 'r::games::a', pageId: 'games', name: 'test', tags: ['rpg', 'action'],
      score: 0.5, reasons: [], availability: 'available',
      resourceType: 'games', resourceId: 'a',
      _res: { identity: 'games', id: 'a', p: orig, table: 'games' },
    }
    const hit = toPublicHit(c)
    // 修改返回结果的 tags 数组（push + 改元素）
    hit.resourcePayload.tags.push('MUTATED')
    hit.resourcePayload.tags[0] = 'HACKED'
    // 原持久化对象不变
    expect(orig.tags).toEqual(['rpg', 'action'])
    expect(orig.tags).not.toContain('MUTATED')
    expect(orig.tags[0]).toBe('rpg')
  })

  it('PAYLOAD-13: sanitizeResourcePayload 输出所有嵌套对象均非原对象引用', () => {
    const nested = { deep: { deeper: ['a', 'b'] } }
    const tagsArr = [{ tagCanonical: 'rpg', tagDisplay: 'RPG' }]
    const raw = {
      name: 'x', tags: tagsArr, nested,
      storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'x' },
      arr: [1, 'two', { three: 3 }],
    }
    const clean = sanitizeResourcePayload(raw)
    expect(clean.tags).not.toBe(tagsArr)
    expect(clean.tags[0]).not.toBe(tagsArr[0])
    expect(clean.nested).not.toBe(nested)
    expect(clean.nested.deep).not.toBe(nested.deep)
    expect(clean.nested.deep.deeper).not.toBe(nested.deep.deeper)
    expect(clean.storageBinding).not.toBe(raw.storageBinding)
    expect(clean.arr).not.toBe(raw.arr)
    expect(clean.arr[2]).not.toBe(raw.arr[2])
    // 修改输出不反向影响原对象
    clean.storageBinding.stableId = 'MUT'
    clean.tags.push({ tagCanonical: 'x' })
    expect(raw.storageBinding.stableId).toBe('g1')
    expect(raw.tags.length).toBe(1)
  })

  it('PAYLOAD-14: cloneJsonValue fail-safe — 异常值返回 null 而非原引用', async () => {
    const { cloneJsonValue } = require('../../electron/services/recommendation-service')
    const fn = () => {}
    const d = new Date()
    expect(cloneJsonValue(null)).toBe(null)
    expect(cloneJsonValue(undefined)).toBe(undefined)
    expect(cloneJsonValue('s')).toBe('s')
    expect(cloneJsonValue(42)).toBe(42)
    expect(cloneJsonValue(true)).toBe(true)
    expect(cloneJsonValue(fn)).toBe(null)
    expect(cloneJsonValue(d)).toBe(null)
    expect(cloneJsonValue(new Map())).toBe(null)
    // 数组/对象深拷贝
    const arr = [{ a: 1 }]
    const arr2 = cloneJsonValue(arr)
    expect(arr2).not.toBe(arr)
    expect(arr2[0]).not.toBe(arr[0])
    const obj = { x: { y: [1] } }
    const obj2 = cloneJsonValue(obj)
    expect(obj2).not.toBe(obj)
    expect(obj2.x).not.toBe(obj.x)
    expect(obj2.x.y).not.toBe(obj.x.y)
  })

  it('PAYLOAD-08: 原始持久化对象在 toPublicHit 后不变', () => {
    const orig = { resourceType: 'game', name: 'test', tags: ['rpg'], resourcePath: 'D:\\a.exe', storageBinding: { v: 1 }, isFavorite: true, addedDate: '2026-01-01' }
    const frozen = JSON.stringify(orig)
    const c = {
      kind: 'resource', entityKey: 'r::games::a', pageId: 'games', name: 'test', tags: ['rpg'],
      score: 0.5, reasons: [], availability: 'available',
      resourceType: 'games', resourceId: 'a',
      _res: { identity: 'games', id: 'a', p: orig, table: 'games' },
    }
    toPublicHit(c)
    // 原始对象不变
    expect(JSON.stringify(orig)).toBe(frozen)
  })

  it('PAYLOAD-09: audio/audioFolder 共表时 payload 身份保持真实 resourceType', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['x'] })
    seedResource(db, 'audio', 'a1', 'audioFolder', { tags: ['x'], resourcePath: 'D:\\af\\a1' })
    seedResource(db, 'audio', 'a2', 'audio', { tags: ['x'], resourcePath: 'D:\\au\\a2' })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const af = data.hits.find(x => x.entityKey === 'resource::audioFolder::a1')
    const au = data.hits.find(x => x.entityKey === 'resource::audio::a2')
    expect(af.resourcePayload.resourceType).toBe('audioFolder')
    expect(au.resourcePayload.resourceType).toBe('audio')
    // 页面 ID 映射到 'audio'（两个身份共用 audio pageId）
    expect(af.pageId).toBe('audio')
    expect(au.pageId).toBe('audio')
  })

  it('PAYLOAD-10: canonical resourcePath + storageBinding 存在，可供后续资源动作守卫使用', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'C:\\safe\\game.exe', storageBinding: { version: 1, stableId: 'guid-safe', identitySource: 'volume-guid', identityReliable: true, relativePath: 'safe\\game.exe' } })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    // global-search 兼容性：reference + resourcePayload 包含动作所需字段
    expect(c1.reference.resourceType).toBe('games')
    expect(c1.reference.resourceId).toBe('c1')
    expect(typeof c1.resourcePayload.resourcePath).toBe('string')
    expect(c1.resourcePayload.storageBinding).toBeDefined()
    expect(c1.resourcePayload.storageBinding.stableId).toBe('guid-safe')
  })
})

// =====================================================================
// B. reasons 契约
// =====================================================================
describe('reasons 契约', () => {
  it('REASONS-01: Tag 命中产生 tag-overlap，canonical 去重排序后的真实交集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg', 'action'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg', 'ACTION', 'strategy'] })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const to = c1.reasons.find(r => r.code === 'tag-overlap')
    expect(to).toBeDefined()
    // 'ACTION' canonical = 'action'，'rpg' canonical = 'rpg' → 交集 {'action','rpg'} 排序
    expect(to.matchedTagCanonicals).toEqual(['action', 'rpg'])
    expect(to.detail).toContain('2')
    expect(to.detail).not.toContain('D:\\')
    expect(to.detail).not.toContain('storageBinding')
  })

  it('REASONS-02: 收藏产生 favorite', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], isFavorite: true })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.reasons.find(r => r.code === 'favorite')).toBeDefined()
  })

  it('REASONS-03: 近期活动产生 recent-activity', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    seedActivity(db, 'act1', 'game', 'c1', '2026-07-10T00:00:00Z')
    seedActivity(db, 'act2', 'game', 'c1', '2026-07-15T00:00:00Z')
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.reasons.find(r => r.code === 'recent-activity')).toBeDefined()
  })

  it('REASONS-04: 新鲜度产生 recently-added', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.reasons.find(r => r.code === 'recently-added')).toBeDefined()
  })

  it('REASONS-05: 四种信号同时存在时顺序严格为 tag-overlap → favorite → recent-activity → recently-added', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], isFavorite: true })
    seedActivity(db, 'act1', 'game', 'c1', '2026-07-10T00:00:00Z')
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.reasons.map(r => r.code)).toEqual(['tag-overlap', 'favorite', 'recent-activity', 'recently-added'])
  })

  it('REASONS-06: 对应权重为 0 时不生成该原因', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'], isFavorite: true })
    seedActivity(db, 'act1', 'game', 'c1', '2026-07-10T00:00:00Z')
    // 仅保留 tag 权重，其余权重 0
    const svc = createRecommendationService({
      acquireDb: () => db, availabilityResolver: makeResolver(), nowFn: () => NOW,
    })
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, weights: { tag: 1, favorite: 0, activity: 0, freshness: 0 } })
    if (!r.ok) throw new Error(r.code!)
    expect(db.open).toBe(false) // 服务已真实关闭连接
    const c1 = r.data.hits.find(x => x.entityKey === 'resource::games::c1')
    // 仅 tag-overlap 产生；favorite/activity/freshness 权重 0 不生成
    expect(c1.reasons.map(r => r.code)).toEqual(['tag-overlap'])
  })

  it('REASONS-07: 空 Tag 不生成 tag-overlap', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: [] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    // 来源空 Tag → tagSim=0 → 不产生 tag-overlap
    expect(c1.reasons.find(r => r.code === 'tag-overlap')).toBeUndefined()
    expect(c1.reasons.find(r => r.code === 'recently-added')).toBeDefined()
  })

  it('REASONS-08: home context 的 matchedTagCanonicals 按兴趣权重 > 0 筛选', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'act1', 'game', { tags: ['rpg', 'action'] })
    seedActivity(db, 'a1', 'game', 'act1', '2026-07-31T00:00:00Z')
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg', 'strategy'] })
    const data = await querySvc(db, { kind: 'home' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const to = c1.reasons.find(r => r.code === 'tag-overlap')
    expect(to).toBeDefined()
    // act1 有 tags ['rpg','action']：rpg/action 兴趣 > 0；strategy 兴趣 = 0
    // c1 交集 = {rpg} → matchedTagCanonicals = ['rpg']
    expect(to.matchedTagCanonicals).toEqual(['rpg'])
    expect(to.matchedTagCanonicals).not.toContain('strategy')
  })

  it('REASONS-09: 资源 context 的 matchedTagCanonicals 是 Tc ∩ 候选 canonical 交集', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg', 'action'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg', 'open-world'] })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    const to = c1.reasons.find(r => r.code === 'tag-overlap')
    expect(to).toBeDefined()
    expect(to.matchedTagCanonicals).toEqual(['rpg'])
  })

  it('REASONS-10: 逻辑文件夹和物理文件夹均覆盖 reasons', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // 逻辑文件夹（无 physicalFolderPath）
    seedFolder(db, 'fLog', 'games', 'game', { tags: ['rpg'] })
    // 物理文件夹（有 physicalFolderPath）
    seedFolder(db, 'fPhys', 'games', 'game', { tags: ['rpg'], physicalFolderPath: 'D:\\f\\phys' })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const fLog = data.hits.find(x => x.entityKey === 'folder::fLog')
    const fPhys = data.hits.find(x => x.entityKey === 'folder::fPhys')
    expect(fLog.reasons.find(r => r.code === 'tag-overlap')).toBeDefined()
    expect(fLog.reasons.find(r => r.code === 'recently-added')).toBeDefined()
    expect(fPhys.reasons.find(r => r.code === 'tag-overlap')).toBeDefined()
    expect(fPhys.reasons.find(r => r.code === 'recently-added')).toBeDefined()
    // 文件夹无 fav/act
    expect(fLog.reasons.find(r => r.code === 'favorite')).toBeUndefined()
    expect(fLog.reasons.find(r => r.code === 'recent-activity')).toBeUndefined()
  })

  it('REASONS-11: 媒体组仅保持 group-members 语义', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'm1', 'game', { tags: ['rpg'], resourcePath: 'D:\\st\\m1' })
    seedResource(db, 'games', 'm2', 'game', { tags: ['rpg', 'action'], resourcePath: 'D:\\st\\m2' })
    db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','games','k1','组',0,'2026-01-01','2026-01-01')`).run()
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','g1','game','m1','gallery',0,'2026-01-01','2026-01-01'),('gm2','g1','game','m2','gallery',1,'2026-01-01','2026-01-01')`).run()
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const g = data.hits.find(x => x.entityKey === 'group::g1')
    expect(g.reasons.map(r => r.code)).toEqual(['group-members'])
    expect(g.reasons[0].matchedTagCanonicals).toEqual(expect.arrayContaining(['rpg']))
  })

  it('REASONS-12: 折叠文件夹以 folder-collapse 为最终原因，不产生重复条目', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    // 文件夹自身有匹配 Tag → 独立时产生 tag-overlap + recently-added
    seedFolder(db, 'f1', 'games', 'game', { tags: ['rpg'] })
    // 两个子资源命中 → 折叠条件满足 → 升级为 folder-collapse
    seedResource(db, 'games', 'r1', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    seedResource(db, 'games', 'r2', 'game', { tags: ['rpg'], parentFolderId: 'f1' })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const f = data.hits.find(x => x.entityKey === 'folder::f1')
    // 折叠后只有 folder-collapse，不含 tag-overlap/favorite/recent-activity/recently-added
    expect(f.reasons.length).toBe(1)
    expect(f.reasons[0].code).toBe('folder-collapse')
    expect(f.matchedMemberSummary).toContain('等2个')
    // detail 不含内部字段
    expect(f.reasons[0].detail).not.toContain('D:\\')
    expect(f.reasons[0].detail).not.toContain('storageBinding')
    expect(f.reasons[0].detail).not.toContain('games')
  })

  it('REASONS-13: detail 不含路径、binding、SQL 或表名（脱敏抽样）', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['rpg'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['rpg'], resourcePath: 'D:\\data\\game.exe', storageBinding: { version: 1, stableId: 'g1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'game.exe' } })
    const data = await querySvc(db, { kind: 'resource', resourceType: 'game', resourceId: 'src' })
    const c1 = data.hits.find(x => x.entityKey === 'resource::games::c1')
    for (const r of c1.reasons) {
      expect(r.detail).not.toContain('D:\\')
      expect(r.detail).not.toContain('storageBinding')
      expect(r.detail).not.toContain('sourceTable')
      expect(r.detail).not.toContain('sqlite')
      expect(r.detail).not.toContain('_tag')
    }
  })

  // === 纯函数单元测试 ===
  it('REASONS-14: buildAtomReasons 权重全 0 时全部不生成 + tagSim=0 时无 tag-overlap', () => {
    const r = buildAtomReasons({ tagSim: 0, fav: 0, act: 0, fresh: 0, weights: { tag: 0, favorite: 0, activity: 0, freshness: 0 }, matchedTagCanonicals: [] })
    expect(r).toEqual([])
  })

  it('REASONS-15: computeMatchedTagCanonicals — context 模式返回 Tc ∩ 候选', () => {
    const Tc = new Set(['rpg', 'action'])
    const canon = new Set(['rpg', 'strategy', 'action'])
    const m = computeMatchedTagCanonicals(canon, 'resource', Tc, null)
    expect(m).toEqual(['action', 'rpg']) // 排序
  })

  it('REASONS-16: computeMatchedTagCanonicals — home 模式返回兴趣 > 0 的交集', () => {
    const homeU = new Map([['rpg', 1.0], ['action', 0], ['strategy', 0.5]])
    const canon = new Set(['rpg', 'action', 'strategy', 'puzzle'])
    const m = computeMatchedTagCanonicals(canon, 'home', null, homeU)
    // action 权重 0 → 不入选
    expect(m).toEqual(['rpg', 'strategy'])
  })

  it('REASONS-17: recent-activity 权重为 0 时不产生', async () => {
    const db = createRecDb()
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    seedActivity(db, 'act1', 'game', 'c1', '2026-07-10T00:00:00Z')
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: makeResolver(), nowFn: () => NOW })
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, weights: { activity: 0 } })
    if (!r.ok) throw new Error(r.code!)
    expect(db.open).toBe(false) // 服务已真实关闭连接
    const c1 = r.data.hits.find(x => x.entityKey === 'resource::games::c1')
    expect(c1.reasons.find(rr => rr.code === 'recent-activity')).toBeUndefined()
    expect(c1.reasons.find(rr => rr.code === 'tag-overlap')).toBeDefined()
    expect(c1.reasons.find(rr => rr.code === 'recently-added')).toBeDefined()
  })
})
