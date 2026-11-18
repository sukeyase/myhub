import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import alertService from '../../utils/AlertService'
import confirmService from '../../utils/ConfirmService.ts'
import notificationService from '../../utils/NotificationService'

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

interface SaveCallWaiter {
  count: number
  control: Deferred<void>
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

interface OwnedUnhandledListener {
  type: 'unhandledrejection'
  listener: EventListener
  capture: boolean
}

interface PromiseProbe {
  label: string
  read(): PromiseSettlement
}

interface OwnedPublicPromise {
  label: string
  drained: Promise<void>
}

interface ConfirmCall {
  message: string
  title: string | undefined
  defaultCancel: boolean | undefined
}

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new Error('The owned SettingsView fixture requires JSON-compatible values.')
  }
  return JSON.parse(serialized) as T
}

const realSetTimeout = globalThis.setTimeout.bind(globalThis)
const realClearTimeout = globalThis.clearTimeout.bind(globalThis)
const SYNTHETIC_SAVE_DATA_PATH = 'S:/__synthetic__/settings'
const FIXED_PROFILE_ID = 'launch-tool-fixed-seed-01'
const ORIGINAL_PROFILE = {
  id: FIXED_PROFILE_ID,
  label: 'Synthetic Original Launcher',
  kind: 'custom',
  executablePath: 'S:/__synthetic__/tools/original-launcher.exe',
}
const EDITED_PROFILE = {
  id: FIXED_PROFILE_ID,
  label: 'Synthetic Edited Launcher',
  kind: 'ons',
  executablePath: 'S:/__synthetic__/tools/edited-launcher.exe',
}
const ORIGINAL_REGISTRY = {
  version: 1,
  profiles: [ORIGINAL_PROFILE],
}
const EDITED_REGISTRY = {
  version: 1,
  profiles: [EDITED_PROFILE],
}

const CANONICAL_SETTINGS_WITHOUT_GAME = {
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
    fixtureId: 'settings-game-launch-parent-handoff',
    source: 'owned-in-memory',
    revision: 1,
  },
}

const EXPECTED_CANONICAL_WITH_SEED = {
  ...cloneValue(CANONICAL_SETTINGS_WITHOUT_GAME),
  game: {
    listPageSize: 20,
    localeEmulatorPath: '',
    launchTools: cloneValue(ORIGINAL_REGISTRY),
  },
}

const EXPECTED_CANONICAL_WITH_EDIT = {
  ...cloneValue(CANONICAL_SETTINGS_WITHOUT_GAME),
  game: {
    listPageSize: 20,
    localeEmulatorPath: '',
    launchTools: cloneValue(EDITED_REGISTRY),
  },
}

function createSettingsFixture() {
  return {
    ...cloneValue(EXPECTED_CANONICAL_WITH_SEED),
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

let saveManager: SaveManagerInstance
let SettingsViewComponent: Component | null = null
let electronApi: ReturnType<typeof installElectronApi> | null = null
let ownedApps: OwnedApp[] = []
let ownedControls: DeferredControl[] = []
let queuedSaveResponses: Deferred<boolean>[] = []
let queuedConfirmResponses: Deferred<boolean>[] = []
let saveCallWaiters: SaveCallWaiter[] = []
let ownedPublicPromises: OwnedPublicPromise[] = []
let externalSaveSnapshots: unknown[] = []
let externalReadCalls = 0
let sqliteSaveCalls = 0
let setDataDirectoryCalls: string[] = []
let confirmCalls: ConfirmCall[] = []
let unhandledRejections: string[] = []
let ownedUnhandledListeners: OwnedUnhandledListener[] = []
let originalWindowElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalWindowAlertDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLocalStorage = new Map<string, string>()
let originalSessionStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null
let originalFocusTarget: HTMLElement | null = null

function withRealDeadline<T>(operation: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = realSetTimeout(() => {
      reject(new Error('The owned operation exceeded its 1000 ms deadline: ' + label))
    }, 1000)
  })
  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) realClearTimeout(timer)
  })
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

function notifySaveCallWaiters(): void {
  const waiting = saveCallWaiters.splice(0)
  for (const waiter of waiting) {
    if (externalSaveSnapshots.length >= waiter.count) waiter.control.resolve(undefined)
    else saveCallWaiters.push(waiter)
  }
}

