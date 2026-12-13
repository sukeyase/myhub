import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import {
  createMemoryHistory,
  createRouter,
  RouterView,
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
import type { PageConfig } from '../configs/pages/PageConfigLoader'
import type { ResourceSortSaveExitOwner } from '../composables/useResourcePage'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunInput from '../fun-ui/basic/Input/FunInput.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import FunTagInput from '../fun-ui/data-input/TagInput/FunTagInput.vue'
import FunEmptyState from '../fun-ui/data-display/EmptyState/FunEmptyState.vue'
import FunPagination from '../fun-ui/navigation/Pagination/FunPagination.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'

type ElectronAPI = NonNullable<Window['electronAPI']>
type ReadJsonResponse = { success: boolean; data?: unknown; error?: string }
type SavePageResponse = { ok: boolean; message?: string }

interface SyntheticGameRow {
  id: string
  pageId: string
  resourceType: string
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
  storageBinding: null
  parentFolderId: null
}

interface StorageSnapshot {
  existed: boolean
  value: string | null
}

interface AttributeSnapshot {
  existed: boolean
  value: string | null
}

interface VueErrorDiagnostic {
  message: string
  info: string
}

interface OwnedFixture {
  root: HTMLDivElement
  previousElectronApi: PropertyDescriptor | undefined
  installedElectronApi: PropertyDescriptor | undefined
  previousPinia: Pinia | undefined
  previousLanguage: string
  previousAppLanguage: StorageSnapshot
  previousHtmlLang: AttributeSnapshot
  previousGameView: StorageSnapshot
  previousFeedback: StorageSnapshot
  wrapper?: VueWrapper
  app?: App
  router?: Router
  history?: RouterHistory
  settleHeldPromises: Array<() => void>
  pendingPromises: Promise<unknown>[]
  vueDiagnostics: VueErrorDiagnostic[]
  released: boolean
}

type ApiSeed = ReturnType<typeof makeApi>

interface Workspace extends ApiSeed {
  fixture: OwnedFixture
  wrapper: VueWrapper
}

const saveManagerMock = vi.hoisted(() => {
  const workspaceLayouts = new Map<string, Record<string, unknown>>()
  const getWorkspaceLayout = vi.fn(async (key: string): Promise<Record<string, unknown> | null> => (
    workspaceLayouts.get(key) ?? null
  ))
  const saveWorkspaceLayout = vi.fn(async (
    key: string,
    patch: Record<string, unknown>,
  ): Promise<boolean> => {
    workspaceLayouts.set(key, { ...(workspaceLayouts.get(key) ?? {}), ...patch })
    return true
  })
  const getSortSetting = vi.fn(async (_key: string): Promise<string | null> => null)
  const saveSortSetting = vi.fn(async (_key: string, _sort: string): Promise<boolean> => true)
  const getLayoutSetting = vi.fn(async (_key: string): Promise<number> => 100)
  const saveLayoutSetting = vi.fn(async (_key: string, _scale: number): Promise<void> => undefined)
  const loadSettings = vi.fn(async (): Promise<Record<string, unknown>> => ({
    recommendations: { enabled: true },
  }))
  return {
    getWorkspaceLayout,
    saveWorkspaceLayout,
    getSortSetting,
    saveSortSetting,
    getLayoutSetting,
    saveLayoutSetting,
    loadSettings,
    reset(): void {
      workspaceLayouts.clear()
      getWorkspaceLayout.mockClear()
      saveWorkspaceLayout.mockClear()
      getSortSetting.mockClear()
      saveSortSetting.mockClear()
      getLayoutSetting.mockClear()
      saveLayoutSetting.mockClear()
      loadSettings.mockClear()
    },
  }
})

const notificationMock = vi.hoisted(() => ({
  toast: vi.fn((
    _type: string,
    _title: string,
    _message: string,
    _results?: unknown,
    _options?: unknown,
  ): null => null),
}))

vi.mock('../utils/SaveManager.ts', () => ({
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

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: notificationMock.toast },
}))

const SORT_OPTIONS: PageConfig['sortOptions'] = [
  { id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' },
  { id: 'name-desc', label: '名称降序', field: 'name', order: 'desc' },
]

const PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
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
    items: [
      { type: 'multi-select' },
      { type: 'sort' },
    ],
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

function gameRow(
  id: string,
  name: string,
  tags: string[],
  description: string,
  developer: string,
  publisher: string,
  resourcePath: string,
): SyntheticGameRow {
  return {
    id,
    pageId: 'games',
    resourceType: 'game',
    name,
    nickname: 'nickname-' + id,
    nameZh: '中文名-' + id,
    nameEn: 'English-' + id,
    nameJa: '日本語-' + id,
    description,
    developers: [developer],
    publisher,
    tags: [...tags],
    engine: 'engine-' + id,
    coverPath: 'synthetic-covers/' + id + '.png',
    resourcePath,
    folderSize: 41,
    playTime: 23,
    playCount: 3,
    visitedSessions: ['2026-01-02T03:04:05.000Z'],
    addedDate: '2025-12-31',
    rating: 4,
    comment: 'preserve-' + id,
    isFavorite: true,
    storageBinding: null,
    parentFolderId: null,
  }
}

const DEFAULT_ROWS: SyntheticGameRow[] = [
  gameRow('alpha', 'Asset Alpha', ['Keep', 'Shared'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
  gameRow('beta', 'Asset Beta', ['BetaOnly'], 'Beta description', 'Studio Beta', 'Publisher Beta', 'synthetic/beta.exe'),
  gameRow('gamma', 'Asset Gamma', ['Unselected'], 'Gamma description', 'Studio Gamma', 'Publisher Gamma', 'synthetic/gamma.exe'),
]

const GAME_SAVE_DATA_KEYS = [
  'id',
  'resourceType',
  'name',
  'nickname',
  'nameZh',
  'nameEn',
  'nameJa',
  'description',
  'developers',
  'publisher',
  'tags',
  'engine',
  'coverPath',
  'resourcePath',
  'folderSize',
  'playTime',
  'playCount',
  'visitedSessions',
  'addedDate',
  'rating',
  'comment',
  'isFavorite',
  'storageBinding',
  'parentFolderId',
].sort()

const EXPECTED_GAME_METADATA: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  alpha: {
    id: 'alpha',
    resourceType: 'game',
    name: 'Asset Alpha',
    nickname: 'nickname-alpha',
    nameZh: '中文名-alpha',
    nameEn: 'English-alpha',
    nameJa: '日本語-alpha',
    description: 'Alpha description',
    developers: ['Studio Alpha'],
    publisher: 'Publisher Alpha',
    engine: 'engine-alpha',
    coverPath: 'synthetic-covers/alpha.png',
    resourcePath: 'synthetic/alpha.exe',
    folderSize: 41,
    playTime: 23,
    playCount: 3,
    visitedSessions: ['2026-01-02T03:04:05.000Z'],
    addedDate: '2025-12-31',
    rating: 4,
    comment: 'preserve-alpha',
    isFavorite: true,
    storageBinding: null,
    parentFolderId: null,
  },
  beta: {
    id: 'beta',
    resourceType: 'game',
    name: 'Asset Beta',
    nickname: 'nickname-beta',
    nameZh: '中文名-beta',
    nameEn: 'English-beta',
    nameJa: '日本語-beta',
    description: 'Beta description',
    developers: ['Studio Beta'],
    publisher: 'Publisher Beta',
    engine: 'engine-beta',
    coverPath: 'synthetic-covers/beta.png',
    resourcePath: 'synthetic/beta.exe',
    folderSize: 41,
    playTime: 23,
    playCount: 3,
    visitedSessions: ['2026-01-02T03:04:05.000Z'],
    addedDate: '2025-12-31',
    rating: 4,
    comment: 'preserve-beta',
    isFavorite: true,
    storageBinding: null,
    parentFolderId: null,
  },
  gamma: {
    id: 'gamma',
    resourceType: 'game',
    name: 'Asset Gamma',
    nickname: 'nickname-gamma',
    nameZh: '中文名-gamma',
    nameEn: 'English-gamma',
    nameJa: '日本語-gamma',
    description: 'Gamma description',
    developers: ['Studio Gamma'],
    publisher: 'Publisher Gamma',
    engine: 'engine-gamma',
    coverPath: 'synthetic-covers/gamma.png',
    resourcePath: 'synthetic/gamma.exe',
    folderSize: 41,
    playTime: 23,
    playCount: 3,
    visitedSessions: ['2026-01-02T03:04:05.000Z'],
    addedDate: '2025-12-31',
    rating: 4,
    comment: 'preserve-gamma',
    isFavorite: true,
    storageBinding: null,
    parentFolderId: null,
  },
}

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
  GenericResourceView: false,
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
  FunEmptyState: false,
  FunPagination: false,
  AppIcon: AppIconStub,
}

const REAL_FUN_COMPONENTS_PLUGIN: Plugin = {
  install(app: App) {
    app.component('FunButton', FunButton)
    app.component('FunCard', FunCard)
    app.component('FunTag', FunTag)
    app.component('FunInput', FunInput)
    app.component('FunTagInput', FunTagInput)
    app.component('FunContextMenu', FunContextMenu)
    app.component('FunEmptyState', FunEmptyState)
    app.component('FunPagination', FunPagination)
  },
}

const OWNED_FIXTURES = new Set<OwnedFixture>()
let beforeEachLanguage: {
  locale: string
  appLanguage: StorageSnapshot
  htmlLang: AttributeSnapshot
} | undefined
let GenericResourceViewComponent: Component | undefined
let resetWorkspacePanelSession: (() => void) | undefined
let resetBatchImportCoordinator: (() => void) | undefined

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
    return { success: false, error: 'controlled batch-tag fixture rejects this config path' }
  })
}

