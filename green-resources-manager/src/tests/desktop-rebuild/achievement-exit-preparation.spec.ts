import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App, ComponentPublicInstance } from 'vue'

const FIXED_TIME = '2026-10-11T12:34:56.000Z'
const ACHIEVEMENT_FILE = 'SaveData/Settings/achievements.json'
const SETTINGS_DIRECTORY = 'SaveData/Settings'

interface ExitResult {
  ok: boolean
  code?: string
}

interface ExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

interface AchievementPageApi extends ExitApi {
  refreshAchievements(): Promise<void>
}

interface AchievementState {
  unlockedAchievements: Record<string, boolean>
  lastCheckTime: string
}

interface AchievementDocument {
  achievements: AchievementState
  timestamp: string
  version: string
}

interface SyntheticResource {
  id: string
}

interface PageDataResponse {
  ok: boolean
  data?: SyntheticResource[]
}

interface WriteResponse {
  success: boolean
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

interface WriteAttempt {
  path: string
  payload: AchievementDocument
}

interface AchievementOptions {
  initialImageRead?: () => Promise<PageDataResponse>
  writes?: Array<() => Promise<WriteResponse>>
}

interface AchievementScope {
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
  pageApi?: AchievementPageApi
  nextTick?: () => Promise<void>
  restoreActions: Array<() => void>
  deferredReleases: Array<() => void>
  timerCleanups: Array<() => void>
  promiseStates: Array<PromiseState<unknown>>
  initialDocument: AchievementDocument
  persistedDocument: AchievementDocument
  sqliteRequests: string[]
  readPaths: string[]
  ensuredDirectories: string[]
  writeAttempts: WriteAttempt[]
  notifications: unknown[]
  playCallCount: () => number
  activeScopesAdded: boolean
}

const activeScopes = new Set<AchievementScope>()

function makeInitialDocument(): AchievementDocument {
  return {
    achievements: {
      unlockedAchievements: {
        first_login: true,
        nocturne: true,
        fixture_unregistered_achievement: true,
      },
      lastCheckTime: '2026-10-10T00:00:00.000Z',
    },
    timestamp: '2026-10-10T00:00:00.000Z',
    version: '0.0.0',
  }
}

function makeExpectedSavedDocument(): AchievementDocument {
  return {
    achievements: {
      unlockedAchievements: {
        first_login: true,
        nocturne: true,
        fixture_unregistered_achievement: true,
        image_collector_50: true,
        image_collector_100: false,
        image_collector_500: false,
        image_collector_1000: false,
        game_collector_50: false,
        game_collector_100: false,
        game_collector_500: false,
        game_collector_1000: false,
        video_collector_50: false,
        video_collector_100: false,
        video_collector_500: false,
        video_collector_1000: false,
        game_time_1: false,
        game_time_10: false,
        game_time_20: false,
        game_time_50: false,
        game_time_100: false,
        game_time_500: false,
        game_time_1000: false,
        serect_click: false,
        flash_game_collector: false,
      },
      lastCheckTime: FIXED_TIME,
    },
    timestamp: FIXED_TIME,
    version: '0.0.0',
  }
}

function copyDocument(document: AchievementDocument): AchievementDocument {
  return {
    achievements: {
      unlockedAchievements: { ...document.achievements.unlockedAchievements },
      lastCheckTime: document.achievements.lastCheckTime,
    },
    timestamp: document.timestamp,
    version: document.version,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function copyDocumentFromUnknown(value: unknown): AchievementDocument {
  if (!isPlainRecord(value)) throw new Error('SaveManager sent a non-record synthetic achievement document')
  const achievements = value.achievements
  if (!isPlainRecord(achievements)) throw new Error('SaveManager sent a malformed synthetic achievement state')
  const unlocked = achievements.unlockedAchievements
  if (!isPlainRecord(unlocked)) throw new Error('SaveManager did not serialize the achievement Map to a JSON record')
  const unlockedAchievements: Record<string, boolean> = {}
  for (const [id, state] of Object.entries(unlocked)) {
    if (typeof state !== 'boolean') throw new Error('SaveManager sent a non-boolean achievement state')
    unlockedAchievements[id] = state
  }
  if (typeof achievements.lastCheckTime !== 'string'
    || typeof value.timestamp !== 'string'
    || typeof value.version !== 'string') {
    throw new Error('SaveManager sent incomplete synthetic achievement metadata')
  }
  return {
    achievements: { unlockedAchievements, lastCheckTime: achievements.lastCheckTime },
    timestamp: value.timestamp,
    version: value.version,
  }
}

function makeImages(): SyntheticResource[] {
  return Array.from({ length: 50 }, (_, index) => ({ id: 'synthetic-image-' + (index + 1) }))
}

function imageResponse(images: SyntheticResource[] = makeImages()): PageDataResponse {
  return { ok: true, data: images }
}

function makeScope(): AchievementScope {
  const initialDocument = makeInitialDocument()
  const scope: AchievementScope = {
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
    initialDocument: copyDocument(initialDocument),
    persistedDocument: copyDocument(initialDocument),
    sqliteRequests: [],
    readPaths: [],
    ensuredDirectories: [],
    writeAttempts: [],
    notifications: [],
    playCallCount: () => 0,
    activeScopesAdded: false,
  }
  activeScopes.add(scope)
  scope.activeScopesAdded = true
  return scope
}

function makeDeferred<T>(scope: AchievementScope, cleanupValue: T): Deferred<T> {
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

function trackPromise<T>(scope: AchievementScope, promise: Promise<T>): Promise<T> {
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

function observe<T>(scope: AchievementScope, promise: Promise<T>): Observed<T> {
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

async function drainMicrotasks(scope: AchievementScope): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await Promise.resolve()
    if (scope.nextTick) await scope.nextTick()
  }
}

async function waitFor(scope: AchievementScope, condition: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    if (condition()) return
    await Promise.resolve()
    if (scope.nextTick) await scope.nextTick()
  }
  throw new Error('Timed out while waiting for owned AchievementView condition: ' + label)
}

function isAchievementPageApi(value: unknown): value is AchievementPageApi {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value && typeof value.prepareExit === 'function'
    && 'abortExit' in value && typeof value.abortExit === 'function'
    && 'commitExit' in value && typeof value.commitExit === 'function'
    && 'refreshAchievements' in value && typeof value.refreshAchievements === 'function'
}

function requireApi(scope: AchievementScope): AchievementPageApi {
  if (!scope.pageApi) throw new Error('Expected the real AchievementView public parent-ref API')
  return scope.pageApi
}

function notificationIds(scope: AchievementScope): Array<string | null> {
  return scope.notifications.map((notification) => {
    if (typeof notification !== 'object' || notification === null || !('id' in notification)) return null
    return typeof notification.id === 'string' ? notification.id : null
  })
}

function installOwnedClock(scope: AchievementScope): void {
  if (vi.isFakeTimers()) throw new Error('Cannot replace an ambient fake-clock owner')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  scope.fakeTimersInstalled = true
  vi.setSystemTime(new Date(FIXED_TIME))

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

async function mountAchievement(scope: AchievementScope, options: AchievementOptions = {}): Promise<void> {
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
  const [vue, page, funUi, locales, notificationModule] = await Promise.all([
    import('vue'),
    import('../../pages/user/AchievementView.vue'),
    import('../../fun-ui'),
    import('../../locales'),
    import('../../utils/NotificationService.ts'),
  ])
  scope.nextTick = vue.nextTick
  scope.previousLanguage = locales.getCurrentLanguage()
  scope.restoreLanguage = locales.setLanguage
  scope.localeTouched = true
  locales.setLanguage('zh-CN')

  const initialImageRead = options.initialImageRead ?? (async () => imageResponse())
  const writes = options.writes ?? []
  const api = {
    async sqliteGetPageData(pageId: string): Promise<PageDataResponse> {
      scope.sqliteRequests.push(pageId)
      if (pageId === 'images') return await initialImageRead()
      if (pageId === 'games' || pageId === 'videos' || pageId === 'anime-series') {
        return imageResponse([])
      }
      throw new Error('Unexpected synthetic AchievementView page read: ' + pageId)
    },
    async readJsonFile(path: string): Promise<{ success: boolean; data?: unknown }> {
      scope.readPaths.push(path)
      if (path !== ACHIEVEMENT_FILE) throw new Error('Unexpected synthetic achievement file read: ' + path)
      return { success: true, data: copyDocument(scope.persistedDocument) }
    },
    async writeJsonFile(path: string, payload: unknown): Promise<WriteResponse> {
      if (path !== ACHIEVEMENT_FILE) throw new Error('Unexpected synthetic achievement file write: ' + path)
      const snapshot = copyDocumentFromUnknown(payload)
      scope.writeAttempts.push({ path, payload: snapshot })
      const write = writes[scope.writeAttempts.length - 1]
      const result = write ? await write() : { success: true }
      if (result.success) scope.persistedDocument = copyDocument(snapshot)
      return result
    },
    async ensureDirectory(path: string): Promise<{ success: boolean }> {
      scope.ensuredDirectories.push(path)
      if (path !== SETTINGS_DIRECTORY) throw new Error('Unexpected synthetic directory: ' + path)
      return { success: true }
    },
  }
  const strictApi = new Proxy(api, {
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

  const notificationSpy = vi.spyOn(notificationModule.default, 'achievement')
  notificationSpy.mockImplementation((achievement: unknown) => {
    scope.notifications.push(achievement)
  })
  scope.restoreActions.push(() => notificationSpy.mockRestore())
  const cues = await import('../../utils/interfaceCues')
  const playSpy = vi.spyOn(cues, 'playInterfaceCue').mockImplementation(() => {})
  scope.playCallCount = () => playSpy.mock.calls.length
  scope.restoreActions.push(() => playSpy.mockRestore())

  const TestParent = vue.defineComponent({
    name: 'AchievementExitPreparationTestParent',
    setup() {
      return () => vue.h(page.default, {
        ref: (instance: Element | ComponentPublicInstance | null) => {
          if (instance === null) {
            scope.pageApi = undefined
            return
          }
          if (!isAchievementPageApi(instance)) {
            throw new Error('Expected the real AchievementView public exit API through its parent ref')
          }
          scope.pageApi = instance
        },
      })
    },
  })
  const host = document.createElement('div')
  host.dataset.achievementExitPreparationHost = 'true'
  scope.host = host
  document.body.append(host)
  const app = vue.createApp(TestParent)
  scope.app = app
  app.use(funUi.default)
  app.use(locales.default)
  scope.mountAttempted = true
  app.mount(host)
}

function addFocusedSentinel(scope: AchievementScope): void {
  const sentinel = document.createElement('button')
  sentinel.type = 'button'
  sentinel.dataset.achievementExitSentinel = 'true'
  sentinel.textContent = 'external-sentinel-preserve'
  document.body.append(sentinel)
  sentinel.focus()
  scope.sentinel = sentinel
}

function unmountApp(scope: AchievementScope): void {
  if (!scope.app || !scope.mountAttempted || scope.appUnmounted) return
  scope.app.unmount()
  scope.appUnmounted = true
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.name + ': ' + error.message : String(error)
}

async function cleanupScope(scope: AchievementScope): Promise<string[]> {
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
    if (!state.settled) errors.push('An observed public AchievementView promise was not drained')
    else if (!state.fulfilled) errors.push('An observed public AchievementView promise rejected: ' + errorText(state.rejection))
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

async function withAchievementScope<T>(action: (scope: AchievementScope) => Promise<T>): Promise<T> {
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
      throw new Error(errorText(actionError) + '\nAchievementView cleanup errors: ' + cleanupErrors.join('; '))
    }
    throw actionError
  }
  if (cleanupErrors.length > 0) {
    throw new Error('AchievementView fixture cleanup errors: ' + cleanupErrors.join('; '))
  }
  return result
}

afterEach(async () => {
  const errors: string[] = []
  for (const scope of [...activeScopes]) errors.push(...await cleanupScope(scope))
  expect(errors, errors.join('\n')).toHaveLength(0)
})

describe('AchievementView public local exit preparation', () => {
  it('waits for accepted initialization and the full real Map save acknowledgement before readiness or effects', async () => {
    await withAchievementScope(async (scope) => {
      const imageRead = makeDeferred(scope, imageResponse())
      const writeGate = makeDeferred(scope, { success: false })
      await mountAchievement(scope, {
        initialImageRead: () => imageRead.promise,
        writes: [() => writeGate.promise],
      })
      await waitFor(scope, () => scope.sqliteRequests.includes('images'), 'initial image read')
      const preparing = observe(scope, requireApi(scope).prepareExit('achievement-initialization'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      expect(scope.writeAttempts).toHaveLength(0)

      imageRead.resolve(imageResponse())
      await waitFor(scope, () => scope.writeAttempts.length === 1, 'full achievement Map write')
      expect(preparing.state.settled).toBe(false)
      expect(scope.notifications).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      expect(scope.writeAttempts[0]).toEqual({ path: ACHIEVEMENT_FILE, payload: makeExpectedSavedDocument() })
      expect(scope.ensuredDirectories).toEqual([SETTINGS_DIRECTORY])

      writeGate.resolve({ success: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      expect(scope.persistedDocument).toEqual(makeExpectedSavedDocument())
      expect(scope.writeAttempts).toHaveLength(1)
      expect(scope.notifications).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(0)
      expect(notificationIds(scope)).toEqual(['image_collector_50'])
      expect(scope.playCallCount()).toBe(1)
    })
  })

  it('maps false and rejected real writes to failure without retry or achievement effects', async () => {
    for (const mode of ['false', 'rejected'] as const) {
      await withAchievementScope(async (scope) => {
        const writeGate = makeDeferred(scope, { success: false })
        await mountAchievement(scope, { writes: [() => writeGate.promise] })
        await waitFor(scope, () => scope.writeAttempts.length === 1, 'pending achievement write ' + mode)
        const preparing = observe(scope, requireApi(scope).prepareExit('achievement-save-' + mode))
        await drainMicrotasks(scope)
        expect(preparing.state.settled).toBe(false)
        if (mode === 'false') writeGate.resolve({ success: false })
        else writeGate.reject(new Error('Synthetic achievement JSON write rejection'))
        await expect(preparing.promise).resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
        await drainMicrotasks(scope)
        expect(scope.writeAttempts).toHaveLength(1)
        expect(scope.persistedDocument).toEqual(scope.initialDocument)
        expect(scope.notifications).toHaveLength(0)
        expect(scope.playCallCount()).toBe(0)
      })
    }
  })

  it('cancels the old pending preparation while a fresh ID shares the same accepted Map write', async () => {
    await withAchievementScope(async (scope) => {
      const writeGate = makeDeferred(scope, { success: false })
      await mountAchievement(scope, { writes: [() => writeGate.promise] })
      await waitFor(scope, () => scope.writeAttempts.length === 1, 'accepted achievement write')
      const api = requireApi(scope)
      const oldPrepare = observe(scope, api.prepareExit('achievement-old-lease'))
      await drainMicrotasks(scope)
      expect(oldPrepare.state.settled).toBe(false)
      expect(api.abortExit('achievement-old-lease')).toEqual({ ok: true })
      const newPrepare = observe(scope, api.prepareExit('achievement-fresh-lease'))
      await drainMicrotasks(scope)
      expect(newPrepare.state.settled).toBe(false)
      expect(scope.writeAttempts).toHaveLength(1)

      writeGate.resolve({ success: true })
      await expect(oldPrepare.promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      await expect(newPrepare.promise).resolves.toEqual({ ok: true })
      expect(scope.persistedDocument).toEqual(makeExpectedSavedDocument())
      expect(scope.writeAttempts).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(0)
      expect(notificationIds(scope)).toEqual(['image_collector_50'])
      expect(scope.playCallCount()).toBe(1)
    })
  })

  it('rejects commit before readiness and commit cancels this instance notification timeout only', async () => {
    await withAchievementScope(async (scope) => {
      addFocusedSentinel(scope)
      const writeGate = makeDeferred(scope, { success: false })
      await mountAchievement(scope, { writes: [() => writeGate.promise] })
      await waitFor(scope, () => scope.writeAttempts.length === 1, 'pending write before achievement commit')
      const api = requireApi(scope)
      const preparing = observe(scope, api.prepareExit('achievement-commit'))
      await drainMicrotasks(scope)
      await expect(api.commitExit('achievement-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
      writeGate.resolve({ success: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      expect(scope.notifications).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      expect(vi.getTimerCount()).toBe(1)

      let externalTicks = 0
      const externalInterval = globalThis.setInterval(() => { externalTicks += 1 }, 1000)
      scope.timerCleanups.push(() => globalThis.clearInterval(externalInterval))
      const requestCountAtCommit = scope.sqliteRequests.length
      const writeCountAtCommit = scope.writeAttempts.length
      const firstCommit = trackPromise(scope, api.commitExit('achievement-commit'))
      const sameCommit = trackPromise(scope, api.commitExit('achievement-commit'))
      expect(sameCommit).toBe(firstCommit)
      await expect(firstCommit).resolves.toEqual({ ok: true })
      await expect(api.prepareExit('achievement-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_PARTICIPANT_ENDED' })
      expect(api.abortExit('achievement-commit')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await trackPromise(scope, api.refreshAchievements())
      expect(scope.sqliteRequests).toHaveLength(requestCountAtCommit)
      expect(scope.writeAttempts).toHaveLength(writeCountAtCommit)
      expect(scope.host?.childElementCount).toBeGreaterThan(0)

      await vi.advanceTimersByTimeAsync(2000)
      await drainMicrotasks(scope)
      expect(externalTicks).toBe(2)
      expect(notificationIds(scope)).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      expect(vi.getTimerCount()).toBe(1)
      expect(document.activeElement).toBe(scope.sentinel)
    })
  })

  it('validates IDs, shares a live prepare, rejects competing owners, and gates public refresh admission', async () => {
    await withAchievementScope(async (scope) => {
      const imageRead = makeDeferred(scope, imageResponse())
      const writeGate = makeDeferred(scope, { success: false })
      await mountAchievement(scope, {
        initialImageRead: () => imageRead.promise,
        writes: [() => writeGate.promise],
      })
      await waitFor(scope, () => scope.sqliteRequests.includes('images'), 'pending image read for ID matrix')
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

      imageRead.resolve(imageResponse())
      await waitFor(scope, () => scope.writeAttempts.length === 1, 'single accepted Map write for maximum ID')
      writeGate.resolve({ success: true })
      await expect(firstPrepare).resolves.toEqual({ ok: true })
      expect(trackPromise(scope, api.prepareExit(validId))).toBe(firstPrepare)
      const requestCount = scope.sqliteRequests.length
      const readCount = scope.readPaths.length
      const directoryCount = scope.ensuredDirectories.length
      const writeCount = scope.writeAttempts.length
      await trackPromise(scope, api.refreshAchievements())
      expect(scope.sqliteRequests).toHaveLength(requestCount)
      expect(scope.readPaths).toHaveLength(readCount)
      expect(scope.ensuredDirectories).toHaveLength(directoryCount)
      expect(scope.writeAttempts).toHaveLength(writeCount)
      expect(api.abortExit(validId)).toEqual({ ok: true })
      expect(api.abortExit(validId)).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.commitExit(validId)).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(api.prepareExit(validId)).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(scope.writeAttempts).toHaveLength(1)
    })
  })

  it('cancels pending initialization after unmount but preserves an already submitted write without late effects', async () => {
    await withAchievementScope(async (scope) => {
      addFocusedSentinel(scope)
      const imageRead = makeDeferred(scope, imageResponse())
      await mountAchievement(scope, { initialImageRead: () => imageRead.promise })
      await waitFor(scope, () => scope.sqliteRequests.includes('images'), 'pending image read before unmount')
      const preparing = observe(scope, requireApi(scope).prepareExit('achievement-unmount-read'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      unmountApp(scope)
      expect(scope.host?.innerHTML).toBe('')
      imageRead.resolve(imageResponse())
      await drainMicrotasks(scope)
      await vi.advanceTimersByTimeAsync(2000)
      expect(preparing.state.value?.ok).toBe(false)
      expect(scope.writeAttempts).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(scope.notifications).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      expect(document.activeElement).toBe(scope.sentinel)
    })

    await withAchievementScope(async (scope) => {
      addFocusedSentinel(scope)
      const writeGate = makeDeferred(scope, { success: false })
      await mountAchievement(scope, { writes: [() => writeGate.promise] })
      await waitFor(scope, () => scope.writeAttempts.length === 1, 'accepted achievement write before unmount')
      const preparing = observe(scope, requireApi(scope).prepareExit('achievement-unmount-write'))
      await drainMicrotasks(scope)
      unmountApp(scope)
      expect(scope.host?.innerHTML).toBe('')
      writeGate.resolve({ success: true })
      await drainMicrotasks(scope)
      await vi.advanceTimersByTimeAsync(2000)
      expect(preparing.state.value?.ok).toBe(false)
      expect(scope.writeAttempts).toHaveLength(1)
      expect(scope.persistedDocument).toEqual(makeExpectedSavedDocument())
      expect(vi.getTimerCount()).toBe(0)
      expect(scope.notifications).toHaveLength(0)
      expect(scope.playCallCount()).toBe(0)
      expect(document.activeElement).toBe(scope.sentinel)
    })
  })
})
