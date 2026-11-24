import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h, type Plugin } from 'vue'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import GameLaunchToolsSettings from '../components/settings/GameLaunchToolsSettings.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import appearanceManager from '../composables/useAppearance'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService'
import saveManager from '../utils/SaveManager'
import { DEFAULT_APPEARANCE, syncLegacyProjection } from '../models/appearance'
import * as gameLaunchToolsUtils from '../utils/gameLaunchTools'
import { buildCustomGameLaunchPlan } from '../utils/customGameLaunchPlan'
import type {
  CustomGameLaunchV1,
  GameLaunchToolProfile,
  GameLaunchTools,
} from '../types/gameLaunchTools'

type SaveCallback = (registry: unknown) => Promise<boolean | { ok: boolean; reason?: string; code?: string }>

const wrappers: VueWrapper[] = []
const settingsWrappers: VueWrapper[] = []
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousSettingsElectronApiDescriptor: PropertyDescriptor | undefined
let previousComponentLocale = getCurrentLanguage()
let previousSettingsLocale = getCurrentLanguage()
let storedSettings: Record<string, unknown>
let settleSettingsWrite: (() => void) | null = null
let settingsMemoryApi: {
  sqliteSaveSettings: ReturnType<typeof vi.fn>
  sqlitePatchSettings: ReturnType<typeof vi.fn>
  sqliteGetSettings: ReturnType<typeof vi.fn>
  themePackagesList: ReturnType<typeof vi.fn>
  getAppVersion: ReturnType<typeof vi.fn>
  selectExecutableFile: ReturnType<typeof vi.fn>
  readJsonFile: ReturnType<typeof vi.fn>
}

type SettingsVm = {
  settings: Record<string, any>
  selectCategory(categoryId: string): void
  saveGameLaunchTools(candidate: unknown, options?: { replaceInvalidRegistry?: boolean }): Promise<{ ok: boolean; reason?: string }>
  $nextTick(): Promise<void>
}

