import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import FunSlider from '../../fun-ui/basic/Slider/FunSlider.vue'
import FunSwitch from '../../fun-ui/basic/Switch/FunSwitch.vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import appearanceManager from '../../composables/useAppearance'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import { DEFAULT_APPEARANCE } from '../../models/appearance'
import SettingsView from '../../pages/SettingsView.vue'
import confirmService from '../../utils/ConfirmService'
import notificationService from '../../utils/NotificationService'
import saveManager from '../../utils/SaveManager'
import { onRendererEvent } from '../../services/rendererEventBus'

type SettingsSnapshot = Record<string, unknown>
type FeedbackMethod = 'success' | 'error' | 'warning' | 'info' | 'toast' | 'autoSaveSettings'

interface BooleanDeferred {
  promise: Promise<boolean>
  resolve(value: boolean): void
  release(): void
}

interface FeedbackCall {
  method: FeedbackMethod
  args: unknown[]
}

interface MountedSettingsView {
  host: HTMLDivElement
  router: Router
  wrapper: VueWrapper
  mounted: boolean
}

interface OwnedWindowListener {
  type: string
  listener: EventListener
}

interface AppearanceSnapshot {
  appearance: ReturnType<typeof appearanceManager.getAppearance>
  knownThemeIds: string[]
  resolvedTheme: ReturnType<typeof appearanceManager.getResolvedTheme>
}

type AttributeSnapshot = Array<[string, string]>

const OWNED_BACKGROUND_PATH = 'memory://settings-reset-unmount/owned-background'
const THEME_STORAGE_KEY = 'butter-manager-theme'
const LANGUAGE_STORAGE_KEY = 'app-language'

let mountedViews: MountedSettingsView[] = []
let ownedDeferreds: BooleanDeferred[] = []
let ownedWindowListeners: OwnedWindowListener[] = []
let ownedRendererEventUnsubscribers: Array<() => void> = []
let settingsFixtureForLoad: SettingsSnapshot = {}
let saveSnapshots: SettingsSnapshot[] = []
let settingsSavedEvents: SettingsSnapshot[] = []
let feedbackCalls: FeedbackCall[] = []
let confirmationResponses: Array<() => Promise<boolean>> = []
let saveResponses: Array<() => Promise<boolean>> = []
let confirmationCallCount = 0
let autoStartRequests: boolean[] = []
let appearanceEvents: unknown[] = []
let backgroundEvents: Event[] = []
let electronApi: ReturnType<typeof createElectronApiMock> | undefined
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalRootAttributes: AttributeSnapshot = []
let originalAppearance: AppearanceSnapshot | undefined
let originalLanguage: ReturnType<typeof getCurrentLanguage> = getCurrentLanguage()
let originalLanguageStorage: string | null = null
let originalThemeStorage: string | null = null
let fakeTimersInstalled = false
let vueRendererInitializedForTests = false

function clone<T>(value: T): T {
  return structuredClone(value)
}

function createInitialSettings(owner: string): SettingsSnapshot {
  const appearance = {
    ...clone(DEFAULT_APPEARANCE),
    themeId: 'dark',
    background: {
      ...clone(DEFAULT_APPEARANCE.background),
      source: 'user' as const,
      path: OWNED_BACKGROUND_PATH,
      enabled: true,
    },
  }

  return {
    theme: 'dark',
    appearance,
    backgroundImagePath: OWNED_BACKGROUND_PATH,
    autoStart: true,
    minimizeToTray: false,
    customAppTitle: owner + ' synthetic title',
    customAppSubtitle: owner + ' synthetic subtitle',
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: true,
    autoBackupInterval: 30,
    maxBackupCount: 8,
    recommendations: { enabled: true },
  }
}

function createElectronApiMock() {
  return {
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: createInitialSettings('native-boundary') })),
    sqliteSaveSettings: vi.fn(async () => ({ ok: true })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] as unknown[] })),
    getAppVersion: vi.fn(async () => '0.0.0'),
    setAutoStart: vi.fn(async (enabled: boolean) => {
      autoStartRequests.push(enabled)
      return { success: true, enabled }
    }),
    showNotification: vi.fn(() => undefined),
    platform: 'test',
  }
}

