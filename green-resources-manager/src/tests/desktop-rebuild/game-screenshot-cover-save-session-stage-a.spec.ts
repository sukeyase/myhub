import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import {
  createMemoryHistory,
  createRouter,
  type Router,
  type RouterHistory,
} from 'vue-router'
import { createI18n } from 'vue-i18n'
import {
  defineComponent,
  h,
  nextTick,
  type App,
  type Component,
  type Plugin,
} from 'vue'
import type { PageConfig } from '../../configs/pages/PageConfigLoader'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'

type ElectronAPI = NonNullable<Window['electronAPI']>
type ReadJsonResponse = { success: boolean; data?: unknown; error?: string }
type SavePageResponse = { ok: boolean; message?: string }
type ToastCall = [type: string, title: string, message: string, results?: unknown, options?: unknown]

const SCREENSHOT_NOTIFICATION_DELAY_MS = 100
const FIXED_NOW = 1_791_532_800_000
const PAGE_ID = 'games'
const GAME_ID = 'owned-game-cover-save-session'
const GAME_NAME = 'Owned Cover Save Fixture'
const SCREENSHOT_DIRECTORY = 'synthetic-owned/game-screenshots'
const SCREENSHOT_FILEPATH = SCREENSHOT_DIRECTORY + '/owned-capture.png'
const WINDOW_TITLE = 'Owned cover-save fixture window'
const COVER_UPDATED_TITLE = '封面已更新'
const SCREENSHOT_SUCCEEDED_TITLE = '截图成功'

