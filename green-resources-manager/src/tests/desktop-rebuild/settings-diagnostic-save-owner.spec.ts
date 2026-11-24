import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createApp, defineComponent, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import appearanceManager from '../../composables/useAppearance'
import ImageSettings from '../../components/settings/ImageSettings.vue'
import NovelSettings from '../../components/settings/NovelSettings.vue'
import SettingsView from '../../pages/SettingsView.vue'
import alertService from '../../utils/AlertService'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager'

type SettingsSnapshot = Record<string, unknown>
type FeedbackKind = 'success' | 'error'
type FeedbackService = 'notification' | 'alert'

interface FeedbackEvent {
  service: FeedbackService
  kind: FeedbackKind
}

interface BooleanDeferred {
  promise: Promise<boolean>
  resolve(value: boolean): void
}

interface MountedSettingsView {
  host: HTMLDivElement
  saveStart: number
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

let ownedHost: HTMLDivElement | null = null
let ownedApp: App | null = null
let ownedDeferreds: BooleanDeferred[] = []
let ownedUnhandledListeners: EventListener[] = []
let externalSaveSnapshots: SettingsSnapshot[] = []
let externalReadCalls = 0
let nativeSaveCalls = 0
let feedbackEvents: FeedbackEvent[] = []
let globalAlertMessages: string[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalWindowAlertDescriptor: PropertyDescriptor | undefined
let originalGlobalAlertDescriptor: PropertyDescriptor | undefined
let originalWindowMatchMediaDescriptor: PropertyDescriptor | undefined
let originalGlobalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalLocale: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalStorage = new Map<string, string>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null

function createSettingsFixture() {
  return {
    ...structuredClone(UNRELATED_SETTINGS),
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

function cloneSnapshot(value: SettingsSnapshot): SettingsSnapshot {
  return structuredClone(value)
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

function captureStorage(): Map<string, string> {
  const values = new Map<string, string>()
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key === null) continue
    const value = localStorage.getItem(key)
    if (value !== null) values.set(key, value)
  }
  return values
}

function restoreStorage(values: Map<string, string>): void {
  const currentKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key): key is string => key !== null)
  for (const key of currentKeys) {
    if (!values.has(key)) localStorage.removeItem(key)
  }
  for (const [key, value] of values) {
    localStorage.setItem(key, value)
  }
}

function captureRootAttributes(): Map<string, string | null> {
  const entries: Array<[string, string | null]> = ROOT_APPEARANCE_ATTRIBUTES.map((name) => [
    name,
    document.documentElement.getAttribute(name),
  ])
  return new Map(entries)
}

function restoreRootAttributes(values: Map<string, string | null>): void {
  for (const [name, value] of values) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
  if (originalRootStyle === null) document.documentElement.removeAttribute('style')
  else document.documentElement.setAttribute('style', originalRootStyle)
}

function createDeferred(): BooleanDeferred {
  let resolvePromise!: (value: boolean) => void
  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve
  })
  const deferred: BooleanDeferred = {
    promise,
    resolve: (value) => resolvePromise(value),
  }
  ownedDeferreds.push(deferred)
  return deferred
}

function recordFeedback(service: FeedbackService, kind: FeedbackKind): void {
  feedbackEvents.push({ service, kind })
}

function expectSingleFeedback(start: number, kind: FeedbackKind): void {
  const feedback = feedbackEvents.slice(start)
  expect(feedback.filter((event) => event.kind === kind)).toHaveLength(1)
  expect(feedback.filter((event) => event.kind !== kind)).toHaveLength(0)
}

function expectNoFeedback(start: number): void {
  expect(feedbackEvents.slice(start)).toEqual([])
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
  vi.stubGlobal('matchMedia', fakeMatchMedia)
  Object.defineProperty(window, 'matchMedia', {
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
      sqlitePatchSettings: vi.fn(async () => {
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
    },
  })
}

function installSaveManagerBoundaries(): void {
  const loadBoundary = async () => {
    externalReadCalls += 1
    return createSettingsFixture()
  }
  const saveBoundary = async (settings: SettingsSnapshot): Promise<boolean> => {
    externalSaveSnapshots.push(cloneSnapshot(settings))
    return true
  }

  vi.spyOn(saveManager, 'loadSettings').mockImplementation(loadBoundary)
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    source: 'stored',
    settings: await loadBoundary(),
  }))
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(saveBoundary)
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation(saveBoundary)
}

