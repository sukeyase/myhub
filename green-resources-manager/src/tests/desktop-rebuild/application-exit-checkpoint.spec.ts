import { afterEach, describe, expect, it, vi } from 'vitest'
import saveManager from '../../utils/SaveManager'
import { useAppUsageTracking } from '../../composables/useAppUsageTracking'
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); saveManager.__resetSettingsSaveStateForTest() })
describe('real SaveManager checkpoint and queue boundary', () => {
  it('failed checkpoint retries without adding time twice; continued session saves only new seconds', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-13T12:00:00Z'))
    let profile = { loginHistory: [] as string[], totalUsageTime: 0 }
    let fail = false
    const save = vi.fn(async (next: typeof profile) => {
      if (fail) return { ok: false }
      profile = structuredClone(next); return { ok: true }
    })
    vi.stubGlobal('electronAPI', { sqliteGetUser: async () => ({ ok: true, user: structuredClone(profile) }), sqliteSaveUser: save })
    const usage = useAppUsageTracking({ saveManager })
    await usage.start()
    vi.advanceTimersByTime(10000)
    fail = true
    expect(await usage.checkpoint()).toBe(false)
    expect(profile.totalUsageTime).toBe(0)
    fail = false
    expect(await usage.checkpoint()).toBe(true)
    expect(profile.totalUsageTime).toBe(10)
    expect(await usage.checkpoint()).toBe(true)
    expect(profile.totalUsageTime).toBe(10)
    vi.advanceTimersByTime(5000)
    expect(await usage.checkpoint()).toBe(true)
    expect(profile.totalUsageTime).toBe(15)
    await usage.stop()
    expect(profile.totalUsageTime).toBe(15)
    expect(save).toHaveBeenCalledTimes(4) // start, failure, successful 10s, successful 5s
  })
  it('untrusted profile read fails closed rather than overwriting defaults', async () => {
    const save = vi.fn()
    vi.stubGlobal('electronAPI', { sqliteGetUser: async () => ({ ok: false, code: 'SQLITE_UNAVAILABLE' }), sqliteSaveUser: save })
    expect(await saveManager.checkpointUsageTracking()).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })
  it('drain waits accepted settings operations and preserves false results hidden by queue tails', async () => {
    let resolve!: (value: { ok: boolean }) => void
    const pending = new Promise<{ ok: boolean }>(yes => { resolve = yes })
    vi.stubGlobal('electronAPI', { sqliteSaveSettings: () => pending })
    const write = saveManager.saveSettings({ theme: 'B' })
    const drain = saveManager.flushPendingSettings()
    let done = false; void drain.then(() => { done = true })
    await Promise.resolve(); expect(done).toBe(false)
    resolve({ ok: false })
    expect(await write).toBe(false)
    expect(await drain).toBe(false)
    expect(await saveManager.flushPendingSettings()).toBe(true)
  })
})

describe('usage across app restarts', () => {
  it('does not add saved prior sessions or offline hours again on start', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-13T12:00:00Z'))
    let profile = { loginHistory: ['2026-10-12T12:00:00Z'], totalUsageTime: 400 }
    vi.stubGlobal('electronAPI', {
      sqliteGetUser: async () => ({ ok: true, user: structuredClone(profile) }),
      sqliteSaveUser: async (next: typeof profile) => { profile = structuredClone(next); return { ok: true } },
    })
    expect(await saveManager.startUsageTracking()).toBe(true)
    expect(profile.totalUsageTime).toBe(400)
    vi.advanceTimersByTime(2000)
    expect(await saveManager.checkpointUsageTracking()).toBe(true)
    expect(profile.totalUsageTime).toBe(402)
    vi.advanceTimersByTime(3600000)
    expect(await saveManager.startUsageTracking()).toBe(true)
    expect(profile.totalUsageTime).toBe(402)
  })
})
