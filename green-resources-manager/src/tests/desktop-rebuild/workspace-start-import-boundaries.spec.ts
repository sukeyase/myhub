import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from 'vue-router'
import BatchImportDialog from '../../components/BatchImportDialog.vue'
import GlobalBatchImportHost from '../../components/app-shell/GlobalBatchImportHost.vue'
import WorkspaceStartPage from '../../components/workspace-tabs/WorkspaceStartPage.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import {
  __resetCoordinatorForTest,
  useBatchImportCoordinator,
  type ResourcePageImportContext,
} from '../../composables/useBatchImportCoordinator'
import type { CategoryRecord } from '../../types/category'
import type { PageConfig } from '../../types/page'

type ActiveSurfaceStatus = 'confirmed' | 'pending' | 'unknown'

interface WorkspaceTab {
  id: string
  title: string
  kind?: string
  isHome?: boolean
}

interface TabProjection {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: ActiveSurfaceStatus
  tabs: WorkspaceTab[]
}

type TabStateListener = (projection: TabProjection) => void
type TabActionListener = (action: unknown) => void
type CategoriesChangedListener = (payload: unknown) => void

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
}

interface AppStartupMethods {
  prefetchResourceViews(): void
  checkFirstLoginAchievement(): Promise<void>
}

type SourceSelectionResult =
  | { success: true; sourceToken: string; displayPath: string }
  | { success: false; code: string }

const HOME_TAB: WorkspaceTab = { id: 'home-tab', title: '主页', isHome: true, kind: 'home' }
const START_A: WorkspaceTab = { id: 'start-a', title: '工作区甲', kind: 'start-page' }
const START_B: WorkspaceTab = { id: 'start-b', title: '工作区乙', kind: 'start-page' }

function makeProjection(
  revision: number,
  activeTabId: string,
  tabs: WorkspaceTab[],
  overrides: Partial<TabProjection> = {},
): TabProjection {
  return {
    revision,
    opId: revision,
    activeTabId,
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed',
    tabs,
    ...overrides,
  }
}

