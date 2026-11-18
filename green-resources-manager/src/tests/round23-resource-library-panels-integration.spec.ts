import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent } from 'vue'
import i18n from '../locales'
import ResourceLibraryAggregateScope from '../components/resource-library/ResourceLibraryAggregateScope.vue'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import {
  type ResourceLibraryPageConfigSource,
  type ResourceLibraryPageDataApi,
  type ResourceLibraryPageDataResult,
} from '../composables/useResourceLibraryAggregate'
import { __resetWorkspacePanelSessionForTest } from '../composables/useWorkspacePanels'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import { pageConfigLoader, type PageConfigMeta } from '../configs/pages/PageConfigLoader'
import type { WorkspaceLayoutPreference } from '../utils/SaveManager'

const layoutMocks = vi.hoisted(() => {
  type Layout = {
    leftOpen?: boolean
    rightOpen?: boolean
    leftWidthRem?: number
    rightWidthRem?: number
  }
  const storage = new Map<string, Layout>()
  const load = vi.fn<(surfaceKey: string) => Promise<Layout | null>>(async (surfaceKey) => {
    const layout = storage.get(surfaceKey)
    return layout === undefined ? null : { ...layout }
  })
  const save = vi.fn<(surfaceKey: string, patch: Layout) => Promise<boolean>>(async (surfaceKey, patch) => {
    storage.set(surfaceKey, { ...(storage.get(surfaceKey) ?? {}), ...patch })
    return true
  })
  return { storage, load, save }
})

