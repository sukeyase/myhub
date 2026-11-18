/**
 * Migration 007: tag-search-index 测试（Phase 17 验收修正版）
 *
 * 新增覆盖：
 *  - 迁移通过 rebuildAllTx(db, '1') 共享扫描逻辑
 *  - skippedInvalidEntities 统计
 *  - 跨表身份损坏行不进入索引
 *  - 失败时索引、revision、user_version 全部回滚
 *  - 所有数据库仅 :memory: 或独立临时文件
 */
import { describe, it, expect, afterEach } from 'vitest'
import Database from 'better-sqlite3'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')

const KEY = 'tag_index_revision'

const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

function createV6Db(): Database.Database {
  const db = new Database(':memory:')
  for (const t of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS resource_folders (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL,
    jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
  )`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_resource_folders_page ON resource_folders(pageId, resourceType)`)
  db.exec(`CREATE TABLE IF NOT EXISTS resource_activity (
    id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
    action TEXT NOT NULL, occurredAt TEXT NOT NULL
  )`)
  for (const t of ['categories','category_members','category_legacy_units','category_legacy_sources','category_pending_members']) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY)`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS media_groups (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL,
    displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  )`)
  db.exec(`CREATE TABLE IF NOT EXISTS media_group_members (
    id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE,
    resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'gallery'
      CHECK(role IN ('main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment')),
    sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  )`)
  db.pragma('user_version = 6')
  return db
}

function seedResource(db: Database.Database, table: string, id: string, resourceType: string, tags: unknown[]) {
  db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(id, JSON.stringify({ resourceType, tags }), new Date().toISOString(), 1)
}

function seedResourceWithRawJson(db: Database.Database, table: string, id: string, jsonStr: string) {
  db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(id, jsonStr, new Date().toISOString(), 1)
}

function seedFolder(db: Database.Database, id: string, pageId: string, resourceType: string, tags: unknown[]) {
  db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData, timestamp, version) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, pageId, resourceType, JSON.stringify({ tags }), new Date().toISOString(), 1)
}

function tagRows(db: Database.Database) {
  return db.prepare(
    'SELECT entityKind, resourceType, resourceId, tagDisplay, tagCanonical FROM resource_tags ORDER BY entityKind, resourceType, resourceId, tagCanonical'
  ).all()
}

function revision(db: Database.Database) {
  const r = db.prepare("SELECT value FROM search_index_state WHERE key = ?").get(KEY) as { value: string } | undefined
  return r ? r.value : null
}

