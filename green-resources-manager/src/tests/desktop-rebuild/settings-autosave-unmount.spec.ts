import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../../models/appearance'
import SettingsView from '../../pages/SettingsView.vue'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager'

type SettingsSnapshot = Record<string, unknown>
type SaveOutcome = 'true' | 'false' | 'reject'

interface DeferredBoolean {
  promise: Promise<boolean>
  resolve(value: boolean): void
  reject(reason?: unknown): void
}

interface OwnedApp {
  app: App
  host: HTMLDivElement
}

interface MountedSettingsView extends OwnedApp {
  saveStart: number
  notificationStart: number
  autoSaveStart: number
  settingsSavedStart: number
  settingsSavedSnapshots: unknown[]
}

interface NotificationCall {
  method: string
  args: unknown[]
}

interface AutoSaveFeedback {
  success: boolean
  errorMessage?: string
}

const UNRELATED_SETTINGS = {
  theme: 'auto',
  autoStart: true,
  minimizeToTray: false,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyUrl: '',
  safetyKeyShortcut: 'Esc',
  showWindowShortcut: 'F2',
  showWindowShortcutEnabled: false,
  customAppTitle: 'Keep this synthetic title',
  customAppSubtitle: 'Keep this synthetic subtitle',
  backgroundImagePath: '',
  saveDataLocation: 'custom',
  saveDataPath: 'R:/synthetic-settings',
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
    enableThumbnails: false,
    preloadCount: 3,
    hardwareAcceleration: false,
    renderQuality: 'high',
    detailPageSize: 50,
  },
  video: { listPageSize: 20 },
  audio: { listPageSize: 20 },
  game: { listPageSize: 20, localeEmulatorPath: '' },
  recommendations: { enabled: false },
  workspaceLayoutSettingsV1: {
    'settings:general': {
      leftOpen: true,
      rightOpen: false,
      leftWidthRem: 17,
    },
  },
}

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

const SYNTHETIC_REJECTION_MESSAGE = 'synthetic auto-save rejection'

let ownedApps: OwnedApp[] = []
let ownedDeferreds: DeferredBoolean[] = []
let queuedSaveResponses: DeferredBoolean[] = []
let ownedUnhandledListeners: EventListener[] = []
let externalSaveSnapshots: unknown[] = []
let externalReadCalls = 0
let nativeSaveCalls = 0
let notificationCalls: NotificationCall[] = []
let autoSaveFeedback: AutoSaveFeedback[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLocalStorage = new Map<string, string>()
let originalSessionStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null

function cloneValue<T>(value: T): T {
  return structuredClone(value)
}

function createSettingsFixture() {
  return {
    ...cloneValue(UNRELATED_SETTINGS),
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
  }
}

function expectedCanonicalNovelSnapshot(fontSize: number): SettingsSnapshot {
  return {
    ...cloneValue(UNRELATED_SETTINGS),
    autoCheckUpdates: true,
    autoDownloadUpdates: false,
    appearance: cloneValue(DEFAULT_APPEARANCE),
    game: {
      listPageSize: 20,
      localeEmulatorPath: '',
    },
    novel: {
      listPageSize: 20,
      defaultOpenMode: 'internal',
      readerSettings: {
        fontSize,
        lineHeight: 1.6,
        fontFamily: 'Microsoft YaHei, sans-serif',
        backgroundColor: '#ffffff',
        textColor: '#333333',
        wordsPerPage: 1000,
        showProgress: true,
      },
    },
  }
}

function restoreOwnDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
  } else {
    Reflect.deleteProperty(target, key)
  }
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
  for (const [key, value] of values) {
    storage.setItem(key, value)
  }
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

function createDeferred(): DeferredBoolean {
  let resolvePromise!: (value: boolean) => void
  let rejectPromise!: (reason?: unknown) => void
  const promise = new Promise<boolean>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const deferred: DeferredBoolean = {
    promise,
    resolve: (value) => resolvePromise(value),
    reject: (reason) => rejectPromise(reason),
  }
  ownedDeferreds.push(deferred)
  return deferred
}

