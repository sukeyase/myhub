import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import {
  defineComponent,
  h,
  nextTick,
  type App,
  type Component,
  type ComponentPublicInstance,
  type Plugin,
} from 'vue'
import type {
  RecommendationContext,
  RecommendationHit,
  RecommendationQueryInput,
  RecommendationResult,
} from '../../types/recommendation'
import type {
  WorkspaceLayoutPatch,
  WorkspaceLayoutPreference,
} from '../../utils/SaveManager'
import MyhubResourceView from '../../components/MyhubResourceView.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'

const panelMemory = vi.hoisted(() => {
  const storage = new Map<string, WorkspaceLayoutPreference>()
  let recommendationsEnabled = true
  const load = vi.fn(async (surfaceKey: string): Promise<WorkspaceLayoutPreference | null> => {
    const saved = storage.get(surfaceKey)
    return saved === undefined ? null : { ...saved }
  })
  const save = vi.fn(async (
    surfaceKey: string,
    patch: WorkspaceLayoutPatch,
  ): Promise<boolean> => {
    storage.set(surfaceKey, { ...(storage.get(surfaceKey) ?? {}), ...patch })
    return true
  })
  const getSortSetting = vi.fn(async () => null)
  const saveSortSetting = vi.fn(async () => true)
  const loadSettings = vi.fn(async () => ({
    recommendations: { enabled: recommendationsEnabled },
  }))

  function reset(): void {
    storage.clear()
    recommendationsEnabled = true
    load.mockClear()
    save.mockClear()
    getSortSetting.mockClear()
    saveSortSetting.mockClear()
    loadSettings.mockClear()
  }

  return {
    storage,
    load,
    save,
    getSortSetting,
    saveSortSetting,
    loadSettings,
    setRecommendationsEnabled(enabled: boolean): void {
      recommendationsEnabled = enabled
    },
    reset,
  }
})

vi.mock('../../utils/SaveManager', () => ({
  default: {
    dataDirectory: '',
    getWorkspaceLayout: panelMemory.load,
    saveWorkspaceLayout: panelMemory.save,
    getSortSetting: panelMemory.getSortSetting,
    saveSortSetting: panelMemory.saveSortSetting,
    loadSettings: panelMemory.loadSettings,
  },
}))

const FEEDBACK_KEY = 'grm-recommendation-feedback'
const OWNED_FIXTURES = new Set<OwnedFixture>()
let beforeEachLanguageSnapshot: LanguageEnvironmentSnapshot | undefined
const GAME_PAGE_CONFIG: Record<string, unknown> = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [], addButtonText: '添加' },
}
const IMAGE_PAGE_CONFIG: Record<string, unknown> = {
  ...GAME_PAGE_CONFIG,
  id: 'images',
  name: '漫画',
  settingsKey: 'images',
  resourceTypes: ['Image', 'Manga'],
  type: 'Image',
}
const PAGE_CONFIGS = new Map<string, Record<string, unknown>>([
  ['games', GAME_PAGE_CONFIG],
  ['images', IMAGE_PAGE_CONFIG],
])

interface StorageSnapshot {
  existed: boolean
  value: string | null
}

interface AttributeSnapshot {
  existed: boolean
  value: string | null
}

interface LanguageEnvironmentSnapshot {
  locale: string
  appLanguage: StorageSnapshot
  htmlLang: AttributeSnapshot
}

interface OwnedFixture {
  root: HTMLDivElement
  app?: App
  wrapper?: VueWrapper
  history?: ReturnType<typeof createMemoryHistory>
  previousPinia: Pinia | undefined
  previousElectronApi: PropertyDescriptor | undefined
  previousLanguage: string
  previousAppLanguage: StorageSnapshot
  previousHtmlLang: AttributeSnapshot
  previousFeedback: string | null
  heldPromiseReleases: Array<() => void>
  resetPanelSession?: () => void
  restoreViewport?: () => void
  resetBatchImport?: () => void
  released: boolean
}

type QueryHandler = (
  input: RecommendationQueryInput,
) => RecommendationResult | Promise<RecommendationResult>

interface WorkspaceOptions {
  pageData?: Record<string, unknown>[]
  pageDataByPageId?: Record<string, Record<string, unknown>[]>
  folders?: Record<string, unknown>[]
  childFoldersByParent?: Record<string, Record<string, unknown>[]>
  folderResourcesById?: Record<string, Record<string, unknown>[]>
  scopedResources?: Record<string, unknown>[]
  resourceHitsById?: Record<string, RecommendationHit[]>
  folderHitsById?: Record<string, RecommendationHit[]>
  onRecommendQuery?: QueryHandler
  initialRightPreference?: boolean
  viewportWidth?: number
  startRoute?: 'games' | 'images' | 'folder-window'
}

interface ApiSeed {
  api: Record<string, unknown>
  recommendationCalls: RecommendationQueryInput[]
  activityCalls: Array<Record<string, unknown>>
  launchCalls: string[]
}

interface MountedWorkspace extends ApiSeed {
  fixture: OwnedFixture
  wrapper: VueWrapper
  router: Router
}

let GenericResourceViewComponent: Component | null = null
let resetWorkspacePanelSession: (() => void) | null = null
let resetBatchImportCoordinator: (() => void) | null = null

function captureAppPlugin(fixture: OwnedFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
    },
  }
}

interface LifecycleFaultObservation {
  hookCalls: number
  errorHandlerCalls: number
  beforeUnmountCalls: number
}

function makeLifecycleFaultPlugin(
  hookName: 'mounted' | 'beforeUnmount',
): { plugin: Plugin; fault: Error; observation: LifecycleFaultObservation } {
  const fault = new Error('Synthetic GenericResourceView ' + hookName + ' lifecycle failure')
  const observation: LifecycleFaultObservation = {
    hookCalls: 0,
    errorHandlerCalls: 0,
    beforeUnmountCalls: 0,
  }
  let hasThrown = false

  const targetRoot = (instance: ComponentPublicInstance): boolean => (
    instance.$options.name === 'MyhubResourceView'
  )
  const faultHook = function (this: ComponentPublicInstance): void {
    if (!targetRoot(this)) return
    observation.hookCalls += 1
    if (hasThrown) return
    hasThrown = true
    throw fault
  }
  const countFallbackUnmount = function (this: ComponentPublicInstance): void {
    if (targetRoot(this)) observation.beforeUnmountCalls += 1
  }

  return {
    fault,
    observation,
    plugin: {
      install(app: App) {
        app.config.errorHandler = (error) => {
          if (error !== fault) throw error
          observation.errorHandlerCalls += 1
          // VTU rethrows recorded mount errors after app.mount returns; let Vue finish its lifecycle reset first.
          if (hookName === 'beforeUnmount' && observation.errorHandlerCalls === 1) throw error
        }
        app.mixin(hookName === 'mounted'
          ? { mounted: faultHook, beforeUnmount: countFallbackUnmount }
          : { beforeUnmount: faultHook })
      },
    },
  }
}

