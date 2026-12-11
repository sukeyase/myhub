import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { type Plugin } from 'vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import appearanceManager from '../composables/useAppearance'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService'
import saveManager from '../utils/SaveManager'
import GameLaunchToolsSettings from '../components/settings/GameLaunchToolsSettings.vue'
import { DEFAULT_APPEARANCE, buildResetAppearanceSettings, syncLegacyProjection } from '../models/appearance'
import { type GameLaunchToolsV1, type GameLaunchToolsV2 } from '../types/gameLaunchTools'
import {
  createGameLaunchToolsV2Candidate,
  isGameLaunchToolAdapterCompatible,
  validateGameLaunchTools,
} from '../utils/gameLaunchTools'

type SettingsGame = {
  listPageSize: number | string
  localeEmulatorPath: string
  launchTools: unknown
}

type SettingsState = {
  game: SettingsGame
  [key: string]: unknown
}

type LaunchToolsSaveResult = boolean | { ok: boolean; reason?: string; code?: string }

type SettingsViewHarness = {
  settings: SettingsState
  isInitializing: boolean
  isAutoSaving: boolean
  autoSaveTimer: ReturnType<typeof setTimeout> | null
  buildCleanSettingsSnapshot(): Record<string, unknown>
  autoSave(): Promise<boolean>
  resetSettings(): Promise<void>
  $nextTick(): Promise<void>
}

type SettingsPatchOperation =
  | { op: 'set'; path: string[]; value: unknown }
  | { op: 'delete'; path: string[] }

type MemoryElectronApi = {
  sqliteSaveSettings: ReturnType<typeof vi.fn>
  sqlitePatchSettings: ReturnType<typeof vi.fn>
  sqliteGetSettings: ReturnType<typeof vi.fn>
  themePackagesList: ReturnType<typeof vi.fn>
  getAppVersion: ReturnType<typeof vi.fn>
  readJsonFile: ReturnType<typeof vi.fn>
}

const originalLanguage = getCurrentLanguage()
const ownedWrappers = new Set<VueWrapper>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let electronApiWasCaptured = false
let storedSettings: Record<string, unknown>
let memoryApi: MemoryElectronApi

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected a settings record')
  }
  return value as Record<string, unknown>
}

function gameOf(settings: Record<string, unknown>): Record<string, unknown> {
  return record(settings.game)
}

function registryWith(firstLabel = 'KRKR 主工具'): GameLaunchToolsV1 {
  return {
    version: 1,
    profiles: [
      {
        id: 'krkr-primary',
        label: firstLabel,
        kind: 'krkr',
        executablePath: ' C:\\本地工具\\KRKR.exe ',
      },
      {
        id: 'ons-primary',
        label: 'ONScripter',
        kind: 'ons',
        executablePath: 'D:\\本地工具\\ONS.exe',
      },
      {
        id: 'custom-primary',
        label: '自定义启动器',
        kind: 'custom',
        executablePath: 'E:\\自定义\\runner.exe',
      },
    ],
  }
}

function createSettingsSeed(launchTools: unknown = registryWith()): Record<string, unknown> {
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
  const sqlitePatchSettings = vi.fn(async (operations: SettingsPatchOperation[]) => {
    const next = clone(storedSettings)
    for (const operation of operations) {
      let target = next
      for (const segment of operation.path.slice(0, -1)) {
        target[segment] ??= {}
        target = record(target[segment])
      }
      const key = operation.path[operation.path.length - 1]
      if (operation.op === 'delete') delete target[key]
      else target[key] = clone(operation.value)
    }

    const result = await sqliteSaveSettings(next)
    return result.ok ? { ok: true, settings: clone(storedSettings) } : result
  })
  const themePackagesList = vi.fn().mockResolvedValue({ ok: true, themes: [] })
  const getAppVersion = vi.fn().mockResolvedValue('fixture-version')
  const readJsonFile = vi.fn(async (filePath: string) => readProjectPageConfig(filePath))
  return { sqliteSaveSettings, sqlitePatchSettings, sqliteGetSettings, themePackagesList, getAppVersion, readJsonFile }
}

async function loadSettingsView() {
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  await PageConfigLoader.getInstance().ready()
  const { default: SettingsView } = await import('../pages/SettingsView.vue')
  return SettingsView
}

