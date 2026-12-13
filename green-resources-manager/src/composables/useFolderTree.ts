/**
 * useFolderTree — Phase 15 nested folder tree state machine
 *
 * Manages multi-node expand/collapse, lazy-loading with per-node tokens,
 * search state snapshot/restore, and folders-changed invalidation.
 */
import { ref, reactive, computed, onBeforeUnmount, getCurrentInstance } from 'vue'

export interface TreeNodeState {
  loading: boolean
  error: string | null
  warning: string | null
  token: number
  loadedAt: number | null
}

export interface TreeChildrenCache {
  folders: any[]
  resources: any[]
  loadedAt: number
}

export function useFolderTree() {
  // ---- Expand state ----
  const expandedIds = ref<Set<string>>(new Set())
  const childrenCache = ref<Map<string, TreeChildrenCache>>(new Map())
  const nodeStates = reactive<Record<string, TreeNodeState>>({})

  // ---- Search state ----
  const searchMode = ref(false)
  const searchQuery = ref('')
  const searchResults = ref<any[]>([])
  const searchTruncated = ref(false)
  const searchSkippedInvalid = ref(0)
  const searchLoading = ref(false)
  let searchRequestId = 0
  let preSearchExpandedIds: Set<string> | null = null

  // ---- Broadcast state ----
  const lastSeq = ref(0)
  const pendingOpIds = ref<Set<string>>(new Set())
  const currentPageId = ref<string>('')
  let disposer: (() => void) | null = null
  let disposed = false

  function setPageId(pid: string) { currentPageId.value = pid }

  function getApi() {
    const api = (window as any).electronAPI
    if (!api) throw new Error('Electron API not available')
    return api
  }

  // ==========================================================================
  // Expand / Collapse
  // ==========================================================================

  function isExpanded(folderId: string): boolean {
    return expandedIds.value.has(folderId)
  }

  async function toggleExpand(folderId: string, pageId: string): Promise<void> {
    if (disposed) return
    if (expandedIds.value.has(folderId)) {
      collapse(folderId)
      return
    }
    await expand(folderId, pageId)
  }

  async function expand(folderId: string, pageId: string): Promise<void> {
    if (disposed) return
    expandedIds.value = new Set(expandedIds.value).add(folderId)
    await loadChildren(folderId, pageId)
  }

  function collapse(folderId: string): void {
    const next = new Set(expandedIds.value)
    next.delete(folderId)
    expandedIds.value = next
  }

  // ==========================================================================
  // Lazy loading with per-node token
  // ==========================================================================

  async function loadChildren(folderId: string, pageId: string): Promise<void> {
    if (disposed) return
    const state = getOrCreateNodeState(folderId)
    const token = ++state.token
    state.loading = true
    state.error = null

    try {
      const api = getApi()
      const [folderRes, resourceRes] = await Promise.all([
        api.folderTreeChildren({ pageId, parentFolderId: folderId }),
        api.folderChildren({ folderId }),
      ])

      if (disposed || token !== state.token) return

      if (folderRes.ok && resourceRes.ok) {
        const cache: TreeChildrenCache = {
          folders: folderRes.data || [],
          resources: resourceRes.data || [],
          loadedAt: Date.now(),
        }
        const next = new Map(childrenCache.value)
        next.set(folderId, cache)
        childrenCache.value = next
        state.loading = false
        state.loadedAt = Date.now()
      } else {
        state.error = folderRes.message || resourceRes.message || '加载失败'
        state.loading = false
      }
    } catch (err: any) {
      if (disposed || token !== state.token) return
      state.error = err?.message || '加载异常'
      state.loading = false
    }
  }

  function getCachedChildren(folderId: string): TreeChildrenCache | null {
    return childrenCache.value.get(folderId) || null
  }

  function invalidateNode(folderId: string): void {
    invalidateNodes([folderId])
  }

  /**
   * 第21阶段 Round 3 v8：刷新指定文件夹节点——作废缓存并重新加载其子项。
   * 供批量导入等流程在导入完成归属文件夹后刷新节点。
   */
  async function refreshNode(folderId: string): Promise<void> {
    if (disposed || !folderId) return
    invalidateNode(folderId)
    if (currentPageId.value) {
      await loadChildren(folderId, currentPageId.value)
    }
  }

  function invalidateNodes(folderIds: string[]): void {
    const next = new Map(childrenCache.value)
    for (const id of folderIds) {
      next.delete(id)
      const state = nodeStates[id]
      if (state?.loading) {
        state.token += 1
        state.loading = false
      }
    }
    childrenCache.value = next
  }

  // ==========================================================================
  // Breadcrumbs / Locate
  // ==========================================================================

  async function getAncestors(folderId: string): Promise<any[]> {
    const api = getApi()
    const r = await api.folderAncestors({ folderId })
    return r.ok ? (r.data || []) : []
  }

  async function locateFolder(folderId: string): Promise<void> {
    if (disposed) return
    const ancestors = await getAncestors(folderId)
    const next = new Set(expandedIds.value)
    for (const a of ancestors) {
      next.add(a.id)
    }
    expandedIds.value = next
    // Allow Vue to flush, then scroll
    await new Promise(r => setTimeout(r, 50))
    const el = document.querySelector(`[data-folder-id="${folderId}"]`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.add('folder-card--located')
      setTimeout(() => el.classList.remove('folder-card--located'), 2000)
    }
  }

  // ==========================================================================
  // Search
  // ==========================================================================

  async function doSearch(pageId: string, query: string, limit?: number): Promise<void> {
    if (disposed) return
    const trimmed = query.trim()
    if (!trimmed) {
      exitSearch()
      return
    }

    // Enter search mode
    if (!searchMode.value) {
      preSearchExpandedIds = new Set(expandedIds.value)
      searchMode.value = true
    }
    searchQuery.value = trimmed
    searchLoading.value = true

    const reqId = ++searchRequestId
    try {
      const api = getApi()
      const r = await api.folderTreeSearch({ pageId, query: trimmed, limit: limit || 100 })
      if (disposed || reqId !== searchRequestId) return
      if (r.ok) {
        searchResults.value = r.data?.matches || []
        searchTruncated.value = r.data?.truncated || false
        searchSkippedInvalid.value = r.data?.skippedInvalidRows || 0
      }
    } catch (_) {
      if (disposed || reqId !== searchRequestId) return
    } finally {
      if (reqId === searchRequestId) searchLoading.value = false
    }
  }

  function exitSearch(): void {
    searchMode.value = false
    searchQuery.value = ''
    searchResults.value = []
    searchTruncated.value = false
    if (preSearchExpandedIds) {
      expandedIds.value = preSearchExpandedIds
      preSearchExpandedIds = null
    }
  }

  async function onSearchHitClick(hit: any): Promise<void> {
    if (disposed) return
    exitSearch()
    if (hit.kind === 'folder') {
      await locateFolder(hit.folder.id)
    } else if (hit.kind === 'resource') {
      if (hit.ancestors && hit.ancestors.length > 0) {
        const next = new Set(expandedIds.value)
        for (const a of hit.ancestors) next.add(a.id)
        expandedIds.value = next
        await new Promise(r => setTimeout(r, 50))
      }
      const el = document.querySelector(`[data-resource-id="${hit.resourceId}"]`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.classList.add('resource-card--located')
        setTimeout(() => el.classList.remove('resource-card--located'), 2000)
      }
    }
  }

  // ==========================================================================
  // folders-changed broadcast
  // ==========================================================================

  function setupFoldersChangedListener(): void {
    if (disposer) return
    try {
      const api = getApi()
      if (typeof api.onFoldersChanged === 'function') {
        disposer = api.onFoldersChanged((payload: any) => {
          if (disposed) return
          // seq gate
          if (payload.seq <= lastSeq.value) return
          lastSeq.value = payload.seq

          // PageId filter: only process events for current page
          if (currentPageId.value && payload.pageId && payload.pageId !== currentPageId.value) return

          // Echo suppression
          if (payload.sourceOpId && pendingOpIds.value.has(payload.sourceOpId)) {
            pendingOpIds.value = new Set(pendingOpIds.value)
            pendingOpIds.value.delete(payload.sourceOpId)
            return
          }

          // Invalidate
          if (payload.invalidateScope === 'page') {
            childrenCache.value = new Map()
            expandedIds.value = new Set()
          } else if (payload.affectedFolderIds && payload.affectedFolderIds.length > 0) {
            invalidateNodes(payload.affectedFolderIds)
          }

          // Re-run search if in search mode
          if (searchMode.value && searchQuery.value) {
            // Retain search query — caller should re-trigger via watcher
          }
        })
      }
    } catch (_) { /* preload not available */ }
  }

  function trackPendingOp(sourceOpId: string): void {
    const next = new Set(pendingOpIds.value)
    next.add(sourceOpId)
    pendingOpIds.value = next
    setTimeout(() => {
      if (disposed) return
      const n = new Set(pendingOpIds.value)
      n.delete(sourceOpId)
      pendingOpIds.value = n
    }, 30000)
  }

  function clearPendingOp(sourceOpId: string): void {
    const next = new Set(pendingOpIds.value)
    next.delete(sourceOpId)
    pendingOpIds.value = next
  }

  // ==========================================================================
  // Lifecycle
  // ==========================================================================

  function dispose(): void {
    disposed = true
    if (disposer) { disposer(); disposer = null }
    expandedIds.value = new Set()
    childrenCache.value = new Map()
    searchResults.value = []
    pendingOpIds.value = new Set()
  }

  // Round 5B-Fix 2：仅在组件 setup 上下文中注册 onBeforeUnmount（避免在无组件上下文的
  // 测试/工具调用中触发 "onBeforeUnmount is called when there is no active component instance" 警告）。
  // 无组件实例时由调用方手动调用 dispose() 完成清理（测试已如此）。
  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      dispose()
    })
  }

  // Auto-setup listener
  setupFoldersChangedListener()

  // ==========================================================================
  // Internal helpers
  // ==========================================================================

  function getOrCreateNodeState(folderId: string): TreeNodeState {
    if (!nodeStates[folderId]) {
      nodeStates[folderId] = { loading: false, error: null, warning: null, token: 0, loadedAt: null }
    }
    return nodeStates[folderId]
  }

  return {
    // Expand
    expandedIds,
    isExpanded,
    toggleExpand,
    expand,
    collapse,
    // Lazy load
    childrenCache,
    nodeStates,
    loadChildren,
    getCachedChildren,
    invalidateNode,
    invalidateNodes,
    refreshNode,
    // Breadcrumb
    getAncestors,
    locateFolder,
    // Search
    searchMode,
    searchQuery,
    searchResults,
    searchTruncated,
    searchSkippedInvalid,
    searchLoading,
    doSearch,
    exitSearch,
    onSearchHitClick,
    // Broadcast
    lastSeq,
    pendingOpIds,
    currentPageId,
    setPageId,
    trackPendingOp,
    clearPendingOp,
    // Lifecycle
    dispose,
  }
}