function recordExternalSave(settings: unknown): Promise<boolean> {
  externalSaveSnapshots.push(cloneValue(settings))
  const deferred = queuedSaveResponses.shift()
  return deferred?.promise ?? Promise.resolve(true)
}

function recordNotification(method: string, args: unknown[]): void {
  notificationCalls.push({ method, args })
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
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      sqliteSaveSettings: vi.fn(async () => {
        nativeSaveCalls += 1
        return { ok: true }
      }),
      sqliteGetSettings: vi.fn(async () => ({
        ok: true,
        settings: createSettingsFixture(),
      })),
      themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
      getAppVersion: vi.fn(async () => '0.4.0'),
      setSaveDataDirectory: vi.fn(async () => ({ success: false })),
      getSaveDataDirectory: vi.fn(async () => 'R:/synthetic-save-data'),
      getScreenshotsDirectory: vi.fn(async () => 'R:/synthetic-screenshots'),
      getAutoStart: vi.fn(async () => ({ success: true, enabled: true })),
      getMinimizeToTray: vi.fn(async () => ({ success: true, enabled: false })),
    },
  })
}

function installSaveManagerBoundaries(): void {
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => {
    externalReadCalls += 1
    return { ok: true, settings: createSettingsFixture(), source: 'stored' }
  })
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation((settings) => recordExternalSave(settings))
  vi.spyOn(saveManager, 'saveSettings').mockImplementation((settings) => recordExternalSave(settings))
  vi.spyOn(saveManager, 'setDataDirectory').mockImplementation(() => true)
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

function createOwnedHost(owner: string): HTMLDivElement {
  const host = document.createElement('div')
  host.dataset.testOwner = owner
  document.body.appendChild(host)
  return host
}

async function mountSettingsView(owner: string): Promise<MountedSettingsView> {
  const host = createOwnedHost(owner)
  const routeName = 'settings-autosave-unmount-' + owner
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
  ownedApps.push({ app, host })
  app.mount(host)
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()

  return {
    app,
    host,
    saveStart: externalSaveSnapshots.length,
    notificationStart: notificationCalls.length,
    autoSaveStart: autoSaveFeedback.length,
    settingsSavedStart: settingsSavedSnapshots.length,
    settingsSavedSnapshots,
  }
}

function requireCategoryButton(host: HTMLElement, category: 'novels'): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('button[data-category="' + category + '"]')
  if (!button) throw new Error('The public ' + category + ' category button was not found.')
  return button
}

function requireNovelFontSizeSlider(host: HTMLElement): HTMLInputElement {
  const matchingInputs = Array.from(
    host.querySelectorAll<HTMLInputElement>('.novel-settings input[type="range"]'),
  ).filter((input) => input.min === '12' && input.max === '24')
  if (matchingInputs.length !== 1) {
    throw new Error('The public Novel font-size slider was not uniquely found.')
  }
  const slider = matchingInputs[0]
  if (!slider) throw new Error('The public Novel font-size slider was not found.')
  return slider
}

function setSliderValue(slider: HTMLInputElement, value: number): void {
  slider.value = String(value)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
}

function expectNoFlattenedNovelFields(snapshot: unknown): void {
  for (const field of FLATTENED_NOVEL_FIELDS) {
    expect(snapshot).not.toHaveProperty(field)
  }
}

function observeUnhandledRejections(): string[] {
  const events: string[] = []
  const listener: EventListener = (event) => {
    events.push(event.type)
    event.preventDefault()
  }
  ownedUnhandledListeners.push(listener)
  window.addEventListener('unhandledrejection', listener)
  return events
}

async function editNovelFontSize(
  mounted: MountedSettingsView,
  value: number,
): Promise<HTMLInputElement> {
  requireCategoryButton(mounted.host, 'novels').click()
  await nextTick()
  await flushPromises()

  const slider = requireNovelFontSizeSlider(mounted.host)
  setSliderValue(slider, value)
  await nextTick()
  return slider
}

function expectNoPendingSaveEffects(mounted: MountedSettingsView): void {
  expect(notificationCalls.slice(mounted.notificationStart)).toEqual([])
  expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([])
  expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
}

