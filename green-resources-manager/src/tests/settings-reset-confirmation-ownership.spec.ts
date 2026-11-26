import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

const ownedPageConfigFixture = vi.hoisted(() => {
  const metaConfigs = ['games', 'novels'].map((id, index) => ({
    config: {
      id,
      name: id,
      icon: '',
      description: '',
      settingsKey: id,
      defaultPageSize: 20,
      resourceTypes: [id === 'games' ? 'Game' : 'Novel'],
      displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
      sortOptions: [],
      emptyStateConfig: {
        icon: '',
        title: '',
        description: '',
        buttonText: '',
        buttonAction: '',
      },
      toolbarConfig: { items: [] },
      dialogConfig: {
        addTitle: '',
        editTitle: '',
        addButtonText: '',
        editButtonText: '',
      },
      filterConfig: [],
    },
    order: index + 1,
    isHidden: false,
    isDefault: true,
  }))
  const getConfig = (id: string) => metaConfigs.find((meta) => meta.config.id === id)?.config
  const loader = {
    ready: vi.fn(async () => undefined),
    getPageConfig: vi.fn((id: string) => getConfig(id)),
    getAllPageConfigs: vi.fn(() => metaConfigs),
    getVisiblePageConfigs: vi.fn(() => metaConfigs),
    getDefaultPageConfigs: vi.fn(() => metaConfigs),
    getFileNameByPageId: vi.fn((id: string) => getConfig(id) ? `${id}.json` : null),
    hasPage: vi.fn((id: string) => Boolean(getConfig(id))),
    savePageOrder: vi.fn(async () => true),
  }

  return { metaConfigs, loader }
})

vi.mock('../configs/pages/PageConfigLoader', () => {
  class OwnedPageConfigLoader {
    static getInstance() {
      return ownedPageConfigFixture.loader
    }
  }

  return {
    pageConfigLoader: ownedPageConfigFixture.loader,
    default: ownedPageConfigFixture.loader,
    PageConfigLoader: OwnedPageConfigLoader,
    getPageConfigById: (id: string) => ownedPageConfigFixture.metaConfigs.find((meta) => meta.config.id === id),
    getVisiblePageConfigs: () => ownedPageConfigFixture.loader.getVisiblePageConfigs(),
    getAllPageConfigs: () => ownedPageConfigFixture.loader.getAllPageConfigs(),
  }
})

import FunSlider from '../fun-ui/basic/Slider/FunSlider.vue'
import FunSwitch from '../fun-ui/basic/Switch/FunSwitch.vue'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import appearanceManager from '../composables/useAppearance'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import { DEFAULT_APPEARANCE } from '../models/appearance'
import SettingsView from '../pages/SettingsView.vue'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService'
import saveManager from '../utils/SaveManager'
import { onRendererEvent } from '../services/rendererEventBus'

const OWNED_BACKGROUND_PATH = 'memory://settings-reset/owned-background'
const THEME_STORAGE_KEY = 'butter-manager-theme'
const LANGUAGE_STORAGE_KEY = 'app-language'

type AppearanceSnapshot = {
  appearance: ReturnType<typeof appearanceManager.getAppearance>
  knownThemeIds: string[]
  resolvedTheme: ReturnType<typeof appearanceManager.getResolvedTheme>
}

type AttributeSnapshot = Array<[string, string]>

let wrapper: VueWrapper | undefined
let router: Router | undefined
let electronApi: ReturnType<typeof createElectronApiMock> | undefined
let confirmSpy: any
let saveSettingsSpy: any
let savedSettings: Array<Record<string, any>> = []
let ownWindowListeners: Array<{ type: string; listener: EventListener }> = []
let ownRendererEventUnsubscribers: Array<() => void> = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalMatchMediaDescriptor: PropertyDescriptor | undefined
let originalAttributes: AttributeSnapshot = []
let originalAppearance: AppearanceSnapshot | undefined
let originalLanguage = 'zh-CN'
let originalLanguageStorage: string | null = null
let originalThemeStorage: string | null = null
let fakeTimersInstalled = false

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createInitialSettings(): Record<string, any> {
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
    customAppTitle: 'owned before reset',
    customAppSubtitle: 'in-memory fixture',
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
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: createInitialSettings() })),
    sqliteSaveSettings: vi.fn(async () => ({ ok: true })),
    themePackagesList: vi.fn(async () => ({ ok: true, themes: [] as unknown[] })),
    getAppVersion: vi.fn(async () => '0.0.0'),
    platform: 'test',
  }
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

  // Restore the manager's exposed resolved theme while returning its appearance to null.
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
  ownWindowListeners.push({ type, listener })
  return events
}

