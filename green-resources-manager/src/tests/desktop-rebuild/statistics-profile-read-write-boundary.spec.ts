import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, nextTick, type App } from 'vue'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager.ts'
import StatisticsView from '../../pages/user/StatisticsView.vue'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface ElectronApiFixture {
  sqliteGetUser?: () => Promise<unknown>
  sqliteSaveUser: (profile: UserProfile) => Promise<{ ok: boolean }>
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data: unknown[] }>
}

type UserReadApi =
  | { kind: 'missing' }
  | { kind: 'provided'; readInitial(): Promise<unknown>; deferredRead?: DeferredRead }

type DeferredOutcome =
  | { kind: 'fulfilled' }
  | { kind: 'rejected'; error: unknown }

interface DeferredRead {
  promise: Promise<unknown>
  observed: Promise<DeferredOutcome>
  resolve(value: unknown): void
  reject(error: unknown): void
  isSettled(): boolean
}

interface MountedStatisticsFixture {
  host: HTMLDivElement
  app: App | null
  mountAttempted: boolean
  appUnmounted: boolean
  electronApiDescriptorCaptured: boolean
  electronApiInstalled: boolean
  previousElectronApiDescriptor: PropertyDescriptor | undefined
  localeSnapshotCaptured: boolean
  localeTouched: boolean
  previousLocale: string
  previousStoredLanguage: string | null
  previousDocumentLanguage: string | null
  timeZoneSnapshotCaptured: boolean
  timeZoneTouched: boolean
  previousTimeZone: string | undefined
  fakeTimersInstalled: boolean
  cleaned: boolean
  restoreActions: Array<() => void>
  deferredReads: Set<DeferredRead>
  ownedNodes: Set<HTMLElement>
  submittedProfiles: UserProfile[]
  userReadCallCount: () => number
  sessionDurationCallCount: () => number
  intervalCallCount: () => number
  clearOwnedIntervals: () => void
  trackDeferred(read: DeferredRead): void
  ownNode(node: HTMLElement): void
  unmountNow(): void
}

const FIXED_NOW = new Date('2026-10-10T12:34:56.000Z')
const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const activeFixtures = new Set<MountedStatisticsFixture>()

