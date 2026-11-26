import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, nextTick, isProxy, toRaw, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../../models/appearance'
import SettingsView from '../../pages/SettingsView.vue'
import FunConfirmDialog from '../../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'
import confirmService from '../../utils/ConfirmService'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager'
import { onRendererEvent } from '../../services/rendererEventBus'

type ExitResult = { ok: true } | { ok: false; code: string }
type PromiseSettlement =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }
type SaveSettlement =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: boolean; snapshot: Record<string, unknown> }
  | { status: 'rejected'; reason: unknown; snapshot: Record<string, unknown> }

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
  kind: 'settings' | 'confirm'
  app: App
  host: HTMLDivElement
  confirmComponent?: object
}

interface MountedSettingsHost {
  owner: string
  settingsOwned: OwnedApp
  confirmOwned: OwnedApp
  publicInstance: object
  settingsSavedSnapshots: unknown[]
  settingsSavedStart: number
  saveStart: number
  notificationStart: number
  feedbackStart: number
  appearanceStart: number
  nativeStart: number
  disposed: boolean
}

interface ExternalSaveRecord {
  startedSnapshot: Record<string, unknown>
  settlement: SaveSettlement
}

interface NotificationCall {
  method: string
  args: unknown[]
}

interface AutoSaveFeedback {
  success: boolean
  errorMessage?: string
}

interface AppearanceSnapshot {
  appearance: ReturnType<typeof appearanceManager.getAppearance>
  knownThemeIds: string[]
  resolvedTheme: ReturnType<typeof appearanceManager.getResolvedTheme>
}

const SYNTHETIC_SAVE_DATA_PATH = 'S:/synthetic-settings'
const SYNTHETIC_SCREENSHOTS_PATH = 'S:/synthetic-screenshots'
const SYNTHETIC_BACKGROUND_PATH = 'S:/synthetic-settings/owned-background.png'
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

let ownedApps: OwnedApp[] = []
let ownedControls: DeferredControl[] = []
let queuedSaveResponses: Deferred<boolean>[] = []
let ownedProbes: ProbeObserver[] = []
let ownedWindowListeners: Array<{ target: EventTarget; type: string; listener: EventListener }> = []
let ownedRendererEventUnsubscribers: Array<() => void> = []
let externalSaveRecords: ExternalSaveRecord[] = []
let notificationCalls: NotificationCall[] = []
let autoSaveFeedback: AutoSaveFeedback[] = []
let appearanceEvents: unknown[] = []
let nativeWriteCalls: string[] = []
let unhandledRejections: string[] = []
let cleanupErrors: string[] = []
let nextSettingsFixture: ReturnType<typeof createSettingsFixture> = createSettingsFixture('default')
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLocalStorage = new Map<string, string>()
let originalSessionStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string>()
let originalAppearanceSnapshot: AppearanceSnapshot = {
  appearance: null,
  knownThemeIds: [],
  resolvedTheme: appearanceManager.getResolvedTheme(),
}
let originalActiveElement: HTMLElement | null = null

function cloneReactiveSnapshot<T>(value: T): T {
  const unwrapped = value !== null && typeof value === 'object' && isProxy(value)
    ? toRaw(value as object)
    : value
  const serialized = JSON.stringify(unwrapped)
  if (serialized === undefined) {
    throw new Error('The owned SettingsView fixture requires JSON-compatible snapshots.')
  }
  return JSON.parse(serialized) as T
}

function createSettingsFixture(owner: string) {
  const appearance = {
    ...cloneReactiveSnapshot(DEFAULT_APPEARANCE),
    themeId: 'dark',
    background: {
      ...cloneReactiveSnapshot(DEFAULT_APPEARANCE.background),
      source: 'user' as const,
      path: SYNTHETIC_BACKGROUND_PATH,
      enabled: true,
    },
  }

  return {
    theme: 'dark',
    appearance,
    autoStart: true,
    minimizeToTray: false,
    disguiseMode: true,
    safetyKeyEnabled: true,
    safetyKeyUrl: 'https://synthetic.example/settings-boundary',
    safetyKeyShortcut: 'Ctrl+Shift+R',
    showWindowShortcut: 'F3',
    showWindowShortcutEnabled: true,
    customAppTitle: 'Synthetic settings for ' + owner,
    customAppSubtitle: 'Owned in-memory reset fixture',
    backgroundImagePath: SYNTHETIC_BACKGROUND_PATH,
    saveDataLocation: 'custom',
    saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
    autoBackupEnabled: true,
    autoBackupInterval: 30,
    maxBackupCount: 8,
    screenshotKey: 'Ctrl+F11',
    screenshotLocation: 'custom',
    screenshotsPath: SYNTHETIC_SCREENSHOTS_PATH,
    screenshotFormat: 'png',
    screenshotQuality: 74,
    screenshotNotification: false,
    autoOpenScreenshotFolder: true,
    smartWindowDetection: false,
    videoPlayMode: 'internal',
    novelDefaultOpenMode: 'internal',
    novelFontSize: 19,
    novelLineHeight: 1.7,
    novelFontFamily: 'Synthetic Sans',
    novelBackgroundColor: '#f5f1e8',
    novelTextColor: '#292929',
    novelWordsPerPage: 850,
    novelShowProgress: false,
    image: {
      listPageSize: 13,
      jpegQuality: 71,
      thumbnailSize: 180,
      cacheSize: 36,
      enableThumbnails: false,
      preloadCount: 2,
      hardwareAcceleration: false,
      renderQuality: 'medium',
      detailPageSize: 31,
    },
    video: { listPageSize: 7 },
    audio: { listPageSize: 11 },
    game: { listPageSize: 9, localeEmulatorPath: 'S:/synthetic-locale' },
    recommendations: { enabled: true },
    novel: {
      listPageSize: 17,
      readerSettings: {
        fontSize: 19,
        lineHeight: 1.7,
        fontFamily: 'Synthetic Sans',
        backgroundColor: '#f5f1e8',
        textColor: '#292929',
        wordsPerPage: 850,
        showProgress: false,
      },
    },
    autoCheckUpdates: false,
    autoDownloadUpdates: true,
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
    if (key !== null) {
      const value = storage.getItem(key)
      if (value !== null) values.set(key, value)
    }
  }
  return values
}