function waitForSaveCallCount(count: number, label: string): Promise<void> {
  if (externalSaveSnapshots.length >= count) return Promise.resolve()
  const control = createDeferred<void>('save call ' + label, () => undefined)
  const waiter = { count, control }
  saveCallWaiters.push(waiter)
  if (externalSaveSnapshots.length >= count) {
    saveCallWaiters = saveCallWaiters.filter((candidate) => candidate !== waiter)
    control.resolve(undefined)
  }
  return control.promise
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
    setSaveDataDirectory: vi.fn(async () => ({
      success: true,
      directory: SYNTHETIC_SAVE_DATA_PATH,
    })),
    getScreenshotsDirectory: vi.fn(async () => 'S:/__synthetic__/screenshots'),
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
    selectExecutableFile: vi.fn(async () => null),
    detectLocaleEmulator: vi.fn(async () => null),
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

function installSaveManagerBoundaries(): void {
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => {
    externalReadCalls += 1
    return createSettingsFixture()
  })
  vi.spyOn(saveManager, 'saveSettings').mockImplementation((settings) => {
    externalSaveSnapshots.push(cloneValue(settings))
    notifySaveCallWaiters()
    const response = queuedSaveResponses.shift()
    if (!response) {
      return Promise.reject(new Error('Unexpected SaveManager.saveSettings call without a queued Boolean result.'))
    }
    return response.promise
  })
  vi.spyOn(saveManager, 'setDataDirectory').mockImplementation((path) => {
    setDataDirectoryCalls.push(path)
    return true
  })
}

function installNotificationBoundaries(): void {
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation(() => null)
  vi.spyOn(notificationService, 'success').mockImplementation(() => null)
  vi.spyOn(notificationService, 'error').mockImplementation(() => null)
  vi.spyOn(notificationService, 'warning').mockImplementation(() => null)
  vi.spyOn(notificationService, 'info').mockImplementation(() => null)
  vi.spyOn(notificationService, 'show').mockImplementation(() => null)
  vi.spyOn(notificationService, 'toast').mockImplementation(() => null)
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

function observeUnhandledRejections(): void {
  const listener: EventListener = (event) => {
    const reason = (event as PromiseRejectionEvent).reason
    unhandledRejections.push(typeof reason === 'string' ? reason : String(reason))
  }
  const capture = false
  window.addEventListener('unhandledrejection', listener, capture)
  ownedUnhandledListeners.push({
    type: 'unhandledrejection',
    listener,
    capture,
  })
}

function requireElectronApi(): ReturnType<typeof installElectronApi> {
  if (!electronApi) throw new Error('The owned synthetic Electron API was not installed.')
  return electronApi
}

async function flushBoundedUiWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await Promise.resolve()
  await flushPromises()
  await nextTick()
}

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error('The real Settings DOM element was not rendered: ' + selector)
  return element
}

function requireLaunchToolsDialog(): HTMLDivElement {
  const dialog = requireElement<HTMLDivElement>(document.body, '.game-launch-tools-dialog-host')
  expect(dialog.getAttribute('role')).toBe('dialog')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  return dialog
}

function requireLaunchToolsForm(): HTMLFormElement {
  return requireElement<HTMLFormElement>(requireLaunchToolsDialog(), '[data-testid="launch-tools-form"]')
}

function saveCallsSince(index: number): unknown[] {
  return externalSaveSnapshots.slice(index)
}

function requireRealInitialGeneral(mounted: MountedSettingsView): void {
  expect(mounted.host.querySelector('[data-testid="settings-page"]')).not.toBeNull()
  expect(mounted.host.querySelector('.settings-workspace')).not.toBeNull()
  expect(mounted.host.querySelector('[data-testid="settings-content"]')).not.toBeNull()
  expect(mounted.host.querySelector('[data-testid="database-snapshot-create"]')).not.toBeNull()

  const pickerInputs = Array.from(
    mounted.host.querySelectorAll<HTMLInputElement>('.setting-item input.setting-input[readonly]'),
  )
  const saveDataPickerInput = pickerInputs.find((input) => input.value.includes(SYNTHETIC_SAVE_DATA_PATH))
  if (!saveDataPickerInput) {
    throw new Error('The real GeneralSettings child did not render the owned synthetic SaveData path.')
  }
  if (!saveDataPickerInput.closest('.setting-item')?.querySelector('button.btn-browse')) {
    throw new Error('The real GeneralSettings synthetic browse control was not rendered.')
  }
  if (setDataDirectoryCalls.length === 0
      || !setDataDirectoryCalls.every((path) => path.startsWith(SYNTHETIC_SAVE_DATA_PATH))) {
    throw new Error('SettingsView used a data directory outside the synthetic fixture.')
  }
}

