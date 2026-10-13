import { describe, expect, it, vi } from 'vitest'
import type {
  CategoriesChangedPayload,
  CategoryCountsResult,
  CategoryEnvelope,
  CategoryRecord,
} from '../types/category'
import { useCategories } from '../composables/useCategories'

type ListEnvelope = CategoryEnvelope<{ categories: CategoryRecord[] }>
type CountsEnvelope = CategoryEnvelope<CategoryCountsResult>
type CategoriesChangedListener = (payload: CategoriesChangedPayload) => void

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  release(): void
}

interface RequestPair {
  list: Deferred<ListEnvelope>
  counts: Deferred<CountsEnvelope>
}

function okList(categories: CategoryRecord[]): ListEnvelope {
  return { ok: true, data: { categories } }
}

function okCounts(counts: Record<string, number>): CountsEnvelope {
  return { ok: true, data: { counts } }
}

function makeCategory(id: string, displayName: string, version: number): CategoryRecord {
  return {
    id,
    kind: 'custom',
    displayName,
    icon: '',
    color: '#526f8f',
    description: `${displayName} category`,
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 1,
    isHidden: false,
    version,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function deferred<T>(fallback: T): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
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
    release() {
      if (settled) return
      settled = true
      resolvePromise(fallback)
    },
  }
}

function snapshot(store: ReturnType<typeof useCategories>) {
  return {
    categories: store.categories.value.map((category) => ({
      ...category,
      allowedResourceTypes: [...category.allowedResourceTypes],
    })),
    counts: { ...store.counts.value },
    loading: store.loading.value,
    loadError: store.loadError.value,
    reloadFailed: store.reloadFailed.value,
    hasLoaded: store.hasLoaded.value,
    status: store.status.value,
  }
}

async function drainPromiseJobs(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
}

function createHarness(requestCount: number) {
  const requests: RequestPair[] = Array.from({ length: requestCount }, () => ({
    list: deferred(okList([])),
    counts: deferred(okCounts({})),
  }))
  let nextRequestIndex = 0
  let activeRequestIndex = -1
  const listeners: CategoriesChangedListener[] = []
  let unsubscribeCalls = 0
  const stores: Array<ReturnType<typeof useCategories>> = []
  const operations: Array<Promise<unknown>> = []

  const api = {
    categoryList: vi.fn<() => Promise<ListEnvelope>>(() => {
      activeRequestIndex = nextRequestIndex
      nextRequestIndex += 1
      const request = requests[activeRequestIndex]
      if (!request) throw new Error('unexpected categoryList request in this case')
      return request.list.promise
    }),
    categoryResourceCounts: vi.fn<() => Promise<CountsEnvelope>>(() => {
      const request = requests[activeRequestIndex]
      if (!request) throw new Error('categoryResourceCounts has no paired categoryList request')
      return request.counts.promise
    }),
    onCategoriesChanged: vi.fn<(listener: CategoriesChangedListener) => () => void>((listener) => {
      listeners.push(listener)
      let subscribed = true
      return () => {
        if (!subscribed) return
        subscribed = false
        unsubscribeCalls += 1
      }
    }),
  }

  const previousApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousApiDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })

  return {
    api,
    requests,
    listeners,
    stores,
    operations,
    get unsubscribeCalls() {
      return unsubscribeCalls
    },
    createStore() {
      const store = useCategories()
      stores.push(store)
      return store
    },
    track<T>(operation: Promise<T>): Promise<T> {
      operations.push(operation)
      return operation
    },
    async cleanup(): Promise<void> {
      for (const store of stores) store.dispose()
      for (const request of requests) {
        request.list.release()
        request.counts.release()
      }
      try {
        await Promise.allSettled(operations)
        await drainPromiseJobs()
      } finally {
        if (previousApiDescriptor) {
          Object.defineProperty(window, 'electronAPI', previousApiDescriptor)
        } else {
          Reflect.deleteProperty(window, 'electronAPI')
        }
        vi.useRealTimers()
      }
    },
  }
}

