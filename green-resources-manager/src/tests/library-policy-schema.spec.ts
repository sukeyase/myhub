// @vitest-environment node
import { createRequire } from 'node:module'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const policy = require('../../electron/database/library-policy-repository')
const { createMediaPlaybackService, ensurePlaybackSchema } = require('../../electron/database/media-playback')
const { inspectOpenDatabase } = require('../../electron/services/database-restore-semantic-inspection')
const sqlite = require('../../electron/database/sqlite')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const playbackId = '7327afc3-cd19-4975-8399-05658d7b2c89'

describe('optional ordinary-library v8 policy', () => {
  it('initializes an empty v8 library and reuses one UUID in both directions', () => {
    for (const order of ['playback-first', 'empty-playback', 'policy-first']) {
      const fixture = createSchemaDbFile()
      const db = new Database(fixture.dbPath)
      const playback = createMediaPlaybackService({ Database, resolveDatabasePath: () => fixture.dbPath, uuid: () => playbackId })
      try {
        db.pragma('user_version = 8')
        if (order === 'playback-first') {
          expect(playback.getLibraryId()).toEqual({ ok: true, libraryId: playbackId })
        } else if (order === 'empty-playback') {
          // The playback schema can exist without its singleton.
          ensurePlaybackSchema(db)
          expect(db.prepare('SELECT count(*) AS n FROM media_playback_library').get()).toEqual({ n: 0 })
        }
        const result = policy.getLibraryPolicy(db)
        expect(result).toEqual({ libraryId: expect.any(String), reviewState: 'completed' })
        if (order === 'playback-first') expect(result.libraryId).toBe(playbackId)
        expect(playback.getLibraryId()).toEqual({ ok: true, libraryId: result.libraryId })
        expect(policy.ensureLibraryPolicySchema(db)).toEqual(result)

        policy.setSourceRule(db, 'C:/PRIVATE_CANARY_7429', 'protected')
        policy.setSourceRule(db, 'C:/PUBLIC_FIXTURE', 'general')
        const readonly = new Database(fixture.dbPath, { readonly: true })
        try {
          expect(policy.getLibraryPolicy(readonly)).toEqual(result)
          expect(policy.listSourceRules(readonly)).toEqual([
            { path: 'C:/PRIVATE_CANARY_7429', mode: 'protected' },
            { path: 'C:/PUBLIC_FIXTURE', mode: 'general' },
          ])
        } finally {
          readonly.close()
        }
        policy.setSourceRule(db, 'C:/PRIVATE_CANARY_7429', 'general')
        policy.setSourceRule(db, 'C:/PUBLIC_FIXTURE', 'remove')
        expect(policy.listSourceRules(db)).toEqual([{ path: 'C:/PRIVATE_CANARY_7429', mode: 'general' }])
      } finally {
        db.close()
        fixture.cleanup()
      }
    }
  })

  it('admits an old v8 snapshot before additive bootstrap and preserves old JSON during review', async () => {
    const fixture = createSchemaDbFile()
    const oldPath = join(fixture.dir, 'old-v8.db')
    const db = new Database(oldPath)
    try {
      const migrated = await runMigrations(db, { migrations: MIGRATIONS, backupDir: fixture.dir })
      expect(migrated.ok).toBe(true)
      insertResourceRow(db, 'games', 'PRIVATE_CANARY_7429', { id: 'PRIVATE_CANARY_7429', rating: 4 })
      const row = () => db.prepare('SELECT jsonData FROM games').get()
      const before = row()
      expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'library_policy'").get()).toBeUndefined()
      expect(inspectOpenDatabase(db)).toMatchObject({ ok: true, schemaVersion: 8 })
      sqlite.__setTestDbPath(oldPath)
      expect(await sqlite.initializeDatabase({ backupDir: fixture.dir })).toMatchObject({ ok: true })
      const initial = policy.getLibraryPolicy(db)
      expect(initial.reviewState).toBe('pending')
      for (const state of ['skipped', 'active', 'completed']) {
        expect(policy.setReviewState(db, state)).toEqual({ libraryId: initial.libraryId, reviewState: state })
      }
      expect(row()).toEqual(before)
      expect(inspectOpenDatabase(db)).toMatchObject({ ok: true, schemaVersion: 8 })
    } finally {
      sqlite.__resetTestDbPath()
      db.close()
      fixture.cleanup()
    }
  })

  it('rolls back optional DDL on interruption and leaves a damaged identity untouched', () => {
    const db = new Database(':memory:')
    try {
      expect(() => policy.ensureLibraryPolicySchema(db)).toThrow('BASE_SCHEMA_UNAVAILABLE')
      db.pragma('user_version = 8')
      db.exec(`
        CREATE TABLE library_policy(singleton INTEGER PRIMARY KEY, reviewState TEXT);
        CREATE TRIGGER fail_policy BEFORE INSERT ON library_policy
          BEGIN SELECT RAISE(ABORT, 'INTERRUPTED'); END;
      `)
      expect(() => policy.ensureLibraryPolicySchema(db)).toThrow('INTERRUPTED')
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE name IN ('media_playback_library', 'library_source_rules')").all())
        .toEqual([])
      db.exec('DROP TRIGGER fail_policy')
      const initial = policy.getLibraryPolicy(db)
      expect(initial.reviewState).toBe('completed')
      db.prepare('UPDATE media_playback_library SET libraryId = ?').run('x'.repeat(36))
      expect(() => policy.getLibraryPolicy(db)).toThrow('INVALID_LIBRARY_POLICY')
      expect(db.prepare('SELECT libraryId FROM media_playback_library').get()).toEqual({ libraryId: 'x'.repeat(36) })
    } finally {
      db.close()
    }
  })
})
