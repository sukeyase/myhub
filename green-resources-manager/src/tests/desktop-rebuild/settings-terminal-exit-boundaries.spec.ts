import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, toRaw, type App } from 'vue'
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
  const serialized = JSON.stringify(toRaw(value))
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
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => {
    externalReadCalls += 1
    return { ok: true, source: 'stored', settings: createSettingsFixture() }
  })
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation((settings) => recordExternalSave(settings))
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


async function cleanupOwnedCase(mounted: MountedSettingsView | null): Promise<void> {
  try {
    if (mounted) await unmountSettingsView(mounted)
    for (const owned of ownedApps.splice(0)) {
      try {
        owned.app.unmount()
      } finally {
        owned.host.remove()
      }
    }
  } finally {
    for (const control of ownedControls) control.release()
    await Promise.all(ownedControls.map((control) => control.drained))
    await flushBoundedUiWork()
  }
}

describe('SettingsView 父退出终止与取消边界', () => {
  it('prepares Personalization through its real child, persists focused drafts, and retries a failed final save', async () => {
    let mounted: MountedSettingsView | null = null
    try {
      mounted = await mountSettingsView('personalization-exit-owner')
      const button = mounted.host.querySelector<HTMLButtonElement>('[data-category="personalization"]')
      if (!button) throw new Error('Personalization category unavailable')
      button.click()
      await flushBoundedUiWork()
      const inputs = mounted.host.querySelectorAll<HTMLInputElement>('.personalization-settings input:not([readonly])')
      expect(inputs).toHaveLength(2)
      inputs[0].value = 'Focused draft title'
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
      inputs[1].value = 'Focused draft subtitle'
      inputs[1].dispatchEvent(new Event('input', { bubbles: true }))
      await flushBoundedUiWork()
      const finalSave = createDeferred<boolean>('personalization failed final save', () => false)
      queuedSaveResponses.push(finalSave)
      const preparation = observePromise(callPublicPromise(mounted, 'prepareExit', ['personalization-first']), 'personalization first')
      await flushBoundedUiWork()
      expectObservedPending(preparation)
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expectSaveSnapshot(saveCallsFor(mounted)[0], {
        customAppTitle: 'Focused draft title', customAppSubtitle: 'Focused draft subtitle',
      })
      expect(mounted.host.querySelector<HTMLFieldSetElement>('.personalization-settings fieldset')?.disabled).toBe(true)
      finalSave.resolve(false)
      await flushBoundedUiWork()
      expectObservedExit(preparation, { ok: false, code: 'EXIT_SAVE_FAILED' })
      expect(readExitResult(callPublicMethod(mounted, 'abortExit', ['personalization-first']))).toEqual({ ok: true })
      await flushBoundedUiWork()
      expect(mounted.host.querySelector<HTMLFieldSetElement>('.personalization-settings fieldset')?.disabled).toBe(false)
      const retried = observePromise(callPublicPromise(mounted, 'prepareExit', ['personalization-retry']), 'personalization retry')
      await flushBoundedUiWork()
      expectObservedExit(retried, { ok: true })
      const retrySnapshots = saveCallsFor(mounted)
      expectSaveSnapshot(retrySnapshots[retrySnapshots.length - 1], {
        customAppTitle: 'Focused draft title', customAppSubtitle: 'Focused draft subtitle',
      })
      const committed = observePromise(callPublicPromise(mounted, 'commitExit', ['personalization-retry']), 'personalization commit')
      await flushBoundedUiWork()
      expectObservedExit(committed, { ok: true })
    } finally {
      await cleanupOwnedCase(mounted)
    }
  })

  it.each(['audios', 'websites', 'videos'])('prepares, aborts, retries and commits the real %s owner with a final parent snapshot', async (category) => {
    let mounted: MountedSettingsView | null = null
    try {
      mounted = await mountSettingsView('basic-exit-' + category)
      mounted.host.querySelector<HTMLButtonElement>('[data-category="' + category + '"]')!.click()
      await flushBoundedUiWork()
      const owner = callPublicMethod(mounted, 'resolveSettingsExitOwner', []) as {
        prepareExit: (id: string) => Promise<ExitResult>
      }
      expect(owner).toBeTruthy()
      const videoSelect = mounted.host.querySelector<HTMLSelectElement>('select[data-testid="open-with-default-video"]')
      if (category === 'videos') {
        expect(videoSelect).toBeTruthy()
        videoSelect!.value = 'system'
        videoSelect!.dispatchEvent(new Event('change', { bubbles: true }))
        await flushBoundedUiWork()
        expect(saveCallsFor(mounted)).toHaveLength(1)
        expectSaveSnapshot(saveCallsFor(mounted)[0], {
          resourceOpenWith: expect.objectContaining({ defaults: expect.objectContaining({ video: { mode: 'system' } }) }),
        })
      }
      const parent = mounted.publicInstance as { settings: { autoCheckUpdates: boolean } }
      parent.settings.autoCheckUpdates = false
      const previousSaveCount = saveCallsFor(mounted).length
      const heldSave = createDeferred<boolean>('basic final snapshot', () => false)
      queuedSaveResponses.push(heldSave)
      const first = observePromise(callPublicPromise(mounted, 'prepareExit', ['basic-first']), 'basic first')
      await flushBoundedUiWork()
      expectObservedPending(first)
      expect(saveCallsFor(mounted)).toHaveLength(previousSaveCount + 1)
      if (videoSelect) {
        expect(mounted.host.querySelector<HTMLFieldSetElement>('fieldset')?.disabled).toBe(true)
        videoSelect.value = 'internal'
        videoSelect.dispatchEvent(new Event('change', { bubbles: true }))
        await flushBoundedUiWork()
        expect(saveCallsFor(mounted)).toHaveLength(previousSaveCount + 1)
        expectSaveSnapshot(saveCallsFor(mounted)[previousSaveCount], {
          resourceOpenWith: expect.objectContaining({ defaults: expect.objectContaining({ video: { mode: 'system' } }) }),
        })
      }
      heldSave.resolve(false)
      await flushBoundedUiWork()
      expectObservedExit(first, { ok: false, code: 'EXIT_SAVE_FAILED' })
      expect(readExitResult(callPublicMethod(mounted, 'abortExit', ['basic-first']))).toEqual({ ok: true })
      await flushBoundedUiWork()
      if (category === 'videos') expect(mounted.host.querySelector<HTMLFieldSetElement>('fieldset')?.disabled).toBe(false)
      const retry = observePromise(callPublicPromise(mounted, 'prepareExit', ['basic-retry']), 'basic retry')
      await flushBoundedUiWork()
      expectObservedExit(retry, { ok: true })
      if (videoSelect) {
        expectSaveSnapshot(saveCallsFor(mounted)[saveCallsFor(mounted).length - 1], {
          resourceOpenWith: expect.objectContaining({ defaults: expect.objectContaining({ video: { mode: 'system' } }) }),
        })
      }
      const committed = observePromise(callPublicPromise(mounted, 'commitExit', ['basic-retry']), 'basic commit')
      await flushBoundedUiWork()
      expectObservedExit(committed, { ok: true })
      expect(await owner.prepareExit('after-commit')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    } finally {
      await cleanupOwnedCase(mounted)
    }
  })

  it('rejects invalid, unprepared, deliberately missing and malformed owners without saving', async () => {
    let mounted: MountedSettingsView | null = null
    try {
      mounted = await mountSettingsView('terminal-invalid-and-unavailable')
      const invalidIds = ['', ' ', 'x'.repeat(129)]

      for (const [index, attemptId] of invalidIds.entries()) {
        const prepareProbe = observePromise(
          callPublicPromise(mounted, 'prepareExit', [attemptId]),
          'invalid prepare ' + index,
        )
        const commitProbe = observePromise(
          callPublicPromise(mounted, 'commitExit', [attemptId]),
          'invalid commit ' + index,
        )
        const abortResult = callPublicMethod(mounted, 'abortExit', [attemptId])

        await flushBoundedUiWork()
        expectObservedExit(prepareProbe, { ok: false, code: 'INVALID_EXIT_ATTEMPT' })
        expectObservedExit(commitProbe, { ok: false, code: 'INVALID_EXIT_ATTEMPT' })
        expect(readExitResult(abortResult)).toEqual({
          ok: false,
          code: 'INVALID_EXIT_ATTEMPT',
        })
      }

      const notPreparedId = 'valid-but-not-prepared'
      const notPreparedCommit = observePromise(
        callPublicPromise(mounted, 'commitExit', [notPreparedId]),
        'commit without prepare',
      )
      const notPreparedAbort = callPublicMethod(mounted, 'abortExit', [notPreparedId])
      await flushBoundedUiWork()
      expectObservedExit(notPreparedCommit, { ok: false, code: 'EXIT_NOT_PREPARED' })
      expect(readExitResult(notPreparedAbort)).toEqual({
        ok: false,
        code: 'EXIT_NOT_PREPARED',
      })
      expect(saveCallsFor(mounted)).toEqual([])
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

      const nativeStart = nativeOperations.length
      const audioButton = mounted.host.querySelector<HTMLButtonElement>(
        '[data-category="audios"]',
      )
      if (!audioButton) throw new Error('The real Audios category button was not rendered.')
      expect(audioButton.disabled).toBe(false)
      audioButton.click()
      await flushBoundedUiWork()
      expect(mounted.host.querySelector('[data-category="audios"][aria-current="page"]')).not.toBeNull()
      const audioCard = mounted.host.querySelector<HTMLFieldSetElement>(
        '[data-testid="settings-content"] fieldset.audio-settings',
      )
      expect(audioCard).not.toBeNull()
      expect(audioCard?.disabled).toBe(false)
      expect(audioCard?.querySelector('.setting-title')?.textContent?.trim()).toBe('播放器位置')
      const audioLayout = audioCard?.querySelector<HTMLSelectElement>('select.setting-select')
      expect(audioLayout).not.toBeNull()
      expect(audioLayout?.value).toBe('mainbar')
      expect(Array.from(audioLayout?.options ?? []).map(option => option.value)).toEqual(['mainbar', 'bottom'])
      const audioTrigger = audioCard?.querySelector<HTMLButtonElement>('button.setting-select[role=combobox]')
      const audioLabel = audioCard?.querySelector<HTMLLabelElement>('label.setting-label')
      expect(audioTrigger?.id).toBeTruthy()
      expect(audioLabel?.htmlFor).toBe(audioTrigger?.id)
      expect(audioLabel?.control).toBe(audioTrigger)
      expect(mounted.host.querySelector('.grm-desktop-game-settings-page')).toBeNull()
      expect(mounted.host.querySelector('.grm-desktop-general-settings')).toBeNull()

      const refs = toRaw(Reflect.get(mounted.publicInstance, '$refs')) as Record<string, unknown>
      const realAudioOwner = refs.audioSettingsRef
      expect(realAudioOwner).toBeTruthy()
      try {
        for (const [label, candidate] of [['missing', undefined], ['malformed', { prepareExit: () => ({ ok: true }) }]] as const) {
          refs.audioSettingsRef = candidate
          const unavailableOwner = observePromise(
            callPublicPromise(mounted, 'prepareExit', ['audio-' + label]),
            'Deliberately ' + label + ' owner',
          )
          await flushBoundedUiWork()
          expectObservedExit(unavailableOwner, { ok: false, code: 'EXIT_OWNER_UNAVAILABLE' })
          expect(saveCallsFor(mounted)).toEqual([])
          expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
          expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])
          expect(nativeOperations.slice(nativeStart)).toEqual([])
        }
      } finally {
        refs.audioSettingsRef = realAudioOwner
      }

      const generalButton = mounted.host.querySelector<HTMLButtonElement>(
        '[data-category="general"]',
      )
      if (!generalButton) throw new Error('The real General category button was not rendered.')
      expect(generalButton.disabled).toBe(false)
      generalButton.click()
      await flushBoundedUiWork()
      expect(mounted.host.querySelector('[data-category="general"][aria-current="page"]')).not.toBeNull()
      expect(mounted.host.querySelector('.grm-desktop-general-settings')).not.toBeNull()
      requireRealSettingsChildren(mounted)
      expect(saveCallsFor(mounted)).toEqual([])
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])
      expectNoUnhandledRejections()
    } finally {
      await cleanupOwnedCase(mounted)
    }
  })

  it('ends the committed parent owner for old and new attempt ids while the real Settings UI stays locked', async () => {
    let mounted: MountedSettingsView | null = null
    try {
      mounted = await mountSettingsView('terminal-committed-owner')
      const backupToggle = requireSettingsToggle(mounted.host, 'settings.autoBackup.title')
      const gamesButton = mounted.host.querySelector<HTMLButtonElement>(
        '[data-category="games"]',
      )
      if (!gamesButton) throw new Error('The real Games category button was not rendered.')

      const parent = mounted.publicInstance as { settings: { autoCheckUpdates: boolean } }
      parent.settings.autoCheckUpdates = false
      const finalSave = createDeferred<boolean>('held committed-owner final save', () => false)
      queuedSaveResponses.push(finalSave)
      const attemptId = 'terminal-committed-owner-attempt'
      const firstPreparePromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
      const sameIdPreparePromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
      expect(sameIdPreparePromise).toBe(firstPreparePromise)
      const prepareProbe = observePromise(firstPreparePromise, 'held committed-owner prepare')
      const busyProbe = observePromise(
        callPublicPromise(mounted, 'prepareExit', ['terminal-committed-owner-other']),
        'different attempt while final save is held',
      )
      const earlyCommitProbe = observePromise(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        'commit before final save confirmation',
      )

      await flushBoundedUiWork()
      expectObservedPending(prepareProbe)
      expectObservedExit(busyProbe, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expectObservedExit(earlyCommitProbe, { ok: false, code: 'EXIT_NOT_PREPARED' })
      expect(saveCallsFor(mounted)).toHaveLength(1)
      const finalSnapshot = saveCallsFor(mounted)[0]
      expectSaveSnapshot(finalSnapshot, {
        theme: 'auto',
        autoBackupEnabled: false,
        autoBackupInterval: 15,
        maxBackupCount: 7,
        saveDataLocation: 'custom',
        saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
        recommendations: { enabled: false },
      })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

      finalSave.resolve(true)
      await flushBoundedUiWork()
      expectObservedExit(prepareProbe, { ok: true })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([finalSnapshot])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])

      const commitProbe = observePromise(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        'committed parent owner',
      )
      await flushBoundedUiWork()
      expectObservedExit(commitProbe, { ok: true })
      expect(saveCallsFor(mounted)).toHaveLength(1)

      expect(gamesButton.disabled).toBe(true)
      expect(backupToggle.disabled).toBe(true)
      gamesButton.click()
      backupToggle.click()
      await flushBoundedUiWork()
      expect(mounted.host.querySelector('[data-category="general"][aria-current="page"]')).not.toBeNull()
      expect(backupToggle.checked).toBe(false)

      const newAttemptId = 'terminal-committed-owner-next-valid'
      for (const [label, postCommitId] of [
        ['original', attemptId],
        ['new', newAttemptId],
      ] as const) {
        const prepareAfterCommit = observePromise(
          callPublicPromise(mounted, 'prepareExit', [postCommitId]),
          label + ' prepare after commit',
        )
        const commitAfterCommit = observePromise(
          callPublicPromise(mounted, 'commitExit', [postCommitId]),
          label + ' commit after commit',
        )
        const abortAfterCommit = callPublicMethod(mounted, 'abortExit', [postCommitId])
        await flushBoundedUiWork()

        expectObservedExit(prepareAfterCommit, { ok: false, code: 'EXIT_OWNER_ENDED' })
        expectObservedExit(commitAfterCommit, { ok: false, code: 'EXIT_OWNER_ENDED' })
        expect(readExitResult(abortAfterCommit)).toEqual({
          ok: false,
          code: 'EXIT_OWNER_ENDED',
        })
      }

      expect(saveCallsFor(mounted)).toHaveLength(1)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([finalSnapshot])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])
      expectNoUnhandledRejections()
    } finally {
      await cleanupOwnedCase(mounted)
    }
  })

  it('drains an aborted final write before a new attempt writes its own current snapshot', async () => {
    let mounted: MountedSettingsView | null = null
    try {
      mounted = await mountSettingsView('terminal-abort-drain')
      const backupToggle = requireSettingsToggle(mounted.host, 'settings.autoBackup.title')
      const parent = mounted.publicInstance as { settings: { autoCheckUpdates: boolean } }
      parent.settings.autoCheckUpdates = false
      const oldFinalSave = createDeferred<boolean>('aborted attempt final save', () => false)
      queuedSaveResponses.push(oldFinalSave)

      const oldAttemptId = 'terminal-aborted-attempt'
      const oldPrepare = observePromise(
        callPublicPromise(mounted, 'prepareExit', [oldAttemptId]),
        'aborted attempt prepare',
      )
      await flushBoundedUiWork()
      expectObservedPending(oldPrepare)
      expect(saveCallsFor(mounted)).toHaveLength(1)
      const oldSnapshot = saveCallsFor(mounted)[0]
      expectSaveSnapshot(oldSnapshot, { autoBackupEnabled: false, autoCheckUpdates: false })
      expect(oldFinalSave.isSettled()).toBe(false)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

      expect(readExitResult(callPublicMethod(mounted, 'abortExit', [oldAttemptId]))).toEqual({
        ok: true,
      })
      await flushBoundedUiWork()
      expectObservedExit(oldPrepare, { ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(oldFinalSave.isSettled()).toBe(false)

      expect(backupToggle.disabled).toBe(false)
      backupToggle.click()
      await nextTick()
      expect(backupToggle.checked).toBe(true)
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

      const newFinalSave = createDeferred<boolean>('new attempt final save', () => false)
      queuedSaveResponses.push(newFinalSave)
      const newAttemptId = 'terminal-next-attempt'
      const newPrepare = observePromise(
        callPublicPromise(mounted, 'prepareExit', [newAttemptId]),
        'new attempt waiting for aborted write',
      )
      await flushBoundedUiWork()
      expectObservedPending(newPrepare)
      expect(saveCallsFor(mounted)).toHaveLength(1)
      expect(oldFinalSave.isSettled()).toBe(false)

      oldFinalSave.resolve(true)
      await flushBoundedUiWork()
      expectObservedExit(oldPrepare, { ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(saveCallsFor(mounted)).toHaveLength(2)
      const newSnapshot = saveCallsFor(mounted)[1]
      expectSaveSnapshot(oldSnapshot, { autoBackupEnabled: false })
      expectSaveSnapshot(newSnapshot, { autoBackupEnabled: true })
      expect(newSnapshot).not.toEqual(oldSnapshot)
      expectObservedPending(newPrepare)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])

      newFinalSave.resolve(true)
      await flushBoundedUiWork()
      expectObservedExit(newPrepare, { ok: true })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([newSnapshot])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])

      const newCommit = observePromise(
        callPublicPromise(mounted, 'commitExit', [newAttemptId]),
        'new attempt commit after its own save',
      )
      await flushBoundedUiWork()
      expectObservedExit(newCommit, { ok: true })
      expect(saveCallsFor(mounted)).toHaveLength(2)
      expectNoUnhandledRejections()
    } finally {
      await cleanupOwnedCase(mounted)
    }
  })
})

