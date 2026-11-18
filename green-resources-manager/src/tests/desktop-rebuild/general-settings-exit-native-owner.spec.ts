import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type GeneralNativeResult = {
  success: boolean
  enabled?: boolean
  error?: string
}

type GeneralSettingsModel = {
  [key: string]: unknown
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
  saveDataLocation: 'default' | 'custom'
  saveDataPath: string
  autoBackupEnabled: boolean
  autoBackupInterval: number
  maxBackupCount: number
}

type SettingsUpdate = { key: string; value: unknown }
type ExitResult = { ok: true } | { ok: false; code: string }
type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
  release: () => void
  drained: Promise<void>
}
type PromiseSettlement =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }
type SettlementObserver = {
  read: () => PromiseSettlement
  settled: Promise<void>
}
type GeneralExitMethod = (this: object, attemptId: string) => unknown

const ownedMountCleanups: Array<() => void> = []
const ownedDeferredReleases: Array<() => void> = []
const ownedDeferredDrains: Array<Promise<void>> = []
const ownedSettlementObservers: SettlementObserver[] = []

const {
  alertError,
  alertWarning,
  notificationToast,
  notificationSuccess,
  notificationWarning,
  notificationError,
  notificationInfo,
  saveManagerSetDataDirectory,
  saveManagerSaveSettings,
} = vi.hoisted(() => ({
  alertError: vi.fn(),
  alertWarning: vi.fn(),
  notificationToast: vi.fn(),
  notificationSuccess: vi.fn(),
  notificationWarning: vi.fn(),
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
    warning: notificationWarning,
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

// These DOM substitutes exercise the components' declared update:modelValue events only.
// They are not visual checks of SettingToggle, SettingInput, or FunShortcutInput.
const SettingToggleStub = defineComponent({
  name: 'SettingToggle',
  props: {
    title: { type: String, default: '' },
    modelValue: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  template: '<button type="button" :aria-label="title" :aria-pressed="modelValue" :disabled="disabled" @click="$emit(\'update:modelValue\', !modelValue)">{{ title }}</button>',
})

const SettingInputStub = defineComponent({
  name: 'SettingInput',
  props: {
    title: { type: String, default: '' },
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    readonly: { type: Boolean, default: false },
  },
  emits: ['update:modelValue', 'blur'],
  setup(_props, { emit }) {
    return {
      onInput(event: Event) {
        const target = event.target
        if (target instanceof HTMLInputElement) {
          emit('update:modelValue', target.value)
        }
      },
    }
  },
  template: '<input type="text" :aria-label="title" :value="modelValue" :disabled="disabled" :readonly="readonly" @input="onInput">',
})

const FunShortcutInputStub = defineComponent({
  name: 'FunShortcutInput',
  props: {
    modelValue: { type: String, default: '' },
    defaultShortcut: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(_props, { emit }) {
    return {
      onInput(event: Event) {
        const target = event.target
        if (target instanceof HTMLInputElement) {
          emit('update:modelValue', target.value)
        }
      },
    }
  },
  template: '<input type="text" data-testid="general-shortcut-input" :value="modelValue" :disabled="disabled" @input="onInput">',
})

const generalSettingsStubs = {
  SettingToggle: SettingToggleStub,
  SettingSelect: true,
  SettingInput: SettingInputStub,
  SettingSlider: true,
  SettingFilePicker: true,
  FunShortcutInput: FunShortcutInputStub,
  AppIcon: true,
  // DatabaseSnapshotSettings intentionally remains real so its exit owner and DOM stay exercised.
}

let originalLocale: typeof i18n.global.locale.value
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeSettings(overrides: Partial<GeneralSettingsModel> = {}): GeneralSettingsModel {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: 'https://safety.example/original',
    safetyKeyShortcut: 'Ctrl+Shift+K',
    recommendations: { enabled: false },
    showWindowShortcutEnabled: false,
    showWindowShortcut: 'Ctrl+Alt+G',
    saveDataLocation: 'default',
    saveDataPath: '',
    autoBackupEnabled: false,
    autoBackupInterval: 15,
    maxBackupCount: 5,
    ...overrides,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readSettingsUpdate(value: unknown): SettingsUpdate | undefined {
  if (!isRecord(value) || typeof value.key !== 'string') return undefined
  if (!Object.prototype.hasOwnProperty.call(value, 'value')) return undefined
  return { key: value.key, value: value.value }
}

function mountGeneralSettings(initialSettings: Partial<GeneralSettingsModel> = {}) {
  const model = ref(makeSettings(initialSettings))
  const updates: SettingsUpdate[] = []
  const host = document.createElement('div')
  const mountPoint = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  host.appendChild(mountPoint)
  document.body.appendChild(host)

  const onUpdateSettings = (payload: unknown) => {
    const update = readSettingsUpdate(payload)
    if (!update) throw new Error('GeneralSettings emitted an invalid settings update.')
    updates.push(update)
    model.value = { ...model.value, [update.key]: update.value }
  }

  const ParentHost = defineComponent({
    name: 'GeneralSettingsExitTestHost',
    setup() {
      return () => h(GeneralSettings, {
        settings: model.value,
        'onUpdate:settings': onUpdateSettings,
      })
    },
  })

  try {
    const wrapper = mount(ParentHost, {
      attachTo: mountPoint,
      global: {
        plugins: [i18n],
        stubs: generalSettingsStubs,
      },
    })
    const general = wrapper.findComponent(GeneralSettings)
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
    return { wrapper, general, model, updates, host, cleanup }
  } catch (error) {
    host.remove()
    throw error
  }
}

function installElectronApi(api: object): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function installBrowserNotification(
  permission: NotificationPermission,
  requestPermission: () => Promise<NotificationPermission>,
) {
  const created: Array<{ title: string; options?: NotificationOptions }> = []
  class SyntheticNotification {
    static permission = permission
    static requestPermission = vi.fn(requestPermission)

    constructor(title: string, options?: NotificationOptions) {
      created.push({ title, options })
    }
  }

  vi.stubGlobal('Notification', SyntheticNotification)
  return { created, requestPermission: SyntheticNotification.requestPermission }
}

function createSyntheticElectronApi() {
  const setAutoStart = vi.fn((enabled: boolean): Promise<GeneralNativeResult> => (
    Promise.resolve({ success: true, enabled })
  ))
  const setMinimizeToTray = vi.fn((enabled: boolean): Promise<GeneralNativeResult> => (
    Promise.resolve({ success: true, enabled })
  ))
  const setSafetyKey = vi.fn((
    _enabled: boolean,
    _url: string,
    _shortcut: string,
  ): Promise<GeneralNativeResult> => Promise.resolve({ success: true }))
  const updateShowWindowShortcut = vi.fn((shortcut: string): Promise<GeneralNativeResult> => (
    Promise.resolve({ success: true, enabled: shortcut.length > 0 })
  ))
  const showNotification = vi.fn()
  const databaseSnapshotCreate = vi.fn(() => Promise.resolve({ ok: false, code: 'NOT_AVAILABLE' }))
  const databaseSnapshotInspect = vi.fn(() => Promise.resolve({ ok: false, code: 'NOT_AVAILABLE' }))
  const databaseSnapshotOpenLast = vi.fn(() => Promise.resolve({ ok: false, code: 'NOT_AVAILABLE' }))

  const api = {
    setAutoStart,
    setMinimizeToTray,
    setSafetyKey,
    updateShowWindowShortcut,
    showNotification,
    databaseSnapshotCreate,
    databaseSnapshotInspect,
    databaseSnapshotOpenLast,
  }
  installElectronApi(api)
  return api
}

function takeDeferred<T>(queue: Deferred<T>[], operation: string): Promise<T> {
  const request = queue.shift()
  if (request) return request.promise
  return Promise.reject(new Error('Unexpected synthetic native request: ' + operation))
}

function createDeferred<T>(trackForCleanup = true): Deferred<T> {
  let settled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const drained = promise.then(() => undefined, () => undefined)
  if (trackForCleanup) ownedDeferredDrains.push(drained)

  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => {
    if (settled) return
    reject(new Error('Owned deferred released during test cleanup.'))
  }
  if (trackForCleanup) ownedDeferredReleases.push(release)
  return { promise, resolve, reject, release, drained }
}

function observeSettlement(promise: Promise<unknown>, trackForCleanup = true): SettlementObserver {
  let settlement: PromiseSettlement = { status: 'pending' }
  const settled = promise.then(
    value => {
      settlement = { status: 'fulfilled', value }
    },
    reason => {
      settlement = { status: 'rejected', reason }
    },
  )
  const observer = { read: () => settlement, settled }
  if (trackForCleanup) ownedSettlementObservers.push(observer)
  return observer
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return isRecord(value) && typeof value.then === 'function'
}

function isGeneralExitMethod(value: unknown): value is GeneralExitMethod {
  return typeof value === 'function'
}

function requireGeneralExitMethod(
  instance: unknown,
  name: 'prepareExit' | 'commitExit' | 'abortExit',
): { owner: Record<string, unknown>; method: GeneralExitMethod } {
  if (!isRecord(instance)) {
    throw new Error('GeneralSettings public exit owner is unavailable.')
  }
  const candidate = instance[name]
  if (!isGeneralExitMethod(candidate)) {
    throw new Error('GeneralSettings public exit method is unavailable: ' + name)
  }
  return { owner: instance, method: candidate }
}

function requirePrepareExit(instance: unknown): (attemptId: string) => Promise<unknown> {
  const { owner, method } = requireGeneralExitMethod(instance, 'prepareExit')
  return (attemptId: string) => {
    const result = method.call(owner, attemptId)
    if (!isPromiseLike(result)) {
      throw new Error('GeneralSettings public prepareExit must return a Promise.')
    }
    return result
  }
}

function requireCommitExit(instance: unknown): (attemptId: string) => Promise<unknown> {
  const { owner, method } = requireGeneralExitMethod(instance, 'commitExit')
  return (attemptId: string) => {
    const result = method.call(owner, attemptId)
    if (!isPromiseLike(result)) {
      throw new Error('GeneralSettings public commitExit must return a Promise.')
    }
    return result
  }
}

function requireAbortExit(instance: unknown): (attemptId: string) => unknown {
  const { owner, method } = requireGeneralExitMethod(instance, 'abortExit')
  return (attemptId: string) => method.call(owner, attemptId)
}

function readExitResult(value: unknown): ExitResult {
  if (!isRecord(value)) throw new Error('GeneralSettings returned a non-object exit result.')
  if (value.ok === true) return { ok: true }
  if (value.ok === false && typeof value.code === 'string') {
    return { ok: false, code: value.code }
  }
  throw new Error('GeneralSettings returned an invalid exit result.')
}

function expectExitFailure(value: unknown, code: string): void {
  expect(readExitResult(value)).toEqual({ ok: false, code })
}

function requireToggle(host: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find(candidate => candidate.getAttribute('aria-label') === label)
  if (!button) throw new Error('The rendered settings toggle was not found: ' + label)
  return button
}

function requireSettingInput(host: HTMLElement, label: string): HTMLInputElement {
  const input = Array.from(host.querySelectorAll<HTMLInputElement>('input[aria-label]'))
    .find(candidate => candidate.getAttribute('aria-label') === label)
  if (!input) throw new Error('The rendered setting input was not found: ' + label)
  return input
}

function requireShortcutInput(host: HTMLElement): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>('input[data-testid="general-shortcut-input"]')
  if (!input) throw new Error('The rendered shortcut input was not found.')
  return input
}

function requireSnapshotCreate(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-create"]')
  if (!button) throw new Error('The real database snapshot create button was not found.')
  return button
}

function enterInputValue(input: HTMLInputElement, value: string): void {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function localized(key: string, values?: Record<string, string>): string {
  return String(values ? i18n.global.t(key, values) : i18n.global.t(key))
}

function clearServiceMocks(): void {
  alertError.mockClear()
  alertWarning.mockClear()
  notificationToast.mockClear()
  notificationSuccess.mockClear()
  notificationWarning.mockClear()
  notificationError.mockClear()
  notificationInfo.mockClear()
  saveManagerSetDataDirectory.mockClear()
  saveManagerSaveSettings.mockClear()
}

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    toast: notificationToast.mock.calls,
    success: notificationSuccess.mock.calls,
    warning: notificationWarning.mock.calls,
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

async function drainSettledUiWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

async function verifySettlementObserverSanity(): Promise<void> {
  const fulfilledValue = { ok: true }
  const rejectionReason = new Error('Synthetic settlement observer sanity rejection.')
  const fulfilledObserver = observeSettlement(Promise.resolve(fulfilledValue), false)
  const rejectedObserver = observeSettlement(Promise.reject(rejectionReason), false)
  const releasedDeferred = createDeferred<unknown>(false)
  const releasedObserver = observeSettlement(releasedDeferred.promise, false)

  if (releasedObserver.read().status !== 'pending') {
    throw new Error('An unreleased owned settlement must remain pending.')
  }

  await flushPromises()
  await nextTick()

  const fulfilledSettlement = fulfilledObserver.read()
  if (fulfilledSettlement.status !== 'fulfilled' || fulfilledSettlement.value !== fulfilledValue) {
    throw new Error('The settlement observer did not record a fulfilled result.')
  }
  const rejectedSettlement = rejectedObserver.read()
  if (rejectedSettlement.status !== 'rejected' || rejectedSettlement.reason !== rejectionReason) {
    throw new Error('The settlement observer did not record a rejected result.')
  }
  if (releasedObserver.read().status !== 'pending') {
    throw new Error('An unreleased owned deferred settled unexpectedly.')
  }

  releasedDeferred.release()
  releasedDeferred.release()
  await releasedDeferred.drained
  await flushPromises()
  await nextTick()

  const releasedSettlement = releasedObserver.read()
  if (
    releasedSettlement.status !== 'rejected' ||
    !(releasedSettlement.reason instanceof Error) ||
    releasedSettlement.reason.message !== 'Owned deferred released during test cleanup.'
  ) {
    throw new Error('Releasing an owned deferred did not produce one observed cleanup rejection.')
  }
}

beforeEach(async () => {
  originalLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  clearServiceMocks()

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)

  await verifySettlementObserverSanity()
})

afterEach(async () => {
  let cleanupFailure: unknown
  try {
    for (let index = ownedMountCleanups.length - 1; index >= 0; index -= 1) {
      try {
        ownedMountCleanups[index]()
      } catch (error) {
        if (cleanupFailure === undefined) cleanupFailure = error
      }
    }
  } finally {
    try {
      for (const release of ownedDeferredReleases) {
        try {
          release()
        } catch (error) {
          if (cleanupFailure === undefined) cleanupFailure = error
        }
      }
      await Promise.all(ownedDeferredDrains)
      await flushPromises()
      await nextTick()

      for (const observer of ownedSettlementObservers) {
        try {
          const settlement = observer.read()
          if (settlement.status === 'pending') {
            throw new Error('A GeneralSettings exit probe remained pending after bounded cleanup.')
          }
          if (settlement.status === 'rejected') {
            throw new Error('A GeneralSettings exit probe rejected after bounded cleanup.')
          }
          readExitResult(settlement.value)
        } catch (error) {
          if (cleanupFailure === undefined) cleanupFailure = error
        }
      }
    } catch (error) {
      if (cleanupFailure === undefined) cleanupFailure = error
    } finally {
      ownedMountCleanups.length = 0
      ownedDeferredReleases.length = 0
      ownedDeferredDrains.length = 0
      ownedSettlementObservers.length = 0
      i18n.global.locale.value = originalLocale
      if (originalElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  }
  if (cleanupFailure !== undefined) throw cleanupFailure
})

describe('GeneralSettings native exit owner contract', () => {
  it('keeps live auto-start and tray results tied to parent state and their native feedback', async () => {
    const autoStartResult = createDeferred<GeneralNativeResult>()
    const trayResult = createDeferred<GeneralNativeResult>()
    const api = createSyntheticElectronApi()
    api.setAutoStart.mockImplementation((_enabled: boolean) => autoStartResult.promise)
    api.setMinimizeToTray.mockImplementation((_enabled: boolean) => trayResult.promise)

    const autoStartHost = mountGeneralSettings()
    const trayHost = mountGeneralSettings({ minimizeToTray: false })
    expect(trayHost.model.value.minimizeToTray).toBe(false)

    requireToggle(autoStartHost.host, localized('settings.autoStart.title')).click()
    await nextTick()

    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(autoStartHost.updates).toEqual([{ key: 'autoStart', value: true }])
    expect(autoStartHost.model.value.autoStart).toBe(true)
    expect(api.showNotification).not.toHaveBeenCalled()
    expect(alertError).not.toHaveBeenCalled()
    expect(notificationError).not.toHaveBeenCalled()

    autoStartResult.resolve({ success: true, enabled: true })
    await drainSettledUiWork()

    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(api.showNotification).toHaveBeenNthCalledWith(
      1,
      localized('settings.general.autoStartUpdated'),
      localized('settings.general.autoStartEnabled'),
    )
    expect(autoStartHost.updates).toEqual([{ key: 'autoStart', value: true }])
    expect(autoStartHost.model.value.autoStart).toBe(true)

    requireToggle(trayHost.host, localized('settings.minimizeToTray.title')).click()
    await nextTick()

    expect(api.setMinimizeToTray).toHaveBeenCalledTimes(1)
    expect(api.setMinimizeToTray).toHaveBeenCalledWith(true)
    expect(trayHost.updates).toEqual([{ key: 'minimizeToTray', value: true }])
    expect(trayHost.model.value.minimizeToTray).toBe(true)
    expect(api.showNotification).toHaveBeenCalledTimes(1)

    const trayError = 'synthetic tray failure'
    trayResult.resolve({ success: false, error: trayError })
    await drainSettledUiWork()

    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(notificationError).toHaveBeenCalledTimes(1)
    expect(notificationError).toHaveBeenCalledWith(
      localized('messages.error'),
      localized('settings.general.minimizeToTrayFailed', { error: trayError }),
    )
    expect(alertError).not.toHaveBeenCalled()
    expect(trayHost.updates).toEqual([
      { key: 'minimizeToTray', value: true },
      { key: 'minimizeToTray', value: false },
    ])
    expect(trayHost.model.value.minimizeToTray).toBe(false)
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('coalesces same-id prepare and holds native and field actions until the live request completes', async () => {
    const autoStartResult = createDeferred<GeneralNativeResult>()
    const blockedTrayResult = createDeferred<GeneralNativeResult>()
    const blockedSafetyKeyResult = createDeferred<GeneralNativeResult>()
    const api = createSyntheticElectronApi()
    api.setAutoStart.mockImplementation((_enabled: boolean) => autoStartResult.promise)
    api.setMinimizeToTray.mockImplementation((_enabled: boolean) => blockedTrayResult.promise)
    api.setSafetyKey.mockImplementation((_enabled: boolean, _url: string, _shortcut: string) => (
      blockedSafetyKeyResult.promise
    ))
    const harness = mountGeneralSettings({
      safetyKeyEnabled: true,
      safetyKeyUrl: 'https://safety.example/current',
    })

    requireToggle(harness.host, localized('settings.autoStart.title')).click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(harness.model.value.autoStart).toBe(true)

    const prepareExit = requirePrepareExit(harness.general.vm)
    const pending = prepareExit('settings-exit-coalesced')
    const pendingObserver = observeSettlement(pending)
    expect(prepareExit('settings-exit-coalesced')).toBe(pending)

    const busy = observeSettlement(prepareExit('settings-exit-busy'))
    expectExitFailure(await busy.settled.then(() => {
      const settlement = busy.read()
      if (settlement.status !== 'fulfilled') throw new Error('The busy exit result was not fulfilled.')
      return settlement.value
    }), 'EXIT_ATTEMPT_BUSY')

    requireToggle(harness.host, localized('settings.minimizeToTray.title')).click()
    await nextTick()
    const safetyUrlInput = requireSettingInput(harness.host, localized('settings.general.safetyKeyUrl'))
    enterInputValue(safetyUrlInput, 'https://safety.example/should-be-rejected')
    await nextTick()

    const snapshotCreate = requireSnapshotCreate(harness.host)
    expect(snapshotCreate.disabled).toBe(true)
    snapshotCreate.click()
    await nextTick()

    expect(pendingObserver.read().status).toBe('pending')
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setMinimizeToTray).not.toHaveBeenCalled()
    expect(api.setSafetyKey).not.toHaveBeenCalled()
    expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(harness.updates).toEqual([{ key: 'autoStart', value: true }])
    expect(harness.model.value.minimizeToTray).toBe(false)
    expect(harness.model.value.safetyKeyUrl).toBe('https://safety.example/current')
    expect(api.showNotification).not.toHaveBeenCalled()

    autoStartResult.resolve({ success: true, enabled: true })
    expectExitResult(await pending)
    await nextTick()
    expect(harness.model.value.autoStart).toBe(true)

    const committed = observeSettlement(requireCommitExit(harness.general.vm)('settings-exit-coalesced'))
    expectExitResult(await committed.settled.then(() => {
      const settlement = committed.read()
      if (settlement.status !== 'fulfilled') throw new Error('The commit result was not fulfilled.')
      return settlement.value
    }))
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(api.setMinimizeToTray).not.toHaveBeenCalled()
    expect(api.setSafetyKey).not.toHaveBeenCalled()
    expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('fails preparation on false and rejected auto-start and tray results, then permits a fresh retry after abort', async () => {
    const scenarios = [
      { kind: 'autoStart', outcome: 'false' },
      { kind: 'autoStart', outcome: 'reject' },
      { kind: 'minimizeToTray', outcome: 'false' },
      { kind: 'minimizeToTray', outcome: 'reject' },
    ] as const

    for (const scenario of scenarios) {
      clearServiceMocks()
      const firstResult = createDeferred<GeneralNativeResult>()
      const retryResult = createDeferred<GeneralNativeResult>()
      const queue = [firstResult, retryResult]
      const api = createSyntheticElectronApi()
      const initialValue = scenario.kind === 'minimizeToTray'
      const method = scenario.kind === 'autoStart' ? api.setAutoStart : api.setMinimizeToTray
      method.mockImplementation((_enabled: boolean) => takeDeferred(queue, scenario.kind))
      const harness = mountGeneralSettings(
        scenario.kind === 'minimizeToTray' ? { minimizeToTray: initialValue } : { autoStart: initialValue },
      )
      const titleKey = scenario.kind === 'autoStart' ? 'settings.autoStart.title' : 'settings.minimizeToTray.title'
      const expectedValue = !initialValue
      const nativeError = 'synthetic ' + scenario.kind + ' ' + scenario.outcome + ' failure'
      const attemptId = 'settings-exit-' + scenario.kind + '-' + scenario.outcome

      try {
        requireToggle(harness.host, localized(titleKey)).click()
        await nextTick()
        expect(method).toHaveBeenCalledTimes(1)
        expect(method).toHaveBeenNthCalledWith(1, expectedValue)
        expect(harness.updates).toEqual([{ key: scenario.kind, value: expectedValue }])

        const prepareExit = requirePrepareExit(harness.general.vm)
        const firstPreparation = observeSettlement(prepareExit(attemptId))
        await nextTick()
        const blockedSnapshot = requireSnapshotCreate(harness.host)
        expect(blockedSnapshot.disabled).toBe(true)
        blockedSnapshot.click()
        await nextTick()
        expect(firstPreparation.read().status).toBe('pending')

        if (scenario.outcome === 'reject') {
          firstResult.reject(new Error(nativeError))
        } else {
          firstResult.resolve({ success: false, error: nativeError })
        }

        expectExitFailure(await firstPreparation.settled.then(() => {
          const settlement = firstPreparation.read()
          if (settlement.status !== 'fulfilled') throw new Error('The failed preparation rejected instead of returning a result.')
          return settlement.value
        }), 'EXIT_OPERATION_FAILED')
        await nextTick()

        expect(method).toHaveBeenCalledTimes(1)
        expect(harness.model.value[scenario.kind]).toBe(initialValue)
        expect(harness.updates).toEqual([
          { key: scenario.kind, value: expectedValue },
          { key: scenario.kind, value: initialValue },
        ])
        if (scenario.kind === 'autoStart') {
          if (scenario.outcome === 'false') {
            expect(alertError).toHaveBeenCalledWith(
              localized('settings.general.autoStartFailed', { error: nativeError }),
            )
          } else {
            expect(alertError).toHaveBeenCalledWith(
              localized('settings.general.autoStartUpdateFailed', { error: nativeError }),
            )
          }
          expect(notificationError).not.toHaveBeenCalled()
        } else {
          if (scenario.outcome === 'false') {
            expect(notificationError).toHaveBeenCalledWith(
              localized('messages.error'),
              localized('settings.general.minimizeToTrayFailed', { error: nativeError }),
            )
          } else {
            expect(notificationError).toHaveBeenCalledWith(
              localized('messages.error'),
              localized('settings.general.minimizeToTrayUpdateFailed', { error: nativeError }),
            )
          }
          expect(alertError).not.toHaveBeenCalled()
        }
        expect(api.showNotification).not.toHaveBeenCalled()

        const heldAfterFailure = requireToggle(harness.host, localized(titleKey))
        heldAfterFailure.click()
        requireSnapshotCreate(harness.host).click()
        await nextTick()
        expect(method).toHaveBeenCalledTimes(1)
        expect(harness.updates).toEqual([
          { key: scenario.kind, value: expectedValue },
          { key: scenario.kind, value: initialValue },
        ])
        expect(requireSnapshotCreate(harness.host).disabled).toBe(true)

        expectExitResult(requireAbortExit(harness.general.vm)(attemptId))
        await nextTick()
        requireToggle(harness.host, localized(titleKey)).click()
        await nextTick()
        expect(method).toHaveBeenCalledTimes(2)
        expect(method).toHaveBeenNthCalledWith(2, expectedValue)
        expect(harness.model.value[scenario.kind]).toBe(expectedValue)

        const retryPreparation = observeSettlement(prepareExit(attemptId + '-retry'))
        await nextTick()
        const retrySnapshot = requireSnapshotCreate(harness.host)
        expect(retrySnapshot.disabled).toBe(true)
        retrySnapshot.click()
        await nextTick()
        expect(retryPreparation.read().status).toBe('pending')
        expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()
        retryResult.resolve({ success: true, enabled: expectedValue })
        expectExitResult(await retryPreparation.settled.then(() => {
          const settlement = retryPreparation.read()
          if (settlement.status !== 'fulfilled') throw new Error('The retry preparation rejected instead of returning a result.')
          return settlement.value
        }))
        await nextTick()
        expect(harness.model.value[scenario.kind]).toBe(expectedValue)
        expect(method).toHaveBeenCalledTimes(2)
        expect(api.showNotification).toHaveBeenCalledTimes(1)
        expectExitResult(await requireCommitExit(harness.general.vm)(attemptId + '-retry'))
        expect(saveManagerSaveSettings).not.toHaveBeenCalled()
      } finally {
        harness.cleanup()
      }
    }
  })

  it('keeps invalid, busy, unprepared, and stale ids isolated while abort preserves the held native operation', async () => {
    const autoStartResult = createDeferred<GeneralNativeResult>()
    const blockedTrayResult = createDeferred<GeneralNativeResult>()
    const api = createSyntheticElectronApi()
    api.setAutoStart.mockImplementation((_enabled: boolean) => autoStartResult.promise)
    api.setMinimizeToTray.mockImplementation((_enabled: boolean) => blockedTrayResult.promise)
    const harness = mountGeneralSettings()

    requireToggle(harness.host, localized('settings.autoStart.title')).click()
    await nextTick()
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(harness.updates).toEqual([{ key: 'autoStart', value: true }])

    const prepareExit = requirePrepareExit(harness.general.vm)
    const commitExit = requireCommitExit(harness.general.vm)
    const abortExit = requireAbortExit(harness.general.vm)

    expectExitFailure(await prepareExit('   '), 'INVALID_EXIT_ATTEMPT')
    expectExitFailure(await commitExit('unprepared'), 'EXIT_NOT_PREPARED')
    expectExitFailure(abortExit('unprepared'), 'EXIT_NOT_PREPARED')

    const oldAttempt = observeSettlement(prepareExit('attempt-A'))
    const busyAttempt = observeSettlement(prepareExit('attempt-B'))
    expectExitFailure(await busyAttempt.settled.then(() => {
      const settlement = busyAttempt.read()
      if (settlement.status !== 'fulfilled') throw new Error('The busy preparation rejected instead of returning a result.')
      return settlement.value
    }), 'EXIT_ATTEMPT_BUSY')

    requireToggle(harness.host, localized('settings.minimizeToTray.title')).click()
    await nextTick()
    const snapshotCreate = requireSnapshotCreate(harness.host)
    expect(snapshotCreate.disabled).toBe(true)
    snapshotCreate.click()
    await nextTick()
    expect(oldAttempt.read().status).toBe('pending')
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setMinimizeToTray).not.toHaveBeenCalled()
    expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(harness.updates).toEqual([{ key: 'autoStart', value: true }])

    expectExitResult(abortExit('attempt-A'))
    expectExitFailure(await prepareExit('attempt-A'), 'STALE_EXIT_ATTEMPT')
    expectExitFailure(await commitExit('attempt-A'), 'STALE_EXIT_ATTEMPT')
    expectExitFailure(abortExit('attempt-A'), 'STALE_EXIT_ATTEMPT')

    const newAttempt = observeSettlement(prepareExit('attempt-B'))
    requireToggle(harness.host, localized('settings.minimizeToTray.title')).click()
    await nextTick()
    expect(requireSnapshotCreate(harness.host).disabled).toBe(true)
    expect(newAttempt.read().status).toBe('pending')
    expect(oldAttempt.read().status).toBe('pending')
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setMinimizeToTray).not.toHaveBeenCalled()
    expect(harness.updates).toEqual([{ key: 'autoStart', value: true }])

    autoStartResult.resolve({ success: true, enabled: true })
    expectExitFailure(await oldAttempt.settled.then(() => {
      const settlement = oldAttempt.read()
      if (settlement.status !== 'fulfilled') throw new Error('The stale preparation rejected instead of returning a result.')
      return settlement.value
    }), 'STALE_EXIT_ATTEMPT')
    expectExitResult(await newAttempt.settled.then(() => {
      const settlement = newAttempt.read()
      if (settlement.status !== 'fulfilled') throw new Error('The current preparation rejected instead of returning a result.')
      return settlement.value
    }))
    expect(api.setAutoStart).toHaveBeenCalledTimes(1)
    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(api.showNotification).toHaveBeenCalledTimes(1)
    expectExitResult(await commitExit('attempt-B'))
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('tracks safety-key and window-shortcut native outcomes without inventing field rollback', async () => {
    const scenarios = [
      { kind: 'safety-toggle', outcome: 'success' },
      { kind: 'safety-toggle', outcome: 'false' },
      { kind: 'safety-toggle', outcome: 'reject' },
      { kind: 'safety-url', outcome: 'success' },
      { kind: 'safety-url', outcome: 'false' },
      { kind: 'safety-url', outcome: 'reject' },
      { kind: 'window-toggle', outcome: 'success' },
      { kind: 'window-toggle', outcome: 'false' },
      { kind: 'window-toggle', outcome: 'reject' },
      { kind: 'window-edit', outcome: 'success' },
      { kind: 'window-edit', outcome: 'false' },
      { kind: 'window-edit', outcome: 'reject' },
    ] as const

    for (const scenario of scenarios) {
      clearServiceMocks()
      const nativeResult = createDeferred<GeneralNativeResult>()
      const api = createSyntheticElectronApi()
      const isSafetyAction = scenario.kind === 'safety-toggle' || scenario.kind === 'safety-url'
      if (isSafetyAction) {
        api.setSafetyKey.mockImplementation((_enabled: boolean, _url: string, _shortcut: string) => nativeResult.promise)
      } else {
        api.updateShowWindowShortcut.mockImplementation((_shortcut: string) => nativeResult.promise)
      }

      const originalSafetyUrl = 'https://safety.example/original'
      const editedSafetyUrl = 'https://safety.example/edited'
      const originalSafetyShortcut = 'Ctrl+Shift+K'
      const originalWindowShortcut = 'Ctrl+Alt+G'
      const editedWindowShortcut = 'Ctrl+Alt+H'
      const harness = mountGeneralSettings({
        safetyKeyEnabled: scenario.kind === 'safety-url',
        safetyKeyUrl: originalSafetyUrl,
        safetyKeyShortcut: originalSafetyShortcut,
        showWindowShortcutEnabled: scenario.kind === 'window-edit',
        showWindowShortcut: originalWindowShortcut,
      })
      const attemptId = 'settings-field-' + scenario.kind + '-' + scenario.outcome
      const failureMessage = 'synthetic ' + scenario.kind + ' ' + scenario.outcome + ' failure'

      try {
        if (scenario.kind === 'safety-toggle') {
          requireToggle(harness.host, localized('settings.safetyKey.title')).click()
        } else if (scenario.kind === 'safety-url') {
          enterInputValue(
            requireSettingInput(harness.host, localized('settings.general.safetyKeyUrl')),
            editedSafetyUrl,
          )
        } else if (scenario.kind === 'window-toggle') {
          requireToggle(harness.host, localized('settings.showWindowShortcut.title')).click()
        } else {
          enterInputValue(requireShortcutInput(harness.host), editedWindowShortcut)
        }
        await nextTick()

        if (scenario.kind === 'safety-toggle') {
          expect(api.setSafetyKey).toHaveBeenCalledTimes(1)
          expect(api.setSafetyKey).toHaveBeenCalledWith(true, originalSafetyUrl, originalSafetyShortcut)
          expect(harness.updates).toEqual([{ key: 'safetyKeyEnabled', value: true }])
        } else if (scenario.kind === 'safety-url') {
          expect(api.setSafetyKey).toHaveBeenCalledTimes(1)
          expect(api.setSafetyKey).toHaveBeenCalledWith(true, editedSafetyUrl, originalSafetyShortcut)
          expect(harness.updates).toEqual([{ key: 'safetyKeyUrl', value: editedSafetyUrl }])
        } else if (scenario.kind === 'window-toggle') {
          expect(api.updateShowWindowShortcut).toHaveBeenCalledTimes(1)
          expect(api.updateShowWindowShortcut).toHaveBeenCalledWith(originalWindowShortcut)
          expect(harness.updates).toEqual([{ key: 'showWindowShortcutEnabled', value: true }])
        } else {
          expect(api.updateShowWindowShortcut).toHaveBeenCalledTimes(1)
          expect(api.updateShowWindowShortcut).toHaveBeenCalledWith(editedWindowShortcut)
          expect(harness.updates).toEqual([{ key: 'showWindowShortcut', value: editedWindowShortcut }])
        }

        const preparation = observeSettlement(requirePrepareExit(harness.general.vm)(attemptId))
        await nextTick()
        const snapshotCreate = requireSnapshotCreate(harness.host)
        expect(snapshotCreate.disabled).toBe(true)
        snapshotCreate.click()
        await nextTick()
        expect(preparation.read().status).toBe('pending')

        if (scenario.outcome === 'reject') {
          nativeResult.reject(new Error(failureMessage))
        } else {
          nativeResult.resolve({ success: scenario.outcome === 'success', error: failureMessage })
        }
        if (scenario.outcome === 'success') {
          expectExitResult(await preparation.settled.then(() => {
            const settlement = preparation.read()
            if (settlement.status !== 'fulfilled') throw new Error('The successful field preparation rejected instead of returning a result.')
            return settlement.value
          }))
        } else {
          expectExitFailure(await preparation.settled.then(() => {
            const settlement = preparation.read()
            if (settlement.status !== 'fulfilled') throw new Error('The failed field preparation rejected instead of returning a result.')
            return settlement.value
          }), 'EXIT_OPERATION_FAILED')
        }
        await nextTick()

        if (scenario.kind === 'safety-toggle') {
          const expected = scenario.outcome === 'success'
          expect(harness.model.value.safetyKeyEnabled).toBe(expected)
          expect(harness.updates).toEqual(
            expected
              ? [{ key: 'safetyKeyEnabled', value: true }]
              : [
                  { key: 'safetyKeyEnabled', value: true },
                  { key: 'safetyKeyEnabled', value: false },
                ],
          )
        } else if (scenario.kind === 'safety-url') {
          expect(harness.model.value.safetyKeyUrl).toBe(editedSafetyUrl)
          expect(harness.updates).toEqual([{ key: 'safetyKeyUrl', value: editedSafetyUrl }])
        } else if (scenario.kind === 'window-toggle') {
          const expected = scenario.outcome === 'success'
          expect(harness.model.value.showWindowShortcutEnabled).toBe(expected)
          expect(harness.updates).toEqual(
            expected
              ? [{ key: 'showWindowShortcutEnabled', value: true }]
              : [
                  { key: 'showWindowShortcutEnabled', value: true },
                  { key: 'showWindowShortcutEnabled', value: false },
                ],
          )
        } else {
          expect(harness.model.value.showWindowShortcut).toBe(editedWindowShortcut)
          expect(harness.updates).toEqual(
            scenario.outcome === 'success'
              ? [{ key: 'showWindowShortcut', value: editedWindowShortcut }]
              : [
                  { key: 'showWindowShortcut', value: editedWindowShortcut },
                  { key: 'showWindowShortcut', value: editedWindowShortcut },
                ],
          )
        }

        if (scenario.outcome === 'success') {
          if (scenario.kind === 'safety-url') {
            expect(notificationSuccess).not.toHaveBeenCalled()
          } else {
            expect(notificationSuccess).toHaveBeenCalledTimes(1)
          }
          expect(notificationError).not.toHaveBeenCalled()
          expectExitResult(await requireCommitExit(harness.general.vm)(attemptId))
        } else {
          if (scenario.kind === 'safety-url') {
            expect(notificationError).not.toHaveBeenCalled()
          } else {
            expect(notificationError).toHaveBeenCalledTimes(1)
          }
          expectExitResult(requireAbortExit(harness.general.vm)(attemptId))
        }

        expect(api.showNotification).not.toHaveBeenCalled()
        expect(saveManagerSaveSettings).not.toHaveBeenCalled()
      } finally {
        harness.cleanup()
      }
    }
  })

  it('isolates a held owner after unmount while a second host completes its own native request', async () => {
    for (const lateOutcome of ['false', 'reject'] as const) {
      clearServiceMocks()
      const resultA = createDeferred<GeneralNativeResult>()
      const resultB = createDeferred<GeneralNativeResult>()
      const queue = [resultA, resultB]
      const api = createSyntheticElectronApi()
      api.setAutoStart.mockImplementation((_enabled: boolean) => takeDeferred(queue, 'setAutoStart'))
      const instanceA = mountGeneralSettings()

      try {
        requireToggle(instanceA.host, localized('settings.autoStart.title')).click()
        await nextTick()
        expect(api.setAutoStart).toHaveBeenCalledTimes(1)
        expect(api.setAutoStart).toHaveBeenNthCalledWith(1, true)
        expect(instanceA.updates).toEqual([{ key: 'autoStart', value: true }])

        const prepareA = requirePrepareExit(instanceA.general.vm)
        const attemptA = observeSettlement(prepareA('host-A-exit'))
        await nextTick()
        expect(attemptA.read().status).toBe('pending')

        instanceA.cleanup()
        expect(instanceA.host.isConnected).toBe(false)
        expectExitFailure(await prepareA('after-host-A-unmount'), 'EXIT_OWNER_ENDED')
        expectExitFailure(await requireCommitExit(instanceA.general.vm)('host-A-exit'), 'EXIT_OWNER_ENDED')
        expectExitFailure(requireAbortExit(instanceA.general.vm)('host-A-exit'), 'EXIT_OWNER_ENDED')

        const instanceB = mountGeneralSettings()
        try {
          requireToggle(instanceB.host, localized('settings.autoStart.title')).click()
          await nextTick()
          expect(api.setAutoStart).toHaveBeenCalledTimes(2)
          expect(api.setAutoStart.mock.calls).toEqual([[true], [true]])
          expect(instanceB.updates).toEqual([{ key: 'autoStart', value: true }])

          const prepareB = requirePrepareExit(instanceB.general.vm)
          const attemptB = observeSettlement(prepareB('host-B-exit'))
          await nextTick()
          const snapshotCreateB = requireSnapshotCreate(instanceB.host)
          expect(snapshotCreateB.disabled).toBe(true)
          snapshotCreateB.click()
          await nextTick()
          expect(attemptB.read().status).toBe('pending')
          expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()

          resultB.resolve({ success: true, enabled: true })
          expectExitResult(await attemptB.settled.then(() => {
            const settlement = attemptB.read()
            if (settlement.status !== 'fulfilled') throw new Error('Host B preparation rejected instead of returning a result.')
            return settlement.value
          }))
          expectExitResult(await requireCommitExit(instanceB.general.vm)('host-B-exit'))
          await nextTick()
          expect(instanceB.model.value.autoStart).toBe(true)
          expect(api.showNotification).toHaveBeenCalledTimes(1)

          const aEventsBeforeLateResult = JSON.stringify(instanceA.updates)
          const bEventsBeforeLateResult = JSON.stringify(instanceB.updates)
          const aModelBeforeLateResult = instanceA.model.value.autoStart
          const bModelBeforeLateResult = instanceB.model.value.autoStart
          const notificationsBeforeLateResult = JSON.stringify(api.showNotification.mock.calls)
          const alertsBeforeLateResult = alertServiceCallSnapshot()
          const notificationServicesBeforeLateResult = notificationServiceCallSnapshot()
          const buttonB = requireToggle(instanceB.host, localized('settings.autoStart.title'))
          const buttonBAtBaseline = {
            connected: buttonB.isConnected,
            label: buttonB.getAttribute('aria-label'),
            pressed: buttonB.getAttribute('aria-pressed'),
            text: buttonB.textContent?.trim(),
          }

          if (lateOutcome === 'reject') {
            resultA.reject(new Error('late synthetic host A rejection'))
          } else {
            resultA.resolve({ success: false, error: 'late synthetic host A failure' })
          }
          await attemptA.settled
          const aLateSettlement = attemptA.read()
          if (aLateSettlement.status !== 'fulfilled') {
            throw new Error('Host A late preparation rejected instead of returning a result.')
          }
          expectExitFailure(aLateSettlement.value, 'EXIT_OWNER_ENDED')
          await drainSettledUiWork()

          expect(JSON.stringify(instanceA.updates)).toBe(aEventsBeforeLateResult)
          expect(JSON.stringify(instanceB.updates)).toBe(bEventsBeforeLateResult)
          expect(instanceA.model.value.autoStart).toBe(aModelBeforeLateResult)
          expect(instanceB.model.value.autoStart).toBe(bModelBeforeLateResult)
          expect(JSON.stringify(api.showNotification.mock.calls)).toBe(notificationsBeforeLateResult)
          expect(alertServiceCallSnapshot()).toBe(alertsBeforeLateResult)
          expect(notificationServiceCallSnapshot()).toBe(notificationServicesBeforeLateResult)
          expect({
            connected: buttonB.isConnected,
            label: buttonB.getAttribute('aria-label'),
            pressed: buttonB.getAttribute('aria-pressed'),
            text: buttonB.textContent?.trim(),
          }).toEqual(buttonBAtBaseline)
          expect(instanceA.host.isConnected).toBe(false)
          expect(instanceB.host.isConnected).toBe(true)
          expect(api.setAutoStart.mock.calls).toEqual([[true], [true]])
          expect(api.databaseSnapshotCreate).not.toHaveBeenCalled()
          expect(saveManagerSaveSettings).not.toHaveBeenCalled()
        } finally {
          instanceB.cleanup()
        }
      } finally {
        instanceA.cleanup()
      }
    }
  })
})

function expectExitResult(value: unknown): void {
  expect(readExitResult(value)).toEqual({ ok: true })
}

describe('GeneralSettings browser notification native-action regressions', () => {
  it('does not create a browser notification after the normal control owner unmounts during permission', async () => {
    const permission = createDeferred<NotificationPermission>()
    const browser = installBrowserNotification('default', () => permission.promise)
    const api = createSyntheticElectronApi()
    Reflect.deleteProperty(api, 'showNotification')
    const harness = mountGeneralSettings()

    requireToggle(harness.host, localized('settings.autoStart.title')).click()
    await drainSettledUiWork()

    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(browser.requestPermission).toHaveBeenCalledTimes(1)
    expect(browser.created).toHaveLength(0)

    harness.cleanup()
    permission.resolve('granted')
    await drainSettledUiWork()

    expect(harness.host.isConnected).toBe(false)
    expect(harness.model.value.autoStart).toBe(true)
    expect(browser.created).toHaveLength(0)
  })

  it('does not create a browser notification after terminal commit while still mounted', async () => {
    const permission = createDeferred<NotificationPermission>()
    const browser = installBrowserNotification('default', () => permission.promise)
    const api = createSyntheticElectronApi()
    Reflect.deleteProperty(api, 'showNotification')
    const harness = mountGeneralSettings()

    requireToggle(harness.host, localized('settings.autoStart.title')).click()
    await drainSettledUiWork()
    expect(browser.requestPermission).toHaveBeenCalledTimes(1)

    const attemptId = 'browser-permission-terminal-commit'
    expectExitResult(await requirePrepareExit(harness.general.vm)(attemptId))
    expectExitResult(await requireCommitExit(harness.general.vm)(attemptId))
    expect(harness.host.isConnected).toBe(true)

    permission.resolve('granted')
    await drainSettledUiWork()

    expect(harness.host.isConnected).toBe(true)
    expect(browser.created).toHaveLength(0)
  })

  it('keeps browser notifications available to another active GeneralSettings instance', async () => {
    const browser = installBrowserNotification('granted', () => Promise.resolve('granted'))
    const api = createSyntheticElectronApi()
    Reflect.deleteProperty(api, 'showNotification')
    const endedHarness = mountGeneralSettings()
    const activeHarness = mountGeneralSettings()

    const attemptId = 'sibling-browser-notification-terminal-commit'
    expectExitResult(await requirePrepareExit(endedHarness.general.vm)(attemptId))
    expectExitResult(await requireCommitExit(endedHarness.general.vm)(attemptId))

    requireToggle(activeHarness.host, localized('settings.autoStart.title')).click()
    await drainSettledUiWork()

    expect(endedHarness.host.isConnected).toBe(true)
    expect(activeHarness.host.isConnected).toBe(true)
    expect(activeHarness.model.value.autoStart).toBe(true)
    expect(browser.created).toHaveLength(1)
    expect(browser.created[0].title).toBe(localized('settings.general.autoStartUpdated'))
  })

  it('contains a rejected browser permission request after a successful normal setting control', async () => {
    const api = createSyntheticElectronApi()
    Reflect.deleteProperty(api, 'showNotification')
    const browser = installBrowserNotification(
      'default',
      () => Promise.reject(new Error('synthetic permission rejection')),
    )
    const harness = mountGeneralSettings()

    requireToggle(harness.host, localized('settings.autoStart.title')).click()
    await drainSettledUiWork()

    expect(api.setAutoStart).toHaveBeenCalledWith(true)
    expect(harness.model.value.autoStart).toBe(true)
    expect(browser.requestPermission).toHaveBeenCalledTimes(1)
    expect(browser.created).toHaveLength(0)
  })
})
