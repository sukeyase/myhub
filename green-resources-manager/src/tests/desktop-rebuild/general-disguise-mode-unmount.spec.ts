import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import SettingToggle from '../../components/settings/SettingToggle.vue'
import FunSwitch from '../../fun-ui/basic/Switch/FunSwitch.vue'
// Keep the static spy on the same resolved module used by GeneralSettings's dynamic import.
import disguiseManager from '../../utils/DisguiseManager.js'
import i18n from '../../locales'

type SettingsState = {
  theme: string
  autoStart: boolean
  minimizeToTray: boolean
  disguiseMode: boolean
  safetyKeyEnabled: boolean
  safetyKeyUrl: string
  safetyKeyShortcut: string
  recommendations: { enabled: boolean }
  showWindowShortcutEnabled: boolean
  showWindowShortcut: string
  saveDataLocation: string
  saveDataPath: string
  autoBackupEnabled: boolean
  autoBackupInterval: number
  maxBackupCount: number
  [key: string]: unknown
}

type SettingsUpdate = { key: string; value: unknown }
type DisguiseModeDetail = { enabled: unknown }
type EffectSnapshot = {
  clearCacheCalls: number
  events: unknown[]
  successCalls: Array<[unknown, unknown]>
}
type EffectDelta = {
  clearCacheCalls: number
  events: unknown[]
  successCalls: Array<[unknown, unknown]>
}
type ParentSnapshot = {
  disguiseMode: boolean
  updates: SettingsUpdate[]
  generalEvents: unknown
}
type ParentHostStateSnapshot = {
  disguiseMode: boolean
  updates: SettingsUpdate[]
}
type MountedGeneralSettingsHost = ReturnType<typeof mountGeneralSettingsHost>

