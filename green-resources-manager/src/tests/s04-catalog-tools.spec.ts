// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { MIGRATIONS } = require('../../electron/database/migrations')
const { ensureLibraryPolicySchema } = require('../../electron/database/library-policy-repository')
const { PRIVATE_RESOURCES_SCHEMA } = require('../../electron/private/private-import')

function ordinary(filename: string) {
  const db = new Database(filename)
  for (const migration of MIGRATIONS) {
    db.transaction(() => {
      migration.up(db)
      db.pragma('user_version = ' + migration.version)
    })()
  }
  const { libraryId } = ensureLibraryPolicySchema(db)
  return { db, libraryId }
}

function insert(db: Database.Database, table: string, id: string, data: object) {
  db.prepare('INSERT INTO "' + table + '" (id,jsonData,timestamp,version) VALUES (?,?,?,?)')
    .run(id, JSON.stringify(data), '2026-04-17T08:00:00Z', 'legacy')
}

describe('S04 catalog scope', () => {
  it('rejects other libraries and stale generations and retains ordinary v8 row and tag semantics', async () => {
    const { createCatalogTools } = require('../../electron/database/catalog-tools')
    const facets = require('../../electron/database/facet-index-repository')
    const sqlite = require('../../electron/database/sqlite')
    const { scraperDbApplyToResource } = require('../../electron/database/scraper-db')
    const { ensurePlaybackSchema } = require('../../electron/database/media-playback')
    const { createCatalogInterests } = require('../../electron/services/catalog-interests')
    const temp = mkdtempSync(join(tmpdir(), 'myhub-s04-catalog-'))
    const a = ordinary(join(temp, 'a.db'))
    const c = ordinary(join(temp, 'c.db'))
    try {
      const ref = { libraryId: a.libraryId, resourceType: 'novel', resourceId: 'same' }
      const audioRef = { ...ref, resourceType: 'audioFolder' }
      insert(a.db, 'novel', 'same', { name: 'First', tags: ['Keep'], rating: 4, custom: { field: 7 },
        author: 'Author', series: 'Series', format: 'EPUB', source: 'Local', progress: 50 })
      insert(a.db, 'audio', 'same', { name: 'Second', resourceType: { value: 'audioFolder' },
        tags: { value: ['Keep'], imported: true } })
      insert(a.db, 'novel', 'hidden', { name: 'Hidden', contentRating: { value: 'unknown' } })
      insert(c.db, 'novel', 'same', { name: 'Other' })
      expect(facets.ensure(a.db).ok).toBe(true)
      let current = a.db
      let active = true
      const { execute } = createCatalogTools({
        libraryId: a.libraryId, scope: 'public',
        withDatabase: fn => fn(current),
        assertCurrent: () => { if (!active) throw new Error('stale') },
      })
      const call = input => execute({ libraryId: a.libraryId, ...input })
      expect(call({ action: 'query', page: 2, pageSize: 1 })).toMatchObject({ ok: true, total: 2, items: [{ ref }] })
      const filters = { keyword: 'first', includeTags: ['keep'], excludeTags: ['ignore'], authors: ['author'],
        series: ['series'], formats: ['epub'], sources: ['local'], dateFrom: '2026-04-17', dateTo: '2026-04-17',
        progressMin: 10, progressMax: 75, availability: ['unchecked'] }
      expect(call({ action: 'query', filters })).toMatchObject({ ok: true, total: 1, items: [{ ref }] })
      const saved = call({ action: 'saveFilter', name: 'One', filters })
      expect(saved.ok).toBe(true)
      expect(call({ action: 'savedFilters' })).toMatchObject({ ok: true, items: [saved.filter] })
      expect(call({ action: 'deleteFilter', filterId: saved.filter.id })).toMatchObject({ ok: true })
      expect(call({ action: 'batchTags', refs: [ref, { ...audioRef, libraryId: c.libraryId }], removeTags: ['keep'] }).ok).toBe(false)
      expect(call({ action: 'query', filters }).total).toBe(1)
      expect(call({ action: 'batchTags', refs: [ref, audioRef], addTags: ['New'], removeTags: ['keep'] })).toMatchObject({ ok: true, changed: 2 })
      expect(a.db.prepare('SELECT resourceType,tagCanonical FROM resource_tags ORDER BY resourceType').all())
        .toEqual([{ resourceType: 'audioFolder', tagCanonical: 'new' }, { resourceType: 'novel', tagCanonical: 'new' }])
      const row = a.db.prepare("SELECT jsonData,timestamp,version FROM novel WHERE id='same'").get()
      expect(row).toMatchObject({ version: 'legacy', timestamp: '2026-04-17T08:00:00Z' })
      const stored = JSON.parse(row.jsonData)
      expect(stored).toMatchObject({ tags: ['New'], rating: 4, custom: { field: 7 } })
      expect(stored).not.toHaveProperty('resourceType')
      const audioStored = JSON.parse(a.db.prepare("SELECT jsonData FROM audio WHERE id='same'").pluck().get())
      expect(audioStored).toMatchObject({ resourceType: { value: 'audioFolder' }, tags: { value: ['New'], imported: true } })
      expect(facets.queryResources(a.db, {
        include: [{ kind: 'tag', value: 'new' }],
      }, { disguise: false }).items.some(item => item.id === 'same')).toBe(true)
      expect(call({ action: 'setLock', ref, field: 'author', locked: true })).toMatchObject({ ok: true })
      sqlite.__setTestDbPath(join(temp, 'a.db'))
      expect(await sqlite.saveResourceToTable('audioFolder', {
        id: 'wrapped-rejected', resourceType: { value: 'audioFolder' }, name: 'Wrapped',
      })).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
      expect(a.db.prepare("SELECT 1 FROM audio WHERE id='wrapped-rejected'").get()).toBeUndefined()
      expect(await sqlite.saveResourceToTable('novel', { id: 'same', ...stored, author: 'Overwrite', name: 'Updated' }))
        .toMatchObject({ ok: true })
      expect(JSON.parse(a.db.prepare("SELECT jsonData FROM novel WHERE id='same'").pluck().get()))
        .toMatchObject({ author: 'Author', name: 'Updated' })
      expect(call({ action: 'setLock', ref, field: 'description', locked: true })).toMatchObject({ ok: true })
      expect(await scraperDbApplyToResource('novel', 'same', JSON.stringify({ description: 'Locked', summary: 'Allowed' })))
        .toMatchObject({ ok: true, filledFields: ['summary'] })
      expect(JSON.parse(a.db.prepare("SELECT jsonData FROM novel WHERE id='same'").pluck().get()))
        .toMatchObject({ summary: 'Allowed' })
      expect(JSON.parse(a.db.prepare("SELECT jsonData FROM novel WHERE id='same'").pluck().get()))
        .not.toHaveProperty('description')
      expect(call({ action: 'setLock', ref, field: 'tags', locked: true })).toMatchObject({ ok: true })
      expect(call({ action: 'batchTags', refs: [audioRef, ref], addTags: ['Abort'] })).toEqual({ ok: false, code: 'FIELD_LOCKED' })
      expect(call({ action: 'query', filters: { includeTags: ['abort'] } }).total).toBe(0)
      ensurePlaybackSchema(a.db)
      insert(a.db, 'video', 'same', { name: 'Movie', resourcePath: 'C:/fixtures/video.mp4' })
      a.db.prepare("INSERT INTO media_playback_state VALUES ('video','same',?,2,5,0,100,1)").run('n'.repeat(22))
      const interests = createCatalogInterests({ libraryId: a.libraryId, scope: 'public',
        withDatabase: fn => fn(a.db), assertCurrent() {} })
      expect(() => interests.execute({ action: 'recordProgress', libraryId: a.libraryId, ref, position: 9, duration: 10 }))
        .toThrow(expect.objectContaining({ code: 'CATALOG_INVALID_INPUT' }))
      a.db.exec(`
        CREATE TABLE catalog_interest (
          libraryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
          position REAL, duration REAL, occurredAt INTEGER,
          activityCount INTEGER NOT NULL DEFAULT 0, feedback INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (libraryId, resourceType, resourceId)
        )
      `)
      a.db.prepare(`
        INSERT INTO catalog_interest (libraryId, resourceType, resourceId, position, duration, occurredAt, activityCount)
        VALUES (?, ?, ?, 9, 10, ?, 1)
      `).run(a.libraryId, ref.resourceType, ref.resourceId, Date.UTC(2026, 3, 17))
      expect(call({ action: 'query', filters: { progressMin: 39, progressMax: 41 } })).toMatchObject({
        total: 1, items: [{ ref: { ...ref, resourceType: 'video' }, progress: 40 }],
      })
      expect(call({ action: 'query', filters: { progressMin: 89, progressMax: 91 } })).toMatchObject({
        total: 1, items: [{ ref, progress: 90 }],
      })
      const syntheticVideo = join(temp, 'synthetic.mp4')
      writeFileSync(syntheticVideo, 'fixture')
      const videoRef = { ...ref, resourceType: 'video' }
      a.db.prepare("UPDATE video SET jsonData = ? WHERE id = 'same'")
        .run(JSON.stringify({ name: 'Movie', resourcePath: syntheticVideo }))
      const { createCatalogHealth } = require('../../electron/services/catalog-health')
      const health = createCatalogHealth({ libraryId: a.libraryId, scope: 'public',
        withDatabase: fn => fn(a.db), evaluateSource: candidate => candidate === syntheticVideo })
      expect(await health.health({ refs: [videoRef] }, () => {})).toMatchObject({
        items: [{ ...videoRef, status: 'available' }],
      })
      expect(call({ action: 'query', filters: { availability: ['available'] } })).toMatchObject({
        total: 1, items: [{ ref: videoRef, availability: 'available' }],
      })
      a.db.prepare("UPDATE video SET jsonData = ? WHERE id = 'same'")
        .run(JSON.stringify({ name: 'Movie', resourcePath: join(temp, 'moved.mp4') }))
      expect(call({ action: 'query', filters: { availability: ['available'] } }).total).toBe(0)
      expect(call({ action: 'query', filters: { sources: ['https://user:secret@example.test'] } }).ok).toBe(false)
      a.db.prepare("UPDATE library_policy SET reviewState = 'pending'").run()
      expect(call({ action: 'query' })).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
      a.db.prepare("UPDATE library_policy SET reviewState = 'completed'").run()
      current = c.db
      expect(call({ action: 'query' })).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
      active = false
      expect(call({ action: 'query' })).toEqual({ ok: false, code: 'PROFILE_CHANGED' })
      expect(a.db.pragma('user_version', { simple: true })).toBe(8)
    } finally {
      sqlite.__resetTestDbPath()
      a.db.close()
      c.db.close()
      rmSync(temp, { recursive: true })
    }
  })

  it('counts only authorized and well-formed rows across page boundaries and simple filters', () => {
    const { createCatalogTools } = require('../../electron/database/catalog-tools')
    const { db, libraryId } = ordinary(':memory:')
    try {
      const common = { isFavorite: { value: 1 }, tags: ['Keep'], authors: ['Writer'] }
      insert(db, 'audio', '01', { ...common, resourceType: { value: 'audioFolder' } })
      db.prepare('INSERT INTO audio (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)').run('02', '{', '', 'legacy')
      insert(db, 'audio', '03', { ...common, resourceType: 'novel' })
      insert(db, 'audio', '04', { ...common, libraryPolicy: { value: { contentRating: { value: 'unknown' } } } })
      insert(db, 'audio', '05', { ...common, resourceType: { value: '' } })
      insert(db, 'novel', '01', { ...common, contentRating: { value: 'general' }, progress: { value: 70 } })
      insert(db, 'novel', '02', { ...common, policy: { libraryId: { value: randomUUID() } } })
      insert(db, 'novel', '03', { isFavorite: 'true' })
      insert(db, 'novel', '04', { ...common, private: { value: true } })
      const { execute } = createCatalogTools({
        libraryId, scope: 'public', withDatabase: fn => fn(db), assertCurrent() {},
      })
      const query = (page: number, filters = {}) => execute({ action: 'query', libraryId, page, pageSize: 1, filters })
      const item = (resourceType: string, resourceId: string) => ({ ref: { libraryId, resourceType, resourceId } })
      expect(query(1, { keyword: '', includeTags: [], authors: [] }))
        .toMatchObject({ ok: true, total: 4, items: [item('audioFolder', '01')] })
      expect(query(2)).toMatchObject({ ok: true, total: 4, items: [item('audio', '05')] })
      const filters = { resourceTypes: ['novel', 'audioFolder'], favorite: true, availability: ['unchecked'] }
      expect(query(2, filters)).toMatchObject({ ok: true, total: 2, items: [{
        ...item('novel', '01'), classification: 'general', tags: ['Keep'], authors: ['Writer'], favorite: true,
      }] })
      expect(query(3, filters)).toEqual({ ok: true, total: 2, page: 3, pageSize: 1, items: [] })
      expect(query(1, { favorite: false })).toMatchObject({ ok: true, total: 1, items: [item('novel', '03')] })
      expect(query(1, { progressMin: 50 })).toMatchObject({ ok: true, total: 1, items: [item('novel', '01')] })
      expect(query(1, { progressMax: 50 })).toMatchObject({ ok: true, total: 0, items: [] })
      expect(execute({ action: 'statistics', libraryId, filters })).toEqual({
        ok: true, total: 2, favorites: 2, byType: { audioFolder: 1, novel: 1 }, byAvailability: { unchecked: 2 },
      })
    } finally {
      db.close()
    }
  })

  it.runIf(process.platform === 'win32' && process.arch === 'x64')(
    'uses the production private table, omits unknowns and keeps metadata and favorites in the encrypted store', async () => {
    const { createCatalogTools } = require('../../electron/database/catalog-tools')
    const { createPrivateStore } = require('../../electron/private/library-store')
    const temp = mkdtempSync(join(tmpdir(), 'myhub-s04-private-catalog-'))
    const store = createPrivateStore({ root: temp, safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (envelope: string) => Buffer.from(envelope),
      decryptString: (envelope: Buffer) => envelope.toString(),
    } })
    try {
      const password = 'Synthetic password 2026!'
      await store.enable({ password, adultConfirmed: true })
      const { libraryId } = await store.unlock({ password })
      const foreign = randomUUID()
      store.withDatabase(db => {
        db.exec(PRIVATE_RESOURCES_SCHEMA)
        const add = db.prepare('INSERT INTO private_resources VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        add.run('same', libraryId, 'C:/fixtures/PRIVATE_CANARY_7429', 'source-a', 'PRIVATE_CANARY_7429', 'novel',
          'adult', 'reference', null, 0, JSON.stringify({
            transferVersion: 1, ordinaryLibraryId: foreign, rating: 3, source: 'https://secret:password@example.test',
            projection: { novel: { rows: [{ id: 'same', jsonData: JSON.stringify({
              tags: { value: ['Old', 'Retain'] }, isFavorite: true, author: 'PRIVATE_CANARY_7429',
            }) }] } },
          }))
        add.run('unknown', libraryId, 'C:/fixtures/unknown', 'source-b', 'Unknown', 'novel',
          'unknown', 'reference', null, 0, '{}')
        add.run('foreign', foreign, 'C:/fixtures/foreign', 'source-c', 'Foreign', 'novel',
          'adult', 'reference', null, 0, '{}')
      })
      const { execute, executeAsync } = createCatalogTools({
        withDatabase: store.withDatabase, libraryId, scope: 'private', assertCurrent() {},
      })
      const call = input => execute({ libraryId, ...input })
      const ref = { libraryId, resourceType: 'novel', resourceId: 'same' }
      const result = call({ action: 'query' })
      expect(result).toMatchObject({ ok: true, total: 1, items: [{ ref, name: 'PRIVATE_CANARY_7429',
        classification: 'adult', favorite: true, authors: ['PRIVATE_CANARY_7429'], tags: ['Old', 'Retain'] }] })
      expect(JSON.stringify(result)).not.toMatch(/fixtures|secret|password|source-a/)
      expect(call({ action: 'favorite', ref: { ...ref, resourceId: 'unknown' }, favorite: true }).ok).toBe(false)
      expect(call({ action: 'favorite', ref, favorite: true })).toMatchObject({ ok: true })
      expect(call({ action: 'batchTags', refs: [ref], addTags: ['New'], removeTags: ['old'] })).toMatchObject({ ok: true, changed: 1 })
      expect(call({ action: 'statistics' })).toMatchObject({ ok: true, total: 1, favorites: 1, byType: { novel: 1 } })
      expect(store.withDatabase(db => JSON.parse(db.prepare("SELECT metadata_json FROM private_resources WHERE id='same'").pluck().get())))
        .toMatchObject({ transferVersion: 1, rating: 3, tags: ['Retain', 'New'], isFavorite: true })
      store.withDatabase(db => {
        db.exec("CREATE TABLE private_transfer_journal (phase TEXT NOT NULL); INSERT INTO private_transfer_journal VALUES ('intent')")
      })
      expect(await executeAsync({ libraryId, action: 'query' })).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
      expect(call({ action: 'statistics' })).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
      store.withDatabase(db => db.exec("UPDATE private_transfer_journal SET phase = 'done'"))
      expect(await executeAsync({ libraryId, action: 'statistics' })).toMatchObject({ ok: true, total: 1 })
      const unexpected = createCatalogTools({
        withDatabase: store.withDatabase, libraryId, scope: 'private', assertCurrent() {},
        withQueryDatabase: fn => store.withDatabase(db => fn(db, () => {
          throw new Error('PRIVATE_CANARY_7429')
        })),
      })
      expect(await unexpected.executeAsync({ libraryId, action: 'query' }))
        .toEqual({ ok: false, code: 'PRIVATE_STORAGE_ERROR' })
      store.close()
      expect(call({ action: 'query' })).toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
      expect(readFileSync(join(temp, 'vault', 'private.db')).includes(Buffer.from('PRIVATE_CANARY_7429'))).toBe(false)
    } finally {
      store.close()
      rmSync(temp, { recursive: true })
    }
  })
})
