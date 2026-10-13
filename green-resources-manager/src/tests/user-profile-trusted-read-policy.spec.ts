import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../utils/SaveManager.ts'

interface UserProfileSnapshot {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}

interface MemoryBridge {
  sqliteGetUser: ReturnType<typeof vi.fn>
  sqliteSaveUser: ReturnType<typeof vi.fn>
  getPersistedSnapshot(): UserProfileSnapshot | null
}

interface SaveOnlyBridge {
  sqliteSaveUser: ReturnType<typeof vi.fn>
  getPersistedSnapshot(): UserProfileSnapshot
}

let priorElectronApiDescriptor: PropertyDescriptor | undefined

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeProfile(name = '已有用户'): UserProfileSnapshot {
  return {
    name,
    joinDate: '2026-10-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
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
  persistedProfile: UserProfileSnapshot | null,
  readResult: unknown,
  readFailure?: Error,
): MemoryBridge {
  const persistedSnapshot = persistedProfile === null ? null : cloneJson(persistedProfile)
  const sqliteGetUser = vi.fn(async () => {
    if (readFailure) throw readFailure
    return cloneJson(readResult)
  })
  const sqliteSaveUser = vi.fn(async () => ({ ok: true }))

  installElectronApi({ sqliteGetUser, sqliteSaveUser })

  return {
    sqliteGetUser,
    sqliteSaveUser,
    getPersistedSnapshot() {
      return persistedSnapshot === null ? null : cloneJson(persistedSnapshot)
    },
  }
}

function installSaveOnlyBridge(initialProfile: UserProfileSnapshot): SaveOnlyBridge {
  const persistedSnapshot = cloneJson(initialProfile)
  const sqliteSaveUser = vi.fn(async () => ({ ok: true }))
  installElectronApi({ sqliteSaveUser })

  return {
    sqliteSaveUser,
    getPersistedSnapshot: () => cloneJson(persistedSnapshot),
  }
}

function expectDefaultProfile(value: unknown): asserts value is UserProfileSnapshot {
  expect(value).toBeDefined()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected the public service to return a profile object')
  }

  const profile = value as Partial<UserProfileSnapshot>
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

  if (typeof profile.joinDate !== 'string') {
    throw new Error('Expected the default profile joinDate to be a string')
  }
  expect(Number.isFinite(Date.parse(profile.joinDate))).toBe(true)
  expect(new Date(profile.joinDate).toISOString()).toBe(profile.joinDate)
}

function expectNoWrite(bridge: MemoryBridge, persistedProfile: UserProfileSnapshot | null): void {
  expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
  expect(bridge.getPersistedSnapshot()).toEqual(persistedProfile)
}