function installFeedbackBoundaries(): void {
  vi.spyOn(notificationService, 'success').mockImplementation(() => {
    recordFeedback('notification', 'success')
    return null
  })
  vi.spyOn(notificationService, 'error').mockImplementation(() => {
    recordFeedback('notification', 'error')
    return null
  })
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation((success: unknown) => {
    recordFeedback('notification', success === true ? 'success' : 'error')
    return null
  })
  vi.spyOn(notificationService, 'show').mockImplementation((type: string) => {
    if (type === 'success' || type === 'error') {
      recordFeedback('notification', type)
    }
    return null
  })
  vi.spyOn(alertService, 'show').mockImplementation(async (options) => {
    if (typeof options !== 'object' || options === null || !('type' in options)) return
    if (options.type === 'success' || options.type === 'error') {
      recordFeedback('alert', options.type)
    }
  })
}

function installGlobalAlertBoundary(): void {
  const fakeAlert = (message?: string): void => {
    globalAlertMessages.push(String(message))
    recordFeedback('alert', 'error')
  }
  vi.stubGlobal('alert', fakeAlert)
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeAlert,
  })
}

function createOwnedHost(owner: string): HTMLDivElement {
  ownedHost = document.createElement('div')
  ownedHost.dataset.testOwner = owner
  document.body.appendChild(ownedHost)
  return ownedHost
}

async function mountNovelSettings(saveSettings: () => Promise<boolean>): Promise<HTMLDivElement> {
  const host = createOwnedHost('settings-diagnostic-save-owner-novel')
  ownedApp = createApp(NovelSettings, {
    settings: createSettingsFixture(),
    saveSettings,
  })
  ownedApp.use(FunUI)
  ownedApp.use(i18n)
  ownedApp.mount(host)
  await flushPromises()
  await nextTick()
  return host
}

async function mountImageSettings(saveSettings: () => Promise<boolean>): Promise<HTMLDivElement> {
  const host = createOwnedHost('settings-diagnostic-save-owner-image')
  ownedApp = createApp(ImageSettings, {
    settings: createSettingsFixture(),
    saveSettings,
  })
  ownedApp.use(FunUI)
  ownedApp.use(i18n)
  ownedApp.mount(host)
  await flushPromises()
  await nextTick()
  return host
}

async function mountSettingsView(): Promise<MountedSettingsView> {
  const host = createOwnedHost('settings-diagnostic-save-owner-settings-view')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{
      path: '/',
      name: 'settings-diagnostic-save-owner',
      component: defineComponent({ template: '<div></div>' }),
    }],
  })
  await router.push({ name: 'settings-diagnostic-save-owner' })
  await router.isReady()

  ownedApp = createApp(SettingsView)
  ownedApp.use(router)
  ownedApp.use(FunUI)
  ownedApp.use(i18n)
  ownedApp.mount(host)
  await flushPromises()
  await nextTick()

  return {
    host,
    saveStart: externalSaveSnapshots.length,
  }
}

function requireButton(host: HTMLElement, selector: string, description: string): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(selector)
  if (!button) throw new Error('The public ' + description + ' button was not found.')
  return button
}

function requireCategoryButton(host: HTMLElement, category: 'novels' | 'images'): HTMLButtonElement {
  return requireButton(host, 'button[data-category="' + category + '"]', category + ' category')
}

function requireSettingsSlider(
  host: HTMLElement,
  titleHints: string[],
  currentValue: number,
  targetValue: number,
): HTMLInputElement {
  const matchingRows = Array.from(host.querySelectorAll<HTMLElement>('.setting-item'))
    .filter((row) => {
      const title = row.querySelector('.setting-title')?.textContent?.trim().toLocaleLowerCase() ?? ''
      const hasSlider = row.querySelector('input[type="range"]') !== null
      return hasSlider && titleHints.some((hint) => title.includes(hint.toLocaleLowerCase()))
    })

  if (matchingRows.length === 1) {
    const slider = matchingRows[0]?.querySelector<HTMLInputElement>('input[type="range"]')
    if (slider) return slider
  }

  const matchingInputs = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="range"]'))
    .filter((input) => {
      const minimum = Number(input.min || '0')
      const maximum = Number(input.max || '100')
      return input.value === String(currentValue) && minimum <= targetValue && targetValue <= maximum
    })
  if (matchingInputs.length !== 1) {
    throw new Error('The expected public settings slider was not uniquely found.')
  }
  const slider = matchingInputs[0]
  if (!slider) throw new Error('The expected public settings slider was not found.')
  return slider
}

