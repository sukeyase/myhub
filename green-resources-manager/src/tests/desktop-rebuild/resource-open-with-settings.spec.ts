import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, type Plugin } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FunUI from '../../fun-ui'
import i18n from '../../locales'
import ResourceOpenWithSettings from '../../components/settings/ResourceOpenWithSettings.vue'
import ImageSettings from '../../components/settings/ImageSettings.vue'
import confirmService from '../../utils/ConfirmService.ts'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import type { ResourceOpenWithSettingsV1 } from '../../types/resourceOpenWith'
import { createLegacyResourceOpenWithSettings } from '../../utils/resourceOpenWith'
import { DEFAULT_APPEARANCE, syncLegacyProjection } from '../../models/appearance'

vi.mock('../../utils/ConfirmService.ts', () => ({ default: { confirm: vi.fn() } }))
vi.mock('../../utils/SaveManager', () => ({ default: {
  saveSettings: vi.fn(),
  saveSettingsDiff: vi.fn(),
  saveSettingsPatch: vi.fn(),
  loadSettings: vi.fn(),
  loadSettingsResult: vi.fn(),
  setDataDirectory: vi.fn(),
} }))
vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), autoSaveSettings: vi.fn(), warning: vi.fn(), info: vi.fn(), toast: vi.fn() } }))
vi.mock('../../utils/AlertService.ts', () => ({ default: { error: vi.fn() } }))
vi.mock('../../utils/AlertService.ts', () => ({ default: { error: vi.fn() } }))

type ExitResult = { ok: true } | { ok: false; code: string }
type SaveResult = { ok: boolean; reason?: string }
type SaveOptions = { replaceInvalidRegistry?: boolean }
type SaveCallback = (candidate: ResourceOpenWithSettingsV1, options?: SaveOptions) => Promise<SaveResult>

interface SettingsViewHarness {
  settings: Record<string, unknown>
  launchToolsSavePending: boolean
  resourceOpenWithSavePending: boolean
  resourceOpenWithDeferredDirty: boolean
  autoSaveTimer: ReturnType<typeof setTimeout> | null
  selectCategory(categoryId: string): void
  handleSettingUpdate(update: { key: string; value: unknown }): void
  saveGameLaunchTools(candidate: unknown, options?: { replaceInvalidRegistry?: boolean }): Promise<{ ok: boolean; reason?: string }>
  saveResourceOpenWith(candidate: unknown, options?: SaveOptions): Promise<SaveResult>
  handleRecommendationsToggleRequest(value: boolean): Promise<void>
  resetSettings(): Promise<void>
  autoSave(): Promise<boolean>
  isResetConfirmationPending: boolean
  isResetSettingsPending: boolean
  prepareExit(attemptId: string): Promise<ExitResult>
  commitExit(attemptId: string): Promise<ExitResult>
}

const wrappers: VueWrapper[] = []
const syntheticProgramPath = 'C:\\GRM-owned-fixtures\\programs\\image-viewer.exe'
let previousElectronApi: PropertyDescriptor | undefined

function own<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper)
  return wrapper
}

function setElectronApi(value: Record<string, unknown>): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value,
  })
}

function makeSettings(videoPlayMode: unknown = 'internal', namespace?: unknown) {
  const settings: Record<string, unknown> = { videoPlayMode }
  if (arguments.length > 1) settings.resourceOpenWith = namespace
  return reactive(settings)
}

async function mountOpenWith(
  settings: Record<string, unknown>,
  pageKind: 'website' | 'image' | 'video',
  saveResourceOpenWith: SaveCallback,
): Promise<VueWrapper> {
  const wrapper = own(mount(ResourceOpenWithSettings, {
    props: { settings, pageKind, saveResourceOpenWith },
    global: { plugins: [FunUI, i18n as unknown as Plugin] },
  }))
  await nextTick()
  return wrapper
}

function bodyControl<T extends HTMLElement>(testId: string): T {
  const control = document.body.querySelector<T>('[data-testid="' + testId + '"]')
  if (!control) throw new Error('Expected control: ' + testId)
  return control
}

