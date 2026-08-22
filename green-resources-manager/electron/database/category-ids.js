/**
 * Phase 13: 分类 ID 校验与冻结常量（单一事实来源，无数据库副作用）
 *
 * 本模块被 category-repository / category-legacy-import / category-handlers /
 * 004-category-registry 迁移 / sqlite.js 动态页面表加固共同引用。
 * 禁止在其他模块复制这些正则或常量副本。
 *
 * 两个职责互斥的校验器（设计报告 §7.2）：
 * - validateCategoryId:        仅 10 个系统 ID + 合法 custom-* ID。
 *                              所有 Repository 公开 API 与 IPC 的 categoryId 第一道闸。
 *                              'test-game' 等遗留 id 一律拒绝（INVALID_INPUT，不触库）。
 * - validateLegacySourcePageId: 仅供遗留只读扫描与安全页面表名派生
 *                              （较宽，接受 test-game）；
 *                              永不用于 categories.id 写入或 IPC categoryId。
 */

'use strict'

/** 10 个系统分类稳定 ID（= 现有 pageId，永不改变） */
const SYSTEM_CATEGORY_IDS = Object.freeze([
  'games', 'software', 'images', 'single-image', 'videos',
  'anime-series', 'novels', 'websites', 'audio', 'other',
])

const SYSTEM_CATEGORY_ID_SET = new Set(SYSTEM_CATEGORY_IDS)

/** 合法自定义分类 ID：custom-<epoch 毫秒>-<8 位 hex>（沿用旧 CustomPageManager 命名空间） */
const CUSTOM_CATEGORY_ID_RE = /^custom-[0-9]{10,16}-[0-9a-f]{8}$/

/**
 * 遗留 pageId 只读扫描正则（与 favorites-repository PAGE_ID_RE 一致）。
 * 仅用于：S3/S4/S5/S6 只读扫描的 key 接纳、`<pageId>_page` 派生表名前置校验。
 */
const LEGACY_PAGE_ID_RE = /^[a-z0-9][a-z0-9-]*$/

/** 所有 ID 的统一长度上限 */
const ID_MAX_LEN = 64

/** Phase 13 全部新表（代码字面量白名单；迁移 validate 与测试断言实建表集合与此一致） */
const CATEGORY_TABLES = Object.freeze([
  'categories',
  'category_members',
  'category_legacy_units',
  'category_legacy_sources',
  'category_pending_members',
])

/** 系统分类种子（displayName/icon/description 为默认值，恢复默认操作也从这里取值；icon 为规范图标键） */
const SYSTEM_CATEGORY_SEED = Object.freeze([
  Object.freeze({ id: 'games', displayName: '游戏', icon: 'icon:game', description: '可以管理游戏等exe、bat文件', sortOrder: 1, allowedResourceTypes: Object.freeze(['games']) }),
  Object.freeze({ id: 'software', displayName: '软件', icon: 'icon:software', description: '可以管理软件、应用等exe、bat文件', sortOrder: 2, allowedResourceTypes: Object.freeze(['software']) }),
  Object.freeze({ id: 'images', displayName: '漫画', icon: 'icon:manga', description: '可以管理图片文件夹', sortOrder: 3, allowedResourceTypes: Object.freeze(['manga']) }),
  Object.freeze({ id: 'single-image', displayName: '单图', icon: 'icon:single-image', description: '可以管理单一图片文件', sortOrder: 4, allowedResourceTypes: Object.freeze(['singleImage']) }),
  Object.freeze({ id: 'videos', displayName: '电影', icon: 'icon:video', description: '可以管理电影等单一的视频', sortOrder: 5, allowedResourceTypes: Object.freeze(['video']) }),
  Object.freeze({ id: 'anime-series', displayName: '番剧', icon: 'icon:anime', description: '可以管理番剧和电视剧', sortOrder: 6, allowedResourceTypes: Object.freeze(['videoFolder']) }),
  Object.freeze({ id: 'novels', displayName: '小说', icon: 'icon:novel', description: '可以管理txt、pdf、epub文件', sortOrder: 7, allowedResourceTypes: Object.freeze(['novel']) }),
  Object.freeze({ id: 'websites', displayName: '网站', icon: 'icon:website', description: '可以管理网站，需要手动传入网址，也可以拖拽收藏夹进来', sortOrder: 8, allowedResourceTypes: Object.freeze(['website']) }),
  Object.freeze({ id: 'audio', displayName: '声音', icon: 'icon:audio', description: '可以管理mp3、wav等常见音频文件', sortOrder: 9, allowedResourceTypes: Object.freeze(['audio', 'audioFolder']) }),
  Object.freeze({ id: 'other', displayName: '其它', icon: 'icon:other', description: '可以管理任何类型的文件和文件夹', sortOrder: 10, allowedResourceTypes: Object.freeze(['other']) }),
])

/**
 * 正式分类 ID 校验：仅系统 ID 或合法 custom-* ID。
 * @param {unknown} id
 * @returns {boolean}
 */
function validateCategoryId(id) {
  if (typeof id !== 'string') return false
  if (id.length === 0 || id.length > ID_MAX_LEN) return false
  if (SYSTEM_CATEGORY_ID_SET.has(id)) return true
  return CUSTOM_CATEGORY_ID_RE.test(id)
}

/**
 * 遗留 pageId 校验（只读扫描/安全表名派生专用；较宽，接受 test-game）。
 * @param {unknown} id
 * @returns {boolean}
 */
function validateLegacySourcePageId(id) {
  if (typeof id !== 'string') return false
  if (id.length === 0 || id.length > ID_MAX_LEN) return false
  return LEGACY_PAGE_ID_RE.test(id)
}

/**
 * 遗留 pageId → 页面索引表名安全派生。
 * 未通过 validateLegacySourcePageId 的 id 返回 null（绝不进入 SQL 标识符）。
 * @param {unknown} pageId
 * @returns {string|null}
 */
function legacyPageIdToPageTableName(pageId) {
  if (!validateLegacySourcePageId(pageId)) return null
  return `${String(pageId).replace(/-/g, '_')}_page`
}

/**
 * 生成合法 custom-* 分类 ID。
 * 随机部分使用 crypto 安全随机 hex；碰撞由调用方在主键/唯一约束冲突时有限重试
 * （generateCustomCategoryId 每次调用产生独立随机值，禁止静默覆盖已有行）。
 * @param {number} [nowMs] 时间戳（毫秒）；测试可注入固定值
 * @returns {string}
 */
function generateCustomCategoryId(nowMs) {
  const crypto = require('crypto')
  const ts = Number.isFinite(nowMs) ? Math.trunc(nowMs) : Date.now()
  const hex = crypto.randomBytes(4).toString('hex') // 8 位 hex
  return `custom-${ts}-${hex}`
}

module.exports = {
  SYSTEM_CATEGORY_IDS,
  CUSTOM_CATEGORY_ID_RE,
  LEGACY_PAGE_ID_RE,
  ID_MAX_LEN,
  CATEGORY_TABLES,
  SYSTEM_CATEGORY_SEED,
  validateCategoryId,
  validateLegacySourcePageId,
  legacyPageIdToPageTableName,
  generateCustomCategoryId,
}
