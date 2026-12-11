import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App, type Component, type Plugin } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { PageConfigLoader } from '../../configs/pages/PageConfigLoader'
import type { PageConfigManager } from '../../utils/PageConfigManager'

type ExitResult = { ok: true } | { ok: false; code: string }
type ReadResult = { success: true; data: unknown } | { success: false; error?: string }
type WriteResult = { success: boolean; error?: string }
type PageOrderItem = { fileName: string; order: number; isDefault: boolean; isHidden: boolean }
type PageConfigFixture = {
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: string[]
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  sortOptions: Array<{ id: string; label: string; field: string; order: 'asc' | 'desc'; extensionSortFlag?: string }>
  emptyStateConfig: { icon: string; title: string; description: string; buttonText: string; buttonAction: string }
  toolbarConfig: {
    items: Array<{ type: string; label?: string; action?: string; icon?: string }>
    sortOptions?: Array<{ id: string; label: string; field: string; order: 'asc' | 'desc' }>
    pageType?: string
  }
  filterConfig: Array<{ key: string; title: string; filterType: string; params: Record<string, unknown>; isArray?: boolean }>
  dialogConfig: {
    addTitle: string
    editTitle: string
    addButtonText: string
    editButtonText: string
    enableEngineAutoDetect: boolean
    enableScreenshotCover: boolean
    extensionDialogFlag: string
  }
  showFolderVideosInDetail: boolean
  extensionMetadata: { owner: string; revision: number; pageId: string }
}
type Operation = { phase: 'bootstrap' | 'business'; kind: 'read' | 'write' | 'openFolder'; path: string; value?: unknown }
type SaveFeedback = { success: boolean; errorMessage?: string }
type NotificationCall = { method: string; args: unknown[] }
type Settlement =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }
type SettingsPersistence = {
  saveSettingsDiff(settings: unknown): Promise<boolean>
  loadSettingsResult(): Promise<{ ok: true; source: 'stored'; settings: Record<string, unknown> }>
  setDataDirectory(path: string): boolean | Promise<boolean>
}
type PageExitApi = {
  prepareExit(id: string): Promise<ExitResult>
  commitExit(id: string): Promise<ExitResult>
  abortExit(id: string): ExitResult
}
type OwnedDeferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}
type OwnedControl = {
  label: string
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}
type QueuedWrite =
  | { path: string; result: WriteResult }
  | { path: string; error: Error }
  | { path: string; deferred: OwnedDeferred<WriteResult> }
type ReadGate = {
  path: string
  deferred: OwnedDeferred<ReadResult>
  intercepted: boolean
  release(): void
}
type MountedSettingsView = {
  app: App
  host: HTMLDivElement
  publicInstance: object
  saveStart: number
  autoSaveStart: number
  notificationStart: number
  settingsSavedSnapshots: unknown[]
}

