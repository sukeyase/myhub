/**
 * Phase 13 — sqlite.js 动态页面表入口加固测试（T12，Codex 裁决必做）
 *
 * 覆盖 4 个入口：getPageData / addResourceToPage / savePageResources / getAllTablesData。
 * 非法 pageId 一律拒绝且不产生任何 SQL 标识符；合法 pageId 行为与加固前一致。
 *
 * 全部使用临时文件数据库（__setTestDbPath seam）。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const { legacyPageIdToPageTableName, validateLegacySourcePageId } = require('../../electron/database/category-ids')

let tmp: TempDir
let dbPath: string

function tableNames(): string[] {
  const db = new Database(dbPath)
  try {
    return (db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all() as Array<{ name: string }>).map((r) => r.name)
  } finally {
    db.close()
  }
}

beforeEach(() => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'guard.db')
  const db = new Database(dbPath)
  db.close()
  sqlite.__setTestDbPath(dbPath)
})

afterEach(() => {
  sqlite.__resetTestDbPath()
  tmp.cleanup()
})

const EVIL_PAGE_IDS = [
  'bad"id',
  'x"; DROP TABLE games;--',
  'UpperCase',
  '../escape',
  'has space',
  'a'.repeat(65),
  '-leading-dash',
  '',
]

describe('非法 pageId 一律拒绝（不进入 SQL 标识符）', () => {
  it('legacyPageIdToPageTableName 对全部非法样本返回 null', () => {
    for (const id of EVIL_PAGE_IDS) {
      expect(validateLegacySourcePageId(id)).toBe(false)
      expect(legacyPageIdToPageTableName(id)).toBeNull()
    }
  })

  it('getPageData(非法 pageId) → INVALID_INPUT，且不创建任何表', async () => {
    const before = tableNames()
    for (const id of EVIL_PAGE_IDS) {
      const r = await sqlite.getPageData(id)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
    expect(tableNames()).toEqual(before)
  })

  it('addResourceToPage(非法 pageId) → INVALID_INPUT，且不创建任何表', async () => {
    const before = tableNames()
    for (const id of EVIL_PAGE_IDS) {
      const r = await sqlite.addResourceToPage(id, 'game', 'r-1')
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
    expect(tableNames()).toEqual(before)
  })

  it('savePageResources(非法 pageId) → INVALID_INPUT，且不创建任何表', async () => {
    const before = tableNames()
    for (const id of EVIL_PAGE_IDS) {
      const r = await sqlite.savePageResources(id, [])
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
    expect(tableNames()).toEqual(before)
  })

  it('getAllTablesData：pages 表中的非法 id 被跳过，不产生对应 _page 表', async () => {
    // 预置遗留 pages 表并塞入恶意 id
    const db = new Database(dbPath)
    db.exec(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT)`)
    db.prepare("INSERT INTO pages (id, name) VALUES (?, ?)").run('bad"id', '恶意页')
    db.prepare("INSERT INTO pages (id, name) VALUES (?, ?)").run('custom-1700000000000-abcdef12', '合法自定义页')
    db.close()

    const r = await sqlite.getAllTablesData()
    expect(r.ok).toBe(true)

    const names = tableNames()
    // 恶意 id 未产生任何表
    for (const n of names) {
      expect(n.includes('bad')).toBe(false)
      expect(n.includes('"')).toBe(false)
      expect(n.includes('DROP')).toBe(false)
    }
    // 合法 id 正常派生
    expect(names).toContain('custom_1700000000000_abcdef12_page')
    // 内置默认页仍然创建
    expect(names).toContain('games_page')
    expect(names).toContain('anime_series_page')
  })
})

describe('合法 pageId 行为与加固前一致（回归对比）', () => {
  it('reads a partially populated library without creating missing resource tables', async () => {
    const db = new Database(dbPath)
    try {
      db.exec(`
        CREATE TABLE games_page (id TEXT PRIMARY KEY, resourcetype TEXT, resourceid TEXT);
        CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT);
      `)
      const insert = db.prepare('INSERT INTO games_page VALUES (?, ?, ?)')
      insert.run('a', 'game', 'present')
      insert.run('b', 'audio', 'absent')
      insert.run('c', 'game', 'present')
      db.prepare('INSERT INTO games VALUES (?, ?, ?, ?)').run('present', '{"name":"同一条记录"}', '2026-11-18', '4')
    } finally {
      db.close()
    }

    const before = tableNames()
    const result = await sqlite.getPageData('games')
    expect(result.ok).toBe(true)
    expect(result.data).toEqual([
      { id: 'present', name: '同一条记录', timestamp: '2026-11-18', version: '4' },
      { id: 'present', name: '同一条记录', timestamp: '2026-11-18', version: '4' },
    ])
    expect(tableNames()).toEqual(before)
  })

  it('内置页与 custom-* 页全链路正常', async () => {
    // savePageResources：空数组=清空页面（合法路径）
    const save = await sqlite.savePageResources('games', [])
    expect(save.ok).toBe(true)

    // addResourceToPage + getPageData round-trip
    const db = new Database(dbPath)
    db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    db.prepare('INSERT OR REPLACE INTO games (id, jsonData) VALUES (?, ?)')
      .run('g-legal', JSON.stringify({ id: 'g-legal', resourceType: 'game', name: '合法资源' }))
    db.close()

    const add = await sqlite.addResourceToPage('games', 'game', 'g-legal')
    expect(add.ok).toBe(true)
    const page = await sqlite.getPageData('games')
    expect(page.ok).toBe(true)
    expect(page.data.length).toBe(1)
    expect(page.data[0].id).toBe('g-legal')

    // 连字符 id（anime-series / single-image / custom-*）正常派生
    const addCustom = await sqlite.addResourceToPage('custom-1700000000000-abcdef12', 'game', 'g-legal')
    expect(addCustom.ok).toBe(true)
    expect(tableNames()).toContain('custom_1700000000000_abcdef12_page')
    const animePage = await sqlite.getPageData('anime-series')
    expect(animePage.ok).toBe(true) // 表不存在 → 空数组，不报错（原行为）
    expect(animePage.data).toEqual([])
  })

  it('test-game 作为遗留 pageId 仍可通过（宽校验仅用于旧数据路径）', async () => {
    // validateLegacySourcePageId 接受 test-game（只读扫描/表名派生场景）
    expect(validateLegacySourcePageId('test-game')).toBe(true)
    const r = await sqlite.getPageData('test-game')
    expect(r.ok).toBe(true)
    expect(r.data).toEqual([])
  })
})
