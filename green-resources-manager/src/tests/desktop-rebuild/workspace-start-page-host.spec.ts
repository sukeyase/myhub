import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type {
  CategoryEnvelope,
  CategoryRecord,
  CategoryTagFacet,
  CategoryTagFacetsResult,
  CategoriesChangedPayload,
} from '../../types/category'
import type { PageConfig } from '../../types/page'
import WorkspaceStartPage from '../../components/workspace-tabs/WorkspaceStartPage.vue'

type SurfaceStatus = 'confirmed' | 'pending' | 'unknown'

interface HostTab {
  id: string
  title: string
  kind?: string
  isHome?: boolean
}

interface HostProjection {
  revision: number
  activeTabId: string
  activeSurfaceStatus: SurfaceStatus
  tabs: HostTab[]
  pendingTabId?: string | null
}

type TabStateListener = (projection: HostProjection) => void
type CategoriesChangedListener = (payload: CategoriesChangedPayload) => void
type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
}

interface FacetRequest {
  categoryId: string
  resolve(value: FacetResponse): void
  reject(reason?: unknown): void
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
const BROWSER_TAB: HostTab = { id: 'browser-a', title: '浏览器', kind: 'browser-view' }
const FOLDER_TAB: HostTab = { id: 'folder-a', title: '文件夹', kind: 'folder-route' }

function projection(
  revision: number,
  activeTabId: string,
  tabs: HostTab[],
  activeSurfaceStatus: SurfaceStatus = 'confirmed',
): HostProjection {
  return { revision, activeTabId, activeSurfaceStatus, tabs }
}

const CUSTOM_ROOT_A = 'custom-2026100201-abcdef12'
const CUSTOM_ROOT_B = 'custom-2026100202-1234abcd'
const CUSTOM_HIDDEN_ROOT = 'custom-2026100203-00000003'
const CUSTOM_CHILD = 'custom-2026100204-00000004'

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
  categoryRecord('games', 'system', '游戏登记名', 'game', 20),
  categoryRecord('software', 'system', '软件登记名', 'software', 10),
  categoryRecord('videos', 'system', '隐藏系统分类', 'video', 1, { isHidden: true }),
  categoryRecord(CUSTOM_ROOT_B, 'custom', '自定义根乙', 'folder', 3),
  categoryRecord(CUSTOM_ROOT_A, 'custom', '自定义根甲', 'folder', 1),
  categoryRecord(CUSTOM_HIDDEN_ROOT, 'custom', '隐藏自定义根', 'folder', 0, { isHidden: true }),
  categoryRecord(CUSTOM_CHILD, 'custom', '自定义子项', 'folder', 0, { parentId: CUSTOM_ROOT_A }),
  categoryRecord('custom-invalid', 'custom', '非法自定义 ID', 'folder', 2),
]

const SYNTHETIC_PAGES: PageConfig[] = [
  { id: 'games', name: '旧游戏配置名', icon: 'game', type: 'Game', order: 1 },
  { id: 'software', name: '旧软件配置名', icon: 'software', type: 'Software', order: 2 },
  { id: 'videos', name: '旧视频配置名', icon: 'video', type: 'Video', order: 3 },
  { id: 'other', name: '其他配置名', icon: 'folder', type: 'Other', order: 4 },
  { id: 'invalid-page-id', name: '非法页面 ID', icon: 'folder', type: 'Other', order: 5 },
]

const activeFixtures = new Set<{ dispose: () => Promise<void> }>()
let rendererTimerPrimed = false

type StartHostTraceBoundary = 'fixture-return' | 'case-1-before-assertions' | 'case-2-before-assertions' | 'owned-unmount'

interface StartHostTraceSurface {
  exists: boolean
  inlineDisplay: string | null
  isVisible: boolean
}

interface StartHostTraceSnapshot {
  bootOverlayExists: boolean
  tab: StartHostTraceSurface
  main: StartHostTraceSurface
  workspaceStartPageCount: number
  ioCalls: {
    categoryList: number
    tabGetAll: number
    initialize: number
    getPages: number
  }
}