function listenForAppearanceEvent(): unknown[] {
  const events: unknown[] = []
  ownRendererEventUnsubscribers.push(onRendererEvent('appearance-changed', detail => events.push(detail)))
  return events
}

function resetButton(): any {
  if (!wrapper) throw new Error('SettingsView is not mounted')

  const generalSettings = wrapper.findComponent(GeneralSettings)
  expect(generalSettings.exists()).toBe(true)

  const label = String(i18n.global.t('settings.general.resetButton'))
  const button = generalSettings
    .findAll('button')
    .find((candidate) => candidate.text().trim() === label)

  expect(button, 'real GeneralSettings reset button should be rendered').toBeDefined()
  return button!
}

beforeEach(async () => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  originalAttributes = snapshotRootAttributes()
  originalAppearance = captureAppearanceSnapshot()
  originalLanguage = getCurrentLanguage()
  originalLanguageStorage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  originalThemeStorage = window.localStorage.getItem(THEME_STORAGE_KEY)
  ownWindowListeners = []
  ownRendererEventUnsubscribers = []
  savedSettings = []
  wrapper = undefined
  router = undefined

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fakeTimersInstalled = true

  electronApi = createElectronApiMock()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: originalElectronApiDescriptor?.enumerable ?? true,
    writable: true,
    value: electronApi,
  })

  const loadSettingsSpy = vi.spyOn(saveManager, 'loadSettings')
    .mockImplementation(async () => createInitialSettings())
  const ownedSaveSettingsSpy = vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (settings: any) => {
    savedSettings.push(clone(settings))
    return true
  })
  const setDataDirectorySpy = vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  const initializeSpy = vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  const ownedConfirmSpy = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
  confirmSpy = ownedConfirmSpy
  const notifySuccessSpy = vi.spyOn(notify, 'success').mockImplementation(() => undefined)
  const notifyErrorSpy = vi.spyOn(notify, 'error').mockImplementation(() => undefined)
  const notifyAutoSaveSpy = vi.spyOn(notify, 'autoSaveSettings').mockImplementation(() => undefined)

  const ownedRouter = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  router = ownedRouter
  await ownedRouter.push({ name: 'home' })
  await ownedRouter.isReady()

  const ownedWrapper = mount(SettingsView, {
    global: {
      plugins: [ownedRouter, i18n as any],
      components: { 'fun-switch': FunSwitch, 'fun-slider': FunSlider },
    },
  })
  wrapper = ownedWrapper
  await flushPromises()
  await nextTick()
  await vi.runOnlyPendingTimersAsync()
  await flushPromises()
  await nextTick()

  // Initialization may migrate and save the in-memory settings fixture; action assertions start here.
  loadSettingsSpy.mockClear()
  ownedSaveSettingsSpy.mockClear()
  setDataDirectorySpy.mockClear()
  initializeSpy.mockClear()
  ownedConfirmSpy.mockClear()
  notifySuccessSpy.mockClear()
  notifyErrorSpy.mockClear()
  notifyAutoSaveSpy.mockClear()
  saveSettingsSpy = ownedSaveSettingsSpy
  savedSettings.length = 0
  const ownedElectronApi = electronApi!
  ownedElectronApi.sqliteGetSettings.mockClear()
  ownedElectronApi.sqliteSaveSettings.mockClear()
  ownedElectronApi.themePackagesList.mockClear()
  ownedElectronApi.getAppVersion.mockClear()
})