async function mountSettingsPending(): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'game-launch-tools-settings', component: { template: '<div />' } }],
  })
  await router.push('/')
  await router.isReady()

  const SettingsView = await loadSettingsView()
  const wrapper = shallowMount(SettingsView, {
    global: { plugins: [router, i18n as unknown as Plugin] },
  })
  ownedWrappers.add(wrapper)
  return wrapper
}

async function mountSettings(): Promise<VueWrapper> {
  const wrapper = await mountSettingsPending()
  await flushPromises()
  await wrapper.vm.$nextTick()
  await flushPromises()
  await saveManager.settingsSaveTail
  return wrapper
}

function mountLaunchTools(registry: unknown, onSave: (value: unknown) => Promise<LaunchToolsSaveResult>): VueWrapper {
  const wrapper = mount(GameLaunchToolsSettings, {
    props: { registry, onSave },
    attachTo: document.body,
  })
  ownedWrappers.add(wrapper)
  return wrapper
}

async function setToolsField(selector: string, value: string, eventName = 'input'): Promise<void> {
  const element = document.body.querySelector<HTMLInputElement | HTMLSelectElement>(selector)
  if (!element) throw new Error('Expected launch-tools field: ' + selector)
  element.value = value
  element.dispatchEvent(new Event(eventName, { bubbles: true }))
  await flushPromises()
}

async function clickToolsAction(selector: string): Promise<void> {
  const element = document.body.querySelector<HTMLButtonElement>(selector)
  if (!element) throw new Error('Expected launch-tools button: ' + selector)
  element.click()
  await flushPromises()
}

function viewModel(wrapper: VueWrapper): SettingsViewHarness {
  return wrapper.vm as unknown as SettingsViewHarness
}

async function setLaunchTools(vm: SettingsViewHarness, value: unknown): Promise<void> {
  vm.isInitializing = true
  vm.settings.game.launchTools = value
  await vm.$nextTick()
  vm.isInitializing = false
}

function clearAutoSaveTimer(vm: SettingsViewHarness): void {
  if (vm.autoSaveTimer !== null) {
    clearTimeout(vm.autoSaveTimer)
    vm.autoSaveTimer = null
  }
}

function captureError(action: () => unknown): unknown {
  try {
    action()
  } catch (error) {
    return error
  }
  return undefined
}

