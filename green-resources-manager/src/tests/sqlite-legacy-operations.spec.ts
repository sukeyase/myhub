import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

let tmp: TempDir
let dbPath: string

beforeEach(() => {
  tmp = createTempDir()
  dbPath = join(tmp.path, 'legacy.db')
  sqlite.__setTestDbPath(dbPath)
})

afterEach(() => {
  sqlite.__resetTestDbPath()
  tmp.cleanup()
})

function withDatabase<T>(read: (db: Database.Database) => T): T {
  const db = new Database(dbPath)
  try {
    return read(db)
  } finally {
    db.close()
  }
}

describe('legacy SQLite operations', () => {
  it('converts existing tables while retaining profile fields and a leftover staging table', async () => {
    withDatabase(db => {
      db.exec(`
        CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT, tags TEXT, isFavorite INTEGER, timestamp TEXT, version TEXT);
        CREATE TABLE games_migrate (note TEXT);
        INSERT INTO games_migrate VALUES ('keep');
        CREATE TABLE manga (id TEXT PRIMARY KEY, name TEXT);
      `)
      db.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?)').run(
        'game-a', 'Game A', '["demo"]', 1, 'legacy timestamp', '0.7.5',
      )
    })

    expect(await sqlite.migrateOldSqlToJsonFormat()).toEqual({ ok: true, migratedTables: ['games(1)', 'manga(0)'] })
    withDatabase(db => {
      const row = db.prepare('SELECT id, jsonData, timestamp, version FROM games').get() as {
        id: string; jsonData: string; timestamp: string; version: string
      }
      expect(row).toMatchObject({ id: 'game-a', timestamp: 'legacy timestamp', version: '0.7.5' })
      expect(JSON.parse(row.jsonData)).toMatchObject({ name: 'Game A', tags: ['demo'], isFavorite: true })
      expect(db.prepare('SELECT note FROM games_migrate').get()).toEqual({ note: 'keep' })
    })
    expect(await sqlite.migrateOldSqlToJsonFormat()).toEqual({ ok: true, migratedTables: [] })
  })

  it('rolls back every conversion if a later table contains malformed data', async () => {
    withDatabase(db => {
      db.exec(`
        CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT);
        INSERT INTO games VALUES ('game-a', 'Game A');
        CREATE TABLE manga (id TEXT PRIMARY KEY, tags TEXT);
        INSERT INTO manga VALUES ('manga-a', 'broken legacy value');
      `)
    })

    expect(await sqlite.migrateOldSqlToJsonFormat()).toMatchObject({ ok: false })
    withDatabase(db => {
      expect(db.prepare('SELECT * FROM games').all()).toEqual([{ id: 'game-a', name: 'Game A' }])
      expect(db.prepare('SELECT * FROM manga').all()).toEqual([{ id: 'manga-a', tags: 'broken legacy value' }])
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%_migrate_%'").all()).toEqual([])
    })
  })

  it('deduplicates a link across legacy type aliases without conflating equal IDs in different tables', async () => {
    withDatabase(db => {
      db.exec(`
        CREATE TABLE games_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL);
        INSERT INTO games_page VALUES ('existing', 'game', 'shared-id');
      `)
    })

    expect(await sqlite.addResourceToPage('games', 'games', 'shared-id')).toEqual({ ok: true })
    expect(await sqlite.addResourceToPage('games', 'novel', 'shared-id')).toEqual({ ok: true })
    expect(await sqlite.addResourceToPage('games', 'novels', 'shared-id')).toEqual({ ok: true })
    expect(await sqlite.addResourceToPage('unused-page', 'unknown', 'shared-id')).toMatchObject({
      ok: false, code: 'INVALID_INPUT',
    })

    withDatabase(db => {
      expect(db.prepare('SELECT resourceType FROM games_page ORDER BY rowid').all()).toEqual([
        { resourceType: 'game' }, { resourceType: 'novel' },
      ])
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'unused_page_page'").get()).toBeUndefined()
    })
  })
})
