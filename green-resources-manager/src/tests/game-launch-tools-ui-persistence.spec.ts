import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h, type Plugin } from 'vue'
import GameSettings from '../components/settings/GameSettings.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import appearanceManager from '../composables/useAppearance'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService'
import saveManager from '../utils/SaveManager'
import { DEFAULT_APPEARANCE, syncLegacyProjection } from '../models/appearance'
import type { GameLaunchTools, GameLaunchToolsV1, GameLaunchToolsV2 } from '../types/gameLaunchTools'

type SettingsVm = {
  settings: Record<string, any>
  currentCategory: string
  lastSaveTime: Date | null
  autoSaveTimer: ReturnType<typeof setTimeout> | null
  launchToolsSavePending: boolean
  launchToolsDeferredDirty: boolean
  isResetConfirmationPending: boolean
  selectCategory(categoryId: string): void
  handleSettingUpdate(update: { key: string; value: unknown }): void
  saveGameLaunchTools(candidate: unknown, options?: { replaceInvalidRegistry?: boolean }): Promise<{ ok: boolean; reason?: string }>
  handleRecommendationsToggleRequest(value: boolean): Promise<void>
  resetSettings(): Promise<void>
  autoSave(): Promise<boolean>
  $nextTick(): Promise<void>
}

type MemoryElectronApi = {
  sqliteSaveSettings: ReturnType<typeof vi.fn>
  sqliteGetSettings: ReturnType<typeof vi.fn>
  sqlitePatchSettings: ReturnType<typeof vi.fn>
  themePackagesList: ReturnType<typeof vi.fn>
  getAppVersion: ReturnType<typeof vi.fn>
  selectExecutableFile: ReturnType<typeof vi.fn>
  readJsonFile: ReturnType<typeof vi.fn>
}

const originalLanguage = getCurrentLanguage()
const ownedWrappers = new Set<VueWrapper>()
type OwnedDeferred = {
  promise: Promise<unknown>
  resolveFallback(): void
}
const ownedDeferreds = new Set<OwnedDeferred>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let storedSettings: Record<string, unknown>
let memoryApi: MemoryElectronApi

function deferred<T>(fallback: T): { promise: Promise<T>; resolve(value: T): void } {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolveOnce = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const owned: OwnedDeferred = {
    promise,
    resolveFallback: () => resolveOnce(fallback),
  }
  ownedDeferreds.add(owned)
  void promise.then(() => ownedDeferreds.delete(owned))
  return { promise, resolve: resolveOnce }
}

