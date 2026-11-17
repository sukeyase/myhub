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
  dbPath = join(tmp.path, 'page-links.db')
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

describe('SQLite page links', () => {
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
