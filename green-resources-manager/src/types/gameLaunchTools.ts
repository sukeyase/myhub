export type GameLaunchToolKind = 'krkr' | 'ons' | 'custom'

export type GameLaunchToolAdapterId = 'krkrz-1.4.0r2' | 'onsyuri-0.7.6'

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

export type GameLaunchToolProfile = GameLaunchToolProfileV1 | GameLaunchToolProfileV2

export interface GameLaunchToolsV1 {
  version: 1
  profiles: GameLaunchToolProfileV1[]
}

export interface GameLaunchToolsV2 {
  version: 2
  profiles: GameLaunchToolProfileV2[]
}

export type GameLaunchTools = GameLaunchToolsV1 | GameLaunchToolsV2

export interface GameLaunchToolProfileDraft extends GameLaunchToolProfileBase {
  adapterId: GameLaunchToolAdapterId | null
}

export type GameLaunchToolsErrorCode = 'INVALID_GAME_LAUNCH_TOOLS' | 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH'

export type GameLaunchToolsValidation =
  | { ok: true; value: GameLaunchTools | null }
  | { ok: false; code: GameLaunchToolsErrorCode }
