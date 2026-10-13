import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, toRaw } from 'vue'
import saveManager from '../utils/SaveManager.ts'
import ProfileView from '../pages/user/ProfileView.vue'
import StatisticsView from '../pages/user/StatisticsView.vue'

type TestProfile = {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  extraSafeValue?: {
    labels: string[]
    nested: { enabled: boolean }
  }
}

type SaveResult = { ok: boolean; message?: string }
type SaveHandler = (profile: TestProfile) => Promise<SaveResult>

type InMemoryBridge = {
  sqliteSaveUser: ReturnType<typeof vi.fn>
  sqliteGetUser: ReturnType<typeof vi.fn>
  clonedPayloads: TestProfile[]
  getPersistedProfile: () => TestProfile | null
  getCloneFailure: () => unknown
}

type StatisticsContext = {
  isStatisticsViewActive: boolean
  userProfile: TestProfile
  autoRecordLogin: () => Promise<void>
  formatDate: (date: Date) => string
}

type StatisticsMethods = {
  loadUserProfile: (this: StatisticsContext) => Promise<boolean>
  saveUserProfile: (this: StatisticsContext) => Promise<void>
  autoRecordLogin: (this: StatisticsContext) => Promise<void>
  formatDate: (this: StatisticsContext, date: Date) => string
}

const statisticsMethods = (StatisticsView as unknown as { methods: StatisticsMethods }).methods
const mountedWrappers: Array<ReturnType<typeof mount>> = []
let priorElectronApiDescriptor: PropertyDescriptor | undefined
let consoleLogSpy: ReturnType<typeof vi.spyOn>
let consoleErrorSpy: ReturnType<typeof vi.spyOn>

function makeProfile(): TestProfile {
  return {
    name: '已有用户',
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
    extraSafeValue: {
      labels: ['synthetic', 'json-safe'],
      nested: { enabled: true },
    },
  }
}

function installInMemoryBridge(
  initialProfile: TestProfile | null = null,
  saveHandler: SaveHandler = async () => ({ ok: true }),
): InMemoryBridge {
  let persistedProfile = initialProfile === null ? null : structuredClone(initialProfile)
  let cloneFailure: unknown
  const clonedPayloads: TestProfile[] = []

  const sqliteSaveUser = vi.fn(async (profile: TestProfile) => {
    let snapshot: TestProfile
    try {
      snapshot = structuredClone(profile)
    } catch (error) {
      cloneFailure = error
      throw error
    }

    clonedPayloads.push(snapshot)
    const result = await saveHandler(snapshot)
    if (result.ok) persistedProfile = structuredClone(snapshot)
    return result
  })

  const sqliteGetUser = vi.fn(async () => persistedProfile === null
    ? { ok: false }
    : { ok: true, user: structuredClone(persistedProfile) })

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { sqliteSaveUser, sqliteGetUser },
  })

  return {
    sqliteSaveUser,
    sqliteGetUser,
    clonedPayloads,
    getPersistedProfile: () => persistedProfile,
    getCloneFailure: () => cloneFailure,
  }
}

function createStatisticsContext(profile: TestProfile): StatisticsContext {
  const context: StatisticsContext = {
    isStatisticsViewActive: true,
    userProfile: reactive(profile),
    autoRecordLogin: async () => undefined,
    formatDate: () => '',
  }
  context.autoRecordLogin = () => statisticsMethods.autoRecordLogin.call(context)
  context.formatDate = (date) => statisticsMethods.formatDate.call(context, date)
  return context
}

