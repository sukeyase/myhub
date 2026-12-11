import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import alertService from '../../utils/AlertService'
import notificationService from '../../utils/NotificationService'
import { onRendererEvent } from '../../services/rendererEventBus'

type SaveManagerInstance = typeof import('../../utils/SaveManager.ts').default
type ExitResult = { ok: true } | { ok: false; code: string }
type PromiseSettlement =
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

interface ProbeObserver {
  label: string
  read(): PromiseSettlement
}

interface OwnedApp {
  app: App
  host: HTMLDivElement
}

interface MountedSettingsView extends OwnedApp {
  publicInstance: object
  saveStart: number
  readStart: number
  settingsSavedSnapshots: unknown[]
}

interface NotificationCall {
  method: string
  args: unknown[]
}

interface OwnedUnhandledListener {
  type: 'unhandledrejection'
  listener: EventListener
  capture: boolean
}

interface AutoSaveFeedback {
  success: boolean
  errorMessage?: string
}

type ToolMode = 'browse' | 'detect'
type ToolOutcome =
  | { kind: 'value'; value: string | null }
  | { kind: 'error'; error: Error }

const SYNTHETIC_SAVE_DATA_PATH = 'S:/synthetic-settings'
const VALID_BROWSE_PATH = 'S:/fixture/Locale Emulator/LEProc.exe'
const VALID_DETECT_PATH = 'S:/fixture/detected/LEProc.exe'
const VALID_RETRY_PATH = 'S:/fixture/retry/LEProc.exe'
const SYNTHETIC_FINAL_SAVE_REJECTION = 'synthetic final settings save rejection'
const SYNTHETIC_BROWSE_REJECTION = 'synthetic executable browse rejection'
const SYNTHETIC_DETECT_REJECTION = 'synthetic locale detection rejection'

const CANONICAL_SETTINGS_WITH_EMPTY_GAME_PATH = {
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
  screenshotLocation: 'default',
  screenshotsPath: '',
  screenshotFormat: 'png',
  screenshotQuality: 90,
  screenshotNotification: true,
  autoOpenScreenshotFolder: false,
  smartWindowDetection: true,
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
    fixtureId: 'settings-game-parent-handoff',
    source: 'owned-in-memory',
    revision: 4,
  },
}

let saveManager: SaveManagerInstance
let SettingsViewComponent: Component | null = null
let electronApi: ReturnType<typeof installElectronApi> | null = null
let ownedApps: OwnedApp[] = []
let ownedControls: DeferredControl[] = []
let queuedSaveResponses: Deferred<boolean>[] = []
let queuedBrowseResponses: Array<Promise<string | null>> = []
let queuedDetectResponses: Array<Promise<string | null>> = []
let ownedProbes: ProbeObserver[] = []
let ownedUnhandledListeners: OwnedUnhandledListener[] = []
let unhandledListenerCallThroughSpiesInstalled = false
let externalSaveSnapshots: unknown[] = []
let externalReadCalls = 0
let sqliteSaveCalls = 0
let setDataDirectoryCalls: string[] = []
let notificationCalls: NotificationCall[] = []
let autoSaveFeedback: AutoSaveFeedback[] = []
let unhandledRejections: string[] = []
let customPagesUpdatedCount = 0
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalWindowAlertDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLocalStorage = new Map<string, string>()
let originalSessionStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null
let customPagesUpdatedUnsubscribe: (() => void) | null = null

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new Error('The owned SettingsView fixture requires JSON-compatible values.')
  }
  return JSON.parse(serialized) as T
}

function createSettingsFixture() {
  return {
    ...cloneValue(CANONICAL_SETTINGS_WITH_EMPTY_GAME_PATH),
    novelDefaultOpenMode: 'internal',
    novelFontSize: 18,
    novelLineHeight: 1.6,
    novelFontFamily: 'Microsoft YaHei, sans-serif',
    novelBackgroundColor: '#ffffff',
    novelTextColor: '#333333',
    novelWordsPerPage: 1000,
    novelShowProgress: true,
  }
}

function expectedCanonicalSnapshot(localeEmulatorPath: string) {
  return {
    ...cloneValue(CANONICAL_SETTINGS_WITH_EMPTY_GAME_PATH),
    game: { listPageSize: 20, localeEmulatorPath },
  }
}

function restoreOwnDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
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

const ROOT_APPEARANCE_ATTRIBUTES = [
  'data-theme',
  'data-theme-pack',
  'data-color-scheme',
  'data-density',
  'data-radius',
  'data-shadow',
  'lang',
]

function captureRootAttributes(): Map<string, string | null> {
  return new Map(ROOT_APPEARANCE_ATTRIBUTES.map((name) => [
    name,
    document.documentElement.getAttribute(name),
  ]))
}

function restoreRootAttributes(values: Map<string, string | null>): void {
  for (const [name, value] of values) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
  if (originalRootStyle === null) document.documentElement.removeAttribute('style')
  else document.documentElement.setAttribute('style', originalRootStyle)
}

function createDeferred<T>(label: string, fallback: () => T): Deferred<T> {
  let settled = false
  let releaseCalled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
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
  const isSettled = () => settled
  ownedControls.push({ label, release, drained, isSettled })
  return { promise, resolve, reject, release, drained, isSettled }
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

function installElectronApi() {
  const api = {
    sqliteSaveSettings: vi.fn(async () => {
      sqliteSaveCalls += 1
      return { ok: true }
    }),
    sqliteGetSettings: vi.fn(async () => ({
      ok: true,
      settings: createSettingsFixture(),
    })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
    getAppVersion: vi.fn(async () => '0.4.0'),
    getSaveDataDirectory: vi.fn(async () => SYNTHETIC_SAVE_DATA_PATH),
    setSaveDataDirectory: vi.fn(async () => ({ success: true, directory: SYNTHETIC_SAVE_DATA_PATH })),
    getScreenshotsDirectory: vi.fn(async () => 'S:/synthetic-screenshots'),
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
    selectFile: vi.fn(async () => ({ canceled: true })),
    selectExecutableFile: vi.fn(() => queuedBrowseResponses.shift() ?? Promise.resolve(null)),
    detectLocaleEmulator: vi.fn(() => queuedDetectResponses.shift() ?? Promise.resolve(null)),
    selectImageFile: vi.fn(async () => ({ canceled: true })),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
  return api
}

function requireElectronApi(): ReturnType<typeof installElectronApi> {
  if (!electronApi) throw new Error('The owned synthetic Electron API was not installed.')
  return electronApi
}

function installSaveManagerBoundaries(): void {
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => {
    externalReadCalls += 1
    return { ok: true, source: 'stored', settings: createSettingsFixture() }
  })
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation((settings) => {
    externalSaveSnapshots.push(cloneValue(settings))
    return queuedSaveResponses.shift()?.promise ?? Promise.resolve(true)
  })
  vi.spyOn(saveManager, 'setDataDirectory').mockImplementation((path) => {
    setDataDirectoryCalls.push(path)
    return true
  })
}

function installNotificationBoundaries(): void {
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation((success, errorMessage) => {
    autoSaveFeedback.push({
      success,
      ...(errorMessage === undefined || errorMessage === null ? {} : { errorMessage }),
    })
    notificationCalls.push({
      method: 'autoSaveSettings',
      args: [success, ...(errorMessage === undefined || errorMessage === null ? [] : [errorMessage])],
    })
    return null
  })
  vi.spyOn(notificationService, 'success').mockImplementation((...args) => {
    notificationCalls.push({ method: 'success', args })
    return null
  })
  vi.spyOn(notificationService, 'error').mockImplementation((...args) => {
    notificationCalls.push({ method: 'error', args })
    return null
  })
  vi.spyOn(notificationService, 'warning').mockImplementation((...args) => {
    notificationCalls.push({ method: 'warning', args })
    return null
  })
  vi.spyOn(notificationService, 'info').mockImplementation((...args) => {
    notificationCalls.push({ method: 'info', args })
    return null
  })
  vi.spyOn(notificationService, 'show').mockImplementation((...args) => {
    notificationCalls.push({ method: 'show', args })
    return null
  })
  vi.spyOn(notificationService, 'toast').mockImplementation((...args) => {
    notificationCalls.push({ method: 'toast', args })
    return null
  })
}

function installAlertBoundary(): void {
  const fakeAlert: typeof window.alert = () => undefined
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeAlert,
  })
  vi.spyOn(alertService, 'show').mockImplementation(() => Promise.resolve())
}