async function expectTrustedReadRejected(readResult: unknown): Promise<void> {
  const initial = makeProfile()
  const bridge = installMemoryBridge(initial, readResult)

  await expect(
    saveManager.loadUserProfile({ requireTrustedRead: true }),
  ).rejects.toBeInstanceOf(Error)

  expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
  expectNoWrite(bridge, initial)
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

  priorElectronApiDescriptor = undefined
  if (cleanupErrors.length > 0) {
    const details = cleanupErrors.map((error) => (
      error instanceof Error ? error.message : String(error)
    )).join('; ')
    throw new Error('Trusted profile read fixture cleanup failed: ' + details)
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

describe('SaveManager.loadUserProfile trusted-read policy', () => {
  it('accepts only an exact successful envelope and preserves the public profile projection', async () => {
    const initial = makeProfile()
    const returnedProfile = {
      ...makeProfile('可信用户'),
      unprojectedMetadata: { source: 'controlled-memory-bridge' },
    }
    const bridge = installMemoryBridge(initial, { ok: true, user: returnedProfile })

    const loaded = await saveManager.loadUserProfile({
      requireTrustedRead: true,
      rejectOnReadFailure: false,
    })

    expect(loaded).toEqual(makeProfile('可信用户'))
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expectNoWrite(bridge, initial)
  })

  it('allows first use only for explicit USER_NOT_FOUND when legacy strict mode is false', async () => {
    const bridge = installMemoryBridge(null, { ok: false, code: 'USER_NOT_FOUND' })

    const loaded = await saveManager.loadUserProfile({
      requireTrustedRead: true,
      rejectOnReadFailure: false,
    })

    expectDefaultProfile(loaded)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expectNoWrite(bridge, null)
  })

  it.each([
    { label: 'a missing user field', result: { ok: true } },
    { label: 'a null user', result: { ok: true, user: null } },
    { label: 'an array user', result: { ok: true, user: [] } },
    { label: 'a string user', result: { ok: true, user: 'legacy profile' } },
    { label: 'a number user', result: { ok: true, user: 17 } },
    { label: 'a true boolean user', result: { ok: true, user: true } },
    { label: 'a false boolean user', result: { ok: true, user: false } },
  ])('rejects an exact ok:true envelope with $label', async ({ result }) => {
    await expectTrustedReadRejected(result)
  })

  it.each([
    { label: 'a number', ok: 1 },
    { label: 'a string', ok: 'true' },
    { label: 'an object', ok: { accepted: true } },
  ])('rejects a truthy non-true ok value represented by $label', async ({ ok }) => {
    await expectTrustedReadRejected({ ok, user: makeProfile() })
  })

  it.each([
    { label: 'a null envelope', result: null },
    { label: 'an empty object envelope', result: {} },
    { label: 'an empty array envelope', result: [] },
  ])('rejects $label instead of treating it as first use', async ({ result }) => {
    await expectTrustedReadRejected(result)
  })

  it.each([
    { label: 'false ok without a code', result: { ok: false } },
    { label: 'false ok with an unknown code', result: { ok: false, code: 'UNKNOWN_READ_FAILURE' } },
    { label: 'false ok with only a not-found message', result: { ok: false, message: '用户不存在' } },
    { label: 'a missing ok field with USER_NOT_FOUND', result: { code: 'USER_NOT_FOUND' } },
    { label: 'true ok with USER_NOT_FOUND', result: { ok: true, code: 'USER_NOT_FOUND' } },
  ])('rejects $label without an exact USER_NOT_FOUND envelope', async ({ result }) => {
    await expectTrustedReadRejected(result)
  })

  it('rejects a transport error and leaves the existing in-memory profile untouched', async () => {
    const initial = makeProfile()
    const transportError = new Error('synthetic sqliteGetUser transport rejection')
    const bridge = installMemoryBridge(initial, { ok: false, code: 'DATABASE_ERROR' }, transportError)

    await expect(
      saveManager.loadUserProfile({ requireTrustedRead: true }),
    ).rejects.toBe(transportError)

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expectNoWrite(bridge, initial)
  })

  it('rejects trusted reads when electronAPI is absent', async () => {
    await expect(
      saveManager.loadUserProfile({ requireTrustedRead: true }),
    ).rejects.toBeInstanceOf(Error)

    expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toBeUndefined()
    expect(window.electronAPI).toBeUndefined()
  })

  it('rejects trusted reads when sqliteGetUser is absent and never calls save', async () => {
    const initial = makeProfile()
    const bridge = installSaveOnlyBridge(initial)

    await expect(
      saveManager.loadUserProfile({ requireTrustedRead: true }),
    ).rejects.toBeInstanceOf(Error)

    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
    expect(bridge.getPersistedSnapshot()).toEqual(initial)
  })

  it('keeps rejectOnReadFailure strict when both flags are true for USER_NOT_FOUND', async () => {
    const bridge = installMemoryBridge(null, { ok: false, code: 'USER_NOT_FOUND' })

    await expect(
      saveManager.loadUserProfile({
        requireTrustedRead: true,
        rejectOnReadFailure: true,
      }),
    ).rejects.toBeInstanceOf(Error)

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expectNoWrite(bridge, null)
  })

  it('still accepts a valid profile when both trusted and legacy strict flags are true', async () => {
    const initial = makeProfile('严格模式用户')
    const bridge = installMemoryBridge(initial, { ok: true, user: initial })

    const loaded = await saveManager.loadUserProfile({
      requireTrustedRead: true,
      rejectOnReadFailure: true,
    })

    expect(loaded).toEqual(initial)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expectNoWrite(bridge, initial)
  })
})
