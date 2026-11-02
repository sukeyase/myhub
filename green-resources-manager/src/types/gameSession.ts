import type { GameLaunchConfig } from './gameLaunchConfig'
import type { GameLaunchToolAdapterId } from './gameLaunchTools'

export type GameSessionResourceType = 'games' | 'software'

export interface GameSessionResourceRef {
  resourceType: GameSessionResourceType
  resourceId: string
}

export interface GameSessionLaunchInput {
  resourceRef: GameSessionResourceRef
  executablePath: string
  gameName?: string | null
  launchConfig?: GameLaunchConfig | null
  launchRoute: 'normal' | 'legacy-locale'
  localeEmulatorPath?: string
}

export interface GameSessionTarget {
  resourceRef: GameSessionResourceRef
  /** Exact match only; if absent in memory, sync may return a matching persisted marker, never a newer session. */
  sessionId?: string
}

export interface GameSessionSyncInput {
  /** Empty targets returns every owned running session and every ended session whose end stats are not settled.
   * A targeted query can recover an ended ACK race or project a persisted marker as ended/untracked. */
  targets: GameSessionTarget[]
}

export interface GameSessionTerminateInput {
  resourceRef: GameSessionResourceRef
  sessionId: string
}

export interface GameSessionStats {
  /** Last committed database values only; when statsRevision is null these values are non-authoritative placeholders. */
  playTime: number
  playCount: number
  visitedSessions: string[]
}

export type GameSessionStatsStatus = 'saved' | 'pending' | 'resource-missing' | 'conflict'

export interface GameSessionIpcDenied {
  ok: false
  code: 'UNAUTHORIZED'
  channel?: string
  message: string
}

export interface GameSessionSnapshot {
  resourceRef: GameSessionResourceRef
  sessionId: string
  pid: number | null
  /** untracked is a persisted started marker with no child owned by this process; it is not live or terminable. */
  phase: 'running' | 'ended' | 'untracked'
  confirmedAt: number
  /** untracked snapshots use the marker's accountedSeconds and never estimate time after app restart. */
  elapsedSeconds: number
  accountedSeconds: number
  windowTitles: string[]
  gameName: string | null
  statsStatus: GameSessionStatsStatus
  /** null means no session marker revision is known; consumers must not overwrite an observed committed revision. */
  statsRevision: number | null
  stats: GameSessionStats
  endedAt?: number
  durationSeconds?: number
  exitCode?: number | null
  exitSignal?: string | null
}

export type GameSessionLaunchResult =
  | { success: true; session: GameSessionSnapshot; launchKind?: 'engine'; adapterId?: GameLaunchToolAdapterId }
  | { success: true; session: GameSessionSnapshot; launchKind: 'custom' }
  | { success: false; error: string }
  | GameSessionIpcDenied

/** terminate success is returned only after an owned exit event produces this ended snapshot. */
export type GameSessionOperationResult =
  | { success: true; session: GameSessionSnapshot }
  | { success: false; error: string }
  | GameSessionIpcDenied

export type GameSessionSyncResult =
  | { success: true; sessions: GameSessionSnapshot[] }
  | { success: false; error: string }
  | GameSessionIpcDenied
