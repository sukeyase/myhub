import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView, type Router, type RouterHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick, type App, type Component, type Plugin } from 'vue'
import FunUI from '../fun-ui'
import type { PageConfig } from '../configs/pages/PageConfigLoader'
import type { MediaGroupData } from '../types/MediaGroup'
import type { StorageBinding } from '../types/storageBinding'
import type { RecommendationQueryInput, RecommendationResult } from '../types/recommendation'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'

const notificationMock = vi.hoisted(() => ({
  toast: vi.fn((_type: string, _title: string, _message: string): void => undefined),
}))

const saveManagerMock = vi.hoisted(() => ({
  dataDirectory: '',
  getWorkspaceLayout: vi.fn(async (_key: string) => null),
  saveWorkspaceLayout: vi.fn(async (_key: string, _patch: Record<string, unknown>) => true),
  getSortSetting: vi.fn(async (_pageType: string) => null),
  saveSortSetting: vi.fn(async (_pageType: string, _sortBy: string) => true),
  getLayoutSetting: vi.fn(async (_pageType: string) => null),
  saveLayoutSetting: vi.fn(async (_pageType: string, _scale: number) => undefined),
  loadSettings: vi.fn(async () => ({ recommendations: { enabled: false } })),
}))

vi.mock('../utils/NotificationService.ts', () => ({ default: notificationMock }))
vi.mock('../utils/SaveManager.ts', () => ({ default: saveManagerMock }))

interface SyntheticGameSaveData {
  id: string
  resourceType: 'game'
  name: string
  nickname: string
  nameZh: string
  nameEn: string
  nameJa: string
  description: string
  developers: string[]
  publisher: string
  tags: string[]
  engine: string
  coverPath: string
  resourcePath: string
  folderSize: number
  playTime: number
  playCount: number
  visitedSessions: string[]
  addedDate: string
  rating: number
  comment: string
  isFavorite: boolean
  storageBinding: StorageBinding | null
  parentFolderId: string | null
}

interface SyntheticGameDbRow extends SyntheticGameSaveData {
  pageId: 'games'
  fileExists: boolean
}

type GameFixtureKey = 'alpha' | 'beta' | 'gamma'

const EXPECTED_GAME_SAVE_DATA: Record<GameFixtureKey, SyntheticGameSaveData> = {
  alpha: {
    id: 'game-alpha',
    resourceType: 'game',
    name: 'Alpha',
    nickname: 'Alpha Alias',
    nameZh: '阿尔法',
    nameEn: 'Alpha English',
    nameJa: 'アルファ',
    description: 'Synthetic description alpha',
    developers: ['Studio Alpha', 'Partner Alpha'],
    publisher: 'Publisher Alpha',
    tags: ['Campus', 'RPG'],
    engine: 'Synthetic Engine A',
    coverPath: 'synthetic-only/covers/alpha.png',
    resourcePath: 'synthetic-only/games/alpha.exe',
    folderSize: 1280,
    playTime: 14,
    playCount: 3,
    visitedSessions: ['2026-01-02T03:04:05.000Z'],
    addedDate: '2025-12-01T00:00:00.000Z',
    rating: 4,
    comment: 'Synthetic comment alpha',
    isFavorite: true,
    storageBinding: {
      version: 1,
      stableId: 'volser:AA00-0001',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'synthetic-only/games/alpha.exe',
      entryKind: 'file',
      originalDriveLetter: 'S:',
      volumeLabelHint: 'Synthetic Alpha Volume',
      createdAt: '2026-01-02T03:04:05.000Z',
      updatedAt: '2026-01-02T03:04:05.000Z',
    },
    parentFolderId: null,
  },
  beta: {
    id: 'game-beta',
    resourceType: 'game',
    name: 'Beta',
    nickname: 'Beta Alias',
    nameZh: '贝塔',
    nameEn: 'Beta English',
    nameJa: 'ベータ',
    description: 'Synthetic description beta',
    developers: ['Studio Beta'],
    publisher: 'Publisher Beta',
    tags: ['Mystery', 'Visual Novel'],
    engine: 'Synthetic Engine B',
    coverPath: 'synthetic-only/covers/beta.png',
    resourcePath: 'synthetic-only/games/beta.exe',
    folderSize: 2560,
    playTime: 27,
    playCount: 5,
    visitedSessions: ['2026-02-03T04:05:06.000Z', '2026-03-04T05:06:07.000Z'],
    addedDate: '2025-12-02T00:00:00.000Z',
    rating: 3,
    comment: 'Synthetic comment beta',
    isFavorite: false,
    storageBinding: {
      version: 1,
      stableId: 'volser:BB00-0002',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'synthetic-only/games/beta.exe',
      entryKind: 'file',
      originalDriveLetter: 'T:',
      volumeLabelHint: 'Synthetic Beta Volume',
      createdAt: '2026-02-03T04:05:06.000Z',
      updatedAt: '2026-03-04T05:06:07.000Z',
    },
    parentFolderId: null,
  },
  gamma: {
    id: 'game-gamma',
    resourceType: 'game',
    name: 'Gamma',
    nickname: 'Gamma Alias',
    nameZh: '伽马',
    nameEn: 'Gamma English',
    nameJa: 'ガンマ',
    description: 'Synthetic description gamma',
    developers: ['Studio Gamma', 'Partner Gamma'],
    publisher: 'Publisher Gamma',
    tags: ['Indie', 'Puzzle'],
    engine: 'Synthetic Engine C',
    coverPath: 'synthetic-only/covers/gamma.png',
    resourcePath: 'synthetic-only/games/gamma.exe',
    folderSize: 3840,
    playTime: 39,
    playCount: 8,
    visitedSessions: ['2026-04-05T06:07:08.000Z'],
    addedDate: '2025-12-03T00:00:00.000Z',
    rating: 5,
    comment: 'Synthetic comment gamma',
    isFavorite: true,
    storageBinding: {
      version: 1,
      stableId: 'volser:CC00-0003',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'synthetic-only/games/gamma.exe',
      entryKind: 'file',
      originalDriveLetter: 'U:',
      volumeLabelHint: 'Synthetic Gamma Volume',
      createdAt: '2026-04-05T06:07:08.000Z',
      updatedAt: '2026-04-05T06:07:08.000Z',
    },
    parentFolderId: null,
  },
}

