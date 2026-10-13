export type GameLaunchToolKind = 'krkr' | 'ons' | 'custom'

export interface GameLaunchToolProfile {
  id: string
  label: string
  kind: GameLaunchToolKind
  executablePath: string
}

export interface GameLaunchToolsV1 {
  version: 1
  profiles: GameLaunchToolProfile[]
}

export type GameLaunchToolsErrorCode = 'INVALID_GAME_LAUNCH_TOOLS'

export type GameLaunchToolsValidation =
  | { ok: true; value: GameLaunchToolsV1 | null }
  | { ok: false; code: GameLaunchToolsErrorCode }
