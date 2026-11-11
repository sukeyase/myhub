import { flushPromises } from '@vue/test-utils'
import { defineComponent, effectScope, ref, type EffectScope, type Ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from 'vue-router'
import {
  useWorkspaceStartNavigation,
  type WorkspaceStartNavigationApi,
} from '../composables/useWorkspaceStartNavigation'
import {
  useWorkspaceStartPage,
  type WorkspaceStartPageCategory,
  type WorkspaceStartPageControllerApi,
  type WorkspaceStartPageProjection,
  type WorkspaceStartPageTab,
} from '../composables/useWorkspaceStartPage'
import type { CategoryEnvelope, CategoryTagFacet, CategoryTagFacetsResult } from '../types/category'

type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>
type FacetInput = { categoryId: string }
type FacetLoader = (input: FacetInput) => Promise<FacetResponse>

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
}

interface FixtureOptions {
  readonly tabs?: readonly WorkspaceStartPageTab[]
  readonly activeTabId?: string
  readonly activeSurfaceStatus?: WorkspaceStartPageProjection['activeSurfaceStatus']
  readonly categories?: readonly WorkspaceStartPageCategory[]
  readonly loader?: FacetLoader
  readonly omitGamesRoute?: boolean
}

interface Fixture {
  readonly apiCalls: FacetInput[]
  readonly categories: Ref<readonly WorkspaceStartPageCategory[]>
  readonly controller: WorkspaceStartPageControllerApi
  readonly navigation: WorkspaceStartNavigationApi
  readonly projection: Ref<WorkspaceStartPageProjection>
  readonly router: Router
  readonly scope: EffectScope
}

interface SyntheticElectronApi {
  categoryTagFacets(input: FacetInput): Promise<FacetResponse>
}

const fixtures: Fixture[] = []
const deferreds: Deferred<void>[] = []
const externalGuardRemovers: Array<() => void> = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let capturedElectronApiDescriptor = false

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return {
    promise,
    get settled() { return settled },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

function makeResponse(categoryId: string, facets: CategoryTagFacet[] = []): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

function makeTab(id: string, kind: WorkspaceStartPageTab['kind']): WorkspaceStartPageTab {
  return { id, kind }
}

function makeCategory(id: string): WorkspaceStartPageCategory {
  return { id, label: id, icon: 'category' }
}

function makeProjection(
  tabs: readonly WorkspaceStartPageTab[],
  activeTabId: string,
  activeSurfaceStatus: WorkspaceStartPageProjection['activeSurfaceStatus'] = 'confirmed',
): WorkspaceStartPageProjection {
  return { activeTabId, activeSurfaceStatus, tabs }
}

function installElectronApi(api: SyntheticElectronApi): void {
  if (!capturedElectronApiDescriptor) {
    originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    capturedElectronApiDescriptor = true
  }

  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (current && !current.configurable) {
    if (!('value' in current) || !current.writable) {
      throw new Error('The owned synthetic electronAPI cannot replace the current property')
    }
    Object.defineProperty(window, 'electronAPI', { value: api })
    return
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: current?.enumerable ?? true,
    writable: true,
    value: api,
  })
}

function restoreElectronApiDescriptor(): void {
  if (!capturedElectronApiDescriptor) return
  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  originalElectronApiDescriptor = undefined
  capturedElectronApiDescriptor = false
}

function makeRouter(omitGamesRoute: boolean): Router {
  const view = defineComponent({ name: 'OwnedNavigationTestPage', setup: () => () => null })
  const routes: RouteRecordRaw[] = [
    { path: '/', name: 'home', component: view },
    { path: '/software', name: 'software', component: view },
    { path: '/category-center', name: 'category-center', component: view },
    { path: '/category/:categoryId', name: 'category-detail', component: view },
    { path: '/search', name: 'search', component: view },
    { path: '/favorites', name: 'favorites', component: view },
    { path: '/resource-library', name: 'resource-library', component: view },
  ]
  if (!omitGamesRoute) routes.push({ path: '/games', name: 'games', component: view })
  return createRouter({ history: createMemoryHistory(), routes })
}