const GAME_KEYS: GameFixtureKey[] = ['alpha', 'beta', 'gamma']
const SORT_OPTIONS: PageConfig['sortOptions'] = [
  { id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' },
  { id: 'name-desc', label: '名称降序', field: 'name', order: 'desc' },
]

const GAME_PAGE_CONFIG: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: 'game',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: SORT_OPTIONS,
  emptyStateConfig: {
    icon: 'game',
    title: '暂无游戏',
    description: '',
    buttonText: '',
    buttonAction: '',
  },
  toolbarConfig: {
    items: [
      { type: 'search', action: 'filterBySearch', placeholder: '搜索资源' },
      { type: 'multi-select' },
      { type: 'sort' },
    ],
    sortOptions: SORT_OPTIONS,
    pageType: 'games',
  },
  dialogConfig: {
    addTitle: '添加游戏',
    editTitle: '编辑游戏',
    addButtonText: '添加',
    editButtonText: '保存',
  },
  filterConfig: [],
}

interface SaveApiResult {
  ok: boolean
  message?: string
}

interface SaveRequest {
  pageId: string
  resources: unknown[]
}

interface DeferredSave {
  promise: Promise<SaveApiResult>
  settled: boolean
  settle(result: SaveApiResult): void
}

type FixtureElectronApi = Pick<
  NonNullable<Window['electronAPI']>,
  | 'readJsonFile'
  | 'writeJsonFile'
  | 'deleteFile'
  | 'deleteDirectory'
  | 'checkFileExists'
  | 'getFileStats'
  | 'sqliteGetPageData'
  | 'sqliteSavePageResources'
  | 'sqliteDeleteResource'
  | 'folderList'
  | 'folderChildren'
  | 'folderTreeChildren'
  | 'folderAncestors'
  | 'folderChildCounts'
  | 'onFoldersChanged'
  | 'onGameProcessEnded'
  | 'mediaGroupList'
  | 'mediaGroupListUngrouped'
  | 'mediaGroupGetByResource'
  | 'onMediaGroupsChanged'
  | 'recommendQuery'
>

interface StorageSnapshot {
  existed: boolean
  value: string | null
}

interface AttributeSnapshot {
  existed: boolean
  value: string | null
}

interface LanguageSnapshot {
  locale: string
  appLanguage: StorageSnapshot
  htmlLang: AttributeSnapshot
}

interface OwnedFixture {
  root: HTMLDivElement
  previousElectronApi: PropertyDescriptor | undefined
  installedElectronApi: PropertyDescriptor | undefined
  previousPinia: Pinia | undefined
  previousLanguage: LanguageSnapshot
  previousGameView: StorageSnapshot
  previousFeedback: StorageSnapshot
  wrapper?: VueWrapper
  app?: App
  router?: Router
  history?: RouterHistory
  api?: FixtureElectronApi
  saveRequests: SaveRequest[]
  queuedSaveResponses: Promise<SaveApiResult>[]
  deferredSaves: Set<DeferredSave>
  pendingPromises: Promise<unknown>[]
  readPageIds: string[]
  unexpectedConfigPaths: string[]
  released: boolean
}

interface MountedWorkspace {
  fixture: OwnedFixture
  wrapper: VueWrapper
}

const OWNED_FIXTURES = new Set<OwnedFixture>()
let GenericResourceViewComponent: Component | undefined
let resetWorkspacePanelSession: (() => void) | undefined
let resetBatchImportCoordinator: (() => void) | undefined

const WorkspaceSlotHost = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  inheritAttrs: false,
  emits: ['update:rightOpen'],
  setup(_props, { slots, emit }) {
    return () => h('div', { class: 'resource-batch-record-delete-workspace' }, [
      h('header', slots.header?.()),
      h('aside', slots.left?.()),
      h('main', slots.main?.()),
      h(
        'aside',
        slots.right?.({ closePanel: () => emit('update:rightOpen', false) }),
      ),
    ])
  },
})

const LibraryPageFrameStub = defineComponent({
  name: 'LibraryPageFrame',
  setup(_props, { slots }) {
    return () => h('div', { class: 'resource-batch-record-delete-page-frame' }, [
      h('div', { 'data-page-slot': 'categories' }, slots.categories?.()),
      h('div', { 'data-page-slot': 'default' }, slots.default?.()),
    ])
  },
})

const COMPONENT_STUBS = {
  AdaptiveWorkspaceShell: WorkspaceSlotHost,
  LibraryPageFrame: LibraryPageFrameStub,
  ResourceLibraryFolderTree: true,
  FilterSidebar: true,
  ResourceFilterSummary: true,
  TypeCapsuleBar: true,
  ResourceContextPanel: true,
  ResourceLibraryContextContent: true,
  ResourceLibraryGroupSection: true,
  RecommendationSection: true,
  FolderTreeChildren: true,
  AlbumPagesGrid: true,
  ComicViewer: true,
  PdfReader: true,
  TextReader: true,
  EbookReader: true,
  ContentView: true,
  ResourcesEditDialog: true,
  ResourceFolderEditDialog: true,
  ResourceFolderCard: true,
  ExpandableResourceFolderCard: true,
  FolderChildrenGrid: true,
  FolderBreadcrumb: true,
  FolderDeleteConfirmDialog: true,
  FolderPickerDialog: true,
  PathUpdateDialog: true,
  ScraperUpdateDialog: true,
  FolderVideosGrid: true,
  BatchAddTagDialog: true,
  BatchDeleteTagDialog: true,
  CategoryPickerDialog: true,
  BookmarkImportDialog: true,
  GroupCreateDialog: true,
  GroupMergeConfirmDialog: true,
  GroupSplitDialog: true,
  MediaGroupDetailPanel: true,
}