const SORT_OPTIONS: PageConfig['sortOptions'] = [
  { id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' },
  { id: 'name-desc', label: '名称降序', field: 'name', order: 'desc' },
]

const PAGE_CONFIG = {
  id: PAGE_ID,
  name: '游戏截图封面测试页',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: SORT_OPTIONS,
  emptyStateConfig: {
    icon: '',
    title: '暂无游戏',
    description: '',
    buttonText: '',
    buttonAction: '',
  },
  toolbarConfig: {
    items: [{ type: 'multi-select' }, { type: 'sort' }],
    sortOptions: SORT_OPTIONS,
    pageType: 'games',
  },
  dialogConfig: {
    addTitle: '添加',
    editTitle: '编辑',
    addButtonText: '添加',
    editButtonText: '保存',
  },
  filterConfig: [
    {
      key: 'tags',
      title: '标签筛选',
      filterType: 'resourceField',
      params: { resource: 'game', field: 'tags' },
      isArray: true,
    },
  ],
} satisfies PageConfig

const GAME_ROW = {
  id: GAME_ID,
  pageId: PAGE_ID,
  resourceType: 'game',
  name: GAME_NAME,
  nickname: 'fixture-nickname',
  nameZh: '合成游戏',
  nameEn: 'Synthetic Game',
  nameJa: '合成ゲーム',
  description: 'Synthetic description retained by the screenshot save.',
  developers: ['Fixture Studio'],
  publisher: 'Fixture Publisher',
  tags: ['Keep this tag'],
  engine: 'fixture-engine',
  coverPath: '',
  resourcePath: 'synthetic-owned/apps/game.exe',
  folderSize: 41,
  playTime: 23,
  playCount: 3,
  visitedSessions: ['2026-10-01T02:03:04.000Z'],
  addedDate: '2026-09-30',
  rating: 4,
  comment: 'keep this comment',
  isFavorite: true,
  storageBinding: null,
  parentFolderId: null,
}

const EXPECTED_SAVED_GAME = {
  id: GAME_ID,
  resourceType: 'game',
  name: GAME_NAME,
  nickname: 'fixture-nickname',
  nameZh: '合成游戏',
  nameEn: 'Synthetic Game',
  nameJa: '合成ゲーム',
  description: 'Synthetic description retained by the screenshot save.',
  developers: ['Fixture Studio'],
  publisher: 'Fixture Publisher',
  tags: ['Keep this tag'],
  engine: 'fixture-engine',
  coverPath: SCREENSHOT_FILEPATH,
  resourcePath: 'synthetic-owned/apps/game.exe',
  folderSize: 41,
  playTime: 23,
  playCount: 3,
  visitedSessions: ['2026-10-01T02:03:04.000Z'],
  addedDate: '2026-09-30',
  rating: 4,
  comment: 'keep this comment',
  isFavorite: true,
  storageBinding: null,
  parentFolderId: null,
}

const SCREENSHOT_RESULT = {
  success: true,
  filepath: SCREENSHOT_FILEPATH,
  windowName: WINDOW_TITLE,
  gameId: GAME_ID,
  matchedGame: true,
  gameFolder: SCREENSHOT_DIRECTORY,
}

const saveManagerMock = vi.hoisted(() => ({
  getWorkspaceLayout: vi.fn(async (_key: string): Promise<Record<string, unknown> | null> => null),
  saveWorkspaceLayout: vi.fn(async (_key: string, _patch: Record<string, unknown>): Promise<boolean> => true),
  getSortSetting: vi.fn(async (_key: string): Promise<string | null> => null),
  saveSortSetting: vi.fn(async (_key: string, _sort: string): Promise<boolean> => true),
  getLayoutSetting: vi.fn(async (_key: string): Promise<number> => 100),
  saveLayoutSetting: vi.fn(async (_key: string, _scale: number): Promise<void> => undefined),
  loadSettings: vi.fn(async () => ({
    recommendations: { enabled: true },
    screenshotLocation: 'custom',
    screenshotsPath: 'synthetic-owned/game-screenshots',
    screenshotFormat: 'png',
    screenshotQuality: 87,
    screenshotNotification: true,
    autoOpenScreenshotFolder: false,
    smartWindowDetection: true,
    screenshotKey: 'Ctrl+F12',
  })),
  reset(): void {
    this.getWorkspaceLayout.mockClear()
    this.saveWorkspaceLayout.mockClear()
    this.getSortSetting.mockClear()
    this.saveSortSetting.mockClear()
    this.getLayoutSetting.mockClear()
    this.saveLayoutSetting.mockClear()
    this.loadSettings.mockClear()
  },
}))

const notificationMock = vi.hoisted(() => ({
  toast: vi.fn((
    _type: string,
    _title: string,
    _message: string,
    _results?: unknown,
    _options?: unknown,
  ): null => null),
  native: vi.fn((_title: string, _message: string): false => false),
}))

vi.mock('../../utils/SaveManager.ts', () => ({
  default: {
    dataDirectory: '',
    getWorkspaceLayout: saveManagerMock.getWorkspaceLayout,
    saveWorkspaceLayout: saveManagerMock.saveWorkspaceLayout,
    getSortSetting: saveManagerMock.getSortSetting,
    saveSortSetting: saveManagerMock.saveSortSetting,
    getLayoutSetting: saveManagerMock.getLayoutSetting,
    saveLayoutSetting: saveManagerMock.saveLayoutSetting,
    loadSettings: saveManagerMock.loadSettings,
  },
}))

vi.mock('../../utils/NotificationService.ts', () => ({
  default: notificationMock,
}))

interface StorageSnapshot {
  existed: boolean
  value: string | null
}

interface AttributeSnapshot {
  existed: boolean
  value: string | null
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  isPending: () => boolean
}

interface SaveRequest {
  pageId: string
  resources: unknown[]
  response: Deferred<SavePageResponse>
}

interface OwnedFixture {
  root: HTMLDivElement
  previousElectronApi: PropertyDescriptor | undefined
  installedElectronApi: PropertyDescriptor | undefined
  previousAudio: PropertyDescriptor | undefined
  installedAudio: PropertyDescriptor | undefined
  previousPinia: Pinia | undefined
  previousLanguage: string
  previousAppLanguage: StorageSnapshot
  previousHtmlLang: AttributeSnapshot
  previousFeedback: StorageSnapshot
  wrapper?: VueWrapper
  wrapperMounted: boolean
  app?: App
  router?: Router
  history?: RouterHistory
  globalScreenshotTrigger?: () => void
  saveRequests: SaveRequest[]
  pendingPromises: Promise<unknown>[]
  releaseDeferreds: Array<() => void>
  vueDiagnostics: string[]
  windowDiagnostics: string[]
  windowErrorListener?: EventListener
  windowRejectionListener?: EventListener
  audioSources: string[]
  audioPlayCount: number
  released: boolean
}

interface GamePageWorkspace {
  fixture: OwnedFixture
  api: Partial<ElectronAPI> & Record<string, unknown>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  sqliteSavePageResources: ReturnType<typeof vi.fn>
  wrapper: VueWrapper
}

const OWNED_FIXTURES = new Set<OwnedFixture>()
let GenericResourceViewComponent: Component | undefined
let resetWorkspacePanelSession: (() => void) | undefined
let resetBatchImportCoordinator: (() => void) | undefined
let beforeEachEnvironment: {
  locale: string
  appLanguage: StorageSnapshot
  htmlLang: AttributeSnapshot
} | undefined

const AppPageHeaderFixture = defineComponent({
  name: 'AppPageHeader',
  props: {
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    icon: { type: String, default: '' },
  },
  setup(props) {
    return () => h('header', { 'data-owned-page-header': '' }, props.title)
  },
})

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: { name: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

const COMPONENT_STUBS = {
  default: true,
  RouterView: false,
  BaseView: false,
  GameToolbar: false,
  Toolbar: false,
  ResourceLibraryCollection: false,
  ResourceCollectionGrid: false,
  ResourceListView: false,
  MediaCard: false,
  BatchAddTagDialog: false,
  BatchDeleteTagDialog: false,
  FunButton: false,
  FunCard: false,
  FunTag: false,
  FunInput: false,
  FunTagInput: false,
  FunContextMenu: false,
  AppPageHeader: AppPageHeaderFixture,
  AppIcon: AppIconStub,
}

function cloneGameRow() {
  return {
    ...GAME_ROW,
    developers: [...GAME_ROW.developers],
    tags: [...GAME_ROW.tags],
    visitedSessions: [...GAME_ROW.visitedSessions],
  }
}

function makeReadJsonFile() {
  return vi.fn(async (filePath: string): Promise<ReadJsonResponse> => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return {
        success: true,
        data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }],
      }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: PAGE_CONFIG }
    }
    return { success: false, error: 'owned memory fixture rejects this config path' }
  })
}

