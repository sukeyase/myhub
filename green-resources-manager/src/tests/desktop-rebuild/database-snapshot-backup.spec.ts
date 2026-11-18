// @vitest-environment node
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type SnapshotManifest = {
  format: string
  formatVersion: number
  scope: string
  schemaVersion: number
  databaseFile: string
  createdAt: string
}

type SnapshotResult =
  | { ok: true; backupDirectory: string; manifest: SnapshotManifest }
  | { ok: false; code: string }

const require = createRequire(import.meta.url)
const { createDatabaseSnapshotBackup } = require(
  '../../../electron/services/database-snapshot-backup',
) as {
  createDatabaseSnapshotBackup: (input: {
    database: Database.Database
    targetDirectory: string
    nowFn?: () => Date | string | number
  }) => Promise<SnapshotResult>
}
const { getLatestVersion } = require('../../../electron/database/migrations') as {
  getLatestVersion: () => number
}
const { runMigrations } = require('../../../electron/database/migrations/migration-runner') as {
  runMigrations: (
    database: Database.Database,
    options: { backupDir: string },
  ) => Promise<{ ok: boolean; code?: string }>
}
const { inspectDatabaseSnapshotBackup } = require(
  '../../../electron/services/database-snapshot-inspection',
) as {
  inspectDatabaseSnapshotBackup: (input: { backupDirectory: string }) =>
    | {
        ok: true
        manifest: Record<string, unknown>
        verification: 'database-only'
        restoreReady: false
      }
    | { ok: false; code: string }
}

const LATEST_SCHEMA_VERSION = getLatestVersion()
const SNAPSHOT_TIME = new Date('2026-10-09T10:20:30.000Z')

let tmp: TempDir
let databases: Array<{ open: boolean; close: () => void }>

function createSourceDatabase(databasePath = ':memory:'): Database.Database {
  const database = new Database(databasePath)
  database.pragma('user_version = ' + LATEST_SCHEMA_VERSION)
  database.exec('CREATE TABLE example_rows (id INTEGER PRIMARY KEY, value TEXT NOT NULL)')
  database.prepare('INSERT INTO example_rows (value) VALUES (?)').run('snapshot value')
  databases.push(database)
  return database
}

async function createMigratedSourceDatabase(): Promise<Database.Database> {
  const database = new Database(':memory:')
  databases.push(database)
  const backupDir = tmp.mkdir('migration-backups')
  const migrationResult = await runMigrations(database, { backupDir })
  if (!migrationResult.ok) {
    throw new Error('Owned current-schema migration fixture failed: ' + String(migrationResult.code))
  }
  return database
}

function outputRow(snapshotDirectory: string): { value: string } | undefined {
  const database = new Database(path.join(snapshotDirectory, 'database.db'), {
    readonly: true,
    fileMustExist: true,
  })
  try {
    return database.prepare('SELECT value FROM example_rows WHERE id = 1').get() as
      | { value: string }
      | undefined
  } finally {
    database.close()
  }
}

function directoryEntries(directoryPath: string): string[] {
  return fs.readdirSync(directoryPath).sort()
}

beforeEach(() => {
  tmp = createTempDir()
  databases = []
})

afterEach(() => {
  for (const database of databases) {
    if (database.open) database.close()
  }
  vi.restoreAllMocks()
  tmp.cleanup()
})

