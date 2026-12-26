/** @vitest-environment node */
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createCatalogSessionController } = require('../../electron/services/catalog-session')
const { compileFilters, validateFilters } = require('../../electron/database/catalog-filters')
const libraryId = 'a0000000-0000-0000-0000-000000000001'

function fixture() {
  const db = new Database(':memory:')
  db.exec(`
    PRAGMA user_version=8;
    CREATE TABLE media_playback_library (singleton INTEGER PRIMARY KEY, libraryId TEXT);
    CREATE TABLE library_policy (singleton INTEGER PRIMARY KEY, reviewState TEXT);
    INSERT INTO library_policy VALUES (1, 'completed');
    CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT);
    CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT);
    CREATE TABLE catalog_resource_health (library_id TEXT, resource_type TEXT, resource_id TEXT, status TEXT, source_path TEXT);
  `)
  db.prepare('INSERT INTO media_playback_library VALUES (1, ?)').run(libraryId)
  const novel = db.prepare('INSERT INTO novel VALUES (?, ?, NULL)')
  const audio = db.prepare('INSERT INTO audio VALUES (?, ?, NULL)')
  const health = db.prepare('INSERT INTO catalog_resource_health VALUES (?, ?, ?, ?, ?)')
  const labelled = { name: 'Ｏrbital', tags: ['Ａlpha'], artist: 'Signal', isFavorite: { value: 1 }, filePath: 'synthetic.mp3' }
  db.transaction(() => {
    for (let n = 0; n < 130; n++) novel.run(String(n), JSON.stringify(labelled))
    audio.run('001', JSON.stringify(labelled))
    audio.run('002', JSON.stringify({ ...labelled, resourceType: 'audioFolder', tags: ['Alpha'] }))
    audio.run('003', JSON.stringify({ ...labelled, tags: ['Alpha', 'Blocked'], resourceType: { value: 'audio' } }))
    audio.run('004', JSON.stringify({ ...labelled, policy: { scope: 'private' } }))
    audio.run('005', '{')
    audio.run('006', JSON.stringify({ ...labelled, resourceType: 'novel' }))
    audio.run('007', JSON.stringify({ ...labelled, tags: ['Alpha', 'token=hidden'] }))
    for (const id of ['001', '002', '003', '004', '005', '006', '007']) {
      health.run(libraryId, 'audio', id, 'available', 'synthetic.mp3')
    }
  })()
  const owner = {}
  const catalog = createCatalogSessionController({
    resolve(frame: object) {
      if (frame === owner) return {
        scope: 'public', libraryId, assertCurrent() {},
        withDatabase(operation: (connection: typeof db) => unknown) { return operation(db) },
        monitor: { chooseDirectory: async () => null },
      }
    },
  })
  return {
    db,
    async open() {
      const { sessionId } = await catalog.request(owner, { action: 'session' })
      return (input: Record<string, unknown> = {}) => catalog.request(owner, { action: 'query', libraryId, sessionId, ...input })
    },
    close() { catalog.dispose(); db.close() },
  }
}

const complex = { keyword: 'orbital signal', includeTags: ['alpha'], excludeTags: ['BLOCKED'],
  resourceTypes: ['audio'], favorite: true, availability: ['available'] }

it.each([
  [{ resourceTypes: ['audio', 'audioFolder'], keyword: 'orbital' }, 4, '002'],
  [complex, 2, '007'],
])('uses a selective authorized group for the first detailed read and keeps physical order', async (filters, total, second) => {
  const item = fixture()
  try {
    const query = await item.open()
    expect(await query()).toMatchObject({ ok: true, total: 134 })
    const prepare = vi.spyOn(item.db, 'prepare')
    expect(await query({ filters, pageSize: 1, page: 2 })).toMatchObject({
      ok: true, total, items: [{ ref: { resourceId: second } }],
    })
    const sql = prepare.mock.calls.map(([statement]) => String(statement))
    expect(sql.filter(statement => statement.includes('ORDER BY id LIMIT'))).toEqual([])
    expect(sql.filter(statement => statement.includes('id IN ('))).toEqual([
      expect.stringContaining(total === 2 ? 'id IN (?,?)' : 'id IN (?,?,?,?)'),
    ])
  } finally {
    item.close()
  }
})

it('limits a cold typed query to compatible tables, while validating rows in a shared table', async () => {
  const item = fixture()
  try {
    const query = await item.open()
    const prepare = vi.spyOn(item.db, 'prepare')
    expect(await query({ filters: complex, pageSize: 1, page: 2 })).toMatchObject({
      ok: true, total: 2, items: [{ ref: { resourceId: '007', resourceType: 'audio' }, tags: ['Alpha'] }],
    })
    expect(prepare.mock.calls.map(([statement]) => String(statement)).filter(sql => sql.includes('FROM main."novel"'))).toEqual([])
    const excludingUnsafeText = { ...complex, keyword: 'hidden' }
    expect(await query({ filters: excludingUnsafeText })).toMatchObject({ ok: true, total: 0, items: [] })
  } finally {
    item.close()
  }
})

it('keeps full statistics after a cold typed lookup and discards stale authorized groups', async () => {
  const item = fixture()
  try {
    const query = await item.open()
    expect(await query({ filters: complex })).toMatchObject({ ok: true, total: 2 })
    expect(await query({ action: 'statistics' })).toMatchObject({
      ok: true, total: 134, favorites: 134, byType: { audio: 3, audioFolder: 1, novel: 130 },
    })
    expect(await query({ action: 'statistics', filters: complex })).toMatchObject({
      ok: true, total: 2, favorites: 2, byType: { audio: 2 }, byAvailability: { available: 2 },
    })
    item.db.prepare('UPDATE catalog_resource_health SET status = ? WHERE resource_id = ?').run('offline', '001')
    expect(await query({ action: 'statistics', filters: complex })).toMatchObject({
      ok: true, total: 1, favorites: 1, byType: { audio: 1 }, byAvailability: { available: 1 },
    })
  } finally {
    item.close()
  }
})

it('keeps a broad first detailed read on the sequential path', async () => {
  const item = fixture()
  try {
    const query = await item.open()
    expect(await query()).toMatchObject({ ok: true, total: 134 })
    const prepare = vi.spyOn(item.db, 'prepare')
    expect(await query({ filters: { favorite: true, includeTags: ['alpha'], keyword: 'orbital' } }))
      .toMatchObject({ ok: true, total: 134 })
    const sql = prepare.mock.calls.map(([statement]) => String(statement))
    expect(sql.some(statement => statement.includes('ORDER BY id LIMIT'))).toBe(true)
    expect(sql.some(statement => statement.includes('id IN ('))).toBe(false)
  } finally {
    item.close()
  }
})

it('uses only the name when it covers every keyword word and honors split-field matches', () => {
  const filters = validateFilters({ keyword: 'orbital signal' })
  const match = compileFilters(filters, true)
  const read = vi.fn((key: string, fields: Record<string, unknown>) => fields[key])
  const fields = { name: 'Ｏrbital Signal', tags: [], authors: ['Signal'] }
  expect(match({}, read, fields)).toBe(true)
  expect(read.mock.calls.map(([key]) => key)).toEqual(['name'])
  expect(match({}, read, { ...fields, name: 'Ｏrbital' })).toBe(true)
  expect(match({}, read, { ...fields, name: 'Ｏrbital', authors: ['Sig', 'nal'] })).toBe(false)
})
