import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { CategoryContextTagsApi } from '../composables/useCategoryContextTags'
import { useCategoryContextTags } from '../composables/useCategoryContextTags'
import type { SidebarCategoryTagsApi } from '../composables/useSidebarCategoryTags'
import { useSidebarCategoryTags } from '../composables/useSidebarCategoryTags'
import type { CategoryEnvelope, CategoryTagFacet, CategoryTagFacetsResult } from '../types/category'
import { parseSearchQuery } from '../utils/searchQueryRoute'

type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>
type FacetInput = { categoryId: string }
type FacetLoader = (input: FacetInput) => Promise<FacetResponse>
type DisposableOwner = Pick<CategoryContextTagsApi, 'dispose'>

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let settleResolve!: (value: T) => void
  let settleReject!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    settleResolve = resolve
    settleReject = reject
  })
  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      settleResolve(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      settleReject(reason)
    },
  }
}

function makeResponse(categoryId: string, facets: CategoryTagFacet[]): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

function facet(tagCanonical: string, tagDisplay: string, count = 2): CategoryTagFacet {
  return { tagCanonical, tagDisplay, count }
}

const owners: DisposableOwner[] = []
const pendingRequests: Array<{ categoryId: string; request: Deferred<FacetResponse> }> = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let hasCapturedElectronApiDescriptor = false

