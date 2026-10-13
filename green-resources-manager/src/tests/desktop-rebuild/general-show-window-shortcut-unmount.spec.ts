import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type ShowWindowShortcutResult = {
  success: boolean
  error?: string
}

type DeferredShowWindowShortcut = {
  promise: Promise<ShowWindowShortcutResult>
  resolve: (value: ShowWindowShortcutResult) => void
}

const SYNTHETIC_SHOW_WINDOW_SHORTCUT = 'Ctrl+Shift+F11'

const ownedMountCleanups: Array<() => void> = []
const ownedDeferredReleases: Array<() => void> = []

const {
  alertError,
  alertWarning,
  notificationToast,
  notificationSuccess,
  notificationError,
  notificationInfo,
  saveManagerSetDataDirectory,
  saveManagerSaveSettings,
} = vi.hoisted(() => ({
  alertError: vi.fn(),
  alertWarning: vi.fn(),
  notificationToast: vi.fn(),
  notificationSuccess: vi.fn(),
  notificationError: vi.fn(),
  notificationInfo: vi.fn(),
  saveManagerSetDataDirectory: vi.fn(),
  saveManagerSaveSettings: vi.fn(),
}))

vi.mock('../../utils/AlertService', () => ({
  default: { error: alertError, warning: alertWarning },
}))

vi.mock('../../utils/NotificationService', () => ({
  default: {
    toast: notificationToast,
    success: notificationSuccess,
    error: notificationError,
    info: notificationInfo,
  },
}))

vi.mock('../../utils/SaveManager', () => ({
  default: {
    setDataDirectory: saveManagerSetDataDirectory,
    saveSettings: saveManagerSaveSettings,
  },
}))

const SettingToggleStub = defineComponent({
  name: 'SettingToggle',
  props: {
    title: { type: String, default: '' },
    modelValue: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  template: '<button type="button" :aria-label="title" :aria-pressed="modelValue" @click="$emit(\'update:modelValue\', !modelValue)">{{ title }}</button>',
})

const generalSettingsStubs = {
  SettingToggle: SettingToggleStub,
  SettingSelect: true,
  SettingInput: true,
  SettingSlider: true,
  SettingFilePicker: true,
  DatabaseSnapshotSettings: true,
  FunShortcutInput: true,
  AppIcon: true,
}

let originalLocale = ''
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeSettings(showWindowShortcutEnabled = false) {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
    safetyKeyShortcut: '',
    recommendations: { enabled: false },
    showWindowShortcutEnabled,
    showWindowShortcut: SYNTHETIC_SHOW_WINDOW_SHORTCUT,
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
  }
}

function mountGeneralSettings(showWindowShortcutEnabled = false) {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)

  try {
    const wrapper = mount(GeneralSettings, {
      attachTo: mountPoint,
      props: { settings: makeSettings(showWindowShortcutEnabled) },
      global: {
        plugins: [i18n],
        stubs: generalSettingsStubs,
      },
    })

    let mounted = true
    const cleanup = () => {
      if (!mounted) return
      mounted = false
      try {
        wrapper.unmount()
      } finally {
        host.remove()
      }
    }
    ownedMountCleanups.push(cleanup)
    return { wrapper, host, cleanup }
  } catch (error) {
    host.remove()
    throw error
  }
}

function installElectronApi(api: {
  updateShowWindowShortcut: (shortcut: string) => Promise<ShowWindowShortcutResult>
}): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function createElectronApi(pendingResults: Array<Promise<ShowWindowShortcutResult>>) {
  let requestIndex = 0
  const updateShowWindowShortcut = vi.fn((shortcut: string): Promise<ShowWindowShortcutResult> => {
    const pending = pendingResults[requestIndex]
    requestIndex += 1
    if (!pending) return Promise.reject(new Error('Unexpected show-window shortcut request'))
    return pending
  })
  installElectronApi({ updateShowWindowShortcut })
  return { updateShowWindowShortcut }
}

function deferredShowWindowShortcut(): DeferredShowWindowShortcut {
  let settled = false
  let resolvePromise!: (value: ShowWindowShortcutResult) => void
  const promise = new Promise<ShowWindowShortcutResult>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: ShowWindowShortcutResult) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  ownedDeferredReleases.push(() => resolve({ success: false, error: 'afterEach release' }))
  return { promise, resolve }
}

function localized(key: string): string {
  return String(i18n.global.t(key))
}

function requireShowWindowShortcutButton(host: HTMLElement): HTMLButtonElement {
  const expectedTitle = localized('settings.showWindowShortcut.title')
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find((candidate) => candidate.getAttribute('aria-label') === expectedTitle)
  if (!button) throw new Error('The rendered show-window shortcut toggle button was not found.')
  return button
}

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    success: notificationSuccess.mock.calls,
    error: notificationError.mock.calls,
  })
}

