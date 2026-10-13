import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useSidebarCategoryTags, type SidebarCategoryTagsApi } from '../composables/useSidebarCategoryTags'
import type { CategoryEnvelope, CategoryTagFacetsResult } from '../types/category'
import { parseSearchQuery } from '../utils/searchQueryRoute'

type FacetResponse = CategoryEnvelope<CategoryTagFacetsResult>
type FacetInput = { categoryId: string }
type FacetLoader = (input: FacetInput) => Promise<FacetResponse>

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeResponse(categoryId: string, facets: CategoryTagFacetsResult['facets']): FacetResponse {
  return { ok: true, data: { categoryId, facets } }
}

const owners: SidebarCategoryTagsApi[] = []
const pendingRequests: Array<Deferred<FacetResponse>> = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let hasCapturedElectronApiDescriptor = false

function installElectronApi(api: { categoryTagFacets: FacetLoader }): void {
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

function makeOwner(): SidebarCategoryTagsApi {
  const owner = useSidebarCategoryTags()
  owners.push(owner)
  return owner
}

function makePendingRequest(): Deferred<FacetResponse> {
  const request = deferred<FacetResponse>()
  pendingRequests.push(request)
  return request
}

afterEach(async () => {
  for (const owner of owners.splice(0)) owner.dispose()
  for (const request of pendingRequests.splice(0)) request.reject(new Error('released by test cleanup'))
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
  await flushPromises()
})

describe('useSidebarCategoryTags', () => {
  it('starts empty, accepts a system page ID, and clears an invalid resource-type ID without requesting it', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, []))
    const owner = makeOwner()

    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
    expect(owner.error.value).toBe('')

    owner.setCategory('video')
    expect(owner.categoryId.value).toBeNull()
    expect(api.categoryTagFacets).not.toHaveBeenCalled()

    owner.setCategory('games')
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(api.categoryTagFacets).toHaveBeenCalledWith({ categoryId: 'games' })

    owner.setCategory('audioFolder')
    await flushPromises()
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
  })

  it('accepts a valid custom category ID and keeps a successful empty result distinct from an error', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, []))
    const owner = makeOwner()
    const customCategoryId = 'custom-1760000000000-abcdef12'

    owner.setCategory(customCategoryId)
    await flushPromises()

    expect(api.categoryTagFacets).toHaveBeenCalledWith({ categoryId: customCategoryId })
    expect(owner.categoryId.value).toBe(customCategoryId)
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
    expect(owner.error.value).toBe('')
  })

  it('returns a normalized Tag route that retains the current category scope', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, [
      { tagCanonical: '角色扮演', tagDisplay: '  角色扮演  ', count: 3 },
    ]))
    const owner = makeOwner()
    const customCategoryId = 'custom-1760000000000-abcdef12'

    owner.setCategory(customCategoryId)
    await flushPromises()

    const location = owner.getSearchLocation(customCategoryId, '角色扮演')
    expect(location).toEqual({
      name: 'search',
      query: { categoryIds: customCategoryId, tags: '角色扮演' },
    })
    if (!location || typeof location !== 'object' || !('query' in location) || !location.query) {
      throw new Error('Expected a scoped search route')
    }
    const parsed = parseSearchQuery(location.query as Record<string, unknown>)
    expect(parsed.conditions.categoryIds).toEqual([customCategoryId])
    expect(parsed.conditions.tags).toEqual(['角色扮演'])
    expect(parsed.conditions.tagMode).toBe('all')
  })

  it('rejects missing facets, zero counts, and displays that sanitize to no Tag', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, [
      { tagCanonical: 'zero', tagDisplay: '零计数', count: 0 },
      { tagCanonical: 'invalid-display', tagDisplay: 'bad\u0000tag', count: 1 },
    ]))
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()

    expect(owner.getSearchLocation('games', 'missing')).toBeNull()
    expect(owner.getSearchLocation('games', 'zero')).toBeNull()
    expect(owner.getSearchLocation('games', 'invalid-display')).toBeNull()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
  })

  it('rejects a Tag action while facets are loading and after the request fails', async () => {
    const request = makePendingRequest()
    const api = makeApi(() => request.promise)
    const owner = makeOwner()

    owner.setCategory('games')
    expect(owner.loading.value).toBe(true)
    expect(owner.getSearchLocation('games', 'shared')).toBeNull()

    request.reject(new Error('database unavailable'))
    await flushPromises()

    expect(owner.loading.value).toBe(false)
    expect(owner.error.value).toBe('DATABASE_ERROR')
    expect(owner.getSearchLocation('games', 'shared')).toBeNull()
    expect(api.categoryTagFacets).toHaveBeenCalledWith({ categoryId: 'games' })
  })

  it('retries the current category and only exposes a route after a successful response', async () => {
    let attempt = 0
    const api = makeApi(async ({ categoryId }) => {
      attempt += 1
      if (attempt === 1) return { ok: false, code: 'DATABASE_ERROR' }
      return makeResponse(categoryId, [{ tagCanonical: 'daily', tagDisplay: '日常', count: 2 }])
    })
    const owner = makeOwner()
    const customCategoryId = 'custom-1760000000000-abcdef12'

    owner.setCategory(customCategoryId)
    await flushPromises()
    expect(owner.error.value).toBe('DATABASE_ERROR')
    expect(owner.getSearchLocation(customCategoryId, 'daily')).toBeNull()

    await owner.retry()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(1, { categoryId: customCategoryId })
    expect(api.categoryTagFacets).toHaveBeenNthCalledWith(2, { categoryId: customCategoryId })
    expect(owner.error.value).toBe('')
    expect(owner.getSearchLocation(customCategoryId, 'daily')).toEqual({
      name: 'search',
      query: { categoryIds: customCategoryId, tags: '日常' },
    })
  })

  it('drops a late old-category response and rejects an old category action after switching', async () => {
    const requests: Array<{ input: FacetInput; request: Deferred<FacetResponse> }> = []
    const api = makeApi((input) => {
      const request = makePendingRequest()
      requests.push({ input, request })
      return request.promise
    })
    const owner = makeOwner()

    owner.setCategory('games')
    owner.setCategory('audio')
    expect(requests.map(({ input }) => input.categoryId)).toEqual(['games', 'audio'])
    expect(owner.getSearchLocation('games', 'shared')).toBeNull()
    expect(owner.getSearchLocation('audio', 'shared')).toBeNull()

    requests[1]!.request.resolve(makeResponse('audio', [
      { tagCanonical: 'shared', tagDisplay: '共有标签', count: 4 },
    ]))
    await flushPromises()
    expect(owner.getSearchLocation('audio', 'shared')).toEqual({
      name: 'search',
      query: { categoryIds: 'audio', tags: '共有标签' },
    })

    requests[0]!.request.resolve(makeResponse('games', [
      { tagCanonical: 'shared', tagDisplay: '旧分类标签', count: 6 },
    ]))
    await flushPromises()

    expect(owner.categoryId.value).toBe('audio')
    expect(owner.facets.value).toEqual([{ tagCanonical: 'shared', tagDisplay: '共有标签', count: 4 }])
    expect(owner.getSearchLocation('games', 'shared')).toBeNull()
    expect(owner.getSearchLocation('audio', 'shared')).toEqual({
      name: 'search',
      query: { categoryIds: 'audio', tags: '共有标签' },
    })
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
  })

  it('forwards only selected-category members reloads and clears the selection on a matching delete', async () => {
    vi.useFakeTimers()
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, [
      { tagCanonical: 'cozy', tagDisplay: '温馨', count: 1 },
    ]))
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)

    owner.handleBroadcast({ changeType: 'members', categoryId: 'audio' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)

    owner.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenLastCalledWith({ categoryId: 'games' })

    owner.handleBroadcast({ changeType: 'delete', categoryId: 'audio' })
    expect(owner.categoryId.value).toBe('games')
    owner.handleBroadcast({ changeType: 'delete', categoryId: 'games' })
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(owner.getSearchLocation('games', 'cozy')).toBeNull()
  })

  it('disposes idempotently and blocks later requests, broadcasts, retries, and routes', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, [
      { tagCanonical: 'cozy', tagDisplay: '温馨', count: 1 },
    ]))
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()
    owner.dispose()
    owner.dispose()

    owner.setCategory('audio')
    await owner.retry()
    owner.handleBroadcast({ changeType: 'members', categoryId: 'games' })
    owner.handleBroadcast({ changeType: 'delete', categoryId: 'games' })
    expect(owner.getSearchLocation('games', 'cozy')).toBeNull()
    await flushPromises()

    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
  })
})
