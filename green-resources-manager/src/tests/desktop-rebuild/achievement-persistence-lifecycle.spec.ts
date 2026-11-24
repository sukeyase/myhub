import { afterEach, describe, expect, it, vi } from 'vitest'

const ACHIEVEMENT_FILE = 'SaveData/Settings/achievements.json'
const SETTINGS_DIRECTORY = 'SaveData/Settings'
const FIXED_TIME = '2026-10-10T06:00:00.000Z'

type WriteMode = 'pending' | 'false' | 'reject' | 'success'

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

interface AchievementStateDocument {
  unlockedAchievements: Record<string, boolean>
  lastCheckTime: string
}

interface AchievementDocument {
  achievements: AchievementStateDocument
  timestamp: string
  version: string
}

interface FileWriteAttempt {
  path: string
  payload: unknown
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  release(): void
  readonly settled: boolean
}

interface ControlledFixture {
  readonly initialDocument: AchievementDocument
  readonly imageRead: Deferred<PageDataResponse>
  readonly pendingWrite: Deferred<WriteResponse>
  readonly sqliteRequests: string[]
  readonly readPaths: string[]
  readonly writeAttempts: FileWriteAttempt[]
  readonly ensuredDirectories: string[]
  getPersistedDocument(): AchievementDocument
}

interface ScopeOptions {
  writeMode: WriteMode
  holdImageRead?: boolean
  externalSentinel?: boolean
}

interface LifecycleScope {
  previousElectronApiDescriptor: PropertyDescriptor | undefined
  previousAppLanguage: string | null
  previousHtmlLanguage: string | null
  previousTimezone: string | undefined
  environmentCaptured: boolean
  fakeTimersInstalled: boolean
  mountAttempted: boolean
  appUnmounted: boolean
  cleaned: boolean
  host: HTMLDivElement | undefined
  sentinel: HTMLButtonElement | undefined
  unmountApp: (() => void) | undefined
  nextTick: (() => Promise<void>) | undefined
  clearFakeTimeout: ((handle?: number) => void) | undefined
  playCallCount: (() => number) | undefined
  notifications: unknown[]
  ownedTimeoutHandles: Set<number>
  deferredReleases: Array<() => void>
  spyRestorers: Array<() => void>
  fixture: ControlledFixture | undefined
}

const activeScopes = new Set<LifecycleScope>()

function makeInitialDocument(): AchievementDocument {
  return {
    achievements: {
      unlockedAchievements: {
        first_login: true,
        nocturne: true,
        fixture_unregistered_achievement: true,
      },
      lastCheckTime: '2026-10-09T00:00:00.000Z',
    },
    timestamp: '2026-10-09T00:00:00.000Z',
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAchievementDocument(value: unknown): value is AchievementDocument {
  if (!isRecord(value)) return false
  const achievements = value.achievements
  if (!isRecord(achievements)) return false
  const unlockedAchievements = achievements.unlockedAchievements
  if (!isRecord(unlockedAchievements)) return false
  if (!Object.values(unlockedAchievements).every((unlocked) => typeof unlocked === 'boolean')) {
    return false
  }
  return typeof achievements.lastCheckTime === 'string'
    && typeof value.timestamp === 'string'
    && typeof value.version === 'string'
}

function copyDocumentFromUnknown(value: unknown): AchievementDocument {
  if (!isAchievementDocument(value)) {
    throw new Error('SaveManager sent a malformed synthetic achievement document')
  }
  return copyDocument(value)
}

function makeImages(): SyntheticResource[] {
  return Array.from({ length: 50 }, (_, index) => ({
    id: 'synthetic-image-' + (index + 1),
  }))
}

function pageResponse(images: SyntheticResource[]): PageDataResponse {
  return { ok: true, data: images }
}

function createDeferred<T>(fallback: T): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })

  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }

  return {
    promise,
    resolve,
    release: () => resolve(fallback),
    get settled() {
      return settled
    },
  }
}

