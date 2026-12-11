import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import saveManager, {
  type WorkspaceLayoutPatch,
  type WorkspaceLayoutPreference,
} from '../utils/SaveManager'

export type WorkspacePanelSide = 'left' | 'right'
export type WorkspaceViewportMode = 'desktop' | 'tablet' | 'compact'
export type WorkspacePanelSource = 'user' | 'detail' | 'responsive'
export type WorkspacePanelExitFailureCode =
  | 'INVALID_EXIT_ATTEMPT'
  | 'STALE_EXIT_ATTEMPT'
  | 'EXIT_ATTEMPT_BUSY'
  | 'EXIT_PREPARE_CANCELLED'
  | 'WORKSPACE_SAVE_FAILED'
  | 'EXIT_OWNER_DISPOSED'
  | 'EXIT_NOT_PREPARED'
  | 'EXIT_COMMIT_IN_PROGRESS'

export type WorkspacePanelExitResult =
  | { ok: true }
  | { ok: false; code: WorkspacePanelExitFailureCode }

interface WorkspacePanelExitLease {
  attemptId: string
  phase: 'preparing' | 'ready' | 'committing' | 'committed'
  preparePromise?: Promise<WorkspacePanelExitResult>
  commitPromise?: Promise<WorkspacePanelExitResult>
  abortPromise: Promise<void>
  resolveAbort: () => void
}

type PersistenceFlushResult =
  | { ok: true }
  | { ok: false; reason: 'save-failed' | 'owner-disposed' }

export interface WorkspacePanelPersistence {
  load: (surfaceKey: string) => Promise<WorkspaceLayoutPreference | null>
  save: (surfaceKey: string, patch: WorkspaceLayoutPatch) => Promise<boolean>
}

export interface WorkspacePanelOptions {
  leftOpen?: boolean
  rightOpen?: boolean
  surfaceKey?: string
  persistence?: WorkspacePanelPersistence | null
  rememberExplicitChoice?: boolean
  centerMinRem?: number
}

export const WORKSPACE_PANEL_BOUNDS = {
  left: { min: 13, max: 22.5, default: 17.5 },
  right: { min: 15, max: 27.5, default: 20 },
} as const

export const WORKSPACE_CENTER_MIN_REM = 30
export const WORKSPACE_HORIZONTAL_CHROME_REM = 2

interface WorkspacePanelSessionState {
  leftOpen?: boolean
  rightOpen?: boolean
  explicitRightChoice?: boolean
}

const sessionRegistry = new Map<string, WorkspacePanelSessionState>()

const defaultPersistence: WorkspacePanelPersistence = {
  load: (surfaceKey) => saveManager.getWorkspaceLayout(surfaceKey),
  save: (surfaceKey, patch) => saveManager.saveWorkspaceLayout(surfaceKey, patch),
}

function normalizeSurfaceKey(value: string | undefined): string | null {
  const key = value?.trim() ?? ''
  return key.length > 0 ? key : null
}

function sessionFor(surfaceKey: string): WorkspacePanelSessionState {
  const existing = sessionRegistry.get(surfaceKey)
  if (existing) return existing
  const created: WorkspacePanelSessionState = {}
  sessionRegistry.set(surfaceKey, created)
  return created
}

function readRootFontSize(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 16
  const value = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(value) && value > 0 ? value : 16
}

function mergePatches(
  first: WorkspaceLayoutPatch | null,
  second: WorkspaceLayoutPatch,
): WorkspaceLayoutPatch {
  return { ...(first ?? {}), ...second }
}

export function __resetWorkspacePanelSessionForTest(): void {
  sessionRegistry.clear()
}

