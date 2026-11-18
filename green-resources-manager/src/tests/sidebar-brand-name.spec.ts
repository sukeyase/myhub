/**
 * 侧栏品牌名称窄批行为测试。
 *
 * 走真实 App.vue → AppSidebar → AppBrandMark 展示链，以及真实
 * SettingsView → PersonalizationSettings → SaveManager 保存边界；只在
 * window.electronAPI / SaveManager 边界使用隔离 mock，不访问真实 SaveData。
 *
 * 覆盖：
 * 1. 简体中文默认品牌为“myhub（我的仓库）”；已有 customAppTitle 优先；
 * 2. 公开的个性化分类与输入 blur 驱动侧栏更新，并经内存保存后由新 App 实例读取；
 * 3. 清空名称保存并重新加载后回到默认品牌；恶意 HTML 字符串保留为属性值且不创建节点。
 *
 * 本批只针对 zh-CN；顶端主页标签和项目/package 标识不在测试范围内。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager.ts'
import appearanceManager from '../composables/useAppearance.ts'
import notify from '../utils/NotificationService.ts'
import App from '../App.vue'
import SettingsView from '../pages/SettingsView.vue'

const originalLanguage = getCurrentLanguage()

class MemorySettingsStore {
  data: Record<string, any> = {}

  load(): Record<string, any> {
    return JSON.parse(JSON.stringify(this.data))
  }

  save(settings: Record<string, any>): boolean {
    this.data = JSON.parse(JSON.stringify(settings))
    return true
  }
}

let store: MemorySettingsStore
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalNotificationState: { toastComponent: any; isInitialized: boolean } | undefined
const mountedWrappers: Array<{ wrapper: { unmount: () => void }; host: HTMLElement }> = []
const ownedMountHosts: HTMLElement[] = []
const ownedWindowListeners: Array<{ type: string; listener: EventListener }> = []

function installElectronApiMocks() {
  const unsubscribe = vi.fn()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
      sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
      sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
      getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
      ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
      readJsonFile: vi.fn().mockResolvedValue({ success: false }),
      writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
      listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
      deleteFile: vi.fn().mockResolvedValue({ success: true }),
      deleteDirectory: vi.fn().mockResolvedValue({ success: true }),
      getFileUrl: vi.fn().mockResolvedValue({ success: true, url: 'file:///mocked' }),
      readFileAsDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
      checkFileExists: vi.fn().mockResolvedValue({ success: true, exists: true }),
      getFileStats: vi.fn().mockResolvedValue({ success: true, isFile: true, size: 1 }),
      tabGetAll: vi.fn().mockResolvedValue({
        success: true,
        tabs: [{ id: 'home-tab', title: '主页', isHome: true }],
        activeTabId: 'home-tab',
      }),
      onTabStateChanged: vi.fn().mockReturnValue(unsubscribe),
      onAppZoomChanged: vi.fn().mockReturnValue(unsubscribe),
      setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
      getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
      getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
      setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
      setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
      getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
      setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
      getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
      setScreenshotKey: vi.fn().mockResolvedValue({ success: true }),
      getScreenshotKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
      getScreenshotSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
      setScreenshotSettings: vi.fn().mockResolvedValue({ success: true }),
      setShowWindowShortcut: vi.fn().mockResolvedValue({ success: true }),
      getShowWindowShortcutStatus: vi.fn().mockResolvedValue({ enabled: false }),
      selectDirectory: vi.fn().mockResolvedValue({ success: false }),
      selectFile: vi.fn().mockResolvedValue({ success: false }),
      openFolder: vi.fn().mockResolvedValue({ success: false }),
      openExternal: vi.fn().mockResolvedValue({}),
      copyDirectory: vi.fn().mockResolvedValue({ success: false }),
      getDisplays: vi.fn().mockResolvedValue([]),
      getLogicalDrives: vi.fn().mockResolvedValue([]),
      getDiskInfo: vi.fn().mockResolvedValue({ success: true, disks: [] }),
      themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
      themePackagesGet: vi.fn().mockResolvedValue({ ok: false, error: 'theme.missing' }),
      setLanguage: vi.fn(),
      getLanguage: vi.fn().mockReturnValue('zh-CN'),
      isMaximized: vi.fn().mockResolvedValue(false),
      onDisplayChange: vi.fn().mockReturnValue(unsubscribe),
      removeDisplayChangeListener: vi.fn(),
      platform: 'win32',
    },
  })
}

const APP_STUBS = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  GlobalDialogHost: { template: '<div class="stub" />' },
  GlobalBatchImportHost: { template: '<div class="stub" />' },
  AppBootOverlay: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FilterSidebar: { template: '<div class="stub" />' },
  TabBar: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub" />' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
}

const SETTINGS_STUBS = {
  GeneralSettings: { template: '<div class="stub" />' },
  GameSettings: { template: '<div class="stub" />' },
  ImageSettings: { template: '<div class="stub" />' },
  VideoSettings: { template: '<div class="stub" />' },
  AudioSettings: { template: '<div class="stub" />' },
  NovelSettings: { template: '<div class="stub" />' },
  WebsiteSettings: { template: '<div class="stub" />' },
  UpdateSettings: { template: '<div class="stub" />' },
  ArchiveSettings: { template: '<div class="stub" />' },
  PetSettings: { template: '<div class="stub" />' },
  PageManagementSettings: { template: '<div class="stub" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  AppPageHeader: { template: '<header><slot /></header>' },
  AdaptiveWorkspaceShell: {
    template: '<div><slot name="left" /><slot name="main" /></div>',
  },
  SettingFilePicker: { template: '<div class="stub" />' },
}

async function makeRouter(): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  await router.isReady()
  return router
}

function mountOwned(component: any, options: Record<string, any>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  ownedMountHosts.push(host)
  const wrapper = mount(component, { ...options, attachTo: host })
  mountedWrappers.push({ wrapper, host })
  return wrapper
}

function unmountOwned(wrapper: { unmount: () => void }) {
  const index = mountedWrappers.findIndex((mounted) => mounted.wrapper === wrapper)
  if (index < 0) return
  const [mounted] = mountedWrappers.splice(index, 1)
  try {
    mounted.wrapper.unmount()
  } finally {
    mounted.host.remove()
    const hostIndex = ownedMountHosts.indexOf(mounted.host)
    if (hostIndex >= 0) ownedMountHosts.splice(hostIndex, 1)
  }
}

function addOwnedWindowListener(type: string, listener: EventListener) {
  window.addEventListener(type, listener)
  ownedWindowListeners.push({ type, listener })
}

async function mountAppFromStoredSettings() {
  appearanceManager.__resetForTest()
  const router = await makeRouter()
  const wrapper = mountOwned(App, {
    global: { plugins: [router, i18n as any], stubs: APP_STUBS },
  })
  await vi.waitFor(() => {
    expect((wrapper.vm as any).isLoading).toBe(false)
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  return wrapper
}

async function mountSettingsViewFromStoredSettings() {
  const router = await makeRouter()
  const wrapper = mountOwned(SettingsView, {
    global: {
      plugins: [router, i18n as any],
      stubs: SETTINGS_STUBS,
    },
  })
  await vi.waitFor(() => {
    expect((wrapper.vm as any).isInitializing).toBe(false)
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await wrapper.get('button.settings-category[data-category="personalization"]').trigger('click')
  await wrapper.vm.$nextTick()
  return wrapper
}

async function updateTitle(wrapper: any, title: string) {
  const input = wrapper.get('input.setting-input')
  await input.setValue(title)
  await input.trigger('blur')
  await wrapper.vm.$nextTick()
  expect((input.element as HTMLInputElement).value).toBe(title)
}

const settingsFixture = (customAppTitle = '') => ({
  theme: 'auto',
  backgroundImagePath: '',
  customAppTitle,
  customAppSubtitle: '',
  minimizeToTray: true,
  autoStart: false,
  appearance: {
    themeId: 'auto',
    accent: '',
    density: 'comfortable',
    fontScale: 1,
    radius: 'medium',
    shadow: 'normal',
    background: {
      source: 'none',
      path: '',
      enabled: true,
      fit: 'cover',
      fixed: true,
      blur: 0,
      overlayOpacity: 0.45,
    },
  },
})

function expectBrandAccessibleName(app: any, expected: string) {
  const markButton = app.get('button.grm-desktop-brand__mark-button')
  expect(markButton.attributes('aria-label')).toBe(expected)
  expect(markButton.attributes('title')).toBe(expected)
}

beforeEach(() => {
  setLanguage('zh-CN')
  store = new MemorySettingsStore()
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalNotificationState = {
    toastComponent: notify.toastComponent,
    isInitialized: notify.isInitialized,
  }
  installElectronApiMocks()
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (settings: any) => store.save(settings))
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
    name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
  } as any)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  vi.spyOn(notify, 'success').mockReturnValue(null)
  vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)
  saveManager.__resetSettingsSaveStateForTest()
})

afterEach(() => {
  const mounts = mountedWrappers.splice(0).reverse()
  let unmountError: unknown
  try {
    for (const { wrapper } of mounts) {
      try {
        wrapper.unmount()
      } catch (error) {
        unmountError ??= error
      }
    }
  } finally {
    for (const host of ownedMountHosts.splice(0).reverse()) host.remove()
    for (const { type, listener } of ownedWindowListeners.splice(0)) {
      window.removeEventListener(type, listener)
    }
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    originalElectronApiDescriptor = undefined
    vi.restoreAllMocks()
    if (originalNotificationState) {
      notify.toastComponent = originalNotificationState.toastComponent
      notify.isInitialized = originalNotificationState.isInitialized
    }
    originalNotificationState = undefined
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()
    setLanguage(originalLanguage)
  }
  if (unmountError) throw unmountError
})

describe('侧栏默认品牌与既有自定义优先级', () => {
  it('简体中文默认显示“myhub（我的仓库）”，既有自定义名称优先保留', async () => {
    store.save(settingsFixture())
    const defaultApp = await mountAppFromStoredSettings()
    expectBrandAccessibleName(defaultApp, 'myhub（我的仓库）')
    unmountOwned(defaultApp)

    store.save(settingsFixture('我的资源书架'))
    const customApp = await mountAppFromStoredSettings()
    expectBrandAccessibleName(customApp, '我的资源书架')
  })
})

describe('个性化名称事件与保存链', () => {
  it('设置 blur 立即更新 App 侧栏，保存后可重新加载，清空恢复默认', async () => {
    store.save(settingsFixture())
    const app = await mountAppFromStoredSettings()
    let settings = await mountSettingsViewFromStoredSettings()

    const titleChanged = vi.fn((_event: Event) => {})
    addOwnedWindowListener('custom-app-title-changed', titleChanged)

    await updateTitle(settings, '我的私人书库')
    await app.vm.$nextTick()
    expect(titleChanged).toHaveBeenLastCalledWith(expect.objectContaining({
      detail: { title: '我的私人书库' },
    }))
    expectBrandAccessibleName(app, '我的私人书库')

    const showToast = vi.fn().mockReturnValue({ id: 'owned-auto-save-toast' })
    const useControlledNotificationUi = () => notify.init({ showToast })
    const autoSaveSettings = vi.spyOn(notify, 'autoSaveSettings')
    useControlledNotificationUi()
    await (settings.vm as any).autoSave()
    expect(store.data.customAppTitle).toBe('我的私人书库')

    unmountOwned(app)
    unmountOwned(settings)
    const reloadedApp = await mountAppFromStoredSettings()
    expectBrandAccessibleName(reloadedApp, '我的私人书库')

    settings = await mountSettingsViewFromStoredSettings()
    expect((settings.get('input.setting-input').element as HTMLInputElement).value).toBe('我的私人书库')
    await updateTitle(settings, '')
    await reloadedApp.vm.$nextTick()
    expectBrandAccessibleName(reloadedApp, 'myhub（我的仓库）')

    useControlledNotificationUi()
    await (settings.vm as any).autoSave()
    expect(store.data.customAppTitle).toBe('')
    expect(autoSaveSettings).toHaveBeenCalledTimes(2)
    expect(autoSaveSettings).toHaveBeenNthCalledWith(1, true)
    expect(autoSaveSettings).toHaveBeenNthCalledWith(2, true)
    expect(showToast).toHaveBeenCalledTimes(2)
    const successAutoSaveToast = expect.objectContaining({
      type: 'success',
      title: '设置已自动保存',
      message: '配置已成功更新',
      duration: 2000,
      silent: true,
    })
    expect(showToast).toHaveBeenNthCalledWith(1, successAutoSaveToast)
    expect(showToast).toHaveBeenNthCalledWith(2, successAutoSaveToast)

    unmountOwned(reloadedApp)
    unmountOwned(settings)
    const reloadedDefaultApp = await mountAppFromStoredSettings()
    expectBrandAccessibleName(reloadedDefaultApp, 'myhub（我的仓库）')
  })

  it('品牌名称作为属性字符串保留，输入的 HTML 不会变成节点', async () => {
    store.save(settingsFixture())
    const app = await mountAppFromStoredSettings()
    const unsafeTitle = '<img src=x onerror=alert(1)>'

    window.dispatchEvent(new CustomEvent('custom-app-title-changed', {
      detail: { title: unsafeTitle },
    }))
    await app.vm.$nextTick()

    const markButton = app.get('button.grm-desktop-brand__mark-button')
    expect(markButton.attributes('aria-label')).toBe(unsafeTitle)
    expect(markButton.attributes('title')).toBe(unsafeTitle)
    const logoMarks = markButton.element.querySelectorAll('svg.grm-desktop-brand__logo')
    expect(logoMarks).toHaveLength(1)
    expect(logoMarks[0].getAttribute('aria-hidden')).toBe('true')
    expect(markButton.element.querySelectorAll('img')).toHaveLength(0)
    expect(markButton.element.querySelector('[onerror]')).toBeNull()
  })
})