async function settleOwnedDeferreds(): Promise<void> {
  const pending = Array.from(ownedDeferreds)
  for (const item of pending) item.resolveFallback()
  await Promise.all(pending.map((item) => item.promise))
  await flushPromises()
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function toolRegistry(label = '主启动工具'): GameLaunchToolsV1 {
  return {
    version: 1,
    profiles: [{
      id: 'primary-tool',
      label,
      kind: 'krkr',
      executablePath: ' C:\\本地工具\\runner.exe ',
    }],
  }
}

function createSettingsSeed(launchTools: unknown = toolRegistry()): Record<string, unknown> {
  return syncLegacyProjection({
    theme: 'auto',
    backgroundImagePath: '',
    appearance: clone(DEFAULT_APPEARANCE),
    autoStart: false,
    minimizeToTray: true,
    customAppTitle: '保留的设置标题',
    saveDataLocation: 'default',
    screenshotLocation: 'default',
    image: {
      listPageSize: '32',
      jpegQuality: 87,
      thumbnailSize: 240,
      cacheSize: 60,
      enableThumbnails: false,
      preloadCount: 4,
      hardwareAcceleration: false,
      renderQuality: 'medium',
      detailPageSize: '64',
    },
    video: { listPageSize: '26' },
    audio: { listPageSize: '28' },
    game: {
      listPageSize: '34',
      localeEmulatorPath: ' C:\\本地工具\\LEProc.exe ',
      launchTools,
    },
    novel: {
      listPageSize: '38',
      defaultOpenMode: 'external',
      readerSettings: {
        fontSize: 19,
        lineHeight: 1.8,
        fontFamily: 'Fixture Serif',
        backgroundColor: '#f8f5ee',
        textColor: '#252525',
        wordsPerPage: 420,
        showProgress: false,
      },
    },
    recommendations: { enabled: false },
    workspaceLayoutSettingsV1: {
      'settings:fixture': { leftOpen: false, rightOpen: true },
    },
  })
}

function readProjectPageConfig(filePath: string): { success: true; data: unknown } | { success: false; error: string } {
  const prefix = 'configs/pages/'
  const fileName = filePath.startsWith(prefix) ? filePath.slice(prefix.length) : ''
  if (!/^[A-Za-z0-9._-]+\.json$/.test(fileName)) {
    return { success: false, error: 'Unavailable project page config' }
  }

  try {
    const data: unknown = JSON.parse(readFileSync(resolve(process.cwd(), prefix, fileName), 'utf8'))
    return { success: true, data }
  } catch {
    return { success: false, error: 'Unavailable project page config' }
  }
}

function makeMemoryElectronApi(): MemoryElectronApi {
  const sqliteSaveSettings = vi.fn(async (settings: Record<string, unknown>) => {
    storedSettings = clone(settings)
    return { ok: true }
  })
  const sqliteGetSettings = vi.fn(async () => ({ ok: true, settings: clone(storedSettings) }))
  const sqlitePatchSettings = vi.fn(async (
    operations: Array<{ op: 'set' | 'delete'; path: string[]; value?: unknown }>,
    initialSettings?: Record<string, unknown>,
  ) => {
    const previousAppearance = clone((storedSettings.appearance ?? null) as unknown)
    const next = clone(Object.keys(storedSettings).length ? storedSettings : (initialSettings ?? {})) as Record<string, any>
    for (const operation of operations) {
      let target = next
      for (const segment of operation.path.slice(0, -1)) {
        if (!target[segment] || typeof target[segment] !== 'object' || Array.isArray(target[segment])) target[segment] = {}
        target = target[segment]
      }
      const key = operation.path[operation.path.length - 1]
      if (operation.op === 'delete') delete target[key]
      else target[key] = clone(operation.value)
    }
    const result = await sqliteSaveSettings(next)
    return result.ok
      ? { ...result, settings: clone(storedSettings), appearanceChanged: JSON.stringify(previousAppearance) !== JSON.stringify(storedSettings.appearance ?? null) }
      : result
  })
  const themePackagesList = vi.fn().mockResolvedValue({ ok: true, themes: [] })
  const getAppVersion = vi.fn().mockResolvedValue('fixture-version')
  const selectExecutableFile = vi.fn().mockResolvedValue(null)
  const readJsonFile = vi.fn(async (filePath: string) => readProjectPageConfig(filePath))
  return { sqliteSaveSettings, sqliteGetSettings, sqlitePatchSettings, themePackagesList, getAppVersion, selectExecutableFile, readJsonFile }
}

async function loadSettingsView() {
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  await PageConfigLoader.getInstance().ready()
  const { default: SettingsView } = await import('../pages/SettingsView.vue')
  return SettingsView
}

const WorkspaceShellSlots = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  setup(_props, { slots }) {
    return () => h('div', { class: 'settings-workspace-test-shell' }, slots.main?.() ?? [])
  },
})

async function mountSettings(): Promise<{ wrapper: VueWrapper; vm: SettingsVm }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'game-launch-tools-ui-persistence', component: { template: '<div />' } }],
  })
  await router.push('/')
  await router.isReady()

  const SettingsView = await loadSettingsView()
  const wrapper = mount(SettingsView, {
    global: {
      plugins: [router, i18n as unknown as Plugin],
      stubs: {
        AdaptiveWorkspaceShell: WorkspaceShellSlots,
        GeneralSettings: true,
      },
    },
  })
  ownedWrappers.add(wrapper)
  await flushPromises()
  await wrapper.vm.$nextTick()
  await flushPromises()
  await saveManager.settingsSaveTail

  const vm = wrapper.vm as unknown as SettingsVm
  vm.selectCategory('games')
  await vm.$nextTick()
  await flushPromises()
  memoryApi.sqliteSaveSettings.mockClear()
  return { wrapper, vm }
}

function bodyElement<T extends HTMLElement>(selector: string): T {
  const element = document.body.querySelector<T>(selector)
  if (!element) throw new Error('Expected element: ' + selector)
  return element
}

async function clickInPage(wrapper: VueWrapper, selector: string): Promise<void> {
  const root = wrapper.element
  if (!(root instanceof HTMLElement)) throw new Error('Expected settings page HTMLElement')
  const element = root.querySelector<HTMLButtonElement>(selector)
  if (!element) throw new Error('Expected page button: ' + selector)
  element.click()
  await flushPromises()
}

