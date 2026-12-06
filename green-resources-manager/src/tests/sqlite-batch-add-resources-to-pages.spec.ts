import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { createSchemaDbFile, insertPageIndex, insertResourceRow, pageTableName } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

let fixture: ReturnType<typeof createSchemaDbFile>
let db: Database.Database

beforeEach(() => {
  fixture = createSchemaDbFile()
  sqlite.__setTestDbPath(fixture.dbPath)
  db = new Database(fixture.dbPath)
  db.exec(`CREATE TABLE resource_tags (
    entityKind TEXT NOT NULL,
    resourceType TEXT NOT NULL,
    resourceId TEXT NOT NULL,
    tagDisplay TEXT NOT NULL,
    tagCanonical TEXT NOT NULL,
    PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
  )`)
})

afterEach(() => {
  sqlite.__resetTestDbPath()
  try { db.close() } catch { /* ignore */ }
  fixture.cleanup()
})

function resource(id: string, resourceType: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    resourceType,
    name: id,
    resourcePath: `C:/fixture/${id}`,
    tags: [],
    isFavorite: false,
    ...extra,
  }
}

function pageRows(pageId: string) {
  return db.prepare(`SELECT resourceType, resourceId FROM "${pageTableName(pageId)}" ORDER BY resourceId`).all()
}

describe('sqlite batch append across trusted resource pages', () => {
  it('appends multiple page/resource types while preserving existing links, resource JSON, and tags', async () => {
    insertResourceRow(db, 'games', 'kept-game', resource('kept-game', 'game', { tags: ['Kept'] }))
    insertPageIndex(db, 'games', 'games', 'kept-game')
    db.prepare(`INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES (?, ?, ?, ?, ?)`)
      .run('resource', 'games', 'kept-game', 'Kept', 'kept')
    const notify = vi.fn()

    const result = await sqlite.batchAddResourcesToPages([
      { pageId: 'games', resourceType: 'game', resource: resource('new-game', 'game', { tags: ['Fresh'] }) },
      { pageId: 'videos', resourceType: 'movie', resource: resource('new-video', 'movie') },
    ], notify)

    expect(result).toEqual({ ok: true, count: 2 })
    expect(pageRows('games')).toEqual([
      { resourceType: 'games', resourceId: 'kept-game' },
      { resourceType: 'games', resourceId: 'new-game' },
    ])
    expect(pageRows('videos')).toEqual([{ resourceType: 'video', resourceId: 'new-video' }])
    expect(JSON.parse(db.prepare('SELECT jsonData FROM games WHERE id = ?').get('kept-game')!.jsonData).name).toBe('kept-game')
    expect(db.prepare('SELECT tagDisplay, tagCanonical FROM resource_tags WHERE resourceId = ?').get('kept-game'))
      .toEqual({ tagDisplay: 'Kept', tagCanonical: 'kept' })
    expect(db.prepare('SELECT tagDisplay, tagCanonical FROM resource_tags WHERE resourceId = ?').get('new-game'))
      .toEqual({ tagDisplay: 'Fresh', tagCanonical: 'fresh' })
    expect(notify).toHaveBeenCalledOnce()
  })

  it('rolls back earlier rows and page links when a later resource ID conflicts', async () => {
    insertResourceRow(db, 'games', 'taken', resource('taken', 'game'))
    insertPageIndex(db, 'games', 'games', 'taken')
    const notify = vi.fn()

    const result = await sqlite.batchAddResourcesToPages([
      { pageId: 'games', resourceType: 'game', resource: resource('would-roll-back', 'game') },
      { pageId: 'games', resourceType: 'games', resource: resource('taken', 'game') },
    ], notify)

    expect(result).toMatchObject({ ok: false, code: 'RESOURCE_ID_CONFLICT' })
    expect(db.prepare('SELECT 1 FROM games WHERE id = ?').get('would-roll-back')).toBeUndefined()
    expect(pageRows('games')).toEqual([{ resourceType: 'games', resourceId: 'taken' }])
    expect(notify).not.toHaveBeenCalled()
  })

  it('rejects page/type mismatches and recognizes legacy page-link aliases for duplicate IDs', async () => {
    db.prepare(`INSERT INTO "games_page" (id, resourceType, resourceId) VALUES (?, ?, ?)`)
      .run('old-link', 'game', 'legacy-id')

    const mismatch = await sqlite.batchAddResourcesToPages([
      { pageId: 'videos', resourceType: 'game', resource: resource('bad-page', 'game') },
    ])
    const wrappedPayload = await sqlite.batchAddResourcesToPages([
      { pageId: 'games', resourceType: 'game', resource: { ...resource('wrapped', 'game'), jsonData: '{"id":"other-id"}' } },
    ])
    const legacyConflict = await sqlite.batchAddResourcesToPages([
      { pageId: 'games', resourceType: 'games', resource: resource('legacy-id', 'game') },
    ])

    expect(mismatch).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(wrappedPayload).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(legacyConflict).toMatchObject({ ok: false, code: 'RESOURCE_ID_CONFLICT' })
    expect(db.prepare('SELECT 1 FROM games WHERE id = ?').get('bad-page')).toBeUndefined()
    expect(db.prepare('SELECT 1 FROM games WHERE id = ?').get('legacy-id')).toBeUndefined()
  })
})
