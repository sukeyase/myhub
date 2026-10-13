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

export type DatabaseSnapshotInspectResult =
  | {
      ok: true
      manifest: DatabaseSnapshotManifest
      verification: 'database-only'
      restoreReady: false
    }
  | DatabaseSnapshotFailureResult

export type DatabaseSnapshotOpenLastResult =
  | { ok: true }
  | DatabaseSnapshotFailureResult

export interface DatabaseSnapshotCommands {
  create?: () => Promise<DatabaseSnapshotCreateResult>
  inspect?: () => Promise<DatabaseSnapshotInspectResult>
  openLast?: () => Promise<DatabaseSnapshotOpenLastResult>
}
