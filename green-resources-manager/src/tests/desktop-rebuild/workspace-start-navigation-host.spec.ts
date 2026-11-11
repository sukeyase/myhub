import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, useRouter, type RouteRecordRaw, type Router } from 'vue-router'
import type {
  CategoryEnvelope,
  CategoryRecord,
  CategoryTagFacet,
  CategoryTagFacetsResult,
  CategoriesChangedPayload,
} from '../../types/category'
import type { PageConfig } from '../../types/page'
import WorkspaceStartPage from '../../components/workspace-tabs/WorkspaceStartPage.vue'
import { useWorkspaceStartRouteNavigation } from '../../composables/useWorkspaceStartNavigation'

type SurfaceStatus = 'confirmed' | 'pending' | 'unknown'

interface HostTab {
  id: string
  title: string
  kind?: string
  isHome?: boolean
  currentRouteKey?: string | null
  pendingRouteKey?: string | null
}

interface HostProjection {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: SurfaceStatus
  tabs: HostTab[]
}

type TabStateListener = (projection: HostProjection) => void
type TabActionListener = (action: unknown) => void
type CategoriesChangedListener = (payload: CategoriesChangedPayload) => void
type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
}

interface FacetRequest {
  readonly categoryId: string
  resolve(value: FacetResponse): void
}

interface AppStartupMethods {
  printDiskInfo(): Promise<void>
  prefetchResourceViews(): void
  checkFirstLoginAchievement(): Promise<void>
}

function hasAppStartupMethods(value: unknown): value is AppStartupMethods {
  return typeof value === 'object'
    && value !== null
    && 'printDiskInfo' in value
    && typeof value.printDiskInfo === 'function'
    && 'prefetchResourceViews' in value
    && typeof value.prefetchResourceViews === 'function'
    && 'checkFirstLoginAchievement' in value
    && typeof value.checkFirstLoginAchievement === 'function'
}

const HOME_TAB: HostTab = { id: 'home-tab', title: '主页', isHome: true, kind: 'home' }
const START_A: HostTab = { id: 'start-a', title: '工作区甲', kind: 'start-page' }
const START_B: HostTab = { id: 'start-b', title: '工作区乙', kind: 'start-page' }
const FOLDER_TAB: HostTab = { id: 'folder-a', title: '合成文件夹', kind: 'folder-route' }
const CUSTOM_ROOT = 'custom-2026100201-abcdef12'

const SYNTHETIC_CATEGORIES: CategoryRecord[] = [
  {
    id: 'games', kind: 'system', displayName: '游戏登记名', icon: 'game', color: '#8aa0b8',
    description: '', allowedResourceTypes: [], parentId: null, sortOrder: 1, isHidden: false,
    version: 1, createdAt: '2026-10-02T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
  },
  {
    id: 'software', kind: 'system', displayName: '软件登记名', icon: 'software', color: '#8aa0b8',
    description: '', allowedResourceTypes: [], parentId: null, sortOrder: 2, isHidden: false,
    version: 1, createdAt: '2026-10-02T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
  },
  {
    id: CUSTOM_ROOT, kind: 'custom', displayName: '自定义根分类', icon: 'folder', color: '#8aa0b8',
    description: '', allowedResourceTypes: [], parentId: null, sortOrder: 3, isHidden: false,
    version: 1, createdAt: '2026-10-02T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
  },
]

const SYNTHETIC_PAGES: PageConfig[] = [
  { id: 'games', name: '旧游戏配置名', icon: 'game', type: 'Game', order: 1 },
  { id: 'software', name: '旧软件配置名', icon: 'software', type: 'Software', order: 2 },
]

const activeFixtures = new Set<{ dispose: () => Promise<void> }>()
let rendererTimerPrimed = false

function makeProjection(
  revision: number,
  activeTabId: string,
  tabs: HostTab[],
  overrides: Partial<HostProjection> = {},
): HostProjection {
  return {
    revision,
    opId: 1,
    activeTabId,
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed',
    tabs,
    ...overrides,
  }
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | null = null
  let isSettled = false
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve })
  return {
    promise,
    get settled() { return isSettled },
    resolve(value: T): void {
      if (isSettled) return
      isSettled = true
      resolvePromise?.(value)
    },
  }
}

async function primeVueRendererTimer(): Promise<void> {
  if (rendererTimerPrimed) return
  const primerRoot = document.createElement('div')
  document.body.appendChild(primerRoot)
  vi.useFakeTimers()
  try {
    const primer = mount(defineComponent({ template: '<div />' }), { attachTo: primerRoot })
    primer.unmount()
    await vi.advanceTimersByTimeAsync(3000)
    if (vi.getTimerCount() !== 0) throw new Error('Owned empty Vue renderer left a timer after its 3000ms primer')
    rendererTimerPrimed = true
  } finally {
    vi.useRealTimers()
    primerRoot.remove()
  }
}

function successfulFacets(categoryId: string, facets: CategoryTagFacet[] = []): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

function controlledRoute(name: string) {
  return defineComponent({
    name: 'ControlledWorkspaceRoute' + name,
    setup: () => () => h('div', { 'data-workspace-route': name }, 'Controlled ' + name + ' route'),
  })
}

function childNavigationRoute(name: string) {
  return defineComponent({
    name: 'ControlledWorkspaceChildNavigationRoute' + name,
    setup() {
      const navigation = useWorkspaceStartRouteNavigation(useRouter())
      return () => h('div', { 'data-workspace-route': name }, [
        h('button', {
          type: 'button',
          'data-child-query-navigation': '',
          onClick: () => { void navigation.replace({ name, query: { keyword: 'child-updated' } }) },
        }, 'Replace child query'),
        h('button', {
          type: 'button',
          'data-child-detail-navigation': '',
          onClick: () => { void navigation.push({ name: 'games', query: { resourceId: 'synthetic-child' } }) },
        }, 'Open child detail'),
      ])
    },
  })
}