function hasAppStartupMethods(value: unknown): value is AppStartupMethods {
  return typeof value === 'object'
    && value !== null
    && 'prefetchResourceViews' in value
    && typeof value.prefetchResourceViews === 'function'
    && 'checkFirstLoginAchievement' in value
    && typeof value.checkFirstLoginAchievement === 'function'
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

function categoryRecord(
  id: string,
  kind: CategoryRecord['kind'],
  displayName: string,
  icon: string,
  sortOrder: number,
  overrides: Partial<CategoryRecord> = {},
): CategoryRecord {
  return {
    id,
    kind,
    displayName,
    icon,
    color: '#8aa0b8',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder,
    isHidden: false,
    version: 1,
    createdAt: '2026-10-02T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
    ...overrides,
  }
}

const SYNTHETIC_CATEGORIES: CategoryRecord[] = [
  categoryRecord('games', 'system', '合成游戏分类', 'game', 1, { allowedResourceTypes: ['Game'] }),
  categoryRecord('software', 'system', '合成软件分类', 'software', 2, { allowedResourceTypes: ['Software'] }),
]

const SYNTHETIC_PAGES: PageConfig[] = [
  { id: 'games', name: '旧游戏配置名', icon: 'game', type: 'Game', order: 1 },
  { id: 'software', name: '旧软件配置名', icon: 'software', type: 'Software', order: 2 },
]

const SYNTHETIC_TAG_FACETS = [
  { tagCanonical: 'old-tag-canonical', tagDisplay: '旧标签', count: 2 },
]

const SYNTHETIC_SOURCE_SELECTION: SourceSelectionResult = {
  success: true,
  sourceToken: 'owned-import-boundary-source-token',
  displayPath: 'SYNTHETIC_EMPTY_SOURCE',
}

const activeFixtures = new Set<{ dispose: () => Promise<void> }>()
let rendererTimerPrimed = false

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

async function mountWorkspaceStartImportBoundaryApp(initialProjection: TabProjection) {
  await primeVueRendererTimer()

  __resetCoordinatorForTest()
  const coordinator = useBatchImportCoordinator()
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const tabStateListeners = new Set<TabStateListener>()
  const tabActionListeners = new Set<TabActionListener>()
  const categoriesChangedListeners = new Set<CategoriesChangedListener>()
  const restoreActions: Array<() => void> = []
  const releaseDeferreds: Array<() => void> = []
  const removeOwnedGuards: Array<() => void> = []
  let currentProjection = initialProjection
  let wrapper: VueWrapper | null = null
  let didUnmount = false
  let disposed = false
  let appearanceManager: typeof import('../../composables/useAppearance').default | null = null

  const appRoot = document.createElement('div')
  appRoot.dataset.workspaceStartImportBoundaryFixture = 'owned'
  document.body.appendChild(appRoot)
  let disposeFixture = async (): Promise<void> => undefined
  const fixtureHandle = { dispose: (): Promise<void> => disposeFixture() }
  activeFixtures.add(fixtureHandle)

  const tabActivate = vi.fn(async (_tabId: string) => ({ success: true }))
  const tabClose = vi.fn(async (_tabId: string) => ({ success: true }))
  const categoryList = vi.fn(async () => ({ ok: true as const, data: { categories: SYNTHETIC_CATEGORIES } }))
  const categoryResourceCounts = vi.fn(async () => ({ ok: true as const, data: { counts: {} } }))
  const categoryTagFacets = vi.fn(async ({ categoryId }: { categoryId: string }) => ({
    ok: true as const,
    data: { categoryId, facets: categoryId === 'games' ? SYNTHETIC_TAG_FACETS : [] },
  }))
  const importSelectFolderSource = vi.fn(
    async (_request: { pageId: string; pageResourceType: string }): Promise<SourceSelectionResult> =>
      SYNTHETIC_SOURCE_SELECTION,
  )
  const importScanFolderSource = vi.fn(async (_request: { sourceToken: string }) => ({
    success: true as const,
    candidates: [],
    warnings: [],
  }))

  const electronApi = {
    tabGetAll: vi.fn(async () => ({ success: true, ...currentProjection })),
    tabActivate,
    tabClose,
    tabCreate: vi.fn(async () => ({ success: true })),
    onTabStateChanged: vi.fn((listener: TabStateListener) => {
      tabStateListeners.add(listener)
      return () => tabStateListeners.delete(listener)
    }),
    onTabAction: vi.fn((listener: TabActionListener) => {
      tabActionListeners.add(listener)
      return () => tabActionListeners.delete(listener)
    }),
    onCategoriesChanged: vi.fn((listener: CategoriesChangedListener) => {
      categoriesChangedListeners.add(listener)
      return () => categoriesChangedListeners.delete(listener)
    }),
    onAppZoomChanged: vi.fn(() => () => undefined),
    onSafetyKeyTriggered: vi.fn(() => () => undefined),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    getDiskTypeByPath: vi.fn(async () => ({ success: false, error: 'OWNED_SYNTHETIC_DISK_INFO_UNAVAILABLE' })),
    checkWinRARInstalled: vi.fn(async () => ({ success: true, installed: false })),
    categoryList,
    categoryResourceCounts,
    categoryTagFacets,
    importSelectFolderSource,
    importScanFolderSource,
    mediaGroupStartDraftScanFromImportSource: vi.fn(async () => ({
      ok: false as const,
      code: 'OWNED_SYNTHETIC_GROUP_SCAN_NOT_USED',
      message: 'OWNED_SYNTHETIC_GROUP_SCAN_NOT_USED',
    })),
    mediaGroupRevokeDraft: vi.fn(async () => ({ ok: true as const })),
    importSourceRelease: vi.fn(async () => ({ ok: true as const })),
  }

  const unmountApp = (): void => {
    if (didUnmount) return
    wrapper?.unmount()
    wrapper = null
    didUnmount = true
  }

  disposeFixture = async (): Promise<void> => {
    if (disposed) return
    unmountApp()
    for (const release of releaseDeferreds.splice(0)) release()
    await flushPromises()
    for (const remove of removeOwnedGuards.splice(0).reverse()) remove()
    __resetCoordinatorForTest()
    appearanceManager?.__resetForTest()
    for (const restore of restoreActions.splice(0).reverse()) restore()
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
    const previousLanguage = localeModule.getCurrentLanguage()
    const previousStoredLanguage = localStorage.getItem('app-language')
    const previousDocumentLanguage = document.documentElement.getAttribute('lang')
    restoreActions.push(() => {
      localeModule.setLanguage(previousLanguage)
      if (previousStoredLanguage === null) localStorage.removeItem('app-language')
      else localStorage.setItem('app-language', previousStoredLanguage)
      if (previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
      else document.documentElement.setAttribute('lang', previousDocumentLanguage)
    })
    localeModule.setLanguage('zh-CN')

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
    const previousAlertState = {
      alertComponent: alertService.alertComponent,
      isInitialized: alertService.isInitialized,
    }
    restoreActions.push(() => {
      alertService.alertComponent = previousAlertState.alertComponent
      alertService.isInitialized = previousAlertState.isInitialized
    })
    const confirmService = (await import('../../utils/ConfirmService')).default
    const previousConfirmState = {
      confirmComponent: confirmService.confirmComponent,
      isInitialized: confirmService.isInitialized,
    }
    restoreActions.push(() => {
      confirmService.confirmComponent = previousConfirmState.confirmComponent
      confirmService.isInitialized = previousConfirmState.isInitialized
    })

    const saveManager = (await import('../../utils/SaveManager')).default
    appearanceManager = (await import('../../composables/useAppearance')).default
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

    appearanceManager.__resetForTest()

    const { default: App } = await import('../../App.vue')
    const startupMethodsValue: unknown = App.methods
    if (!hasAppStartupMethods(startupMethodsValue)) {
      throw new Error('App startup fixture methods were unavailable')
    }
    const startupMethods = startupMethodsValue
    const prefetchSpy = vi.spyOn(startupMethods, 'prefetchResourceViews').mockImplementation(() => undefined)
    const firstLoginSpy = vi.spyOn(startupMethods, 'checkFirstLoginAchievement').mockResolvedValue(undefined)
    restoreActions.push(
      () => prefetchSpy.mockRestore(),
      () => firstLoginSpy.mockRestore(),
    )

    const routes: RouteRecordRaw[] = [
      {
        path: '/',
        name: 'home',
        component: defineComponent({
          name: 'WorkspaceStartImportBoundaryHome',
          template: '<div data-owned-home-route>Owned home route</div>',
        }),
      },
      {
        path: '/fixture-external',
        name: 'fixture-external',
        component: defineComponent({
          name: 'WorkspaceStartImportBoundaryExternal',
          template: '<div data-owned-external-route>Owned external route</div>',
        }),
      },
      {
        path: '/folder/:folderId',
        name: 'folder-tab-route',
        meta: { isFolderWindow: true },
        component: defineComponent({
          name: 'WorkspaceStartImportBoundaryFolder',
          template: '<div data-owned-folder-route>Owned folder route</div>',
        }),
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
      ) throw new Error('Owned App fixture did not reach its visible, boot-complete TabBar and main surface')
      if (tabStateListeners.size !== 1 || tabActionListeners.size !== 1 || categoriesChangedListeners.size !== 1) {
        throw new Error('Owned App fixture did not install its tab and category subscriptions')
      }
      if (!router.hasRoute('games') || pagesSpy.mock.calls.length === 0 || categoryList.mock.calls.length === 0) {
        throw new Error('Owned App fixture did not load the synthetic resource pages and dynamic routes')
      }
    }, { timeout: 5000, interval: 25 })

    const mountedWrapper = wrapper
    if (!mountedWrapper) throw new Error('Owned App fixture was unmounted before readiness')
    const identifiedMountContainer = appRoot.firstElementChild
    if (
      appRoot.childNodes.length !== 1
      || !(identifiedMountContainer instanceof HTMLDivElement)
      || appRoot.firstChild !== identifiedMountContainer
      || !identifiedMountContainer.querySelector('.grm-desktop-frame-host')
    ) throw new Error('Owned App fixture did not mount the real DesktopFrame surface')

    return {
      wrapper: mountedWrapper,
      router,
      electronApi,
      coordinator,
      tabActivate,
      tabStateListeners,
      categoriesChangedListeners,
      categoryTagFacets,
      importSelectFolderSource,
      importScanFolderSource,
      saveSettingsSpy,
      mountContainer: identifiedMountContainer,
      publishProjection(nextProjection: TabProjection): void {
        currentProjection = nextProjection
        for (const listener of [...tabStateListeners]) listener(nextProjection)
      },
      activeTabId(): string { return currentProjection.activeTabId },
      installOwnedGamesRoute() {
        const context: ResourcePageImportContext = {
          pageId: 'games',
          resourceType: 'Game',
          existingItems: { value: [] },
          saveData: vi.fn(async () => undefined),
          notify: { toast: vi.fn() },
          onCleanup: vi.fn(),
        }
        let registerCount = 0
        let unregisterCount = 0
        let registeredFullPath: string | null = null
        const OwnedGamesRoute = defineComponent({
          name: 'OwnedSyntheticGamesImportBoundaryRoute',
          setup() {
            let unregister = (): void => undefined
            onMounted(() => {
              registerCount += 1
              registeredFullPath = router.currentRoute.value.fullPath
              unregister = coordinator.registerPageContext(context.pageId, context)
            })
            onUnmounted(() => {
              unregister()
              unregisterCount += 1
            })
            return () => h('div', {
              'data-owned-import-resource-route': 'games',
            }, 'Synthetic games import route')
          },
        })

        if (router.hasRoute('games')) router.removeRoute('games')
        const removeOwnedRoute = router.addRoute({
          path: '/games',
          name: 'games',
          component: OwnedGamesRoute,
        })
        restoreActions.push(removeOwnedRoute)
        return {
          context,
          registrationCount: () => registerCount,
          unregistrationCount: () => unregisterCount,
          registeredFullPath: () => registeredFullPath,
        }
      },
      addOwnedGuard(remove: () => void): void { removeOwnedGuards.push(remove) },
      releaseOnDispose(release: () => void): void { releaseDeferreds.push(release) },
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
  if (!page.exists()) throw new Error('The real WorkspaceStartPage is absent from the App surface')
  return page
}

function requireCategoryButton(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button.workspace-start-page__category')
    .find((candidate) => candidate.text().includes(label))
  if (!button) throw new Error('The real start-page category button is absent: ' + label)
  return button
}

function requireTagButton(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button.workspace-start-page__tag')
    .find((candidate) => candidate.text().includes(label))
  if (!button) throw new Error('The real start-page Tag button is absent: ' + label)
  return button
}

function requireAddResourcesButton(wrapper: VueWrapper) {
  const button = wrapper.find('button.workspace-start-page__add')
  if (!button.exists()) throw new Error('The real start-page add-resources button is absent')
  return button
}

function requireTargetPage(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartImportBoundaryApp>>,
  label: string,
) {
  const page = fixture.wrapper.findAll('.target-page-item')
    .find((candidate) => candidate.text().includes(label))
  if (!page) throw new Error('The real import target row is absent: ' + label)
  return page
}

function requireWorkspaceTab(wrapper: VueWrapper, title: string) {
  const tab = wrapper.findAll('[role="tab"]')
    .find((candidate) => candidate.text().includes(title))
  if (!tab) throw new Error('The real workspace tab is absent: ' + title)
  return tab
}

async function settleView(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

async function openImportFromStartPage(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartImportBoundaryApp>>,
): Promise<void> {
  requireStartPage(fixture.wrapper)
  await requireAddResourcesButton(fixture.wrapper).trigger('click')
  await settleView()
  expect(fixture.wrapper.findAllComponents(GlobalBatchImportHost)).toHaveLength(1)
  expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(true)
  expect(fixture.coordinator.state.phase).toBe('selecting-target')
}

async function selectRealStartPageTag(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartImportBoundaryApp>>,
): Promise<void> {
  await requireCategoryButton(fixture.wrapper, '合成游戏分类').trigger('click')
  await vi.waitFor(() => {
    expect(fixture.categoryTagFacets).toHaveBeenCalledWith({ categoryId: 'games' })
  }, { timeout: 5000, interval: 25 })
  await settleView()
  const tagButton = requireTagButton(fixture.wrapper, '旧标签')
  expect(tagButton.attributes('aria-pressed')).toBe('false')
  await tagButton.trigger('click')
  await settleView()
  expect(requireTagButton(fixture.wrapper, '旧标签').attributes('aria-pressed')).toBe('true')
}

async function waitForDeferred(deferredValue: Deferred<void>): Promise<void> {
  await vi.waitFor(() => {
    if (!deferredValue.settled) throw new Error('The owned Router guard has not reached its deferred boundary')
  }, { timeout: 5000, interval: 25 })
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
  vi.useRealTimers()
})

describe('真实 App 新标签页导入来源与 Tag 目标边界', () => {
  it('keeps a restarted import owned by the start tab until that tab switches away', async () => {
    const fixture = await mountWorkspaceStartImportBoundaryApp(
      makeProjection(1, START_A.id, [HOME_TAB, START_A, START_B]),
    )
    await openImportFromStartPage(fixture)
    const firstOperation = fixture.coordinator.state.operationId
    Object.assign(fixture.coordinator.state, {
      phase: 'summary', showSummary: true,
      summary: { total: 1, succeeded: 1, duplicate: 0, skipped: 0, failed: 0, items: [] },
    })
    await settleView()
    fixture.wrapper.getComponent(BatchImportDialog).vm.$emit('continue-import')
    await settleView()
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.operationId).not.toBe(firstOperation)
    fixture.publishProjection(makeProjection(2, START_B.id, [HOME_TAB, START_A, START_B]))
    await settleView()
    expect(fixture.activeTabId()).toBe(START_B.id)
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
  })

  it('从真实 Tag 选择发起导入时清空旧 Tag，并在同一 start A 的真实资源路由注册上下文后扫描一次', async () => {
    const fixture = await mountWorkspaceStartImportBoundaryApp(
      makeProjection(1, START_A.id, [HOME_TAB, START_A]),
    )
    const ownedRoute = fixture.installOwnedGamesRoute()
    const savesBefore = fixture.saveSettingsSpy.mock.calls.length
    await selectRealStartPageTag(fixture)
    expect(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceTypeValue).toBe('game')

    await openImportFromStartPage(fixture)
    await requireTargetPage(fixture, '合成游戏分类').trigger('click')

    await vi.waitFor(() => {
      expect(fixture.router.currentRoute.value.name).toBe('games')
      expect(fixture.wrapper.find('.workspace-start-navigation__route [data-owned-import-resource-route="games"]').exists()).toBe(true)
      expect(fixture.importSelectFolderSource).toHaveBeenCalledTimes(1)
      expect(fixture.importScanFolderSource).toHaveBeenCalledTimes(1)
    }, { timeout: 5000, interval: 25 })
    await settleView()

    expect(fixture.activeTabId()).toBe(START_A.id)
    expect(requireWorkspaceTab(fixture.wrapper, START_A.title).attributes('aria-selected')).toBe('true')
    expect(fixture.coordinator.state.targetPageId).toBe('games')
    expect(fixture.importSelectFolderSource).toHaveBeenCalledWith({
      pageId: 'games',
      pageResourceType: 'Game',
    })
    expect(fixture.coordinator.getRegisteredContext('games')).toBe(ownedRoute.context)
    expect(ownedRoute.registrationCount()).toBe(1)
    expect(ownedRoute.registeredFullPath()).toBe('/games')
    expect(fixture.router.currentRoute.value.fullPath).toBe('/games')
    expect(fixture.router.currentRoute.value.query).toEqual({})
    expect(ownedRoute.context.targetFolderContext ?? null).toBeNull()
    expect(fixture.importScanFolderSource).toHaveBeenCalledWith({
      sourceToken: SYNTHETIC_SOURCE_SELECTION.sourceToken,
    })
    // The coordinator only starts media-group draft scans for Video imports; Game is unsupported.
    expect(fixture.electronApi.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    expect(ownedRoute.context.saveData).not.toHaveBeenCalled()
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(savesBefore)
  })

  it.each([
    {
      status: 'pending' as const,
      pendingTabId: START_B.id,
    },
    {
      status: 'unknown' as const,
      pendingTabId: null,
    },
  ])('$status projection cannot keep an import operation owned by start A', async ({ status, pendingTabId }) => {
    const fixture = await mountWorkspaceStartImportBoundaryApp(
      makeProjection(1, START_A.id, [HOME_TAB, START_A, START_B]),
    )
    const routeBefore = fixture.router.currentRoute.value.fullPath
    const savesBefore = fixture.saveSettingsSpy.mock.calls.length

    await openImportFromStartPage(fixture)
    const operationId = fixture.coordinator.state.operationId
    fixture.publishProjection(makeProjection(
      2,
      START_A.id,
      [HOME_TAB, START_A, START_B],
      { activeSurfaceStatus: status, pendingTabId },
    ))
    await settleView()

    expect(fixture.activeTabId()).toBe(START_A.id)
    expect(fixture.coordinator.state.operationId).not.toBe(operationId)
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.importSelectFolderSource).not.toHaveBeenCalled()
    expect(fixture.importScanFolderSource).not.toHaveBeenCalled()
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(savesBefore)
  })

  it('权威投影移除 start A 并确认 B 后，B 通过真实按钮可建立新的独立导入操作', async () => {
    const fixture = await mountWorkspaceStartImportBoundaryApp(
      makeProjection(1, START_A.id, [HOME_TAB, START_A, START_B]),
    )
    await openImportFromStartPage(fixture)
    const oldOperationId = fixture.coordinator.state.operationId

    fixture.publishProjection(makeProjection(2, START_B.id, [HOME_TAB, START_B]))
    await settleView()

    expect(fixture.activeTabId()).toBe(START_B.id)
    expect(requireWorkspaceTab(fixture.wrapper, START_B.title).attributes('aria-selected')).toBe('true')
    expect(requireStartPage(fixture.wrapper).exists()).toBe(true)
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(fixture.importSelectFolderSource).not.toHaveBeenCalled()
    expect(fixture.importScanFolderSource).not.toHaveBeenCalled()

    await openImportFromStartPage(fixture)
    const newOperationId = fixture.coordinator.state.operationId
    expect(newOperationId).not.toBe(oldOperationId)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.targetPageId).toBe('')
    expect(fixture.coordinator.state.sourceToken).toBe('')
    expect(fixture.activeTabId()).toBe(START_B.id)
    expect(fixture.tabActivate).not.toHaveBeenCalled()
  })

  it('start A 的迟到 Router 守卫释放后不能关闭 B 的新操作或启动来源扫描', async () => {
    const fixture = await mountWorkspaceStartImportBoundaryApp(
      makeProjection(1, START_A.id, [HOME_TAB, START_A, START_B]),
    )
    fixture.installOwnedGamesRoute()
    const enteredGuard = deferred<void>()
    const releaseGuard = deferred<void>()
    fixture.releaseOnDispose(() => releaseGuard.resolve(undefined))
    const removeGuard = fixture.router.beforeEach(async (to) => {
      if (to.name !== 'games') return true
      enteredGuard.resolve(undefined)
      await releaseGuard.promise
      return true
    })
    fixture.addOwnedGuard(removeGuard)
    const routeBefore = fixture.router.currentRoute.value.fullPath
    const savesBefore = fixture.saveSettingsSpy.mock.calls.length

    await openImportFromStartPage(fixture)
    const oldOperationId = fixture.coordinator.state.operationId
    await requireTargetPage(fixture, '合成游戏分类').trigger('click')
    await waitForDeferred(enteredGuard)

    expect(fixture.coordinator.state.phase).toBe('navigating-to-target')
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.importSelectFolderSource).not.toHaveBeenCalled()
    expect(fixture.importScanFolderSource).not.toHaveBeenCalled()

    fixture.publishProjection(makeProjection(2, START_B.id, [HOME_TAB, START_A, START_B]))
    await settleView()
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.activeTabId()).toBe(START_B.id)
    expect(requireWorkspaceTab(fixture.wrapper, START_B.title).attributes('aria-selected')).toBe('true')

    await openImportFromStartPage(fixture)
    const newOperationId = fixture.coordinator.state.operationId
    expect(newOperationId).not.toBe(oldOperationId)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.targetPageId).toBe('')

    releaseGuard.resolve(undefined)
    await settleView()
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.coordinator.state.operationId).toBe(newOperationId)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.targetPageId).toBe('')
    expect(fixture.coordinator.state.sourceToken).toBe('')
    expect(fixture.coordinator.getRegisteredContext('games')).toBeUndefined()
    expect(fixture.importSelectFolderSource).not.toHaveBeenCalled()
    expect(fixture.importScanFolderSource).not.toHaveBeenCalled()
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(savesBefore)

    removeGuard()
    await fixture.router.push({ name: 'fixture-external' })
    await settleView()
    expect(fixture.router.currentRoute.value.name).toBe('fixture-external')
    expect(fixture.coordinator.state.operationId).toBe(newOperationId)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(requireStartPage(fixture.wrapper).exists()).toBe(true)
  })
})
