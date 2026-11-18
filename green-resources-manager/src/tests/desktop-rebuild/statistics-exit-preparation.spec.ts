import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App, ComponentPublicInstance } from 'vue'

const FIXED_NOW = new Date('2026-10-11T12:34:56.000Z')
const FIXED_TIME = FIXED_NOW.toISOString()
const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const TODAY = '2026-10-11'
const SYNTHETIC_PAGE_IDS = new Set(['games', 'images', 'videos', 'anime-series', 'novels', 'websites', 'audio'])

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface ExitResult {
  ok: boolean
  code?: string
}

interface ExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

interface StatisticsPageApi extends ExitApi {
  saveUserProfile(): Promise<boolean>
  refreshMonthlyReport(): Promise<void>
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  readonly settled: boolean
}

interface PromiseState<T> {
  settled: boolean
  fulfilled: boolean
  value?: T
  rejection?: unknown
}

interface Observed<T> {
  promise: Promise<T>
  state: PromiseState<T>
}

interface StatisticsOptions {
  initialProfile?: UserProfile
  userReads?: Array<() => Promise<unknown>>
  userSaves?: Array<(profile: UserProfile) => Promise<{ ok: boolean }>>
}

interface StatisticsScope {
  previousElectronApiDescriptor?: PropertyDescriptor
  electronApiDescriptorCaptured: boolean
  electronApiInstalled: boolean
  previousLanguage: string
  previousStoredLanguage: string | null
  previousDocumentLanguage: string | null
  localeCaptured: boolean
  localeTouched: boolean
  restoreLanguage?: (language: string) => void
  previousTimezone: string | undefined
  timezoneCaptured: boolean
  fakeTimersInstalled: boolean
  mountAttempted: boolean
  appUnmounted: boolean
  cleaned: boolean
  app?: App
  host?: HTMLDivElement
  sentinel?: HTMLButtonElement
  pageApi?: StatisticsPageApi
  nextTick?: () => Promise<void>
  restoreActions: Array<() => void>
  deferredReleases: Array<() => void>
  timerCleanups: Array<() => void>
  promiseStates: Array<PromiseState<unknown>>
  userReadCount: number
  saveAttempts: UserProfile[]
  persistedProfile: UserProfile | null
  pageDataRequests: string[]
  jsonReadPaths: string[]
  unexpectedJsonWrites: string[]
  unexpectedDirectories: string[]
  activeIntervalTicks: number
  activeScopesAdded: boolean
}

const activeScopes = new Set<StatisticsScope>()

function makeProfile(name = '统计测试用户'): UserProfile {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-11T12:00:00.000Z', '2026-10-10T20:10:00.000Z'],
    checkInDays: ['2026-10-10'],
    totalUsageTime: 43200,
    avatarDataUrl: PNG_DATA_URL,
  }
}

function copyProfile(profile: UserProfile): UserProfile {
  const copy: UserProfile = {
    name: profile.name,
    joinDate: profile.joinDate,
    loginHistory: [...profile.loginHistory],
    checkInDays: [...profile.checkInDays],
    totalUsageTime: profile.totalUsageTime,
  }
  if (profile.avatarDataUrl !== undefined) copy.avatarDataUrl = profile.avatarDataUrl
  return copy
}

function makeScope(): StatisticsScope {
  const scope: StatisticsScope = {
    electronApiDescriptorCaptured: false,
    electronApiInstalled: false,
    previousLanguage: 'zh-CN',
    previousStoredLanguage: null,
    previousDocumentLanguage: null,
    localeCaptured: false,
    localeTouched: false,
    previousTimezone: undefined,
    timezoneCaptured: false,
    fakeTimersInstalled: false,
    mountAttempted: false,
    appUnmounted: false,
    cleaned: false,
    restoreActions: [],
    deferredReleases: [],
    timerCleanups: [],
    promiseStates: [],
    userReadCount: 0,
    saveAttempts: [],
    persistedProfile: null,
    pageDataRequests: [],
    jsonReadPaths: [],
    unexpectedJsonWrites: [],
    unexpectedDirectories: [],
    activeIntervalTicks: 0,
    activeScopesAdded: false,
  }
  activeScopes.add(scope)
  scope.activeScopesAdded = true
  return scope
}