async function clickInModal(selector: string): Promise<void> {
  bodyElement<HTMLButtonElement>(selector).click()
  await flushPromises()
}

async function setModalField(testId: string, value: string): Promise<void> {
  const field = bodyElement<HTMLInputElement>('[data-testid=\"' + testId + '\"]')
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function setModalKind(value: string): Promise<void> {
  const field = bodyElement<HTMLSelectElement>('[data-testid=\"launch-tool-kind\"]')
  field.value = value
  field.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

async function setModalAdapter(value: string): Promise<void> {
  const field = bodyElement<HTMLSelectElement>('[data-testid="launch-tool-adapter"]')
  field.value = value
  field.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

function openAddButton(wrapper: VueWrapper): HTMLButtonElement {
  const root = wrapper.element
  if (!(root instanceof HTMLElement)) throw new Error('Expected settings page HTMLElement')
  const button = root.querySelector<HTMLButtonElement>('[data-testid=\"launch-tools-add\"]')
  if (!button) throw new Error('Expected launch tools add button')
  return button
}

function gameSettings(wrapper: VueWrapper): Record<string, unknown> {
  const value = (wrapper.vm as unknown as SettingsVm).settings.game
  if (typeof value !== 'object' || value === null) throw new Error('Expected game settings')
  return value as Record<string, unknown>
}

function savedTools(settings: Record<string, unknown>): GameLaunchTools | undefined {
  const game = settings.game
  if (typeof game !== 'object' || game === null) return undefined
  return (game as Record<string, unknown>).launchTools as GameLaunchTools | undefined
}

function deferSaveOnce(): { resolve: (value: { ok: boolean }) => void; promise: Promise<{ ok: boolean }> } {
  const pending = deferred<{ ok: boolean }>({ ok: false })
  memoryApi.sqliteSaveSettings.mockImplementationOnce(async (settings: Record<string, unknown>) => {
    const outcome = await pending.promise
    if (outcome.ok) storedSettings = clone(settings)
    return outcome
  })
  return pending
}

beforeEach(() => {
  setLanguage('zh-CN')
  storedSettings = createSettingsSeed()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  memoryApi = makeMemoryElectronApi()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: memoryApi,
  })

  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
  vi.spyOn(notify, 'success').mockImplementation(() => undefined)
  vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
  vi.spyOn(notify, 'autoSaveSettings').mockImplementation(() => undefined)
})

afterEach(async () => {
  await settleOwnedDeferreds()
  await saveManager.settingsSaveTail
  await flushPromises()
  for (const wrapper of ownedWrappers) wrapper.unmount()
  ownedWrappers.clear()
  await saveManager.settingsSaveTail
  await flushPromises()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  vi.useRealTimers()

  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  previousElectronApiDescriptor = undefined
  document.body.innerHTML = ''
  setLanguage(originalLanguage)
})

describe('SettingsView shared launch-tools UI persistence', () => {
  it('persists through the field-patch bridge while retaining untouched stored settings', async () => {
    const { wrapper, vm } = await mountSettings()
    expect(wrapper.findComponent(GameSettings).exists()).toBe(true)
    const originalTools = gameSettings(wrapper).launchTools as GameLaunchToolsV1
    const previousSaveTime = vm.lastSaveTime

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '自定义启动工具')
    await setModalKind('custom')
    await setModalField('launch-tool-path', ' D:\\Demo Tools\\runner.exe ')
    await clickInModal('[data-testid=\"launch-tool-save\"]')
    await saveManager.settingsSaveTail
    await flushPromises()

    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    const persisted = clone(memoryApi.sqliteSaveSettings.mock.calls[0][0]) as Record<string, any>
    const tools = savedTools(persisted)
    expect(tools).toEqual({
      version: 3,
      profiles: [
        originalTools.profiles[0],
        {
          id: expect.any(String),
          label: '自定义启动工具',
          kind: 'custom',
          executablePath: ' D:\\Demo Tools\\runner.exe ',
          customLaunch: { version: 1, argv: [{ kind: 'extraArgs' }], lifecycle: 'self' },
        },
      ],
    })
    if (!tools || tools.version !== 3) throw new Error('Expected a persisted V3 launch-tools registry')
    expect(tools.profiles).toHaveLength(2)
    const created = tools.profiles[1]
    expect(created).toEqual({
      id: expect.any(String),
      label: '自定义启动工具',
      kind: 'custom',
      executablePath: ' D:\\Demo Tools\\runner.exe ',
      customLaunch: { version: 1, argv: [{ kind: 'extraArgs' }], lifecycle: 'self' },
    })
    expect(tools.profiles[0]).toEqual(originalTools.profiles[0])
    expect(tools.profiles[0]).not.toHaveProperty('adapterId')
    expect(tools.profiles[0]).not.toHaveProperty('customLaunch')
    expect(originalTools).toEqual(toolRegistry())
    expect(persisted.customAppTitle).toBe('保留的设置标题')
    expect(persisted.image).toMatchObject({ listPageSize: '32', jpegQuality: 87, detailPageSize: '64' })
    expect(persisted.novel.readerSettings).toMatchObject({
      fontSize: 19,
      lineHeight: 1.8,
      fontFamily: 'Fixture Serif',
      wordsPerPage: 420,
      showProgress: false,
    })
    expect(persisted.game).toMatchObject({
      listPageSize: '34',
      localeEmulatorPath: ' C:\\本地工具\\LEProc.exe ',
    })
    expect(persisted.recommendations).toEqual({ enabled: false })
    expect(persisted.workspaceLayoutSettingsV1).toEqual({
      'settings:fixture': { leftOpen: false, rightOpen: true },
    })
    const currentTools = savedTools({ game: vm.settings.game })
    expect(currentTools).toEqual(tools)
    expect(currentTools).not.toBe(tools)
    expect(currentTools?.profiles).not.toBe(tools.profiles)
    expect(currentTools?.profiles[0]).not.toBe(tools.profiles[0])
    expect(currentTools?.profiles[1]).not.toBe(tools.profiles[1])
    expect(currentTools?.profiles[0]).not.toBe(originalTools.profiles[0])
    const persistedCustom = tools.profiles[1]
    const currentCustom = currentTools?.profiles[1]
    if (!persistedCustom || persistedCustom.kind !== 'custom' || !('customLaunch' in persistedCustom) ||
      !currentCustom || currentCustom.kind !== 'custom' || !('customLaunch' in currentCustom)) {
      throw new Error('Expected the saved custom launch template in both snapshots')
    }
    expect(currentCustom.customLaunch).not.toBe(persistedCustom.customLaunch)
    expect(currentCustom.customLaunch.argv).not.toBe(persistedCustom.customLaunch.argv)
    expect(currentCustom.customLaunch.argv[0]).not.toBe(persistedCustom.customLaunch.argv[0])
    expect(await saveManager.loadGameLaunchToolsResult()).toEqual({ ok: true, value: tools })
    expect(vm.lastSaveTime).not.toBe(previousSaveTime)
    expect(wrapper.emitted('settings-saved')).toHaveLength(1)

    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    saveManager.__resetSettingsSaveStateForTest()
    const reloaded = await mountSettings()
    expect(reloaded.wrapper.element.textContent).toContain(' D:\\Demo Tools\\runner.exe ')
    expect(savedTools({ game: reloaded.vm.settings.game })).toEqual(tools)
  })

  it('persists an explicitly selected adapter as V2 and reads that exact V2 registry back', async () => {
    const { wrapper, vm } = await mountSettings()
    const expected: GameLaunchToolsV2 = {
      version: 2,
      profiles: [{
        id: 'primary-tool',
        label: '主启动工具',
        kind: 'krkr',
        executablePath: ' C:\\本地工具\\runner.exe ',
        adapterId: 'krkrz-1.4.0r2',
      }],
    }

    await clickInPage(wrapper, '[data-testid="launch-tools-edit-primary-tool"]')
    await setModalAdapter('krkrz-1.4.0r2')
    await clickInModal('[data-testid="launch-tool-save"]')
    await saveManager.settingsSaveTail
    await flushPromises()

    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(savedTools({ game: gameSettings(wrapper) })).toEqual(expected)
    const persisted = clone(memoryApi.sqliteSaveSettings.mock.calls[0]?.[0]) as Record<string, unknown>
    expect(savedTools(persisted)).toEqual(expected)
    expect(await saveManager.loadGameLaunchToolsResult()).toEqual({ ok: true, value: expected })
    expect(vm.settings.game.launchTools).toEqual(expected)
  })

  it('keeps the loaded registry, SaveManager cache, and draft after false or rejected writes, then allows retry', async () => {
    const { wrapper, vm } = await mountSettings()
    const originalTools = clone(gameSettings(wrapper).launchTools)
    const originalCache = await saveManager.loadSettings()
    memoryApi.sqliteSaveSettings
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(new Error('memory write rejected'))

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '重试工具')
    await setModalField('launch-tool-path', ' C:\\Retry Path\\runner.exe ')

    await clickInModal('[data-testid=\"launch-tool-save\"]')
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(gameSettings(wrapper).launchTools).toEqual(originalTools)
    expect(await saveManager.loadSettings()).toEqual(originalCache)
    expect(bodyElement<HTMLInputElement>('[data-testid=\"launch-tool-name\"]').value).toBe('重试工具')
    expect(wrapper.emitted('settings-saved')).toBeUndefined()

    await clickInModal('[data-testid=\"launch-tool-save\"]')
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(2)
    expect(gameSettings(wrapper).launchTools).toEqual(originalTools)
    expect(await saveManager.loadSettings()).toEqual(originalCache)

    await clickInModal('[data-testid=\"launch-tool-save\"]')
    await saveManager.settingsSaveTail
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(3)
    expect(savedTools({ game: vm.settings.game })?.profiles[1]).toMatchObject({
      label: '重试工具',
      executablePath: ' C:\\Retry Path\\runner.exe ',
    })
  })

  it('does not call SQLite when an editor draft is cancelled', async () => {
    const { wrapper, vm } = await mountSettings()
    const originalTools = clone(gameSettings(wrapper).launchTools)

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '取消工具')
    await setModalField('launch-tool-path', ' C:\\Cancelled\\runner.exe ')
    await clickInModal('[data-testid=\"launch-tool-cancel\"]')

    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()
    expect(gameSettings(wrapper).launchTools).toEqual(originalTools)
    expect(wrapper.emitted('settings-saved')).toBeUndefined()
    expect(vm.launchToolsSavePending).toBe(false)
  })

  it('defers ordinary setting edits made during a tool save and writes them with the committed registry', async () => {
    const { wrapper, vm } = await mountSettings()
    const write = deferSaveOnce()

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '排队工具')
    await setModalField('launch-tool-path', ' C:\\Queue\\runner.exe ')
    bodyElement<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(vm.launchToolsSavePending).toBe(true)

    vm.handleSettingUpdate({ key: 'customAppTitle', value: '保存期间的新标题' })
    await vm.$nextTick()
    await flushPromises()
    expect(vm.launchToolsDeferredDirty).toBe(true)
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)

    write.resolve({ ok: true })
    await saveManager.settingsSaveTail
    await flushPromises()
    expect(vm.launchToolsSavePending).toBe(false)
    expect(vm.autoSaveTimer).not.toBeNull()

    clearTimeout(vm.autoSaveTimer as ReturnType<typeof setTimeout>)
    vm.autoSaveTimer = null
    await vm.autoSave()
    await saveManager.settingsSaveTail
    await flushPromises()

    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(2)
    const finalPayload = memoryApi.sqliteSaveSettings.mock.calls[1][0] as Record<string, any>
    expect(finalPayload.customAppTitle).toBe('保存期间的新标题')
    expect(savedTools(finalPayload)?.profiles[1]).toMatchObject({
      label: '排队工具',
      executablePath: ' C:\\Queue\\runner.exe ',
    })
  })

  it('returns BUSY while recommendation persistence is pending and blocks recommendation/reset writes during a tool save', async () => {
    const { wrapper, vm } = await mountSettings()
    const recommendationWrite = deferSaveOnce()
    const recommendationPending = vm.handleRecommendationsToggleRequest(true)
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '互斥工具')
    await setModalField('launch-tool-path', ' C:\\Busy\\runner.exe ')
    await clickInModal('[data-testid=\"launch-tool-save\"]')
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(bodyElement<HTMLElement>('[role=dialog]').textContent).toContain('其他设置正在保存')

    recommendationWrite.resolve({ ok: true })
    await recommendationPending
    await saveManager.settingsSaveTail
    expect(vm.settings.recommendations.enabled).toBe(true)

    const toolWrite = deferSaveOnce()
    await clickInModal('[data-testid=\"launch-tool-save\"]')
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(2)
    expect(vm.launchToolsSavePending).toBe(true)

    const enabledBeforeToggle = vm.settings.recommendations.enabled
    const confirm = vi.mocked(confirmService.confirm)
    confirm.mockClear()
    await vm.handleRecommendationsToggleRequest(!enabledBeforeToggle)
    await vm.resetSettings()
    expect(vm.settings.recommendations.enabled).toBe(enabledBeforeToggle)
    expect(confirm).not.toHaveBeenCalled()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(2)

    toolWrite.resolve({ ok: true })
    await saveManager.settingsSaveTail
    await flushPromises()
    expect(vm.launchToolsSavePending).toBe(false)
  })

  it('blocks tool and recommendation saves while a reset confirmation is open, and does not write when reset is cancelled', async () => {
    const { vm } = await mountSettings()
    const confirmation = deferred<boolean>(false)
    vi.mocked(confirmService.confirm).mockReturnValue(confirmation.promise)
    const resetPromise = vm.resetSettings()
    await flushPromises()
    expect(vm.isResetConfirmationPending).toBe(true)

    const toolResult = await vm.saveGameLaunchTools(toolRegistry('等待中的工具'))
    await vm.handleRecommendationsToggleRequest(true)
    expect(toolResult).toEqual({ ok: false, reason: 'BUSY' })
    expect(vm.settings.recommendations.enabled).toBe(false)
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()

    confirmation.resolve(false)
    await resetPromise
    expect(vm.isResetConfirmationPending).toBe(false)
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()
  })

  it('refuses an invalid loaded registry without repair and only clears it after the confirmed repair action', async () => {
    storedSettings = createSettingsSeed({ version: 4, profiles: [] })
    saveManager.__resetSettingsSaveStateForTest()
    const { wrapper, vm } = await mountSettings()
    expect(wrapper.text()).toContain('INVALID_GAME_LAUNCH_TOOLS')
    expect(gameSettings(wrapper).launchTools).toEqual({ version: 4, profiles: [] })

    const directAttempt = await vm.saveGameLaunchTools(toolRegistry('replacement'))
    expect(directAttempt).toEqual({ ok: false, reason: 'INVALID_GAME_LAUNCH_TOOLS' })
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()

    await clickInPage(wrapper, '[data-testid=\"launch-tools-repair\"]')
    await saveManager.settingsSaveTail
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    const payload = memoryApi.sqliteSaveSettings.mock.calls[0][0] as Record<string, any>
    expect(Object.prototype.hasOwnProperty.call(payload.game, 'launchTools')).toBe(false)
    expect(gameSettings(wrapper).launchTools).toBeUndefined()
    expect(wrapper.text()).not.toContain('INVALID_GAME_LAUNCH_TOOLS')
  })

  it('lets an already-sent save finish after category change, and keeps the committed registry in the surviving parent', async () => {
    const { wrapper, vm } = await mountSettings()
    const write = deferSaveOnce()

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '迟到保存工具')
    await setModalField('launch-tool-path', ' D:\\Late\\runner.exe ')
    bodyElement<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)

    vm.selectCategory('general')
    await vm.$nextTick()
    expect(wrapper.findComponent(GameSettings).exists()).toBe(false)
    write.resolve({ ok: true })
    await saveManager.settingsSaveTail
    await flushPromises()

    expect(savedTools({ game: vm.settings.game })?.profiles[1]).toMatchObject({
      label: '迟到保存工具',
      executablePath: ' D:\\Late\\runner.exe ',
    })
    expect(wrapper.emitted('settings-saved')).toHaveLength(1)
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
  })

  it('does not publish late UI state after the parent unmounts during a sent save', async () => {
    const { wrapper } = await mountSettings()
    const write = deferSaveOnce()

    await clickInPage(wrapper, '[data-testid=\"launch-tools-add\"]')
    await setModalField('launch-tool-name', '父级卸载工具')
    await setModalField('launch-tool-path', ' E:\\Late\\runner.exe ')
    bodyElement<HTMLButtonElement>('[data-testid=\"launch-tool-save\"]').click()
    await flushPromises()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)

    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    write.resolve({ ok: true })
    await saveManager.settingsSaveTail
    await flushPromises()
    expect(wrapper.emitted('settings-saved')).toBeUndefined()
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(savedTools(storedSettings)?.profiles[1]).toMatchObject({
      label: '父级卸载工具',
      executablePath: ' E:\\Late\\runner.exe ',
    })
  })
})
