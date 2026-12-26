'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const Database = require('../../../../green-resources-manager/node_modules/better-sqlite3')
const { MIGRATIONS } = require('../../../../green-resources-manager/electron/database/migrations')
const { getLibraryPolicy } = require('../../../../green-resources-manager/electron/database/library-policy-repository')
const { assertOrdinaryTransferClear } = require('../../../../green-resources-manager/electron/private/library-transfer')

const CANARY = 'PRIVATE_CANARY_7429'
const PAGE_SIZE = 30
const WARMUP = 3
const HEARTBEAT_MS = 5
const PROBE_FAILURES = new Set([
  'PAGE_REQUEST_FAILED', 'PAGE_TOTAL_MISMATCH', 'PAGE_INDEX_MISMATCH', 'PAGE_SIZE_MISMATCH', 'PAGE_ORDER_MISMATCH',
  'CANCELLATION_SCAN_NOT_OBSERVED', 'CANCELLATION_DID_NOT_INTERRUPT_SCAN', 'CANCELLATION_TRANSACTION_STILL_OPEN',
  'CANCELLATION_RESULT_MISMATCH', 'REVOKED_STATUS_MISMATCH',
])
const TAGS = ['Historical', 'Science Fiction', '旅行', 'Reference', 'Illustrated', 'Collection', '現代', 'Archive']
const TYPES = [
  ['audio', 'audio', 'flac'], ['audio', 'audioFolder', ''],
  ['games', 'games', 'exe'], ['manga', 'manga', 'cbz'], ['novel', 'novel', 'epub'],
  ['other', 'other', 'pdf'], ['singleImage', 'singleImage', 'png'], ['software', 'software', 'exe'],
  ['video', 'video', 'mp4'], ['videoFolder', 'videoFolder', ''], ['website', 'website', ''],
]
const TYPE_NAMES = ['audioFolder', 'novel']
const SIMPLE_FILTERS = { resourceTypes: TYPE_NAMES, favorite: false }
const COMPOUND_FILTERS = { keyword: CANARY + ' fixturekeyword', includeTags: ['Historical'], excludeTags: ['Archive'] }

const LONG_TAIL_FILTERS = {
  keyword: COMPOUND_FILTERS.keyword,
  includeTags: ['Late Fixture Include'],
  excludeTags: ['Late Fixture Exclude'],
}

function diverseTags(index) {
  const includeVariant = index % 2 === 0 ? 'Ｌａｔｅ　Ｆｉｘｔｕｒｅ　Ｉｎｃｌｕｄｅ' : 'LATE FIXTURE INCLUDE'
  const slot = index % 997
  const vocabulary = (index % 2 === 0 ? 'Vocabulary ' : 'ＶＯＣＡＢＵＬＡＲＹ　') + index % 521
  const head = 'Head Fixture ' + Math.floor(index / 4) % 32
  const first = slot === 0 || index % 499 === 0 ? 'ｌａｔｅ　ｆｉｘｔｕｒｅ　ｅｘｃｌｕｄｅ'
    : (index % 4 < 2 ? head : vocabulary)
  const second = slot < 2 ? includeVariant : 'Secondary ' + index % 557
  return [first, second]
}

function expectedLongTail(rows) {
  // Work from synthetic row identity and the independently known fixture distribution.
  return rows.filter(row => {
    const index = Number(row.id.slice('synthetic-'.length))
    return row.keywordMatch && index % 997 === 1 && index % 499 !== 0
  })
}

