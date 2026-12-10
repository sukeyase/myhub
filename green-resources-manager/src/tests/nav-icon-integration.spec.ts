/**
 * 第 21 阶段 Round 2A（含修复轮） — App.vue 主导航图标接入集成测试
 *
 * 挂载真实 App.vue（mock electronAPI + 真实 configs/pages/*.json + 真实 PageConfigManager），验证：
 * 1. 主导航使用 AppIcon（不再直接输出 item.icon / Emoji）
 * 2. 10 个资源分类使用规范图标键（icon:<key> 解析到 canonical key）
 * 3. footer 用户/设置 与批量导入入口使用 AppIcon
 * 4. sponsor/workshop/scraper 不进入导航
 * 5. 点击、展开、路由与 Round 3 行为不变
 * 6. 侧边栏/首页批量导入入口 → 真实数据流：10 个目标页 + 规范 AppIcon（不绕过入口）
 * 7. 点击目标页 → 进入既有导航链
 * 8. 目标选择弹窗四语言国际化（common.batchImport.selectTargetPage / common.close）
 * 9. 未知自定义分类图标 → placeholder，不回显未知 Emoji
 *
 * 隔离：mock saveManager + electronAPI；纯内存。禁止访问真实 SaveData。
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveIconKey } from '../utils/iconRegistry'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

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

/** 从真实 configs/pages/*.json 读取（pageOrder 引用小写文件名，做大小写回退） */
function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    const exact = resolve(process.cwd(), filePath)
    if (existsSync(exact)) {
      return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
    }
    const parts = filePath.split(/[\\/]/)
    const base = parts[parts.length - 1]
    const dir = parts.slice(0, -1).join('/')
    const absDir = resolve(process.cwd(), dir)
    if (existsSync(absDir)) {
      const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) {
        return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
      }
    }
    return { success: false, error: `nf:${filePath}` }
  }
}

interface CatFixture {
  id: string
  kind: 'system' | 'custom'
  displayName: string
  icon: string
  color: string
  description: string
  allowedResourceTypes: string[]
  sortOrder: number
  isHidden: boolean
  version: number
  createdAt: string
  updatedAt: string
}

type OwnedSpy = { mockRestore(): void }
type OwnSpy = <T extends OwnedSpy>(spy: T) => T

interface OwnedAppFixture {
  host: HTMLDivElement
  app?: { unmount(): void }
  wrapper?: any
  history?: { destroy(): void }
  router?: any
  coordinator?: { state: { phase: string }; close(): void }
  i18n?: any
  previousI18nLocale?: string
  appearanceManager?: { __resetForTest?: () => void }
  iconRegistry?: {
    isIconRenderingEnabled(): boolean
    setIconRenderingEnabled(enabled: boolean): void
  }
  previousIconRenderingEnabled?: boolean
  previousElectronApiDescriptor?: PropertyDescriptor
  installedElectronApi?: object
  previousDocumentLanguage: string | null
  previousAppLanguage: string | null
  previousThemePreference: string | null
  previousAppearanceAttributes: Map<string, string | null>
  previousAppearanceStyle: string | null
  flushPromises?: () => Promise<unknown>
  restoreInitialErrorHandler?: () => void
  readInitialRenderError?: () => { captured: boolean; error: unknown }
  spies: OwnedSpy[]
  cleaned: boolean
}

const APPEARANCE_ATTRIBUTES = [
  'data-theme',
  'data-color-scheme',
  'data-theme-pack',
  'data-density',
  'data-radius',
  'data-shadow',
] as const

const ownedAppFixtures: OwnedAppFixture[] = []

function registerOwnedSpy<T extends OwnedSpy>(fixture: OwnedAppFixture, spy: T): T {
  fixture.spies.push(spy)
  return spy
}

function restoreAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name)
  else element.setAttribute(name, value)
}

function createOwnedAppFixture(): OwnedAppFixture {
  const root = document.documentElement
  return {
    host: document.createElement('div'),
    previousElectronApiDescriptor: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    previousDocumentLanguage: root.getAttribute('lang'),
    previousAppLanguage: localStorage.getItem('app-language'),
    previousThemePreference: localStorage.getItem('butter-manager-theme'),
    previousAppearanceAttributes: new Map(
      APPEARANCE_ATTRIBUTES.map((name) => [name, root.getAttribute(name)]),
    ),
    previousAppearanceStyle: root.getAttribute('style'),
    spies: [],
    cleaned: false,
  }
}

