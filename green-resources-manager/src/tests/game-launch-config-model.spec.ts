import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import {
	GameLaunchConfigError,
	INVALID_GAME_LAUNCH_CONFIG,
} from '../types/gameLaunchConfig.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'

const FIXTURE_ID = 'game-launch-config-owned-fixture'
const FIXTURE_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\entry.exe'
const FIXTURE_PRIVATE_TOOL_PATH = 'C:\\grm-owned-fixtures\\tools\\private-tool.exe'

function createGame(overrides: Record<string, unknown> = {}): Game {
	return Game.fromJSON({
		id: FIXTURE_ID,
		resourceType: 'game',
		resourcePath: FIXTURE_RESOURCE_PATH,
		storageBinding: { fixtureVolume: 'owned-test-volume' },
		parentFolderId: 'owned-parent-fixture',
		tags: ['owned-fixture-tag'],
		playTime: 37,
		playCount: 6,
		visitedSessions: ['2026-05-06T07:08:09.000Z'],
		...overrides,
	})
}

function validDirectConfig(): GameLaunchConfig {
	return {
		version: 1,
		mode: 'direct',
		extraArgs: [],
		workingDirectory: { mode: 'resource' },
	}
}

function rawDirectConfig(): Record<string, unknown> {
	return {
		version: 1,
		mode: 'direct',
		extraArgs: [],
		workingDirectory: { mode: 'resource' },
	}
}

function expectInvalidConfig(input: unknown): void {
	expect(validateGameLaunchConfig(input)).toEqual({
		ok: false,
		code: INVALID_GAME_LAUNCH_CONFIG,
	})
}

function serializeFixture(value: unknown): string {
	const serialized = JSON.stringify(value)
	if (serialized === undefined) {
		throw new Error('Owned game configuration fixture did not serialize')
	}
	return serialized
}

const validConfigurations: Array<{ label: string; config: GameLaunchConfig }> = [
	{
		label: 'direct mode with the resource directory',
		config: {
			version: 1,
			mode: 'direct',
			extraArgs: [],
			workingDirectory: { mode: 'resource' },
		},
	},
	{
		label: 'locale mode with a custom directory',
		config: {
			version: 1,
			mode: 'locale',
			extraArgs: ['--locale', '简体 中文'],
			workingDirectory: { mode: 'custom', path: 'C:\\owned fixture\\work' },
		},
	},
	{
		label: 'tool mode with a resource directory',
		config: {
			version: 1,
			mode: 'tool',
			toolId: 'fixture-tool-id',
			extraArgs: ['--entry'],
			workingDirectory: { mode: 'resource' },
		},
	},
	{
		label: 'KRKR tool mode with an explicit relative directory entry',
		config: {
			version: 2,
			mode: 'tool',
			toolId: 'fixture-tool-id',
			entry: { kind: 'directory', relativePath: '..\\fixture project' },
			extraArgs: ['', '中文 参数', '&&'],
			workingDirectory: { mode: 'resource' },
		},
	},
	{
		label: 'KRKR tool mode with an explicit XP3 entry and custom cwd',
		config: {
			version: 2,
			mode: 'tool',
			toolId: 'fixture-tool-id',
			entry: { kind: 'xp3', relativePath: 'data\\chapter.xp3' },
			extraArgs: ['--script-arg'],
			workingDirectory: { mode: 'custom', path: 'D:\\owned fixture\\work' },
		},
	},
	{
		label: 'direct mode with a custom directory',
		config: {
			version: 1,
			mode: 'direct',
			extraArgs: ['--profile', 'one'],
			workingDirectory: { mode: 'custom', path: 'D:\\owned-workdir' },
		},
	},
]

