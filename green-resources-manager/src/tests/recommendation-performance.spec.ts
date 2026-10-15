/**
 * recommendation-performance 测试（Phase 18 Round 3，设计报告 v6 §17）
 *
 * 覆盖（13 项，保留原用例编号）：
 *   PERF-01/02/03  1 万 / 5 万 / 10 万实体真实推荐核心流程（真实 recommendation-service）
 *   PERF-04  SQL .all()/.get() 实际执行次数总计 ≤ 20（§6.2 预算）
 *   PERF-05  SQL 执行次数不随 1 万 / 10 万规模线性增长
 *   PERF-06  Tag 批量读取一次 SQL，零逐资源 N+1
 *   PERF-07  每次推荐查询 listVolumes 恰好 1 次
 *   PERF-08  Availability 最大并发 ≤ 32
 *   PERF-09  无 AVAILABILITY_CAP——全量候选参与解析（fs.access 调用数 = 候选数）
 *   PERF-10  heartbeat——异步 availability 期间事件循环持续触发（真实计时器）
 *   PERF-11  单个 fs.access 异常隔离为 unknown，不中断整批
 *   分层延迟预算由 PERF-01/02/03 唯一覆盖，不再重复构建同规模数据库。
 *   PERF-13  10 万资源 + 50 万 Tag 行 heapUsed 差值 ≤ 200MB
 *   PERF-14  查询后连接/计时器/临时资源全部释放
 *
 * 真实性：推荐打分/过滤/折叠/排序/多样性走真实 recommendation-service.js；
 * Tag 走真实 resolveTagEntriesBatch；仅 mock 外部文件访问与卷枚举。
 * SQL 预算统计 .all()/.get() 执行次数（不统计 prepare()）。
 * 大量数据在单个事务中批量构造。
 */
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)

const { createRecommendationService } = require('../../electron/services/recommendation-service')
const { createAsyncAvailabilityResolver } = require('../../electron/services/availability-resolver')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')
const NOW_ISO = new Date(NOW).toISOString()

// =====================================================================
// 数据构造（事务内批量）
// =====================================================================
function createSchema(db: Database.Database) {
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
}

/**
 * 批量构造 resourceCount 个 games 资源 + resourceCount × tagsPerResource 条 tag 索引。
 * 全部在一个事务内完成（避免测试准备本身成为主要耗时）。
 */
