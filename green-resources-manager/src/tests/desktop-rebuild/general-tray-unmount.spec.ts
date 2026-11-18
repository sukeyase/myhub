import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type MinimizeToTrayResult = {
  success: boolean
  enabled?: boolean
  error?: string
}

type DeferredMinimizeToTray = {
  promise: Promise<MinimizeToTrayResult>
  resolve: (value: MinimizeToTrayResult) => void
  reject: (reason: Error) => void
}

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

function makeSettings() {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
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
  setMinimizeToTray: (enabled: boolean) => Promise<MinimizeToTrayResult>
  showNotification: (title: string, message: string) => unknown
}): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api as NonNullable<Window['electronAPI']>,
  })
}

function createElectronApi(pendingResults: Array<Promise<MinimizeToTrayResult>>) {
  let requestIndex = 0
  const setMinimizeToTray = vi.fn((enabled: boolean): Promise<MinimizeToTrayResult> => {
    const pending = pendingResults[requestIndex]
    requestIndex += 1
    if (!pending) return Promise.reject(new Error('Unexpected setMinimizeToTray request'))
    return pending
  })
  const showNotification = vi.fn()
  installElectronApi({ setMinimizeToTray, showNotification })
  return { setMinimizeToTray, showNotification }
}

function deferredMinimizeToTray(): DeferredMinimizeToTray {
  let settled = false
  let resolvePromise!: (value: MinimizeToTrayResult) => void
  let rejectPromise!: (reason: Error) => void
  const promise = new Promise<MinimizeToTrayResult>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const resolve = (value: MinimizeToTrayResult) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: Error) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  ownedDeferredReleases.push(() => resolve({ success: false, error: 'afterEach release' }))
  return { promise, resolve, reject }
}

function localized(key: string, values?: Record<string, string>): string {
  return String(values ? i18n.global.t(key, values) : i18n.global.t(key))
}

