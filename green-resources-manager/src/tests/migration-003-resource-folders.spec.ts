/**
 * 迁移 003 — resource_folders 测试
 *
 * 所有测试使用临时数据库。禁止使用真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')

function tableExists(db: Database.Database, tableName: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName)
}

function getTableInfo(db: Database.Database, tableName: string): Array<any> {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all()
}

function getColumns(db: Database.Database, tableName: string): string[] {
  return (db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>).map(c => c.name)
}

function getIndexList(db: Database.Database, tableName: string): Array<{ name: string }> {
  return db.prepare(`PRAGMA index_list("${tableName}")`).all()
}

function countRows(db: Database.Database, tableName: string): number {
  return (db.prepare(`SELECT COUNT(*) as cnt FROM "${tableName}"`).get() as { cnt: number }).cnt
}

async function migrateV0ToV3(db: Database.Database) {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { migrations: [v1, v2, v3], backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

async function migrateV0ToV2(db: Database.Database) {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

// ============================================================
// 旧格式辅助（用于创建 v2 数据库）
// ============================================================
function createV2Database(db: Database.Database): void {
  db.pragma('user_version = 0')
  // Essential tables for v1+v2 migration
  db.exec(`CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT NOT NULL)`)
  db.prepare('INSERT INTO pages VALUES (?, ?)').run('games', 'Games')
  db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT, tags TEXT, description TEXT, executablePath TEXT, isFavorite INTEGER, playCount INTEGER, totalPlayTime INTEGER, addedDate TEXT, lastPlayed TEXT, engine TEXT, coverPath TEXT)`)
  db.prepare(`INSERT INTO games VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'game-1', 'Elden Ring', JSON.stringify(['RPG', '开放世界']),
    'An epic RPG', 'D:\\Games\\Elden Ring\\eldenring.exe',
    1, 5, 1200, '2024-01-15T10:00:00.000Z', '2024-06-01T14:00:00.000Z',
    'Unreal Engine', 'D:\\Covers\\elden-ring.jpg'
  )
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('theme', JSON.stringify('dark'))
}

describe('迁移 003 — v2→v3 升级', () => {
  it('v2 升级到 v3 成功', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    // 先执行 v1+v2
    const r1 = await migrateV0ToV2(db)
    expect(r1.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(2)
    // 再执行全量（v1+v2+v3）
    const r2 = await migrateV0ToV3(db)
    expect(r2.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(3)
    expect(tableExists(db, 'resource_folders')).toBe(true)
    db.close()
  })

  it('空数据库直接迁移到 v3', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrateV0ToV3(db)
    expect(r.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(3)
    expect(tableExists(db, 'resource_folders')).toBe(true)
    db.close()
  })

  it('重复执行幂等（v3 数据库再次迁移）', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r1 = await migrateV0ToV3(db)
    expect(r1.ok).toBe(true)
    const vAfter = db.pragma('user_version', { simple: true })
    expect(vAfter).toBe(3)
    // 重复执行应无新迁移
    const r2 = await migrateV0ToV3(db)
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(r2.appliedMigrations).toHaveLength(0)
    }
    expect(db.pragma('user_version', { simple: true })).toBe(vAfter)
    db.close()
  })
})

describe('迁移 003 — resource_folders 表结构', () => {
  it('resource_folders 表所有必需列存在且类型正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateV0ToV3(db)
    const cols = getColumns(db, 'resource_folders')
    expect(cols).toContain('id')
    expect(cols).toContain('pageId')
    expect(cols).toContain('resourceType')
    expect(cols).toContain('jsonData')
    expect(cols).toContain('timestamp')
    expect(cols).toContain('version')
    // id 为主键（SQLite中PRIMARY KEY的notnull为0）
    const info = getTableInfo(db, 'resource_folders')
    const idCol = info.find((c: any) => c.name === 'id')
    expect(idCol?.pk).toBe(1)
    // NOT NULL 列（id 是 PK automatically handled, notnull flag 可能为 0）
    for (const colName of ['pageId', 'resourceType', 'jsonData']) {
      const col = info.find((c: any) => c.name === colName)
      expect(col?.notnull, `${colName} 应为 NOT NULL`).toBe(1)
    }
    db.close()
  })

  it('idx_resource_folders_page 索引存在且列顺序正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateV0ToV3(db)
    const indexes = getIndexList(db, 'resource_folders')
    const idxNames = indexes.map((i: any) => i.name)
    expect(idxNames).toContain('idx_resource_folders_page')

    const ixInfo = (db.prepare('PRAGMA index_info("idx_resource_folders_page")').all() as any[])
    ixInfo.sort((a: any, b: any) => a.seqno - b.seqno)
    const ixCols = ixInfo.map((c: any) => c.name)
    expect(ixCols).toEqual(['pageId', 'resourceType'])
    db.close()
  })

  it('PRAGMA user_version = 3 after successful migration', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrateV0ToV3(db)
    expect(r.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(3)
    db.close()
  })

  it('resource_folders 表初始为空', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateV0ToV3(db)
    expect(countRows(db, 'resource_folders')).toBe(0)
    db.close()
  })
})

describe('迁移 003 — 已有资源表不受影响', () => {
  it('迁移 v0→v3 后 games 表数据完整', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    const r = await migrateV0ToV3(db)
    expect(r.ok).toBe(true)
    // games 表存在且数据完整
    expect(tableExists(db, 'games')).toBe(true)
    const g1 = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('game-1') as any
    expect(g1).toBeTruthy()
    const json = JSON.parse(g1.jsonData)
    expect(json.name).toBe('Elden Ring')
    expect(Array.isArray(json.tags)).toBe(true)
    expect(json.tags).toContain('RPG')
    db.close()
  })

  it('迁移 v0→v3 后 settings 表数据完整', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    const r = await migrateV0ToV3(db)
    expect(r.ok).toBe(true)
    expect(tableExists(db, 'settings')).toBe(true)
    const s = db.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main') as any
    expect(s).toBeTruthy()
    expect(JSON.parse(s.jsonData).theme).toBe('dark')
    db.close()
  })

  it('迁移 v0→v3 后 resource_activity 表存在', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrateV0ToV3(db)
    expect(r.ok).toBe(true)
    expect(tableExists(db, 'resource_activity')).toBe(true)
    db.close()
  })
})

describe('迁移 003 — 错误处理与回滚', () => {
  it('同名但结构错误的 resource_folders → validate 失败回滚', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    // 先执行 v1+v2
    await migrateV0ToV2(db)
    expect(db.pragma('user_version', { simple: true })).toBe(2)

    // 手动创建错误结构的 resource_folders 表
    db.exec('CREATE TABLE resource_folders (foo TEXT, bar INTEGER)')

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2, v3], backupDir: bd.path })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.failedVersion).toBe(3)
        // May fail at CREATE INDEX (no such column) or at validate (missing column)
        expect(r.message).toMatch(/pageId|missing|结构不正确/)
      }
      // user_version 应回滚到 v2
      expect(db.pragma('user_version', { simple: true })).toBe(2)
    } finally {
      db.close()
      bd.cleanup()
    }
  })

  it('缺失索引的 resource_folders → up 自动创建索引，迁移成功', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    await migrateV0ToV2(db)
    expect(db.pragma('user_version', { simple: true })).toBe(2)

    // 手动创建结构正确但无索引的 resource_folders 表
    db.exec(`CREATE TABLE resource_folders (
      id TEXT PRIMARY KEY,
      pageId TEXT NOT NULL,
      resourceType TEXT NOT NULL,
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )`)

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2, v3], backupDir: bd.path })
      // up 的 CREATE INDEX IF NOT EXISTS 会创建缺失的索引，validate 通过
      expect(r.ok).toBe(true)
      expect(db.pragma('user_version', { simple: true })).toBe(3)
      // 验证索引已创建
      const indexes = getIndexList(db, 'resource_folders')
      expect(indexes.some(i => i.name === 'idx_resource_folders_page')).toBe(true)
    } finally {
      db.close()
      bd.cleanup()
    }
  })

  it('validate 失败后 user_version 不变', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 先执行 v1+v2
    await migrateV0ToV2(db)
    // 创建列不全的 resource_folders
    db.exec('CREATE TABLE resource_folders (id TEXT, pageId TEXT)')

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2, v3], backupDir: bd.path })
      expect(r.ok).toBe(false)
      expect(db.pragma('user_version', { simple: true })).toBe(2)
    } finally {
      db.close()
      bd.cleanup()
    }
  })

  it('迁移失败后现有资源表未被损坏', async () => {
    const db = new Database(':memory:')
    createV2Database(db)
    await migrateV0ToV2(db)
    expect(tableExists(db, 'games')).toBe(true)
    const origCount = countRows(db, 'games')

    // 创建错误结构的 resource_folders 触发 validate 失败
    db.exec('CREATE TABLE resource_folders (wrong TEXT)')

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2, v3], backupDir: bd.path })
      expect(r.ok).toBe(false)
      // games 表仍然完好
      expect(tableExists(db, 'games')).toBe(true)
      expect(countRows(db, 'games')).toBe(origCount)
      const g = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('game-1') as any
      expect(g).toBeTruthy()
    } finally {
      db.close()
      bd.cleanup()
    }
  })
})

describe('迁移 003 — 辅助列 TEXT 类型', () => {
  it('resource_folders 的 timestamp 和 version 为 TEXT 类型（可为 NULL）', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateV0ToV3(db)
    const info = getTableInfo(db, 'resource_folders')
    const tsCol = info.find((c: any) => c.name === 'timestamp')
    const verCol = info.find((c: any) => c.name === 'version')
    // timestamp/version 允许 NULL
    expect(tsCol?.notnull).toBe(0)
    expect(verCol?.notnull).toBe(0)
    // 类型为 TEXT
    const normalizeType = (t: string | undefined) => (t || '').trim().toUpperCase()
    expect(normalizeType(tsCol?.type)).toBe('TEXT')
    expect(normalizeType(verCol?.type)).toBe('TEXT')
    db.close()
  })
})

describe('迁移 003 — 禁止业务表', () => {
  it('迁移 v0→v3 后 storage_binding / favorites 不存在', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateV0ToV3(db)
    for (const t of ['storage_binding', 'favorites']) {
      expect(tableExists(db, t)).toBe(false)
    }
    db.close()
  })
})