function makeDeferred<T>(scope: StatisticsScope, cleanupValue: T): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)
  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }
  const gate: Deferred<T> = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    get settled() { return settled },
  }
  scope.deferredReleases.push(() => gate.resolve(cleanupValue))
  return gate
}

function trackPromise<T>(scope: StatisticsScope, promise: Promise<T>): Promise<T> {
  const state: PromiseState<unknown> = { settled: false, fulfilled: false }
  scope.promiseStates.push(state)
  void promise.then(
    (value) => {
      state.settled = true
      state.fulfilled = true
      state.value = value
    },
    (reason: unknown) => {
      state.settled = true
      state.fulfilled = false
      state.rejection = reason
    },
  )
  return promise
}

function observe<T>(scope: StatisticsScope, promise: Promise<T>): Observed<T> {
  const state: PromiseState<T> = { settled: false, fulfilled: false }
  scope.promiseStates.push(state as PromiseState<unknown>)
  void promise.then(
    (value) => {
      state.settled = true
      state.fulfilled = true
      state.value = value
    },
    (reason: unknown) => {
      state.settled = true
      state.fulfilled = false
      state.rejection = reason
    },
  )
  return { promise, state }
}

async function drainMicrotasks(scope: StatisticsScope): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await Promise.resolve()
    if (scope.nextTick) await scope.nextTick()
  }
}

async function waitFor(scope: StatisticsScope, condition: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    if (condition()) return
    await Promise.resolve()
    if (scope.nextTick) await scope.nextTick()
  }
  throw new Error('Timed out while waiting for owned StatisticsView condition: ' + label)
}

function isStatisticsPageApi(value: unknown): value is StatisticsPageApi {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value && typeof value.prepareExit === 'function'
    && 'abortExit' in value && typeof value.abortExit === 'function'
    && 'commitExit' in value && typeof value.commitExit === 'function'
    && 'saveUserProfile' in value && typeof value.saveUserProfile === 'function'
    && 'refreshMonthlyReport' in value && typeof value.refreshMonthlyReport === 'function'
}

function requireApi(scope: StatisticsScope): StatisticsPageApi {
  if (!scope.pageApi) throw new Error('Expected the real StatisticsView public parent-ref API')
  return scope.pageApi
}

function sessionText(scope: StatisticsScope): string | null {
  return scope.host?.querySelector('.grm-desktop-statistics__time-value')?.textContent?.trim() ?? null
}

function syntheticJsonDocument(path: string): unknown {
  const stamp = FIXED_TIME
  switch (path) {
    case 'SaveData/Game/games.json': return { games: [], timestamp: stamp, version: '0.0.0' }
    case 'SaveData/Image/images.json': return { images: [], timestamp: stamp, version: '0.0.0' }
    case 'SaveData/Video/videos.json': return { videos: [], timestamp: stamp, version: '0.0.0' }
    case 'SaveData/Novel/novels.json': return { novels: [], timestamp: stamp, version: '0.0.0' }
    case 'SaveData/Website/websites.json': return { websites: [], timestamp: stamp, version: '0.0.0' }
    case 'SaveData/Audio/audios.json': return { audios: [], timestamp: stamp, version: '0.0.0' }
    default: throw new Error('Unexpected synthetic StatisticsView JSON read: ' + path)
  }
}

