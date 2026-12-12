// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const facets = require('../../electron/database/facet-index-repository')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { inspectOpenDatabase } = require('../../electron/services/database-restore-semantic-inspection')
const visible = { disguise: false }

function initialize(db: Database.Database) {
  for (const migration of MIGRATIONS) {
    db.transaction(() => {
      migration.up(db)
      db.pragma('user_version = ' + migration.version)
    })()
  }
}

function fixture(test: (db: Database.Database) => void) {
  const db = new Database(':memory:')
  try {
    initialize(db)
    test(db)
  } finally {
    db.close()
  }
}

function save(db: Database.Database, table: 'games' | 'audio' | 'manga', id: string, data: object) {
  db.prepare('INSERT OR REPLACE INTO "' + table + '"(id,jsonData,timestamp) VALUES (?,?,?)')
    .run(id, JSON.stringify(data), '2025-01-01')
}

describe('SQLite facets', () => {
  it('upgrades old dirty triggers at startup and accepts repeated novel saves through the native upsert', async () => {
    const tmp = createTempDir()
    const dbPath = join(tmp.path, 'facet-upgrade.db')
    const sqlite = require('../../electron/database/sqlite')
    const db = new Database(dbPath)
    sqlite.__setTestDbPath(dbPath)
    try {
      initialize(db)
      expect(facets.ensure(db).ok).toBe(true)
      db.exec(`
        UPDATE resource_facet_meta SET data='3' WHERE scope='system' AND kind='revision';
        DROP TRIGGER facet_dirty_novel_UPDATE;
        CREATE TRIGGER facet_dirty_novel_UPDATE AFTER UPDATE ON novel BEGIN
          INSERT OR IGNORE INTO resource_facet_meta (scope,kind,value,data)
          VALUES ('dirty','novel',OLD.id,''), ('dirty','novel',NEW.id,'');
        END;
      `)
      const novel = {
        id: 'facet-novel', resourceType: 'novel', resourcePath: 'synthetic.txt',
        name: 'Novel', tags: ['begin'],
      }
      expect(await sqlite.saveResourceToTable('novel', novel)).toEqual({ ok: true })
      expect(await sqlite.saveResourceToTable('novel', { ...novel, name: 'Before upgrade' }))
        .toMatchObject({ ok: false, code: 'DATABASE_ERROR' })

      expect((await sqlite.initializeDatabase()).ok).toBe(true)
      expect(db.pragma('user_version', { simple: true })).toBe(8)
      expect(await sqlite.saveResourceToTable('novel', { ...novel, visitedSessions: ['synthetic-visit'] }))
        .toEqual({ ok: true })
      expect(await sqlite.saveResourceToTable('novel', { ...novel, visitedSessions: ['synthetic-visit'], tags: ['after'] }))
        .toEqual({ ok: true })
      expect(await sqlite.getResourceById('novel', novel.id))
        .toMatchObject({ visitedSessions: ['synthetic-visit'], tags: ['after'] })
      expect(facets.refresh(db)).toEqual({ ok: true, refreshed: 1 })
      expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'after' }] }, visible))
        .toMatchObject({ items: [{ resourceId: novel.id }] })
    } finally {
      db.close()
      sqlite.__resetTestDbPath()
      tmp.cleanup()
    }
  })

  it('indexes structured and namespaced terms, deduplicates them and queries with AND and NOT', () => fixture(db => {
    save(db, 'games', 'a', { name: 'A', developers: [' Ａｌｉｃｅ ', 'Alice'], tags: ['Alice', '角色： Hero', 'cozy', 'Cozy'], series: 'Saga' })
    save(db, 'manga', 'a', { name: 'M', metadata: { author: 'Alice', series: 'Saga' }, tags: ['Cozy', 'spoiler'] })
    save(db, 'audio', 'c', { name: 'C', artist: 'Alice', tags: ['Other'] })
    db.prepare('INSERT INTO category_members VALUES (?,?,?,?)').run('custom-1', 'games', 'a', '2025-01-01')

    const people = facets.listSummary(db, { kind: 'creator' }, visible)
    expect(people).toMatchObject({ total: 1, items: [{ canonical: 'alice', resourceCount: 3,
      countsByType: { games: 1, manga: 1, audio: 1 } }] })
    expect(people.items[0].related).toEqual(expect.arrayContaining([
      expect.objectContaining({ canonical: 'saga', resourceCount: 2 }),
    ]))
    expect(facets.listSummary(db, { dimension: 'character' }, visible).items[0])
      .toMatchObject({ canonical: 'hero', resourceCount: 1 })
    const result = facets.queryResources(db, {
      include: [{ kind: 'creator', value: 'Alice' }, { kind: 'tag', value: 'cozy' }],
      exclude: [{ kind: 'tag', value: 'spoiler' }],
      categoryIds: ['custom-1'],
      keyword: 'SAGA',
    }, visible)
    expect(result).toMatchObject({ total: 1, items: [{ resourceType: 'games', resourceId: 'a' }] })
    expect(facets.queryResources(db, {
      include: [{ kind: 'creator', value: 'alice' }], sort: 'name', offset: 1, limit: 1,
    }, visible)).toMatchObject({ total: 3, items: [{ name: 'C' }] })
  }))

  it('refreshes dirty rows from transactional updates, direct tag writes and deletion', () => fixture(db => {
    save(db, 'games', 'a', { name: 'A', tags: ['before'] })
    save(db, 'games', 'b', { name: 'B', tags: ['before'] })
    expect(facets.ensure(db)).toEqual({ ok: true, refreshed: 2 })
    expect(facets.refresh(db)).toEqual({ ok: true, refreshed: 0 })
    expect(() => db.transaction(() => {
      save(db, 'games', 'a', { name: 'rolled back' })
      throw new Error('rollback')
    })()).toThrow('rollback')
    expect(facets.refresh(db).refreshed).toBe(0)
    save(db, 'games', 'a', { name: 'Changed', tags: ['after'] })
    expect(facets.refresh(db).refreshed).toBe(1)
    db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)').run('resource', 'games', 'a', 'Imported', 'imported')
    expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'imported' }] }, visible).total).toBe(1)
    db.prepare("UPDATE games SET jsonData=json_set(jsonData,'$.isFavorite',json('true')) WHERE id='a'").run()
    expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'imported' }] }, visible).total).toBe(1)
    save(db, 'games', 'a', { name: 'Changed', tags: ['after'], isFavorite: false })
    expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'imported' }] }, visible).total).toBe(1)
    save(db, 'games', 'a', { name: 'Changed', tags: ['direct'] })
    facets.rebuild(db)
    expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'imported' }] }, visible).total).toBe(0)
    db.prepare('DELETE FROM resource_tags WHERE tagCanonical=?').run('imported')
    expect(facets.queryResources(db, { include: [{ kind: 'tag', value: 'imported' }] }, visible).total).toBe(0)
    db.prepare('DELETE FROM games WHERE id=?').run('a')
    expect(facets.queryResources(db, { keyword: 'Changed' }, visible).total).toBe(0)
    expect(facets.queryResources(db, {}, visible).total).toBe(1)
  }))

  it('persists promotion and pin across rebuild and redacts source descriptors when disguised', () => fixture(db => {
    save(db, 'manga', 'a', { name: 'Private', tags: ['Saga'], series: 'Saga', isFavorite: 1, resourcePath: 'X:/media/a',
      coverPath: 'X:/media/cover', storageBinding: { relativePath: 'media/a' } })
    expect(facets.reclassify(db, { dimension: 'tag', canonical: 'Saga', targetDimension: 'series' })).toEqual({ ok: true })
    expect(facets.pin(db, { dimension: 'series', canonical: 'Saga', pinned: true })).toEqual({ ok: true })
    db.prepare("UPDATE resource_facet_meta SET customCoverPath=?,parentCanonical=?,aliasesJson=? WHERE scope='metadata'")
      .run('X:/custom', 'parent', '["alias"]')
    facets.rebuild(db)
    expect(facets.listSummary(db, { kind: 'tag' }, visible).total).toBe(0)
    expect(facets.listSummary(db, {}, visible)).toMatchObject({
      total: 1, items: [{ dimension: 'series', resourceCount: 1, pinned: true, dossierId: null,
        customCoverPath: 'X:/custom', parentCanonical: 'parent', sampleResources: [{
        isFavorite: true, resourcePath: 'X:/media/a', coverPath: 'X:/media/cover', storageBinding: { relativePath: 'media/a' },
      }] }],
    })
    expect(facets.listSummary(db, {}, { disguise: true })).toEqual({ ok: true, total: 0, items: [] })
    expect(facets.queryResources(db, {}, { disguise: true })).toEqual({
      ok: true, total: 1, items: [{ name: '••••', masked: true }],
    })
    expect(facets.queryResources(db, { keyword: 'Private' }).total).toBe(0)
    expect(facets.listSummary(db, { query: 'alias' }, visible).total).toBe(1)
    expect(facets.queryResources(db, { include: [{ dimension: 'tag', canonical: 'saga' }] }, visible).total).toBe(1)
    db.prepare("UPDATE manga SET jsonData=json_set(jsonData,'$.isFavorite',0) WHERE id='a'").run()
    expect(facets.queryResources(db, {}, visible).items[0].isFavorite).toBe(false)
  }))

  it('reads older group schemas, discovers the creator column later and queries folder metadata', () => fixture(db => {
    save(db, 'manga', 'leaf', { name: 'Leaf', tags: ['原作： Story'], creatorName: 'Member Author', coverPath: 'X:/cover' })
    db.prepare("INSERT INTO media_groups VALUES ('group','images','key','Group',0,'2025-01-01','2025-01-02')").run()
    db.prepare("INSERT INTO media_group_members VALUES ('g1','group','manga','leaf','main',0,'2025-01-01','2025-01-01')").run()
    db.prepare('INSERT INTO resource_folders(id,pageId,resourceType,jsonData) VALUES (?,?,?,?)')
      .run('leaf', 'images', 'manga', JSON.stringify({ name: 'Folder', metadata: { author: 'Mio' }, tags: ['主角: Hero'] }))
    expect(facets.listSummary(db, { dimension: 'series' }, visible)).toMatchObject({
      total: 1, items: [{ canonical: 'story', resourceCount: 2, sampleResources: expect.arrayContaining([
        expect.objectContaining({ entityKind: 'group', pageId: 'images', coverPath: 'X:/cover' }),
      ]) }],
    })
    expect(facets.queryResources(db, { include: [{ dimension: 'creator', canonical: 'mio' }] }, visible))
      .toMatchObject({ total: 1, items: [{ entityKind: 'folder', resourceId: 'leaf' }] })
    db.exec("ALTER TABLE media_groups ADD COLUMN creatorName TEXT NOT NULL DEFAULT ''")
    db.prepare("UPDATE media_groups SET creatorName='Group Author' WHERE id='group'").run()
    expect(facets.listSummary(db, { dimension: 'creator', query: 'group author' }, visible))
      .toMatchObject({ total: 1, items: [{ canonical: 'group author', resourceCount: 1,
        sampleResources: [{ entityKind: 'group', creatorName: 'Group Author' }] }] })
    db.prepare("DELETE FROM media_group_members WHERE groupId='group'").run()
    expect(facets.listSummary(db, { dimension: 'series' }, visible).items[0].resourceCount).toBe(1)
  }))

  it('folds Unicode case and compatibility punctuation in both searches while keeping canonical identity', () => fixture(db => {
    save(db, 'games', 'a', { name: 'A', developers: ['Éva（音楽）'],
      actors: [{ name: 'Min', avatar: 'private-actor-avatar' }],
      creator: { value: { name: { value: 'Rin' }, avatar: 'private-creator-avatar' } },
    })
    expect(facets.listSummary(db, { dimension: 'creator', query: 'éVA(音楽)' }, visible)).toMatchObject({
      total: 1, items: [{ canonical: 'Éva(音楽)', display: 'Éva（音楽）' }],
    })
    expect(facets.queryResources(db, { keyword: 'éVA(音楽)' }, visible)).toMatchObject({
      total: 1, items: [{ resourceId: 'a' }],
    })
    const result = facets.queryResources(db, { include: [
      { dimension: 'character', canonical: 'min' }, { dimension: 'creator', canonical: 'rin' },
    ] }, visible)
    expect(result).toMatchObject({ total: 1, items: [{ actors: ['Min'], creator: 'Rin' }] })
    expect(JSON.stringify(result)).not.toContain('private-')
  }))

  it('prioritizes character and series relationships when many common terms co-occur', () => fixture(db => {
    save(db, 'games', 'a', { series: 'Saga', characters: ['Hero'], developers: ['A', 'B', 'C', 'D', 'E', 'F'],
      tags: ['1', '2', '3', '4', '5', '6'] })
    expect(facets.listSummary(db, { dimension: 'series' }, visible).items[0].related).toEqual([
      expect.objectContaining({ dimension: 'character', canonical: 'hero' }),
    ])
    expect(facets.listSummary(db, { dimension: 'character' }, visible).items[0].related[0])
      .toMatchObject({ dimension: 'series', canonical: 'saga' })
  }))

  it('refuses operations on v7 without creating optional tables, indexes or triggers', () => {
    const db = new Database(':memory:')
    try {
      db.pragma('user_version = 7')
      const expected = { ok: false, code: 'UNSUPPORTED_SCHEMA' }
      expect(facets.ensureFacetSchema(db)).toEqual(expected)
      expect(facets.rebuild(db)).toEqual(expected)
      expect(facets.listSummary(db, {}, visible)).toEqual(expected)
      expect(facets.queryResources(db, {}, visible)).toEqual(expected)
      expect(facets.pin(db, { dimension: 'tag', canonical: 'term', pinned: true })).toEqual(expected)
      expect(facets.reclassify(db, { dimension: 'tag', canonical: 'term', targetDimension: 'series' })).toEqual(expected)
      expect(db.prepare('SELECT name FROM sqlite_master').all()).toEqual([])
      expect(db.pragma('user_version', { simple: true })).toBe(7)
    } finally {
      db.close()
    }
  })

  it('opens a v8 database without optional folder and group tables and detects a later folder table', () => fixture(db => {
    db.exec('DROP TABLE resource_folders; DROP TABLE media_group_members; DROP TABLE media_groups')
    save(db, 'manga', 'a', { name: 'A', tags: ['cozy'] })
    expect(facets.listSummary(db, {}, visible).total).toBe(1)
    MIGRATIONS[2].up(db)
    db.prepare('INSERT INTO resource_folders(id,pageId,resourceType,jsonData) VALUES (?,?,?,?)')
      .run('a', 'images', 'manga', JSON.stringify({ name: 'Folder', tags: ['cozy'] }))
    expect(facets.listSummary(db, {}, visible).items[0].resourceCount).toBe(2)
  }))

  it('sorts by recent resource activity and falls back to update time when activity is absent', () => fixture(db => {
    save(db, 'games', 'old', { tags: ['Previously cataloged'], updatedAt: '2024-01-01' })
    save(db, 'games', 'new', { tags: ['Newly cataloged'], updatedAt: '2025-01-01' })
    const summary = () => facets.listSummary(db, { dimension: 'tag', sortBy: 'recent', limit: 1 }, visible)
    expect(summary().items[0].canonical).toBe('newly cataloged')
    db.prepare('INSERT INTO resource_activity VALUES (?,?,?,?,?,?)')
      .run('activity-1', 'old', 'games', 'games', 'play', '2026-01-01')
    expect(summary().items[0].canonical).toBe('previously cataloged')
    db.exec('DROP TABLE resource_activity')
    expect(summary().items[0].canonical).toBe('newly cataloged')
  }))

  it('keeps v8 restore compatibility with both optional facet tables installed', () => {
    const directory = createTempDir()
    const databasePath = join(directory.path, 'facet-restore.db')
    try {
      const writable = new Database(databasePath)
      try {
        initialize(writable)
        save(writable, 'games', 'a', { tags: ['Cozy'] })
        facets.ensure(writable)
        expect(writable.pragma('user_version', { simple: true })).toBe(8)
      } finally {
        writable.close()
      }
      const readonly = new Database(databasePath, { readonly: true, fileMustExist: true })
      try {
        expect(inspectOpenDatabase(readonly)).toMatchObject({ ok: true, schemaVersion: 8, restoreReady: false })
      } finally {
        readonly.close()
      }
    } finally {
      directory.cleanup()
    }
  })
})
