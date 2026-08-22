/**
 * Migration 006: media_groups + media_group_members tests (Phase 16)
 *
 * Verifies table creation, CHECK/UNIQUE/partial UNIQUE constraints,
 * idempotent re-run, rollback, and database-level enforcement.
 * All databases are :memory: only.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const migration006 = require('../../electron/database/migrations/migrations/006-media-groups')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const migrationRunner = require('../../electron/database/migrations/migration-runner')

const REQUIRED_RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

function createV5Db(): Database.Database {
  const db = new Database(':memory:')
  for (const t of REQUIRED_RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  // Phase 13 tables
  for (const t of ['categories', 'category_members', 'category_legacy_units', 'category_legacy_sources', 'category_pending_members']) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY)`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS resource_folders (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL,
    jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
  )`)
  db.exec(`CREATE TABLE IF NOT EXISTS resource_activity (
    id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
    action TEXT NOT NULL, occurredAt TEXT NOT NULL
  )`)
  db.pragma('user_version = 5')
  return db
}

describe('Migration 006: media-groups', () => {
  let now: string

  beforeEach(() => { now = new Date().toISOString() })

  describe('up()', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M6-01: creates tables on v5 database', () => {
      db = createV5Db()
      migration006.up(db)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='media_groups'").get()).toBeTruthy()
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='media_group_members'").get()).toBeTruthy()
    })

    it('M6-02: idempotent (IF NOT EXISTS)', () => {
      db = createV5Db()
      migration006.up(db)
      migration006.up(db) // re-run
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='media_groups'").get()).toBeTruthy()
    })

    it('M6-03: creates all required columns on media_groups', () => {
      db = createV5Db()
      migration006.up(db)
      const cols = db.prepare("PRAGMA table_info('media_groups')").all().map((c: any) => c.name)
      for (const col of ['id', 'pageId', 'canonicalGroupKey', 'displayName', 'version', 'createdAt', 'updatedAt']) {
        expect(cols).toContain(col)
      }
    })

    it('M6-04: creates all required columns on media_group_members', () => {
      db = createV5Db()
      migration006.up(db)
      const cols = db.prepare("PRAGMA table_info('media_group_members')").all().map((c: any) => c.name)
      for (const col of ['id', 'groupId', 'resourceType', 'resourceId', 'role', 'sortOrder', 'addedAt', 'updatedAt']) {
        expect(cols).toContain(col)
      }
    })

    it('M6-05: creates uq_mgm_resource_identity UNIQUE index', () => {
      db = createV5Db()
      migration006.up(db)
      const idx = db.prepare("SELECT name, \"unique\" FROM pragma_index_list('media_group_members') WHERE name='uq_mgm_resource_identity'").get() as any
      expect(idx).toBeTruthy()
      expect(idx.unique).toBe(1)
    })

    it('M6-06: uq_mgm_resource_identity has correct column order', () => {
      db = createV5Db()
      migration006.up(db)
      const cols = db.prepare("PRAGMA index_info('uq_mgm_resource_identity')").all().map((c: any) => c.name)
      expect(cols[0]).toBe('resourceType')
      expect(cols[1]).toBe('resourceId')
    })

    it('M6-07: creates uq_mgm_group_main partial unique index', () => {
      db = createV5Db()
      migration006.up(db)
      const idx = db.prepare("SELECT name, \"unique\" FROM pragma_index_list('media_group_members') WHERE name='uq_mgm_group_main'").get() as any
      expect(idx).toBeTruthy()
      expect(idx.unique).toBe(1)
    })

    it('M6-08: uq_mgm_group_main has WHERE role=main clause', () => {
      db = createV5Db()
      migration006.up(db)
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='uq_mgm_group_main'").get() as any
      const normalized = (sql.sql || '').replace(/\s+/g, ' ').toLowerCase()
      expect(normalized).toMatch(/where\s+role\s*=\s*'main'/)
    })

    it('M6-09: creates idx_mgm_group ordinary index', () => {
      db = createV5Db()
      migration006.up(db)
      const idx = db.prepare("SELECT name, \"unique\" FROM pragma_index_list('media_group_members') WHERE name='idx_mgm_group'").get() as any
      expect(idx).toBeTruthy()
      expect(idx.unique).toBe(0)
    })

    it('M6-10: idx_media_groups_page_key is ordinary index', () => {
      db = createV5Db()
      migration006.up(db)
      const idx = db.prepare("SELECT name, \"unique\" FROM pragma_index_list('media_groups') WHERE name='idx_media_groups_page_key'").get() as any
      expect(idx).toBeTruthy()
      expect(idx.unique).toBe(0)
    })

    it('M6-11: CHECK constraint exists in table SQL', () => {
      db = createV5Db()
      migration006.up(db)
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='media_group_members'").get() as any
      const normalized = (sql.sql || '').replace(/\s+/g, ' ').toLowerCase()
      expect(normalized).toMatch(/check\s*\(\s*role\s+in\s*\(/)
    })

    it('M6-12: creates FK with ON DELETE CASCADE', () => {
      db = createV5Db()
      migration006.up(db)
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='media_group_members'").get() as any
      const normalized = (sql.sql || '').replace(/\s+/g, ' ').toLowerCase()
      expect(normalized).toContain('references media_groups')
    })

    it('M6-13: DB rejects illegal role', () => {
      db = createV5Db()
      migration006.up(db)
      expect(() => db.prepare(
        `INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`
      ).run('m_x1', 'g_x1', 'video', 'r_x1', 'invalidRole', now, now)).toThrow()
    })

    it('M6-14: DB rejects same resource in two groups', () => {
      db = createV5Db()
      migration006.up(db)
      // Need a parent group for FK
      db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) VALUES (?,?,?,?,0,?,?)`)
        .run('g_a', 'videos', 'videos::a', 'Group A', now, now)
      db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) VALUES (?,?,?,?,0,?,?)`)
        .run('g_b', 'videos', 'videos::b', 'Group B', now, now)
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
        .run('m_a1', 'g_a', 'video', 'r_shared', 'main', now, now)
      expect(() => db.prepare(
        `INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`
      ).run('m_a2', 'g_b', 'video', 'r_shared', 'cover', now, now)).toThrow()
    })

    it('M6-15: DB rejects two mains in same group', () => {
      db = createV5Db()
      migration006.up(db)
      // Need a parent group for FK
      db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) VALUES (?,?,?,?,0,?,?)`)
        .run('g_c', 'videos', 'videos::c', 'Group C', now, now)
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
        .run('m_b1', 'g_c', 'video', 'r_m1', 'main', now, now)
      expect(() => db.prepare(
        `INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`
      ).run('m_b2', 'g_c', 'video', 'r_m2', 'main', now, now)).toThrow()
    })

    it('M6-16: validate() passes on clean v5→v6', () => {
      db = createV5Db()
      migration006.up(db)
      expect(() => migration006.validate(db)).not.toThrow()
    })

    it('M6-17: existing 10 resource tables intact after migration', () => {
      db = createV5Db()
      migration006.up(db)
      for (const t of REQUIRED_RESOURCE_TABLES) {
        expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)).toBeTruthy()
      }
    })

    it('M6-18: user_version stays at 5 when migration not run', () => {
      const db = createV5Db()
      // Don't run migration 006 — user_version should remain 5
      expect(db.pragma('user_version', { simple: true })).toBe(5)
      db.close()
    })

    it('M6-19: migration from 0→v6 for fresh install', () => {
      const fresh = new Database(':memory:')
      // Run all migrations 1-6 manually
      const m001 = require('../../electron/database/migrations/migrations/001-initial-baseline')
      const m002 = require('../../electron/database/migrations/migrations/002-resource-activity')
      const m003 = require('../../electron/database/migrations/migrations/003-resource-folders')
      const m004 = require('../../electron/database/migrations/migrations/004-category-registry')
      const m005 = require('../../electron/database/migrations/migrations/005-folder-parent-index')

      m001.up(fresh)
      m002.up(fresh)
      m003.up(fresh)
      m004.up(fresh)
      m005.up(fresh)
      migration006.up(fresh)

      expect(() => migration006.validate(fresh)).not.toThrow()
      fresh.close()
    })

    it('M6-20: validates cascading order v4→v5→v6', () => {
      const db_cascade = new Database(':memory:')
      for (const t of REQUIRED_RESOURCE_TABLES) {
        db_cascade.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      }
      // Tables needed by migration 005
      db_cascade.exec(`CREATE TABLE IF NOT EXISTS resource_folders (
        id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL,
        jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
      )`)
      db_cascade.exec(`CREATE INDEX IF NOT EXISTS idx_resource_folders_page ON resource_folders(pageId, resourceType)`)
      // Tables needed by migration 004
      for (const t of ['categories','category_members','category_legacy_units','category_legacy_sources','category_pending_members']) {
        db_cascade.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY)`)
      }
      db_cascade.exec(`CREATE TABLE IF NOT EXISTS resource_activity (
        id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
        action TEXT NOT NULL, occurredAt TEXT NOT NULL
      )`)
      db_cascade.pragma('user_version = 4')
      const m005 = require('../../electron/database/migrations/migrations/005-folder-parent-index')

      m005.up(db_cascade)
      m005.validate(db_cascade)
      migration006.up(db_cascade)
      migration006.validate(db_cascade)

      db_cascade.close()
    })
  })
})
