import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive } from 'vue'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import i18n from '../../locales'

type ElectronApi = NonNullable<Window['electronAPI']>
type FolderOperationResult = Awaited<ReturnType<ElectronApi['ensureDirectory']>>
type FolderOperations = Pick<ElectronApi, 'ensureDirectory' | 'openFolder'>

type DeferredFolderOperation = {
  promise: Promise<FolderOperationResult>
  resolve: (value: FolderOperationResult) => void
}

type SettingsUpdate = {
  key: string
  value: string | boolean | number
}

type MountedGeneralSettingsHost = ReturnType<typeof mountGeneralSettingsHost>
type FolderOperationsMock = ReturnType<typeof createFolderOperations>

type ButtonPresentation = {
  connected: boolean
  text: string
  disabled: boolean
}

type LateFolderBaseline = {
  api: FolderOperationsMock
  instanceA: MountedGeneralSettingsHost
  instanceB: MountedGeneralSettingsHost
  buttonA: HTMLButtonElement
  buttonB: HTMLButtonElement
  settingsA: string
  settingsB: string
  generalEventsA: string
  generalEventsB: string
  parentUpdatesA: string
  parentUpdatesB: string
  nativeCalls: string
  notificationCalls: string
  buttonAPresentation: ButtonPresentation
  buttonBPresentation: ButtonPresentation
}

const SYNTHETIC_SAVE_DATA_PATH_A = 'C:\\__GRM_TEST_ONLY__\\SaveData-A'
const SYNTHETIC_SAVE_DATA_PATH_B = 'C:\\__GRM_TEST_ONLY__\\SaveData-B'
const CONTROLLED_ENSURE_ERROR = 'controlled ensureDirectory failure'
const CONTROLLED_OPEN_ERROR = 'controlled openFolder failure'
const CONTROLLED_LATE_OPEN_ERROR = 'late controlled openFolder failure'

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

const generalSettingsStubs = {
  SettingToggle: true,
  SettingSelect: true,
  SettingInput: true,
  SettingSlider: true,
  SettingFilePicker: true,
  DatabaseSnapshotSettings: true,
}

let originalLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function makeSettings(saveDataPath: string) {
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
    showWindowShortcut: 'Ctrl+Shift+F11',
    saveDataLocation: 'custom',
    saveDataPath,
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

function mountGeneralSettingsHost(saveDataPath: string) {
  const { host, mountPoint } = createOwnedHost()
  const settings = reactive(makeSettings(saveDataPath))
  const parentUpdates: SettingsUpdate[] = []

  const handleSettingsUpdate = (update: SettingsUpdate) => {
    parentUpdates.push({ key: update.key, value: update.value })
  }

  const SettingsHost = defineComponent({
    name: 'GeneralSettingsSaveDataFolderHost',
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

function installElectronApi(api: FolderOperations): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function deferredFolderOperation(): DeferredFolderOperation {
  let settled = false
  let resolvePromise!: (value: FolderOperationResult) => void
  const promise = new Promise<FolderOperationResult>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: FolderOperationResult) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  ownedDeferredReleases.push(() => resolve({
    success: false,
    error: 'afterEach controlled deferred release',
  }))
  return { promise, resolve }
}

function createFolderOperations(
  ensureResults: DeferredFolderOperation[],
  openResults: DeferredFolderOperation[],
) {
  let ensureRequestIndex = 0
  let openRequestIndex = 0

  const ensureDirectory = vi.fn((_dirPath: string): Promise<FolderOperationResult> => {
    const pending = ensureResults[ensureRequestIndex]
    ensureRequestIndex += 1
    return pending?.promise ?? deferredFolderOperation().promise
  })
  const openFolder = vi.fn((_filePath: string): Promise<FolderOperationResult> => {
    const pending = openResults[openRequestIndex]
    openRequestIndex += 1
    return pending?.promise ?? deferredFolderOperation().promise
  })

  installElectronApi({ ensureDirectory, openFolder })
  return { ensureDirectory, openFolder }
}

function localized(key: string, values?: Record<string, string>): string {
  return values === undefined
    ? String(i18n.global.t(key))
    : String(i18n.global.t(key, values))
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function requireOpenFolderButton(host: HTMLElement): HTMLButtonElement {
  const expectedText = normalizeText(localized('settings.saveData.openFolderButton'))
  const matches = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
    .filter((button) => normalizeText(button.textContent ?? '') === expectedText)

  if (matches.length !== 1) {
    throw new Error(
      'Expected exactly one real localized open-folder button; found ' + matches.length + '.',
    )
  }
  return matches[0]
}

async function clickOpenFolderButton(
  mounted: MountedGeneralSettingsHost,
): Promise<HTMLButtonElement> {
  const button = requireOpenFolderButton(mounted.host)
  if (!button.isConnected) {
    throw new Error('The localized open-folder button is not connected to its real host.')
  }
  button.click()
  await nextTick()
  return button
}

function generalSettingsEventsSnapshot(
  mounted: MountedGeneralSettingsHost,
): string {
  return JSON.stringify(mounted.general.emitted('update:settings') ?? [])
}

function parentUpdatesSnapshot(mounted: MountedGeneralSettingsHost): string {
  return JSON.stringify(mounted.parentUpdates)
}

function settingsSnapshot(mounted: MountedGeneralSettingsHost): string {
  return JSON.stringify({
    saveDataLocation: mounted.settings.saveDataLocation,
    saveDataPath: mounted.settings.saveDataPath,
  })
}

function folderApiCallsSnapshot(api: FolderOperationsMock): string {
  return JSON.stringify({
    ensureDirectory: api.ensureDirectory.mock.calls,
    openFolder: api.openFolder.mock.calls,
  })
}

function notificationServiceCallSnapshot(): string {
  return JSON.stringify({
    toast: notificationToast.mock.calls,
    success: notificationSuccess.mock.calls,
    error: notificationError.mock.calls,
    info: notificationInfo.mock.calls,
  })
}

function buttonPresentation(button: HTMLButtonElement): ButtonPresentation {
  return {
    connected: button.isConnected,
    text: normalizeText(button.textContent ?? ''),
    disabled: button.disabled,
  }
}

async function drainDeferredWork(): Promise<void> {
  await flushPromises()
  await nextTick()
}

async function releaseAndDrainOwnedDeferreds(
  rememberCleanupFailure: (error: unknown) => void,
): Promise<void> {
  let releasedCount = 0
  while (releasedCount < ownedDeferredReleases.length) {
    const releases = ownedDeferredReleases.slice(releasedCount)
    releasedCount = ownedDeferredReleases.length
    for (const release of releases) {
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
  }
}

function captureLateFolderBaseline(
  api: FolderOperationsMock,
  instanceA: MountedGeneralSettingsHost,
  instanceB: MountedGeneralSettingsHost,
  buttonA: HTMLButtonElement,
  buttonB: HTMLButtonElement,
): LateFolderBaseline {
  return {
    api,
    instanceA,
    instanceB,
    buttonA,
    buttonB,
    settingsA: settingsSnapshot(instanceA),
    settingsB: settingsSnapshot(instanceB),
    generalEventsA: generalSettingsEventsSnapshot(instanceA),
    generalEventsB: generalSettingsEventsSnapshot(instanceB),
    parentUpdatesA: parentUpdatesSnapshot(instanceA),
    parentUpdatesB: parentUpdatesSnapshot(instanceB),
    nativeCalls: folderApiCallsSnapshot(api),
    notificationCalls: notificationServiceCallSnapshot(),
    buttonAPresentation: buttonPresentation(buttonA),
    buttonBPresentation: buttonPresentation(buttonB),
  }
}

function expectLateFolderBaselineUnchanged(baseline: LateFolderBaseline): void {
  expect(generalSettingsEventsSnapshot(baseline.instanceA)).toBe(baseline.generalEventsA)
  expect(generalSettingsEventsSnapshot(baseline.instanceB)).toBe(baseline.generalEventsB)
  expect(parentUpdatesSnapshot(baseline.instanceA)).toBe(baseline.parentUpdatesA)
  expect(parentUpdatesSnapshot(baseline.instanceB)).toBe(baseline.parentUpdatesB)
  expect(settingsSnapshot(baseline.instanceA)).toBe(baseline.settingsA)
  expect(settingsSnapshot(baseline.instanceB)).toBe(baseline.settingsB)
  expect(folderApiCallsSnapshot(baseline.api)).toBe(baseline.nativeCalls)
  expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCalls)
  expect(buttonPresentation(baseline.buttonA)).toEqual(baseline.buttonAPresentation)
  expect(buttonPresentation(baseline.buttonB)).toEqual(baseline.buttonBPresentation)
}

async function establishUnmountedAAndSuccessfulBWhileAEnsureIsPending(
  ensureA: DeferredFolderOperation,
  ensureB: DeferredFolderOperation,
  openB: DeferredFolderOperation,
  unexpectedOpenA: DeferredFolderOperation,
): Promise<LateFolderBaseline> {
  const api = createFolderOperations(
    [ensureA, ensureB],
    [openB, unexpectedOpenA],
  )
  const instanceA = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_A)
  const buttonA = await clickOpenFolderButton(instanceA)

  expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
  expect(api.openFolder.mock.calls).toEqual([])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(buttonA.isConnected).toBe(false)

  const instanceB = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_B)
  const buttonB = await clickOpenFolderButton(instanceB)
  expect(api.ensureDirectory.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])
  expect(api.openFolder.mock.calls).toEqual([])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  ensureB.resolve({ success: true })
  await drainDeferredWork()
  expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_B]])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  openB.resolve({ success: true })
  await drainDeferredWork()
  expect(notificationSuccess.mock.calls).toEqual([[
    localized('settings.general.folderOpened'),
    localized('settings.general.folderOpenedDetail', {
      path: SYNTHETIC_SAVE_DATA_PATH_B,
    }),
  ]])
  expect(notificationError).not.toHaveBeenCalled()
  expect(notificationInfo).not.toHaveBeenCalled()
  expect(api.ensureDirectory.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])
  expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_B]])

  return captureLateFolderBaseline(api, instanceA, instanceB, buttonA, buttonB)
}

