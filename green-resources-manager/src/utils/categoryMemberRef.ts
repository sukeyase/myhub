/**
 * Phase 14: 分类成员引用取值（v3 §4.3）
 *
 * - resourceId 严格校验：原始值只接受 string（禁止 String() 强转——
 *   null/undefined/数字/对象强转会产出 "null"/"undefined"/"123"/"[object Object]"
 *   污染成员表）；trim 后必须非空且长度 ≤256。
 * - resourceType 取模型自身原始值（'game' / 'movie' / 'animation' / 'audioFolder' /
 *   'single-image' …）**原样**交给主进程 canonicalResourceIdentity 归一——
 *   明确不用 getResourceReferenceFromItem / normalizeResourceType
 *   （其白名单不含 audioFolder，会把 audio 页的 audioFolder 行折叠丢失）。
 * - 失败返回 null，调用方剔除该项并计入跳过提示。
 */

import type { CategoryMemberRef } from '../types/category'

export const RESOURCE_ID_MAX_LEN = 256

/** 页面级类型（GRV resourceType prop）→ 模型原始 resourceType 兜底映射 */
export const PAGE_TYPE_TO_RAW_TYPE: Record<string, string> = {
  Game: 'game',
  Software: 'software',
  Image: 'manga',
  Manga: 'manga',
  SingleImage: 'single-image',
  Video: 'movie',
  Anime: 'animation',
  Novel: 'novel',
  Website: 'website',
  Audio: 'audio',
  AudioFolder: 'audioFolder',
  Other: 'other',
}

/** ResourceField（{ value }）或原始值 → 原始值 */
function unwrap(field: unknown): unknown {
  if (field !== null && typeof field === 'object' && 'value' in (field as Record<string, unknown>)) {
    return (field as Record<string, unknown>).value
  }
  return field
}

/**
 * 从资源实例构造分类成员引用。
 * @param item 资源类实例或普通对象
 * @param pageTypeFallback 当前页面类型（GRV 的 resourceType，如 'Game'/'Anime'/'Audio'），
 *        仅在模型自身 resourceType 缺失时兜底
 * @returns 成员引用；ID/类型无法可靠取得 → null（调用方剔除并计数）
 */
export function categoryMemberRefFromItem(
  item: unknown,
  pageTypeFallback?: string,
): CategoryMemberRef | null {
  if (item === null || typeof item !== 'object') return null
  const obj = item as Record<string, unknown>

  // resourceId：原始值只接受 string
  const rawId = unwrap(obj.id)
  if (typeof rawId !== 'string') return null
  const resourceId = rawId.trim()
  if (resourceId.length === 0 || resourceId.length > RESOURCE_ID_MAX_LEN) return null

  // resourceType：模型自身原始值优先；缺失时页面级兜底
  const rawType = unwrap(obj.resourceType)
  let resourceType = ''
  if (typeof rawType === 'string' && rawType.trim() !== '') {
    resourceType = rawType.trim()
  } else if (pageTypeFallback && PAGE_TYPE_TO_RAW_TYPE[pageTypeFallback]) {
    resourceType = PAGE_TYPE_TO_RAW_TYPE[pageTypeFallback]
  } else {
    return null
  }

  return { resourceType, resourceId }
}

/**
 * 批量构造：无效项剔除并计数。
 */
export function categoryMemberRefsFromItems(
  items: unknown[],
  pageTypeFallback?: string,
): { refs: CategoryMemberRef[]; skippedCount: number } {
  const refs: CategoryMemberRef[] = []
  let skippedCount = 0
  for (const item of items) {
    const ref = categoryMemberRefFromItem(item, pageTypeFallback)
    if (ref) refs.push(ref)
    else skippedCount++
  }
  return { refs, skippedCount }
}

/**
 * 规范身份（主进程命名）→ 模型原始 resourceType（前端水合选择模型类用；
 * 含容器身份——分类成员允许全部 11 种身份）。
 * 与主进程 resource-identity.js 的身份集合一致（category-route-utils.spec.ts 锁定）。
 */
export const CATEGORY_IDENTITY_TO_RAW_TYPE: Record<string, string> = {
  games: 'game',
  software: 'software',
  manga: 'manga',
  singleImage: 'single-image',
  video: 'movie',
  videoFolder: 'animation',
  novel: 'novel',
  website: 'website',
  audio: 'audio',
  audioFolder: 'audioFolder',
  other: 'other',
}

/** 原始类型 → 规范身份（主进程 IDENTITY_ALIAS_MAP 的前端镜像，仅供水合一致性校验） */
export const RAW_TYPE_TO_CATEGORY_IDENTITY: Record<string, string> = {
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
}
