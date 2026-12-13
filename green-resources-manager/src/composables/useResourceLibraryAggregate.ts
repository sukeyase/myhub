/**
 * Round 23D 阶段二内部第一个步骤：全部资源聚合协调器（v3，修复 ACCEPT-146 P1-1~P1-2）。
 *
 * 本 composable 是 /resource-library 路线的聚合数据所有者。v2 已关闭 ACCEPT-145
 * P1-1~P1-3（真实多态水合、权威 pageId 去重、子请求 token ABA 门禁），本 v3 原地修复
 * ACCEPT-146 两项 P1：
 * - P1-1：移除手写 DEFAULT_TRUSTED_RESOURCE_PAGES 第二份映射；pageId 的 resourceTypes
 *   权威来源改为真实页面配置加载链（PageConfigLoader/getAllPageConfigs/getPageConfigById），
 *   仅保留“十个受信 pageId”安全白名单（TRUSTED_AGGREGATE_PAGE_IDS），每个 pageId 的
 *   resourceTypes 从真实 pageConfig 获取并经过运行时校验；缺失/非法 resourceTypes、
 *   未知类型或重复 pageId 一律安全跳过，绝不静默伪造默认类型。
 * - P1-2：删除 buildHydrationClassMap 中对宽 registry 描述符的类型断言；改为对未知
 *   registry 描述符的真实运行时守卫（非 null、非数组 object；resourceClass 非 null、
 *   非数组 object；fromJSON 为 function），fromJSON 返回先视为 unknown，再经
 *   instanceof BaseResources 验证真实实例；非法条目仅跳过并计数，不崩溃、不降级 Other。
 *
 * 契约要点（保持）：数据来源 = 受信 pageId（白名单）对应的真实页面配置 resourceTypes +
 * 既有 sqliteGetPageData；不新增宽 IPC；单页失败隔离；全部页失败才整体 error；
 * 先统一排序再分页切片；generation/dispose；零 IPC listener。
 *
 * 安全：零类型断言、零双重断言、零非空断言、零编译器抑制注释、零虚假 interface；
 * 未知输入一律经运行时类型守卫与真实生产 hydrator 收窄。
 */

import { computed, reactive, ref, shallowRef, type Ref } from 'vue'
import { normalizeResourceType } from '../utils/resourceReference'
import { canonicalizeTag, processTagsList, type TagEntry } from '../utils/tagCanonical'
import { createResourceClassByTypeMap, CANONICAL_LEAF_TO_RAW_TYPE } from '../utils/resourceTypeRegistry'
import { Novel } from '../configs/resources/novel'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { getAllPageConfigs, getPageConfigById } from '../configs/pages'

/** 页面数据最小读取 API（生产为 window.electronAPI；测试为 typed mock）。 */
export interface ResourceLibraryPageDataApi {
  sqliteGetPageData: (pageId: string) => Promise<ResourceLibraryPageDataResult>
}

/** 页面数据读取结果（与既有 sqliteGetPageData 契约一致）。 */
export interface ResourceLibraryPageDataResult {
  ok: boolean
  data?: unknown[]
  message?: string
}

/** 受信聚合页描述：pageId 与权威类型集合。 */
export interface ResourceLibraryTrustedPage {
  pageId: string
  /** 权威 canonical resourceType（其页面配置 resourceTypes 首个类名规范化结果）。 */
  resourceType: string
  /** 页面配置 resourceTypes 原样类名（权威类型集合的事实来源）。 */
  resourceTypes: readonly string[]
}

/**
 * 权威页面配置来源：聚合器经此读取真实页面配置的 resourceTypes（生产为 PageConfigLoader
 * 加载链；测试为 mock）。返回原始配置对象，由聚合器自行运行时校验。
 */
export interface ResourceLibraryPageConfigSource {
  getPageConfigs(): readonly unknown[]
  getPageConfigById?(id: string): unknown
}

/**
 * “十个受信 pageId”安全白名单：只表达允许聚合访问哪些 pageId，不含任何 resourceTypes。
 * 每个 pageId 的 resourceTypes 必须来自真实页面配置并经运行时校验。
 */
export const TRUSTED_AGGREGATE_PAGE_IDS: readonly string[] = Object.freeze([
  'games',
  'software',
  'images',
  'single-image',
  'videos',
  'anime-series',
  'novels',
  'websites',
  'audio',
  'other',
])

/** 聚合项：跨类型统一身份 + 已水合的真实资源实例。 */
export interface ResourceLibraryAggregateItem {
  resourceType: string
  resourceId: string
  pageId: string
  /** 真实生产资源类实例（Game/Manga/Novel/…）。 */
  resource: BaseResources
}

/** 聚合排序键（跨类型可比较的公共字段）。 */
export type ResourceLibrarySortKey = 'name' | 'resourceType' | 'resourceId'
export type ResourceLibrarySortOrder = 'asc' | 'desc'

export interface ResourceLibrarySort {
  key: ResourceLibrarySortKey
  order: ResourceLibrarySortOrder
}

/** Session-only navigation state. Resource records are always loaded again. */
export interface ResourceLibraryBrowseState {
  selectedType: string | null
  selectedTags: string[]
  searchQuery: string
  sort: ResourceLibrarySort
  page: number
  pageSize: number
}

