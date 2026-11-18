import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  dbPath = join(tmp.path, 'atomic-page-create.db')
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

function createResourceTable(db: Database.Database): void {
  db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
}

function createPageTable(db: Database.Database): void {
  db.exec('CREATE TABLE games_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
}

describe('SQLite atomic resource creation through page links', () => {
  it('keeps the legacy string form association-only and idempotent', async () => {
    withDatabase(db => {
      createResourceTable(db)
      createPageTable(db)
    })

    expect(await sqlite.addResourceToPage('games', 'games', 'existing-id')).toEqual({ ok: true })
    expect(await sqlite.addResourceToPage('games', 'game', 'existing-id')).toEqual({ ok: true })

    withDatabase(db => {
      expect(db.prepare('SELECT id, resourceType, resourceId FROM games_page').all()).toHaveLength(1)
      expect(db.prepare('SELECT id FROM games').all()).toEqual([])
    })
  })

  it('creates the full candidate row and page link together, retaining model fields', async () => {
    const candidate = {
      id: 'new-game',
      resourceType: 'game',
      name: 'New candidate',
      resourcePath: 'D:\\games\\new-game',
      tags: ['co-op', 'strategy'],
      customModelField: { preserved: true },
    }
    const observedAfterCommit = vi.fn(() => {
      withDatabase(db => {
        expect(db.prepare('SELECT id FROM games WHERE id = ?').get('new-game')).toEqual({ id: 'new-game' })
        expect(db.prepare('SELECT resourceId FROM games_page WHERE resourceId = ?').get('new-game')).toEqual({ resourceId: 'new-game' })
      })
    })

    expect(await sqlite.addResourceToPage('games', 'games', candidate, observedAfterCommit)).toEqual({ ok: true })
    expect(observedAfterCommit).toHaveBeenCalledTimes(1)

    withDatabase(db => {
      const row = db.prepare('SELECT id, jsonData, timestamp, version FROM games WHERE id = ?').get('new-game') as {
        id: string; jsonData: string; timestamp: string | null; version: string | null
      }
      const stored = JSON.parse(row.jsonData)
      expect(row.id).toBe('new-game')
      expect(stored).toMatchObject({
        ...candidate,
        isFavorite: false,
      })
      expect(candidate).not.toHaveProperty('isFavorite')
      expect(db.prepare('SELECT resourceType, resourceId FROM games_page WHERE resourceId = ?').get('new-game'))
        .toEqual({ resourceType: 'games', resourceId: 'new-game' })
    })
  })

  it('rejects malformed and mismatched candidates without writing a row or link', async () => {
    expect(await sqlite.addResourceToPage('games', 'game', { id: '   ', resourceType: 'game' }))
      .toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(await sqlite.addResourceToPage('games', 'game', { id: 'wrong-type', resourceType: 'novel' }))
      .toMatchObject({ ok: false, code: 'INVALID_INPUT' })

    withDatabase(db => {
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('games', 'games_page')").all())
        .toEqual([])
    })
  })

  it('returns a stable ID conflict without overwriting the existing resource or link', async () => {
    withDatabase(db => {
      createResourceTable(db)
      createPageTable(db)
      db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
        .run('same-id', JSON.stringify({ id: 'same-id', resourceType: 'game', name: 'authoritative', isFavorite: true }), 'old-time', 'old-version')
      db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('existing-link', 'game', 'same-id')
    })

    expect(await sqlite.addResourceToPage('games', 'game', {
      id: 'same-id', resourceType: 'game', name: 'stale candidate', isFavorite: false,
    })).toMatchObject({ ok: false, code: 'RESOURCE_ID_CONFLICT' })

    withDatabase(db => {
      expect(db.prepare('SELECT id, jsonData, timestamp, version FROM games WHERE id = ?').get('same-id'))
        .toEqual({
          id: 'same-id',
          jsonData: JSON.stringify({ id: 'same-id', resourceType: 'game', name: 'authoritative', isFavorite: true }),
          timestamp: 'old-time',
          version: 'old-version',
        })
      expect(db.prepare('SELECT id, resourceType, resourceId FROM games_page').all())
        .toEqual([{ id: 'existing-link', resourceType: 'game', resourceId: 'same-id' }])
    })
  })

  it('rolls back the resource row when the page-link insert fails', async () => {
    withDatabase(db => {
      createResourceTable(db)
      createPageTable(db)
      db.exec(`CREATE TRIGGER fail_games_page_insert BEFORE INSERT ON games_page
        BEGIN SELECT RAISE(ABORT, 'injected page-link failure'); END`)
    })
    const onTagsCommitted = vi.fn()

    expect(await sqlite.addResourceToPage('games', 'game', {
      id: 'rolled-back', resourceType: 'game', name: 'Candidate', tags: ['new-tag'],
    }, onTagsCommitted)).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
    expect(onTagsCommitted).not.toHaveBeenCalled()

    withDatabase(db => {
      expect(db.prepare('SELECT id FROM games WHERE id = ?').get('rolled-back')).toBeUndefined()
      expect(db.prepare('SELECT resourceId FROM games_page WHERE resourceId = ?').get('rolled-back')).toBeUndefined()
    })
  })

  it('preserves unrelated resources and existing links across two candidate creates', async () => {
    withDatabase(db => {
      createResourceTable(db)
      createPageTable(db)
      db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
        .run('unrelated', JSON.stringify({ id: 'unrelated', resourceType: 'game', name: 'Keep me' }), 'keep-time', 'keep-version')
      db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('keep-link', 'game', 'unrelated')
    })

    expect(await sqlite.addResourceToPage('games', 'game', { id: 'created-1', resourceType: 'game', name: 'First' })).toEqual({ ok: true })
    expect(await sqlite.addResourceToPage('games', 'game', { id: 'created-2', resourceType: 'game', name: 'Second' })).toEqual({ ok: true })

    withDatabase(db => {
      expect(db.prepare('SELECT id FROM games ORDER BY id').all()).toEqual([
        { id: 'created-1' }, { id: 'created-2' }, { id: 'unrelated' },
      ])
      expect(db.prepare('SELECT id, resourceType, resourceId FROM games_page ORDER BY resourceId').all()).toEqual([
        expect.objectContaining({ resourceType: 'games', resourceId: 'created-1' }),
        expect.objectContaining({ resourceType: 'games', resourceId: 'created-2' }),
        { id: 'keep-link', resourceType: 'game', resourceId: 'unrelated' },
      ])
    })
  })
})
