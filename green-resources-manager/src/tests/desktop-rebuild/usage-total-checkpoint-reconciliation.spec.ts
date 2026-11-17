import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import saveManager from '../../utils/SaveManager'
import StatisticsView from '../../pages/user/StatisticsView.vue'
import FunUI from '../../fun-ui'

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

const mountedStatistics = new Set<ReturnType<typeof mount>>()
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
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

async function getStatisticsTotalDisplay(): Promise<string> {
  const wrapper = mount(StatisticsView, { global: { plugins: [FunUI] } })
  mountedStatistics.add(wrapper)
  try {
    await flushPromises()
    const rows = wrapper.findAll('.grm-desktop-statistics__time-row')
    const total = rows.find(row => row.get('.grm-desktop-statistics__time-label').text() === '总使用时长')
    if (!total) throw new Error('Mounted StatisticsView did not render the total usage row')
    return total.get('.grm-desktop-statistics__time-value').text()
  } finally {
    wrapper.unmount()
    mountedStatistics.delete(wrapper)
  }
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
  for (const wrapper of mountedStatistics) wrapper.unmount()
  mountedStatistics.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  saveManager.__resetSettingsSaveStateForTest()
})

describe('usage total after a checkpoint in the current session', () => {
  it('does not add checkpointed seconds again when StatisticsView is re-entered', async () => {
    const store = await startSyntheticSession()
    const sessionStart = store.getPersistedProfile().loginHistory[0]
    expect(await getStatisticsTotalDisplay()).toBe('16分40秒')

    advanceClockBy(60_000)
    expect(await saveManager.checkpointUsageTracking()).toBe(true)
    expect(store.getPersistedProfile()).toMatchObject({
      totalUsageTime: 1060,
      loginHistory: [sessionStart],
    })

    advanceClockBy(10_000)
    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(snapshot).toEqual({ sessionSeconds: 70, totalSeconds: 1070 })
    expect(await getStatisticsTotalDisplay()).toBe('17分50秒')
  })

  it('includes an uncheckpointed session once', async () => {
    const store = await startSyntheticSession()

    advanceClockBy(70_000)
    const snapshot = await saveManager.getUsageTimeSnapshot()
    expect(store.getPersistedProfile().totalUsageTime).toBe(1000)
    expect(snapshot).toEqual({ sessionSeconds: 70, totalSeconds: 1070 })
    expect(await getStatisticsTotalDisplay()).toBe('17分50秒')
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
    expect(await getStatisticsTotalDisplay()).toBe('17分50秒')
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
    expect(await getStatisticsTotalDisplay()).toBe('18分0秒')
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
