import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import {
  isNavigationFailure,
  NavigationFailureType,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
} from 'vue-router'
import type {
  WorkspaceStartPageControllerApi,
  WorkspaceStartPageProjection,
} from './useWorkspaceStartPage'

export type WorkspaceStartNavigationErrorCode =
  | 'INVALID_ACTION'
  | 'ACTION_PENDING'
  | 'TARGET_UNAVAILABLE'
  | 'NAVIGATION_FAILED'
  | 'NAVIGATION_CANCELLED'

export interface UseWorkspaceStartNavigationInput {
  readonly router: Router
  readonly projection: Readonly<Ref<WorkspaceStartPageProjection>>
  readonly controller: WorkspaceStartPageControllerApi
}

export interface WorkspaceStartNavigationApi {
  readonly activeStartTabId: ComputedRef<string | null>
  /** The current tab's last successful route fullPath, or null for its start page. */
  readonly committedTarget: ComputedRef<string | null>
  readonly pending: ComputedRef<boolean>
  /** True only when the confirmed active start tab's committed target is the actual route. */
  readonly routeReady: ComputedRef<boolean>
  readonly errorCode: ComputedRef<WorkspaceStartNavigationErrorCode | null>
  enterCategory(expectedTabId: string, categoryId: string, tagCanonical: string | null): Promise<boolean>
  search(expectedTabId: string, rawQuery: string): Promise<boolean>
  openFavorites(expectedTabId: string): Promise<boolean>
  openLibrary(expectedTabId: string): Promise<boolean>
  showStartPage(expectedTabId: string): boolean
  dispose(): void
}

interface PreparedTarget {
  readonly location: RouteLocationRaw
  readonly fullPath: string
}

interface TabNavigationState {
  target: PreparedTarget | null
  pending: NavigationOperation | null
  errorCode: WorkspaceStartNavigationErrorCode | null
}

interface NavigationOperation {
  readonly tabId: string
  readonly state: TabNavigationState
  readonly target: PreparedTarget
  cancelled: boolean
}

