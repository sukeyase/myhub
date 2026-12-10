import { describe, expect, it, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, onBeforeUnmount, ref, type ComponentPublicInstance } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createPinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig } from '../../types/page'

interface AppIntegrationVm extends ComponentPublicInstance {
  isLoading: boolean
  activeTabIsHome: boolean
  isHomeMenuExpanded: boolean
  pages: PageConfig[]
  pluginNavigationItems: Array<{ id: string; name: string; icon: string; onClick?: () => void }>
  tabProjection: {
    revision: number
    opId: number
    activeTabId: string
    activeSurfaceStatus: string
    tabs: Array<{ id: string; title: string; isHome: boolean; kind?: string }>
  }
  shell: {
    state: { sidebarVisible: boolean; isCompact: boolean }
  }
  notificationTarget: HTMLElement | null
  batchImportCoordinator: { state: { phase: string } }
}

interface IntegrationContext {
  wrapper: VueWrapper
  host: HTMLElement
  vm: AppIntegrationVm
  router: Router
  notificationInitCount: () => number
  dispose: () => void
  electronApi: {
    tabActivate: ReturnType<typeof vi.fn>
    tabClose: ReturnType<typeof vi.fn>
  }
}

const ownedFixtureCleanups = new Set<() => void>()

function registerOwnedCleanup(cleanup: () => void): () => void {
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    ownedFixtureCleanups.delete(dispose)
    cleanup()
  }
  ownedFixtureCleanups.add(dispose)
  return dispose
}

function runCleanupSteps(steps: readonly (() => void)[]): void {
  let failed = false
  let firstError: unknown
  for (const step of steps) {
    try {
      step()
    } catch (error) {
      if (!failed) firstError = error
      failed = true
    }
  }
  if (failed) throw firstError
}

function installOwnedElectronApi(electronApi: object): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const restore = () => {
    if (originalDescriptor) Object.defineProperty(window, 'electronAPI', originalDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  }

  try {
    Object.assign(window, { electronAPI: electronApi })
  } catch (error) {
    restore()
    throw error
  }

  let restored = false
  return () => {
    if (restored) return
    restored = true
    restore()
  }
}

function isBackgroundIsolated(element: Element | null): boolean {
  return Boolean(element && (element.hasAttribute('inert') || element.getAttribute('aria-hidden') === 'true'))
}

const testPage: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: 'game',
  type: 'Game',
  description: '游戏资源',
  order: 1,
}

interface StubNotificationOptions {
  type?: string
  title?: string
  message?: string
  duration?: number
  persistent?: boolean
  silent?: boolean
}

const NotificationStub = defineComponent({
  name: 'NotificationStub',
  props: { inline: { type: Boolean, default: false } },
  template: `
    <div class="stub-notification">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="stub-notification-toast"
        :data-notification-id="toast.id"
      >
        <span class="stub-notification-title">{{ toast.title }}</span>
        <span class="stub-notification-message">{{ toast.message }}</span>
        <button type="button" class="stub-notification-close" @click="removeToast(toast.id)">关闭通知</button>
      </div>
    </div>
  `,
  setup() {
    const toasts = ref<Array<{ id: number; title: string; message: string; duration: number; persistent: boolean }>>([])
    const timers = new Set<number>()
    let nextId = 1

    function removeToast(id: number): void {
      const index = toasts.value.findIndex((toast) => toast.id === id)
      if (index >= 0) toasts.value.splice(index, 1)
    }

    function showToast(options: StubNotificationOptions = {}): number {
      const toast = {
        id: nextId++,
        title: options.title || '通知',
        message: options.message || '',
        duration: options.duration || 3000,
        persistent: options.persistent === true,
      }
      toasts.value.push(toast)
      if (!toast.persistent) {
        let timerId = 0
        timerId = window.setTimeout(() => {
          timers.delete(timerId)
          removeToast(toast.id)
        }, toast.duration)
        timers.add(timerId)
      }
      return toast.id
    }

    function showByType(title: string, message: string, options: StubNotificationOptions = {}): number {
      return showToast({ ...options, title, message })
    }

    onBeforeUnmount(() => {
      for (const timerId of timers) window.clearTimeout(timerId)
      timers.clear()
    })

    return {
      toasts,
      showToast,
      removeToast,
      success: showByType,
      error: showByType,
      warning: showByType,
      info: showByType,
    }
  },
})