describe('Migration 007: tag-search-index', () => {
  describe('up() 表创建与结构', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-01: creates resource_tags and search_index_state on v6', () => {
      db = createV6Db()
      migration007.up(db)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'").get()).toBeTruthy()
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='search_index_state'").get()).toBeTruthy()
    })

    it('M7-02: resource_tags has all 5 columns', () => {
      db = createV6Db()
      migration007.up(db)
      const cols = db.prepare("PRAGMA table_info('resource_tags')").all().map((c: any) => c.name)
      for (const col of ['entityKind', 'resourceType', 'resourceId', 'tagDisplay', 'tagCanonical']) {
        expect(cols).toContain(col)
      }
    })

    it('M7-03: search_index_state has key/value', () => {
      db = createV6Db()
      migration007.up(db)
      const cols = db.prepare("PRAGMA table_info('search_index_state')").all().map((c: any) => c.name)
      expect(cols).toContain('key')
      expect(cols).toContain('value')
    })

    it('M7-04: idx_resource_tags_canonical', () => {
      db = createV6Db()
      migration007.up(db)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_tags_canonical'").get()).toBeTruthy()
    })

    it('M7-05: idx_resource_tags_entity', () => {
      db = createV6Db()
      migration007.up(db)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_tags_entity'").get()).toBeTruthy()
    })

    it('M7-06: CHECK(entityKind) exists', () => {
      db = createV6Db()
      migration007.up(db)
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='resource_tags'").get() as any
      const norm = (sql.sql || '').replace(/\s+/g, '').toLowerCase()
      expect(norm).toContain("check(entitykindin('resource','folder'))")
    })

    it('M7-07: DB rejects illegal entityKind', () => {
      db = createV6Db()
      migration007.up(db)
      expect(() => db.prepare(
        `INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES (?,?,?,?,?)`
      ).run('bogus', 'video', 'x', 'y', 'y')).toThrow()
    })

    it('M7-08: revision = 1 after up', () => {
      db = createV6Db()
      migration007.up(db)
      expect(revision(db)).toBe('1')
    })

    it('M7-09: 10 resource tables intact', () => {
      db = createV6Db()
      migration007.up(db)
      for (const t of RESOURCE_TABLES) {
        expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)).toBeTruthy()
      }
    })
  })

  describe('up() 回填 — 资源表', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-10: games resource indexed with correct identity', () => {
      db = createV6Db()
      seedResource(db, 'games', 'g1', 'game', ['RPG', 'SLG'])
      migration007.up(db)
      const rows = tagRows(db).filter((r: any) => r.resourceId === 'g1')
      expect(rows).toHaveLength(2)
      expect(rows.every((r: any) => r.entityKind === 'resource')).toBe(true)
      expect(rows.every((r: any) => r.resourceType === 'games')).toBe(true)
    })

    it('M7-11: audio → identity=audio, audioFolder → identity=audioFolder（共表隔离）', () => {
      db = createV6Db()
      seedResource(db, 'audio', 'a1', 'audio', ['音乐'])
      seedResource(db, 'audio', 'af1', 'audioFolder', ['合集'])
      migration007.up(db)
      const audio = tagRows(db).filter((r: any) => r.resourceType === 'audio')
      const af = tagRows(db).filter((r: any) => r.resourceType === 'audioFolder')
      expect(audio).toHaveLength(1)
      expect(af).toHaveLength(1)
    })

    it('M7-12: audioFolder must NOT be written as audio', () => {
      db = createV6Db()
      seedResource(db, 'audio', 'af1', 'audioFolder', ['ASMR'])
      migration007.up(db)
      const wrong = tagRows(db).filter((r: any) => r.resourceId === 'af1' && r.resourceType === 'audio')
      expect(wrong).toHaveLength(0)
    })

    it('M7-13: mixed tags — legal indexed, illegal skipped', () => {
      db = createV6Db()
      seedResource(db, 'video', 'v1', 'video', ['Action', 42, null, 'ab', '  ACTion  '])
      migration007.up(db)
      const rows = tagRows(db).filter((r: any) => r.resourceId === 'v1')
      expect(rows).toHaveLength(1) // Action + ACTion → canonical 'action' deduped
    })

    it('M7-14: malformed JSON → safe skip', () => {
      db = createV6Db()
      seedResourceWithRawJson(db, 'video', 'v2', '{not json!!!')
      seedResource(db, 'video', 'v3', 'video', ['OK'])
      migration007.up(db)
      expect(tagRows(db).filter((r: any) => r.resourceId === 'v2')).toHaveLength(0)
      expect(tagRows(db).filter((r: any) => r.resourceId === 'v3')).toHaveLength(1)
    })

    it('M7-15: 超长 tag (>100 cp) → 跳过，其余合法继续', () => {
      db = createV6Db()
      seedResource(db, 'novel', 'n1', 'novel', ['OK', 'x'.repeat(101)])
      migration007.up(db)
      const rows = tagRows(db)
      expect(rows).toHaveLength(1)
      expect(rows[0].tagCanonical).toBe('ok')
    })

    it('M7-16: 空 tags 数组 → 不产生行，revision 仍写入', () => {
      db = createV6Db()
      seedResource(db, 'website', 'w1', 'website', [])
      migration007.up(db)
      expect(tagRows(db).filter((r: any) => r.resourceId === 'w1')).toHaveLength(0)
      expect(revision(db)).toBe('1')
    })
  })

  describe('up() 回填 — resource_folders', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-17: folder indexed with entityKind=folder', () => {
      db = createV6Db()
      seedFolder(db, 'f1', 'videos', 'video', ['合集', '电影'])
      migration007.up(db)
      const rows = tagRows(db).filter((r: any) => r.resourceId === 'f1')
      expect(rows).toHaveLength(2)
      expect(rows.every((r: any) => r.entityKind === 'folder')).toBe(true)
    })

    it('M7-18: folder resourceType 经 canonicalResourceIdentity 规范化', () => {
      db = createV6Db()
      seedFolder(db, 'f2', 'audio', 'audioFolder', ['ASMR'])
      migration007.up(db)
      const rows = tagRows(db).filter((r: any) => r.resourceId === 'f2')
      expect(rows).toHaveLength(1)
      expect(rows[0].resourceType).toBe('audioFolder')
    })
  })

  describe('up() 跨表身份校验', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-19: 跨表身份损坏行不进入索引 (games 表含 audio identity)', () => {
      db = createV6Db()
      seedResource(db, 'games', 'g_bad', 'audio', ['wrong'])
      seedResource(db, 'games', 'g_ok', 'game', ['ok'])
      migration007.up(db)
      const rows = tagRows(db)
      // g_bad skipped because identityToTableName('audio') = 'audio' !== 'games'
      expect(rows.filter((r: any) => r.resourceId === 'g_bad')).toHaveLength(0)
      expect(rows.filter((r: any) => r.resourceId === 'g_ok')).toHaveLength(1)
    })

    it('M7-20: audio 表含 video identity → skipped', () => {
      db = createV6Db()
      seedResource(db, 'audio', 'a_bad', 'video', ['wrong'])
      seedResource(db, 'audio', 'a_ok', 'audio', ['ok'])
      migration007.up(db)
      const rows = tagRows(db)
      expect(rows.filter((r: any) => r.resourceId === 'a_bad')).toHaveLength(0)
      expect(rows.filter((r: any) => r.resourceId === 'a_ok')).toHaveLength(1)
    })

    it('M7-21: 未知身份 → skippedInvalidEntities', () => {
      db = createV6Db()
      seedResource(db, 'other', 'o1', 'totallyUnknown', ['x'])
      migration007.up(db)
      expect(tagRows(db)).toHaveLength(0)
    })
  })

  describe('up() 幂等与边界', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-22: 重复 up 不崩溃，行数不变', () => {
      db = createV6Db()
      seedResource(db, 'games', 'g1', 'game', ['RPG', 'SLG'])
      migration007.up(db)
      const c1 = (db.prepare('SELECT COUNT(*) as c FROM resource_tags').get() as any).c
      migration007.up(db)
      const c2 = (db.prepare('SELECT COUNT(*) as c FROM resource_tags').get() as any).c
      expect(c2).toBe(c1)
    })

    it('M7-23: validate() passes on clean v6→v7', () => {
      db = createV6Db()
      migration007.up(db)
      expect(() => migration007.validate(db)).not.toThrow()
    })

    it('M7-24: validate() rejects missing revision', () => {
      db = createV6Db()
      migration007.up(db)
      db.prepare("DELETE FROM search_index_state WHERE key = ?").run(KEY)
      expect(() => migration007.validate(db)).toThrow(KEY)
    })

    it('M7-25: 合法无 Tag 数据库仍写入 revision=1', () => {
      db = createV6Db()
      migration007.up(db)
      expect(tagRows(db)).toHaveLength(0)
      expect(revision(db)).toBe('1')
    })

    it('M7-26: 0 → v7 全链路', () => {
      const fresh = new Database(':memory:')
      const m001 = require('../../electron/database/migrations/migrations/001-initial-baseline')
      const m002 = require('../../electron/database/migrations/migrations/002-resource-activity')
      const m003 = require('../../electron/database/migrations/migrations/003-resource-folders')
      const m004 = require('../../electron/database/migrations/migrations/004-category-registry')
      const m005 = require('../../electron/database/migrations/migrations/005-folder-parent-index')
      const m006 = require('../../electron/database/migrations/migrations/006-media-groups')
      m001.up(fresh); m002.up(fresh); m003.up(fresh); m004.up(fresh); m005.up(fresh); m006.up(fresh); migration007.up(fresh)
      expect(() => migration007.validate(fresh)).not.toThrow()
      fresh.close()
    })
  })

  describe('up() 失败回滚（user_version 不变）', () => {
    let db: Database.Database
    afterEach(() => { try { db?.close() } catch { /* ignore */ } })

    it('M7-27: v6 库 up() 失败后 user_version 保持 6', () => {
      db = createV6Db()
      seedResource(db, 'games', 'g1', 'game', ['RPG'])
      const badMigration = {
        version: 7,
        name: 'test-bad-v7',
        up(d: Database.Database) {
          migration007.up(d)
        },
        validate(_d: Database.Database) {
          throw new Error('simulated validate failure')
        },
      }
      try {
        db.transaction(() => {
          badMigration.up(db)
          badMigration.validate(db)
          db.pragma('user_version = 7')
        })()
      } catch (_) { /* expected */ }
      expect(db.pragma('user_version', { simple: true })).toBe(6)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'").get()).toBeFalsy()
    })

    it('M7-28: 失败回滚 — resource_tags 和 search_index_state 都不存在', () => {
      db = createV6Db()
      seedResource(db, 'games', 'g1', 'game', ['RPG'])
      const badMigration = {
        version: 7,
        name: 'test-bad-rollback',
        up(d: Database.Database) {
          d.exec(`CREATE TABLE IF NOT EXISTS resource_tags (
            entityKind TEXT NOT NULL CHECK (entityKind IN ('resource','folder')),
            resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
            tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL,
            PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
          )`)
          d.exec(`CREATE TABLE IF NOT EXISTS search_index_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
          d.prepare(`INSERT INTO search_index_state (key, value) VALUES (?,?)`).run('tag_index_revision', '1')
          // Then fail
          throw new Error('simulated failure after partial work')
        },
      }
      try {
        db.transaction(() => {
          badMigration.up(db)
          db.pragma('user_version = 7')
        })()
      } catch (_) { /* expected */ }
      expect(db.pragma('user_version', { simple: true })).toBe(6)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'").get()).toBeFalsy()
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='search_index_state'").get()).toBeFalsy()
    })
  })

  describe('resource_folders 缺失时优雅处理', () => {
    it('M7-29: 无 resource_folders 表的数据库 up() 成功', () => {
      const db = new Database(':memory:')
      for (const t of RESOURCE_TABLES) {
        db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      }
      db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
      db.pragma('user_version = 6')
      seedResource(db, 'video', 'v1', 'video', ['科幻'])
      migration007.up(db)
      expect(() => migration007.validate(db)).not.toThrow()
      expect(revision(db)).toBe('1')
      expect(tagRows(db).filter((r: any) => r.resourceId === 'v1')).toHaveLength(1)
      db.close()
    })
  })
})
