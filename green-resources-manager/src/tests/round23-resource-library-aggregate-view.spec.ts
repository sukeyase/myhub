import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router'
import { defineComponent } from 'vue'
import i18n from '../locales'
import ResourceLibraryAggregateScope from '../components/resource-library/ResourceLibraryAggregateScope.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import ResourceLibraryAggregateDetailProjection from '../components/resource-library/ResourceLibraryAggregateDetailProjection.vue'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import {
  type ResourceLibraryAggregateItem,
  type ResourceLibraryPageConfigSource,
  type ResourceLibraryPageDataApi,
  type ResourceLibraryPageDataResult,
} from '../composables/useResourceLibraryAggregate'
import { Game } from '../configs/resources/game'
import { Manga } from '../configs/resources/manga'
import { Software } from '../configs/resources/soft'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import { __resetWorkspacePanelSessionForTest } from '../composables/useWorkspacePanels'
import { pageConfigLoader, type PageConfigMeta } from '../configs/pages/PageConfigLoader'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../utils/SaveManager'

const panelLayoutMocks = vi.hoisted(() => {
  const storage = new Map<string, WorkspaceLayoutPreference>()
  const load = vi.fn<(surfaceKey: string) => Promise<WorkspaceLayoutPreference | null>>(async (surfaceKey) => {
    const layout = storage.get(surfaceKey)
    return layout === undefined ? null : { ...layout }
  })
  const save = vi.fn<(surfaceKey: string, patch: WorkspaceLayoutPatch) => Promise<boolean>>(async (surfaceKey, patch) => {
    storage.set(surfaceKey, { ...(storage.get(surfaceKey) ?? {}), ...patch })
    return true
  })
  return { storage, load, save }
})

vi.mock('../utils/SaveManager', () => ({
  default: {
    getWorkspaceLayout: panelLayoutMocks.load,
    saveWorkspaceLayout: panelLayoutMocks.save,
  },
}))

vi.mock('../composables/game/useGameScreenshot', () => ({
  getGameScreenshotFolderPath: vi.fn(),
}))

interface ApiMock extends ResourceLibraryPageDataApi {
  sqliteGetPageData: Mock<ResourceLibraryPageDataApi['sqliteGetPageData']>
}

interface PageConfigFixture {
  id: string
  name: string
  resourceTypes: string[]
  icon: string
}

interface MountResult {
  wrapper: VueWrapper
  api: ApiMock
  router: Router
}

const pageConfigs: readonly PageConfigFixture[] = [
  { id: 'games', name: 'Games', resourceTypes: ['Game'], icon: 'game' },
  { id: 'images', name: 'Images', resourceTypes: ['Manga'], icon: 'manga' },
  { id: 'software', name: 'Software', resourceTypes: ['Software'], icon: 'software' },
  { id: 'websites', name: 'Websites', resourceTypes: ['Website'], icon: 'website' },
]
const typeCapsuleMetadata: PageConfigMeta[] = pageConfigs.map((fixture, order) => ({
  config: {
    ...fixture,
    settingsKey: fixture.id,
    defaultPageSize: 12,
    displayLayoutConfig: { minWidth: 0, maxWidth: 1440 },
    sortOptions: [],
    emptyStateConfig: {
      icon: fixture.icon,
      title: fixture.name,
      description: '',
      buttonText: '',
      buttonAction: '',
    },
    toolbarConfig: { items: [] },
    dialogConfig: { addTitle: '', editTitle: '', addButtonText: '', editButtonText: '' },
    filterConfig: [],
  },
  order,
}))

const EmptyRoute = defineComponent({ name: 'EmptyRoute', template: '<div />' })
const mounted: VueWrapper[] = []
const matchMediaRestorers: Array<() => void> = []
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value

function ok(data: unknown[]): ResourceLibraryPageDataResult {
  return { ok: true, data }
}

function fail(message: string): ResourceLibraryPageDataResult {
  return { ok: false, message }
}

function row(
  id: string,
  name: string,
  resourceType: string,
  tags: readonly string[] = [],
  description = `${name} description`,
): Record<string, unknown> {
  return { id, name, resourceType, tags: [...tags], description }
}

function makeApi(
  readPage: (pageId: string) => Promise<ResourceLibraryPageDataResult>,
): ApiMock {
  return {
    sqliteGetPageData: vi.fn<ResourceLibraryPageDataApi['sqliteGetPageData']>((pageId) => readPage(pageId)),
  }
}

function makePageConfigSource(pageIds: readonly string[]): ResourceLibraryPageConfigSource {
  const configs = pageConfigs.filter((config) => pageIds.includes(config.id))
  return { getPageConfigs: () => [...configs] }
}

function resetPanelLayoutMocks(): void {
  panelLayoutMocks.storage.clear()
  panelLayoutMocks.load.mockReset()
  panelLayoutMocks.save.mockReset()
  panelLayoutMocks.load.mockImplementation(async (surfaceKey) => {
    const layout = panelLayoutMocks.storage.get(surfaceKey)
    return layout === undefined ? null : { ...layout }
  })
  panelLayoutMocks.save.mockImplementation(async (surfaceKey, patch) => {
    panelLayoutMocks.storage.set(surfaceKey, {
      ...(panelLayoutMocks.storage.get(surfaceKey) ?? {}),
      ...patch,
    })
    return true
  })
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function installControlledMatchMedia(width: number): void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  const matchMedia = (query: string): MediaQueryList => {
    const matches = query === '(max-width: 800px)'
      ? width <= 800
      : query === '(max-width: 1100px)' && width <= 1100
    const queryList = new EventTarget()
    Object.defineProperties(queryList, {
      matches: { configurable: true, enumerable: true, value: matches },
      media: { configurable: true, enumerable: true, value: query },
      onchange: { configurable: true, enumerable: true, writable: true, value: null },
      addListener: { configurable: true, value: () => undefined },
      removeListener: { configurable: true, value: () => undefined },
    })
    return queryList as MediaQueryList
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  })
  matchMediaRestorers.push(() => {
    if (previousDescriptor !== undefined) Object.defineProperty(window, 'matchMedia', previousDescriptor)
    else Reflect.deleteProperty(window, 'matchMedia')
  })
}