function buildLargeDb(db: Database.Database, resourceCount: number, tagsPerResource = 5) {
  createSchema(db)
  const insertRes = db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`)
  const insertTag = db.prepare(
    `INSERT INTO resource_tags (entityKind,resourceType,resourceId,tagDisplay,tagCanonical) VALUES ('resource','games',?,?,?)`
  )
  db.transaction(() => {
    for (let i = 0; i < resourceCount; i++) {
      const id = `g${i}`
      const tags = Array.from({ length: tagsPerResource }, (_, j) => `tag${i % 50}-${j}`)
      insertRes.run(id, JSON.stringify({
        resourceType: 'game', name: `游戏${i}`, tags,
        isFavorite: i % 10 === 0, addedDate: '2026-01-01',
        resourcePath: `D:\\games\\${id}.exe`,
        storageBinding: { version: 1, stableId: `guid-${i % 200}`, identitySource: 'volume-guid', identityReliable: true, relativePath: `games\\${id}.exe` },
      }), NOW_ISO, 1)
      for (let j = 0; j < tagsPerResource; j++) {
        insertTag.run(id, `Tag${i % 50}-${j}`, `tag${i % 50}-${j}`)
      }
    }
  })()
}

/** 统计 .all()/.get() 实际执行次数（不统计 prepare 本身），并记录 Tag 全表查询次数。 */
function instrument(db: Database.Database, opts: { measureSyncSql?: boolean } = {}) {
  const measureSyncSql = opts.measureSyncSql === true
  const stats: {
    all: number
    get: number
    tagFullScans: number
    sqlElapsedMs?: number
    sqlCalls?: number
    sqlBuckets?: Record<string, { calls: number; elapsedMs: number }>
  } = {
    all: 0,
    get: 0,
    tagFullScans: 0,
  }
  if (measureSyncSql) {
    stats.sqlElapsedMs = 0
    stats.sqlCalls = 0
    stats.sqlBuckets = {
      'resource.games': { calls: 0, elapsedMs: 0 },
      'resource.manga': { calls: 0, elapsedMs: 0 },
      'resource.audio': { calls: 0, elapsedMs: 0 },
      'resource.novel': { calls: 0, elapsedMs: 0 },
      'resource.video': { calls: 0, elapsedMs: 0 },
      'resource.software': { calls: 0, elapsedMs: 0 },
      'resource.website': { calls: 0, elapsedMs: 0 },
      'resource.singleImage': { calls: 0, elapsedMs: 0 },
      'resource.other': { calls: 0, elapsedMs: 0 },
      'resource.videoFolder': { calls: 0, elapsedMs: 0 },
      tags: { calls: 0, elapsedMs: 0 },
      folders: { calls: 0, elapsedMs: 0 },
      groups: { calls: 0, elapsedMs: 0 },
      members: { calls: 0, elapsedMs: 0 },
      activity: { calls: 0, elapsedMs: 0 },
      'table-existence': { calls: 0, elapsedMs: 0 },
      other: { calls: 0, elapsedMs: 0 },
    }
  }
  const measureSyncCall = <T>(bucket: string, call: () => T): T => {
    if (!measureSyncSql) return call()
    const started = performance.now()
    try {
      return call()
    } finally {
      const elapsedMs = performance.now() - started
      stats.sqlElapsedMs = (stats.sqlElapsedMs ?? 0) + elapsedMs
      stats.sqlCalls = (stats.sqlCalls ?? 0) + 1
      const bucketStats = stats.sqlBuckets?.[bucket]
      if (bucketStats) {
        bucketStats.calls++
        bucketStats.elapsedMs += elapsedMs
      }
    }
  }
  const origPrepare = db.prepare.bind(db)
  ;(db as any).prepare = (sql: string) => {
    const sqlStr = String(sql)
    let sqlBucket: string | undefined
    if (measureSyncSql) {
      const fromMatch = /\bFROM\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|'([^']+)'|([A-Za-z_][A-Za-z0-9_$]*))/i.exec(sqlStr)
      const fromTable = (fromMatch?.[1] ?? fromMatch?.[2] ?? fromMatch?.[3] ?? fromMatch?.[4] ?? fromMatch?.[5] ?? '').toLowerCase()
      switch (fromTable) {
        case 'sqlite_master': sqlBucket = 'table-existence'; break
        case 'resource_tags': sqlBucket = 'tags'; break
        case 'resource_folders': sqlBucket = 'folders'; break
        case 'media_groups': sqlBucket = 'groups'; break
        case 'media_group_members': sqlBucket = 'members'; break
        case 'resource_activity': sqlBucket = 'activity'; break
        case 'games': sqlBucket = 'resource.games'; break
        case 'manga': sqlBucket = 'resource.manga'; break
        case 'audio': sqlBucket = 'resource.audio'; break
        case 'novel': sqlBucket = 'resource.novel'; break
        case 'video': sqlBucket = 'resource.video'; break
        case 'software': sqlBucket = 'resource.software'; break
        case 'website': sqlBucket = 'resource.website'; break
        case 'singleimage': sqlBucket = 'resource.singleImage'; break
        case 'other': sqlBucket = 'resource.other'; break
        case 'videofolder': sqlBucket = 'resource.videoFolder'; break
        default: sqlBucket = 'other'
      }
      if (fromTable === 'resource_tags' && !/\bWHERE\b/i.test(sqlStr)) stats.tagFullScans++
    } else if (sqlStr.includes('FROM resource_tags') && !sqlStr.includes('WHERE')) {
      stats.tagFullScans++
    }
    const stmt = origPrepare(sql)
    return new Proxy(stmt as any, {
      get(target: any, prop: string | symbol, recv: any) {
        // Keep fluent raw() on the proxy so .all() still counts/times the SQL.
        if (prop === 'raw') return (...args: any[]) => { target.raw(...args); return recv }
        if (prop === 'all') {
          if (!measureSyncSql) return (...args: any[]) => { stats.all++; return target.all(...args) }
          return (...args: any[]) => { stats.all++; return measureSyncCall(sqlBucket ?? 'other', () => target.all(...args)) }
        }
        if (prop === 'get') {
          if (!measureSyncSql) return (...args: any[]) => { stats.get++; return target.get(...args) }
          return (...args: any[]) => { stats.get++; return measureSyncCall(sqlBucket ?? 'other', () => target.get(...args)) }
        }
        return Reflect.get(target, prop, recv)
      },
    })
  }
  return stats
}

describe('推荐 SQL 诊断 instrument', () => {
  it.each([false, true])('raw statement chaining preserves SQL accounting (diagnostics=%s)', (measureSyncSql) => {
    const db = new Database(':memory:')
    try {
      db.exec('CREATE TABLE resource_tags (id INTEGER PRIMARY KEY); INSERT INTO resource_tags VALUES (7)')
      const stats = instrument(db, { measureSyncSql })
      const statement = db.prepare('SELECT id FROM resource_tags')
      expect(statement.raw()).toBe(statement)
      expect(statement.all()).toEqual([[7]])
      expect(statement.raw(false)).toBe(statement)
      expect(statement.get()).toEqual({ id: 7 })
      expect(statement.raw().all()).toEqual([[7]])
      expect(stats.all).toBe(2)
      expect(stats.get).toBe(1)
      expect(stats.tagFullScans).toBe(1)
      if (measureSyncSql) {
        expect(stats.sqlCalls).toBe(3)
        expect(stats.sqlBuckets?.tags.calls).toBe(3)
        expect(stats.sqlBuckets?.tags.elapsedMs).toBe(stats.sqlElapsedMs)
      } else {
        expect(stats.sqlCalls).toBeUndefined()
        expect(stats.sqlBuckets).toBeUndefined()
      }
    } finally { db.close() }
  })

  it('enabled: fixed buckets conserve calls and elapsed time and preserve statement outcomes', () => {
    const db = new Database(':memory:')
    const resourceTables = ['games', 'manga', 'audio', 'novel', 'video', 'software', 'website', 'singleImage', 'other', 'videoFolder'] as const
    const supportingTables = ['resource_tags', 'resource_folders', 'media_groups', 'media_group_members', 'resource_activity'] as const
    let stats: ReturnType<typeof instrument> | undefined
    let restoreClock: (() => void) | undefined
    let clockCalls = 0
    let gameRows: unknown
    let mangaRow: unknown
    let tableRow: unknown
    let otherRows: unknown
    let thrown: unknown
    try {
      for (const table of [...resourceTables, ...supportingTables]) db.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY)`)
      db.prepare('INSERT INTO "games" (id) VALUES (?)').run(101)
      db.prepare('INSERT INTO "manga" (id) VALUES (?)').run(102)
      stats = instrument(db, { measureSyncSql: true })
      let clockValue = 0
      const clockSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
        clockValue += 0.25
        return clockValue
      })
      restoreClock = () => clockSpy.mockRestore()
      for (const table of resourceTables) {
        const statement = db.prepare(`SELECT id FROM "${table}"`)
        if (table === 'manga') mangaRow = statement.get()
        else {
          const rows = statement.all()
          if (table === 'games') gameRows = rows
        }
      }
      for (const table of supportingTables) db.prepare(`SELECT id FROM "${table}"`).all()
      tableRow = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get('resource_tags')
      otherRows = db.prepare('SELECT 1 AS value').all()
      try {
        db.prepare("SELECT json_extract('invalid-json', '$') AS value").get()
      } catch (error) {
        thrown = error
      }
      clockCalls = clockSpy.mock.calls.length
    } finally {
      restoreClock?.()
      if (db.open) db.close()
    }

    const measuredStats = stats!
    expect(gameRows).toEqual([{ id: 101 }])
    expect(mangaRow).toEqual({ id: 102 })
    expect(tableRow).toEqual({ name: 'resource_tags' })
    expect(otherRows).toEqual([{ value: 1 }])
    expect(thrown).toBeInstanceOf(Error)
    expect(measuredStats.all + measuredStats.get).toBe(18)
    expect(measuredStats.tagFullScans).toBe(1)
    expect(measuredStats.sqlCalls).toBe(18)
    expect(clockCalls).toBe((measuredStats.sqlCalls ?? 0) * 2)
    expect(Number.isFinite(measuredStats.sqlElapsedMs)).toBe(true)
    expect(measuredStats.sqlElapsedMs).toBeCloseTo((measuredStats.sqlCalls ?? 0) * 0.25, 8)

    const expectedBuckets = [...resourceTables.map(table => `resource.${table}`), 'tags', 'folders', 'groups', 'members', 'activity', 'table-existence', 'other']
    const buckets = measuredStats.sqlBuckets ?? {}
    expect(Object.keys(buckets).sort()).toEqual(expectedBuckets.sort())
    const bucketValues = Object.values(buckets)
    const bucketCalls = bucketValues.reduce((total, bucket) => total + bucket.calls, 0)
    const bucketElapsedMs = bucketValues.reduce((total, bucket) => total + bucket.elapsedMs, 0)
    expect(bucketCalls).toBe(measuredStats.sqlCalls)
    expect(bucketElapsedMs).toBeCloseTo(measuredStats.sqlElapsedMs ?? 0, 8)
    for (const bucket of expectedBuckets) expect(buckets[bucket].calls).toBe(bucket === 'other' ? 2 : 1)
    expect(bucketValues.every(bucket => Number.isFinite(bucket.elapsedMs) && bucket.elapsedMs >= 0)).toBe(true)
  })

  it('disabled: keeps SQL counts with no diagnostic clock or buckets', () => {
    const db = new Database(':memory:')
    let stats: ReturnType<typeof instrument> | undefined
    let restoreClock: (() => void) | undefined
    let clockCalls = 0
    let tagRows: unknown
    let tableRow: unknown
    try {
      db.exec('CREATE TABLE resource_tags (id INTEGER PRIMARY KEY); INSERT INTO resource_tags (id) VALUES (1)')
      stats = instrument(db)
      const clockSpy = vi.spyOn(performance, 'now')
      restoreClock = () => clockSpy.mockRestore()
      tagRows = db.prepare('SELECT id FROM resource_tags').all()
      tableRow = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get('resource_tags')
      clockCalls = clockSpy.mock.calls.length
    } finally {
      restoreClock?.()
      if (db.open) db.close()
    }

    const defaultStats = stats!
    expect(tagRows).toEqual([{ id: 1 }])
    expect(tableRow).toEqual({ name: 'resource_tags' })
    expect(clockCalls).toBe(0)
    expect(defaultStats).toEqual({ all: 1, get: 1, tagFullScans: 1 })
    expect(defaultStats.sqlBuckets).toBeUndefined()
  })
})

