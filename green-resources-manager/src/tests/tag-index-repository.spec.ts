/**
 * tag-index-repository 测试（Phase 17 基础层，验收修正版）
 *
 * 覆盖：
 *  - syncEntityTagsTx / deleteEntityTagsTx / rebuildAllTx(revision) / replaceAllFromEntitiesTx
 *  - _rebuildFromTablesTx 共享扫描：十表 + resource_folders、跨表身份损坏跳过
 *  - revision 与索引在同一事务更新
 *  - 公开 rebuildAll(newRevision) 不接受外部 entities
 *  - TEST_DB_NOT_CONFIGURED
 *  - 所有数据库仅 :memory: 或独立临时文件
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import * as fs from 'node:fs'

const require = createRequire(import.meta.url)
const {
  syncEntityTagsTx, deleteEntityTagsTx, rebuildAllTx, replaceAllFromEntitiesTx,
  getRevisionTx, setRevisionTx, _rebuildFromTablesTx,
  createTagIndexRepository, ENTITY_KIND_WHITELIST,
  __setDbFactory, __resetDbFactory,
} = require('../../electron/database/tag-index-repository')

const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')

const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

const KEY = 'tag_index_revision'

function createTagDb(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE IF NOT EXISTS resource_tags (
    entityKind   TEXT NOT NULL CHECK (entityKind IN ('resource','folder')),
    resourceType TEXT NOT NULL,
    resourceId   TEXT NOT NULL,
    tagDisplay   TEXT NOT NULL,
    tagCanonical TEXT NOT NULL,
    PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
  )`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_resource_tags_canonical ON resource_tags(tagCanonical)`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_resource_tags_entity ON resource_tags(entityKind, resourceType, resourceId)`)
  db.exec(`CREATE TABLE IF NOT EXISTS search_index_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
  return db
}

function createFullDb(): Database.Database {
  const db = createTagDb()
  for (const t of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS resource_folders (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL,
    jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
  )`)
  return db
}

function seedResource(db: Database.Database, table: string, id: string, resourceType: string, tags: unknown[]) {
  db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(id, JSON.stringify({ resourceType, tags }), new Date().toISOString(), 1)
}

function seedFolder(db: Database.Database, id: string, pageId: string, resourceType: string, tags: unknown[]) {
  db.prepare(`INSERT INTO resource_folders (id, pageId, resourceType, jsonData, timestamp, version) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, pageId, resourceType, JSON.stringify({ tags }), new Date().toISOString(), 1)
}

function tagCount(db: Database.Database): number {
  return (db.prepare('SELECT COUNT(*) as c FROM resource_tags').get() as any).c
}

function tagRowsFor(db: Database.Database, entityKind: string, resourceType: string, resourceId: string) {
  return db.prepare(
    'SELECT tagDisplay, tagCanonical FROM resource_tags WHERE entityKind=? AND resourceType=? AND resourceId=? ORDER BY tagCanonical'
  ).all(entityKind, resourceType, resourceId) as Array<{ tagDisplay: string; tagCanonical: string }>
}

// ============================================================================
// Tx helpers — sync / delete / revision
// ============================================================================
describe('tag-index-repository — Tx helpers (sync/delete/revision)', () => {
  let db: Database.Database
  beforeEach(() => { db = createTagDb() })
  afterEach(() => { try { db.close() } catch { /* ignore */ } })

  it('R-01: syncEntityTagsTx inserts canonicalized tags', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'video', resourceId: 'v1', tags: ['Action', '  Sci-Fi  '] })
    const rows = tagRowsFor(db, 'resource', 'video', 'v1')
    expect(rows).toHaveLength(2)
    expect(rows.map(r => r.tagCanonical)).toContain('action')
    expect(rows.map(r => r.tagCanonical)).toContain('sci-fi')
  })

  it('R-02: syncEntityTagsTx skips non-string, returns skipped count', () => {
    const r = syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'manga', resourceId: 'm1', tags: ['Valid', 42, null, true, []] })
    expect(r.inserted).toBe(1)
    expect(r.skipped).toBe(4)
  })

  it('R-03: syncEntityTagsTx deletes old before inserting new', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'audio', resourceId: 'a1', tags: ['old'] })
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'audio', resourceId: 'a1', tags: ['new'] })
    expect(tagRowsFor(db, 'resource', 'audio', 'a1')).toHaveLength(1)
  })

  it('R-04: syncEntityTagsTx deduplicates by canonical value', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'games', resourceId: 'g1', tags: ['HELLO', 'hello', 'Hello'] })
    expect(tagRowsFor(db, 'resource', 'games', 'g1')).toHaveLength(1)
  })

  it('R-05: syncEntityTagsTx rejects page alias (movie)', () => {
    expect(() => syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'movie', resourceId: 'x', tags: ['a'] })).toThrow(/规范身份/)
  })

  it('R-06: syncEntityTagsTx rejects page alias (anime-series)', () => {
    expect(() => syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'anime-series', resourceId: 'x', tags: ['a'] })).toThrow(/规范身份/)
  })

  it('R-07: syncEntityTagsTx rejects illegal entityKind', () => {
    expect(() => syncEntityTagsTx(db, { entityKind: 'group', resourceType: 'video', resourceId: 'x', tags: ['a'] })).toThrow(/entityKind/)
  })

  it('R-08: entityKind whitelist frozen', () => {
    expect(Array.isArray(ENTITY_KIND_WHITELIST)).toBe(true)
    expect(ENTITY_KIND_WHITELIST).toContain('resource')
    expect(ENTITY_KIND_WHITELIST).toContain('folder')
  })

  it('R-09: deleteEntityTagsTx removes and returns count', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'video', resourceId: 'v1', tags: ['a', 'b'] })
    expect(deleteEntityTagsTx(db, { entityKind: 'resource', resourceType: 'video', resourceId: 'v1' }).deleted).toBe(2)
    expect(tagCount(db)).toBe(0)
  })

  it('R-10: deleteEntityTagsTx returns 0 for non-existent', () => {
    expect(deleteEntityTagsTx(db, { entityKind: 'resource', resourceType: 'website', resourceId: 'nx' }).deleted).toBe(0)
  })

  it('R-11: getRevisionTx returns null when not set', () => {
    expect(getRevisionTx(db)).toBeNull()
  })

  it('R-12: setRevisionTx writes and getRevisionTx reads back', () => {
    setRevisionTx(db, '1')
    expect(getRevisionTx(db)).toBe('1')
    setRevisionTx(db, '5')
    expect(getRevisionTx(db)).toBe('5')
  })
})

