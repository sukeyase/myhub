/**
 * Phase 13 — 遗留分类数据导入测试（T10a–T10h、T14–T18）
 *
 * 全部文件来源经临时目录注入（saveDataDir / appConfigDir），
 * 数据库为临时文件库（__setDbFactory）。禁止读取真实 configs 与 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/category-repository')
const legacy = require('../../electron/database/category-legacy-import')
const { CUSTOM_CATEGORY_ID_RE, validateCategoryId } = require('../../electron/database/category-ids')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')

const FIXED_NOW = 1700000000000

let tmp: TempDir
let dbPath: string
let saveDataDir: string
let appConfigDir: string

function openDb() {
  return new Database(dbPath)
}

function runImport() {
  return legacy.importLegacySources({ saveDataDir, appConfigDir, nowMs: FIXED_NOW })
}

function reconcile() {
  return legacy.reconcilePendingMembers({ nowMs: FIXED_NOW })
}

// ---------- 夹具构造（全部在临时目录内） ----------

function writeConfigPage(fileName: string, cfg: Record<string, unknown>) {
  fs.writeFileSync(path.join(appConfigDir, 'pages', fileName), JSON.stringify(cfg), 'utf8')
}

function writePageOrder(entries: unknown) {
  fs.writeFileSync(path.join(appConfigDir, 'pages', 'pageOrder.json'), JSON.stringify(entries), 'utf8')
}

function writeSettingsPages(entries: unknown) {
  fs.writeFileSync(path.join(saveDataDir, 'Settings', 'pages.json'),
    typeof entries === 'string' ? entries : JSON.stringify(entries), 'utf8')
}

function writePageDataJson(pageId: string, content: unknown) {
  fs.writeFileSync(path.join(saveDataDir, 'pages', `${pageId}.json`),
    typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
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

function insertPagesTableRow(id: string, name: string, description = '', icon = '') {
  const db = openDb()
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT)`)
    db.prepare('INSERT OR REPLACE INTO pages (id, name, description, icon, addedDate) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, description, icon, '2025-01-01T00:00:00.000Z')
  } finally {
    db.close()
  }
}

function createDynamicPageTable(pageId: string, rows: Array<{ resourceType: string; resourceId: string }>) {
  const tableName = `${pageId.replace(/-/g, '_')}_page`
  const db = openDb()
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS "${tableName}" (
      id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
    const insert = db.prepare(`INSERT INTO "${tableName}" (id, resourceType, resourceId) VALUES (?, ?, ?)`)
    rows.forEach((r, i) => insert.run(`row-${i}`, r.resourceType, r.resourceId))
  } finally {
    db.close()
  }
}

/** 向已存在的动态页面表追加成员行（id 唯一，避免与 createDynamicPageTable 的 row-N 冲突） */
function appendDynamicPageRows(pageId: string, rows: Array<{ resourceType: string; resourceId: string }>) {
  const tableName = `${pageId.replace(/-/g, '_')}_page`
  const db = openDb()
  try {
    const insert = db.prepare(`INSERT INTO "${tableName}" (id, resourceType, resourceId) VALUES (?, ?, ?)`)
    rows.forEach((r, i) => insert.run(`late-${r.resourceId}-${i}`, r.resourceType, r.resourceId))
  } finally {
    db.close()
  }
}

function getUnit(key: string) {
  const db = openDb()
  try {
    return db.prepare('SELECT * FROM category_legacy_units WHERE legacyPageKey=?').get(key) as any
  } finally {
    db.close()
  }
}

function getSources(key: string) {
  const db = openDb()
  try {
    return db.prepare('SELECT sourceKind, status, detail FROM category_legacy_sources WHERE legacyPageKey=? ORDER BY sourceKind').all(key) as any[]
  } finally {
    db.close()
  }
}

function customCategories() {
  const db = openDb()
  try {
    return db.prepare("SELECT * FROM categories WHERE kind='custom' ORDER BY id").all() as any[]
  } finally {
    db.close()
  }
}

function membersOf(categoryId: string) {
  const db = openDb()
  try {
    return db.prepare('SELECT resourceType, resourceId FROM category_members WHERE categoryId=? ORDER BY resourceType, resourceId').all(categoryId) as any[]
  } finally {
    db.close()
  }
}

function pendingOf(categoryId: string) {
  const db = openDb()
  try {
    return db.prepare('SELECT resourceType, resourceId, reason FROM category_pending_members WHERE categoryId=? ORDER BY resourceId').all(categoryId) as any[]
  } finally {
    db.close()
  }
}

