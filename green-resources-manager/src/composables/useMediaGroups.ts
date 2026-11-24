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

export type MediaGroupWriteExitFailureCode =
  | 'INVALID_EXIT_ATTEMPT'
  | 'EXIT_ATTEMPT_BUSY'
  | 'STALE_EXIT_ATTEMPT'
  | 'EXIT_NOT_PREPARED'
  | 'EXIT_COMMIT_IN_PROGRESS'
  | 'EXIT_PREPARE_CANCELLED'
  | 'EXIT_OWNER_DISPOSED'
  | 'GROUP_WRITE_FAILED'

export type MediaGroupWriteExitResult =
  | { ok: true }
  | { ok: false; code: MediaGroupWriteExitFailureCode }

export interface MediaGroupWriteExitOwner {
  prepareExit(attemptId: string): Promise<MediaGroupWriteExitResult>
  abortExit(attemptId: string): MediaGroupWriteExitResult
  commitExit(attemptId: string): Promise<MediaGroupWriteExitResult>
}

type PendingMediaGroupWrite = {
  completion: Promise<boolean>
  resolve: (strictSuccess: boolean) => void
  settled: boolean
}

type MediaGroupWriteExitPhase =
  | 'preparing'
  | 'ready'
  | 'committing'
  | 'committed'
  | 'failed'
  | 'aborted'
  | 'disposed'

type MediaGroupWriteExitLease = {
  attemptId: string
  phase: MediaGroupWriteExitPhase
  preparePromise: Promise<MediaGroupWriteExitResult>
  cancelPrepare: ((result: MediaGroupWriteExitResult) => void) | null
  commitPromise: Promise<MediaGroupWriteExitResult> | null
}