function installElectronApi(fixture: OwnedAppFixture, categories: CatFixture[] | null) {
  const electronApi = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: makeReadJsonFile(),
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
    categoryList: vi.fn().mockResolvedValue(
      categories === null
        ? { ok: false, error: 'no-cats' }
        : { ok: true, data: { categories } },
    ),
    onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
  }

  const previous = fixture.previousElectronApiDescriptor
  if (previous?.configurable === false && (!('value' in previous) || previous.writable !== true)) {
    throw new Error('The existing electronAPI descriptor cannot be replaced by this fixture')
  }
  const replacement: PropertyDescriptor = previous?.configurable === false
    ? { ...previous, value: electronApi }
    : {
        configurable: true,
        enumerable: previous?.enumerable ?? true,
        writable: true,
        value: electronApi,
      }
  Object.defineProperty(window, 'electronAPI', replacement)
  fixture.installedElectronApi = electronApi
}

async function cleanupOwnedAppFixture(fixture: OwnedAppFixture): Promise<void> {
  if (fixture.cleaned) return
  fixture.cleaned = true

  let firstCleanupError: unknown
  let hasCleanupError = false
  const attempt = async (cleanup: () => unknown) => {
    try {
      await cleanup()
    } catch (error) {
      if (!hasCleanupError) {
        firstCleanupError = error
        hasCleanupError = true
      }
    }
  }

  await attempt(() => {
    if (fixture.coordinator && fixture.coordinator.state.phase !== 'idle') {
      fixture.coordinator.close()
    }
  })
  await attempt(() => fixture.restoreInitialErrorHandler?.())

  const wrapper = fixture.wrapper
  fixture.wrapper = undefined
  if (wrapper) await attempt(() => wrapper.unmount())
  else if (fixture.app) await attempt(() => fixture.app?.unmount())

  await attempt(() => fixture.flushPromises?.())
  await attempt(() => fixture.history?.destroy())

  for (const spy of fixture.spies.splice(0).reverse()) {
    await attempt(() => spy.mockRestore())
  }

  await attempt(() => fixture.appearanceManager?.__resetForTest?.())
  if (fixture.iconRegistry && fixture.previousIconRenderingEnabled !== undefined) {
    await attempt(() => fixture.iconRegistry?.setIconRenderingEnabled(fixture.previousIconRenderingEnabled!))
  }
  if (fixture.i18n && fixture.previousI18nLocale !== undefined) {
    await attempt(() => { fixture.i18n.global.locale.value = fixture.previousI18nLocale })
  }

  await attempt(() => {
    if (fixture.previousAppLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', fixture.previousAppLanguage)
  })
  await attempt(() => {
    if (fixture.previousThemePreference === null) localStorage.removeItem('butter-manager-theme')
    else localStorage.setItem('butter-manager-theme', fixture.previousThemePreference)
  })
  for (const [name, value] of fixture.previousAppearanceAttributes) {
    await attempt(() => restoreAttribute(document.documentElement, name, value))
  }
  await attempt(() => restoreAttribute(document.documentElement, 'lang', fixture.previousDocumentLanguage))
  await attempt(() => restoreAttribute(document.documentElement, 'style', fixture.previousAppearanceStyle))

  await attempt(() => {
    if (fixture.installedElectronApi === undefined) return
    const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    if (current && 'value' in current && current.value === fixture.installedElectronApi) {
      if (fixture.previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', fixture.previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    }
  })
  await attempt(() => fixture.host.remove())

  const fixtureIndex = ownedAppFixtures.indexOf(fixture)
  if (fixtureIndex >= 0) ownedAppFixtures.splice(fixtureIndex, 1)
  if (hasCleanupError) throw firstCleanupError
}

async function setupApp(
  categories: CatFixture[] | null = null,
  lang = 'zh-CN',
  beforeMount?: (ownSpy: OwnSpy) => void,
) {
  const fixture = createOwnedAppFixture()
  ownedAppFixtures.push(fixture)

  try {
    document.body.appendChild(fixture.host)
    const ownSpy: OwnSpy = (spy) => registerOwnedSpy(fixture, spy)
    beforeMount?.(ownSpy)
    installElectronApi(fixture, categories)
    vi.resetModules()

    const { default: App } = await import('../App.vue')
    const { mount, flushPromises } = await import('@vue/test-utils')
    fixture.flushPromises = flushPromises
    const { createRouter, createMemoryHistory } = await import('vue-router')
    const localeModule = await import('../locales')
    const i18n = localeModule.default
    fixture.i18n = i18n
    fixture.previousI18nLocale = i18n.global.locale.value as string
    const { setLanguage } = localeModule
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default
    fixture.appearanceManager = appearanceManager
    const iconRegistry = await import('../utils/iconRegistry')
    fixture.iconRegistry = iconRegistry
    fixture.previousIconRenderingEnabled = iconRegistry.isIconRenderingEnabled()
    const co = await import('../composables/useBatchImportCoordinator')
    co.__resetCoordinatorForTest()
    fixture.coordinator = co.useBatchImportCoordinator()

    setLanguage(lang)

    const store = new MemorySettingsStore()
    store.save({ theme: 'auto', backgroundImagePath: '' })
    ownSpy(vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load()))
    ownSpy(vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => store.save(s)))
    ownSpy(vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
      name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
    } as any))
    ownSpy(vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true))
    ownSpy(vi.spyOn(saveManager, 'initialize').mockResolvedValue(true))
    ;(saveManager as any).__resetSettingsSaveStateForTest?.()
    appearanceManager.__resetForTest?.()
    ownSpy(vi.spyOn(window, 'setInterval').mockReturnValue(1 as any))

    const stub = { template: '<div class="stub-page" />' }
    const navNames = [
      'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
      'database', 'messages', 'help', 'changelog', 'users', 'settings',
      'games', 'images', 'anime-series', 'audio', 'novels', 'other',
      'single-image', 'software', 'videos', 'websites', 'category-detail',
    ]
    const routes = navNames.map((name) => ({
      path: name === 'home' ? '/' : `/${name}`,
      name,
      component: stub,
      props: true,
    }))
    const history = createMemoryHistory()
    fixture.history = history
    const router = createRouter({ history, routes })
    fixture.router = router
    await router.push({ name: 'home' })
    await router.isReady()

    let capturedInitialRenderError = false
    let initialRenderError: unknown
    const captureAppPlugin = {
      install(app: any) {
        fixture.app = app
        const originalErrorHandler = app.config.errorHandler
        const captureInitialRenderError = (error: unknown) => {
          if (capturedInitialRenderError) return
          capturedInitialRenderError = true
          initialRenderError = error
        }
        app.config.errorHandler = captureInitialRenderError
        fixture.restoreInitialErrorHandler = () => {
          if (app.config.errorHandler === captureInitialRenderError) {
            app.config.errorHandler = originalErrorHandler
          }
        }
        fixture.readInitialRenderError = () => ({
          captured: capturedInitialRenderError,
          error: initialRenderError,
        })
      },
    }

    try {
      fixture.wrapper = mount(App, {
        attachTo: fixture.host,
        global: { plugins: [router, i18n, captureAppPlugin], stubs: STUBS },
      })
    } finally {
      fixture.restoreInitialErrorHandler?.()
      fixture.restoreInitialErrorHandler = undefined
    }
    const mountError = fixture.readInitialRenderError?.()
    if (mountError?.captured) throw mountError.error

    await flushPromises()
    return {
      w: fixture.wrapper,
      router,
      saveManager,
      appearanceManager,
      coordinator: fixture.coordinator,
      ownSpy,
      dispose: () => cleanupOwnedAppFixture(fixture),
    }
  } catch (setupError) {
    try {
      await cleanupOwnedAppFixture(fixture)
    } catch {
      // Preserve the original setup/render failure after attempting all owned cleanup.
    }
    throw setupError
  }
}

