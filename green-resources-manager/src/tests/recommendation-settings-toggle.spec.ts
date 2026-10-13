/**
 * recommendation-settings-toggle 测试（Phase 18 Round 2，设计报告 v6 §6 / §11）
 *
 * 覆盖：settings 键缺失默认开启；recommendations 缺失默认开启；enabled=true 正常计算；
 * enabled=false 返回 disabled + RECOMMENDATIONS_DISABLED；关闭后仅 1 次 settings 查询、
 * 0 资源表/文件夹/媒体组/Tag/活动查询、0 listVolumes、0 availability；
 * 计算期间关闭 → 第二次检查丢弃结果；关闭后重新开启恢复；C1/C2/C3 独立连接指向同一文件；
 * 每连接最终关闭；settings JSON 异常确定性行为；DATABASE_ERROR 脱敏；SQLITE_BUSY 映射；
 * 并发请求互不污染。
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

/** 完整推荐 schema（与 Round 1 服务一致）+ settings + 种子资源 */
function seedDb(db: Database.Database) {
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE settings (id TEXT PRIMARY KEY DEFAULT 'main', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('src', JSON.stringify({ resourceType: 'game', name: '源游戏', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01' }), now, 1)
  db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run('c1', JSON.stringify({ resourceType: 'game', name: '候选游戏', tags: ['rpg'], isFavorite: false, addedDate: '2026-01-01' }), now, 1)
  db.prepare(`INSERT INTO resource_tags (entityKind,resourceType,resourceId,tagDisplay,tagCanonical) VALUES ('resource','games','src','rpg','rpg')`).run()
  db.prepare(`INSERT INTO resource_tags (entityKind,resourceType,resourceId,tagDisplay,tagCanonical) VALUES ('resource','games','c1','rpg','rpg')`).run()
}

/** 读取/写入 settings.recommendations.enabled */
function setEnabled(db: Database.Database, enabled: boolean | null) {
  const row = db.prepare(`SELECT jsonData FROM settings WHERE id='main'`).get() as any
  if (!row) {
    if (enabled === null) return
    const parsed: any = { recommendations: { enabled } }
    db.prepare(`INSERT INTO settings (id,jsonData,timestamp,version) VALUES ('main',?,?,?)`).run(JSON.stringify(parsed), new Date().toISOString(), 1)
    return
  }
  if (enabled === null) {
    db.prepare(`DELETE FROM settings WHERE id='main'`).run()
    return
  }
  const parsed = JSON.parse(row.jsonData)
  parsed.recommendations = parsed.recommendations || {}
  parsed.recommendations.enabled = enabled
  db.prepare(`UPDATE settings SET jsonData=? WHERE id='main'`).run(JSON.stringify(parsed))
}

function setSettingsJson(db: Database.Database, json: string) {
  const row = db.prepare(`SELECT jsonData FROM settings WHERE id='main'`).get() as any
  if (row) db.prepare(`UPDATE settings SET jsonData=? WHERE id='main'`).run(json)
  else db.prepare(`INSERT INTO settings (id,jsonData,timestamp,version) VALUES ('main',?,?,?)`).run(json, new Date().toISOString(), 1)
}

let tmp: TempDir
let templatePath: string
let dbPath: string
let seq = 0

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
  handlers.__setDbFactory(() => new Database(dbPath))
  // 推荐核心步骤 8 硬过滤：unknown 会被移除，mock 必须返回每个实体的 available
  handlers.__setAvailabilityResolver({
    resolveAvailabilityBatchAsync: async (entities: any[]) => new Map(entities.map((_, i) => [i, 'available'])),
  })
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

async function runQuery(input: any = {}) {
  const ipc = mockIpcMain()
  handlers.__unregisterForTests() // 允许同一测试内多次 runQuery
  handlers.registerRecommendationIpcHandlers(ipc)
  return ipc.getHandlers()['recommend-query'](mockEvent(), input)
}

describe('推荐 settings 开关', () => {
  it('ST-01: settings 键缺失（settings 表为空）默认开启', async () => {
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(false)
    expect(r.data.hits.length).toBe(1)
    expect(r.data.hits[0].entityKey).toBe('resource::games::c1')
  })

  it('ST-02: settings 行存在但 recommendations 缺失 → 默认开启', async () => {
    const db = new Database(dbPath)
    try { setSettingsJson(db, JSON.stringify({ theme: 'dark' })) } finally { db.close() }
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(false)
  })

  it('ST-03: enabled=true 正常计算', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, true) } finally { db.close() }
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(false)
    expect(r.data.hits.length).toBe(1)
  })

  it('ST-04: enabled=false → 返回 disabled', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(true)
    expect(r.data.hits).toEqual([])
    expect(r.data.total).toBe(0)
  })

  it('ST-05: disabled 响应包含 RECOMMENDATIONS_DISABLED warning', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const r = await runQuery({ context: { kind: 'home' } })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(true)
    expect(r.data.warnings).toEqual(['RECOMMENDATIONS_DISABLED'])
  })

  it('ST-06: 关闭后只有 1 次 settings 查询', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const prepares: string[] = []
    handlers.__setDbFactory(() => {
      const d = new Database(dbPath)
      const orig = d.prepare.bind(d)
      ;(d as any).prepare = (sql: string) => { prepares.push(String(sql)); return orig(sql) }
      return d
    })
    const r = await runQuery({ context: { kind: 'home' } })
    expect(r.data.disabled).toBe(true)
    expect(prepares.length).toBe(1)
    expect(prepares[0]).toContain('settings')
  })

  it('ST-07: 关闭后资源表/文件夹/媒体组/Tag/活动 0 查询', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const prepares: string[] = []
    handlers.__setDbFactory(() => {
      const d = new Database(dbPath)
      const orig = d.prepare.bind(d)
      ;(d as any).prepare = (sql: string) => { prepares.push(String(sql)); return orig(sql) }
      return d
    })
    await runQuery({ context: { kind: 'home' } })
    for (const sql of prepares) {
      expect(sql).toContain('settings')
      expect(sql).not.toMatch(/FROM\s+"?games"?/i)
      expect(sql).not.toMatch(/resource_folders|media_groups|resource_tags|resource_activity/i)
    }
  })

  it('ST-08: 关闭后 listVolumes 为 0', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const lv = vi.fn(async () => ({ success: true, data: [] }))
    handlers.__setAvailabilityResolver({ resolveAvailabilityBatchAsync: async (es: any[]) => { await lv(); return new Map() } })
    await runQuery({ context: { kind: 'home' } })
    expect(lv).not.toHaveBeenCalled()
  })

  it('ST-09: 关闭后 availability 为 0 调用', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const resolver = { resolveAvailabilityBatchAsync: vi.fn(async () => new Map()) }
    handlers.__setAvailabilityResolver(resolver)
    await runQuery({ context: { kind: 'home' } })
    expect(resolver.resolveAvailabilityBatchAsync).not.toHaveBeenCalled()
  })

  it('ST-10: 第一次开启、计算期间关闭 → 第二次检查丢弃结果返回 disabled', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, true) } finally { db.close() }
    let release: () => void = () => {}
    const gate = new Promise<void>(res => { release = res })
    const resolver = {
      resolveAvailabilityBatchAsync: vi.fn(async () => {
        await gate // 挂起 availability（C2 已关闭，等待 C3 检查）
        return new Map()
      }),
    }
    handlers.__setAvailabilityResolver(resolver)
    const ipc = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipc)
    const pending = ipc.getHandlers()['recommend-query'](mockEvent(), { context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    // 等 C1/C2 完成并挂起在 availability
    await new Promise(res => setTimeout(res, 20))
    const w = new Database(dbPath)
    try { setEnabled(w, false) } finally { w.close() }
    release()
    const r = await pending
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(true)
    expect(r.data.hits).toEqual([]) // 已计算的结果被丢弃
  })

  it('ST-11: 第一次关闭后重新开启，下一请求正常恢复', async () => {
    const db = new Database(dbPath)
    try { setEnabled(db, false) } finally { db.close() }
    const r1 = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r1.data.disabled).toBe(true)
    const w = new Database(dbPath)
    try { setEnabled(w, true) } finally { w.close() }
    const r2 = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r2.data.disabled).toBe(false)
    expect(r2.data.hits.length).toBe(1)
  })

  it('ST-12: C1/C2/C3 为三个独立连接', async () => {
    const conns: Database.Database[] = []
    handlers.__setDbFactory(() => { const d = new Database(dbPath); conns.push(d); return d })
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(conns.length).toBe(3)
    expect(conns[0]).not.toBe(conns[1])
    expect(conns[1]).not.toBe(conns[2])
    expect(conns[0]).not.toBe(conns[2])
  })

  it('ST-13: 三个连接指向同一临时数据库文件', async () => {
    const paths: string[] = []
    handlers.__setDbFactory(() => {
      const d = new Database(dbPath)
      paths.push((d as any).name)
      return d
    })
    await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(paths.length).toBe(3)
    for (const p of paths) expect(p).toBe(dbPath)
  })

  it('ST-14: 每个连接最终关闭', async () => {
    const conns: Database.Database[] = []
    handlers.__setDbFactory(() => { const d = new Database(dbPath); conns.push(d); return d })
    await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(conns.length).toBe(3)
    for (const c of conns) expect(c.open).toBe(false)
  })

  it('ST-15: settings JSON 异常 → 确定性默认开启', async () => {
    const db = new Database(dbPath)
    try { setSettingsJson(db, '{not valid json!!') } finally { db.close() }
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(true)
    expect(r.data.disabled).toBe(false)
    expect(r.data.hits.length).toBe(1)
  })

  it('ST-16: 数据库异常 → DATABASE_ERROR 脱敏（不泄漏 SQL/表名）', async () => {
    handlers.__setDbFactory(() => {
      const d = new Database(dbPath)
      ;(d as any).prepare = () => { throw new Error('boom: SELECT * FROM games -- secret') }
      return d
    })
    const r = await runQuery({ context: { kind: 'home' } })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.code).toBe('DATABASE_ERROR')
      expect(r.message).not.toContain('games')
      expect(r.message).not.toContain('boom')
      expect(r.message).not.toContain('secret')
    }
  })

  it('ST-17: SQLITE_BUSY → DATABASE_BUSY', async () => {
    let calls = 0
    handlers.__setDbFactory(() => {
      calls++
      const d = new Database(dbPath)
      if (calls === 3) { // C3 检查时抛 SQLITE_BUSY
        ;(d as any).prepare = () => { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }) }
      }
      return d
    })
    const r = await runQuery({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('DATABASE_BUSY')
  })

  it('ST-18: 并发请求互不污染', async () => {
    const conns: Database.Database[] = []
    handlers.__setDbFactory(() => { const d = new Database(dbPath); conns.push(d); return d })
    const ipc = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipc)
    const h = ipc.getHandlers()['recommend-query']
    const input = { context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 }
    const [r1, r2] = await Promise.all([h(mockEvent(), input), h(mockEvent(), input)])
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(true)
    expect(r1.data.hits.map((x: any) => x.entityKey)).toEqual(r2.data.hits.map((x: any) => x.entityKey))
    expect(conns.length).toBe(6) // 2 请求 × 3 连接
    for (const c of conns) expect(c.open).toBe(false)
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
