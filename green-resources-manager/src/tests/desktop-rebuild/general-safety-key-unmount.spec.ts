import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type SafetyKeyResult = {
  success: boolean
  error?: string
}

type DeferredSafetyKey = {
  promise: Promise<SafetyKeyResult>
  resolve: (value: SafetyKeyResult) => void
}

type SafetyKeyChangedDetail = {
  enabled: boolean
  url: string
}

const SYNTHETIC_SAFETY_KEY_URL = 'https://example.invalid/synthetic-safety-key'
const SYNTHETIC_SAFETY_KEY_SHORTCUT = 'Ctrl+Shift+F12'

const ownedMountCleanups: Array<() => void> = []
const ownedDeferredReleases: Array<() => void> = []
const ownedEventListenerCleanups: Array<() => void> = []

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

function makeSettings() {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: SYNTHETIC_SAFETY_KEY_URL,
    safetyKeyShortcut: SYNTHETIC_SAFETY_KEY_SHORTCUT,
    recommendations: { enabled: false },
    showWindowShortcutEnabled: false,
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
  }
}

function mountGeneralSettings() {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)

  try {
    const wrapper = mount(GeneralSettings, {
      attachTo: mountPoint,
      props: { settings: makeSettings() },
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
  setSafetyKey: (enabled: boolean, url: string, shortcut: string) => Promise<SafetyKeyResult>
}): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api as NonNullable<Window['electronAPI']>,
  })
}

function createElectronApi(pendingResults: Array<Promise<SafetyKeyResult>>) {
  let requestIndex = 0
  const setSafetyKey = vi.fn(
    (enabled: boolean, url: string, shortcut: string): Promise<SafetyKeyResult> => {
      const pending = pendingResults[requestIndex]
      requestIndex += 1
      if (!pending) return Promise.reject(new Error('Unexpected setSafetyKey request'))
      return pending
    },
  )
  installElectronApi({ setSafetyKey })
  return { setSafetyKey }
}

function deferredSafetyKey(): DeferredSafetyKey {
  let settled = false
  let resolvePromise!: (value: SafetyKeyResult) => void
  const promise = new Promise<SafetyKeyResult>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: SafetyKeyResult) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  ownedDeferredReleases.push(() => resolve({ success: false, error: 'afterEach release' }))
  return { promise, resolve }
}

function listenForSafetyKeyChanged(): SafetyKeyChangedDetail[] {
  const events: SafetyKeyChangedDetail[] = []
  const listener: EventListener = (event) => {
    const detail = (event as CustomEvent<SafetyKeyChangedDetail>).detail
    events.push({ enabled: detail.enabled, url: detail.url })
  }
  window.addEventListener('safety-key-changed', listener)
  ownedEventListenerCleanups.push(() => window.removeEventListener('safety-key-changed', listener))
  return events
}

function localized(key: string): string {
  return String(i18n.global.t(key))
}

function requireSafetyKeyButton(host: HTMLElement): HTMLButtonElement {
  const expectedTitle = localized('settings.safetyKey.title')
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find((candidate) => candidate.getAttribute('aria-label') === expectedTitle)
  if (!button) throw new Error('The rendered safety-key toggle button was not found.')
  return button
}

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    toast: notificationToast.mock.calls,
    success: notificationSuccess.mock.calls,
    error: notificationError.mock.calls,
    info: notificationInfo.mock.calls,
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
type SafetyKeyApi = ReturnType<typeof createElectronApi>

type LateSafetyKeyBaseline = {
  api: SafetyKeyApi
  events: SafetyKeyChangedDetail[]
  instanceA: MountedGeneralSettings
  instanceB: MountedGeneralSettings
  buttonB: HTMLButtonElement
  targetEventsAtBaseline: string
  settingsAAtBaseline: string
  settingsBAtBaseline: string
  nativeCallsAtBaseline: string
  notificationCallsAtBaseline: string
  notificationSuccessCallsAtBaseline: number
  notificationErrorCallsAtBaseline: number
  buttonBAtBaseline: ReturnType<typeof buttonPresentationSnapshot>
}

