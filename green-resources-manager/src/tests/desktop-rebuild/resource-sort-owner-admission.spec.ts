import { defineComponent, h, onUnmounted, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { useResourcePage, type ResourcePageConfig } from '../../composables/useResourcePage'
import saveManager from '../../utils/SaveManager'

type SortRequest = {
  pageType: string
  sortBy: string
}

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

type SortOutcome = {
  acknowledge: (gate: Deferred<boolean>) => void
  expectedResult: boolean
  expectedWarning: Error | null
  expectedSuccessLogCount: number
}

const sortRequest: SortRequest = { pageType: 'books', sortBy: 'recent' }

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
        () => reject(new Error('sort owner save did not settle within the native 1000 ms deadline')),
        1000
      )
    })
    return await Promise.race([promise, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createSortHost() {
  const config: ResourcePageConfig = { pageType: 'books', itemType: '书籍' }
  const items = ref([{ id: 'book-1' }, { id: 'book-2' }])
  const filteredItems = ref([{ id: 'book-1' }])
  const searchQuery = ref('memoir')
  const sortBy = ref('title')
  const unmountCount = ref(0)

  const component = defineComponent({
    name: 'ResourceSortOwnerTestHost',
    render: () => h('div'),
    setup() {
      const actions = useResourcePage(config, items, filteredItems, searchQuery, sortBy)
      onUnmounted(() => {
        unmountCount.value += 1
      })

      return {
        ...actions,
        items,
        filteredItems,
        searchQuery,
        sortBy
      }
    }
  })

  const wrapper = mount(component)
  return { wrapper, items, filteredItems, searchQuery, sortBy, unmountCount }
}

function savedSortLogCount(calls: ReadonlyArray<readonly unknown[]>): number {
  return calls.filter(([message]) =>
    typeof message === 'string' && message.includes('已保存')
  ).length
}

async function drainAndRestore<T>(
  observed: ObservedPromise<T>,
  closeOwner: () => void,
  restoreSpies: ReadonlyArray<() => void>
): Promise<void> {
  try {
    await withinNativeDeadline(observed.completion)
  } finally {
    try {
      closeOwner()
    } finally {
      for (const restore of restoreSpies) restore()
    }
  }
}

async function releaseAndRestore<T>(
  gate: Deferred<boolean>,
  observed: ObservedPromise<T>,
  closeOwner: () => void,
  restoreSpies: ReadonlyArray<() => void>
): Promise<void> {
  gate.resolve(false)
  await drainAndRestore(observed, closeOwner, restoreSpies)
}

describe('resource sort save owner admission', () => {
  it('rejects a new public sort save after its Vue owner unmounts', async () => {
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockResolvedValue(true)
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const host = createSortHost()
    const handleSortChanged = host.wrapper.vm.handleSortChanged
    const originalItems = host.items.value
    const originalFilteredItems = host.filteredItems.value
    const originalSearchQuery = host.searchQuery.value
    const originalSortBy = host.sortBy.value
    let observed: ObservedPromise<boolean> | undefined

    try {
      host.wrapper.unmount()
      expect.soft(host.unmountCount.value).toBe(1)

      observed = observe(handleSortChanged(sortRequest))
      const terminal = await withinNativeDeadline(observed.completion).catch(
        (reason: unknown): ObservedResult<boolean> => ({ status: 'rejected', reason })
      )

      expect.soft(terminal.status).toBe('fulfilled')
      if (terminal.status === 'fulfilled') {
        expect.soft(terminal.value).toBe(false)
      }
      expect.soft(saveSpy).not.toHaveBeenCalled()
      expect.soft(logSpy).not.toHaveBeenCalled()
      expect.soft(warnSpy).not.toHaveBeenCalled()
      expect.soft(host.items.value).toBe(originalItems)
      expect.soft(host.filteredItems.value).toBe(originalFilteredItems)
      expect.soft(host.searchQuery.value).toBe(originalSearchQuery)
      expect.soft(host.sortBy.value).toBe(originalSortBy)
      expect.soft(host.unmountCount.value).toBe(1)
    } finally {
      try {
        if (observed) await withinNativeDeadline(observed.completion)
      } finally {
        try {
          if (host.wrapper.exists()) host.wrapper.unmount()
        } finally {
          warnSpy.mockRestore()
          logSpy.mockRestore()
          saveSpy.mockRestore()
        }
      }
    }
  })

  it('keeps each admitted Boolean or rejection acknowledgement after its Vue owner unmounts', async () => {
    const rejection = new Error('controlled sort transport rejection after unmount')
    const outcomes: ReadonlyArray<SortOutcome> = [
      {
        acknowledge: (gate) => gate.resolve(true),
        expectedResult: true,
        expectedWarning: null,
        expectedSuccessLogCount: 1
      },
      {
        acknowledge: (gate) => gate.resolve(false),
        expectedResult: false,
        expectedWarning: null,
        expectedSuccessLogCount: 0
      },
      {
        acknowledge: (gate) => gate.reject(rejection),
        expectedResult: false,
        expectedWarning: rejection,
        expectedSuccessLogCount: 0
      }
    ]

    for (const outcome of outcomes) {
      const gate = createDeferred<boolean>()
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => gate.promise
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const host = createSortHost()
      const handleSortChanged = host.wrapper.vm.handleSortChanged
      const originalItems = host.items.value
      const originalFilteredItems = host.filteredItems.value
      const originalSearchQuery = host.searchQuery.value
      const originalSortBy = host.sortBy.value
      const observed = observe(handleSortChanged(sortRequest))

      try {
        expect.soft(saveSpy).toHaveBeenCalledTimes(1)
        expect.soft(saveSpy).toHaveBeenCalledWith(sortRequest.pageType, sortRequest.sortBy)
        expect.soft(observed.isSettled()).toBe(false)

        host.wrapper.unmount()
        expect.soft(host.unmountCount.value).toBe(1)

        outcome.acknowledge(gate)
        const terminal = await withinNativeDeadline(observed.completion).catch(
          (reason: unknown): ObservedResult<boolean> => ({ status: 'rejected', reason })
        )

        expect.soft(terminal.status).toBe('fulfilled')
        if (terminal.status === 'fulfilled') {
          expect.soft(terminal.value).toBe(outcome.expectedResult)
        }
        expect.soft(saveSpy).toHaveBeenCalledTimes(1)
        expect.soft(logSpy).toHaveBeenCalledTimes(outcome.expectedSuccessLogCount)
        expect.soft(savedSortLogCount(logSpy.mock.calls)).toBe(outcome.expectedSuccessLogCount)
        if (outcome.expectedWarning) {
          expect.soft(warnSpy).toHaveBeenCalledTimes(1)
          expect.soft(warnSpy).toHaveBeenCalledWith('保存排序方式失败:', outcome.expectedWarning)
        } else {
          expect.soft(warnSpy).not.toHaveBeenCalled()
        }
        expect.soft(host.items.value).toBe(originalItems)
        expect.soft(host.filteredItems.value).toBe(originalFilteredItems)
        expect.soft(host.searchQuery.value).toBe(originalSearchQuery)
        expect.soft(host.sortBy.value).toBe(originalSortBy)
        expect.soft(host.unmountCount.value).toBe(1)
      } finally {
        await releaseAndRestore(
          gate,
          observed,
          () => {
            if (host.wrapper.exists()) host.wrapper.unmount()
          },
          [
            () => warnSpy.mockRestore(),
            () => logSpy.mockRestore(),
            () => saveSpy.mockRestore()
          ]
        )
      }
    }
  })
})
