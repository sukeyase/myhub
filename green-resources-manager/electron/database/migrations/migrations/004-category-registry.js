/**
 * Migration 004: 统一分类注册表（Phase 13）
 *
 * 创建 5 张新表（全部为代码字面量表名，见 category-ids.js CATEGORY_TABLES）：
 *   - categories               分类注册表（稳定 ID + 可变显示元数据 + 乐观并发 version）
 *   - category_members         自定义分类成员关系（规范身份 + resourceId）
 *   - category_legacy_units    遗留导入逻辑单元（legacyPageKey 为唯一防复活边界）
 *   - category_legacy_sources  单元 × 来源消耗记录
 *   - category_pending_members 尚未进入资源表的旧成员（不丢弃，等待幂等补齐）
 *
 * 并 INSERT OR IGNORE 写入 10 个系统分类种子（已存在行绝不覆盖）。
 *
 * 本迁移不读取任何 SaveData/configs 文件（确定性、可重放）；
 * 旧数据导入在运行时由 category-legacy-import.js 完成。
 * PRAGMA user_version 由 migration-runner 在事务提交时写入，此处不得直接设置。
 */

'use strict'

const {
  CATEGORY_TABLES,
  SYSTEM_CATEGORY_SEED,
} = require('../../category-ids')

/** 既有表完好性校验清单（复用 003 模式） */
const REQUIRED_EXISTING_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
  'resource_folders', 'resource_activity',
]

/** displayName → nameKey（与 category-repository 同一规则；迁移内联避免循环依赖） */
function toNameKey(displayName) {
  return String(displayName).normalize('NFC').trim().toLowerCase()
}

