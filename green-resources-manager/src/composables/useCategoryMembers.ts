/**
 * Phase 14: 自定义分类资源列表 composable（keyset 200/批 + load-more，Codex 裁决 D3）
 *
 * - categoryMembersHydrate 逐页累积；孤儿由服务端过滤并计数；
 *   前端水合拒绝行（未知/身份不符）计入 skippedInvalidRows，绝不降级成 Other
 * - categories-changed 订阅：members（无 categoryId 或命中当前会话分类）→ 300ms 防抖整体重载；
 *   delete 命中当前会话分类 → deleted 标记（视图退回）
 * - 卸载清理 + alive flag 丢弃晚到结果
 *
 * Round 23C 批 6 返工（ACCEPT-119 P1）｜同路由参数切换的可切换会话：
 * - 同一 category-detail 路由只改变 categoryId 参数时 Vue Router 复用页面实例，
 *   视图经 switchCategory(nextId) 显式开启新会话：
 *   代次 generation 递增使旧会话所有晚到结果失效；累积/分页/错误/deleted 状态同步清空；
 *   待执行的防抖重载定时器取消（旧分类的重载不会在新会话触发）。
 * - 每个请求在发起时捕获 (generation, 当前分类ID)；await 返回后任一变化即零写入。
 * - 广播身份始终与当前会话分类比较：旧分类的 members/delete 广播不影响新会话。
 * - subscribe() 幂等：同实例重复调用不叠加订阅。
 */

import { ref, computed } from 'vue'
import { applyMediaCoverUpdate } from '../utils/applyMediaCoverUpdate'
import { createResourceClassByTypeMap } from '../utils/resourceTypeRegistry'
import {
  CATEGORY_IDENTITY_TO_RAW_TYPE,
  RAW_TYPE_TO_CATEGORY_IDENTITY,
} from '../utils/categoryMemberRef'
import type { CategoryHydratedMemberItem, CategoriesChangedPayload } from '../types/category'

const PAGE_LIMIT = 200
const RELOAD_DEBOUNCE_MS = 300

export interface HydratedCategoryMember {
  /** 水合后的真实资源类实例（MediaCard 直接消费） */
  resource: any
  /** 规范身份（主进程命名，如 games / audioFolder / videoFolder） */
  identity: string
  resourceId: string
  addedAt: string
}

function api(): any {
  return (window as any).electronAPI
}