/** 大类 facet：canonical resourceType 与本轮已载入资源数。 */
export interface ResourceLibraryTypeFacet {
  resourceType: string
  count: number
}

/** Tag facet：既有规范化结果与展示文本、本轮当前范围内资源数。 */
export interface ResourceLibraryTagFacet {
  tagCanonical: string
  tagDisplay: string
  count: number
}

/** 单页读取失败记录。 */
export interface ResourceLibraryPageFailure {
  pageId: string
  message: string
}

export type ResourceLibraryAggregateStatus = 'idle' | 'loading' | 'ready' | 'error'

/** 每个子 pageId 独立请求的结算结果（token/gen 用于门禁）。 */
interface PageLoadOutcome {
  page: ResourceLibraryTrustedPage
  token: number
  gen: number
  kind: 'ok' | 'fail'
  items?: ResourceLibraryAggregateItem[]
  skipped?: number
  message?: string
}

/** 聚合控制器的依赖注入。 */
export interface ResourceLibraryAggregateDeps {
  /** 最小读取 API。缺省或非 Electron 环境时按“API 不可用”失败（不发起读取）。 */
  api?: ResourceLibraryPageDataApi
  /** Electron 环境标志（生产为 window.electronAPI 存在性；测试为 true）。 */
  isElectronEnvironment?: boolean
  /** 受信聚合页列表（直接覆盖；用于 ABA/权威去重等精确语义测试）。 */
  trustedPages?: readonly ResourceLibraryTrustedPage[]
  /** 权威页面配置来源（默认复用 PageConfigLoader 加载链；测试用 mock）。 */
  pageConfigSource?: ResourceLibraryPageConfigSource
  /** 受信 pageId 白名单（默认 TRUSTED_AGGREGATE_PAGE_IDS）。 */
  trustedPageIds?: readonly string[]
  /** 初始排序（默认 name asc）。 */
  sort?: ResourceLibrarySort
  /** 初始每页条数（默认 24）。 */
  pageSize?: number
  /** Browse state captured by this router before navigating away. */
  initialBrowseState?: ResourceLibraryBrowseState
}

/** 运行时类型守卫：把未知值收窄为 record（非数组、非 null 的对象）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 运行时类型守卫：把未知值收窄为非空字符串数组。 */
function isStringArray(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false
  for (const item of value) {
    if (typeof item !== 'string') return false
  }
  return true
}

/** 水合类描述符：fromJSON 返回先视为 unknown，由调用方经 instanceof 验证真实实例。 */
type HydrationDescriptor = { resourceClass: { fromJSON: (raw: Record<string, unknown>) => unknown } }
type ResourceClassByType = Record<string, HydrationDescriptor>

/** 运行时类型守卫：未知值是否可作“带 fromJSON 的资源类/描述符”。 */
function isResourceClassLike(value: unknown): value is { fromJSON: (raw: Record<string, unknown>) => unknown } {
  if (value === null || value === undefined) return false
  if (Array.isArray(value)) return false
  if (typeof value !== 'function' && typeof value !== 'object') return false
  if (!('fromJSON' in value)) return false
  return typeof value.fromJSON === 'function'
}

/** 真实页面配置来源（复用 PageConfigLoader）。 */
function defaultPageConfigSource(): ResourceLibraryPageConfigSource {
  return {
    getPageConfigs(): unknown[] {
      return getAllPageConfigs().map((meta) => ({
        id: meta.config.id,
        resourceTypes: meta.config.resourceTypes,
      }))
    },
    getPageConfigById(id: string): unknown {
      const meta = getPageConfigById(id)
      if (meta === undefined) return undefined
      return { id: meta.config.id, resourceTypes: meta.config.resourceTypes }
    },
  }
}

/**
 * 从单个原始页面配置构建受信页。配置缺失、resourceTypes 非数组、元素非字符串、
 * 全部类型未知（规范化后为空）或首个类型未知时返回 undefined（调用方安全跳过）。
 */
function buildTrustedPage(config: unknown): ResourceLibraryTrustedPage | undefined {
  if (!isRecord(config)) return undefined
  const id = typeof config.id === 'string' ? config.id.trim() : ''
  if (id.length === 0) return undefined
  const resourceTypes = config.resourceTypes
  if (!isStringArray(resourceTypes)) return undefined
  let knownCount = 0
  for (const item of resourceTypes) {
    if (normalizeResourceType(item).length > 0) knownCount += 1
  }
  if (knownCount === 0) return undefined
  const resourceType = normalizeResourceType(resourceTypes[0])
  if (resourceType.length === 0) return undefined
  return { pageId: id, resourceType, resourceTypes: [...resourceTypes] }
}

/**
 * 从真实页面配置来源构建受信页列表：按白名单迭代，仅采用配置中存在且校验通过的 pageId；
 * 白名单重复 pageId 跳过；配置缺失/非法则跳过；未受信 pageId 即使出现在配置中也忽略。
 */