function createOwnedHost(owner: string): HTMLDivElement {
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-game-parent-handoff-' + owner
  document.body.appendChild(host)
  return host
}

async function flushBoundedUiWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await Promise.resolve()
  await flushPromises()
  await nextTick()
}

async function mountSettingsView(owner: string): Promise<MountedSettingsView> {
  if (!SettingsViewComponent) throw new Error('The real SettingsView component was not dynamically loaded.')
  const host = createOwnedHost(owner)
  const routeName = 'settings-game-parent-handoff-' + owner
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

  const saveStart = externalSaveSnapshots.length
  const readStart = externalReadCalls
  const settingsSavedSnapshots: unknown[] = []
  const app = createApp(SettingsViewComponent, {
    onSettingsSaved: (settings: unknown) => settingsSavedSnapshots.push(cloneValue(settings)),
  })
  app.use(router)
  app.use(FunUI)
  app.use(i18n)
  const owned: OwnedApp = { app, host }
  ownedApps.push(owned)
  const publicInstance = app.mount(host)
  if (!publicInstance) throw new Error('The real SettingsView did not mount.')

  await flushBoundedUiWork()
  const mounted: MountedSettingsView = {
    ...owned,
    publicInstance,
    saveStart,
    readStart,
    settingsSavedSnapshots,
  }
  expect(host.querySelector('[data-testid="settings-page"]')).not.toBeNull()
  expect(externalReadCalls).toBeGreaterThan(readStart)
  expect(saveCallsFor(mounted)).toEqual([])
  requireRealInitialSettingsChildren(mounted)
  for (const methodName of ['prepareExit', 'commitExit', 'abortExit']) {
    if (typeof Reflect.get(publicInstance, methodName) !== 'function') {
      throw new Error('The real SettingsView public lifecycle method is missing: ' + methodName)
    }
  }
  return mounted
}

function requireRealInitialSettingsChildren(mounted: MountedSettingsView): void {
  const snapshotButton = mounted.host.querySelector<HTMLButtonElement>(
    '[data-testid="database-snapshot-create"]',
  )
  if (!snapshotButton) throw new Error('The real initial GeneralSettings child was not rendered.')

  const pickerInputs = Array.from(
    mounted.host.querySelectorAll<HTMLInputElement>('.setting-item input.setting-input[readonly]'),
  )
  const saveDataPickerInput = pickerInputs.find((input) => input.value.includes(SYNTHETIC_SAVE_DATA_PATH))
  if (!saveDataPickerInput) {
    throw new Error('The real GeneralSettings child did not render the owned synthetic SaveData path.')
  }
  if (!saveDataPickerInput.closest('.setting-item')?.querySelector('button.btn-browse')) {
    throw new Error('The real synthetic SaveData browse control was not rendered.')
  }
  if (setDataDirectoryCalls.length === 0
      || !setDataDirectoryCalls.every((path) => path.startsWith(SYNTHETIC_SAVE_DATA_PATH))) {
    throw new Error('SettingsView used a data directory outside the synthetic fixture.')
  }
}

function requireRealGameSettings(mounted: MountedSettingsView): void {
  const gamePage = mounted.host.querySelector('.grm-desktop-game-settings-page')
  if (!gamePage) throw new Error('The real GameSettings page was not rendered.')
  if (!gamePage.querySelector('.grm-desktop-game-settings-custom-row--locale')) {
    throw new Error('The real locale emulator controls were not rendered.')
  }
  if (!gamePage.querySelector('button.btn-browse')
      || !gamePage.querySelector('button.btn-detect')) {
    throw new Error('The real GameSettings Browse and Detect buttons were not rendered.')
  }
  if (!gamePage.querySelector('[data-testid="launch-tools-empty"]')) {
    throw new Error('The nested real GameLaunchToolsSettings empty state was not rendered.')
  }
}

async function openGameSettings(mounted: MountedSettingsView): Promise<void> {
  const button = mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="games"]',
  )
  if (!button) throw new Error('The real SettingsView games category button was not rendered.')
  expect(button.disabled).toBe(false)
  button.click()
  await flushBoundedUiWork()
  expectActiveCategory(mounted, 'games')
  requireRealGameSettings(mounted)
}

function expectActiveCategory(mounted: MountedSettingsView, expected: string): void {
  const active = mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[aria-current="page"]',
  )
  expect(active?.dataset.category).toBe(expected)
}

function gamePathInput(mounted: MountedSettingsView): HTMLInputElement {
  const input = mounted.host.querySelector<HTMLInputElement>(
    '.grm-desktop-game-settings-custom-row--locale input.setting-input',
  )
  if (!input) throw new Error('The real GameSettings locale path input was not rendered.')
  return input
}

function gameButton(mounted: MountedSettingsView, mode: ToolMode): HTMLButtonElement {
  const selector = mode === 'browse'
    ? '.grm-desktop-game-settings-custom-row--locale button.btn-browse'
    : '.grm-desktop-game-settings-custom-row--locale button.btn-detect'
  const button = mounted.host.querySelector<HTMLButtonElement>(selector)
  if (!button) throw new Error('The real GameSettings control was not rendered: ' + mode)
  return button
}

