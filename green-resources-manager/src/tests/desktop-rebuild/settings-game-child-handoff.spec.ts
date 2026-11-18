import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import alertService from '../../utils/AlertService'
import notificationService from '../../utils/NotificationService'

type SaveManagerInstance = typeof import('../../utils/SaveManager.ts').default
type ExitResult = { ok: true } | { ok: false; code: string }
type PickerKind = 'screenshots' | 'flash'
type NativeMethod = 'setScreenshotsDirectory' | 'selectExecutableFile'
type PromiseState =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}

interface DeferredControl {
  label: string
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}

interface SaveGate {
  started: Deferred<void>
  result: Deferred<boolean>
}

interface OwnedDescriptor {
  target: object
  key: PropertyKey
  descriptor: PropertyDescriptor | undefined
}

interface Notice {
  method: string
  args: unknown[]
}

interface Feedback {
  success: boolean
  errorMessage?: string
}

interface FixtureSettings extends Record<string, unknown> {
  context: { fixtureId: string; source: string; revision: number }
  game: { listPageSize: number; localeEmulatorPath: string }
  saveDataPath: string
  screenshotsPath: string
  screenshotLocation: string
  customFlashPlayerPath: string
  useBuiltInFlashPlayer: boolean
}

interface NativeCall {
  method: NativeMethod
  request: Deferred<unknown>
}

interface Actor {
  id: string
  fixture: FixtureSettings
  app: App | null
  host: HTMLDivElement | null
  publicInstance: object | null
  unmounted: boolean
  nativeResponses: Deferred<unknown>[]
  nativeCalls: NativeCall[]
  saveResponses: SaveGate[]
  saveCalls: unknown[]
  persistedEvents: unknown[]
  notices: Notice[]
  feedback: Feedback[]
  alerts: unknown[][]
  dataDirectoryPaths: string[]
}

interface PromiseObservation {
  label: string
  read(): PromiseState
}

interface OwnedScope {
  controls: DeferredControl[]
  actors: Actor[]
  actorsById: Map<string, Actor>
  publicOperations: Array<{ label: string; read(): PromiseState; drained: Promise<void> }>
  activeActor: Actor | null
  electronApi: Record<string, unknown> | null
  originalDescriptors: OwnedDescriptor[]
  originalLocalStorage: Map<string, string>
  originalSessionStorage: Map<string, string>
  originalRootAttributes: Map<string, string>
  originalActiveElement: HTMLElement | null
  originalLocale: ReturnType<typeof getCurrentLanguage>
  originalAppearanceDescriptors: OwnedDescriptor[]
  unhandledListener: EventListener | null
  unhandledRejections: string[]
  unscopedSaves: unknown[]
  unscopedNotices: Notice[]
  sqliteSaveCalls: number
  cleaned: boolean
}

const SYNTHETIC_SAVE_DATA_PATH = 'S:/__synthetic__/settings'
const BASE_CANONICAL_SETTINGS: FixtureSettings = {
  theme: 'auto',
  autoStart: false,
  minimizeToTray: true,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyUrl: 'https://synthetic.example/safety',
  safetyKeyShortcut: 'Esc',
  showWindowShortcut: 'F2',
  showWindowShortcutEnabled: false,
  customAppTitle: 'Synthetic title to preserve',
  customAppSubtitle: 'Synthetic subtitle to preserve',
  backgroundImagePath: '',
  saveDataLocation: 'custom',
  saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
  autoBackupEnabled: false,
  autoBackupInterval: 15,
  maxBackupCount: 7,
  screenshotKey: 'Ctrl+F12',
  screenshotLocation: 'custom',
  screenshotsPath: '',
  screenshotFormat: 'png',
  screenshotQuality: 90,
  screenshotNotification: true,
  autoOpenScreenshotFolder: false,
  smartWindowDetection: true,
  useBuiltInFlashPlayer: false,
  customFlashPlayerPath: '',
  videoPlayMode: 'internal',
  image: {
    listPageSize: 20,
    jpegQuality: 80,
    thumbnailSize: 200,
    cacheSize: 50,
    enableThumbnails: true,
    preloadCount: 3,
    hardwareAcceleration: true,
    renderQuality: 'high',
    detailPageSize: 50,
  },
  video: { listPageSize: 20 },
  audio: { listPageSize: 20 },
  game: { listPageSize: 20, localeEmulatorPath: '' },
  recommendations: { enabled: false },
  novel: {
    listPageSize: 20,
    defaultOpenMode: 'internal',
    readerSettings: {
      fontSize: 18,
      lineHeight: 1.6,
      fontFamily: 'Microsoft YaHei, sans-serif',
      backgroundColor: '#ffffff',
      textColor: '#333333',
      wordsPerPage: 1000,
      showProgress: true,
    },
  },
  autoCheckUpdates: true,
  autoDownloadUpdates: false,
  appearance: {
    themeId: 'auto',
    accent: '',
    density: 'comfortable',
    fontScale: 1,
    radius: 'medium',
    shadow: 'normal',
    background: {
      source: 'none',
      path: '',
      enabled: true,
      fit: 'cover',
      fixed: true,
      blur: 0,
      overlayOpacity: 0.45,
    },
  },
  context: {
    fixtureId: '',
    source: 'owned-in-memory',
    revision: 4,
  },
}

const APPEARANCE_STATE_KEYS = [
  'appearance',
  'resolvedTheme',
  'mediaQuery',
  'mediaListener',
  'disposed',
  'knownThemeIds',
]

let currentScope: OwnedScope | null = null
let saveManager: SaveManagerInstance
let SettingsViewComponent: Component | null = null

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new Error('The owned SettingsView fixture requires JSON-compatible values.')
  }
  return JSON.parse(serialized) as T
}

function createSettingsFixture(actorId: string): FixtureSettings {
  const fixture = cloneValue(BASE_CANONICAL_SETTINGS)
  fixture.context.fixtureId = actorId
  fixture.saveDataPath = SYNTHETIC_SAVE_DATA_PATH + '/' + actorId
  fixture.screenshotsPath = 'S:/__synthetic__/screenshots/' + actorId + '/before'
  fixture.customFlashPlayerPath = 'S:/__synthetic__/flash/' + actorId + '/before.exe'
  fixture.game.localeEmulatorPath = 'S:/__synthetic__/locale/' + actorId + '/LEProc.exe'
  Object.assign(fixture, {
    novelDefaultOpenMode: 'internal',
    novelFontSize: 18,
    novelLineHeight: 1.6,
    novelFontFamily: 'Microsoft YaHei, sans-serif',
    novelBackgroundColor: '#ffffff',
    novelTextColor: '#333333',
    novelWordsPerPage: 1000,
    novelShowProgress: true,
  })
  return fixture
}