function makeReadJsonFile() {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return {
        success: true,
        data: [
          { fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false },
          { fileName: 'ImagePage.json', order: 2, isDefault: true, isHidden: false },
        ],
      }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: GAME_PAGE_CONFIG }
    }
    if (filePath === 'configs/pages/ImagePage.json') {
      return { success: true, data: IMAGE_PAGE_CONFIG }
    }
    return { success: false, error: 'controlled fixture path' }
  }
}

function folderRow(id: string, parentFolderId: string | null = null): Record<string, unknown> {
  return {
    id,
    pageId: 'games',
    resourceType: 'games',
    name: 'Folder ' + id,
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId,
    createdAt: 'synthetic-created',
    updatedAt: 'synthetic-updated',
  }
}

function gameRow(id: string, name: string): Record<string, unknown> {
  return {
    id,
    name,
    resourceType: 'game',
    resourcePath: 'synthetic-only/' + id + '.exe',
    parentFolderId: null,
    availability: 'available',
    tags: [],
    isFavorite: false,
  }
}

function resourceHit(resourceId: string, name: string): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::' + resourceId,
    pageId: 'games',
    name,
    tags: ['RPG'],
    score: 0.9,
    reasons: [],
    availability: 'available',
    resourceType: 'games',
    resourceId,
    reference: { resourceId, resourceType: 'games', pageId: 'games' },
    resourcePayload: { resourcePath: 'synthetic-only/' + resourceId + '.exe' },
    matchedTagCanonicals: ['rpg'],
  }
}

function successfulResult(hits: RecommendationHit[] = []): RecommendationResult {
  return {
    ok: true,
    data: { hits, total: hits.length, disabled: false, warnings: [] },
  }
}

function emptyFeedbackStore(): string {
  return JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-fixture',
  })
}

function makeApi(options: WorkspaceOptions): ApiSeed {
  const recommendationCalls: RecommendationQueryInput[] = []
  const activityCalls: Array<Record<string, unknown>> = []
  const launchCalls: string[] = []
  const pages = options.pageDataByPageId ?? { games: options.pageData ?? [] }
  const foldersByPage: Record<string, Record<string, unknown>[]> = {
    games: options.folders ?? [],
  }

  const recommendQuery = vi.fn((input: RecommendationQueryInput): Promise<RecommendationResult> => {
    recommendationCalls.push(input)
    if (options.onRecommendQuery) return Promise.resolve(options.onRecommendQuery(input))
    if (input.context.kind === 'folder') {
      return Promise.resolve(successfulResult(options.folderHitsById?.[input.context.folderId] ?? []))
    }
    if (input.context.kind === 'resource') {
      return Promise.resolve(successfulResult(options.resourceHitsById?.[input.context.resourceId] ?? []))
    }
    return Promise.resolve(successfulResult())
  })
  const activityAdd = vi.fn(async (input: Record<string, unknown>) => {
    activityCalls.push(input)
    return { ok: true, data: { id: 'synthetic-activity' } }
  })
  const launchGame = vi.fn(async () => {
    launchCalls.push('launchGame')
    return { ok: true }
  })
  const launchGameWithLocale = vi.fn(async () => {
    launchCalls.push('launchGameWithLocale')
    return { ok: true }
  })
  const openExternal = vi.fn(async () => {
    launchCalls.push('openExternal')
    return { ok: true }
  })

  const api: Record<string, unknown> = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async (input: { pageId?: string }) => ({
      ok: true,
      data: foldersByPage[input?.pageId ?? 'games'] ?? [],
    })),
    folderChildren: vi.fn(async (input: { folderId: string }) => ({
      ok: true,
      data: options.folderResourcesById?.[input.folderId]
        ?? (input.folderId === 'folder-window-scope' ? options.scopedResources ?? [] : []),
    })),
    folderTreeChildren: vi.fn(async (input: { parentFolderId: string; pageId?: string }) => ({
      ok: true,
      data: options.childFoldersByParent?.[input.parentFolderId] ?? [],
    })),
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
    sqliteGetPageData: vi.fn(async (pageId?: string) => ({
      ok: true,
      data: pages[pageId ?? 'games'] ?? [],
    })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: false })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: false, size: 0 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => undefined),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    recommendQuery,
    activityAdd,
    launchGame,
    launchGameWithLocale,
    openExternal,
  }

  return { api, recommendationCalls, activityCalls, launchCalls }
}

function installElectronApi(fixture: OwnedFixture, api: Record<string, unknown>): void {
  const currentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  assertElectronApiDescriptorReplaceable(currentDescriptor)
  if (!samePropertyDescriptor(currentDescriptor, fixture.previousElectronApi)) {
    throw new Error('electronAPI changed after the owned fixture captured its descriptor')
  }
  Object.defineProperty(globalThis, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
}

function assertElectronApiDescriptorReplaceable(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor && descriptor.configurable === false) {
    throw new Error('Cannot replace electronAPI: its existing property descriptor is non-configurable')
  }
}

