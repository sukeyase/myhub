import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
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
  activeTabId: string
  activeSurfaceStatus: ActiveSurfaceStatus
  tabs: WorkspaceTab[]
}

type TabStateListener = (projection: TabProjection) => void
type CategoriesChangedListener = (payload: unknown) => void

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
}

interface AppStartupMethods {
  printDiskInfo(): Promise<void>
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
  activeSurfaceStatus: ActiveSurfaceStatus = 'confirmed',
): TabProjection {
  return { revision, activeTabId, activeSurfaceStatus, tabs }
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

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | null = null
  let rejectPromise: ((reason?: unknown) => void) | null = null
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    resolve(value: T): void {
      if (settled) return
      settled = true
      resolvePromise?.(value)
    },
    reject(reason?: unknown): void {
      if (settled) return
      settled = true
      rejectPromise?.(reason)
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
  categoryRecord('games', 'system', '合成游戏分类', 'game', 20),
  categoryRecord('software', 'system', '合成软件分类', 'software', 10),
  categoryRecord('videos', 'system', '隐藏视频分类', 'video', 1, { isHidden: true }),
  categoryRecord('other', 'system', '合成其他分类', 'folder', 30),
]

const SYNTHETIC_PAGES: PageConfig[] = [
  { id: 'games', name: '配置游戏名', icon: 'game', type: 'Game', order: 1 },
  { id: 'software', name: '配置软件名', icon: 'software', type: 'Software', order: 2 },
  { id: 'videos', name: '配置视频名', icon: 'video', type: 'Video', order: 3 },
  { id: 'other', name: '配置其他名', icon: 'folder', type: 'Other', order: 4 },
]

const SYNTHETIC_SOURCE_SELECTION: SourceSelectionResult = {
  success: true,
  sourceToken: 'owned-import-source-token',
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

function isCaptureEnabled(options: boolean | AddEventListenerOptions | undefined): boolean {
  return typeof options === 'boolean' ? options : options?.capture === true
}

function captureBackgroundAttributes(root: HTMLElement) {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
  return elements.map((element) => ({
    element,
    hadInert: element.hasAttribute('inert'),
    ariaHidden: element.getAttribute('aria-hidden'),
  }))
}

function expectBackgroundAttributesRestored(
  baseline: ReturnType<typeof captureBackgroundAttributes>,
): void {
  for (const record of baseline) {
    expect(record.element.hasAttribute('inert'), 'owned App node inert state should be restored').toBe(record.hadInert)
    expect(record.element.getAttribute('aria-hidden'), 'owned App node aria-hidden value should be restored').toBe(record.ariaHidden)
  }
}

async function mountImportEntryApp(
  initialProjection: TabProjection,
  options: { trackDocumentListeners?: boolean } = {},
) {
  await primeVueRendererTimer()

  __resetCoordinatorForTest()
  const coordinator = useBatchImportCoordinator()
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const tabStateListeners = new Set<TabStateListener>()
  const categoriesChangedListeners = new Set<CategoriesChangedListener>()
  const restoreActions: Array<() => void> = []
  const settleDeferred: Array<() => void> = []
  let currentProjection = initialProjection
  let wrapper: VueWrapper | null = null
  let disposed = false
  let didUnmount = false
  let appearanceManager: typeof import('../../composables/useAppearance').default | null = null

  const attachRoot = document.createElement('div')
  attachRoot.dataset.workspaceStartImportEntryFixture = 'owned'
  document.body.appendChild(attachRoot)
  let disposeFixture = async (): Promise<void> => undefined
  const fixtureHandle = { dispose: (): Promise<void> => disposeFixture() }
  activeFixtures.add(fixtureHandle)

  const documentListeners = options.trackDocumentListeners
    ? {
        add: vi.spyOn(document, 'addEventListener'),
        remove: vi.spyOn(document, 'removeEventListener'),
      }
    : null
  if (documentListeners) {
    restoreActions.push(
      () => documentListeners.add.mockRestore(),
      () => documentListeners.remove.mockRestore(),
    )
  }

  const tabStateUnsubscribe = vi.fn()
  const categoriesChangedUnsubscribe = vi.fn()
  const tabActionUnsubscribe = vi.fn()
  const zoomUnsubscribe = vi.fn()
  const safetyKeyUnsubscribe = vi.fn()
  const tabActivate = vi.fn(async (_tabId: string) => ({ success: true }))
  const tabClose = vi.fn(async (_tabId: string) => ({ success: true }))
  const categoryList = vi.fn(async () => ({ ok: true as const, data: { categories: SYNTHETIC_CATEGORIES } }))
  const categoryResourceCounts = vi.fn(async () => ({ ok: true as const, data: { counts: {} } }))
  const categoryTagFacets = vi.fn(async ({ categoryId }: { categoryId: string }) => ({
    ok: true as const,
    data: { categoryId, facets: [] },
  }))
  const importSelectFolderSource = vi.fn(
    async (_request: { pageId: string; pageResourceType: string }): Promise<SourceSelectionResult> => SYNTHETIC_SOURCE_SELECTION,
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
      return () => {
        tabStateListeners.delete(listener)
        tabStateUnsubscribe()
      }
    }),
    onTabAction: vi.fn((_listener: (action: unknown) => void) => () => tabActionUnsubscribe()),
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
    getDiskTypeByPath: vi.fn(async () => ({ success: false, error: 'SYNTHETIC_DISK_INFO_UNAVAILABLE' })),
    checkWinRARInstalled: vi.fn(async () => ({ success: true, installed: false })),
    categoryList,
    categoryResourceCounts,
    categoryTagFacets,
    importSelectFolderSource,
    importScanFolderSource,
    mediaGroupStartDraftScanFromImportSource: vi.fn(async () => ({
      ok: false as const,
      code: 'SYNTHETIC_GROUP_SCAN_NOT_USED',
      message: 'SYNTHETIC_GROUP_SCAN_NOT_USED',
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
    for (const settle of settleDeferred.splice(0)) settle()
    await flushPromises()
    __resetCoordinatorForTest()
    appearanceManager?.__resetForTest()
    for (const restore of restoreActions.splice(0).reverse()) restore()
    if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else Reflect.deleteProperty(window, 'electronAPI')
    attachRoot.remove()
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
      backupPath: 'SYNTHETIC_BACKUP_PATH',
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
    const diskInfoSpy = vi.spyOn(startupMethods, 'printDiskInfo').mockResolvedValue(undefined)
    const prefetchSpy = vi.spyOn(startupMethods, 'prefetchResourceViews').mockImplementation(() => undefined)
    const firstLoginSpy = vi.spyOn(startupMethods, 'checkFirstLoginAchievement').mockResolvedValue(undefined)
    restoreActions.push(
      () => diskInfoSpy.mockRestore(),
      () => prefetchSpy.mockRestore(),
      () => firstLoginSpy.mockRestore(),
    )

    const HomeRoute = defineComponent({
      name: 'WorkspaceStartImportEntryFixtureHomeRoute',
      template: '<div data-owned-home-route>Owned home route</div>',
    })
    const ExternalRoute = defineComponent({
      name: 'WorkspaceStartImportEntryFixtureExternalRoute',
      template: '<div data-owned-external-route>Owned external route</div>',
    })
    const FolderRoute = defineComponent({
      name: 'WorkspaceStartImportEntryFixtureFolderRoute',
      template: '<div data-owned-folder-route>Owned folder route</div>',
    })
    const router: Router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: HomeRoute },
        { path: '/fixture-external', name: 'fixture-external', component: ExternalRoute },
        { path: '/folder/:folderId', name: 'folder-tab-route', meta: { isFolderWindow: true }, component: FolderRoute },
      ],
    })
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
      attachTo: attachRoot,
    })

    await vi.waitFor(async () => {
      await flushPromises()
      await nextTick()
      const tabBar = wrapper?.find('.grm-desktop-tabs')
      const createButton = wrapper?.find('button[aria-label="新建标签页"]')
      if (!tabBar?.exists() || !createButton?.exists() || !createButton.isVisible()) {
        throw new Error('Owned App fixture did not reach its visible real TabBar')
      }
      const bootOverlayExists = wrapper?.find('.grm-desktop-boot-overlay').exists() === true
      const tabBarDisplay = tabBar.exists() ? (tabBar.element as HTMLElement).style.display : 'none'
      const mainSurface = wrapper?.find('.grm-desktop-frame__main-surface')
      const mainSurfaceDisplay = mainSurface?.exists() ? (mainSurface.element as HTMLElement).style.display : 'none'
      if (bootOverlayExists || tabBarDisplay === 'none' || !mainSurface?.exists() || mainSurfaceDisplay === 'none') {
        throw new Error('Owned App fixture did not reach boot-complete TabBar and main surface visibility')
      }
      if (tabStateListeners.size !== 1 || categoriesChangedListeners.size !== 1) {
        throw new Error('Owned App fixture did not install its tab and category subscriptions')
      }
      if (!router.hasRoute('games') || pagesSpy.mock.calls.length === 0 || categoryList.mock.calls.length === 0) {
        throw new Error('Owned App fixture did not load the synthetic resource pages and dynamic routes')
      }
    }, { timeout: 5000, interval: 25 })

    const mountedWrapper = wrapper
    if (!mountedWrapper) throw new Error('Owned App fixture was unmounted before readiness')
    const identifiedMountContainer = attachRoot.firstElementChild
    if (
      attachRoot.childNodes.length !== 1
      || !(identifiedMountContainer instanceof HTMLDivElement)
      || attachRoot.firstChild !== identifiedMountContainer
      || !identifiedMountContainer.querySelector('.grm-desktop-frame-host')
    ) {
      throw new Error('Owned mount container did not contain the real App/DesktopFrame surface')
    }
    function publishProjection(nextProjection: TabProjection): void {
      currentProjection = nextProjection
      for (const listener of [...tabStateListeners]) listener(nextProjection)
    }

    function installOwnedGamesRoute() {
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
      const OwnedGamesRoute = defineComponent({
        name: 'OwnedSyntheticGamesImportRoute',
        setup() {
          let unregister = (): void => undefined
          onMounted(() => {
            registerCount += 1
            unregister = coordinator.registerPageContext(context.pageId, context)
          })
          onUnmounted(() => {
            unregister()
            unregisterCount += 1
          })
          return () => h('div', { 'data-owned-import-resource-route': 'games' }, 'Synthetic games import route')
        },
      })

      if (router.hasRoute('games')) router.removeRoute('games')
      router.addRoute({ path: '/games', name: 'games', component: OwnedGamesRoute })
      return {
        context,
        registrationCount: () => registerCount,
        unregistrationCount: () => unregisterCount,
      }
    }

    return {
      wrapper: mountedWrapper,
      router,
      electronApi,
      coordinator,
      tabStateListeners,
      categoriesChangedListeners,
      tabStateUnsubscribe,
      categoriesChangedUnsubscribe,
      tabActivate,
      categoryList,
      importSelectFolderSource,
      importScanFolderSource,
      saveSettingsSpy,
      i18n,
      mountContainer: identifiedMountContainer,
      documentListeners,
      publishProjection,
      installOwnedGamesRoute,
      addDeferredCleanup(cleanup: () => void): void { settleDeferred.push(cleanup) },
      activeTabId(): string { return currentProjection.activeTabId },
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

function requireAddResourcesButton(wrapper: VueWrapper) {
  const button = wrapper.find('button.workspace-start-page__add')
  if (!button.exists()) throw new Error('The public add-resources button is absent from the real start page')
  return button
}

function requireTargetDialog(fixture: Awaited<ReturnType<typeof mountImportEntryApp>>) {
  const dialogs = fixture.wrapper.findAll('[role="dialog"][aria-modal="true"]')
  if (dialogs.length !== 1) throw new Error(`Expected one owned import target dialog, found ${dialogs.length}`)
  return dialogs[0]
}

function requireTargetPage(
  fixture: Awaited<ReturnType<typeof mountImportEntryApp>>,
  pageLabel: string,
) {
  const item = fixture.wrapper.findAll('.target-page-item')
    .find((candidate) => candidate.text().includes(pageLabel))
  if (!item) throw new Error(`The expected synthetic target page is absent: ${pageLabel}`)
  return item
}

function requireTab(wrapper: VueWrapper, title: string) {
  const tab = wrapper.findAll('[role="tab"]')
    .find((candidate) => candidate.text().includes(title))
  if (!tab) throw new Error(`The real TabBar tab is absent: ${title}`)
  return tab
}

function requireSidebarImportEntry(wrapper: VueWrapper) {
  const navigation = wrapper.findAll('nav[aria-label="主导航"]')
  if (navigation.length !== 1) {
    throw new Error(`Expected one real primary navigation, found ${navigation.length}`)
  }
  const primaryNavigation = navigation[0]
  if (!primaryNavigation) throw new Error('The real primary navigation is absent')

  const entries = primaryNavigation.findAll('button[data-nav-action="batch-import"]')
  if (entries.length !== 1) {
    throw new Error(`Expected one public sidebar batch-import button, found ${entries.length}`)
  }

  const button = entries[0]
  if (!button) throw new Error('The public sidebar batch-import button is absent')
  const accessibleName = button.attributes('aria-label')?.trim()
  if (!accessibleName) {
    throw new Error('The public sidebar batch-import button has no accessible name')
  }
  return button
}

function requireSingleImportHost(fixture: Awaited<ReturnType<typeof mountImportEntryApp>>) {
  expect(fixture.wrapper.findAllComponents(GlobalBatchImportHost)).toHaveLength(1)
  expect(fixture.wrapper.findAll('.batch-import-overlay')).toHaveLength(1)
  expect(fixture.wrapper.findAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1)
}

async function openFromStartPage(fixture: Awaited<ReturnType<typeof mountImportEntryApp>>) {
  const button = requireAddResourcesButton(fixture.wrapper)
  ;(button.element as HTMLButtonElement).focus()
  await button.trigger('click')
  await flushPromises()
  await nextTick()
  return button
}

async function openFromSidebar(fixture: Awaited<ReturnType<typeof mountImportEntryApp>>) {
  const item = requireSidebarImportEntry(fixture.wrapper)
  await item.trigger('click')
  await flushPromises()
  await nextTick()
  return item
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
  vi.useRealTimers()
})