async function expectGameExitLocked(mounted: MountedSettingsView): Promise<void> {
  const generalButton = mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="general"]',
  )
  const gamesButton = mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="games"]',
  )
  const browseButton = gameButton(mounted, 'browse')
  const detectButton = gameButton(mounted, 'detect')
  if (!generalButton || !gamesButton) throw new Error('The real SettingsView category controls are missing.')

  expect(generalButton.disabled).toBe(true)
  expect(gamesButton.disabled).toBe(true)
  expect(browseButton.disabled).toBe(true)
  expect(detectButton.disabled).toBe(true)

  const api = requireElectronApi()
  const browseCalls = api.selectExecutableFile.mock.calls.length
  const detectCalls = api.detectLocaleEmulator.mock.calls.length
  generalButton.click()
  browseButton.click()
  detectButton.click()
  await flushBoundedUiWork()
  expectActiveCategory(mounted, 'games')
  expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCalls)
  expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(detectCalls)
}

function expectGameExitUnlocked(mounted: MountedSettingsView): void {
  expect(mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="general"]',
  )?.disabled).toBe(false)
  expect(mounted.host.querySelector<HTMLButtonElement>(
    '.settings-category[data-category="games"]',
  )?.disabled).toBe(false)
  expect(gameButton(mounted, 'browse').disabled).toBe(false)
  expect(gameButton(mounted, 'detect').disabled).toBe(false)
  expectActiveCategory(mounted, 'games')
}

function queueToolOutcome(mode: ToolMode, deferred: Deferred<string | null>): void {
  if (mode === 'browse') queuedBrowseResponses.push(deferred.promise)
  else queuedDetectResponses.push(deferred.promise)
}

function deliverToolOutcome(control: Deferred<string | null>, outcome: ToolOutcome): void {
  if (outcome.kind === 'error') control.reject(outcome.error)
  else control.resolve(outcome.value)
}

function observePromise(promise: Promise<unknown>, label: string): ProbeObserver {
  let settlement: PromiseSettlement = { status: 'pending' }
  void promise.then(
    (value) => {
      settlement = { status: 'fulfilled', value }
    },
    (reason: unknown) => {
      settlement = { status: 'rejected', reason }
    },
  )
  const observer: ProbeObserver = { label, read: () => settlement }
  ownedProbes.push(observer)
  return observer
}

function callPublicMethod(
  mounted: MountedSettingsView,
  methodName: string,
  args: unknown[],
): unknown {
  const method = Reflect.get(mounted.publicInstance, methodName)
  if (typeof method !== 'function') {
    throw new Error('The public SettingsView method is missing: ' + methodName)
  }
  return Reflect.apply(method, mounted.publicInstance, args)
}