function samePropertyDescriptor(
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

function restoreElectronApiDescriptor(descriptor: PropertyDescriptor | undefined): void {
  const currentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  assertElectronApiDescriptorReplaceable(currentDescriptor)
  if (descriptor) Object.defineProperty(globalThis, 'electronAPI', descriptor)
  else if (currentDescriptor && !Reflect.deleteProperty(globalThis, 'electronAPI')) {
    throw new Error('Could not remove the owned electronAPI property')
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

function captureHtmlLangSnapshot(): AttributeSnapshot {
  const existed = document.documentElement.hasAttribute('lang')
  return {
    existed,
    value: existed ? document.documentElement.getAttribute('lang') : null,
  }
}

function restoreHtmlLangSnapshot(snapshot: AttributeSnapshot): void {
  if (snapshot.existed) document.documentElement.setAttribute('lang', snapshot.value ?? '')
  else document.documentElement.removeAttribute('lang')
}

function captureLanguageEnvironment(): LanguageEnvironmentSnapshot {
  return {
    locale: getCurrentLanguage(),
    appLanguage: captureStorageSnapshot('app-language'),
    htmlLang: captureHtmlLangSnapshot(),
  }
}

function attemptCleanup(label: string, action: () => void, failures: string[]): void {
  try {
    action()
  } catch (error) {
    failures.push(label + ': ' + describeError(error))
  }
}

async function attemptAsyncCleanup(
  label: string,
  action: () => Promise<unknown>,
  failures: string[],
): Promise<void> {
  try {
    await action()
  } catch (error) {
    failures.push(label + ': ' + describeError(error))
  }
}

function ownFixture(): OwnedFixture {
  const root = document.createElement('div')
  root.dataset.testid = 'folder-right-context-owned-root'

  const fixture: OwnedFixture = {
    root,
    previousPinia: getActivePinia(),
    previousElectronApi: Object.getOwnPropertyDescriptor(globalThis, 'electronAPI'),
    previousLanguage: getCurrentLanguage(),
    previousAppLanguage: captureStorageSnapshot('app-language'),
    previousHtmlLang: captureHtmlLangSnapshot(),
    previousFeedback: window.localStorage.getItem(FEEDBACK_KEY),
    heldPromiseReleases: [],
    released: false,
  }
  OWNED_FIXTURES.add(fixture)
  return fixture
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function releaseFixture(fixture: OwnedFixture): Promise<void> {
  if (fixture.released) return
  fixture.released = true
  const failures: string[] = []
  let wrapperUnmountFailed = false
  if (fixture.wrapper) {
    try {
      fixture.wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      failures.push('unmount owned Vue wrapper: ' + describeError(error))
    }
  }
  if ((!fixture.wrapper || wrapperUnmountFailed) && fixture.app) {
    attemptCleanup('fallback unmount captured public Vue app', () => fixture.app?.unmount(), failures)
  }
  for (const release of fixture.heldPromiseReleases.splice(0)) {
    attemptCleanup('release owned deferred response', release, failures)
  }
  await attemptAsyncCleanup('flush owned Vue work', flushPromises, failures)
  await attemptAsyncCleanup('advance owned Vue tick', nextTick, failures)
  await attemptAsyncCleanup('flush remaining owned Vue work', flushPromises, failures)
  attemptCleanup('restore owned viewport width', () => fixture.restoreViewport?.(), failures)
  attemptCleanup('destroy owned memory history', () => fixture.history?.destroy(), failures)
  attemptCleanup('reset owned workspace panel session', () => fixture.resetPanelSession?.(), failures)
  attemptCleanup('reset owned batch import coordinator', () => fixture.resetBatchImport?.(), failures)
  attemptCleanup('reset owned recommendation mock state', () => panelMemory.reset(), failures)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), failures)
  attemptCleanup(
    'restore electronAPI descriptor',
    () => restoreElectronApiDescriptor(fixture.previousElectronApi),
    failures,
  )
  attemptCleanup('restore recommendation feedback storage', () => {
    if (fixture.previousFeedback === null) window.localStorage.removeItem(FEEDBACK_KEY)
    else window.localStorage.setItem(FEEDBACK_KEY, fixture.previousFeedback)
  }, failures)
  attemptCleanup('restore locale', () => setLanguage(fixture.previousLanguage), failures)
  attemptCleanup(
    'restore app-language storage presence and value',
    () => restoreStorageSnapshot('app-language', fixture.previousAppLanguage),
    failures,
  )
  attemptCleanup(
    'restore html lang attribute presence and value',
    () => restoreHtmlLangSnapshot(fixture.previousHtmlLang),
    failures,
  )
  attemptCleanup('remove owned mount root', () => {
    if (fixture.root.parentElement === document.body) document.body.removeChild(fixture.root)
    else if (fixture.root.isConnected) throw new Error('Owned root moved outside document.body')
  }, failures)
  OWNED_FIXTURES.delete(fixture)
  if (failures.length > 0) throw new Error(failures.join('\n'))
}

function makeDeferred<T>(fallback: T): {
  promise: Promise<T>
  resolve: (value: T) => void
  release: () => void
} {
  let settle: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    settle(value)
  }
  return { promise, resolve, release: () => resolve(fallback) }
}

function testI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': i18n.global.getLocaleMessage('zh-CN') },
  })
}

const DetailPanelStub = defineComponent({
  name: 'DetailPanel',
  props: {
    visible: { type: Boolean, default: false },
    item: { type: Object, default: null },
    type: { type: String, default: '' },
    isRunning: { type: Boolean, default: false },
    onUpdateResource: { type: Function, default: undefined },
    onToggleFavorite: { type: Function, default: undefined },
  },
  emits: ['close', 'action', 'tag-click'],
  setup(props, { emit, slots }) {
    const itemField = (key: string): string => {
      const item = props.item as Record<string, unknown> | null
      if (!item) return ''
      const raw = item[key]
      if (typeof raw === 'object' && raw !== null && 'value' in raw) {
        return String(Reflect.get(raw, 'value'))
      }
      return raw == null ? '' : String(raw)
    }
    return () => h('section', {
      class: 'folder-right-context-detail',
      'data-resource-id': itemField('id'),
      'data-resource-name': itemField('name'),
    }, [
      h('button', {
        type: 'button',
        'data-testid': 'folder-right-context-detail-close',
        onClick: () => emit('close'),
      }, 'Close detail'),
      ...(slots.extra?.() ?? []),
    ])
  },
})

const ComponentStubs = {
  default: true,
  RouterView: false,
  GenericResourceView: false,
  AdaptiveWorkspaceShell: false,
  ResourceLibraryCollection: false,
  ResourceCollectionGrid: false,
  ResourceListView: false,
  ExpandableResourceFolderCard: false,
  FolderTreeChildren: false,
  RecommendationSection: false,
  RecommendationCard: false,
  ResourceContextPanel: false,
  ResourceLibraryContextContent: false,
  LibraryPageFrame: {
    name: 'LibraryPageFrame',
    template: '<div class="folder-right-context-frame"><slot name="categories" /><slot /></div>',
  },
  BaseView: {
    name: 'BaseView',
    template: '<div class="folder-right-context-base"><slot /></div>',
  },
  MediaCard: false,
  DetailPanel: DetailPanelStub,
  AppIcon: { name: 'AppIcon', template: '<span class="folder-right-context-icon" />' },
  AppPageHeader: { name: 'AppPageHeader', template: '<div />' },
  ResourceLibraryFolderTree: { name: 'ResourceLibraryFolderTree', template: '<div />' },
  FilterSidebar: { name: 'FilterSidebar', template: '<div />' },
  AvailabilityHint: { name: 'AvailabilityHint', template: '<div />' },
}

