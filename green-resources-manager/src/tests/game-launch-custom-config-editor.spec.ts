import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import GameLaunchConfigEditor from '../components/GameLaunchConfigEditor.vue'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import type { GameLaunchToolProfileCustomV3, GameLaunchToolsV3 } from '../types/gameLaunchTools.ts'
import i18n from '../locales'

type SaveResult = { ok: boolean; code?: string }
type SaveCallback = (game: Game, config: GameLaunchConfig | null) => Promise<SaveResult>
type EditorWrapper = VueWrapper<InstanceType<typeof GameLaunchConfigEditor>>
type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
}

const RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\root.bin'
const RESOLVED_FILE_PATH = 'C:\\resolved fixtures\\game folder\\root.bin'
const PRIVATE_TOOL_PATH = 'C:\\grm-owned-fixtures\\tools\\custom-runner.exe'
const wrappers: EditorWrapper[] = []
const deferredSettlers: Array<() => void> = []
const globalRestorers: Array<() => void> = []
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousLocale = i18n.global.locale.value

function createGame(overrides: Record<string, unknown> = {}): Game {
  return Game.fromJSON({
    id: 'custom-launch-editor-owned-fixture',
    resourceType: 'game',
    name: 'Owned game',
    resourcePath: RESOURCE_PATH,
    storageBinding: { fixtureVolume: 'owned-test-volume' },
    parentFolderId: 'owned-parent-fixture',
    tags: ['owned-fixture-tag'],
    playTime: 0,
    playCount: 0,
    visitedSessions: [],
    ...overrides,
  })
}

function customTools(lifecycle: 'self' | 'child' = 'self'): GameLaunchToolsV3 {
  const profile: GameLaunchToolProfileCustomV3 = {
    id: `custom-${lifecycle}`,
    label: lifecycle === 'self' ? 'Custom self launcher' : 'Custom child launcher',
    kind: 'custom',
    executablePath: PRIVATE_TOOL_PATH,
    customLaunch: {
      version: 1,
      lifecycle,
      argv: [
        { kind: 'arg', parts: [
          { kind: 'literal', value: '--root=' },
          { kind: 'token', token: 'resourceDirectory' },
        ] },
        { kind: 'extraArgs' },
      ],
    },
  }
  return { version: 3, profiles: [profile] }
}

function installElectronApi(api: Partial<NonNullable<Window['electronAPI']>>): void {
  const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previous?.enumerable ?? true,
    writable: true,
    value: api,
  })
  globalRestorers.push(() => {
    if (previous) Object.defineProperty(window, 'electronAPI', previous)
    else Reflect.deleteProperty(window, 'electronAPI')
  })
}

function createDeferred<T>(fallback: T): Deferred<T> {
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
  deferredSettlers.push(() => resolveOnce(fallback))
  return { promise, resolve: resolveOnce }
}

async function drainPromises(): Promise<void> {
  for (let pass = 0; pass < 3; pass += 1) {
    await flushPromises()
    await nextTick()
  }
}

function mountEditor(options: {
  game: Game | null
  visible?: boolean
  launchTools?: unknown
  saveConfig?: SaveCallback
}): EditorWrapper {
  const wrapper = mount(GameLaunchConfigEditor, {
    props: {
      game: options.game,
      visible: options.visible ?? true,
      launchTools: options.launchTools,
      saveConfig: options.saveConfig,
    },
    global: { plugins: [i18n] },
  })
  wrappers.push(wrapper)
  return wrapper
}

function action(wrapper: EditorWrapper, name: string) {
  return wrapper.get('[data-action="' + name + '"]')
}

function submitForm(wrapper: EditorWrapper) {
  return wrapper.get('[data-state="editing"]').trigger('submit')
}

async function openCustomToolEditor(wrapper: EditorWrapper, toolId = 'custom-self'): Promise<void> {
  await action(wrapper, 'start-edit').trigger('click')
  await action(wrapper, 'launch-mode').setValue('tool')
  await action(wrapper, 'tool-id').setValue(toolId)
}

function customResourceResolver(resolvedPath = RESOLVED_FILE_PATH) {
  return vi.fn(async () => ({
    success: true as const,
    status: 'AVAILABLE' as const,
    resolvedPath,
  }))
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'en'
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
})

