import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router, type RouteRecordRaw } from 'vue-router'
import type { Component } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  useNavigation,
  type NavigationApi,
  type NavigationRouter,
  type NavigationSaveManager,
  type NavigationSettings,
} from '../composables/useNavigation'
import type { PageConfig } from '../types/page'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(), toast: vi.fn(), native: vi.fn(), success: vi.fn(),
    error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  },
}))

const Stub = { template: '<div class="stub-page" />' }

const BASIC_ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Stub },
  { path: '/search', name: 'search', component: Stub },
  { path: '/games', name: 'games', component: Stub },
  { path: '/category/:categoryId', name: 'category-detail', component: Stub },
  { path: '/category-center', name: 'category-center', component: Stub },
  { path: '/folder/:folderId', name: 'folder-window', component: Stub, meta: { isFolderWindow: true } },
]

async function makeRouter(): Promise<Router> {
  const router = createRouter({ history: createMemoryHistory(), routes: BASIC_ROUTES })
  await router.push({ name: 'home' })
  await router.isReady()
  return router
}

type PushMock = Mock<NavigationRouter['push']>

function makePushMock(): { push: PushMock; router: NavigationRouter } {
  const push = vi.fn<NavigationRouter['push']>()
  return { push, router: { push } }
}

interface SaveManagerTestMock extends NavigationSaveManager {
  loadSettings: Mock<NavigationSaveManager['loadSettings']>
  saveSettings: Mock<NavigationSaveManager['saveSettings']>
  getStored(): NavigationSettings | null
}

function makeSaveManager(initial: NavigationSettings | null = {}): SaveManagerTestMock {
  let stored: NavigationSettings | null = initial === null ? null : { ...initial }
  const loadSettings = vi.fn<NavigationSaveManager['loadSettings']>(async () => (stored === null ? null : { ...stored }))
  const saveSettings = vi.fn<NavigationSaveManager['saveSettings']>(async (settings) => { stored = { ...settings }; return true })
  return { loadSettings, saveSettings, getStored: () => stored }
}

interface SetupNavOptions {
  hiddenViewIds?: string[]
  validViewIds?: string[]
  settings?: NavigationSettings | null
  pushMock?: PushMock
}

async function setupNav(opts: SetupNavOptions = {}) {
  const real = await makeRouter()
  const sm = makeSaveManager(opts.settings === undefined ? {} : opts.settings)
  const router: NavigationRouter = opts.pushMock ? { push: opts.pushMock } : real
  const nav = useNavigation({
    router,
    getRoute: () => real.currentRoute.value,
    saveManager: sm,
    getHiddenViewIds: () => opts.hiddenViewIds ?? [],
    getValidViewIds: () => opts.validViewIds ?? ['home', 'search', 'games'],
  })
  return { nav, real, sm }
}