async function mountWorkspaceStartNavigationHost(
  initialProjection: HostProjection,
  options: { includeTabGetAll?: boolean } = {},
) {
  await primeVueRendererTimer()

  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const tabStateListeners = new Set<TabStateListener>()
  const tabActionListeners = new Set<TabActionListener>()
  const categoriesChangedListeners = new Set<CategoriesChangedListener>()
  const restoreActions: Array<() => void> = []
  const settleOwnedDeferreds: Array<() => void> = []
  const removeOwnedGuards: Array<() => void> = []
  const facetRequests: FacetRequest[] = []
  let currentProjection = initialProjection
  let wrapper: VueWrapper | null = null
  let didUnmount = false
  let disposed = false
  let coordinatorModule: typeof import('../../composables/useBatchImportCoordinator') | null = null
  let appearanceManager: typeof import('../../composables/useAppearance').default | null = null
  let mountedContainer: HTMLDivElement | null = null

  const appRoot = document.createElement('div')
  document.body.appendChild(appRoot)
  let disposeFixture = async (): Promise<void> => undefined
  const fixtureHandle = { dispose: (): Promise<void> => disposeFixture() }
  activeFixtures.add(fixtureHandle)

  const tabStateUnsubscribe = vi.fn()
  const tabActionUnsubscribe = vi.fn()
  const categoriesChangedUnsubscribe = vi.fn()
  const zoomUnsubscribe = vi.fn()
  const safetyKeyUnsubscribe = vi.fn()
  const tabActivate = vi.fn(async (_tabId: string) => ({ success: true }))
  const tabClose = vi.fn(async (_tabId: string) => ({ success: true }))
  const categoryList = vi.fn(async () => ({ ok: true as const, data: { categories: SYNTHETIC_CATEGORIES } }))
  const categoryResourceCounts = vi.fn(async () => ({ ok: true as const, data: { counts: {} } }))
  const categoryTagFacets = vi.fn(({ categoryId }: { categoryId: string }) => {
    const request = deferred<FacetResponse>()
    facetRequests.push({ categoryId, resolve: request.resolve })
    settleOwnedDeferreds.push(() => request.resolve({
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'OWNED_SYNTHETIC_FIXTURE_SETTLED',
    }))
    return request.promise
  })

  const electronApi = {
    tabGetAll: vi.fn(async () => ({ success: true, ...currentProjection })),
    tabActivate,
    tabClose,
    tabCreate: vi.fn(async () => ({ success: true })),
    onTabStateChanged: vi.fn((listener: TabStateListener) => {
      tabStateListeners.add(listener)
      return () => {
        tabStateListeners.delete(listener)
        tabStateUnsubscribe()
      }
    }),
    onTabAction: vi.fn((listener: TabActionListener) => {
      tabActionListeners.add(listener)
      return () => {
        tabActionListeners.delete(listener)
        tabActionUnsubscribe()
      }
    }),
    onCategoriesChanged: vi.fn((listener: CategoriesChangedListener) => {
      categoriesChangedListeners.add(listener)
      return () => {
        categoriesChangedListeners.delete(listener)
        categoriesChangedUnsubscribe()
      }
    }),
    onAppZoomChanged: vi.fn(() => () => zoomUnsubscribe()),
    onSafetyKeyTriggered: vi.fn(() => () => safetyKeyUnsubscribe()),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    getDiskTypeByPath: vi.fn(async () => ({ success: false, error: 'OWNED_SYNTHETIC_DISK_INFO_UNAVAILABLE' })),
    checkWinRARInstalled: vi.fn(async () => ({ success: true, installed: false })),
    categoryList,
    categoryResourceCounts,
    categoryTagFacets,
  }
  if (options.includeTabGetAll === false) Reflect.deleteProperty(electronApi, 'tabGetAll')

  const unmountApp = (): void => {
    if (didUnmount) return
    wrapper?.unmount()
    wrapper = null
    didUnmount = true
  }

  disposeFixture = async (): Promise<void> => {
    if (disposed) return
    unmountApp()
    for (const settle of settleOwnedDeferreds.splice(0)) settle()
    await flushPromises()
    for (const remove of removeOwnedGuards.splice(0).reverse()) remove()
    for (const restore of restoreActions.splice(0).reverse()) restore()
    coordinatorModule?.__resetCoordinatorForTest()
    appearanceManager?.__resetForTest()
    if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else Reflect.deleteProperty(window, 'electronAPI')
    appRoot.remove()
    disposed = true
    activeFixtures.delete(fixtureHandle)
  }

  try {
    if (!Reflect.set(window, 'electronAPI', electronApi)) {
      throw new Error('Could not install the owned synthetic Electron API descriptor')
    }

    const localeModule = await import('../../locales')
    const i18n = localeModule.default
    const { setLanguage, getCurrentLanguage } = localeModule
    const previousLanguage = getCurrentLanguage()
    const previousStoredLanguage = localStorage.getItem('app-language')
    const previousDocumentLanguage = document.documentElement.getAttribute('lang')
    restoreActions.push(() => {
      setLanguage(previousLanguage)
      if (previousStoredLanguage === null) localStorage.removeItem('app-language')
      else localStorage.setItem('app-language', previousStoredLanguage)
      if (previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
      else document.documentElement.setAttribute('lang', previousDocumentLanguage)
    })
    setLanguage('zh-CN')

    const notificationService = (await import('../../utils/NotificationService')).default
    const previousNotificationState = {
      toastComponent: notificationService.toastComponent,
      isInitialized: notificationService.isInitialized,
    }
    restoreActions.push(() => {
      notificationService.toastComponent = previousNotificationState.toastComponent
      notificationService.isInitialized = previousNotificationState.isInitialized
    })
    const alertService = (await import('../../utils/AlertService')).default
    const previousAlertState = { alertComponent: alertService.alertComponent, isInitialized: alertService.isInitialized }
    restoreActions.push(() => {
      alertService.alertComponent = previousAlertState.alertComponent
      alertService.isInitialized = previousAlertState.isInitialized
    })
    const confirmService = (await import('../../utils/ConfirmService')).default
    const previousConfirmState = { confirmComponent: confirmService.confirmComponent, isInitialized: confirmService.isInitialized }
    restoreActions.push(() => {
      confirmService.confirmComponent = previousConfirmState.confirmComponent
      confirmService.isInitialized = previousConfirmState.isInitialized
    })

    const saveManager = (await import('../../utils/SaveManager')).default
    appearanceManager = (await import('../../composables/useAppearance')).default
    coordinatorModule = await import('../../composables/useBatchImportCoordinator')
    const pageConfigManager = (await import('../../utils/PageConfigManager')).default
    const pluginManager = (await import('../../utils/PluginManager')).default

    const settingsSpy = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      theme: 'auto',
      backgroundImagePath: '',
      lastView: 'home',
      autoBackupEnabled: false,
      hasShowUpdateDialog: true,
      safetyKeyEnabled: false,
    })
    const saveSettingsSpy = vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
    const profileSpy = vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
      name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
    })
    const dataDirectorySpy = vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    const initializeSpy = vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
    const usageStartSpy = vi.spyOn(saveManager, 'startUsageTracking').mockResolvedValue(undefined)
    const usageEndSpy = vi.spyOn(saveManager, 'endUsageTracking').mockResolvedValue(undefined)
    const backupSpy = vi.spyOn(saveManager, 'backupEntireSaveData').mockResolvedValue({
      success: true,
      backupPath: 'OWNED_SYNTHETIC_BACKUP_PATH',
    })
    const appearanceInitSpy = vi.spyOn(appearanceManager, 'init').mockResolvedValue({
      appearance: { themeId: 'a' },
      settings: {},
      loaded: true,
      changed: false,
    })
    const pagesSpy = vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue(SYNTHETIC_PAGES)
    const scanPluginsSpy = vi.spyOn(pluginManager, 'scanPlugins').mockResolvedValue([])
    const loadPluginsSpy = vi.spyOn(pluginManager, 'loadEnabledPlugins').mockResolvedValue(undefined)
    for (const spy of [
      settingsSpy, saveSettingsSpy, profileSpy, dataDirectorySpy, initializeSpy,
      usageStartSpy, usageEndSpy, backupSpy, appearanceInitSpy, pagesSpy,
      scanPluginsSpy, loadPluginsSpy,
    ]) restoreActions.push(() => spy.mockRestore())

    coordinatorModule.__resetCoordinatorForTest()
    appearanceManager.__resetForTest()

    const { default: App } = await import('../../App.vue')
    const startupMethodsValue: unknown = App.methods
    if (!hasAppStartupMethods(startupMethodsValue)) {
      throw new Error('App startup fixture methods were unavailable')
    }
    const startupMethods = startupMethodsValue
    const diskInfoSpy = vi.spyOn(startupMethods, 'printDiskInfo').mockResolvedValue(undefined)
    const prefetchSpy = vi.spyOn(startupMethods, 'prefetchResourceViews').mockImplementation(() => undefined)
    const firstLoginSpy = vi.spyOn(startupMethods, 'checkFirstLoginAchievement').mockResolvedValue(undefined)
    restoreActions.push(
      () => diskInfoSpy.mockRestore(),
      () => prefetchSpy.mockRestore(),
      () => firstLoginSpy.mockRestore(),
    )

    const FolderRoute = defineComponent({
      name: 'ControlledWorkspaceNavigationFolderRoute',
      methods: { captureWorkspaceTabState: async () => ({ success: true }) },
      template: '<div data-workspace-route="folder-tab-route">Controlled folder route</div>',
    })
    const routes: RouteRecordRaw[] = [
      { path: '/', name: 'home', component: controlledRoute('home') },
      { path: '/games', name: 'games', component: controlledRoute('games') },
      { path: '/software', name: 'software', component: controlledRoute('software') },
      { path: '/category/:categoryId', name: 'category-detail', component: controlledRoute('category-detail') },
      { path: '/category-center', name: 'category-center', component: controlledRoute('category-center') },
      { path: '/search', name: 'search', component: childNavigationRoute('search') },
      { path: '/favorites', name: 'favorites', component: controlledRoute('favorites') },
      { path: '/resource-library', name: 'resource-library', component: controlledRoute('resource-library') },
      {
        path: '/folder/:folderId',
        name: 'folder-tab-route',
        meta: { isFolderWindow: true },
        component: FolderRoute,
      },
    ]
    const router: Router = createRouter({ history: createMemoryHistory(), routes })
    await router.push({ name: 'home' })
    await router.isReady()

    wrapper = mount(App, {
      global: {
        plugins: [createPinia(), router, i18n],
        stubs: {
          GlobalAudioPlayer: { template: '<div data-unrelated-audio-player />' },
          GlobalBatchImportHost: { template: '<div data-unrelated-import-dialog-host />' },
          GlobalDialogHost: { template: '<div data-unrelated-dialog-host />' },
        },
      },
      attachTo: appRoot,
    })

    await vi.waitFor(async () => {
      await flushPromises()
      await nextTick()
      const tabBar = wrapper?.find('.grm-desktop-tabs')
      const createButton = wrapper?.find('button[aria-label="新建标签页"]')
      const mainSurface = wrapper?.find('.grm-desktop-frame__main-surface')
      const bootOverlayExists = wrapper?.find('.grm-desktop-boot-overlay').exists() === true
      const tabBarDisplay = tabBar?.exists() ? (tabBar.element as HTMLElement).style.display : 'none'
      const mainSurfaceDisplay = mainSurface?.exists() ? (mainSurface.element as HTMLElement).style.display : 'none'
      if (
        bootOverlayExists
        || !tabBar?.exists()
        || tabBarDisplay === 'none'
        || !createButton?.exists()
        || !createButton.isVisible()
        || !mainSurface?.exists()
        || mainSurfaceDisplay === 'none'
      ) throw new Error('Controlled App fixture did not reach its visible, boot-complete TabBar and main surface')
      if (tabStateListeners.size !== 1 || tabActionListeners.size !== 1 || categoriesChangedListeners.size !== 1) {
        throw new Error('Controlled App fixture did not install its owned tab and category subscriptions')
      }
    }, { timeout: 5000, interval: 25 })

    // App only shows the main surface after mounted initialization finishes,
    // including the real reloadCustomPages/updateDynamicRoutes call above.
    // Restore the two owned controlled route records that real boot replaced.
    for (const routeName of ['games', 'software'] as const) {
      const route = routes.find(candidate => candidate.name === routeName)
      if (!route) throw new Error('Owned controlled route was not defined: ' + routeName)
      if (router.hasRoute(routeName)) router.removeRoute(routeName)
      const removeOwnedRoute = router.addRoute(route)
      restoreActions.push(removeOwnedRoute)
    }

    const mountedWrapper = wrapper
    if (!mountedWrapper) throw new Error('Controlled App fixture was unmounted before readiness')
    const identifiedMountContainer = appRoot.firstElementChild
    if (
      appRoot.childNodes.length !== 1
      || !(identifiedMountContainer instanceof HTMLDivElement)
      || appRoot.firstChild !== identifiedMountContainer
      || !identifiedMountContainer.querySelector('.grm-desktop-frame-host')
    ) throw new Error('Owned VTU mount container did not contain the real App/DesktopFrame surface')
    mountedContainer = identifiedMountContainer

    return {
      wrapper: mountedWrapper,
      router,
      i18n,
      electronApi,
      facetRequests,
      saveSettingsSpy,
      tabActivate,
      tabClose,
      tabStateListeners,
      tabActionListeners,
      categoriesChangedListeners,
      tabStateUnsubscribe,
      tabActionUnsubscribe,
      categoriesChangedUnsubscribe,
      appRoot,
      mountedContainer: identifiedMountContainer,
      publishProjection(nextProjection: HostProjection): void {
        currentProjection = nextProjection
        for (const listener of [...tabStateListeners]) listener(nextProjection)
      },
      publishTabAction(action: unknown): void {
        for (const listener of [...tabActionListeners]) listener(action)
      },
      addOwnedGuard(remove: () => void): void {
        removeOwnedGuards.push(remove)
      },
      releaseOnDispose(release: () => void): void {
        settleOwnedDeferreds.push(release)
      },
      addOwnedRestore(restore: () => void): void {
        restoreActions.push(restore)
      },
      unmount: unmountApp,
      dispose: fixtureHandle.dispose,
    }
  } catch (error) {
    await fixtureHandle.dispose()
    throw error
  }
}