function createBooleanDeferred(defaultValue: boolean): BooleanDeferred {
  let resolvePromise!: (value: boolean) => void
  let settled = false
  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve
  })
  const settle = (value: boolean) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const deferred: BooleanDeferred = {
    promise,
    resolve: settle,
    release: () => settle(defaultValue),
  }
  ownedDeferreds.push(deferred)
  return deferred
}

function snapshotRootAttributes(): AttributeSnapshot {
  return Array.from(document.documentElement.attributes, (attribute) => [
    attribute.name,
    attribute.value,
  ] as [string, string])
}

function restoreRootAttributes(snapshot: AttributeSnapshot): void {
  const root = document.documentElement
  const savedNames = new Set(snapshot.map(([name]) => name))

  for (const attribute of Array.from(root.attributes)) {
    if (!savedNames.has(attribute.name)) root.removeAttribute(attribute.name)
  }
  for (const [name, value] of snapshot) root.setAttribute(name, value)
}

function restoreWindowProperty(
  target: Window,
  property: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) Object.defineProperty(target, property, descriptor)
  else Reflect.deleteProperty(target, property)
}

function restoreStorageItem(key: string, value: string | null): void {
  if (value === null) window.localStorage.removeItem(key)
  else window.localStorage.setItem(key, value)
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
      }),
    })
    appearanceManager.applyAppearance({ ...clone(DEFAULT_APPEARANCE), themeId: 'auto' })
  } finally {
    appearanceManager.__resetForTest()
    appearanceManager.setKnownThemeIds(snapshot.knownThemeIds)
    restoreWindowProperty(window, 'matchMedia', matchMediaDescriptor)
  }
}

function listenForWindowEvent(type: string): Event[] {
  const events: Event[] = []
  const listener: EventListener = (event) => events.push(event)
  window.addEventListener(type, listener)
  ownedWindowListeners.push({ type, listener })
  return events
}

function observeAppearanceEvents(): void {
  appearanceEvents = []
  ownedRendererEventUnsubscribers.push(onRendererEvent('appearance-changed', detail => appearanceEvents.push(detail)))
  backgroundEvents = listenForWindowEvent('background-image-changed')
}

function clearAppearanceEvents(): void {
  appearanceEvents.length = 0
  backgroundEvents.length = 0
}

function clearSideEffectHistory(): void {
  saveSnapshots.length = 0
  settingsSavedEvents.length = 0
  feedbackCalls.length = 0
  autoStartRequests.length = 0
  clearAppearanceEvents()
  vi.mocked(appearanceManager.applyAppearance).mockClear()
  vi.mocked(appearanceManager.applyBackground).mockClear()
}

function queueConfirmation(response: () => Promise<boolean>): void {
  confirmationResponses.push(response)
}

function queueSave(response: () => Promise<boolean>): void {
  saveResponses.push(response)
}

async function mountSettingsView(owner: string): Promise<MountedSettingsView> {
  await settleVueRendererInitialization(owner)
  settingsFixtureForLoad = createInitialSettings(owner)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  await router.isReady()

  const host = document.createElement('div')
  host.dataset.testOwner = 'settings-reset-unmount-' + owner
  document.body.appendChild(host)
  const wrapper = mount(SettingsView, {
    attachTo: host,
    attrs: {
      onSettingsSaved: (snapshot: SettingsSnapshot) => settingsSavedEvents.push(clone(snapshot)),
    },
    global: {
      plugins: [router, i18n],
      components: { 'fun-switch': FunSwitch, 'fun-slider': FunSlider },
    },
  })
  const mounted: MountedSettingsView = { host, router, wrapper, mounted: true }
  mountedViews.push(mounted)
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
  return mounted
}

async function settleVueRendererInitialization(owner: string): Promise<void> {
  if (vueRendererInitializedForTests) return

  expect(vi.getTimerCount(), owner + ' should start without pending timers').toBe(0)

  // Vue runtime-core 3.5.27 schedules one 3-second DevTools probe on its first
  // renderer in happy-dom. Settle that process-level timer before product mounts.
  const rendererProbe = mount({ render: () => null })
  rendererProbe.unmount()

  const rendererProbeTimerCount = vi.getTimerCount()
  if (rendererProbeTimerCount === 1) {
    await vi.advanceTimersByTimeAsync(3000)
  } else {
    expect(rendererProbeTimerCount, 'renderer initialization may own at most one known timer').toBe(0)
  }

  await flushPromises()
  await nextTick()
  expect(vi.getTimerCount(), 'renderer initialization timer should be settled before SettingsView mounts').toBe(0)
  vueRendererInitializedForTests = true
}