describe('useNavigation unit tests', () => {
  it('navigateTo success', async () => {
    const { nav, real } = await setupNav()
    await nav.navigateTo('search')
    expect(real.currentRoute.value.name).toBe('search')
  })

  it('navigateTo unknown route falls back home, no unhandled rejection', async () => {
    const { nav, real } = await setupNav()
    await expect(nav.navigateTo('does-not-exist')).resolves.toBeUndefined()
    expect(real.currentRoute.value.name).toBe('home')
  })

  it('navigateTo push rejects and home fallback also rejects: still resolves', async () => {
    const push = vi.fn<NavigationRouter['push']>()
      .mockRejectedValueOnce(new Error('No match'))
      .mockRejectedValueOnce(new Error('home fail'))
    const { nav } = await setupNav({ pushMock: push })
    await expect(nav.navigateTo('unknown')).resolves.toBeUndefined()
    expect(push).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenNthCalledWith(1, { name: 'unknown' })
    expect(push).toHaveBeenNthCalledWith(2, { name: 'home' })
  })

  it('navigateTo home fallback sync-throws: still resolves', async () => {
    const push = vi.fn<NavigationRouter['push']>()
      .mockRejectedValueOnce(new Error('No match'))
      .mockImplementationOnce(() => { throw new Error('home throw') })
    const { nav } = await setupNav({ pushMock: push })
    await expect(nav.navigateTo('unknown')).resolves.toBeUndefined()
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('navigateTo ignores NavigationDuplicated', async () => {
    const push = vi.fn<NavigationRouter['push']>().mockRejectedValueOnce({ name: 'NavigationDuplicated' })
    const { nav } = await setupNav({ pushMock: push })
    await expect(nav.navigateTo('home')).resolves.toBeUndefined()
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'home' })
  })

  it('navigateToCustomCategory success enters category-detail', async () => {
    const { nav, real } = await setupNav()
    await nav.navigateToCustomCategory('cat-1')
    expect(real.currentRoute.value.name).toBe('category-detail')
    expect(real.currentRoute.value.params.categoryId).toBe('cat-1')
  })

  it('navigateToCustomCategory failure falls back to category-center', async () => {
    const push = vi.fn<NavigationRouter['push']>().mockRejectedValueOnce(new Error('no category')).mockResolvedValueOnce(undefined)
    const { nav } = await setupNav({ pushMock: push })
    await expect(nav.navigateToCustomCategory('cat-missing')).resolves.toBeUndefined()
    expect(push).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenNthCalledWith(1, { name: 'category-detail', params: { categoryId: 'cat-missing' } })
    expect(push).toHaveBeenNthCalledWith(2, { name: 'category-center' })
  })

  it('loadLastView restores valid lastView', async () => {
    const { nav } = await setupNav({ settings: { lastView: 'search' } })
    expect(await nav.loadLastView()).toBe('search')
  })

  it('loadLastView hidden page falls back home', async () => {
    const { nav } = await setupNav({ settings: { lastView: 'secret' }, hiddenViewIds: ['secret'] })
    expect(await nav.loadLastView()).toBe('home')
  })

  it('loadLastView nonexistent page falls back home', async () => {
    const { nav } = await setupNav({ settings: { lastView: 'ghost' } })
    expect(await nav.loadLastView()).toBe('home')
  })

  it('loadLastView restores dynamic resource page', async () => {
    const { nav } = await setupNav({ settings: { lastView: 'games' }, validViewIds: ['home', 'search', 'games'] })
    expect(await nav.loadLastView()).toBe('games')
  })

  it('loadLastView without settings falls back home', async () => {
    const { nav } = await setupNav({ settings: null })
    expect(await nav.loadLastView()).toBe('home')
  })

  it('restoreLastView restores valid static page via unified navigation', async () => {
    const { nav, real } = await setupNav({ settings: { lastView: 'search' } })
    await expect(nav.restoreLastView()).resolves.toBe('search')
    expect(real.currentRoute.value.name).toBe('search')
  })

  it('restoreLastView restores dynamic resource page', async () => {
    const { nav, real } = await setupNav({ settings: { lastView: 'games' }, validViewIds: ['home', 'search', 'games'] })
    await expect(nav.restoreLastView()).resolves.toBe('games')
    expect(real.currentRoute.value.name).toBe('games')
  })

  it('restoreLastView hidden or nonexistent lastView enters home', async () => {
    const hidden = await setupNav({ settings: { lastView: 'secret' }, hiddenViewIds: ['secret'] })
    await expect(hidden.nav.restoreLastView()).resolves.toBe('home')
    expect(hidden.real.currentRoute.value.name).toBe('home')
    const ghost = await setupNav({ settings: { lastView: 'ghost' } })
    await expect(ghost.nav.restoreLastView()).resolves.toBe('home')
    expect(ghost.real.currentRoute.value.name).toBe('home')
  })

  it('restoreLastView target push rejects: falls back home, no unhandled rejection', async () => {
    const push = vi.fn<NavigationRouter['push']>()
      .mockRejectedValueOnce(new Error('No match'))
      .mockResolvedValueOnce(undefined)
    const { nav } = await setupNav({ settings: { lastView: 'search' }, pushMock: push })
    await expect(nav.restoreLastView()).resolves.toBe('search')
    expect(push).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenNthCalledWith(1, { name: 'search' })
    expect(push).toHaveBeenNthCalledWith(2, { name: 'home' })
  })

  it('restoreLastView target push sync-throws and home push also fails: no unhandled rejection', async () => {
    const push = vi.fn<NavigationRouter['push']>()
      .mockImplementationOnce(() => { throw new Error('sync no match') })
      .mockRejectedValueOnce(new Error('home fail'))
    const { nav } = await setupNav({ settings: { lastView: 'search' }, pushMock: push })
    await expect(nav.restoreLastView()).resolves.toBe('search')
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('persistCurrentView writes lastView for normal route', async () => {
    const { nav, real, sm } = await setupNav()
    await real.push({ name: 'search' })
    await nav.persistCurrentView()
    expect(sm.saveSettings).toHaveBeenCalledTimes(1)
    expect(sm.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ lastView: 'search' }))
  })

  it('persistCurrentView does not write for folder window', async () => {
    const { nav, real, sm } = await setupNav()
    await real.push({ name: 'folder-window', params: { folderId: 'f1' } })
    await nav.persistCurrentView()
    expect(sm.saveSettings).not.toHaveBeenCalled()
  })

  it('saveCurrentView with null settings does not write', async () => {
    const { nav, sm } = await setupNav({ settings: null })
    await nav.saveCurrentView('search')
    expect(sm.saveSettings).not.toHaveBeenCalled()
  })

  it('composable does not own watcher: navigation alone does not write; explicit handler does', async () => {
    const { nav, real, sm } = await setupNav()
    await real.push({ name: 'search' })
    await flushPromises()
    expect(sm.saveSettings).not.toHaveBeenCalled()
    await nav.persistCurrentView()
    expect(sm.saveSettings).toHaveBeenCalledTimes(1)
  })
})
// ============================================================================
// Part B：真实 App.vue 集成（typed mock electronAPI + 内存路由 + 内存 SaveManager）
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

