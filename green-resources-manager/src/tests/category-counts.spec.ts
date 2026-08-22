/**
 * Phase 14 — T-R1: getResourceCounts（category-resource-counts 的 Repository 层）
 *
 * - 系统分类 = <pageId>_page 索引表原始行数（含失效索引；表缺失 = 0）
 * - 自定义分类 = category_members 原始行数（GROUP BY；孤儿计入，原始行数语义）
 * 全部使用临时文件数据库 + __setDbFactory 注入。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/category-repository')
const { SYSTEM_CATEGORY_IDS } = require('../../electron/database/category-ids')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')

let tmp: TempDir
let dbPath: string

function openDb() {
  return new Database(dbPath)
}

function insertResource(table: string, id: string, innerType: string) {
  const db = openDb()
  try {
    db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
      .run(id, JSON.stringify({ id, resourceType: innerType, name: `res-${id}` }))
  } finally {
    db.close()
  }
}

beforeEach(async () => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  const result = await runMigrations(db, { migrations: [v1, v2, v3, v4], backupDir: tmp.mkdir('backups') })
  expect(result.ok).toBe(true)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
  vi.restoreAllMocks()
})

describe('getResourceCounts (T-R1)', () => {
  it('空库：10 个系统分类全部计数为 0（_page 表缺失 = 0）', () => {
    const result = repo.getResourceCounts()
    expect(result.ok).toBe(true)
    const counts = result.data.counts
    expect(Object.keys(counts).sort()).toEqual([...SYSTEM_CATEGORY_IDS].sort())
    for (const id of SYSTEM_CATEGORY_IDS) {
      expect(counts[id]).toBe(0)
    }
  })

  it('系统分类 = <pageId>_page 原始行数（含指向已删除资源的失效索引行；表缺失=0）', () => {
    // 迁移 001 已创建三列页面索引表 (id, resourceType, resourceId) —— 显式列名 + 唯一 id 插入
    const db = openDb()
    try {
      db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('gp-1', 'games', 'g-1')
      db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('gp-2', 'games', 'ghost-not-in-games-table')
      db.prepare('INSERT INTO single_image_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('sp-1', 'singleImage', 's-1')
      // 表缺失路径：删除一张页面索引表模拟（临时库，允许）
      db.exec('DROP TABLE IF EXISTS videos_page')
    } finally {
      db.close()
    }
    insertResource('games', 'g-1', 'game')

    const counts = repo.getResourceCounts().data.counts
    expect(counts['games']).toBe(2) // 原始行数：失效索引行计入
    expect(counts['single-image']).toBe(1) // 连字符 id → 下划线派生表
    expect(counts['videos']).toBe(0) // 表缺失 = 0
    expect(counts['audio']).toBe(0) // 存在但为空的索引表 = 0
  })

  it('自定义分类 = category_members 原始行数（孤儿关系计入）', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('games', 'g-2', 'game')
    const c1 = repo.createCategory({ displayName: '计数甲' }).data.category
    const c2 = repo.createCategory({ displayName: '计数乙' }).data.category
    repo.addMembers({ categoryId: c1.id, members: [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'game', resourceId: 'g-2' },
    ] })
    repo.addMembers({ categoryId: c2.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })

    // 制造孤儿：删除底层资源行，成员关系仍在
    const db = openDb()
    try { db.prepare("DELETE FROM games WHERE id = 'g-2'").run() } finally { db.close() }

    const counts = repo.getResourceCounts().data.counts
    expect(counts[c1.id]).toBe(2) // 孤儿计入（原始行数语义）
    expect(counts[c2.id]).toBe(1)
  })

  it('键集合 = 全部 categories.id（系统 + 自定义，含隐藏分类）', () => {
    const c1 = repo.createCategory({ displayName: '计数丙' }).data.category
    repo.updateCategory({ categoryId: c1.id, expectedVersion: 1, updates: { isHidden: true } })
    const counts = repo.getResourceCounts().data.counts
    expect(Object.keys(counts).sort()).toEqual([...SYSTEM_CATEGORY_IDS, c1.id].sort())
    expect(counts[c1.id]).toBe(0)
  })

  it('注入抛错工厂 → DATABASE_ERROR，日志仅固定标签与错误码（脱敏）', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.__setDbFactory(() => {
      const e: any = new Error('SQLITE_CANTOPEN /secret/counts.db SELECT COUNT(*) FROM games')
      throw e
    })
    const result = repo.getResourceCounts()
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_ERROR')
    expect(result.message).toBe('分类操作失败，请稍后重试')
    const logged = errSpy.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).toContain('getResourceCounts 失败: DATABASE_ERROR')
    expect(logged).not.toContain('secret')
    expect(logged).not.toContain('SELECT')
    expect(logged).not.toContain('SQLITE_CANTOPEN')
  })

  it('SQLITE_BUSY → DATABASE_BUSY', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.__setDbFactory(() => {
      const e: any = new Error('database is locked')
      e.code = 'SQLITE_BUSY'
      throw e
    })
    const result = repo.getResourceCounts()
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_BUSY')
  })
})
