import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App, Component, ComponentPublicInstance, Plugin, VNode } from 'vue'
import type { RouteRecordRaw, Router, RouterHistory } from 'vue-router'

const FIXED_NOW = new Date('2026-10-11T12:34:56.000Z')
const FIXED_TIME = FIXED_NOW.toISOString()
const TODAY = '2026-10-11'
const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const ACHIEVEMENT_FILE = 'SaveData/Settings/achievements.json'
const SETTINGS_DIRECTORY = 'SaveData/Settings'
const SYNTHETIC_PAGE_IDS = new Set([
  'games',
  'images',
  'videos',
  'anime-series',
  'novels',
  'websites',
  'audio',
])

interface ExitResult {
  ok: boolean
  code?: string
}

interface UserViewExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface PageDataResponse {
  ok: boolean
  data?: Array<{ id: string }>
}

interface WriteResponse {
  success: boolean
}

interface AchievementDocument {
  achievements: {
    unlockedAchievements: Record<string, boolean>
    lastCheckTime: string
  }
  timestamp: string
  version: string
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  readonly settled: boolean
}

interface PromiseState {
  settled: boolean
  fulfilled: boolean
  value?: unknown
  rejection?: unknown
}

interface Observed<T> {
  promise: Promise<T>
  state: PromiseState
}

interface MountedApp {
  app: App
  host: HTMLDivElement
  unmounted: boolean
}

interface UserViewScope {
  previousElectronApiDescriptor?: PropertyDescriptor
  electronApiDescriptorCaptured: boolean
  electronApiInstalled: boolean
  previousLanguage: string
  previousStoredLanguage: string | null
  previousDocumentLanguage: string | null
  localeCaptured: boolean
  localeTouched: boolean
  setLanguage?: (language: string) => void
  previousTimezone: string | undefined
  timezoneCaptured: boolean
  fakeTimersInstalled: boolean
  cleaned: boolean
  initialProfile: UserProfile
  persistedProfile: UserProfile
  initialDocument: AchievementDocument
  persistedDocument: AchievementDocument
  userReadHandlers: Array<() => Promise<unknown>>
  userSaveHandlers: Array<(profile: UserProfile) => Promise<{ ok: boolean }>>
  imageReadHandlers: Array<() => Promise<PageDataResponse>>
  achievementWriteHandlers: Array<(document: AchievementDocument) => Promise<WriteResponse>>
  userReadCount: number
  imageReadCount: number
  userWriteAttempts: UserProfile[]
  pageDataRequests: string[]
  jsonReadPaths: string[]
  unexpectedJsonWrites: string[]
  unexpectedDirectories: string[]
  unexpectedApiAccess: string[]
  achievementWriteAttempts: Array<{ path: string; payload: AchievementDocument }>
  ensuredDirectories: string[]
  notifications: unknown[]
  audioPlayCallCount: () => number
  deferredReleases: Array<() => void>
  ownedElements: HTMLElement[]
  restoreActions: Array<() => void>
  promiseStates: PromiseState[]
  routeObserverRemovers: Array<() => void>
  apps: MountedApp[]
  parentApi?: UserViewExitApi
  parentRefError?: string
  currentHost?: HTMLDivElement
  includeMissingCapabilityChild: boolean
  vue?: typeof import('vue')
  vueRouter?: typeof import('vue-router')
  funUiPlugin?: Plugin
  i18nPlugin?: Plugin
  userViewComponent?: Component
  rootComponent?: Component
  router?: Router
  history?: RouterHistory
}

interface RouterViewSlot {
  Component?: VNode | null
}

const activeScopes = new Set<UserViewScope>()

function makeProfile(name = '用户页转交用户'): UserProfile {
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
  if (!isPlainRecord(value)) throw new Error('Expected the saved achievement data to be a JSON record')
  const achievements = value.achievements
  if (!isPlainRecord(achievements)) throw new Error('Expected an achievement state record')
  const unlocked = achievements.unlockedAchievements
  if (!isPlainRecord(unlocked)) throw new Error('Expected the production Map to serialize as a JSON record')

  const unlockedAchievements: Record<string, boolean> = {}
  for (const [id, state] of Object.entries(unlocked)) {
    if (typeof state !== 'boolean') throw new Error('Expected boolean achievement values')
    unlockedAchievements[id] = state
  }
  if (typeof achievements.lastCheckTime !== 'string'
    || typeof value.timestamp !== 'string'
    || typeof value.version !== 'string') {
    throw new Error('Expected full achievement document metadata')
  }
  return {
    achievements: { unlockedAchievements, lastCheckTime: achievements.lastCheckTime },
    timestamp: value.timestamp,
    version: value.version,
  }
}

function imageResponse(count = 50): PageDataResponse {
  return {
    ok: true,
    data: Array.from({ length: count }, (_, index) => ({ id: 'synthetic-image-' + (index + 1) })),
  }
}

