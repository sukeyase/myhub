import { defineComponent, h, onUnmounted, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { useResourcePage } from '../../composables/useResourcePage'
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

type SortExitOwner = ReturnType<typeof useResourcePage>['sortSaveExitOwner']
type SortExitResult = Awaited<ReturnType<SortExitOwner['prepareExit']>>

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

function track<T>(
  pending: Promise<unknown>[],
  promise: Promise<T>
): ObservedPromise<T> {
  const observed = observe(promise)
  pending.push(observed.completion)
  return observed
}

async function withinNativeDeadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<T>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('resource sort exit operation did not settle within the native 1000 ms deadline')),
        1000
      )
    })
    return await Promise.race([promise, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createSortHost() {
  const items = ref([{ id: 'book-1' }, { id: 'book-2' }])
  const filteredItems = ref([{ id: 'book-1' }])
  const searchQuery = ref('memoir')
  const sortBy = ref('title')
  const unmountCount = ref(0)
  let actions: ReturnType<typeof useResourcePage> | undefined

  const component = defineComponent({
    name: 'ResourceSortExitOwnerTestHost',
    render: () => h('div'),
    setup() {
      actions = useResourcePage(
        { pageType: 'books', itemType: '书籍' },
        items,
        filteredItems,
        searchQuery,
        sortBy
      )
      onUnmounted(() => {
        unmountCount.value += 1
      })

      return {
        ...actions,
        items,
        filteredItems,
        searchQuery,
        sortBy,
        unmountCount
      }
    }
  })

  const wrapper = mount(component)
  if (!actions) {
    throw new Error('real Vue host did not initialize useResourcePage')
  }

  return { wrapper, items, filteredItems, searchQuery, sortBy, unmountCount }
}

function savedSortLogCount(calls: ReadonlyArray<readonly unknown[]>): number {
  return calls.filter(([message]) =>
    typeof message === 'string' && message.includes('已保存')
  ).length
}

function requireFulfilled<T>(result: ObservedResult<T>): T {
  if (result.status === 'rejected') {
    throw new Error('resource sort operation rejected instead of resolving its result')
  }
  return result.value
}

async function drainReleaseAndRestore(
  gates: ReadonlyArray<Deferred<boolean>>,
  pending: ReadonlyArray<Promise<unknown>>,
  closeOwner: () => void,
  restoreSpies: ReadonlyArray<() => void>
): Promise<void> {
  for (const gate of gates) gate.resolve(false)

  let drainFailure: unknown
  for (const operation of pending) {
    try {
      await withinNativeDeadline(operation)
    } catch (reason: unknown) {
      if (drainFailure === undefined) drainFailure = reason
    }
  }

  try {
    closeOwner()
  } finally {
    for (const restore of restoreSpies) restore()
  }

  if (drainFailure !== undefined) throw drainFailure
}

describe('resource sort save-exit owner', () => {
  it('shares an idle lease, blocks sort writes while ready, and commits without saving again', async () => {
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockResolvedValue(true)
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const pending: Promise<unknown>[] = []
    const host = createSortHost()
    const publicHost = host.wrapper.vm
    const owner = publicHost.sortSaveExitOwner
    const originalSortBy = host.sortBy.value

    try {
      const preparePromise = owner.prepareExit('idle-books-sort')
      expect(owner.prepareExit('idle-books-sort')).toBe(preparePromise)
      const prepareObserved = track(pending, preparePromise)
      const prepareResult = requireFulfilled(
        await withinNativeDeadline(prepareObserved.completion)
      )

      expect(prepareResult.ok).toBe(true)
      expect(await withinNativeDeadline(owner.prepareExit('other-books-sort'))).toEqual({
        ok: false,
        code: 'EXIT_ATTEMPT_BUSY'
      })
      expect(saveSpy).not.toHaveBeenCalled()

      const blockedSave = track(
        pending,
        publicHost.handleSortChanged({ pageType: 'books', sortBy: 'popular' })
      )
      expect(requireFulfilled(await withinNativeDeadline(blockedSave.completion))).toBe(false)
      publicHost.handleSortByChanged('author')
      expect(host.sortBy.value).toBe(originalSortBy)
      expect(saveSpy).not.toHaveBeenCalled()
      expect(logSpy).not.toHaveBeenCalled()

      const commitPromise = owner.commitExit('idle-books-sort')
      expect(owner.commitExit('idle-books-sort')).toBe(commitPromise)
      const commitObserved = track(pending, commitPromise)
      expect(requireFulfilled(await withinNativeDeadline(commitObserved.completion)).ok).toBe(true)
      expect(owner.abortExit('idle-books-sort').ok).toBe(false)
      expect(saveSpy).not.toHaveBeenCalled()
      expect(logSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      await drainReleaseAndRestore(
        [],
        pending,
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
  })

  it('registers the held save before a reentrant public prepare and commits after its full acknowledgement', async () => {
    const gate = createDeferred<boolean>()
    let reentrantOwner: SortExitOwner | undefined
    let reentrantPrepare: Promise<SortExitResult> | undefined
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
      (_pageType: string, _sortBy: string) => {
        if (reentrantOwner && !reentrantPrepare) {
          reentrantPrepare = reentrantOwner.prepareExit('reentrant-books-sort')
        }
        return gate.promise
      }
    )
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const pending: Promise<unknown>[] = []
    const host = createSortHost()
    const publicHost = host.wrapper.vm
    const owner = publicHost.sortSaveExitOwner
    reentrantOwner = owner
    const heldLegacySave = track(pending, publicHost.handleSortChanged(sortRequest))

    try {
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(reentrantPrepare).toBeDefined()
      if (!reentrantPrepare) throw new Error('save boundary did not reenter the public prepare method')

      const sharedPrepare = owner.prepareExit('reentrant-books-sort')
      expect(sharedPrepare).toBe(reentrantPrepare)
      const prepare = track(pending, sharedPrepare)
      expect(heldLegacySave.isSettled()).toBe(false)
      expect(prepare.isSettled()).toBe(false)

      const prematureCommit = track(
        pending,
        owner.commitExit('reentrant-books-sort')
      )
      expect(requireFulfilled(await withinNativeDeadline(prematureCommit.completion))).toEqual({
        ok: false,
        code: 'EXIT_NOT_PREPARED'
      })

      const rejectedConcurrentSave = track(
        pending,
        publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
      )
      expect(requireFulfilled(await withinNativeDeadline(rejectedConcurrentSave.completion))).toBe(false)
      expect(saveSpy).toHaveBeenCalledTimes(1)

      gate.resolve(true)
      expect(requireFulfilled(await withinNativeDeadline(heldLegacySave.completion))).toBe(true)
      expect(requireFulfilled(await withinNativeDeadline(prepare.completion)).ok).toBe(true)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(1)
      expect(warnSpy).not.toHaveBeenCalled()

      const commitPromise = owner.commitExit('reentrant-books-sort')
      expect(owner.commitExit('reentrant-books-sort')).toBe(commitPromise)
      const commit = track(pending, commitPromise)
      expect(requireFulfilled(await withinNativeDeadline(commit.completion)).ok).toBe(true)
      expect(saveSpy).toHaveBeenCalledTimes(1)
    } finally {
      await drainReleaseAndRestore(
        [gate],
        pending,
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
  })

  it('retires false and rejected prepares, then permits explicit successful recovery', async () => {
    for (const outcome of ['false', 'reject'] as const) {
      const gate = createDeferred<boolean>()
      const rejection = new Error('controlled sort save rejection')
      let callCount = 0
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => {
          callCount += 1
          return callCount === 1 ? gate.promise : Promise.resolve(true)
        }
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const pending: Promise<unknown>[] = []
      const host = createSortHost()
      const publicHost = host.wrapper.vm
      const owner = publicHost.sortSaveExitOwner

      try {
        const failedLegacySave = track(pending, publicHost.handleSortChanged(sortRequest))
        const failedPrepare = track(
          pending,
          owner.prepareExit('failed-' + outcome + '-books-sort')
        )
        expect(failedLegacySave.isSettled()).toBe(false)
        expect(failedPrepare.isSettled()).toBe(false)

        if (outcome === 'false') gate.resolve(false)
        else gate.reject(rejection)

        expect(requireFulfilled(await withinNativeDeadline(failedLegacySave.completion))).toBe(false)
        expect(requireFulfilled(await withinNativeDeadline(failedPrepare.completion))).toEqual({
          ok: false,
          code: 'SORT_SAVE_FAILED'
        })

        const retiredAttempt = track(
          pending,
          owner.prepareExit('failed-' + outcome + '-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(retiredAttempt.completion))).toEqual({
          ok: false,
          code: 'STALE_EXIT_ATTEMPT'
        })
        expect(saveSpy).toHaveBeenCalledTimes(1)

        const explicitRecovery = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
        )
        expect(requireFulfilled(await withinNativeDeadline(explicitRecovery.completion))).toBe(true)
        expect(saveSpy).toHaveBeenCalledTimes(2)

        const freshPrepare = track(
          pending,
          owner.prepareExit('fresh-' + outcome + '-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(freshPrepare.completion)).ok).toBe(true)
        const commit = track(
          pending,
          owner.commitExit('fresh-' + outcome + '-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(commit.completion)).ok).toBe(true)
        expect(saveSpy).toHaveBeenCalledTimes(2)
        expect(savedSortLogCount(logSpy.mock.calls)).toBe(1)

        if (outcome === 'reject') {
          expect(warnSpy).toHaveBeenCalledTimes(1)
          expect(warnSpy).toHaveBeenCalledWith('保存排序方式失败:', rejection)
        } else {
          expect(warnSpy).not.toHaveBeenCalled()
        }
      } finally {
        await drainReleaseAndRestore(
          [gate],
          pending,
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

  it('aborts only the prepare wait and reopens ordinary saves while the original native call remains held', async () => {
    const firstGate = createDeferred<boolean>()
    let callCount = 0
    const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
      (_pageType: string, _sortBy: string) => {
        callCount += 1
        return callCount === 1 ? firstGate.promise : Promise.resolve(true)
      }
    )
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    const pending: Promise<unknown>[] = []
    const host = createSortHost()
    const publicHost = host.wrapper.vm
    const owner = publicHost.sortSaveExitOwner

    try {
      const heldLegacySave = track(pending, publicHost.handleSortChanged(sortRequest))
      const prepare = track(pending, owner.prepareExit('aborted-books-sort'))
      expect(heldLegacySave.isSettled()).toBe(false)
      expect(prepare.isSettled()).toBe(false)

      expect(owner.abortExit('aborted-books-sort')).toEqual({ ok: true })
      expect(requireFulfilled(await withinNativeDeadline(prepare.completion))).toEqual({
        ok: false,
        code: 'EXIT_PREPARE_CANCELLED'
      })
      expect(heldLegacySave.isSettled()).toBe(false)
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(await withinNativeDeadline(owner.prepareExit('aborted-books-sort'))).toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT'
      })

      const reopenedSave = track(
        pending,
        publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
      )
      expect(requireFulfilled(await withinNativeDeadline(reopenedSave.completion))).toBe(true)
      expect(heldLegacySave.isSettled()).toBe(false)
      expect(saveSpy).toHaveBeenCalledTimes(2)

      firstGate.resolve(true)
      expect(requireFulfilled(await withinNativeDeadline(heldLegacySave.completion))).toBe(true)
      expect(savedSortLogCount(logSpy.mock.calls)).toBe(2)
      expect(warnSpy).not.toHaveBeenCalled()
      expect(saveSpy).toHaveBeenCalledTimes(2)
    } finally {
      await drainReleaseAndRestore(
        [firstGate],
        pending,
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
  })

  it('keeps completed and out-of-order outcomes tied to admission order until an explicit success recovers them', async () => {
    const runCompletedFalseRecovery = async (): Promise<void> => {
      let callCount = 0
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => {
          callCount += 1
          return Promise.resolve(callCount === 1 ? false : true)
        }
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const pending: Promise<unknown>[] = []
      const host = createSortHost()
      const publicHost = host.wrapper.vm
      const owner = publicHost.sortSaveExitOwner

      try {
        const completedFailure = track(pending, publicHost.handleSortChanged(sortRequest))
        expect(requireFulfilled(await withinNativeDeadline(completedFailure.completion))).toBe(false)

        const failedPrepare = track(
          pending,
          owner.prepareExit('completed-false-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(failedPrepare.completion))).toEqual({
          ok: false,
          code: 'SORT_SAVE_FAILED'
        })
        expect(saveSpy).toHaveBeenCalledTimes(1)
        const retired = track(
          pending,
          owner.prepareExit('completed-false-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(retired.completion))).toEqual({
          ok: false,
          code: 'STALE_EXIT_ATTEMPT'
        })
        expect(saveSpy).toHaveBeenCalledTimes(1)

        const explicitSuccess = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
        )
        expect(requireFulfilled(await withinNativeDeadline(explicitSuccess.completion))).toBe(true)
        const freshPrepare = track(
          pending,
          owner.prepareExit('completed-false-recovered-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(freshPrepare.completion)).ok).toBe(true)
        const commit = track(
          pending,
          owner.commitExit('completed-false-recovered-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(commit.completion)).ok).toBe(true)
        expect(saveSpy).toHaveBeenCalledTimes(2)
        expect(savedSortLogCount(logSpy.mock.calls)).toBe(1)
        expect(warnSpy).not.toHaveBeenCalled()
      } finally {
        await drainReleaseAndRestore(
          [],
          pending,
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

    const runLatestSuccessWithOlderLateFailure = async (): Promise<void> => {
      const olderFailure = createDeferred<boolean>()
      const latestSuccess = createDeferred<boolean>()
      let callCount = 0
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => {
          callCount += 1
          return callCount === 1 ? olderFailure.promise : latestSuccess.promise
        }
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const pending: Promise<unknown>[] = []
      const host = createSortHost()
      const publicHost = host.wrapper.vm
      const owner = publicHost.sortSaveExitOwner

      try {
        const older = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
        )
        const latest = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'recent' })
        )
        expect(saveSpy).toHaveBeenCalledTimes(2)

        latestSuccess.resolve(true)
        expect(requireFulfilled(await withinNativeDeadline(latest.completion))).toBe(true)
        expect(older.isSettled()).toBe(false)

        const snapshotPrepare = track(
          pending,
          owner.prepareExit('pending-older-failure-books-sort')
        )
        expect(snapshotPrepare.isSettled()).toBe(false)
        olderFailure.resolve(false)
        expect(requireFulfilled(await withinNativeDeadline(older.completion))).toBe(false)
        expect(requireFulfilled(await withinNativeDeadline(snapshotPrepare.completion))).toEqual({
          ok: false,
          code: 'SORT_SAVE_FAILED'
        })
        expect(saveSpy).toHaveBeenCalledTimes(2)

        const latestStatusPrepare = track(
          pending,
          owner.prepareExit('latest-success-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(latestStatusPrepare.completion)).ok).toBe(true)
        const commit = track(
          pending,
          owner.commitExit('latest-success-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(commit.completion)).ok).toBe(true)
        expect(saveSpy).toHaveBeenCalledTimes(2)
        expect(savedSortLogCount(logSpy.mock.calls)).toBe(1)
        expect(warnSpy).not.toHaveBeenCalled()
      } finally {
        await drainReleaseAndRestore(
          [olderFailure, latestSuccess],
          pending,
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

    const runLatestFailureWithOlderLateSuccess = async (): Promise<void> => {
      const olderSuccess = createDeferred<boolean>()
      const latestFailure = createDeferred<boolean>()
      let callCount = 0
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => {
          callCount += 1
          if (callCount === 1) return olderSuccess.promise
          if (callCount === 2) return latestFailure.promise
          return Promise.resolve(true)
        }
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const pending: Promise<unknown>[] = []
      const host = createSortHost()
      const publicHost = host.wrapper.vm
      const owner = publicHost.sortSaveExitOwner

      try {
        const older = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
        )
        const latest = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'recent' })
        )
        expect(saveSpy).toHaveBeenCalledTimes(2)

        latestFailure.resolve(false)
        expect(requireFulfilled(await withinNativeDeadline(latest.completion))).toBe(false)
        expect(older.isSettled()).toBe(false)
        olderSuccess.resolve(true)
        expect(requireFulfilled(await withinNativeDeadline(older.completion))).toBe(true)

        const failedPrepare = track(
          pending,
          owner.prepareExit('latest-failure-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(failedPrepare.completion))).toEqual({
          ok: false,
          code: 'SORT_SAVE_FAILED'
        })
        expect(saveSpy).toHaveBeenCalledTimes(2)

        const explicitSuccess = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'popular' })
        )
        expect(requireFulfilled(await withinNativeDeadline(explicitSuccess.completion))).toBe(true)
        const freshPrepare = track(
          pending,
          owner.prepareExit('latest-failure-recovered-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(freshPrepare.completion)).ok).toBe(true)
        const commit = track(
          pending,
          owner.commitExit('latest-failure-recovered-books-sort')
        )
        expect(requireFulfilled(await withinNativeDeadline(commit.completion)).ok).toBe(true)
        expect(saveSpy).toHaveBeenCalledTimes(3)
        expect(savedSortLogCount(logSpy.mock.calls)).toBe(2)
        expect(warnSpy).not.toHaveBeenCalled()
      } finally {
        await drainReleaseAndRestore(
          [olderSuccess, latestFailure],
          pending,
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

    await runCompletedFalseRecovery()
    await runLatestSuccessWithOlderLateFailure()
    await runLatestFailureWithOlderLateSuccess()
  })

  it('ends prepare on actual Vue unmount and preserves each late legacy acknowledgement', async () => {
    const outcomes = [
      { name: 'true', expectedLegacyResult: true, expectedLogCount: 1 },
      { name: 'false', expectedLegacyResult: false, expectedLogCount: 0 },
      { name: 'reject', expectedLegacyResult: false, expectedLogCount: 0 }
    ] as const

    for (const outcome of outcomes) {
      const gate = createDeferred<boolean>()
      const rejection = new Error('controlled late sort rejection after actual unmount')
      const saveSpy = vi.spyOn(saveManager, 'saveSortSetting').mockImplementation(
        (_pageType: string, _sortBy: string) => gate.promise
      )
      const logSpy = vi.spyOn(console, 'log')
      const warnSpy = vi.spyOn(console, 'warn')
      const pending: Promise<unknown>[] = []
      const host = createSortHost()
      const publicHost = host.wrapper.vm
      const owner = publicHost.sortSaveExitOwner
      const attemptId = 'unmounted-' + outcome.name + '-books-sort'

      try {
        const legacySave = track(pending, publicHost.handleSortChanged(sortRequest))
        const prepare = track(pending, owner.prepareExit(attemptId))
        expect(legacySave.isSettled()).toBe(false)
        expect(prepare.isSettled()).toBe(false)
        expect(saveSpy).toHaveBeenCalledTimes(1)

        host.wrapper.unmount()
        expect(host.unmountCount.value).toBe(1)
        expect(requireFulfilled(await withinNativeDeadline(prepare.completion))).toEqual({
          ok: false,
          code: 'EXIT_OWNER_DISPOSED'
        })
        expect(legacySave.isSettled()).toBe(false)

        const newPrepare = track(
          pending,
          owner.prepareExit('after-' + attemptId)
        )
        expect(requireFulfilled(await withinNativeDeadline(newPrepare.completion))).toEqual({
          ok: false,
          code: 'EXIT_OWNER_DISPOSED'
        })
        const disposedCommit = track(pending, owner.commitExit(attemptId))
        expect(requireFulfilled(await withinNativeDeadline(disposedCommit.completion))).toEqual({
          ok: false,
          code: 'EXIT_OWNER_DISPOSED'
        })
        expect(owner.abortExit(attemptId)).toEqual({
          ok: false,
          code: 'EXIT_OWNER_DISPOSED'
        })

        const postUnmountSave = track(
          pending,
          publicHost.handleSortChanged({ pageType: 'books', sortBy: 'title' })
        )
        expect(requireFulfilled(await withinNativeDeadline(postUnmountSave.completion))).toBe(false)
        expect(saveSpy).toHaveBeenCalledTimes(1)

        if (outcome.name === 'true') gate.resolve(true)
        else if (outcome.name === 'false') gate.resolve(false)
        else gate.reject(rejection)

        expect(requireFulfilled(await withinNativeDeadline(legacySave.completion))).toBe(
          outcome.expectedLegacyResult
        )
        const latePrepare = track(pending, owner.prepareExit(attemptId))
        expect(requireFulfilled(await withinNativeDeadline(latePrepare.completion))).toEqual({
          ok: false,
          code: 'EXIT_OWNER_DISPOSED'
        })
        expect(savedSortLogCount(logSpy.mock.calls)).toBe(outcome.expectedLogCount)
        if (outcome.name === 'reject') {
          expect(warnSpy).toHaveBeenCalledTimes(1)
          expect(warnSpy).toHaveBeenCalledWith('保存排序方式失败:', rejection)
        } else {
          expect(warnSpy).not.toHaveBeenCalled()
        }
        expect(saveSpy).toHaveBeenCalledTimes(1)
        expect(host.unmountCount.value).toBe(1)
      } finally {
        await drainReleaseAndRestore(
          [gate],
          pending,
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