function captureStorageSnapshot(key: string): StorageSnapshot {
  const value = window.localStorage.getItem(key)
  return { existed: value !== null, value }
}

function restoreStorageSnapshot(key: string, snapshot: StorageSnapshot): void {
  if (snapshot.existed) window.localStorage.setItem(key, snapshot.value ?? '')
  else window.localStorage.removeItem(key)
}

function captureHtmlLang(): AttributeSnapshot {
  return {
    existed: document.documentElement.hasAttribute('lang'),
    value: document.documentElement.getAttribute('lang'),
  }
}

function restoreHtmlLang(snapshot: AttributeSnapshot): void {
  if (snapshot.existed) document.documentElement.setAttribute('lang', snapshot.value ?? '')
  else document.documentElement.removeAttribute('lang')
}

function sameDescriptor(
  left: PropertyDescriptor | undefined,
  right: PropertyDescriptor | undefined,
): boolean {
  if (!left || !right) return left === right
  return left.configurable === right.configurable
    && left.enumerable === right.enumerable
    && left.writable === right.writable
    && left.value === right.value
    && left.get === right.get
    && left.set === right.set
}

function restoreOwnedProperty(
  target: object,
  property: PropertyKey,
  previous: PropertyDescriptor | undefined,
  installed: PropertyDescriptor | undefined,
): void {
  const current = Object.getOwnPropertyDescriptor(target, property)
  if (installed && !sameDescriptor(current, installed)) {
    throw new Error('The fixture-owned property changed before cleanup: ' + String(property))
  }
  if (!installed && !sameDescriptor(current, previous)) {
    throw new Error('An uninstalled fixture property changed before cleanup: ' + String(property))
  }
  if (previous) Object.defineProperty(target, property, previous)
  else if (!Reflect.deleteProperty(target, property)) {
    throw new Error('Could not remove the fixture-owned property: ' + String(property))
  }
}

function installOwnedAudio(fixture: OwnedFixture): void {
  const previous = fixture.previousAudio
  if (previous && previous.configurable === false) {
    throw new Error('Cannot safely replace the existing Audio descriptor')
  }
  class OwnedAudio {
    volume = 0

    constructor(readonly source: string) {
      fixture.audioSources.push(source)
    }

    async play(): Promise<void> {
      fixture.audioPlayCount += 1
    }
  }
  Object.defineProperty(globalThis, 'Audio', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: OwnedAudio,
  })
  fixture.installedAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio')
}