function makeApi(fixture: OwnedFixture, pageData: SyntheticGameRow[] = DEFAULT_ROWS) {
  const saveResponses: Array<Promise<SavePageResponse>> = []
  const addResourceResponses: Array<Promise<SavePageResponse>> = []
  const saveResourceResponses: Array<Promise<SavePageResponse>> = []
  let committedPageData: Array<Record<string, unknown>> = pageData.map((row) => ({
    ...row,
    developers: [...row.developers],
    tags: [...row.tags],
    visitedSessions: [...row.visitedSessions],
  }))
  const copyRecord = (record: Record<string, unknown>) => JSON.parse(JSON.stringify(record)) as Record<string, unknown>
  const readJsonFile = makeReadJsonFile()
  const sqliteGetPageData = vi.fn(async (_pageId: string) => ({
    ok: true,
    data: committedPageData.map(copyRecord),
  }))
  const sqliteSavePageResources = vi.fn((
    _pageId: string,
    _resources: unknown[],
  ): Promise<SavePageResponse> => {
    const response = saveResponses.shift() ?? Promise.resolve({ ok: true })
    fixture.pendingPromises.push(response)
    return response
  })
  const sqliteAddResourceToPage = vi.fn((
    _pageId: string,
    resourceType: string,
    resourceIdOrCandidate: string | Record<string, unknown>,
  ): Promise<SavePageResponse> => {
    const response = addResourceResponses.shift() ?? Promise.resolve({ ok: true })
    const committed = response.then(result => {
      if (result.ok && typeof resourceIdOrCandidate !== 'string') {
        const candidate = copyRecord(resourceIdOrCandidate)
        const index = committedPageData.findIndex(row =>
          String(row.id ?? '') === String(candidate.id ?? '') && String(row.resourceType ?? '') === resourceType)
        if (index >= 0) committedPageData[index] = candidate
        else committedPageData.push(candidate)
      }
      return result
    })
    fixture.pendingPromises.push(committed)
    return committed
  })
  const sqliteSaveResource = vi.fn((
    resourceType: string,
    resource: Record<string, unknown>,
  ): Promise<SavePageResponse> => {
    const response = saveResourceResponses.shift() ?? Promise.resolve({ ok: true })
    const committed = response.then(result => {
      if (result.ok) {
        const candidate = copyRecord(resource)
        const index = committedPageData.findIndex(row =>
          String(row.id ?? '') === String(candidate.id ?? '') && String(row.resourceType ?? '') === resourceType)
        if (index >= 0) committedPageData[index] = candidate
      }
      return result
    })
    fixture.pendingPromises.push(committed)
    return committed
  })
  const api = {
    readJsonFile,
    writeJsonFile: vi.fn(async (_filePath: string, _data: unknown) => ({ success: true })),
    folderList: vi.fn(async (_input: { pageId: string; resourceType: string | string[] }) => ({
      ok: true,
      data: [],
    })),
    folderChildren: vi.fn(async (_input: { folderId: string }) => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async (_input: { pageId: string; parentFolderId: string | null }) => ({
      ok: true,
      data: [],
    })),
    folderAncestors: vi.fn(async (_input: { folderId: string }) => ({ ok: true, data: [] })),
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
    sqliteSaveResource,
    sqliteDeleteResource: vi.fn(async (_resourceType: string, _resourceId: string) => ({ ok: true })),
    sqliteAddResourceToPage,
    checkFileExists: vi.fn(async (_filePath: string) => ({ success: true, exists: false })),
    getFileStats: vi.fn(async (_filePath: string) => ({ success: true, isFile: false, size: 0 })),
    openFolderWindow: vi.fn(async (_input: { folderId: string }) => ({ ok: true })),
    onFoldersChanged: vi.fn((
      _callback: Parameters<ElectronAPI['onFoldersChanged']>[0],
    ) => () => undefined),
    mediaGroupList: vi.fn(async (_input: { pageId: string }) => ({ ok: true as const, data: [] })),
    mediaGroupListUngrouped: vi.fn(async (_input: { pageId: string }) => ({ ok: true as const, data: [] })),
    mediaGroupGetByResource: vi.fn(async (_input: { resourceType: string; resourceId: string }) => ({
      ok: true as const,
      data: null,
    })),
    onMediaGroupsChanged: vi.fn((
      _callback: Parameters<ElectronAPI['onMediaGroupsChanged']>[0],
    ) => () => undefined),
    recommendQuery: vi.fn(async () => ({
      ok: true as const,
      data: { hits: [], total: 0, disabled: false, warnings: [] },
    })),
    activityAdd: vi.fn(async (_input: Parameters<ElectronAPI['activityAdd']>[0]) => ({
      ok: true as const,
      data: { id: 'synthetic-activity' },
    })),
    launchGame: vi.fn(async (_path: string, _name?: string) => ({
      success: true,
      pid: 0,
      windowTitles: [],
    })),
    launchGameWithLocale: vi.fn(async (
      _localeEmulatorPath: string,
      _path: string,
      _name?: string,
    ) => ({
      success: true,
      pid: 0,
      windowTitles: [],
    })),
    openExternal: vi.fn(async (_urlOrPath: string) => ({ success: true })),
  } satisfies Partial<ElectronAPI> & Record<string, unknown>

  return {
    api,
    sqliteGetPageData,
    sqliteSavePageResources,
    sqliteSaveResource,
    sqliteAddResourceToPage,
    queueSaveResponse(response) {
      saveResponses.push(response)
    },
    queueSaveResourceResponse(response) {
      saveResourceResponses.push(response)
    },
    queueAddResourceResponse(response) {
      addResourceResponses.push(response)
    },
  }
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

function ownFixture(): OwnedFixture {
  const fixture: OwnedFixture = {
    root: document.createElement('div'),
    previousElectronApi: Object.getOwnPropertyDescriptor(window, 'electronAPI'),
    installedElectronApi: undefined,
    previousPinia: getActivePinia(),
    previousLanguage: getCurrentLanguage(),
    previousAppLanguage: captureStorageSnapshot('app-language'),
    previousHtmlLang: captureHtmlLang(),
    previousGameView: captureStorageSnapshot('myhub.resource-view-mode.games'),
    previousFeedback: captureStorageSnapshot('grm-recommendation-feedback'),
    settleHeldPromises: [],
    pendingPromises: [],
    vueDiagnostics: [],
    released: false,
  }
  fixture.root.dataset.testid = 'resource-batch-tag-owned-root'
  OWNED_FIXTURES.add(fixture)
  document.body.appendChild(fixture.root)
  window.localStorage.setItem('myhub.resource-view-mode.games', 'grid')
  window.localStorage.setItem('grm-recommendation-feedback', JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-resource-batch-tag-fixture',
  }))
  return fixture
}

function installElectronApi(
  fixture: OwnedFixture,
  api: Partial<ElectronAPI> & Record<string, unknown>,
): void {
  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (current && current.configurable === false) {
    throw new Error('Cannot install the synthetic batch-tag electronAPI descriptor')
  }
  if (!sameDescriptor(current, fixture.previousElectronApi)) {
    throw new Error('electronAPI changed after the batch-tag fixture captured its descriptor')
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
  fixture.installedElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
}

function restoreElectronApi(fixture: OwnedFixture): void {
  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const installed = fixture.installedElectronApi
  if (!installed) {
    if (!sameDescriptor(current, fixture.previousElectronApi)) {
      throw new Error('electronAPI changed while the batch-tag fixture left it uninstalled')
    }
    return
  }
  if (!sameDescriptor(current, installed)) {
    throw new Error('electronAPI no longer matches its batch-tag fixture owner during cleanup')
  }
  if (fixture.previousElectronApi) {
    Object.defineProperty(window, 'electronAPI', fixture.previousElectronApi)
  } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
    throw new Error('Could not remove the fixture-owned electronAPI property')
  }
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
      app.config.errorHandler = (error, _instance, info) => {
        fixture.vueDiagnostics.push({
          message: error instanceof Error ? error.message : String(error),
          info,
        })
      }
    },
  }
}

function attemptCleanup(label: string, action: () => void, errors: string[]): void {
  try {
    action()
  } catch (error) {
    errors.push(label + ': ' + (error instanceof Error ? error.message : String(error)))
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
      errors.push('unmount owned Vue Test Utils wrapper: ' + formatError(error))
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
  for (const settle of fixture.settleHeldPromises.splice(0)) {
    attemptCleanup('release owned deferred save response', settle, errors)
  }
  const settled = await Promise.allSettled(fixture.pendingPromises)
  for (const result of settled) {
    if (result.status === 'rejected') errors.push('drain owned API promise: ' + formatError(result.reason))
  }
  for (let flush = 0; flush < 2; flush += 1) {
    try {
      await flushPromises()
      await nextTick()
    } catch (error) {
      errors.push('flush owned Vue work: ' + formatError(error))
    }
  }
  if (fixture.vueDiagnostics.length > 0) {
    errors.push(
      'captured Vue async event diagnostics: '
      + fixture.vueDiagnostics.map((diagnostic) => diagnostic.info + ': ' + diagnostic.message).join(' | '),
    )
  }
  attemptCleanup('restore fixture-owned electronAPI descriptor', () => restoreElectronApi(fixture), errors)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), errors)
  attemptCleanup('restore recommendation-feedback storage', () => {
    restoreStorageSnapshot('myhub.resource-view-mode.games', fixture.previousGameView)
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
  if (errors.length > 0) throw new Error('Owned batch-tag fixture cleanup failed:\n' + errors.join('\n'))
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
    const combined = new Error(
      'Primary batch-tag assertion failed: ' + formatError(primaryError)
      + '\nFixture cleanup also failed: ' + formatError(cleanupError),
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

function makeResourceRoute(): Component {
  const view = GenericResourceViewComponent
  if (!view) throw new Error('GenericResourceView has not been initialized')
  return defineComponent({
    name: 'ResourceBatchTagGamesRoute',
    setup() {
      return () => h(view, {
        pageConfig: PAGE_CONFIG,
        resourceType: 'Game',
        folderWindowScope: null,
      })
    },
  })
}

async function flushOwnedWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

async function mountOwned(
  fixture: OwnedFixture,
  component: Component,
  plugins: Plugin[],
): Promise<VueWrapper> {
  const wrapper = mount(component, {
    attachTo: fixture.root,
    global: {
      plugins: [captureAppPlugin(fixture), REAL_FUN_COMPONENTS_PLUGIN, ...plugins],
      stubs: COMPONENT_STUBS,
    },
  })
  fixture.wrapper = wrapper
  return wrapper
}

async function mountWorkspace(
  fixture: OwnedFixture,
  pageData: SyntheticGameRow[] = DEFAULT_ROWS,
): Promise<Workspace> {
  const seed = makeApi(fixture, pageData)
  installElectronApi(fixture, seed.api)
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
  const wrapper = await mountOwned(fixture, RouterView, [router, pinia, testI18n()])
  await flushOwnedWork()
  return { ...seed, fixture, wrapper }
}

function findResourceCard(wrapper: VueWrapper, id: string): VueWrapper {
  const card = wrapper.findAllComponents({ name: 'MediaCard' }).find((candidate) => {
    const item = publicProp(candidate, 'item')
    return item instanceof BaseResources && item.id.value === id
  })
  if (!card) throw new Error('Real MediaCard was not rendered for synthetic resource ' + id)
  const item = publicProp(card, 'item')
  if (!(item instanceof BaseResources)) {
    throw new Error('MediaCard item was not hydrated as a BaseResources instance for ' + id)
  }
  return card
}

function resourceFromCard(card: VueWrapper): BaseResources {
  const item = publicProp(card, 'item')
  if (!(item instanceof BaseResources)) {
    throw new Error('Expected the real MediaCard public item prop to be a BaseResources instance')
  }
  return item
}

function tagsFromCard(card: VueWrapper): string[] {
  return [...resourceFromCard(card).tags.value]
}

function dialogFor(wrapper: VueWrapper, name: 'BatchAddTagDialog' | 'BatchDeleteTagDialog'): VueWrapper {
  const dialog = wrapper.findComponent({ name })
  if (!dialog.exists()) throw new Error('Expected the real ' + name + ' component')
  return dialog
}

function dialogIsVisible(dialog: VueWrapper): boolean {
  return publicProp(dialog, 'visible') === true
}

function dialogDom(dialog: VueWrapper): DOMWrapper<HTMLElement> {
  const title = dialog.vm.$options.name === 'BatchAddTagDialog' ? '批量增加标签' : '批量删除标签'
  const container = document.querySelector<HTMLElement>('[role="dialog"][aria-label="' + title + '"]')
  if (!container) throw new Error('Expected the mounted batch-tag modal for ' + title)
  return new DOMWrapper(container)
}

function dialogDraft(dialog: VueWrapper): string[] {
  const input = dialog.findComponent({ name: 'FunTagInput' })
  if (!input.exists()) throw new Error('Expected the real FunTagInput in the batch-tag dialog')
  const tags = publicProp(input, 'modelValue')
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === 'string')) {
    throw new Error('FunTagInput did not expose its public string-array modelValue')
  }
  return [...tags]
}

async function enterTags(dialog: VueWrapper, tags: string[]): Promise<void> {
  for (const tag of tags) {
    const input = dialogDom(dialog).find<HTMLInputElement>('input.fun-input')
    if (!input.exists()) throw new Error('Expected the real FunInput inside FunTagInput')
    await input.setValue(tag)
    await input.trigger('keydown', { key: 'Enter', code: 'Enter' })
    await flushOwnedWork()
  }
}

function findMultiSelectButton(wrapper: VueWrapper, label: string) {
  const matches = wrapper.findAll('button').filter(
    (button) => button.attributes('aria-label') === label,
  )
  if (matches.length !== 1) {
    throw new Error('Expected one real button labeled ' + label + ', found ' + matches.length)
  }
  return matches[0]
}

async function enableMultiSelect(workspace: Workspace): Promise<void> {
  const toggle = findMultiSelectButton(workspace.wrapper, '多选模式')
  await toggle.trigger('click')
  await flushOwnedWork()
  if (toggle.attributes('aria-pressed') !== 'true') {
    throw new Error('The public multi-select toolbar button did not enter selected mode')
  }
}

async function toggleResourceSelection(workspace: Workspace, id: string, selected: boolean): Promise<void> {
  const card = findResourceCard(workspace.wrapper, id)
  if (publicProp(card, 'isSelected') !== selected) {
    await card.trigger('click')
    await flushOwnedWork()
  }
  expect(publicProp(findResourceCard(workspace.wrapper, id), 'isSelected')).toBe(selected)
}

async function selectResources(workspace: Workspace, ids: string[]): Promise<void> {
  await enableMultiSelect(workspace)
  for (const id of ids) await toggleResourceSelection(workspace, id, true)
}

async function activateResourceMenu(
  workspace: Workspace,
  id: string,
  menuLabel: '批量增加tag' | '批量删除tag',
): Promise<void> {
  const card = findResourceCard(workspace.wrapper, id)
  const item = resourceFromCard(card)
  if (!publicProp(card, 'isMultiSelectMode')) {
    throw new Error('Real MediaCard did not receive multi-select mode before its context-menu action')
  }
  card.element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 24,
    clientY: 32,
  }))
  await flushOwnedWork()

  const menu = document.body.querySelector<HTMLElement>('.fun-context-menu')
  if (!menu) throw new Error('Real BaseView context menu did not open from the MediaCard event')
  const entry = Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item')).find(
    (candidate) => candidate.querySelector('.fun-context-label')?.textContent?.trim() === menuLabel,
  )
  if (!entry) throw new Error('Real context menu did not render the requested batch action ' + menuLabel)
  entry.click()
  await flushOwnedWork()

  expect(item).toBeInstanceOf(BaseResources)
}