/**
 * 约 1ms 异步让出（不依赖 Windows 15.6ms timer 分辨率）：
 * 并发请求共用一个 setImmediate 调度，但各自等待 performance.now() 经过至少约 1ms。
 * 不用同步忙等（不阻塞事件循环），每实体实际延迟 ≈ 1ms，与设计报告
 * §17.3「每项 mock 1ms」假设一致。
 */
const delayApprox1ms = (() => {
  let pending: Array<{ deadline: number; resolve: () => void }> = []
  let scheduled = false
  const tick = () => {
    const now = performance.now()
    const waiting: typeof pending = []
    for (const request of pending) {
      if (now >= request.deadline) request.resolve()
      else waiting.push(request)
    }
    pending = waiting
    if (pending.length > 0) setImmediate(tick)
    else scheduled = false
  }
  return (): Promise<void> => new Promise(resolve => {
    pending.push({ deadline: performance.now() + 0.9, resolve })
    if (!scheduled) {
      scheduled = true
      setImmediate(tick)
    }
  })
})()

/**
 * mock 外部文件访问 + 卷枚举（真实 async availability resolver 逻辑）。
 *
 * 异步延迟模拟：默认约 1ms（delayApprox1ms，不受 Windows timer 分辨率影响）。
 * useTimer=true 时用 setTimeout(1) 制造长异步窗口（heartbeat 测试专用）。
 * accessError 可注入指定错误（异常隔离矩阵测试用）。
 */