function requireStartPage(wrapper: VueWrapper) {
  const page = wrapper.findComponent(WorkspaceStartPage)
  if (!page.exists()) throw new Error('The real WorkspaceStartPage is absent from the App host')
  return page
}

function requireCategoryButton(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button.workspace-start-page__category')
    .find(candidate => candidate.text().includes(label))
  if (!button) throw new Error('Visible category button was not found: ' + label)
  return button
}

function requireTab(wrapper: VueWrapper, title: string) {
  const tab = wrapper.findAll('[role="tab"]')
    .find(candidate => candidate.text().includes(title))
  if (!tab) throw new Error('Visible workspace tab was not found: ' + title)
  return tab
}

function requireShortcut(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartNavigationHost>>,
  labelKey: 'app.workspaceStart.openFavorites' | 'app.workspaceStart.openLibrary',
) {
  const label = fixture.i18n.global.t(labelKey)
  const button = fixture.wrapper.findAll('button.workspace-start-page__shortcut')
    .find(candidate => candidate.text().includes(label))
  if (!button) throw new Error('Visible start-page shortcut was not found: ' + label)
  return button
}

async function settleView(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

async function waitForRoute(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartNavigationHost>>,
  routeName: string,
): Promise<void> {
  await vi.waitFor(async () => {
    await settleView()
    expect(fixture.router.currentRoute.value.name).toBe(routeName)
    expect(fixture.wrapper.find('[data-workspace-route="' + routeName + '"]').exists()).toBe(true)
  }, { timeout: 5000, interval: 25 })
}

async function waitForStartPage(fixture: Awaited<ReturnType<typeof mountWorkspaceStartNavigationHost>>): Promise<void> {
  await vi.waitFor(async () => {
    await settleView()
    expect(fixture.wrapper.findComponent(WorkspaceStartPage).exists()).toBe(true)
  }, { timeout: 5000, interval: 25 })
}

async function activateTab(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartNavigationHost>>,
  tab: HostTab,
  nextProjection: HostProjection,
): Promise<void> {
  await requireTab(fixture.wrapper, tab.title).trigger('click')
  await flushPromises()
  expect(fixture.tabActivate).toHaveBeenCalledWith(tab.id)
  fixture.publishProjection(nextProjection)
  await settleView()
}

async function returnToStartPage(fixture: Awaited<ReturnType<typeof mountWorkspaceStartNavigationHost>>): Promise<void> {
  await fixture.wrapper.get('button.workspace-start-navigation__back').trigger('click')
  await waitForStartPage(fixture)
}

async function waitForDeferred(deferredValue: Deferred<void>): Promise<void> {
  await vi.waitFor(() => {
    if (!deferredValue.settled) throw new Error('Owned route guard has not reached its deferred boundary')
  }, { timeout: 5000, interval: 25 })
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
  vi.useRealTimers()
})