function restoreStorage(storage: Storage, values: Map<string, string>): void {
  storage.clear()
  for (const [key, value] of values) storage.setItem(key, value)
}

function captureRootAttributes(): Map<string, string> {
  const values = new Map<string, string>()
  for (const attribute of Array.from(document.documentElement.attributes)) {
    values.set(attribute.name, attribute.value)
  }
  return values
}

function restoreRootAttributes(values: Map<string, string>): void {
  const root = document.documentElement
  for (const attribute of Array.from(root.attributes)) {
    if (!values.has(attribute.name)) root.removeAttribute(attribute.name)
  }
  for (const [name, value] of values) root.setAttribute(name, value)
}

function captureAppearanceSnapshot(): AppearanceSnapshot {
  return {
    appearance: appearanceManager.getAppearance(),
    knownThemeIds: appearanceManager.getKnownThemeIds(),
    resolvedTheme: appearanceManager.getResolvedTheme(),
  }
}

function restoreAppearanceSnapshot(snapshot: AppearanceSnapshot): void {
  appearanceManager.__resetForTest()
  appearanceManager.setKnownThemeIds(snapshot.knownThemeIds)

  if (snapshot.appearance) {
    appearanceManager.applyAppearance(snapshot.appearance)
    return
  }

  const matchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  try {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      enumerable: matchMediaDescriptor?.enumerable ?? false,
      writable: true,
      value: (query: string) => ({
        media: query,
        matches: snapshot.resolvedTheme === 'dark',
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => true,
      }) as unknown as MediaQueryList,
    })
    appearanceManager.applyAppearance({
      ...cloneReactiveSnapshot(DEFAULT_APPEARANCE),
      themeId: 'auto',
    })
  } finally {
    appearanceManager.__resetForTest()
    appearanceManager.setKnownThemeIds(snapshot.knownThemeIds)
    restoreOwnDescriptor(window, 'matchMedia', matchMediaDescriptor)
  }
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
  const snapshot = cloneReactiveSnapshot(settings) as Record<string, unknown>
  const record: ExternalSaveRecord = {
    startedSnapshot: snapshot,
    settlement: { status: 'pending' },
  }
  externalSaveRecords.push(record)
  const deferred = queuedSaveResponses.shift()
  const response = deferred?.promise ?? Promise.resolve(true)
  return response.then(
    (value) => {
      record.settlement = {
        status: 'fulfilled',
        value,
        snapshot: cloneReactiveSnapshot(snapshot),
      }
      return value
    },
    (reason: unknown) => {
      record.settlement = {
        status: 'rejected',
        reason,
        snapshot: cloneReactiveSnapshot(snapshot),
      }
      throw reason
    },
  )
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
      nativeWriteCalls.push('sqliteSaveSettings')
      return { ok: true }
    }),
    sqliteGetSettings: vi.fn(async () => ({
      ok: true,
      settings: cloneReactiveSnapshot(nextSettingsFixture),
    })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
    getAppVersion: vi.fn(async () => '0.4.0'),
    getSaveDataDirectory: vi.fn(async () => SYNTHETIC_SAVE_DATA_PATH),
    setSaveDataDirectory: vi.fn(async () => ({
      success: true,
      directory: SYNTHETIC_SAVE_DATA_PATH,
    })),
    getScreenshotsDirectory: vi.fn(async () => SYNTHETIC_SCREENSHOTS_PATH),
    getAutoStart: vi.fn(async () => ({ success: true, enabled: false })),
    getMinimizeToTray: vi.fn(async () => ({ success: true, enabled: true })),
    setAutoStart: vi.fn(async () => {
      nativeWriteCalls.push('setAutoStart')
      return { success: true, enabled: false }
    }),
    setMinimizeToTray: vi.fn(async () => {
      nativeWriteCalls.push('setMinimizeToTray')
      return { success: true, enabled: true }
    }),
    setSafetyKey: vi.fn(async () => {
      nativeWriteCalls.push('setSafetyKey')
      return { success: true }
    }),
    updateShowWindowShortcut: vi.fn(async () => {
      nativeWriteCalls.push('updateShowWindowShortcut')
      return { success: true }
    }),
    showNotification: vi.fn(),
    databaseSnapshotCreate: vi.fn(async () => ({ ok: false, code: 'NOT_AVAILABLE' })),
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
    return cloneReactiveSnapshot(nextSettingsFixture)
  })
  vi.spyOn(saveManager, 'saveSettings').mockImplementation((settings) => recordExternalSave(settings))
  vi.spyOn(saveManager, 'setDataDirectory').mockImplementation(() => true)
}