function ownFixture(): OwnedFixture {
  const fixture: OwnedFixture = {
    root: document.createElement('div'),
    previousElectronApi: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    installedElectronApi: undefined,
    previousAudio: Object.getOwnPropertyDescriptor(globalThis, 'Audio'),
    installedAudio: undefined,
    previousPinia: getActivePinia(),
    previousLanguage: getCurrentLanguage(),
    previousAppLanguage: captureStorageSnapshot('app-language'),
    previousHtmlLang: captureHtmlLang(),
    previousFeedback: captureStorageSnapshot('grm-recommendation-feedback'),
    wrapperMounted: false,
    saveRequests: [],
    pendingPromises: [],
    releaseDeferreds: [],
    vueDiagnostics: [],
    windowDiagnostics: [],
    audioSources: [],
    audioPlayCount: 0,
    released: false,
  }
  fixture.root.dataset.testOwner = 'game-screenshot-cover-save-session-stage-a'
  fixture.windowErrorListener = (event: Event) => {
    const error = event as ErrorEvent
    fixture.windowDiagnostics.push('window error: ' + (error.message || String(error.error)))
  }
  fixture.windowRejectionListener = (event: Event) => {
    const rejection = event as PromiseRejectionEvent
    fixture.windowDiagnostics.push('unhandled rejection: ' + formatError(rejection.reason))
  }
  window.addEventListener('error', fixture.windowErrorListener)
  window.addEventListener('unhandledrejection', fixture.windowRejectionListener)
  OWNED_FIXTURES.add(fixture)
  document.body.appendChild(fixture.root)
  window.localStorage.setItem('grm-recommendation-feedback', JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-game-screenshot-cover-fixture',
  }))
  installOwnedAudio(fixture)
  return fixture
}

function installElectronApi(
  fixture: OwnedFixture,
  api: Partial<ElectronAPI> & Record<string, unknown>,
): void {
  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (current && current.configurable === false) {
    throw new Error('Cannot install the owned in-memory electronAPI descriptor')
  }
  if (!sameDescriptor(current, fixture.previousElectronApi)) {
    throw new Error('electronAPI changed after the fixture captured its descriptor')
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
  fixture.installedElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
}

function createDeferred<T>(fixture: OwnedFixture, fallbackValue: T): Deferred<T> {
  let settled = false
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  fixture.releaseDeferreds.push(() => resolve(fallbackValue))
  fixture.pendingPromises.push(promise)
  return {
    promise,
    resolve,
    isPending: () => !settled,
  }
}

function makeMemoryApi(fixture: OwnedFixture) {
  const sqliteGetPageData = vi.fn(async (_pageId: string) => ({
    ok: true,
    data: [cloneGameRow()],
  }))
  const sqliteSavePageResources = vi.fn((pageId: string, resources: unknown[]) => {
    const response = createDeferred<SavePageResponse>(fixture, { ok: true })
    fixture.saveRequests.push({
      pageId,
      resources: JSON.parse(JSON.stringify(resources)) as unknown[],
      response,
    })
    return response.promise
  })
  const api = {
    readJsonFile: makeReadJsonFile(),
    writeJsonFile: vi.fn(async (_path: string, _data: unknown) => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData,
    sqliteSavePageResources,
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: false, size: 0 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn((_callback: (...args: unknown[]) => void) => () => undefined),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn((_callback: (...args: unknown[]) => void) => () => undefined),
    recommendQuery: vi.fn(async () => ({
      ok: true,
      data: { hits: [], total: 0, disabled: false, warnings: [] },
    })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'synthetic-activity' } })),
    launchGame: vi.fn(async () => ({ success: true, pid: 0, windowTitles: [] })),
    launchGameWithLocale: vi.fn(async () => ({ success: true, pid: 0, windowTitles: [] })),
    openExternal: vi.fn(async () => ({ success: true })),
    onGameProcessEnded: vi.fn((_callback: (...args: unknown[]) => void) => () => undefined),
    ensureDirectory: vi.fn(async (_path: string) => ({ success: true })),
    takeScreenshot: vi.fn(async (
      _path: string,
      _format: string,
      _quality: number,
      _runningGames: Record<string, unknown>,
    ) => SCREENSHOT_RESULT),
    updateGlobalShortcut: vi.fn(async (key: string) => ({ success: true, key })),
    onGlobalScreenshotTrigger: vi.fn((listener: () => void) => {
      fixture.globalScreenshotTrigger = listener
    }),
    removeGlobalScreenshotListener: vi.fn(() => {
      fixture.globalScreenshotTrigger = undefined
    }),
    openFolder: vi.fn(async (_path: string) => ({ success: true })),
    listFiles: vi.fn(async () => ({ success: true, files: [] })),
    renameFolder: vi.fn(async () => ({ success: true })),
  } as unknown as Partial<ElectronAPI> & Record<string, unknown>

  return { api, sqliteGetPageData, sqliteSavePageResources }
}

