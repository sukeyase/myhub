import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'
import { createMemoryHistory, type Router } from 'vue-router'
import AppPageHeader from '../../components/common/AppPageHeader.vue'
import appearanceManager from '../../composables/useAppearance'
import i18n from '../../locales'
import { createAppRouter } from '../../router'
import pageConfigManager from '../../utils/PageConfigManager'
import saveManager from '../../utils/SaveManager'

const messageFixture = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    listeners,
    getMessages: vi.fn(() => []),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    removeMessage: vi.fn(),
    markAsRead: vi.fn(),
    clearAllMessages: vi.fn(),
  }
})

vi.mock('../../fun-ui/feedback/Notification/NotificationStore', () => ({
  default: {
    getMessages: messageFixture.getMessages,
    subscribe: messageFixture.subscribe,
    removeMessage: messageFixture.removeMessage,
    markAsRead: messageFixture.markAsRead,
    clearAllMessages: messageFixture.clearAllMessages,
  },
}))

vi.mock('../../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: {
    ready: vi.fn(async () => undefined),
    getAllPageConfigs: vi.fn(() => []),
    getPageConfig: vi.fn(() => undefined),
    hasPage: vi.fn(() => false),
  },
}))

vi.mock('../../utils/ConfirmService', () => ({ default: { confirm: vi.fn(async () => true) } }))
vi.mock('../../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(),
    toast: vi.fn(),
    native: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    testNotifications: vi.fn(),
  },
}))

vi.mock('../../pages/HomeView.vue', () => ({
  default: { name: 'HeaderOwnershipHomeFixture', template: '<div class="header-home-fixture" />' },
}))
vi.mock('../../pages/SearchView.vue', () => ({
  default: { name: 'HeaderOwnershipSearchFixture', template: '<div class="header-search-fixture" />' },
}))
vi.mock('../../pages/HelpView.vue', () => ({
  default: { name: 'HeaderOwnershipHelpFixture', template: '<div class="header-help-fixture" />' },
}))
vi.mock('../../pages/user/ProfileView.vue', () => ({
  default: { name: 'HeaderOwnershipProfileFixture', template: '<div class="header-profile-fixture" />' },
}))
vi.mock('../../pages/user/AchievementView.vue', () => ({
  default: { name: 'HeaderOwnershipAchievementFixture', template: '<div class="header-achievement-fixture" />' },
}))
vi.mock('../../pages/user/StatisticsView.vue', () => ({
  default: { name: 'HeaderOwnershipStatisticsFixture', template: '<div class="header-statistics-fixture" />' },
}))

interface HeaderAppFixture {
  wrapper: VueWrapper
  router: Router
  dispose(): void
}

interface AppLoadingState {
  isLoading: boolean
}

interface RemoverObservation {
  removed: boolean
}

const APP_STUBS = {
  GlobalAudioPlayer: { template: '<div class="stub-audio" />' },
  FunLoading: { template: '<div class="stub-loading" />' },
  InsertDriveDialog: { template: '<div class="stub-insert" />' },
  GlobalDialogHost: { template: '<div class="stub-global-dialog-host" />' },
  GlobalBatchImportHost: { template: '<div class="stub-global-import-host" />' },
  FilterSidebar: { template: '<div class="stub-filter-sidebar" />' },
  TabBar: { template: '<div class="stub-tab-bar" />' },
  FunModal: { template: '<div class="stub-modal" />' },
  ChangelogEntryCard: { template: '<div class="stub-changelog" />' },
  'fun-notification': { template: '<div class="stub-notification" />' },
  'fun-alert': { template: '<div class="stub-alert" />' },
  'fun-confirm-dialog': { template: '<div class="stub-confirm" />' },
}

let activeDispose: (() => void) | null = null
let previousLocale: typeof i18n.global.locale.value | undefined

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  messageFixture.listeners.clear()
  messageFixture.getMessages.mockClear()
  messageFixture.subscribe.mockClear()
  messageFixture.removeMessage.mockClear()
  messageFixture.markAsRead.mockClear()
  messageFixture.clearAllMessages.mockClear()
})