function callPublicPromise(
  mounted: MountedSettingsView,
  methodName: string,
  args: unknown[],
): Promise<unknown> {
  const result = callPublicMethod(mounted, methodName, args)
  if ((typeof result !== 'object' && typeof result !== 'function') || result === null) {
    throw new Error('The public SettingsView method did not return a Promise: ' + methodName)
  }
  if (typeof Reflect.get(result, 'then') !== 'function') {
    throw new Error('The public SettingsView method did not return a Promise: ' + methodName)
  }
  return Promise.resolve(result)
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

function expectObservedExit(observer: ProbeObserver, expected: ExitResult): void {
  const settlement = observer.read()
  if (settlement.status === 'pending') {
    throw new Error('The observed SettingsView operation is still pending: ' + observer.label)
  }
  if (settlement.status === 'rejected') {
    throw new Error('The observed SettingsView operation rejected: ' + observer.label)
  }
  expect(readExitResult(settlement.value)).toEqual(expected)
}

function expectObservedPending(observer: ProbeObserver): void {
  expect(observer.read().status).toBe('pending')
}

function expectCompleteCanonicalSnapshot(snapshot: unknown, localeEmulatorPath: string): void {
  expect(snapshot).toEqual(expectedCanonicalSnapshot(localeEmulatorPath))
}

function saveCallsFor(mounted: MountedSettingsView): unknown[] {
  return externalSaveSnapshots.slice(mounted.saveStart)
}

function expectChildNotificationsSince(
  start: number,
  expected: NotificationCall[],
): void {
  const childCalls = notificationCalls
    .slice(start)
    .filter((call) => call.method !== 'autoSaveSettings')
  expect(childCalls).toEqual(expected)
}

function expectNoUnhandledRejections(): void {
  expect(unhandledRejections).toEqual([])
}

async function unmountSettingsView(mounted: MountedSettingsView): Promise<void> {
  try {
    mounted.app.unmount()
  } finally {
    mounted.host.remove()
    const index = ownedApps.findIndex((owned) => owned.app === mounted.app)
    if (index >= 0) ownedApps.splice(index, 1)
  }
  await nextTick()
  expect(mounted.host.isConnected).toBe(false)
  expect(mounted.host.querySelector('[data-testid="settings-page"]')).toBeNull()
}

async function resetPresentationBetweenHosts(): Promise<void> {
  appearanceManager.__resetForTest()
  restoreStorage(localStorage, originalLocalStorage)
  restoreStorage(sessionStorage, originalSessionStorage)
  restoreRootAttributes(originalRootAttributes)
  await flushBoundedUiWork()
}

function observeUnhandledRejections(): void {
  const listener: EventListener = (event) => {
    unhandledRejections.push(event.type)
    event.preventDefault()
  }
  const registration: OwnedUnhandledListener = {
    type: 'unhandledrejection',
    listener,
    capture: false,
  }
  ownedUnhandledListeners.push(registration)
  window.addEventListener(registration.type, registration.listener, registration.capture)
}

function eventListenerCapture(options?: boolean | EventListenerOptions): boolean {
  return typeof options === 'boolean' ? options : options?.capture ?? false
}

function cleanupOwnedUnhandledListeners(cleanupErrors: unknown[]): void {
  const registrations = ownedUnhandledListeners.slice()
  if (registrations.length === 0) return

  const removedRegistrations: OwnedUnhandledListener[] = []
  for (const registration of registrations) {
    try {
      window.removeEventListener(registration.type, registration.listener, registration.capture)
      removedRegistrations.push(registration)
    } catch (error) {
      cleanupErrors.push(new Error('remove owned unhandledrejection listener: ' + String(error)))
    }
  }
  ownedUnhandledListeners = ownedUnhandledListeners.filter(
    (registration) => !removedRegistrations.includes(registration),
  )
  if (ownedUnhandledListeners.length > 0) {
    cleanupErrors.push(new Error('One or more owned unhandledrejection listener removals failed.'))
  }

  if (!unhandledListenerCallThroughSpiesInstalled) {
    cleanupErrors.push(new Error('The unhandledrejection call-through spies were not installed.'))
    return
  }

  const addCalls = vi.mocked(window.addEventListener).mock.calls
  const removeCalls = vi.mocked(window.removeEventListener).mock.calls
  for (const registration of registrations) {
    const matchingAdds = addCalls.filter(
      ([type, listener]) => type === registration.type && listener === registration.listener,
    )
    const matchingRemoves = removeCalls.filter(
      ([type, listener]) => type === registration.type && listener === registration.listener,
    )
    if (matchingAdds.length !== 1) {
      cleanupErrors.push(new Error('Expected one real add for the owned unhandledrejection listener.'))
    }
    if (matchingRemoves.length !== 1) {
      cleanupErrors.push(new Error('Expected one real remove for the owned unhandledrejection listener.'))
    }
    if (matchingAdds.some(([, , options]) => eventListenerCapture(options) !== registration.capture)) {
      cleanupErrors.push(new Error('The owned unhandledrejection add used a different capture value.'))
    }
    if (matchingRemoves.some(([, , options]) => eventListenerCapture(options) !== registration.capture)) {
      cleanupErrors.push(new Error('The owned unhandledrejection remove used a different capture value.'))
    }
  }
}

function cleanupProbeErrors(): string[] {
  const errors: string[] = []
  for (const probe of ownedProbes) {
    const settlement = probe.read()
    if (settlement.status === 'pending') {
      errors.push('pending probe: ' + probe.label)
    } else if (settlement.status === 'rejected') {
      errors.push('rejected probe: ' + probe.label)
    } else {
      try {
        readExitResult(settlement.value)
      } catch {
        errors.push('invalid exit result: ' + probe.label)
      }
    }
  }
  return errors
}

function captureCurrentSettingsSaved(mounted: MountedSettingsView): unknown[] {
  return cloneValue(mounted.settingsSavedSnapshots)
}

beforeEach(async () => {
  unhandledListenerCallThroughSpiesInstalled = false
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalWindowAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
  originalLocale = getCurrentLanguage()
  originalLocalStorage = captureStorage(localStorage)
  originalSessionStorage = captureStorage(sessionStorage)
  originalRootAttributes = captureRootAttributes()
  originalRootStyle = document.documentElement.getAttribute('style')

  ownedApps = []
  ownedControls = []
  queuedSaveResponses = []
  queuedBrowseResponses = []
  queuedDetectResponses = []
  ownedProbes = []
  ownedUnhandledListeners = []
  externalSaveSnapshots = []
  externalReadCalls = 0
  sqliteSaveCalls = 0
  setDataDirectoryCalls = []
  notificationCalls = []
  autoSaveFeedback = []
  unhandledRejections = []
  customPagesUpdatedCount = 0
  customPagesUpdatedUnsubscribe = onRendererEvent('custom-pages-updated', () => {
    customPagesUpdatedCount += 1
  })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  appearanceManager.__resetForTest()
  installMatchMedia()

  // Install every synthetic external read before dynamically loading the singleton-backed page.
  electronApi = installElectronApi()
  saveManager = (await import('../../utils/SaveManager.ts')).default
  installSaveManagerBoundaries()
  installNotificationBoundaries()
  installAlertBoundary()
  vi.spyOn(window, 'addEventListener')
  vi.spyOn(window, 'removeEventListener')
  unhandledListenerCallThroughSpiesInstalled = true
  observeUnhandledRejections()
  SettingsViewComponent = (await import('../../pages/SettingsView.vue')).default
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  try {
    for (const owned of ownedApps.splice(0)) {
      try {
        owned.app.unmount()
      } catch (error) {
        cleanupErrors.push(error)
      }
      try {
        owned.host.remove()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    const settledControls: DeferredControl[] = []
    for (const control of ownedControls) {
      try {
        control.release()
      } catch (error) {
        cleanupErrors.push(new Error('release control ' + control.label + ': ' + String(error)))
      }
      try {
        if (control.isSettled()) settledControls.push(control)
        else cleanupErrors.push(new Error('control remained unsettled: ' + control.label))
      } catch (error) {
        cleanupErrors.push(new Error('check control ' + control.label + ': ' + String(error)))
      }
    }

    try {
      await Promise.all(settledControls.map((control) => control.drained))
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      await flushBoundedUiWork()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      cleanupErrors.push(...cleanupProbeErrors())
    } catch (error) {
      cleanupErrors.push(error)
    }
    if (unhandledRejections.length > 0) {
      cleanupErrors.push(new Error('An unhandled rejection was observed in the owned SettingsView fixture.'))
    }
  } catch (error) {
    cleanupErrors.push(error)
  } finally {
    try { customPagesUpdatedUnsubscribe?.() } catch (error) { cleanupErrors.push(error) }
    customPagesUpdatedUnsubscribe = null
    queuedSaveResponses = []
    queuedBrowseResponses = []
    queuedDetectResponses = []

    const restorationSteps: Array<{ label: string; run(): void }> = [
      {
        label: 'remove owned unhandled rejection listeners',
        run: () => cleanupOwnedUnhandledListeners(cleanupErrors),
      },
      { label: 'restore spies', run: () => vi.restoreAllMocks() },
      { label: 'restore timers', run: () => vi.useRealTimers() },
      { label: 'reset appearance manager', run: () => appearanceManager.__resetForTest() },
      { label: 'restore locale', run: () => setLanguage(originalLocale) },
      { label: 'restore local storage', run: () => restoreStorage(localStorage, originalLocalStorage) },
      { label: 'restore session storage', run: () => restoreStorage(sessionStorage, originalSessionStorage) },
      { label: 'restore root appearance', run: () => restoreRootAttributes(originalRootAttributes) },
      {
        label: 'restore electron API descriptor',
        run: () => restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor),
      },
      {
        label: 'restore window matchMedia descriptor',
        run: () => restoreOwnDescriptor(window, 'matchMedia', originalWindowMatchMediaDescriptor),
      },
      {
        label: 'restore global matchMedia descriptor',
        run: () => restoreOwnDescriptor(globalThis, 'matchMedia', originalGlobalMatchMediaDescriptor),
      },
      {
        label: 'restore alert descriptor',
        run: () => restoreOwnDescriptor(window, 'alert', originalWindowAlertDescriptor),
      },
    ]
    for (const step of restorationSteps) {
      try {
        step.run()
      } catch (error) {
        cleanupErrors.push(new Error(step.label + ': ' + String(error)))
      }
    }
  }

  expect(cleanupErrors).toEqual([])
})

async function runBrowseExitScenario(scenario: {
  name: string
  outcome: ToolOutcome
  expectedPath: string
  childNotice: NotificationCall[]
}): Promise<void> {
  const mounted = await mountSettingsView('browse-exit-' + scenario.name)
  await openGameSettings(mounted)
  const shortcutEditButton = mounted.host.querySelector<HTMLButtonElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .btn-edit-shortcut',
  )
  if (!shortcutEditButton) throw new Error('The real GameSettings shortcut edit button was not rendered.')
  shortcutEditButton.click()
  await flushBoundedUiWork()
  let shortcutInput = mounted.host.querySelector<HTMLInputElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .fun-shortcut-input input.setting-input',
  )
  if (!shortcutInput) throw new Error('The real GameSettings shortcut input was not rendered.')
  expect(shortcutInput.value).toBe('Ctrl+F12')
  const readDisplayedShortcut = (): string => Array.from(mounted.host.querySelectorAll<HTMLElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .shortcut-display kbd',
  )).map((key) => key.textContent?.trim() ?? '').join('')

  shortcutInput.value = 'Ctrl+Alt+F7'
  shortcutInput.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flushBoundedUiWork()
  shortcutInput.dispatchEvent(new window.Event('blur'))
  await flushBoundedUiWork()
  expect(readDisplayedShortcut()).toBe('Ctrl+Alt+F7')

  const resetShortcutEditButton = mounted.host.querySelector<HTMLButtonElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .btn-edit-shortcut',
  )
  if (!resetShortcutEditButton) throw new Error('The real GameSettings shortcut edit button was not rendered after accepting input.')
  resetShortcutEditButton.click()
  await flushBoundedUiWork()
  shortcutInput = mounted.host.querySelector<HTMLInputElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .fun-shortcut-input input.setting-input',
  )
  if (!shortcutInput) throw new Error('The reopened GameSettings shortcut input was not rendered.')
  expect(shortcutInput.isConnected).toBe(true)
  expect(shortcutInput.value).toBe('Ctrl+Alt+F7')
  shortcutInput.value = ''
  shortcutInput.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flushBoundedUiWork()
  shortcutInput.dispatchEvent(new window.Event('blur'))
  await flushBoundedUiWork()
  expect(readDisplayedShortcut()).toBe('Ctrl+F12')

  const exitProbeShortcutEditButton = mounted.host.querySelector<HTMLButtonElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .btn-edit-shortcut',
  )
  if (!exitProbeShortcutEditButton) throw new Error('The real GameSettings shortcut edit button was not rendered after restoring the default.')
  exitProbeShortcutEditButton.click()
  await flushBoundedUiWork()
  shortcutInput = mounted.host.querySelector<HTMLInputElement>(
    '.grm-desktop-game-settings-custom-row--shortcut .fun-shortcut-input input.setting-input',
  )
  if (!shortcutInput) throw new Error('The reopened GameSettings shortcut input was not rendered for the exit probe.')
  expect(shortcutInput.isConnected).toBe(true)
  expect(shortcutInput.value).toBe('Ctrl+F12')

  const api = requireElectronApi()
  const browseCallStart = api.selectExecutableFile.mock.calls.length
  const detectCallStart = api.detectLocaleEmulator.mock.calls.length
  const initialSaveCount = externalSaveSnapshots.length
  const initialEventCount = mounted.settingsSavedSnapshots.length
  const initialFeedbackCount = autoSaveFeedback.length
  const notificationStart = notificationCalls.length
  const request = createDeferred<string | null>(
    'Browse ' + scenario.name,
    () => null,
  )
  queueToolOutcome('browse', request)
  const finalSave = createDeferred<boolean>('Browse final parent save ' + scenario.name, () => false)
  if (scenario.expectedPath) queuedSaveResponses.push(finalSave)

  gameButton(mounted, 'browse').click()
  await flushBoundedUiWork()
  expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCallStart + 1)
  expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(detectCallStart)
  expect(request.isSettled()).toBe(false)
  expect(gamePathInput(mounted).value).toBe('')
  expect(saveCallsFor(mounted)).toEqual([])

  const attemptId = 'browse-parent-' + scenario.name
  const firstPrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
  const prepareProbe = observePromise(firstPrepare, 'Browse prepare ' + scenario.name)
  expect(shortcutInput.isConnected).toBe(true)
  shortcutInput.value = 'Ctrl+Alt+F8'
  shortcutInput.dispatchEvent(new window.Event('input', { bubbles: true }))
  shortcutInput.dispatchEvent(new window.Event('blur'))
  const duplicatePrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
  const busyProbe = observePromise(
    callPublicPromise(mounted, 'prepareExit', ['browse-parent-other-' + scenario.name]),
    'Browse different attempt ' + scenario.name,
  )
  await flushBoundedUiWork()
  expect(readDisplayedShortcut()).toBe('Ctrl+F12')
  expectObservedPending(prepareProbe)
  expect(duplicatePrepare).toBe(firstPrepare)
  expectObservedExit(busyProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
  await expectGameExitLocked(mounted)
  expect(saveCallsFor(mounted)).toEqual([])
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])

  deliverToolOutcome(request, scenario.outcome)
  await flushBoundedUiWork()
  expect(request.isSettled()).toBe(true)
  if (!scenario.expectedPath) {
    expectObservedExit(prepareProbe, { ok: true })
    expect(gamePathInput(mounted).value).toBe('')
    expect(saveCallsFor(mounted)).toEqual([])
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
      expectedCanonicalSnapshot(''),
    ])
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([{ success: true }])
    expectChildNotificationsSince(notificationStart, scenario.childNotice)
    expect(readExitResult(await callPublicPromise(mounted, 'commitExit', [attemptId]))).toEqual({ ok: true })
    expect(externalSaveSnapshots).toHaveLength(initialSaveCount)
    expect(sqliteSaveCalls).toBe(0)
    expectNoUnhandledRejections()
    await unmountSettingsView(mounted)
    await resetPresentationBetweenHosts()
    return
  }
  expectObservedPending(prepareProbe)
  expect(gamePathInput(mounted).value).toBe(scenario.expectedPath)
  expect(saveCallsFor(mounted)).toHaveLength(1)
  expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[0], scenario.expectedPath)
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])
  expectChildNotificationsSince(notificationStart, scenario.childNotice)
  expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 1)
  expect(finalSave.isSettled()).toBe(false)

  finalSave.resolve(true)
  await flushBoundedUiWork()
  await request.drained
  expectObservedExit(prepareProbe, { ok: true })
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([{ success: true }])
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
    expectedCanonicalSnapshot(scenario.expectedPath),
  ])

  const commitProbe = observePromise(
    callPublicPromise(mounted, 'commitExit', [attemptId]),
    'Browse commit ' + scenario.name,
  )
  await flushBoundedUiWork()
  expectObservedExit(commitProbe, { ok: true })
  expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[0], scenario.expectedPath)
  expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 1)
  expect(sqliteSaveCalls).toBe(0)
  expectNoUnhandledRejections()

  await unmountSettingsView(mounted)
  await resetPresentationBetweenHosts()
}