function captureAppPlugin(fixture: OwnedFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
      app.config.errorHandler = (error, _instance, info) => {
        fixture.vueDiagnostics.push(info + ': ' + formatError(error))
      }
    },
  }
}

function testI18n(): Plugin {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': i18n.global.getLocaleMessage('zh-CN') },
  })
}

function attemptCleanup(label: string, action: () => void, errors: string[]): void {
  try {
    action()
  } catch (error) {
    errors.push(label + ': ' + formatError(error))
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function flushOwnedWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function releaseFixture(fixture: OwnedFixture): Promise<void> {
  if (fixture.released) return
  fixture.released = true
  const errors: string[] = []
  let wrapperUnmountFailed = false
  if (fixture.wrapper && fixture.wrapperMounted) {
    try {
      fixture.wrapper.unmount()
      fixture.wrapperMounted = false
    } catch (error) {
      wrapperUnmountFailed = true
      errors.push('unmount owned GenericResourceView: ' + formatError(error))
    }
  }
  if ((!fixture.wrapper || wrapperUnmountFailed) && fixture.app) {
    attemptCleanup('unmount captured Vue app', () => fixture.app?.unmount(), errors)
  }
  if (fixture.router) {
    attemptCleanup('stop owned router history listening', () => {
      if (fixture.router) fixture.router.listening = false
    }, errors)
  }
  if (fixture.history) {
    attemptCleanup('destroy owned memory RouterHistory', () => fixture.history?.destroy(), errors)
  }
  for (const release of fixture.releaseDeferreds.splice(0)) {
    attemptCleanup('release owned pending save response', release, errors)
  }
  const settled = await Promise.allSettled(fixture.pendingPromises)
  for (const result of settled) {
    if (result.status === 'rejected') errors.push('drain owned API promise: ' + formatError(result.reason))
  }
  try {
    await flushOwnedWork()
  } catch (error) {
    errors.push('flush owned Vue and promise work: ' + formatError(error))
  }
  if (fixture.vueDiagnostics.length > 0) {
    errors.push('captured Vue errors: ' + fixture.vueDiagnostics.join(' | '))
  }
  if (fixture.windowDiagnostics.length > 0) {
    errors.push('captured window errors: ' + fixture.windowDiagnostics.join(' | '))
  }
  if (fixture.windowErrorListener) {
    attemptCleanup('remove owned window error listener', () => {
      window.removeEventListener('error', fixture.windowErrorListener as EventListener)
    }, errors)
  }
  if (fixture.windowRejectionListener) {
    attemptCleanup('remove owned window rejection listener', () => {
      window.removeEventListener('unhandledrejection', fixture.windowRejectionListener as EventListener)
    }, errors)
  }
  attemptCleanup('restore fixture-owned electronAPI descriptor', () => {
    restoreOwnedProperty(window, 'electronAPI', fixture.previousElectronApi, fixture.installedElectronApi)
  }, errors)
  attemptCleanup('restore fixture-owned Audio descriptor', () => {
    restoreOwnedProperty(globalThis, 'Audio', fixture.previousAudio, fixture.installedAudio)
  }, errors)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), errors)
  attemptCleanup('restore recommendation-feedback storage', () => {
    restoreStorageSnapshot('grm-recommendation-feedback', fixture.previousFeedback)
  }, errors)
  attemptCleanup('restore locale', () => setLanguage(fixture.previousLanguage), errors)
  attemptCleanup('restore app-language storage', () => {
    restoreStorageSnapshot('app-language', fixture.previousAppLanguage)
  }, errors)
  attemptCleanup('restore html lang attribute', () => restoreHtmlLang(fixture.previousHtmlLang), errors)
  attemptCleanup('remove owned mount root', () => {
    if (fixture.root.parentElement === document.body) document.body.removeChild(fixture.root)
    else if (fixture.root.isConnected) throw new Error('Owned root moved outside document.body')
  }, errors)
  OWNED_FIXTURES.delete(fixture)
  if (errors.length > 0) throw new Error('Owned screenshot-cover fixture cleanup failed:\n' + errors.join('\n'))
}

