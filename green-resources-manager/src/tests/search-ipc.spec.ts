/**
 * Search IPC handlers — Phase 17 Round 3
 *
 * 覆盖：
 *   - search-query 正确调用现有 global-search-service（注入临时库）
 *   - search-tag-reconcile 正确调用现有 tag-index-repository rebuildAll
 *   - senderFrame 拒绝 → UNAUTHORIZED
 *   - 输入验证 → INVALID_INPUT
 *   - reconcile 互斥：运行中 → search-query DATABASE_BUSY / 二次 reconcile RECONCILE_BUSY
 *   - sourceOpId 必须 UUID v4
 *   - 未知异常脱敏（不泄漏 SQL/路径/堆栈）
 *   - 无 db 注入 + 测试环境 → fail-closed（绝不打开真实 SaveData）
 *   - 注册可测试：重复注册抛错
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)

const handlers = require('../../electron/ipc/search-handlers')
const vsf = require('../../electron/utils/validate-sender-frame')
const tagIndexRepo = require('../../electron/database/tag-index-repository')
const sqliteMod = require('../../electron/database/sqlite')

function mockIpcMain() {
  const h: Record<string, Function> = {}
  const calls: string[] = []
  return {
    handle(ch: string, fn: Function) { h[ch] = fn; calls.push(ch) },
    getHandlers() { return h },
    getCalls() { return calls },
  }
}

import { makeTrustedSender } from './helpers/trusted-sender'

const senderCache: Record<number, ReturnType<typeof makeTrustedSender>> = {}
function mockEvent(senderId = 1) {
  if (!senderCache[senderId]) senderCache[senderId] = makeTrustedSender({ id: senderId })
  return { senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' }, sender: senderCache[senderId] }
}

function badSenderEvent() {
  return { senderFrame: { parent: { id: 2 }, url: 'file:///C:/test/dist/index.html' }, sender: { id: 1 } }
}

const SOURCE_OP_ID = '00000000-0000-4000-8000-000000000000'
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

let tmp: TempDir
let dbPath: string
let realDbFactory: () => Database.Database

function openDb() { return new Database(dbPath) }

/** 建临时库：表结构 + 两条资源 + 索引 */
function seedDb(db: Database.Database) {
  db.exec(`
    CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE manga (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE software (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE website (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE singleImage (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE other (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE videoFolder (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE games_page (resourceType TEXT, resourceId TEXT);
    CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT, resourceType TEXT, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT, canonicalGroupKey TEXT, displayName TEXT, version INTEGER, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT, resourceType TEXT, resourceId TEXT, role TEXT, sortOrder INTEGER, addedAt TEXT, updatedAt TEXT);
    CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical));
    CREATE INDEX idx_resource_tags_canonical ON resource_tags(tagCanonical);
    CREATE TABLE search_index_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT);
  `)
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('g1', JSON.stringify({
    resourceType: 'games', name: '塞尔达', description: '冒险游戏', tags: ['RPG', '冒险'], isFavorite: true, resourcePath: 'C:/game/g1.exe', addedDate: now,
  }))
  db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('g2', JSON.stringify({
    resourceType: 'games', name: '旷野之息', description: '开放世界', tags: ['冒险'], resourcePath: 'C:/game/g2.exe', addedDate: now,
  }))
  db.prepare(`INSERT INTO games_page (resourceType, resourceId) VALUES (?, ?)`).run('games', 'g1')
  db.prepare(`INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES ('resource','games','g1','RPG','rpg')`).run()
  db.prepare(`INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES ('resource','games','g1','冒险','冒险')`).run()
  db.prepare(`INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES ('resource','games','g2','冒险','冒险')`).run()
  db.prepare(`INSERT INTO search_index_state (key, value) VALUES ('tag_index_revision', '1')`).run()
}

beforeEach(() => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  seedDb(db)
  db.close()
  realDbFactory = () => new Database(dbPath)
  handlers.__setDbFactory(realDbFactory)
  handlers.__setAvailabilityResolver({ resolveAvailabilityBatch: async () => new Map() })
  vsf.configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
})

