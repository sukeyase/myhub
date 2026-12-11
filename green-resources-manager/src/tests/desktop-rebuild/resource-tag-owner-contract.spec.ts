import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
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
import FilterSidebar from '../../components/FilterSidebar.vue'
import ResourceFilterSummary from '../../components/resource-library/ResourceFilterSummary.vue'
import {
  createResourceFilterPresentation,
  type ResourceFilterPresentation,
} from '../../components/resource-library/resourceFilterPresentation'
import type { PageConfig } from '../../configs/pages/PageConfigLoader'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'

const saveManagerMock = vi.hoisted(() => {
  const workspaceLayouts = new Map<string, Record<string, unknown>>()
  const getWorkspaceLayout = vi.fn(async (key: string) => workspaceLayouts.get(key) ?? null)
  const saveWorkspaceLayout = vi.fn(async (key: string, patch: Record<string, unknown>) => {
    workspaceLayouts.set(key, { ...(workspaceLayouts.get(key) ?? {}), ...patch })
    return true
  })
  const getSortSetting = vi.fn(async () => null)
  const saveSortSetting = vi.fn(async () => true)
  const getLayoutSetting = vi.fn(async () => 100)
  const saveLayoutSetting = vi.fn(async () => undefined)
  const loadSettings = vi.fn(async () => ({ recommendations: { enabled: true } }))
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

vi.mock('../../utils/SaveManager', () => ({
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

interface FilterItem {
  name: string
  count: number
}

interface FilterGroup {
  key: string
  title: string
  items: FilterItem[]
  selected: string[] | null
  excluded: string[] | null
}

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

interface SyntheticGameRow extends Record<string, unknown> {
  id: string
  pageId: string
  resourceType: string
  name: string
  resourcePath: string
  parentFolderId: string | null
  tags: string[]
  developers: string[]
}

interface WorkspaceOptions {
  pageData?: SyntheticGameRow[]
  scopedResources?: SyntheticGameRow[]
  startRoute?: 'games' | 'folder-window'
}

interface OwnedFixture {
  root: HTMLDivElement
  previousElectronApi: PropertyDescriptor | undefined
  installedElectronApi: PropertyDescriptor | undefined
  previousPinia: Pinia | undefined
  previousLanguage: string
  previousAppLanguage: StorageSnapshot
  previousHtmlLang: AttributeSnapshot
  previousFeedback: StorageSnapshot
  wrapper?: VueWrapper
  app?: App
  router?: Router
  history?: RouterHistory
  presentations: Set<ResourceFilterPresentation>
  settleHeldPromises: Array<() => void>
  pendingPromises: Promise<unknown>[]
  released: boolean
}

interface Workspace extends ApiSeed {
  fixture: OwnedFixture
  wrapper: VueWrapper
}

interface ApiSeed {
  api: Record<string, unknown>
  getRecommendationCallCount(): number
}

const OWNED_FIXTURES = new Set<OwnedFixture>()
let beforeEachLanguage: LanguageSnapshot | undefined
let GenericResourceViewComponent: Component | undefined
let resetWorkspacePanelSession: (() => void) | undefined
let resetBatchImportCoordinator: (() => void) | undefined

const SORT_OPTIONS: PageConfig['sortOptions'] = [
  { id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' },
  { id: 'name-desc', label: '名称降序', field: 'name', order: 'desc' },
]

const PAGE_CONFIG: PageConfig = {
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
      { type: 'search', action: 'filterBySearch', placeholder: '搜索资源' },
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
    {
      key: 'developers',
      title: '开发商筛选',
      filterType: 'resourceField',
      params: { resource: 'game', field: 'developers' },
      isArray: true,
    },
  ],
}

const DEFAULT_ROWS: SyntheticGameRow[] = [
  gameRow('game-alpha', 'Asset Alpha', ['Campus', 'RPG'], ['Studio One']),
  gameRow('game-beta', 'Asset Beta', ['Campus'], ['Studio Two']),
  gameRow('game-gamma', 'Asset Gamma', ['Mystery', 'RPG'], ['Studio One']),
  gameRow('game-delta', 'Asset Delta', ['Campus', 'Mystery'], ['Studio One']),
]

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: { name: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

const FunLoadingStub = defineComponent({
  name: 'FunLoading',
  template: '<span aria-hidden="true" />',
})

const WorkspaceSlotHost = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  inheritAttrs: false,
  emits: ['update:rightOpen'],
  setup(_props, { slots, emit }) {
    return () => h('div', { class: 'resource-tag-owner-workspace' }, [
      h('header', slots.header?.()),
      h('aside', { 'data-workspace-panel': 'left' }, slots.left?.()),
      h('main', { 'data-workspace-panel': 'main' }, slots.main?.()),
      h(
        'aside',
        { 'data-workspace-panel': 'right' },
        slots.right?.({ closePanel: () => emit('update:rightOpen', false) }),
      ),
    ])
  },
})

const LibraryPageFrameStub = defineComponent({
  name: 'LibraryPageFrame',
  setup(_props, { slots }) {
    return () => h('div', { class: 'resource-tag-owner-page-frame' }, [
      h('div', { 'data-page-slot': 'categories' }, slots.categories?.()),
      h('div', { 'data-page-slot': 'default' }, slots.default?.()),
    ])
  },
})

const COMPONENT_STUBS = {
  default: true,
  RouterView: false,
  GenericResourceView: false,
  AdaptiveWorkspaceShell: WorkspaceSlotHost,
  LibraryPageFrame: LibraryPageFrameStub,
  BaseView: false,
  GameToolbar: false,
  Toolbar: false,
  ResourceLibraryFolderTree: false,
  FilterSidebar: false,
  ResourceFilterSummary: false,
  ResourceContextPanel: false,
  RecommendationSection: false,
  ResourceLibraryCollection: false,
  ResourceCollectionGrid: false,
  ResourceListView: false,
  MediaCard: false,
  AppIcon: AppIconStub,
  FunLoading: FunLoadingStub,
}

function gameRow(
  id: string,
  name: string,
  tags: string[],
  developers: string[],
  parentFolderId: string | null = null,
): SyntheticGameRow {
  return {
    id,
    pageId: 'games',
    resourceType: 'game',
    name,
    description: '',
    resourcePath: 'synthetic-only/' + id + '.exe',
    parentFolderId,
    availability: 'available',
    tags,
    developers,
  }
}

function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return {
        success: true,
        data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }],
      }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: PAGE_CONFIG }
    }
    return { success: false, error: 'controlled resource-tag-owner fixture path' }
  }
}

