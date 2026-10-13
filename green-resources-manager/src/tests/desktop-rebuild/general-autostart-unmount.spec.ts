import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type AutoStartResult = {
  success: boolean
  enabled?: boolean
  error?: string
}

type DeferredAutoStart = {
  promise: Promise<AutoStartResult>
  resolve: (value: AutoStartResult) => void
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
  template: `<button
    type="button"
    :aria-label="title"
    :aria-pressed="modelValue"
    @click="$emit('update:modelValue', !modelValue)"
  >{{ title }}</button>`,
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
  setAutoStart: (enabled: boolean) => Promise<AutoStartResult>
  showNotification: (title: string, message: string) => unknown
}): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api as NonNullable<Window['electronAPI']>,
  })
}

function createElectronApi(pendingResults: Array<Promise<AutoStartResult>>) {
  let requestIndex = 0
  const setAutoStart = vi.fn((_enabled: boolean): Promise<AutoStartResult> => {
    const pending = pendingResults[requestIndex]
    requestIndex += 1
    if (!pending) return Promise.reject(new Error('Unexpected setAutoStart request'))
    return pending
  })
  const showNotification = vi.fn()
  installElectronApi({ setAutoStart, showNotification })
  return { setAutoStart, showNotification }
}

function deferredAutoStart(): DeferredAutoStart {
  let settled = false
  let resolvePromise!: (value: AutoStartResult) => void
  const promise = new Promise<AutoStartResult>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: AutoStartResult) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  ownedDeferredReleases.push(() => resolve({ success: false, error: 'afterEach release' }))
  return { promise, resolve }
}

function localized(key: string, values?: Record<string, string>): string {
  return String(values ? i18n.global.t(key, values) : i18n.global.t(key))
}

function requireAutoStartButton(host: HTMLElement): HTMLButtonElement {
  const expectedTitle = localized('settings.autoStart.title')
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find((candidate) => candidate.getAttribute('aria-label') === expectedTitle)
  if (!button) throw new Error('The rendered auto-start toggle button was not found.')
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
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  try {
    for (let index = ownedMountCleanups.length - 1; index >= 0; index -= 1) {
      ownedMountCleanups[index]()
    }
  } finally {
    for (const release of ownedDeferredReleases) release()
    try {
      await drainDeferredWork()
    } finally {
      ownedMountCleanups.length = 0
      ownedDeferredReleases.length = 0
      i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
      if (originalElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
      vi.restoreAllMocks()
    }
  }
})