afterEach(async () => {
  let pendingTimersAfterUnmount: number | null = null
  try {
    wrapper?.unmount()
    await flushPromises()
    if (fakeTimersInstalled) pendingTimersAfterUnmount = vi.getTimerCount()
  } finally {
    for (const { type, listener } of ownWindowListeners.splice(0)) {
      window.removeEventListener(type, listener)
    }
    for (const unsubscribe of ownRendererEventUnsubscribers.splice(0)) unsubscribe()

    try {
      if (originalAppearance) restoreAppearanceSnapshot(originalAppearance)
    } finally {
      if (getCurrentLanguage() !== originalLanguage) setLanguage(originalLanguage)
      restoreStorageItem(LANGUAGE_STORAGE_KEY, originalLanguageStorage)
      restoreStorageItem(THEME_STORAGE_KEY, originalThemeStorage)
      restoreRootAttributes(originalAttributes)
      restoreWindowProperty(window, 'electronAPI', originalElectronApiDescriptor)
      restoreWindowProperty(window, 'matchMedia', originalMatchMediaDescriptor)
      vi.restoreAllMocks()
      if (fakeTimersInstalled) vi.useRealTimers()
      fakeTimersInstalled = false
      wrapper = undefined
      router = undefined
      electronApi = undefined
    }
  }

  if (pendingTimersAfterUnmount !== null) expect(pendingTimersAfterUnmount).toBe(0)
})

describe('设置重置确认所有权', () => {
  it('requests exactly one confirmation for the real GeneralSettings reset button', async () => {
    confirmSpy?.mockResolvedValue(true)

    await resetButton().trigger('click')
    await flushPromises()
    await nextTick()

    expect(confirmSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the approved reset defaults and appearance save contract', async () => {
    const appearanceEvents = listenForAppearanceEvent()
    const backgroundEvents = listenForWindowEvent('background-image-changed')
    confirmSpy?.mockResolvedValue(true)

    await resetButton().trigger('click')
    await flushPromises()
    await nextTick()

    const settings = (wrapper!.vm as any).settings
    expect(settings.theme).toBe('auto')
    expect(settings.backgroundImagePath).toBe('')
    expect(settings.appearance).toEqual(clone(DEFAULT_APPEARANCE))
    expect(settings.autoStart).toBe(false)
    expect(settings.minimizeToTray).toBe(true)
    expect(settings.customAppTitle).toBe('')
    expect(appearanceManager.getAppearance()).toEqual(clone(DEFAULT_APPEARANCE))
    expect(appearanceEvents.length).toBeGreaterThan(0)
    expect(backgroundEvents.some((event) => {
      const detail = (event as CustomEvent<{ path?: string; source?: string }>).detail
      return detail?.path === '' && detail?.source === 'none'
    })).toBe(true)

    expect(saveSettingsSpy).toHaveBeenCalled()
    const lastSave = savedSettings[savedSettings.length - 1]
    expect(lastSave.appearance).toEqual(clone(DEFAULT_APPEARANCE))
    expect(lastSave.theme).toBe('auto')
    expect(lastSave.backgroundImagePath).toBe('')
  })

  it('leaves settings, persistence, and broadcasts unchanged when reset is cancelled', async () => {
    const settingsBefore = clone((wrapper!.vm as any).settings)
    const appearanceBefore = appearanceManager.getAppearance()
    const attributesBefore = snapshotRootAttributes()
    const appearanceEvents = listenForAppearanceEvent()
    const backgroundEvents = listenForWindowEvent('background-image-changed')
    confirmSpy?.mockResolvedValue(false)

    await resetButton().trigger('click')
    await flushPromises()
    await nextTick()

    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect((wrapper!.vm as any).settings).toEqual(settingsBefore)
    expect(appearanceManager.getAppearance()).toEqual(appearanceBefore)
    expect(snapshotRootAttributes()).toEqual(attributesBefore)
    expect(saveSettingsSpy).not.toHaveBeenCalled()
    expect(appearanceEvents).toHaveLength(0)
    expect(backgroundEvents).toHaveLength(0)
  })

  it('requests a fresh single confirmation for each of two separate button clicks', async () => {
    confirmSpy?.mockResolvedValue(true)

    await resetButton().trigger('click')
    await flushPromises()
    const firstOperationConfirmations = confirmSpy!.mock.calls.length

    confirmSpy!.mockClear()
    await resetButton().trigger('click')
    await flushPromises()
    const secondOperationConfirmations = confirmSpy!.mock.calls.length

    expect([firstOperationConfirmations, secondOperationConfirmations]).toEqual([1, 1])
    expect(saveSettingsSpy).toHaveBeenCalledTimes(2)
    expect((wrapper!.vm as any).settings.appearance).toEqual(clone(DEFAULT_APPEARANCE))
  })
})