async function mountRealApp(): Promise<IntegrationContext> {
  const host = document.createElement('div')
  host.className = 'app-navigation-integration-fixture'
  host.dataset.fixtureOwner = 'app-navigation-integration'
  document.body.appendChild(host)

  const electronApi = {
    tabActivate: vi.fn().mockResolvedValue({ success: true }),
    tabCreate: vi.fn().mockResolvedValue({ success: true }),
    tabClose: vi.fn().mockResolvedValue({ success: true }),
    onAppZoomChanged: vi.fn().mockReturnValue(() => undefined),
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => undefined),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
  }
  let restoreElectronApi: () => void
  try {
    restoreElectronApi = installOwnedElectronApi(electronApi)
  } catch (error) {
    host.remove()
    throw error
  }

  let wrapper: VueWrapper | null = null
  let notificationService: { init: (target: HTMLElement | null) => void } | null = null
  let resetCoordinatorForTest: (() => void) | null = null
  let resetAppearanceForTest: (() => void) | null = null
  const dispose = registerOwnedCleanup(() => runCleanupSteps([
    () => wrapper?.unmount(),
    () => notificationService?.init(null),
    () => resetCoordinatorForTest?.(),
    () => resetAppearanceForTest?.(),
    () => host.remove(),
    restoreElectronApi,
  ]))

  try {
    vi.resetModules()
    const notificationServiceModule = await import('../../utils/NotificationService')
    notificationService = notificationServiceModule.default
    const notificationInitSpy = vi.spyOn(notificationService, 'init')
    const { default: App } = await import('../../App.vue')
    const i18n = (await import('../../locales')).default
    const { setLanguage } = await import('../../locales')
    const saveManager = (await import('../../utils/SaveManager')).default
    const appearanceManager = (await import('../../composables/useAppearance')).default
    resetAppearanceForTest = () => appearanceManager.__resetForTest()
    const coordinatorModule = await import('../../composables/useBatchImportCoordinator')
    resetCoordinatorForTest = () => coordinatorModule.__resetCoordinatorForTest()
    resetCoordinatorForTest()
    setLanguage('zh-CN')
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home' })
    vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
    vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
    vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
    vi.spyOn(appearanceManager, 'init').mockResolvedValue({
      appearance: { themeId: 'auto' },
      settings: {},
      loaded: true,
      changed: false,
    })
    appearanceManager.__resetForTest()

    const routes = [
      { path: '/', name: 'home', component: { template: '<div class="integration-home" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="integration-search" />' } },
      { path: '/games', name: 'games', component: { template: '<div class="integration-games" />' } },
    ]
    routes.push(
      { path: '/category-center', name: 'category-center', component: { template: '<div class="integration-category-center" />' } },
      { path: '/dossiers', name: 'dossiers', component: { template: '<div class="integration-dossiers" />' } },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: { template: '<div class="integration-dossier" />' } },
    )
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push({ name: 'home' })
    await router.isReady()

    const mountedWrapper = mount(App, {
      global: {
        plugins: [createPinia(), router, i18n],
        stubs: {
          GlobalAudioPlayer: { template: '<div class="stub-audio" />' },
          FunLoading: { template: '<div class="stub-loading" />' },
          InsertDriveDialog: { template: '<div class="stub-insert" />' },
          'fun-notification': NotificationStub,
          'fun-alert': { template: '<div class="stub-alert" />' },
          'fun-confirm-dialog': { template: '<div class="stub-confirm" />' },
          FunModal: { template: '<div class="stub-modal"><slot /><slot name="footer" /></div>' },
          ChangelogEntryCard: { template: '<div class="stub-changelog" />' },
          BatchImportDialog: { template: '<div class="stub-batch-dialog" />' },
        },
      },
      attachTo: host,
    })
    wrapper = mountedWrapper
    const vm = mountedWrapper.vm as AppIntegrationVm
    await vi.waitFor(() => expect(vm.isLoading).toBe(false), { timeout: 5000, interval: 20 })
    vm.pages = [testPage]
    await nextTick()
    return { wrapper: mountedWrapper, host, vm, router, notificationInitCount: () => notificationInitSpy.mock.calls.length, dispose, electronApi }
  } catch (error) {
    try {
      dispose()
    } catch {
      // Preserve the mount failure; the owned cleanup still attempts every release step.
    }
    throw error
  }
}

