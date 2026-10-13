// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type ReadonlyDatabaseOptions = {
  readonly?: boolean
  fileMustExist?: boolean
}

type DatabaseConstructor = new (
  databasePath: string,
  options?: ReadonlyDatabaseOptions,
) => Database.Database

type PreparationInput = {
  backupDirectory: string
  stagingDirectory: string
  signal?: AbortSignal
}

type PreparationResult =
  | {
      ok: true
      schemaVersion: number
      verification: 'database-only-preparation'
      restoreReady: false
    }
  | {
      ok: false
      code: string
      stagingCreated: boolean
    }

type PreparationService = {
  prepare: (input: unknown) => Promise<PreparationResult>
}

type SnapshotResult =
  | {
      ok: true
      backupDirectory: string
      manifest: Record<string, unknown>
    }
  | {
      ok: false
      code: string
    }

type SnapshotInspection =
  | {
      ok: true
      manifest: Record<string, unknown>
      verification: 'database-only'
      restoreReady: false
    }
  | {
      ok: false
      code: string
    }

type MigrationResult = {
  ok: boolean
  code?: string
}

type OpenAttempt = {
  databasePath: string
  openOrdinal: number
  options: ReadonlyDatabaseOptions | undefined
}

type DatabaseRecord = OpenAttempt & {
  database: Database.Database
  closeCalls: number
  backupCalls: number
}

type NativeBackupResult = Awaited<ReturnType<Database.Database['backup']>>

type DatabaseHooks = {
  beforeOpen?: (attempt: OpenAttempt) => void
  afterClose?: (record: DatabaseRecord) => void
  closeError?: (record: DatabaseRecord) => Error | undefined
  backup?: (
    record: DatabaseRecord,
    destination: string,
    runNativeBackup: () => Promise<NativeBackupResult>,
  ) => Promise<NativeBackupResult>
}

type DatabaseInstrumentation = {
  Database: DatabaseConstructor
  attempts: OpenAttempt[]
  records: DatabaseRecord[]
}

type Harness = DatabaseInstrumentation & {
  service: PreparationService
  resolveDatabasePath: () => unknown
}

type Scenario = {
  targetPath: string
  selectedSourcePath: string
  backupDirectory: string
  selectedDatabasePath: string
  manifestPath: string
}

type DatabaseRows = {
  game: { id: string; jsonData: string } | undefined
  settings: { id: string; jsonData: string } | undefined
  user: { id: string; jsonData: string } | undefined
  page: { id: string; name: string } | undefined
  tag: {
    resourceId: string
    resourceType: string
    tagDisplay: string
    tagCanonical: string
  } | undefined
}

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const path = require('node:path') as typeof import('node:path')

const { createDatabaseRestorePreparation } = require(
  '../../../electron/services/database-restore-preparation',
) as {
  createDatabaseRestorePreparation: (dependencies: unknown) => PreparationService
}
const { createDatabaseSnapshotBackup } = require(
  '../../../electron/services/database-snapshot-backup',
) as {
  createDatabaseSnapshotBackup: (input: {
    database: Database.Database
    targetDirectory: string
    nowFn: () => Date
  }) => Promise<SnapshotResult>
}
const { inspectDatabaseSnapshotBackup } = require(
  '../../../electron/services/database-snapshot-inspection',
) as {
  inspectDatabaseSnapshotBackup: (input: {
    backupDirectory: string
  }) => SnapshotInspection
}
const { runMigrations } = require(
  '../../../electron/database/migrations/migration-runner',
) as {
  runMigrations: (
    database: Database.Database,
    options: { backupDir: string },
  ) => Promise<MigrationResult>
}
const { getLatestVersion } = require('../../../electron/database/migrations') as {
  getLatestVersion: () => number
}

const LATEST_SCHEMA_VERSION = getLatestVersion()
const SNAPSHOT_TIME = new Date('2026-10-09T06:00:00.000Z')

let tempDir: TempDir
let liveDatabases: Database.Database[]

function trackDatabase(database: Database.Database): Database.Database {
  liveDatabases.push(database)
  return database
}

function pathKey(databasePath: string): string {
  return path.resolve(databasePath).toLowerCase()
}

function createDatabaseInstrumentation(hooks: DatabaseHooks = {}): DatabaseInstrumentation {
  const attempts: OpenAttempt[] = []
  const records: DatabaseRecord[] = []
  const openOrdinals = new Map<string, number>()

  const WrappedDatabase = function (
    databasePath: string,
    options?: ReadonlyDatabaseOptions,
  ): Database.Database {
    const key = pathKey(databasePath)
    const openOrdinal = (openOrdinals.get(key) || 0) + 1
    openOrdinals.set(key, openOrdinal)
    const attempt: OpenAttempt = {
      databasePath,
      openOrdinal,
      options: options
        ? { readonly: options.readonly, fileMustExist: options.fileMustExist }
        : undefined,
    }
    attempts.push(attempt)
    if (hooks.beforeOpen) hooks.beforeOpen(attempt)

    const database = trackDatabase(new Database(databasePath, options))
    const record: DatabaseRecord = {
      ...attempt,
      database,
      closeCalls: 0,
      backupCalls: 0,
    }
    records.push(record)

    const nativeClose = database.close.bind(database)
    Object.defineProperty(database, 'close', {
      configurable: true,
      value: () => {
        record.closeCalls += 1
        nativeClose()
        if (hooks.afterClose) hooks.afterClose(record)
        const error = hooks.closeError ? hooks.closeError(record) : undefined
        if (error) throw error
      },
    })

    const nativeBackup = database.backup.bind(database)
    Object.defineProperty(database, 'backup', {
      configurable: true,
      value: (destination: string) => {
        record.backupCalls += 1
        const runNativeBackup = () => nativeBackup(destination)
        if (hooks.backup) {
          return hooks.backup(record, destination, runNativeBackup)
        }
        return runNativeBackup()
      },
    })

    return database
  } as unknown as DatabaseConstructor

  return { Database: WrappedDatabase, attempts, records }
}