async function mountScope(
  api: ApiMock,
  pageIds: readonly string[],
  width = 1440,
  routed = false,
): Promise<MountResult> {
  installControlledMatchMedia(width)
  vi.spyOn(pageConfigLoader, 'getAllPageConfigs').mockReturnValue(typeCapsuleMetadata)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/resource-library', name: 'resource-library', component: ResourceLibraryAggregateScope, props: { api, pageConfigSource: makePageConfigSource(pageIds) } },
      { path: '/category-center', name: 'category-center', component: EmptyRoute },
      { path: '/games', name: 'games', component: EmptyRoute },
      { path: '/images', name: 'images', component: EmptyRoute },
      { path: '/software', name: 'software', component: EmptyRoute },
      { path: '/websites', name: 'websites', component: EmptyRoute },
    ],
  })
  await router.push({ name: 'resource-library' })
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(routed ? RouterView : ResourceLibraryAggregateScope, {
    ...(routed ? {} : { props: { api, pageConfigSource: makePageConfigSource(pageIds) } }),
    global: {
      plugins: [pinia, i18n, router],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  await drainAsyncWork()
  return { wrapper, api, router }
}

function detailItem(wrapper: VueWrapper): ResourceLibraryAggregateItem | null {
  const detail = wrapper.findComponent(ResourceLibraryAggregateDetailProjection)
  return detail.exists() ? detail.props('item') : null
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  __resetWorkspacePanelSessionForTest()
  resetPanelLayoutMocks()
  __resetThemeAssetsForTest()
  document.body.replaceChildren()
})

afterEach(async () => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const wrapper of mounted.splice(0).reverse()) cleanup(() => wrapper.unmount())
  try {
    await drainAsyncWork()
  } catch (error) {
    cleanupFailures.push(error)
  }
  for (const restore of matchMediaRestorers.splice(0).reverse()) cleanup(restore)
  cleanup(() => { i18n.global.locale.value = previousLocale })
  cleanup(() => __resetThemeAssetsForTest())
  cleanup(() => __resetWorkspacePanelSessionForTest())
  cleanup(() => document.body.replaceChildren())
  cleanup(() => vi.restoreAllMocks())
  cleanup(() => resetPanelLayoutMocks())

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('ResourceLibraryAggregateScope 真实聚合页面', () => {
  it('updates the selected card and detail on committed external changes without reopening the collection', async () => {
    let publishName: ((payload: { resourceType: string; resourceId: string; name: string }) => void) | undefined
    let publishFavorite: ((payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => void) | undefined
    const dispose = vi.fn()
    const favoriteSet = vi.fn()
    vi.stubGlobal('electronAPI', {
      favoriteSet,
      onResourceNameChanged: (callback: NonNullable<typeof publishName>) => { publishName = callback; return dispose },
      onResourceFavoriteChanged: (callback: NonNullable<typeof publishFavorite>) => { publishFavorite = callback; return dispose },
    })
    try {
      const api = makeApi(async pageId => pageId === 'games'
        ? ok([row('shared', 'Original', 'Game')])
        : ok([row('shared', 'Other', 'Manga')]))
      const { wrapper } = await mountScope(api, ['games', 'images'])
      const card = () => wrapper.get('[data-resource-id="shared"][data-resource-type="games"]')
      await card().trigger('click')
      const originalReadCount = api.sqliteGetPageData.mock.calls.length
      publishName?.({ resourceType: 'games', resourceId: 'shared', name: 'Committed' })
      publishFavorite?.({ resourceType: 'games', resourceId: 'shared', isFavorite: true })
      await drainAsyncWork()
      expect(card().text()).toContain('Committed')
      expect(wrapper.get('[data-resource-id="shared"][data-resource-type="manga"]').text()).toContain('Other')
      expect(detailItem(wrapper)?.resource.name.value).toBe('Committed')
      expect(detailItem(wrapper)?.resource.isFavorite.value).toBe(true)
      expect(api.sqliteGetPageData).toHaveBeenCalledTimes(originalReadCount)

      await card().trigger('contextmenu')
      await drainAsyncWork()
      expect(document.body.querySelector('[role="menu"]')?.textContent)
        .toContain(i18n.global.t('home.favoriteToggleOn'))
      wrapper.unmount()
      mounted.splice(mounted.indexOf(wrapper), 1)
      expect(dispose).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses the right-clicked card identity for source navigation and invalidates stale menus', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok([row('game-1', 'Game One', 'Game'), row('game-2', 'Game Two', 'Game')])
      : ok([]))
    const { wrapper, router } = await mountScope(api, ['games'])
    const first = wrapper.get('[data-resource-id="game-1"]')
    const second = wrapper.get('[data-resource-id="game-2"]')
    await first.trigger('click')
    await second.trigger('contextmenu')
    await drainAsyncWork()
    expect(detailItem(wrapper)?.resourceId).toBe('game-1')
    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()
    expect(document.activeElement).toBe(menu?.querySelector('[role="menuitem"]'))
    const findDetailAction = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(button => button.textContent?.trim() === i18n.global.t('search.actions.openDetail'))

    const staleAction = findDetailAction()
    expect(staleAction).toBeDefined()
    await wrapper.get('[data-testid="resource-library-search"]').setValue('Game One')
    await drainAsyncWork()
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    staleAction?.click()
    expect(router.currentRoute.value.name).toBe('resource-library')

    await first.trigger('keydown', { key: 'F10', shiftKey: true })
    await drainAsyncWork()
    const detailAction = findDetailAction()
    expect(detailAction).toBeDefined()
    detailAction?.click()
    await drainAsyncWork()
    expect(router.currentRoute.value.query).toEqual({
      resourceId: 'game-1', resourceType: 'games', pageId: 'games',
    })
  })

  it('closes the reference menu and hides the detail when another window enables disguise mode', async () => {
    const api = makeApi(async () => ok([row('game-1', 'Game One', 'Game')]))
    const { wrapper, router } = await mountScope(api, ['games'])
    const card = wrapper.get('[data-resource-id="game-1"]')
    await card.trigger('click')
    await card.trigger('contextmenu')
    await drainAsyncWork()
    expect(detailItem(wrapper)?.resourceId).toBe('game-1')
    const action = document.body.querySelector<HTMLButtonElement>('[role="menuitem"]')
    expect(action).not.toBeNull()

    const key = 'butter-manager-settings'
    const oldValue = localStorage.getItem(key)
    const setMode = async (value: string | null) => {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }))
      await drainAsyncWork()
    }
    try {
      await setMode(JSON.stringify({ disguiseMode: true }))
      expect(detailItem(wrapper)).toBeNull()
      expect(document.body.querySelector('[role="menu"]')).toBeNull()
      action?.click()
      await card.trigger('contextmenu')
      expect(document.body.querySelector('[role="menu"]')).toBeNull()
      expect(router.currentRoute.value.name).toBe('resource-library')
    } finally {
      await setMode(oldValue)
    }
    expect(detailItem(wrapper)?.resourceId).toBe('game-1')
  })

  it.each([
    ['resource-library-page-size', '12'],
    ['resource-library-sort', 'name:desc'],
  ])('clears selection when %s moves the selected card off the current page', async (control, value) => {
    const api = makeApi(async () => ok(Array.from({ length: 30 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0')
      return row('game-' + number, 'Game ' + number, 'Game')
    })))
    const { wrapper } = await mountScope(api, ['games'])
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('24')
    await wrapper.get('[data-resource-id="game-' + (value === '12' ? '15' : '01') + '"]').trigger('click')
    expect(detailItem(wrapper)).not.toBeNull()
    await wrapper.get('[data-testid="' + control + '"]').setValue(value)
    expect(detailItem(wrapper)).toBeNull()
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('48')
    expect(detailItem(wrapper)).toBeNull()
  })

  it('omits filesystem actions for websites and leaves website opening to the source page', async () => {
    const openFileFolder = vi.fn()
    vi.stubGlobal('electronAPI', { openFileFolder })
    try {
      const api = makeApi(async () => ok([{ ...row('site-1', 'Example Website', 'Website'), resourcePath: 'https://example.invalid/' }]))
      const { wrapper, router } = await mountScope(api, ['websites'])
      await wrapper.get('[data-resource-id="site-1"]').trigger('contextmenu')
      await drainAsyncWork()
      const actions = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      const labels = actions.map(button => button.textContent?.trim())
      expect(labels).not.toContain(i18n.global.t('search.actions.showInFolder'))
      const visitAction = actions.find(button => button.textContent?.trim() === i18n.global.t('common.resourceCard.actions.visit'))
      expect(visitAction).toBeDefined()
      visitAction?.click()
      await drainAsyncWork()
      expect(router.currentRoute.value.query).toEqual({
        resourceId: 'site-1', resourceType: 'website', pageId: 'websites', action: 'open',
      })
      expect(openFileFolder).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('commits the right-panel favorite only after the bridge acknowledges the selected resource', async () => {
    let acknowledge!: (result: { ok: boolean }) => void
    const favoriteSet = vi.fn(() => new Promise<{ ok: boolean }>(resolve => { acknowledge = resolve }))
    vi.stubGlobal('electronAPI', { favoriteSet })
    try {
      const api = makeApi(async () => ok([row('manga-1', 'Example Manga', 'Manga')]))
      const { wrapper } = await mountScope(api, ['images'])
      await wrapper.get('[data-resource-id="manga-1"]').trigger('click')
      const star = () => wrapper.get('button[aria-pressed="false"][aria-label="' + i18n.global.t('home.favoriteToggleOff') + '"]')
      await star().trigger('click')
      await drainAsyncWork()
      expect(favoriteSet).toHaveBeenCalledWith({ resourceId: 'manga-1', resourceType: 'Manga', isFavorite: true })
      expect(star().attributes('disabled')).toBeDefined()
      acknowledge({ ok: true })
      await drainAsyncWork()
      expect(wrapper.get('button[aria-label="' + i18n.global.t('home.favoriteToggleOn') + '"]').attributes('aria-pressed')).toBe('true')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('returns from category navigation to the same search, filters, sort, page and fresh selection', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(Array.from({ length: 30 }, (_, index) => row(`g${index}`, `Game ${String(index).padStart(2, '0')}`, 'game', ['Common'])))
      : ok([row('g17', 'Manga', 'manga', ['Other'])]))
    const { wrapper, router } = await mountScope(api, ['games', 'images'], 1440, true)
    await wrapper.get('[data-testid="resource-library-search"]').setValue('game')
    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-tag-filter"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-sort"]').setValue('name:desc')
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('12')
    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    const selectedCard = wrapper.getComponent(MediaCard)
    await selectedCard.trigger('click')
    const originalResource = detailItem(wrapper)?.resource
    expect(detailItem(wrapper)?.resourceId).toBe('g17')
    await wrapper.get('.resource-library-aggregate-scope__category-center').trigger('click')
    await drainAsyncWork()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(wrapper.findComponent(ResourceLibraryAggregateScope).exists()).toBe(false)
    router.back()
    await drainAsyncWork()
    expect(router.currentRoute.value.name).toBe('resource-library')
    expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('game')
    expect(wrapper.get('[data-testid="resource-library-type-games"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="resource-library-tag-filter"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="resource-library-sort"]').element.value).toBe('name:desc')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="resource-library-page-size"]').element.value).toBe('12')
    expect(wrapper.text()).toContain('第 2 / 3 页')
    expect(detailItem(wrapper)?.resourceId).toBe('g17')
    expect(detailItem(wrapper)?.resourceType).toBe('games')
    expect(detailItem(wrapper)?.resource).not.toBe(originalResource)
    expect(wrapper.getComponent(MediaCard).props('isDetailSelected')).toBe(true)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(4)
  })

  it.each([false, true])('reconciles removed records and tags after returning (whole type removed: %s)', async (removeWholeType) => {
    let games = Array.from({ length: 30 }, (_, index) => row(`g${index}`, `Game ${String(index).padStart(2, '0')}`, 'game', ['Retired']))
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(games)
      : ok([row('g12', 'Game guide', 'manga', ['Fresh'])]))
    const { wrapper, router } = await mountScope(api, ['games', 'images'], 1440, true)
    await wrapper.get('[data-testid="resource-library-search"]').setValue('game')
    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-tag-filter"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('12')
    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    await wrapper.getComponent(MediaCard).trigger('click')
    expect(detailItem(wrapper)?.resourceId).toBe('g12')
    await router.push({ name: 'category-center' })
    await drainAsyncWork()
    games = removeWholeType ? [] : [row('remaining', 'Game remaining', 'game', ['Fresh'])]
    router.back()
    await drainAsyncWork()
    expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('game')
    expect(wrapper.get(`[data-testid="resource-library-type-${removeWholeType ? 'all' : 'games'}"]`).attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="resource-library-clear-tags"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="resource-library-tag-filter"]').text()).toContain('Fresh')
    expect(wrapper.get('[data-testid="resource-library-tag-filter"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.text()).toContain('第 1 / 1 页')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(1)
    expect(wrapper.getComponent(MediaCard).props('isDetailSelected')).toBe(false)
    expect(detailItem(wrapper)).toBeNull()
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(4)
  })

  it('remembers an explicit clear without leaking browse state to another router', async () => {
    const api = makeApi(async () => ok([row('g1', 'Game', 'game', ['Common'])]))
    const { wrapper, router } = await mountScope(api, ['games'], 1440, true)
    await wrapper.get('[data-testid="resource-library-search"]').setValue('game')
    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-tag-filter"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-sort"]').setValue('name:desc')
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('12')
    await router.push({ name: 'category-center' })
    await drainAsyncWork()
    const independent = await mountScope(api, ['games'], 1440, true)
    expect(independent.wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('')
    expect(independent.wrapper.get('[data-testid="resource-library-type-all"]').attributes('aria-pressed')).toBe('true')
    expect(independent.wrapper.get<HTMLSelectElement>('[data-testid="resource-library-sort"]').element.value).toBe('name:asc')
    expect(independent.wrapper.get<HTMLSelectElement>('[data-testid="resource-library-page-size"]').element.value).toBe('24')
    router.back()
    await drainAsyncWork()
    expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('game')
    await wrapper.get('[data-testid="resource-library-clear-filters"]').trigger('click')
    await router.push({ name: 'category-center' })
    await drainAsyncWork()
    router.back()
    await drainAsyncWork()
    expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('')
    expect(wrapper.get('[data-testid="resource-library-type-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="resource-library-tag-filter"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="resource-library-sort"]').element.value).toBe('name:desc')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="resource-library-page-size"]').element.value).toBe('12')
  })

  it('keeps a newer search during an interrupted return and ignores the old late data', async () => {
    let finishOldRead!: (result: ResourceLibraryPageDataResult) => void
    const oldRead = new Promise<ResourceLibraryPageDataResult>((resolve) => { finishOldRead = resolve })
    let reads = 0
    const api = makeApi(async () => {
      reads += 1
      return reads === 2 ? oldRead : ok([row('g1', 'Game', 'game'), row('g2', 'Other', 'game')])
    })
    const { wrapper, router } = await mountScope(api, ['games'], 1440, true)
    try {
      await wrapper.get('[data-testid="resource-library-search"]').setValue('game')
      await wrapper.getComponent(MediaCard).trigger('click')
      await router.push({ name: 'category-center' })
      await drainAsyncWork()
      router.back()
      await drainAsyncWork()
      expect(api.sqliteGetPageData).toHaveBeenCalledTimes(2)
      expect(wrapper.findAllComponents(MediaCard)).toHaveLength(0)
      expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('game')
      await wrapper.get('[data-testid="resource-library-search"]').setValue('other')
      await router.push({ name: 'category-center' })
      await drainAsyncWork()
      router.back()
      await drainAsyncWork()
      expect(api.sqliteGetPageData).toHaveBeenCalledTimes(3)
      expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('other')
      expect(wrapper.getComponent(MediaCard).attributes('data-resource-id')).toBe('g2')
      expect(detailItem(wrapper)).toBeNull()
      finishOldRead(ok([row('stale', 'Game stale', 'game')]))
      await drainAsyncWork()
      expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('other')
      expect(wrapper.getComponent(MediaCard).attributes('data-resource-id')).toBe('g2')
      expect(wrapper.text()).not.toContain('Game stale')
      expect(api.sqliteGetPageData).toHaveBeenCalledTimes(3)
    } finally {
      finishOldRead(ok([]))
      await drainAsyncWork()
    }
  })

  it('restores the selected card without reopening an explicitly closed details panel', async () => {
    const api = makeApi(async () => ok([row('g1', 'Game', 'game')]))
    const { wrapper, router } = await mountScope(api, ['games'], 1440, true)
    await wrapper.getComponent(MediaCard).trigger('click')
    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    await router.push({ name: 'category-center' })
    await drainAsyncWork()
    router.back()
    await drainAsyncWork()
    expect(wrapper.getComponent(MediaCard).props('isDetailSelected')).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(detailItem(wrapper)?.resourceId).toBe('g1')
  })

  it('searches beyond the current page and clears with button or Escape while retaining type filters', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(Array.from({ length: 30 }, (_, index) => row(`g${index}`, `Game ${String(index).padStart(2, '0')}`, 'game')))
      : ok([row('m1', 'Manga', 'manga')]))
    const { wrapper } = await mountScope(api, ['games', 'images'])
    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    const search = wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]')
    await search.setValue(' game 01 ')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(1)
    expect(wrapper.findComponent(MediaCard).attributes('data-resource-id')).toBe('g1')
    expect(wrapper.get('[data-testid="resource-library-previous-page"]').attributes('disabled')).toBeDefined()
    await search.trigger('keydown', { key: 'Escape', isComposing: true })
    expect(search.element.value).toBe(' game 01 ')
    await search.trigger('keydown', { key: 'Escape', keyCode: 229 })
    expect(search.element.value).toBe(' game 01 ')
    const onBubbledKeydown = vi.fn()
    wrapper.element.addEventListener('keydown', onBubbledKeydown)
    await search.trigger('keydown', { key: 'Escape' })
    expect(onBubbledKeydown).not.toHaveBeenCalled()
    await search.trigger('keydown', { key: 'Escape' })
    expect(onBubbledKeydown).toHaveBeenCalledTimes(1)
    wrapper.element.removeEventListener('keydown', onBubbledKeydown)
    expect(search.element.value).toBe('')
    expect(document.activeElement).toBe(search.element)
    expect(wrapper.get('[data-testid="resource-library-type-games"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(24)
    await search.setValue('Game 29')
    await wrapper.get('[data-testid="resource-library-clear-search"]').trigger('click')
    expect(search.element.value).toBe('')
    expect(document.activeElement).toBe(search.element)
    expect(wrapper.find('[data-testid="resource-library-clear-search"]').exists()).toBe(false)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(2)
  })

  it('offers a no-results reset directly in the collection', async () => {
    const api = makeApi(async () => ok([row('g1', 'Game', 'game')]))
    const { wrapper } = await mountScope(api, ['games'])
    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    await wrapper.get('[data-testid="resource-library-search"]').setValue('missing')
    expect(wrapper.get('.resource-library-scope__empty').text()).toContain(i18n.global.t('views.resourceLibraryAggregate.noMatchesTitle'))
    await wrapper.get('[data-testid="resource-library-empty-clear-filters"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]').element.value).toBe('')
    expect(wrapper.get('[data-testid="resource-library-type-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(1)
    expect(wrapper.find('[data-testid="resource-library-empty-clear-filters"]').exists()).toBe(false)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(1)
  })

  it('以本地大类和 Tag AND 筛选排序分页，并从 header 导航到分类中心', async () => {
    const games = Array.from({ length: 30 }, (_, index) => {
      const tags = index === 0
        ? ['Common', 'Featured', 'Action']
        : index === 26
          ? ['Rare', 'Action']
          : index === 27
            ? ['Rare']
            : ['Common']
      return row(`game-${index}`, `Game ${String(index).padStart(2, '0')}`, 'game', tags)
    })
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(games)
      : pageId === 'images'
        ? ok([row('manga-1', 'Manga one', 'manga', ['Shared'])])
        : ok([]))
    const { wrapper, router } = await mountScope(api, ['games', 'images'])
    const routePush = vi.spyOn(router, 'push')
    const callsAfterLoad = api.sqliteGetPageData.mock.calls.length

    expect(wrapper.find('[data-testid="resource-library-type-games"]').text()).toContain('30')
    expect(wrapper.find('[data-testid="resource-library-type-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="resource-library-pagination"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="resource-library-previous-page"]').attributes('disabled')).toBeDefined()

    await wrapper.getComponent(MediaCard).trigger('click')
    expect(detailItem(wrapper)?.resourceId).toBe('game-0')
    await wrapper.find('[data-testid="resource-library-next-page"]').trigger('click')
    expect(wrapper.text()).toContain('第 2 / 2 页')
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.find('[data-testid="resource-library-next-page"]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-testid="resource-library-page-size"]').setValue('12')
    expect(wrapper.text()).toContain('第 1 / 3 页')
    await wrapper.find('[data-testid="resource-library-type-games"]').trigger('click')
    expect(wrapper.find('[data-testid="resource-library-type-games"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(12)

    const rareTag = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((button) => button.text().includes('Rare'))
    if (rareTag === undefined) throw new Error('Expected the complete games tag facet to include Rare')
    await rareTag.trigger('click')
    const actionTag = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((button) => button.text().includes('Action'))
    if (actionTag === undefined) throw new Error('Expected the complete games tag facet to include Action')
    await actionTag.trigger('click')

    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(1)
    expect(wrapper.text()).toContain('共 1 项')
    expect(wrapper.text()).toContain('已载入 31 项')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(callsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()

    const commonTag = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((button) => button.text().includes('Common'))
    if (commonTag === undefined) throw new Error('Expected the complete games tag facet to include Common')
    await commonTag.trigger('click')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(0)
    expect(wrapper.find('.resource-library-scope__summary').text())
      .toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 0 }))
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(callsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="resource-library-clear-filters"]').trigger('click')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(12)
    expect(wrapper.find('.resource-library-scope__summary').text())
      .toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 31 }))
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(callsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()

    const categoryCenterName = i18n.global.t('views.category-center.name')
    const categoryCenterButtons = wrapper.findAll('header .adaptive-workspace-shell__header-content button')
      .filter((button) => button.text().trim() === categoryCenterName)
    expect(categoryCenterButtons).toHaveLength(1)
    const categoryCenterButton = categoryCenterButtons[0]
    if (categoryCenterButton === undefined) throw new Error('Expected one category-center header button')
    await categoryCenterButton.trigger('click')
    await flushPromises()
    expect(routePush).toHaveBeenCalledTimes(1)
    expect(routePush).toHaveBeenCalledWith({ name: 'category-center' })
    expect(router.currentRoute.value.name).toBe('category-center')
  })

  it('hydrates real resource classes, keeps same-ID identities distinct, and labels Software as Software', async () => {
    const api = makeApi(async (pageId) => {
      if (pageId === 'games') return ok([row('shared-id', 'Game title', 'game')])
      if (pageId === 'images') return ok([row('shared-id', 'Manga title', 'manga')])
      if (pageId === 'software') return ok([row('software-1', 'Software title', 'software')])
      return ok([])
    })
    const { wrapper } = await mountScope(api, ['games', 'images', 'software'])
    const cards = wrapper.findAllComponents(MediaCard)
    const gameCard = cards.find((card) => card.attributes('data-resource-type') === 'games')
    const mangaCard = cards.find((card) => card.attributes('data-resource-type') === 'manga')
    const softwareCard = cards.find((card) => card.attributes('data-resource-type') === 'software')

    expect(cards).toHaveLength(3)
    expect(gameCard?.props('item')).toBeInstanceOf(Game)
    expect(mangaCard?.props('item')).toBeInstanceOf(Manga)
    expect(softwareCard?.props('item')).toBeInstanceOf(Software)
    expect(softwareCard?.props('type')).toBe('game')
    expect(softwareCard?.props('aggregateTypeLabel')).toBe(i18n.global.t('home.typeSoftware'))
    expect(softwareCard?.text()).toContain(i18n.global.t('home.typeSoftware'))

    if (mangaCard === undefined || gameCard === undefined) throw new Error('Expected both shared-ID cards')
    await mangaCard.trigger('click')
    expect(detailItem(wrapper)?.resourceType).toBe('manga')
    expect(detailItem(wrapper)?.resourceId).toBe('shared-id')
    await gameCard.trigger('click')
    expect(detailItem(wrapper)?.resourceType).toBe('games')
    expect(detailItem(wrapper)?.resourceId).toBe('shared-id')
  })

  it('keeps the selected resource while card type and detail labels follow the active locale', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok([row('locale-game', 'Locale game', 'game')])
      : ok([]))
    const { wrapper } = await mountScope(api, ['games'])
    const card = wrapper.getComponent(MediaCard)

    await card.trigger('click')
    expect(detailItem(wrapper)?.resourceId).toBe('locale-game')
    expect(card.props('aggregateTypeLabel')).toBe(i18n.global.t('home.typeGames'))

    i18n.global.locale.value = 'en'
    await nextTick()

    expect(detailItem(wrapper)?.resourceId).toBe('locale-game')
    expect(card.props('aggregateTypeLabel')).toBe(i18n.global.t('home.typeGames'))
    expect(wrapper.find('[data-testid="resource-type-label"]').text()).toContain(i18n.global.t('home.typeGames'))
    expect(wrapper.find('.resource-library-aggregate-detail__section-title').text())
      .toBe(i18n.global.t('views.resourceLibraryAggregate.detail.description'))
  })

  it('keeps Tag activation separate from card selection and honors an explicit right-panel close', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok([
          row('game-1', 'First game', 'game', ['RPG']),
          row('game-2', 'Second game', 'game', ['Action']),
        ])
      : ok([]))
    const { wrapper, router } = await mountScope(api, ['games'])
    const routePush = vi.spyOn(router, 'push')
    const firstCard = wrapper.findAllComponents(MediaCard)
      .find((card) => card.attributes('data-resource-id') === 'game-1')
    if (firstCard === undefined) throw new Error('Expected the first game card')
    const firstTag = firstCard.find('.media-tag-clickable')

    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await firstTag.trigger('click')
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await wrapper.find('[data-testid="resource-library-clear-tags"]').trigger('click')

    await firstCard.find('.media-tag-clickable').trigger('keydown', { key: 'Enter' })
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(firstCard.props('isDetailSelected')).toBe(false)
    await wrapper.find('[data-testid="resource-library-clear-tags"]').trigger('click')

    const secondCard = wrapper.findAllComponents(MediaCard)
      .find((card) => card.attributes('data-resource-id') === 'game-2')
    if (secondCard === undefined) throw new Error('Expected the second game card')
    await secondCard.find('.media-tag-clickable').trigger('keydown', { key: ' ' })
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(secondCard.props('isDetailSelected')).toBe(false)
    await wrapper.find('[data-testid="resource-library-clear-tags"]').trigger('click')
    expect(routePush).not.toHaveBeenCalled()

    const currentFirstCard = wrapper.findAllComponents(MediaCard)
      .find((card) => card.attributes('data-resource-id') === 'game-1')
    const currentSecondCard = wrapper.findAllComponents(MediaCard)
      .find((card) => card.attributes('data-resource-id') === 'game-2')
    if (currentFirstCard === undefined || currentSecondCard === undefined) {
      throw new Error('Expected both current game cards after clearing Tag filters')
    }

    await currentFirstCard.trigger('keydown', { key: 'Enter' })
    expect(detailItem(wrapper)?.resourceId).toBe('game-1')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    await currentSecondCard.trigger('keydown', { key: ' ' })
    expect(detailItem(wrapper)?.resourceId).toBe('game-2')
    expect(currentFirstCard.props('isDetailSelected')).toBe(false)
    expect(currentSecondCard.props('isDetailSelected')).toBe(true)
    await wrapper.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)

    await currentFirstCard.trigger('click')
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(currentFirstCard.props('isDetailSelected')).toBe(true)
    expect(currentSecondCard.props('isDetailSelected')).toBe(false)

    await wrapper.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(detailItem(wrapper)?.resourceId).toBe('game-1')
  })

  it.each([
    ['unknown transient request', null],
    ['saved right-open preference', { rightOpen: true }],
  ] as const)('clears filtered and reloaded selections with %s panel memory', async (_memoryCase, savedLayout) => {
    let gamesLoad = 0
    const api = makeApi(async (pageId) => {
      if (pageId === 'games') {
        gamesLoad += 1
        return ok(gamesLoad === 1
          ? [
              row('same-key', 'Before reload', 'game', ['Keep', 'Retired']),
              row('other-key', 'Other game', 'game', ['Other']),
            ]
          : [row('same-key', 'After reload', 'game', ['Keep'])])
      }
      return gamesLoad === 1 ? fail('images unavailable') : ok([])
    })
    if (savedLayout !== null) {
      panelLayoutMocks.storage.set('resource-library:aggregate', { ...savedLayout })
    }
    const { wrapper } = await mountScope(api, ['games', 'images'])
    const card = wrapper.findComponent(MediaCard)

    await card.trigger('click')
    expect(detailItem(wrapper)?.resource.resourceType.value).toBe('game')
    const otherTag = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((button) => button.text().includes('Other'))
    if (otherTag === undefined) throw new Error('Expected the initial Other tag facet')
    await otherTag.trigger('click')
    expect(detailItem(wrapper)).toBeNull()
    await wrapper.find('[data-testid="resource-library-clear-filters"]').trigger('click')

    const restoredCard = wrapper.findAllComponents(MediaCard)
      .find((candidate) => candidate.attributes('data-resource-id') === 'same-key')
    if (restoredCard === undefined) throw new Error('Expected the original card after clearing filters')
    await restoredCard.trigger('click')
    expect(detailItem(wrapper)?.resource.name.value).toBe('Before reload')
    const partialRetry = wrapper.find('.resource-library-scope__partial-warning button')
    await partialRetry.trigger('click')
    await drainAsyncWork()
    expect(detailItem(wrapper)).toBeNull()
    expect(wrapper.text()).not.toContain('Before reload')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(savedLayout !== null)
    expect(panelLayoutMocks.save).not.toHaveBeenCalled()

    if (savedLayout === null) {
      await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
      await drainAsyncWork()
      expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
      expect(detailItem(wrapper)).toBeNull()
      expect(wrapper.findComponent(ResourceLibraryAggregateDetailProjection).text()).toContain('选择资源查看详情')
      expect(panelLayoutMocks.save).toHaveBeenCalledWith('resource-library:aggregate', { rightOpen: true })
    } else {
      expect(wrapper.findComponent(ResourceLibraryAggregateDetailProjection).text()).toContain('选择资源查看详情')
    }
  })

  it('shows partial, total-failure, retry, empty-facet, and zero-result states from the real controller', async () => {
    let gamesLoad = 0
    const api = makeApi(async (pageId) => {
      if (pageId === 'games') {
        gamesLoad += 1
        if (gamesLoad === 1) return ok([row('game-1', 'Recovered game', 'game')])
        if (gamesLoad === 2) return fail('games unavailable')
        return ok([row('game-2', 'Recovered game', 'game')])
      }
      if (gamesLoad < 3) return fail('images unavailable')
      return ok([])
    })
    const { wrapper } = await mountScope(api, ['games', 'images'])

    expect(wrapper.find('.resource-library-scope__partial-warning').exists()).toBe(true)
    expect(wrapper.text()).toContain('1 个分类页面加载失败')
    await wrapper.find('.resource-library-scope__partial-warning button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.resource-library-scope__error').exists()).toBe(true)
    expect(wrapper.text()).toContain('资源库加载失败')

    await wrapper.find('.resource-library-scope__error button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.resource-library-scope__error').exists()).toBe(false)
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(1)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(6)
  })

  it('shows honest empty facets and an empty-state message when successful pages return no resources', async () => {
    const api = makeApi(async () => ok([]))
    const { wrapper } = await mountScope(api, ['games'])

    expect(wrapper.find('[data-testid="resource-library-type-games"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('当前没有可筛选的大类。')
    expect(wrapper.text()).toContain('当前范围没有可筛选的 Tag。')
    expect(wrapper.text()).toContain('暂无资源')
    expect(wrapper.find('[data-testid="resource-library-previous-page"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="resource-library-next-page"]').attributes('disabled')).toBeDefined()
  })

  it.each([
    [1440, 'desktop'],
    [1100, 'tablet'],
    [800, 'compact'],
  ] as const)('reuses the shared shell structure and panel controls at %i px', async (width, expectedMode) => {
    const api = makeApi(async () => ok([]))
    const { wrapper } = await mountScope(api, [], width)
    const shell = wrapper.find('.adaptive-workspace-shell')

    expect(shell.attributes('data-viewport-mode')).toBe(expectedMode)
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)

    if (width === 800) {
      await wrapper.find('.adaptive-workspace-shell__overlay-close').trigger('click')
    } else {
      await wrapper.find('.adaptive-workspace-shell__toggle--left').trigger('click')
    }
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)

    await wrapper.find('.adaptive-workspace-shell__toggle--left').trigger('click')
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
  })

  it('uses the shared native input for aggregate search and preserves Chinese IME, same-value paging, and clear focus', async () => {
    const api = makeApi(async () => ok(Array.from({ length: 30 }, (_, index) =>
      row(`g${index}`, `游戏 ${String(index).padStart(2, '0')}`, 'game'))))
    const { wrapper } = await mountScope(api, ['games'])
    const searchField = wrapper.getComponent(AppSearchField)
    const search = wrapper.get<HTMLInputElement>('[data-testid="resource-library-search"]')

    expect(search.element.tagName).toBe('INPUT')
    expect(searchField.find('.app-search-field__input').element).toBe(search.element)
    expect(search.attributes('type')).toBe('search')
    expect(search.attributes('aria-label')).toBe(i18n.global.t('views.resourceLibraryAggregate.searchLabel'))
    expect(searchField.find('.app-search-field__clear').exists()).toBe(false)
    const searchLabel = wrapper.findAll('label[for]')
      .find((label) => label.attributes('for') === search.attributes('id'))
    expect(searchLabel).toBeDefined()
    expect(searchLabel?.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.searchLabel'))

    const initialReadCount = api.sqliteGetPageData.mock.calls.length
    search.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    search.element.value = '游戏'
    search.element.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(search.element.value).toBe('游戏')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(24)
    expect(wrapper.text()).toContain('第 1 / 2 页')
    expect(wrapper.find('[data-testid="resource-library-clear-search"]').exists()).toBe(true)

    search.element.dispatchEvent(new Event('compositionend', { bubbles: true }))
    await drainAsyncWork()
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(24)
    expect(wrapper.text()).toContain('第 1 / 2 页')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(initialReadCount)

    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(6)
    expect(wrapper.text()).toContain('第 2 / 2 页')

    search.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    search.element.value = '游戏'
    search.element.dispatchEvent(new Event('input', { bubbles: true }))
    search.element.dispatchEvent(new Event('compositionend', { bubbles: true }))
    await drainAsyncWork()
    expect(wrapper.findAllComponents(MediaCard)).toHaveLength(6)
    expect(wrapper.text()).toContain('第 2 / 2 页')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(initialReadCount)

    await wrapper.get('[data-testid="resource-library-clear-search"]').trigger('click')
    expect(search.element.value).toBe('')
    expect(document.activeElement).toBe(search.element)
    expect(wrapper.find('[data-testid="resource-library-clear-search"]').exists()).toBe(false)
  })

  it('keeps the search label associated with a unique input in each aggregate instance', async () => {
    const api = makeApi(async () => ok([]))
    installControlledMatchMedia(1440)
    vi.spyOn(pageConfigLoader, 'getAllPageConfigs').mockReturnValue(typeCapsuleMetadata)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/resource-library', name: 'resource-library', component: EmptyRoute },
        { path: '/category-center', name: 'category-center', component: EmptyRoute },
      ],
    })
    await router.push({ name: 'resource-library' })
    const pinia = createPinia()
    setActivePinia(pinia)
    const pageConfigSource = makePageConfigSource([])
    const host = defineComponent({
      name: 'TwoResourceLibraryAggregateScopes',
      setup: () => () => h('div', [
        h(ResourceLibraryAggregateScope, { api, pageConfigSource }),
        h(ResourceLibraryAggregateScope, { api, pageConfigSource }),
      ]),
    })
    const wrapper = mount(host, {
      global: {
        plugins: [pinia, i18n, router],
        components: {
          'fun-card': FunCard,
          'fun-tag': FunTag,
        },
      },
      attachTo: document.body,
    })
    mounted.push(wrapper)
    await drainAsyncWork()

    const inputs = wrapper.findAll('[data-testid="resource-library-search"]')
    const labels = wrapper.findAll('label[for]')
    expect(inputs).toHaveLength(2)
    expect(wrapper.findAllComponents(AppSearchField)).toHaveLength(2)
    const inputIds = inputs.map((input) => input.attributes('id'))
    expect(inputIds.every((id) => id !== undefined && id.length > 0)).toBe(true)
    expect(new Set(inputIds).size).toBe(2)
    for (const id of inputIds) {
      expect(labels.filter((label) => label.attributes('for') === id)).toHaveLength(1)
    }
  })
})
