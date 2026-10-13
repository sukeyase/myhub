/**
 * 迁移注册表
 *
 * 所有迁移必须在此集中注册，严格按 version 升序声明。
 * 注册表不会自动排序 — 如果声明顺序不对，validateMigrations 会拒绝。
 *
 * 每个迁移至少包含：
 *   - version: number    — 迁移版本号（连续递增非负整数）
 *   - name: string       — 人类可读的迁移名称
 *   - up(db): void       — 执行迁移（在事务中调用）
 *   - validate?(db): void — 可选，迁移后校验
 */

const baseline = require('./migrations/001-initial-baseline')
const resourceActivity = require('./migrations/002-resource-activity')
const resourceFolders = require('./migrations/003-resource-folders')
const categoryRegistry = require('./migrations/004-category-registry')
const folderParentIndex = require('./migrations/005-folder-parent-index')
const mediaGroups = require('./migrations/006-media-groups')
const tagSearchIndex = require('./migrations/007-tag-search-index')
const categoryParentHierarchy = require('./migrations/008-category-parent-hierarchy')

/**
 * 正式迁移列表（生产环境使用）
 * 必须按 version 升序声明。不要在此文件中排序。
 * @type {Array<{ version: number, name: string, up: (db: import('better-sqlite3').Database) => void, validate?: (db: import('better-sqlite3').Database) => void }>}
 */
const MIGRATIONS = [
  baseline,
  resourceActivity,
  resourceFolders,
  categoryRegistry,
  folderParentIndex,
  mediaGroups,
  tagSearchIndex,
  categoryParentHierarchy,
]

/**
 * 获取迁移列表的只读副本
 * @returns {ReadonlyArray<Readonly<{ version: number, name: string }>>}
 */
function getMigrations() {
  return MIGRATIONS.map(m => ({ version: m.version, name: m.name }))
}

/**
 * 获取迁移列表中最高版本号
 * @param {Array<{ version: number }>} [migrations] - 迁移列表，默认使用正式 MIGRATIONS
 * @returns {number}
 */
function getLatestVersion(migrations) {
  const list = migrations || MIGRATIONS
  if (!Array.isArray(list) || list.length === 0) return 0
  return list[list.length - 1].version
}

module.exports = { MIGRATIONS, getMigrations, getLatestVersion }