function makeScope(): LifecycleScope {
  return {
    previousElectronApiDescriptor: undefined,
    previousAppLanguage: null,
    previousHtmlLanguage: null,
    previousTimezone: undefined,
    environmentCaptured: false,
    fakeTimersInstalled: false,
    mountAttempted: false,
    appUnmounted: false,
    cleaned: false,
    host: undefined,
    sentinel: undefined,
    unmountApp: undefined,
    nextTick: undefined,
    clearFakeTimeout: undefined,
    playCallCount: undefined,
    notifications: [],
    ownedTimeoutHandles: new Set<number>(),
    deferredReleases: [],
    spyRestorers: [],
    fixture: undefined,
  }
}

function installControlledFixture(
  scope: LifecycleScope,
  options: ScopeOptions,
): ControlledFixture {
  let persistedDocument = makeInitialDocument()
  const imageRead = createDeferred<PageDataResponse>(pageResponse(makeImages()))
  const pendingWrite = createDeferred<WriteResponse>({ success: false })
  const sqliteRequests: string[] = []
  const readPaths: string[] = []
  const writeAttempts: FileWriteAttempt[] = []
  const ensuredDirectories: string[] = []

  scope.deferredReleases.push(() => imageRead.release())
  scope.deferredReleases.push(() => pendingWrite.release())

  const fixture: ControlledFixture = {
    initialDocument: copyDocument(persistedDocument),
    imageRead,
    pendingWrite,
    sqliteRequests,
    readPaths,
    writeAttempts,
    ensuredDirectories,
    getPersistedDocument: () => copyDocument(persistedDocument),
  }

  const api = {
    async sqliteGetPageData(pageId: string): Promise<PageDataResponse> {
      sqliteRequests.push(pageId)
      if (pageId === 'images') {
        return options.holdImageRead ? imageRead.promise : pageResponse(makeImages())
      }
      if (pageId === 'games' || pageId === 'videos' || pageId === 'anime-series') {
        return pageResponse([])
      }
      throw new Error('Unexpected synthetic SQLite page: ' + pageId)
    },
    async readJsonFile(path: string): Promise<{ success: boolean; data?: unknown }> {
      readPaths.push(path)
      if (path !== ACHIEVEMENT_FILE) {
        throw new Error('Unexpected synthetic file read: ' + path)
      }
      return { success: true, data: copyDocument(persistedDocument) }
    },
    async achievementUpdateStates(updates: Record<string, boolean>): Promise<{ ok: boolean }> {
      const next: AchievementDocument = {
        ...copyDocument(persistedDocument),
        achievements: {
          ...persistedDocument.achievements,
          unlockedAchievements: { ...persistedDocument.achievements.unlockedAchievements },
          lastCheckTime: FIXED_TIME,
        },
        timestamp: FIXED_TIME,
      }
      for (const [id, unlocked] of Object.entries(updates)) {
        if (unlocked === true) next.achievements.unlockedAchievements[id] = true
      }
      writeAttempts.push({ path: ACHIEVEMENT_FILE, payload: next })
      ensuredDirectories.push(SETTINGS_DIRECTORY)
      if (options.writeMode === 'pending') {
        const result = await pendingWrite.promise
        if (result.success) persistedDocument = copyDocument(next)
        return { ok: result.success }
      }
      if (options.writeMode === 'false') return { ok: false }
      if (options.writeMode === 'reject') throw new Error('Synthetic external write rejection')
      persistedDocument = copyDocument(next)
      return { ok: true }
    },
    async writeJsonFile(path: string, payload: unknown): Promise<WriteResponse> {
      writeAttempts.push({ path, payload })
      if (path !== ACHIEVEMENT_FILE) {
        throw new Error('Unexpected synthetic file write: ' + path)
      }
      if (options.writeMode === 'pending') {
        const result = await pendingWrite.promise
        if (result.success) persistedDocument = copyDocumentFromUnknown(payload)
        return result
      }
      if (options.writeMode === 'false') {
        return { success: false }
      }
      if (options.writeMode === 'reject') {
        throw new Error('Synthetic external write rejection')
      }
      persistedDocument = copyDocumentFromUnknown(payload)
      return { success: true }
    },
    async ensureDirectory(path: string): Promise<{ success: boolean }> {
      ensuredDirectories.push(path)
      if (path !== SETTINGS_DIRECTORY) {
        throw new Error('Unexpected synthetic directory: ' + path)
      }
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

  return fixture
}

async function prepareScope(scope: LifecycleScope, options: ScopeOptions): Promise<void> {
  scope.previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  scope.previousAppLanguage = localStorage.getItem('app-language')
  scope.previousHtmlLanguage = document.documentElement.getAttribute('lang')
  scope.previousTimezone = process.env.TZ
  scope.environmentCaptured = true

  process.env.TZ = 'UTC'
  localStorage.setItem('app-language', 'zh-CN')
  document.documentElement.lang = 'zh-CN'

  vi.resetModules()
  vi.useFakeTimers()
  scope.fakeTimersInstalled = true
  vi.setSystemTime(new Date(FIXED_TIME))

  const schedule = window.setTimeout.bind(window)
  scope.clearFakeTimeout = window.clearTimeout.bind(window)
  const timerSpy = vi.spyOn(window, 'setTimeout')
  timerSpy.mockImplementation((handler, timeout) => {
    const handle = schedule(handler, timeout)
    scope.ownedTimeoutHandles.add(handle)
    return handle
  })
  scope.spyRestorers.push(() => timerSpy.mockRestore())

  const fixture = installControlledFixture(scope, options)
  scope.fixture = fixture

  const [vue, page, funUi, locales, notificationModule] = await Promise.all([
    import('vue'),
    import('../../pages/user/AchievementView.vue'),
    import('../../fun-ui'),
    import('../../locales'),
    import('../../utils/NotificationService.ts'),
  ])

  scope.nextTick = vue.nextTick

  const notificationSpy = vi.spyOn(notificationModule.default, 'achievement')
  notificationSpy.mockImplementation((achievement: unknown) => {
    scope.notifications.push(achievement)
  })
  scope.spyRestorers.push(() => notificationSpy.mockRestore())

  const cues = await import('../../utils/interfaceCues')
  const playSpy = vi.spyOn(cues, 'playInterfaceCue').mockImplementation(() => {})
  scope.playCallCount = () => playSpy.mock.calls.length
  scope.spyRestorers.push(() => playSpy.mockRestore())

  const app = vue.createApp(page.default)
  scope.unmountApp = () => app.unmount()

  const host = document.createElement('div')
  host.dataset.achievementLifecycleHost = 'true'
  scope.host = host

  if (options.externalSentinel) {
    const sentinel = document.createElement('button')
    sentinel.type = 'button'
    sentinel.dataset.externalAchievementSentinel = 'true'
    sentinel.textContent = 'external-sentinel-preserve'
    document.body.append(sentinel)
    sentinel.focus()
    scope.sentinel = sentinel
  }

  document.body.append(host)
  app.use(funUi.default)
  app.use(locales.default)

  scope.mountAttempted = true
  app.mount(host)
}

function unmountOwnedApp(scope: LifecycleScope): void {
  if (!scope.mountAttempted || scope.appUnmounted || !scope.unmountApp) return
  scope.unmountApp()
  scope.appUnmounted = true
}

async function drainOwnedPromises(scope: LifecycleScope): Promise<void> {
  for (let turn = 0; turn < 32; turn += 1) {
    await Promise.resolve()
    if (scope.nextTick) await scope.nextTick()
  }
}

async function advanceFixtureClockByTwoSeconds(scope: LifecycleScope): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(2000)
  await drainOwnedPromises(scope)
}

async function cleanupScope(scope: LifecycleScope): Promise<unknown[]> {
  if (scope.cleaned) return []
  const errors: unknown[] = []

  try {
    unmountOwnedApp(scope)
  } catch (error) {
    errors.push(error)
  }

  for (const release of scope.deferredReleases) {
    try {
      release()
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    await drainOwnedPromises(scope)
  } catch (error) {
    errors.push(error)
  }

  if (scope.fakeTimersInstalled) {
    try {
      await vi.advanceTimersByTimeAsync(2000)
      await drainOwnedPromises(scope)
    } catch (error) {
      errors.push(error)
    }
  }

  for (const handle of scope.ownedTimeoutHandles) {
    try {
      scope.clearFakeTimeout?.(handle)
    } catch (error) {
      errors.push(error)
    }
  }
  scope.ownedTimeoutHandles.clear()

  for (const restore of scope.spyRestorers.reverse()) {
    try {
      restore()
    } catch (error) {
      errors.push(error)
    }
  }
  scope.spyRestorers.length = 0

  if (scope.environmentCaptured) {
    try {
      if (scope.previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', scope.previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }

      if (scope.previousAppLanguage === null) {
        localStorage.removeItem('app-language')
      } else {
        localStorage.setItem('app-language', scope.previousAppLanguage)
      }

      if (scope.previousHtmlLanguage === null) {
        document.documentElement.removeAttribute('lang')
      } else {
        document.documentElement.setAttribute('lang', scope.previousHtmlLanguage)
      }

      if (scope.previousTimezone === undefined) {
        delete process.env.TZ
      } else {
        process.env.TZ = scope.previousTimezone
      }
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    scope.host?.remove()
  } catch (error) {
    errors.push(error)
  }
  try {
    scope.sentinel?.remove()
  } catch (error) {
    errors.push(error)
  }

  if (scope.fakeTimersInstalled) {
    try {
      vi.useRealTimers()
    } catch (error) {
      errors.push(error)
    }
    scope.fakeTimersInstalled = false
  }

  vi.resetModules()
  scope.cleaned = true
  activeScopes.delete(scope)
  return errors
}

async function withScope<TResult>(
  options: ScopeOptions,
  operation: (scope: LifecycleScope) => Promise<TResult>,
): Promise<TResult> {
  const scope = makeScope()
  activeScopes.add(scope)

  try {
    await prepareScope(scope, options)
    return await operation(scope)
  } finally {
    const cleanupErrors = await cleanupScope(scope)
    if (cleanupErrors.length > 0) {
      throw new Error(
        'Owned achievement lifecycle fixture cleanup failed: '
        + cleanupErrors.map((error) => errorText(error)).join(' | '),
      )
    }
  }
}

function fixtureFor(scope: LifecycleScope): ControlledFixture {
  if (!scope.fixture) throw new Error('Achievement lifecycle fixture was not prepared')
  return scope.fixture
}

function hostFor(scope: LifecycleScope): HTMLDivElement {
  if (!scope.host) throw new Error('Achievement lifecycle host was not prepared')
  return scope.host
}

function audioCallsFor(scope: LifecycleScope): number {
  if (!scope.playCallCount) throw new Error('Audio effect spy was not prepared')
  return scope.playCallCount()
}

function notificationIdsFor(scope: LifecycleScope): Array<string | null> {
  return scope.notifications.map((notification) => {
    if (!isRecord(notification) || typeof notification.id !== 'string') return null
    return notification.id
  })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.name + ': ' + error.message : String(error)
}

function compactText(value: string | null): string {
  return (value ?? '').replace(/\s+/g, '')
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  for (const scope of Array.from(activeScopes)) {
    cleanupErrors.push(...await cleanupScope(scope))
  }
  if (cleanupErrors.length > 0) {
    throw new Error(
      'Owned achievement lifecycle fixture cleanup failed: '
      + cleanupErrors.map((error) => errorText(error)).join(' | '),
    )
  }
})

describe('AchievementView persistence lifecycle', () => {
  it('waits for the real SaveManager write acknowledgement before playing or notifying', async () => {
    const observation = await withScope(
      { writeMode: 'pending' },
      async (scope) => {
        const fixture = fixtureFor(scope)
        await drainOwnedPromises(scope)

        const pendingWriteObserved = fixture.writeAttempts.length === 1
          && !fixture.pendingWrite.settled

        await vi.advanceTimersByTimeAsync(0)
        await vi.advanceTimersByTimeAsync(2000)
        const beforeAcknowledgement = {
          notificationIds: notificationIdsFor(scope),
          audioCalls: audioCallsFor(scope),
        }

        fixture.pendingWrite.resolve({ success: true })
        await drainOwnedPromises(scope)
        await advanceFixtureClockByTwoSeconds(scope)

        return {
          pendingWriteObserved,
          beforeAcknowledgement,
          afterAcknowledgement: {
            notificationIds: notificationIdsFor(scope),
            audioCalls: audioCallsFor(scope),
          },
          writePaths: fixture.writeAttempts.map((attempt) => attempt.path),
          writePayloads: fixture.writeAttempts.map((attempt) => attempt.payload),
          readPaths: fixture.readPaths,
          ensuredDirectories: fixture.ensuredDirectories,
          persistedDocument: fixture.getPersistedDocument(),
        }
      },
    )

    expect(observation).toEqual({
      pendingWriteObserved: true,
      beforeAcknowledgement: { notificationIds: [], audioCalls: 0 },
      afterAcknowledgement: {
        notificationIds: ['image_collector_50'],
        audioCalls: 1,
      },
      writePaths: [ACHIEVEMENT_FILE],
      writePayloads: [makeExpectedSavedDocument()],
      readPaths: [ACHIEVEMENT_FILE, ACHIEVEMENT_FILE],
      ensuredDirectories: [SETTINGS_DIRECTORY],
      persistedDocument: makeExpectedSavedDocument(),
    })
  })

  it('does not notify or play for false and rejected external writes in two isolated scopes', async () => {
    const observations: Array<{
      mode: 'false' | 'reject'
      sqliteRequests: string[]
      readPaths: string[]
      ensuredDirectories: string[]
      writePaths: string[]
      writePayloads: unknown[]
      notificationIds: Array<string | null>
      audioCalls: number
      persistedBefore: AchievementDocument
      persistedAfter: AchievementDocument
    }> = []
    const scopeErrors: Array<{ mode: 'false' | 'reject'; message: string }> = []

    for (const mode of ['false', 'reject'] as const) {
      try {
        const observation = await withScope(
          { writeMode: mode },
          async (scope) => {
            const fixture = fixtureFor(scope)
            const persistedBefore = fixture.getPersistedDocument()
            await drainOwnedPromises(scope)
            await advanceFixtureClockByTwoSeconds(scope)
            return {
              mode,
              sqliteRequests: fixture.sqliteRequests.slice(),
              readPaths: fixture.readPaths.slice(),
              ensuredDirectories: fixture.ensuredDirectories.slice(),
              writePaths: fixture.writeAttempts.map((attempt) => attempt.path),
              writePayloads: fixture.writeAttempts.map((attempt) => attempt.payload),
              notificationIds: notificationIdsFor(scope),
              audioCalls: audioCallsFor(scope),
              persistedBefore,
              persistedAfter: fixture.getPersistedDocument(),
            }
          },
        )
        observations.push(observation)
      } catch (error) {
        scopeErrors.push({ mode, message: errorText(error) })
      }
    }

    expect({ scopeErrors, observations }).toEqual({
      scopeErrors: [],
      observations: [
        {
          mode: 'false',
          sqliteRequests: ['images', 'games', 'videos', 'anime-series'],
          readPaths: [ACHIEVEMENT_FILE, ACHIEVEMENT_FILE],
          ensuredDirectories: [SETTINGS_DIRECTORY],
          writePaths: [ACHIEVEMENT_FILE],
          writePayloads: [makeExpectedSavedDocument()],
          notificationIds: [],
          audioCalls: 0,
          persistedBefore: makeInitialDocument(),
          persistedAfter: makeInitialDocument(),
        },
        {
          mode: 'reject',
          sqliteRequests: ['images', 'games', 'videos', 'anime-series'],
          readPaths: [ACHIEVEMENT_FILE, ACHIEVEMENT_FILE],
          ensuredDirectories: [SETTINGS_DIRECTORY],
          writePaths: [ACHIEVEMENT_FILE],
          writePayloads: [makeExpectedSavedDocument()],
          notificationIds: [],
          audioCalls: 0,
          persistedBefore: makeInitialDocument(),
          persistedAfter: makeInitialDocument(),
        },
      ],
    })
  })

  it('persists the full merged state and renders the saved and newly unlocked progress on success', async () => {
    const observation = await withScope(
      { writeMode: 'success' },
      async (scope) => {
        const fixture = fixtureFor(scope)
        await drainOwnedPromises(scope)
        await advanceFixtureClockByTwoSeconds(scope)

        const host = hostFor(scope)
        const completedTitles = Array.from(
          host.querySelectorAll('.fun-achievement-item--completed .fun-achievement-item__title'),
        ).map((element) => compactText(element.textContent))

        const imageRow = Array.from(host.querySelectorAll('.fun-achievement-item')).find(
          (row) => row.querySelector('.fun-achievement-item__title')?.textContent?.includes('第一面影像墙'),
        )

        return {
          sqliteRequests: fixture.sqliteRequests.slice(),
          readPaths: fixture.readPaths.slice(),
          ensuredDirectories: fixture.ensuredDirectories.slice(),
          writePaths: fixture.writeAttempts.map((attempt) => attempt.path),
          writePayloads: fixture.writeAttempts.map((attempt) => attempt.payload),
          persistedDocument: fixture.getPersistedDocument(),
          completedTitles,
          imageProgress: compactText(
            imageRow?.querySelector('.fun-achievement-item__progress-text')?.textContent ?? null,
          ),
          statValues: Array.from(host.querySelectorAll('.stat-number')).map(
            (element) => compactText(element.textContent),
          ),
          notificationIds: notificationIdsFor(scope),
          audioCalls: audioCallsFor(scope),
        }
      },
    )

    expect(observation).toEqual({
      sqliteRequests: ['images', 'games', 'videos', 'anime-series'],
      readPaths: [ACHIEVEMENT_FILE, ACHIEVEMENT_FILE],
      ensuredDirectories: [SETTINGS_DIRECTORY],
      writePaths: [ACHIEVEMENT_FILE],
      writePayloads: [makeExpectedSavedDocument()],
      persistedDocument: makeExpectedSavedDocument(),
      completedTitles: expect.arrayContaining([
        '第一面影像墙已完成',
        '仓库初开已完成',
        '凌晨电台已完成',
      ]),
      imageProgress: '50/50',
      statValues: ['3', '23', '13%'],
      notificationIds: ['image_collector_50'],
      audioCalls: 1,
    })
  })

  it('does not save or emit achievement effects when initial page data resolves after unmount', async () => {
    const observation = await withScope(
      { writeMode: 'success', holdImageRead: true, externalSentinel: true },
      async (scope) => {
        const fixture = fixtureFor(scope)
        const host = hostFor(scope)
        const sentinel = scope.sentinel
        if (!sentinel) throw new Error('External sentinel was not prepared')

        await drainOwnedPromises(scope)
        const pendingInitialReadObserved = fixture.sqliteRequests.includes('images')
          && !fixture.imageRead.settled
          && fixture.writeAttempts.length === 0
        const sentinelTextBeforeUnmount = sentinel.textContent
        const focusedBeforeUnmount = document.activeElement === sentinel

        unmountOwnedApp(scope)
        const hostAfterUnmount = host.innerHTML
        fixture.imageRead.resolve(pageResponse(makeImages()))

        await drainOwnedPromises(scope)
        await advanceFixtureClockByTwoSeconds(scope)

        return {
          pendingInitialReadObserved,
          hostAfterUnmount,
          hostAfterLateRead: host.innerHTML,
          sentinelConnected: sentinel.isConnected,
          sentinelTextBeforeUnmount,
          sentinelTextAfterLateRead: sentinel.textContent,
          focusedBeforeUnmount,
          focusedAfterLateRead: document.activeElement === sentinel,
          writePaths: fixture.writeAttempts.map((attempt) => attempt.path),
          notificationIds: notificationIdsFor(scope),
          audioCalls: audioCallsFor(scope),
          persistedBefore: fixture.initialDocument,
          persistedAfter: fixture.getPersistedDocument(),
        }
      },
    )

    expect(observation).toEqual({
      pendingInitialReadObserved: true,
      hostAfterUnmount: '',
      hostAfterLateRead: '',
      sentinelConnected: true,
      sentinelTextBeforeUnmount: 'external-sentinel-preserve',
      sentinelTextAfterLateRead: 'external-sentinel-preserve',
      focusedBeforeUnmount: true,
      focusedAfterLateRead: true,
      writePaths: [],
      notificationIds: [],
      audioCalls: 0,
      persistedBefore: makeInitialDocument(),
      persistedAfter: makeInitialDocument(),
    })
  })
})
