import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  useAppUsageTracking,
  type AppUsageTrackingApi,
  type AppUsageTrackingLogger,
  type AppUsageTrackingSaveManager,
} from '../../composables/useAppUsageTracking'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

interface PromiseState<T> {
  settled: boolean
  fulfilled: boolean
  value: T | undefined
}

interface Observed<T> {
  promise: Promise<T>
  state: PromiseState<T>
  drained: Promise<void>
}

interface TestScope {
  deferred<T>(release: (gate: Deferred<T>) => void): Deferred<T>
  observe<T>(promise: Promise<T>): Observed<T>
  onCleanup(cleanup: () => void | Promise<void>): void
  cleanup(): Promise<void>
}

function makeTestScope(): TestScope {
  const releases: Array<() => void> = []
  const drains: Promise<void>[] = []
  const cleanupActions: Array<() => void | Promise<void>> = []
  const outcomeChecks: Array<() => void> = []

  return {
    deferred<T>(release: (gate: Deferred<T>) => void): Deferred<T> {
      let resolvePromise: (value: T) => void = () => undefined
      let settled = false
      const promise = new Promise<T>((resolve) => {
        resolvePromise = resolve
      })
      const gate: Deferred<T> = {
        promise,
        resolve(value) {
          if (settled) return
          settled = true
          resolvePromise(value)
        },
      }

      releases.push(() => release(gate))
      return gate
    },

    observe<T>(promise: Promise<T>): Observed<T> {
      const state: PromiseState<T> = {
        settled: false,
        fulfilled: false,
        value: undefined,
      }
      const drained = promise.then(
        (value) => {
          state.settled = true
          state.fulfilled = true
          state.value = value
        },
        () => {
          state.settled = true
        },
      )
      drains.push(drained)
      outcomeChecks.push(() => {
        if (!state.settled) throw new Error('An observed promise was not drained')
        if (!state.fulfilled) throw new Error('An observed promise rejected')
      })
      return { promise, state, drained }
    },

    onCleanup(cleanup): void {
      cleanupActions.push(cleanup)
    },

    async cleanup(): Promise<void> {
      for (const release of releases) release()
      for (const cleanup of cleanupActions) await cleanup()
      await Promise.all(drains)
      for (const check of outcomeChecks) check()
    },
  }
}

interface SaveManagerMock extends AppUsageTrackingSaveManager {
  startUsageTracking: Mock<AppUsageTrackingSaveManager['startUsageTracking']>
  endUsageTracking: Mock<AppUsageTrackingSaveManager['endUsageTracking']>
}

interface LoggerMock extends AppUsageTrackingLogger {
  log: Mock<AppUsageTrackingLogger['log']>
  error: Mock<AppUsageTrackingLogger['error']>
}

const START_SUCCESS_MESSAGE = '应用使用时长跟踪已开始'
const STOP_SUCCESS_MESSAGE = '应用使用时长跟踪已停止'

async function verifyDestroyedStartAdmission(action: 'dispose' | 'stop'): Promise<void> {
  const scope = makeTestScope()
  const startGate = scope.deferred<boolean>((gate) => gate.resolve(true))
  const endGate = scope.deferred<boolean>((gate) => gate.resolve(true))
  const startGateDrain = scope.observe(startGate.promise)
  const endGateDrain = scope.observe(endGate.promise)

  let announceEndCalled: () => void = () => undefined
  const endCalled = scope.observe(new Promise<void>((resolve) => {
    announceEndCalled = resolve
  }))

  const saveManager: SaveManagerMock = {
    startUsageTracking: vi.fn<AppUsageTrackingSaveManager['startUsageTracking']>(() => startGate.promise),
    endUsageTracking: vi.fn<AppUsageTrackingSaveManager['endUsageTracking']>(() => {
      announceEndCalled()
      return endGate.promise
    }),
  }
  const logger: LoggerMock = {
    log: vi.fn<AppUsageTrackingLogger['log']>(),
    error: vi.fn<AppUsageTrackingLogger['error']>(),
  }
  const tracking: AppUsageTrackingApi = useAppUsageTracking({ saveManager, logger })

  scope.onCleanup(async () => {
    announceEndCalled()
    tracking.dispose()
    await scope.observe(tracking.stop()).drained
  })

  const acceptedStart = scope.observe(tracking.start())
  const sharedStart = scope.observe(tracking.start())
  let pendingStop: Observed<void> | undefined

  try {
    expect(sharedStart.promise).toBe(acceptedStart.promise)
    expect(acceptedStart.state.settled).toBe(false)
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).not.toHaveBeenCalled()

    if (action === 'dispose') {
      tracking.dispose()
    } else {
      pendingStop = scope.observe(tracking.stop())
      expect(pendingStop.promise).toBe(acceptedStart.promise)
      expect(pendingStop.state.settled).toBe(false)
    }

    const repeatedAfterDestruction = scope.observe(tracking.start())
    expect(repeatedAfterDestruction.promise).not.toBe(acceptedStart.promise)

    const immediateResolutionProbe = scope.observe(Promise.resolve())
    await immediateResolutionProbe.drained
    expect(repeatedAfterDestruction.state.settled).toBe(true)
    expect(repeatedAfterDestruction.state.fulfilled).toBe(true)
    expect(repeatedAfterDestruction.state.value).toBeUndefined()
    expect(acceptedStart.state.settled).toBe(false)
    expect(pendingStop?.state.settled ?? false).toBe(false)
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).not.toHaveBeenCalled()

    startGate.resolve(true)
    await startGateDrain.drained
    await Promise.race([endCalled.drained, acceptedStart.drained])

    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    expect(acceptedStart.state.settled).toBe(false)
    expect(pendingStop?.state.settled ?? false).toBe(false)
    expect(logger.log).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()

    endGate.resolve(true)
    const lifecycleDrains = [startGateDrain.drained, endGateDrain.drained, acceptedStart.drained, sharedStart.drained]
    if (pendingStop) lifecycleDrains.push(pendingStop.drained)
    await Promise.all(lifecycleDrains)

    expect(acceptedStart.state.value).toBeUndefined()
    expect(sharedStart.state.value).toBeUndefined()
    expect(pendingStop?.state.value).toBeUndefined()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    expect(logger.log).toHaveBeenCalledTimes(1)
    expect(logger.log).toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    expect(logger.log).not.toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
    expect(logger.error).not.toHaveBeenCalled()

    const repeatedAfterEnd = scope.observe(tracking.start())
    const afterEndResolutionProbe = scope.observe(Promise.resolve())
    await afterEndResolutionProbe.drained
    await repeatedAfterEnd.drained
    expect(repeatedAfterEnd.state.fulfilled).toBe(true)
    expect(repeatedAfterEnd.state.value).toBeUndefined()
    expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
    expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
  } finally {
    await scope.cleanup()
  }
}

describe('useAppUsageTracking disposed admission', () => {
  it('immediately ignores repeat start after dispose or stop while accepted start still waits for end', async () => {
    await verifyDestroyedStartAdmission('dispose')
    await verifyDestroyedStartAdmission('stop')
  })
})
