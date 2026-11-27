import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import type { App, Plugin } from 'vue'

import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import RecommendationSection from '../../components/recommendation/RecommendationSection.vue'
import ResourceLibraryContextContent from '../../components/resource-library/ResourceLibraryContextContent.vue'
import type { RecommendationHit, RecommendationQueryInput, RecommendationResult } from '../../types/recommendation'

type ResourceLibraryContextProps = InstanceType<typeof ResourceLibraryContextContent>['$props']

const FEEDBACK_KEY = 'grm-recommendation-feedback'
const ORIGINAL_LANGUAGE = getCurrentLanguage()
const OWNED_FIXTURES = new Set<OwnedFixture>()
const GAME_PAGE_CONFIG = {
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
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加' },
}

interface OwnedFixture {
  host: HTMLElement
  teleportHost: HTMLElement
  api?: Record<string, unknown>
  app?: App
  wrapper?: VueWrapper
  previousPinia: Pinia | undefined
  previousElectronApiDescriptor: PropertyDescriptor | undefined
  previousLanguage: string
  restoreStorage: () => void
  released: boolean
}

interface GrvOptions {
  pageData?: Record<string, unknown>[]
  folders?: Record<string, unknown>[]
  childFoldersByParent?: Record<string, Record<string, unknown>[]>
  folderResourcesById?: Record<string, Record<string, unknown>[]>
  scopedResources?: Record<string, unknown>[]
  folderWindowScope?: { folderId: string; pageId: string } | null
  expectedCards?: number
  resourceHitsById?: Record<string, RecommendationHit[]>
  folderHitsById?: Record<string, RecommendationHit[]>
  useRealMessages?: boolean
}

interface MountedGrv {
  w: VueWrapper
  api: Record<string, unknown>
  spies: Record<string, unknown>
  router: Router
}

function captureAppPlugin(fixture: OwnedFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
    },
  }
}

function ownFixture(): OwnedFixture {
  const previousPinia = getActivePinia()
  const previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'electronAPI')
  const previousLanguage = getCurrentLanguage()
  const previousFeedback = window.localStorage.getItem(FEEDBACK_KEY)
  window.localStorage.setItem(FEEDBACK_KEY, JSON.stringify({
    version: 1,
    dismissedEntityKeys: [],
    reducedTags: {},
    updatedAt: 'synthetic-fixture',
  }))

  const host = document.createElement('div')
  const teleportHost = document.createElement('div')
  teleportHost.id = `recommendation-select-teleport-${OWNED_FIXTURES.size + 1}`
  document.body.appendChild(host)
  document.body.appendChild(teleportHost)

  let storageRestored = false
  const fixture: OwnedFixture = {
    host,
    teleportHost,
    previousPinia,
    previousElectronApiDescriptor,
    previousLanguage,
    restoreStorage() {
      if (storageRestored) return
      storageRestored = true
      if (previousFeedback === null) window.localStorage.removeItem(FEEDBACK_KEY)
      else window.localStorage.setItem(FEEDBACK_KEY, previousFeedback)
    },
    released: false,
  }
  OWNED_FIXTURES.add(fixture)
  return fixture
}

async function releaseFixture(fixture: OwnedFixture): Promise<void> {
  if (fixture.released) return
  fixture.released = true
  try {
    if (fixture.wrapper) fixture.wrapper.unmount()
    else fixture.app?.unmount()
  } finally {
    try {
      await flushPromises()
    } finally {
      fixture.restoreStorage()
      setActivePinia(fixture.previousPinia)
      if (fixture.previousElectronApiDescriptor) {
        Object.defineProperty(globalThis, 'electronAPI', fixture.previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(globalThis, 'electronAPI')
      }
      setLanguage(fixture.previousLanguage)
      vi.restoreAllMocks()
      fixture.host.remove()
      fixture.teleportHost.remove()
      OWNED_FIXTURES.delete(fixture)
    }
  }
}

function installFixtureApi(fixture: OwnedFixture, api: Record<string, unknown>): void {
  fixture.api = api
  vi.stubGlobal('electronAPI', api)
}

function appApiForContext(): Record<string, unknown> {
  return {
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
  }
}

function resourceHit(
  resourceId: string,
  name: string,
  overrides: Partial<RecommendationHit> = {},
): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: `resource::games::${resourceId}`,
    pageId: 'games',
    name,
    tags: ['rpg'],
    score: 0.9,
    reasons: [],
    availability: 'available',
    resourceType: 'games',
    resourceId,
    reference: { resourceId, resourceType: 'games', pageId: 'games' },
    resourcePayload: { resourcePath: 'synthetic-only/game.exe' },
    ...overrides,
  }
}

