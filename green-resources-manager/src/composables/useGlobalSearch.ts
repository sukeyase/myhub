/**
 * useGlobalSearch — Phase 17 Round 3 渲染端搜索 composable
 *
 * 调用 window.electronAPI.searchQuery（search-query IPC，主进程 global-search-service）。
 * 禁止在前端遍历资源表；禁止调用 sqliteGetPageData 拼全局结果。
 *
 * 行为契约：
 *   - 条件变化 → 从第一页重新请求（applyConditions）
 *   - 空条件 = 全集 U：初次进入 / 清空全部条件后仍调用 searchQuery，返回第一页并支持 cursor 分页
 *     （分页按 pageSize/cursor，绝不一次加载全部数据）
 *   - requestSeq 丢弃晚到结果；组件卸载后晚到结果不得更新状态
 *   - loadMore 使用服务端 cursor；INVALID_CURSOR 时安全重置到第一页
 *   - DATABASE_BUSY / RECONCILE_BUSY → 用户可理解错误状态
 *   - Tag 冲突消解按 canonical（RPG/rpg/ＲＰＧ 视为同一）：同一 canonical 不得同时
 *     处于 include/any 与 exclude
 */
import { reactive, readonly, onUnmounted } from 'vue'
import { emptyConditions } from '../utils/searchQueryRoute'
import { canonicalizeTag, canonicalKey } from '../utils/tagCanonical'
import type {
  SearchConditions,
  SearchQuery,
  UnifiedSearchHit,
  SearchFacet,
} from '../types/search'

export interface GlobalSearchState {
  loading: boolean
  /** 错误码：INVALID_INPUT / INVALID_CURSOR / DATABASE_BUSY / RECONCILE_BUSY / DATABASE_ERROR / UNAUTHORIZED / null */
  error: string | null
  hits: UnifiedSearchHit[]
  facets: SearchFacet[]
  total: number
  hasMore: boolean
  /** 服务端输入警告（如非字符串 tag 跳过） */
  warnings: string[]
  /** 是否已发起过搜索（区分"未搜索"与"无结果"） */
  searched: boolean
}

/** 条件 → 服务查询（tags 按 mode 归属 include/any；空条件 = 全集 U，空数组不发送） */
function toQuery(c: SearchConditions): SearchQuery {
  const q: SearchQuery = {
    includeTags: c.tagMode === 'all' && c.tags.length > 0 ? [...c.tags] : undefined,
    anyTags: c.tagMode === 'any' && c.tags.length > 0 ? [...c.tags] : undefined,
    excludeTags: c.excludeTags.length > 0 ? [...c.excludeTags] : undefined,
    favorite: c.favorite ? true : undefined,
    availability: c.availability !== 'any' ? c.availability : undefined,
    sort: c.sort !== 'relevance' ? c.sort : undefined,
    pageSize: 50,
  }
  if (c.keyword.trim().length > 0) q.keyword = c.keyword.trim()
  if (c.categoryIds.length > 0) q.categoryIds = [...c.categoryIds]
  if (c.resourceTypes.length > 0) q.resourceTypes = [...c.resourceTypes]
  if (c.createdAtFrom) q.createdAtFrom = c.createdAtFrom
  if (c.createdAtTo) q.createdAtTo = c.createdAtTo
  if (c.updatedAtFrom) q.updatedAtFrom = c.updatedAtFrom
  if (c.updatedAtTo) q.updatedAtTo = c.updatedAtTo
  return q
}

function freshState(): GlobalSearchState {
  return {
    loading: false,
    error: null,
    hits: [],
    facets: [],
    total: 0,
    hasMore: false,
    warnings: [],
    searched: false,
  }
}