async function mountProfile(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(ProfileView)
  mountedWrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function unmountOwnedWrapper(wrapper: ReturnType<typeof mount>): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

beforeEach(() => {
  priorElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  try {
    while (mountedWrappers.length > 0) mountedWrappers.pop()?.unmount()
  } finally {
    try {
      if (priorElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', priorElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  }
})

describe('user profile IPC persistence', () => {
  it.each(['plain', 'reactive'] as const)(
    'sends an independent JSON-safe snapshot for a %s complete profile',
    async (kind) => {
      const bridge = installInMemoryBridge()
      const source = makeProfile()
      const submitted = kind === 'reactive' ? reactive(source) : source
      const rawSubmitted = kind === 'reactive' ? toRaw(submitted) : submitted

      const saved = await saveManager.saveUserProfile(submitted)

      expect(bridge.getCloneFailure(), 'the structured-clone bridge must receive a plain JSON DTO').toBeUndefined()
      expect(saved).toBe(true)
      expect(bridge.clonedPayloads).toHaveLength(1)
      expect(bridge.clonedPayloads[0]).toEqual(source)

      const bridgeArgument = bridge.sqliteSaveUser.mock.calls[0][0] as TestProfile
      expect(bridgeArgument).toEqual(source)
      expect(bridgeArgument).not.toBe(rawSubmitted)
      expect(bridgeArgument.extraSafeValue).not.toBe(rawSubmitted.extraSafeValue)
      expect(bridgeArgument.extraSafeValue!.nested).not.toBe(rawSubmitted.extraSafeValue!.nested)
      expect(bridgeArgument.extraSafeValue!.labels).not.toBe(rawSubmitted.extraSafeValue!.labels)
      expect(bridgeArgument.loginHistory).not.toBe(rawSubmitted.loginHistory)
      expect(bridgeArgument.checkInDays).not.toBe(rawSubmitted.checkInDays)

      bridgeArgument.name = 'bridge-only mutation'
      bridgeArgument.extraSafeValue!.nested.enabled = false
      bridgeArgument.extraSafeValue!.labels[0] = 'bridge-only mutation'
      bridgeArgument.loginHistory[0] = 'bridge-only mutation'
      bridgeArgument.checkInDays.push('bridge-only mutation')
      expect(rawSubmitted.name).toBe('已有用户')
      expect(rawSubmitted.extraSafeValue!.nested.enabled).toBe(true)
      expect(rawSubmitted.extraSafeValue!.labels[0]).toBe('synthetic')
      expect(rawSubmitted.loginHistory[0]).toBe('2026-10-01T09:00:00.000Z')
      expect(rawSubmitted.checkInDays).toEqual(['2026-10-01', '2026-09-30'])
    },
  )

  it('loads, edits, saves, and reloads the profile without dropping persisted metadata', async () => {
    const { extraSafeValue: _extraSafeValue, ...initialProfile } = makeProfile()
    const bridge = installInMemoryBridge(initialProfile)
    const firstMount = await mountProfile()

    await firstMount.get('#userName').setValue('修改后的用户')
    await firstMount.get('.grm-desktop-profile__save').trigger('click')
    await flushPromises()

    expect(bridge.getCloneFailure()).toBeUndefined()
    expect(bridge.getPersistedProfile()).toEqual({ ...initialProfile, name: '修改后的用户' })
    unmountOwnedWrapper(firstMount)

    const secondMount = await mountProfile()
    expect((secondMount.get('#userName').element as HTMLInputElement).value).toBe('修改后的用户')
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
  })

  it('returns false without calling the bridge when JSON snapshot creation fails', async () => {
    const bridge = installInMemoryBridge()
    const invalidProfile = { ...makeProfile(), unsupported: BigInt(1) }

    const saved = await saveManager.saveUserProfile(invalidProfile)

    expect(saved).toBe(false)
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
  })

  it.each(['ok-false', 'rejected-bridge'] as const)(
    'does not report a Statistics save as successful when the bridge returns %s',
    async (failureMode) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 9, 1, 12, 0, 0))
      const initialProfile = { ...makeProfile(), checkInDays: [] }
      const bridge = installInMemoryBridge(initialProfile, async () => {
        if (failureMode === 'rejected-bridge') throw new Error('synthetic bridge rejection')
        return { ok: false, message: 'synthetic save failure' }
      })
      const context = createStatisticsContext(initialProfile)
      // Exercise the production trusted-read admission before attempting a save.
      expect(await statisticsMethods.loadUserProfile.call(context)).toBe(true)
      await statisticsMethods.saveUserProfile.call(context)
      expect(bridge.sqliteSaveUser).toHaveBeenCalledTimes(1)
      expect(bridge.getPersistedProfile()).toEqual(initialProfile)

      expect(context.userProfile.checkInDays).toEqual(['2026-10-01'])
      expect(consoleLogSpy).not.toHaveBeenCalledWith('用户资料保存成功')
      expect(consoleErrorSpy).toHaveBeenCalledWith('用户资料保存失败')
      expect(bridge.getCloneFailure()).toBeUndefined()
    },
  )
})