function createHarness(
  targetPath: string,
  hooks: DatabaseHooks = {},
  resolveDatabasePath: () => unknown = () => targetPath,
  nowFn: () => Date | string | number = () => SNAPSHOT_TIME,
): Harness {
  const instrumentation = createDatabaseInstrumentation(hooks)
  const service = createDatabaseRestorePreparation({
    Database: instrumentation.Database,
    resolveDatabasePath,
    nowFn,
  })
  return { ...instrumentation, service, resolveDatabasePath }
}

function createInput(
  backupDirectory: string,
  stagingDirectory: string,
  signal?: AbortSignal,
): Readonly<PreparationInput> {
  return Object.freeze(
    signal
      ? { backupDirectory, stagingDirectory, signal }
      : { backupDirectory, stagingDirectory },
  )
}

function expectFailure(
  result: PreparationResult,
  code: string,
  stagingCreated: boolean,
): void {
  expect(result).toEqual({ ok: false, code, stagingCreated })
}

function expectFactoryFailure(error: unknown): void {
  expect(error).toBeInstanceOf(Error)
  if (!(error instanceof Error)) {
    throw new Error('Expected a fixed restore preparation factory error')
  }
  expect(error.message).toBe('RESTORE_PREPARATION_UNAVAILABLE')
  expect((error as { code?: unknown }).code).toBe('RESTORE_PREPARATION_UNAVAILABLE')
}

async function createMigratedDatabase(
  relativePath: string,
  label: string,
  mediaPath?: string,
): Promise<string> {
  const databasePath = path.join(tempDir.path, relativePath)
  const parent = path.dirname(databasePath)
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true })

  const database = trackDatabase(new Database(databasePath))
  try {
    const migrationResult = await runMigrations(database, {
      backupDir: tempDir.mkdir('migration-' + label),
    })
    if (!migrationResult.ok) {
      throw new Error('Owned current-schema migration fixture failed')
    }

    const gameId = 'game-' + label
    const game = {
      id: gameId,
      title: label,
      userId: 'user-' + label,
      ...(mediaPath ? { coverPath: mediaPath } : {}),
    }
    const settings = { sentinel: label, theme: label + '-theme' }
    const user = {
      sentinel: label,
      userId: 'user-' + label,
      name: label + ' user',
    }

    database.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run(
      gameId,
      JSON.stringify(game),
    )
    database.prepare('INSERT INTO settings (id, jsonData) VALUES (?, ?)').run(
      'main',
      JSON.stringify(settings),
    )
    database.prepare('INSERT INTO "user" (id, jsonData) VALUES (?, ?)').run(
      'main',
      JSON.stringify(user),
    )
    database.prepare('INSERT INTO pages (id, name) VALUES (?, ?)').run(
      'page-' + label,
      label + ' page',
    )
    database.prepare(
      'INSERT INTO resource_tags ' +
        '(entityKind, resourceType, resourceId, tagDisplay, tagCanonical) ' +
        'VALUES (?, ?, ?, ?, ?)',
    ).run('resource', 'games', gameId, label + ' tag', label + '-tag')

    return databasePath
  } finally {
    if (database.open) database.close()
  }
}

async function createSnapshot(
  sourcePath: string,
  backupDirectory: string,
): Promise<void> {
  const database = trackDatabase(new Database(sourcePath))
  try {
    const result = await createDatabaseSnapshotBackup({
      database,
      targetDirectory: backupDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })
    if (!result.ok) {
      throw new Error('Owned selected snapshot fixture failed')
    }
  } finally {
    if (database.open) database.close()
  }
}

async function createScenario(mediaPath?: string): Promise<Scenario> {
  const targetPath = await createMigratedDatabase(
    'current-source/current.db',
    'current',
  )
  const selectedSourcePath = await createMigratedDatabase(
    'selected-source/selected.db',
    'selected',
    mediaPath,
  )
  const backupDirectory = path.join(tempDir.path, 'selected-snapshot')
  await createSnapshot(selectedSourcePath, backupDirectory)
  return {
    targetPath,
    selectedSourcePath,
    backupDirectory,
    selectedDatabasePath: path.join(backupDirectory, 'database.db'),
    manifestPath: path.join(backupDirectory, 'manifest.json'),
  }
}

function readRowsForLabel(databasePath: string, label: string): DatabaseRows {
  const database = trackDatabase(
    new Database(databasePath, { readonly: true, fileMustExist: true }),
  )
  try {
    return {
      game: database.prepare(
        'SELECT id, jsonData FROM games WHERE id = ?',
      ).get('game-' + label) as DatabaseRows['game'],
      settings: database.prepare(
        'SELECT id, jsonData FROM settings WHERE id = ?',
      ).get('main') as DatabaseRows['settings'],
      user: database.prepare(
        'SELECT id, jsonData FROM "user" WHERE id = ?',
      ).get('main') as DatabaseRows['user'],
      page: database.prepare(
        'SELECT id, name FROM pages WHERE id = ?',
      ).get('page-' + label) as DatabaseRows['page'],
      tag: database.prepare(
        'SELECT resourceId, resourceType, tagDisplay, tagCanonical ' +
          'FROM resource_tags WHERE resourceId = ?',
      ).get('game-' + label) as DatabaseRows['tag'],
    }
  } finally {
    if (database.open) database.close()
  }
}

