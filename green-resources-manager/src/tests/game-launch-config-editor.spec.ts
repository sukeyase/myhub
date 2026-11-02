import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import GameLaunchConfigEditor from '../components/GameLaunchConfigEditor.vue'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import i18n from '../locales'

type SaveResult = { ok: boolean; code?: string }
type SaveCallback = (
	game: Game,
	config: GameLaunchConfig | null,
) => Promise<SaveResult>
type EditorWrapper = VueWrapper<InstanceType<typeof GameLaunchConfigEditor>>
type Deferred<T> = {
	promise: Promise<T>
	resolve(value: T | PromiseLike<T>): void
	reject(reason?: unknown): void
	settle(): void
}

const RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\entry.exe'
const PRIVATE_TOOL_PATH = 'C:\\grm-owned-fixtures\\tools\\launcher.exe'
const wrappers: EditorWrapper[] = []
const deferredSettlers: Array<() => void> = []
const globalRestorers: Array<() => void> = []
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value

function createGame(overrides: Record<string, unknown> = {}): Game {
	return Game.fromJSON({
		id: 'game-launch-config-editor-owned-fixture',
		resourceType: 'game',
		name: 'Owned game',
		resourcePath: RESOURCE_PATH,
		storageBinding: { fixtureVolume: 'owned-test-volume' },
		parentFolderId: 'owned-parent-fixture',
		tags: ['owned-fixture-tag'],
		playTime: 37,
		playCount: 6,
		visitedSessions: ['2026-05-06T07:08:09.000Z'],
		...overrides,
	})
}

function directConfig(): GameLaunchConfig {
	return {
		version: 1,
		mode: 'direct',
		extraArgs: [],
		workingDirectory: { mode: 'resource' },
	}
}

function toolConfig(toolId: string): GameLaunchConfig {
	return {
		version: 1,
		mode: 'tool',
		toolId,
		extraArgs: [],
		workingDirectory: { mode: 'resource' },
	}
}

