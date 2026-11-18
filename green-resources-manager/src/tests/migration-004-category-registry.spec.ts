/**
 * 迁移 004 — 统一分类注册表测试（Phase 13, T1 + T20）
 *
 * 所有测试使用临时数据库与临时备份目录。禁止使用真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const { MIGRATIONS } = require('../../electron/database/migrations/index')
const { CATEGORY_TABLES, SYSTEM_CATEGORY_IDS } = require('../../electron/database/category-ids')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')
const v5 = require('../../electron/database/migrations/migrations/005-folder-parent-index')

function tableNames(db: Database.Database): string[] {
  return (db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all() as Array<{ name: string }>).map((r) => r.name)
}

function tableExists(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)
}

function indexExists(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name=?").get(name)
}

function userVersion(db: Database.Database): number {
  return db.pragma('user_version', { simple: true }) as number
}

async function migrate(db: Database.Database, migrations: any[]) {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { migrations, backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

function openTempDb() {
  const tmp = createTempDir()
  const db = new Database(`${tmp.path}/test.db`)
  return { tmp, db }
}

describe('migration 004 — category registry (T1)', () => {
  it('空库 v0→5 一次到位：含 005 迁移 + user_version=5', async () => {
    const { tmp, db } = openTempDb()
    try {
      const result = await migrate(db, [v1, v2, v3, v4, v5])
      expect(result.ok).toBe(true)
      expect(result.toVersion).toBe(5)
      expect(userVersion(db)).toBe(5)

      for (const t of CATEGORY_TABLES) {
        expect(tableExists(db, t)).toBe(true)
      }
      for (const idx of ['idx_categories_order', 'idx_category_members_resource', 'idx_legacy_units_category', 'idx_category_pending_by_unit']) {
        expect(indexExists(db, idx)).toBe(true)
      }

      const seeds = db.prepare("SELECT id, kind, version FROM categories WHERE kind='system' ORDER BY sortOrder").all() as any[]
      expect(seeds.length).toBe(10)
      expect(seeds.map((s) => s.id)).toEqual([...SYSTEM_CATEGORY_IDS])
      for (const s of seeds) expect(s.version).toBe(1)
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('正式 MIGRATIONS 注册表包含 008 且严格升序（Round 23C 批 1 追加层级迁移）', () => {
    expect(MIGRATIONS.length).toBe(8)
    expect(MIGRATIONS[3].version).toBe(4)
    expect(MIGRATIONS[3].name).toBe('category-registry')
    expect(MIGRATIONS[4].version).toBe(5)
    expect(MIGRATIONS[4].name).toBe('folder-parent-index')
    expect(MIGRATIONS[5].version).toBe(6)
    expect(MIGRATIONS[5].name).toBe('media-groups')
    expect(MIGRATIONS[6].version).toBe(7)
    expect(MIGRATIONS[6].name).toBe('tag-search-index')
    expect(MIGRATIONS[7].version).toBe(8)
    expect(MIGRATIONS[7].name).toBe('category-parent-hierarchy')
    for (let i = 1; i < MIGRATIONS.length; i++) {
      expect(MIGRATIONS[i].version).toBeGreaterThan(MIGRATIONS[i - 1].version)
    }
  })

  it('带既有数据的 v3 库 → v4：资源与文件夹数据完好', async () => {
    const { tmp, db } = openTempDb()
    try {
      const r3 = await migrate(db, [v1, v2, v3])
      expect(r3.ok).toBe(true)
      db.prepare("INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)")
        .run('g-1', JSON.stringify({ id: 'g-1', resourceType: 'game', name: '旧游戏' }), null, null)
      db.prepare("INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)")
        .run('f-1', 'games', 'game', JSON.stringify({ id: 'f-1', name: '旧文件夹' }))

      const r4 = await migrate(db, [v1, v2, v3, v4])
      expect(r4.ok).toBe(true)
      expect(r4.fromVersion).toBe(3)
      expect(r4.toVersion).toBe(4)

      expect((db.prepare('SELECT COUNT(*) AS c FROM games').get() as any).c).toBe(1)
      expect((db.prepare('SELECT COUNT(*) AS c FROM resource_folders').get() as any).c).toBe(1)
      const g = db.prepare('SELECT jsonData FROM games WHERE id=?').get('g-1') as any
      expect(JSON.parse(g.jsonData).name).toBe('旧游戏')
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('重复调用 runMigrations 零变化（幂等）', async () => {
    const { tmp, db } = openTempDb()
    try {
      await migrate(db, [v1, v2, v3, v4])
      // 用户改名后再重放：种子绝不覆盖
      db.prepare("UPDATE categories SET displayName='我的游戏', nameKey='我的游戏', version=5 WHERE id='games'").run()
      const again = await migrate(db, [v1, v2, v3, v4])
      expect(again.ok).toBe(true)
      expect(again.appliedMigrations.length).toBe(0)
      expect(again.backupPath).toBeNull()
      const row = db.prepare("SELECT displayName, version FROM categories WHERE id='games'").get() as any
      expect(row.displayName).toBe('我的游戏')
      expect(row.version).toBe(5)
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('手工重放 004.up 幂等：无重复种子、无异常', async () => {
    const { tmp, db } = openTempDb()
    try {
      await migrate(db, [v1, v2, v3, v4])
      expect(() => v4.up(db)).not.toThrow()
      expect((db.prepare("SELECT COUNT(*) AS c FROM categories WHERE kind='system'").get() as any).c).toBe(10)
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('validate 在缺表/缺索引/种子数不对时抛错', async () => {
    const { tmp, db } = openTempDb()
    try {
      await migrate(db, [v1, v2, v3, v4])
      // 缺索引
      db.exec('DROP INDEX idx_legacy_units_category')
      expect(() => v4.validate(db)).toThrow()
      db.exec(`CREATE UNIQUE INDEX idx_legacy_units_category ON category_legacy_units(categoryId) WHERE categoryId IS NOT NULL`)
      expect(() => v4.validate(db)).not.toThrow()
      // 种子数不对
      db.prepare("DELETE FROM categories WHERE id='other'").run()
      expect(() => v4.validate(db)).toThrow()
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('迁移 004 失败时整体回滚：user_version 停在 3，新表不存在', async () => {
    const { tmp, db } = openTempDb()
    try {
      await migrate(db, [v1, v2, v3])
      const brokenV4 = { ...v4, validate: () => { throw new Error('boom') } }
      const result = await migrate(db, [v1, v2, v3, brokenV4])
      expect(result.ok).toBe(false)
      expect(result.failedVersion).toBe(4)
      expect(userVersion(db)).toBe(3)
      for (const t of CATEGORY_TABLES) {
        expect(tableExists(db, t)).toBe(false)
      }
      expect(result.backupPath).toBeTruthy()
    } finally {
      db.close(); tmp.cleanup()
    }
  })
})

describe('CATEGORY_TABLES 白名单覆盖（T20）', () => {
  it('004 实建新表集合 == CATEGORY_TABLES（无遗漏、无多余）', async () => {
    const { tmp, db } = openTempDb()
    try {
      await migrate(db, [v1, v2, v3])
      const before = new Set(tableNames(db))
      const r4 = await migrate(db, [v1, v2, v3, v4])
      expect(r4.ok).toBe(true)
      const after = tableNames(db)
      const added = after.filter((t) => !before.has(t)).sort()
      expect(added).toEqual([...CATEGORY_TABLES].sort())
    } finally {
      db.close(); tmp.cleanup()
    }
  })

  it('CATEGORY_TABLES 为冻结字面量数组且含全部五张表', () => {
    expect(Object.isFrozen(CATEGORY_TABLES)).toBe(true)
    expect([...CATEGORY_TABLES].sort()).toEqual([
      'categories',
      'category_legacy_sources',
      'category_legacy_units',
      'category_members',
      'category_pending_members',
    ])
  })
})