function buildTrustedPagesFromSource(
  source: ResourceLibraryPageConfigSource,
  trustedPageIds: readonly string[],
): ResourceLibraryTrustedPage[] {
  const configs = source.getPageConfigs()
  const configById = new Map<string, unknown>()
  for (const item of configs) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (id.length === 0) continue
    if (!configById.has(id)) configById.set(id, item)
  }
  const pages: ResourceLibraryTrustedPage[] = []
  const seen = new Set<string>()
  for (const pid of trustedPageIds) {
    if (typeof pid !== 'string' || pid.length === 0) continue
    if (seen.has(pid)) continue
    seen.add(pid)
    const config = configById.get(pid)
    if (config === undefined) continue
    const page = buildTrustedPage(config)
    if (page === undefined) continue
    pages.push(page)
  }
  return pages
}

/**
 * 抽象字符串原值：兼容 ResourceField 风格的 { value } 包装与裸字符串。
 * 非法输入返回 ''（调用方据此判定缺失并跳过）。
 */
function extractString(value: unknown): string {
  if (typeof value === 'string') return value
  if (isRecord(value) && 'value' in value) return extractString(value.value)
  return ''
}

/**
 * 单条聚合项展示名：从真实资源实例读取（不重复维护字符串 DTO）。
 * BaseResources 声明抽象 name: ResourceField<string>，经 extractString 取原始值。
 */
export function aggregateItemName(item: ResourceLibraryAggregateItem): string {
  return extractString(item.resource.name)
}

/**
 * 把宽 registry 描述符映射收窄为已验证的水合描述符。
 * 每个候选都作为未知运行时输入验证：descriptor 非 null、非数组 object；
 * resourceClass 非 null、非数组 object；fromJSON 必须为 function。非法条目仅跳过。
 */
export function buildHydrationClassMap(
  sourceMap: Record<string, unknown> = createResourceClassByTypeMap(),
): ResourceClassByType {
  const typed: ResourceClassByType = {}
  for (const key of Object.keys(sourceMap)) {
    const candidate = sourceMap[key]
    if (!isRecord(candidate)) continue
    const resourceClass = candidate.resourceClass
    if (!isResourceClassLike(resourceClass)) continue
    typed[key] = { resourceClass }
  }
  return typed
}

/**
 * 解析行 resourceType 对应的水合描述符。
 * 1) 直接按 resourceTypeValue 匹配；2) 未知/别名经 canonical 身份 + CANONICAL_LEAF_TO_RAW_TYPE 回退。
 */
function resolveHydrationClass(rawType: string, classMap: ResourceClassByType): HydrationDescriptor | undefined {
  if (rawType.length === 0) return undefined
  const direct = classMap[rawType]
  if (direct) return direct
  const identity = normalizeResourceType(rawType)
  if (identity.length === 0) return undefined
  const key = CANONICAL_LEAF_TO_RAW_TYPE[identity]
  if (key && classMap[key]) return classMap[key]
  return undefined
}

/**
 * 运行时类型守卫：把生产 hydrator 返回的未知结果收窄为 BaseResources 实例。
 * fromJSON 以 new this() 创建实例（this 继承 BaseResources），因此 instanceof BaseResources 成立。
 */
function isHydratedResource(value: unknown): value is BaseResources {
  return value instanceof BaseResources
}

/**
 * 单行水合：按行真实 resourceType 经生产描述符 fromJSON 生成真实实例。
 * 仅当身份/水合全部合法时返回；否则 null（跳过并计数）。
 */
export function hydrateRow(
  row: unknown,
  classMap: ResourceClassByType,
): { canonicalType: string; resourceId: string; resource: BaseResources } | null {
  if (!isRecord(row)) return null
  const rawResourceId = extractString(row.id)
  if (rawResourceId.length === 0) return null
  const rawType = extractString(row.resourceType)
  if (rawType.length === 0) return null
  const descriptor = resolveHydrationClass(rawType, classMap)
  if (descriptor === undefined) return null
  if (typeof descriptor.resourceClass.fromJSON !== 'function') return null
  let candidate: unknown
  try {
    candidate = descriptor.resourceClass.fromJSON(row)
  } catch {
    return null
  }
  if (!isHydratedResource(candidate)) return null
  const resource = candidate
  const canonicalType = normalizeResourceType(extractString(resource.resourceType))
  if (canonicalType.length === 0) return null
  // 权威一致性守卫：水合实例 id 必须与行 id 一致。
  if (extractString(resource.id) !== rawResourceId) return null
  return { canonicalType, resourceId: rawResourceId, resource }
}

/** 每个子 pageId 的请求 token（单调递增，从不清零）。 */
let nextRequestToken = 0

/** 聚合页定义一致性：两个受信页定义相等（pageId + resourceType + resourceTypes 集合相同）。 */
function trustedPagesEqual(a: ResourceLibraryTrustedPage, b: ResourceLibraryTrustedPage): boolean {
  if (a.pageId !== b.pageId || a.resourceType !== b.resourceType) return false
  if (a.resourceTypes.length !== b.resourceTypes.length) return false
  for (let i = 0; i < a.resourceTypes.length; i++) {
    if (a.resourceTypes[i] !== b.resourceTypes[i]) return false
  }
  return true
}

