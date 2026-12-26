import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { describe, expect, it, afterEach } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

afterEach(() => sqlite.__resetTestDbPath())

describe('ordinary library storage boundary', () => {
  it('rejects explicit classification and rolls back a heterogeneous page batch', async () => {
    const fixture = createSchemaDbFile()
    const db = new Database(fixture.dbPath)
    sqlite.__setTestDbPath(fixture.dbPath)
    try {
      const denied = await sqlite.saveResourceToTable('game', {
        id: 'PRIVATE_CANARY_7429', resourceType: 'game', contentRating: 'adult',
      })
      expect(denied).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })

      const result = await sqlite.batchAddResourcesToPages([
        { pageId: 'games', resourceType: 'game', resource: { id: 'first', resourceType: 'game', rating: 4 } },
        { pageId: 'videos', resourceType: 'video', resource: { id: 'second', resourceType: 'video', policy: { rating: 'unknown' } } },
      ])
      expect(result).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
      expect(db.prepare('SELECT count(*) AS n FROM games').get()).toEqual({ n: 0 })

      insertResourceRow(db, 'games', 'legacy', { id: 'legacy', resourceType: 'game', rating: 5 })
      const result2 = await sqlite.saveResourceToTable('game', {
        id: 'general', resourceType: 'game', rating: 3, policy: { rating: 'general' },
      })
      expect(result2).toEqual({ ok: true })
      const stored = db.prepare('SELECT jsonData FROM games ORDER BY id').all() as { jsonData: string }[]
      expect(JSON.parse(stored[0].jsonData)).toMatchObject({ rating: 3, contentRating: 'general' })
      expect(JSON.parse(stored[1].jsonData)).not.toHaveProperty('contentRating')
    } finally {
      db.close()
      fixture.cleanup()
    }
  })
  it('checks both declaration layers and retains existing classification and association on update', async () => {
    const fixture = createSchemaDbFile()
    const db = new Database(fixture.dbPath)
    const policy = require('../../electron/database/library-policy-repository')
    sqlite.__setTestDbPath(fixture.dbPath)
    const rejected = { ok: false, code: 'LIBRARY_POLICY_DENIED' }
    try {
      db.pragma('user_version = 8')
      const libraryId = policy.getLibraryPolicy(db).libraryId
      const plain = { id: 'PRIVATE_CANARY_7429', resourceType: 'game', rating: 4 }
      const wrapped = { id: plain.id, jsonData: JSON.stringify(plain) }
      expect(await sqlite.saveResourceToTable('game', { ...wrapped, visibility: 'private' })).toMatchObject(rejected)
      expect(await sqlite.saveResourceToTable('game', {
        ...wrapped, jsonData: JSON.stringify({ ...plain, libraryId: 'foreign' }),
      })).toMatchObject(rejected)
      expect(await sqlite.saveResourceToTable('game', { ...plain, rating: 'adult' })).toMatchObject(rejected)
      expect(await sqlite.saveResourceToTable('game', { ...plain, classification: 'protected' })).toMatchObject(rejected)
      expect(await sqlite.saveResourceToTable('game', {
        ...wrapped, policy: { rating: 'general', libraryId },
      })).toEqual({ ok: true })
      expect(await sqlite.saveResourceToTable('game', { ...plain, rating: 5 })).toEqual({ ok: true })
      const stored = db.prepare('SELECT jsonData FROM games WHERE id = ?').get(plain.id) as { jsonData: string }
      expect(JSON.parse(stored.jsonData)).toMatchObject({ libraryId, contentRating: 'general', rating: 5 })

      insertResourceRow(db, 'games', 'blocked', { id: 'blocked', resourceType: 'game', contentRating: 'unknown' })
      expect(await sqlite.saveResourceToTable('game', { ...plain, id: 'blocked' })).toMatchObject(rejected)
      expect(await sqlite.addResourceToPage('games', 'game', 'blocked')).toMatchObject(rejected)
      expect(await sqlite.addResourceToPage('videos', 'video', {
        id: 'private-video', resourceType: 'video', policy: { classification: 'private' },
      })).toMatchObject(rejected)
      expect(await sqlite.savePageResources('games', [
        { id: 'new-page-game', resourceType: 'game' },
        { id: 'new-page-denied', resourceType: 'game', contentRating: 'adult' },
      ])).toMatchObject(rejected)
      expect(db.prepare("SELECT count(*) AS n FROM games WHERE id LIKE 'new-page-%'").get()).toEqual({ n: 0 })
    } finally {
      db.close()
      fixture.cleanup()
    }
  })

})