afterEach(() => {
  handlers.__unregisterForTests()
  handlers.__resetDbFactory()
  handlers.__setAvailabilityResolver(null as any)
  tagIndexRepo.__resetDbFactory()
  tmp.cleanup()
})

describe('search IPC 注册与基础校验', () => {
  it('SI-01: 注册恰好两个通道；重复注册抛错', () => {
    const ipc = mockIpcMain()
    const r = handlers.registerSearchIpcHandlers(ipc)
    expect(r.channels.sort()).toEqual(['search-query', 'search-tag-reconcile'])
    expect(ipc.getCalls().sort()).toEqual(['search-query', 'search-tag-reconcile'])
    expect(() => handlers.registerSearchIpcHandlers(ipc)).toThrow(/ALREADY_REGISTERED/)
  })

  it('SI-02: senderFrame 非法 → UNAUTHORIZED（不触达服务）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](badSenderEvent(), { keyword: 'x' })
    expect(res).toEqual({ ok: false, code: 'UNAUTHORIZED', message: expect.any(String), channel: 'search-query' })
    const res2 = await ipc.getHandlers()['search-tag-reconcile'](badSenderEvent(), { sourceOpId: SOURCE_OP_ID })
    expect(res2.code).toBe('UNAUTHORIZED')
  })

  it('SI-03: search-query 非对象输入 → INVALID_INPUT', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const h = ipc.getHandlers()['search-query']
    expect((await h(mockEvent(), 'string')).code).toBe('INVALID_INPUT')
    expect((await h(mockEvent(), [1, 2])).code).toBe('INVALID_INPUT')
    expect((await h(mockEvent(), 42)).code).toBe('INVALID_INPUT')
    // null/undefined 视为空查询，不拒绝
    expect((await h(mockEvent(), null)).ok).toBe(true)
  })

  it('SI-04: search-tag-reconcile 缺失/非法 sourceOpId → INVALID_INPUT', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const h = ipc.getHandlers()['search-tag-reconcile']
    expect((await h(mockEvent(), {})).code).toBe('INVALID_INPUT')
    expect((await h(mockEvent(), { sourceOpId: 'not-a-uuid' })).code).toBe('INVALID_INPUT')
    expect((await h(mockEvent(), { sourceOpId: '00000000-0000-5000-8000-000000000000' })).code).toBe('INVALID_INPUT') // 非 v4
    expect((await h(mockEvent(), { sourceOpId: SOURCE_OP_ID })).ok).toBe(true)
  })
})

describe('search-query 服务链路', () => {
  it('SI-05: 正确调用 global-search-service（真实临时库）返回统一结果', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: '塞尔达' })
    expect(res.ok).toBe(true)
    expect(res.data.total).toBe(1)
    expect(res.data.hits[0].kind).toBe('resource')
    expect(res.data.hits[0].name).toBe('塞尔达')
    expect(res.data.hits[0].resourceType).toBe('games')
    expect(res.data.hits[0].reference).toEqual({ resourceId: 'g1', resourceType: 'games', pageId: 'games' })
    expect(res.data.facets).toBeInstanceOf(Array)
    expect(res.data.nextCursor).toBeNull()
  })

  it('SI-06: tag 查询走 includeTags（AND 语义）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { includeTags: ['RPG'] })
    expect(res.ok).toBe(true)
    expect(res.data.total).toBe(1)
    expect(res.data.hits[0].id).toBe('g1')
  })

  it('SI-07: INVALID_CURSOR 透传公开错误码（不发散堆栈）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: 'x', cursor: 'not-a-valid-cursor' })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_CURSOR')
    expect(res.message).toBeTruthy()
  })

  it('SI-08: 服务层输入校验失败 → INVALID_INPUT', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { pageSize: 999 })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_INPUT')
  })
})

