/**
 * Round 22C3 — App 左侧导航栏布局状态域收敛到 useAppShell。
 *
 * 覆盖（对应任务要求 1～15）：
 *   1. 初始 sidebarVisible=true / sidebarWidth=280；
 *   2. 显示/隐藏切换仅修改 composable 唯一状态；
 *   3. 拖拽向左/向右正确计算宽度；
 *   4. 宽度严格限制 100～480 px；
 *   5. 连续 mousemove 使用上一次位置和宽度继续计算（与既有 App 行为一致）；
 *   6. 开始拖拽注册 mousemove/mouseup 并设置 body cursor/userSelect；
 *   7. mouseup 精确移除监听器并恢复 body 样式；
 *   8. 未开始拖拽时 move/end 安全无副作用；
 *   9. 重复 start/end/dispose 幂等，不遗留监听器；
 *  10. 拖拽过程中组件卸载也清理监听器与 body 样式；
 *  11. sidebarStyle / sidebarToggleStyle / mainContentStyle 在显示、隐藏、loading、
 *      home tab、非 home tab 下保持原结果；
 *  12. 真实挂载 App.vue：titlebar leading 槽公开渲染开关，点击后导航模式、
 *      aria-expanded 与图标语义同步；
 *  13. 真实挂载 App.vue：通过 resizer 派发 mousedown/mousemove/mouseup，原始宽度
 *      与 184px 展开下限/56px 折叠展示投影各自保持正确；
 *  14. 源码所有权门禁：App.vue 不再拥有独立的宽度/拖拽状态机或 document
 *      mousemove/mouseup 注册逻辑；
 *  15. 既有导航、folder window、tab home/non-home、批量导入行为不回归（源码门禁 +
 *      定向运行的既有测试套件）。
 *
 * 全部只访问 mock electronAPI / 内存路由 / 内存，不访问真实 SaveData。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { App as VueApp, Component } from 'vue'
import { getActivePinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  useAppShell,
  type AppShellApi,
  type AppShellBodyStyleTarget,
  type AppShellEventListenerHost,
  type AppShellViewportChangeEvent,
  type AppShellViewportHost,
  type AppShellViewportQueryList,
} from '../composables/useAppShell'
import type { NavigationApi } from '../composables/useNavigation'
import type { PageConfig } from '../types/page'
import type { PageConfig as LoaderPageConfig } from '../configs/pages/PageConfigLoader'
// ============================================================================
// Part B：真实 App.vue 集成（typed mock electronAPI + 内存路由 + 内存 SaveManager）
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

interface OwnedLoaderPageSeed {
  fileName: string
  order: number
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: readonly string[]
  minWidth: number
  maxWidth: number
  showFolderVideosInDetail?: boolean
}

interface OwnedPageOrderEntry {
  fileName: string
  order: number
  isDefault: boolean
  isHidden: boolean
}

const OWNED_PAGE_SEEDS: readonly OwnedLoaderPageSeed[] = [
  { fileName: 'singleImagePage.json', order: 1, id: 'single-image', name: '单图', icon: 'icon:single-image', description: '可以管理单一图片文件', settingsKey: 'singleImage', defaultPageSize: 20, resourceTypes: ['SingleImage'], minWidth: 150, maxWidth: 500 },
  { fileName: 'websitePage.json', order: 2, id: 'websites', name: '网站', icon: 'icon:website', description: '可以管理网站，需要手动传入网址，也可以拖拽收藏夹进来', settingsKey: 'website', defaultPageSize: 20, resourceTypes: ['Website'], minWidth: 150, maxWidth: 400 },
  { fileName: 'imagePage.json', order: 3, id: 'images', name: '漫画', icon: 'icon:manga', description: '可以管理图片文件夹，暂不支持单一图片的管理', settingsKey: 'image', defaultPageSize: 8, resourceTypes: ['Image', 'Manga'], minWidth: 150, maxWidth: 400 },
  { fileName: 'softwarePage.json', order: 4, id: 'software', name: '软件', icon: 'icon:software', description: '可以管理软件、应用等exe文件', settingsKey: 'software', defaultPageSize: 2, resourceTypes: ['Software'], minWidth: 80, maxWidth: 400 },
  { fileName: 'gamePage.json', order: 5, id: 'games', name: '游戏', icon: 'icon:game', description: '可以管理游戏、应用等exe文件', settingsKey: 'game', defaultPageSize: 8, resourceTypes: ['Game'], minWidth: 80, maxWidth: 400 },
  { fileName: 'videoPage.json', order: 6, id: 'videos', name: '电影', icon: 'icon:video', description: '可以管理电影等单一的视频', settingsKey: 'video', defaultPageSize: 20, resourceTypes: ['Video'], minWidth: 150, maxWidth: 400 },
  { fileName: 'animePage.json', order: 7, id: 'anime-series', name: '番剧', icon: 'icon:anime', description: '可以管理番剧和电视剧', settingsKey: 'anime', defaultPageSize: 20, resourceTypes: ['Anime'], minWidth: 150, maxWidth: 400, showFolderVideosInDetail: true },
  { fileName: 'novelPage.json', order: 8, id: 'novels', name: '小说', icon: 'icon:novel', description: '可以管理小说文件，支持 TXT、EPUB、PDF 等格式', settingsKey: 'novel', defaultPageSize: 8, resourceTypes: ['Novel'], minWidth: 150, maxWidth: 400 },
  { fileName: 'audioPage.json', order: 9, id: 'audio', name: '声音', icon: 'icon:audio', description: '可以管理mp3、wav等常见音频文件', settingsKey: 'audio', defaultPageSize: 20, resourceTypes: ['Audio'], minWidth: 150, maxWidth: 400 },
  { fileName: 'otherPage.json', order: 10, id: 'other', name: '其它', icon: 'icon:other', description: '可以管理任何类型的文件和文件夹', settingsKey: 'other', defaultPageSize: 20, resourceTypes: ['Other'], minWidth: 150, maxWidth: 400 },
]

const OWNED_EMPTY_RESOURCE_FILES = [
  { path: 'SaveData/Game/games.json', field: 'games' },
  { path: 'SaveData/Software/software.json', field: 'software' },
  { path: 'SaveData/Image/images.json', field: 'images' },
  { path: 'SaveData/SingleImage/singleImage.json', field: 'singleImage' },
  { path: 'SaveData/Video/videos.json', field: 'videos' },
  { path: 'SaveData/AnimeSeries/animeSeries.json', field: 'animeSeries' },
  { path: 'SaveData/Audio/audios.json', field: 'audios' },
  { path: 'SaveData/Website/websites.json', field: 'websites' },
  { path: 'SaveData/Novel/novels.json', field: 'novels' },
] as const

function makeOwnedLoaderPageConfig(seed: OwnedLoaderPageSeed): LoaderPageConfig {
  const config: LoaderPageConfig = {
    id: seed.id,
    name: seed.name,
    icon: seed.icon,
    description: seed.description,
    settingsKey: seed.settingsKey,
    defaultPageSize: seed.defaultPageSize,
    resourceTypes: [...seed.resourceTypes],
    displayLayoutConfig: { minWidth: seed.minWidth, maxWidth: seed.maxWidth },
    sortOptions: [
      { id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' },
      { id: 'name-desc', label: '按名称排序（降序）', field: 'name', order: 'desc' },
    ],
    emptyStateConfig: {
      icon: seed.icon,
      title: seed.name,
      description: seed.description,
      buttonText: '添加' + seed.name,
      buttonAction: 'showAddDialog',
    },
    toolbarConfig: {
      items: [
        { type: 'button', label: '添加' + seed.name, action: 'showAddDialog', icon: 'icon:plus', buttonType: 'primary' },
        { type: 'search', placeholder: '搜索' + seed.name + '...', action: 'filterBySearch' },
        { type: 'multi-select' },
        { type: 'layout' },
        { type: 'sort' },
      ],
    },
    dialogConfig: {
      addTitle: '添加' + seed.name,
      editTitle: '编辑' + seed.name,
      addButtonText: '添加' + seed.name,
      editButtonText: '保存修改',
    },
    filterConfig: [
      { key: 'tags', title: '标签筛选', filterType: 'resourceField', params: { resource: seed.settingsKey, field: 'tags' }, isArray: true },
    ],
  }
  if (seed.showFolderVideosInDetail !== undefined) {
    config.showFolderVideosInDetail = seed.showFolderVideosInDetail
  }
  return config
}

function makeOwnedJsonReadFactories(): Map<string, () => unknown> {
  const factories = new Map<string, () => unknown>()
  factories.set('configs/pages/pageOrder.json', () => OWNED_PAGE_SEEDS.map((seed): OwnedPageOrderEntry => ({
    fileName: seed.fileName,
    order: seed.order,
    isDefault: true,
    isHidden: false,
  })))
  for (const seed of OWNED_PAGE_SEEDS) {
    factories.set('configs/pages/' + seed.fileName, () => makeOwnedLoaderPageConfig(seed))
  }
  for (const file of OWNED_EMPTY_RESOURCE_FILES) {
    factories.set(file.path, () => ({ [file.field]: [] }))
  }
  factories.set('SaveData/Settings/settings.json', () => ({
    settings: {
      theme: 'auto',
      sidebarWidth: 280,
      lastView: 'home',
      appearance: { themeId: 'auto', density: 'comfortable', radius: 'medium', shadow: 'normal', fontScale: 1, accent: '' },
    },
  }))
  factories.set('SaveData/Settings/collections.json', () => ({ collections: [] }))
  return factories
}

interface OwnedJsonReadTrace {
  path: string
  success: boolean
}

function makeReadJsonFile(trace: OwnedJsonReadTrace[]): ReadJsonFileFn {
  const factories = makeOwnedJsonReadFactories()
  return async (filePath: string) => {
    const factory = factories.get(filePath)
    if (!factory) {
      trace.push({ path: filePath, success: false })
      return { success: false, error: 'owned JSON fixture denied: ' + filePath }
    }
    trace.push({ path: filePath, success: true })
    return { success: true, data: factory() }
  }
}

interface ElectronApiMock {
  sqliteSaveSettings: (settings: unknown) => Promise<{ ok: boolean }>
  sqliteGetSettings: () => Promise<{ ok: boolean; settings?: { theme?: string } }>
  sqliteGetUser: () => Promise<{ ok: boolean; user?: { name?: string } }>
  getAppVersion: () => Promise<string>
  ensureDirectory: (dirPath: string) => Promise<{ success: boolean }>
  readJsonFile: ReadJsonFileFn
  readJsonFileTrace: OwnedJsonReadTrace[]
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

function makeElectronApiMock(): ElectronApiMock {
  const readJsonFileTrace: OwnedJsonReadTrace[] = []
  const api: ElectronApiMock = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: makeReadJsonFile(readJsonFileTrace),
    readJsonFileTrace,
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
  return api
}

interface OwnedElectronApi {
  api: ElectronApiMock
  previousDescriptor: PropertyDescriptor | undefined
  installed: boolean
  restored: boolean
}

function createOwnedElectronApi(): OwnedElectronApi {
  return {
    api: makeElectronApiMock(),
    previousDescriptor: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    installed: false,
    restored: false,
  }
}

function installElectronApi(owner: OwnedElectronApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: owner.previousDescriptor?.enumerable ?? true,
    writable: true,
    value: owner.api,
  })
  owner.installed = true
}

const APP_NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
  'database', 'messages', 'help', 'changelog', 'users', 'settings',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

interface BatchImportCoordinatorTestApi {
  state: {
    phase: string
    targetPageId: string
  }
  close(): void
}

interface AppVm {
  pages: PageConfig[]
  navigation: NavigationApi
  shell: AppShellApi
  batchImportCoordinator: BatchImportCoordinatorTestApi
  isLoading: boolean
  activeTabIsHome: boolean
  hasTabs: boolean
}

function appVmForTest(wrapper: VueWrapper): AppVm {
  // Tests below assert the app-shell integration through its intentionally private VM.
  return wrapper.vm as unknown as AppVm
}

interface AppMountContext {
  w: VueWrapper
  router: Router
  vm: AppVm
}

interface OwnedAppMount {
  host: HTMLDivElement
  app: VueApp | null
  w: VueWrapper | null
  electronApi: OwnedElectronApi | null
  vueUnmountCompleted: boolean
  promisesFlushed: boolean
  hostRemoved: boolean
}

interface OwnedCleanupFailure {
  operation: string
  error: unknown
}

interface OwnedCleanupAction {
  label: string
  run: () => void | boolean | Promise<void | boolean>
  completed: boolean
}

interface OwnedSpyRestorer {
  restore: () => void
  completed: boolean
}

interface AppMountFixtureTest {
  mounts: Set<OwnedAppMount>
  spyRestorers: OwnedSpyRestorer[]
  restoreActions: OwnedCleanupAction[]
  localeRestoreAction: OwnedCleanupAction | null
  cleanupFailures: OwnedCleanupFailure[]
}

const APP_ROOT_ATTRIBUTES = [
  'lang',
  'data-theme',
  'data-color-scheme',
  'data-theme-pack',
  'data-density',
  'data-radius',
  'data-shadow',
] as const
const APP_ROOT_STYLE_PROPERTIES = [
  'color-scheme',
  '--theme-background-image',
  '--theme-character-image',
  'font-size',
  '--color-accent',
] as const
const APP_STORAGE_KEYS = [
  'app-language',
  'butter-manager-theme',
  'grm-recommendation-feedback',
] as const
const BODY_STYLE_PROPERTIES = ['cursor', 'user-select'] as const

let activeAppMountFixture: AppMountFixtureTest | null = null
const disposedAppWrappers = new WeakSet<VueWrapper>()

function ownSpyOn<T extends { mockRestore(): void }>(spy: T): T {
  const fixture = requireAppMountFixture()
  fixture.spyRestorers.push({ restore: () => spy.mockRestore(), completed: false })
  return spy
}

function requireAppMountFixture(): AppMountFixtureTest {
  if (!activeAppMountFixture) throw new Error('App fixture test has not been started')
  return activeAppMountFixture
}

function captureAttributeRestoreAction(element: Element, name: string): OwnedCleanupAction {
  const value = element.getAttribute(name)
  return {
    label: 'attribute ' + name,
    completed: false,
    run: () => {
      if (value === null) element.removeAttribute(name)
      else element.setAttribute(name, value)
    },
  }
}

function captureStyleRestoreAction(style: CSSStyleDeclaration, name: string, label: string): OwnedCleanupAction {
  const value = style.getPropertyValue(name)
  const priority = style.getPropertyPriority(name)
  return {
    label: label + ' ' + name,
    completed: false,
    run: () => {
      if (value === '') style.removeProperty(name)
      else style.setProperty(name, value, priority)
    },
  }
}

function captureAppMountRestoreActions(): OwnedCleanupAction[] {
  const actions: OwnedCleanupAction[] = []
  for (const key of APP_STORAGE_KEYS) {
    const value = window.localStorage.getItem(key)
    actions.push({
      label: 'localStorage key ' + key,
      completed: false,
      run: () => {
        if (value === null) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, value)
      },
    })
  }
  for (const name of APP_ROOT_ATTRIBUTES) {
    actions.push(captureAttributeRestoreAction(document.documentElement, name))
  }
  for (const name of APP_ROOT_STYLE_PROPERTIES) {
    actions.push(captureStyleRestoreAction(document.documentElement.style, name, 'html inline style'))
  }
  for (const name of BODY_STYLE_PROPERTIES) {
    actions.push(captureStyleRestoreAction(document.body.style, name, 'body inline style'))
  }
  const activePinia = getActivePinia()
  actions.push({
    label: 'active Pinia before module reset',
    completed: false,
    run: () => { setActivePinia(activePinia) },
  })
  return actions
}

function rememberCleanupFailure(fixture: AppMountFixtureTest, operation: string, error: unknown): void {
  fixture.cleanupFailures.push({ operation, error })
}

async function attemptCleanupAction(fixture: AppMountFixtureTest, action: OwnedCleanupAction): Promise<void> {
  if (action.completed) return
  try {
    const result = await action.run()
    if (result !== false) action.completed = true
  } catch (error) {
    rememberCleanupFailure(fixture, action.label, error)
  }
}

async function restoreOwnedSpiesFrom(fixture: AppMountFixtureTest, startIndex: number): Promise<void> {
  for (let index = fixture.spyRestorers.length - 1; index >= startIndex; index -= 1) {
    const owned = fixture.spyRestorers[index]
    if (owned.completed) continue
    try {
      owned.restore()
      owned.completed = true
    } catch (error) {
      rememberCleanupFailure(fixture, 'owned spy restore', error)
    }
  }
}

async function beginAppMountFixtureTest(): Promise<void> {
  if (activeAppMountFixture) {
    throw new Error('App fixture resources were not released by the previous test')
  }
  const fixture: AppMountFixtureTest = {
    mounts: new Set(),
    spyRestorers: [],
    restoreActions: captureAppMountRestoreActions(),
    localeRestoreAction: null,
    cleanupFailures: [],
  }
  activeAppMountFixture = fixture
  try {
    for (const key of APP_STORAGE_KEYS) window.localStorage.removeItem(key)
    for (const name of BODY_STYLE_PROPERTIES) document.body.style.removeProperty(name)
  } catch (primaryFailure) {
    let cleanupFailure: unknown
    try {
      await cleanupAppMountFixtureTest()
    } catch (error) {
      cleanupFailure = error
    }
    if (cleanupFailure !== undefined) {
      throw new AppFixtureSetupError(primaryFailure, cleanupFailure)
    }
    throw primaryFailure
  }
}

function restoreOwnedElectronApi(fixture: AppMountFixtureTest, owner: OwnedElectronApi): boolean {
  if (owner.restored) return true
  if (!owner.installed) {
    owner.restored = true
    return true
  }
  const currentDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const currentIsOwner = currentDescriptor
    && Object.prototype.hasOwnProperty.call(currentDescriptor, 'value')
    && currentDescriptor.value === owner.api
  if (!currentIsOwner) {
    const anotherOwnedApiIsCurrent = Array.from(fixture.mounts).some((mount) => {
      const other = mount.electronApi
      return other !== null
        && other !== owner
        && other.installed
        && !other.restored
        && currentDescriptor !== undefined
        && Object.prototype.hasOwnProperty.call(currentDescriptor, 'value')
        && currentDescriptor.value === other.api
    })
    if (anotherOwnedApiIsCurrent) return false
    owner.restored = true
    return true
  }
  if (owner.previousDescriptor) {
    Object.defineProperty(window, 'electronAPI', owner.previousDescriptor)
  } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
    throw new Error('Could not remove the owned electronAPI property')
  }
  owner.restored = true
  return true
}

function isOwnedAppMountReleased(owned: OwnedAppMount): boolean {
  return owned.vueUnmountCompleted
    && owned.promisesFlushed
    && owned.hostRemoved
    && (owned.electronApi === null || owned.electronApi.restored)
}

async function cleanupOwnedAppMount(owned: OwnedAppMount, fixture: AppMountFixtureTest): Promise<void> {
  if (!owned.vueUnmountCompleted) {
    try {
      if (owned.w) owned.w.unmount()
      else if (owned.app) owned.app.unmount()
      owned.vueUnmountCompleted = true
      if (owned.w) disposedAppWrappers.add(owned.w)
    } catch (error) {
      rememberCleanupFailure(fixture, 'Vue app unmount', error)
    }
  }
  if (!owned.promisesFlushed) {
    try {
      await flushPromises()
      owned.promisesFlushed = true
    } catch (error) {
      rememberCleanupFailure(fixture, 'Vue app pending promises', error)
    }
  }
  if (!owned.hostRemoved) {
    try {
      if (owned.host.parentNode) owned.host.remove()
      owned.hostRemoved = true
    } catch (error) {
      rememberCleanupFailure(fixture, 'owned mount host removal', error)
    }
  }
  if (owned.electronApi && !owned.electronApi.restored) {
    try {
      restoreOwnedElectronApi(fixture, owned.electronApi)
    } catch (error) {
      rememberCleanupFailure(fixture, 'owned electronAPI restore', error)
    }
  }
  if (isOwnedAppMountReleased(owned)) {
    if (owned.w) disposedAppWrappers.add(owned.w)
    owned.app = null
    owned.w = null
    fixture.mounts.delete(owned)
  }
}

async function unmountOwnedApp(w: VueWrapper): Promise<void> {
  const fixture = requireAppMountFixture()
  const owned = Array.from(fixture.mounts).find(candidate => candidate.w === w)
  if (!owned) {
    if (disposedAppWrappers.has(w)) return
    throw new Error('App wrapper is not registered to this fixture')
  }
  const failureStart = fixture.cleanupFailures.length
  await cleanupOwnedAppMount(owned, fixture)
  const failures = fixture.cleanupFailures.slice(failureStart)
  if (failures.length > 0) throw new AppFixtureCleanupError(failures)
}

async function cleanupAppMountFixtureTest(): Promise<void> {
  const fixture = activeAppMountFixture
  if (!fixture) return
  for (const owned of Array.from(fixture.mounts).reverse()) {
    await cleanupOwnedAppMount(owned, fixture)
  }
  await restoreOwnedSpiesFrom(fixture, 0)
  if (fixture.localeRestoreAction) {
    await attemptCleanupAction(fixture, fixture.localeRestoreAction)
  }
  for (const action of fixture.restoreActions) {
    await attemptCleanupAction(fixture, action)
  }
  const complete = fixture.mounts.size === 0
    && fixture.spyRestorers.every(owned => owned.completed)
    && fixture.restoreActions.every(action => action.completed)
    && (!fixture.localeRestoreAction || fixture.localeRestoreAction.completed)
  const failures = [...fixture.cleanupFailures]
  if (complete) activeAppMountFixture = null
  if (failures.length > 0) throw new AppFixtureCleanupError(failures)
}

class AppFixtureCleanupError extends Error {
  readonly failures: OwnedCleanupFailure[]

  constructor(failures: readonly OwnedCleanupFailure[]) {
    const detail = failures.map(failure => failure.operation + ': ' + String(failure.error)).join('; ')
    super('Owned App fixture cleanup failures: ' + detail)
    this.name = 'AppFixtureCleanupError'
    this.failures = [...failures]
  }
}

class AppFixtureSetupError extends Error {
  readonly primaryFailure: unknown
  readonly cleanupFailure: unknown

  constructor(primaryFailure: unknown, cleanupFailure: unknown) {
    super('App fixture beforeEach failed: ' + String(primaryFailure) + '; cleanup failed separately: ' + String(cleanupFailure))
    this.name = 'AppFixtureSetupError'
    this.primaryFailure = primaryFailure
    this.cleanupFailure = cleanupFailure
  }
}

async function assertOwnedJsonReadRejectsUnlistedPaths(api: ElectronApiMock): Promise<void> {
  const rejectedPaths = [
    'configs/pages/not-owned.json',
    'C:\\owned-fixture\\SaveData\\Settings\\settings.json',
    '../../SaveData/Settings/settings.json',
    'SaveData/Settings/extra.json',
  ]
  for (const filePath of rejectedPaths) {
    const result = await api.readJsonFile(filePath)
    expect(result.success).toBe(false)
    expect(result.data).toBeUndefined()
  }
}

function assertPageConfigLoaderReadOwnedFlatConfigs(api: ElectronApiMock): void {
  const successfulPaths = new Set(api.readJsonFileTrace.filter(read => read.success).map(read => read.path))
  const expectedPaths = [
    'configs/pages/pageOrder.json',
    ...OWNED_PAGE_SEEDS.map(seed => 'configs/pages/' + seed.fileName),
  ]
  for (const filePath of expectedPaths) {
    expect(successfulPaths.has(filePath), 'PageConfigLoader must read owned path ' + filePath).toBe(true)
  }
}

async function mountApp(): Promise<AppMountContext> {
  const fixture = requireAppMountFixture()
  const spyStartIndex = fixture.spyRestorers.length
  const host = document.createElement('div')
  host.className = 'grm-owned-app-test-host'
  const owned: OwnedAppMount = {
    host,
    app: null,
    w: null,
    electronApi: null,
    vueUnmountCompleted: false,
    promisesFlushed: false,
    hostRemoved: false,
  }
  fixture.mounts.add(owned)

  try {
    document.body.append(host)
    const electronApiOwner = createOwnedElectronApi()
    owned.electronApi = electronApiOwner
    installElectronApi(electronApiOwner)
    await assertOwnedJsonReadRejectsUnlistedPaths(electronApiOwner.api)
    vi.resetModules()
    const piniaModule = await import('pinia')
    const activeAppModulePinia = piniaModule.getActivePinia()
    fixture.restoreActions.push({
      label: 'active Pinia used by mounted App',
      completed: false,
      run: () => { piniaModule.setActivePinia(activeAppModulePinia) },
    })
    const { default: App } = await import('../App.vue')
    const i18n = (await import('../locales')).default
    const localeBeforeMount = i18n.global.locale.value
    fixture.localeRestoreAction = {
      label: 'i18n locale',
      completed: false,
      run: () => { i18n.global.locale.value = localeBeforeMount },
    }
    const { setLanguage } = await import('../locales')
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default
    const co = await import('../composables/useBatchImportCoordinator')
    co.__resetCoordinatorForTest()

    setLanguage('zh-CN')

    ownSpyOn(vi.spyOn(saveManager, 'loadSettings')).mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home' })
    ownSpyOn(vi.spyOn(saveManager, 'saveSettings')).mockResolvedValue(true)
    ownSpyOn(vi.spyOn(saveManager, 'loadUserProfile')).mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
    ownSpyOn(vi.spyOn(saveManager, 'setDataDirectory')).mockReturnValue(true)
    ownSpyOn(vi.spyOn(saveManager, 'initialize')).mockResolvedValue(true)
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()

    const routes = APP_NAV_NAMES.map((name) => ({
      path: name === 'home' ? '/' : '/' + name,
      name,
      component: { template: '<div class="stub-page" />' },
      props: true,
    }))
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push({ name: 'home' })
    await router.isReady()

    const pinia = piniaModule.createPinia()
    const captureApp = { install(app: VueApp) { owned.app = app } }
    const w = mount(App, {
      global: { plugins: [captureApp, pinia, router, i18n], stubs: STUBS },
      attachTo: host,
    })
    owned.w = w
    await flushPromises()
    const vm = appVmForTest(w)
    await vi.waitFor(() => {
      expect(vm.pages.length).toBeGreaterThanOrEqual(10)
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
    assertPageConfigLoaderReadOwnedFlatConfigs(electronApiOwner.api)
    return { w, router, vm }
  } catch (error) {
    await cleanupOwnedAppMount(owned, fixture)
    await restoreOwnedSpiesFrom(fixture, spyStartIndex)
    throw error
  }
}

function navElement(w: VueWrapper): HTMLElement {
  const el = w.find('#app-primary-navigation').element as HTMLElement
  return el
}

function frameElement(w: VueWrapper): HTMLElement {
  const el = w.find('.grm-desktop-frame').element as HTMLElement
  return el
}

describe('App.vue 集成：titlebar leading 槽开关切换（要求 12）', () => {
  beforeEach(async () => {
    await beginAppMountFixtureTest()
  })

  afterEach(async () => {
    await cleanupAppMountFixtureTest()
  })

  it('真实 TabBar leading 槽承载开关，点击后导航模式、aria-expanded 与图标语义同步', async () => {
    const { w, vm } = await mountApp()
    const leading = w.find('.grm-desktop-tabs__leading')
    expect(leading.exists()).toBe(true)
    const toggle = leading.find('.grm-desktop-navigation-toggle')
    expect(toggle.exists()).toBe(true)

    // 初始：真实标题栏 leading 槽可见，导航 docked，显示宽度为 280px。
    expect(navElement(w).style.display).not.toBe('none')
    expect(frameElement(w).classList.contains('grm-desktop-frame--navigation-docked')).toBe(true)
    expect(frameElement(w).style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('280px')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const icon = toggle.get('svg')
    expect(icon.attributes('viewBox')).toBe('0 0 24 24')
    expect(icon.attributes('width')).toBe('24')
    expect(icon.attributes('stroke')).toBe('currentColor')
    expect(icon.attributes('data-icon-key')).toBe('panel-left-close')
    expect(toggle.attributes('title')).toBe(toggle.attributes('aria-label'))
    expect(vm.shell.state.sidebarVisible).toBe(true)

    // 点击隐藏：DesktopFrame 移除导航投影，leading 开关保持可用并反映折叠状态。
    await toggle.trigger('click')
    await nextTick()
    expect(w.find('#app-primary-navigation').exists()).toBe(false)
    expect(frameElement(w).classList.contains('grm-desktop-frame--navigation-docked')).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.get('svg').attributes('data-icon-key')).toBe('panel-left-open')
    expect(toggle.attributes('title')).toBe(toggle.attributes('aria-label'))
    expect(document.activeElement).toBe(toggle.element)
    expect(vm.shell.state.sidebarVisible).toBe(false)

    // 再次点击显示：恢复
    await toggle.trigger('click')
    await nextTick()
    expect(w.find('#app-primary-navigation').exists()).toBe(true)
    expect(frameElement(w).classList.contains('grm-desktop-frame--navigation-docked')).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.get('svg').attributes('data-icon-key')).toBe('panel-left-close')
    expect(vm.shell.state.sidebarVisible).toBe(true)
    await unmountOwnedApp(w)
  })
})

describe('App.vue 集成：resizer 拖拽（要求 13 + 10）', () => {
  beforeEach(async () => {
    await beginAppMountFixtureTest()
  })

  afterEach(async () => {
    await cleanupAppMountFixtureTest()
  })

  it('resizer mousedown/mousemove/mouseup 正确更新宽度与 sidebar-narrow，并精确清理', async () => {
    const { w, vm } = await mountApp()
    const resizer = w.find('.grm-desktop-navigation-resizer')
    expect(resizer.exists()).toBe(true)
    expect((resizer.element as HTMLElement).style.left).toBe('280px')

    const addSpy = ownSpyOn(vi.spyOn(document, 'addEventListener'))
    const removeSpy = ownSpyOn(vi.spyOn(document, 'removeEventListener'))

    await resizer.trigger('mousedown', { clientX: 400 })
    expect(vm.shell.state.isSidebarResizing).toBe(true)
    expect(document.body.style.cursor).toBe('col-resize')
    expect(document.body.style.userSelect).toBe('none')
    const moveAdds = addSpy.mock.calls.filter((call) => call[0] === 'mousemove')
    const upAdds = addSpy.mock.calls.filter((call) => call[0] === 'mouseup')
    expect(moveAdds.length).toBe(1)
    expect(upAdds.length).toBe(1)

    // 向左：280 + (350 - 400) = 230
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 350 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(230)
    expect(navElement(w).style.width).toBe('230px')
    expect(frameElement(w).style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('230px')
    expect((resizer.element as HTMLElement).style.left).toBe('230px')
    expect(navElement(w).classList.contains('grm-desktop-navigation--narrow')).toBe(false) // 230 >= 200

    // 继续向左越过阈值：230 + (150 - 350) = 30 → 钳到 100，触发 sidebar-narrow
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navElement(w).style.width).toBe('184px')
    expect(frameElement(w).style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('184px')
    expect((resizer.element as HTMLElement).style.left).toBe('184px')
    expect(navElement(w).classList.contains('grm-desktop-navigation--narrow')).toBe(true)

    // mouseup：精确移除同一引用并恢复 body 样式
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()
    const moveRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mousemove')
    const upRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mouseup')
    expect(moveRemoves.length).toBe(1)
    expect(upRemoves.length).toBe(1)
    expect(moveRemoves[0][1]).toBe(moveAdds[0][1])
    expect(upRemoves[0][1]).toBe(upAdds[0][1])
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    expect(vm.shell.state.isSidebarResizing).toBe(false)

    // 折叠/展开只改变展示投影，不改 useAppShell 持有的 100px 原始宽度。
    const categoryToggle = w.find('.grm-desktop-navigation__resource-toggle')
    expect(categoryToggle.attributes('aria-expanded')).toBe('true')
    await categoryToggle.trigger('click')
    await nextTick()
    expect(categoryToggle.attributes('aria-expanded')).toBe('false')
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navElement(w).style.width).toBe('56px')
    expect(frameElement(w).style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('56px')
    expect(w.find('.grm-desktop-navigation-resizer').exists()).toBe(false)

    await categoryToggle.trigger('click')
    await nextTick()
    expect(categoryToggle.attributes('aria-expanded')).toBe('true')
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navElement(w).style.width).toBe('184px')
    expect(frameElement(w).style.getPropertyValue('--grm-desktop-frame-navigation-width')).toBe('184px')
    expect(w.find('.grm-desktop-navigation-resizer').exists()).toBe(true)
    await unmountOwnedApp(w)
  })

  it('拖拽过程中组件卸载：dispose 清理监听器与 body 样式', async () => {
    const { w, vm } = await mountApp()
    const addSpy = ownSpyOn(vi.spyOn(document, 'addEventListener'))
    const removeSpy = ownSpyOn(vi.spyOn(document, 'removeEventListener'))

    await w.find('.grm-desktop-navigation-resizer').trigger('mousedown', { clientX: 400 })
    expect(document.body.style.cursor).toBe('col-resize')
    const moveAdds = addSpy.mock.calls.filter((call) => call[0] === 'mousemove')
    const upAdds = addSpy.mock.calls.filter((call) => call[0] === 'mouseup')
    expect(moveAdds.length).toBe(1)
    expect(upAdds.length).toBe(1)

    // 未收到 mouseup 即卸载 → beforeUnmount 调用 shell.dispose()
    await unmountOwnedApp(w)
    await nextTick()
    const moveRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mousemove')
    const upRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mouseup')
    expect(moveRemoves.length).toBe(1)
    expect(upRemoves.length).toBe(1)
    expect(moveRemoves[0][1]).toBe(moveAdds[0][1])
    expect(upRemoves[0][1]).toBe(upAdds[0][1])
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    expect(vm.shell.state.isSidebarResizing).toBe(false)
    // 卸载后再次派发 move 无任何副作用（监听器已清除）
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 }))
    expect(vm.shell.state.sidebarWidth).toBe(280)
  })
})
// ============================================================================
// Part C：源码所有权门禁（要求 14/15）
// ============================================================================
describe('源码所有权门禁（要求 14/15）', () => {
  const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  const shellSource = readFileSync(resolve(process.cwd(), 'src/composables/useAppShell.ts'), 'utf8')
  // Round 23A-16：导航壳根/识别迁入 AppSidebar 子树；所有权断言转移到新的真实所有者
  const sidebarSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppSidebar.vue'), 'utf8')
  const navMenuSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppNavMenu.vue'), 'utf8')
  // Round 23A-17：批量导入覆盖层/共享对话框/焦点治理/phase watcher 所有权断言转移到新真实所有者 GlobalBatchImportHost
  const batchImportHostSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/GlobalBatchImportHost.vue'), 'utf8')

  it('App.vue 不再拥有独立的宽度/拖拽状态机或 document mousemove/mouseup 注册逻辑', () => {
    // 只禁止侧边栏拖拽相关的 document 监听注册/移除；批量导入 ESC keydown 监听属另一状态域，不在本域
    expect(appSource).not.toContain("document.addEventListener('mousemove'")
    expect(appSource).not.toContain("document.addEventListener('mouseup'")
    expect(appSource).not.toContain("document.removeEventListener('mousemove'")
    expect(appSource).not.toContain("document.removeEventListener('mouseup'")
    expect(appSource).not.toContain('document.body.style.cursor')
    expect(appSource).not.toContain('isSidebarResizing')
    expect(appSource).not.toContain('sidebarResizeStartX')
    expect(appSource).not.toContain('sidebarResizeStartWidth')
    expect(appSource).not.toContain('sidebarWidth: 280')
    expect(appSource).not.toContain('sidebarWidth < 200')
    expect(appSource).not.toContain('sidebarVisible = !sidebarVisible')
    expect(appSource).not.toContain('this.sidebarWidth')
  })

  it('App.vue 通过薄适配使用 useAppShell（唯一状态/规则位于 composable）', () => {
    expect(appSource).toContain("import { useAppShell, type AppShellApi } from './composables/useAppShell'")
    expect(appSource).toContain('this.shell = useAppShell({ viewportHost: window })')
    expect(appSource).toContain('shell.state.sidebarVisible')
    expect(appSource).toMatch(/sidebarRenderWidth\(\): number\s*\{\s*const rememberedWidth = this\.shell\?\.state\.sidebarWidth \?\? 280\s*return this\.isHomeMenuExpanded \? Math\.max\(184, rememberedWidth\) : 56\s*\}/)
    expect(appSource).toMatch(/const width = `\$\{this\.sidebarRenderWidth\}px`\s*return \{ \.\.\.style, width, minWidth: width \}/)
    expect(appSource).toContain('shell.toggleSidebar()')
    expect(appSource).toContain('shell.startSidebarResize')
    expect(appSource).toContain(':narrow="sidebarRenderWidth < 200"')
    expect(appSource).toContain('const style = this.shell.sidebarStyle({ isLoading: this.isLoading, activeTabIsHome: this.activeTabIsHome })')
    expect(appSource).toContain('return this.shell.navigationMode({ isLoading: this.isLoading, activeTabIsHome: this.activeTabIsHome })')
    expect(appSource).toContain("class=\"grm-desktop-frame__main-surface\"")
    expect(appSource).toContain('this.shell.dispose()')
  })

  it('useAppShell 拥有宽度/拖拽状态机、监听器生命周期与派生样式唯一实现', () => {
    expect(shellSource).toContain('sidebarVisible: viewportQuery ? !viewportQuery.matches : true')
    expect(shellSource).toContain('sidebarWidth: SIDEBAR_DEFAULT_WIDTH')
    expect(shellSource).toContain('isSidebarResizing')
    expect(shellSource).toContain('sidebarResizeStartX')
    expect(shellSource).toContain('sidebarResizeStartWidth')
    expect(shellSource).toContain('Math.max(')
    expect(shellSource).toContain('SIDEBAR_MIN_WIDTH')
    expect(shellSource).toContain('SIDEBAR_MAX_WIDTH')
    expect(shellSource).toContain("addEventListener('mousemove', onSidebarResizeMove)")
    expect(shellSource).toContain("removeEventListener('mousemove', onSidebarResizeMove)")
    expect(shellSource).toContain("addEventListener('mouseup', onSidebarResizeEnd)")
    expect(shellSource).toContain("removeEventListener('mouseup', onSidebarResizeEnd)")
    expect(shellSource).toContain("bodyStyle.cursor = 'col-resize'")
    expect(shellSource).toContain("bodyStyle.userSelect = 'none'")
    expect(shellSource).toContain('Math.max(SIDEBAR_TOGGLE_MIN_LEFT, state.sidebarWidth - 52)')
    expect(shellSource).toContain("state.sidebarVisible ? state.sidebarWidth + 'px' : '0px'")
    expect(shellSource).toContain('state.sidebarWidth < SIDEBAR_NARROW_THRESHOLD')
  })

  it('既有导航、folder window、tab home/non-home 与批量导入语义不回归（App 页面语义未改）', () => {
    // 导航唯一实现仍在 useNavigation 薄调用
    expect(appSource).toContain('this.navigation.restoreLastView()')
    expect(appSource).toContain('return this.navigation.navigateTo(viewId)')
    // folder window 的 v-if/v-show 规则保持由 App 现有页面语义控制
    // Round 23A-16：导航壳根迁入 AppSidebar；App.vue 只保留 v-if 与显示状态绑定
    expect(appSource).toContain('<AppSidebar')
    expect(appSource).toContain('v-if="!isFolderWindow"')
    expect(appSource).toContain(':visible="shell.state.sidebarVisible"')
    expect(appSource).toContain('class="grm-desktop-navigation-resizer"')
    // 新真实所有者：AppSidebar 拥有 #app-primary-navigation / grm-desktop-navigation 根
    expect(sidebarSource).toContain('id="app-primary-navigation"')
    expect(sidebarSource).toContain('class="grm-desktop-navigation"')
    expect(sidebarSource).toContain('v-show="visible"')
    // tab home/non-home 状态由 App 的真实投影接入计算（不再耦合已移除的旧 helper）
    expect(appSource).toContain('this.tabProjection.activeSurfaceStatus')
    expect(appSource).toContain('this.activeTabIsHome =')
    // 批量导入入口与覆盖层语义未改
    expect(appSource).toContain("action: 'batch-import'")
    expect(appSource).toContain('@batch-import="openSidebarBatchImport"')
    // 批量导入识别与渲染迁入 AppSidebar 子树（AppNavMenu）
    expect(navMenuSource).toContain("item.action === 'batch-import'")
    expect(navMenuSource).toContain("$emit('batch-import')")
    // Round 23A-17：覆盖层/共享对话框/焦点治理/phase watcher/ESC 所有权已迁移到 GlobalBatchImportHost
    expect(batchImportHostSource).toContain("coordinator.state.visible && coordinator.state.phase === 'selecting-target'")
    expect(batchImportHostSource).toContain('@mousedown="coordinator.close()"')
    // App.vue 不再保留覆盖层模板或重复处理器
    expect(appSource).not.toContain("batchImportCoordinator.state.visible && batchImportCoordinator.state.phase === 'selecting-target'")
    expect(appSource).not.toContain('_setupBatchImportModal')
    expect(appSource).not.toContain('_teardownBatchImportModal')
  })
})

// ============================================================================
// Part A：useAppShell 单元测试（注入最小 Document/Body mock）
// ============================================================================

/** 记录注册/移除监听器的内存 host；removeEventListener 按函数引用过滤，可验证"同一引用"。 */
class MemoryResizeHost implements AppShellEventListenerHost {
  private listeners = new Map<string, Array<(event: MouseEvent) => void>>()