interface AppTestSettings {
  theme?: string
  backgroundImagePath?: string
  lastView?: string
}

interface SaveState {
  data: AppTestSettings
  lastViewWrites: string[]
}

function cloneSettings(settings: AppTestSettings): AppTestSettings {
  return { ...settings }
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
  setScreenshotKey: (key: string) => Promise<{ success: boolean }>
  getScreenshotKeyStatus: () => Promise<{ enabled: boolean }>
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
  batchImportCoordinator: BatchImportCoordinatorTestApi
}

function appVmForTest(wrapper: VueWrapper): AppVm {
  // This suite deliberately inspects App.vue's private integration surface; keep
  // that narrow contract typed while the dynamic .vue import retains its shim type.
  return wrapper.vm as unknown as AppVm
}

interface AppMountContext {
  w: VueWrapper
  router: Router
  vm: AppVm
  state: SaveState
}

async function mountApp(initialSettings: AppTestSettings = {}): Promise<AppMountContext> {
  installElectronApi()
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const co = await import('../composables/useBatchImportCoordinator')
  co.__resetCoordinatorForTest()

  setLanguage('zh-CN')

  const state: SaveState = {
    data: { theme: 'auto', backgroundImagePath: '', ...initialSettings },
    lastViewWrites: [],
  }
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => cloneSettings(state.data))
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    settings: cloneSettings(state.data),
    source: 'stored',
  }))
  vi.spyOn(saveManager, 'saveSettingsPatch').mockImplementation(async (patch) => {
    state.data = { ...state.data, ...patch }
    if (typeof patch.lastView === 'string') state.lastViewWrites.push(patch.lastView)
    return true
  })
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (settings: AppTestSettings) => {
    state.data = { ...state.data, ...settings }
    if (typeof settings.lastView === 'string') state.lastViewWrites.push(settings.lastView)
    return true
  })
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  const routes = APP_NAV_NAMES.map((name) => ({
    path: name === 'home' ? '/' : `/${name}`,
    name,
    component: Stub,
    props: true,
  }))
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push({ name: 'home' })
  await router.isReady()

  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, {
    global: { plugins: [pinia, router, i18n], stubs: STUBS },
    attachTo: document.body,
  })
  await flushPromises()
  const vm = appVmForTest(w)
  await vi.waitFor(() => {
    expect(vm.pages.length).toBeGreaterThanOrEqual(10)
  }, { timeout: 5000, interval: 20 })
  return { w, router, vm, state }
}

