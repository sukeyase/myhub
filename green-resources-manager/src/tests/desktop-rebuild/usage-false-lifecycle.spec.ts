import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import saveManager from '../../utils/SaveManager.ts'
import {
  useAppUsageTracking,
  type AppUsageTrackingApi,
  type AppUsageTrackingLogger,
} from '../../composables/useAppUsageTracking'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}

interface SaveResult {
  ok: boolean
  message?: string
}

type SaveResponse = (snapshot: UserProfile, requestIndex: number) => Promise<SaveResult>

interface DeferredSave {
  promise: Promise<SaveResult>
  resolve(result: SaveResult): void
  release(): void
}

interface InMemoryBridge {
  sqliteGetUser: ReturnType<typeof vi.fn>
  sqliteSaveUser: ReturnType<typeof vi.fn>
  initialProfile: UserProfile
  requests: UserProfile[]
  requestReferences: UserProfile[]
  getPersistedProfile(): UserProfile
}

interface LoggerSpy extends AppUsageTrackingLogger {
  log: Mock<AppUsageTrackingLogger['log']>
  error: Mock<AppUsageTrackingLogger['error']>
}

const FIXED_NOW = '2026-10-10T00:00:30.000Z'
const FIXED_END = '2026-10-10T00:01:15.000Z'
const PREVIOUS_SESSION_START = '2026-10-09T23:59:30.000Z'
const OLDER_LOGIN = '2026-10-08T12:00:00.000Z'
const START_SUCCESS_MESSAGE = '应用使用时长跟踪已开始'
const STOP_SUCCESS_MESSAGE = '应用使用时长跟踪已停止'

const activeSaveGates = new Set<DeferredSave>()
const activeOperations = new Set<Promise<unknown>>()
const activeTrackings: AppUsageTrackingApi[] = []
let priorElectronApiDescriptor: PropertyDescriptor | undefined
let profileSavedListener: EventListener | null = null
let profileSavedEventCount = 0

function cloneProfile(profile: UserProfile): UserProfile {
  return {
    ...profile,
    loginHistory: [...profile.loginHistory],
    checkInDays: [...profile.checkInDays],
  }
}

function makeInitialProfile(): UserProfile {
  return {
    name: 'synthetic user',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [PREVIOUS_SESSION_START, OLDER_LOGIN],
    checkInDays: ['2026-10-01', '2026-10-09'],
    totalUsageTime: 120,
  }
}

function expectedStartProfile(): UserProfile {
  return {
    name: 'synthetic user',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [FIXED_NOW, PREVIOUS_SESSION_START],
    checkInDays: ['2026-10-01', '2026-10-09'],
    // Starting a session must preserve committed totals, not count offline time.
    totalUsageTime: 120,
  }
}

function expectedEndProfile(): UserProfile {
  return {
    name: 'synthetic user',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [FIXED_NOW, PREVIOUS_SESSION_START],
    checkInDays: ['2026-10-01', '2026-10-09'],
    totalUsageTime: 165,
  }
}

function deferredSave(): DeferredSave {
  let resolvePromise: (result: SaveResult) => void = () => undefined
  let settled = false
  const promise = new Promise<SaveResult>((resolve) => {
    resolvePromise = resolve
  })

  const settle = (result: SaveResult) => {
    if (settled) return
    settled = true
    resolvePromise(result)
  }

  const gate: DeferredSave = {
    promise,
    resolve: settle,
    release: () => settle({ ok: false, message: 'fixture cleanup release' }),
  }
  activeSaveGates.add(gate)
  return gate
}

function installInMemoryBridge(initialProfile: UserProfile, respond: SaveResponse): InMemoryBridge {
  const initialSnapshot = cloneProfile(initialProfile)
  let persistedProfile = cloneProfile(initialSnapshot)
  const requests: UserProfile[] = []
  const requestReferences: UserProfile[] = []

  const sqliteGetUser = vi.fn(async () => ({
    ok: true as const,
    user: cloneProfile(persistedProfile),
  }))

  const sqliteSaveUser = vi.fn(async (profile: UserProfile): Promise<SaveResult> => {
    requestReferences.push(profile)
    const snapshot = cloneProfile(profile)
    const requestIndex = requests.push(snapshot) - 1
    const result = await respond(snapshot, requestIndex)
    if (result.ok) persistedProfile = cloneProfile(snapshot)
    return result
  })

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { sqliteGetUser, sqliteSaveUser },
  })

  return {
    sqliteGetUser,
    sqliteSaveUser,
    initialProfile: initialSnapshot,
    requests,
    requestReferences,
    getPersistedProfile: () => cloneProfile(persistedProfile),
  }
}

