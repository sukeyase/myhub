export interface DatabaseSnapshotManifest {
  format: 'grm-database-snapshot'
  formatVersion: 1
  scope: 'database-only'
  schemaVersion: number
  databaseFile: 'database.db'
  createdAt: string
}

export interface DatabaseSnapshotFailureResult {
  ok: false
  code: string
}

export type DatabaseSnapshotCreateResult =
  | { ok: true; manifest: DatabaseSnapshotManifest }
  | DatabaseSnapshotFailureResult

export type DatabaseSnapshotRestoreOffer =
  | { state: 'unavailable'; code: string }
  | { state: 'ready'; candidateId: string; displayName: string }

export type DatabaseSnapshotInspectResult =
  | {
      ok: true
      manifest: DatabaseSnapshotManifest
      verification: 'database-only'
      restoreReady: false
      restoreOffer?: DatabaseSnapshotRestoreOffer
    }
  | DatabaseSnapshotFailureResult

export type DatabaseSnapshotOpenLastResult =
  | { ok: true }
  | DatabaseSnapshotFailureResult

export type DatabaseSnapshotRestoreResult =
  | { ok: true; status: 'exit-pending' }
  | DatabaseSnapshotFailureResult

export interface DatabaseRestoreOutcomeIdentity {
  initiatingRequestId: string
  requestId: string
}

export interface DatabaseRestoreOutcome extends DatabaseRestoreOutcomeIdentity {
  outcome: 'restored' | 'rolled-back'
  scope: 'database-only'
}

export type DatabaseRestoreGetOutcomeResult =
  | { ok: true; result: DatabaseRestoreOutcome | null }
  | DatabaseSnapshotFailureResult

export type DatabaseRestoreAcknowledgeOutcomeResult =
  | { ok: true }
  | DatabaseSnapshotFailureResult

export interface DatabaseRestoreOutcomeCommands {
  databaseRestoreGetOutcome?: () => Promise<DatabaseRestoreGetOutcomeResult>
  databaseRestoreAcknowledgeOutcome?: (identity: DatabaseRestoreOutcomeIdentity) => Promise<DatabaseRestoreAcknowledgeOutcomeResult>
  onDatabaseRestoreOutcomeReady?: (callback: () => void) => () => void
}

export interface DatabaseSnapshotCommands {
  create?: () => Promise<DatabaseSnapshotCreateResult>
  inspect?: () => Promise<DatabaseSnapshotInspectResult>
  openLast?: () => Promise<DatabaseSnapshotOpenLastResult>
  restore?: (candidateId: string) => Promise<DatabaseSnapshotRestoreResult>
}