/** 受信页权威 canonical 集合：resourceTypes（类名）→ 规范化 identity。 */
function authoritativeCanonicalTypes(pageDef: ResourceLibraryTrustedPage): Set<string> {
  const set = new Set<string>()
  for (const rt of pageDef.resourceTypes) {
    const canonical = normalizeResourceType(rt)
    if (canonical.length > 0) set.add(canonical)
  }
  return set
}

/** 使用码点顺序比较，确保 facet 展示不受系统语言或原始行顺序影响。 */
function compareStableText(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** 从真实水合资源的 ResourceField 读取合法 Tag；非法/缺失字段只产生空集合。 */
function resourceTagEntries(item: ResourceLibraryAggregateItem): TagEntry[] {
  const field: unknown = item.resource.tags
  if (!isRecord(field)) return []
  return processTagsList(field.value).entries
}

/** 每个 canonical 类型按 resourceType::resourceId 只计一个已载入资源。 */
function buildTypeFacets(items: readonly ResourceLibraryAggregateItem[]): ResourceLibraryTypeFacet[] {
  const counts = new Map<string, number>()
  const seen = new Set<string>()
  for (const item of items) {
    const resourceType = normalizeResourceType(item.resourceType)
    if (resourceType.length === 0 || resourceType !== item.resourceType) continue
    const key = resourceType + '::' + item.resourceId
    if (seen.has(key)) continue
    seen.add(key)
    counts.set(resourceType, (counts.get(resourceType) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([resourceType, count]) => ({ resourceType, count }))
    .sort((a, b) => compareStableText(a.resourceType, b.resourceType))
}

/** 当前类型范围的 Tag facet；同资源重复 canonical Tag 只计一次。 */
function buildTagFacets(items: readonly ResourceLibraryAggregateItem[]): ResourceLibraryTagFacet[] {
  const byCanonical = new Map<string, { tagDisplay: string; count: number }>()
  const seenResources = new Set<string>()
  for (const item of items) {
    const resourceType = normalizeResourceType(item.resourceType)
    if (resourceType.length === 0 || resourceType !== item.resourceType) continue
    const resourceKey = resourceType + '::' + item.resourceId
    if (seenResources.has(resourceKey)) continue
    seenResources.add(resourceKey)

    const perResource = new Map<string, string>()
    for (const entry of resourceTagEntries(item)) {
      const currentDisplay = perResource.get(entry.tagCanonical)
      if (currentDisplay === undefined || compareStableText(entry.tagDisplay, currentDisplay) < 0) {
        perResource.set(entry.tagCanonical, entry.tagDisplay)
      }
    }
    for (const [tagCanonical, tagDisplay] of perResource) {
      const current = byCanonical.get(tagCanonical)
      if (current === undefined) {
        byCanonical.set(tagCanonical, { tagDisplay, count: 1 })
        continue
      }
      current.count += 1
      if (compareStableText(tagDisplay, current.tagDisplay) < 0) current.tagDisplay = tagDisplay
    }
  }
  return [...byCanonical.entries()]
    .map(([tagCanonical, facet]) => ({ tagCanonical, tagDisplay: facet.tagDisplay, count: facet.count }))
    .sort((a, b) => compareStableText(a.tagCanonical, b.tagCanonical))
}

function canonicalizeSelectedTags(values: readonly unknown[]): string[] {
  const canonical = new Set<string>()
  for (const value of values) {
    const entry = canonicalizeTag(value)
    if (entry !== null) canonical.add(entry.tagCanonical)
  }
  return [...canonical].sort(compareStableText)
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * 创建聚合控制器。
 * 返回的 Ref 均为只读对外（调用方不可直接改写聚合状态；仅经 load/setPage/… 更新）。
 */
type CommittedFields = { name?: string; author?: string; isFavorite?: boolean }
type CommittedResourcePatch = { resourceType: string; resourceId: string } & CommittedFields

function committedResourceKey(resourceType: string, resourceId: string): string {
  return JSON.stringify([resourceType, resourceId])
}

function applyCommittedFields(item: ResourceLibraryAggregateItem, fields: CommittedFields): boolean {
  const resource = reactive(item.resource)
  const renamed = fields.name !== undefined && fields.name !== resource.name.value
  const favoriteChanged = fields.isFavorite !== undefined && fields.isFavorite !== resource.isFavorite.value
  if (renamed) resource.name.value = fields.name
  if (favoriteChanged) resource.isFavorite.value = fields.isFavorite
  let authorChanged = false
  if (resource instanceof Novel && fields.author !== undefined && resource.author.value !== fields.author) {
    resource.author.value = fields.author
    authorChanged = true
  }
  return renamed || favoriteChanged || authorChanged
}

export function useResourceLibraryAggregate(
  deps: ResourceLibraryAggregateDeps = {},
): ResourceLibraryAggregateController {
  const api = deps.api
  const isElectronEnvironment = deps.isElectronEnvironment ?? false
  const initialState = deps.initialBrowseState
  const initialSort: ResourceLibrarySort = initialState?.sort ?? deps.sort ?? { key: 'name', order: 'asc' }
  const initialPageSize = initialState?.pageSize ?? deps.pageSize ?? 24
  let initialLoad = true

  const pageConfigSource = deps.pageConfigSource ?? defaultPageConfigSource()
  const trustedPageIds = deps.trustedPageIds ?? TRUSTED_AGGREGATE_PAGE_IDS

  /** 直接覆盖的受信页（来自 deps.trustedPages 或 setTrustedPages）；非 null 时优先于配置来源。 */
  let trustOverride: readonly ResourceLibraryTrustedPage[] | null = deps.trustedPages ? [...deps.trustedPages] : null

  /** 当前生效的受信聚合页集合快照。 */
  function currentTrustedPages(): readonly ResourceLibraryTrustedPage[] {
    if (trustOverride !== null) return trustOverride
    return buildTrustedPagesFromSource(pageConfigSource, trustedPageIds)
  }

  /** 当前受信聚合页（可替换；用于过期 pageId / ABA 判定）。 */
  const trustedPages = ref<readonly ResourceLibraryTrustedPage[]>(currentTrustedPages())

  const status = ref<ResourceLibraryAggregateStatus>('idle')
  /** 去重后、尚未排序的原始条目（按受信页顺序 + 页内行顺序）。 */
  const rawItems = shallowRef<ResourceLibraryAggregateItem[]>([])
  const pageFailures = ref<readonly ResourceLibraryPageFailure[]>([])
  const skippedInvalidCount = ref(0)
  const dedupReplacedCount = ref(0)
  const error = ref<string | null>(null)
  const selectedType = ref<string | null>(initialState?.selectedType ?? null)
  const selectedTags = ref<string[]>(canonicalizeSelectedTags(initialState?.selectedTags ?? []))
  const searchQuery = ref(initialState?.searchQuery ?? '')

  const sort = ref<ResourceLibrarySort>({ ...initialSort })
  const page = ref(initialState?.page ?? 1)
  const pageSize = ref(initialPageSize)

  /** 完整成功水合集合按既有排序规则排列，供 facet 与 loadedCount 使用。 */
  const allItems = computed<ResourceLibraryAggregateItem[]>(() =>
    sortItems(rawItems.value, sort.value),
  )
  const loadedCount = computed(() => allItems.value.length)
  const typeFacets = computed<ResourceLibraryTypeFacet[]>(() => buildTypeFacets(allItems.value))
  const typeScopedItems = computed<ResourceLibraryAggregateItem[]>(() => selectedType.value === null
    ? allItems.value
    : allItems.value.filter((item) => item.resourceType === selectedType.value))
  const tagFacets = computed<ResourceLibraryTagFacet[]>(() => buildTagFacets(typeScopedItems.value))

  /** 已选 Tag 以 AND 匹配；facet 仍来自未按 Tag 过滤的完整大类范围。 */
  const items = computed<ResourceLibraryAggregateItem[]>(() => {
    const query = searchQuery.value.trim().toLowerCase()
    const requiredTags = new Set(selectedTags.value)
    return typeScopedItems.value.filter((item) => {
      if (query && !aggregateItemName(item).toLowerCase().includes(query)) return false
      if (requiredTags.size === 0) return true
      const itemTags = new Set(resourceTagEntries(item).map((entry) => entry.tagCanonical))
      for (const tag of requiredTags) {
        if (!itemTags.has(tag)) return false
      }
      return true
    })
  })
  const totalCount = computed(() => items.value.length)

  /** 排序后的分页切片（后分页）。 */
  const paginatedItems = computed<ResourceLibraryAggregateItem[]>(() =>
    paginateItems(items.value, page.value, pageSize.value),
  )

  /** 生命周期门禁：dispose 后禁写；dispose 递增 generation。 */
  let generation = 0
  let disposed = false
  const pendingPatches = new Map<string, CommittedFields>()

  function applyCommittedPatch(update: CommittedResourcePatch): void {
    if (disposed || !update || typeof update.resourceType !== 'string' || typeof update.resourceId !== 'string') return
    const fields: CommittedFields = {}
    if (typeof update.name === 'string') fields.name = update.name
    if (update.resourceType === 'novel' && typeof update.author === 'string') fields.author = update.author
    if (typeof update.isFavorite === 'boolean') fields.isFavorite = update.isFavorite
    if (fields.name === undefined && fields.author === undefined && fields.isFavorite === undefined) return
    const key = committedResourceKey(update.resourceType, update.resourceId)
    if (status.value === 'loading') pendingPatches.set(key, { ...pendingPatches.get(key), ...fields })
    const index = rawItems.value.findIndex(item =>
      item.resourceType === update.resourceType && item.resourceId === update.resourceId)
    if (index < 0) return
    const item = rawItems.value[index]
    if (!applyCommittedFields(item, fields)) return
    const next = [...rawItems.value]
    next[index] = { ...item }
    rawItems.value = next
  }

  /** 每个 pageId 的“当前有效 token”：定义/请求变化即失效旧 token（ABA 门禁）。 */
  const pageTokens = new Map<string, number>()

  /** 写入前门禁：未 dispose & 仍为当前代次。 */
  function isActive(gen: number): boolean {
    return !disposed && gen === generation
  }

  /** 变更受信页定义：新增/移除/定义变化都使对应 pageId 的 pending token 失效。 */
  function setTrustedPages(pages: readonly ResourceLibraryTrustedPage[]): void {
    const oldPages = trustedPages.value
    const oldById = new Map(oldPages.map((p) => [p.pageId, p]))
    const newById = new Map(pages.map((p) => [p.pageId, p]))
    const changedIds = new Set<string>()
    for (const pageId of newById.keys()) {
      const oldDef = oldById.get(pageId)
      const newDef = newById.get(pageId)
      if (!oldDef || !trustedPagesEqual(oldDef, newDef)) changedIds.add(pageId)
    }
    for (const pageId of oldById.keys()) {
      if (!newById.has(pageId)) changedIds.add(pageId)
    }
    for (const pageId of changedIds) {
      pageTokens.set(pageId, ++nextRequestToken)
    }
    trustOverride = [...pages]
    trustedPages.value = [...pages]
  }

  /** 页面权威性：该页 resourceTypes（规范化后）包含该 canonical 类型。 */
  function isAuthoritative(pageDef: ResourceLibraryTrustedPage, canonicalType: string): boolean {
    return authoritativeCanonicalTypes(pageDef).has(canonicalType)
  }

  /**
   * 发起单页读取。每个 pageId 分配独立 token；结果在结算后统一处理。
   * 读取期不写任何聚合状态（由 load 在全部结算后一次性合并）。
   */
  async function requestPage(pageDef: ResourceLibraryTrustedPage, gen: number, token: number): Promise<PageLoadOutcome> {
    if (!isElectronEnvironment || !api || typeof api.sqliteGetPageData !== 'function') {
      return { page: pageDef, token, gen, kind: 'fail', message: '数据库 API 不可用' }
    }
    try {
      const result = await api.sqliteGetPageData(pageDef.pageId)
      if (!isActive(gen)) {
        return { page: pageDef, token, gen, kind: 'fail', message: '请求已过期' }
      }
      if (!result || !result.ok) {
        const message = typeof result?.message === 'string' && result.message.length > 0
          ? result.message
          : '获取页面数据失败'
        return { page: pageDef, token, gen, kind: 'fail', message }
      }
      const gathered = gatherPageItems(pageDef, result.data ?? [])
      return { page: pageDef, token, gen, kind: 'ok', items: gathered.items, skipped: gathered.skipped }
    } catch (e) {
      const message = e instanceof Error && e.message.length > 0 ? e.message : '加载页面失败'
      return { page: pageDef, token, gen, kind: 'fail', message }
    }
  }

  function load(): Promise<void> {
    if (disposed) return Promise.resolve()
    const gen = ++generation
    pendingPatches.clear()
    status.value = 'loading'
    rawItems.value = []
    pageFailures.value = []
    skippedInvalidCount.value = 0
    dedupReplacedCount.value = 0
    error.value = null
    if (!initialLoad) page.value = 1
    initialLoad = false

    // 快照受信页顺序与集合：加载完成次序不影响最终顺序。
    const pagesSnapshot = [...currentTrustedPages()]
    if (trustOverride === null) {
      trustedPages.value = pagesSnapshot
    }
    const order = pagesSnapshot.map((p) => p.pageId)

    // 为每个 pageId 发放新 token（最新事件：本次 load）。
    const issued = new Map<string, number>()
    for (const pageDef of pagesSnapshot) {
      const token = ++nextRequestToken
      pageTokens.set(pageDef.pageId, token)
      issued.set(pageDef.pageId, token)
    }

    return Promise.all(pagesSnapshot.map((p) => requestPage(p, gen, issued.get(p.pageId) ?? 0))).then((outcomes) => {
      if (!isActive(gen)) return
      mergeOutcomes(outcomes, order)
    })
  }

  /** 子请求写入门禁：dispose / generation / pageId 存在 / token 匹配 / 定义一致。 */
  function outcomeWritable(outcome: PageLoadOutcome): boolean {
    if (disposed) return false
    if (outcome.gen !== generation) return false
    if (!trustedPages.value.some((p) => p.pageId === outcome.page.pageId)) return false
    const currentToken = pageTokens.get(outcome.page.pageId)
    if (currentToken === undefined || outcome.token !== currentToken) return false
    return true
  }

  /** 合并全部子请求结果：按受信页顺序去重（权威优先）、收集失败与非法计数、排序。 */
  function mergeOutcomes(outcomes: readonly PageLoadOutcome[], order: readonly string[]): void {
    const byPage = new Map<string, PageLoadOutcome>()
    for (const outcome of outcomes) {
      byPage.set(outcome.page.pageId, outcome)
    }

    const currentPages = trustedPages.value
    const pageById = new Map(currentPages.map((p) => [p.pageId, p]))
    const merged: ResourceLibraryAggregateItem[] = []
    const byKey = new Map<string, { item: ResourceLibraryAggregateItem; authoritative: boolean }>()
    const failures: ResourceLibraryPageFailure[] = []
    let acceptedSuccessCount = 0
    let skipped = 0
    let replaced = 0

    for (const pageId of order) {
      const outcome = byPage.get(pageId)
      if (!outcome) continue
      // ABA/过期门禁：pageId 必须仍存在、token 必须仍是当前有效 token、generation 有效、未 dispose。
      if (!outcomeWritable(outcome)) continue
      const pageDef = pageById.get(pageId)
      if (!pageDef) continue
      if (outcome.kind === 'fail') {
        failures.push({ pageId, message: outcome.message ?? '获取页面数据失败' })
        continue
      }
      acceptedSuccessCount += 1
      for (const hydrated of outcome.items ?? []) {
        const key = hydrated.resourceType + '::' + hydrated.resourceId
        const authoritative = isAuthoritative(pageDef, hydrated.resourceType)
        const existing = byKey.get(key)
        if (!existing) {
          byKey.set(key, { item: hydrated, authoritative })
        } else if (authoritative && !existing.authoritative) {
          byKey.set(key, { item: hydrated, authoritative })
          replaced += 1
        }
      }
      skipped += outcome.skipped ?? 0
    }

    for (const entry of byKey.values()) {
      const patch = pendingPatches.get(committedResourceKey(entry.item.resourceType, entry.item.resourceId))
      if (patch) applyCommittedFields(entry.item, patch)
      merged.push(entry.item)
    }

    pendingPatches.clear()
    const activeCount = order.reduce((count, id) => count + (pageById.has(id) ? 1 : 0), 0)
    const totalFailed = failures.length
    if (activeCount > 0 && totalFailed === activeCount) {
      status.value = 'error'
      error.value = buildOverallError(failures)
      pageFailures.value = failures
      skippedInvalidCount.value = skipped
      dedupReplacedCount.value = replaced
      rawItems.value = []
      return
    }

    rawItems.value = merged
    pageFailures.value = failures
    skippedInvalidCount.value = skipped
    dedupReplacedCount.value = replaced
    status.value = 'ready'
    if (acceptedSuccessCount > 0) reconcileFiltersAfterReady()
    page.value = clampPage(page.value, totalCount.value, pageSize.value)
  }

  function buildOverallError(failures: readonly ResourceLibraryPageFailure[]): string {
    const ids = failures.map((f) => f.pageId).join(', ')
    return '全部页面加载失败（' + ids + '）'
  }

  /** 只在成功结算后按新快照校正选择；读取中的空快照和全失败均保留条件。 */
  function reconcileFiltersAfterReady(): void {
    const availableTypes = new Set(typeFacets.value.map((facet) => facet.resourceType))
    if (selectedType.value !== null && !availableTypes.has(selectedType.value)) {
      selectedType.value = null
    }
    const availableTags = new Set(tagFacets.value.map((facet) => facet.tagCanonical))
    const retainedTags = selectedTags.value.filter((tag) => availableTags.has(tag))
    if (!sameStringList(selectedTags.value, retainedTags)) selectedTags.value = retainedTags
  }

  function retainTagsInCurrentRange(): void {
    const availableTags = new Set(tagFacets.value.map((facet) => facet.tagCanonical))
    const retainedTags = selectedTags.value.filter((tag) => availableTags.has(tag))
    if (!sameStringList(selectedTags.value, retainedTags)) selectedTags.value = retainedTags
  }

  function setTypeFilter(value: unknown): void {
    if (disposed) return
    if (value === null) {
      if (selectedType.value === null) return
      selectedType.value = null
      if (status.value === 'ready') retainTagsInCurrentRange()
      page.value = 1
      return
    }
    if (typeof value !== 'string') return
    const canonicalType = normalizeResourceType(value)
    if (canonicalType.length === 0 || canonicalType !== value) return
    if (selectedType.value === canonicalType) return
    if (!typeFacets.value.some((facet) => facet.resourceType === canonicalType)) return
    selectedType.value = canonicalType
    if (status.value === 'ready') retainTagsInCurrentRange()
    page.value = 1
  }

  function setTagFilters(values: readonly unknown[]): void {
    if (disposed || !Array.isArray(values)) return
    let nextTags = canonicalizeSelectedTags(values)
    if (status.value === 'ready') {
      const availableTags = new Set(tagFacets.value.map((facet) => facet.tagCanonical))
      nextTags = nextTags.filter((tag) => availableTags.has(tag))
    }
    if (sameStringList(selectedTags.value, nextTags)) return
    selectedTags.value = nextTags
    page.value = 1
  }

  function setSearchQuery(value: string): void {
    if (disposed || searchQuery.value === value) return
    searchQuery.value = value
    page.value = 1
  }

  function clearFilters(): void {
    if (disposed) return
    selectedType.value = null
    selectedTags.value = []
    searchQuery.value = ''
    page.value = 1
  }

  function setPage(next: number): void {
    const clamp = clampPage(next, totalCount.value, pageSize.value)
    page.value = clamp
  }

  function setPageSize(size: number): void {
    const safe = size > 0 ? Math.floor(size) : 24
    pageSize.value = safe
    page.value = 1
  }

  function setSort(next: ResourceLibrarySort): void {
    if (!next || (next.key !== 'name' && next.key !== 'resourceType' && next.key !== 'resourceId')) return
    if (next.order !== 'asc' && next.order !== 'desc') return
    sort.value = { key: next.key, order: next.order }
    page.value = 1
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
    pendingPatches.clear()
    status.value = 'idle'
    rawItems.value = []
    pageFailures.value = []
    skippedInvalidCount.value = 0
    dedupReplacedCount.value = 0
    error.value = null
  }

  return {
    status,
    selectedType,
    selectedTags,
    searchQuery,
    allItems,
    loadedCount,
    typeFacets,
    tagFacets,
    items,
    pageFailures,
    skippedInvalidCount,
    dedupReplacedCount,
    totalCount,
    page,
    pageSize,
    paginatedItems,
    sort,
    error,
    load,
    setTypeFilter,
    setTagFilters,
    clearFilters,
    setSearchQuery,
    setPage,
    setPageSize,
    setSort,
    setTrustedPages,
    applyCommittedPatch,
    dispose,
  }
}

export interface ResourceLibraryAggregateController {
  readonly status: Ref<ResourceLibraryAggregateStatus>
  readonly selectedType: Ref<string | null>
  readonly selectedTags: Ref<string[]>
  readonly searchQuery: Ref<string>
  readonly allItems: Ref<ResourceLibraryAggregateItem[]>
  readonly loadedCount: Ref<number>
  readonly typeFacets: Ref<ResourceLibraryTypeFacet[]>
  readonly tagFacets: Ref<ResourceLibraryTagFacet[]>
  readonly items: Ref<ResourceLibraryAggregateItem[]>
  readonly pageFailures: Ref<readonly ResourceLibraryPageFailure[]>
  readonly skippedInvalidCount: Ref<number>
  readonly dedupReplacedCount: Ref<number>
  readonly totalCount: Ref<number>
  readonly page: Ref<number>
  readonly pageSize: Ref<number>
  readonly paginatedItems: Ref<ResourceLibraryAggregateItem[]>
  readonly sort: Ref<ResourceLibrarySort>
  readonly error: Ref<string | null>
  load(): Promise<void>
  applyCommittedPatch(update: CommittedResourcePatch): void
  setTypeFilter(value: unknown): void
  setTagFilters(values: readonly unknown[]): void
  setSearchQuery(value: string): void
  clearFilters(): void
  setPage(next: number): void
  setPageSize(size: number): void
  setSort(next: ResourceLibrarySort): void
  setTrustedPages(pages: readonly ResourceLibraryTrustedPage[]): void
  dispose(): void
}

/** 收集单页条目：逐行运行时守卫 + 真实水合，非法行跳过并计数。 */
function gatherPageItems(
  pageDef: ResourceLibraryTrustedPage,
  rows: readonly unknown[],
): { items: ResourceLibraryAggregateItem[]; skipped: number } {
  const classMap = buildHydrationClassMap()
  const items: ResourceLibraryAggregateItem[] = []
  let skipped = 0
  for (const row of rows) {
    const hydrated = hydrateRow(row, classMap)
    if (hydrated === null) {
      skipped += 1
      continue
    }
    items.push({
      resourceType: hydrated.canonicalType,
      resourceId: hydrated.resourceId,
      pageId: pageDef.pageId,
      resource: hydrated.resource,
    })
  }
  return { items, skipped }
}

/** 统一排序：主键按 sort 方向，随后按 resourceType/resourceId 升序做确定性 tiebreak。 */
function sortItems(items: ResourceLibraryAggregateItem[], sort: ResourceLibrarySort): ResourceLibraryAggregateItem[] {
  const fieldKeys: readonly ResourceLibrarySortKey[] = ['resourceType', 'resourceId']
  return [...items].sort((a, b) => {
    const cmp = compareField(a, b, sort.key)
    if (cmp !== 0) return sort.order === 'desc' ? -cmp : cmp
    for (const key of fieldKeys) {
      const tie = compareField(a, b, key)
      if (tie !== 0) return tie
    }
    return 0
  })
}

function compareField(a: ResourceLibraryAggregateItem, b: ResourceLibraryAggregateItem, key: ResourceLibrarySortKey): number {
  if (key === 'name') return aggregateItemName(a).toLocaleLowerCase().localeCompare(aggregateItemName(b).toLocaleLowerCase())
  if (key === 'resourceType') return a.resourceType.localeCompare(b.resourceType)
  return a.resourceId.localeCompare(b.resourceId)
}

/** 分页切片。返回当前页的条目（若条目为空返回 []）。 */
function paginateItems(items: ResourceLibraryAggregateItem[], page: number, pageSize: number): ResourceLibraryAggregateItem[] {
  if (items.length === 0 || pageSize <= 0) return []
  const start = (Math.max(1, page) - 1) * pageSize
  if (start >= items.length) return []
  return items.slice(start, start + pageSize)
}

function clampPage(next: number, totalCount: number, pageSize: number): number {
  if (totalCount <= 0 || pageSize <= 0) return 1
  const maxPage = Math.ceil(totalCount / pageSize)
  const clamped = Math.floor(next)
  if (Number.isNaN(clamped)) return 1
  return Math.min(Math.max(clamped, 1), maxPage)
}
