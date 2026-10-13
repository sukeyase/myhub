import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import notify from '../utils/NotificationService'
import confirmService from '../utils/ConfirmService'
import saveManager from '../utils/SaveManager'
import appearanceManager from '../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../models/appearance'

// Vitest hoists this memory-only boundary before the dynamic SettingsView import.
vi.mock('../configs/pages/PageConfigLoader', () => {
  const memoryPageConfigLoader = {
    ready: async () => undefined,
    getAllPageConfigs: () => [],
    getVisiblePageConfigs: () => [],
    getDefaultPageConfigs: () => [],
    getPageConfig: () => undefined,
    hasPage: () => false,
    getFileNameByPageId: () => null,
    savePageOrder: async () => false,
  }
  return { pageConfigLoader: memoryPageConfigLoader }
})

type OwnedSaveGate = {
  promise: Promise<boolean>
  resolve: (value: boolean) => void
}

const ownedWrappers = new Set<{ unmount: () => void }>()
const ownedSaveGates = new Set<OwnedSaveGate>()
const ownedOperations = new Set<Promise<void>>()
const ownedMockRestorers: Array<() => void> = []
const LANGUAGE_STORAGE_KEY = 'app-language'

let previousElectronApiDescriptor: PropertyDescriptor | undefined
let electronApiWasCaptured = false
let previousLanguage: string | undefined
let previousLanguageStorageValue: string | null = null
let languageStorageWasCaptured = false
let previousDocumentLanguageAttribute: string | null = null
let documentLanguageAttributeWasCaptured = false

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function ownSpy(target: object, key: PropertyKey): any {
  const spy = vi.spyOn(target as any, key as any)
  ownedMockRestorers.push(() => spy.mockRestore())
  return spy
}

function createOwnedElectronApi() {
  return {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: {} }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('fixture-version'),
    getSaveDataDirectory: vi.fn().mockResolvedValue('memory://fixture/save-data'),
    getScreenshotsDirectory: vi.fn().mockResolvedValue('memory://fixture/screenshots'),
    getAutoStart: vi.fn().mockResolvedValue({ success: true, enabled: false }),
    getMinimizeToTray: vi.fn().mockResolvedValue({ success: true, enabled: true }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    platform: 'win32',
  }
}

function trackOperation<T>(promise: Promise<T>): Promise<T> {
  const drained = promise.then(() => undefined, () => undefined)
  ownedOperations.add(drained)
  void drained.then(() => ownedOperations.delete(drained))
  return promise
}

function createSaveGate(onResolve?: (value: boolean) => void): OwnedSaveGate {
  let resolvePromise!: (value: boolean) => void
  let settled = false
  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve
  })
  const gate: OwnedSaveGate = {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      onResolve?.(value)
      resolvePromise(value)
    },
  }
  ownedSaveGates.add(gate)
  return gate
}

async function createFixture() {
  previousLanguage = getCurrentLanguage()
  previousLanguageStorageValue = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  languageStorageWasCaptured = true
  previousDocumentLanguageAttribute = document.documentElement.getAttribute('lang')
  documentLanguageAttributeWasCaptured = true
  setLanguage('zh-CN')

  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  electronApiWasCaptured = true
  ;(window as any).electronAPI = createOwnedElectronApi()

  const store = {
    value: {
      theme: 'dark',
      backgroundImagePath: 'memory://fixture/background',
      autoStart: true,
      customAppTitle: 'fixture title',
      minimizeToTray: false,
      novelFontSize: 18,
      image: { listPageSize: 30 },
      recommendations: { enabled: true },
      saveDataLocation: 'default',
      screenshotLocation: 'default',
    } as Record<string, any>,
  }

  const loadSettings = ownSpy(saveManager, 'loadSettings')
  loadSettings.mockImplementation(async () => clone(store.value))

  const saveSettings = ownSpy(saveManager, 'saveSettings')
  saveSettings.mockImplementation(async (snapshot: Record<string, any>) => {
    store.value = clone(snapshot)
    return true
  })

  const initialize = ownSpy(saveManager, 'initialize')
  initialize.mockResolvedValue(true)
  const setDataDirectory = ownSpy(saveManager, 'setDataDirectory')
  setDataDirectory.mockReturnValue(true)

  const confirm = ownSpy(confirmService, 'confirm')
  confirm.mockResolvedValue(true)
  const success = ownSpy(notify, 'success')
  success.mockImplementation(() => undefined)
  const error = ownSpy(notify, 'error')
  error.mockImplementation(() => undefined)
  const autoSaveNotice = ownSpy(notify, 'autoSaveSettings')
  autoSaveNotice.mockImplementation(() => undefined)

  const applyAppearance = ownSpy(appearanceManager, 'applyAppearance')
  applyAppearance.mockImplementation(() => undefined)
  const applyBackground = ownSpy(appearanceManager, 'applyBackground')
  applyBackground.mockImplementation(() => undefined)
  const applyThemeOnly = ownSpy(appearanceManager, 'applyThemeOnly')
  applyThemeOnly.mockImplementation(() => undefined)
  const applyControlledSettings = ownSpy(appearanceManager, 'applyControlledSettings')
  applyControlledSettings.mockImplementation(() => undefined)
  const setKnownThemeIds = ownSpy(appearanceManager, 'setKnownThemeIds')
  setKnownThemeIds.mockImplementation(() => undefined)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'settings-fixture', component: { template: '<div />' } }],
  })
  await router.push({ name: 'settings-fixture' })
  await router.isReady()

  const { default: SettingsView } = await import('../pages/SettingsView.vue')
  const wrapper = shallowMount(SettingsView, {
    global: { plugins: [router, i18n as any] },
  })
  ownedWrappers.add(wrapper)
  await flushPromises()
  await wrapper.vm.$nextTick()
  await flushPromises()

  // The legacy appearance migration may save during mount; tests below observe only reset saves.
  saveSettings.mockClear()
  confirm.mockClear()
  success.mockClear()
  error.mockClear()
  autoSaveNotice.mockClear()
  applyAppearance.mockClear()
  applyBackground.mockClear()
  applyThemeOnly.mockClear()
  applyControlledSettings.mockClear()
  setKnownThemeIds.mockClear()

  return {
    wrapper,
    vm: wrapper.vm as any,
    store,
    saveSettings,
    confirm,
    success,
    error,
    autoSaveNotice,
    applyAppearance,
    applyBackground,
  }
}

