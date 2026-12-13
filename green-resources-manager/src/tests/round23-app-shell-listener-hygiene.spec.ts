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
 * 全部只访问 mock electronAPI / 内存路由 / 显式内存 JSON fixture，不访问真实 SaveData 或其他磁盘 JSON。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type RouteRecordRaw, type Router } from 'vue-router'
import type { App as VueApp, Component } from 'vue'
import type { Pinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig as LoaderPageConfig } from '../configs/pages/PageConfigLoader'
import type { PageConfig } from '../types/page'
import type { TabKind, WorkspaceTab, WorkspaceTabProjection, WorkspaceTabStateSnapshot } from '../types/workspace-tab'

// ============================================================================
// 真实 preload 加载（Module._load 拦截；与 preload-contract.spec.ts 同款模式，
// 但只用于验证「真实 preload 返回的退订函数可被安全调用」，不修改任何生产文件）
// ============================================================================
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Module = require('module')

interface RealSafetyKeyApi {
  onSafetyKeyTriggered: (callback: () => void) => () => void
}

function mockElectronForRealPreload() {
  const invoke = vi.fn()
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  let api: RealSafetyKeyApi | null = null
  const previousLoad = Module._load
  const ownedLoad = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld: (_key: string, exposed: RealSafetyKeyApi) => { api = exposed },
        },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    }
    return previousLoad(request, parent, isMain)
  }
  registerOwnedCleanup('Module._load preload stub', () => {
    if (Module._load !== ownedLoad) throw new Error('Module._load changed while the preload fixture owned it')
    Module._load = previousLoad
  })
  Module._load = ownedLoad
  return {
    invoke,
    on,
    removeListener,
    removeAllListeners,
    getApi: (): RealSafetyKeyApi => { if (!api) throw new Error('api not exposed'); return api },
  }
}

const PRELOAD_SOURCE = resolve(__dirname, '../../electron/preload.js')

function loadRealPreload() {
  const resolvedPath = require.resolve(PRELOAD_SOURCE)
  const previousModule = require.cache[resolvedPath]
  registerOwnedCleanup('require.cache electron preload', () => {
    if (previousModule) require.cache[resolvedPath] = previousModule
    else delete require.cache[resolvedPath]
  })
  delete require.cache[resolvedPath]
  return require(resolvedPath)
}

// ============================================================================
// 真实 App.vue 挂载（typed mock electronAPI + 内存路由 + 内存 SaveManager）
// ============================================================================
const STUBS: Record<string, Component> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FilterSidebar: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub" />' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
  BatchImportDialog: { template: '<div class="stub" />' },
}

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>

type TabGetAllResponse = { success: boolean } & WorkspaceTabProjection

const APP_JSON_FIXTURES = new Map<string, () => unknown>([
  ['game/games.json', () => ({ games: [] })],
  ['software/software.json', () => ({ software: [] })],
  ['image/images.json', () => ({ images: [] })],
  ['singleimage/singleimage.json', () => ({ singleImage: [] })],
  ['video/videos.json', () => ({ videos: [] })],
  ['animeseries/animeseries.json', () => ({ animeSeries: [] })],
  ['audio/audios.json', () => ({ audios: [] })],
  ['website/websites.json', () => ({ websites: [] })],
  ['novel/novels.json', () => ({ novels: [] })],
  ['settings/collections.json', () => ({ collections: [] })],
  ['settings/settings.json', () => ({ settings: {} })],
])

interface OwnedPageSeed {
  fileName: string
  id: string
  name: string
  icon: string
  resourceTypes: readonly string[]
}

const OWNED_PAGE_SEEDS: readonly OwnedPageSeed[] = [
  { fileName: 'singleImagePage.json', id: 'single-image', name: '合成单图', icon: 'icon:single-image', resourceTypes: ['SingleImage'] },
  { fileName: 'websitePage.json', id: 'websites', name: '合成网站', icon: 'icon:website', resourceTypes: ['Website'] },
  { fileName: 'imagePage.json', id: 'images', name: '合成图片', icon: 'icon:image', resourceTypes: ['Image', 'Manga'] },
  { fileName: 'softwarePage.json', id: 'software', name: '合成软件', icon: 'icon:software', resourceTypes: ['Software'] },
  { fileName: 'gamePage.json', id: 'games', name: '合成游戏', icon: 'icon:game', resourceTypes: ['Game'] },
  { fileName: 'videoPage.json', id: 'videos', name: '合成视频', icon: 'icon:video', resourceTypes: ['Video'] },
  { fileName: 'animePage.json', id: 'anime-series', name: '合成番剧', icon: 'icon:anime', resourceTypes: ['Anime'] },
  { fileName: 'novelPage.json', id: 'novels', name: '合成小说', icon: 'icon:novel', resourceTypes: ['Novel'] },
  { fileName: 'audioPage.json', id: 'audio', name: '合成音频', icon: 'icon:audio', resourceTypes: ['Audio'] },
  { fileName: 'otherPage.json', id: 'other', name: '合成其他', icon: 'icon:other', resourceTypes: ['Other'] },
]