function lastViewWriteCount(state: SaveState, viewId: string): number {
  return state.lastViewWrites.filter((v) => v === viewId).length
}

function navButtonsByViewIdAndLabel(w: VueWrapper, viewId: string, ariaLabel: string): DOMWrapper<Element>[] {
  return w.findAll(`nav#app-primary-navigation button[data-view-id="${viewId}"][aria-label="${ariaLabel}"]`)
}

describe('App.vue integration: unified navigation entry, startup restore, single watcher', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
  })

  it('template click on nav item goes through navigation.navigateTo', async () => {
    const { w, router, vm } = await mountApp()
    try {
      const navSpy = vi.spyOn(vm.navigation, 'navigateTo')

      const searchButtons = navButtonsByViewIdAndLabel(w, 'search', '搜索')
      expect(searchButtons, 'sidebar should expose exactly one search nav button').toHaveLength(1)
      await searchButtons[0].trigger('click')
      await vi.waitFor(() => {
        expect(router.currentRoute.value.name).toBe('search')
      }, { timeout: 3000, interval: 20 })

      expect(navSpy).toHaveBeenCalledWith('search')
    } finally {
      w.unmount()
    }
  })

  it('BatchImportCoordinator navigateTo callback goes through navigation.navigateTo', async () => {
    const { w, router, vm } = await mountApp()
    const navSpy = vi.spyOn(vm.navigation, 'navigateTo')

    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 20 })

    const target = w.find('.target-page-item')
    expect(target.exists()).toBe(true)
    await target.trigger('click')

    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('navigating-to-target')
    }, { timeout: 3000, interval: 20 })

    const targetPageId = vm.batchImportCoordinator.state.targetPageId
    expect(targetPageId, 'coordinator should lock a target page id').toBeTruthy()
    await vi.waitFor(() => {
      expect(navSpy).toHaveBeenCalledWith(targetPageId)
    }, { timeout: 3000, interval: 20 })
    vm.batchImportCoordinator.close()
    await router.isReady()
    w.unmount()
  })

  it('startup restore enters valid static lastView via unified restore entry', async () => {
    const { w, router } = await mountApp({ lastView: 'search' })
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('search')
    }, { timeout: 3000, interval: 20 })
    w.unmount()
  })

  it('startup restore enters home for nonexistent lastView', async () => {
    const { w, router } = await mountApp({ lastView: 'ghost' })
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('home')
    }, { timeout: 3000, interval: 20 })
    w.unmount()
  })

  it('App source owns no second lastView push/catch fallback', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    expect(src).toContain('this.navigation.restoreLastView()')
    expect(src).not.toContain('{ name: lastView }')
  })

  it('App single watcher: each route switch writes lastView exactly once', async () => {
    const { w, router, state } = await mountApp()

    await router.push({ name: 'search' })
    await flushPromises()
    await vi.waitFor(() => {
      expect(lastViewWriteCount(state, 'search')).toBe(1)
    }, { timeout: 3000, interval: 20 })
    await flushPromises()
    expect(lastViewWriteCount(state, 'search')).toBe(1)
    w.unmount()
  })

  it('after unmount, route switches no longer write lastView', async () => {
    const { w, router, state } = await mountApp()

    await router.push({ name: 'search' })
    await flushPromises()
    await vi.waitFor(() => {
      expect(lastViewWriteCount(state, 'search')).toBe(1)
    }, { timeout: 3000, interval: 20 })

    w.unmount()
    await flushPromises()

    await router.push({ name: 'home' })
    await router.push({ name: 'search' })
    await flushPromises()
    expect(lastViewWriteCount(state, 'search')).toBe(1)
  })
})