function makeRealResolver(opts: {
  useTimer?: boolean
  exists?: (p: string) => boolean | Promise<boolean>
  accessError?: (p: string) => Error | null
  onAccess?: (p: string, concurrent: number) => void
  volumes?: any[]
} = {}) {
  let concurrent = 0
  let peak = 0
  // 实体 binding.stableId = guid-0..guid-199：必须全部匹配，否则被误判 drive-offline 而不走 fs.access
  const defaultVolumes = Array.from({ length: 200 }, (_, i) => ({
    stableId: `guid-${i}`, driveLetter: 'D:', driveLetters: ['D:'],
    identitySource: 'volume-guid', identityReliable: true, isReady: true,
    busType: 'SATA', mediaType: 'SSD',
  }))
  const lv = vi.fn(async () => ({ success: true, data: opts.volumes ?? defaultVolumes }))
  const resolver = createAsyncAvailabilityResolver({
    listVolumes: lv,
    pathApi: path.win32,
    fsPromisesApi: {
      access: async (p: string) => {
        concurrent++
        peak = Math.max(peak, concurrent)
        try {
          if (opts.onAccess) opts.onAccess(p, concurrent)
          const injected = opts.accessError ? opts.accessError(p) : null
          if (injected) throw injected
          const exists = opts.exists ? await opts.exists(p) : true
          if (opts.useTimer) await new Promise(r => setTimeout(r, 1))
          else await delayApprox1ms()
          if (!exists) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        } finally {
          concurrent--
        }
      },
    },
  })
  return { resolver, lv, getPeak: () => peak }
}

