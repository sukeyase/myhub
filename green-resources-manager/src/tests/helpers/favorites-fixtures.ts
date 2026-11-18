/**
 * Phase 12 测试夹具：按生产语句建表的临时数据库（禁止使用真实 SaveData）。
 *
 * 表结构逐字复刻 electron/database/sqlite.js（资源表 / pages / 页面索引）
 * 与 003 迁移（resource_folders），不使用已偏离生产的 createTestDatabaseWithSchema。
 */
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

export const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
] as const

export const BUILTIN_PAGE_IDS = [
  'games', 'software', 'images', 'single-image', 'videos',
  'anime-series', 'novels', 'websites', 'audio', 'other',
] as const

/** 叶子规范身份 → (资源表, 内置 pageId, 实例 resourceType) */
export const LEAF_MATRIX: Array<{ identity: string; table: string; pageId: string; rawType: string }> = [
  { identity: 'games', table: 'games', pageId: 'games', rawType: 'game' },
  { identity: 'software', table: 'software', pageId: 'software', rawType: 'software' },
  { identity: 'manga', table: 'manga', pageId: 'images', rawType: 'manga' },
  { identity: 'singleImage', table: 'singleImage', pageId: 'single-image', rawType: 'single-image' },
  { identity: 'video', table: 'video', pageId: 'videos', rawType: 'movie' },
  { identity: 'novel', table: 'novel', pageId: 'novels', rawType: 'novel' },
  { identity: 'website', table: 'website', pageId: 'websites', rawType: 'website' },
  { identity: 'audio', table: 'audio', pageId: 'audio', rawType: 'audio' },
  { identity: 'other', table: 'other', pageId: 'other', rawType: 'other' },
]

export function pageTableName(pageId: string): string {
  return `${pageId.replace(/-/g, '_')}_page`
}

/** 生产 schema 建表（资源表 + pages(空) + 内置页面索引表 + settings/user + resource_folders） */
export function createProductionSchema(db: Database.Database, extraPageIds: string[] = []): void {
  for (const t of RESOURCE_TABLES) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS "${t}" (
        id TEXT PRIMARY KEY,
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      icon TEXT,
      addedDate TEXT,
      updatedDate TEXT
    )
  `)
  for (const pageId of [...BUILTIN_PAGE_IDS, ...extraPageIds]) {
    const t = pageTableName(pageId)
    db.exec(`
      CREATE TABLE IF NOT EXISTS "${t}" (
        id TEXT PRIMARY KEY,
        resourceType TEXT NOT NULL,
        resourceId TEXT NOT NULL
      )
    `)
    db.exec(`CREATE INDEX IF NOT EXISTS "idx_${t}_resource" ON "${t}"(resourceType, resourceId)`)
  }
  for (const t of ['settings', 'user']) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS "${t}" (
        id TEXT PRIMARY KEY DEFAULT 'main',
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_folders (
      id TEXT PRIMARY KEY,
      pageId TEXT NOT NULL,
      resourceType TEXT NOT NULL,
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )
  `)
}

let seq = 0

/** 创建临时文件数据库（含生产 schema）；返回路径与清理函数 */
export function createSchemaDbFile(extraPageIds: string[] = []): { dbPath: string; dir: string; cleanup: () => void } {
  seq++
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `grm-fav-${process.pid}-${seq}-`))
  const dbPath = path.join(dir, 'test.db')
  const db = new Database(dbPath)
  createProductionSchema(db, extraPageIds)
  db.close()
  return {
    dbPath,
    dir,
    cleanup: () => {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    },
  }
}

export function insertResourceRow(
  db: Database.Database,
  table: string,
  id: string,
  obj: Record<string, unknown> | string,
  opts: { timestamp?: string | null; version?: string | null } = {}
): void {
  const jsonData = typeof obj === 'string' ? obj : JSON.stringify(obj)
  db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(id, jsonData, opts.timestamp ?? new Date().toISOString(), opts.version ?? null)
}

export function insertPageIndex(db: Database.Database, pageId: string, tableName: string, resourceId: string): void {
  const t = pageTableName(pageId)
  const rowId = `idx_${tableName}_${resourceId}_${Math.floor(Math.random() * 1e9)}`
  db.prepare(`INSERT INTO "${t}" (id, resourceType, resourceId) VALUES (?, ?, ?)`)
    .run(rowId, tableName, resourceId)
}

/** 最小合法资源 jsonData */
export function makeResourceJson(rawType: string, id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: `资源-${id}`,
    description: '',
    tags: [],
    resourcePath: `D:\\test\\${id}`,
    resourceType: rawType,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    ...overrides,
  }
}
