import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../utils/SaveManager.ts'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}

type ReadOutcome =
  | { kind: 'resolve'; result: unknown }
  | { kind: 'reject'; error: Error }

interface MemoryBridge {
  getReadCount(): number
  getSaveCount(): number
  getPersistedSnapshot(): UserProfile
}

interface SaveOnlyApi {
  sqliteSaveUser: (profile: UserProfile) => Promise<{ ok: boolean }>
  sqliteGetUser?: undefined
}

interface SaveOnlyBridge extends MemoryBridge {
  getApi(): SaveOnlyApi
}

let priorElectronApiDescriptor: PropertyDescriptor | undefined

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeProfile(): UserProfile {
  return {
    name: '本机用户',
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function repeatOutcome(outcome: ReadOutcome, count: number): ReadOutcome[] {
  return Array.from({ length: count }, () => outcome)
}

function installElectronApi(value: unknown): void {
  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (current?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  })
}

function installMemoryBridge(
  initialProfile: UserProfile,
  outcomes: ReadOutcome[] = [],
): MemoryBridge {
  let persistedProfile = cloneJson(initialProfile)
  let readCount = 0
  let saveCount = 0
  const queuedOutcomes = outcomes.slice()

  const sqliteGetUser = vi.fn(async () => {
    readCount += 1
    const outcome = queuedOutcomes.shift()
    if (!outcome) return { ok: true, user: cloneJson(persistedProfile) }
    if (outcome.kind === 'reject') throw outcome.error
    return cloneJson(outcome.result)
  })

  const sqliteSaveUser = vi.fn(async (profile: UserProfile) => {
    saveCount += 1
    persistedProfile = cloneJson(profile)
    return { ok: true }
  })

  installElectronApi({ sqliteGetUser, sqliteSaveUser })

  return {
    getReadCount: () => readCount,
    getSaveCount: () => saveCount,
    getPersistedSnapshot: () => cloneJson(persistedProfile),
  }
}

function installSaveOnlyBridge(initialProfile: UserProfile): SaveOnlyBridge {
  let persistedProfile = cloneJson(initialProfile)
  let saveCount = 0
  const api = {
    sqliteSaveUser: vi.fn(async (profile: UserProfile) => {
      saveCount += 1
      persistedProfile = cloneJson(profile)
      return { ok: true }
    }),
  }

  installElectronApi(api)

  return {
    getApi: () => api,
    getReadCount: () => 0,
    getSaveCount: () => saveCount,
    getPersistedSnapshot: () => cloneJson(persistedProfile),
  }
}

function expectDefaultProfile(value: unknown): asserts value is UserProfile {
  expect(value).toBeDefined()
  const profile = value as Partial<UserProfile>
  expect(Object.keys(profile).sort()).toEqual([
    'checkInDays',
    'joinDate',
    'loginHistory',
    'name',
    'totalUsageTime',
  ])
  expect(profile.name).toBe('')
  expect(profile.loginHistory).toEqual([])
  expect(profile.checkInDays).toEqual([])
  expect(profile.totalUsageTime).toBe(0)

  const joinDate = profile.joinDate
  if (typeof joinDate !== 'string') {
    throw new Error('Expected the default profile joinDate to be a string')
  }
  expect(Number.isFinite(Date.parse(joinDate))).toBe(true)
  expect(new Date(joinDate).toISOString()).toBe(joinDate)
}

function expectEquivalentFallback(left: unknown, right: unknown): void {
  expectDefaultProfile(left)
  expectDefaultProfile(right)

  const stableFields = (profile: UserProfile) => ({
    name: profile.name,
    loginHistory: profile.loginHistory,
    checkInDays: profile.checkInDays,
    totalUsageTime: profile.totalUsageTime,
  })
  expect(stableFields(left as UserProfile)).toEqual(stableFields(right as UserProfile))
}

function restoreOwnedFixtures(): void {
  const cleanupErrors: unknown[] = []

  try {
    if (priorElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', priorElectronApiDescriptor)
    } else {
      const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
      if (current?.configurable === false) {
        throw new Error('Cannot remove a non-configurable electronAPI fixture')
      }
      if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Could not remove the owned electronAPI fixture')
      }
    }
  } catch (error) {
    cleanupErrors.push(error)
  }

  try {
    vi.restoreAllMocks()
  } catch (error) {
    cleanupErrors.push(error)
  }

  if (cleanupErrors.length > 0) {
    const details = cleanupErrors.map((error) => (
      error instanceof Error ? error.message : String(error)
    )).join('; ')
    throw new Error('Profile read compatibility fixture cleanup failed: ' + details)
  }
}

beforeEach(() => {
  priorElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely isolate a non-configurable electronAPI fixture')
  }
  if (priorElectronApiDescriptor && !Reflect.deleteProperty(window, 'electronAPI')) {
    throw new Error('Could not isolate the existing electronAPI fixture')
  }
  if (window.electronAPI !== undefined) {
    throw new Error('Cannot safely isolate an inherited electronAPI fixture')
  }

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  restoreOwnedFixtures()
})