export function useCategoryMembers(categoryId: string) {
  const rawItems = ref<HydratedCategoryMember[]>([])
  const total = ref(0)
  const nextCursor = ref<string | null>(null)
  const skippedOrphans = ref(0)
  const skippedInvalidRows = ref(0)
  const loading = ref(false)
  const loadingMore = ref(false)
  const loadError = ref('')
  const reloadFailed = ref(false)
  /** 分类被删除（广播 delete 命中），视图应退回分类中心 */
  const deleted = ref(false)
  /**
   * ACCEPT-126 阻断二｜结构变化刷新信号：create/update/reorder/reset 或非当前分类的 delete
   * 触发当前详情元数据（categoryGet）防抖刷新。仅作为「元数据过期」标志由视图 watch 消费，
   * 绝不用于成员列表刷新（members 仍由 scheduleReload 处理），不新增第二套全局订阅。
   */
  const metaRefreshToken = ref(0)

  let alive = true
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let metaRefreshTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null
  let disposeCoverBroadcast: (() => void) | undefined
  const classMap = createResourceClassByTypeMap()

  // ---- 可切换会话（ACCEPT-119 P1）----
  /** 当前会话分类ID：switchCategory 前等于构造入参；广播身份与请求报文都以它为准。 */
  let sessionCategoryId = categoryId
  /** 会话代次：每次切换递增；请求发起时捕获，返回时任一变化即丢弃（零写入）。 */
  let generation = 0

  /** 清空全部累积/分页/错误/删除状态（新会话从第一页重新开始）。 */
  function resetSessionState(): void {
    rawItems.value = []
    total.value = 0
    nextCursor.value = null
    skippedOrphans.value = 0
    skippedInvalidRows.value = 0
    loading.value = false
    loadingMore.value = false
    loadError.value = ''
    reloadFailed.value = false
    deleted.value = false
  }

  /**
   * 切换当前分类会话（同路由参数复用实例时由视图调用）：
   * 代次递增使旧会话所有晚到结果失效；清空待执行防抖重载；同步重置全部状态。
   * 相同 ID 幂等（不重复重置、不递增代次）。
   */
  function switchCategory(nextCategoryId: string): void {
    if (nextCategoryId === sessionCategoryId) return
    sessionCategoryId = nextCategoryId
    generation += 1
    if (reloadTimer) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
    if (metaRefreshTimer) {
      clearTimeout(metaRefreshTimer)
      metaRefreshTimer = null
    }
    resetSessionState()
  }

  const loadedCount = computed(() => rawItems.value.length)
  const hasMore = computed(() => nextCursor.value !== null)

  /**
   * 单行水合：
   * 1) jsonData.resourceType 为非空 string 时优先；
   * 2) 缺失时按服务端已验证的规范身份经 CATEGORY_IDENTITY_TO_RAW_TYPE 白名单回退；
   * 3) 一致性防线：所选原始类型经 RAW_TYPE_TO_CATEGORY_IDENTITY 归一后必须
   *    等于服务端返回的身份——不符/未知一律拒绝，禁止降级成 Other。
   */
  function hydrateMemberRow(row: CategoryHydratedMemberItem): HydratedCategoryMember | null {
    const rawTypeInJson = (row.jsonData as any)?.resourceType
    let rawType: string | undefined
    if (typeof rawTypeInJson === 'string' && rawTypeInJson !== '') {
      rawType = rawTypeInJson
    } else if (rawTypeInJson === undefined || rawTypeInJson === null) {
      rawType = CATEGORY_IDENTITY_TO_RAW_TYPE[row.resourceType]
    }
    if (!rawType || RAW_TYPE_TO_CATEGORY_IDENTITY[rawType] !== row.resourceType) {
      console.warn('[useCategoryMembers] 类型身份不一致，跳过:', row.resourceId)
      return null
    }
    const descriptor = classMap[rawType]
    if (!descriptor || typeof (descriptor.resourceClass as any)?.fromJSON !== 'function') {
      console.warn('[useCategoryMembers] 未知资源类型，跳过:', row.resourceId)
      return null
    }
    try {
      const resource = (descriptor.resourceClass as any).fromJSON(row.jsonData)
      return {
        resource,
        identity: row.resourceType,
        resourceId: row.resourceId,
        addedAt: row.addedAt,
      }
    } catch (_) {
      console.warn('[useCategoryMembers] 水合失败，跳过:', row.resourceId)
      return null
    }
  }

  async function fetchPage(cursor: string | null): Promise<{ ok: boolean; code?: string; items?: HydratedCategoryMember[]; total?: number; nextCursor?: string | null; skippedOrphans?: number; invalidRows?: number }> {
    const a = api()
    if (!a || typeof a.categoryMembersHydrate !== 'function') {
      return { ok: false, code: 'API_NOT_AVAILABLE' }
    }
    // 请求报文在发起时刻绑定当前会话分类ID；晚到结果由调用方以代次校验丢弃。
    const requestedCategoryId = sessionCategoryId
    const input: { categoryId: string; limit: number; cursor?: string } = { categoryId: requestedCategoryId, limit: PAGE_LIMIT }
    if (cursor) input.cursor = cursor
    const result = await a.categoryMembersHydrate(input)
    if (!result || result.ok !== true || !result.data) {
      return { ok: false, code: (result && result.code) || 'DATABASE_ERROR' }
    }
    const hydrated: HydratedCategoryMember[] = []
    let invalidRows = 0
    for (const row of result.data.items) {
      const h = hydrateMemberRow(row)
      if (h) hydrated.push(h)
      else invalidRows++
    }
    return {
      ok: true,
      items: hydrated,
      total: result.data.total,
      nextCursor: result.data.nextCursor,
      skippedOrphans: result.data.skippedOrphans,
      invalidRows,
    }
  }

  /** 首页加载（重置累积状态）；代次门禁保证旧会话晚到结果零写入。 */
  async function load(): Promise<void> {
    const gen = generation
    loading.value = true
    loadError.value = ''
    try {
      const page = await fetchPage(null)
      if (!alive || gen !== generation) return // 已切换会话/已卸载：晚到结果零写入
      if (!page.ok) {
        loadError.value = page.code || 'DATABASE_ERROR'
        return
      }
      rawItems.value = page.items!
      total.value = page.total!
      nextCursor.value = page.nextCursor ?? null
      skippedOrphans.value = page.skippedOrphans || 0
      skippedInvalidRows.value = page.invalidRows || 0
      reloadFailed.value = false
    } catch (_) {
      if (alive && gen === generation) loadError.value = 'DATABASE_ERROR'
    } finally {
      if (alive && gen === generation) loading.value = false
    }
  }

  /** 加载更多（追加；去重键 identity::resourceId 防并发边界重复）；同样受会话代次门禁。 */
  async function loadMore(): Promise<void> {
    if (!nextCursor.value || loadingMore.value) return
    const gen = generation
    loadingMore.value = true
    try {
      const page = await fetchPage(nextCursor.value)
      if (!alive || gen !== generation) return // 已切换会话/已卸载：晚到结果零写入
      if (!page.ok) {
        reloadFailed.value = true
        return
      }
      const seen = new Set(rawItems.value.map((i) => `${i.identity}::${i.resourceId}`))
      const fresh = page.items!.filter((i) => !seen.has(`${i.identity}::${i.resourceId}`))
      rawItems.value = [...rawItems.value, ...fresh]
      total.value = page.total!
      nextCursor.value = page.nextCursor ?? null
      skippedOrphans.value += page.skippedOrphans || 0
      skippedInvalidRows.value += page.invalidRows || 0
    } catch (_) {
      if (alive && gen === generation) reloadFailed.value = true
    } finally {
      if (alive && gen === generation) loadingMore.value = false
    }
  }

  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      reloadTimer = null
      if (alive) load()
    }, RELOAD_DEBOUNCE_MS)
  }

  /**
   * ACCEPT-126 阻断二｜结构变化 → 防抖递增 metaRefreshToken，通知视图刷新元数据（不加载成员）。
   * 与成员列表刷新（scheduleReload）分离，二者互不触发，避免父分类删除提升时重复 categoryGet。
   */
  function scheduleMetaRefresh(): void {
    if (metaRefreshTimer) clearTimeout(metaRefreshTimer)
    metaRefreshTimer = setTimeout(() => {
      metaRefreshTimer = null
      if (alive) metaRefreshToken.value += 1
    }, RELOAD_DEBOUNCE_MS)
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (!alive || !payload) return
    // 广播身份始终与当前会话分类比较；旧分类的广播不影响已切换的新分类。
    if (payload.changeType === 'delete' && payload.categoryId === sessionCategoryId) {
      // 当前分类自身被删除：沿用既有 deleted=true 安全退出路径，不刷新成不存在的详情。
      deleted.value = true
      return
    }
    if (payload.changeType === 'members') {
      // apply 广播无 categoryId（跨多分类）→ 防抖重载；单分类广播需命中当前会话分类
      if (!payload.categoryId || payload.categoryId === sessionCategoryId) scheduleReload()
      // members 广播只负责成员列表刷新，绝不触发元数据 categoryGet（阻断二要求）。
      return
    }
    // ACCEPT-126 阻断二｜当前分类之外的结构变化（create/update/reorder/reset，
    // 或非当前分类的 delete——含父分类删除导致当前子分类提升）→ 防抖权威元数据刷新。
    scheduleMetaRefresh()
  }

  function subscribe(): void {
    disposeCoverBroadcast ??= window.electronAPI?.onMediaCoverUpdated?.(update => {
      if (!alive) return
      for (const item of rawItems.value) applyMediaCoverUpdate(item.resource, update)
    })
    // 幂等：同一实例重复 subscribe 不叠加全局订阅（同路由多次参数切换只订阅一次）。
    if (disposeBroadcast) return
    const a = api()
    if (a && typeof a.onCategoriesChanged === 'function') {
      disposeBroadcast = a.onCategoriesChanged(handleBroadcast)
    }
  }

  function dispose(): void {
    alive = false
    disposeCoverBroadcast?.()
    disposeCoverBroadcast = undefined
    generation += 1 // 使卸载后所有晚到结果零写入
    if (reloadTimer) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
    if (metaRefreshTimer) {
      clearTimeout(metaRefreshTimer)
      metaRefreshTimer = null
    }
    if (disposeBroadcast) {
      try { disposeBroadcast() } catch (_) { /* 忽略 */ }
      disposeBroadcast = null
    }
  }

  return {
    rawItems, total, nextCursor, skippedOrphans, skippedInvalidRows,
    loading, loadingMore, loadError, reloadFailed, deleted,
    metaRefreshToken,
    loadedCount, hasMore,
    load, loadMore, subscribe, dispose,
    // 同路由参数切换会话（ACCEPT-119 P1）
    switchCategory,
    // 测试可见
    hydrateMemberRow, handleBroadcast, scheduleReload,
  }
}