function makeLoaderPageConfig(seed: OwnedPageSeed): LoaderPageConfig {
  return {
    id: seed.id,
    name: seed.name,
    icon: seed.icon,
    description: 'Owned in-memory page fixture',
    settingsKey: seed.id,
    defaultPageSize: 20,
    resourceTypes: [...seed.resourceTypes],
    displayLayoutConfig: { minWidth: 80, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' }],
    emptyStateConfig: {
      icon: seed.icon,
      title: '合成空状态',
      description: 'Owned in-memory page fixture',
      buttonText: '合成操作',
      buttonAction: 'showAddDialog',
    },
    toolbarConfig: { items: [] },
    dialogConfig: {
      addTitle: '合成新增',
      editTitle: '合成编辑',
      addButtonText: '合成新增',
      editButtonText: '合成保存',
    },
    filterConfig: [],
  }
}

const APP_PAGE_JSON_FIXTURES = new Map<string, () => unknown>([
  ['configs/pages/pageOrder.json', () => OWNED_PAGE_SEEDS.map((seed, index) => ({
    fileName: seed.fileName,
    order: index + 1,
    isDefault: true,
    isHidden: false,
  }))],
])

for (const seed of OWNED_PAGE_SEEDS) {
  APP_PAGE_JSON_FIXTURES.set('configs/pages/' + seed.fileName, () => makeLoaderPageConfig(seed))
}

function makeReadJsonFile(): ReadJsonFileFn {
  return async (filePath: string) => {
    const pageFixture = APP_PAGE_JSON_FIXTURES.get(filePath)
    if (pageFixture) return { success: true, data: pageFixture() }
    const segments = filePath.replace(/\\/g, '/').split('/').filter(Boolean)
    const key = segments.slice(-2).join('/').toLowerCase()
    if (!APP_JSON_FIXTURES.has(key)) return { success: false, error: 'not-in-owned-app-fixture:' + filePath }
    return { success: true, data: APP_JSON_FIXTURES.get(key)?.() }
  }
}

function makeWorkspaceTabState(): WorkspaceTabStateSnapshot {
  return {
    selectionId: null,
    selectedIds: [],
    searchQuery: '',
    sortBy: 'name',
    pageIndex: 0,
    expandedFolderIds: [],
    scrollTop: 0,
    detail: { open: false, resourceId: null, pageIndex: 0 },
  }
}

function makeWorkspaceTab(id: string, kind: TabKind, title: string, isHome = kind === 'home'): WorkspaceTab {
  return {
    id,
    kind,
    title,
    isHome,
    initialFolderKey: null,
    currentRouteKey: null,
    pendingRouteKey: null,
    route: null,
    url: null,
    state: makeWorkspaceTabState(),
  }
}

function makeWorkspaceTabProjection(
  revision: number,
  activeTabId: string,
  activeSurfaceStatus: WorkspaceTabProjection['activeSurfaceStatus'],
  tabs: readonly WorkspaceTab[],
): WorkspaceTabProjection {
  return { revision, opId: revision, activeTabId, pendingTabId: null, activeSurfaceStatus, tabs }
}

function makeTabGetAllResponse(projection: WorkspaceTabProjection, success = true): TabGetAllResponse {
  return { success, ...projection }
}

interface ElectronApiMock {
  sqliteSaveSettings: (settings: unknown) => Promise<{ ok: boolean }>
  sqliteGetSettings: () => Promise<{ ok: boolean; settings?: { theme?: string; backgroundImagePath?: string } }>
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
  tabGetAll: () => Promise<TabGetAllResponse>
  onTabStateChanged: (callback: (payload: WorkspaceTabProjection) => void) => () => void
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
const tabProjectionOffs: Array<() => void> = []
const tabProjectionCallbacks: Array<(payload: WorkspaceTabProjection) => void> = []
let tabGetAllOverride: ElectronApiMock['tabGetAll'] | null = null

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
    tabGetAll: tabGetAllOverride || vi.fn().mockResolvedValue(makeTabGetAllResponse(makeWorkspaceTabProjection(0, 'home-tab', 'confirmed', [makeWorkspaceTab('home-tab', 'home', '主页')]))),
    onTabStateChanged: vi.fn((callback: (payload: WorkspaceTabProjection) => void) => { tabProjectionCallbacks.push(callback); const off = vi.fn(() => {}); tabProjectionOffs.push(off); return off }),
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

// Public plugin view remains a DOM boundary; private app signals use rendererEventBus.
const WINDOW_EVENTS = [
  'plugin-show-custom-view',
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
  _safetyKeyTriggeredUnsubscribe: (() => void) | null
  rendererEventUnsubscribers: Array<() => void>
  _sidebarEscapeHandler: ((event: KeyboardEvent) => void) | null
  handlePluginNavigationUpdate: (() => void) | null
  activeTabIsHome: boolean
  hasTabs: boolean
  tabProjection: WorkspaceTabProjection
  batchImportCoordinator: { state: { phase: string } }
  updatePluginNavigationItems(): void
}

function appVmForTest(wrapper: VueWrapper): ListenerHygieneVm {
  // This suite verifies private listener cleanup fields on the mounted App instance.
  return wrapper.vm as unknown as ListenerHygieneVm
}

interface AppMountContext {
  w: VueWrapper
  vm: ListenerHygieneVm
  api: ElectronApiMock
  router: Router
  rendererEventBus: typeof import('../services/rendererEventBus')
  owned: OwnedAppMount
}

interface OwnedAppMount {
  host: HTMLDivElement
  app: VueApp | null
  w: VueWrapper | null
  apiDescriptorBeforeMount: PropertyDescriptor | undefined
  spyStartIndex: number
  pinia: Pinia | null
  piniaModule: typeof import('pinia') | null
  previousPiniaModule: typeof import('pinia') | null
  previousActivePinia: Pinia | undefined
  localeModule: typeof import('../locales') | null
  previousLocaleModule: typeof import('../locales') | null
  languageBeforeMount: string
  htmlAttributes: AttributeSnapshot
  bodyAttributes: AttributeSnapshot
  localStorage: StorageSnapshot
  sessionStorage: StorageSnapshot
  disposing: boolean
  disposed: boolean
}

interface OwnedSpyRestorer {
  label: string
  restore: () => void
}

interface OwnedCleanupEntry {
  label: string
  cleanup: () => void | Promise<void>
  done: boolean
}

interface FixtureFailure {
  label: string
  error: unknown
}

type AttributeSnapshot = ReadonlyArray<readonly [string, string]>
type StorageSnapshot = ReadonlyArray<readonly [string, string]>

interface FixtureBaseline {
  electronApiDescriptor: PropertyDescriptor | undefined
  htmlAttributes: AttributeSnapshot
  bodyAttributes: AttributeSnapshot
  localStorage: StorageSnapshot
  sessionStorage: StorageSnapshot
  piniaModule: typeof import('pinia')
  activePinia: Pinia | undefined
  localeModule: typeof import('../locales')
  language: string
}

interface OwnedDeferredResource {
  label: string
  settleAndDrain: () => Promise<void>
}

const ownedAppMounts = new Set<OwnedAppMount>()
const ownedSpyRestorers: OwnedSpyRestorer[] = []
const ownedCleanupEntries: OwnedCleanupEntry[] = []
const ownedDeferredResources = new Set<OwnedDeferredResource>()
const disposedAppWrappers = new WeakSet<VueWrapper>()
let fixtureBaseline: FixtureBaseline | null = null
let activePiniaModule: typeof import('pinia') | null = null
let activeLocaleModule: typeof import('../locales') | null = null

function rememberFailure(failures: FixtureFailure[], label: string, error: unknown): void {
  failures.push({ label, error })
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack || error.message
  return String(error)
}

function throwFixtureFailures(failures: FixtureFailure[]): void {
  if (failures.length === 0) return
  const details = failures.map((failure, index) => `[${index + 1}] ${failure.label}\n${describeError(failure.error)}`)
  throw new Error(details.join('\n'))
}

async function attemptCleanup(
  failures: FixtureFailure[],
  label: string,
  cleanup: () => void | Promise<void>,
): Promise<void> {
  try {
    await cleanup()
  } catch (error) {
    rememberFailure(failures, label, error)
  }
}

function registerOwnedCleanup(label: string, cleanup: () => void | Promise<void>): void {
  ownedCleanupEntries.push({ label, cleanup, done: false })
}

function ownSpyOn<T extends { mockRestore(): void }>(spy: T, label = 'Vitest spy'): T {
  ownedSpyRestorers.push({ label, restore: () => spy.mockRestore() })
  return spy
}

function restoreElectronApi(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(window, 'electronAPI', descriptor)
  else if (!Reflect.deleteProperty(window, 'electronAPI')) throw new Error('could not remove owned window.electronAPI property')
}

function captureAttributes(element: Element): AttributeSnapshot {
  return Array.from(element.attributes, attribute => [attribute.name, attribute.value] as const)
}

async function restoreAttributes(
  element: Element,
  snapshot: AttributeSnapshot,
  label: string,
  failures: FixtureFailure[],
): Promise<void> {
  const expected = new Map(snapshot)
  let currentAttributes: Attr[] = []
  try {
    currentAttributes = Array.from(element.attributes)
  } catch (error) {
    rememberFailure(failures, `${label} enumerate attributes`, error)
  }
  for (const attribute of currentAttributes) {
    if (!expected.has(attribute.name)) {
      await attemptCleanup(failures, `${label} remove attribute ${attribute.name}`, () => element.removeAttribute(attribute.name))
    }
  }
  for (const [name, value] of snapshot) {
    let currentValue: string | null
    try {
      currentValue = element.getAttribute(name)
    } catch (error) {
      rememberFailure(failures, `${label} read attribute ${name}`, error)
      continue
    }
    if (currentValue !== value) {
      await attemptCleanup(failures, `${label} restore attribute ${name}`, () => element.setAttribute(name, value))
    }
  }
}

function captureStorage(storage: Storage): StorageSnapshot {
  const entries: Array<readonly [string, string]> = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key === null) continue
    const value = storage.getItem(key)
    if (value !== null) entries.push([key, value])
  }
  return entries
}