/** 全库快照（幂等对比用；FIXED_NOW 固定时间使快照可严格相等） */
function dumpAll() {
  const db = openDb()
  try {
    const dump: Record<string, unknown[]> = {}
    for (const t of ['categories', 'category_members', 'category_legacy_units', 'category_legacy_sources', 'category_pending_members']) {
      dump[t] = db.prepare(`SELECT * FROM "${t}" ORDER BY 1, 2`).all()
    }
    return JSON.stringify(dump)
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
  saveDataDir = tmp.mkdir('SaveData')
  appConfigDir = tmp.mkdir('configs')
  fs.mkdirSync(path.join(saveDataDir, 'Settings'), { recursive: true })
  fs.mkdirSync(path.join(saveDataDir, 'pages'), { recursive: true })
  fs.mkdirSync(path.join(saveDataDir, 'CustomPages'), { recursive: true })
  fs.mkdirSync(path.join(appConfigDir, 'pages'), { recursive: true })
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
})

// ---------------------------------------------------------------------------
// T10a / T10b: 当前页面 JSON 与 pageOrder 迁移（一次性应用）
// ---------------------------------------------------------------------------

describe('S1/S2 系统显示元数据一次性迁移 (T10a/T10b)', () => {
  it('T10a: 自定义名称/图标迁入注册表；用户随后改名不被再次覆盖', () => {
    writeConfigPage('singleImagePage.json', {
      id: 'single-image', name: '单图喵', icon: '🐱', description: '自定义描述', resourceTypes: ['SingleImage'],
    })
    const r1 = runImport()
    expect(r1.ok).toBe(true)
    let cat = repo.getCategory('single-image').data.category
    expect(cat.displayName).toBe('单图喵')
    expect(cat.icon).toBe('🐱')
    expect(cat.description).toBe('自定义描述')
    expect(getSources('single-image').find((s) => s.sourceKind === 'page-config')?.status).toBe('consumed')

    // 用户经注册表改名
    const upd = repo.updateCategory({
      categoryId: 'single-image', expectedVersion: cat.version, updates: { displayName: '仅单图' },
    })
    expect(upd.ok).toBe(true)

    // 再跑导入：一次性语义 —— 不被 configs JSON 冲掉
    const r2 = runImport()
    expect(r2.ok).toBe(true)
    cat = repo.getCategory('single-image').data.category
    expect(cat.displayName).toBe('仅单图')
  })

  it('T10b: pageOrder 排序与隐藏迁移（fileName 大小写不敏感）；缺条目页面保持种子顺序', () => {
    writeConfigPage('GamePage.json', { id: 'games', name: '游戏', icon: '🎮', resourceTypes: ['Game'] })
    // 注意：order 条目引用小写 gamePage.json，而磁盘文件是 GamePage.json（复刻 P6 现状）
    writePageOrder([{ fileName: 'gamePage.json', order: 7, isDefault: true, isHidden: true }])
    const r = runImport()
    expect(r.ok).toBe(true)
    const games = repo.getCategory('games').data.category
    expect(games.sortOrder).toBe(7)
    expect(games.isHidden).toBe(true)
    // 未在 pageOrder 中的页面保持种子顺序
    expect(repo.getCategory('audio').data.category.sortOrder).toBe(9)
    expect(getSources('games').find((s) => s.sourceKind === 'page-order')?.status).toBe('consumed')
  })
})

// ---------------------------------------------------------------------------
// T10c / T14: pages 表 + 动态表成员 + 多来源合并为一个逻辑单元
// ---------------------------------------------------------------------------