function settingsEventsSnapshot(wrapper: ReturnType<typeof mountGeneralSettings>['wrapper']): string {
  return JSON.stringify(wrapper.emitted('update:settings') ?? [])
}

function buttonPresentationSnapshot(host: HTMLElement, button: HTMLButtonElement) {
  return {
    hostConnected: host.isConnected,
    connected: button.isConnected,
    label: button.getAttribute('aria-label'),
    pressed: button.getAttribute('aria-pressed'),
    disabled: button.disabled,
    text: button.textContent?.trim(),
  }
}

async function drainDeferredWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

type MountedGeneralSettings = ReturnType<typeof mountGeneralSettings>
type ShowWindowShortcutApi = ReturnType<typeof createElectronApi>

type LateShowWindowShortcutBaseline = {
  api: ShowWindowShortcutApi
  instanceA: MountedGeneralSettings
  instanceB: MountedGeneralSettings
  buttonB: HTMLButtonElement
  settingsAAtBaseline: string
  settingsBAtBaseline: string
  nativeCallsAtBaseline: string
  notificationCallsAtBaseline: string
  notificationSuccessCallsAtBaseline: number
  notificationErrorCallsAtBaseline: number
  buttonBAtBaseline: ReturnType<typeof buttonPresentationSnapshot>
}

async function establishUnmountedAAndSuccessfulB(
  resultA: DeferredShowWindowShortcut,
  resultB: DeferredShowWindowShortcut,
): Promise<LateShowWindowShortcutBaseline> {
  const api = createElectronApi([resultA.promise, resultB.promise])
  const instanceA = mountGeneralSettings(false)
  const notificationsAtAStart = notificationServiceCallSnapshot()
  const buttonA = requireShowWindowShortcutButton(instanceA.host)

  expect(buttonA.isConnected).toBe(true)
  expect(buttonA.getAttribute('aria-pressed')).toBe('false')
  buttonA.click()
  await nextTick()

  expect(api.updateShowWindowShortcut.mock.calls).toEqual([[
    SYNTHETIC_SHOW_WINDOW_SHORTCUT,
  ]])
  expect(instanceA.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'showWindowShortcutEnabled', value: true }],
  ])
  expect(notificationServiceCallSnapshot()).toBe(notificationsAtAStart)

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(buttonA.isConnected).toBe(false)

  const instanceB = mountGeneralSettings(false)
  const buttonB = requireShowWindowShortcutButton(instanceB.host)
  const notificationsAtBStart = notificationServiceCallSnapshot()

  expect(buttonB.isConnected).toBe(true)
  buttonB.click()
  await nextTick()

  expect(api.updateShowWindowShortcut.mock.calls).toEqual([
    [SYNTHETIC_SHOW_WINDOW_SHORTCUT],
    [SYNTHETIC_SHOW_WINDOW_SHORTCUT],
  ])
  expect(instanceB.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'showWindowShortcutEnabled', value: true }],
  ])
  expect(notificationServiceCallSnapshot()).toBe(notificationsAtBStart)

  const successCallsBeforeBSettles = notificationSuccess.mock.calls.length
  const errorCallsBeforeBSettles = notificationError.mock.calls.length
  resultB.resolve({ success: true })
  await drainDeferredWork()

  expect(notificationSuccess.mock.calls.slice(successCallsBeforeBSettles)).toEqual([[
    localized('settings.general.showWindowShortcutUpdated'),
    localized('settings.general.showWindowShortcutEnabled'),
  ]])
  expect(notificationError).toHaveBeenCalledTimes(errorCallsBeforeBSettles)

  return {
    api,
    instanceA,
    instanceB,
    buttonB,
    settingsAAtBaseline: settingsEventsSnapshot(instanceA.wrapper),
    settingsBAtBaseline: settingsEventsSnapshot(instanceB.wrapper),
    nativeCallsAtBaseline: JSON.stringify(api.updateShowWindowShortcut.mock.calls),
    notificationCallsAtBaseline: notificationServiceCallSnapshot(),
    notificationSuccessCallsAtBaseline: notificationSuccess.mock.calls.length,
    notificationErrorCallsAtBaseline: notificationError.mock.calls.length,
    buttonBAtBaseline: buttonPresentationSnapshot(instanceB.host, buttonB),
  }
}

