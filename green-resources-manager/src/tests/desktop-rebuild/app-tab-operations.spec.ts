import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

interface TabProjection {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: 'confirmed' | 'pending'
  tabs: Array<{ id: string; title: string; isHome?: boolean; kind?: string }>
}

interface TabCreateResult {
  success: boolean
  error?: string
}

type TabStateListener = (projection: TabProjection) => void
type NotificationServiceInstance = typeof import('../../utils/NotificationService').default
type AlertServiceInstance = typeof import('../../utils/AlertService').default
type ConfirmServiceInstance = typeof import('../../utils/ConfirmService').default
type AppearanceManagerInstance = typeof import('../../composables/useAppearance').default

interface AppStartupMethods {
  printDiskInfo(): Promise<void>
  prefetchResourceViews(): void
  checkFirstLoginAchievement(): Promise<void>
}

interface VtuMountContainerInspection {
  identifiedBeforeUnmount: boolean
  sameContainerRetained: boolean
  outerChildNodeCount: number
  outerContainsOnlyMountContainer: boolean
  containerChildNodeCount: number
  appSurfaceNodeCount: number
  notificationNodeCount: number
  notificationTargetNodeCount: number
  bodyNodesOutsideOwnedRootAdded: number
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

const homeProjection = (): TabProjection => ({
  revision: 0,
  opId: 0,
  activeTabId: 'home-tab',
  pendingTabId: null,
  activeSurfaceStatus: 'confirmed',
  tabs: [{ id: 'home-tab', title: '主页', isHome: true, kind: 'home' }],
})

const NotificationStub = defineComponent({
  name: 'AppTabOperationsNotificationStub',
  props: { inline: { type: Boolean, default: false } },
  template: `
    <div class="app-tab-operations-notifications">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="app-tab-operations-toast"
        data-app-tab-operations-toast
        role="status"
        aria-live="polite"
      >
        <span class="app-tab-operations-toast__title">{{ toast.title }}</span>
        <span class="app-tab-operations-toast__message">{{ toast.message }}</span>
      </div>
    </div>
  `,
  setup() {
    const toasts = ref<Array<{ id: number; title: string; message: string }>>([])
    let nextId = 1

    function showToast(options: { title?: string; message?: string } = {}): number {
      const toast = {
        id: nextId++,
        title: options.title ?? '通知',
        message: options.message ?? '',
      }
      toasts.value.push(toast)
      return toast.id
    }

    function showByType(title: string, message: string): number {
      return showToast({ title, message })
    }

    return {
      toasts,
      showToast,
      success: showByType,
      error: showByType,
      warning: showByType,
      info: showByType,
    }
  },
})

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

async function mountTabOperationsApp(folderCapture?: () => Promise<{ success: boolean }>) {
  await primeVueRendererTimer()
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const listeners = new Set<TabStateListener>()
  const restoreActions: Array<() => void> = []
  const settleDeferred: Array<() => void> = []
  let wrapper: VueWrapper | null = null
  let disposed = false
  let didUnmount = false
  let notificationService: NotificationServiceInstance | null = null
  let previousNotificationState: { toastComponent: unknown; isInitialized: boolean } | null = null
  let alertService: AlertServiceInstance | null = null
  let previousAlertState: { alertComponent: unknown; isInitialized: boolean } | null = null
  let confirmService: ConfirmServiceInstance | null = null
  let previousConfirmState: { confirmComponent: unknown; isInitialized: boolean } | null = null
  let appearanceManager: AppearanceManagerInstance | null = null
  let coordinatorModule: typeof import('../../composables/useBatchImportCoordinator') | null = null
  const appRoot = document.createElement('div')
  const bodyNodesBeforeMount = new Set(Array.from(document.body.childNodes))
  let vtuMountContainer: HTMLDivElement | null = null
  let mountContainerInspectionAtUnmount: VtuMountContainerInspection | null = null
  let timerResidueAfterUnmount: { timeoutHandles: number; intervalHandles: number } | null = null
  let readTimerResidue = (): { timeoutHandles: number; intervalHandles: number } => ({ timeoutHandles: 0, intervalHandles: 0 })

  const inspectVtuMountContainer = (): VtuMountContainerInspection => {
    const container = vtuMountContainer
    const notificationSelector = '.app-tab-operations-notifications, [data-app-tab-operations-toast]'
    return {
      identifiedBeforeUnmount: container !== null,
      sameContainerRetained: container !== null && container.parentNode === appRoot && appRoot.firstChild === container,
      outerChildNodeCount: appRoot.childNodes.length,
      outerContainsOnlyMountContainer: container !== null && appRoot.childNodes.length === 1 && appRoot.firstChild === container,
      containerChildNodeCount: container?.childNodes.length ?? -1,
      appSurfaceNodeCount: container?.querySelectorAll('#app, .grm-desktop-frame-host').length ?? -1,
      notificationNodeCount: container?.querySelectorAll(notificationSelector).length ?? -1,
      notificationTargetNodeCount: container?.querySelectorAll('.grm-desktop-frame__notification-target').length ?? -1,
      bodyNodesOutsideOwnedRootAdded: Array.from(document.body.childNodes)
        .filter((node) => node !== appRoot && !bodyNodesBeforeMount.has(node)).length,
    }
  }

  const unmountApp = (): void => {
    if (didUnmount) return
    wrapper?.unmount()
    wrapper = null
    didUnmount = true
    mountContainerInspectionAtUnmount = inspectVtuMountContainer()
    timerResidueAfterUnmount = readTimerResidue()
    notificationService?.init(null)
    alertService?.init(null)
    confirmService?.init(null)
  }

  let currentProjection = homeProjection()
  const tabCreate = vi.fn(async (_input: { title: string }): Promise<TabCreateResult> => ({ success: true }))
  const tabClose = vi.fn(async (_tabId: string): Promise<TabCreateResult> => ({ success: true }))
  const tabActivate = vi.fn(async (_tabId: string): Promise<TabCreateResult> => ({ success: true }))
  const unsubscribeTabState = vi.fn()
  const unsubscribeTabAction = vi.fn()
  const unsubscribeZoom = vi.fn()
  const unsubscribeSafetyKey = vi.fn()
  const nativeNotification = vi.fn()

  const electronApi = {
    tabGetAll: vi.fn(async () => ({ success: true, ...currentProjection })),
    tabCreate,
    tabClose,
    tabActivate,
    onTabStateChanged: vi.fn((listener: TabStateListener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        unsubscribeTabState()
      }
    }),
    onTabAction: vi.fn((_listener: (action: unknown) => void) => () => unsubscribeTabAction()),
    onAppZoomChanged: vi.fn(() => () => unsubscribeZoom()),
    onSafetyKeyTriggered: vi.fn(() => () => unsubscribeSafetyKey()),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    getDiskTypeByPath: vi.fn(async () => ({ success: false, error: 'SYNTHETIC_DISK_INFO_UNAVAILABLE' })),
    showNotification: nativeNotification,
  }

