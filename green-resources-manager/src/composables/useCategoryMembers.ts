/**
 * Phase 14: 自定义分类资源列表 composable（keyset 200/批 + load-more，Codex 裁决 D3）
 *
 * - categoryMembersHydrate 逐页累积；孤儿由服务端过滤并计数；
 *   前端水合拒绝行（未知/身份不符）计入 skippedInvalidRows，绝不降级成 Other
 * - categories-changed 订阅：members（无 categoryId 或命中自身）→ 300ms 防抖整体重载；
 *   delete 命中自身 → deleted 标记（视图退回分类中心）
 * - 卸载清理 + alive flag 丢弃晚到结果
 */

import { ref, computed } from 'vue'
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

  let alive = true
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null
  const classMap = createResourceClassByTypeMap()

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
    const input: any = { categoryId, limit: PAGE_LIMIT }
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

  /** 首页加载（重置累积状态） */
  async function load(): Promise<void> {
    loading.value = true
    loadError.value = ''
    try {
      const page = await fetchPage(null)
      if (!alive) return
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
      if (alive) loadError.value = 'DATABASE_ERROR'
    } finally {
      if (alive) loading.value = false
    }
  }

  /** 加载更多（追加；去重键 identity::resourceId 防并发边界重复） */
  async function loadMore(): Promise<void> {
    if (!nextCursor.value || loadingMore.value) return
    loadingMore.value = true
    try {
      const page = await fetchPage(nextCursor.value)
      if (!alive) return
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
      if (alive) reloadFailed.value = true
    } finally {
      if (alive) loadingMore.value = false
    }
  }

  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      reloadTimer = null
      if (alive) load()
    }, RELOAD_DEBOUNCE_MS)
  }

  function handleBroadcast(payload: CategoriesChangedPayload): void {
    if (!alive || !payload) return
    if (payload.changeType === 'delete' && payload.categoryId === categoryId) {
      deleted.value = true
      return
    }
    if (payload.changeType === 'members') {
      // apply 广播无 categoryId（跨多分类）→ 防抖重载；单分类广播需命中自身
      if (!payload.categoryId || payload.categoryId === categoryId) scheduleReload()
    }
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

  return {
    rawItems, total, nextCursor, skippedOrphans, skippedInvalidRows,
    loading, loadingMore, loadError, reloadFailed, deleted,
    loadedCount, hasMore,
    load, loadMore, subscribe, dispose,
    // 测试可见
    hydrateMemberRow, handleBroadcast, scheduleReload,
  }
}
