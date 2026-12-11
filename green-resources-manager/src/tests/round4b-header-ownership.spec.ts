/**
 * Round 4B — 剩余固定页面共享外壳与页头统一：App.vue 外壳 × 真实页面 集成测试
 *
 * 挂载真实 App.vue（真实路由 + 真实 i18n + 真实 configs/pages/*.json），
 * 8 个已迁移路由（home/search/favorites/category-center/recent/database/
 * resource-view/category-detail）使用真实页面组件，未迁移页面（help）用 stub。
 * mock electronAPI 必要边界，但不 mock AppPageHeader / AppStateBlock / AppChip /
 * 各页面组件 / App.vue currentViewOwnsHeader 判断逻辑（正是被测对象）。
 *
 * 覆盖：
 *   - 每个已迁移页面只有一个可见 AppPageHeader 标题、无全局 content-header、说明只出现一次
 *   - 原操作按钮位于 AppPageHeader actions 插槽
 *   - favorites/category-center 既有业务交互不回归（搜索框/创建按钮）
 *   - category-detail 带 params 正常渲染（无伪失败）
 *   - 未迁移页面（help）仍显示全局 content-header
 *   - 多路由连续切换无旧页头残留
 *   - 页面 loading/empty/error 状态使用 AppStateBlock（数据库/资源视图/最近浏览）
 *   - 四语言关键文案可渲染；正式 UI 无 Emoji
 * 全部只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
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

const CUSTOM_ID = 'custom-1234567890-deadbeef'

let api: Record<string, any> | undefined

type FixtureObservation = { name: string; elapsedMs: number }
type FixtureCleanup = { label: string; run: () => void }
type FixtureCleanupFailure = { label: string; error: unknown }
type FixtureOwner = {
  id: number
  generation: number
  name: string
  active: boolean
  diagnosticEnabled: boolean
  createdAt: number | undefined
  setupElapsedMs?: number
  currentStage: string | undefined
  currentStageStartedAt: number | undefined
  interruptedStage?: string
  status: string
  failureType?: string
  observations: FixtureObservation[]
  cleanups: FixtureCleanup[]
  cleanupErrors: string[]
  cleanupErrorDetails: FixtureCleanupFailure[]
  cleanupConflicts: string[]
  wrapper: any | undefined
  host: Element | null | undefined
  app: any | undefined
  router: any | undefined
  history: any | undefined
}

class FixtureCancelledError extends Error {
  constructor(ownerId: number) {
    super('Fixture owner ' + ownerId + ' was cancelled during teardown')
    this.name = 'FixtureCancelledError'
  }
}

let fixtureGeneration = 0
let nextFixtureOwnerId = 0
let fixtureOwners: FixtureOwner[] = []
let appShellSetupCount = 0
const fixtureOwnerByWrapper = new WeakMap<object, FixtureOwner>()

function createFixtureOwner(name: string, observeSetup = false): FixtureOwner {
  const diagnosticEnabled = observeSetup && process.env.GRM_HEADER_FIXTURE_DIAGNOSTIC === '1'
  const owner: FixtureOwner = {
    id: ++nextFixtureOwnerId,
    generation: fixtureGeneration,
    name,
    active: true,
    diagnosticEnabled,
    createdAt: diagnosticEnabled ? performance.now() : undefined,
    status: 'starting',
    observations: [],
    cleanups: [],
    cleanupErrors: [],
    cleanupErrorDetails: [],
    cleanupConflicts: [],
    currentStage: undefined,
    currentStageStartedAt: undefined,
    wrapper: undefined,
    host: undefined,
    app: undefined,
    router: undefined,
    history: undefined,
  }
  fixtureOwners.push(owner)
  return owner
}

function isFixtureOwnerActive(owner: FixtureOwner): boolean {
  return owner.active && owner.generation === fixtureGeneration
}

function finishFixtureAwait(owner: FixtureOwner): void {
  if (owner.diagnosticEnabled) {
    finishFixtureStage(owner)
  } else if (!isFixtureOwnerActive(owner)) {
    throw new FixtureCancelledError(owner.id)
  }
}

function beginFixtureStage(owner: FixtureOwner, name: string): void {
  if (!isFixtureOwnerActive(owner)) throw new FixtureCancelledError(owner.id)
  if (!owner.diagnosticEnabled) return
  finishFixtureStage(owner)
  owner.currentStage = name
  owner.currentStageStartedAt = owner.diagnosticEnabled ? performance.now() : undefined
}

function finishFixtureStage(owner: FixtureOwner, duringCleanup = false): void {
  if (!duringCleanup && !isFixtureOwnerActive(owner)) throw new FixtureCancelledError(owner.id)
  if (!owner.diagnosticEnabled) return
  if (!owner.currentStage) return
  if (owner.currentStageStartedAt !== undefined) {
    owner.observations.push({
      name: owner.currentStage,
      elapsedMs: Number((performance.now() - owner.currentStageStartedAt).toFixed(2)),
    })
  }
  owner.currentStage = undefined
  owner.currentStageStartedAt = undefined
}

function finishFixtureSetup(owner: FixtureOwner): void {
  finishFixtureStage(owner)
  if (owner.createdAt !== undefined) {
    owner.setupElapsedMs = Number((performance.now() - owner.createdAt).toFixed(2))
  }
  owner.status = 'fixture-ready'
}

function addFixtureCleanup(owner: FixtureOwner, label: string, run: () => void): void {
  owner.cleanups.push({ label, run })
}

function recordFixtureCleanupFailure(owner: FixtureOwner, label: string, error: unknown): void {
  owner.cleanupErrors.push(label + ': ' + errorType(error))
  owner.cleanupErrorDetails.push({ label, error })
}

function descriptorMatches(a?: PropertyDescriptor, b?: PropertyDescriptor): boolean {
  if (!a || !b) return a === b
  return a.configurable === b.configurable
    && a.enumerable === b.enumerable
    && a.writable === b.writable
    && a.value === b.value
    && a.get === b.get
    && a.set === b.set
}

type ElectronApiSnapshot = {
  descriptor: PropertyDescriptor | undefined
  value: any
  moduleApi: Record<string, any> | undefined
}

function captureElectronApiState(): ElectronApiSnapshot {
  const target = window as any
  return {
    descriptor: Object.getOwnPropertyDescriptor(target, 'electronAPI'),
    value: target.electronAPI,
    moduleApi: api,
  }
}

function recordElectronApiOwnership(
  owner: FixtureOwner,
  before: ElectronApiSnapshot,
  installedModuleApi: Record<string, any> | undefined,
): void {
  const target = window as any
  const installedDescriptor = Object.getOwnPropertyDescriptor(target, 'electronAPI')
  const installedValue = target.electronAPI
  const propertyChanged = !descriptorMatches(before.descriptor, installedDescriptor) || before.value !== installedValue
  const moduleChanged = before.moduleApi !== installedModuleApi
  if (!propertyChanged && !moduleChanged) return

  addFixtureCleanup(owner, 'electronAPI descriptor', () => {
    if (api === installedModuleApi) api = before.moduleApi
    if (!propertyChanged) return
    const currentDescriptor = Object.getOwnPropertyDescriptor(target, 'electronAPI')
    if (!descriptorMatches(currentDescriptor, installedDescriptor) || target.electronAPI !== installedValue) {
      owner.cleanupConflicts.push('electronAPI changed after this fixture installed it; preserved current value')
      return
    }
    if (before.descriptor) {
      Object.defineProperty(target, 'electronAPI', before.descriptor)
    } else if (!Reflect.deleteProperty(target, 'electronAPI')) {
      throw new Error('Owned electronAPI property could not be removed')
    }
  })
}

function installOwnedElectronApi(owner: FixtureOwner, install: () => void): void {
  const before = captureElectronApiState()
  let installError: unknown
  let installFailed = false
  try {
    install()
  } catch (error) {
    installError = error
    installFailed = true
  }
  let ownershipError: unknown
  let ownershipFailed = false
  try {
    recordElectronApiOwnership(owner, before, api)
  } catch (error) {
    ownershipError = error
    ownershipFailed = true
    owner.cleanupErrors.push('electronAPI ownership registration: ' + errorType(error))
  }
  if (installFailed) throw installError
  if (ownershipFailed) throw ownershipError
}

function installOwnedLanguage(
  owner: FixtureOwner,
  i18n: any,
  setLanguage: (language: string) => void,
): void {
  const locale = i18n.global.locale
  const previousLocale = locale.value
  const previousDocumentLanguage = document.documentElement.getAttribute('lang')
  const previousStoredLanguage = localStorage.getItem('app-language')

  addFixtureCleanup(owner, 'locale ref', () => {
    if (locale.value === previousLocale) return
    if (locale.value === 'zh-CN') locale.value = previousLocale
    else owner.cleanupConflicts.push('locale changed after this fixture set it; preserved current value')
  })
  addFixtureCleanup(owner, 'document language', () => {
    const current = document.documentElement.getAttribute('lang')
    if (current === previousDocumentLanguage) return
    if (current !== 'zh-CN') {
      owner.cleanupConflicts.push('document language changed after this fixture set it; preserved current value')
      return
    }
    if (previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', previousDocumentLanguage)
  })
  addFixtureCleanup(owner, 'stored language', () => {
    const current = localStorage.getItem('app-language')
    if (current === previousStoredLanguage) return
    if (current !== 'zh-CN') {
      owner.cleanupConflicts.push('stored language changed after this fixture set it; preserved current value')
      return
    }
    if (previousStoredLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', previousStoredLanguage)
  })

  setLanguage('zh-CN')
}

function errorType(error: unknown): string {
  return error instanceof Error ? error.name : typeof error
}

function cleanupFixtureOwner(owner: FixtureOwner): void {
  const wrapper = owner.wrapper
  const app = owner.app
  if (wrapper) {
    let alreadyUnmounted = false
    try {
      alreadyUnmounted = Boolean((wrapper as any).vm?.$?.isUnmounted)
    } catch {
      // Use the owned wrapper's unmount as the cleanup fallback.
    }
    if (!alreadyUnmounted) {
      try {
        wrapper.unmount()
      } catch (error) {
        recordFixtureCleanupFailure(owner, 'wrapper unmount', error)
        try {
          app?.unmount?.()
        } catch (fallbackError) {
          recordFixtureCleanupFailure(owner, 'captured App unmount fallback', fallbackError)
        }
      }
    }
    owner.wrapper = undefined
  } else if (app) {
    try {
      app.unmount?.()
    } catch (error) {
      recordFixtureCleanupFailure(owner, 'captured App unmount', error)
    }
  }
  owner.app = undefined

  const host = owner.host
  if (host?.parentNode) {
    try {
      host.parentNode.removeChild(host)
    } catch (error) {
      recordFixtureCleanupFailure(owner, 'fixture host removal', error)
    }
  }
  owner.host = undefined

  if (owner.router) {
    try {
      if ('listening' in owner.router) owner.router.listening = false
    } catch (error) {
      recordFixtureCleanupFailure(owner, 'router listening cleanup', error)
    }
    try {
      owner.router.clearRoutes?.()
    } catch (error) {
      recordFixtureCleanupFailure(owner, 'router routes cleanup', error)
    }
  }
  if (owner.history) {
    try {
      owner.history.destroy?.()
    } catch (error) {
      recordFixtureCleanupFailure(owner, 'router history cleanup', error)
    }
  }
  owner.router = undefined
  owner.history = undefined

  for (const cleanup of [...owner.cleanups].reverse()) {
    try {
      cleanup.run()
    } catch (error) {
      recordFixtureCleanupFailure(owner, cleanup.label, error)
    }
  }
  owner.cleanups = []
}

function emitFixtureObservation(owner: FixtureOwner): void {
  if (owner.cleanupErrors.length > 0) {
    console.error('[header-fixture-cleanup-error] ' + JSON.stringify({
      ownerId: owner.id,
      fixture: owner.name,
      errors: owner.cleanupErrors,
    }))
  }
  if (owner.cleanupConflicts.length > 0) {
    console.warn('[header-fixture-cleanup-conflict] ' + JSON.stringify({
      ownerId: owner.id,
      fixture: owner.name,
      conflicts: owner.cleanupConflicts,
    }))
  }
  if (!owner.diagnosticEnabled) return
  console.info('[header-fixture-diagnostic] ' + JSON.stringify({
    ownerId: owner.id,
    fixture: owner.name,
    status: owner.status,
    setupElapsedMs: owner.setupElapsedMs,
    interruptedStage: owner.interruptedStage,
    failureType: owner.failureType,
    observations: owner.observations,
    cleanupErrors: owner.cleanupErrors,
    cleanupConflicts: owner.cleanupConflicts,
  }))
}

/** App.vue 外壳 + 8 个已迁移页面必要的 electronAPI 边界 */
function installElectronApi(owner: FixtureOwner) {
  const before = captureElectronApiState()
  const previousModuleApi = before.moduleApi
  const emptyOk = { ok: true, data: [] }
  api = {
    // ---- App.vue 外壳 ----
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
    // ---- HomeView / RecentView / ResourceView ----
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    // ---- SearchView ----
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    activityAdd: vi.fn().mockResolvedValue({ ok: true, data: { id: 'a1' } }),
    // ---- FavoritesView ----
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    // ---- CategoryCenterView ----
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    // ---- DatabaseView ----
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
    // ---- CategoryResourceView ----
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: { id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '', color: '', description: '', allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 1, createdAt: 't', updatedAt: 't' } } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
  }
  const installedModuleApi = api
  let assignmentError: unknown
  let assignmentFailed = false
  try {
    ;(window as any).electronAPI = api
  } catch (error) {
    api = previousModuleApi
    assignmentError = error
    assignmentFailed = true
  }
  let ownershipError: unknown
  let ownershipFailed = false
  try {
    recordElectronApiOwnership(owner, before, installedModuleApi)
  } catch (error) {
    ownershipError = error
    ownershipFailed = true
    owner.cleanupErrors.push('electronAPI ownership registration: ' + errorType(error))
  }
  if (assignmentFailed) throw assignmentError
  if (ownershipFailed) throw ownershipError
}

const NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'recent', 'database',
  'resource-view', 'settings', 'messages', 'help', 'changelog', 'users',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

const MIGRATED_COMPONENT_BY_NAME: Record<string, string> = {
  home: '../pages/HomeView.vue',
  search: '../pages/SearchView.vue',
  favorites: '../pages/FavoritesView.vue',
  'category-center': '../pages/CategoryCenterView.vue',
  recent: '../pages/RecentView.vue',
  database: '../pages/DatabaseView.vue',
  'resource-view': '../pages/ResourceView.vue',
  'category-detail': '../pages/CategoryResourceView.vue',
}

function markAppShellFailure(owner: FixtureOwner, error: unknown) {
  if (owner.status === 'starting') {
    owner.status = error instanceof FixtureCancelledError ? 'cancelled' : 'setup-failed'
  }
  if (!(error instanceof FixtureCancelledError)) owner.failureType = errorType(error)
  if (owner.createdAt !== undefined && owner.setupElapsedMs === undefined) {
    owner.setupElapsedMs = Number((performance.now() - owner.createdAt).toFixed(2))
  }
  finishFixtureStage(owner, true)
}

async function prepareAppShell() {
  const owner = createFixtureOwner('App.vue shell with eight migrated pages', appShellSetupCount++ === 0)
  try {
    beginFixtureStage(owner, 'install-electron-api')
    installElectronApi(owner)
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'reset-modules')
    vi.resetModules()
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'import:App.vue')
    const { default: App } = await import('../App.vue')
    finishFixtureStage(owner)

    return { owner, App }
  } catch (error) {
    markAppShellFailure(owner, error)
    throw error
  }
}