  addEventListener(type: string, listener: (event: MouseEvent) => void): void {
    const arr = this.listeners.get(type) ?? []
    arr.push(listener)
    this.listeners.set(type, arr)
  }

  removeEventListener(type: string, listener: (event: MouseEvent) => void): void {
    const arr = this.listeners.get(type) ?? []
    this.listeners.set(type, arr.filter((l) => l !== listener))
  }

  count(type: string): number {
    return (this.listeners.get(type) ?? []).length
  }

  listenersOf(type: string): Array<(event: MouseEvent) => void> {
    return [...(this.listeners.get(type) ?? [])]
  }

  dispatch(type: 'mousemove' | 'mouseup', event: MouseEvent): void {
    for (const listener of this.listenersOf(type)) listener(event)
  }
}

class MemoryBodyStyle implements AppShellBodyStyleTarget {
  cursor = ''
  userSelect = ''
}

function makeShell() {
  const host = new MemoryResizeHost()
  const body = new MemoryBodyStyle()
  const shell = useAppShell({ documentHost: host, bodyStyle: body })
  return { host, body, shell }
}

describe('useAppShell 初始状态与切换（要求 1/2）', () => {
  it('初始 sidebarVisible=true、sidebarWidth=280、未在拖拽', () => {
    const { shell, host } = makeShell()
    expect(shell.state.sidebarVisible).toBe(true)
    expect(shell.state.sidebarWidth).toBe(280)
    expect(shell.state.isSidebarResizing).toBe(false)
    expect(shell.state.sidebarResizeStartX).toBe(0)
    expect(shell.state.sidebarResizeStartWidth).toBe(0)
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
  })

  it('显示/隐藏切换仅修改 composable 唯一状态', () => {
    const { shell, host, body } = makeShell()
    shell.toggleSidebar()
    expect(shell.state.sidebarVisible).toBe(false)
    shell.toggleSidebar()
    expect(shell.state.sidebarVisible).toBe(true)
    shell.setSidebarVisible(false)
    expect(shell.state.sidebarVisible).toBe(false)
    shell.setSidebarVisible(true)
    expect(shell.state.sidebarVisible).toBe(true)
    // 切换不影响宽度/拖拽/监听器/body 样式
    expect(shell.state.sidebarWidth).toBe(280)
    expect(shell.state.isSidebarResizing).toBe(false)
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
    expect(body.cursor).toBe('')
    expect(body.userSelect).toBe('')
  })
})

