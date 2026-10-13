/**
 * Migration 008: category parent hierarchy（Round 23C 批 1，v4 设计 §8）
 *
 * - categories 新增 parentId TEXT REFERENCES categories(id)：
 *   NULL = 根分类。SQLite 允许以默认 NULL 新增带 REFERENCES 的列，
 *   全部既有行自动取得 NULL——旧分类升级后全部为根分类，无需数据回填。
 *   应用层校验（category-repository 事务内父级存在/kind/环/深度门禁）是唯一主闸；
 *   REFERENCES 仅作纵深防御。删除含子分类时先提升子级再删除本尊，
 *   语句顺序在任何 PRAGMA foreign_keys 设置下都安全。
 * - 部分索引 idx_categories_parent ON categories(parentId) WHERE parentId IS NOT NULL：
 *   祖先/后代遍历与子分类查询加速；CREATE INDEX IF NOT EXISTS 天然幂等。
 * - 幂等护栏：PRAGMA table_info 检查 parentId 列是否已存在，已存在则跳过加列
 *   （幂等升级，不重建、不改数据）。
 * - 自检断言：升级前后 categories 行数不变；本次新加列时全部行 parentId 必须为 NULL。
 *
 * PRAGMA user_version 由 migration-runner 在事务成功提交后写入；
 * 失败整体回滚且 user_version 保持不变。本迁移不得直接设置 user_version。
 */

'use strict'

function columnsOf(db, tableName) {
  return db.prepare(`PRAGMA table_info('${tableName}')`).all().map((c) => c.name)
}

function indexExists(db, name) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name=?"
  ).get(name)
}

module.exports = {
  version: 8,
  name: 'category-parent-hierarchy',

  up(db) {
    const rowsBefore = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c

    // 1. 幂等护栏：列已存在则跳过加列（幂等升级）
    const alreadyHadColumn = columnsOf(db, 'categories').includes('parentId')
    if (!alreadyHadColumn) {
      db.exec('ALTER TABLE categories ADD COLUMN parentId TEXT REFERENCES categories(id)')
    }

    // 2. 部分索引（IF NOT EXISTS 天然幂等）
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_categories_parent
        ON categories(parentId) WHERE parentId IS NOT NULL
    `)

    // 3. 自检：迁移前后 categories 行数保持一致（防误删）
    const rowsAfter = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c
    if (rowsAfter !== rowsBefore) {
      throw new Error('categories row count changed during parent hierarchy migration')
    }

    // 4. 本次新加列时：旧数据升级后必须全部为根（parentId 全 NULL）
    if (!alreadyHadColumn) {
      const nonRoot = db.prepare(
        'SELECT COUNT(*) AS c FROM categories WHERE parentId IS NOT NULL'
      ).get().c
      if (nonRoot !== 0) {
        throw new Error('freshly added categories.parentId must be NULL for every legacy row')
      }
    }

    console.log(
      '[Migration 008] categories ' + rowsAfter + ' 行; ' +
      'parentId 列' + (alreadyHadColumn ? '已存在(跳过加列)' : '新增') + '; ' +
      'idx_categories_parent 就绪'
    )
  },

  validate(db) {
    // 1. parentId 列存在
    if (!columnsOf(db, 'categories').includes('parentId')) {
      throw new Error('categories.parentId missing after migration')
    }

    // 2. 部分索引存在且确为部分索引（WHERE parentId IS NOT NULL）
    if (!indexExists(db, 'idx_categories_parent')) {
      throw new Error('idx_categories_parent missing after migration')
    }
    const idx = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_categories_parent'"
    ).get()
    const normSql = String((idx && idx.sql) || '').replace(/\s+/g, '').toLowerCase()
    if (!normSql.includes('whereparentidisnotnull')) {
      throw new Error('idx_categories_parent must be partial (WHERE parentId IS NOT NULL)')
    }
  },
}