async function setupAppShell(prepared?: Awaited<ReturnType<typeof prepareAppShell>>) {
  const { owner, App } = prepared ?? await prepareAppShell()
  try {
    beginFixtureStage(owner, 'import:vue-router')
    const { createRouter, createMemoryHistory } = await import('vue-router')
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'import:locales')
    const i18n = (await import('../locales')).default
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'import:locale-setter')
    const { setLanguage } = await import('../locales')
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'import:SaveManager')
    const saveManager = (await import('../utils/SaveManager')).default
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'import:useAppearance')
    const appearanceManager = (await import('../composables/useAppearance')).default
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'locale-and-spy-setup')
    installOwnedLanguage(owner, i18n, setLanguage)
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
    finishFixtureStage(owner)

    // 先动态导入真实页面组件（vi.resetModules 后取新实例），再以真实组件构建路由
    const pageModules: Record<string, any> = {}
    for (const name of Object.keys(MIGRATED_COMPONENT_BY_NAME)) {
      beginFixtureStage(owner, 'import-page:' + name)
      const mod = await import(MIGRATED_COMPONENT_BY_NAME[name])
      finishFixtureStage(owner)
      pageModules[name] = mod.default
    }

    beginFixtureStage(owner, 'router-build')
    const stub = { template: '<div class="stub-page" />' }
    const routes = NAV_NAMES.map((name) => {
      const component = MIGRATED_COMPONENT_BY_NAME[name] ? pageModules[name] : stub
      const route: any = {
        path: name === 'home' ? '/' : name === 'category-detail' ? '/category/:categoryId' : `/${name}`,
        name,
        component,
      }
      if (name === 'category-detail') route.props = true
      return route
    })
    const history = createMemoryHistory()
    owner.history = history
    const router = createRouter({ history, routes })
    owner.router = router
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'router-initial-push')
    await router.push({ name: 'home' })
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'router-ready')
    await router.isReady()
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'vue-mount')
    const host = document.createElement('div')
    owner.host = host
    document.body.appendChild(host)
    const captureApp = { install(app: any) { owner.app = app } }
    const w = mount(App, {
      attachTo: host,
      global: { plugins: [captureApp, router, i18n], stubs: STUBS },
    })
    owner.wrapper = w
    fixtureOwnerByWrapper.set(w, owner)
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'flush-promises')
    await flushPromises()
    finishFixtureStage(owner)

    beginFixtureStage(owner, 'pages-ready')
    await vi.waitFor(() => {
      expect(w.vm.pages.length).toBeGreaterThanOrEqual(10)
    }, { timeout: 5000, interval: 20 })
    finishFixtureStage(owner)

    finishFixtureSetup(owner)
    return { w, router }
  } catch (error) {
    markAppShellFailure(owner, error)
    throw error
  }
}

