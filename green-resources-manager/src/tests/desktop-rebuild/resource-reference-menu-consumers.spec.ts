import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router'
import { defineComponent, h, nextTick, toRaw } from 'vue'
import SearchView from '../../pages/SearchView.vue'
import FavoritesView from '../../pages/FavoritesView.vue'
import RecentView from '../../pages/RecentView.vue'
import HomeFavoriteGrid from '../../components/home/HomeFavoriteGrid.vue'
import HomeResourceCard from '../../components/home/HomeResourceCard.vue'
import GenericResourceView from '../../components/GenericResourceView.vue'
import MediaCard from '../../components/MediaCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import i18n from '../../locales'
import { createResourceReference } from '../../utils/resourceReference'
import { isResourceFavorited } from '../../utils/favoriteStatus'
import { HOME_TYPE_ALL_ID } from '../../config/homeTypeChips'
import type { HomeFavoriteEntry } from '../../types/homeFavoriteEntry'
import { __resetFavoriteQueues } from '../../services/favoriteService'
import notify from '../../utils/NotificationService.ts'
import type { ResourceReferenceMenuItem } from '../../composables/useResourceReferenceMenu'

const mocks = vi.hoisted(() => ({
  pageIds: ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other'],
  gamePage: {
    id: 'games', name: '游戏', icon: 'game', description: '', settingsKey: 'games', defaultPageSize: 20,
    resourceTypes: ['Game'], type: 'Game', displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加游戏' },
  },
}))

const notificationMock = vi.hoisted(() => ({ toast: vi.fn(), native: vi.fn() }))

vi.mock('../../configs/pages/PageConfigLoader.ts', () => {
  const loader = {
    ready: vi.fn(async () => undefined),
    getPageConfig: vi.fn((id: string) => id === 'games' ? mocks.gamePage : undefined),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加游戏' })),
  }
  return { pageConfigLoader: loader, default: loader, getPageConfigById: vi.fn() }
})

vi.mock('../../utils/PageConfigManager', () => {
  const manager = {
    init: vi.fn(async () => undefined),
    getPages: vi.fn(async () => mocks.pageIds.map(id => ({ id, isHidden: false }))),
    getVisiblePages: vi.fn(() => mocks.pageIds.map(id => ({ id, isHidden: false }))),
  }
  return { default: manager }
})

vi.mock('../../utils/NotificationService.ts', () => ({ default: notificationMock }))
vi.mock('../../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn(async () => ({ videoPlayMode: 'internal', novel: { defaultOpenMode: 'internal' } })),
    saveSettings: vi.fn(async () => ({})),
  },
}))

type MenuItem = ResourceReferenceMenuItem
type ResourceRow = Record<string, unknown> & { id: string; resourceType: string }
type FavoriteRow = { id: string; resourceType: string; pageId: string; jsonData: Record<string, unknown> }
type SearchHit = Record<string, unknown> & { kind: 'resource'; resourceId: string; resourceType: string; pageId: string; reference: NonNullable<ReturnType<typeof createResourceReference>> }
type ConsumerApi = Record<string, any>