function requireRealGameSettings(mounted: MountedSettingsView): void {
  expect(mounted.host.querySelector('.grm-desktop-game-settings-page')).not.toBeNull()
  expect(mounted.host.querySelector('.grm-desktop-game-settings-custom-row--locale')).not.toBeNull()
  expect(mounted.host.querySelector('[data-testid="launch-tools-list"]')).not.toBeNull()
  expect(mounted.host.querySelector('[data-testid="launch-tools-empty"]')).toBeNull()

  const row = requireElement<HTMLLIElement>(
    mounted.host,
    '[data-profile-id="' + FIXED_PROFILE_ID + '"]',
  )
  expect(row.textContent).toContain(ORIGINAL_PROFILE.label)
  expect(requireElement<HTMLButtonElement>(
    row,
    '[data-testid="launch-tools-edit-' + FIXED_PROFILE_ID + '"]',
  ).disabled).toBe(false)
}

async function mountSettingsView(owner: string): Promise<MountedSettingsView> {
  if (!SettingsViewComponent) throw new Error('The real SettingsView component was not dynamically loaded.')
  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-game-launch-parent-' + owner
  document.body.appendChild(host)

  const routeName = 'settings-game-launch-parent-' + owner
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{
      path: '/',
      name: routeName,
      component: defineComponent({ template: '<div></div>' }),
    }],
  })
  await withRealDeadline(router.push({ name: routeName }), 'prepare memory Settings route')
  await withRealDeadline(router.isReady(), 'wait for memory Settings route readiness')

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

  await withRealDeadline(flushBoundedUiWork(), 'mount ' + owner)
  const mounted: MountedSettingsView = {
    ...owned,
    publicInstance,
    saveStart,
    readStart,
    settingsSavedSnapshots,
  }
  expect(externalReadCalls).toBeGreaterThan(readStart)
  expect(saveCallsSince(saveStart)).toEqual([])
  requireRealInitialGeneral(mounted)
  for (const methodName of ['prepareExit', 'commitExit', 'abortExit']) {
    if (typeof Reflect.get(publicInstance, methodName) !== 'function') {
      throw new Error('The real SettingsView public lifecycle method is missing: ' + methodName)
    }
  }
  return mounted
}

async function openGameSettings(mounted: MountedSettingsView): Promise<void> {
  const button = requireElement<HTMLButtonElement>(
    mounted.host,
    '.settings-category[data-category="games"]',
  )
  expect(button.disabled).toBe(false)
  button.click()
  await withRealDeadline(flushBoundedUiWork(), 'open Game settings')
  expect(mounted.host.querySelector('.settings-category[aria-current="page"]')?.getAttribute('data-category'))
    .toBe('games')
  requireRealGameSettings(mounted)
}

async function openFixedProfileEditor(mounted: MountedSettingsView): Promise<void> {
  const list = requireElement<HTMLUListElement>(
    mounted.host,
    '[data-testid="launch-tools-list"]',
  )
  const row = requireElement<HTMLLIElement>(
    list,
    '[data-profile-id="' + FIXED_PROFILE_ID + '"]',
  )
  const editButton = requireElement<HTMLButtonElement>(
    row,
    '[data-testid="launch-tools-edit-' + FIXED_PROFILE_ID + '"]',
  )
  editButton.click()
  await withRealDeadline(flushBoundedUiWork(), 'open the fixed seeded profile')
  const form = requireLaunchToolsForm()
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]').value)
    .toBe(ORIGINAL_PROFILE.label)
  expect(requireElement<HTMLSelectElement>(form, '[data-testid="launch-tool-kind"]').value)
    .toBe(ORIGINAL_PROFILE.kind)
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-path"]').value)
    .toBe(ORIGINAL_PROFILE.executablePath)
}

