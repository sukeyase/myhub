/**
 * 资源类型 → 数据库表名 白名单映射
 *
 * 项目真实数据库表白名单：
 *   games, manga, audio, novel, video, software, website, singleImage, other, videoFolder
 *
 * pageId 和路由别名（anime-series、anime、animation 等）不能直接作为表名。
 * 必须先通过 normalizeResourceType 得到规范 resourceType，再调用本模块映射到真实表名。
 *
 * audioFolder 资源与 audio 共用 audio 表（与 image/images → manga 共用 manga 表模式一致）。
 */

/**
 * 真实数据库表白名单
 * @type {ReadonlySet<string>}
 */
const RESOURCE_TABLES = new Set([
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
])

/**
 * 规范 resourceType → 数据库表名映射
 * 所有值均为 RESOURCE_TABLES 白名单内的表名。
 *
 * @type {Readonly<Record<string, string>>}
 */
const RESOURCE_TYPE_TO_TABLE = Object.freeze({
  'games':        'games',
  'software':     'software',
  'manga':        'manga',
  'singleImage':  'singleImage',
  'video':        'video',
  'videoFolder':  'videoFolder',
  'novel':        'novel',
  'website':      'website',
  'audio':        'audio',
  'audioFolder':  'audio',   // AudioFolder 类 resourceType → audio 表
  'other':        'other',
})

/**
 * 允许直接通过的表名（settings/user 等非资源特殊入口）
 * 这些表名不在 RESOURCE_TABLES 中，但 sqlite.js 的 settings/user 路径不应被白名单破坏。
 */
const NON_RESOURCE_TABLE_NAMES = new Set(['settings', 'user'])

/**
 * 将规范 resourceType 映射到白名单内的数据库表名。
 * 不在映射中的值返回 null（调用方应返回 INVALID_RESOURCE_TYPE 错误）。
 *
 * @param {string} canonicalResourceType - 规范化的 resourceType（来自 normalizeResourceType）
 * @returns {string | null} 白名单表名，或 null
 */
function normalizeResourceTableName(canonicalResourceType) {
  if (typeof canonicalResourceType !== 'string' || canonicalResourceType.length === 0) {
    return null
  }
  return Object.prototype.hasOwnProperty.call(RESOURCE_TYPE_TO_TABLE, canonicalResourceType)
    ? RESOURCE_TYPE_TO_TABLE[canonicalResourceType]
    : null
}

/**
 * 检查表名是否在白名单中（包括 settings/user 特殊入口）。
 *
 * @param {string} tableName
 * @returns {boolean}
 */
function isAllowedTableName(tableName) {
  if (typeof tableName !== 'string' || tableName.length === 0) return false
  if (NON_RESOURCE_TABLE_NAMES.has(tableName)) return true
  return RESOURCE_TABLES.has(tableName)
}

/**
 * 将任意 resourceType 字符串解析为数据库表名。
 * 合并旧别名处理 + 白名单校验。
 *
 * 旧别名（images/videos/novels/websites/movie 等）先映射到规范值，再查白名单。
 * 不支持的类型返回 null。
 *
 * @param {string} resourceType - 任意 resourceType 字符串
 * @returns {string | null}
 */
function resolveTableName(resourceType) {
  if (typeof resourceType !== 'string' || resourceType.length === 0) return null

  // 旧别名映射（与 normalizeResourceType 保持一致 + audioFolder）
  const aliasMap = {
    'game':           'games',
    'games':          'games',
    'software':       'software',
    'soft':           'software',
    'manga':          'manga',
    'image':          'manga',
    'images':         'manga',
    'novel':          'novel',
    'novels':         'novel',
    'video':          'video',
    'videos':         'video',
    'movie':          'video',
    'animation':      'videoFolder',
    'website':        'website',
    'websites':       'website',
    'single-image':   'singleImage',
    'singleImage':    'singleImage',
    'other':          'other',
    'videoFolder':    'videoFolder',
    'audio':          'audio',
    'audioFolder':    'audio',
  }

  const canonical = Object.prototype.hasOwnProperty.call(aliasMap, resourceType)
    ? aliasMap[resourceType]
    : null
  if (!canonical) return null

  // 双重校验：映射结果必须在白名单中
  if (!RESOURCE_TABLES.has(canonical)) return null

  return canonical
}

module.exports = {
  RESOURCE_TABLES,
  RESOURCE_TYPE_TO_TABLE,
  normalizeResourceTableName,
  isAllowedTableName,
  resolveTableName,
}