export function useGlobalSearch() {
  const api = (): any => (window as any).electronAPI
  const state = reactive<GlobalSearchState>(freshState())
  const conditions = reactive<SearchConditions>(emptyConditions())

  let requestSeq = 0
  let disposed = false
  let cursor: string | null = null
  /** 当前已发出的查询哈希（判断 loadMore 的游标是否仍属当前条件） */
  let lastQueryKey = ''

  function queryKey(c: SearchConditions): string {
    return JSON.stringify(toQuery(c))
  }

  /** 仅当条件真正变化时触发（返回是否变化）；force=true 无条件重新请求第一页 */
  function applyConditions(next: Partial<SearchConditions>, opts?: { force?: boolean }): boolean {
    const merged = { ...conditions, ...next }
    const changed = opts?.force === true || queryKey(merged) !== queryKey(conditions)
    Object.assign(conditions, merged)
    if (changed) {
      cursor = null
      lastQueryKey = queryKey(conditions)
      void runSearch(true)
    }
    return changed
  }

  /** 直接重新请求第一页（不改条件）——初次进入搜索中心、维护后刷新用 */
  function refresh(): void {
    cursor = null
    lastQueryKey = queryKey(conditions)
    void runSearch(true)
  }

  async function runSearch(reset: boolean): Promise<void> {
    const seq = ++requestSeq
    const c = { ...conditions }
    if (reset) {
      cursor = null
      state.hits = []
      state.total = 0
      state.hasMore = false
      state.facets = []
      state.error = null
    }
    state.loading = true
    state.searched = true

    // 空条件 = 全集 U：仍调用 searchQuery（pageSize/cursor 分页），不短路
    const query: SearchQuery = toQuery(c)
    if (!reset && cursor) query.cursor = cursor

    let result: any
    try {
      result = await api()?.searchQuery?.(query)
    } catch (_) {
      result = null
    }

    if (disposed || seq !== requestSeq) return // 晚到结果丢弃

    state.loading = false

    if (!result || result.ok !== true) {
      const code = result && typeof result.code === 'string' ? result.code : 'DATABASE_ERROR'
      state.error = code
      state.hits = []
      state.facets = []
      state.total = 0
      state.hasMore = false
      // INVALID_CURSOR：游标已失效 → 安全重置，下次请求从第一页开始
      if (code === 'INVALID_CURSOR') cursor = null
      return
    }

    const data = result.data || {}
    state.warnings = Array.isArray(data.warnings) ? data.warnings : []
    state.facets = Array.isArray(data.facets) ? data.facets : []
    state.total = typeof data.total === 'number' ? data.total : 0
    const page: UnifiedSearchHit[] = Array.isArray(data.hits) ? data.hits : []
    state.hits = reset ? page : [...state.hits, ...page]
    state.hasMore = typeof data.nextCursor === 'string' && data.nextCursor.length > 0
    cursor = state.hasMore ? (data.nextCursor as string) : null
    if (state.total === 0) state.facets = []
  }

  async function loadMore(): Promise<void> {
    if (state.loading || !state.hasMore || !cursor) return
    if (lastQueryKey !== queryKey(conditions)) {
      // 条件已变化但未同步游标 → 丢弃陈旧游标
      cursor = null
      return
    }
    await runSearch(false)
  }

  function retry(): void {
    void runSearch(true)
  }

  function clearAll(): void {
    Object.assign(conditions, emptyConditions())
    cursor = null
    lastQueryKey = queryKey(conditions)
    Object.assign(state, freshState())
    void runSearch(true) // 清空条件 = 全集第一页
  }

  /**
   * 把 tag 加入 include（mode='all'）或 any（mode='any'）列表。
   * canonical 冲突消解：加入后从 exclude 移除同 canonical 项；
   * 列表内按 canonical 去重（保留首个 display）。
   */
  function toggleTag(tag: string, mode: 'all' | 'any'): void {
    const c = canonicalizeTag(tag)
    if (!c) return
    const inList = conditions.tags.some((t) => canonicalKey(t) === c.tagCanonical)
    const nextTags = inList
      ? conditions.tags.filter((t) => canonicalKey(t) !== c.tagCanonical)
      : [...conditions.tags, c.tagDisplay]
    const nextExclude = conditions.excludeTags.filter((t) => canonicalKey(t) !== c.tagCanonical)
    applyConditions({ tags: nextTags, tagMode: mode, excludeTags: nextExclude })
  }

  /** 移除某个 include/any tag（按 canonical 匹配） */
  function removeTag(tag: string): void {
    const ck = canonicalKey(tag)
    if (ck === null) return
    applyConditions({ tags: conditions.tags.filter((t) => canonicalKey(t) !== ck) })
  }

  /**
   * 切换 exclude tag。冲突规则（canonical 比较）：
   *   - 同 canonical 已在 include/any → 拒绝（不允许冲突并存）
   *   - 已在 exclude → 移除
   *   - 否则加入
   */
  function toggleExcludeTag(tag: string): boolean {
    const c = canonicalizeTag(tag)
    if (!c) return false
    if (conditions.tags.some((t) => canonicalKey(t) === c.tagCanonical)) return false // 冲突拒绝
    const inExclude = conditions.excludeTags.some((t) => canonicalKey(t) === c.tagCanonical)
    const nextExclude = inExclude
      ? conditions.excludeTags.filter((t) => canonicalKey(t) !== c.tagCanonical)
      : [...conditions.excludeTags, c.tagDisplay]
    applyConditions({ excludeTags: nextExclude })
    return true
  }

  /** Facet 三动作：'include'（AND 加入）/ 'any'（OR 加入）/ 'exclude'（排除） */
  function applyFacetAction(facet: SearchFacet, action: 'include' | 'any' | 'exclude'): void {
    if (action === 'exclude') {
      toggleExcludeTag(facet.tagDisplay)
      return
    }
    toggleTag(facet.tagDisplay, action === 'any' ? 'any' : 'all')
  }

  onUnmounted(() => {
    disposed = true
    requestSeq++
  })

  return {
    state: readonly(state),
    conditions: readonly(conditions),
    applyConditions,
    refresh,
    loadMore,
    retry,
    clearAll,
    toggleTag,
    removeTag,
    toggleExcludeTag,
    applyFacetAction,
  }
}