beforeEach(() => {
  originalLocale = String(i18n.global.locale.value)
  i18n.global.locale.value = 'zh-CN'
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')

  alertError.mockClear()
  alertWarning.mockClear()
  notificationToast.mockClear()
  notificationSuccess.mockClear()
  notificationError.mockClear()
  notificationInfo.mockClear()
  saveManagerSetDataDirectory.mockClear()
  saveManagerSaveSettings.mockClear()

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  let hasCleanupFailure = false
  let firstCleanupFailure: unknown
  const rememberCleanupFailure = (error: unknown) => {
    if (hasCleanupFailure) return
    hasCleanupFailure = true
    firstCleanupFailure = error
  }

  for (let index = ownedMountCleanups.length - 1; index >= 0; index -= 1) {
    try {
      ownedMountCleanups[index]()
    } catch (error) {
      rememberCleanupFailure(error)
    }
  }
  for (const release of ownedDeferredReleases) {
    try {
      release()
    } catch (error) {
      rememberCleanupFailure(error)
    }
  }
  try {
    await drainDeferredWork()
  } catch (error) {
    rememberCleanupFailure(error)
  }

  ownedMountCleanups.length = 0
  ownedDeferredReleases.length = 0
  try {
    i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
  } catch (error) {
    rememberCleanupFailure(error)
  }
  try {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  } catch (error) {
    rememberCleanupFailure(error)
  } finally {
    vi.restoreAllMocks()
  }

  if (hasCleanupFailure) throw firstCleanupFailure
})

describe('GeneralSettings show-window shortcut toggle lifecycle', () => {
  it('notifies success only after a live enable request with the exact synthetic shortcut succeeds', async () => {
    const result = deferredShowWindowShortcut()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings(false)
    const button = requireShowWindowShortcutButton(mounted.host)
    const notificationsAtStart = notificationServiceCallSnapshot()
    const successCallsAtStart = notificationSuccess.mock.calls.length
    const errorCallsAtStart = notificationError.mock.calls.length

    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.click()
    await nextTick()

    expect(api.updateShowWindowShortcut.mock.calls).toEqual([[
      SYNTHETIC_SHOW_WINDOW_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcutEnabled', value: true }],
    ])
    expect(notificationServiceCallSnapshot()).toBe(notificationsAtStart)

    result.resolve({ success: true })
    await drainDeferredWork()

    expect(notificationSuccess.mock.calls.slice(successCallsAtStart)).toEqual([[
      localized('settings.general.showWindowShortcutUpdated'),
      localized('settings.general.showWindowShortcutEnabled'),
    ]])
    expect(notificationError).toHaveBeenCalledTimes(errorCallsAtStart)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcutEnabled', value: true }],
    ])
  })

  it('reports a live enable failure and rolls the toggle back without a success notification', async () => {
    const controlledError = 'controlled show-window shortcut failure'
    const result = deferredShowWindowShortcut()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings(false)
    const button = requireShowWindowShortcutButton(mounted.host)
    const notificationsAtStart = notificationServiceCallSnapshot()
    const successCallsAtStart = notificationSuccess.mock.calls.length
    const errorCallsAtStart = notificationError.mock.calls.length

    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.click()
    await nextTick()

    expect(api.updateShowWindowShortcut.mock.calls).toEqual([[
      SYNTHETIC_SHOW_WINDOW_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcutEnabled', value: true }],
    ])
    expect(notificationServiceCallSnapshot()).toBe(notificationsAtStart)

    result.resolve({ success: false, error: controlledError })
    await drainDeferredWork()

    expect(notificationError.mock.calls.slice(errorCallsAtStart)).toEqual([[
      localized('messages.error'),
      controlledError,
    ]])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCallsAtStart)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcutEnabled', value: true }],
      [{ key: 'showWindowShortcutEnabled', value: false }],
    ])
  })

  it('ignores A success after real unmount while independent B succeeds through the toggle DOM', async () => {
    const resultA = deferredShowWindowShortcut()
    const resultB = deferredShowWindowShortcut()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: true })
    await drainDeferredWork()

    expect(settingsEventsSnapshot(baseline.instanceA.wrapper)).toBe(baseline.settingsAAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceB.wrapper)).toBe(baseline.settingsBAtBaseline)
    expect(JSON.stringify(baseline.api.updateShowWindowShortcut.mock.calls))
      .toBe(baseline.nativeCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCallsAtBaseline)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.notificationSuccessCallsAtBaseline)
    expect(notificationError).toHaveBeenCalledTimes(baseline.notificationErrorCallsAtBaseline)
    expect(buttonPresentationSnapshot(baseline.instanceB.host, baseline.buttonB))
      .toEqual(baseline.buttonBAtBaseline)
  })

  it('ignores A false after real unmount without an error, rollback, or B change', async () => {
    const resultA = deferredShowWindowShortcut()
    const resultB = deferredShowWindowShortcut()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: false, error: 'late controlled show-window shortcut failure' })
    await drainDeferredWork()

    expect(settingsEventsSnapshot(baseline.instanceA.wrapper)).toBe(baseline.settingsAAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceB.wrapper)).toBe(baseline.settingsBAtBaseline)
    expect(JSON.stringify(baseline.api.updateShowWindowShortcut.mock.calls))
      .toBe(baseline.nativeCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCallsAtBaseline)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.notificationSuccessCallsAtBaseline)
    expect(notificationError).toHaveBeenCalledTimes(baseline.notificationErrorCallsAtBaseline)
    expect(buttonPresentationSnapshot(baseline.instanceB.host, baseline.buttonB))
      .toEqual(baseline.buttonBAtBaseline)
  })
})
