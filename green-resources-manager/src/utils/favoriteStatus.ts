/**
 * Phase 12: 渲染进程收藏判定的统一来源
 *
 * - 与主进程 electron/database/resource-identity.js 的身份口径一致
 * - isResourceFavorited 与 SQL 判定（json_extract = 1）严格等价：
 *   仅 boolean true 或 number 1 视为已收藏
 */

import { normalizeResourceType } from './resourceReference'

/** 9 个可收藏叶子规范类型（与主进程 LEAF_IDENTITIES 对齐） */
export const FAVORITABLE_CANONICAL_TYPES = new Set([
  'games', 'software', 'manga', 'singleImage', 'video',
  'novel', 'website', 'audio', 'other',
])

/** 容器类型的原始别名（normalizeResourceType 对 audioFolder 无映射，需单独识别） */
const CONTAINER_RAW_TYPES = new Set(['audioFolder', 'videoFolder', 'animation'])

function extractRawType(item: any): string {
  const raw = item?.resourceType?.value ?? item?.resourceType
  return typeof raw === 'string' ? raw : ''
}

/**
 * 判断资源类型是否可收藏（叶子类型）。
 * 容器（audioFolder / videoFolder / animation）与未知类型一律不可收藏。
 */
export function isFavoritableResourceType(rawType: unknown): boolean {
  if (typeof rawType !== 'string' || rawType === '') return false
  if (CONTAINER_RAW_TYPES.has(rawType)) return false
  const canonical = normalizeResourceType(rawType)
  return FAVORITABLE_CANONICAL_TYPES.has(canonical)
}

/**
 * 严格收藏判定：仅 true 或 1 视为已收藏；
 * undefined / null / false / 0 / "true" / 其它一律未收藏。
 */
export function isResourceFavorited(item: any): boolean {
  const field = item?.isFavorite
  const v = field !== null && typeof field === 'object' && 'value' in field ? field.value : field
  return v === true || v === 1
}

/** 叶子类型且已收藏（"仅看收藏"筛选与收藏计数使用；容器恒 false） */
export function isFavoritableAndFavorited(item: any): boolean {
  return isFavoritableResourceType(extractRawType(item)) && isResourceFavorited(item)
}

/** 提取资源实例的规范身份（用于广播匹配等）；未知/容器 → '' */
export function canonicalTypeOf(item: any): string {
  const raw = extractRawType(item)
  if (!isFavoritableResourceType(raw)) return ''
  return normalizeResourceType(raw)
}
