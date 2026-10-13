import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive } from 'vue'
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

type ShowWindowShortcutApi = {
  updateShowWindowShortcut: (newKey: string) => Promise<ShowWindowShortcutResult>
}

type SettingsUpdate = {
  key: string
  value: string | boolean
}

const SYNTHETIC_SHOW_WINDOW_SHORTCUT = 'Ctrl+Shift+F11'
const SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT = 'Ctrl+Alt+F11'
const SYNTHETIC_B_SHOW_WINDOW_SHORTCUT = 'Ctrl+Alt+F10'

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
}

let originalLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeSettings() {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
    safetyKeyShortcut: '',
    recommendations: { enabled: false },
    showWindowShortcutEnabled: true,
    showWindowShortcut: SYNTHETIC_SHOW_WINDOW_SHORTCUT,
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
  }
}

function createOwnedHost() {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)
  return { host, mountPoint }
}

function mountGeneralSettingsHost() {
  const { host, mountPoint } = createOwnedHost()
  const settings = reactive(makeSettings())
  const parentUpdates: SettingsUpdate[] = []

  const handleSettingsUpdate = (update: SettingsUpdate) => {
    parentUpdates.push({ key: update.key, value: update.value })
    if (update.key === 'showWindowShortcut' && typeof update.value === 'string') {
      settings.showWindowShortcut = update.value
    }
  }

  const SettingsHost = defineComponent({
    name: 'GeneralSettingsEditHost',
    setup() {
      return () => h(GeneralSettings, {
        settings,
        'onUpdate:settings': handleSettingsUpdate,
      })
    },
  })

  const wrapper = (() => {
    try {
      return mount(SettingsHost, {
        attachTo: mountPoint,
        global: {
          plugins: [i18n],
          stubs: generalSettingsStubs,
        },
      })
    } catch (error) {
      host.remove()
      throw error
    }
  })()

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

  const general = wrapper.findComponent(GeneralSettings)
  if (!general.exists()) throw new Error('The real GeneralSettings component was not mounted.')

  return { wrapper, general, host, settings, parentUpdates, cleanup }
}

function installElectronApi(api: ShowWindowShortcutApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function createElectronApi(pendingResults: Array<Promise<ShowWindowShortcutResult>>) {
  let requestIndex = 0
  const updateShowWindowShortcut = vi.fn((_newKey: string): Promise<ShowWindowShortcutResult> => {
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

function localized(key: string, values?: Record<string, string>): string {
  return values === undefined
    ? String(i18n.global.t(key))
    : String(i18n.global.t(key, values))
}

function requireEditButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(
    '.fun-shortcut-input button.btn-edit-shortcut',
  )
  if (!button) throw new Error('The real show-window shortcut edit button was not rendered.')
  return button
}

function requireEditInput(host: HTMLElement): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(
    '.fun-shortcut-input input.setting-input',
  )
  if (!input) throw new Error('The real show-window shortcut edit input was not rendered.')
  return input
}

async function editShowWindowShortcut(
  mounted: ReturnType<typeof mountGeneralSettingsHost>,
  newKey: string,
): Promise<HTMLInputElement> {
  requireEditButton(mounted.host).click()
  await nextTick()

  const input = requireEditInput(mounted.host)
  expect(input.value).toBe(SYNTHETIC_SHOW_WINDOW_SHORTCUT)
  await mounted.wrapper.find('.fun-shortcut-input input.setting-input').setValue(newKey)
  await nextTick()
  expect(input.value).toBe(newKey)
  return input
}

function generalSettingsEventsSnapshot(
  mounted: ReturnType<typeof mountGeneralSettingsHost>,
): string {
  return JSON.stringify(mounted.general.emitted('update:settings') ?? [])
}

function parentUpdatesSnapshot(mounted: ReturnType<typeof mountGeneralSettingsHost>): string {
  return JSON.stringify(mounted.parentUpdates)
}

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    success: notificationSuccess.mock.calls,
    error: notificationError.mock.calls,
  })
}

function inputSnapshot(input: HTMLInputElement) {
  return { connected: input.isConnected, value: input.value }
}

async function drainDeferredWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

type MountedGeneralSettingsHost = ReturnType<typeof mountGeneralSettingsHost>
type ShowWindowShortcutApiMock = ReturnType<typeof createElectronApi>

type LateEditBaseline = {
  api: ShowWindowShortcutApiMock
  instanceA: MountedGeneralSettingsHost
  instanceB: MountedGeneralSettingsHost
  inputB: HTMLInputElement
  settingsA: string
  settingsB: string
  generalEventsA: string
  generalEventsB: string
  parentUpdatesA: string
  parentUpdatesB: string
  nativeCalls: string
  notificationCalls: string
  successCount: number
  errorCount: number
  inputBPresentation: ReturnType<typeof inputSnapshot>
}

