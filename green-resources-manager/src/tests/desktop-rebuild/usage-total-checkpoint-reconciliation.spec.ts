import { afterEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../../utils/SaveManager'
import StatisticsView from '../../pages/user/StatisticsView.vue'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}

interface SyntheticProfileStore {
  getPersistedProfile(): UserProfile
  getUserReadCount(): number
  rejectNextSave(): void
  deferNextSave(): DeferredSave
}

interface SaveResult {
  ok: boolean
  message?: string
}

interface DeferredSave {
  started: Promise<void>
  promise: Promise<SaveResult>
  markStarted(): void
  resolve(result: SaveResult): void
}

interface UsageTimeSnapshot {
  sessionSeconds: number
  totalSeconds: number
}

interface StatisticsViewContext {
  userProfile: Pick<UserProfile, 'totalUsageTime'>
  currentSessionTime: number
  usageTotalSeconds: number | null
  formatUsageTime(seconds: number): string
}

interface StatisticsViewOptions {
  computed: {
    formatTotalUsageTimeWithSession(this: StatisticsViewContext): string
  }
  methods: {
    formatUsageTime(this: StatisticsViewContext, seconds: number): string
  }
}

const statisticsViewOptions = StatisticsView as unknown as StatisticsViewOptions
const FIXED_START = '2026-10-13T12:00:00.000Z'
const INITIAL_PROFILE: UserProfile = {
  name: 'synthetic-usage-user',
  joinDate: '2026-01-02T03:04:05.000Z',
  loginHistory: [],
  checkInDays: [],
  totalUsageTime: 1000,
}

function createDeferredSave(): DeferredSave {
  let announceStarted!: () => void
  let resolvePromise!: (result: SaveResult) => void
  let settled = false
  const started = new Promise<void>((resolve) => { announceStarted = resolve })
  const promise = new Promise<SaveResult>((resolve) => { resolvePromise = resolve })

  return {
    started,
    promise,
    markStarted: () => announceStarted(),
    resolve: (result) => {
      if (settled) return
      settled = true
      resolvePromise(result)
    },
  }
}

function installSyntheticProfileStore(initial: UserProfile): SyntheticProfileStore {
  let persistedProfile = structuredClone(initial)
  let rejectNextSave = false
  let nextSaveGate: DeferredSave | null = null
  let userReadCount = 0

  vi.stubGlobal('electronAPI', {
    sqliteGetUser: vi.fn(async () => {
      userReadCount += 1
      return { ok: true, user: structuredClone(persistedProfile) }
    }),
    sqliteSaveUser: vi.fn(async (nextProfile: UserProfile) => {
      const gate = nextSaveGate
      if (gate) {
        nextSaveGate = null
        gate.markStarted()
        const result = await gate.promise
        if (!result.ok) return result
      }
      if (rejectNextSave) {
        rejectNextSave = false
        return { ok: false, message: 'synthetic save rejection' }
      }
      persistedProfile = structuredClone(nextProfile)
      return { ok: true }
    }),
  })

  return {
    getPersistedProfile: () => structuredClone(persistedProfile),
    getUserReadCount: () => userReadCount,
    rejectNextSave: () => { rejectNextSave = true },
    deferNextSave: () => {
      const gate = createDeferredSave()
      nextSaveGate = gate
      return gate
    },
  }
}

function getStatisticsTotalDisplay(
  persistedTotalSeconds: number,
  snapshotTotalSeconds: number,
  currentSessionTime: number,
): string {
  const context = {} as StatisticsViewContext
  context.userProfile = { totalUsageTime: persistedTotalSeconds }
  context.currentSessionTime = currentSessionTime
  context.usageTotalSeconds = snapshotTotalSeconds
  context.formatUsageTime = (seconds) => statisticsViewOptions.methods.formatUsageTime.call(context, seconds)
  return statisticsViewOptions.computed.formatTotalUsageTimeWithSession.call(context)
}

function advanceClockBy(milliseconds: number): void {
  vi.setSystemTime(new Date(Date.now() + milliseconds))
}

async function waitForSignal(signal: Promise<void>, label: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      signal,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 1500)
      }),
    ])
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
}

async function startSyntheticSession(): Promise<SyntheticProfileStore> {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(FIXED_START))
  const store = installSyntheticProfileStore(INITIAL_PROFILE)
  expect(await saveManager.startUsageTracking()).toBe(true)
  return store
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  saveManager.__resetSettingsSaveStateForTest()
})