const invalidInputs: Array<{ label: string; input: unknown }> = (() => {
	const sparseArguments = new Array<string>(1)
	const customArgumentProperty: string[] = ['--entry']
	Object.defineProperty(customArgumentProperty, 'unexpected', {
		value: 'owned-fixture',
		enumerable: true,
	})

	const prototypeInput = rawDirectConfig()
	Object.setPrototypeOf(prototypeInput, { inheritedFixture: true })

	const cyclicInput = rawDirectConfig()
	cyclicInput.unexpected = cyclicInput

	const symbolInput = rawDirectConfig()
	Object.defineProperty(symbolInput, Symbol('unexpected-fixture'), {
		value: 'owned-fixture',
		enumerable: true,
	})

	return [
		{ label: 'primitive input', input: 7 },
		{ label: 'array input', input: [] },
		{ label: 'non-plain prototype', input: prototypeInput },
		{ label: 'class instance', input: new (class { version = 1 })() },
		{ label: 'unknown version', input: { ...rawDirectConfig(), version: 3 } },
		{ label: 'V2 direct mode', input: { ...rawDirectConfig(), version: 2 } },
		{ label: 'unknown mode', input: { ...rawDirectConfig(), mode: 'shell' } },
		{ label: 'missing arguments', input: { version: 1, mode: 'direct', workingDirectory: { mode: 'resource' } } },
		{ label: 'unknown field', input: { ...rawDirectConfig(), privatePath: FIXTURE_PRIVATE_TOOL_PATH } },
		{ label: 'symbol field', input: symbolInput },
		{ label: 'direct mode with toolId', input: { ...rawDirectConfig(), toolId: 'fixture-tool-id' } },
		{
			label: 'locale mode with toolId',
			input: {
				version: 1,
				mode: 'locale',
				toolId: 'fixture-tool-id',
				extraArgs: [],
				workingDirectory: { mode: 'resource' },
			},
		},
		{
			label: 'tool mode without toolId',
			input: {
				version: 1,
				mode: 'tool',
				extraArgs: [],
				workingDirectory: { mode: 'resource' },
			},
		},
		{
			label: 'tool mode with a blank toolId',
			input: {
				version: 1,
				mode: 'tool',
				toolId: ' \t ',
				extraArgs: [],
				workingDirectory: { mode: 'resource' },
			},
		},
		{
			label: 'tool mode with a non-string toolId',
			input: {
				version: 1,
				mode: 'tool',
				toolId: 7,
				extraArgs: [],
				workingDirectory: { mode: 'resource' },
			},
		},
		{ label: 'non-array arguments', input: { ...rawDirectConfig(), extraArgs: '--entry' } },
		{ label: 'non-string argument member', input: { ...rawDirectConfig(), extraArgs: [7] } },
		{ label: 'sparse arguments', input: { ...rawDirectConfig(), extraArgs: sparseArguments } },
		{ label: 'arguments with a custom property', input: { ...rawDirectConfig(), extraArgs: customArgumentProperty } },
		{ label: 'argument containing NUL', input: { ...rawDirectConfig(), extraArgs: ['--entry\u0000hidden'] } },
		{ label: 'custom directory with blank path', input: { ...rawDirectConfig(), workingDirectory: { mode: 'custom', path: ' \t ' } } },
		{ label: 'custom directory with non-string path', input: { ...rawDirectConfig(), workingDirectory: { mode: 'custom', path: 7 } } },
		{ label: 'custom directory with NUL path', input: { ...rawDirectConfig(), workingDirectory: { mode: 'custom', path: `C:\\owned\u0000fixture` } } },
		{ label: 'custom directory with an unknown field', input: { ...rawDirectConfig(), workingDirectory: { mode: 'custom', path: 'C:\\owned-workdir', hint: 'ignored' } } },
		{ label: 'resource directory with a path field', input: { ...rawDirectConfig(), workingDirectory: { mode: 'resource', path: 'ignored' } } },
		{ label: 'toolId containing NUL', input: { version: 1, mode: 'tool', toolId: `fixture\u0000tool`, extraArgs: [], workingDirectory: { mode: 'resource' } } },
		{
			label: 'V2 tool without an entry',
			input: { version: 2, mode: 'tool', toolId: 'fixture', extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{
			label: 'V2 entry with a drive-absolute path',
			input: { version: 2, mode: 'tool', toolId: 'fixture', entry: { kind: 'directory', relativePath: 'C:\\private\\entry' }, extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{
			label: 'V2 entry with a UNC path',
			input: { version: 2, mode: 'tool', toolId: 'fixture', entry: { kind: 'directory', relativePath: '\\\\server\\share\\entry' }, extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{
			label: 'V2 entry with a rooted path',
			input: { version: 2, mode: 'tool', toolId: 'fixture', entry: { kind: 'directory', relativePath: '\\entry' }, extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{
			label: 'V2 entry with an unknown kind',
			input: { version: 2, mode: 'tool', toolId: 'fixture', entry: { kind: 'archive', relativePath: 'data' }, extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{
			label: 'V2 entry with NUL path',
			input: { version: 2, mode: 'tool', toolId: 'fixture', entry: { kind: 'directory', relativePath: 'data\\bad\u0000path' }, extraArgs: [], workingDirectory: { mode: 'resource' } },
		},
		{ label: 'cyclic unknown field', input: cyclicInput },
		{
			label: 'throwing prototype reflection',
			input: new Proxy({}, {
				getPrototypeOf() {
					throw new Error('owned prototype trap fixture')
				},
			}),
		},
	]
})()

describe('Game launch configuration model', () => {
	beforeEach(() => {
		vi.spyOn(console, 'log').mockImplementation(() => undefined)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('keeps the legacy save key set and reports an unconfigured value', () => {
		const game = createGame()
		const saveData = game.getSaveData()

		expect(Object.keys(saveData)).toEqual([
			'id',
			'resourceType',
			'name',
			'nickname',
			'nameZh',
			'nameEn',
			'nameJa',
			'description',
			'developers',
			'publisher',
			'tags',
			'engine',
			'coverPath',
			'resourcePath',
			'folderSize',
			'playTime',
			'playCount',
			'visitedSessions',
			'addedDate',
			'rating',
			'comment',
			'isFavorite',
			'storageBinding',
			'parentFolderId',
		])
		expect(game.getLaunchConfigResult()).toEqual({ ok: true, value: null })
	})

	it.each(validConfigurations)('accepts $label', ({ config }) => {
		const result = validateGameLaunchConfig(config)

		expect(result).toEqual({ ok: true, value: config })
		if (result.ok && result.value !== null) {
			expect(result.value).not.toBe(config)
			expect(result.value.extraArgs).not.toBe(config.extraArgs)
			expect(result.value.workingDirectory).not.toBe(config.workingDirectory)
		}
	})

	it.each(invalidInputs)('rejects $label with one stable code and no echoed input', ({ input }) => {
		expectInvalidConfig(input)
	})

	it('preserves independent argument strings without interpreting shell-looking values', () => {
		const config: GameLaunchConfig = {
			version: 1,
			mode: 'direct',
			extraArgs: [
				'--title',
				'中文 游戏',
				'',
				'\t',
				'C:\\owned folder\\entry.exe',
				'"quoted value"',
				'$(touch grm-fixture-marker)',
				'`fixture command`',
				'; start calc.exe',
			],
			workingDirectory: { mode: 'custom', path: 'C:\\owned fixture\\work dir' },
		}

		const result = validateGameLaunchConfig(config)

		expect(result).toEqual({ ok: true, value: config })
	})

	it('round-trips a real Game through save JSON and preserves resource data', () => {
		const config: GameLaunchConfig = {
			version: 1,
			mode: 'tool',
			toolId: 'owned-tool-fixture',
			extraArgs: ['--resource', '中文 entry.exe', ''],
			workingDirectory: { mode: 'custom', path: 'D:\\owned fixture\\cwd' },
		}
		const original = createGame({ launchConfig: config })
		const persistedJson = serializeFixture(original.getSaveData())
		const reloaded = Game.fromJSON(JSON.parse(persistedJson))
		const reloadResult = reloaded.getLaunchConfigResult()

		expect(reloadResult).toEqual({ ok: true, value: config })
		expect(reloaded.getSaveData()).toEqual(JSON.parse(persistedJson))
		expect(reloaded.id.value).toBe(FIXTURE_ID)
		expect(reloaded.resourcePath.value).toBe(FIXTURE_RESOURCE_PATH)
		expect(reloaded.storageBinding.value).toEqual({ fixtureVolume: 'owned-test-volume' })
		expect(reloaded.parentFolderId.value).toBe('owned-parent-fixture')
		expect(reloaded.tags.value).toEqual(['owned-fixture-tag'])
		expect(reloaded.playTime.value).toBe(37)
		expect(reloaded.playCount.value).toBe(6)
		expect(reloaded.visitedSessions.value).toEqual(['2026-05-06T07:08:09.000Z'])
	})

	it('round-trips a V2 tool entry without persisting a resolved absolute path', () => {
		const config: GameLaunchConfig = {
			version: 2,
			mode: 'tool',
			toolId: 'owned-v2-tool-fixture',
			entry: { kind: 'directory', relativePath: '..\\Owned Project\\data' },
			extraArgs: ['--window', '中文 value'],
			workingDirectory: { mode: 'resource' },
		}
		const original = createGame({ launchConfig: config })
		const persisted = JSON.parse(serializeFixture(original.getSaveData())) as Record<string, unknown>
		const reloaded = Game.fromJSON(persisted)

		expect(reloaded.getLaunchConfigResult()).toEqual({ ok: true, value: config })
		expect(reloaded.getSaveData()).toEqual(persisted)
		expect(JSON.stringify(persisted.launchConfig)).not.toContain('C:')
	})

	it('isolates setter input, setter result, getter result, save snapshot, and separate resources', () => {
		const first = createGame()
		const second = createGame({ id: 'second-owned-fixture' })
		const input = validDirectConfig()
		input.extraArgs.push('--original')
		const setterResult = first.setLaunchConfig(input)
		second.setLaunchConfig(input)

		input.extraArgs[0] = '--mutated-input'
		if (setterResult.ok && setterResult.value !== null) {
			setterResult.value.extraArgs[0] = '--mutated-setter-result'
		}

		const firstGetter = first.getLaunchConfigResult()
		if (firstGetter.ok && firstGetter.value !== null) {
			firstGetter.value.extraArgs[0] = '--mutated-getter-result'
		}

		const saveSnapshot = first.getSaveData()
		saveSnapshot.launchConfig.extraArgs[0] = '--mutated-save-snapshot'

		expect(first.getLaunchConfigResult()).toEqual({
			ok: true,
			value: {
				version: 1,
				mode: 'direct',
				extraArgs: ['--original'],
				workingDirectory: { mode: 'resource' },
			},
		})
		expect(second.getLaunchConfigResult()).toEqual({
			ok: true,
			value: {
				version: 1,
				mode: 'direct',
				extraArgs: ['--original'],
				workingDirectory: { mode: 'resource' },
			},
		})
	})

	it('clears only through the setter and omits the key after reload', () => {
		const game = createGame()
		const setResult = game.setLaunchConfig(validDirectConfig())
		expect(setResult.ok).toBe(true)

		expect(game.setLaunchConfig(null)).toEqual({ ok: true, value: null })
		expect(game.launchConfig.value).toBeNull()

		const saveData = game.getSaveData()
		expect(Object.prototype.hasOwnProperty.call(saveData, 'launchConfig')).toBe(false)
		const reloaded = Game.fromJSON(JSON.parse(serializeFixture(saveData)))
		expect(reloaded.getLaunchConfigResult()).toEqual({ ok: true, value: null })
	})

	it('leaves the prior configuration and resource statistics unchanged when a setter rejects input', () => {
		const priorConfig: GameLaunchConfig = {
			version: 1,
			mode: 'tool',
			toolId: 'prior-owned-tool',
			extraArgs: ['--safe'],
			workingDirectory: { mode: 'resource' },
		}
		const game = createGame({ launchConfig: priorConfig })
		const before = game.getSaveData()
		const invalidInput: unknown = {
			version: 1,
			mode: 'tool',
			toolId: ' ',
			extraArgs: ['--changed'],
			workingDirectory: { mode: 'resource' },
		}

		expect(game.setLaunchConfig(invalidInput)).toEqual({
			ok: false,
			code: INVALID_GAME_LAUNCH_CONFIG,
		})
		expect(game.getSaveData()).toEqual(before)
	})

	it('reports a bad hydrated value and throws a private-data-free error on save', () => {
		const invalidLoadedConfig = {
			version: 1,
			mode: 'tool',
			extraArgs: [FIXTURE_PRIVATE_TOOL_PATH],
			workingDirectory: { mode: 'custom', path: FIXTURE_PRIVATE_TOOL_PATH },
		}
		const game = createGame({ launchConfig: invalidLoadedConfig })

		expect(game.getLaunchConfigResult()).toEqual({
			ok: false,
			code: INVALID_GAME_LAUNCH_CONFIG,
		})

		let caught: unknown
		try {
			game.getSaveData()
		} catch (error) {
			caught = error
		}

		expect(caught).toBeInstanceOf(GameLaunchConfigError)
		if (caught instanceof GameLaunchConfigError) {
			expect(caught.code).toBe(INVALID_GAME_LAUNCH_CONFIG)
			expect(caught.message).not.toContain(FIXTURE_PRIVATE_TOOL_PATH)
		}
		expect(game.launchConfig.value).toEqual(invalidLoadedConfig)
		expect(game.launchConfig.value).not.toBe(invalidLoadedConfig)
		invalidLoadedConfig.extraArgs[0] = 'changed outside the loaded row'
		expect(game.launchConfig.value?.extraArgs[0]).toBe(FIXTURE_PRIVATE_TOOL_PATH)
	})

	it('rejects own accessors without invoking getters at any configuration level', () => {
		const topLevelGetter = vi.fn(() => 'direct')
		const topLevelAccessor = rawDirectConfig()
		Object.defineProperty(topLevelAccessor, 'mode', {
			get: topLevelGetter,
			enumerable: true,
		})

		const pathGetter = vi.fn(() => 'C:\\owned fixture\\cwd')
		const nestedAccessor = rawDirectConfig()
		const nestedWorkingDirectory: Record<string, unknown> = { mode: 'custom' }
		Object.defineProperty(nestedWorkingDirectory, 'path', {
			get: pathGetter,
			enumerable: true,
		})
		nestedAccessor.workingDirectory = nestedWorkingDirectory

		const argumentGetter = vi.fn(() => '--entry')
		const accessorArguments: string[] = []
		Object.defineProperty(accessorArguments, '0', {
			get: argumentGetter,
			enumerable: true,
		})
		const argumentAccessor = { ...rawDirectConfig(), extraArgs: accessorArguments }

		expectInvalidConfig(topLevelAccessor)
		expectInvalidConfig(nestedAccessor)
		expectInvalidConfig(argumentAccessor)
		for (const launchConfig of [topLevelAccessor, nestedAccessor, argumentAccessor]) {
			expect(createGame({ launchConfig }).getLaunchConfigResult()).toEqual({
				ok: false,
				code: INVALID_GAME_LAUNCH_CONFIG,
			})
		}
		expect(topLevelGetter).not.toHaveBeenCalled()
		expect(pathGetter).not.toHaveBeenCalled()
		expect(argumentGetter).not.toHaveBeenCalled()
	})
})