function makeApi(options: WorkspaceOptions): ApiSeed {
  const pageData = options.pageData ?? DEFAULT_ROWS
  const scopedResources = options.scopedResources ?? pageData
  let recommendationCallCount = 0
  const api: Record<string, unknown> = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async (input: { folderId: string }) => ({
      ok: true,
      data: input.folderId === 'folder-window-scope' ? scopedResources : [],
    })),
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: pageData })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: false, size: 0 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => undefined),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    recommendQuery: vi.fn(async () => {
      recommendationCallCount += 1
      return { ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }
    }),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'synthetic-activity' } })),
    launchGame: vi.fn(async () => ({ ok: true })),
    launchGameWithLocale: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ ok: true })),
  }

  return {
    api,
    getRecommendationCallCount: () => recommendationCallCount,
  }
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
    previousElectronApi: Object.getOwnPropertyDescriptor(globalThis, 'electronAPI'),
    installedElectronApi: undefined,
    previousPinia: getActivePinia(),
    previousLanguage: getCurrentLanguage(),
    previousAppLanguage: captureStorageSnapshot('app-language'),
    previousHtmlLang: captureHtmlLang(),
    previousFeedback: captureStorageSnapshot('grm-recommendation-feedback'),
    presentations: new Set(),
    settleHeldPromises: [],
    pendingPromises: [],
    released: false,
  }
  fixture.root.dataset.testid = 'resource-tag-owner-owned-root'
  OWNED_FIXTURES.add(fixture)
  document.body.appendChild(fixture.root)
  window.localStorage.setItem('grm-recommendation-feedback', JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-resource-tag-owner-fixture',
  }))
  return fixture
}

