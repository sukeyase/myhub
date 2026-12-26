/** @vitest-environment node */
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createCatalogSessionController } = require('../../electron/services/catalog-session')
const libraryId = 'a0000000-0000-0000-0000-000000000001'
const canary = 'PRIVATE_CANARY_7429'

function fixture(filename = ':memory:', count = 200) {
  const db = new Database(filename)
  db.exec(`
    PRAGMA user_version=8;
    CREATE TABLE media_playback_library (singleton INTEGER PRIMARY KEY, libraryId TEXT);
    CREATE TABLE library_policy (singleton INTEGER PRIMARY KEY, reviewState TEXT);
    INSERT INTO library_policy VALUES (1, 'completed');
    CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT);
    CREATE TABLE catalog_resource_health (library_id TEXT, resource_type TEXT, resource_id TEXT, status TEXT, source_path TEXT);
  `)
  db.prepare('INSERT INTO media_playback_library VALUES (1, ?)').run(libraryId)
  const insert = db.prepare("INSERT INTO novel VALUES (?, ?, '2026-01-01')")
  db.transaction(() => {
    for (let n = 0; n < count; n++) {
      insert.run(String(n).padStart(5, '0'),
        JSON.stringify({ name: canary, tags: n % 50 === 7 ? ['Ａlpha'] : n % 50 === 8 ? ['Alpha', 'Excluded'] : ['Beta'] }))
    }
    insert.run('!broken', '{')
    insert.run('!private', JSON.stringify({ name: canary, policy: { scope: 'private' } }))
  })()

  let current = true
  const owner = {}
  type Db = InstanceType<typeof Database>
  const assertions = {
    assertCurrent() { if (!current) throw new Error('revoked') },
    withDatabase(operation: (database: Db) => unknown) { return operation(db) },
  }
  const catalog = createCatalogSessionController({
    resolve(frame: object) {
      if (frame === owner) return { ...assertions, scope: 'public', libraryId, monitor: { chooseDirectory: async () => null } }
    },
  })
  const open = () => catalog.request(owner, { action: 'session' })
  function query(sessionId: string, options: Record<string, unknown> = {}) {
    return catalog.request(owner, { action: 'query', libraryId, sessionId, ...options })
  }
  return {
    db, catalog, open, query,
    revoke() { current = false },
    close() { catalog.dispose(); db.close() },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function forceBatchSlices() {
  let time = 0
  vi.spyOn(performance, 'now').mockImplementation(() => time += 9)
}

it('returns the first authorized page before the exact total, then finishes once in order', async () => {
  forceBatchSlices()
  const item = fixture()
  try {
    const { sessionId } = await item.open()
    const part = await item.query(sessionId, { progressive: true, pageSize: 2 })
    expect(part).toMatchObject({ ok: true, partial: true, page: 1, pageSize: 2, items: [
      { name: canary, ref: { resourceId: '00000' } },
      { name: canary, ref: { resourceId: '00001' } },
    ], continuationId: expect.any(String) })
    expect(part).not.toHaveProperty('total')
    expect(item.db.inTransaction).toBe(false)
    const continuation = { continuationId: part.continuationId }
    expect(await item.query(sessionId, continuation)).toEqual({ ok: true, page: 1, pageSize: 2, total: 200, items: part.items })
    expect(await item.query(sessionId, continuation)).toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    expect(await item.query(sessionId, { progressive: true, pageSize: 2 })).toMatchObject({ ok: true, total: 200 })
  } finally {
    item.close()
  }
})

it('expires or supersedes an abandoned continuation and rejects stale sessions', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  forceBatchSlices()
  const item = fixture()
  try {
    const { sessionId } = await item.open()
    const start = () => item.query(sessionId, { progressive: true, pageSize: 2 })
    const first = await start()
    expect(first).toHaveProperty('partial', true)
    vi.advanceTimersByTime(30_000)
    expect(await item.query(sessionId, { continuationId: first.continuationId })).toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    const second = await start()
    const third = await start()
    expect(third.continuationId).not.toBe(second.continuationId)
    expect(await item.query(sessionId, { continuationId: second.continuationId })).toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    const replacement = await item.open()
    expect(await item.query(replacement.sessionId, { continuationId: third.continuationId })).toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    expect(await item.query(sessionId, { continuationId: third.continuationId })).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
    const fourth = await item.query(replacement.sessionId, { progressive: true, pageSize: 2 })
    item.revoke()
    expect(await item.query(replacement.sessionId, { continuationId: fourth.continuationId })).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
  } finally {
    item.close()
  }
})

it('refuses a WAL continuation after an external write between the preview and resume', async () => {
  forceBatchSlices()
  const root = mkdtempSync(join(tmpdir(), 'myhub-PRIVATE_CANARY_7429-'))
  const file = join(root, 'fixture.db')
  const item = fixture(file)
  item.db.pragma('journal_mode = WAL')
  const writer = new Database(file)
  try {
    const { sessionId } = await item.open()
    const part = await item.query(sessionId, { progressive: true, pageSize: 2 })
    expect(part).toHaveProperty('partial', true)
    writer.prepare("UPDATE novel SET jsonData = ? WHERE id = '00000'").run('{}')
    expect(await item.query(sessionId, { continuationId: part.continuationId })).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
    expect(await item.query(sessionId, { pageSize: 2 })).toMatchObject({ ok: true, total: 200, items: [{ name: '' }, { name: canary }] })
  } finally {
    writer.close()
    item.close()
    rmSync(root, { recursive: true })
  }
})

it('drops an in-flight continuation after the owner closes and reopens the session', async () => {
  forceBatchSlices()
  const item = fixture()
  try {
    const { sessionId } = await item.open()
    const part = await item.query(sessionId, { progressive: true, pageSize: 2 })
    expect(part).toHaveProperty('partial', true)
    const finishing = item.query(sessionId, { continuationId: part.continuationId })
    expect(item.db.inTransaction).toBe(false)
    item.catalog.dispose()
    const replacement = await item.open()
    expect(await finishing).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
    expect(await item.query(replacement.sessionId, { continuationId: part.continuationId }))
      .toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    expect(await item.query(replacement.sessionId, { pageSize: 2 })).toMatchObject({ ok: true, total: 200 })
  } finally {
    item.close()
  }
})

it.each(['dispose', 'schema', 'authorization'])('rejects %s between deterministic scan slices', async change => {
  vi.spyOn(performance, 'now').mockReturnValue(0)
  const item = fixture(':memory:', 4500)
  try {
    const { sessionId } = await item.open()
    const pending = item.query(sessionId, { pageSize: 2 })
    expect(item.db.inTransaction).toBe(false)
    if (change === 'dispose') item.catalog.dispose()
    if (change === 'schema') item.db.exec('CREATE TABLE synthetic (id TEXT)')
    if (change === 'authorization') item.revoke()
    const code = change === 'schema' ? 'PROFILE_CHANGED' : 'CATALOG_SESSION_ENDED'
    expect(await pending).toEqual({ ok: false, code })
  } finally {
    item.close()
  }
})

it('replaces a running continuation with a fresh progressive first page in the same session', async () => {
  forceBatchSlices()
  const item = fixture()
  try {
    const { sessionId } = await item.open()
    const oldPage = await item.query(sessionId, { progressive: true, pageSize: 2 })
    expect(oldPage).toHaveProperty('partial', true)
    const oldCompletion = item.query(sessionId, { continuationId: oldPage.continuationId })
    expect(await item.query(sessionId, { pageSize: 3 })).toEqual({ ok: false, code: 'CATALOG_UNAVAILABLE' })
    const newOpening = item.query(sessionId, { progressive: true, pageSize: 100 })
    expect(await oldCompletion).toEqual({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    expect(await item.query(sessionId, { pageSize: 3 })).toEqual({ ok: false, code: 'CATALOG_UNAVAILABLE' })
    const newPage = await newOpening
    expect(newPage).toMatchObject({ ok: true, partial: true, pageSize: 100 })
    expect(newPage.items.map((entry: { ref: { resourceId: string } }) => entry.ref.resourceId))
      .toEqual(Array.from({ length: 100 }, (_, index) => String(index).padStart(5, '0')))
    expect(await item.query(sessionId, { continuationId: newPage.continuationId }))
      .toMatchObject({ ok: true, total: 200, items: newPage.items })
  } finally {
    item.close()
  }
})

it('returns a complete first page for a small library and a complete deep page', async () => {
  forceBatchSlices()
  const item = fixture(':memory:', 62)
  try {
    const { sessionId } = await item.open()
    expect(await item.query(sessionId, { progressive: true, pageSize: 2 })).toMatchObject({ ok: true, total: 62 })
    expect(await item.query(sessionId, { progressive: true, page: 3, pageSize: 2 })).toMatchObject({ ok: true, page: 3, total: 62 })
  } finally {
    item.close()
  }
})

it('finishes in one slice when a small library needs more than one SQL batch', async () => {
  vi.spyOn(performance, 'now').mockReturnValue(0)
  const item = fixture(':memory:', 65)
  try {
    const { sessionId } = await item.open()
    const first = await item.query(sessionId, { progressive: true, pageSize: 2 })
    expect(first).toMatchObject({ ok: true, total: 65 })
    expect(first).not.toHaveProperty('continuationId')
  } finally {
    item.close()
  }
})

it('uses the ordinary scan to reduce the first combined read and returns only exact matches', async () => {
  const item = fixture(':memory:', 1000)
  try {
    const { sessionId } = await item.open()
    expect(await item.query(sessionId)).toMatchObject({ ok: true, total: 1000 })
    const prepare = vi.spyOn(item.db, 'prepare')
    const request = { filters: { keyword: canary, includeTags: ['Alpha'], excludeTags: ['excluded'] }, pageSize: 2 }
    expect(await item.query(sessionId, request)).toMatchObject({
      ok: true, total: 20, items: [{ ref: { resourceId: '00007' } }, { ref: { resourceId: '00057' } }],
    })
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('ORDER BY id LIMIT'))).toBe(false)
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('id IN ('))).toBe(true)
    expect(await item.query(sessionId, { ...request, page: 10 })).toMatchObject({
      ok: true, total: 20, items: [{ ref: { resourceId: '00907' } }, { ref: { resourceId: '00957' } }],
    })
    item.db.prepare("UPDATE novel SET jsonData = ? WHERE id = '00007'")
      .run(JSON.stringify({ name: canary, tags: ['excluded', 'alpha'] }))
    expect(await item.query(sessionId, request)).toMatchObject({
      ok: true, total: 19, items: [{ ref: { resourceId: '00057' } }, { ref: { resourceId: '00107' } }],
    })
  } finally {
    item.close()
  }
})