function installOwnedElectronApi(): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const electronApi = {
    tabGetAll: vi.fn().mockResolvedValue({
      success: true,
      tabs: [{ id: 'home-tab', title: '主页', isHome: true, kind: 'home' }],
      activeTabId: 'home-tab',
    }),
    onTabStateChanged: vi.fn().mockReturnValue(() => undefined),
    onTabAction: vi.fn().mockReturnValue(() => undefined),
    onAppZoomChanged: vi.fn().mockReturnValue(() => undefined),
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => undefined),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: electronApi,
  })
  return () => {
    if (previousDescriptor) Object.defineProperty(window, 'electronAPI', previousDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

async function mountHeaderApp(): Promise<HeaderAppFixture> {
  const host = document.createElement('div')
  host.dataset.fixtureOwner = 'message-user-header-ownership'
  document.body.append(host)

  let restoreElectronApi: (() => void) | null = null
  let wrapper: VueWrapper | null = null
  let router: Router | null = null
  let disposed = false

  const dispose = () => {
    if (disposed) return
    disposed = true
    const cleanupSteps: Array<() => void> = [
      () => wrapper?.unmount(),
      () => router?.clearRoutes(),
      () => host.remove(),
      () => restoreElectronApi?.(),
      () => appearanceManager.__resetForTest(),
    ]
    let cleanupError: unknown
    for (const cleanupStep of cleanupSteps) {
      try {
        cleanupStep()
      } catch (error) {
        cleanupError ??= error
      }
    }
    if (activeDispose === dispose) activeDispose = null
    if (cleanupError !== undefined) throw cleanupError
  }

  try {
    restoreElectronApi = installOwnedElectronApi()
    const intervalHandle = 1 as unknown as ReturnType<typeof window.setInterval>
    vi.spyOn(window, 'setInterval').mockReturnValue(intervalHandle)
    vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([])
    vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      theme: 'auto',
      backgroundImagePath: '',
      lastView: 'home',
    })
    vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
    vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
      name: '',
      joinDate: '',
      loginHistory: [],
      checkInDays: [],
      totalUsageTime: 0,
    })
    vi.spyOn(appearanceManager, 'init').mockResolvedValue({
      appearance: { themeId: 'auto' },
      settings: {},
      loaded: true,
      changed: false,
    })

    router = await createAppRouter(createMemoryHistory())
    await router.push({ name: 'home' })
    await router.isReady()

    const { default: App } = await import('../../App.vue')
    wrapper = mount(App, {
      global: {
        plugins: [createPinia(), router, i18n],
        stubs: APP_STUBS,
      },
      attachTo: host,
    })
    await vi.waitFor(() => {
      expect((wrapper!.vm as unknown as AppLoadingState).isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })

    const fixture: HeaderAppFixture = { wrapper, router, dispose }
    activeDispose = dispose
    return fixture
  } catch (error) {
    try {
      dispose()
    } catch {
      // Preserve the fixture setup failure while still attempting every cleanup step.
    }
    throw error
  }
}

function observeAfterEachRemovers(router: Router): RemoverObservation[] {
  const observations: RemoverObservation[] = []
  const register = router.afterEach.bind(router)
  vi.spyOn(router, 'afterEach').mockImplementation((guard) => {
    const remove = register(guard)
    const observation = { removed: false }
    observations.push(observation)
    return () => {
      observation.removed = true
      remove()
    }
  })
  return observations
}

function expectOnePageHeader(
  wrapper: VueWrapper,
  expected: { title: string; description: string; icon: string },
  moduleSelector: string,
): void {
  expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)
  const headers = wrapper.findAllComponents(AppPageHeader)
  expect(headers).toHaveLength(1)
  const header = headers[0]!
  expect(header.props()).toMatchObject({
    title: expected.title,
    description: expected.description,
    icon: expected.icon,
    sceneReadable: true,
  })
  expect(wrapper.findAll('.app-page-header__title')).toHaveLength(1)
  expect(wrapper.find('.app-page-header__title').element.tagName).toBe('H1')
  const module = wrapper.get(moduleSelector).element
  expect(module.getAttribute('data-reading-surface')).toBe('module')
  expect(module.contains(header.element)).toBe(true)
}

afterEach(async () => {
  try {
    activeDispose?.()
  } finally {
    messageFixture.listeners.clear()
    i18n.global.locale.value = previousLocale ?? 'zh-CN'
    previousLocale = undefined
    vi.restoreAllMocks()
  }
})