async function withOwnedFixture(run: (fixture: OwnedFixture) => Promise<void>): Promise<void> {
  const fixture = ownFixture()
  let primaryError: unknown
  let failed = false
  try {
    await run(fixture)
  } catch (error) {
    failed = true
    primaryError = error
  }
  let cleanupError: unknown
  try {
    await releaseFixture(fixture)
  } catch (error) {
    cleanupError = error
  }
  if (failed && cleanupError !== undefined) {
    throw new Error(
      'Primary assertion failed: ' + formatError(primaryError)
      + '\nFixture cleanup also failed: ' + formatError(cleanupError),
    )
  }
  if (failed) throw primaryError
  if (cleanupError !== undefined) throw cleanupError
}

async function mountGamePage(fixture: OwnedFixture): Promise<GamePageWorkspace> {
  const seed = makeMemoryApi(fixture)
  installElectronApi(fixture, seed.api)

  const history = createMemoryHistory()
  fixture.history = history
  const router = createRouter({
    history,
    routes: [{ path: '/games', name: 'games', component: defineComponent({ render: () => h('div') }) }],
  })
  fixture.router = router
  await router.push({ name: 'games' })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const component = GenericResourceViewComponent
  if (!component) throw new Error('GenericResourceView was not initialized from the memory config fixture')
  const wrapper = mount(component, {
    attachTo: fixture.root,
    props: {
      pageConfig: PAGE_CONFIG,
      resourceType: 'Game',
      folderWindowScope: null,
    },
    global: {
      plugins: [captureAppPlugin(fixture), router, pinia, testI18n()],
      stubs: COMPONENT_STUBS,
    },
  })
  fixture.wrapper = wrapper
  fixture.wrapperMounted = true
  await flushOwnedWork()
  return {
    fixture,
    api: seed.api,
    sqliteGetPageData: seed.sqliteGetPageData,
    sqliteSavePageResources: seed.sqliteSavePageResources,
    wrapper,
  }
}

function publicProp(wrapper: VueWrapper, name: string): unknown {
  const props: unknown = wrapper.props()
  return typeof props === 'object' && props !== null
    ? (props as Record<string, unknown>)[name]
    : undefined
}

function assertHydratedEmptyCoverGame(wrapper: VueWrapper): void {
  const card = wrapper.findAllComponents({ name: 'MediaCard' }).find((candidate) => {
    const item = publicProp(candidate, 'item')
    return item instanceof BaseResources
      && (((item as any).id?.value ?? (item as any).id) === GAME_ID)
  })
  if (!card) throw new Error('The real MediaCard did not expose the hydrated synthetic Game')
  const item = publicProp(card, 'item') as any
  expect(item).toBeInstanceOf(BaseResources)
  expect(item.resourceType?.value ?? item.resourceType).toBe('game')
  expect(item.coverPath).toEqual(expect.objectContaining({ value: '' }))
}

function fireRegisteredGlobalScreenshot(fixture: OwnedFixture): void {
  const trigger = fixture.globalScreenshotTrigger
  if (!trigger) throw new Error('GenericResourceView did not register its real global screenshot listener')
  trigger()
}

function firstSaveRequest(fixture: OwnedFixture): SaveRequest {
  const request = fixture.saveRequests[0]
  if (!request) throw new Error('No memory sqliteSavePageResources request was issued')
  return request
}

function assertSaveIssuedAndStillPending(fixture: OwnedFixture): SaveRequest {
  const request = firstSaveRequest(fixture)
  expect(fixture.saveRequests).toHaveLength(1)
  expect(request.pageId).toBe(PAGE_ID)
  expect(request.resources).toEqual([EXPECTED_SAVED_GAME])
  expect(request.response.isPending(), 'the observed save must still be held before lifecycle/context changes').toBe(true)
  return request
}