/** Owns renderer-only navigation goals for currently confirmed start-page tabs. */
export function useWorkspaceStartNavigation({
  router,
  projection,
  controller,
}: UseWorkspaceStartNavigationInput): WorkspaceStartNavigationApi {
  const states = shallowReactive(new Map<string, TabNavigationState>())
  const operations = new Set<NavigationOperation>()
  const disposed = shallowRef(false)
  let previousActiveTabId: string | null | undefined
  let stopWatching: () => void = () => undefined
  let removeFinalGuard: (() => void) | null = null

  function createTabState(): TabNavigationState {
    return shallowReactive<TabNavigationState>({ target: null, pending: null, errorCode: null })
  }

  const activeStartTabId = computed<string | null>(() => {
    if (disposed.value) return null
    const current = projection.value
    if (current.activeSurfaceStatus !== 'confirmed') return null
    const active = current.tabs.find((tab) => tab.id === current.activeTabId)
    if (active?.kind !== 'start-page' || controller.activeStartTabId.value !== active.id) return null
    return active.id
  })

  function isCurrentOperation(operation: NavigationOperation): boolean {
    return !disposed.value &&
      !operation.cancelled &&
      states.get(operation.tabId) === operation.state &&
      operation.state.pending === operation &&
      activeStartTabId.value === operation.tabId
  }

  function finalNavigationGuard(to: RouteLocationNormalized): boolean {
    const matching = Array.from(operations)
      .filter((operation) => operation.target.fullPath === to.fullPath)
    if (matching.length === 0) return true
    return matching.some(isCurrentOperation)
  }

  function moveFinalGuardToTail(): void {
    removeFinalGuard?.()
    removeFinalGuard = router.beforeResolve(finalNavigationGuard)
  }

  function removeFinalGuardWhenIdle(): void {
    if (operations.size !== 0 || removeFinalGuard === null) return
    const remove = removeFinalGuard
    removeFinalGuard = null
    remove()
  }

  function cancelPending(state: TabNavigationState): void {
    const operation = state.pending
    if (operation === null) return
    operation.cancelled = true
    state.pending = null
    state.errorCode = 'NAVIGATION_CANCELLED'
  }

  function reconcileProjection(): void {
    if (disposed.value) return

    const presentStartTabs = new Set(
      projection.value.tabs
        .filter((tab) => tab.kind === 'start-page')
        .map((tab) => tab.id),
    )
    for (const [tabId, state] of states) {
      if (!presentStartTabs.has(tabId)) {
        cancelPending(state)
        states.delete(tabId)
      }
    }
    for (const tabId of presentStartTabs) {
      if (!states.has(tabId)) states.set(tabId, createTabState())
    }

    const activeTabId = activeStartTabId.value
    for (const [tabId, state] of states) {
      if (tabId !== activeTabId) cancelPending(state)
    }

    const activeChanged = previousActiveTabId !== activeTabId
    previousActiveTabId = activeTabId
    if (activeChanged && activeTabId !== null) {
      const state = states.get(activeTabId)
      if (state?.target !== null && state?.target !== undefined) {
        void beginNavigation(activeTabId, state, state.target)
      }
    }
  }

  const currentState = computed<TabNavigationState | null>(() => {
    const tabId = activeStartTabId.value
    return tabId === null ? null : states.get(tabId) ?? null
  })

  const committedTarget = computed<string | null>(() => currentState.value?.target?.fullPath ?? null)
  const pending = computed<boolean>(() => currentState.value?.pending !== null && currentState.value?.pending !== undefined)
  const routeReady = computed<boolean>(() => {
    const state = currentState.value
    if (state === null || state.target === null || state.pending !== null) return false
    const route = router.currentRoute.value
    return route.matched.length > 0 && route.fullPath === state.target.fullPath
  })
  const errorCode = computed<WorkspaceStartNavigationErrorCode | null>(() => currentState.value?.errorCode ?? null)

  function activeStateFor(expectedTabId: string): TabNavigationState | null {
    if (typeof expectedTabId !== 'string' || expectedTabId !== activeStartTabId.value) return null
    return states.get(expectedTabId) ?? null
  }

  function rejectAction(
    state: TabNavigationState,
    code: WorkspaceStartNavigationErrorCode,
  ): false {
    state.errorCode = code
    return false
  }

  function prepareTarget(location: RouteLocationRaw): PreparedTarget | null {
    if (
      typeof location !== 'object' ||
      location === null ||
      !('name' in location) ||
      typeof location.name !== 'string'
    ) return null

    const resolved = router.resolve(location)
    if (resolved.name === null || resolved.name === 'home' || resolved.matched.length === 0) return null
    return { location, fullPath: resolved.fullPath }
  }

  function finishSuccess(operation: NavigationOperation): boolean {
    if (!isCurrentOperation(operation)) return false
    if (router.currentRoute.value.fullPath !== operation.target.fullPath) {
      return finishFailure(operation, 'NAVIGATION_FAILED')
    }
    operation.state.target = operation.target
    operation.state.pending = null
    operation.state.errorCode = null
    return true
  }

  function finishFailure(
    operation: NavigationOperation,
    code: WorkspaceStartNavigationErrorCode,
  ): false {
    if (!disposed.value && operation.state.pending === operation) {
      operation.state.pending = null
      operation.state.errorCode = code
    }
    return false
  }

  function classifyNavigationFailure(reason: unknown): WorkspaceStartNavigationErrorCode {
    if (
      isNavigationFailure(reason, NavigationFailureType.aborted) ||
      isNavigationFailure(reason, NavigationFailureType.cancelled)
    ) return 'NAVIGATION_CANCELLED'
    return 'NAVIGATION_FAILED'
  }

  async function beginNavigation(
    tabId: string,
    state: TabNavigationState,
    target: PreparedTarget,
  ): Promise<boolean> {
    if (disposed.value || states.get(tabId) !== state || activeStartTabId.value !== tabId) return false
    if (state.pending !== null) return rejectAction(state, 'ACTION_PENDING')

    const operation: NavigationOperation = { tabId, state, target, cancelled: false }
    state.pending = operation
    state.errorCode = null
    operations.add(operation)

    try {
      moveFinalGuardToTail()
    } catch {
      finishFailure(operation, 'NAVIGATION_FAILED')
      operations.delete(operation)
      removeFinalGuardWhenIdle()
      return false
    }

    try {
      const result = await router.replace(target.location)
      if (isNavigationFailure(result)) {
        if (
          isNavigationFailure(result, NavigationFailureType.duplicated) &&
          isCurrentOperation(operation) &&
          router.currentRoute.value.fullPath === target.fullPath
        ) return finishSuccess(operation)
        return finishFailure(operation, classifyNavigationFailure(result))
      }
      if (!isCurrentOperation(operation)) return false
      return finishSuccess(operation)
    } catch (error) {
      if (
        isNavigationFailure(error, NavigationFailureType.duplicated) &&
        isCurrentOperation(operation) &&
        router.currentRoute.value.fullPath === target.fullPath
      ) return finishSuccess(operation)
      return finishFailure(operation, classifyNavigationFailure(error))
    } finally {
      operations.delete(operation)
      removeFinalGuardWhenIdle()
    }
  }

  async function navigateFromAction(
    expectedTabId: string,
    getLocation: () => RouteLocationRaw | null,
  ): Promise<boolean> {
    const state = activeStateFor(expectedTabId)
    if (state === null) return false
    if (state.pending !== null) return rejectAction(state, 'ACTION_PENDING')

    let location: RouteLocationRaw | null
    try {
      location = getLocation()
    } catch {
      return rejectAction(state, 'INVALID_ACTION')
    }
    if (location === null) return rejectAction(state, 'INVALID_ACTION')

    let target: PreparedTarget | null
    try {
      target = prepareTarget(location)
    } catch {
      return rejectAction(state, 'TARGET_UNAVAILABLE')
    }
    if (target === null) return rejectAction(state, 'TARGET_UNAVAILABLE')
    return beginNavigation(expectedTabId, state, target)
  }

  function enterCategory(
    expectedTabId: string,
    categoryId: string,
    tagCanonical: string | null,
  ): Promise<boolean> {
    return navigateFromAction(expectedTabId, () =>
      controller.getEnterLocation(expectedTabId, categoryId, tagCanonical),
    )
  }

  function search(expectedTabId: string, rawQuery: string): Promise<boolean> {
    return navigateFromAction(expectedTabId, () => controller.getSearchLocation(expectedTabId, rawQuery))
  }

  function openFavorites(expectedTabId: string): Promise<boolean> {
    return navigateFromAction(expectedTabId, () => ({ name: 'favorites' }))
  }

  function openLibrary(expectedTabId: string): Promise<boolean> {
    return navigateFromAction(expectedTabId, () => ({ name: 'resource-library' }))
  }

  function showStartPage(expectedTabId: string): boolean {
    const state = activeStateFor(expectedTabId)
    if (state === null) return false
    cancelPending(state)
    state.target = null
    state.errorCode = null
    return true
  }

  function dispose(): void {
    if (disposed.value) return
    disposed.value = true
    stopWatching()
    for (const state of states.values()) cancelPending(state)
    states.clear()
    previousActiveTabId = null
    removeFinalGuardWhenIdle()
  }

  stopWatching = watch(
    [() => projection.value, () => controller.activeStartTabId.value],
    reconcileProjection,
    { deep: true, flush: 'sync', immediate: true },
  )

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    activeStartTabId,
    committedTarget,
    pending,
    routeReady,
    errorCode,
    enterCategory,
    search,
    openFavorites,
    openLibrary,
    showStartPage,
    dispose,
  }
}