async function withRealApp<T>(exercise: (context: IntegrationContext) => Promise<T>): Promise<T> {
  const context = await mountRealApp()
  try {
    return await exercise(context)
  } finally {
    context.dispose()
  }
}

describe('DesktopFrame 真实 App 导航集成', () => {
  afterEach(() => {
    try {
      runCleanupSteps(Array.from(ownedFixtureCleanups).reverse())
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('真实 App 将通知实例接线到独立轨道，并在 App 卸载时一并移除', async () => {
    let unmountedHost: HTMLElement | undefined
    await withRealApp(async ({ wrapper, vm, host, notificationInitCount }) => {
      unmountedHost = host
      const target = wrapper.find('.grm-desktop-frame__notification-target')
      expect(target.exists()).toBe(true)
      expect(vm.notificationTarget).toBe(target.element)

      const notification = host.querySelector('.stub-notification') as HTMLElement | null
      expect(notification).not.toBeNull()
      expect(notification?.closest('.grm-desktop-frame__notification-target')).toBe(target.element)
      expect(wrapper.find('.grm-desktop-frame__overlays .stub-notification').exists()).toBe(false)
      expect(notificationInitCount()).toBe(1)
    })
    expect(unmountedHost).toBeDefined()
    expect(unmountedHost?.querySelector('.stub-notification')).toBeNull()
  })

  it('真实插件事件只挂载当前插件视图，并隔离回调失败与卸载竞态', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await withRealApp(async ({ wrapper, vm, dispose }) => {
      const navigation = (await import('../../utils/PluginNavigationManager')).default
      const navItem = {
        id: 'plugin-view-owner-nav',
        name: '稳定插件入口',
        icon: 'home',
        pluginId: 'plugin-view-owner-test',
        onClick: vi.fn(),
      }
      navigation.register(navItem)
      await nextTick()
      expect(vm.pluginNavigationItems.find((item) => item.id === navItem.id)).toMatchObject({
        id: navItem.id,
        name: navItem.name,
        icon: navItem.icon,
        pluginId: navItem.pluginId,
      })

      const closeSidebar = vi.spyOn(vm as any, 'closeSidebarAfterNavigation').mockImplementation(() => {})
      expect(() => (vm as any).handlePluginNavigation({
        id: 'sync-failure',
        onClick() { throw new Error('sync navigation failure') },
      })).not.toThrow()
      ;(vm as any).handlePluginNavigation({
        id: 'async-failure',
        onClick: async () => { throw new Error('async navigation failure') },
      })
      await flushPromises()
      expect(closeSidebar).toHaveBeenCalledTimes(2)

      const mountA = vi.fn()
      const mountB = vi.fn(async (_container: HTMLElement) => {
        throw new Error('async view mount failure')
      })
      window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
        detail: { title: 'A', content: '<span>A</span>', onMount: mountA },
      }))
      window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
        detail: { title: 'B', content: '<span>B</span>', onMount: mountB },
      }))
      await nextTick()
      await flushPromises()

      expect(wrapper.find('.plugin-view-header h3').text()).toBe('B')
      const body = wrapper.find('.plugin-view-body')
      expect(body.element.innerHTML).toBe('<span>B</span>')
      expect(mountA).not.toHaveBeenCalled()
      expect(mountB).toHaveBeenCalledTimes(1)
      expect(mountB).toHaveBeenCalledWith(body.element)
      expect(consoleError).toHaveBeenCalledWith('执行插件视图 onMount 回调失败:', expect.any(Error))

      const closedMount = vi.fn()
      window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
        detail: { title: 'closed', content: '<span>closed</span>', onMount: closedMount },
      }))
      ;(vm as any).closePluginView()
      await nextTick()
      expect(closedMount).not.toHaveBeenCalled()
      expect(wrapper.find('.plugin-view-container').exists()).toBe(false)

      navigation.unregister(navItem.id, navItem.pluginId)
      const unmountedMount = vi.fn()
      window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
        detail: { title: 'unmounted', content: '<span>unmounted</span>', onMount: unmountedMount },
      }))
      dispose()
      window.dispatchEvent(new CustomEvent('plugin-show-custom-view', {
        detail: { title: 'after-unmount', content: '<span>after</span>', onMount: vi.fn() },
      }))
      expect((vm as any).pluginView.visible).toBe(false)
      await nextTick()
      await flushPromises()
      expect(unmountedMount).not.toHaveBeenCalled()
    })
  })

  it('独立根挂载真实 GlobalDialogHost 时保留通知实例的 target 生命周期与 persistent 状态', async () => {
    vi.resetModules()
    const notificationService = (await import('../../utils/NotificationService')).default
    const notificationInitSpy = vi.spyOn(notificationService, 'init')
    const { default: GlobalDialogHost } = await import('../../components/app-shell/GlobalDialogHost.vue')
    const i18n = (await import('../../locales')).default
    const host = document.createElement('div')
    host.className = 'global-dialog-host-fixture'
    const target = document.createElement('div')
    target.className = 'standalone-notification-target'
    const replacement = document.createElement('div')
    replacement.className = 'replacement-notification-target'
    host.append(target, replacement)
    document.body.append(host)
    let hostWrapper: VueWrapper | null = null
    const dispose = registerOwnedCleanup(() => runCleanupSteps([
      () => hostWrapper?.unmount(),
      () => notificationService.init(null),
      () => host.remove(),
    ]))
    try {
      hostWrapper = mount(GlobalDialogHost, {
        props: {
          notificationTarget: null,
          showVersionModal: false,
          isFolderWindow: true,
        },
        global: {
          plugins: [i18n],
          stubs: {
            InsertDriveDialog: { template: '<div class="stub-insert" />' },
            FunModal: { template: '<div class="stub-modal"><slot /><slot name="footer" /></div>' },
            ChangelogEntryCard: { template: '<div class="stub-changelog" />' },
            'fun-notification': NotificationStub,
            'fun-alert': { template: '<div class="stub-alert" />' },
            'fun-confirm-dialog': { template: '<div class="stub-confirm" />' },
          },
        },
        attachTo: host,
      })

      expect(notificationInitSpy).toHaveBeenCalledTimes(1)
      const notification = host.querySelector('.stub-notification') as HTMLElement | null
      expect(notification).not.toBeNull()
      expect(notification?.closest('.standalone-notification-target')).toBeNull()

      const persistentId = notificationService.show('info', '持久通知', '应在 target 变更后保留', {
        duration: 1,
        persistent: true,
        silent: true,
      })
      expect(persistentId).not.toBeNull()
      await nextTick()
      const persistentToast = host.querySelector(`[data-notification-id="${persistentId}"]`) as HTMLElement | null
      expect(persistentToast).not.toBeNull()

      await hostWrapper.setProps({ notificationTarget: target })
      await nextTick()
      expect(host.querySelector('.stub-notification')).toBe(notification)
      expect(notification?.closest('.standalone-notification-target')).toBe(target)
      expect(host.querySelector(`[data-notification-id="${persistentId}"]`)).toBe(persistentToast)

      await hostWrapper.setProps({ notificationTarget: null })
      await nextTick()
      expect(host.querySelector('.stub-notification')).toBe(notification)
      expect(notification?.closest('.standalone-notification-target')).toBeNull()
      expect(host.querySelector(`[data-notification-id="${persistentId}"]`)).toBe(persistentToast)

      await hostWrapper.setProps({ notificationTarget: replacement })
      await nextTick()
      expect(host.querySelector('.stub-notification')).toBe(notification)
      expect(notification?.parentElement).toBe(replacement)
      expect(host.querySelector(`[data-notification-id="${persistentId}"]`)).toBe(persistentToast)
      expect(notificationInitSpy).toHaveBeenCalledTimes(1)
    } finally {
      dispose()
    }
    expect(host.querySelector('.stub-notification')).toBeNull()
  })

  it('实际挂载 Frame 后保留一级导航、子分类、插件、品牌和 Tab 事件链', async () => {
    await withRealApp(async ({ wrapper, vm, router, electronApi }) => {
      const nav = wrapper.find('nav.grm-desktop-navigation')
      expect(wrapper.find('.grm-desktop-frame').exists()).toBe(true)
      expect(wrapper.find('.grm-desktop-tabs').exists()).toBe(true)
      expect(nav.exists()).toBe(true)

      const informationCenter = nav.find('button[data-view-id="messages"]')
      expect(informationCenter.exists()).toBe(true)
      expect(informationCenter.attributes('aria-label')).toBe('信息中心')
      // Help is an active system route; changelog is still outside the rail.
      expect(nav.find('button[data-view-id="help"]').exists()).toBe(true)
      expect(nav.find('button[data-view-id="changelog"]').exists()).toBe(false)

      const search = nav.find('button[data-view-id="search"]')
      expect(search.exists()).toBe(true)
      await search.trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('search'))

      await router.push({ name: 'home' })
      vm.activeTabIsHome = true
      await nextTick()
      const child = nav.find('#app-resource-category-panel > ul[aria-label="资源分类"] button[data-view-id="games"]')
      expect(child.exists()).toBe(true)
      expect(child.classes()).toContain('grm-desktop-navigation__category-item')
      await child.trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('games'))

      await router.push({ name: 'home' })
      vm.pluginNavigationItems = [{ id: 'plugin-test', name: '插件入口', icon: 'plugin', onClick: vi.fn() }]
      await nextTick()
      const plugin = nav.find('button[data-plugin-id="plugin-test"]')
      expect(plugin.exists()).toBe(true)
      expect(plugin.attributes('aria-label')).toBe('插件入口')
      await plugin.trigger('click')
      expect(vm.pluginNavigationItems[0]?.onClick).toHaveBeenCalledTimes(1)

      const interfaceCues = await import('../../utils/interfaceCues')
      const playInterfaceCue = vi.spyOn(interfaceCues, 'playInterfaceCue').mockImplementation(() => {})
      const achievementUtils = await import('../../utils/achievementUtils')
      const unlockAchievement = vi.spyOn(achievementUtils, 'unlockAchievement').mockResolvedValue({ success: true })
      const brand = nav.find('button.grm-desktop-brand__mark-button')
      const mark = brand.find('.grm-desktop-brand__logo')
      expect(brand.exists()).toBe(true)
      expect(mark.exists()).toBe(true)
      const markBeforeClick = mark.element.outerHTML
      playInterfaceCue.mockClear()
      unlockAchievement.mockClear()
      await brand.trigger('click')
      await flushPromises()
      expect(brand.find('.grm-desktop-brand__logo').element.outerHTML).toBe(markBeforeClick)
      expect(playInterfaceCue).toHaveBeenCalledTimes(1)
      expect(playInterfaceCue).toHaveBeenCalledWith('unlock')
      expect(unlockAchievement).toHaveBeenCalledTimes(1)
      expect(unlockAchievement).toHaveBeenCalledWith('serect_click')

      vm.tabProjection = {
        revision: 1,
        opId: 1,
        activeTabId: 'home-tab',
        activeSurfaceStatus: 'confirmed',
        tabs: [
          { id: 'home-tab', title: '主页', isHome: true, kind: 'home' },
          { id: 'browser-tab', title: '浏览器', isHome: false, kind: 'browser' },
        ],
      }
      await nextTick()
      const browserTab = wrapper.findAll('.grm-desktop-tabs__tab')[1]
      await browserTab.trigger('click')
      expect(electronApi.tabActivate).toHaveBeenCalledWith('browser-tab')

      const tabs = wrapper.findAll('.grm-desktop-tabs__tab')
      await tabs[0].trigger('keydown', { key: 'ArrowRight' })
      expect(document.activeElement).toBe(tabs[1].element)

      const close = tabs[1].find('.grm-desktop-tabs__close')
      await close.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(electronApi.tabClose).not.toHaveBeenCalled()
      await close.trigger('click')
      await flushPromises()
      expect(electronApi.tabClose).toHaveBeenCalledTimes(1)
    })
  })

  it('opens the dossier center from management navigation and keeps it active on detail', async () => {
    await withRealApp(async ({ wrapper, router, vm }) => {
      vm.isHomeMenuExpanded = false
      await nextTick()
      const management = wrapper.get('[data-nav-group="management"]')
      const dossier = () => management.get('[data-view-id="dossiers"]')
      expect(dossier().element.parentElement?.previousElementSibling?.querySelector('[data-view-id]')?.getAttribute('data-view-id')).toBe('category-center')
      await dossier().trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dossiers'))
      expect(dossier().attributes('aria-current')).toBe('page')
      await router.push('/dossiers/example')
      await nextTick()
      expect(dossier().attributes('aria-current')).toBe('page')
      await router.push({ name: 'category-center' })
      await nextTick()
      expect(dossier().attributes('aria-current')).toBeUndefined()
    })
  })

  it('实际挂载后批量导入仍由唯一宿主打开，模态 ESC 不会误关导航', async () => {
    await withRealApp(async ({ wrapper, vm }) => {
      vm.shell.state.isCompact = true
      vm.shell.state.sidebarVisible = true
      await nextTick()
      expect(wrapper.find('.grm-desktop-frame__navigation[data-display-mode="overlay"]').exists()).toBe(true)

      const nav = wrapper.find('nav.grm-desktop-navigation')
      const importButtons = nav.findAll('button[data-nav-action="batch-import"]')
      expect(importButtons).toHaveLength(1)
      expect(importButtons[0]?.attributes('aria-label')).toBeTruthy()
      expect(importButtons[0]?.attributes('data-view-id')).toBeUndefined()
      await importButtons[0]!.trigger('click')
      await vi.waitFor(() => expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target'))
      expect(wrapper.findAll('.batch-import-overlay')).toHaveLength(1)
      expect(vm.shell.state.sidebarVisible).toBe(true)

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(wrapper.find('.batch-import-overlay').exists()).toBe(false)
      expect(vm.shell.state.sidebarVisible).toBe(true)
    })
  })

  it('窄屏 overlay 关闭后焦点返回开关，背景遮罩只在导航打开时存在', async () => {
    await withRealApp(async ({ wrapper, vm }) => {
      vm.shell.state.isCompact = true
      vm.shell.state.sidebarVisible = true
      await nextTick()
      // DesktopFrame 的导航模式由 useAppShell 派生，显式窄屏状态下应变为 overlay。
      expect(wrapper.find('.grm-desktop-frame__navigation[data-display-mode="overlay"]').exists()).toBe(true)
      vm.shell.state.sidebarVisible = false
      await nextTick()
      const toggle = wrapper.find('.grm-desktop-navigation-toggle')
      await toggle.trigger('click')
      await nextTick()
      expect(wrapper.find('.grm-desktop-frame__backdrop').exists()).toBe(true)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await nextTick()
      expect(vm.shell.state.sidebarVisible).toBe(false)
      expect(document.activeElement).toBe(toggle.element)
      expect(wrapper.find('.grm-desktop-frame__backdrop').exists()).toBe(false)
    })
  })

  it('窄屏导航打开时焦点进入导航并循环，页面/标题栏被键盘隔离，关闭后恢复', async () => {
    await withRealApp(async ({ wrapper, vm }) => {
      vm.shell.state.isCompact = true
      vm.shell.state.sidebarVisible = false
      await nextTick()
      const toggle = wrapper.find('.grm-desktop-navigation-toggle')
      await toggle.trigger('click')
      await nextTick()

      const nav = wrapper.find('nav.grm-desktop-navigation')
      const navButtons = nav.findAll('button')
      const navigationPanel = wrapper.find('.grm-desktop-frame__navigation')
      expect(navigationPanel.exists()).toBe(true)
      const navElement = nav.element
      const navigationPanelElement = navigationPanel.element
      const titlebar = wrapper.find('.grm-desktop-frame__titlebar')
      const mainSurface = wrapper.find('.grm-desktop-frame__main-surface')
      expect(navButtons.length).toBeGreaterThan(1)
      expect(document.activeElement).toBe(navButtons[0].element)
      expect(titlebar.exists()).toBe(true)
      expect(mainSurface.exists()).toBe(true)
      expect(isBackgroundIsolated(titlebar.element)).toBe(true)
      expect(isBackgroundIsolated(mainSurface.element)).toBe(true)

      navButtons[navButtons.length - 1]!.element.focus()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(navButtons[0].element)

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await nextTick()
      expect(wrapper.find('nav.grm-desktop-navigation').exists()).toBe(false)
      expect(wrapper.find('.grm-desktop-frame__navigation').exists()).toBe(false)
      expect(navElement.isConnected).toBe(false)
      expect(navigationPanelElement.isConnected).toBe(false)
      expect(vm.shell.state.sidebarVisible).toBe(false)
      expect(titlebar.element.hasAttribute('inert')).toBe(false)
      expect(titlebar.element.getAttribute('aria-hidden')).toBeNull()
      expect(mainSurface.element.hasAttribute('inert')).toBe(false)
      expect(mainSurface.element.getAttribute('aria-hidden')).toBeNull()
      expect(document.activeElement).toBe(toggle.element)
    })
  })

  it('更高层批量导入模态接管窄屏焦点，关闭后回到原导航入口', async () => {
    await withRealApp(async ({ wrapper, vm }) => {
      vm.shell.state.isCompact = true
      vm.shell.state.sidebarVisible = false
      await nextTick()

      const toggle = wrapper.find('.grm-desktop-navigation-toggle')
      await toggle.trigger('click')
      await nextTick()
      const nav = wrapper.find('nav.grm-desktop-navigation')
      const importButtons = nav.findAll('button[data-nav-action="batch-import"]')
      expect(importButtons).toHaveLength(1)
      const batch = importButtons[0]!
      const batchElement = batch.element as HTMLElement
      batchElement.focus()
      await batch.trigger('click')
      await vi.waitFor(() => expect(wrapper.find('.batch-import-overlay').exists()).toBe(true))
      await nextTick()

      const dialog = wrapper.find('.batch-import-content')
      expect(dialog.exists()).toBe(true)
      expect(dialog.element.contains(document.activeElement)).toBe(true)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      expect(dialog.element.contains(document.activeElement)).toBe(true)

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(wrapper.find('.batch-import-overlay').exists()).toBe(false))
      expect(vm.shell.state.sidebarVisible).toBe(true)
      expect(document.activeElement).toBe(batchElement)
    })
  })

  it('导航折叠不会留下可聚焦子项，且真实 App 主区脱离旧壳层类并建立高度链', async () => {
    await withRealApp(async ({ wrapper, vm }) => {
      vm.isLoading = false
      vm.pages = Array.from({ length: 1105 }, (_, index) => ({
        ...testPage,
        id: `game-${index}`,
        name: `游戏 ${index}`,
        order: index + 1,
      }))
      await nextTick()
      const nav = wrapper.find('nav.grm-desktop-navigation')
      vm.isHomeMenuExpanded = false
      await nextTick()
      expect(nav.find('#app-resource-category-panel').exists()).toBe(false)

      vm.isHomeMenuExpanded = true
      await nextTick()
      const resourceCategoryButtons = nav.findAll(
        '#app-resource-category-panel > ul[aria-label="资源分类"] > li > button.grm-desktop-navigation__category-item[data-view-id]',
      )
      expect(resourceCategoryButtons).toHaveLength(1105)
      expect(resourceCategoryButtons[0]?.attributes('data-view-id')).toBe('game-0')
      for (const button of nav.findAll('button[data-view-id]')) {
        expect(button.attributes('aria-label')).toBeTruthy()
        expect(button.attributes('title')).toBeTruthy()
      }

      const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
      const navSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppNavMenu.vue'), 'utf8')
      expect(appSource).not.toContain('class="content-header"')
      expect(appSource).not.toContain('class="content-body"')
      expect(appSource).not.toContain('class="page-content"')
      expect(appSource).toContain('.grm-desktop-frame-host :deep(.grm-desktop-frame__main)')
      expect(navSource).not.toContain('max-height: 1000px')
    })
  })
})
