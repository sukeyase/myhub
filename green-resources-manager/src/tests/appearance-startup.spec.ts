/**
 * App 真实启动初始化链（第 21 阶段 Round 1 修复版）
 *
 * 挂载真实 App.vue（主窗口模式 + folder window 模式），验证：
 * 1. 主窗口启动在 SaveManager 初始化后调用唯一 appearance 初始化入口；
 * 2. 初始化链完整：loadSettings → migrate → normalize(known) → 投影 → 应用；
 * 3. 仅当迁移实际改变设置时保存一次（复用 SaveManager 队列，不覆盖其他字段）；
 * 4. App 不再独立读取旧 theme/background 绕开 appearance（背景经兼容事件驱动）；
 * 5. beforeUnmount/dispose 正确移除 matchMedia 监听；
 * 6. folder window 也初始化 appearance（每个 renderer 一套监听）。
 *
 * 隔离：mock saveManager + electronAPI；纯内存。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import appearanceManager from '../composables/useAppearance'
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

function installElectronApiMocks(overrides: Record<string, unknown> = {}) {
  ;(window as any).electronAPI = {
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
    tabGetAll: vi.fn().mockResolvedValue({ success: true, tabs: [{ id: 'home-tab', isHome: true }], activeTabId: 'home-tab' }),
    onAppZoomChanged: vi.fn().mockReturnValue(() => {}),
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
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
    ...overrides,
  }
}

const STUBS = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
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

async function makeRouter(initialName = 'home') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/folder-window', name: 'folder-window', component: { template: '<div />' }, meta: { isFolderWindow: true } },
    ],
  })
  await router.push({ name: initialName })
  await router.isReady()
  return router
}

async function mountApp(router: Router) {
  const w = mount(App, {
    global: { plugins: [router, i18n as any], stubs: STUBS },
  })
  await flushPromises()
  return w
}

/** 真实启动链含异步间隙（PageConfigLoader 等），轮询等待 appearance 初始化完成 */
async function waitAppearance(timeout = 5000) {
  await vi.waitFor(() => {
    expect(appearanceManager.getAppearance()).not.toBeNull()
  }, { timeout, interval: 20 })
}

function findThemePicker(wrapper: Awaited<ReturnType<typeof mountApp>>) {
  return wrapper.findAllComponents({ name: 'SettingSelect' }).find(component => {
    const values = (component.props('options') as Array<{ value: unknown }>).map(option => option.value)
    return values.includes('b') && values.includes('d')
  })
}

function expectThemePackIdentity(wrapper: Awaited<ReturnType<typeof mountApp>>, themeId: 'b' | 'd') {
  expect(appearanceManager.getAppearance()?.themeId).toBe(themeId)
  expect(document.documentElement.getAttribute('data-theme')).toBe(themeId)
  expect(document.documentElement.getAttribute('data-color-scheme')).toBe('dark')
  expect(document.documentElement.getAttribute('data-theme-pack')).toBe(themeId)

  const navIcons = wrapper.findAll('#app-primary-navigation svg.sidebar-theme-icon')
  expect(navIcons.length).toBeGreaterThan(0)
  for (const icon of navIcons) {
    expect(icon.attributes('data-theme-pack')).toBe(themeId)
    expect(icon.attributes('data-icon-key')).toBeTruthy()
    expect(icon.attributes('width')).toBe(icon.attributes('data-logical-size'))
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(icon.findAll('path').length).toBeGreaterThan(0)
  }
}

async function verifySettingsThemePackIdentity(themeId: 'b' | 'd') {
  const darkSystemPreference = {
    matches: true,
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    ...darkSystemPreference,
    matches: query === darkSystemPreference.media,
    media: query,
  }) as any)
  store.save({
    theme: 'a',
    backgroundImagePath: '',
    appearance: {
      themeId: 'a',
      accent: '',
      density: 'comfortable',
      fontScale: 1,
      radius: 'medium',
      shadow: 'normal',
      background: { source: 'none', path: '', enabled: true, fit: 'cover', fixed: true, blur: 0, overlayOpacity: 0.45 },
    },
    customAppTitle: '主题包身份测试',
  })

  let router: Router | undefined
  let wrapper: Awaited<ReturnType<typeof mountApp>> | undefined
  try {
    router = await makeRouter('home')
    router.addRoute({ path: '/settings', name: 'settings', component: SettingsView })
    wrapper = await mountApp(router)
    await waitAppearance()
    await vi.waitFor(() => {
      expect(wrapper!.find('#app-primary-navigation .sidebar-theme-icon').exists()).toBe(true)
    }, { timeout: 5000, interval: 20 })

    await router.push({ name: 'settings' })
    await flushPromises()
    expect(wrapper.findComponent(SettingsView).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'GeneralSettings' }).exists()).toBe(true)
    await vi.waitFor(() => {
      const picker = findThemePicker(wrapper!)
      expect(picker).toBeDefined()
      expect((picker!.get('select').element as HTMLSelectElement).value).toBe('a')
    }, { timeout: 5000, interval: 20 })

    const themePicker = findThemePicker(wrapper)
    expect(themePicker).toBeDefined()
    await themePicker!.get('select').setValue(themeId)
    await flushPromises()

    // The native SettingSelect change traverses GeneralSettings → SettingsView → App.
    expectThemePackIdentity(wrapper, themeId)
    await vi.waitFor(() => {
      expect(store.data.theme).toBe(themeId)
      expect(store.data.appearance?.themeId).toBe(themeId)
    }, { timeout: 5000, interval: 20 })

    await router.push({ name: 'home' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expectThemePackIdentity(wrapper, themeId)

    await router.push({ name: 'settings' })
    await flushPromises()
    await vi.waitFor(() => {
      expect(wrapper!.findComponent(SettingsView).exists()).toBe(true)
      const picker = findThemePicker(wrapper!)
      expect(picker).toBeDefined()
      expect((picker!.get('select').element as HTMLSelectElement).value).toBe(themeId)
    }, { timeout: 5000, interval: 20 })
    const reopenedThemePicker = findThemePicker(wrapper)
    expect(reopenedThemePicker).toBeDefined()
    expect((reopenedThemePicker!.get('select').element as HTMLSelectElement).value).toBe(themeId)
    expectThemePackIdentity(wrapper, themeId)
  } finally {
    try {
      wrapper?.unmount()
    } finally {
      try {
        await flushPromises()
      } finally {
        try {
          if (router?.hasRoute('settings')) router.removeRoute('settings')
        } finally {
          try {
            appearanceManager.dispose()
          } finally {
            try {
              appearanceManager.__resetForTest()
            } finally {
              saveManager.__resetSettingsSaveStateForTest()
            }
          }
        }
      }
    }
  }
}

