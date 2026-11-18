import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import SettingsView from '../../pages/SettingsView.vue'
import alertService from '../../utils/AlertService'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager'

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
  nativeStart: number
  autoSaveStart: number
  settingsSavedStart: number
  settingsSavedSnapshots: unknown[]
}

interface NativeResult {
  success: boolean
  enabled?: boolean
  error?: string
}

interface NativeOperation {
  method: string
  enabled: boolean
}

interface NotificationCall {
  method: string
  args: unknown[]
}

interface AutoSaveFeedback {
  success: boolean
  errorMessage?: string
}

const SYNTHETIC_SAVE_DATA_PATH = 'S:/synthetic-settings'
const SYNTHETIC_REJECTION_MESSAGE = 'synthetic final settings save rejection'
const FLATTENED_NOVEL_FIELDS = [
  'novelDefaultOpenMode',
  'novelFontSize',
  'novelLineHeight',
  'novelFontFamily',
  'novelBackgroundColor',
  'novelTextColor',
  'novelWordsPerPage',
  'novelShowProgress',
]
const ROOT_APPEARANCE_ATTRIBUTES = [
  'data-theme',
  'data-theme-pack',
  'data-color-scheme',
  'data-density',
  'data-radius',
  'data-shadow',
  'lang',
]

let ownedApps: OwnedApp[] = []
let ownedControls: DeferredControl[] = []
let queuedSaveResponses: Deferred<boolean>[] = []
let queuedNativeResponses: Deferred<NativeResult>[] = []
let ownedProbes: ProbeObserver[] = []
let ownedUnhandledListeners: EventListener[] = []
let externalSaveSnapshots: unknown[] = []
let externalReadCalls = 0
let syntheticSqliteSaveCalls = 0
let setDataDirectoryCalls: string[] = []
let nativeOperations: NativeOperation[] = []
let nativeNotifications: unknown[][] = []
let snapshotCreateCalls = 0
let notificationCalls: NotificationCall[] = []
let autoSaveFeedback: AutoSaveFeedback[] = []
let alertCalls: string[] = []
let unhandledRejections: string[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalWindowAlertDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLocalStorage = new Map<string, string>()
let originalSessionStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new Error('The owned SettingsView fixture requires JSON-compatible snapshots.')
  }
  return JSON.parse(serialized) as T
}

