import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick, type App as VueApp } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig } from '../../types/page'
import type { PageConfig as LoaderPageConfig } from '../../configs/pages/PageConfigLoader'
import TabBar from '../../components/TabBar.vue'
import AppPageHeader from '../../components/common/AppPageHeader.vue'

interface TabProjection {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: 'confirmed' | 'pending'
  tabs: Array<{ id: string; title: string; isHome?: boolean; kind?: string }>
}

interface OwnedAppFixture {
  wrapper: VueWrapper
  router: ReturnType<typeof createRouter>
  publishProjection(projection: TabProjection): void
  releaseSettings(): void
  dispose(): Promise<void>
}

interface AppStartupMethods {
  printDiskInfo(): Promise<void>
  prefetchResourceViews(): void
  checkFirstLoginAchievement(): Promise<void>
}

interface NotificationServiceState {
  toastComponent: unknown
  isInitialized: boolean
}

interface AlertServiceState {
  alertComponent: unknown
  isInitialized: boolean
}

interface ConfirmServiceState {
  confirmComponent: unknown
  isInitialized: boolean
}

const HOME_PAGE: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: 'game',
  type: 'Game',
  description: '游戏资源',
  order: 1,
}

const LOADER_GAMES_PAGE_CONFIG: LoaderPageConfig = {
  id: 'games',
  name: '游戏',
  icon: 'game',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 320, maxWidth: 1920 },
  sortOptions: [],
  emptyStateConfig: {
    icon: 'game',
    title: '暂无游戏',
    description: '合成页面配置',
    buttonText: '添加游戏',
    buttonAction: 'add',
  },
  toolbarConfig: { items: [] },
  dialogConfig: {
    addTitle: '添加游戏',
    editTitle: '编辑游戏',
    addButtonText: '添加游戏',
    editButtonText: '保存',
  },
  filterConfig: [],
}

const PAGE_CONFIG_READS = new Map<string, unknown>([
  ['configs/pages/pageOrder.json', [{ fileName: 'games.json', order: 1, isDefault: true }]],
  ['configs/pages/games.json', LOADER_GAMES_PAGE_CONFIG],
])

function makeProjection(
  revision: number,
  activeTabId: string,
  tabs: TabProjection['tabs'],
): TabProjection {
  return {
    revision,
    opId: 0,
    activeTabId,
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed',
    tabs,
  }
}

const HOME_TAB = { id: 'home-tab', title: '主页', isHome: true, kind: 'home' }

const SidebarFixture = {
  name: 'AppSidebar',
  props: {
    visible: { type: Boolean, default: false },
    homeMenuExpanded: { type: Boolean, default: true },
    narrow: { type: Boolean, default: false },
    sidebarStyle: { type: Object, default: () => ({}) },
  },
  emits: ['toggle-home-menu', 'navigate'],
  template: `
    <nav
      id="app-primary-navigation"
      class="owned-app-sidebar-fixture"
      v-show="visible"
      :style="sidebarStyle"
      :data-home-menu-expanded="homeMenuExpanded"
      :data-narrow="narrow"
    >
      <button type="button" data-toggle-categories @click="$emit('toggle-home-menu')">切换分类</button>
      <button type="button" data-open-games @click="$emit('navigate', 'games')">打开游戏</button>
    </nav>
  `,
}

const activeFixtureDisposers = new Set<() => Promise<void>>()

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

function requireHTMLElement(element: Element | null): HTMLElement {
  if (!(element instanceof HTMLElement)) throw new Error('Expected an owned HTMLElement')
  return element
}

function snapshotElementAttributes(element: Element): Map<string, string> {
  const snapshot = new Map<string, string>()
  for (const attribute of Array.from(element.attributes)) {
    snapshot.set(attribute.name, attribute.value)
  }
  return snapshot
}

function restoreElementAttributes(element: Element, snapshot: ReadonlyMap<string, string>): void {
  const errors: unknown[] = []
  let currentAttributes: Attr[] = []
  try {
    currentAttributes = Array.from(element.attributes)
  } catch (error) {
    errors.push(error)
  }
  for (const attribute of currentAttributes) {
    if (snapshot.has(attribute.name)) continue
    try {
      element.removeAttribute(attribute.name)
    } catch (error) {
      errors.push(error)
    }
  }
  for (const [name, value] of snapshot) {
    try {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) {
    throw formatCleanupErrors('Document root attribute restoration failed', errors)
  }
}

function snapshotStorage(storage: Storage): Map<string, string> {
  const snapshot = new Map<string, string>()
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key === null) continue
    const value = storage.getItem(key)
    if (value !== null) snapshot.set(key, value)
  }
  return snapshot
}