export function useWorkspacePanels(options: WorkspacePanelOptions = {}) {
  const surfaceKey = normalizeSurfaceKey(options.surfaceKey)
  const session = surfaceKey === null ? null : sessionFor(surfaceKey)
  const persistence = options.persistence === undefined ? defaultPersistence : options.persistence
  const canPersist = surfaceKey !== null && persistence !== null
  const rememberExplicitChoice = options.rememberExplicitChoice ?? false
  const centerMinRem = options.centerMinRem ?? WORKSPACE_CENTER_MIN_REM
  const leftDefault = options.leftOpen ?? true
  const rightDefault = options.rightOpen ?? true

  const preferredLeftOpen = ref(leftDefault)
  const preferredRightOpen = ref(rightDefault)
  const leftOpen = ref(leftDefault)
  const rightOpen = ref(rightDefault)
  const leftWidthRem = ref<number>(WORKSPACE_PANEL_BOUNDS.left.default)
  const rightWidthRem = ref<number>(WORKSPACE_PANEL_BOUNDS.right.default)
  const viewportMode = ref<WorkspaceViewportMode>('desktop')
  const hostWidthPx = ref<number | null>(null)
  const rootFontSizePx = ref(16)
  const persistenceStatus = ref<'idle' | 'saving' | 'error'>('idle')
  const persistenceError = ref(false)

  const detailRightRequest = ref(false)
  const detailRightDismissed = ref(false)
  const resizeDraftStart: Partial<Record<WorkspacePanelSide, number>> = {}
  const deferredHydratedWidths: Partial<Record<WorkspacePanelSide, number>> = {}
  const locallyChanged = new Set<keyof WorkspaceLayoutPreference>()
  let explicitRightChoice = rememberExplicitChoice ? session?.explicitRightChoice : undefined

  if (explicitRightChoice !== undefined) {
    preferredRightOpen.value = explicitRightChoice
    rightOpen.value = explicitRightChoice
    if (session !== null) session.rightOpen = explicitRightChoice
  }

  function isOverlayContext(): boolean {
    return viewportMode.value !== 'desktop' || layoutPressure.value
  }

  const layoutPressure = computed(() => {
    if (hostWidthPx.value === null) return false
    const hostWidthRem = hostWidthPx.value / rootFontSizePx.value
    const occupied =
      (leftOpen.value ? leftWidthRem.value : 0) +
      (rightOpen.value ? rightWidthRem.value : 0) +
      centerMinRem +
      WORKSPACE_HORIZONTAL_CHROME_REM
    return occupied > hostWidthRem + 0.01
  })

  function maxWidthFor(side: WorkspacePanelSide): number {
    const bounds = WORKSPACE_PANEL_BOUNDS[side]
    if (hostWidthPx.value === null) return bounds.max
    const hostWidthRem = hostWidthPx.value / rootFontSizePx.value
    const otherSide: WorkspacePanelSide = side === 'left' ? 'right' : 'left'
    const otherOpen = otherSide === 'left' ? leftOpen.value : rightOpen.value
    const otherWidth = otherSide === 'left' ? leftWidthRem.value : rightWidthRem.value
    const room = hostWidthRem -
      centerMinRem -
      WORKSPACE_HORIZONTAL_CHROME_REM -
      (otherOpen ? otherWidth : 0)
    return Math.max(bounds.min, Math.min(bounds.max, room))
  }

  const leftWidthMinRem = computed(() => WORKSPACE_PANEL_BOUNDS.left.min)
  const rightWidthMinRem = computed(() => WORKSPACE_PANEL_BOUNDS.right.min)
  const leftWidthMaxRem = computed(() => maxWidthFor('left'))
  const rightWidthMaxRem = computed(() => maxWidthFor('right'))

  function applyEffectiveOpen(): void {
    const overlay = isOverlayContext()
    const leftBase = overlay && session?.leftOpen !== undefined
      ? session.leftOpen
      : preferredLeftOpen.value
    const rightBase = overlay && session?.rightOpen !== undefined
      ? session.rightOpen
      : preferredRightOpen.value
    leftOpen.value = leftBase
    const detailRequestAllowed = rememberExplicitChoice
      ? explicitRightChoice !== false
      : !detailRightDismissed.value
    rightOpen.value = (detailRightRequest.value && detailRequestAllowed) || rightBase
  }

  function patchForOpen(side: WorkspacePanelSide, open: boolean): WorkspaceLayoutPatch {
    return side === 'left' ? { leftOpen: open } : { rightOpen: open }
  }

  let pendingPatch: WorkspaceLayoutPatch | null = null
  let failedPatch: WorkspaceLayoutPatch | null = null
  let activePersistenceFlush: Promise<PersistenceFlushResult> | null = null
  let disposed = false
  let hydrationToken = 0
  let activeExitLease: WorkspacePanelExitLease | null = null
  const retiredExitAttemptIds = new Set<string>()

  function setWidth(side: WorkspacePanelSide, widthRem: number): void {
    if (disposed || !Number.isFinite(widthRem)) return
    const width = Math.min(widthMaxFor(side), Math.max(widthMinFor(side), widthRem))
    widthRefFor(side).value = width
  }

  function applyHydratedWidth(side: WorkspacePanelSide, width: number): void {
    const field = side === 'left' ? 'leftWidthRem' : 'rightWidthRem'
    if (disposed || locallyChanged.has(field) || !Number.isFinite(width)) return
    if (resizeDraftStart[side] !== undefined) {
      deferredHydratedWidths[side] = width
      return
    }
    setWidth(side, width)
  }

  function applyDeferredHydratedWidth(side: WorkspacePanelSide): void {
    const width = deferredHydratedWidths[side]
    delete deferredHydratedWidths[side]
    const field = side === 'left' ? 'leftWidthRem' : 'rightWidthRem'
    if (width !== undefined && !disposed && !locallyChanged.has(field)) {
      setWidth(side, width)
    }
  }

  function flushPersistence(): Promise<PersistenceFlushResult> {
    if (activePersistenceFlush !== null) return activePersistenceFlush
    if (surfaceKey === null || persistence === null) return Promise.resolve({ ok: true })
    const key = surfaceKey
    const saver = persistence
    let resolveFlush!: (result: PersistenceFlushResult) => void
    const trackedFlush = new Promise<PersistenceFlushResult>((resolve) => {
      resolveFlush = resolve
    })
    activePersistenceFlush = trackedFlush
    let inFlightPatch: WorkspaceLayoutPatch | null = null

    const finish = (result: PersistenceFlushResult): void => {
      if (activePersistenceFlush === trackedFlush) activePersistenceFlush = null
      resolveFlush(result)
    }

    const drain = async (): Promise<PersistenceFlushResult> => {
      try {
        while (pendingPatch !== null && !disposed) {
          const patch = pendingPatch
          pendingPatch = null
          inFlightPatch = patch
          persistenceStatus.value = 'saving'
          persistenceError.value = false
          let ok = false
          try {
            ok = await saver.save(key, patch)
          } catch {
            ok = false
          }
          if (disposed) return { ok: false, reason: 'owner-disposed' }
          if (!ok) {
            failedPatch = mergePatches(failedPatch, patch)
            inFlightPatch = null
            persistenceStatus.value = 'error'
            persistenceError.value = true
            return { ok: false, reason: 'save-failed' }
          }
          inFlightPatch = null
          failedPatch = null
        }
        if (disposed) return { ok: false, reason: 'owner-disposed' }
        persistenceStatus.value = 'idle'
        return { ok: true }
      } catch {
        if (disposed) return { ok: false, reason: 'owner-disposed' }
        if (inFlightPatch !== null) failedPatch = mergePatches(failedPatch, inFlightPatch)
        persistenceStatus.value = 'error'
        persistenceError.value = true
        return { ok: false, reason: 'save-failed' }
      }
    }

    void drain().then(finish, () => {
      if (disposed) {
        finish({ ok: false, reason: 'owner-disposed' })
        return
      }
      if (inFlightPatch !== null) failedPatch = mergePatches(failedPatch, inFlightPatch)
      persistenceStatus.value = 'error'
      persistenceError.value = true
      finish({ ok: false, reason: 'save-failed' })
    })
    return trackedFlush
  }

  function queuePersistence(patch: WorkspaceLayoutPatch): void {
    if (!canPersist || surfaceKey === null || persistence === null || disposed || activeExitLease !== null) return
    pendingPatch = mergePatches(failedPatch, mergePatches(pendingPatch, patch))
    failedPatch = null
    persistenceStatus.value = 'saving'
    persistenceError.value = false
    void flushPersistence()
  }

  function retryPersistence(): void {
    if (failedPatch === null || disposed || activeExitLease !== null) return
    pendingPatch = mergePatches(failedPatch, pendingPatch ?? {})
    failedPatch = null
    persistenceStatus.value = 'saving'
    persistenceError.value = false
    void flushPersistence()
  }

  async function hydrate(): Promise<void> {
    if (!canPersist || surfaceKey === null || persistence === null || disposed) return
    const key = surfaceKey
    const loader = persistence
    const token = ++hydrationToken
    let saved: WorkspaceLayoutPreference | null = null
    try {
      saved = await loader.load(key)
    } catch {
      return
    }
    if (disposed || token !== hydrationToken || saved === null) return
    if (!locallyChanged.has('leftOpen') && saved.leftOpen !== undefined) {
      preferredLeftOpen.value = saved.leftOpen
      if (rememberExplicitChoice && session !== null) session.leftOpen = saved.leftOpen
    }
    if (!locallyChanged.has('rightOpen') && saved.rightOpen !== undefined) {
      preferredRightOpen.value = saved.rightOpen
      if (rememberExplicitChoice) {
        explicitRightChoice = saved.rightOpen
        detailRightDismissed.value = !saved.rightOpen
        if (!saved.rightOpen) detailRightRequest.value = false
        if (session !== null) {
          session.explicitRightChoice = saved.rightOpen
          session.rightOpen = saved.rightOpen
        }
      }
    }
    applyEffectiveOpen()
    if (saved.leftWidthRem !== undefined) applyHydratedWidth('left', saved.leftWidthRem)
    if (saved.rightWidthRem !== undefined) applyHydratedWidth('right', saved.rightWidthRem)
  }

  function setViewportMode(mode: WorkspaceViewportMode): void {
    if (disposed) return
    viewportMode.value = mode
    applyEffectiveOpen()
  }

  function setHostWidth(widthPx: number): void {
    if (disposed || !Number.isFinite(widthPx) || widthPx <= 0) return
    hostWidthPx.value = widthPx
    rootFontSizePx.value = readRootFontSize()
    applyEffectiveOpen()
  }

  function setPanelOpen(
    side: WorkspacePanelSide,
    open: boolean,
    source: WorkspacePanelSource = 'user',
  ): void {
    if (disposed || activeExitLease !== null) return
    if (source === 'responsive') {
      applyEffectiveOpen()
      return
    }
    if (source === 'detail') {
      if (side === 'right') {
        if (open && rememberExplicitChoice && explicitRightChoice === false) {
          detailRightRequest.value = false
        } else {
          detailRightRequest.value = open
          if (open) detailRightDismissed.value = false
        }
      }
      applyEffectiveOpen()
      return
    }

    if (rememberExplicitChoice) {
      const field = side === 'left' ? 'leftOpen' : 'rightOpen'
      locallyChanged.add(field)
      if (side === 'left') {
        preferredLeftOpen.value = open
        if (session !== null) session.leftOpen = open
      } else {
        preferredRightOpen.value = open
        explicitRightChoice = open
        detailRightRequest.value = false
        detailRightDismissed.value = !open
        if (session !== null) {
          session.rightOpen = open
          session.explicitRightChoice = open
        }
      }
      queuePersistence(patchForOpen(side, open))
      applyEffectiveOpen()
      return
    }

    if (side === 'left') locallyChanged.add('leftOpen')
    else locallyChanged.add('rightOpen')

    if (isOverlayContext() && session !== null) {
      session[side === 'left' ? 'leftOpen' : 'rightOpen'] = open
    } else {
      if (side === 'left') {
        preferredLeftOpen.value = open
      } else {
        preferredRightOpen.value = open
      }
      if (session !== null) session[side === 'left' ? 'leftOpen' : 'rightOpen'] = open
      queuePersistence(patchForOpen(side, open))
    }

    if (side === 'right' && !open) {
      detailRightRequest.value = false
      detailRightDismissed.value = true
    } else if (side === 'right' && open) {
      detailRightDismissed.value = false
    }
    applyEffectiveOpen()
  }

  function setLeftOpen(open: boolean, source: WorkspacePanelSource = 'user'): void {
    setPanelOpen('left', open, source)
  }

  function setRightOpen(open: boolean, source: WorkspacePanelSource = 'user'): void {
    setPanelOpen('right', open, source)
  }

  function requestPanelOpen(side: WorkspacePanelSide): void {
    if (disposed || activeExitLease !== null) return
    if (side !== 'right') {
      setPanelOpen(side, true, 'detail')
      return
    }
    if (rememberExplicitChoice && explicitRightChoice === false) {
      detailRightRequest.value = false
      applyEffectiveOpen()
      return
    }
    detailRightRequest.value = true
    detailRightDismissed.value = false
    applyEffectiveOpen()
  }

  function releasePanelRequest(side: WorkspacePanelSide): void {
    if (disposed || activeExitLease !== null) return
    if (side === 'right') detailRightRequest.value = false
    applyEffectiveOpen()
  }

  function toggleLeft(): void {
    setLeftOpen(!leftOpen.value)
  }

  function toggleRight(): void {
    setRightOpen(!rightOpen.value)
  }

  function closePanels(): void {
    setLeftOpen(false)
    setRightOpen(false)
  }

  function widthRefFor(side: WorkspacePanelSide) {
    return side === 'left' ? leftWidthRem : rightWidthRem
  }

  function widthMaxFor(side: WorkspacePanelSide): number {
    return side === 'left' ? leftWidthMaxRem.value : rightWidthMaxRem.value
  }

  function widthMinFor(side: WorkspacePanelSide): number {
    return side === 'left' ? leftWidthMinRem.value : rightWidthMinRem.value
  }

  function beginResize(side: WorkspacePanelSide): void {
    if (disposed || activeExitLease !== null || resizeDraftStart[side] !== undefined) return
    resizeDraftStart[side] = widthRefFor(side).value
  }

  function updateWidth(side: WorkspacePanelSide, widthRem: number): void {
    if (disposed || activeExitLease !== null) return
    setWidth(side, widthRem)
  }

  function commitWidth(side: WorkspacePanelSide, widthRem?: number): void {
    if (disposed || activeExitLease !== null) return
    if (widthRem !== undefined) setWidth(side, widthRem)
    const width = widthRefFor(side).value
    delete resizeDraftStart[side]
    delete deferredHydratedWidths[side]
    locallyChanged.add(side === 'left' ? 'leftWidthRem' : 'rightWidthRem')
    if (!canPersist) return
    queuePersistence(side === 'left' ? { leftWidthRem: width } : { rightWidthRem: width })
  }

  function cancelResizeDraft(side: WorkspacePanelSide): void {
    const original = resizeDraftStart[side]
    delete resizeDraftStart[side]
    if (original !== undefined) widthRefFor(side).value = original
    applyDeferredHydratedWidth(side)
  }

  function cancelResize(side: WorkspacePanelSide): void {
    if (disposed || activeExitLease !== null) return
    cancelResizeDraft(side)
  }

  function isValidExitAttemptId(attemptId: unknown): attemptId is string {
    return typeof attemptId === 'string' &&
      attemptId.length > 0 &&
      attemptId.trim().length > 0 &&
      attemptId.trim() === attemptId &&
      attemptId.length <= 128
  }

  function exitFailure(code: WorkspacePanelExitFailureCode): WorkspacePanelExitResult {
    return { ok: false, code }
  }

  function finishFailedExitPreparation(
    lease: WorkspacePanelExitLease,
    code: WorkspacePanelExitFailureCode,
  ): WorkspacePanelExitResult {
    retiredExitAttemptIds.add(lease.attemptId)
    if (activeExitLease === lease) activeExitLease = null
    return exitFailure(code)
  }

  async function completeExitPreparation(
    lease: WorkspacePanelExitLease,
  ): Promise<WorkspacePanelExitResult> {
    if (disposed) return exitFailure('EXIT_OWNER_DISPOSED')
    if (failedPatch !== null) {
      return finishFailedExitPreparation(lease, 'WORKSPACE_SAVE_FAILED')
    }

    const acceptedFlush = activePersistenceFlush
    if (acceptedFlush !== null) {
      const flushResult = await Promise.race([
        acceptedFlush,
        lease.abortPromise.then(() => null),
      ])
      if (disposed) return exitFailure('EXIT_OWNER_DISPOSED')
      if (activeExitLease !== lease || flushResult === null) {
        return exitFailure('EXIT_PREPARE_CANCELLED')
      }
      if (!flushResult.ok) {
        return finishFailedExitPreparation(lease, 'WORKSPACE_SAVE_FAILED')
      }
    }

    if (disposed) return exitFailure('EXIT_OWNER_DISPOSED')
    if (activeExitLease !== lease) return exitFailure('EXIT_PREPARE_CANCELLED')
    if (failedPatch !== null || pendingPatch !== null || activePersistenceFlush !== null) {
      return finishFailedExitPreparation(lease, 'WORKSPACE_SAVE_FAILED')
    }

    lease.phase = 'ready'
    return { ok: true }
  }

  function prepareExit(attemptId: string): Promise<WorkspacePanelExitResult> {
    if (!isValidExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (disposed) return Promise.resolve(exitFailure('EXIT_OWNER_DISPOSED'))
    if (retiredExitAttemptIds.has(attemptId)) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }

    if (activeExitLease !== null) {
      if (activeExitLease.attemptId === attemptId && activeExitLease.preparePromise !== undefined) {
        return activeExitLease.preparePromise
      }
      return Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
    }

    let resolveAbort!: () => void
    const abortPromise = new Promise<void>((resolve) => {
      resolveAbort = resolve
    })
    const lease: WorkspacePanelExitLease = {
      attemptId,
      phase: 'preparing',
      abortPromise,
      resolveAbort,
    }
    activeExitLease = lease
    const preparation = completeExitPreparation(lease)
    lease.preparePromise = preparation
    return preparation
  }

  function abortExit(attemptId: string): WorkspacePanelExitResult {
    if (!isValidExitAttemptId(attemptId)) return exitFailure('INVALID_EXIT_ATTEMPT')
    if (disposed) return exitFailure('EXIT_OWNER_DISPOSED')
    if (retiredExitAttemptIds.has(attemptId)) return exitFailure('STALE_EXIT_ATTEMPT')

    const lease = activeExitLease
    if (lease === null) return exitFailure('EXIT_NOT_PREPARED')
    if (lease.attemptId !== attemptId) return exitFailure('EXIT_ATTEMPT_BUSY')
    if (lease.phase === 'committing' || lease.phase === 'committed') {
      return exitFailure('EXIT_COMMIT_IN_PROGRESS')
    }

    activeExitLease = null
    retiredExitAttemptIds.add(attemptId)
    lease.resolveAbort()
    return { ok: true }
  }

  function commitExit(attemptId: string): Promise<WorkspacePanelExitResult> {
    if (!isValidExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (disposed) return Promise.resolve(exitFailure('EXIT_OWNER_DISPOSED'))
    if (retiredExitAttemptIds.has(attemptId)) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }

    const lease = activeExitLease
    if (lease === null) return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
    if (lease.attemptId !== attemptId) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }
    if (lease.phase === 'preparing') {
      return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
    }
    if (lease.phase === 'committing' || lease.phase === 'committed') {
      return lease.commitPromise ?? Promise.resolve(exitFailure('EXIT_COMMIT_IN_PROGRESS'))
    }

    lease.phase = 'committing'
    const commit = Promise.resolve().then(() => {
      if (disposed) return exitFailure('EXIT_OWNER_DISPOSED')
      if (activeExitLease !== lease) return exitFailure('EXIT_PREPARE_CANCELLED')
      lease.phase = 'committed'
      return { ok: true } as const
    })
    lease.commitPromise = commit
    return commit
  }

  onMounted(() => {
    void hydrate()
  })

  onBeforeUnmount(() => {
    disposed = true
    hydrationToken += 1
    cancelResizeDraft('left')
    cancelResizeDraft('right')
  })

  return {
    leftOpen,
    rightOpen,
    leftWidthRem,
    rightWidthRem,
    leftWidthMinRem,
    rightWidthMinRem,
    leftWidthMaxRem,
    rightWidthMaxRem,
    viewportMode,
    hostWidthPx,
    layoutPressure,
    persistenceStatus,
    persistenceError,
    setViewportMode,
    setHostWidth,
    setLeftOpen,
    setRightOpen,
    requestPanelOpen,
    releasePanelRequest,
    toggleLeft,
    toggleRight,
    closePanels,
    beginResize,
    updateWidth,
    commitWidth,
    cancelResize,
    retryPersistence,
    prepareExit,
    abortExit,
    commitExit,
  }
}