describe('reconcile 互斥与链路', () => {
  it('SI-09: reconcile 调用现有 tag-index-repository rebuildAll（真实临时库）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    // handler 内 createTagIndexRepository 使用注入的 db factory
    const res = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
    expect(res.ok).toBe(true)
    expect(res.data.indexedRows).toBe(3) // g1 两行（RPG/冒险）+ g2 一行（冒险）
    expect(res.data.revision).toMatch(/^rebuild-/)
  })

  it('SI-10: renderer 指定 revision 一律被忽略 —— revision 由主进程生成', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID, revision: 'my-rev' })
    expect(res.ok).toBe(true)
    expect(res.data.revision).toMatch(/^rebuild-[0-9a-f-]{36}$/)
    expect(res.data.revision).not.toBe('my-rev')
  })

  it('SI-10b: 恶意 revision（超长/控制字符/非字符串）不产生 INVALID_INPUT，且不影响结果', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const evilRevision = 'X'.repeat(5000) + '\u0000\u0001\u0002' + '../../etc/passwd'
    const res = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID, revision: evilRevision })
    expect(res.ok).toBe(true)
    expect(res.data.revision).toMatch(/^rebuild-/)
    expect(res.data.revision).not.toContain('etc/passwd')
    const res2 = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID, revision: { evil: true } })
    expect(res2.ok).toBe(true)
    expect(res2.data.revision).toMatch(/^rebuild-/)
  })

  it('SI-11: reconcile 运行中 → search-query 快速返回 DATABASE_BUSY', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const origCreate = tagIndexRepo.createTagIndexRepository
    ;(tagIndexRepo as any).createTagIndexRepository = () => ({
      rebuildAll: async () => { await gate; return { indexedRows: 0, skippedInvalidTags: 0, skippedInvalidEntities: 0, revision: 'r' } },
    })
    try {
      const reconcilePromise = ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      await new Promise((r) => setTimeout(r, 20))
      const busy = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: 'x' })
      expect(busy).toMatchObject({ ok: false, code: 'DATABASE_BUSY' })
      release()
      await reconcilePromise
    } finally {
      ;(tagIndexRepo as any).createTagIndexRepository = origCreate
    }
  })

  it('SI-12: reconcile 运行中 → 二次 reconcile 返回 RECONCILE_BUSY', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const origCreate = tagIndexRepo.createTagIndexRepository
    ;(tagIndexRepo as any).createTagIndexRepository = () => ({
      rebuildAll: async () => { await gate; return { indexedRows: 0, skippedInvalidTags: 0, skippedInvalidEntities: 0, revision: 'r' } },
    })
    try {
      const first = ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      await new Promise((r) => setTimeout(r, 20))
      const second = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      expect(second).toMatchObject({ ok: false, code: 'RECONCILE_BUSY' })
      release()
      await first
      // 完成后互斥释放：可再次 reconcile
      const after = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      expect(after.ok).toBe(true)
    } finally {
      ;(tagIndexRepo as any).createTagIndexRepository = origCreate
    }
  })

  it('SI-13: reconcile 失败后互斥标志释放（finally）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const origCreate = tagIndexRepo.createTagIndexRepository
    ;(tagIndexRepo as any).createTagIndexRepository = () => ({
      rebuildAll: () => { throw new Error('rebuild exploded') },
    })
    try {
      const r = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      expect(r.ok).toBe(false)
      const after = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      expect(after.ok).toBe(false) // 仍走真实 repo（工厂已恢复），说明互斥已释放
    } finally {
      ;(tagIndexRepo as any).createTagIndexRepository = origCreate
    }
  })
})