async function makeFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const defaultTabs = [makeTab('start-a', 'start-page')]
  const tabs = options.tabs ?? defaultTabs
  const activeTabId = options.activeTabId ?? tabs[0]?.id ?? 'missing-tab'
  const router = makeRouter(options.omitGamesRoute === true)
  await router.push({ name: 'home' })

  const apiCalls: FacetInput[] = []
  const loader = options.loader ?? (async ({ categoryId }) => makeResponse(categoryId))
  installElectronApi({
    categoryTagFacets(input) {
      apiCalls.push(input)
      return loader(input)
    },
  })

  const projection = ref<WorkspaceStartPageProjection>(
    makeProjection(tabs, activeTabId, options.activeSurfaceStatus),
  )
  const categories = ref<readonly WorkspaceStartPageCategory[]>(
    options.categories ?? [makeCategory('games'), makeCategory('software'), makeCategory('custom-1760000000000-abcdef12')],
  )
  const scope = effectScope()
  const owned = scope.run(() => {
    const controller = useWorkspaceStartPage({ projection, categories })
    const navigation = useWorkspaceStartNavigation({ router, projection, controller })
    return { controller, navigation }
  })
  if (owned === undefined) {
    scope.stop()
    throw new Error('The owned effect scope did not create navigation owners')
  }

  const fixture = { apiCalls, categories, controller: owned.controller, navigation: owned.navigation, projection, router, scope }
  fixtures.push(fixture)
  return fixture
}

function setProjection(
  fixture: Fixture,
  patch: Partial<WorkspaceStartPageProjection>,
): void {
  fixture.projection.value = { ...fixture.projection.value, ...patch }
}

function addExternalBeforeEachGuard(router: Router, guard: Parameters<Router['beforeEach']>[0]): void {
  externalGuardRemovers.push(router.beforeEach(guard))
}

async function drainPromiseJobs(): Promise<void> {
  await flushPromises()
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
  await flushPromises()
}

async function expectNavigationIdle(fixture: Fixture): Promise<void> {
  await drainPromiseJobs()
  expect(fixture.navigation.pending.value).toBe(false)
}

afterEach(async () => {
  const ownedFixtures = fixtures.splice(0)
  const ownedDeferreds = deferreds.splice(0)
  for (const fixture of ownedFixtures) fixture.navigation.dispose()
  for (const fixture of ownedFixtures) fixture.controller.dispose()
  for (const pending of ownedDeferreds) {
    if (!pending.settled) pending.resolve(undefined)
  }
  await drainPromiseJobs()
  for (const remove of externalGuardRemovers.splice(0)) remove()
  for (const fixture of ownedFixtures) fixture.scope.stop()
  restoreElectronApiDescriptor()
})