async function runDetectExitScenario(scenario: {
  name: string
  outcome: ToolOutcome
  expectedPath: string
  childNotice: NotificationCall[]
  firstSave: 'true' | 'false' | 'reject'
}): Promise<void> {
  const mounted = await mountSettingsView('detect-exit-' + scenario.name)
  await openGameSettings(mounted)
  const api = requireElectronApi()
  const browseCallStart = api.selectExecutableFile.mock.calls.length
  const detectCallStart = api.detectLocaleEmulator.mock.calls.length
  const initialSaveCount = externalSaveSnapshots.length
  const initialEventCount = mounted.settingsSavedSnapshots.length
  const initialFeedbackCount = autoSaveFeedback.length
  const notificationStart = notificationCalls.length
  const request = createDeferred<string | null>(
    'Detect ' + scenario.name,
    () => null,
  )
  queueToolOutcome('detect', request)
  const firstSave = createDeferred<boolean>('Detect parent final save ' + scenario.name, () => false)
  if (scenario.expectedPath) queuedSaveResponses.push(firstSave)

  gameButton(mounted, 'detect').click()
  await flushBoundedUiWork()
  expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(detectCallStart + 1)
  expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCallStart)
  expect(request.isSettled()).toBe(false)
  expect(gamePathInput(mounted).value).toBe('')
  expect(saveCallsFor(mounted)).toEqual([])

  const attemptId = 'detect-parent-' + scenario.name
  const firstPrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
  const prepareProbe = observePromise(firstPrepare, 'Detect prepare ' + scenario.name)
  const duplicatePrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
  const busyProbe = observePromise(
    callPublicPromise(mounted, 'prepareExit', ['detect-parent-other-' + scenario.name]),
    'Detect different attempt ' + scenario.name,
  )
  await flushBoundedUiWork()
  expectObservedPending(prepareProbe)
  expect(duplicatePrepare).toBe(firstPrepare)
  expectObservedExit(busyProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
  await expectGameExitLocked(mounted)
  expect(saveCallsFor(mounted)).toEqual([])
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])

  deliverToolOutcome(request, scenario.outcome)
  await flushBoundedUiWork()
  expect(request.isSettled()).toBe(true)
  if (!scenario.expectedPath) {
    expectObservedExit(prepareProbe, { ok: true })
    expect(gamePathInput(mounted).value).toBe('')
    expect(saveCallsFor(mounted)).toEqual([])
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
      expectedCanonicalSnapshot(''),
    ])
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([{ success: true }])
    expectChildNotificationsSince(notificationStart, scenario.childNotice)
    expect(readExitResult(await callPublicPromise(mounted, 'commitExit', [attemptId]))).toEqual({ ok: true })
    expect(externalSaveSnapshots).toHaveLength(initialSaveCount)
    expect(sqliteSaveCalls).toBe(0)
    expectNoUnhandledRejections()
    await unmountSettingsView(mounted)
    await resetPresentationBetweenHosts()
    return
  }
  expectObservedPending(prepareProbe)
  expect(gamePathInput(mounted).value).toBe(scenario.expectedPath)
  expect(saveCallsFor(mounted)).toHaveLength(1)
  expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[0], scenario.expectedPath)
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])
  expectChildNotificationsSince(notificationStart, scenario.childNotice)
  expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 1)
  expect(firstSave.isSettled()).toBe(false)

  if (scenario.firstSave === 'true') {
    firstSave.resolve(true)
    await flushBoundedUiWork()
    await request.drained
    expectObservedExit(prepareProbe, { ok: true })
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([{ success: true }])
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
      expectedCanonicalSnapshot(scenario.expectedPath),
    ])

    const commitProbe = observePromise(
      callPublicPromise(mounted, 'commitExit', [attemptId]),
      'Detect commit ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedExit(commitProbe, { ok: true })
    expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 1)
  } else {
    if (scenario.firstSave === 'reject') {
      firstSave.reject(new Error(SYNTHETIC_FINAL_SAVE_REJECTION))
    } else {
      firstSave.resolve(false)
    }
    await flushBoundedUiWork()
    await request.drained
    expectObservedExit(prepareProbe, { ok: false, code: 'EXIT_SAVE_FAILED' })
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
    const expectedFailure = scenario.firstSave === 'reject'
      ? [{ success: false, errorMessage: SYNTHETIC_FINAL_SAVE_REJECTION }]
      : [{ success: false }]
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual(expectedFailure)

    const failedCommitProbe = observePromise(
      callPublicPromise(mounted, 'commitExit', [attemptId]),
      'Detect failed commit ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedExit(failedCommitProbe, { ok: false, code: 'EXIT_NOT_PREPARED' })
    const differentAttemptProbe = observePromise(
      callPublicPromise(mounted, 'prepareExit', ['detect-parent-failed-other-' + scenario.name]),
      'Detect failed lease ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedExit(differentAttemptProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    await expectGameExitLocked(mounted)

    expect(readExitResult(callPublicMethod(mounted, 'abortExit', [attemptId]))).toEqual({ ok: true })
    await flushBoundedUiWork()
    expectGameExitUnlocked(mounted)
    const retiredAttemptProbe = observePromise(
      callPublicPromise(mounted, 'prepareExit', [attemptId]),
      'Detect retired attempt ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedExit(retiredAttemptProbe, { ok: false, code: 'STALE_EXIT_ATTEMPT' })

    const retryAttemptId = 'detect-parent-retry-' + scenario.name
    const retrySave = createDeferred<boolean>('Detect retry parent save ' + scenario.name, () => false)
    queuedSaveResponses.push(retrySave)
    const retryPrepareProbe = observePromise(
      callPublicPromise(mounted, 'prepareExit', [retryAttemptId]),
      'Detect retry prepare ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedPending(retryPrepareProbe)
    expect(saveCallsFor(mounted)).toHaveLength(2)
    expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[1], scenario.expectedPath)
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
    expect(retrySave.isSettled()).toBe(false)

    retrySave.resolve(true)
    await flushBoundedUiWork()
    expectObservedExit(retryPrepareProbe, { ok: true })
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([
      ...expectedFailure,
      { success: true },
    ])
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
      expectedCanonicalSnapshot(scenario.expectedPath),
    ])

    const retryCommitProbe = observePromise(
      callPublicPromise(mounted, 'commitExit', [retryAttemptId]),
      'Detect retry commit ' + scenario.name,
    )
    await flushBoundedUiWork()
    expectObservedExit(retryCommitProbe, { ok: true })
    expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 2)
  }

  expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[0], scenario.expectedPath)
  expect(sqliteSaveCalls).toBe(0)
  expectNoUnhandledRejections()
  await unmountSettingsView(mounted)
  await resetPresentationBetweenHosts()
}