function traceWorkspaceStartHost(
  boundary: StartHostTraceBoundary,
  readSnapshot: () => StartHostTraceSnapshot,
): void {
  if (process.env.GRM_START_HOST_TRACE !== '1') return
  try {
    console.error('[GRM_START_HOST_TRACE:stage3]', JSON.stringify({ stage: 'stage3', boundary, ...readSnapshot() }))
  } catch {
    console.error('[GRM_START_HOST_TRACE:stage3]', JSON.stringify({ stage: 'stage3', boundary, traceReadFailed: true }))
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

function successfulFacets(categoryId: string, facets: CategoryTagFacet[]): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

async function mountWorkspaceStartPageHost(initialProjection: HostProjection) {
  await primeVueRendererTimer()

  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const tabStateListeners = new Set<TabStateListener>()
  const categoriesChangedListeners = new Set<CategoriesChangedListener>()
  const restoreActions: Array<() => void> = []
  const settleDeferred: Array<() => void> = []
  const facetRequests: FacetRequest[] = []
  let currentProjection = initialProjection
  let wrapper: VueWrapper | null = null
  let disposed = false
  let didUnmount = false
  let coordinatorModule: typeof import('../../composables/useBatchImportCoordinator') | null = null
  let appearanceManager: typeof import('../../composables/useAppearance').default | null = null
  let mountedContainer: HTMLDivElement | null = null
  let traceBeforeUnmount: () => void = () => undefined

  const appRoot = document.createElement('div')
  let disposeFixture = async (): Promise<void> => undefined
  const fixtureHandle = { dispose: (): Promise<void> => disposeFixture() }
  activeFixtures.add(fixtureHandle)

  const tabStateUnsubscribe = vi.fn()
  const categoriesChangedUnsubscribe = vi.fn()
  const tabActionUnsubscribe = vi.fn()
  const zoomUnsubscribe = vi.fn()
  const safetyKeyUnsubscribe = vi.fn()

  const tabActivate = vi.fn(async (_tabId: string) => ({ success: true }))
  const tabClose = vi.fn(async (_tabId: string) => ({ success: true }))
  const categoryList = vi.fn(async () => ({ ok: true as const, data: { categories: SYNTHETIC_CATEGORIES } }))
  const categoryResourceCounts = vi.fn(async () => ({ ok: true as const, data: { counts: {} } }))
  const categoryTagFacets = vi.fn(({ categoryId }: { categoryId: string }) => {
    const pending = deferred<FacetResponse>()
    facetRequests.push({
      categoryId,
      resolve: pending.resolve,
      reject: pending.reject,
    })
    settleDeferred.push(() => pending.resolve({
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'SYNTHETIC_FIXTURE_SETTLED',
    }))
    return pending.promise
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
  }

  const unmountApp = (): void => {
    if (didUnmount) return
    traceBeforeUnmount()
    wrapper?.unmount()
    wrapper = null
    didUnmount = true
  }

  disposeFixture = async (): Promise<void> => {
    if (disposed) return
    unmountApp()
    for (const settle of settleDeferred.splice(0)) settle()
    await flushPromises()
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

    const { setLanguage, getCurrentLanguage } = await import('../../locales')
    const localeModule = await import('../../locales')
    const i18n = localeModule.default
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
      name: 'WorkspaceStartPageHostFolderRoute',
      methods: {
        captureWorkspaceTabState: async () => ({ success: true }),
      },
      template: '<div data-host-folder-route>Controlled folder route</div>',
    })
    const router: Router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div data-host-home-route>Controlled home route</div>' } },
        {
          path: '/folder/:folderId',
          name: 'folder-tab-route',
          meta: { isFolderWindow: true },
          component: FolderRoute,
        },
      ],
    })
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
      if (!tabBar?.exists() || !createButton?.exists() || !createButton.isVisible()) {
        throw new Error('Controlled App fixture did not reach its visible TabBar after initialization')
      }
      const bootOverlayExists = wrapper?.find('.grm-desktop-boot-overlay').exists() === true
      const tabBarDisplay = tabBar?.exists() ? (tabBar.element as HTMLElement).style.display : 'none'
      const mainSurface = wrapper?.find('.grm-desktop-frame__main-surface')
      const mainSurfaceDisplay = mainSurface?.exists() ? (mainSurface.element as HTMLElement).style.display : 'none'
      if (bootOverlayExists || tabBarDisplay === 'none' || !mainSurface?.exists() || mainSurfaceDisplay === 'none') {
        throw new Error('Controlled App fixture did not reach boot-complete TabBar and main surface visibility')
      }
      if (tabStateListeners.size !== 1 || categoriesChangedListeners.size !== 1) {
        throw new Error('Controlled App fixture did not install its single tab and category registry subscriptions')
      }
    }, { timeout: 5000, interval: 25 })

    const mountedWrapper = wrapper
    if (!mountedWrapper) throw new Error('Controlled App fixture was unmounted before readiness')
    const identifiedMountContainer = appRoot.firstElementChild
    if (
      appRoot.childNodes.length !== 1
      || !(identifiedMountContainer instanceof HTMLDivElement)
      || appRoot.firstChild !== identifiedMountContainer
      || !identifiedMountContainer.querySelector('.grm-desktop-frame-host')
    ) {
      throw new Error('Owned VTU mount container did not contain the real App/DesktopFrame surface')
    }
    mountedContainer = identifiedMountContainer

    const traceHost = (boundary: StartHostTraceBoundary): void => traceWorkspaceStartHost(boundary, () => {
      const surfaceSnapshot = (selector: string): StartHostTraceSurface => {
        const surface = mountedWrapper.find(selector)
        if (!surface.exists()) return { exists: false, inlineDisplay: null, isVisible: false }
        return {
          exists: true,
          inlineDisplay: (surface.element as HTMLElement).style.display,
          isVisible: surface.isVisible(),
        }
      }

      return {
        bootOverlayExists: identifiedMountContainer.querySelector('.grm-desktop-boot-overlay') !== null,
        tab: surfaceSnapshot('.grm-desktop-tabs'),
        main: surfaceSnapshot('.grm-desktop-frame__main-surface'),
        workspaceStartPageCount: mountedWrapper.findAllComponents(WorkspaceStartPage).length,
        ioCalls: {
          categoryList: categoryList.mock.calls.length,
          tabGetAll: electronApi.tabGetAll.mock.calls.length,
          initialize: initializeSpy.mock.calls.length,
          getPages: pagesSpy.mock.calls.length,
        },
      }
    })
    traceHost('fixture-return')
    traceBeforeUnmount = () => traceHost('owned-unmount')

    return {
      wrapper: mountedWrapper,
      router,
      i18n,
      electronApi,
      facetRequests,
      appRoot,
      mountedContainer: identifiedMountContainer,
      tabStateListeners,
      categoriesChangedListeners,
      tabStateUnsubscribe,
      categoriesChangedUnsubscribe,
      categoryList,
      categoryResourceCounts,
      categoryTagFacets,
      tabActivate,
      tabClose,
      traceHost,
      publishProjection(nextProjection: HostProjection): void {
        currentProjection = nextProjection
        for (const listener of [...tabStateListeners]) listener(nextProjection)
      },
      publishCategoriesChanged(payload: CategoriesChangedPayload): void {
        for (const listener of [...categoriesChangedListeners]) listener(payload)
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
    .find((candidate) => candidate.text().includes(label))
  if (!button) throw new Error('Visible category button was not found: ' + label)
  return button
}

function requireTab(wrapper: VueWrapper, title: string) {
  const tab = wrapper.findAll('[role="tab"]')
    .find((candidate) => candidate.text().includes(title))
  if (!tab) throw new Error('Visible workspace tab was not found: ' + title)
  return tab
}

async function activateTab(
  fixture: Awaited<ReturnType<typeof mountWorkspaceStartPageHost>>,
  tab: HostTab,
  nextProjection: HostProjection,
): Promise<void> {
  await requireTab(fixture.wrapper, tab.title).trigger('click')
  await flushPromises()
  expect(fixture.tabActivate).toHaveBeenCalledWith(tab.id)
  fixture.publishProjection(nextProjection)
  await flushPromises()
  await nextTick()
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
  vi.useRealTimers()
})

