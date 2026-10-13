import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useResourcePage } from '../../composables/useResourcePage'
import saveManager from '../../utils/SaveManager'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: Error) => void
}

type ObservedResult<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }

type ObservedPromise<T> = {
  completion: Promise<ObservedResult<T>>
  isSettled: () => boolean
}

const sortRequest = { pageType: 'books', sortBy: 'recent' }

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason: Error) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = (value) => resolve(value)
    rejectPromise = (reason) => reject(reason)
  })

  return {
    promise,
    resolve: (value) => resolvePromise(value),
    reject: (reason) => rejectPromise(reason)
  }
}

function observe<T>(promise: Promise<T>): ObservedPromise<T> {
  let settled = false
  const completion: Promise<ObservedResult<T>> = promise.then(
    (value): ObservedResult<T> => {
      settled = true
      return { status: 'fulfilled', value }
    },
    (reason: unknown): ObservedResult<T> => {
      settled = true
      return { status: 'rejected', reason }
    }
  )

  return { completion, isSettled: () => settled }
}

async function withinNativeDeadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<T>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('sort save did not settle within the native 1000 ms deadline')),
        1000
      )
    })
    return await Promise.race([promise, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createPageSubject() {
  const items = ref([{ id: 'book-1' }, { id: 'book-2' }])
  const filteredItems = ref([{ id: 'book-1' }])
  const searchQuery = ref('memoir')
  const sortBy = ref('title')
  const actions = useResourcePage(
    { pageType: 'books', itemType: '书籍' },
    items,
    filteredItems,
    searchQuery,
    sortBy
  )

  return { actions, items, filteredItems, searchQuery, sortBy }
}

function savedSortLogCount(calls: ReadonlyArray<readonly unknown[]>): number {
  return calls.filter(([message]) =>
    typeof message === 'string' && message.includes('已保存')
  ).length
}

function requireFulfilled<T>(result: ObservedResult<T>): T {
  if (result.status === 'rejected') {
    throw new Error('sort save handler rejected instead of resolving its result')
  }
  return result.value
}

async function releaseAndRestore<T>(
  gate: Deferred<boolean>,
  observed: ObservedPromise<T>,
  restoreSpies: ReadonlyArray<() => void>
): Promise<void> {
  gate.resolve(false)
  try {
    await withinNativeDeadline(observed.completion)
  } finally {
    for (const restore of restoreSpies) restore()
  }
}

describe('useResourcePage sort save acknowledgement', () => {
  it('returns true and logs success only after the save acknowledges true', async () => {
    const gate = createDeferred<boolean>()
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
      (_pageType: string, _sortBy: string) => gate.promise
    )
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const subject = createPageSubject()
    const originalItems = subject.items.value
    const originalFilteredItems = subject.filteredItems.value
    subject.actions.handleSortByChanged(sortRequest.sortBy)

    const observed = observe(subject.actions.handleSortChanged(sortRequest))
    try {
      await Promise.resolve()
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(saveSpy).toHaveBeenCalledWith(sortRequest.pageType, sortRequest.sortBy)
      expect(observed.isSettled()).toBe(false)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(0)

      gate.resolve(true)
      const result = requireFulfilled(await withinNativeDeadline(observed.completion))

      expect(result).toBe(true)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(1)
      expect(logSpy).toHaveBeenCalledWith('✅ 已保存books页面排序方式:', sortRequest.sortBy)
      expect(subject.sortBy.value).toBe(sortRequest.sortBy)
      expect(subject.searchQuery.value).toBe('memoir')
      expect(subject.items.value).toBe(originalItems)
      expect(subject.filteredItems.value).toBe(originalFilteredItems)
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      await releaseAndRestore(gate, observed, [
        () => warnSpy.mockRestore(),
        () => logSpy.mockRestore(),
        () => saveSpy.mockRestore()
      ])
    }
  })

  it('returns false and omits the success log after the save acknowledges false', async () => {
    const gate = createDeferred<boolean>()
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
      (_pageType: string, _sortBy: string) => gate.promise
    )
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const subject = createPageSubject()
    const originalItems = subject.items.value
    const originalFilteredItems = subject.filteredItems.value
    subject.actions.handleSortByChanged(sortRequest.sortBy)

    const observed = observe(subject.actions.handleSortChanged(sortRequest))
    try {
      await Promise.resolve()
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(saveSpy).toHaveBeenCalledWith(sortRequest.pageType, sortRequest.sortBy)
      expect(observed.isSettled()).toBe(false)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(0)

      gate.resolve(false)
      const result = requireFulfilled(await withinNativeDeadline(observed.completion))

      expect(result).toBe(false)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(0)
      expect(subject.sortBy.value).toBe(sortRequest.sortBy)
      expect(subject.searchQuery.value).toBe('memoir')
      expect(subject.items.value).toBe(originalItems)
      expect(subject.filteredItems.value).toBe(originalFilteredItems)
    } finally {
      await releaseAndRestore(gate, observed, [
        () => warnSpy.mockRestore(),
        () => logSpy.mockRestore(),
        () => saveSpy.mockRestore()
      ])
    }
  })

  it('preserves the rejection warning and resolves false when the save rejects', async () => {
    const gate = createDeferred<boolean>()
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
      (_pageType: string, _sortBy: string) => gate.promise
    )
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const subject = createPageSubject()
    const originalItems = subject.items.value
    const originalFilteredItems = subject.filteredItems.value
    subject.actions.handleSortByChanged(sortRequest.sortBy)

    const observed = observe(subject.actions.handleSortChanged(sortRequest))
    const rejection = new Error('controlled sort transport rejection')
    try {
      await Promise.resolve()
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(saveSpy).toHaveBeenCalledWith(sortRequest.pageType, sortRequest.sortBy)
      expect(observed.isSettled()).toBe(false)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(0)

      gate.reject(rejection)
      const result = requireFulfilled(await withinNativeDeadline(observed.completion))

      expect(result).toBe(false)
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledWith('保存排序方式失败:', rejection)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(0)
      expect(subject.sortBy.value).toBe(sortRequest.sortBy)
      expect(subject.searchQuery.value).toBe('memoir')
      expect(subject.items.value).toBe(originalItems)
      expect(subject.filteredItems.value).toBe(originalFilteredItems)
    } finally {
      await releaseAndRestore(gate, observed, [
        () => warnSpy.mockRestore(),
        () => logSpy.mockRestore(),
        () => saveSpy.mockRestore()
      ])
    }
  })
})