function syntheticStatisticsDocument(path: string): unknown {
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

function makeScope(): UserViewScope {
  const initialProfile = makeProfile()
  const initialDocument = makeInitialDocument()
  const scope: UserViewScope = {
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
    cleaned: false,
    initialProfile: copyProfile(initialProfile),
    persistedProfile: copyProfile(initialProfile),
    initialDocument: copyDocument(initialDocument),
    persistedDocument: copyDocument(initialDocument),
    userReadHandlers: [],
    userSaveHandlers: [],
    imageReadHandlers: [],
    achievementWriteHandlers: [],
    userReadCount: 0,
    imageReadCount: 0,
    userWriteAttempts: [],
    pageDataRequests: [],
    jsonReadPaths: [],
    unexpectedJsonWrites: [],
    unexpectedDirectories: [],
    unexpectedApiAccess: [],
    achievementWriteAttempts: [],
    ensuredDirectories: [],
    notifications: [],
    audioPlayCallCount: () => 0,
    deferredReleases: [],
    ownedElements: [],
    restoreActions: [],
    promiseStates: [],
    routeObserverRemovers: [],
    apps: [],
    includeMissingCapabilityChild: false,
  }
  activeScopes.add(scope)
  return scope
}

function makeDeferred<T>(scope: UserViewScope, cleanupValue: T): Deferred<T> {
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

function observe<T>(scope: UserViewScope, promise: Promise<T>): Observed<T> {
  const state: PromiseState = { settled: false, fulfilled: false }
  scope.promiseStates.push(state)
  void promise.then(
    (value) => {
      state.settled = true
      state.fulfilled = true
      state.value = value
    },
    (rejection: unknown) => {
      state.settled = true
      state.fulfilled = false
      state.rejection = rejection
    },
  )
  return { promise, state }
}

function trackPromise<T>(scope: UserViewScope, promise: Promise<T>): Promise<T> {
  observe(scope, promise)
  return promise
}

async function drainMicrotasks(scope: UserViewScope): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await Promise.resolve()
    if (scope.vue) await scope.vue.nextTick()
  }
}

async function waitFor(
  scope: UserViewScope,
  condition: () => boolean,
  label: string,
): Promise<void> {
  for (let turn = 0; turn < 80; turn += 1) {
    if (condition()) return
    await Promise.resolve()
    if (scope.vue) await scope.vue.nextTick()
  }
  throw new Error('Timed out waiting for owned UserView handoff condition: ' + label)
}

function installOwnedClock(scope: UserViewScope): void {
  if (vi.isFakeTimers()) throw new Error('Cannot replace an ambient fake-clock owner')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  scope.fakeTimersInstalled = true
  vi.setSystemTime(FIXED_NOW)
}

