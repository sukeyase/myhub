/**
 * Round 4A 视觉修复 — App.vue 外壳 × 真实页面 的页头所有权集成测试
 *
 * 挂载真实 App.vue（真实路由 + 真实 i18n + 真实 configs/pages/*.json），
 * home/search 路由使用真实 HomeView/SearchView，未迁移页面（database）使用 stub。
 * mock electronAPI 必要边界，但**不 mock** AppPageHeader / HomeView / SearchView /
 * App.vue 的 currentViewOwnsHeader 判断逻辑（这些正是被测对象）。
 *
 * 覆盖：
 *   - 主页：只有一个可见页面主标题（AppPageHeader），无 App.vue 全局 content-header，
 *     说明文字不重复
 *   - 搜索页：只有一个可见页面主标题；修复索引按钮位于 .app-page-header__actions；
 *     点击仍调用原 searchTagReconcile 处理链
 *   - 未迁移页面（database）：仍显示 App.vue 全局 content-header
 *   - home → search → database 切换时页头所有权正确变化
 *
 * 全部只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(),
    toast: vi.fn(),
    native: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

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

let api: Record<string, any>

/** App.vue 外壳 + HomeView/SearchView 必要的 electronAPI 边界 */
function installElectronApi() {
  api = {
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
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => {}),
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
    selectFileWithExtensions: vi.fn().mockResolvedValue({ success: false }),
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
    categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
    rebindStorage: vi.fn().mockResolvedValue({ success: true }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: true }),
    getAllWindowTitlesByPID: vi.fn().mockResolvedValue([]),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: true, type: 'local' }),
    // HomeView
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    // SearchView
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    activityAdd: vi.fn().mockResolvedValue({ ok: true, data: { id: 'a1' } }),
  }
  ;(window as any).electronAPI = api
}

const NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
  'database', 'messages', 'help', 'changelog', 'users', 'settings',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

async function setupAppShell() {
  installElectronApi()
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const { mount, flushPromises } = await import('@vue/test-utils')
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const { default: HomeView } = await import('../pages/HomeView.vue')
  const { default: SearchView } = await import('../pages/SearchView.vue')

  setLanguage('zh-CN')

  const store = new MemorySettingsStore()
  store.save({ theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } })
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => store.save(s))
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
    name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
  } as any)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(saveManager as any).__resetSettingsSaveStateForTest?.()
  ;(appearanceManager as any).__resetForTest?.()
  vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)

  // home / search 使用真实页面组件；未迁移页面（database）使用 stub
  const stub = { template: '<div class="stub-page" />' }
  const routes = NAV_NAMES.map((name) => ({
    path: name === 'home' ? '/' : `/${name}`,
    name,
    component: name === 'home' ? HomeView : name === 'search' ? SearchView : stub,
    props: true,
  }))
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push({ name: 'home' })
  await router.isReady()

  const w = mount(App, { global: { plugins: [router, i18n], stubs: STUBS } })
  await flushPromises()
  await vi.waitFor(() => {
    expect(w.vm.pages.length).toBeGreaterThanOrEqual(10)
  }, { timeout: 5000, interval: 20 })

  return { w, router }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('Round 4A 视觉修复 — 页头所有权（App.vue 外壳）', () => {
  beforeAll(async () => {
    // Transform the real view graph before the first mounted case.
    await import('../App.vue')
    await import('../pages/HomeView.vue')
    await import('../pages/SearchView.vue')
  })

  it('主页：只有一个可见页面主标题（AppPageHeader），无全局 content-header，说明文字不重复', async () => {
    const { w } = await setupAppShell()
    // App.vue 不再渲染全局 content-header
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    // 只有 HomeView 的 AppPageHeader 渲染页面主标题
    const titles = w.findAll('.app-page-header__title')
    expect(titles.length).toBe(1)
    expect(titles[0].text()).toBe('主页')
    // 说明文字不重复（AppPageHeader__desc 恰好一个）
    const descs = w.findAll('.app-page-header__desc')
    expect(descs.length).toBe(1)
    expect(descs[0].text()).toContain('欢迎页面')
    // 描述文字全文只出现一次（无全局 content-header 重复）
    const html = w.html()
    const occurrences = html.split('欢迎页面').length - 1
    expect(occurrences).toBe(1)
    w.unmount()
  })

  it('搜索页：只有一个可见页面主标题；修复索引按钮与搜索框同排；点击调用原处理链', async () => {
    const { w, router } = await setupAppShell()
    await router.push({ name: 'search' })
    await flushPromises()
    await flushPromises()

    // App.vue 不渲染全局 content-header；SearchView 的 AppPageHeader 渲染唯一主标题
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    const titles = w.findAll('.app-page-header__title')
    expect(titles.length).toBe(1)
    expect(titles[0].text()).toBe('全局搜索')
    expect(w.find('.app-page-header__desc').exists()).toBe(false)

    const searchRow = w.get('.search-box-container')
    expect(searchRow.find('input.search-input').exists()).toBe(true)
    const actionsBtn = searchRow.find('.search-maintain-btn')
    expect(actionsBtn.exists()).toBe(true)
    // 点击 → 原 searchTagReconcile 处理链
    await actionsBtn.trigger('click')
    await flushPromises()
    await flushPromises()
    expect(api.searchTagReconcile).toHaveBeenCalledTimes(1)
    // 完成后刷新搜索（searchQuery 再次调用）
    expect(api.searchQuery.mock.calls.length).toBeGreaterThanOrEqual(2)
    w.unmount()
  })

  it('未迁移页面仍显示 App.vue 全局 content-header；home → search → database 所有权正确变化', async () => {
    const { w, router } = await setupAppShell()

    // home：页面自渲染页头，无全局页头
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)

    // search：页面自渲染页头，无全局页头
    await router.push({ name: 'search' })
    await flushPromises()
    await flushPromises()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)

    // help 仍由 App.vue 持有页头：全局 content-header 保留，页面无 AppPageHeader
    await router.push({ name: 'help' })
    await flushPromises()
    await flushPromises()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(true)
    expect(w.find('.grm-desktop-frame__page-header h2').text()).toBe('帮助')
    expect(w.find('.grm-desktop-frame__page-header p').text()).toContain('了解应用功能')
    expect(w.findAll('.app-page-header').length).toBe(0)

    // 回到 search：所有权切回页面自渲染
    await router.push({ name: 'search' })
    await flushPromises()
    await flushPromises()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    w.unmount()
  })
})