function errorCode(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined
  return (error as { code?: unknown }).code
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

beforeEach(() => {
  setLanguage('zh-CN')
  storedSettings = createSettingsSeed()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  electronApiWasCaptured = true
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
  vi.spyOn(notify, 'autoSaveSettings').mockImplementation(() => undefined)
})

afterEach(async () => {
  for (const wrapper of ownedWrappers) wrapper.unmount()
  ownedWrappers.clear()
  await saveManager.settingsSaveTail
  saveManager.__resetSettingsSaveStateForTest()
  vi.restoreAllMocks()
  appearanceManager.__resetForTest()

  if (electronApiWasCaptured) {
    if (previousElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }
  previousElectronApiDescriptor = undefined
  electronApiWasCaptured = false
  setLanguage(originalLanguage)
})

describe('validateGameLaunchTools', () => {
  it.each(['krkr', 'ons', 'custom'] as const)('accepts the %s kind and returns detached data', (kind) => {
    const input = {
      version: 1,
      profiles: [{
        id: `tool-${kind}`,
        label: ` ${kind} 工具 `,
        kind,
        executablePath: ' C:\\应用 数据\\启动器.exe ',
      }],
    }
    const originalLabel = input.profiles[0].label

    const result = validateGameLaunchTools(input)
    expect(result.ok).toBe(true)
    if (!result.ok || result.value === null) throw new Error('Expected a valid tool registry')

    expect(result.value).toEqual(input)
    input.profiles[0].label = 'changed after validation'
    expect(result.value.profiles[0].label).toBe(originalLabel)
    result.value.profiles[0].executablePath = 'mutated result'
    expect(input.profiles[0].executablePath).toBe(' C:\\应用 数据\\启动器.exe ')
  })

  it('treats missing configuration as no override and preserves an explicit empty registry', () => {
    expect(validateGameLaunchTools(undefined)).toEqual({ ok: true, value: null })
    expect(validateGameLaunchTools(null)).toEqual({ ok: true, value: null })
    expect(validateGameLaunchTools({ version: 1, profiles: [] })).toEqual({
      ok: true,
      value: { version: 1, profiles: [] },
    })
    expect(validateGameLaunchTools({ version: 2, profiles: [] })).toEqual({
      ok: true,
      value: { version: 2, profiles: [] },
    })
  })

  it('reads explicit V2 adapter ids without inferring an adapter for V1 profiles', () => {
    const v1 = registryWith()
    const v2: GameLaunchToolsV2 = {
      version: 2,
      profiles: [
        { id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: 'C:\\tools\\krkr.exe', adapterId: 'krkrz-1.4.0r2' },
        { id: 'ons', label: 'ONS', kind: 'ons', executablePath: 'C:\\tools\\ons.exe', adapterId: null },
      ],
    }

    expect(validateGameLaunchTools(v1)).toEqual({ ok: true, value: v1 })
    expect(validateGameLaunchTools(v2)).toEqual({ ok: true, value: v2 })
    expect(v1.profiles[0]).not.toHaveProperty('adapterId')
    expect(isGameLaunchToolAdapterCompatible('krkr', 'krkrz-1.4.0r2')).toBe(true)
    expect(isGameLaunchToolAdapterCompatible('ons', 'krkrz-1.4.0r2')).toBe(false)
    expect(isGameLaunchToolAdapterCompatible('custom', null)).toBe(true)
  })

  it('rejects a V2 adapter that is incompatible with its profile kind while allowing null', () => {
    expect(validateGameLaunchTools({
      version: 2,
      profiles: [{ id: 'ons', label: 'ONS', kind: 'ons', executablePath: 'C:\\tools\\ons.exe', adapterId: 'krkrz-1.4.0r2' }],
    })).toEqual({ ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' })
    expect(validateGameLaunchTools({
      version: 2,
      profiles: [{ id: 'ons', label: 'ONS', kind: 'ons', executablePath: 'C:\\tools\\ons.exe', adapterId: null }],
    })).toEqual({
      ok: true,
      value: { version: 2, profiles: [{ id: 'ons', label: 'ONS', kind: 'ons', executablePath: 'C:\\tools\\ons.exe', adapterId: null }] },
    })
  })

  it('builds a V2 registry only after an explicit adapter choice and keeps other ids and paths', () => {
    const v1 = registryWith()
    const candidate = createGameLaunchToolsV2Candidate(
      v1.profiles,
      'krkr-primary',
      'krkrz-1.4.0r2',
    )

    expect(candidate).toEqual({
      version: 2,
      profiles: [
        {
          id: 'krkr-primary',
          label: 'KRKR 主工具',
          kind: 'krkr',
          executablePath: ' C:\\本地工具\\KRKR.exe ',
          adapterId: 'krkrz-1.4.0r2',
        },
        {
          id: 'ons-primary',
          label: 'ONScripter',
          kind: 'ons',
          executablePath: 'D:\\本地工具\\ONS.exe',
          adapterId: null,
        },
        {
          id: 'custom-primary',
          label: '自定义启动器',
          kind: 'custom',
          executablePath: 'E:\\自定义\\runner.exe',
          adapterId: null,
        },
      ],
    })
    expect(createGameLaunchToolsV2Candidate(v1.profiles, 'removed', 'krkrz-1.4.0r2')).toBeNull()
    expect(v1.version).toBe(1)
    expect(v1.profiles[0]).not.toHaveProperty('adapterId')
  })

  it.each([
    ['non-record root', () => []],
    ['unsupported version', () => ({ version: 4, profiles: [] })],
    ['V2 profile without an explicit adapterId field', () => ({ version: 2, profiles: [{ id: 'x', label: 'x', kind: 'krkr', executablePath: 'C:\\tool.exe' }] })],
    ['unknown V2 adapter id', () => ({ version: 2, profiles: [{ id: 'x', label: 'x', kind: 'krkr', executablePath: 'C:\\tool.exe', adapterId: 'other-fork' }] })],
    ['unknown key', () => ({ version: 1, profiles: [], extra: true })],
    ['unknown mode field', () => ({ version: 1, mode: 'launcher', profiles: [] })],
    ['non-array profiles', () => ({ version: 1, profiles: {} })],
    ['non-string profile fields', () => ({ version: 1, profiles: [{ id: 1, label: 'x', kind: 'krkr', executablePath: 'C:\\tool.exe' }] })],
    ['blank profile field', () => ({ version: 1, profiles: [{ id: ' ', label: 'x', kind: 'krkr', executablePath: 'C:\\tool.exe' }] })],
    ['unknown profile kind', () => ({ version: 1, profiles: [{ id: 'x', label: 'x', kind: 'flash', executablePath: 'C:\\tool.exe' }] })],
    ['unknown profile key', () => ({ version: 1, profiles: [{ id: 'x', label: 'x', kind: 'custom', executablePath: 'C:\\tool.exe', mode: 'shell' }] })],
    ['duplicate ids', () => ({ version: 1, profiles: [
      { id: 'same', label: 'one', kind: 'krkr', executablePath: 'C:\\one.exe' },
      { id: 'same', label: 'two', kind: 'ons', executablePath: 'C:\\two.exe' },
    ] })],
    ['sparse profiles', () => ({ version: 1, profiles: new Array(1) })],
    ['NUL in id', () => ({ version: 1, profiles: [{ id: `x${String.fromCharCode(0)}`, label: 'x', kind: 'custom', executablePath: 'C:\\tool.exe' }] })],
    ['NUL in label', () => ({ version: 1, profiles: [{ id: 'x', label: `x${String.fromCharCode(0)}`, kind: 'custom', executablePath: 'C:\\tool.exe' }] })],
    ['NUL in path', () => ({ version: 1, profiles: [{ id: 'x', label: 'x', kind: 'custom', executablePath: `C:\\tool${String.fromCharCode(0)}.exe` }] })],
    ['cyclic input', () => {
      const cyclic: { version: number; profiles: unknown[]; self?: unknown } = { version: 1, profiles: [] }
      cyclic.self = cyclic
      return cyclic
    }],
  ] as Array<[string, () => unknown]>)('rejects %s with the stable public error code', (_scenario, createInput) => {
    expect(validateGameLaunchTools(createInput())).toEqual({
      ok: false,
      code: 'INVALID_GAME_LAUNCH_TOOLS',
    })
  })

  it('rejects accessors without evaluating them', () => {
    let getterCalls = 0
    const profile: Record<string, unknown> = {
      id: 'custom-one',
      kind: 'custom',
      executablePath: 'C:\\custom.exe',
    }
    Object.defineProperty(profile, 'label', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return 'Custom'
      },
    })

    expect(validateGameLaunchTools({ version: 1, profiles: [profile] })).toEqual({
      ok: false,
      code: 'INVALID_GAME_LAUNCH_TOOLS',
    })
    expect(getterCalls).toBe(0)

    const root: Record<string, unknown> = { profiles: [] }
    Object.defineProperty(root, 'version', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return 1
      },
    })
    expect(validateGameLaunchTools(root)).toEqual({
      ok: false,
      code: 'INVALID_GAME_LAUNCH_TOOLS',
    })
    expect(getterCalls).toBe(0)
  })
})

