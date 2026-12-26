'use strict'

const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const Database = require('../../../../green-resources-manager/node_modules/better-sqlite3')
const { MIGRATIONS } = require('../../../../green-resources-manager/electron/database/migrations')
const { ensureLibraryPolicySchema } = require('../../../../green-resources-manager/electron/database/library-policy-repository')
const { createCatalogTools } = require('../../../../green-resources-manager/electron/database/catalog-tools')

const iterations = Number(process.argv[2] ?? 30)
const sizes = process.argv[3] === undefined ? [10_000, 100_000] : [Number(process.argv[3])]
assert(Number.isSafeInteger(iterations) && iterations > 0 && iterations <= 1000)
assert(sizes.every(size => size === 10_000 || size === 100_000))

const types = [
  ['audio', 'audio', 'flac'], ['audio', 'audioFolder', ''],
  ['games', 'games', 'exe'], ['manga', 'manga', 'cbz'], ['novel', 'novel', 'epub'],
  ['other', 'other', 'pdf'], ['singleImage', 'singleImage', 'png'], ['software', 'software', 'exe'],
  ['video', 'video', 'mp4'], ['videoFolder', 'videoFolder', ''], ['website', 'website', ''],
]
const labels = ['Historical', 'Science Fiction', '旅行', 'Reference', 'Illustrated', 'Collection', '現代', 'Archive']
const idFor = index => 'synthetic-' + String(index).padStart(6, '0')

function seed(db, size) {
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
  const { libraryId } = ensureLibraryPolicySchema(db)
  const statements = new Map(types.map(([table]) => [
    table, db.prepare('INSERT INTO "' + table + '" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)'),
  ]))
  const allowed = []
  db.transaction(() => {
    for (let index = 0; index < size; index++) {
      const [table, type, extension] = types[index % types.length]
      const id = idFor(index)
      const favorite = index % 7 === 0
      const invalid = index % 157 === 0
      const restricted = index % 109 === 0
      const payload = {
        name: 'Synthetic catalog record ' + index,
        resourceType: index % 3 === 0 ? { value: type } : type,
        tags: Array.from({ length: 5 + index % 3 }, (_, offset) => labels[(offset + index) % labels.length]),
        authors: index % 3 === 0 ? { value: ['Author ' + index % 97, 'Contributor'] } : ['Author ' + index % 97],
        series: 'Series ' + index % 47,
        sourceName: 'Synthetic collection',
        filePath: 'C:/synthetic/' + id + (extension ? '.' + extension : ''),
        summary: 'A synthetic catalog description for a local library entry. '.repeat(3),
        isFavorite: { value: favorite ? 1 : 0 },
        readProgress: index % 101,
      }
      if (restricted) payload.policy = { value: { contentRating: { value: 'unknown' } } }
      statements.get(table).run(id, invalid ? '{' : JSON.stringify(payload), '2026-04-17T08:00:00Z', 'legacy')
      if (!invalid && !restricted) allowed.push({ table, id, type, favorite })
    }
  })()
  allowed.sort((a, b) => a.table < b.table ? -1 : a.table > b.table ? 1 : a.id.localeCompare(b.id))
  return { libraryId, allowed }
}

function percentile(values, fraction) {
  const sorted = values.toSorted((a, b) => a - b)
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2))
}

function measure(execute, input, expected) {
  const pageSize = 30
  const page = input.page ?? 1
  const offset = (page - 1) * pageSize
  const pageRefs = expected.slice(offset, offset + pageSize)
    .map(({ id, type }) => ({ libraryId: input.libraryId, resourceId: id, resourceType: type }))
  const timings = []
  let rssBytes = 0
  let heapUsedBytes = 0
  for (let run = -3; run < iterations; run++) {
    const start = performance.now()
    const result = execute(input)
    const elapsed = performance.now() - start
    assert.equal(result.ok, true)
    assert.equal(result.total, expected.length)
    assert.equal(result.page, page)
    assert.equal(result.pageSize, pageSize)
    assert.deepEqual(result.items.map(item => item.ref), pageRefs)
    if (run < 0) continue
    timings.push(elapsed)
    const memory = process.memoryUsage()
    rssBytes = Math.max(rssBytes, memory.rss)
    heapUsedBytes = Math.max(heapUsedBytes, memory.heapUsed)
  }
  return { p50Ms: percentile(timings, 0.5), p95Ms: percentile(timings, 0.95), rssBytes, heapUsedBytes }
}

for (const size of sizes) {
  const db = new Database(':memory:')
  try {
    const { libraryId, allowed } = seed(db, size)
    const { execute } = createCatalogTools({ withDatabase: fn => fn(db), libraryId, scope: 'public', assertCurrent() {} })
    const input = { action: 'query', libraryId }
    const filters = { resourceTypes: ['audioFolder', 'novel'], favorite: false }
    const filtered = allowed.filter(row => filters.resourceTypes.includes(row.type) && !row.favorite)
    console.log(JSON.stringify({
      rows: size, iterations,
      opening: measure(execute, input, allowed),
      next: measure(execute, { ...input, page: 2 }, allowed),
      simple: measure(execute, { ...input, filters, page: 2 }, filtered),
    }))
  } finally {
    db.close()
  }
}