const PAGE_ORDER_PATH = 'configs/pages/pageOrder.json'
const GAMES_PATH = 'configs/pages/games.json'
const NOVELS_PATH = 'configs/pages/novels.json'
const WEBSITES_PATH = 'configs/pages/websites.json'
const SYNTHETIC_SAVE_DATA_PATH = 'S:/synthetic-settings'
const FLATTENED_NOVEL_FIELDS = [
  'novelDefaultOpenMode',
  'novelFontSize',
  'novelLineHeight',
  'novelFontFamily',
  'novelBackgroundColor',
  'novelTextColor',
  'novelWordsPerPage',
  'novelShowProgress',
]
const ROOT_APPEARANCE_ATTRIBUTES = [
  'data-theme',
  'data-theme-pack',
  'data-color-scheme',
  'data-density',
  'data-radius',
  'data-shadow',
  'lang',
]
const BASE_APPEARANCE = {
  themeId: 'auto',
  accent: '',
  density: 'comfortable',
  fontScale: 1,
  radius: 'medium',
  shadow: 'normal',
  background: {
    source: 'none',
    path: '',
    enabled: true,
    fit: 'cover',
    fixed: true,
    blur: 0,
    overlayOpacity: 0.45,
  },
}
const BASE_SETTINGS = {
  theme: 'auto',
  appearance: BASE_APPEARANCE,
  autoStart: false,
  minimizeToTray: true,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyUrl: 'https://synthetic.example/safety',
  safetyKeyShortcut: 'Esc',
  showWindowShortcut: 'F2',
  showWindowShortcutEnabled: false,
  customAppTitle: 'Synthetic title to preserve',
  customAppSubtitle: 'Synthetic subtitle to preserve',
  backgroundImagePath: '',
  saveDataLocation: 'custom',
  saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
  autoBackupEnabled: false,
  autoBackupInterval: 15,
  maxBackupCount: 7,
  screenshotKey: 'Ctrl+F12',
  screenshotLocation: 'default',
  screenshotsPath: '',
  screenshotFormat: 'png',
  screenshotQuality: 90,
  screenshotNotification: true,
  autoOpenScreenshotFolder: false,
  smartWindowDetection: true,
  videoPlayMode: 'internal',
  image: {
    listPageSize: 20,
    jpegQuality: 80,
    thumbnailSize: 200,
    cacheSize: 50,
    enableThumbnails: true,
    preloadCount: 3,
    hardwareAcceleration: true,
    renderQuality: 'high',
    detailPageSize: 50,
  },
  video: { listPageSize: 20 },
  audio: { listPageSize: 20 },
  game: { listPageSize: 20, localeEmulatorPath: '' },
  recommendations: { enabled: false },
  novel: {
    listPageSize: 20,
    readerSettings: {
      fontSize: 18,
      lineHeight: 1.6,
      fontFamily: 'Microsoft YaHei, sans-serif',
      backgroundColor: '#ffffff',
      textColor: '#333333',
      wordsPerPage: 1000,
      showProgress: true,
    },
  },
  novelDefaultOpenMode: 'internal',
  novelFontSize: 18,
  novelLineHeight: 1.6,
  novelFontFamily: 'Microsoft YaHei, sans-serif',
  novelBackgroundColor: '#ffffff',
  novelTextColor: '#333333',
  novelWordsPerPage: 1000,
  novelShowProgress: true,
  autoCheckUpdates: true,
}
const EXPECTED_CANONICAL_SETTINGS = {
  theme: 'auto',
  appearance: BASE_APPEARANCE,
  autoStart: false,
  minimizeToTray: true,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyUrl: 'https://synthetic.example/safety',
  safetyKeyShortcut: 'Esc',
  showWindowShortcut: 'F2',
  showWindowShortcutEnabled: false,
  customAppTitle: 'Synthetic title to preserve',
  customAppSubtitle: 'Synthetic subtitle to preserve',
  backgroundImagePath: '',
  saveDataLocation: 'custom',
  saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
  autoBackupEnabled: false,
  autoBackupInterval: 15,
  maxBackupCount: 7,
  screenshotKey: 'Ctrl+F12',
  screenshotLocation: 'default',
  screenshotsPath: '',
  screenshotFormat: 'png',
  screenshotQuality: 90,
  screenshotNotification: true,
  autoOpenScreenshotFolder: false,
  smartWindowDetection: true,
  videoPlayMode: 'internal',
  image: {
    listPageSize: 20,
    jpegQuality: 80,
    thumbnailSize: 200,
    cacheSize: 50,
    enableThumbnails: true,
    preloadCount: 3,
    hardwareAcceleration: true,
    renderQuality: 'high',
    detailPageSize: 50,
  },
  video: { listPageSize: 20 },
  audio: { listPageSize: 20 },
  game: { listPageSize: 20, localeEmulatorPath: '' },
  recommendations: { enabled: false },
  novel: {
    listPageSize: 20,
    defaultOpenMode: 'internal',
    readerSettings: {
      fontSize: 18,
      lineHeight: 1.6,
      fontFamily: 'Microsoft YaHei, sans-serif',
      backgroundColor: '#ffffff',
      textColor: '#333333',
      wordsPerPage: 1000,
      showProgress: true,
    },
  },
  autoCheckUpdates: true,
}
const BASE_PAGE_ORDER: PageOrderItem[] = [
  { fileName: 'games.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'novels.json', order: 2, isDefault: true, isHidden: true },
  { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
]
const BASE_GAMES_CONFIG: PageConfigFixture = {
  id: 'games',
  name: '我的游戏库',
  icon: 'game',
  description: '游戏页面说明',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 180, maxWidth: 420 },
  sortOptions: [
    { id: 'games-sort-name', label: '名称', field: 'name', order: 'asc', extensionSortFlag: 'keep-sort-metadata' },
    { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
  ],
  emptyStateConfig: { icon: 'folder', title: '还没有游戏', description: '添加一个游戏开始整理', buttonText: '添加游戏', buttonAction: 'showAddDialog' },
  toolbarConfig: {
    items: [{ type: 'search', label: '搜索', action: 'search', icon: 'search' }],
    sortOptions: [
      { id: 'games-sort-name', label: '名称', field: 'name', order: 'asc' },
      { id: 'games-sort-updated', label: '最近更新', field: 'updatedAt', order: 'desc' },
    ],
    pageType: 'games',
  },
  filterConfig: [{ key: 'genre', title: '类型', filterType: 'multi', params: { options: ['RPG', 'Puzzle'], extensionFilterFlag: 'keep-filter-metadata' }, isArray: true }],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存', enableEngineAutoDetect: true, enableScreenshotCover: false, extensionDialogFlag: 'keep-dialog-metadata' },
  showFolderVideosInDetail: false,
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 17, pageId: 'games' },
}
const BASE_NOVELS_CONFIG: PageConfigFixture = {
  ...BASE_GAMES_CONFIG,
  id: 'novels',
  name: '小说收藏',
  icon: 'novel',
  description: '小说页面说明',
  settingsKey: 'novels',
  resourceTypes: ['Novel'],
  emptyStateConfig: { ...BASE_GAMES_CONFIG.emptyStateConfig, title: '还没有小说' },
  toolbarConfig: { ...BASE_GAMES_CONFIG.toolbarConfig, pageType: 'novels' },
  dialogConfig: { ...BASE_GAMES_CONFIG.dialogConfig, extensionDialogFlag: 'novels-dialog-metadata' },
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 23, pageId: 'novels' },
}
const BASE_WEBSITES_CONFIG: PageConfigFixture = {
  ...BASE_GAMES_CONFIG,
  id: 'websites',
  name: '课程站点',
  icon: 'website',
  description: '站点页面说明',
  settingsKey: 'websites',
  resourceTypes: ['Website'],
  emptyStateConfig: { ...BASE_GAMES_CONFIG.emptyStateConfig, title: '还没有站点' },
  toolbarConfig: { ...BASE_GAMES_CONFIG.toolbarConfig, pageType: 'websites' },
  dialogConfig: { ...BASE_GAMES_CONFIG.dialogConfig, extensionDialogFlag: 'websites-dialog-metadata' },
  extensionMetadata: { owner: 'owned-memory-fixture', revision: 31, pageId: 'websites' },
}

const configsByPath = new Map<string, PageConfigFixture>()
const operations: Operation[] = []
const queuedWrites: QueuedWrite[] = []
const queuedReadGates: ReadGate[] = []
const ownedControls: OwnedControl[] = []
const queuedSaveResponses: OwnedDeferred<boolean>[] = []
const ownedApps: Array<{ app: App; host: HTMLDivElement }> = []
const ownedUnhandledListeners: EventListener[] = []
const ownedRendererEventCleanups: Array<() => void> = []
const externalSaveSnapshots: unknown[] = []
const pageUpdateEvents: Event[] = []
const notificationCalls: NotificationCall[] = []
const autoSaveFeedback: SaveFeedback[] = []
const unhandledRejections: string[] = []
const syntheticSqliteSaveCalls: number[] = []
const setDataDirectoryCalls: string[] = []
let pageOrderData: PageOrderItem[] = []
let phase: 'bootstrap' | 'business' = 'bootstrap'
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalWindowAlertDescriptor: PropertyDescriptor | undefined
let previousLocalStorage = new Map<string, string>()
let previousSessionStorage = new Map<string, string>()
let previousRootAttributes = new Map<string, string | null>()
let previousRootStyle: string | null = null
let previousDocumentLanguage = ''
let previousLocale = 'zh-CN'
let setLocale: ((locale: string) => void) | undefined
let resetAppearance: (() => void) | undefined
let pageConfigLoader: PageConfigLoader | undefined
let pageConfigManager: PageConfigManager | undefined
let settingsPersistence: SettingsPersistence | undefined
let SettingsView: Component | undefined
let FunUI: Plugin | undefined
let i18nPlugin: Plugin | undefined

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw new Error('The owned fixture requires JSON-compatible values.')
  return JSON.parse(serialized) as T
}

function createSettingsFixture(): Record<string, unknown> {
  return cloneValue(BASE_SETTINGS)
}

function readFixture(path: string): ReadResult {
  if (path === PAGE_ORDER_PATH) return { success: true, data: cloneValue(pageOrderData) }
  const config = configsByPath.get(path)
  if (!config) throw new Error('Unallowlisted synthetic read path: ' + path)
  return { success: true, data: cloneValue(config) }
}

function persistFixtureWrite(path: string, value: unknown): void {
  if (path === PAGE_ORDER_PATH) {
    if (!Array.isArray(value)) throw new Error('The page order write was not an array.')
    pageOrderData = cloneValue(value as PageOrderItem[])
    return
  }
  if (path === GAMES_PATH || path === NOVELS_PATH || path === WEBSITES_PATH) {
    if (typeof value !== 'object' || value === null) throw new Error('The page config write was not an object.')
    configsByPath.set(path, cloneValue(value as PageConfigFixture))
    return
  }
  throw new Error('Unallowlisted synthetic write path: ' + path)
}

