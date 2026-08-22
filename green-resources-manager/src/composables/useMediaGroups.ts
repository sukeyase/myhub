/**
 * Phase 16 Round C: Media Groups composable.
 *
 * Provides reactive state for group list / ungrouped / detail, plus
 * mutation helpers that call the real preload IPC channels.
 *
 * Echo suppression: each mutation generates a fresh sourceOpId (UUID v4);
 * incoming onMediaGroupsChanged broadcasts carrying the same sourceOpId
 * are ignored so the caller doesn't double-refresh.
 */
import { ref, computed, onUnmounted } from 'vue'
import type {
  MediaGroupData,
  GroupCandidateData,
  CandidateMemberData,
  MediaGroupsChangedPayload,
} from '../types/MediaGroup'

const SRC_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function newSourceOpId(): string {
  // crypto.randomUUID is available in modern Chromium (Electron >= 28)
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  // Fallback for test environments
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function isValidSourceOpId(v: unknown): v is string {
  return typeof v === 'string' && v.length === 36 && SRC_RE.test(v)
}

export function useMediaGroups() {
  const api = (): any => (window as any).electronAPI

  // ---- state ----
  const groups = ref<MediaGroupData[]>([])
  const ungrouped = ref<{ resourceType: string; resourceId: string }[]>([])
  const currentGroup = ref<MediaGroupData | null>(null)
  const loading = ref(false)
  const loadError = ref('')

  // pagination
  const groupLimit = ref(24)
  const groupOffset = ref(0)
  const hasMore = ref(false)

  // ungrouped pagination
  const activeUngroupedPageId = ref('')
  const ungroupedOffset = ref(0)
  const ungroupedHasMore = ref(false)
  const ungroupedLoading = ref(false)
  let ungroupedOpId = 0

  // candidate scan state (held here so CandidateGroupPanel can consume it)
  const scanRootToken = ref<string | null>(null)
  const scanRootDisplay = ref('')
  const scanSessionId = ref<string | null>(null)
  const candidateGroups = ref<GroupCandidateData[]>([])
  const scanLoading = ref(false)
  const scanError = ref('')

  // echo suppression: track our own sourceOpIds
  const pendingSourceOpIds = new Set<string>()
  const cleanupTimers: ReturnType<typeof setTimeout>[] = []
  let disposer: (() => void) | null = null
  let alive = true

  // ---- helpers ----
  function scheduleCleanup(opId: string) {
    const timer = setTimeout(() => pendingSourceOpIds.delete(opId), 2000)
    cleanupTimers.push(timer)
  }

  function clearError() { loadError.value = ''; scanError.value = '' }

  function publicMessage(result: any): string {
    if (result && typeof result.message === 'string') return result.message
    if (result && result.code) return result.code
    return '操作失败，请稍后重试'
  }

  function shouldSuppress(payload: MediaGroupsChangedPayload): boolean {
    if (!isValidSourceOpId(payload?.sourceOpId)) return false
    return pendingSourceOpIds.has(payload.sourceOpId)
  }

  // ---- data fetchers ----
  async function fetchGroups(pageId: string, limit?: number, offset?: number) {
    if (!api()) return
    loading.value = true; clearError()
    const lim = limit ?? groupLimit.value
    const off = offset ?? groupOffset.value
    try {
      const r = await api().mediaGroupList({ pageId, limit: lim, offset: off })
      if (r && r.ok) {
        groups.value = (r.data || []) as MediaGroupData[]
        hasMore.value = (r.data || []).length >= lim
        groupOffset.value = off
      } else {
        loadError.value = publicMessage(r)
      }
    } catch (e: any) {
      loadError.value = e?.message || '加载媒体组失败'
    } finally {
      loading.value = false
    }
  }

  const UNGROUPED_LIMIT = 100

  /** Unified refresh: invalidate old opId, reset list, load first page. */
  async function refreshUngrouped(pageId: string) {
    const opId = ++ungroupedOpId
    activeUngroupedPageId.value = pageId
    ungrouped.value = []
    ungroupedOffset.value = 0
    ungroupedHasMore.value = false
    ungroupedLoading.value = true
    loadError.value = ''
    try {
      if (!api()) return
      const r = await api().mediaGroupListUngrouped({ pageId, limit: UNGROUPED_LIMIT, offset: 0 })
      if (opId !== ungroupedOpId) return
      if (r && r.ok) {
        const data = (r.data || []) as { resourceType: string; resourceId: string }[]
        ungrouped.value = data
        ungroupedHasMore.value = data.length >= UNGROUPED_LIMIT
        ungroupedOffset.value = data.length
      } else {
        loadError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (opId === ungroupedOpId) loadError.value = e?.message || '加载失败'
    } finally {
      if (opId === ungroupedOpId) ungroupedLoading.value = false
    }
  }

  /** Append next page. Only allowed when pageId matches active and not already loading. */
  async function loadMoreUngrouped(pageId: string) {
    if (!api() || ungroupedLoading.value) return
    if (pageId !== activeUngroupedPageId.value) return
    const opId = ungroupedOpId
    ungroupedLoading.value = true
    try {
      const r = await api().mediaGroupListUngrouped({ pageId, limit: UNGROUPED_LIMIT, offset: ungroupedOffset.value })
      if (opId !== ungroupedOpId) return
      if (r && r.ok) {
        const newItems = (r.data || []) as { resourceType: string; resourceId: string }[]
        const existing = new Set(ungrouped.value.map(u => u.resourceType + '::' + u.resourceId))
        const appended = newItems.filter(u => !existing.has(u.resourceType + '::' + u.resourceId))
        ungrouped.value = [...ungrouped.value, ...appended]
        ungroupedHasMore.value = newItems.length >= UNGROUPED_LIMIT
        ungroupedOffset.value += newItems.length
        loadError.value = '' // clear any previous loadMore error on success
      } else {
        if (opId === ungroupedOpId) loadError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (opId === ungroupedOpId) loadError.value = e?.message || '加载失败'
    } finally {
      if (opId === ungroupedOpId) ungroupedLoading.value = false
    }
  }

  // Legacy alias — now calls refresh
  async function fetchUngrouped(pageId: string) { return refreshUngrouped(pageId) }

  async function fetchGroup(groupId: string) {
    if (!api()) return null
    try {
      const r = await api().mediaGroupGet({ groupId })
      if (r && r.ok) {
        currentGroup.value = r.data as MediaGroupData | null
        return r.data as MediaGroupData | null
      }
    } catch (_) { /* ignore */ }
    return null
  }

  async function fetchGroupByResource(resourceType: string, resourceId: string): Promise<MediaGroupData | null> {
    if (!api()) return null
    try {
      const r = await api().mediaGroupGetByResource({ resourceType, resourceId })
      if (r && r.ok) return r.data as MediaGroupData | null
    } catch (_) { /* ignore */ }
    return null
  }

  // ---- mutations (each uses ONE sourceOpId for both tracking and IPC) ----
  function trackedCall(fn: (opId: string) => Promise<any>): Promise<any> {
    const opId = newSourceOpId()
    pendingSourceOpIds.add(opId)
    return fn(opId).finally(() => scheduleCleanup(opId))
  }

  async function createGroup(pageId: string, members: Array<{ resourceType: string; resourceId: string; role: string }>, displayName?: string) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR', message: 'API不可用' }
    return trackedCall((opId) => api().mediaGroupCreate({ pageId, members, displayName, sourceOpId: opId }))
  }

  async function addMember(groupId: string, resourceType: string, resourceId: string, role: string, expectedVersion: number) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupAddMember({ groupId, resourceType, resourceId, role, expectedVersion, sourceOpId: opId }))
  }

  async function removeMember(groupId: string, memberId: string, expectedVersion: number) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupRemoveMember({ groupId, memberId, expectedVersion, sourceOpId: opId }))
  }

  async function changeRole(groupId: string, memberId: string, newRole: string, expectedVersion: number) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupChangeRole({ groupId, memberId, newRole, expectedVersion, sourceOpId: opId }))
  }

  async function changeMain(groupId: string, newMainMemberId: string, expectedVersion: number) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupChangeMain({ groupId, newMainMemberId, expectedVersion, sourceOpId: opId }))
  }

  async function mergeGroups(sourceGroupIds: string[], targetGroupId: string, expectedVersions: Record<string, number>) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupMerge({ sourceGroupIds, targetGroupId, expectedVersions, sourceOpId: opId }))
  }

  async function splitGroup(groupId: string, memberIds: string[], newGroupMainMemberId: string, expectedVersion: number, originalReplacementMainMemberId?: string, allowOriginalMainMissing?: boolean) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => {
      const input: any = { groupId, memberIds, newGroupMainMemberId, expectedVersion, sourceOpId: opId }
      if (originalReplacementMainMemberId) input.originalReplacementMainMemberId = originalReplacementMainMemberId
      if (allowOriginalMainMissing !== undefined) input.allowOriginalMainMissing = allowOriginalMainMissing
      return api().mediaGroupSplit(input)
    })
  }

  async function dissolveGroup(groupId: string, expectedVersion: number) {
    if (!api()) return { ok: false, code: 'DATABASE_ERROR' }
    return trackedCall((opId) => api().mediaGroupDissolve({ groupId, expectedVersion, sourceOpId: opId }))
  }

  // ---- scan flow ----
  async function selectScanRoot() {
    if (!api()) return { success: false, error: 'API不可用' }
    const r = await api().mediaGroupSelectScanRoot()
    if (r && r.success) {
      scanRootToken.value = r.rootToken
      scanRootDisplay.value = r.displayName
    }
    return r
  }

  async function startScan(pageId: string) {
    if (!api() || !scanRootToken.value) return { ok: false, code: 'INVALID_INPUT' }
    scanLoading.value = true; scanError.value = ''
    try {
      const r = await api().mediaGroupStartScan({ pageId, rootToken: scanRootToken.value })
      if (r && r.ok) {
        scanSessionId.value = r.data.scanSessionId
        candidateGroups.value = (r.data.groups || []) as GroupCandidateData[]
        scanRootToken.value = null // consumed
      } else {
        scanError.value = publicMessage(r)
      }
      return r
    } catch (e: any) {
      scanError.value = e?.message || '扫描失败'
      return { ok: false, code: 'DATABASE_ERROR', message: scanError.value }
    } finally {
      scanLoading.value = false
    }
  }

  async function confirmCandidates(confirmed: any[], commonTags?: string[]): Promise<any> {
    if (!api() || !scanSessionId.value) return { ok: false, code: 'INVALID_INPUT' }
    const opId = newSourceOpId()
    pendingSourceOpIds.add(opId)
    try {
      const input: any = { scanSessionId: scanSessionId.value, confirmed, sourceOpId: opId }
      if (commonTags && commonTags.length) input.commonTags = commonTags
      const r = await api().mediaGroupConfirmCandidates(input)
      if (r && r.ok) {
        scanSessionId.value = null
        candidateGroups.value = []
      }
      return r
    } finally {
      setTimeout(() => pendingSourceOpIds.delete(opId), 2000)
    }
  }

  function clearScan() {
    scanRootToken.value = null
    scanRootDisplay.value = ''
    scanSessionId.value = null
    candidateGroups.value = []
    scanError.value = ''
  }

  // ---- lifecycle ----
  function subscribe(onChanged?: (payload: MediaGroupsChangedPayload) => void) {
    if (!api() || disposer) return
    disposer = api().onMediaGroupsChanged((payload: MediaGroupsChangedPayload) => {
      if (!alive) return
      if (shouldSuppress(payload)) return
      onChanged?.(payload)
    })
  }

  function unsubscribe() {
    if (disposer) { disposer(); disposer = null }
    for (const t of cleanupTimers) clearTimeout(t)
    cleanupTimers.length = 0
    pendingSourceOpIds.clear()
  }

  onUnmounted(() => {
    alive = false
    unsubscribe()
  })

  return {
    // state
    groups, ungrouped, currentGroup, loading, loadError,
    groupLimit, groupOffset, hasMore,
    ungroupedOffset, ungroupedHasMore, ungroupedLoading, activeUngroupedPageId,
    // fetchers
    fetchGroups, fetchUngrouped, fetchGroup, fetchGroupByResource,
    refreshUngrouped, loadMoreUngrouped,
    scanRootToken, scanRootDisplay, scanSessionId, candidateGroups, scanLoading, scanError,
    // mutations
    createGroup, addMember, removeMember, changeRole, changeMain,
    mergeGroups, splitGroup, dissolveGroup,
    // scan flow
    selectScanRoot, startScan, confirmCandidates, clearScan,
    // lifecycle
    subscribe, unsubscribe,
  }
}
