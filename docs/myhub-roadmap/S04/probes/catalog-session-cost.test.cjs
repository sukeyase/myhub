'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { setImmediate: nextTurn } = require('node:timers/promises')
const Database = require('../../../../green-resources-manager/node_modules/better-sqlite3')
const { createCatalogTools } = require('../../../../green-resources-manager/electron/database/catalog-tools')
const {
  LONG_TAIL_FILTERS, expectedLongTail, buildRow, checkPage, compareRows, createDeepPagePicker, observe, parseArgs, seed, summarizeRows, summarizeSamples,
} = require('./catalog-session-cost.cjs')

test('default acceptance sizes and explicit small smoke size are bounded', () => {
  assert.deepEqual(parseArgs([]), { rounds: 30, sizes: [10_000, 100_000] })
  assert.deepEqual(parseArgs(['1', '1000']), { rounds: 1, sizes: [1000] })
  assert.throws(() => parseArgs(['0', '1000']))
  assert.throws(() => parseArgs(['1', 'external.db']))
})

test('shape covers ten tables, wrapped fields, visibility exclusions and split audio type', () => {
  const rows = Array.from({ length: 190 }, (_, index) => buildRow(index))
  assert.equal(new Set(rows.map(row => row.table)).size, 10)
  assert.equal(rows[1].type, 'audioFolder')
  assert.deepEqual(JSON.parse(rows[3].json).resourceType, { value: 'manga' })
  assert.equal(rows[109].visible, false)
  assert.equal(rows[157].json, '{')
  assert.equal(rows[157].visible, false)
  rows.sort(compareRows)
  assert.equal(rows[0].id, 'synthetic-000000')
  assert.equal(rows.at(-1).table, 'website')
})

test('small ordinary disk fixture agrees with synchronous production ordering, filters and statistics', () => {
  const root = fs.realpathSync(os.tmpdir())
  const directory = fs.mkdtempSync(path.join(root, 'myhub-catalog-session-test-'))
  const dbPath = path.join(directory, 'fixture.sqlite')
  const db = new Database(dbPath)
  try {
    const { visible, libraryId } = seed(db, 1000)
    const { execute } = createCatalogTools({ withDatabase: fn => fn(db), libraryId, scope: 'public', assertCurrent() {} })
    const deep = createDeepPagePicker(visible.length)
    const pages = Array.from({ length: 30 }, deep)
    assert(pages.every(page => page >= 16 && page <= 33))
    assert(pages.every((page, index) => index === 0 || page !== pages[index - 1]))
    assert.deepEqual(Array.from({ length: 30 }, createDeepPagePicker(visible.length)), pages)
    for (const page of [1, 2, pages[0]]) {
      checkPage(execute({ action: 'query', libraryId, page }), libraryId, visible, page)
    }
    const filters = { keyword: 'PRIVATE_CANARY_7429 fixturekeyword', includeTags: ['Historical'], excludeTags: ['Archive'] }
    const expected = visible.filter(row => row.keywordMatch && row.tags.includes('Historical') && !row.tags.includes('Archive'))
    assert(expected.length > 30)
    checkPage(execute({ action: 'query', libraryId, filters, page: 2 }), libraryId, expected, 2)
    assert.deepEqual(execute({ action: 'statistics', libraryId }), summarizeRows(visible))
  } catch (error) {
    // Capture the owned fixture identifier without dumping row payloads.
    console.error(JSON.stringify({ retainedFixture: path.basename(directory) }))
    throw error
  } finally {
    db.close()
  }
  fs.rmSync(dbPath)
  fs.rmdirSync(directory)
})

test('observer distinguishes microtask-only completion from returning to the event loop', async () => {
  const synchronous = await observe(() => 'first')
  const cooperative = await observe(async () => {
    await nextTurn()
    return 'second'
  })
  assert.equal(synchronous.result, 'first')
  assert.equal(synchronous.sample.yielded, false)
  assert.equal(synchronous.sample.timerTicks, 0)
  assert.equal(synchronous.sample.ms, synchronous.sample.maxHeartbeatGapMs)
  assert.equal(cooperative.result, 'second')
  assert.equal(cooperative.sample.yielded, true)
})

test('summary uses nearest-rank timing and aggregates observed responsiveness', () => {
  const samples = Array.from({ length: 30 }, (_, index) => ({
    ms: 30 - index, maxHeartbeatGapMs: index + 1, yielded: index < 20, timerTicks: index < 10 ? 1 : 0,
  }))
  assert.deepEqual(summarizeSamples(samples), {
    samples: 30, p50Ms: 15, p95Ms: 29, maxHeartbeatGapMs: 30, requestsWithTimerTick: 10, requestsWithYield: 20,
  })
})

test('diverse fixture adds exactly two tags with a wide vocabulary and a trailing include and exclude', () => {
  const counts = new Map()
  for (let index = 0; index < 10_000; index++) {
    const baseline = buildRow(index)
    const diverse = buildRow(index, true)
    assert.equal(diverse.tags.length, baseline.tags.length + 2)
    assert.deepEqual(diverse.tags.slice(0, -2), baseline.tags)
    for (const tag of diverse.tags) {
      const key = tag.normalize('NFKC').toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  assert(counts.size > 500)
  for (const term of [...LONG_TAIL_FILTERS.includeTags, ...LONG_TAIL_FILTERS.excludeTags]) {
    const frequency = counts.get(term.toLowerCase())
    assert(frequency > 0)
    assert([...counts.values()].filter(count => count > frequency).length >= 31)
  }
})

test('long-tail filter oracle agrees with exact rows across two pages on a memory sample', () => {
  const db = new Database(':memory:')
  try {
    const { visible, libraryId } = seed(db, 1000, true)
    for (let group = 2; group <= 100; group++) {
      for (let slot = 0; slot < 3; slot++) {
        const row = buildRow(group * 997 + slot, true)
        db.prepare('INSERT INTO "' + row.table + '" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
          .run(row.id, row.json, '2026-04-17T08:00:00Z', 'legacy')
        if (row.visible) visible.push(row)
      }
    }
    const expected = expectedLongTail(visible.sort(compareRows))
    assert(expected.length > 30)
    assert(expected.length < 100)
    const { execute } = createCatalogTools({ withDatabase: fn => fn(db), libraryId, scope: 'public', assertCurrent() {} })
    for (const page of [1, 2]) {
      checkPage(execute({ action: 'query', libraryId, filters: LONG_TAIL_FILTERS, page }), libraryId, expected, page)
    }
  } finally {
    db.close()
  }
})