describe('GameLaunchToolsSettings explicit V1 adapter migration', () => {
  it('keeps an old registry at V1 when a profile is edited without an adapter selection', async () => {
    const source = registryWith()
    const onSave = vi.fn(async (_value: unknown) => true)
    mountLaunchTools(source, onSave)

    await clickToolsAction('[data-testid="launch-tools-edit-krkr-primary"]')
    await setToolsField('[data-testid="launch-tool-name"]', 'Renamed KRKR tool')
    await clickToolsAction('[data-testid="launch-tool-save"]')

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      version: 1,
      profiles: [
        { id: 'krkr-primary', label: 'Renamed KRKR tool', kind: 'krkr', executablePath: ' C:\\本地工具\\KRKR.exe ' },
        { id: 'ons-primary', label: 'ONScripter', kind: 'ons', executablePath: 'D:\\本地工具\\ONS.exe' },
        { id: 'custom-primary', label: '自定义启动器', kind: 'custom', executablePath: 'E:\\自定义\\runner.exe' },
      ],
    })
    expect(source.version).toBe(1)
    expect(source.profiles[0]).not.toHaveProperty('adapterId')
  })

  it('migrates all prior profiles only after a compatible adapter is explicitly selected', async () => {
    const source = registryWith()
    const onSave = vi.fn(async (_value: unknown) => true)
    mountLaunchTools(source, onSave)

    await clickToolsAction('[data-testid="launch-tools-edit-krkr-primary"]')
    await setToolsField('[data-testid="launch-tool-adapter"]', 'krkrz-1.4.0r2', 'change')
    await clickToolsAction('[data-testid="launch-tool-save"]')

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      version: 2,
      profiles: [
        { id: 'krkr-primary', label: 'KRKR 主工具', kind: 'krkr', executablePath: ' C:\\本地工具\\KRKR.exe ', adapterId: 'krkrz-1.4.0r2' },
        { id: 'ons-primary', label: 'ONScripter', kind: 'ons', executablePath: 'D:\\本地工具\\ONS.exe', adapterId: null },
        { id: 'custom-primary', label: '自定义启动器', kind: 'custom', executablePath: 'E:\\自定义\\runner.exe', adapterId: null },
      ],
    })
    expect(source.version).toBe(1)
    expect(source.profiles[0]).not.toHaveProperty('adapterId')
  })
})

