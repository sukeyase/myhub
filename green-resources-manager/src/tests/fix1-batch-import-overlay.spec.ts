/**
 * Fix1 owned contract: shared batch-import overlay styles and the real App/host close lifecycle.
 *
 * PageConfigLoader captures window.electronAPI at module evaluation. The owned fixture therefore
 * installs a closed, in-memory JSON reader before importing either PageConfigLoader or App.vue.
 * The reader only serves the eleven literal page-config keys below; it never resolves or opens a
 * path supplied by a caller.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, nextTick, type App as VueApp } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig as LoaderPageConfig } from '../configs/pages/PageConfigLoader'
import type { WorkspaceTab, WorkspaceTabProjection } from '../types/workspace-tab'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(), toast: vi.fn(), native: vi.fn(), success: vi.fn(),
    error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  },
}))

const ROOT = process.cwd()

interface PageSeed {
  fileName: string
  id: string
  name: string
  icon: string
  resourceTypes: readonly string[]
}

const OWNED_PAGE_SEEDS: readonly PageSeed[] = [
  { fileName: 'singleImagePage.json', id: 'single-image', name: '合成单图', icon: 'icon:single-image', resourceTypes: ['SingleImage'] },
  { fileName: 'websitePage.json', id: 'websites', name: '合成网站', icon: 'icon:website', resourceTypes: ['Website'] },
  { fileName: 'imagePage.json', id: 'images', name: '合成图片', icon: 'icon:image', resourceTypes: ['Image', 'Manga'] },
  { fileName: 'softwarePage.json', id: 'software', name: '合成软件', icon: 'icon:software', resourceTypes: ['Software'] },
  { fileName: 'gamePage.json', id: 'games', name: '合成游戏', icon: 'icon:game', resourceTypes: ['Game'] },
  { fileName: 'videoPage.json', id: 'videos', name: '合成视频', icon: 'icon:video', resourceTypes: ['Video'] },
  { fileName: 'animePage.json', id: 'anime-series', name: '合成番剧', icon: 'icon:anime', resourceTypes: ['Anime'] },
  { fileName: 'novelPage.json', id: 'novels', name: '合成小说', icon: 'icon:novel', resourceTypes: ['Novel'] },
  { fileName: 'audioPage.json', id: 'audio', name: '合成音频', icon: 'icon:audio', resourceTypes: ['Audio'] },
  { fileName: 'otherPage.json', id: 'other', name: '合成其他', icon: 'icon:other', resourceTypes: ['Other'] },
]

function makePageConfig(seed: PageSeed): LoaderPageConfig {
  return {
    id: seed.id,
    name: seed.name,
    icon: seed.icon,
    description: 'Owned in-memory page fixture',
    settingsKey: seed.id,
    defaultPageSize: 20,
    resourceTypes: [...seed.resourceTypes],
    displayLayoutConfig: { minWidth: 80, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' }],
    emptyStateConfig: {
      icon: seed.icon,
      title: '合成空状态',
      description: 'Owned in-memory page fixture',
      buttonText: '合成操作',
      buttonAction: 'showAddDialog',
    },
    toolbarConfig: { items: [] },
    dialogConfig: {
      addTitle: '合成新增',
      editTitle: '合成编辑',
      addButtonText: '合成新增',
      editButtonText: '合成保存',
    },
    filterConfig: [],
  }
}

const OWNED_PAGE_JSON_READERS = new Map<string, () => unknown>([
  ['configs/pages/pageOrder.json', () => OWNED_PAGE_SEEDS.map((seed, index) => ({
    fileName: seed.fileName,
    order: index + 1,
    isDefault: true,
    isHidden: false,
  }))],
])

for (const seed of OWNED_PAGE_SEEDS) {
  OWNED_PAGE_JSON_READERS.set('configs/pages/' + seed.fileName, () => makePageConfig(seed))
}

const HOME_TAB: WorkspaceTab = {
  id: 'home-tab',
  kind: 'home',
  title: '主页',
  isHome: true,
  initialFolderKey: null,
  currentRouteKey: null,
  pendingRouteKey: null,
  route: null,
  url: null,
  state: {
    selectionId: null,
    selectedIds: [],
    searchQuery: '',
    sortBy: 'name',
    pageIndex: 0,
    expandedFolderIds: [],
    scrollTop: 0,
    detail: { open: false, resourceId: null, pageIndex: 0 },
  },
}

const HOME_PROJECTION: WorkspaceTabProjection = {
  revision: 0,
  opId: 0,
  activeTabId: HOME_TAB.id,
  pendingTabId: null,
  activeSurfaceStatus: 'confirmed',
  tabs: [HOME_TAB],
}

const APP_ROOT_ATTRIBUTE_NAMES = [
  'lang',
  'data-theme',
  'data-color-scheme',
  'data-theme-pack',
  'data-density',
  'data-radius',
  'data-shadow',
] as const

const APP_ROOT_STYLE_NAMES = [
  'color-scheme',
  'font-size',
  '--theme-background-image',
  '--theme-character-image',
  '--color-accent',
] as const

const BODY_STYLE_NAMES = ['cursor', 'user-select'] as const
const STORAGE_KEYS = ['app-language', 'butter-manager-theme'] as const

interface ElementAttributeSnapshot {
  element: HTMLElement
  hadInert: boolean
  ariaHidden: string | null
}

interface NamedAttributeSnapshot {
  name: string
  present: boolean
  value: string | null
}

interface StylePropertySnapshot {
  name: string
  value: string
  priority: string
}

interface CleanupAction {
  label: string
  run: () => void | Promise<void>
}

type BatchImportCoordinator = ReturnType<
  typeof import('../composables/useBatchImportCoordinator').useBatchImportCoordinator
>
type PageLoader = typeof import('../configs/pages/PageConfigLoader').pageConfigLoader
type OwnedElectronApi = ReturnType<typeof createOwnedElectronApi>['api']

interface OwnedAppFixture {
  api: OwnedElectronApi
  tabStateListeners: Set<(projection: WorkspaceTabProjection) => void>
  mountHost: HTMLDivElement
  opener: HTMLButtonElement
  pinia: Pinia | null
  router: Router | null
  pageLoader: PageLoader | null
  coordinator: BatchImportCoordinator | null
  get wrapper(): VueWrapper | null
  unmountApp(): void
  dispose(): Promise<string[]>
}

function captureAttributes(element: HTMLElement, names: readonly string[]): NamedAttributeSnapshot[] {
  return names.map((name) => ({
    name,
    present: element.hasAttribute(name),
    value: element.getAttribute(name),
  }))
}

function captureStyleProperties(
  style: CSSStyleDeclaration,
  names: readonly string[],
): StylePropertySnapshot[] {
  return names.map((name) => ({
    name,
    value: style.getPropertyValue(name),
    priority: style.getPropertyPriority(name),
  }))
}

function restoreStyleProperty(style: CSSStyleDeclaration, snapshot: StylePropertySnapshot): void {
  if (snapshot.value === '') style.removeProperty(snapshot.name)
  else style.setProperty(snapshot.name, snapshot.value, snapshot.priority)
}

function captureBackgroundAttributes(root: HTMLElement): ElementAttributeSnapshot[] {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
  return elements.map((element) => ({
    element,
    hadInert: element.hasAttribute('inert'),
    ariaHidden: element.getAttribute('aria-hidden'),
  }))
}

function expectBackgroundAttributesRestored(baseline: readonly ElementAttributeSnapshot[]): void {
  for (const snapshot of baseline) {
    if (!snapshot.element.isConnected) continue
    expect(snapshot.element.hasAttribute('inert'), 'owned app inert state should be restored').toBe(snapshot.hadInert)
    expect(snapshot.element.getAttribute('aria-hidden'), 'owned app aria-hidden value should be restored').toBe(snapshot.ariaHidden)
  }
}

function createOwnedElectronApi() {
  const tabStateListeners = new Set<(projection: WorkspaceTabProjection) => void>()
  const readJsonFile = vi.fn(async (filePath: string) => {
    const readOwnedFixture = OWNED_PAGE_JSON_READERS.get(filePath)
    if (!readOwnedFixture) return { success: false, error: 'owned-fixture-file-not-found' }
    return { success: true, data: readOwnedFixture() }
  })

  const api = {
    sqliteSaveSettings: vi.fn(async () => ({ ok: true })),
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: { theme: 'auto' } })),
    sqliteGetUser: vi.fn(async () => ({ ok: true, user: { name: '' } })),
    getAppVersion: vi.fn(async () => '0.0.0'),
    ensureDirectory: vi.fn(async () => ({ success: true })),
    readJsonFile,
    writeJsonFile: vi.fn(async () => ({ success: true })),
    listFiles: vi.fn(async () => ({ success: true, files: [] })),
    deleteFile: vi.fn(async () => ({ success: true })),
    deleteDirectory: vi.fn(async () => ({ success: true })),
    getFileUrl: vi.fn(async () => ({ success: true, url: 'SYNTHETIC_FILE_URL' })),
    readFileAsDataUrl: vi.fn(async () => 'data:image/png;base64,AAAA'),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 0 })),
    tabGetAll: vi.fn(async () => ({ success: true, ...HOME_PROJECTION })),
    onTabStateChanged: vi.fn((listener: (projection: WorkspaceTabProjection) => void) => {
      tabStateListeners.add(listener)
      return () => { tabStateListeners.delete(listener) }
    }),
    onTabAction: vi.fn(() => () => undefined),
    onAppZoomChanged: vi.fn(() => () => undefined),
    onSafetyKeyTriggered: vi.fn(() => () => undefined),
    setAutoLaunch: vi.fn(async () => ({ success: true })),
    getAutoLaunchStatus: vi.fn(async () => ({ enabled: false })),
    getMinimizeToTrayStatus: vi.fn(async () => ({ enabled: false })),
    setMinimizeToTray: vi.fn(async () => ({ success: true })),
    setDisguiseMode: vi.fn(async () => ({ success: true })),
    getDisguiseModeStatus: vi.fn(async () => ({ enabled: false })),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    getSafetyKeyStatus: vi.fn(async () => ({ enabled: false })),
    setScreenshotKey: vi.fn(async () => ({ success: true })),
    getScreenshotKeyStatus: vi.fn(async () => ({ enabled: false })),
    getScreenshotSettings: vi.fn(async () => ({ success: true, settings: {} })),
    setScreenshotSettings: vi.fn(async () => ({ success: true })),
    setShowWindowShortcut: vi.fn(async () => ({ success: true })),
    getShowWindowShortcutStatus: vi.fn(async () => ({ enabled: false })),
    selectDirectory: vi.fn(async () => ({ success: false })),
    selectFile: vi.fn(async () => ({ success: false })),
    selectFileWithExtensions: vi.fn(async () => ({ success: false })),
    openFolder: vi.fn(async () => ({ success: false })),
    openExternal: vi.fn(async () => ({})),
    copyDirectory: vi.fn(async () => ({ success: false })),
    getDisplays: vi.fn(async () => []),
    getLogicalDrives: vi.fn(async () => []),
    getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [] })),
    getDiskInfo: vi.fn(async () => ({ success: true, disks: [] })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
    themePackagesGet: vi.fn(async () => ({ ok: false, error: 'theme.missing' })),
    setLanguage: vi.fn(),
    getLanguage: vi.fn(() => 'zh-CN'),
    isMaximized: vi.fn(async () => false),
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    onCategoriesChanged: vi.fn(() => () => undefined),
    selectFolder: vi.fn(async () => ({ success: false })),
    scanImportCandidates: vi.fn(async () => ({ success: true, candidates: [], warnings: [] })),
    createStorageBinding: vi.fn(async () => ({ success: true, data: { binding: { id: 'owned-binding' } } })),
    rebindStorage: vi.fn(async () => ({ success: true })),
    checkWinRARInstalled: vi.fn(async () => ({ success: true, installed: false })),
    getAllWindowTitlesByPID: vi.fn(async () => []),
    getDiskTypeByPath: vi.fn(async () => ({ success: true, type: 'local' })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    searchQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } })),
    searchTagReconcile: vi.fn(async () => ({ ok: true, data: { indexedRows: 0 } })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: null })),
    resolveResourcePath: vi.fn(async () => ({ success: false, status: 'MISSING', resolvedPath: null, binding: null })),
    launchGame: vi.fn(async () => ({ success: false })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'owned-activity' } })),
    favoritesList: vi.fn(async () => ({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } })),
    favoritesToggle: vi.fn(async () => ({ ok: true })),
    onFavoritesChanged: vi.fn(() => () => undefined),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    categoryUpdate: vi.fn(async () => ({ ok: true, data: { category: null } })),
    categoryReorder: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResetSystem: vi.fn(async () => ({ ok: true, data: { category: null } })),
    categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })),
    sqliteGetAllTablesData: vi.fn(async () => ({ ok: true, tables: [{ tableName: 'games', rows: [] }] })),
    categoryGet: vi.fn(async () => ({ ok: true, data: { category: null } })),
    categoryMembersHydrate: vi.fn(async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } })),
    categoryMembersApply: vi.fn(async () => ({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } })),
  }

  return { api, tabStateListeners }
}

const STUBS = {
  GlobalAudioPlayer: { template: '<div data-owned-stub="audio-player" />' },
  InsertDriveDialog: { template: '<div data-owned-stub="drive-dialog" />' },
  FilterSidebar: { template: '<div data-owned-stub="filter-sidebar" />' },
  FunLoading: { template: '<div data-owned-stub="loading" />' },
  FunModal: { template: '<div data-owned-stub="modal" />' },
  ChangelogEntryCard: { template: '<div data-owned-stub="changelog" />' },
  'fun-notification': { template: '<div data-owned-stub="notification" />' },
  'fun-alert': { template: '<div data-owned-stub="alert" />' },
  'fun-confirm-dialog': { template: '<div data-owned-stub="confirm" />' },
  BatchImportDialog: { template: '<div data-owned-stub="batch-import-dialog" />' },
}

let activeFixture: OwnedAppFixture | null = null

async function mountApp(): Promise<OwnedAppFixture> {
  const previousActivePinia = getActivePinia()
  vi.resetModules()

  const apiFixture = createOwnedElectronApi()
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const documentRoot = document.documentElement
  const previousRootAttributes = captureAttributes(documentRoot, APP_ROOT_ATTRIBUTE_NAMES)
  const previousRootStyles = captureStyleProperties(documentRoot.style, APP_ROOT_STYLE_NAMES)
  const previousBodyStyles = captureStyleProperties(document.body.style, BODY_STYLE_NAMES)
  const previousStorage = STORAGE_KEYS.map((key) => ({ key, value: localStorage.getItem(key) }))
  const restoreActions: CleanupAction[] = []
  const cleanupFailures: string[] = []
  const ownedPromises = new Set<Promise<unknown>>()
  const nativeSetInterval = window.setInterval.bind(window)
  const nativeClearInterval = window.clearInterval.bind(window)
  const ownedIntervalHandles = new Set<ReturnType<typeof window.setInterval>>()
  const mountHost = document.createElement('div')
  mountHost.dataset.ownedBatchImportFixture = 'app-host'
  const opener = document.createElement('button')
  opener.type = 'button'
  opener.dataset.ownedBatchImportFixture = 'focus-opener'
  opener.textContent = 'Owned batch-import opener'

  let appWrapper: VueWrapper | null = null
  let capturedVueApp: VueApp | null = null
  let pinia: Pinia | null = null
  let router: Router | null = null
  let pageLoader: PageLoader | null = null
  let coordinatorModule: typeof import('../composables/useBatchImportCoordinator') | null = null
  let coordinator: BatchImportCoordinator | null = null
  let appearanceManager: typeof import('../composables/useAppearance').default | null = null
  let wrapperUnmountAttempted = false
  let appUnmounted = false
  let disposed = false

  const addRestore = (label: string, run: CleanupAction['run']): void => {
    restoreActions.push({ label, run })
  }

  const trackOwned = <T>(promise: Promise<T>): Promise<T> => {
    ownedPromises.add(promise)
    void promise.then(
      () => { ownedPromises.delete(promise) },
      () => { ownedPromises.delete(promise) },
    )
    return promise
  }

  const attemptCleanup = async (label: string, run: () => void | Promise<void>): Promise<void> => {
    try {
      await run()
    } catch (error) {
      cleanupFailures.push(label + ':' + (error instanceof Error ? error.name : typeof error))
    }
  }

  for (const snapshot of previousRootAttributes) {
    addRestore('document root attribute ' + snapshot.name, () => {
      if (snapshot.present && snapshot.value !== null) documentRoot.setAttribute(snapshot.name, snapshot.value)
      else documentRoot.removeAttribute(snapshot.name)
    })
  }
  for (const snapshot of previousRootStyles) {
    addRestore('document root style ' + snapshot.name, () => restoreStyleProperty(documentRoot.style, snapshot))
  }
  for (const snapshot of previousBodyStyles) {
    addRestore('document body style ' + snapshot.name, () => restoreStyleProperty(document.body.style, snapshot))
  }
  for (const snapshot of previousStorage) {
    addRestore('owned storage key ' + snapshot.key, () => {
      if (snapshot.value === null) localStorage.removeItem(snapshot.key)
      else localStorage.setItem(snapshot.key, snapshot.value)
    })
  }
  addRestore('window.electronAPI descriptor', () => {
    if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else if (!Reflect.deleteProperty(window, 'electronAPI')) throw new Error('owned electronAPI property could not be removed')
  })

  const fixture: OwnedAppFixture = {
    api: apiFixture.api,
    tabStateListeners: apiFixture.tabStateListeners,
    mountHost,
    opener,
    get pinia() { return pinia },
    get router() { return router },
    get pageLoader() { return pageLoader },
    get coordinator() { return coordinator },
    get wrapper() { return appWrapper },
    unmountApp() {
      if (appUnmounted || wrapperUnmountAttempted) return
      wrapperUnmountAttempted = true
      if (!appWrapper) return
      appWrapper.unmount()
      appWrapper = null
      appUnmounted = true
    },
    async dispose() {
      if (disposed) return []
      disposed = true

      if (!appUnmounted && !wrapperUnmountAttempted && appWrapper) {
        wrapperUnmountAttempted = true
        await attemptCleanup('Vue Test Utils wrapper unmount', () => {
          appWrapper?.unmount()
          appWrapper = null
          appUnmounted = true
        })
      }
      if (!appUnmounted && capturedVueApp) {
        await attemptCleanup('captured public Vue App fallback unmount', () => {
          capturedVueApp?.unmount()
          appUnmounted = true
          appWrapper = null
        })
      }

      if (coordinatorModule) {
        await attemptCleanup('coordinator session reset', () => coordinatorModule?.__resetCoordinatorForTest())
      }
      if (ownedPromises.size > 0) {
        await attemptCleanup('owned Promise drain', async () => {
          await Promise.allSettled(Array.from(ownedPromises))
          await flushPromises()
          await nextTick()
          if (ownedPromises.size > 0) throw new Error('owned asynchronous work remained pending')
        })
      } else {
        await attemptCleanup('Vue Promise drain', async () => {
          await flushPromises()
          await nextTick()
          await flushPromises()
        })
      }
      if (appearanceManager) {
        await attemptCleanup('appearance singleton reset', () => appearanceManager?.__resetForTest())
      }
      const piniaToDispose = pinia
      if (piniaToDispose) {
        await attemptCleanup('owned Pinia disposal', () => disposePinia(piniaToDispose))
        pinia = null
      }
      await attemptCleanup('previous active Pinia restoration', () => {
        setActivePinia(previousActivePinia)
      })
      for (const handle of Array.from(ownedIntervalHandles)) {
        await attemptCleanup('owned interval release', () => {
          try {
            nativeClearInterval(handle)
          } finally {
            ownedIntervalHandles.delete(handle)
          }
        })
      }
      for (const action of restoreActions.splice(0).reverse()) {
        await attemptCleanup(action.label, action.run)
      }
      await attemptCleanup('owned App mount host removal', () => { mountHost.remove() })
      await attemptCleanup('owned focus opener removal', () => { opener.remove() })
      if (activeFixture === fixture) activeFixture = null
      return cleanupFailures.slice()
    },
  }

  activeFixture = fixture

  try {
    document.body.append(opener, mountHost)
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: apiFixture.api,
    })

    const localeModule = await import('../locales')
    const previousLanguage = localeModule.getCurrentLanguage()
    addRestore('locale singleton', () => localeModule.setLanguage(previousLanguage))
    localeModule.setLanguage('zh-CN')

    const pageLoaderModule = await import('../configs/pages/PageConfigLoader')
    const ownedPageLoader = pageLoaderModule.pageConfigLoader
    pageLoader = ownedPageLoader
    await trackOwned(ownedPageLoader.ready())
    if (ownedPageLoader.getAllPageConfigs().length !== 10) {
      throw new Error('owned page-config fixture did not load ten typed pages')
    }

    coordinatorModule = await import('../composables/useBatchImportCoordinator')
    coordinatorModule.__resetCoordinatorForTest()
    coordinator = coordinatorModule.useBatchImportCoordinator()

    const saveManager = (await import('../utils/SaveManager')).default
    appearanceManager = (await import('../composables/useAppearance')).default
    const pluginManager = (await import('../utils/PluginManager')).default
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()

    const restoreSpy = (label: string, spy: { mockRestore(): void }): void => {
      addRestore(label, () => spy.mockRestore())
    }
    restoreSpy('SaveManager.loadSettings spy', vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      theme: 'auto',
      backgroundImagePath: '',
      lastView: 'home',
      autoBackupEnabled: false,
      hasShowUpdateDialog: true,
      safetyKeyEnabled: false,
    }))
    restoreSpy('SaveManager.saveSettings spy', vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true))
    restoreSpy('SaveManager.loadUserProfile spy', vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
      name: '',
      joinDate: '',
      loginHistory: [],
      checkInDays: [],
      totalUsageTime: 0,
    }))
    restoreSpy('SaveManager.setDataDirectory spy', vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true))
    restoreSpy('SaveManager.initialize spy', vi.spyOn(saveManager, 'initialize').mockResolvedValue(true))
    restoreSpy('SaveManager.startUsageTracking spy', vi.spyOn(saveManager, 'startUsageTracking').mockResolvedValue(undefined))
    restoreSpy('SaveManager.endUsageTracking spy', vi.spyOn(saveManager, 'endUsageTracking').mockResolvedValue(undefined))
    restoreSpy('SaveManager.backupEntireSaveData spy', vi.spyOn(saveManager, 'backupEntireSaveData').mockResolvedValue({
      success: true,
      backupPath: 'SYNTHETIC_BACKUP_PATH',
    }))
    restoreSpy('PluginManager.scanPlugins spy', vi.spyOn(pluginManager, 'scanPlugins').mockResolvedValue([]))
    restoreSpy('PluginManager.loadEnabledPlugins spy', vi.spyOn(pluginManager, 'loadEnabledPlugins').mockResolvedValue(undefined))
    restoreSpy('window.setInterval spy', vi.spyOn(window, 'setInterval').mockImplementation(() => {
      const handle = nativeSetInterval(() => undefined, 86_400_000)
      ownedIntervalHandles.add(handle)
      return handle
    }))

    const pageConfigManager = (await import('../utils/PageConfigManager')).default
    const pages = await trackOwned(pageConfigManager.getPages())
    if (pages.length !== 10) throw new Error('PageConfigManager did not project the ten owned page configs')

    const HomeRoute = defineComponent({
      name: 'OwnedBatchImportHomeRoute',
      template: '<div data-owned-home-route>Owned home route</div>',
    })
    const ownedRouter = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'home', component: HomeRoute }],
    })
    router = ownedRouter
    await trackOwned(ownedRouter.push('/'))
    await trackOwned(ownedRouter.isReady())

    const ownedPinia = createPinia()
    pinia = ownedPinia
    const captureAppPlugin = {
      install(app: VueApp): void {
        capturedVueApp = app
      },
    }
    const App = (await import('../App.vue')).default
    const ownedWrapper = mount(App, {
      global: {
        plugins: [captureAppPlugin, ownedPinia, ownedRouter, localeModule.default],
        stubs: STUBS,
      },
      attachTo: mountHost,
    })
    appWrapper = ownedWrapper

    await trackOwned(vi.waitFor(async () => {
      await flushPromises()
      await nextTick()
      const loadedPages = await pageConfigManager.getPages()
      if (
        loadedPages.length !== 10
        || !ownedWrapper.find('.grm-desktop-tabs').exists()
        || !ownedWrapper.find('button[aria-label="新建标签页"]').exists()
        || !ownedWrapper.find('.grm-desktop-navigation-toggle').exists()
        || !ownedWrapper.find('.grm-desktop-frame__main-surface').exists()
        || ownedWrapper.find('.grm-desktop-boot-overlay').exists()
      ) {
        throw new Error('real App did not reach its home surface with the real TabBar leading slot')
      }
    }, { timeout: 5000, interval: 20 }))

    if (!ownedWrapper.element.isConnected || !mountHost.contains(ownedWrapper.element)) {
      throw new Error('owned mount host does not contain the real App root')
    }
    if (apiFixture.tabStateListeners.size !== 1) {
      throw new Error('real App did not register its owned tab projection listener')
    }
    return fixture
  } catch (error) {
    const failures = await fixture.dispose()
    if (failures.length > 0) {
      console.error('[fix1-batch-import-overlay] cleanup also failed after fixture setup error:', failures)
    }
    throw error
  }
}

async function runWithOwnedFixture(run: (fixture: OwnedAppFixture) => Promise<void>): Promise<void> {
  const fixture = await mountApp()
  let primaryFailed = false
  let primaryError: unknown
  try {
    await run(fixture)
  } catch (error) {
    primaryFailed = true
    primaryError = error
  }
  const cleanupErrors = await fixture.dispose()
  if (primaryFailed) {
    if (cleanupErrors.length > 0) {
      console.error('[fix1-batch-import-overlay] cleanup also failed after primary assertion:', cleanupErrors)
    }
    throw primaryError
  }
  if (cleanupErrors.length > 0) {
    throw new Error('Owned fixture cleanup failed: ' + cleanupErrors.join(', '))
  }
}

async function openImportTargetDialog(fixture: OwnedAppFixture): Promise<HTMLElement> {
  const wrapper = fixture.wrapper
  const coordinator = fixture.coordinator
  if (!wrapper || !coordinator) throw new Error('owned App/coordinator fixture is unavailable')
  window.dispatchEvent(new CustomEvent('home-open-batch-import'))
  await vi.waitFor(async () => {
    await flushPromises()
    await nextTick()
    if (
      coordinator.state.phase !== 'selecting-target'
      || !coordinator.state.visible
      || fixture.mountHost.querySelectorAll('.batch-import-overlay').length !== 1
    ) {
      throw new Error('real home event did not open the single global import target overlay')
    }
  }, { timeout: 3000, interval: 20 })
  const dialog = fixture.mountHost.querySelector<HTMLElement>('.batch-import-content')
  if (!dialog) throw new Error('the real global import host did not render its target dialog')
  return dialog
}

async function expectClosedAndRestored(
  fixture: OwnedAppFixture,
  backgroundBaseline: readonly ElementAttributeSnapshot[],
): Promise<void> {
  await flushPromises()
  await nextTick()
  expect(fixture.mountHost.querySelectorAll('.batch-import-overlay')).toHaveLength(0)
  expect(fixture.coordinator?.state.phase).toBe('idle')
  expect(document.activeElement).toBe(fixture.opener)
  expectBackgroundAttributesRestored(backgroundBaseline)
}

afterEach(async () => {
  if (!activeFixture) return
  const failures = await activeFixture.dispose()
  if (failures.length > 0) throw new Error('Owned fixture cleanup failed: ' + failures.join(', '))
})

describe('Fix1：批量导入覆盖层样式归属（不再跨组件借用 scoped style）', () => {
  it('共享 SCSS 拥有 fixed 遮罩 / 居中 / 限宽限高 / 内部滚动 / 44px 目标契约，并由 main.scss 全局导入', () => {
    const shared = readFileSync(resolve(ROOT, 'src/styles/components/batch-import-overlay.scss'), 'utf8')
    const mainScss = readFileSync(resolve(ROOT, 'src/main.scss'), 'utf8')
    const dialog = readFileSync(resolve(ROOT, 'src/components/BatchImportDialog.vue'), 'utf8')

    expect(shared).toMatch(/\.batch-import-overlay\s*\{/)
    expect(shared).toMatch(/\.batch-import-overlay\s*\{[^}]*position:\s*fixed/s)
    expect(shared).toMatch(/\.batch-import-overlay\s*\{[^}]*top:\s*0;[^}]*left:\s*0;[^}]*right:\s*0;[^}]*bottom:\s*0;/s)
    expect(shared).toMatch(/\.batch-import-overlay\s*\{[^}]*z-index:\s*var\(--z-modal,\s*3000\)/s)
    expect(shared).toMatch(/\.batch-import-overlay\s*\{[^}]*align-items:\s*center;[^}]*justify-content:\s*center;/s)
    expect(shared).toContain('background: rgba(0, 0, 0, 0.5)')

    expect(shared).toMatch(/\.batch-import-content\s*\{/)
    expect(shared).toMatch(/\.batch-import-content\s*\{[^}]*width:\s*min\(92vw,\s*680px\)/s)
    expect(shared).toMatch(/\.batch-import-content\s*\{[^}]*max-height:\s*min\(85vh,\s*720px\)/s)
    expect(shared).toMatch(/\.batch-import-content\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow:\s*hidden;/s)

    const bodyBlock = shared.match(/\.batch-import__body\s*\{([^}]*)\}/s)?.[1] ?? ''
    expect(bodyBlock).toMatch(/\bflex:\s*1;/)
    expect(bodyBlock).toMatch(/\bmin-height:\s*0;/)
    expect(bodyBlock).toMatch(/\boverflow-y:\s*auto;/)
    expect(shared).toMatch(/\.target-page-list\s*\{[^}]*max-height:\s*min\(50vh,\s*360px\);[^}]*overflow-y:\s*auto;/s)
    expect(shared).toMatch(/\.target-page-item\s*\{[^}]*min-height:\s*44px;/s)
    expect(shared).toMatch(/\.batch-import__close-btn\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s)
    expect(mainScss).toContain("@import './styles/components/batch-import-overlay'")

    const scopedStart = dialog.indexOf('<style scoped')
    const scopedEnd = dialog.indexOf('</style>', scopedStart)
    expect(scopedStart).toBeGreaterThanOrEqual(0)
    expect(scopedEnd).toBeGreaterThan(scopedStart)
    const scopedBlock = dialog.slice(scopedStart, scopedEnd)
    expect(scopedBlock).not.toContain('.batch-import-overlay')
    expect(scopedBlock).not.toContain('.batch-import-content')
    expect(scopedBlock).not.toContain('.batch-import__body')
    expect(scopedBlock).not.toContain('.target-page-item')
  })
})

describe('Fix1：批量导入目标选择覆盖层行为（真实 App.vue + GlobalBatchImportHost + coordinator）', () => {
  it('内存十页经真实主页事件打开并聚焦；ESC / 遮罩 / close / 卸载关闭均恢复焦点与背景', async () => {
    await runWithOwnedFixture(async (fixture) => {
      const pageLoader = fixture.pageLoader
      const coordinator = fixture.coordinator
      const wrapper = fixture.wrapper
      if (!pageLoader || !coordinator || !wrapper) {
        throw new Error('owned App/page-loader/coordinator fixture is unavailable')
      }

      expect(pageLoader.getAllPageConfigs()).toHaveLength(10)
      expect(fixture.api.readJsonFile).toHaveBeenCalledWith('configs/pages/pageOrder.json')
      expect(fixture.tabStateListeners.size).toBe(1)

      const unknownFile = await fixture.api.readJsonFile('../../SaveData/database.db')
      expect(unknownFile).toEqual({ success: false, error: 'owned-fixture-file-not-found' })
      fixture.opener.focus()
      expect(document.activeElement).toBe(fixture.opener)
      const appRoot = fixture.mountHost.querySelector<HTMLElement>('#app')
      if (!appRoot) throw new Error('the real App root is missing from its owned mount host')
      const backgroundBaseline = captureBackgroundAttributes(appRoot)

      const firstDialog = await openImportTargetDialog(fixture)
      expect(coordinator.state.availablePages).toHaveLength(10)
      expect(fixture.mountHost.querySelectorAll('.batch-import-overlay')).toHaveLength(1)
      expect(firstDialog.getAttribute('role')).toBe('dialog')
      expect(firstDialog.getAttribute('aria-modal')).toBe('true')
      expect(firstDialog.getAttribute('tabindex')).toBe('-1')
      expect(fixture.mountHost.querySelectorAll('.target-page-item')).toHaveLength(10)
      expect(document.activeElement).toBe(firstDialog)

      const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
      document.dispatchEvent(shiftTab)
      expect(shiftTab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(fixture.mountHost.querySelector('.target-page-item:last-child'))

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await expectClosedAndRestored(fixture, backgroundBaseline)

      await openImportTargetDialog(fixture)
      const overlay = wrapper.find('.batch-import-overlay')
      await overlay.trigger('mousedown')
      await expectClosedAndRestored(fixture, backgroundBaseline)

      await openImportTargetDialog(fixture)
      const closeButton = wrapper.find('.batch-import__close-btn')
      expect(closeButton.exists()).toBe(true)
      expect(closeButton.attributes('aria-label')).toBeTruthy()
      await closeButton.trigger('click')
      await expectClosedAndRestored(fixture, backgroundBaseline)

      await openImportTargetDialog(fixture)
      fixture.unmountApp()
      expect(coordinator.state.phase).toBe('idle')
      expect(fixture.tabStateListeners.size).toBe(0)
      expect(document.activeElement).toBe(fixture.opener)
      expect(fixture.mountHost.querySelectorAll('.batch-import-overlay')).toHaveLength(0)
      const postUnmountTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      document.dispatchEvent(postUnmountTab)
      expect(postUnmountTab.defaultPrevented).toBe(false)
    })
  })
})
