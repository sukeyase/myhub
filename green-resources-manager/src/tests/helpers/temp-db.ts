/**
 * 临时数据库测试夹具
 *
 * 提供测试专用的内存或临时文件 SQLite 数据库。
 * 禁止使用真实 SaveData 数据库 — 所有测试必须使用此工具创建的临时数据库。
 *
 * 用法:
 * ```ts
 * import { createTempDatabase } from './helpers/temp-db'
 *
 * const db = createTempDatabase()
 * db.exec('CREATE TABLE test (id INTEGER PRIMARY KEY, name TEXT)')
 * // ... 执行测试查询 ...
 * await db.close() // 关闭数据库并等待清理完成
 * ```
 *
 * 注意: 此模块依赖 better-sqlite3 原生模块。
 * 运行 Vitest 前请确保已执行 npm run rebuild:node。
 */

import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './temp-dir'

export interface TempDatabase {
  /** better-sqlite3 Database 实例 */
  db: Database.Database
  /** 数据库文件路径（内存数据库时为 ':memory:'） */
  path: string
  /** 临时目录（文件数据库时），用于清理 */
  readonly tempDir?: TempDir
  /**
   * 关闭数据库并清理临时文件。
   * 返回 Promise，await 后保证数据库已关闭且临时文件已删除。
   */
  close: () => Promise<void>
}

/**
 * 创建内存数据库（速度最快，推荐用于单元测试）。
 */
export function createTempDatabase(): TempDatabase {
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')

  return {
    db,
    path: ':memory:',
    async close(): Promise<void> {
      db.close()
      // 内存数据库无需文件清理
    },
  }
}

/**
 * 创建基于临时文件的数据库。
 * 用于测试需要持久化到磁盘的场景（如迁移测试）。
 */
export function createTempFileDatabase(): TempDatabase {
  const tempDir = createTempDir()
  const dbPath = `${tempDir.path}${require('node:path').sep}test.db`

  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')

  return {
    db,
    path: dbPath,
    tempDir,
    async close(): Promise<void> {
      db.close()
      // 同步清理确保 await 后临时文件已删除
      tempDir.cleanup()
    },
  }
}

/**
 * 创建带有预置表结构的测试数据库。
 * 模拟 GreenResourcesManager 的资源数据模型。
 */
export function createTestDatabaseWithSchema(): TempDatabase {
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')

  // 资源表（使用 id + jsonData 格式）
  const RESOURCE_TABLES = [
    'games', 'manga', 'audio', 'novel', 'video',
    'software', 'website', 'singleImage', 'other', 'videoFolder',
  ]

  for (const table of RESOURCE_TABLES) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY,
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version INTEGER DEFAULT 1
      )
    `)
  }

  // 页面索引表
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_index (
      pageId TEXT NOT NULL,
      resourceType TEXT NOT NULL,
      resourceId TEXT NOT NULL,
      PRIMARY KEY (pageId, resourceType, resourceId)
    )
  `)

  // 设置表
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )
  `)

  // 成就表
  db.exec(`
    CREATE TABLE IF NOT EXISTS achievements (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT,
      description TEXT,
      unlockedAt TEXT,
      jsonData TEXT
    )
  `)

  return {
    db,
    path: ':memory:',
    async close(): Promise<void> {
      db.close()
    },
  }
}