function syntheticDatabaseRows(): SyntheticGameDbRow[] {
  return GAME_KEYS.map((key) => {
    const saveData = EXPECTED_GAME_SAVE_DATA[key]
    return {
      ...saveData,
      developers: [...saveData.developers],
      tags: [...saveData.tags],
      visitedSessions: [...saveData.visitedSessions],
      storageBinding: saveData.storageBinding ? { ...saveData.storageBinding } : null,
      pageId: 'games',
      fileExists: true,
    }
  })
}

function captureStorageSnapshot(key: string): StorageSnapshot {
  const value = window.localStorage.getItem(key)
  return value === null ? { existed: false, value: null } : { existed: true, value }
}

function restoreStorageSnapshot(key: string, snapshot: StorageSnapshot): void {
  if (snapshot.existed) window.localStorage.setItem(key, snapshot.value ?? '')
  else window.localStorage.removeItem(key)
}

function captureHtmlLang(): AttributeSnapshot {
  const existed = document.documentElement.hasAttribute('lang')
  return {
    existed,
    value: existed ? document.documentElement.getAttribute('lang') : null,
  }
}

function restoreHtmlLang(snapshot: AttributeSnapshot): void {
  if (snapshot.existed) document.documentElement.setAttribute('lang', snapshot.value ?? '')
  else document.documentElement.removeAttribute('lang')
}

function captureLanguage(): LanguageSnapshot {
  return {
    locale: getCurrentLanguage(),
    appLanguage: captureStorageSnapshot('app-language'),
    htmlLang: captureHtmlLang(),
  }
}

function sameDescriptor(left: PropertyDescriptor | undefined, right: PropertyDescriptor | undefined): boolean {
  if (!left || !right) return left === right
  return left.configurable === right.configurable
    && left.enumerable === right.enumerable
    && left.writable === right.writable
    && left.value === right.value
    && left.get === right.get
    && left.set === right.set
}

function ownFixture(): OwnedFixture {
  const fixture: OwnedFixture = {
    root: document.createElement('div'),
    previousElectronApi: Object.getOwnPropertyDescriptor(globalThis, 'electronAPI'),
    installedElectronApi: undefined,
    previousPinia: getActivePinia(),
    previousLanguage: captureLanguage(),
    previousGameView: captureStorageSnapshot('myhub.resource-view-mode.games'),
    previousFeedback: captureStorageSnapshot('grm-recommendation-feedback'),
    saveRequests: [],
    queuedSaveResponses: [],
    deferredSaves: new Set(),
    pendingPromises: [],
    readPageIds: [],
    unexpectedConfigPaths: [],
    released: false,
  }
  fixture.root.dataset.testid = 'resource-batch-record-delete-owned-root'
  OWNED_FIXTURES.add(fixture)
  document.body.appendChild(fixture.root)
  window.localStorage.setItem('myhub.resource-view-mode.games', 'grid')
  window.localStorage.setItem('grm-recommendation-feedback', JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-resource-batch-record-delete-fixture',
  }))
  setLanguage('zh-CN')
  return fixture
}

function installElectronApi(fixture: OwnedFixture, api: FixtureElectronApi): void {
  const current = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  if (current && current.configurable === false) {
    throw new Error('Cannot install the synthetic electronAPI: the existing descriptor is non-configurable')
  }
  if (!sameDescriptor(current, fixture.previousElectronApi)) {
    throw new Error('electronAPI changed after this fixture captured its descriptor')
  }
  Object.defineProperty(globalThis, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
  fixture.installedElectronApi = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  fixture.api = api
}

function restoreElectronApi(fixture: OwnedFixture): void {
  const current = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  const installed = fixture.installedElectronApi
  if (!installed) {
    if (!sameDescriptor(current, fixture.previousElectronApi)) {
      throw new Error('electronAPI changed after this fixture left it uninstalled')
    }
    return
  }
  if (!sameDescriptor(current, installed)) {
    throw new Error('electronAPI no longer matches this fixture owner during cleanup')
  }
  if (fixture.previousElectronApi) {
    Object.defineProperty(globalThis, 'electronAPI', fixture.previousElectronApi)
  } else if (current && !Reflect.deleteProperty(globalThis, 'electronAPI')) {
    throw new Error('Could not remove the fixture-owned electronAPI property')
  }
}

function makeFixtureApi(fixture: OwnedFixture): FixtureElectronApi {
  const rows = syntheticDatabaseRows()
  const api = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return {
          success: true,
          data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }],
        }
      }
      if (filePath === 'configs/pages/GamePage.json') {
        return { success: true, data: GAME_PAGE_CONFIG }
      }
      fixture.unexpectedConfigPaths.push(filePath)
      return { success: false, error: 'resource-batch-record-delete fixture path is outside its config whitelist' }
    }),
    writeJsonFile: vi.fn(async (_filePath: string, _data: unknown) => ({ success: true })),
    deleteFile: vi.fn(async (_filePath: string) => ({ success: true })),
    deleteDirectory: vi.fn(async (_directoryPath: string) => ({ success: true })),
    checkFileExists: vi.fn(async (_filePath: string) => ({ success: true, exists: true })),
    getFileStats: vi.fn(async (_filePath: string) => ({ success: true, isFile: true, size: 4096 })),
    sqliteGetPageData: vi.fn(async (pageId: string) => {
      fixture.readPageIds.push(pageId)
      if (pageId !== 'games') return { ok: false, message: 'fixture only serves the synthetic games page' }
      return { ok: true, data: rows }
    }),
    sqliteSavePageResources: vi.fn((pageId: string, resources: unknown[]) => {
      fixture.saveRequests.push({ pageId, resources })
      return fixture.queuedSaveResponses.shift() ?? Promise.resolve({ ok: true })
    }),
    sqliteDeleteResource: vi.fn(async (_tableName: string, _resourceId: string) => ({ ok: true })),
    folderList: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['folderList']>[0]) => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['folderChildren']>[0]) => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['folderTreeChildren']>[0]) => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['folderAncestors']>[0]) => ({ ok: true, data: [] })),
    folderChildCounts: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['folderChildCounts']>[0]) => ({ ok: true, data: {} })),
    onFoldersChanged: vi.fn((_callback: Parameters<NonNullable<Window['electronAPI']>['onFoldersChanged']>[0]) => () => undefined),
    onGameProcessEnded: vi.fn((_callback: Parameters<NonNullable<Window['electronAPI']>['onGameProcessEnded']>[0]) => () => undefined),
    mediaGroupList: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['mediaGroupList']>[0]) => ({ ok: true as const, data: [] as MediaGroupData[] })),
    mediaGroupListUngrouped: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['mediaGroupListUngrouped']>[0]) => ({ ok: true as const, data: [] })),
    mediaGroupGetByResource: vi.fn(async (_input: Parameters<NonNullable<Window['electronAPI']>['mediaGroupGetByResource']>[0]) => ({ ok: true as const, data: null })),
    onMediaGroupsChanged: vi.fn((_callback: Parameters<NonNullable<Window['electronAPI']>['onMediaGroupsChanged']>[0]) => () => undefined),
    recommendQuery: vi.fn(async (_input: RecommendationQueryInput): Promise<RecommendationResult> => ({
      ok: true,
      data: { hits: [], total: 0, disabled: true, warnings: [] },
    })),
  } satisfies FixtureElectronApi
  return api
}