async function waitForPages(w: any, min = 10, timeout = 5000) {
  await vi.waitFor(() => {
    expect(w.vm.pages.length).toBeGreaterThanOrEqual(min)
  }, { timeout, interval: 20 })
}

function iconKeyFromElement(el: any): string | undefined {
  const fallback = el.find('svg.app-icon')
  if (fallback.exists()) return fallback.attributes('data-icon-key')

  const image = el.find('img.adaptive-theme-icon__asset')
  if (!image.exists()) return undefined
  const src = image.attributes('src')
  try {
    const url = new URL(src, window.location.href)
    if (url.origin !== window.location.origin) return undefined
    return url.pathname.match(/^\/themes\/[abd]\/icons\/(?:core\/|future\/|compact\/|decorated\/)?([a-z0-9-]+)\.svg$/)?.[1]
  } catch {
    return undefined
  }
}

function iconKeys(root: any): string[] {
  const sidebar = root.findAll('svg.sidebar-theme-icon').map((icon: any) => icon.attributes('data-icon-key'))
  const themed = root.findAll('.adaptive-theme-icon').map(iconKeyFromElement).filter(Boolean) as string[]
  const directFallbacks = root.findAll('svg.app-icon')
    .filter((svg: any) => !svg.element.closest('.adaptive-theme-icon'))
    .map((svg: any) => svg.attributes('data-icon-key'))
    .filter(Boolean)
  return [...sidebar, ...themed, ...directFallbacks]
}

