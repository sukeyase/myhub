export type GameLaunchConfigMode = 'direct' | 'locale' | 'tool'

export type GameLaunchWorkingDirectory =
	| { mode: 'resource' }
	| { mode: 'custom'; path: string }

interface GameLaunchConfigBase {
	version: 1
	extraArgs: string[]
	workingDirectory: GameLaunchWorkingDirectory
}

export interface DirectGameLaunchConfig extends GameLaunchConfigBase {
	mode: 'direct'
}

export interface LocaleGameLaunchConfig extends GameLaunchConfigBase {
	mode: 'locale'
}

export interface ToolGameLaunchConfig extends GameLaunchConfigBase {
	mode: 'tool'
	toolId: string
}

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
