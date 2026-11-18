/**
 * Phase 14: 分类中心数据 composable
 *
 * - categoryList + categoryResourceCounts 并行加载（一次调用拿全部计数，零 N+1）
 * - onCategoriesChanged 订阅 → 300ms 防抖整体重载（沿用 useFavorites 模式）；
 *   重载失败保持现有列表 + 非阻断提示
 * - 写操作封装：VERSION_CONFLICT 统一协议（v3 §3.4）——toast 由调用方负责，
 *   本层负责冲突后自动整表重载
 * - 卸载清理：debounce timer + 广播 disposer + alive flag 丢弃晚到结果
 *
 * Round 23C 批 2（分类中心工作区外壳与数据加载状态收口）新增:
 * - 计数纪律：counts 只保存归一化后的权威值（有限非负数字）；缺失/非法值不写回、
 *   不猜成 0，经 countOf 暴露为 null（未知占位）；countsUnknown 在任意已加载分类
 *   的计数未知时为 true，供页面显示 countsUnknown 提示条。
 * - 互斥主状态机 status：loading / listError / emptyAll / loaded。
 *   listError 仅在「首次加载失败且无历史成功数据」时进入；已有成功列表后任何重载
 *   失败都保留旧列表并以 reloadFailed（非阻断提示）表达，绝不切换成虚假 emptyAll
 *   或清空旧计数/旧列表。
 * - hasLoaded：跟踪是否已有一次成功列表，供状态机判定首次失败 vs 刷新失败。
 */

import { ref, computed } from 'vue'
import type { CategoryRecord, CategoriesChangedPayload, CategoryEnvelope } from '../types/category'
import { computeSiblingMoveOrderedIds, computeExpectedVersions } from '../components/category/center/reorderPlan'

const RELOAD_DEBOUNCE_MS = 300

/** 分类中心互斥主状态机状态。 */
export type CategoryCenterStatus = 'loading' | 'listError' | 'emptyAll' | 'loaded'

interface CategoryFetchResult {
  ok: boolean
  requestId: number
  error?: 'API_NOT_AVAILABLE'
}

function api(): any {
  return (window as any).electronAPI
}

/**
 * 归一化权威计数：仅接受有限非负数字，其余返回 null（未知占位）。
 * 绝不把缺失/非法/负数/NaN/Infinity 猜成 0。
 */
export function normalizeCategoryCount(value: unknown): number | null {
  if (typeof value !== 'number') return null
  if (!Number.isFinite(value)) return null
  if (value < 0) return null
  return value
}