function installElectronApi(api: { categoryTagFacets: FacetLoader } | undefined): void {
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

function makeApi(loader: FacetLoader) {
  const api = { categoryTagFacets: vi.fn(loader) }
  installElectronApi(api)
  return api
}

function makeContextOwner(): CategoryContextTagsApi {
  const owner = useCategoryContextTags()
  owners.push(owner)
  return owner
}

function makeSidebarOwner(): SidebarCategoryTagsApi {
  const owner = useSidebarCategoryTags()
  owners.push(owner)
  return owner
}

function makePendingRequest(categoryId: string): Deferred<FacetResponse> {
  const request = deferred<FacetResponse>()
  pendingRequests.push({ categoryId, request })
  return request
}

async function expectScopedSearchRoute(
  owner: SidebarCategoryTagsApi,
  categoryId: string,
  tagCanonical: string,
  tagDisplay: string,
): Promise<void> {
  const location = owner.getSearchLocation(categoryId, tagCanonical)
  expect(location).toEqual({
    name: 'search',
    query: { categoryIds: categoryId, tags: tagDisplay },
  })
  if (!location || typeof location !== 'object' || !('query' in location) || !location.query) {
    throw new Error('Expected a scoped search route')
  }
  const parsed = parseSearchQuery(location.query as Record<string, unknown>)
  expect(parsed.conditions.categoryIds).toEqual([categoryId])
  expect(parsed.conditions.tags).toEqual([tagDisplay])
  expect(parsed.conditions.tagMode).toBe('all')
}

afterEach(async () => {
  const testOwners = owners.splice(0)
  for (const owner of testOwners) owner.dispose()

  const testRequests = pendingRequests.splice(0)
  for (const { categoryId, request } of testRequests) {
    request.resolve(makeResponse(categoryId, []))
  }
  await flushPromises()
  vi.clearAllTimers()
  vi.useRealTimers()

  if (hasCapturedElectronApiDescriptor) {
    if (originalElectronApiDescriptor) {
      if (originalElectronApiDescriptor.configurable) {
        Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
      } else if ('value' in originalElectronApiDescriptor && originalElectronApiDescriptor.writable) {
        Object.defineProperty(window, 'electronAPI', { value: originalElectronApiDescriptor.value })
      }
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }
  originalElectronApiDescriptor = undefined
  hasCapturedElectronApiDescriptor = false
  vi.restoreAllMocks()
})

describe('category Tag broadcast invalidation owner', () => {
  it('reloads system and custom category facets after a global Tag change', async () => {
    vi.useFakeTimers()
    let call = 0
    const api = makeApi(async ({ categoryId }) => {
      call += 1
      return makeResponse(categoryId, [facet(`tag-${call}`, `标签${call}`)])
    })
    const owner = makeContextOwner()

    owner.handleBroadcast({ changeType: 'tags' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).not.toHaveBeenCalled()
    expect(owner.loading.value).toBe(false)

    owner.setCategory('games')
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(1, { categoryId: 'games' })
    expect(owner.facets.value).toEqual([facet('tag-1', '标签1')])

    owner.handleBroadcast({ changeType: 'tags' })
    expect(owner.facets.value).toEqual([])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(119)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(2, { categoryId: 'games' })
    expect(owner.facets.value).toEqual([facet('tag-2', '标签2')])
    expect(owner.loading.value).toBe(false)

    const customCategoryId = 'custom-1760000000000-abcdef12'
    owner.setCategory(customCategoryId)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(3, { categoryId: customCategoryId })
    owner.handleBroadcast({ changeType: 'tags' })
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(4, { categoryId: customCategoryId })
    expect(owner.facets.value).toEqual([facet('tag-4', '标签4')])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
  })

  it('coalesces global Tag and current-member changes while ignoring scoped Tag events', async () => {
    vi.useFakeTimers()
    let call = 0
    const api = makeApi(async ({ categoryId }) => {
      call += 1
      return makeResponse(categoryId, [facet(`tag-${call}`, `标签${call}`)])
    })
    const owner = makeContextOwner()
    owner.setCategory('games')
    await flushPromises()

    owner.handleBroadcast({ changeType: 'tags', categoryId: 'games' })
    owner.handleBroadcast({ changeType: 'tags', categoryId: 'audio' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(owner.facets.value).toEqual([facet('tag-1', '标签1')])

    owner.handleBroadcast({ changeType: 'tags' })
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(80)
    owner.handleBroadcast({ changeType: 'tags' })
    await vi.advanceTimersByTimeAsync(80)
    owner.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    await vi.advanceTimersByTimeAsync(119)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenLastCalledWith({ categoryId: 'games' })
    expect(owner.facets.value).toEqual([facet('tag-2', '标签2')])

    owner.handleBroadcast({ changeType: 'members', categoryId: 'audio' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    owner.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    expect(owner.facets.value).toEqual([facet('tag-2', '标签2')])
    expect(owner.loading.value).toBe(false)
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(3)

    owner.handleBroadcast({ changeType: 'delete', categoryId: 'audio' })
    expect(owner.categoryId.value).toBe('games')
    expect(owner.facets.value).toEqual([facet('tag-3', '标签3')])
    owner.handleBroadcast({ changeType: 'delete', categoryId: 'games' })
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
  })

  it('keeps stale requests from restoring facets or ending loading across Tag refreshes', async () => {
    vi.useFakeTimers()
    const pending: Array<{ categoryId: string; request: Deferred<FacetResponse> }> = []
    let call = 0
    const api = makeApi(({ categoryId }) => {
      call += 1
      if (call === 1) return Promise.resolve(makeResponse(categoryId, [facet('old', '旧标签')]))
      const request = makePendingRequest(categoryId)
      pending.push({ categoryId, request })
      return request.promise
    })
    const owner = makeContextOwner()
    owner.setCategory('games')
    await flushPromises()

    void owner.retry()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    owner.handleBroadcast({ changeType: 'tags' })
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(60)
    pending[0]!.request.resolve(makeResponse('games', [facet('stale-during-debounce', 'debounce 旧值')]))
    await flushPromises()
    expect(owner.facets.value).toEqual([])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(true)

    await vi.advanceTimersByTimeAsync(60)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(3)
    owner.handleBroadcast({ changeType: 'tags' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(4)
    pending[1]!.request.resolve(makeResponse('games', [facet('stale-after-refresh', '刷新后旧值')]))
    await flushPromises()
    expect(owner.facets.value).toEqual([])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(true)

    pending[2]!.request.resolve(makeResponse('games', [facet('fresh', '最新标签', 5)]))
    await flushPromises()
    expect(owner.facets.value).toEqual([facet('fresh', '最新标签', 5)])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(2, { categoryId: 'games' })
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(3, { categoryId: 'games' })
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(4, { categoryId: 'games' })
  })

  it('cancels pending Tag timers on category switch, matching delete, and disposal', async () => {
    vi.useFakeTimers()
    const api = makeApi(({ categoryId }) => {
      const request = makePendingRequest(categoryId)
      return request.promise
    })
    const owner = makeContextOwner()

    owner.setCategory('games')
    owner.handleBroadcast({ changeType: 'tags' })
    owner.setCategory('audio')
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    pendingRequests[0]!.request.resolve(makeResponse('games', [facet('late-games', '游戏旧值')]))
    await flushPromises()
    expect(owner.categoryId.value).toBe('audio')
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(true)

    pendingRequests[1]!.request.resolve(makeResponse('audio', [facet('audio', '音频标签')]))
    await flushPromises()
    expect(owner.facets.value).toEqual([facet('audio', '音频标签')])

    owner.handleBroadcast({ changeType: 'tags' })
    owner.handleBroadcast({ changeType: 'delete', categoryId: 'audio' })
    expect(owner.categoryId.value).toBeNull()
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)

    owner.setCategory('custom-1760000000000-abcdef12')
    owner.handleBroadcast({ changeType: 'tags' })
    owner.dispose()
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(3)
    pendingRequests[2]!.request.resolve(makeResponse('custom-1760000000000-abcdef12', [
      facet('late-custom', '自定义旧值'),
    ]))
    await flushPromises()
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
  })

  it('fails closed for a missing, throwing, or failed API and recovers through retry', async () => {
    installElectronApi(undefined)
    const owner = makeContextOwner()
    owner.setCategory('games')
    await flushPromises()
    expect(owner.error.value).toBe('API_NOT_AVAILABLE')
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)

    let attempt = 0
    const api = makeApi(async ({ categoryId }) => {
      attempt += 1
      if (attempt === 1) throw new Error('private database detail')
      if (attempt === 2) return { ok: false, code: 'DATABASE_BUSY' }
      return makeResponse(categoryId, [facet('recovered', '恢复标签', 4)])
    })

    await owner.retry()
    expect(owner.error.value).toBe('DATABASE_ERROR')
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
    await owner.retry()
    expect(owner.error.value).toBe('DATABASE_BUSY')
    expect(owner.facets.value).toEqual([])
    await owner.retry()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(3)
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(1, { categoryId: 'games' })
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(2, { categoryId: 'games' })
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(3, { categoryId: 'games' })
    expect(owner.facets.value).toEqual([facet('recovered', '恢复标签', 4)])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
  })

  it('removes a stale sidebar route during refresh and restores only the current scoped Tag route', async () => {
    vi.useFakeTimers()
    const refresh = makePendingRequest('games')
    let call = 0
    const api = makeApi(({ categoryId }) => {
      call += 1
      if (call === 1) return Promise.resolve(makeResponse(categoryId, [facet('old', '旧标签')]))
      return refresh.promise
    })
    const owner = makeSidebarOwner()
    owner.setCategory('games')
    await flushPromises()
    await expectScopedSearchRoute(owner, 'games', 'old', '旧标签')

    owner.handleBroadcast({ changeType: 'tags' })
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(true)
    expect(owner.getSearchLocation('games', 'old')).toBeNull()
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(2, { categoryId: 'games' })
    expect(owner.getSearchLocation('games', 'old')).toBeNull()

    refresh.resolve(makeResponse('games', [facet('new', '新标签', 3)]))
    await flushPromises()
    expect(owner.getSearchLocation('games', 'old')).toBeNull()
    await expectScopedSearchRoute(owner, 'games', 'new', '新标签')
  })
})