function createActor(scope: OwnedScope, actorId: string): Actor {
  const actor: Actor = {
    id: actorId,
    fixture: createSettingsFixture(actorId),
    app: null,
    host: null,
    publicInstance: null,
    unmounted: false,
    nativeResponses: [],
    nativeCalls: [],
    saveResponses: [],
    saveCalls: [],
    persistedEvents: [],
    notices: [],
    feedback: [],
    alerts: [],
    dataDirectoryPaths: [],
  }
  scope.actors.push(actor)
  scope.actorsById.set(actor.id, actor)
  return actor
}

function expectedPersistedSnapshot(actor: Actor, kind: PickerKind, path: string): unknown {
  const expected = cloneValue(BASE_CANONICAL_SETTINGS) as Record<string, unknown>
  const context = expected.context as { fixtureId: string }
  context.fixtureId = actor.id
  expected.saveDataPath = actor.fixture.saveDataPath
  expected.game = {
    listPageSize: 20,
    localeEmulatorPath: actor.fixture.game.localeEmulatorPath,
  }
  expected.screenshotsPath = kind === 'screenshots'
    ? path
    : actor.fixture.screenshotsPath
  expected.customFlashPlayerPath = kind === 'flash'
    ? path
    : actor.fixture.customFlashPlayerPath
  return expected
}

function saveDescriptor(target: object, key: PropertyKey): OwnedDescriptor {
  return { target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) }
}

function restoreDescriptor(saved: OwnedDescriptor): void {
  if (saved.descriptor) Object.defineProperty(saved.target, saved.key, saved.descriptor)
  else Reflect.deleteProperty(saved.target, saved.key)
}

function captureStorage(storage: Storage): Map<string, string> {
  const values = new Map<string, string>()
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key === null) continue
    const value = storage.getItem(key)
    if (value !== null) values.set(key, value)
  }
  return values
}

function restoreStorage(storage: Storage, values: Map<string, string>): void {
  const currentKeys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null)
  for (const key of currentKeys) {
    if (!values.has(key)) storage.removeItem(key)
  }
  for (const [key, value] of values) storage.setItem(key, value)
}

function captureRootAttributes(): Map<string, string> {
  return new Map(Array.from(document.documentElement.attributes, (attribute) => [
    attribute.name,
    attribute.value,
  ]))
}

function restoreRootAttributes(values: Map<string, string>): void {
  for (const attribute of Array.from(document.documentElement.attributes)) {
    document.documentElement.removeAttribute(attribute.name)
  }
  for (const [name, value] of values) document.documentElement.setAttribute(name, value)
}

function createScope(): OwnedScope {
  const descriptorTargets = Array.from(new Set<object>([window, globalThis]))
  const originalDescriptors: OwnedDescriptor[] = [
    saveDescriptor(window, 'electronAPI'),
    ...descriptorTargets.flatMap((target) => [
      saveDescriptor(target, 'alert'),
      saveDescriptor(target, 'matchMedia'),
    ]),
  ]
  const appearanceTarget = appearanceManager as object
  return {
    controls: [],
    actors: [],
    actorsById: new Map(),
    publicOperations: [],
    activeActor: null,
    electronApi: null,
    originalDescriptors,
    originalLocalStorage: captureStorage(localStorage),
    originalSessionStorage: captureStorage(sessionStorage),
    originalRootAttributes: captureRootAttributes(),
    originalActiveElement: document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
    originalLocale: getCurrentLanguage(),
    originalAppearanceDescriptors: APPEARANCE_STATE_KEYS.map((key) =>
      saveDescriptor(appearanceTarget, key),
    ),
    unhandledListener: null,
    unhandledRejections: [],
    unscopedSaves: [],
    unscopedNotices: [],
    sqliteSaveCalls: 0,
    cleaned: false,
  }
}

function createDeferred<T>(
  scope: OwnedScope,
  label: string,
  fallback: () => T,
): Deferred<T> {
  let settled = false
  let releaseCalled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)
  const drained = promise.then(() => undefined, () => undefined)
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => {
    if (settled || releaseCalled) return
    releaseCalled = true
    try {
      resolve(fallback())
    } catch (error) {
      reject(error)
    }
  }
  scope.controls.push({
    label,
    release,
    drained,
    isSettled: () => settled,
  })
  return {
    promise,
    resolve,
    reject,
    release,
    drained,
    isSettled: () => settled,
  }
}

function withDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' exceeded the owned 1000ms deadline')), 1000)
  })
  return Promise.race([promise, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function flushBoundedUiWork(): Promise<void> {
  await withDeadline(flushPromises(), 'Vue promise drain')
  await withDeadline(nextTick(), 'Vue update')
  await withDeadline(Promise.resolve(), 'microtask drain')
  await withDeadline(flushPromises(), 'second Vue promise drain')
  await withDeadline(nextTick(), 'second Vue update')
}

async function withActor<T>(
  scope: OwnedScope,
  actor: Actor,
  operation: () => T | Promise<T>,
): Promise<T> {
  const previous = scope.activeActor
  scope.activeActor = actor
  try {
    return await operation()
  } finally {
    scope.activeActor = previous
  }
}

function requireActiveActor(scope: OwnedScope, boundary: string): Actor {
  if (!scope.activeActor) {
    throw new Error('The synthetic ' + boundary + ' boundary ran without an owned actor.')
  }
  return scope.activeActor
}

function recordNotice(scope: OwnedScope, method: string, args: unknown[]): void {
  const actor = scope.activeActor
  const notice = { method, args: [...args] }
  if (actor) actor.notices.push(notice)
  else scope.unscopedNotices.push(notice)
}

function installMatchMedia(): void {
  const fakeMatchMedia: typeof window.matchMedia = (query) => ({
    media: query,
    matches: false,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeMatchMedia,
  })
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeMatchMedia,
  })
}