describe('真实 App 新标签页起始页宿主公开合同', () => {
  it('只在可信确认的 start-page 投影中渲染一次真实页面并尊重旧版本门禁', async () => {
    const initial = projection(10, START_A.id, [HOME_TAB, START_A])
    const fixture = await mountWorkspaceStartPageHost(initial)
    fixture.traceHost('case-1-before-assertions')

    expect(fixture.electronApi.tabGetAll).toHaveBeenCalledTimes(1)
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(1)
    const page = requireStartPage(fixture.wrapper)
    const expectedTitle = fixture.i18n.global.t('app.workspaceStart.title')
    expect(page.get('.workspace-start-page__title').text()).toBe(expectedTitle)
    expect(expectedTitle).not.toBe('app.workspaceStart.title')
    expect(fixture.wrapper.find('[data-host-home-route]').exists()).toBe(false)
    expect(fixture.wrapper.find('main.grm-desktop-frame__main').element.contains(page.element)).toBe(true)

    fixture.publishProjection(projection(9, HOME_TAB.id, [HOME_TAB]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(1)
    expect(fixture.wrapper.find('[data-host-home-route]').exists()).toBe(false)

    fixture.publishProjection(projection(11, HOME_TAB.id, [HOME_TAB]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)
    expect(fixture.wrapper.find('[data-host-home-route]').exists()).toBe(true)

    fixture.publishProjection(projection(12, BROWSER_TAB.id, [HOME_TAB, BROWSER_TAB]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)
    expect(fixture.wrapper.find('[data-host-home-route]').exists()).toBe(false)

    await fixture.router.push({ name: 'folder-tab-route', params: { folderId: 'synthetic-folder' }, query: { workspaceTabId: FOLDER_TAB.id } })
    fixture.publishProjection(projection(13, FOLDER_TAB.id, [HOME_TAB, FOLDER_TAB]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.find('[data-host-folder-route]').exists()).toBe(true)
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)

    fixture.publishProjection(projection(14, START_A.id, [HOME_TAB, START_A], 'pending'))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)
    expect(fixture.wrapper.find('[data-host-folder-route]').exists()).toBe(false)

    fixture.publishProjection(projection(15, START_A.id, [HOME_TAB, START_A], 'unknown'))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)

    fixture.publishProjection(projection(16, 'removed-start', [HOME_TAB, START_A]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.findAllComponents(WorkspaceStartPage)).toHaveLength(0)
  })

  it('沿现有分类注册表顺序渲染有效类别，点击后只请求该类 Tag 并只显示安全文案', async () => {
    const fixture = await mountWorkspaceStartPageHost(projection(1, START_A.id, [HOME_TAB, START_A]))
    fixture.traceHost('case-2-before-assertions')
    expect(fixture.categoryList).toHaveBeenCalledTimes(1)
    expect(fixture.categoryResourceCounts).not.toHaveBeenCalled()
    expect(fixture.categoryTagFacets).not.toHaveBeenCalled()

    const labels = fixture.wrapper.findAll('.workspace-start-page__category-label').map((item) => item.text())
    expect(labels).toEqual([
      '软件登记名',
      '游戏登记名',
      '其他配置名',
      '自定义根甲',
      '自定义根乙',
    ])
    expect(fixture.wrapper.text()).not.toContain('隐藏系统分类')
    expect(fixture.wrapper.text()).not.toContain('隐藏自定义根')
    expect(fixture.wrapper.text()).not.toContain('自定义子项')
    expect(fixture.wrapper.text()).not.toContain('非法页面 ID')
    expect(fixture.wrapper.text()).not.toContain('非法自定义 ID')

    const games = requireCategoryButton(fixture.wrapper, '游戏登记名')
    expect(games.get('svg.app-icon').attributes('data-icon-key')).toBe('game')
    expect(games.get('svg.app-icon').find('path').exists()).toBe(true)
    expect(games.find('.adaptive-theme-icon__asset').exists()).toBe(false)
    await games.trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(fixture.categoryTagFacets).toHaveBeenCalledWith({ categoryId: 'games' })
    expect(fixture.facetRequests[0]?.categoryId).toBe('games')

    const privateCanonical = 'CANONICAL_PRIVATE_GAMES_8f61'
    fixture.facetRequests[0]?.resolve(successfulFacets('games', [
      { tagCanonical: privateCanonical, tagDisplay: '动作角色扮演', count: 7 },
    ]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.text()).toContain('动作角色扮演')
    expect(fixture.wrapper.text()).toContain('7')
    expect(fixture.wrapper.text()).not.toContain(privateCanonical)
    expect(fixture.wrapper.findAll('.workspace-start-page__tag').length).toBeGreaterThan(0)

    const displayedTag = fixture.wrapper.findAll('button.workspace-start-page__tag')
      .find((button) => button.text().includes('动作角色扮演'))
    if (!displayedTag) throw new Error('Safe Tag display was not rendered as an interactive facet')
    await displayedTag.trigger('click')
    await nextTick()
    expect(displayedTag.attributes('aria-pressed')).toBe('true')
    expect(fixture.wrapper.text()).not.toContain(privateCanonical)
  })

  it('通过真实 TabBar 保持两个 start-tab 的类别、Tag 和原始搜索输入彼此独立', async () => {
    const tabs = [HOME_TAB, START_A, START_B]
    const fixture = await mountWorkspaceStartPageHost(projection(1, START_A.id, tabs))

    await requireCategoryButton(fixture.wrapper, '游戏登记名').trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(1)
    expect(fixture.facetRequests[0]?.categoryId).toBe('games')

    await activateTab(fixture, START_B, projection(2, START_B.id, tabs))
    await requireCategoryButton(fixture.wrapper, '软件登记名').trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(2)
    expect(fixture.facetRequests[1]?.categoryId).toBe('software')

    const searchInputB = fixture.wrapper.get('input.workspace-start-page__search-input')
    await searchInputB.setValue('  B 的原始查询  ')
    expect((searchInputB.element as HTMLInputElement).value).toBe('  B 的原始查询  ')

    fixture.facetRequests[0]?.resolve(successfulFacets('games', [
      { tagCanonical: 'LATE_GAMES_CANONICAL_A', tagDisplay: '迟到的游戏标签', count: 3 },
    ]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.text()).not.toContain('迟到的游戏标签')

    const softwareCanonical = 'PRIVATE_SOFTWARE_CANONICAL_B'
    fixture.facetRequests[1]?.resolve(successfulFacets('software', [
      { tagCanonical: softwareCanonical, tagDisplay: '本类软件标签', count: 4 },
    ]))
    await flushPromises()
    await nextTick()
    const softwareTag = fixture.wrapper.findAll('button.workspace-start-page__tag')
      .find((button) => button.text().includes('本类软件标签'))
    if (!softwareTag) throw new Error('Software Tag facet was not rendered from its own active category')
    await softwareTag.trigger('click')
    await nextTick()
    expect(softwareTag.attributes('aria-pressed')).toBe('true')

    await activateTab(fixture, START_A, projection(3, START_A.id, tabs))
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value).toBe('')
    expect(requireCategoryButton(fixture.wrapper, '游戏登记名').attributes('aria-pressed')).toBe('true')
    expect(requireCategoryButton(fixture.wrapper, '软件登记名').attributes('aria-pressed')).toBe('false')
    expect(fixture.facetRequests).toHaveLength(3)
    expect(fixture.facetRequests[2]?.categoryId).toBe('games')
    fixture.facetRequests[2]?.resolve(successfulFacets('games', [
      { tagCanonical: 'PRIVATE_GAMES_CANONICAL_A', tagDisplay: '游戏独立标签', count: 2 },
    ]))
    await flushPromises()
    await nextTick()
    const gameTag = fixture.wrapper.findAll('button.workspace-start-page__tag')
      .find((button) => button.text().includes('游戏独立标签'))
    if (!gameTag) throw new Error('Games Tag facet was not reloaded for its active start tab')
    await gameTag.trigger('click')
    const searchInputA = fixture.wrapper.get('input.workspace-start-page__search-input')
    await searchInputA.setValue('A 的独立查询')
    expect(gameTag.attributes('aria-pressed')).toBe('true')

    await activateTab(fixture, START_B, projection(4, START_B.id, tabs))
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value).toBe('  B 的原始查询  ')
    expect(requireCategoryButton(fixture.wrapper, '软件登记名').attributes('aria-pressed')).toBe('true')
    expect(requireCategoryButton(fixture.wrapper, '游戏登记名').attributes('aria-pressed')).toBe('false')
    expect(fixture.facetRequests).toHaveLength(4)
    expect(fixture.facetRequests[3]?.categoryId).toBe('software')
    fixture.facetRequests[3]?.resolve(successfulFacets('software', [
      { tagCanonical: softwareCanonical, tagDisplay: '本类软件标签', count: 4 },
    ]))
    await flushPromises()
    await nextTick()
    const restoredSoftwareTag = fixture.wrapper.findAll('button.workspace-start-page__tag')
      .find((button) => button.text().includes('本类软件标签'))
    if (!restoredSoftwareTag) throw new Error('Software Tag facet was not restored for its own tab')
    expect(restoredSoftwareTag.attributes('aria-pressed')).toBe('true')

    await fixture.wrapper.get('button[aria-label="关闭工作区乙"]').trigger('click')
    await flushPromises()
    expect(fixture.tabClose).toHaveBeenCalledWith(START_B.id)
    fixture.publishProjection(projection(5, START_A.id, [HOME_TAB, START_A]))
    await flushPromises()
    await nextTick()
    fixture.publishProjection(projection(6, START_B.id, [HOME_TAB, START_A, START_B]))
    await flushPromises()
    await nextTick()
    expect((fixture.wrapper.get('input.workspace-start-page__search-input').element as HTMLInputElement).value).toBe('')
    expect(requireCategoryButton(fixture.wrapper, '软件登记名').attributes('aria-pressed')).toBe('false')
    expect(requireCategoryButton(fixture.wrapper, '游戏登记名').attributes('aria-pressed')).toBe('false')
  })

  it('经唯一分类广播重试并刷新当前 Tag，卸载退订且忽略未完成请求', async () => {
    const fixture = await mountWorkspaceStartPageHost(projection(1, START_A.id, [HOME_TAB, START_A]))
    await requireCategoryButton(fixture.wrapper, '游戏登记名').trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(1)
    fixture.facetRequests[0]?.resolve({
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'PRIVATE_SYNTHETIC_DATABASE_DETAIL',
    })
    await flushPromises()
    await nextTick()
    const errorText = fixture.i18n.global.t('app.workspaceStart.tagsError')
    expect(fixture.wrapper.text()).toContain(errorText)
    expect(fixture.wrapper.text()).not.toContain('DATABASE_ERROR')
    expect(fixture.wrapper.text()).not.toContain('PRIVATE_SYNTHETIC_DATABASE_DETAIL')

    await fixture.wrapper.get('button.workspace-start-page__retry').trigger('click')
    await flushPromises()
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(2)
    expect(fixture.facetRequests[1]?.categoryId).toBe('games')
    fixture.facetRequests[1]?.resolve(successfulFacets('games', [
      { tagCanonical: 'RETRY_PRIVATE_CANONICAL', tagDisplay: '重试后的本类标签', count: 1 },
    ]))
    await flushPromises()
    await nextTick()
    expect(fixture.wrapper.text()).toContain('重试后的本类标签')
    expect(fixture.electronApi.onCategoriesChanged).toHaveBeenCalledTimes(1)
    expect(fixture.categoriesChangedListeners.size).toBe(1)

    vi.useFakeTimers()
    fixture.publishCategoriesChanged({ changeType: 'tags' })
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(119)
    expect(fixture.facetRequests).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    await nextTick()
    expect(fixture.facetRequests).toHaveLength(3)
    expect(fixture.facetRequests[2]?.categoryId).toBe('games')

    const pageElement = requireStartPage(fixture.wrapper).element
    fixture.unmount()
    expect(pageElement.isConnected).toBe(false)
    expect(fixture.mountedContainer.querySelector('.workspace-start-page')).toBeNull()
    expect(fixture.tabStateListeners.size).toBe(0)
    expect(fixture.categoriesChangedListeners.size).toBe(0)
    expect(fixture.tabStateUnsubscribe).toHaveBeenCalledTimes(1)
    expect(fixture.categoriesChangedUnsubscribe).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    fixture.facetRequests[2]?.resolve(successfulFacets('games', [
      { tagCanonical: 'LATE_AFTER_UNMOUNT_PRIVATE', tagDisplay: '卸载后的迟到标签', count: 9 },
    ]))
    await flushPromises()
    expect(fixture.categoryTagFacets).toHaveBeenCalledTimes(3)
    expect(fixture.mountedContainer.querySelector('.workspace-start-page')).toBeNull()
  })
})
