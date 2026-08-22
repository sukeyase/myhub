/**
 * Phase 14: 分类中心数据 composable
 *
 * - categoryList + categoryResourceCounts 并行加载（一次调用拿全部计数，零 N+1）
 * - onCategoriesChanged 订阅 → 300ms 防抖整体重载（沿用 useFavorites 模式）；
 *   重载失败保持现有列表 + 非阻断提示
 * - 写操作封装：VERSION_CONFLICT 统一协议（v3 §3.4）——toast 由调用方负责，
 *   本层负责冲突后自动整表重载
 * - 卸载清理：debounce timer + 广播 disposer + alive flag 丢弃晚到结果
 */

import { ref, computed } from 'vue'
import type { CategoryRecord, CategoriesChangedPayload, CategoryEnvelope } from '../types/category'

const RELOAD_DEBOUNCE_MS = 300

function api(): any {
  return (window as any).electronAPI
}

export function useCategories() {
  const categories = ref<CategoryRecord[]>([])
  const counts = ref<Record<string, number>>({})
  const loading = ref(false)
  const loadError = ref('')
  const reloadFailed = ref(false)

  let alive = true
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null

  const systemCategories = computed(() =>
    categories.value.filter((c) => c.kind === 'system')
  )
  const customCategories = computed(() =>
    categories.value.filter((c) => c.kind === 'custom')
  )

  async function fetchAll(): Promise<boolean> {
    const a = api()
    if (!a || typeof a.categoryList !== 'function') {
      loadError.value = 'API_NOT_AVAILABLE'
      return false
    }
    const [listResult, countsResult] = await Promise.all([
      a.categoryList(),
      typeof a.categoryResourceCounts === 'function'
        ? a.categoryResourceCounts()
        : Promise.resolve({ ok: false }),
    ])
    if (!alive) return false
    if (!listResult || listResult.ok !== true || !listResult.data) {
      return false
    }
    categories.value = listResult.data.categories
    if (countsResult && countsResult.ok === true && countsResult.data) {
      counts.value = countsResult.data.counts
    }
    return true
  }

  async function load(): Promise<void> {
    loading.value = true
    loadError.value = ''
    try {
      const okFlag = await fetchAll()
      if (!alive) return
      if (!okFlag && loadError.value === '') loadError.value = 'DATABASE_ERROR'
      if (okFlag) reloadFailed.value = false
    } catch (_) {
      if (alive) loadError.value = 'DATABASE_ERROR'
    } finally {
      if (alive) loading.value = false
    }
  }

  /** 广播触发的防抖重载：失败保持现有列表 + 非阻断提示 */
  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(async () => {
      reloadTimer = null
      if (!alive) return
      try {
        const okFlag = await fetchAll()
        if (!alive) return
        reloadFailed.value = !okFlag
      } catch (_) {
        if (alive) reloadFailed.value = true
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

  /**
   * 上移/下移：交换相邻两项后提交全集 orderedIds + expectedVersions。
   * @param categoryId 目标分类
   * @param direction -1 上移 / +1 下移
   */
  function moveCategory(categoryId: string, direction: -1 | 1): Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>> {
    const ordered = [...categories.value].sort((a, b) => a.sortOrder - b.sortOrder)
    const index = ordered.findIndex((c) => c.id === categoryId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= ordered.length) {
      return Promise.resolve({ ok: false, code: 'INVALID_INPUT' } as any)
    }
    const swapped = [...ordered]
    ;[swapped[index], swapped[target]] = [swapped[target], swapped[index]]
    const expectedVersions: Record<string, number> = {}
    for (const c of swapped) expectedVersions[c.id] = c.version
    return runWrite(() => api().categoryReorder({
      orderedIds: swapped.map((c) => c.id),
      expectedVersions,
    }))
  }

  return {
    categories, counts, loading, loadError, reloadFailed,
    systemCategories, customCategories,
    load, subscribe, dispose, scheduleReload, handleBroadcast,
    createCategory, updateCategory, deleteCategory, resetSystemCategory, moveCategory,
  }
}