function toolConfigV2(toolId: string, entry: { kind: 'directory' | 'xp3'; relativePath: string }): GameLaunchConfig {
	return {
		version: 2,
		mode: 'tool',
		toolId,
		entry,
		extraArgs: [],
		workingDirectory: { mode: 'resource' },
	}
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

function cloneConfig(config: GameLaunchConfig): GameLaunchConfig {
	return JSON.parse(JSON.stringify(config)) as GameLaunchConfig
}

function createDeferred<T>(fallback: T): Deferred<T> {
	let resolvePromise!: (value: T | PromiseLike<T>) => void
	let rejectPromise!: (reason?: unknown) => void
	let settled = false
	const promise = new Promise<T>((resolve, reject) => {
		resolvePromise = resolve
		rejectPromise = reject
	})
	const deferred: Deferred<T> = {
		promise,
		resolve(value) {
			if (settled) return
			settled = true
			resolvePromise(value)
		},
		reject(reason) {
			if (settled) return
			settled = true
			rejectPromise(reason)
		},
		settle() {
			if (settled) return
			settled = true
			resolvePromise(fallback)
		},
	}
	deferredSettlers.push(() => deferred.settle())
	return deferred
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

function indexedAction(wrapper: EditorWrapper, name: string, index: number) {
	return wrapper.get(
		'[data-action="' + name + '"][data-index="' + index + '"]',
	)
}

function inputValue(element: Element): string {
	return (element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value
}

beforeEach(() => {
	previousLocale = i18n.global.locale.value
	i18n.global.locale.value = 'en'
})

afterEach(async () => {
	for (const wrapper of wrappers.splice(0)) {
		if (wrapper.exists()) wrapper.unmount()
	}
	for (const settle of deferredSettlers.splice(0)) settle()
	for (const restore of globalRestorers.splice(0).reverse()) restore()
	await drainPromises()
	i18n.global.locale.value = previousLocale
	vi.restoreAllMocks()
})

describe('GameLaunchConfigEditor', () => {
	it('keeps an unset config untouched until explicit editing and preserves literal argument rows', async () => {
		const game = createGame()
		const captured: Array<GameLaunchConfig | null> = []
		const saveConfig = vi.fn(async (_game: Game, config: GameLaunchConfig | null) => {
			const snapshot = config === null ? null : cloneConfig(config)
			captured.push(snapshot)
			if (config?.mode === 'direct') config.extraArgs[0] = 'changed by callback'
			return { ok: false, code: 'SAVE_REJECTED' }
		})
		const originalTags = [...game.tags.value]
		const originalStorageBinding = game.storageBinding.value
		const wrapper = mountEditor({ game, saveConfig })

		expect(wrapper.find('[data-state="unconfigured"]').exists()).toBe(true)
		expect(wrapper.find('[data-action="launch-mode"]').exists()).toBe(false)
		expect(wrapper.get('[data-field="resource-path"]').text()).toBe(RESOURCE_PATH)

		await action(wrapper, 'start-edit').trigger('click')
		expect(inputValue(action(wrapper, 'launch-mode').element)).toBe('direct')
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })

		await action(wrapper, 'argument-add').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		const argumentInputs = wrapper.findAll('[data-action="argument-input"]')
		await argumentInputs[0].setValue('  --title=\"two words\"  ')
		await argumentInputs[1].setValue('')
		await argumentInputs[2].setValue('C:\\owned fixtures\\literal path')
		await indexedAction(wrapper, 'argument-move-up', 2).trigger('click')
		await action(wrapper, 'working-directory-mode').setValue('custom')
		await action(wrapper, 'working-directory-path').setValue('D:\\owned fixtures\\game folder')
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledTimes(1)
		expect(saveConfig).toHaveBeenCalledWith(game, expect.any(Object))
		expect(captured).toEqual([{
			version: 1,
			mode: 'direct',
			extraArgs: [
				'  --title=\"two words\"  ',
				'C:\\owned fixtures\\literal path',
				'',
			],
			workingDirectory: {
				mode: 'custom',
				path: 'D:\\owned fixtures\\game folder',
			},
		}])
		expect(inputValue(wrapper.findAll('[data-action="argument-input"]')[0].element))
			.toBe('  --title=\"two words\"  ')
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
		expect(game.tags.value).toEqual(originalTags)
		expect(game.storageBinding.value).toEqual(originalStorageBinding)
		expect(game.resourcePath.value).toBe(RESOURCE_PATH)
		expect(game.playTime.value).toBe(37)
		expect(game.playCount.value).toBe(6)
		expect(wrapper.find('[data-state="save-error"]').exists()).toBe(true)
	})

	it('supports locale mode without changing the original Game instance', async () => {
		const original = {
			...directConfig(),
			extraArgs: ['--language', 'ja'],
		} as GameLaunchConfig
		const game = createGame({ launchConfig: original })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('locale')
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledWith(game, {
			version: 1,
			mode: 'locale',
			extraArgs: ['--language', 'ja'],
			workingDirectory: { mode: 'resource' },
		})
		expect(game.getLaunchConfigResult()).toEqual({
			ok: true,
			value: original,
		})
		expect(wrapper.emitted('close')).toHaveLength(1)
	})

	it('requires an explicit launcher choice when the user selects tool mode', async () => {
		const game = createGame()
		const selectFolder = vi.fn(async () => ({
			success: true,
			path: 'C:\\grm-owned-fixtures\\games\\project',
		}))
		installElectronApi({ selectFolder })
		const launchTools = {
			version: 1,
			profiles: [{
				id: 'owned-launcher',
				label: 'Owned launcher',
				kind: 'krkr',
				executablePath: PRIVATE_TOOL_PATH,
			}],
		}
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, launchTools, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		expect(inputValue(action(wrapper, 'tool-id').element)).toBe('')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await action(wrapper, 'tool-id').setValue('owned-launcher')
		await action(wrapper, 'entry-directory').trigger('click')
		await drainPromises()
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledWith(game, {
			version: 2,
			mode: 'tool',
			toolId: 'owned-launcher',
			entry: { kind: 'directory', relativePath: 'project' },
			extraArgs: [],
			workingDirectory: { mode: 'resource' },
		})
		expect(selectFolder).toHaveBeenCalledTimes(1)
		expect(wrapper.text()).not.toContain(PRIVATE_TOOL_PATH)
	})

	it('stores a selected KRKR XP3 entry as a relative path', async () => {
		const game = createGame()
		const selectFileWithExtensions = vi.fn(async () => 'C:\\grm-owned-fixtures\\games\\data.xp3')
		installElectronApi({ selectFileWithExtensions })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({
			game,
			launchTools: {
				version: 1,
				profiles: [{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: PRIVATE_TOOL_PATH }],
			},
			saveConfig,
		})

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		await action(wrapper, 'entry-xp3').trigger('click')
		await drainPromises()
		await submitForm(wrapper)
		await drainPromises()

		expect(selectFileWithExtensions).toHaveBeenCalledWith([
			{ name: 'KRKR XP3', extensions: ['xp3'] },
		], null, 'Choose entry file')
		expect(saveConfig).toHaveBeenCalledWith(game, toolConfigV2('krkr', {
			kind: 'xp3',
			relativePath: 'data.xp3',
		}))
	})

	it('keeps a saved XP3 entry when the user selects an incompatible ONS tool and cancels', async () => {
		const savedConfig = toolConfigV2('krkr', { kind: 'xp3', relativePath: 'data.xp3' })
		const game = createGame({ launchConfig: savedConfig })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({
			game,
			launchTools: {
				version: 2,
				profiles: [
					{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: PRIVATE_TOOL_PATH, adapterId: 'krkrz-1.4.0r2' },
					{ id: 'ons', label: 'ONS', kind: 'ons', executablePath: PRIVATE_TOOL_PATH, adapterId: 'onsyuri-0.7.6' },
				],
			},
			saveConfig,
		})

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'tool-id').setValue('ons')
		expect(wrapper.get('[data-state="draft-error"]').text()).toContain('does not match')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await action(wrapper, 'cancel').trigger('click')

		expect(saveConfig).not.toHaveBeenCalled()
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: savedConfig })
	})

	it('rejects an entry on another volume without overwriting a prior draft', async () => {
		const selectFolder = vi.fn(async () => ({ success: true, path: 'D:\\owned-fixtures\\project' }))
		installElectronApi({ selectFolder })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({
			game: createGame(),
			launchTools: {
				version: 1,
				profiles: [{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: PRIVATE_TOOL_PATH }],
			},
			saveConfig,
		})

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		await action(wrapper, 'entry-directory').trigger('click')
		await drainPromises()

		expect(wrapper.find('[data-state="draft-error"]').text()).toContain('same volume')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await submitForm(wrapper)
		expect(saveConfig).not.toHaveBeenCalled()
	})

	it('ignores a folder picker result after the selected Game changes', async () => {
		const pendingPicker = createDeferred({ success: true, path: 'C:\\grm-owned-fixtures\\games\\stale-project' })
		const selectFolder = vi.fn(() => pendingPicker.promise)
		installElectronApi({ selectFolder })
		const gameA = createGame({ id: 'game-picker-owner-a' })
		const gameB = createGame({ id: 'game-picker-owner-b' })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({
			game: gameA,
			launchTools: {
				version: 1,
				profiles: [{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: PRIVATE_TOOL_PATH }],
			},
			saveConfig,
		})

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		await action(wrapper, 'entry-directory').trigger('click')
		await wrapper.setProps({ game: gameB })
		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		pendingPicker.resolve({ success: true, path: 'C:\\grm-owned-fixtures\\games\\stale-project' })
		await drainPromises()

		expect(wrapper.get('[data-state="entry-preview"]').text()).toContain('No entry selected')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		expect(saveConfig).not.toHaveBeenCalled()
	})

	it('ignores late folder results after close and unmount', async () => {
		const firstPicker = createDeferred({ success: true, path: 'C:\\grm-owned-fixtures\\games\\first-project' })
		const secondPicker = createDeferred({ success: true, path: 'C:\\grm-owned-fixtures\\games\\second-project' })
		const selectFolder = vi.fn()
			.mockImplementationOnce(() => firstPicker.promise)
			.mockImplementationOnce(() => secondPicker.promise)
		installElectronApi({ selectFolder })
		const game = createGame()
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({
			game,
			launchTools: {
				version: 1,
				profiles: [{ id: 'krkr', label: 'KRKR', kind: 'krkr', executablePath: PRIVATE_TOOL_PATH }],
			},
			saveConfig,
		})

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		await action(wrapper, 'entry-directory').trigger('click')
		await action(wrapper, 'cancel').trigger('click')

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'launch-mode').setValue('tool')
		await action(wrapper, 'tool-id').setValue('krkr')
		await action(wrapper, 'entry-directory').trigger('click')
		firstPicker.resolve({ success: true, path: 'C:\\grm-owned-fixtures\\games\\first-project' })
		await drainPromises()
		expect(wrapper.get('[data-state="entry-preview"]').text()).toContain('No entry selected')

		wrapper.unmount()
		secondPicker.resolve({ success: true, path: 'C:\\grm-owned-fixtures\\games\\second-project' })
		await drainPromises()
		expect(saveConfig).not.toHaveBeenCalled()
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
	})

	it('preserves a missing legacy launcher selection and requires a real entry before saving', async () => {
		const game = createGame({ launchConfig: toolConfig('removed-launcher') })
		const launchTools = {
			version: 1,
			profiles: [{
				id: 'other-launcher',
				label: 'Other launcher',
				kind: 'ons',
				executablePath: PRIVATE_TOOL_PATH,
			}],
		}
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, launchTools, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		expect(inputValue(action(wrapper, 'launch-mode').element)).toBe('tool')
		expect(inputValue(action(wrapper, 'tool-id').element)).toBe('removed-launcher')
		expect(wrapper.find('[data-state="missing-tool"]').exists()).toBe(true)
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).not.toHaveBeenCalled()
		expect(wrapper.emitted('close')).toBeUndefined()
	})

	it('reports invalid raw launcher data and does not normalize it or overwrite the current choice', async () => {
		const invalidTools = Object.freeze({
			version: 1,
			profiles: Object.freeze([Object.freeze({
				id: 'invalid-profile',
				label: 'Invalid profile',
				kind: 'unsupported',
				executablePath: PRIVATE_TOOL_PATH,
			})]),
		})
		const game = createGame({ launchConfig: toolConfig('saved-launcher') })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, launchTools: invalidTools, saveConfig })

		expect(wrapper.find('[data-state="invalid-tools"]').exists()).toBe(true)
		await action(wrapper, 'start-edit').trigger('click')
		expect(inputValue(action(wrapper, 'launch-mode').element)).toBe('tool')
		expect(inputValue(action(wrapper, 'tool-id').element)).toBe('saved-launcher')
		expect((action(wrapper, 'tool-id').element as HTMLSelectElement).disabled).toBe(true)
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledWith(game, toolConfig('saved-launcher'))
		expect(invalidTools.profiles[0]?.executablePath).toBe(PRIVATE_TOOL_PATH)
		expect(wrapper.text()).not.toContain(PRIVATE_TOOL_PATH)
	})

	it('does not let edited legacy tool drafts bypass entry validation when the shared registry is invalid', async () => {
		const invalidTools = Object.freeze({
			version: 1,
			profiles: Object.freeze([Object.freeze({
				id: 'invalid-profile',
				label: 'Invalid profile',
				kind: 'unsupported',
				executablePath: PRIVATE_TOOL_PATH,
			})]),
		})
		const config = toolConfig('saved-launcher')
		const game = createGame({ launchConfig: config })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, launchTools: invalidTools, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await action(wrapper, 'argument-input').setValue('--changed')
		expect(inputValue(action(wrapper, 'argument-input').element)).toBe('--changed')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).not.toHaveBeenCalled()
		expect(wrapper.emitted('close')).toBeUndefined()
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: config })
		expect(wrapper.text()).not.toContain(PRIVATE_TOOL_PATH)
	})

	it('blocks an invalid custom working directory until a valid path is entered', async () => {
		const game = createGame()
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'working-directory-mode').setValue('custom')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		expect(wrapper.find('[data-state="draft-error"]').exists()).toBe(true)
		await submitForm(wrapper)
		expect(saveConfig).not.toHaveBeenCalled()

		await action(wrapper, 'working-directory-path').setValue('E:\\owned fixtures\\work folder')
		await submitForm(wrapper)
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledWith(game, {
			version: 1,
			mode: 'direct',
			extraArgs: [],
			workingDirectory: {
				mode: 'custom',
				path: 'E:\\owned fixtures\\work folder',
			},
		})
	})

	it('requires explicit confirmation before replacing an invalid loaded config', async () => {
		const rawInvalid = {
			version: 2,
			mode: 'direct',
			extraArgs: [],
			workingDirectory: { mode: 'resource' },
		}
		const game = createGame({ launchConfig: rawInvalid })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, saveConfig })

		expect(wrapper.find('[data-state="invalid-loaded"]').exists()).toBe(true)
		expect(wrapper.find('[data-action="launch-mode"]').exists()).toBe(false)
		await action(wrapper, 'replace-invalid').trigger('click')
		expect(wrapper.find('[data-state="replace-confirmation"]').exists()).toBe(true)
		expect(saveConfig).not.toHaveBeenCalled()
		await action(wrapper, 'confirm-replace').trigger('click')

		expect(inputValue(action(wrapper, 'launch-mode').element)).toBe('direct')
		expect(game.getLaunchConfigResult().ok).toBe(false)
		expect(saveConfig).not.toHaveBeenCalled()

		await action(wrapper, 'cancel').trigger('click')
		await action(wrapper, 'clear-config').trigger('click')
		expect(wrapper.find('[data-state="clear-confirmation"]').exists()).toBe(true)
		expect(saveConfig).not.toHaveBeenCalled()
		await action(wrapper, 'confirm-clear').trigger('click')
		await drainPromises()
		expect(saveConfig).toHaveBeenCalledWith(game, null)
		expect(game.getLaunchConfigResult().ok).toBe(false)
		expect(wrapper.emitted('close')).toHaveLength(2)
	})

	it('submits null only after the user confirms clearing a stored config', async () => {
		const existing = directConfig()
		const game = createGame({ launchConfig: existing })
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'clear-config').trigger('click')
		expect(wrapper.find('[data-state="clear-confirmation"]').exists()).toBe(true)
		expect(saveConfig).not.toHaveBeenCalled()
		await action(wrapper, 'confirm-clear').trigger('click')
		await drainPromises()

		expect(saveConfig).toHaveBeenCalledWith(game, null)
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: existing })
		expect(wrapper.emitted('close')).toHaveLength(1)
	})

	it('keeps save and clear disabled when no save callback is supplied', async () => {
		const game = createGame({ launchConfig: directConfig() })
		const wrapper = mountEditor({ game })

		expect(wrapper.find('[data-state="save-unavailable"]').exists()).toBe(true)
		await action(wrapper, 'start-edit').trigger('click')
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		await action(wrapper, 'cancel').trigger('click')
		expect((action(wrapper, 'clear-config').element as HTMLButtonElement).disabled).toBe(true)
	})

	it('closes or unmounts an unsaved draft without calling the persistence callback', async () => {
		const game = createGame()
		const saveConfig = vi.fn(async () => ({ ok: true }))
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await action(wrapper, 'cancel').trigger('click')
		expect(wrapper.emitted('close')).toHaveLength(1)
		expect(saveConfig).not.toHaveBeenCalled()

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		const input = wrapper.get('[data-action="argument-input"]')
		await input.setValue('--unsaved')
		await input.trigger('keydown', { key: 'Escape' })
		expect(wrapper.emitted('close')).toHaveLength(2)
		expect(saveConfig).not.toHaveBeenCalled()

		await action(wrapper, 'start-edit').trigger('click')
		wrapper.unmount()
		expect(saveConfig).not.toHaveBeenCalled()
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
	})

	it('permits only one write at a time and retains the draft after false or rejected saves', async () => {
		const game = createGame()
		const declined = createDeferred<SaveResult>({ ok: false })
		const rejected = createDeferred<SaveResult>({ ok: false })
		const accepted = createDeferred<SaveResult>({ ok: true })
		const callbackPayloads: Array<GameLaunchConfig | null> = []
		const saveConfig = vi.fn(async (_game: Game, config: GameLaunchConfig | null) => {
			callbackPayloads.push(config === null ? null : cloneConfig(config))
			if (config?.extraArgs[0]) config.extraArgs[0] = 'mutated callback payload'
			return { ok: true }
		})
			.mockImplementationOnce(async (_game, config) => {
				callbackPayloads.push(config === null ? null : cloneConfig(config))
				if (config?.extraArgs[0]) config.extraArgs[0] = 'mutated callback payload'
				return declined.promise
			})
			.mockImplementationOnce(() => rejected.promise)
			.mockImplementationOnce(() => accepted.promise)
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await wrapper.get('[data-action="argument-input"]').setValue('--keep-me')
		await submitForm(wrapper)
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(1)
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)

		declined.resolve({ ok: false, code: 'PRIVATE_SAVE_CODE' })
		await drainPromises()
		expect(wrapper.find('[data-state="save-error"]').exists()).toBe(true)
		expect(wrapper.text()).not.toContain('PRIVATE_SAVE_CODE')
		expect(inputValue(wrapper.get('[data-action="argument-input"]').element)).toBe('--keep-me')
		expect(callbackPayloads[0]?.extraArgs).toEqual(['--keep-me'])

		await submitForm(wrapper)
		rejected.reject(new Error('C:\\private\\save-location'))
		await drainPromises()
		expect(wrapper.find('[data-state="save-error"]').exists()).toBe(true)
		expect(wrapper.text()).not.toContain('C:\\private\\save-location')
		expect(inputValue(wrapper.get('[data-action="argument-input"]').element)).toBe('--keep-me')

		await submitForm(wrapper)
		accepted.resolve({ ok: true })
		await drainPromises()
		expect(saveConfig).toHaveBeenCalledTimes(3)
		expect(wrapper.emitted('close')).toHaveLength(1)
	})

	it('ignores a late success from game A and does not clear game B’s pending save', async () => {
		const gameA = createGame({ id: 'game-A' })
		const gameB = createGame({ id: 'game-B' })
		const requestA = createDeferred<SaveResult>({ ok: true })
		const requestB = createDeferred<SaveResult>({ ok: true })
		const saveConfig = vi.fn((game: Game) => (
			game === gameA ? requestA.promise : requestB.promise
		))
		const wrapper = mountEditor({ game: gameA, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(1)

		await wrapper.setProps({ game: gameB })
		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await wrapper.get('[data-action="argument-input"]').setValue('--game-b')
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(2)
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)

		requestA.resolve({ ok: true })
		await drainPromises()
		expect(wrapper.emitted('close')).toBeUndefined()
		expect(wrapper.find('[data-state="save-error"]').exists()).toBe(false)
		expect((action(wrapper, 'save').element as HTMLButtonElement).disabled).toBe(true)
		expect(inputValue(wrapper.get('[data-action="argument-input"]').element)).toBe('--game-b')

		requestB.resolve({ ok: true })
		await drainPromises()
		expect(wrapper.emitted('close')).toHaveLength(1)
	})

	it('rejects stale work after replacement by a new Game instance with the same id', async () => {
		const gameA = createGame({ id: 'same-game-id' })
		const gameB = createGame({ id: 'same-game-id', name: 'Replacement game' })
		const requestA = createDeferred<SaveResult>({ ok: false })
		const saveConfig = vi.fn(async () => requestA.promise)
		const wrapper = mountEditor({ game: gameA, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await wrapper.get('[data-action="argument-input"]').setValue('--old-owner')
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(1)

		await wrapper.setProps({ game: gameB })
		await action(wrapper, 'start-edit').trigger('click')
		await action(wrapper, 'argument-add').trigger('click')
		await wrapper.get('[data-action="argument-input"]').setValue('--new-owner')
		expect(saveConfig).toHaveBeenCalledTimes(1)
		requestA.reject(new Error('late failure'))
		await drainPromises()

		expect(inputValue(wrapper.get('[data-action="argument-input"]').element)).toBe('--new-owner')
		expect(wrapper.find('[data-state="save-error"]').exists()).toBe(false)
		expect(wrapper.emitted('close')).toBeUndefined()
		expect(gameA).not.toBe(gameB)
		expect(gameA.id.value).toBe(gameB.id.value)
	})

	it('does not let a result reopen or close the editor after the owner hides it', async () => {
		const game = createGame()
		const request = createDeferred<SaveResult>({ ok: true })
		const saveConfig = vi.fn(async () => request.promise)
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(1)
		await wrapper.setProps({ visible: false })
		expect(wrapper.find('[data-testid="game-launch-config-editor"]').exists()).toBe(false)

		request.resolve({ ok: true })
		await drainPromises()
		expect(wrapper.find('[data-testid="game-launch-config-editor"]').exists()).toBe(false)
		expect(wrapper.emitted('close')).toBeUndefined()
	})

	it('invalidates a pending callback when the component unmounts', async () => {
		const game = createGame()
		const request = createDeferred<SaveResult>({ ok: true })
		const saveConfig = vi.fn(async () => request.promise)
		const wrapper = mountEditor({ game, saveConfig })

		await action(wrapper, 'start-edit').trigger('click')
		await submitForm(wrapper)
		expect(saveConfig).toHaveBeenCalledTimes(1)
		wrapper.unmount()

		request.resolve({ ok: true })
		await drainPromises()
		expect(wrapper.emitted('close')).toBeUndefined()
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
	})
})
