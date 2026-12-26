'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { Script, runInNewContext } = require('node:vm')
const { runnerSource, sanitize } = require('./run.cjs')
const { COMPOUND, TYPE_KEYWORD, TYPE_TAGS, COLD_FILTER, waitForCatalog, probeSource, expectedPage, fixture, checkDatabasePath, ordinaryDatabasePath, classifyDatabase, categoryState, categoryReady, createOperationTiming } = require('./probe.cjs')

test('runner and Electron entry compile using the shared window isolation harness', () => {
  const runner = runnerSource()
  const probe = probeSource()
  new Script(runner)
  new Script(probe)
  assert.match(runner, /stagingRoot\(args\[0\], temp\)/)
  assert.match(runner, /args\.length !== 1/)
  assert.match(runner, /\['--timing', '--interactive'\]\.includes\(args\[1\]\)/)
  assert.match(probe, /interactiveEnabled: process\.env\.S04_CATALOG_UI_INTERACTIVE === '1'/)
  assert.match(runner, /GRM_TEMP_DATA_ROOT: path\.join\(root, 'ordinary'\)/)
  assert.doesNotMatch(runner, /GRM_S02_PRIVATE_HOLD_OPEN|GRM_SMOKE_TEST/)
  assert.match(probe, /offline: true/)
  assert.match(probe, /diagnostic: \(name, ok, values\) => record/)
  assert.match(probe, /S02_PROBE_IO_BLOCKED/)
  assert.match(probe, /setWindowOpenHandler/)
  assert.match(probe, /localRequest\(details\.url\)/)
  assert.doesNotMatch(probe, /authorizePrivateSmokeTest|privateLibraryOpen/)
})

test('fixture distribution yields exact ordered first, next and filtered pages without source paths', () => {
  const opening = expectedPage(100_000, 1)
  const next = expectedPage(100_000, 2)
  const filtered = expectedPage(100_000, 1, 'novel')
  assert.deepEqual([opening.total, next.total, filtered.total], [98451, 98451, 8950])
  assert.deepEqual([opening.pageCount, next.pageCount, filtered.pageCount], [4103, 4103, 373])
  assert.equal(opening.ids.length, 24)
  assert.equal(next.ids.length, 24)
  assert.equal(filtered.ids.length, 24)
  assert.equal(opening.ids[0], 'ui-synthetic-000001')
  assert.equal(next.ids[0], 'ui-synthetic-000133')
  assert(filtered.ids.every(id => Number(id.slice(-6)) % 11 === 4))
  for (const index of [1, 3, 100, 109]) {
    const row = JSON.parse(fixture(index).payload)
    assert.match(row.name, /^PRIVATE_CANARY_7429 UI catalog \d{6}$/)
    assert(!Object.keys(row).some(key => /path|url|cover|media/i.test(key)))
  }
  assert.equal(fixture(157).payload, '{')
})

test('database selection rejects mismatched paths before accessing them', () => {
  const ordinary = path.join(path.resolve('.'), 'ordinary')
  const expected = ordinaryDatabasePath(ordinary)
  assert.equal(path.basename(expected), 'database.db')
  assert.throws(() => checkDatabasePath(ordinary, path.join(path.dirname(ordinary), 'database.db')))
  assert.throws(() => checkDatabasePath(ordinary, expected + '-wal'))
  assert.throws(() => checkDatabasePath('relative', ordinaryDatabasePath('relative')))
})

test('runner only forwards fixed stage records with numeric measurements', () => {
  const input = { stage: 'HOST_UI_NEXT', ok: true, rows: 100_000, ms: 15.75, firstItemsMs: 8.25, partial: 1, page: 2 }
  assert.deepEqual(sanitize(input), input)
  const cold = { stage: 'HOST_UI_COLD_REPLACE', ok: true, earlySubmit: 1, openPartial: 1,
    openFirstItemsMs: 11, openToSubmitMs: 12, submitWaitMs: 1 }
  assert.deepEqual(sanitize(cold), cold)
  assert.throws(() => sanitize({ ...input, databasePath: 'redact-me' }))
  assert.throws(() => sanitize({ ...input, ms: Infinity }))
  assert.throws(() => sanitize({ ...input, total: '98451' }))
  assert.throws(() => sanitize({ ...input, stage: 'not a fixed stage' }))
})