async function restoreStorage(
  storage: Storage,
  snapshot: StorageSnapshot,
  label: string,
  failures: FixtureFailure[],
): Promise<void> {
  const expected = new Map(snapshot)
  const currentKeys: string[] = []
  let currentLength = 0
  try {
    currentLength = storage.length
  } catch (error) {
    rememberFailure(failures, `${label} read key count`, error)
  }
  for (let index = 0; index < currentLength; index += 1) {
    try {
      const key = storage.key(index)
      if (key !== null) currentKeys.push(key)
    } catch (error) {
      rememberFailure(failures, `${label} read key at index ${index}`, error)
    }
  }
  for (const key of currentKeys) {
    if (!expected.has(key)) {
      await attemptCleanup(failures, `${label} remove key ${key}`, () => storage.removeItem(key))
    }
  }
  for (const [key, value] of snapshot) {
    let currentValue: string | null
    try {
      currentValue = storage.getItem(key)
    } catch (error) {
      rememberFailure(failures, `${label} read key ${key}`, error)
      continue
    }
    if (currentValue !== value) {
      await attemptCleanup(failures, `${label} restore key ${key}`, () => storage.setItem(key, value))
    }
  }
}

async function beginAppMountFixtureTest(): Promise<void> {
  if (fixtureBaseline || ownedAppMounts.size > 0 || ownedSpyRestorers.length > 0 || ownedCleanupEntries.length > 0 || ownedDeferredResources.size > 0) {
    throw new Error('Owned App fixture resources were not released by the previous test')
  }
  const [piniaModule, localeModule] = await Promise.all([import('pinia'), import('../locales')])
  activePiniaModule = piniaModule
  activeLocaleModule = localeModule
  fixtureBaseline = {
    electronApiDescriptor: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    htmlAttributes: captureAttributes(document.documentElement),
    bodyAttributes: captureAttributes(document.body),
    localStorage: captureStorage(window.localStorage),
    sessionStorage: captureStorage(window.sessionStorage),
    piniaModule,
    activePinia: piniaModule.getActivePinia(),
    localeModule,
    language: localeModule.getCurrentLanguage(),
  }
}

