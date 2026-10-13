/**
 * Phase 12: 集中式资源规范身份（canonical resource identity）
 *
 * 身份 ≠ 表名：audio 与 audioFolder 共用 audio 表，但身份不同。
 * 本模块是主进程唯一的身份判定源；resolveTableName 只负责表名派生。
 *
 * - canonicalResourceIdentity(rawType): 别名 → 规范身份；未知 → null
 * - LEAF_IDENTITIES: 9 个可收藏叶子身份
 * - CONTAINER_IDENTITIES: 容器身份（不可收藏）
 * - identityToTableName(identity): 身份 → 白名单表名（委托 resource-table-map）
 * - TABLE_LEGACY_DEFAULT_TYPE: 旧数据缺失 resourceType 时的表级默认身份来源
 */

const { RESOURCE_TYPE_TO_TABLE } = require('./resource-table-map')

/** 别名 → 规范资源身份（返回身份，不是表名；未知 → null） */
const IDENTITY_ALIAS_MAP = Object.freeze({
  game: 'games',
  games: 'games',
  software: 'software',
  soft: 'software',
  manga: 'manga',
  image: 'manga',
  images: 'manga',
  'single-image': 'singleImage',
  singleImage: 'singleImage',
  movie: 'video',
  video: 'video',
  videos: 'video',
  animation: 'videoFolder',
  videoFolder: 'videoFolder',
  novel: 'novel',
  novels: 'novel',
  website: 'website',
  websites: 'website',
  audio: 'audio',
  audioFolder: 'audioFolder',
  other: 'other',
})

/** 9 个可收藏叶子身份 */
const LEAF_IDENTITIES = new Set([
  'games', 'software', 'manga', 'singleImage', 'video',
  'novel', 'website', 'audio', 'other',
])

/** 容器身份：本阶段不可收藏 */
const CONTAINER_IDENTITIES = new Set(['audioFolder', 'videoFolder'])

/**
 * 旧数据缺失 resourceType 时按表推断的默认身份来源。
 * 仅用于"既有合法旧行"的兼容读取；新写入路径必须显式携带身份。
 * 注意：audio 表默认 'audio'（叶子）——普通保存路径对缺失身份的处理
 * 必须优先使用调用方已验证的请求身份，不得只依赖该默认（audio/audioFolder 共表）。
 */
const TABLE_LEGACY_DEFAULT_TYPE = Object.freeze({
  games: 'game',
  software: 'software',
  manga: 'manga',
  singleImage: 'single-image',
  video: 'movie',
  videoFolder: 'animation',
  novel: 'novel',
  website: 'website',
  audio: 'audio',
  other: 'other',
})

/**
 * 规范化任意类型输入为规范身份
 * @param {unknown} rawType
 * @returns {string|null} 规范身份；未知/非字符串 → null
 */
function canonicalResourceIdentity(rawType) {
  if (typeof rawType !== 'string') return null
  return Object.prototype.hasOwnProperty.call(IDENTITY_ALIAS_MAP, rawType)
    ? IDENTITY_ALIAS_MAP[rawType]
    : null
}

/**
 * 身份 → 白名单表名
 * @param {string} identity 规范身份
 * @returns {string|null}
 */
function identityToTableName(identity) {
  if (typeof identity !== 'string') return null
  return Object.prototype.hasOwnProperty.call(RESOURCE_TYPE_TO_TABLE, identity)
    ? RESOURCE_TYPE_TO_TABLE[identity]
    : null
}

module.exports = {
  IDENTITY_ALIAS_MAP,
  LEAF_IDENTITIES,
  CONTAINER_IDENTITIES,
  TABLE_LEGACY_DEFAULT_TYPE,
  canonicalResourceIdentity,
  identityToTableName,
}