function installOwnedClock(scope: StatisticsScope): void {
  if (vi.isFakeTimers()) throw new Error('Cannot replace an ambient fake-clock owner')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  scope.fakeTimersInstalled = true
  vi.setSystemTime(FIXED_NOW)

  const scheduleTimeout = globalThis.setTimeout.bind(globalThis)
  const timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
  timeoutSpy.mockImplementation((handler, timeout, ...args) => {
    const handle = scheduleTimeout(handler, timeout, ...args)
    scope.timerCleanups.push(() => globalThis.clearTimeout(handle))
    return handle
  })
  scope.restoreActions.push(() => timeoutSpy.mockRestore())

  const scheduleInterval = globalThis.setInterval.bind(globalThis)
  const intervalSpy = vi.spyOn(globalThis, 'setInterval')
  intervalSpy.mockImplementation((handler, timeout, ...args) => {
    const handle = scheduleInterval(handler, timeout, ...args)
    scope.timerCleanups.push(() => globalThis.clearInterval(handle))
    return handle
  })
  scope.restoreActions.push(() => intervalSpy.mockRestore())
}

async function mountStatistics(scope: StatisticsScope, options: StatisticsOptions = {}): Promise<void> {
  scope.previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  scope.electronApiDescriptorCaptured = true
  if (scope.previousElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  scope.previousStoredLanguage = window.localStorage.getItem('app-language')
  scope.previousDocumentLanguage = document.documentElement.getAttribute('lang')
  scope.localeCaptured = true
  scope.previousTimezone = process.env.TZ
  scope.timezoneCaptured = true
  process.env.TZ = 'UTC'
  installOwnedClock(scope)

  await vi.resetModules()
  const [vue, page, funUi, locales] = await Promise.all([
    import('vue'),
    import('../../pages/user/StatisticsView.vue'),
    import('../../fun-ui'),
    import('../../locales'),
  ])
  scope.nextTick = vue.nextTick
  scope.previousLanguage = locales.getCurrentLanguage()
  scope.restoreLanguage = locales.setLanguage
  scope.localeTouched = true
  locales.setLanguage('zh-CN')

  const initialProfile = copyProfile(options.initialProfile ?? makeProfile())
  const userReads = options.userReads ?? []
  const userSaves = options.userSaves ?? []
  const externalApi = {
    async sqliteGetUser(): Promise<unknown> {
      const callIndex = scope.userReadCount
      scope.userReadCount += 1
      const read = userReads[callIndex]
      if (read) return await read()
      if (scope.persistedProfile) return { ok: true, user: copyProfile(scope.persistedProfile) }
      return { ok: true, user: copyProfile(initialProfile) }
    },
    async sqliteSaveUser(profile: UserProfile): Promise<{ ok: boolean }> {
      const snapshot = copyProfile(profile)
      scope.saveAttempts.push(snapshot)
      const save = userSaves[scope.saveAttempts.length - 1]
      const result = save ? await save(snapshot) : { ok: true }
      if (result.ok === true) scope.persistedProfile = copyProfile(snapshot)
      return result
    },
    async sqliteGetPageData(pageId: string): Promise<{ ok: boolean; data: unknown[] }> {
      scope.pageDataRequests.push(pageId)
      if (!SYNTHETIC_PAGE_IDS.has(pageId)) {
        throw new Error('Unexpected synthetic StatisticsView page read: ' + pageId)
      }
      return { ok: true, data: [] }
    },
    async readJsonFile(path: string): Promise<{ success: boolean; data?: unknown }> {
      scope.jsonReadPaths.push(path)
      return { success: true, data: syntheticJsonDocument(path) }
    },
    async writeJsonFile(path: string): Promise<{ success: boolean }> {
      scope.unexpectedJsonWrites.push(path)
      throw new Error('StatisticsView fixture rejected an unexpected JSON write: ' + path)
    },
    async ensureDirectory(path: string): Promise<{ success: boolean }> {
      scope.unexpectedDirectories.push(path)
      throw new Error('StatisticsView fixture rejected an unexpected directory write: ' + path)
    },
  }
  const strictApi = new Proxy(externalApi, {
    get(target, property, receiver) {
      if (typeof property === 'string' && !Reflect.has(target, property)) {
        throw new Error('Unexpected electronAPI access: ' + property)
      }
      return Reflect.get(target, property, receiver)
    },
  })
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: strictApi,
  })
  scope.electronApiInstalled = true

  const TestParent = vue.defineComponent({
    name: 'StatisticsExitPreparationTestParent',
    setup() {
      return () => vue.h(page.default, {
        ref: (instance: Element | ComponentPublicInstance | null) => {
          if (instance === null) {
            scope.pageApi = undefined
            return
          }
          if (!isStatisticsPageApi(instance)) {
            throw new Error('Expected the real StatisticsView public exit API through its parent ref')
          }
          scope.pageApi = instance
        },
      })
    },
  })
  const host = document.createElement('div')
  host.dataset.statisticsExitPreparationHost = 'true'
  scope.host = host
  document.body.append(host)
  const app = vue.createApp(TestParent)
  scope.app = app
  app.use(funUi.default)
  app.use(locales.default)
  scope.mountAttempted = true
  app.mount(host)
}

