import {
  computed,
  getCurrentScope,
  inject,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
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
  captureChildRoute(expectedTabId: string): WorkspaceStartRouteCapture | null
  isChildRouteCaptureCurrent(expectedTabId: string, capture: WorkspaceStartRouteCapture | null): boolean
  navigateChildRoute(
    expectedTabId: string,
    capture: WorkspaceStartRouteCapture | null,
    location: RouteLocationRaw,
    method: WorkspaceStartRouteNavigationMethod,
  ): Promise<boolean>
  showStartPage(expectedTabId: string): boolean
  dispose(): void
}

export type WorkspaceStartRouteNavigationMethod = 'push' | 'replace'

export interface WorkspaceStartRouteCapture {
  readonly tabId: string
  readonly fullPath: string
  readonly epoch: number
  readonly stateIdentity: object
}

export interface WorkspaceStartRouteNavigationScope {
  capture(): WorkspaceStartRouteCapture | null
  isCurrent(capture: WorkspaceStartRouteCapture | null): boolean
  navigate(
    method: WorkspaceStartRouteNavigationMethod,
    location: RouteLocationRaw,
    capture: WorkspaceStartRouteCapture | null,
  ): Promise<boolean>
}

export interface WorkspaceStartRouteNavigationClient extends WorkspaceStartRouteNavigationScope {
  push(location: RouteLocationRaw, capture?: WorkspaceStartRouteCapture | null): Promise<boolean>
  replace(location: RouteLocationRaw, capture?: WorkspaceStartRouteCapture | null): Promise<boolean>
}

export const WorkspaceStartRouteNavigationKey: InjectionKey<WorkspaceStartRouteNavigationScope> =
  Symbol('WorkspaceStartRouteNavigation')

interface PreparedTarget {
  readonly location: RouteLocationRaw
  readonly fullPath: string
}

interface TabNavigationState {
  target: PreparedTarget | null
  replayTarget: PreparedTarget | null
  pending: NavigationOperation | null
  errorCode: WorkspaceStartNavigationErrorCode | null
}

interface NavigationOperation {
  readonly tabId: string
  readonly state: TabNavigationState
  readonly target: PreparedTarget
  readonly replayTarget: PreparedTarget
  readonly kind: 'start' | 'retab' | 'child'
  readonly method: WorkspaceStartRouteNavigationMethod
  readonly fromFullPath: string | null
  cancelled: boolean
  completed: boolean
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
  let routeCaptureEpoch = 0
  let stopWatching: () => void = () => undefined
  let removeFinalGuard: (() => void) | null = null
  const removeChildCommitHook = router.afterEach((to, from, failure) => {
    if (failure) return
    for (const operation of operations) {
      if (
        operation.kind !== 'child'
        || operation.fromFullPath !== from.fullPath
        || operation.target.fullPath !== to.fullPath
        || !isCurrentOperation(operation)
      ) continue
      finishSuccess(operation)
      break
    }
  })

