import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import {
  defineComponent,
  nextTick,
  type App,
  type ComponentPublicInstance,
  type Plugin,
} from 'vue'
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import ResourceLibraryAggregateScope from '../../components/resource-library/ResourceLibraryAggregateScope.vue'
import {
  type ResourceLibraryPageConfigSource,
  type ResourceLibraryPageDataApi,
  type ResourceLibraryPageDataResult,
} from '../../composables/useResourceLibraryAggregate'
import type { PageConfig, PageConfigMeta } from '../../configs/pages/PageConfigLoader'
import i18n from '../../locales'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'
import { __resetWorkspacePanelSessionForTest } from '../../composables/useWorkspacePanels'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../../utils/SaveManager'

const pageConfigHarness = vi.hoisted(() => {
  let metadata: PageConfigMeta[] = []
  const getAllPageConfigs = vi.fn<() => PageConfigMeta[]>(() => [...metadata])
  const getPageConfigById = vi.fn<(id: string) => PageConfigMeta | undefined>(
    (id) => metadata.find((meta) => meta.config.id === id),
  )
  const getVisiblePageConfigs = vi.fn<() => PageConfigMeta[]>(
    () => metadata.filter((meta) => meta.isHidden !== true),
  )
  const pageConfigLoader = { getAllPageConfigs, getPageConfigById, getVisiblePageConfigs }

  class SyntheticPageConfigLoader {
    static getInstance(): typeof pageConfigLoader {
      return pageConfigLoader
    }

    getAllPageConfigs(): PageConfigMeta[] {
      return pageConfigLoader.getAllPageConfigs()
    }

    getPageConfigById(id: string): PageConfigMeta | undefined {
      return pageConfigLoader.getPageConfigById(id)
    }

    getVisiblePageConfigs(): PageConfigMeta[] {
      return pageConfigLoader.getVisiblePageConfigs()
    }
  }

  return {
    setMetadata(next: PageConfigMeta[]): void {
      metadata = [...next]
    },
    getAllPageConfigs,
    getPageConfigById,
    getVisiblePageConfigs,
    pageConfigLoader,
    SyntheticPageConfigLoader,
  }
})

vi.mock('../../configs/pages/PageConfigLoader', () => ({
  PageConfigLoader: pageConfigHarness.SyntheticPageConfigLoader,
  pageConfigLoader: pageConfigHarness.pageConfigLoader,
  getAllPageConfigs: pageConfigHarness.getAllPageConfigs,
  getPageConfigById: pageConfigHarness.getPageConfigById,
  getVisiblePageConfigs: pageConfigHarness.getVisiblePageConfigs,
}))

const workspaceLayoutHarness = vi.hoisted(() => {
  const layouts = new Map<string, WorkspaceLayoutPreference>()
  const getWorkspaceLayout = vi.fn<(surfaceKey: string) => Promise<WorkspaceLayoutPreference | null>>(
    async (surfaceKey) => {
      const layout = layouts.get(surfaceKey)
      return layout === undefined ? null : { ...layout }
    },
  )
  const saveWorkspaceLayout = vi.fn<(
    surfaceKey: string,
    patch: WorkspaceLayoutPatch,
  ) => Promise<boolean>>(async (surfaceKey, patch) => {
    layouts.set(surfaceKey, { ...(layouts.get(surfaceKey) ?? {}), ...patch })
    return true
  })

  return {
    layouts,
    getWorkspaceLayout,
    saveWorkspaceLayout,
    reset(): void {
      layouts.clear()
      getWorkspaceLayout.mockReset()
      getWorkspaceLayout.mockImplementation(async (surfaceKey) => {
        const layout = layouts.get(surfaceKey)
        return layout === undefined ? null : { ...layout }
      })
      saveWorkspaceLayout.mockReset()
      saveWorkspaceLayout.mockImplementation(async (surfaceKey, patch) => {
        layouts.set(surfaceKey, { ...(layouts.get(surfaceKey) ?? {}), ...patch })
        return true
      })
    },
  }
})

vi.mock('../../utils/SaveManager', () => ({
  default: {
    getWorkspaceLayout: workspaceLayoutHarness.getWorkspaceLayout,
    saveWorkspaceLayout: workspaceLayoutHarness.saveWorkspaceLayout,
  },
}))

