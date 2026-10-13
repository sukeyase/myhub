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

const INITIAL_SAFETY_KEY_URL = 'https://example.invalid/initial-safety-key'
const LIVE_SUCCESS_URL = 'https://example.invalid/live-success'
const LIVE_FALSE_URL = 'https://example.invalid/live-false'
const LATE_A_URL = 'https://example.invalid/late-a'
const LIVE_B_URL = 'https://example.invalid/live-b'
const SYNTHETIC_SAFETY_KEY_SHORTCUT = 'Ctrl+Shift+F10'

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
    safetyKeyEnabled: true,
    safetyKeyUrl: INITIAL_SAFETY_KEY_URL,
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

type MountedGeneralSettings = ReturnType<typeof mountGeneralSettings>

function requireSafetyKeyUrlInput(mounted: MountedGeneralSettings) {
  const expectedTitle = localized('settings.general.safetyKeyUrl')
  const title = Array.from(mounted.host.querySelectorAll<HTMLElement>('.setting-title'))
    .find((candidate) => candidate.textContent?.trim() === expectedTitle)
  if (!title) throw new Error('The rendered safety-key URL input title was not found.')

  const inputId = title.closest('label')?.getAttribute('for')
  if (!inputId) throw new Error('The rendered safety-key URL label has no input reference.')

  const input = mounted.wrapper.find<HTMLInputElement>('input[id="' + inputId + '"].setting-input')
  if (!input.exists()) throw new Error('The real safety-key URL input was not found.')
  return input
}

async function setSafetyKeyUrlThroughInput(mounted: MountedGeneralSettings, url: string) {
  const input = requireSafetyKeyUrlInput(mounted)
  expect(input.element.isConnected).toBe(true)
  expect(input.element.classList.contains('setting-input')).toBe(true)
  await input.setValue(url)
  await nextTick()
  return input
}

type PartialSafetyKeyApi = {
  setSafetyKey: (enabled: boolean, url: string, shortcut: string) => Promise<SafetyKeyResult>
}

function installElectronApi(api: PartialSafetyKeyApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function createElectronApi(pendingResults: Array<Promise<SafetyKeyResult>>) {
  let requestIndex = 0
  const setSafetyKey = vi.fn(
    (enabled: boolean, url: string, shortcut: string): Promise<SafetyKeyResult> => {
      const pending = pendingResults[requestIndex]
      requestIndex += 1
      if (!pending) {
        return Promise.resolve({ success: false, error: 'Unexpected setSafetyKey request' })
      }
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

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    toast: notificationToast.mock.calls,
    success: notificationSuccess.mock.calls,
    error: notificationError.mock.calls,
    info: notificationInfo.mock.calls,
  })
}

function settingsEventsSnapshot(wrapper: MountedGeneralSettings['wrapper']): string {
  return JSON.stringify(wrapper.emitted('update:settings') ?? [])
}

function inputPresentationSnapshot(
  mounted: MountedGeneralSettings,
  input: ReturnType<typeof requireSafetyKeyUrlInput>,
) {
  const label = Array.from(mounted.host.querySelectorAll('label'))
    .find((candidate) => candidate.htmlFor === input.element.id)
  return {
    hostConnected: mounted.host.isConnected,
    inputConnected: input.element.isConnected,
    inputId: input.element.id,
    value: input.element.value,
    placeholder: input.element.placeholder,
    disabled: input.element.disabled,
    readOnly: input.element.readOnly,
    title: label?.querySelector('.setting-title')?.textContent?.trim() ?? null,
  }
}

async function drainDeferredWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

type SafetyKeyApi = ReturnType<typeof createElectronApi>

type LateSafetyKeyBaseline = {
  api: SafetyKeyApi
  events: SafetyKeyChangedDetail[]
  instanceA: MountedGeneralSettings
  instanceB: MountedGeneralSettings
  inputA: ReturnType<typeof requireSafetyKeyUrlInput>
  inputB: ReturnType<typeof requireSafetyKeyUrlInput>
  targetEventsAtBaseline: string
  settingsAAtBaseline: string
  settingsBAtBaseline: string
  nativeCallsAtBaseline: string
  notificationCallsAtBaseline: string
  inputAAtBaseline: ReturnType<typeof inputPresentationSnapshot>
  inputBAtBaseline: ReturnType<typeof inputPresentationSnapshot>
}

async function establishUnmountedAAndSuccessfulB(
  resultA: DeferredSafetyKey,
  resultB: DeferredSafetyKey,
): Promise<LateSafetyKeyBaseline> {
  const events = listenForSafetyKeyChanged()
  const api = createElectronApi([resultA.promise, resultB.promise])
  const notificationCallsAtStart = notificationServiceCallSnapshot()
  const instanceA = mountGeneralSettings()
  const inputA = await setSafetyKeyUrlThroughInput(instanceA, LATE_A_URL)

  expect(api.setSafetyKey.mock.calls).toEqual([[
    true,
    LATE_A_URL,
    SYNTHETIC_SAFETY_KEY_SHORTCUT,
  ]])
  expect(instanceA.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'safetyKeyUrl', value: LATE_A_URL }],
  ])
  expect(events).toEqual([])
  expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(inputA.element.isConnected).toBe(false)

  const instanceB = mountGeneralSettings()
  const inputB = await setSafetyKeyUrlThroughInput(instanceB, LIVE_B_URL)

  expect(api.setSafetyKey.mock.calls).toEqual([
    [true, LATE_A_URL, SYNTHETIC_SAFETY_KEY_SHORTCUT],
    [true, LIVE_B_URL, SYNTHETIC_SAFETY_KEY_SHORTCUT],
  ])
  expect(instanceB.wrapper.emitted('update:settings')).toEqual([
    [{ key: 'safetyKeyUrl', value: LIVE_B_URL }],
  ])
  expect(events).toEqual([])
  expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)

  resultB.resolve({ success: true })
  await drainDeferredWork()

  expect(events).toEqual([{ enabled: true, url: LIVE_B_URL }])
  expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)

  return {
    api,
    events,
    instanceA,
    instanceB,
    inputA,
    inputB,
    targetEventsAtBaseline: JSON.stringify(events),
    settingsAAtBaseline: settingsEventsSnapshot(instanceA.wrapper),
    settingsBAtBaseline: settingsEventsSnapshot(instanceB.wrapper),
    nativeCallsAtBaseline: JSON.stringify(api.setSafetyKey.mock.calls),
    notificationCallsAtBaseline: notificationServiceCallSnapshot(),
    inputAAtBaseline: inputPresentationSnapshot(instanceA, inputA),
    inputBAtBaseline: inputPresentationSnapshot(instanceB, inputB),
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
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    rememberCleanupFailure(error)
  }

  if (hasCleanupFailure) throw firstCleanupFailure
})