describe('GeneralSettings auto-start request lifecycle', () => {
  it('shows success only after the live native request settles successfully', async () => {
    const result = deferredAutoStart()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()

    const button = requireAutoStartButton(mounted.host)
    expect(button.isConnected).toBe(true)
    button.click()
    await nextTick()

    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    result.resolve({ success: true, enabled: true })
    await drainDeferredWork()

    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(api.showNotification).toHaveBeenCalledWith(
      localized('settings.general.autoStartUpdated'),
      localized('settings.general.autoStartEnabled'),
    )
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
  })

  it('keeps the live failure alert and settings rollback when the native request returns false', async () => {
    const error = 'synthetic auto-start failure'
    const result = deferredAutoStart()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()

    requireAutoStartButton(mounted.host).click()
    await nextTick()

    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    result.resolve({ success: false, error })
    await drainDeferredWork()

    expect(alertError).toHaveBeenCalledTimes(1)
    expect(alertError).toHaveBeenCalledWith(localized('settings.general.autoStartFailed', { error }))
    expect(alertWarning).not.toHaveBeenCalled()
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'autoStart', value: true }],
      [{ key: 'autoStart', value: false }],
    ])
  })

  it('drops A success after unmount while a live B instance still completes normally', async () => {
    const resultA = deferredAutoStart()
    const resultB = deferredAutoStart()
    const api = createElectronApi([resultA.promise, resultB.promise])
    const instanceA = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()

    requireAutoStartButton(instanceA.host).click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenNthCalledWith(1, true)
    expect(instanceA.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)

    const instanceB = mountGeneralSettings()
    const buttonB = requireAutoStartButton(instanceB.host)
    expect(buttonB.isConnected).toBe(true)
    buttonB.click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(2)
    expect(api.setAutoStart.mock.calls).toEqual([[true], [true]])
    expect(instanceB.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    resultB.resolve({ success: true, enabled: true })
    await drainDeferredWork()
    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(api.showNotification).toHaveBeenCalledWith(
      localized('settings.general.autoStartUpdated'),
      localized('settings.general.autoStartEnabled'),
    )

    const eventsAAtBaseline = JSON.stringify(instanceA.wrapper.emitted('update:settings') ?? [])
    const eventsBAtBaseline = JSON.stringify(instanceB.wrapper.emitted('update:settings') ?? [])
    const notificationsAtBaseline = JSON.stringify(api.showNotification.mock.calls)
    const alertsAtBaseline = alertServiceCallSnapshot()
    const notificationServiceAtBaseline = notificationServiceCallSnapshot()
    const buttonBVisibleAtBaseline = {
      connected: buttonB.isConnected,
      label: buttonB.getAttribute('aria-label'),
      text: buttonB.textContent?.trim(),
    }

    resultA.resolve({ success: true, enabled: true })
    await drainDeferredWork()

    expect(JSON.stringify(instanceA.wrapper.emitted('update:settings') ?? [])).toBe(eventsAAtBaseline)
    expect(JSON.stringify(instanceB.wrapper.emitted('update:settings') ?? [])).toBe(eventsBAtBaseline)
    expect(JSON.stringify(api.showNotification.mock.calls)).toBe(notificationsAtBaseline)
    expect(alertServiceCallSnapshot()).toBe(alertsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtBaseline)
    expect({
      connected: buttonB.isConnected,
      label: buttonB.getAttribute('aria-label'),
      text: buttonB.textContent?.trim(),
    }).toEqual(buttonBVisibleAtBaseline)
  })

  it('drops A failure and rollback after unmount without changing live B observations', async () => {
    const error = 'late synthetic auto-start failure'
    const resultA = deferredAutoStart()
    const resultB = deferredAutoStart()
    const api = createElectronApi([resultA.promise, resultB.promise])
    const instanceA = mountGeneralSettings()
    const notificationServiceAtStart = notificationServiceCallSnapshot()

    requireAutoStartButton(instanceA.host).click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenNthCalledWith(1, true)
    expect(instanceA.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)

    const instanceB = mountGeneralSettings()
    const buttonB = requireAutoStartButton(instanceB.host)
    buttonB.click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(2)
    expect(api.setAutoStart.mock.calls).toEqual([[true], [true]])
    expect(instanceB.wrapper.emitted('update:settings')).toEqual([[{ key: 'autoStart', value: true }]])
    expect(alertError).not.toHaveBeenCalled()
    expect(alertWarning).not.toHaveBeenCalled()
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtStart)

    resultB.resolve({ success: true, enabled: true })
    await drainDeferredWork()
    expect(api.showNotification).toHaveBeenCalledTimes(1)

    const eventsAAtBaseline = JSON.stringify(instanceA.wrapper.emitted('update:settings') ?? [])
    const eventsBAtBaseline = JSON.stringify(instanceB.wrapper.emitted('update:settings') ?? [])
    const notificationsAtBaseline = JSON.stringify(api.showNotification.mock.calls)
    const alertsAtBaseline = alertServiceCallSnapshot()
    const notificationServiceAtBaseline = notificationServiceCallSnapshot()
    const buttonBVisibleAtBaseline = {
      connected: buttonB.isConnected,
      label: buttonB.getAttribute('aria-label'),
      text: buttonB.textContent?.trim(),
    }

    resultA.resolve({ success: false, error })
    await drainDeferredWork()

    expect(JSON.stringify(instanceA.wrapper.emitted('update:settings') ?? [])).toBe(eventsAAtBaseline)
    expect(JSON.stringify(instanceB.wrapper.emitted('update:settings') ?? [])).toBe(eventsBAtBaseline)
    expect(JSON.stringify(api.showNotification.mock.calls)).toBe(notificationsAtBaseline)
    expect(alertServiceCallSnapshot()).toBe(alertsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(notificationServiceAtBaseline)
    expect({
      connected: buttonB.isConnected,
      label: buttonB.getAttribute('aria-label'),
      text: buttonB.textContent?.trim(),
    }).toEqual(buttonBVisibleAtBaseline)
  })
})