function folderRow(id: string, parentFolderId: string | null = null): Record<string, unknown> {
  return {
    id,
    pageId: 'games',
    resourceType: 'games',
    name: `Folder ${id}`,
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
    resourcePath: `synthetic-only/${id}.exe`,
    folderSize: 1,
    tags: [],
    isFavorite: false,
  }
}

function makeReadJsonFile() {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE_CONFIG }
    return { success: false, error: `not-found:${filePath}` }
  }
}

function buildGrvApi(options: GrvOptions): { api: Record<string, unknown>; spies: Record<string, unknown> } {
  const activityAdd = vi.fn(async () => ({ ok: true, data: { id: 'synthetic-activity' } }))
  const recommendQuery = vi.fn(async (input: RecommendationQueryInput): Promise<RecommendationResult> => {
    if (input.context.kind === 'resource') {
      return { ok: true, data: {
        hits: options.resourceHitsById?.[input.context.resourceId] ?? [],
        total: options.resourceHitsById?.[input.context.resourceId]?.length ?? 0,
        disabled: false,
        warnings: [],
      } }
    }
    if (input.context.kind === 'folder') {
      return { ok: true, data: {
        hits: options.folderHitsById?.[input.context.folderId] ?? [],
        total: options.folderHitsById?.[input.context.folderId]?.length ?? 0,
        disabled: false,
        warnings: [],
      } }
    }
    return { ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }
  })
  const launchGame = vi.fn(async () => ({ ok: true }))
  const launchGameWithLocale = vi.fn(async () => ({ ok: true }))
  const openExternal = vi.fn(async () => ({ ok: true }))
  const sqliteSavePageResources = vi.fn(async () => ({ ok: true }))
  const sqliteSaveResource = vi.fn(async () => ({ ok: true }))
  const folders = options.folders ?? []
  const api: Record<string, unknown> = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: folders })),
    folderChildren: vi.fn(async (input: { folderId: string }) => ({
      ok: true,
      data: options.folderResourcesById?.[input.folderId]
        ?? (input.folderId === options.folderWindowScope?.folderId ? options.scopedResources ?? [] : []),
    })),
    folderTreeChildren: vi.fn(async (input: { parentFolderId: string }) => ({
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: options.pageData ?? [] })),
    sqliteSavePageResources,
    sqliteSaveResource,
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    recommendQuery,
    activityAdd,
    launchGame,
    launchGameWithLocale,
    openExternal,
  }
  return {
    api,
    spies: { activityAdd, recommendQuery, launchGame, launchGameWithLocale, openExternal, sqliteSavePageResources, sqliteSaveResource },
  }
}

const DetailPanelStub = {
  name: 'DetailPanel',
  props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  template: `
    <section
      class="dp-stub"
      :data-resource-id="item && item.id && typeof item.id === 'object' ? item.id.value : item && item.id"
      :data-resource-name="item && item.name && typeof item.name === 'object' ? item.name.value : item && item.name"
    >
      <slot name="extra" />
    </section>
  `,
}

const AppIconStub = { name: 'AppIcon', props: ['name', 'decorative', 'size'], template: '<span class="app-icon-stub" />' }