interface PageDefinition {
  id: string
  name: string
  resourceTypes: string[]
}

interface ApiFixture {
  api: ResourceLibraryPageDataApi
  sqliteGetPageData: Mock<ResourceLibraryPageDataApi['sqliteGetPageData']>
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

interface OwnedFixture {
  host: HTMLDivElement
  app?: App
  appMountContainer?: () => Element | undefined
  appMountCallCount?: () => number
  appUnmountCallCount?: () => number
  api?: ResourceLibraryPageDataApi
  history?: RouterHistory
  router?: Router
  wrapper?: VueWrapper
  pinia?: Pinia
  pendingReads: Promise<unknown>[]
  releasePendingReads: Array<() => void>
  restoreOwnedGlobals: Array<() => void>
  rootMountedFailureCount: number
}

class OwnedFixtureCleanupError extends Error {
  readonly cleanupErrors: readonly unknown[]

  constructor(errors: readonly unknown[]) {
    const details = errors.map((error) => error instanceof Error ? error.message : String(error)).join(' | ')
    super(`Resource-library contract fixture cleanup failed: ${details}`)
    this.name = 'OwnedFixtureCleanupError'
    this.cleanupErrors = [...errors]
  }
}

const PAGE_DEFINITIONS: Record<string, PageDefinition> = {
  games: { id: 'games', name: 'Games', resourceTypes: ['Game'] },
  images: { id: 'images', name: 'Images', resourceTypes: ['Manga'] },
  software: { id: 'software', name: 'Software', resourceTypes: ['Software'] },
}

const EmptyRoute = defineComponent({
  name: 'ResourceLibraryContractRoute',
  setup: () => () => null,
})

const ownedFixtures = new Set<OwnedFixture>()
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let previousPinia: Pinia | undefined

function definitionFor(id: string): PageDefinition {
  const definition = PAGE_DEFINITIONS[id]
  if (definition === undefined) throw new Error(`No synthetic page config exists for ${id}`)
  return definition
}

function pageConfigMeta(id: string, order: number): PageConfigMeta {
  const definition = definitionFor(id)
  const config: PageConfig = {
    id: definition.id,
    name: definition.name,
    icon: definition.id,
    settingsKey: definition.id,
    defaultPageSize: 24,
    resourceTypes: [...definition.resourceTypes],
    displayLayoutConfig: { minWidth: 0, maxWidth: 1440 },
    sortOptions: [],
    emptyStateConfig: {
      icon: definition.id,
      title: `${definition.name} empty`,
      description: '',
      buttonText: '',
      buttonAction: '',
    },
    toolbarConfig: { items: [] },
    dialogConfig: { addTitle: '', editTitle: '', addButtonText: '', editButtonText: '' },
    filterConfig: [],
  }
  return { config, order }
}

function pageConfigSource(pageIds: readonly string[]): ResourceLibraryPageConfigSource {
  const configs = pageIds.map((id, order) => pageConfigMeta(id, order).config)
  return {
    getPageConfigs: () => configs.map((config) => ({
      id: config.id,
      name: config.name,
      resourceTypes: [...config.resourceTypes],
    })),
  }
}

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
): Record<string, unknown> {
  return {
    id,
    name,
    resourceType,
    tags: [...tags],
    description: `${name} description`,
  }
}

function makeApi(
  readPage: (pageId: string, requestNumber: number) => Promise<ResourceLibraryPageDataResult>,
): ApiFixture {
  const requestNumbers = new Map<string, number>()
  const sqliteGetPageData = vi.fn<ResourceLibraryPageDataApi['sqliteGetPageData']>((pageId) => {
    const requestNumber = (requestNumbers.get(pageId) ?? 0) + 1
    requestNumbers.set(pageId, requestNumber)
    return readPage(pageId, requestNumber)
  })
  return { api: { sqliteGetPageData }, sqliteGetPageData }
}

function deferred<T>(): Deferred<T> {
  let settle: ((value: T) => void) | undefined
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return {
    promise,
    resolve(value) {
      const resolvePromise = settle
      settle = undefined
      resolvePromise?.(value)
    },
  }
}

