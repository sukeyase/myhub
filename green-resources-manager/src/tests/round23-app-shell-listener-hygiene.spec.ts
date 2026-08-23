/**
 * 第23阶段 B2 — App 壳层窗口监听稳定引用与对称清理（生命周期契约）。
 *
 * 覆盖（对应任务要求 1～6 + 设计 §8.6）：
 *  1. 主窗口挂载后 6 个 window 事件 + onSafetyKeyTriggered 均以稳定引用/退订句柄注册
 *     （行为断言 + 源码静态断言：无这 7 个事件名的内联箭头注册，plugin-show-custom-view
 *      转为实例字段）；
 *  2. beforeUnmount 对 6 个 window 监听各精确 removeEventListener 一次（同一引用）；
 *     onSafetyKeyTriggered 退订函数恰调用一次并置 null；不使用 removeAllListeners；
 *  3. 卸载后再 dispatch 上述事件：App 状态（customAppTitle/customAppSubtitle/
 *     backgroundImagePath/pluginView/safetyKeyEnabled/pages）不再变化；
 *  4. folder-window 路径不注册 D～K 七项，但注册 appearance-changed（其注册在提前返回之前）；
 *  5. 挂载/卸载循环两次：无重复注册（每次挂载恰注册一次；dispatch 一次状态只变化一次）；
 *  6. 不误删其他订阅者：App 卸载只移除自身监听，外部 window 订阅者与外部 IPC 订阅者不受影响；
 *  7. 真实 preload 返回的退订函数可被安全调用（幂等，重复调用不抛错）。
 *
 * 全部只访问 mock electronAPI / 内存路由 / 内存，不访问真实 SaveData。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type RouteRecordRaw, type Router } from 'vue-router'
import type { Component, ComponentPublicInstance } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig } from '../types/page'

// ============================================================================
// 真实 preload 加载（Module._load 拦截；与 preload-contract.spec.ts 同款模式，
// 但只用于验证「真实 preload 返回的退订函数可被安全调用」，不修改任何生产文件）
// ============================================================================
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Module = require('module')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const origLoad = Module._load

interface RealSafetyKeyApi {
  onSafetyKeyTriggered: (callback: () => void) => () => void
}

function mockElectronForRealPreload() {
  const invoke = vi.fn()
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  let api: RealSafetyKeyApi | null = null
  Module._load = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld: (_key: string, exposed: RealSafetyKeyApi) => { api = exposed },
        },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    }
    return origLoad(request, parent, isMain)
  }
  return {
    invoke,
    on,
    removeListener,
    removeAllListeners,
    getApi: (): RealSafetyKeyApi => { if (!api) throw new Error('api not exposed'); return api },
  }
}

function restorePreloadLoad() { Module._load = origLoad }

function loadRealPreload(p: string) {
  delete require.cache[require.resolve(p)]
  return require(p)
}

// ============================================================================
// 真实 App.vue 挂载（typed mock electronAPI + 内存路由 + 内存 SaveManager）
// ============================================================================
const STUBS: Record<string, Component> = {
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

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>

function makeReadJsonFile(): ReadJsonFileFn {
  return async (filePath: string) => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const root = process.cwd()
    const exact = path.resolve(root, filePath)
    if (fs.existsSync(exact)) return { success: true, data: JSON.parse(fs.readFileSync(exact, 'utf8')) }
    const base = path.basename(filePath)
    const dir = path.dirname(filePath)
    const absDir = path.resolve(root, dir)
    if (fs.existsSync(absDir)) {
      const hit = fs.readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) return { success: true, data: JSON.parse(fs.readFileSync(path.resolve(absDir, hit), 'utf8')) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

interface ElectronApiMock {
  sqliteSaveSettings: (settings: unknown) => Promise<{ ok: boolean }>
  sqliteGetSettings: () => Promise<{ ok: boolean; settings?: { theme?: string } }>
  sqliteGetUser: () => Promise<{ ok: boolean; user?: { name?: string } }>
  getAppVersion: () => Promise<string>
  ensureDirectory: (dirPath: string) => Promise<{ success: boolean }>
  readJsonFile: ReadJsonFileFn
  writeJsonFile: (filePath: string, data: unknown) => Promise<{ success: boolean }>
  listFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[] }>
  deleteFile: (filePath: string) => Promise<{ success: boolean }>
  deleteDirectory: (dirPath: string) => Promise<{ success: boolean }>
  getFileUrl: (filePath: string) => Promise<{ success: boolean; url?: string }>
  readFileAsDataUrl: (filePath: string) => Promise<string | null>
  checkFileExists: (filePath: string) => Promise<{ success: boolean; exists?: boolean }>
  getFileStats: (filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>
  tabGetAll: () => Promise<{ success: boolean; tabs: Array<{ id: string; isHome: boolean }>; activeTabId: string }>
  onAppZoomChanged: (callback: (data: { zoomLevel: number }) => void) => () => void
  onSafetyKeyTriggered: (callback: () => void) => () => void
  setSafetyKey: (enabled: boolean, url: string) => Promise<{ success: boolean }>
  getSafetyKeyStatus: () => Promise<{ enabled: boolean }>
  checkWinRARInstalled: () => Promise<{ success: boolean; installed: boolean; path?: string | null; executable?: string | null }>
  getDiskTypeByPath: (drivePath: string) => Promise<{ success: boolean; type: string }>
  setAutoLaunch: (enabled: boolean) => Promise<{ success: boolean }>
  getAutoLaunchStatus: () => Promise<{ enabled: boolean }>
  getMinimizeToTrayStatus: () => Promise<{ enabled: boolean }>
  setMinimizeToTray: (enabled: boolean) => Promise<{ success: boolean }>
  setDisguiseMode: (enabled: boolean) => Promise<{ success: boolean }>
  getDisguiseModeStatus: () => Promise<{ enabled: boolean }>
  getScreenshotSettings: () => Promise<{ success: boolean; settings: unknown }>
  setScreenshotSettings: (settings: unknown) => Promise<{ success: boolean }>
  setShowWindowShortcut: (enabled: boolean) => Promise<{ success: boolean }>
  getShowWindowShortcutStatus: () => Promise<{ enabled: boolean }>
  selectDirectory: () => Promise<{ success: boolean }>
  selectFile: () => Promise<{ success: boolean }>
  selectFileWithExtensions: () => Promise<{ success: boolean }>
  openFolder: (dirPath: string) => Promise<{ success: boolean }>
  openExternal: (url: string) => Promise<unknown>
  copyDirectory: () => Promise<{ success: boolean }>
  getDisplays: () => Promise<unknown[]>
  getLogicalDrives: () => Promise<unknown[]>
  getLogicalDrivesInfo: () => Promise<{ success: boolean; drives: unknown[] }>
  getDiskInfo: () => Promise<{ success: boolean; disks: unknown[] }>
  themePackagesList: () => Promise<{ ok: boolean; themes: unknown[] }>
  themePackagesGet: () => Promise<{ ok: boolean; error?: string }>
  setLanguage: (lang: string) => void
  getLanguage: () => string
  isMaximized: () => Promise<boolean>
  onDisplayChange: (callback: () => void) => void
  removeDisplayChangeListener: () => void
  platform: string
  categoryList: () => Promise<{ ok: boolean; data?: { categories: unknown[] } }>
  onCategoriesChanged: (callback: () => void) => () => void
  selectFolder: () => Promise<{ success: boolean; path?: string }>
  scanImportCandidates: () => Promise<{ success: boolean; candidates: unknown[]; warnings: unknown[] }>
  createStorageBinding: (filePath: string) => Promise<{ success: boolean; data: { binding: { id: string } } }>
  rebindStorage: () => Promise<{ success: boolean }>
  recommendQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; disabled: boolean; warnings: unknown[] } }>
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data: unknown[] }>
  searchQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; nextCursor: null; facets: unknown[]; warnings: unknown[] } }>
  mediaGroupList: () => Promise<{ ok: boolean; data: unknown[] }>
  openFileFolder: (filePath: string) => Promise<{ success: boolean }>
  openFolderWindow: () => Promise<{ ok: boolean }>
  mediaGroupGet: () => Promise<{ ok: boolean; data: null }>
  resolveResourcePath: () => Promise<{ success: boolean; status: string; resolvedPath: string; binding: null }>
  launchGame: () => Promise<{ success: boolean }>
  favoritesList: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; truncated: boolean; skippedOrphans: number; skippedInvalidRows: number; skippedPageIds: string[] } }>
  favoritesToggle: () => Promise<{ ok: boolean }>
  onFavoritesChanged: (callback: () => void) => () => void
  categoryResourceCounts: () => Promise<{ ok: boolean; data: { counts: unknown } }>
  categoryUpdate: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryReorder: () => Promise<{ ok: boolean; data: { categories: unknown[] } }>
  categoryResetSystem: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryDelete: () => Promise<{ ok: boolean; data: { removedMembers: number; removedPending: number } }>
  categoryGet: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryMembersHydrate: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; nextCursor: null; skippedOrphans: number; limit: number } }>
  categoryMembersApply: () => Promise<{ ok: boolean; data: unknown }>
  sqliteGetAllTablesData: () => Promise<{ ok: boolean; tables: unknown[] }>
}

// 安全键退订句柄登记表：每次 onSafetyKeyTriggered 订阅返回一个新的 vi.fn()，
// 供「恰调用一次 / 不误删其他订阅者」断言使用。
const safetyKeyOffs: Array<() => void> = []

function installElectronApi(): ElectronApiMock {
  const api: ElectronApiMock = {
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
    onSafetyKeyTriggered: vi.fn((_cb: () => void) => {
      const off = vi.fn(() => {})
      safetyKeyOffs.push(off)
      return off
    }),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: true }),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: true, type: 'local' }),
    setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
    getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
    setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
    getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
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
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/game/g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [] }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

const APP_NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
  'database', 'messages', 'help', 'changelog', 'users', 'settings',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

// 本轮治理的 6 个 window 事件（D～I 项；K 项为 onSafetyKeyTriggered IPC）
const WINDOW_EVENTS = [
  'plugin-show-custom-view',
  'custom-app-title-changed',
  'custom-app-subtitle-changed',
  'background-image-changed',
  'safety-key-changed',
  'custom-pages-updated',
] as const

interface ListenerHygieneVm {
  pages: PageConfig[]
  isLoading: boolean
  customAppTitle: string
  customAppSubtitle: string
  backgroundImagePath: string
  backgroundImageUrl: string
  pluginView: { visible: boolean; title: string; content: string }
  safetyKeyEnabled: boolean
  theme: string
  _pluginShowCustomViewHandler: ((event: CustomEvent) => void) | null
  _customAppTitleChangedHandler: ((event: CustomEvent) => void) | null
  _customAppSubtitleChangedHandler: ((event: CustomEvent) => void) | null
  _backgroundImageChangedHandler: ((event: CustomEvent) => void) | null
  _safetyKeyChangedHandler: ((event: CustomEvent) => void) | null
  _customPagesUpdatedHandler: (() => void) | null
  _safetyKeyTriggeredUnsubscribe: (() => void) | null
  _appearanceChangedHandler: ((event: CustomEvent) => void) | null
  _homeOpenBatchImportHandler: (() => void) | null
  handlePluginNavigationUpdate: (() => void) | null
  batchImportCoordinator: { state: { phase: string } }
  updatePluginNavigationItems(): void
}

interface AppMountContext {
  w: VueWrapper
  vm: ComponentPublicInstance & ListenerHygieneVm
  api: ElectronApiMock
  router: Router
}

async function mountApp(opts: { folderWindow?: boolean } = {}): Promise<AppMountContext> {
  const api = installElectronApi()
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const co = await import('../composables/useBatchImportCoordinator')
  co.__resetCoordinatorForTest()

  setLanguage('zh-CN')

  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home' })
  vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  const routes: RouteRecordRaw[] = APP_NAV_NAMES.map((name) => ({
    path: name === 'home' ? '/' : '/' + name,
    name,
    component: { template: '<div class="stub-page" />' },
    props: true,
  }))
  if (opts.folderWindow) {
    routes.push({ path: '/folder-window', name: 'folder-window', component: { template: '<div class="stub-page" />' }, meta: { isFolderWindow: true } })
  }
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push({ name: opts.folderWindow ? 'folder-window' : 'home' })
  await router.isReady()

  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, {
    global: { plugins: [pinia, router, i18n], stubs: STUBS },
    attachTo: document.body,
  })
  await flushPromises()
  const vm = w.vm as ComponentPublicInstance & ListenerHygieneVm
  if (opts.folderWindow) {
    await vi.waitFor(() => { expect(vm.isLoading).toBe(false) }, { timeout: 5000, interval: 20 })
  } else {
    await vi.waitFor(() => {
      expect(vm.pages.length).toBeGreaterThanOrEqual(10)
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
  }
  return { w, vm, api, router }
}

function addCallsFor(spy: ReturnType<typeof vi.spyOn>, event: string) {
  return spy.mock.calls.filter((c) => c[0] === event)
}

function removeCallsFor(spy: ReturnType<typeof vi.spyOn>, event: string) {
  return spy.mock.calls.filter((c) => c[0] === event)
}

beforeEach(() => {
  document.body.innerHTML = ''
  safetyKeyOffs.length = 0
})

afterEach(() => {
  delete window.electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  restorePreloadLoad()
})

// ============================================================================
// 1. 主窗口挂载：6 个 window 事件 + onSafetyKeyTriggered 各注册一次（稳定引用）
// ============================================================================
describe('主窗口挂载：7 项均以稳定引用/退订句柄注册（行为 + 静态）', () => {
  it('mount 后 6 个 window 事件各 addEventListener 恰一次，且监听器 === vm 稳定字段引用', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const { w, vm } = await mountApp()

    for (const ev of WINDOW_EVENTS) {
      const adds = addCallsFor(addSpy, ev)
      expect(adds.length).toBe(1)
    }
    // 注册使用的就是实例字段本身（同一引用）
    expect(addCallsFor(addSpy, 'plugin-show-custom-view')[0][1]).toBe(vm._pluginShowCustomViewHandler)
    expect(addCallsFor(addSpy, 'custom-app-title-changed')[0][1]).toBe(vm._customAppTitleChangedHandler)
    expect(addCallsFor(addSpy, 'custom-app-subtitle-changed')[0][1]).toBe(vm._customAppSubtitleChangedHandler)
    expect(addCallsFor(addSpy, 'background-image-changed')[0][1]).toBe(vm._backgroundImageChangedHandler)
    expect(addCallsFor(addSpy, 'safety-key-changed')[0][1]).toBe(vm._safetyKeyChangedHandler)
    expect(addCallsFor(addSpy, 'custom-pages-updated')[0][1]).toBe(vm._customPagesUpdatedHandler)

    // onSafetyKeyTriggered：恰一次，返回的退订函数被保存
    w.unmount()
  })

  it('onSafetyKeyTriggered 恰订阅一次，返回值是函数并被保存到 _safetyKeyTriggeredUnsubscribe', async () => {
    const { w, vm, api } = await mountApp()
    expect(api.onSafetyKeyTriggered).toHaveBeenCalledTimes(1)
    expect(safetyKeyOffs.length).toBe(1)
    expect(typeof safetyKeyOffs[0]).toBe('function')
    expect(vm._safetyKeyTriggeredUnsubscribe).toBe(safetyKeyOffs[0])
    w.unmount()
  })

  it('源码静态断言：7 个事件名无内联箭头注册，plugin-show-custom-view 转为实例字段；无 removeAllListeners', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    for (const ev of WINDOW_EVENTS) {
      expect(appSource).not.toContain("addEventListener('" + ev + "', (")
      expect(appSource).not.toContain("addEventListener('" + ev + "', async (")
    }
    expect(appSource).toContain("this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(")
    expect(appSource).toContain("this._pluginShowCustomViewHandler = (event: CustomEvent)")
    expect(appSource).toContain("this._customAppTitleChangedHandler = (event: CustomEvent)")
    expect(appSource).toContain("this._customAppSubtitleChangedHandler = (event: CustomEvent)")
    expect(appSource).toContain("this._backgroundImageChangedHandler = async (event: CustomEvent)")
    expect(appSource).toContain("this._safetyKeyChangedHandler = async (event: CustomEvent)")
    expect(appSource).toContain("this._customPagesUpdatedHandler = () =>")
    expect(appSource).toContain("this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(")
    expect(appSource).not.toContain('removeAllListeners')
    // beforeUnmount 对称清理：6 个 window 监听 + 1 个 IPC 退订
    for (const ev of WINDOW_EVENTS) {
      expect(appSource).toContain("window.removeEventListener('" + ev + "', this._")
    }
    expect(appSource).toContain('this._safetyKeyTriggeredUnsubscribe()')
  })
})

// ============================================================================
// 2. beforeUnmount：6 个 window 监听各精确 removeEventListener 一次；退订恰一次并置 null
// ============================================================================
describe('卸载对称清理：精确移除自身监听，退订恰一次并置 null', () => {
  it('unmount 对 6 个 window 事件各 removeEventListener 恰一次，且与挂载时同一引用', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { w } = await mountApp()

    w.unmount()
    await flushPromises()

    for (const ev of WINDOW_EVENTS) {
      const removes = removeCallsFor(removeSpy, ev)
      expect(removes.length).toBe(1)
      // 移除的是挂载时注册的同一处理器引用
      const added = addCallsFor(addSpy, ev)[0][1]
      expect(removes[0][1]).toBe(added)
    }
    // 不调用 removeAllListeners（window 无此语义；App.vue 源码也不含该调用）
    expect(appSourceHasRemoveAllListeners()).toBe(false)
  })

  it('unmount 后 _safetyKeyTriggeredUnsubscribe 恰调用一次并置 null；window 事件字段全部置 null', async () => {
    const { w, vm } = await mountApp()
    const off = vm._safetyKeyTriggeredUnsubscribe!
    const offSpy = safetyKeyOffs[0]

    w.unmount()
    await flushPromises()

    expect(offSpy).toHaveBeenCalledTimes(1)
    expect(off).toBe(offSpy)
    expect(vm._safetyKeyTriggeredUnsubscribe).toBeNull()
    expect(vm._pluginShowCustomViewHandler).toBeNull()
    expect(vm._customAppTitleChangedHandler).toBeNull()
    expect(vm._customAppSubtitleChangedHandler).toBeNull()
    expect(vm._backgroundImageChangedHandler).toBeNull()
    expect(vm._safetyKeyChangedHandler).toBeNull()
    expect(vm._customPagesUpdatedHandler).toBeNull()
  })

  it('卸载后再 dispatch 六个事件：App 状态不再变化', async () => {
    const { w, vm } = await mountApp()
    const before = {
      title: vm.customAppTitle,
      subtitle: vm.customAppSubtitle,
      bgPath: vm.backgroundImagePath,
      bgUrl: vm.backgroundImageUrl,
      pluginVisible: vm.pluginView.visible,
      safety: vm.safetyKeyEnabled,
      pagesLen: vm.pages.length,
    }

    w.unmount()
    await flushPromises()

    window.dispatchEvent(new CustomEvent('custom-app-title-changed', { detail: { title: 'X' } }))
    window.dispatchEvent(new CustomEvent('custom-app-subtitle-changed', { detail: { subtitle: 'Y' } }))
    window.dispatchEvent(new CustomEvent('background-image-changed', { detail: { path: 'Z:/bg.png' } }))
    window.dispatchEvent(new CustomEvent('safety-key-changed', { detail: { enabled: true, url: 'https://x' } }))
    window.dispatchEvent(new CustomEvent('plugin-show-custom-view', { detail: { title: 'P', content: 'C' } }))
    window.dispatchEvent(new CustomEvent('custom-pages-updated'))
    await flushPromises()

    expect(vm.customAppTitle).toBe(before.title)
    expect(vm.customAppSubtitle).toBe(before.subtitle)
    expect(vm.backgroundImagePath).toBe(before.bgPath)
    expect(vm.backgroundImageUrl).toBe(before.bgUrl)
    expect(vm.pluginView.visible).toBe(before.pluginVisible)
    expect(vm.safetyKeyEnabled).toBe(before.safety)
    expect(vm.pages.length).toBe(before.pagesLen)
  })
})

// ============================================================================
// 3. 挂载/卸载循环两次：无重复注册（dispatch 一次，状态只变化一次）
// ============================================================================
describe('挂载/卸载循环两次：无重复注册', () => {
  it('两次循环后各事件 add/remove 各 2 次；第二次挂载后 dispatch 一次状态只变化一次', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const c1 = await mountApp()
    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(1)
    }
    c1.w.unmount()
    await flushPromises()
    for (const ev of WINDOW_EVENTS) {
      expect(removeCallsFor(removeSpy, ev).length).toBe(1)
    }

    document.body.innerHTML = ''
    const c2 = await mountApp()
    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(2) // 仅 +1，无重复注册
    }
    // dispatch 一次 → 状态只变化一次（无残留旧监听器叠加）
    const titleBefore = c2.vm.customAppTitle
    window.dispatchEvent(new CustomEvent('custom-app-title-changed', { detail: { title: '第二次挂载' } }))
    await flushPromises()
    expect(c2.vm.customAppTitle).toBe('第二次挂载')
    expect(c2.vm.customAppTitle).not.toBe(titleBefore)

    c2.w.unmount()
    await flushPromises()
    for (const ev of WINDOW_EVENTS) {
      expect(removeCallsFor(removeSpy, ev).length).toBe(2)
    }
    // 全部卸载后再 dispatch：状态不再变化
    window.dispatchEvent(new CustomEvent('custom-app-title-changed', { detail: { title: '卸载后' } }))
    await flushPromises()
    expect(c2.vm.customAppTitle).toBe('第二次挂载')
  })
})

// ============================================================================
// 4. 不误删其他订阅者
// ============================================================================
describe('不误删其他订阅者', () => {
  it('App 卸载只移除自身 window 监听；外部订阅者仍收到事件', async () => {
    const external = vi.fn()
    window.addEventListener('custom-app-title-changed', external)

    const { w, vm } = await mountApp()
    w.unmount()
    await flushPromises()

    window.dispatchEvent(new CustomEvent('custom-app-title-changed', { detail: { title: '外部' } }))
    expect(external).toHaveBeenCalledTimes(1)
    expect(vm.customAppTitle).not.toBe('外部')
  })

  it('App 卸载只退订自身安全键订阅；外部 IPC 订阅者不受影响', async () => {
    const { w, vm, api } = await mountApp()
    // 外部订阅者（第二个 onSafetyKeyTriggered 调用）
    const externalCb = vi.fn()
    const externalOff = api.onSafetyKeyTriggered(externalCb)
    expect(safetyKeyOffs.length).toBe(2)

    w.unmount()
    await flushPromises()

    // App 自己的退订恰一次；外部退订未被调用
    expect(safetyKeyOffs[0]).toHaveBeenCalledTimes(1)
    expect(safetyKeyOffs[1]).not.toHaveBeenCalled()
    expect(externalOff).toBe(safetyKeyOffs[1])
    expect(vm._safetyKeyTriggeredUnsubscribe).toBeNull()
  })
})

// ============================================================================
// 5. folder-window 路径：不注册 D～K 七项，但注册 appearance-changed
// ============================================================================
describe('folder-window 路径边界', () => {
  it('folder-window 挂载：6 个 window 事件与 onSafetyKeyTriggered 均不注册；appearance-changed 注册一次', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { w, api } = await mountApp({ folderWindow: true })

    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(0)
    }
    expect(api.onSafetyKeyTriggered).not.toHaveBeenCalled()
    expect(safetyKeyOffs.length).toBe(0)
    // appearance-changed 在 folder-window 提前返回之前注册
    expect(addCallsFor(addSpy, 'appearance-changed').length).toBe(1)

    w.unmount()
    await flushPromises()
    // 卸载：appearance-changed 精确移除一次；D～K 无任何移除
    expect(removeCallsFor(removeSpy, 'appearance-changed').length).toBe(1)
    for (const ev of WINDOW_EVENTS) {
      expect(removeCallsFor(removeSpy, ev).length).toBe(0)
    }
  })
})

// ============================================================================
// 6. 既有稳定引用监听回归抽样（设计 §8.6.6）
// ============================================================================
describe('既有稳定引用监听回归抽样', () => {
  it('appearance-changed：挂载注册一次、dispatch 生效、卸载精确移除', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { w, vm } = await mountApp()

    expect(addCallsFor(addSpy, 'appearance-changed').length).toBe(1)
    window.dispatchEvent(new CustomEvent('appearance-changed', { detail: { themeId: 'dark' } }))
    await flushPromises()
    expect(vm.theme).toBe('dark')

    w.unmount()
    await flushPromises()
    expect(removeCallsFor(removeSpy, 'appearance-changed').length).toBe(1)
    expect(vm._appearanceChangedHandler).toBeNull()
  })

  it('plugin-navigation-updated / home-open-batch-import：注册与移除各一次，dispatch 行为不回归', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { w, vm } = await mountApp()

    expect(addCallsFor(addSpy, 'plugin-navigation-updated').length).toBe(1)
    expect(addCallsFor(addSpy, 'home-open-batch-import').length).toBe(1)
    // 稳定引用：注册的监听器 === vm 字段
    expect(addCallsFor(addSpy, 'plugin-navigation-updated')[0][1]).toBe(vm.handlePluginNavigationUpdate)
    expect(addCallsFor(addSpy, 'home-open-batch-import')[0][1]).toBe(vm._homeOpenBatchImportHandler)

    // plugin-navigation-updated dispatch 不抛错（行为不回归）
    expect(() => { window.dispatchEvent(new CustomEvent('plugin-navigation-updated')) }).not.toThrow()
    await flushPromises()

    // home-open-batch-import 打开目标选择（行为不回归）
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })

    w.unmount()
    await flushPromises()
    expect(removeCallsFor(removeSpy, 'plugin-navigation-updated').length).toBe(1)
    expect(removeCallsFor(removeSpy, 'home-open-batch-import').length).toBe(1)
    expect(vm._homeOpenBatchImportHandler).toBeNull()
  })

  it('ESC（document keydown）：注册与移除各一次，行为不回归', async () => {
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const { w, vm } = await mountApp()

    expect(addCallsFor(addSpy, 'keydown').length).toBe(1)

    w.unmount()
    await flushPromises()
    expect(removeCallsFor(removeSpy, 'keydown').length).toBe(1)
    // Round 23A-17：ESC 处理器唯一所有权已迁入 GlobalBatchImportHost（App.vue 不再持有该字段）
    expect('_batchImportEscHandler' in vm).toBe(false)
  })
})

// ============================================================================
// 7. 真实 preload 返回的退订函数可被安全调用
// ============================================================================
describe('真实 preload 返回的退订函数可被安全调用', () => {
  it('electron/preload 的 onSafetyKeyTriggered 返回真实退订函数，重复调用安全（幂等、不抛错）', () => {
    const { on, removeListener, removeAllListeners, getApi } = mockElectronForRealPreload()
    loadRealPreload('../../electron/preload')
    const api = getApi()
    const cb = vi.fn()
    const off = api.onSafetyKeyTriggered(cb)

    expect(typeof off).toBe('function')
    // 触发包装函数：回调恰一次，无多余参数
    const wrapper = on.mock.calls.find((c) => c[0] === 'safety-key-triggered')?.[1]
    if (typeof wrapper !== 'function') throw new Error('missing safety-key wrapper')
    ;(wrapper as (...args: unknown[]) => void)({}, 'unexpected')
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0].length).toBe(0)

    // 退订函数可被安全调用（App.beforeUnmount 会调用它）：重复调用不抛错
    expect(() => off()).not.toThrow()
    expect(removeListener).toHaveBeenCalledWith('safety-key-triggered', wrapper)
    expect(() => off()).not.toThrow()
    expect(removeAllListeners).not.toHaveBeenCalled()
  })

  it('public/preload 的 onSafetyKeyTriggered 同样返回可安全调用的退订函数', () => {
    const { on, removeListener, getApi } = mockElectronForRealPreload()
    loadRealPreload('../../public/preload')
    const api = getApi()
    const off = api.onSafetyKeyTriggered(() => {})

    expect(typeof off).toBe('function')
    const wrapper = on.mock.calls.find((c) => c[0] === 'safety-key-triggered')?.[1]
    expect(() => off()).not.toThrow()
    expect(removeListener).toHaveBeenCalledWith('safety-key-triggered', wrapper)
  })
})

// ---- 辅助 ----
function appSourceHasRemoveAllListeners(): boolean {
  const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  return appSource.includes('removeAllListeners')
}
