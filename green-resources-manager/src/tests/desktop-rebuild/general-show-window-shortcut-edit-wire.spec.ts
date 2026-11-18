import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import FunShortcutInput from '../../fun-ui/data-input/ShortcutInput/FunShortcutInput.vue'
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

const SYNTHETIC_SHOW_WINDOW_SHORTCUT = 'Ctrl+Shift+F11'
const SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT = 'Ctrl+Alt+F11'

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
  AppIcon: true,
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

function ownMount(wrapper: { unmount: () => void }, host: HTMLElement): void {
  let mounted = true
  ownedMountCleanups.push(() => {
    if (!mounted) return
    mounted = false
    try {
      wrapper.unmount()
    } finally {
      host.remove()
    }
  })
}

function mountShortcutInput() {
  const { host, mountPoint } = createOwnedHost()
  try {
    const wrapper = mount(FunShortcutInput, {
      attachTo: mountPoint,
      props: {
        modelValue: SYNTHETIC_SHOW_WINDOW_SHORTCUT,
        defaultShortcut: 'F2',
      },
      global: { stubs: { AppIcon: true } },
    })
    ownMount(wrapper, host)
    return { wrapper, host }
  } catch (error) {
    host.remove()
    throw error
  }
}

function mountGeneralSettings() {
  const { host, mountPoint } = createOwnedHost()
  try {
    const wrapper = mount(GeneralSettings, {
      attachTo: mountPoint,
      props: { settings: makeSettings() },
      global: {
        plugins: [i18n],
        stubs: generalSettingsStubs,
      },
    })
    ownMount(wrapper, host)
    return { wrapper, host }
  } catch (error) {
    host.remove()
    throw error
  }
}

function installElectronApi(api: ShowWindowShortcutApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function createElectronApi(result: Promise<ShowWindowShortcutResult>) {
  const updateShowWindowShortcut = vi.fn(
    (_newKey: string): Promise<ShowWindowShortcutResult> => result,
  )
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

async function drainDeferredWork(): Promise<void> {
  await flushPromises()
  await nextTick()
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

describe('show-window shortcut edit event wiring', () => {
  it('emits only the v-model update from the real nonempty shortcut editor DOM', async () => {
    const mounted = mountShortcutInput()
    const editButton = mounted.host.querySelector<HTMLButtonElement>(
      '.fun-shortcut-input button.btn-edit-shortcut',
    )

    if (!editButton) throw new Error('The real shortcut editor button was not rendered.')
    expect(mounted.host.querySelector('.shortcut-display')).not.toBeNull()

    editButton.click()
    await nextTick()

    expect(mounted.host.querySelector('.shortcut-display')).toBeNull()
    const input = mounted.host.querySelector<HTMLInputElement>(
      '.fun-shortcut-input input.setting-input',
    )
    if (!input) throw new Error('The real shortcut editor input was not rendered.')
    expect(input.value).toBe(SYNTHETIC_SHOW_WINDOW_SHORTCUT)

    await mounted.wrapper.find('input.setting-input').setValue(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)

    expect(input.value).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(mounted.wrapper.emitted('shortcut-changed')).toBeUndefined()
  })

  it('routes the real General edit event to native and reports success only after its result', async () => {
    const result = deferredShowWindowShortcut()
    const api = createElectronApi(result.promise)
    const mounted = mountGeneralSettings()
    const editButton = mounted.host.querySelector<HTMLButtonElement>(
      '.fun-shortcut-input button.btn-edit-shortcut',
    )
    const successCallsAtStart = notificationSuccess.mock.calls.length
    const errorCallsAtStart = notificationError.mock.calls.length

    if (!editButton) throw new Error('The enabled General shortcut edit button was not rendered.')
    editButton.click()
    await nextTick()

    const input = mounted.host.querySelector<HTMLInputElement>(
      '.fun-shortcut-input input.setting-input',
    )
    if (!input) throw new Error('The enabled General shortcut edit input was not rendered.')
    await mounted.wrapper.find('.fun-shortcut-input input.setting-input')
      .setValue(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)

    expect(input.value).toBe(SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT)
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(notificationSuccess).toHaveBeenCalledTimes(successCallsAtStart)
    expect(notificationError).toHaveBeenCalledTimes(errorCallsAtStart)

    result.resolve({ success: true })
    await drainDeferredWork()

    expect(notificationSuccess.mock.calls.slice(successCallsAtStart)).toEqual([[
      localized('settings.general.showWindowShortcutUpdated'),
      localized('settings.general.showWindowShortcutSet', {
        key: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT,
      }),
    ]])
    expect(notificationError).toHaveBeenCalledTimes(errorCallsAtStart)
    expect(api.updateShowWindowShortcut.mock.calls).toEqual([
      [SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT],
    ])
    expect(mounted.wrapper.emitted('update:settings')).toEqual([
      [{ key: 'showWindowShortcut', value: SYNTHETIC_NEW_SHOW_WINDOW_SHORTCUT }],
    ])
  })
})
