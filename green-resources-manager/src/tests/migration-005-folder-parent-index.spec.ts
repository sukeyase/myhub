/**
 * Migration 005: folder parent index tests (Phase 15)
 *
 * Verifies json_valid-protected CASE expression index creation,
 * malformed JSON resilience, and deterministic validation.
 * All databases are :memory: only. The runner-integration test (M5-12)
 * writes its migration backup to an isolated system temp dir (os.tmpdir)
 * and cleans it up after closing the database — it never writes to the
 * application root Backups/ directory.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const migration005 = require('../../electron/database/migrations/migrations/005-folder-parent-index')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const migrationRunner = require('../../electron/database/migrations/migration-runner')

const REQUIRED_RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

function createV4Db(): Database.Database {
  const db = new Database(':memory:')
  // Create required tables for v4 baseline
  for (const t of REQUIRED_RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  // Create resource_folders table (from migration 003)
  db.exec(`CREATE TABLE IF NOT EXISTS resource_folders (
    id TEXT PRIMARY KEY,
    pageId TEXT NOT NULL,
    resourceType TEXT NOT NULL,
    jsonData TEXT NOT NULL,
    timestamp TEXT,
    version TEXT
  )`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_resource_folders_page ON resource_folders(pageId, resourceType)`)
  // Round 23C 批 1：真实 v4 库已由 migration 004 创建分类表族（categories 等 5 张表）。
  // 迁移 008 的 categories 自检依赖该表存在，夹具必须与真实 v4 状态一致。
  db.exec(`CREATE TABLE IF NOT EXISTS categories (
    id                   TEXT PRIMARY KEY,
    kind                 TEXT NOT NULL CHECK (kind IN ('system','custom')),
    displayName          TEXT NOT NULL,
    nameKey              TEXT NOT NULL UNIQUE,
    icon                 TEXT NOT NULL DEFAULT '',
    color                TEXT NOT NULL DEFAULT '',
    description          TEXT NOT NULL DEFAULT '',
    allowedResourceTypes TEXT NOT NULL DEFAULT '[]',
    sortOrder            INTEGER NOT NULL,
    isHidden             INTEGER NOT NULL DEFAULT 0,
    version              INTEGER NOT NULL DEFAULT 1,
    createdAt            TEXT NOT NULL,
    updatedAt            TEXT NOT NULL
  )`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_categories_order ON categories(sortOrder)`)
  for (const t of ['category_members', 'category_legacy_units', 'category_legacy_sources', 'category_pending_members']) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY)`)
  }
  // Set user_version to 4
  db.pragma('user_version = 4')
  return db
}

describe('Migration 005: folder-parent-index', () => {
  describe('up()', () => {
    let db: Database.Database

    afterEach(() => {
      try { db.close() } catch { /* ignore */ }
    })

    it('M5-01: creates index on v4 database', () => {
      db = createV4Db()
      migration005.up(db)
      const idx = db.prepare(
        "SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_parent'"
      ).get() as any
      expect(idx).toBeTruthy()
      expect(idx.sql).toContain('json_valid')
    })

    it('M5-02: idempotent (IF NOT EXISTS)', () => {
      db = createV4Db()
      migration005.up(db)
      // Second run should not throw
      expect(() => migration005.up(db)).not.toThrow()
    })

    it('M5-03: malformed JSON rows do NOT block index creation', () => {
      db = createV4Db()
      // Insert a malformed row
      db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)`)
        .run('bad-1', 'games', 'game', '{broken json')
      // Insert a valid row
      db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)`)
        .run('good-1', 'games', 'game', JSON.stringify({ name: 'Good', parentFolderId: 'parent-1' }))
      // Should NOT throw
      expect(() => migration005.up(db)).not.toThrow()
      // Index should exist
      const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_parent'").get() as any
      expect(idx).toBeTruthy()
    })

    it('M5-04: valid row can be queried via CASE expression index', () => {
      db = createV4Db()
      db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)`)
        .run('f1', 'games', 'game', JSON.stringify({ name: 'Child', parentFolderId: 'parent-x' }))
      migration005.up(db)

      const row = db.prepare(`
        SELECT id FROM resource_folders
        WHERE pageId = ? AND CASE WHEN json_valid(jsonData)=1 THEN json_extract(jsonData,'$.parentFolderId') ELSE NULL END = ?
      `).get('games', 'parent-x') as any
      expect(row).toBeTruthy()
      expect(row.id).toBe('f1')
    })

    it('M5-05: malformed rows remain unchanged after migration', () => {
      db = createV4Db()
      const brokenJson = '{this is not valid'
      db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)`)
        .run('bad-2', 'games', 'game', brokenJson)
      migration005.up(db)

      const row = db.prepare('SELECT jsonData FROM resource_folders WHERE id = ?').get('bad-2') as any
      expect(row.jsonData).toBe(brokenJson)
    })

    it('M5-06: existing idx_resource_folders_page not destroyed', () => {
      db = createV4Db()
      migration005.up(db)
      const oldIdx = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
      ).get() as any
      expect(oldIdx).toBeTruthy()
    })
  })

  describe('validate()', () => {
    let db: Database.Database

    beforeEach(() => {
      db = createV4Db()
      migration005.up(db)
    })

    afterEach(() => {
      try { db.close() } catch { /* ignore */ }
    })

    it('M5-07: validate() succeeds on correct migration', () => {
      expect(() => migration005.validate(db)).not.toThrow()
    })

    it('M5-08: validate() throws if index missing', () => {
      db.exec('DROP INDEX IF EXISTS idx_resource_folders_parent')
      expect(() => migration005.validate(db)).toThrow(/missing/)
    })

    it('M5-09: PRAGMA index_list contains idx_resource_folders_parent', () => {
      const list = db.prepare("PRAGMA index_list('resource_folders')").all() as any[]
      expect(list.some((r: any) => r.name === 'idx_resource_folders_parent')).toBe(true)
    })

    it('M5-10: PRAGMA index_xinfo shows expression column', () => {
      const xinfo = db.prepare("PRAGMA index_xinfo('idx_resource_folders_parent')").all() as any[]
      expect(xinfo.length).toBeGreaterThanOrEqual(2)
      // First column is pageId (named)
      expect(xinfo[0].name).toBe('pageId')
      // Second column is the CASE expression (unnamed = null)
      expect(xinfo[1].name).toBeNull()
    })

    it('M5-11: REQUIRED_RESOURCE_TABLES intact', () => {
      for (const t of REQUIRED_RESOURCE_TABLES) {
        const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)
        expect(exists).toBeTruthy()
      }
    })
  })

  describe('migration-runner integration', () => {
    it('M5-12: v4→latest through runner succeeds with isolated temp backupDir', async () => {
      const tmp = createTempDir()
      let db: Database.Database | null = null
      try {
        // 独立系统临时目录（os.tmpdir 下）中的显式备份目录，绝不落入应用根 Backups/
        const backupDir = tmp.mkdir('backups')
        db = createV4Db()
        // Seed valid data
        for (const t of REQUIRED_RESOURCE_TABLES) {
          db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
        }
        const result = await migrationRunner.runMigrations(db, { backupDir })
        expect(result.ok).toBe(true)
        const latest = migrationRunner.getLatestVersion()
        expect(result.toVersion).toBe(latest)
        // 备份必须落在显式传入的临时 backupDir 内（回归守卫：若将来漏传 backupDir，此断言会失败）
        expect(result.backupPath).not.toBeNull()
        expect(result.backupPath.startsWith(backupDir)).toBe(true)
        // 该测试预期恰好生成一个备份文件，文件名符合 v4→v{latest} 的 generateBackupPath 格式
        const files = fs.readdirSync(backupDir)
        expect(files).toHaveLength(1)
        expect(files[0]).toMatch(
          new RegExp(`^backup-v4-to-v${latest}-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}\\.db$`)
        )
        // 非空断言：备份文件真实存在且有内容，不是仅目录存在
        expect(fs.statSync(path.join(backupDir, files[0])).size).toBeGreaterThan(0)
        // 临时根目录只应包含 backups 子目录，无其他测试产物
        expect(fs.readdirSync(tmp.path)).toEqual(['backups'])
      } finally {
        // 先关闭数据库，再递归清理本轮独立临时目录（覆盖成功、断言失败与迁移抛错路径）
        if (db) {
          try { db.close() } catch { /* ignore */ }
        }
        tmp.cleanup()
      }
    })

    it('M5-13: migration does NOT set user_version directly', () => {
      // The migration module itself should not contain PRAGMA user_version
      const src = migration005.up.toString()
      expect(src).not.toContain('user_version')
    })
  })

  describe('Deterministic fingerprint (Phase 15)', () => {
    it('M5-14: computeSnapshotFingerprint produces deterministic output', () => {
      const repo = require('../../electron/database/resource-folder-repository')
      const folders = [{ id: 'a', parentFolderId: null }, { id: 'b', parentFolderId: 'a' }]
      const resources = [{ canonicalResourceType: 'game', resourceId: 'r1', parentFolderId: 'a' }]
      const fp1 = repo.computeSnapshotFingerprint('a', 'games', folders, resources)
      const fp2 = repo.computeSnapshotFingerprint('a', 'games', folders, resources)
      expect(fp1).toBe(fp2)
      // Must be 64 hex chars (SHA-256)
      expect(fp1).toMatch(/^[a-f0-9]{64}$/)
    })

    it('M5-15: different order produces same fingerprint', () => {
      const repo = require('../../electron/database/resource-folder-repository')
      const folders1 = [{ id: 'b', parentFolderId: 'a' }, { id: 'a', parentFolderId: null }]
      const folders2 = [{ id: 'a', parentFolderId: null }, { id: 'b', parentFolderId: 'a' }]
      const fp1 = repo.computeSnapshotFingerprint('a', 'games', folders1, [])
      const fp2 = repo.computeSnapshotFingerprint('a', 'games', folders2, [])
      expect(fp1).toBe(fp2)
    })

    it('M5-16: modified folder parentId changes fingerprint', () => {
      const repo = require('../../electron/database/resource-folder-repository')
      const fp1 = repo.computeSnapshotFingerprint('a', 'games', [{ id: 'b', parentFolderId: 'a' }], [])
      const fp2 = repo.computeSnapshotFingerprint('a', 'games', [{ id: 'b', parentFolderId: 'c' }], [])
      expect(fp1).not.toBe(fp2)
    })

    it('M5-17: resource swap changes fingerprint', () => {
      const repo = require('../../electron/database/resource-folder-repository')
      const fp1 = repo.computeSnapshotFingerprint('a', 'games', [],
        [{ canonicalResourceType: 'game', resourceId: 'r1', parentFolderId: 'a' }])
      const fp2 = repo.computeSnapshotFingerprint('a', 'games', [],
        [{ canonicalResourceType: 'game', resourceId: 'r2', parentFolderId: 'a' }])
      expect(fp1).not.toBe(fp2)
    })
  })
})