function setInputValue(input: HTMLInputElement, value: string): void {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

async function editFixedProfile(mounted: MountedSettingsView): Promise<void> {
  const form = requireLaunchToolsForm()
  setInputValue(
    requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]'),
    EDITED_PROFILE.label,
  )
  setSelectValue(
    requireElement<HTMLSelectElement>(form, '[data-testid="launch-tool-kind"]'),
    EDITED_PROFILE.kind,
  )
  setInputValue(
    requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-path"]'),
    EDITED_PROFILE.executablePath,
  )
  await withRealDeadline(flushBoundedUiWork(), 'edit the fixed profile through the form')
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
  const promise = Promise.resolve(result)
  const label = methodName + (typeof args[0] === 'string' ? ' ' + args[0] : '')
  ownedPublicPromises.push({
    label,
    drained: promise.then(() => undefined, () => undefined),
  })
  return promise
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

async function expectExitResult(
  promise: Promise<unknown>,
  expected: ExitResult,
  label: string,
): Promise<void> {
  const result = await withRealDeadline(promise, label)
  expect(readExitResult(result)).toEqual(expected)
}

function observePromise(promise: Promise<unknown>, label: string): PromiseProbe {
  let settlement: PromiseSettlement = { status: 'pending' }
  void promise.then(
    (value) => {
      settlement = { status: 'fulfilled', value }
    },
    (reason: unknown) => {
      settlement = { status: 'rejected', reason }
    },
  )
  return { label, read: () => settlement }
}

function expectPending(probe: PromiseProbe): void {
  expect(probe.read().status, probe.label).toBe('pending')
}

function expectLockedSettingsUi(mounted: MountedSettingsView): void {
  expect(requireElement<HTMLButtonElement>(
    mounted.host,
    '.settings-category[data-category="general"]',
  ).disabled).toBe(true)
  expect(requireElement<HTMLButtonElement>(
    mounted.host,
    '.settings-category[data-category="games"]',
  ).disabled).toBe(true)

  const form = requireLaunchToolsForm()
  const dialog = requireLaunchToolsDialog()
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]').disabled).toBe(true)
  expect(requireElement<HTMLSelectElement>(form, '[data-testid="launch-tool-kind"]').disabled).toBe(true)
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-path"]').disabled).toBe(true)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-cancel"]').disabled).toBe(true)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-save"]').disabled).toBe(true)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-remove"]').disabled).toBe(true)
}

function expectUnlockedSettingsUi(mounted: MountedSettingsView): void {
  expect(requireElement<HTMLButtonElement>(
    mounted.host,
    '.settings-category[data-category="general"]',
  ).disabled).toBe(false)
  expect(requireElement<HTMLButtonElement>(
    mounted.host,
    '.settings-category[data-category="games"]',
  ).disabled).toBe(false)

  const form = requireLaunchToolsForm()
  const dialog = requireLaunchToolsDialog()
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]').disabled).toBe(false)
  expect(requireElement<HTMLSelectElement>(form, '[data-testid="launch-tool-kind"]').disabled).toBe(false)
  expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-path"]').disabled).toBe(false)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-cancel"]').disabled).toBe(false)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-save"]').disabled).toBe(false)
  expect(requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-remove"]').disabled).toBe(false)
}

function expectOriginalProfilePresent(mounted: MountedSettingsView): void {
  const row = requireElement<HTMLLIElement>(
    mounted.host,
    '[data-profile-id="' + FIXED_PROFILE_ID + '"]',
  )
  expect(row.textContent).toContain(ORIGINAL_PROFILE.label)
}

function expectNoNativeOrSQLiteCalls(): void {
  const api = requireElectronApi()
  expect(api.sqliteGetSettings).not.toHaveBeenCalled()
  expect(api.sqliteSaveSettings).not.toHaveBeenCalled()
  expect(api.selectExecutableFile).not.toHaveBeenCalled()
  expect(api.detectLocaleEmulator).not.toHaveBeenCalled()
  expect(api.selectFile).not.toHaveBeenCalled()
  expect(api.selectFolder).not.toHaveBeenCalled()
  expect(sqliteSaveCalls).toBe(0)
}

async function unmountSettingsView(mounted: MountedSettingsView): Promise<void> {
  try {
    mounted.app.unmount()
  } finally {
    mounted.host.remove()
    const index = ownedApps.findIndex((owned) => owned.app === mounted.app)
    if (index >= 0) ownedApps.splice(index, 1)
  }
  await withRealDeadline(flushBoundedUiWork(), 'unmount owned SettingsView')
  expect(mounted.host.isConnected).toBe(false)
  expect(mounted.host.querySelector('[data-testid="settings-page"]')).toBeNull()
}

async function resetPresentationBetweenHosts(): Promise<void> {
  appearanceManager.__resetForTest()
  restoreStorage(localStorage, originalLocalStorage)
  restoreStorage(sessionStorage, originalSessionStorage)
  restoreRootAttributes(originalRootAttributes)
  if (originalFocusTarget?.isConnected) originalFocusTarget.focus()
  await withRealDeadline(flushBoundedUiWork(), 'restore presentation between owned hosts')
}