describe('useWorkspaceStartNavigation', () => {
  it('routes only a valid category intent from the confirmed active start tab', async () => {
    const fixture = await makeFixture({
      tabs: [
        makeTab('home', 'home'),
        makeTab('browser', 'browser-view'),
        makeTab('folder', 'folder-route'),
        makeTab('start-a', 'start-page'),
        makeTab('start-b', 'start-page'),
      ],
      activeTabId: 'start-a',
    })

    for (const tabId of ['home', 'browser', 'folder']) {
      expect(await fixture.navigation.openFavorites(tabId)).toBe(false)
    }
    expect(await fixture.navigation.enterCategory('start-a', 'games', null)).toBe(false)
    expect(fixture.navigation.errorCode.value).toBe('INVALID_ACTION')
    expect(fixture.router.currentRoute.value.name).toBe('home')

    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    expect(await fixture.navigation.enterCategory('start-b', 'games', null)).toBe(false)
    expect(await fixture.navigation.enterCategory('start-a', 'missing-category', null)).toBe(false)
    setProjection(fixture, { activeSurfaceStatus: 'pending' })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(false)
    setProjection(fixture, { activeSurfaceStatus: 'unknown' })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(false)
    setProjection(fixture, { activeSurfaceStatus: 'confirmed' })
    expect(fixture.router.currentRoute.value.name).toBe('home')

    expect(await fixture.navigation.enterCategory('start-a', 'games', null)).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('games')
    expect(fixture.navigation.routeReady.value).toBe(true)
    expect(fixture.projection.value.activeTabId).toBe('start-a')

    expect(fixture.controller.selectCategory('start-a', 'custom-1760000000000-abcdef12')).toBe(true)
    expect(await fixture.navigation.enterCategory('start-a', 'custom-1760000000000-abcdef12', null)).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('category-detail')
    expect(fixture.router.currentRoute.value.params.categoryId).toBe('custom-1760000000000-abcdef12')
    expect(fixture.projection.value.activeTabId).toBe('start-a')
  })

  it('navigates a selected Tag with its safe display and category scope, never its canonical key', async () => {
    const fixture = await makeFixture({
      loader: async ({ categoryId }) => makeResponse(categoryId, [
        { tagCanonical: 'private-canonical', tagDisplay: '  安全显示名  ', count: 2 },
        { tagCanonical: 'empty', tagDisplay: '不可进入', count: 0 },
      ]),
    })

    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'private-canonical')).toBe(true)
    expect(await fixture.navigation.enterCategory('start-a', 'games', 'private-canonical')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('search')
    expect(fixture.router.currentRoute.value.query.categoryIds).toBe('games')
    expect(fixture.router.currentRoute.value.query.tags).toBe('安全显示名')
    expect(fixture.router.currentRoute.value.query).not.toHaveProperty('tagCanonical')
    expect(fixture.router.currentRoute.value.fullPath).not.toContain('private-canonical')

    const committed = fixture.router.currentRoute.value.fullPath
    expect(await fixture.navigation.enterCategory('start-a', 'games', 'unavailable')).toBe(false)
    expect(await fixture.navigation.enterCategory('start-a', 'software', 'private-canonical')).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(committed)
  })

  it('trims keyword searches and opens favorites and the resource library without activating home', async () => {
    const fixture = await makeFixture()

    expect(await fixture.navigation.search('start-a', '  notebook  ')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('search')
    expect(fixture.router.currentRoute.value.query.keyword).toBe('notebook')
    const committedSearch = fixture.router.currentRoute.value.fullPath
    expect(await fixture.navigation.search('start-a', '   ')).toBe(false)
    expect(await fixture.navigation.search('start-a', 'x'.repeat(129))).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(committedSearch)
    expect(fixture.navigation.committedTarget.value).toBe(committedSearch)

    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(await fixture.navigation.openLibrary('start-a')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')
    expect(fixture.projection.value.activeTabId).toBe('start-a')
    expect(fixture.router.currentRoute.value.name).not.toBe('home')
  })

  it('keeps separate targets per tab, restores them on return, and clears only the requested target', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('home', 'home'), makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
      loader: async ({ categoryId }) => makeResponse(categoryId, [
        { tagCanonical: 'remember-this', tagDisplay: '保留选择', count: 1 },
      ]),
    })

    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    expect(await fixture.navigation.enterCategory('start-a', 'games', null)).toBe(true)
    const targetA = fixture.router.currentRoute.value.fullPath
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'remember-this')).toBe(true)
    expect(fixture.controller.setSearchQuery('start-a', 'remember this query')).toBe(true)

    setProjection(fixture, { activeTabId: 'start-b' })
    expect(fixture.navigation.activeStartTabId.value).toBe('start-b')
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(targetA)
    expect(await fixture.navigation.openFavorites('start-b')).toBe(true)
    const targetB = fixture.router.currentRoute.value.fullPath

    setProjection(fixture, { activeTabId: 'start-a' })
    await expectNavigationIdle(fixture)
    expect(fixture.router.currentRoute.value.fullPath).toBe(targetA)
    expect(fixture.navigation.committedTarget.value).toBe(targetA)
    expect(fixture.navigation.routeReady.value).toBe(true)
    expect(fixture.controller.selectedCategoryId.value).toBe('games')
    expect(fixture.controller.selectedTagCanonical.value).toBe('remember-this')

    expect(fixture.navigation.showStartPage('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(targetA)
    expect(fixture.controller.selectedCategoryId.value).toBe('games')
    expect(fixture.controller.selectedTagCanonical.value).toBe('remember-this')
    expect(fixture.controller.searchQuery.value).toBe('remember this query')

    setProjection(fixture, { activeTabId: 'start-b' })
    await expectNavigationIdle(fixture)
    expect(fixture.router.currentRoute.value.fullPath).toBe(targetB)
    expect(fixture.navigation.committedTarget.value).toBe(targetB)

    setProjection(fixture, { activeTabId: 'start-a' })
    await expectNavigationIdle(fixture)
    setProjection(fixture, {
      activeTabId: 'start-a',
      tabs: [makeTab('home', 'home'), makeTab('start-a', 'start-page')],
    })
    setProjection(fixture, {
      activeTabId: 'start-b',
      tabs: [makeTab('home', 'home'), makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
    })
    await drainPromiseJobs()
    expect(fixture.navigation.activeStartTabId.value).toBe('start-b')
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(false)
    // Blank start-page tabs have no saved target, so they leave B's favorites route unchanged.
    expect(fixture.router.currentRoute.value.fullPath).toBe(targetB)
  })

  it('cancels a late A route after the active surface changes, while allowing B to navigate', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
    })
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    deferreds.push(releaseGuard)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'favorites') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })

    const actionA = fixture.navigation.openFavorites('start-a')
    await enteredGuard.promise
    setProjection(fixture, { activeTabId: 'start-b' })
    expect(fixture.navigation.pending.value).toBe(false)
    expect(await fixture.navigation.openLibrary('start-b')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')

    releaseGuard.resolve(undefined)
    expect(await actionA).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')
    expect(fixture.navigation.committedTarget.value).toBe('/resource-library')
  })

  it('showStartPage cancels its pending route without navigating or clearing controller selection', async () => {
    const fixture = await makeFixture()
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    deferreds.push(releaseGuard)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'games') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })

    const pendingEnter = fixture.navigation.enterCategory('start-a', 'games', null)
    await enteredGuard.promise
    expect(fixture.navigation.showStartPage('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.pending.value).toBe(false)
    expect(fixture.controller.selectedCategoryId.value).toBe('games')
    releaseGuard.resolve(undefined)
    expect(await pendingEnter).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('home')
  })

  it('cancels late navigation when confirmation is lost or the tab is closed and recreated with the same ID', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('home', 'home'), makeTab('start-a', 'start-page')],
      activeTabId: 'start-a',
    })
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    deferreds.push(releaseGuard)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'favorites') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })

    const oldAction = fixture.navigation.openFavorites('start-a')
    await enteredGuard.promise
    setProjection(fixture, { activeSurfaceStatus: 'unknown' })
    expect(fixture.navigation.activeStartTabId.value).toBeNull()
    releaseGuard.resolve(undefined)
    expect(await oldAction).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('home')

    setProjection(fixture, { activeSurfaceStatus: 'confirmed' })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    const lateEntered = deferred<void>()
    const lateRelease = deferred<void>()
    deferreds.push(lateRelease)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'resource-library') return true
      lateEntered.resolve(undefined)
      await lateRelease.promise
      return true
    })
    const closingAction = fixture.navigation.openLibrary('start-a')
    await lateEntered.promise
    setProjection(fixture, { activeTabId: 'home', tabs: [makeTab('home', 'home')] })
    setProjection(fixture, { activeTabId: 'start-a', tabs: [makeTab('home', 'home'), makeTab('start-a', 'start-page')] })
    expect(fixture.navigation.committedTarget.value).toBeNull()
    lateRelease.resolve(undefined)
    expect(await closingAction).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(fixture.navigation.routeReady.value).toBe(false)
  })

  it('reports only generic failures, retains the previous target, and handles duplicate and pending actions', async () => {
    const fixture = await makeFixture()
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    const previousTarget = fixture.navigation.committedTarget.value

    const removeAbort = fixture.router.beforeResolve((to) => to.name === 'resource-library' ? false : true)
    externalGuardRemovers.push(removeAbort)
    expect(await fixture.navigation.openLibrary('start-a')).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(fixture.navigation.committedTarget.value).toBe(previousTarget)
    expect(fixture.navigation.errorCode.value).toBe('NAVIGATION_CANCELLED')
    removeAbort()

    const cancelledEntered = deferred<void>()
    const cancelledRelease = deferred<void>()
    deferreds.push(cancelledRelease)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'resource-library') return true
      cancelledEntered.resolve(undefined)
      await cancelledRelease.promise
      return true
    })
    const cancelledLibrary = fixture.navigation.openLibrary('start-a')
    await cancelledEntered.promise
    expect(await fixture.router.replace({ name: 'search' })).toBeUndefined()
    expect(fixture.router.currentRoute.value.name).toBe('search')
    cancelledRelease.resolve(undefined)
    expect(await cancelledLibrary).toBe(false)
    expect(fixture.navigation.committedTarget.value).toBe(previousTarget)
    expect(fixture.navigation.errorCode.value).toBe('NAVIGATION_CANCELLED')

    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    deferreds.push(releaseGuard)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'resource-library') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })
    const pendingLibrary = fixture.navigation.openLibrary('start-a')
    await enteredGuard.promise
    expect(await fixture.navigation.openFavorites('start-a')).toBe(false)
    expect(fixture.navigation.errorCode.value).toBe('ACTION_PENDING')
    expect(fixture.router.currentRoute.value.name).toBe('search')
    releaseGuard.resolve(undefined)
    expect(await pendingLibrary).toBe(true)
    expect(fixture.navigation.errorCode.value).toBeNull()

    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBe('/favorites')
    expect(await fixture.navigation.openLibrary('start-a')).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')
  })

  it('mediates child detail and query replacement while keeping the committed route ready', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
    })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)

    const capture = fixture.navigation.captureChildRoute('start-a')
    expect(capture).not.toBeNull()
    const entered = deferred<void>()
    const release = deferred<void>()
    deferreds.push(release)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'category-detail') return true
      entered.resolve(undefined)
      await release.promise
      return true
    })

    const detailNavigation = fixture.navigation.navigateChildRoute(
      'start-a',
      capture!,
      {
        name: 'category-detail',
        params: { categoryId: 'games' },
        query: { resourceId: 'synthetic-resource' },
        hash: '#detail',
      },
      'push',
    )
    await entered.promise
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(fixture.navigation.routeReady.value).toBe(true)
    release.resolve(undefined)
    expect(await detailNavigation).toBe(true)
    expect(fixture.router.currentRoute.value.fullPath).toBe('/category/games?resourceId=synthetic-resource#detail')
    expect(fixture.navigation.committedTarget.value).toBe(fixture.router.currentRoute.value.fullPath)
    expect(fixture.navigation.routeReady.value).toBe(true)

    const queryCapture = fixture.navigation.captureChildRoute('start-a')
    expect(queryCapture).not.toBeNull()
    expect(await fixture.navigation.navigateChildRoute(
      'start-a',
      queryCapture!,
      {
        name: 'category-detail',
        params: { categoryId: 'games' },
        query: { page: '2' },
        hash: '#detail',
      },
      'replace',
    )).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('category-detail')
    expect(fixture.router.currentRoute.value.params.categoryId).toBe('games')
    expect(fixture.router.currentRoute.value.query).toEqual({ page: '2' })
    expect(fixture.router.currentRoute.value.hash).toBe('#detail')
    expect(fixture.navigation.committedTarget.value).toBe('/category/games?page=2#detail')
  })

  it('rejects stale child captures and cancels a pending child route when its start tab changes', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
    })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    const staleCapture = fixture.navigation.captureChildRoute('start-a')
    expect(staleCapture).not.toBeNull()

    expect(await fixture.navigation.navigateChildRoute('start-a', staleCapture, { name: 'search' }, 'push')).toBe(true)
    const searchCapture = fixture.navigation.captureChildRoute('start-a')
    expect(searchCapture).not.toBeNull()
    expect(await fixture.navigation.navigateChildRoute('start-a', searchCapture, { name: 'favorites' }, 'push')).toBe(true)
    expect(fixture.navigation.isChildRouteCaptureCurrent('start-a', staleCapture)).toBe(false)

    setProjection(fixture, { activeTabId: 'start-b' })
    setProjection(fixture, { activeTabId: 'start-a' })
    await drainPromiseJobs()
    expect(fixture.navigation.isChildRouteCaptureCurrent('start-a', staleCapture)).toBe(false)
    expect(await fixture.navigation.navigateChildRoute(
      'start-a', staleCapture, { name: 'category-detail', params: { categoryId: 'games' } }, 'push',
    )).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')

    const capture = fixture.navigation.captureChildRoute('start-a')
    expect(capture).not.toBeNull()
    const entered = deferred<void>()
    const release = deferred<void>()
    deferreds.push(release)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'category-detail') return true
      entered.resolve(undefined)
      await release.promise
      return true
    })
    const pending = fixture.navigation.navigateChildRoute(
      'start-a', capture!, { name: 'category-detail', params: { categoryId: 'games' } }, 'push',
    )
    await entered.promise
    setProjection(fixture, { activeTabId: 'start-b' })
    expect(fixture.navigation.pending.value).toBe(false)
    expect(fixture.navigation.routeReady.value).toBe(false)
    release.resolve(undefined)
    expect(await pending).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(fixture.navigation.committedTarget.value).toBeNull()

    setProjection(fixture, { activeTabId: 'start-a' })
    await drainPromiseJobs()
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect(fixture.navigation.committedTarget.value).toBe('/favorites')
    expect(fixture.navigation.routeReady.value).toBe(true)
  })

  it('retabs a launched action route without replaying its transient open query', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
    })
    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    const capture = fixture.navigation.captureChildRoute('start-a')
    expect(capture).not.toBeNull()
    expect(await fixture.navigation.navigateChildRoute(
      'start-a',
      capture!,
      {
        name: 'games',
        query: { resourceId: 'synthetic-game', pageId: 'games', action: 'open' },
      },
      'push',
    )).toBe(true)
    expect(fixture.router.currentRoute.value.query.action).toBe('open')

    setProjection(fixture, { activeTabId: 'start-b' })
    setProjection(fixture, { activeTabId: 'start-a' })
    await drainPromiseJobs()

    expect(fixture.router.currentRoute.value.name).toBe('games')
    expect(fixture.router.currentRoute.value.query).toEqual({ resourceId: 'synthetic-game', pageId: 'games' })
    expect(fixture.navigation.committedTarget.value).toBe('/games?resourceId=synthetic-game&pageId=games')
    expect(fixture.navigation.routeReady.value).toBe(true)
  })

  it('fails closed when named-route resolution throws and hides guard exception details', async () => {
    const missingRoute = await makeFixture({ omitGamesRoute: true })
    expect(missingRoute.controller.selectCategory('start-a', 'games')).toBe(true)
    expect(await missingRoute.navigation.enterCategory('start-a', 'games', null)).toBe(false)
    expect(missingRoute.navigation.errorCode.value).toBe('TARGET_UNAVAILABLE')
    expect(missingRoute.router.currentRoute.value.name).toBe('home')

    const fixture = await makeFixture()
    const privateText = 'C:\\private\\account-data\\do-not-display'
    const removeThrow = fixture.router.beforeResolve((to) => {
      if (to.name === 'resource-library') throw new Error(privateText)
      return true
    })
    externalGuardRemovers.push(removeThrow)
    expect(await fixture.navigation.openLibrary('start-a')).toBe(false)
    expect(fixture.navigation.errorCode.value).toBe('NAVIGATION_FAILED')
    expect(String(fixture.navigation.errorCode.value)).not.toContain(privateText)
    expect(fixture.router.currentRoute.value.name).toBe('home')
  })

  it('disposes its scope and owned guard without late writes or blocking later router navigation', async () => {
    const fixture = await makeFixture()
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    deferreds.push(releaseGuard)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'favorites') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })

    const lateAction = fixture.navigation.openFavorites('start-a')
    await enteredGuard.promise
    fixture.scope.stop()
    fixture.navigation.dispose()
    expect(fixture.navigation.activeStartTabId.value).toBeNull()
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.pending.value).toBe(false)

    releaseGuard.resolve(undefined)
    expect(await lateAction).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('home')

    expect(await fixture.router.replace({ name: 'search' })).toBeUndefined()
    expect(fixture.router.currentRoute.value.name).toBe('search')
    expect(await fixture.router.replace({ name: 'resource-library' })).toBeUndefined()
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')
    fixture.navigation.dispose()
  })

  it('refreshes warmed public state across action changes and direct owner disposal', async () => {
    const fixture = await makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
    })
    const initialPublicState = {
      activeTabId: fixture.navigation.activeStartTabId.value,
      target: fixture.navigation.committedTarget.value,
      pending: fixture.navigation.pending.value,
      errorCode: fixture.navigation.errorCode.value,
      routeReady: fixture.navigation.routeReady.value,
    }
    expect(initialPublicState).toEqual({
      activeTabId: 'start-a',
      target: null,
      pending: false,
      errorCode: null,
      routeReady: false,
    })

    expect(await fixture.navigation.openFavorites('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBe('/favorites')
    expect(fixture.navigation.routeReady.value).toBe(true)
    expect(fixture.navigation.errorCode.value).toBeNull()
    expect(fixture.navigation.showStartPage('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')

    const firstEntered = deferred<void>()
    const firstRelease = deferred<void>()
    deferreds.push(firstRelease)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'resource-library') return true
      firstEntered.resolve(undefined)
      await firstRelease.promise
      return true
    })
    const cancelledBeforeReturn = fixture.navigation.openLibrary('start-a')
    await firstEntered.promise
    setProjection(fixture, { activeTabId: 'start-b' })
    expect(fixture.navigation.activeStartTabId.value).toBe('start-b')
    expect(fixture.navigation.pending.value).toBe(false)
    firstRelease.resolve(undefined)
    expect(await cancelledBeforeReturn).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')

    setProjection(fixture, { activeTabId: 'start-a' })
    const warmedCancelledState = {
      activeTabId: fixture.navigation.activeStartTabId.value,
      target: fixture.navigation.committedTarget.value,
      pending: fixture.navigation.pending.value,
      errorCode: fixture.navigation.errorCode.value,
      routeReady: fixture.navigation.routeReady.value,
    }
    expect(warmedCancelledState).toEqual({
      activeTabId: 'start-a',
      target: null,
      pending: false,
      errorCode: 'NAVIGATION_CANCELLED',
      routeReady: false,
    })

    const secondEntered = deferred<void>()
    const secondRelease = deferred<void>()
    deferreds.push(secondRelease)
    addExternalBeforeEachGuard(fixture.router, async (to) => {
      if (to.name !== 'resource-library') return true
      secondEntered.resolve(undefined)
      await secondRelease.promise
      return true
    })
    const pendingLibrary = fixture.navigation.openLibrary('start-a')
    await secondEntered.promise
    expect(fixture.navigation.pending.value).toBe(true)
    expect(fixture.navigation.errorCode.value).toBeNull()
    expect(await fixture.navigation.openFavorites('start-a')).toBe(false)
    expect(fixture.navigation.pending.value).toBe(true)
    expect(fixture.navigation.errorCode.value).toBe('ACTION_PENDING')
    expect(fixture.navigation.routeReady.value).toBe(false)

    expect(fixture.navigation.showStartPage('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.pending.value).toBe(false)
    expect(fixture.navigation.errorCode.value).toBeNull()
    secondRelease.resolve(undefined)
    expect(await pendingLibrary).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')

    expect(await fixture.navigation.openLibrary('start-a')).toBe(true)
    expect(fixture.navigation.committedTarget.value).toBe('/resource-library')
    expect(fixture.navigation.pending.value).toBe(false)
    expect(fixture.navigation.errorCode.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(true)
    expect(fixture.controller.activeStartTabId.value).toBe('start-a')

    fixture.navigation.dispose()
    expect(fixture.controller.activeStartTabId.value).toBe('start-a')
    expect(fixture.navigation.activeStartTabId.value).toBeNull()
    expect(fixture.navigation.committedTarget.value).toBeNull()
    expect(fixture.navigation.pending.value).toBe(false)
    expect(fixture.navigation.errorCode.value).toBeNull()
    expect(fixture.navigation.routeReady.value).toBe(false)
    expect(await fixture.navigation.openFavorites('start-a')).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('resource-library')
  })
})