vi.mock('../utils/SaveManager', () => ({
  default: {
    getWorkspaceLayout: layoutMocks.load,
    saveWorkspaceLayout: layoutMocks.save,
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

interface MountOptions {
  api?: ApiMock
  pageIds?: readonly string[]
  viewportWidth?: number
  hostWidth?: number
  initialLayout?: WorkspaceLayoutPreference
}

interface MountedScope {
  wrapper: VueWrapper
  api: ApiMock
  media: ControlledMedia
}

interface ControlledMedia {
  setViewport(width: number): void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

interface HostWidthOverride {
  set(width: number): void
  restore(): void
}

const SURFACE_KEY = 'resource-library:aggregate'
const pageConfigs: readonly PageConfigFixture[] = [
  { id: 'games', name: 'Games', resourceTypes: ['Game'], icon: 'game' },
  { id: 'manga', name: 'Manga', resourceTypes: ['Manga'], icon: 'manga' },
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
const mountedWrappers: VueWrapper[] = []
const restorers: Array<() => void> = []
const deferredCleanups: Array<() => void> = []
const hostWidthOverrides = new WeakMap<HTMLElement, HostWidthOverride>()
let previousLocale: typeof i18n.global.locale.value
let previousRootFontSize = ''
let previousBodyCursor = ''
let previousBodyUserSelect = ''

function resetPersistenceMocks(): void {
  layoutMocks.storage.clear()
  layoutMocks.load.mockReset()
  layoutMocks.save.mockReset()
  layoutMocks.load.mockImplementation(async (surfaceKey) => {
    const layout = layoutMocks.storage.get(surfaceKey)
    return layout === undefined ? null : { ...layout }
  })
  layoutMocks.save.mockImplementation(async (surfaceKey, patch) => {
    layoutMocks.storage.set(surfaceKey, { ...(layoutMocks.storage.get(surfaceKey) ?? {}), ...patch })
    return true
  })
}

function deferred<T>(cleanupValue: T): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  deferredCleanups.push(() => resolve(cleanupValue))
  return { promise, resolve }
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function ok(data: unknown[]): ResourceLibraryPageDataResult {
  return { ok: true, data }
}

function row(
  id: string,
  name: string,
  resourceType: string,
  tags: readonly string[] = [],
): Record<string, unknown> {
  return { id, name, resourceType, tags: [...tags], description: name + ' description' }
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

function makeGames(
  count: number,
  tagsForIndex: (index: number) => readonly string[] = () => [],
): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => row(
    'game-' + index,
    'Game ' + String(index).padStart(2, '0'),
    'game',
    tagsForIndex(index),
  ))
}

function installControlledMatchMedia(initialWidth: number): ControlledMedia {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  let viewportWidth = initialWidth
  const queryLists: Array<{
    query: string
    setMatches(value: boolean): void
    dispatchChange(): void
    currentMatches(): boolean
  }> = []

  const matchesFor = (query: string, width: number): boolean => {
    if (query === '(max-width: 800px)') return width <= 800
    if (query === '(max-width: 1100px)') return width <= 1100
    return false
  }

  const matchMedia = (query: string): MediaQueryList => {
    let matches = matchesFor(query, viewportWidth)
    const eventTarget = new EventTarget()
    let onchange: ((this: MediaQueryList, event: MediaQueryListEvent) => unknown) | null = null
    Object.defineProperties(eventTarget, {
      matches: { configurable: true, enumerable: true, get: () => matches },
      media: { configurable: true, enumerable: true, value: query },
      onchange: {
        configurable: true,
        enumerable: true,
        get: () => onchange,
        set: (value) => { onchange = value },
      },
      addListener: { configurable: true, value: () => undefined },
      removeListener: { configurable: true, value: () => undefined },
    })
    const list = eventTarget as unknown as MediaQueryList
    const queryState = {
      query,
      setMatches(value: boolean) { matches = value },
      dispatchChange() {
        const event = new Event('change') as MediaQueryListEvent
        eventTarget.dispatchEvent(event)
        onchange?.call(list, event)
      },
      currentMatches() { return matches },
    }
    queryLists.push(queryState)
    return list
  }

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  })
  restorers.push(() => {
    if (originalDescriptor !== undefined) Object.defineProperty(window, 'matchMedia', originalDescriptor)
    else Reflect.deleteProperty(window, 'matchMedia')
  })

  return {
    setViewport(width: number) {
      viewportWidth = width
      for (const queryList of queryLists) {
        const next = matchesFor(queryList.query, viewportWidth)
        if (queryList.currentMatches() === next) continue
        queryList.setMatches(next)
        queryList.dispatchChange()
      }
    },
  }
}

function setHostWidth(wrapper: VueWrapper, width: number): void {
  const shell = wrapper.get('.adaptive-workspace-shell').element as HTMLElement
  let override = hostWidthOverrides.get(shell)
  if (override === undefined) {
    const originalDescriptor = Object.getOwnPropertyDescriptor(shell, 'clientWidth')
    let currentWidth = width
    override = {
      set(nextWidth) { currentWidth = nextWidth },
      restore() {
        if (originalDescriptor !== undefined) Object.defineProperty(shell, 'clientWidth', originalDescriptor)
        else Reflect.deleteProperty(shell, 'clientWidth')
      },
    }
    Object.defineProperty(shell, 'clientWidth', {
      configurable: true,
      get: () => currentWidth,
    })
    hostWidthOverrides.set(shell, override)
    restorers.push(override.restore)
  } else {
    override.set(width)
  }
  window.dispatchEvent(new Event('resize'))
}

async function mountScope(options: MountOptions = {}): Promise<MountedScope> {
  const pageIds = options.pageIds ?? ['games']
  const media = installControlledMatchMedia(options.viewportWidth ?? 1440)
  if (options.initialLayout !== undefined) {
    layoutMocks.storage.set(SURFACE_KEY, { ...options.initialLayout })
  }
  vi.spyOn(pageConfigLoader, 'getAllPageConfigs').mockReturnValue(typeCapsuleMetadata)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/resource-library', name: 'resource-library', component: EmptyRoute },
      { path: '/games', name: 'games', component: EmptyRoute },
      { path: '/manga', name: 'manga', component: EmptyRoute },
    ],
  })
  await router.push({ name: 'resource-library' })
  const pinia = createPinia()
  setActivePinia(pinia)
  const api = options.api ?? makeApi(async () => ok([]))
  const wrapper = mount(ResourceLibraryAggregateScope, {
    props: { api, pageConfigSource: makePageConfigSource(pageIds) },
    global: {
      plugins: [pinia, i18n, router],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: document.body,
  })
  mountedWrappers.push(wrapper)
  if (options.hostWidth !== undefined) setHostWidth(wrapper, options.hostWidth)
  await drainAsyncWork()
  return { wrapper, api, media }
}

function unmountScope(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

function card(wrapper: VueWrapper, resourceId: string) {
  const result = wrapper.find('[data-resource-id="' + resourceId + '"]')
  if (!result.exists()) throw new Error('Expected aggregate card ' + resourceId)
  return result
}

function pointerEvent(type: string, pointerId: number, clientX: number): PointerEvent {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, {
    pointerId: { configurable: true, value: pointerId },
    clientX: { configurable: true, value: clientX },
  })
  return event as PointerEvent
}

function dispatchPointer(target: EventTarget, type: string, pointerId: number, clientX: number): void {
  target.dispatchEvent(pointerEvent(type, pointerId, clientX))
}

function overlayPanels(wrapper: VueWrapper) {
  return wrapper.findAll('.adaptive-workspace-shell__panel--overlay')
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  previousRootFontSize = document.documentElement.style.fontSize
  previousBodyCursor = document.body.style.cursor
  previousBodyUserSelect = document.body.style.userSelect
  i18n.global.locale.value = 'zh-CN'
  document.body.replaceChildren()
  __resetThemeAssetsForTest()
  __resetWorkspacePanelSessionForTest()
  resetPersistenceMocks()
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

  for (const wrapper of mountedWrappers.splice(0).reverse()) cleanup(() => wrapper.unmount())
  for (const resolve of deferredCleanups.splice(0)) cleanup(resolve)
  try {
    await drainAsyncWork()
  } catch (error) {
    cleanupFailures.push(error)
  }
  for (const restore of restorers.splice(0).reverse()) cleanup(restore)
  cleanup(() => { document.documentElement.style.fontSize = previousRootFontSize })
  cleanup(() => { document.body.style.cursor = previousBodyCursor })
  cleanup(() => { document.body.style.userSelect = previousBodyUserSelect })
  cleanup(() => { i18n.global.locale.value = previousLocale })
  cleanup(() => __resetThemeAssetsForTest())
  cleanup(() => __resetWorkspacePanelSessionForTest())
  cleanup(() => document.body.replaceChildren())
  cleanup(() => vi.restoreAllMocks())
  resetPersistenceMocks()

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('ResourceLibraryAggregateScope mounted panel integration', () => {
  it('loads the stable surface and releases a transient detail request when the selected page changes', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    layoutMocks.load.mockImplementationOnce(() => load.promise)
    const api = makeApi(async () => ok(makeGames(24)))
    const { wrapper } = await mountScope({ api, hostWidth: 1440 })

    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('12')
    await drainAsyncWork()

    expect(layoutMocks.load).toHaveBeenCalledWith(SURFACE_KEY)
    await card(wrapper, 'game-0').trigger('click')
    await nextTick()

    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    load.resolve(null)
    await drainAsyncWork()
    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    await drainAsyncWork()

    expect(wrapper.text()).toContain('第 2 / 2 页')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(layoutMocks.save).not.toHaveBeenCalled()
  })

  it('keeps a saved explicit right close through repeated card selection and remount', async () => {
    layoutMocks.storage.set(SURFACE_KEY, { leftOpen: true, rightOpen: false })
    const api = makeApi(async () => ok(makeGames(3)))
    const firstMount = await mountScope({ api, hostWidth: 1440 })

    await card(firstMount.wrapper, 'game-0').trigger('click')
    await card(firstMount.wrapper, 'game-1').trigger('click')
    expect(firstMount.wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    await firstMount.wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    await firstMount.wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    const callsBeforeRepeatedSelection = layoutMocks.save.mock.calls.length
    await card(firstMount.wrapper, 'game-2').trigger('click')

    expect(firstMount.wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([
      { rightOpen: true },
      { rightOpen: false },
    ])
    expect(layoutMocks.save.mock.calls.length).toBe(callsBeforeRepeatedSelection)

    unmountScope(firstMount.wrapper)
    layoutMocks.load.mockClear()
    layoutMocks.save.mockClear()
    const remount = await mountScope({ api, hostWidth: 1440 })
    await card(remount.wrapper, 'game-0').trigger('click')

    expect(layoutMocks.load).toHaveBeenCalledWith(SURFACE_KEY)
    expect(remount.wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(layoutMocks.save).not.toHaveBeenCalled()
  })

  it('revokes a selected card request when late hydration supplies a saved close', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    layoutMocks.load.mockImplementationOnce(() => load.promise)
    const api = makeApi(async () => ok(makeGames(3)))
    const { wrapper } = await mountScope({ api, hostWidth: 1440 })

    await card(wrapper, 'game-0').trigger('click')
    await nextTick()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)

    load.resolve({ leftOpen: true, rightOpen: false })
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)

    await card(wrapper, 'game-1').trigger('click')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(layoutMocks.save).not.toHaveBeenCalled()
  })

  it('keeps a successful explicit open when an older saved close hydrates afterward', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    layoutMocks.load.mockImplementationOnce(() => load.promise)
    const { wrapper } = await mountScope({ hostWidth: 1440 })

    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(layoutMocks.save).toHaveBeenCalledWith(SURFACE_KEY, { rightOpen: true })

    load.resolve({ rightOpen: false })
    await drainAsyncWork()

    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(layoutMocks.save).toHaveBeenCalledTimes(1)
  })

  it('keeps at most one overlay without saving responsive arbitration and persists only the manually changed side', async () => {
    const { wrapper, media } = await mountScope({
      initialLayout: { leftOpen: true, rightOpen: true },
      viewportWidth: 1440,
      hostWidth: 1440,
    })

    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('desktop')
    expect(overlayPanels(wrapper)).toHaveLength(0)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    media.setViewport(800)
    await drainAsyncWork()
    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('compact')
    expect(overlayPanels(wrapper)).toHaveLength(1)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay').exists()).toBe(true)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    media.setViewport(1100)
    await drainAsyncWork()
    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('tablet')
    expect(overlayPanels(wrapper)).toHaveLength(1)
    expect(wrapper.find('.adaptive-workspace-shell__panel--left:not(.adaptive-workspace-shell__panel--overlay)').exists()).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay').exists()).toBe(true)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    media.setViewport(1440)
    setHostWidth(wrapper, 640)
    await drainAsyncWork()
    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-layout-pressure')).toBe('true')
    expect(overlayPanels(wrapper)).toHaveLength(1)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    setHostWidth(wrapper, 1440)
    await drainAsyncWork()
    expect(wrapper.get('.adaptive-workspace-shell').attributes('data-layout-pressure')).toBeUndefined()
    expect(overlayPanels(wrapper)).toHaveLength(0)
    media.setViewport(800)
    await drainAsyncWork()
    expect(overlayPanels(wrapper)).toHaveLength(1)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    await wrapper.get('.adaptive-workspace-shell__toggle--left').trigger('click')
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--left.adaptive-workspace-shell__panel--overlay').exists()).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay').exists()).toBe(false)
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([{ leftOpen: true }])

    layoutMocks.save.mockClear()
    await wrapper.get('.adaptive-workspace-shell__backdrop').trigger('click')
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay').exists()).toBe(true)
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([{ leftOpen: false }])
  })

  it('keeps type, tag, page, and selected read-only card state when the user closes and reopens details', async () => {
    const api = makeApi(async (pageId) => pageId === 'games'
      ? ok(makeGames(30, (index) => index >= 12 ? ['Keep'] : ['Other']))
      : ok([]))
    const { wrapper } = await mountScope({ api, pageIds: ['games', 'manga'], hostWidth: 1920 })

    await wrapper.get('[data-testid="resource-library-type-games"]').trigger('click')
    const keep = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((candidate) => candidate.text().includes('Keep'))
    if (keep === undefined) throw new Error('Expected the Keep tag facet')
    await keep.trigger('click')
    await wrapper.get('[data-testid="resource-library-page-size"]').setValue('12')
    await drainAsyncWork()
    await wrapper.get('[data-testid="resource-library-next-page"]').trigger('click')
    await drainAsyncWork()
    expect(wrapper.text()).toContain('第 2 / 2 页')

    await card(wrapper, 'game-24').trigger('click')
    await nextTick()
    const selectedCard = wrapper.findAllComponents(MediaCard)
      .find((candidate) => candidate.attributes('data-resource-id') === 'game-24')
    if (selectedCard === undefined) throw new Error('Expected the selected page-two card')
    expect(selectedCard.props('aggregateReadOnly')).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').text()).toContain('Game 24')

    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await card(wrapper, 'game-24').trigger('click')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(wrapper.text()).toContain('第 2 / 2 页')

    const keepAfterPanelClose = wrapper.findAll('[data-testid="resource-library-tag-filter"]')
      .find((candidate) => candidate.text().includes('Keep'))
    expect(keepAfterPanelClose?.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="resource-library-type-games"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').text()).toContain('Game 24')
    expect(wrapper.text()).toContain('第 2 / 2 页')
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([
      { rightOpen: false },
      { rightOpen: true },
    ])
  })

  it('routes real window pointer gestures to width drafts and commits only accepted release or keyboard settlement', async () => {
    document.documentElement.style.fontSize = '20px'
    const { wrapper } = await mountScope({ viewportWidth: 1920, hostWidth: 1920 })
    await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await drainAsyncWork()
    layoutMocks.save.mockClear()

    const leftHandle = wrapper.get('.adaptive-workspace-shell__resize-handle--left').element as HTMLElement
    const rightHandle = wrapper.get('.adaptive-workspace-shell__resize-handle--right').element as HTMLElement
    const bodyCursor = document.body.style.cursor
    const bodyUserSelect = document.body.style.userSelect

    dispatchPointer(leftHandle, 'pointerdown', 41, 100)
    dispatchPointer(window, 'pointermove', 41, 140)
    await nextTick()
    expect(leftHandle.getAttribute('aria-valuenow')).toBe('19.5')
    expect(layoutMocks.save).not.toHaveBeenCalled()
    dispatchPointer(window, 'pointerup', 41, 140)
    await drainAsyncWork()
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([{ leftWidthRem: 19.5 }])

    layoutMocks.save.mockClear()
    dispatchPointer(rightHandle, 'pointerdown', 42, 300)
    dispatchPointer(window, 'pointermove', 42, 260)
    await nextTick()
    expect(rightHandle.getAttribute('aria-valuenow')).toBe('22')
    expect(layoutMocks.save).not.toHaveBeenCalled()
    dispatchPointer(window, 'pointerup', 42, 260)
    await drainAsyncWork()
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([{ rightWidthRem: 22 }])

    layoutMocks.save.mockClear()
    dispatchPointer(leftHandle, 'pointerdown', 43, 100)
    dispatchPointer(window, 'pointermove', 43, 120)
    dispatchPointer(window, 'pointercancel', 43, 120)
    await nextTick()
    expect(leftHandle.getAttribute('aria-valuenow')).toBe('19.5')
    expect(layoutMocks.save).not.toHaveBeenCalled()

    dispatchPointer(rightHandle, 'pointerdown', 44, 300)
    dispatchPointer(window, 'pointermove', 44, 280)
    dispatchPointer(rightHandle, 'lostpointercapture', 44, 280)
    await nextTick()
    expect(rightHandle.getAttribute('aria-valuenow')).toBe('22')
    expect(layoutMocks.save).not.toHaveBeenCalled()

    dispatchPointer(leftHandle, 'pointerdown', 45, 100)
    dispatchPointer(window, 'pointermove', 45, 120)
    window.dispatchEvent(new Event('blur'))
    await nextTick()
    expect(leftHandle.getAttribute('aria-valuenow')).toBe('19.5')
    expect(document.body.style.cursor).toBe(bodyCursor)
    expect(document.body.style.userSelect).toBe(bodyUserSelect)
    expect(layoutMocks.save).not.toHaveBeenCalled()

    leftHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    leftHandle.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await drainAsyncWork()
    expect(leftHandle.getAttribute('aria-valuenow')).toBe('20')
    expect(layoutMocks.save.mock.calls.map((call) => call[1])).toEqual([{ leftWidthRem: 20 }])

    leftHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    leftHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(leftHandle.getAttribute('aria-valuenow')).toBe('20')
    expect(layoutMocks.save).toHaveBeenCalledTimes(1)
  })

  it('shows the localized layout-save error and retries the newest merged width patch', async () => {
    const firstSave = deferred<boolean>(false)
    layoutMocks.save.mockImplementationOnce(() => firstSave.promise)
    const { wrapper } = await mountScope({ viewportWidth: 1920, hostWidth: 1920 })
    const leftHandle = wrapper.get('.adaptive-workspace-shell__resize-handle--left').element as HTMLElement

    dispatchPointer(leftHandle, 'pointerdown', 51, 100)
    dispatchPointer(window, 'pointermove', 51, 116)
    dispatchPointer(window, 'pointerup', 51, 116)
    await nextTick()
    expect(layoutMocks.save).toHaveBeenCalledTimes(1)
    expect(layoutMocks.save.mock.calls[0][1]).toEqual({ leftWidthRem: 18.5 })

    dispatchPointer(leftHandle, 'pointerdown', 52, 200)
    dispatchPointer(window, 'pointermove', 52, 232)
    dispatchPointer(window, 'pointerup', 52, 232)
    await nextTick()
    expect(layoutMocks.save).toHaveBeenCalledTimes(1)

    firstSave.resolve(false)
    await drainAsyncWork()
    expect(wrapper.find('.adaptive-workspace-shell__persistence-error').text()).toContain('侧栏布局无法保存，请重试。')

    await wrapper.get('.adaptive-workspace-shell__persistence-retry').trigger('click')
    await drainAsyncWork()

    expect(layoutMocks.save).toHaveBeenCalledTimes(2)
    expect(layoutMocks.save.mock.calls[1]).toEqual([SURFACE_KEY, { leftWidthRem: 20.5 }])
    expect(wrapper.find('.adaptive-workspace-shell__persistence-error').exists()).toBe(false)
  })
})

