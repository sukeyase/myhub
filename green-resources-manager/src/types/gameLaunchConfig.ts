import type { GameLaunchToolLifecycle, GameLaunchToolProfile } from './gameLaunchTools'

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

export type GameLaunchEntryV3Location =
	| { base: 'resource-directory'; relativePath: string }
	| { base: 'absolute'; path: string }

export interface GameLaunchEntryV3 {
	kind: 'file' | 'directory'
	location: GameLaunchEntryV3Location
}

export interface ToolGameLaunchConfigV3 {
	version: 3
	mode: 'tool'
	toolId: string
	entry: GameLaunchEntryV3 | null
	extraArgs: string[]
	workingDirectory: GameLaunchWorkingDirectory
}

export type CustomGameLaunchResourceKind = 'file' | 'directory'

export type CustomGameLaunchPlanErrorCode =
	| 'INVALID_GAME_LAUNCH_TOOLS'
	| 'INVALID_GAME_LAUNCH_CONFIG'
	| 'CUSTOM_TEMPLATE_REQUIRED'
	| 'CUSTOM_MODE_UNSUPPORTED'
	| 'TOOL_KIND_MISMATCH'
	| 'TOOL_PROGRAM_UNSUPPORTED'
	| 'GAME_LAUNCH_TOOL_NOT_FOUND'
	| 'GAME_LAUNCH_ENTRY_REQUIRED'
	| 'GAME_LAUNCH_ENTRY_INVALID'
	| 'GAME_LAUNCH_ARGUMENTS_INVALID'
	| 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY'

export interface CustomGameLaunchPlanInput {
	profile: GameLaunchToolProfile
	config: ToolGameLaunchConfigV3
	resolvedResourcePath: string
	resourceKind: CustomGameLaunchResourceKind
}

export interface CustomGameLaunchPlanSuccess {
	ok: true
  lifecycle: GameLaunchToolLifecycle
	executablePath: string
	args: string[]
	cwd: string
	entryPath: string | null
	resourceDirectory: string
	resourceFile: string | null
	entryFile: string | null
	entryDirectory: string | null
}

export interface CustomGameLaunchPlanFailure {
	ok: false
	code: CustomGameLaunchPlanErrorCode
}

export type CustomGameLaunchPlanResult = CustomGameLaunchPlanSuccess | CustomGameLaunchPlanFailure

export type ToolGameLaunchConfig =
	| ToolGameLaunchConfigV1
	| ToolGameLaunchConfigV2
	| ToolGameLaunchConfigV3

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
