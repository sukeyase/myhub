/**
 * 迁移 002 — resource_activity 测试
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

function tableExists(db: Database.Database, tableName: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName)
}
function getTableInfo(db: Database.Database, tableName: string): Array<any> {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all()
}
function getIndexList(db: Database.Database, tableName: string): Array<any> {
  return db.prepare(`PRAGMA index_list("${tableName}")`).all()
}
function getIndexInfo(db: Database.Database, indexName: string): Array<any> {
  return db.prepare(`PRAGMA index_info("${indexName}")`).all()
}

async function migrateV1(db: Database.Database) {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { migrations: [v1], backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

async function migrateFull(db: Database.Database) {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

describe('迁移 002 — v1→v2 升级', () => {
  it('v1 升级到 v2 成功', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 先执行 v1
    const r1 = await migrateV1(db)
    expect(r1.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(1)
    // 再执行全量（v1+v2）
    const r2 = await migrateFull(db)
    expect(r2.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(2)
    expect(tableExists(db, 'resource_activity')).toBe(true)
    db.close()
  })

  it('空数据库直接迁移到 v2', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrateFull(db)
    expect(r.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(2)
    expect(tableExists(db, 'resource_activity')).toBe(true)
    db.close()
  })

  it('重复执行幂等（v2 数据库再次迁移）', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r1 = await migrateFull(db)
    expect(r1.ok).toBe(true)
    const vAfter = db.pragma('user_version', { simple: true })
    // 重复执行应无新迁移
    const r2 = await migrateFull(db)
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(r2.appliedMigrations).toHaveLength(0)
    }
    expect(db.pragma('user_version', { simple: true })).toBe(vAfter)
    db.close()
  })
})

describe('迁移 002 — 表结构', () => {
  it('resource_activity 表所有必需列存在且类型正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateFull(db)
    const info = getTableInfo(db, 'resource_activity')
    const cols = info.map((c: any) => c.name)
    expect(cols).toContain('id')
    expect(cols).toContain('resourceId')
    expect(cols).toContain('resourceType')
    expect(cols).toContain('pageId')
    expect(cols).toContain('action')
    expect(cols).toContain('occurredAt')
    // id 为主键
    const idCol = info.find((c: any) => c.name === 'id')
    expect(idCol?.pk).toBe(1)
    // NOT NULL
    for (const colName of ['resourceId', 'resourceType', 'pageId', 'action', 'occurredAt']) {
      const col = info.find((c: any) => c.name === colName)
      expect(col?.notnull, `${colName} 应为 NOT NULL`).toBe(1)
    }
    db.close()
  })

  it('action CHECK 约束拒绝非法值', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateFull(db)
    // 尝试插入非法 action
    expect(() => {
      db.prepare(
        `INSERT INTO resource_activity (id, resourceId, resourceType, pageId, action, occurredAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run('test-1', 'r1', 'games', 'games', 'invalid_action', new Date().toISOString())
    }).toThrow()
    db.close()
  })

  it('action CHECK 约束允许合法值', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateFull(db)
    for (const action of ['view', 'open', 'play', 'read']) {
      expect(() => {
        db.prepare(
          `INSERT INTO resource_activity (id, resourceId, resourceType, pageId, action, occurredAt)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(`test-${action}`, 'r1', 'games', 'games', action, new Date().toISOString())
      }).not.toThrow()
    }
    db.close()
  })

  it('三个索引存在且列顺序正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrateFull(db)
    const indexes = getIndexList(db, 'resource_activity')
    const idxNames = indexes.map((i: any) => i.name)

    // idx_activity_occurred
    expect(idxNames).toContain('idx_activity_occurred')
    const occurredCols = getIndexInfo(db, 'idx_activity_occurred')
      .sort((a: any, b: any) => a.seqno - b.seqno)
      .map((c: any) => c.name)
    expect(occurredCols).toEqual(['occurredAt'])

    // idx_activity_resource
    expect(idxNames).toContain('idx_activity_resource')
    const resourceCols = getIndexInfo(db, 'idx_activity_resource')
      .sort((a: any, b: any) => a.seqno - b.seqno)
      .map((c: any) => c.name)
    expect(resourceCols).toEqual(['resourceId', 'resourceType', 'occurredAt'])

    // idx_activity_page
    expect(idxNames).toContain('idx_activity_page')
    const pageCols = getIndexInfo(db, 'idx_activity_page')
      .sort((a: any, b: any) => a.seqno - b.seqno)
      .map((c: any) => c.name)
    expect(pageCols).toEqual(['pageId', 'occurredAt'])

    db.close()
  })
})

describe('迁移 002 — 错误结构回滚', () => {
  it('同名但结构错误的表 → validate 失败回滚', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')

    // 先执行 v1
    await migrateV1(db)
    expect(db.pragma('user_version', { simple: true })).toBe(1)

    // 手动创建错误结构的 resource_activity 表
    db.exec('CREATE TABLE resource_activity (foo TEXT, bar INTEGER)')

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.failedVersion).toBe(2)
        expect(r.message).toMatch(/结构不正确|约束校验/)
      }
      // user_version 应回滚到 v1
      expect(db.pragma('user_version', { simple: true })).toBe(1)
    } finally {
      db.close()
      bd.cleanup()
    }
  })

  it('validate 失败后 user_version 不变', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')

    // 先执行 v1
    await migrateV1(db)
    // 创建列不全的 resource_activity
    db.exec('CREATE TABLE resource_activity (id TEXT, resourceId TEXT)')

    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
      expect(db.pragma('user_version', { simple: true })).toBe(1)
    } finally {
      db.close()
      bd.cleanup()
    }
  })
})

describe('迁移 002 — action CHECK 约束验证', () => {
  function createDbWithCustomActivityTable(ddl: string): Database.Database {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, name TEXT NOT NULL)')
    db.exec('DROP TABLE IF EXISTS resource_activity')
    db.exec(ddl)
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_occurred ON resource_activity(occurredAt)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_resource ON resource_activity(resourceId, resourceType, occurredAt)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_page ON resource_activity(pageId, occurredAt)')
    return db
  }

  it('同列结构但完全没有 CHECK → validate 必须失败', async () => {
    const db = createDbWithCustomActivityTable(
      'CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)'
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.message).toMatch(/CHECK/)
    } finally { db.close(); bd.cleanup() }
  })

  it('正确 CHECK 通过', async () => {
    const db = createDbWithCustomActivityTable(
      "CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read')), occurredAt TEXT NOT NULL)"
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(true)
    } finally { db.close(); bd.cleanup() }
  })

  it('validate 失败时 user_version 不变化', async () => {
    const db = createDbWithCustomActivityTable(
      'CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)'
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
      expect(db.pragma('user_version', { simple: true })).toBe(1)
    } finally { db.close(); bd.cleanup() }
  })
})

describe('迁移 002 — 回归测试：非法 CHECK', () => {
  function createDbForCheckTest(ddl: string): Database.Database {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, name TEXT NOT NULL)')
    db.exec('DROP TABLE IF EXISTS resource_activity')
    db.exec(ddl)
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_occurred ON resource_activity(occurredAt)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_resource ON resource_activity(resourceId, resourceType, occurredAt)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_activity_page ON resource_activity(pageId, occurredAt)')
    return db
  }

  it("多出 delete → CHECK(action IN ('view','open','play','read','delete')) → 必须失败", async () => {
    const db = createDbForCheckTest(
      "CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read','delete')), occurredAt TEXT NOT NULL)"
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
    } finally { db.close(); bd.cleanup() }
  })

  it("缺少 read → CHECK(action IN ('view','open','play')) → 必须失败", async () => {
    const db = createDbForCheckTest(
      "CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play')), occurredAt TEXT NOT NULL)"
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
    } finally { db.close(); bd.cleanup() }
  })

  it("大写值 → CHECK(action IN ('VIEW','open','play','read')) → 必须失败", async () => {
    const db = createDbForCheckTest(
      "CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('VIEW','open','play','read')), occurredAt TEXT NOT NULL)"
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
    } finally { db.close(); bd.cleanup() }
  })

  it('没有 CHECK → 必须失败', async () => {
    const db = createDbForCheckTest(
      'CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)'
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(false)
    } finally { db.close(); bd.cleanup() }
  })

  it('正确四项 → 必须通过', async () => {
    const db = createDbForCheckTest(
      "CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read')), occurredAt TEXT NOT NULL)"
    )
    const bd = createTempDir()
    try {
      const r = await runMigrations(db, { migrations: [v1, v2], backupDir: bd.path })
      expect(r.ok).toBe(true)
    } finally { db.close(); bd.cleanup() }
  })
})
