import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import {
	GameLaunchConfigError,
	INVALID_GAME_LAUNCH_CONFIG,
} from '../types/gameLaunchConfig.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'

const FIXTURE_ID = 'game-launch-config-candidate-owned-fixture'
const FIXTURE_RESOURCE_PATH = 'C:\\grm-owned-fixtures\\games\\entry.exe'

function createGame(overrides: Record<string, unknown> = {}): Game {
	return Game.fromJSON({
		id: FIXTURE_ID,
		resourceType: 'game',
		name: 'Owned candidate fixture',
		developers: ['Fixture Studio', '制作组'],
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

function validLoadedConfig(): GameLaunchConfig {
	return {
		version: 1,
		mode: 'tool',
		toolId: 'loaded-fixture-tool',
		extraArgs: ['--loaded'],
		workingDirectory: { mode: 'resource' },
	}
}

const configuredCandidates: Array<{ label: string; candidate: GameLaunchConfig }> = [
	{
		label: 'direct mode with literal arguments and a custom directory',
		candidate: {
			version: 1,
			mode: 'direct',
			extraArgs: ['--title', '中文 游戏', '', '\t', 'C:\\owned fixture\\entry.exe', '"quoted value"'],
			workingDirectory: { mode: 'custom', path: 'C:\\owned fixture\\work dir' },
		},
	},
	{
		label: 'locale mode with whitespace and backslashes preserved',
		candidate: {
			version: 1,
			mode: 'locale',
			extraArgs: ['--profile', '  legacy profile  ', 'D:\\owned\\folder\\'],
			workingDirectory: { mode: 'custom', path: 'D:\\owned fixture\\cwd' },
		},
	},
	{
		label: 'tool mode with its stable tool id',
		candidate: {
			version: 1,
			mode: 'tool',
			toolId: ' fixture-tool-id ',
			extraArgs: ['--entry', 'fixture game.exe'],
			workingDirectory: { mode: 'resource' },
		},
	},
]

const clearingCandidates: Array<{ label: string; candidate: null | undefined }> = [
	{ label: 'null', candidate: null },
	{ label: 'undefined', candidate: undefined },
]

function expectGameLaunchConfigError(action: () => unknown): void {
	let caught: unknown
	try {
		action()
	} catch (error) {
		caught = error
	}

	expect(caught).toBeInstanceOf(GameLaunchConfigError)
	if (caught instanceof GameLaunchConfigError) {
		expect(caught.code).toBe(INVALID_GAME_LAUNCH_CONFIG)
	}
}

function withoutLaunchConfig(payload: Record<string, unknown>): Record<string, unknown> {
	const copy = { ...payload }
	delete copy.launchConfig
	return copy
}

function expectHydratedConfigUnchanged(game: Game, original: unknown, owned: unknown, before: unknown): void {
	expect(game.launchConfig.value).toBe(owned)
	expect(game.launchConfig.value).toStrictEqual(before)
	expect(game.launchConfig.value).not.toBe(original)
	expect(original).toStrictEqual(before)
}

describe('Game launch configuration candidate snapshot', () => {
	beforeEach(() => {
		vi.spyOn(console, 'log').mockImplementation(() => undefined)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it.each(configuredCandidates)('serializes $label through the real Game model', ({ candidate }) => {
		const loadedConfig = validLoadedConfig()
		const beforeHydration = structuredClone(loadedConfig)
		const game = createGame({ launchConfig: loadedConfig })
		const owned = game.launchConfig.value

		expect(validateGameLaunchConfig(candidate)).toEqual({ ok: true, value: candidate })

		const payload = game.getSaveDataWithLaunchConfig(candidate)

		expect(payload.launchConfig).toEqual(candidate)
		expect(payload.launchConfig).not.toBe(candidate)
		expect(payload.launchConfig.extraArgs).not.toBe(candidate.extraArgs)
		expectHydratedConfigUnchanged(game, loadedConfig, owned, beforeHydration)
	})

	it.each(clearingCandidates)('omits launchConfig for an explicit $label candidate', ({ candidate }) => {
		const loadedConfig = validLoadedConfig()
		const beforeHydration = structuredClone(loadedConfig)
		const game = createGame({ launchConfig: loadedConfig })
		const owned = game.launchConfig.value

		const payload = game.getSaveDataWithLaunchConfig(candidate)

		expect(Object.prototype.hasOwnProperty.call(payload, 'launchConfig')).toBe(false)
		expectHydratedConfigUnchanged(game, loadedConfig, owned, beforeHydration)
	})

	it('keeps the legacy save strict while allowing a clear or replacement snapshot for a bad loaded value', () => {
		const invalidLoadedConfig = {
			version: 1,
			mode: 'tool',
			extraArgs: ['--loaded'],
			workingDirectory: { mode: 'resource' },
		}
		const beforeHydration = structuredClone(invalidLoadedConfig)
		const game = createGame({ launchConfig: invalidLoadedConfig })
		const owned = game.launchConfig.value

		expectGameLaunchConfigError(() => game.getSaveData())

		const cleared = game.getSaveDataWithLaunchConfig(null)
		expect(Object.prototype.hasOwnProperty.call(cleared, 'launchConfig')).toBe(false)

		const replacement = configuredCandidates[2].candidate
		const replaced = game.getSaveDataWithLaunchConfig(replacement)
		expect(replaced.launchConfig).toEqual(replacement)
		expectHydratedConfigUnchanged(game, invalidLoadedConfig, owned, beforeHydration)
		expect(invalidLoadedConfig).toEqual({
			version: 1,
			mode: 'tool',
			extraArgs: ['--loaded'],
			workingDirectory: { mode: 'resource' },
		})
		expectGameLaunchConfigError(() => game.getSaveData())
	})

	it('rejects accessor candidates with the stable code without invoking getters or changing Game fields', () => {
		const loadedConfig = validLoadedConfig()
		const beforeHydration = structuredClone(loadedConfig)
		const game = createGame({ launchConfig: loadedConfig })
		const owned = game.launchConfig.value
		const before = game.getSaveData()
		const modeGetter = vi.fn(() => 'direct')
		const candidate: Record<string, unknown> = {
			version: 1,
			mode: 'direct',
			extraArgs: [],
			workingDirectory: { mode: 'resource' },
		}
		Object.defineProperty(candidate, 'mode', { get: modeGetter, enumerable: true })

		expectGameLaunchConfigError(() => game.getSaveDataWithLaunchConfig(candidate))

		expect(modeGetter).not.toHaveBeenCalled()
		expect(game.getSaveData()).toEqual(before)
		expectHydratedConfigUnchanged(game, loadedConfig, owned, beforeHydration)
	})

	it('isolates the candidate input, serialized configuration, and loaded configuration', () => {
		const loadedConfig = validLoadedConfig()
		const candidate = {
			version: 1,
			mode: 'tool',
			toolId: 'candidate-fixture-tool',
			extraArgs: ['--profile', 'literal argument'],
			workingDirectory: { mode: 'custom', path: 'C:\\owned fixture\\candidate cwd' },
		} satisfies GameLaunchConfig
		const beforeHydration = structuredClone(loadedConfig)
		const game = createGame({ launchConfig: loadedConfig })
		const owned = game.launchConfig.value
		const payload = game.getSaveDataWithLaunchConfig(candidate)

		expect(payload.launchConfig.extraArgs).not.toBe(candidate.extraArgs)
		expect(payload.launchConfig.workingDirectory).not.toBe(candidate.workingDirectory)

		candidate.extraArgs[0] = '--changed-input'
		candidate.workingDirectory.path = 'C:\\changed input cwd'
		expect(payload.launchConfig.extraArgs).toEqual(['--profile', 'literal argument'])
		expect(payload.launchConfig.workingDirectory.path).toBe('C:\\owned fixture\\candidate cwd')

		payload.launchConfig.extraArgs[1] = '--changed-output'
		payload.launchConfig.workingDirectory.path = 'C:\\changed output cwd'
		expect(candidate.extraArgs[1]).toBe('literal argument')
		expect(candidate.workingDirectory.path).toBe('C:\\changed input cwd')
		expectHydratedConfigUnchanged(game, loadedConfig, owned, beforeHydration)
		expect(loadedConfig.extraArgs).toEqual(['--loaded'])
	})

	it('preserves every other saved field, stable identity, and existing array-copy behavior', () => {
		const game = createGame({ launchConfig: validLoadedConfig() })
		const originalPayload = game.getSaveData()
		const candidatePayload = game.getSaveDataWithLaunchConfig(configuredCandidates[0].candidate)

		expect(withoutLaunchConfig(candidatePayload)).toEqual(withoutLaunchConfig(originalPayload))
		expect(candidatePayload.id).toBe(FIXTURE_ID)
		expect(candidatePayload.resourcePath).toBe(FIXTURE_RESOURCE_PATH)
		expect(candidatePayload.storageBinding).toEqual({ fixtureVolume: 'owned-test-volume' })
		expect(candidatePayload.parentFolderId).toBe('owned-parent-fixture')
		expect(candidatePayload.developers).toEqual(['Fixture Studio', '制作组'])
		expect(candidatePayload.tags).toEqual(['owned-fixture-tag'])
		expect(candidatePayload.visitedSessions).toEqual(['2026-05-06T07:08:09.000Z'])

		expect(candidatePayload.developers).not.toBe(game.developers.value)
		expect(candidatePayload.tags).not.toBe(game.tags.value)
		expect(candidatePayload.visitedSessions).not.toBe(game.visitedSessions.value)
		expect(candidatePayload.developers).not.toBe(originalPayload.developers)
		expect(candidatePayload.tags).not.toBe(originalPayload.tags)
		expect(candidatePayload.visitedSessions).not.toBe(originalPayload.visitedSessions)

		expect(game.getSaveData()).toEqual(originalPayload)
	})
})