function toastCallsForTitle(title: string): ToastCall[] {
  return notificationMock.toast.mock.calls.filter((call) => call[1] === title) as ToastCall[]
}

function expectScreenshotSuccessToast(): void {
  expect(notificationMock.toast).toHaveBeenCalledWith(
    'success',
    SCREENSHOT_SUCCEEDED_TITLE,
    '截图已保存为: ' + SCREENSHOT_FILEPATH
      + '\n游戏文件夹: ' + SCREENSHOT_DIRECTORY
      + '\n窗口: ' + WINDOW_TITLE,
  )
}

function expectCoverUpdatedToast(): void {
  expect(notificationMock.toast).toHaveBeenCalledWith(
    'success',
    COVER_UPDATED_TITLE,
    '已自动将截图设置为 "' + GAME_NAME + '" 的封面图',
  )
}

async function showScreenshotSuccessSeparately(workspace: GamePageWorkspace): Promise<void> {
  await vi.advanceTimersByTimeAsync(SCREENSHOT_NOTIFICATION_DELAY_MS)
  await flushOwnedWork()
  expectScreenshotSuccessToast()
  expect(toastCallsForTitle(SCREENSHOT_SUCCEEDED_TITLE)).toHaveLength(1)
  expect(toastCallsForTitle(COVER_UPDATED_TITLE)).toHaveLength(0)
  expect(workspace.api.openFolder).not.toHaveBeenCalled()
}

function assertOneRealScreenshotFlow(workspace: GamePageWorkspace): void {
  expect(workspace.api.onGlobalScreenshotTrigger).toHaveBeenCalledTimes(1)
  expect(workspace.api.takeScreenshot).toHaveBeenCalledTimes(1)
  expect(workspace.api.ensureDirectory).toHaveBeenCalledWith(SCREENSHOT_DIRECTORY)
  expect(workspace.fixture.audioSources).toEqual(['./camera.mp3'])
  expect(workspace.fixture.audioPlayCount).toBe(1)
}

beforeAll(async () => {
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previousElectronApi && previousElectronApi.configurable === false) {
    throw new Error('Cannot install the owned memory page-config bootstrap electronAPI descriptor')
  }
  const readJsonFile = makeReadJsonFile()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: { readJsonFile },
  })
  try {
    const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    expect(readJsonFile.mock.calls.map(([path]) => path).sort()).toEqual([
      'configs/pages/GamePage.json',
      'configs/pages/pageOrder.json',
    ])
    const batchImport = await import('../../composables/useBatchImportCoordinator')
    resetBatchImportCoordinator = batchImport.__resetCoordinatorForTest
    resetBatchImportCoordinator()
    const workspacePanels = await import('../../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
    const { default: view } = await import('../../components/GenericResourceView.vue')
    GenericResourceViewComponent = view
  } finally {
    if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else if (!Reflect.deleteProperty(window, 'electronAPI')) {
      throw new Error('Could not remove the owned memory page-config bootstrap electronAPI')
    }
  }
})

beforeEach(() => {
  beforeEachEnvironment = {
    locale: getCurrentLanguage(),
    appLanguage: captureStorageSnapshot('app-language'),
    htmlLang: captureHtmlLang(),
  }
  saveManagerMock.reset()
  notificationMock.toast.mockClear()
  notificationMock.native.mockClear()
  resetWorkspacePanelSession?.()
  resetBatchImportCoordinator?.()
  setLanguage('zh-CN')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW)
})

afterEach(async () => {
  const errors: string[] = []
  for (const fixture of [...OWNED_FIXTURES]) {
    try {
      await releaseFixture(fixture)
    } catch (error) {
      errors.push('release remaining fixture: ' + formatError(error))
    }
  }
  attemptCleanup('reset workspace panel session', () => resetWorkspacePanelSession?.(), errors)
  attemptCleanup('reset batch-import coordinator', () => resetBatchImportCoordinator?.(), errors)
  saveManagerMock.reset()
  notificationMock.toast.mockClear()
  notificationMock.native.mockClear()
  const snapshot = beforeEachEnvironment
  if (snapshot) {
    attemptCleanup('restore prior locale', () => setLanguage(snapshot.locale), errors)
    attemptCleanup('restore app-language storage', () => {
      restoreStorageSnapshot('app-language', snapshot.appLanguage)
    }, errors)
    attemptCleanup('restore html lang attribute', () => restoreHtmlLang(snapshot.htmlLang), errors)
  }
  beforeEachEnvironment = undefined
  if (vi.isFakeTimers()) attemptCleanup('clear owned timers', () => vi.clearAllTimers(), errors)
  attemptCleanup('restore spies', () => vi.restoreAllMocks(), errors)
  if (vi.isFakeTimers()) attemptCleanup('restore real timers', () => vi.useRealTimers(), errors)
  if (errors.length > 0) throw new Error(errors.join('\n'))
})