async function establishUnmountedAAndSuccessfulB(
  resultA: DeferredShowWindowShortcut,
  resultB: DeferredShowWindowShortcut,
): Promise<LateEditBaseline> {
  const api = createElectronApi([resultA.promise, resultB.promise])
  const instanceA = mountGeneralSettingsHost()
  const inputA = await editShowWindowShortcut(instanceA, SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)

  expect(instanceA.general.emitted('update:settings')).toEqual([
    [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
  ])
  expect(instanceA.parentUpdates).toEqual([
    { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
  ])
  expect(instanceA.settings.showWindowShortcut).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
  expect(api.updateShowWindowShortcut.mock.calls).toEqual([
    [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
  ])
  expect(notificationSuccess).not.toHaveBeenCalled()
  expect(notificationError).not.toHaveBeenCalled()

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(inputA.isConnected).toBe(false)

  const instanceB = mountGeneralSettingsHost()
  const inputB = await editShowWindowShortcut(instanceB, SYNTHETIC_B_SHOW_WINDOW_SHORTCUT)
  expect(instanceB.general.emitted('update:settings')).toEqual([
    [{ key: 'showWindowShortcut', value: SYNTHETIC_B_SHOW_WINDOW_SHORTCUT }],
  ])
  expect(instanceB.parentUpdates).toEqual([
    { key: 'showWindowShortcut', value: SYNTHETIC_B_SHOW_WINDOW_SHORTCUT },
  ])
  expect(instanceB.settings.showWindowShortcut).toBe(SYNTHETIC_B_SHOW_WINDOW_SHORTCUT)
  expect(api.updateShowWindowShortcut.mock.calls).toEqual([
    [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    [SYNTHETIC_B_SHOW_WINDOW_SHORTCUT],
  ])
  expect(notificationSuccess).not.toHaveBeenCalled()
  expect(notificationError).not.toHaveBeenCalled()

  const successCountBeforeB = notificationSuccess.mock.calls.length
  const errorCountBeforeB = notificationError.mock.calls.length
  resultB.resolve({ success: true })
  await drainDeferredWork()

  expect(notificationSuccess.mock.calls.slice(successCountBeforeB)).toEqual([[
    localized('settings.general.showWindowShortcutUpdated'),
    localized('settings.general.showWindowShortcutSet', {
      key: SYNTHETIC_B_SHOW_WINDOW_SHORTCUT,
    }),
  ]])
  expect(notificationError).toHaveBeenCalledTimes(errorCountBeforeB)
  expect(instanceB.general.emitted('update:settings')).toEqual([
    [{ key: 'showWindowShortcut', value: SYNTHETIC_B_SHOW_WINDOW_SHORTCUT }],
  ])
  expect(instanceB.parentUpdates).toEqual([
    { key: 'showWindowShortcut', value: SYNTHETIC_B_SHOW_WINDOW_SHORTCUT },
  ])
  expect(api.updateShowWindowShortcut.mock.calls).toEqual([
    [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    [SYNTHETIC_B_SHOW_WINDOW_SHORTCUT],
  ])

  return {
    api,
    instanceA,
    instanceB,
    inputB,
    settingsA: instanceA.settings.showWindowShortcut,
    settingsB: instanceB.settings.showWindowShortcut,
    generalEventsA: generalSettingsEventsSnapshot(instanceA),
    generalEventsB: generalSettingsEventsSnapshot(instanceB),
    parentUpdatesA: parentUpdatesSnapshot(instanceA),
    parentUpdatesB: parentUpdatesSnapshot(instanceB),
    nativeCalls: JSON.stringify(api.updateShowWindowShortcut.mock.calls),
    notificationCalls: notificationServiceCallSnapshot(),
    successCount: notificationSuccess.mock.calls.length,
    errorCount: notificationError.mock.calls.length,
    inputBPresentation: inputSnapshot(inputB),
  }
}

beforeEach(() => {
  originalLocale = i18n.global.locale.value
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
    i18n.global.locale.value = originalLocale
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
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    rememberCleanupFailure(error)
  }

  if (hasCleanupFailure) throw firstCleanupFailure
})

describe('GeneralSettings show-window shortcut edit lifecycle', () => {
  it('sends a real edited key through the parent host and notifies only after native success', async () => {
    const result = deferredShowWindowShortcut()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettingsHost()
    const successCountAtStart = notificationSuccess.mock.calls.length
    const errorCountAtStart = notificationError.mock.calls.length
    const input = await editShowWindowShortcut(mounted, SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)

    expect(mounted.general.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
    expect(mounted.parentUpdates).toEqual([
      { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
    ])
    expect(mounted.settings.showWindowShortcut).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCountAtStart)
    expect(notificationError).toHaveBeenCalledTimes(errorCountAtStart)

    result.resolve({ success: true })
    await drainDeferredWork()

    expect(notificationSuccess.mock.calls.slice(successCountAtStart)).toEqual([[
      localized('settings.general.showWindowShortcutUpdated'),
      localized('settings.general.showWindowShortcutSet', {
        key: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT,
      }),
    ]])
    expect(notificationError).toHaveBeenCalledTimes(errorCountAtStart)
    expect(mounted.general.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
    expect(mounted.parentUpdates).toEqual([
      { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
    ])
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(mounted.settings.showWindowShortcut).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(input.value).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
  })

  it('characterizes the current parent value emitted again after native reports false', async () => {
    const controlledError = 'controlled show-window shortcut failure'
    const result = deferredShowWindowShortcut()
    const api = createElectronApi([result.promise])
    const mounted = mountGeneralSettingsHost()
    const successCountAtStart = notificationSuccess.mock.calls.length
    const errorCountAtStart = notificationError.mock.calls.length
    const input = await editShowWindowShortcut(mounted, SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)

    expect(mounted.general.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
    expect(mounted.parentUpdates).toEqual([
      { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
    ])
    expect(mounted.settings.showWindowShortcut).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCountAtStart)
    expect(notificationError).toHaveBeenCalledTimes(errorCountAtStart)

    result.resolve({ success: false, error: controlledError })
    await drainDeferredWork()

    expect(notificationError.mock.calls.slice(errorCountAtStart)).toEqual([[
      localized('messages.error'),
      controlledError,
    ]])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCountAtStart)
    expect(mounted.general.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
    expect(mounted.parentUpdates).toEqual([
      { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
      { key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT },
    ])
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(mounted.settings.showWindowShortcut).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(input.value).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
  })

  it('ignores A success after real unmount while independent B succeeds through the edit DOM', async () => {
    const resultA = deferredShowWindowShortcut()
    const resultB = deferredShowWindowShortcut()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: true })
    await drainDeferredWork()

    expect(generalSettingsEventsSnapshot(baseline.instanceA)).toBe(baseline.generalEventsA)
    expect(generalSettingsEventsSnapshot(baseline.instanceB)).toBe(baseline.generalEventsB)
    expect(parentUpdatesSnapshot(baseline.instanceA)).toBe(baseline.parentUpdatesA)
    expect(parentUpdatesSnapshot(baseline.instanceB)).toBe(baseline.parentUpdatesB)
    expect(baseline.instanceA.settings.showWindowShortcut).toBe(baseline.settingsA)
    expect(baseline.instanceB.settings.showWindowShortcut).toBe(baseline.settingsB)
    expect(JSON.stringify(baseline.api.updateShowWindowShortcut.mock.calls))
      .toBe(baseline.nativeCalls)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCalls)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.successCount)
    expect(notificationError).toHaveBeenCalledTimes(baseline.errorCount)
    expect(inputSnapshot(baseline.inputB)).toEqual(baseline.inputBPresentation)
  })

  it('ignores A false after real unmount without an error, parent update, or B change', async () => {
    const resultA = deferredShowWindowShortcut()
    const resultB = deferredShowWindowShortcut()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: false, error: 'late controlled show-window shortcut failure' })
    await drainDeferredWork()

    expect(generalSettingsEventsSnapshot(baseline.instanceA)).toBe(baseline.generalEventsA)
    expect(generalSettingsEventsSnapshot(baseline.instanceB)).toBe(baseline.generalEventsB)
    expect(parentUpdatesSnapshot(baseline.instanceA)).toBe(baseline.parentUpdatesA)
    expect(parentUpdatesSnapshot(baseline.instanceB)).toBe(baseline.parentUpdatesB)
    expect(baseline.instanceA.settings.showWindowShortcut).toBe(baseline.settingsA)
    expect(baseline.instanceB.settings.showWindowShortcut).toBe(baseline.settingsB)
    expect(JSON.stringify(baseline.api.updateShowWindowShortcut.mock.calls))
      .toBe(baseline.nativeCalls)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCalls)
    expect(notificationSuccess).toHaveBeenCalledTimes(baseline.successCount)
    expect(notificationError).toHaveBeenCalledTimes(baseline.errorCount)
    expect(inputSnapshot(baseline.inputB)).toEqual(baseline.inputBPresentation)
  })
})
