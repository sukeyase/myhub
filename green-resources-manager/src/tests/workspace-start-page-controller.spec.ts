import { flushPromises } from '@vue/test-utils'
import { effectScope, ref, type EffectScope, type Ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  useWorkspaceStartPage,
  type WorkspaceStartPageControllerApi,
  type WorkspaceStartPageCategory,
  type WorkspaceStartPageProjection,
  type WorkspaceStartPageTab,
} from '../composables/useWorkspaceStartPage'
import { parseSearchQuery } from '../utils/searchQueryRoute'
import type {
  CategoryEnvelope,
  CategoryTagFacet,
  CategoryTagFacetsResult,
} from '../types/category'

type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>
type FacetInput = { categoryId: string }

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason?: unknown): void
}

interface PendingFacetRequest {
  readonly input: FacetInput
  readonly deferred: Deferred<FacetResponse>
}

type FacetLoader = (
  input: FacetInput,
  requests: PendingFacetRequest[],
) => Promise<FacetResponse>

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    get settled() { return settled },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
  }
}

function makeResponse(categoryId: string, facets: CategoryTagFacet[] = []): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

function makeApi(loader: FacetLoader, requests: PendingFacetRequest[]) {
  return {
    categoryTagFacets: vi.fn((input: FacetInput) => loader(input, requests)),
  }
}

type TestApi = ReturnType<typeof makeApi>

function makeCategory(id: string): WorkspaceStartPageCategory {
  return { id, label: id, icon: `icon:${id}` }
}

function makeTab(id: string, kind: WorkspaceStartPageTab['kind']): WorkspaceStartPageTab {
  return { id, kind }
}

function makeProjection(
  tabs: readonly WorkspaceStartPageTab[],
  activeTabId: string,
  activeSurfaceStatus: WorkspaceStartPageProjection['activeSurfaceStatus'] = 'confirmed',
): WorkspaceStartPageProjection {
  return { activeTabId, activeSurfaceStatus, tabs }
}

function requestAt(fixture: Fixture, index: number): PendingFacetRequest {
  const request = fixture.requests[index]
  if (request === undefined) throw new Error(`Expected owned facet request ${index}`)
  return request
}

interface FixtureOptions {
  readonly tabs?: readonly WorkspaceStartPageTab[]
  readonly activeTabId?: string
  readonly activeSurfaceStatus?: WorkspaceStartPageProjection['activeSurfaceStatus']
  readonly categories?: readonly WorkspaceStartPageCategory[]
  readonly loader?: FacetLoader
  readonly outsideEffectScope?: boolean
}

interface Fixture {
  readonly api: TestApi
  readonly categories: Ref<readonly WorkspaceStartPageCategory[]>
  readonly controller: WorkspaceStartPageControllerApi
  readonly projection: Ref<WorkspaceStartPageProjection>
  readonly requests: PendingFacetRequest[]
  readonly scope: EffectScope | null
}

const fixtures: Fixture[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let hasCapturedElectronApiDescriptor = false

function installElectronApi(api: TestApi): void {
  if (!hasCapturedElectronApiDescriptor) {
    originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    hasCapturedElectronApiDescriptor = true
  }

  const currentDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (currentDescriptor && !currentDescriptor.configurable) {
    if (!('value' in currentDescriptor) || !currentDescriptor.writable) {
      throw new Error('The existing electronAPI property cannot be safely stubbed')
    }
    Object.defineProperty(window, 'electronAPI', { value: api })
    return
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: currentDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })
}

function restoreElectronApiDescriptor(): void {
  if (!hasCapturedElectronApiDescriptor) return
  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  originalElectronApiDescriptor = undefined
  hasCapturedElectronApiDescriptor = false
}

function makeFixture(options: FixtureOptions = {}): Fixture {
  const defaultTabs = [makeTab('start-a', 'start-page')]
  const tabs = options.tabs ?? defaultTabs
  const activeTabId = options.activeTabId ?? tabs[0]?.id ?? 'missing-tab'
  const requests: PendingFacetRequest[] = []
  const api = makeApi(
    options.loader ?? (async ({ categoryId }) => makeResponse(categoryId)),
    requests,
  )
  installElectronApi(api)

  const projection = ref<WorkspaceStartPageProjection>(
    makeProjection(tabs, activeTabId, options.activeSurfaceStatus),
  )
  const categories = ref<readonly WorkspaceStartPageCategory[]>(options.categories ?? [makeCategory('games')])
  const scope = options.outsideEffectScope === true ? null : effectScope()
  const controller = scope === null
    ? useWorkspaceStartPage({ projection, categories })
    : scope.run(() => useWorkspaceStartPage({ projection, categories }))
  if (controller === undefined) {
    scope?.stop()
    throw new Error('The test effect scope did not create a controller')
  }

  const fixture = { api, categories, controller, projection, requests, scope }
  fixtures.push(fixture)
  return fixture
}