const GRV_STUBS = {
  AdaptiveWorkspaceShell: {
    name: 'AdaptiveWorkspaceShell',
    template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>',
  },
  AppPageHeader: { name: 'AppPageHeader', template: '<div class="stub-header" />' },
  LibraryPageFrame: { name: 'LibraryPageFrame', template: '<div class="stub-frame"><slot name="categories" /><slot /></div>' },
  ResourceLibraryFolderTree: { name: 'ResourceLibraryFolderTree', template: '<div class="stub-folder-tree" />' },
  FilterSidebar: { name: 'FilterSidebar', template: '<div class="stub-filter" />' },
  AppIcon: AppIconStub,
  BaseView: { name: 'BaseView', template: '<div class="stub-base"><slot /></div>' },
  FunGrid: { name: 'FunGrid', template: '<div class="stub-grid"><slot /></div>' },
  MediaCard: {
    name: 'MediaCard',
    props: ['item'],
    emits: ['click'],
    template: '<div class="stub-card" :data-resource-id="item && item.id && typeof item.id === \'object\' ? item.id.value : item && item.id" @click="$emit(\'click\', item)" />',
  },
  MediaGroupCard: { name: 'MediaGroupCard', template: '<div class="stub-media-group" />' },
  MediaGroupDetailPanel: { name: 'MediaGroupDetailPanel', template: '<div class="stub-media-group-detail" />' },
  FolderChildrenGrid: { name: 'FolderChildrenGrid', template: '<div class="stub-folder-children-grid" />' },
  FolderBreadcrumb: { name: 'FolderBreadcrumb', template: '<div class="stub-folder-breadcrumb" />' },
  FolderDeleteConfirmDialog: { name: 'FolderDeleteConfirmDialog', template: '<div />' },
  FolderPickerDialog: { name: 'FolderPickerDialog', template: '<div />' },
  ResourceFolderCard: { name: 'ResourceFolderCard', template: '<div />' },
  ResourceFolderEditDialog: { name: 'ResourceFolderEditDialog', template: '<div />' },
  DetailPanel: DetailPanelStub,
  ResourcesEditDialog: { name: 'ResourcesEditDialog', template: '<div />' },
  AlbumPagesGrid: { name: 'AlbumPagesGrid', template: '<div class="stub-album" />' },
  ComicViewer: { name: 'ComicViewer', template: '<div />' },
  PdfReader: { name: 'PdfReader', template: '<div />' },
  TextReader: { name: 'TextReader', template: '<div />' },
  EbookReader: { name: 'EbookReader', template: '<div />' },
  ContentView: { name: 'ContentView', template: '<div />' },
  PathUpdateDialog: { name: 'PathUpdateDialog', template: '<div />' },
  ScraperUpdateDialog: { name: 'ScraperUpdateDialog', template: '<div />' },
  FolderVideosGrid: { name: 'FolderVideosGrid', template: '<div class="stub-folder-videos" />' },
  BatchAddTagDialog: { name: 'BatchAddTagDialog', template: '<div />' },
  BatchDeleteTagDialog: { name: 'BatchDeleteTagDialog', template: '<div />' },
  BatchDeleteConfirmDialog: { name: 'BatchDeleteConfirmDialog', template: '<div />' },
  CategoryPickerDialog: { name: 'CategoryPickerDialog', template: '<div />' },
  BookmarkImportDialog: { name: 'BookmarkImportDialog', template: '<div />' },
  GroupCreateDialog: { name: 'GroupCreateDialog', template: '<div />' },
  GroupMergeConfirmDialog: { name: 'GroupMergeConfirmDialog', template: '<div />' },
  GroupSplitDialog: { name: 'GroupSplitDialog', template: '<div />' },
  // RecommendationSection、ExpandableResourceFolderCard 与 FolderTreeChildren 保持真实实现。
}

function contentProps(hits: RecommendationHit[]): ResourceLibraryContextProps {
  return {
    selectedItem: { id: 'current-resource', resourceType: 'game', name: 'Current resource' },
    detailPanelType: 'game',
    isRunning: false,
    visible: true,
    reference: { resourceId: 'current-resource', resourceType: 'games', pageId: 'games' },
    parentFolderId: null,
    onUpdateResource: vi.fn(async () => {}),
    onToggleFavorite: vi.fn(),
    recommendationVisible: true,
    recommendationHits: hits,
    recommendationLoading: false,
    recommendationDisabled: false,
    recommendationError: null,
    recommendationErrorCode: null,
    recommendationLimit: 4,
    recommendationFeedbackEnabled: true,
  }
}

function mountContextContent(fixture: OwnedFixture, hits: RecommendationHit[]): VueWrapper {
  installFixtureApi(fixture, appApiForContext())
  const wrapper = mount(ResourceLibraryContextContent, {
    props: contentProps(hits),
    attachTo: fixture.host,
    global: {
      plugins: [i18n, captureAppPlugin(fixture)],
      stubs: { DetailPanel: DetailPanelStub, AppIcon: AppIconStub },
    },
  })
  fixture.wrapper = wrapper
  return wrapper
}