/** 服务级查询（真实核心；availabilityResolver 必须提供 available，否则步骤 8 全排除） */
async function runQuery(db: Database.Database, resolver: any, input: any = { context: { kind: 'home' }, limit: 50 }, stageProbe: any = null) {
  const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: resolver, nowFn: () => NOW, stageProbe })
  const started = performance.now()
  const r = await svc.query(input)
  const elapsed = performance.now() - started
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return { data: r.data, elapsed }
}

type PerfDiagnosticState = {
  availabilityElapsedMs: number
  availabilityCalls: number
  stageClockCalls: number
  stageRecordCalls: number
  stageRecords: Array<{ stage: string; elapsedMs: number; count: number; droppedCount: number }>
}

/** stageProbe 只提供固定的数字观测；不把 SQL、行、路径或 binding 传出服务。 */
function makePerfStageProbe(state: PerfDiagnosticState) {
  return {
    now: () => {
      state.stageClockCalls++
      return performance.now()
    },
    record: (payload: any) => {
      state.stageRecordCalls++
      if (!payload || typeof payload.stage !== 'string' || !Number.isFinite(payload.elapsedMs) || payload.elapsedMs < 0 || !Number.isInteger(payload.count) || payload.count < 0 || !Number.isInteger(payload.droppedCount) || payload.droppedCount < 0) {
        throw new Error('invalid stage payload')
      }
      const keys = Object.keys(payload).sort()
      if (keys.join(',') !== 'count,droppedCount,elapsedMs,stage') throw new Error('stage payload contains non-diagnostic data')
      state.stageRecords.push({ stage: payload.stage, elapsedMs: payload.elapsedMs, count: payload.count, droppedCount: payload.droppedCount })
    },
  }
}

/** 包装本测试自有 resolver；不改写 resolver，也不触碰真实文件系统。 */
function withPerfDiagnosticAvailability(resolver: any, state: PerfDiagnosticState) {
  const original = resolver.resolveAvailabilityBatchAsync
  if (typeof original !== 'function') throw new Error('diagnostic resolver seam unavailable')
  return {
    ...resolver,
    resolveAvailabilityBatchAsync: async (...args: any[]) => {
      const started = performance.now()
      state.availabilityCalls++
      try {
        return await original.apply(resolver, args)
      } finally {
        state.availabilityElapsedMs += performance.now() - started
      }
    },
  }
}