function readonlyLeaseRecords(harness: Harness, scenario: Scenario): DatabaseRecord[] {
  const expectedPaths = new Set([
    pathKey(scenario.targetPath),
    pathKey(scenario.selectedDatabasePath),
  ])
  return harness.records.filter(
    (record) =>
      expectedPaths.has(pathKey(record.databasePath)) &&
      record.openOrdinal === 2,
  )
}

function expectAllLeaseHandlesClosed(harness: Harness, scenario: Scenario): void {
  const leases = readonlyLeaseRecords(harness, scenario)
  expect(leases).toHaveLength(2)
  for (const lease of leases) {
    expect(lease.options).toEqual({ readonly: true, fileMustExist: true })
    expect(lease.closeCalls).toBe(1)
    expect(lease.database.open).toBe(false)
  }
}

function sortedEntries(directoryPath: string): string[] {
  return fs.readdirSync(directoryPath).sort()
}

function expectBytesEqual(actual: Buffer, expected: Buffer): void {
  expect(actual.length).toBe(expected.length)
  expect(actual.equals(expected)).toBe(true)
}

function expectBytesChanged(actual: Buffer, expected: Buffer): void {
  expect(actual.length !== expected.length || !actual.equals(expected)).toBe(true)
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolvePromise: () => void = () => {
    throw new Error('Deferred gate was not initialized')
  }
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve
  })
  return { promise, resolve: () => resolvePromise() }
}

beforeEach(() => {
  tempDir = createTempDir()
  liveDatabases = []
})

afterEach(() => {
  try {
    for (const database of liveDatabases) {
      if (database.open) {
        try {
          database.close()
        } catch (_) {
          // Continue closing the remaining owned fixture handles.
        }
      }
    }
  } finally {
    try {
      vi.restoreAllMocks()
    } finally {
      tempDir.cleanup()
    }
  }
})

