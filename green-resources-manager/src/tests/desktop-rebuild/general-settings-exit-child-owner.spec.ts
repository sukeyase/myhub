import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'
import i18n from '../../locales'
import type {
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
  DatabaseSnapshotOpenLastResult,
} from '../../types/databaseSnapshot'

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
type DirectoryPickResult =
  | { success: true; directory: string; message?: string; copiedFiles?: number }
  | { success: false; error?: string }
type ExitResult = { ok: true } | { ok: false; code: string }
type PromiseSettlement =
  | { status: 'pending' }
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown }
type SettlementObserver = {
  read: () => PromiseSettlement
  settled: Promise<void>
}
type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  release: () => void
}
type GeneralExitOwner = {
  prepareExit: (attemptId: string) => Promise<unknown>
  commitExit: (attemptId: string) => Promise<unknown>
  abortExit: (attemptId: string) => unknown
}
type SyntheticElectronApi = {
  setSaveDataDirectory: () => Promise<DirectoryPickResult>
  databaseSnapshotCreate: () => Promise<DatabaseSnapshotCreateResult>
  databaseSnapshotInspect: () => Promise<DatabaseSnapshotInspectResult>
  databaseSnapshotOpenLast: () => Promise<DatabaseSnapshotOpenLastResult>
}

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

// This DOM substitute exercises SettingSelect's declared update:modelValue event.
// SettingFilePicker and DatabaseSnapshotSettings remain their real components.
const SettingSelectStub = defineComponent({
  name: 'SettingSelect',
  props: {
    title: { type: String, default: '' },
    modelValue: { type: String, default: '' },
    options: { type: Array, default: () => [] },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return {
      onChange(event: Event) {
        if (props.disabled) return
        const target = event.target
        if (target instanceof HTMLSelectElement) {
          emit('update:modelValue', target.value)
        }
      },
    }
  },
  template: '<select :aria-label=\"title\" :value=\"modelValue\" :disabled=\"disabled\" @change=\"onChange\"><option value=\"default\">default</option><option value=\"custom\">custom</option></select>',
})

const generalSettingsStubs = {
  SettingSelect: SettingSelectStub,
  SettingToggle: true,
  SettingInput: true,
  SettingSlider: true,
  FunShortcutInput: true,
  AppIcon: true,
}

const snapshotManifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot',
  formatVersion: 1,
  scope: 'database-only',
  schemaVersion: 12,
  databaseFile: 'database.db',
  createdAt: '2026-10-09T07:20:00.000Z',
}

const ownedMountCleanups: Array<() => void> = []
const ownedDeferredReleases: Array<() => void> = []
const ownedDeferredDrains: Array<Promise<void>> = []
const ownedSettlementObservers: SettlementObserver[] = []
const ownedPublicProbeObservers: SettlementObserver[] = []

let originalLocale: typeof i18n.global.locale.value
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalAlertDescriptor: PropertyDescriptor | undefined
const windowAlert = vi.fn()