function installOwnedElectronApi(scope: UserViewScope): void {
  scope.previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  scope.electronApiDescriptorCaptured = true
  if (scope.previousElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  const api = {
    async sqliteGetUser(): Promise<unknown> {
      const callIndex = scope.userReadCount
      scope.userReadCount += 1
      const handler = scope.userReadHandlers[callIndex]
      if (handler) return await handler()
      return { ok: true, user: copyProfile(scope.persistedProfile) }
    },
    async sqliteSaveUser(profile: UserProfile): Promise<{ ok: boolean }> {
      const snapshot = copyProfile(profile)
      scope.userWriteAttempts.push(snapshot)
      const handler = scope.userSaveHandlers[scope.userWriteAttempts.length - 1]
      const result = handler ? await handler(snapshot) : { ok: true }
      if (result.ok === true) scope.persistedProfile = copyProfile(snapshot)
      return result
    },
    async sqliteGetPageData(pageId: string): Promise<PageDataResponse> {
      scope.pageDataRequests.push(pageId)
      if (!SYNTHETIC_PAGE_IDS.has(pageId)) {
        throw new Error('Unexpected owned UserView child page read: ' + pageId)
      }
      if (pageId === 'images') {
        const callIndex = scope.imageReadCount
        scope.imageReadCount += 1
        const handler = scope.imageReadHandlers[callIndex]
        if (handler) return await handler()
        return imageResponse()
      }
      return { ok: true, data: [] }
    },
    async readJsonFile(path: string): Promise<{ success: boolean; data?: unknown }> {
      scope.jsonReadPaths.push(path)
      if (path === ACHIEVEMENT_FILE) {
        return { success: true, data: copyDocument(scope.persistedDocument) }
      }
      return { success: true, data: syntheticStatisticsDocument(path) }
    },
    async writeJsonFile(path: string, payload: unknown): Promise<WriteResponse> {
      if (path !== ACHIEVEMENT_FILE) {
        scope.unexpectedJsonWrites.push(path)
        throw new Error('Only the synthetic achievement document may be written: ' + path)
      }
      const snapshot = copyDocumentFromUnknown(payload)
      scope.achievementWriteAttempts.push({ path, payload: snapshot })
      const handler = scope.achievementWriteHandlers[scope.achievementWriteAttempts.length - 1]
      const result = handler ? await handler(copyDocument(snapshot)) : { success: true }
      if (result.success === true) scope.persistedDocument = copyDocument(snapshot)
      return result
    },
    async ensureDirectory(path: string): Promise<{ success: boolean }> {
      scope.ensuredDirectories.push(path)
      if (path !== SETTINGS_DIRECTORY) {
        scope.unexpectedDirectories.push(path)
        throw new Error('Only the synthetic achievement directory may be created: ' + path)
      }
      return { success: true }
    },
  }
  const strictApi = new Proxy(api, {
    get(target, property, receiver) {
      if (typeof property === 'string' && !Reflect.has(target, property)) {
        scope.unexpectedApiAccess.push(property)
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
}

function isUserViewExitApi(value: unknown): value is UserViewExitApi {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value && typeof value.prepareExit === 'function'
    && 'abortExit' in value && typeof value.abortExit === 'function'
    && 'commitExit' in value && typeof value.commitExit === 'function'
}

async function mountUserView(scope: UserViewScope, initialRoute: string): Promise<void> {
  if (vi.isFakeTimers()) throw new Error('UserView scope found a fake clock it does not own')
  scope.previousStoredLanguage = window.localStorage.getItem('app-language')
  scope.previousDocumentLanguage = document.documentElement.getAttribute('lang')
  scope.localeCaptured = true
  scope.previousTimezone = process.env.TZ
  scope.timezoneCaptured = true
  process.env.TZ = 'UTC'
  installOwnedClock(scope)
  installOwnedElectronApi(scope)

  await vi.resetModules()
  const [
    vue,
    vueRouter,
    userViewModule,
    profileModule,
    achievementModule,
    statisticsModule,
    funUiModule,
    localesModule,
    notificationModule,
  ] = await Promise.all([
    import('vue'),
    import('vue-router'),
    import('../../pages/UserView.vue'),
    import('../../pages/user/ProfileView.vue'),
    import('../../pages/user/AchievementView.vue'),
    import('../../pages/user/StatisticsView.vue'),
    import('../../fun-ui'),
    import('../../locales'),
    import('../../utils/NotificationService.ts'),
  ])

  scope.vue = vue
  scope.vueRouter = vueRouter
  scope.userViewComponent = userViewModule.default
  scope.previousLanguage = localesModule.getCurrentLanguage()
  scope.setLanguage = localesModule.setLanguage
  scope.localeTouched = true
  localesModule.setLanguage('zh-CN')
  scope.funUiPlugin = funUiModule.default
  scope.i18nPlugin = localesModule.default

  const notificationSpy = vi.spyOn(notificationModule.default, 'achievement')
  notificationSpy.mockImplementation((achievement) => {
    scope.notifications.push(achievement)
  })
  scope.restoreActions.push(() => notificationSpy.mockRestore())

  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play')
  playSpy.mockResolvedValue(undefined)
  scope.audioPlayCallCount = () => playSpy.mock.calls.length
  scope.restoreActions.push(() => playSpy.mockRestore())

  const missingCapabilityChild = vue.defineComponent({
    name: 'UserViewExitMissingCapabilityControl',
    setup() {
      return () => vue.h('div', { 'data-user-view-exit-no-capability': 'true' }, 'read-only control')
    },
  })
  const outsideReadOnlyPage = vue.defineComponent({
    name: 'UserViewExitOutsideReadOnlyPage',
    setup() {
      return () => vue.h('div', { 'data-user-view-exit-outside': 'true' }, 'outside')
    },
  })

  const userChildren: RouteRecordRaw[] = [
    { path: 'profile', name: 'users-profile', component: profileModule.default },
    { path: 'achievements', name: 'users-achievements', component: achievementModule.default },
    { path: 'statistics', name: 'users-statistics', component: statisticsModule.default },
  ]
  if (scope.includeMissingCapabilityChild) {
    userChildren.push({
      path: 'no-capability',
      name: 'users-no-capability',
      component: missingCapabilityChild,
    })
  }
  userChildren.push({
    path: '',
    name: 'users-default',
    redirect: { name: 'users-profile' },
  })

  scope.history = vueRouter.createMemoryHistory()
  scope.router = vueRouter.createRouter({
    history: scope.history,
    routes: [
      {
        path: '/users',
        name: 'users',
        component: userViewModule.default,
        children: userChildren,
      },
      {
        path: '/outside',
        name: 'user-view-exit-outside',
        component: outsideReadOnlyPage,
      },
    ],
  })

  const UserViewRoot = vue.defineComponent({
    name: 'UserViewExitRealRouterRoot',
    setup() {
      return () => vue.h(vueRouter.RouterView, null, {
        default: ({ Component }: RouterViewSlot) => {
          if (!Component) return null
          const isUserView = Component.type === scope.userViewComponent
          return vue.cloneVNode(Component, {
            ref: (instance: Element | ComponentPublicInstance | null) => {
              if (!isUserView) {
                if (instance !== null) scope.parentApi = undefined
                return
              }
              if (instance === null) {
                scope.parentApi = undefined
                return
              }
              if (!isUserViewExitApi(instance)) {
                scope.parentApi = undefined
                scope.parentRefError = 'Expected the real UserView public exit API through RouterView'
                return
              }
              scope.parentRefError = undefined
              scope.parentApi = instance
            },
          }, true)
        },
      })
    },
  })
  scope.rootComponent = UserViewRoot

  const initialNavigation = await scope.router.push({ name: initialRoute })
  if (initialNavigation) {
    throw new Error('Initial memory-router navigation did not reach ' + initialRoute)
  }
  await scope.router.isReady()
  mountCurrentApp(scope)
  await drainMicrotasks(scope)
}

function mountCurrentApp(scope: UserViewScope): MountedApp {
  if (!scope.vue || !scope.router || !scope.rootComponent) {
    throw new Error('Real UserView memory-router modules were not initialized')
  }
  const host = document.createElement('div')
  host.dataset.userViewExitHandoffHost = String(scope.apps.length + 1)
  document.body.append(host)
  const app = scope.vue.createApp(scope.rootComponent)
  app.use(scope.router)
  if (scope.funUiPlugin) app.use(scope.funUiPlugin)
  if (scope.i18nPlugin) app.use(scope.i18nPlugin)
  const mounted: MountedApp = { app, host, unmounted: false }
  scope.apps.push(mounted)
  scope.currentHost = host
  app.mount(host)
  return mounted
}

async function withScope(body: (scope: UserViewScope) => Promise<void>): Promise<void> {
  const scope = makeScope()
  let primaryError: unknown
  let bodyFailed = false
  try {
    await body(scope)
  } catch (error) {
    bodyFailed = true
    primaryError = error
  }

  const cleanupErrors = await cleanupScope(scope)
  if (bodyFailed && cleanupErrors.length > 0) {
    const combined = new Error('UserView handoff assertion failed and owned cleanup recorded errors')
    Object.assign(combined, { primaryError, cleanupErrors })
    throw combined
  }
  if (bodyFailed) throw primaryError
  if (cleanupErrors.length > 0) {
    const cleanupError = new Error('UserView handoff owned cleanup recorded ' + cleanupErrors.length + ' error(s)')
    Object.assign(cleanupError, { cleanupErrors })
    throw cleanupError
  }
}

async function cleanupScope(scope: UserViewScope): Promise<string[]> {
  if (scope.cleaned) return []
  const errors: string[] = []
  const attempt = (action: () => void) => {
    try { action() } catch (error) {
      errors.push(error instanceof Error ? error.name + ': ' + error.message : String(error))
    }
  }

  for (const mounted of [...scope.apps].reverse()) {
    if (mounted.unmounted) continue
    try {
      mounted.app.unmount()
      mounted.unmounted = true
    } catch (error) {
      errors.push(error instanceof Error ? error.name + ': ' + error.message : String(error))
    }
  }
  for (const release of scope.deferredReleases) attempt(release)
  try {
    await drainMicrotasks(scope)
  } catch (error) {
    errors.push(error instanceof Error ? error.name + ': ' + error.message : String(error))
  }
  for (const state of scope.promiseStates) {
    if (!state.settled) errors.push('An observed public handoff promise was not drained')
    else if (!state.fulfilled) {
      errors.push('An observed public handoff promise rejected: ' + String(state.rejection))
    }
  }
  if (scope.fakeTimersInstalled) attempt(() => vi.clearAllTimers())
  for (const element of scope.ownedElements) attempt(() => element.remove())
  for (const removeObserver of scope.routeObserverRemovers) attempt(removeObserver)
  if (scope.router) attempt(() => { scope.router!.listening = false })
  if (scope.history) attempt(() => scope.history!.destroy())
  for (const mounted of scope.apps) attempt(() => mounted.host.remove())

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
    if (scope.setLanguage) attempt(() => scope.setLanguage?.(scope.previousLanguage))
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

  if (errors.length === 0) {
    scope.cleaned = true
    activeScopes.delete(scope)
  }
  return errors
}

function requireParent(scope: UserViewScope): UserViewExitApi {
  if (scope.parentRefError) throw new Error(scope.parentRefError)
  if (!scope.parentApi) throw new Error('Expected the live production UserView public exit API')
  return scope.parentApi
}

function requireHost(scope: UserViewScope): HTMLDivElement {
  if (!scope.currentHost) throw new Error('Expected a mounted real UserView host')
  return scope.currentHost
}

function requireNameInput(scope: UserViewScope): HTMLInputElement {
  const input = requireHost(scope).querySelector<HTMLInputElement>('#userName')
  if (!input) throw new Error('Expected the real ProfileView user-name input')
  return input
}

async function waitForProfileReady(scope: UserViewScope): Promise<void> {
  await waitFor(scope, () => {
    const input = requireHost(scope).querySelector<HTMLInputElement>('#userName')
    return input !== null && !input.disabled
  }, 'real ProfileView ready input')
}

async function enterProfileName(scope: UserViewScope, name: string, blur: boolean): Promise<void> {
  const input = requireNameInput(scope)
  input.value = name
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await drainMicrotasks(scope)
  if (blur) {
    input.dispatchEvent(new Event('blur', { bubbles: true }))
    await drainMicrotasks(scope)
  }
}

async function clickUserLink(scope: UserViewScope, href: string): Promise<void> {
  const anchor = requireHost(scope).querySelector<HTMLAnchorElement>('a[href="' + href + '"]')
  if (!anchor) throw new Error('Expected the real UserView router link: ' + href)
  anchor.dispatchEvent(new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    button: 0,
  }))
  await drainMicrotasks(scope)
}

async function pushRoute(scope: UserViewScope, name: string): Promise<void> {
  if (!scope.router) throw new Error('Expected the owned memory router')
  await scope.router.push({ name })
  await drainMicrotasks(scope)
}

function addFocusedSentinel(scope: UserViewScope): HTMLButtonElement {
  const sentinel = document.createElement('button')
  sentinel.type = 'button'
  sentinel.dataset.userViewExitSentinel = 'true'
  sentinel.textContent = 'external-sentinel-preserve'
  document.body.append(sentinel)
  scope.ownedElements.push(sentinel)
  sentinel.focus()
  return sentinel
}

afterEach(async () => {
  const cleanupErrors: string[] = []
  for (const scope of Array.from(activeScopes)) {
    cleanupErrors.push(...await cleanupScope(scope))
  }
  if (cleanupErrors.length > 0) {
    throw new Error('UserView handoff fixture cleanup failed: ' + cleanupErrors.join(' | '))
  }
})

describe('UserView real child exit handoff and in-flight route isolation', () => {
  it('waits for acknowledged saves from all three real children and does not submit Profile drafts', async () => {
    await withScope(async (scope) => {
      const saveGate = makeDeferred(scope, { ok: false })
      scope.userSaveHandlers.push(() => saveGate.promise)
      scope.initialProfile = makeProfile('资料写入前')
      scope.persistedProfile = copyProfile(scope.initialProfile)
      await mountUserView(scope, 'users-profile')
      await waitForProfileReady(scope)
      await enterProfileName(scope, '资料写入完成', true)
      await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'ProfileView real nickname write')
      expect(scope.userWriteAttempts[0]).toEqual(makeProfile('资料写入完成'))

      const profileParent = requireParent(scope)
      const profilePrepare = observe(scope, profileParent.prepareExit('parent-profile-ack'))
      await drainMicrotasks(scope)
      expect(profilePrepare.state.settled).toBe(false)
      expect(scope.userWriteAttempts).toHaveLength(1)
      saveGate.resolve({ ok: true })
      await expect(profilePrepare.promise).resolves.toEqual({ ok: true })
      expect(scope.persistedProfile).toEqual(makeProfile('资料写入完成'))
      expect(scope.userWriteAttempts).toHaveLength(1)
      expect(profileParent.abortExit('parent-profile-ack')).toEqual({ ok: true })
    })

    await withScope(async (scope) => {
      const original = makeProfile('统计页父级转交')
      const readGate = makeDeferred(scope, { ok: true, user: copyProfile(original) })
      const saveGate = makeDeferred(scope, { ok: false })
      scope.initialProfile = copyProfile(original)
      scope.persistedProfile = copyProfile(original)
      scope.userReadHandlers.push(() => readGate.promise)
      scope.userSaveHandlers.push(() => saveGate.promise)
      await mountUserView(scope, 'users-statistics')
      await waitFor(scope, () => scope.userReadCount === 1, 'StatisticsView trusted profile read')

      const preparing = observe(scope, requireParent(scope).prepareExit('parent-statistics-ack'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      readGate.resolve({ ok: true, user: copyProfile(original) })
      await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'StatisticsView accepted check-in write')
      const expected = copyProfile(original)
      expected.checkInDays = ['2026-10-10', TODAY]
      expect(scope.userWriteAttempts[0]).toEqual(expected)
      expect(preparing.state.settled).toBe(false)
      expect(scope.unexpectedJsonWrites).toEqual([])

      saveGate.resolve({ ok: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      expect(scope.persistedProfile).toEqual(expected)
      expect(scope.userWriteAttempts).toHaveLength(1)
    })

    await withScope(async (scope) => {
      const imageGate = makeDeferred(scope, imageResponse())
      const writeGate = makeDeferred(scope, { success: false })
      scope.imageReadHandlers.push(() => imageGate.promise)
      scope.achievementWriteHandlers.push(() => writeGate.promise)
      await mountUserView(scope, 'users-achievements')
      await waitFor(scope, () => scope.pageDataRequests.includes('images'), 'AchievementView real image read')

      const preparing = observe(scope, requireParent(scope).prepareExit('parent-achievement-ack'))
      await drainMicrotasks(scope)
      expect(preparing.state.settled).toBe(false)
      imageGate.resolve(imageResponse())
      await waitFor(scope, () => scope.achievementWriteAttempts.length === 1, 'AchievementView full Map write')
      expect(scope.achievementWriteAttempts[0]).toEqual({
        path: ACHIEVEMENT_FILE,
        payload: makeExpectedSavedDocument(),
      })
      expect(preparing.state.settled).toBe(false)
      expect(scope.notifications).toEqual([])
      expect(scope.audioPlayCallCount()).toBe(0)

      writeGate.resolve({ success: true })
      await expect(preparing.promise).resolves.toEqual({ ok: true })
      expect(scope.persistedDocument).toEqual(makeExpectedSavedDocument())
      expect(scope.achievementWriteAttempts).toHaveLength(1)
      expect(scope.notifications).toEqual([])
      expect(scope.audioPlayCallCount()).toBe(0)
    })

    await withScope(async (scope) => {
      scope.initialProfile = makeProfile('未提交草稿')
      scope.persistedProfile = copyProfile(scope.initialProfile)
      await mountUserView(scope, 'users-profile')
      await waitForProfileReady(scope)
      await enterProfileName(scope, '未blur的昵称', false)

      const resetAvatar = requireHost(scope).querySelector<HTMLButtonElement>('button[aria-label="重置头像"]')
      if (!resetAvatar) throw new Error('Expected the real ProfileView avatar-reset draft control')
      resetAvatar.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await drainMicrotasks(scope)
      expect(requireNameInput(scope).value).toBe('未blur的昵称')
      expect(requireHost(scope).querySelector('img[alt="用户头像"]')).toBeNull()
      expect(scope.userWriteAttempts).toHaveLength(0)

      const parent = requireParent(scope)
      await expect(parent.prepareExit('profile-drafts-only')).resolves.toEqual({ ok: true })
      await expect(parent.commitExit('profile-drafts-only')).resolves.toEqual({ ok: true })
      expect(scope.userWriteAttempts).toHaveLength(0)
      expect(scope.persistedProfile).toEqual(makeProfile('未提交草稿'))
      expect(requireNameInput(scope).value).toBe('未blur的昵称')
    })
  })

  it('preserves real child failure codes and never authorizes on failed or untrusted persistence', async () => {
    for (const mode of ['false', 'rejected'] as const) {
      await withScope(async (scope) => {
        const original = makeProfile('Profile失败-' + mode)
        const gate = makeDeferred(scope, { ok: false })
        scope.initialProfile = copyProfile(original)
        scope.persistedProfile = copyProfile(original)
        scope.userSaveHandlers.push(() => gate.promise)
        await mountUserView(scope, 'users-profile')
        await waitForProfileReady(scope)
        await enterProfileName(scope, 'Profile提交-' + mode, true)
        await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'pending real Profile save ' + mode)

        const preparing = observe(scope, requireParent(scope).prepareExit('profile-failure-' + mode))
        await drainMicrotasks(scope)
        expect(preparing.state.settled).toBe(false)
        if (mode === 'false') gate.resolve({ ok: false })
        else gate.reject(new Error('Synthetic owned Profile SQLite rejection'))
        await expect(preparing.promise).resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
        await drainMicrotasks(scope)
        expect(scope.userWriteAttempts).toHaveLength(1)
        expect(scope.persistedProfile).toEqual(original)
        expect(requireNameInput(scope).value).toBe('Profile提交-' + mode)
        expect(scope.router?.currentRoute.value.name).toBe('users-profile')
        expect(scope.unexpectedApiAccess).toEqual([])
      })

      await withScope(async (scope) => {
        const original = makeProfile('Statistics失败-' + mode)
        const gate = makeDeferred(scope, { ok: false })
        scope.initialProfile = copyProfile(original)
        scope.persistedProfile = copyProfile(original)
        scope.userSaveHandlers.push(() => gate.promise)
        await mountUserView(scope, 'users-statistics')
        await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'pending real Statistics save ' + mode)

        const preparing = observe(scope, requireParent(scope).prepareExit('statistics-failure-' + mode))
        await drainMicrotasks(scope)
        expect(preparing.state.settled).toBe(false)
        if (mode === 'false') gate.resolve({ ok: false })
        else gate.reject(new Error('Synthetic owned Statistics SQLite rejection'))
        await expect(preparing.promise).resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
        await drainMicrotasks(scope)
        expect(scope.userWriteAttempts).toHaveLength(1)
        expect(scope.persistedProfile).toEqual(original)
        expect(scope.unexpectedJsonWrites).toEqual([])
        expect(scope.router?.currentRoute.value.name).toBe('users-statistics')
      })

      await withScope(async (scope) => {
        const gate = makeDeferred(scope, { success: false })
        scope.achievementWriteHandlers.push(() => gate.promise)
        await mountUserView(scope, 'users-achievements')
        await waitFor(scope, () => scope.achievementWriteAttempts.length === 1, 'pending real achievement write ' + mode)

        const preparing = observe(scope, requireParent(scope).prepareExit('achievement-failure-' + mode))
        await drainMicrotasks(scope)
        expect(preparing.state.settled).toBe(false)
        if (mode === 'false') gate.resolve({ success: false })
        else gate.reject(new Error('Synthetic owned achievement JSON rejection'))
        await expect(preparing.promise).resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
        await drainMicrotasks(scope)
        expect(scope.achievementWriteAttempts).toHaveLength(1)
        expect(scope.persistedDocument).toEqual(scope.initialDocument)
        expect(scope.notifications).toEqual([])
        expect(scope.audioPlayCallCount()).toBe(0)
        expect(scope.router?.currentRoute.value.name).toBe('users-achievements')
      })
    }

    await withScope(async (scope) => {
      scope.userReadHandlers.push(async () => ({ ok: false, code: 'SYNTHETIC_READ_FAILED' }))
      await mountUserView(scope, 'users-statistics')
      await waitFor(scope, () => scope.userReadCount >= 1, 'StatisticsView untrusted initial profile read')
      await expect(requireParent(scope).prepareExit('statistics-untrusted-read'))
        .resolves.toEqual({ ok: false, code: 'PROFILE_READ_UNTRUSTED' })
      expect(scope.userWriteAttempts).toHaveLength(0)
      expect(scope.router?.currentRoute.value.name).toBe('users-statistics')
      expect(scope.pageDataRequests.every((pageId) => SYNTHETIC_PAGE_IDS.has(pageId))).toBe(true)
    })
  })

  it('validates parent lease IDs and reuses only the matching live prepare Promise', async () => {
    await withScope(async (scope) => {
      const gate = makeDeferred(scope, { ok: false })
      scope.userSaveHandlers.push(() => gate.promise)
      await mountUserView(scope, 'users-profile')
      await waitForProfileReady(scope)
      await enterProfileName(scope, '父lease矩阵', true)
      await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'pending Profile write for parent ID matrix')

      const parent = requireParent(scope)
      await expect(parent.prepareExit('')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(parent.prepareExit(' padded')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(parent.prepareExit('padded ')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(parent.prepareExit('x'.repeat(129)))
        .resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(parent.abortExit('unknown')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(parent.commitExit('unknown')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

      const maximumId = 'x'.repeat(128)
      const firstPrepare = trackPromise(scope, parent.prepareExit(maximumId))
      const samePrepare = trackPromise(scope, parent.prepareExit(maximumId))
      expect(samePrepare).toBe(firstPrepare)
      await expect(parent.prepareExit('different-parent-id'))
        .resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(parent.abortExit('different-parent-id')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(parent.commitExit('different-parent-id'))
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(parent.commitExit(maximumId))
        .resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
      expect(scope.userWriteAttempts).toHaveLength(1)

      gate.resolve({ ok: true })
      await expect(firstPrepare).resolves.toEqual({ ok: true })
      expect(trackPromise(scope, parent.prepareExit(maximumId))).toBe(firstPrepare)
      expect(parent.abortExit(maximumId)).toEqual({ ok: true })
      expect(parent.abortExit(maximumId)).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(parent.commitExit(maximumId))
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await expect(parent.prepareExit(maximumId))
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(scope.userWriteAttempts).toHaveLength(1)
    })

    await withScope(async (scope) => {
      await mountUserView(scope, 'user-view-exit-outside')
      if (!scope.router) throw new Error('Expected the owned memory router for the default redirect')
      const redirectResult = await scope.router.push('/users')
      expect(redirectResult).toBeUndefined()
      await drainMicrotasks(scope)
      expect(scope.router.currentRoute.value.name).toBe('users-profile')
      expect(scope.router.currentRoute.value.fullPath).toBe('/users/profile')
      await waitForProfileReady(scope)
      expect(scope.userWriteAttempts).toHaveLength(0)
    })
  })

  it('blocks real links and router.push during a live lease, then isolates an aborted write from a fresh child', async () => {
    await withScope(async (scope) => {
      const oldProfileWrite = makeDeferred(scope, { ok: false })
      const newAchievementRead = makeDeferred(scope, imageResponse())
      const newAchievementWrite = makeDeferred(scope, { success: false })
      scope.userSaveHandlers.push(() => oldProfileWrite.promise)
      scope.imageReadHandlers.push(() => newAchievementRead.promise)
      scope.achievementWriteHandlers.push(() => newAchievementWrite.promise)
      await mountUserView(scope, 'users-profile')
      await waitForProfileReady(scope)
      await enterProfileName(scope, '原child待写入', true)
      await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'real pending Profile write')

      const parent = requireParent(scope)
      const originalParent = parent
      const oldPrepare = observe(scope, parent.prepareExit('parent-old-route-attempt'))
      await drainMicrotasks(scope)
      expect(oldPrepare.state.settled).toBe(false)

      const completedRoutes: string[] = []
      if (!scope.router) throw new Error('Expected the production-child memory router')
      scope.routeObserverRemovers.push(scope.router.afterEach((to, _from, failure) => {
        if (failure) return
        completedRoutes.push(String(to.name))
      }))
      await clickUserLink(scope, '/users/achievements')
      expect(scope.router.currentRoute.value.name).toBe('users-profile')
      expect(completedRoutes).toEqual([])

      const blockedPush = observe(scope, scope.router.push({ name: 'users-statistics' }))
      await drainMicrotasks(scope)
      expect(blockedPush.state.settled).toBe(true)
      expect(scope.router.currentRoute.value.name).toBe('users-profile')
      expect(completedRoutes).toEqual([])
      expect(oldPrepare.state.settled).toBe(false)

      scope.setLanguage?.('en')
      await drainMicrotasks(scope)
      expect(requireParent(scope)).toBe(originalParent)
      expect(scope.router.currentRoute.value.name).toBe('users-profile')
      expect(Array.from(requireHost(scope).querySelectorAll('.user-nav-item')).map((item) => item.textContent?.trim()))
        .toEqual(['Profile', 'Achievements', 'Statistics'])

      expect(parent.abortExit('parent-old-route-attempt')).toEqual({ ok: true })
      expect(parent.abortExit('parent-old-route-attempt'))
        .toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      await pushRoute(scope, 'users-achievements')
      expect(scope.router.currentRoute.value.name).toBe('users-achievements')
      await waitFor(scope, () => scope.pageDataRequests.includes('images'), 'fresh Achievement child image read')

      const freshPrepare = observe(scope, parent.prepareExit('parent-fresh-achievement'))
      await drainMicrotasks(scope)
      expect(freshPrepare.state.settled).toBe(false)
      oldProfileWrite.resolve({ ok: true })
      await expect(oldPrepare.promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      await drainMicrotasks(scope)
      expect(scope.persistedProfile).toEqual(makeProfile('原child待写入'))
      expect(scope.userWriteAttempts).toHaveLength(1)
      expect(scope.achievementWriteAttempts).toHaveLength(0)
      expect(freshPrepare.state.settled).toBe(false)
      await expect(parent.prepareExit('parent-old-route-attempt'))
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

      newAchievementRead.resolve(imageResponse())
      await waitFor(scope, () => scope.achievementWriteAttempts.length === 1, 'fresh Achievement child write')
      expect(freshPrepare.state.settled).toBe(false)
      newAchievementWrite.resolve({ success: true })
      await expect(freshPrepare.promise).resolves.toEqual({ ok: true })
      expect(scope.achievementWriteAttempts).toHaveLength(1)
      expect(scope.userWriteAttempts).toHaveLength(1)
      expect(scope.router.currentRoute.value.name).toBe('users-achievements')
    })
  })

  it('commits only a ready captured child once, keeps drafts unsaved, and permits leaving the ended parent', async () => {
    await withScope(async (scope) => {
      scope.initialProfile = makeProfile('commit不提交草稿')
      scope.persistedProfile = copyProfile(scope.initialProfile)
      await mountUserView(scope, 'users-profile')
      await waitForProfileReady(scope)
      await enterProfileName(scope, '仍未blur的草稿', false)
      const resetAvatar = requireHost(scope).querySelector<HTMLButtonElement>('button[aria-label="重置头像"]')
      if (!resetAvatar) throw new Error('Expected the real ProfileView reset-draft action')
      resetAvatar.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await drainMicrotasks(scope)

      const parent = requireParent(scope)
      const profilePrepare = trackPromise(scope, parent.prepareExit('parent-profile-commit'))
      await expect(profilePrepare).resolves.toEqual({ ok: true })
      const firstCommit = trackPromise(scope, parent.commitExit('parent-profile-commit'))
      const sameCommit = trackPromise(scope, parent.commitExit('parent-profile-commit'))
      expect(sameCommit).toBe(firstCommit)
      await expect(firstCommit).resolves.toEqual({ ok: true })
      expect(scope.userWriteAttempts).toHaveLength(0)
      expect(scope.persistedProfile).toEqual(makeProfile('commit不提交草稿'))
      expect(requireNameInput(scope).value).toBe('仍未blur的草稿')
      await expect(parent.prepareExit('parent-profile-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      await expect(parent.commitExit('parent-profile-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      await expect(parent.prepareExit('parent-profile-commit'))
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    })

    await withScope(async (scope) => {
      await mountUserView(scope, 'users-statistics')
      await waitFor(scope, () => scope.persistedProfile.checkInDays.includes(TODAY), 'StatisticsView acknowledged initialization save')
      const writesBeforeCommit = scope.userWriteAttempts.length
      const parent = requireParent(scope)
      await expect(parent.prepareExit('parent-statistics-commit')).resolves.toEqual({ ok: true })
      await expect(parent.commitExit('parent-statistics-commit')).resolves.toEqual({ ok: true })
      expect(scope.userWriteAttempts).toHaveLength(writesBeforeCommit)
      expect(scope.unexpectedJsonWrites).toEqual([])
    })

    await withScope(async (scope) => {
      const sentinel = addFocusedSentinel(scope)
      await mountUserView(scope, 'users-achievements')
      await waitFor(scope, () => scope.achievementWriteAttempts.length === 1, 'AchievementView initialized and saved')
      await drainMicrotasks(scope)
      expect(vi.getTimerCount()).toBe(1)
      const achievementWritesBeforeCommit = scope.achievementWriteAttempts.length
      const parent = requireParent(scope)
      const parentRoot = requireHost(scope).querySelector('.user-view')
      const firstCommitPromise = trackPromise(scope, parent.commitExit('parent-achievement-commit-precondition'))
      await expect(firstCommitPromise).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      const preparing = trackPromise(scope, parent.prepareExit('parent-achievement-commit'))
      await expect(preparing).resolves.toEqual({ ok: true })

      let externalTicks = 0
      globalThis.setInterval(() => { externalTicks += 1 }, 1000)
      const firstCommit = trackPromise(scope, parent.commitExit('parent-achievement-commit'))
      const sameCommit = trackPromise(scope, parent.commitExit('parent-achievement-commit'))
      expect(sameCommit).toBe(firstCommit)
      await expect(firstCommit).resolves.toEqual({ ok: true })
      expect(scope.achievementWriteAttempts).toHaveLength(achievementWritesBeforeCommit)
      await expect(parent.prepareExit('parent-achievement-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      await expect(parent.commitExit('parent-achievement-after-commit'))
        .resolves.toEqual({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })
      await expect(parent.abortExit('parent-achievement-commit'))
        .toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(requireHost(scope).querySelector('.user-view')).toBe(parentRoot)
      expect(requireHost(scope).querySelector('.user-view')).not.toBeNull()
      expect(document.activeElement).toBe(sentinel)

      const internalPush = observe(scope, scope.router!.push({ name: 'users-statistics' }))
      await drainMicrotasks(scope)
      expect(internalPush.state.settled).toBe(true)
      expect(scope.router?.currentRoute.value.name).toBe('users-achievements')
      expect(requireHost(scope).querySelector('.user-view')).toBe(parentRoot)

      await vi.advanceTimersByTimeAsync(2000)
      await drainMicrotasks(scope)
      expect(externalTicks).toBe(2)
      expect(scope.notifications).toEqual([])
      expect(scope.audioPlayCallCount()).toBe(0)
      expect(vi.getTimerCount()).toBe(1)
      expect(document.activeElement).toBe(sentinel)

      await pushRoute(scope, 'user-view-exit-outside')
      expect(scope.router?.currentRoute.value.name).toBe('user-view-exit-outside')
      expect(requireHost(scope).querySelector('.user-view')).toBeNull()
      expect(requireHost(scope).querySelector('[data-user-view-exit-outside="true"]')).not.toBeNull()
      expect(scope.achievementWriteAttempts).toHaveLength(achievementWritesBeforeCommit)
      expect(scope.notifications).toEqual([])
      expect(scope.audioPlayCallCount()).toBe(0)
    })
  })

  it('cancels pending parent work on real unmount and fails closed for a child without exit capability', async () => {
    await withScope(async (scope) => {
      const readGate = makeDeferred(scope, { ok: true, user: makeProfile('卸载中的统计读') })
      scope.userReadHandlers.push(() => readGate.promise)
      await mountUserView(scope, 'users-statistics')
      await waitFor(scope, () => scope.userReadCount === 1, 'StatisticsView pending read before parent unmount')
      const oldParent = requireParent(scope)
      const oldPrepare = observe(scope, oldParent.prepareExit('parent-unmount-pending-read'))
      await drainMicrotasks(scope)
      expect(oldPrepare.state.settled).toBe(false)
      const sentinel = addFocusedSentinel(scope)
      const mounted = scope.apps[0]
      if (!mounted) throw new Error('Expected the real UserView application mount')
      mounted.app.unmount()
      mounted.unmounted = true
      expect(mounted.host.innerHTML).toBe('')
      readGate.resolve({ ok: true, user: makeProfile('卸载中的统计读') })
      await expect(oldPrepare.promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      await drainMicrotasks(scope)
      expect(scope.userWriteAttempts).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(document.activeElement).toBe(sentinel)
    })

    await withScope(async (scope) => {
      const oldWrite = makeDeferred(scope, { success: false })
      const replacementProfileWrite = makeDeferred(scope, { ok: false })
      scope.achievementWriteHandlers.push(() => oldWrite.promise)
      scope.userSaveHandlers.push(() => replacementProfileWrite.promise)
      await mountUserView(scope, 'users-achievements')
      await waitFor(scope, () => scope.achievementWriteAttempts.length === 1, 'submitted Achievement write before parent unmount')
      const oldParent = requireParent(scope)
      const oldPrepare = observe(scope, oldParent.prepareExit('parent-unmount-pending-write'))
      await drainMicrotasks(scope)
      expect(oldPrepare.state.settled).toBe(false)
      const sentinel = addFocusedSentinel(scope)
      const oldMounted = scope.apps[0]
      if (!oldMounted) throw new Error('Expected the original real UserView application')
      oldMounted.app.unmount()
      oldMounted.unmounted = true
      expect(oldMounted.host.innerHTML).toBe('')

      await pushRoute(scope, 'users-profile')
      const replacement = mountCurrentApp(scope)
      await waitForProfileReady(scope)
      await enterProfileName(scope, 'replacement Profile owner', true)
      await waitFor(scope, () => scope.userWriteAttempts.length === 1, 'replacement child owned write')
      const replacementParent = requireParent(scope)
      expect(replacementParent).not.toBe(oldParent)
      const replacementPrepare = observe(
        scope,
        replacementParent.prepareExit('replacement-parent-profile'),
      )
      await drainMicrotasks(scope)
      expect(replacementPrepare.state.settled).toBe(false)

      oldWrite.resolve({ success: true })
      await expect(oldPrepare.promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      await drainMicrotasks(scope)
      expect(scope.persistedDocument).toEqual(makeExpectedSavedDocument())
      expect(scope.achievementWriteAttempts).toHaveLength(1)
      expect(scope.userWriteAttempts).toHaveLength(1)
      expect(replacementPrepare.state.settled).toBe(false)
      expect(document.activeElement).toBe(sentinel)
      await expect(oldParent.prepareExit('old-parent-after-unmount'))
        .resolves.toEqual({ ok: false, code: 'EXIT_USER_VIEW_ENDED' })

      replacementProfileWrite.resolve({ ok: true })
      await expect(replacementPrepare.promise).resolves.toEqual({ ok: true })
      expect(scope.userWriteAttempts).toHaveLength(1)
      expect(scope.notifications).toEqual([])
      expect(scope.audioPlayCallCount()).toBe(0)
      expect(scope.currentHost).toBe(replacement.host)
    })

    await withScope(async (scope) => {
      scope.includeMissingCapabilityChild = true
      await mountUserView(scope, 'users-no-capability')
      expect(requireHost(scope).querySelector('[data-user-view-exit-no-capability="true"]')).not.toBeNull()
      await expect(requireParent(scope).prepareExit('missing-child-capability'))
        .resolves.toEqual({ ok: false, code: 'EXIT_CHILD_UNAVAILABLE' })
      expect(scope.userWriteAttempts).toHaveLength(0)
      expect(scope.achievementWriteAttempts).toHaveLength(0)
      expect(scope.router?.currentRoute.value.name).toBe('users-no-capability')
    })
  })
})