describe('createDatabaseSnapshotBackup', () => {
  it('writes an independent database-only snapshot and leaves the caller connection usable', async () => {
    const source = createSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'memory-snapshot')

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(fs.realpathSync(result.backupDirectory)).toBe(fs.realpathSync(targetDirectory))
    expect(result.manifest).toEqual({
      format: 'grm-database-snapshot',
      formatVersion: 1,
      scope: 'database-only',
      schemaVersion: LATEST_SCHEMA_VERSION,
      databaseFile: 'database.db',
      createdAt: '2026-10-09T10:20:30.000Z',
    })
    expect(JSON.parse(fs.readFileSync(path.join(targetDirectory, 'manifest.json'), 'utf8'))).toEqual(
      result.manifest,
    )
    expect(outputRow(targetDirectory)).toEqual({ value: 'snapshot value' })
    expect(directoryEntries(targetDirectory)).toEqual(['database.db', 'manifest.json'])
    expect(source.open).toBe(true)
    source.prepare('INSERT INTO example_rows (value) VALUES (?)').run('source remains writable')
    expect(source.prepare('SELECT COUNT(*) AS count FROM example_rows').get()).toEqual({ count: 2 })
  })

  it('backs up committed WAL rows without changing or checkpointing the source', async () => {
    const sourcePath = path.join(tmp.path, 'wal-source.db')
    const source = createSourceDatabase(sourcePath)
    source.pragma('journal_mode = WAL')
    source.pragma('wal_autocheckpoint = 0')
    source.prepare('INSERT INTO example_rows (value) VALUES (?)').run('committed in wal')
    const walPath = sourcePath + '-wal'
    expect(fs.existsSync(walPath)).toBe(true)
    const walSizeBefore = fs.statSync(walPath).size
    expect(walSizeBefore).toBeGreaterThan(32)

    const targetDirectory = path.join(tmp.path, 'wal-snapshot')
    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = new Database(path.join(targetDirectory, 'database.db'), { readonly: true })
    try {
      expect(output.pragma('journal_mode', { simple: true })).toBe('delete')
      expect(output.prepare('SELECT value FROM example_rows ORDER BY id').all()).toEqual([
        { value: 'snapshot value' },
        { value: 'committed in wal' },
      ])
    } finally {
      output.close()
    }
    expect(source.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(fs.existsSync(walPath)).toBe(true)
    expect(fs.statSync(walPath).size).toBe(walSizeBefore)
    expect(directoryEntries(targetDirectory)).toEqual(['database.db', 'manifest.json'])
  })

  it('refuses an existing empty or occupied target without changing its contents', async () => {
    const source = createSourceDatabase()
    const emptyTarget = tmp.mkdir('existing-empty')
    const occupiedTarget = tmp.mkdir('existing-occupied')
    const sentinelPath = path.join(occupiedTarget, 'sentinel.txt')
    fs.writeFileSync(sentinelPath, 'keep this file', 'utf8')
    const backupSpy = vi.spyOn(source, 'backup')

    const emptyResult = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory: emptyTarget,
      nowFn: () => SNAPSHOT_TIME,
    })
    const occupiedResult = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory: occupiedTarget,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(emptyResult).toEqual({ ok: false, code: 'TARGET_EXISTS' })
    expect(occupiedResult).toEqual({ ok: false, code: 'TARGET_EXISTS' })
    expect(fs.readFileSync(sentinelPath, 'utf8')).toBe('keep this file')
    expect(backupSpy).not.toHaveBeenCalled()
  })

  it('refuses a symlink or junction as the target directory', async () => {
    const source = createSourceDatabase()
    const linkTarget = tmp.mkdir('link-target')
    const targetLink = path.join(tmp.path, 'target-link')
    try {
      fs.symlinkSync(linkTarget, targetLink, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown'
      throw new Error('Could not create the owned link fixture in this environment: ' + code)
    }
    const backupSpy = vi.spyOn(source, 'backup')

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory: targetLink,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result).toEqual({ ok: false, code: 'TARGET_EXISTS' })
    expect(fs.readdirSync(linkTarget)).toEqual([])
    expect(backupSpy).not.toHaveBeenCalled()
  })

  it('rejects a relative target, closed source, and unsupported schema without creating directories', async () => {
    const validSource = createSourceDatabase()
    const invalidPath = await createDatabaseSnapshotBackup({
      database: validSource,
      targetDirectory: 'relative-snapshot',
      nowFn: () => SNAPSHOT_TIME,
    })
    expect(invalidPath).toEqual({ ok: false, code: 'TARGET_INVALID' })

    const closedSource = createSourceDatabase()
    closedSource.close()
    const closedResult = await createDatabaseSnapshotBackup({
      database: closedSource,
      targetDirectory: path.join(tmp.path, 'closed-source'),
      nowFn: () => SNAPSHOT_TIME,
    })
    expect(closedResult).toEqual({ ok: false, code: 'SOURCE_UNAVAILABLE' })

    const oldSchemaSource = new Database(':memory:')
    oldSchemaSource.pragma('user_version = ' + Math.max(0, LATEST_SCHEMA_VERSION - 1))
    databases.push(oldSchemaSource)
    const schemaResult = await createDatabaseSnapshotBackup({
      database: oldSchemaSource,
      targetDirectory: path.join(tmp.path, 'old-schema'),
      nowFn: () => SNAPSHOT_TIME,
    })
    expect(schemaResult).toEqual({ ok: false, code: 'SCHEMA_VERSION_UNSUPPORTED' })
    expect(fs.existsSync(path.join(tmp.path, 'closed-source'))).toBe(false)
    expect(fs.existsSync(path.join(tmp.path, 'old-schema'))).toBe(false)
  })

  it('cleans its new directory and publishes no manifest when SQLite backup rejects', async () => {
    const source = createSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'failed-backup')
    const backupSpy = vi.spyOn(source, 'backup').mockRejectedValue(
      new Error('failure details must not escape'),
    )

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result).toEqual({ ok: false, code: 'BACKUP_FAILED' })
    expect(fs.existsSync(targetDirectory)).toBe(false)
    expect(source.prepare('SELECT value FROM example_rows WHERE id = 1').get()).toEqual({
      value: 'snapshot value',
    })
    expect(backupSpy).toHaveBeenCalledTimes(1)
  })

  it('cleans a damaged backup output and does not publish a manifest', async () => {
    const source = createSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'damaged-backup')
    vi.spyOn(source, 'backup').mockImplementation(async (destination) => {
      fs.writeFileSync(destination, 'not an sqlite database', 'utf8')
      return { totalPages: 0, remainingPages: 0 }
    })

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result).toEqual({ ok: false, code: 'BACKUP_VERIFY_FAILED' })
    expect(fs.existsSync(targetDirectory)).toBe(false)
    expect(source.prepare('SELECT value FROM example_rows WHERE id = 1').get()).toEqual({
      value: 'snapshot value',
    })
  })

  it('preserves an unknown file and reports cleanup failure after a failed backup', async () => {
    const source = createSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'backup-with-competitor-file')
    const sentinelPath = path.join(targetDirectory, 'competitor.txt')
    vi.spyOn(source, 'backup').mockImplementation(async (destination) => {
      fs.writeFileSync(destination, 'not an sqlite database', 'utf8')
      fs.writeFileSync(sentinelPath, 'leave this untouched', 'utf8')
      throw new Error('controlled backup failure')
    })

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result).toEqual({ ok: false, code: 'CLEANUP_FAILED' })
    expect(fs.readFileSync(sentinelPath, 'utf8')).toBe('leave this untouched')
    expect(directoryEntries(targetDirectory)).toEqual(['competitor.txt'])
    expect(source.prepare('SELECT value FROM example_rows WHERE id = 1').get()).toEqual({
      value: 'snapshot value',
    })
  })

  it('allows only one concurrent call to claim a new target directory', async () => {
    const source = createSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'same-name-snapshot')
    const backupSpy = vi.spyOn(source, 'backup')

    const results = await Promise.all([
      createDatabaseSnapshotBackup({
        database: source,
        targetDirectory,
        nowFn: () => SNAPSHOT_TIME,
      }),
      createDatabaseSnapshotBackup({
        database: source,
        targetDirectory,
        nowFn: () => SNAPSHOT_TIME,
      }),
    ])

    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, code: 'TARGET_EXISTS' },
    ])
    expect(backupSpy).toHaveBeenCalledTimes(1)
    expect(outputRow(targetDirectory)).toEqual({ value: 'snapshot value' })
    expect(directoryEntries(targetDirectory)).toEqual(['database.db', 'manifest.json'])
  })

  it.each(['-wal', '-shm', '-journal'])(
    'preserves a competing SQLite %s sidecar after backup rejection',
    async (suffix) => {
      const source = createSourceDatabase()
      const targetDirectory = path.join(tmp.path, 'backup-with-sidecar-competitor')
      const sentinelBytes = Buffer.from('unowned sqlite sidecar: ' + suffix, 'utf8')
      let sentinelPath = ''

      vi.spyOn(source, 'backup').mockImplementation(async (destination) => {
        sentinelPath = destination + suffix
        fs.writeFileSync(sentinelPath, sentinelBytes, { flag: 'wx', mode: 0o600 })
        throw new Error('controlled backup rejection')
      })

      const result = await createDatabaseSnapshotBackup({
        database: source,
        targetDirectory,
        nowFn: () => SNAPSHOT_TIME,
      })

      expect(fs.existsSync(sentinelPath)).toBe(true)
      expect(fs.readFileSync(sentinelPath)).toEqual(sentinelBytes)
      expect(result).toEqual({ ok: false, code: 'CLEANUP_FAILED' })
      expect(fs.existsSync(path.join(targetDirectory, 'manifest.json'))).toBe(false)
      expect(directoryEntries(targetDirectory)).toEqual([path.basename(sentinelPath)])
      expect(source.open).toBe(true)
      expect(source.prepare('SELECT value FROM example_rows WHERE id = 1').get()).toEqual({
        value: 'snapshot value',
      })
    },
  )

  it('passes a real current-schema migration snapshot to the public inspector', async () => {
    const source = await createMigratedSourceDatabase()
    const targetDirectory = path.join(tmp.path, 'migrated-schema-snapshot')

    const result = await createDatabaseSnapshotBackup({
      database: source,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest).toEqual({
      format: 'grm-database-snapshot',
      formatVersion: 1,
      scope: 'database-only',
      schemaVersion: LATEST_SCHEMA_VERSION,
      databaseFile: 'database.db',
      createdAt: '2026-10-09T10:20:30.000Z',
    })
    expect(directoryEntries(targetDirectory)).toEqual(['database.db', 'manifest.json'])

    const inspection = inspectDatabaseSnapshotBackup({ backupDirectory: targetDirectory })

    expect(inspection).toEqual({
      ok: true,
      manifest: result.manifest,
      verification: 'database-only',
      restoreReady: false,
    })
    expect(directoryEntries(targetDirectory)).toEqual(['database.db', 'manifest.json'])
    expect(source.open).toBe(true)
    expect(source.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
    expect(source.prepare("SELECT type FROM sqlite_master WHERE name = 'games'").get()).toEqual({
      type: 'table',
    })
  })
})