function restoreStorage(storage: Storage, snapshot: ReadonlyMap<string, string>): void {
  const errors: unknown[] = []
  const currentKeys = new Set<string>()
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null) currentKeys.add(key)
    }
  } catch (error) {
    errors.push(error)
  }

  const affectedKeys = new Set([...snapshot.keys(), ...currentKeys])
  for (const key of affectedKeys) {
    try {
      const currentValue = storage.getItem(key)
      if (snapshot.has(key)) {
        const previousValue = snapshot.get(key)
        if (previousValue === undefined) throw new Error(`Missing owned storage snapshot for ${key}`)
        if (currentValue !== previousValue) storage.setItem(key, previousValue)
      } else if (currentValue !== null) {
        storage.removeItem(key)
      }
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) throw formatCleanupErrors('Local storage restoration failed', errors)
}

function deferred<T>() {
  let resolvePromise: ((value: T) => void) | null = null
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return {
    promise,
    resolve(value: T) {
      if (settled) return
      settled = true
      resolvePromise?.(value)
    },
  }
}

function formatCleanupErrors(label: string, errors: readonly unknown[]): Error {
  const details = errors.map((error, index) => {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    return `${index + 1}. ${message}`
  })
  return new Error(`${label}\n${details.join('\n')}`)
}

async function drainOwnedNavigationMicrotasks(): Promise<void> {
  const errors: unknown[] = []
  for (const drain of [flushPromises, nextTick, flushPromises, nextTick]) {
    try {
      await drain()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) throw formatCleanupErrors('Owned navigation microtask drain failed', errors)
}

async function mountOwnedApp(options: {
  startRoute?: 'home' | 'messages' | 'folder'
  holdSettings?: boolean
} = {}): Promise<OwnedAppFixture> {
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const previousDocumentAttributes = snapshotElementAttributes(document.documentElement)
  const previousLocalStorage = snapshotStorage(window.localStorage)
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const listeners = new Set<(projection: TabProjection) => void>()
  const settings = {
    theme: 'auto',
    backgroundImagePath: '',
    lastView: 'home',
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
  }
  const settingsGate = deferred<typeof settings>()
  let currentProjection = makeProjection(0, 'home-tab', [HOME_TAB])
  let wrapper: VueWrapper | null = null
  let vtuApp: VueApp | null = null
  let vtuMountRoot: HTMLElement | null = null
  let cleanupPromise: Promise<void> | null = null
  let notificationService: typeof import('../../utils/NotificationService').default | null = null
  let previousNotificationState: NotificationServiceState | null = null
  let alertService: typeof import('../../utils/AlertService').default | null = null
  let previousAlertState: AlertServiceState | null = null
  let confirmService: typeof import('../../utils/ConfirmService').default | null = null
  let previousConfirmState: ConfirmServiceState | null = null
  let localeModule: typeof import('../../locales') | null = null
  let previousLanguage: string | null = null
  let appearanceManager: typeof import('../../composables/useAppearance').default | null = null
  let previousAppearance: ReturnType<NonNullable<typeof appearanceManager>['getAppearance']> = null
  let previousKnownThemeIds: string[] = []
  let hasAppearanceSnapshot = false
  let coordinatorModule: typeof import('../../composables/useBatchImportCoordinator') | null = null
  const ownedHost = document.createElement('div')
  ownedHost.className = 'compact-topbar-owned-host'
  document.body.appendChild(ownedHost)

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise

    const operation = (async () => {
      const cleanupErrors: unknown[] = []
      const attempt = async (action: () => void | Promise<void>): Promise<void> => {
        try {
          await action()
        } catch (error) {
          cleanupErrors.push(error)
        }
      }

      await attempt(() => settingsGate.resolve(settings))
      await attempt(async () => {
        await flushPromises()
      })
      await attempt(nextTick)
      await attempt(drainOwnedNavigationMicrotasks)
      await attempt(() => {
        if (!wrapper) return
        wrapper.unmount()
        wrapper = null
        vtuApp = null
      })
      await attempt(() => {
        if (!vtuApp) return
        const partiallyMountedApp = vtuApp
        vtuApp = null
        partiallyMountedApp.unmount()
      })
      await attempt(async () => {
        await flushPromises()
      })
      await attempt(nextTick)
      await attempt(drainOwnedNavigationMicrotasks)
      await attempt(() => listeners.clear())
      await attempt(() => coordinatorModule?.__resetCoordinatorForTest())
      await attempt(() => {
        if (appearanceManager && hasAppearanceSnapshot) appearanceManager.__resetForTest()
      })
      await attempt(() => {
        if (appearanceManager && hasAppearanceSnapshot) appearanceManager.setKnownThemeIds(previousKnownThemeIds)
      })
      await attempt(() => {
        if (appearanceManager && hasAppearanceSnapshot && previousAppearance
          && !appearanceManager.applyAppearance(previousAppearance)) {
          throw new Error('Could not restore the pre-fixture appearance state')
        }
      })
      await attempt(() => {
        if (!notificationService || !previousNotificationState) return
        notificationService.toastComponent = previousNotificationState.toastComponent
      })
      await attempt(() => {
        if (!notificationService || !previousNotificationState) return
        notificationService.isInitialized = previousNotificationState.isInitialized
      })
      await attempt(() => {
        if (!alertService || !previousAlertState) return
        alertService.alertComponent = previousAlertState.alertComponent
      })
      await attempt(() => {
        if (!alertService || !previousAlertState) return
        alertService.isInitialized = previousAlertState.isInitialized
      })
      await attempt(() => {
        if (!confirmService || !previousConfirmState) return
        confirmService.confirmComponent = previousConfirmState.confirmComponent
      })
      await attempt(() => {
        if (!confirmService || !previousConfirmState) return
        confirmService.isInitialized = previousConfirmState.isInitialized
      })
      await attempt(() => {
        if (!localeModule || previousLanguage === null) return
        localeModule.setLanguage(previousLanguage)
      })
      await attempt(() => {
        if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
        else Reflect.deleteProperty(window, 'electronAPI')
      })
      await attempt(() => restoreElementAttributes(document.documentElement, previousDocumentAttributes))
      await attempt(() => restoreStorage(window.localStorage, previousLocalStorage))
      await attempt(() => vtuMountRoot?.remove())
      await attempt(() => ownedHost.remove())
      await attempt(() => {
        if (previousFocus?.isConnected) previousFocus.focus()
      })

      activeFixtureDisposers.delete(cleanup)
      if (cleanupErrors.length > 0) {
        throw formatCleanupErrors('Owned App fixture cleanup failed', cleanupErrors)
      }
    })()

    cleanupPromise = operation
    return operation
  }

  activeFixtureDisposers.add(cleanup)

  const electronApi = {
    tabGetAll: vi.fn(async () => ({ success: true, ...currentProjection })),
    tabCreate: vi.fn(async () => ({ success: true })),
    tabClose: vi.fn(async () => ({ success: true })),
    tabActivate: vi.fn(async () => ({ success: true })),
    onTabStateChanged: vi.fn((listener: (projection: TabProjection) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    onTabAction: vi.fn(() => () => undefined),
    onAppZoomChanged: vi.fn(() => () => undefined),
    onSafetyKeyTriggered: vi.fn(() => () => undefined),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    getDiskTypeByPath: vi.fn(async () => ({ success: false, error: 'OWNED_TEST_FIXTURE' })),
    readJsonFile: vi.fn(async (filePath: string) => {
      if (!PAGE_CONFIG_READS.has(filePath)) {
        return { success: false, error: 'OWNED_TEST_FIXTURE_UNKNOWN_PAGE_CONFIG' }
      }
      const data = PAGE_CONFIG_READS.get(filePath)
      if (data === undefined) {
        return { success: false, error: 'OWNED_TEST_FIXTURE_MISSING_PAGE_CONFIG' }
      }
      return { success: true, data }
    }),
  }

  try {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: previousElectronApi?.enumerable ?? true,
      writable: true,
      value: electronApi,
    })
    const routerModule = await import('../../router')
    // Keep App.reloadCustomPages real while preventing external config from replacing owned routes.
    const updateDynamicRoutesSpy = vi.spyOn(routerModule, 'updateDynamicRoutes').mockImplementation(async () => undefined)
    const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
    await pageConfigLoader.ready()
    if (!pageConfigLoader.hasPage('games')) throw new Error('Owned synthetic games config failed to load')
    const { default: App } = await import('../../App.vue')
    const { default: PageHeader } = await import('../../components/common/AppPageHeader.vue')
    notificationService = (await import('../../utils/NotificationService')).default
    previousNotificationState = {
      toastComponent: notificationService.toastComponent,
      isInitialized: notificationService.isInitialized,
    }
    alertService = (await import('../../utils/AlertService')).default
    previousAlertState = {
      alertComponent: alertService.alertComponent,
      isInitialized: alertService.isInitialized,
    }
    confirmService = (await import('../../utils/ConfirmService')).default
    previousConfirmState = {
      confirmComponent: confirmService.confirmComponent,
      isInitialized: confirmService.isInitialized,
    }
    localeModule = await import('../../locales')
    previousLanguage = localeModule.getCurrentLanguage()
    const i18n = localeModule.default
    const saveManager = (await import('../../utils/SaveManager')).default
    const pageConfigManager = (await import('../../utils/PageConfigManager')).default
    appearanceManager = (await import('../../composables/useAppearance')).default
    coordinatorModule = await import('../../composables/useBatchImportCoordinator')
    previousAppearance = appearanceManager.getAppearance()
    previousKnownThemeIds = appearanceManager.getKnownThemeIds()
    hasAppearanceSnapshot = true

    localeModule.setLanguage('zh-CN')
    vi.spyOn(saveManager, 'loadSettings').mockImplementation(() =>
      options.holdSettings ? settingsGate.promise : Promise.resolve(settings),
    )
    vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
    vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
      name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
    })
    vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
    vi.spyOn(saveManager, 'startUsageTracking').mockResolvedValue(true)
    vi.spyOn(saveManager, 'endUsageTracking').mockResolvedValue(true)
    vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([HOME_PAGE])
    vi.spyOn(appearanceManager, 'init').mockResolvedValue({
      appearance: { themeId: 'auto' },
      settings: {},
      loaded: true,
      changed: false,
    })
    const pluginManager = (await import('../../utils/PluginManager')).default
    vi.spyOn(pluginManager, 'scanPlugins').mockResolvedValue([])
    vi.spyOn(pluginManager, 'loadEnabledPlugins').mockResolvedValue(undefined)
    appearanceManager.__resetForTest()
    coordinatorModule.__resetCoordinatorForTest()

    const startupMethodsValue: unknown = App.methods
    if (!hasAppStartupMethods(startupMethodsValue)) throw new Error('App startup fixture methods were unavailable')
    vi.spyOn(startupMethodsValue, 'printDiskInfo').mockResolvedValue(undefined)
    vi.spyOn(startupMethodsValue, 'prefetchResourceViews').mockImplementation(() => undefined)
    vi.spyOn(startupMethodsValue, 'checkFirstLoginAchievement').mockResolvedValue(undefined)

    const HeaderRoute = {
      components: { AppPageHeader: PageHeader },
      template: `
        <section class="owned-header-route">
          <AppPageHeader title="资源页标题" description="保留在自有页头中的说明" icon="home">
            <template #actions><button type="button">打开资源</button></template>
          </AppPageHeader>
        </section>
      `,
    }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: HeaderRoute },
        { path: '/search', name: 'search', component: HeaderRoute },
        { path: '/games', name: 'games', meta: { pageConfig: HOME_PAGE }, component: HeaderRoute },
        {
          path: '/messages',
          name: 'messages',
          meta: { title: '信息中心', description: '尚未迁移页面保留的说明文字' },
          component: { template: '<div class="owned-legacy-route">信息内容</div>' },
        },
        {
          path: '/folder/:folderId',
          name: 'folder-route',
          meta: { isFolderWindow: true },
          component: { template: '<div class="owned-folder-route">文件夹内容</div>' },
        },
      ],
    })
    const initialRoute = options.startRoute === 'folder'
      ? { name: 'folder-route', params: { folderId: 'owned-fixture' } }
      : options.startRoute === 'messages'
        ? { name: 'messages' }
        : { name: 'home' }
    await router.push(initialRoute)
    await router.isReady()
    const appCapturePlugin = {
      install(app: VueApp) {
        vtuApp = app
      },
    }

    try {
      wrapper = mount(App, {
        attachTo: ownedHost,
        global: {
          // None of the owned routes/stubs render Pinia-backed resource views, so
          // leave the process-wide active Pinia untouched.
          plugins: [appCapturePlugin, router, i18n],
          stubs: {
            AppSidebar: SidebarFixture,
            AdaptiveThemeIcon: { template: '<span class="owned-theme-icon" />' },
            GlobalAudioPlayer: { template: '<div class="owned-audio-fixture" />' },
            FunLoading: { template: '<div class="owned-loading-fixture" />' },
            InsertDriveDialog: { template: '<div class="owned-insert-fixture" />' },
            'fun-notification': { template: '<div class="owned-notification-fixture" />' },
            'fun-alert': { template: '<div class="owned-alert-fixture" />' },
            'fun-confirm-dialog': { template: '<div class="owned-confirm-fixture" />' },
            FunModal: { template: '<div class="owned-modal-fixture"><slot /><slot name="footer" /></div>' },
            ChangelogEntryCard: { template: '<div class="owned-changelog-fixture" />' },
            BatchImportDialog: { template: '<div class="owned-batch-fixture" />' },
          },
        },
      })
    } finally {
      const possibleMountRoot = ownedHost.firstElementChild
      if (possibleMountRoot instanceof HTMLElement) vtuMountRoot = possibleMountRoot
    }
    if (!wrapper) throw new Error('App fixture failed to mount')
    const mountedWrapper = wrapper

    const fixture: OwnedAppFixture = {
      wrapper: mountedWrapper,
      router,
      publishProjection(projection) {
        currentProjection = projection
        for (const listener of [...listeners]) listener(projection)
      },
      releaseSettings() {
        settingsGate.resolve(settings)
      },
      dispose: cleanup,
    }

    await vi.waitFor(() => {
      if (options.holdSettings) {
        expect(saveManager.loadSettings).toHaveBeenCalled()
        return
      }
      const mainSurface = requireHTMLElement(fixture.wrapper.find('.grm-desktop-frame__main-surface').element)
      expect(mainSurface.style.display).not.toBe('none')
    }, { timeout: 5000, interval: 20 })
    if (!options.holdSettings && options.startRoute !== 'folder') {
      expect(updateDynamicRoutesSpy).toHaveBeenCalledWith(router)
      expect(router.hasRoute('games')).toBe(true)
    }

    return fixture
  } catch (error) {
    try {
      await cleanup()
    } catch (cleanupError) {
      throw formatCleanupErrors('Owned App fixture setup and cleanup failed', [error, cleanupError])
    }
    throw error
  }
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  for (const dispose of Array.from(activeFixtureDisposers)) {
    try {
      await dispose()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    cleanupErrors.push(error)
  }
  if (cleanupErrors.length > 0) {
    throw formatCleanupErrors('After-each owned fixture cleanup failed', cleanupErrors)
  }
})