export function useMediaGroups() {
  const api = (): any => (window as any).electronAPI

  // ---- state ----
  const groups = ref<MediaGroupData[]>([])
  // Cross-type candidates remain the source for attachment and picker workflows.
  const ungrouped = ref<{ resourceType: string; resourceId: string }[]>([])
  // Visible group-section rows use a separately paged, page-scoped projection.
  const pageUngrouped = ref<{ resourceType: string; resourceId: string }[]>([])
  const pageUngroupedTotal = ref(0)
  const pageUngroupedError = ref('')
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
  const activePageUngroupedPageId = ref('')
  const pageUngroupedOffset = ref(0)
  const pageUngroupedHasMore = ref(false)
  const pageUngroupedLoading = ref(false)
  let pageUngroupedOpId = 0
  let groupListRequestId = 0
  let groupDetailRequestId = 0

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
  const pendingMediaGroupWrites = new Set<PendingMediaGroupWrite>()
  const retiredMediaGroupWriteAttemptIds = new Set<string>()
  let disposer: (() => void) | null = null
  let alive = true
  let mediaGroupWriteExitOwnerDisposed = false
  let activeMediaGroupWriteExitLease: MediaGroupWriteExitLease | null = null

  // ---- helpers ----
  function scheduleCleanup(opId: string) {
    const timer = setTimeout(() => pendingSourceOpIds.delete(opId), 2000)
    cleanupTimers.push(timer)
  }

  function mediaGroupWriteExitSuccess(): MediaGroupWriteExitResult {
    return { ok: true }
  }

  function mediaGroupWriteExitFailure(code: MediaGroupWriteExitFailureCode): MediaGroupWriteExitResult {
    return { ok: false, code }
  }

  function isValidMediaGroupWriteExitAttempt(attemptId: unknown): attemptId is string {
    return typeof attemptId === 'string'
      && attemptId.length > 0
      && attemptId.length <= 128
      && attemptId.trim() === attemptId
  }

  function isStrictMediaGroupWriteSuccess(result: any): boolean {
    try { return result?.ok === true } catch (_) { return false }
  }

  function beginMediaGroupWrite(): PendingMediaGroupWrite {
    let resolve!: (strictSuccess: boolean) => void
    const completion = new Promise<boolean>((settle) => { resolve = settle })
    const pending: PendingMediaGroupWrite = { completion, resolve, settled: false }
    pendingMediaGroupWrites.add(pending)
    return pending
  }

  function settleMediaGroupWrite(pending: PendingMediaGroupWrite, strictSuccess: boolean) {
    if (pending.settled) return
    pending.settled = true
    pendingMediaGroupWrites.delete(pending)
    pending.resolve(strictSuccess)
  }

  function prepareMediaGroupWriteExit(attemptId: string): Promise<MediaGroupWriteExitResult> {
    if (mediaGroupWriteExitOwnerDisposed || !alive) {
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED'))
    }
    if (!isValidMediaGroupWriteExitAttempt(attemptId)) {
      return Promise.resolve(mediaGroupWriteExitFailure('INVALID_EXIT_ATTEMPT'))
    }

    if (retiredMediaGroupWriteAttemptIds.has(attemptId)) {
      return Promise.resolve(mediaGroupWriteExitFailure('STALE_EXIT_ATTEMPT'))
    }

    if (activeMediaGroupWriteExitLease) {
      if (activeMediaGroupWriteExitLease.attemptId === attemptId) {
        return activeMediaGroupWriteExitLease.preparePromise
      }
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_ATTEMPT_BUSY'))
    }

    const lease: MediaGroupWriteExitLease = {
      attemptId,
      phase: 'preparing',
      preparePromise: Promise.resolve(mediaGroupWriteExitFailure('EXIT_PREPARE_CANCELLED')),
      cancelPrepare: null,
      commitPromise: null,
    }
    activeMediaGroupWriteExitLease = lease

    let resolvePrepare!: (result: MediaGroupWriteExitResult) => void
    lease.preparePromise = new Promise<MediaGroupWriteExitResult>((resolve) => { resolvePrepare = resolve })
    lease.cancelPrepare = resolvePrepare

    const pendingSnapshot = Array.from(pendingMediaGroupWrites, (pending) => pending.completion)
    Promise.all(pendingSnapshot).then((strictResults) => {
      if (mediaGroupWriteExitOwnerDisposed || !alive) {
        lease.cancelPrepare = null
        resolvePrepare(mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED'))
        return
      }
      if (activeMediaGroupWriteExitLease !== lease || lease.phase !== 'preparing') {
        resolvePrepare(mediaGroupWriteExitFailure('EXIT_PREPARE_CANCELLED'))
        return
      }
      if (!strictResults.every(Boolean)) {
        lease.phase = 'failed'
        lease.cancelPrepare = null
        retiredMediaGroupWriteAttemptIds.add(attemptId)
        activeMediaGroupWriteExitLease = null
        resolvePrepare(mediaGroupWriteExitFailure('GROUP_WRITE_FAILED'))
        return
      }
      lease.phase = 'ready'
      lease.cancelPrepare = null
      resolvePrepare(mediaGroupWriteExitSuccess())
    }).catch(() => {
      if (mediaGroupWriteExitOwnerDisposed || !alive) {
        lease.cancelPrepare = null
        resolvePrepare(mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED'))
        return
      }
      if (activeMediaGroupWriteExitLease !== lease || lease.phase !== 'preparing') {
        resolvePrepare(mediaGroupWriteExitFailure('EXIT_PREPARE_CANCELLED'))
        return
      }
      lease.phase = 'failed'
      lease.cancelPrepare = null
      retiredMediaGroupWriteAttemptIds.add(attemptId)
      activeMediaGroupWriteExitLease = null
      resolvePrepare(mediaGroupWriteExitFailure('GROUP_WRITE_FAILED'))
    })

    return lease.preparePromise
  }

  function abortMediaGroupWriteExit(attemptId: string): MediaGroupWriteExitResult {
    if (mediaGroupWriteExitOwnerDisposed || !alive) {
      return mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED')
    }
    if (!isValidMediaGroupWriteExitAttempt(attemptId)) {
      return mediaGroupWriteExitFailure('INVALID_EXIT_ATTEMPT')
    }

    if (retiredMediaGroupWriteAttemptIds.has(attemptId)) {
      return mediaGroupWriteExitFailure('STALE_EXIT_ATTEMPT')
    }

    const lease = activeMediaGroupWriteExitLease
    if (!lease || lease.attemptId !== attemptId) {
      return mediaGroupWriteExitFailure('EXIT_NOT_PREPARED')
    }
    if (lease.phase === 'committing' || lease.phase === 'committed') {
      return mediaGroupWriteExitFailure('EXIT_COMMIT_IN_PROGRESS')
    }
    if (lease.phase !== 'preparing' && lease.phase !== 'ready') {
      return mediaGroupWriteExitFailure('EXIT_NOT_PREPARED')
    }

    const wasPreparing = lease.phase === 'preparing'
    lease.phase = 'aborted'
    retiredMediaGroupWriteAttemptIds.add(attemptId)
    activeMediaGroupWriteExitLease = null
    if (wasPreparing) {
      lease.cancelPrepare?.(mediaGroupWriteExitFailure('EXIT_PREPARE_CANCELLED'))
      lease.cancelPrepare = null
    }
    return mediaGroupWriteExitSuccess()
  }

  function commitMediaGroupWriteExit(attemptId: string): Promise<MediaGroupWriteExitResult> {
    if (mediaGroupWriteExitOwnerDisposed || !alive) {
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED'))
    }
    if (!isValidMediaGroupWriteExitAttempt(attemptId)) {
      return Promise.resolve(mediaGroupWriteExitFailure('INVALID_EXIT_ATTEMPT'))
    }

    if (retiredMediaGroupWriteAttemptIds.has(attemptId)) {
      return Promise.resolve(mediaGroupWriteExitFailure('STALE_EXIT_ATTEMPT'))
    }

    const lease = activeMediaGroupWriteExitLease
    if (!lease || lease.attemptId !== attemptId) {
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_NOT_PREPARED'))
    }
    if (lease.phase === 'committing' || lease.phase === 'committed') {
      return lease.commitPromise ?? Promise.resolve(mediaGroupWriteExitFailure('EXIT_NOT_PREPARED'))
    }
    if (lease.phase !== 'ready') {
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_NOT_PREPARED'))
    }

    lease.phase = 'committing'
    lease.commitPromise = Promise.resolve(mediaGroupWriteExitSuccess())
    lease.phase = 'committed'
    return lease.commitPromise
  }

  function disposeMediaGroupWriteExitOwner() {
    if (mediaGroupWriteExitOwnerDisposed) return
    mediaGroupWriteExitOwnerDisposed = true
    const lease = activeMediaGroupWriteExitLease
    activeMediaGroupWriteExitLease = null
    if (!lease) return

    lease.phase = 'disposed'
    retiredMediaGroupWriteAttemptIds.add(lease.attemptId)
    lease.cancelPrepare?.(mediaGroupWriteExitFailure('EXIT_OWNER_DISPOSED'))
    lease.cancelPrepare = null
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
    if (!alive || !api()) return
    const requestId = ++groupListRequestId
    loading.value = true; clearError()
    const lim = limit ?? groupLimit.value
    const off = offset ?? groupOffset.value
    try {
      const r = await api().mediaGroupList({ pageId, limit: lim, offset: off })
      if (!alive || requestId !== groupListRequestId) return
      if (r && r.ok) {
        groups.value = (r.data || []) as MediaGroupData[]
        hasMore.value = (r.data || []).length >= lim
        groupOffset.value = off
      } else {
        loadError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (alive && requestId === groupListRequestId) {
        loadError.value = e?.message || '加载媒体组失败'
      }
    } finally {
      if (alive && requestId === groupListRequestId) loading.value = false
    }
  }

  const UNGROUPED_LIMIT = 100

  /** Unified refresh: invalidate old opId, reset list, load first page. */
  async function refreshUngrouped(pageId: string) {
    if (!alive) return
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
      if (!alive || opId !== ungroupedOpId) return
      if (r && r.ok) {
        const data = (r.data || []) as { resourceType: string; resourceId: string }[]
        ungrouped.value = data
        ungroupedHasMore.value = data.length >= UNGROUPED_LIMIT
        ungroupedOffset.value = data.length
      } else {
        loadError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (alive && opId === ungroupedOpId) loadError.value = e?.message || '加载失败'
    } finally {
      if (alive && opId === ungroupedOpId) ungroupedLoading.value = false
    }
  }

  /** Append next page. Only allowed when pageId matches active and not already loading. */
  async function loadMoreUngrouped(pageId: string) {
    if (!alive || !api() || ungroupedLoading.value) return
    if (pageId !== activeUngroupedPageId.value) return
    const opId = ungroupedOpId
    ungroupedLoading.value = true
    try {
      const r = await api().mediaGroupListUngrouped({ pageId, limit: UNGROUPED_LIMIT, offset: ungroupedOffset.value })
      if (!alive || opId !== ungroupedOpId) return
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
      if (alive && opId === ungroupedOpId) loadError.value = e?.message || '加载失败'
    } finally {
      if (alive && opId === ungroupedOpId) ungroupedLoading.value = false
    }
  }

  /** Page projection for visible rows; the default ungrouped endpoint remains cross-type. */
  async function refreshPageUngrouped(pageId: string) {
    if (!alive) return
    const opId = ++pageUngroupedOpId
    activePageUngroupedPageId.value = pageId
    pageUngrouped.value = []
    pageUngroupedOffset.value = 0
    pageUngroupedTotal.value = 0
    pageUngroupedHasMore.value = false
    pageUngroupedLoading.value = true
    pageUngroupedError.value = ''
    try {
      if (!api()) return
      const request = { pageId, limit: UNGROUPED_LIMIT, offset: 0, scope: 'page' as const }
      const r = await api().mediaGroupListUngrouped(request)
      if (!alive || opId !== pageUngroupedOpId) return
      if (r && r.ok) {
        const data = (r.data || []) as { resourceType: string; resourceId: string }[]
        const total = Number(r.total)
        const hasTotal = Number.isSafeInteger(total) && total >= 0
        pageUngrouped.value = data
        pageUngroupedTotal.value = hasTotal ? total : data.length
        pageUngroupedOffset.value = data.length
        pageUngroupedHasMore.value = hasTotal ? data.length < total : data.length >= UNGROUPED_LIMIT
      } else {
        pageUngroupedError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (alive && opId === pageUngroupedOpId) pageUngroupedError.value = e?.message || '加载失败'
    } finally {
      if (alive && opId === pageUngroupedOpId) pageUngroupedLoading.value = false
    }
  }

  async function loadMorePageUngrouped(pageId: string) {
    if (!alive || !api() || pageUngroupedLoading.value) return
    if (pageId !== activePageUngroupedPageId.value || !pageUngroupedHasMore.value) return
    const opId = pageUngroupedOpId
    const offset = pageUngroupedOffset.value
    pageUngroupedLoading.value = true
    try {
      const request = { pageId, limit: UNGROUPED_LIMIT, offset, scope: 'page' as const }
      const r = await api().mediaGroupListUngrouped(request)
      if (!alive || opId !== pageUngroupedOpId) return
      if (r && r.ok) {
        const newItems = (r.data || []) as { resourceType: string; resourceId: string }[]
        const existing = new Set(pageUngrouped.value.map(u => u.resourceType + '::' + u.resourceId))
        const appended = newItems.filter(u => !existing.has(u.resourceType + '::' + u.resourceId))
        pageUngrouped.value = [...pageUngrouped.value, ...appended]
        const total = Number(r.total)
        if (Number.isSafeInteger(total) && total >= 0) pageUngroupedTotal.value = total
        pageUngroupedOffset.value += newItems.length
        pageUngroupedHasMore.value = pageUngroupedOffset.value < pageUngroupedTotal.value
        pageUngroupedError.value = ''
      } else {
        if (opId === pageUngroupedOpId) pageUngroupedError.value = publicMessage(r)
      }
    } catch (e: any) {
      if (alive && opId === pageUngroupedOpId) pageUngroupedError.value = e?.message || '加载失败'
    } finally {
      if (alive && opId === pageUngroupedOpId) pageUngroupedLoading.value = false
    }
  }

  // Legacy alias — now calls refresh
  async function fetchUngrouped(pageId: string) {
    await Promise.all([refreshUngrouped(pageId), refreshPageUngrouped(pageId)])
  }

  async function fetchGroup(groupId: string) {
    if (!alive || !api()) return null
    const requestId = ++groupDetailRequestId
    try {
      const r = await api().mediaGroupGet({ groupId })
      if (!alive || requestId !== groupDetailRequestId) return null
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
    if (!alive) return Promise.resolve({ ok: false, code: 'VIEW_CLOSED', message: '资源组视图已关闭' })
    if (activeMediaGroupWriteExitLease) {
      return Promise.resolve(mediaGroupWriteExitFailure('EXIT_ATTEMPT_BUSY'))
    }
    const opId = newSourceOpId()
    pendingSourceOpIds.add(opId)
    const pendingWrite = beginMediaGroupWrite()
    try {
      const nativePromise = fn(opId)
      return nativePromise.then(
        (result) => {
          settleMediaGroupWrite(pendingWrite, isStrictMediaGroupWriteSuccess(result))
          return result
        },
        (error) => {
          settleMediaGroupWrite(pendingWrite, false)
          throw error
        },
      ).finally(() => {
        if (alive) scheduleCleanup(opId)
      })
    } catch (error) {
      settleMediaGroupWrite(pendingWrite, false)
      throw error
    }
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
    if (!alive) return { success: false, error: '视图已关闭' }
    if (!api()) return { success: false, error: 'API不可用' }
    const r = await api().mediaGroupSelectScanRoot()
    if (!alive) return r
    if (r && r.success) {
      scanRootToken.value = r.rootToken
      scanRootDisplay.value = r.displayName
    }
    return r
  }

  async function startScan(pageId: string) {
    if (!alive) return { ok: false, code: 'VIEW_CLOSED', message: '资源组视图已关闭' }
    if (!api() || !scanRootToken.value) return { ok: false, code: 'INVALID_INPUT' }
    scanLoading.value = true; scanError.value = ''
    try {
      const r = await api().mediaGroupStartScan({ pageId, rootToken: scanRootToken.value })
      if (!alive) return r
      if (r && r.ok) {
        scanSessionId.value = r.data.scanSessionId
        candidateGroups.value = (r.data.groups || []) as GroupCandidateData[]
        scanRootToken.value = null // consumed
      } else {
        scanError.value = publicMessage(r)
      }
      return r
    } catch (e: any) {
      const message = e?.message || '扫描失败'
      if (alive) scanError.value = message
      return { ok: false, code: 'DATABASE_ERROR', message }
    } finally {
      if (alive) scanLoading.value = false
    }
  }

  async function confirmCandidates(confirmed: any[], commonTags?: string[]): Promise<any> {
    if (!alive) return { ok: false, code: 'VIEW_CLOSED', message: '资源组视图已关闭' }
    if (!api() || !scanSessionId.value) return { ok: false, code: 'INVALID_INPUT' }
    if (activeMediaGroupWriteExitLease) return mediaGroupWriteExitFailure('EXIT_ATTEMPT_BUSY')
    const opId = newSourceOpId()
    pendingSourceOpIds.add(opId)
    const pendingWrite = beginMediaGroupWrite()
    let nativeResult: any
    let nativeResultReceived = false
    try {
      const input: any = { scanSessionId: scanSessionId.value, confirmed, sourceOpId: opId }
      if (commonTags && commonTags.length) input.commonTags = commonTags
      nativeResult = await api().mediaGroupConfirmCandidates(input)
      nativeResultReceived = true
      if (!alive) return nativeResult
      if (nativeResult && nativeResult.ok) {
        scanSessionId.value = null
        candidateGroups.value = []
      }
      return nativeResult
    } finally {
      settleMediaGroupWrite(
        pendingWrite,
        nativeResultReceived && isStrictMediaGroupWriteSuccess(nativeResult),
      )
      if (alive) scheduleCleanup(opId)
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
    disposeMediaGroupWriteExitOwner()
    groupListRequestId += 1
    groupDetailRequestId += 1
    ungroupedOpId += 1
    pageUngroupedOpId += 1
    unsubscribe()
  })

  const mediaGroupWriteExitOwner: MediaGroupWriteExitOwner = {
    prepareExit: prepareMediaGroupWriteExit,
    abortExit: abortMediaGroupWriteExit,
    commitExit: commitMediaGroupWriteExit,
  }

  return {
    // state
    groups, ungrouped, pageUngrouped, pageUngroupedTotal, pageUngroupedError,
    currentGroup, loading, loadError,
    groupLimit, groupOffset, hasMore,
    ungroupedOffset, ungroupedHasMore, ungroupedLoading, activeUngroupedPageId,
    pageUngroupedOffset, pageUngroupedHasMore, pageUngroupedLoading, activePageUngroupedPageId,
    // fetchers
    fetchGroups, fetchUngrouped, fetchGroup, fetchGroupByResource,
    refreshUngrouped, loadMoreUngrouped, refreshPageUngrouped, loadMorePageUngrouped,
    scanRootToken, scanRootDisplay, scanSessionId, candidateGroups, scanLoading, scanError,
    // mutations
    createGroup, addMember, removeMember, changeRole, changeMain,
    mergeGroups, splitGroup, dissolveGroup,
    // scan flow
    selectScanRoot, startScan, confirmCandidates, clearScan,
    // lifecycle
    subscribe, unsubscribe,
    mediaGroupWriteExitOwner,
  }
}