function createDeferred<T>(label: string, fallback: () => T): OwnedDeferred<T> {
  let settled = false
  let releaseCalled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason?: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const drained = promise.then(() => undefined, () => undefined)
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason?: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => {
    if (settled || releaseCalled) return
    releaseCalled = true
    try {
      resolve(fallback())
    } catch (error) {
      reject(error)
    }
  }
  const deferred: OwnedDeferred<T> = { promise, resolve, reject, release, drained, isSettled: () => settled }
  ownedControls.push({ label, release, drained, isSettled: () => settled })
  return deferred
}

const electronApiFixture = {
  sqliteSaveSettings: vi.fn(async () => {
    syntheticSqliteSaveCalls.push(1)
    return { ok: true }
  }),
  sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: createSettingsFixture() })),
  themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
  getAppVersion: vi.fn(async () => '0.4.0'),
  getSaveDataDirectory: vi.fn(async () => SYNTHETIC_SAVE_DATA_PATH),
  setSaveDataDirectory: vi.fn(async () => ({ success: true, directory: SYNTHETIC_SAVE_DATA_PATH })),
  getScreenshotsDirectory: vi.fn(async () => 'S:/synthetic-screenshots'),
  getAutoStart: vi.fn(async () => ({ success: true, enabled: false })),
  getMinimizeToTray: vi.fn(async () => ({ success: true, enabled: true })),
  setAutoStart: vi.fn(async (enabled: boolean) => ({ success: true, enabled })),
  setMinimizeToTray: vi.fn(async (enabled: boolean) => ({ success: true, enabled })),
  setSafetyKey: vi.fn(async () => ({ success: true })),
  updateShowWindowShortcut: vi.fn(async (shortcut: string) => ({ success: true, enabled: shortcut.length > 0 })),
  showNotification: vi.fn(),
  databaseSnapshotCreate: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
  databaseSnapshotInspect: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
  databaseSnapshotOpenLast: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
  selectFolder: vi.fn(async () => ({ canceled: true })),
  selectFile: vi.fn(async () => ({ canceled: true })),
  selectExecutableFile: vi.fn(async () => ({ canceled: true })),
  selectImageFile: vi.fn(async () => ({ canceled: true })),
  readJsonFile: vi.fn(async (path: string): Promise<ReadResult> => {
    operations.push({ phase, kind: 'read', path })
    const gate = queuedReadGates.find((candidate) => !candidate.intercepted && candidate.path === path)
    if (gate) {
      gate.intercepted = true
      return gate.deferred.promise
    }
    return readFixture(path)
  }),
  writeJsonFile: vi.fn(async (path: string, value: unknown): Promise<WriteResult> => {
    if (path !== PAGE_ORDER_PATH && path !== GAMES_PATH && path !== NOVELS_PATH && path !== WEBSITES_PATH) {
      throw new Error('Unallowlisted synthetic write path: ' + path)
    }
    operations.push({ phase, kind: 'write', path, value: cloneValue(value) })
    const index = queuedWrites.findIndex((entry) => entry.path === path)
    const queued = index >= 0 ? queuedWrites.splice(index, 1)[0] : undefined
    if (queued && 'error' in queued) throw queued.error
    const result = queued && 'deferred' in queued
      ? await queued.deferred.promise
      : queued && 'result' in queued
        ? queued.result
        : { success: true }
    if (result.success) persistFixtureWrite(path, value)
    return result
  }),
  openFolder: vi.fn(async (path: string) => {
    if (path !== 'configs/pages') throw new Error('Unallowlisted synthetic directory path: ' + path)
    operations.push({ phase, kind: 'openFolder', path })
  }),
}

function restoreOwnDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

function captureStorage(storage: Storage): Map<string, string> {
  const values = new Map<string, string>()
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key === null) continue
    const value = storage.getItem(key)
    if (value !== null) values.set(key, value)
  }
  return values
}

function restoreStorage(storage: Storage, values: Map<string, string>): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null)
  for (const key of keys) {
    if (!values.has(key)) storage.removeItem(key)
  }
  for (const [key, value] of values) storage.setItem(key, value)
}

function captureRootAttributes(): Map<string, string | null> {
  return new Map(ROOT_APPEARANCE_ATTRIBUTES.map((name) => [name, document.documentElement.getAttribute(name)]))
}

function restoreRootAppearance(values: Map<string, string | null>): void {
  for (const [name, value] of values) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
  if (previousRootStyle === null) document.documentElement.removeAttribute('style')
  else document.documentElement.setAttribute('style', previousRootStyle)
}

function installElectronApi(): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApiFixture,
  })
}

function installMatchMedia(): void {
  const fakeMatchMedia: typeof window.matchMedia = (query: string) => ({
    media: query,
    matches: false,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeMatchMedia,
  })
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeMatchMedia,
  })
}

function installWindowAlert(): void {
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: () => undefined,
  })
}

function observeUnhandledRejections(): void {
  const listener: EventListener = (event) => {
    const rejectionEvent = event as PromiseRejectionEvent
    unhandledRejections.push(String(rejectionEvent.reason))
  }
  ownedUnhandledListeners.push(listener)
  window.addEventListener('unhandledrejection', listener)
}

async function installPageUpdateObserver(): Promise<void> {
  const { onRendererEvent } = await import('../../services/rendererEventBus')
  ownedRendererEventCleanups.push(onRendererEvent('custom-pages-updated', () => {
    pageUpdateEvents.push(new Event('custom-pages-updated'))
  }))
}

function queueWriteDeferred(path: string, deferred: OwnedDeferred<WriteResult>): void {
  queuedWrites.push({ path, deferred })
}

function holdRead(path: string): ReadGate {
  const deferred = createDeferred<ReadResult>('held read ' + path, () => readFixture(path))
  const gate: ReadGate = {
    path,
    deferred,
    intercepted: false,
    release() {
      if (!gate.intercepted) throw new Error('The owned read gate did not intercept a real API read: ' + path)
      deferred.release()
    },
  }
  queuedReadGates.push(gate)
  return gate
}

function queueSaveResponse(deferred: OwnedDeferred<boolean>): void {
  queuedSaveResponses.push(deferred)
}

function recordExternalSave(settings: unknown): Promise<boolean> {
  externalSaveSnapshots.push(cloneValue(settings))
  const deferred = queuedSaveResponses.shift()
  return deferred?.promise ?? Promise.resolve(true)
}

function saveCallsFor(mounted: MountedSettingsView): unknown[] {
  return externalSaveSnapshots.slice(mounted.saveStart)
}