async function openBatchDialog(
  workspace: Workspace,
  id: string,
  action: 'add' | 'delete',
): Promise<VueWrapper> {
  const dialogName = action === 'add' ? 'BatchAddTagDialog' : 'BatchDeleteTagDialog'
  const menuLabel = action === 'add' ? '批量增加tag' : '批量删除tag'
  await activateResourceMenu(workspace, id, menuLabel)
  const dialog = dialogFor(workspace.wrapper, dialogName)
  expect(dialogIsVisible(dialog)).toBe(true)
  expect(dialogDom(dialog).find('.fun-button--primary').exists()).toBe(true)
  return dialog
}

async function saveDialog(dialog: VueWrapper): Promise<void> {
  const save = dialogDom(dialog).find<HTMLButtonElement>('.fun-button--primary')
  if (!save.exists()) throw new Error('The real batch-tag dialog has no visible save button')
  await save.trigger('click')
  await flushOwnedWork()
}

function saveCall(
  workspace: Workspace,
  index: number,
): { pageId: string; resources: unknown[] } {
  const call = workspace.sqliteSavePageResources.mock.calls[index]
  if (!call) throw new Error('Expected savePageResources call ' + (index + 1))
  return { pageId: call[0], resources: call[1] }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function publicProp(wrapper: VueWrapper, name: string): unknown {
  const props: unknown = wrapper.props()
  return isRecord(props) ? props[name] : undefined
}

function savedResource(resources: unknown[], id: string): Record<string, unknown> {
  const record = resources.find((candidate) => isRecord(candidate) && candidate.id === id)
  if (!isRecord(record)) throw new Error('Save payload omitted synthetic resource ' + id)
  return record
}

function expectedGameSaveData(id: string, tags: string[]): Record<string, unknown> {
  const metadata = EXPECTED_GAME_METADATA[id]
  if (!metadata) throw new Error('No independent expected payload was declared for ' + id)
  return { ...metadata, tags: [...tags] }
}

function successToasts() {
  return notificationMock.toast.mock.calls.filter(([type]) => type === 'success')
}

function errorToasts() {
  return notificationMock.toast.mock.calls.filter(([type]) => type === 'error')
}

function createDeferred<T>(fixture: OwnedFixture, cleanupValue: T) {
  let resolvePromise: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const settle = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  fixture.settleHeldPromises.push(() => settle(cleanupValue))
  return { promise, resolve: settle }
}

beforeAll(async () => {
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previousElectronApi && previousElectronApi.configurable === false) {
    throw new Error('Cannot install the in-memory page-config bootstrap electronAPI descriptor')
  }
  const bootstrapReadJsonFile = makeReadJsonFile()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: { readJsonFile: bootstrapReadJsonFile },
  })
  try {
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    expect(bootstrapReadJsonFile.mock.calls.map(([path]) => path).sort()).toEqual([
      'configs/pages/GamePage.json',
      'configs/pages/pageOrder.json',
    ])
    const batchImport = await import('../composables/useBatchImportCoordinator')
    resetBatchImportCoordinator = batchImport.__resetCoordinatorForTest
    resetBatchImportCoordinator()
    const { default: view } = await import('../components/MyhubResourceView.vue')
    GenericResourceViewComponent = view
    const workspacePanels = await import('../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
  } finally {
    if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
    else if (!Reflect.deleteProperty(window, 'electronAPI')) {
      throw new Error('Could not remove the in-memory page-config bootstrap electronAPI')
    }
  }
})

beforeEach(() => {
  beforeEachLanguage = {
    locale: getCurrentLanguage(),
    appLanguage: captureStorageSnapshot('app-language'),
    htmlLang: captureHtmlLang(),
  }
  saveManagerMock.reset()
  notificationMock.toast.mockClear()
  resetWorkspacePanelSession?.()
  resetBatchImportCoordinator?.()
  setLanguage('zh-CN')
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
  attemptCleanup('reset task-local SaveManager mocks', () => saveManagerMock.reset(), errors)
  attemptCleanup('clear task-local notification mock', () => notificationMock.toast.mockClear(), errors)
  const snapshot = beforeEachLanguage
  if (snapshot) {
    attemptCleanup('restore prior locale', () => setLanguage(snapshot.locale), errors)
    attemptCleanup('restore app-language storage', () => {
      restoreStorageSnapshot('app-language', snapshot.appLanguage)
    }, errors)
    attemptCleanup('restore html lang attribute', () => restoreHtmlLang(snapshot.htmlLang), errors)
  }
  beforeEachLanguage = undefined
  if (errors.length > 0) throw new Error(errors.join('\n'))
})