describe('usage total after a checkpoint in the current session', () => {
  it('does not add checkpointed seconds again when StatisticsView is re-entered', async () => {
    const store = await startSyntheticSession()
    const sessionStart = store.getPersistedProfile().loginHistory[0]

    advanceClockBy(60_000)
    expect(await saveManager.checkpointUsageTracking()).toBe(true)
    expect(store.getPersistedProfile()).toMatchObject({
      totalUsageTime: 1060,
      loginHistory: [sessionStart],
    })

    advanceClockBy(10_000)
    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(snapshot).toEqual({ sessionSeconds: 70, totalSeconds: 1070 })
    expect(getStatisticsTotalDisplay(
      store.getPersistedProfile().totalUsageTime,
      snapshot.totalSeconds,
      snapshot.sessionSeconds,
    )).toBe('17分50秒')
  })

  it('includes an uncheckpointed session once', async () => {
    const store = await startSyntheticSession()

    advanceClockBy(70_000)
    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(store.getPersistedProfile().totalUsageTime).toBe(1000)
    expect(snapshot).toEqual({ sessionSeconds: 70, totalSeconds: 1070 })
    expect(getStatisticsTotalDisplay(
      store.getPersistedProfile().totalUsageTime,
      snapshot.totalSeconds,
      snapshot.sessionSeconds,
    )).toBe('17分50秒')
  })

  it('does not count a failed checkpoint as persisted time', async () => {
    const store = await startSyntheticSession()

    advanceClockBy(60_000)
    store.rejectNextSave()
    expect(await saveManager.checkpointUsageTracking()).toBe(false)
    expect(store.getPersistedProfile().totalUsageTime).toBe(1000)

    advanceClockBy(10_000)
    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(snapshot).toEqual({ sessionSeconds: 70, totalSeconds: 1070 })
    expect(getStatisticsTotalDisplay(
      store.getPersistedProfile().totalUsageTime,
      snapshot.totalSeconds,
      snapshot.sessionSeconds,
    )).toBe('17分50秒')
  })

  it('subtracts two successful checkpoints before adding only the remaining session time', async () => {
    const store = await startSyntheticSession()

    advanceClockBy(60_000)
    expect(await saveManager.checkpointUsageTracking()).toBe(true)
    advanceClockBy(20_000)
    expect(await saveManager.checkpointUsageTracking()).toBe(true)

    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(store.getPersistedProfile().totalUsageTime).toBe(1080)
    expect(snapshot).toEqual({ sessionSeconds: 80, totalSeconds: 1080 })
    expect(getStatisticsTotalDisplay(
      store.getPersistedProfile().totalUsageTime,
      snapshot.totalSeconds,
      snapshot.sessionSeconds,
    )).toBe('18分0秒')
  })

  it('waits for a pending checkpoint before reading the profile for a snapshot', async () => {
    const store = await startSyntheticSession()
    advanceClockBy(60_000)
    const pendingSave = store.deferNextSave()
    const checkpoint = saveManager.checkpointUsageTracking()
    let snapshotSettled = false
    let readsBeforeSnapshot = 0
    let snapshotPromise!: Promise<
      | { ok: true; snapshot: UsageTimeSnapshot }
      | { ok: false; error: unknown }
    >

    try {
      await waitForSignal(pendingSave.started, 'the checkpoint save to start')
      readsBeforeSnapshot = store.getUserReadCount()
      snapshotPromise = saveManager.getUsageTimeSnapshot().then(
        (snapshot) => {
          snapshotSettled = true
          return { ok: true as const, snapshot }
        },
        (error: unknown) => {
          snapshotSettled = true
          return { ok: false as const, error }
        },
      )
      expect(store.getUserReadCount()).toBe(readsBeforeSnapshot)
      await Promise.resolve()
      expect(snapshotSettled).toBe(false)
    } finally {
      pendingSave.resolve({ ok: true })
      expect(await checkpoint).toBe(true)
    }

    const outcome = await snapshotPromise
    if (outcome.ok === false) throw outcome.error
    const snapshot = outcome.snapshot
    expect(store.getUserReadCount()).toBe(readsBeforeSnapshot + 1)
    expect(store.getPersistedProfile().totalUsageTime).toBe(1060)
    expect(snapshot).toEqual({ sessionSeconds: 60, totalSeconds: 1060 })
  })
})