function autoSaveFor(mounted: MountedSettingsView): SaveFeedback[] {
  return autoSaveFeedback.slice(mounted.autoSaveStart)
}

function notificationsFor(mounted: MountedSettingsView): NotificationCall[] {
  return notificationCalls.slice(mounted.notificationStart)
}

async function settleVueWork(): Promise<void> {
  for (let pass = 0; pass < 4; pass += 1) {
    await flushPromises()
    await nextTick()
    await Promise.resolve()
  }
}

function requireComponent(value: Component | undefined, name: string): Component {
  if (!value) throw new Error('The real ' + name + ' module was not loaded.')
  return value
}

function requirePlugin(value: Plugin | undefined, name: string): Plugin {
  if (!value) throw new Error('The real ' + name + ' plugin was not loaded.')
  return value
}

function requirePageConfigManager(): PageConfigManager {
  if (!pageConfigManager) throw new Error('The real pageConfigManager singleton was not loaded.')
  return pageConfigManager
}

function requireSettingsCategoryButton(host: HTMLElement, category: string): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('[data-testid="settings-category-rail"] [data-category="' + category + '"]')
  if (!button) throw new Error('Expected the real Settings category button: ' + category)
  return button
}

async function enterPageManagement(mounted: MountedSettingsView): Promise<void> {
  requireSettingsCategoryButton(mounted.host, 'pageManagement').click()
  await settleVueWork()
  if (!mounted.host.querySelector('.page-management-settings')) {
    throw new Error('The real PageManagementSettings child did not mount through SettingsView.')
  }
}

function findPageRow(host: HTMLElement, name: string): HTMLElement {
  const row = Array.from(host.querySelectorAll<HTMLElement>('.page-management-settings .page-item'))
    .find((candidate) => candidate.textContent?.includes(name) === true)
  if (!row) throw new Error('Expected the real page row: ' + name)
  return row
}

function findVisibilityButton(host: HTMLElement, name: string): HTMLButtonElement {
  const row = findPageRow(host, name)
  const button = row.querySelector<HTMLButtonElement>('button[aria-label="显示页面"], button[aria-label="隐藏页面"]')
  if (!button) throw new Error('Expected the real visibility action for page: ' + name)
  return button
}

function findMoveUpButton(host: HTMLElement, name: string): HTMLButtonElement {
  const button = findPageRow(host, name).querySelector<HTMLButtonElement>('button[aria-label="上移页面"]')
  if (!button) throw new Error('Expected the real page order action for page: ' + name)
  return button
}

function orderWrites(): Operation[] {
  return operations.filter((operation) => operation.phase === 'business' && operation.kind === 'write' && operation.path === PAGE_ORDER_PATH)
}

function configWrites(path: string): Operation[] {
  return operations.filter((operation) => operation.phase === 'business' && operation.kind === 'write' && operation.path === path)
}

function observePromise(promise: Promise<unknown>, label: string): { label: string; read(): Settlement } {
  let settlement: Settlement = { status: 'pending' }
  void promise.then(
    (value) => { settlement = { status: 'fulfilled', value } },
    (reason) => { settlement = { status: 'rejected', reason } },
  )
  return { label, read: () => settlement }
}

function callPublicMethod(mounted: MountedSettingsView, methodName: string, attemptId: string): unknown {
  const method = Reflect.get(mounted.publicInstance, methodName)
  if (typeof method !== 'function') throw new Error('The public SettingsView method is missing: ' + methodName)
  return Reflect.apply(method, mounted.publicInstance, [attemptId])
}

function callPublicPromise(mounted: MountedSettingsView, methodName: string, attemptId: string): Promise<unknown> {
  const result = callPublicMethod(mounted, methodName, attemptId)
  if ((typeof result !== 'object' && typeof result !== 'function') || result === null) {
    throw new Error('The public SettingsView method did not return a Promise: ' + methodName)
  }
  if (typeof Reflect.get(result, 'then') !== 'function') {
    throw new Error('The public SettingsView method did not return a Promise: ' + methodName)
  }
  return result as Promise<unknown>
}

function readExitResult(value: unknown): ExitResult {
  if (typeof value !== 'object' || value === null) throw new Error('SettingsView returned a non-object exit result.')
  if (Reflect.get(value, 'ok') === true) return { ok: true }
  const code = Reflect.get(value, 'code')
  if (Reflect.get(value, 'ok') === false && typeof code === 'string') return { ok: false, code }
  throw new Error('SettingsView returned an invalid exit result.')
}

function expectExit(observer: { label: string; read(): Settlement }, expected: ExitResult): void {
  const settlement = observer.read()
  if (settlement.status === 'pending') throw new Error('The observed SettingsView operation is still pending: ' + observer.label)
  if (settlement.status === 'rejected') throw new Error('The observed SettingsView operation rejected: ' + observer.label)
  expect(readExitResult(settlement.value)).toEqual(expected)
}

function expectPending(observer: { label: string; read(): Settlement }): void {
  expect(observer.read().status).toBe('pending')
}

function changeParentSettings(mounted: MountedSettingsView): void {
  const parent = mounted.publicInstance as { settings: { autoCheckUpdates: boolean } }
  parent.settings.autoCheckUpdates = false
}

function expectCanonicalSettings(snapshot: unknown, autoCheckUpdates = false): void {
  expect(snapshot).toMatchObject({ ...EXPECTED_CANONICAL_SETTINGS, autoCheckUpdates })
  for (const field of FLATTENED_NOVEL_FIELDS) expect(snapshot).not.toHaveProperty(field)
  expect(snapshot).not.toHaveProperty('game.launchTools')
  const record = snapshot as Record<string, unknown>
  expect(record.novel).toEqual(EXPECTED_CANONICAL_SETTINGS.novel)
  expect(record.appearance).toEqual(BASE_APPEARANCE)
}

function observeAndReadPageUpdateEvents(): Event[] {
  return pageUpdateEvents
}

async function mountSettingsView(owner: string): Promise<MountedSettingsView> {
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-pages-parent-handoff-' + owner
  document.body.appendChild(host)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: defineComponent({ template: '<div></div>' }) }],
  })
  await router.push('/')
  await router.isReady()
  const settingsSavedSnapshots: unknown[] = []
  const app = createApp(requireComponent(SettingsView, 'SettingsView'), {
    onSettingsSaved: (settings: unknown) => settingsSavedSnapshots.push(cloneValue(settings)),
  })
  app.use(router)
  app.use(requirePlugin(FunUI, 'FunUI'))
  app.use(requirePlugin(i18nPlugin, 'i18n'))
  const mountedInstance = app.mount(host)
  if (!mountedInstance || typeof mountedInstance !== 'object') throw new Error('The real SettingsView did not mount.')
  ownedApps.push({ app, host })
  await settleVueWork()
  if (!host.querySelector('[data-testid="settings-page"]')) throw new Error('The real SettingsView page did not render.')
  return {
    app,
    host,
    publicInstance: mountedInstance as object,
    saveStart: externalSaveSnapshots.length,
    autoSaveStart: autoSaveFeedback.length,
    notificationStart: notificationCalls.length,
    settingsSavedSnapshots,
  }
}