async function establishUnmountedAAndSuccessfulBWhileAOpenIsPending(
  ensureA: DeferredFolderOperation,
  ensureB: DeferredFolderOperation,
  openA: DeferredFolderOperation,
  openB: DeferredFolderOperation,
): Promise<LateFolderBaseline> {
  const api = createFolderOperations(
    [ensureA, ensureB],
    [openA, openB],
  )
  const instanceA = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_A)
  const buttonA = await clickOpenFolderButton(instanceA)

  expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
  expect(api.openFolder.mock.calls).toEqual([])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  ensureA.resolve({ success: true })
  await drainDeferredWork()
  expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  instanceA.cleanup()
  expect(instanceA.host.isConnected).toBe(false)
  expect(buttonA.isConnected).toBe(false)

  const instanceB = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_B)
  const buttonB = await clickOpenFolderButton(instanceB)
  expect(api.ensureDirectory.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])
  expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])

  ensureB.resolve({ success: true })
  await drainDeferredWork()
  expect(api.openFolder.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])
  expect(notificationServiceCallSnapshot()).toBe(JSON.stringify({
    toast: [],
    success: [],
    error: [],
    info: [],
  }))

  openB.resolve({ success: true })
  await drainDeferredWork()
  expect(notificationSuccess.mock.calls).toEqual([[
    localized('settings.general.folderOpened'),
    localized('settings.general.folderOpenedDetail', {
      path: SYNTHETIC_SAVE_DATA_PATH_B,
    }),
  ]])
  expect(notificationError).not.toHaveBeenCalled()
  expect(notificationInfo).not.toHaveBeenCalled()
  expect(api.ensureDirectory.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])
  expect(api.openFolder.mock.calls).toEqual([
    [SYNTHETIC_SAVE_DATA_PATH_A],
    [SYNTHETIC_SAVE_DATA_PATH_B],
  ])

  return captureLateFolderBaseline(api, instanceA, instanceB, buttonA, buttonB)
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

  await releaseAndDrainOwnedDeferreds(rememberCleanupFailure)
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