beforeEach(async () => {
  setLanguage('zh-CN')
  store = new MemorySettingsStore()
  store.save({
    theme: 'dark',
    backgroundImagePath: 'D:\\Pictures\\wallpaper.png',
    autoStart: false,
    customAppTitle: '旧标题',
    minimizeToTray: true,
  })
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    source: 'stored',
    settings: store.load(),
  }))
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation(async (s: any) => store.save(s))
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
    name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
  } as any)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  installElectronApiMocks()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
  // 防 interval 泄漏：mounted 里 startPeriodicStatusCheck 等使用 window.setInterval
  vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)
})

afterEach(() => {
  document.body.innerHTML = ''
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
})

describe('主窗口真实启动链', () => {
  it('does not apply or persist appearance from a disposed startup that resolves after a new initialization', async () => {
    let finishPrevious!: (settings: Record<string, unknown>) => void
    const previousSettings = new Promise<Record<string, unknown>>(resolve => { finishPrevious = resolve })
    const readPrevious = vi.fn(() => previousSettings)
    const savePrevious = vi.fn(async () => true)
    const previous = appearanceManager.init({ loader: readPrevious, saver: savePrevious })
    await vi.waitFor(() => expect(readPrevious).toHaveBeenCalledOnce())

    appearanceManager.dispose()
    await appearanceManager.init({ loader: async () => ({ theme: 'b' }), saver: async () => true })
    expect(document.documentElement.getAttribute('data-theme')).toBe('b')

    finishPrevious({ theme: 'd', backgroundImagePath: 'Z:/stale.png' })
    await expect(previous).resolves.toMatchObject({ loaded: false, changed: false, settings: null })
    expect(savePrevious).not.toHaveBeenCalled()
    expect(document.documentElement.getAttribute('data-theme')).toBe('b')
  })

  it('SaveManager 初始化后调用唯一 appearance 入口：应用 + 迁移保存一次', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    const router = await makeRouter('home')
    const w = await mountApp(router)

    // appearance 已应用（真实启动链完成）
    await waitAppearance()
    const appearance = appearanceManager.getAppearance()
    expect(appearance?.themeId).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    // 迁移落盘一次（复用 SaveManager 队列，不覆盖其他字段）
    // 注意：启动链中其他流程也可能调用 saveSettings，迁移保存的特征是携带 appearance
    const migrationCall = saveSpy.mock.calls.find(c => {
      const p = c[0] as any
      return p?.appearance?.themeId === 'dark'
    })
    expect(migrationCall).toBeDefined()
    const migrationPayload = migrationCall![0] as any
    expect(migrationPayload.appearance.themeId).toBe('dark')
    expect(migrationPayload.customAppTitle).toBe('旧标题')
    expect(migrationPayload.autoStart).toBe(false)
    expect(migrationPayload.backgroundImagePath).toBe('D:\\Pictures\\wallpaper.png')

    // App 不再独立读取旧 theme/background：customAppTitle 仍从返回 settings 加载
    expect((w.vm as any).customAppTitle).toBe('旧标题')

    w.unmount()
  })

  it('canonical light 启动时迁到 a、同步 legacy 投影并只入队保存一次', async () => {
    store.save({
      theme: 'dark',
      backgroundImagePath: '',
      appearance: {
        themeId: 'light',
        density: 'compact',
        fontScale: 1,
        radius: 'medium',
        shadow: 'normal',
        background: { source: 'none' },
      },
      customAppTitle: '保留设置',
    })
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    saveSpy.mockClear()

    const w = await mountApp(await makeRouter('home'))
    await waitAppearance()

    expect(appearanceManager.getAppearance()?.themeId).toBe('a')
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    const migrationCalls = saveSpy.mock.calls.filter(call => (call[0] as any)?.appearance?.themeId === 'a')
    expect(migrationCalls).toHaveLength(1)
    expect((migrationCalls[0][0] as any).theme).toBe('a')
    expect((migrationCalls[0][0] as any).customAppTitle).toBe('保留设置')
    expect(store.data.appearance.themeId).toBe('a')
    expect(store.data.theme).toBe('a')

    w.unmount()
  })

  it('背景经兼容事件驱动（App 不直接读旧 backgroundImagePath）', async () => {
    const bgEvents: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => bgEvents.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    const router = await makeRouter('home')
    const w = await mountApp(router)
    await waitAppearance()

    expect(bgEvents.length).toBeGreaterThan(0)
    const userEvent = bgEvents.find(e => e.source === 'user')
    expect(userEvent).toEqual({ path: 'D:\\Pictures\\wallpaper.png', source: 'user' })
    window.removeEventListener('background-image-changed', handler)
    w.unmount()
  })

  it('无迁移需求（已含完整 appearance）→ 不重复保存', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    saveSpy.mockClear()
    store.save({
      theme: 'auto',
      backgroundImagePath: '',
      appearance: { themeId: 'auto', accent: '', density: 'comfortable', fontScale: 1, radius: 'medium', shadow: 'normal', background: { source: 'none', path: '', enabled: true, fit: 'cover', fixed: true, blur: 0, overlayOpacity: 0.45 } },
      customAppTitle: '已有外观',
    })
    const initialAppearance = JSON.parse(JSON.stringify(store.data.appearance))
    const router = await makeRouter('home')
    const w = await mountApp(router)
    await waitAppearance()
    // 迁移/归一化未改变 appearance → 不产生迁移保存
    // （其他启动流程可能有合法保存，但任何保存都不得改动 appearance 内容）
    for (const call of saveSpy.mock.calls) {
      const payload = call[0] as any
      if (payload && payload.appearance) {
        expect(payload.appearance).toEqual(initialAppearance)
      }
    }
    expect(appearanceManager.getAppearance()?.themeId).toBe('auto')
    expect((w.vm as any).customAppTitle).toBe('已有外观')
    w.unmount()
  })

  it('appearance 初始化失败 → 回退 auto，不丢失原设置（不保存）', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    saveSpy.mockClear()
    // 读取持续失败，启动回退到 auto
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({
      ok: false,
      code: 'SETTINGS_READ_FAILED',
      settings: {},
    })
    const router = await makeRouter('home')
    const w = await mountApp(router)
    await vi.waitFor(() => {
      expect(appearanceManager.getAppearance()?.themeId).toBe('auto')
    }, { timeout: 5000, interval: 20 })
    // 失败回退不保存（不丢失原设置）
    const appearanceSaves = saveSpy.mock.calls.filter(c => (c[0] as any)?.appearance)
    expect(appearanceSaves).toHaveLength(0)
    w.unmount()
  })

  it('beforeUnmount/dispose 移除 matchMedia 监听（无泄漏）', async () => {
    const removeSpy = vi.fn()
    const addSpy = vi.fn()
    const mql = {
      matches: false,
      media: '(prefers-color-scheme: dark)',
      addEventListener: addSpy,
      removeEventListener: removeSpy,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }
    const originalMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation(query => (
      query === '(prefers-color-scheme: dark)' ? mql as any : originalMatchMedia(query)
    ))
    // auto 主题 → 注册系统监听
    store.save({ theme: 'auto', backgroundImagePath: '', appearance: { themeId: 'auto' } })
    const router = await makeRouter('home')
    const w = await mountApp(router)
    await vi.waitFor(() => {
      expect(addSpy).toHaveBeenCalledTimes(1)
    }, { timeout: 5000, interval: 20 })

    w.unmount()
    await flushPromises()
    expect(removeSpy).toHaveBeenCalledWith('change', addSpy.mock.calls[0][1])
  })
})

describe('folder window 启动链', () => {
  it('folder window 也初始化 appearance（每个 renderer 一套监听）', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    const router = await makeRouter('folder-window')
    const w = await mountApp(router)
    await waitAppearance()

    // folder window 分支调用 appearanceManager.init
    expect(appearanceManager.getAppearance()?.themeId).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    // 迁移保存一次
    expect(saveSpy).toHaveBeenCalled()
    const payload = saveSpy.mock.calls[0][0] as any
    expect(payload.appearance.themeId).toBe('dark')
    // 不触发主窗口路由行为
    expect(router.currentRoute.value.name).toBe('folder-window')
    w.unmount()
  })
})

describe('设置页公开切换保留主题包身份', () => {
  it('系统深色时通过通用设置选择 B，返回首页并重进设置仍使用 B 包', async () => {
    await verifySettingsThemePackIdentity('b')
  })

  it('系统深色时通过通用设置选择 D，返回首页并重进设置仍使用 D 包', async () => {
    await verifySettingsThemePackIdentity('d')
  })
})