describe('新标签页添加资源复用现有全局导入闭环', () => {
  it('confirmed start A 的真实添加资源点击打开唯一宿主和正确合成目标，不改标签或主页路由', async () => {
    const fixture = await mountImportEntryApp(makeProjection(1, START_A.id, [HOME_TAB, START_A]))
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(1)
    expect(fixture.wrapper.findAllComponents(GlobalBatchImportHost)).toHaveLength(1)
    requireStartPage(fixture.wrapper)

    const routeBefore = fixture.router.currentRoute.value.fullPath
    const saveCallsBefore = fixture.saveSettingsSpy.mock.calls.length
    const tabReadsBefore = fixture.electronApi.tabGetAll.mock.calls.length
    expect(fixture.activeTabId()).toBe(START_A.id)
    expect(fixture.coordinator.state.phase).toBe('idle')

    await openFromStartPage(fixture)

    requireSingleImportHost(fixture)
    expect(requireTargetDialog(fixture).attributes('aria-label')).toBe(fixture.i18n.global.t('nav.batchImport'))
    expect(fixture.wrapper.text()).toContain('合成游戏分类')
    expect(fixture.wrapper.text()).toContain('合成软件分类')
    expect(fixture.wrapper.text()).not.toContain('隐藏视频分类')
    expect(fixture.coordinator.state.availablePages.map((page) => page.id)).toContain('games')
    expect(fixture.coordinator.state.availablePages.find((page) => page.id === 'games')?.resourceTypes).toEqual(['Game'])
    expect(fixture.activeTabId()).toBe(START_A.id)
    expect(fixture.electronApi.tabGetAll).toHaveBeenCalledTimes(tabReadsBefore)
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(saveCallsBefore)
  })

  it('重复点击、旧首页事件和真实侧栏入口复用一个操作；关闭、Escape 后能重开并恢复焦点', async () => {
    const fixture = await mountImportEntryApp(makeProjection(1, START_A.id, [HOME_TAB, START_A]))
    const baseline = captureBackgroundAttributes(fixture.mountContainer)
    const addButton = requireAddResourcesButton(fixture.wrapper)
    ;(addButton.element as HTMLButtonElement).focus()
    await addButton.trigger('click')
    await flushPromises()
    await nextTick()
    requireSingleImportHost(fixture)
    const operationId = fixture.coordinator.state.operationId
    const isolatedMain = fixture.wrapper.find('main.grm-desktop-frame__main')
    expect(isolatedMain.exists()).toBe(true)
    expect((isolatedMain.element as HTMLElement).hasAttribute('inert')).toBe(true)
    expect((isolatedMain.element as HTMLElement).getAttribute('aria-hidden')).toBe('true')

    await addButton.trigger('click')
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await flushPromises()
    await nextTick()
    requireSingleImportHost(fixture)
    expect(fixture.coordinator.state.operationId).toBe(operationId)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')

    await fixture.wrapper.get('button.batch-import__close-btn').trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(document.activeElement).toBe(addButton.element)
    expectBackgroundAttributesRestored(baseline)

    await addButton.trigger('click')
    requireSingleImportHost(fixture)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    await nextTick()
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(document.activeElement).toBe(addButton.element)
    expectBackgroundAttributesRestored(baseline)

    await requireTab(fixture.wrapper, HOME_TAB.title).trigger('click')
    await flushPromises()
    expect(fixture.tabActivate).toHaveBeenCalledWith(HOME_TAB.id)
    fixture.publishProjection(makeProjection(2, HOME_TAB.id, [HOME_TAB, START_A]))
    await flushPromises()
    await nextTick()
    await openFromSidebar(fixture)
    requireSingleImportHost(fixture)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
  })

  it('选择 games 后必须在同一 start A 显示真实受控资源路由和已注册 context，再调用合成空扫描', async () => {
    const fixture = await mountImportEntryApp(makeProjection(1, START_A.id, [HOME_TAB, START_A]))
    const ownedRoute = fixture.installOwnedGamesRoute()
    const routeBefore = fixture.router.currentRoute.value.fullPath
    const saveCallsBefore = fixture.saveSettingsSpy.mock.calls.length
    expect(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceTypeValue).toBe('game')

    await openFromStartPage(fixture)
    requireSingleImportHost(fixture)
    await requireTargetPage(fixture, '合成游戏分类').trigger('click')

    await vi.waitFor(() => {
      expect(fixture.router.currentRoute.value.name).toBe('games')
      expect(fixture.wrapper.find('.workspace-start-navigation__route [data-owned-import-resource-route="games"]').exists()).toBe(true)
      expect(fixture.importSelectFolderSource).toHaveBeenCalledTimes(1)
      expect(fixture.importScanFolderSource).toHaveBeenCalledTimes(1)
    }, { timeout: 5000, interval: 25 })
    await flushPromises()
    await nextTick()

    expect(fixture.activeTabId()).toBe(START_A.id)
    expect(fixture.coordinator.state.targetPageId).toBe('games')
    expect(fixture.importSelectFolderSource).toHaveBeenCalledWith({ pageId: 'games', pageResourceType: 'Game' })
    expect(fixture.coordinator.getRegisteredContext('games')).toBe(ownedRoute.context)
    expect(ownedRoute.registrationCount()).toBe(1)
    expect(fixture.electronApi.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    expect(ownedRoute.context.saveData).not.toHaveBeenCalled()
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(saveCallsBefore)
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.router.currentRoute.value.fullPath).not.toBe(routeBefore)
    expect(fixture.coordinator.state.candidates).toEqual([])
  })

  it('A 失去 confirmed 身份并切到 B 时取消旧导入选择，不导航、扫描或激活主页', async () => {
    const fixture = await mountImportEntryApp(makeProjection(1, START_A.id, [HOME_TAB, START_A, START_B]))
    const routeBefore = fixture.router.currentRoute.value.fullPath
    const saveCallsBefore = fixture.saveSettingsSpy.mock.calls.length
    await openFromStartPage(fixture)
    requireSingleImportHost(fixture)

    fixture.publishProjection(makeProjection(2, START_B.id, [HOME_TAB, START_A, START_B]))
    await flushPromises()
    await nextTick()

    expect(fixture.activeTabId()).toBe(START_B.id)
    expect(requireTab(fixture.wrapper, START_B.title).attributes('aria-selected')).toBe('true')
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(1)
    expect(fixture.coordinator.state.phase).toBe('idle')
    expect(fixture.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(fixture.router.currentRoute.value.fullPath).toBe(routeBefore)
    expect(fixture.tabActivate).not.toHaveBeenCalled()
    expect(fixture.importSelectFolderSource).not.toHaveBeenCalled()
    expect(fixture.importScanFolderSource).not.toHaveBeenCalled()
    expect(fixture.saveSettingsSpy).toHaveBeenCalledTimes(saveCallsBefore)
  })

  it('App 在目标选择卸载时精确收口，再证明旧监听未泄漏；迟到扫描不能继续，并保留外部 Router', async () => {
    const dialogFixture = await mountImportEntryApp(
      makeProjection(1, HOME_TAB.id, [HOME_TAB]),
      { trackDocumentListeners: true },
    )
    const listenerTracker = dialogFixture.documentListeners
    if (!listenerTracker) throw new Error('Owned document listener tracker was not installed')
    const backgroundBaseline = captureBackgroundAttributes(dialogFixture.mountContainer)
    const dialogAddStart = listenerTracker.add.mock.calls.length
    await openFromSidebar(dialogFixture)
    requireSingleImportHost(dialogFixture)
    const dialog = requireTargetDialog(dialogFixture)
    expect(dialog.exists()).toBe(true)

    dialogFixture.unmount()
    expect(dialogFixture.coordinator.state.phase).toBe('idle')
    expect(dialogFixture.coordinator.state.visible).toBe(false)
    expect(dialogFixture.mountContainer.querySelector('.grm-desktop-frame-host')).toBeNull()
    expectBackgroundAttributesRestored(backgroundBaseline)

    const modalRegistrations = listenerTracker.add.mock.calls.slice(dialogAddStart)
      .filter(([type, _listener, options]) => (type === 'keydown' || type === 'focusin') && isCaptureEnabled(options))
    expect(modalRegistrations.map(([type]) => type).sort()).toEqual(['focusin', 'keydown'])
    for (const [type, listener, options] of modalRegistrations) {
      const exactRemovalExists = listenerTracker.remove.mock.calls.some(([removedType, removedListener, removedOptions]) =>
        removedType === type
        && removedListener === listener
        && isCaptureEnabled(removedOptions) === isCaptureEnabled(options),
      )
      expect(exactRemovalExists, `the owned ${type} listener should be removed by its original reference`).toBe(true)
    }

    await dialogFixture.coordinator.openFromGlobal([
      { id: 'games', name: '合成游戏分类', icon: 'game', resourceTypes: ['Game'] },
    ])
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(dialogFixture.coordinator.state.phase).toBe('selecting-target')
    dialogFixture.coordinator.close()
    await dialogFixture.router.push({ name: 'fixture-external' })
    expect(dialogFixture.router.currentRoute.value.name).toBe('fixture-external')
    await dialogFixture.dispose()

    const scanFixture = await mountImportEntryApp(makeProjection(1, HOME_TAB.id, [HOME_TAB]))
    const ownedRoute = scanFixture.installOwnedGamesRoute()
    const sourceGate = deferred<SourceSelectionResult>()
    scanFixture.addDeferredCleanup(() => sourceGate.resolve({ success: false, code: 'SYNTHETIC_FIXTURE_CLEANUP' }))
    scanFixture.importSelectFolderSource.mockImplementation(() => sourceGate.promise)
    await openFromSidebar(scanFixture)
    await requireTargetPage(scanFixture, '合成游戏分类').trigger('click')

    await vi.waitFor(() => {
      expect(scanFixture.wrapper.find('[data-owned-import-resource-route="games"]').exists()).toBe(true)
      expect(scanFixture.importSelectFolderSource).toHaveBeenCalledTimes(1)
      expect(scanFixture.coordinator.state.phase).toBe('scanning')
    }, { timeout: 5000, interval: 25 })

    scanFixture.unmount()
    expect(scanFixture.coordinator.state.phase).toBe('idle')
    expect(scanFixture.coordinator.getRegisteredContext('games')).toBeUndefined()
    expect(ownedRoute.context.onCleanup).toHaveBeenCalledTimes(1)
    expect(ownedRoute.context.saveData).not.toHaveBeenCalled()

    sourceGate.resolve(SYNTHETIC_SOURCE_SELECTION)
    await flushPromises()
    await nextTick()
    expect(scanFixture.importScanFolderSource).not.toHaveBeenCalled()
    expect(scanFixture.coordinator.state.phase).toBe('idle')
    await scanFixture.router.push({ name: 'fixture-external' })
    expect(scanFixture.router.currentRoute.value.name).toBe('fixture-external')
  })
})