async function mountGrv(fixture: OwnedFixture, options: GrvOptions): Promise<MountedGrv> {
  const seed = buildGrvApi(options)
  installFixtureApi(fixture, seed.api)
  vi.resetModules()

  const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const batchImport = await import('../../composables/useBatchImportCoordinator')
  batchImport.__resetCoordinatorForTest()
  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')

  const pinia = createPinia()
  setActivePinia(pinia)
  const messages = options.useRealMessages
    ? { 'zh-CN': i18n.global.getLocaleMessage('zh-CN') }
    : { 'zh-CN': {} }
  const testI18n = createI18n({ legacy: false, locale: 'zh-CN', messages })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
    ],
  })
  await router.push('/games')
  await router.isReady()

  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Game', folderWindowScope: options.folderWindowScope ?? null },
    attachTo: fixture.host,
    global: {
      plugins: [pinia, testI18n, router, captureAppPlugin(fixture)],
      stubs: GRV_STUBS,
    },
  })
  fixture.wrapper = wrapper

  const expectedCards = options.expectedCards ?? options.pageData?.length ?? 0
  await vi.waitFor(async () => {
    await flushPromises()
    expect(wrapper.findAll('.stub-card')).toHaveLength(expectedCards)
  })

  return { w: wrapper, api: seed.api, spies: seed.spies, router }
}

async function withContextContent(
  hits: RecommendationHit[],
  run: (wrapper: VueWrapper) => Promise<void>,
): Promise<void> {
  const fixture = ownFixture()
  try {
    await run(mountContextContent(fixture, hits))
  } finally {
    await releaseFixture(fixture)
  }
}

async function withGrv(
  options: GrvOptions,
  run: (mounted: MountedGrv) => Promise<void>,
): Promise<void> {
  const fixture = ownFixture()
  try {
    await run(await mountGrv(fixture, options))
  } finally {
    await releaseFixture(fixture)
  }
}

function requireElement(wrapper: VueWrapper, selector: string) {
  const element = wrapper.find(selector)
  if (!element.exists()) throw new Error(`Expected public DOM element ${selector}`)
  return element
}

function requireResourceCard(wrapper: VueWrapper, resourceId: string) {
  const card = wrapper.findAll('.stub-card').find((candidate) => candidate.attributes('data-resource-id') === resourceId)
  if (!card) throw new Error(`Expected public MediaCard for resource ${resourceId}`)
  return card
}

function mockCallCount(value: unknown): number {
  if (typeof value !== 'function') return 0
  const mockState = Reflect.get(value, 'mock')
  if (typeof mockState !== 'object' || mockState === null) return 0
  const calls = Reflect.get(mockState, 'calls')
  return Array.isArray(calls) ? calls.length : 0
}

async function expectRecommendationTitle(wrapper: VueWrapper, title: string): Promise<void> {
  await vi.waitFor(async () => {
    await flushPromises()
    const titles = wrapper.findAll('.recommendation-card .rc-title').map((element) => element.text())
    expect(titles).toContain(title)
  })
}

async function clickRecommendationTitle(wrapper: VueWrapper, title: string): Promise<void> {
  await expectRecommendationTitle(wrapper, title)
  const card = wrapper.findAll('.recommendation-card').find((candidate) => candidate.find('.rc-title').text() === title)
  if (!card) throw new Error(`Expected a real recommendation card titled ${title}`)
  await card.trigger('click')
  await flushPromises()
}

async function expectDetailItem(wrapper: VueWrapper, resourceId: string, resourceName: string): Promise<void> {
  await vi.waitFor(async () => {
    await flushPromises()
    const detail = requireElement(wrapper, '.dp-stub')
    expect(detail.attributes('data-resource-id')).toBe(resourceId)
    expect(detail.attributes('data-resource-name')).toBe(resourceName)
  })
}

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(async () => {
  try {
    for (const fixture of [...OWNED_FIXTURES]) await releaseFixture(fixture)
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    setLanguage(ORIGINAL_LANGUAGE)
  }
})