describe('createDatabaseRestorePreparation', () => {
  it('prepares distinct rollback and candidate snapshots and preserves both inputs', async () => {
    const externalMediaPath = tempDir.writeFile(
      'external-media/selected-cover.bin',
      Buffer.from('owned external media'),
    )
    const scenario = await createScenario(externalMediaPath)
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedSourceBytes = fs.readFileSync(scenario.selectedSourcePath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const stagingDirectory = path.join(tempDir.path, 'prepared')
    const resolver = vi.fn(() => scenario.targetPath)
    const nowFn = vi.fn(() => SNAPSHOT_TIME)
    const harness = createHarness(scenario.targetPath, {}, resolver, nowFn)

    const result = await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    )

    expect(result).toEqual({
      ok: true,
      schemaVersion: LATEST_SCHEMA_VERSION,
      verification: 'database-only-preparation',
      restoreReady: false,
    })
    expect(resolver).toHaveBeenCalledTimes(1)
    expect(nowFn).toHaveBeenCalledTimes(2)
    expect(sortedEntries(stagingDirectory)).toEqual(['candidate', 'rollback'])
    expect(sortedEntries(path.join(stagingDirectory, 'candidate'))).toEqual([
      'database.db',
      'manifest.json',
    ])
    expect(sortedEntries(path.join(stagingDirectory, 'rollback'))).toEqual([
      'database.db',
      'manifest.json',
    ])
    expect(inspectDatabaseSnapshotBackup({
      backupDirectory: path.join(stagingDirectory, 'candidate'),
    })).toMatchObject({ ok: true, verification: 'database-only', restoreReady: false })
    expect(inspectDatabaseSnapshotBackup({
      backupDirectory: path.join(stagingDirectory, 'rollback'),
    })).toMatchObject({ ok: true, verification: 'database-only', restoreReady: false })

    expect(readRowsForLabel(
      path.join(stagingDirectory, 'candidate', 'database.db'),
      'selected',
    )).toEqual({
      game: {
        id: 'game-selected',
        jsonData: JSON.stringify({
          id: 'game-selected',
          title: 'selected',
          userId: 'user-selected',
          coverPath: externalMediaPath,
        }),
      },
      settings: {
        id: 'main',
        jsonData: '{"sentinel":"selected","theme":"selected-theme"}',
      },
      user: {
        id: 'main',
        jsonData: '{"sentinel":"selected","userId":"user-selected","name":"selected user"}',
      },
      page: { id: 'page-selected', name: 'selected page' },
      tag: {
        resourceId: 'game-selected',
        resourceType: 'games',
        tagDisplay: 'selected tag',
        tagCanonical: 'selected-tag',
      },
    })
    expect(readRowsForLabel(
      path.join(stagingDirectory, 'rollback', 'database.db'),
      'current',
    )).toEqual({
      game: {
        id: 'game-current',
        jsonData: '{"id":"game-current","title":"current","userId":"user-current"}',
      },
      settings: {
        id: 'main',
        jsonData: '{"sentinel":"current","theme":"current-theme"}',
      },
      user: {
        id: 'main',
        jsonData: '{"sentinel":"current","userId":"user-current","name":"current user"}',
      },
      page: { id: 'page-current', name: 'current page' },
      tag: {
        resourceId: 'game-current',
        resourceType: 'games',
        tagDisplay: 'current tag',
        tagCanonical: 'current-tag',
      },
    })
    expect(fs.existsSync(path.join(stagingDirectory, 'candidate', 'selected-cover.bin'))).toBe(false)
    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedSourcePath), selectedSourceBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('rejects invalid factory dependencies and throwing accessors before any I/O', () => {
    const resolver = vi.fn(() => 'C:\\owned\\database.db')
    const nowFn = vi.fn(() => SNAPSHOT_TIME)
    const instrumentation = createDatabaseInstrumentation()
    const io = {
      lstat: vi.spyOn(fs, 'lstatSync'),
      realpath: vi.spyOn(fs.realpathSync, 'native'),
      readdir: vi.spyOn(fs, 'readdirSync'),
      open: vi.spyOn(fs, 'openSync'),
      read: vi.spyOn(fs, 'readFileSync'),
      exists: vi.spyOn(fs, 'existsSync'),
      stat: vi.spyOn(fs, 'statSync'),
      mkdir: vi.spyOn(fs, 'mkdirSync'),
      write: vi.spyOn(fs, 'writeFileSync'),
      link: vi.spyOn(fs, 'linkSync'),
      rename: vi.spyOn(fs, 'renameSync'),
      unlink: vi.spyOn(fs, 'unlinkSync'),
      remove: vi.spyOn(fs, 'rmSync'),
      rmdir: vi.spyOn(fs, 'rmdirSync'),
    }
    const throwingDependency = Object.defineProperty({}, 'Database', {
      enumerable: true,
      get() {
        throw new Error('private dependency getter')
      },
    })
    const invalidDependencies: unknown[] = [
      null,
      { Database: 1, resolveDatabasePath: resolver },
      { Database: 1, resolveDatabasePath: resolver, nowFn },
      { Database: instrumentation.Database, resolveDatabasePath: 1 },
      { Database: instrumentation.Database, resolveDatabasePath: resolver, nowFn: 1 },
      throwingDependency,
    ]

    try {
      for (const dependencies of invalidDependencies) {
        let caught: unknown
        try {
          createDatabaseRestorePreparation(dependencies)
        } catch (error) {
          caught = error
        }
        expectFactoryFailure(caught)
      }
      expect(resolver).not.toHaveBeenCalled()
      expect(nowFn).not.toHaveBeenCalled()
      expect(instrumentation.attempts).toHaveLength(0)
      expect(io.lstat).not.toHaveBeenCalled()
      expect(io.realpath).not.toHaveBeenCalled()
      expect(io.readdir).not.toHaveBeenCalled()
      expect(io.open).not.toHaveBeenCalled()
      expect(io.read).not.toHaveBeenCalled()
      expect(io.exists).not.toHaveBeenCalled()
      expect(io.stat).not.toHaveBeenCalled()
      expect(io.mkdir).not.toHaveBeenCalled()
      expect(io.write).not.toHaveBeenCalled()
      expect(io.link).not.toHaveBeenCalled()
      expect(io.rename).not.toHaveBeenCalled()
      expect(io.unlink).not.toHaveBeenCalled()
      expect(io.remove).not.toHaveBeenCalled()
      expect(io.rmdir).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('rejects malformed input properties and paths without resolving or writing', async () => {
    const scenario = await createScenario()
    let getterCalls = 0
    const accessorInput: object = Object.defineProperties({}, {
      backupDirectory: {
        enumerable: true,
        get() {
          getterCalls += 1
          throw new Error('private input getter')
        },
      },
      stagingDirectory: {
        enumerable: true,
        value: path.join(tempDir.path, 'accessor-stage'),
      },
    })
    const symbolInput = {
      backupDirectory: scenario.backupDirectory,
      stagingDirectory: path.join(tempDir.path, 'symbol-stage'),
      [Symbol('extra')]: true,
    }
    const extraInput = {
      backupDirectory: scenario.backupDirectory,
      stagingDirectory: path.join(tempDir.path, 'extra-stage'),
      extra: true,
    }
    class InputClass {
      backupDirectory = scenario.backupDirectory
      stagingDirectory = path.join(tempDir.path, 'class-stage')
    }
    const invalidInputs: unknown[] = [
      accessorInput,
      symbolInput,
      extraInput,
      new InputClass(),
      [],
      { backupDirectory: '', stagingDirectory: path.join(tempDir.path, 'empty-backup') },
      { backupDirectory: 'relative-backup', stagingDirectory: path.join(tempDir.path, 'relative-backup-stage') },
      { backupDirectory: scenario.backupDirectory, stagingDirectory: 'relative-stage' },
      { backupDirectory: scenario.backupDirectory + '\u0000tail', stagingDirectory: path.join(tempDir.path, 'nul-backup-stage') },
      { backupDirectory: scenario.backupDirectory, stagingDirectory: path.join(tempDir.path, 'padded-stage') + ' ' },
      {
        backupDirectory: scenario.backupDirectory,
        stagingDirectory: path.join(tempDir.path, 'fake-signal-stage'),
        signal: { aborted: false },
      },
    ]
    const resolver = vi.fn(() => scenario.targetPath)
    const harness = createHarness(scenario.targetPath, {}, resolver)
    const fsCalls = {
      lstat: vi.spyOn(fs, 'lstatSync'),
      realpath: vi.spyOn(fs.realpathSync, 'native'),
      readdir: vi.spyOn(fs, 'readdirSync'),
      open: vi.spyOn(fs, 'openSync'),
      mkdir: vi.spyOn(fs, 'mkdirSync'),
      write: vi.spyOn(fs, 'writeFileSync'),
      link: vi.spyOn(fs, 'linkSync'),
      rename: vi.spyOn(fs, 'renameSync'),
      unlink: vi.spyOn(fs, 'unlinkSync'),
      remove: vi.spyOn(fs, 'rmSync'),
    }

    try {
      for (const input of invalidInputs) {
        expectFailure(await harness.service.prepare(input), 'INVALID_ARGUMENT', false)
      }
      expect(getterCalls).toBe(0)
      expect(resolver).not.toHaveBeenCalled()
      expect(harness.attempts).toHaveLength(0)
      expect(fsCalls.lstat).not.toHaveBeenCalled()
      expect(fsCalls.realpath).not.toHaveBeenCalled()
      expect(fsCalls.readdir).not.toHaveBeenCalled()
      expect(fsCalls.open).not.toHaveBeenCalled()
      expect(fsCalls.mkdir).not.toHaveBeenCalled()
      expect(fsCalls.write).not.toHaveBeenCalled()
      expect(fsCalls.link).not.toHaveBeenCalled()
      expect(fsCalls.rename).not.toHaveBeenCalled()
      expect(fsCalls.unlink).not.toHaveBeenCalled()
      expect(fsCalls.remove).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('preserves a pre-existing staging directory or file and opens no source lease', async () => {
    const scenario = await createScenario()
    const existingDirectory = tempDir.mkdir('existing-staging-directory')
    const directorySentinel = tempDir.writeFile(
      'existing-staging-directory/sentinel.txt',
      Buffer.from('keep directory sentinel'),
    )
    const existingFile = tempDir.writeFile(
      'existing-staging-file',
      Buffer.from('keep file sentinel'),
    )
    const directoryBytes = fs.readFileSync(directorySentinel)
    const fileBytes = fs.readFileSync(existingFile)
    const resolver = vi.fn(() => scenario.targetPath)
    const harness = createHarness(scenario.targetPath, {}, resolver)

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, existingDirectory),
    ), 'STAGING_EXISTS', false)
    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, existingFile),
    ), 'STAGING_EXISTS', false)

    expect(resolver).not.toHaveBeenCalled()
    expect(harness.attempts).toHaveLength(0)
    expect(sortedEntries(existingDirectory)).toEqual(['sentinel.txt'])
    expectBytesEqual(fs.readFileSync(directorySentinel), directoryBytes)
    expectBytesEqual(fs.readFileSync(existingFile), fileBytes)
  })

  it('rejects a staging path inside the selected snapshot without changing its files', async () => {
    const scenario = await createScenario()
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const stagingDirectory = path.join(scenario.backupDirectory, 'nested-staging')
    const harness = createHarness(scenario.targetPath)

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'STAGING_INVALID', false)

    expect(fs.existsSync(stagingDirectory)).toBe(false)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expect(harness.records.filter((record) => record.openOrdinal === 2)).toHaveLength(0)
  })

  it('rejects a staging parent reached through an owned directory junction', async () => {
    const scenario = await createScenario()
    const realParent = tempDir.mkdir('ordinary-staging-parent')
    const junctionParent = path.join(tempDir.path, 'owned-staging-junction')
    fs.symlinkSync(realParent, junctionParent, 'junction')
    const stagingDirectory = path.join(junctionParent, 'new-staging')
    const harness = createHarness(scenario.targetPath)

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'STAGING_INVALID', false)

    expect(fs.existsSync(stagingDirectory)).toBe(false)
    expect(fs.readdirSync(realParent)).toEqual([])
    expect(harness.records.filter((record) => record.openOrdinal === 2)).toHaveLength(0)
  })

  it('rejects an invalid selected snapshot before creating the staging root', async () => {
    const scenario = await createScenario()
    const invalidManifest = Buffer.from('not a snapshot manifest', 'utf8')
    fs.writeFileSync(scenario.manifestPath, invalidManifest)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const stagingDirectory = path.join(tempDir.path, 'invalid-snapshot-staging')
    const harness = createHarness(scenario.targetPath)

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'INVALID_SNAPSHOT', false)

    expect(fs.existsSync(stagingDirectory)).toBe(false)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expect(harness.records.filter((record) => record.openOrdinal === 2)).toHaveLength(0)
  })

  it('maps a throwing resolver and a missing target to INVALID_TARGET without a fallback', async () => {
    const scenario = await createScenario()
    const missingPath = path.join(tempDir.path, 'missing-source', 'database.db')
    let resolverCalls = 0
    const resolver = vi.fn(() => {
      resolverCalls += 1
      if (resolverCalls === 1) throw new Error('private resolver detail')
      return missingPath
    })
    const harness = createHarness(scenario.targetPath, {}, resolver)
    const firstStage = path.join(tempDir.path, 'resolver-failure-staging')
    const secondStage = path.join(tempDir.path, 'missing-target-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, firstStage),
    ), 'INVALID_TARGET', false)
    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, secondStage),
    ), 'INVALID_TARGET', false)

    expect(resolver).toHaveBeenCalledTimes(2)
    expect(fs.existsSync(missingPath)).toBe(false)
    expect(fs.existsSync(firstStage)).toBe(false)
    expect(fs.existsSync(secondStage)).toBe(false)
    expect(harness.records.filter((record) => record.openOrdinal === 2)).toHaveLength(0)
  })

  it('rejects target sidecars and WAL journal headers without deleting source files', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const sidecarPath = scenario.targetPath + '-wal'
    const sidecarBytes = Buffer.from('owned target WAL sidecar')
    fs.writeFileSync(sidecarPath, sidecarBytes)

    const walTargetPath = await createMigratedDatabase(
      'wal-source/wal.db',
      'wal-target',
    )
    const walDatabase = trackDatabase(new Database(walTargetPath))
    try {
      expect(walDatabase.pragma('journal_mode = WAL', { simple: true })).toBe('wal')
    } finally {
      if (walDatabase.open) walDatabase.close()
    }
    const walHeader = fs.readFileSync(walTargetPath).subarray(18, 20)
    expect(walHeader).toEqual(Buffer.from([2, 2]))
    expect(fs.existsSync(walTargetPath + '-wal')).toBe(false)
    expect(fs.existsSync(walTargetPath + '-shm')).toBe(false)
    expect(fs.existsSync(walTargetPath + '-journal')).toBe(false)

    let resolveCount = 0
    const resolver = vi.fn(() => {
      resolveCount += 1
      return resolveCount === 1 ? scenario.targetPath : walTargetPath
    })
    const harness = createHarness(scenario.targetPath, {}, resolver)

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, path.join(tempDir.path, 'sidecar-stage')),
    ), 'INVALID_TARGET', false)
    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, path.join(tempDir.path, 'wal-header-stage')),
    ), 'INVALID_TARGET', false)

    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(sidecarPath), sidecarBytes)
    expect(fs.readFileSync(walTargetPath).subarray(18, 20)).toEqual(Buffer.from([2, 2]))
    expect(fs.existsSync(path.join(tempDir.path, 'sidecar-stage'))).toBe(false)
    expect(fs.existsSync(path.join(tempDir.path, 'wal-header-stage'))).toBe(false)
  })

  it('maps a second target source-lease constructor failure and closes probe handles', async () => {
    const scenario = await createScenario()
    const harness = createHarness(scenario.targetPath, {
      beforeOpen: (attempt) => {
        if (
          pathKey(attempt.databasePath) === pathKey(scenario.targetPath) &&
          attempt.openOrdinal === 2
        ) {
          throw new Error('private target source open detail')
        }
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'target-open-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'SOURCE_OPEN_FAILED', false)

    expect(harness.attempts.filter(
      (attempt) => pathKey(attempt.databasePath) === pathKey(scenario.targetPath),
    )).toHaveLength(2)
    expect(harness.records.every((record) => !record.database.open)).toBe(true)
    expect(harness.records.every((record) => record.closeCalls === 1)).toBe(true)
    expect(fs.existsSync(stagingDirectory)).toBe(false)
  })

  it('closes the target lease when the second selected source lease cannot open', async () => {
    const scenario = await createScenario()
    const harness = createHarness(scenario.targetPath, {
      beforeOpen: (attempt) => {
        if (
          pathKey(attempt.databasePath) === pathKey(scenario.selectedDatabasePath) &&
          attempt.openOrdinal === 2
        ) {
          throw new Error('private selected source open detail')
        }
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'selected-open-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'SOURCE_OPEN_FAILED', false)

    const targetLease = harness.records.find(
      (record) =>
        pathKey(record.databasePath) === pathKey(scenario.targetPath) &&
        record.openOrdinal === 2,
    )
    expect(targetLease).toBeDefined()
    expect(targetLease?.closeCalls).toBe(1)
    expect(targetLease?.database.open).toBe(false)
    expect(harness.records.every((record) => !record.database.open)).toBe(true)
    expect(fs.existsSync(stagingDirectory)).toBe(false)
  })

  it('maps an owned staging-root mkdir failure and closes both readonly source leases', async () => {
    const scenario = await createScenario()
    const stagingDirectory = path.join(tempDir.path, 'mkdir-failure-staging')
    const harness = createHarness(scenario.targetPath)
    const mkdirSpy = vi.spyOn(fs, 'mkdirSync').mockImplementation(() => {
      throw Object.assign(new Error('owned mkdir failure'), { code: 'EACCES' })
    })

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'STAGING_CREATE_FAILED', false)

    expect(mkdirSpy).toHaveBeenCalledTimes(1)
    expect(String(mkdirSpy.mock.calls[0][0])).toBe(stagingDirectory)
    expectAllLeaseHandlesClosed(harness, scenario)
    expect(fs.existsSync(stagingDirectory)).toBe(false)
  })

  it('preserves the selected source when rollback backup rejects', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        if (pathKey(record.databasePath) === pathKey(scenario.targetPath)) {
          throw new Error('private rollback backup detail')
        }
        return runNativeBackup()
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'rollback-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'ROLLBACK_PREPARATION_FAILED', true)

    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('retains a verified rollback snapshot when candidate backup rejects', async () => {
    const scenario = await createScenario()
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        if (pathKey(record.databasePath) === pathKey(scenario.selectedDatabasePath)) {
          throw new Error('private candidate backup detail')
        }
        return runNativeBackup()
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'candidate-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'CANDIDATE_PREPARATION_FAILED', true)

    expect(sortedEntries(stagingDirectory)).toEqual(['rollback'])
    expect(inspectDatabaseSnapshotBackup({
      backupDirectory: path.join(stagingDirectory, 'rollback'),
    })).toMatchObject({ ok: true, verification: 'database-only', restoreReady: false })
    expect(readRowsForLabel(
      path.join(stagingDirectory, 'rollback', 'database.db'),
      'current',
    ).game?.id).toBe('game-current')
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('preserves a foreign candidate file when candidate backup and owned cleanup fail', async () => {
    const scenario = await createScenario()
    const foreignBytes = Buffer.from('leave candidate foreign sentinel')
    let foreignPath = ''
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, destination, runNativeBackup) => {
        if (pathKey(record.databasePath) !== pathKey(scenario.selectedDatabasePath)) {
          return runNativeBackup()
        }
        await runNativeBackup()
        foreignPath = path.join(path.dirname(destination), 'foreign.txt')
        fs.writeFileSync(foreignPath, foreignBytes, { flag: 'wx', mode: 0o600 })
        throw new Error('private candidate failure after foreign file')
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'candidate-foreign-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'CANDIDATE_PREPARATION_FAILED', true)

    expectBytesEqual(fs.readFileSync(foreignPath), foreignBytes)
    expect(sortedEntries(stagingDirectory)).toEqual(['candidate', 'rollback'])
    expect(sortedEntries(path.join(stagingDirectory, 'candidate'))).toEqual(['foreign.txt'])
    expect(inspectDatabaseSnapshotBackup({
      backupDirectory: path.join(stagingDirectory, 'rollback'),
    })).toMatchObject({ ok: true, verification: 'database-only', restoreReady: false })
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('returns SOURCE_CLOSE_FAILED after trying to close the other source lease', async () => {
    const scenario = await createScenario()
    const harness = createHarness(scenario.targetPath, {
      closeError: (record) =>
        pathKey(record.databasePath) === pathKey(scenario.targetPath) &&
        record.openOrdinal === 2
          ? new Error('private close failure after native close')
          : undefined,
    })
    const stagingDirectory = path.join(tempDir.path, 'close-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'SOURCE_CLOSE_FAILED', true)

    expectAllLeaseHandlesClosed(harness, scenario)
    expect(harness.records.filter(
      (record) => record.openOrdinal === 2,
    )).toHaveLength(2)
    expect(harness.records.filter(
      (record) => record.openOrdinal === 2,
    ).every((record) => record.closeCalls === 1)).toBe(true)
  })

  it('rejects a candidate that loses required schema after SQLite backup', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, destination, runNativeBackup) => {
        const result = await runNativeBackup()
        if (pathKey(record.databasePath) === pathKey(scenario.selectedDatabasePath)) {
          const output = trackDatabase(new Database(destination))
          try {
            output.exec('DROP TABLE categories')
            expect(output.pragma('integrity_check', { simple: true })).toBe('ok')
            expect(output.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
          } finally {
            if (output.open) output.close()
          }
        }
        return result
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'candidate-schema-failure-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'PREPARATION_VERIFICATION_FAILED', true)

    expect(sortedEntries(stagingDirectory)).toEqual(['candidate', 'rollback'])
    expect(fs.existsSync(path.join(stagingDirectory, 'rollback', 'database.db'))).toBe(true)
    expect(readRowsForLabel(
      path.join(stagingDirectory, 'rollback', 'database.db'),
      'current',
    ).game?.id).toBe('game-current')
    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('detects a current-source change after rollback backup without erasing the new row', async () => {
    const scenario = await createScenario()
    const originalBytes = fs.readFileSync(scenario.targetPath)
    const writerLabel = 'external-writer'
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        const result = await runNativeBackup()
        if (
          pathKey(record.databasePath) === pathKey(scenario.targetPath) &&
          record.backupCalls === 1
        ) {
          const writer = trackDatabase(new Database(scenario.targetPath))
          try {
            writer.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run(
              'game-' + writerLabel,
              JSON.stringify({
                id: 'game-' + writerLabel,
                title: writerLabel,
                userId: 'user-' + writerLabel,
                payload: 'x'.repeat(4096),
              }),
            )
          } finally {
            if (writer.open) writer.close()
          }
        }
        return result
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'source-changed-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'SOURCE_CHANGED', true)

    expectBytesChanged(fs.readFileSync(scenario.targetPath), originalBytes)
    expect(readRowsForLabel(scenario.targetPath, writerLabel).game?.id).toBe(
      'game-' + writerLabel,
    )
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('detects selected database replacement after its lease closes and preserves both files', async () => {
    const scenario = await createScenario()
    const originalSelectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const replacementSource = await createMigratedDatabase(
      'replacement-source/replacement.db',
      'replacement',
    )
    const replacementBytes = fs.readFileSync(replacementSource)
    const displacedSelectedPath = path.join(tempDir.path, 'displaced-selected.db')
    let replaced = false
    const harness = createHarness(scenario.targetPath, {
      afterClose: (record) => {
        if (
          !replaced &&
          pathKey(record.databasePath) === pathKey(scenario.selectedDatabasePath) &&
          record.openOrdinal === 2
        ) {
          fs.renameSync(scenario.selectedDatabasePath, displacedSelectedPath)
          fs.renameSync(replacementSource, scenario.selectedDatabasePath)
          replaced = true
        }
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'selected-changed-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory),
    ), 'SOURCE_CHANGED', true)

    expect(replaced).toBe(true)
    expectBytesEqual(fs.readFileSync(displacedSelectedPath), originalSelectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), replacementBytes)
    expect(fs.existsSync(scenario.manifestPath)).toBe(true)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('detects staging-root replacement during rollback backup without touching the foreign root', async () => {
    const scenario = await createScenario()
    const stagingDirectory = path.join(tempDir.path, 'replaceable-staging')
    const displacedRoot = path.join(tempDir.path, 'displaced-staging')
    const foreignBytes = Buffer.from('foreign staging root')
    const entered = createDeferred()
    const release = createDeferred()
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        const result = await runNativeBackup()
        if (
          pathKey(record.databasePath) === pathKey(scenario.targetPath) &&
          record.backupCalls === 1
        ) {
          entered.resolve()
          await release.promise
        }
        return result
      },
    })
    let preparePromise: Promise<PreparationResult> | undefined

    try {
      preparePromise = harness.service.prepare(
        createInput(scenario.backupDirectory, stagingDirectory),
      )
      await entered.promise
      fs.renameSync(stagingDirectory, displacedRoot)
      fs.mkdirSync(stagingDirectory)
      fs.writeFileSync(path.join(stagingDirectory, 'foreign.txt'), foreignBytes)
      release.resolve()
      expectFailure(await preparePromise, 'STAGING_CHANGED', true)
    } finally {
      release.resolve()
      if (preparePromise) await preparePromise
    }

    expectBytesEqual(fs.readFileSync(path.join(stagingDirectory, 'foreign.txt')), foreignBytes)
    expect(sortedEntries(stagingDirectory)).toEqual(['foreign.txt'])
    expect(fs.existsSync(displacedRoot)).toBe(true)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('returns CANCELLED before resolving paths or observing files for an already-aborted signal', async () => {
    const scenario = await createScenario()
    const controller = new AbortController()
    controller.abort()
    const resolver = vi.fn(() => scenario.targetPath)
    const harness = createHarness(scenario.targetPath, {}, resolver)
    const io = {
      lstat: vi.spyOn(fs, 'lstatSync'),
      realpath: vi.spyOn(fs.realpathSync, 'native'),
      readdir: vi.spyOn(fs, 'readdirSync'),
      open: vi.spyOn(fs, 'openSync'),
      mkdir: vi.spyOn(fs, 'mkdirSync'),
      write: vi.spyOn(fs, 'writeFileSync'),
    }
    const stagingDirectory = path.join(tempDir.path, 'already-cancelled-staging')

    try {
      expectFailure(await harness.service.prepare(
        createInput(scenario.backupDirectory, stagingDirectory, controller.signal),
      ), 'CANCELLED', false)
      expect(resolver).not.toHaveBeenCalled()
      expect(harness.attempts).toHaveLength(0)
      expect(io.lstat).not.toHaveBeenCalled()
      expect(io.realpath).not.toHaveBeenCalled()
      expect(io.readdir).not.toHaveBeenCalled()
      expect(io.open).not.toHaveBeenCalled()
      expect(io.mkdir).not.toHaveBeenCalled()
      expect(io.write).not.toHaveBeenCalled()
      expect(fs.existsSync(stagingDirectory)).toBe(false)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('drains rollback backup before returning cancellation and does not start candidate backup', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const controller = new AbortController()
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        const result = await runNativeBackup()
        if (
          pathKey(record.databasePath) === pathKey(scenario.targetPath) &&
          record.backupCalls === 1
        ) {
          controller.abort()
        }
        return result
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'rollback-cancelled-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory, controller.signal),
    ), 'CANCELLED', true)

    expect(sortedEntries(stagingDirectory)).toEqual(['rollback'])
    expect(inspectDatabaseSnapshotBackup({
      backupDirectory: path.join(stagingDirectory, 'rollback'),
    })).toMatchObject({ ok: true, verification: 'database-only', restoreReady: false })
    expect(harness.records.filter((record) => record.backupCalls > 0)).toHaveLength(1)
    expect(readRowsForLabel(
      path.join(stagingDirectory, 'rollback', 'database.db'),
      'current',
    ).game?.id).toBe('game-current')
    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('drains candidate backup before returning cancellation and preserves all input files', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const controller = new AbortController()
    const harness = createHarness(scenario.targetPath, {
      backup: async (record, _destination, runNativeBackup) => {
        const result = await runNativeBackup()
        if (
          pathKey(record.databasePath) === pathKey(scenario.selectedDatabasePath) &&
          record.backupCalls === 1
        ) {
          controller.abort()
        }
        return result
      },
    })
    const stagingDirectory = path.join(tempDir.path, 'candidate-cancelled-staging')

    expectFailure(await harness.service.prepare(
      createInput(scenario.backupDirectory, stagingDirectory, controller.signal),
    ), 'CANCELLED', true)

    expect(sortedEntries(stagingDirectory)).toEqual(['candidate', 'rollback'])
    expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
    expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
    expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
    expect(harness.records.filter((record) => record.backupCalls > 0)).toHaveLength(2)
    expectAllLeaseHandlesClosed(harness, scenario)
  })

  it('allows one caller to claim a staging root while a real backup is pending', async () => {
    const scenario = await createScenario()
    const targetBytes = fs.readFileSync(scenario.targetPath)
    const selectedBytes = fs.readFileSync(scenario.selectedDatabasePath)
    const manifestBytes = fs.readFileSync(scenario.manifestPath)
    const stagingDirectory = path.join(tempDir.path, 'contended-staging')
    const input = createInput(scenario.backupDirectory, stagingDirectory)
    const originalInput = { ...input }
    const entered = createDeferred()
    const release = createDeferred()
    let held = false
    const resolver = vi.fn(() => scenario.targetPath)
    const harness = createHarness(
      scenario.targetPath,
      {
        backup: async (record, _destination, runNativeBackup) => {
          const result = await runNativeBackup()
          if (!held) {
            held = true
            entered.resolve()
            await release.promise
          }
          return result
        },
      },
      resolver,
    )
    let firstPromise: Promise<PreparationResult> | undefined

    try {
      firstPromise = harness.service.prepare(input)
      await entered.promise
      const openAttemptsBeforeSecondCall = harness.attempts.length
      const resolverCallsBeforeSecondCall = resolver.mock.calls.length
      const secondResult = await harness.service.prepare(input)
      expectFailure(secondResult, 'STAGING_EXISTS', false)
      expect(harness.attempts).toHaveLength(openAttemptsBeforeSecondCall)
      expect(resolver).toHaveBeenCalledTimes(resolverCallsBeforeSecondCall)
      release.resolve()
      const firstResult = await firstPromise
      expect(firstResult).toEqual({
        ok: true,
        schemaVersion: LATEST_SCHEMA_VERSION,
        verification: 'database-only-preparation',
        restoreReady: false,
      })
      const secondResultBeforeMutation = { ...secondResult }
      Reflect.set(firstResult, 'ok', false)
      expect(secondResult).toEqual(secondResultBeforeMutation)
      expect(input).toEqual(originalInput)
      expect(sortedEntries(stagingDirectory)).toEqual(['candidate', 'rollback'])
      expectBytesEqual(fs.readFileSync(scenario.targetPath), targetBytes)
      expectBytesEqual(fs.readFileSync(scenario.selectedDatabasePath), selectedBytes)
      expectBytesEqual(fs.readFileSync(scenario.manifestPath), manifestBytes)
      expectAllLeaseHandlesClosed(harness, scenario)
    } finally {
      release.resolve()
      if (firstPromise) await firstPromise
    }
  })
})