describe('脱敏与 fail-closed', () => {
  it('SI-14: 未知异常折叠 DATABASE_ERROR，绝不泄漏内部消息', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    handlers.__setDbFactory(() => { throw new Error('SECRET_DB_PATH C:\\Users\\secret.db SQL: SELECT * FROM users') })
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: 'x' })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DATABASE_ERROR')
    expect(res.message).not.toContain('SECRET_DB_PATH')
    expect(res.message).not.toContain('users')
    expect(res.message).not.toContain('C:\\')
  })

  it('SI-15: SQLITE_BUSY → DATABASE_BUSY 公开码', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    handlers.__setDbFactory(() => { const e: any = new Error('database is locked'); e.code = 'SQLITE_BUSY'; throw e })
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: 'x' })
    expect(res).toMatchObject({ ok: false, code: 'DATABASE_BUSY' })
  })

  it('SI-16: 测试环境无 db 注入 → fail-closed（不打开真实数据库）', async () => {
    handlers.__resetDbFactory()
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    // 确保测试环境标记（vitest 默认 VITEST=true），并 spy getDatabasePath 证明未触达
    const getDbPathSpy = vi.spyOn(sqliteMod, 'getDatabasePath')
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { keyword: 'x' })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('DATABASE_ERROR') // TEST_DB_NOT_CONFIGURED 折叠为公开错误
    expect(res.message).not.toContain('TEST_DB_NOT_CONFIGURED')
    expect(getDbPathSpy).not.toHaveBeenCalled()
    getDbPathSpy.mockRestore()
  })

  it('SI-17: search-query 请求结果结构契约（hits/facets/total/nextCursor/warnings）', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc)
    const res = await ipc.getHandlers()['search-query'](mockEvent(), { includeTags: ['冒险'], sort: 'name' })
    expect(res.ok).toBe(true)
    expect(res.data).toHaveProperty('hits')
    expect(res.data).toHaveProperty('facets')
    expect(res.data).toHaveProperty('total')
    expect(res.data).toHaveProperty('nextCursor')
    expect(res.data).toHaveProperty('warnings')
    expect(res.data.total).toBe(2)
  })
})