function makeResourceRoute(
  pageId: 'games' | 'images',
  resourceType: string,
  folderWindowScope?: { folderId: string; pageId: string },
): Component {
  if (GenericResourceViewComponent === null) {
    throw new Error('GenericResourceView has not been initialized')
  }
  const view = GenericResourceViewComponent
  const pageConfig = PAGE_CONFIGS.get(pageId)
  if (!pageConfig) throw new Error('Missing controlled page config for ' + pageId)
  return defineComponent({
    name: 'FolderRightContextRoute-' + pageId + (folderWindowScope ? '-window' : ''),
    inheritAttrs: false,
    setup() {
      return () => h(view, {
        pageConfig,
        resourceType,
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

async function waitForOwnedWork(assertion: () => void): Promise<void> {
  await vi.waitFor(async () => {
    await flushOwnedWork()
    assertion()
  })
}

async function mountWorkspace(
  fixture: OwnedFixture,
  options: WorkspaceOptions,
  additionalPlugins: Plugin[] = [],
): Promise<MountedWorkspace> {
  if (options.viewportWidth !== undefined) {
    const width = options.viewportWidth
    const widthSpy = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
    // Happy DOM's bound matchMedia can read its underlying window rather than
    // Vitest's proxied innerWidth. Control the shell's two breakpoints together.
    const nativeMatchMedia = window.matchMedia.bind(window)
    const mediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const media = nativeMatchMedia(query)
      if (query === '(max-width: 800px)' || query === '(max-width: 1100px)') {
        const breakpoint = query === '(max-width: 800px)' ? 800 : 1100
        Object.defineProperty(media, 'matches', { configurable: true, value: width <= breakpoint })
      }
      return media
    })
    fixture.restoreViewport = () => {
      mediaSpy.mockRestore()
      widthSpy.mockRestore()
    }
  }
  const seed = makeApi(options)
  installElectronApi(fixture, seed.api)
  if (options.initialRightPreference !== undefined) {
    panelMemory.storage.set('resource-library:categories', {
      rightOpen: options.initialRightPreference,
    })
  }

  const history = createMemoryHistory()
  fixture.history = history
  const router = createRouter({
    history,
    routes: [
      { path: '/games', name: 'games', component: makeResourceRoute('games', 'Game') },
      { path: '/images', name: 'images', component: makeResourceRoute('images', 'Image') },
      {
        path: '/games/folder-window',
        name: 'folder-window',
        component: makeResourceRoute('games', 'Game', {
          folderId: 'folder-window-scope',
          pageId: 'games',
        }),
      },
    ],
  })
  const startRoute = options.startRoute ?? 'games'
  await router.push({ name: startRoute })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(RouterView, {
    attachTo: fixture.root,
    global: {
      plugins: [router, pinia, testI18n(), captureAppPlugin(fixture), ...additionalPlugins],
      stubs: ComponentStubs,
    },
  })
  fixture.wrapper = wrapper
  await flushOwnedWork()
  if (options.viewportWidth === 1440) {
    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('desktop')
  }

  return {
    ...seed,
    fixture,
    wrapper,
    router,
  }
}

async function withWorkspace(
  options: WorkspaceOptions,
  run: (workspace: MountedWorkspace) => Promise<void>,
  heldPromiseReleases: Array<() => void> = [],
  additionalPlugins: Plugin[] = [],
): Promise<void> {
  const fixture = ownFixture()
  fixture.resetPanelSession = resetWorkspacePanelSession ?? undefined
  fixture.resetBatchImport = resetBatchImportCoordinator ?? undefined
  fixture.heldPromiseReleases.push(...heldPromiseReleases)
  let failed = false
  let primaryError: unknown
  try {
    window.localStorage.setItem(FEEDBACK_KEY, emptyFeedbackStore())
    document.body.appendChild(fixture.root)
    await run(await mountWorkspace(fixture, options, additionalPlugins))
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
      'Workspace assertion failed: ' + describeError(primaryError)
      + '\nFixture cleanup also failed: ' + describeError(cleanupError),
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

function requireElement(wrapper: VueWrapper, selector: string) {
  const element = wrapper.find(selector)
  if (!element.exists()) throw new Error('Expected public DOM element ' + selector)
  return element
}

function folderCard(wrapper: VueWrapper, name: string) {
  const card = wrapper.findAll('.folder-card').find((candidate) => candidate.attributes('aria-label') === name)
  if (!card) throw new Error('Expected public expandable folder card ' + name)
  return card
}

function rightPanel(wrapper: VueWrapper) {
  return wrapper.find('[data-workspace-panel="right"]')
}

function expectNoCentralRecommendations(wrapper: VueWrapper): void {
  expect(wrapper.findAll('.adaptive-workspace-shell__main .recommendation-section')).toHaveLength(0)
}

async function expandFolder(wrapper: VueWrapper, name: string): Promise<void> {
  await folderCard(wrapper, name).trigger('click')
  await flushOwnedWork()
}

async function waitForFolderQuery(workspace: MountedWorkspace, folderId: string): Promise<void> {
  await waitForOwnedWork(() => {
    expect(workspace.recommendationCalls.some((call) => (
      call.context.kind === 'folder' && call.context.folderId === folderId
    ))).toBe(true)
  })
  const call = [...workspace.recommendationCalls].reverse().find((candidate) => (
    candidate.context.kind === 'folder' && candidate.context.folderId === folderId
  ))
  expect(call?.context).toStrictEqual({ kind: 'folder', folderId, pageId: 'games' })
}

async function expectRightFolderHit(
  workspace: MountedWorkspace,
  folderId: string,
  title: string,
): Promise<void> {
  await waitForOwnedWork(() => {
    expect(rightPanel(workspace.wrapper).exists()).toBe(true)
    const right = rightPanel(workspace.wrapper)
    const titles = right.findAll('.recommendation-card .rc-title').map((element) => element.text())
    expect(titles).toContain(title)
    expect(right.findAll('.recommendation-section')).toHaveLength(1)
    expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(1)
    expectNoCentralRecommendations(workspace.wrapper)
  })
  await waitForFolderQuery(workspace, folderId)
}

async function expectRightOpen(wrapper: VueWrapper, open: boolean): Promise<void> {
  await waitForOwnedWork(() => {
    const toggle = requireElement(wrapper, '.adaptive-workspace-shell__toggle--right')
    expect(toggle.attributes('aria-expanded')).toBe(String(open))
    expect(rightPanel(wrapper).exists()).toBe(open)
  })
}

async function clickRightToggle(wrapper: VueWrapper): Promise<void> {
  await requireElement(wrapper, '.adaptive-workspace-shell__toggle--right').trigger('click')
  await flushOwnedWork()
}

function folderQueryIds(workspace: MountedWorkspace): string[] {
  return workspace.recommendationCalls
    .filter((call) => call.context.kind === 'folder')
    .map((call) => (call.context as Extract<RecommendationContext, { kind: 'folder' }>).folderId)
}

async function warmVueRendererOnce(): Promise<void> {
  const root = document.createElement('div')
  root.dataset.testid = 'folder-right-context-vue-warmup'
  let app: App | undefined
  let wrapper: VueWrapper | null = null
  let fakeClockAttempted = false
  let primaryFailed = false
  let primaryError: unknown
  const failures: string[] = []
  try {
    fakeClockAttempted = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    document.body.appendChild(root)
    const captureApp: Plugin = {
      install(installedApp: App) {
        app = installedApp
      },
    }
    wrapper = mount(defineComponent({
      name: 'FolderRightContextRendererWarmup',
      setup() {
        return () => h('div')
      },
    }), {
      attachTo: root,
      global: { plugins: [captureApp] },
    })
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
  } catch (error) {
    primaryFailed = true
    primaryError = error
  }

  let wrapperUnmountFailed = false
  if (wrapper) {
    try {
      wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      failures.push('unmount renderer warmup: ' + describeError(error))
    }
  }
  if ((!wrapper || wrapperUnmountFailed) && app) {
    attemptCleanup('fallback unmount captured warmup Vue app', () => app?.unmount(), failures)
  }
  await attemptAsyncCleanup('flush warmup Vue work', flushPromises, failures)
  await attemptAsyncCleanup('advance warmup Vue tick', nextTick, failures)
  attemptCleanup('remove owned warmup root', () => {
    if (root.parentElement === document.body) document.body.removeChild(root)
    else if (root.isConnected) throw new Error('Owned warmup root moved outside document.body')
  }, failures)
  if (fakeClockAttempted) {
    attemptCleanup('check warmup timers', () => {
      const timerCount = vi.getTimerCount()
      if (timerCount !== 0) throw new Error('Renderer warmup left timers: ' + timerCount)
    }, failures)
    attemptCleanup('restore real timers after warmup', () => vi.useRealTimers(), failures)
  }
  if (primaryFailed || failures.length > 0) {
    const messages = [
      ...(primaryFailed ? ['Primary warmup failure: ' + describeError(primaryError)] : []),
      ...failures,
    ]
    const combined = new Error(messages.join('\n'))
    Object.defineProperties(combined, {
      primaryError: { value: primaryError },
      cleanupErrors: { value: [...failures] },
    })
    throw combined
  }
}

beforeAll(async () => {
  const previousElectronApi = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  assertElectronApiDescriptorReplaceable(previousElectronApi)
  const bootstrapApi = { readJsonFile: vi.fn(makeReadJsonFile()) }
  let bootstrapInstalled = false
  let primaryFailed = false
  let primaryError: unknown
  const failures: string[] = []
  try {
    Object.defineProperty(globalThis, 'electronAPI', {
      configurable: true,
      writable: true,
      value: bootstrapApi,
    })
    bootstrapInstalled = true
    const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    const batchImport = await import('../../composables/useBatchImportCoordinator')
    resetBatchImportCoordinator = batchImport.__resetCoordinatorForTest
    resetBatchImportCoordinator()
    GenericResourceViewComponent = MyhubResourceView
    const workspacePanels = await import('../../composables/useWorkspacePanels')
    resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
    await warmVueRendererOnce()
  } catch (error) {
    primaryFailed = true
    primaryError = error
  }
  if (bootstrapInstalled) {
    attemptCleanup(
      'restore bootstrap electronAPI descriptor',
      () => restoreElectronApiDescriptor(previousElectronApi),
      failures,
    )
  }
  attemptCleanup(
    'reset workspace panel session after suite initialization',
    () => resetWorkspacePanelSession?.(),
    failures,
  )
  attemptCleanup(
    'reset batch import coordinator after suite initialization',
    () => resetBatchImportCoordinator?.(),
    failures,
  )
  attemptCleanup('reset recommendation fixture state after suite initialization', () => panelMemory.reset(), failures)
  attemptCleanup('restore real timers after suite initialization', () => vi.useRealTimers(), failures)
  if (primaryFailed || failures.length > 0) {
    const messages = [
      ...(primaryFailed ? ['Primary suite initialization failure: ' + describeError(primaryError)] : []),
      ...failures,
    ]
    const combined = new Error(messages.join('\n'))
    Object.defineProperties(combined, {
      primaryError: { value: primaryError },
      cleanupErrors: { value: [...failures] },
    })
    throw combined
  }
})

const layoutPreferenceKey = 'myhub.resource-view-mode.games'
let previousLayoutPreference: string | null

beforeEach(() => {
  previousLayoutPreference = localStorage.getItem(layoutPreferenceKey)
  localStorage.setItem(layoutPreferenceKey, 'grid')
})
afterEach(() => {
  if (previousLayoutPreference === null) localStorage.removeItem(layoutPreferenceKey)
  else localStorage.setItem(layoutPreferenceKey, previousLayoutPreference)
})

beforeEach(() => {
  const failures: string[] = []
  beforeEachLanguageSnapshot = undefined
  try {
    beforeEachLanguageSnapshot = captureLanguageEnvironment()
  } catch (error) {
    failures.push('capture pre-test language state: ' + describeError(error))
  }
  attemptCleanup('reset recommendation fixture state before test', () => panelMemory.reset(), failures)
  attemptCleanup(
    'reset workspace panel session before test',
    () => resetWorkspacePanelSession?.(),
    failures,
  )
  attemptCleanup(
    'reset batch import coordinator before test',
    () => resetBatchImportCoordinator?.(),
    failures,
  )
  if (beforeEachLanguageSnapshot) {
    attemptCleanup('set controlled test locale', () => setLanguage('zh-CN'), failures)
  }
  if (failures.length > 0) throw new Error('beforeEach setup failures:\n' + failures.join('\n'))
})

afterEach(async () => {
  const failures: string[] = []
  try {
    for (const fixture of [...OWNED_FIXTURES]) {
      try {
        await releaseFixture(fixture)
      } catch (error) {
        failures.push('release remaining owned fixture: ' + describeError(error))
      }
    }
    attemptCleanup(
      'reset workspace panel session after test',
      () => resetWorkspacePanelSession?.(),
      failures,
    )
    attemptCleanup(
      'reset batch import coordinator after test',
      () => resetBatchImportCoordinator?.(),
      failures,
    )
    attemptCleanup('reset recommendation fixture state after test', () => panelMemory.reset(), failures)
    attemptCleanup('restore test spies and mocks', () => vi.restoreAllMocks(), failures)
    const snapshot = beforeEachLanguageSnapshot
    if (snapshot) {
      attemptCleanup('restore prior test locale', () => setLanguage(snapshot.locale), failures)
      attemptCleanup(
        'restore prior app-language key presence and value',
        () => restoreStorageSnapshot('app-language', snapshot.appLanguage),
        failures,
      )
      attemptCleanup(
        'restore prior html lang attribute presence and value',
        () => restoreHtmlLangSnapshot(snapshot.htmlLang),
        failures,
      )
    }
    attemptCleanup('restore real timers after test', () => vi.useRealTimers(), failures)
  } finally {
    beforeEachLanguageSnapshot = undefined
  }
  if (failures.length > 0) throw new Error(failures.join('\n'))
})

describe('GenericResourceView folder recommendation right-context contract', () => {
  it('marks only ordinary grid card roots for deferred rendering', async () => {
    const child = { ...gameRow('child-game', 'Child game'), parentFolderId: 'parent' }
    await withWorkspace({
      pageData: [gameRow('grid-game', 'Grid game')],
      folders: [folderRow('parent')],
      folderResourcesById: { parent: [child] },
    }, async (workspace) => {
      const wrapper = workspace.wrapper
      const deferredClass = 'grv-media-card--deferred'
      const gridCardSelector = '.resource-collection__items--grid > .resource-collection__item > .media-card'
      const childCardSelector = '.folder-tree-children .media-card'
      await waitForOwnedWork(() => expect(wrapper.get(gridCardSelector).classes()).toContain(deferredClass))
      await expandFolder(wrapper, 'Folder parent')
      await waitForOwnedWork(() => expect(wrapper.get(childCardSelector).attributes('aria-label')).toBe('Child game'))
      expect(wrapper.get(childCardSelector).classes()).not.toContain(deferredClass)
      expect(wrapper.findAll('.' + deferredClass)).toHaveLength(1)

      wrapper.getComponent({ name: 'BaseView' }).vm.$emit('button-click', { action: 'toggleGridList' })
      await waitForOwnedWork(() => {
        const listCard = wrapper.get('.resource-collection__items--list > .resource-collection__item > .media-card')
        expect(listCard.attributes('aria-label')).toBe('Grid game')
      })
      expect(wrapper.findAll('.' + deferredClass)).toHaveLength(0)
    })
  })

  it('keeps the honest right empty state and makes no home recommendation request without a selection', async () => {
    await withWorkspace({
      pageData: [gameRow('game-1', 'Game one')],
      initialRightPreference: true,
      viewportWidth: 1440,
    }, async (workspace) => {
      await expectRightOpen(workspace.wrapper, true)
      expect(rightPanel(workspace.wrapper).find('.grv-right-panel-empty').exists()).toBe(true)
      expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(0)
      expect(workspace.recommendationCalls).toHaveLength(0)
    })
  })

  it('puts one top-level active folder recommendation section in the right panel', async () => {
    const hit = resourceHit('top-result', 'Top folder result')
    await withWorkspace({
      pageData: [gameRow('top-result', 'Top result row')],
      folders: [folderRow('top')],
      folderHitsById: { top: [hit] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder top').exists()).toBe(true))
      expect(workspace.recommendationCalls).toHaveLength(0)
      await expandFolder(workspace.wrapper, 'Folder top')
      await expectRightFolderHit(workspace, 'top', hit.name)
      expect(workspace.activityCalls).toHaveLength(0)
    })
  })

  it('routes a recursively expanded child folder to that same single right recommendation region', async () => {
    const hit = resourceHit('nested-result', 'Nested folder result')
    await withWorkspace({
      folders: [folderRow('parent')],
      childFoldersByParent: {
        parent: [folderRow('nested', 'parent')],
      },
      folderHitsById: { nested: [hit] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder parent').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder parent')
      await waitForOwnedWork(() => {
        expect(workspace.wrapper.find('.folder-tree-node[data-folder-id="nested"] .folder-card').exists()).toBe(true)
      })
      await requireElement(
        workspace.wrapper,
        '.folder-tree-node[data-folder-id="nested"] .folder-card',
      ).trigger('click')
      await flushOwnedWork()
      await expectRightFolderHit(workspace, 'nested', hit.name)
      expectNoCentralRecommendations(workspace.wrapper)
    })
  })

  it('keeps the latest expanded folder active when a different expanded folder collapses', async () => {
    const hitA = resourceHit('result-a', 'Folder A result')
    const hitB = resourceHit('result-b', 'Folder B result')
    await withWorkspace({
      folders: [folderRow('A'), folderRow('B')],
      folderHitsById: { A: [hitA], B: [hitB] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder A').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder A')
      await expectRightFolderHit(workspace, 'A', hitA.name)
      await expandFolder(workspace.wrapper, 'Folder B')
      await expectRightFolderHit(workspace, 'B', hitB.name)
      await expandFolder(workspace.wrapper, 'Folder A')
      await waitForOwnedWork(() => {
        const titles = rightPanel(workspace.wrapper)
          .findAll('.recommendation-card .rc-title')
          .map((element) => element.text())
        expect(titles).toContain(hitB.name)
        expect(titles).not.toContain(hitA.name)
      })
      const queryIds = folderQueryIds(workspace)
      expect(queryIds[queryIds.length - 1]).toBe('B')
      expectNoCentralRecommendations(workspace.wrapper)
    })
  })

  it('returns an explicitly kept-open right panel to the honest empty state when its active folder collapses', async () => {
    const hit = resourceHit('collapse-result', 'Collapsing folder result')
    await withWorkspace({
      folders: [folderRow('active')],
      folderHitsById: { active: [hit] },
      initialRightPreference: true,
      viewportWidth: 1440,
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder active').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder active')
      await expectRightFolderHit(workspace, 'active', hit.name)
      const callsBeforeCollapse = workspace.recommendationCalls.length
      await expandFolder(workspace.wrapper, 'Folder active')
      await expectRightOpen(workspace.wrapper, true)
      await waitForOwnedWork(() => {
        expect(rightPanel(workspace.wrapper).find('.grv-right-panel-empty').exists()).toBe(true)
        expect(rightPanel(workspace.wrapper).findAll('.recommendation-section')).toHaveLength(0)
      })
      expect(workspace.recommendationCalls).toHaveLength(callsBeforeCollapse)
      expect(workspace.recommendationCalls.some((call) => call.context.kind === 'home')).toBe(false)
    })
  })

  it('temporarily opens the default-closed right panel for a folder and releases it without saving open', async () => {
    const hit = resourceHit('temporary-result', 'Temporary folder result')
    await withWorkspace({
      folders: [folderRow('temporary')],
      folderHitsById: { temporary: [hit] },
    }, async (workspace) => {
      await expectRightOpen(workspace.wrapper, false)
      await expandFolder(workspace.wrapper, 'Folder temporary')
      await expectRightFolderHit(workspace, 'temporary', hit.name)
      expect(panelMemory.save.mock.calls.some(([, patch]) => patch.rightOpen === true)).toBe(false)

      await expandFolder(workspace.wrapper, 'Folder temporary')
      await expectRightOpen(workspace.wrapper, false)
      expect(panelMemory.save.mock.calls.some(([, patch]) => patch.rightOpen === true)).toBe(false)
      expect(panelMemory.storage.get('resource-library:categories')?.rightOpen).toBeUndefined()
    })
  })

  it('gives current resource detail priority, then returns to the active folder when detail closes', async () => {
    const folderHit = resourceHit('recommended-row', 'Folder recommended row')
    const detailHit = resourceHit('detail-only', 'Detail context result')
    await withWorkspace({
      pageData: [
        gameRow('recommended-row', 'Actual recommended row'),
        gameRow('detail-only', 'Actual detail result'),
      ],
      folders: [folderRow('context')],
      folderHitsById: { context: [folderHit] },
      resourceHitsById: { 'recommended-row': [detailHit] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder context').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder context')
      await expectRightFolderHit(workspace, 'context', folderHit.name)

      const folderRecommendation = rightPanel(workspace.wrapper).findAll('.recommendation-card')
        .find((card) => card.find('.rc-title').text() === folderHit.name)
      if (!folderRecommendation) throw new Error('Expected the real folder recommendation card')
      await folderRecommendation.trigger('click')

      await waitForOwnedWork(() => {
        expect(rightPanel(workspace.wrapper).find('.folder-right-context-detail')
          .attributes('data-resource-id')).toBe('recommended-row')
        const titles = rightPanel(workspace.wrapper)
          .findAll('.recommendation-card .rc-title')
          .map((element) => element.text())
        expect(titles).toContain(detailHit.name)
        expect(titles).not.toContain(folderHit.name)
        expect(rightPanel(workspace.wrapper).findAll('.recommendation-section')).toHaveLength(1)
        expectNoCentralRecommendations(workspace.wrapper)
      })
      expect(workspace.activityCalls).toEqual([{
        resourceId: 'recommended-row',
        resourceType: 'games',
        pageId: 'games',
        action: 'view',
      }])
      expect(workspace.launchCalls).toHaveLength(0)

      await requireElement(
        workspace.wrapper,
        '[data-testid="folder-right-context-detail-close"]',
      ).trigger('click')
      await expectRightFolderHit(workspace, 'context', folderHit.name)
      expect(rightPanel(workspace.wrapper).find('.folder-right-context-detail').exists()).toBe(false)
    })
  })

  it('keeps an explicit user close above a late folder result until the user reopens the panel', async () => {
    const hit = resourceHit('late-close-result', 'Late folder result')
    const lateResult = makeDeferred<RecommendationResult>(successfulResult())
    await withWorkspace({
      folders: [folderRow('late')],
      onRecommendQuery: (input) => (
        input.context.kind === 'folder' && input.context.folderId === 'late'
          ? lateResult.promise
          : successfulResult()
      ),
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder late').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder late')
      await waitForFolderQuery(workspace, 'late')
      await expectRightOpen(workspace.wrapper, true)
      await clickRightToggle(workspace.wrapper)
      await expectRightOpen(workspace.wrapper, false)

      lateResult.resolve(successfulResult([hit]))
      await flushOwnedWork()
      await expectRightOpen(workspace.wrapper, false)
      expect(rightPanel(workspace.wrapper).exists()).toBe(false)
      expect(panelMemory.storage.get('resource-library:categories')?.rightOpen).toBe(false)
      expect(panelMemory.save.mock.calls.some(([, patch]) => patch.rightOpen === true)).toBe(false)

      await clickRightToggle(workspace.wrapper)
      await expectRightOpen(workspace.wrapper, true)
      await expectRightFolderHit(workspace, 'late', hit.name)
    }, [lateResult.release])
  })

  it('does not let an older folder response replace the newer active folder result', async () => {
    const hitA = resourceHit('late-a', 'Late A result')
    const hitB = resourceHit('current-b', 'Current B result')
    const lateA = makeDeferred<RecommendationResult>(successfulResult())
    await withWorkspace({
      folders: [folderRow('A'), folderRow('B')],
      onRecommendQuery: (input) => {
        if (input.context.kind === 'folder' && input.context.folderId === 'A') return lateA.promise
        if (input.context.kind === 'folder' && input.context.folderId === 'B') return successfulResult([hitB])
        return successfulResult()
      },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder A').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder A')
      await waitForFolderQuery(workspace, 'A')
      await expandFolder(workspace.wrapper, 'Folder B')
      await expectRightFolderHit(workspace, 'B', hitB.name)

      lateA.resolve(successfulResult([hitA]))
      await flushOwnedWork()
      const titles = rightPanel(workspace.wrapper).findAll('.recommendation-card .rc-title')
        .map((element) => element.text())
      expect(titles).toContain(hitB.name)
      expect(titles).not.toContain(hitA.name)
      expect(folderQueryIds(workspace)).toContain('A')
      expect(folderQueryIds(workspace)).toContain('B')
      expectNoCentralRecommendations(workspace.wrapper)
    }, [lateA.release])
  })

  it('keeps the loading and empty states inside the active folder right context', async () => {
    const heldResponse = makeDeferred<RecommendationResult>(successfulResult())
    await withWorkspace({
      folders: [folderRow('loading')],
      onRecommendQuery: () => heldResponse.promise,
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder loading').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder loading')
      await waitForFolderQuery(workspace, 'loading')
      await waitForOwnedWork(() => {
        expect(rightPanel(workspace.wrapper).find('[data-test="recommendation-loading"]').exists()).toBe(true)
        expectNoCentralRecommendations(workspace.wrapper)
      })

      heldResponse.resolve(successfulResult())
      await waitForOwnedWork(() => {
        expect(rightPanel(workspace.wrapper).find('[data-test="recommendation-empty"]').exists()).toBe(true)
        expectNoCentralRecommendations(workspace.wrapper)
      })
    }, [heldResponse.release])
  })

  it('retries a folder recommendation error against the same active folder context', async () => {
    const hit = resourceHit('retry-result', 'Folder retry result')
    let attempts = 0
    await withWorkspace({
      folders: [folderRow('retry')],
      onRecommendQuery: () => {
        attempts += 1
        return attempts === 1
          ? { ok: false, code: 'DATABASE_ERROR', message: 'synthetic error' }
          : successfulResult([hit])
      },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder retry').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder retry')
      await waitForOwnedWork(() => {
        expect(rightPanel(workspace.wrapper).find('[data-test="recommendation-error"]').exists()).toBe(true)
      })
      const retry = requireElement(workspace.wrapper, '.rec-retry')
      await retry.trigger('click')
      await expectRightFolderHit(workspace, 'retry', hit.name)
      expect(attempts).toBe(2)
      expect(folderQueryIds(workspace)).toEqual(['retry', 'retry'])
    })
  })

  it('does not show stale folder hits or query while recommendations are disabled', async () => {
    const hitA = resourceHit('enabled-result', 'Previously enabled result')
    await withWorkspace({
      folders: [folderRow('enabled'), folderRow('disabled')],
      folderHitsById: { enabled: [hitA] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder enabled').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder enabled')
      await expectRightFolderHit(workspace, 'enabled', hitA.name)

      panelMemory.setRecommendationsEnabled(false)
      const settingsLoadsBefore = panelMemory.loadSettings.mock.calls.length
      await expandFolder(workspace.wrapper, 'Folder disabled')
      await waitForOwnedWork(() => {
        expect(panelMemory.loadSettings.mock.calls.length).toBeGreaterThan(settingsLoadsBefore)
        expect(rightPanel(workspace.wrapper).findAll('.recommendation-section')).toHaveLength(0)
        expect(rightPanel(workspace.wrapper).findAll('.recommendation-card')).toHaveLength(0)
      })
      expect(workspace.recommendationCalls.filter((call) => (
        call.context.kind === 'folder' && call.context.folderId === 'disabled'
      ))).toHaveLength(0)
      expect(workspace.activityCalls).toHaveLength(0)
      expectNoCentralRecommendations(workspace.wrapper)
    })
  })

  it('does not revive a late folder response or fall back to home after a page change', async () => {
    const lateResult = makeDeferred<RecommendationResult>(successfulResult())
    const hit = resourceHit('unmounted-result', 'Unmounted folder result')
    await withWorkspace({
      folders: [folderRow('unmounted')],
      onRecommendQuery: (input) => (
        input.context.kind === 'folder' && input.context.folderId === 'unmounted'
          ? lateResult.promise
          : successfulResult()
      ),
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder unmounted').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder unmounted')
      await waitForFolderQuery(workspace, 'unmounted')

      await workspace.router.push({ name: 'images' })
      await flushOwnedWork()
      expect(workspace.router.currentRoute.value.name).toBe('images')
      lateResult.resolve(successfulResult([hit]))
      await flushOwnedWork()
      expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(0)
      expect(workspace.recommendationCalls.some((call) => call.context.kind === 'home')).toBe(false)
      expect(folderQueryIds(workspace)).toEqual(['unmounted'])
    }, [lateResult.release])
  })

  it('keeps FolderWindow free of folder and detail recommendation rendering and queries', async () => {
    await withWorkspace({
      startRoute: 'folder-window',
      scopedResources: [gameRow('window-row', 'Window row')],
      resourceHitsById: { 'window-row': [resourceHit('window-hit', 'Window hit')] },
    }, async (workspace) => {
      await waitForOwnedWork(() => {
        expect(workspace.wrapper.findAll('.media-card').some((card) => (
          card.find('.media-title').text().includes('Window row')
        ))).toBe(true)
      })
      expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(0)
      expect(workspace.recommendationCalls).toHaveLength(0)
      expect(workspace.api.folderList).toHaveBeenCalledTimes(0)

      const windowResourceCard = workspace.wrapper.findAll('.media-card').find((card) => (
        card.find('.media-title').text().includes('Window row')
      ))
      if (!windowResourceCard) throw new Error('Expected the public FolderWindow resource card')
      await windowResourceCard.trigger('click')
      await waitForOwnedWork(() => {
        expect(windowResourceCard.classes()).toContain('media-card--resource-library-detail-selected')
        expect(rightPanel(workspace.wrapper).find('button.adaptive-workspace-shell__overlay-close').exists()).toBe(true)
      })
      expect(workspace.activityCalls.some((call) => (
        call.resourceId === 'window-row' && call.action === 'view'
      ))).toBe(true)
      expect(workspace.wrapper.findAll('.recommendation-section')).toHaveLength(0)
      expect(workspace.wrapper.findAll('.recommendation-card')).toHaveLength(0)
      expect(workspace.recommendationCalls).toHaveLength(0)
      await rightPanel(workspace.wrapper).get('button.adaptive-workspace-shell__overlay-close').trigger('click')
      await flushOwnedWork()
      expect(workspace.wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
      expect(workspace.recommendationCalls).toHaveLength(0)
      expect(workspace.api.folderList).toHaveBeenCalledTimes(0)
    })
  })

  it('keeps refresh and feedback folder-sourced without selecting the hit', async () => {
    const hit = resourceHit('feedback-result', 'Feedback folder result')
    await withWorkspace({
      folders: [folderRow('feedback')],
      folderHitsById: { feedback: [hit] },
    }, async (workspace) => {
      await waitForOwnedWork(() => expect(folderCard(workspace.wrapper, 'Folder feedback').exists()).toBe(true))
      await expandFolder(workspace.wrapper, 'Folder feedback')
      await expectRightFolderHit(workspace, 'feedback', hit.name)

      const refreshCount = workspace.recommendationCalls.length
      await requireElement(workspace.wrapper, '.rec-refresh').trigger('click')
      await waitForOwnedWork(() => expect(workspace.recommendationCalls.length).toBeGreaterThan(refreshCount))
      const refreshContext = workspace.recommendationCalls[
        workspace.recommendationCalls.length - 1
      ]?.context
      expect(refreshContext).toStrictEqual({ kind: 'folder', folderId: 'feedback', pageId: 'games' })

      const feedbackCount = workspace.recommendationCalls.length
      const notInterested = rightPanel(workspace.wrapper).find('.rc-feedback-btn')
      if (!notInterested.exists()) throw new Error('Expected the real recommendation feedback button')
      await notInterested.trigger('click')
      await waitForOwnedWork(() => expect(workspace.recommendationCalls.length).toBeGreaterThan(feedbackCount))
      expect(workspace.recommendationCalls[
        workspace.recommendationCalls.length - 1
      ]?.context).toStrictEqual({
        kind: 'folder',
        folderId: 'feedback',
        pageId: 'games',
      })
      expect(workspace.recommendationCalls.every((call) => call.context.kind === 'folder')).toBe(true)
      expect(workspace.activityCalls).toHaveLength(0)
      expect(workspace.wrapper.find('.folder-right-context-detail').exists()).toBe(false)
    })
  })

  it('releases a partial GenericResourceView mount after its real mounted lifecycle throws', async () => {
    const sentinel = document.createElement('div')
    sentinel.dataset.testid = 'folder-right-context-external-sentinel'
    document.body.appendChild(sentinel)
    const apiDescriptorBefore = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
    const languageBefore = captureLanguageEnvironment()
    const feedbackBefore = window.localStorage.getItem(FEEDBACK_KEY)
    const lifecycle = makeLifecycleFaultPlugin('mounted')
    let callbackRan = false
    let failureMessage = ''
    try {
      try {
        await withWorkspace({
          pageData: [gameRow('partial-mount-row', 'Partial mount row')],
        }, async () => {
          callbackRan = true
        }, [], [lifecycle.plugin])
      } catch (error) {
        failureMessage = describeError(error)
      }

      expect(callbackRan).toBe(false)
      expect(failureMessage).toContain(lifecycle.fault.message)
      expect(lifecycle.observation.hookCalls).toBe(1)
      expect(lifecycle.observation.errorHandlerCalls).toBe(1)
      expect(lifecycle.observation.beforeUnmountCalls).toBeGreaterThan(0)
      expect(document.body.contains(sentinel)).toBe(true)
      expect(Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')).toStrictEqual(apiDescriptorBefore)
      expect(captureLanguageEnvironment()).toStrictEqual(languageBefore)
      expect(window.localStorage.getItem(FEEDBACK_KEY)).toBe(feedbackBefore)
      expect(panelMemory.storage.size).toBe(0)
      expect(panelMemory.load.mock.calls).toHaveLength(0)
    } finally {
      if (sentinel.parentElement === document.body) document.body.removeChild(sentinel)
    }
  })

  it('falls back to the captured app and continues cleanup after a real wrapper unmount lifecycle throws', async () => {
    const sentinel = document.createElement('div')
    sentinel.dataset.testid = 'folder-right-context-external-sentinel'
    document.body.appendChild(sentinel)
    const apiDescriptorBefore = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
    const languageBefore = captureLanguageEnvironment()
    const feedbackBefore = window.localStorage.getItem(FEEDBACK_KEY)
    const lifecycle = makeLifecycleFaultPlugin('beforeUnmount')
    let failureMessage = ''
    let callbackRan = false
    let capturedApp: App | undefined
    try {
      try {
        await withWorkspace({
          pageData: [gameRow('unmount-row', 'Unmount row')],
        }, async (workspace) => {
          capturedApp = workspace.fixture.app
          if (!capturedApp) throw new Error('Expected the captured public Vue app before unmount')
          vi.spyOn(capturedApp, 'unmount')
          await waitForOwnedWork(() => {
            expect(workspace.wrapper.findAll('.media-card').some((card) => (
              card.find('.media-title').text().includes('Unmount row')
            ))).toBe(true)
          })
          callbackRan = true
        }, [], [lifecycle.plugin])
      } catch (error) {
        failureMessage = describeError(error)
      }

      expect(callbackRan, failureMessage).toBe(true)
      expect(failureMessage).toContain('unmount owned Vue wrapper')
      expect(failureMessage).toContain(lifecycle.fault.message)
      expect(lifecycle.observation.hookCalls).toBeGreaterThan(0)
      expect(lifecycle.observation.errorHandlerCalls).toBe(1)
      if (!capturedApp) throw new Error('Expected the captured public Vue app after cleanup')
      expect(capturedApp.unmount).toHaveBeenCalledTimes(2)
      expect(document.body.contains(sentinel)).toBe(true)
      expect(Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')).toStrictEqual(apiDescriptorBefore)
      expect(captureLanguageEnvironment()).toStrictEqual(languageBefore)
      expect(window.localStorage.getItem(FEEDBACK_KEY)).toBe(feedbackBefore)
      expect(panelMemory.storage.size).toBe(0)
      expect(panelMemory.load.mock.calls).toHaveLength(0)

      await withWorkspace({
        initialRightPreference: true,
        pageData: [gameRow('after-cleanup-row', 'After cleanup row')],
        viewportWidth: 1440,
      }, async (workspace) => {
        await expectRightOpen(workspace.wrapper, true)
      })
    } finally {
      if (sentinel.parentElement === document.body) document.body.removeChild(sentinel)
    }
  })
})