describe('TabBar leading region and tab actions', () => {
  it('keeps the leading control outside the tablist and emits keyboard, close, and new actions once', async () => {
    const wrapper = mount(TabBar, {
      props: {
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true },
          { id: 'resource-tab', title: '一段较长的资源页名称' },
        ],
        activeTabId: 'home-tab',
      },
      slots: { leading: '<button type="button" data-leading-control>导航</button>' },
    })

    try {
      const tablist = wrapper.get('[role="tablist"]')
      const leading = wrapper.get('[data-leading-control]')
      const createButton = wrapper.get('button[aria-label="新建标签页"]')
      const tabs = wrapper.findAll('[role="tab"]')
      const closeButton = wrapper.get('button[aria-label="关闭一段较长的资源页名称"]')

      expect(tabs).toHaveLength(2)
      expect(tablist.element.contains(leading.element)).toBe(false)
      expect(tablist.element.contains(createButton.element)).toBe(false)

      await tabs[0]!.trigger('keydown', { key: 'ArrowRight' })
      expect(wrapper.emitted('activate')).toEqual([['resource-tab']])

      await closeButton.trigger('keydown', { key: 'Enter' })
      await closeButton.trigger('keydown', { key: ' ' })
      expect(wrapper.emitted('activate')).toHaveLength(1)
      await closeButton.trigger('click')
      expect(wrapper.emitted('close')).toEqual([['resource-tab']])

      await createButton.trigger('click')
      expect(wrapper.emitted('create-new')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })
})