async function unmountSettingsView(mounted: MountedSettingsView): Promise<void> {
  try {
    mounted.app.unmount()
  } finally {
    mounted.host.remove()
    const index = ownedApps.findIndex((owned) => owned.app === mounted.app)
    if (index >= 0) ownedApps.splice(index, 1)
  }
  await nextTick()
}

function expectNoUnhandledRejections(): void {
  expect(unhandledRejections).toEqual([])
}

beforeEach(async () => {
  vi.resetModules()
  configsByPath.clear()
  configsByPath.set(GAMES_PATH, cloneValue(BASE_GAMES_CONFIG))
  configsByPath.set(NOVELS_PATH, cloneValue(BASE_NOVELS_CONFIG))
  configsByPath.set(WEBSITES_PATH, cloneValue(BASE_WEBSITES_CONFIG))
  pageOrderData = cloneValue(BASE_PAGE_ORDER)
  phase = 'bootstrap'
  operations.splice(0)
  queuedWrites.splice(0)
  queuedReadGates.splice(0)
  ownedControls.splice(0)
  queuedSaveResponses.splice(0)
  ownedApps.splice(0)
  ownedUnhandledListeners.splice(0)
  ownedRendererEventCleanups.splice(0).forEach((unsubscribe) => unsubscribe())
  externalSaveSnapshots.splice(0)
  pageUpdateEvents.splice(0)
  notificationCalls.splice(0)
  autoSaveFeedback.splice(0)
  unhandledRejections.splice(0)
  syntheticSqliteSaveCalls.splice(0)
  setDataDirectoryCalls.splice(0)

  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalWindowAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
  previousLocalStorage = captureStorage(localStorage)
  previousSessionStorage = captureStorage(sessionStorage)
  previousRootAttributes = captureRootAttributes()
  previousRootStyle = document.documentElement.getAttribute('style')
  previousDocumentLanguage = document.documentElement.lang

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  installElectronApi()
  installMatchMedia()
  installWindowAlert()
  observeUnhandledRejections()
  await installPageUpdateObserver()

  const loaderModule = await import('../../configs/pages/PageConfigLoader')
  pageConfigLoader = loaderModule.pageConfigLoader
  await pageConfigLoader.ready()
  const managerModule = await import('../../utils/PageConfigManager')
  pageConfigManager = managerModule.pageConfigManager
  await pageConfigManager.getPages()

  const settingsModule = await import('../../utils/SaveManager.ts')
  settingsPersistence = settingsModule.default as unknown as SettingsPersistence
  vi.spyOn(settingsPersistence, 'loadSettingsResult').mockImplementation(async () => ({ ok: true, source: 'stored', settings: createSettingsFixture() }))
  vi.spyOn(settingsPersistence, 'saveSettingsDiff').mockImplementation((settings) => recordExternalSave(settings))
  vi.spyOn(settingsPersistence, 'setDataDirectory').mockImplementation((path) => {
    setDataDirectoryCalls.push(path)
    return true
  })

  const appearanceModule = await import('../../composables/useAppearance.ts')
  resetAppearance = () => appearanceModule.default.__resetForTest()
  resetAppearance()

  const localeModule = await import('../../locales')
  i18nPlugin = localeModule.default
  previousLocale = localeModule.getCurrentLanguage()
  setLocale = localeModule.setLanguage
  localeModule.setLanguage('zh-CN')

  const notificationModule = await import('../../utils/NotificationService.ts')
  const notifications = notificationModule.default
  vi.spyOn(notifications, 'autoSaveSettings').mockImplementation((success, errorMessage) => {
    autoSaveFeedback.push({
      success,
      ...(errorMessage === undefined || errorMessage === null ? {} : { errorMessage }),
    })
    return null
  })
  vi.spyOn(notifications, 'toast').mockImplementation((...args) => {
    notificationCalls.push({ method: 'toast', args })
    return null
  })

  const alertModule = await import('../../utils/AlertService.ts')
  vi.spyOn(alertModule.default, 'success').mockResolvedValue(undefined)
  vi.spyOn(alertModule.default, 'error').mockResolvedValue(undefined)

  const funUiModule = await import('../../fun-ui')
  FunUI = funUiModule.default
  const settingsViewModule = await import('../../pages/SettingsView.vue')
  SettingsView = settingsViewModule.default
  phase = 'business'
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  try {
    for (const owned of ownedApps.splice(0).reverse()) {
      try { owned.app.unmount() } catch (error) { cleanupErrors.push(error) }
      try { owned.host.remove() } catch (error) { cleanupErrors.push(error) }
    }

    for (const control of ownedControls) {
      try { control.release() } catch (error) { cleanupErrors.push(new Error('release ' + control.label + ': ' + String(error))) }
      try {
        if (!control.isSettled()) cleanupErrors.push(new Error('control remained unsettled: ' + control.label))
      } catch (error) {
        cleanupErrors.push(new Error('check ' + control.label + ': ' + String(error)))
      }
    }
    try {
      await Promise.all(ownedControls.map((control) => control.drained))
      await settleVueWork()
    } catch (error) {
      cleanupErrors.push(error)
    }
    if (unhandledRejections.length > 0) cleanupErrors.push(new Error('An unhandled rejection was observed in the owned fixture.'))
  } catch (error) {
    cleanupErrors.push(error)
  } finally {
    for (const unsubscribe of ownedRendererEventCleanups.splice(0)) {
      try { unsubscribe() } catch (error) { cleanupErrors.push(error) }
    }
    for (const listener of ownedUnhandledListeners.splice(0)) {
      try { window.removeEventListener('unhandledrejection', listener) } catch (error) { cleanupErrors.push(error) }
    }
    queuedWrites.splice(0)
    queuedReadGates.splice(0)
    queuedSaveResponses.splice(0)

    const restorationSteps: Array<{ label: string; run(): void }> = [
      { label: 'restore spies', run: () => vi.restoreAllMocks() },
      { label: 'restore timers', run: () => vi.useRealTimers() },
      { label: 'reset appearance manager', run: () => resetAppearance?.() },
      { label: 'restore locale', run: () => setLocale?.(previousLocale) },
      { label: 'restore local storage', run: () => restoreStorage(localStorage, previousLocalStorage) },
      { label: 'restore session storage', run: () => restoreStorage(sessionStorage, previousSessionStorage) },
      { label: 'restore root appearance', run: () => restoreRootAppearance(previousRootAttributes) },
      { label: 'restore document language', run: () => { document.documentElement.lang = previousDocumentLanguage } },
      { label: 'restore electronAPI descriptor', run: () => restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor) },
      { label: 'restore window matchMedia descriptor', run: () => restoreOwnDescriptor(window, 'matchMedia', originalWindowMatchMediaDescriptor) },
      { label: 'restore global matchMedia descriptor', run: () => restoreOwnDescriptor(globalThis, 'matchMedia', originalGlobalMatchMediaDescriptor) },
      { label: 'restore alert descriptor', run: () => restoreOwnDescriptor(window, 'alert', originalWindowAlertDescriptor) },
      { label: 'unstub globals', run: () => vi.unstubAllGlobals() },
    ]
    for (const step of restorationSteps) {
      try { step.run() } catch (error) { cleanupErrors.push(new Error(step.label + ': ' + String(error))) }
    }
    pageConfigLoader = undefined
    pageConfigManager = undefined
    settingsPersistence = undefined
    SettingsView = undefined
    FunUI = undefined
    i18nPlugin = undefined
    resetAppearance = undefined
    setLocale = undefined
  }
  expect(cleanupErrors).toEqual([])
})

