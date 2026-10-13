/**
 * 资源引用工具函数
 *
 * 提供 resourceType 规范化、ResourceReference 构造与验证等集中式逻辑。
 */

import type { ResourceReference } from '../types/resourceReference'
import type { PageConfig } from '../types/page'

/**
 * 获取所有可见页面的 ID 列表。
 * HomeView 和 RecentView 共用此函数，避免硬编码 pageId。
 */
export async function getVisiblePageIds(): Promise<string[]> {
  try {
    const { default: customPageManager } = await import('./CustomPageManager')
    await customPageManager.init()
    const pages: PageConfig[] = customPageManager.getVisiblePages()
    return pages.map(p => p.id).filter(Boolean)
  } catch {
    // 降级：返回默认常用页面
    return ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other']
  }
}

/**
 * 规范化 resourceType 别名映射表
 *
 * 所有别名统一映射到数据库资源表名作为规范值。
 * 这是唯一权威的映射 — 所有模块（HomeView、RecentView、GenericResourceView、
 * ResourceActivityService）必须使用同一个函数。
 */
const RESOURCE_TYPE_ALIAS_MAP: Record<string, string> = {
  // games
  'game': 'games',
  'Game': 'games',
  'games': 'games',

  // software
  'software': 'software',
  'Software': 'software',
  'soft': 'software',

  // manga / images
  'manga': 'manga',
  'Manga': 'manga',
  'image': 'manga',
  'Image': 'manga',
  'images': 'manga',

  // singleImage
  'singleImage': 'singleImage',
  'SingleImage': 'singleImage',
  'single-image': 'singleImage',

  // video
  'video': 'video',
  'Video': 'video',
  'videos': 'video',
  'movie': 'video',

  // videoFolder / anime
  'videoFolder': 'videoFolder',
  'anime': 'videoFolder',
  'Anime': 'videoFolder',
  'animation': 'videoFolder',
  'anime-series': 'videoFolder',
  'video-folder': 'videoFolder',

  // novel
  'novel': 'novel',
  'Novel': 'novel',
  'novels': 'novel',

  // website
  'website': 'website',
  'Website': 'website',
  'websites': 'website',

  // audio
  'audio': 'audio',
  'Audio': 'audio',
  // audioFolder（与服务端 canonical identity 一致；此前缺失导致 audioFolder 无法深链定位）
  'audioFolder': 'audioFolder',
  'AudioFolder': 'audioFolder',
  'audio-folder': 'audioFolder',

  // other
  'other': 'other',
  'Other': 'other',
}

/** 所有合法的规范 resourceType 值 */
const CANONICAL_RESOURCE_TYPES = new Set([
  'games', 'software', 'manga', 'singleImage', 'video',
  'videoFolder', 'novel', 'website', 'audio', 'audioFolder', 'other',
])

/**
 * 将任意 resourceType 字符串规范化为数据库表名形式。
 * 未知输入返回空字符串，调用方负责处理。
 */
export function normalizeResourceType(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    return ''
  }
  const canonical = RESOURCE_TYPE_ALIAS_MAP[value]
  return canonical ?? ''
}

/**
 * 检查是否为有效的规范 resourceType。
 */
export function isValidResourceType(value: string): boolean {
  return CANONICAL_RESOURCE_TYPES.has(value)
}

/**
 * 根据资源 ID、类型、页面 ID 构造 ResourceReference。
 * 所有值均先做规范化处理。
 */
export function createResourceReference(
  resourceId: unknown,
  resourceType: unknown,
  pageId: unknown,
): ResourceReference | null {
  const id = typeof resourceId === 'string' ? resourceId : ''
  const type = normalizeResourceType(resourceType)
  const page = typeof pageId === 'string' ? pageId.trim() : ''

  if (!id || !type || !page) {
    return null
  }

  return { resourceId: id, resourceType: type, pageId: page }
}

/**
 * 生成路由引用的稳定消费键。
 */
export function makeReferenceKey(ref: ResourceReference): string {
  return `${ref.pageId}::${ref.resourceType}::${ref.resourceId}`
}

/**
 * 从资源 item 对象和 pageId 构造 ResourceReference。
 * GenericResourceView 和测试共用此生产函数。
 */
export function getResourceReferenceFromItem(item: any, pageId: string): ResourceReference | null {
  const itemId = String(item.id?.value ?? item.id ?? '')
  const itemResourceType = normalizeResourceType(
    item.resourceType?.value ?? item.resourceType ?? item.constructor?.name ?? ''
  )
  return createResourceReference(itemId, itemResourceType, pageId)
}