describe('SettingsView shared game-tool settings projection', () => {
  it('keeps the loaded registry and existing settings projections in the real snapshot', async () => {
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    const expectedTools = registryWith()

    expect(vm.settings.game.listPageSize).toBe(34)
    expect(vm.settings.game.localeEmulatorPath).toBe(' C:\\本地工具\\LEProc.exe ')
    expect(vm.settings.game.launchTools).toEqual(expectedTools)

    const snapshot = vm.buildCleanSettingsSnapshot()
    const game = gameOf(snapshot)
    expect(game).toEqual({
      listPageSize: 34,
      localeEmulatorPath: 'C:\\本地工具\\LEProc.exe',
      launchTools: expectedTools,
    })
    expect(snapshot.appearance).toEqual(DEFAULT_APPEARANCE)
    expect(record(snapshot.recommendations)).toEqual({ enabled: false })
    expect(snapshot.workspaceLayoutSettingsV1).toEqual({
      'settings:fixture': { leftOpen: false, rightOpen: true },
    })
    expect(record(snapshot.image)).toMatchObject({ listPageSize: 32, detailPageSize: 64, jpegQuality: 87 })
    expect(record(snapshot.video)).toEqual({ listPageSize: 26 })
    expect(record(snapshot.audio)).toEqual({ listPageSize: 28 })
    expect(record(snapshot.novel)).toMatchObject({
      listPageSize: 38,
      defaultOpenMode: 'external',
      readerSettings: { fontSize: 19, lineHeight: 1.8, wordsPerPage: 420, showProgress: false },
    })

    const snapshotTools = game.launchTools as GameLaunchToolsV1
    snapshotTools.profiles[0].label = 'snapshot copy changed'
    expect(vm.settings.game.launchTools).toEqual(expectedTools)

    for (const absent of [null, undefined]) {
      await setLaunchTools(vm, absent)
      const absentSnapshot = vm.buildCleanSettingsSnapshot()
      expect(Object.prototype.hasOwnProperty.call(gameOf(absentSnapshot), 'launchTools')).toBe(false)
    }
  })

  it('hydrates media fields, saves a form edit, and reloads the saved values through SettingsView', async () => {
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)

    const image = record(vm.settings.image)
    expect(image.listPageSize).toBe(32)
    expect(vm.settings.novelShowProgress).toBe(false)
    image.jpegQuality = 91
    vm.settings.novelShowProgress = true
    await vm.$nextTick()
    clearAutoSaveTimer(vm)

    memoryApi.sqliteSaveSettings.mockClear()
    expect(await vm.autoSave()).toBe(true)
    await saveManager.settingsSaveTail
    expect(memoryApi.sqlitePatchSettings).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
      { op: 'set', path: ['image', 'jpegQuality'], value: 91 },
      { op: 'set', path: ['novel', 'readerSettings', 'showProgress'], value: true },
    ]), undefined)
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    const saved = record(memoryApi.sqliteSaveSettings.mock.calls[0][0])
    expect(record(saved.image).jpegQuality).toBe(91)
    expect(record(record(saved.novel).readerSettings).showProgress).toBe(true)

    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    saveManager.__resetSettingsSaveStateForTest()
    memoryApi.sqliteGetSettings.mockClear()

    const reloadedWrapper = await mountSettings()
    const reloadedVm = viewModel(reloadedWrapper)
    expect(memoryApi.sqliteGetSettings).toHaveBeenCalledTimes(1)
    expect(record(reloadedVm.settings.image).jpegQuality).toBe(91)
    expect(reloadedVm.settings.novelShowProgress).toBe(true)
  })

  it('does not continue a delayed settings read after the mounted owner is unmounted', async () => {
    const pendingRead = deferred<{ ok: true; settings: Record<string, unknown> }>()
    memoryApi.sqliteGetSettings.mockImplementationOnce(() => pendingRead.promise)
    const getSaveDataDirectory = vi.fn(async () => 'C:\\Fixture\\SaveData')
    Object.assign(memoryApi, { getSaveDataDirectory })
    const applyTheme = vi.spyOn(appearanceManager, 'applyThemeOnly')

    const wrapper = await mountSettingsPending()
    const vm = viewModel(wrapper)
    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    pendingRead.resolve({
      ok: true,
      settings: { ...createSettingsSeed(), saveDataLocation: 'custom', saveDataPath: '' },
    })
    await flushPromises()

    expect(vm.settings.saveDataLocation).toBe('default')
    expect(getSaveDataDirectory).not.toHaveBeenCalled()
    expect(applyTheme).not.toHaveBeenCalled()
  })

  it('ignores a delayed native custom-path result after the mounted owner is unmounted', async () => {
    storedSettings = { ...storedSettings, saveDataLocation: 'custom', saveDataPath: '' }
    const pendingPath = deferred<string>()
    const getSaveDataDirectory = vi.fn(() => pendingPath.promise)
    Object.assign(memoryApi, { getSaveDataDirectory })
    const applyTheme = vi.spyOn(appearanceManager, 'applyThemeOnly')

    const wrapper = await mountSettingsPending()
    const vm = viewModel(wrapper)
    await flushPromises()
    expect(getSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(vm.settings.saveDataPath).toBe('')
    const themeApplyCount = applyTheme.mock.calls.length

    wrapper.unmount()
    ownedWrappers.delete(wrapper)
    pendingPath.resolve('C:\\Fixture\\DelayedSaveData')
    await flushPromises()

    expect(vm.settings.saveDataPath).toBe('')
    expect(applyTheme).toHaveBeenCalledTimes(themeApplyCount)
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()
  })

  it('uses the real SaveManager FIFO and memory SQLite boundary for detached save and reload copies', async () => {
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    memoryApi.sqliteSaveSettings.mockClear()
    memoryApi.sqliteGetSettings.mockClear()

    const firstTools = registryWith('before queue release')
    await setLaunchTools(vm, firstTools)

    let markFirstEntered!: () => void
    const firstEntered = new Promise<void>((resolve) => {
      markFirstEntered = resolve
    })
    let releaseFirst!: (value: { ok: boolean }) => void
    const firstGate = new Promise<{ ok: boolean }>((resolve) => {
      releaseFirst = resolve
    })
    let firstSave: Promise<boolean> | undefined
    let secondSave: Promise<boolean> | undefined

    memoryApi.sqliteSaveSettings.mockImplementationOnce(async (settings: Record<string, unknown>) => {
      const committedInput = clone(settings)
      markFirstEntered()
      const result = await firstGate
      if (result.ok) storedSettings = committedInput
      return result
    })

    try {
      firstSave = vm.autoSave()
      await flushPromises()
      expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
      await firstEntered

      firstTools.profiles[0].label = 'mutated source after snapshot'
      const secondTools = registryWith('second queued snapshot')
      await setLaunchTools(vm, secondTools)
      const secondSnapshot = vm.buildCleanSettingsSnapshot()
      secondSave = saveManager.saveSettings(secondSnapshot)
      const secondSnapshotTools = gameOf(secondSnapshot).launchTools as GameLaunchToolsV1
      secondSnapshotTools.profiles[0].label = 'mutated caller snapshot'

      expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
      releaseFirst({ ok: true })
      expect(await firstSave).toBe(true)
      expect(await secondSave).toBe(true)
      expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(2)

      const firstPayload = record(memoryApi.sqliteSaveSettings.mock.calls[0][0])
      const secondPayload = record(memoryApi.sqliteSaveSettings.mock.calls[1][0])
      expect((gameOf(firstPayload).launchTools as GameLaunchToolsV1).profiles[0].label)
        .toBe('before queue release')
      expect((gameOf(secondPayload).launchTools as GameLaunchToolsV1).profiles[0].label)
        .toBe('second queued snapshot')

      const cachedCopy = await saveManager.loadSettings()
      ;(gameOf(cachedCopy).launchTools as GameLaunchToolsV1).profiles[0].label = 'mutated cache read'
      const nextCachedCopy = await saveManager.loadSettings()
      expect((gameOf(nextCachedCopy).launchTools as GameLaunchToolsV1).profiles[0].label)
        .toBe('second queued snapshot')

      wrapper.unmount()
      ownedWrappers.delete(wrapper)
      saveManager.__resetSettingsSaveStateForTest()
      const loadedFromMemorySqlite = await saveManager.loadSettings()
      expect(memoryApi.sqliteGetSettings).toHaveBeenCalledTimes(1)
      expect((gameOf(loadedFromMemorySqlite).launchTools as GameLaunchToolsV1).profiles[0].label)
        .toBe('second queued snapshot')

      const reloadedWrapper = await mountSettings()
      const reloadedVm = viewModel(reloadedWrapper)
      expect(reloadedVm.settings.game.launchTools).toEqual(secondTools)
      expect(reloadedVm.settings.game.listPageSize).toBe(34)
      expect(reloadedVm.settings.game.localeEmulatorPath).toBe('C:\\本地工具\\LEProc.exe')
    } finally {
      releaseFirst({ ok: false })
      await Promise.allSettled([firstSave, secondSave].filter(
        (task): task is Promise<boolean> => task !== undefined,
      ))
    }
  })

  it('retains an invalid loaded registry and rejects its save without touching the committed cache', async () => {
    const invalidTools = {
      version: 1,
      profiles: [
        { id: 'duplicate', label: 'first', kind: 'krkr', executablePath: ' C:\\Fixture\\private.exe ' },
        { id: 'duplicate', label: 'second', kind: 'ons', executablePath: 'D:\\Fixture\\other.exe' },
      ],
    }
    storedSettings = createSettingsSeed(invalidTools)
    saveManager.__resetSettingsSaveStateForTest()

    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    memoryApi.sqliteSaveSettings.mockClear()
    memoryApi.sqliteGetSettings.mockClear()
    const rawLoadedCache = await saveManager.loadSettings()

    expect(vm.settings.game.launchTools).toEqual(invalidTools)
    const snapshotError = captureError(() => vm.buildCleanSettingsSnapshot())
    expect(snapshotError).toBeInstanceOf(Error)
    expect(errorCode(snapshotError)).toBe('INVALID_GAME_LAUNCH_TOOLS')
    expect((snapshotError as Error).message).toBe('INVALID_GAME_LAUNCH_TOOLS')
    expect((snapshotError as Error).message).not.toContain('Fixture')

    expect(await vm.autoSave()).toBe(false)
    expect(vm.isAutoSaving).toBe(false)
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()
    expect(wrapper.emitted('settings-saved')).toBeUndefined()
    expect(await saveManager.loadSettings()).toEqual(rawLoadedCache)

    await setLaunchTools(vm, registryWith('corrected profile'))
    expect(await vm.autoSave()).toBe(true)
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect((gameOf(record(memoryApi.sqliteSaveSettings.mock.calls[0][0])).launchTools as GameLaunchToolsV1)
      .profiles[0].label).toBe('corrected profile')
    expect(wrapper.emitted('settings-saved')).toHaveLength(1)
  })

  it('rejects a game launchTools accessor without evaluating the getter', async () => {
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    const originalValue = vm.settings.game.launchTools
    let getterCalls = 0

    vm.isInitializing = true
    Object.defineProperty(vm.settings.game, 'launchTools', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return originalValue
      },
    })

    const error = captureError(() => vm.buildCleanSettingsSnapshot())
    expect(errorCode(error)).toBe('INVALID_GAME_LAUNCH_TOOLS')
    expect(getterCalls).toBe(0)

    Object.defineProperty(vm.settings.game, 'launchTools', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: originalValue,
    })
    await vm.$nextTick()
    vm.isInitializing = false
    expect(getterCalls).toBe(0)
  })

  it('keeps a loaded game launchTools accessor as an invalid marker without evaluating it', async () => {
    const loadedSettings = createSettingsSeed()
    const loadedGame = gameOf(loadedSettings)
    let getterCalls = 0
    Object.defineProperty(loadedGame, 'launchTools', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls++
        return registryWith()
      },
    })
    vi.spyOn(saveManager, 'loadSettingsResult').mockResolvedValue({
      ok: true,
      source: 'stored',
      settings: loadedSettings,
    })

    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    const marker = vm.settings.game.launchTools as PropertyDescriptor

    expect(getterCalls).toBe(0)
    expect(marker).toMatchObject({ configurable: true, enumerable: true })
    const error = captureError(() => vm.buildCleanSettingsSnapshot())
    expect(errorCode(error)).toBe('INVALID_GAME_LAUNCH_TOOLS')
    expect(getterCalls).toBe(0)
  })

  it('preserves the registry when resetting appearance, and clears it only after confirmed all-reset', async () => {
    storedSettings.appearance = { ...DEFAULT_APPEARANCE, density: 'compact' }
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    const originalTools = registryWith()

    vm.isInitializing = true
    const resetSettings = buildResetAppearanceSettings(vm.settings)
    const resetGame = record(resetSettings.game)
    const listPageSize = resetGame.listPageSize
    const localeEmulatorPath = resetGame.localeEmulatorPath
    if (
      (typeof listPageSize !== 'number' && typeof listPageSize !== 'string') ||
      typeof localeEmulatorPath !== 'string' ||
      !('launchTools' in resetGame)
    ) {
      throw new Error('Expected reset settings to retain a valid game projection')
    }
    vm.settings = {
      ...resetSettings,
      game: {
        listPageSize,
        localeEmulatorPath,
        launchTools: resetGame.launchTools,
      },
    }
    await vm.$nextTick()
    vm.isInitializing = false
    expect(vm.settings.game.launchTools).toEqual(originalTools)
    expect((gameOf(vm.buildCleanSettingsSnapshot()).launchTools as GameLaunchToolsV1)).toEqual(originalTools)

    memoryApi.sqliteSaveSettings.mockClear()
    expect(await vm.autoSave()).toBe(true)
    expect(memoryApi.sqlitePatchSettings).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
      { op: 'set', path: ['appearance', 'density'], value: DEFAULT_APPEARANCE.density },
    ]), undefined)
    expect(gameOf(storedSettings).launchTools).toEqual(originalTools)

    const confirm = vi.mocked(confirmService.confirm)
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    memoryApi.sqliteSaveSettings.mockClear()

    await vm.resetSettings()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(vm.settings.game.launchTools).toEqual(originalTools)
    expect(memoryApi.sqliteSaveSettings).not.toHaveBeenCalled()

    await vm.resetSettings()
    clearAutoSaveTimer(vm)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(vm.settings.game.launchTools).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(
      gameOf(record(memoryApi.sqliteSaveSettings.mock.calls[0][0])),
      'launchTools',
    )).toBe(false)
    expect(notify.success).toHaveBeenCalledTimes(1)
  })

  it('keeps existing reset failure feedback and restores the saving flag', async () => {
    const wrapper = await mountSettings()
    const vm = viewModel(wrapper)
    memoryApi.sqliteSaveSettings.mockClear()
    memoryApi.sqliteSaveSettings.mockResolvedValueOnce({ ok: false })

    await vm.resetSettings()
    clearAutoSaveTimer(vm)

    expect(memoryApi.sqliteSaveSettings).toHaveBeenCalledTimes(1)
    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.autoSaveSettings).toHaveBeenCalledWith(false)
    expect(vm.isAutoSaving).toBe(false)
    expect((gameOf(await saveManager.loadSettings()).launchTools as GameLaunchToolsV1).profiles[0].id)
      .toBe('krkr-primary')
  })
})