async function runLiveSaveScenario(
  mounted: MountedSettingsView,
  scenario: {
    mode: ToolMode
    name: string
    path: string
    saveOutcome: 'true' | 'false' | 'reject'
  },
  previousPath: string,
  expectedSavedCount: number,
): Promise<void> {
  const api = requireElectronApi()
  const browseCallStart = api.selectExecutableFile.mock.calls.length
  const detectCallStart = api.detectLocaleEmulator.mock.calls.length
  const initialSaveCount = externalSaveSnapshots.length
  const initialEventCount = mounted.settingsSavedSnapshots.length
  const initialFeedbackCount = autoSaveFeedback.length
  const notificationStart = notificationCalls.length
  const request = createDeferred<string | null>('Live ' + scenario.name, () => null)
  queueToolOutcome(scenario.mode, request)
  const saveResponse = createDeferred<boolean>('Live save ' + scenario.name, () => false)
  queuedSaveResponses.push(saveResponse)

  gameButton(mounted, scenario.mode).click()
  await flushBoundedUiWork()
  if (scenario.mode === 'browse') {
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCallStart + 1)
    expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(detectCallStart)
  } else {
    expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(detectCallStart + 1)
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCallStart)
  }
  expect(request.isSettled()).toBe(false)
  expect(gamePathInput(mounted).value).toBe(previousPath)
  expect(saveCallsFor(mounted)).toHaveLength(expectedSavedCount)

  request.resolve(scenario.path)
  await flushBoundedUiWork()
  expect(request.isSettled()).toBe(true)
  expect(gamePathInput(mounted).value).toBe(scenario.path)
  expectChildNotificationsSince(notificationStart, [{
    method: 'success',
    args: [scenario.mode === 'browse' ? '转区工具已设置' : '已识别转区工具', scenario.path],
  }])
  expect(saveCallsFor(mounted)).toHaveLength(expectedSavedCount)

  await vi.advanceTimersByTimeAsync(999)
  await flushBoundedUiWork()
  expect(externalSaveSnapshots).toHaveLength(initialSaveCount)
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])

  await vi.advanceTimersByTimeAsync(1)
  await flushBoundedUiWork()
  expect(externalSaveSnapshots).toHaveLength(initialSaveCount + 1)
  expectCompleteCanonicalSnapshot(externalSaveSnapshots[initialSaveCount], scenario.path)
  expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([])
  expect(saveResponse.isSettled()).toBe(false)

  if (scenario.saveOutcome === 'true') {
    saveResponse.resolve(true)
  } else if (scenario.saveOutcome === 'false') {
    saveResponse.resolve(false)
  } else {
    saveResponse.reject(new Error(SYNTHETIC_FINAL_SAVE_REJECTION))
  }
  await flushBoundedUiWork()
  await request.drained
  expect(gamePathInput(mounted).value).toBe(scenario.path)
  if (scenario.saveOutcome === 'true') {
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual([{ success: true }])
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([
      expectedCanonicalSnapshot(scenario.path),
    ])
  } else {
    const expectedFailure = scenario.saveOutcome === 'reject'
      ? [{ success: false, errorMessage: SYNTHETIC_FINAL_SAVE_REJECTION }]
      : [{ success: false }]
    expect(autoSaveFeedback.slice(initialFeedbackCount)).toEqual(expectedFailure)
    expect(mounted.settingsSavedSnapshots.slice(initialEventCount)).toEqual([])
  }
  expect(saveCallsFor(mounted)).toHaveLength(expectedSavedCount + 1)
  expectCompleteCanonicalSnapshot(saveCallsFor(mounted)[expectedSavedCount], scenario.path)
  expect(sqliteSaveCalls).toBe(0)
}