function createSettingsFixture() {
  return {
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
    novelDefaultOpenMode: 'internal',
    novelFontSize: 18,
    novelLineHeight: 1.6,
    novelFontFamily: 'Microsoft YaHei, sans-serif',
    novelBackgroundColor: '#ffffff',
    novelTextColor: '#333333',
    novelWordsPerPage: 1000,
    novelShowProgress: true,
    autoCheckUpdates: true,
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

function recordExternalSave(settings: unknown): Promise<boolean> {
  externalSaveSnapshots.push(cloneValue(settings))
  const deferred = queuedSaveResponses.shift()
  return deferred?.promise ?? Promise.resolve(true)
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

function installElectronApi(): void {
  const api = {
    sqliteSaveSettings: vi.fn(async () => {
      syntheticSqliteSaveCalls += 1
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
    setAutoStart: vi.fn((enabled: boolean): Promise<NativeResult> => {
      nativeOperations.push({ method: 'setAutoStart', enabled })
      const deferred = queuedNativeResponses.shift()
      return deferred?.promise ?? Promise.resolve({ success: true, enabled })
    }),
    setMinimizeToTray: vi.fn((enabled: boolean): Promise<NativeResult> => {
      nativeOperations.push({ method: 'setMinimizeToTray', enabled })
      return Promise.resolve({ success: true, enabled })
    }),
    setSafetyKey: vi.fn(async () => ({ success: true })),
    updateShowWindowShortcut: vi.fn(async (shortcut: string) => ({
      success: true,
      enabled: shortcut.length > 0,
    })),
    showNotification: vi.fn((...args: unknown[]) => {
      nativeNotifications.push(args)
    }),
    databaseSnapshotCreate: vi.fn(async () => {
      snapshotCreateCalls += 1
      return { ok: false, code: 'NOT_AVAILABLE' }
    }),
    databaseSnapshotInspect: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
    databaseSnapshotOpenLast: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
    selectFolder: vi.fn(async () => ({ canceled: true })),
    selectFile: vi.fn(async () => ({ canceled: true })),
    selectExecutableFile: vi.fn(async () => ({ canceled: true })),
    selectImageFile: vi.fn(async () => ({ canceled: true })),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function installSaveManagerBoundaries(): void {
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => {
    externalReadCalls += 1
    return createSettingsFixture()
  })
  vi.spyOn(saveManager, 'saveSettings').mockImplementation((settings) => recordExternalSave(settings))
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
  const fakeAlert: typeof window.alert = (message?: string) => {
    alertCalls.push(message ?? '')
  }
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeAlert,
  })
  vi.spyOn(alertService, 'show').mockImplementation((options) => {
    alertCalls.push(typeof options === 'string' ? options : options.message)
    return Promise.resolve()
  })
}

function createOwnedHost(owner: string): HTMLDivElement {
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-exit-save-owner-' + owner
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
  const host = createOwnedHost(owner)
  const routeName = 'settings-exit-save-owner-' + owner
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

  const settingsSavedSnapshots: unknown[] = []
  const app = createApp(SettingsView, {
    onSettingsSaved: (settings: unknown) => settingsSavedSnapshots.push(cloneValue(settings)),
  })
  app.use(router)
  app.use(FunUI)
  app.use(i18n)
  const readStart = externalReadCalls
  const owned: OwnedApp = { app, host }
  ownedApps.push(owned)
  const publicInstance = app.mount(host)
  if (!publicInstance) throw new Error('The real SettingsView did not mount.')

  await flushBoundedUiWork()
  const mounted: MountedSettingsView = {
    ...owned,
    publicInstance,
    saveStart: externalSaveSnapshots.length,
    readStart,
    nativeStart: nativeOperations.length,
    autoSaveStart: autoSaveFeedback.length,
    settingsSavedStart: settingsSavedSnapshots.length,
    settingsSavedSnapshots,
  }
  expect(host.querySelector('[data-testid="settings-page"]')).not.toBeNull()
  requireRealSettingsChildren(mounted)
  return mounted
}

function requireRealSettingsChildren(mounted: MountedSettingsView): void {
  const snapshotButton = mounted.host.querySelector<HTMLButtonElement>(
    '[data-testid="database-snapshot-create"]',
  )
  if (!snapshotButton) throw new Error('The real DatabaseSnapshotSettings child was not rendered.')

  const pickerInputs = Array.from(
    mounted.host.querySelectorAll<HTMLInputElement>('.setting-item input.setting-input[readonly]'),
  )
  const saveDataPickerInput = pickerInputs.find((input) => input.value.includes('synthetic-settings'))
  if (!saveDataPickerInput) {
    throw new Error('The real custom SaveData picker did not render the owned synthetic path.')
  }
  if (!saveDataPickerInput.closest('.setting-item')?.querySelector('button.btn-browse')) {
    throw new Error('The real custom SaveData picker browse control was not rendered.')
  }
  if (setDataDirectoryCalls.length === 0
      || !setDataDirectoryCalls.every((path) => path.startsWith(SYNTHETIC_SAVE_DATA_PATH))) {
    throw new Error('SettingsView did not keep the SaveManager directory inside the synthetic fixture.')
  }
}

function requireSettingsToggle(host: HTMLElement, translationKey: string): HTMLInputElement {
  const label = i18n.global.t(translationKey)
  const item = Array.from(host.querySelectorAll<HTMLElement>('.setting-item'))
    .find((candidate) => candidate.querySelector('.setting-title')?.textContent?.trim() === label)
  const input = item?.querySelector<HTMLInputElement>('input[type="checkbox"]')
  if (!input) throw new Error('The rendered settings toggle was not found: ' + translationKey)
  return input
}

function observePromise(
  promise: Promise<unknown>,
  label: string,
  includeInCleanup = true,
): ProbeObserver {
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
  if (includeInCleanup) ownedProbes.push(observer)
  return observer
}

async function verifyObserverSanity(): Promise<void> {
  const fulfilledValue = { state: 'fulfilled' }
  const fulfilledProbe = observePromise(
    Promise.resolve(fulfilledValue),
    'observer sanity fulfilled',
    false,
  )
  const rejectionReason = new Error('observer sanity rejection')
  const rejectedProbe = observePromise(
    Promise.reject(rejectionReason),
    'observer sanity rejected',
    false,
  )

  const releasedValue = { state: 'released' }
  let releasedFallbackCalls = 0
  const releasedControl = createDeferred('observer sanity released control', () => {
    releasedFallbackCalls += 1
    return releasedValue
  })
  const releasedProbe = observePromise(
    releasedControl.promise,
    'observer sanity released',
    false,
  )
  expectObservedPending(releasedProbe)
  releasedControl.release()
  releasedControl.release()

  const fallbackError = new Error('observer sanity fallback failure')
  let fallbackCalls = 0
  const rejectedControl = createDeferred('observer sanity rejecting control', () => {
    fallbackCalls += 1
    throw fallbackError
  })
  const rejectedControlProbe = observePromise(
    rejectedControl.promise,
    'observer sanity controlled rejection',
    false,
  )
  expectObservedPending(rejectedControlProbe)
  rejectedControl.release()
  rejectedControl.release()

  expect(releasedControl.isSettled()).toBe(true)
  expect(rejectedControl.isSettled()).toBe(true)
  await Promise.all([releasedControl.drained, rejectedControl.drained])
  await flushPromises()

  expect(fulfilledProbe.read()).toEqual({ status: 'fulfilled', value: fulfilledValue })
  expect(rejectedProbe.read()).toEqual({ status: 'rejected', reason: rejectionReason })
  expect(releasedProbe.read()).toEqual({ status: 'fulfilled', value: releasedValue })
  expect(rejectedControlProbe.read()).toEqual({ status: 'rejected', reason: fallbackError })
  expect(releasedFallbackCalls).toBe(1)
  expect(fallbackCalls).toBe(1)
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

function expectSaveSnapshot(
  snapshot: unknown,
  expected: Record<string, unknown>,
): void {
  expect(snapshot).toMatchObject(expected)
  for (const field of FLATTENED_NOVEL_FIELDS) {
    expect(snapshot).not.toHaveProperty(field)
  }
}

function saveCallsFor(mounted: MountedSettingsView): unknown[] {
  return externalSaveSnapshots.slice(mounted.saveStart)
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
  ownedUnhandledListeners.push(listener)
  window.addEventListener('unhandledrejection', listener)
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

beforeEach(async () => {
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
  queuedNativeResponses = []
  ownedProbes = []
  ownedUnhandledListeners = []
  externalSaveSnapshots = []
  externalReadCalls = 0
  syntheticSqliteSaveCalls = 0
  setDataDirectoryCalls = []
  nativeOperations = []
  nativeNotifications = []
  snapshotCreateCalls = 0
  notificationCalls = []
  autoSaveFeedback = []
  alertCalls = []
  unhandledRejections = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  appearanceManager.__resetForTest()
  installMatchMedia()
  installElectronApi()
  installSaveManagerBoundaries()
  installNotificationBoundaries()
  installAlertBoundary()
  observeUnhandledRejections()
  await verifyObserverSanity()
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
    for (const listener of ownedUnhandledListeners) {
      try {
        window.removeEventListener('unhandledrejection', listener)
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    ownedUnhandledListeners = []
    queuedSaveResponses = []
    queuedNativeResponses = []

    const restorationSteps: Array<{ label: string; run(): void }> = [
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
      { label: 'unstub globals', run: () => vi.unstubAllGlobals() },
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

describe('SettingsView 公共退出所有者的最终保存确认', () => {
  it('真实General自动备份开关只在现有Boolean保存确认后发出自动保存成功与父事件', async () => {
    const mounted = await mountSettingsView('live-backup-toggle')
    const backupToggle = requireSettingsToggle(mounted.host, 'settings.autoBackup.title')
    const heldSave = createDeferred<boolean>('live backup save', () => false)
    queuedSaveResponses.push(heldSave)

    expect(backupToggle.checked).toBe(false)
    backupToggle.click()
    await nextTick()
    expect(backupToggle.checked).toBe(true)

    await vi.advanceTimersByTimeAsync(999)
    await flushBoundedUiWork()
    expect(saveCallsFor(mounted)).toEqual([])
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    await flushBoundedUiWork()
    expect(saveCallsFor(mounted)).toHaveLength(1)
    const pendingSnapshot = saveCallsFor(mounted)[0]
    expectSaveSnapshot(pendingSnapshot, {
      autoBackupEnabled: true,
      autoBackupInterval: 15,
      maxBackupCount: 7,
      saveDataLocation: 'custom',
      saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
      customAppTitle: 'Synthetic title to preserve',
      novel: {
        listPageSize: 20,
        defaultOpenMode: 'internal',
        readerSettings: { fontSize: 18, lineHeight: 1.6 },
      },
      game: { listPageSize: 20, localeEmulatorPath: '' },
      recommendations: { enabled: false },
    })
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

    heldSave.resolve(true)
    await flushBoundedUiWork()
    expect(backupToggle.checked).toBe(true)
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([pendingSnapshot])
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])
    expect(externalReadCalls).toBeGreaterThan(mounted.readStart)
    expect(nativeOperations.slice(mounted.nativeStart)).toEqual([])
    expect(syntheticSqliteSaveCalls).toBe(0)
    expectNoUnhandledRejections()
  })

  it('waits for the accepted native change and old autosave before one final snapshot save and commit', async () => {
    const mounted = await mountSettingsView('native-and-old-save')
    const autoStart = requireSettingsToggle(mounted.host, 'settings.autoStart.title')
    const nativeResult = createDeferred<NativeResult>(
      'held auto-start result',
      () => ({ success: false, enabled: false }),
    )
    const oldAutoSave = createDeferred<boolean>('held accepted autosave', () => false)
    const finalSave = createDeferred<boolean>('held final snapshot save', () => false)
    queuedNativeResponses.push(nativeResult)
    queuedSaveResponses.push(oldAutoSave, finalSave)

    autoStart.click()
    await nextTick()
    expect(autoStart.checked).toBe(true)
    expect(nativeOperations.slice(mounted.nativeStart)).toEqual([
      { method: 'setAutoStart', enabled: true },
    ])

    await vi.advanceTimersByTimeAsync(1000)
    await flushBoundedUiWork()
    expect(saveCallsFor(mounted)).toHaveLength(1)
    expectSaveSnapshot(saveCallsFor(mounted)[0], { autoStart: true })
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])

    const attemptId = 'native-and-old-save-attempt'
    const firstPrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
    const duplicatePrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
    expect(duplicatePrepare).toBe(firstPrepare)
    const prepareProbe = observePromise(firstPrepare, 'native and old autosave prepare')
    const busyProbe = observePromise(
      callPublicPromise(mounted, 'prepareExit', ['different-attempt']),
      'different attempt while prepare is held',
    )
    await flushBoundedUiWork()
    expectObservedPending(prepareProbe)
    expectObservedExit(busyProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(saveCallsFor(mounted)).toHaveLength(1)

    const snapshotButton = mounted.host.querySelector<HTMLButtonElement>(
      '[data-testid="database-snapshot-create"]',
    )
    if (!snapshotButton) throw new Error('The real snapshot create control was not found.')
    expect(snapshotButton.disabled).toBe(true)
    snapshotButton.click()
    await flushBoundedUiWork()
    expect(snapshotCreateCalls).toBe(0)

    nativeResult.resolve({ success: true, enabled: true })
    await flushBoundedUiWork()
    expectObservedPending(prepareProbe)
    expect(saveCallsFor(mounted)).toHaveLength(1)
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

    oldAutoSave.resolve(true)
    await flushBoundedUiWork()
    expect(saveCallsFor(mounted)).toHaveLength(2)
    const finalSnapshot = saveCallsFor(mounted)[1]
    expectSaveSnapshot(finalSnapshot, {
      autoStart: true,
      autoBackupEnabled: false,
      recommendations: { enabled: false },
    })
    expectObservedPending(prepareProbe)
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toHaveLength(1)

    finalSave.resolve(true)
    await flushBoundedUiWork()
    expectObservedExit(prepareProbe, { ok: true })

    const commitProbe = observePromise(
      callPublicPromise(mounted, 'commitExit', [attemptId]),
      'native and old autosave commit',
    )
    await flushBoundedUiWork()
    expectObservedExit(commitProbe, { ok: true })
    expect(saveCallsFor(mounted)).toHaveLength(2)
    expect(nativeOperations.slice(mounted.nativeStart)).toEqual([
      { method: 'setAutoStart', enabled: true },
    ])
    expect(autoStart.checked).toBe(true)
    expectNoUnhandledRejections()
  })

  it('returns EXIT_SAVE_FAILED for false and rejected final saves, keeps the failed lease, and retries only after abort', async () => {
    const scenarios = [
      { owner: 'final-save-false', outcome: 'false' as const },
      { owner: 'final-save-reject', outcome: 'reject' as const },
    ]

    for (const scenario of scenarios) {
      const mounted = await mountSettingsView(scenario.owner)
      const backupToggle = requireSettingsToggle(mounted.host, 'settings.autoBackup.title')
      backupToggle.click()
      await nextTick()
      expect(backupToggle.checked).toBe(true)
      expect(saveCallsFor(mounted)).toEqual([])

      const failedSave = createDeferred<boolean>(
        scenario.owner + ' final save',
        () => false,
      )
      queuedSaveResponses.push(failedSave)
      const failedAttemptId = scenario.owner + '-failed-attempt'
      const failedPrepare = observePromise(
        callPublicPromise(mounted, 'prepareExit', [failedAttemptId]),
        scenario.owner + ' failed prepare',
      )
      await flushBoundedUiWork()
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expectSaveSnapshot(saveCallsFor(mounted)[0], { autoBackupEnabled: true })
      expectObservedPending(failedPrepare)

      if (scenario.outcome === 'reject') {
        failedSave.reject(new Error(SYNTHETIC_REJECTION_MESSAGE))
      } else {
        failedSave.resolve(false)
      }
      await flushBoundedUiWork()
      expectObservedExit(failedPrepare, { ok: false, code: 'EXIT_SAVE_FAILED' })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart).every((entry) => !entry.success)).toBe(true)

      const busyProbe = observePromise(
        callPublicPromise(mounted, 'prepareExit', [scenario.owner + '-different-attempt']),
        scenario.owner + ' different attempt under failed lease',
      )
      await flushBoundedUiWork()
      expectObservedExit(busyProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(backupToggle.disabled).toBe(true)
      const saveCountBeforeBlockedClick = saveCallsFor(mounted).length
      backupToggle.click()
      await flushBoundedUiWork()
      expect(backupToggle.checked).toBe(true)
      expect(saveCallsFor(mounted)).toHaveLength(saveCountBeforeBlockedClick)

      expect(readExitResult(callPublicMethod(mounted, 'abortExit', [failedAttemptId]))).toEqual({
        ok: true,
      })
      await nextTick()
      expect(backupToggle.disabled).toBe(false)

      const retrySave = createDeferred<boolean>(scenario.owner + ' retry save', () => false)
      queuedSaveResponses.push(retrySave)
      const retryAttemptId = scenario.owner + '-retry-attempt'
      const retryPrepare = observePromise(
        callPublicPromise(mounted, 'prepareExit', [retryAttemptId]),
        scenario.owner + ' retry prepare',
      )
      await flushBoundedUiWork()
      expect(saveCallsFor(mounted)).toHaveLength(2)
      expectSaveSnapshot(saveCallsFor(mounted)[1], { autoBackupEnabled: true })
      expectObservedPending(retryPrepare)

      retrySave.resolve(true)
      await flushBoundedUiWork()
      expectObservedExit(retryPrepare, { ok: true })
      const commitProbe = observePromise(
        callPublicPromise(mounted, 'commitExit', [retryAttemptId]),
        scenario.owner + ' retry commit',
      )
      await flushBoundedUiWork()
      expectObservedExit(commitProbe, { ok: true })
      expect(backupToggle.checked).toBe(true)
      expect(saveCallsFor(mounted)).toHaveLength(2)
      expectNoUnhandledRejections()

      await unmountSettingsView(mounted)
      await resetPresentationBetweenHosts()
    }
  })

  it('ends an unmounted native owner while a second real Settings host completes and commits independently', async () => {
    const nativeA = createDeferred<NativeResult>(
      'host A held auto-start result',
      () => ({ success: false, enabled: false }),
    )
    queuedNativeResponses.push(nativeA)
    const hostA = await mountSettingsView('unmounted-native-owner-a')
    const toggleA = requireSettingsToggle(hostA.host, 'settings.autoStart.title')
    toggleA.click()
    await nextTick()
    expect(nativeOperations.slice(hostA.nativeStart)).toEqual([
      { method: 'setAutoStart', enabled: true },
    ])

    const attemptAId = 'unmounted-native-owner-a-attempt'
    const prepareAProbe = observePromise(
      callPublicPromise(hostA, 'prepareExit', [attemptAId]),
      'unmounted host A prepare',
    )
    await flushBoundedUiWork()
    expectObservedPending(prepareAProbe)
    expect(saveCallsFor(hostA)).toEqual([])

    await unmountSettingsView(hostA)
    expect(hostA.host.isConnected).toBe(false)
    expect(hostA.host.querySelector('[data-testid="settings-page"]')).toBeNull()
    const afterUnmountProbe = observePromise(
      callPublicPromise(hostA, 'prepareExit', ['unmounted-native-owner-a-after-end']),
      'host A public guard after unmount',
    )
    await flushBoundedUiWork()
    expectObservedExit(afterUnmountProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })

    await resetPresentationBetweenHosts()
    const nativeB = createDeferred<NativeResult>(
      'host B held auto-start result',
      () => ({ success: false, enabled: false }),
    )
    queuedNativeResponses.push(nativeB)
    const hostB = await mountSettingsView('unmounted-native-owner-b')
    const toggleB = requireSettingsToggle(hostB.host, 'settings.autoStart.title')
    toggleB.click()
    await nextTick()
    const finalSaveB = createDeferred<boolean>('host B final save', () => false)
    queuedSaveResponses.push(finalSaveB)

    const attemptBId = 'unmounted-native-owner-b-attempt'
    const prepareBProbe = observePromise(
      callPublicPromise(hostB, 'prepareExit', [attemptBId]),
      'host B prepare',
    )
    await flushBoundedUiWork()
    expectObservedPending(prepareBProbe)
    expect(saveCallsFor(hostB)).toEqual([])

    nativeB.resolve({ success: true, enabled: true })
    await flushBoundedUiWork()
    expect(saveCallsFor(hostB)).toHaveLength(1)
    expectSaveSnapshot(saveCallsFor(hostB)[0], { autoStart: true })
    expectObservedPending(prepareBProbe)

    finalSaveB.resolve(true)
    await flushBoundedUiWork()
    expectObservedExit(prepareBProbe, { ok: true })
    const commitBProbe = observePromise(
      callPublicPromise(hostB, 'commitExit', [attemptBId]),
      'host B commit',
    )
    await flushBoundedUiWork()
    expectObservedExit(commitBProbe, { ok: true })
    expect(saveCallsFor(hostB)).toHaveLength(1)
    expect(toggleB.checked).toBe(true)

    const hostAEventsBeforeLateResult = hostA.settingsSavedSnapshots.length
    const hostBEventsBeforeLateResult = hostB.settingsSavedSnapshots.length
    const savesBeforeLateResult = externalSaveSnapshots.length
    const notificationsBeforeLateResult = cloneValue(notificationCalls)
    const alertsBeforeLateResult = cloneValue(alertCalls)
    const nativeNotificationsBeforeLateResult = cloneValue(nativeNotifications)
    const nativeOperationsBeforeLateResult = cloneValue(nativeOperations)
    const hostBCheckedBeforeLateResult = toggleB.checked

    nativeA.resolve({ success: true, enabled: true })
    await flushBoundedUiWork()
    expectObservedExit(prepareAProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(hostA.settingsSavedSnapshots).toHaveLength(hostAEventsBeforeLateResult)
    expect(hostB.settingsSavedSnapshots).toHaveLength(hostBEventsBeforeLateResult)
    expect(externalSaveSnapshots).toHaveLength(savesBeforeLateResult)
    expect(notificationCalls).toEqual(notificationsBeforeLateResult)
    expect(alertCalls).toEqual(alertsBeforeLateResult)
    expect(nativeNotifications).toEqual(nativeNotificationsBeforeLateResult)
    expect(nativeOperations).toEqual(nativeOperationsBeforeLateResult)
    expect(toggleB.checked).toBe(hostBCheckedBeforeLateResult)
    expect(hostA.host.isConnected).toBe(false)
    expect(hostA.host.querySelector('[data-testid="settings-page"]')).toBeNull()
    expectNoUnhandledRejections()

    await unmountSettingsView(hostB)
    expect(document.querySelectorAll('[data-test-owner^="settings-exit-save-owner-"]')).toHaveLength(0)
  })
})
