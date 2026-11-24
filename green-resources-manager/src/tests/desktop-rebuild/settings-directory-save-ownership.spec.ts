import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { flushPromises } from '@vue/test-utils'
import SettingsView from '../../pages/SettingsView.vue'
import i18n from '../../locales'
import saveManager from '../../utils/SaveManager'
import appearanceManager from '../../composables/useAppearance'
import notificationService from '../../utils/NotificationService'

type SettingsSnapshot = Record<string, unknown>

const ORIGINAL_DIRECTORY = 'R:\\synthetic-settings-source'
const SELECTED_DIRECTORY = 'S:\\synthetic-settings-selected'
const APP_LANGUAGE_KEY = 'app-language'
const APPEARANCE_THEME_KEY = 'butter-manager-theme'
const ROOT_APPEARANCE_ATTRIBUTES = [
  'data-theme',
  'data-theme-pack',
  'data-color-scheme',
  'data-density',
  'data-radius',
  'data-shadow',
  'lang',
] as const

const INITIAL_WORKSPACE_LAYOUT = {
  'settings:general': {
    leftOpen: true,
    rightOpen: false,
    leftWidthRem: 17,
  },
}

const INITIAL_SETTINGS: SettingsSnapshot = {
  theme: 'auto',
  autoStart: true,
  minimizeToTray: false,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyUrl: '',
  safetyKeyShortcut: 'Esc',
  showWindowShortcut: 'F2',
  showWindowShortcutEnabled: false,
  customAppTitle: 'Keep this synthetic title',
  customAppSubtitle: 'Keep this synthetic subtitle',
  backgroundImagePath: '',
  saveDataLocation: 'custom',
  saveDataPath: ORIGINAL_DIRECTORY,
  autoBackupEnabled: false,
  autoBackupInterval: 5,
  maxBackupCount: 5,
  screenshotKey: 'Ctrl+F12',
  screenshotLocation: 'default',
  screenshotsPath: '',
  screenshotFormat: 'png',
  screenshotQuality: 90,
  screenshotNotification: true,
  autoOpenScreenshotFolder: false,
  smartWindowDetection: true,
  videoPlayMode: 'internal',
  novelDefaultOpenMode: 'internal',
  novelFontSize: 18,
  novelLineHeight: 1.6,
  novelFontFamily: 'Microsoft YaHei, sans-serif',
  novelBackgroundColor: '#ffffff',
  novelTextColor: '#333333',
  novelWordsPerPage: 1000,
  novelShowProgress: true,
  novel: { listPageSize: 20 },
  image: {
    listPageSize: 20,
    jpegQuality: 80,
    thumbnailSize: 200,
    cacheSize: 50,
    enableThumbnails: true,
    preloadCount: 3,
    hardwareAcceleration: true,
    renderQuality: 'high',
    detailPageSize: 50,
  },
  video: { listPageSize: 20 },
  audio: { listPageSize: 20 },
  game: { listPageSize: 20, localeEmulatorPath: '' },
  recommendations: { enabled: false },
  workspaceLayoutSettingsV1: INITIAL_WORKSPACE_LAYOUT,
}

function cloneSnapshot(value: unknown): SettingsSnapshot {
  return JSON.parse(JSON.stringify(value)) as SettingsSnapshot
}

function restoreOwnDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
  } else {
    Reflect.deleteProperty(target, key)
  }
}

function restoreStorageValue(key: string, value: string | null): void {
  if (value === null) {
    localStorage.removeItem(key)
  } else {
    localStorage.setItem(key, value)
  }
}

function requireSaveDataLocationSelect(host: HTMLElement): HTMLSelectElement {
  const title = String(i18n.global.t('settings.saveData.title'))
  const row = Array.from(host.querySelectorAll<HTMLElement>('.setting-item'))
    .find(item => item.querySelector('.setting-title')?.textContent?.trim() === title)
  const select = row?.querySelector<HTMLSelectElement>('select.setting-select')
  if (!select) {
    throw new Error('The public save-data location select was not found in GeneralSettings.')
  }
  return select
}

function requireSaveDataPathInput(host: HTMLElement): HTMLInputElement {
  const title = String(i18n.global.t('settings.saveData.customPathTitle'))
  const row = Array.from(host.querySelectorAll<HTMLElement>('.setting-item'))
    .find(item => item.querySelector('.setting-title')?.textContent?.trim() === title)
  const input = row?.querySelector<HTMLInputElement>('.file-input-group input.setting-input')
  if (!input) {
    throw new Error('The public save-data path input was not found in SettingFilePicker.')
  }
  return input
}

