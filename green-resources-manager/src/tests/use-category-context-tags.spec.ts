import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { CategoryContextTagsApi } from '../composables/useCategoryContextTags'
import { useCategoryContextTags } from '../composables/useCategoryContextTags'
import type { CategoryEnvelope, CategoryTagFacetsResult } from '../types/category'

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

function makeApi(loader: FacetLoader) {
  const api = { categoryTagFacets: vi.fn(loader) }
  Object.assign(window, { electronAPI: api })
  return api
}

const owners: CategoryContextTagsApi[] = []
function makeOwner(): CategoryContextTagsApi {
  const owner = useCategoryContextTags()
  owners.push(owner)
  return owner
}

afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose()
  vi.useRealTimers()
  Object.assign(window, { electronAPI: undefined })
})

describe('useCategoryContextTags', () => {
  it('loads only the selected category and distinguishes a successful empty result', async () => {
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, []))
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()

    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(api.categoryTagFacets).toHaveBeenCalledWith({ categoryId: 'games' })
    expect(owner.categoryId.value).toBe('games')
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
    expect(owner.error.value).toBe('')
  })

  it('retains only validated API display values, canonical identities, and counts', async () => {
    const returned = [
      { tagCanonical: 'sci-fi', tagDisplay: '科幻', count: 4 },
      { tagCanonical: 'slice-of-life', tagDisplay: '日常', count: 2 },
    ]
    makeApi(async ({ categoryId }) => makeResponse(categoryId, returned))
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()

    expect(owner.facets.value).toEqual(returned)
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
  })

  it('treats a missing API as an error instead of a successful empty Tag list', async () => {
    Object.assign(window, { electronAPI: undefined })
    const owner = makeOwner()

    owner.setCategory('games')
    await flushPromises()

    expect(owner.error.value).toBe('API_NOT_AVAILABLE')
    expect(owner.facets.value).toEqual([])
    expect(owner.loading.value).toBe(false)
  })

  it('treats rejected, failed, mismatched, and malformed responses as errors', async () => {
    const cases: Array<{ name: string; loader: FacetLoader }> = [
      {
        name: 'rejected promise',
        loader: async () => { throw new Error('private database detail') },
      },
      {
        name: 'failed envelope',
        loader: async () => ({ ok: false, code: 'DATABASE_ERROR' }),
      },
      {
        name: 'category mismatch',
        loader: async () => makeResponse('other', []),
      },
      {
        name: 'invalid count',
        loader: async ({ categoryId }) => makeResponse(categoryId, [
          { tagCanonical: 'invalid', tagDisplay: 'Invalid', count: -1 },
        ]),
      },
    ]

    for (const testCase of cases) {
      const api = makeApi(testCase.loader)
      const owner = makeOwner()
      owner.setCategory('games')
      await flushPromises()

      expect(api.categoryTagFacets, testCase.name).toHaveBeenCalledTimes(1)
      expect(owner.error.value, testCase.name).not.toBe('')
      expect(owner.facets.value, testCase.name).toEqual([])
      expect(owner.loading.value, testCase.name).toBe(false)
      owner.dispose()
    }
  })

  it('drops a slow old category response after switching to a newer category', async () => {
    const calls: Array<{ input: FacetInput; request: Deferred<FacetResponse> }> = []
    const api = makeApi((input) => {
      const request = deferred<FacetResponse>()
      calls.push({ input, request })
      return request.promise
    })
    const owner = makeOwner()

    owner.setCategory('category-a')
    owner.setCategory('category-b')
    expect(calls.map((call) => call.input.categoryId)).toEqual(['category-a', 'category-b'])

    calls[1]!.request.resolve(makeResponse('category-b', [
      { tagCanonical: 'b', tagDisplay: 'B only', count: 5 },
    ]))
    await flushPromises()
    calls[0]!.request.resolve(makeResponse('category-a', [
      { tagCanonical: 'a', tagDisplay: 'stale A', count: 9 },
    ]))
    await flushPromises()

    expect(owner.categoryId.value).toBe('category-b')
    expect(owner.facets.value).toEqual([{ tagCanonical: 'b', tagDisplay: 'B only', count: 5 }])
    expect(owner.facets.value.some((facet) => facet.tagDisplay === 'stale A')).toBe(false)
    expect(owner.error.value).toBe('')
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
  })

  it('clear, matching delete, and dispose invalidate in-flight results immediately', async () => {
    const calls: Array<Deferred<FacetResponse>> = []
    makeApi(({ categoryId }) => {
      const request = deferred<FacetResponse>()
      calls.push(request)
      return request.promise.then((response) => {
        expect(response.data?.categoryId).toBe(categoryId)
        return response
      })
    })
    const owner = makeOwner()

    owner.setCategory('clear-me')
    owner.setCategory(null)
    calls[0]!.resolve(makeResponse('clear-me', [{ tagCanonical: 'x', tagDisplay: 'late', count: 1 }]))
    await flushPromises()
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
    expect(owner.error.value).toBe('')

    owner.setCategory('delete-me')
    owner.handleBroadcast({ changeType: 'delete', categoryId: 'delete-me' })
    calls[1]!.resolve(makeResponse('delete-me', [{ tagCanonical: 'y', tagDisplay: 'late delete', count: 1 }]))
    await flushPromises()
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])

    owner.setCategory('dispose-me')
    owner.dispose()
    calls[2]!.resolve(makeResponse('dispose-me', [{ tagCanonical: 'z', tagDisplay: 'late dispose', count: 1 }]))
    await flushPromises()
    expect(owner.categoryId.value).toBeNull()
    expect(owner.facets.value).toEqual([])
  })

  it('retries the current category with a fresh request after failure', async () => {
    let attempt = 0
    const api = makeApi(async ({ categoryId }) => {
      attempt += 1
      if (attempt === 1) return { ok: false, code: 'DATABASE_ERROR' }
      return makeResponse(categoryId, [{ tagCanonical: 'cozy', tagDisplay: '温馨', count: 2 }])
    })
    const owner = makeOwner()

    owner.setCategory('custom-one')
    await flushPromises()
    expect(owner.error.value).toBe('DATABASE_ERROR')
    await owner.retry()

    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenLastCalledWith({ categoryId: 'custom-one' })
    expect(owner.facets.value).toEqual([{ tagCanonical: 'cozy', tagDisplay: '温馨', count: 2 }])
    expect(owner.error.value).toBe('')
    expect(owner.loading.value).toBe(false)
  })

  it('debounces only the selected category members broadcast and cancels pending reloads on disposal', async () => {
    vi.useFakeTimers()
    const api = makeApi(async ({ categoryId }) => makeResponse(categoryId, []))
    const owner = makeOwner()
    owner.setCategory('current')
    await flushPromises()

    owner.handleBroadcast({ changeType: 'members', categoryId: 'other' })
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)

    owner.handleBroadcast({ changeType: 'members', categoryId: 'current' })
    owner.handleBroadcast({ changeType: 'members' })
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    expect(api.categoryTagFacets).toHaveBeenLastCalledWith({ categoryId: 'current' })

    owner.handleBroadcast({ changeType: 'members', categoryId: 'current' })
    owner.dispose()
    await vi.advanceTimersByTimeAsync(120)
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
  })
})