function installElectronApi(scope: OwnedScope): void {
  const requireResponse = (method: NativeMethod): Promise<string | null> => {
    const actor = requireActiveActor(scope, method)
    const request = actor.nativeResponses.shift()
    if (!request) {
      throw new Error('No actor-owned deferred was queued for ' + method + '.')
    }
    actor.nativeCalls.push({ method, request })
    return request.promise as Promise<string | null>
  }
  const api = {
    sqliteSaveSettings: vi.fn(async () => {
      scope.sqliteSaveCalls += 1
      return { ok: true }
    }),
    sqliteGetSettings: vi.fn(async () => ({
      ok: true,
      settings: cloneValue(scope.activeActor?.fixture ?? BASE_CANONICAL_SETTINGS),
    })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
    getAppVersion: vi.fn(async () => '0.4.0'),
    getSaveDataDirectory: vi.fn(async () =>
      scope.activeActor?.fixture.saveDataPath ?? SYNTHETIC_SAVE_DATA_PATH,
    ),
    setSaveDataDirectory: vi.fn(async (directory: string) => ({
      success: true,
      directory,
    })),
    getScreenshotsDirectory: vi.fn(async () =>
      scope.activeActor?.fixture.screenshotsPath ?? 'S:/__synthetic__/screenshots/default',
    ),
    getAutoStart: vi.fn(async () => ({ success: true, enabled: false })),
    getMinimizeToTray: vi.fn(async () => ({ success: true, enabled: true })),
    setAutoStart: vi.fn(async (enabled: boolean) => ({ success: true, enabled })),
    setMinimizeToTray: vi.fn(async (enabled: boolean) => ({ success: true, enabled })),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    updateShowWindowShortcut: vi.fn(async (shortcut: string) => ({
      success: true,
      enabled: shortcut.length > 0,
    })),
    showNotification: vi.fn(() => undefined),
    databaseSnapshotCreate: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
    databaseSnapshotInspect: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
    databaseSnapshotOpenLast: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
    selectFolder: vi.fn(async () => ({ canceled: true })),
    selectFile: vi.fn(async () => null),
    selectExecutableFile: vi.fn(() => requireResponse('selectExecutableFile')),
    detectLocaleEmulator: vi.fn(async () => null),
    selectImageFile: vi.fn(async () => ({ canceled: true })),
    setScreenshotsDirectory: vi.fn(() => requireResponse('setScreenshotsDirectory')),
  }
  scope.electronApi = api
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function installSaveManagerBoundaries(scope: OwnedScope): void {
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => {
    const actor = requireActiveActor(scope, 'settings read')
    return cloneValue(actor.fixture) as Awaited<ReturnType<SaveManagerInstance['loadSettings']>>
  })
  vi.spyOn(saveManager, 'saveSettings').mockImplementation((settings) => {
    const snapshot = cloneValue(settings) as Record<string, unknown>
    const context = snapshot.context
    const fixtureId = typeof context === 'object' && context !== null
      ? Reflect.get(context, 'fixtureId')
      : undefined
    const actor = typeof fixtureId === 'string' ? scope.actorsById.get(fixtureId) : undefined
    if (!actor) {
      scope.unscopedSaves.push(snapshot)
      return Promise.resolve(false)
    }
    actor.saveCalls.push(snapshot)
    const gate = actor.saveResponses.shift()
    if (!gate) return Promise.resolve(true)
    gate.started.resolve(undefined)
    return gate.result.promise
  })
  vi.spyOn(saveManager, 'setDataDirectory').mockImplementation((directory) => {
    const actor = scope.activeActor
    if (actor && typeof directory === 'string') actor.dataDirectoryPaths.push(directory)
    return true
  })
}

function installNotificationBoundaries(scope: OwnedScope): void {
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation((success, errorMessage) => {
    const actor = scope.activeActor
    const feedback: Feedback = {
      success,
      ...(errorMessage === undefined || errorMessage === null
        ? {}
        : { errorMessage: String(errorMessage) }),
    }
    if (actor) actor.feedback.push(feedback)
    recordNotice(scope, 'autoSaveSettings', [
      success,
      ...(errorMessage === undefined || errorMessage === null ? [] : [errorMessage]),
    ])
    return null
  })
  vi.spyOn(notificationService, 'success').mockImplementation((...args) => {
    recordNotice(scope, 'success', args)
    return null
  })
  vi.spyOn(notificationService, 'error').mockImplementation((...args) => {
    recordNotice(scope, 'error', args)
    return null
  })
  vi.spyOn(notificationService, 'warning').mockImplementation((...args) => {
    recordNotice(scope, 'warning', args)
    return null
  })
  vi.spyOn(notificationService, 'info').mockImplementation((...args) => {
    recordNotice(scope, 'info', args)
    return null
  })
  vi.spyOn(notificationService, 'show').mockImplementation((...args) => {
    recordNotice(scope, 'show', args)
    return null
  })
  vi.spyOn(notificationService, 'toast').mockImplementation((...args) => {
    recordNotice(scope, 'toast', args)
    return null
  })
  vi.spyOn(alertService, 'show').mockImplementation((...args) => {
    const actor = scope.activeActor
    if (actor) actor.alerts.push(args)
    return Promise.resolve()
  })
}

function observeUnhandledRejections(scope: OwnedScope): void {
  const listener: EventListener = (event) => {
    scope.unhandledRejections.push(event.type)
    event.preventDefault()
  }
  scope.unhandledListener = listener
  window.addEventListener('unhandledrejection', listener, false)
}

function eventListenerCapture(options?: boolean | EventListenerOptions): boolean {
  return typeof options === 'boolean' ? options : options?.capture ?? false
}

function restoreAppearanceManager(scope: OwnedScope): void {
  const descriptorFor = (key: PropertyKey) =>
    scope.originalAppearanceDescriptors.find((entry) => entry.key === key)?.descriptor
  const originalMediaQuery = descriptorFor('mediaQuery')?.value as MediaQueryList | null | undefined
  const originalMediaListener = descriptorFor('mediaListener')?.value as
    ((event: MediaQueryListEvent) => void) | null | undefined
  const originalDisposed = descriptorFor('disposed')?.value
  try {
    appearanceManager.dispose()
  } finally {
    for (const saved of scope.originalAppearanceDescriptors) restoreDescriptor(saved)
    if (originalMediaQuery && originalMediaListener && originalDisposed === false) {
      originalMediaQuery.addEventListener('change', originalMediaListener as EventListener)
    }
  }
}

function restorePresentation(scope: OwnedScope): void {
  scope.activeActor = null
  restoreAppearanceManager(scope)
  restoreStorage(localStorage, scope.originalLocalStorage)
  restoreStorage(sessionStorage, scope.originalSessionStorage)
  restoreRootAttributes(scope.originalRootAttributes)
  setLanguage(scope.originalLocale)
  if (scope.originalActiveElement?.isConnected) scope.originalActiveElement.focus()
}

function requireHost(actor: Actor): HTMLDivElement {
  if (!actor.host) throw new Error('The owned SettingsView host is unavailable.')
  return actor.host
}

async function mountSettingsView(scope: OwnedScope, actorId: string): Promise<Actor> {
  if (!SettingsViewComponent) throw new Error('The real SettingsView component was not dynamically loaded.')
  const actor = createActor(scope, actorId)
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-game-child-handoff-' + actorId
  document.body.appendChild(host)
  actor.host = host

  const routeName = 'settings-game-child-handoff-' + actorId
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{
      path: '/',
      name: routeName,
      component: defineComponent({ template: '<div></div>' }),
    }],
  })
  await router.push({ name: routeName })
  await router.isReady()

  const app = createApp(SettingsViewComponent, {
    onSettingsSaved: (settings: unknown) => actor.persistedEvents.push(cloneValue(settings)),
  })
  app.use(router)
  app.use(FunUI)
  app.use(i18n)
  actor.app = app
  await withActor(scope, actor, async () => {
    const publicInstance = app.mount(host)
    if (!publicInstance) throw new Error('The real SettingsView did not mount.')
    actor.publicInstance = publicInstance as object
    await flushBoundedUiWork()
  })
  expect(host.querySelector('[data-testid="settings-page"]')).not.toBeNull()
  expect(host.querySelector('[data-testid="database-snapshot-create"]')).not.toBeNull()
  expect(actor.saveCalls).toEqual([])
  expect(actor.dataDirectoryPaths.every((path) => path.startsWith('S:/__synthetic__/'))).toBe(true)
  return actor
}