beforeEach(() => {
  fixtureGeneration += 1
  fixtureOwners = []
})

afterEach(() => {
  const owners = [...fixtureOwners].reverse()
  const unownedCleanupFailures: FixtureCleanupFailure[] = []
  fixtureGeneration += 1
  for (const owner of owners) {
    owner.active = false
    if (owner.currentStage) owner.interruptedStage = owner.currentStage
    if (owner.status === 'starting') owner.status = 'cancelled-at-teardown'
    if (owner.createdAt !== undefined && owner.setupElapsedMs === undefined) {
      owner.setupElapsedMs = Number((performance.now() - owner.createdAt).toFixed(2))
    }
    finishFixtureStage(owner, true)
  }
  for (const owner of owners) cleanupFixtureOwner(owner)
  try {
    vi.restoreAllMocks()
  } catch (error) {
    if (owners.length > 0) recordFixtureCleanupFailure(owners[0], 'restore mocks', error)
    else {
      unownedCleanupFailures.push({ label: 'restore mocks', error })
      console.error('[header-fixture-cleanup-error] restore mocks: ' + errorType(error))
    }
  }
  for (const owner of owners) emitFixtureObservation(owner)
  const cleanupFailures = [
    ...unownedCleanupFailures,
    ...owners.flatMap((owner) => owner.cleanupErrorDetails),
  ]
  fixtureOwners = []
  if (cleanupFailures.length > 0) {
    const labels = cleanupFailures.map((failure) => failure.label + ': ' + errorType(failure.error))
    const hookError = new Error('Fixture cleanup failed: ' + labels.join('; '))
    ;(hookError as any).cleanupFailures = cleanupFailures
    throw hookError
  }
})