function buildRow(index, diverse = false) {
  const [table, type, extension] = TYPES[index % TYPES.length]
  const id = 'synthetic-' + String(index).padStart(6, '0')
  const favorite = index % 7 === 0
  const invalid = index % 157 === 0
  const restricted = index % 109 === 0
  const keywordMatch = index % 3 !== 1
  const tags = Array.from({ length: 5 + index % 3 }, (_, offset) => TAGS[(offset + index) % TAGS.length])
  if (diverse) tags.push(...diverseTags(index))
  const payload = {
    name: CANARY + ' catalog record ' + index + (keywordMatch ? ' fixturekeyword' : ''),
    resourceType: index % 3 === 0 ? { value: type } : type,
    tags,
    authors: index % 3 === 0 ? { value: ['Author ' + index % 97, 'Contributor'] } : ['Author ' + index % 97],
    series: 'Series ' + index % 47,
    sourceName: 'Synthetic collection',
    filePath: 'C:/synthetic/' + id + (extension ? '.' + extension : ''),
    summary: 'A synthetic catalog description for a local library entry. '.repeat(3),
    isFavorite: { value: favorite ? 1 : 0 },
    readProgress: index % 101,
  }
  if (restricted) payload.policy = { value: { contentRating: { value: 'unknown' } } }
  return { table, id, type, tags, favorite, keywordMatch, visible: !invalid && !restricted, json: invalid ? '{' : JSON.stringify(payload) }
}