async function openRealGameCategory(scope: OwnedScope, actor: Actor): Promise<void> {
  const host = requireHost(actor)
  const gamesButton = host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="games"]',
  )
  if (!gamesButton) throw new Error('The real Games category button was not rendered.')
  expect(gamesButton.disabled).toBe(false)
  await withActor(scope, actor, () => gamesButton.click())
  await withActor(scope, actor, flushBoundedUiWork)
  expect(host.querySelector('[data-category="games"][aria-current="page"]')).not.toBeNull()
  expect(host.querySelector('.grm-desktop-game-settings-page')).not.toBeNull()
  expect(host.querySelector('[data-testid="launch-tools-empty"]')).not.toBeNull()
}

function requirePicker(actor: Actor, kind: PickerKind): {
  input: HTMLInputElement
  button: HTMLButtonElement
} {
  const host = requireHost(actor)
  const placeholder = kind === 'screenshots'
    ? '选择截图保存目录'
    : '选择Flash播放器exe文件'
  const input = host.querySelector<HTMLInputElement>(
    '.grm-desktop-game-settings-page .setting-item input.setting-input[readonly][placeholder="' +
      placeholder + '"]',
  )
  if (!input) throw new Error('The real GameSettings ' + kind + ' picker input was not rendered.')
  const row = input.closest('.setting-item')
  if (!row) throw new Error('The real GameSettings ' + kind + ' picker row was not rendered.')
  const title = kind === 'screenshots' ? '自定义截图目录' : '自定义Flash播放器'
  expect(row.textContent).toContain(title)
  const button = row.querySelector<HTMLButtonElement>('button.btn-browse')
  if (!button) throw new Error('The real GameSettings ' + kind + ' browse button was not rendered.')
  return { input, button }
}

async function startNativePicker(
  scope: OwnedScope,
  actor: Actor,
  kind: PickerKind,
  label: string,
): Promise<{ picker: { input: HTMLInputElement; button: HTMLButtonElement }; request: Deferred<unknown> }> {
  const picker = requirePicker(actor, kind)
  expect(picker.button.disabled).toBe(false)
  const method: NativeMethod = kind === 'screenshots'
    ? 'setScreenshotsDirectory'
    : 'selectExecutableFile'
  const request = createDeferred<unknown>(scope, label + ' native result', () => null)
  actor.nativeResponses.push(request)
  const beforeCount = actor.nativeCalls.length
  await withActor(scope, actor, () => picker.button.click())
  await withActor(scope, actor, flushBoundedUiWork)
  expect(actor.nativeCalls).toHaveLength(beforeCount + 1)
  expect(actor.nativeCalls[beforeCount].method).toBe(method)
  expect(actor.nativeCalls[beforeCount].request).toBe(request)
  expect(request.isSettled()).toBe(false)
  expect(actor.saveCalls).toEqual([])
  return { picker, request }
}

function queueParentSave(scope: OwnedScope, actor: Actor, label: string): SaveGate {
  const gate = {
    started: createDeferred<void>(scope, label + ' started', () => undefined),
    result: createDeferred<boolean>(scope, label + ' result', () => false),
  }
  actor.saveResponses.push(gate)
  return gate
}

function callPublicMethod(actor: Actor, methodName: string, args: unknown[] = []): unknown {
  if (!actor.publicInstance) throw new Error('The SettingsView public instance is unavailable.')
  const method = Reflect.get(actor.publicInstance, methodName)
  if (typeof method !== 'function') {
    throw new Error('The real SettingsView public method is missing: ' + methodName)
  }
  return Reflect.apply(method, actor.publicInstance, args)
}

function callPublicPromise(actor: Actor, methodName: string, args: unknown[] = []): Promise<unknown> {
  const result = callPublicMethod(actor, methodName, args)
  if ((typeof result !== 'object' && typeof result !== 'function') || result === null) {
    throw new Error('The real SettingsView method did not return a Promise: ' + methodName)
  }
  if (typeof Reflect.get(result, 'then') !== 'function') {
    throw new Error('The real SettingsView method did not return a Promise: ' + methodName)
  }
  return result as Promise<unknown>
}

function observePromise(
  scope: OwnedScope,
  promise: Promise<unknown>,
  label: string,
): PromiseObservation {
  let state: PromiseState = { status: 'pending' }
  const drained = promise.then(
    (value) => {
      state = { status: 'fulfilled', value }
    },
    (reason) => {
      state = { status: 'rejected', reason }
    },
  )
  scope.publicOperations.push({ label, read: () => state, drained })
  return { label, read: () => state }
}

function readExitResult(value: unknown): ExitResult {
  if (typeof value !== 'object' || value === null) {
    throw new Error('SettingsView returned a non-object exit result.')
  }
  if (Reflect.get(value, 'ok') === true) return { ok: true }
  const code = Reflect.get(value, 'code')
  if (Reflect.get(value, 'ok') === false && typeof code === 'string') {
    return { ok: false, code }
  }
  throw new Error('SettingsView returned an invalid exit result.')
}