function requireMinimizeToTrayButton(host: HTMLElement): HTMLButtonElement {
  const expectedTitle = localized('settings.minimizeToTray.title')
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find((candidate) => candidate.getAttribute('aria-label') === expectedTitle)
  if (!button) throw new Error('The rendered minimize-to-tray toggle button was not found.')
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

function alertServiceCallSnapshot(): string {
  return JSON.stringify({
    error: alertError.mock.calls,
    warning: alertWarning.mock.calls,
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

describe('GeneralSettings minimize-to-tray request lifecycle', () => {
  it('uses the requested tray value when a successful setter omits its optional enabled echo', async () => {
    const api = createElectronApi([Promise.resolve({ success: true })])
    const mounted = mountGeneralSettings()

    requireMinimizeToTrayButton(mounted.host).click()
    await drainDeferredWork()

    expect(api.setMinimizeToTray).toHaveBeenCalledWith(true)
    expect(api.showNotification).toHaveBeenCalledWith(
      localized('settings.general.minimizeToTrayUpdated'),
      localized('settings.general.minimizeToTrayEnabled'),
    )
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'minimizeToTray', value: true }],
    ])
  })

  it('shows native success only after the live tray request settles successfully', async () => {
    const result = deferredMinimizeToTray()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()
    const alertServiceAtStart = alertServiceCallSnapshot()

    const button = requireMinimizeToTrayButton(mounted.host)
    expect(button.isConnected).toBe(true)
    button.click()
    await nextTick()

    expect(api.setMinimizeToTray).toHaveBeenCalledTimes(1)
    expect(api.setMinimizeToTray.mock.calls).toEqual([[true]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationError).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtStart)

    result.resolve({ success: true, enabled: true })
    await drainDeferredWork()

    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(api.showNotification).toHaveBeenCalledWith(
      localized('settings.general.minimizeToTrayUpdated'),
      localized('settings.general.minimizeToTrayEnabled'),
    )
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(notificationError).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtStart)
  })

  it('routes live false and rejected results through NotificationService.error and rolls back', async () => {
    const falseError = 'controlled tray failure'
    const rejection = new Error('controlled tray rejection')
    const falseResult = deferredMinimizeToTray()
    const rejectedResult = deferredMinimizeToTray()
    const api = createElectronApi([falseResult.promise, rejectedResult.promise])
    const mounted = mountGeneralSettings()

    requireMinimizeToTrayButton(mounted.host).click()
    await nextTick()

    expect(api.setMinimizeToTray.mock.calls).toEqual([[true]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationError).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()

    falseResult.resolve({ success: false, error: falseError })
    await drainDeferredWork()

    expect(notificationError).toHaveBeenCalledTimes(1)
    expect(notificationError.mock.calls).toEqual([[
      localized('messages.error'),
      localized('settings.general.minimizeToTrayFailed', { error: falseError }),
    ]])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'minimizeToTray', value: true }],
      [{ key: 'minimizeToTray', value: false }],
    ])

    requireMinimizeToTrayButton(mounted.host).click()
    await nextTick()

    expect(api.setMinimizeToTray.mock.calls).toEqual([[true], [true]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'minimizeToTray', value: true }],
      [{ key: 'minimizeToTray', value: false }],
      [{ key: 'minimizeToTray', value: true }],
    ])
    expect(notificationError).toHaveBeenCalledTimes(1)
    expect(api.showNotification).not.toHaveBeenCalled()

    rejectedResult.reject(rejection)
    await drainDeferredWork()

    expect(notificationError.mock.calls).toEqual([
      [
        localized('messages.error'),
        localized('settings.general.minimizeToTrayFailed', { error: falseError }),
      ],
      [
        localized('messages.error'),
        localized('settings.general.minimizeToTrayUpdateFailed', { error: rejection.message }),
      ],
    ])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationToast).not.toHaveBeenCalled()
    expect(notificationSuccess).not.toHaveBeenCalled()
    expect(notificationInfo).not.toHaveBeenCalled()
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'minimizeToTray', value: true }],
      [{ key: 'minimizeToTray', value: false }],
      [{ key: 'minimizeToTray', value: true }],
      [{ key: 'minimizeToTray', value: false }],
    ])
  })

  it('ignores A success after real unmount while an independent B instance succeeds normally', async () => {
    const resultA = deferredMinimizeToTray()
    const resultB = deferredMinimizeToTray()
    const api = createElectronApi([resultA.promise, resultB.promise])
    const instanceA = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()
    const alertServiceAtStart = alertServiceCallSnapshot()

    requireMinimizeToTrayButton(instanceA.host).click()
    await nextTick()
    expect(api.setMinimizeToTray.mock.calls).toEqual([[true]])
    expect(instanceA.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtStart)

    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)

    const instanceB = mountGeneralSettings()
    const buttonB = requireMinimizeToTrayButton(instanceB.host)
    expect(buttonB.isConnected).toBe(true)
    buttonB.click()
    await nextTick()

    expect(api.setMinimizeToTray.mock.calls).toEqual([[true], [true]])
    expect(instanceB.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtStart)

    resultB.resolve({ success: true, enabled: true })
    await drainDeferredWork()
    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(api.showNotification).toHaveBeenCalledWith(
      localized('settings.general.minimizeToTrayUpdated'),
      localized('settings.general.minimizeToTrayEnabled'),
    )

    const eventsAAtBaseline = settingsEventsSnapshot(instanceA.wrapper)
    const eventsBAtBaseline = settingsEventsSnapshot(instanceB.wrapper)
    const nativeCallsAtBaseline = JSON.stringify(api.showNotification.mock.calls)
    const trayCallsAtBaseline = JSON.stringify(api.setMinimizeToTray.mock.calls)
    const notificationServiceAtBaseline = notificationServiceCallSnapshot()
    const alertServiceAtBaseline = alertServiceCallSnapshot()
    const buttonBAtBaseline = buttonPresentationSnapshot(instanceB.host, buttonB)

    resultA.resolve({ success: true, enabled: true })
    await drainDeferredWork()

    expect(settingsEventsSnapshot(instanceA.wrapper)).toBe(eventsAAtBaseline)
    expect(settingsEventsSnapshot(instanceB.wrapper)).toBe(eventsBAtBaseline)
    expect(JSON.stringify(api.showNotification.mock.calls)).toBe(nativeCallsAtBaseline)
    expect(JSON.stringify(api.setMinimizeToTray.mock.calls)).toBe(trayCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtBaseline)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtBaseline)
    expect(buttonPresentationSnapshot(instanceB.host, buttonB)).toEqual(buttonBAtBaseline)
  })

  it('ignores A false after real unmount without adding a NotificationService error or rollback', async () => {
    const lateError = 'late controlled tray failure'
    const resultA = deferredMinimizeToTray()
    const resultB = deferredMinimizeToTray()
    const api = createElectronApi([resultA.promise, resultB.promise])
    const instanceA = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()
    const alertServiceAtStart = alertServiceCallSnapshot()

    requireMinimizeToTrayButton(instanceA.host).click()
    await nextTick()
    expect(api.setMinimizeToTray.mock.calls).toEqual([[true]])
    expect(instanceA.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtStart)

    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)

    const instanceB = mountGeneralSettings()
    const buttonB = requireMinimizeToTrayButton(instanceB.host)
    buttonB.click()
    await nextTick()
    expect(api.setMinimizeToTray.mock.calls).toEqual([[true], [true]])
    expect(instanceB.wrapper.emitted('update:settings')).toEqual([[{ key: 'minimizeToTray', value: true }]])
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    resultB.resolve({ success: true, enabled: true })
    await drainDeferredWork()
    expect(api.showNotification).toHaveBeenCalledTimes(1)

    const eventsAAtBaseline = settingsEventsSnapshot(instanceA.wrapper)
    const eventsBAtBaseline = settingsEventsSnapshot(instanceB.wrapper)
    const nativeCallsAtBaseline = JSON.stringify(api.showNotification.mock.calls)
    const trayCallsAtBaseline = JSON.stringify(api.setMinimizeToTray.mock.calls)
    const notificationServiceAtBaseline = notificationServiceCallSnapshot()
    const alertServiceAtBaseline = alertServiceCallSnapshot()
    const buttonBAtBaseline = buttonPresentationSnapshot(instanceB.host, buttonB)

    resultA.resolve({ success: false, error: lateError })
    await drainDeferredWork()

    expect(settingsEventsSnapshot(instanceA.wrapper)).toBe(eventsAAtBaseline)
    expect(settingsEventsSnapshot(instanceB.wrapper)).toBe(eventsBAtBaseline)
    expect(JSON.stringify(api.showNotification.mock.calls)).toBe(nativeCallsAtBaseline)
    expect(JSON.stringify(api.setMinimizeToTray.mock.calls)).toBe(trayCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtBaseline)
    expect(alertServiceCallSnapshot()).toBe(alertServiceAtBaseline)
    expect(notificationError).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(buttonPresentationSnapshot(instanceB.host, buttonB)).toEqual(buttonBAtBaseline)
  })
})
