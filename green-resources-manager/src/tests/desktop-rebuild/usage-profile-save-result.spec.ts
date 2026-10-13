import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../../utils/SaveManager.ts'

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

type SaveResponse = (snapshot: UserProfile) => Promise<SaveResult>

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

type CleanupFailure = Error & { cleanupErrors: unknown[] }

const FIXED_NOW = '2026-10-10T00:00:30.000Z'
const PREVIOUS_SESSION_START = '2026-10-09T23:59:30.000Z'
const OLDER_LOGIN = '2026-10-08T12:00:00.000Z'

const activeSaveGates = new Set<DeferredSave>()
const activeOperations = new Set<Promise<unknown>>()
let priorElectronApiDescriptor: PropertyDescriptor | undefined
let profileSavedListener: EventListener | null = null
let profileSavedEventCount = 0

function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeInitialProfile(): UserProfile {
  return {
    name: '合成用户',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [PREVIOUS_SESSION_START, OLDER_LOGIN],
    checkInDays: ['2026-10-01', '2026-10-09'],
    totalUsageTime: 120,
  }
}

function expectedStartProfile(): UserProfile {
  return {
    name: '合成用户',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [FIXED_NOW, PREVIOUS_SESSION_START],
    checkInDays: ['2026-10-01', '2026-10-09'],
    totalUsageTime: 180,
  }
}

function expectedEndProfile(): UserProfile {
  return {
    name: '合成用户',
    joinDate: '2026-01-02T03:04:05.000Z',
    loginHistory: [PREVIOUS_SESSION_START, OLDER_LOGIN],
    checkInDays: ['2026-10-01', '2026-10-09'],
    totalUsageTime: 180,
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

function installInMemoryBridge(
  initialProfile: UserProfile,
  respond: SaveResponse,
): InMemoryBridge {
  const initialSnapshot = jsonCopy(initialProfile)
  let persistedProfile = jsonCopy(initialSnapshot)
  const requests: UserProfile[] = []
  const requestReferences: UserProfile[] = []

  const sqliteGetUser = vi.fn(async () => ({
    ok: true as const,
    user: jsonCopy(persistedProfile),
  }))

  const sqliteSaveUser = vi.fn(async (profile: UserProfile): Promise<SaveResult> => {
    requestReferences.push(profile)
    const snapshot = jsonCopy(profile)
    requests.push(snapshot)
    const result = await respond(snapshot)
    if (result.ok) persistedProfile = jsonCopy(snapshot)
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
    getPersistedProfile: () => persistedProfile,
  }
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

async function advanceToSaveBoundary(bridge: InMemoryBridge): Promise<void> {
  for (let turn = 0; turn < 12 && bridge.sqliteSaveUser.mock.calls.length === 0; turn += 1) {
    await Promise.resolve()
  }
}

function expectOneAccurateSave(bridge: InMemoryBridge, expected: UserProfile): void {
  expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
  expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
  expect(bridge.requests).toHaveLength(1)
  expect(bridge.requests[0]).toEqual(expected)
  expect(bridge.requestReferences).toHaveLength(1)
  expect(bridge.requestReferences[0]).not.toBe(bridge.initialProfile)
  expect(bridge.requests[0]).not.toBe(bridge.requestReferences[0])
}

async function attemptCleanup(
  errors: unknown[],
  action: () => unknown | Promise<unknown>,
): Promise<void> {
  try {
    await action()
  } catch (error) {
    errors.push(error)
  }
}

function cleanupFailure(errors: unknown[]): CleanupFailure {
  const error = new Error('Usage profile fixture cleanup recorded ' + errors.length + ' error(s)') as CleanupFailure
  error.cleanupErrors = errors
  return error
}

async function cleanupOwnedState(): Promise<void> {
  const errors: unknown[] = []

  for (const gate of Array.from(activeSaveGates)) {
    await attemptCleanup(errors, () => gate.release())
  }
  await attemptCleanup(errors, () => Promise.allSettled(Array.from(activeOperations)))
  for (let turn = 0; turn < 8; turn += 1) {
    await attemptCleanup(errors, () => Promise.resolve())
  }

  if (profileSavedListener) {
    await attemptCleanup(errors, () => window.removeEventListener('grm:user-profile-saved', profileSavedListener as EventListener))
  }
  await attemptCleanup(errors, () => {
    if (priorElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', priorElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  })
  await attemptCleanup(errors, () => vi.useRealTimers())
  await attemptCleanup(errors, () => vi.restoreAllMocks())

  activeSaveGates.clear()
  activeOperations.clear()
  priorElectronApiDescriptor = undefined
  profileSavedListener = null

  if (errors.length > 0) throw cleanupFailure(errors)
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

afterEach(cleanupOwnedState)

describe('SaveManager usage profile save result', () => {
  it('startUsageTracking reports false and preserves memory when SQLite returns ok false', async () => {
    const initial = makeInitialProfile()
    const bridge = installInMemoryBridge(initial, async () => ({
      ok: false,
      message: 'synthetic save rejection',
    }))

    const result = await trackOperation(saveManager.startUsageTracking())

    expectOneAccurateSave(bridge, expectedStartProfile())
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)
    expect(result).toBe(false)
  })

  it('startUsageTracking remains pending until a deferred SQLite save succeeds', async () => {
    const initial = makeInitialProfile()
    const gate = deferredSave()
    const bridge = installInMemoryBridge(initial, () => gate.promise)
    const operation = trackOperation(saveManager.startUsageTracking())
    const settled = observeSettlement(operation)

    await advanceToSaveBoundary(bridge)
    expectOneAccurateSave(bridge, expectedStartProfile())
    expect(settled()).toBe(false)
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)

    gate.resolve({ ok: true })
    expect(await operation).toBe(true)
    expect(bridge.getPersistedProfile()).toEqual(expectedStartProfile())
    expect(profileSavedEventCount).toBe(1)
  })

  it('endUsageTracking reports false and preserves memory when SQLite returns ok false', async () => {
    const initial = makeInitialProfile()
    const bridge = installInMemoryBridge(initial, async () => ({
      ok: false,
      message: 'synthetic save rejection',
    }))

    const result = await trackOperation(saveManager.endUsageTracking())

    expectOneAccurateSave(bridge, expectedEndProfile())
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)
    expect(result).toBe(false)
  })

  it('endUsageTracking remains pending until a deferred SQLite save succeeds', async () => {
    const initial = makeInitialProfile()
    const gate = deferredSave()
    const bridge = installInMemoryBridge(initial, () => gate.promise)
    const operation = trackOperation(saveManager.endUsageTracking())
    const settled = observeSettlement(operation)

    await advanceToSaveBoundary(bridge)
    expectOneAccurateSave(bridge, expectedEndProfile())
    expect(settled()).toBe(false)
    expect(bridge.getPersistedProfile()).toEqual(initial)
    expect(profileSavedEventCount).toBe(0)

    gate.resolve({ ok: true })
    expect(await operation).toBe(true)
    expect(bridge.getPersistedProfile()).toEqual(expectedEndProfile())
    expect(profileSavedEventCount).toBe(1)
  })
})

