/**
 * Migration 008: category-parent-hierarchy 测试（Round 23C 批 1，v4 设计 §8.3）
 *
 * 覆盖：全新库 001→008、旧库 007→008 升级兼容、部分索引、重复执行幂等、
 * 中途失败整体回滚（user_version 不前进）、注册表严格递增回归。
 * 所有数据库仅 :memory: 或独立临时目录；禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations, validateMigrations } = require('../../electron/database/migrations/migration-runner')
const { MIGRATIONS } = require('../../electron/database/migrations/index')
const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')
const v5 = require('../../electron/database/migrations/migrations/005-folder-parent-index')
const v6 = require('../../electron/database/migrations/migrations/006-media-groups')
const v7 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const v8 = require('../../electron/database/migrations/migrations/008-category-parent-hierarchy')

const THROUGH_V7 = [v1, v2, v3, v4, v5, v6, v7]
const THROUGH_V8 = [v1, v2, v3, v4, v5, v6, v7, v8]

interface ColumnInfo { name: string }
interface SqlRow { sql: string | null }
interface CountRow { c: number }

let tmp: TempDir

beforeEach(() => {
  tmp = createTempDir()
})

afterEach(() => {
  tmp.cleanup()
})

function columnsOf(db: Database.Database, table: string): string[] {
  return db.prepare("PRAGMA table_info('" + table + "')").all().map((c) => (c as ColumnInfo).name)
}

function hasIndex(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name=?").get(name)
}

function insertCustomRow(db: Database.Database, id: string, displayName: string, sortOrder: number): void {
  const now = '2026-01-01T00:00:00.000Z'
  const sql = [
    'INSERT INTO categories',
    "(id, kind, displayName, nameKey, icon, color, description,",
    "allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)",
    "VALUES (?, 'custom', ?, ?, '', '', '', '[]', ?, 0, 1, ?, ?)"
  ].join(" ")
  db.prepare(sql).run(id, displayName, displayName.toLowerCase(), sortOrder, now, now)
}

describe('Migration 008: category-parent-hierarchy', () => {
  describe('全新库 001→008', () => {
    it('M8-01: parentId 列存在、user_version=8、10 个种子全部为根（NULL）', async () => {
      const db = new Database(':memory:')
      try {
        const r = await runMigrations(db, { migrations: THROUGH_V8, backupDir: tmp.mkdir('bk') })
        expect(r.ok).toBe(true)
        if (!r.ok) return
        expect(r.toVersion).toBe(8)
        expect(db.pragma('user_version', { simple: true })).toBe(8)
        expect(columnsOf(db, 'categories')).toContain('parentId')
        const seeds = db.prepare("SELECT id, kind, parentId FROM categories WHERE kind='system' ORDER BY id").all() as Array<{ id: string; kind: string; parentId: string | null }>
        expect(seeds.length).toBe(10)
        for (const s of seeds) expect(s.parentId).toBeNull()
      } finally {
        db.close()
      }
    })

    it('M8-02: 部分索引 idx_categories_parent 存在且带 WHERE parentId IS NOT NULL', async () => {
      const db = new Database(':memory:')
      try {
        const r = await runMigrations(db, { migrations: THROUGH_V8, backupDir: tmp.mkdir('bk2') })
        expect(r.ok).toBe(true)
        expect(hasIndex(db, 'idx_categories_parent')).toBe(true)
        const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_categories_parent'").get() as SqlRow | undefined
        const norm = String((idx && idx.sql) || '').replace(/\s+/g, '').toLowerCase()
        expect(norm).toContain('whereparentidisnotnull')
        // validate 钩子在 runner 内已执行；直接再调用一次同样通过
        expect(() => v8.validate(db)).not.toThrow()
      } finally {
        db.close()
      }
    })

    it('M8-03: 迁移文件自身不设置 user_version（仅由 runner 推进）', async () => {
      const db = new Database(':memory:')
      try {
        const r0 = await runMigrations(db, { migrations: THROUGH_V7, backupDir: tmp.mkdir('bk3') })
        expect(r0.ok).toBe(true)
        expect(db.pragma('user_version', { simple: true })).toBe(7)
        v8.up(db) // 直接调用 up()：user_version 必须保持 7，由 runner 写入
        expect(db.pragma('user_version', { simple: true })).toBe(7)
      } finally {
        db.close()
      }
    })
  })

  describe('旧库 007→008 升级兼容', () => {
    it('M8-04: 既有 custom 行保持且 parentId 全部为 NULL，元数据逐字段不变，行数一致', async () => {
      const dbPath = tmp.writeFile('old.db', Buffer.alloc(0))
      fs.rmSync(dbPath)
      const seed = new Database(dbPath)
      const r0 = await runMigrations(seed, { migrations: THROUGH_V7, backupDir: tmp.mkdir('bk4') })
      expect(r0.ok).toBe(true)
      insertCustomRow(seed, 'custom-170000000000-aaaaaa01', '旧收藏甲', 11)
      insertCustomRow(seed, 'custom-170000000000-aaaaaa02', '旧收藏乙', 12)
      const beforeRows = seed.prepare('SELECT * FROM categories ORDER BY id').all() as Array<Record<string, unknown>>
      const beforeCount = (seed.prepare('SELECT COUNT(*) AS c FROM categories').get() as CountRow).c
      seed.close()

      const upgrade = new Database(dbPath)
      try {
        const r = await runMigrations(upgrade, { migrations: THROUGH_V8, backupDir: tmp.mkdir('bk5') })
        expect(r.ok).toBe(true)
        if (!r.ok) return
        expect(r.fromVersion).toBe(7)
        expect(r.toVersion).toBe(8)
        const afterRows = upgrade.prepare('SELECT * FROM categories ORDER BY id').all() as Array<Record<string, unknown>>
        expect(afterRows.length).toBe(beforeCount)
        for (const row of afterRows) expect(row.parentId).toBeNull()
        // 除新增 parentId 列外逐字段不变
        expect(afterRows.length).toBe(beforeRows.length)
        for (let i = 0; i < afterRows.length; i++) {
          for (const k of Object.keys(beforeRows[i])) {
            expect(afterRows[i][k]).toEqual(beforeRows[i][k])
          }
        }
      } finally {
        upgrade.close()
      }
    })
  })

  describe('幂等与失败回滚', () => {
    it('M8-05: 对已升级库重复执行 up() 幂等——不加列、不报错、含层级数据时不误改', async () => {
      const dbPath = tmp.writeFile('idem.db', Buffer.alloc(0))
      fs.rmSync(dbPath)
      const init = new Database(dbPath)
      const r0 = await runMigrations(init, { migrations: THROUGH_V8, backupDir: tmp.mkdir('bk6') })
      expect(r0.ok).toBe(true)
      insertCustomRow(init, 'custom-170000000000-bbbbbbb1', '幂等父', 11)
      insertCustomRow(init, 'custom-170000000000-bbbbbbb2', '幂等子', 12)
      init.prepare('UPDATE categories SET parentId = ? WHERE id = ?')
        .run('custom-170000000000-bbbbbbb1', 'custom-170000000000-bbbbbbb2')
      const snapshot = init.prepare('SELECT id, parentId FROM categories ORDER BY id').all()
      init.close()

      const again = new Database(dbPath)
      try {
        expect(() => v8.up(again)).not.toThrow()
        expect(() => v8.up(again)).not.toThrow()
        // 列只出现一次（未重复加列）
        const parentCols = columnsOf(again, 'categories').filter((c) => c === 'parentId')
        expect(parentCols.length).toBe(1)
        // 数据原样（非空 parentId 的层级数据不被幂等重跑清除）
        const after = again.prepare('SELECT id, parentId FROM categories ORDER BY id').all()
        expect(JSON.stringify(after)).toBe(JSON.stringify(snapshot))
        expect(() => v8.validate(again)).not.toThrow()
      } finally {
        again.close()
      }
    })

    it('M8-06: 中途失败整体回滚——user_version 保持 7、parentId 列消失、行数不变、备份保留', async () => {
      const dbPath = tmp.writeFile('fail.db', Buffer.alloc(0))
      fs.rmSync(dbPath)
      const seed = new Database(dbPath)
      const r0 = await runMigrations(seed, { migrations: THROUGH_V7, backupDir: tmp.mkdir('bk7') })
      expect(r0.ok).toBe(true)
      insertCustomRow(seed, 'custom-170000000000-ccccccc1', '回滚甲', 11)
      insertCustomRow(seed, 'custom-170000000000-ccccccc2', '回滚乙', 12)
      const countBefore = (seed.prepare('SELECT COUNT(*) AS c FROM categories').get() as CountRow).c
      seed.close()

      const broken = new Database(dbPath)
      try {
        // 注入确定性失败：索引名被同名表占用 → CREATE INDEX IF NOT EXISTS 报错
        // （此时加列已完成，事务必须整体回滚，加列一并撤销）
        broken.exec('CREATE TABLE idx_categories_parent (x TEXT)')
        const r = await runMigrations(broken, { migrations: THROUGH_V8, backupDir: tmp.mkdir('bk8') })
        expect(r.ok).toBe(false)
        if (r.ok) return
        expect(r.failedVersion).toBe(8)
        expect(broken.pragma('user_version', { simple: true })).toBe(7)
        expect(columnsOf(broken, 'categories')).not.toContain('parentId')
        expect((broken.prepare('SELECT COUNT(*) AS c FROM categories').get() as CountRow).c).toBe(countBefore)
        expect(r.backupPath).toBeTruthy()
        expect(fs.existsSync(String(r.backupPath))).toBe(true)
      } finally {
        broken.close()
      }
    })
  })

  describe('注册表回归', () => {
    it('M8-07: MIGRATIONS 严格递增 1..8 无断档；validateMigrations 接受', () => {
      const versions = MIGRATIONS.map((m: { version: number }) => m.version)
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
      expect(MIGRATIONS[7].name).toBe('category-parent-hierarchy')
      expect(v8.version).toBe(8)
      expect(v8.name).toBe('category-parent-hierarchy')
      expect(() => validateMigrations(MIGRATIONS, 0)).not.toThrow()
    })

    it('M8-08: 层级增量归 008 专责——001→007 后 categories 无 parentId 列', async () => {
      const db = new Database(':memory:')
      try {
        const r = await runMigrations(db, { migrations: THROUGH_V7, backupDir: tmp.mkdir('bk9') })
        expect(r.ok).toBe(true)
        expect(columnsOf(db, 'categories')).not.toContain('parentId')
      } finally {
        db.close()
      }
    })
  })
})