function setSliderValue(slider: HTMLInputElement, value: number): void {
  slider.value = String(value)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
}

function requireSnapshot(index: number): SettingsSnapshot {
  const snapshot = externalSaveSnapshots[index]
  if (!snapshot) throw new Error('The external save boundary did not receive the expected snapshot.')
  return snapshot
}

function expectNoFlattenedNovelFields(snapshot: SettingsSnapshot): void {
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

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalWindowAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
  originalGlobalAlertDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'alert')
  originalWindowMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalGlobalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  originalLocale = getCurrentLanguage()
  originalStorage = captureStorage()
  originalRootAttributes = captureRootAttributes()
  originalRootStyle = document.documentElement.getAttribute('style')

  ownedHost = null
  ownedApp = null
  ownedDeferreds = []
  ownedUnhandledListeners = []
  externalSaveSnapshots = []
  externalReadCalls = 0
  nativeSaveCalls = 0
  feedbackEvents = []
  globalAlertMessages = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setLanguage('zh-CN')
  installMatchMedia()
  installElectronApi()
  appearanceManager.__resetForTest()
  installSaveManagerBoundaries()
  installFeedbackBoundaries()
  installGlobalAlertBoundary()
})

afterEach(async () => {
  try {
    ownedApp?.unmount()
  } finally {
    ownedApp = null
    ownedHost?.remove()
    ownedHost = null
    for (const deferred of ownedDeferreds) deferred.resolve(false)
    ownedDeferreds = []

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
          vi.unstubAllGlobals()
          appearanceManager.__resetForTest()
          setLanguage(originalLocale)
          restoreStorage(originalStorage)
          restoreRootAttributes(originalRootAttributes)
          restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor)
          restoreOwnDescriptor(window, 'alert', originalWindowAlertDescriptor)
          restoreOwnDescriptor(globalThis, 'alert', originalGlobalAlertDescriptor)
          restoreOwnDescriptor(window, 'matchMedia', originalWindowMatchMediaDescriptor)
          restoreOwnDescriptor(globalThis, 'matchMedia', originalGlobalMatchMediaDescriptor)
        }
      }
    }
  }
})