function makeSettings(overrides: Partial<GeneralSettingsModel> = {}): GeneralSettingsModel {
  return {
    theme: 'a',
    autoStart: false,
    minimizeToTray: false,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: 'https://synthetic.example/original',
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

function installElectronApi(api: SyntheticElectronApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function createSyntheticElectronApi(
  setSaveDataDirectory: () => Promise<DirectoryPickResult>,
) {
  const databaseSnapshotCreate = vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => ({
    ok: true,
    manifest: snapshotManifest,
  }))
  const databaseSnapshotInspect = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => ({
    ok: true,
    manifest: snapshotManifest,
    verification: 'database-only',
    restoreReady: false,
  }))
  const databaseSnapshotOpenLast = vi.fn(async (): Promise<DatabaseSnapshotOpenLastResult> => ({
    ok: true,
  }))

  return {
    api: {
      setSaveDataDirectory,
      databaseSnapshotCreate,
      databaseSnapshotInspect,
      databaseSnapshotOpenLast,
    },
    databaseSnapshotCreate,
    databaseSnapshotInspect,
    databaseSnapshotOpenLast,
  }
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
    name: 'GeneralSettingsChildExitTestHost',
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
    if (!general.exists()) throw new Error('The real GeneralSettings component did not mount.')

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

function isGeneralExitOwner(value: unknown): value is GeneralExitOwner {
  return isRecord(value)
    && 'prepareExit' in value
    && typeof value.prepareExit === 'function'
    && 'commitExit' in value
    && typeof value.commitExit === 'function'
    && 'abortExit' in value
    && typeof value.abortExit === 'function'
}

function requireGeneralExitOwner(value: unknown): GeneralExitOwner {
  if (!isGeneralExitOwner(value)) {
    throw new Error(
      'GeneralSettings must expose the public prepareExit, commitExit, and abortExit contract.',
    )
  }
  return value
}

function createDeferred<T>(fallback: T): Deferred<T> {
  let settled = false
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const drained = promise.then(
    () => undefined,
    () => undefined,
  )
  ownedDeferredDrains.push(drained)

  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const release = () => resolve(fallback)
  ownedDeferredReleases.push(release)
  return { promise, resolve, release }
}

function observeSettlement(promise: Promise<unknown>): SettlementObserver {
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
  ownedSettlementObservers.push(observer)
  return observer
}

function observePublicProbe(promise: Promise<unknown>): SettlementObserver {
  const observer = observeSettlement(promise)
  ownedPublicProbeObservers.push(observer)
  return observer
}

async function drainBoundedUiWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

async function verifySettlementObserver(): Promise<void> {
  const fulfilled = observeSettlement(Promise.resolve('settled'))
  const rejected = observeSettlement(Promise.reject(new Error('owned observer sanity rejection')))
  const pending = createDeferred('released')
  const pendingObserver = observeSettlement(pending.promise)

  await drainBoundedUiWork()
  expect(fulfilled.read()).toEqual({ status: 'fulfilled', value: 'settled' })
  expect(rejected.read().status).toBe('rejected')
  expect(pendingObserver.read()).toEqual({ status: 'pending' })

  pending.release()
  await drainBoundedUiWork()
  expect(pendingObserver.read()).toEqual({ status: 'fulfilled', value: 'released' })

  ownedDeferredReleases.length = 0
  ownedDeferredDrains.length = 0
  ownedSettlementObservers.length = 0
}

function requireBrowseButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('.btn-browse')
  if (!button) throw new Error('The real custom SettingFilePicker browse button was not found.')
  return button
}

function requireSettingSelect(host: HTMLElement, label: string): HTMLSelectElement {
  const select = Array.from(host.querySelectorAll<HTMLSelectElement>('select[aria-label]'))
    .find(candidate => candidate.getAttribute('aria-label') === label)
  if (!select) throw new Error('The setting select was not found: ' + label)
  return select
}

function requireButton(host: HTMLElement, testId: string): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('[data-testid=\"' + testId + '\"]')
  if (!button) throw new Error('The real snapshot button was not found: ' + testId)
  return button
}

function requireModalButton(modal: HTMLElement, testId: string): HTMLButtonElement {
  const button = modal.querySelector<HTMLButtonElement>('[data-testid=\"' + testId + '\"]')
  if (!button) throw new Error('The real snapshot modal button was not found: ' + testId)
  return button
}

function localized(key: string): string {
  return String(i18n.global.t(key))
}

function readExitResult(value: unknown): ExitResult {
  if (!isRecord(value)) throw new Error('GeneralSettings returned a non-object exit result.')
  if (value.ok === true) return { ok: true }
  if (value.ok === false && typeof value.code === 'string') {
    return { ok: false, code: value.code }
  }
  throw new Error('GeneralSettings returned an invalid exit result.')
}

function expectFulfilledExit(observer: SettlementObserver, expected: ExitResult): void {
  const settlement = observer.read()
  expect(settlement.status).toBe('fulfilled')
  if (settlement.status !== 'fulfilled') return
  expect(readExitResult(settlement.value)).toEqual(expected)
}