// =====================================================================
describe('推荐引擎性能（Phase 18 Round 3）', () => {
  it('PERF-01: 1 万实体真实核心流程（< 1000ms）', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 10000)
    const { resolver } = makeRealResolver()
    const { data, elapsed } = await runQuery(db, resolver)
    expect(data.hits.length).toBeGreaterThan(0)
    expect(data.total).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(1000) // §17.3 预算
    expect(db.open).toBe(false) // 连接已关闭
    console.log(`[PERF-01] 1万实体 query=${elapsed.toFixed(1)}ms hits=${data.hits.length}`)
  }, 20000)

  // 2026-10-15：按用户允许适当放宽性能要求，大库耗时预算调整为 4s/8s（原 3s/6s）。
  // 仅调整验收上限，不代表运行提速；数据规模、SQL 次数、内存与结果正确性约束保持不变。
  it('PERF-02: 5 万实体真实核心流程（< 4000ms）', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 50000)
    const { resolver } = makeRealResolver()
    const { data, elapsed } = await runQuery(db, resolver)
    expect(data.hits.length).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(4000) // 用户允许的适度放宽预算
    expect(db.open).toBe(false)
    console.log(`[PERF-02] 5万实体 query=${elapsed.toFixed(1)}ms hits=${data.hits.length}`)
  }, 30000)

  it('PERF-03: 10 万实体真实核心流程（< 8000ms）', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 100000)
    const { resolver } = makeRealResolver()
    const diagnosticEnabled = process.env.GRM_PERF_DIAGNOSTIC === '1'
    if (!diagnosticEnabled) {
      const { data, elapsed } = await runQuery(db, resolver)
      expect(data.hits.length).toBeGreaterThan(0)
      expect(elapsed).toBeLessThan(8000) // 用户允许的适度放宽预算
      expect(db.open).toBe(false)
      console.log(`[PERF-03] 10万实体 query=${elapsed.toFixed(1)}ms hits=${data.hits.length}`)
    } else {
      const diagnosticState: PerfDiagnosticState = { availabilityElapsedMs: 0, availabilityCalls: 0, stageClockCalls: 0, stageRecordCalls: 0, stageRecords: [] }
      const sqlStats = instrument(db, { measureSyncSql: true })
      const observedResolver = withPerfDiagnosticAvailability(resolver, diagnosticState)
      const stageProbe = makePerfStageProbe(diagnosticState)
      const queryStarted = performance.now()
      let queryResult: { data: any; elapsed: number } | undefined
      let primaryError: unknown = null
      try {
        try {
          queryResult = await runQuery(db, observedResolver, undefined, stageProbe)
        } finally {
          const totalQueryMs = queryResult ? queryResult.elapsed : performance.now() - queryStarted
          console.error(
            `[PERF-DIAGNOSTIC] totalQueryMs=${totalQueryMs.toFixed(1)} availabilityMs=${diagnosticState.availabilityElapsedMs.toFixed(1)} availabilityCalls=${diagnosticState.availabilityCalls} sqlMs=${(sqlStats.sqlElapsedMs ?? 0).toFixed(1)} sqlCalls=${sqlStats.sqlCalls ?? 0}`,
          )
          const sqlBucketSummary = Object.entries(sqlStats.sqlBuckets ?? {})
            .map(([bucket, stats]) => `${bucket}=${stats.elapsedMs.toFixed(1)}ms/calls=${stats.calls}`)
            .join(' ')
          console.error(`[PERF-SQL-BUCKETS] totalMs=${(sqlStats.sqlElapsedMs ?? 0).toFixed(1)} totalCalls=${sqlStats.sqlCalls ?? 0} ${sqlBucketSummary}`)
          const stageSummary = diagnosticState.stageRecords
            .map(record => `${record.stage}=${record.elapsedMs.toFixed(1)}ms/count=${record.count}/dropped=${record.droppedCount}`)
            .join(' ')
          console.error(`[PERF-STAGES] clockCalls=${diagnosticState.stageClockCalls} recordCalls=${diagnosticState.stageRecordCalls} ${stageSummary}`)
        }
        if (!queryResult) throw new Error('PERF-03 query did not return')
        const { data, elapsed } = queryResult
        expect(data.hits.length).toBeGreaterThan(0)
        expect(elapsed).toBeLessThan(8000) // 用户允许的适度放宽预算
        expect(db.open).toBe(false)
        console.log(`[PERF-03] 10万实体 query=${elapsed.toFixed(1)}ms hits=${data.hits.length}`)
      } catch (error) {
        primaryError = error
        throw error
      } finally {
        try {
          if (db.open) db.close()
        } catch (cleanupError) {
          if (!primaryError) throw cleanupError
        }
      }
    }
  }, 60000)

  it('PERF-04: SQL .all()/.get() 执行次数总计 ≤ 20（§6.2 预算）', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 10000)
    const stats = instrument(db)
    const { resolver } = makeRealResolver()
    await runQuery(db, resolver)
    expect(stats.all + stats.get).toBeLessThanOrEqual(20)
    console.log(`[PERF-04] SQL all=${stats.all} get=${stats.get} total=${stats.all + stats.get}`)
  }, 30000)

  it('PERF-05: SQL 执行次数不随 1 万 / 10 万规模线性增长', async () => {
    const small = new Database(':memory:')
    buildLargeDb(small, 10000)
    const smallStats = instrument(small)
    await runQuery(small, makeRealResolver().resolver)
    const smallTotal = smallStats.all + smallStats.get

    const large = new Database(':memory:')
    buildLargeDb(large, 100000)
    const largeStats = instrument(large)
    await runQuery(large, makeRealResolver().resolver)
    const largeTotal = largeStats.all + largeStats.get

    // 规模 ×10，SQL 次数必须恒定（不随实体数线性增长）
    expect(largeTotal).toBe(smallTotal)
    expect(largeTotal).toBeLessThanOrEqual(20)
    console.log(`[PERF-05] 1万 total=${smallTotal} / 10万 total=${largeTotal}（恒定）`)
  }, 120000)

  it('PERF-06: Tag 批量读取一次 SQL，零逐资源 N+1', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 10000)
    const stats = instrument(db)
    await runQuery(db, makeRealResolver().resolver)
    // 全表批量读取恰好 1 次；没有任何逐资源 WHERE entityKind/.../resourceId=? 的 tag 查询
    expect(stats.tagFullScans).toBe(1)
    console.log(`[PERF-06] resource_tags 全表查询=${stats.tagFullScans} 次（1万资源，零 N+1）`)
  }, 30000)

  it('PERF-07: 每次推荐查询 listVolumes 恰好调用 1 次', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 5000)
    const { resolver, lv } = makeRealResolver()
    await runQuery(db, resolver)
    expect(lv).toHaveBeenCalledTimes(1)
  }, 30000)

  it('PERF-08: Availability 最大同时执行数 ≤ 32（默认并发）', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 3000)
    const { resolver, getPeak } = makeRealResolver()
    await runQuery(db, resolver)
    expect(getPeak()).toBeLessThanOrEqual(32)
    expect(getPeak()).toBeGreaterThan(1) // 确实并行
    console.log(`[PERF-08] 最大并发=${getPeak()}（≤32）`)
  }, 30000)

  it('PERF-09: 无 AVAILABILITY_CAP——全量候选参与解析', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 5000)
    let accessCalls = 0
    const { resolver } = makeRealResolver({
      onAccess: () => { accessCalls++ },
    })
    const { data } = await runQuery(db, resolver)
    // 5000 个候选全部参与 fs.access（无 CAP 截断）；available 候选不被丢弃
    expect(accessCalls).toBe(5000)
    expect(data.hits.length).toBeGreaterThan(0)
    console.log(`[PERF-09] fs.access 调用=${accessCalls}（候选 5000，全量参与）`)
  }, 30000)

  it('PERF-10: heartbeat——异步 availability 期间事件循环持续触发', async () => {
    const db = new Database(':memory:')
    buildLargeDb(db, 2000)
    // useTimer=true：setTimeout 制造长异步窗口，heartbeat 有充分触发机会
    const { resolver } = makeRealResolver({ useTimer: true })
    let beats = 0
    const timer = setInterval(() => { beats++ }, 5)
    try {
      await runQuery(db, resolver)
    } finally {
      clearInterval(timer)
    }
    expect(beats).toBeGreaterThan(0)
    console.log(`[PERF-10] heartbeat=${beats} 次（availability 期间事件循环可运行）`)
  }, 30000)

  it('PERF-11: 异常隔离矩阵——ENOENT→missing / EACCES→unknown / EPERM→unknown / 普通异常→unknown，整批不中断', async () => {
    const mkBinding = (rel: string) => ({ version: 1, stableId: 'guid-0', identitySource: 'volume-guid', identityReliable: true, relativePath: rel })
    const entities = [
      { resourcePath: 'D:\\ok0.exe', storageBinding: mkBinding('ok0.exe') },        // idx 0: available
      { resourcePath: 'D:\\enoent.exe', storageBinding: mkBinding('enoent.exe') },  // idx 1: ENOENT → missing
      { resourcePath: 'D:\\eacces.exe', storageBinding: mkBinding('eacces.exe') },  // idx 2: EACCES → unknown
      { resourcePath: 'D:\\eperm.exe', storageBinding: mkBinding('eperm.exe') },    // idx 3: EPERM → unknown
      { resourcePath: 'D:\\generic.exe', storageBinding: mkBinding('generic.exe') },// idx 4: 普通异常 → unknown
      { resourcePath: 'D:\\ok5.exe', storageBinding: mkBinding('ok5.exe') },        // idx 5: available
    ]
    const { resolver, lv } = makeRealResolver({
      accessError: (p) => {
        if (String(p).includes('enoent')) return Object.assign(new Error('no'), { code: 'ENOENT' })
        if (String(p).includes('eacces')) return Object.assign(new Error('denied'), { code: 'EACCES' })
        if (String(p).includes('eperm')) return Object.assign(new Error('perm'), { code: 'EPERM' })
        if (String(p).includes('generic')) return new Error('boom')
        return null
      },
    })
    const map = await resolver.resolveAvailabilityBatchAsync(entities)
    // 直接断言返回 Map 中对应实体的准确状态（不经最终过滤间接判断）
    expect(map.get(0)).toBe('available')
    expect(map.get(1)).toBe('missing')   // ENOENT
    expect(map.get(2)).toBe('unknown')   // EACCES → 单项隔离
    expect(map.get(3)).toBe('unknown')   // EPERM → 单项隔离
    expect(map.get(4)).toBe('unknown')   // 普通未知异常 → 单项隔离
    expect(map.get(5)).toBe('available') // 整批未被单项失败中断
    // listVolumes 仍只调用一次
    expect(lv).toHaveBeenCalledTimes(1)
  }, 30000)

  it('PERF-13: 10 万资源 + 50 万 Tag 行 heapUsed 差值 ≤ 200MB（--expose-gc 子进程自动验证）', async () => {
    // 子进程带 --expose-gc 走真实 recommendation-service + 真实 10 万资源 + 50 万 Tag 行：
    // 构造后 GC 基线 → 查询峰值时刻 GC → 输出机器可解析 JSON。
    // 子进程异常 / 无 GC / 输出无效 → 测试失败，禁止降级。
    const probePath = require.resolve('./helpers/recommendation-memory-probe.cjs')
    const spawned = spawnSync(process.execPath, ['--expose-gc', probePath], {
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 16 * 1024 * 1024,
    })
    expect(spawned.status).toBe(0) // 子进程必须成功退出
    const out = JSON.parse(spawned.stdout)
    expect(out.ok).toBe(true)
    // 数据规模必须真实：100000 资源、500000 Tag 行
    expect(out.resourceCount).toBe(100000)
    expect(out.tagRowCount).toBe(500000)
    expect(out.hits).toBeGreaterThan(0)
    // diff 必须非负且合理（负值 = 测量无效）
    expect(out.diffMB).toBeGreaterThanOrEqual(0)
    // §17.4 严格预算 ≤ 200MB
    expect(out.diffMB).toBeLessThanOrEqual(200)
    console.log(`[PERF-13] 子进程探针 base=${out.baseHeapMB}MB peak=${out.peakHeapMB}MB diff=${out.diffMB}MB（≤200MB）`)
  }, 200000)

  it('PERF-14: 查询后连接/计时器/临时资源全部释放', async () => {
    // 临时文件数据库：连接真实关闭、临时目录清理成功
    const tmpDir: TempDir = createTempDir()
    let db: Database.Database | null = null
    try {
      const dbPath = path.join(tmpDir.path, 'perf.db')
      db = new Database(dbPath)
      buildLargeDb(db, 5000)
      db.close()
      db = null
      const { resolver } = makeRealResolver()
      const conn = new Database(dbPath)
      const { data } = await runQuery(conn, resolver)
      expect(data.hits.length).toBeGreaterThan(0)
      expect(conn.open).toBe(false) // 服务 finally 已关闭
    } finally {
      if (db && db.open) db.close()
      tmpDir.cleanup() // 必须成功，不抛
    }
    expect(() => tmpDir.cleanup()).not.toThrow()
  }, 60000)
})
