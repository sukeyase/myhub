import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { performance } from 'node:perf_hooks'
import Database from 'better-sqlite3'
import { createTempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const { inspectDatabaseSnapshotBackup } = require(
  '../../../electron/services/database-snapshot-inspection',
) as {
  inspectDatabaseSnapshotBackup: (options: { backupDirectory: string }) => {
    ok: true
    manifest: Record<string, unknown>
    verification: 'database-only'
    restoreReady: false
  } | {
    ok: false
    code: string
  }
}
const { runMigrations } = require(
  '../../../electron/database/migrations/migration-runner',
) as {
  runMigrations: (
    database: Database.Database,
    options: { backupDir: string },
  ) => Promise<{ ok: boolean; code?: string }>
}

const CURRENT_SCHEMA_VERSION = 8
const DEFAULT_MANIFEST = {
  format: 'grm-database-snapshot',
  formatVersion: 1,
  scope: 'database-only',
  schemaVersion: CURRENT_SCHEMA_VERSION,
  databaseFile: 'database.db',
  createdAt: '2026-10-09T00:00:00.000Z',
}
const temporaryDirectories: Array<ReturnType<typeof createTempDir>> = []

interface SnapshotFixtureOptions {
  directoryName?: string
  database?: boolean
  databaseShape?: 'current' | 'empty' | 'games-view' | 'missing-tag-column'
  databaseVersion?: number
  header?: 'bad-magic' | 'wal' | 'short' | 'page-size-zero' | 'page-size-513'
  truncateLastByte?: boolean
  databasePageSize?: number
  omitManifest?: boolean
  manifestOverrides?: Record<string, unknown>
  manifestText?: string | Buffer
  extraFiles?: Array<{ name: string; content: string }>
}

interface SnapshotFixture {
  backupDirectory: string
  databasePath: string
  manifestPath: string
}

function createOwnedTempDir(): ReturnType<typeof createTempDir> {
  const temp = createTempDir()
  temporaryDirectories.push(temp)
  return temp
}

afterEach(() => {
  for (const temp of temporaryDirectories.splice(0)) temp.cleanup()
})

async function createCurrentDatabaseFile(
  temp: ReturnType<typeof createTempDir>,
  directoryName: string,
  databasePath: string,
  pageSize?: number,
): Promise<void> {
  const database = new Database(':memory:')
  try {
    if (pageSize !== undefined) database.pragma('page_size = ' + pageSize)
    const backupDirectory = temp.mkdir('migration-backups-' + directoryName)
    const migrationResult = await runMigrations(database, { backupDir: backupDirectory })
    if (!migrationResult.ok) {
      throw new Error('Owned current-schema fixture migration failed: ' + migrationResult.code)
    }
    await database.backup(databasePath)
  } finally {
    if (database.open) database.close()
  }
}

function createMinimalDatabaseFile(
  databasePath: string,
  shape: 'empty' | 'games-view' | 'missing-tag-column',
  userVersion: number,
): void {
  const database = new Database(databasePath)
  try {
    if (shape === 'games-view') {
      database.exec('CREATE VIEW games AS SELECT NULL AS id, NULL AS jsonData')
    } else if (shape !== 'empty') {
      database.exec('CREATE TABLE games (id TEXT, jsonData TEXT)')
    }

    if (shape !== 'empty') {
      database.exec(
        'CREATE TABLE settings (id TEXT, jsonData TEXT);\n' +
        'CREATE TABLE user (id TEXT, jsonData TEXT);\n' +
        'CREATE TABLE pages (id TEXT, name TEXT);\n' +
        'CREATE TABLE categories (id TEXT);\n',
      )
      if (shape === 'missing-tag-column') {
        database.exec('CREATE TABLE resource_tags (resourceId TEXT, resourceType TEXT)')
      } else {
        database.exec(
          'CREATE TABLE resource_tags (resourceId TEXT, resourceType TEXT, tagCanonical TEXT)',
        )
      }
    }
    database.pragma('user_version = ' + userVersion)
  } finally {
    if (database.open) database.close()
  }
}

async function createSnapshotFixture(
  temp: ReturnType<typeof createTempDir>,
  options: SnapshotFixtureOptions = {},
): Promise<SnapshotFixture> {
  const directoryName = options.directoryName || 'snapshot'
  const backupDirectory = temp.mkdir(directoryName)
  const databasePath = path.join(backupDirectory, 'database.db')
  const manifestPath = path.join(backupDirectory, 'manifest.json')

  if (options.database !== false) {
    if (options.databaseShape === 'current' || !options.databaseShape) {
      await createCurrentDatabaseFile(
        temp,
        directoryName,
        databasePath,
        options.databasePageSize,
      )
      if (options.databaseVersion !== undefined && options.databaseVersion !== CURRENT_SCHEMA_VERSION) {
        const database = new Database(databasePath)
        try {
          database.pragma('user_version = ' + options.databaseVersion)
        } finally {
          if (database.open) database.close()
        }
      }
    } else {
      createMinimalDatabaseFile(
        databasePath,
        options.databaseShape,
        options.databaseVersion === undefined ? CURRENT_SCHEMA_VERSION : options.databaseVersion,
      )
    }

    if (options.header) {
      const bytes = fs.readFileSync(databasePath)
      if (options.header === 'bad-magic') bytes[0] = 0
      if (options.header === 'wal') {
        bytes[18] = 2
        bytes[19] = 2
      }
      if (options.header === 'page-size-zero') bytes.writeUInt16BE(0, 16)
      if (options.header === 'page-size-513') bytes.writeUInt16BE(513, 16)
      fs.writeFileSync(databasePath, bytes)
      if (options.header === 'short') fs.truncateSync(databasePath, 99)
    }

    if (options.truncateLastByte) {
      const size = fs.statSync(databasePath).size
      fs.truncateSync(databasePath, size - 1)
    }
  }

  if (!options.omitManifest) {
    let manifestText = options.manifestText
    if (manifestText === undefined) {
      manifestText = JSON.stringify({
        ...DEFAULT_MANIFEST,
        ...(options.manifestOverrides || {}),
      })
    }
    fs.writeFileSync(manifestPath, manifestText)
  }

  for (const entry of options.extraFiles || []) {
    fs.writeFileSync(path.join(backupDirectory, entry.name), entry.content)
  }

  return { backupDirectory, databasePath, manifestPath }
}

function captureDirectory(directory: string): Array<Record<string, unknown>> {
  return fs.readdirSync(directory).sort().map((name) => {
    const entryPath = path.join(directory, name)
    const stat = fs.lstatSync(entryPath)
    if (stat.isFile()) {
      return { name, kind: 'file', bytes: fs.readFileSync(entryPath) }
    }
    if (stat.isDirectory()) return { name, kind: 'directory' }
    return { name, kind: 'other', symbolicLink: stat.isSymbolicLink() }
  })
}

function expectDirectoryUnchanged(
  before: ReturnType<typeof captureDirectory>,
  after: ReturnType<typeof captureDirectory>,
): void {
  // Native Buffer equality checks every byte without recursively comparing each
  // numeric property in Vitest, which can exhaust the multi-fixture test budget.
  expect(after).toHaveLength(before.length)
  for (let index = 0; index < before.length; index += 1) {
    const beforeEntry = before[index]
    const afterEntry = after[index]
    const { bytes: beforeBytes, ...beforeMetadata } = beforeEntry
    const { bytes: afterBytes, ...afterMetadata } = afterEntry
    expect(afterMetadata).toEqual(beforeMetadata)
    if (beforeEntry.kind === 'file' || afterEntry.kind === 'file') {
      expect(Buffer.isBuffer(beforeBytes)).toBe(true)
      expect(Buffer.isBuffer(afterBytes)).toBe(true)
      if (Buffer.isBuffer(beforeBytes) && Buffer.isBuffer(afterBytes)) {
        expect(afterBytes.equals(beforeBytes)).toBe(true)
      }
    }
  }
}

async function expectFailureWithoutChanges(
  fixture: SnapshotFixture,
  expectedCode?: string,
): Promise<{ ok: false; code: string }> {
  const before = captureDirectory(fixture.backupDirectory)
  const result = await inspectDatabaseSnapshotBackup({
    backupDirectory: fixture.backupDirectory,
  })
  expect(result.ok).toBe(false)
  if (expectedCode) expect(result).toEqual({ ok: false, code: expectedCode })
  expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
  expect(JSON.stringify(result)).not.toContain(fixture.backupDirectory)
  return result as { ok: false; code: string }
}

function tryCreateSymlink(
  target: string,
  linkPath: string,
  type: 'file' | 'dir' | 'junction',
): boolean {
  try {
    fs.symlinkSync(target, linkPath, type)
    return true
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : 'UNKNOWN'
    if (
      process.platform === 'win32' &&
      ['EPERM', 'EACCES', 'UNKNOWN'].includes(code)
    ) {
      console.warn(
        '[database-snapshot-inspection] Windows did not allow this symlink fixture (' +
        code +
        '); this link case remains unverified on this host.',
      )
      return false
    }
    throw error
  }
}

const manifestRejectionCases: Array<[string, Record<string, unknown>, string]> = [
  ['old format version', { formatVersion: 0 }, 'FORMAT_VERSION_UNSUPPORTED'],
  ['future format version', { formatVersion: 2 }, 'FORMAT_VERSION_UNSUPPORTED'],
  ['string format version', { formatVersion: '1' }, 'MANIFEST_INVALID'],
  ['fractional format version', { formatVersion: 1.5 }, 'MANIFEST_INVALID'],
  ['old schema version', { schemaVersion: 7 }, 'SCHEMA_VERSION_UNSUPPORTED'],
  ['future schema version', { schemaVersion: 9 }, 'SCHEMA_VERSION_UNSUPPORTED'],
  ['string schema version', { schemaVersion: '8' }, 'MANIFEST_INVALID'],
  ['boolean schema version', { schemaVersion: true }, 'MANIFEST_INVALID'],
  ['unknown manifest field', { extra: 'not allowed' }, 'MANIFEST_INVALID'],
  ['non-UTC createdAt', { createdAt: '2026-10-09T00:00:00.000+00:00' }, 'MANIFEST_INVALID'],
  ['invalid calendar date', { createdAt: '2026-02-30T00:00:00.000Z' }, 'MANIFEST_INVALID'],
  ['wrong scope', { scope: 'full-save-data' }, 'MANIFEST_INVALID'],
  ['wrong format', { format: 'other-snapshot' }, 'MANIFEST_INVALID'],
]

const databaseShapeCases: Array<[
  string,
  'empty' | 'games-view' | 'missing-tag-column',
  string,
]> = [
  ['empty database with a forged version', 'empty', 'DATABASE_SCHEMA_INVALID'],
  ['view in place of a table', 'games-view', 'DATABASE_SCHEMA_INVALID'],
  ['missing required resource_tags column', 'missing-tag-column', 'DATABASE_SCHEMA_INVALID'],
]

describe('inspectDatabaseSnapshotBackup', () => {
  it('verifies a current database snapshot and leaves its bytes and directory unchanged', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp)
    const before = captureDirectory(fixture.backupDirectory)
    const databaseBytes = fs.readFileSync(fixture.databasePath)
    const closeSpy = vi.spyOn(Database.prototype, 'close')
    let closeCount = 0
    let result: ReturnType<typeof inspectDatabaseSnapshotBackup>

    try {
      result = await inspectDatabaseSnapshotBackup({
        backupDirectory: fixture.backupDirectory,
      })
      closeCount = closeSpy.mock.calls.length
    } finally {
      closeSpy.mockRestore()
    }

    expect(result!).toEqual({
      ok: true,
      manifest: DEFAULT_MANIFEST,
      verification: 'database-only',
      restoreReady: false,
    })
    expect(closeCount).toBe(1)
    expect(fs.readFileSync(fixture.databasePath).equals(databaseBytes)).toBe(true)
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))

    const reopened = new Database(fixture.databasePath, {
      readonly: true,
      fileMustExist: true,
    })
    try {
      expect(reopened.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(reopened.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION)
    } finally {
      if (reopened.open) reopened.close()
    }
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
  })

  it.each([
    ['missing directory option', undefined],
    ['empty path', ''],
    ['relative path', 'relative/snapshot'],
    ['drive-relative path', 'C:relative-snapshot'],
    ['file URI', 'file:///C:/snapshot'],
    ['SQLite URI', 'file:database.db?mode=ro'],
  ])('requires an explicit absolute directory: %s', async (_label, backupDirectory) => {
    const result = await inspectDatabaseSnapshotBackup({
      backupDirectory: backupDirectory as string,
    })
    expect(result).toEqual({ ok: false, code: 'INVALID_BACKUP_DIRECTORY' })
  })

  it('rejects a regular file where a backup directory is required', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp)
    const result = await inspectDatabaseSnapshotBackup({
      backupDirectory: fixture.manifestPath,
    })
    expect(result).toEqual({ ok: false, code: 'BACKUP_DIRECTORY_INVALID' })
  })

  it('rejects a missing manifest without changing the database file', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { omitManifest: true })
    await expectFailureWithoutChanges(fixture, 'MANIFEST_MISSING')
  })

  it('rejects a missing database without adding files', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { database: false })
    await expectFailureWithoutChanges(fixture, 'DATABASE_MISSING')
  })

  it('rejects a directory at the fixed database filename', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { database: false })
    fs.mkdirSync(fixture.databasePath)
    await expectFailureWithoutChanges(fixture, 'SNAPSHOT_DIRECTORY_INVALID')
  })

  it('rejects malformed JSON and invalid UTF-8 manifests without changing the directory', async () => {
    const cases: Array<string | Buffer> = [
      '{',
      Buffer.from([0xc3, 0x28]),
      'null',
      '[]',
    ]
    for (let index = 0; index < cases.length; index += 1) {
      const temp = createOwnedTempDir()
      const fixture = await createSnapshotFixture(temp, {
        directoryName: 'malformed-' + index,
        manifestText: cases[index],
      })
      await expectFailureWithoutChanges(fixture, 'MANIFEST_INVALID')
    }
  })

  it('rejects a manifest over 16 KiB before parsing it', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, {
      manifestText: Buffer.alloc(16 * 1024 + 1, 0x20),
    })
    await expectFailureWithoutChanges(fixture, 'MANIFEST_TOO_LARGE')
  })

  it('rejects duplicate keys in the fixed manifest', async () => {
    const temp = createOwnedTempDir()
    const duplicateManifest =
      '{"format":"grm-database-snapshot","format":"grm-database-snapshot",' +
      '"formatVersion":1,"scope":"database-only","schemaVersion":8,' +
      '"databaseFile":"database.db","createdAt":"2026-10-09T00:00:00.000Z"}'
    const fixture = await createSnapshotFixture(temp, {
      manifestText: duplicateManifest,
    })
    await expectFailureWithoutChanges(fixture, 'MANIFEST_INVALID')
  })

  it.each(manifestRejectionCases)(
    'rejects %s and does not open the database',
    async (_label, manifestOverrides, expectedCode) => {
      const temp = createOwnedTempDir()
      const fixture = await createSnapshotFixture(temp, { manifestOverrides })
      const closeSpy = vi.spyOn(Database.prototype, 'close')
      let closeCount = 0
      try {
        await expectFailureWithoutChanges(fixture, expectedCode)
        closeCount = closeSpy.mock.calls.length
      } finally {
        closeSpy.mockRestore()
      }
      expect(closeCount).toBe(0)
    },
  )

  it('rejects traversal, absolute, Windows, and URI filenames without opening an outside sentinel', async () => {
    const temp = createOwnedTempDir()
    const sentinelPath = path.join(temp.path, 'sentinel.db')
    await createCurrentDatabaseFile(temp, 'sentinel', sentinelPath)
    const sentinelBytes = fs.readFileSync(sentinelPath)
    const uriPath = 'file://' + sentinelPath.replace(/\\/g, '/')
    const hostileNames = [
      '../sentinel.db',
      sentinelPath,
      path.win32.resolve(sentinelPath),
      'C:\\outside\\database.db',
      '\\\\server\\share\\database.db',
      uriPath,
    ]
    for (let index = 0; index < hostileNames.length; index += 1) {
      const fixture = await createSnapshotFixture(temp, {
        directoryName: 'hostile-' + index,
        manifestOverrides: { databaseFile: hostileNames[index] },
      })
      const closeSpy = vi.spyOn(Database.prototype, 'close')
      let closeCount = 0
      try {
        await expectFailureWithoutChanges(fixture, 'MANIFEST_INVALID')
        closeCount = closeSpy.mock.calls.length
      } finally {
        closeSpy.mockRestore()
      }
      expect(closeCount).toBe(0)
    }
    expect(fs.readFileSync(sentinelPath).equals(sentinelBytes)).toBe(true)
  })

  it.each([
    { name: 'database.db-wal' },
    { name: 'database.db-shm' },
    { name: 'database.db-journal' },
    { name: 'database.db.tmp' },
    { name: 'manifest.json.tmp' },
  ])('rejects a sidecar or unfinished artifact: $name', async ({ name }) => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, {
      extraFiles: [{ name, content: 'owned fixture artifact' }],
    })
    await expectFailureWithoutChanges(fixture, 'SNAPSHOT_DIRECTORY_INVALID')
  })

  it.each([
    { label: 'bad magic', header: 'bad-magic' as const },
    { label: 'WAL header', header: 'wal' as const },
    { label: 'short header', header: 'short' as const },
  ])('rejects a $label before opening SQLite', async ({ header }) => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { header })
    const closeSpy = vi.spyOn(Database.prototype, 'close')
    let closeCount = 0
    try {
      await expectFailureWithoutChanges(fixture, 'DATABASE_HEADER_INVALID')
      closeCount = closeSpy.mock.calls.length
    } finally {
      closeSpy.mockRestore()
    }
    expect(closeCount).toBe(0)
  })

  it.each([512, 65536])(
    'accepts a current-schema snapshot with %i-byte SQLite pages without changing files',
    async (pageSize) => {
      const diagnosticEnabled =
        process.env.GRM_SNAPSHOT_INSPECTION_DIAGNOSTIC === '1' &&
        pageSize === 65536
      const diagnosticStart = diagnosticEnabled ? performance.now() : 0
      const reportDiagnosticPhase = (phase: string): void => {
        if (!diagnosticEnabled) return
        console.error(
          '[GRM_SNAPSHOT_INSPECTION_DIAGNOSTIC] phase=' +
            phase +
            ' elapsedMs=' +
            (performance.now() - diagnosticStart).toFixed(1),
        )
      }
      reportDiagnosticPhase('start')
      const temp = createOwnedTempDir()
      const fixture = await createSnapshotFixture(temp, { databasePageSize: pageSize })
      reportDiagnosticPhase('fixture-ready')
      const before = captureDirectory(fixture.backupDirectory)
      const databaseBytes = fs.readFileSync(fixture.databasePath)
      const database = new Database(fixture.databasePath, {
        readonly: true,
        fileMustExist: true,
      })
      try {
        expect(database.pragma('page_size', { simple: true })).toBe(pageSize)
      } finally {
        if (database.open) database.close()
      }
      reportDiagnosticPhase('page-size-checked')

      const result = await inspectDatabaseSnapshotBackup({
        backupDirectory: fixture.backupDirectory,
      })
      reportDiagnosticPhase('inspect-returned')
      expect(result).toEqual({
        ok: true,
        manifest: DEFAULT_MANIFEST,
        verification: 'database-only',
        restoreReady: false,
      })
      reportDiagnosticPhase('result-checked')
      const afterDatabaseBytes = fs.readFileSync(fixture.databasePath)
      expect(afterDatabaseBytes.equals(databaseBytes)).toBe(true)
      reportDiagnosticPhase('database-bytes-checked')
      const after = captureDirectory(fixture.backupDirectory)
      expectDirectoryUnchanged(before, after)
      reportDiagnosticPhase('directory-checked')
    },
  )

  it.each([
    { label: 'zero page-size encoding', header: 'page-size-zero' as const },
    { label: '513 page-size encoding', header: 'page-size-513' as const },
  ])('rejects a $label before opening SQLite without changing files', async ({ header }) => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { header })
    const before = captureDirectory(fixture.backupDirectory)
    const databaseBytes = fs.readFileSync(fixture.databasePath)
    const closeSpy = vi.spyOn(Database.prototype, 'close')
    let closeCount = 0
    let result: ReturnType<typeof inspectDatabaseSnapshotBackup>
    try {
      result = await inspectDatabaseSnapshotBackup({
        backupDirectory: fixture.backupDirectory,
      })
      closeCount = closeSpy.mock.calls.length
    } finally {
      closeSpy.mockRestore()
    }
    expect(result!).toEqual({ ok: false, code: 'DATABASE_HEADER_INVALID' })
    expect(closeCount).toBe(0)
    expect(fs.readFileSync(fixture.databasePath).equals(databaseBytes)).toBe(true)
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
  })

  it.each(databaseShapeCases)(
    'rejects %s, including forged versions and views',
    async (_label, databaseShape, expectedCode) => {
      const temp = createOwnedTempDir()
      const fixture = await createSnapshotFixture(temp, { databaseShape })
      await expectFailureWithoutChanges(fixture, expectedCode)
    },
  )

  it('closes the read-only connection after a post-open schema rejection', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { databaseShape: 'games-view' })
    const closeSpy = vi.spyOn(Database.prototype, 'close')
    let closeCount = 0
    let result: ReturnType<typeof inspectDatabaseSnapshotBackup>
    try {
      result = await inspectDatabaseSnapshotBackup({
        backupDirectory: fixture.backupDirectory,
      })
      closeCount = closeSpy.mock.calls.length
    } finally {
      closeSpy.mockRestore()
    }
    expect(result!).toEqual({ ok: false, code: 'DATABASE_SCHEMA_INVALID' })
    expect(closeCount).toBe(1)
  })

  it('rejects a database whose user_version differs from the manifest', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { databaseVersion: 7 })
    await expectFailureWithoutChanges(fixture, 'DATABASE_VERSION_MISMATCH')
  })

  it('rejects a truncated physical file without changing snapshot files', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { truncateLastByte: true })
    const before = captureDirectory(fixture.backupDirectory)
    const result = await inspectDatabaseSnapshotBackup({
      backupDirectory: fixture.backupDirectory,
    })
    expect(result.ok).toBe(false)
    if (result.ok === false) expect(result.code).toBe('DATABASE_INTEGRITY_FAILED')
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
    expect(JSON.stringify(result)).not.toContain(fixture.backupDirectory)
  })

  it('rejects a symlinked database file and preserves the outside sentinel', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { database: false })
    const sentinelPath = path.join(temp.path, 'outside-database.db')
    await createCurrentDatabaseFile(temp, 'outside-database', sentinelPath)
    const sentinelBytes = fs.readFileSync(sentinelPath)
    if (!tryCreateSymlink(sentinelPath, fixture.databasePath, 'file')) return

    const before = captureDirectory(fixture.backupDirectory)
    const result = await inspectDatabaseSnapshotBackup({
      backupDirectory: fixture.backupDirectory,
    })
    expect(result).toEqual({ ok: false, code: 'SNAPSHOT_DIRECTORY_INVALID' })
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
    expect(fs.readFileSync(sentinelPath).equals(sentinelBytes)).toBe(true)
  })

  it('rejects a symlinked manifest file', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp, { omitManifest: true })
    const outsideManifest = temp.writeFile(
      'outside-manifest.json',
      JSON.stringify(DEFAULT_MANIFEST),
    )
    if (!tryCreateSymlink(outsideManifest, fixture.manifestPath, 'file')) return

    const before = captureDirectory(fixture.backupDirectory)
    const result = await inspectDatabaseSnapshotBackup({
      backupDirectory: fixture.backupDirectory,
    })
    expect(result).toEqual({ ok: false, code: 'SNAPSHOT_DIRECTORY_INVALID' })
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
  })

  it('rejects a symlink or junction used as the selected backup directory', async () => {
    const temp = createOwnedTempDir()
    const fixture = await createSnapshotFixture(temp)
    const linkPath = path.join(temp.path, 'selected-directory-link')
    const type = process.platform === 'win32' ? 'junction' : 'dir'
    if (!tryCreateSymlink(fixture.backupDirectory, linkPath, type)) return

    const before = captureDirectory(fixture.backupDirectory)
    const result = await inspectDatabaseSnapshotBackup({ backupDirectory: linkPath })
    expect(result).toEqual({ ok: false, code: 'BACKUP_DIRECTORY_INVALID' })
    expectDirectoryUnchanged(before, captureDirectory(fixture.backupDirectory))
  })
})

