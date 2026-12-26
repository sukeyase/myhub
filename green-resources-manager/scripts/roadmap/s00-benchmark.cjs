'use strict'

const { fork } = require('node:child_process')
const { lstatSync, mkdtempSync, realpathSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, dirname, join } = require('node:path')
const { performance } = require('node:perf_hooks')

const DIRECTORY_PREFIX = 'myhub-s00-benchmark-'
const DATABASE_NAME = 'fixture.sqlite'
const CANARY = 'PRIVATE_CANARY_7429'
const TABLES = ['games', 'novel', 'video', 'singleImage']
const KEYWORD = 'benchmarkneedle'
const TAG = 'benchmark-focus'
const PAGE_SIZE = 30
const WARMUP_ROUNDS = 3
const ROUNDS = 30
const SIZES = [10_000, 100_000]
const SMOKE_SIZE = 120
const CHILD_TIMEOUT_MS = 180_000

function check(condition, code) {
  if (!condition) throw new Error(code)
}

function ownedDirectory(directory, tempRoot) {
  check(dirname(directory) === tempRoot && basename(directory).startsWith(DIRECTORY_PREFIX)
    && realpathSync(directory) === directory && lstatSync(directory).isDirectory(), 'fixture-directory')
}

function openFixture(Database, file) {
  return new Database(file, { fileMustExist: true })
}

function measureMemory() {
  const { rss, heapUsed } = process.memoryUsage()
  return { rss, heapUsed }
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    samples,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  }
}

function collect(samples) {
  return {
    durationMs: summarize(samples.map(sample => sample.durationMs)),
    rssBytes: summarize(samples.map(sample => sample.rss)),
    heapUsedBytes: summarize(samples.map(sample => sample.heapUsed)),
  }
}

function ordinal(id) {
  check(typeof id === 'string' && /^bench-\d{6}$/.test(id), 'fixture-result-id')
  return Number(id.slice(6))
}

function verifyPage(rows, total, expected, size, step, getId) {
  check(total === expected && rows.length === Math.min(PAGE_SIZE, expected), 'fixture-result-count')
  const ids = new Set()
  for (const row of rows) {
    const sequence = ordinal(getId(row))
    check(sequence >= 1 && sequence <= size && sequence % step === 0, 'fixture-result-membership')
    ids.add(sequence)
  }
  check(ids.size === rows.length, 'fixture-result-duplicates')
}

async function seed(file, backupDir, size) {
  const Database = require('better-sqlite3')
  const sqlite = require('../../electron/database/sqlite')
  const facets = require('../../electron/database/facet-index-repository')
  const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
  const { getLatestVersion } = require('../../electron/database/migrations')

  sqlite.__setTestDbPath(file)
  try {
    const initialized = await sqlite.initializeDatabase({ backupDir })
    check(initialized.ok && initialized.toVersion === getLatestVersion(), 'fixture-migrations')
    const db = openFixture(Database, file)
    try {
      const statements = new Map(TABLES.map(table => [
        table, db.prepare('INSERT INTO "' + table + '" (id, jsonData, timestamp) VALUES (?, ?, ?)'),
      ]))
      const timestamp = '2025-01-01T00:00:00.000Z'
      db.transaction(() => {
        for (let sequence = 1; sequence <= size; sequence++) {
          const resourceType = TABLES[(Math.floor(sequence / 4) + sequence) % TABLES.length]
          const id = 'bench-' + String(sequence).padStart(6, '0')
          const name = (sequence % 20 === 0 ? KEYWORD : 'Benchmark resource') + ' ' + id
          const tags = ['benchmark-group-' + (sequence % 31)]
          if (sequence % 12 === 0) tags.push(TAG)
          const resource = { id, name, resourceType, description: CANARY, tags, addedDate: timestamp }
          statements.get(resourceType).run(id, JSON.stringify(resource), timestamp)
          const indexed = syncEntityTagsTx(db, { entityKind: 'resource', resourceType, resourceId: id, tags })
          check(indexed.inserted === tags.length, 'fixture-tag-index')
        }
      })()
      const { ok, refreshed } = facets.ensure(db)
      check(ok && refreshed === size, 'fixture-facet-index')
      return String(db.prepare('SELECT sqlite_version() AS version').get().version)
    } finally {
      db.close()
    }
  } finally {
    sqlite.__resetTestDbPath()
  }
}

async function startupProbe(directory, size) {
  const file = join(directory, DATABASE_NAME)
  ownedDirectory(directory, realpathSync(tmpdir()))
  const info = lstatSync(file)
  check(info.isFile() && info.nlink === 1, 'fixture-file')
  check(SIZES.includes(size) || size === SMOKE_SIZE, 'fixture-size')

  const Database = require('better-sqlite3')
  const sqlite = require('../../electron/database/sqlite')
  const facets = require('../../electron/database/facet-index-repository')
  sqlite.__setTestDbPath(file)
  try {
    const initialized = await sqlite.initializeDatabase({
      dbFactory: () => openFixture(Database, file),
      backupDir: join(directory, 'migration-backups'),
    })
    check(initialized.ok && initialized.appliedMigrations.length === 0, 'startup-initialize')
    const db = openFixture(Database, file)
    try {
      const result = facets.queryResources(db, { limit: PAGE_SIZE }, { disguise: false })
      const memory = measureMemory()
      check(result.ok, 'startup-first-page')
      verifyPage(result.items, result.total, size, size, 1, row => row.resourceId)
      return memory
    } finally {
      db.close()
    }
  } finally {
    sqlite.__resetTestDbPath()
  }
}