function expectAppliedBrowse(
  harness: ReturnType<typeof mountGeneralSettings>,
  directory: string,
): void {
  expect(harness.updates).toEqual([
    { key: 'saveDataPath', value: directory },
    { key: 'saveDataPath', value: directory },
    { key: 'saveDataLocation', value: 'custom' },
  ])
  expect(harness.model.value.saveDataPath).toBe(directory)
  expect(harness.model.value.saveDataLocation).toBe('custom')
  expect(saveManagerSetDataDirectory).toHaveBeenCalledTimes(1)
  expect(saveManagerSetDataDirectory).toHaveBeenCalledWith(directory + '/SaveData')
  expect(saveManagerSaveSettings).not.toHaveBeenCalled()
}

beforeEach(async () => {
  originalLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')

  alertError.mockClear()
  alertWarning.mockClear()
  notificationToast.mockClear()
  notificationSuccess.mockClear()
  notificationWarning.mockClear()
  notificationError.mockClear()
  notificationInfo.mockClear()
  saveManagerSetDataDirectory.mockClear()
  saveManagerSetDataDirectory.mockReturnValue(true)
  saveManagerSaveSettings.mockClear()
  windowAlert.mockClear()

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: windowAlert,
  })

  await verifySettlementObserver()
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []

  for (let index = ownedMountCleanups.length - 1; index >= 0; index -= 1) {
    try {
      ownedMountCleanups[index]()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  ownedMountCleanups.length = 0

  for (let index = ownedDeferredReleases.length - 1; index >= 0; index -= 1) {
    try {
      ownedDeferredReleases[index]()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  try {
    await Promise.all(ownedDeferredDrains)
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    await drainBoundedUiWork()
  } catch (error) {
    cleanupErrors.push(error)
  }

  const pendingCount = ownedSettlementObservers
    .filter(observer => observer.read().status === 'pending').length
  if (pendingCount > 0) {
    cleanupErrors.push(new Error(
      'Owned General exit fixture work remained pending after bounded drain: ' + pendingCount,
    ))
  }
  const rejectedProbeCount = ownedPublicProbeObservers
    .filter(observer => observer.read().status === 'rejected').length
  if (rejectedProbeCount > 0) {
    cleanupErrors.push(new Error(
      'A public General exit probe rejected instead of returning ExitResult: ' + rejectedProbeCount,
    ))
  }

  ownedDeferredReleases.length = 0
  ownedDeferredDrains.length = 0
  ownedSettlementObservers.length = 0
  ownedPublicProbeObservers.length = 0

  try {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    if (originalAlertDescriptor) {
      Object.defineProperty(window, 'alert', originalAlertDescriptor)
    } else {
      Reflect.deleteProperty(window, 'alert')
    }
  } catch (error) {
    cleanupErrors.push(error)
  } finally {
    try {
      i18n.global.locale.value = originalLocale
    } catch (error) {
      cleanupErrors.push(error)
    } finally {
      vi.restoreAllMocks()
    }
  }

  if (cleanupErrors.length > 0) {
    const firstError = cleanupErrors[0]
    if (firstError instanceof Error) throw firstError
    throw new Error('General child exit fixture cleanup failed: ' + String(firstError))
  }
})

describe('GeneralSettings real child exit handoff', () => {
  it('routes the real custom Picker success through the parent without a settings-save call', async () => {
    const heldPick = createDeferred<DirectoryPickResult>({
      success: false,
      error: 'owned fixture released after unmount',
    })
    const setSaveDataDirectory = vi.fn(() => heldPick.promise)
    const synthetic = createSyntheticElectronApi(setSaveDataDirectory)
    installElectronApi(synthetic.api)

    const harness = mountGeneralSettings({
      saveDataLocation: 'custom',
      saveDataPath: '/owned-fixture/original',
    })
    expect(harness.wrapper.findComponent(SettingFilePicker).exists()).toBe(true)
    expect(harness.wrapper.findComponent(DatabaseSnapshotSettings).exists()).toBe(true)

    requireBrowseButton(harness.host).click()
    await nextTick()

    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(setSaveDataDirectory).toHaveBeenCalledWith()
    expect(harness.updates).toEqual([])
    expect(harness.model.value.saveDataPath).toBe('/owned-fixture/original')
    expect(saveManagerSetDataDirectory).not.toHaveBeenCalled()

    const directory = '/owned-fixture/picker-selected'
    heldPick.resolve({
      success: true,
      directory,
      message: 'synthetic picker result',
      copiedFiles: 0,
    })
    await drainBoundedUiWork()

    expectAppliedBrowse(harness, directory)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(synthetic.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(synthetic.databaseSnapshotInspect).not.toHaveBeenCalled()
  })

  it('coalesces a held Picker exit while blocking location changes and a new snapshot request', async () => {
    const heldPick = createDeferred<DirectoryPickResult>({
      success: false,
      error: 'owned fixture released after unmount',
    })
    const setSaveDataDirectory = vi.fn(() => heldPick.promise)
    const synthetic = createSyntheticElectronApi(setSaveDataDirectory)
    installElectronApi(synthetic.api)

    const harness = mountGeneralSettings({
      saveDataLocation: 'custom',
      saveDataPath: '/owned-fixture/original',
    })
    const owner = requireGeneralExitOwner(harness.general.vm)
    expect(harness.wrapper.findComponent(SettingFilePicker).exists()).toBe(true)
    expect(harness.wrapper.findComponent(DatabaseSnapshotSettings).exists()).toBe(true)

    requireBrowseButton(harness.host).click()
    await nextTick()
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(harness.updates).toEqual([])

    const attemptId = 'general-held-picker'
    const preparation = owner.prepareExit(attemptId)
    const samePreparation = owner.prepareExit(attemptId)
    expect(samePreparation).toBe(preparation)
    const preparationObserver = observePublicProbe(preparation)
    observePublicProbe(samePreparation)
    await drainBoundedUiWork()
    expect(preparationObserver.read()).toEqual({ status: 'pending' })

    const locationSelect = requireSettingSelect(
      harness.host,
      localized('settings.saveData.title'),
    )
    if (!locationSelect.disabled) {
      locationSelect.value = 'default'
      locationSelect.dispatchEvent(new Event('change', { bubbles: true }))
    }
    await drainBoundedUiWork()
    expect(harness.model.value.saveDataLocation).toBe('custom')
    expect(harness.updates).toEqual([])
    expect(harness.wrapper.findComponent(SettingFilePicker).exists()).toBe(true)

    requireButton(harness.host, 'database-snapshot-create').click()
    await drainBoundedUiWork()
    expect(synthetic.databaseSnapshotCreate).not.toHaveBeenCalled()

    const directory = '/owned-fixture/picker-selected'
    heldPick.resolve({
      success: true,
      directory,
      message: 'synthetic picker result',
      copiedFiles: 0,
    })
    await drainBoundedUiWork()
    expectFulfilledExit(preparationObserver, { ok: true })
    expectAppliedBrowse(harness, directory)

    const commitObserver = observePublicProbe(owner.commitExit(attemptId))
    await drainBoundedUiWork()
    expectFulfilledExit(commitObserver, { ok: true })
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(synthetic.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('keeps the real Snapshot dialog and focus intact after a failed prepare, then allows a fresh attempt', async () => {
    const setSaveDataDirectory = vi.fn(async (): Promise<DirectoryPickResult> => ({
      success: false,
      error: 'unexpected save-data picker request',
    }))
    const synthetic = createSyntheticElectronApi(setSaveDataDirectory)
    installElectronApi(synthetic.api)

    const harness = mountGeneralSettings()
    const owner = requireGeneralExitOwner(harness.general.vm)
    expect(harness.wrapper.findComponent(DatabaseSnapshotSettings).exists()).toBe(true)

    const inspectButton = requireButton(harness.host, 'database-snapshot-inspect')
    inspectButton.focus()
    inspectButton.click()
    await drainBoundedUiWork()
    const detailsButton = requireButton(harness.host, 'database-snapshot-view-details')
    detailsButton.click()
    await drainBoundedUiWork()

    const dialog = document.body.querySelector<HTMLElement>(
      '[data-testid=\"database-snapshot-dialog\"]',
    )
    if (!dialog) throw new Error('The real teleported snapshot inspection dialog did not open.')
    const headerClose = requireModalButton(dialog, 'database-snapshot-dialog-header-close')
    expect(harness.host.hasAttribute('inert')).toBe(true)
    expect(harness.host.getAttribute('aria-hidden')).toBe('true')
    expect(document.activeElement).toBe(headerClose)

    const failedPreparation = observePublicProbe(owner.prepareExit('snapshot-dialog-open'))
    await drainBoundedUiWork()
    expectFulfilledExit(failedPreparation, { ok: false, code: 'EXIT_DIALOG_OPEN' })

    const busyPreparation = observePublicProbe(owner.prepareExit('snapshot-dialog-follow-up'))
    await drainBoundedUiWork()
    expectFulfilledExit(busyPreparation, { ok: false, code: 'EXIT_ATTEMPT_BUSY' })

    requireButton(harness.host, 'database-snapshot-create').click()
    await drainBoundedUiWork()
    expect(synthetic.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(synthetic.databaseSnapshotInspect).toHaveBeenCalledTimes(1)

    expect(inspectButton.disabled).toBe(false)
    requireModalButton(dialog, 'database-snapshot-dialog-close').click()
    await drainBoundedUiWork()
    expect(document.body.querySelector('[data-testid=\"database-snapshot-dialog\"]')).toBeNull()
    expect(harness.host.hasAttribute('inert')).toBe(false)
    expect(harness.host.getAttribute('aria-hidden')).toBe('false')
    expect(inspectButton.disabled).toBe(false)
    expect(document.activeElement).toBe(detailsButton)

    expect(readExitResult(owner.abortExit('snapshot-dialog-open'))).toEqual({ ok: true })
    const retry = observePublicProbe(owner.prepareExit('snapshot-after-close'))
    await drainBoundedUiWork()
    expectFulfilledExit(retry, { ok: true })
    const commit = observePublicProbe(owner.commitExit('snapshot-after-close'))
    await drainBoundedUiWork()
    expectFulfilledExit(commit, { ok: true })

    expect(synthetic.databaseSnapshotInspect).toHaveBeenCalledTimes(1)
    expect(synthetic.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(harness.updates).toEqual([])
    expect(saveManagerSetDataDirectory).not.toHaveBeenCalled()
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('isolates a held child after unmount while another real General host completes independently', async () => {
    const latePick = createDeferred<DirectoryPickResult>({
      success: false,
      error: 'owned fixture released after unmount',
    })
    const successfulB: DirectoryPickResult = {
      success: true,
      directory: '/owned-fixture/host-b',
      message: 'synthetic host B result',
      copiedFiles: 0,
    }
    const requests: Array<Promise<DirectoryPickResult>> = [
      latePick.promise,
      Promise.resolve(successfulB),
    ]
    const setSaveDataDirectory = vi.fn((): Promise<DirectoryPickResult> => {
      const request = requests.shift()
      if (!request) return Promise.reject(new Error('Unexpected synthetic picker request.'))
      return request
    })
    const synthetic = createSyntheticElectronApi(setSaveDataDirectory)
    installElectronApi(synthetic.api)

    const documentAddListener = vi.spyOn(document, 'addEventListener')
    const documentRemoveListener = vi.spyOn(document, 'removeEventListener')
    const windowAddListener = vi.spyOn(window, 'addEventListener')
    const windowRemoveListener = vi.spyOn(window, 'removeEventListener')
    const documentAddStart = documentAddListener.mock.calls.length
    const documentRemoveStart = documentRemoveListener.mock.calls.length
    const windowAddStart = windowAddListener.mock.calls.length
    const windowRemoveStart = windowRemoveListener.mock.calls.length

    const hostA = mountGeneralSettings({
      saveDataLocation: 'custom',
      saveDataPath: '/owned-fixture/host-a-before',
    })
    const ownerA = requireGeneralExitOwner(hostA.general.vm)
    expect(hostA.wrapper.findComponent(DatabaseSnapshotSettings).exists()).toBe(true)
    requireBrowseButton(hostA.host).click()
    await nextTick()
    const nativeAObserver = observeSettlement(latePick.promise)
    const preparationA = observePublicProbe(ownerA.prepareExit('host-a-held'))
    await drainBoundedUiWork()
    expect(preparationA.read()).toEqual({ status: 'pending' })
    expect(nativeAObserver.read()).toEqual({ status: 'pending' })

    hostA.cleanup()
    expect(hostA.host.isConnected).toBe(false)
    for (const [type, listener, options] of documentAddListener.mock.calls.slice(documentAddStart)) {
      expect(documentRemoveListener.mock.calls.slice(documentRemoveStart).some(
        ([removedType, removedListener, removedOptions]) =>
          removedType === type && removedListener === listener && removedOptions === options,
      )).toBe(true)
    }
    for (const [type, listener, options] of windowAddListener.mock.calls.slice(windowAddStart)) {
      expect(windowRemoveListener.mock.calls.slice(windowRemoveStart).some(
        ([removedType, removedListener, removedOptions]) =>
          removedType === type && removedListener === listener && removedOptions === options,
      )).toBe(true)
    }
    const afterEnd = observePublicProbe(ownerA.prepareExit('host-a-after-end'))
    await drainBoundedUiWork()
    expectFulfilledExit(afterEnd, { ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(nativeAObserver.read()).toEqual({ status: 'pending' })

    const hostB = mountGeneralSettings({
      saveDataLocation: 'custom',
      saveDataPath: '/owned-fixture/host-b-before',
    })
    requireGeneralExitOwner(hostB.general.vm)
    expect(hostB.wrapper.findComponent(DatabaseSnapshotSettings).exists()).toBe(true)
    requireBrowseButton(hostB.host).click()
    await drainBoundedUiWork()
    expectAppliedBrowse(hostB, successfulB.directory)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(2)
    expect(setSaveDataDirectory).toHaveBeenNthCalledWith(1)
    expect(setSaveDataDirectory).toHaveBeenNthCalledWith(2)
    expect(nativeAObserver.read()).toEqual({ status: 'pending' })

    const documentAddBeforeLateResult = documentAddListener.mock.calls.length
    const windowAddBeforeLateResult = windowAddListener.mock.calls.length
    latePick.resolve({
      success: true,
      directory: '/owned-fixture/late-host-a',
      message: 'synthetic late host A result',
      copiedFiles: 0,
    })
    await drainBoundedUiWork()

    expectFulfilledExit(preparationA, { ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(nativeAObserver.read().status).toBe('fulfilled')
    expect(hostA.updates).toEqual([])
    expect(hostA.model.value.saveDataPath).toBe('/owned-fixture/host-a-before')
    expect(hostB.model.value.saveDataPath).toBe(successfulB.directory)
    expect(saveManagerSetDataDirectory).toHaveBeenCalledTimes(1)
    expect(saveManagerSetDataDirectory).toHaveBeenCalledWith(successfulB.directory + '/SaveData')
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
    expect(notificationSuccess).toHaveBeenCalledTimes(1)
    expect(windowAlert).not.toHaveBeenCalled()
    expect(documentAddListener.mock.calls.length).toBe(documentAddBeforeLateResult)
    expect(windowAddListener.mock.calls.length).toBe(windowAddBeforeLateResult)
    expect(document.body.querySelector('[data-testid=\"database-snapshot-modal-layer\"]')).toBeNull()
  })
})