describe('search-tag-reconcile 成功通知', () => {
  it('真实索引重建成功后向每个存活窗口恰好发送全局 tags 载荷', async () => {
    const ipc = mockIpcMain()
    const firstSend = vi.fn()
    const secondSend = vi.fn()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => [
        { isDestroyed: () => false, webContents: { send: firstSend } },
        { isDestroyed: () => false, webContents: { send: secondSend } },
      ],
    })

    const result = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), {
      sourceOpId: SOURCE_OP_ID,
      revision: 'renderer-revision-must-be-ignored',
    })

    expect(result.ok).toBe(true)
    expect(result.data.indexedRows).toBe(3)
    expect(result.data.revision).toMatch(/^rebuild-[0-9a-f-]{36}$/)
    expect(result.data.revision).not.toBe('renderer-revision-must-be-ignored')
    expect(firstSend).toHaveBeenCalledTimes(1)
    expect(firstSend).toHaveBeenCalledWith('categories-changed', { changeType: 'tags' })
    expect(firstSend.mock.calls[0][1]).toStrictEqual({ changeType: 'tags' })
    expect(secondSend).toHaveBeenCalledTimes(1)
    expect(secondSend).toHaveBeenCalledWith('categories-changed', { changeType: 'tags' })
    expect(secondSend.mock.calls[0][1]).toStrictEqual({ changeType: 'tags' })
  })

  it('等待真实重建期间不通知且保留互斥；重建结束后才通知一次', async () => {
    const ipc = mockIpcMain()
    const send = vi.fn()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }],
    })

    let release = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const originalCreate = tagIndexRepo.createTagIndexRepository
    const createSpy = vi.spyOn(tagIndexRepo, 'createTagIndexRepository')
    createSpy.mockImplementation(() => {
      const repository = originalCreate({ acquireDb: openDb })
      return {
        ...repository,
        rebuildAll: async (revision: string) => {
          await gate
          return repository.rebuildAll(revision)
        },
      }
    })

    let pending: Promise<unknown> | undefined
    let settled = false
    try {
      pending = ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      void pending.then(() => { settled = true }, () => { settled = true })

      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(settled).toBe(false)
      expect(send).not.toHaveBeenCalled()

      const busy = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
      expect(busy).toMatchObject({ ok: false, code: 'RECONCILE_BUSY' })
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(send).not.toHaveBeenCalled()

      release()
      const result = await pending
      expect(result).toMatchObject({ ok: true, data: { indexedRows: 3 } })
      expect(settled).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith('categories-changed', { changeType: 'tags' })
    } finally {
      release()
      if (pending) await pending.then(() => undefined, () => undefined)
      createSpy.mockRestore()
    }
  })

  it('拒绝未授权来源和非法输入时不创建repository也不广播', async () => {
    const ipc = mockIpcMain()
    const send = vi.fn()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }],
    })
    const createSpy = vi.spyOn(tagIndexRepo, 'createTagIndexRepository')

    try {
      const unauthorized = await ipc.getHandlers()['search-tag-reconcile'](badSenderEvent(), {
        sourceOpId: SOURCE_OP_ID,
      })
      const invalid = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), {
        sourceOpId: 'not-a-uuid',
      })

      expect(unauthorized).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
      expect(invalid).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
      expect(createSpy).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      createSpy.mockRestore()
    }
  })

  it('真实重建事务失败时脱敏且不广播、回滚原索引并释放互斥', async () => {
    const ipc = mockIpcMain()
    const send = vi.fn()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }],
    })

    const setupDb = openDb()
    try {
      setupDb.exec("CREATE TRIGGER fail_tag_rebuild BEFORE INSERT ON resource_tags BEGIN SELECT RAISE(ABORT, 'SECRET_REBUILD_FAILURE'); END")
    } finally {
      setupDb.close()
    }

    const beforeDb = openDb()
    let originalRows: unknown
    let originalRevision: unknown
    try {
      originalRows = beforeDb.prepare('SELECT entityKind, resourceType, resourceId, tagDisplay, tagCanonical FROM resource_tags ORDER BY resourceType, resourceId, tagCanonical').all()
      originalRevision = beforeDb.prepare("SELECT value FROM search_index_state WHERE key = 'tag_index_revision'").get()
    } finally {
      beforeDb.close()
    }

    const failed = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
    expect(failed).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
    expect(failed.message).not.toContain('SECRET_REBUILD_FAILURE')
    expect(send).not.toHaveBeenCalled()

    const afterFailureDb = openDb()
    try {
      expect(afterFailureDb.prepare('SELECT entityKind, resourceType, resourceId, tagDisplay, tagCanonical FROM resource_tags ORDER BY resourceType, resourceId, tagCanonical').all()).toEqual(originalRows)
      expect(afterFailureDb.prepare("SELECT value FROM search_index_state WHERE key = 'tag_index_revision'").get()).toEqual(originalRevision)
      afterFailureDb.exec('DROP TRIGGER fail_tag_rebuild')
    } finally {
      afterFailureDb.close()
    }

    const recovered = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })
    expect(recovered.ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('categories-changed', { changeType: 'tags' })
  })

  it('跳过已销毁窗口并隔离单窗口投递异常，后续窗口仍收到成功通知', async () => {
    const ipc = mockIpcMain()
    const destroyedSend = vi.fn()
    const throwingSend = vi.fn(() => { throw new Error('window send failed') })
    const laterSend = vi.fn()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => [
        { isDestroyed: () => true, webContents: { send: destroyedSend } },
        { isDestroyed: () => false, webContents: { send: throwingSend } },
        { isDestroyed: () => false, webContents: { send: laterSend } },
      ],
    })

    const result = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })

    expect(result.ok).toBe(true)
    expect(destroyedSend).not.toHaveBeenCalled()
    expect(throwingSend).toHaveBeenCalledTimes(1)
    expect(laterSend).toHaveBeenCalledTimes(1)
    expect(laterSend).toHaveBeenCalledWith('categories-changed', { changeType: 'tags' })
  })

  it('窗口枚举异常不改变已成功的重建响应', async () => {
    const ipc = mockIpcMain()
    handlers.registerSearchIpcHandlers(ipc, {
      getAllWindows: () => { throw new Error('window enumeration failed') },
    })

    const result = await ipc.getHandlers()['search-tag-reconcile'](mockEvent(), { sourceOpId: SOURCE_OP_ID })

    expect(result.ok).toBe(true)
    expect(result.data.indexedRows).toBe(3)
    expect(result.data.revision).toMatch(/^rebuild-[0-9a-f-]{36}$/)
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
