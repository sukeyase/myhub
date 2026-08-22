/**
 * Fix1 定向测试：批量导入“目标分类选择”覆盖层的布局样式归属与关闭行为。
 *
 * 真实问题：App.vue 渲染的 .batch-import-overlay / .batch-import-content 节点
 * 拿不到 BatchImportDialog.vue scoped style 的定位/遮罩/居中样式，导致选择器
 * 挤在窗口最右侧。Fix1 把这些布局样式提取为全局共享文件 batch-import-overlay.scss
 *（由 main.scss 全局导入），App.vue 与 BatchImportDialog 真实节点共同命中。
 *
 * 测试（fail-closed，不只检查节点存在与文字）：
 *   1. 样式归属：共享 SCSS 拥有 fixed 遮罩 / 居中 / 限宽限高 / 内部滚动 / 44×44 目标；
 *      main.scss 全局导入；BatchImportDialog scoped style 不再定义这些类。
 *   2. 行为：打开 → 聚焦对话框；ESC / 点击遮罩 / 关闭按钮均真实关闭。
 *   3. 背景不可交互：覆盖层以 fixed 全屏遮罩渲染并拦截自身点击（关闭而非穿透）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(), toast: vi.fn(), native: vi.fn(), success: vi.fn(),
    error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  },
}))

const ROOT = process.cwd()

const STUBS: Record<string, any> = {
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
  BatchImportDialog: { template: '<div class="stub" />' },
}

function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    const exact = resolve(ROOT, filePath)
    if (existsSync(exact)) return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
    const parts = filePath.split(/[\\/]/)
    const base = parts[parts.length - 1]
    const dir = parts.slice(0, -1).join('/')
    const absDir = resolve(ROOT, dir)
    if (existsSync(absDir)) {
      const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

function installElectronApi() {
  const api: Record<string, any> = {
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
    getLogicalDrivesInfo: vi.fn().mockResolvedValue({ success: true, drives: [] }),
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
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    activityAdd: vi.fn().mockResolvedValue({ ok: true, data: { id: 'a1' } }),
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
  }
  ;(window as any).electronAPI = api
  return api
}

async function mountApp() {
  installElectronApi()
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default

  setLanguage('zh-CN')

  const store = { data: { theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } } }
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => JSON.parse(JSON.stringify(store.data)))
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => { store.data = JSON.parse(JSON.stringify(s)); return true })
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 } as any)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(saveManager as any).__resetSettingsSaveStateForTest?.()
  ;(appearanceManager as any).__resetForTest?.()
  vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div class="home-stub" />' } }],
  })
  await router.push('/')
  await router.isReady()
  const w = mount(App, {
    global: { plugins: [router, i18n], stubs: STUBS },
    attachTo: document.body,
  })
  await flushPromises()
  // App.vue 的 async mounted 完成后才会注册 home-open-batch-import 监听；等待页面配置加载
  await vi.waitFor(() => {
    expect((w.vm as any).pages.length).toBeGreaterThanOrEqual(10)
  }, { timeout: 5000, interval: 20 })
  return w
}

beforeEach(() => {
  installElectronApi()
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('Fix1：批量导入覆盖层样式归属（不再跨组件借用 scoped style）', () => {
  it('共享 SCSS 拥有 fixed 遮罩 / 居中 / 限宽限高 / 内部滚动 / 44px 目标契约，并由 main.scss 全局导入', () => {
    const shared = readFileSync(resolve(ROOT, 'src/styles/components/batch-import-overlay.scss'), 'utf8')
    const mainScss = readFileSync(resolve(ROOT, 'src/main.scss'), 'utf8')
    const dialog = readFileSync(resolve(ROOT, 'src/components/BatchImportDialog.vue'), 'utf8')

    expect(shared).toMatch(/\.batch-import-overlay\s*\{/)
    expect(shared).toContain('position: fixed')
    expect(shared).toMatch(/top:\s*0;/m)
    expect(shared).toMatch(/left:\s*0;/m)
    expect(shared).toMatch(/right:\s*0;/m)
    expect(shared).toMatch(/bottom:\s*0;/m)
    expect(shared).toMatch(/z-index:/)
    expect(shared).toContain('background: rgba(0, 0, 0, 0.5)')

    expect(shared).toMatch(/\.batch-import-content\s*\{/)
    expect(shared).toMatch(/width:\s*min\(92vw,\s*680px\)/)
    expect(shared).toMatch(/max-height:\s*min\(85vh,\s*720px\)/)
    expect(shared).toContain('overflow: hidden')

    expect(shared).toMatch(/\.batch-import__body\s*\{/)
    expect(shared).toContain('overflow-y: auto')
    expect(shared).toContain('min-height: 0')
    expect(shared).toContain('flex: 1')

    expect(shared).toMatch(/\.target-page-item\s*\{/)
    expect(shared).toContain('min-height: 44px')
    expect(shared).toMatch(/\.target-page-list\s*\{/)
    expect(shared).toContain('overflow-y: auto')

    expect(shared).toMatch(/\.batch-import__close-btn\s*\{/)
    expect(shared).toMatch(/width:\s*44px/)
    expect(shared).toMatch(/height:\s*44px/)

    expect(mainScss).toContain("@import './styles/components/batch-import-overlay'")

    const scopedBlock = dialog.slice(dialog.indexOf('<style'), dialog.indexOf('</style>'))
    expect(scopedBlock).toContain('<style scoped')
    expect(scopedBlock).not.toContain('.batch-import-overlay')
    expect(scopedBlock).not.toContain('.batch-import-content')
    expect(scopedBlock).not.toContain('.batch-import__body')
    expect(scopedBlock).not.toContain('.target-page-item')
  })
})

describe('Fix1：批量导入目标选择覆盖层行为（真实 App.vue + coordinator）', () => {
  it('打开后覆盖层渲染并聚焦对话框；ESC / 遮罩 / 关闭按钮均真实关闭', async () => {
    const w = await mountApp()
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(w.find('.batch-import-overlay').exists()).toBe(true)
    }, { timeout: 3000, interval: 20 })
    const overlay = w.find('.batch-import-overlay')
    expect(overlay.exists()).toBe(true)
    const content = w.find('.batch-import-content')
    expect(content.exists()).toBe(true)
    expect(content.attributes('role')).toBe('dialog')
    expect(content.attributes('aria-modal')).toBe('true')
    expect(content.attributes('tabindex')).toBe('-1')
    expect(w.findAll('.target-page-item').length).toBeGreaterThan(0)

    await flushPromises()
    expect(document.activeElement === content.element).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)

    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    await w.find('.batch-import-overlay').trigger('mousedown')
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)

    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    w.unmount()
  })
})