function setBodyInput(testId: string, value: string): void {
  const input = bodyControl<HTMLInputElement>(testId)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function expectGenericSettingsBusy(count: number): void {
  const warnings = vi.mocked(notify.toast).mock.calls.filter(call => call[0] === 'warning')
  expect(warnings).toHaveLength(count)
  for (const [, title, message] of warnings) {
    expect(title).toBe(i18n.global.t('settings.openWith.status.busyTitle'))
    expect(message).toBe(i18n.global.t('settings.openWith.status.settingsBusy'))
    expect(String(title)).not.toContain('settings.openWith.')
    expect(String(message)).not.toContain('settings.openWith.')
    expect(message).not.toBe(i18n.global.t('settings.openWith.status.saving'))
  }
}

function settingsFixture() {
  return syncLegacyProjection({
    theme: 'auto',
    autoStart: false,
    minimizeToTray: true,
    disguiseMode: false,
    safetyKeyEnabled: false,
    safetyKeyUrl: '',
    safetyKeyShortcut: 'Esc',
    showWindowShortcut: 'F2',
    showWindowShortcutEnabled: false,
    customAppTitle: 'Saved title',
    customAppSubtitle: '',
    backgroundImagePath: '',
    saveDataLocation: 'default',
    saveDataPath: '',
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
    videoPlayMode: 'external',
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
    novel: { listPageSize: 20, readerSettings: { fontSize: 16, lineHeight: 1.6, fontFamily: 'Arial, sans-serif' } },
    novelDefaultOpenMode: 'internal',
    novelFontSize: 16,
    novelLineHeight: 1.6,
    novelFontFamily: 'Arial, sans-serif',
    novelBackgroundColor: '#ffffff',
    novelTextColor: '#333333',
    novelWordsPerPage: 1000,
    novelShowProgress: true,
    recommendations: { enabled: true },
    appearance: JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)),
  }) as Record<string, unknown>
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

async function importSettingsViewComponent() {
  const { PageConfigLoader } = await import('../../configs/pages/PageConfigLoader')
  await PageConfigLoader.getInstance().ready()
  return (await import('../../pages/SettingsView.vue')).default
}

beforeEach(() => {
  vi.clearAllMocks()
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  setElectronApi({
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0-owned'),
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: {} }),
    selectFileWithExtensions: vi.fn().mockResolvedValue(null),
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'open-with-owned.json', order: 1, isDefault: true }] }
      }
      if (filePath === 'configs/pages/open-with-owned.json') {
        return { success: true, data: { id: 'open-with-owned-page' } }
      }
      return { success: false, error: 'outside the owned PageConfigLoader fixture' }
    }),
  })
  vi.mocked(confirmService.confirm).mockResolvedValue(true)
  vi.mocked(saveManager.saveSettings).mockResolvedValue(true)
  vi.mocked(saveManager.loadSettings).mockResolvedValue(settingsFixture() as never)
  vi.mocked(saveManager.saveSettingsDiff).mockResolvedValue(true)
  vi.mocked(saveManager.saveSettingsPatch).mockResolvedValue(true)
  vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({
    ok: true,
    settings: settingsFixture(),
    source: 'stored',
  } as never)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else delete (window as Window & { electronAPI?: unknown }).electronAPI
  vi.restoreAllMocks()
})

