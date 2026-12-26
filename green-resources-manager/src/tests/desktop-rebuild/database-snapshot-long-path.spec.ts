// @vitest-environment node
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { expect, it } from 'vitest'
import { createTempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../../electron/database/migrations/migration-runner')
const { createDatabaseSnapshotBackup } = require('../../../electron/services/database-snapshot-backup')
const { inspectDatabaseSnapshotBackup } = require('../../../electron/services/database-snapshot-inspection')

it('publishes and inspects a snapshot when only the staging filename exceeds the Windows SQLite limit', async () => {
  const tmp = createTempDir()
  const database = new Database(':memory:')
  try {
    const migration = await runMigrations(database, { backupDir: tmp.mkdir('migration-backups') })
    expect(migration.ok).toBe(true)

    // With a 230-character directory the old staging path is 256, the published DB is 242.
    const targetDirectory = path.join(tmp.path, 'snapshot-'.padEnd(230 - tmp.path.length - 1, 'x'))
    const result = await createDatabaseSnapshotBackup({ database, targetDirectory })
    expect(result).toMatchObject({ ok: true })
    expect(inspectDatabaseSnapshotBackup({ backupDirectory: targetDirectory })).toMatchObject({
      ok: true,
      verification: 'database-only',
      restoreReady: false,
    })
    expect(fs.readdirSync(targetDirectory).sort()).toEqual(['database.db', 'manifest.json'])
  } finally {
    database.close()
    tmp.cleanup()
  }
})