function measureStartup(directory, size) {
  const env = {}
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  env.NODE_ENV = 'test'
  return new Promise((resolve, reject) => {
    const start = performance.now()
    const child = fork(__filename, [], {
      cwd: directory, env, execArgv: [], windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    let sample
    const timeout = setTimeout(() => child.kill(), CHILD_TIMEOUT_MS)
    child.once('error', () => child.kill())
    child.once('message', message => {
      if (Number.isSafeInteger(message?.rss) && message.rss > 0
        && Number.isSafeInteger(message?.heapUsed) && message.heapUsed > 0) {
        sample = { durationMs: performance.now() - start, rss: message.rss, heapUsed: message.heapUsed }
      }
    })
    child.once('close', code => {
      clearTimeout(timeout)
      if (code === 0 && sample) resolve(sample)
      else reject(new Error('startup-worker'))
    })
    child.send({ directory, size }, error => {
      if (error) child.kill()
    })
  })
}

async function runFixture(size, rounds, warmupRounds) {
  const tempRoot = realpathSync(tmpdir())
  const directory = mkdtempSync(join(tempRoot, DIRECTORY_PREFIX))
  const file = join(directory, DATABASE_NAME)
  try {
    const sqliteVersion = await seed(file, join(directory, 'migration-backups'), size)
    const coldStartup = []
    const globalSearch = []
    const tagFilter = []
    for (let round = -warmupRounds; round < rounds; round++) {
      const sample = await measureStartup(directory, size)
      if (round >= 0) coldStartup.push(sample)
    }

    const Database = require('better-sqlite3')
    const facets = require('../../electron/database/facet-index-repository')
    const { createGlobalSearchService } = require('../../electron/services/global-search-service')
    const search = createGlobalSearchService({ acquireDb: () => openFixture(Database, file) })
    for (let round = -warmupRounds; round < rounds; round++) {
      let start = performance.now()
      const searchResult = await search.search({ keyword: KEYWORD, pageSize: PAGE_SIZE })
      const searchSample = { durationMs: performance.now() - start, ...measureMemory() }
      check(!searchResult.error, 'global-search')
      verifyPage(searchResult.hits, searchResult.total, Math.floor(size / 20), size, 20, row => row.resourceId)
      check(Boolean(searchResult.nextCursor) === (searchResult.total > PAGE_SIZE), 'search-pagination')

      start = performance.now()
      const db = openFixture(Database, file)
      let filterResult
      try {
        filterResult = facets.queryResources(db, {
          include: [{ kind: 'tag', value: TAG }], limit: PAGE_SIZE,
        }, { disguise: false })
      } finally {
        db.close()
      }
      const filterSample = { durationMs: performance.now() - start, ...measureMemory() }
      check(filterResult.ok, 'tag-filter')
      verifyPage(filterResult.items, filterResult.total, Math.floor(size / 12), size, 12, row => row.resourceId)
      if (round >= 0) {
        globalSearch.push(searchSample)
        tagFilter.push(filterSample)
      }
    }
    return {
      resources: size, sqliteVersion,
      coldStartup: collect(coldStartup), globalSearch: collect(globalSearch), tagFilter: collect(tagFilter),
    }
  } finally {
    ownedDirectory(directory, tempRoot)
    rmSync(directory, { recursive: true })
  }
}

async function main(args) {
  check(args.length === 0 || (args.length === 1 && args[0] === '--quick'), 'arguments')
  const quick = args.length === 1
  const rounds = quick ? 2 : ROUNDS
  const warmupRounds = quick ? 1 : WARMUP_ROUNDS
  const datasets = []
  for (const size of quick ? [SMOKE_SIZE] : SIZES) {
    datasets.push(await runFixture(size, rounds, warmupRounds))
  }
  return {
    schemaVersion: 1,
    quick, rounds, warmupRounds,
    platform: process.platform, architecture: process.arch, nodeVersion: process.version,
    percentileMethod: 'nearest-rank',
    timing: {
      coldStartup: 'Parent fork to receipt of readiness after production SQLite initialization and unfiltered facet page; fresh Node process; OS file cache not cleared; includes assertion and IPC overhead.',
      globalSearch: 'Production search service call including SQLite open/read/close, keyword search, facet computation and first results page; excludes availability checks and Electron IPC.',
      tagFilter: 'SQLite open through close around production facet resource query filtered by tag.',
      memory: 'Process RSS and used JS heap at response time; startup uses child memory, other operations use the persistent runner; no forced GC.',
      excluded: 'Fixture creation, application window and renderer, media I/O, network, timed migration or index rebuild.',
    },
    datasets,
  }
}

// Keep production diagnostic strings out of the CLI output, including on failure.
function suppressDiagnostics() {
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) console[method] = () => {}
}

if (require.main === module) {
  suppressDiagnostics()
  if (process.send) {
    process.once('message', async message => {
      try {
        const memory = await startupProbe(message.directory, message.size)
        process.send(memory, error => {
          if (error) process.exitCode = 1
          process.disconnect()
        })
      } catch {
        process.exitCode = 1
        process.disconnect()
      }
    })
  } else {
    main(process.argv.slice(2)).then(
      report => process.stdout.write(JSON.stringify(report, null, 2) + '\n'),
      () => {
        process.stderr.write('S00 benchmark failed. Usage: node scripts/roadmap/s00-benchmark.cjs [--quick]\n')
        process.exitCode = 1
      },
    )
  }
}