describe('resource batch Tag write session: public GenericResourceView flow', () => {
  it('T01 restores the original Tags and keeps the add draft retryable after a failed save', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, [
        gameRow('alpha', 'Asset Alpha', ['Keep'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
      ])
      await selectResources(workspace, ['alpha'])
      const dialog = await openBatchDialog(workspace, 'alpha', 'add')
      await enterTags(dialog, ['Retry Add'])
      workspace.queueSaveResponse(Promise.resolve({ ok: false, message: 'controlled add write failure' }))
      await saveDialog(dialog)

      const failedCall = saveCall(workspace, 0)
      const dialogStayedOpen = dialogIsVisible(dialog)
      const draftAfterFailure = dialogDraft(dialog)
      const tagsAfterFailure = tagsFromCard(findResourceCard(workspace.wrapper, 'alpha'))
      const errorsAfterFailure = errorToasts()
      const successCountAfterFailure = successToasts().length
      let retried = false

      if (dialogStayedOpen && draftAfterFailure.includes('Retry Add')) {
        retried = true
        workspace.queueSaveResponse(Promise.resolve({ ok: true }))
        await saveDialog(dialog)
      }

      expect(failedCall.pageId).toBe('games')
      expect(savedResource(failedCall.resources, 'alpha').tags).toEqual(['Keep', 'Retry Add'])
      expect(tagsAfterFailure).toEqual(['Keep'])
      expect(dialogStayedOpen).toBe(true)
      expect(draftAfterFailure).toEqual(['Retry Add'])
      expect(errorsAfterFailure).toHaveLength(1)
      expect(errorsAfterFailure[0]?.[2]).toContain('controlled add write failure')
      expect(successCountAfterFailure).toBe(0)
      expect(retried).toBe(true)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
      expect(dialogIsVisible(dialog)).toBe(false)
      expect(successToasts()).toHaveLength(1)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T02 preserves the original Tags and reports a failed delete without success feedback', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, [
        gameRow('alpha', 'Asset Alpha', ['Keep', 'Remove'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
      ])
      await selectResources(workspace, ['alpha'])
      const dialog = await openBatchDialog(workspace, 'alpha', 'delete')
      await enterTags(dialog, ['Remove'])
      workspace.queueSaveResponse(Promise.resolve({ ok: false, message: 'controlled delete write failure' }))
      await saveDialog(dialog)

      const failedCall = saveCall(workspace, 0)
      expect(failedCall.pageId).toBe('games')
      expect(savedResource(failedCall.resources, 'alpha').tags).toEqual(['Keep'])
      expect(tagsFromCard(findResourceCard(workspace.wrapper, 'alpha'))).toEqual(['Keep', 'Remove'])
      expect(dialogIsVisible(dialog)).toBe(true)
      expect(errorToasts()).toHaveLength(1)
      expect(errorToasts()[0]?.[2]).toContain('controlled delete write failure')
      expect(successToasts()).toHaveLength(0)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T03 serializes a second save click while the first is pending and keeps its payload snapshot', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, [
        gameRow('alpha', 'Asset Alpha', ['Keep'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
      ])
      await selectResources(workspace, ['alpha'])
      const dialog = await openBatchDialog(workspace, 'alpha', 'add')
      const firstSave = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(firstSave.promise)
      await enterTags(dialog, ['First Tag'])
      await saveDialog(dialog)

      const firstCall = saveCall(workspace, 0)
      const firstTagsBeforeLaterInput = savedResource(firstCall.resources, 'alpha').tags
      await enterTags(dialog, ['Later Tag'])
      await saveDialog(dialog)
      const callsAfterSecondClick = workspace.sqliteSavePageResources.mock.calls.length
      const firstTagsAfterLaterInput = savedResource(firstCall.resources, 'alpha').tags
      firstSave.resolve({ ok: true })
      await flushOwnedWork()

      expect(firstCall.pageId).toBe('games')
      expect(firstTagsBeforeLaterInput).toEqual(['Keep', 'First Tag'])
      expect(firstTagsAfterLaterInput).toEqual(['Keep', 'First Tag'])
      expect(callsAfterSecondClick).toBe(1)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(successToasts()).toHaveLength(1)
      expect(dialogIsVisible(dialog)).toBe(false)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T04A prevents a late A save from closing or reporting success for the reopened B dialog', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, [
        gameRow('alpha', 'Asset Alpha', ['A Original'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
        gameRow('beta', 'Asset Beta', ['B Original'], 'Beta description', 'Studio Beta', 'Publisher Beta', 'synthetic/beta.exe'),
      ])
      await selectResources(workspace, ['alpha'])
      const dialogA = await openBatchDialog(workspace, 'alpha', 'add')
      const saveA = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(saveA.promise)
      await enterTags(dialogA, ['A Late Tag'])
      await saveDialog(dialogA)
      const callA = saveCall(workspace, 0)
      await dialogDom(dialogA).find('.fun-button--secondary').trigger('click')
      await flushOwnedWork()

      await toggleResourceSelection(workspace, 'alpha', false)
      await toggleResourceSelection(workspace, 'beta', true)
      let dialogB = await openBatchDialog(workspace, 'beta', 'add')
      await enterTags(dialogB, ['B Own Tag'])
      saveA.resolve({ ok: true })
      await flushOwnedWork()

      const bStayedOpenAfterA = dialogIsVisible(dialogB)
      const bDraftAfterA = bStayedOpenAfterA ? dialogDraft(dialogB) : null
      const successCountAfterA = successToasts().length
      if (!bStayedOpenAfterA) dialogB = await openBatchDialog(workspace, 'beta', 'add')
      if (!dialogDraft(dialogB).includes('B Own Tag')) await enterTags(dialogB, ['B Own Tag'])
      await saveDialog(dialogB)
      const callB = saveCall(workspace, 1)

      expect(callA.pageId).toBe('games')
      expect(savedResource(callA.resources, 'alpha').tags).toEqual(['A Original', 'A Late Tag'])
      expect(bStayedOpenAfterA).toBe(true)
      expect(bDraftAfterA).toEqual(['B Own Tag'])
      expect(successCountAfterA).toBe(0)
      expect(callB.pageId).toBe('games')
      expect(savedResource(callB.resources, 'alpha').tags).toEqual(['A Original', 'A Late Tag'])
      expect(savedResource(callB.resources, 'beta').tags).toEqual(['B Original', 'B Own Tag'])
      expect(successToasts()).toHaveLength(1)
      expect(dialogIsVisible(dialogB)).toBe(false)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T05 submits exact full-page add and remove payloads while leaving the unselected row unchanged', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await selectResources(workspace, ['alpha', 'beta'])
      const addDialog = await openBatchDialog(workspace, 'beta', 'add')
      await enterTags(addDialog, ['Shared', 'Added'])
      await saveDialog(addDialog)

      const addCall = saveCall(workspace, 0)
      expect(addCall.pageId).toBe('games')
      expect(Object.keys(savedResource(addCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
      expect(addCall.resources).toEqual([
        expectedGameSaveData('alpha', ['Keep', 'Shared', 'Added']),
        expectedGameSaveData('beta', ['BetaOnly', 'Shared', 'Added']),
        expectedGameSaveData('gamma', ['Unselected']),
      ])
      expect(successToasts()).toHaveLength(1)
      expect(dialogIsVisible(addDialog)).toBe(false)

      const deleteDialog = await openBatchDialog(workspace, 'alpha', 'delete')
      await enterTags(deleteDialog, ['Added'])
      await saveDialog(deleteDialog)
      const deleteCall = saveCall(workspace, 1)

      expect(deleteCall.pageId).toBe('games')
      expect(deleteCall.resources).toEqual([
        expectedGameSaveData('alpha', ['Keep', 'Shared']),
        expectedGameSaveData('beta', ['BetaOnly', 'Shared']),
        expectedGameSaveData('gamma', ['Unselected']),
      ])
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
      expect(successToasts().map(([, title, message]) => [title, message])).toEqual([
        ['批量增加tag', '成功为 2 个项目添加标签'],
        ['批量删除tag', '成功从 2 个项目删除标签'],
      ])
      expect(errorToasts()).toHaveLength(0)
      expect(dialogIsVisible(deleteDialog)).toBe(false)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T06 keeps the full add payload and ignores a late success after unmount', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await selectResources(workspace, ['alpha', 'beta'])
      const dialog = await openBatchDialog(workspace, 'beta', 'add')
      await enterTags(dialog, ['Unmount Add'])
      const heldSave = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(heldSave.promise)
      await saveDialog(dialog)

      await vi.waitFor(() => {
        expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      }, { timeout: 1000 })

      const submitted = saveCall(workspace, 0)
      const expectedPayload = [
        expectedGameSaveData('alpha', ['Keep', 'Shared', 'Unmount Add']),
        expectedGameSaveData('beta', ['BetaOnly', 'Unmount Add']),
        expectedGameSaveData('gamma', ['Unselected']),
      ]
      expect(submitted.pageId).toBe('games')
      expect(Object.keys(savedResource(submitted.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
      expect(submitted.resources).toEqual(expectedPayload)
      const submittedPayloadSnapshot = JSON.stringify(submitted.resources)
      const feedbackCountBeforeResolution = notificationMock.toast.mock.calls.length
      expect(dialogIsVisible(dialog)).toBe(true)
      expect(successToasts()).toHaveLength(0)
      expect(errorToasts()).toHaveLength(0)

      workspace.wrapper.unmount()
      fixture.wrapper = undefined
      fixture.app = undefined
      const bodyAfterUnmount = document.body.innerHTML
      let responseSettled = false
      const responseSettlement = Promise.allSettled(fixture.pendingPromises).then((results) => {
        responseSettled = true
        return results
      })
      heldSave.resolve({ ok: true })
      await vi.waitFor(() => {
        expect(responseSettled).toBe(true)
      }, { timeout: 1000 })
      const settlementResults = await responseSettlement
      expect(settlementResults.map((result) => result.status)).toEqual(['fulfilled'])
      await flushOwnedWork()

      expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCountBeforeResolution)
      expect(successToasts()).toHaveLength(0)
      expect(errorToasts()).toHaveLength(0)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(workspace.api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(workspace.api.writeJsonFile).not.toHaveBeenCalled()
      expect(JSON.stringify(submitted.resources)).toBe(submittedPayloadSnapshot)
      expect(submitted.resources).toEqual(expectedPayload)
      expect(document.body.innerHTML).toBe(bodyAfterUnmount)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('T07 keeps the full delete payload and ignores a late failure after unmount', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, [
        gameRow('alpha', 'Asset Alpha', ['Keep', 'Shared'], 'Alpha description', 'Studio Alpha', 'Publisher Alpha', 'synthetic/alpha.exe'),
        gameRow('beta', 'Asset Beta', ['BetaOnly', 'Shared'], 'Beta description', 'Studio Beta', 'Publisher Beta', 'synthetic/beta.exe'),
        gameRow('gamma', 'Asset Gamma', ['Unselected'], 'Gamma description', 'Studio Gamma', 'Publisher Gamma', 'synthetic/gamma.exe'),
      ])
      await selectResources(workspace, ['alpha', 'beta'])
      const dialog = await openBatchDialog(workspace, 'beta', 'delete')
      await enterTags(dialog, ['Shared'])
      const heldSave = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(heldSave.promise)
      await saveDialog(dialog)

      await vi.waitFor(() => {
        expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      }, { timeout: 1000 })

      const submitted = saveCall(workspace, 0)
      const expectedPayload = [
        expectedGameSaveData('alpha', ['Keep']),
        expectedGameSaveData('beta', ['BetaOnly']),
        expectedGameSaveData('gamma', ['Unselected']),
      ]
      expect(submitted.pageId).toBe('games')
      expect(Object.keys(savedResource(submitted.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
      expect(submitted.resources).toEqual(expectedPayload)
      const submittedPayloadSnapshot = JSON.stringify(submitted.resources)
      const feedbackCountBeforeResolution = notificationMock.toast.mock.calls.length
      expect(dialogIsVisible(dialog)).toBe(true)
      expect(successToasts()).toHaveLength(0)
      expect(errorToasts()).toHaveLength(0)

      workspace.wrapper.unmount()
      fixture.wrapper = undefined
      fixture.app = undefined
      const bodyAfterUnmount = document.body.innerHTML
      let responseSettled = false
      const responseSettlement = Promise.allSettled(fixture.pendingPromises).then((results) => {
        responseSettled = true
        return results
      })
      heldSave.resolve({ ok: false, message: 'controlled late delete failure' })
      await vi.waitFor(() => {
        expect(responseSettled).toBe(true)
      }, { timeout: 1000 })
      const settlementResults = await responseSettlement
      expect(settlementResults.map((result) => result.status)).toEqual(['fulfilled'])
      await flushOwnedWork()

      expect(notificationMock.toast.mock.calls).toHaveLength(feedbackCountBeforeResolution)
      expect(successToasts()).toHaveLength(0)
      expect(errorToasts()).toHaveLength(0)
      expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
      expect(workspace.api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(workspace.api.writeJsonFile).not.toHaveBeenCalled()
      expect(JSON.stringify(submitted.resources)).toBe(submittedPayloadSnapshot)
      expect(submitted.resources).toEqual(expectedPayload)
      expect(document.body.innerHTML).toBe(bodyAfterUnmount)
      expect(fixture.vueDiagnostics).toEqual([])
    })
  })

  it('Q01 serializes two public saveGames calls and preserves both acknowledged payloads', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      const resourceView = workspace.wrapper.findComponent({ name: 'MyhubResourceView' })
      if (!resourceView.exists()) throw new Error('The mounted GenericResourceView was not found')
      const publicVm: unknown = resourceView.vm
      if (!isRecord(publicVm) || typeof publicVm.saveGames !== 'function') {
        throw new Error('The mounted GenericResourceView does not expose its public saveGames function')
      }
      const saveGames = publicVm.saveGames
      const firstNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      const secondNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(firstNative.promise)
      workspace.queueSaveResponse(secondNative.promise)

      let firstSettled = false
      let secondSettled = false
      const firstOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          firstSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          firstSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const secondOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          secondSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          secondSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const publicOutcomes = Promise.all([firstOutcome, secondOutcome])
      const expectedPayload = [
        expectedGameSaveData('alpha', ['Keep', 'Shared']),
        expectedGameSaveData('beta', ['BetaOnly']),
        expectedGameSaveData('gamma', ['Unselected']),
      ]

      try {
        await vi.waitFor(() => {
          expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
        }, { timeout: 1000 })
        expect(firstSettled).toBe(false)
        expect(secondSettled).toBe(false)
        const firstCall = saveCall(workspace, 0)
        expect(firstCall.pageId).toBe('games')
        expect(Object.keys(savedResource(firstCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
        expect(firstCall.resources).toEqual(expectedPayload)
        const firstPayloadSnapshot = JSON.stringify(firstCall.resources)

        firstNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
        }, { timeout: 1000 })
        expect(secondSettled).toBe(false)
        const secondCall = saveCall(workspace, 1)
        expect(secondCall.pageId).toBe('games')
        expect(Object.keys(savedResource(secondCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
        expect(secondCall.resources).toEqual(expectedPayload)

        secondNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        const [firstResult, secondResult] = await publicOutcomes
        expect(firstResult).toEqual({ status: 'fulfilled', value: true })
        expect(secondResult).toEqual({ status: 'fulfilled', value: true })
        expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
        expect(JSON.stringify(firstCall.resources)).toBe(firstPayloadSnapshot)
        expect(successToasts()).toHaveLength(0)
        expect(errorToasts()).toHaveLength(0)
        expect(fixture.vueDiagnostics).toEqual([])
      } finally {
        firstNative.resolve({ ok: true })
        secondNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        await Promise.allSettled(workspace.fixture.pendingPromises)
      }
    })
  })

  it('Q02 rejects the first false acknowledgement and continues the queued second save', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      const resourceView = workspace.wrapper.findComponent({ name: 'MyhubResourceView' })
      if (!resourceView.exists()) throw new Error('The mounted GenericResourceView was not found')
      const publicVm: unknown = resourceView.vm
      if (!isRecord(publicVm) || typeof publicVm.saveGames !== 'function') {
        throw new Error('The mounted GenericResourceView does not expose its public saveGames function')
      }
      const saveGames = publicVm.saveGames
      const firstNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      const secondNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(firstNative.promise)
      workspace.queueSaveResponse(secondNative.promise)

      let firstSettled = false
      let secondSettled = false
      const firstOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          firstSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          firstSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const secondOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          secondSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          secondSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const publicOutcomes = Promise.all([firstOutcome, secondOutcome])
      const expectedPayload = [
        expectedGameSaveData('alpha', ['Keep', 'Shared']),
        expectedGameSaveData('beta', ['BetaOnly']),
        expectedGameSaveData('gamma', ['Unselected']),
      ]

      try {
        await vi.waitFor(() => {
          expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
        }, { timeout: 1000 })
        expect(firstSettled).toBe(false)
        expect(secondSettled).toBe(false)
        const firstCall = saveCall(workspace, 0)
        expect(firstCall.pageId).toBe('games')
        expect(Object.keys(savedResource(firstCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
        expect(firstCall.resources).toEqual(expectedPayload)

        firstNative.resolve({ ok: false, message: 'controlled first public save failure' })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
        }, { timeout: 1000 })
        expect(secondSettled).toBe(false)
        const secondCall = saveCall(workspace, 1)
        expect(secondCall.pageId).toBe('games')
        expect(Object.keys(savedResource(secondCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
        expect(secondCall.resources).toEqual(expectedPayload)

        secondNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        const [firstResult, secondResult] = await publicOutcomes
        if (firstResult.status !== 'rejected' || !(firstResult.reason instanceof Error)) {
          throw new Error('The first public saveGames call did not reject its false native acknowledgement')
        }
        expect(firstResult.reason.message).toBe('controlled first public save failure')
        expect(secondResult).toEqual({ status: 'fulfilled', value: true })
        expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(2)
        expect(successToasts()).toHaveLength(0)
        expect(errorToasts()).toHaveLength(0)
        expect(fixture.vueDiagnostics).toEqual([])
      } finally {
        firstNative.resolve({ ok: true })
        secondNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        await Promise.allSettled(workspace.fixture.pendingPromises)
      }
    })
  })

  it('Q03 acknowledges the sent save after unmount and rejects the queued save without a native call', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      const resourceView = workspace.wrapper.findComponent({ name: 'MyhubResourceView' })
      if (!resourceView.exists()) throw new Error('The mounted GenericResourceView was not found')
      const publicVm: unknown = resourceView.vm
      if (!isRecord(publicVm) || typeof publicVm.saveGames !== 'function') {
        throw new Error('The mounted GenericResourceView does not expose its public saveGames function')
      }
      const saveGames = publicVm.saveGames
      const firstNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      const secondNative = createDeferred<SavePageResponse>(fixture, { ok: true })
      workspace.queueSaveResponse(firstNative.promise)
      workspace.queueSaveResponse(secondNative.promise)

      let firstSettled = false
      let secondSettled = false
      const firstOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          firstSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          firstSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const secondOutcome = Promise.resolve().then(() => saveGames()).then(
        (value: unknown) => {
          secondSettled = true
          return { status: 'fulfilled' as const, value }
        },
        (reason: unknown) => {
          secondSettled = true
          return { status: 'rejected' as const, reason }
        },
      )
      const publicOutcomes = Promise.all([firstOutcome, secondOutcome])
      const expectedPayload = [
        expectedGameSaveData('alpha', ['Keep', 'Shared']),
        expectedGameSaveData('beta', ['BetaOnly']),
        expectedGameSaveData('gamma', ['Unselected']),
      ]

      try {
        await vi.waitFor(() => {
          expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
        }, { timeout: 1000 })
        expect(firstSettled).toBe(false)
        expect(secondSettled).toBe(false)
        const firstCall = saveCall(workspace, 0)
        expect(firstCall.pageId).toBe('games')
        expect(Object.keys(savedResource(firstCall.resources, 'alpha')).sort()).toEqual(GAME_SAVE_DATA_KEYS)
        expect(firstCall.resources).toEqual(expectedPayload)
        const firstPayloadSnapshot = JSON.stringify(firstCall.resources)

        workspace.wrapper.unmount()
        fixture.wrapper = undefined
        fixture.app = undefined
        const bodyAfterUnmount = document.body.innerHTML
        firstNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        const [firstResult, secondResult] = await publicOutcomes
        expect(firstResult).toEqual({ status: 'fulfilled', value: true })
        if (secondResult.status !== 'rejected' || !(secondResult.reason instanceof Error)) {
          throw new Error('The queued public saveGames call did not reject after its workspace unmounted')
        }
        expect(secondResult.reason.message).toBe('RESOURCE_SCOPE_CHANGED')
        await flushOwnedWork()

        expect(workspace.sqliteSavePageResources).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(firstCall.resources)).toBe(firstPayloadSnapshot)
        expect(firstCall.resources).toEqual(expectedPayload)
        expect(successToasts()).toHaveLength(0)
        expect(errorToasts()).toHaveLength(0)
        expect(document.body.innerHTML).toBe(bodyAfterUnmount)
        expect(fixture.vueDiagnostics).toEqual([])
      } finally {
        firstNative.resolve({ ok: true })
        secondNative.resolve({ ok: true })
        await vi.waitFor(() => {
          expect(firstSettled).toBe(true)
          expect(secondSettled).toBe(true)
        }, { timeout: 1000 })
        await Promise.allSettled(workspace.fixture.pendingPromises)
      }
    })
  })
})

import { ref, shallowRef, type ComponentPublicInstance } from 'vue'

type SyntheticCoverSaveResult = {
  success: boolean
  coverPath?: string
  error?: string
}

type SyntheticCoverSaveHandler = (
  dataUrl: string,
  saveDataDir: string,
  resourceTypeDirectory: string,
  resourceId: string,
) => Promise<SyntheticCoverSaveResult>

type CoverAddInput = Omit<SyntheticGameRow, 'pageId'>

type PublicOperationOutcome =
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }

type CoverWaitObservation = {
  ready: boolean
  detail: string | null
}

const COVER_SCOPE_DATA_URL = 'data:image/png;base64,AA=='
const COVER_SCOPE_ADD_PATH = 'synthetic-covers/cover-scope-add.png'
const COVER_SCOPE_EDIT_PATH = 'synthetic-covers/alpha-cover-scope-edit.png'
const COVER_NORMAL_EDIT_PATH = 'synthetic-covers/alpha-cover-normal-edit.png'

function createCoverAddInput(): CoverAddInput {
  return {
    id: 'cover-scope-add',
    resourceType: 'game',
    name: 'Cover Scope Add',
    nickname: 'Cover Scope Add Nickname',
    nameZh: '范围新增',
    nameEn: 'Scope Add',
    nameJa: '範囲追加',
    description: 'cover scope add description',
    developers: ['Studio Cover Scope'],
    publisher: 'Cover Scope Publisher',
    tags: ['Cover Owned'],
    engine: 'Cover Scope Engine',
    coverPath: COVER_SCOPE_DATA_URL,
    resourcePath: '',
    folderSize: 0,
    playTime: 0,
    playCount: 0,
    visitedSessions: [],
    addedDate: '2026-10-13',
    rating: 0,
    comment: 'cover scope add comment',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
  }
}

function expectedCoverAddSaveData(): CoverAddInput {
  return {
    id: 'cover-scope-add',
    resourceType: 'game',
    name: 'Cover Scope Add',
    nickname: 'Cover Scope Add Nickname',
    nameZh: '范围新增',
    nameEn: 'Scope Add',
    nameJa: '範囲追加',
    description: 'cover scope add description',
    developers: ['Studio Cover Scope'],
    publisher: 'Cover Scope Publisher',
    tags: ['Cover Owned'],
    engine: 'Cover Scope Engine',
    coverPath: COVER_SCOPE_ADD_PATH,
    resourcePath: '',
    folderSize: 0,
    playTime: 0,
    playCount: 0,
    visitedSessions: [],
    addedDate: '2026-10-13',
    rating: 0,
    comment: 'cover scope add comment',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
  }
}

function invokePublicCoverHandler(
  wrapper: VueWrapper,
  handlerName: 'handleAddConfirm' | 'handleEditConfirm' | 'saveGames',
  args: readonly unknown[],
): Promise<unknown> {
  const handler: unknown = Reflect.get(wrapper.vm, handlerName)
  if (typeof handler !== 'function') {
    throw new Error('GenericResourceView did not expose public handler ' + handlerName)
  }
  const result: unknown = Reflect.apply(handler, wrapper.vm, [...args])
  return Promise.resolve(result)
}

function trackPublicCoverOperation(
  fixture: OwnedFixture,
  wrapper: VueWrapper,
  handlerName: 'handleAddConfirm' | 'handleEditConfirm' | 'saveGames',
  args: readonly unknown[],
) {
  const promise = invokePublicCoverHandler(wrapper, handlerName, args)
  let outcome: PublicOperationOutcome | undefined
  const terminal = promise.then(
    value => {
      outcome = { status: 'fulfilled', value }
    },
    reason => {
      outcome = { status: 'rejected', reason }
    },
  )
  fixture.pendingPromises.push(promise, terminal)
  return {
    terminal,
    isSettled: (): boolean => outcome !== undefined,
    outcome: (): PublicOperationOutcome | undefined => outcome,
  }
}

async function observeCoverCondition(
  label: string,
  condition: () => boolean,
): Promise<CoverWaitObservation> {
  try {
    await vi.waitFor(() => {
      if (!condition()) throw new Error(label)
    }, { timeout: 1000 })
    return { ready: true, detail: null }
  } catch (error) {
    return { ready: false, detail: formatError(error) }
  }
}

async function observePublicCoverOperation(
  operation: ReturnType<typeof trackPublicCoverOperation>,
  label: string,
): Promise<CoverWaitObservation> {
  const observation = await observeCoverCondition(label, operation.isSettled)
  if (observation.ready) await operation.terminal
  return observation
}

async function mountCoverScopeWorkspace(fixture: OwnedFixture) {
  const seed = makeApi(fixture)
  const coverGate = createDeferred<SyntheticCoverSaveResult>(fixture, {
    success: false,
    error: 'owned cover scope fixture cleanup',
  })
  fixture.pendingPromises.push(coverGate.promise)
  const saveCoverFromDataUrl = vi.fn<SyntheticCoverSaveHandler>(
    (_dataUrl, _saveDataDir, _resourceTypeDirectory, _resourceId) => coverGate.promise,
  )
  const api = { ...seed.api, saveCoverFromDataUrl }
  installElectronApi(fixture, api)

  const scopeRef = ref<PageConfig>({ ...PAGE_CONFIG })
  const publicComponentRef = shallowRef<ComponentPublicInstance | null>(null)
  const component = GenericResourceViewComponent
  if (!component) throw new Error('GenericResourceView has not been initialized')
  const routeComponent = defineComponent({
    name: 'ResourceCoverScopeParentRoute',
    setup() {
      return () => h(component, {
        ref: publicComponentRef,
        pageConfig: scopeRef.value,
        resourceType: 'Game',
        folderWindowScope: null,
      })
    },
  })
  const history = createMemoryHistory()
  fixture.history = history
  const router = createRouter({
    history,
    routes: [{ path: '/games', name: 'games', component: routeComponent }],
  })
  fixture.router = router
  await router.push({ name: 'games' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = await mountOwned(fixture, RouterView, [router, pinia, testI18n()])
  await flushOwnedWork()
  const view = wrapper.findComponent(component)
  if (!view.exists()) throw new Error('The active /games route did not render GenericResourceView')
  if (publicComponentRef.value === null) {
    throw new Error('The active /games route did not expose GenericResourceView through its parent ref')
  }

  return {
    ...seed,
    fixture,
    wrapper,
    view,
    component,
    publicComponentRef,
    router,
    coverGate,
    saveCoverFromDataUrl,
    updatePageScope(): void {
      scopeRef.value = {
        ...scopeRef.value,
        id: 'games-scope-next',
        settingsKey: 'games-scope-next',
      }
    },
  }
}

function visibleCoverResources(wrapper: VueWrapper): BaseResources[] {
  const resources: BaseResources[] = []
  for (const card of wrapper.findAllComponents({ name: 'MediaCard' })) {
    const item = publicProp(card, 'item')
    if (item instanceof BaseResources) resources.push(item)
  }
  return resources
}

function visibleCoverPath(resource: BaseResources): string | undefined {
  if (!('coverPath' in resource)) return undefined
  const coverField: unknown = resource.coverPath
  if (!isRecord(coverField)) return undefined
  return typeof coverField.value === 'string' ? coverField.value : undefined
}

function visibleCoverResourceIds(wrapper: VueWrapper): string[] {
  return visibleCoverResources(wrapper).map(item => item.id.value)
}

function expectedDefaultGameSaveData(): Record<string, unknown>[] {
  return [
    expectedGameSaveData('alpha', ['Keep', 'Shared']),
    expectedGameSaveData('beta', ['BetaOnly']),
    expectedGameSaveData('gamma', ['Unselected']),
  ]
}

function expectedGamesWithAlphaCover(coverPath: string): Record<string, unknown>[] {
  return [
    {
      ...expectedGameSaveData('alpha', ['Keep', 'Shared']),
      coverPath,
    },
    expectedGameSaveData('beta', ['BetaOnly']),
    expectedGameSaveData('gamma', ['Unselected']),
  ]
}

interface CoverScopeFacts {
  mode: 'add' | 'edit'
  initialScopePropsMatch: boolean
  nativeGateReady: boolean
  nativeCallCount: number
  nativeTupleMatches: boolean
  handlerPendingAtNativeGate: boolean
  sqliteCallsAtNativeGate: number
  routeStayedActiveAtB: boolean
  sameVueInstanceAtB: boolean
  scopePropsUpdatedAtB: boolean
  visibleIdsAtB: string[]
  visibleIdsAfterOldOperation: string[]
  alphaCoverPathAtB: string | undefined
  alphaCoverPathAfterOldOperation: string | undefined
  alphaInstancePreserved: boolean
  oldHandlerCompletion: CoverWaitObservation
  oldHandlerOutcome: PublicOperationOutcome | undefined
  oldCallbackSaveCallCount: number
  staleSuccessToastCount: number
  controlCallObserved: boolean
  controlCallCount: number
  controlCompletion: CoverWaitObservation
  controlOutcome: PublicOperationOutcome | undefined
  controlPageId: string | null
  controlResources: unknown[] | null
}

async function runCoverScopeChange(
  fixture: OwnedFixture,
  mode: 'add' | 'edit',
  savedCoverPath: string,
): Promise<CoverScopeFacts> {
  const workspace = await mountCoverScopeWorkspace(fixture)
  const candidateWriteCallCount = () =>
    workspace.sqliteAddResourceToPage.mock.calls.length +
    workspace.sqliteSaveResource.mock.calls.length +
    workspace.sqliteSavePageResources.mock.calls.length
  const viewBefore = workspace.view
  const instanceBefore = workspace.publicComponentRef.value
  if (instanceBefore === null) throw new Error('The initial GenericResourceView parent ref is empty')
  const initialConfig = publicProp(viewBefore, 'pageConfig')
  const initialScopePropsMatch = isRecord(initialConfig)
    && initialConfig.id === 'games'
    && initialConfig.settingsKey === 'games'
    && publicProp(viewBefore, 'resourceType') === 'Game'
    && publicProp(viewBefore, 'folderWindowScope') === null
  const resourceId = mode === 'add' ? 'cover-scope-add' : 'alpha'
  const handlerName = mode === 'add' ? 'handleAddConfirm' : 'handleEditConfirm'
  const handlerArgs: readonly unknown[] = mode === 'add'
    ? [createCoverAddInput()]
    : [{ id: 'alpha', coverPath: COVER_SCOPE_DATA_URL }]
  const oldOperation = trackPublicCoverOperation(fixture, viewBefore, handlerName, handlerArgs)
  let controlOperation: ReturnType<typeof trackPublicCoverOperation> | undefined
  let coverGateReleased = false

  try {
    const nativeGate = await observeCoverCondition(
      'The real CoverManager did not reach the controlled cover IPC',
      () => workspace.saveCoverFromDataUrl.mock.calls.length >= 1,
    )
    const nativeCall = workspace.saveCoverFromDataUrl.mock.calls[0]
    const nativeCallCount = workspace.saveCoverFromDataUrl.mock.calls.length
    const nativeTupleMatches = nativeCall?.[0] === COVER_SCOPE_DATA_URL
      && nativeCall?.[1] === ''
      && nativeCall?.[2] === 'games'
      && nativeCall?.[3] === resourceId
    const handlerPendingAtNativeGate = nativeGate.ready && !oldOperation.isSettled()
    const sqliteCallsAtNativeGate = candidateWriteCallCount()

    workspace.updatePageScope()
    await flushOwnedWork()
    const refreshedView = workspace.wrapper.findComponent(workspace.component)
    const viewAtB = refreshedView.exists() ? refreshedView : viewBefore
    const scopeConfigAtB = publicProp(viewAtB, 'pageConfig')
    const scopePropsUpdatedAtB = refreshedView.exists()
      && isRecord(scopeConfigAtB)
      && scopeConfigAtB.id === 'games-scope-next'
      && scopeConfigAtB.settingsKey === 'games-scope-next'
      && publicProp(viewAtB, 'resourceType') === 'Game'
      && publicProp(viewAtB, 'folderWindowScope') === null
    const routeStayedActiveAtB = workspace.router.currentRoute.value.name === 'games'
    const instanceAtB = workspace.publicComponentRef.value
    const sameVueInstanceAtB = instanceAtB !== null && instanceAtB === instanceBefore
    const visibleAtB = visibleCoverResources(viewAtB)
    const visibleIdsAtB = visibleAtB.map(item => item.id.value)
    const alphaAtB = visibleAtB.find(item => item.id.value === 'alpha')
    const alphaCoverPathAtB = mode === 'edit' && alphaAtB
      ? visibleCoverPath(alphaAtB)
      : undefined
    const successToastBaseline = successToasts().length
    const sqliteCallBaseline = candidateWriteCallCount()

    coverGateReleased = true
    workspace.coverGate.resolve({ success: true, coverPath: savedCoverPath })
    const oldHandlerCompletion = await observePublicCoverOperation(
      oldOperation,
      'The original CRUD confirmation did not reach a terminal result',
    )
    await flushOwnedWork()

    const visibleAfterOldOperation = visibleCoverResources(viewAtB)
    const visibleIdsAfterOldOperation = visibleAfterOldOperation.map(item => item.id.value)
    const alphaAfterOldOperation = visibleAfterOldOperation.find(item => item.id.value === 'alpha')
    const alphaCoverPathAfterOldOperation = mode === 'edit' && alphaAfterOldOperation
      ? visibleCoverPath(alphaAfterOldOperation)
      : undefined
    const alphaInstancePreserved = mode === 'add'
      || (alphaAtB !== undefined && alphaAfterOldOperation === alphaAtB)
    const oldCallbackSaveCallCount = candidateWriteCallCount() - sqliteCallBaseline
    const staleSuccessToastCount = successToasts().length - successToastBaseline

    const controlStartIndex = workspace.sqliteSavePageResources.mock.calls.length
    if (oldHandlerCompletion.ready) {
      workspace.queueSaveResponse(Promise.resolve({ ok: true }))
    }
    controlOperation = trackPublicCoverOperation(fixture, viewAtB, 'saveGames', [])
    const controlCallWait = await observeCoverCondition(
      'The B-scope public saveGames control did not call sqliteSavePageResources',
      () => workspace.sqliteSavePageResources.mock.calls.length > controlStartIndex,
    )
    const controlCall = controlCallWait.ready
      ? workspace.sqliteSavePageResources.mock.calls[controlStartIndex]
      : undefined
    const controlCompletion = await observePublicCoverOperation(
      controlOperation,
      'The B-scope public saveGames control did not finish after its acknowledgement',
    )
    await flushOwnedWork()

    return {
      mode,
      initialScopePropsMatch,
      nativeGateReady: nativeGate.ready,
      nativeCallCount,
      nativeTupleMatches,
      handlerPendingAtNativeGate,
      sqliteCallsAtNativeGate,
      routeStayedActiveAtB,
      sameVueInstanceAtB,
      scopePropsUpdatedAtB,
      visibleIdsAtB,
      visibleIdsAfterOldOperation,
      alphaCoverPathAtB,
      alphaCoverPathAfterOldOperation,
      alphaInstancePreserved,
      oldHandlerCompletion,
      oldHandlerOutcome: oldOperation.outcome(),
      oldCallbackSaveCallCount,
      staleSuccessToastCount,
      controlCallObserved: controlCallWait.ready && controlCall !== undefined,
      controlCallCount:
        workspace.sqliteSavePageResources.mock.calls.length - controlStartIndex,
      controlCompletion,
      controlOutcome: controlOperation.outcome(),
      controlPageId: controlCall?.[0] ?? null,
      controlResources: controlCall?.[1] ?? null,
    }
  } finally {
    if (!coverGateReleased) {
      coverGateReleased = true
      workspace.coverGate.resolve({
        success: false,
        error: 'owned cover scope fixture cleanup',
      })
    }
    await observePublicCoverOperation(
      oldOperation,
      'The original CRUD confirmation remained pending during owned cleanup',
    )
    if (controlOperation) {
      await observePublicCoverOperation(
        controlOperation,
        'The public saveGames control remained pending during owned cleanup',
      )
    }
    await flushOwnedWork()
    await Promise.allSettled(fixture.pendingPromises)
  }
}

interface NormalCoverFacts {
  mode: 'add' | 'edit'
  initialScopeUnchanged: boolean
  routeStayedActive: boolean
  sameVueInstance: boolean
  initialVisibleIds: string[]
  visibleIdsAfter: string[]
  nativeGateReady: boolean
  nativeCallCount: number
  nativeTupleMatches: boolean
  handlerPendingAtNativeGate: boolean
  sqliteCallsAtNativeGate: number
  handlerCompletion: CoverWaitObservation
  handlerOutcome: PublicOperationOutcome | undefined
  sqliteCallCount: number
  pageId: string | null
  resourceType: string | null
  resources: unknown | null
  successToastCount: number
  errorToastCount: number
}

async function runNormalCoverControl(
  fixture: OwnedFixture,
  mode: 'add' | 'edit',
  savedCoverPath: string,
): Promise<NormalCoverFacts> {
  const workspace = await mountCoverScopeWorkspace(fixture)
  const writeCallCount = mode === 'add'
    ? () => workspace.sqliteAddResourceToPage.mock.calls.length
    : () => workspace.sqliteSaveResource.mock.calls.length
  const viewBefore = workspace.view
  const instanceBefore = workspace.publicComponentRef.value
  if (instanceBefore === null) throw new Error('The initial GenericResourceView parent ref is empty')
  const initialConfig = publicProp(viewBefore, 'pageConfig')
  const initialScopeUnchanged = isRecord(initialConfig)
    && initialConfig.id === 'games'
    && initialConfig.settingsKey === 'games'
    && publicProp(viewBefore, 'resourceType') === 'Game'
    && publicProp(viewBefore, 'folderWindowScope') === null
  const initialVisibleIds = visibleCoverResourceIds(viewBefore)
  const sqliteCallBaseline = writeCallCount()
  const successToastBaseline = successToasts().length
  const errorToastBaseline = errorToasts().length
  const resourceId = mode === 'add' ? 'cover-scope-add' : 'alpha'
  const handlerName = mode === 'add' ? 'handleAddConfirm' : 'handleEditConfirm'
  const handlerArgs: readonly unknown[] = mode === 'add'
    ? [createCoverAddInput()]
    : [{ id: 'alpha', coverPath: COVER_SCOPE_DATA_URL }]
  const operation = trackPublicCoverOperation(fixture, viewBefore, handlerName, handlerArgs)
  let coverGateReleased = false

  try {
    const nativeGate = await observeCoverCondition(
      'The unchanged-scope operation did not reach the controlled cover IPC',
      () => workspace.saveCoverFromDataUrl.mock.calls.length >= 1,
    )
    const nativeCall = workspace.saveCoverFromDataUrl.mock.calls[0]
    const nativeCallCount = workspace.saveCoverFromDataUrl.mock.calls.length
    const nativeTupleMatches = nativeCall?.[0] === COVER_SCOPE_DATA_URL
      && nativeCall?.[1] === ''
      && nativeCall?.[2] === 'games'
      && nativeCall?.[3] === resourceId
    const handlerPendingAtNativeGate = nativeGate.ready && !operation.isSettled()
    const sqliteCallsAtNativeGate = writeCallCount() - sqliteCallBaseline

    if (nativeGate.ready) {
      if (mode === 'add') workspace.queueAddResourceResponse(Promise.resolve({ ok: true }))
      else workspace.queueSaveResourceResponse(Promise.resolve({ ok: true }))
    }
    coverGateReleased = true
    workspace.coverGate.resolve({ success: true, coverPath: savedCoverPath })
    const handlerCompletion = await observePublicCoverOperation(
      operation,
      'The unchanged-scope CRUD confirmation did not reach a terminal result',
    )
    await flushOwnedWork()

    const refreshedView = workspace.wrapper.findComponent(workspace.component)
    const currentView = refreshedView.exists() ? refreshedView : viewBefore
    const configAfterOperation = publicProp(currentView, 'pageConfig')
    const currentScopeUnchanged = isRecord(configAfterOperation)
      && configAfterOperation.id === 'games'
      && configAfterOperation.settingsKey === 'games'
      && publicProp(currentView, 'resourceType') === 'Game'
      && publicProp(currentView, 'folderWindowScope') === null
    const instanceAfter = workspace.publicComponentRef.value
    const addCall = mode === 'add'
      ? workspace.sqliteAddResourceToPage.mock.calls[sqliteCallBaseline]
      : undefined
    const resourceCall = mode === 'edit'
      ? workspace.sqliteSaveResource.mock.calls[sqliteCallBaseline]
      : undefined

    return {
      mode,
      initialScopeUnchanged: initialScopeUnchanged && currentScopeUnchanged,
      routeStayedActive: workspace.router.currentRoute.value.name === 'games',
      sameVueInstance: instanceAfter !== null && instanceAfter === instanceBefore,
      initialVisibleIds,
      visibleIdsAfter: visibleCoverResourceIds(currentView),
      nativeGateReady: nativeGate.ready,
      nativeCallCount,
      nativeTupleMatches,
      handlerPendingAtNativeGate,
      sqliteCallsAtNativeGate,
      handlerCompletion,
      handlerOutcome: operation.outcome(),
      sqliteCallCount: writeCallCount() - sqliteCallBaseline,
      pageId: addCall?.[0] ?? null,
      resourceType: mode === 'add' ? addCall?.[1] ?? null : resourceCall?.[0] ?? null,
      resources: mode === 'add' ? addCall?.[2] ?? null : resourceCall?.[1] ?? null,
      successToastCount: successToasts().length - successToastBaseline,
      errorToastCount: errorToasts().length - errorToastBaseline,
    }
  } finally {
    if (!coverGateReleased) {
      coverGateReleased = true
      workspace.coverGate.resolve({
        success: false,
        error: 'owned cover scope fixture cleanup',
      })
    }
    await observePublicCoverOperation(
      operation,
      'The unchanged-scope CRUD confirmation remained pending during owned cleanup',
    )
    await flushOwnedWork()
    await Promise.allSettled(fixture.pendingPromises)
  }
}

describe('resource batch Tag write session: cover processing scope', () => {
  it('does not save an accepted add-cover continuation into the changed page scope', async () => {
    await withOwnedFixture(async fixture => {
      const facts = await runCoverScopeChange(fixture, 'add', COVER_SCOPE_ADD_PATH)
      expect(facts.initialScopePropsMatch).toBe(true)
      expect(facts.nativeGateReady).toBe(true)
      expect(facts.nativeCallCount).toBe(1)
      expect(facts.nativeTupleMatches).toBe(true)
      expect(facts.handlerPendingAtNativeGate).toBe(true)
      expect(facts.sqliteCallsAtNativeGate).toBe(0)
      expect(facts.routeStayedActiveAtB).toBe(true)
      expect(facts.sameVueInstanceAtB).toBe(true)
      expect(facts.scopePropsUpdatedAtB).toBe(true)
      expect(facts.visibleIdsAtB).toEqual(['alpha', 'beta', 'gamma'])
      expect(facts.oldHandlerCompletion.ready).toBe(true)
      expect(facts.oldHandlerOutcome?.status).toBe('fulfilled')
      expect(facts.oldCallbackSaveCallCount).toBe(0)
      expect(facts.visibleIdsAfterOldOperation).toEqual(facts.visibleIdsAtB)
      expect(facts.staleSuccessToastCount).toBe(0)
      expect(facts.controlCallObserved).toBe(true)
      expect(facts.controlCallCount).toBe(1)
      expect(facts.controlCompletion.ready).toBe(true)
      expect(facts.controlOutcome).toEqual({ status: 'fulfilled', value: true })
      expect(facts.controlPageId).toBe('games')
      expect(facts.controlResources).toEqual(expectedDefaultGameSaveData())
    })
  })

  it('does not save an accepted edit-cover continuation into the changed page scope', async () => {
    await withOwnedFixture(async fixture => {
      const facts = await runCoverScopeChange(fixture, 'edit', COVER_SCOPE_EDIT_PATH)
      expect(facts.initialScopePropsMatch).toBe(true)
      expect(facts.nativeGateReady).toBe(true)
      expect(facts.nativeCallCount).toBe(1)
      expect(facts.nativeTupleMatches).toBe(true)
      expect(facts.handlerPendingAtNativeGate).toBe(true)
      expect(facts.sqliteCallsAtNativeGate).toBe(0)
      expect(facts.routeStayedActiveAtB).toBe(true)
      expect(facts.sameVueInstanceAtB).toBe(true)
      expect(facts.scopePropsUpdatedAtB).toBe(true)
      expect(facts.visibleIdsAtB).toEqual(['alpha', 'beta', 'gamma'])
      expect(facts.alphaCoverPathAtB).toBe('synthetic-covers/alpha.png')
      expect(facts.oldHandlerCompletion.ready).toBe(true)
      expect(facts.oldHandlerOutcome?.status).toBe('fulfilled')
      expect(facts.oldCallbackSaveCallCount).toBe(0)
      expect(facts.visibleIdsAfterOldOperation).toEqual(facts.visibleIdsAtB)
      expect(facts.alphaInstancePreserved).toBe(true)
      expect(facts.alphaCoverPathAfterOldOperation).toBe(facts.alphaCoverPathAtB)
      expect(facts.staleSuccessToastCount).toBe(0)
      expect(facts.controlCallObserved).toBe(true)
      expect(facts.controlCallCount).toBe(1)
      expect(facts.controlCompletion.ready).toBe(true)
      expect(facts.controlOutcome).toEqual({ status: 'fulfilled', value: true })
      expect(facts.controlPageId).toBe('games')
      expect(facts.controlResources).toEqual(
        expectedGamesWithAlphaCover(facts.alphaCoverPathAfterOldOperation ?? ''),
      )
    })
  })

  it('persists normal add and edit confirmations when the real page scope stays unchanged', async () => {
    let addFacts: NormalCoverFacts | undefined
    let editFacts: NormalCoverFacts | undefined
    let addFixtureFailure: string | null = null
    let editFixtureFailure: string | null = null

    try {
      await withOwnedFixture(async fixture => {
        addFacts = await runNormalCoverControl(fixture, 'add', COVER_SCOPE_ADD_PATH)
      })
    } catch (error) {
      addFixtureFailure = formatError(error)
    }

    try {
      await withOwnedFixture(async fixture => {
        editFacts = await runNormalCoverControl(fixture, 'edit', COVER_NORMAL_EDIT_PATH)
      })
    } catch (error) {
      editFixtureFailure = formatError(error)
    }

    expect(addFixtureFailure).toBeNull()
    expect(editFixtureFailure).toBeNull()
    if (!addFacts || !editFacts) {
      throw new Error('Both independent unchanged-scope owned fixtures must return observations')
    }

    expect(addFacts.mode).toBe('add')
    expect(addFacts.initialScopeUnchanged).toBe(true)
    expect(addFacts.routeStayedActive).toBe(true)
    expect(addFacts.sameVueInstance).toBe(true)
    expect(addFacts.initialVisibleIds).toEqual(['alpha', 'beta', 'gamma'])
    expect(addFacts.visibleIdsAfter).toEqual(['alpha', 'beta', 'gamma', 'cover-scope-add'])
    expect(addFacts.nativeGateReady).toBe(true)
    expect(addFacts.nativeCallCount).toBe(1)
    expect(addFacts.nativeTupleMatches).toBe(true)
    expect(addFacts.handlerPendingAtNativeGate).toBe(true)
    expect(addFacts.sqliteCallsAtNativeGate).toBe(0)
    expect(addFacts.handlerCompletion.ready).toBe(true)
    expect(addFacts.handlerOutcome?.status).toBe('fulfilled')
    expect(addFacts.sqliteCallCount).toBe(1)
    expect(addFacts.pageId).toBe('games')
    expect(addFacts.resourceType).toBe('game')
    expect(addFacts.resources).toEqual(expectedCoverAddSaveData())
    expect(addFacts.successToastCount).toBe(1)
    expect(addFacts.errorToastCount).toBe(0)

    expect(editFacts.mode).toBe('edit')
    expect(editFacts.initialScopeUnchanged).toBe(true)
    expect(editFacts.routeStayedActive).toBe(true)
    expect(editFacts.sameVueInstance).toBe(true)
    expect(editFacts.initialVisibleIds).toEqual(['alpha', 'beta', 'gamma'])
    expect(editFacts.visibleIdsAfter).toEqual(editFacts.initialVisibleIds)
    expect(editFacts.nativeGateReady).toBe(true)
    expect(editFacts.nativeCallCount).toBe(1)
    expect(editFacts.nativeTupleMatches).toBe(true)
    expect(editFacts.handlerPendingAtNativeGate).toBe(true)
    expect(editFacts.sqliteCallsAtNativeGate).toBe(0)
    expect(editFacts.handlerCompletion.ready).toBe(true)
    expect(editFacts.handlerOutcome?.status).toBe('fulfilled')
    expect(editFacts.sqliteCallCount).toBe(1)
    expect(editFacts.pageId).toBeNull()
    expect(editFacts.resourceType).toBe('game')
    expect(editFacts.resources).toEqual({
      ...expectedGameSaveData('alpha', ['Keep', 'Shared']),
      coverPath: COVER_NORMAL_EDIT_PATH,
    })
    expect(editFacts.successToastCount).toBe(1)
    expect(editFacts.errorToastCount).toBe(0)
  })
})

type ResourceSortViewPublicSurface = {
  getSortSaveExitOwner: () => ResourceSortSaveExitOwner | null
  handleSortChanged: (input: { pageType: 'games'; sortBy: 'name-asc' }) => unknown
}

type SortOperationOutcome =
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }

interface SortOperationObservation {
  settled: Promise<void>
  isSettled(): boolean
  outcome(): SortOperationOutcome | null
}

interface ControlledSortSaveGate {
  promise: Promise<boolean>
  resolve(value: boolean): void
  reject(reason: Error): void
  isSettled(): boolean
}

function isResourceSortViewPublicSurface(value: unknown): value is ResourceSortViewPublicSurface {
  if (typeof value !== 'object' || value === null) return false
  return 'getSortSaveExitOwner' in value
    && typeof value.getSortSaveExitOwner === 'function'
    && 'handleSortChanged' in value
    && typeof value.handleSortChanged === 'function'
}

function requireResourceSortViewPublicSurface(value: unknown): ResourceSortViewPublicSurface {
  if (!isResourceSortViewPublicSurface(value)) {
    throw new Error('The mounted GenericResourceView did not expose its public sort getter and handler')
  }
  return value
}

function isResourceSortSaveExitOwner(value: unknown): value is ResourceSortSaveExitOwner {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value
    && typeof value.prepareExit === 'function'
    && 'abortExit' in value
    && typeof value.abortExit === 'function'
    && 'commitExit' in value
    && typeof value.commitExit === 'function'
}

function requireResourceSortSaveExitOwner(value: unknown): ResourceSortSaveExitOwner {
  if (!isResourceSortSaveExitOwner(value)) {
    throw new Error('The public GRV getter did not return the finite typed sort-save owner')
  }
  return value
}

function observeSortOperation(value: unknown): SortOperationObservation {
  let outcome: SortOperationOutcome | null = null
  const settled = Promise.resolve(value).then(
    (result) => { outcome = { status: 'fulfilled', value: result } },
    (reason: unknown) => { outcome = { status: 'rejected', reason } },
  )
  return {
    settled,
    isSettled: () => outcome !== null,
    outcome: () => outcome,
  }
}

async function drainSortOperations(
  observations: readonly SortOperationObservation[],
): Promise<void> {
  if (observations.length === 0) return
  await vi.waitFor(() => {
    const pending = observations.filter((observation) => !observation.isSettled()).length
    if (pending > 0) throw new Error('Owned sort operations remained pending: ' + pending)
  }, { timeout: 1000 })
  await Promise.all(observations.map((observation) => observation.settled))
}

function createControlledSortSaveGate(fixture: OwnedFixture): ControlledSortSaveGate {
  let resolvePromise: (value: boolean) => void = () => undefined
  let rejectPromise: (reason: Error) => void = () => undefined
  let settled = false
  const promise = new Promise<boolean>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const resolve = (value: boolean): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: Error): void => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  fixture.settleHeldPromises.push(() => resolve(false))
  return { promise, resolve, reject, isSettled: () => settled }
}

describe('resource batch Tag write session: GRV sort-save exit owner discovery', () => {
  it('returns the same live public owner while a held sort save prepares and commits without another save', async () => {
    const originalSaveSortSetting = saveManagerMock.saveSortSetting.getMockImplementation()
    if (!originalSaveSortSetting) {
      throw new Error('The existing saveSortSetting mock implementation was unavailable to restore')
    }

    try {
      await withOwnedFixture(async (fixture) => {
        const saveCallBaseline = saveManagerMock.saveSortSetting.mock.calls.length
        const gate = createControlledSortSaveGate(fixture)
        const observations: SortOperationObservation[] = []
        saveManagerMock.saveSortSetting.mockImplementation(() => gate.promise)

        try {
          const workspace = await mountWorkspace(fixture)
          const component = GenericResourceViewComponent
          if (!component) throw new Error('GenericResourceView has not been initialized')
          const view = workspace.wrapper.findComponent(component)
          if (!view.exists()) throw new Error('The active RouterView did not render GenericResourceView')

          const publicView = requireResourceSortViewPublicSurface(view.vm)
          expect('prepareExit' in publicView).toBe(false)
          const getter = publicView.getSortSaveExitOwner
          const owner = requireResourceSortSaveExitOwner(getter())
          expect(requireResourceSortSaveExitOwner(getter())).toBe(owner)

          const handler = observeSortOperation(publicView.handleSortChanged({
            pageType: 'games',
            sortBy: 'name-asc',
          }))
          observations.push(handler)
          await vi.waitFor(() => {
            if (saveManagerMock.saveSortSetting.mock.calls.length < saveCallBaseline + 1) {
              throw new Error('The public sort handler did not reach the controlled SaveManager boundary')
            }
          }, { timeout: 1000 })

          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)
          expect(saveManagerMock.saveSortSetting).toHaveBeenLastCalledWith('games', 'name-asc')
          expect(handler.isSettled()).toBe(false)

          const attemptId = 'grv-sort-getter-live-attempt'
          const preparePromise = owner.prepareExit(attemptId)
          expect(owner.prepareExit(attemptId)).toBe(preparePromise)
          const preparing = observeSortOperation(preparePromise)
          observations.push(preparing)
          expect(preparing.isSettled()).toBe(false)
          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)

          gate.resolve(true)
          await drainSortOperations(observations)
          expect(handler.outcome()).toEqual({ status: 'fulfilled', value: true })
          expect(preparing.outcome()).toEqual({ status: 'fulfilled', value: { ok: true } })

          const commitPromise = owner.commitExit(attemptId)
          expect(owner.commitExit(attemptId)).toBe(commitPromise)
          const committing = observeSortOperation(commitPromise)
          observations.push(committing)
          await drainSortOperations(observations)
          expect(committing.outcome()).toEqual({ status: 'fulfilled', value: { ok: true } })
          expect(getter()).toBe(owner)
          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)
          expect(workspace.sqliteSavePageResources).not.toHaveBeenCalled()
        } finally {
          if (!gate.isSettled()) gate.resolve(false)
          await drainSortOperations(observations)
        }
      })
    } finally {
      saveManagerMock.saveSortSetting.mockImplementation(originalSaveSortSetting)
    }
  })

  it('keeps the live owner after false or rejected saves, recovers only after an explicit true save, and returns null after unmount', async () => {
    const originalSaveSortSetting = saveManagerMock.saveSortSetting.getMockImplementation()
    if (!originalSaveSortSetting) {
      throw new Error('The existing saveSortSetting mock implementation was unavailable to restore')
    }

    try {
      for (const failureKind of ['false', 'reject'] as const) {
        await withOwnedFixture(async (fixture) => {
          const saveCallBaseline = saveManagerMock.saveSortSetting.mock.calls.length
          const gate = createControlledSortSaveGate(fixture)
          const observations: SortOperationObservation[] = []
          let handlerCallCount = 0
          saveManagerMock.saveSortSetting.mockImplementation(() => {
            handlerCallCount += 1
            return handlerCallCount === 1 ? gate.promise : Promise.resolve(true)
          })

          try {
            const workspace = await mountWorkspace(fixture)
            const component = GenericResourceViewComponent
            if (!component) throw new Error('GenericResourceView has not been initialized')
            const view = workspace.wrapper.findComponent(component)
            if (!view.exists()) throw new Error('The active RouterView did not render GenericResourceView')
            const publicView = requireResourceSortViewPublicSurface(view.vm)
            const getter = publicView.getSortSaveExitOwner
            const owner = requireResourceSortSaveExitOwner(getter())

            const failedHandler = observeSortOperation(publicView.handleSortChanged({
              pageType: 'games',
              sortBy: 'name-asc',
            }))
            observations.push(failedHandler)
            await vi.waitFor(() => {
              if (saveManagerMock.saveSortSetting.mock.calls.length < saveCallBaseline + 1) {
                throw new Error('The public sort handler did not reach its controlled failure gate')
              }
            }, { timeout: 1000 })
            expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)

            const failedAttemptId = 'grv-sort-getter-' + failureKind + '-attempt'
            const failedPrepare = observeSortOperation(owner.prepareExit(failedAttemptId))
            observations.push(failedPrepare)
            expect(failedPrepare.isSettled()).toBe(false)

            if (failureKind === 'false') gate.resolve(false)
            else gate.reject(new Error('controlled sort-save rejection'))
            await drainSortOperations(observations)
            expect(failedHandler.outcome()).toEqual({ status: 'fulfilled', value: false })
            expect(failedPrepare.outcome()).toEqual({
              status: 'fulfilled',
              value: { ok: false, code: 'SORT_SAVE_FAILED' },
            })
            expect(getter()).toBe(owner)
            expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)

            const recoveryHandler = observeSortOperation(publicView.handleSortChanged({
              pageType: 'games',
              sortBy: 'name-asc',
            }))
            observations.push(recoveryHandler)
            await drainSortOperations(observations)
            expect(recoveryHandler.outcome()).toEqual({ status: 'fulfilled', value: true })
            expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(2)

            const freshAttemptId = 'grv-sort-getter-' + failureKind + '-fresh-attempt'
            const freshPrepare = observeSortOperation(owner.prepareExit(freshAttemptId))
            observations.push(freshPrepare)
            await drainSortOperations(observations)
            expect(freshPrepare.outcome()).toEqual({ status: 'fulfilled', value: { ok: true } })
            expect(getter()).toBe(owner)

            const freshCommit = observeSortOperation(owner.commitExit(freshAttemptId))
            observations.push(freshCommit)
            await drainSortOperations(observations)
            expect(freshCommit.outcome()).toEqual({ status: 'fulfilled', value: { ok: true } })
            expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(2)
            expect(workspace.sqliteSavePageResources).not.toHaveBeenCalled()
          } finally {
            if (!gate.isSettled()) gate.resolve(false)
            await drainSortOperations(observations)
          }
        })
      }

      await withOwnedFixture(async (fixture) => {
        const saveCallBaseline = saveManagerMock.saveSortSetting.mock.calls.length
        const gate = createControlledSortSaveGate(fixture)
        const observations: SortOperationObservation[] = []
        saveManagerMock.saveSortSetting.mockImplementation(() => gate.promise)

        try {
          const workspace = await mountWorkspace(fixture)
          const component = GenericResourceViewComponent
          if (!component) throw new Error('GenericResourceView has not been initialized')
          const view = workspace.wrapper.findComponent(component)
          if (!view.exists()) throw new Error('The active RouterView did not render GenericResourceView')
          const publicView = requireResourceSortViewPublicSurface(view.vm)
          const getter = publicView.getSortSaveExitOwner
          const owner = requireResourceSortSaveExitOwner(getter())

          const handler = observeSortOperation(publicView.handleSortChanged({
            pageType: 'games',
            sortBy: 'name-asc',
          }))
          observations.push(handler)
          await vi.waitFor(() => {
            if (saveManagerMock.saveSortSetting.mock.calls.length < saveCallBaseline + 1) {
              throw new Error('The public sort handler did not reach the controlled unmount gate')
            }
          }, { timeout: 1000 })
          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)

          const preparing = observeSortOperation(owner.prepareExit('grv-sort-getter-unmount-attempt'))
          observations.push(preparing)
          expect(preparing.isSettled()).toBe(false)

          const mountedHost = fixture.wrapper
          if (!mountedHost) throw new Error('The owned RouterView host was not mounted')
          mountedHost.unmount()
          fixture.wrapper = undefined
          fixture.app = undefined
          expect(getter()).toBeNull()
          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)

          gate.resolve(true)
          await drainSortOperations(observations)
          expect(handler.outcome()).toEqual({ status: 'fulfilled', value: true })
          expect(preparing.outcome()).toEqual({
            status: 'fulfilled',
            value: { ok: false, code: 'EXIT_OWNER_DISPOSED' },
          })
          expect(saveManagerMock.saveSortSetting.mock.calls.length - saveCallBaseline).toBe(1)
          expect(workspace.sqliteSavePageResources).not.toHaveBeenCalled()
        } finally {
          if (!gate.isSettled()) gate.resolve(false)
          await drainSortOperations(observations)
        }
      })
    } finally {
      saveManagerMock.saveSortSetting.mockImplementation(originalSaveSortSetting)
    }
  })
})