function addFocusedSentinel(scope: StatisticsScope): void {
  const sentinel = document.createElement('button')
  sentinel.type = 'button'
  sentinel.dataset.statisticsExitSentinel = 'true'
  sentinel.textContent = 'external-sentinel-preserve'
  document.body.append(sentinel)
  sentinel.focus()
  scope.sentinel = sentinel
}

function unmountApp(scope: StatisticsScope): void {
  if (!scope.app || !scope.mountAttempted || scope.appUnmounted) return
  scope.app.unmount()
  scope.appUnmounted = true
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.name + ': ' + error.message : String(error)
}

async function cleanupScope(scope: StatisticsScope): Promise<string[]> {
  if (scope.cleaned) return []
  const errors: string[] = []
  const attempt = (action: () => void) => {
    try { action() } catch (error) { errors.push(errorText(error)) }
  }

  if (scope.app && scope.mountAttempted && !scope.appUnmounted) {
    try {
      scope.app.unmount()
      scope.appUnmounted = true
    } catch (error) {
      errors.push(errorText(error))
    }
  }
  for (const release of scope.deferredReleases) attempt(release)
  try { await drainMicrotasks(scope) } catch (error) { errors.push(errorText(error)) }
  for (const state of scope.promiseStates) {
    if (!state.settled) errors.push('An observed public StatisticsView promise was not drained')
    else if (!state.fulfilled) errors.push('An observed public StatisticsView promise rejected: ' + errorText(state.rejection))
  }
  for (const clearOwnedTimer of scope.timerCleanups) attempt(clearOwnedTimer)
  if (scope.electronApiDescriptorCaptured && scope.electronApiInstalled) {
    attempt(() => {
      if (scope.previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', scope.previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    })
  }
  if (scope.localeCaptured && scope.localeTouched) {
    if (scope.restoreLanguage) attempt(() => scope.restoreLanguage?.(scope.previousLanguage))
    attempt(() => {
      if (scope.previousStoredLanguage === null) window.localStorage.removeItem('app-language')
      else window.localStorage.setItem('app-language', scope.previousStoredLanguage)
    })
    attempt(() => {
      if (scope.previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
      else document.documentElement.setAttribute('lang', scope.previousDocumentLanguage)
    })
  }
  for (const restore of scope.restoreActions.reverse()) attempt(restore)
  if (scope.fakeTimersInstalled) {
    attempt(() => vi.useRealTimers())
    scope.fakeTimersInstalled = false
  }
  if (scope.timezoneCaptured) {
    attempt(() => {
      if (scope.previousTimezone === undefined) delete process.env.TZ
      else process.env.TZ = scope.previousTimezone
    })
  }
  if (scope.host) attempt(() => scope.host?.remove())
  if (scope.sentinel) attempt(() => scope.sentinel?.remove())
  if (errors.length === 0) {
    scope.cleaned = true
    if (scope.activeScopesAdded) activeScopes.delete(scope)
  }
  return errors
}

async function withStatisticsScope<T>(action: (scope: StatisticsScope) => Promise<T>): Promise<T> {
  const scope = makeScope()
  let result!: T
  let actionFailed = false
  let actionError: unknown
  try {
    result = await action(scope)
  } catch (error) {
    actionFailed = true
    actionError = error
  }
  const cleanupErrors = await cleanupScope(scope)
  if (actionFailed) {
    if (cleanupErrors.length > 0) {
      throw new Error(errorText(actionError) + '\nStatisticsView cleanup errors: ' + cleanupErrors.join('; '))
    }
    throw actionError
  }
  if (cleanupErrors.length > 0) {
    throw new Error('StatisticsView fixture cleanup errors: ' + cleanupErrors.join('; '))
  }
  return result
}

afterEach(async () => {
  const errors: string[] = []
  for (const scope of [...activeScopes]) errors.push(...await cleanupScope(scope))
  expect(errors, errors.join('\n')).toHaveLength(0)
})

describe('StatisticsView public local exit preparation', () => {
  it('waits for the accepted trusted initialization write and does not wait for later read-only usage sync', async () => {
    await withStatisticsScope(async (scope) => {
      const original = makeProfile()
      const initialRead = makeDeferred(scope, { ok: true, user: original })
      const usageRead = makeDeferred(scope, { ok: true, user: original })
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, {
        initialProfile: original,
        userReads: [() => initialRead.promise, () => usageRead.promise],
        userSaves: [() => saveGate.promise],
      })
      await waitFor(scope, () => scope.userReadCount === 1, 'initial trusted profile read')

      const api = requireApi(scope)
      const preparing = observe(scope, api.prepareExit('stats-initialization'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      expect(scope.saveAttempts).toHaveLength(0)

      initialRead.resolve({ ok: true, user: original })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'single accepted check-in save')
      expect(scope.saveAttempts[0]).toEqual({
        ...original,
        checkInDays: ['2026-10-10', TODAY],
      })
      expect(preparing.state.settled).toBe(false)
      expect(scope.unexpectedJsonWrites).toHaveLength(0)
      expect(scope.unexpectedDirectories).toHaveLength(0)

      saveGate.resolve({ ok: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      await waitFor(scope, () => scope.userReadCount === 2, 'read-only usage profile sync')
      expect(usageRead.settled).toBe(false)
      expect(scope.saveAttempts).toHaveLength(1)
      expect(scope.persistedProfile).toEqual({ ...original, checkInDays: ['2026-10-10', TODAY] })
    })
  })

  it('reports real save failures and untrusted reads without retry, while preserving explicit missing-profile initialization', async () => {
    for (const mode of ['false', 'rejected'] as const) {
      await withStatisticsScope(async (scope) => {
        const original = makeProfile('保存失败用户-' + mode)
        const saveGate = makeDeferred(scope, { ok: false })
        await mountStatistics(scope, {
          initialProfile: original,
          userSaves: [() => saveGate.promise],
        })
        await waitFor(scope, () => scope.saveAttempts.length === 1, 'pending profile save ' + mode)
        const preparing = observe(scope, requireApi(scope).prepareExit('stats-save-' + mode))
        await drainMicrotasks(scope)
        expect(preparing.state.settled).toBe(false)
        if (mode === 'false') saveGate.resolve({ ok: false })
        else saveGate.reject(new Error('Synthetic SQLite write rejection'))
        await expect(preparing.promise).resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
        await drainMicrotasks(scope)
        expect(scope.saveAttempts).toHaveLength(1)
        expect(scope.persistedProfile).toBeNull()
        expect(scope.unexpectedJsonWrites).toHaveLength(0)
      })
    }

    await withStatisticsScope(async (scope) => {
      await mountStatistics(scope, {
        userReads: [async () => ({ ok: false, code: 'SYNTHETIC_READ_FAILED' })],
      })
      await drainMicrotasks(scope)
      expect(scope.saveAttempts).toHaveLength(0)
      await expect(requireApi(scope).prepareExit('stats-untrusted-read'))
        .resolves.toEqual({ ok: false, code: 'PROFILE_READ_UNTRUSTED' })
      expect(scope.saveAttempts).toHaveLength(0)
    })

    await withStatisticsScope(async (scope) => {
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, {
        userReads: [async () => ({ ok: false, code: 'USER_NOT_FOUND' })],
        userSaves: [() => saveGate.promise],
      })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'explicit missing-profile initialization save')
      expect(scope.saveAttempts[0]).toEqual({
        name: '',
        joinDate: FIXED_TIME,
        loginHistory: [],
        checkInDays: [TODAY],
        totalUsageTime: 0,
      })
      const preparing = observe(scope, requireApi(scope).prepareExit('stats-not-found-profile'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      saveGate.resolve({ ok: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      expect(scope.saveAttempts).toHaveLength(1)
    })
  })

  it('cancels only the old pending preparation and lets a fresh ID capture the same accepted write', async () => {
    await withStatisticsScope(async (scope) => {
      const original = makeProfile('取消后继续用户')
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, { initialProfile: original, userSaves: [() => saveGate.promise] })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'accepted profile write')
      const api = requireApi(scope)
      const beforeAbortSession = sessionText(scope)
      const oldPrepare = observe(scope, api.prepareExit('stats-old-lease'))
      await drainMicrotasks(scope)
      expect(oldPrepare.state.settled).toBe(false)
      expect(api.abortExit('stats-old-lease')).toEqual({ ok: true })
      expect(sessionText(scope)).toBe(beforeAbortSession)

      const newPrepare = observe(scope, api.prepareExit('stats-fresh-lease'))
      await drainMicrotasks(scope)
      expect(newPrepare.state.settled).toBe(false)
      expect(scope.saveAttempts).toHaveLength(1)
      saveGate.resolve({ ok: true })

      await expect(oldPrepare.promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      await expect(newPrepare.promise).resolves.toEqual({ ok: true })
      expect(scope.saveAttempts).toHaveLength(1)
      expect(scope.persistedProfile).toEqual({ ...original, checkInDays: ['2026-10-10', TODAY] })
      expect(scope.persistedProfile?.loginHistory).toEqual(original.loginHistory)
      expect(scope.persistedProfile?.totalUsageTime).toBe(original.totalUsageTime)
    })
  })

  it('rejects commit before readiness, then ends only this participant and preserves its external timer', async () => {
    await withStatisticsScope(async (scope) => {
      addFocusedSentinel(scope)
      const original = makeProfile('提交用户')
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, { initialProfile: original, userSaves: [() => saveGate.promise] })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'pending startup write')
      const api = requireApi(scope)
      const preparing = observe(scope, api.prepareExit('stats-commit'))
      await drainMicrotasks(scope)
      await expect(api.commitExit('stats-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })

      saveGate.resolve({ ok: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      await waitFor(scope, () => scope.userReadCount >= 3, 'owned session-duration read and timer startup')
      expect(vi.getTimerCount()).toBe(1)
      let externalTicks = 0
      const externalInterval = globalThis.setInterval(() => { externalTicks += 1 }, 1000)
      scope.timerCleanups.push(() => globalThis.clearInterval(externalInterval))
      const readCountAtCommit = scope.userReadCount

      const firstCommit = trackPromise(scope, api.commitExit('stats-commit'))
      const sameCommit = trackPromise(scope, api.commitExit('stats-commit'))
      expect(sameCommit).toBe(firstCommit)
      await expect(firstCommit).resolves.toEqual({ ok: true })
      await expect(api.prepareExit('stats-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      expect(api.abortExit('stats-commit')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(scope.host?.childElementCount).toBeGreaterThan(0)

      const blockedSave = trackPromise(scope, api.saveUserProfile())
      await blockedSave
      expect(scope.saveAttempts).toHaveLength(1)
      expect(scope.persistedProfile?.checkInDays).toEqual(['2026-10-10', TODAY])
      await vi.advanceTimersByTimeAsync(1000)
      await drainMicrotasks(scope)
      expect(externalTicks).toBe(1)
      expect(scope.userReadCount).toBe(readCountAtCommit)
      expect(scope.saveAttempts).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(1)
      expect(document.activeElement).toBe(scope.sentinel)
    })
  })

  it('validates IDs and isolates shared, busy, stale, and aborted lease operations', async () => {
    await withStatisticsScope(async (scope) => {
      const initialRead = makeDeferred(scope, { ok: true, user: makeProfile() })
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, {
        userReads: [() => initialRead.promise],
        userSaves: [() => saveGate.promise],
      })
      await waitFor(scope, () => scope.userReadCount === 1, 'pending read for exit ID matrix')
      const api = requireApi(scope)
      await expect(api.prepareExit('')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(api.prepareExit(' padded')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(api.prepareExit('padded ')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(api.prepareExit('x'.repeat(129))).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(api.abortExit('unknown')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.commitExit('unknown')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

      const validId = 'x'.repeat(128)
      const firstPrepare = trackPromise(scope, api.prepareExit(validId))
      const samePrepare = trackPromise(scope, api.prepareExit(validId))
      expect(samePrepare).toBe(firstPrepare)
      await expect(api.prepareExit('different-id')).resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(api.abortExit('different-id')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.commitExit('different-id')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

      initialRead.resolve({ ok: true, user: makeProfile() })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'single accepted write for valid maximum ID')
      saveGate.resolve({ ok: true })
      await expect(firstPrepare).resolves.toEqual({ ok: true })
      expect(trackPromise(scope, api.prepareExit(validId))).toBe(firstPrepare)
      expect(api.abortExit(validId)).toEqual({ ok: true })
      expect(api.abortExit(validId)).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.commitExit(validId)).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.prepareExit(validId)).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(scope.saveAttempts).toHaveLength(1)
    })
  })

  it('keeps pending reads inert after unmount and lets only an already accepted write finish', async () => {
    await withStatisticsScope(async (scope) => {
      addFocusedSentinel(scope)
      const readGate = makeDeferred(scope, { ok: true, user: makeProfile() })
      await mountStatistics(scope, { userReads: [() => readGate.promise] })
      await waitFor(scope, () => scope.userReadCount === 1, 'pending initial read before unmount')
      const readPrepare = observe(scope, requireApi(scope).prepareExit('stats-unmount-read'))
      await drainMicrotasks(scope)
      expect(readPrepare.state.settled).toBe(false)
      unmountApp(scope)
      expect(scope.host?.innerHTML).toBe('')
      readGate.resolve({ ok: true, user: makeProfile() })
      await drainMicrotasks(scope)
      expect(readPrepare.state.value?.ok).toBe(false)
      expect(scope.saveAttempts).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(document.activeElement).toBe(scope.sentinel)
    })

    await withStatisticsScope(async (scope) => {
      addFocusedSentinel(scope)
      const original = makeProfile('卸载写入用户')
      const saveGate = makeDeferred(scope, { ok: false })
      await mountStatistics(scope, { initialProfile: original, userSaves: [() => saveGate.promise] })
      await waitFor(scope, () => scope.saveAttempts.length === 1, 'accepted write before unmount')
      const preparing = observe(scope, requireApi(scope).prepareExit('stats-unmount-write'))
      await drainMicrotasks(scope)
      unmountApp(scope)
      expect(scope.host?.innerHTML).toBe('')
      saveGate.resolve({ ok: true })
      await drainMicrotasks(scope)
      expect(preparing.state.value?.ok).toBe(false)
      expect(scope.saveAttempts).toHaveLength(1)
      expect(scope.persistedProfile).toEqual({ ...original, checkInDays: ['2026-10-10', TODAY] })
      expect(scope.userReadCount).toBe(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(document.activeElement).toBe(scope.sentinel)
    })
  })
})