export function useCategories() {
  const categories = ref<CategoryRecord[]>([])
  const counts = ref<Record<string, number>>({})
  const loading = ref(false)
  const loadError = ref('')
  const reloadFailed = ref(false)
  /** 是否已获得过一次成功列表（用于区分首次失败=listError vs 刷新失败=保留旧列表）。 */
  const hasLoaded = ref(false)

  let alive = true
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null
  let nextRequestId = 0
  let acceptedRequestId = 0
  let nextLoadId = 0
  const pendingLoadIds = new Set<number>()
  let nextFeedbackId = 0
  let currentFeedbackId = 0

  const systemCategories = computed(() =>
    categories.value.filter((c) => c.kind === 'system')
  )
  const customCategories = computed(() =>
    categories.value.filter((c) => c.kind === 'custom')
  )

  /**
   * 取分类权威计数；null = 未知（counts 接口失败、缺该分类 key、值非法）。
   * 0 是真实值，不视为未知。
   */
  function countOf(categoryId: string): number | null {
    return normalizeCategoryCount(counts.value[categoryId])
  }

  /** 任意已加载分类的计数未知 → true（页面据此显示 countsUnknown 提示条）。 */
  const countsUnknown = computed(() =>
    categories.value.some((c) => countOf(c.id) === null)
  )

  /**
   * 互斥主状态机：loading / listError / emptyAll / loaded。
   * - loading：请求进行中（含首次与刷新）。
   * - listError：首次加载失败且无历史成功数据（有真实重试）。
   * - emptyAll：成功且系统分类与自定义分类均为空。
   * - loaded：成功且列表非空（刷新失败仍保持 loaded，仅 reloadFailed 提示）。
   */
  const status = computed<CategoryCenterStatus>(() => {
    if (loading.value) return 'loading'
    if (!hasLoaded.value) return loadError.value ? 'listError' : 'loading'
    if (categories.value.length === 0) return 'emptyAll'
    return 'loaded'
  })

  async function fetchAll(): Promise<CategoryFetchResult> {
    const requestId = ++nextRequestId
    try {
      const a = api()
      if (!a || typeof a.categoryList !== 'function') {
        return { ok: false, requestId, error: 'API_NOT_AVAILABLE' }
      }
      const [listResult, countsResult] = await Promise.all([
        a.categoryList(),
        typeof a.categoryResourceCounts === 'function'
          ? a.categoryResourceCounts()
          : Promise.resolve({ ok: false }),
      ])
      if (!alive || !listResult || listResult.ok !== true || !listResult.data) {
        return { ok: false, requestId }
      }

      // 允许较早请求先于较新的 pending 请求提供渐进快照；较新的成功快照一旦接纳，
      // 后到的旧结果只能返回当前投影，不能回写分类版本、计数或 hasLoaded。
      if (requestId > acceptedRequestId) {
        acceptedRequestId = requestId
        categories.value = listResult.data.categories
        hasLoaded.value = true
        if (countsResult && countsResult.ok === true && countsResult.data) {
          // 只写入归一化后的权威值；非法/缺失值不写回（保持 null=未知，不猜 0）。
          const next: Record<string, number> = {}
          for (const [key, value] of Object.entries(countsResult.data.counts)) {
            const normalized = normalizeCategoryCount(value)
            if (normalized !== null) next[key] = normalized
          }
          counts.value = next
        }
        // counts 接口失败/不可用：保留上一条权威 counts（刷新失败不把旧计数覆盖为未知或 0）。
      }
      return { ok: true, requestId }
    } catch (_) {
      return { ok: false, requestId }
    }
  }

  /**
   * 批 8｜拉取权威分类全集并写入 categories；失败返回 null（不切换 loading/status，
   * 供移动/排序会话在写提交后或 VERSION_CONFLICT 后同步权威快照使用）。
   */
  async function fetchAuthoritative(): Promise<CategoryRecord[] | null> {
    const result = await fetchAll()
    if (!alive || !result.ok) return null
    // 若本请求已被较新成功快照淘汰，返回当前已接纳数组供移动会话继续复制，
    // 不把旧请求自己的响应重新带回调用方。
    return categories.value
  }

  async function load(): Promise<void> {
    const loadId = ++nextLoadId
    pendingLoadIds.add(loadId)
    const feedbackId = ++nextFeedbackId
    currentFeedbackId = feedbackId
    loading.value = true
    loadError.value = ''
    try {
      const result = await fetchAll()
      if (!alive || feedbackId !== currentFeedbackId || result.requestId < acceptedRequestId) return
      if (!result.ok) {
        if (!hasLoaded.value) {
          loadError.value = result.error ?? (loadError.value || 'DATABASE_ERROR')
        } else {
          reloadFailed.value = true
        }
      } else {
        reloadFailed.value = false
      }
    } catch (_) {
      if (!alive || feedbackId !== currentFeedbackId) return
      if (!hasLoaded.value) loadError.value = 'DATABASE_ERROR'
      else reloadFailed.value = true
    } finally {
      if (alive) {
        pendingLoadIds.delete(loadId)
        loading.value = pendingLoadIds.size > 0
      }
    }
  }

  /** 广播触发的防抖重载：失败保持现有列表 + 非阻断提示 */
  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(async () => {
      reloadTimer = null
      if (!alive) return
      const feedbackId = ++nextFeedbackId
      currentFeedbackId = feedbackId
      try {
        const result = await fetchAll()
        if (!alive || feedbackId !== currentFeedbackId || result.requestId < acceptedRequestId) return
        reloadFailed.value = !result.ok
      } catch (_) {
        if (alive && feedbackId === currentFeedbackId) reloadFailed.value = true
      }
    }, RELOAD_DEBOUNCE_MS)
  }

  function handleBroadcast(_payload: CategoriesChangedPayload): void {
    if (!alive) return
    scheduleReload()
  }

  function subscribe(): void {
    const a = api()
    if (a && typeof a.onCategoriesChanged === 'function') {
      disposeBroadcast = a.onCategoriesChanged(handleBroadcast)
    }
  }

  function dispose(): void {
    alive = false
    pendingLoadIds.clear()
    if (reloadTimer) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
    if (disposeBroadcast) {
      try { disposeBroadcast() } catch (_) { /* 忽略 */ }
      disposeBroadcast = null
    }
  }

  // ---- 写操作封装（VERSION_CONFLICT → 自动整表重载，v3 §3.4） ----

  async function runWrite<T>(fn: () => Promise<CategoryEnvelope<T>>): Promise<CategoryEnvelope<T>> {
    let result: CategoryEnvelope<T>
    try {
      result = await fn()
    } catch (_) {
      result = { ok: false, code: 'DATABASE_ERROR' } as CategoryEnvelope<T>
    }
    if (result && result.ok) {
      // 成功也立即重载（广播亦会到达，防抖合并）
      scheduleReload()
    } else if (result && result.code === 'VERSION_CONFLICT') {
      await load()
    }
    return result
  }

  function updateCategory(input: { categoryId: string; expectedVersion: number; updates: Record<string, unknown> }): Promise<CategoryEnvelope<{ category: CategoryRecord }>> {
    return runWrite(() => api().categoryUpdate(input))
  }

  function createCategory(input: unknown): Promise<CategoryEnvelope<{ category: CategoryRecord }>> {
    return runWrite(() => api().categoryCreate(input))
  }

  function deleteCategory(input: { categoryId: string; expectedVersion: number }): Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>> {
    return runWrite(() => api().categoryDelete(input))
  }

  function resetSystemCategory(input: { categoryId: string; expectedVersion: number }): Promise<CategoryEnvelope<{ category: CategoryRecord }>> {
    return runWrite(() => api().categoryResetSystem(input))
  }

  // ------------------------------------------------------------------
  // 批 6｜上移/下移：同级兄弟排序语义（v4 §7 行 6/行 7）
  // - 只在当前节点的同级兄弟集合中移动一位；绝不通过排序修改 parentId；
  // - 每次从完整树生成唯一 DFS 先序 orderedIds 全集，继续使用既有
  //   categoryReorder 全集快照 + expectedVersions 契约；
  // - 根级节点只与根级节点排序（根集合含 system 与 custom 根）；
  //   子分类只与相同 parentId 的兄弟排序；
  // - 兄弟顺序口径：sortOrder 升序、相同以 id 升序稳定决胜；
  // - 首项不允许继续上移、末项不允许继续下移（INVALID_INPUT，零 IPC）；
  // - 失败语义不变：VERSION_CONFLICT 由 runWrite 自动权威整表重载，
  //   其余失败保持既有回滚与提示链路（本层不乐观改写本地列表）。
  // ------------------------------------------------------------------

  /** 批 6｜同级上移/下移（会话外部调用）：与批 8 会话（菜单/键盘共用）同一排序算法。 */
  function moveCategory(categoryId: string, direction: -1 | 1): Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>> {
    const orderedIds = computeSiblingMoveOrderedIds(categories.value, categoryId, direction)
    if (!orderedIds) {
      // 首项上移 / 末项下移 / 目标缺失：边界拒绝，零写 IPC。
      return Promise.resolve({ ok: false, code: 'INVALID_INPUT' })
    }
    return reorderFull(orderedIds, computeExpectedVersions(categories.value))
  }

  /**
   * 批 8｜全集重排序（显式 orderedIds 提交；载荷结构与 categoryReorder 契约一致）。
   * 成功/冲突交给 runWrite 的既有协议；会话层另行以返回的权威 categories 覆盖本地。
   */
  function reorderFull(
    orderedIds: string[],
    expectedVersions: Record<string, number>,
  ): Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>> {
    return runWrite(() => api().categoryReorder({ orderedIds, expectedVersions }))
  }

  return {
    categories, counts, loading, loadError, reloadFailed,
    systemCategories, customCategories,
    countOf, countsUnknown, status, hasLoaded,
    load, subscribe, dispose, scheduleReload, handleBroadcast,
    createCategory, updateCategory, deleteCategory, resetSystemCategory, moveCategory, reorderFull,
    fetchAuthoritative,
  }
}
