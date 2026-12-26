// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createCatalogTools } = require('../../electron/database/catalog-tools')
const libraryId = 'a0000000-0000-0000-0000-000000000001'
const otherId = 'c0000000-0000-0000-0000-000000000001'
const canary = 'PRIVATE_CANARY_7429'

function setup(filename = ':memory:', id = libraryId) {
  const db = new Database(filename)
  db.exec(`
    PRAGMA user_version=8;
    CREATE TABLE media_playback_library (singleton INTEGER PRIMARY KEY, libraryId TEXT);
    CREATE TABLE library_policy (singleton INTEGER PRIMARY KEY, reviewState TEXT);
    INSERT INTO library_policy VALUES (1, 'completed');
    CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT);
    CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT);
  `)
  db.prepare('INSERT INTO media_playback_library VALUES (1, ?)').run(id)
  return db
}

function put(db, id, data, table = 'novel') {
  db.prepare(`INSERT INTO ${table} VALUES (?, ?, '2026-04-17')`).run(id, JSON.stringify(data))
}

const query = { action: 'query', libraryId }
const statistics = { action: 'statistics', libraryId }

describe('segmented catalog query index', () => {
  it('paginates qualified rows in physical table order and applies complex predicates and wrappers', async () => {
    const db = setup()
    try {
      put(db, 'same', { name: 'Audio', resourceType: { value: 'audioFolder' } }, 'audio')
      put(db, 'same', { name: canary, isFavorite: { value: 1 }, tags: { value: ['Sample'] }, author: 'Writer' })
      put(db, 'second', { name: canary, tags: ['Sample'], author: 'Writer' })
      put(db, 'wrong', { resourceType: 'video' })
      put(db, 'adult', { libraryPolicy: { rating: { value: 'adult' } } })
      put(db, 'private', { policy: { scope: { value: 'private' } } })
      db.exec("INSERT INTO novel VALUES ('broken', '{', NULL)")
      const tools = createCatalogTools({ libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(db) })
      expect(await tools.executeAsync({ ...query, pageSize: 1, page: 2 })).toMatchObject({
        ok: true, total: 3, items: [{ ref: { resourceType: 'novel', resourceId: 'same' }, favorite: true }],
      })
      expect(tools.execute({ ...statistics, filters: { favorite: false } })).toMatchObject({
        ok: true, total: 2, favorites: 0, byType: { audioFolder: 1, novel: 1 },
      })
      const detailed = { ...query, filters: { keyword: canary, includeTags: ['sample'], authors: ['writer'] }, pageSize: 1 }
      expect(await tools.executeAsync(detailed)).toMatchObject({ total: 2, items: [{ ref: { resourceId: 'same' } }] })
      const prepare = vi.spyOn(db, 'prepare')
      expect(await tools.executeAsync({ ...detailed, page: 2 })).toMatchObject({
        total: 2, items: [{ ref: { resourceId: 'second' } }],
      })
      expect(prepare.mock.calls.some(([sql]) => String(sql).includes('ORDER BY id LIMIT'))).toBe(false)
      prepare.mockRestore()
    } finally {
      db.close()
    }
  })

  it('invalidates on external writes, rollback, and connection and library changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'myhub-PRIVATE_CANARY_7429-'))
    const filename = join(dir, 'a.db')
    const a = setup(filename)
    const writer = new Database(filename)
    const c = setup(':memory:', otherId)
    const reopen = new Database(filename)
    try {
      let current = a
      put(a, 'same', { name: canary })
      put(c, 'same', { name: 'other' })
      const tools = createCatalogTools({
        libraryId, scope: 'public', assertCurrent() {},
        withDatabase: fn => fn(a), withQueryDatabase: fn => fn(current),
      })
      expect(tools.execute(statistics)).toMatchObject({ total: 1 })
      put(writer, 'external', { name: canary })
      expect(await tools.executeAsync(statistics)).toMatchObject({ total: 2 })
      expect(() => a.transaction(() => {
        put(a, 'uncommitted', { name: canary })
        expect(tools.execute(statistics)).toMatchObject({ total: 3 })
        throw new Error('rollback')
      })()).toThrow('rollback')
      expect(await tools.executeAsync(statistics)).toMatchObject({ total: 2 })
      current = c
      expect(tools.execute(query)).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
      current = reopen
      expect(await tools.executeAsync(statistics)).toMatchObject({ total: 2 })
      put(reopen, 'committed', { name: canary })
      expect(tools.execute(statistics)).toMatchObject({ total: 3 })
    } finally {
      for (const db of [reopen, c, writer, a]) db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads normal ordinary batches without allocating raw key buffers', async () => {
    const db = setup()
    try {
      const ids = Array.from({ length: 140 }, (_, index) => 'a' + String(index).padStart(3, '0'))
      ids.push('z', 'é', '中文', '😀')
      for (const id of ids) put(db, id, { name: canary })
      const prepare = db.prepare.bind(db)
      let scanned = 0
      let rowBuffers = 0
      vi.spyOn(db, 'prepare').mockImplementation(sql => {
        const statement = prepare(sql)
        if (String(sql).includes('ORDER BY id LIMIT')) {
          const all = statement.all.bind(statement)
          vi.spyOn(statement, 'all').mockImplementation((...args) => {
            const rows = all(...args)
            scanned += rows.length
            for (const row of rows) rowBuffers += Object.values(row).filter(Buffer.isBuffer).length
            return rows
          })
        }
        return statement
      })
      const tools = createCatalogTools({ libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(db) })
      expect(await tools.executeAsync({ ...query, page: 2, pageSize: 100 })).toMatchObject({
        ok: true, total: ids.length, items: ids.slice(100).map(resourceId => ({ ref: { resourceId } })),
      })
      expect(scanned).toBe(ids.length)
      expect(rowBuffers).toBe(0)
    } finally {
      db.close()
    }
  })

  it('continues past invalid ID bytes at a batch boundary and hydrates the original text key', async () => {
    const db = setup()
    try {
      for (let index = 0; index < 63; index++) put(db, 'a' + String(index).padStart(2, '0'), { name: canary })
      db.prepare("INSERT INTO novel VALUES (CAST(x'62ff' AS TEXT), ?, NULL)").run(JSON.stringify({ name: canary }))
      put(db, 'c', { name: canary })
      const insertBlob = db.prepare('INSERT INTO novel VALUES (?, ?, NULL)')
      for (let index = 0; index < 70; index++) insertBlob.run(Buffer.from([index]), JSON.stringify({ name: canary }))
      const tools = createCatalogTools({ libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(db) })
      expect(await tools.executeAsync({ ...query, pageSize: 1, page: 64 })).toMatchObject({
        ok: true, total: 65, items: [{ ref: { resourceId: 'b\ufffd' }, name: canary }],
      })
      expect(await tools.executeAsync({ ...query, pageSize: 1, page: 65 })).toMatchObject({
        ok: true, total: 65, items: [{ ref: { resourceId: 'c' } }],
      })
    } finally {
      db.close()
    }
  })

  it('rejects a WAL commit between slices and returns the new exact total on the next request', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'myhub-PRIVATE_CANARY_7429-'))
    const filename = join(dir, 'a.db')
    const writer = setup(filename)
    writer.pragma('journal_mode = WAL')
    const reader = new Database(filename, { readonly: true })
    try {
      const insert = writer.prepare("INSERT INTO novel VALUES (?, ?, NULL)")
      const data = JSON.stringify({ name: canary })
      writer.transaction(() => {
        for (let index = 0; index < 16000; index++) insert.run(String(index), data)
      })()
      const tools = createCatalogTools({ libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(reader) })
      const committed = new Promise<void>(resolve => setImmediate(() => {
        expect(reader.inTransaction).toBe(false)
        insert.run('external', data)
        resolve()
      }))
      const pending = tools.executeAsync(statistics)
      await committed
      expect(await pending).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
      expect(await tools.executeAsync(statistics)).toMatchObject({ ok: true, total: 16001 })
    } finally {
      reader.close()
      writer.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('orders private pages by canonical type and ID and excludes unknown and other-library rows', async () => {
    const db = new Database(':memory:')
    try {
      db.exec(`
        PRAGMA user_version=1;
        CREATE TABLE private_library (singleton INTEGER PRIMARY KEY, library_id TEXT);
        CREATE TABLE private_resources (id TEXT PRIMARY KEY, library_id TEXT, resource_type TEXT,
          classification TEXT, display_name TEXT, storage_mode TEXT, metadata_json TEXT, source_path TEXT);
      `)
      db.prepare('INSERT INTO private_library VALUES (1, ?)').run(libraryId)
      const insert = db.prepare("INSERT INTO private_resources VALUES (?, ?, ?, ?, ?, 'managed', '{}', '')")
      insert.run('a', libraryId, 'novel', 'adult', canary)
      insert.run('z', libraryId, 'audio', 'general', canary)
      insert.run('b', libraryId, 'audio', 'general', canary)
      insert.run('hidden', libraryId, 'audio', 'unknown', canary)
      insert.run('other', otherId, 'audio', 'general', canary)
      const tools = createCatalogTools({ libraryId, scope: 'private', assertCurrent() {}, withDatabase: fn => fn(db) })
      expect(await tools.executeAsync({ ...query, pageSize: 3 })).toMatchObject({
        ok: true, total: 3, items: [
          { ref: { resourceType: 'audio', resourceId: 'b' } },
          { ref: { resourceType: 'audio', resourceId: 'z' } },
          { ref: { resourceType: 'novel', resourceId: 'a' } },
        ],
      })
      expect(await tools.executeAsync({ ...query, pageSize: 1, page: 2 })).toMatchObject({
        ok: true, total: 3, items: [{ ref: { resourceType: 'audio', resourceId: 'z' } }],
      })
    } finally {
      db.close()
    }
  })

  it('matches hydrated fields across predicates and skips unrelated progress lookups in the scan', async () => {
    const db = setup()
    try {
      db.exec(`
        CREATE TABLE catalog_interest (libraryId TEXT, resourceType TEXT, resourceId TEXT,
          position REAL, duration REAL, occurredAt INTEGER);
      `)
      const tagged = {
        name: { value: 'ＣＡＮＡＲＹ sample' },
        tags: { value: [' Ｐｉｌｏｔ ', 'pilot', 'pilot', 2, 'C:/forbidden', ''] },
        author: { value: 'Ｗｒｉｔｅｒ' }, authors: ['Ｗｒｉｔｅｒ', '', 'https://forbidden.test'],
        seriesName: 'Series', filePath: 'C:/forbidden/sample.EPUB', sourceName: 'Local',
        addedDate: { value: '2026-02-30' }, progress: { value: 0 },
      }
      put(db, 'a', tagged)
      put(db, 'b', { ...tagged, name: 'C:/forbidden', title: 'Canary fallback' })
      put(db, 'c', { ...tagged, tags: ['other'], name: '', readProgress: 80 })
      put(db, 'd', { title: 'plain' })
      db.prepare('INSERT INTO catalog_interest VALUES (?, ?, ?, ?, ?, ?)').run(libraryId, 'novel', 'a', 3, 4, 1)
      const tools = createCatalogTools({ libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(db) })
      const { compileFilters, validateFilters } = require('../../electron/database/catalog-filters')
      const all = tools.execute(query).items
      expect(all[0]).toMatchObject({
        name: 'ＣＡＮＡＲＹ sample', tags: ['Ｐｉｌｏｔ', 'pilot'], authors: ['Ｗｒｉｔｅｒ'],
        format: 'epub', source: 'Local', date: '2026-04-17', progress: 75,
      })
      expect(all[1]).toMatchObject({ name: 'Canary fallback', progress: 0 })
      expect(all[3]).toMatchObject({ name: 'plain', tags: [], progress: null })
      const filters = [
        { keyword: 'canary', includeTags: ['PILOT'], excludeTags: ['other'], authors: ['writer'], series: ['series'], formats: ['epub'], sources: ['local'] },
        { keyword: 'forbidden' },
        { keyword: '', includeTags: [], authors: [] },
        { progressMin: 0, progressMax: 0 },
        { progressMin: 75, dateFrom: '2026-04-17', dateTo: '2026-04-17' },
        { resourceTypes: ['audio'], keyword: 'canary' },
      ]
      for (const filter of filters) {
        const expected = all.filter(item => compileFilters(validateFilters(filter))(item))
        expect(await tools.executeAsync({ ...query, filters: filter })).toMatchObject({
          total: expected.length,
          items: expected,
        })
        expect(await tools.executeAsync({ ...statistics, filters: filter })).toEqual({
          ok: true, total: expected.length, favorites: 0,
          byType: expected.length ? { novel: expected.length } : {},
          byAvailability: expected.length ? { unchecked: expected.length } : {},
        })
      }

      const prepare = db.prepare.bind(db)
      let progressReads = 0
      vi.spyOn(db, 'prepare').mockImplementation(sql => {
        const statement = prepare(sql)
        if (String(sql).includes('SELECT position, duration FROM main.catalog_interest')) {
          const get = statement.get.bind(statement)
          vi.spyOn(statement, 'get').mockImplementation((...args) => {
            progressReads += 1
            return get(...args)
          })
        }
        return statement
      })
      expect(await tools.executeAsync({
        ...query, filters: { includeTags: ['pilot'], keyword: 'canary' }, pageSize: 1,
      })).toMatchObject({ total: 2, items: [all[0]] })
      expect(progressReads).toBe(1)
    } finally {
      db.close()
    }
  })

  it('preserves migration lock errors through the production ordinary read connection', async () => {
    const { createCatalogQueryConnection } = require('../../electron/services/catalog-query-connection')
    const { assertOrdinaryTransferClear } = require('../../electron/private/library-transfer')
    const dir = mkdtempSync(join(tmpdir(), 'myhub-PRIVATE_CANARY_7429-'))
    const filename = join(dir, 'a.db')
    const writer = setup(filename)
    const connections: InstanceType<typeof Database>[] = []
    const host = createCatalogQueryConnection({
      Database: class extends Database {
        constructor(path: string, options: object) {
          super(path, options)
          connections.push(this)
        }
      },
      databasePath: filename,
      assertCurrent() {},
      validateDatabase(db) {
        expect(db.inTransaction).toBe(true)
        assertOrdinaryTransferClear(db)
      },
    })
    try {
      put(writer, 'first', { name: canary })
      const tools = createCatalogTools({
        libraryId, scope: 'public', assertCurrent() {},
        withDatabase: fn => fn(writer), withQueryDatabase: host.withQueryDatabase,
      })
      expect(tools.execute(query)).toMatchObject({ ok: true, total: 1 })
      writer.exec("CREATE TABLE ordinary_transfer_lock (singleton, operation, active); INSERT INTO ordinary_transfer_lock VALUES (1, 'fixture', 1)")
      expect.soft(tools.execute(query)).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
      expect(connections[0].open).toBe(false)
      expect.soft(await tools.executeAsync(statistics)).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
      expect(connections[1].open).toBe(false)
      writer.exec('DELETE FROM ordinary_transfer_lock')
      expect(await tools.executeAsync(query)).toMatchObject({ ok: true, total: 1 })
      expect(connections[2].open).toBe(true)
    } finally {
      host.disposeQueryDatabase()
      writer.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('gives scan work a bounded slice budget after slow authorization checks', async () => {
    const db = setup()
    let virtualMs = 0
    let checks = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => virtualMs++)
    try {
      const insert = db.prepare("INSERT INTO novel VALUES (?, ?, NULL)")
      const data = JSON.stringify({ name: canary })
      db.transaction(() => {
        for (let index = 0; index < 1024; index++) insert.run(String(index), data)
      })()
      const tools = createCatalogTools({
        libraryId, scope: 'public', assertCurrent() {}, withDatabase: fn => fn(db),
        withQueryDatabase: fn => fn(db, () => {
          expect(db.inTransaction).toBe(true)
          checks += 1
          virtualMs += 16
        }),
      })
      const pending = tools.executeAsync(statistics)
      await new Promise<void>(resolve => setImmediate(() => {
        expect(db.inTransaction).toBe(false)
        resolve()
      }))
      expect(await pending).toMatchObject({ ok: true, total: 1024 })
      // Includes the final validation transaction. A single oversized slice
      // only checks twice. Starving the budget checks once for every batch.
      expect(checks).toBeGreaterThan(2)
      expect(checks).toBeLessThan(8)
    } finally {
      clock.mockRestore()
      db.close()
    }
  })

  it.each(['dispose', 'schema', 'authorization'])('yields without a transaction and rejects late %s changes', async change => {
    const db = setup()
    try {
      const insert = db.prepare("INSERT INTO novel VALUES (?, ?, '2026-04-17')")
      db.transaction(() => {
        for (let index = 0; index < 16000; index += 1) insert.run(String(index), JSON.stringify({ name: canary }))
      })()
      let authorized = true
      const tools = createCatalogTools({
        libraryId, scope: 'public', withDatabase: fn => fn(db),
        assertCurrent() { if (!authorized) throw new Error('revoked') },
      })
      let delivered = false
      const pending = tools.executeAsync(query).then(result => { delivered = true; return result })
      await new Promise<void>(resolve => setImmediate(() => {
        expect(delivered).toBe(false)
        expect(db.inTransaction).toBe(false)
        if (change === 'dispose') tools.dispose()
        if (change === 'authorization') authorized = false
        if (change === 'schema') db.exec('CREATE TABLE synthetic (id TEXT)')
        resolve()
      }))
      expect(await pending).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
    } finally {
      db.close()
    }
  })
})