function createDeferredSave(fixture: OwnedFixture): DeferredSave {
  let resolvePromise!: (result: SaveApiResult) => void
  const promise = new Promise<SaveApiResult>((resolve) => {
    resolvePromise = resolve
  })
  const deferred: DeferredSave = {
    promise,
    settled: false,
    settle(result) {
      if (deferred.settled) return
      deferred.settled = true
      resolvePromise(result)
    },
  }
  fixture.deferredSaves.add(deferred)
  fixture.pendingPromises.push(promise)
  fixture.queuedSaveResponses.push(promise)
  return deferred
}

function settleDeferredSave(fixture: OwnedFixture, deferred: DeferredSave, result: SaveApiResult): void {
  deferred.settle(result)
  fixture.deferredSaves.delete(deferred)
}

function queueSaveResult(fixture: OwnedFixture, result: SaveApiResult): void {
  fixture.queuedSaveResponses.push(Promise.resolve(result))
}

function testI18n(): Plugin {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': i18n.global.getLocaleMessage('zh-CN') },
  })
}

function captureAppPlugin(fixture: OwnedFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
    },
  }
}

function resetOwnedMocks(): void {
  notificationMock.toast.mockClear()
  saveManagerMock.getWorkspaceLayout.mockClear()
  saveManagerMock.saveWorkspaceLayout.mockClear()
  saveManagerMock.getSortSetting.mockClear()
  saveManagerMock.saveSortSetting.mockClear()
  saveManagerMock.getLayoutSetting.mockClear()
  saveManagerMock.saveLayoutSetting.mockClear()
  saveManagerMock.loadSettings.mockClear()
}

function attemptCleanup(label: string, action: () => void, errors: string[]): void {
  try {
    action()
  } catch (error) {
    errors.push(label + ': ' + (error instanceof Error ? error.message : String(error)))
  }
}

async function flushOwnedWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