function mountTools(registry: unknown, onSave: SaveCallback): VueWrapper {
  const wrapper = mount(GameLaunchToolsSettings, {
    props: { registry, onSave },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

function find<T extends HTMLElement>(selector: string): T {
  const element = document.body.querySelector<T>(selector)
  if (!element) throw new Error('Expected element: ' + selector)
  return element
}

async function click(testId: string): Promise<void> {
  find<HTMLButtonElement>('[data-testid="' + testId + '"]').click()
  await flushPromises()
}

async function setInput(testId: string, value: string): Promise<void> {
  const input = find<HTMLInputElement>('[data-testid="' + testId + '"]')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function setSelect(testId: string, value: string): Promise<void> {
  const select = find<HTMLSelectElement>('[data-testid="' + testId + '"]')
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

function customLaunch(literal = '--open='): CustomGameLaunchV1 {
  return {
    version: 1,
    lifecycle: 'self',
    argv: [
      { kind: 'arg', parts: [{ kind: 'literal', value: literal }, { kind: 'token', token: 'entryFile' }] },
      { kind: 'extraArgs' },
    ],
  }
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function applySettingsPatch(
  settings: Record<string, unknown>,
  operations: Array<{ op: string; path: string[]; value?: unknown }>,
): Record<string, unknown> {
  const next = cloneValue(settings) as Record<string, any>
  for (const operation of operations) {
    let cursor = next
    for (const segment of operation.path.slice(0, -1)) {
      if (!cursor[segment] || typeof cursor[segment] !== 'object' || Array.isArray(cursor[segment])) cursor[segment] = {}
      cursor = cursor[segment]
    }
    const leaf = operation.path[operation.path.length - 1]
    if (operation.op === 'delete') delete cursor[leaf]
    else cursor[leaf] = cloneValue(operation.value)
  }
  return next
}

function createSettingsSeed(launchTools: unknown): Record<string, unknown> {
  return syncLegacyProjection({
    theme: 'auto',
    backgroundImagePath: '',
    appearance: cloneValue(DEFAULT_APPEARANCE),
    autoStart: false,
    minimizeToTray: true,
    customAppTitle: '保留的设置标题',
    saveDataLocation: 'default',
    screenshotLocation: 'default',
    image: {
      listPageSize: '32', jpegQuality: 87, thumbnailSize: 240, cacheSize: 60,
      enableThumbnails: false, preloadCount: 4, hardwareAcceleration: false,
      renderQuality: 'medium', detailPageSize: '64',
    },
    video: { listPageSize: '26' },
    audio: { listPageSize: '28' },
    game: { listPageSize: '34', localeEmulatorPath: 'C:\\本地工具\\LEProc.exe', launchTools },
    novel: {
      listPageSize: '38', defaultOpenMode: 'external',
      readerSettings: {
        fontSize: 19, lineHeight: 1.8, fontFamily: 'Fixture Serif',
        backgroundColor: '#f8f5ee', textColor: '#252525', wordsPerPage: 420, showProgress: false,
      },
    },
    recommendations: { enabled: false },
    workspaceLayoutSettingsV1: { 'settings:fixture': { leftOpen: false, rightOpen: true } },
  })
}

const WorkspaceShellSlots = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  setup(_props, { slots }) {
    return () => h('div', { class: 'settings-workspace-test-shell' }, slots.main?.() ?? [])
  },
})

const pageConfigFiles = new Set([
  'pageOrder.json',
  'singleImagePage.json',
  'websitePage.json',
  'ImagePage.json',
  'softwarePage.json',
  'GamePage.json',
  'videoPage.json',
  'animePage.json',
  'novelPage.json',
  'audioPage.json',
  'otherPage.json',
])

async function readOwnedPageConfig(filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const prefix = 'configs/pages/'
  const fileName = filePath.startsWith(prefix) ? filePath.slice(prefix.length) : ''
  if (!pageConfigFiles.has(fileName)) return { success: false, error: 'Path is outside the controlled page-config fixture' }
  try {
    const fileUrl = new URL('../../configs/pages/' + fileName, import.meta.url)
    const data = JSON.parse(await readFile(fileURLToPath(fileUrl), 'utf8')) as unknown
    return { success: true, data }
  } catch {
    return { success: false, error: 'Controlled page-config fixture could not be read' }
  }
}

const legacyV1: GameLaunchToolProfile = {
  id: 'legacy-krkr',
  label: '旧 KRKR',
  kind: 'krkr',
  executablePath: 'C:\\owned\\krkr.exe',
}

beforeEach(() => {
  previousComponentLocale = getCurrentLanguage()
  setLanguage('zh-CN')
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  vi.spyOn(confirmService, 'confirm').mockResolvedValue(false)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  previousElectronApiDescriptor = undefined
  setLanguage(previousComponentLocale)
})

describe('custom launcher templates in GameLaunchToolsSettings', () => {
  it('saves one movable extra-args slot and token parts as one literal argv row in a mixed V3 registry', async () => {
    const onSave = vi.fn<SaveCallback>(async () => true)
    const source = {
      version: 1,
      profiles: [
        { ...legacyV1 },
        { id: 'legacy-custom', label: '旧自定义', kind: 'custom', executablePath: 'D:\\owned\\old.exe' },
      ],
    }
    mountTools(source, onSave)

    await click('launch-tools-add')
    await setInput('launch-tool-name', '自定义工具')
    await setInput('launch-tool-path', 'E:\\owned\\runner.exe')
    await click('custom-template-add-argument')
    await setInput('custom-template-literal-1-0', '--entry=')
    await click('custom-template-token-resourceFile-1')
    await setInput('custom-template-literal-1-2', '.dat')
    await click('custom-template-move-down-0')
    expect(find('[data-template-kind="extraArgs"]').getAttribute('data-template-index')).toBe('1')
    const lifecycleSelect = find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]')
    expect(lifecycleSelect.value).toBe('self')
    expect(Array.from(lifecycleSelect.options, (option) => option.textContent?.trim()))
      .toEqual(['自身进程', '启动的游戏进程'])
    expect(find('[data-state="custom-lifecycle-self-description"]').textContent)
      .toContain('只跟踪自定义启动器自身进程')

    await click('launch-tool-save')
    expect(onSave).toHaveBeenCalledTimes(1)
    const candidate = onSave.mock.calls[0]?.[0] as GameLaunchTools
    expect(candidate).toMatchObject({
      version: 3,
      profiles: [
        legacyV1,
        { id: 'legacy-custom', label: '旧自定义', kind: 'custom', executablePath: 'D:\\owned\\old.exe' },
        {
          id: expect.any(String),
          label: '自定义工具',
          kind: 'custom',
          executablePath: 'E:\\owned\\runner.exe',
          customLaunch: {
            version: 1,
            lifecycle: 'self',
            argv: [
              {
                kind: 'arg',
                parts: [
                  { kind: 'literal', value: '--entry=' },
                  { kind: 'token', token: 'resourceFile' },
                  { kind: 'literal', value: '.dat' },
                ],
              },
              { kind: 'extraArgs' },
            ],
          },
        },
      ],
    })
    expect(source).toEqual({
      version: 1,
      profiles: [
        legacyV1,
        { id: 'legacy-custom', label: '旧自定义', kind: 'custom', executablePath: 'D:\\owned\\old.exe' },
      ],
    })
  })

  it('keeps child lifecycle drafts detached on cancel and preserves them across failed saves and reopen', async () => {
    const original = customLaunch('--open=')
    const customProfile = {
      id: 'custom-main',
      label: '自定义启动器',
      kind: 'custom',
      executablePath: 'D:\\owned\\runner.exe',
      customLaunch: original,
    }
    const source = {
      version: 3,
      profiles: [
        { ...legacyV1 },
        customProfile,
      ],
    }
    const onSave = vi.fn<SaveCallback>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('synthetic save rejection'))
      .mockResolvedValueOnce(true)
    const wrapper = mountTools(source, onSave)

    await click('launch-tools-edit-custom-main')
    expect(find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]').value).toBe('self')
    await setSelect('custom-launch-lifecycle', 'child')
    expect(find('[data-state="custom-lifecycle-child-description"]').textContent)
      .toContain('无法确定时可手动选择')
    expect(find('[data-state="custom-lifecycle-child-description"]').textContent)
      .toContain('确认后开始计时')
    await setInput('custom-template-literal-0-0', '--cancelled=')
    await click('launch-tool-cancel')
    expect(onSave).not.toHaveBeenCalled()
    expect(customProfile.customLaunch).toEqual(original)

    await click('launch-tools-edit-custom-main')
    expect(find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]').value).toBe('self')
    await setSelect('custom-launch-lifecycle', 'child')
    await setInput('custom-template-literal-0-0', '--saved=')
    await click('launch-tool-save')
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(find('[role="dialog"]').textContent).toContain('保存失败')
    expect(find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]').value).toBe('child')
    expect(find<HTMLInputElement>('[data-testid="custom-template-literal-0-0"]').value).toBe('--saved=')
    expect(customProfile.customLaunch).toEqual(original)

    await click('launch-tool-save')
    expect(onSave).toHaveBeenCalledTimes(2)
    expect(find('[role="dialog"]').textContent).toContain('保存失败')
    expect(find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]').value).toBe('child')
    expect(find<HTMLInputElement>('[data-testid="custom-template-literal-0-0"]').value).toBe('--saved=')
    expect(customProfile.customLaunch).toEqual(original)

    await click('launch-tool-save')
    expect(onSave).toHaveBeenCalledTimes(3)
    const candidate = onSave.mock.calls[2]?.[0] as GameLaunchTools
    expect(candidate.version).toBe(3)
    if (candidate.version !== 3) throw new Error('Expected V3 registry')
    expect(candidate.profiles[0]).toEqual(legacyV1)
    expect(candidate.profiles[1]).toMatchObject({
      id: 'custom-main',
      kind: 'custom',
      customLaunch: {
        version: 1,
        lifecycle: 'child',
        argv: [
          { kind: 'arg', parts: [{ kind: 'literal', value: '--saved=' }, { kind: 'token', token: 'entryFile' }] },
          { kind: 'extraArgs' },
        ],
      },
    })
    expect(customProfile.customLaunch).toEqual(original)

    await wrapper.setProps({ registry: candidate })
    await flushPromises()
    expect(find('[data-profile-id="custom-main"]').textContent).toContain('自定义启动器（游戏进程）')
    await click('launch-tools-edit-custom-main')
    expect(find<HTMLSelectElement>('[data-testid="custom-launch-lifecycle"]').value).toBe('child')
    await click('launch-tool-cancel')
  })

  it('upgrades only the explicitly edited legacy custom profile and keeps a V3 registry when a V2 profile changes', async () => {
    const legacyCustom = {
      id: 'legacy-custom',
      label: '旧自定义',
      kind: 'custom',
      executablePath: 'D:\\owned\\old.exe',
    }
    const v1Save = vi.fn<SaveCallback>(async () => true)
    mountTools({ version: 1, profiles: [{ ...legacyV1 }, legacyCustom] }, v1Save)
    await click('launch-tools-edit-legacy-custom')
    await click('custom-template-add-argument')
    await setInput('custom-template-literal-1-0', '--resource=')
    await click('custom-template-token-resourceDirectory-1')
    await click('launch-tool-save')

    const upgraded = v1Save.mock.calls[0]?.[0] as GameLaunchTools
    expect(upgraded.version).toBe(3)
    if (upgraded.version !== 3) throw new Error('Expected V3 registry')
    expect(upgraded.profiles[0]).toEqual(legacyV1)
    expect(upgraded.profiles[1]).toMatchObject({
      id: 'legacy-custom',
      kind: 'custom',
      customLaunch: {
        version: 1,
        lifecycle: 'self',
        argv: [
          { kind: 'extraArgs' },
          { kind: 'arg', parts: [
            { kind: 'literal', value: '--resource=' },
            { kind: 'token', token: 'resourceDirectory' },
            { kind: 'literal', value: '' },
          ] },
        ],
      },
    })

    const upgradedCustom = upgraded.profiles[1]
    if (!upgradedCustom || upgradedCustom.kind !== 'custom' || !('customLaunch' in upgradedCustom)) {
      throw new Error('Expected the selected custom profile to have a V3 template')
    }
    const plan = buildCustomGameLaunchPlan({
      profile: upgradedCustom,
      config: {
        version: 3,
        mode: 'tool',
        toolId: 'legacy-custom',
        entry: null,
        extraArgs: ['--game-extra'],
        workingDirectory: { mode: 'resource' },
      },
      resolvedResourcePath: 'C:\\resource-fixtures\\game',
      resourceKind: 'directory',
    })
    expect(plan).toMatchObject({
      ok: true,
      args: ['--game-extra', '--resource=C:\\resource-fixtures\\game'],
    })

    const originalTemplate = { ...customLaunch('--entry='), lifecycle: 'child' as const }
    const retainedCustom = {
      id: 'retained-custom',
      label: '已保存自定义',
      kind: 'custom',
      executablePath: 'E:\\owned\\custom.exe',
      customLaunch: originalTemplate,
    }
    const engineV1 = {
      id: 'engine-v1',
      label: 'ONS',
      kind: 'ons',
      executablePath: 'D:\\owned\\ons.exe',
    }
    const engineV2 = {
      id: 'engine-v2',
      label: 'KRKR',
      kind: 'krkr',
      executablePath: 'C:\\owned\\krkr.exe',
      adapterId: 'krkrz-1.4.0r2',
    }
    const v3Save = vi.fn<SaveCallback>(async () => true)
    mountTools({ version: 3, profiles: [retainedCustom, engineV1, engineV2] }, v3Save)
    await click('launch-tools-edit-engine-v2')
    await setInput('launch-tool-name', 'KRKR 改名')
    await click('launch-tool-save')

    const v3Candidate = v3Save.mock.calls[0]?.[0] as GameLaunchTools
    expect(v3Candidate.version).toBe(3)
    if (v3Candidate.version !== 3) throw new Error('Expected V3 registry to remain V3')
    expect(v3Candidate.profiles[0]).toEqual(retainedCustom)
    expect(v3Candidate.profiles[1]).toEqual(engineV1)
    expect(v3Candidate.profiles[2]).toEqual({ ...engineV2, label: 'KRKR 改名' })
    expect(retainedCustom.customLaunch).toEqual(originalTemplate)
  })
})

describe('SettingsView launch-tools V3 acknowledgement copies', () => {
  beforeEach(() => {
    previousSettingsLocale = getCurrentLanguage()
    setLanguage('zh-CN')
    storedSettings = createSettingsSeed({ version: 1, profiles: [{ ...legacyV1 }] })
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()

    previousSettingsElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const sqliteSaveSettings = vi.fn(async (settings: Record<string, unknown>) => {
      storedSettings = cloneValue(settings)
      return { ok: true }
    })
    const sqlitePatchSettings = vi.fn(async (
      operations: Array<{ op: string; path: string[]; value?: unknown }>,
      initialSettings?: Record<string, unknown>,
    ) => {
      const current = Object.keys(storedSettings).length > 0 ? storedSettings : initialSettings ?? {}
      storedSettings = applySettingsPatch(current, operations)
      return { ok: true, settings: cloneValue(storedSettings) }
    })
    settingsMemoryApi = {
      sqliteSaveSettings,
      sqlitePatchSettings,
      sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: cloneValue(storedSettings) })),
      themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
      getAppVersion: vi.fn().mockResolvedValue('fixture-version'),
      selectExecutableFile: vi.fn().mockResolvedValue(null),
      readJsonFile: vi.fn((filePath: string) => readOwnedPageConfig(filePath)),
    }
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: settingsMemoryApi,
    })

    vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    vi.mocked(confirmService.confirm).mockResolvedValue(true)
    vi.spyOn(notify, 'success').mockImplementation(() => undefined)
    vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    vi.spyOn(notify, 'autoSaveSettings').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    settleSettingsWrite?.()
    settleSettingsWrite = null
    for (const wrapper of settingsWrappers.splice(0)) wrapper.unmount()
    await saveManager.settingsSaveTail
    await flushPromises()
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()
    vi.restoreAllMocks()
    if (previousSettingsElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousSettingsElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    previousSettingsElectronApiDescriptor = undefined
    setLanguage(previousSettingsLocale)
  })

  async function mountSettingsForSave(): Promise<{ wrapper: VueWrapper; vm: SettingsVm }> {
    const { default: SettingsView } = await import('../pages/SettingsView.vue')
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'custom-launch-settings-copy', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(SettingsView, {
      global: {
        plugins: [router, i18n as unknown as Plugin],
        stubs: {
          AdaptiveWorkspaceShell: WorkspaceShellSlots,
          GeneralSettings: true,
          GameSettings: true,
        },
      },
    })
    settingsWrappers.push(wrapper)
    await flushPromises()
    await wrapper.vm.$nextTick()
    await flushPromises()
    await saveManager.settingsSaveTail
    const vm = wrapper.vm as unknown as SettingsVm
    vm.selectCategory('games')
    await vm.$nextTick()
    await flushPromises()
    settingsMemoryApi.sqlitePatchSettings.mockClear()
    return { wrapper, vm }
  }

  it('deep-copies custom templates before persistence and again after the SaveManager ACK', async () => {
    const { vm } = await mountSettingsForSave()
    const candidate: GameLaunchTools = {
      version: 3,
      profiles: [{
        id: 'custom-ack',
        label: 'Custom ACK',
        kind: 'custom',
        executablePath: 'C:\\owned\\custom.exe',
        customLaunch: customLaunch('--before='),
      }],
    }
    const expected = cloneValue(candidate)
    let resolveWrite!: (result: { ok: boolean }) => void
    const writeResult = new Promise<{ ok: boolean }>((resolve) => { resolveWrite = resolve })
    settleSettingsWrite = () => resolveWrite({ ok: false })
    const settingsBeforeWrite = cloneValue(storedSettings)
    let persistedAttempt: Record<string, unknown> | null = null
    settingsMemoryApi.sqlitePatchSettings.mockImplementationOnce(async (operations: Array<{ op: string; path: string[]; value?: unknown }>) => {
      persistedAttempt = applySettingsPatch(settingsBeforeWrite, cloneValue(operations))
      const outcome = await writeResult
      if (!outcome.ok) return outcome
      storedSettings = cloneValue(persistedAttempt)
      return { ok: true, settings: cloneValue(storedSettings) }
    })
    const cloneSpy = vi.spyOn(gameLaunchToolsUtils, 'cloneGameLaunchTools')
    const save = vm.saveGameLaunchTools(candidate)
    await flushPromises()
    expect(settingsMemoryApi.sqlitePatchSettings).toHaveBeenCalledTimes(1)

    if (candidate.version !== 3) throw new Error('Expected a V3 candidate')
    const candidateProfile = candidate.profiles[0]
    if (!candidateProfile || !('customLaunch' in candidateProfile)) {
      throw new Error('Expected a custom V3 candidate profile')
    }
    candidateProfile.customLaunch.argv[0] = {
      kind: 'arg',
      parts: [{ kind: 'literal', value: '--caller-mutated=' }],
    }
    resolveWrite({ ok: true })
    settleSettingsWrite = null
    await save
    await saveManager.settingsSaveTail

    expect(cloneSpy).toHaveBeenCalledTimes(2)
    const copyResults = cloneSpy.mock.results.map((result) => (
      result.value as ReturnType<typeof gameLaunchToolsUtils.cloneGameLaunchTools>
    ))
    const beforeAck = copyResults[0]
    const afterAck = copyResults[1]
    if (!beforeAck?.ok || beforeAck.value?.version !== 3 ||
        !afterAck?.ok || afterAck.value?.version !== 3) {
      throw new Error('Expected both launch-tools clone results to contain V3 registries')
    }
    const beforeProfile = beforeAck.value.profiles[0]
    const afterProfile = afterAck.value.profiles[0]
    if (!beforeProfile || !afterProfile || !('customLaunch' in beforeProfile) || !('customLaunch' in afterProfile)) {
      throw new Error('Expected custom V3 profiles in both detached copies')
    }
    expect(beforeProfile.customLaunch.argv).not.toBe(afterProfile.customLaunch.argv)
    expect(afterProfile.customLaunch).toEqual(expected.profiles[0] && 'customLaunch' in expected.profiles[0]
      ? expected.profiles[0].customLaunch
      : null)
    const committed = vm.settings.game.launchTools as GameLaunchTools
    expect(committed).toEqual(expected)
    expect(committed.version).toBe(3)
    if (committed.version !== 3) throw new Error('Expected committed V3 registry')
    expect(committed.profiles[0]).toMatchObject(expected.profiles[0])
    expect(committed.profiles[0] && 'customLaunch' in committed.profiles[0]
      ? committed.profiles[0].customLaunch.argv
      : null).toBe(afterProfile.customLaunch.argv)
    const persisted = storedSettings
    expect(persistedAttempt).toEqual(storedSettings)
    expect((persisted.game as Record<string, unknown>).launchTools).toEqual(expected)
    const submittedOperations = settingsMemoryApi.sqlitePatchSettings.mock.calls[0]?.[0] as Array<{
      op: string
      path: string[]
      value?: unknown
    }>
    const submittedProfiles = submittedOperations.find(operation =>
      operation.path.join('.') === 'game.launchTools.profiles',
    )
    expect(submittedProfiles).toBeDefined()
    expect(submittedProfiles?.value).toEqual(expected.profiles)
    expect(candidateProfile.customLaunch.argv[0])
      .toMatchObject({ kind: 'arg', parts: [{ kind: 'literal', value: '--caller-mutated=' }] })
  })
})