describe('SaveManager.loadUserProfile read compatibility', () => {
  it.each([
    { label: 'the option is omitted', options: undefined },
    { label: 'rejectOnReadFailure is false', options: { rejectOnReadFailure: false } },
    { label: 'rejectOnReadFailure is true', options: { rejectOnReadFailure: true } },
  ])('loads a complete profile without saving when $label', async ({ options }) => {
    const initial = makeProfile()
    const bridge = installMemoryBridge(initial)

    const loaded = await saveManager.loadUserProfile(options)

    expect(loaded).toEqual(initial)
    loaded.loginHistory.push('returned-object-only')
    loaded.checkInDays.push('returned-object-only')
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
    expect(bridge.getReadCount()).toBe(1)
    expect(bridge.getSaveCount()).toBe(0)
  })

  it.each([
    {
      label: 'USER_NOT_FOUND',
      result: { ok: false, code: 'USER_NOT_FOUND' },
    },
    {
      label: 'DATABASE_ERROR',
      result: { ok: false, code: 'DATABASE_ERROR', message: '读取用户资料失败' },
    },
    {
      label: 'USER_DATA_INVALID',
      result: { ok: false, code: 'USER_DATA_INVALID' },
    },
    {
      label: 'an unknown future result code',
      result: { ok: false, code: 'UNRECOGNIZED_READ_FAILURE' },
    },
  ])('keeps the legacy fallback for an ok:false $label result', async ({ result }) => {
    const initial = makeProfile()
    const bridge = installMemoryBridge(
      initial,
      repeatOutcome({ kind: 'resolve', result }, 3),
    )

    const omittedOption = await saveManager.loadUserProfile()
    const explicitFalse = await saveManager.loadUserProfile({ rejectOnReadFailure: false })
    await expect(
      saveManager.loadUserProfile({ rejectOnReadFailure: true }),
    ).rejects.toBeInstanceOf(Error)

    expectEquivalentFallback(omittedOption, explicitFalse)
    expect(bridge.getReadCount()).toBe(3)
    expect(bridge.getSaveCount()).toBe(0)
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
  })

  it('keeps a transport rejection as fallback by default and rethrows it in strict mode', async () => {
    const initial = makeProfile()
    const transportError = new Error('synthetic profile read transport failure')
    const bridge = installMemoryBridge(
      initial,
      repeatOutcome({ kind: 'reject', error: transportError }, 3),
    )

    const omittedOption = await saveManager.loadUserProfile()
    const explicitFalse = await saveManager.loadUserProfile({ rejectOnReadFailure: false })
    await expect(
      saveManager.loadUserProfile({ rejectOnReadFailure: true }),
    ).rejects.toBe(transportError)

    expectEquivalentFallback(omittedOption, explicitFalse)
    expect(bridge.getReadCount()).toBe(3)
    expect(bridge.getSaveCount()).toBe(0)
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
  })

  it('uses the legacy fallback without creating an electronAPI bridge when none exists', async () => {
    const omittedOption = await saveManager.loadUserProfile()
    const explicitFalse = await saveManager.loadUserProfile({ rejectOnReadFailure: false })
    await expect(
      saveManager.loadUserProfile({ rejectOnReadFailure: true }),
    ).rejects.toBeInstanceOf(Error)

    expectEquivalentFallback(omittedOption, explicitFalse)
    expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toBeUndefined()
    expect(window.electronAPI).toBeUndefined()
  })

  it('uses the legacy fallback when sqliteGetUser is missing and does not call save', async () => {
    const initial = makeProfile()
    const bridge = installSaveOnlyBridge(initial)

    const omittedOption = await saveManager.loadUserProfile()
    const explicitFalse = await saveManager.loadUserProfile({ rejectOnReadFailure: false })
    await expect(
      saveManager.loadUserProfile({ rejectOnReadFailure: true }),
    ).rejects.toBeInstanceOf(Error)

    expectEquivalentFallback(omittedOption, explicitFalse)
    expect(bridge.getApi().sqliteGetUser).toBeUndefined()
    expect(bridge.getReadCount()).toBe(0)
    expect(bridge.getSaveCount()).toBe(0)
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
  })

  it.each([
    { label: 'null', user: null },
    { label: 'an array', user: [] },
    { label: 'a string primitive', user: 'legacy profile' },
    { label: 'a number primitive', user: 17 },
    { label: 'a true boolean primitive', user: true },
    { label: 'a false boolean primitive', user: false },
  ])('does not add default validation for an ok:true $label user value', async ({ user }) => {
    const initial = makeProfile()
    const result = { ok: true, user }
    const bridge = installMemoryBridge(
      initial,
      repeatOutcome({ kind: 'resolve', result }, 3),
    )

    const omittedOption = await saveManager.loadUserProfile()
    const explicitFalse = await saveManager.loadUserProfile({ rejectOnReadFailure: false })
    await expect(
      saveManager.loadUserProfile({ rejectOnReadFailure: true }),
    ).rejects.toBeInstanceOf(Error)

    expectEquivalentFallback(omittedOption, explicitFalse)
    expect(bridge.getReadCount()).toBe(3)
    expect(bridge.getSaveCount()).toBe(0)
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
  })
})