function recordNotification(method: string, args: unknown[]): void {
  notificationCalls.push({ method, args: [...args] })
}

function installNotificationBoundaries(): void {
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation((success, errorMessage) => {
    autoSaveFeedback.push({
      success,
      ...(errorMessage === undefined || errorMessage === null ? {} : { errorMessage }),
    })
    recordNotification('autoSaveSettings', [
      success,
      ...(errorMessage === undefined || errorMessage === null ? [] : [errorMessage]),
    ])
    return null
  })
  vi.spyOn(notificationService, 'success').mockImplementation((...args) => {
    recordNotification('success', args)
    return null
  })
  vi.spyOn(notificationService, 'error').mockImplementation((...args) => {
    recordNotification('error', args)
    return null
  })
  vi.spyOn(notificationService, 'warning').mockImplementation((...args) => {
    recordNotification('warning', args)
    return null
  })
  vi.spyOn(notificationService, 'info').mockImplementation((...args) => {
    recordNotification('info', args)
    return null
  })
  vi.spyOn(notificationService, 'show').mockImplementation((...args) => {
    recordNotification('show', args)
    return null
  })
  vi.spyOn(notificationService, 'toast').mockImplementation((...args) => {
    recordNotification('toast', args)
    return null
  })
}

function observeUnhandledRejections(): void {
  const listener: EventListener = (event) => {
    unhandledRejections.push(event.type)
    event.preventDefault()
  }
  ownedWindowListeners.push({ target: window, type: 'unhandledrejection', listener })
  window.addEventListener('unhandledrejection', listener)
}

function observeAppearanceChanges(): void {
  ownedRendererEventUnsubscribers.push(onRendererEvent('appearance-changed', (detail) => {
    appearanceEvents.push(cloneReactiveSnapshot(detail))
  }))
}

function createOwnedHost(owner: string, kind: 'settings' | 'confirm'): HTMLDivElement {
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-reset-exit-' + owner + '-' + kind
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

async function mountSettingsHost(owner: string): Promise<MountedSettingsHost> {
  nextSettingsFixture = createSettingsFixture(owner)
  const settingsHost = createOwnedHost(owner, 'settings')
  const confirmHost = createOwnedHost(owner, 'confirm')
  const routeName = 'settings-reset-exit-' + owner
  let settingsOwned: OwnedApp | undefined
  let confirmOwned: OwnedApp | undefined

  try {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/',
        name: routeName,
        component: { template: '<div></div>' },
      }],
    })
    await router.push({ name: routeName })
    await router.isReady()

    const settingsSavedSnapshots: unknown[] = []
    const settingsApp = createApp(SettingsView, {
      onSettingsSaved: (settings: unknown) => {
        settingsSavedSnapshots.push(cloneReactiveSnapshot(settings))
      },
    })
    settingsApp.use(router)
    settingsApp.use(FunUI)
    settingsApp.use(i18n)
    settingsOwned = { kind: 'settings', app: settingsApp, host: settingsHost }
    ownedApps.push(settingsOwned)
    const publicInstance = settingsApp.mount(settingsHost)
    if (!publicInstance) throw new Error('The real SettingsView did not mount.')

    const confirmApp = createApp(FunConfirmDialog)
    confirmApp.use(FunUI)
    confirmOwned = { kind: 'confirm', app: confirmApp, host: confirmHost }
    ownedApps.push(confirmOwned)
    const confirmInstance = confirmApp.mount(confirmHost)
    if (!confirmInstance) throw new Error('The real sibling FunConfirmDialog did not mount.')
    confirmOwned.confirmComponent = confirmInstance
    confirmService.init(confirmInstance)

    await flushBoundedUiWork()
    const mounted: MountedSettingsHost = {
      owner,
      settingsOwned,
      confirmOwned,
      publicInstance,
      settingsSavedSnapshots,
      settingsSavedStart: settingsSavedSnapshots.length,
      saveStart: externalSaveRecords.length,
      notificationStart: notificationCalls.length,
      feedbackStart: autoSaveFeedback.length,
      appearanceStart: appearanceEvents.length,
      nativeStart: nativeWriteCalls.length,
      disposed: false,
    }
    if (!settingsHost.querySelector('[data-testid="settings-page"]')) {
      throw new Error('The real SettingsView page did not render.')
    }
    requireResetButton(settingsHost)
    return mounted
  } catch (error) {
    if (settingsOwned) {
      try {
        settingsOwned.app.unmount()
      } catch (cleanupError) {
        cleanupErrors.push('settings mount cleanup: ' + String(cleanupError))
      }
      settingsOwned.host.remove()
      ownedApps = ownedApps.filter((entry) => entry !== settingsOwned)
    } else {
      settingsHost.remove()
    }
    if (confirmOwned) {
      if (confirmOwned.confirmComponent) confirmService.release(confirmOwned.confirmComponent)
      try {
        confirmOwned.app.unmount()
      } catch (cleanupError) {
        cleanupErrors.push('confirm mount cleanup: ' + String(cleanupError))
      }
      confirmOwned.host.remove()
      ownedApps = ownedApps.filter((entry) => entry !== confirmOwned)
    } else {
      confirmHost.remove()
    }
    throw error
  }
}

function requireResetButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(
    'button.grm-desktop-general-settings__action--danger',
  )
  if (!button) throw new Error('The real GeneralSettings reset button was not rendered.')
  const generalCategory = host.querySelector<HTMLButtonElement>('button[data-category="general"]')
  if (!generalCategory || generalCategory.getAttribute('aria-current') !== 'page') {
    throw new Error('The real SettingsView did not start on its General category.')
  }
  return button
}

function requireCategoryButton(host: HTMLElement, category: string): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('button[data-category="' + category + '"]')
  if (!button) throw new Error('The public settings category button was not rendered: ' + category)
  return button
}

function requireVisibleConfirmButtons(host: HTMLElement): {
  confirm: HTMLButtonElement
  cancel: HTMLButtonElement
} {
  const overlays = Array.from(document.querySelectorAll('.fun-confirm-overlay'))
  if (overlays.length !== 1 || !host.querySelector('.fun-confirm-overlay')) {
    throw new Error('The real reset request did not open exactly one sibling confirmation modal.')
  }
  const confirm = host.querySelector<HTMLButtonElement>('button.fun-confirm__button--confirm')
  const cancel = host.querySelector<HTMLButtonElement>('button.fun-confirm__button--cancel')
  if (!confirm || !cancel) {
    throw new Error('The real FunConfirmDialog action buttons were not rendered.')
  }
  return { confirm, cancel }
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

function expectObservedPending(observer: ProbeObserver): void {
  expect(observer.read().status).toBe('pending')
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

function callPublicMethod(
  mounted: MountedSettingsHost,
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
  mounted: MountedSettingsHost,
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

  await Promise.all([releasedControl.drained, rejectedControl.drained])
  await flushPromises()

  expect(releasedControl.isSettled()).toBe(true)
  expect(rejectedControl.isSettled()).toBe(true)
  expect(fulfilledProbe.read()).toEqual({ status: 'fulfilled', value: fulfilledValue })
  expect(rejectedProbe.read()).toEqual({ status: 'rejected', reason: rejectionReason })
  expect(releasedProbe.read()).toEqual({ status: 'fulfilled', value: releasedValue })
  expect(rejectedControlProbe.read()).toEqual({
    status: 'rejected',
    reason: fallbackError,
  })
  expect(releasedFallbackCalls).toBe(1)
  expect(fallbackCalls).toBe(1)
}

function saveRecordsFor(mounted: MountedSettingsHost): ExternalSaveRecord[] {
  return externalSaveRecords.slice(mounted.saveStart)
}

function feedbackFor(mounted: MountedSettingsHost): AutoSaveFeedback[] {
  return autoSaveFeedback.slice(mounted.feedbackStart)
}

function resetSuccessCallsFor(mounted: MountedSettingsHost): NotificationCall[] {
  return notificationCalls
    .slice(mounted.notificationStart)
    .filter((call) => call.method === 'success' && call.args[0] === '设置已重置')
}

function expectSavePending(record: ExternalSaveRecord): void {
  expect(record.settlement).toEqual({ status: 'pending' })
}

function expectSaveSucceeded(record: ExternalSaveRecord): void {
  expect(record.settlement).toEqual({
    status: 'fulfilled',
    value: true,
    snapshot: record.startedSnapshot,
  })
}

function expectNoFlattenedNovelFields(snapshot: unknown): void {
  for (const field of FLATTENED_NOVEL_FIELDS) {
    expect(snapshot).not.toHaveProperty(field)
  }
}

function expectPreservedCustomSnapshot(snapshot: unknown, owner: string): void {
  expect(snapshot).toMatchObject({
    theme: 'dark',
    backgroundImagePath: SYNTHETIC_BACKGROUND_PATH,
    autoStart: true,
    minimizeToTray: false,
    disguiseMode: true,
    safetyKeyEnabled: true,
    safetyKeyUrl: 'https://synthetic.example/settings-boundary',
    safetyKeyShortcut: 'Ctrl+Shift+R',
    showWindowShortcut: 'F3',
    showWindowShortcutEnabled: true,
    customAppTitle: 'Synthetic settings for ' + owner,
    customAppSubtitle: 'Owned in-memory reset fixture',
    saveDataLocation: 'custom',
    saveDataPath: SYNTHETIC_SAVE_DATA_PATH,
    autoBackupEnabled: true,
    autoBackupInterval: 30,
    maxBackupCount: 8,
    screenshotLocation: 'custom',
    screenshotsPath: SYNTHETIC_SCREENSHOTS_PATH,
    screenshotKey: 'Ctrl+F11',
    screenshotFormat: 'png',
    screenshotQuality: 74,
    screenshotNotification: false,
    autoOpenScreenshotFolder: true,
    smartWindowDetection: false,
    videoPlayMode: 'internal',
    image: {
      listPageSize: 13,
      jpegQuality: 71,
      thumbnailSize: 180,
      cacheSize: 36,
      enableThumbnails: false,
      preloadCount: 2,
      hardwareAcceleration: false,
      renderQuality: 'medium',
      detailPageSize: 31,
    },
    video: { listPageSize: 7 },
    audio: { listPageSize: 11 },
    game: { listPageSize: 9, localeEmulatorPath: 'S:/synthetic-locale' },
    recommendations: { enabled: true },
    novel: {
      listPageSize: 17,
      defaultOpenMode: 'internal',
      readerSettings: {
        fontSize: 19,
        lineHeight: 1.7,
        fontFamily: 'Synthetic Sans',
        backgroundColor: '#f5f1e8',
        textColor: '#292929',
        wordsPerPage: 850,
        showProgress: false,
      },
    },
    autoCheckUpdates: false,
    autoDownloadUpdates: true,
  })
  expectNoFlattenedNovelFields(snapshot)
}

function expectCanonicalResetSnapshot(snapshot: unknown): void {
  expect(snapshot).toMatchObject({
    theme: 'auto',
    appearance: DEFAULT_APPEARANCE,
    backgroundImagePath: '',
    autoStart: false,
    minimizeToTray: true,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
    safetyKeyShortcut: 'Esc',
    showWindowShortcut: 'F2',
    showWindowShortcutEnabled: false,
    customAppTitle: '',
    customAppSubtitle: '',
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 5,
    maxBackupCount: 5,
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
    recommendations: { enabled: true },
    novel: {
      listPageSize: 20,
      defaultOpenMode: 'internal',
      readerSettings: {
        fontSize: 16,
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
  })
  expectNoFlattenedNovelFields(snapshot)
}

function captureStorageState(): {
  local: Map<string, string>
  session: Map<string, string>
} {
  return {
    local: captureStorage(localStorage),
    session: captureStorage(sessionStorage),
  }
}

async function resetPresentationBetweenHosts(): Promise<void> {
  appearanceManager.__resetForTest()
  restoreStorage(localStorage, originalLocalStorage)
  restoreStorage(sessionStorage, originalSessionStorage)
  restoreRootAttributes(originalRootAttributes)
  await flushBoundedUiWork()
}

async function unmountSettingsHost(mounted: MountedSettingsHost): Promise<void> {
  if (mounted.disposed) return
  mounted.disposed = true

  if (mounted.confirmOwned.confirmComponent) {
    try {
      confirmService.release(mounted.confirmOwned.confirmComponent)
    } catch (error) {
      cleanupErrors.push('release sibling confirm service: ' + String(error))
    }
  }

  for (const owned of [mounted.settingsOwned, mounted.confirmOwned]) {
    try {
      owned.app.unmount()
    } catch (error) {
      cleanupErrors.push('unmount ' + owned.kind + ' host: ' + String(error))
    } finally {
      owned.host.remove()
      ownedApps = ownedApps.filter((entry) => entry !== owned)
    }
  }

  await nextTick()
  if (mounted.settingsOwned.host.isConnected || mounted.confirmOwned.host.isConnected) {
    cleanupErrors.push('an owned settings or confirmation host remained connected')
  }
}

async function releaseAndDrainControls(): Promise<void> {
  const controls = ownedControls.slice()
  for (const control of controls) {
    try {
      control.release()
      if (!control.isSettled()) {
        cleanupErrors.push('control remained unsettled: ' + control.label)
      }
    } catch (error) {
      cleanupErrors.push('release control ' + control.label + ': ' + String(error))
    }
  }
  try {
    await Promise.all(controls.map((control) => control.drained))
  } catch (error) {
    cleanupErrors.push('drain deferred controls: ' + String(error))
  }
  await flushBoundedUiWork()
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

function restoreOwnedFocus(): void {
  if (originalActiveElement?.isConnected) {
    originalActiveElement.focus()
    return
  }
  const active = document.activeElement
  if (active instanceof HTMLElement && active !== document.body) active.blur()
}

beforeEach(async () => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalLocale = getCurrentLanguage()
  originalLocalStorage = captureStorage(localStorage)
  originalSessionStorage = captureStorage(sessionStorage)
  originalRootAttributes = captureRootAttributes()
  originalAppearanceSnapshot = captureAppearanceSnapshot()
  originalActiveElement = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null

  ownedApps = []
  ownedControls = []
  queuedSaveResponses = []
  ownedProbes = []
  ownedWindowListeners = []
  ownedRendererEventUnsubscribers = []
  externalSaveRecords = []
  notificationCalls = []
  autoSaveFeedback = []
  appearanceEvents = []
  nativeWriteCalls = []
  nextSettingsFixture = createSettingsFixture('default')
  unhandledRejections = []
  cleanupErrors = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  installMatchMedia()
  appearanceManager.__resetForTest()
  installElectronApi()
  installSaveManagerBoundaries()
  installNotificationBoundaries()
  observeUnhandledRejections()
  observeAppearanceChanges()
  await verifyObserverSanity()
})

afterEach(async () => {
  for (const owned of ownedApps.filter((entry) => entry.kind === 'settings')) {
    try {
      owned.app.unmount()
    } catch (error) {
      cleanupErrors.push('afterEach settings unmount: ' + String(error))
    } finally {
      owned.host.remove()
      ownedApps = ownedApps.filter((entry) => entry !== owned)
    }
  }
  for (const owned of ownedApps.filter((entry) => entry.kind === 'confirm')) {
    if (owned.confirmComponent) {
      try {
        confirmService.release(owned.confirmComponent)
      } catch (error) {
        cleanupErrors.push('afterEach confirm release: ' + String(error))
      }
    }
    try {
      owned.app.unmount()
    } catch (error) {
      cleanupErrors.push('afterEach confirm unmount: ' + String(error))
    } finally {
      owned.host.remove()
      ownedApps = ownedApps.filter((entry) => entry !== owned)
    }
  }

  await releaseAndDrainControls()
  cleanupErrors.push(...cleanupProbeErrors())
  if (unhandledRejections.length > 0) {
    cleanupErrors.push('an unhandled rejection was observed in the owned SettingsView fixture')
  }

  for (const owned of ownedWindowListeners) {
    try {
      owned.target.removeEventListener(owned.type, owned.listener)
    } catch (error) {
      cleanupErrors.push('remove listener ' + owned.type + ': ' + String(error))
    }
  }
  ownedWindowListeners = []
  for (const unsubscribe of ownedRendererEventUnsubscribers.splice(0)) unsubscribe()

  const restorationSteps: Array<{ label: string; run(): void }> = [
    { label: 'restore spies', run: () => vi.restoreAllMocks() },
    { label: 'restore timers', run: () => vi.useRealTimers() },
    { label: 'unstub globals', run: () => vi.unstubAllGlobals() },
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
    { label: 'restore appearance manager', run: () => restoreAppearanceSnapshot(originalAppearanceSnapshot) },
    { label: 'restore locale', run: () => setLanguage(originalLocale) },
    { label: 'restore local storage', run: () => restoreStorage(localStorage, originalLocalStorage) },
    { label: 'restore session storage', run: () => restoreStorage(sessionStorage, originalSessionStorage) },
    { label: 'restore root attributes', run: () => restoreRootAttributes(originalRootAttributes) },
    { label: 'restore owned focus', run: () => restoreOwnedFocus() },
  ]
  for (const step of restorationSteps) {
    try {
      step.run()
    } catch (error) {
      cleanupErrors.push(step.label + ': ' + String(error))
    }
  }

  queuedSaveResponses = []
  ownedControls = []
  ownedProbes = []
  expect(cleanupErrors).toEqual([])
})

describe('SettingsView 真实重置确认与退出保存交接', () => {
  it('取消真实重置后保留完整自定义设置，并等待唯一规范退出快照的Boolean确认', async () => {
    let mounted: MountedSettingsHost | undefined
    try {
      mounted = await mountSettingsHost('cancel')
      const resetButton = requireResetButton(mounted.settingsOwned.host)
      const initialAppearance = appearanceManager.getAppearance()
      if (!initialAppearance) throw new Error('The real SettingsView did not apply its synthetic appearance.')
      const finalSave = createDeferred<boolean>('cancel path final save', () => false)
      queuedSaveResponses.push(finalSave)

      resetButton.click()
      await flushBoundedUiWork()
      const { cancel } = requireVisibleConfirmButtons(mounted.confirmOwned.host)
      expect(document.activeElement).toBe(cancel)
      const appearanceBeforeExit = appearanceEvents.slice(mounted.appearanceStart)

      const attemptId = 'reset-cancel-exit'
      const firstPrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
      const duplicatePrepare = callPublicPromise(mounted, 'prepareExit', [attemptId])
      expect(duplicatePrepare).toBe(firstPrepare)
      const prepareProbe = observePromise(firstPrepare, 'cancel reset prepare')
      await flushBoundedUiWork()
      expectObservedPending(prepareProbe)
      expect(saveRecordsFor(mounted)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.feedbackStart)).toEqual([])
      expect(resetSuccessCallsFor(mounted)).toEqual([])

      const gamesButton = requireCategoryButton(mounted.settingsOwned.host, 'games')
      expect(gamesButton.disabled).toBe(true)
      gamesButton.click()
      expect(resetButton.disabled).toBe(true)
      resetButton.click()
      await flushBoundedUiWork()
      expect(requireCategoryButton(mounted.settingsOwned.host, 'general').getAttribute('aria-current'))
        .toBe('page')
      expect(document.querySelectorAll('.fun-confirm-overlay')).toHaveLength(1)
      expect(saveRecordsFor(mounted)).toEqual([])

      cancel.click()
      await flushBoundedUiWork()
      expect(mounted.confirmOwned.host.querySelector('.fun-confirm-overlay')).toBeNull()
      expect(saveRecordsFor(mounted)).toHaveLength(1)
      const finalRecord = saveRecordsFor(mounted)[0]
      if (!finalRecord) throw new Error('The canceled reset did not reach the final exit save.')
      expectPreservedCustomSnapshot(finalRecord.startedSnapshot, mounted.owner)
      expect(finalRecord.startedSnapshot.appearance).toEqual(createSettingsFixture(mounted.owner).appearance)
      expectSavePending(finalRecord)
      expectObservedPending(prepareProbe)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.feedbackStart)).toEqual([])
      expect(resetSuccessCallsFor(mounted)).toEqual([])
      expect(appearanceManager.getAppearance()).toEqual(initialAppearance)
      expect(appearanceEvents.slice(mounted.appearanceStart)).toEqual(appearanceBeforeExit)
      expect(nativeWriteCalls.slice(mounted.nativeStart)).toEqual([])

      finalSave.resolve(true)
      await flushBoundedUiWork()
      expectSaveSucceeded(finalRecord)
      expectObservedExit(prepareProbe, { ok: true })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([
        finalRecord.startedSnapshot,
      ])
      expect(feedbackFor(mounted)).toEqual([{ success: true }])
      expect(resetSuccessCallsFor(mounted)).toEqual([])

      const commitProbe = observePromise(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        'cancel reset commit',
      )
      await flushBoundedUiWork()
      expectObservedExit(commitProbe, { ok: true })
      expect(saveRecordsFor(mounted)).toHaveLength(1)
      expect(nativeWriteCalls.slice(mounted.nativeStart)).toEqual([])
    } finally {
      if (mounted) await unmountSettingsHost(mounted)
      await releaseAndDrainControls()
      await flushBoundedUiWork()
    }
  })

  it('确认真实重置时先完成原自动保存，再等待唯一默认退出快照并分别发出成功反馈', async () => {
    let mounted: MountedSettingsHost | undefined
    try {
      mounted = await mountSettingsHost('confirm')
      const resetSave = createDeferred<boolean>('confirmed reset autosave', () => false)
      const finalSave = createDeferred<boolean>('confirmed reset final exit save', () => false)
      queuedSaveResponses.push(resetSave, finalSave)

      const resetButton = requireResetButton(mounted.settingsOwned.host)
      resetButton.click()
      await flushBoundedUiWork()
      const { confirm } = requireVisibleConfirmButtons(mounted.confirmOwned.host)

      const attemptId = 'reset-confirm-exit'
      const prepareProbe = observePromise(
        callPublicPromise(mounted, 'prepareExit', [attemptId]),
        'confirmed reset prepare',
      )
      await flushBoundedUiWork()
      expectObservedPending(prepareProbe)
      expect(saveRecordsFor(mounted)).toEqual([])

      confirm.click()
      await flushBoundedUiWork()
      expect(mounted.confirmOwned.host.querySelector('.fun-confirm-overlay')).toBeNull()
      expect(appearanceManager.getAppearance()).toEqual(DEFAULT_APPEARANCE)
      expect(appearanceEvents.slice(mounted.appearanceStart).some((entry) => (
        typeof entry === 'object'
        && entry !== null
        && JSON.stringify(Reflect.get(entry, 'appearance')) === JSON.stringify(DEFAULT_APPEARANCE)
      ))).toBe(true)
      expect(saveRecordsFor(mounted)).toHaveLength(1)
      const resetRecord = saveRecordsFor(mounted)[0]
      if (!resetRecord) throw new Error('The confirmed reset did not start its original autoSave.')
      expectCanonicalResetSnapshot(resetRecord.startedSnapshot)
      expectSavePending(resetRecord)
      expectObservedPending(prepareProbe)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(feedbackFor(mounted)).toEqual([])
      expect(resetSuccessCallsFor(mounted)).toEqual([])

      resetSave.resolve(true)
      await flushBoundedUiWork()
      expectSaveSucceeded(resetRecord)
      expect(saveRecordsFor(mounted)).toHaveLength(2)
      const finalRecord = saveRecordsFor(mounted)[1]
      if (!finalRecord) throw new Error('The final exit snapshot was not started after reset autoSave.')
      expectCanonicalResetSnapshot(finalRecord.startedSnapshot)
      expect(finalRecord.startedSnapshot).toEqual(resetRecord.startedSnapshot)
      expectSavePending(finalRecord)
      expectObservedPending(prepareProbe)
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([
        resetRecord.startedSnapshot,
      ])
      expect(feedbackFor(mounted)).toEqual([{ success: true }])
      expect(resetSuccessCallsFor(mounted)).toEqual([{
        method: 'success',
        args: ['设置已重置', '所有设置已恢复为默认值'],
      }])
      expect(appearanceManager.getAppearance()).toEqual(DEFAULT_APPEARANCE)

      finalSave.resolve(true)
      await flushBoundedUiWork()
      expectSaveSucceeded(finalRecord)
      expectObservedExit(prepareProbe, { ok: true })
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([
        resetRecord.startedSnapshot,
        finalRecord.startedSnapshot,
      ])
      expect(feedbackFor(mounted)).toEqual([{ success: true }, { success: true }])
      expect(notificationCalls.slice(mounted.notificationStart)).toEqual([
        { method: 'autoSaveSettings', args: [true] },
        { method: 'success', args: ['设置已重置', '所有设置已恢复为默认值'] },
        { method: 'autoSaveSettings', args: [true] },
      ])

      const commitProbe = observePromise(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        'confirmed reset commit',
      )
      await flushBoundedUiWork()
      expectObservedExit(commitProbe, { ok: true })
      expect(saveRecordsFor(mounted)).toHaveLength(2)
      expect(nativeWriteCalls.slice(mounted.nativeStart)).toEqual([])
    } finally {
      if (mounted) await unmountSettingsHost(mounted)
      await releaseAndDrainControls()
      await flushBoundedUiWork()
    }
  })

  it('卸载仍有真实确认请求的A后终止其退出，并让B独立保存提交且不受A晚续体影响', async () => {
    let hostA: MountedSettingsHost | undefined
    let hostB: MountedSettingsHost | undefined
    try {
      hostA = await mountSettingsHost('owner-a')
      const resetButtonA = requireResetButton(hostA.settingsOwned.host)
      resetButtonA.click()
      await flushBoundedUiWork()
      requireVisibleConfirmButtons(hostA.confirmOwned.host)

      const attemptAId = 'reset-owner-a-pending'
      const prepareAProbe = observePromise(
        callPublicPromise(hostA, 'prepareExit', [attemptAId]),
        'reset owner A prepare',
      )
      await flushBoundedUiWork()
      expectObservedPending(prepareAProbe)
      expect(saveRecordsFor(hostA)).toEqual([])
      expect(hostA.settingsSavedSnapshots.slice(hostA.settingsSavedStart)).toEqual([])

      await unmountSettingsHost(hostA)
      expect(hostA.settingsOwned.host.isConnected).toBe(false)
      expect(hostA.confirmOwned.host.isConnected).toBe(false)
      expect(hostA.settingsOwned.host.querySelector('[data-testid="settings-page"]')).toBeNull()
      expect(hostA.confirmOwned.host.querySelector('.fun-confirm-overlay')).toBeNull()
      expect(hostA.confirmOwned.host.contains(document.activeElement)).toBe(false)
      expect(saveRecordsFor(hostA)).toEqual([])
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

      await resetPresentationBetweenHosts()
      hostB = await mountSettingsHost('owner-b')
      const finalSaveB = createDeferred<boolean>('reset owner B final save', () => false)
      queuedSaveResponses.push(finalSaveB)
      const bSaveStart = hostB.saveStart
      const attemptBId = 'reset-owner-b-prepare'
      const prepareBProbe = observePromise(
        callPublicPromise(hostB, 'prepareExit', [attemptBId]),
        'reset owner B prepare',
      )
      await flushBoundedUiWork()
      expectObservedPending(prepareBProbe)
      expect(saveRecordsFor(hostB)).toHaveLength(1)
      const finalRecordB = saveRecordsFor(hostB)[0]
      if (!finalRecordB) throw new Error('The independent B owner did not start its final save.')
      expectPreservedCustomSnapshot(finalRecordB.startedSnapshot, hostB.owner)
      expectSavePending(finalRecordB)
      expectObservedExit(prepareAProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(externalSaveRecords.slice(bSaveStart)).toEqual([finalRecordB])
      expect(hostA.settingsSavedSnapshots.slice(hostA.settingsSavedStart)).toEqual([])
      expect(hostB.settingsSavedSnapshots.slice(hostB.settingsSavedStart)).toEqual([])
      expect(resetSuccessCallsFor(hostB)).toEqual([])

      finalSaveB.resolve(true)
      await flushBoundedUiWork()
      expectSaveSucceeded(finalRecordB)
      expectObservedExit(prepareBProbe, { ok: true })
      const commitBProbe = observePromise(
        callPublicPromise(hostB, 'commitExit', [attemptBId]),
        'reset owner B commit',
      )
      await flushBoundedUiWork()
      expectObservedExit(commitBProbe, { ok: true })
      expect(saveRecordsFor(hostB)).toHaveLength(1)
      expect(hostB.settingsSavedSnapshots.slice(hostB.settingsSavedStart)).toEqual([
        finalRecordB.startedSnapshot,
      ])
      expect(feedbackFor(hostB)).toEqual([{ success: true }])

      const savesAfterBCommit = externalSaveRecords.length
      const bEventsAfterCommit = cloneReactiveSnapshot(
        hostB.settingsSavedSnapshots.slice(hostB.settingsSavedStart),
      )
      const feedbackAfterCommit = cloneReactiveSnapshot(feedbackFor(hostB))
      const notificationsAfterCommit = cloneReactiveSnapshot(notificationCalls)
      const appearanceAfterCommit = appearanceManager.getAppearance()
      const appearanceEventsAfterCommit = cloneReactiveSnapshot(appearanceEvents)
      const rootAfterCommit = captureRootAttributes()
      const storageAfterCommit = captureStorageState()

      await flushBoundedUiWork()
      expectObservedExit(prepareAProbe, { ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(externalSaveRecords).toHaveLength(savesAfterBCommit)
      expect(hostA.settingsSavedSnapshots.slice(hostA.settingsSavedStart)).toEqual([])
      expect(hostB.settingsSavedSnapshots.slice(hostB.settingsSavedStart)).toEqual(bEventsAfterCommit)
      expect(feedbackFor(hostB)).toEqual(feedbackAfterCommit)
      expect(notificationCalls).toEqual(notificationsAfterCommit)
      expect(appearanceManager.getAppearance()).toEqual(appearanceAfterCommit)
      expect(appearanceEvents).toEqual(appearanceEventsAfterCommit)
      expect(captureRootAttributes()).toEqual(rootAfterCommit)
      expect(captureStorageState()).toEqual(storageAfterCommit)
      expect(nativeWriteCalls.slice(hostB.nativeStart)).toEqual([])
      expect(unhandledRejections).toEqual([])
    } finally {
      if (hostB) await unmountSettingsHost(hostB)
      if (hostA) await unmountSettingsHost(hostA)
      await releaseAndDrainControls()
      await flushBoundedUiWork()
    }
  })
})