describe('真实 App 新标签页业务导航宿主合同', () => {
  it('从真实类别按钮进入系统与自定义分类 Router 页面，再返回保留起始页选择', async () => {
    const tabs = [HOME_TAB, START_A]
    const fixture = await mountWorkspaceStartNavigationHost(makeProjection(1, START_A.id, tabs))

    await requireCategoryButton(fixture.wrapper, '游戏登记名').trigger('click')
    await vi.waitFor(() => expect(fixture.facetRequests).toHaveLength(1), { timeout: 5000, interval: 25 })
    expect(fixture.wrapper.text()).toContain(fixture.i18n.global.t('app.workspaceStart.tagsLoading'))
    const loadingTagButtons = fixture.wrapper.findAll('button.workspace-start-page__tag')
    expect(loadingTagButtons).toHaveLength(1)
    expect(loadingTagButtons[0]?.text().trim()).toBe(fixture.i18n.global.t('app.workspaceStart.allTags'))
    fixture.facetRequests[0]?.resolve(successfulFacets('games'))
    await settleView()
    await fixture.wrapper.get('button.workspace-start-page__enter').trigger('click')
    await waitForRoute(fixture, 'games')
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()
    expect(fixture.wrapper.find('[data-workspace-route="home"]').exists()).toBe(false)

    await returnToStartPage(fixture)
    expect(requireCategoryButton(fixture.wrapper, '游戏登记名').attributes('aria-pressed')).toBe('true')
    await requireCategoryButton(fixture.wrapper, '自定义根分类').trigger('click')
    await vi.waitFor(() => expect(fixture.facetRequests).toHaveLength(2), { timeout: 5000, interval: 25 })
    fixture.facetRequests[1]?.resolve(successfulFacets(CUSTOM_ROOT))
    await settleView()
    await fixture.wrapper.get('button.workspace-start-page__enter').trigger('click')
    await waitForRoute(fixture, 'category-detail')
    expect(fixture.router.currentRoute.value.params.categoryId).toBe(CUSTOM_ROOT)
    expect(fixture.wrapper.find('[data-workspace-route="category-detail"]').exists()).toBe(true)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()
  })

  it('只把可用 Tag 的安全显示名与原始 keyword 送入真实搜索路由', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    const privateCanonical = 'PRIVATE_SYNTHETIC_CANONICAL_20261002'

    await requireCategoryButton(fixture.wrapper, '游戏登记名').trigger('click')
    await vi.waitFor(() => expect(fixture.facetRequests).toHaveLength(1), { timeout: 5000, interval: 25 })
    fixture.facetRequests[0]?.resolve(successfulFacets('games', [
      { tagCanonical: privateCanonical, tagDisplay: '  安全显示标签  ', count: 2 },
    ]))
    await settleView()
    const tag = fixture.wrapper.findAll('button.workspace-start-page__tag')
      .find(candidate => candidate.text().includes('安全显示标签'))
    if (!tag) throw new Error('Safe synthetic Tag was not rendered as an interactive option')
    await tag.trigger('click')
    await fixture.wrapper.get('input.workspace-start-page__search-input').setValue('  保留原始查询  ')
    expect(fixture.wrapper.html()).not.toContain(privateCanonical)

    await fixture.wrapper.get('button.workspace-start-page__enter').trigger('click')
    await waitForRoute(fixture, 'search')
    expect(fixture.router.currentRoute.value.query.categoryIds).toBe('games')
    expect(fixture.router.currentRoute.value.query.tags).toBe('安全显示标签')
    expect(fixture.router.currentRoute.value.query).not.toHaveProperty('tagCanonical')
    expect(fixture.router.currentRoute.value.fullPath).not.toContain(privateCanonical)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()

    await returnToStartPage(fixture)
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value)
      .toBe('  保留原始查询  ')
    expect(fixture.wrapper.text()).toContain('安全显示标签')
    expect(fixture.wrapper.html()).not.toContain(privateCanonical)

    await fixture.wrapper.get('input.workspace-start-page__search-input').setValue('  notebook  ')
    await fixture.wrapper.get('button.workspace-start-page__search-submit').trigger('click')
    await waitForRoute(fixture, 'search')
    expect(fixture.router.currentRoute.value.query).toEqual({ keyword: 'notebook' })
  })

  it('通过两个真实快捷按钮分别打开收藏和资源库 Router 页面', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )

    await requireShortcut(fixture, 'app.workspaceStart.openFavorites').trigger('click')
    await waitForRoute(fixture, 'favorites')
    expect(fixture.wrapper.find('[data-workspace-route="home"]').exists()).toBe(false)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()

    await returnToStartPage(fixture)
    await requireShortcut(fixture, 'app.workspaceStart.openLibrary').trigger('click')
    await waitForRoute(fixture, 'resource-library')
    expect(fixture.wrapper.find('[data-workspace-route="resource-library"]').exists()).toBe(true)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()
  })

  it('routes child query and detail actions through the current start-tab scope', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    await fixture.wrapper.get('input.workspace-start-page__search-input').setValue('synthetic child')
    await fixture.wrapper.get('button.workspace-start-page__search-submit').trigger('click')
    await waitForRoute(fixture, 'search')

    await fixture.wrapper.get('[data-child-query-navigation]').trigger('click')
    await vi.waitFor(() => expect(fixture.router.currentRoute.value.fullPath).toBe('/search?keyword=child-updated'))
    await settleView()
    expect(fixture.wrapper.find('[data-workspace-route="search"]').exists()).toBe(true)
    expect(fixture.wrapper.find('button.workspace-start-page__search-submit').exists()).toBe(false)

    const entered = deferred<void>()
    const release = deferred<void>()
    fixture.releaseOnDispose(() => release.resolve(undefined))
    fixture.addOwnedGuard(fixture.router.beforeEach(async to => {
      if (to.name !== 'games') return true
      entered.resolve(undefined)
      await release.promise
      return true
    }))
    await fixture.wrapper.get('[data-child-detail-navigation]').trigger('click')
    await waitForDeferred(entered)
    expect(fixture.router.currentRoute.value.name).toBe('search')
    expect(fixture.wrapper.find('[data-workspace-route="search"]').exists()).toBe(true)

    release.resolve(undefined)
    await waitForRoute(fixture, 'games')
    expect(fixture.router.currentRoute.value.query).toEqual({ resourceId: 'synthetic-child' })
    expect(fixture.wrapper.find('[data-workspace-route="games"]').exists()).toBe(true)
    expect(fixture.wrapper.find('button.workspace-start-page__search-submit').exists()).toBe(false)
  })

  it('隔离每个 start tab 的真实目标并在关闭重建同 ID 后清空旧目标', async () => {
    const tabs = [HOME_TAB, START_A, START_B]
    const fixture = await mountWorkspaceStartNavigationHost(makeProjection(1, START_A.id, tabs))
    await requireShortcut(fixture, 'app.workspaceStart.openFavorites').trigger('click')
    await waitForRoute(fixture, 'favorites')

    await activateTab(fixture, START_B, makeProjection(2, START_B.id, tabs))
    await waitForStartPage(fixture)
    expect(fixture.wrapper.find('[data-workspace-route="favorites"]').exists()).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('favorites')
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value).toBe('')

    await fixture.wrapper.get('input.workspace-start-page__search-input').setValue('B 独立查询')
    await requireShortcut(fixture, 'app.workspaceStart.openLibrary').trigger('click')
    await waitForRoute(fixture, 'resource-library')

    await activateTab(fixture, START_A, makeProjection(3, START_A.id, tabs))
    await waitForRoute(fixture, 'favorites')
    expect(fixture.wrapper.find('[data-workspace-route="resource-library"]').exists()).toBe(false)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalledWith(HOME_TAB.id)

    await fixture.wrapper.get('button[aria-label="关闭工作区甲"]').trigger('click')
    await flushPromises()
    expect(fixture.tabClose).toHaveBeenCalledWith(START_A.id)
    fixture.publishProjection(makeProjection(4, START_B.id, [HOME_TAB, START_B]))
    await waitForRoute(fixture, 'resource-library')
    fixture.publishProjection(makeProjection(5, START_A.id, [HOME_TAB, START_B, START_A]))
    await waitForStartPage(fixture)
    expect(fixture.wrapper.find('[data-workspace-route="favorites"]').exists()).toBe(false)
    expect(fixture.wrapper.find('[data-workspace-route="resource-library"]').exists()).toBe(false)
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value).toBe('')
  })

  it('pending 导航只显示通用 opening，返回会取消迟到 Router 提交', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    fixture.releaseOnDispose(() => releaseGuard.resolve(undefined))
    fixture.addOwnedGuard(fixture.router.beforeEach(async to => {
      if (to.name !== 'favorites') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    }))
    const replaceSpy = vi.spyOn(fixture.router, 'replace')
    fixture.addOwnedRestore(() => replaceSpy.mockRestore())

    const favoriteButton = requireShortcut(fixture, 'app.workspaceStart.openFavorites')
    await favoriteButton.trigger('click')
    await waitForDeferred(enteredGuard)
    const pendingFeedback = fixture.wrapper.find('.workspace-start-navigation__feedback')
    expect(pendingFeedback.find('[role="status"]').text()).toBe(fixture.i18n.global.t('app.workspaceNavigation.opening'))
    expect(pendingFeedback.find('[role="alert"]').exists()).toBe(false)
    expect(fixture.wrapper.find('[data-workspace-route="favorites"]').exists()).toBe(false)

    await favoriteButton.trigger('click')
    expect(replaceSpy.mock.calls.filter(([location]) =>
      typeof location === 'object' && location !== null && 'name' in location && location.name === 'favorites',
    )).toHaveLength(1)
    await fixture.wrapper.get('button.workspace-start-navigation__back').trigger('click')
    await waitForStartPage(fixture)
    expect(fixture.wrapper.find('.workspace-start-navigation__feedback [role="status"]').exists()).toBe(false)
    expect(fixture.router.currentRoute.value.name).toBe('home')

    releaseGuard.resolve(undefined)
    await settleView()
    expect(fixture.router.currentRoute.value.name).toBe('home')
    expect(fixture.wrapper.find('[data-workspace-route="favorites"]').exists()).toBe(false)
    expect(fixture.electronApi.tabActivate).not.toHaveBeenCalled()
  })

  it('failed 导航只暴露本地化通用反馈，并由显式重试恢复', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    const privateDetail = 'OWNED_SYNTHETIC_PRIVATE_ERROR_DETAIL'
    const removeFailure = fixture.router.beforeResolve(to => {
      if (to.name === 'resource-library') throw new Error(privateDetail)
      return true
    })
    fixture.addOwnedGuard(removeFailure)
    const replaceSpy = vi.spyOn(fixture.router, 'replace')
    fixture.addOwnedRestore(() => replaceSpy.mockRestore())

    await requireShortcut(fixture, 'app.workspaceStart.openLibrary').trigger('click')
    await vi.waitFor(async () => {
      await settleView()
      expect(fixture.wrapper.find('.workspace-start-navigation__feedback [role="alert"]').exists()).toBe(true)
    }, { timeout: 5000, interval: 25 })
    const alert = fixture.wrapper.get('.workspace-start-navigation__feedback [role="alert"]')
    expect(alert.text()).toBe(fixture.i18n.global.t('app.workspaceNavigation.failed'))
    expect(fixture.wrapper.text()).not.toContain(privateDetail)
    expect(fixture.wrapper.text()).not.toContain('NAVIGATION_FAILED')
    expect(fixture.wrapper.find('[data-workspace-route="resource-library"]').exists()).toBe(false)
    expect(replaceSpy).toHaveBeenCalledTimes(1)

    removeFailure()
    await requireShortcut(fixture, 'app.workspaceStart.openLibrary').trigger('click')
    await waitForRoute(fixture, 'resource-library')
    expect(fixture.wrapper.find('.workspace-start-navigation__feedback').exists()).toBe(false)
  })

  it('只把确认 home 的路由写入 lastView，并在 start 业务页与文件夹往返中恢复 query/hash', async () => {
    const tabs = [HOME_TAB, START_A]
    const fixture = await mountWorkspaceStartNavigationHost(makeProjection(1, HOME_TAB.id, tabs))
    await settleView()
    await fixture.router.replace({
      name: 'home',
      query: { section: ['recent', 'saved'], source: 'owned-home' },
      hash: '#home-position',
    })
    await settleView()
    const expectedHomeFullPath = fixture.router.currentRoute.value.fullPath
    fixture.saveSettingsSpy.mockClear()

    await activateTab(fixture, START_A, makeProjection(2, START_A.id, tabs))
    await requireShortcut(fixture, 'app.workspaceStart.openFavorites').trigger('click')
    await waitForRoute(fixture, 'favorites')
    await returnToStartPage(fixture)
    await requireShortcut(fixture, 'app.workspaceStart.openLibrary').trigger('click')
    await waitForRoute(fixture, 'resource-library')
    await returnToStartPage(fixture)

    await requireCategoryButton(fixture.wrapper, '游戏登记名').trigger('click')
    await vi.waitFor(() => expect(fixture.facetRequests).toHaveLength(1), { timeout: 5000, interval: 25 })
    fixture.facetRequests[0]?.resolve(successfulFacets('games'))
    await settleView()
    await fixture.wrapper.get('button.workspace-start-page__enter').trigger('click')
    await waitForRoute(fixture, 'games')
    await returnToStartPage(fixture)

    await fixture.wrapper.get('input.workspace-start-page__search-input').setValue('  last-view-check  ')
    await fixture.wrapper.get('button.workspace-start-page__search-submit').trigger('click')
    await waitForRoute(fixture, 'search')
    expect(fixture.router.currentRoute.value.query.keyword).toBe('last-view-check')
    expect(fixture.saveSettingsSpy).not.toHaveBeenCalled()

    const pendingFolder = makeProjection(3, START_A.id, [HOME_TAB, START_A, FOLDER_TAB], {
      opId: 31,
      activeSurfaceStatus: 'pending',
      pendingTabId: FOLDER_TAB.id,
    })
    fixture.publishProjection(pendingFolder)
    fixture.publishTabAction({
      type: 'navigate-folder-route',
      opId: 31,
      tabId: FOLDER_TAB.id,
      phase: 'activation',
      route: { folderId: 'syntheticfolder', pageId: 'games' },
    })
    await waitForRoute(fixture, 'folder-tab-route')
    fixture.publishProjection(makeProjection(4, FOLDER_TAB.id, [HOME_TAB, START_A, FOLDER_TAB], {
      opId: 31,
    }))
    await settleView()

    fixture.publishProjection(makeProjection(5, HOME_TAB.id, [HOME_TAB, START_A, FOLDER_TAB], {
      opId: 32,
    }))
    await vi.waitFor(() => expect(fixture.router.currentRoute.value.fullPath).toBe(expectedHomeFullPath), {
      timeout: 5000,
      interval: 25,
    })
    expect(fixture.router.currentRoute.value.query.section).toEqual(['recent', 'saved'])
    expect(fixture.router.currentRoute.value.hash).toBe('#home-position')
    expect(fixture.saveSettingsSpy.mock.calls.every(([settings]) => settings.lastView === 'home')).toBe(true)
  })

  it('folder activation snapshots the actual home route while the tab projection is pending', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, HOME_TAB.id, [HOME_TAB]),
    )
    await settleView()
    await fixture.router.replace({ name: 'home', query: { marker: 'before-pending' }, hash: '#before' })
    await settleView()

    fixture.publishProjection(makeProjection(2, HOME_TAB.id, [HOME_TAB, FOLDER_TAB], {
      opId: 44,
      activeSurfaceStatus: 'pending',
      pendingTabId: FOLDER_TAB.id,
    }))
    expect(requireTab(fixture.wrapper, HOME_TAB.title).attributes('aria-selected')).toBe('true')
    await fixture.router.replace({ name: 'home', query: { marker: 'latest-pending-home' }, hash: '#latest' })
    await settleView()
    const expectedPendingHome = fixture.router.currentRoute.value.fullPath

    fixture.publishTabAction({
      type: 'navigate-folder-route',
      opId: 44,
      tabId: FOLDER_TAB.id,
      phase: 'activation',
      route: { folderId: 'pendinghomefolder', pageId: 'games' },
    })
    await waitForRoute(fixture, 'folder-tab-route')
    fixture.publishProjection(makeProjection(3, FOLDER_TAB.id, [HOME_TAB, FOLDER_TAB], { opId: 44 }))
    await settleView()
    const restoreEntered = deferred<void>()
    const releaseRestore = deferred<void>()
    fixture.releaseOnDispose(() => releaseRestore.resolve(undefined))
    fixture.addOwnedGuard(fixture.router.beforeEach(async to => {
      if (to.fullPath !== expectedPendingHome) return true
      restoreEntered.resolve(undefined)
      await releaseRestore.promise
      return true
    }))
    fixture.publishProjection(makeProjection(4, HOME_TAB.id, [HOME_TAB, FOLDER_TAB], { opId: 45 }))
    await waitForDeferred(restoreEntered)
    await nextTick()
    expect(fixture.wrapper.find('[data-workspace-route="folder-tab-route"]').exists()).toBe(false)
    releaseRestore.resolve(undefined)

    await vi.waitFor(() => expect(fixture.router.currentRoute.value.fullPath).toBe(expectedPendingHome), {
      timeout: 5000,
      interval: 25,
    })
    expect(fixture.router.currentRoute.value.query.marker).toBe('latest-pending-home')
    expect(fixture.router.currentRoute.value.hash).toBe('#latest')
  })

  it('缺少 tabGetAll 时真实主页侧栏导航仍显示普通业务页面', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(-1, HOME_TAB.id, [HOME_TAB], { activeSurfaceStatus: 'unknown' }),
      { includeTabGetAll: false },
    )
    expect(Object.prototype.hasOwnProperty.call(fixture.electronApi, 'tabGetAll')).toBe(false)

    await fixture.wrapper.get('button[aria-label="游戏登记名"]').trigger('click')
    await waitForRoute(fixture, 'games')
    expect(fixture.wrapper.find('[data-workspace-route="games"]').exists()).toBe(true)
  })

  it('真实 tabGetAll 宿主变为 unknown 后不显示普通业务页面', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, HOME_TAB.id, [HOME_TAB]),
    )
    expect(Object.prototype.hasOwnProperty.call(fixture.electronApi, 'tabGetAll')).toBe(true)

    fixture.publishProjection(makeProjection(2, HOME_TAB.id, [HOME_TAB], {
      activeSurfaceStatus: 'unknown',
    }))
    await fixture.router.push({ name: 'games' })
    expect(fixture.router.currentRoute.value.name).toBe('games')
    await settleView()
    expect(fixture.wrapper.find('[data-workspace-route="games"]').exists()).toBe(false)
  })

  it('no-tabGetAll fallback 仍隐藏 folder-window 路由页面', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(-1, HOME_TAB.id, [HOME_TAB], { activeSurfaceStatus: 'unknown' }),
      { includeTabGetAll: false },
    )
    expect(Object.prototype.hasOwnProperty.call(fixture.electronApi, 'tabGetAll')).toBe(false)

    await fixture.router.push({ name: 'folder-tab-route', params: { folderId: 'syntheticfolder' } })
    expect(fixture.router.currentRoute.value.name).toBe('folder-tab-route')
    await settleView()
    expect(fixture.wrapper.find('[data-workspace-route="folder-tab-route"]').exists()).toBe(false)
  })

  it('卸载时精确退订并阻止迟到 Router 提交，dispose 后仍允许外部 Router 导航', async () => {
    const fixture = await mountWorkspaceStartNavigationHost(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    fixture.releaseOnDispose(() => releaseGuard.resolve(undefined))
    const removeGuard = fixture.router.beforeEach(async to => {
      if (to.name !== 'favorites') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })
    fixture.addOwnedGuard(removeGuard)

    await requireShortcut(fixture, 'app.workspaceStart.openFavorites').trigger('click')
    await waitForDeferred(enteredGuard)
    fixture.unmount()
    const postUnmountRoute = {
      name: fixture.router.currentRoute.value.name,
      fullPath: fixture.router.currentRoute.value.fullPath,
    }
    expect(fixture.appRoot.querySelector('.grm-desktop-frame-host')).toBeNull()
    expect(fixture.tabStateListeners.size).toBe(0)
    expect(fixture.tabActionListeners.size).toBe(0)
    expect(fixture.categoriesChangedListeners.size).toBe(0)
    expect(fixture.tabStateUnsubscribe).toHaveBeenCalledTimes(1)
    expect(fixture.tabActionUnsubscribe).toHaveBeenCalledTimes(1)
    expect(fixture.categoriesChangedUnsubscribe).toHaveBeenCalledTimes(1)

    releaseGuard.resolve(undefined)
    await settleView()
    expect(fixture.router.currentRoute.value.name).toBe(postUnmountRoute.name)
    expect(fixture.router.currentRoute.value.fullPath).toBe(postUnmountRoute.fullPath)
    expect(fixture.router.currentRoute.value.name).not.toBe('favorites')
    await fixture.router.replace({ name: 'search' })
    expect(fixture.router.currentRoute.value.name).toBe('search')
    expect(fixture.router.currentRoute.value.matched).toHaveLength(1)
    expect(fixture.mountedContainer.querySelector('.workspace-start-navigation__feedback')).toBeNull()
  })
})