describe('shared open-with settings module', () => {
  it('shows the correct type rows and keeps the legacy external video default when saving another type', async () => {
    const settings = makeSettings('external')
    const save = vi.fn(async (candidate: ResourceOpenWithSettingsV1) => {
      settings.resourceOpenWith = JSON.parse(JSON.stringify(candidate))
      return { ok: true }
    })
    const image = await mountOpenWith(settings, 'image', save)

    expect(image.findAll('[data-kind="singleImage"]')).toHaveLength(1)
    expect(image.findAll('[data-kind="manga"]')).toHaveLength(1)
    expect(image.find('select[data-testid="open-with-default-video"]').exists()).toBe(false)
    await image.get('select[data-testid="open-with-default-singleImage"]').setValue('system')
    await flushPromises()

    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].defaults).toEqual({
      website: { mode: 'system' },
      singleImage: { mode: 'system' },
      manga: { mode: 'internal' },
      video: { mode: 'system' },
    })
    expect(settings.resourceOpenWith).toEqual(save.mock.calls[0][0])

    const websiteSettings = makeSettings('internal')
    const website = await mountOpenWith(websiteSettings, 'website', save)
    const websiteValues = Array.from(website.get('select[data-testid="open-with-default-website"]')
      .element.querySelectorAll('option')).map(option => (option as HTMLOptionElement).value)
    expect(websiteValues).toContain('system')
    expect(websiteValues).not.toContain('internal')
  })

  it('keeps a failed default candidate local and retries it only after the next ACK', async () => {
    const saved = createLegacyResourceOpenWithSettings('internal')
    const settings = makeSettings('internal', saved)
    let attempts = 0
    const save: SaveCallback = vi.fn(async (candidate: ResourceOpenWithSettingsV1) => {
      attempts += 1
      if (attempts === 1) return { ok: false, reason: 'SAVE_FAILED' }
      if (attempts === 2) throw new Error('synthetic save rejection')
      settings.resourceOpenWith = JSON.parse(JSON.stringify(candidate))
      return { ok: true }
    })
    const wrapper = await mountOpenWith(settings, 'video', save)
    const select = wrapper.get<HTMLSelectElement>('select[data-testid="open-with-default-video"]')

    await select.setValue('system')
    await flushPromises()
    expect(settings.resourceOpenWith).toEqual(saved)
    expect(select.element.value).toBe('system')
    expect(wrapper.text()).toContain(i18n.global.t('settings.openWith.status.saveFailed'))

    await wrapper.get('[data-testid="open-with-retry"]').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(2)
    expect(settings.resourceOpenWith).toEqual(saved)
    expect(wrapper.text()).toContain(i18n.global.t('settings.openWith.status.saveFailed'))

    await wrapper.get('[data-testid="open-with-retry"]').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(3)
    expect((settings.resourceOpenWith as ResourceOpenWithSettingsV1).defaults.video).toEqual({ mode: 'system' })
  })

  it('keeps program drafts local until ACK and saves only a display name and executable path', async () => {
    const settings = makeSettings('external')
    const save = vi.fn(async (candidate: ResourceOpenWithSettingsV1) => {
      settings.resourceOpenWith = JSON.parse(JSON.stringify(candidate))
      return { ok: true }
    })
    const wrapper = await mountOpenWith(settings, 'image', save)
    const electronApi = window.electronAPI
    if (!electronApi) throw new Error('Expected the owned Electron API fixture.')
    const picker = vi.mocked(electronApi.selectFileWithExtensions)
    picker.mockResolvedValueOnce(syntheticProgramPath)

    await wrapper.get('[data-testid="open-with-add-program"]').trigger('click')
    setBodyInput('open-with-program-name', 'Discarded viewer')
    await bodyControl<HTMLButtonElement>('open-with-program-cancel').click()
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
    expect(settings.resourceOpenWith).toBeUndefined()

    await wrapper.get('[data-testid="open-with-add-program"]').trigger('click')
    setBodyInput('open-with-program-name', 'Owned image viewer')
    await bodyControl<HTMLButtonElement>('open-with-select-executable').click()
    await flushPromises()
    expect(picker).toHaveBeenCalledWith(
      [{ name: i18n.global.t('settings.openWith.programs.selectExecutable'), extensions: ['exe'] }],
      null,
      i18n.global.t('settings.openWith.programs.selectExecutable'),
    )

    await bodyControl<HTMLButtonElement>('open-with-program-save').click()
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    const savedProgram = (settings.resourceOpenWith as ResourceOpenWithSettingsV1).programs[0]
    expect(savedProgram).toMatchObject({
      label: 'Owned image viewer',
      kind: 'image',
      executablePath: syntheticProgramPath,
    })
    expect(Object.keys(savedProgram).sort()).toEqual(['executablePath', 'id', 'kind', 'label'])
    expect(wrapper.find('[data-testid="open-with-status"]').text()).toContain(
      i18n.global.t('settings.openWith.status.saved'),
    )

    await wrapper.get('select[data-testid="open-with-default-singleImage"]').setValue('program')
    await flushPromises()
    const savedRegistry = settings.resourceOpenWith as ResourceOpenWithSettingsV1
    expect(savedRegistry.defaults.singleImage).toEqual({ mode: 'program', programId: savedProgram.id })
    expect(wrapper.get<HTMLSelectElement>('select[data-testid="open-with-program-singleImage"]').element.value).toBe(savedProgram.id)
    expect(wrapper.get('.resource-open-with__selected-program-path').text()).toBe(syntheticProgramPath)
  })

  it('does not repair a damaged namespace until the user confirms the scoped reset', async () => {
    const damaged = { version: 3, programs: [], defaults: {} }
    const settings = makeSettings('external', damaged)
    const save = vi.fn(async (candidate: ResourceOpenWithSettingsV1) => {
      settings.resourceOpenWith = JSON.parse(JSON.stringify(candidate))
      return { ok: true }
    })
    const wrapper = await mountOpenWith(settings, 'video', save)

    vi.mocked(confirmService.confirm).mockResolvedValueOnce(false)
    await wrapper.get('[data-testid="open-with-repair"]').trigger('click')
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
    expect(settings.resourceOpenWith).toEqual(damaged)

    vi.mocked(confirmService.confirm).mockResolvedValueOnce(true)
    await wrapper.get('[data-testid="open-with-repair"]').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect((settings.resourceOpenWith as ResourceOpenWithSettingsV1).defaults.video).toEqual({ mode: 'system' })
  })

  it('ignores a late executable picker result after the module unmounts', async () => {
    const pickerResult = deferred<string | null>()
    const picker = vi.fn(() => pickerResult.promise)
    setElectronApi({ selectFileWithExtensions: picker })
    const settings = makeSettings('internal')
    const save: SaveCallback = vi.fn(async (_candidate: ResourceOpenWithSettingsV1) => ({ ok: true }))
    const wrapper = await mountOpenWith(settings, 'image', save)

    await wrapper.get('[data-testid="open-with-add-program"]').trigger('click')
    await bodyControl<HTMLButtonElement>('open-with-select-executable').click()
    await flushPromises()
    expect(picker).toHaveBeenCalledTimes(1)

    const index = wrappers.indexOf(wrapper)
    if (index >= 0) wrappers.splice(index, 1)
    wrapper.unmount()
    pickerResult.resolve(syntheticProgramPath)
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
    expect(settings.resourceOpenWith).toBeUndefined()
  })
})

