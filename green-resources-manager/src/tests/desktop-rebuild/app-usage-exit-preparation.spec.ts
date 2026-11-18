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
  reject(reason: unknown): void
}

interface PromiseState<T> {
  settled: boolean
  fulfilled: boolean
  value: T | undefined
  rejection: unknown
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
      let rejectPromise: (reason: unknown) => void = () => undefined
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

    observe<T>(promise: Promise<T>): Observed<T> {
      const state: PromiseState<T> = {
        settled: false,
        fulfilled: false,
        value: undefined,
        rejection: undefined,
      }
      const drained = promise.then(
        (value) => {
          state.settled = true
          state.fulfilled = true
          state.value = value
        },
        (reason: unknown) => {
          state.settled = true
          state.rejection = reason
        },
      )
      drains.push(drained)
      outcomeChecks.push(() => {
        if (!state.settled) throw new Error('An observed public lifecycle promise was not drained')
        if (!state.fulfilled) throw new Error('An observed public lifecycle promise rejected')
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

interface SetupResult {
  tracking: AppUsageTrackingApi
  saveManager: SaveManagerMock
  logger: LoggerMock
}

const START_SUCCESS_MESSAGE = '应用使用时长跟踪已开始'
const STOP_SUCCESS_MESSAGE = '应用使用时长跟踪已停止'
const START_FAILURE_MESSAGE = '开始应用使用时长跟踪失败:'
const STOP_FAILURE_MESSAGE = '停止应用使用时长跟踪失败:'

function setup(scope: TestScope, cleanupIds: ReadonlyArray<string>): SetupResult {
  const saveManager: SaveManagerMock = {
    startUsageTracking: vi.fn<AppUsageTrackingSaveManager['startUsageTracking']>(async () => true),
    endUsageTracking: vi.fn<AppUsageTrackingSaveManager['endUsageTracking']>(async () => true),
  }
  const logger: LoggerMock = {
    log: vi.fn<AppUsageTrackingLogger['log']>(),
    error: vi.fn<AppUsageTrackingLogger['error']>(),
  }
  const tracking = useAppUsageTracking({ saveManager, logger })

  scope.onCleanup(async () => {
    for (const id of cleanupIds) tracking.abortExit(id)
    tracking.dispose()
    await scope.observe(tracking.stop()).drained
  })

  return { tracking, saveManager, logger }
}

async function allowOnePromiseReactionTurn(): Promise<void> {
  await Promise.resolve()
}

describe('useAppUsageTracking exit preparation', () => {
  it('validates IDs and keeps idle, active, abort, and commit outcomes on the public API', async () => {
    const scope = makeTestScope()
    const maxLengthId = 'i'.repeat(128)
    const idle = setup(scope, [maxLengthId])
    const idleCommit = setup(scope, ['idle-commit'])
    const active = setup(scope, ['active-ready'])

    try {
      const emptyPrepare = scope.observe(idle.tracking.prepareExit(''))
      const leadingSpacePrepare = scope.observe(idle.tracking.prepareExit(' attempt'))
      const trailingSpacePrepare = scope.observe(idle.tracking.prepareExit('attempt '))
      const longPrepare = scope.observe(idle.tracking.prepareExit('x'.repeat(129)))
      const invalidCommit = scope.observe(idle.tracking.commitExit(' attempt'))

      expect(idle.tracking.abortExit('')).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await Promise.all([
        emptyPrepare.drained,
        leadingSpacePrepare.drained,
        trailingSpacePrepare.drained,
        longPrepare.drained,
        invalidCommit.drained,
      ])
      expect(await emptyPrepare.promise).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await leadingSpacePrepare.promise).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await trailingSpacePrepare.promise).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await longPrepare.promise).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await invalidCommit.promise).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(idle.tracking.abortExit('unknown')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      const unknownCommit = scope.observe(idle.tracking.commitExit('unknown'))
      await unknownCommit.drained
      expect(await unknownCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(idle.saveManager.startUsageTracking).not.toHaveBeenCalled()
      expect(idle.saveManager.endUsageTracking).not.toHaveBeenCalled()

      const maxLengthPrepare = scope.observe(idle.tracking.prepareExit(maxLengthId))
      const sharedMaxLengthPrepare = idle.tracking.prepareExit(maxLengthId)
      expect(sharedMaxLengthPrepare).toBe(maxLengthPrepare.promise)
      const busyPrepare = scope.observe(idle.tracking.prepareExit('second-idle-attempt'))
      const idleStart = scope.observe(idle.tracking.start())
      await Promise.all([maxLengthPrepare.drained, busyPrepare.drained, idleStart.drained])
      expect(await maxLengthPrepare.promise).toEqual({ ok: true })
      expect(await busyPrepare.promise).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(idleStart.state.value).toBeUndefined()
      expect(idle.saveManager.startUsageTracking).not.toHaveBeenCalled()
      expect(idle.saveManager.endUsageTracking).not.toHaveBeenCalled()

      expect(idle.tracking.abortExit(maxLengthId)).toEqual({ ok: true })
      const startAfterAbort = scope.observe(idle.tracking.start())
      await startAfterAbort.drained
      expect(startAfterAbort.state.value).toBeUndefined()
      expect(idle.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      const stopAfterAbort = scope.observe(idle.tracking.stop())
      await stopAfterAbort.drained
      expect(stopAfterAbort.state.value).toBeUndefined()
      expect(idle.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)

      const idleCommitPrepare = scope.observe(idleCommit.tracking.prepareExit('idle-commit'))
      await idleCommitPrepare.drained
      expect(await idleCommitPrepare.promise).toEqual({ ok: true })
      const idleCommitResult = scope.observe(idleCommit.tracking.commitExit('idle-commit'))
      await idleCommitResult.drained
      expect(await idleCommitResult.promise).toEqual({ ok: true })
      const startAfterIdleCommit = scope.observe(idleCommit.tracking.start())
      await startAfterIdleCommit.drained
      expect(startAfterIdleCommit.state.value).toBeUndefined()
      expect(idleCommit.saveManager.startUsageTracking).not.toHaveBeenCalled()
      expect(idleCommit.saveManager.endUsageTracking).not.toHaveBeenCalled()

      const activeStart = scope.observe(active.tracking.start())
      await activeStart.drained
      expect(activeStart.state.value).toBeUndefined()
      const activePrepare = scope.observe(active.tracking.prepareExit('active-ready'))
      const sharedActivePrepare = active.tracking.prepareExit('active-ready')
      expect(sharedActivePrepare).toBe(activePrepare.promise)
      const competingActivePrepare = scope.observe(active.tracking.prepareExit('competing-active'))
      const wrongActiveCommit = scope.observe(active.tracking.commitExit('competing-active'))
      const wrongActiveAbort = active.tracking.abortExit('competing-active')
      const repeatedActiveStart = scope.observe(active.tracking.start())
      await Promise.all([
        activePrepare.drained,
        competingActivePrepare.drained,
        wrongActiveCommit.drained,
        repeatedActiveStart.drained,
      ])
      expect(await activePrepare.promise).toEqual({ ok: true })
      expect(await competingActivePrepare.promise).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(await wrongActiveCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(wrongActiveAbort).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(repeatedActiveStart.state.value).toBeUndefined()
      expect(active.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(active.saveManager.endUsageTracking).not.toHaveBeenCalled()

      expect(active.tracking.abortExit('active-ready')).toEqual({ ok: true })
      const activeStop = scope.observe(active.tracking.stop())
      await activeStop.drained
      expect(activeStop.state.value).toBeUndefined()
      expect(active.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(active.logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(active.logger.log).toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    } finally {
      await scope.cleanup()
    }
  })

  it('waits for a starting save and maps true, false, and rejected outcomes without ending', async () => {
    const scope = makeTestScope()
    const successful = setup(scope, ['starting-true'])
    const falseStart = setup(scope, ['starting-false'])
    const rejectedStart = setup(scope, ['starting-rejected'])

    try {
      const trueGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      successful.saveManager.startUsageTracking.mockReturnValueOnce(trueGate.promise)
      const trueStart = scope.observe(successful.tracking.start())
      const truePrepare = scope.observe(successful.tracking.prepareExit('starting-true'))
      const sameTruePrepare = successful.tracking.prepareExit('starting-true')
      expect(sameTruePrepare).toBe(truePrepare.promise)
      const trueBusy = scope.observe(successful.tracking.prepareExit('starting-true-other'))
      const trueNotPrepared = scope.observe(successful.tracking.commitExit('starting-true'))
      const sameTrueStart = successful.tracking.start()
      expect(sameTrueStart).toBe(trueStart.promise)
      const repeatedTrueStart = scope.observe(sameTrueStart)
      await Promise.all([trueBusy.drained, trueNotPrepared.drained])
      await allowOnePromiseReactionTurn()
      expect(await trueBusy.promise).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(await trueNotPrepared.promise).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
      expect(trueStart.state.settled).toBe(false)
      expect(truePrepare.state.settled).toBe(false)
      expect(successful.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(successful.saveManager.endUsageTracking).not.toHaveBeenCalled()
      trueGate.resolve(true)
      await Promise.all([trueStart.drained, truePrepare.drained, repeatedTrueStart.drained])
      expect(trueStart.state.value).toBeUndefined()
      expect(await truePrepare.promise).toEqual({ ok: true })
      expect(successful.logger.log).toHaveBeenCalledTimes(1)
      expect(successful.logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(successful.logger.error).not.toHaveBeenCalled()
      expect(successful.saveManager.endUsageTracking).not.toHaveBeenCalled()

      const falseGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      falseStart.saveManager.startUsageTracking.mockReturnValueOnce(falseGate.promise)
      const falseStartCall = scope.observe(falseStart.tracking.start())
      const falsePrepare = scope.observe(falseStart.tracking.prepareExit('starting-false'))
      await allowOnePromiseReactionTurn()
      expect(falseStartCall.state.settled).toBe(false)
      expect(falsePrepare.state.settled).toBe(false)
      expect(falseStart.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(falseStart.saveManager.endUsageTracking).not.toHaveBeenCalled()
      falseGate.resolve(false)
      await Promise.all([falseStartCall.drained, falsePrepare.drained])
      expect(falseStartCall.state.value).toBeUndefined()
      expect(await falsePrepare.promise).toEqual({ ok: false, code: 'USAGE_START_FAILED' })
      expect(falseStart.logger.log).not.toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(falseStart.logger.log).not.toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
      expect(falseStart.logger.error).toHaveBeenCalledTimes(1)
      expect(falseStart.saveManager.endUsageTracking).not.toHaveBeenCalled()

      const startFailure = new Error('synthetic start rejection')
      const rejectGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      rejectedStart.saveManager.startUsageTracking.mockReturnValueOnce(rejectGate.promise)
      const rejectedStartCall = scope.observe(rejectedStart.tracking.start())
      const rejectedPrepare = scope.observe(rejectedStart.tracking.prepareExit('starting-rejected'))
      await allowOnePromiseReactionTurn()
      expect(rejectedStartCall.state.settled).toBe(false)
      expect(rejectedPrepare.state.settled).toBe(false)
      expect(rejectedStart.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(rejectedStart.saveManager.endUsageTracking).not.toHaveBeenCalled()
      rejectGate.reject(startFailure)
      await Promise.all([rejectedStartCall.drained, rejectedPrepare.drained])
      expect(rejectedStartCall.state.value).toBeUndefined()
      expect(await rejectedPrepare.promise).toEqual({ ok: false, code: 'USAGE_START_FAILED' })
      expect(rejectedStart.logger.log).not.toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(rejectedStart.logger.error).toHaveBeenCalledTimes(1)
      expect(rejectedStart.logger.error).toHaveBeenCalledWith(START_FAILURE_MESSAGE, startFailure)
      expect(rejectedStart.saveManager.endUsageTracking).not.toHaveBeenCalled()
    } finally {
      await scope.cleanup()
    }
  })

  it('cancels only the first lease while a shared start settles and protects the replacement lease', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager, logger } = setup(scope, ['attempt-A', 'attempt-B'])

    try {
      const startGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      saveManager.startUsageTracking.mockReturnValueOnce(startGate.promise)
      const start = scope.observe(tracking.start())
      const prepareA = scope.observe(tracking.prepareExit('attempt-A'))
      const samePrepareA = tracking.prepareExit('attempt-A')
      expect(samePrepareA).toBe(prepareA.promise)

      expect(tracking.abortExit('attempt-A')).toEqual({ ok: true })
      const prepareB = scope.observe(tracking.prepareExit('attempt-B'))
      const samePrepareB = tracking.prepareExit('attempt-B')
      expect(samePrepareB).toBe(prepareB.promise)
      const repeatedStart = scope.observe(tracking.start())
      const staleAbortA = tracking.abortExit('attempt-A')
      const staleCommitA = scope.observe(tracking.commitExit('attempt-A'))
      const stalePrepareA = scope.observe(tracking.prepareExit('attempt-A'))
      await Promise.all([staleCommitA.drained, stalePrepareA.drained])
      await allowOnePromiseReactionTurn()

      expect(staleAbortA).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await staleCommitA.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await stalePrepareA.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(prepareA.state.settled).toBe(false)
      expect(prepareB.state.settled).toBe(false)
      expect(start.state.settled).toBe(false)
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).not.toHaveBeenCalled()

      startGate.resolve(true)
      await Promise.all([start.drained, repeatedStart.drained, prepareA.drained, prepareB.drained])
      expect(start.state.value).toBeUndefined()
      expect(await prepareA.promise).toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      expect(await prepareB.promise).toEqual({ ok: true })
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).not.toHaveBeenCalled()

      expect(tracking.abortExit('attempt-B')).toEqual({ ok: true })
      const endGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      saveManager.endUsageTracking.mockReturnValueOnce(endGate.promise)
      const stop = scope.observe(tracking.stop())
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      await allowOnePromiseReactionTurn()
      expect(stop.state.settled).toBe(false)
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      endGate.resolve(true)
      await stop.drained
      expect(stop.state.value).toBeUndefined()
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(logger.log).toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    } finally {
      await scope.cleanup()
    }
  })

  it('shares one irreversible commit with legacy stop and dispose while the true end is pending', async () => {
    const scope = makeTestScope()
    const { tracking, saveManager, logger } = setup(scope, ['commit-true'])

    try {
      const start = scope.observe(tracking.start())
      await start.drained
      expect(start.state.value).toBeUndefined()
      const prepare = scope.observe(tracking.prepareExit('commit-true'))
      await prepare.drained
      expect(await prepare.promise).toEqual({ ok: true })

      const endGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      saveManager.endUsageTracking.mockReturnValueOnce(endGate.promise)
      const firstCommit = scope.observe(tracking.commitExit('commit-true'))
      const sameCommit = tracking.commitExit('commit-true')
      expect(sameCommit).toBe(firstCommit.promise)
      const secondCommit = scope.observe(sameCommit)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(tracking.abortExit('commit-true')).toEqual({ ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' })
      const wrongCommit = scope.observe(tracking.commitExit('other-commit'))
      const firstStop = scope.observe(tracking.stop())
      const secondStop = scope.observe(tracking.stop())
      tracking.dispose()
      await wrongCommit.drained
      await allowOnePromiseReactionTurn()

      expect(await wrongCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(firstCommit.state.settled).toBe(false)
      expect(secondCommit.state.settled).toBe(false)
      expect(firstStop.state.settled).toBe(false)
      expect(secondStop.state.settled).toBe(false)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)

      endGate.resolve(true)
      await Promise.all([firstCommit.drained, secondCommit.drained, firstStop.drained, secondStop.drained])
      expect(await firstCommit.promise).toEqual({ ok: true })
      expect(await secondCommit.promise).toEqual({ ok: true })
      expect(firstStop.state.value).toBeUndefined()
      expect(secondStop.state.value).toBeUndefined()
      expect(tracking.abortExit('commit-true')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      const retiredCommit = scope.observe(tracking.commitExit('commit-true'))
      const newPrepare = scope.observe(tracking.prepareExit('after-commit'))
      const newStart = scope.observe(tracking.start())
      await Promise.all([retiredCommit.drained, newPrepare.drained, newStart.drained])
      expect(await retiredCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await newPrepare.promise).toEqual({ ok: false, code: 'EXIT_USAGE_ENDED' })
      expect(newStart.state.value).toBeUndefined()
      expect(saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(logger.log).toHaveBeenCalledTimes(2)
      expect(logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(logger.log).toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    } finally {
      await scope.cleanup()
    }
  })

  it('returns SAVE_FAILED for false and rejected end saves without retrying or logging stop success', async () => {
    const scope = makeTestScope()
    const falseEnd = setup(scope, ['end-false'])
    const rejectedEnd = setup(scope, ['end-rejected'])

    try {
      const falseStart = scope.observe(falseEnd.tracking.start())
      await falseStart.drained
      const falsePrepare = scope.observe(falseEnd.tracking.prepareExit('end-false'))
      await falsePrepare.drained
      expect(await falsePrepare.promise).toEqual({ ok: true })
      const falseGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      falseEnd.saveManager.endUsageTracking.mockReturnValueOnce(falseGate.promise)
      const falseCommit = scope.observe(falseEnd.tracking.commitExit('end-false'))
      expect(falseEnd.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      await allowOnePromiseReactionTurn()
      expect(falseCommit.state.settled).toBe(false)
      falseGate.resolve(false)
      await falseCommit.drained
      expect(await falseCommit.promise).toEqual({ ok: false, code: 'SAVE_FAILED' })
      const falseLegacyStop = scope.observe(falseEnd.tracking.stop())
      const falseStartAfterEnd = scope.observe(falseEnd.tracking.start())
      await Promise.all([falseLegacyStop.drained, falseStartAfterEnd.drained])
      expect(falseLegacyStop.state.value).toBeUndefined()
      expect(falseStartAfterEnd.state.value).toBeUndefined()
      expect(falseEnd.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(falseEnd.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(falseEnd.logger.error).toHaveBeenCalledTimes(1)
      expect(falseEnd.logger.log).not.toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)

      const rejectedStart = scope.observe(rejectedEnd.tracking.start())
      await rejectedStart.drained
      const rejectedPrepare = scope.observe(rejectedEnd.tracking.prepareExit('end-rejected'))
      await rejectedPrepare.drained
      expect(await rejectedPrepare.promise).toEqual({ ok: true })
      const endFailure = new Error('synthetic end rejection')
      const rejectGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      rejectedEnd.saveManager.endUsageTracking.mockReturnValueOnce(rejectGate.promise)
      const rejectedCommit = scope.observe(rejectedEnd.tracking.commitExit('end-rejected'))
      expect(rejectedEnd.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      await allowOnePromiseReactionTurn()
      expect(rejectedCommit.state.settled).toBe(false)
      rejectGate.reject(endFailure)
      await rejectedCommit.drained
      expect(await rejectedCommit.promise).toEqual({ ok: false, code: 'SAVE_FAILED' })
      const rejectedLegacyStop = scope.observe(rejectedEnd.tracking.stop())
      const rejectedStartAfterEnd = scope.observe(rejectedEnd.tracking.start())
      await Promise.all([rejectedLegacyStop.drained, rejectedStartAfterEnd.drained])
      expect(rejectedLegacyStop.state.value).toBeUndefined()
      expect(rejectedStartAfterEnd.state.value).toBeUndefined()
      expect(rejectedEnd.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(rejectedEnd.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(rejectedEnd.logger.error).toHaveBeenCalledTimes(1)
      expect(rejectedEnd.logger.error).toHaveBeenCalledWith(STOP_FAILURE_MESSAGE, endFailure)
      expect(rejectedEnd.logger.log).not.toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    } finally {
      await scope.cleanup()
    }
  })

  it('lets legacy dispose and stop retire preparing or ready leases before the real end settles', async () => {
    const scope = makeTestScope()
    const starting = setup(scope, ['legacy-preparing'])
    const active = setup(scope, ['legacy-ready'])

    try {
      const startGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      const startEndGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      starting.saveManager.startUsageTracking.mockReturnValueOnce(startGate.promise)
      let announceStartEnd: () => void = () => undefined
      const startEndCalled = new Promise<void>((resolve) => {
        announceStartEnd = resolve
      })
      starting.saveManager.endUsageTracking.mockImplementationOnce(() => {
        announceStartEnd()
        return startEndGate.promise
      })

      const pendingStart = scope.observe(starting.tracking.start())
      const pendingPrepare = scope.observe(starting.tracking.prepareExit('legacy-preparing'))
      starting.tracking.dispose()
      const pendingStop = scope.observe(starting.tracking.stop())
      expect(starting.saveManager.endUsageTracking).not.toHaveBeenCalled()
      startGate.resolve(true)
      await startEndCalled
      await pendingPrepare.drained
      expect(await pendingPrepare.promise).toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      const stalePendingCommit = scope.observe(starting.tracking.commitExit('legacy-preparing'))
      await stalePendingCommit.drained
      await allowOnePromiseReactionTurn()
      expect(await stalePendingCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(pendingStart.state.settled).toBe(false)
      expect(pendingStop.state.settled).toBe(false)
      expect(starting.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(starting.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      startEndGate.resolve(true)
      await Promise.all([pendingStart.drained, pendingStop.drained])
      expect(pendingStart.state.value).toBeUndefined()
      expect(pendingStop.state.value).toBeUndefined()
      expect(starting.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)

      const activeStart = scope.observe(active.tracking.start())
      await activeStart.drained
      const readyPrepare = scope.observe(active.tracking.prepareExit('legacy-ready'))
      await readyPrepare.drained
      expect(await readyPrepare.promise).toEqual({ ok: true })
      const readyEndGate = scope.deferred<boolean>((gate) => gate.resolve(true))
      let announceReadyEnd: () => void = () => undefined
      const readyEndCalled = new Promise<void>((resolve) => {
        announceReadyEnd = resolve
      })
      active.saveManager.endUsageTracking.mockImplementationOnce(() => {
        announceReadyEnd()
        return readyEndGate.promise
      })
      const readyStop = scope.observe(active.tracking.stop())
      active.tracking.dispose()
      await readyEndCalled
      expect(await readyPrepare.promise).toEqual({ ok: true })
      const staleReadyCommit = scope.observe(active.tracking.commitExit('legacy-ready'))
      const endedPrepare = scope.observe(active.tracking.prepareExit('legacy-after-stop'))
      await Promise.all([staleReadyCommit.drained, endedPrepare.drained])
      expect(await staleReadyCommit.promise).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await endedPrepare.promise).toEqual({ ok: false, code: 'EXIT_USAGE_ENDED' })
      expect(readyStop.state.settled).toBe(false)
      expect(active.saveManager.startUsageTracking).toHaveBeenCalledTimes(1)
      expect(active.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      readyEndGate.resolve(true)
      await readyStop.drained
      expect(readyStop.state.value).toBeUndefined()
      expect(active.saveManager.endUsageTracking).toHaveBeenCalledTimes(1)
      expect(active.logger.log).toHaveBeenCalledTimes(2)
      expect(active.logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
      expect(active.logger.log).toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
    } finally {
      await scope.cleanup()
    }
  })
})