it('keeps unknown tag variants, oversized tag lists and malformed text keys conservative', async () => {
  const indexed = fixture(':memory:', 300)
  const unindexed = fixture(':memory:', 300)
  try {
    for (const item of [indexed, unindexed]) {
      const insert = item.db.prepare("INSERT INTO novel VALUES (?, ?, NULL)")
      const wide = Array.from({ length: 40 }, (_, index) => 'filler-' + index)
      insert.run('!!seed', JSON.stringify({ name: 'Other', tags: ['Late', 'Excluded', 'Beta'] }))
      insert.run('!000', JSON.stringify({ name: canary, tags: [...wide, 'late', 'excluded'] }))
      insert.run('!001', JSON.stringify({ name: canary, tags: [...wide.slice(20), 'Ｌａｔｅ'] }))
      item.db.prepare("INSERT INTO novel VALUES (CAST(x'7aff' AS TEXT), ?, NULL)")
        .run(JSON.stringify({ name: canary, tags: ['lAtE'] }))
      insert.run('z�', JSON.stringify({ name: canary + ' variation', tags: ['late', 'EXCLUDED'] }))
      insert.run('zz', JSON.stringify({ name: canary, tags: ['late\n', '稀有标签　７'] }))
      for (let n = 0; n < 100; n++) {
        insert.run('mixed-' + n, JSON.stringify({ name: canary, tags: ['Beta', '词汇 ' + n] }))
      }
    }
    const { sessionId } = await indexed.open()
    const { sessionId: coldId } = await unindexed.open()
    expect(await indexed.query(sessionId)).toMatchObject({ ok: true, total: 406 })
    const prepare = vi.spyOn(indexed.db, 'prepare')
    const filters = { keyword: canary, includeTags: ['ＬＡＴＥ'], excludeTags: ['ExClUdEd'] }
    const candidate = await indexed.query(sessionId, { filters })
    expect(candidate).toEqual(await unindexed.query(coldId, { filters }))
    expect(candidate).toMatchObject({
      ok: true, total: 3, items: [
        { ref: { resourceId: '!001' } }, { ref: { resourceId: 'zz' } }, { ref: { resourceId: 'z�' }, name: canary },
      ],
    })
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('id IN ('))).toBe(true)
    prepare.mockClear()
    const longTail = { filters: { keyword: canary, includeTags: ['稀有标签 7'], excludeTags: ['EXCLUDED'] } }
    const rare = await indexed.query(sessionId, longTail)
    expect(rare).toEqual(await unindexed.query(coldId, longTail))
    expect(rare).toMatchObject({ ok: true, total: 1, items: [{ ref: { resourceId: 'zz' } }] })
    expect(prepare.mock.calls.some(([sql]) => String(sql).includes('id IN ('))).toBe(true)
  } finally {
    indexed.close()
    unindexed.close()
  }
})
