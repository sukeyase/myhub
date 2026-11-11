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

export type GameSessionBindingReason =
  | 'no-target'
  | 'ambiguous'
  | 'access-denied'
  | 'job-unavailable'
  | 'launch-unconfirmed'
  | 'cancelled'
  | 'expired'
  | 'resource-changed'

export type GameSessionBindingKind = 'automatic' | 'manual'

export interface GameSessionCandidatesInput {
  resourceRef: GameSessionResourceRef
  sessionId: string
}

export interface GameSessionCandidate {
  candidateId: string
  pid: number
  displayName: string
  imagePath: string
  windowTitle?: string
  /** Unix epoch milliseconds for display only; Main retains the FILETIME identity. */
  startedAt?: number
}

export interface GameSessionCandidatesSuccess {
  success: true
  selectionId: string
  /** Main-owned absolute Unix deadline for this selection, in milliseconds. */
  expiresAt: number
  candidates: GameSessionCandidate[]
  truncated: boolean
}

export interface GameSessionCandidateBindingInput {
  resourceRef: GameSessionResourceRef
  sessionId: string
  selectionId: string
  candidateId: string
}

export type GameSessionBindingCancelInput =
  | { resourceRef: GameSessionResourceRef; sessionId: string; scope: 'selection'; selectionId: string }
  | { resourceRef: GameSessionResourceRef; sessionId: string; scope: 'attempt' }

export type GameSessionBindingErrorCode =
  | 'INVALID_ARGUMENT'
  | 'CANDIDATE_STALE'
  | 'CANDIDATE_EXPIRED'
  | 'PROCESS_ALREADY_BOUND'
  | 'GAME_SESSION_CHANGED'
  | 'BINDING_BUSY'
  | 'EXIT_FINISHING'
  | 'PROCESS_SCOPE_UNAVAILABLE'
  | 'CUSTOM_CHILD_HELPER_UNAVAILABLE'
  | 'GAME_SESSION_LAUNCH_FAILED'

export type GameSessionCandidatesResult =
  | GameSessionCandidatesSuccess
  | { success: false; error: GameSessionBindingErrorCode }
  | GameSessionIpcDenied

export type GameSessionBindingOperationResult =
  | { success: true; session: GameSessionSnapshot }
  | { success: false; error: GameSessionBindingErrorCode }
  | GameSessionIpcDenied

export interface GameSessionStats {
  /** Last committed database values only; when statsRevision is null these values are non-authoritative placeholders. */
  playTime: number
  playCount: number
  visitedSessions: string[]
}

export type GameSessionStatsStatus = 'saved' | 'pending' | 'resource-missing' | 'conflict'
export type GameSessionSnapshotStatsStatus = GameSessionStatsStatus | 'not-applicable'

export interface GameSessionIpcDenied {
  ok: false
  code: 'UNAUTHORIZED'
  channel?: string
  message: string
}

interface GameSessionSnapshotBase {
  resourceRef: GameSessionResourceRef
  sessionId: string
  windowTitles: string[]
  gameName: string | null
  /** Present on live in-memory state; absent on legacy snapshots and persisted marker projections. */
  runtimeSequence?: number
  /** untracked snapshots use marker time and never estimate after app restart. */
  elapsedSeconds: number
  accountedSeconds: number
  statsStatus: GameSessionSnapshotStatsStatus
  /** null means no session marker revision is known; consumers must not overwrite an observed committed revision. */
  statsRevision: number | null
  endedAt?: number
  durationSeconds?: number
  exitCode?: number | null
  exitSignal?: string | null
}

export interface GameSessionConfirmedSnapshot extends GameSessionSnapshotBase {
  pid: number | null
  /** untracked is a persisted started marker with no child owned by this process; it is not live or terminable. */
  phase: 'running' | 'ended' | 'untracked'
  confirmedAt: number
  statsStatus: GameSessionStatsStatus
  stats: GameSessionStats
  /** Present only for child sessions; old self/engine/locale sessions keep their existing shape. */
  binding?: GameSessionBindingKind
  canTerminate?: boolean
}

export interface GameSessionBindingSnapshot extends GameSessionSnapshotBase {
  pid: null
  phase: 'binding-required' | 'binding-closed'
  confirmedAt: null
  elapsedSeconds: 0
  accountedSeconds: 0
  statsStatus: 'not-applicable'
  statsRevision: null
  /** Explicit null prevents an unconfirmed attempt from looking like a statistics projection. */
  stats: null
  bindingReason: GameSessionBindingReason
}

export type GameSessionSnapshot = GameSessionConfirmedSnapshot | GameSessionBindingSnapshot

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