function setProjection(
  fixture: Fixture,
  patch: Partial<WorkspaceStartPageProjection>,
): void {
  fixture.projection.value = { ...fixture.projection.value, ...patch }
}

async function drainPromiseJobs(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

afterEach(async () => {
  const ownedFixtures = fixtures.splice(0)
  for (const fixture of ownedFixtures) fixture.controller.dispose()
  vi.useRealTimers()
  for (const fixture of ownedFixtures) {
    for (const request of fixture.requests) {
      if (!request.deferred.settled) request.deferred.reject(new Error('released by test cleanup'))
    }
  }
  await flushPromises()
  await drainPromiseJobs()
  for (const fixture of ownedFixtures) fixture.scope?.stop()
  restoreElectronApiDescriptor()
})

describe('useWorkspaceStartPage', () => {
  it('keeps category, Tag, and query choices per start tab and rejects an old tab action', async () => {
    const fixture = makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
      loader: async ({ categoryId }) => makeResponse(categoryId, [
        { tagCanonical: 'shared', tagDisplay: `显示-${categoryId}`, count: 2 },
      ]),
    })

    expect(fixture.controller.activeStartTabId.value).toBe('start-a')
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'shared')).toBe(true)
    expect(fixture.controller.setSearchQuery('start-a', '  Alpha  ')).toBe(true)

    setProjection(fixture, { activeTabId: 'start-b' })
    expect(fixture.controller.activeStartTabId.value).toBe('start-b')
    expect(fixture.controller.selectedCategoryId.value).toBeNull()
    expect(fixture.controller.selectedTagCanonical.value).toBeNull()
    expect(fixture.controller.searchQuery.value).toBe('')
    expect(fixture.controller.selectCategory('start-b', 'games')).toBe(true)
    await flushPromises()

    expect(fixture.controller.setSearchQuery('start-a', 'stale')).toBe(false)
    expect(fixture.controller.selectTag('start-a', 'games', null)).toBe(false)
    expect(fixture.controller.getEnterLocation('start-a', 'games', 'shared')).toBeNull()
    expect(fixture.controller.setSearchQuery('start-b', 'Beta')).toBe(true)
    expect(fixture.controller.selectTag('start-b', 'games', 'shared')).toBe(true)

    setProjection(fixture, { activeTabId: 'start-a' })
    expect(fixture.controller.selectedCategoryId.value).toBe('games')
    expect(fixture.controller.selectedTagCanonical.value).toBe('shared')
    expect(fixture.controller.searchQuery.value).toBe('  Alpha  ')
    await flushPromises()
    expect(fixture.controller.tagContext.value?.navItemId).toBe('start-a')
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(3)
  })

  it('acts only for the confirmed active start tab and forgets a removed tab ID', async () => {
    const home = makeTab('home', 'home')
    const folder = makeTab('folder', 'folder-route')
    const start = makeTab('start-a', 'start-page')
    const fixture = makeFixture({
      tabs: [home, folder, start],
      activeTabId: 'home',
    })

    expect(fixture.controller.activeStartTabId.value).toBeNull()
    expect(fixture.controller.selectCategory('home', 'games')).toBe(false)
    expect(fixture.controller.getSearchLocation('home', 'query')).toBeNull()
    expect(fixture.api.categoryTagFacets).not.toHaveBeenCalled()

    setProjection(fixture, { activeTabId: 'start-a', activeSurfaceStatus: 'pending' })
    expect(fixture.controller.activeStartTabId.value).toBeNull()
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(false)
    setProjection(fixture, { activeSurfaceStatus: 'unknown' })
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(false)
    setProjection(fixture, { activeTabId: 'folder', activeSurfaceStatus: 'confirmed' })
    expect(fixture.controller.selectCategory('folder', 'games')).toBe(false)
    expect(fixture.api.categoryTagFacets).not.toHaveBeenCalled()

    setProjection(fixture, { activeTabId: 'start-a' })
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await flushPromises()
    expect(fixture.controller.setSearchQuery('start-a', 'remember me')).toBe(true)

    setProjection(fixture, { activeTabId: 'home', tabs: [home, folder] })
    expect(fixture.controller.activeStartTabId.value).toBeNull()
    setProjection(fixture, { activeTabId: 'start-a', tabs: [home, folder, makeTab('start-a', 'start-page')] })
    expect(fixture.controller.searchQuery.value).toBe('')
    expect(fixture.controller.selectedCategoryId.value).toBeNull()
    expect(fixture.controller.selectedTagCanonical.value).toBeNull()
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(1)
  })

  it('drops a late Tag result from the previous active tab and reloads the returning tab', async () => {
    const fixture = makeFixture({
      tabs: [makeTab('start-a', 'start-page'), makeTab('start-b', 'start-page')],
      activeTabId: 'start-a',
      loader: (input, requests) => {
        const request = deferred<FacetResponse>()
        requests.push({ input, deferred: request })
        return request.promise
      },
    })

    fixture.controller.selectCategory('start-a', 'games')
    expect(fixture.requests.map(({ input }) => input.categoryId)).toEqual(['games'])
    setProjection(fixture, { activeTabId: 'start-b' })
    fixture.controller.selectCategory('start-b', 'games')
    expect(fixture.requests).toHaveLength(2)

    requestAt(fixture, 1).deferred.resolve(makeResponse('games', [
      { tagCanonical: 'shared', tagDisplay: 'B 的显示名', count: 3 },
    ]))
    await flushPromises()
    requestAt(fixture, 0).deferred.resolve(makeResponse('games', [
      { tagCanonical: 'shared', tagDisplay: '迟到的 A', count: 9 },
    ]))
    await flushPromises()

    expect(fixture.controller.tagContext.value?.facets).toEqual([
      { tagCanonical: 'shared', tagDisplay: 'B 的显示名', count: 3 },
    ])
    expect(fixture.controller.selectTag('start-b', 'games', 'shared')).toBe(true)
    expect(fixture.controller.getEnterLocation('start-b', 'games', 'shared')).toEqual({
      name: 'search',
      query: { categoryIds: 'games', tags: 'B 的显示名' },
    })

    setProjection(fixture, { activeTabId: 'start-a' })
    expect(fixture.requests).toHaveLength(3)
    requestAt(fixture, 2).deferred.resolve(makeResponse('games', [
      { tagCanonical: 'shared', tagDisplay: '当前 A', count: 1 },
    ]))
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'shared')).toBe(true)
    expect(fixture.controller.getEnterLocation('start-a', 'games', 'shared')).toEqual({
      name: 'search',
      query: { categoryIds: 'games', tags: '当前 A' },
    })
    expect(fixture.requests.every(({ deferred: request }) => request.settled)).toBe(true)
  })

  it('rejects invalid categories and facets, and clears a category removed from the host projection', async () => {
    const games = makeCategory('games')
    const customId = 'custom-1760000000000-abcdef12'
    const custom = makeCategory(customId)
    const fixture = makeFixture({
      categories: [games, custom, makeCategory('video')],
      loader: async ({ categoryId }) => makeResponse(categoryId, [
        { tagCanonical: 'valid', tagDisplay: '有效', count: 1 },
        { tagCanonical: 'zero', tagDisplay: '零计数', count: 0 },
        { tagCanonical: 'bad-display', tagDisplay: 'bad\u0000tag', count: 2 },
      ]),
    })

    expect(fixture.controller.selectCategory('start-a', 'missing')).toBe(false)
    expect(fixture.controller.selectCategory('start-a', 'video')).toBe(false)
    expect(fixture.api.categoryTagFacets).not.toHaveBeenCalled()
    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'missing')).toBe(false)
    expect(fixture.controller.selectTag('start-a', 'games', 'zero')).toBe(false)
    expect(fixture.controller.selectTag('start-a', 'games', 'bad-display')).toBe(false)
    expect(fixture.controller.selectTag('start-a', 'games', null)).toBe(true)
    expect(fixture.controller.getEnterLocation('start-a', 'games', null)).toEqual({ name: 'games' })
    expect(fixture.controller.selectTag('start-a', 'games', 'valid')).toBe(true)

    fixture.categories.value = [custom]
    expect(fixture.controller.selectedCategoryId.value).toBeNull()
    expect(fixture.controller.selectedTagCanonical.value).toBeNull()
    expect(fixture.controller.tagContext.value).toBeNull()
    expect(fixture.controller.getEnterLocation('start-a', 'games', 'valid')).toBeNull()
    expect(fixture.controller.selectCategory('start-a', customId)).toBe(true)
    await flushPromises()
    expect(fixture.controller.selectedCategoryId.value).toBe(customId)
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(2)
  })

  it('returns only safe category, scoped Tag, and global keyword route intents', async () => {
    const customId = 'custom-1760000000000-abcdef12'
    const fixture = makeFixture({
      categories: [makeCategory('games'), makeCategory(customId)],
      loader: async ({ categoryId }) => makeResponse(categoryId, categoryId === 'games'
        ? [
            { tagCanonical: 'sci-fi', tagDisplay: '  科幻  ', count: 4 },
            { tagCanonical: 'comfort', tagDisplay: '温馨', count: 1 },
          ]
        : [{ tagCanonical: 'comfort', tagDisplay: '温馨', count: 2 }]),
    })

    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await flushPromises()
    expect(fixture.controller.selectTag('start-a', 'games', 'sci-fi')).toBe(true)
    const systemTagIntent = fixture.controller.getEnterLocation('start-a', 'games', 'sci-fi')
    expect(systemTagIntent).toEqual({
      name: 'search',
      query: { categoryIds: 'games', tags: '科幻' },
    })
    if (systemTagIntent === null || typeof systemTagIntent !== 'object' || !('query' in systemTagIntent)) {
      throw new Error('Expected a category-scoped Tag search intent')
    }
    const parsedSystemTagIntent = parseSearchQuery(systemTagIntent.query)
    expect(parsedSystemTagIntent.conditions.categoryIds).toEqual(['games'])
    expect(parsedSystemTagIntent.conditions.tags).toEqual(['科幻'])
    expect(fixture.controller.getEnterLocation('start-a', 'games', null)).toBeNull()

    expect(fixture.controller.selectTag('start-a', 'games', null)).toBe(true)
    expect(fixture.controller.getEnterLocation('start-a', 'games', null)).toEqual({ name: 'games' })
    expect(fixture.controller.selectCategory('start-a', customId)).toBe(true)
    await flushPromises()
    expect(fixture.controller.getEnterLocation('start-a', customId, null)).toEqual({
      name: 'category-detail',
      params: { categoryId: customId },
    })
    expect(fixture.controller.selectTag('start-a', customId, 'comfort')).toBe(true)
    expect(fixture.controller.getEnterLocation('start-a', customId, 'comfort')).toEqual({
      name: 'search',
      query: { categoryIds: customId, tags: '温馨' },
    })

    expect(fixture.controller.setSearchQuery('start-a', '  notebook  ')).toBe(true)
    expect(fixture.controller.getSearchLocation('start-a', '  notebook  ')).toEqual({
      name: 'search',
      query: { keyword: 'notebook' },
    })
    expect(fixture.controller.getSearchLocation('start-a', 'x'.repeat(128))).toEqual({
      name: 'search',
      query: { keyword: 'x'.repeat(128) },
    })
    expect.soft(fixture.controller.getSearchLocation('start-a', 'x'.repeat(129))).toBeNull()
    expect.soft(fixture.controller.getSearchLocation('start-a', '   ')).toBeNull()
    expect(fixture.controller.getSearchLocation('not-start-a', 'notebook')).toBeNull()
  })

  it('retries only the active category, debounces its broadcast, and disposes owned work', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const fixture = makeFixture({
      loader: async ({ categoryId }) => {
        attempts += 1
        if (attempts === 1) return { ok: false, code: 'DATABASE_ERROR' }
        return makeResponse(categoryId, [{ tagCanonical: 'daily', tagDisplay: '日常', count: 2 }])
      },
    })

    expect(fixture.controller.selectCategory('start-a', 'games')).toBe(true)
    await drainPromiseJobs()
    expect(fixture.controller.tagContext.value?.error).toBe('DATABASE_ERROR')
    expect(await fixture.controller.retryTags('start-a', 'audio')).toBe(false)
    expect(await fixture.controller.retryTags('old-tab', 'games')).toBe(false)

    const retry = fixture.controller.retryTags('start-a', 'games')
    expect(fixture.controller.tagContext.value?.loading).toBe(true)
    expect(await fixture.controller.retryTags('start-a', 'games')).toBe(false)
    expect(await retry).toBe(true)
    await drainPromiseJobs()
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(2)

    fixture.controller.handleBroadcast({ changeType: 'members', categoryId: 'audio' })
    await vi.advanceTimersByTimeAsync(120)
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(2)
    fixture.controller.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    await vi.advanceTimersByTimeAsync(119)
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await drainPromiseJobs()
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(3)

    fixture.controller.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    fixture.scope?.stop()
    expect(fixture.controller.activeStartTabId.value).toBeNull()
    await vi.advanceTimersByTimeAsync(120)
    expect(fixture.api.categoryTagFacets).toHaveBeenCalledTimes(3)
    expect(fixture.controller.getSearchLocation('start-a', 'query')).toBeNull()

    const outside = makeFixture({ outsideEffectScope: true })
    expect(outside.controller.selectCategory('start-a', 'games')).toBe(true)
    await drainPromiseJobs()
    outside.controller.dispose()
    outside.controller.dispose()
    expect(outside.controller.activeStartTabId.value).toBeNull()
    expect(outside.controller.getEnterLocation('start-a', 'games', null)).toBeNull()
    expect(outside.api.categoryTagFacets).toHaveBeenCalledTimes(1)
  })
})