describe('useCategories overlapping loads', () => {
  it('C01 keeps the newer complete list, versions, and counts when an older load finishes last', async () => {
    const harness = createHarness(2)
    try {
      const store = harness.createStore()
      const olderCategory = makeCategory('custom-1000000000-aaaaaaaa', 'Older snapshot', 3)
      const newerCategory = makeCategory('custom-2000000000-bbbbbbbb', 'Newer snapshot', 8)
      const olderLoad = harness.track(store.load())
      const newerLoad = harness.track(store.load())

      harness.requests[1].list.resolve(okList([newerCategory]))
      harness.requests[1].counts.resolve(okCounts({ [newerCategory.id]: 29 }))
      await newerLoad
      expect(store.categories.value).toEqual([newerCategory])
      expect(store.countOf(newerCategory.id)).toBe(29)

      harness.requests[0].list.resolve(okList([olderCategory]))
      harness.requests[0].counts.resolve(okCounts({ [olderCategory.id]: 4 }))
      await olderLoad

      expect(store.categories.value).toEqual([newerCategory])
      expect(store.categories.value[0].version).toBe(8)
      expect(store.counts.value).toEqual({ [newerCategory.id]: 29 })
      expect(store.status.value).toBe('loaded')
    } finally {
      await harness.cleanup()
    }
  })

  it('C02 keeps loading/status active when one load finishes while a newer load is still pending', async () => {
    const harness = createHarness(2)
    try {
      const store = harness.createStore()
      const firstCategory = makeCategory('custom-3000000000-cccccccc', 'First snapshot', 1)
      const secondCategory = makeCategory('custom-4000000000-dddddddd', 'Second snapshot', 2)
      const firstLoad = harness.track(store.load())
      const secondLoad = harness.track(store.load())

      harness.requests[0].list.resolve(okList([firstCategory]))
      harness.requests[0].counts.resolve(okCounts({ [firstCategory.id]: 6 }))
      await firstLoad

      expect(store.loading.value).toBe(true)
      expect(store.status.value).toBe('loading')
      expect(store.categories.value).toEqual([firstCategory])

      harness.requests[1].list.resolve(okList([secondCategory]))
      harness.requests[1].counts.resolve(okCounts({ [secondCategory.id]: 12 }))
      await secondLoad

      expect(store.loading.value).toBe(false)
      expect(store.status.value).toBe('loaded')
      expect(store.categories.value).toEqual([secondCategory])
    } finally {
      await harness.cleanup()
    }
  })

  it('C03 ignores an older rejected load after a newer load has succeeded', async () => {
    const harness = createHarness(2)
    try {
      const store = harness.createStore()
      const olderCategory = makeCategory('custom-5000000000-eeeeeeee', 'Rejected request snapshot', 4)
      const newerCategory = makeCategory('custom-6000000000-ffffffff', 'Current snapshot', 9)
      const olderLoad = harness.track(store.load())
      const newerLoad = harness.track(store.load())

      harness.requests[1].list.resolve(okList([newerCategory]))
      harness.requests[1].counts.resolve(okCounts({ [newerCategory.id]: 18 }))
      await newerLoad
      expect(store.reloadFailed.value).toBe(false)

      harness.requests[0].list.reject(new Error('older categoryList request rejected'))
      harness.requests[0].counts.resolve(okCounts({ [olderCategory.id]: 2 }))
      await olderLoad

      expect(store.categories.value).toEqual([newerCategory])
      expect(store.counts.value).toEqual({ [newerCategory.id]: 18 })
      expect(store.loadError.value).toBe('')
      expect(store.reloadFailed.value).toBe(false)
      expect(store.status.value).toBe('loaded')
    } finally {
      await harness.cleanup()
    }
  })

  it('C04 prevents an older fetchAuthoritative result from replacing newer public state', async () => {
    const harness = createHarness(2)
    try {
      const store = harness.createStore()
      const olderCategory = makeCategory('custom-7000000000-11111111', 'Earlier authoritative result', 5)
      const newerCategory = makeCategory('custom-8000000000-22222222', 'Current load result', 11)
      const olderAuthoritative = harness.track(store.fetchAuthoritative())
      const newerLoad = harness.track(store.load())

      harness.requests[1].list.resolve(okList([newerCategory]))
      harness.requests[1].counts.resolve(okCounts({ [newerCategory.id]: 31 }))
      await newerLoad

      harness.requests[0].list.resolve(okList([olderCategory]))
      harness.requests[0].counts.resolve(okCounts({ [olderCategory.id]: 7 }))
      const authoritativeResult = await olderAuthoritative

      expect(authoritativeResult).toEqual([newerCategory])
      expect(store.categories.value).toEqual([newerCategory])
      expect(store.counts.value).toEqual({ [newerCategory.id]: 31 })
      expect(store.categories.value[0].version).toBe(11)
    } finally {
      await harness.cleanup()
    }
  })

  it('C05 keeps a broadcast-triggered debounced reload from overwriting a newer load', async () => {
    const harness = createHarness(2)
    vi.useFakeTimers()
    try {
      const store = harness.createStore()
      const olderCategory = makeCategory('custom-9000000000-33333333', 'Broadcast snapshot', 6)
      const newerCategory = makeCategory('custom-1000000001-44444444', 'Explicit load snapshot', 12)

      store.handleBroadcast({ changeType: 'update' })
      store.handleBroadcast({ changeType: 'delete' })
      expect(harness.api.categoryList).not.toHaveBeenCalled()

      vi.advanceTimersByTime(299)
      expect(harness.api.categoryList).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(harness.api.categoryList).toHaveBeenCalledTimes(1)
      expect(harness.api.categoryResourceCounts).toHaveBeenCalledTimes(1)

      const newerLoad = harness.track(store.load())
      harness.requests[1].list.resolve(okList([newerCategory]))
      harness.requests[1].counts.resolve(okCounts({ [newerCategory.id]: 36 }))
      await newerLoad

      harness.requests[0].list.resolve(okList([olderCategory]))
      harness.requests[0].counts.resolve(okCounts({ [olderCategory.id]: 9 }))
      await drainPromiseJobs()

      expect(store.categories.value).toEqual([newerCategory])
      expect(store.counts.value).toEqual({ [newerCategory.id]: 36 })
      expect(store.reloadFailed.value).toBe(false)
    } finally {
      await harness.cleanup()
    }
  })

  it('C06 preserves serial retry, count normalization, and prior counts when the count source fails', async () => {
    const harness = createHarness(3)
    try {
      const store = harness.createStore()
      const known = makeCategory('custom-1100000000-55555555', 'Known count', 1)
      const zero = makeCategory('custom-1200000000-66666666', 'Real zero', 1)
      const unknown = makeCategory('custom-1300000000-77777777', 'Unknown count', 1)
      const invalid = makeCategory('custom-1400000000-88888888', 'Invalid count', 1)

      const failedFirstLoad = harness.track(store.load())
      harness.requests[0].list.resolve({ ok: false, code: 'DATABASE_ERROR' })
      harness.requests[0].counts.resolve(okCounts({ [known.id]: 5 }))
      await failedFirstLoad
      expect(store.status.value).toBe('listError')
      expect(store.loadError.value).toBe('DATABASE_ERROR')

      const retry = harness.track(store.load())
      harness.requests[1].list.resolve(okList([known, zero, unknown, invalid]))
      harness.requests[1].counts.resolve(okCounts({
        [known.id]: 7,
        [zero.id]: 0,
        [invalid.id]: -3,
      }))
      await retry

      expect(store.status.value).toBe('loaded')
      expect(store.loadError.value).toBe('')
      expect(store.countOf(known.id)).toBe(7)
      expect(store.countOf(zero.id)).toBe(0)
      expect(store.countOf(unknown.id)).toBeNull()
      expect(store.countOf(invalid.id)).toBeNull()
      expect(store.countsUnknown.value).toBe(true)

      const refresh = harness.track(store.load())
      harness.requests[2].list.resolve(okList([known, zero, unknown, invalid]))
      harness.requests[2].counts.resolve({ ok: false, code: 'DATABASE_ERROR' })
      await refresh

      expect(store.status.value).toBe('loaded')
      expect(store.reloadFailed.value).toBe(false)
      expect(store.countOf(known.id)).toBe(7)
      expect(store.countOf(zero.id)).toBe(0)
      expect(store.countOf(unknown.id)).toBeNull()
      expect(store.countOf(invalid.id)).toBeNull()
    } finally {
      await harness.cleanup()
    }
  })

  it('C07 prevents pending results/errors from writing after dispose and releases its listener/timer', async () => {
    const harness = createHarness(3)
    vi.useFakeTimers()
    try {
      const store = harness.createStore()
      const existingCategory = makeCategory('custom-1500000000-99999999', 'Existing snapshot', 3)
      const lateCategory = makeCategory('custom-1600000000-aaaaaaaa', 'Late snapshot', 10)
      const initialLoad = harness.track(store.load())
      harness.requests[0].list.resolve(okList([existingCategory]))
      harness.requests[0].counts.resolve(okCounts({ [existingCategory.id]: 13 }))
      await initialLoad

      store.subscribe()
      expect(harness.listeners).toHaveLength(1)
      const successAfterDispose = harness.track(store.load())
      const failureAfterDispose = harness.track(store.load())
      harness.listeners[0]({ changeType: 'update' })
      expect(vi.getTimerCount()).toBe(1)

      const stateAtDispose = snapshot(store)
      store.dispose()
      expect(harness.unsubscribeCalls).toBe(1)
      expect(vi.getTimerCount()).toBe(0)

      harness.requests[1].list.resolve(okList([lateCategory]))
      harness.requests[1].counts.resolve(okCounts({ [lateCategory.id]: 99 }))
      harness.requests[2].list.reject(new Error('pending load rejected after dispose'))
      harness.requests[2].counts.resolve(okCounts({ [existingCategory.id]: 14 }))
      await Promise.all([successAfterDispose, failureAfterDispose])

      expect(snapshot(store)).toEqual(stateAtDispose)
      harness.listeners[0]({ changeType: 'members' })
      vi.advanceTimersByTime(300)
      expect(harness.api.categoryList).toHaveBeenCalledTimes(3)
      expect(harness.api.categoryResourceCounts).toHaveBeenCalledTimes(3)
      expect(snapshot(store)).toEqual(stateAtDispose)
    } finally {
      await harness.cleanup()
    }
  })
})