const wrappers = new Set<VueWrapper>()
let api: ConsumerApi | null = null
let favoriteListeners = new Set<(payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => void>()

const RESOURCE_CASES = [
  { resourceType: 'games', pageId: 'games' },
  { resourceType: 'software', pageId: 'software' },
  { resourceType: 'manga', pageId: 'images' },
  { resourceType: 'singleImage', pageId: 'single-image' },
  { resourceType: 'video', pageId: 'videos' },
  { resourceType: 'videoFolder', pageId: 'anime-series' },
  { resourceType: 'novel', pageId: 'novels' },
  { resourceType: 'website', pageId: 'websites' },
  { resourceType: 'audio', pageId: 'audio' },
  { resourceType: 'audioFolder', pageId: 'audio' },
  { resourceType: 'other', pageId: 'other' },
] as const

function row(id: string, resourceType = 'game'): ResourceRow {
  return {
    id,
    name: `合成资源-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\GRM-owned-fixture\\${id}.exe`,
    resourceType,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: true,
  }
}

function favoriteRow(id = 'favorite-1'): FavoriteRow {
  return {
    id,
    resourceType: 'games',
    pageId: 'games',
    jsonData: row(id, 'game'),
  }
}

function resourceHit(resourceType: string, pageId: string, id: string): SearchHit {
  const reference = createResourceReference(id, resourceType, pageId)
  if (!reference) throw new Error(`Invalid synthetic search reference: ${resourceType}/${pageId}/${id}`)
  return {
    kind: 'resource',
    id,
    name: `搜索摘要-${id}`,
    tags: [],
    resourceType,
    resourceId: id,
    pageId,
    reference,
    resourcePayload: row(id, resourceType),
    availability: 'available',
  }
}

function favoriteBroadcast(payload: { resourceType: string; resourceId: string; isFavorite: boolean }): void {
  for (const listener of [...favoriteListeners]) listener(payload)
}

function installApi(options: {
  searchHits?: unknown[]
  favoriteRows?: FavoriteRow[]
  activities?: Array<Record<string, unknown>>
  rowsByPage?: Record<string, ResourceRow[]>
  groupResult?: unknown
} = {}): ConsumerApi {
  favoriteListeners = new Set()
  const apiValue: ConsumerApi = {
    searchQuery: vi.fn(async () => ({
      ok: true,
      data: { hits: options.searchHits ?? [], facets: [], total: options.searchHits?.length ?? 0, warnings: [], nextCursor: null },
    })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    onCategoriesChanged: vi.fn(() => () => undefined),
    favoritesList: vi.fn(async () => ({
      ok: true,
      data: {
        items: options.favoriteRows ?? [], total: options.favoriteRows?.length ?? 0,
        truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [],
      },
    })),
    favoriteSet: vi.fn(async () => ({ ok: true })),
    onResourceFavoriteChanged: vi.fn((callback: (payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => void) => {
      favoriteListeners.add(callback)
      return () => favoriteListeners.delete(callback)
    }),
    activityQuery: vi.fn(async () => ({ ok: true, data: options.activities ?? [] })),
    sqliteGetPageData: vi.fn(async (pageId: string) => ({ ok: true, data: options.rowsByPage?.[pageId] ?? [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-ack' } })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: options.groupResult ?? { groupId: 'group-1', displayName: '组详情' } })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    resolveResourcePath: vi.fn(async (_binding: unknown, path: string) => ({ success: true, status: 'AVAILABLE', resolvedPath: path, binding: null })),
    launchGame: vi.fn(async () => ({ success: true, pid: 9123, windowTitles: [] })),
  }
  ;(window as any).electronAPI = apiValue
  api = apiValue
  return apiValue
}

const AppSearchFieldStub = defineComponent({
  name: 'AppSearchField',
  setup(_, { expose }) {
    expose({ focus: vi.fn() })
    return () => h('input')
  },
})

const MediaCardStub = defineComponent({
  name: 'MediaCard',
  props: ['item', 'type', 'isElectronEnvironment'],
  emits: ['click', 'contextmenu'],
  template: '<div class="media-card-test" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)" />',
})

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-test" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

const SEARCH_STUBS = {
  SearchConditionBar: true,
  SearchFacetPanel: true,
  SearchFilterControls: true,
  AppSearchField: AppSearchFieldStub,
  AppIcon: true,
  AppStateBlock: true,
  AppChip: true,
  AppPageHeader: true,
  MediaGroupDetailPanel: { template: '<div class="group-detail-test" />', props: ['visible', 'group'], emits: ['close', 'dissolve'] },
}

const FAVORITES_STUBS = {
  MediaCard: MediaCardStub,
  AppIcon: true,
  AppSearchField: AppSearchFieldStub,
  AppPageHeader: true,
  AppStateBlock: true,
  AppChip: true,
}

const RECENT_STUBS = { AppIcon: true, AppPageHeader: true, AppStateBlock: true }
const HOME_STUBS = { AppIcon: true, AppStateBlock: true }

const GRV_STUBS = {
  AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
  BaseView: { template: '<div class="base-view-test"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  FunGrid: { template: '<div class="fun-grid-test"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-grv-test" />', props: ['item', 'type', 'isElectronEnvironment'], emits: ['click', 'contextmenu', 'action', 'toggle-select'] },
  ExpandableResourceFolderCard: { template: '<div />', props: ['folder', 'childCount', 'scale', 'isExpanded'], emits: ['click', 'contextmenu'] },
  FolderChildrenGrid: { template: '<div />', props: ['children', 'loading', 'error', 'warning', 'folderId'], emits: ['show-detail', 'resource-action', 'context-menu', 'toggle-select', 'import-resources', 'retry'] },
  DetailPanel: { template: '<div class="detail-panel-test" />', props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'], emits: ['close', 'action'] },
  'fun-pagination': true,
  'fun-empty-state': true,
  GameToolbar: true,
  ResourcesEditDialog: true,
  ResourceFolderEditDialog: true,
  FolderPickerDialog: true,
  BatchImportDialog: true,
  BookmarkImportDialog: true,
  BatchAddTagDialog: true,
  BatchDeleteTagDialog: true,
  BatchDeleteConfirmDialog: true,
  PathUpdateDialog: true,
  ScraperUpdateDialog: true,
  AlbumPagesGrid: true,
  ComicViewer: true,
  PdfReader: true,
  TextReader: true,
  EbookReader: true,
  ContentView: true,
  FolderVideosGrid: true,
  AppPageHeader: true,
  AppIcon: true,
  'fun-card': FunCardStub,
  'fun-tag': true,
  LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
  ResourceContextPanel: true,
  ResourceLibraryContextContent: true,
  ResourceLibraryFolderTree: true,
  TypeCapsuleBar: true,
  FilterSidebar: true,
  MediaGroupDetailPanel: true,
}

const RouterHost = defineComponent({ setup: () => () => h(RouterView) })

function createRouterFor(pageIds: readonly string[]): Router {
  const names = [...new Set(pageIds)]
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/search', name: 'search', component: SearchView },
      ...names.filter(name => name !== 'search').map(name => ({ path: `/${name}`, name, component: { template: '<div />' } })),
    ],
  })
}

function renderedMenuRow(key: string, wrapper: VueWrapper): HTMLElement {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('The real FunContextMenu is not visible')
  const item = (menu.props('menuItems') as MenuItem[]).find(candidate => candidate.key === key)
  if (!item) throw new Error(`Missing menu action ${key}`)
  const root = document.body.querySelector<HTMLElement>('.fun-context-menu')
  const rowElement = root && Array.from(root.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find(element => element.querySelector('.fun-context-label')?.textContent === item.label)
  if (!rowElement) throw new Error(`The visible menu did not render ${key}`)
  return rowElement
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  renderedMenuRow(key, wrapper).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

async function rightClickHomeCard(wrapper: VueWrapper, expectedEntry: HomeFavoriteEntry, clientX: number, clientY: number): Promise<void> {
  const card = wrapper.findComponent(HomeResourceCard)
  const currentEntry = card.props('entry') as HomeFavoriteEntry
  expect({
    key: currentEntry.key,
    resourceId: currentEntry.resourceId,
    canonicalType: currentEntry.canonicalType,
    pageId: currentEntry.pageId,
  }).toEqual({
    key: expectedEntry.key,
    resourceId: expectedEntry.resourceId,
    canonicalType: expectedEntry.canonicalType,
    pageId: expectedEntry.pageId,
  })
  expect(toRaw(currentEntry.resource)).toBe(toRaw(expectedEntry.resource))

  const cardRootWrapper = wrapper.find('[data-testid="home-resource-card"]')
  expect(cardRootWrapper.exists()).toBe(true)
  const cardRoot = cardRootWrapper.element as HTMLElement
  expect(cardRoot.classList.contains('home-resource-card')).toBe(true)
  const gridRoot = wrapper.find('[data-testid="home-favorite-grid"]').element as HTMLElement
  const bubbledContextMenu = vi.fn((_event: Event) => undefined)
  gridRoot.addEventListener('contextmenu', bubbledContextMenu)

  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY })
  try {
    cardRoot.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(true)
    expect(bubbledContextMenu).not.toHaveBeenCalled()
    expect(wrapper.findComponent(FunContextMenu).props('visible')).toBe(true)
  } finally {
    gridRoot.removeEventListener('contextmenu', bubbledContextMenu)
  }
}

async function mountPage<T extends object>(
  component: T,
  router: Router,
  stubs: Record<string, unknown>,
  props: Record<string, unknown> = {},
): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(component as any, { attachTo: document.body, props, global: { plugins: [router, pinia, i18n], stubs } })
  wrappers.add(wrapper)
  await flushPromises()
  await nextTick()
  return wrapper
}

function menuKeys(wrapper: VueWrapper): string[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('The real FunContextMenu is not visible')
  return (menu.props('menuItems') as MenuItem[]).map(item => item.key)
}

beforeEach(() => {
  __resetFavoriteQueues()
  notificationMock.toast.mockClear()
  notificationMock.native.mockClear()
})

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers.clear()
  __resetFavoriteQueues()
  favoriteListeners.clear()
  api = null
  delete (window as any).electronAPI
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('resource reference menus in the actual Search, Favorites, Recent, and Home consumers', () => {
  it('routes all nine leaves and both media containers from the original Search references', async () => {
    const hits = RESOURCE_CASES.map((entry, index) => resourceHit(entry.resourceType, entry.pageId, `search-${index}`))
    const pageIds = [...RESOURCE_CASES.map(entry => entry.pageId), 'search']
    installApi({ searchHits: hits })
    const router = createRouterFor(pageIds)
    await router.push({ name: 'search' })
    await router.isReady()
    const wrapper = await mountPage(SearchView, router, SEARCH_STUBS)

    await vi.waitFor(() => expect(wrapper.findAll('.result-item')).toHaveLength(hits.length))
    for (let index = 0; index < hits.length; index++) {
      const hit = hits[index]
      const result = wrapper.findAll('.result-item')[index]
      expect(result.findAll('.result-actions button')).toHaveLength(hit.resourceType === 'website' ? 1 : 2)
      await result.trigger('contextmenu', { button: 2, clientX: 48, clientY: 72 })
      expect(menuKeys(wrapper)).toEqual(hit.resourceType === 'website'
        ? ['openDetail']
        : ['openDetail', 'showInFolder'])

      await clickMenuKey(wrapper, 'openDetail')
      expect(router.currentRoute.value.name).toBe(hit.pageId)
      expect(router.currentRoute.value.query).toMatchObject({
        resourceId: hit.resourceId,
        resourceType: hit.reference.resourceType,
        pageId: hit.pageId,
      })
      expect(router.currentRoute.value.query.action).toBeUndefined()
      await router.push({ name: 'search' })
      await nextTick()
    }
  })

  it('keeps Search folder and media-group hits on their own page callbacks and closes on query replacement', async () => {
    const game = resourceHit('games', 'games', 'search-current')
    const folder = {
      kind: 'folder', id: 'folder-hit', folderId: 'folder-1', pageId: 'games', resourceType: 'games',
      name: '合成文件夹', tags: [], availability: 'available',
    }
    const group = {
      kind: 'mediaGroup', id: 'group-hit', groupId: 'group-1', pageId: 'videos', displayName: '合成组',
      memberCount: 2, matchedMemberCount: 1, tags: [], availability: 'available',
    }
    installApi({ searchHits: [game, folder, group] })
    const router = createRouterFor(['games', 'videos', 'search'])
    await router.push({ name: 'search' })
    await router.isReady()
    const wrapper = await mountPage(SearchView, router, SEARCH_STUBS)
    await vi.waitFor(() => expect(wrapper.findAll('.result-item')).toHaveLength(3))

    await wrapper.findAll('.result-item')[1].trigger('contextmenu', { button: 2, clientX: 40, clientY: 70 })
    expect(menuKeys(wrapper)).toEqual(['openFolder'])
    await clickMenuKey(wrapper, 'openFolder')
    expect(api?.openFolderWindow).toHaveBeenCalledWith({ folderId: 'folder-1' })
    expect(router.currentRoute.value.name).toBe('search')

    await wrapper.findAll('.result-item')[2].trigger('contextmenu', { button: 2, clientX: 42, clientY: 72 })
    expect(menuKeys(wrapper)).toEqual(['openGroup'])
    await clickMenuKey(wrapper, 'openGroup')
    expect(api?.mediaGroupGet).toHaveBeenCalledWith({ groupId: 'group-1' })
    expect((wrapper.vm as any).showSearchGroupDetail).toBe(true)
    expect(router.currentRoute.value.name).toBe('search')

    await wrapper.findAll('.result-item')[0].trigger('contextmenu', { button: 2, clientX: 44, clientY: 74 })
    const staleLeaf = (wrapper.findComponent(FunContextMenu).props('menuItems') as MenuItem[])[0]
    ;(wrapper.vm as any).search.applyConditions({ keyword: 'replacement query' })
    await nextTick()
    expect(wrapper.findComponent(FunContextMenu).props('visible')).toBe(false)
    wrapper.findComponent(FunContextMenu).vm.$emit('item-click', staleLeaf)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
  })

  it('takes a real Search menu leaf through Vue Router into GenericResourceView hydration and its detail owner', async () => {
    const hit = resourceHit('games', 'games', 'router-game-1')
    const installed = installApi({ searchHits: [hit], rowsByPage: { games: [row('router-game-1', 'game')] } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/search', name: 'search', component: SearchView },
        { path: '/games', name: 'games', component: GenericResourceView, props: { resourceType: 'Game' } },
      ],
    })
    await router.push({ name: 'search' })
    await router.isReady()
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(RouterHost, {
      attachTo: document.body,
      global: { plugins: [router, pinia, i18n], stubs: { ...SEARCH_STUBS, ...GRV_STUBS } },
    })
    wrappers.add(wrapper)

    await vi.waitFor(() => expect(wrapper.findAll('.result-item')).toHaveLength(1))
    await wrapper.find('.result-item').trigger('contextmenu', { button: 2, clientX: 50, clientY: 76 })
    expect(menuKeys(wrapper)).toEqual(['openDetail', 'showInFolder'])
    await clickMenuKey(wrapper, 'openDetail')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('games'))

    const resourcePage = wrapper.findComponent(GenericResourceView)
    await vi.waitFor(() => expect(installed.sqliteGetPageData).toHaveBeenCalled())
    await vi.waitFor(() => expect((resourcePage.vm as any).showDetailDialog).toBe(true))
    const selected = (resourcePage.vm as any).selectedItem
    const selectedId = selected?.id?.value ?? selected?.id
    expect(String(selectedId)).toBe('router-game-1')
    expect(installed.launchGame).toHaveBeenCalledTimes(0)
  })

  it('uses the current Favorites hydrated instance, real favoriteService ACK/broadcast, and ignores replaced leaves', async () => {
    let rows = [favoriteRow()]
    const installed = installApi({ favoriteRows: rows })
    installed.favoritesList.mockImplementation(async () => ({
      ok: true,
      data: { items: rows.map(item => ({ ...item, jsonData: { ...item.jsonData } })), total: rows.length, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] },
    }))
    const router = createRouterFor(['favorites', 'games'])
    await router.push({ name: 'favorites' })
    await router.isReady()
    const wrapper = await mountPage(FavoritesView, router, FAVORITES_STUBS)
    await vi.waitFor(() => expect(wrapper.findComponent(MediaCard).exists()).toBe(true))

    await wrapper.findComponent(MediaCard).trigger('contextmenu', { button: 2, clientX: 30, clientY: 55 })
    expect(menuKeys(wrapper)).toEqual(['openDetail', 'toggleFavorite'])
    const staleLeaf = (wrapper.findComponent(FunContextMenu).props('menuItems') as MenuItem[])
      .find(item => item.key === 'toggleFavorite')!

    rows = [favoriteRow()]
    await (wrapper.vm as any).retry()
    await flushPromises()
    await nextTick()
    expect(wrapper.findComponent(FunContextMenu).props('visible')).toBe(false)
    wrapper.findComponent(FunContextMenu).vm.$emit('item-click', staleLeaf)
    await flushPromises()
    expect(installed.favoriteSet).not.toHaveBeenCalled()

    await wrapper.findComponent(MediaCard).trigger('contextmenu', { button: 2, clientX: 32, clientY: 57 })
    installed.favoriteSet.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    await clickMenuKey(wrapper, 'toggleFavorite')
    expect(installed.favoriteSet).toHaveBeenCalledWith({ resourceType: 'game', resourceId: 'favorite-1', isFavorite: false })
    expect(wrapper.findComponent(MediaCard).exists()).toBe(true)
    expect(isResourceFavorited(wrapper.findComponent(MediaCard).props('item'))).toBe(true)
    expect(notify.toast).toHaveBeenCalledTimes(1)

    installed.favoriteSet.mockImplementation(async payload => {
      favoriteBroadcast({ resourceType: 'games', resourceId: payload.resourceId, isFavorite: payload.isFavorite })
      return { ok: true }
    })
    await wrapper.findComponent(MediaCard).trigger('contextmenu', { button: 2, clientX: 34, clientY: 59 })
    await clickMenuKey(wrapper, 'toggleFavorite')
    await flushPromises()
    expect(wrapper.findComponent(MediaCard).exists()).toBe(false)
  })

  it('keeps Recent detail-only and carries the original more-button MouseEvent through Home', async () => {
    const favorite = favoriteRow('home-1')
    const recentRow = row('recent-1', 'game')
    const installed = installApi({
      favoriteRows: [favorite],
      activities: [{ id: 'activity-1', resourceId: 'recent-1', resourceType: 'game', pageId: 'games', action: 'view', occurredAt: '2026-10-30T10:00:00.000Z' }],
      rowsByPage: { games: [recentRow] },
    })

    const recentRouter = createRouterFor(['recent', 'games'])
    await recentRouter.push({ name: 'recent' })
    await recentRouter.isReady()
    const recent = await mountPage(RecentView, recentRouter, RECENT_STUBS)
    await vi.waitFor(() => expect(recent.findAll('.resource-card')).toHaveLength(1))
    await recent.find('.resource-card').trigger('contextmenu', { button: 2, clientX: 28, clientY: 50 })
    expect(menuKeys(recent)).toEqual(['openDetail'])
    await clickMenuKey(recent, 'openDetail')
    expect(recentRouter.currentRoute.value.name).toBe('games')
    expect(recentRouter.currentRoute.value.query).toMatchObject({ resourceId: 'recent-1', resourceType: 'games', pageId: 'games' })
    expect(recentRouter.currentRoute.value.query.action).toBeUndefined()
    expect(installed.launchGame).toHaveBeenCalledTimes(0)
    recent.unmount()
    wrappers.delete(recent)

    const homeRouter = createRouterFor(['home', 'games'])
    await homeRouter.push({ name: 'home' })
    await homeRouter.isReady()
    const home = await mountPage(HomeFavoriteGrid, homeRouter, HOME_STUBS, { typeFilterId: HOME_TYPE_ALL_ID, selectedKey: '' })
    await vi.waitFor(() => expect(home.findComponent(HomeResourceCard).exists()).toBe(true))

    const moreButton = home.find('.home-resource-card__more')
    const moreEvent = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 36, clientY: 58 })
    moreButton.element.dispatchEvent(moreEvent)
    await nextTick()
    const emittedMore = home.emitted('more')?.[0]
    expect(emittedMore?.[0]).toMatchObject({ resourceId: 'home-1', canonicalType: 'games' })
    expect(emittedMore?.[1]).toBe(moreEvent)
    expect(home.emitted('select')).toBeUndefined()
    expect(menuKeys(home)).toEqual(['openDetail', 'toggleFavorite'])
    const originalHomeEntry = emittedMore?.[0] as HomeFavoriteEntry

    await clickMenuKey(home, 'openDetail')
    expect(homeRouter.currentRoute.value.name).toBe('games')
    expect(homeRouter.currentRoute.value.query).toMatchObject({ resourceId: 'home-1', resourceType: 'games', pageId: 'games' })
    expect(homeRouter.currentRoute.value.query.action).toBeUndefined()
    await homeRouter.push({ name: 'home' })

    installed.favoriteSet.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    await rightClickHomeCard(home, originalHomeEntry, 40, 62)
    await clickMenuKey(home, 'toggleFavorite')
    expect(installed.favoriteSet).toHaveBeenCalledWith({ resourceType: 'game', resourceId: 'home-1', isFavorite: false })
    expect(home.findComponent(HomeResourceCard).exists()).toBe(true)
    expect(isResourceFavorited(home.findComponent(HomeResourceCard).props('entry').resource)).toBe(true)
    expect(notify.toast).toHaveBeenCalledTimes(1)

    installed.favoriteSet.mockImplementation(async payload => {
      favoriteBroadcast({ resourceType: 'games', resourceId: payload.resourceId, isFavorite: payload.isFavorite })
      return { ok: true }
    })
    await rightClickHomeCard(home, originalHomeEntry, 42, 64)
    await clickMenuKey(home, 'toggleFavorite')
    await flushPromises()
    expect(home.findComponent(HomeResourceCard).exists()).toBe(false)
  })
})