module.exports = {
  version: 4,
  name: 'category-registry',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS categories (
        id                   TEXT PRIMARY KEY,
        kind                 TEXT NOT NULL CHECK (kind IN ('system','custom')),
        displayName          TEXT NOT NULL,
        nameKey              TEXT NOT NULL UNIQUE,
        icon                 TEXT NOT NULL DEFAULT '',
        color                TEXT NOT NULL DEFAULT '',
        description          TEXT NOT NULL DEFAULT '',
        allowedResourceTypes TEXT NOT NULL DEFAULT '[]',
        sortOrder            INTEGER NOT NULL,
        isHidden             INTEGER NOT NULL DEFAULT 0,
        version              INTEGER NOT NULL DEFAULT 1,
        createdAt            TEXT NOT NULL,
        updatedAt            TEXT NOT NULL
      )
    `)

    db.exec(`CREATE INDEX IF NOT EXISTS idx_categories_order ON categories(sortOrder)`)

    db.exec(`
      CREATE TABLE IF NOT EXISTS category_members (
        categoryId   TEXT NOT NULL,
        resourceType TEXT NOT NULL,
        resourceId   TEXT NOT NULL,
        addedAt      TEXT NOT NULL,
        PRIMARY KEY (categoryId, resourceType, resourceId)
      )
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_category_members_resource
        ON category_members(resourceType, resourceId)
    `)

    db.exec(`
      CREATE TABLE IF NOT EXISTS category_legacy_units (
        legacyPageKey TEXT PRIMARY KEY,
        unitKind      TEXT NOT NULL CHECK (unitKind IN ('system','custom','legacy-alias')),
        categoryId    TEXT,
        status        TEXT NOT NULL CHECK (status IN ('imported','partial','skipped','failed','tombstone')),
        detail        TEXT NOT NULL DEFAULT '{}',
        createdAt     TEXT NOT NULL,
        updatedAt     TEXT NOT NULL
      )
    `)

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_legacy_units_category
        ON category_legacy_units(categoryId) WHERE categoryId IS NOT NULL
    `)

    db.exec(`
      CREATE TABLE IF NOT EXISTS category_legacy_sources (
        legacyPageKey TEXT NOT NULL,
        sourceKind    TEXT NOT NULL CHECK (sourceKind IN (
          'page-config','page-order','settings-pages-json',
          'sqlite-pages-table','page-index-members','page-data-json','custom-pages-dir')),
        status        TEXT NOT NULL CHECK (status IN ('consumed','skipped','failed')),
        detail        TEXT NOT NULL DEFAULT '{}',
        updatedAt     TEXT NOT NULL,
        PRIMARY KEY (legacyPageKey, sourceKind)
      )
    `)

    db.exec(`
      CREATE TABLE IF NOT EXISTS category_pending_members (
        categoryId    TEXT NOT NULL,
        resourceType  TEXT NOT NULL,
        resourceId    TEXT NOT NULL,
        reason        TEXT NOT NULL CHECK (reason IN ('RESOURCE_NOT_FOUND','RESOURCE_TYPE_MISMATCH')),
        legacyPageKey TEXT NOT NULL,
        firstSeenAt   TEXT NOT NULL,
        lastTriedAt   TEXT NOT NULL,
        PRIMARY KEY (categoryId, resourceType, resourceId)
      )
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_category_pending_by_unit
        ON category_pending_members(legacyPageKey)
    `)

    // 系统分类种子：已存在行绝不覆盖（保护重放/降级-再升级场景下的用户改名）
    const now = new Date().toISOString()
    const insertSeed = db.prepare(`
      INSERT OR IGNORE INTO categories
        (id, kind, displayName, nameKey, icon, color, description,
         allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
      VALUES (?, 'system', ?, ?, ?, '', ?, ?, ?, 0, 1, ?, ?)
    `)
    for (const seed of SYSTEM_CATEGORY_SEED) {
      insertSeed.run(
        seed.id,
        seed.displayName,
        toNameKey(seed.displayName),
        seed.icon,
        seed.description,
        JSON.stringify(seed.allowedResourceTypes),
        seed.sortOrder,
        now,
        now
      )
    }
  },

  validate(db) {
    // 1. 五张新表的必需列全集
    const requiredColumns = {
      categories: ['id', 'kind', 'displayName', 'nameKey', 'icon', 'color', 'description', 'allowedResourceTypes', 'sortOrder', 'isHidden', 'version', 'createdAt', 'updatedAt'],
      category_members: ['categoryId', 'resourceType', 'resourceId', 'addedAt'],
      category_legacy_units: ['legacyPageKey', 'unitKind', 'categoryId', 'status', 'detail', 'createdAt', 'updatedAt'],
      category_legacy_sources: ['legacyPageKey', 'sourceKind', 'status', 'detail', 'updatedAt'],
      category_pending_members: ['categoryId', 'resourceType', 'resourceId', 'reason', 'legacyPageKey', 'firstSeenAt', 'lastTriedAt'],
    }
    for (const [table, cols] of Object.entries(requiredColumns)) {
      const info = db.prepare(`PRAGMA table_info("${table}")`).all()
      const names = info.map((c) => c.name)
      for (const col of cols) {
        if (!names.includes(col)) {
          throw new Error(`${table} missing column: ${col}`)
        }
      }
    }

    // 2. 新表集合与 CATEGORY_TABLES 白名单逐一对应
    for (const table of CATEGORY_TABLES) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(table)
      if (!exists) {
        throw new Error(`CATEGORY_TABLES table missing after migration: ${table}`)
      }
    }

    // 3. 索引存在性
    for (const idx of ['idx_categories_order', 'idx_category_members_resource', 'idx_legacy_units_category', 'idx_category_pending_by_unit']) {
      const row = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name=?"
      ).get(idx)
      if (!row) {
        throw new Error(`index missing after migration: ${idx}`)
      }
    }

    // 4. 系统种子恰为 10 行且 id 集合一致
    const systemRows = db.prepare(
      "SELECT id FROM categories WHERE kind='system' ORDER BY id"
    ).all().map((r) => r.id)
    const expected = SYSTEM_CATEGORY_SEED.map((s) => s.id).slice().sort()
    if (systemRows.length !== 10 || JSON.stringify(systemRows) !== JSON.stringify(expected)) {
      throw new Error(`system category seed mismatch: got ${systemRows.length} rows`)
    }

    // 5. 既有表完好
    for (const table of REQUIRED_EXISTING_TABLES) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(table)
      if (!exists) {
        throw new Error(`Existing table ${table} is missing after migration`)
      }
    }
  },
}