  function createTabState(): TabNavigationState {
    return shallowReactive<TabNavigationState>({ target: null, replayTarget: null, pending: null, errorCode: null })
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
    if (activeChanged) routeCaptureEpoch += 1
    previousActiveTabId = activeTabId
    if (activeChanged && activeTabId !== null) {
      const state = states.get(activeTabId)
      if (state) {
        const replayTarget = state.replayTarget ?? state.target
        if (replayTarget !== null) {
          void beginNavigation(activeTabId, state, replayTarget, { kind: 'retab', replayTarget })
        }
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
    if (state === null || state.target === null) return false
    const route = router.currentRoute.value
    if (route.matched.length === 0 || route.fullPath !== state.target.fullPath) return false
    if (state.pending === null) return true
    return state.pending.kind === 'child' && state.pending.fromFullPath === route.fullPath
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

  function prepareReplayTarget(target: PreparedTarget): PreparedTarget {
    let resolved: ReturnType<Router['resolve']>
    try {
      resolved = router.resolve(target.location)
    } catch {
      return target
    }
    if (resolved.query.action !== 'open') return target

    const query = { ...resolved.query }
    delete query.action
    const location: RouteLocationRaw = resolved.name !== null
      ? { name: resolved.name, params: { ...resolved.params }, query, hash: resolved.hash }
      : { path: resolved.path, query, hash: resolved.hash }
    try {
      const replayResolved = router.resolve(location)
      if (replayResolved.name === null || replayResolved.matched.length === 0) return target
      return { location, fullPath: replayResolved.fullPath }
    } catch {
      return target
    }
  }

  function finishSuccess(operation: NavigationOperation): boolean {
    if (operation.completed) {
      return !disposed.value
        && activeStartTabId.value === operation.tabId
        && router.currentRoute.value.fullPath === operation.target.fullPath
    }
    if (!isCurrentOperation(operation)) return false
    if (router.currentRoute.value.fullPath !== operation.target.fullPath) {
      return finishFailure(operation, 'NAVIGATION_FAILED')
    }
    operation.completed = true
    routeCaptureEpoch += 1
    operation.state.target = operation.target
    operation.state.replayTarget = operation.replayTarget
    operation.state.pending = null
    operation.state.errorCode = null
    return true
  }

  function finishFailure(
    operation: NavigationOperation,
    code: WorkspaceStartNavigationErrorCode,
  ): false {
    if (!operation.completed && !disposed.value && operation.state.pending === operation) {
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
    options: {
      readonly kind?: NavigationOperation['kind']
      readonly method?: WorkspaceStartRouteNavigationMethod
      readonly replayTarget?: PreparedTarget
      readonly fromFullPath?: string | null
    } = {},
  ): Promise<boolean> {
    if (disposed.value || states.get(tabId) !== state || activeStartTabId.value !== tabId) return false
    if (state.pending !== null) return rejectAction(state, 'ACTION_PENDING')

    const operation: NavigationOperation = {
      tabId,
      state,
      target,
      replayTarget: options.replayTarget ?? target,
      kind: options.kind ?? 'start',
      method: options.method ?? 'replace',
      fromFullPath: options.fromFullPath ?? null,
      cancelled: false,
      completed: false,
    }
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
      const result = operation.method === 'push'
        ? await router.push(target.location)
        : await router.replace(target.location)
      if (isNavigationFailure(result)) {
        if (
          isNavigationFailure(result, NavigationFailureType.duplicated) &&
          isCurrentOperation(operation) &&
          router.currentRoute.value.fullPath === target.fullPath
        ) return finishSuccess(operation)
        return finishFailure(operation, classifyNavigationFailure(result))
      }
      if (operation.completed) return finishSuccess(operation)
      if (!isCurrentOperation(operation)) return false
      return finishSuccess(operation)
    } catch (error) {
      if (
        isNavigationFailure(error, NavigationFailureType.duplicated) &&
        isCurrentOperation(operation) &&
        router.currentRoute.value.fullPath === target.fullPath
      ) return finishSuccess(operation)
      if (operation.completed) return finishSuccess(operation)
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

  function captureChildRoute(expectedTabId: string): WorkspaceStartRouteCapture | null {
    const state = activeStateFor(expectedTabId)
    const route = router.currentRoute.value
    if (
      state === null
      || state.target === null
      || state.pending !== null
      || route.matched.length === 0
      || route.fullPath !== state.target.fullPath
    ) return null
    return Object.freeze({
      tabId: expectedTabId,
      fullPath: route.fullPath,
      epoch: routeCaptureEpoch,
      stateIdentity: state,
    })
  }

  function isChildRouteCaptureCurrent(
    expectedTabId: string,
    capture: WorkspaceStartRouteCapture | null,
  ): boolean {
    if (
      capture === null
      || typeof capture !== 'object'
      || capture.tabId !== expectedTabId
      || capture.epoch !== routeCaptureEpoch
      || typeof capture.fullPath !== 'string'
    ) return false
    const state = activeStateFor(expectedTabId)
    const route = router.currentRoute.value
    return state !== null
      && state === capture.stateIdentity
      && state.target !== null
      && state.pending === null
      && state.target.fullPath === capture.fullPath
      && route.matched.length > 0
      && route.fullPath === capture.fullPath
  }

  function navigateChildRoute(
    expectedTabId: string,
    capture: WorkspaceStartRouteCapture | null,
    location: RouteLocationRaw,
    method: WorkspaceStartRouteNavigationMethod,
  ): Promise<boolean> {
    if (!isChildRouteCaptureCurrent(expectedTabId, capture) || capture === null) return Promise.resolve(false)
    const state = states.get(expectedTabId)
    if (!state || state.pending !== null) return Promise.resolve(false)

    let target: PreparedTarget | null
    try {
      target = prepareTarget(location)
    } catch {
      return Promise.resolve(rejectAction(state, 'TARGET_UNAVAILABLE'))
    }
    if (target === null) return Promise.resolve(rejectAction(state, 'TARGET_UNAVAILABLE'))
    if (target.fullPath === capture.fullPath) return Promise.resolve(true)

    return beginNavigation(expectedTabId, state, target, {
      kind: 'child',
      method,
      replayTarget: prepareReplayTarget(target),
      fromFullPath: capture.fullPath,
    })
  }

  function showStartPage(expectedTabId: string): boolean {
    const state = activeStateFor(expectedTabId)
    if (state === null) return false
    cancelPending(state)
    routeCaptureEpoch += 1
    state.target = null
    state.replayTarget = null
    state.errorCode = null
    return true
  }

  function dispose(): void {
    if (disposed.value) return
    disposed.value = true
    stopWatching()
    removeChildCommitHook()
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
    captureChildRoute,
    isChildRouteCaptureCurrent,
    navigateChildRoute,
    showStartPage,
    dispose,
  }
}

/** Uses the active start-tab owner when provided and otherwise preserves ordinary Router navigation. */
export function useWorkspaceStartRouteNavigation(fallbackRouter?: Router): WorkspaceStartRouteNavigationClient {
  const scope = inject(WorkspaceStartRouteNavigationKey, null)

  function capture(): WorkspaceStartRouteCapture | null {
    return scope?.capture() ?? null
  }

  function isCurrent(currentCapture: WorkspaceStartRouteCapture | null): boolean {
    return scope === null || scope.isCurrent(currentCapture)
  }

  async function navigate(
    method: WorkspaceStartRouteNavigationMethod,
    location: RouteLocationRaw,
    currentCapture?: WorkspaceStartRouteCapture | null,
  ): Promise<boolean> {
    if (scope !== null) {
      return scope.navigate(method, location, currentCapture === undefined ? scope.capture() : currentCapture)
    }
    if (!fallbackRouter) return false
    try {
      const result = method === 'push'
        ? await fallbackRouter.push(location)
        : await fallbackRouter.replace(location)
      return !isNavigationFailure(result)
    } catch {
      return false
    }
  }

  return {
    capture,
    isCurrent,
    navigate: (method, location, currentCapture) => navigate(method, location, currentCapture),
    push: (location, currentCapture) => navigate('push', location, currentCapture),
    replace: (location, currentCapture) => navigate('replace', location, currentCapture),
  }
}