describe('SettingsView open-with parent save', () => {
  it('waits for SaveManager ACK, serializes only the open-with candidate, and preserves concurrent settings on exit', async () => {
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({ ok: true, settings: settingsFixture(), source: 'stored' } as never)
    const SettingsView = await importSettingsViewComponent()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'resource-open-with-settings', component: { template: '<div />' } }],
    })
    await router.push('/')
    const wrapper = own(mount(SettingsView, { global: { plugins: [router, FunUI, i18n as unknown as Plugin] } }))
    await flushPromises()
    await wrapper.vm.$nextTick()
    await flushPromises()
    const vm = wrapper.vm as unknown as SettingsViewHarness
    vm.selectCategory('images')
    await nextTick()
    await flushPromises()
    expect(wrapper.findComponent(ImageSettings).exists()).toBe(true)
    expect(wrapper.findComponent(ResourceOpenWithSettings).props('pageKind')).toBe('image')
    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    vi.mocked(notify.toast).mockClear()

    const candidate = createLegacyResourceOpenWithSettings('external')
    candidate.defaults.singleImage = { mode: 'system' }
    const write = deferred<boolean>()
    vi.mocked(saveManager.saveSettingsDiff).mockReturnValueOnce(write.promise).mockResolvedValue(true)
    const select = wrapper.get<HTMLSelectElement>('select[data-testid="open-with-default-singleImage"]')
    await select.setValue('system')
    await nextTick()
    await flushPromises()
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)
    expect((vi.mocked(saveManager.saveSettingsDiff).mock.calls[0][0] as Record<string, unknown>).resourceOpenWith)
      .toMatchObject({ defaults: candidate.defaults })
    expect(vm.settings.resourceOpenWith).toBeUndefined()
    expect((await vm.saveGameLaunchTools(null)).reason).toBe('BUSY')
    const recommendations = vm.settings.recommendations as { enabled: boolean }
    const recommendationBefore = recommendations.enabled
    await vm.handleRecommendationsToggleRequest(!recommendationBefore)
    await vm.resetSettings()
    expect(recommendations.enabled).toBe(recommendationBefore)
    expect(confirmService.confirm).not.toHaveBeenCalled()
    expect(await vm.autoSave()).toBe(false)
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)
    expectGenericSettingsBusy(2)

    vm.handleSettingUpdate({ key: 'customAppTitle', value: 'Changed while saving' })
    await nextTick()
    expect(vm.resourceOpenWithDeferredDirty).toBe(true)
    const exitPreparation = vm.prepareExit('open-with-parent-exit')
    write.resolve(true)
    await flushPromises()
    await expect(exitPreparation).resolves.toEqual({ ok: true })

    expect(vm.settings.resourceOpenWith).toMatchObject({ defaults: candidate.defaults })
    expect(vm.settings.customAppTitle).toBe('Changed while saving')
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(2)
    const finalSnapshot = vi.mocked(saveManager.saveSettingsDiff).mock.calls[1][0] as Record<string, unknown>
    expect(finalSnapshot.resourceOpenWith).toMatchObject({ defaults: candidate.defaults })
    expect(finalSnapshot.customAppTitle).toBe('Changed while saving')
    await expect(vm.commitExit('open-with-parent-exit')).resolves.toEqual({ ok: true })
  })

  it('blocks the open-with writer while the existing game registry save is pending', async () => {
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({ ok: true, settings: settingsFixture(), source: 'stored' } as never)
    const SettingsView = await importSettingsViewComponent()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'resource-open-with-game-registry', component: { template: '<div />' } }],
    })
    await router.push('/')
    const wrapper = own(mount(SettingsView, { global: { plugins: [router, FunUI, i18n as unknown as Plugin] } }))
    await flushPromises()
    await wrapper.vm.$nextTick()
    await flushPromises()
    const vm = wrapper.vm as unknown as SettingsViewHarness
    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    vi.mocked(notify.toast).mockClear()
    const write = deferred<boolean>()
    vi.mocked(saveManager.saveSettingsDiff).mockReturnValueOnce(write.promise)

    const gameSave = vm.saveGameLaunchTools({
      version: 1,
      profiles: [{
        id: 'pending-game-tool',
        label: 'Pending game tool',
        kind: 'krkr',
        executablePath: 'C:\\fixture\\game.exe',
      }],
    })
    await nextTick()
    expect(vm.launchToolsSavePending).toBe(true)
    const openWithResult = await vm.saveResourceOpenWith(createLegacyResourceOpenWithSettings('external'))
    expect(openWithResult).toEqual({ ok: false, reason: 'BUSY' })
    const recommendations = vm.settings.recommendations as { enabled: boolean }
    const recommendationBefore = recommendations.enabled
    await vm.handleRecommendationsToggleRequest(!recommendationBefore)
    await vm.resetSettings()
    expect(recommendations.enabled).toBe(recommendationBefore)
    expect(confirmService.confirm).not.toHaveBeenCalled()
    expectGenericSettingsBusy(2)
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)

    write.resolve(true)
    await expect(gameSave).resolves.toEqual({ ok: true })
    expect(vm.launchToolsSavePending).toBe(false)

    vi.mocked(notify.toast).mockClear()
    const resetConfirmation = deferred<boolean>()
    const resetWrite = deferred<boolean>()
    vi.mocked(confirmService.confirm).mockReturnValueOnce(resetConfirmation.promise)
    vi.mocked(saveManager.saveSettings).mockReturnValueOnce(resetWrite.promise)
    const resetPromise = vm.resetSettings()
    await flushPromises()
    expect(vm.isResetConfirmationPending).toBe(true)
    const beforeResetRecommendation = recommendations.enabled
    await vm.handleRecommendationsToggleRequest(!beforeResetRecommendation)
    expect(recommendations.enabled).toBe(beforeResetRecommendation)
    expectGenericSettingsBusy(1)

    resetConfirmation.resolve(true)
    await flushPromises()
    expect(vm.isResetSettingsPending).toBe(true)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    await vm.handleRecommendationsToggleRequest(!beforeResetRecommendation)
    await vm.resetSettings()
    const activeRecommendations = vm.settings.recommendations as { enabled?: boolean } | undefined
    expect(activeRecommendations?.enabled ?? true).toBe(beforeResetRecommendation)
    expect(confirmService.confirm).toHaveBeenCalledTimes(1)
    expectGenericSettingsBusy(3)

    resetWrite.resolve(true)
    await resetPromise
    expect(vm.isResetConfirmationPending).toBe(false)
    expect(vm.isResetSettingsPending).toBe(false)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
  })

  it('preserves a damaged namespace unless the user requests its explicit repair path', async () => {
    const damaged = { version: 7, programs: [], defaults: {} }
    const loaded = settingsFixture()
    loaded.resourceOpenWith = damaged
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({ ok: true, settings: loaded, source: 'stored' } as never)
    const SettingsView = await importSettingsViewComponent()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'resource-open-with-explicit-repair', component: { template: '<div />' } }],
    })
    await router.push('/')
    const wrapper = own(mount(SettingsView, { global: { plugins: [router, FunUI, i18n as unknown as Plugin] } }))
    await flushPromises()
    await wrapper.vm.$nextTick()
    await flushPromises()
    const vm = wrapper.vm as unknown as SettingsViewHarness
    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    const candidate = createLegacyResourceOpenWithSettings('external')

    await expect(vm.saveResourceOpenWith(candidate)).resolves.toEqual({
      ok: false,
      reason: 'OPEN_WITH_INVALID_SETTINGS',
    })
    expect(vm.settings.resourceOpenWith).toEqual(damaged)
    expect(saveManager.saveSettingsDiff).not.toHaveBeenCalled()

    await expect(vm.saveResourceOpenWith(candidate, { replaceInvalidRegistry: true }))
      .resolves.toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)
    expect(vm.settings.resourceOpenWith).toEqual(candidate)
  })
})