async function startHeldSave(
  mounted: MountedSettingsView,
  value: number,
): Promise<{ deferred: DeferredBoolean; slider: HTMLInputElement }> {
  const slider = await editNovelFontSize(mounted, value)
  expect(slider.value).toBe(String(value))

  const deferred = createDeferred()
  queuedSaveResponses.push(deferred)

  await vi.advanceTimersByTimeAsync(999)
  await flushPromises()
  expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([])
  expectNoPendingSaveEffects(mounted)

  await vi.advanceTimersByTimeAsync(1)
  await flushPromises()
  await nextTick()

  expect(queuedSaveResponses).toEqual([])
  expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([
    expectedCanonicalNovelSnapshot(value),
  ])
  expectNoPendingSaveEffects(mounted)
  expect(nativeSaveCalls).toBe(0)

  return { deferred, slider }
}

async function completeLiveSave(
  mounted: MountedSettingsView,
  value: number,
): Promise<HTMLInputElement> {
  const slider = await editNovelFontSize(mounted, value)
  expect(slider.value).toBe(String(value))

  await vi.advanceTimersByTimeAsync(999)
  await flushPromises()
  expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([])
  expectNoPendingSaveEffects(mounted)

  await vi.advanceTimersByTimeAsync(1)
  await flushPromises()
  await nextTick()

  const expected = expectedCanonicalNovelSnapshot(value)
  expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([expected])
  expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([expected])
  expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])
  expect(notificationCalls.slice(mounted.notificationStart)).toEqual([
    { method: 'autoSaveSettings', args: [true] },
  ])
  expectNoFlattenedNovelFields(externalSaveSnapshots[externalSaveSnapshots.length - 1])
  expect(nativeSaveCalls).toBe(0)

  return slider
}

async function settleDeferred(
  deferred: DeferredBoolean,
  outcome: SaveOutcome,
): Promise<void> {
  if (outcome === 'reject') {
    deferred.reject(new Error(SYNTHETIC_REJECTION_MESSAGE))
  } else {
    deferred.resolve(outcome === 'true')
  }
  await flushPromises()
  await nextTick()
  await Promise.resolve()
}

async function unmountSettingsView(mounted: MountedSettingsView): Promise<void> {
  try {
    mounted.app.unmount()
  } finally {
    mounted.host.remove()
    const ownedIndex = ownedApps.findIndex((entry) => entry.app === mounted.app)
    if (ownedIndex >= 0) ownedApps.splice(ownedIndex, 1)
  }
  await nextTick()
  expect(mounted.host.isConnected).toBe(false)
  expect(mounted.host.querySelector('[data-testid="settings-page"]')).toBeNull()
}

async function resetPresentationBetweenScenarios(): Promise<void> {
  appearanceManager.__resetForTest()
  restoreStorage(localStorage, originalLocalStorage)
  restoreStorage(sessionStorage, originalSessionStorage)
  restoreRootAttributes(originalRootAttributes)
  await flushPromises()
  await nextTick()
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalLocale = getCurrentLanguage()
  originalLocalStorage = captureStorage(localStorage)
  originalSessionStorage = captureStorage(sessionStorage)
  originalRootAttributes = captureRootAttributes()
  originalRootStyle = document.documentElement.getAttribute('style')

  ownedApps = []
  ownedDeferreds = []
  queuedSaveResponses = []
  ownedUnhandledListeners = []
  externalSaveSnapshots = []
  externalReadCalls = 0
  nativeSaveCalls = 0
  notificationCalls = []
  autoSaveFeedback = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  installMatchMedia()
  installElectronApi()
  appearanceManager.__resetForTest()
  installSaveManagerBoundaries()
  installNotificationBoundaries()
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  for (const owned of ownedApps.splice(0)) {
    try {
      owned.app.unmount()
    } catch (error) {
      cleanupErrors.push(error)
    } finally {
      owned.host.remove()
    }
  }
  for (const deferred of ownedDeferreds) deferred.resolve(false)
  ownedDeferreds = []
  queuedSaveResponses = []

  try {
    await flushPromises()
  } finally {
    for (const listener of ownedUnhandledListeners) {
      window.removeEventListener('unhandledrejection', listener)
    }
    ownedUnhandledListeners = []

    try {
      vi.restoreAllMocks()
    } finally {
      try {
        vi.useRealTimers()
      } finally {
        try {
          appearanceManager.__resetForTest()
          setLanguage(originalLocale)
          restoreStorage(localStorage, originalLocalStorage)
          restoreStorage(sessionStorage, originalSessionStorage)
          restoreRootAttributes(originalRootAttributes)
          restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor)
          restoreOwnDescriptor(window, 'matchMedia', originalWindowMatchMediaDescriptor)
          restoreOwnDescriptor(globalThis, 'matchMedia', originalGlobalMatchMediaDescriptor)
        } finally {
          vi.unstubAllGlobals()
        }
      }
    }
  }

  expect(cleanupErrors).toEqual([])
})