describe('GeneralSettings open save-data folder lifecycle', () => {
  it('waits for both directory APIs and reports the real localized success only after open succeeds', async () => {
    const ensureResult = deferredFolderOperation()
    const openResult = deferredFolderOperation()
    const api = createFolderOperations([ensureResult], [openResult])
    const mounted = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_A)
    const button = await clickOpenFolderButton(mounted)
    const noNotifications = notificationServiceCallSnapshot()

    expect(button.isConnected).toBe(true)
    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([])
    expect(noNotifications).toBe(JSON.stringify({
      toast: [],
      success: [],
      error: [],
      info: [],
    }))
    expect(generalSettingsEventsSnapshot(mounted)).toBe('[]')
    expect(parentUpdatesSnapshot(mounted)).toBe('[]')

    ensureResult.resolve({ success: true })
    await drainDeferredWork()

    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(notificationServiceCallSnapshot()).toBe(noNotifications)
    expect(generalSettingsEventsSnapshot(mounted)).toBe('[]')
    expect(parentUpdatesSnapshot(mounted)).toBe('[]')

    openResult.resolve({ success: true })
    await drainDeferredWork()

    expect(notificationSuccess.mock.calls).toEqual([[
      localized('settings.general.folderOpened'),
      localized('settings.general.folderOpenedDetail', {
        path: SYNTHETIC_SAVE_DATA_PATH_A,
      }),
    ]])
    expect(notificationError).not.toHaveBeenCalled()
    expect(notificationInfo).not.toHaveBeenCalled()
    expect(notificationToast).not.toHaveBeenCalled()
    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(generalSettingsEventsSnapshot(mounted)).toBe('[]')
    expect(parentUpdatesSnapshot(mounted)).toBe('[]')
    expect(saveManagerSetDataDirectory).not.toHaveBeenCalled()
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('keeps the current ensure-false policy and reports only the controlled open failure', async () => {
    const ensureResult = deferredFolderOperation()
    const openResult = deferredFolderOperation()
    const api = createFolderOperations([ensureResult], [openResult])
    const mounted = mountGeneralSettingsHost(SYNTHETIC_SAVE_DATA_PATH_A)
    await clickOpenFolderButton(mounted)
    const noNotifications = notificationServiceCallSnapshot()

    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([])
    expect(noNotifications).toBe(JSON.stringify({
      toast: [],
      success: [],
      error: [],
      info: [],
    }))

    ensureResult.resolve({ success: false, error: CONTROLLED_ENSURE_ERROR })
    await drainDeferredWork()

    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(notificationServiceCallSnapshot()).toBe(noNotifications)

    openResult.resolve({ success: false, error: CONTROLLED_OPEN_ERROR })
    await drainDeferredWork()

    expect(notificationError.mock.calls).toEqual([[
      localized('settings.general.folderOpenFailed'),
      localized('settings.general.folderOpenFailedDetail', {
        error: CONTROLLED_OPEN_ERROR,
      }),
    ]])
    expect(notificationSuccess).not.toHaveBeenCalled()
    expect(notificationInfo).not.toHaveBeenCalled()
    expect(notificationToast).not.toHaveBeenCalled()
    expect(api.ensureDirectory.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(api.openFolder.mock.calls).toEqual([[SYNTHETIC_SAVE_DATA_PATH_A]])
    expect(generalSettingsEventsSnapshot(mounted)).toBe('[]')
    expect(parentUpdatesSnapshot(mounted)).toBe('[]')
    expect(saveManagerSetDataDirectory).not.toHaveBeenCalled()
    expect(saveManagerSaveSettings).not.toHaveBeenCalled()
  })

  it('does not open A after its real host unmounts while ensureDirectory is pending', async () => {
    const ensureA = deferredFolderOperation()
    const ensureB = deferredFolderOperation()
    const openB = deferredFolderOperation()
    const controlledUnexpectedOpenA = deferredFolderOperation()
    const baseline = await establishUnmountedAAndSuccessfulBWhileAEnsureIsPending(
      ensureA,
      ensureB,
      openB,
      controlledUnexpectedOpenA,
    )

    ensureA.resolve({ success: true })
    await drainDeferredWork()

    expect(baseline.api.openFolder.mock.calls).toEqual([
      [SYNTHETIC_SAVE_DATA_PATH_B],
    ])
    expectLateFolderBaselineUnchanged(baseline)
    expect(baseline.buttonA.isConnected).toBe(false)
    expect(baseline.buttonB.isConnected).toBe(true)
  })

  it('does not report A open failure after its real host unmounts while openFolder is pending', async () => {
    const ensureA = deferredFolderOperation()
    const ensureB = deferredFolderOperation()
    const openA = deferredFolderOperation()
    const openB = deferredFolderOperation()
    const baseline = await establishUnmountedAAndSuccessfulBWhileAOpenIsPending(
      ensureA,
      ensureB,
      openA,
      openB,
    )

    openA.resolve({ success: false, error: CONTROLLED_LATE_OPEN_ERROR })
    await drainDeferredWork()

    expect(notificationServiceCallSnapshot()).toBe(baseline.notificationCalls)
    expectLateFolderBaselineUnchanged(baseline)
    expect(baseline.buttonA.isConnected).toBe(false)
    expect(baseline.buttonB.isConnected).toBe(true)
  })
})