describe('真实SettingsView父级等待Game设置并确认最终规范保存', () => {
  it('真实Browse与Detect live反馈仍通过完整Settings保存的Boolean结果确认', async () => {
    const mounted = await mountSettingsView('live-controls')
    await openGameSettings(mounted)

    const scenarios: Array<{
      mode: ToolMode
      name: string
      path: string
      saveOutcome: 'true' | 'false' | 'reject'
    }> = [
      { mode: 'browse', name: 'browse-success', path: VALID_BROWSE_PATH, saveOutcome: 'true' },
      { mode: 'detect', name: 'detect-save-false', path: VALID_DETECT_PATH, saveOutcome: 'false' },
      { mode: 'browse', name: 'browse-save-reject', path: VALID_RETRY_PATH, saveOutcome: 'reject' },
    ]
    let previousPath = ''
    for (let index = 0; index < scenarios.length; index += 1) {
      const scenario = scenarios[index]
      await runLiveSaveScenario(mounted, scenario, previousPath, index)
      previousPath = scenario.path
    }

    expect(settingsSavedSnapshotsFor(mounted)).toEqual([
      expectedCanonicalSnapshot(VALID_BROWSE_PATH),
    ])
    expect(autoSaveFeedback).toEqual([
      { success: true },
      { success: false },
      { success: false, errorMessage: SYNTHETIC_FINAL_SAVE_REJECTION },
    ])
    expectNoUnhandledRejections()
  })

  it('Browse被父prepare接纳后等待选择结束，仅在设置改动时写入一次', async () => {
    const scenarios: Array<{
      name: string
      outcome: ToolOutcome
      expectedPath: string
      childNotice: NotificationCall[]
    }> = [
      {
        name: 'valid',
        outcome: { kind: 'value', value: VALID_BROWSE_PATH },
        expectedPath: VALID_BROWSE_PATH,
        childNotice: [{ method: 'success', args: ['转区工具已设置', VALID_BROWSE_PATH] }],
      },
      {
        name: 'cancel',
        outcome: { kind: 'value', value: null },
        expectedPath: '',
        childNotice: [],
      },
      {
        name: 'installer',
        outcome: { kind: 'value', value: 'S:/fixture/Locale Emulator/LEInstaller.exe' },
        expectedPath: '',
        childNotice: [{
          method: 'error',
          args: [
            '请选择 LEProc.exe',
            '转区工具必须指定为 Locale Emulator 的 LEProc.exe，不能使用 LEInstaller.exe 或其他程序。',
          ],
        }],
      },
      {
        name: 'reject',
        outcome: { kind: 'error', error: new Error(SYNTHETIC_BROWSE_REJECTION) },
        expectedPath: '',
        childNotice: [{ method: 'error', args: ['选择失败', SYNTHETIC_BROWSE_REJECTION] }],
      },
    ]
    for (const scenario of scenarios) await runBrowseExitScenario(scenario)
  })

  it('Detect等待有效、空、LEInstaller与拒绝结果，父保存失败锁定并可abort后以新ID重试', async () => {
    const scenarios: Array<{
      name: string
      outcome: ToolOutcome
      expectedPath: string
      childNotice: NotificationCall[]
      firstSave: 'true' | 'false' | 'reject'
    }> = [
      {
        name: 'valid-save-false',
        outcome: { kind: 'value', value: VALID_DETECT_PATH },
        expectedPath: VALID_DETECT_PATH,
        childNotice: [{ method: 'success', args: ['已识别转区工具', VALID_DETECT_PATH] }],
        firstSave: 'false',
      },
      {
        name: 'valid-save-reject',
        outcome: { kind: 'value', value: VALID_DETECT_PATH },
        expectedPath: VALID_DETECT_PATH,
        childNotice: [{ method: 'success', args: ['已识别转区工具', VALID_DETECT_PATH] }],
        firstSave: 'reject',
      },
      {
        name: 'empty',
        outcome: { kind: 'value', value: '' },
        expectedPath: '',
        childNotice: [{
          method: 'warning',
          args: ['未检测到', '未在常见位置检测到 Locale Emulator，请手动选择 LEProc.exe。'],
        }],
        firstSave: 'true',
      },
      {
        name: 'installer',
        outcome: { kind: 'value', value: 'S:/fixture/Locale Emulator/LEInstaller.exe' },
        expectedPath: '',
        childNotice: [{
          method: 'warning',
          args: [
            '请选择 LEProc.exe',
            '自动识别到的不是 LEProc.exe，转区启动需使用 LEProc.exe。请通过「浏览」手动选择 LEProc.exe。',
          ],
        }],
        firstSave: 'true',
      },
      {
        name: 'reject',
        outcome: { kind: 'error', error: new Error(SYNTHETIC_DETECT_REJECTION) },
        expectedPath: '',
        childNotice: [{ method: 'error', args: ['识别失败', SYNTHETIC_DETECT_REJECTION] }],
        firstSave: 'true',
      },
    ]
    for (const scenario of scenarios) await runDetectExitScenario(scenario)
  })

  it('卸载后的Browse与Detect迟到结果不写已结束A且不污染真实Game父B的成功退出', async () => {
    const lateScenarios: Array<{
      name: string
      mode: ToolMode
      outcome: ToolOutcome
    }> = [
      {
        name: 'late-valid-browse',
        mode: 'browse',
        outcome: { kind: 'value', value: VALID_BROWSE_PATH },
      },
      {
        name: 'late-installer-browse',
        mode: 'browse',
        outcome: { kind: 'value', value: 'S:/fixture/Locale Emulator/LEInstaller.exe' },
      },
      {
        name: 'late-empty-detect',
        mode: 'detect',
        outcome: { kind: 'value', value: '' },
      },
      {
        name: 'late-reject-detect',
        mode: 'detect',
        outcome: { kind: 'error', error: new Error(SYNTHETIC_DETECT_REJECTION) },
      },
    ]
    const endedOwners: Array<{
      mounted: MountedSettingsView
      request: Deferred<string | null>
      prepareProbe: ProbeObserver
      initialEvents: unknown[]
      outcome: ToolOutcome
    }> = []

    for (const scenario of lateScenarios) {
      const mounted = await mountSettingsView(scenario.name + '-a')
      await openGameSettings(mounted)
      const api = requireElectronApi()
      const request = createDeferred<string | null>('unmounted A ' + scenario.name, () => null)
      queueToolOutcome(scenario.mode, request)
      const callStart = scenario.mode === 'browse'
        ? api.selectExecutableFile.mock.calls.length
        : api.detectLocaleEmulator.mock.calls.length
      gameButton(mounted, scenario.mode).click()
      await flushBoundedUiWork()
      if (scenario.mode === 'browse') {
        expect(api.selectExecutableFile).toHaveBeenCalledTimes(callStart + 1)
      } else {
        expect(api.detectLocaleEmulator).toHaveBeenCalledTimes(callStart + 1)
      }
      expect(request.isSettled()).toBe(false)
      expect(saveCallsFor(mounted)).toEqual([])

      const attemptId = 'unmounted-game-parent-' + scenario.name
      const prepareProbe = observePromise(
        callPublicPromise(mounted, 'prepareExit', [attemptId]),
        'unmounted A prepare ' + scenario.name,
      )
      await flushBoundedUiWork()
      expectObservedPending(prepareProbe)
      expect(mounted.settingsSavedSnapshots).toEqual([])
      await unmountSettingsView(mounted)
      await flushBoundedUiWork()
      expectObservedExit(prepareProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
      const afterEndProbe = observePromise(
        callPublicPromise(mounted, 'prepareExit', [attemptId + '-after-end']),
        'unmounted A public guard ' + scenario.name,
      )
      await flushBoundedUiWork()
      expectObservedExit(afterEndProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
      endedOwners.push({
        mounted,
        request,
        prepareProbe,
        initialEvents: captureCurrentSettingsSaved(mounted),
        outcome: scenario.outcome,
      })
      await resetPresentationBetweenHosts()
    }

    const hostB = await mountSettingsView('live-game-parent-b')
    await openGameSettings(hostB)
    const api = requireElectronApi()
    const browseCallStart = api.selectExecutableFile.mock.calls.length
    const requestB = createDeferred<string | null>('live Game parent B Browse', () => null)
    queueToolOutcome('browse', requestB)
    const finalSaveB = createDeferred<boolean>('live Game parent B final save', () => false)
    queuedSaveResponses.push(finalSaveB)
    gameButton(hostB, 'browse').click()
    await flushBoundedUiWork()
    expect(api.selectExecutableFile).toHaveBeenCalledTimes(browseCallStart + 1)

    const attemptBId = 'live-game-parent-b'
    const prepareBProbe = observePromise(
      callPublicPromise(hostB, 'prepareExit', [attemptBId]),
      'live Game parent B prepare',
    )
    await flushBoundedUiWork()
    expectObservedPending(prepareBProbe)
    await expectGameExitLocked(hostB)
    expect(saveCallsFor(hostB)).toEqual([])

    requestB.resolve(VALID_RETRY_PATH)
    await flushBoundedUiWork()
    expectObservedPending(prepareBProbe)
    expect(gamePathInput(hostB).value).toBe(VALID_RETRY_PATH)
    expect(saveCallsFor(hostB)).toHaveLength(1)
    expectCompleteCanonicalSnapshot(saveCallsFor(hostB)[0], VALID_RETRY_PATH)
    expect(hostB.settingsSavedSnapshots).toEqual([])
    expect(autoSaveFeedback).toEqual([])
    expect(finalSaveB.isSettled()).toBe(false)

    finalSaveB.resolve(true)
    await flushBoundedUiWork()
    await requestB.drained
    expectObservedExit(prepareBProbe, { ok: true })
    expect(hostB.settingsSavedSnapshots).toEqual([
      expectedCanonicalSnapshot(VALID_RETRY_PATH),
    ])
    const commitBProbe = observePromise(
      callPublicPromise(hostB, 'commitExit', [attemptBId]),
      'live Game parent B commit',
    )
    await flushBoundedUiWork()
    expectObservedExit(commitBProbe, { ok: true })
    expect(externalSaveSnapshots).toHaveLength(saveCallsFor(hostB).length)
    expect(sqliteSaveCalls).toBe(0)

    const bPathAfterCommit = gamePathInput(hostB).value
    const bEventsAfterCommit = captureCurrentSettingsSaved(hostB)
    const savesAfterBCommit = externalSaveSnapshots.length
    const notificationsAfterBCommit = cloneValue(notificationCalls)
    const feedbackAfterBCommit = cloneValue(autoSaveFeedback)
    const customPagesAfterBCommit = customPagesUpdatedCount

    for (const ended of endedOwners) {
      deliverToolOutcome(ended.request, ended.outcome)
      await ended.request.drained
      await flushBoundedUiWork()
      expectObservedExit(ended.prepareProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(ended.mounted.settingsSavedSnapshots).toEqual(ended.initialEvents)
      expect(gamePathInput(hostB).value).toBe(bPathAfterCommit)
      expect(hostB.settingsSavedSnapshots).toEqual(bEventsAfterCommit)
      expect(externalSaveSnapshots).toHaveLength(savesAfterBCommit)
      expect(notificationCalls).toEqual(notificationsAfterBCommit)
      expect(autoSaveFeedback).toEqual(feedbackAfterBCommit)
      expect(customPagesUpdatedCount).toBe(customPagesAfterBCommit)
    }
    expectNoUnhandledRejections()
    await unmountSettingsView(hostB)
    await resetPresentationBetweenHosts()
  })
})

function settingsSavedSnapshotsFor(mounted: MountedSettingsView): unknown[] {
  return cloneValue(mounted.settingsSavedSnapshots)
}

