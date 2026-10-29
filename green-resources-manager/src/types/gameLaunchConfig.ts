export type GameLaunchConfigMode = 'direct' | 'locale' | 'tool'

export type GameLaunchWorkingDirectory =
	| { mode: 'resource' }
	| { mode: 'custom'; path: string }

export interface GameLaunchEntry {
	kind: 'directory' | 'xp3'
	relativePath: string
}

interface GameLaunchConfigV1Base {
	version: 1
	extraArgs: string[]
	workingDirectory: GameLaunchWorkingDirectory
}

export interface DirectGameLaunchConfig extends GameLaunchConfigV1Base {
	mode: 'direct'
}

export interface LocaleGameLaunchConfig extends GameLaunchConfigV1Base {
	mode: 'locale'
}

export interface ToolGameLaunchConfigV1 extends GameLaunchConfigV1Base {
	mode: 'tool'
	toolId: string
}

export interface ToolGameLaunchConfigV2 {
	version: 2
	mode: 'tool'
	toolId: string
	entry: GameLaunchEntry
	extraArgs: string[]
	workingDirectory: GameLaunchWorkingDirectory
}

export type ToolGameLaunchConfig = ToolGameLaunchConfigV1 | ToolGameLaunchConfigV2

export type GameLaunchConfig =
	| DirectGameLaunchConfig
	| LocaleGameLaunchConfig
	| ToolGameLaunchConfig

export const INVALID_GAME_LAUNCH_CONFIG = 'INVALID_GAME_LAUNCH_CONFIG' as const

export interface ValidGameLaunchConfigResult {
	ok: true
	value: GameLaunchConfig | null
}

export interface InvalidGameLaunchConfigResult {
	ok: false
	code: typeof INVALID_GAME_LAUNCH_CONFIG
}

export type GameLaunchConfigResult =
	| ValidGameLaunchConfigResult
	| InvalidGameLaunchConfigResult

export class GameLaunchConfigError extends Error {
	readonly code = INVALID_GAME_LAUNCH_CONFIG

	constructor() {
		super('Game launch configuration is invalid')
		this.name = 'GameLaunchConfigError'
	}
}