function requireSaveDataBrowseButton(host: HTMLElement): HTMLButtonElement {
  const title = String(i18n.global.t('settings.saveData.customPathTitle'))
  const row = Array.from(host.querySelectorAll<HTMLElement>('.setting-item'))
    .find(item => item.querySelector('.setting-title')?.textContent?.trim() === title)
  const button = row?.querySelector<HTMLButtonElement>('button.btn-browse')
  if (!button) {
    throw new Error('The public save-data browse button was not found in SettingFilePicker.')
  }
  return button
}

interface MountedSettingsContract {
  initializationSnapshots: SettingsSnapshot[]
  userSubmissionStart: number
  dataDirectoryStart: number
  pickerCallStart: number
}

let ownedHost: HTMLDivElement | null = null
let ownedApp: ReturnType<typeof createApp> | null = null
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalAlertDescriptor: PropertyDescriptor | undefined
let originalLanguage = ''
let originalStorageValues = new Map<string, string | null>()
let originalRootAttributes = new Map<string, string | null>()
let originalRootStyle: string | null = null
let capturedSettingsSubmissions: SettingsSnapshot[] = []
let persistedSettings: SettingsSnapshot = {}
let setDataDirectoryArguments: string[] = []
let setSaveDataDirectoryCalls = 0
let directoryPickerOutcome: () => Promise<unknown> = async () => null
let browserAlertCalls: string[] = []
let fakeElectronApiInstalled = false

function createSqliteSaveSettingsMock() {
  return vi.fn(async (settings: SettingsSnapshot) => {
    // Snapshot synchronously at the public API boundary; never retain a reactive argument.
    capturedSettingsSubmissions.push(cloneSnapshot(settings))
    persistedSettings = cloneSnapshot(settings)
    return { ok: true }
  })
}

function createSqlitePatchSettingsMock() {
  return vi.fn(async (
    operations: Array<{ op: 'set' | 'delete'; path: string[]; value?: unknown }>,
    initialSettings?: SettingsSnapshot,
  ) => {
    let next = cloneSnapshot(Object.keys(persistedSettings).length ? persistedSettings : initialSettings ?? {})
    for (const operation of operations) {
      let cursor = next as Record<string, any>
      for (const segment of operation.path.slice(0, -1)) {
        if (!cursor[segment] || typeof cursor[segment] !== 'object' || Array.isArray(cursor[segment])) cursor[segment] = {}
        cursor = cursor[segment]
      }
      const leaf = operation.path[operation.path.length - 1]
      if (operation.op === 'delete') delete cursor[leaf]
      else cursor[leaf] = cloneSnapshot(operation.value)
    }
    const previousAppearance = JSON.stringify((persistedSettings as any).appearance)
    persistedSettings = cloneSnapshot(next)
    capturedSettingsSubmissions.push(cloneSnapshot(persistedSettings))
    return {
      ok: true,
      settings: cloneSnapshot(persistedSettings),
      appearanceChanged: previousAppearance !== JSON.stringify((persistedSettings as any).appearance),
    }
  })
}

function createThemePackagesListMock() {
  return vi.fn(async () => ({ ok: true, themes: [] }))
}

function createSaveDataDirectoryMock() {
  return vi.fn(async () => {
    setSaveDataDirectoryCalls += 1
    return directoryPickerOutcome()
  })
}

async function mountSettingsAndDrainStartup(): Promise<MountedSettingsContract> {
  ownedHost = document.createElement('div')
  ownedHost.dataset.testOwner = 'settings-directory-save-ownership'
  document.body.appendChild(ownedHost)

  // Register the public Vue app before mounting so failure cleanup can always unmount it.
  ownedApp = createApp(SettingsView)
  ownedApp.use(i18n)
  ownedApp.mount(ownedHost)

  await flushPromises()
  const initialPathInput = requireSaveDataPathInput(ownedHost)
  expect(initialPathInput.value).toBe(ORIGINAL_DIRECTORY)
  await flushPromises()

  // SettingsView may enqueue its legitimate appearance normalization save during startup.
  // Capture that boundary before the FIFO fence and user-action counter are established.
  const initializationSnapshots = capturedSettingsSubmissions.map(cloneSnapshot)
  const startupFenceSnapshot = initializationSnapshots.length > 0
    ? initializationSnapshots[initializationSnapshots.length - 1]
    : cloneSnapshot(INITIAL_SETTINGS)
  expect(await saveManager.saveSettings(startupFenceSnapshot)).toBe(true)
  await flushPromises()

  return {
    initializationSnapshots,
    userSubmissionStart: capturedSettingsSubmissions.length,
    dataDirectoryStart: setDataDirectoryArguments.length,
    pickerCallStart: setSaveDataDirectoryCalls,
  }
}

async function finishCurrentInteraction(): Promise<void> {
  await flushPromises()
  await vi.advanceTimersByTimeAsync(1000)
  await flushPromises()
}