test('database guard admits only the exact startup migration backup for readonly use', () => {
  const ordinary = path.join(path.resolve('.'), 'ordinary')
  const main = ordinaryDatabasePath(ordinary)
  const backup = path.join(path.dirname(main), 'Backups', 'backup-v0-to-v8-2026-12-26T10-00-00.db')
  assert.equal(classifyDatabase(ordinary, main, {}, false), 'ORDINARY')
  assert.equal(classifyDatabase(ordinary, ':memory:', {}, false), 'MEMORY')
  assert.equal(classifyDatabase(ordinary, backup, { readonly: true }, true), 'BOOT_BACKUP')
  assert.equal(classifyDatabase(ordinary, backup, { readonly: false }, true), 'OWNED_OTHER_DENIED')
  assert.equal(classifyDatabase(ordinary, backup, { readonly: true }, false), 'OWNED_OTHER_DENIED')
  assert.equal(classifyDatabase(ordinary, backup.replace('v0', 'v1'), { readonly: true }, true), 'OWNED_OTHER_DENIED')
  assert.equal(classifyDatabase(ordinary, path.join(path.dirname(ordinary), 'outside.db'), { readonly: true }, true), 'OUTSIDE_DENIED')
  assert.equal(classifyDatabase(ordinary, 42, {}, true), 'INPUT_DENIED')
})

test('empty category readiness requires the actual category, enabled entry and empty state without route-hash matching', () => {
  const ready = { shell: true, novel: true, empty: true, button: true, workspace: false, version: false }
  assert.equal(categoryReady(ready), true)
  for (const key of ['shell', 'novel', 'empty', 'button', 'workspace', 'version']) {
    assert.equal(categoryReady({ ...ready, [key]: !ready[key] }), false)
  }
  assert.match(categoryState.toString(), /data-view-id="novels"/)
  assert.match(categoryState.toString(), /app-page-header__title-text/)
  assert.match(categoryState.toString(), /data-testid="catalog-open"/)
})

test('optional timing delegates with the original receiver and collects numeric samples on success and failure', async () => {
  const originalFailure = new Error()
  const sqlite = {
    getExistingDatabasePathForSnapshot(value) {
      assert.equal(this, sqlite)
      if (value === originalFailure) throw value
      return value
    },
  }
  const measure = createOperationTiming(sqlite)
  const value = {}
  assert.equal(sqlite.getExistingDatabasePathForSnapshot(value), value)
  const sampled = []
  assert.equal(await measure(() => {
    assert.equal(sqlite.getExistingDatabasePathForSnapshot('first'), 'first')
    return sqlite.getExistingDatabasePathForSnapshot(value)
  }, sample => sampled.push(sample)), value)
  await assert.rejects(measure(() => sqlite.getExistingDatabasePathForSnapshot(originalFailure),
    sample => sampled.push(sample)), error => error === originalFailure)
  assert.deepEqual(sampled.map(sample => sample.resolverCalls), [2, 1])
  for (const sample of sampled) {
    assert(Number.isFinite(sample.resolverMs) && sample.resolverMs >= 0)
    assert(Number.isFinite(sample.maxLoopGapMs) && sample.maxLoopGapMs >= 0)
    assert.deepEqual(sanitize({ stage: 'HOST_UI_OPEN', ok: true, ...sample }), { stage: 'HOST_UI_OPEN', ok: true, ...sample })
  }
})

test('compound fixture yields two full pages and each of its four clauses narrows the matches', () => {
  const matches = []
  const clauses = [0, 0, 0, 0]
  for (let index = 0; index < 100_000; index++) {
    const row = fixture(index)
    if (row.payload === '{') continue
    const resource = JSON.parse(row.payload)
    if (resource.policy) continue
    const checks = [
      resource.name.includes('042'),
      (Array.isArray(resource.authors) ? resource.authors : resource.authors.value).includes('Contributor'),
      resource.tags.includes(COMPOUND.includeTag),
      !resource.tags.includes(COMPOUND.excludeTag),
    ]
    if (checks.every(Boolean)) matches.push(row)
    for (let clause = 0; clause < checks.length; clause++) {
      if (checks.every((pass, ordinal) => ordinal === clause || pass)) clauses[clause]++
    }
  }
  matches.sort((a, b) => a.table === b.table ? a.id.localeCompare(b.id) : (a.table < b.table ? -1 : 1))
  assert.equal(matches.length, 50)
  assert(clauses.every(count => count > matches.length))
  assert.equal(COMPOUND.keyword, '042 contributor')
  for (const page of [1, 2]) {
    const expected = expectedPage(100_000, page, 'compound')
    assert.equal(expected.total, 50)
    assert.equal(expected.pageCount, 3)
    assert.equal(expected.ids.length, 24)
    assert.deepEqual(expected.ids, matches.slice((page - 1) * 24, page * 24).map(row => row.id))
  }
})