function createOwnedDeferredResponse<T>(label: string, cleanupValue: T): { promise: Promise<T>; resolve: (value: T) => void } {
  let settled = false
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>(resolve => { resolvePromise = resolve })
  const resource: OwnedDeferredResource = {
    label,
    settleAndDrain: async () => {
      if (!settled) {
        settled = true
        resolvePromise(cleanupValue)
      }
      await promise
      await flushPromises()
      ownedDeferredResources.delete(resource)
    },
  }
  ownedDeferredResources.add(resource)
  return {
    promise,
    resolve(value: T) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

async function settleOwnedDeferredResources(failures: FixtureFailure[], phase: string): Promise<void> {
  for (const resource of Array.from(ownedDeferredResources)) {
    await attemptCleanup(failures, `${phase}: ${resource.label}`, () => resource.settleAndDrain())
  }
}

async function runOwnedCleanupEntries(failures: FixtureFailure[], phase: string): Promise<void> {
  for (const entry of [...ownedCleanupEntries].reverse()) {
    if (entry.done) continue
    try {
      await entry.cleanup()
      entry.done = true
    } catch (error) {
      rememberFailure(failures, `${phase}: ${entry.label}`, error)
    }
  }
  for (let index = ownedCleanupEntries.length - 1; index >= 0; index -= 1) {
    if (ownedCleanupEntries[index]?.done) ownedCleanupEntries.splice(index, 1)
  }
}

async function restoreOwnedSpiesFrom(startIndex: number, failures: FixtureFailure[], phase: string): Promise<void> {
  const restorers = ownedSpyRestorers.splice(startIndex).reverse()
  for (const restorer of restorers) {
    await attemptCleanup(failures, `${phase}: restore ${restorer.label}`, () => restorer.restore())
  }
}

async function disposeOwnedAppMount(owned: OwnedAppMount, failures: FixtureFailure[], phase: string): Promise<void> {
  if (owned.disposed || owned.disposing) return
  owned.disposing = true
  const wrapper = owned.w
  let wrapperUnmountFailed = false
  if (wrapper) {
    disposedAppWrappers.add(wrapper)
    try {
      wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      rememberFailure(failures, `${phase}: wrapper.unmount`, error)
    }
  }
  if ((!wrapper || wrapperUnmountFailed) && owned.app) {
    await attemptCleanup(failures, `${phase}: public App.unmount fallback`, () => owned.app?.unmount())
  }

  const pinia = owned.pinia
  const piniaModule = owned.piniaModule
  const previousPiniaModule = owned.previousPiniaModule
  const previousActivePinia = owned.previousActivePinia
  if (pinia && piniaModule) {
    await attemptCleanup(failures, `${phase}: dispose owned Pinia`, () => piniaModule.disposePinia(pinia))
  }
  if (piniaModule) {
    await attemptCleanup(failures, `${phase}: restore active Pinia in mounted module`, () => { piniaModule.setActivePinia(previousActivePinia) })
  }
  if (previousPiniaModule && previousPiniaModule !== piniaModule) {
    await attemptCleanup(failures, `${phase}: restore prior active Pinia`, () => { previousPiniaModule.setActivePinia(previousActivePinia) })
  }
  activePiniaModule = piniaModule ?? previousPiniaModule ?? activePiniaModule

  const localeModule = owned.localeModule
  const previousLocaleModule = owned.previousLocaleModule
  if (localeModule) {
    await attemptCleanup(failures, `${phase}: restore mounted locale`, () => localeModule.setLanguage(owned.languageBeforeMount))
  }
  if (previousLocaleModule && previousLocaleModule !== localeModule) {
    await attemptCleanup(failures, `${phase}: restore prior locale`, () => previousLocaleModule.setLanguage(owned.languageBeforeMount))
  }
  activeLocaleModule = localeModule ?? previousLocaleModule ?? activeLocaleModule
  await attemptCleanup(failures, `${phase}: flush pending promises`, async () => { await flushPromises() })
  await attemptCleanup(failures, `${phase}: restore documentElement before mount`, () => restoreAttributes(document.documentElement, owned.htmlAttributes, phase, failures))
  await attemptCleanup(failures, `${phase}: restore body before mount`, () => restoreAttributes(document.body, owned.bodyAttributes, phase, failures))
  await attemptCleanup(failures, `${phase}: restore localStorage before mount`, () => restoreStorage(window.localStorage, owned.localStorage, phase, failures))
  await attemptCleanup(failures, `${phase}: restore sessionStorage before mount`, () => restoreStorage(window.sessionStorage, owned.sessionStorage, phase, failures))
  await attemptCleanup(failures, `${phase}: remove owned host`, () => owned.host.remove())
  await attemptCleanup(failures, `${phase}: restore window.electronAPI`, () => restoreElectronApi(owned.apiDescriptorBeforeMount))
  await restoreOwnedSpiesFrom(owned.spyStartIndex, failures, phase)

  owned.app = null
  owned.w = null
  owned.pinia = null
  owned.disposing = false
  owned.disposed = true
  ownedAppMounts.delete(owned)
}

async function unmountOwnedApp(w: VueWrapper, options: { preservePendingHydration?: boolean } = {}): Promise<void> {
  const owned = Array.from(ownedAppMounts).find(candidate => candidate.w === w)
  if (!owned) {
    if (disposedAppWrappers.has(w)) return
    throw new Error('App wrapper is not registered to this fixture')
  }
  const failures: FixtureFailure[] = []
  if (options.preservePendingHydration !== true) await settleOwnedDeferredResources(failures, 'before explicit App unmount')
  await disposeOwnedAppMount(owned, failures, 'explicit App unmount')
  throwFixtureFailures(failures)
}

async function cleanupAppMountFixtureTest(failures: FixtureFailure[], phase: string): Promise<void> {
  const startFailureCount = failures.length
  await settleOwnedDeferredResources(failures, `${phase}: settle owned deferred responses`)
  for (const owned of Array.from(ownedAppMounts).reverse()) {
    await disposeOwnedAppMount(owned, failures, `${phase}: App mount`)
  }
  await attemptCleanup(failures, `${phase}: final promise drain`, async () => { await flushPromises() })
  await runOwnedCleanupEntries(failures, phase)

  const baseline = fixtureBaseline
  if (baseline) {
    await attemptCleanup(failures, `${phase}: restore window.electronAPI baseline`, () => restoreElectronApi(baseline.electronApiDescriptor))
    await attemptCleanup(failures, `${phase}: restore baseline locale`, () => baseline.localeModule.setLanguage(baseline.language))
    await attemptCleanup(failures, `${phase}: restore baseline active Pinia`, () => { baseline.piniaModule.setActivePinia(baseline.activePinia) })
    activePiniaModule = baseline.piniaModule
    activeLocaleModule = baseline.localeModule
    await attemptCleanup(failures, `${phase}: restore documentElement attributes`, () => restoreAttributes(document.documentElement, baseline.htmlAttributes, phase, failures))
    await attemptCleanup(failures, `${phase}: restore body attributes`, () => restoreAttributes(document.body, baseline.bodyAttributes, phase, failures))
    await attemptCleanup(failures, `${phase}: restore localStorage`, () => restoreStorage(window.localStorage, baseline.localStorage, phase, failures))
    await attemptCleanup(failures, `${phase}: restore sessionStorage`, () => restoreStorage(window.sessionStorage, baseline.sessionStorage, phase, failures))
  }
  await restoreOwnedSpiesFrom(0, failures, phase)
  if (failures.length === startFailureCount) fixtureBaseline = null
}

beforeAll(async () => {
  await import('../App.vue')
})

async function mountApp(opts: {
  folderWindow?: boolean
  waitForStartup?: boolean
  initialize?: () => Promise<boolean>
  backgroundImagePath?: string
} = {}): Promise<AppMountContext> {
  const baseline = fixtureBaseline
  if (!baseline) throw new Error('App fixture baseline was not registered before mount')
  const apiDescriptorBeforeMount = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const spyStartIndex = ownedSpyRestorers.length
  const previousPiniaModule = activePiniaModule ?? baseline.piniaModule
  const previousLocaleModule = activeLocaleModule ?? baseline.localeModule
  const previousActivePinia = previousPiniaModule.getActivePinia()
  const languageBeforeMount = previousLocaleModule.getCurrentLanguage()
  const host = document.createElement('div')
  host.className = 'grm-owned-app-test-host'
  const owned: OwnedAppMount = {
    host,
    app: null,
    w: null,
    apiDescriptorBeforeMount,
    spyStartIndex,
    pinia: null,
    piniaModule: null,
    previousPiniaModule: null,
    previousActivePinia: undefined,
    localeModule: null,
    previousLocaleModule,
    languageBeforeMount,
    htmlAttributes: captureAttributes(document.documentElement),
    bodyAttributes: captureAttributes(document.body),
    localStorage: captureStorage(window.localStorage),
    sessionStorage: captureStorage(window.sessionStorage),
    disposing: false,
    disposed: false,
  }
  ownedAppMounts.add(owned)

  try {
    document.body.append(host)
    const api = installElectronApi()
    if (opts.backgroundImagePath) {
      vi.mocked(api.sqliteGetSettings).mockResolvedValue({
        ok: true,
        settings: { theme: 'auto', backgroundImagePath: opts.backgroundImagePath },
      })
    }
    owned.previousPiniaModule = previousPiniaModule
    owned.previousActivePinia = previousActivePinia
    vi.resetModules()
    const piniaModule = await import('pinia')
    owned.piniaModule = piniaModule
    activePiniaModule = piniaModule
    const localeModule = await import('../locales')
    owned.localeModule = localeModule
    activeLocaleModule = localeModule
    // Import the bus after resetModules and before App so the fixture publishes
    // on the same module singleton used by the mounted renderer.
    const rendererEventBus = await import('../services/rendererEventBus')
    const { default: App } = await import('../App.vue')
    const i18n = localeModule.default
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default
    const co = await import('../composables/useBatchImportCoordinator')
    co.__resetCoordinatorForTest()

    localeModule.setLanguage('zh-CN')

    ownSpyOn(vi.spyOn(saveManager, 'loadSettings'), 'SaveManager.loadSettings').mockResolvedValue({ theme: 'auto', backgroundImagePath: opts.backgroundImagePath || '', lastView: 'home' })
    ownSpyOn(vi.spyOn(saveManager, 'saveSettings'), 'SaveManager.saveSettings').mockResolvedValue(true)
    ownSpyOn(vi.spyOn(saveManager, 'loadUserProfile'), 'SaveManager.loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
    ownSpyOn(vi.spyOn(saveManager, 'setDataDirectory'), 'SaveManager.setDataDirectory').mockReturnValue(true)
    ownSpyOn(vi.spyOn(saveManager, 'initialize'), 'SaveManager.initialize').mockImplementation(opts.initialize || (() => Promise.resolve(true)))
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

    const pinia = piniaModule.createPinia()
    owned.pinia = pinia
    const captureApp = { install(app: VueApp) { owned.app = app } }
    const w = mount(App, {
      global: { plugins: [captureApp, pinia, router, i18n], stubs: STUBS },
      attachTo: host,
    })
    owned.w = w
    await flushPromises()
    const vm = appVmForTest(w)
    if (opts.waitForStartup === false) {
      return { w, vm, api, router, rendererEventBus, owned }
    }
    if (opts.folderWindow) {
      await vi.waitFor(() => { expect(vm.isLoading).toBe(false) }, { timeout: 5000, interval: 20 })
    } else {
      await vi.waitFor(() => {
        expect(vm.pages.length).toBeGreaterThanOrEqual(10)
        expect(vm.isLoading).toBe(false)
      }, { timeout: 5000, interval: 20 })
    }
    return { w, vm, api, router, rendererEventBus, owned }
  } catch (error) {
    const failures: FixtureFailure[] = []
    rememberFailure(failures, 'App fixture setup', error)
    await cleanupAppMountFixtureTest(failures, 'App fixture setup cleanup')
    throwFixtureFailures(failures)
    throw error
  }
}

function addCallsFor(spy: ReturnType<typeof vi.spyOn>, event: string) {
  return spy.mock.calls.filter((c) => c[0] === event)
}

function removeCallsFor(spy: ReturnType<typeof vi.spyOn>, event: string) {
  return spy.mock.calls.filter((c) => c[0] === event)
}

function ownedFixtureIt(name: string, body: () => void | Promise<void>): void {
  it(name, async () => {
    const failures: FixtureFailure[] = []
    try {
      await body()
    } catch (error) {
      rememberFailure(failures, 'test body', error)
    }
    await cleanupAppMountFixtureTest(failures, 'caller finally cleanup')
    throwFixtureFailures(failures)
  })
}

beforeEach(async () => {
  await beginAppMountFixtureTest()
  safetyKeyOffs.length = 0
  tabProjectionOffs.length = 0
  tabProjectionCallbacks.length = 0
  tabGetAllOverride = null
})

afterEach(async () => {
  const failures: FixtureFailure[] = []
  await cleanupAppMountFixtureTest(failures, 'afterEach final owned fallback')
  throwFixtureFailures(failures)
})

// ============================================================================
// 1. 主窗口挂载：6 个 window 事件 + onSafetyKeyTriggered 各注册一次（稳定引用）
// ============================================================================
describe('应用缩放提示遵循 Electron 的 1.2 ^ level 比例', () => {
  ownedFixtureIt('显示实际百分比，连续缩放和恢复实际大小后更新提示', async () => {
    const { w, api } = await mountApp()
    expect(w.find('.app-zoom-hint').exists()).toBe(false)
    expect(api.onAppZoomChanged).toHaveBeenCalledTimes(1)
    const onZoomChanged = vi.mocked(api.onAppZoomChanged).mock.calls[0]?.[0]
    if (!onZoomChanged) throw new Error('App zoom listener was not registered')

    // Electron documents scale = 1.2 ^ level, not 2 ^ level.
    // Include menu-sized fractional steps, twelve increments, zoom out, and reset.
    const cases = [
      { zoomLevel: 0, percent: 100 },
      { zoomLevel: 0.1, percent: 102 },
      { zoomLevel: 1, percent: 120 },
      { zoomLevel: 1.2, percent: 124 },
      { zoomLevel: 1.2000000000000002, percent: 124 },
      { zoomLevel: -0.1, percent: 98 },
      { zoomLevel: -1, percent: 83 },
      { zoomLevel: 0, percent: 100 },
    ]
    for (const { zoomLevel, percent } of cases) {
      onZoomChanged({ zoomLevel })
      await w.vm.$nextTick()
      expect(w.get('.app-zoom-hint').text()).toBe(`缩放至 ${percent}%`)
    }
  })
})

describe('主窗口挂载：7 项均以稳定引用/退订句柄注册（行为 + 静态）', () => {
  ownedFixtureIt('does not finish renderer startup when the pending initialization completes after unmount', async () => {
    const init = createOwnedDeferredResponse('startup storage initialization', false)
    const initialize = vi.fn(() => init.promise)
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const { w, vm, api } = await mountApp({ initialize, waitForStartup: false })

    await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    expect(vm.isLoading).toBe(true)
    await unmountOwnedApp(w, { preservePendingHydration: true })
    init.resolve(true)
    await flushPromises()

    expect(vm.isLoading).toBe(true)
    expect(addCallsFor(addSpy, 'plugin-navigation-updated')).toHaveLength(0)
    for (const event of WINDOW_EVENTS) expect(addCallsFor(addSpy, event)).toHaveLength(0)
    expect(api.onSafetyKeyTriggered).not.toHaveBeenCalled()
    expect(api.checkWinRARInstalled).not.toHaveBeenCalled()
  })

  ownedFixtureIt('applies the saved background at startup and ignores stale images after clearing', async () => {
    const saved = 'Z:/saved.png'
    const deferred = createOwnedDeferredResponse<string | null>('stale background', null)
    const { vm, api } = await mountApp({ backgroundImagePath: saved })
    expect(api.readFileAsDataUrl).toHaveBeenCalledWith(saved)
    expect(vm.backgroundImageUrl).toBe('data:image/png;base64,AAAA')

    vi.mocked(api.readFileAsDataUrl).mockReturnValueOnce(deferred.promise)
    window.dispatchEvent(new CustomEvent('background-image-changed', { detail: { path: 'Z:/older.png' } }))
    window.dispatchEvent(new CustomEvent('background-image-changed', { detail: { path: '' } }))
    deferred.resolve('data:image/png;base64,OLDER')
    await flushPromises()

    expect(vm.backgroundImagePath).toBe('')
    expect(vm.backgroundImageUrl).toBe('')
  })

  ownedFixtureIt('mount keeps the public plugin DOM listener and owns private signals through the typed bus', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const { w, vm, api } = await mountApp()

    await expect(api.readJsonFile('SaveData/Game/games.json')).resolves.toEqual({ success: true, data: { games: [] } })
    await expect(api.readJsonFile('outside/unknown-fixture.json')).resolves.toMatchObject({ success: false })

    for (const ev of WINDOW_EVENTS) {
      const adds = addCallsFor(addSpy, ev)
      expect(adds.length).toBe(1)
    }
    // Public plugin event keeps the same instance-owned listener.
    expect(addCallsFor(addSpy, 'plugin-show-custom-view')[0][1]).toBe(vm._pluginShowCustomViewHandler)
    expect(vm.rendererEventUnsubscribers).toHaveLength(8)

    // onSafetyKeyTriggered：恰一次，返回的退订函数被保存
    await unmountOwnedApp(w)
  })

  ownedFixtureIt('onSafetyKeyTriggered 恰订阅一次，返回值是函数并被保存到 _safetyKeyTriggeredUnsubscribe', async () => {
    const { w, vm, api } = await mountApp()
    expect(api.onSafetyKeyTriggered).toHaveBeenCalledTimes(1)
    expect(safetyKeyOffs.length).toBe(1)
    expect(typeof safetyKeyOffs[0]).toBe('function')
    expect(vm._safetyKeyTriggeredUnsubscribe).toBe(safetyKeyOffs[0])
    await unmountOwnedApp(w)
  })

  ownedFixtureIt('workspace tab projection subscribes once in App and unsubscribes on unmount', async () => {
    const { w, api } = await mountApp()
    expect(api.onTabStateChanged).toHaveBeenCalledTimes(1)
    expect(tabProjectionOffs).toHaveLength(1)
    await unmountOwnedApp(w)
    expect(tabProjectionOffs[0]).toHaveBeenCalledTimes(1)
  })

  ownedFixtureIt('renders the real App home/non-home projection contract and rejects stale or unknown surface state', async () => {
    const { w, vm } = await mountApp()
    const projection = (revision: number, activeTabId: string, activeSurfaceStatus: WorkspaceTabProjection['activeSurfaceStatus'], tabs: readonly WorkspaceTab[]) =>
      makeWorkspaceTabProjection(revision, activeTabId, activeSurfaceStatus, tabs)
    const homeTabs = [makeWorkspaceTab('home-tab', 'home', '主页')]
    const browserTabs = [...homeTabs, makeWorkspaceTab('browser-tab', 'browser-view', '浏览器', false)]

    tabProjectionCallbacks[0](projection(10, 'home-tab', 'confirmed', homeTabs))
    await flushPromises()
    expect(vm.activeTabIsHome).toBe(true)
    expect(vm.hasTabs).toBe(false)
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(true)
    expect(w.find('#app-primary-navigation').isVisible()).toBe(true)
    expect(w.find('.grm-desktop-navigation-toggle').isVisible()).toBe(true)

    tabProjectionCallbacks[0](projection(11, 'home-tab', 'unknown', homeTabs))
    await flushPromises()
    expect(vm.activeTabIsHome).toBe(false)
    expect(vm.tabProjection.activeTabId).toBe('home-tab')
    expect(vm.tabProjection.activeSurfaceStatus).toBe('unknown')
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(false)
    expect(w.find('#app-primary-navigation').exists()).toBe(false)
    expect(w.find('.grm-desktop-navigation-toggle').exists()).toBe(false)

    tabProjectionCallbacks[0](projection(10, 'home-tab', 'confirmed', homeTabs))
    await flushPromises()
    expect(vm.activeTabIsHome).toBe(false)
    expect(vm.tabProjection.revision).toBe(11)
    expect(vm.tabProjection.activeSurfaceStatus).toBe('unknown')

    tabProjectionCallbacks[0](projection(12, 'home-tab', 'confirmed', homeTabs))
    await flushPromises()
    expect(vm.activeTabIsHome).toBe(true)
    expect(vm.tabProjection.activeTabId).toBe('home-tab')
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(true)
    expect(w.find('#app-primary-navigation').isVisible()).toBe(true)
    expect(w.find('.grm-desktop-navigation-toggle').isVisible()).toBe(true)

    tabProjectionCallbacks[0](projection(13, 'browser-tab', 'confirmed', browserTabs))
    await flushPromises()
    expect(vm.activeTabIsHome).toBe(false)
    expect(vm.hasTabs).toBe(true)
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(false)
    expect(w.find('#app-primary-navigation').exists()).toBe(false)
    expect(w.find('.grm-desktop-navigation-toggle').exists()).toBe(false)

    tabProjectionCallbacks[0](projection(12, 'home-tab', 'confirmed', homeTabs))
    await flushPromises()
    expect(vm.tabProjection.revision).toBe(13)
    expect(vm.tabProjection.activeTabId).toBe('browser-tab')
    expect(vm.activeTabIsHome).toBe(false)
  })

  ownedFixtureIt('applies newer tab events and hydration in either order, then ignores events after unmount', async () => {
    const deferredHydration = createOwnedDeferredResponse('event-first tab hydration', makeTabGetAllResponse(makeWorkspaceTabProjection(-1, 'home-tab', 'unknown', []), false))
    tabGetAllOverride = vi.fn(() => deferredHydration.promise)
    const { w, vm } = await mountApp()
    const makeProjection = (revision: number, title: string) => makeWorkspaceTabProjection(revision, 'home-tab', 'confirmed', [makeWorkspaceTab('home-tab', 'home', title)])
    const makeHydration = (revision: number, title: string) => makeTabGetAllResponse(makeProjection(revision, title))
    expect(tabProjectionCallbacks).toHaveLength(1)
    tabProjectionCallbacks[0](makeProjection(2, 'event'))
    await flushPromises()
    expect(vm.tabProjection.revision).toBe(2)
    deferredHydration.resolve(makeHydration(1, 'old-hydration'))
    await flushPromises()
    expect(vm.tabProjection).toMatchObject({ revision: 2, tabs: [{ title: 'event' }] })
    await unmountOwnedApp(w)
    tabProjectionCallbacks[0](makeProjection(4, 'late-event'))
    expect(vm.tabProjection.revision).toBe(2)
  })

  ownedFixtureIt('keeps newer hydration when it arrives after a tab event', async () => {
    const deferredHydration = createOwnedDeferredResponse('newer tab hydration', makeTabGetAllResponse(makeWorkspaceTabProjection(-1, 'home-tab', 'unknown', []), false))
    tabGetAllOverride = vi.fn(() => deferredHydration.promise)
    const { w, vm } = await mountApp()
    const projection = (revision: number, title: string) => makeWorkspaceTabProjection(revision, 'home-tab', 'confirmed', [makeWorkspaceTab('home-tab', 'home', title)])
    const hydration = (revision: number, title: string) => makeTabGetAllResponse(projection(revision, title))
    tabProjectionCallbacks[0](projection(2, 'event'))
    await flushPromises()
    deferredHydration.resolve(hydration(3, 'hydration'))
    await flushPromises()
    expect(vm.tabProjection).toMatchObject({ revision: 3, tabs: [{ title: 'hydration' }] })
  })

  ownedFixtureIt('ignores a hydration response that arrives after App unmount', async () => {
    const deferredHydration = createOwnedDeferredResponse('late tab hydration after unmount', makeTabGetAllResponse(makeWorkspaceTabProjection(-1, 'home-tab', 'unknown', []), false))
    tabGetAllOverride = vi.fn(() => deferredHydration.promise)
    const { w, vm } = await mountApp()
    const revisionBeforeUnmount = vm.tabProjection.revision
    await unmountOwnedApp(w, { preservePendingHydration: true })
    deferredHydration.resolve(makeTabGetAllResponse(makeWorkspaceTabProjection(
      revisionBeforeUnmount + 10,
      'home-tab',
      'confirmed',
      [makeWorkspaceTab('home-tab', 'home', 'late-hydration')],
    )))
    await Promise.resolve()
    await Promise.resolve()
    expect(vm.tabProjection.revision).toBe(revisionBeforeUnmount)
  })

  ownedFixtureIt('source keeps plugin DOM boundaries and routes private app signals through the typed bus', () => {
    const appSource = readFileSync(resolve(__dirname, '../App.vue'), 'utf8')
    for (const ev of WINDOW_EVENTS) {
      expect(appSource).not.toContain("addEventListener('" + ev + "', (")
      expect(appSource).not.toContain("addEventListener('" + ev + "', async (")
    }
    expect(appSource).toContain("this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(")
    expect(appSource).toContain("this._pluginShowCustomViewHandler = (event: CustomEvent)")
    for (const eventName of [
      'custom-app-title-changed', 'custom-app-subtitle-changed', 'background-image-changed',
      'safety-key-changed', 'custom-pages-updated', 'home-open-batch-import', 'appearance-changed',
    ]) {
      expect(appSource).toContain(`onRendererEvent('${eventName}'`)
    }
    expect(appSource).toContain('this.rendererEventUnsubscribers.splice(0)')
    expect(appSource).toContain("this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(")
    expect(appSource).not.toContain('removeAllListeners')
    // beforeUnmount symmetrically clears the public DOM listener and typed subscriptions.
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
  ownedFixtureIt('unmount removes the public plugin DOM listener and all renderer subscriptions', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(window, 'removeEventListener'), 'window.removeEventListener')
    const { w } = await mountApp()

    await unmountOwnedApp(w)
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

  ownedFixtureIt('unmount calls the IPC disposer once and clears the typed renderer subscription set', async () => {
    const { w, vm } = await mountApp()
    const off = vm._safetyKeyTriggeredUnsubscribe!
    const offSpy = safetyKeyOffs[0]

    await unmountOwnedApp(w)
    await flushPromises()

    expect(offSpy).toHaveBeenCalledTimes(1)
    expect(off).toBe(offSpy)
    expect(vm._safetyKeyTriggeredUnsubscribe).toBeNull()
    expect(vm._pluginShowCustomViewHandler).toBeNull()
    expect(vm.rendererEventUnsubscribers).toHaveLength(0)
  })

  ownedFixtureIt('卸载后再 dispatch 六个事件：App 状态不再变化', async () => {
    const { w, vm, rendererEventBus } = await mountApp()
    const before = {
      title: vm.customAppTitle,
      subtitle: vm.customAppSubtitle,
      bgPath: vm.backgroundImagePath,
      bgUrl: vm.backgroundImageUrl,
      pluginVisible: vm.pluginView.visible,
      safety: vm.safetyKeyEnabled,
      pagesLen: vm.pages.length,
    }

    await unmountOwnedApp(w)
    await flushPromises()

    rendererEventBus.emitRendererEvent('custom-app-title-changed', { title: 'X' })
    rendererEventBus.emitRendererEvent('custom-app-subtitle-changed', { subtitle: 'Y' })
    rendererEventBus.emitRendererEvent('background-image-changed', { path: 'Z:/bg.png', source: 'user' })
    rendererEventBus.emitRendererEvent('safety-key-changed', { enabled: true, url: 'https://x' })
    window.dispatchEvent(new CustomEvent('plugin-show-custom-view', { detail: { title: 'P', content: 'C' } }))
    rendererEventBus.emitRendererEvent('custom-pages-updated', undefined)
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
  ownedFixtureIt('两次循环后各事件 add/remove 各 2 次；第二次挂载后 dispatch 一次状态只变化一次', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(window, 'removeEventListener'), 'window.removeEventListener')

    const c1 = await mountApp()
    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(1)
    }
    await unmountOwnedApp(c1.w)
    await flushPromises()
    for (const ev of WINDOW_EVENTS) {
      expect(removeCallsFor(removeSpy, ev).length).toBe(1)
    }

    const c2 = await mountApp()
    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(2) // 仅 +1，无重复注册
    }
    // dispatch 一次 → 状态只变化一次（无残留旧监听器叠加）
    const titleBefore = c2.vm.customAppTitle
    c2.rendererEventBus.emitRendererEvent('custom-app-title-changed', { title: '第二次挂载' })
    await flushPromises()
    expect(c2.vm.customAppTitle).toBe('第二次挂载')
    expect(c2.vm.customAppTitle).not.toBe(titleBefore)

    await unmountOwnedApp(c2.w)
    await flushPromises()
    for (const ev of WINDOW_EVENTS) {
      expect(removeCallsFor(removeSpy, ev).length).toBe(2)
    }
    // 全部卸载后再 dispatch：状态不再变化
    c2.rendererEventBus.emitRendererEvent('custom-app-title-changed', { title: '卸载后' })
    await flushPromises()
    expect(c2.vm.customAppTitle).toBe('第二次挂载')
  })
})

// ============================================================================
// 4. 不误删其他订阅者
// ============================================================================
describe('不误删其他订阅者', () => {
  ownedFixtureIt('App unmount removes only its own typed listener; another bus subscriber still receives the event', async () => {
    const external = vi.fn()
    const { w, vm, rendererEventBus } = await mountApp()
    const unsubscribeExternal = rendererEventBus.onRendererEvent('custom-app-title-changed', external)
    registerOwnedCleanup('external custom-app-title-changed subscription', unsubscribeExternal)
    await unmountOwnedApp(w)

    rendererEventBus.emitRendererEvent('custom-app-title-changed', { title: '外部' })
    expect(external).toHaveBeenCalledTimes(1)
    expect(vm.customAppTitle).not.toBe('外部')
  })

  ownedFixtureIt('App 卸载只退订自身安全键订阅；外部 IPC 订阅者不受影响', async () => {
    const { w, vm, api } = await mountApp()
    // 外部订阅者（第二个 onSafetyKeyTriggered 调用）
    const externalCb = vi.fn()
    const externalOff = api.onSafetyKeyTriggered(externalCb)
    registerOwnedCleanup('external onSafetyKeyTriggered subscription', () => externalOff())
    expect(safetyKeyOffs.length).toBe(2)

    await unmountOwnedApp(w)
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
  ownedFixtureIt('folder-window 挂载：6 个 window 事件与 onSafetyKeyTriggered 均不注册；appearance-changed 注册一次', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(window, 'removeEventListener'), 'window.removeEventListener')
    const { w, api } = await mountApp({ folderWindow: true })

    for (const ev of WINDOW_EVENTS) {
      expect(addCallsFor(addSpy, ev).length).toBe(0)
    }
    expect(api.onSafetyKeyTriggered).not.toHaveBeenCalled()
    expect(safetyKeyOffs.length).toBe(0)
    // appearance-changed 在 folder-window 提前返回之前注册
    expect(addCallsFor(addSpy, 'appearance-changed').length).toBe(1)

    await unmountOwnedApp(w)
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
  ownedFixtureIt('legacy background and appearance events with null detail safely clear or no-op', async () => {
    const { w, vm } = await mountApp()
    vm.backgroundImagePath = 'memory://stale-background.png'
    vm.backgroundImageUrl = 'data:image/png;base64,STALE'
    vm.theme = 'preserved-theme'
    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (reason: unknown) => unhandledRejections.push(reason)
    process.on('unhandledRejection', onUnhandledRejection)

    try {
      window.dispatchEvent(new CustomEvent('background-image-changed'))
      window.dispatchEvent(new CustomEvent('appearance-changed'))
      await flushPromises()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    } finally {
      process.off('unhandledRejection', onUnhandledRejection)
    }

    expect(vm.backgroundImagePath).toBe('')
    expect(vm.backgroundImageUrl).toBe('')
    expect(vm.theme).toBe('preserved-theme')
    expect(unhandledRejections).toEqual([])

    await unmountOwnedApp(w)
  })

  ownedFixtureIt('appearance-changed：挂载注册一次、dispatch 生效、卸载精确移除', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(window, 'removeEventListener'), 'window.removeEventListener')
    const { w, vm } = await mountApp()

    expect(addCallsFor(addSpy, 'appearance-changed').length).toBe(1)
    window.dispatchEvent(new CustomEvent('appearance-changed', { detail: { themeId: 'dark' } }))
    await flushPromises()
    expect(vm.theme).toBe('dark')

    await unmountOwnedApp(w)
    await flushPromises()
    expect(removeCallsFor(removeSpy, 'appearance-changed').length).toBe(1)
    expect(vm.rendererEventUnsubscribers).toHaveLength(0)
  })

  ownedFixtureIt('plugin navigation stays a DOM boundary and home import has one typed subscription', async () => {
    const addSpy = ownSpyOn(vi.spyOn(window, 'addEventListener'), 'window.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(window, 'removeEventListener'), 'window.removeEventListener')
    const { w, vm } = await mountApp()

    expect(addCallsFor(addSpy, 'plugin-navigation-updated').length).toBe(1)
    expect(addCallsFor(addSpy, 'home-open-batch-import').length).toBe(1)
    // Plugin listener remains instance-owned; home import is routed through the bus.
    expect(addCallsFor(addSpy, 'plugin-navigation-updated')[0][1]).toBe(vm.handlePluginNavigationUpdate)

    // plugin-navigation-updated dispatch 不抛错（行为不回归）
    expect(() => { window.dispatchEvent(new CustomEvent('plugin-navigation-updated')) }).not.toThrow()
    await flushPromises()

    // home-open-batch-import 打开目标选择（行为不回归）
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })

    await unmountOwnedApp(w)
    await flushPromises()
    expect(removeCallsFor(removeSpy, 'plugin-navigation-updated').length).toBe(1)
    // The reference-counted compatibility ingress is released with App's subscription.
    expect(removeCallsFor(removeSpy, 'home-open-batch-import').length).toBe(1)
    expect(vm.rendererEventUnsubscribers).toHaveLength(0)
  })

  ownedFixtureIt('ESC（document keydown）：注册与移除各一次，行为不回归', async () => {
    const addSpy = ownSpyOn(vi.spyOn(document, 'addEventListener'), 'document.addEventListener')
    const removeSpy = ownSpyOn(vi.spyOn(document, 'removeEventListener'), 'document.removeEventListener')
    const { w, vm } = await mountApp()

    const registrations = addCallsFor(addSpy, 'keydown')
    expect(registrations).toHaveLength(3)
    expect(vm._sidebarEscapeHandler).toEqual(expect.any(Function))
    expect(registrations.filter(([, listener]) => listener === vm._sidebarEscapeHandler)).toHaveLength(1)

    await unmountOwnedApp(w)
    await flushPromises()
    const removals = removeCallsFor(removeSpy, 'keydown')
    expect(removals).toHaveLength(registrations.length)
    for (const [, listener] of registrations) {
      expect(removals.filter(([, removed]) => removed === listener)).toHaveLength(1)
    }
    expect(vm._sidebarEscapeHandler).toBeNull()
  })
})

// ============================================================================
// 7. 真实 preload 返回的退订函数可被安全调用
// ============================================================================
describe('真实 preload 返回的退订函数可被安全调用', () => {
  ownedFixtureIt('electron/preload 的 onSafetyKeyTriggered 返回真实退订函数，重复调用安全（幂等、不抛错）', () => {
    const { on, removeListener, removeAllListeners, getApi } = mockElectronForRealPreload()
    loadRealPreload()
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
})

// ---- 辅助 ----
function appSourceHasRemoveAllListeners(): boolean {
  const appSource = readFileSync(resolve(__dirname, '../App.vue'), 'utf8')
  return appSource.includes('removeAllListeners')
}