function insertRow(db, row) {
  db.prepare('INSERT INTO "' + row.table + '" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
    .run(row.id, row.json, '2026-04-17T08:00:00Z', 'legacy')
}

function compareRows(left, right) {
  if (left.table !== right.table) return left.table < right.table ? -1 : 1
  if (left.id === right.id) return 0
  return left.id < right.id ? -1 : 1
}

function seed(db, rows, diverse = false) {
  const log = console.log
  try {
    console.log = () => {}
    for (const migration of MIGRATIONS) {
      db.transaction(() => {
        migration.up(db)
        db.pragma('user_version = ' + migration.version)
      })()
    }
  } finally {
    console.log = log
  }
  assert.equal(db.pragma('user_version', { simple: true }), 8)
  const { libraryId, reviewState } = getLibraryPolicy(db)
  assert.equal(reviewState, 'completed')
  db.prepare('INSERT OR REPLACE INTO settings (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
    .run('main', JSON.stringify({ disguiseMode: false }), '2026-04-17T08:00:00Z', 'legacy')
  const statements = new Map(TYPES.map(([table]) => [
    table, db.prepare('INSERT INTO "' + table + '" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)'),
  ]))
  const visible = []
  db.transaction(() => {
    for (let index = 0; index < rows; index++) {
      const { json, ...row } = buildRow(index, diverse)
      statements.get(row.table).run(row.id, json, '2026-04-17T08:00:00Z', 'legacy')
      if (row.visible) visible.push(row)
    }
  })()
  return { libraryId, visible: visible.sort(compareRows) }
}

function summarizeRows(rows) {
  const byType = {}
  let favorites = 0
  for (const { type, favorite } of rows) {
    byType[type] = (byType[type] ?? 0) + 1
    if (favorite) favorites++
  }
  return { ok: true, total: rows.length, favorites, byType, byAvailability: { unchecked: rows.length } }
}

function checkPage(result, libraryId, rows, page) {
  assert.equal(result.ok, true, 'PAGE_REQUEST_FAILED')
  assert.equal(result.total, rows.length, 'PAGE_TOTAL_MISMATCH')
  assert.equal(result.page, page, 'PAGE_INDEX_MISMATCH')
  assert.equal(result.pageSize, PAGE_SIZE, 'PAGE_SIZE_MISMATCH')
  const offset = (page - 1) * PAGE_SIZE
  const expected = rows.slice(offset, offset + PAGE_SIZE)
  assert.deepEqual(result.items.map(item => item.ref), expected.map(row => ({
    libraryId, resourceType: row.type, resourceId: row.id,
  })), 'PAGE_ORDER_MISMATCH')
}

// Fixed seed makes page choices reproducible. Draw from the lower half of the
// catalog and avoid immediate repeats when the catalog has more than one choice.
function createDeepPagePicker(total) {
  const lastPage = Math.ceil(total / PAGE_SIZE)
  const firstDeep = Math.max(3, Math.floor(lastPage / 2))
  const choices = Math.max(1, lastPage - firstDeep + 1)
  let state = 7429
  let previous = 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    let page = firstDeep + state % choices
    if (page === previous && choices > 1) page = firstDeep + (page - firstDeep + 1) % choices
    previous = page
    return page
  }
}

const roundMs = value => Number(value.toFixed(2))

async function observe(run) {
  const start = performance.now()
  let lastTick = start
  let maxGap = 0
  let timerTicks = 0
  let yielded = false
  const timer = setInterval(() => {
    const now = performance.now()
    maxGap = Math.max(maxGap, now - lastTick)
    lastTick = now
    timerTicks++
  }, HEARTBEAT_MS)
  const immediate = setImmediate(() => { yielded = true })
  try {
    const result = await run()
    const end = performance.now()
    // Include the trailing interval, including a fully blocked request's only gap.
    return {
      result,
      sample: { ms: end - start, maxHeartbeatGapMs: Math.max(maxGap, end - lastTick), timerTicks, yielded },
    }
  } finally {
    clearInterval(timer)
    clearImmediate(immediate)
  }
}

function summarizeSamples(samples) {
  assert(samples.length)
  const sorted = samples.map(sample => sample.ms).sort((a, b) => a - b)
  const percentile = fraction => roundMs(sorted[Math.ceil(sorted.length * fraction) - 1])
  return {
    samples: samples.length, p50Ms: percentile(0.50), p95Ms: percentile(0.95),
    maxHeartbeatGapMs: roundMs(Math.max(...samples.map(sample => sample.maxHeartbeatGapMs))),
    requestsWithTimerTick: samples.filter(sample => sample.timerTicks > 0).length,
    requestsWithYield: samples.filter(sample => sample.yielded).length,
  }
}

function validateDatabase(db, libraryId) {
  assertOrdinaryTransferClear(db)
  const policy = getLibraryPolicy(db)
  const settingsRow = db.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main')
  const settings = settingsRow ? JSON.parse(settingsRow.jsonData) : {}
  assert.equal(policy.libraryId, libraryId)
  assert(['completed', 'skipped'].includes(policy.reviewState))
  assert(settings && typeof settings === 'object' && !Array.isArray(settings))
  assert(settings.disguiseMode === undefined || settings.disguiseMode === false)
}

function createSession(databasePath, libraryId) {
  const { createCatalogSessionController } = require('../../../../green-resources-manager/electron/services/catalog-session')
  const { createCatalogQueryConnection } = require('../../../../green-resources-manager/electron/services/catalog-query-connection')
  const owner = {}
  let revoked = false
  let observeSlice
  function assertCurrent() {
    if (revoked) throw new Error('CATALOG_SESSION_ENDED')
  }
  const connection = createCatalogQueryConnection({
    Database, databasePath, assertCurrent, validateDatabase: db => validateDatabase(db, libraryId),
  })
  const controller = createCatalogSessionController({
    resolve: candidate => candidate === owner ? {
      scope: 'public', libraryId, assertCurrent: connection.assertQueryDatabaseCurrent,
      withDatabase(fn) {
        connection.assertQueryDatabaseCurrent()
        const db = new Database(databasePath, { fileMustExist: true, timeout: 200 })
        try {
          connection.assertQueryDatabaseCurrent()
          validateDatabase(db, libraryId)
          return fn(db)
        } finally {
          db.close()
        }
      },
      withQueryDatabase(fn) {
        return connection.withQueryDatabase((db, validateSlice) =>
          observeSlice ? observeSlice(db, proxy => fn(proxy, validateSlice)) : fn(db, validateSlice))
      },
      disposeQueryDatabase: connection.disposeQueryDatabase,
      monitor: { chooseDirectory: async () => null },
    } : undefined,
  })
  return {
    request: input => controller.request(owner, input),
    onSlice: callback => { observeSlice = callback },
    dispose() {
      revoked = true
      try {
        controller.dispose()
      } finally {
        connection.disposeQueryDatabase()
      }
    },
  }
}

function requestScope(session, lease) {
  return input => session.request({ ...input, sessionId: lease.sessionId, libraryId: lease.libraryId })
}

async function checkCancellation(session, query) {
  let scheduled
  let disposedAt
  let sawScan = false
  let transactionOpen
  let disposeError
  const observedConnections = new WeakMap()
  session.onSlice((db, fn) => {
    if (!observedConnections.has(db)) {
      observedConnections.set(db, new Proxy(db, {
        get(target, key) {
          if (key === 'prepare') return sql => {
            // Identify the ordered resource-row query, not schema or policy reads.
            if (!sawScan && /\bjsonData\b/i.test(sql) && /\bORDER BY\b/i.test(sql) &&
                TYPES.some(([table]) => sql.includes('"' + table + '"'))) {
              sawScan = true
              scheduled = setImmediate(() => {
                disposedAt = performance.now()
                transactionOpen = db.inTransaction
                try {
                  session.dispose()
                } catch (error) {
                  disposeError = error
                }
              })
            }
            return target.prepare(sql)
          }
          const value = Reflect.get(target, key, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      }))
    }
    return fn(observedConnections.get(db))
  })
  try {
    const result = await query({ action: 'query', filters: COMPOUND_FILTERS })
    assert(sawScan, 'CANCELLATION_SCAN_NOT_OBSERVED')
    assert(Number.isFinite(disposedAt), 'CANCELLATION_DID_NOT_INTERRUPT_SCAN')
    if (disposeError) throw disposeError
    assert.equal(transactionOpen, false, 'CANCELLATION_TRANSACTION_STILL_OPEN')
    const cancelMs = roundMs(performance.now() - disposedAt)
    assert.deepEqual(result, { ok: false, code: 'CATALOG_SESSION_ENDED' }, 'CANCELLATION_RESULT_MISMATCH')
    assert.deepEqual(await query({ action: 'status' }), { ok: false, code: 'CATALOG_SESSION_ENDED' }, 'REVOKED_STATUS_MISMATCH')
    return { interrupted: true, resultDiscarded: true, cancelMs }
  } finally {
    clearImmediate(scheduled)
    session.onSlice(undefined)
  }
}

async function runSize(rows, rounds, emit, diverse = false) {
  const tempRoot = fs.realpathSync(os.tmpdir())
  const directory = fs.mkdtempSync(path.join(tempRoot, 'myhub-catalog-session-'))
  const databasePath = path.join(directory, 'fixture.sqlite')
  let session
  let stage = 'seed'
  try {
    const db = new Database(databasePath)
    let fixture
    try {
      assert.equal(db.pragma('journal_mode = WAL', { simple: true }), 'wal')
      fixture = seed(db, rows, diverse)
    } finally {
      db.close()
    }
    const { libraryId, visible } = fixture
    const simple = visible.filter(row => TYPE_NAMES.includes(row.type) && !row.favorite)
    const compound = visible.filter(row => row.keywordMatch && row.tags.includes('Historical') && !row.tags.includes('Archive'))
    assert(compound.length > PAGE_SIZE)
    const stats = summarizeRows(visible)
    const deepPage = createDeepPagePicker(visible.length)
    stage = 'open-session'
    session = createSession(databasePath, libraryId)
    const lease = await session.request({ action: 'session' })
    assert.equal(lease.ok, true)
    assert.equal(lease.libraryId, libraryId)
    assert.equal(lease.scope, 'public')
    const request = requestScope(session, lease)

    async function pageQuery(page, expected, filters) {
      const query = { action: 'query', page }
      if (filters) query.filters = filters
      const { result, sample } = await observe(() => request(query))
      checkPage(result, libraryId, expected, page)
      return sample
    }

    stage = 'cold'
    const cold = await pageQuery(1, visible)
    emit({ kind: 'cold', rows, heartbeatMs: HEARTBEAT_MS, ...cold, ms: roundMs(cold.ms),
      maxHeartbeatGapMs: roundMs(cold.maxHeartbeatGapMs) })
    const scenarios = {
      opening: () => pageQuery(1, visible),
      next: () => pageQuery(2, visible),
      deep: () => pageQuery(deepPage(), visible),
      typeAndFavorite: () => pageQuery(2, simple, SIMPLE_FILTERS),
      statistics: async () => {
        const { result, sample } = await observe(() => request({ action: 'statistics' }))
        assert.deepEqual(result, stats)
        return sample
      },
    }
    const samples = Object.fromEntries(Object.keys(scenarios).map(name => [name, []]))
    for (let round = -WARMUP; round < rounds; round++) {
      for (const [name, scenario] of Object.entries(scenarios)) {
        stage = (round < 0 ? 'warmup-' : 'timed-') + name
        const sample = await scenario()
        if (round >= 0) samples[name].push(sample)
      }
    }
    emit({ kind: 'warm', rows, warmupRounds: WARMUP, rounds, heartbeatMs: HEARTBEAT_MS,
      scenarios: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarizeSamples(values)])) })

    stage = 'compound'
    const first = await pageQuery(1, compound, COMPOUND_FILTERS)
    const next = await pageQuery(2, compound, COMPOUND_FILTERS)
    emit({ kind: 'compound', rows, heartbeatMs: HEARTBEAT_MS,
      opening: summarizeSamples([first]), next: summarizeSamples([next]) })

    if (diverse) {
      stage = 'diverse-long-tail'
      const longTail = expectedLongTail(visible)
      assert(longTail.length > PAGE_SIZE)
      const first = await pageQuery(1, longTail, LONG_TAIL_FILTERS)
      const next = await pageQuery(2, longTail, LONG_TAIL_FILTERS)
      emit({ kind: 'diverse-long-tail', rows, matches: longTail.length, heartbeatMs: HEARTBEAT_MS,
        opening: summarizeSamples([first]), next: summarizeSamples([next]) })
    }

    stage = 'external-write'
    const writer = new Database(databasePath, { fileMustExist: true })
    let newVisible
    try {
      const newRow = { ...buildRow(1, diverse), id: 'external-write' }
      insertRow(writer, newRow)
      newVisible = [...visible, newRow].sort(compareRows)
    } finally {
      writer.close()
    }
    // Same session and query connection must see both the increment and the new first row.
    assert.equal(newVisible[0].id, 'external-write')
    await pageQuery(1, newVisible)
    emit({ kind: 'external-write', rows, visible: true })

    stage = 'cancel'
    session.dispose()
    session = createSession(databasePath, libraryId)
    const cancelLease = await session.request({ action: 'session' })
    assert.equal(cancelLease.ok, true)
    const cancellation = await checkCancellation(session, requestScope(session, cancelLease))
    emit({ kind: 'cancel', rows, ...cancellation })
    stage = 'cleanup'
    session.dispose()
    session = undefined
    for (const filename of ['fixture.sqlite-wal', 'fixture.sqlite-shm', 'fixture.sqlite']) {
      fs.rmSync(path.join(directory, filename), { force: true })
    }
    fs.rmdirSync(directory)
    emit({ kind: 'complete', rows })
  } catch (error) {
    // Keep the first failing fixture and avoid printing potentially identifying assertion values.
    emit({ kind: 'failure', rows, stage, retainedFixture: path.basename(directory),
      failure: PROBE_FAILURES.has(error.message) ? error.message :
        error instanceof assert.AssertionError ? 'assertion' : 'runtime' })
    throw error
  } finally {
    session?.dispose()
  }
}

function parseArgs(args) {
  assert(args.length <= 2, 'ARGUMENT_COUNT')
  const rounds = Number(args[0] ?? 30)
  const sizes = args[1] === undefined ? [10_000, 100_000] : [Number(args[1])]
  assert(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= 1000, 'ROUND_COUNT')
  assert(sizes.every(size => [1_000, 10_000, 100_000].includes(size)), 'ROW_COUNT')
  return { rounds, sizes }
}

if (require.main === module) {
  const emit = record => process.stdout.write(JSON.stringify(record) + '\n')
  ;(async () => {
    const { rounds, sizes } = parseArgs(process.argv.slice(2))
    emit({ kind: 'runtime', node: process.version, platform: process.platform, arch: process.arch })
    const diverse = process.env.MYHUB_CATALOG_DIVERSE === '1'
    for (const size of sizes) await runSize(size, rounds, emit, diverse && size === 100_000)
  })().catch(() => {
    process.exitCode = 1
  })
}

module.exports = { LONG_TAIL_FILTERS, expectedLongTail, buildRow, checkPage, compareRows, createDeepPagePicker, observe, parseArgs, runSize, seed, summarizeRows, summarizeSamples }
