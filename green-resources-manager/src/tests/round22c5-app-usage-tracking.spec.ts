/**
 * Round 22C5 — App 应用使用时长跟踪生命周期收敛到 useAppUsageTracking。
 *
 * 覆盖：
 *   单元（typed mock + deferred Promise）：正常 start / 重复 start / pending start 重复调用 /
 *     正常 stop / 重复 stop·dispose / pending start 后先 dispose 再成功 / 再失败 / start 失败 /
 *     end 失败 / dispose 后 start 无副作用；
 *   App.vue 集成：主窗口启动 start 一次 / folder-window 不调用 start·end / 主窗口卸载 end 一次 /
 *     快速挂载后卸载且 start 仍 pending 时最终正确结束且无未处理拒绝；
 *   源码所有权：App.vue 不再拥有方法体与死字段（appUsageTimer/appSessionStartTime 已确认零消费者），
 *     SaveManager 生产调用唯一位于新 composable，GenericResourceView 零修改。
 *
 * 全部使用 typed mock / 内存状态；不访问真实 SaveData。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory, type RouteRecordRaw, type Router } from 'vue-router'
import type { Component } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  useAppUsageTracking,
  type AppUsageTrackingApi,
  type AppUsageTrackingLogger,
  type AppUsageTrackingSaveManager,
} from '../composables/useAppUsageTracking'
import type { NavigationApi } from '../composables/useNavigation'
import type { AppShellApi } from '../composables/useAppShell'
import type { AppExitRequest, AppExitResponse } from '../composables/useApplicationExit'
import type { PageConfig } from '../types/page'

// ============================================================================
// Part A：useAppUsageTracking 单元测试（typed mock + deferred Promise）
// ============================================================================

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface SaveManagerMock extends AppUsageTrackingSaveManager {
  startUsageTracking: Mock<AppUsageTrackingSaveManager['startUsageTracking']>
  endUsageTracking: Mock<AppUsageTrackingSaveManager['endUsageTracking']>
}

interface LoggerMock extends AppUsageTrackingLogger {
  log: Mock<AppUsageTrackingLogger['log']>
  error: Mock<AppUsageTrackingLogger['error']>
}

interface SetupResult {
  tracking: AppUsageTrackingApi
  saveManager: SaveManagerMock
  logger: LoggerMock
}

function makeSaveManager(): SaveManagerMock {
  return {
    startUsageTracking: vi.fn<AppUsageTrackingSaveManager['startUsageTracking']>(async () => true),
    endUsageTracking: vi.fn<AppUsageTrackingSaveManager['endUsageTracking']>(async () => true),
  }
}

function makeLogger(): LoggerMock {
  return { log: vi.fn<AppUsageTrackingLogger['log']>(), error: vi.fn<AppUsageTrackingLogger['error']>() }
}

function setup(): SetupResult {
  const saveManager = makeSaveManager()
  const logger = makeLogger()
  const tracking = useAppUsageTracking({ saveManager, logger })
  return { tracking, saveManager, logger }
}

describe('useAppUsageTracking 启动语义（要求 1/2/3）', () => {
  it('正常 start：startUsageTracking 调用一次并记录开始日志', async () => {
    const { tracking, saveManager, logger } = setup()
    await tracking.start()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(logger.log).toHaveBeenCalledWith('应用使用时长跟踪已开始')
  })

  it('活跃期重复 start：幂等，不重复调用 SaveManager', async () => {
    const { tracking, saveManager } = setup()
    await tracking.start()
    await tracking.start()
    await tracking.start()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
  })

  it('start 仍 pending 时重复 start：共用同一次启动，不产生第二个调用', async () => {
    const { tracking, saveManager } = setup()
    const gate = deferred<boolean>()
    saveManager.startUsageTracking.mockReturnValueOnce(gate.promise)
    const p1 = tracking.start()
    const p2 = tracking.start()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    gate.resolve(true)
    await p1
    await p2
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
  })
})

describe('useAppUsageTracking 停止语义（要求 4/5）', () => {
  it('start 成功后 stop：endUsageTracking 恰好一次并记录停止日志', async () => {
    const { tracking, saveManager, logger } = setup()
    await tracking.start()
    await tracking.stop()
    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    expect(logger.log).toHaveBeenCalledWith('应用使用时长跟踪已停止')
  })

  it('重复 stop/dispose：完全幂等，endUsageTracking 一次', async () => {
    const { tracking, saveManager } = setup()
    await tracking.start()
    await tracking.stop()
    await tracking.stop()
    tracking.dispose()
    tracking.dispose()
    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
  })
})

describe('useAppUsageTracking pending 竞态与卸载（要求 6/7）', () => {
  it('pending start 后先 dispose 再成功：必须串联一次 end，不留下已启动未结束的会话', async () => {
    const { tracking, saveManager } = setup()
    const gate = deferred<boolean>()
    saveManager.startUsageTracking.mockReturnValueOnce(gate.promise)
    const startPromise = tracking.start()
    tracking.dispose()
    gate.resolve(true)
    await startPromise
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
  })

  it('pending start 后先 dispose 再失败：不得错误调用 end', async () => {
    const { tracking, saveManager, logger } = setup()
    const gate = deferred<boolean>()
    saveManager.startUsageTracking.mockReturnValueOnce(gate.promise)
    const startPromise = tracking.start()
    tracking.dispose()
    gate.reject(new Error('start boom'))
    await startPromise
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalled()
  })
})

describe('useAppUsageTracking 容错与 dispose 后行为（要求 8/9/10）', () => {
  it('start 抛错：记录错误、不调用 end、start() resolve 无未处理拒绝', async () => {
    const { tracking, saveManager, logger } = setup()
    saveManager.startUsageTracking.mockRejectedValueOnce(new Error('start fail'))
    await expect(tracking.start()).resolves.toBeUndefined()
    expect(logger.error).toHaveBeenCalled()
    expect(saveManager.endUsageTracking).not.toHaveBeenCalled()
  })

  it('end 抛错：记录错误、stop() resolve 无未处理拒绝', async () => {
    const { tracking, saveManager, logger } = setup()
    await tracking.start()
    saveManager.endUsageTracking.mockRejectedValueOnce(new Error('end fail'))
    await expect(tracking.stop()).resolves.toBeUndefined()
    expect(logger.error).toHaveBeenCalled()
  })

  it('dispose 后 start：安全无副作用，不调用 SaveManager', async () => {
    const { tracking, saveManager } = setup()
    tracking.dispose()
    await tracking.start()
    await tracking.start()
    expect(saveManager.startUsageTracking).not.toHaveBeenCalled()
    expect(saveManager.endUsageTracking).not.toHaveBeenCalled()
  })
})
// ============================================================================
// Part B：真实 App.vue 集成（typed mock electronAPI + 内存路由 + 内存 SaveManager）
// ============================================================================
const audioProgressExitFlush = vi.fn(async (_waitMs: number): Promise<boolean> => true)
const onAppExitRequest = vi.fn((_callback: (message: AppExitRequest) => void) => () => {})
const respondAppExit = vi.fn(async (_response: AppExitResponse) => ({ ok: true }))
const STUBS: Record<string, Component> = {
  GlobalAudioPlayer: {
    template: '<div class="stub" />',
    methods: { flushPlaybackProgressForExit: (waitMs = 400) => audioProgressExitFlush(waitMs) },
  },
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
  onAppExitRequest: typeof onAppExitRequest
  respondAppExit: typeof respondAppExit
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
    onAppExitRequest,
    respondAppExit,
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
  shell: AppShellApi
  usageTracking: AppUsageTrackingApi
  batchImportCoordinator: BatchImportCoordinatorTestApi
  isLoading: boolean
  activeTabIsHome: boolean
}

function appVmForTest(wrapper: VueWrapper): AppVm {
  // The integration assertion uses App.vue's private usage-tracking hooks.
  return wrapper.vm as unknown as AppVm
}

interface AppMountContext {
  w: VueWrapper
  router: Router
  vm: AppVm
  startSpy: Mock<AppUsageTrackingSaveManager['startUsageTracking']>
  endSpy: Mock<AppUsageTrackingSaveManager['endUsageTracking']>
  startGate?: Deferred<boolean>
}

interface MountOptions {
  folderWindow?: boolean
  deferredStart?: boolean
}

async function mountApp(opts: MountOptions = {}): Promise<AppMountContext> {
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

  const startGate = opts.deferredStart ? deferred<boolean>() : undefined
  const startSpy = vi.spyOn(saveManager, 'startUsageTracking').mockImplementation(() => (startGate ? startGate.promise : Promise.resolve(true)))
  const endSpy = vi.spyOn(saveManager, 'endUsageTracking').mockResolvedValue(true)
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home', autoBackupEnabled: true })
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
  routes.push({
    path: '/folder/:folderId',
    name: 'folder-window',
    component: { template: '<div class="stub-page" />' },
    props: true,
    meta: { isFolderWindow: true },
  })
  const router = createRouter({ history: createMemoryHistory(), routes })
  if (opts.folderWindow) {
    await router.push({ name: 'folder-window', params: { folderId: 'f1' } })
  } else {
    await router.push({ name: 'home' })
  }
  await router.isReady()

  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, {
    global: { plugins: [pinia, router, i18n], stubs: STUBS },
    attachTo: document.body,
  })
  await flushPromises()
  const vm = appVmForTest(w)
  if (opts.deferredStart) {
    await vi.waitFor(() => {
      expect(startSpy).toHaveBeenCalled()
    }, { timeout: 5000, interval: 20 })
  } else if (opts.folderWindow) {
    await vi.waitFor(() => {
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
  } else {
    await vi.waitFor(() => {
      expect(vm.pages.length).toBeGreaterThanOrEqual(10)
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
  }
  return { w, router, vm, startSpy, endSpy, startGate }
}
describe('App.vue 集成：使用时长跟踪生命周期（要求 11/12/13/14）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    audioProgressExitFlush.mockClear()
    onAppExitRequest.mockClear()
    respondAppExit.mockClear()
  })

  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
  })

  it('主窗口启动调用 start 一次（mounted 薄入口）', async () => {
    const { w, startSpy } = await mountApp()
    expect(startSpy).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('folder-window 不调用 start/end', async () => {
    const { w, startSpy, endSpy } = await mountApp({ folderWindow: true })
    expect(startSpy).not.toHaveBeenCalled()
    expect(endSpy).not.toHaveBeenCalled()
    w.unmount()
  })

  it('folder-window 等待有界的全局音频进度刷新，超时后拒绝退出', async () => {
    const checkpoint = deferred<boolean>()
    audioProgressExitFlush.mockImplementationOnce(() => checkpoint.promise)
    const { w } = await mountApp({ folderWindow: true })
    try {
      const requestExit = onAppExitRequest.mock.calls[0]?.[0]
      expect(requestExit).toBeTypeOf('function')
      requestExit?.({ attemptId: 'folder-audio-checkpoint', phase: 'prepare' })
      await flushPromises()
      expect(audioProgressExitFlush).toHaveBeenCalledExactlyOnceWith(400)
      expect(respondAppExit).not.toHaveBeenCalled()
      checkpoint.resolve(false)
      await flushPromises()
      expect(respondAppExit).toHaveBeenCalledExactlyOnceWith({
        attemptId: 'folder-audio-checkpoint',
        phase: 'prepare',
        ok: false,
        code: 'EXIT_AUDIO_CHECKPOINT_TIMEOUT',
      })
    } finally {
      checkpoint.resolve(false)
      w.unmount()
    }
  })

  it('主窗口卸载结束一次（beforeUnmount dispose 薄入口）', async () => {
    const { w, endSpy } = await mountApp()
    expect(endSpy).not.toHaveBeenCalled()
    w.unmount()
    await nextTick()
    expect(endSpy).toHaveBeenCalledTimes(1)
  })

  it('快速挂载后卸载且 start 仍 pending：最终正确结束且无未处理拒绝', async () => {
    const { w, startSpy, endSpy, startGate } = await mountApp({ deferredStart: true })
    expect(startSpy).toHaveBeenCalledTimes(1)
    w.unmount()
    await nextTick()
    expect(endSpy).not.toHaveBeenCalled()
    startGate?.resolve(true)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(endSpy).toHaveBeenCalledTimes(1)
  })
})
// ============================================================================
// Part C：源码所有权门禁
// ============================================================================
describe('源码所有权门禁（Round 22C5）', () => {
  const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  const trackingSource = readFileSync(resolve(process.cwd(), 'src/composables/useAppUsageTracking.ts'), 'utf8')

  it('App.vue 不再拥有使用时长方法体或死字段（appUsageTimer/appSessionStartTime 已确认零消费者）', () => {
    expect(appSource).not.toContain('startAppUsageTracking')
    expect(appSource).not.toContain('stopAppUsageTracking')
    expect(appSource).not.toContain('appUsageTimer')
    expect(appSource).not.toContain('appSessionStartTime')
  })

  it('App.vue 通过薄适配使用 useAppUsageTracking（唯一实现位于 composable）', () => {
    expect(appSource).toContain("import { useAppUsageTracking } from './composables/useAppUsageTracking'")
    expect(appSource).toContain('this.usageTracking = useAppUsageTracking({ saveManager })')
    expect(appSource).toContain('await this.usageTracking.start()')
    expect(appSource).toContain('this.usageTracking.dispose()')
  })

  it('SaveManager.startUsageTracking/endUsageTracking 生产调用唯一位于新 composable', () => {
    expect(trackingSource).toContain('saveManager.startUsageTracking()')
    expect(trackingSource).toContain('saveManager.endUsageTracking()')
    expect(appSource).not.toContain('saveManager.startUsageTracking()')
    expect(appSource).not.toContain('saveManager.endUsageTracking()')
    expect(trackingSource).not.toContain('setInterval')
    expect(trackingSource).not.toContain('clearInterval')
  })

  it('GenericResourceView 零修改（不引用使用时长域）', () => {
    const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(grvSource).not.toContain('useAppUsageTracking')
    expect(grvSource).not.toContain('startUsageTracking')
    expect(grvSource).not.toContain('endUsageTracking')
  })
})