describe('SettingsView parent handoff through real page management and editor', () => {
  it('waits for a real visibility and order write, then one canonical Settings save before commit', async () => {
    const mounted = await mountSettingsView('success-handoff')
    changeParentSettings(mounted)
    await enterPageManagement(mounted)
    const events = observeAndReadPageUpdateEvents()
    const eventStart = events.length
    const toastStart = notificationsFor(mounted).length

    const visibilityWrite = createDeferred<WriteResult>('show hidden page write', () => ({ success: true }))
    const visibilityReload = holdRead(PAGE_ORDER_PATH)
    queueWriteDeferred(PAGE_ORDER_PATH, visibilityWrite)
    findVisibilityButton(mounted.host, '小说收藏').click()
    await settleVueWork()
    expect(orderWrites()).toHaveLength(1)
    expect(orderWrites()[0]?.value).toEqual([
      { fileName: 'games.json', order: 1, isDefault: true, isHidden: false },
      { fileName: 'novels.json', order: 2, isDefault: true, isHidden: false },
      { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
    ])

    visibilityWrite.resolve({ success: true })
    await settleVueWork()
    expect(visibilityReload.intercepted).toBe(true)
    visibilityReload.release()
    await settleVueWork()
    expect(events).toHaveLength(eventStart + 1)
    expect(notificationsFor(mounted)).toHaveLength(toastStart + 1)

    const orderWrite = createDeferred<WriteResult>('move page order write', () => ({ success: true }))
    const orderReload = holdRead(PAGE_ORDER_PATH)
    queueWriteDeferred(PAGE_ORDER_PATH, orderWrite)
    findMoveUpButton(mounted.host, '小说收藏').click()
    await settleVueWork()
    expect(orderWrites()).toHaveLength(2)
    expect(orderWrites()[1]?.value).toEqual([
      { fileName: 'novels.json', order: 1, isDefault: true, isHidden: false },
      { fileName: 'games.json', order: 2, isDefault: true, isHidden: false },
      { fileName: 'websites.json', order: 3, isDefault: false, isHidden: false },
    ])

    const finalSave = createDeferred<boolean>('parent canonical settings save', () => false)
    queueSaveResponse(finalSave)
    const attemptId = 'settings-pages-order-held'
    const preparationPromise = callPublicPromise(mounted, 'prepareExit', attemptId)
    const preparationProbe = observePromise(preparationPromise, 'parent waits for page order')
    expect(callPublicPromise(mounted, 'prepareExit', attemptId)).toBe(preparationPromise)
    expect(readExitResult(await callPublicPromise(mounted, 'prepareExit', 'different-pages-attempt'))).toEqual({
      ok: false,
      code: 'EXIT_ATTEMPT_BUSY',
    })
    expect(readExitResult(await callPublicPromise(mounted, 'commitExit', attemptId))).toEqual({
      ok: false,
      code: 'EXIT_NOT_PREPARED',
    })
    await settleVueWork()
    expectPending(preparationProbe)
    expect(saveCallsFor(mounted)).toHaveLength(0)
    expect(mounted.settingsSavedSnapshots).toEqual([])
    expect(autoSaveFor(mounted)).toEqual([])
    expect(requireSettingsCategoryButton(mounted.host, 'general').disabled).toBe(true)
    expect(Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('.page-management-settings .page-item button'))
      .every((button) => button.disabled)).toBe(true)
    expect(Array.from(mounted.host.querySelectorAll<HTMLElement>('.page-management-settings .page-drag-handle'))
      .every((handle) => handle.getAttribute('draggable') === 'false')).toBe(true)
    expect(events).toHaveLength(eventStart + 1)

    orderWrite.resolve({ success: true })
    await settleVueWork()
    expect(orderReload.intercepted).toBe(true)
    expectPending(preparationProbe)
    expect(saveCallsFor(mounted)).toHaveLength(0)
    expect(events).toHaveLength(eventStart + 1)

    orderReload.release()
    await settleVueWork()
    expectPending(preparationProbe)
    expect(orderWrites()).toHaveLength(2)
    expect(configWrites(GAMES_PATH)).toHaveLength(0)
    expect(saveCallsFor(mounted)).toHaveLength(1)
    expectCanonicalSettings(saveCallsFor(mounted)[0])
    expect(mounted.settingsSavedSnapshots).toEqual([])
    expect(autoSaveFor(mounted)).toEqual([])
    expect(events).toHaveLength(eventStart + 2)
    expect(notificationsFor(mounted)).toHaveLength(toastStart + 2)

    finalSave.resolve(true)
    await settleVueWork()
    expectExit(preparationProbe, { ok: true })
    expect(mounted.settingsSavedSnapshots).toHaveLength(1)
    expectCanonicalSettings(mounted.settingsSavedSnapshots[0])
    expect(autoSaveFor(mounted)).toEqual([{ success: true }])
    expect(events).toHaveLength(eventStart + 2)

    const pageWritesBeforeCommit = orderWrites().length
    const settingsSavesBeforeCommit = saveCallsFor(mounted).length
    const pagesEventsBeforeCommit = events.length
    expect(readExitResult(await callPublicPromise(mounted, 'commitExit', attemptId))).toEqual({ ok: true })
    expect(orderWrites()).toHaveLength(pageWritesBeforeCommit)
    expect(saveCallsFor(mounted)).toHaveLength(settingsSavesBeforeCommit)
    expect(events).toHaveLength(pagesEventsBeforeCommit)
    expectNoUnhandledRejections()
  })

  it('propagates false and rejected real order writes, keeps the child and parent leases distinct, then retries after an explicit recovery write', async () => {
    const scenarios: Array<{ outcome: 'false' | 'reject'; owner: string }> = [
      { outcome: 'false', owner: 'false-order-write' },
      { outcome: 'reject', owner: 'rejected-order-write' },
    ]

    for (const scenario of scenarios) {
      const mounted = await mountSettingsView(scenario.owner)
      await enterPageManagement(mounted)
      const events = observeAndReadPageUpdateEvents()
      const eventStart = events.length
      const toastStart = notificationsFor(mounted).length
      const visibilityButton = findVisibilityButton(mounted.host, '小说收藏')
      const persistedAction = visibilityButton.getAttribute('aria-label')
      const writesBeforeFailure = orderWrites().length
      const failedWrite = createDeferred<WriteResult>('failed ' + scenario.outcome + ' page order', () => ({ success: false }))
      queueWriteDeferred(PAGE_ORDER_PATH, failedWrite)
      visibilityButton.click()
      await settleVueWork()
      expect(orderWrites()).toHaveLength(writesBeforeFailure + 1)
      const attemptId = 'failed-order-' + scenario.outcome
      const preparationPromise = callPublicPromise(mounted, 'prepareExit', attemptId)
      const preparationProbe = observePromise(preparationPromise, 'parent waits for failed order ' + scenario.outcome)
      await settleVueWork()
      expectPending(preparationProbe)
      expect(saveCallsFor(mounted)).toHaveLength(0)
      expect(mounted.settingsSavedSnapshots).toEqual([])

      if (scenario.outcome === 'false') failedWrite.resolve({ success: false, error: 'owned false order write' })
      else failedWrite.reject(new Error('owned rejected order write'))
      await settleVueWork()

      expectExit(preparationProbe, { ok: false, code: 'SAVE_FAILED' })
      expect(saveCallsFor(mounted)).toHaveLength(0)
      expect(mounted.settingsSavedSnapshots).toEqual([])
      expect(autoSaveFor(mounted)).toEqual([])
      expect(events).toHaveLength(eventStart)
      expect(notificationsFor(mounted)).toHaveLength(toastStart)
      expect(findVisibilityButton(mounted.host, '小说收藏').getAttribute('aria-label')).toBe(persistedAction)
      expect(readExitResult(await callPublicPromise(mounted, 'commitExit', attemptId))).toEqual({
        ok: false,
        code: 'EXIT_NOT_PREPARED',
      })

      expect(readExitResult(callPublicMethod(mounted, 'abortExit', attemptId))).toEqual({ ok: true })
      expect(readExitResult(await callPublicPromise(mounted, 'prepareExit', attemptId))).toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })

      const recoveryButton = findVisibilityButton(mounted.host, '小说收藏')
      const writesBeforeRecovery = orderWrites().length
      const recoveryWrite = createDeferred<WriteResult>('successful order recovery', () => ({ success: true }))
      const recoveryReload = holdRead(PAGE_ORDER_PATH)
      queueWriteDeferred(PAGE_ORDER_PATH, recoveryWrite)
      recoveryButton.click()
      await settleVueWork()
      expect(orderWrites()).toHaveLength(writesBeforeRecovery + 1)
      recoveryWrite.resolve({ success: true })
      await settleVueWork()
      expect(recoveryReload.intercepted).toBe(true)
      recoveryReload.release()
      await settleVueWork()
      expect(events).toHaveLength(eventStart + 1)
      expect(notificationsFor(mounted)).toHaveLength(toastStart + 1)

      changeParentSettings(mounted)
      const retryId = 'recovered-order-' + scenario.outcome
      const retryPrepare = observePromise(callPublicPromise(mounted, 'prepareExit', retryId), 'recovered parent prepare')
      await settleVueWork()
      expectExit(retryPrepare, { ok: true })
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expectCanonicalSettings(saveCallsFor(mounted)[0])
      expect(mounted.settingsSavedSnapshots).toHaveLength(1)
      expect(readExitResult(await callPublicPromise(mounted, 'commitExit', retryId))).toEqual({ ok: true })
      expect(orderWrites()).toHaveLength(writesBeforeFailure + 2)
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expectNoUnhandledRejections()
      await unmountSettingsView(mounted)
    }
  })

  it('saves only an explicitly confirmed editor change and waits for the real loader and manager refresh before the parent snapshot', async () => {
    const mounted = await mountSettingsView('editor-save-handoff')
    await enterPageManagement(mounted)
    const gamesRow = findPageRow(mounted.host, '我的游戏库')
    const editButton = gamesRow.querySelector<HTMLButtonElement>('button[aria-label="编辑页面"]')
    if (!editButton) throw new Error('Expected the real page editor button.')
    editButton.click()
    await settleVueWork()

    const nameInput = mounted.host.querySelector<HTMLInputElement>('.page-config-editor input[placeholder="例如：我的收藏"]')
    if (!nameInput) throw new Error('Expected the real PageConfigEditor name input.')
    nameInput.value = '未确认的编辑草稿'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    const writesBeforeDraftPrepare = configWrites(GAMES_PATH).length
    const draftPrepare = observePromise(callPublicPromise(mounted, 'prepareExit', 'unsaved-editor-draft'), 'unsaved draft prepare')
    await settleVueWork()
    expectExit(draftPrepare, { ok: true })
    expect(configWrites(GAMES_PATH)).toHaveLength(writesBeforeDraftPrepare)
    expect(configWrites(GAMES_PATH)).toHaveLength(0)
    expect(nameInput.value).toBe('未确认的编辑草稿')
    expect(saveCallsFor(mounted)).toEqual([])
    expectCanonicalSettings(mounted.settingsSavedSnapshots[0], true)
    expect(mounted.settingsSavedSnapshots).toHaveLength(1)
    expect(observeAndReadPageUpdateEvents()).toHaveLength(0)
    expect(readExitResult(callPublicMethod(mounted, 'abortExit', 'unsaved-editor-draft'))).toEqual({ ok: true })
    await nextTick()
    expect(nameInput.disabled).toBe(false)
    expect(nameInput.value).toBe('未确认的编辑草稿')

    const pageManager = requirePageConfigManager()
    const reloadSpy = vi.spyOn(pageManager, 'reloadAsync')
    const getPagesSpy = vi.spyOn(pageManager, 'getPages')
    reloadSpy.mockClear()
    getPagesSpy.mockClear()

    nameInput.value = '已明确保存的游戏库'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const configWrite = createDeferred<WriteResult>('explicit page config save', () => ({ success: false }))
    const loaderReload = holdRead(PAGE_ORDER_PATH)
    changeParentSettings(mounted)
    const finalSettingsSave = createDeferred<boolean>('settings save after child refresh', () => false)
    queueWriteDeferred(GAMES_PATH, configWrite)
    queueSaveResponse(finalSettingsSave)
    const saveButton = mounted.host.querySelector<HTMLButtonElement>('button[data-action="page-config-save"]')
    if (!saveButton) throw new Error('Expected the real PageConfigEditor Save button.')
    saveButton.click()
    await nextTick()
    expect(configWrites(GAMES_PATH)).toHaveLength(1)
    const attemptId = 'explicit-editor-save-parent'
    const preparationPromise = callPublicPromise(mounted, 'prepareExit', attemptId)
    const preparationProbe = observePromise(preparationPromise, 'parent waits for explicit editor save')
    await settleVueWork()
    expectPending(preparationProbe)
    expect(saveCallsFor(mounted)).toHaveLength(0)
    expect(observeAndReadPageUpdateEvents()).toHaveLength(0)

    configWrite.resolve({ success: true })
    await settleVueWork()
    expect(loaderReload.intercepted).toBe(true)
    expectPending(preparationProbe)
    expect(configWrites(GAMES_PATH)).toHaveLength(1)
    expect(saveCallsFor(mounted)).toHaveLength(0)
    expect(observeAndReadPageUpdateEvents()).toHaveLength(0)

    loaderReload.release()
    await settleVueWork()
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    expect(getPagesSpy).toHaveBeenCalledTimes(1)
    expect(findPageRow(mounted.host, '已明确保存的游戏库').textContent).toContain('已明确保存的游戏库')
    expect(configWrites(GAMES_PATH).map((operation) => operation.value)).toEqual([
      { ...cloneValue(BASE_GAMES_CONFIG), name: '已明确保存的游戏库' },
    ])
    expect(observeAndReadPageUpdateEvents()).toHaveLength(1)
    expect(notificationsFor(mounted)).toHaveLength(1)
    expectPending(preparationProbe)
    expect(saveCallsFor(mounted)).toHaveLength(1)
    expectCanonicalSettings(saveCallsFor(mounted)[0])
    expect(mounted.settingsSavedSnapshots).toHaveLength(1)
    expect(autoSaveFor(mounted)).toHaveLength(1)

    finalSettingsSave.resolve(true)
    await settleVueWork()
    expectExit(preparationProbe, { ok: true })
    expect(mounted.settingsSavedSnapshots).toHaveLength(2)
    expectCanonicalSettings(mounted.settingsSavedSnapshots[1])
    expect(autoSaveFor(mounted)).toEqual([{ success: true }, { success: true }])
    expect(configWrites(GAMES_PATH)).toHaveLength(1)
    expect(readExitResult(await callPublicPromise(mounted, 'commitExit', attemptId))).toEqual({ ok: true })
    expect(configWrites(GAMES_PATH)).toHaveLength(1)
    expect(saveCallsFor(mounted)).toHaveLength(1)
    expectNoUnhandledRejections()
  })

  it('ends an unmounted parent during accepted work while an independent real PageManagement parent completes first', async () => {
    const scenarios: Array<{ outcome: 'true' | 'false' | 'reject'; owner: string }> = [
      { outcome: 'true', owner: 'late-true' },
      { outcome: 'false', owner: 'late-false' },
      { outcome: 'reject', owner: 'late-reject' },
    ]

    for (const scenario of scenarios) {
      const hostA = await mountSettingsView('owner-a-' + scenario.owner)
      await enterPageManagement(hostA)
      const writesBeforeA = orderWrites().length
      const pendingWrite = createDeferred<WriteResult>('A late order result ' + scenario.outcome, () => ({ success: false }))
      const lateReload = scenario.outcome === 'true' ? holdRead(PAGE_ORDER_PATH) : undefined
      queueWriteDeferred(PAGE_ORDER_PATH, pendingWrite)
      findVisibilityButton(hostA.host, '小说收藏').click()
      await settleVueWork()
      expect(orderWrites()).toHaveLength(writesBeforeA + 1)
      const prepareA = observePromise(
        callPublicPromise(hostA, 'prepareExit', 'parent-a-' + scenario.outcome),
        'A prepare ' + scenario.outcome,
      )
      await settleVueWork()
      expectPending(prepareA)
      expect(saveCallsFor(hostA)).toHaveLength(0)

      const hostB = await mountSettingsView('owner-b-' + scenario.owner)
      changeParentSettings(hostB)
      await enterPageManagement(hostB)
      const prepareB = observePromise(
        callPublicPromise(hostB, 'prepareExit', 'parent-b-' + scenario.outcome),
        'B live prepare ' + scenario.outcome,
      )
      await settleVueWork()
      expectExit(prepareB, { ok: true })
      expect(saveCallsFor(hostB)).toHaveLength(1)
      expectCanonicalSettings(saveCallsFor(hostB)[0])
      expect(hostB.settingsSavedSnapshots).toHaveLength(1)
      expect(readExitResult(await callPublicPromise(hostB, 'commitExit', 'parent-b-' + scenario.outcome))).toEqual({ ok: true })

      const savesBeforeLateA = externalSaveSnapshots.length
      const bEventsBeforeLateA = hostB.settingsSavedSnapshots.length
      const autoSaveBeforeLateA = autoSaveFeedback.length
      const notificationsBeforeLateA = notificationCalls.length
      const pageEventsBeforeLateA = observeAndReadPageUpdateEvents().length
      await unmountSettingsView(hostA)
      await settleVueWork()
      expectExit(prepareA, { ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(hostA.settingsSavedSnapshots).toEqual([])

      if (scenario.outcome === 'true') pendingWrite.resolve({ success: true })
      else if (scenario.outcome === 'false') pendingWrite.resolve({ success: false, error: 'owned late false result' })
      else pendingWrite.reject(new Error('owned late rejected result'))
      await settleVueWork()
      if (lateReload) {
        expect(lateReload.intercepted).toBe(true)
        expect(externalSaveSnapshots).toHaveLength(savesBeforeLateA)
        expect(notificationCalls).toHaveLength(notificationsBeforeLateA)
        expect(observeAndReadPageUpdateEvents()).toHaveLength(pageEventsBeforeLateA)
        lateReload.release()
        await settleVueWork()
      }

      expect(externalSaveSnapshots).toHaveLength(savesBeforeLateA)
      expect(hostB.settingsSavedSnapshots).toHaveLength(bEventsBeforeLateA)
      expect(autoSaveFeedback).toHaveLength(autoSaveBeforeLateA)
      expect(notificationCalls).toHaveLength(notificationsBeforeLateA)
      expect(observeAndReadPageUpdateEvents()).toHaveLength(pageEventsBeforeLateA)
      expect(externalSaveSnapshots.slice(savesBeforeLateA)).toEqual([])
      expect(saveCallsFor(hostB)).toHaveLength(1)
      expect(orderWrites()).toHaveLength(writesBeforeA + 1)
      expectNoUnhandledRejections()
      await unmountSettingsView(hostB)
    }
  })
})

