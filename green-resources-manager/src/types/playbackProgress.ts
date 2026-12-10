export type PlaybackResourceType = 'audio' | 'video'

export interface PlaybackProgressIdentity {
  resourceType: PlaybackResourceType
  resourceId: string
}

export interface PlaybackProgressSnapshot {
  positionMs: number
  durationMs: number
  completed: boolean
  updatedAtMs: number
  revision?: number
}

export type PlaybackBeginResult =
  | { ok: true; lease: string; progress: PlaybackProgressSnapshot | null }
  | { ok: false; code: string }

export type PlaybackReadResult =
  | { ok: true; progress: PlaybackProgressSnapshot | null; bookmarkPositionMs?: number }
  | { ok: false; code: string }

export interface PlaybackProgressUpdate {
  lease: string
  sequence: number
  positionMs: number
  durationMs: number
  completed: boolean
}

export type PlaybackOperationResult = { ok: true } | { ok: false; code: string }
