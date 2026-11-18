/**
 * Round 23C 批 7｜右栏当前分类「代表资源」懒加载组合（唯一右栏读取会话所有权）
 *
 * 为什么不复用 useCategoryMembers：
 * - useCategoryMembers 的 PAGE_LIMIT=200 是详情页 keyset 分页契约（loadMore/hasMore），
 *   右栏只需小额预览且不得加载整个分类；改小 limit 会破坏详情页分页会话。
 * - useCategoryMembers 订阅 onCategoriesChanged 并整表重载（既适用于详情页成员列表语义），
 *   右栏需要独立的「当前分类身份 + 代次」会话门禁与删除→引导态语义，二者广播身份和作用域不同，
 *   共用订阅会在分类中心与详情页之间产生双重/错误响应。
 * - 右栏代表资源需要逐项可用性（离线/缺盘）解析，useCategoryMembers 不提供。
 * 因此本组合只封装「读取、generation、缓存/防抖、重试、dispose」，绝不复制 category
 * repository / IPC 或任何写操作。
 *
 * 职责契约（任务书 二.3）：
 * - 只经既有 categoryMembersHydrate 读取真实成员，使用小额 limit（默认 5）。
 * - 分类被选中（setCategory 非空）后才发起加载；同一次选择/展开的重复触发经防抖合并，
 *   同一有效会话至多发起一次 categoryMembersHydrate 请求。
 * - categoryId/identity + generation 会话门禁：A 未完成切到 B，A 晚到零写入；
 *   A→B→C 连续切换只提交 C；卸载后晚到结果零写入。
 * - 失败进入稳定错误态并可重试；无成员显示真实空态；不伪造封面或占位资源。
 * - 水合过滤纪律与 useCategoryMembers.hydrateMemberRow 一致（资源类型身份一致性 + fromJSON
 *   校验），拒绝的孤儿/非法行跳过。
 * - 缺盘/不可用资源保留名称与真实身份，只对资源应用可用性徽标（不删除成员、不伪装可用）。
 */

import { ref, type Ref } from 'vue'
import { createResourceClassByTypeMap } from '../utils/resourceTypeRegistry'
import {
  CATEGORY_IDENTITY_TO_RAW_TYPE,
  RAW_TYPE_TO_CATEGORY_IDENTITY,
} from '../utils/categoryMemberRef'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
/** 本地可用性显示状态（与首页 HomeAvailabilityBadge 的 ContextAvailabilityStatus 结构一致）。 */
const CONTEXT_AVAILABLE_STATUSES = ['available', 'drive-offline', 'missing', 'binding-required', 'unknown'] as const

export type ContextAvailabilityStatus = typeof CONTEXT_AVAILABLE_STATUSES[number]
import type { CategoryHydratedMemberItem, CategoriesChangedPayload } from '../types/category'
import type { StorageBinding } from '../types/storageBinding'

/** 右栏代表资源小卡上限（只加载展示所需数量，绝不读取整个分类）。 */
export const CATEGORY_CONTEXT_REPRESENTATIVE_LIMIT = 5
/** 广播触发的前缀/集合变更重载防抖。 */
const RELOAD_DEBOUNCE_MS = 120

/** 封面候选字段（与首页最近浏览同一口径：按序取第一个非空真实值）。 */
const COVER_FIELDS: readonly string[] = [
  'coverPath', 'cover', 'thumbnail', 'coverImage', 'image', 'favicon', 'icon',
]

export interface ContextRepresentativeResource {
  /** 规范身份（主进程命名，如 games / audioFolder / videoFolder） */
  readonly identity: string
  readonly resourceId: string
  readonly addedAt: string
  /** 模型原始 resourceType（用于构造统一资源身份） */
  readonly rawType: string
  /** 真实资源名称（空名称条目在水合阶段跳过）。 */
  readonly name: string
  /** 真实封面（可能为空 → 组件用类型占位；禁止伪造图片）。 */
  readonly cover: string
  /** 真实格式（从 resourcePath 扩展名派生；可能为空）。 */
  readonly format: string
  readonly isWebsite: boolean
  readonly storageBinding: StorageBinding | null
  readonly resourcePath: string
  /** 可用性显示状态（available / drive-offline / missing / binding-required / unknown）。 */
  availability: ContextAvailabilityStatus
  /** 稳定选择身份键（identity::resourceId）。 */
  readonly key: string
}

export interface CategoryContextMembersApi {
  categoryId: Ref<string | null>
  items: Ref<ContextRepresentativeResource[]>
  loading: Ref<boolean>
  error: Ref<string>
  /** 当前分类被删除（广播命中）→ 页面退回引导态。 */
  deleted: Ref<boolean>
  /** 切换当前上下文分类（null=清除为引导态）；同 id 幂等，切换时递增代次并合并触发加载。 */
  setCategory: (categoryId: string | null) => void
  /** 失败重试：真实重新发起当前上下文请求（新代次）。 */
  retry: () => Promise<void>
  /** 幂等订阅 onCategoriesChanged（同一实例重复调用不叠加）。 */
  subscribe: () => void
  /** 外部广播路由入口（供页面单次订阅转发；按当前上下文分类过滤身份）。 */
  handleBroadcast: (payload: CategoriesChangedPayload) => void
  /** 释放订阅并使未完成请求失效（卸载后晚到结果零写入）。 */
  dispose: () => void
}