function installElectronApi(fixture: OwnedFixture, api: Record<string, unknown>): void {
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

function testI18n() {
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

function attemptCleanup(label: string, action: () => void, errors: string[]): void {
  try {
    action()
  } catch (error) {
    errors.push(label + ': ' + (error instanceof Error ? error.message : String(error)))
  }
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
  const router = fixture.router
  if (router) {
    attemptCleanup('stop owned router history listening', () => {
      router.listening = false
    }, errors)
  }
  const history = fixture.history
  if (history) {
    attemptCleanup('destroy owned memory RouterHistory', () => history.destroy(), errors)
  }
  for (const settle of fixture.settleHeldPromises.splice(0)) {
    attemptCleanup('settle held external promise', settle, errors)
  }
  try {
    await Promise.allSettled(fixture.pendingPromises)
  } catch (error) {
    errors.push('drain owned external promises: ' + (error instanceof Error ? error.message : String(error)))
  }
  for (let flush = 0; flush < 2; flush += 1) {
    try {
      await flushPromises()
      await nextTick()
    } catch (error) {
      errors.push('flush owned Vue work: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  for (const presentation of fixture.presentations) {
    attemptCleanup('dispose owned filter presentation', () => presentation.dispose(), errors)
  }
  attemptCleanup('restore fixture-owned electronAPI descriptor', () => restoreElectronApi(fixture), errors)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), errors)
  attemptCleanup('restore fixture-owned feedback storage', () => {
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
  if (errors.length > 0) throw new Error('Owned resource-tag fixture cleanup failed:\n' + errors.join('\n'))
}

function makeResourceRoute(folderWindowScope?: { folderId: string; pageId: string }): Component {
  const view = GenericResourceViewComponent
  if (!view) throw new Error('GenericResourceView has not been initialized')
  return defineComponent({
    name: folderWindowScope ? 'ResourceTagOwnerFolderWindowRoute' : 'ResourceTagOwnerGamesRoute',
    setup() {
      return () => h(view, {
        pageConfig: PAGE_CONFIG,
        resourceType: 'Game',
        folderWindowScope: folderWindowScope ?? null,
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

async function mountWorkspace(
  fixture: OwnedFixture,
  options: WorkspaceOptions = {},
): Promise<Workspace> {
  const seed = makeApi(options)
  installElectronApi(fixture, seed.api)
  const history = createMemoryHistory()
  fixture.history = history
  const router = createRouter({
    history,
    routes: [
      { path: '/games', name: 'games', component: makeResourceRoute() },
      {
        path: '/games/folder-window',
        name: 'folder-window',
        component: makeResourceRoute({ folderId: 'folder-window-scope', pageId: 'games' }),
      },
    ],
  })
  fixture.router = router
  const startRoute = options.startRoute ?? 'games'
  await router.push({ name: startRoute })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = await mountOwned(fixture, RouterView, [router, pinia, testI18n()])
  await flushOwnedWork()
  return { ...seed, fixture, wrapper }
}

async function withOwnedFixture(
  run: (fixture: OwnedFixture) => Promise<void>,
): Promise<void> {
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
      'Primary resource-tag assertion failed: '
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

function tagFilters(): FilterGroup[] {
  return [{
    key: 'tags',
    title: '标签筛选',
    items: [{ name: 'Visible Tag', count: 2 }],
    selected: ['Removed Tag'],
    excluded: [],
  }]
}

function mountPresentation(fixture: OwnedFixture): ResourceFilterPresentation {
  const presentation = createResourceFilterPresentation({
    isDisguiseModeEnabled: () => false,
    initialScopeKey: 'games',
  })
  fixture.presentations.add(presentation)
  return presentation
}

function findUniqueButtonByLabel(wrapper: VueWrapper | DOMWrapper<Element>, label: string) {
  const matches = wrapper.findAll('button').filter((button) => button.attributes('aria-label') === label)
  expect(matches, 'public button with aria-label ' + label).toHaveLength(1)
  const button = matches[0]
  if (!button) throw new Error('Expected a public button labelled ' + label)
  return button
}

function findSummaryButton(workspace: Workspace, label: string) {
  const summary = workspace.wrapper.find('.resource-filter-summary')
  if (!summary.exists()) throw new Error('Expected the public central ResourceFilterSummary')
  return findUniqueButtonByLabel(summary, label)
}

function resourceCardNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.media-card .media-title, .media-card .media-editorial-title').map((title) => title.text().trim())
}

async function expectResourceCardNames(workspace: Workspace, names: string[]): Promise<void> {
  await vi.waitFor(async () => {
    await flushOwnedWork()
    expect(resourceCardNames(workspace.wrapper)).toEqual(names)
  })
}

beforeAll(async () => {
  const previousElectronApi = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  if (previousElectronApi && previousElectronApi.configurable === false) {
    throw new Error('Cannot install the page-config bootstrap electronAPI descriptor')
  }
  const bootstrapApi = { readJsonFile: vi.fn(makeReadJsonFile()) }
  Object.defineProperty(globalThis, 'electronAPI', {
    configurable: true,
    writable: true,
    value: bootstrapApi,
  })
  let primaryError: unknown
  let failed = false
  try {
    const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    const batchImport = await import('../../composables/useBatchImportCoordinator')
    resetBatchImportCoordinator = batchImport.__resetCoordinatorForTest
    resetBatchImportCoordinator()
    const { default: view } = await import('../../components/MyhubResourceView.vue')
    GenericResourceViewComponent = view
    const workspacePanels = await import('../../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
  } catch (error) {
    failed = true
    primaryError = error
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
  if (failed && restoreError !== undefined) {
    const combined = new Error(
      'Resource-tag suite initialization failed: '
      + (primaryError instanceof Error ? primaryError.message : String(primaryError))
      + '\nBootstrap descriptor restoration failed: '
      + (restoreError instanceof Error ? restoreError.message : String(restoreError)),
    )
    Object.defineProperties(combined, {
      primaryError: { value: primaryError },
      cleanupError: { value: restoreError },
    })
    throw combined
  }
  if (failed) throw primaryError
  if (restoreError !== undefined) throw restoreError
})

beforeEach(() => {
  beforeEachLanguage = captureLanguage()
  saveManagerMock.reset()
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
      errors.push('release remaining fixture: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  attemptCleanup('reset workspace panel session', () => resetWorkspacePanelSession?.(), errors)
  attemptCleanup('reset batch-import coordinator', () => resetBatchImportCoordinator?.(), errors)
  attemptCleanup('reset SaveManager mocks', () => saveManagerMock.reset(), errors)
  attemptCleanup('restore test spies and mocks', () => vi.restoreAllMocks(), errors)
  const snapshot = beforeEachLanguage
  if (snapshot) {
    attemptCleanup('restore prior locale', () => setLanguage(snapshot.locale), errors)
    attemptCleanup('restore app-language key', () => {
      restoreStorageSnapshot('app-language', snapshot.appLanguage)
    }, errors)
    attemptCleanup('restore html lang attribute', () => restoreHtmlLang(snapshot.htmlLang), errors)
  }
  beforeEachLanguage = undefined
  if (errors.length > 0) throw new Error(errors.join('\n'))
})

describe('resource Tag owner: real GenericResourceView public DOM contract', () => {
  it('keeps the folder tree and advanced filters while rendering Tag candidates only in the central summary', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await vi.waitFor(async () => {
        await flushOwnedWork()
        expect(workspace.wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(3)
      })

      expect(workspace.wrapper.find('.resource-library-folder-tree').exists()).toBe(true)
      expect(workspace.wrapper.find('.more-filter-groups').exists()).toBe(true)
      expect(workspace.wrapper.findAll('.more-filter-groups .filter-section h3')
        .map((heading) => heading.text())).toContain('开发商筛选')
      expect(workspace.wrapper.find('.filter-sidebar .tag-filter-section').exists()).toBe(false)
    })
  })

  it('applies a central include Tag to the real resource-card results', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await vi.waitFor(async () => {
        await flushOwnedWork()
        expect(workspace.wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(3)
      })

      await findSummaryButton(workspace, '包含 Campus').trigger('click')
      await expectResourceCardNames(workspace, ['Asset Alpha', 'Asset Beta', 'Asset Delta'])
    })
  })

  it('applies a central exclude Tag to the real resource-card results', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await vi.waitFor(async () => {
        await flushOwnedWork()
        expect(workspace.wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(3)
      })

      await findSummaryButton(workspace, '排除 Campus').trigger('click')
      await expectResourceCardNames(workspace, ['Asset Gamma'])
    })
  })

  it('clears only Tag conditions and retains the developer filter, search query, sort, and resulting cards', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture)
      await vi.waitFor(async () => {
        await flushOwnedWork()
        expect(resourceCardNames(workspace.wrapper)).toHaveLength(4)
      })

      const moreFilters = workspace.wrapper.find('.more-filter-groups')
      if (!moreFilters.exists()) throw new Error('Expected the public advanced-filter group')
      if (!moreFilters.attributes('open')) await moreFilters.find('summary').trigger('click')
      await findUniqueButtonByLabel(workspace.wrapper, '包含 Studio One').trigger('click')

      const search = workspace.wrapper.find<HTMLInputElement>('.grm-desktop-toolbar__search-input')
      const sort = workspace.wrapper.find<HTMLSelectElement>('select.grm-desktop-toolbar__sort')
      expect(search.exists()).toBe(true)
      expect(sort.exists()).toBe(true)
      await search.setValue('Asset')
      await sort.setValue('name-desc')
      await flushOwnedWork()
      await findSummaryButton(workspace, '包含 Campus').trigger('click')
      await expectResourceCardNames(workspace, ['Asset Delta', 'Asset Alpha'])

      const clearTags = workspace.wrapper.find('[data-testid="filter-summary-clear-tags"]')
      expect(clearTags.exists()).toBe(true)
      await clearTags.trigger('click')
      await expectResourceCardNames(workspace, ['Asset Gamma', 'Asset Delta', 'Asset Alpha'])

      expect(search.element.value).toBe('Asset')
      expect(sort.element.value).toBe('name-desc')
      expect(workspace.wrapper.find('[data-testid="filter-summary-clear-tags"]').exists()).toBe(false)
      expect(workspace.wrapper.find('.resource-filter-summary__condition').text()).toContain('Studio One')
    })
  })

  it('resets all active groups through GenericResourceView while retaining the independent search and sort', async () => {
    await withOwnedFixture(async (fixture) => {
      const workspace = await mountWorkspace(fixture, {
        pageData: [...DEFAULT_ROWS, gameRow('game-other', 'Unrelated', ['RPG'], ['Studio One'])],
      })
      await expectResourceCardNames(workspace, ['Asset Alpha', 'Asset Beta', 'Asset Delta', 'Asset Gamma', 'Unrelated'])

      const search = workspace.wrapper.get<HTMLInputElement>('.grm-desktop-toolbar__search-input')
      const sort = workspace.wrapper.get<HTMLSelectElement>('select.grm-desktop-toolbar__sort')
      await search.setValue('Asset')
      await sort.setValue('name-desc')
      await expectResourceCardNames(workspace, ['Asset Gamma', 'Asset Delta', 'Asset Beta', 'Asset Alpha'])

      workspace.wrapper.get<HTMLDetailsElement>('.more-filter-groups').element.open = true
      await findUniqueButtonByLabel(workspace.wrapper, '包含 Studio One').trigger('click')
      const tagToggle = workspace.wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]')
      await tagToggle.trigger('click')
      await findSummaryButton(workspace, '包含 RPG').trigger('click')
      await findSummaryButton(workspace, '排除 Mystery').trigger('click')
      await expectResourceCardNames(workspace, ['Asset Alpha'])

      const reset = workspace.wrapper.get<HTMLButtonElement>('[data-testid="filter-summary-reset-active"]')
      reset.element.focus()
      reset.element.click()
      await expectResourceCardNames(workspace, ['Asset Gamma', 'Asset Delta', 'Asset Beta', 'Asset Alpha'])

      expect(search.element.value).toBe('Asset')
      expect(sort.element.value).toBe('name-desc')
      expect(workspace.wrapper.findAll('.resource-filter-summary__condition')).toHaveLength(0)
      expect(findSummaryButton(workspace, '包含 RPG').attributes('aria-pressed')).toBe('false')
      expect(findSummaryButton(workspace, '排除 Mystery').attributes('aria-pressed')).toBe('false')
      expect(findUniqueButtonByLabel(workspace.wrapper, '包含 Studio One').attributes('aria-pressed')).toBe('false')
      expect(tagToggle.attributes('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(tagToggle.element)
    })
  })

  it('keeps a selected condition removable when its candidate is absent from current Tag items', async () => {
    await withOwnedFixture(async (fixture) => {
      const presentation = mountPresentation(fixture)
      const wrapper = await mountOwned(fixture, ResourceFilterSummary, [], {
        filters: tagFilters(),
        scopeKey: 'games',
        presentation,
        showTagOptions: true,
      })

      expect(wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(1)
      expect(wrapper.text()).toContain('Removed Tag')
      const remove = wrapper.find('[data-testid="filter-summary-remove-tags-include-0"]')
      expect(remove.exists()).toBe(true)
      await remove.trigger('click')
      expect(wrapper.emitted('filter-select')).toEqual([[
        { filterKey: 'tags', itemName: 'Removed Tag' },
      ]])
    })
  })

  it('keeps the central Tag summary in FolderWindow without adding recommendation content', async () => {
    await withOwnedFixture(async (fixture) => {
      const folderRows = DEFAULT_ROWS.map((row) => ({
        ...row,
        parentFolderId: 'folder-window-scope',
      }))
      const workspace = await mountWorkspace(fixture, {
        pageData: [],
        scopedResources: folderRows,
        startRoute: 'folder-window',
      })
      await vi.waitFor(async () => {
        await flushOwnedWork()
        expect(workspace.wrapper.findAll('.resource-filter-summary__tag-option')).toHaveLength(3)
      })

      expect(workspace.wrapper.find('.resource-filter-summary').exists()).toBe(true)
      expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(0)
      expect(workspace.getRecommendationCallCount()).toBe(0)
    })
  })

  it('keeps standalone FilterSidebar Tag candidates enabled when its new presentation prop is omitted', async () => {
    await withOwnedFixture(async (fixture) => {
      const presentation = mountPresentation(fixture)
      const wrapper = await mountOwned(fixture, FilterSidebar, [], {
        filters: tagFilters(),
        scopeKey: 'games',
        scopeLabel: '游戏',
        presentation,
      })

      expect(wrapper.find('.tag-filter-section').exists()).toBe(true)
      expect(wrapper.findAll('.tag-filter-section .filter-item-row')).toHaveLength(1)
    })
  })
})