async function releaseFixture(fixture: OwnedFixture): Promise<void> {
  if (fixture.released) return
  fixture.released = true
  const errors: string[] = []
  let wrapperUnmountFailed = false
  if (fixture.wrapper) {
    try {
      fixture.wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      errors.push('unmount owned Vue Test Utils wrapper: ' + (error instanceof Error ? error.message : String(error)))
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
  for (const deferred of [...fixture.deferredSaves]) {
    attemptCleanup('release held synthetic save', () => {
      settleDeferredSave(fixture, deferred, { ok: false, message: 'owned fixture cleanup' })
    }, errors)
  }
  await Promise.allSettled(fixture.pendingPromises)
  for (let flush = 0; flush < 2; flush += 1) {
    try {
      await flushOwnedWork()
    } catch (error) {
      errors.push('drain owned Vue work: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  attemptCleanup('reset workspace panel session', () => resetWorkspacePanelSession?.(), errors)
  attemptCleanup('reset batch-import coordinator', () => resetBatchImportCoordinator?.(), errors)
  attemptCleanup('restore fixture-owned electronAPI descriptor', () => restoreElectronApi(fixture), errors)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), errors)
  attemptCleanup('restore fixture-owned feedback storage', () => {
    restoreStorageSnapshot('myhub.resource-view-mode.games', fixture.previousGameView)
    restoreStorageSnapshot('grm-recommendation-feedback', fixture.previousFeedback)
  }, errors)
  attemptCleanup('restore locale', () => setLanguage(fixture.previousLanguage.locale), errors)
  attemptCleanup('restore app-language storage', () => {
    restoreStorageSnapshot('app-language', fixture.previousLanguage.appLanguage)
  }, errors)
  attemptCleanup('restore html lang attribute', () => restoreHtmlLang(fixture.previousLanguage.htmlLang), errors)
  attemptCleanup('remove owned mount root', () => {
    if (fixture.root.parentElement === document.body) document.body.removeChild(fixture.root)
    else if (fixture.root.isConnected) throw new Error('Owned root moved outside document.body')
  }, errors)
  OWNED_FIXTURES.delete(fixture)
  if (errors.length > 0) throw new Error('Owned resource-batch-record-delete fixture cleanup failed:\n' + errors.join('\n'))
}

function makeResourceRoute(): Component {
  const view = GenericResourceViewComponent
  if (!view) throw new Error('GenericResourceView has not been initialized')
  return defineComponent({
    name: 'ResourceBatchRecordDeleteGamesRoute',
    setup() {
      return () => h(view, { pageConfig: GAME_PAGE_CONFIG, resourceType: 'Game' })
    },
  })
}

async function mountOwned(
  fixture: OwnedFixture,
  component: Component,
  plugins: Plugin[],
  props: Record<string, unknown> = {},
): Promise<VueWrapper> {
  const wrapper = mount(component, {
    attachTo: fixture.root,
    props,
    global: {
      plugins: [captureAppPlugin(fixture), ...plugins],
      stubs: COMPONENT_STUBS,
    },
  })
  fixture.wrapper = wrapper
  return wrapper
}

async function mountWorkspace(fixture: OwnedFixture): Promise<MountedWorkspace> {
  const api = makeFixtureApi(fixture)
  installElectronApi(fixture, api)
  const history = createMemoryHistory()
  fixture.history = history
  const router = createRouter({
    history,
    routes: [{ path: '/games', name: 'games', component: makeResourceRoute() }],
  })
  fixture.router = router
  await router.push({ name: 'games' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = await mountOwned(fixture, RouterView, [router, pinia, testI18n(), FunUI])
  await flushOwnedWork()
  return { fixture, wrapper }
}

async function withOwnedFixture(run: (fixture: OwnedFixture) => Promise<void>): Promise<void> {
  const fixture = ownFixture()
  let primaryError: unknown
  let failed = false
  try {
    resetWorkspacePanelSession?.()
    resetBatchImportCoordinator?.()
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
    const combined = new Error(
      'Primary resource-batch-record-delete assertion failed: '
      + (primaryError instanceof Error ? primaryError.message : String(primaryError))
      + '\nFixture cleanup also failed: '
      + (cleanupError instanceof Error ? cleanupError.message : String(cleanupError)),
    )
    Object.defineProperties(combined, {
      primaryError: { value: primaryError },
      cleanupError: { value: cleanupError },
    })
    throw combined
  }
  if (failed) throw primaryError
  if (cleanupError !== undefined) throw cleanupError
}

function findMultiSelectButton(wrapper: VueWrapper, text: string) {
  const matches = wrapper.findAll('button').filter((button) => button.attributes('aria-label') === text)
  expect(matches, 'public button labelled ' + text).toHaveLength(1)
  const button = matches[0]
  if (!button) throw new Error('Expected a public button labelled ' + text)
  return button
}

function findResourceCard(wrapper: VueWrapper, name: string) {
  const matches = wrapper.findAll('.media-card').filter((card) => {
    const title = card.find('.media-title')
    return title.exists() && title.text().trim() === name
  })
  expect(matches, 'real public MediaCard for ' + name).toHaveLength(1)
  const card = matches[0]
  if (!card) throw new Error('Expected a real MediaCard for ' + name)
  return card
}

function visibleResourceNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.media-card .media-title').map((title) => title.text().trim())
}

function isResourceSelected(wrapper: VueWrapper, name: string): boolean {
  const card = wrapper.findAll('.media-card').find((candidate) => {
    const title = candidate.find('.media-title')
    return title.exists() && title.text().trim() === name
  })
  if (!card) return false
  const checkbox = card.find<HTMLInputElement>('.multi-select-checkbox input')
  return checkbox.exists() && checkbox.element.checked
}

function isMultiSelectActive(wrapper: VueWrapper): boolean {
  return wrapper.findAll('button').some((button) =>
    button.attributes('aria-label') === '退出多选' && button.attributes('aria-pressed') === 'true',
  )
}

async function expectResourceNames(workspace: MountedWorkspace, names: string[]): Promise<void> {
  await flushOwnedWork()
  expect(visibleResourceNames(workspace.wrapper)).toEqual(names)
}

async function enterMultiSelect(workspace: MountedWorkspace): Promise<void> {
  await findMultiSelectButton(workspace.wrapper, '多选模式').trigger('click')
  await flushOwnedWork()
  expect(findMultiSelectButton(workspace.wrapper, '退出多选').attributes('aria-pressed')).toBe('true')
}

async function exitMultiSelect(workspace: MountedWorkspace): Promise<void> {
  await findMultiSelectButton(workspace.wrapper, '退出多选').trigger('click')
  await flushOwnedWork()
  expect(findMultiSelectButton(workspace.wrapper, '多选模式').attributes('aria-pressed')).toBe('false')
}

async function selectResource(workspace: MountedWorkspace, name: string): Promise<void> {
  await findResourceCard(workspace.wrapper, name).trigger('click')
  await flushOwnedWork()
  const checkbox = findResourceCard(workspace.wrapper, name).find<HTMLInputElement>('.multi-select-checkbox input')
  expect(checkbox.exists(), 'public multi-select checkbox for ' + name).toBe(true)
  expect(checkbox.element.checked, 'selected state for ' + name).toBe(true)
}

function findBatchDeleteMenuItem(): HTMLElement {
  const matches = Array.from(document.body.querySelectorAll<HTMLElement>(
    '.fun-context-menu .fun-context-item',
  )).filter((item) => item.querySelector('.fun-context-label')?.textContent?.trim() === String(i18n.global.t('common.resourceTrash.batchRemoveRecords')))
  expect(matches, 'real FunContextMenu item for the legal batchDelete action').toHaveLength(1)
  const item = matches[0]
  if (!item) throw new Error('Expected the public batchDelete context-menu item')
  return item
}

async function openBatchDeleteDialog(workspace: MountedWorkspace, contextCardName: string): Promise<void> {
  await findResourceCard(workspace.wrapper, contextCardName).trigger('contextmenu', {
    clientX: 140,
    clientY: 100,
  })
  await flushOwnedWork()
  findBatchDeleteMenuItem().click()
  await flushOwnedWork()
  const dialog = findBatchDeleteDialog()
  expect(dialog, 'real BatchDeleteConfirmDialog').not.toBeNull()
  const selectedCount = Array.from(workspace.fixture.root.querySelectorAll<HTMLInputElement>('.multi-select-checkbox input'))
    .filter((checkbox) => checkbox.checked).length
  expect(dialog?.querySelector('.batch-delete-confirm-dialog__description')?.textContent?.trim()).toBe(
    String(i18n.global.t('common.resourceTrash.batchRemoveDescription', { count: selectedCount })),
  )
}

function findBatchDeleteDialog() {
  return document.body.querySelector<HTMLElement>('.batch-delete-confirm-dialog[role="dialog"]')
}

function findDialogButton(action: 'confirm' | 'cancel') {
  const dialog = findBatchDeleteDialog()
  if (!dialog) throw new Error('Expected the public batch-delete confirmation dialog')
  const button = dialog.querySelector<HTMLButtonElement>('.batch-delete-confirm-dialog__' + action)
  if (!button) throw new Error('Expected the public batch-delete dialog button for ' + action)
  return button
}

function expectedRows(keys: GameFixtureKey[]): SyntheticGameSaveData[] {
  return keys.map((key) => EXPECTED_GAME_SAVE_DATA[key])
}

function expectSaveRequest(fixture: OwnedFixture, index: number, keys: GameFixtureKey[]): void {
  const request = fixture.saveRequests[index]
  expect(request, 'sqliteSavePageResources call ' + (index + 1)).toBeDefined()
  expect(request?.pageId).toBe('games')
  expect(request?.resources).toEqual(expectedRows(keys))
}

function successToastCount(): number {
  return notificationMock.toast.mock.calls.filter(([type]) => type === 'success').length
}

function expectNoPhysicalDeletion(fixture: OwnedFixture): void {
  const api = fixture.api
  if (!api) throw new Error('Expected the owned synthetic Electron API')
  expect(api.deleteFile).not.toHaveBeenCalled()
  expect(api.deleteDirectory).not.toHaveBeenCalled()
  expect(api.sqliteDeleteResource).not.toHaveBeenCalled()
  expect(api.writeJsonFile).not.toHaveBeenCalled()
}

beforeAll(async () => {
  const previousElectronApi = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  if (previousElectronApi && previousElectronApi.configurable === false) {
    throw new Error('Cannot install the page-config bootstrap electronAPI descriptor')
  }
  const bootstrapApi = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return {
          success: true,
          data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }],
        }
      }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE_CONFIG }
      return { success: false, error: 'bootstrap config path is outside the fixture whitelist' }
    }),
  }
  Object.defineProperty(globalThis, 'electronAPI', {
    configurable: true,
    writable: true,
    value: bootstrapApi,
  })
  let initializationError: unknown
  let initializationFailed = false
  try {
    const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await pageConfigLoader.ready()
    if (!pageConfigLoader.getPageConfig('games')) {
      throw new Error('Synthetic GamePage.json did not load into PageConfigLoader')
    }
    const batchImport = await import('../composables/useBatchImportCoordinator')
    resetBatchImportCoordinator = batchImport.__resetCoordinatorForTest
    resetBatchImportCoordinator()
    const { default: view } = await import('../components/MyhubResourceView.vue')
    GenericResourceViewComponent = view
    const workspacePanels = await import('../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
    resetWorkspacePanelSession()
  } catch (error) {
    initializationFailed = true
    initializationError = error
  }
  let restoreError: unknown
  try {
    if (previousElectronApi) Object.defineProperty(globalThis, 'electronAPI', previousElectronApi)
    else if (!Reflect.deleteProperty(globalThis, 'electronAPI')) {
      throw new Error('Could not remove the page-config bootstrap electronAPI property')
    }
  } catch (error) {
    restoreError = error
  }
  if (initializationFailed && restoreError !== undefined) {
    const combined = new Error(
      'Resource batch record-delete suite initialization failed: '
      + (initializationError instanceof Error ? initializationError.message : String(initializationError))
      + '\nBootstrap descriptor restoration failed: '
      + (restoreError instanceof Error ? restoreError.message : String(restoreError)),
    )
    Object.defineProperties(combined, {
      primaryError: { value: initializationError },
      cleanupError: { value: restoreError },
    })
    throw combined
  }
  if (initializationFailed) throw initializationError
  if (restoreError !== undefined) throw restoreError
})