function expectExit(probe: PromiseObservation, expected: ExitResult): void {
  const state = probe.read()
  if (state.status === 'pending') {
    throw new Error('The observed SettingsView operation is still pending: ' + probe.label)
  }
  if (state.status === 'rejected') {
    throw new Error('The observed SettingsView operation rejected: ' + probe.label)
  }
  expect(readExitResult(state.value)).toEqual(expected)
}

function expectPending(probe: PromiseObservation): void {
  expect(probe.read().status).toBe('pending')
}

function expectLockedControls(
  scope: OwnedScope,
  actor: Actor,
  kind: PickerKind,
): Promise<void> {
  return withActor(scope, actor, async () => {
    const host = requireHost(actor)
    const gamesButton = host.querySelector<HTMLButtonElement>(
      '.settings-category[data-category="games"]',
    )
    const generalButton = host.querySelector<HTMLButtonElement>(
      '.settings-category[data-category="general"]',
    )
    const picker = requirePicker(actor, kind)
    if (!gamesButton || !generalButton) {
      throw new Error('The real Settings category buttons were not rendered.')
    }
    expect(gamesButton.disabled).toBe(true)
    expect(generalButton.disabled).toBe(true)
    expect(picker.button.disabled).toBe(true)
    const nativeCount = actor.nativeCalls.length
    gamesButton.click()
    picker.button.click()
    await flushBoundedUiWork()
    expect(host.querySelector('[data-category="games"][aria-current="page"]')).not.toBeNull()
    expect(actor.nativeCalls).toHaveLength(nativeCount)
  })
}

function expectUnlockedControls(actor: Actor, kind: PickerKind): void {
  const host = requireHost(actor)
  expect(host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="games"]',
  )?.disabled).toBe(false)
  expect(host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="general"]',
  )?.disabled).toBe(false)
  expect(requirePicker(actor, kind).button.disabled).toBe(false)
}

function expectSnapshot(actor: Actor, index: number, kind: PickerKind, path: string): void {
  expect(actor.saveCalls[index]).toEqual(expectedPersistedSnapshot(actor, kind, path))
}

async function completeSuccessfulExit(
  scope: OwnedScope,
  actor: Actor,
  kind: PickerKind,
  attemptId: string,
  gate: SaveGate,
  prepare: PromiseObservation,
  expectedPath: string,
): Promise<void> {
  await withDeadline(gate.started.promise, 'parent final Boolean save start')
  expectPending(prepare)
  expectSnapshot(actor, actor.saveCalls.length - 1, kind, expectedPath)
  expect(actor.persistedEvents).toEqual([])
  expect(actor.feedback).toEqual([])
  await withActor(scope, actor, async () => {
    gate.result.resolve(true)
    await gate.result.drained
    await flushBoundedUiWork()
  })
  expectExit(prepare, { ok: true })
  expect(actor.persistedEvents).toEqual([
    expectedPersistedSnapshot(actor, kind, expectedPath),
  ])
  expect(actor.feedback).toEqual([{ success: true }])
  const commit = observePromise(
    scope,
    callPublicPromise(actor, 'commitExit', [attemptId]),
    'commit ' + attemptId,
  )
  await withActor(scope, actor, flushBoundedUiWork)
  expectExit(commit, { ok: true })
  expect(actor.nativeCalls).toHaveLength(1)
  expect(actor.saveCalls).toHaveLength(1)
  expect(scope.sqliteSaveCalls).toBe(0)
}

async function unmountActor(scope: OwnedScope, actor: Actor): Promise<void> {
  if (actor.unmounted) return
  actor.unmounted = true
  await withActor(scope, actor, async () => {
    try {
      actor.app?.unmount()
    } finally {
      actor.host?.remove()
    }
    await flushBoundedUiWork()
  })
}

function restorePresentationBetweenActors(scope: OwnedScope): void {
  restorePresentation(scope)
  setLanguage('zh-CN')
}

async function cleanupScope(scope: OwnedScope): Promise<void> {
  if (scope.cleaned) return
  scope.cleaned = true
  const cleanupErrors: unknown[] = []
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    deadlineTimer = setTimeout(
      () => reject(new Error('Owned SettingsView cleanup exceeded its 1000ms deadline')),
      1000,
    )
  })
  const cleanupOwnedWork = async () => {
    for (const actor of scope.actors.slice().reverse()) {
      try {
        await unmountActor(scope, actor)
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    for (const control of scope.controls) {
      try {
        control.release()
      } catch (error) {
        cleanupErrors.push(new Error('release ' + control.label + ': ' + String(error)))
      }
    }
    await Promise.all(scope.controls.map((control) => control.drained))
    await Promise.all(scope.publicOperations.map((operation) => operation.drained))
    await flushBoundedUiWork()
    for (const control of scope.controls) {
      if (!control.isSettled()) {
        cleanupErrors.push(new Error('Owned control remained pending: ' + control.label))
      }
    }
    for (const operation of scope.publicOperations) {
      const state = operation.read()
      if (state.status === 'pending') {
        cleanupErrors.push(new Error('Public SettingsView promise remained pending: ' + operation.label))
      } else if (state.status === 'rejected') {
        cleanupErrors.push(new Error('Public SettingsView promise rejected: ' + operation.label))
      }
    }
    if (scope.unhandledRejections.length > 0) {
      cleanupErrors.push(new Error('An unhandled rejection was observed in the owned fixture.'))
    }
  }

  try {
    await Promise.race([cleanupOwnedWork(), deadline])
  } catch (error) {
    cleanupErrors.push(error)
  } finally {
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
    if (scope.unhandledListener) {
      try {
        window.removeEventListener('unhandledrejection', scope.unhandledListener, false)
        const adds = vi.mocked(window.addEventListener).mock.calls.filter(
          ([type, listener]) =>
            type === 'unhandledrejection' && listener === scope.unhandledListener,
        )
        const removes = vi.mocked(window.removeEventListener).mock.calls.filter(
          ([type, listener]) =>
            type === 'unhandledrejection' && listener === scope.unhandledListener,
        )
        if (adds.length !== 1 || removes.length !== 1) {
          cleanupErrors.push(new Error('The owned unhandledrejection listener add/remove pair was not exact.'))
        }
        if (adds.some(([, , options]) => eventListenerCapture(options) !== false)
            || removes.some(([, , options]) => eventListenerCapture(options) !== false)) {
          cleanupErrors.push(new Error('The owned unhandledrejection listener capture value changed.'))
        }
      } catch (error) {
        cleanupErrors.push(new Error('remove owned unhandledrejection listener: ' + String(error)))
      }
    }
    try {
      vi.restoreAllMocks()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      restorePresentation(scope)
    } catch (error) {
      cleanupErrors.push(error)
    }
    for (const saved of scope.originalDescriptors.slice().reverse()) {
      try {
        restoreDescriptor(saved)
      } catch (error) {
        cleanupErrors.push(new Error('restore owned descriptor: ' + String(error)))
      }
    }
    if (cleanupErrors.length > 0) {
      throw new Error(cleanupErrors.map((error) => String(error)).join('\n'))
    }
  }
}

beforeEach(async () => {
  const scope = createScope()
  currentScope = scope
  setLanguage('zh-CN')
  installMatchMedia()
  installElectronApi(scope)
  const alert: typeof window.alert = (...args) => {
    const actor = scope.activeActor
    if (actor) actor.alerts.push(args)
  }
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: alert,
  })
  const listenerTargets = Array.from(new Set<object>([window, globalThis]))
  for (const target of listenerTargets) {
    vi.spyOn(target as Window, 'addEventListener')
    vi.spyOn(target as Window, 'removeEventListener')
  }
  observeUnhandledRejections(scope)

  saveManager = (await import('../../utils/SaveManager.ts')).default
  installSaveManagerBoundaries(scope)
  installNotificationBoundaries(scope)
  if (!SettingsViewComponent) {
    SettingsViewComponent = (await import('../../pages/SettingsView.vue')).default
  }
})