  Reflect.set(window, 'electronAPI', electronApi)

  const controller = {
    dispose: async () => {
      if (disposed) return
      unmountApp()
      for (const settle of settleDeferred.splice(0)) settle()
      await flushPromises()
      timerResidueAfterUnmount = readTimerResidue()
      for (const restore of restoreActions.splice(0).reverse()) restore()
      coordinatorModule?.__resetCoordinatorForTest()
      appearanceManager?.__resetForTest()
      if (notificationService && previousNotificationState) {
        notificationService.toastComponent = previousNotificationState.toastComponent
        notificationService.isInitialized = previousNotificationState.isInitialized
      }
      if (alertService && previousAlertState) {
        alertService.alertComponent = previousAlertState.alertComponent
        alertService.isInitialized = previousAlertState.isInitialized
      }
      if (confirmService && previousConfirmState) {
        confirmService.confirmComponent = previousConfirmState.confirmComponent
        confirmService.isInitialized = previousConfirmState.isInitialized
      }
      if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
      else Reflect.deleteProperty(window, 'electronAPI')
      appRoot.remove()
      disposed = true
      activeFixtures.delete(controller)
    },
  }
  activeFixtures.add(controller)

  try {
    const activeNotificationService = (await import('../../utils/NotificationService')).default
    notificationService = activeNotificationService
    previousNotificationState = {
      toastComponent: notificationService.toastComponent,
      isInitialized: notificationService.isInitialized,
    }
    alertService = (await import('../../utils/AlertService')).default
    previousAlertState = { alertComponent: alertService.alertComponent, isInitialized: alertService.isInitialized }
    confirmService = (await import('../../utils/ConfirmService')).default
    previousConfirmState = { confirmComponent: confirmService.confirmComponent, isInitialized: confirmService.isInitialized }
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
    const notificationStore = (await import('../../fun-ui/feedback/Notification/NotificationStore')).default
    const notificationStoreSpy = vi.spyOn(notificationStore, 'addMessage').mockImplementation((message) => ({
      ...message,
      id: 'SYNTHETIC_NOTIFICATION_MESSAGE',
      timestamp: '1970-01-01T00:00:00.000Z',
      read: false,
    }))
    restoreActions.push(() => notificationStoreSpy.mockRestore())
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
    const usageStartSpy = vi.spyOn(saveManager, 'startUsageTracking').mockResolvedValue(true)
    const usageEndSpy = vi.spyOn(saveManager, 'endUsageTracking').mockResolvedValue(true)
    const backupSpy = vi.spyOn(saveManager, 'backupEntireSaveData').mockResolvedValue({ success: true, backupPath: 'SYNTHETIC_BACKUP_PATH' })
    const appearanceInitSpy = vi.spyOn(appearanceManager, 'init').mockResolvedValue({
      appearance: { themeId: 'auto' },
      settings: {},
      loaded: true,
      changed: false,
    })
    const pagesSpy = vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([])
    const scanPluginsSpy = vi.spyOn(pluginManager, 'scanPlugins').mockResolvedValue([])
    const loadPluginsSpy = vi.spyOn(pluginManager, 'loadEnabledPlugins').mockResolvedValue(undefined)
    for (const spy of [
      settingsSpy, saveSettingsSpy, profileSpy, dataDirectorySpy, initializeSpy,
      usageStartSpy, usageEndSpy, backupSpy, appearanceInitSpy, pagesSpy,
      scanPluginsSpy, loadPluginsSpy,
    ]) restoreActions.push(() => spy.mockRestore())

    coordinatorModule.__resetCoordinatorForTest()
    appearanceManager.__resetForTest()
    setLanguage('zh-CN')

    const { default: App } = await import('../../App.vue')
    const startupMethodsValue: unknown = App.methods
    if (!hasAppStartupMethods(startupMethodsValue)) throw new Error('App startup fixture methods were unavailable')
    const startupMethods = startupMethodsValue
    const diskInfoSpy = vi.spyOn(startupMethods, 'printDiskInfo').mockResolvedValue(undefined)
    const prefetchSpy = vi.spyOn(startupMethods, 'prefetchResourceViews').mockImplementation(() => undefined)
    const firstLoginSpy = vi.spyOn(startupMethods, 'checkFirstLoginAchievement').mockResolvedValue(undefined)
    restoreActions.push(
      () => diskInfoSpy.mockRestore(),
      () => prefetchSpy.mockRestore(),
      () => firstLoginSpy.mockRestore(),
    )

    const routeCapture = folderCapture ?? (async () => ({ success: true }))
    const FolderRoute = defineComponent({
      name: 'ControlledFolderTabRoute',
      methods: { captureWorkspaceTabState: routeCapture },
      template: '<div class="controlled-folder-tab-route" />',
    })
    const router: Router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div class="app-tab-operations-home" />' } },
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

    const timeoutSchedule = vi.spyOn(globalThis, 'setTimeout')
    const timeoutClear = vi.spyOn(globalThis, 'clearTimeout')
    const intervalSchedule = vi.spyOn(globalThis, 'setInterval')
    const intervalClear = vi.spyOn(globalThis, 'clearInterval')
    readTimerResidue = () => {
      const clearedTimeouts = new Set(timeoutClear.mock.calls.map(([handle]) => handle))
      const clearedIntervals = new Set(intervalClear.mock.calls.map(([handle]) => handle))
      const timeoutHandles: Array<ReturnType<typeof globalThis.setTimeout>> = []
      const intervalHandles: Array<ReturnType<typeof globalThis.setInterval>> = []
      for (const result of timeoutSchedule.mock.results) {
        if (result.type === 'return') timeoutHandles.push(result.value)
      }
      for (const result of intervalSchedule.mock.results) {
        if (result.type === 'return') intervalHandles.push(result.value)
      }
      return {
        timeoutHandles: timeoutHandles.filter((handle) => !clearedTimeouts.has(handle)).length,
        intervalHandles: intervalHandles.filter((handle) => !clearedIntervals.has(handle)).length,
      }
    }
    restoreActions.push(
      () => timeoutSchedule.mockRestore(),
      () => timeoutClear.mockRestore(),
      () => intervalSchedule.mockRestore(),
      () => intervalClear.mockRestore(),
    )

    document.body.appendChild(appRoot)
    wrapper = mount(App, {
      global: {
        plugins: [createPinia(), router, i18n],
        stubs: {
          AppBootOverlay: { template: '<div class="stub-app-boot" />' },
          AppSidebar: { template: '<aside class="stub-app-sidebar" />' },
          GlobalAudioPlayer: { template: '<div class="stub-audio-player" />' },
          GlobalBatchImportHost: { template: '<div class="stub-batch-import-host" />' },
          InsertDriveDialog: { template: '<div class="stub-insert-drive-dialog" />' },
          'fun-notification': NotificationStub,
          'fun-alert': { template: '<div class="stub-alert" />' },
          'fun-confirm-dialog': { template: '<div class="stub-confirm" />' },
          FunModal: { template: '<div class="stub-modal"><slot /><slot name="footer" /></div>' },
          ChangelogEntryCard: { template: '<div class="stub-changelog-entry" />' },
          BatchImportDialog: { template: '<div class="stub-batch-dialog" />' },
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
    }, { timeout: 5000, interval: 25 })
    if (!wrapper) throw new Error('Controlled App fixture was unmounted before readiness')
    const identifiedMountContainer = appRoot.firstElementChild
    if (
      appRoot.childNodes.length !== 1
      || !(identifiedMountContainer instanceof HTMLDivElement)
      || appRoot.firstChild !== identifiedMountContainer
      || !identifiedMountContainer.querySelector('.grm-desktop-frame-host')
    ) {
      throw new Error('Owned VTU mount container did not contain the mounted App surface')
    }
    vtuMountContainer = identifiedMountContainer

    const publishProjection = (projection: TabProjection): void => {
      currentProjection = projection
      for (const listener of [...listeners]) listener(projection)
    }
    const trackDeferredCleanup = (settle: () => void): void => {
      settleDeferred.push(settle)
    }
    const unmount = (): void => {
      unmountApp()
    }

    const context = {
      wrapper,
      router,
      electronApi,
      notificationService: activeNotificationService,
      publishProjection,
      subscriberCount: () => listeners.size,
      unsubscribeTabState,
      unsubscribeTabAction,
      unsubscribeZoom,
      unsubscribeSafetyKey,
      nativeNotification,
      trackDeferredCleanup,
      unmount,
      dispose: controller.dispose,
      mountContainerInspectionAtUnmount: () => mountContainerInspectionAtUnmount ?? inspectVtuMountContainer(),
      inspectVtuMountContainer,
      timerResidueAfterUnmount: () => timerResidueAfterUnmount ?? readTimerResidue(),
      appRootWasRemoved: () => !appRoot.isConnected,
      mountContainerRemovedWithOwnedRoot: () => vtuMountContainer !== null
        && vtuMountContainer.parentNode === appRoot
        && !appRoot.isConnected
        && !vtuMountContainer.isConnected
        && !document.documentElement.contains(vtuMountContainer),
      apiIsRestored: () => previousElectronApi
        ? (() => {
          const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
          return current !== undefined
            && current.configurable === previousElectronApi.configurable
            && current.enumerable === previousElectronApi.enumerable
            && current.writable === previousElectronApi.writable
            && current.value === previousElectronApi.value
            && current.get === previousElectronApi.get
            && current.set === previousElectronApi.set
        })()
        : !Reflect.has(window, 'electronAPI'),
    }
    return context
  } catch (error) {
    await controller.dispose()
    throw error
  }
}

function deferred<T>() {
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

function browserTabProjection(revision: number, activeTabId = 'browser-tab'): TabProjection {
  return {
    revision,
    opId: revision,
    activeTabId,
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed',
    tabs: [
      { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
      { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
    ],
  }
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
  vi.restoreAllMocks()
})

describe('真实 App / TabBar 标签页操作闭环', () => {
  it('新建按钮调用公开 tabCreate，只有确认投影到达后才显示并选择新标签', async () => {
    const fixture = await mountTabOperationsApp()
    const createButton = fixture.wrapper.find('button[aria-label="新建标签页"]')

    await createButton.trigger('click')
    await flushPromises()

    const stateBeforeProjection = {
      request: fixture.electronApi.tabCreate.mock.calls[0]?.[0],
      tabCount: fixture.wrapper.findAll('[role="tab"]').length,
      activeTabs: fixture.wrapper.findAll('[role="tab"][aria-selected="true"]').length,
    }

    fixture.publishProjection({
      revision: 1,
      opId: 1,
      activeTabId: 'new-browser-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [
        { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
        { id: 'new-browser-tab', title: '新标签页', kind: 'browser-view' },
      ],
    })
    await nextTick()

    expect({
      createCallCount: fixture.electronApi.tabCreate.mock.calls.length,
      request: stateBeforeProjection.request,
      tabCountBeforeProjection: stateBeforeProjection.tabCount,
      activeCountBeforeProjection: stateBeforeProjection.activeTabs,
      visibleTitlesAfterProjection: fixture.wrapper.findAll('[role="tab"]').map((tab) => tab.text()),
      selectedAfterProjection: fixture.wrapper.find('[role="tab"][aria-selected="true"]').text(),
    }).toEqual({
      createCallCount: 1,
      request: { title: '新标签页' },
      tabCountBeforeProjection: 1,
      activeCountBeforeProjection: 1,
      visibleTitlesAfterProjection: ['主页', '新标签页'],
      selectedAfterProjection: '新标签页',
    })
  })

  it('创建请求等待期间合并重复点击，失败完成后入口可以再次创建', async () => {
    const fixture = await mountTabOperationsApp()
    const firstCreate = deferred<TabCreateResult>()
    fixture.trackDeferredCleanup(() => firstCreate.resolve({ success: false, error: 'SYNTHETIC_CLEANUP' }))
    fixture.electronApi.tabCreate
      .mockImplementationOnce(() => firstCreate.promise)
      .mockResolvedValueOnce({ success: true })
    const button = fixture.wrapper.find('button[aria-label="新建标签页"]')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await Promise.all([button.trigger('click'), button.trigger('click')])
    await flushPromises()
    const callsWhileFirstRequestPending = fixture.electronApi.tabCreate.mock.calls.length

    firstCreate.resolve({ success: false, error: 'SYNTHETIC_CREATE_DECLINED' })
    await flushPromises()
    await button.trigger('click')
    await flushPromises()

    expect({
      callsWhileFirstRequestPending,
      callsAfterFailureAndRetry: fixture.electronApi.tabCreate.mock.calls.length,
      everyRequestHasNoUrl: fixture.electronApi.tabCreate.mock.calls.every(([request]) => Object.keys(request).sort().join(',') === 'title'),
    }).toEqual({
      callsWhileFirstRequestPending: 1,
      callsAfterFailureAndRetry: 2,
      everyRequestHasNoUrl: true,
    })
  })

  it('创建返回失败或抛错时都在现有通知轨道显示安全反馈', async () => {
    const fixture = await mountTabOperationsApp()
    const privateMarker = 'SYNTHETIC_INTERNAL_CREATE_DETAIL'
    fixture.electronApi.tabCreate
      .mockResolvedValueOnce({ success: false, error: privateMarker })
      .mockRejectedValueOnce(new Error(privateMarker))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const button = fixture.wrapper.find('button[aria-label="新建标签页"]')
    const observations: Array<{ count: number; safe: boolean }> = []

    await button.trigger('click')
    await flushPromises()
    observations.push({
      count: fixture.wrapper.findAll('[data-app-tab-operations-toast]').length,
      safe: !fixture.wrapper.text().includes(privateMarker),
    })

    await button.trigger('click')
    await flushPromises()
    observations.push({
      count: fixture.wrapper.findAll('[data-app-tab-operations-toast]').length,
      safe: !fixture.wrapper.text().includes(privateMarker),
    })

    expect({
      callCount: fixture.electronApi.tabCreate.mock.calls.length,
      eachFailureWasVisible: observations.length === 2 && observations.every((item, index) => item.count > index),
      detailsStayedHidden: observations.every((item) => item.safe),
    }).toEqual({ callCount: 2, eachFailureWasVisible: true, detailsStayedHidden: true })
  })

  it('主页不能关闭；非主页关闭失败有反馈，成功后等权威投影才移除标签', async () => {
    const fixture = await mountTabOperationsApp()
    fixture.publishProjection(browserTabProjection(1))
    await nextTick()
    fixture.electronApi.tabClose
      .mockResolvedValueOnce({ success: false, error: 'SYNTHETIC_CLOSE_DECLINED' })
      .mockResolvedValueOnce({ success: true })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const tabs = fixture.wrapper.findAll('[role="tab"]')
    const homeHasNoCloseButton = !tabs[0]?.find('button[aria-label^="关闭"]').exists()
    const browserClose = tabs[1]?.find('button[aria-label="关闭浏览标签"]')
    await browserClose?.trigger('click')
    await flushPromises()
    const retainedAfterFailure = fixture.wrapper.find('[role="tab"][aria-label="关闭浏览标签"]').exists()
      || fixture.wrapper.findAll('[role="tab"]').some((tab) => tab.text().includes('浏览标签'))
    const stillSelectedAfterFailure = fixture.wrapper.find('[role="tab"][aria-selected="true"]').text().includes('浏览标签')
    const feedbackAfterFailure = fixture.wrapper.findAll('[data-app-tab-operations-toast]').length

    await browserClose?.trigger('click')
    await flushPromises()
    const retainedAfterSuccessResponse = fixture.wrapper.findAll('[role="tab"]').some((tab) => tab.text().includes('浏览标签'))

    fixture.publishProjection({
      revision: 2,
      opId: 2,
      activeTabId: 'home-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [{ id: 'home-tab', title: '主页', isHome: true, kind: 'home' }],
    })
    await nextTick()

    expect({
      homeHasNoCloseButton,
      closeCallCount: fixture.electronApi.tabClose.mock.calls.length,
      closedTabId: fixture.electronApi.tabClose.mock.calls[0]?.[0],
      feedbackAfterFailure,
      retainedAfterFailure,
      stillSelectedAfterFailure,
      retainedAfterSuccessResponse,
      removedAfterProjection: !fixture.wrapper.findAll('[role="tab"]').some((tab) => tab.text().includes('浏览标签')),
      homeSelectedAfterProjection: fixture.wrapper.find('[role="tab"][aria-selected="true"]').text() === '主页',
    }).toEqual({
      homeHasNoCloseButton: true,
      closeCallCount: 2,
      closedTabId: 'browser-tab',
      feedbackAfterFailure: expect.any(Number),
      retainedAfterFailure: true,
      stillSelectedAfterFailure: true,
      retainedAfterSuccessResponse: true,
      removedAfterProjection: true,
      homeSelectedAfterProjection: true,
    })
    expect(feedbackAfterFailure).toBeGreaterThan(0)
  })

  it('folder-route capture失败或投影pending时阻止创建/离开；capture成功后恢复创建', async () => {
    const capture = vi.fn(async () => ({ success: false }))
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: true })
    const fixture = await mountTabOperationsApp(capture)
    fixture.publishProjection({
      revision: 1,
      opId: 1,
      activeTabId: 'folder-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [
        { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
        { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
        { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
      ],
    })
    await nextTick()
    await fixture.router.push({
      name: 'folder-tab-route',
      params: { folderId: 'synthetic-folder' },
      query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
    })
    await nextTick()

    const folderUrl = fixture.router.currentRoute.value.fullPath
    await fixture.wrapper.find('button[aria-label="新建标签页"]').trigger('click')
    await flushPromises()
    const createCallsAfterCaptureFailure = fixture.electronApi.tabCreate.mock.calls.length

    fixture.publishProjection({
      revision: 2,
      opId: 2,
      activeTabId: 'folder-tab',
      pendingTabId: 'browser-tab',
      activeSurfaceStatus: 'pending',
      tabs: [
        { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
        { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
        { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
      ],
    })
    await nextTick()
    const browserTab = fixture.wrapper.findAll('[role="tab"]').find((tab) => tab.text().includes('浏览标签'))
    expect(browserTab).toBeDefined()
    if (browserTab) await browserTab.trigger('click')
    const activateCallsWhilePending = fixture.electronApi.tabActivate.mock.calls.length
    await fixture.wrapper.find('button[aria-label="新建标签页"]').trigger('click')
    await flushPromises()

    fixture.publishProjection({
      revision: 3,
      opId: 3,
      activeTabId: 'folder-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [
        { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
        { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
        { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
      ],
    })
    await nextTick()
    await fixture.wrapper.find('button[aria-label="新建标签页"]').trigger('click')
    await flushPromises()

    expect({
      captureCalls: capture.mock.calls.length,
      createCallsAfterCaptureFailure,
      createCallsAfterPendingAndSuccessfulCapture: fixture.electronApi.tabCreate.mock.calls.length,
      activateCallsWhilePending,
      routeStayedOnFolder: fixture.router.currentRoute.value.fullPath === folderUrl,
      finalCreateRequest: fixture.electronApi.tabCreate.mock.calls.slice(-1)[0]?.[0],
    }).toEqual({
      captureCalls: 2,
      createCallsAfterCaptureFailure: 0,
      createCallsAfterPendingAndSuccessfulCapture: 1,
      activateCallsWhilePending: 0,
      routeStayedOnFolder: true,
      finalCreateRequest: { title: '新标签页' },
    })
  })

  it('App卸载后迟到的创建结果不再触发通知或投影，tab listener与夹具资源被释放', async () => {
    const fixture = await mountTabOperationsApp()
    const lateResult = deferred<TabCreateResult>()
    fixture.trackDeferredCleanup(() => lateResult.resolve({ success: false, error: 'SYNTHETIC_CLEANUP' }))
    fixture.electronApi.tabCreate.mockImplementationOnce(() => lateResult.promise)
    const notificationMethodSpies = [
      vi.spyOn(fixture.notificationService, 'toast'),
      vi.spyOn(fixture.notificationService, 'show'),
      vi.spyOn(fixture.notificationService, 'error'),
      vi.spyOn(fixture.notificationService, 'success'),
      vi.spyOn(fixture.notificationService, 'warning'),
      vi.spyOn(fixture.notificationService, 'info'),
    ]
    const notificationCallsBeforeUnmount = notificationMethodSpies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
    const button = fixture.wrapper.find('button[aria-label="新建标签页"]')

    await button.trigger('click')
    await flushPromises()
    fixture.unmount()
    const mountContainerInspectionAtUnmount = fixture.mountContainerInspectionAtUnmount()
    const timerResidueAtUnmount = fixture.timerResidueAfterUnmount()
    const listenersAfterUnmount = fixture.subscriberCount()
    lateResult.resolve({ success: false, error: 'SYNTHETIC_LATE_FAILURE' })
    await flushPromises()
    fixture.publishProjection({
      revision: 100,
      opId: 100,
      activeTabId: 'late-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [{ id: 'late-tab', title: '迟到标签', kind: 'browser-view' }],
    })
    await nextTick()
    const notificationCallsAfterLateResult = notificationMethodSpies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
      - notificationCallsBeforeUnmount
    const subscribersAfterLateProjection = fixture.subscriberCount()
    const mountContainerInspectionAfterLateResults = fixture.inspectVtuMountContainer()
    await fixture.dispose()
    const appRootWasRemoved = fixture.appRootWasRemoved()
    const mountContainerRemovedWithOwnedRoot = fixture.mountContainerRemovedWithOwnedRoot()
    const timerResidueAfterDrain = fixture.timerResidueAfterUnmount()
    for (const spy of notificationMethodSpies) spy.mockRestore()

    const pendingCapture = deferred<{ success: boolean }>()
    const captureFixture = await mountTabOperationsApp(() => pendingCapture.promise)
    captureFixture.trackDeferredCleanup(() => pendingCapture.resolve({ success: false }))
    captureFixture.publishProjection({
      revision: 1,
      opId: 1,
      activeTabId: 'folder-tab',
      pendingTabId: null,
      activeSurfaceStatus: 'confirmed',
      tabs: [
        { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
        { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
      ],
    })
    await nextTick()
    await captureFixture.router.push({
      name: 'folder-tab-route',
      params: { folderId: 'synthetic-folder' },
      query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
    })
    await nextTick()
    const lateCaptureToast = vi.spyOn(captureFixture.notificationService, 'toast')
    await captureFixture.wrapper.find('button[aria-label="新建标签页"]').trigger('click')
    await flushPromises()
    const createsWhileCapturePending = captureFixture.electronApi.tabCreate.mock.calls.length
    captureFixture.unmount()
    const mountContainerDuringPendingCapture = captureFixture.mountContainerInspectionAtUnmount()
    pendingCapture.resolve({ success: true })
    await flushPromises()
    const createsAfterUnmountedCapture = captureFixture.electronApi.tabCreate.mock.calls.length
    const toastsAfterUnmountedCapture = lateCaptureToast.mock.calls.length
    const mountContainerAfterLateCapture = captureFixture.inspectVtuMountContainer()
    await captureFixture.dispose()
    const captureMountContainerRemovedWithOwnedRoot = captureFixture.mountContainerRemovedWithOwnedRoot()

    expect({
      listenersAfterUnmount,
      stateListenerUnsubscribed: fixture.unsubscribeTabState.mock.calls.length,
      actionListenerUnsubscribed: fixture.unsubscribeTabAction.mock.calls.length,
      zoomListenerUnsubscribed: fixture.unsubscribeZoom.mock.calls.length,
      safetyKeyListenerUnsubscribed: fixture.unsubscribeSafetyKey.mock.calls.length,
      notificationCallsAfterLateResult,
      nativeNotificationsAfterLateResult: fixture.nativeNotification.mock.calls.length,
      detachedAppRoot: !document.querySelector('.grm-desktop-frame-host'),
      mountContainerInspectionAtUnmount,
      mountContainerInspectionAfterLateResults,
      appRootWasRemoved,
      mountContainerRemovedWithOwnedRoot,
      timerResidueAtUnmount,
      timerResidueAfterDrain,
      subscribersAfterLateProjection,
      apiRestored: fixture.apiIsRestored(),
      createsWhileCapturePending,
      createsAfterUnmountedCapture,
      toastsAfterUnmountedCapture,
      mountContainerDuringPendingCapture,
      mountContainerAfterLateCapture,
      captureMountContainerRemovedWithOwnedRoot,
    }).toEqual({
      listenersAfterUnmount: 0,
      stateListenerUnsubscribed: 1,
      actionListenerUnsubscribed: 1,
      zoomListenerUnsubscribed: 1,
      safetyKeyListenerUnsubscribed: 1,
      notificationCallsAfterLateResult: 0,
      nativeNotificationsAfterLateResult: 0,
      detachedAppRoot: true,
      mountContainerInspectionAtUnmount: {
        identifiedBeforeUnmount: true,
        sameContainerRetained: true,
        outerChildNodeCount: 1,
        outerContainsOnlyMountContainer: true,
        containerChildNodeCount: 0,
        appSurfaceNodeCount: 0,
        notificationNodeCount: 0,
        notificationTargetNodeCount: 0,
        bodyNodesOutsideOwnedRootAdded: 0,
      },
      mountContainerInspectionAfterLateResults: {
        identifiedBeforeUnmount: true,
        sameContainerRetained: true,
        outerChildNodeCount: 1,
        outerContainsOnlyMountContainer: true,
        containerChildNodeCount: 0,
        appSurfaceNodeCount: 0,
        notificationNodeCount: 0,
        notificationTargetNodeCount: 0,
        bodyNodesOutsideOwnedRootAdded: 0,
      },
      appRootWasRemoved: true,
      mountContainerRemovedWithOwnedRoot: true,
      timerResidueAtUnmount: { timeoutHandles: 0, intervalHandles: 0 },
      timerResidueAfterDrain: { timeoutHandles: 0, intervalHandles: 0 },
      subscribersAfterLateProjection: 0,
      apiRestored: true,
      createsWhileCapturePending: 0,
      createsAfterUnmountedCapture: 0,
      toastsAfterUnmountedCapture: 0,
      mountContainerDuringPendingCapture: {
        identifiedBeforeUnmount: true,
        sameContainerRetained: true,
        outerChildNodeCount: 1,
        outerContainsOnlyMountContainer: true,
        containerChildNodeCount: 0,
        appSurfaceNodeCount: 0,
        notificationNodeCount: 0,
        notificationTargetNodeCount: 0,
        bodyNodesOutsideOwnedRootAdded: 0,
      },
      mountContainerAfterLateCapture: {
        identifiedBeforeUnmount: true,
        sameContainerRetained: true,
        outerChildNodeCount: 1,
        outerContainsOnlyMountContainer: true,
        containerChildNodeCount: 0,
        appSurfaceNodeCount: 0,
        notificationNodeCount: 0,
        notificationTargetNodeCount: 0,
        bodyNodesOutsideOwnedRootAdded: 0,
      },
      captureMountContainerRemovedWithOwnedRoot: true,
    })
  })

  it('folder capture等待期间投影进入新pending操作后迟到成功不激活旧目标', async () => {
    const captureStarted = deferred<void>()
    const captureResult = deferred<{ success: boolean }>()
    const folderCapture = vi.fn(() => {
      captureStarted.resolve()
      return captureResult.promise
    })
    const fixture = await mountTabOperationsApp(folderCapture)
    fixture.trackDeferredCleanup(() => {
      captureStarted.resolve()
      captureResult.resolve({ success: false })
    })
    let captureDeadline: ReturnType<typeof setTimeout> | undefined

    try {
      fixture.publishProjection({
        revision: 1,
        opId: 1,
        activeTabId: 'folder-tab',
        pendingTabId: null,
        activeSurfaceStatus: 'confirmed',
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
          { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
          { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
        ],
      })
      await fixture.router.push({
        name: 'folder-tab-route',
        params: { folderId: 'foldera1' },
        query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
      })
      await nextTick()

      const browserTab = fixture.wrapper.findAll('[role="tab"]').find((tab) => tab.text().includes('浏览标签'))
      if (!browserTab) throw new Error('Mounted TabBar did not render the projected browser tab')
      await browserTab.trigger('click')
      const captureWasStarted = await Promise.race([
        captureStarted.promise.then(() => true),
        new Promise<boolean>((resolve) => {
          captureDeadline = setTimeout(() => resolve(false), 1000)
        }),
      ])
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureDeadline = undefined
      expect(captureWasStarted).toBe(true)

      const activationsBeforeCaptureAck = fixture.electronApi.tabActivate.mock.calls.length
      fixture.publishProjection({
        revision: 2,
        opId: 1,
        activeTabId: 'folder-tab',
        pendingTabId: 'browser-tab',
        activeSurfaceStatus: 'pending',
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
          { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
          { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
        ],
      })
      await nextTick()
      captureResult.resolve({ success: true })
      await flushPromises()
      await nextTick()

      expect({
        captureCalls: folderCapture.mock.calls.length,
        activationsBeforeCaptureAck,
        activationsAfterStaleCaptureAck: fixture.electronApi.tabActivate.mock.calls.length,
      }).toEqual({
        captureCalls: 1,
        activationsBeforeCaptureAck: 0,
        activationsAfterStaleCaptureAck: 0,
      })
    } finally {
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureStarted.resolve()
      captureResult.resolve({ success: false })
      await fixture.dispose()
    }
  })

  it('folder route的真实组件被替换后旧组件capture迟到成功不激活标签', async () => {
    const captureStarted = deferred<void>()
    const captureResult = deferred<{ success: boolean }>()
    const folderCapture = vi.fn(() => {
      captureStarted.resolve()
      return captureResult.promise
    })
    const replacementCapture = vi.fn(async () => ({ success: true }))
    const ReplacementFolderRoute = defineComponent({
      name: 'ReplacementControlledFolderTabRoute',
      methods: { captureWorkspaceTabState: replacementCapture },
      template: '<div class="replacement-controlled-folder-tab-route" />',
    })
    const fixture = await mountTabOperationsApp(folderCapture)
    fixture.trackDeferredCleanup(() => {
      captureStarted.resolve()
      captureResult.resolve({ success: false })
    })
    let captureDeadline: ReturnType<typeof setTimeout> | undefined

    try {
      fixture.publishProjection({
        revision: 1,
        opId: 1,
        activeTabId: 'folder-tab',
        pendingTabId: null,
        activeSurfaceStatus: 'confirmed',
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
          { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
          { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
        ],
      })
      await fixture.router.push({
        name: 'folder-tab-route',
        params: { folderId: 'foldera1' },
        query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
      })
      await nextTick()

      const browserTab = fixture.wrapper.findAll('[role="tab"]').find((tab) => tab.text().includes('浏览标签'))
      if (!browserTab) throw new Error('Mounted TabBar did not render the projected browser tab')
      await browserTab.trigger('click')
      const captureWasStarted = await Promise.race([
        captureStarted.promise.then(() => true),
        new Promise<boolean>((resolve) => {
          captureDeadline = setTimeout(() => resolve(false), 1000)
        }),
      ])
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureDeadline = undefined
      expect(captureWasStarted).toBe(true)
      const activationsBeforeCaptureAck = fixture.electronApi.tabActivate.mock.calls.length

      fixture.router.addRoute({
        path: '/folder-replacement/:folderId',
        name: 'replacement-folder-tab-route',
        meta: { isFolderWindow: true },
        component: ReplacementFolderRoute,
      })
      await fixture.router.push({
        name: 'replacement-folder-tab-route',
        params: { folderId: 'folderb2' },
        query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
      })
      await flushPromises()
      await nextTick()

      const replacementComponentMounted = fixture.router.currentRoute.value.name === 'replacement-folder-tab-route'
        && fixture.router.currentRoute.value.query.workspaceTabId === 'folder-tab'
        && fixture.wrapper.find('.replacement-controlled-folder-tab-route').exists()
        && !fixture.wrapper.find('.controlled-folder-tab-route').exists()
      const replacementCaptureCallsBeforeLateAck = replacementCapture.mock.calls.length
      captureResult.resolve({ success: true })
      await flushPromises()
      await nextTick()

      expect({
        replacementComponentMounted,
        activationsBeforeCaptureAck,
        activationsAfterOldComponentAck: fixture.electronApi.tabActivate.mock.calls.length,
        replacementCaptureCallsBeforeLateAck,
        replacementCaptureCallsAfterLateAck: replacementCapture.mock.calls.length,
      }).toEqual({
        replacementComponentMounted: true,
        activationsBeforeCaptureAck: 0,
        activationsAfterOldComponentAck: 0,
        replacementCaptureCallsBeforeLateAck: 0,
        replacementCaptureCallsAfterLateAck: 0,
      })
    } finally {
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureStarted.resolve()
      captureResult.resolve({ success: false })
      await fixture.dispose()
    }
  })

  it('App实际卸载后folder capture迟到成功不激活标签或显示通知并释放夹具资源', async () => {
    const captureStarted = deferred<void>()
    const captureResult = deferred<{ success: boolean }>()
    const folderCapture = vi.fn(() => {
      captureStarted.resolve()
      return captureResult.promise
    })
    const fixture = await mountTabOperationsApp(folderCapture)
    fixture.trackDeferredCleanup(() => {
      captureStarted.resolve()
      captureResult.resolve({ success: false })
    })
    const toastSpy = vi.spyOn(fixture.notificationService, 'toast')
    let captureDeadline: ReturnType<typeof setTimeout> | undefined

    try {
      fixture.publishProjection({
        revision: 1,
        opId: 1,
        activeTabId: 'folder-tab',
        pendingTabId: null,
        activeSurfaceStatus: 'confirmed',
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
          { id: 'browser-tab', title: '浏览标签', kind: 'browser-view' },
          { id: 'folder-tab', title: '文件夹标签', kind: 'folder-route' },
        ],
      })
      await fixture.router.push({
        name: 'folder-tab-route',
        params: { folderId: 'foldera1' },
        query: { pageId: 'games', workspaceTabId: 'folder-tab', workspaceOpId: '1', workspacePhase: 'navigation' },
      })
      await nextTick()

      const browserTab = fixture.wrapper.findAll('[role="tab"]').find((tab) => tab.text().includes('浏览标签'))
      if (!browserTab) throw new Error('Mounted TabBar did not render the projected browser tab')
      await browserTab.trigger('click')
      const captureWasStarted = await Promise.race([
        captureStarted.promise.then(() => true),
        new Promise<boolean>((resolve) => {
          captureDeadline = setTimeout(() => resolve(false), 1000)
        }),
      ])
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureDeadline = undefined
      expect(captureWasStarted).toBe(true)
      const activationsBeforeUnmount = fixture.electronApi.tabActivate.mock.calls.length

      fixture.unmount()
      const listenersAfterUnmount = fixture.subscriberCount()
      const stateListenerUnsubscribed = fixture.unsubscribeTabState.mock.calls.length
      const actionListenerUnsubscribed = fixture.unsubscribeTabAction.mock.calls.length
      const zoomListenerUnsubscribed = fixture.unsubscribeZoom.mock.calls.length
      const safetyKeyListenerUnsubscribed = fixture.unsubscribeSafetyKey.mock.calls.length
      const mountContainerInspectionAtUnmount = fixture.mountContainerInspectionAtUnmount()
      const timerResidueAtUnmount = fixture.timerResidueAfterUnmount()

      captureResult.resolve({ success: true })
      await flushPromises()
      await nextTick()
      const activationsAfterLateAck = fixture.electronApi.tabActivate.mock.calls.length
      const toastCallsAfterLateAck = toastSpy.mock.calls.length
      const nativeNotificationsAfterLateAck = fixture.nativeNotification.mock.calls.length
      const mountContainerAfterLateAck = fixture.inspectVtuMountContainer()
      await fixture.dispose()

      expect({
        captureCalls: folderCapture.mock.calls.length,
        activationsBeforeUnmount,
        activationsAfterLateAck,
        toastCallsAfterLateAck,
        nativeNotificationsAfterLateAck,
        listenersAfterUnmount,
        stateListenerUnsubscribed,
        actionListenerUnsubscribed,
        zoomListenerUnsubscribed,
        safetyKeyListenerUnsubscribed,
        mountContainerInspectionAtUnmount,
        mountContainerAfterLateAck,
        appRootWasRemoved: fixture.appRootWasRemoved(),
        mountContainerRemovedWithOwnedRoot: fixture.mountContainerRemovedWithOwnedRoot(),
        timerResidueAtUnmount,
        timerResidueAfterDrain: fixture.timerResidueAfterUnmount(),
        apiRestored: fixture.apiIsRestored(),
      }).toEqual({
        captureCalls: 1,
        activationsBeforeUnmount: 0,
        activationsAfterLateAck: 0,
        toastCallsAfterLateAck: 0,
        nativeNotificationsAfterLateAck: 0,
        listenersAfterUnmount: 0,
        stateListenerUnsubscribed: 1,
        actionListenerUnsubscribed: 1,
        zoomListenerUnsubscribed: 1,
        safetyKeyListenerUnsubscribed: 1,
        mountContainerInspectionAtUnmount: {
          identifiedBeforeUnmount: true,
          sameContainerRetained: true,
          outerChildNodeCount: 1,
          outerContainsOnlyMountContainer: true,
          containerChildNodeCount: 0,
          appSurfaceNodeCount: 0,
          notificationNodeCount: 0,
          notificationTargetNodeCount: 0,
          bodyNodesOutsideOwnedRootAdded: 0,
        },
        mountContainerAfterLateAck: {
          identifiedBeforeUnmount: true,
          sameContainerRetained: true,
          outerChildNodeCount: 1,
          outerContainsOnlyMountContainer: true,
          containerChildNodeCount: 0,
          appSurfaceNodeCount: 0,
          notificationNodeCount: 0,
          notificationTargetNodeCount: 0,
          bodyNodesOutsideOwnedRootAdded: 0,
        },
        appRootWasRemoved: true,
        mountContainerRemovedWithOwnedRoot: true,
        timerResidueAtUnmount: { timeoutHandles: 0, intervalHandles: 0 },
        timerResidueAfterDrain: { timeoutHandles: 0, intervalHandles: 0 },
        apiRestored: true,
      })
    } finally {
      if (captureDeadline !== undefined) clearTimeout(captureDeadline)
      captureStarted.resolve()
      captureResult.resolve({ success: false })
      try {
        await fixture.dispose()
      } finally {
        toastSpy.mockRestore()
      }
    }
  })

  it('真实 App mount 后通过公开 SaveManager SPI 开始跟踪；真实卸载成功结束一次并完整清理', async () => {
    const fixture = await mountTabOperationsApp()
    try {
      const saveManager = (await import('../../utils/SaveManager')).default
      const startUsageTracking = vi.mocked(saveManager.startUsageTracking)
      const endUsageTracking = vi.mocked(saveManager.endUsageTracking)

      await vi.waitFor(async () => {
        await flushPromises()
        await nextTick()
        expect(startUsageTracking).toHaveBeenCalledTimes(1)
      }, { timeout: 1000, interval: 25 })
      expect(endUsageTracking).not.toHaveBeenCalled()

      fixture.unmount()
      await vi.waitFor(async () => {
        await flushPromises()
        await nextTick()
        expect(endUsageTracking).toHaveBeenCalledTimes(1)
      }, { timeout: 1000, interval: 25 })

      const callsBeforeRestore = {
        startCalls: startUsageTracking.mock.calls.length,
        endCalls: endUsageTracking.mock.calls.length,
      }
      const cleanupAtUnmount = {
        subscriberCount: fixture.subscriberCount(),
        stateListenerUnsubscribed: fixture.unsubscribeTabState.mock.calls.length,
        actionListenerUnsubscribed: fixture.unsubscribeTabAction.mock.calls.length,
        zoomListenerUnsubscribed: fixture.unsubscribeZoom.mock.calls.length,
        safetyKeyListenerUnsubscribed: fixture.unsubscribeSafetyKey.mock.calls.length,
        mountContainer: fixture.mountContainerInspectionAtUnmount(),
        timerResidue: fixture.timerResidueAfterUnmount(),
      }
      await fixture.dispose()

      expect(callsBeforeRestore).toEqual({ startCalls: 1, endCalls: 1 })
      expect(cleanupAtUnmount).toEqual({
        subscriberCount: 0,
        stateListenerUnsubscribed: 1,
        actionListenerUnsubscribed: 1,
        zoomListenerUnsubscribed: 1,
        safetyKeyListenerUnsubscribed: 1,
        mountContainer: {
          identifiedBeforeUnmount: true,
          sameContainerRetained: true,
          outerChildNodeCount: 1,
          outerContainsOnlyMountContainer: true,
          containerChildNodeCount: 0,
          appSurfaceNodeCount: 0,
          notificationNodeCount: 0,
          notificationTargetNodeCount: 0,
          bodyNodesOutsideOwnedRootAdded: 0,
        },
        timerResidue: { timeoutHandles: 0, intervalHandles: 0 },
      })
      expect({
        appRootWasRemoved: fixture.appRootWasRemoved(),
        mountContainerRemovedWithOwnedRoot: fixture.mountContainerRemovedWithOwnedRoot(),
        timerResidue: fixture.timerResidueAfterUnmount(),
        apiRestored: fixture.apiIsRestored(),
      }).toEqual({
        appRootWasRemoved: true,
        mountContainerRemovedWithOwnedRoot: true,
        timerResidue: { timeoutHandles: 0, intervalHandles: 0 },
        apiRestored: true,
      })
    } finally {
      await fixture.dispose()
    }
  })

  it('真实卸载等待成功启动后的 held end；false 由原 consumer 记录且不产生迟到副作用', async () => {
    const fixture = await mountTabOperationsApp()
    const saveManager = (await import('../../utils/SaveManager')).default
    const startUsageTracking = vi.mocked(saveManager.startUsageTracking)
    const endUsageTracking = vi.mocked(saveManager.endUsageTracking)
    const endGate = deferred<boolean>()
    const endEntered = deferred<void>()
    let endSettled = false
    const endOperation = endGate.promise.then((value) => {
      endSettled = true
      return value
    })
    fixture.trackDeferredCleanup(() => {
      endEntered.resolve()
      endGate.resolve(false)
    })
    const toastSpy = vi.spyOn(fixture.notificationService, 'toast')
    const errorSpy = vi.spyOn(console, 'error')
    endUsageTracking.mockImplementationOnce(() => {
      endEntered.resolve()
      return endOperation
    })
    let deadline: ReturnType<typeof setTimeout> | undefined

    try {
      await vi.waitFor(async () => {
        await flushPromises()
        await nextTick()
        expect(startUsageTracking).toHaveBeenCalledTimes(1)
      }, { timeout: 1000, interval: 25 })
      expect(endUsageTracking).not.toHaveBeenCalled()

      const errorCallsBeforeUnmount = errorSpy.mock.calls.length
      const toastCallsBeforeUnmount = toastSpy.mock.calls.length
      const nativeNotificationsBeforeUnmount = fixture.nativeNotification.mock.calls.length
      fixture.unmount()

      const endEnteredBeforeDeadline = await Promise.race([
        endEntered.promise.then(() => true),
        new Promise<boolean>((resolve) => {
          deadline = setTimeout(() => resolve(false), 1000)
        }),
      ])
      if (deadline !== undefined) clearTimeout(deadline)
      deadline = undefined
      expect(endEnteredBeforeDeadline).toBe(true)
      await flushPromises()
      await nextTick()

      const heldEndSnapshot = {
        startCalls: startUsageTracking.mock.calls.length,
        endCalls: endUsageTracking.mock.calls.length,
        endSettled,
        errorCalls: errorSpy.mock.calls.length,
      }
      expect(heldEndSnapshot).toEqual({
        startCalls: 1,
        endCalls: 1,
        endSettled: false,
        errorCalls: errorCallsBeforeUnmount,
      })

      const mountContainerAtUnmount = fixture.mountContainerInspectionAtUnmount()
      const cleanupAtUnmount = {
        subscriberCount: fixture.subscriberCount(),
        stateListenerUnsubscribed: fixture.unsubscribeTabState.mock.calls.length,
        actionListenerUnsubscribed: fixture.unsubscribeTabAction.mock.calls.length,
        zoomListenerUnsubscribed: fixture.unsubscribeZoom.mock.calls.length,
        safetyKeyListenerUnsubscribed: fixture.unsubscribeSafetyKey.mock.calls.length,
        timerResidue: fixture.timerResidueAfterUnmount(),
      }

      endGate.resolve(false)
      const endResultBeforeDeadline = await Promise.race([
        endOperation,
        new Promise<boolean | null>((resolve) => {
          deadline = setTimeout(() => resolve(null), 1000)
        }),
      ])
      if (deadline !== undefined) clearTimeout(deadline)
      deadline = undefined
      expect(endResultBeforeDeadline).toBe(false)
      await flushPromises()
      await nextTick()

      const callsBeforeRestore = {
        startCalls: startUsageTracking.mock.calls.length,
        endCalls: endUsageTracking.mock.calls.length,
        endSettled,
        errorCalls: errorSpy.mock.calls.length,
        toastCalls: toastSpy.mock.calls.length,
        nativeNotifications: fixture.nativeNotification.mock.calls.length,
      }
      await fixture.dispose()

      expect(callsBeforeRestore).toEqual({
        startCalls: 1,
        endCalls: 1,
        endSettled: true,
        errorCalls: errorCallsBeforeUnmount + 1,
        toastCalls: toastCallsBeforeUnmount,
        nativeNotifications: nativeNotificationsBeforeUnmount,
      })
      expect(errorSpy).toHaveBeenLastCalledWith(
        '停止应用使用时长跟踪失败:',
        expect.objectContaining({ message: '使用时长结束保存返回 false' }),
      )
      expect(cleanupAtUnmount).toEqual({
        subscriberCount: 0,
        stateListenerUnsubscribed: 1,
        actionListenerUnsubscribed: 1,
        zoomListenerUnsubscribed: 1,
        safetyKeyListenerUnsubscribed: 1,
        timerResidue: { timeoutHandles: 0, intervalHandles: 0 },
      })
      expect(fixture.inspectVtuMountContainer()).toEqual(mountContainerAtUnmount)
      expect({
        appRootWasRemoved: fixture.appRootWasRemoved(),
        mountContainerRemovedWithOwnedRoot: fixture.mountContainerRemovedWithOwnedRoot(),
        timerResidue: fixture.timerResidueAfterUnmount(),
        apiRestored: fixture.apiIsRestored(),
        errorCallsAfterDispose: errorSpy.mock.calls.length,
        toastCallsAfterDispose: toastSpy.mock.calls.length,
      }).toEqual({
        appRootWasRemoved: true,
        mountContainerRemovedWithOwnedRoot: true,
        timerResidue: { timeoutHandles: 0, intervalHandles: 0 },
        apiRestored: true,
        errorCallsAfterDispose: callsBeforeRestore.errorCalls,
        toastCallsAfterDispose: callsBeforeRestore.toastCalls,
      })
    } finally {
      if (deadline !== undefined) clearTimeout(deadline)
      endEntered.resolve()
      endGate.resolve(false)
      try {
        await fixture.dispose()
      } finally {
        toastSpy.mockRestore()
        errorSpy.mockRestore()
      }
    }
  })
})