function expectOnlyLocalThemeAssets(root: any) {
  for (const icon of root.findAll('svg.sidebar-theme-icon')) {
    expect(icon.attributes('data-icon-key')).toBeTruthy()
    expect(['a', 'b', 'd']).toContain(icon.attributes('data-theme-pack'))
    expect(icon.attributes('width')).toBe(icon.attributes('data-logical-size'))
    expect(icon.attributes('height')).toBe(icon.attributes('data-logical-size'))
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(icon.findAll('path').length).toBeGreaterThan(0)
    expect(icon.find('image').exists()).toBe(false)
  }
  for (const image of root.findAll('img.adaptive-theme-icon__asset')) {
    const url = new URL(image.attributes('src'), window.location.href)
    expect(url.origin).toBe(window.location.origin)
    expect(url.pathname).toMatch(/^\/themes\/[abd]\/icons\/(?:core\/|future\/|compact\/|decorated\/)?[a-z0-9-]+\.svg$/)
    expect(image.attributes('src')).not.toMatch(/^(?:data|javascript):/i)
  }
}

const NAVIGATION_ROOT = 'nav#app-primary-navigation'

function sidebarIcons(w: any): string[] {
  return iconKeys(w.find(NAVIGATION_ROOT))
}

function navItemByViewId(w: any, viewId: string) {
  return w.find(NAVIGATION_ROOT).findAll('[data-view-id]')
    .find((el: any) => el.attributes('data-view-id') === viewId)
}

function navItemByAction(w: any, action: string) {
  return w.find(NAVIGATION_ROOT).findAll('[data-nav-action]')
    .find((el: any) => el.attributes('data-nav-action') === action)
}

function navItemByAccessibleName(w: any, name: string) {
  return w.find(NAVIGATION_ROOT).findAll('button[aria-label]')
    .find((el: any) => el.attributes('aria-label') === name)
}

const CANONICAL_KEYS = ['game', 'software', 'manga', 'single-image', 'video', 'anime', 'novel', 'website', 'audio', 'other']

/** 点击真实侧边栏「批量导入」入口（按公开 data-nav-action 定位，语言无关），等待目标选择阶段 */
async function openTargetPicker(w: any) {
  const batchItem = navItemByAction(w, 'batch-import')
  expect(batchItem, '侧边栏应包含批量导入入口').toBeTruthy()
  await batchItem.trigger('click')
  await vi.waitFor(() => {
    expect((w.vm as any).batchImportCoordinator.state.phase).toBe('selecting-target')
  }, { timeout: 3000, interval: 20 })
}

/** 断言目标选择界面完整状态：10 个目标页 + 规范 AppIcon + 关闭按钮 */
function assertFullTargetPicker(w: any) {
  const co = (w.vm as any).batchImportCoordinator
  expect(co.state.phase).toBe('selecting-target')
  // 目标页数量 = 10（仅真实未隐藏资源页面）
  expect(co.state.availablePages.length).toBe(10)
  const overlay = w.find('.batch-import-overlay')
  expect(overlay.exists()).toBe(true)
  // 目标按钮数量 = 10
  expect(overlay.findAll('.target-page-item').length).toBe(10)
  // 10 个规范 AppIcon 真实渲染
  const keys = iconKeys(overlay)
  for (const k of CANONICAL_KEYS) {
    expect(keys, `目标页缺少 ${k}`).toContain(k)
  }
  expectOnlyLocalThemeAssets(overlay)
  // 关闭按钮 AppIcon close
  expect(keys).toContain('close')
  // 无 Emoji
  expect(EMOJI_RE.test(overlay.html())).toBe(false)
}