afterEach(async () => {
  if (currentScope) await cleanupScope(currentScope)
  currentScope = null
})

describe('SettingsView真实Game设置父级与截图/Flash选择器交接', () => {
  it('真实截图Picker完成后只由父级最终Boolean保存确认并提交', async () => {
    const scope = currentScope
    if (!scope) throw new Error('The owned SettingsView scope was not initialized.')
    try {
      const actor = await mountSettingsView(scope, 'screenshot-confirm')
      await openRealGameCategory(scope, actor)
      const { picker, request } = await startNativePicker(
        scope,
        actor,
        'screenshots',
        'screenshot-confirm',
      )
      const selectedPath = 'S:/__synthetic__/screenshots/screenshot-confirm/selected folder'
      const finalSave = queueParentSave(scope, actor, 'screenshot parent save')
      const attemptId = 'screenshot-parent-confirm'
      const firstPreparePromise = callPublicPromise(actor, 'prepareExit', [attemptId])
      const prepare = observePromise(scope, firstPreparePromise, 'screenshot parent prepare')
      const samePreparePromise = callPublicPromise(actor, 'prepareExit', [attemptId])
      const busy = observePromise(
        scope,
        callPublicPromise(actor, 'prepareExit', ['screenshot-parent-other']),
        'screenshot other attempt',
      )
      await withActor(scope, actor, flushBoundedUiWork)
      expectPending(prepare)
      expect(samePreparePromise).toBe(firstPreparePromise)
      expectExit(busy, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      await expectLockedControls(scope, actor, 'screenshots')
      expect(actor.saveCalls).toEqual([])
      expect(actor.persistedEvents).toEqual([])

      await withActor(scope, actor, async () => {
        request.resolve(selectedPath)
        await request.drained
        await flushBoundedUiWork()
      })
      expect(picker.input.value).toBe(selectedPath)
      expectPending(prepare)
      await withDeadline(finalSave.started.promise, 'screenshot parent save start')
      expectPending(prepare)
      expectSnapshot(actor, 0, 'screenshots', selectedPath)
      expect(actor.persistedEvents).toEqual([])
      expect(actor.feedback).toEqual([])
      await withActor(scope, actor, async () => {
        finalSave.result.resolve(true)
        await finalSave.result.drained
        await flushBoundedUiWork()
      })
      expectExit(prepare, { ok: true })
      expect(actor.persistedEvents).toEqual([
        expectedPersistedSnapshot(actor, 'screenshots', selectedPath),
      ])
      expect(actor.feedback).toEqual([{ success: true }])
      const commit = observePromise(
        scope,
        callPublicPromise(actor, 'commitExit', [attemptId]),
        'screenshot parent commit',
      )
      await withActor(scope, actor, flushBoundedUiWork)
      expectExit(commit, { ok: true })
      expect(actor.nativeCalls).toHaveLength(1)
      expect(actor.saveCalls).toHaveLength(1)
      expect(scope.sqliteSaveCalls).toBe(0)
    } finally {
      await cleanupScope(scope)
    }
  })

  it('外置Flash真实exe Picker回灌Game设置并等待父级最终Boolean保存', async () => {
    const scope = currentScope
    if (!scope) throw new Error('The owned SettingsView scope was not initialized.')
    try {
      const actor = await mountSettingsView(scope, 'external-flash-confirm')
      await openRealGameCategory(scope, actor)
      const { picker, request } = await startNativePicker(
        scope,
        actor,
        'flash',
        'external-flash-confirm',
      )
      const selectedPath = 'S:/__synthetic__/flash/external-flash-confirm/Custom Player.exe'
      const finalSave = queueParentSave(scope, actor, 'Flash parent save')
      const attemptId = 'flash-parent-confirm'
      const firstPreparePromise = callPublicPromise(actor, 'prepareExit', [attemptId])
      const prepare = observePromise(scope, firstPreparePromise, 'Flash parent prepare')
      const sameIdPreparePromise = callPublicPromise(actor, 'prepareExit', [attemptId])
      expect(sameIdPreparePromise).toBe(firstPreparePromise)
      const busy = observePromise(
        scope,
        callPublicPromise(actor, 'prepareExit', ['flash-parent-other']),
        'Flash other attempt while native result is held',
      )
      await withActor(scope, actor, flushBoundedUiWork)
      expectPending(prepare)
      expectExit(busy, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      await expectLockedControls(scope, actor, 'flash')
      expect(actor.nativeCalls).toHaveLength(1)
      expect(actor.saveCalls).toEqual([])

      await withActor(scope, actor, async () => {
        request.resolve(selectedPath)
        await request.drained
        await flushBoundedUiWork()
      })
      expect(picker.input.value).toBe(selectedPath)
      expectPending(prepare)
      await withDeadline(finalSave.started.promise, 'Flash parent save start')
      expectSnapshot(actor, 0, 'flash', selectedPath)
      expect(actor.persistedEvents).toEqual([])
      expect(actor.feedback).toEqual([])
      await withActor(scope, actor, async () => {
        finalSave.result.resolve(true)
        await finalSave.result.drained
        await flushBoundedUiWork()
      })
      expectExit(prepare, { ok: true })
      expect(actor.persistedEvents).toEqual([
        expectedPersistedSnapshot(actor, 'flash', selectedPath),
      ])
      expect(actor.feedback).toEqual([{ success: true }])
      const commit = observePromise(
        scope,
        callPublicPromise(actor, 'commitExit', [attemptId]),
        'Flash parent commit',
      )
      await withActor(scope, actor, flushBoundedUiWork)
      expectExit(commit, { ok: true })
      expect(actor.nativeCalls).toHaveLength(1)
      expect(actor.saveCalls).toHaveLength(1)
      expect(scope.sqliteSaveCalls).toBe(0)
    } finally {
      await cleanupScope(scope)
    }
  })

  it('截图最终保存false与reject保留失败lease，abort后显式新attempt保存同一选择', async () => {
    const variants: Array<{ name: string; kind: 'false' | 'reject' }> = [
      { name: 'false', kind: 'false' },
      { name: 'reject', kind: 'reject' },
    ]
    const scope = currentScope
    if (!scope) throw new Error('The owned SettingsView scope was not initialized.')
    try {
      for (const variant of variants) {
        const actor = await mountSettingsView(scope, 'screenshot-save-' + variant.name)
        await openRealGameCategory(scope, actor)
        const { picker, request } = await startNativePicker(
          scope,
          actor,
          'screenshots',
          'screenshot-save-' + variant.name,
        )
        const selectedPath = 'S:/__synthetic__/screenshots/save-' + variant.name + '/selected'
        const firstSave = queueParentSave(scope, actor, 'first parent save ' + variant.name)
        const attemptId = 'screenshot-first-' + variant.name
        const prepare = observePromise(
          scope,
          callPublicPromise(actor, 'prepareExit', [attemptId]),
          'first screenshot prepare ' + variant.name,
        )
        await withActor(scope, actor, flushBoundedUiWork)
        expectPending(prepare)
        await withActor(scope, actor, async () => {
          request.resolve(selectedPath)
          await request.drained
          await flushBoundedUiWork()
        })
        await withDeadline(firstSave.started.promise, 'failed parent save start')
        expectPending(prepare)
        expectSnapshot(actor, 0, 'screenshots', selectedPath)
        expect(actor.persistedEvents).toEqual([])
        expect(actor.feedback).toEqual([])
        await withActor(scope, actor, async () => {
          if (variant.kind === 'false') firstSave.result.resolve(false)
          else firstSave.result.reject(new Error('synthetic final settings save rejection'))
          await firstSave.result.drained
          await flushBoundedUiWork()
        })
        expectExit(prepare, { ok: false, code: 'EXIT_SAVE_FAILED' })
        expect(actor.persistedEvents).toEqual([])
        expect(actor.feedback).toEqual([
          variant.kind === 'false'
            ? { success: false }
            : { success: false, errorMessage: 'synthetic final settings save rejection' },
        ])

        const failedCommit = observePromise(
          scope,
          callPublicPromise(actor, 'commitExit', [attemptId]),
          'commit failed screenshot attempt ' + variant.name,
        )
        const busy = observePromise(
          scope,
          callPublicPromise(actor, 'prepareExit', ['screenshot-busy-' + variant.name]),
          'different attempt during failed lease ' + variant.name,
        )
        await withActor(scope, actor, flushBoundedUiWork)
        expectExit(failedCommit, { ok: false, code: 'EXIT_NOT_PREPARED' })
        expectExit(busy, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
        await expectLockedControls(scope, actor, 'screenshots')
        expect(picker.input.value).toBe(selectedPath)
        expect(actor.nativeCalls).toHaveLength(1)
        expect(actor.saveCalls).toHaveLength(1)

        const abortResult = await withActor(scope, actor, () =>
          callPublicMethod(actor, 'abortExit', [attemptId]),
        )
        expect(readExitResult(abortResult)).toEqual({ ok: true })
        await withActor(scope, actor, flushBoundedUiWork)
        expectUnlockedControls(actor, 'screenshots')
        expect(picker.input.value).toBe(selectedPath)
        const stale = observePromise(
          scope,
          callPublicPromise(actor, 'prepareExit', [attemptId]),
          'retired screenshot attempt ' + variant.name,
        )
        await withActor(scope, actor, flushBoundedUiWork)
        expectExit(stale, { ok: false, code: 'STALE_EXIT_ATTEMPT' })

        const retrySave = queueParentSave(scope, actor, 'retry parent save ' + variant.name)
        const retryId = 'screenshot-retry-' + variant.name
        const retryPrepare = observePromise(
          scope,
          callPublicPromise(actor, 'prepareExit', [retryId]),
          'retry screenshot prepare ' + variant.name,
        )
        await withActor(scope, actor, flushBoundedUiWork)
        await withDeadline(retrySave.started.promise, 'explicit retry parent save start')
        expectPending(retryPrepare)
        expect(actor.saveCalls).toHaveLength(2)
        expectSnapshot(actor, 0, 'screenshots', selectedPath)
        expectSnapshot(actor, 1, 'screenshots', selectedPath)
        expect(actor.nativeCalls).toHaveLength(1)
        expect(actor.persistedEvents).toEqual([])
        await withActor(scope, actor, async () => {
          retrySave.result.resolve(true)
          await retrySave.result.drained
          await flushBoundedUiWork()
        })
        expectExit(retryPrepare, { ok: true })
        expect(actor.persistedEvents).toEqual([
          expectedPersistedSnapshot(actor, 'screenshots', selectedPath),
        ])
        expect(actor.feedback).toEqual([
          variant.kind === 'false'
            ? { success: false }
            : { success: false, errorMessage: 'synthetic final settings save rejection' },
          { success: true },
        ])
        const retryCommit = observePromise(
          scope,
          callPublicPromise(actor, 'commitExit', [retryId]),
          'retry screenshot commit ' + variant.name,
        )
        await withActor(scope, actor, flushBoundedUiWork)
        expectExit(retryCommit, { ok: true })
        expect(actor.nativeCalls).toHaveLength(1)
        expect(actor.saveCalls).toHaveLength(2)
        await unmountActor(scope, actor)
        restorePresentationBetweenActors(scope)
      }
      expect(scope.sqliteSaveCalls).toBe(0)
      expect(scope.unscopedSaves).toEqual([])
    } finally {
      await cleanupScope(scope)
    }
  })

  it('Flash A卸载后迟到string畸形reject均不污染先完成的真实父B', async () => {
    const variants: Array<
      | { name: string; kind: 'string'; value: unknown }
      | { name: string; kind: 'malformed'; value: unknown }
      | { name: string; kind: 'reject'; value: Error }
    > = [
      {
        name: 'late-string',
        kind: 'string',
        value: 'S:/__synthetic__/flash/late-string/Late Player.exe',
      },
      { name: 'late-malformed', kind: 'malformed', value: { unexpected: true } },
      { name: 'late-reject', kind: 'reject', value: new Error('synthetic late Flash rejection') },
    ]
    const scope = currentScope
    if (!scope) throw new Error('The owned SettingsView scope was not initialized.')
    try {
      for (const variant of variants) {
        const actorA = await mountSettingsView(scope, 'flash-a-' + variant.name)
        await openRealGameCategory(scope, actorA)
        const { picker: pickerA, request: requestA } = await startNativePicker(
          scope,
          actorA,
          'flash',
          'Flash A ' + variant.name,
        )
        const originalAValue = pickerA.input.value
        const attemptAId = 'flash-a-' + variant.name
        const prepareA = observePromise(
          scope,
          callPublicPromise(actorA, 'prepareExit', [attemptAId]),
          'Flash A prepare ' + variant.name,
        )
        await withActor(scope, actorA, flushBoundedUiWork)
        expectPending(prepareA)
        expect(actorA.saveCalls).toEqual([])
        const aEventsBeforeEnd = cloneValue(actorA.persistedEvents)
        const aNoticesBeforeLate = cloneValue(actorA.notices)
        const aFeedbackBeforeLate = cloneValue(actorA.feedback)
        const aAlertsBeforeLate = cloneValue(actorA.alerts)

        await unmountActor(scope, actorA)
        await withActor(scope, actorA, flushBoundedUiWork)
        expectExit(prepareA, { ok: false, code: 'EXIT_OWNER_ENDED' })
        const endedAgain = observePromise(
          scope,
          callPublicPromise(actorA, 'prepareExit', [attemptAId + '-new']),
          'new Flash A attempt after unmount ' + variant.name,
        )
        await withActor(scope, actorA, flushBoundedUiWork)
        expectExit(endedAgain, { ok: false, code: 'EXIT_OWNER_ENDED' })
        restorePresentationBetweenActors(scope)

        const actorB = await mountSettingsView(scope, 'screenshot-b-' + variant.name)
        await openRealGameCategory(scope, actorB)
        const { picker: pickerB, request: requestB } = await startNativePicker(
          scope,
          actorB,
          'screenshots',
          'screenshot B ' + variant.name,
        )
        const selectedBPath =
          'S:/__synthetic__/screenshots/screenshot-b-' + variant.name + '/selected'
        const saveB = queueParentSave(scope, actorB, 'Screenshot B save ' + variant.name)
        const attemptBId = 'screenshot-b-' + variant.name
        const prepareB = observePromise(
          scope,
          callPublicPromise(actorB, 'prepareExit', [attemptBId]),
          'Screenshot B prepare ' + variant.name,
        )
        await withActor(scope, actorB, flushBoundedUiWork)
        expectPending(prepareB)
        await withActor(scope, actorB, async () => {
          requestB.resolve(selectedBPath)
          await requestB.drained
          await flushBoundedUiWork()
        })
        expect(pickerB.input.value).toBe(selectedBPath)
        await completeSuccessfulExit(scope, actorB, 'screenshots', attemptBId, saveB, prepareB, selectedBPath)
        const bEventsBeforeLateA = cloneValue(actorB.persistedEvents)
        const bNoticesBeforeLateA = cloneValue(actorB.notices)
        const bFeedbackBeforeLateA = cloneValue(actorB.feedback)
        const bSavesBeforeLateA = cloneValue(actorB.saveCalls)
        const bNativeCountBeforeLateA = actorB.nativeCalls.length
        const bPathBeforeLateA = pickerB.input.value
        const callerFocusAnchor = document.createElement('button')
        callerFocusAnchor.type = 'button'
        callerFocusAnchor.setAttribute('aria-label', 'Caller focus anchor')
        requireHost(actorB).appendChild(callerFocusAnchor)
        expect(callerFocusAnchor.isConnected).toBe(true)
        expect(callerFocusAnchor.disabled).toBe(false)
        expect(callerFocusAnchor.closest('.grm-desktop-game-settings-page')).toBeNull()
        await withActor(scope, actorB, () => callerFocusAnchor.focus())
        expect(document.activeElement).toBe(callerFocusAnchor)
        expect(pickerB.button.disabled).toBe(true)

        await withActor(scope, actorA, async () => {
          if (variant.kind === 'reject') requestA.reject(variant.value)
          else requestA.resolve(variant.value)
          await requestA.drained
          await flushBoundedUiWork()
        })
        expect(pickerA.input.value).toBe(originalAValue)
        expect(actorA.persistedEvents).toEqual(aEventsBeforeEnd)
        expect(actorA.notices).toEqual(aNoticesBeforeLate)
        expect(actorA.feedback).toEqual(aFeedbackBeforeLate)
        expect(actorA.alerts).toEqual(aAlertsBeforeLate)
        expect(actorA.saveCalls).toEqual([])
        expect(actorA.nativeCalls).toHaveLength(1)
        expect(actorB.persistedEvents).toEqual(bEventsBeforeLateA)
        expect(actorB.notices).toEqual(bNoticesBeforeLateA)
        expect(actorB.feedback).toEqual(bFeedbackBeforeLateA)
        expect(actorB.saveCalls).toEqual(bSavesBeforeLateA)
        expect(actorB.nativeCalls).toHaveLength(bNativeCountBeforeLateA)
        expect(pickerB.input.value).toBe(bPathBeforeLateA)
        expect(pickerB.button.disabled).toBe(true)
        expect(document.activeElement).toBe(callerFocusAnchor)
        expect(scope.sqliteSaveCalls).toBe(0)
        await unmountActor(scope, actorB)
        expect(callerFocusAnchor.isConnected).toBe(false)
        restorePresentationBetweenActors(scope)
      }
      expect(scope.unscopedSaves).toEqual([])
    } finally {
      await cleanupScope(scope)
    }
  })
})