test('interactive fixture counts and order agree with the searchable serialized metadata', () => {
  const scenarios = [
    { filters: TYPE_KEYWORD, total: 331, pages: 14 },
    { filters: TYPE_TAGS, total: 28, pages: 2 },
    { filters: COLD_FILTER, total: 28, pages: 2 },
  ]
  const matches = scenarios.map(() => [])
  for (let index = 0; index < 100_000; index++) {
    const row = fixture(index)
    if (row.payload === '{') continue
    const resource = JSON.parse(row.payload)
    if (resource.policy) continue
    const authors = Array.isArray(resource.authors) ? resource.authors : resource.authors.value
    const combined = [resource.name, ...resource.tags, ...authors, resource.series, resource.sourceName].join(' ')
    for (const [ordinal, { filters }] of scenarios.entries()) {
      if (row.type !== filters.type || !combined.includes(filters.keyword) ||
          (filters.includeTag && !resource.tags.includes(filters.includeTag)) ||
          resource.tags.includes(filters.excludeTag)) continue
      matches[ordinal].push(row.id)
    }
  }
  for (const [ordinal, { filters, total, pages }] of scenarios.entries()) {
    assert.equal(matches[ordinal].length, total)
    const found = []
    for (let page = 1; page <= pages; page++) {
      const expected = expectedPage(100_000, page, filters)
      assert.equal(expected.total, total)
      assert.equal(expected.pageCount, pages)
      found.push(...expected.ids)
    }
    assert.deepEqual(found, matches[ordinal])
  }
  const openingIds = new Set(expectedPage(100_000, 1).ids)
  assert(!matches[2].some(id => openingIds.has(id)))
})

function simulatePage(samples, previous, cold) {
  const expected = { page: 1, pageSize: 2, total: 12, pageCount: 6, names: ['A', 'B'] }
  const final = { busy: 'false', names: expected.names, page: '第 1 页，共 6 页', range: '显示第 1 - 2 个，共 12 个资源' }
  let state = previous
  let notify
  let now = 0
  const text = textContent => ({ textContent, getClientRects: () => [true] })
  const list = {
    getAttribute: () => state.busy,
    querySelectorAll: selector => selector.includes('checkbox')
      ? state.names.map(() => ({ matches: () => Boolean(state.disabled) }))
      : state.names.map(name => ({ querySelector: () => text(name) })),
  }
  const field = { dispatchEvent() {}, closest: () => ({ setAttribute() {} }) }
  const select = { ...field, options: [{ value: 'video', selected: false }] }
  const form = {
    querySelector(selector) {
      if (selector.includes('submit')) return submit
      if (selector.includes('select')) return select
      if (selector.includes('keyword')) return field
    },
    querySelectorAll: () => ['\u5305\u542b\u6807\u7b7e', '\u6392\u9664\u6807\u7b7e']
      .map(textContent => ({ textContent, querySelector: () => ({ ...field }) })),
  }
  const panel = {
    querySelector: selector => {
      if (cold && selector.includes('catalog-filters')) return form
      if (selector.includes('catalog-results')) return list
      if (selector.includes('aria-current') && state.page) return text(state.page)
      if (selector.includes('info-range') && state.range) return text(state.range)
      if (selector === '.catalog-pagination' && (state.page || state.range)) return {}
      if (selector.includes('role="alert"') && state.error) return {}
    },
    querySelectorAll: () => state.counting ? [text('正在统计…')] : [],
  }
  function render(changes) {
    for (const sample of changes) {
      if (!notify) break
      state = { ...final, ...sample }
      now += 5
      notify()
    }
  }
  const button = { click: () => render(samples) }
  const submit = {
    matches: () => Boolean(state.submitDisabled),
    getClientRects: () => [true],
    click() {
      assert.equal(field.value, COLD_FILTER.keyword)
      assert.equal(select.options[0].selected, true)
      render(cold.results)
    },
  }
  const observe = runInNewContext('(' + waitForCatalog.toString() + ')', {
    performance: { now: () => now },
    document: { querySelector: selector => selector.includes('catalog-open') || selector.includes('pagination__button') ? button : state && panel },
    MutationObserver: class {
      constructor(callback) { this.callback = callback }
      observe() { notify = this.callback }
      disconnect() { notify = undefined }
    },
    Event: class {},
    setTimeout: (callback, delay) => setTimeout(callback, delay === 400 ? 0 : delay),
    clearTimeout,
  })
  return observe(previous ? 'next' : 'open', expected, COLD_FILTER, cold?.opening)
}