async function runEditSaveScenario(
  scenario: { name: string; outcome: 'true' | 'false' | 'reject' },
): Promise<void> {
  const mounted = await mountSettingsView('save-' + scenario.name)
  const saveStart = externalSaveSnapshots.length
  const eventStart = mounted.settingsSavedSnapshots.length
  const attemptId = 'launch-save-' + scenario.name
  const otherAttemptId = attemptId + '-other'

  try {
    await openGameSettings(mounted)
    await openFixedProfileEditor(mounted)
    await editFixedProfile(mounted)

    const childSave = createDeferred<boolean>(
      'launch profile save ' + scenario.name,
      () => false,
    )
    queuedSaveResponses.push(childSave)
    let finalSave: Deferred<boolean> | null = null
    if (scenario.outcome === 'true') {
      finalSave = createDeferred<boolean>('parent final save ' + scenario.name, () => false)
      queuedSaveResponses.push(finalSave)
    }

    const saveButton = requireElement<HTMLButtonElement>(
      requireLaunchToolsDialog(),
      '[data-testid="launch-tool-save"]',
    )
    saveButton.click()
    await withRealDeadline(waitForSaveCallCount(saveStart + 1, 'child SaveManager.saveSettings'), 'child save admission')
    await withRealDeadline(flushBoundedUiWork(), 'child save held state')

    expect(saveCallsSince(saveStart)).toEqual([cloneValue(EXPECTED_CANONICAL_WITH_EDIT)])
    expect(childSave.isSettled()).toBe(false)

    const preparePromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
    const prepareProbe = observePromise(preparePromise, 'parent prepare during ' + scenario.name)
    const sameAttemptPromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
    expect(sameAttemptPromise).toBe(preparePromise)
    await withRealDeadline(flushBoundedUiWork(), 'parent held by child save')
    expectPending(prepareProbe)
    expectLockedSettingsUi(mounted)
    await expectExitResult(
      callPublicPromise(mounted, 'prepareExit', [otherAttemptId]),
      { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
      'different parent attempt while saving',
    )
    expect(saveCallsSince(saveStart)).toHaveLength(1)

    if (scenario.outcome === 'true') {
      childSave.resolve(true)
      await withRealDeadline(childSave.drained, 'drain successful child SaveManager Boolean')
      await withRealDeadline(waitForSaveCallCount(saveStart + 2, 'parent final SaveManager.saveSettings'), 'parent final save admission')
      await withRealDeadline(flushBoundedUiWork(), 'parent final save held state')

      expect(saveCallsSince(saveStart)).toEqual([
        cloneValue(EXPECTED_CANONICAL_WITH_EDIT),
        cloneValue(EXPECTED_CANONICAL_WITH_EDIT),
      ])
      expect(finalSave?.isSettled()).toBe(false)
      expectPending(prepareProbe)
      expect(mounted.settingsSavedSnapshots.slice(eventStart))
        .toEqual([cloneValue(EXPECTED_CANONICAL_WITH_EDIT)])

      finalSave?.resolve(true)
      await withRealDeadline(finalSave?.drained ?? Promise.resolve(), 'drain independent final SaveManager Boolean')
      await expectExitResult(preparePromise, { ok: true }, 'complete parent prepare after final Boolean true')
      expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([
        cloneValue(EXPECTED_CANONICAL_WITH_EDIT),
        cloneValue(EXPECTED_CANONICAL_WITH_EDIT),
      ])

      await expectExitResult(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        { ok: true },
        'commit prepared Settings exit',
      )
      expect(saveCallsSince(saveStart)).toHaveLength(2)
      expectNoNativeOrSQLiteCalls()
      return
    }

    if (scenario.outcome === 'false') childSave.resolve(false)
    else childSave.reject(new Error('synthetic launch-tool save rejection'))
    await withRealDeadline(childSave.drained, 'drain failed child SaveManager result')
    await withRealDeadline(flushBoundedUiWork(), 'settle failed child save and parent prepare')

    await expectExitResult(
      preparePromise,
      { ok: false, code: 'SAVE_FAILED' },
      'parent failure after child Boolean ' + scenario.outcome,
    )
    expect(saveCallsSince(saveStart)).toEqual([cloneValue(EXPECTED_CANONICAL_WITH_EDIT)])
    expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([])
    expect(requireElement<HTMLElement>(
      requireLaunchToolsForm(),
      '[role="alert"]',
    ).textContent).toContain('保存失败，启动工具设置未更改。请重试。')
    await expectExitResult(
      callPublicPromise(mounted, 'commitExit', [attemptId]),
      { ok: false, code: 'EXIT_NOT_PREPARED' },
      'commit must reject the failed parent lease',
    )
    await expectExitResult(
      callPublicPromise(mounted, 'prepareExit', [otherAttemptId]),
      { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
      'failed parent lease stays busy until abort',
    )
    expectLockedSettingsUi(mounted)

    expect(readExitResult(callPublicMethod(mounted, 'abortExit', [attemptId])))
      .toEqual({ ok: true })
    await withRealDeadline(flushBoundedUiWork(), 'restore child UI after abort')
    await expectExitResult(
      callPublicPromise(mounted, 'prepareExit', [attemptId]),
      { ok: false, code: 'STALE_EXIT_ATTEMPT' },
      'aborted parent attempt is retired',
    )
    expectUnlockedSettingsUi(mounted)
    expectOriginalProfilePresent(mounted)
    const form = requireLaunchToolsForm()
    expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]').value)
      .toBe(EDITED_PROFILE.label)
    expect(requireElement<HTMLSelectElement>(form, '[data-testid="launch-tool-kind"]').value)
      .toBe(EDITED_PROFILE.kind)
    expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-path"]').value)
      .toBe(EDITED_PROFILE.executablePath)
    expect(saveCallsSince(saveStart)).toHaveLength(1)
    expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([])
    expectNoNativeOrSQLiteCalls()
  } finally {
    await unmountSettingsView(mounted)
    await resetPresentationBetweenHosts()
  }
}

async function runRemovalConfirmationScenario(
  scenario: { name: string; outcome: 'false' | 'reject' | 'true' },
): Promise<void> {
  const mounted = await mountSettingsView('remove-' + scenario.name)
  const saveStart = externalSaveSnapshots.length
  const eventStart = mounted.settingsSavedSnapshots.length
  const attemptId = 'launch-remove-' + scenario.name
  const otherAttemptId = attemptId + '-other'

  try {
    await openGameSettings(mounted)
    await openFixedProfileEditor(mounted)

    const confirmation = createDeferred<boolean>(
      'remove confirmation ' + scenario.name,
      () => false,
    )
    queuedConfirmResponses.push(confirmation)
    const confirmStart = confirmCalls.length
    const removeButton = requireElement<HTMLButtonElement>(
      requireLaunchToolsDialog(),
      '[data-testid="launch-tool-remove"]',
    )
    removeButton.click()
    await withRealDeadline(flushBoundedUiWork(), 'accept held removal confirmation')

    expect(confirmCalls.slice(confirmStart)).toEqual([{
      message: '确定移除“' + ORIGINAL_PROFILE.label + '”吗？现有游戏配置会保留原工具标识。',
      title: '移除启动工具',
      defaultCancel: undefined,
    }])
    expect(confirmation.isSettled()).toBe(false)
    expect(saveCallsSince(saveStart)).toEqual([])
    expectOriginalProfilePresent(mounted)

    const preparePromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
    const prepareProbe = observePromise(preparePromise, 'parent prepare during removal ' + scenario.name)
    const sameAttemptPromise = callPublicPromise(mounted, 'prepareExit', [attemptId])
    expect(sameAttemptPromise).toBe(preparePromise)
    await withRealDeadline(flushBoundedUiWork(), 'parent locked while removal confirmation is held')
    expectPending(prepareProbe)
    expectLockedSettingsUi(mounted)
    await expectExitResult(
      callPublicPromise(mounted, 'prepareExit', [otherAttemptId]),
      { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
      'different parent attempt during removal confirmation',
    )
    expect(saveCallsSince(saveStart)).toEqual([])

    let finalSave: Deferred<boolean> | null = null
    if (scenario.outcome !== 'true') {
      finalSave = createDeferred<boolean>('parent final save after canceled removal ' + scenario.name, () => false)
      queuedSaveResponses.push(finalSave)
    }

    if (scenario.outcome === 'false') confirmation.resolve(false)
    else if (scenario.outcome === 'reject') {
      confirmation.reject(new Error('synthetic removal confirmation rejection'))
    } else confirmation.resolve(true)

    await withRealDeadline(confirmation.drained, 'drain removal confirmation decision')
    await withRealDeadline(flushBoundedUiWork(), 'settle removal decision after exit lock')

    if (scenario.outcome === 'true') {
      await expectExitResult(
        preparePromise,
        { ok: false, code: 'SAVE_FAILED' },
        'confirmed removal accepted after exit lock fails closed',
      )
      expect(saveCallsSince(saveStart)).toEqual([])
      expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([])
      expect(requireElement<HTMLElement>(
        requireLaunchToolsForm(),
        '[role="alert"]',
      ).textContent).toContain('其他设置正在保存，请稍后重试。')
      await expectExitResult(
        callPublicPromise(mounted, 'commitExit', [attemptId]),
        { ok: false, code: 'EXIT_NOT_PREPARED' },
        'commit must reject the failed removal lease',
      )
      await expectExitResult(
        callPublicPromise(mounted, 'prepareExit', [otherAttemptId]),
        { ok: false, code: 'EXIT_ATTEMPT_BUSY' },
        'failed removal lease stays busy until abort',
      )
      expectLockedSettingsUi(mounted)

      expect(readExitResult(callPublicMethod(mounted, 'abortExit', [attemptId])))
        .toEqual({ ok: true })
      await withRealDeadline(flushBoundedUiWork(), 'restore removal UI after abort')
      await expectExitResult(
        callPublicPromise(mounted, 'prepareExit', [attemptId]),
        { ok: false, code: 'STALE_EXIT_ATTEMPT' },
        'aborted removal attempt is retired',
      )
      expectUnlockedSettingsUi(mounted)
      expectOriginalProfilePresent(mounted)
      const form = requireLaunchToolsForm()
      expect(requireElement<HTMLInputElement>(form, '[data-testid="launch-tool-name"]').value)
        .toBe(ORIGINAL_PROFILE.label)
      expect(saveCallsSince(saveStart)).toEqual([])
      expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([])
      expectNoNativeOrSQLiteCalls()
      return
    }

    await withRealDeadline(waitForSaveCallCount(saveStart + 1, 'canceled removal parent final save'), 'parent final save after cancellation')
    await withRealDeadline(flushBoundedUiWork(), 'parent final Boolean held after canceled removal')
    expect(saveCallsSince(saveStart)).toEqual([cloneValue(EXPECTED_CANONICAL_WITH_SEED)])
    expect(finalSave?.isSettled()).toBe(false)
    expectPending(prepareProbe)
    expect(mounted.settingsSavedSnapshots.slice(eventStart)).toEqual([])
    expectOriginalProfilePresent(mounted)

    finalSave?.resolve(true)
    await withRealDeadline(finalSave?.drained ?? Promise.resolve(), 'drain parent final Boolean after canceled removal')
    await expectExitResult(preparePromise, { ok: true }, 'complete parent prepare after canceled removal')
    expect(mounted.settingsSavedSnapshots.slice(eventStart))
      .toEqual([cloneValue(EXPECTED_CANONICAL_WITH_SEED)])

    await expectExitResult(
      callPublicPromise(mounted, 'commitExit', [attemptId]),
      { ok: true },
      'commit exit after canceled removal',
    )
    expect(saveCallsSince(saveStart)).toHaveLength(1)
    expectNoNativeOrSQLiteCalls()
  } finally {
    await unmountSettingsView(mounted)
    await resetPresentationBetweenHosts()
  }
}

function cleanupOwnedUnhandledListeners(errors: string[]): void {
  const removalSpy = vi.mocked(window.removeEventListener)
  for (const owned of ownedUnhandledListeners.splice(0)) {
    window.removeEventListener(owned.type, owned.listener, owned.capture)
    const removedExactListener = removalSpy.mock.calls.some(([type, listener, options]) =>
      type === owned.type && listener === owned.listener && options === owned.capture,
    )
    if (!removedExactListener) {
      errors.push('The owned unhandledrejection listener was not removed with the same callback and capture value.')
    }
  }
}

beforeEach(async () => {
  originalWindowElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalWindowAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
  originalLocale = getCurrentLanguage()
  originalLocalStorage = captureStorage(localStorage)
  originalSessionStorage = captureStorage(sessionStorage)
  originalRootAttributes = captureRootAttributes()
  originalRootStyle = document.documentElement.getAttribute('style')
  originalFocusTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null

  ownedApps = []
  ownedControls = []
  queuedSaveResponses = []
  queuedConfirmResponses = []
  saveCallWaiters = []
  ownedPublicPromises = []
  externalSaveSnapshots = []
  externalReadCalls = 0
  sqliteSaveCalls = 0
  setDataDirectoryCalls = []
  confirmCalls = []
  unhandledRejections = []
  ownedUnhandledListeners = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  appearanceManager.__resetForTest()
  installMatchMedia()

  electronApi = installElectronApi()
  saveManager = (await withRealDeadline(
    import('../../utils/SaveManager.ts'),
    'load the real SaveManager module boundary',
  )).default
  installSaveManagerBoundaries()
  installNotificationBoundaries()
  installAlertBoundary()

  vi.spyOn(confirmService, 'confirm').mockImplementation((message, title, defaultCancel) => {
    confirmCalls.push({ message, title, defaultCancel })
    return queuedConfirmResponses.shift()?.promise ?? Promise.resolve(false)
  })
  vi.spyOn(window, 'addEventListener')
  vi.spyOn(window, 'removeEventListener')
  observeUnhandledRejections()

  SettingsViewComponent = (await withRealDeadline(
    import('../../pages/SettingsView.vue'),
    'load the real SettingsView component',
  )).default
})

afterEach(async () => {
  const cleanupErrors: string[] = []
  try {
    for (const owned of ownedApps.splice(0)) {
      try {
        owned.app.unmount()
      } catch (error) {
        cleanupErrors.push('unmount owned SettingsView: ' + String(error))
      }
      try {
        owned.host.remove()
      } catch (error) {
        cleanupErrors.push('remove owned SettingsView host: ' + String(error))
      }
    }

    for (const control of ownedControls) {
      try {
        control.release()
      } catch (error) {
        cleanupErrors.push('release ' + control.label + ': ' + String(error))
      }
      if (!control.isSettled()) {
        cleanupErrors.push('owned deferred remained unsettled: ' + control.label)
      }
    }
    await withRealDeadline(
      Promise.all(ownedControls.map((control) => control.drained)),
      'drain all owned deferred work',
    )
    await withRealDeadline(flushBoundedUiWork(), 'drain Vue after unmount')
    await withRealDeadline(
      Promise.all(ownedPublicPromises.map((entry) => entry.drained)),
      'drain all public SettingsView promises',
    )
    if (unhandledRejections.length > 0) {
      cleanupErrors.push('An unhandled rejection was observed in the owned SettingsView fixture.')
    }
  } catch (error) {
    cleanupErrors.push('drain owned fixture: ' + String(error))
  } finally {
    try {
      cleanupOwnedUnhandledListeners(cleanupErrors)
    } catch (error) {
      cleanupErrors.push('remove owned unhandledrejection listener: ' + String(error))
    }
    try {
      vi.clearAllTimers()
    } catch (error) {
      cleanupErrors.push('clear fake timers: ' + String(error))
    }
    try {
      vi.restoreAllMocks()
    } catch (error) {
      cleanupErrors.push('restore spies: ' + String(error))
    }
    try {
      vi.useRealTimers()
    } catch (error) {
      cleanupErrors.push('restore real timers: ' + String(error))
    }
    try {
      appearanceManager.__resetForTest()
      restoreStorage(localStorage, originalLocalStorage)
      restoreStorage(sessionStorage, originalSessionStorage)
      restoreRootAttributes(originalRootAttributes)
      setLanguage(originalLocale)
      if (originalFocusTarget?.isConnected) originalFocusTarget.focus()
    } catch (error) {
      cleanupErrors.push('restore owned presentation state: ' + String(error))
    }
    try {
      restoreOwnDescriptor(window, 'electronAPI', originalWindowElectronApiDescriptor)
      restoreOwnDescriptor(window, 'matchMedia', originalWindowMatchMediaDescriptor)
      restoreOwnDescriptor(globalThis, 'matchMedia', originalGlobalMatchMediaDescriptor)
      restoreOwnDescriptor(window, 'alert', originalWindowAlertDescriptor)
    } catch (error) {
      cleanupErrors.push('restore owned browser globals: ' + String(error))
    }
    queuedSaveResponses = []
    queuedConfirmResponses = []
    saveCallWaiters = []
    ownedPublicPromises = []
    ownedControls = []
    electronApi = null
    SettingsViewComponent = null
  }
  if (cleanupErrors.length > 0) {
    throw new Error('Settings game launch parent fixture cleanup failed: ' + cleanupErrors.join('; '))
  }
})

describe('真实设置启动工具保存与父页面退出交接', () => {
  it('等待已接纳的工具保存及独立最终设置 Boolean 后才允许提交', async () => {
    const scenarios: Array<{ name: string; outcome: 'true' | 'false' | 'reject' }> = [
      { name: 'save-true', outcome: 'true' },
      { name: 'save-false', outcome: 'false' },
      { name: 'save-reject', outcome: 'reject' },
    ]
    for (const scenario of scenarios) await runEditSaveScenario(scenario)
  })

  it('取消移除确认后可正常退出，退出锁后才接纳的移除确认严格忙碌失败', async () => {
    const scenarios: Array<{ name: string; outcome: 'false' | 'reject' | 'true' }> = [
      { name: 'confirm-cancel', outcome: 'false' },
      { name: 'confirm-reject', outcome: 'reject' },
      { name: 'confirm-accepted-after-lock', outcome: 'true' },
    ]
    for (const scenario of scenarios) await runRemovalConfirmationScenario(scenario)
  })
})

