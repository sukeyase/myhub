export type GameLaunchToolKind = 'krkr' | 'ons' | 'custom'

export type GameLaunchToolAdapterId = 'krkrz-1.4.0r2' | 'onsyuri-0.7.6'

export type GameLaunchTemplateToken =
  | 'resourceFile'
  | 'resourceDirectory'
  | 'entryFile'
  | 'entryDirectory'

export type GameLaunchToolLifecycle = 'self' | 'child'

export type GameLaunchArgTemplatePart =
  | { kind: 'literal'; value: string }
  | { kind: 'token'; token: GameLaunchTemplateToken }

export type GameLaunchArgTemplate =
  | { kind: 'arg'; parts: GameLaunchArgTemplatePart[] }
  | { kind: 'extraArgs' }

export interface CustomGameLaunchV1 {
  version: 1
  argv: GameLaunchArgTemplate[]
  lifecycle: GameLaunchToolLifecycle
}

interface GameLaunchToolProfileBase {
  id: string
  label: string
  kind: GameLaunchToolKind
  executablePath: string
}

export type GameLaunchToolProfileV1 = GameLaunchToolProfileBase

export interface GameLaunchToolProfileV2 extends GameLaunchToolProfileBase {
  adapterId: GameLaunchToolAdapterId | null
}

/** New custom self-launch profile. Legacy custom profiles remain V1/V2 shaped until explicitly saved. */
export interface GameLaunchToolProfileCustomV3 extends GameLaunchToolProfileBase {
  kind: 'custom'
  customLaunch: CustomGameLaunchV1
}

export type GameLaunchToolProfile =
  | GameLaunchToolProfileV1
  | GameLaunchToolProfileV2
  | GameLaunchToolProfileCustomV3

export interface GameLaunchToolsV1 {
  version: 1
  profiles: GameLaunchToolProfileV1[]
}

export interface GameLaunchToolsV2 {
  version: 2
  profiles: GameLaunchToolProfileV2[]
}

/** V3 intentionally mixes exact legacy V1/V2 profiles with newly saved custom profiles. */
export interface GameLaunchToolsV3 {
  version: 3
  profiles: GameLaunchToolProfile[]
}

export type GameLaunchTools = GameLaunchToolsV1 | GameLaunchToolsV2 | GameLaunchToolsV3

export interface GameLaunchToolProfileDraft extends GameLaunchToolProfileBase {
  adapterId: GameLaunchToolAdapterId | null
}

export type GameLaunchToolsErrorCode =
  | 'INVALID_GAME_LAUNCH_TOOLS'
  | 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH'
  | 'CUSTOM_MODE_UNSUPPORTED'

export interface CustomLaunchTemplateValidationSuccess {
  ok: true
  value: CustomGameLaunchV1
}

export interface CustomLaunchTemplateValidationFailure {
  ok: false
  code: 'INVALID_GAME_LAUNCH_TOOLS' | 'CUSTOM_MODE_UNSUPPORTED'
}

export type CustomLaunchTemplateValidation =
  | CustomLaunchTemplateValidationSuccess
  | CustomLaunchTemplateValidationFailure

export type GameLaunchToolProfileValidation =
  | { ok: true; value: GameLaunchToolProfile }
  | { ok: false; code: GameLaunchToolsErrorCode }

export type GameLaunchToolsValidation =
  | { ok: true; value: GameLaunchTools | null }
  | { ok: false; code: GameLaunchToolsErrorCode }
