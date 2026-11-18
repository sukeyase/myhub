import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  useAppUsageTracking,
  type AppUsageTrackingApi,
  type AppUsageTrackingLogger,
  type AppUsageTrackingSaveManager,
} from '../../composables/useAppUsageTracking'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

interface PromiseState {
  settled: boolean
  rejection: unknown
}

interface ObservedPromise {
  state: PromiseState
  drained: Promise<void>
}

interface TestScope {
  deferred<T>(release: (gate: Deferred<T>) => void): Deferred<T>
  observe(promise: Promise<void>): ObservedPromise
  cleanup(): Promise<void>
}

function makeTestScope(): TestScope {
  const releases: Array<() => void> = []
  const drains: Promise<void>[] = []

  return {
    deferred<T>(release: (gate: Deferred<T>) => void): Deferred<T> {
      let resolvePromise: (value: T) => void = () => {}
      let rejectPromise: (reason: unknown) => void = () => {}
      let settled = false
      const promise = new Promise<T>((resolve, reject) => {
        resolvePromise = resolve
        rejectPromise = reject
      })
      const gate: Deferred<T> = {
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
      }

      releases.push(() => release(gate))
      return gate
    },

    observe(promise: Promise<void>): ObservedPromise {
      const state: PromiseState = { settled: false, rejection: undefined }
      const drained = promise.then(
        () => {
          state.settled = true
        },
        (error: unknown) => {
          state.settled = true
          state.rejection = error
        },
      )
      drains.push(drained)
      return { state, drained }
    },

    async cleanup(): Promise<void> {
      for (const release of releases) release()
      await Promise.all(drains)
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

interface SetupResult {
  tracking: AppUsageTrackingApi
  saveManager: SaveManagerMock
  logger: LoggerMock
}

function setup(): SetupResult {
  const saveManager: SaveManagerMock = {
    startUsageTracking: vi.fn<AppUsageTrackingSaveManager['startUsageTracking']>(async () => true),
    endUsageTracking: vi.fn<AppUsageTrackingSaveManager['endUsageTracking']>(async () => true),
  }
  const logger: LoggerMock = {
    log: vi.fn<AppUsageTrackingLogger['log']>(),
    error: vi.fn<AppUsageTrackingLogger['error']>(),
  }
  const tracking = useAppUsageTracking({ saveManager, logger })
  return { tracking, saveManager, logger }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('useAppUsageTracking 重叠 stop 完成信号', () => {
  it('活跃会话中重叠的 stop 都等待同一次 end 成功', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager } = setup()

    try {
      const start = scope.observe(tracking.start())
      await start.drained
      expect(start.state.rejection).toBeUndefined()

      const endGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      saveManager.endUsageTracking.mockReturnValueOnce(endGate.promise)

      const firstStop = scope.observe(tracking.stop())
      await flushMicrotasks()
      const secondStop = scope.observe(tracking.stop())
      await flushMicrotasks()

      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(firstStop.state.settled).toBe(false)
      expect(secondStop.state.settled).toBe(false)

      endGate.resolve(true)
      await Promise.all([firstStop.drained, secondStop.drained])

      expect(firstStop.state.rejection).toBeUndefined()
      expect(secondStop.state.rejection).toBeUndefined()

      const startAfterStop = scope.observe(tracking.start())
      await startAfterStop.drained
      expect(startAfterStop.state.rejection).toBeUndefined()
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    } finally {
      await scope.cleanup()
    }
  })

  it('start pending 时重叠的 stop 等待串联的 end 完成', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager } = setup()

    try {
      const startGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      const endGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      saveManager.startUsageTracking.mockReturnValueOnce(startGate.promise)
      saveManager.endUsageTracking.mockReturnValueOnce(endGate.promise)

      const start = scope.observe(tracking.start())
      const firstStop = scope.observe(tracking.stop())
      await flushMicrotasks()
      expect(start.state.settled).toBe(false)
      expect(firstStop.state.settled).toBe(false)

      startGate.resolve(true)
      await flushMicrotasks()
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)

      const secondStop = scope.observe(tracking.stop())
      await flushMicrotasks()
      expect(start.state.settled).toBe(false)
      expect(firstStop.state.settled).toBe(false)
      expect(secondStop.state.settled).toBe(false)

      endGate.resolve(true)
      await Promise.all([start.drained, firstStop.drained, secondStop.drained])

      expect(start.state.rejection).toBeUndefined()
      expect(firstStop.state.rejection).toBeUndefined()
      expect(secondStop.state.rejection).toBeUndefined()
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    } finally {
      await scope.cleanup()
    }
  })

  it('end 失败时重叠的 stop 都等待吞错处理并 resolve', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager, logger } = setup()
    const endFailure = new Error('end failure')

    try {
      const start = scope.observe(tracking.start())
      await start.drained
      expect(start.state.rejection).toBeUndefined()

      const endGate = scope.deferred<boolean>((gate) => gate.reject(endFailure))
      saveManager.endUsageTracking.mockReturnValueOnce(endGate.promise)

      const firstStop = scope.observe(tracking.stop())
      await flushMicrotasks()
      const secondStop = scope.observe(tracking.stop())
      await flushMicrotasks()

      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(firstStop.state.settled).toBe(false)
      expect(secondStop.state.settled).toBe(false)

      endGate.reject(endFailure)
      await Promise.all([firstStop.drained, secondStop.drained])

      expect(firstStop.state.rejection).toBeUndefined()
      expect(secondStop.state.rejection).toBeUndefined()
      expect(logger.error).toHaveBeenCalledTimes(1)
      expect(logger.error.mock.calls[0]?.[0]).toBe('停止应用使用时长跟踪失败:')
      expect(logger.error.mock.calls[0]?.[1]).toBe(endFailure)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
    } finally {
      await scope.cleanup()
    }
  })

  it('start 失败时 pending 的两个 stop 都 resolve 且不会调用 end', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager, logger } = setup()
    const startFailure = new Error('start failure')

    try {
      const startGate = scope.deferred<boolean>((gate) => gate.reject(startFailure))
      saveManager.startUsageTracking.mockReturnValueOnce(startGate.promise)

      const start = scope.observe(tracking.start())
      const firstStop = scope.observe(tracking.stop())
      const secondStop = scope.observe(tracking.stop())
      await flushMicrotasks()

      expect(start.state.settled).toBe(false)
      expect(firstStop.state.settled).toBe(false)
      expect(secondStop.state.settled).toBe(false)

      startGate.reject(startFailure)
      await Promise.all([start.drained, firstStop.drained, secondStop.drained])

      expect(start.state.rejection).toBeUndefined()
      expect(firstStop.state.rejection).toBeUndefined()
      expect(secondStop.state.rejection).toBeUndefined()
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).not.toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalledTimes(1)
      expect(logger.error.mock.calls[0]?.[0]).toBe('开始应用使用时长跟踪失败:')
      expect(logger.error.mock.calls[0]?.[1]).toBe(startFailure)

      const startAfterStop = scope.observe(tracking.start())
      await startAfterStop.drained
      expect(startAfterStop.state.rejection).toBeUndefined()
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).not.toHaveBeenCalled()
    } finally {
      await scope.cleanup()
    }
  })
})