describe('GeneralSettings safety-key URL request lifecycle', () => {
  it('dispatches the URL event once after the live three-argument native request succeeds', async () => {
    const events = listenForSafetyKeyChanged()
    const result = deferredSafetyKey()
    const api = createElectronApi([result.promise])
    const notificationCallsAtStart = notificationServiceCallSnapshot()
    const mounted = mountGeneralSettings()
    await setSafetyKeyUrlThroughInput(mounted, LIVE_SUCCESS_URL)

    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      LIVE_SUCCESS_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyUrl', value: LIVE_SUCCESS_URL }],
    ])
    expect(events).toEqual([])
    expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)

    result.resolve({ success: true })
    await drainDeferredWork()

    expect(events).toEqual([{ enabled: true, url: LIVE_SUCCESS_URL }])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyUrl', value: LIVE_SUCCESS_URL }],
    ])
    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      LIVE_SUCCESS_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)
  })

  it('preserves the existing live false-result event without notifications or rollback', async () => {
    const events = listenForSafetyKeyChanged()
    const result = deferredSafetyKey()
    const api = createElectronApi([result.promise])
    const notificationCallsAtStart = notificationServiceCallSnapshot()
    const mounted = mountGeneralSettings()
    await setSafetyKeyUrlThroughInput(mounted, LIVE_FALSE_URL)

    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      LIVE_FALSE_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyUrl', value: LIVE_FALSE_URL }],
    ])
    expect(events).toEqual([])
    expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)

    result.resolve({ success: false, error: 'controlled URL update failure' })
    await drainDeferredWork()

    expect(events).toEqual([{ enabled: true, url: LIVE_FALSE_URL }])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'safetyKeyUrl', value: LIVE_FALSE_URL }],
    ])
    expect(api.setSafetyKey.mock.calls).toEqual([[
      true,
      LIVE_FALSE_URL,
      SYNTHETIC_SAFETY_KEY_SHORTCUT,
    ]])
    expect(notificationServiceCallSnapshot()).toBe(notificationCallsAtStart)
  })

  it('ignores late A success after real unmount while independent B succeeds through its URL input', async () => {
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
    expect(inputPresentationSnapshot(baseline.instanceA, baseline.inputA)).toEqual(baseline.inputAAtBaseline)
    expect(inputPresentationSnapshot(baseline.instanceB, baseline.inputB)).toEqual(baseline.inputBAtBaseline)
  })

  it('ignores late A false result after real unmount without altering A, B, notifications, or native calls', async () => {
    const resultA = deferredSafetyKey()
    const resultB = deferredSafetyKey()
    const baseline = await establishUnmountedAAndSuccessfulB(resultA, resultB)

    resultA.resolve({ success: false, error: 'late controlled URL update failure' })
    await drainDeferredWork()

    expect(JSON.stringify(baseline.events)).toBe(baseline.targetEventsAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceA.wrapper)).toBe(baseline.settingsAAtBaseline)
    expect(settingsEventsSnapshot(baseline.instanceB.wrapper)).toBe(baseline.settingsBAtBaseline)
    expect(JSON.stringify(baseline.api.setSafetyKey.mock.calls)).toBe(baseline.nativeCallsAtBaseline)
    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCallsAtBaseline)
    expect(inputPresentationSnapshot(baseline.instanceA, baseline.inputA)).toEqual(baseline.inputAAtBaseline)
    expect(inputPresentationSnapshot(baseline.instanceB, baseline.inputB)).toEqual(baseline.inputBAtBaseline)
  })
})