function unmountSettingsView(view: MountedSettingsView): void {
  if (!view.mounted) return
  view.wrapper.unmount()
  view.host.remove()
  view.mounted = false
  mountedViews = mountedViews.filter((candidate) => candidate !== view)
}

function generalSettings(view: MountedSettingsView) {
  const general = view.wrapper.findComponent(GeneralSettings)
  expect(general.exists(), 'the real GeneralSettings component should be mounted').toBe(true)
  return general
}

function requireResetButton(view: MountedSettingsView) {
  const general = generalSettings(view)
  const label = String(i18n.global.t('settings.general.resetButton'))
  const button = general.findAll('button').find((candidate) => candidate.text().trim() === label)
  expect(button, 'the real GeneralSettings reset button should be rendered').toBeDefined()
  return button!
}

function requireGeneralRow(view: MountedSettingsView, titleKey: string) {
  const general = generalSettings(view)
  const title = String(i18n.global.t(titleKey))
  const row = general.findAll('.setting-item').find((candidate) => {
    const titleElement = candidate.find('.setting-title')
    return titleElement.exists() && titleElement.text().trim() === title
  })
  if (!row) throw new Error('The expected public GeneralSettings row was not found: ' + title)
  return row
}

function readTheme(view: MountedSettingsView): string {
  const select = requireGeneralRow(view, 'settings.theme.title').find('select')
  if (!select.exists() || !(select.element instanceof HTMLSelectElement)) {
    throw new Error('The public theme select was not found.')
  }
  return select.element.value
}

function readAutoStart(view: MountedSettingsView): boolean {
  const input = requireGeneralRow(view, 'settings.autoStart.title').find('input[type="checkbox"]')
  if (!input.exists() || !(input.element instanceof HTMLInputElement)) {
    throw new Error('The public auto-start switch was not found.')
  }
  return input.element.checked
}

async function setAutoStart(view: MountedSettingsView, enabled: boolean): Promise<void> {
  const input = requireGeneralRow(view, 'settings.autoStart.title').find('input[type="checkbox"]')
  if (!input.exists()) throw new Error('The public auto-start switch was not found.')
  await input.setValue(enabled)
  await flushPromises()
  await nextTick()
}

function readPublicGeneralState(view: MountedSettingsView) {
  return { theme: readTheme(view), autoStart: readAutoStart(view) }
}

function expectResetSnapshot(snapshot: SettingsSnapshot | undefined): void {
  expect(snapshot).toBeDefined()
  expect(snapshot).toMatchObject({
    theme: 'auto',
    appearance: clone(DEFAULT_APPEARANCE),
    backgroundImagePath: '',
    autoStart: false,
    minimizeToTray: true,
    customAppTitle: '',
    customAppSubtitle: '',
  })
}

function installMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    enumerable: originalMatchMediaDescriptor?.enumerable ?? false,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: false,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    }),
  })
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalRootAttributes = snapshotRootAttributes()
  originalAppearance = captureAppearanceSnapshot()
  originalLanguage = getCurrentLanguage()
  originalLanguageStorage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  originalThemeStorage = window.localStorage.getItem(THEME_STORAGE_KEY)

  mountedViews = []
  ownedDeferreds = []
  ownedWindowListeners = []
  ownedRendererEventUnsubscribers = []
  saveSnapshots = []
  settingsSavedEvents = []
  feedbackCalls = []
  confirmationResponses = []
  saveResponses = []
  confirmationCallCount = 0
  autoStartRequests = []
  appearanceEvents = []
  backgroundEvents = []

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fakeTimersInstalled = true
  setLanguage('zh-CN')
  installMatchMedia()

  electronApi = createElectronApiMock()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: originalElectronApiDescriptor?.enumerable ?? true,
    writable: true,
    value: electronApi,
  })

  appearanceManager.__resetForTest()
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    source: 'stored',
    settings: clone(settingsFixtureForLoad),
  } as any))
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => clone(settingsFixtureForLoad))
  const recordSave = async (settings: Record<string, unknown>): Promise<boolean> => {
    saveSnapshots.push(clone(settings))
    const response = saveResponses.shift()
    return response ? response() : true
  }
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(recordSave)
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation(recordSave)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)

  vi.spyOn(confirmService, 'confirm').mockImplementation(() => {
    confirmationCallCount += 1
    const response = confirmationResponses.shift()
    return response ? response() : Promise.resolve(false)
  })

  vi.spyOn(notificationService, 'success').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'success', args })
  })
  vi.spyOn(notificationService, 'error').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'error', args })
  })
  vi.spyOn(notificationService, 'warning').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'warning', args })
  })
  vi.spyOn(notificationService, 'info').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'info', args })
  })
  vi.spyOn(notificationService, 'toast').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'toast', args })
  })
  vi.spyOn(notificationService, 'autoSaveSettings').mockImplementation((...args) => {
    feedbackCalls.push({ method: 'autoSaveSettings', args })
  })

  // These spies deliberately call through to the real singleton and real DOM effects.
  vi.spyOn(appearanceManager, 'applyAppearance')
  vi.spyOn(appearanceManager, 'applyBackground')
})

afterEach(async () => {
  let pendingTimersAfterUnmount: number | null = null
  try {
    for (const view of [...mountedViews].reverse()) unmountSettingsView(view)
    for (const deferred of ownedDeferreds) deferred.release()
    await flushPromises()
    await nextTick()
    await flushPromises()
    if (fakeTimersInstalled) pendingTimersAfterUnmount = vi.getTimerCount()
  } finally {
    for (const { type, listener } of ownedWindowListeners.splice(0)) {
      window.removeEventListener(type, listener)
    }
    for (const unsubscribe of ownedRendererEventUnsubscribers.splice(0)) unsubscribe()

    try {
      vi.restoreAllMocks()
      if (originalAppearance) restoreAppearanceSnapshot(originalAppearance)
    } finally {
      if (getCurrentLanguage() !== originalLanguage) setLanguage(originalLanguage)
      restoreStorageItem(LANGUAGE_STORAGE_KEY, originalLanguageStorage)
      restoreStorageItem(THEME_STORAGE_KEY, originalThemeStorage)
      restoreRootAttributes(originalRootAttributes)
      restoreWindowProperty(window, 'electronAPI', originalElectronApiDescriptor)
      restoreWindowProperty(window, 'matchMedia', originalMatchMediaDescriptor)
      if (fakeTimersInstalled) vi.useRealTimers()
      fakeTimersInstalled = false
      mountedViews = []
      ownedDeferreds = []
      electronApi = undefined
    }
  }

  if (pendingTimersAfterUnmount !== null) expect(pendingTimersAfterUnmount).toBe(0)
})