function expectResetDefaults(fixture: Awaited<ReturnType<typeof createFixture>>): void {
  expect(fixture.vm.settings.theme).toBe('auto')
  expect(fixture.vm.settings.backgroundImagePath).toBe('')
  expect(fixture.vm.settings.appearance).toEqual(clone(DEFAULT_APPEARANCE))
  expect(fixture.vm.settings.autoStart).toBe(false)
  expect(fixture.vm.settings.minimizeToTray).toBe(true)
  expect(fixture.vm.settings.customAppTitle).toBe('')
  expect(fixture.applyAppearance).toHaveBeenCalledWith(clone(DEFAULT_APPEARANCE))
  expect(fixture.applyBackground).toHaveBeenCalledWith('none', '')
}

function clearFixtureAutoSaveTimer(vm: any): void {
  if (vm.autoSaveTimer !== null) {
    clearTimeout(vm.autoSaveTimer)
    vm.autoSaveTimer = null
  }
}

afterEach(async () => {
  let firstCleanupError: unknown
  const rememberCleanupError = (error: unknown) => {
    if (firstCleanupError === undefined) firstCleanupError = error
  }

  for (const gate of ownedSaveGates) {
    try {
      gate.resolve(false)
    } catch (error) {
      rememberCleanupError(error)
    }
  }
  await Promise.allSettled([...ownedOperations])

  for (const wrapper of ownedWrappers) {
    try {
      wrapper.unmount()
    } catch (error) {
      rememberCleanupError(error)
    }
  }

  for (const restore of ownedMockRestorers.reverse()) {
    try {
      restore()
    } catch (error) {
      rememberCleanupError(error)
    }
  }

  if (electronApiWasCaptured) {
    try {
      if (previousElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
    } catch (error) {
      rememberCleanupError(error)
    }
  }
  if (previousLanguage !== undefined) {
    try {
      setLanguage(previousLanguage)
    } catch (error) {
      rememberCleanupError(error)
    }
  }
  if (languageStorageWasCaptured) {
    try {
      if (previousLanguageStorageValue === null) {
        window.localStorage.removeItem(LANGUAGE_STORAGE_KEY)
      } else {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, previousLanguageStorageValue)
      }
    } catch (error) {
      rememberCleanupError(error)
    }
  }
  if (documentLanguageAttributeWasCaptured) {
    try {
      if (previousDocumentLanguageAttribute === null) {
        document.documentElement.removeAttribute('lang')
      } else {
        document.documentElement.setAttribute('lang', previousDocumentLanguageAttribute)
      }
      expect(document.documentElement.getAttribute('lang')).toBe(previousDocumentLanguageAttribute)
    } catch (error) {
      rememberCleanupError(error)
    }
  }

  ownedWrappers.clear()
  ownedSaveGates.clear()
  ownedOperations.clear()
  ownedMockRestorers.length = 0
  previousElectronApiDescriptor = undefined
  electronApiWasCaptured = false
  previousLanguage = undefined
  previousLanguageStorageValue = null
  languageStorageWasCaptured = false
  previousDocumentLanguageAttribute = null
  documentLanguageAttributeWasCaptured = false

  if (firstCleanupError !== undefined) throw firstCleanupError
})