describe('真实立即保存按钮把保存结果交回保存所有者', () => {
  it('小说 callback pending 时不重载或报成功，返回 true 后不额外读取并反馈成功', async () => {
    const deferred = createDeferred()
    const saveSettings = vi.fn(() => deferred.promise)
    const host = await mountNovelSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length

    requireButton(host, '.novel-settings__test-button', 'novel test settings').click()
    await flushPromises()
    await nextTick()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectNoFeedback(feedbackStart)

    deferred.resolve(true)
    await flushPromises()
    await nextTick()

    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'success')
  })

  it('小说 callback 返回 false 时不重载、不直接保存或报成功，并走既有错误反馈', async () => {
    const saveSettings = vi.fn(async () => false)
    const host = await mountNovelSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length

    requireButton(host, '.novel-settings__test-button', 'novel test settings').click()
    await flushPromises()
    await nextTick()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'error')
  })

  it('小说 callback reject 时接住异常、不重载或直接保存，并且没有 unhandled rejection', async () => {
    const unhandledEvents = observeUnhandledRejections()
    const saveSettings = vi.fn(async () => {
      throw new Error('synthetic novel save rejection')
    })
    const host = await mountNovelSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length
    const globalAlertStart = globalAlertMessages.length

    requireButton(host, '.novel-settings__test-button', 'novel test settings').click()
    await flushPromises()
    await nextTick()
    await Promise.resolve()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'error')
    expect(globalAlertMessages.slice(globalAlertStart)).toEqual([
      '阅读设置保存失败: synthetic novel save rejection',
    ])
    expect(unhandledEvents).toEqual([])
  })

  it('图片 callback pending 时不重载或报成功，返回 true 后不额外读取并反馈成功', async () => {
    const deferred = createDeferred()
    const saveSettings = vi.fn(() => deferred.promise)
    const host = await mountImageSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length

    requireButton(host, '.image-settings__test-button', 'image test settings').click()
    await flushPromises()
    await nextTick()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectNoFeedback(feedbackStart)

    deferred.resolve(true)
    await flushPromises()
    await nextTick()

    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'success')
  })

  it('图片 callback 返回 false 时不重载、不直接保存或报成功，并走 AlertService 错误反馈', async () => {
    const saveSettings = vi.fn(async () => false)
    const host = await mountImageSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length

    requireButton(host, '.image-settings__test-button', 'image test settings').click()
    await flushPromises()
    await nextTick()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'error')
    expect(feedbackEvents.slice(feedbackStart)).toContainEqual({ service: 'alert', kind: 'error' })
  })

  it('图片 callback reject 时接住异常、不重载或直接保存，并且没有 unhandled rejection', async () => {
    const unhandledEvents = observeUnhandledRejections()
    const saveSettings = vi.fn(async () => {
      throw new Error('synthetic image save rejection')
    })
    const host = await mountImageSettings(saveSettings)
    const readStart = externalReadCalls
    const saveStart = externalSaveSnapshots.length
    const feedbackStart = feedbackEvents.length

    requireButton(host, '.image-settings__test-button', 'image test settings').click()
    await flushPromises()
    await nextTick()
    await Promise.resolve()

    expect(saveSettings).toHaveBeenCalledTimes(1)
    expect(externalReadCalls - readStart).toBe(0)
    expect(externalSaveSnapshots.slice(saveStart)).toEqual([])
    expect(nativeSaveCalls).toBe(0)
    expectSingleFeedback(feedbackStart, 'error')
    expect(feedbackEvents.slice(feedbackStart)).toContainEqual({ service: 'alert', kind: 'error' })
    expect(unhandledEvents).toEqual([])
  })

  it('设置页小说公开按钮经真实导航与字号输入提交规范化完整快照', async () => {
    const mounted = await mountSettingsView()
    const saveStart = mounted.saveStart

    requireCategoryButton(mounted.host, 'novels').click()
    await flushPromises()
    await nextTick()

    const fontSizeSlider = requireSettingsSlider(mounted.host, ['字体', '字号', 'font'], 18, 24)
    setSliderValue(fontSizeSlider, 24)
    await nextTick()

    requireButton(mounted.host, '.novel-settings__test-button', 'novel test settings').click()
    await flushPromises()
    await nextTick()

    expect(externalSaveSnapshots.slice(saveStart)).toHaveLength(1)
    const snapshot = requireSnapshot(saveStart)
    expect(snapshot).toMatchObject({
      ...UNRELATED_SETTINGS,
      novel: {
        listPageSize: 20,
        readerSettings: { fontSize: 24 },
      },
    })
    expectNoFlattenedNovelFields(snapshot)
    expect(nativeSaveCalls).toBe(0)
  })

  it('设置页图片公开按钮经真实导航与 JPEG 输入提交规范化完整快照', async () => {
    const mounted = await mountSettingsView()
    const saveStart = mounted.saveStart

    requireCategoryButton(mounted.host, 'images').click()
    await flushPromises()
    await nextTick()

    const jpegQualitySlider = requireSettingsSlider(mounted.host, ['jpeg', '质量', 'quality'], 80, 73)
    setSliderValue(jpegQualitySlider, 73)
    await nextTick()

    requireButton(mounted.host, '.image-settings__test-button', 'image test settings').click()
    await flushPromises()
    await nextTick()

    expect(externalSaveSnapshots.slice(saveStart)).toHaveLength(1)
    const snapshot = requireSnapshot(saveStart)
    expect(snapshot).toMatchObject({
      ...UNRELATED_SETTINGS,
      image: {
        ...UNRELATED_SETTINGS.image,
        jpegQuality: 73,
        enableThumbnails: false,
        hardwareAcceleration: false,
      },
      novel: { listPageSize: 20 },
    })
    expectNoFlattenedNovelFields(snapshot)
    expect(nativeSaveCalls).toBe(0)
  })
})