function ownFixture(
  api: ResourceLibraryPageDataApi,
  deferredReads: readonly Deferred<ResourceLibraryPageDataResult>[],
): OwnedFixture {
  const host = document.createElement('div')
  const owner: OwnedFixture = {
    host,
    api,
    pendingReads: [],
    releasePendingReads: [],
    restoreOwnedGlobals: [],
    rootMountedFailureCount: 0,
  }
  ownedFixtures.add(owner)
  for (const pending of deferredReads) {
    owner.pendingReads.push(pending.promise)
    owner.releasePendingReads.push(() => pending.resolve(fail('owned fixture released')))
  }
  document.body.appendChild(host)
  return owner
}

function installControlledMatchMedia(owner: OwnedFixture, width: number): void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  owner.restoreOwnedGlobals.push(() => {
    if (previousDescriptor !== undefined) Object.defineProperty(window, 'matchMedia', previousDescriptor)
    else Reflect.deleteProperty(window, 'matchMedia')
  })
  const matchMedia: typeof window.matchMedia = (query) => {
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
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountScope(
  api: ApiFixture,
  pageIds: readonly string[],
  deferredReads: readonly Deferred<ResourceLibraryPageDataResult>[] = [],
  rootMountedFailure?: Error,
) {
  const owner = ownFixture(api.api, deferredReads)
  pageConfigHarness.setMetadata(pageIds.map((id, order) => pageConfigMeta(id, order)))
  installControlledMatchMedia(owner, 1440)

  const history = createMemoryHistory()
  owner.history = history
  const routes: RouteRecordRaw[] = [
    { path: '/resource-library', name: 'resource-library', component: EmptyRoute },
    { path: '/category-center', name: 'category-center', component: EmptyRoute },
    { path: '/games', name: 'games', component: EmptyRoute },
    { path: '/images', name: 'images', component: EmptyRoute },
    { path: '/software', name: 'software', component: EmptyRoute },
  ]
  const router = createRouter({ history, routes })
  owner.router = router
  const routePush = vi.spyOn(router, 'push')
  await router.push({ name: 'resource-library' })
  await router.isReady()
  routePush.mockClear()

  const pinia = createPinia()
  owner.pinia = pinia
  setActivePinia(pinia)
  const appOwnershipPlugin: Plugin = {
    install(app) {
      owner.app = app
      const appMountSpy = vi.spyOn(app, 'mount')
      const appUnmountSpy = vi.spyOn(app, 'unmount')
      owner.appMountContainer = () => {
        const mountContainer = appMountSpy.mock.calls[0]?.[0]
        return mountContainer instanceof Element ? mountContainer : undefined
      }
      owner.appMountCallCount = () => appMountSpy.mock.calls.length
      owner.appUnmountCallCount = () => appUnmountSpy.mock.calls.length

      if (rootMountedFailure !== undefined) {
        app.mixin({
          mounted(this: ComponentPublicInstance) {
            if (this.$root !== this || owner.rootMountedFailureCount > 0) return
            owner.rootMountedFailureCount += 1
            throw rootMountedFailure
          },
        })
      }
    },
  }
  const wrapper = mount(ResourceLibraryAggregateScope, {
    props: { api: api.api, pageConfigSource: pageConfigSource(pageIds) },
    global: {
      plugins: [appOwnershipPlugin, pinia, i18n, router],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: owner.host,
  })
  owner.wrapper = wrapper
  await drainAsyncWork()
  return { owner, api, router, routePush, wrapper }
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (element === null) throw new Error(`Expected public DOM element ${selector}`)
  return element
}

function normalizedText(value: string | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function accessibleName(element: HTMLElement): string {
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy !== null) {
    const referencedText = labelledBy
      .split(/\s+/)
      .map((id) => normalizedText(element.ownerDocument.getElementById(id)?.textContent ?? null))
      .filter((text) => text.length > 0)
      .join(' ')
    if (referencedText.length > 0) return referencedText
  }
  const ariaLabel = normalizedText(element.getAttribute('aria-label'))
  return ariaLabel.length > 0 ? ariaLabel : normalizedText(element.textContent)
}

function elementsByAriaLabel(root: ParentNode, selector: string, label: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
    .filter((element) => element.getAttribute('aria-label') === label)
}

function tagFilterButton(root: ParentNode, tag: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-testid="resource-library-tag-filter"]'))
    .find((button) => normalizedText(button.textContent).startsWith(tag))
}

function facetCount(button: HTMLElement): string {
  return normalizedText(requiredElement<HTMLElement>(button, '.resource-library-scope__facet-count').textContent)
}

async function clickSelector(wrapper: VueWrapper, selector: string): Promise<void> {
  const target = wrapper.find(selector)
  if (!target.exists()) throw new Error(`Expected public control ${selector}`)
  await target.trigger('click')
}

async function selectValue(wrapper: VueWrapper, selector: string, value: string): Promise<void> {
  const target = wrapper.find(selector)
  if (!target.exists()) throw new Error(`Expected public select ${selector}`)
  await target.setValue(value)
}

function unmountOwnedFixture(owner: OwnedFixture): void {
  const cleanupErrors: unknown[] = []
  const wrapper = owner.wrapper
  owner.wrapper = undefined

  if (wrapper !== undefined) {
    try {
      wrapper.unmount()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  const app = owner.app
  const appUnmountCallCount = owner.appUnmountCallCount?.() ?? 0
  owner.app = undefined
  if (app !== undefined && appUnmountCallCount === 0) {
    try {
      app.unmount()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  const mountContainer = owner.appMountContainer?.()
  owner.appMountContainer = undefined
  if (mountContainer?.parentElement === owner.host) {
    try {
      mountContainer.remove()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  if (cleanupErrors.length > 0) {
    throw new OwnedFixtureCleanupError(cleanupErrors)
  }
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  previousPinia = getActivePinia()
  i18n.global.locale.value = 'zh-CN'
  pageConfigHarness.setMetadata([])
  workspaceLayoutHarness.reset()
  __resetThemeAssetsForTest()
  __resetWorkspacePanelSessionForTest()
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  const owners = Array.from(ownedFixtures).reverse()
  for (const owner of owners) {
    try {
      unmountOwnedFixture(owner)
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  for (const owner of owners) {
    for (const release of owner.releasePendingReads.splice(0)) {
      try {
        release()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
  }
  const pendingReads = owners.flatMap((owner) => owner.pendingReads)
  await Promise.allSettled(pendingReads)
  try {
    await drainAsyncWork()
  } catch (error) {
    cleanupErrors.push(error)
  }
  for (const owner of owners) {
    try {
      if (owner.router !== undefined) owner.router.listening = false
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      if (owner.history !== undefined) owner.history.destroy()
    } catch (error) {
      cleanupErrors.push(error)
    }
    for (const restore of owner.restoreOwnedGlobals.splice(0).reverse()) {
      try {
        restore()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    try {
      owner.host.remove()
    } catch (error) {
      cleanupErrors.push(error)
    }
    ownedFixtures.delete(owner)
  }

  try {
    i18n.global.locale.value = previousLocale
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    setActivePinia(previousPinia)
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    __resetThemeAssetsForTest()
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    __resetWorkspacePanelSessionForTest()
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    pageConfigHarness.setMetadata([])
    workspaceLayoutHarness.reset()
    vi.restoreAllMocks()
  } catch (error) {
    cleanupErrors.push(error)
  }

  if (cleanupErrors.length > 0) {
    throw new OwnedFixtureCleanupError(cleanupErrors)
  }
})

describe('资源库筛选与导航的公开职责合同', () => {
  it('左侧只呈现当前聚合大类筛选和范围 Tag，不显示分类页导航组', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok([row('game-1', 'Game one', 'game', ['RPG'])])
      : ok([]))
    const { wrapper } = await mountScope(api, ['games'])
    const leftPanel = requiredElement<HTMLElement>(wrapper.element, '.adaptive-workspace-shell__panel--left')
    const filters = requiredElement<HTMLElement>(leftPanel, '[role="group"]')

    expect(filters.getAttribute('aria-label')).toBe(i18n.global.t('views.resourceLibraryAggregate.filtersTitle'))
    expect(elementsByAriaLabel(
      filters,
      '[role="group"]',
      i18n.global.t('views.resourceLibraryAggregate.filterByType'),
    )).toHaveLength(1)
    expect(elementsByAriaLabel(
      filters,
      'section',
      i18n.global.t('views.resourceLibraryAggregate.tagsTitle'),
    )).toHaveLength(1)
    expect(elementsByAriaLabel(
      filters,
      '[aria-label]',
      i18n.global.t('views.resourceLibraryAggregate.categoryPagesTitle'),
    )).toHaveLength(0)
    expect(filters.querySelectorAll('button[data-testid^="type-capsule-"]')).toHaveLength(0)
    expect(requiredElement<HTMLButtonElement>(filters, '[data-testid="resource-library-type-all"]')
      .getAttribute('aria-pressed')).toBe('true')
    expect(tagFilterButton(filters, 'RPG')).toBeDefined()
  })

  it('分类中心单一辅助按钮只导航到已命名的分类中心一次', async () => {
    const api = makeApi(async () => ok([row('game-1', 'Game one', 'game')]))
    const { wrapper, router, routePush } = await mountScope(api, ['games'])
    const header = requiredElement<HTMLElement>(wrapper.element, 'header .adaptive-workspace-shell__header-content')
    const managementName = i18n.global.t('views.category-center.name')
    const managementButtons = Array.from(header.querySelectorAll<HTMLButtonElement>('button'))
      .filter((button) => accessibleName(button) === managementName)
    expect(managementButtons).toHaveLength(1)
    const readsBefore = api.sqliteGetPageData.mock.calls.length
    const managementButton = managementButtons[0]
    if (managementButton === undefined) throw new Error('Expected one category-center header button')

    managementButton.click()
    await drainAsyncWork()

    expect(routePush).toHaveBeenCalledTimes(1)
    expect(routePush).toHaveBeenCalledWith({ name: 'category-center' })
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsBefore)
  })

  it('大类与多个 Tag 只筛选当前聚合结果，计数和 facets 来自全部已载入资源', async () => {
    const games = Array.from({ length: 13 }, (_, index) => {
      const tags = index === 0 || index === 12
        ? ['Common', 'Featured', ...(index === 12 ? ['Tail'] : [])]
        : ['Common']
      return row(`game-${String(index).padStart(2, '0')}`, `Game ${String(index).padStart(2, '0')}`, 'game', tags)
    })
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(games)
      : pageId === 'images'
        ? ok([row('manga-1', 'Manga one', 'manga', ['Shared'])])
        : ok([]))
    const { wrapper, routePush } = await mountScope(api, ['games', 'images'])
    const readsAfterLoad = api.sqliteGetPageData.mock.calls.length

    await selectValue(wrapper, '[data-testid="resource-library-page-size"]', '12')
    await clickSelector(wrapper, '[data-testid="resource-library-type-games"]')

    const gameType = requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-games"]')
    const mangaType = requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-manga"]')
    expect(gameType.getAttribute('aria-pressed')).toBe('true')
    expect(facetCount(gameType)).toBe('13')
    expect(facetCount(mangaType)).toBe('1')
    expect(wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(12)
    expect(wrapper.element.querySelector('[data-resource-id="game-12"]')).toBeNull()
    const tail = tagFilterButton(wrapper.element, 'Tail')
    if (tail === undefined) throw new Error('Expected Tail from the complete games scope')
    expect(facetCount(tail)).toBe('1')

    const common = tagFilterButton(wrapper.element, 'Common')
    if (common === undefined) throw new Error('Expected Common from the complete games scope')
    common.click()
    await nextTick()
    const featured = tagFilterButton(wrapper.element, 'Featured')
    if (featured === undefined) throw new Error('Expected Featured from the complete games scope')
    featured.click()
    await nextTick()

    expect(wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(2)
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 2 }))
    expect(tagFilterButton(wrapper.element, 'Tail')?.getAttribute('aria-pressed')).toBe('false')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()
  })

  it('切换大类保留共同 Tag 并剪除缺失 Tag，清除 Tag 保留类型排序与页大小', async () => {
    const games = Array.from({ length: 13 }, (_, index) => row(
      `game-${String(index).padStart(2, '0')}`,
      `Game ${String(index).padStart(2, '0')}`,
      'game',
      index === 0 ? ['Keep', 'Retired'] : ['Keep'],
    ))
    const manga = Array.from({ length: 13 }, (_, index) => row(
      `manga-${String(index).padStart(2, '0')}`,
      `Manga ${String(index).padStart(2, '0')}`,
      'manga',
      ['Keep'],
    ))
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(games)
      : pageId === 'images'
        ? ok(manga)
        : ok([]))
    const { wrapper, routePush } = await mountScope(api, ['games', 'images'])
    const readsAfterLoad = api.sqliteGetPageData.mock.calls.length

    await selectValue(wrapper, '[data-testid="resource-library-page-size"]', '12')
    await selectValue(wrapper, '[data-testid="resource-library-sort"]', 'resourceType:desc')
    await clickSelector(wrapper, '[data-testid="resource-library-type-games"]')
    const keep = tagFilterButton(wrapper.element, 'Keep')
    if (keep === undefined) throw new Error('Expected Keep in the initial game scope')
    keep.click()
    await nextTick()
    const retired = tagFilterButton(wrapper.element, 'Retired')
    if (retired === undefined) throw new Error('Expected Retired in the initial game scope')
    retired.click()
    await nextTick()
    expect(tagFilterButton(wrapper.element, 'Keep')?.getAttribute('aria-pressed')).toBe('true')
    expect(tagFilterButton(wrapper.element, 'Retired')?.getAttribute('aria-pressed')).toBe('true')

    await clickSelector(wrapper, '[data-testid="resource-library-type-manga"]')

    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-manga"]')
      .getAttribute('aria-pressed')).toBe('true')
    expect(tagFilterButton(wrapper.element, 'Keep')?.getAttribute('aria-pressed')).toBe('true')
    expect(tagFilterButton(wrapper.element, 'Retired')).toBeUndefined()
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-sort"]').value)
      .toBe('resourceType:desc')
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-page-size"]').value)
      .toBe('12')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 1, pages: 2 }))
    expect(wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(12)

    await clickSelector(wrapper, '[data-testid="resource-library-next-page"]')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 2, pages: 2 }))
    await clickSelector(wrapper, '[data-testid="resource-library-clear-tags"]')

    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-manga"]')
      .getAttribute('aria-pressed')).toBe('true')
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-sort"]').value)
      .toBe('resourceType:desc')
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-page-size"]').value)
      .toBe('12')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 1, pages: 2 }))
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 13 }))
    expect(wrapper.find('[data-testid="resource-library-clear-tags"]').exists()).toBe(false)
    expect(tagFilterButton(wrapper.element, 'Keep')?.getAttribute('aria-pressed')).toBe('false')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()
  })

  it('清除全部筛选恢复所有大类与第一页，同时保留排序和每页条数', async () => {
    const games = Array.from({ length: 13 }, (_, index) => row(
      `game-${String(index).padStart(2, '0')}`,
      `Game ${String(index).padStart(2, '0')}`,
      'game',
      ['Shared'],
    ))
    const manga = Array.from({ length: 13 }, (_, index) => row(
      `manga-${String(index).padStart(2, '0')}`,
      `Manga ${String(index).padStart(2, '0')}`,
      'manga',
      ['Shared'],
    ))
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(games)
      : pageId === 'images'
        ? ok(manga)
        : ok([]))
    const { wrapper, routePush } = await mountScope(api, ['games', 'images'])
    const readsAfterLoad = api.sqliteGetPageData.mock.calls.length

    await selectValue(wrapper, '[data-testid="resource-library-page-size"]', '12')
    await selectValue(wrapper, '[data-testid="resource-library-sort"]', 'name:desc')
    await clickSelector(wrapper, '[data-testid="resource-library-type-games"]')
    const sharedTag = tagFilterButton(wrapper.element, 'Shared')
    if (sharedTag === undefined) throw new Error('Expected Shared in the active type range')
    sharedTag.click()
    await nextTick()
    await clickSelector(wrapper, '[data-testid="resource-library-next-page"]')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 2, pages: 2 }))

    await clickSelector(wrapper, '[data-testid="resource-library-clear-filters"]')

    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-all"]')
      .getAttribute('aria-pressed')).toBe('true')
    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-games"]')
      .getAttribute('aria-pressed')).toBe('false')
    expect(tagFilterButton(wrapper.element, 'Shared')?.getAttribute('aria-pressed')).toBe('false')
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-sort"]').value)
      .toBe('name:desc')
    expect(requiredElement<HTMLSelectElement>(wrapper.element, '[data-testid="resource-library-page-size"]').value)
      .toBe('12')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 1, pages: 3 }))
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 26 }))
    expect(wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(12)
    expect(facetCount(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-games"]')))
      .toBe('13')
    expect(facetCount(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-type-manga"]')))
      .toBe('13')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()
  })

  it('分页位于集合之后、边界按钮正确，换页会清除详情选择', async () => {
    const games = Array.from({ length: 25 }, (_, index) => row(
      `game-${String(index).padStart(2, '0')}`,
      `Game ${String(index).padStart(2, '0')}`,
      'game',
    ))
    const api = makeApi(async (pageId) => pageId === 'games' ? ok(games) : ok([]))
    const { wrapper, routePush } = await mountScope(api, ['games'])
    const readsAfterLoad = api.sqliteGetPageData.mock.calls.length
    const collection = requiredElement<HTMLElement>(
      wrapper.element,
      `section[aria-label="${i18n.global.t('views.resourceLibraryAggregate.collectionLabel')}"]`,
    )
    const pagination = requiredElement<HTMLElement>(
      wrapper.element,
      `nav[aria-label="${i18n.global.t('views.resourceLibraryAggregate.paginationLabel')}"]`,
    )
    expect(collection.compareDocumentPosition(pagination) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    await selectValue(wrapper, '[data-testid="resource-library-page-size"]', '12')
    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-previous-page"]')
      .disabled).toBe(true)
    const firstCard = requiredElement<HTMLElement>(wrapper.element, '[data-resource-id="game-00"]')
    firstCard.click()
    await drainAsyncWork()
    expect(requiredElement<HTMLElement>(wrapper.element, '[data-testid="resource-name"]').textContent)
      .toBe('Game 00')

    await clickSelector(wrapper, '[data-testid="resource-library-next-page"]')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 2, pages: 3 }))
    expect(wrapper.element.querySelector('[data-testid="aggregate-detail-item"]')).toBeNull()
    expect(wrapper.element.querySelector('[data-testid="resource-name"]')).toBeNull()
    await clickSelector(wrapper, '[data-testid="resource-library-next-page"]')
    expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.pageStatus', { page: 3, pages: 3 }))
    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-next-page"]')
      .disabled).toBe(true)
    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-previous-page"]')
      .disabled).toBe(false)
    await clickSelector(wrapper, '[data-testid="resource-library-previous-page"]')
    await clickSelector(wrapper, '[data-testid="resource-library-previous-page"]')
    expect(requiredElement<HTMLButtonElement>(wrapper.element, '[data-testid="resource-library-previous-page"]')
      .disabled).toBe(true)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()
  })

  it('同 id 跨类型保持独立详情，Tag 点击只筛选且聚合卡片不暴露资源动作', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok([row('shared-id', 'Game title', 'game', ['RPG'])])
      : pageId === 'images'
        ? ok([row('shared-id', 'Manga title', 'manga', ['Mystery'])])
        : ok([]))
    const { wrapper, routePush } = await mountScope(api, ['games', 'images'])
    const readsAfterLoad = api.sqliteGetPageData.mock.calls.length
    const gameCard = requiredElement<HTMLElement>(
      wrapper.element,
      '[data-resource-id="shared-id"][data-resource-type="games"]',
    )
    const mangaCard = requiredElement<HTMLElement>(
      wrapper.element,
      '[data-resource-id="shared-id"][data-resource-type="manga"]',
    )
    expect(gameCard.getAttribute('role')).toBe('group')
    expect(mangaCard.getAttribute('role')).toBe('group')
    expect(gameCard.querySelector('button')).toBeNull()
    expect(mangaCard.querySelector('button')).toBeNull()

    const gameTag = requiredElement<HTMLElement>(gameCard, '[role="button"]')
    gameTag.click()
    await drainAsyncWork()
    expect(wrapper.element.querySelector('[data-testid="aggregate-detail-item"]')).toBeNull()
    expect(wrapper.element.querySelector('[data-testid="resource-name"]')).toBeNull()
    expect(wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(1)
    expect(tagFilterButton(wrapper.element, 'RPG')?.getAttribute('aria-pressed')).toBe('true')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()

    await clickSelector(wrapper, '[data-testid="resource-library-clear-tags"]')
    requiredElement<HTMLElement>(wrapper.element, '[data-resource-id="shared-id"][data-resource-type="games"]').click()
    await drainAsyncWork()
    expect(requiredElement<HTMLElement>(wrapper.element, '[data-testid="resource-name"]').textContent)
      .toBe('Game title')
    expect(requiredElement<HTMLElement>(wrapper.element, '[data-testid="resource-type-label"]').textContent)
      .toContain(i18n.global.t('home.typeGames'))

    requiredElement<HTMLElement>(wrapper.element, '[data-resource-id="shared-id"][data-resource-type="manga"]').click()
    await drainAsyncWork()
    expect(requiredElement<HTMLElement>(wrapper.element, '[data-testid="resource-name"]').textContent)
      .toBe('Manga title')
    expect(requiredElement<HTMLElement>(wrapper.element, '[data-testid="resource-type-label"]').textContent)
      .toContain(i18n.global.t('home.typeManga'))
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterLoad)
    expect(routePush).not.toHaveBeenCalled()
  })

  it('部分页面失败保留可用结果并能重试，卸载后完成的受控读取不回写', async () => {
    const recoveredApi = makeApi((pageId, requestNumber) => {
      if (pageId === 'games') return Promise.resolve(ok([row('game-recovered', 'Recovered game', 'game')]))
      return Promise.resolve(requestNumber === 1
        ? fail('images unavailable')
        : ok([row('manga-recovered', 'Recovered manga', 'manga')]))
    })
    const recovered = await mountScope(recoveredApi, ['games', 'images'])
    expect(recovered.wrapper.find('.resource-library-scope__partial-warning').exists()).toBe(true)
    expect(recovered.wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(1)
    expect(recovered.wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 1 }))

    await clickSelector(recovered.wrapper, '.resource-library-scope__partial-warning button')
    await drainAsyncWork()
    expect(recovered.wrapper.find('.resource-library-scope__partial-warning').exists()).toBe(false)
    expect(recovered.wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(2)
    expect(recovered.wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 2 }))
    expect(recoveredApi.sqliteGetPageData).toHaveBeenCalledTimes(4)
    expect(recovered.routePush).not.toHaveBeenCalled()
    unmountOwnedFixture(recovered.owner)
    expect(recovered.owner.appMountCallCount?.()).toBe(1)
    expect(recovered.owner.appUnmountCallCount?.()).toBe(1)
    expect(recovered.owner.host.childElementCount).toBe(0)

    __resetWorkspacePanelSessionForTest()
    const pending = deferred<ResourceLibraryPageDataResult>()
    const pendingApi = makeApi((pageId) => pageId === 'games'
      ? Promise.resolve(ok([row('game-before-unmount', 'Before unmount', 'game')]))
      : pending.promise)
    const delayed = await mountScope(pendingApi, ['games', 'images'], [pending])
    expect(delayed.wrapper.element.querySelectorAll('[data-resource-id]')).toHaveLength(0)
    expect(pendingApi.sqliteGetPageData).toHaveBeenCalledTimes(2)
    unmountOwnedFixture(delayed.owner)
    pending.resolve(ok([row('late-manga', 'Late manga', 'manga')]))
    await Promise.allSettled(delayed.owner.pendingReads)
    await drainAsyncWork()

    expect(delayed.owner.host.childElementCount).toBe(0)
    expect(pendingApi.sqliteGetPageData).toHaveBeenCalledTimes(2)
    expect(delayed.routePush).not.toHaveBeenCalled()

    const ownersBeforeMountedFailure = new Set(ownedFixtures)
    const mountedFailure = new Error('owned fixture root mounted failure')
    const mountedFailureApi = makeApi(() => Promise.resolve(ok([])))
    await expect(mountScope(mountedFailureApi, ['games'], [], mountedFailure))
      .rejects.toBe(mountedFailure)

    const partialOwners = Array.from(ownedFixtures)
      .filter((owner) => !ownersBeforeMountedFailure.has(owner))
    expect(partialOwners).toHaveLength(1)
    const partialOwner = partialOwners[0]
    if (partialOwner === undefined) throw new Error('Expected the mounted-failure fixture owner')
    expect(partialOwner.rootMountedFailureCount).toBe(1)
    expect(partialOwner.wrapper).toBeUndefined()
    expect(partialOwner.app).toBeDefined()
    expect(partialOwner.appMountCallCount?.()).toBe(1)
    expect(partialOwner.appUnmountCallCount?.()).toBe(0)
    expect(partialOwner.appMountContainer?.()?.parentElement).toBe(partialOwner.host)

    unmountOwnedFixture(partialOwner)
    expect(partialOwner.appUnmountCallCount?.()).toBe(1)
    expect(partialOwner.host.childElementCount).toBe(0)
  })
})
