/**
 * resourceTypeRegistry — Phase 10: 前端生产 helper
 *
 * 从真实 PRODUCTION_RESOURCE_CLASS_MAP 构建 resourceTypeValue → ResourceClassDescriptor 映射。
 * 提供 resolveChildInstances 和 mediaCardTypeForResource 函数。
 */
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

export interface ResourceClassDescriptor {
  resourceClass: any
  resourceTypeValue: string
}

/**
 * 从 PRODUCTION_RESOURCE_CLASS_MAP 构建 resourceTypeValue → ResourceClassDescriptor 映射。
 * 同时注册旧数据兼容别名。
 */
export function createResourceClassByTypeMap(): Record<string, ResourceClassDescriptor> {
  const map: Record<string, ResourceClassDescriptor> = {}

  for (const [, descriptor] of Object.entries(PRODUCTION_RESOURCE_CLASS_MAP)) {
    const desc = descriptor as ResourceClassDescriptor
    const key = desc.resourceTypeValue
    if (!map[key]) {
      map[key] = desc
    }
  }

  // 旧数据兼容别名
  const COMPAT_ALIASES: Array<[string, string]> = [
    ['singleImage', 'single-image'],
    ['video', 'movie'],
    ['videoFolder', 'animation'],
  ]

  for (const [alias, canonical] of COMPAT_ALIASES) {
    if (!map[alias]) {
      const descriptor = map[canonical]
      if (descriptor) {
        map[alias] = descriptor
      }
    }
  }

  return map
}

/**
 * 将 IPC 返回的 raw child 数据解析为 ResourceClass 实例。
 * - 先在 itemsById Map 中 O(1) 查找已有实例 → 找到则复用。
 * - 找不到则根据 raw.resourceType 选择真实 ResourceClass 调用 fromJSON。
 * - 未知类型进入 unsupported 数组，不静默降级。
 */
export function resolveChildInstances(
  rawChildren: any[],
  itemsById: Map<string, any>,
  resourceClassByType: Record<string, ResourceClassDescriptor>,
): { instances: any[]; unsupported: any[] } {
  const instances: any[] = []
  const unsupported: any[] = []

  for (const raw of rawChildren) {
    const rawId = String(raw.id ?? '')
    const existing = itemsById.get(rawId)
    if (existing) {
      instances.push(existing)
      continue
    }

    const rawType = String(
      BaseResources.extractPrimitiveValue(raw.resourceType?.value ?? raw.resourceType ?? '')
    ).trim()

    const descriptor = resourceClassByType[rawType]
    if (!descriptor) {
      unsupported.push(raw)
      continue
    }
    if (!descriptor.resourceClass?.fromJSON) {
      unsupported.push(raw)
      continue
    }
    try {
      instances.push(descriptor.resourceClass.fromJSON(raw))
    } catch {
      unsupported.push(raw)
    }
  }

  return { instances, unsupported }
}

/**
 * 将资源实例的 resourceType 映射到 MediaCard 组件的 type prop。
 * MediaCard validator (修改后):
 *   'game' | 'image' | 'singleimage' | 'novel' | 'video' | 'audio' |
 *   'folder' | 'anime' | 'website' | 'other'
 */
export function mediaCardTypeForResource(resourceType: string): string {
  const n = (resourceType || '').toLowerCase().trim()
  const map: Record<string, string> = {
    'game': 'game',
    // 收藏仓储保留规范身份 games；此处仅转换为卡片显示类型 game。
    'games': 'game',
    'software': 'game',
    'manga': 'image',
    'image': 'image',
    'singleimage': 'singleimage',
    'single-image': 'singleimage',
    'video': 'video',
    'movie': 'video',
    'videofolder': 'anime',
    'animation': 'anime',
    'novel': 'novel',
    'website': 'website',
    'audio': 'audio',
    'audiofolder': 'audio',
    'other': 'other',
  }
  return map[n] || 'other'
}

/**
 * Phase 12: 规范叶子身份 → 模型 resourceType 的白名单映射。
 *
 * 仅用于收藏中心水合"缺失 jsonData.resourceType 的合法旧数据行"：
 * 此时只能依据仓储已验证并返回的规范 row.resourceType 选择模型类。
 * 容器身份（audioFolder/videoFolder）与未知身份没有映射 ——
 * 调用方必须拒绝该行，禁止降级成 Other。
 */
export const CANONICAL_LEAF_TO_RAW_TYPE: Record<string, string> = {
  games: 'game',
  software: 'software',
  manga: 'manga',
  singleImage: 'single-image',
  video: 'movie',
  novel: 'novel',
  website: 'website',
  audio: 'audio',
  other: 'other',
}