describe('多来源逻辑单元合并 (T10c/T14)', () => {
  it('T10c: S4 元数据 + S5/S6 成员一体导入（同一事务）', () => {
    const key = 'custom-1699000000000-aabbccdd'
    insertResource('games', 'g-1', 'game')
    insertResource('games', 'g-2', 'game')
    insertResource('novel', 'n-1', 'novel')
    insertPagesTableRow(key, '旧库分类', '来自 pages 表', '📀')
    createDynamicPageTable(key, [
      { resourceType: 'games', resourceId: 'g-1' },   // 历史表名形式
      { resourceType: 'game', resourceId: 'g-2' },    // 别名形式
    ])
    writePageDataJson(key, [
      { id: 'g-2', resourceType: 'game' },            // 与 S5 重复 → 去重
      { id: 'n-1', resourceType: 'novel' },
    ])

    const r = runImport()
    expect(r.ok).toBe(true)
    const unit = getUnit(key)
    expect(unit.status).toBe('imported')
    expect(unit.unitKind).toBe('custom')
    const cat = customCategories().find((c) => c.id === unit.categoryId)
    expect(cat.displayName).toBe('旧库分类')
    expect(membersOf(unit.categoryId)).toEqual([
      { resourceType: 'games', resourceId: 'g-1' },
      { resourceType: 'games', resourceId: 'g-2' },
      { resourceType: 'novel', resourceId: 'n-1' },
    ])
  })

  it('T14: 同一 pageId 跨 S3+S4+S5+S6 → 恰 1 个分类、1 条单元、4 条 source 行', () => {
    const key = 'custom-1690000000000-cafebabe'
    insertResource('games', 'g-t14', 'game')
    writeSettingsPages([{ id: key, name: '全来源', icon: '🧩', type: 'Game', order: 3 }])
    insertPagesTableRow(key, '旧名（应被S3覆盖）')
    createDynamicPageTable(key, [{ resourceType: 'game', resourceId: 'g-t14' }])
    writePageDataJson(key, [{ id: 'g-t14', resourceType: 'game' }])

    const r = runImport()
    expect(r.ok).toBe(true)

    const customs = customCategories()
    expect(customs.length).toBe(1)
    expect(customs[0].displayName).toBe('全来源')      // S3 > S4
    expect(JSON.parse(customs[0].allowedResourceTypes)).toEqual(['games'])

    const unit = getUnit(key)
    expect(unit.categoryId).toBe(customs[0].id)
    const sources = getSources(key)
    const byKind = Object.fromEntries(sources.map((s) => [s.sourceKind, s.status]))
    expect(byKind['settings-pages-json']).toBe('consumed')
    expect(byKind['sqlite-pages-table']).toBe('skipped')  // SUPERSEDED_BY_SETTINGS_PAGES
    expect(JSON.parse(sources.find((s) => s.sourceKind === 'sqlite-pages-table').detail).reason)
      .toBe('SUPERSEDED_BY_SETTINGS_PAGES')
    expect(byKind['page-index-members']).toBe('consumed')
    expect(byKind['page-data-json']).toBe('consumed')

    expect(membersOf(customs[0].id).length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// T10d: 多来源冲突优先级与 nameKey 冲突
// ---------------------------------------------------------------------------

describe('冲突优先级 (T10d)', () => {
  it('系统 id 出现在 S3 → 忽略并记 SYSTEM_HANDLED_BY_ACTIVE_CONFIG；名称冲突走后缀', () => {
    writeSettingsPages([
      { id: 'games', name: '旧游戏名（应被忽略）', type: 'Game', order: 1 },
      { id: 'custom-1691000000000-11111111', name: '重复名', type: 'Novel', order: 2 },
      { id: 'custom-1692000000000-22222222', name: '重复名', type: 'Video', order: 3 },
    ])
    const r = runImport()
    expect(r.ok).toBe(true)

    // 系统分类名未被 S3 覆盖
    expect(repo.getCategory('games').data.category.displayName).toBe('游戏')
    expect(getSources('games').find((s) => s.sourceKind === 'settings-pages-json')?.status).toBe('skipped')

    // 两个自定义分类都导入；第二个带 ·后缀
    const customs = customCategories()
    expect(customs.length).toBe(2)
    const names = customs.map((c) => c.displayName).sort()
    expect(names[0]).toBe('重复名')
    expect(names[1].startsWith('重复名·')).toBe(true)
    expect(names[1].length).toBe('重复名·'.length + 4)
  })
})

// ---------------------------------------------------------------------------
// T10e: 重复启动不重复导入
// ---------------------------------------------------------------------------

describe('幂等 (T10e)', () => {
  it('连续运行 3 次：第 2/3 次全库零变化', () => {
    writeConfigPage('gamePage.json', { id: 'games', name: '游戏', icon: '🎮', resourceTypes: ['Game'] })
    writePageOrder([{ fileName: 'gamePage.json', order: 1, isDefault: true, isHidden: false }])
    insertResource('games', 'g-idem', 'game')
    writeSettingsPages([{ id: 'custom-1693000000000-33333333', name: '幂等分类', type: 'Game', order: 1 }])
    createDynamicPageTable('custom-1693000000000-33333333', [{ resourceType: 'game', resourceId: 'g-idem' }])

    expect(runImport().ok).toBe(true)
    const dump1 = dumpAll()
    expect(runImport().ok).toBe(true)
    const dump2 = dumpAll()
    expect(runImport().ok).toBe(true)
    const dump3 = dumpAll()
    expect(dump2).toBe(dump1)
    expect(dump3).toBe(dump1)
  })
})

// ---------------------------------------------------------------------------
// T10f / T15: tombstone 防复活（含晚到来源）
// ---------------------------------------------------------------------------

describe('tombstone 防复活 (T10f/T15)', () => {
  it('删除已导入分类后重启不复活；之后才出现的新来源同样不复活', () => {
    const key = 'custom-1694000000000-44444444'
    writeSettingsPages([{ id: key, name: '将被删除', type: 'Game', order: 1 }])
    expect(runImport().ok).toBe(true)
    const unit1 = getUnit(key)
    expect(unit1.status).toBe('imported')
    const categoryId = unit1.categoryId

    const del = repo.deleteCategory({ categoryId, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(getUnit(key).status).toBe('tombstone')

    // T10f: 重启（重跑导入）不复活
    expect(runImport().ok).toBe(true)
    expect(customCategories().length).toBe(0)
    expect(getUnit(key).status).toBe('tombstone')

    // T15: 此后才首次出现的另一来源（S6 文件 + 动态表）也不得复活
    insertResource('games', 'g-late', 'game')
    createDynamicPageTable(key, [{ resourceType: 'game', resourceId: 'g-late' }])
    writePageDataJson(key, [{ id: 'g-late', resourceType: 'game' }])
    expect(runImport().ok).toBe(true)
    expect(customCategories().length).toBe(0)
    expect(getUnit(key).status).toBe('tombstone')
    const sources = getSources(key)
    for (const kind of ['page-index-members', 'page-data-json']) {
      const s = sources.find((x) => x.sourceKind === kind)
      expect(s.status).toBe('skipped')
      expect(JSON.parse(s.detail).reason).toBe('TOMBSTONED')
    }
    // 成员未被回写
    const db = openDb()
    try {
      expect((db.prepare('SELECT COUNT(*) AS c FROM category_members').get() as any).c).toBe(0)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// T10g: 源损坏 → failed 可重试；源文件不被修改
// ---------------------------------------------------------------------------

describe('失败与重试 (T10g)', () => {
  it('S6 损坏 → 该单元 failed、其他单元正常；修复后重跑转 imported；源文件字节不变', () => {
    const badKey = 'custom-1695000000000-55555555'
    const goodKey = 'custom-1696000000000-66666666'
    insertResource('games', 'g-good', 'game')
    insertPagesTableRow(badKey, '损坏单元')
    writePageDataJson(badKey, '{ not valid json')
    writeSettingsPages([{ id: goodKey, name: '健康单元', type: 'Game', order: 1 }])
    createDynamicPageTable(goodKey, [{ resourceType: 'game', resourceId: 'g-good' }])

    const badFile = path.join(saveDataDir, 'pages', `${badKey}.json`)
    const hashBefore = crypto.createHash('sha256').update(fs.readFileSync(badFile)).digest('hex')

    const r1 = runImport()
    expect(r1.ok).toBe(true)
    expect(getUnit(badKey).status).toBe('failed')
    expect(JSON.parse(getUnit(badKey).detail).reason).toBe('PAGE_DATA_UNREADABLE')
    expect(getUnit(goodKey).status).toBe('imported')
    expect(customCategories().length).toBe(1) // 只有健康单元

    // 源文件从未被写入/修改
    const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(badFile)).digest('hex')
    expect(hashAfter).toBe(hashBefore)

    // 修复源文件 → 重跑自动转 imported
    insertResource('games', 'g-fixed', 'game')
    writePageDataJson(badKey, [{ id: 'g-fixed', resourceType: 'game' }])
    const r2 = runImport()
    expect(r2.ok).toBe(true)
    const unit = getUnit(badKey)
    expect(unit.status).toBe('imported')
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-fixed' }])
  })

  it('Settings/pages.json 整体损坏 → 结构化 warning，不抛异常，下次可重试', () => {
    writeSettingsPages('not-json-at-all{{{')
    const r = runImport()
    expect(r.ok).toBe(true)
    expect(r.report.warnings.some((w: any) => w.code === 'LEGACY_PAGES_UNREADABLE')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// T10h: test-game 安全映射
// ---------------------------------------------------------------------------

describe('test-game 安全映射 (T10h)', () => {
  it('仅有空 test_game_page 表 → skipped(NO_REAL_DATA)，不建分类', () => {
    createDynamicPageTable('test-game', [])
    const r = runImport()
    expect(r.ok).toBe(true)
    const unit = getUnit('test-game')
    expect(unit.status).toBe('skipped')
    expect(JSON.parse(unit.detail).reason).toBe('NO_REAL_DATA')
    expect(unit.categoryId).toBeNull()
    expect(customCategories().length).toBe(0)
  })

  it('有真实成员 → 生成合法 custom-* 新 id + 单元映射 + 成员导入；test-game 永不作为 categories.id', () => {
    insertResource('games', 'g-tg', 'game')
    writeSettingsPages([{ id: 'test-game', name: '测试游戏', type: 'Game', order: 11 }])
    createDynamicPageTable('test-game', [{ resourceType: 'game', resourceId: 'g-tg' }])

    const r = runImport()
    expect(r.ok).toBe(true)
    const unit = getUnit('test-game')
    expect(unit.unitKind).toBe('legacy-alias')
    expect(unit.status).toBe('imported')
    expect(unit.categoryId).not.toBe('test-game')
    expect(CUSTOM_CATEGORY_ID_RE.test(unit.categoryId)).toBe(true)
    expect(validateCategoryId('test-game')).toBe(false)

    const cat = customCategories().find((c) => c.id === unit.categoryId)
    expect(cat.displayName).toBe('测试游戏')
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-tg' }])

    // 多来源 test-game 只映射到这一个分类（再跑一遍也不新建）
    expect(runImport().ok).toBe(true)
    expect(customCategories().length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// 修复轮（问题一）：skipped(NO_REAL_DATA) 非终态 —— 同一来源晚到数据重新评估
// ---------------------------------------------------------------------------

describe('NO_REAL_DATA 非终态：同一来源晚到数据重新评估（修复轮）', () => {
  it('空 test_game_page → skipped(NO_REAL_DATA) → 同一表出现成员 → 第二次导入恰建 1 个合法 custom-* 分类；第三次幂等；consumed 来源不重扫', () => {
    // 第 1 次：空动态表 → 单元与来源均 skipped(NO_REAL_DATA)，不建分类
    createDynamicPageTable('test-game', [])
    expect(runImport().ok).toBe(true)
    let unit = getUnit('test-game')
    expect(unit.status).toBe('skipped')
    expect(JSON.parse(unit.detail).reason).toBe('NO_REAL_DATA')
    expect(unit.categoryId).toBeNull()
    expect(customCategories().length).toBe(0)
    const s5Row1 = getSources('test-game').find((s) => s.sourceKind === 'page-index-members')
    expect(s5Row1.status).toBe('skipped')
    expect(JSON.parse(s5Row1.detail).reason).toBe('NO_REAL_DATA')

    // 同一 S5 动态表随后出现真实成员
    insertResource('games', 'g-late-tg', 'game')
    appendDynamicPageRows('test-game', [{ resourceType: 'game', resourceId: 'g-late-tg' }])

    // 第 2 次：重新评估 → 恰好 1 个合法 custom-* 分类 + 成员；来源转 consumed
    expect(runImport().ok).toBe(true)
    unit = getUnit('test-game')
    expect(unit.status).toBe('imported')
    expect(unit.categoryId).not.toBe('test-game')
    expect(CUSTOM_CATEGORY_ID_RE.test(unit.categoryId)).toBe(true)
    expect(customCategories().length).toBe(1)
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-late-tg' }])
    expect(getSources('test-game').find((s) => s.sourceKind === 'page-index-members')?.status).toBe('consumed')

    // 第 3 次：幂等（全库零变化，不重复建分类/成员）
    const dumpAfterImport = dumpAll()
    expect(runImport().ok).toBe(true)
    expect(dumpAll()).toBe(dumpAfterImport)
    expect(customCategories().length).toBe(1)

    // 边界收敛：consumed 来源不因本修复被重扫 —— 再向同一表追加成员，重跑不吸收
    insertResource('games', 'g-after-consumed', 'game')
    appendDynamicPageRows('test-game', [{ resourceType: 'game', resourceId: 'g-after-consumed' }])
    expect(runImport().ok).toBe(true)
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-late-tg' }])
  })

  it('空 S6 文件 → skipped(NO_REAL_DATA) → 修改同一夹具文件加入成员 → 下次启动成功导入；可恢复缺失成员 → pending + partial → 补齐', () => {
    const key = 'legacy-empty-json'
    // 第 1 次：S6 文件存在但为空数组 → skipped(NO_REAL_DATA)
    writePageDataJson(key, [])
    expect(runImport().ok).toBe(true)
    let unit = getUnit(key)
    expect(unit.status).toBe('skipped')
    expect(JSON.parse(unit.detail).reason).toBe('NO_REAL_DATA')
    expect(unit.categoryId).toBeNull()
    expect(customCategories().length).toBe(0)
    const s6Row1 = getSources(key).find((s) => s.sourceKind === 'page-data-json')
    expect(s6Row1.status).toBe('skipped')
    expect(JSON.parse(s6Row1.detail).reason).toBe('NO_REAL_DATA')

    // 修改同一临时夹具文件：1 个已入库成员 + 1 个未入库成员（可恢复缺失）
    insertResource('games', 'g-s6-late', 'game')
    writePageDataJson(key, [
      { id: 'g-s6-late', resourceType: 'game' },
      { id: 'g-s6-notyet', resourceType: 'game' },
    ])

    // 第 2 次：重新评估 → 建分类；可恢复缺失进 pending，单元 partial（不得标最终 imported）
    expect(runImport().ok).toBe(true)
    unit = getUnit(key)
    expect(unit.status).toBe('partial')
    expect(CUSTOM_CATEGORY_ID_RE.test(unit.categoryId)).toBe(true)
    expect(customCategories().length).toBe(1)
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-s6-late' }])
    expect(pendingOf(unit.categoryId)).toEqual([
      { resourceType: 'games', resourceId: 'g-s6-notyet', reason: 'RESOURCE_NOT_FOUND' },
    ])
    expect(getSources(key).find((s) => s.sourceKind === 'page-data-json')?.status).toBe('consumed')

    // 资源随后入库 → reconcile 幂等补齐；partial → imported
    insertResource('games', 'g-s6-notyet', 'game')
    expect(reconcile().ok).toBe(true)
    expect(getUnit(key).status).toBe('imported')
    expect(membersOf(unit.categoryId)).toEqual([
      { resourceType: 'games', resourceId: 'g-s6-late' },
      { resourceType: 'games', resourceId: 'g-s6-notyet' },
    ])

    // 第 3+ 次运行幂等
    const dump = dumpAll()
    expect(runImport().ok).toBe(true)
    expect(dumpAll()).toBe(dump)
  })

  it('NO_REAL_DATA 单元后续导入成功再删除 → tombstone 仍为绝对终态，同一来源新增数据不复活', () => {
    // skipped(NO_REAL_DATA) → 晚到数据 → 导入成功
    createDynamicPageTable('test-game', [])
    expect(runImport().ok).toBe(true)
    expect(getUnit('test-game').status).toBe('skipped')
    insertResource('games', 'g-tomb-1', 'game')
    appendDynamicPageRows('test-game', [{ resourceType: 'game', resourceId: 'g-tomb-1' }])
    expect(runImport().ok).toBe(true)
    const unit = getUnit('test-game')
    expect(unit.status).toBe('imported')

    // 删除分类 → 单元 tombstone
    expect(repo.deleteCategory({ categoryId: unit.categoryId, expectedVersion: 1 }).ok).toBe(true)
    expect(getUnit('test-game').status).toBe('tombstone')

    // 同一 S5 表再次出现新数据 + 此后才首次出现的 S6 文件 → 均不复活
    insertResource('games', 'g-tomb-2', 'game')
    appendDynamicPageRows('test-game', [{ resourceType: 'game', resourceId: 'g-tomb-2' }])
    writePageDataJson('test-game', [{ id: 'g-tomb-2', resourceType: 'game' }])
    expect(runImport().ok).toBe(true)
    expect(getUnit('test-game').status).toBe('tombstone')
    expect(customCategories().length).toBe(0)
    const s6 = getSources('test-game').find((s) => s.sourceKind === 'page-data-json')
    expect(s6.status).toBe('skipped')
    expect(JSON.parse(s6.detail).reason).toBe('TOMBSTONED')
    const db = openDb()
    try {
      expect((db.prepare('SELECT COUNT(*) AS c FROM category_members').get() as any).c).toBe(0)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// T16: 事务失败语义（业务回滚 + failed 独立保存；状态写入再失败仅日志）
// ---------------------------------------------------------------------------

/** 包装真实 Database：对匹配 SQL 的 prepare 抛错（模拟业务/状态写入失败） */
function makeFailingDbFactory(patterns: RegExp[]) {
  return () => {
    const real = new Database(dbPath)
    const wrapper: any = {
      get open() { return real.open },
      prepare(sql: string) {
        for (const p of patterns) {
          if (p.test(sql)) throw new Error(`injected failure for: ${p}`)
        }
        return real.prepare(sql)
      },
      exec(sql: string) { return real.exec(sql) },
      pragma(s: string, o?: any) { return real.pragma(s, o) },
      transaction(fn: (...args: any[]) => any) { return real.transaction(fn) },
      close() { return real.close() },
    }
    return wrapper
  }
}

describe('事务失败语义 (T16)', () => {
  it('成员写入抛错 → 业务事务整体回滚（无分类/成员/pending 半态），failed 状态由独立短事务成功保存', () => {
    const key = 'custom-1697000000000-77777777'
    insertResource('games', 'g-t16', 'game')
    writeSettingsPages([{ id: key, name: '事务失败', type: 'Game', order: 1 }])
    createDynamicPageTable(key, [{ resourceType: 'game', resourceId: 'g-t16' }])

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    repo.__setDbFactory(makeFailingDbFactory([/INSERT OR IGNORE INTO category_members/]))
    const r = runImport()
    expect(r.ok).toBe(true)
    expect(r.report.units.failed).toBeGreaterThanOrEqual(1)

    // 修复轮（问题二）：失败日志脱敏 —— 只含固定标签 + 受控错误码，
    // 不含注入的异常内容 / SQL 文本 / 用户可控 legacyPageKey
    expect(errSpy).toHaveBeenCalled()
    const loggedText = errSpy.mock.calls.flat().map(String).join(' | ')
    expect(loggedText).toContain('[CategoryLegacyImport]')
    expect(loggedText).toContain('IMPORT_ERROR')
    expect(loggedText).not.toContain('injected')
    expect(loggedText).not.toContain('INSERT')
    expect(loggedText).not.toContain('category_members')
    expect(loggedText).not.toContain(key)
    errSpy.mockRestore()

    repo.__setDbFactory(() => new Database(dbPath))
    // 业务半态不存在
    expect(customCategories().length).toBe(0)
    const db = openDb()
    try {
      expect((db.prepare('SELECT COUNT(*) AS c FROM category_members').get() as any).c).toBe(0)
      expect((db.prepare('SELECT COUNT(*) AS c FROM category_pending_members').get() as any).c).toBe(0)
    } finally {
      db.close()
    }
    // failed 状态被独立短事务保存
    const unit = getUnit(key)
    expect(unit.status).toBe('failed')
    expect(unit.categoryId).toBeNull()

    // 恢复正常工厂 → failed 单元自动重试成功
    const r2 = runImport()
    expect(r2.ok).toBe(true)
    expect(getUnit(key).status).toBe('imported')
    expect(customCategories().length).toBe(1)
  })

  it('failed 状态写入本身也失败 → 仅脱敏日志不抛出；下次启动重新发现并成功', () => {
    const key = 'custom-1698000000000-88888888'
    insertResource('games', 'g-t16b', 'game')
    writeSettingsPages([{ id: key, name: '双层失败', type: 'Game', order: 1 }])
    createDynamicPageTable(key, [{ resourceType: 'game', resourceId: 'g-t16b' }])

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    repo.__setDbFactory(makeFailingDbFactory([
      /INSERT OR IGNORE INTO category_members/,
      /INSERT INTO category_legacy_units/,
    ]))
    const r = runImport()
    expect(r.ok).toBe(true) // 不向上抛

    // 修复轮（问题二）：两层失败（业务事务 + failed 状态写入）产生的所有日志均脱敏
    expect(errSpy).toHaveBeenCalled()
    const loggedText = errSpy.mock.calls.flat().map(String).join(' | ')
    expect(loggedText).toContain('[CategoryLegacyImport]')
    expect(loggedText).toContain('STATE_WRITE_FAILED')
    expect(loggedText).not.toContain('injected')
    expect(loggedText).not.toContain('INSERT')
    expect(loggedText).not.toContain('category_legacy_units')
    expect(loggedText).not.toContain(key)
    errSpy.mockRestore()

    repo.__setDbFactory(() => new Database(dbPath))
    // 状态行也未写入 → 单元完全无记录（留待重新发现）
    expect(getUnit(key)).toBeUndefined()
    expect(customCategories().length).toBe(0)

    // 下次启动：重新发现并成功导入
    const r2 = runImport()
    expect(r2.ok).toBe(true)
    expect(getUnit(key).status).toBe('imported')
    expect(customCategories().length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// T17 / T18: pending 幂等补齐与 tombstone 禁补写
// ---------------------------------------------------------------------------

describe('pending 补齐 (T17)', () => {
  it('资源不存在/身份不匹配 → pending + 单元 partial；资源入库后自动补齐且唯一；再次运行零变化', () => {
    const key = 'custom-1699100000000-99999999'
    insertResource('games', 'g-present', 'game')
    // audio 表中放一个 audioFolder 行，但索引把它当 audio → RESOURCE_TYPE_MISMATCH pending
    insertResource('audio', 'a-mm', 'audioFolder')
    writeSettingsPages([{ id: key, name: '待补齐', type: 'Game', order: 1 }])
    createDynamicPageTable(key, [
      { resourceType: 'game', resourceId: 'g-present' },
      { resourceType: 'game', resourceId: 'g-notyet' },   // 资源未入库
      { resourceType: 'audio', resourceId: 'a-mm' },      // 身份不匹配
    ])

    const r1 = runImport()
    expect(r1.ok).toBe(true)
    const unit = getUnit(key)
    expect(unit.status).toBe('partial')   // 不得标成最终 imported
    expect(membersOf(unit.categoryId)).toEqual([{ resourceType: 'games', resourceId: 'g-present' }])
    const pend = pendingOf(unit.categoryId)
    expect(pend).toEqual([
      { resourceType: 'audio', resourceId: 'a-mm', reason: 'RESOURCE_TYPE_MISMATCH' },
      { resourceType: 'games', resourceId: 'g-notyet', reason: 'RESOURCE_NOT_FOUND' },
    ])

    // 第一次 reconcile：仍缺失 → 保持 pending
    expect(reconcile().ok).toBe(true)
    expect(getUnit(key).status).toBe('partial')

    // 资源随后入库 + 修正身份
    insertResource('games', 'g-notyet', 'game')
    insertResource('audio', 'a-mm', 'audio')

    const rec = reconcile()
    expect(rec.ok).toBe(true)
    expect(rec.report.completed).toBe(2)
    expect(membersOf(unit.categoryId)).toEqual([
      { resourceType: 'audio', resourceId: 'a-mm' },
      { resourceType: 'games', resourceId: 'g-notyet' },
      { resourceType: 'games', resourceId: 'g-present' },
    ])
    expect(pendingOf(unit.categoryId)).toEqual([])
    expect(getUnit(key).status).toBe('imported')  // partial → imported

    // 幂等：再跑 reconcile 与 import 都零变化
    const dumpBefore = dumpAll()
    expect(reconcile().ok).toBe(true)
    expect(runImport().ok).toBe(true)
    expect(dumpAll()).toBe(dumpBefore)
  })
})

describe('tombstone 禁 pending 补写 (T18)', () => {
  it('删除分类同事务清 pending；残留 pending 遇 tombstone/缺失分类只删不补', () => {
    const key = 'custom-1699200000000-aaaa1111'
    writeSettingsPages([{ id: key, name: 'pending删除', type: 'Game', order: 1 }])
    createDynamicPageTable(key, [{ resourceType: 'game', resourceId: 'g-gone' }])  // 资源不存在 → pending

    expect(runImport().ok).toBe(true)
    const unit = getUnit(key)
    expect(unit.status).toBe('partial')
    expect(pendingOf(unit.categoryId).length).toBe(1)

    // 删除分类：pending 同事务清空
    const del = repo.deleteCategory({ categoryId: unit.categoryId, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.removedPending).toBe(1)
    expect(pendingOf(unit.categoryId)).toEqual([])
    expect(getUnit(key).status).toBe('tombstone')

    // 防御性二道闸：人为残留 pending 行 + 资源已入库 → reconcile 只删不补
    insertResource('games', 'g-gone', 'game')
    const db = openDb()
    try {
      db.prepare(`INSERT INTO category_pending_members
        (categoryId, resourceType, resourceId, reason, legacyPageKey, firstSeenAt, lastTriedAt)
        VALUES (?, 'games', 'g-gone', 'RESOURCE_NOT_FOUND', ?, ?, ?)`)
        .run(unit.categoryId, key, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    } finally {
      db.close()
    }
    const rec = reconcile()
    expect(rec.ok).toBe(true)
    expect(rec.report.purged).toBe(1)
    expect(rec.report.completed).toBe(0)
    const check = openDb()
    try {
      expect((check.prepare('SELECT COUNT(*) AS c FROM category_members').get() as any).c).toBe(0)
      expect((check.prepare('SELECT COUNT(*) AS c FROM category_pending_members').get() as any).c).toBe(0)
    } finally {
      check.close()
    }
  })
})