const {
  alertError,
  alertWarning,
  notificationToast,
  notificationSuccess,
  notificationError,
  notificationInfo,
  saveManagerSetDataDirectory,
  saveManagerSaveSettings,
  appearanceApplyThemeOnly,
  appearanceGetResolvedTheme,
  appearanceGetAppearance,
} = vi.hoisted(() => ({
  alertError: vi.fn(),
  alertWarning: vi.fn(),
  notificationToast: vi.fn(),
  notificationSuccess: vi.fn(),
  notificationError: vi.fn(),
  notificationInfo: vi.fn(),
  saveManagerSetDataDirectory: vi.fn(),
  saveManagerSaveSettings: vi.fn(),
  appearanceApplyThemeOnly: vi.fn(),
  appearanceGetResolvedTheme: vi.fn(),
  appearanceGetAppearance: vi.fn(),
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

vi.mock('../../composables/useAppearance', () => ({
  default: {
    applyThemeOnly: appearanceApplyThemeOnly,
    getResolvedTheme: appearanceGetResolvedTheme,
    getAppearance: appearanceGetAppearance,
  },
}))

const generalSettingsStubs = {
  SettingSelect: true,
  SettingInput: true,
  SettingSlider: true,
  SettingFilePicker: true,
  DatabaseSnapshotSettings: true,
  FunShortcutInput: true,
  AppIcon: true,
}

const NO_DISGUISE_EFFECTS: EffectDelta = {
  clearCacheCalls: 0,
  events: [],
  successCalls: [],
}

const ownedMountCleanups: Array<() => void> = []
const disguiseModeEvents: DisguiseModeDetail[] = []
const nonTargetElectronCalls: Array<{ method: string; args: unknown[] }> = []
const reservedBackgroundProviderStatus = {
  ok: true,
  provider: 'wallpaper-engine',
  phase: 'reserved',
  enabled: false,
  fallback: 'static',
  capabilities: { launch: false, embed: false },
} as const
const getBackgroundProviderStatus = vi.fn(async () => reservedBackgroundProviderStatus)
let mountedGeneralSettingsCount = 0

let originalLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let ownedDisguiseModeListener: EventListener | undefined

function makeSettings(disguiseMode: boolean): SettingsState {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode,
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
    safetyKeyShortcut: 'Esc',
    recommendations: { enabled: false },
    showWindowShortcutEnabled: false,
    showWindowShortcut: 'F2',
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
  }
}

function createOwnedHost() {
  const host = document.createElement('div')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)
  return { host, mountPoint }
}

function mountGeneralSettingsHost(initialDisguiseMode: boolean) {
  const { host, mountPoint } = createOwnedHost()
  const settings = ref(makeSettings(initialDisguiseMode))
  const parentUpdates: SettingsUpdate[] = []

  const handleSettingsUpdate = (update: SettingsUpdate) => {
    parentUpdates.push({ key: update.key, value: update.value })
    const nextSettings: SettingsState = { ...settings.value }
    nextSettings[update.key] = update.value
    settings.value = nextSettings
  }

  const SettingsHost = defineComponent({
    name: 'GeneralDisguiseModeHost',
    setup() {
      return () => h(GeneralSettings, {
        settings: settings.value,
        'onUpdate:settings': handleSettingsUpdate,
      })
    },
  })

  let wrapper: ReturnType<typeof mount>
  try {
    wrapper = mount(SettingsHost, {
      attachTo: mountPoint,
      global: {
        plugins: [i18n],
        components: { 'fun-switch': FunSwitch },
        stubs: generalSettingsStubs,
      },
    })
  } catch (error) {
    host.remove()
    throw error
  }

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
  mountedGeneralSettingsCount += 1
  expectBackgroundProviderStatusReads(mountedGeneralSettingsCount)

  return { wrapper, general, host, settings, parentUpdates, cleanup }
}

function localized(key: string): string {
  return String(i18n.global.t(key))
}

function installUnusedElectronApi(): void {
  const methods = new Map<string, (...args: unknown[]) => void>()
  const api = new Proxy({}, {
    get(_target, property) {
      if (typeof property !== 'string' || property === 'then') return undefined
      if (property === 'getBackgroundProviderStatus') return getBackgroundProviderStatus
      let method = methods.get(property)
      if (!method) {
        method = (...args: unknown[]) => {
          nonTargetElectronCalls.push({ method: property, args })
        }
        methods.set(property, method)
      }
      return method
    },
  }) as unknown as NonNullable<Window['electronAPI']>

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function expectBackgroundProviderStatusReads(expectedCount: number): void {
  expect(getBackgroundProviderStatus).toHaveBeenCalledTimes(expectedCount)
  for (const args of getBackgroundProviderStatus.mock.calls) {
    expect(args).toEqual([])
  }
}

function findRealDisguiseModeInput(mounted: MountedGeneralSettingsHost): HTMLInputElement {
  const title = localized('settings.disguiseMode.title')
  const realToggleComponents = mounted.wrapper
    .findAllComponents(SettingToggle)
    .filter((toggle) => toggle.props('title') === title)

  expect(realToggleComponents).toHaveLength(1)
  const realToggle = realToggleComponents[0]
  if (!realToggle) throw new Error('The real disguise-mode SettingToggle was not found.')
  expect(realToggle.props('modelValue')).toBe(mounted.settings.value.disguiseMode)
  expect(realToggle.findComponent(FunSwitch).exists()).toBe(true)

  const rows = Array.from(mounted.host.querySelectorAll<HTMLElement>('.setting-item'))
    .filter((row) => row.querySelector('.setting-title')?.textContent?.trim() === title)
  expect(rows).toHaveLength(1)

  const row = rows[0]
  if (!row) throw new Error('The localized disguise-mode setting row was not found.')
  const label = row.querySelector<HTMLLabelElement>('label.setting-label')
  expect(label).not.toBeNull()
  expect(label?.htmlFor).toBeTruthy()

  const checkboxes = Array.from(row.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
  expect(checkboxes).toHaveLength(1)
  const input = checkboxes[0]
  if (!input) throw new Error('The real disguise-mode checkbox was not found.')
  expect(input.id).toBe(label?.htmlFor)
  expect(input.checked).toBe(mounted.settings.value.disguiseMode)
  return input
}

function clickRealDisguiseModeInput(mounted: MountedGeneralSettingsHost): HTMLInputElement {
  const input = findRealDisguiseModeInput(mounted)
  expect(input.isConnected).toBe(true)
  input.click()
  return input
}

function parentHostStateSnapshot(mounted: MountedGeneralSettingsHost): ParentHostStateSnapshot {
  return {
    disguiseMode: mounted.settings.value.disguiseMode,
    updates: mounted.parentUpdates.map((update) => ({ key: update.key, value: update.value })),
  }
}

function parentSnapshot(mounted: MountedGeneralSettingsHost): ParentSnapshot {
  return {
    ...parentHostStateSnapshot(mounted),
    generalEvents: mounted.general.emitted('update:settings') ?? [],
  }
}

function expectParentApplied(
  mounted: MountedGeneralSettingsHost,
  input: HTMLInputElement,
  enabled: boolean,
): void {
  const event = { key: 'disguiseMode', value: enabled }
  expect(parentSnapshot(mounted)).toEqual({
    disguiseMode: enabled,
    updates: [event],
    generalEvents: [[event]],
  })
  expect(input.checked).toBe(enabled)
}

function clearCacheCallCount(): number {
  return vi.mocked(disguiseManager.clearCache).mock.calls.length
}

function captureEffects(): EffectSnapshot {
  return {
    clearCacheCalls: clearCacheCallCount(),
    events: disguiseModeEvents.map(({ enabled }) => enabled),
    successCalls: notificationSuccess.mock.calls.map(
      ([title, body]): [unknown, unknown] => [title, body],
    ),
  }
}

function effectsBetween(before: EffectSnapshot, after: EffectSnapshot): EffectDelta {
  return {
    clearCacheCalls: after.clearCacheCalls - before.clearCacheCalls,
    events: after.events.slice(before.events.length),
    successCalls: after.successCalls.slice(before.successCalls.length),
  }
}

function expectedDisguiseEffects(enabled: boolean): EffectDelta {
  return {
    clearCacheCalls: 1,
    events: [enabled],
    successCalls: [[
      localized('settings.general.disguiseModeUpdated'),
      localized(enabled
        ? 'settings.general.disguiseModeEnabled'
        : 'settings.general.disguiseModeDisabled'),
    ] as [unknown, unknown]],
  }
}

function expectNoUnrelatedEffects(): void {
  expect(notificationToast).not.toHaveBeenCalled()
  expect(notificationError).not.toHaveBeenCalled()
  expect(notificationInfo).not.toHaveBeenCalled()
  expect(alertError).not.toHaveBeenCalled()
  expect(alertWarning).not.toHaveBeenCalled()
  expect(saveManagerSetDataDirectory).not.toHaveBeenCalled()
  expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  expect(appearanceApplyThemeOnly).not.toHaveBeenCalled()
  expect(appearanceGetResolvedTheme).not.toHaveBeenCalled()
  expect(appearanceGetAppearance).not.toHaveBeenCalled()
  expectBackgroundProviderStatusReads(mountedGeneralSettingsCount)
  expect(nonTargetElectronCalls).toEqual([])
}

async function drainNaturalImport(): Promise<void> {
  await flushPromises()
  await nextTick()
}

beforeEach(() => {
  originalLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')

  disguiseModeEvents.length = 0
  nonTargetElectronCalls.length = 0
  getBackgroundProviderStatus.mockClear()
  mountedGeneralSettingsCount = 0
  alertError.mockClear()
  alertWarning.mockClear()
  notificationToast.mockClear()
  notificationSuccess.mockClear()
  notificationError.mockClear()
  notificationInfo.mockClear()
  saveManagerSetDataDirectory.mockClear()
  saveManagerSaveSettings.mockClear()
  appearanceApplyThemeOnly.mockClear()
  appearanceGetResolvedTheme.mockClear()
  appearanceGetAppearance.mockClear()

  // vi.spyOn keeps the real singleton method as the implementation.
  vi.spyOn(disguiseManager, 'clearCache')
  installUnusedElectronApi()

  ownedDisguiseModeListener = (event: Event) => {
    const detail = (event as CustomEvent<DisguiseModeDetail>).detail
    disguiseModeEvents.push({ enabled: detail?.enabled })
  }
  window.addEventListener('disguise-mode-changed', ownedDisguiseModeListener)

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

  try {
    await drainNaturalImport()
  } catch (error) {
    rememberCleanupFailure(error)
  }
  ownedMountCleanups.length = 0

  try {
    if (ownedDisguiseModeListener) {
      window.removeEventListener('disguise-mode-changed', ownedDisguiseModeListener)
    }
  } catch (error) {
    rememberCleanupFailure(error)
  }
  ownedDisguiseModeListener = undefined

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

describe('GeneralSettings disguise mode lifecycle', () => {
  it('enables disguise mode through the real switch and reports the localized success', async () => {
    const mounted = mountGeneralSettingsHost(false)
    const before = captureEffects()
    const input = clickRealDisguiseModeInput(mounted)

    expectParentApplied(mounted, input, true)
    expect(effectsBetween(before, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)

    await drainNaturalImport()

    expect(input.isConnected).toBe(true)
    expect(input.checked).toBe(true)
    expect(findRealDisguiseModeInput(mounted).checked).toBe(true)
    expectParentApplied(mounted, input, true)
    expect(effectsBetween(before, captureEffects())).toEqual(expectedDisguiseEffects(true))
    expectNoUnrelatedEffects()
  })

  it('disables disguise mode through the real switch and reports the localized success', async () => {
    const mounted = mountGeneralSettingsHost(true)
    const before = captureEffects()
    const input = clickRealDisguiseModeInput(mounted)

    expectParentApplied(mounted, input, false)
    expect(effectsBetween(before, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)

    await drainNaturalImport()

    expect(input.isConnected).toBe(true)
    expect(input.checked).toBe(false)
    expect(findRealDisguiseModeInput(mounted).checked).toBe(false)
    expectParentApplied(mounted, input, false)
    expect(effectsBetween(before, captureEffects())).toEqual(expectedDisguiseEffects(false))
    expectNoUnrelatedEffects()
  })

  it('keeps a late unmounted enable from affecting the manager while a live disable remains independent', async () => {
    const beforeA = captureEffects()
    const instanceA = mountGeneralSettingsHost(false)
    const inputA = clickRealDisguiseModeInput(instanceA)

    expectParentApplied(instanceA, inputA, true)
    expect(effectsBetween(beforeA, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)
    const parentHostAtUnmountA = parentHostStateSnapshot(instanceA)

    // Unmount in the same call stack as the real native click, before awaiting the shared import.
    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)
    expect(inputA.isConnected).toBe(false)

    await drainNaturalImport()

    const effectsAfterAImport = captureEffects()
    const lateAEffects = effectsBetween(beforeA, effectsAfterAImport)
    const parentAfterAImport = parentHostStateSnapshot(instanceA)

    const instanceB = mountGeneralSettingsHost(true)
    const inputB = findRealDisguiseModeInput(instanceB)
    const beforeB = captureEffects()
    inputB.click()

    expectParentApplied(instanceB, inputB, false)
    expect(effectsBetween(beforeB, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)

    await drainNaturalImport()

    expect(inputB.isConnected).toBe(true)
    expect(inputB.checked).toBe(false)
    expect(findRealDisguiseModeInput(instanceB).checked).toBe(false)
    expectParentApplied(instanceB, inputB, false)
    expect(effectsBetween(beforeB, captureEffects())).toEqual(expectedDisguiseEffects(false))
    expectNoUnrelatedEffects()

    // These A assertions intentionally follow the live B control assertions above.
    expect(lateAEffects).toEqual(NO_DISGUISE_EFFECTS)
    expect(parentAfterAImport).toEqual(parentHostAtUnmountA)
    expect(parentHostStateSnapshot(instanceA)).toEqual(parentHostAtUnmountA)
    expect(instanceA.host.isConnected).toBe(false)
    expect(inputA.isConnected).toBe(false)
  })

  it('keeps a late unmounted disable from affecting the manager while a live enable remains independent', async () => {
    const beforeA = captureEffects()
    const instanceA = mountGeneralSettingsHost(true)
    const inputA = clickRealDisguiseModeInput(instanceA)

    expectParentApplied(instanceA, inputA, false)
    expect(effectsBetween(beforeA, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)
    const parentHostAtUnmountA = parentHostStateSnapshot(instanceA)

    // Unmount in the same call stack as the real native click, before awaiting the shared import.
    instanceA.cleanup()
    expect(instanceA.host.isConnected).toBe(false)
    expect(inputA.isConnected).toBe(false)

    await drainNaturalImport()

    const effectsAfterAImport = captureEffects()
    const lateAEffects = effectsBetween(beforeA, effectsAfterAImport)
    const parentAfterAImport = parentHostStateSnapshot(instanceA)

    const instanceB = mountGeneralSettingsHost(false)
    const inputB = findRealDisguiseModeInput(instanceB)
    const beforeB = captureEffects()
    inputB.click()

    expectParentApplied(instanceB, inputB, true)
    expect(effectsBetween(beforeB, captureEffects())).toEqual(NO_DISGUISE_EFFECTS)

    await drainNaturalImport()

    expect(inputB.isConnected).toBe(true)
    expect(inputB.checked).toBe(true)
    expect(findRealDisguiseModeInput(instanceB).checked).toBe(true)
    expectParentApplied(instanceB, inputB, true)
    expect(effectsBetween(beforeB, captureEffects())).toEqual(expectedDisguiseEffects(true))
    expectNoUnrelatedEffects()

    // These A assertions intentionally follow the live B control assertions above.
    expect(lateAEffects).toEqual(NO_DISGUISE_EFFECTS)
    expect(parentAfterAImport).toEqual(parentHostAtUnmountA)
    expect(parentHostStateSnapshot(instanceA)).toEqual(parentHostAtUnmountA)
    expect(instanceA.host.isConnected).toBe(false)
    expect(inputA.isConnected).toBe(false)
  })
})