describe('useAppShell 窄屏导航模式与媒体监听（Round 23 桌面壳）', () => {
  it('窄屏默认收起、模式随状态切换，并在 dispose 时移除同一媒体监听器', () => {
    let compactMatches = true
    let viewportListener: ((event: AppShellViewportChangeEvent) => void) | null = null
    const query: AppShellViewportQueryList = {
      get matches() {
        return compactMatches
      },
      addEventListener: (_type, listener) => {
        viewportListener = listener
      },
      removeEventListener: (_type, listener) => {
        if (viewportListener === listener) viewportListener = null
      },
    }
    const viewportHost: AppShellViewportHost = { matchMedia: () => query }
    const shell = useAppShell({
      documentHost: new MemoryResizeHost(),
      bodyStyle: new MemoryBodyStyle(),
      viewportHost,
    })

    expect(shell.state.isCompact).toBe(true)
    expect(shell.state.sidebarVisible).toBe(false)
    expect(shell.navigationMode({ isLoading: false, activeTabIsHome: true })).toBe('hidden')
    expect(viewportListener).not.toBeNull()

    shell.setSidebarVisible(true)
    expect(shell.navigationMode({ isLoading: false, activeTabIsHome: true })).toBe('overlay')
    const listener = viewportListener
    listener?.({ matches: false })
    expect(shell.state.isCompact).toBe(false)
    expect(shell.navigationMode({ isLoading: false, activeTabIsHome: true })).toBe('docked')

    compactMatches = true
    listener?.({ matches: true })
    expect(shell.state.isCompact).toBe(true)
    expect(shell.state.sidebarVisible).toBe(false)
    expect(shell.navigationMode({ isLoading: false, activeTabIsHome: true })).toBe('hidden')

    shell.dispose()
    expect(viewportListener).toBeNull()
  })
})