describe('AppPageHeader long content', () => {
  it('renders long title, description, and actions as intact text nodes', () => {
    const title = '<img src=x onerror=run()>保留标题中的全部文字'
    const description = '这是一段较长的页面说明，用来覆盖较大字体与窄宽布局下的换行，不应被删除或转换成 HTML。'
    const wrapper = mount(AppPageHeader, {
      props: { title, description, icon: 'home' },
      slots: { actions: '<button type="button">保存当前资料</button><button type="button">打开更多选项</button>' },
    })

    try {
      expect(wrapper.get('.app-page-header__title').text()).toBe(title)
      expect(wrapper.get('.app-page-header__desc').text()).toBe(description)
      expect(wrapper.find('img').exists()).toBe(false)
      expect(wrapper.findAll('.app-page-header__actions button')).toHaveLength(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('declares wrapping rules for long text and action groups without asserting fake pixel geometry', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'common', 'AppPageHeader.vue'),
      'utf8',
    )

    expect(source).toMatch(/\.app-page-header__title\s*\{[\s\S]*?overflow-wrap:\s*anywhere;/)
    expect(source).toMatch(/\.app-page-header__desc\s*\{[\s\S]*?overflow-wrap:\s*anywhere;/)
    expect(source).toMatch(/\.app-page-header__actions\s*\{[\s\S]*?flex-wrap:\s*wrap;/)
  })
})

describe('App compact topbar and navigation width projection', () => {
  it('removes the empty global header for an owned page, retains legacy text, and restores focus through the global toggle', async () => {
    const fixture = await mountOwnedApp()
    try {
      expect(fixture.wrapper.find('.grm-desktop-frame__header').exists()).toBe(false)
      expect(fixture.wrapper.get('.app-page-header').text()).toContain('保留在自有页头中的说明')

      const toggle = fixture.wrapper.get('.grm-desktop-navigation-toggle')
      expect(toggle.attributes('aria-controls')).toBe('app-primary-navigation')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(fixture.wrapper.find('#app-primary-navigation').exists()).toBe(true)

      await toggle.trigger('click')
      await nextTick()
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(fixture.wrapper.find('#app-primary-navigation').exists()).toBe(false)
      expect(document.activeElement).toBe(requireHTMLElement(toggle.element))

      await toggle.trigger('click')
      await nextTick()
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(fixture.wrapper.find('#app-primary-navigation').exists()).toBe(true)

      await fixture.router.push({ name: 'messages' })
      await flushPromises()
      expect(fixture.wrapper.find('.grm-desktop-frame__header').exists()).toBe(true)
      expect(fixture.wrapper.get('.grm-desktop-frame__page-header').text()).toContain('信息中心')
      expect(fixture.wrapper.get('.grm-desktop-frame__page-header').text()).toContain('尚未迁移页面保留的说明文字')

      const mountedRoot = fixture.wrapper.element
      await fixture.dispose()
      expect(mountedRoot.isConnected).toBe(false)
      expect(fixture.router.currentRoute.value.name).toBeUndefined()
      await fixture.dispose()
    } finally {
      await fixture.dispose()
    }
  })

  it('projects one remembered display width to navigation, frame track, and the resizer; collapse survives resource navigation', async () => {
    const fixture = await mountOwnedApp()
    try {
      const sidebar = fixture.wrapper.get('.owned-app-sidebar-fixture')
      const sidebarElement = requireHTMLElement(sidebar.element)
      const initialWidth = Number.parseInt(sidebarElement.style.width, 10)
      const firstResizer = fixture.wrapper.get('.grm-desktop-navigation-resizer')
      await firstResizer.trigger('mousedown', { clientX: initialWidth })
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: initialWidth + 60, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: initialWidth + 60, bubbles: true }))
      await nextTick()

      const rememberedWidth = `${initialWidth + 60}px`
      const frame = requireHTMLElement(fixture.wrapper.get('.grm-desktop-frame').element)
      expect(sidebarElement.style.width).toBe(rememberedWidth)
      expect(frame.style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe(rememberedWidth)

      await fixture.wrapper.get('[data-toggle-categories]').trigger('click')
      await nextTick()
      expect(sidebarElement.dataset.homeMenuExpanded).toBe('false')
      expect(sidebarElement.style.width).toBe('56px')
      expect(sidebarElement.dataset.narrow).toBe('true')
      expect(frame.style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('56px')
      expect(fixture.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)
      expect(fixture.wrapper.get('.grm-desktop-navigation-toggle').attributes('aria-expanded')).toBe('true')

      await fixture.wrapper.get('[data-open-games]').trigger('click')
      await vi.waitFor(() => expect(fixture.router.currentRoute.value.name).toBe('games'))
      await nextTick()
      expect(fixture.router.hasRoute('games')).toBe(true)
      expect(fixture.wrapper.find('.owned-header-route').exists()).toBe(true)
      expect(sidebarElement.dataset.homeMenuExpanded).toBe('false')
      expect(sidebarElement.style.width).toBe('56px')
      expect(fixture.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)

      await fixture.wrapper.get('[data-toggle-categories]').trigger('click')
      await nextTick()
      expect(sidebarElement.style.width).toBe(rememberedWidth)
      expect(frame.style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe(rememberedWidth)

      const resizer = fixture.wrapper.get('.grm-desktop-navigation-resizer')
      const resizerElement = requireHTMLElement(resizer.element)
      expect(resizer.element.parentElement?.classList.contains('grm-desktop-frame__overlay-content')).toBe(true)
      expect(resizerElement.style.left).toBe(rememberedWidth)
      expect(resizerElement.style.left).toBe(frame.style.getPropertyValue('--grm-desktop-frame-navigation-width'))

      await resizer.trigger('mousedown', { clientX: initialWidth + 60 })
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: 100, bubbles: true }))
      await nextTick()
      expect(sidebarElement.style.width).toBe('184px')
      expect(frame.style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('184px')
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps start-page and independent tabs outside the home navigation controls', async () => {
    const fixture = await mountOwnedApp()
    try {
      fixture.publishProjection(makeProjection(1, 'start-tab', [
        HOME_TAB,
        { id: 'start-tab', title: '工作区', kind: 'start-page' },
      ]))
      await nextTick()
      expect(fixture.wrapper.find('.workspace-start-navigation__start-content').exists()).toBe(true)
      expect(fixture.wrapper.find('.grm-desktop-navigation-toggle').exists()).toBe(false)
      expect(fixture.wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
      expect(fixture.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)

      fixture.publishProjection(makeProjection(2, 'browser-tab', [
        HOME_TAB,
        { id: 'browser-tab', title: '独立浏览标签', kind: 'browser-view' },
      ]))
      await nextTick()
      expect(fixture.wrapper.get('[role="tab"]').text()).toContain('主页')
      expect(fixture.wrapper.findAll('[role="tab"]')[1]?.text()).toContain('独立浏览标签')
      expect(fixture.wrapper.find('.grm-desktop-tabs__leading').exists()).toBe(false)
      expect(fixture.wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
      expect(fixture.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps loading and standalone folder windows out of the topbar navigation controls', async () => {
    const loading = await mountOwnedApp({ startRoute: 'messages', holdSettings: true })
    try {
      expect(requireHTMLElement(loading.wrapper.get('.grm-desktop-tabs').element).style.display).toBe('none')
      expect(loading.wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
      expect(loading.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)
      loading.releaseSettings()
      await vi.waitFor(() => {
        expect(requireHTMLElement(loading.wrapper.get('.grm-desktop-frame__main-surface').element).style.display).not.toBe('none')
      }, { timeout: 5000, interval: 20 })
    } finally {
      await loading.dispose()
    }

    const folder = await mountOwnedApp({ startRoute: 'folder' })
    try {
      expect(folder.wrapper.find('.grm-desktop-tabs').exists()).toBe(false)
      expect(folder.wrapper.find('.grm-desktop-frame__header').exists()).toBe(false)
      expect(folder.wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
      expect(folder.wrapper.find('.grm-desktop-navigation-toggle').exists()).toBe(false)
      expect(folder.wrapper.find('.grm-desktop-navigation-resizer').exists()).toBe(false)
    } finally {
      await folder.dispose()
    }
  })
})