describe('SettingsView 自动保存结果在真实卸载边界上的反馈', () => {
  it('真实小说输入经过1秒debounce提交完整规范快照，保存成功后发一次父事件和成功反馈', async () => {
    const mounted = await mountSettingsView('settings-autosave-live')
    const held = await startHeldSave(mounted, 24)

    await settleDeferred(held.deferred, 'true')

    const expected = expectedCanonicalNovelSnapshot(24)
    expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([expected])
    expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([expected])
    expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([{ success: true }])
    expect(notificationCalls.slice(mounted.notificationStart)).toEqual([
      { method: 'autoSaveSettings', args: [true] },
    ])
    expectNoFlattenedNovelFields(externalSaveSnapshots[externalSaveSnapshots.length - 1])
    expect(nativeSaveCalls).toBe(0)
  })

  it('仍挂载时false与reject保留失败通知且不发成功父事件', async () => {
    const unhandledEvents = observeUnhandledRejections()

    const scenarios: Array<{ owner: string; value: number; outcome: 'false' | 'reject' }> = [
      { owner: 'settings-autosave-live-false', value: 21, outcome: 'false' },
      { owner: 'settings-autosave-live-reject', value: 23, outcome: 'reject' },
    ]

    for (const scenario of scenarios) {
      const mounted = await mountSettingsView(scenario.owner)
      const held = await startHeldSave(mounted, scenario.value)

      await settleDeferred(held.deferred, scenario.outcome)

      const expected = expectedCanonicalNovelSnapshot(scenario.value)
      expect(externalSaveSnapshots.slice(mounted.saveStart)).toEqual([expected])
      expect(mounted.settingsSavedSnapshots.slice(mounted.settingsSavedStart)).toEqual([])
      expect(autoSaveFeedback.slice(mounted.autoSaveStart)).toEqual([
        scenario.outcome === 'reject'
          ? { success: false, errorMessage: SYNTHETIC_REJECTION_MESSAGE }
          : { success: false },
      ])
      expect(notificationCalls.slice(mounted.notificationStart)).toEqual([
        scenario.outcome === 'reject'
          ? { method: 'autoSaveSettings', args: [false, SYNTHETIC_REJECTION_MESSAGE] }
          : { method: 'autoSaveSettings', args: [false] },
      ])
      expectNoFlattenedNovelFields(externalSaveSnapshots[externalSaveSnapshots.length - 1])
      expect(nativeSaveCalls).toBe(0)

      await unmountSettingsView(mounted)
      await resetPresentationBetweenScenarios()
    }

    expect(unhandledEvents).toEqual([])
    expect(ownedUnhandledListeners).toHaveLength(1)
    expect(nativeSaveCalls).toBe(0)
  })

  it('A的保存pending后真实卸载，B live成功控制先到，A晚true不再通知、发事件或追加保存', async () => {
    const a = await mountSettingsView('settings-autosave-late-true-a')
    const aHeld = await startHeldSave(a, 20)
    await unmountSettingsView(a)
    expect(a.host.isConnected).toBe(false)
    expect(a.host.querySelector('[data-testid="settings-page"]')).toBeNull()

    await resetPresentationBetweenScenarios()
    const b = await mountSettingsView('settings-autosave-late-true-b')
    const bSlider = await completeLiveSave(b, 22)
    const bExpected = expectedCanonicalNovelSnapshot(22)
    expect(bSlider.value).toBe('22')
    expect(b.settingsSavedSnapshots.slice(b.settingsSavedStart)).toEqual([bExpected])

    const lateNotificationStart = notificationCalls.length
    const lateFeedbackStart = autoSaveFeedback.length
    const lateSaveCount = externalSaveSnapshots.length
    const lateReadCount = externalReadCalls
    const aEventCount = a.settingsSavedSnapshots.length
    const bEventCount = b.settingsSavedSnapshots.length

    await settleDeferred(aHeld.deferred, 'true')

    expect(notificationCalls.slice(lateNotificationStart)).toEqual([])
    expect(autoSaveFeedback.slice(lateFeedbackStart)).toEqual([])
    expect(externalSaveSnapshots).toHaveLength(lateSaveCount)
    expect(externalReadCalls).toBe(lateReadCount)
    expect(a.settingsSavedSnapshots.slice(aEventCount)).toEqual([])
    expect(b.settingsSavedSnapshots).toHaveLength(bEventCount)
    expect(b.settingsSavedSnapshots.slice(b.settingsSavedStart)).toEqual([bExpected])
    expect(bSlider.value).toBe('22')
    expect(nativeSaveCalls).toBe(0)
  })

  it('A卸载后的false与reject不产生晚通知或额外写入，也不影响B live成功控制', async () => {
    const unhandledEvents = observeUnhandledRejections()

    const scenarios: Array<{
      owner: string
      aValue: number
      bValue: number
      outcome: 'false' | 'reject'
    }> = [
      {
        owner: 'settings-autosave-late-false',
        aValue: 19,
        bValue: 23,
        outcome: 'false',
      },
      {
        owner: 'settings-autosave-late-reject',
        aValue: 22,
        bValue: 20,
        outcome: 'reject',
      },
    ]

    for (const scenario of scenarios) {
      const a = await mountSettingsView(scenario.owner + '-a')
      const aHeld = await startHeldSave(a, scenario.aValue)
      await unmountSettingsView(a)
      expect(a.host.isConnected).toBe(false)
      expect(a.host.querySelector('[data-testid="settings-page"]')).toBeNull()

      await resetPresentationBetweenScenarios()
      const b = await mountSettingsView(scenario.owner + '-b')
      const bSlider = await completeLiveSave(b, scenario.bValue)
      const bExpected = expectedCanonicalNovelSnapshot(scenario.bValue)
      expect(bSlider.value).toBe(String(scenario.bValue))
      expect(b.settingsSavedSnapshots.slice(b.settingsSavedStart)).toEqual([bExpected])

      const lateNotificationStart = notificationCalls.length
      const lateFeedbackStart = autoSaveFeedback.length
      const lateSaveCount = externalSaveSnapshots.length
      const lateReadCount = externalReadCalls
      const aEventCount = a.settingsSavedSnapshots.length
      const bEventCount = b.settingsSavedSnapshots.length

      await settleDeferred(aHeld.deferred, scenario.outcome)

      expect(notificationCalls.slice(lateNotificationStart)).toEqual([])
      expect(autoSaveFeedback.slice(lateFeedbackStart)).toEqual([])
      expect(externalSaveSnapshots).toHaveLength(lateSaveCount)
      expect(externalReadCalls).toBe(lateReadCount)
      expect(a.settingsSavedSnapshots.slice(aEventCount)).toEqual([])
      expect(b.settingsSavedSnapshots).toHaveLength(bEventCount)
      expect(b.settingsSavedSnapshots.slice(b.settingsSavedStart)).toEqual([bExpected])
      expect(bSlider.value).toBe(String(scenario.bValue))
      expect(nativeSaveCalls).toBe(0)

      await unmountSettingsView(b)
      await resetPresentationBetweenScenarios()
    }

    expect(unhandledEvents).toEqual([])
    expect(ownedUnhandledListeners).toHaveLength(1)
    expect(nativeSaveCalls).toBe(0)
  })
})