test('DOM observer measures legacy final results and progressive results on separate clocks', async () => {
  const partial = { counting: true, disabled: true, page: undefined, range: undefined }
  assert.deepEqual({ ...await simulatePage([{}]) }, { ms: 5, firstItemsMs: 5, partial: 0, items: 2 })
  assert.deepEqual({ ...await simulatePage([partial, {}]) }, { ms: 10, firstItemsMs: 5, partial: 1, items: 2 })
  assert.deepEqual({ ...await simulatePage([partial, { busy: 'true', disabled: true }, {}]) },
    { ms: 15, firstItemsMs: 5, partial: 1, items: 2 })
  assert.equal((await simulatePage([{ ...partial, range: 'premature total' }, {}])).failure, 'EARLY_TOTAL')
  assert.equal((await simulatePage([{ ...partial, names: ['B', 'A'] }, {}])).failure, 'ITEM_ORDER')
  assert.equal((await simulatePage([{ ...partial, busy: 'true' }, {}])).failure, 'PARTIAL_BUSY')
  assert.equal((await simulatePage([{ ...partial, disabled: false }, {}])).failure, 'PARTIAL_SELECTION')
  assert.equal((await simulatePage([partial, { ...partial, error: true }, {}])).failure, 'QUERY_FAILED')
  assert.equal((await simulatePage([partial, { page: 'wrong page' }])).failure, 'FINAL_PAGE')
  assert.equal((await simulatePage([partial, { disabled: true }])).failure, 'FINAL_SELECTION')
  assert.equal((await simulatePage([partial, { names: ['B', 'A'] }])).failure, 'ITEM_ORDER')
  const previous = { busy: 'false', names: ['C', 'D'], page: 'old page', range: 'old range' }
  const clearing = { busy: 'true', names: [], page: undefined, range: undefined }
  const retained = { ...clearing, names: previous.names }
  assert.deepEqual({ ...await simulatePage([previous, retained, clearing, retained, {}], previous) },
    { ms: 25, firstItemsMs: 25, partial: 0, items: 2 })
  assert.equal((await simulatePage([clearing, { ...clearing, names: ['unexpected', 'rows'] }], previous)).failure,
    'ITEM_ORDER')
  assert.equal((await simulatePage([partial, retained, {}], previous)).failure, 'ITEM_ORDER')
  assert.equal((await simulatePage([partial, clearing, {}], previous)).failure, 'ITEM_ORDER')
})


test('cold submit samples the first eligible update and watches for old results after completion', async () => {
  const opening = { names: ['C', 'D'] }
  const partial = { names: opening.names, counting: true, page: undefined, range: undefined }
  const early = await simulatePage([partial], undefined, { opening, results: [{}] })
  assert.deepEqual({ ...early }, { earlySubmit: 1, openPartial: 1, openFirstItemsMs: 5,
    openToSubmitMs: 5, submitWaitMs: 0, ms: 5, firstItemsMs: 5, partial: 0, items: 2 })
  const blocked = await simulatePage([{ ...partial, submitDisabled: true }, { names: opening.names }],
    undefined, { opening, results: [{}] })
  assert.equal(blocked.earlySubmit, 0)
  assert.equal(blocked.openPartial, 1)
  assert.equal(blocked.submitWaitMs, 5)
  const legacy = await simulatePage([{ names: opening.names, submitDisabled: true }, { names: opening.names }],
    undefined, { opening, results: [{}] })
  assert.equal(legacy.earlySubmit, 0)
  assert.equal(legacy.openPartial, 0)
  assert.equal(legacy.submitWaitMs, 5)
  const stale = await simulatePage([partial], undefined, { opening, results: [{}, { names: opening.names }] })
  assert.equal(stale.failure, 'STALE_OPEN_ITEMS')
  const busy = await simulatePage([partial], undefined, { opening, results: [{}, { busy: 'true' }] })
  assert.equal(busy.failure, 'STALE_OPEN_STATE')
})