function submissionsSince(start: number): SettingsSnapshot[] {
  return capturedSettingsSubmissions.slice(start)
}

function setDirectoryPickerResult(result: unknown): void {
  directoryPickerOutcome = async () => result
}

function setDirectoryPickerRejection(error: Error): void {
  directoryPickerOutcome = async () => {
    throw error
  }
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
  originalLanguage = String(i18n.global.locale.value)
  originalStorageValues = new Map([
    [APP_LANGUAGE_KEY, localStorage.getItem(APP_LANGUAGE_KEY)],
    [APPEARANCE_THEME_KEY, localStorage.getItem(APPEARANCE_THEME_KEY)],
  ])
  originalRootAttributes = new Map(
    ROOT_APPEARANCE_ATTRIBUTES.map(name => [name, document.documentElement.getAttribute(name)]),
  )
  originalRootStyle = document.documentElement.getAttribute('style')

  capturedSettingsSubmissions = []
  persistedSettings = cloneSnapshot(INITIAL_SETTINGS)
  setDataDirectoryArguments = []
  setSaveDataDirectoryCalls = 0
  directoryPickerOutcome = async () => null
  browserAlertCalls = []
  fakeElectronApiInstalled = false
  ownedHost = null
  ownedApp = null

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  vi.spyOn(saveManager, 'loadSettings')
    .mockImplementation(async () => cloneSnapshot(INITIAL_SETTINGS))
  vi.spyOn(saveManager, 'setDataDirectory')
    .mockImplementation((directory: string) => {
      setDataDirectoryArguments.push(directory)
      return true
    })
  vi.spyOn(notificationService, 'success').mockReturnValue(null)
  vi.spyOn(notificationService, 'autoSaveSettings').mockReturnValue(null)

  const sqliteSaveSettings = createSqliteSaveSettingsMock()
  const sqlitePatchSettings = createSqlitePatchSettingsMock()
  const themePackagesList = createThemePackagesListMock()
  const setSaveDataDirectory = createSaveDataDirectoryMock()
  const fakeElectronApi = {
    sqliteSaveSettings,
    sqlitePatchSettings,
    sqliteGetSettings: vi.fn(async () => ({
      ok: true,
      settings: cloneSnapshot(persistedSettings),
    })),
    themePackagesList,
    getAppVersion: vi.fn(async () => '0.4.0'),
    setSaveDataDirectory,
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeElectronApi,
  })
  fakeElectronApiInstalled = true

  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: (message?: unknown) => {
      browserAlertCalls.push(String(message ?? ''))
    },
  })
})

afterEach(async () => {
  try {
    await flushPromises()
  } finally {
    try {
      ownedApp?.unmount()
    } finally {
      ownedApp = null
      ownedHost?.remove()
      ownedHost = null

      try {
        await flushPromises()
        if (fakeElectronApiInstalled) {
          await saveManager.saveSettings({
            cleanupFence: 'settings-directory-save-ownership',
            workspaceLayoutSettingsV1: INITIAL_WORKSPACE_LAYOUT,
          })
          await flushPromises()
        }
      } finally {
        saveManager.__resetSettingsSaveStateForTest()
        vi.useRealTimers()
        vi.restoreAllMocks()
        appearanceManager.__resetForTest()

        if (i18n.global.locale.value !== originalLanguage) {
          i18n.global.locale.value = originalLanguage as typeof i18n.global.locale.value
        }
        restoreStorageValue(APP_LANGUAGE_KEY, originalStorageValues.get(APP_LANGUAGE_KEY) ?? null)
        restoreStorageValue(APPEARANCE_THEME_KEY, originalStorageValues.get(APPEARANCE_THEME_KEY) ?? null)
        for (const [name, value] of originalRootAttributes) {
          if (value === null) document.documentElement.removeAttribute(name)
          else document.documentElement.setAttribute(name, value)
        }
        if (originalRootStyle === null) document.documentElement.removeAttribute('style')
        else document.documentElement.setAttribute('style', originalRootStyle)

        restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor)
        restoreOwnDescriptor(window, 'alert', originalAlertDescriptor)
        fakeElectronApiInstalled = false
      }
    }
  }
})