async function establishUnmountedAAndSuccessfulB(
  resultA: DeferredSafetyKey,
  resultB: DeferredSafetyKey,
): Promise<LateSafetyKeyBaseline> {
  const events = listenForSafetyKeyChanged()
  const api = createElectronApi([resultA.promise, resultB.promise])
  const instanceA = mountGeneralSettings()
  const notificationCallsAtAStart = notificationServiceCallSnapshot()
  const buttonA = requireSafetyKeyButton(instanceA.host)
  const eventsAtAStart = events.length

  buttonA.click()
  await nextTick()

  expect(api.setSafetyKey.mock.calls).toEqual([[
    true,
    SYNTHETIC_SAFETY_KEY_URL,
    SYNTHETIC_SAFETY_KEY_SHORTCUT,
  ]])
  expect(instanceA.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'safetyKeyEnabled', value: true }],
  ])
  expect(events).toHaveLength(eventsAtAStart)
  expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtAStart)

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(buttonA.isConnected).toBe(false)

  const instanceB = mountGeneralSettings()
  const buttonB = requireSafetyKeyButton(instanceB.host)
  const eventsAtBStart = events.length
  const notificationCallsAtBStart = notificationServiceCallSnapshot()

  buttonB.click()
  await nextTick()

  expect(api.setSafetyKey.mock.calls).toEqual([
    [true, SYNTHETIC_SAFETY_KEY_URL, SYNTHETIC_SAFETY_KEY_SHORTCUT],
    [true, SYNTHETIC_SAFETY_KEY_URL, SYNTHETIC_SAFETY_KEY_SHORTCUT],
  ])
  expect(instanceB.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'safetyKeyEnabled', value: true }],
  ])
  expect(events).toHaveLength(eventsAtBStart)
  expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtBStart)

  const successCallsBeforeBSettles = notificationSuccess.mock.calls.length
  const errorCallsBeforeBSettles = notificationError.mock.calls.length
  resultB.resolve({ success: true })
  await drainDeferredWork()

  expect(events.slice(eventsAtBStart)).toEqual([
    { enabled: true, url: SYNTHETIC_SAFETY_KEY_URL },
  ])
  expect(notificationSuccess.mock.calls.slice(successCallsBeforeBSettles)).toEqual([[
    localized('settings.general.safetyKeyUpdated'),
    localized('settings.general.safetyKeyEnabled'),
  ]])
  expect(notificationError).toHaveBeenCalledTimes(errorCallsBeforeBSettles)

  return {
    api,
    events,
    instanceA,
    instanceB,
    buttonB,
    targetEventsAtBaseline: JSON.stringify(events),
    settingsAAtBaseline: settingsEventsSnapshot(instanceA.wrapper),
    settingsBAtBaseline: settingsEventsSnapshot(instanceB.wrapper),
    nativeCallsAtBaseline: JSON.stringify(api.setSafetyKey.mock.calls),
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

  for (let index = ownedEventListenerCleanups.length - 1; index >= 0; index -= 1) {
    try {
      ownedEventListenerCleanups[index]()
    } catch (error) {
      rememberCleanupFailure(error)
    }
  }

  ownedMountCleanups.length = 0
  ownedDeferredReleases.length = 0
  ownedEventListenerCleanups.length = 0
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

describe('GeneralSettings safety-key request lifecycle', () => {
  it('dispatches the target event and success notification only after the live three-argument native call succeeds', async () => {
    const events = listenForSafetyKeyChanged()
    const result = deferredSafetyKey()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings()
    const button = requireSafetyKeyButton(mounted.host)
    const eventsAtStart = events.length
    const notificationsAtStart = notificationServiceCallSnapshot()
    const successCallsAtStart = notificationSuccess.mock.calls.length
    const errorCallsAtStart = notificationError.mock.calls.length

    expect(button.isConnected).toBe(true)
    button.click()
    await nextTick()

    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      SYNTHETIC_SAFETY_KEY_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyEnabled', value: true }],
    ])
    expect(events).toHaveLength(eventsAtStart)
    expect(notificationServiceCallSnapshot()).toBe(notificationsAtStart)

    result.resolve({ success: true })
    await drainDeferredWork()

    expect(events.slice(eventsAtStart)).toEqual([
      { enabled: true, url: SYNTHETIC_SAFETY_KEY_URL },
    ])
    expect(notificationSuccess.mock.calls.slice(successCallsAtStart)).toEqual([[
      localized('settings.general.safetyKeyUpdated'),
      localized('settings.general.safetyKeyEnabled'),
    ]])
    expect(notificationError).toHaveBeenCalledTimes(errorCallsAtStart)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyEnabled', value: true }],
    ])
  })

  it('routes a live false result through NotificationService.error, rolls back, and emits no success event', async () => {
    const controlledError = 'controlled safety-key failure'
    const events = listenForSafetyKeyChanged()
    const result = deferredSafetyKey()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings()
    const button = requireSafetyKeyButton(mounted.host)
    const eventsAtStart = events.length
    const notificationsAtStart = notificationServiceCallSnapshot()
    const successCallsAtStart = notificationSuccess.mock.calls.length
    const errorCallsAtStart = notificationError.mock.calls.length

    button.click()
    await nextTick()

    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      SYNTHETIC_SAFETY_KEY_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyEnabled', value: true }],
    ])
    expect(events).toHaveLength(eventsAtStart)
    expect(notificationServiceCallSnapshot()).toBe(notificationsAtStart)

    result.resolve({ success: false, error: controlledError })
    await drainDeferredWork()

    expect(notificationError.mock.calls.slice(errorCallsAtStart)).toEqual([[
      localized('settings.general.safetyKeyFailed'),
      controlledError,
    ]])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCallsAtStart)
    expect(events).toHaveLength(eventsAtStart)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyEnabled', value: true }],
      [{ key: 'safetyKeyEnabled', value: false }],
    ])
  })

  it('ignores A success after real unmount while independent B succeeds through the toggle DOM', async () => {
    const resultA = deferredSafetyKey()
    const resultB = deferredSafetyKey()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: true })
    await drainDeferredWork()

    expect(JSON.stringify(baseline.events)).toBe(baseline.targetEventsAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceA.wrapper)).toBe(baseline.settingsAAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceB.wrapper)).toBe(baseline.settingsBAtBaseline)
    expect(JSON.stringify(baseline.api.setSafetyKey.mock.calls)).toBe(baseline.nativeCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCallsAtBaseline)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.notificationSuccessCallsAtBaseline)
    expect(notificationError).toHaveBeenCalledTimes(baseline.notificationErrorCallsAtBaseline)
    expect(buttonPresentationSnapshot(baseline.instanceB.host, baseline.buttonB))
      .toEqual(baseline.buttonBAtBaseline)
  })

  it('ignores A false after real unmount without an error, rollback, target event, or B change', async () => {
    const resultA = deferredSafetyKey()
    const resultB = deferredSafetyKey()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: false, error: 'late controlled safety-key failure' })
    await drainDeferredWork()

    expect(JSON.stringify(baseline.events)).toBe(baseline.targetEventsAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceA.wrapper)).toBe(baseline.settingsAAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceB.wrapper)).toBe(baseline.settingsBAtBaseline)
    expect(JSON.stringify(baseline.api.setSafetyKey.mock.calls)).toBe(baseline.nativeCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCallsAtBaseline)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.notificationSuccessCallsAtBaseline)
    expect(notificationError).toHaveBeenCalledTimes(baseline.notificationErrorCallsAtBaseline)
    expect(buttonPresentationSnapshot(baseline.instanceB.host, baseline.buttonB))
      .toEqual(baseline.buttonBAtBaseline)
  })
})