describe('Round 4B 页头所有权（App.vue 外壳 × 真实页面）', () => {
  describe('已迁移页面的标题与说明', () => {
    let prepared: Awaited<ReturnType<typeof prepareAppShell>>
    let shell: Awaited<ReturnType<typeof setupAppShell>>

    beforeEach(async () => {
      prepared = await prepareAppShell()
    })

    beforeEach(async () => {
      shell = await setupAppShell(prepared)
    })

    it('8 个已迁移页面：只有一个可见 AppPageHeader 标题，无全局 content-header，按页面显示说明', async () => {
      const { w, router } = shell
      const owner = fixtureOwnerByWrapper.get(w) as FixtureOwner
      const migrated = [
        { name: 'home', title: '主页', desc: '欢迎页面' },
        { name: 'search', title: '全局搜索', desc: null },
        { name: 'favorites', title: '收藏中心', desc: '跨类型收藏中心' },
        { name: 'category-center', title: '分类中心', desc: '管理系统分类' },
        { name: 'recent', title: '最近浏览', desc: '按访问时间显示最近打开的资源' },
        { name: 'database', title: '本地存档', desc: '展示存档的数据' },
        { name: 'resource-view', title: '资源视图', desc: '资源视图页面' },
        { name: 'category-detail', title: '我的合集', desc: '查看该分类下的全部资源' },
      ]
      for (const item of migrated) {
        if (owner.diagnosticEnabled) beginFixtureStage(owner, 'route:' + item.name + ':push')
        if (item.name === 'category-detail') {
          await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
        } else {
          await router.push({ name: item.name })
        }
        finishFixtureAwait(owner)
        if (owner.diagnosticEnabled) beginFixtureStage(owner, 'route:' + item.name + ':flush-1')
        await flushPromises()
        finishFixtureAwait(owner)
        if (owner.diagnosticEnabled) beginFixtureStage(owner, 'route:' + item.name + ':flush-2')
        await flushPromises()
        finishFixtureAwait(owner)

        // 无 App.vue 全局 content-header
        expect(w.find('.grm-desktop-frame__page-header').exists(), `${item.name} 不应有全局 page header`).toBe(false)
        // 只有一个可见页面主标题
        const titles = w.findAll('.app-page-header__title')
        expect(titles.length, `${item.name} 应有唯一主标题`).toBe(1)
        // 按页面显示说明（AppPageHeader 渲染的唯一 .app-page-header__desc）
        const descs = w.findAll('.app-page-header__desc')
        expect(descs.length, `${item.name} 的说明数量`).toBe(item.desc ? 1 : 0)
        if (item.desc) expect(descs[0].text(), `${item.name} 说明文案`).toContain(item.desc)
      }
      w.unmount()
    })
  })

  it('原操作按钮位于 AppPageHeader actions 插槽，且仍调用原有 handler', async () => {
    const { w, router } = await setupAppShell()

    // favorites：搜索框位于 actions
    await router.push({ name: 'favorites' })
    await flushPromises()
    await flushPromises()
    expect(w.find('.app-page-header__actions .favorites-search').exists()).toBe(true)

    // category-center：创建按钮位于 actions，点击打开编辑对话框
    await router.push({ name: 'category-center' })
    await flushPromises()
    await flushPromises()
    const createBtn = w.findAll('.app-page-header__actions button')
      .find(button => button.text() === '新建分类')
    expect(createBtn).toBeDefined()
    await createBtn!.trigger('click')
    await flushPromises()
    expect(w.find('.category-dialog-overlay').exists()).toBe(true)

    // category-resource：页头提供返回和搜索，资源工具栏提供排序。
    await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
    await flushPromises()
    await flushPromises()
    const actions = w.find('.app-page-header__actions')
    expect(actions.exists()).toBe(true)
    expect(w.find('.category-resource-toolbar button.category-resource-select[role="combobox"]').exists()).toBe(true)
    // 返回按钮（categories.detail.back）+ 搜索按钮（categories.card.searchIn）在 actions 内
    expect(actions.text()).toContain('在搜索中查看')
    w.unmount()
  })

  it('category-detail 带 params 正常渲染（无伪失败）；未迁移页面仍显示全局 content-header；多路由切换无旧页头残留', async () => {
    const { w, router } = await setupAppShell()
    const flush = async () => {
      await flushPromises()
      await flushPromises()
    }

    // home（迁移）→ 无全局页头
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)

    // category-detail（迁移，带 params）→ 无全局页头、唯一标题
    await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
    await flush()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    expect(w.findAll('.app-page-header__title')[0].text()).toBe('我的合集')

    // help（Round 4C 后仍未迁移）→ 仍显示全局 content-header，页面无 AppPageHeader
    await router.push({ name: 'help' })
    await flush()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(true)
    expect(w.find('.grm-desktop-frame__page-header h2').text()).toBe('帮助')
    expect(w.findAll('.app-page-header').length).toBe(0)

    // 回到 search（迁移）→ 全局页头消失（无残留），页面唯一标题
    await router.push({ name: 'search' })
    await flush()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    expect(w.findAll('.app-page-header__title')[0].text()).toBe('全局搜索')

    // favorites（迁移）→ 同样无残留
    await router.push({ name: 'favorites' })
    await flush()
    expect(w.find('.grm-desktop-frame__page-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    w.unmount()
  })

  it('已迁移页面正式 UI 无 Emoji', async () => {
    const { w, router } = await setupAppShell()
    const routes = ['home', 'search', 'favorites', 'category-center', 'recent', 'database', 'resource-view']
    for (const name of routes) {
      await router.push({ name })
      await flushPromises()
      await flushPromises()
      expect(EMOJI_RE.test(w.html()), `${name} 渲染出 Emoji`).toBe(false)
    }
    w.unmount()
  })
})

describe('Round 4B 状态块（AppStateBlock loading/empty/error）', () => {
  const DB_STUBS = {
    FunPagination: { template: '<div class="stub" />' },
    FunDataTable: { template: '<div class="stub" />' },
    FunSwitch: { template: '<div class="stub" />' },
    VueJsonPretty: { template: '<div class="stub" />' },
  }

  async function mountPage(page: any, stubApi: () => void, componentStubs: Record<string, any> = {}) {
    const owner = createFixtureOwner('state page ' + String(page))
    try {
      beginFixtureStage(owner, 'reset-modules')
      vi.resetModules()
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'import:locales')
      const i18n = (await import('../locales')).default
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'import:locale-setter')
      const { setLanguage } = await import('../locales')
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'set-fixture-locale')
      installOwnedLanguage(owner, i18n, setLanguage)
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'install-fixture-electron-api')
      installOwnedElectronApi(owner, stubApi)
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'import-page')
      const { default: Comp } = await import(page)
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'vue-mount')
      const host = document.createElement('div')
      owner.host = host
      document.body.appendChild(host)
      const captureApp = { install(app: any) { owner.app = app } }
      const w = mount(Comp, {
        attachTo: host,
        global: { plugins: [captureApp, i18n as any], stubs: componentStubs },
      })
      owner.wrapper = w
      fixtureOwnerByWrapper.set(w, owner)
      finishFixtureStage(owner)

      beginFixtureStage(owner, 'flush-promises')
      await flushPromises()
      finishFixtureStage(owner)

      finishFixtureSetup(owner)
      return w
    } catch (error) {
      if (owner.status === 'starting') {
        owner.status = error instanceof FixtureCancelledError ? 'cancelled' : 'setup-failed'
      }
      if (!(error instanceof FixtureCancelledError)) owner.failureType = errorType(error)
      if (owner.createdAt !== undefined && owner.setupElapsedMs === undefined) {
        owner.setupElapsedMs = Number((performance.now() - owner.createdAt).toFixed(2))
      }
      finishFixtureStage(owner, true)
      throw error
    }
  }

  it('DatabaseView：loading → AppStateBlock loading；error → AppStateBlock error', async () => {
    let w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
      DB_STUBS,
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    expect(w.find('.app-state-block--loading').attributes('role')).toBe('status')
    w.unmount()

    w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: false, message: '数据库读取失败' }),
        }
      },
      DB_STUBS,
    )
    const err = w.find('.app-state-block--error')
    expect(err.exists()).toBe(true)
    expect(err.attributes('role')).toBe('alert')
    expect(err.text()).toContain('数据库读取失败')
    w.unmount()
  })

  it('DatabaseView：表内空数据 → AppStateBlock empty（暂无数据）', async () => {
    const w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
        }
      },
      DB_STUBS,
    )
    // 表存在但无行 → 表内空态 AppStateBlock
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.find('.app-state-block--empty').text()).toContain('暂无数据')
    w.unmount()
  })

  it('RecentView：loading → AppStateBlock loading；空数据 → AppStateBlock empty', async () => {
    let w = await mountPage(
      '../pages/RecentView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetPageData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    w.unmount()

    w = await mountPage(
      '../pages/RecentView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        }
      },
    )
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.find('.app-state-block--empty').text()).toContain('还没有浏览记录')
    w.unmount()
  })

  it('ResourceView：loading → AppStateBlock loading', async () => {
    const w = await mountPage(
      '../pages/ResourceView.vue',
      () => {
        ;(window as any).electronAPI = {
            readJsonFile: makeReadJsonFile(),
          getLogicalDrivesInfo: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
          sqliteGetPageData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    w.unmount()
  })

  it('ResourceView 在 C:、D: 显示已知登记容量并支持类型筛选', async () => {
    const mb = 1024 * 1024
    const drive = (driveLetter: string) => ({
      driveLetter,
      friendlyName: driveLetter,
      totalBytes: 100 * mb,
      usedBytes: 30 * mb,
      freeBytes: 70 * mb,
      usagePercent: 30,
    })
    const rows: Record<string, unknown[]> = {
      games: [{ id: 'game', resourcePath: 'C:\\Games\\Demo.exe', folderSize: mb }],
      software: [{ id: 'software', resourcePath: 'D:\\Apps\\Tool.exe', folderSize: 4 * mb }],
      'single-image': [{ id: 'image', resourcePath: 'C:\\Images\\Cover.png' }],
      other: [{ id: 'other', resourcePath: 'D:\\Documents\\Notes', folderSize: 2 * mb }],
    }
    const readPage = vi.fn(async (pageId: string) => ({ ok: true, data: rows[pageId] ?? [] }))
    const w = await mountPage('../pages/ResourceView.vue', () => {
      ;(window as any).electronAPI = {
        readJsonFile: makeReadJsonFile(),
        getLogicalDrivesInfo: vi.fn(async () => ({ success: true, drives: [drive('C:'), drive('D:')] })),
        sqliteGetPageData: readPage,
      }
    })

    const driveCards = w.findAll('.disk-card')
    expect(driveCards.map(card => card.get('.legend-resources + .legend-label').text())).toEqual([
      '已记录资源大小: 1MB',
      '已记录资源大小: 6MB',
    ])
    expect(readPage.mock.calls.map(([id]) => id).sort()).toEqual([
      'anime-series', 'audio', 'games', 'images', 'novels', 'other', 'single-image', 'software', 'videos', 'websites',
    ])

    const [driveFilter, typeFilter] = w.findAll('.filter-section select')
    const [byDrive, byType] = w.findAll('.distribution-card')
    expect(byType.findAll('.distribution-label').map(label => label.text())).toEqual(['软件', '其它', '游戏', '单图'])
    expect(byDrive.findAll('.distribution-value').map(value => value.text())).toEqual([
      '6MB (2个)',
      '1MB + 1项未知 (2个)',
    ])

    await driveFilter.setValue('D:')
    await typeFilter.setValue('software')
    expect(byDrive.findAll('.distribution-label').map(label => label.text())).toEqual(['D:'])
    expect(byType.findAll('.distribution-label').map(label => label.text())).toEqual(['软件'])
    expect(byType.get('.distribution-value').text()).toBe('4MB (1个)')
    expect(driveCards[1].get('.legend-resources + .legend-label').text()).toBe('已记录资源大小: 6MB')

    await driveFilter.setValue('C:')
    await typeFilter.setValue('singleImage')
    expect(byType.findAll('.distribution-label').map(label => label.text())).toEqual(['单图'])
    expect(byDrive.get('.distribution-value').text()).toBe('未知 (1个)')

    await driveFilter.setValue('D:')
    await typeFilter.setValue('other')
    expect(byType.findAll('.distribution-label').map(label => label.text())).toEqual(['其它'])
    expect(byDrive.get('.distribution-value').text()).toBe('2MB (1个)')
  })
})