/** 从任意值提取字符串原始值（{value} 包裹与裸值都接受；非 string 返回空串）。 */
function readString(row: Record<string, unknown>, key: string): string {
  const raw = BaseResources.extractPrimitiveValue(row[key])
  return typeof raw === 'string' ? raw : ''
}

/** 封面候选字段提取。 */
function deriveCover(row: Record<string, unknown>): string {
  for (const field of COVER_FIELDS) {
    const value = readString(row, field)
    if (value) return value
  }
  // 单图资源文件本身即封面（与首页同一口径）。
  if (readString(row, 'resourceType') === 'single-image') {
    return readString(row, 'resourcePath')
  }
  return ''
}

/** 格式：从真实 resourcePath 末段扩展名派生。 */
function deriveFormat(row: Record<string, unknown>): string {
  const resourcePath = readString(row, 'resourcePath')
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** StorageBinding 运行时类型守卫：通过字段形状校验收窄为真实绑定结构。 */
function isStorageBinding(value: unknown): value is StorageBinding {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  if (typeof rec['version'] !== 'number') return false
  if (typeof rec['stableId'] !== 'string') return false
  if (typeof rec['identitySource'] !== 'string') return false
  if (typeof rec['identityReliable'] !== 'boolean') return false
  if (typeof rec['relativePath'] !== 'string') return false
  if (typeof rec['entryKind'] !== 'string') return false
  return true
}

/** 受信 storageBinding（来自资源 jsonData）提取：非空对象且具备稳定身份字段才接受。 */
function extractStorageBinding(row: Record<string, unknown>): StorageBinding | null {
  const raw = BaseResources.extractPrimitiveValue(row['storageBinding'])
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (typeof rec['stableId'] !== 'string' || typeof rec['relativePath'] !== 'string') return null
  if (rec['identitySource'] !== 'volume-guid' && rec['identitySource'] !== 'volume-serial') return null
  return isStorageBinding(raw) ? raw : null
}

/** StorageResolutionStatus → 统一显示状态（与首页可用性徽标映射一致）。 */
function mapAvailableStatus(status: string): ContextAvailabilityStatus {
  switch (status) {
    case 'AVAILABLE': return 'available'
    case 'DRIVE_NOT_CONNECTED': return 'drive-offline'
    case 'RESOURCE_NOT_FOUND': return 'missing'
    case 'BINDING_UNRELIABLE': return 'binding-required'
    case 'BINDING_REQUIRED': return 'binding-required'
    case 'INVALID_BINDING': return 'binding-required'
    case 'WEBSITE_SKIP': return 'available'
    default: return 'unknown'
  }
}

/** resolve-resource-path 结果 → 统一显示状态（只保留状态；失败按稳定错误码映射）。 */
function mapResolveResult(result: { success: boolean; status?: string; error?: { code?: string } }): ContextAvailabilityStatus {
  if (result.success === true) {
    return mapAvailableStatus(typeof result.status === 'string' ? result.status : '')
  }
  const code = result.error?.code
  if (code === 'DRIVE_NOT_CONNECTED') return 'drive-offline'
  if (code === 'RESOURCE_NOT_FOUND') return 'missing'
  if (code === 'BINDING_REQUIRED' || code === 'BINDING_UNRELIABLE' || code === 'INVALID_BINDING') return 'binding-required'
  return 'unknown'
}

export function useCategoryContextMembers(options?: { limit?: number }): CategoryContextMembersApi {
  const limit = options?.limit ?? CATEGORY_CONTEXT_REPRESENTATIVE_LIMIT
  const categoryId = ref<string | null>(null)
  const items = ref<ContextRepresentativeResource[]>([])
  const loading = ref(false)
  const error = ref('')
  const deleted = ref(false)

  let alive = true
  let generation = 0
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null
  const classMap = createResourceClassByTypeMap()

  /** 每次选中请求在发起时刻绑定 (generation, categoryId)；返回时任一生效条件不满足即零写入。 */
  function resetSessionState(): void {
    items.value = []
    loading.value = false
    error.value = ''
    deleted.value = false
  }

  /** 单行水合到代表资源；过滤纪律与 useCategoryMembers.hydrateMemberRow 一致。 */
  function hydrateRepresentative(row: CategoryHydratedMemberItem): ContextRepresentativeResource | null {
    const json = row.jsonData ?? {}
    const rawTypeInJson = BaseResources.extractPrimitiveValue(json['resourceType'])
    let rawType: string | undefined
    if (typeof rawTypeInJson === 'string' && rawTypeInJson !== '') {
      rawType = rawTypeInJson
    } else if (rawTypeInJson === undefined || rawTypeInJson === null) {
      rawType = CATEGORY_IDENTITY_TO_RAW_TYPE[row.resourceType]
    }
    if (!rawType || RAW_TYPE_TO_CATEGORY_IDENTITY[rawType] !== row.resourceType) return null
    const descriptor = classMap[rawType]
    if (!descriptor || typeof descriptor.resourceClass?.fromJSON !== 'function') return null
    try {
      descriptor.resourceClass.fromJSON(json)
    } catch {
      return null
    }
    const name = readString(json, 'name')
    if (!name) return null
    const resourcePath = readString(json, 'resourcePath') || readString(json, 'path')
    const isWebsite = row.resourceType === 'website'
    return {
      identity: row.resourceType,
      resourceId: row.resourceId,
      addedAt: row.addedAt,
      rawType,
      name,
      cover: deriveCover(json),
      format: deriveFormat(json),
      isWebsite,
      storageBinding: extractStorageBinding(json),
      resourcePath,
      availability: isWebsite ? 'available' : 'unknown',
      key: row.resourceType + '::' + row.resourceId,
    }
  }

  /** 逐项可用性解析：网站直接视为 available（无需本地文件）；无 binding 且无路径→unknown；否则探测。 */
  async function resolveItemAvailability(item: ContextRepresentativeResource): Promise<void> {
    if (item.isWebsite) {
      item.availability = 'available'
      return
    }
    if (item.storageBinding === null && item.resourcePath === '') {
      item.availability = 'unknown'
      return
    }
    try {
      const result = await resolveResourceAvailability(item.storageBinding, item.resourcePath || undefined, item.isWebsite)
      item.availability = mapResolveResult(result)
    } catch {
      item.availability = 'unknown'
    }
  }

  async function load(generationValue: number, categoryIdValue: string): Promise<boolean> {
    const a = window.electronAPI
    if (!a || typeof a.categoryMembersHydrate !== 'function') {
      if (alive && generationValue === generation) error.value = 'API_NOT_AVAILABLE'
      return false
    }
    loading.value = true
    error.value = ''
    let page
    try {
      page = await a.categoryMembersHydrate({ categoryId: categoryIdValue, limit })
    } catch {
      if (alive && generationValue === generation) error.value = 'DATABASE_ERROR'
      return false
    }
    if (!alive || generationValue !== generation || categoryIdValue !== categoryId.value) return false
    if (!page || page.ok !== true || !page.data) {
      error.value = (page && page.code) || 'DATABASE_ERROR'
      return false
    }
    const hydrated: ContextRepresentativeResource[] = []
    for (const row of page.data.items) {
      const item = hydrateRepresentative(row)
      if (item) hydrated.push(item)
    }
    for (const item of hydrated) {
      await resolveItemAvailability(item)
      if (!alive || generationValue !== generation || categoryIdValue !== categoryId.value) return false
    }
    if (!alive || generationValue !== generation || categoryIdValue !== categoryId.value) return false
    items.value = hydrated
    error.value = ''
    return true
  }

  function setCategory(nextCategoryId: string | null): void {
    if (nextCategoryId === categoryId.value) return
    categoryId.value = nextCategoryId
    generation += 1
    resetSessionState()
    if (nextCategoryId !== null) {
      // 选择/展开触发：优先合并——同 id 幂等（至多一次请求），不同 id 以代次门禁丢弃旧会话晚到。
      const gen = generation
      const cid = nextCategoryId
      loading.value = true
      void (async () => {
        await load(gen, cid)
        if (alive && gen === generation) loading.value = false
      })()
    } else {
      loading.value = false
    }
  }

  async function retry(): Promise<void> {
    if (categoryId.value === null) return
    const gen = ++generation
    resetSessionState()
    loading.value = true
    await load(gen, categoryId.value)
    if (alive && gen === generation) loading.value = false
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (!alive || !payload || categoryId.value === null) return
    if (payload.changeType === 'delete' && payload.categoryId === categoryId.value) {
      deleted.value = true
      return
    }
    if (payload.changeType === 'members') {
      // apply 广播无 categoryId（跨多分类）→ 防抖重载；单分类广播需命中当前上下文分类。
      if (!payload.categoryId || payload.categoryId === categoryId.value) {
        if (reloadTimer) clearTimeout(reloadTimer)
        reloadTimer = setTimeout(() => {
          reloadTimer = null
          if (!alive || categoryId.value === null) return
          const gen = generation
          const cid = categoryId.value
          void (async () => {
            await load(gen, cid)
            if (alive && gen === generation) loading.value = false
          })()
        }, RELOAD_DEBOUNCE_MS)
      }
    }
  }

  function subscribe(): void {
    if (disposeBroadcast) return
    const a = window.electronAPI
    if (a && typeof a.onCategoriesChanged === 'function') {
      disposeBroadcast = a.onCategoriesChanged(handleBroadcast)
    }
  }

  function dispose(): void {
    alive = false
    generation += 1
    if (reloadTimer) { clearTimeout(reloadTimer); reloadTimer = null }
    if (disposeBroadcast) {
      try { disposeBroadcast() } catch { /* 忽略 */ }
      disposeBroadcast = null
    }
  }

  return { categoryId, items, loading, error, deleted, setCategory, retry, subscribe, dispose, handleBroadcast }
}