function makeLogger(): LoggerSpy {
  return {
    log: vi.fn<AppUsageTrackingLogger['log']>(),
    error: vi.fn<AppUsageTrackingLogger['error']>(),
  }
}

function makeTracking(logger: LoggerSpy): AppUsageTrackingApi {
  const tracking = useAppUsageTracking({ saveManager, logger })
  activeTrackings.push(tracking)
  return tracking
}

function trackOperation<T>(operation: Promise<T>): Promise<T> {
  activeOperations.add(operation)
  void operation.then(() => undefined, () => undefined)
  return operation
}

function observeSettlement(operation: Promise<unknown>): () => boolean {
  let settled = false
  void operation.then(
    () => { settled = true },
    () => { settled = true },
  )
  return () => settled
}

async function advanceToSaveCount(bridge: InMemoryBridge, expectedCount: number): Promise<void> {
  for (let turn = 0; turn < 12 && bridge.sqliteSaveUser.mock.calls.length < expectedCount; turn += 1) {
    await Promise.resolve()
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

function expectOneAccurateSave(bridge: InMemoryBridge, expected: UserProfile): void {
  expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
  expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
  expect(bridge.requests).toEqual([expected])
  expect(bridge.requestReferences).toHaveLength(1)
  expect(bridge.requestReferences[0]).not.toBe(bridge.initialProfile)
  expect(bridge.requests[0]).not.toBe(bridge.requestReferences[0])
}

beforeEach(() => {
  priorElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  profileSavedEventCount = 0
  profileSavedListener = () => { profileSavedEventCount += 1 }
  window.addEventListener('grm:user-profile-saved', profileSavedListener)

  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(FIXED_NOW))
})

afterEach(async () => {
  for (const gate of Array.from(activeSaveGates)) gate.release()
  for (const tracking of activeTrackings) {
    tracking.dispose()
    activeOperations.add(tracking.stop())
  }

  const settlements = await Promise.allSettled(Array.from(activeOperations))
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()

  if (profileSavedListener) {
    window.removeEventListener('grm:user-profile-saved', profileSavedListener)
  }
  if (priorElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', priorElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  vi.useRealTimers()
  vi.restoreAllMocks()

  activeSaveGates.clear()
  activeOperations.clear()
  activeTrackings.length = 0
  priorElectronApiDescriptor = undefined
  profileSavedListener = null

  if (settlements.some((settlement) => settlement.status === 'rejected')) {
    throw new Error('A usage lifecycle operation rejected while the synthetic fixture was draining')
  }
})

describe('useAppUsageTracking with the real SaveManager save result', () => {
  it('does not end or restart a session when the start save resolves false', async () => {
    const initial = makeInitialProfile()
    const bridge = installInMemoryBridge(initial, async () => ({
      ok: false,
      message: 'synthetic start save rejection',
    }))
    const logger = makeLogger()
    const tracking = makeTracking(logger)

    await trackOperation(tracking.start())

    expectOneAccurateSave(bridge, expectedStartProfile())
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)

    const firstStop = trackOperation(tracking.stop())
    const secondStop = trackOperation(tracking.stop())
    tracking.dispose()
    await Promise.all([firstStop, secondStop, trackOperation(tracking.stop())])
    await trackOperation(tracking.start())

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
    expect(bridge.requests).toEqual([expectedStartProfile()])
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)
    expect(logger.log).not.toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
    expect(logger.log).not.toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
  })

  it('keeps start and overlapping stops pending until a false start save settles without ending', async () => {
    const initial = makeInitialProfile()
    const gate = deferredSave()
    const bridge = installInMemoryBridge(initial, async (_snapshot, requestIndex) => (
      requestIndex === 0 ? gate.promise : { ok: false, message: 'unexpected end save' }
    ))
    const logger = makeLogger()
    const tracking = makeTracking(logger)

    const start = trackOperation(tracking.start())
    const startSettled = observeSettlement(start)
    await advanceToSaveCount(bridge, 1)
    expectOneAccurateSave(bridge, expectedStartProfile())

    const firstStop = trackOperation(tracking.stop())
    const secondStop = trackOperation(tracking.stop())
    const firstStopSettled = observeSettlement(firstStop)
    const secondStopSettled = observeSettlement(secondStop)
    tracking.dispose()
    await flushMicrotasks()

    expect(startSettled()).toBe(false)
    expect(firstStopSettled()).toBe(false)
    expect(secondStopSettled()).toBe(false)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)

    gate.resolve({ ok: false, message: 'synthetic start save rejection' })
    await Promise.all([start, firstStop, secondStop, trackOperation(tracking.stop())])
    await trackOperation(tracking.start())

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
    expect(bridge.requests).toEqual([expectedStartProfile()])
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)
    expect(logger.log).not.toHaveBeenCalledWith(START_SUCCESS_MESSAGE)
    expect(logger.log).not.toHaveBeenCalledWith(STOP_SUCCESS_MESSAGE)
  })

  it('keeps overlapping stops pending through a false end save and does not log success', async () => {
    const initial = makeInitialProfile()
    const gate = deferredSave()
    const bridge = installInMemoryBridge(initial, async (_snapshot, requestIndex) => (
      requestIndex === 0 ? { ok: true } : gate.promise
    ))
    const logger = makeLogger()
    const tracking = makeTracking(logger)

    await trackOperation(tracking.start())
    const startedProfile = expectedStartProfile()
    expect(bridge.getPersistedProfile()).toEqual(startedProfile)
    expect(profileSavedEventCount).toBe(1)
    expect(logger.log).toHaveBeenCalledTimes(1)
    expect(logger.log).toHaveBeenCalledWith(START_SUCCESS_MESSAGE)

    vi.setSystemTime(new Date(FIXED_END))
    const firstStop = trackOperation(tracking.stop())
    const secondStop = trackOperation(tracking.stop())
    const firstStopSettled = observeSettlement(firstStop)
    const secondStopSettled = observeSettlement(secondStop)
    await advanceToSaveCount(bridge, 2)
    await flushMicrotasks()

    expect(firstStopSettled()).toBe(false)
    expect(secondStopSettled()).toBe(false)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(2)
    expect(bridge.requests).toEqual([startedProfile, expectedEndProfile()])
    expect(bridge.getPersistedProfile()).toEqual(startedProfile)
    expect(profileSavedEventCount).toBe(1)

    tracking.dispose()
    const stopAfterDispose = trackOperation(tracking.stop())
    const stopAfterDisposeSettled = observeSettlement(stopAfterDispose)
    await flushMicrotasks()
    expect(stopAfterDisposeSettled()).toBe(false)

    gate.resolve({ ok: false, message: 'synthetic end save rejection' })
    await Promise.all([firstStop, secondStop, stopAfterDispose])
    await trackOperation(tracking.stop())
    await trackOperation(tracking.start())

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(2)
    expect(bridge.requests).toEqual([startedProfile, expectedEndProfile()])
    expect(bridge.getPersistedProfile()).toEqual(startedProfile)
    expect(profileSavedEventCount).toBe(1)
    expect(logger.log.mock.calls).toEqual([[START_SUCCESS_MESSAGE]])
  })

  it('commits one successful start and end after overlapping stops share the deferred save', async () => {
    const initial = makeInitialProfile()
    const gate = deferredSave()
    const bridge = installInMemoryBridge(initial, async (_snapshot, requestIndex) => (
      requestIndex === 0 ? { ok: true } : gate.promise
    ))
    const logger = makeLogger()
    const tracking = makeTracking(logger)

    await trackOperation(tracking.start())
    const startedProfile = expectedStartProfile()
    expect(bridge.getPersistedProfile()).toEqual(startedProfile)
    expect(profileSavedEventCount).toBe(1)
    expect(logger.log.mock.calls).toEqual([[START_SUCCESS_MESSAGE]])

    vi.setSystemTime(new Date(FIXED_END))
    const firstStop = trackOperation(tracking.stop())
    const secondStop = trackOperation(tracking.stop())
    const firstStopSettled = observeSettlement(firstStop)
    const secondStopSettled = observeSettlement(secondStop)
    await advanceToSaveCount(bridge, 2)
    await flushMicrotasks()

    expect(firstStopSettled()).toBe(false)
    expect(secondStopSettled()).toBe(false)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(2)
    expect(bridge.requests).toEqual([startedProfile, expectedEndProfile()])
    expect(bridge.getPersistedProfile()).toEqual(startedProfile)
    expect(profileSavedEventCount).toBe(1)

    tracking.dispose()
    const stopAfterDispose = trackOperation(tracking.stop())
    const stopAfterDisposeSettled = observeSettlement(stopAfterDispose)
    await flushMicrotasks()
    expect(stopAfterDisposeSettled()).toBe(false)

    gate.resolve({ ok: true })
    await Promise.all([firstStop, secondStop, stopAfterDispose])
    await trackOperation(tracking.stop())
    await trackOperation(tracking.start())

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(2)
    expect(bridge.requests).toEqual([startedProfile, expectedEndProfile()])
    expect(bridge.getPersistedProfile()).toEqual(expectedEndProfile())
    expect(profileSavedEventCount).toBe(2)
    expect(logger.log.mock.calls).toEqual([[START_SUCCESS_MESSAGE], [STOP_SUCCESS_MESSAGE]])
  })
})