function createDeferredRead(): DeferredRead {
  let resolvePromise: (value: unknown) => void = () => undefined
  let rejectPromise: (error?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<unknown>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const observed = promise.then(
    () => ({ kind: 'fulfilled' as const }),
    (error) => ({ kind: 'rejected' as const, error }),
  )
  const finish = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  return {
    promise,
    observed,
    resolve(value) { finish(() => resolvePromise(value)) },
    reject(error) { finish(() => rejectPromise(error)) },
    isSettled() { return settled },
  }
}

function trackSpy<T extends { mockRestore(): void }>(fixture: MountedStatisticsFixture, spy: T): T {
  fixture.restoreActions.push(() => spy.mockRestore())
  return spy
}

function createFixtureState(): MountedStatisticsFixture {
  const fixture: MountedStatisticsFixture = {
    host: document.createElement('div'),
    app: null,
    mountAttempted: false,
    appUnmounted: false,
    electronApiDescriptorCaptured: false,
    electronApiInstalled: false,
    previousElectronApiDescriptor: undefined,
    localeSnapshotCaptured: false,
    localeTouched: false,
    previousLocale: 'zh-CN',
    previousStoredLanguage: null,
    previousDocumentLanguage: null,
    timeZoneSnapshotCaptured: false,
    timeZoneTouched: false,
    previousTimeZone: undefined,
    fakeTimersInstalled: false,
    cleaned: false,
    restoreActions: [],
    deferredReads: new Set(),
    ownedNodes: new Set(),
    submittedProfiles: [],
    userReadCallCount: () => 0,
    sessionDurationCallCount: () => 0,
    intervalCallCount: () => 0,
    clearOwnedIntervals: () => undefined,
    trackDeferred(read) { fixture.deferredReads.add(read) },
    ownNode(node) { fixture.ownedNodes.add(node) },
    unmountNow() {
      try {
        if (fixture.app && fixture.mountAttempted && !fixture.appUnmounted) {
          fixture.app.unmount()
          fixture.appUnmounted = true
        }
      } finally {
        fixture.host.remove()
      }
    },
  }
  return fixture
}

async function drainMountedWork(): Promise<void> {
  await flushPromises()
  await Promise.resolve()
  await nextTick()
  await flushPromises()
  await nextTick()
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

async function cleanupFixture(fixture: MountedStatisticsFixture): Promise<unknown[]> {
  if (fixture.cleaned) return []
  const errors: unknown[] = []
  const attempt = (action: () => void) => {
    try {
      action()
    } catch (error) {
      errors.push(error)
    }
  }

  attempt(() => fixture.unmountNow())
  for (const read of fixture.deferredReads) {
    if (!read.isSettled()) {
      read.resolve({ ok: true, user: {
        name: 'cleanup-only',
        joinDate: '2026-10-10T12:34:56.000Z',
        loginHistory: [],
        checkInDays: [],
        totalUsageTime: 0,
      } })
    }
  }
  try {
    await Promise.all([...fixture.deferredReads].map((read) => read.observed))
    await drainMountedWork()
  } catch (error) {
    errors.push(error)
  }

  attempt(() => fixture.clearOwnedIntervals())
  for (const restore of fixture.restoreActions.splice(0).reverse()) attempt(restore)

  if (fixture.electronApiDescriptorCaptured && fixture.electronApiInstalled) {
    attempt(() => {
      if (fixture.previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', fixture.previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    })
  }
  if (fixture.localeSnapshotCaptured && fixture.localeTouched) {
    attempt(() => setLanguage(fixture.previousLocale))
    attempt(() => {
      if (fixture.previousStoredLanguage === null) window.localStorage.removeItem('app-language')
      else window.localStorage.setItem('app-language', fixture.previousStoredLanguage)
    })
    attempt(() => {
      if (fixture.previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
      else document.documentElement.setAttribute('lang', fixture.previousDocumentLanguage)
    })
  }
  if (fixture.fakeTimersInstalled) attempt(() => vi.useRealTimers())
  if (fixture.timeZoneSnapshotCaptured && fixture.timeZoneTouched) {
    attempt(() => {
      if (fixture.previousTimeZone === undefined) delete process.env.TZ
      else process.env.TZ = fixture.previousTimeZone
    })
  }
  attempt(() => fixture.host.remove())
  for (const node of fixture.ownedNodes) attempt(() => node.remove())

  fixture.cleaned = true
  activeFixtures.delete(fixture)
  return errors
}

async function mountStatisticsFixture(readApi: UserReadApi): Promise<MountedStatisticsFixture> {
  const fixture = createFixtureState()
  activeFixtures.add(fixture)

  try {
    fixture.previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    fixture.electronApiDescriptorCaptured = true
    if (fixture.previousElectronApiDescriptor?.configurable === false) {
      throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
    }

    fixture.previousLocale = getCurrentLanguage()
    fixture.previousStoredLanguage = window.localStorage.getItem('app-language')
    fixture.previousDocumentLanguage = document.documentElement.getAttribute('lang')
    fixture.localeSnapshotCaptured = true

    fixture.previousTimeZone = process.env.TZ
    fixture.timeZoneSnapshotCaptured = true
    if (vi.isFakeTimers()) throw new Error('Cannot safely replace an existing fake-clock owner')
    fixture.timeZoneTouched = true
    process.env.TZ = 'UTC'
    fixture.fakeTimersInstalled = true
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(FIXED_NOW)

    fixture.localeTouched = true
    setLanguage('zh-CN')
    document.body.append(fixture.host)

    let persistedProfile: UserProfile | null = null
    const sqliteGetUser = readApi.kind === 'provided'
      ? vi.fn(async () => {
        if (persistedProfile !== null) return { ok: true, user: persistedProfile }
        return await readApi.readInitial()
      })
      : undefined
    const sqliteSaveUser = vi.fn(async (profile: UserProfile) => {
      fixture.submittedProfiles.push(profile)
      persistedProfile = profile
      return { ok: true }
    })
    const sqliteGetPageData = vi.fn(async (_pageId: string) => ({ ok: true, data: [] }))
    const electronApi: ElectronApiFixture = { sqliteSaveUser, sqliteGetPageData }
    if (sqliteGetUser) electronApi.sqliteGetUser = sqliteGetUser
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: electronApi,
    })
    fixture.electronApiInstalled = true
    fixture.userReadCallCount = () => sqliteGetUser?.mock.calls.length ?? 0
    if (readApi.kind === 'provided' && readApi.deferredRead) {
      fixture.trackDeferred(readApi.deferredRead)
    }

    const intervalSpy = trackSpy(fixture, vi.spyOn(globalThis, 'setInterval'))
    fixture.intervalCallCount = () => intervalSpy.mock.calls.length
    fixture.clearOwnedIntervals = () => {
      for (const result of intervalSpy.mock.results) {
        if (result.type === 'return') clearInterval(result.value)
      }
    }
    const sessionDurationSpy = trackSpy(
      fixture,
      vi.spyOn(saveManager, 'getCurrentSessionDuration').mockResolvedValue(0),
    )
    fixture.sessionDurationCallCount = () => sessionDurationSpy.mock.calls.length

    trackSpy(fixture, vi.spyOn(saveManager, 'loadGames').mockResolvedValue([]))
    trackSpy(fixture, vi.spyOn(saveManager, 'loadImages').mockResolvedValue([]))
    trackSpy(fixture, vi.spyOn(saveManager, 'loadVideos').mockResolvedValue([]))
    trackSpy(fixture, vi.spyOn(saveManager, 'loadNovels').mockResolvedValue([]))
    trackSpy(fixture, vi.spyOn(saveManager, 'loadWebsites').mockResolvedValue([]))
    trackSpy(fixture, vi.spyOn(saveManager, 'loadAudios').mockResolvedValue([]))

    fixture.app = createApp(StatisticsView)
    fixture.app.use(FunUI)
    fixture.app.use(i18n)
    fixture.mountAttempted = true
    fixture.app.mount(fixture.host)
    return fixture
  } catch (error) {
    const cleanupErrors = await cleanupFixture(fixture)
    if (cleanupErrors.length > 0) {
      throw new Error(`${errorText(error)}\nFixture setup cleanup errors: ${cleanupErrors.map(errorText).join('; ')}`)
    }
    throw error
  }
}

async function withStatisticsFixture<T>(
  readApi: UserReadApi,
  action: (fixture: MountedStatisticsFixture) => Promise<T>,
): Promise<T> {
  const fixture = await mountStatisticsFixture(readApi)
  let result!: T
  let actionFailed = false
  let actionError: unknown
  try {
    result = await action(fixture)
  } catch (error) {
    actionFailed = true
    actionError = error
  }

  const cleanupErrors = await cleanupFixture(fixture)
  if (actionFailed || cleanupErrors.length > 0) {
    const details = actionFailed ? [errorText(actionError)] : []
    if (cleanupErrors.length > 0) {
      details.push(`Fixture cleanup errors: ${cleanupErrors.map(errorText).join('; ')}`)
    }
    throw new Error(details.join('\n'))
  }
  return result
}

async function captureScopeFailure(
  failures: string[],
  label: string,
  action: () => Promise<void>,
): Promise<void> {
  try {
    await action()
  } catch (error) {
    failures.push(`${label}: ${errorText(error)}`)
  }
}

function expectNoScopeFailures(failures: string[]): void {
  expect(failures, failures.join('\n')).toHaveLength(0)
}

function todayCell(host: HTMLElement): HTMLElement | null {
  return host.querySelector('.grm-desktop-statistics__day.is-today')
}

afterEach(async () => {
  const errors: unknown[] = []
  for (const fixture of [...activeFixtures]) {
    errors.push(...await cleanupFixture(fixture))
  }
  expect(errors.map(errorText), 'Every owned StatisticsView fixture must clean up').toHaveLength(0)
})

describe('StatisticsView profile read and write boundary', () => {
  it('does not persist defaults when the initial profile read is untrusted', async () => {
    const cases: Array<{ label: string; readApi: UserReadApi }> = [
      {
        label: 'explicit synthetic read failure',
        readApi: { kind: 'provided', readInitial: async () => ({ ok: false, code: 'SYNTHETIC_READ_FAILED' }) },
      },
      {
        label: 'undefined response',
        readApi: { kind: 'provided', readInitial: async () => undefined },
      },
      {
        label: 'array-shaped user',
        readApi: { kind: 'provided', readInitial: async () => ({ ok: true, user: [] }) },
      },
      {
        label: 'rejected read',
        readApi: { kind: 'provided', readInitial: async () => { throw new Error('synthetic sqlite read rejection') } },
      },
      { label: 'missing read API', readApi: { kind: 'missing' } },
    ]
    const failures: string[] = []

    for (const testCase of cases) {
      await captureScopeFailure(failures, testCase.label, async () => {
        await withStatisticsFixture(testCase.readApi, async (fixture) => {
          await drainMountedWork()
          expect(fixture.host.querySelector('.grm-desktop-statistics')).not.toBeNull()
          if (testCase.readApi.kind === 'provided') {
            expect(fixture.userReadCallCount()).toBeGreaterThan(0)
          }
          expect(fixture.submittedProfiles).toEqual([])
        })
      })
    }

    expectNoScopeFailures(failures)
  })

  it('persists the existing defaults once for an explicit USER_NOT_FOUND result', async () => {
    const expectedProfile: UserProfile = {
      name: '',
      joinDate: '2026-10-10T12:34:56.000Z',
      loginHistory: [],
      checkInDays: ['2026-10-10'],
      totalUsageTime: 0,
    }

    await withStatisticsFixture({
      kind: 'provided',
      readInitial: async () => ({ ok: false, code: 'USER_NOT_FOUND' }),
    }, async (fixture) => {
      await drainMountedWork()
      expect(fixture.submittedProfiles).toEqual([expectedProfile])

      const timeValues = fixture.host.querySelectorAll('.grm-desktop-statistics__time-value')
      expect(timeValues[0]?.textContent?.trim()).toBe('2026年10月10日 12:34:56')
      expect(timeValues[1]?.textContent?.trim()).toBe('未知')
      expect(timeValues[3]?.textContent?.trim()).toBe('0秒')
      expect(todayCell(fixture.host)?.classList.contains('is-checked')).toBe(true)
      expect(fixture.host.querySelector('.grm-desktop-statistics__calendar-number')?.textContent?.trim()).toBe('1')
    })
  })

  it('preserves valid profile metadata and avatar while recording today’s check-in', async () => {
    const initialProfile: UserProfile = {
      name: 'Library owner',
      joinDate: '2024-03-02T10:11:12.000Z',
      loginHistory: ['2026-10-09T18:40:00.000Z', '2026-10-08T08:20:00.000Z'],
      checkInDays: ['2026-10-08', '2026-10-09'],
      totalUsageTime: 98765,
      avatarDataUrl: PNG_DATA_URL,
    }
    const expectedSavedProfile: UserProfile = {
      name: 'Library owner',
      joinDate: '2024-03-02T10:11:12.000Z',
      loginHistory: ['2026-10-09T18:40:00.000Z', '2026-10-08T08:20:00.000Z'],
      checkInDays: ['2026-10-08', '2026-10-09', '2026-10-10'],
      totalUsageTime: 98765,
      avatarDataUrl: 'data:image/png;base64,AQIDBA==',
    }

    await withStatisticsFixture({
      kind: 'provided',
      readInitial: async () => ({ ok: true, user: initialProfile }),
    }, async (fixture) => {
      await drainMountedWork()
      expect(fixture.submittedProfiles).toEqual([expectedSavedProfile])

      const timeValues = fixture.host.querySelectorAll('.grm-desktop-statistics__time-value')
      expect(timeValues[0]?.textContent?.trim()).toBe('2024年03月02日 10:11:12')
      expect(timeValues[1]?.textContent?.trim()).toBe('2026年10月09日 18:40:00')
      expect(timeValues[2]?.textContent?.trim()).toBe('2026年10月08日 08:20:00')
      expect(fixture.host.querySelectorAll('.grm-desktop-statistics__day.is-checked')).toHaveLength(3)
      expect(todayCell(fixture.host)?.classList.contains('is-checked')).toBe(true)
      expect(fixture.host.querySelector('.grm-desktop-statistics__calendar-number')?.textContent?.trim()).toBe('3')
    })
  })

  it('does not continue profile initialization after unmount while the first read is pending', async () => {
    const failures: string[] = []
    const lateProfile: UserProfile = {
      name: 'Late synthetic profile',
      joinDate: '2026-05-04T03:02:01.000Z',
      loginHistory: ['2026-10-09T10:00:00.000Z'],
      checkInDays: ['2026-10-09'],
      totalUsageTime: 3600,
    }

    for (const releaseMode of ['trusted result', 'rejection'] as const) {
      await captureScopeFailure(failures, releaseMode, async () => {
        const pendingRead = createDeferredRead()
        const readApi: UserReadApi = {
          kind: 'provided',
          readInitial: () => pendingRead.promise,
          deferredRead: pendingRead,
        }

        await withStatisticsFixture(readApi, async (fixture) => {
          expect(fixture.userReadCallCount()).toBe(1)
          expect(pendingRead.isSettled()).toBe(false)

          const sentinel = document.createElement('button')
          sentinel.textContent = 'external sentinel'
          document.body.append(sentinel)
          fixture.ownNode(sentinel)
          sentinel.focus()
          expect(document.activeElement).toBe(sentinel)

          fixture.unmountNow()
          const intervalsAtUnmount = fixture.intervalCallCount()
          const sessionReadsAtUnmount = fixture.sessionDurationCallCount()

          if (releaseMode === 'trusted result') {
            pendingRead.resolve({ ok: true, user: lateProfile })
            expect(await pendingRead.observed).toEqual({ kind: 'fulfilled' })
          } else {
            const readError = new Error('synthetic delayed sqlite rejection')
            pendingRead.reject(readError)
            expect(await pendingRead.observed).toEqual({ kind: 'rejected', error: readError })
          }
          await drainMountedWork()

          expect(fixture.submittedProfiles).toEqual([])
          expect(fixture.userReadCallCount()).toBe(1)
          expect(fixture.sessionDurationCallCount()).toBe(sessionReadsAtUnmount)
          expect(fixture.intervalCallCount()).toBe(intervalsAtUnmount)
          expect(sentinel.isConnected).toBe(true)
          expect(sentinel.textContent).toBe('external sentinel')
          expect(document.activeElement).toBe(sentinel)
        })
      })
    }

    expectNoScopeFailures(failures)
  })
})