describe('设置重置确认与真实卸载边界', () => {
  it('经真实 General 重置按钮等待确认和保存，并只在规范默认快照成功后反馈', async () => {
    const view = await mountSettingsView('live')
    expect(vi.getTimerCount()).toBe(0)
    observeAppearanceEvents()
    clearSideEffectHistory()

    const confirmation = createBooleanDeferred(false)
    const save = createBooleanDeferred(false)
    queueConfirmation(() => confirmation.promise)
    queueSave(() => save.promise)

    await requireResetButton(view).trigger('click')
    await flushPromises()
    await nextTick()

    expect(confirmationCallCount).toBe(1)
    expect(saveSnapshots).toHaveLength(0)
    expect(appearanceManager.applyAppearance).not.toHaveBeenCalled()
    expect(appearanceManager.applyBackground).not.toHaveBeenCalled()

    confirmation.resolve(true)
    await flushPromises()
    await nextTick()

    expect(saveSnapshots).toHaveLength(1)
    expectResetSnapshot(saveSnapshots[0])
    expect(readPublicGeneralState(view)).toEqual({ theme: 'auto', autoStart: false })
    expect(vi.mocked(appearanceManager.applyAppearance).mock.calls).toHaveLength(1)
    expect(vi.mocked(appearanceManager.applyAppearance).mock.calls[0]?.[0]).toEqual(DEFAULT_APPEARANCE)
    expect(vi.mocked(appearanceManager.applyBackground).mock.calls).toEqual([['none', '']])
    expect(appearanceEvents).toHaveLength(1)
    expect(backgroundEvents).toHaveLength(1)
    expect(settingsSavedEvents).toHaveLength(0)
    expect(feedbackCalls).toHaveLength(0)

    save.resolve(true)
    await flushPromises()
    await nextTick()

    expect(saveSnapshots).toHaveLength(1)
    expect(settingsSavedEvents).toHaveLength(1)
    expect(settingsSavedEvents[0]).toMatchObject({
      theme: 'auto',
      appearance: clone(DEFAULT_APPEARANCE),
      backgroundImagePath: '',
    })
    expect(feedbackCalls).toContainEqual({ method: 'autoSaveSettings', args: [true] })
    expect(feedbackCalls).toContainEqual({
      method: 'success',
      args: ['设置已重置', '所有设置已恢复为默认值'],
    })
  })

  it('确认取消或拒绝时保留公开表单且不写默认值、应用外观或发重置反馈', async () => {
    const view = await mountSettingsView('cancel')
    observeAppearanceEvents()
    const publicStateBefore = readPublicGeneralState(view)
    const appearanceBefore = appearanceManager.getAppearance()
    clearSideEffectHistory()

    queueConfirmation(() => Promise.resolve(false))
    await requireResetButton(view).trigger('click')
    await flushPromises()
    await nextTick()

    expect(confirmationCallCount).toBe(1)
    expect(readPublicGeneralState(view)).toEqual(publicStateBefore)
    expect(appearanceManager.getAppearance()).toEqual(appearanceBefore)
    expect(saveSnapshots).toHaveLength(0)
    expect(appearanceManager.applyAppearance).not.toHaveBeenCalled()
    expect(appearanceManager.applyBackground).not.toHaveBeenCalled()
    expect(appearanceEvents).toHaveLength(0)
    expect(backgroundEvents).toHaveLength(0)
    expect(settingsSavedEvents).toHaveLength(0)
    expect(feedbackCalls).toHaveLength(0)

    queueConfirmation(() => Promise.reject(new Error('synthetic confirm rejection')))
    await requireResetButton(view).trigger('click')
    await flushPromises()
    await nextTick()

    expect(confirmationCallCount).toBe(2)
    expect(readPublicGeneralState(view)).toEqual(publicStateBefore)
    expect(appearanceManager.getAppearance()).toEqual(appearanceBefore)
    expect(saveSnapshots).toHaveLength(0)
    expect(appearanceManager.applyAppearance).not.toHaveBeenCalled()
    expect(appearanceManager.applyBackground).not.toHaveBeenCalled()
    expect(appearanceEvents).toHaveLength(0)
    expect(backgroundEvents).toHaveLength(0)
    expect(settingsSavedEvents).toHaveLength(0)
    expect(feedbackCalls).toHaveLength(0)
  })

  it('late true confirmation after A unmount does not save or apply/reset B appearance or feedback', async () => {
    const viewA = await mountSettingsView('A-confirm')
    const confirmationA = createBooleanDeferred(false)
    observeAppearanceEvents()
    clearSideEffectHistory()
    queueConfirmation(() => confirmationA.promise)

    await requireResetButton(viewA).trigger('click')
    await flushPromises()

    expect(confirmationCallCount).toBe(1)
    expect(saveSnapshots).toHaveLength(0)
    expect(appearanceManager.applyAppearance).not.toHaveBeenCalled()
    expect(appearanceManager.applyBackground).not.toHaveBeenCalled()

    unmountSettingsView(viewA)
    const viewB = await mountSettingsView('B-confirm-control')
    expect(readPublicGeneralState(viewB)).toEqual({ theme: 'dark', autoStart: true })
    await requireResetButton(viewB).trigger('click')
    await flushPromises()
    await nextTick()
    expect(confirmationCallCount).toBe(2)
    expect(readPublicGeneralState(viewB)).toEqual({ theme: 'dark', autoStart: true })

    const publicStateB = readPublicGeneralState(viewB)
    const appearanceB = appearanceManager.getAppearance()
    clearSideEffectHistory()
    confirmationA.resolve(true)
    await flushPromises()
    await nextTick()
    await flushPromises()

    expect(confirmationCallCount).toBe(2)
    expect(saveSnapshots).toHaveLength(0)
    expect(appearanceManager.applyAppearance).not.toHaveBeenCalled()
    expect(appearanceManager.applyBackground).not.toHaveBeenCalled()
    expect(appearanceEvents).toHaveLength(0)
    expect(backgroundEvents).toHaveLength(0)
    expect(settingsSavedEvents).toHaveLength(0)
    expect(feedbackCalls).toHaveLength(0)
    expect(readPublicGeneralState(viewB)).toEqual(publicStateB)
    expect(appearanceManager.getAppearance()).toEqual(appearanceB)
  })

  it('late successful reset save after A unmount cannot send A feedback or affect live B', async () => {
    const viewA = await mountSettingsView('A-save')
    clearSideEffectHistory()
    const saveA = createBooleanDeferred(false)
    queueConfirmation(() => Promise.resolve(true))
    queueSave(() => saveA.promise)

    await requireResetButton(viewA).trigger('click')
    await flushPromises()
    await nextTick()

    const aSaveStart = 0
    expect(confirmationCallCount).toBe(1)
    expect(saveSnapshots.slice(aSaveStart)).toHaveLength(1)
    expectResetSnapshot(saveSnapshots[aSaveStart])
    expect(feedbackCalls).toHaveLength(0)
    expect(settingsSavedEvents).toHaveLength(0)

    unmountSettingsView(viewA)
    const viewB = await mountSettingsView('B-live-control')
    observeAppearanceEvents()
    const publicStateBefore = readPublicGeneralState(viewB)
    expect(publicStateBefore).toEqual({ theme: 'dark', autoStart: true })
    expect(vi.getTimerCount()).toBe(0)

    await setAutoStart(viewB, false)
    expect(autoStartRequests).toEqual([false])
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    await nextTick()

    const bSave = saveSnapshots.find((snapshot) => snapshot.theme === 'dark' && snapshot.autoStart === false)
    expect(bSave).toMatchObject({ theme: 'dark', autoStart: false, customAppTitle: 'B-live-control synthetic title' })
    expect(readPublicGeneralState(viewB)).toEqual({ theme: 'dark', autoStart: false })
    expect(settingsSavedEvents.some((snapshot) => snapshot.theme === 'dark' && snapshot.autoStart === false)).toBe(true)
    expect(feedbackCalls).toContainEqual({ method: 'autoSaveSettings', args: [true] })

    const savesBeforeResolve = saveSnapshots.length
    const savedEventsBeforeResolve = settingsSavedEvents.length
    const feedbackBeforeResolve = feedbackCalls.length
    const appearanceCallsBeforeResolve = vi.mocked(appearanceManager.applyAppearance).mock.calls.length
    const backgroundCallsBeforeResolve = vi.mocked(appearanceManager.applyBackground).mock.calls.length
    const appearanceEventsBeforeResolve = appearanceEvents.length
    const backgroundEventsBeforeResolve = backgroundEvents.length
    const appearanceBeforeResolve = appearanceManager.getAppearance()
    const publicStateBeforeResolve = readPublicGeneralState(viewB)

    saveA.resolve(true)
    await flushPromises()
    await nextTick()
    await flushPromises()

    expect(saveSnapshots).toHaveLength(savesBeforeResolve)
    expect(settingsSavedEvents).toHaveLength(savedEventsBeforeResolve)
    expect(feedbackCalls).toHaveLength(feedbackBeforeResolve)
    expect(vi.mocked(appearanceManager.applyAppearance).mock.calls).toHaveLength(appearanceCallsBeforeResolve)
    expect(vi.mocked(appearanceManager.applyBackground).mock.calls).toHaveLength(backgroundCallsBeforeResolve)
    expect(appearanceEvents).toHaveLength(appearanceEventsBeforeResolve)
    expect(backgroundEvents).toHaveLength(backgroundEventsBeforeResolve)
    expect(appearanceManager.getAppearance()).toEqual(appearanceBeforeResolve)
    expect(readPublicGeneralState(viewB)).toEqual(publicStateBeforeResolve)
  })
})