describe('SettingsView reset persistence feedback', () => {
  it('does not report reset success while the real settings save is pending', async () => {
    const fixture = await createFixture()
    const order: string[] = []
    const gate = createSaveGate(() => order.push('save-resolved'))
    fixture.saveSettings.mockImplementationOnce(() => gate.promise)
    fixture.success.mockImplementation(() => order.push('reset-success'))

    let resetSettled = false
    const reset = trackOperation(fixture.vm.resetSettings().then(() => {
      resetSettled = true
    }))

    try {
      await flushPromises()
      clearFixtureAutoSaveTimer(fixture.vm)
      expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
      expect(fixture.success).not.toHaveBeenCalled()
      expect(resetSettled).toBe(false)
      expectResetDefaults(fixture)

      gate.resolve(true)
      await reset
      await flushPromises()
      clearFixtureAutoSaveTimer(fixture.vm)

      expect(resetSettled).toBe(true)
      expect(fixture.success).toHaveBeenCalledTimes(1)
      expect(order).toEqual(['save-resolved', 'reset-success'])
      expect(fixture.saveSettings.mock.calls[0][0].appearance).toEqual(clone(DEFAULT_APPEARANCE))
    } finally {
      gate.resolve(false)
      await reset
    }
  })

  it('does not report reset success when the settings save returns false', async () => {
    const fixture = await createFixture()
    fixture.saveSettings.mockImplementationOnce(async () => false)

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)

    expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
    expect(fixture.success).not.toHaveBeenCalled()
    expect(fixture.autoSaveNotice).toHaveBeenCalledWith(false)
    expect(fixture.error).not.toHaveBeenCalled()
    expectResetDefaults(fixture)
  })

  it('does not report reset success when the settings save rejects', async () => {
    const fixture = await createFixture()
    const rejection = new Error('fixture save rejection')
    fixture.saveSettings.mockImplementationOnce(() => Promise.reject(rejection))

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)

    expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
    expect(fixture.success).not.toHaveBeenCalled()
    expect(fixture.autoSaveNotice).toHaveBeenCalledWith(false, rejection.message)
    expect(fixture.error).not.toHaveBeenCalled()
    expectResetDefaults(fixture)
  })

  it('reports reset success only after a successful settings save', async () => {
    const fixture = await createFixture()
    const order: string[] = []
    fixture.saveSettings.mockImplementationOnce(async (snapshot: Record<string, any>) => {
      order.push('save-resolved')
      fixture.store.value = clone(snapshot)
      return true
    })
    fixture.success.mockImplementation(() => order.push('reset-success'))

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)

    expect(fixture.saveSettings).toHaveBeenCalledTimes(1)
    expect(fixture.success).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['save-resolved', 'reset-success'])
    expect(fixture.store.value.theme).toBe('auto')
    expect(fixture.store.value.backgroundImagePath).toBe('')
    expect(fixture.store.value.appearance).toEqual(clone(DEFAULT_APPEARANCE))
    expectResetDefaults(fixture)
  })

  it('does not save or report reset success when confirmation is canceled', async () => {
    const fixture = await createFixture()
    const before = clone(fixture.vm.settings)
    fixture.confirm.mockResolvedValueOnce(false)

    await fixture.vm.resetSettings()

    expect(fixture.confirm).toHaveBeenCalledTimes(1)
    expect(fixture.saveSettings).not.toHaveBeenCalled()
    expect(fixture.success).not.toHaveBeenCalled()
    expect(fixture.vm.settings).toEqual(before)
  })

  it('does not report reset success when autoSave is already busy', async () => {
    const fixture = await createFixture()
    fixture.vm.isAutoSaving = true

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)

    expect(fixture.saveSettings).not.toHaveBeenCalled()
    expect(fixture.success).not.toHaveBeenCalled()
    expect(fixture.autoSaveNotice).not.toHaveBeenCalled()
    expectResetDefaults(fixture)
  })

  it('can report success on a later reset after a failed save', async () => {
    const fixture = await createFixture()
    fixture.saveSettings
      .mockImplementationOnce(async () => false)
      .mockImplementationOnce(async (snapshot: Record<string, any>) => {
        fixture.store.value = clone(snapshot)
        return true
      })

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)
    expect(fixture.success).not.toHaveBeenCalled()
    expect(fixture.autoSaveNotice).toHaveBeenLastCalledWith(false)

    await fixture.vm.resetSettings()
    await flushPromises()
    clearFixtureAutoSaveTimer(fixture.vm)

    expect(fixture.saveSettings).toHaveBeenCalledTimes(2)
    expect(fixture.success).toHaveBeenCalledTimes(1)
    expect(fixture.autoSaveNotice.mock.calls.map((call: unknown[]) => call[0])).toEqual([false, true])
    expect(fixture.store.value.theme).toBe('auto')
    expect(fixture.store.value.appearance).toEqual(clone(DEFAULT_APPEARANCE))
    expectResetDefaults(fixture)
  })
})
