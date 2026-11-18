/**
 * recommendation-ipc 测试（Phase 18 Round 2，设计报告 v6 §三 / §十四 / §十五）
 *
 * 覆盖：senderFrame 允许/拒绝；四种 context；context 不存在/类型不匹配；
 * limit/weights/tags 边界；SQL 注入只作为值处理；结果数量 ≤ limit；
 * 公开结果不含 resolvedPath/内部字段/SQL 表名；resourcePath/storageBinding 可供守卫使用；
 * 错误码与 message 脱敏；未授权和非法输入均不得访问数据库；TEST_DB_NOT_CONFIGURED fail-closed。
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)

const handlers = require('../../electron/ipc/recommendation-handlers')
const vsf = require('../../electron/utils/validate-sender-frame')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

function mockIpcMain() {
  const h: Record<string, Function> = {}
  return {
    handle(ch: string, fn: Function) { h[ch] = fn },
    getHandlers() { return h },
  }
}

import { makeTrustedSender } from './helpers/trusted-sender'

function mockEvent() {
  return { senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' }, sender: makeTrustedSender({ id: 1 }) }
}

function badSenderEvent() {
  return { senderFrame: { parent: { id: 2 }, url: 'file:///C:/test/dist/index.html' }, sender: { id: 1 } }
}

function seedDb(db: Database.Database) {
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE settings (id TEXT PRIMARY KEY DEFAULT 'main', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  const now = new Date().toISOString()
  const insert = (table: string, id: string, obj: Record<string, unknown>) =>
    db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), now, 1)
  const tag = (entityKind: string, resourceType: string, resourceId: string, tagDisplay: string, tagCanonical: string) =>
    db.prepare(`INSERT INTO resource_tags (entityKind,resourceType,resourceId,tagDisplay,tagCanonical) VALUES (?,?,?,?,?)`).run(entityKind, resourceType, resourceId, tagDisplay, tagCanonical)

  insert('games', 'src', { resourceType: 'game', name: '源游戏', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01' })
  insert('games', 'c1', { resourceType: 'game', name: '候选1', tags: ['rpg', 'action'], isFavorite: false, addedDate: '2026-01-01', resourcePath: 'D:\\safe\\c1.exe', storageBinding: { version: 1, stableId: 'guid-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'safe\\c1.exe' } })
  insert('games', 'c2', { resourceType: 'game', name: '候选2', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01', resourcePath: 'D:\\safe\\c2.exe', storageBinding: { version: 1, stableId: 'guid-2', identitySource: 'volume-guid', identityReliable: true, relativePath: 'safe\\c2.exe' } })
  insert('video', 'v1', { resourceType: 'video', name: '电影1', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01' })
  insert('audio', 'a1', { resourceType: 'audioFolder', name: '音频文件夹', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01' })
  tag('resource', 'games', 'src', 'rpg', 'rpg')
  tag('resource', 'games', 'c1', 'rpg', 'rpg')
  tag('resource', 'games', 'c1', 'action', 'action')
  tag('resource', 'games', 'c2', 'rpg', 'rpg')
  tag('resource', 'video', 'v1', 'rpg', 'rpg')
  tag('resource', 'audioFolder', 'a1', 'rpg', 'rpg')

  // 文件夹 + 媒体组种子（folder/mediaGroup context 用）
  db.prepare(`INSERT INTO resource_folders (id,pageId,resourceType,jsonData,timestamp,version) VALUES ('f1','games','game',?,?,?)`)
    .run(JSON.stringify({ resourceType: 'game', name: '收藏夹', tags: ['rpg'], createdAt: '2026-01-01' }), now, 1)
  tag('folder', 'games', 'f1', 'rpg', 'rpg')
  db.prepare(`INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','games','k1','组1',0,'2026-01-01','2026-01-01')`).run()
  db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('gm1','g1','game','c1','gallery',0,'2026-01-01','2026-01-01')`).run()
}

let tmp: TempDir
let templatePath: string
let dbPath: string
let seq = 0
let prepareCount: () => number
let openCount: () => number
let resolverCallCount: () => number

beforeAll(() => {
  tmp = createTempDir()
  templatePath = path.join(tmp.path, 'template.db')
  const db = new Database(templatePath)
  seedDb(db)
  db.close()
})

beforeEach(() => {
  // 模板文件复制：每测试独立文件库（连接可真实关闭），避免重复建表的高并行负载
  dbPath = path.join(tmp.path, `test-${seq++}.db`)
  fs.copyFileSync(templatePath, dbPath)
  let prepares = 0
  let opens = 0
  let resolverCalls = 0
  handlers.__setDbFactory(() => {
    opens++
    const d = new Database(dbPath)
    const orig = d.prepare.bind(d)
    ;(d as any).prepare = (sql: string) => { prepares++; return orig(sql) }
    return d
  })
  prepareCount = () => prepares
  openCount = () => opens
  const resolver = {
    resolveAvailabilityBatchAsync: async (entities: any[]) => {
      resolverCalls++
      return new Map(entities.map((_, i) => [i, 'available']))
    },
  }
  handlers.__setAvailabilityResolver(resolver)
  resolverCallCount = () => resolverCalls
  vsf.configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
})

afterEach(() => {
  handlers.__unregisterForTests()
  handlers.__resetDbFactory()
  handlers.__setAvailabilityResolver(null as any)
})

afterAll(() => {
  tmp.cleanup()
})

async function query(input: any, event: any = mockEvent()) {
  const ipc = mockIpcMain()
  handlers.__unregisterForTests()
  handlers.registerRecommendationIpcHandlers(ipc)
  return ipc.getHandlers()['recommend-query'](event, input)
}

describe('recommendation IPC', () => {
  it('RI-01: 注册恰好一个通道；重复注册抛错', () => {
    const ipc = mockIpcMain()
    const r = handlers.registerRecommendationIpcHandlers(ipc)
    expect(r.channels).toEqual(['recommend-query'])
    expect(() => handlers.registerRecommendationIpcHandlers(ipc)).toThrow(/ALREADY_REGISTERED/)
  })

  it('RI-02: senderFrame 非法 → UNAUTHORIZED，且 0 数据库访问', async () => {
    const before = prepareCount()
    const res = await query({ context: { kind: 'home' } }, badSenderEvent())
    expect(res).toEqual({ ok: false, code: 'UNAUTHORIZED', message: expect.any(String), channel: 'recommend-query' })
    expect(prepareCount()).toBe(before) // 未触达数据库
  })

  it('RI-03: senderFrame 合法 → 正常执行', async () => {
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(res.ok).toBe(true)
    expect(res.data.hits.length).toBeGreaterThan(0)
  })

  it('RI-04: 非普通对象输入 → INVALID_INPUT，0 数据库访问', async () => {
    for (const bad of ['str', [1, 2], 42, true]) {
      const before = prepareCount()
      const res = await query(bad)
      expect(res.code).toBe('INVALID_INPUT')
      expect(prepareCount()).toBe(before)
    }
  })

  it('RI-05: 四种 context 均可正常查询', async () => {
    const home = await query({ context: { kind: 'home' }, limit: 50 })
    expect(home.ok).toBe(true)
    const resource = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(resource.ok).toBe(true)
    const folder = await query({ context: { kind: 'folder', folderId: 'f1', pageId: 'games' }, limit: 50 })
    expect(folder.ok).toBe(true)
    const group = await query({ context: { kind: 'mediaGroup', groupId: 'g1', pageId: 'games' }, limit: 50 })
    expect(group.ok).toBe(true)
  })

  it('RI-06: context 不存在 → CONTEXT_NOT_FOUND', async () => {
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'ghost' } })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('CONTEXT_NOT_FOUND')
  })

  it('RI-07: context 类型不匹配 → CONTEXT_TYPE_MISMATCH', async () => {
    const res = await query({ context: { kind: 'folder', folderId: 'f1', pageId: 'audio' } })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('CONTEXT_TYPE_MISMATCH')
  })

  /**
   * 非法输入全量断言：INVALID_INPUT + dbFactory 打开 0 次 + prepare 0 次 + resolver 0 次。
   * 验证「所有纯输入验证必须在任何数据库/资源表/listVolumes/availabilityResolver 之前完成」。
   */
  async function assertZeroDbForInvalid(input: any) {
    const beforeOpen = openCount()
    const beforePrep = prepareCount()
    const beforeResolver = resolverCallCount()
    const res = await query(input)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('INVALID_INPUT')
    expect(openCount()).toBe(beforeOpen)          // 数据库打开次数不增加
    expect(prepareCount()).toBe(beforePrep)       // settings/资源表 prepare 不增加
    expect(resolverCallCount()).toBe(beforeResolver) // availabilityResolver 不调用
  }

  it('RI-08: 非法 context（未知 kind / 非规范 resourceType / 未知 pageId）→ INVALID_INPUT，零数据库访问', async () => {
    await assertZeroDbForInvalid({ context: { kind: 'bogus' } })
    await assertZeroDbForInvalid({ context: { kind: 'resource', resourceType: 'not-a-type', resourceId: 'x' } })
    await assertZeroDbForInvalid({ context: { kind: 'folder', folderId: 'f1', pageId: 'custom-123' } })
    await assertZeroDbForInvalid({ context: { kind: 'resource', resourceType: 'game' } }) // 缺 resourceId
    await assertZeroDbForInvalid({ context: { kind: 'resource', resourceType: 'game', resourceId: '' } })
  })

  it('RI-09: limit 边界 — 0/51/非整数 → INVALID_INPUT 零数据库访问；1/50 → ok', async () => {
    for (const bad of [0, 51, 2.5, -1, '10']) {
      await assertZeroDbForInvalid({ context: { kind: 'home' }, limit: bad })
    }
    expect((await query({ context: { kind: 'home' }, limit: 1 })).ok).toBe(true)
    expect((await query({ context: { kind: 'home' }, limit: 50 })).ok).toBe(true)
  })

  it('RI-10: weights 非法（负数/NaN/>1/非数字）→ INVALID_INPUT 零数据库访问', async () => {
    await assertZeroDbForInvalid({ context: { kind: 'home' }, weights: { tag: -0.1 } })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, weights: { tag: NaN } })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, weights: { favorite: 1.5 } })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, weights: { activity: 'yes' } })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, weights: 'not-an-object' })
  })

  it('RI-11: tags 边界 — 超过 10 项 / 非字符串项 / 非数组 → INVALID_INPUT 零数据库访问', async () => {
    await assertZeroDbForInvalid({ context: { kind: 'home' }, includeTags: Array.from({ length: 11 }, (_, i) => `t${i}`) })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, anyTags: ['ok', 42] })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, excludeTags: 'not-an-array' })
    await assertZeroDbForInvalid({ context: { kind: 'home' }, includeTags: ['ok', null] })
  })

  it('RI-19: null/undefined/数组/原始值/空对象/缺 context → INVALID_INPUT 零数据库访问', async () => {
    await assertZeroDbForInvalid(null)
    await assertZeroDbForInvalid(undefined)
    await assertZeroDbForInvalid([1, 2])
    await assertZeroDbForInvalid('string')
    await assertZeroDbForInvalid(42)
    await assertZeroDbForInvalid(true)
    await assertZeroDbForInvalid({}) // 缺 context
    await assertZeroDbForInvalid({ context: undefined })
  })

  it('RI-20: 开关关闭 + 非法输入 → 仍为 INVALID_INPUT 且零数据库访问（不得返回 disabled）', async () => {
    // 关闭开关
    const w = new Database(dbPath)
    try {
      const row = w.prepare(`SELECT jsonData FROM settings WHERE id='main'`).get() as any
      const parsed = row ? JSON.parse(row.jsonData) : {}
      parsed.recommendations = parsed.recommendations || {}
      parsed.recommendations.enabled = false
      if (row) w.prepare(`UPDATE settings SET jsonData=? WHERE id='main'`).run(JSON.stringify(parsed))
      else w.prepare(`INSERT INTO settings (id,jsonData,timestamp,version) VALUES ('main',?,?,?)`).run(JSON.stringify(parsed), new Date().toISOString(), 1)
    } finally { w.close() }
    // 非法输入：必须 INVALID_INPUT（优先于开关检查），且 0 数据库访问（C1 都不开）
    const beforeOpen = openCount()
    const beforePrep = prepareCount()
    const beforeResolver = resolverCallCount()
    const res = await query({ context: { kind: 'home' }, limit: 0 })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('INVALID_INPUT')
    expect(openCount()).toBe(beforeOpen)
    expect(prepareCount()).toBe(beforePrep)
    expect(resolverCallCount()).toBe(beforeResolver)
    // 对照：合法输入 + 开关关闭 → disabled（不破坏既有行为）
    const ok = await query({ context: { kind: 'home' } })
    expect(ok.ok).toBe(true)
    expect(ok.data.disabled).toBe(true)
  })

  it('RI-21: 全零权重经真实 IPC 链 → ok + warnings 恰含 weights_all_zero_fallback（警告不丢失）', async () => {
    const res = await query({
      context: { kind: 'resource', resourceType: 'game', resourceId: 'src' },
      limit: 50,
      weights: { tag: 0, favorite: 0, activity: 0, freshness: 0 },
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      // 全零权重回退默认权重 → 唯一警告
      expect(res.data.warnings).toEqual(['weights_all_zero_fallback'])
      // 推荐查询仍正常执行（src 排除自身后有候选）
      expect(res.data.hits.length).toBeGreaterThan(0)
      // 公开结果不得出现内部字段
      for (const h of res.data.hits) {
        const s = JSON.stringify(h)
        expect(s).not.toContain('resolvedPath')
        expect(s).not.toContain('_availRp')
        expect(s).not.toContain('_availBinding')
        expect(s).not.toContain('_tagEntries')
        expect(s).not.toContain('sourceTable')
      }
    }
  })

  it('RI-12: SQL 注入字符串只作为值处理，绝不进入 SQL 标识符', async () => {
    // resourceId 注入：作为值 → 查不到 → CONTEXT_NOT_FOUND（而非 SQL 执行）
    const inject = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: "'; DROP TABLE games;--" } })
    expect(inject.ok).toBe(false)
    if (!inject.ok) expect(inject.code).toBe('CONTEXT_NOT_FOUND')
    // includeTags 注入：作为值处理，不影响候选
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, includeTags: ["rpg' OR '1'='1"] })
    expect(res.ok).toBe(true)
    // 数据库完好
    const d = new Database(dbPath)
    try {
      const t = d.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='games'`).get()
      expect(t).toBeTruthy()
    } finally { d.close() }
  })

  it('RI-13: 结果数量不超过 limit', async () => {
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 1 })
    expect(res.ok).toBe(true)
    expect(res.data.hits.length).toBeLessThanOrEqual(1)
  })

  it('RI-14: 公开结果不含 resolvedPath、内部字段和 SQL 表名', async () => {
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(res.ok).toBe(true)
    for (const h of res.data.hits) {
      const s = JSON.stringify(h)
      expect(s).not.toContain('resolvedPath')
      expect(s).not.toContain('_availRp')
      expect(s).not.toContain('_availBinding')
      expect(s).not.toContain('_tagEntries')
      expect(s).not.toContain('sourceTable')
    }
  })

  it('RI-15: resourcePath/storageBinding 保留，可供后续守卫使用', async () => {
    const res = await query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    // c1 是媒体组成员（被组抑制），用独立候选 c2 断言 payload 契约
    const c2 = res.data.hits.find((x: any) => x.entityKey === 'resource::games::c2')
    expect(c2).toBeDefined()
    expect(c2.resourcePayload.resourcePath).toBe('D:\\safe\\c2.exe')
    expect(c2.resourcePayload.storageBinding).toBeDefined()
    expect(c2.resourcePayload.storageBinding.stableId).toBe('guid-2')
    expect(c2.reference.resourceType).toBe('games')
  })

  it('RI-16: 错误码与 message 脱敏（不含 SQL/路径/表名/堆栈）', async () => {
    handlers.__setDbFactory(() => {
      const d = new Database(dbPath)
      ;(d as any).prepare = () => { throw new Error('SELECT * FROM games WHERE x = "C:\\secret" stack...') }
      return d
    })
    const res = await query({ context: { kind: 'home' } })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('DATABASE_ERROR')
      expect(res.message).not.toContain('games')
      expect(res.message).not.toContain('C:\\secret')
      expect(res.message).not.toContain('stack')
      expect(res.message).not.toContain('SELECT')
    }
  })

  it('RI-17: 未授权访问 0 listVolumes / 0 availability', async () => {
    const resolver = { resolveAvailabilityBatchAsync: vi.fn(async () => new Map()) }
    handlers.__setAvailabilityResolver(resolver)
    await query({ context: { kind: 'home' } }, badSenderEvent())
    expect(resolver.resolveAvailabilityBatchAsync).not.toHaveBeenCalled()
  })

  it('RI-18: 无 db 工厂 + 测试环境 → TEST_DB_NOT_CONFIGURED fail-closed', async () => {
    handlers.__resetDbFactory()
    const ipc = mockIpcMain()
    handlers.__unregisterForTests()
    handlers.registerRecommendationIpcHandlers(ipc)
    await expect(ipc.getHandlers()['recommend-query'](mockEvent(), { context: { kind: 'home' } }))
      .rejects.toThrow('TEST_DB_NOT_CONFIGURED')
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