beforeEach(() => {
  resetOwnedMocks()
  resetWorkspacePanelSession?.()
  resetBatchImportCoordinator?.()
})

afterEach(async () => {
  const errors: string[] = []
  for (const fixture of [...OWNED_FIXTURES]) {
    try {
      await releaseFixture(fixture)
    } catch (error) {
      errors.push('release remaining owned fixture: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  attemptCleanup('reset workspace panel session', () => resetWorkspacePanelSession?.(), errors)
  attemptCleanup('reset batch-import coordinator', () => resetBatchImportCoordinator?.(), errors)
  if (errors.length > 0) throw new Error(errors.join('\n'))
})

describe('resource batch record removal through the real games-page public flow', () => {
  it('D01 restores the selected record and keeps the confirmation retryable after a failed page save', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      queueSaveResult(fixture, { ok: false, message: 'synthetic page-save failure' })
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await openBatchDeleteDialog(workspace, 'Alpha')

      findDialogButton('confirm').click()
      await flushOwnedWork()

      expect({
        dialogStillOpen: findBatchDeleteDialog() !== null,
        resourceNames: visibleResourceNames(workspace.wrapper),
        alphaStillSelected: isResourceSelected(workspace.wrapper, 'Alpha'),
        errorFeedback: notificationMock.toast.mock.calls.some(([type, title]) => type === 'error' && title === String(i18n.global.t('common.resourceTrash.batchRemoveTitle'))),
        successFeedbacks: successToastCount(),
      }).toEqual({
        dialogStillOpen: true,
        resourceNames: ['Alpha', 'Beta', 'Gamma'],
        alphaStillSelected: true,
        errorFeedback: true,
        successFeedbacks: 0,
      })

      queueSaveResult(fixture, { ok: true })
      findDialogButton('confirm').click()
      await flushOwnedWork()

      expect(fixture.saveRequests).toHaveLength(2)
      expectSaveRequest(fixture, 0, ['beta', 'gamma'])
      expectSaveRequest(fixture, 1, ['beta', 'gamma'])
      expect(successToastCount()).toBe(1)
      expect(findBatchDeleteDialog()).toBeNull()
      expect(visibleResourceNames(workspace.wrapper)).toEqual(['Beta', 'Gamma'])
      expectNoPhysicalDeletion(fixture)
    })
  })

  it('D02 permits only one save while the first public confirmation is pending and preserves its full-page snapshot', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      const heldSave = createDeferredSave(fixture)
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await selectResource(workspace, 'Beta')
      await openBatchDeleteDialog(workspace, 'Alpha')

      findDialogButton('confirm').click()
      await flushOwnedWork()
      expect(fixture.saveRequests).toHaveLength(1)
      expectSaveRequest(fixture, 0, ['gamma'])
      const firstRequest = fixture.saveRequests[0]
      if (!firstRequest) throw new Error('Expected the first held page-save request')

      const pendingConfirm = findBatchDeleteDialog()?.querySelector<HTMLButtonElement>('.batch-delete-confirm-dialog__confirm')
      if (pendingConfirm && !pendingConfirm.disabled) {
        pendingConfirm.click()
        await flushOwnedWork()
      }

      expect(fixture.saveRequests, 'only one full-page save may be in flight for this confirmation').toHaveLength(1)
      expectSaveRequest(fixture, 0, ['gamma'])
      settleDeferredSave(fixture, heldSave, { ok: true })
      await flushOwnedWork()

      expect(fixture.saveRequests).toHaveLength(1)
      expectSaveRequest(fixture, 0, ['gamma'])
      expect(successToastCount()).toBe(1)
      expect(findBatchDeleteDialog()).toBeNull()
      expect(visibleResourceNames(workspace.wrapper)).toEqual(['Gamma'])
      expect(isMultiSelectActive(workspace.wrapper)).toBe(false)
      expectNoPhysicalDeletion(fixture)
      expect(firstRequest.resources).toEqual(expectedRows(['gamma']))
    })
  })

  it('D03 does not let canceled A completion close B confirmation or clear B selection and mode', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      const saveA = createDeferredSave(fixture)
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await openBatchDeleteDialog(workspace, 'Alpha')
      findDialogButton('confirm').click()
      await flushOwnedWork()
      expect(fixture.saveRequests).toHaveLength(1)
      expectSaveRequest(fixture, 0, ['beta', 'gamma'])

      findDialogButton('cancel').click()
      await flushOwnedWork()
      expect(findBatchDeleteDialog()).toBeNull()
      expect(fixture.deferredSaves.has(saveA)).toBe(true)

      await exitMultiSelect(workspace)
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Beta')
      await openBatchDeleteDialog(workspace, 'Beta')
      expect(findBatchDeleteDialog()).not.toBeNull()
      const betaCheckboxBeforeACompletes = findResourceCard(workspace.wrapper, 'Beta').find<HTMLInputElement>(
        '.multi-select-checkbox input',
      )
      expect(betaCheckboxBeforeACompletes.element.checked).toBe(true)

      settleDeferredSave(fixture, saveA, { ok: true })
      await flushOwnedWork()

      expect({
        dialogStillOpen: findBatchDeleteDialog() !== null,
        resourceNames: visibleResourceNames(workspace.wrapper),
        betaStillSelected: isResourceSelected(workspace.wrapper, 'Beta'),
        multiSelectStillActive: isMultiSelectActive(workspace.wrapper),
        writes: fixture.saveRequests.length,
        successFeedbacks: successToastCount(),
      }).toEqual({
        dialogStillOpen: true,
        resourceNames: ['Beta', 'Gamma'],
        betaStillSelected: true,
        multiSelectStillActive: true,
        writes: 1,
        successFeedbacks: 1,
      })

      findDialogButton('confirm').click()
      await flushOwnedWork()
      expect(fixture.saveRequests).toHaveLength(2)
      expectSaveRequest(fixture, 1, ['gamma'])
      expectSaveRequest(fixture, 0, ['beta', 'gamma'])
      expect(successToastCount()).toBe(2)
      expect(findBatchDeleteDialog()).toBeNull()
      expect(visibleResourceNames(workspace.wrapper)).toEqual(['Gamma'])
      expect(isMultiSelectActive(workspace.wrapper)).toBe(false)
      expectNoPhysicalDeletion(fixture)
    })
  })

  it('D04 cancels without a write, then removes only selected records with one full-page save and no file deletion', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await selectResource(workspace, 'Beta')
      await openBatchDeleteDialog(workspace, 'Alpha')

      const cancel = findDialogButton('cancel')
      expect(document.activeElement).toBe(cancel)
      expect(findBatchDeleteDialog()?.getAttribute('aria-modal')).toBe('true')
      cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushOwnedWork()
      expect(findBatchDeleteDialog()).toBeNull()
      expect(fixture.saveRequests).toHaveLength(0)
      expect(visibleResourceNames(workspace.wrapper)).toEqual(['Alpha', 'Beta', 'Gamma'])
      expectNoPhysicalDeletion(fixture)

      await exitMultiSelect(workspace)
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await selectResource(workspace, 'Beta')
      await openBatchDeleteDialog(workspace, 'Alpha')
      findDialogButton('confirm').click()
      await flushOwnedWork()

      expect(fixture.readPageIds).toEqual(['games'])
      expect(fixture.unexpectedConfigPaths).toEqual([])
      expect(fixture.saveRequests).toHaveLength(1)
      expectSaveRequest(fixture, 0, ['gamma'])
      expect(visibleResourceNames(workspace.wrapper)).toEqual(['Gamma'])
      expect(successToastCount()).toBe(1)
      expect(findBatchDeleteDialog()).toBeNull()
      expect(isMultiSelectActive(workspace.wrapper)).toBe(false)
      expectNoPhysicalDeletion(fixture)
    })
  })

  it('D05 does not let a successful held record removal revive the real games page after unmount', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await selectResource(workspace, 'Beta')
      await openBatchDeleteDialog(workspace, 'Alpha')
      expect(fixture.saveRequests).toHaveLength(0)

      const heldSave = createDeferredSave(fixture)
      const feedbackCallsBeforeConfirm = notificationMock.toast.mock.calls.length
      let settlementDeadline: ReturnType<typeof setTimeout> | undefined
      try {
        findDialogButton('confirm').click()
        await vi.waitFor(() => {
          expect(fixture.saveRequests, 'held full-page save request').toHaveLength(1)
        }, { timeout: 1000 })

        expect(heldSave.settled).toBe(false)
        expect(fixture.deferredSaves.has(heldSave)).toBe(true)
        expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCallsBeforeConfirm)
        expectSaveRequest(fixture, 0, ['gamma'])
        const committedRequest = fixture.saveRequests[0]
        if (!committedRequest) throw new Error('Expected the held full-page record-removal request')
        const committedPayload = JSON.stringify(committedRequest.resources)
        if (committedPayload === undefined) throw new Error('Could not snapshot the held record-removal payload')

        workspace.wrapper.unmount()
        fixture.wrapper = undefined
        fixture.app = undefined
        const unmountedMarkup = fixture.root.innerHTML
        settleDeferredSave(fixture, heldSave, { ok: true })
        await Promise.race([
          Promise.allSettled([heldSave.promise]),
          new Promise<never>((_, reject) => {
            settlementDeadline = setTimeout(
              () => reject(new Error('Successful held record-removal settlement exceeded 1000 ms')),
              1000,
            )
          }),
        ])
        if (settlementDeadline !== undefined) {
          clearTimeout(settlementDeadline)
          settlementDeadline = undefined
        }
        await flushOwnedWork()

        expect(fixture.saveRequests).toHaveLength(1)
        expectSaveRequest(fixture, 0, ['gamma'])
        expect(JSON.stringify(committedRequest.resources)).toBe(committedPayload)
        expectNoPhysicalDeletion(fixture)
        expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCallsBeforeConfirm)
        expect(successToastCount()).toBe(0)
        expect(notificationMock.toast.mock.calls.some(([type]) => type === 'error')).toBe(false)
        expect(fixture.root.innerHTML).toBe(unmountedMarkup)
        expect(findBatchDeleteDialog()).toBeNull()
      } finally {
        if (settlementDeadline !== undefined) clearTimeout(settlementDeadline)
      }
    })
  })

  it('D06 does not emit a late failure or change the submitted records after a failed save settles post-unmount', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await expectResourceNames(workspace, ['Alpha', 'Beta', 'Gamma'])
      await enterMultiSelect(workspace)
      await selectResource(workspace, 'Alpha')
      await openBatchDeleteDialog(workspace, 'Alpha')
      expect(fixture.saveRequests).toHaveLength(0)

      const heldSave = createDeferredSave(fixture)
      const feedbackCallsBeforeConfirm = notificationMock.toast.mock.calls.length
      let settlementDeadline: ReturnType<typeof setTimeout> | undefined
      try {
        findDialogButton('confirm').click()
        await vi.waitFor(() => {
          expect(fixture.saveRequests, 'held full-page save request').toHaveLength(1)
        }, { timeout: 1000 })

        expect(heldSave.settled).toBe(false)
        expect(fixture.deferredSaves.has(heldSave)).toBe(true)
        expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCallsBeforeConfirm)
        expectSaveRequest(fixture, 0, ['beta', 'gamma'])
        const committedRequest = fixture.saveRequests[0]
        if (!committedRequest) throw new Error('Expected the held full-page record-removal request')
        const committedPayload = JSON.stringify(committedRequest.resources)
        if (committedPayload === undefined) throw new Error('Could not snapshot the held record-removal payload')

        workspace.wrapper.unmount()
        fixture.wrapper = undefined
        fixture.app = undefined
        const unmountedMarkup = fixture.root.innerHTML
        settleDeferredSave(fixture, heldSave, { ok: false, message: 'synthetic page-save failure' })
        await Promise.race([
          Promise.allSettled([heldSave.promise]),
          new Promise<never>((_, reject) => {
            settlementDeadline = setTimeout(
              () => reject(new Error('Failed held record-removal settlement exceeded 1000 ms')),
              1000,
            )
          }),
        ])
        if (settlementDeadline !== undefined) {
          clearTimeout(settlementDeadline)
          settlementDeadline = undefined
        }
        await flushOwnedWork()

        expect(fixture.saveRequests).toHaveLength(1)
        expectSaveRequest(fixture, 0, ['beta', 'gamma'])
        expect(JSON.stringify(committedRequest.resources)).toBe(committedPayload)
        expectNoPhysicalDeletion(fixture)
        expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCallsBeforeConfirm)
        expect(successToastCount()).toBe(0)
        expect(notificationMock.toast.mock.calls.some(([type]) => type === 'error')).toBe(false)
        expect(fixture.root.innerHTML).toBe(unmountedMarkup)
        expect(findBatchDeleteDialog()).toBeNull()
      } finally {
        if (settlementDeadline !== undefined) clearTimeout(settlementDeadline)
      }
    })
  })
})