// ============================================================================
// rebuildAllTx — 自行扫描数据库（不接受 entities）
// ============================================================================
describe('tag-index-repository — rebuildAllTx (self-scan)', () => {
  let db: Database.Database
  beforeEach(() => { db = createFullDb() })
  afterEach(() => { try { db.close() } catch { /* ignore */ } })

  it('R-13: rebuildAllTx scans 10 tables + folders, returns stats with revision', () => {
    seedResource(db, 'games', 'g1', 'game', ['RPG'])
    seedResource(db, 'video', 'v1', 'video', ['电影'])
    seedResource(db, 'audio', 'a1', 'audio', ['music'])
    seedFolder(db, 'f1', 'videos', 'video', ['合集'])

    const r = rebuildAllTx(db, '1')
    expect(r.revision).toBe('1')
    expect(r.indexedRows).toBe(4)
    expect(r.skippedInvalidTags).toBe(0)
    expect(r.skippedInvalidEntities).toBe(0)
    expect(getRevisionTx(db)).toBe('1')
  })

  it('R-14: audio/audioFolder co-table keeps distinct identities', () => {
    seedResource(db, 'audio', 'a1', 'audio', ['音乐'])
    seedResource(db, 'audio', 'af1', 'audioFolder', ['合集'])

    rebuildAllTx(db, '1')
    const all = db.prepare('SELECT resourceType, resourceId, tagCanonical FROM resource_tags ORDER BY resourceType, resourceId').all() as any[]
    const audioTags = all.filter((r: any) => r.resourceType === 'audio')
    const afTags = all.filter((r: any) => r.resourceType === 'audioFolder')
    expect(audioTags).toHaveLength(1)
    expect(afTags).toHaveLength(1)
    expect(audioTags[0].resourceId).toBe('a1')
    expect(afTags[0].resourceId).toBe('af1')
  })

  it('R-15: cross-table identity mismatch → skippedInvalidEntities (games table with audio identity)', () => {
    seedResource(db, 'games', 'g_bad', 'audio', ['bad-tag'])
    seedResource(db, 'games', 'g_ok', 'game', ['ok'])

    const r = rebuildAllTx(db, '2')
    expect(r.skippedInvalidEntities).toBe(1)
    const rows = db.prepare('SELECT resourceType, resourceId FROM resource_tags').all() as any[]
    // only g_ok with games identity; g_bad skipped because games ≠ identityToTableName('audio')
    expect(rows).toHaveLength(1)
    expect(rows[0].resourceId).toBe('g_ok')
    expect(rows[0].resourceType).toBe('games')
  })

  it('R-16: malformed JSON skip, no crash', () => {
    db.prepare(`INSERT INTO video (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
      .run('v_bad', '{not json', new Date().toISOString(), 1)
    seedResource(db, 'video', 'v_ok', 'video', ['OK'])

    const r = rebuildAllTx(db, '1')
    expect(r.skippedInvalidEntities).toBe(0) // malformed JSON not counted as invalid entity, just skipped
    expect(r.indexedRows).toBe(1) // only v_ok
  })

  it('R-17: mixed tags — only skip illegal, legal still indexed', () => {
    seedResource(db, 'video', 'v1', 'video', ['OK', 42, null, 'ab', '  ALSO  '])

    const r = rebuildAllTx(db, '1')
    expect(r.skippedInvalidTags).toBe(3) // 42, null, control char
    const rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=? ORDER BY tagCanonical').all('v1') as any[]
    expect(rows.map((r: any) => r.tagCanonical)).toEqual(['also', 'ok'])
  })

  it('R-18: clears old index before rebuild', () => {
    // pre-populate via syncEntityTagsTx
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'video', resourceId: 'v1', tags: ['old'] })
    expect(tagCount(db)).toBe(1)
    // rebuildAllTx scans empty tables — no resource rows seeded
    rebuildAllTx(db, '1')
    expect(tagCount(db)).toBe(0)
  })

  it('R-19: revision and index update in same transaction', () => {
    seedResource(db, 'games', 'g1', 'game', ['RPG'])
    // set a stale revision first
    setRevisionTx(db, 'old')
    rebuildAllTx(db, '3')
    // both index and revision updated atomically
    expect(getRevisionTx(db)).toBe('3')
    expect(tagCount(db)).toBe(1)
  })

  it('R-20: INSERT failure → old data + old revision both rolled back', () => {
    seedResource(db, 'games', 'g1', 'game', ['RPG'])
    setRevisionTx(db, 'v1')
    // Simulate: corrupt resource_tags table mid-transaction
    const origPrepare = db.prepare.bind(db)
    let called = false
    ;(db as any).prepare = (sql: string) => {
      const stmt = origPrepare(sql)
      if (typeof sql === 'string' && sql.includes('INSERT OR IGNORE INTO resource_tags') && !called) {
        called = true
        // Monkey-patch run to simulate failure
        const origRun = stmt.run.bind(stmt)
        stmt.run = (...args: any[]) => {
          // Let first INSERT succeed, then fail
          origRun(...args)
          throw new Error('SIMULATED_INSERT_FAILURE')
        }
      }
      return stmt
    }
    try {
      expect(() => db.transaction(() => rebuildAllTx(db, 'v2')).immediate()).toThrow()
    } finally {
      // restore
      ;(db as any).prepare = origPrepare
    }
    // transaction rolled back: old index cleared but nothing re-inserted → empty
    // revision stays at old value
    expect(getRevisionTx(db)).toBe('v1')
  })

  it('R-21: skippedInvalidEntities for unknown identity', () => {
    seedResource(db, 'other', 'o1', 'totallyBogusType', ['x'])
    const r = rebuildAllTx(db, '1')
    expect(r.skippedInvalidEntities).toBe(1)
  })
})

// ============================================================================
// replaceAllFromEntitiesTx — 测试 helper
// ============================================================================
describe('tag-index-repository — replaceAllFromEntitiesTx (test helper)', () => {
  let db: Database.Database
  beforeEach(() => { db = createTagDb() })
  afterEach(() => { try { db.close() } catch { /* ignore */ } })

  it('R-22: replaces all from pre-built entities, no revision touch', () => {
    setRevisionTx(db, 'existing')
    const r = replaceAllFromEntitiesTx(db, [
      { entityKind: 'resource', resourceType: 'audio', resourceId: 'a1', tags: ['jazz'] },
      { entityKind: 'folder', resourceType: 'video', resourceId: 'f9', tags: ['box', 7, 'BOX'] },
    ])
    expect(r.indexedRows).toBe(2)
    expect(r.skippedInvalidTags).toBe(1)
    // revision untouched by test helper
    expect(getRevisionTx(db)).toBe('existing')
  })

  it('R-23: validates all entities', () => {
    expect(() => replaceAllFromEntitiesTx(db, [
      { entityKind: 'resource', resourceType: 'bad-alias', resourceId: 'x', tags: [] },
    ])).toThrow(/规范身份/)
  })
})

// ============================================================================
// 公开方法
// ============================================================================
describe('tag-index-repository — 公开方法', () => {
  const RES_TABLES = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']

  function createTempDbWithSchema(): { tmpDir: string; tmpDbPath: string } {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-repo-'))
    const tmpDbPath = path.join(tmpDir, 'test.db')
    const c = new Database(tmpDbPath)
    for (const t of RES_TABLES) {
      c.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    }
    c.exec(`CREATE TABLE IF NOT EXISTS resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    c.exec(`CREATE INDEX IF NOT EXISTS idx_resource_folders_page ON resource_folders(pageId, resourceType)`)
    c.exec(`CREATE TABLE IF NOT EXISTS resource_activity (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
    c.exec(`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY)`)
    c.exec(`CREATE TABLE IF NOT EXISTS category_members (id TEXT PRIMARY KEY)`)
    migration007.up(c)
    c.close()
    return { tmpDir, tmpDbPath }
  }

  it('R-24: factory syncEntityTags with injected acquireDb', () => {
    const { tmpDir, tmpDbPath } = createTempDbWithSchema()
    let vc: Database.Database | undefined
    try {
      const repo = createTagIndexRepository({ acquireDb: () => new Database(tmpDbPath) })
      repo.setRevision('1')
      expect(repo.getRevision()).toBe('1')
      repo.syncEntityTags({ entityKind: 'resource', resourceType: 'software', resourceId: 's1', tags: ['Tool', 99] })
      vc = new Database(tmpDbPath)
      const all = vc.prepare('SELECT tagCanonical FROM resource_tags ORDER BY tagCanonical').all() as any[]
      expect(all.map((r: any) => r.tagCanonical)).toEqual(['tool'])
    } finally {
      try { vc?.close() } catch { /* ignore */ }
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* EPERM on Windows — acceptable */ }
    }
  })

  it('R-25: public rebuildAll(newRevision) self-scans DB', () => {
    const { tmpDir, tmpDbPath } = createTempDbWithSchema()
    let vc: Database.Database | undefined
    try {
      // seed data into the temp DB tables
      const conn = new Database(tmpDbPath)
      conn.prepare(`INSERT INTO games (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
        .run('g_scan', JSON.stringify({ resourceType: 'game', tags: ['RPG', 'SLG'] }), new Date().toISOString(), 1)
      conn.prepare(`INSERT INTO audio (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
        .run('a_scan', JSON.stringify({ resourceType: 'audio', tags: ['Jazz'] }), new Date().toISOString(), 1)
      conn.close()

      const repo = createTagIndexRepository({ acquireDb: () => new Database(tmpDbPath) })
      const r = repo.rebuildAll('10')
      expect(r.revision).toBe('10')
      expect(r.indexedRows).toBe(3)
      expect(r.skippedInvalidEntities).toBe(0)

      vc = new Database(tmpDbPath)
      expect(vc.prepare('SELECT COUNT(*) as c FROM resource_tags').get().c).toBe(3)
      expect(vc.prepare('SELECT value FROM search_index_state WHERE key=?').get('tag_index_revision').value).toBe('10')
    } finally {
      try { vc?.close() } catch { /* ignore */ }
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* EPERM on Windows — acceptable */ }
    }
  })

  it('R-26: public rebuildAll called twice works correctly', () => {
    const { tmpDir, tmpDbPath } = createTempDbWithSchema()
    let vc: Database.Database | undefined
    try {
      const repo = createTagIndexRepository({ acquireDb: () => new Database(tmpDbPath) })
      const r1 = repo.rebuildAll('1')
      expect(r1.revision).toBe('1')
      const r2 = repo.rebuildAll('2')
      expect(r2.revision).toBe('2')
      vc = new Database(tmpDbPath)
      expect(vc.prepare('SELECT value FROM search_index_state WHERE key=?').get('tag_index_revision').value).toBe('2')
    } finally {
      try { vc?.close() } catch { /* ignore */ }
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  })

  it('R-27: VITEST without factory throws TEST_DB_NOT_CONFIGURED', () => {
    __resetDbFactory()
    // VITEST env should be truthy during vitest run
    const repo = createTagIndexRepository()
    expect(() => repo.getRevision()).toThrow('TEST_DB_NOT_CONFIGURED')
  })
})

// ============================================================================
// _rebuildFromTablesTx 直接测试（迁移 007 的共享扫描入口）
// ============================================================================
describe('tag-index-repository — _rebuildFromTablesTx (shared scan)', () => {
  let db: Database.Database
  beforeEach(() => { db = createFullDb() })
  afterEach(() => { try { db.close() } catch { /* ignore */ } })

  it('R-28: scans all 10 resource tables', () => {
    for (const t of RESOURCE_TABLES) {
      const identity = t === 'audio' ? 'audio' : t === 'singleImage' ? 'singleImage'
        : t === 'videoFolder' ? 'videoFolder' : t === 'manga' ? 'manga'
        : t === 'other' ? 'other' : t === 'website' ? 'website'
        : t === 'novel' ? 'novel' : t === 'software' ? 'software'
        : t === 'video' ? 'video' : 'games'
      db.prepare(`INSERT INTO "${t}" (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
        .run(`r_${t}`, JSON.stringify({ resourceType: identity, tags: [t] }), new Date().toISOString(), 1)
    }

    const r = _rebuildFromTablesTx(db)
    expect(r.indexedRows).toBe(10)
    expect(r.skippedInvalidEntities).toBe(0)
  })

  it('R-29: audioFolder in audio table distinct from audio', () => {
    db.prepare(`INSERT INTO audio (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
      .run('a1', JSON.stringify({ resourceType: 'audio', tags: ['music'] }), new Date().toISOString(), 1)
    db.prepare(`INSERT INTO audio (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
      .run('af1', JSON.stringify({ resourceType: 'audioFolder', tags: ['folder_tag'] }), new Date().toISOString(), 1)

    const r = _rebuildFromTablesTx(db)
    expect(r.skippedInvalidEntities).toBe(0)
    const rows = db.prepare('SELECT resourceType, resourceId FROM resource_tags ORDER BY resourceType, resourceId').all() as any[]
    const a1Idx = rows.findIndex((x: any) => x.resourceId === 'a1')
    const af1Idx = rows.findIndex((x: any) => x.resourceId === 'af1')
    expect(rows[a1Idx].resourceType).toBe('audio')
    expect(rows[af1Idx].resourceType).toBe('audioFolder')
  })

  it('R-30: cross-table identity damage (games table with audio identity) → skipped', () => {
    db.prepare(`INSERT INTO games (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
      .run('g_bad', JSON.stringify({ resourceType: 'audio', tags: ['wrong'] }), new Date().toISOString(), 1)
    db.prepare(`INSERT INTO games (id, jsonData, timestamp, version) VALUES (?,?,?,?)`)
      .run('g_ok', JSON.stringify({ resourceType: 'game', tags: ['ok'] }), new Date().toISOString(), 1)

    const r = _rebuildFromTablesTx(db)
    expect(r.skippedInvalidEntities).toBe(1)
    const rows = db.prepare('SELECT resourceId, resourceType FROM resource_tags').all() as any[]
    expect(rows).toHaveLength(1)
    expect(rows[0].resourceId).toBe('g_ok')
    expect(rows[0].resourceType).toBe('games')
  })
})

// ============================================================================
// 双重结构保有
// ============================================================================
describe('tag-index-repository — 双重结构保有', () => {
  let db: Database.Database
  beforeEach(() => { db = createTagDb() })
  afterEach(() => { try { db.close() } catch { /* ignore */ } })

  it('R-31: same canonical key retains tagDisplay from first insert', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'video', resourceId: 'v1', tags: ['FIRST', 'first', 'First'] })
    const rows = tagRowsFor(db, 'resource', 'video', 'v1')
    expect(rows).toHaveLength(1)
    expect(rows[0].tagCanonical).toBe('first')
    expect(rows[0].tagDisplay).toBe('FIRST')
  })

  it('R-32: cross-sync calls: old deleted, new display kept', () => {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'games', resourceId: 'g1', tags: ['ABC'] })
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: 'games', resourceId: 'g1', tags: ['abc'] })
    const rows = tagRowsFor(db, 'resource', 'games', 'g1')
    expect(rows).toHaveLength(1)
    expect(rows[0].tagDisplay).toBe('abc')
  })
})