describe('screenshot cover save context: real GenericResourceView public flow', () => {
  it('saves the complete synthetic Game payload and separates screenshot feedback from cover feedback', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountGamePage(fixture)
      assertHydratedEmptyCoverGame(workspace.wrapper)
      expect(workspace.sqliteGetPageData).toHaveBeenCalledWith(PAGE_ID)
      expect(workspace.api.onGlobalScreenshotTrigger).toHaveBeenCalledTimes(1)

      fireRegisteredGlobalScreenshot(fixture)
      await flushOwnedWork()

      assertOneRealScreenshotFlow(workspace)
      const request = assertSaveIssuedAndStillPending(fixture)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      await showScreenshotSuccessSeparately(workspace)

      request.response.resolve({ ok: true })
      await request.response.promise
      await flushOwnedWork()

      expectCoverUpdatedToast()
      expect(toastCallsForTitle(COVER_UPDATED_TITLE)).toHaveLength(1)
      expect(toastCallsForTitle(SCREENSHOT_SUCCEEDED_TITLE)).toHaveLength(1)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(workspace.api.openFolder).not.toHaveBeenCalled()
    })
  })

  it('does not publish cover success when the already-issued save resolves after real owner unmount', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountGamePage(fixture)
      assertHydratedEmptyCoverGame(workspace.wrapper)

      fireRegisteredGlobalScreenshot(fixture)
      await flushOwnedWork()

      assertOneRealScreenshotFlow(workspace)
      const request = assertSaveIssuedAndStillPending(fixture)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      await showScreenshotSuccessSeparately(workspace)

      const root = workspace.wrapper.get('.generic-resource-view').element
      workspace.wrapper.unmount()
      fixture.wrapperMounted = false
      expect(root.isConnected, 'the actual GenericResourceView owner must be detached before releasing save').toBe(false)

      request.response.resolve({ ok: true })
      await request.response.promise
      await flushOwnedWork()

      expect(toastCallsForTitle(COVER_UPDATED_TITLE)).toHaveLength(0)
      expect(toastCallsForTitle(SCREENSHOT_SUCCEEDED_TITLE)).toHaveLength(1)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(workspace.api.openFolder).not.toHaveBeenCalled()
    })
  })

  it('keeps the old request bound to its original page but does not publish cover success after public pageConfig changes', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountGamePage(fixture)
      assertHydratedEmptyCoverGame(workspace.wrapper)

      fireRegisteredGlobalScreenshot(fixture)
      await flushOwnedWork()

      assertOneRealScreenshotFlow(workspace)
      const request = assertSaveIssuedAndStillPending(fixture)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      await showScreenshotSuccessSeparately(workspace)

      const nextPageConfig = {
        ...PAGE_CONFIG,
        id: 'owned-next-game-page',
        name: '切换后的游戏测试页',
      } satisfies PageConfig
      await workspace.wrapper.setProps({ pageConfig: nextPageConfig })
      await flushOwnedWork()

      expect(publicProp(workspace.wrapper, 'pageConfig')).toEqual(nextPageConfig)
      expect(workspace.wrapper.get('[data-owned-page-header]').text()).toBe(nextPageConfig.name)
      expect(request.pageId).toBe(PAGE_ID)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)

      request.response.resolve({ ok: true })
      await request.response.promise
      await flushOwnedWork()

      expect(toastCallsForTitle(COVER_UPDATED_TITLE)).toHaveLength(0)
      expect(toastCallsForTitle(SCREENSHOT_SUCCEEDED_TITLE)).toHaveLength(1)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(workspace.api.openFolder).not.toHaveBeenCalled()
    })
  })
})