describe('SettingsView 存档目录选择保存归属', () => {
  it('成功选择目录后经真实父 watch 与 SaveManager FIFO 只提交一次完整设置', async () => {
    const contract = await mountSettingsAndDrainStartup()
    const expectedAppearance = contract.initializationSnapshots
      .find(snapshot => snapshot.appearance !== undefined)?.appearance
    expect(expectedAppearance).toBeDefined()

    setDirectoryPickerResult({
      success: true,
      directory: SELECTED_DIRECTORY,
      copiedFiles: 0,
      message: 'synthetic directory selection',
    })
    requireSaveDataBrowseButton(ownedHost!).click()
    await finishCurrentInteraction()

    const userSubmissions = submissionsSince(contract.userSubmissionStart)
    expect(setSaveDataDirectoryCalls - contract.pickerCallStart).toBe(1)
    expect(setDataDirectoryArguments.slice(contract.dataDirectoryStart))
      .toEqual([SELECTED_DIRECTORY + '/SaveData'])
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(SELECTED_DIRECTORY)
    expect(requireSaveDataLocationSelect(ownedHost!).value).toBe('custom')
    expect(userSubmissions).toHaveLength(1)
    expect(userSubmissions[0]).toMatchObject({
      saveDataLocation: 'custom',
      saveDataPath: SELECTED_DIRECTORY,
      customAppTitle: INITIAL_SETTINGS.customAppTitle,
      customAppSubtitle: INITIAL_SETTINGS.customAppSubtitle,
      autoStart: INITIAL_SETTINGS.autoStart,
      minimizeToTray: INITIAL_SETTINGS.minimizeToTray,
      recommendations: INITIAL_SETTINGS.recommendations,
      appearance: expectedAppearance,
      workspaceLayoutSettingsV1: INITIAL_WORKSPACE_LAYOUT,
    })
  })

  it('unsupported storage-mode changes preserve the existing custom library without saving', async () => {
    const contract = await mountSettingsAndDrainStartup()
    const locationSelect = requireSaveDataLocationSelect(ownedHost!)
    expect(locationSelect.closest('fieldset')?.disabled).toBe(true)
    expect(locationSelect.value).toBe('custom')
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(ORIGINAL_DIRECTORY)

    // Synthetic events can bypass native disabled controls. The owner must
    // independently refuse them instead of committing a library-mode change.
    locationSelect.value = 'default'
    locationSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await finishCurrentInteraction()

    expect(submissionsSince(contract.userSubmissionStart)).toEqual([])
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(ORIGINAL_DIRECTORY)
    expect(setDataDirectoryArguments.slice(contract.dataDirectoryStart)).toEqual([])
    expect(setSaveDataDirectoryCalls - contract.pickerCallStart).toBe(0)
  })

  it('目录选择取消时不提交设置、不改公开路径或位置', async () => {
    const contract = await mountSettingsAndDrainStartup()
    setDirectoryPickerResult(null)
    requireSaveDataBrowseButton(ownedHost!).click()
    await finishCurrentInteraction()

    expect(submissionsSince(contract.userSubmissionStart)).toEqual([])
    expect(setDataDirectoryArguments.slice(contract.dataDirectoryStart)).toEqual([])
    expect(setSaveDataDirectoryCalls - contract.pickerCallStart).toBe(1)
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(ORIGINAL_DIRECTORY)
    expect(requireSaveDataLocationSelect(ownedHost!).value).toBe('custom')
    expect(browserAlertCalls).toEqual([])
  })

  it('目录选择返回 success:false 时 alert 但不提交或改公开设置', async () => {
    const contract = await mountSettingsAndDrainStartup()
    setDirectoryPickerResult({ success: false, error: 'synthetic picker error' })
    requireSaveDataBrowseButton(ownedHost!).click()
    await finishCurrentInteraction()

    expect(submissionsSince(contract.userSubmissionStart)).toEqual([])
    expect(setDataDirectoryArguments.slice(contract.dataDirectoryStart)).toEqual([])
    expect(setSaveDataDirectoryCalls - contract.pickerCallStart).toBe(1)
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(ORIGINAL_DIRECTORY)
    expect(requireSaveDataLocationSelect(ownedHost!).value).toBe('custom')
    expect(browserAlertCalls).toHaveLength(1)
    expect(browserAlertCalls[0]).toContain('synthetic picker error')
  })

  it('目录选择 API reject 时 alert 但不伪造 GeneralSettings 失败事件', async () => {
    const contract = await mountSettingsAndDrainStartup()
    setDirectoryPickerRejection(new Error('synthetic picker rejection'))
    requireSaveDataBrowseButton(ownedHost!).click()
    await finishCurrentInteraction()

    expect(submissionsSince(contract.userSubmissionStart)).toEqual([])
    expect(setDataDirectoryArguments.slice(contract.dataDirectoryStart)).toEqual([])
    expect(setSaveDataDirectoryCalls - contract.pickerCallStart).toBe(1)
    expect(requireSaveDataPathInput(ownedHost!).value).toBe(ORIGINAL_DIRECTORY)
    expect(requireSaveDataLocationSelect(ownedHost!).value).toBe('custom')
    expect(browserAlertCalls).toHaveLength(1)
    expect(browserAlertCalls[0]).toContain('synthetic picker rejection')
  })
})