afterEach(async () => {
  for (const settle of deferredSettlers.splice(0)) settle()
  for (const wrapper of wrappers.splice(0)) {
    if (wrapper.exists()) wrapper.unmount()
  }
  await drainPromises()
  for (const restore of globalRestorers.splice(0).reverse()) restore()
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  previousElectronApiDescriptor = undefined
  i18n.global.locale.value = previousLocale
  vi.restoreAllMocks()
})

describe('custom launch configuration editor', () => {
  it('previews a detached custom V3 plan from the resolved resource kind and saves a null entry without launching', async () => {
    const game = createGame()
    const resolveResourcePath = customResourceResolver()
    const getFileStats = vi.fn(async () => ({ success: true, isFile: true, isDirectory: false, size: 12 }))
    installElectronApi({ resolveResourcePath, getFileStats })
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game, launchTools: customTools(), saveConfig })

    await openCustomToolEditor(wrapper)
    expect(wrapper.get('[data-state="custom-self-only"]').text())
      .toContain('Only the selected root program is tracked. Child-process time is not included yet.')
    await action(wrapper, 'argument-add').trigger('click')
    await wrapper.get('[data-action="argument-input"]').setValue('--user-flag')
    await action(wrapper, 'custom-preview').trigger('click')
    await drainPromises()

    expect(resolveResourcePath).toHaveBeenCalledWith(
      expect.objectContaining({ fixtureVolume: 'owned-test-volume' }),
      RESOURCE_PATH,
      false,
    )
    expect(getFileStats).toHaveBeenCalledWith(RESOLVED_FILE_PATH)
    expect(wrapper.find('[data-state="custom-plan-preview"]').text()).toContain(PRIVATE_TOOL_PATH)
    expect(wrapper.find('[data-state="custom-plan-preview"]').text()).toContain('--root=C:\\resolved fixtures\\game folder')
    expect(wrapper.find('[data-state="custom-plan-preview"]').text()).toContain('--user-flag')
    expect(wrapper.get('[data-state="tool-entry-picker"]').text()).toContain('does not launch the program')
    expect(saveConfig).not.toHaveBeenCalled()

    await submitForm(wrapper)
    await drainPromises()
    expect(saveConfig).toHaveBeenCalledWith(game, {
      version: 3,
      mode: 'tool',
      toolId: 'custom-self',
      entry: null,
      extraArgs: ['--user-flag'],
      workingDirectory: { mode: 'resource' },
    })
  })

  it('shows localized child lifecycle guidance for the saved child profile and preserves tool mode on save', async () => {
    const game = createGame()
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game, launchTools: customTools('child'), saveConfig })

    await openCustomToolEditor(wrapper, 'custom-child')
    const localizedHints = [
      ['zh-CN', '尝试自动关联启动的游戏进程；无法确定时可手动选择。确认后开始计时。'],
      ['zh-TW', '嘗試自動關聯啟動的遊戲程序；無法確定時可手動選擇。確認後開始計時。'],
      ['en', 'The app will try to associate a launched game process automatically. If it cannot determine which process to use, you can choose one manually. Timing starts after you confirm.'],
      ['ja', '起動したゲームのプロセスを自動で関連付けます。特定できない場合は手動で選択できます。確認後に計測を開始します。'],
    ] as const

    for (const [locale, hint] of localizedHints) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.find('[data-state="custom-self-only"]').exists()).toBe(false)
      expect(wrapper.get('[data-state="custom-child-tracking"]').text()).toContain(hint)
    }

    expect((wrapper.get('[data-action="launch-mode"]').element as HTMLSelectElement).value).toBe('tool')
    await submitForm(wrapper)
    await drainPromises()

    expect(saveConfig).toHaveBeenCalledWith(game, {
      version: 3,
      mode: 'tool',
      toolId: 'custom-child',
      entry: null,
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    })
  })

  it('stores a custom entry relative to the resolved directory itself when the resource is a directory', async () => {
    const resourceDirectory = 'C:\\resolved fixtures\\game folder'
    const resolveResourcePath = customResourceResolver(resourceDirectory)
    const getFileStats = vi.fn(async () => ({ success: true, isFile: false, isDirectory: true, size: 0 }))
    const selectFileWithExtensions = vi.fn(async () => resourceDirectory + '\\sub\\boot.dat')
    installElectronApi({ resolveResourcePath, getFileStats, selectFileWithExtensions })
    const game = createGame({ resourcePath: RESOURCE_PATH })
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game, launchTools: customTools(), saveConfig })

    await openCustomToolEditor(wrapper)
    await action(wrapper, 'entry-file').trigger('click')
    await drainPromises()
    expect(selectFileWithExtensions).toHaveBeenCalledWith(
      [{ name: 'All files', extensions: ['*'] }],
      null,
      'Choose entry file',
    )
    expect(wrapper.get('[data-state="entry-preview"]').text()).toContain('sub\\boot.dat')
    await submitForm(wrapper)
    await drainPromises()

    expect(saveConfig).toHaveBeenCalledWith(game, {
      version: 3,
      mode: 'tool',
      toolId: 'custom-self',
      entry: {
        kind: 'file',
        location: { base: 'resource-directory', relativePath: 'sub\\boot.dat' },
      },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    })
  })

  it('stores a custom entry on another volume as an explicit absolute path', async () => {
    const resolveResourcePath = customResourceResolver()
    const getFileStats = vi.fn(async () => ({ success: true, isFile: true, isDirectory: false, size: 12 }))
    const selectFileWithExtensions = vi.fn(async () => 'D:\\outside\\boot.dat')
    installElectronApi({ resolveResourcePath, getFileStats, selectFileWithExtensions })
    const game = createGame()
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game, launchTools: customTools(), saveConfig })

    await openCustomToolEditor(wrapper)
    await action(wrapper, 'entry-file').trigger('click')
    await drainPromises()
    expect(wrapper.text()).not.toContain('same volume')
    await submitForm(wrapper)
    await drainPromises()

    expect(saveConfig).toHaveBeenCalledWith(game, {
      version: 3,
      mode: 'tool',
      toolId: 'custom-self',
      entry: { kind: 'file', location: { base: 'absolute', path: 'D:\\outside\\boot.dat' } },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    })
  })

  it('ignores a preview result when the game owner changes during resource resolution', async () => {
    const pendingResolution = createDeferred({
      success: true as const,
      status: 'AVAILABLE' as const,
      resolvedPath: RESOLVED_FILE_PATH,
    })
    const resolveResourcePath = vi.fn(() => pendingResolution.promise)
    const getFileStats = vi.fn(async () => ({ success: true, isFile: true, isDirectory: false, size: 12 }))
    installElectronApi({ resolveResourcePath, getFileStats })
    const gameA = createGame({ id: 'preview-owner-a' })
    const gameB = createGame({ id: 'preview-owner-b' })
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game: gameA, launchTools: customTools(), saveConfig })

    await openCustomToolEditor(wrapper)
    await action(wrapper, 'custom-preview').trigger('click')
    await flushPromises()
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ game: gameB })
    pendingResolution.resolve({ success: true, status: 'AVAILABLE', resolvedPath: RESOLVED_FILE_PATH })
    await drainPromises()

    expect(getFileStats).not.toHaveBeenCalled()
    expect(wrapper.find('[data-state="custom-plan-preview"]').exists()).toBe(false)
    expect(wrapper.find('[data-state="custom-preview-error"]').exists()).toBe(false)
    expect(saveConfig).not.toHaveBeenCalled()
  })

  it('ignores a preview result when the draft changes during file statistics lookup', async () => {
    const pendingStats = createDeferred({ success: true, isFile: true, isDirectory: false, size: 12 })
    const resolveResourcePath = customResourceResolver()
    const getFileStats = vi.fn(() => pendingStats.promise)
    installElectronApi({ resolveResourcePath, getFileStats })
    const game = createGame()
    const saveConfig = vi.fn(async () => ({ ok: true }))
    const wrapper = mountEditor({ game, launchTools: customTools(), saveConfig })

    await openCustomToolEditor(wrapper)
    await action(wrapper, 'custom-preview').trigger('click')
    await flushPromises()
    expect(getFileStats).toHaveBeenCalledWith(RESOLVED_FILE_PATH)
    await action(wrapper, 'argument-add').trigger('click')
    pendingStats.resolve({ success: true, isFile: true, isDirectory: false, size: 12 })
    await drainPromises()

    expect(wrapper.find('[data-state="custom-plan-preview"]').exists()).toBe(false)
    expect(wrapper.find('[data-state="custom-preview-error"]').exists()).toBe(false)
    expect(saveConfig).not.toHaveBeenCalled()
  })
})