afterEach(async () => {
  const fixtures = ownedAppFixtures.splice(0)
  let firstCleanupError: unknown
  let hasCleanupError = false
  for (const fixture of fixtures) {
    try {
      await cleanupOwnedAppFixture(fixture)
    } catch (error) {
      if (!hasCleanupError) {
        firstCleanupError = error
        hasCleanupError = true
      }
    }
  }
  if (hasCleanupError) throw firstCleanupError
})

beforeAll(async () => {
  await import('../App.vue')
})

describe('nav-icon-integration — App.vue 主导航', () => {
  it('主导航使用 AppIcon，且 10 个资源分类使用规范图标键', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    const keys = sidebarIcons(w)
    // 10 个规范分类键全部出现（icon:<key> 解析到 canonical key）
    const canonical = ['game', 'software', 'manga', 'single-image', 'video', 'anime', 'novel', 'website', 'audio', 'other']
    for (const k of canonical) {
      expect(keys, `缺少分类图标键 ${k}`).toContain(k)
    }
    // 一级导航键
    expect(keys).toContain('home')
    expect(keys).toContain('search')
    // 导航图标使用受信任资产（无 Emoji 文本回显）
    const navHtml = w.find(NAVIGATION_ROOT).html()
    expect(EMOJI_RE.test(navHtml)).toBe(false)
    expectOnlyLocalThemeAssets(w.find(NAVIGATION_ROOT))
    await dispose()
  })

  it('footer 用户/设置 与批量导入入口使用 AppIcon', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    const footerItems = w.find(NAVIGATION_ROOT).findAll('[data-view-id]')
      .filter((el: any) => ['users', 'settings'].includes(el.attributes('data-view-id')))
    const footerKeys = footerItems.flatMap((item: any) => iconKeys(item))
    expect(footerKeys).toContain('user')
    expect(footerKeys).toContain('settings')

    // 批量导入一级入口（navGroups action=batch-import）使用 import 图标
    const batchItem = navItemByAction(w, 'batch-import')
    expect(batchItem).toBeTruthy()
    expect(iconKeys(batchItem)).toContain('import')
    await dispose()
  })

  it('sponsor/workshop/scraper 不进入导航', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    const navRoot = w.find(NAVIGATION_ROOT)
    const accessibleNames = navRoot.findAll('[aria-label]')
      .map((el: any) => el.attributes('aria-label') ?? '')
      .join(' ')
    const navText = `${navRoot.text()} ${accessibleNames}`
    expect(navText).not.toContain('赞助')
    expect(navText).not.toContain('创意工坊')
    expect(navText).not.toContain('刮削库')
    const keys = sidebarIcons(w)
    expect(keys).not.toContain('sponsor')
    expect(keys).not.toContain('workshop')
    await dispose()
  })

  it('点击导航项 → 真实路由跳转（Round 3 行为不变）', async () => {
    const { w, router, dispose } = await setupApp(null)
    await waitForPages(w)

    const searchItem = navItemByViewId(w, 'search')
    expect(searchItem).toBeTruthy()
    await searchItem.trigger('click')
    await router.isReady()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('search')
    }, { timeout: 3000, interval: 20 })
    await dispose()
  })

  it('资源分类导航 panel 展开/收起行为不变', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    const toggle = w.find(`${NAVIGATION_ROOT} button[aria-controls="app-resource-category-panel"]`)
    expect(toggle.exists()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(w.find('#app-resource-category-panel').exists()).toBe(true)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(w.find('#app-resource-category-panel').exists()).toBe(false)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(w.find('#app-resource-category-panel').exists()).toBe(true)
    await dispose()
  })

  it('侧边栏批量导入入口 → 真实数据流：10 个目标页 + 规范 AppIcon', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    await openTargetPicker(w)
    assertFullTargetPicker(w)
    await dispose()
  })

  it('首页 home-open-batch-import 事件 → 真实数据流：10 个目标页 + 规范 AppIcon', async () => {
    const { w, dispose } = await setupApp(null)
    await waitForPages(w)

    // 触发真实首页快捷入口事件
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect((w.vm as any).batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 20 })

    assertFullTargetPicker(w)
    await dispose()
  })

  it('点击目标页 → 进入既有导航/扫描链（coordinator 阶段推进 + navigateTo 触发）', async () => {
    const { w, router, ownSpy, dispose } = await setupApp(null)
    await waitForPages(w)

    await openTargetPicker(w)
    const overlay = w.find('.batch-import-overlay')
    const targetItems = overlay.findAll('.target-page-item')
    expect(targetItems.length).toBe(10)

    // 拦截 router.push：断言 navigateTo 链被正确触发（GenericResourceView 无法在 happy-dom 完整挂载，
    // 由既有固定路由跳转测试覆盖 vue-router 端到端；此处验证 coordinator → navigateTo 的接线）
    const pushSpy = ownSpy(vi.spyOn(router, 'push').mockResolvedValue(undefined as never))

    // 点击「游戏」目标（按规范图标键定位，语言无关）
    const gameItem = targetItems.find((el: any) =>
      iconKeys(el).includes('game'),
    )
    expect(gameItem, '目标列表应包含游戏').toBeTruthy()
    await gameItem.trigger('click')

    // coordinator 进入 navigating-to-target 且锁定目标页
    await vi.waitFor(() => {
      const co = (w.vm as any).batchImportCoordinator.state
      expect(co.phase).toBe('navigating-to-target')
      expect(co.targetPageId).toBe('games')
    }, { timeout: 3000, interval: 20 })
    // navigateTo → router.push({ name: 'games' })
    await vi.waitFor(() => {
      expect(pushSpy).toHaveBeenCalledWith({ name: 'games' })
    }, { timeout: 3000, interval: 20 })

    await dispose()
  })

  it('目标选择弹窗国际化：四语言提示与关闭按钮（无 missing-key warning）', async () => {
    const langs = ['zh-CN', 'zh-TW', 'ja', 'en'] as const
    const commons = {
      'zh-CN': await import('../locales/zh-CN/common.json'),
      'zh-TW': await import('../locales/zh-TW/common.json'),
      'ja': await import('../locales/ja/common.json'),
      'en': await import('../locales/en/common.json'),
    }
    for (const lang of langs) {
      const spies: any[] = []
      const { w, dispose } = await setupApp(null, lang, (ownSpy) => {
        spies.push(ownSpy(vi.spyOn(console, 'warn').mockImplementation(() => {})))
      })
      const warnSpy = spies[0]
      await waitForPages(w)
      await openTargetPicker(w)

      const overlay = w.find('.batch-import-overlay')
      const hint = overlay.text()
      const c = (commons[lang] as any).default ?? (commons[lang] as any)
      expect(hint, `${lang} 目标提示文案`).toContain(c.batchImport.selectTargetPage)
      const closeBtn = overlay.find('.batch-import__close-btn')
      expect(closeBtn.attributes('aria-label'), `${lang} 关闭按钮名称`).toBe(c.close)
      // 不得出现 vue-i18n missing-key warning
      const missingWarnings = warnSpy.mock.calls.filter((call) =>
        String(call[0]).toLowerCase().includes('intlify') ||
        String(call[0]).toLowerCase().includes('missing'),
      )
      expect(missingWarnings, `${lang} 出现 missing-key warning: ${JSON.stringify(missingWarnings)}`).toEqual([])
      await dispose()
    }
  })

  it('未知自定义分类图标 → placeholder，不回显未知 Emoji', async () => {
    const cats: CatFixture[] = [
      {
        id: 'custom-1-abc12345', kind: 'custom', displayName: '自定义喵',
        icon: '🚀', color: '', description: '', allowedResourceTypes: [],
        sortOrder: 50, isHidden: false, version: 1, createdAt: 't', updatedAt: 't',
      },
    ]
    const { w, dispose } = await setupApp(cats)
    await waitForPages(w)

    // 等待自定义分类项出现
    await vi.waitFor(() => {
      const item = navItemByAccessibleName(w, '自定义喵')
      expect(item).toBeTruthy()
    }, { timeout: 5000, interval: 20 })

    const customItem = navItemByAccessibleName(w, '自定义喵')
    // 解析为 placeholder
    expect(resolveIconKey('🚀')).toBe('placeholder')
    expect(iconKeys(customItem)).toContain('placeholder')
    // 不回显未知 Emoji
    const navHtml = w.find(NAVIGATION_ROOT).html()
    expect(navHtml).not.toContain('🚀')
    expect(EMOJI_RE.test(customItem.html())).toBe(false)
    await dispose()
  })
})