describe('resource recommendation selection public consumers', () => {
  it('forwards one real RecommendationCard click through the right content adapter', async () => {
    const hit = resourceHit('adapter-target', 'Adapter DTO')
    await withContextContent([hit], async (wrapper) => {
      const section = wrapper.findComponent(RecommendationSection)
      expect(section.exists()).toBe(true)
      await requireElement(wrapper, '.recommendation-card').trigger('click')
      const sectionEmitted = section.emitted('select')
      const adapterEmitted = wrapper.emitted('select')
      expect(sectionEmitted).toHaveLength(1)
      expect(adapterEmitted).toHaveLength(1)
      const sectionPayload = sectionEmitted?.[0]?.[0]
      const adapterPayload = adapterEmitted?.[0]?.[0]
      expect(Object.is(adapterPayload, sectionPayload)).toBe(true)
      expect(adapterPayload).toStrictEqual(hit)
    })
  })

  it('selects G2 from G1 detail recommendations using the page-owned G2 row exactly once', async () => {
    const g2Hit = resourceHit('right-g2', 'G2 recommendation DTO')
    await withGrv({
      pageData: [gameRow('g1', 'G1 actual row'), gameRow('right-g2', 'G2 actual row')],
      resourceHitsById: { g1: [g2Hit] },
    }, async ({ w, spies }) => {
      await requireResourceCard(w, 'g1').trigger('click')
      await expectRecommendationTitle(w, g2Hit.name)
      await clickRecommendationTitle(w, g2Hit.name)
      await expectDetailItem(w, 'right-g2', 'G2 actual row')
      expect(spies.activityAdd).toHaveBeenCalledTimes(2)
      expect(spies.activityAdd).toHaveBeenNthCalledWith(2, {
        resourceId: 'right-g2',
        resourceType: 'games',
        pageId: 'games',
        action: 'view',
      })
    })
  })

  it('selects a real page row from the top-level folder recommendation section', async () => {
    const hit = resourceHit('top-folder-result', 'Top folder recommendation')
    await withGrv({
      pageData: [gameRow('top-folder-result', 'Top folder real row')],
      folders: [folderRow('top-folder')],
      folderHitsById: { 'top-folder': [hit] },
    }, async ({ w, spies }) => {
      await vi.waitFor(async () => {
        await flushPromises()
        expect(w.find('.folder-card').exists()).toBe(true)
      })
      await requireElement(w, '.folder-card').trigger('click')
      await clickRecommendationTitle(w, hit.name)
      await expectDetailItem(w, 'top-folder-result', 'Top folder real row')
      expect(spies.activityAdd).toHaveBeenCalledTimes(1)
    })
  })

  it('selects a real page row from a recursively expanded folder recommendation slot', async () => {
    const hit = resourceHit('nested-folder-result', 'Nested folder recommendation')
    await withGrv({
      pageData: [gameRow('nested-folder-result', 'Nested folder real row')],
      folders: [folderRow('parent-folder')],
      childFoldersByParent: { 'parent-folder': [folderRow('nested-folder', 'parent-folder')] },
      folderHitsById: { 'nested-folder': [hit] },
    }, async ({ w, spies }) => {
      await vi.waitFor(async () => {
        await flushPromises()
        expect(w.find('.folder-card').exists()).toBe(true)
      })
      await requireElement(w, '.folder-card').trigger('click')
      await vi.waitFor(async () => {
        await flushPromises()
        expect(w.find('.folder-tree-node[data-folder-id="nested-folder"] .folder-card').exists()).toBe(true)
      })
      await requireElement(w, '.folder-tree-node[data-folder-id="nested-folder"] .folder-card').trigger('click')
      await clickRecommendationTitle(w, hit.name)
      await expectDetailItem(w, 'nested-folder-result', 'Nested folder real row')
      expect(spies.activityAdd).toHaveBeenCalledTimes(1)
    })
  })

  it('normalizes the resource type alias while preserving the raw resource id and page-owned row', async () => {
    const rawId = ' recommendation-id-with-space '
    const hit = resourceHit(rawId, 'Raw ID recommendation DTO', {
      resourceType: 'Game',
      reference: { resourceId: rawId, resourceType: 'games', pageId: 'games' },
    })
    await withGrv({
      pageData: [gameRow('g1', 'G1 actual row'), gameRow(rawId, 'Raw ID actual row')],
      resourceHitsById: { g1: [hit] },
    }, async ({ w, spies }) => {
      await requireResourceCard(w, 'g1').trigger('click')
      await clickRecommendationTitle(w, hit.name)
      await expectDetailItem(w, rawId, 'Raw ID actual row')
      expect(spies.activityAdd).toHaveBeenNthCalledWith(2, {
        resourceId: rawId,
        resourceType: 'games',
        pageId: 'games',
        action: 'view',
      })
    })
  })

  const invalidHits = [
    resourceHit('', 'Missing ID'),
    resourceHit('g2', 'Missing type', { resourceType: '' }),
    resourceHit('g2', 'Unknown type', { resourceType: 'unknown-resource-type' }),
    resourceHit('g2', 'Foreign page', { pageId: 'software' }),
    resourceHit('g2', 'Reference ID conflict', {
      reference: { resourceId: 'other-id', resourceType: 'games', pageId: 'games' },
    }),
    resourceHit('g2', 'Reference type conflict', {
      reference: { resourceId: 'g2', resourceType: 'video', pageId: 'games' },
    }),
    resourceHit('g2', 'Mixed group identity', { groupId: 'synthetic-group' }),
    resourceHit('g2', 'Mixed folder identity', { folderId: 'synthetic-folder' }),
    resourceHit('missing-row', 'Absent page row'),
    resourceHit('g2', 'Folder kind is not a resource', { kind: 'folder', folderId: 'synthetic-folder' }),
    resourceHit('g2', 'Media group kind is not a resource', { kind: 'mediaGroup', groupId: 'synthetic-group' }),
  ]

  for (const hit of invalidHits) {
    it(`fails closed for ${hit.name}`, async () => {
      await withGrv({
        pageData: [gameRow('g1', 'Stable selected row'), gameRow('g2', 'Conflicting target row')],
        resourceHitsById: { g1: [hit] },
      }, async ({ w, spies, router }) => {
        await requireResourceCard(w, 'g1').trigger('click')
        await expectDetailItem(w, 'g1', 'Stable selected row')
        await expectRecommendationTitle(w, hit.name)
        const initialActivityCalls = mockCallCount(spies.activityAdd)
        const routeBefore = router.currentRoute.value.fullPath
        const feedbackBefore = window.localStorage.getItem(FEEDBACK_KEY)

        await clickRecommendationTitle(w, hit.name)
        await expectDetailItem(w, 'g1', 'Stable selected row')
        expect(router.currentRoute.value.fullPath).toBe(routeBefore)
        expect(mockCallCount(spies.activityAdd)).toBe(initialActivityCalls)
        expect(spies.launchGame).not.toHaveBeenCalled()
        expect(spies.launchGameWithLocale).not.toHaveBeenCalled()
        expect(spies.openExternal).not.toHaveBeenCalled()
        expect(spies.sqliteSavePageResources).not.toHaveBeenCalled()
        expect(spies.sqliteSaveResource).not.toHaveBeenCalled()
        expect(window.localStorage.getItem(FEEDBACK_KEY)).toBe(feedbackBefore)
      })
    })
  }

  it('keeps dismissal and reduce-tag feedback clicks separate from recommendation selection', async () => {
    const hit = resourceHit('feedback-target', 'Feedback target', { matchedTagCanonicals: ['rpg'] })
    await withContextContent([hit], async (wrapper) => {
      const buttons = wrapper.findAll('.rc-feedback-btn')
      expect(buttons).toHaveLength(2)
      await buttons[0].trigger('click')
      await buttons[1].trigger('click')
      expect(wrapper.emitted('dismiss')).toHaveLength(1)
      expect(wrapper.emitted('reduce-tag')).toHaveLength(1)
      expect(wrapper.emitted('select')).toBeUndefined()
    })
  })

  it('keeps detail and folder recommendations disabled in a FolderWindow scope', async () => {
    const hit = resourceHit('folder-window-hit', 'Must stay hidden')
    await withGrv({
      folderWindowScope: { folderId: 'synthetic-folder-window', pageId: 'games' },
      scopedResources: [gameRow('folder-window-row', 'Folder window row')],
      expectedCards: 1,
      resourceHitsById: { 'folder-window-row': [hit] },
    }, async ({ w, api, spies }) => {
      await requireResourceCard(w, 'folder-window-row').trigger('click')
      await flushPromises()
      await expectDetailItem(w, 'folder-window-row', 'Folder window row')
      expect(w.findAll('.recommendation-section')).toHaveLength(0)
      expect(spies.recommendQuery).not.toHaveBeenCalled()
      expect(api.folderList).not.toHaveBeenCalled()
    })
  })
})