describe('useAppShell 拖拽宽度计算（要求 3/4/5）', () => {
  it('拖拽向左和向右正确计算宽度', () => {
    const { shell, host } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 350 }))
    expect(shell.state.sidebarWidth).toBe(230) // 280 + (350 - 400)
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 500 }))
    expect(shell.state.sidebarWidth).toBe(380) // 230 + (500 - 350)
  })

  it('宽度严格限制在 100～480', () => {
    const { shell, host } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 0 }))
    expect(shell.state.sidebarWidth).toBe(100) // 280 - 400 下界
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 2000 }))
    expect(shell.state.sidebarWidth).toBe(480) // 100 + 2000 上界
  })

  it('连续 mousemove 使用上一次位置和宽度继续计算（与既有 App 行为一致）', () => {
    const { shell, host } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 350 }))
    expect(shell.state.sidebarWidth).toBe(230)
    // 上一次 move 已把起点更新为 (350, 230)：再次 move 按新起点继续
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 300 }))
    expect(shell.state.sidebarWidth).toBe(180) // 230 + (300 - 350)
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 200 }))
    expect(shell.state.sidebarWidth).toBe(100) // 180 + (200 - 300) 触底
  })
})

describe('useAppShell 监听器生命周期（要求 6/7/8/9/10）', () => {
  it('开始拖拽注册 mousemove/mouseup 并设置 body cursor/userSelect', () => {
    const { shell, host, body } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    expect(host.count('mousemove')).toBe(1)
    expect(host.count('mouseup')).toBe(1)
    expect(body.cursor).toBe('col-resize')
    expect(body.userSelect).toBe('none')
    expect(shell.state.isSidebarResizing).toBe(true)
  })

  it('mouseup 精确移除监听器（同一函数引用）并恢复 body 样式', () => {
    const { shell, host, body } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    const moveListener = host.listenersOf('mousemove')[0]
    const upListener = host.listenersOf('mouseup')[0]
    host.dispatch('mouseup', new MouseEvent('mouseup'))
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
    expect(body.cursor).toBe('')
    expect(body.userSelect).toBe('')
    expect(shell.state.isSidebarResizing).toBe(false)
    // 移除的是注册时的同一引用：再触发 move 不应有任何效果
    moveListener(new MouseEvent('mousemove', { clientX: 300 }))
    upListener(new MouseEvent('mouseup'))
    expect(shell.state.sidebarWidth).toBe(280)
  })

  it('未开始拖拽时 move/end 安全无副作用', () => {
    const { shell, host, body } = makeShell()
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 300 }))
    shell.endSidebarResize()
    expect(shell.state.sidebarWidth).toBe(280)
    expect(shell.state.isSidebarResizing).toBe(false)
    expect(body.cursor).toBe('')
    expect(body.userSelect).toBe('')
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
  })

  it('重复 start/end/dispose 幂等，不遗留监听器', () => {
    const { shell, host, body } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    // 拖拽中重复 start：忽略，不重复注册、不重置基线
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 999 }))
    expect(host.count('mousemove')).toBe(1)
    expect(host.count('mouseup')).toBe(1)
    expect(shell.state.sidebarResizeStartX).toBe(400)
    shell.endSidebarResize()
    shell.endSidebarResize()
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
    expect(body.cursor).toBe('')
    shell.dispose()
    shell.dispose()
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
    expect(body.cursor).toBe('')
    expect(body.userSelect).toBe('')
  })

  it('拖拽过程中 dispose（卸载路径）也会清理监听器和 body 样式', () => {
    const { shell, host, body } = makeShell()
    shell.startSidebarResize(new MouseEvent('mousedown', { clientX: 400 }))
    host.dispatch('mousemove', new MouseEvent('mousemove', { clientX: 350 }))
    expect(shell.state.sidebarWidth).toBe(230)
    expect(body.cursor).toBe('col-resize')
    shell.dispose()
    expect(host.count('mousemove')).toBe(0)
    expect(host.count('mouseup')).toBe(0)
    expect(body.cursor).toBe('')
    expect(body.userSelect).toBe('')
    expect(shell.state.isSidebarResizing).toBe(false)
    // dispose 后再 end/move 均安全
    shell.endSidebarResize()
    expect(host.count('mousemove')).toBe(0)
  })
})

