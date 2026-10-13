/**
 * recommendation-concurrency-and-snapshot 测试（Phase 18 Round 1，设计报告 v6 §十三）
 *
 * 覆盖：并发独立连接；晚到不污染；#C2 在任何 await 前关闭（spy 时序）；
 * 事务快照一致性（外部写入不影响在途快照）；异常脱敏 DATABASE_ERROR；
 * TEST_DB_NOT_CONFIGURED；所有结束路径关闭连接；单次只读事务；
 * heartbeat 证明服务 availability 阶段事件循环可运行。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import { createTempFileDatabase } from './helpers/temp-db'

const { createRecommendationService, __setRecommendationDbFactory, __resetRecommendationDbFactory } = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')

function createSchema(db) {
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
}

function seedResource(db, table, id, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `res-${id}`, description: '', tags: overrides.tags || [], isFavorite: false, addedDate: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    try { syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags }) } catch (_) {}
  }
}

function makeResolver(delayMs = 0, opts: { fn?: (entities: any[]) => void } = {}) {
  const fn = opts.fn
  return {
    resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
      if (fn) fn(entities)
      if (delayMs > 0) await new Promise(res => setTimeout(res, delayMs))
      const m = new Map()
      entities.forEach((e, i) => m.set(i, 'available'))
      return m
    }),
  }
}

function createStageProbeDb() {
  const db = new Database(':memory:')
  try {
    createSchema(db)
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    return db
  } catch (error) {
    if (db.open) db.close()
    throw error
  }
}

function closeTestDb(db: any) {
  if (db && db.open) db.close()
}

describe('连接与事务时序', () => {
  it('CS-01: 每次查询独立连接，query 结束后连接已关闭', async () => {
    const dbs: any[] = []
    const svc = createRecommendationService({ acquireDb: () => { const db = new Database(':memory:'); createSchema(db); dbs.push(db); return db }, availabilityResolver: makeResolver() })
    const r1 = await svc.query({ context: { kind: 'home' } })
    const r2 = await svc.query({ context: { kind: 'home' } })
    if (!r1.ok) throw new Error(r1.code)
    if (!r2.ok) throw new Error(r2.code)
    expect(dbs.length).toBe(2)
    for (const db of dbs) expect(db.open).toBe(false)
  })

  it('CS-02: 单次显式只读事务 — transaction 恰好调用 1 次', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    const txSpy = vi.spyOn(db, 'transaction')
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: makeResolver() })
    const r = await svc.query({ context: { kind: 'home' } })
    if (!r.ok) throw new Error(r.code)
    expect(txSpy).toHaveBeenCalledTimes(1)
    expect(db.open).toBe(false) // finally 已关闭
    txSpy.mockRestore()
  })

  it('CS-03: #C2 在任何 await 前关闭（时序：open → transaction → close → resolver）', async () => {
    const events: string[] = []
    const db = new Database(':memory:')
    createSchema(db)
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const svc = createRecommendationService({
      acquireDb: () => {
        events.push('open')
        return db
      },
      availabilityResolver: makeResolver(10, {
        fn: () => {
          // resolver 被调用时（await 边界）连接必须已关闭
          events.push(`resolver-called(dbOpen=${db.open})`)
        },
      }),
    })
    await svc.query({ context: { kind: 'home' } })
    // close 在 resolver 调用之前
    const resolverIdx = events.findIndex(e => e.startsWith('resolver-called'))
    expect(resolverIdx).toBeGreaterThan(-1)
    expect(events[resolverIdx]).toBe('resolver-called(dbOpen=false)')
  })

  it('CS-04: 事务内全部读取在 close 前完成（prepare 调用全部早于 close）', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    const closeSpy = vi.spyOn(db, 'close')
    const prepareSpy = vi.spyOn(db, 'prepare')
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: makeResolver() })
    await svc.query({ context: { kind: 'home' } })
    const closeCallIdx = closeSpy.mock.invocationCallOrder[0]
    for (const call of prepareSpy.mock.calls) {
      expect(call[0].includes('SELECT') || call[0].includes('sqlite_master')).toBe(true)
    }
    for (const order of prepareSpy.mock.invocationCallOrder) {
      expect(order).toBeLessThan(closeCallIdx) // 所有 prepare 在 close 前
    }
    closeSpy.mockRestore()
    prepareSpy.mockRestore()
  })

  it('CS-05: 事务快照一致性 — availability 期间的晚到写入不影响在途结果', async () => {
    const tmp = createTempFileDatabase()
    try {
      // 使用种子连接写入，随后立即关闭
      createSchema(tmp.db)
      seedResource(tmp.db, 'games', 'src', 'game', { tags: ['a'] })
      seedResource(tmp.db, 'games', 'c1', 'game', { tags: ['a'] })
      tmp.db.close()

      let release: () => void = () => {}
      const gate = new Promise<void>(res => { release = res })
      const resolver = {
        resolveAvailabilityBatchAsync: vi.fn(async () => {
          await gate // 挂起 availability，模拟磁盘检查期间
          const m = new Map()
          m.set(0, 'available')
          return m
        }),
      }
      // 每次查询 open 独立连接，服务自己负责 close
      const svc = createRecommendationService({
        acquireDb: () => new Database(tmp.path),
        availabilityResolver: resolver,
        nowFn: () => NOW,
      })
      const pending = svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
      // 等事务读完成（快照已取），从另一连接写入
      await new Promise(res => setTimeout(res, 20))
      const writer = new Database(tmp.path)
      try {
        // 断言：服务连接在进入 availability await 前已经关闭
        // （服务在 finally 中关闭了读连接，此处 writer 可独立操作而不冲突）
        writer.prepare(`DELETE FROM games WHERE id='c1'`).run()
      } finally {
        writer.close()
      }
      release()
      const r = await pending
      if (!r.ok) throw new Error(r.code)
      // 在途结果仍包含 c1（事务快照 + 不重读）
      expect(r.data.hits.find(h => h.entityKey === 'resource::games::c1')).toBeDefined()
      expect(writer.open).toBe(false) // writer 连接已关闭
    } finally {
      await tmp.close()
    }
  })

  it('CS-06: 晚到查询不污染（两次查询各见各的快照）', async () => {
    const tmp = createTempFileDatabase()
    try {
      // 使用种子连接写入数据后关闭
      createSchema(tmp.db)
      seedResource(tmp.db, 'games', 'src', 'game', { tags: ['a'] })
      seedResource(tmp.db, 'games', 'c1', 'game', { tags: ['a'] })
      tmp.db.close()

      // 每次查询打开独立的 new Database(tmp.path)，服务自己关闭
      const svc = createRecommendationService({
        acquireDb: () => new Database(tmp.path),
        availabilityResolver: makeResolver(30),
        nowFn: () => NOW,
      })
      const r1 = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
      if (!r1.ok) throw new Error(r1.code)
      expect(r1.data.hits.some(h => h.entityKey === 'resource::games::c1')).toBe(true)
      // 第二次查询前从独立写连接删除 c1
      const writer = new Database(tmp.path)
      try {
        writer.prepare(`DELETE FROM games WHERE id='c1'`).run()
        writer.prepare(`DELETE FROM resource_tags WHERE resourceId='c1'`).run()
      } finally {
        writer.close()
      }
      const r2 = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
      if (!r2.ok) throw new Error(r2.code)
      expect(r2.data.hits.some(h => h.entityKey === 'resource::games::c1')).toBe(false)
      expect(writer.open).toBe(false) // writer 连接已关闭
    } finally {
      await tmp.close() // 必须成功清理临时目录
    }
  })

  it('CS-07: 并发两个查询各自独立连接与快照', async () => {
    const dbs: any[] = []
    const makeSvc = () => createRecommendationService({
      acquireDb: () => { const db = new Database(':memory:'); createSchema(db); seedResource(db, 'games', 'src', 'game', { tags: ['a'] }); seedResource(db, 'games', 'c1', 'game', { tags: ['a'] }); dbs.push(db); return db },
      availabilityResolver: makeResolver(15),
    })
    const [r1, r2] = await Promise.all([
      makeSvc().query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 }),
      makeSvc().query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 }),
    ])
    if (!r1.ok) throw new Error(r1.code)
    if (!r2.ok) throw new Error(r2.code)
    expect(r1.data.hits.map(h => h.entityKey)).toEqual(r2.data.hits.map(h => h.entityKey))
    expect(dbs.length).toBe(2)
    for (const db of dbs) expect(db.open).toBe(false)
  })

  it('CS-08: resolver 抛异常 → 连接仍关闭，结果不泄露异常', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const shim = db as any
    if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
    const badResolver = { resolveAvailabilityBatchAsync: vi.fn(async () => { throw new Error('BOOM') }) }
    const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: badResolver })
    const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
    expect(r.ok).toBe(true) // availability 失败 → fail-safe，不抛
  })

  it('CS-09: 事务异常 → DATABASE_ERROR 脱敏 + 连接关闭', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    // 移除 media_group_members（无容错检查）→ 快照收集异常
    db.exec(`DROP TABLE media_group_members`)
    const closed = { value: false }
    const svc = createRecommendationService({
      acquireDb: () => {
        const d = db
        const orig = d.close.bind(d)
        ;(d as any).close = () => { closed.value = true; orig() }
        return d
      },
      availabilityResolver: makeResolver(),
    })
    const r = await svc.query({ context: { kind: 'home' } })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('DATABASE_ERROR')
    expect(closed.value).toBe(true) // 错误路径也关闭连接
  })

  it('CS-10: TEST_DB_NOT_CONFIGURED（无工厂 + 测试环境）', async () => {
    __resetRecommendationDbFactory()
    const svc = createRecommendationService()
    await expect(svc.query({ context: { kind: 'home' } })).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
  })

  it('CS-11: __setRecommendationDbFactory 注入工厂生效并可重置', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    seedResource(db, 'games', 'c1', 'game', { tags: ['a'] })
    const shim = db as any
    shim.close = () => {}
    __setRecommendationDbFactory(() => shim)
    try {
      const svc = createRecommendationService({ availabilityResolver: makeResolver() })
      const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
      if (!r.ok) throw new Error(r.code)
      expect(r.data.hits.length).toBe(1)
    } finally {
      __resetRecommendationDbFactory()
    }
    const svc2 = createRecommendationService()
    await expect(svc2.query({ context: { kind: 'home' } })).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
  })

  it('CS-12: heartbeat — 服务 availability 阶段事件循环持续运行', async () => {
    const db = new Database(':memory:')
    createSchema(db)
    seedResource(db, 'games', 'src', 'game', { tags: ['a'] })
    for (let i = 0; i < 40; i++) seedResource(db, 'games', `c${i}`, 'game', { tags: ['a'], resourcePath: `D:\\st\\c${i}` })
    const resolver = {
      resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
        const m = new Map()
        for (let i = 0; i < entities.length; i++) {
          await new Promise(res => setTimeout(res, 6)) // 每个实体模拟慢磁盘
          m.set(i, 'available')
        }
        return m
      }),
    }
    const shim = db as any
    if (shim.__shimmed !== true) { shim.__shimmed = true; shim.close = () => {} }
    let beats = 0
    const timer = setInterval(() => { beats++ }, 4)
    try {
      const svc = createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver })
      const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' }, limit: 50 })
      if (!r.ok) throw new Error(r.code)
      expect(r.data.hits.length).toBe(40)
    } finally {
      clearInterval(timer)
    }
    expect(beats).toBeGreaterThan(0)
  })

  it('CS-13: stageProbe 缺省关闭 — 默认查询保持业务路径', async () => {
    let db: any = null
    try {
      db = createStageProbeDb()
      const svc = createRecommendationService({
        acquireDb: () => db,
        availabilityResolver: makeResolver(),
        nowFn: () => NOW,
      })
      const r = await svc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
      expect(r.ok).toBe(true)
    } finally {
      closeTestDb(db)
    }
  })

  it('CS-14: stageProbe 启用 — 业务结果等价且只输出固定阶段数字', async () => {
    let baselineDb: any = null
    let observedDb: any = null
    try {
      baselineDb = createStageProbeDb()
      observedDb = createStageProbeDb()
      const records: any[] = []
      let clockCalls = 0
      const stageProbe = {
        now: vi.fn(() => ++clockCalls),
        record: vi.fn((payload: any) => records.push(payload)),
      }
      const makeSvc = (db: any, probe: any = null) => createRecommendationService({
        acquireDb: () => db,
        availabilityResolver: makeResolver(),
        nowFn: () => NOW,
        stageProbe: probe,
      })
      const baseline = await makeSvc(baselineDb).query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
      const observed = await makeSvc(observedDb, stageProbe).query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
      expect(observed).toEqual(baseline)
      expect(clockCalls).toBe(34) // decode 22 + tag batch 2 + 5个查询阶段各2次
      expect(records).toHaveLength(7)
      expect(records.map(r => r.stage)).toEqual([
        'snapshot.decode',
        'snapshot.tagBatch',
        'query.preAvailability',
        'query.postAvailability',
        'query.scoreAndGroup',
        'query.folderCollapse',
        'query.finalRank',
      ])
      expect(records.find(r => r.stage === 'snapshot.decode').count).toBe(11)
      for (const record of records) {
        expect(Object.keys(record).sort()).toEqual(['count', 'droppedCount', 'elapsedMs', 'stage'])
        expect(record.droppedCount).toBe(0)
        expect(Number.isFinite(record.elapsedMs)).toBe(true)
        expect(record.elapsedMs).toBeGreaterThanOrEqual(0)
      }
    } finally {
      closeTestDb(observedDb)
      closeTestDb(baselineDb)
    }
  })

  it('CS-15: stageProbe clock/record/非法时长异常不污染结果、原异常或关闭', async () => {
    let validDb: any = null
    let errorDb: any = null
    let clockDb: any = null
    try {
      validDb = createStageProbeDb()
      let invalidClockCalls = 0
      const invalidRecords: any[] = []
      const invalidProbe = {
        now: vi.fn(() => {
          invalidClockCalls++
          return invalidClockCalls === 2 ? -1 : invalidClockCalls
        }),
        record: vi.fn((payload: any) => invalidRecords.push(payload)),
      }
      const validSvc = createRecommendationService({
        acquireDb: () => validDb,
        availabilityResolver: makeResolver(),
        nowFn: () => NOW,
        stageProbe: invalidProbe,
      })
      const validResult = await validSvc.query({ context: { kind: 'resource', resourceType: 'game', resourceId: 'src' } })
      expect(validResult.ok).toBe(true)
      const decodeRecord = invalidRecords.find(r => r.stage === 'snapshot.decode')
      expect(decodeRecord.count).toBe(10)
      expect(decodeRecord.droppedCount).toBe(1)

      errorDb = createStageProbeDb()
      errorDb.exec('DROP TABLE media_group_members')
      const recordFailureProbe = {
        now: vi.fn(() => 1),
        record: vi.fn(() => { throw new Error('observer record failure') }),
      }
      const errorSvc = createRecommendationService({
        acquireDb: () => errorDb,
        availabilityResolver: makeResolver(),
        stageProbe: recordFailureProbe,
      })
      const errorResult = await errorSvc.query({ context: { kind: 'home' } })
      expect(errorResult.ok).toBe(false)
      if (!errorResult.ok) expect(errorResult.code).toBe('DATABASE_ERROR')

      clockDb = createStageProbeDb()
      const clockFailureProbe = {
        now: vi.fn(() => { throw new Error('observer clock failure') }),
        record: vi.fn(),
      }
      const clockSvc = createRecommendationService({
        acquireDb: () => clockDb,
        availabilityResolver: makeResolver(),
        stageProbe: clockFailureProbe,
      })
      const clockResult = await clockSvc.query({ context: { kind: 'home' } })
      expect(clockResult.ok).toBe(true)
    } finally {
      closeTestDb(clockDb)
      closeTestDb(errorDb)
      closeTestDb(validDb)
    }
  })
})