describe('消息与资料页头所有权', () => {
  it('renders one translated MessageCenter header inside the message module and exposes the same accessible name', async () => {
    const fixture = await mountHeaderApp()
    await fixture.router.push({ name: 'messages' })
    await flushPromises()

    const { wrapper } = fixture
    expectOnePageHeader(wrapper, {
      title: '信息中心',
      description: '查看系统通知和操作历史',
      icon: 'messages',
    }, '.message-reading-surface')
    const region = wrapper.get('section.message-center-view')
    expect(region.attributes('role')).toBe('region')
    expect(region.attributes('aria-label')).toBe('信息中心')
    expect(region.attributes('aria-labelledby')).toBeUndefined()
    expect(region.findAll('h1')).toHaveLength(1)
    expect(messageFixture.listeners.size).toBe(1)

    const actionGroup = wrapper.get('.grm-desktop-message-toolbar__actions')
    expect(actionGroup.attributes('role')).toBe('group')
    expect(actionGroup.findAll('button').map(button => button.text().trim())).toEqual([
      '测试通知',
      '清空所有',
      '刷新',
    ])
    expect(wrapper.find('.app-page-header__actions .grm-desktop-message-toolbar__actions').exists()).toBe(true)
  })

  it('updates MessageCenter and UserView titles across all four locales while preserving tab scroll and hook cleanup', async () => {
    const fixture = await mountHeaderApp()
    const { wrapper, router } = fixture
    const locales = [
      { locale: 'zh-CN', message: '信息中心', profile: '用户资料' },
      { locale: 'en', message: 'Messages', profile: 'Profile' },
      { locale: 'ja', message: 'メッセージ', profile: 'プロフィール' },
      { locale: 'zh-TW', message: '資訊中心', profile: '用戶資料' },
    ] as const

    await router.push({ name: 'messages' })
    await flushPromises()
    for (const locale of locales) {
      i18n.global.locale.value = locale.locale
      await nextTick()
      expect(wrapper.find('.app-page-header__title-text').text()).toBe(locale.message)
      expect(wrapper.find('.app-page-header__desc-text').text()).toBe(i18n.global.t('views.messages.description'))
    }
    expect(messageFixture.listeners.size).toBe(1)

    const observations = observeAfterEachRemovers(router)
    i18n.global.locale.value = 'zh-CN'
    await router.push({ name: 'users-profile' })
    await flushPromises()
    expect(messageFixture.listeners.size).toBe(0)
    expect(observations).toHaveLength(1)

    const module = wrapper.get('.user-content').element
    const body = wrapper.get('.user-body').element as HTMLElement
    const routeTitles = [
      { name: 'users-profile', href: '/users/profile', icon: 'user', localeKey: 'profile' as const },
      { name: 'users-achievements', href: '/users/achievements', icon: 'trophy', localeKey: 'achievements' as const },
      { name: 'users-statistics', href: '/users/statistics', icon: 'chart', localeKey: 'statistics' as const },
    ]

    for (const locale of locales) {
      i18n.global.locale.value = locale.locale
      await nextTick()
      expectOnePageHeader(wrapper, {
        title: locale.profile,
        description: i18n.global.t('views.users.description'),
        icon: 'user',
      }, '.user-content')
    }

    i18n.global.locale.value = 'zh-CN'
    for (const route of routeTitles.slice(1)) {
      body.scrollTop = 418
      const tabLink = wrapper.get(`.user-nav-item[href="${route.href}"]`)
      expect(tabLink.attributes('href')).toBe(route.href)
      await router.push({ name: route.name })
      await flushPromises()
      expect(router.currentRoute.value.name).toBe(route.name)
      expect(wrapper.get(`.user-nav-item[href="${route.href}"]`).classes()).toContain('active')
      expect(body.scrollTop).toBe(0)
      expect(wrapper.get('.user-content').element).toBe(module)
      expectOnePageHeader(wrapper, {
        title: i18n.global.t(`views.users.${route.localeKey}`),
        description: i18n.global.t('views.users.description'),
        icon: route.icon,
      }, '.user-content')
    }

    await router.push({ name: 'home' })
    await flushPromises()
    expect(observations[0]?.removed).toBe(true)
    expect(wrapper.find('.user-content').exists()).toBe(false)
  })

  it('keeps home/search/help behavior and leaves an unrelated users-prefixed route on the outer header', async () => {
    const fixture = await mountHeaderApp()
    const { wrapper, router } = fixture
    const productionNames = new Set(router.getRoutes().map(route => route.name))
    for (const name of ['messages', 'users-profile', 'users-achievements', 'users-statistics']) {
      expect(productionNames.has(name)).toBe(true)
    }

    for (const name of ['home', 'search']) {
      await router.push({ name })
      await flushPromises()
      expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    }

    await router.push({ name: 'help' })
    await flushPromises()
    expect(wrapper.get('.grm-desktop-frame__page-header').text()).toContain('帮助')
    expect(wrapper.findAll('.app-page-header')).toHaveLength(0)

    await router.push({ name: 'messages' })
    await flushPromises()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(wrapper.findAll('.app-page-header')).toHaveLength(1)

    router.addRoute({
      path: '/users-unrelated',
      name: 'users-unrelated-report',
      meta: { title: '外部用户报告', description: '非本模块的用户路由' },
      component: { template: '<div class="unrelated-users-route" />' },
    })
    await router.push({ name: 'users-unrelated-report' })
    await flushPromises()
    expect(wrapper.get('.grm-desktop-frame__page-header').text()).toContain('外部用户报告')
    expect(wrapper.findAll('.app-page-header')).toHaveLength(0)
  })
})