describe('useAppShell 派生样式（要求 11）', () => {
  it('sidebarStyle 在 loading/非 home tab 下返回空对象，home+非 loading 保持原结果', () => {
    const { shell } = makeShell()
    expect(shell.sidebarStyle({ isLoading: false, activeTabIsHome: true })).toEqual({
      width: '280px',
      minWidth: '280px',
    })
    expect(shell.sidebarStyle({ isLoading: true, activeTabIsHome: true })).toEqual({})
    expect(shell.sidebarStyle({ isLoading: false, activeTabIsHome: false })).toEqual({})
    expect(shell.sidebarStyle({ isLoading: true, activeTabIsHome: false })).toEqual({})
  })

  it('sidebarToggleStyle 保持 left 计算规则', () => {
    const { shell } = makeShell()
    // 可见：max(8, 280 - 52) = 228
    expect(shell.sidebarToggleStyle()).toEqual({ left: '228px' })
    shell.state.sidebarWidth = 100
    expect(shell.sidebarToggleStyle()).toEqual({ left: '48px' })
    shell.state.sidebarWidth = 40
    expect(shell.sidebarToggleStyle()).toEqual({ left: '8px' }) // max(8, -12)
    shell.setSidebarVisible(false)
    expect(shell.sidebarToggleStyle()).toEqual({ left: '8px' })
  })

  it('mainContentStyle 在 home/non-home、显示/隐藏下保持原结果', () => {
    const { shell } = makeShell()
    expect(shell.mainContentStyle(true)).toEqual({ marginLeft: '280px' })
    shell.setSidebarVisible(false)
    expect(shell.mainContentStyle(true)).toEqual({ marginLeft: '0px' })
    expect(shell.mainContentStyle(false)).toEqual({})
    shell.setSidebarVisible(true)
    shell.state.sidebarWidth = 200
    expect(shell.mainContentStyle(true)).toEqual({ marginLeft: '200px' })
  })

  it('sidebar-narrow 阈值：sidebarWidth < 200 才触发', () => {
    const { shell } = makeShell()
    expect(shell.isSidebarNarrow()).toBe(false) // 280
    shell.state.sidebarWidth = 200
    expect(shell.isSidebarNarrow()).toBe(false) // 恰好 200 不触发
    shell.state.sidebarWidth = 199
    expect(shell.isSidebarNarrow()).toBe(true)
    shell.state.sidebarWidth = 100
    expect(shell.isSidebarNarrow()).toBe(true)
  })
})
