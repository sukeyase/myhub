/**
 * Phase 12: 渲染进程收藏判定的统一来源
 *
 * - 与主进程 electron/database/resource-identity.js 的身份口径一致
 * - isResourceFavorited 与 SQL 判定（json_extract = 1）严格等价：
 *   仅 boolean true 或 number 1 视为已收藏
 */

import { normalizeResourceType } from './resourceReference'

/** 收藏仓储支持的规范身份 */
export const FAVORITABLE_CANONICAL_TYPES = new Set([
  'games', 'software', 'manga', 'singleImage', 'video', 'videoFolder',
  'novel', 'website', 'audio', 'other',
])

const VIDEO_FOLDER_RAW_TYPES = new Set(['videoFolder', 'animation'])

function extractRawType(item: any): string {
  const raw = item?.resourceType?.value ?? item?.resourceType
  return typeof raw === 'string' ? raw : ''
}

/**
 * 判断资源类型是否可收藏。
 */
export function isFavoritableResourceType(rawType: unknown): boolean {
  if (typeof rawType !== 'string' || rawType === '') return false
  const canonical = normalizeResourceType(rawType)
  if (canonical === 'videoFolder') return VIDEO_FOLDER_RAW_TYPES.has(rawType)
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

/** 支持收藏且已收藏（"仅看收藏"筛选与收藏计数使用） */
export function isFavoritableAndFavorited(item: any): boolean {
  return isFavoritableResourceType(extractRawType(item)) && isResourceFavorited(item)
}

/** 提取资源实例的规范身份（用于广播匹配等）；未知/不支持收藏 → '' */
export function canonicalTypeOf(item: any): string {
  const raw = extractRawType(item)
  if (!isFavoritableResourceType(raw)) return ''
  return normalizeResourceType(raw)
}
