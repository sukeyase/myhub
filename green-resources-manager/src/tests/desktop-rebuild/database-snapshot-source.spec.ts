// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type ResolveContext = {
  testDatabasePath: string | null | undefined
  testMode: boolean
  tempDataRoot: string | null | undefined
  smokeMode: boolean
  cwd: string
}

type DatabaseBootLocation = {
  selectionKind: 'default' | 'custom' | 'temporary' | 'explicit-test'
  targetDatabasePath: string
  saveDataDirectory: string
  selectedParentDirectory: string
  saveDataState: 'present' | 'absent'
  databaseState: 'present' | 'absent'
}

type ReadonlyDatabaseOptions = {
  readonly: true
  fileMustExist: true
}

type SnapshotDatabaseHandle = {
  open: boolean
  close: () => void
}

type SnapshotDatabaseConstructor = new (
  databasePath: string,
  options: ReadonlyDatabaseOptions,
) => SnapshotDatabaseHandle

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
const fs = require('node:fs') as typeof import('node:fs')
const path = require('node:path') as typeof import('node:path')
const { getExistingDatabasePathForSnapshot, __setTestDbPath, __resetTestDbPath } = require(
  '../../../electron/database/sqlite',
) as {
  getExistingDatabasePathForSnapshot: () => string
  __setTestDbPath: (databasePath: string) => void
  __resetTestDbPath: () => void
}
const {
  resolveDatabaseBootLocation,
  resolveDatabaseRestoreTargetPath,
  resolveExistingDatabaseSnapshotPath,
  createDatabaseSnapshotSourceFactory,
} = require('../../../electron/services/database-snapshot-source') as {
  resolveDatabaseBootLocation: (context: ResolveContext) => DatabaseBootLocation
  resolveDatabaseRestoreTargetPath: (context: ResolveContext) => string
  resolveExistingDatabaseSnapshotPath: (context: ResolveContext) => string
  createDatabaseSnapshotSourceFactory: (dependencies: {
    Database: SnapshotDatabaseConstructor
    resolveDatabasePath: () => string
  }) => () => SnapshotDatabaseHandle
}
const { runMigrations } = require('../../../electron/database/migrations/migration-runner') as {
  runMigrations: (
    database: Database.Database,
    options: { backupDir: string },
  ) => Promise<{ ok: boolean; code?: string }>
}
const { getLatestVersion } = require('../../../electron/database/migrations') as {
  getLatestVersion: () => number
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
  inspectDatabaseSnapshotBackup: (input: { backupDirectory: string }) => {
    ok: boolean
    manifest?: SnapshotManifest
    verification?: string
    restoreReady?: boolean
    code?: string
  }
}

const SOURCE_UNAVAILABLE_MESSAGE = 'DATABASE_SNAPSHOT_SOURCE_UNAVAILABLE'
const LATEST_SCHEMA_VERSION = getLatestVersion()
const SNAPSHOT_TIME = new Date('2026-10-09T10:20:30.000Z')
const ENV_KEYS = ['VITEST', 'NODE_ENV', 'GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST']

let tmp: TempDir
let databases: Array<{ open: boolean; close: () => void }>
let originalEnvironment: Record<string, string | undefined>

function trackDatabase<T extends { open: boolean; close: () => void }>(database: T): T {
  databases.push(database)
  return database
}

function makeLayout(relativeRoot: string, databaseContents?: string): {
  root: string
  saveDataDirectory: string
  databasePath: string
} {
  const root = tmp.mkdir(relativeRoot)
  const saveDataDirectory = tmp.mkdir(path.join(relativeRoot, 'SaveData'))
  const databasePath = path.join(saveDataDirectory, 'database.db')
  if (databaseContents !== undefined) {
    fs.writeFileSync(databasePath, databaseContents, 'utf8')
  }
  return { root, saveDataDirectory, databasePath }
}

function context(cwd: string, overrides: Partial<ResolveContext> = {}): ResolveContext {
  return {
    testDatabasePath: null,
    testMode: false,
    tempDataRoot: null,
    smokeMode: false,
    cwd,
    ...overrides,
  }
}

function writeSettings(relativeRoot: string, contents: string): string {
  return tmp.writeFile(
    path.join(relativeRoot, 'SaveData', 'Settings', 'settings.json'),
    contents,
  )
}

function createDatabaseFile(databasePath: string): string {
  const database = trackDatabase(new Database(databasePath))
  database.close()
  return databasePath
}

function expectUnavailable(action: () => unknown): Error {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(Error)
  if (!(caught instanceof Error)) {
    throw new Error('Expected a database snapshot source error')
  }
  expect(caught.message).toBe(SOURCE_UNAVAILABLE_MESSAGE)
  expect((caught as NodeJS.ErrnoException).code).toBe('SOURCE_UNAVAILABLE')
  return caught
}

function restoreEnvironment(): void {
  for (const key of ENV_KEYS) {
    const value = originalEnvironment[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

beforeEach(() => {
  tmp = createTempDir()
  databases = []
  originalEnvironment = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  )
  __resetTestDbPath()
})

afterEach(() => {
  __resetTestDbPath()
  restoreEnvironment()
  for (const database of databases) {
    if (database.open) database.close()
  }
  vi.restoreAllMocks()
  tmp.cleanup()
})

describe('strict existing database snapshot source', () => {
  it('fails closed in the real SQLite wrapper before reading settings or creating paths', () => {
    __resetTestDbPath()
    process.env.VITEST = 'true'
    process.env.GRM_TEMP_DATA_ROOT = tmp.path
    process.env.GRM_SMOKE_TEST = '0'

    const settingsRead = vi.spyOn(fs, 'readFileSync')
    const directoryCreate = vi.spyOn(fs, 'mkdirSync')

    expectUnavailable(() => getExistingDatabasePathForSnapshot())

    expect(settingsRead).not.toHaveBeenCalled()
    expect(directoryCreate).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(tmp.path, 'SaveData'))).toBe(false)
  })

  it('uses an injected ordinary test database and opens a fresh caller-owned readonly connection per call', () => {
    const injectedDatabasePath = createDatabaseFile(
      path.join(tmp.mkdir('injected'), 'database.db'),
    )
    __setTestDbPath(injectedDatabasePath)
    process.env.VITEST = 'true'

    const handles: Array<{ open: boolean; close: () => void }> = []
    const DatabaseStub = vi.fn(function () {
      const handle = { open: true, close: vi.fn() }
      handle.close.mockImplementation(() => {
        handle.open = false
      })
      handles.push(handle)
      return handle
    })
    const resolver = vi.fn(() => getExistingDatabasePathForSnapshot())
    const factory = createDatabaseSnapshotSourceFactory({
      Database: DatabaseStub as unknown as SnapshotDatabaseConstructor,
      resolveDatabasePath: resolver,
    })

    expect(resolver).not.toHaveBeenCalled()
    const openSource = factory
    expect(openSource.length).toBe(0)

    const first = openSource()
    const second = openSource()

    expect(resolver).toHaveBeenCalledTimes(2)
    expect(DatabaseStub).toHaveBeenCalledTimes(2)
    expect(DatabaseStub).toHaveBeenNthCalledWith(1, injectedDatabasePath, {
      readonly: true,
      fileMustExist: true,
    })
    expect(DatabaseStub).toHaveBeenNthCalledWith(2, injectedDatabasePath, {
      readonly: true,
      fileMustExist: true,
    })
    expect(first).not.toBe(second)
    expect(first.close).not.toHaveBeenCalled()
    expect(second.close).not.toHaveBeenCalled()

    first.close()
    second.close()
    expect(first.open).toBe(false)
    expect(second.open).toBe(false)
  })

  it('prioritizes a valid temporary data root without reading legacy settings', () => {
    const tempRoot = makeLayout('temporary-root', 'temporary database')
    const validCustomRoot = makeLayout('legacy-custom-root', 'legacy custom database')
    const validCwd = makeLayout('legacy-valid-cwd', 'legacy default database')
    const validSettingsPath = writeSettings(
      'legacy-valid-cwd',
      JSON.stringify({
        settings: {
          saveDataLocation: 'custom',
          saveDataPath: validCustomRoot.root,
        },
      }),
    )

    const invalidCwd = makeLayout('legacy-invalid-cwd', 'legacy default database')
    const invalidSettingsPath = writeSettings('legacy-invalid-cwd', '{ invalid json')

    const settingsRead = vi.spyOn(fs, 'readFileSync')
    const validResult = resolveExistingDatabaseSnapshotPath(
      context(validCwd.root, { tempDataRoot: tempRoot.root }),
    )
    const invalidResult = resolveExistingDatabaseSnapshotPath(
      context(invalidCwd.root, { tempDataRoot: tempRoot.root }),
    )

    expect(validResult).toBe(tempRoot.databasePath)
    expect(invalidResult).toBe(tempRoot.databasePath)
    expect(settingsRead.mock.calls.some(([filePath]) =>
      String(filePath) === validSettingsPath || String(filePath) === invalidSettingsPath,
    )).toBe(false)
  })

  it('resolves missing owned restore target leaves for default, custom, temporary, and explicit test paths without writing', () => {
    const defaultLayout = makeLayout('restore-target-default')
    const customCwd = makeLayout('restore-target-custom-cwd')
    const customLayout = makeLayout('restore-target-custom-root')
    writeSettings(
      'restore-target-custom-cwd',
      JSON.stringify({
        settings: {
          saveDataLocation: 'custom',
          saveDataPath: customLayout.root,
        },
      }),
    )
    const tempLayout = makeLayout('restore-target-temp')
    const explicitTestRoot = tmp.mkdir('restore-target-explicit-test')
    const explicitTestPath = path.join(explicitTestRoot, 'database.db')

    const directoryCreate = vi.spyOn(fs, 'mkdirSync')
    const fileWrite = vi.spyOn(fs, 'writeFileSync')
    const selections: Array<[ResolveContext, string]> = [
      [context(defaultLayout.root), defaultLayout.databasePath],
      [context(customCwd.root), customLayout.databasePath],
      [context(tempLayout.root, { tempDataRoot: tempLayout.root }), tempLayout.databasePath],
      [
        context(tempLayout.root, { tempDataRoot: tempLayout.root, smokeMode: true }),
        tempLayout.databasePath,
      ],
      [
        context(explicitTestRoot, {
          testMode: true,
          testDatabasePath: explicitTestPath,
        }),
        explicitTestPath,
      ],
    ]

    for (const [restoreContext, expectedPath] of selections) {
      expect(resolveDatabaseRestoreTargetPath(restoreContext)).toBe(expectedPath)
      expect(fs.existsSync(expectedPath)).toBe(false)
    }

    expectUnavailable(() => resolveExistingDatabaseSnapshotPath(context(defaultLayout.root)))
    expect(fs.existsSync(defaultLayout.databasePath)).toBe(false)
    expect(directoryCreate).not.toHaveBeenCalled()
    expect(fileWrite).not.toHaveBeenCalled()
  })

  it('rejects missing parents, invalid source configuration, and unbound test or smoke contexts', () => {
    const missingSaveDataRoot = tmp.mkdir('restore-target-missing-savedata')
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(context(missingSaveDataRoot)),
    )

    const invalidTempDefault = makeLayout('restore-target-invalid-temp-default', 'default sentinel')
    const tempRootWithoutSaveData = tmp.mkdir('restore-target-temp-without-savedata')
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(
        context(invalidTempDefault.root, { tempDataRoot: tempRootWithoutSaveData }),
      ),
    )

    const invalidConfiguration = makeLayout('restore-target-invalid-settings', 'default sentinel')
    writeSettings(
      'restore-target-invalid-settings',
      JSON.stringify({ settings: { saveDataLocation: 'unknown' } }),
    )
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(context(invalidConfiguration.root)),
    )
    expect(fs.readFileSync(invalidConfiguration.databasePath, 'utf8')).toBe('default sentinel')

    const unboundTest = makeLayout('restore-target-unbound-test', 'test sentinel')
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(context(unboundTest.root, { testMode: true })),
    )
    expect(fs.readFileSync(unboundTest.databasePath, 'utf8')).toBe('test sentinel')

    const unboundSmoke = makeLayout('restore-target-unbound-smoke', 'smoke sentinel')
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(context(unboundSmoke.root, { smokeMode: true })),
    )
    expect(fs.readFileSync(unboundSmoke.databasePath, 'utf8')).toBe('smoke sentinel')

    const wrongLeafRoot = tmp.mkdir('restore-target-wrong-leaf')
    const wrongLeafPath = path.join(wrongLeafRoot, 'restore-target.db')
    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(
        context(wrongLeafRoot, { testMode: true, testDatabasePath: wrongLeafPath }),
      ),
    )
    expect(fs.existsSync(wrongLeafPath)).toBe(false)
  })

  it('requires an existing restore target leaf to remain an ordinary file', () => {
    const existingFileTarget = makeLayout('restore-target-existing-file', 'existing target bytes')
    expect(resolveDatabaseRestoreTargetPath(context(existingFileTarget.root))).toBe(
      existingFileTarget.databasePath,
    )
    expect(fs.readFileSync(existingFileTarget.databasePath, 'utf8')).toBe('existing target bytes')

    const directoryTarget = makeLayout('restore-target-directory-leaf')
    fs.mkdirSync(directoryTarget.databasePath)

    expectUnavailable(() =>
      resolveDatabaseRestoreTargetPath(context(directoryTarget.root)),
    )
  })

  it('reports only a missing final SaveData directory as a legal default first-boot location', () => {
    const cwd = tmp.mkdir('boot-default-no-savedata')
    const settingsRead = vi.spyOn(fs, 'readFileSync')
    const directoryCreate = vi.spyOn(fs, 'mkdirSync')
    const fileWrite = vi.spyOn(fs, 'writeFileSync')

    expect(resolveDatabaseBootLocation(context(cwd))).toEqual({
      selectionKind: 'default',
      targetDatabasePath: path.join(cwd, 'SaveData', 'database.db'),
      saveDataDirectory: path.join(cwd, 'SaveData'),
      selectedParentDirectory: cwd,
      saveDataState: 'absent',
      databaseState: 'absent',
    })
    expect(settingsRead).not.toHaveBeenCalled()
    expect(directoryCreate).not.toHaveBeenCalled()
    expect(fileWrite).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
    expectUnavailable(() => resolveDatabaseRestoreTargetPath(context(cwd)))
  })

  it('keeps custom and temporary first-boot locations bound to their selected roots', () => {
    const cwd = makeLayout('boot-custom-default', 'default sentinel')
    const customRoot = tmp.mkdir('boot-custom-root')
    writeSettings(
      'boot-custom-default',
      JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: customRoot } }),
    )
    const custom = resolveDatabaseBootLocation(context(cwd.root))
    expect(custom).toEqual({
      selectionKind: 'custom',
      targetDatabasePath: path.join(customRoot, 'SaveData', 'database.db'),
      saveDataDirectory: path.join(customRoot, 'SaveData'),
      selectedParentDirectory: customRoot,
      saveDataState: 'absent',
      databaseState: 'absent',
    })
    expect(fs.readFileSync(cwd.databasePath, 'utf8')).toBe('default sentinel')

    const temporaryRoot = tmp.mkdir('boot-temporary-root')
    const temporary = resolveDatabaseBootLocation(
      context(cwd.root, { tempDataRoot: temporaryRoot }),
    )
    expect(temporary).toEqual({
      selectionKind: 'temporary',
      targetDatabasePath: path.join(temporaryRoot, 'SaveData', 'database.db'),
      saveDataDirectory: path.join(temporaryRoot, 'SaveData'),
      selectedParentDirectory: temporaryRoot,
      saveDataState: 'absent',
      databaseState: 'absent',
    })
    expect(fs.readFileSync(cwd.databasePath, 'utf8')).toBe('default sentinel')
  })

  it('reports an existing selected database and rejects a bad setting instead of falling back', () => {
    const selected = makeLayout('boot-existing-selected', 'selected database')
    const present = resolveDatabaseBootLocation(context(selected.root))
    expect(present).toEqual({
      selectionKind: 'default',
      targetDatabasePath: selected.databasePath,
      saveDataDirectory: selected.saveDataDirectory,
      selectedParentDirectory: selected.root,
      saveDataState: 'present',
      databaseState: 'present',
    })

    const invalid = makeLayout('boot-invalid-settings', 'default sentinel')
    writeSettings('boot-invalid-settings', '{ invalid json')
    expectUnavailable(() => resolveDatabaseBootLocation(context(invalid.root)))
    expect(fs.readFileSync(invalid.databasePath, 'utf8')).toBe('default sentinel')
  })

  it('rejects missing smoke roots and invalid configured temporary roots without fallback', () => {
    const cwd = makeLayout('smoke-default-sentinel', 'default sentinel')

    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(context(cwd.root, { smokeMode: true })),
    )
    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(
        context(cwd.root, { tempDataRoot: 'relative-temp-root' }),
      ),
    )

    const notDirectory = tmp.writeFile('temporary-root-is-a-file', 'owned fixture')
    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(
        context(cwd.root, { tempDataRoot: notDirectory }),
      ),
    )
    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(context(cwd.root, { tempDataRoot: '' })),
    )
    expect(fs.readFileSync(cwd.databasePath, 'utf8')).toBe('default sentinel')
  })

  it('uses an existing default database when settings are absent or explicitly default without creating paths', () => {
    const missingSettings = makeLayout('default-without-settings', 'owned default database')
    const missingSettingsResult = resolveExistingDatabaseSnapshotPath(
      context(missingSettings.root),
    )

    expect(missingSettingsResult).toBe(missingSettings.databasePath)
    expect(fs.existsSync(path.join(missingSettings.saveDataDirectory, 'Settings'))).toBe(false)

    const missingSettingsFile = makeLayout('default-with-settings-directory', 'owned default database')
    tmp.mkdir(path.join('default-with-settings-directory', 'SaveData', 'Settings'))
    expect(resolveExistingDatabaseSnapshotPath(context(missingSettingsFile.root))).toBe(
      missingSettingsFile.databasePath,
    )

    const omittedSettings = makeLayout('default-with-omitted-settings-object', 'owned default database')
    writeSettings('default-with-omitted-settings-object', JSON.stringify({}))
    expect(resolveExistingDatabaseSnapshotPath(context(omittedSettings.root))).toBe(
      omittedSettings.databasePath,
    )

    const explicitDefault = makeLayout('explicit-default', 'owned explicit default database')
    writeSettings(
      'explicit-default',
      JSON.stringify({
        settings: {
          saveDataLocation: 'default',
          saveDataPath: 'ignored even when not absolute',
        },
      }),
    )

    expect(resolveExistingDatabaseSnapshotPath(context(explicitDefault.root))).toBe(
      explicitDefault.databasePath,
    )
  })

  it('selects an existing custom database while leaving the default database untouched', () => {
    const defaultLayout = makeLayout('custom-default-sentinel', 'default sentinel bytes')
    const customLayout = makeLayout('custom-selected-root', 'custom database bytes')
    writeSettings(
      'custom-default-sentinel',
      JSON.stringify({
        settings: {
          saveDataLocation: 'custom',
          saveDataPath: customLayout.root,
        },
      }),
    )

    expect(resolveExistingDatabaseSnapshotPath(context(defaultLayout.root))).toBe(
      customLayout.databasePath,
    )
    expect(fs.readFileSync(defaultLayout.databasePath, 'utf8')).toBe('default sentinel bytes')
  })

  it('rejects malformed and invalid settings instead of falling back to the default database', () => {
    const invalidSettings = [
      ['invalid-json', '{ invalid json'],
      ['top-level-array', '[]'],
      ['nested-settings-array', JSON.stringify({ settings: [] })],
      ['nested-settings-null', JSON.stringify({ settings: null })],
      ['unknown-location', JSON.stringify({ settings: { saveDataLocation: 'other' } })],
      ['empty-custom', JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: '' } })],
      ['relative-custom', JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: 'relative-root' } })],
    ] as const

    for (const [name, contents] of invalidSettings) {
      const cwd = makeLayout('invalid-' + name, 'default sentinel bytes')
      writeSettings('invalid-' + name, contents)

      expectUnavailable(() => resolveExistingDatabaseSnapshotPath(context(cwd.root)))
      expect(fs.readFileSync(cwd.databasePath, 'utf8')).toBe('default sentinel bytes')
    }

    const missingCustom = makeLayout('invalid-missing-custom', 'default sentinel bytes')
    writeSettings(
      'invalid-missing-custom',
      JSON.stringify({
        settings: {
          saveDataLocation: 'custom',
          saveDataPath: path.join(tmp.path, 'missing-custom-root'),
        },
      }),
    )

    expectUnavailable(() => resolveExistingDatabaseSnapshotPath(context(missingCustom.root)))
    expect(fs.readFileSync(missingCustom.databasePath, 'utf8')).toBe('default sentinel bytes')
  })

  it('rejects missing, non-file, redirected, and constructor-failing sources without leaking paths', () => {
    const missingDatabase = tmp.mkdir('missing-database/SaveData')
    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(
        context(path.dirname(missingDatabase)),
      ),
    )

    const directoryDatabase = makeLayout('directory-database')
    fs.mkdirSync(directoryDatabase.databasePath)
    expectUnavailable(() =>
      resolveExistingDatabaseSnapshotPath(context(directoryDatabase.root)),
    )

    const junctionTarget = makeLayout('junction-target', 'junction target database')
    const junctionCwd = makeLayout('junction-cwd', 'default sentinel bytes')
    const junctionPath = path.join(tmp.path, 'custom-root-junction')
    try {
      fs.symlinkSync(junctionTarget.root, junctionPath, 'junction')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown'
      throw new Error('Could not create the owned directory-junction fixture: ' + code)
    }

    writeSettings(
      'junction-cwd',
      JSON.stringify({
        settings: {
          saveDataLocation: 'custom',
          saveDataPath: junctionPath,
        },
      }),
    )
    expectUnavailable(() => resolveExistingDatabaseSnapshotPath(context(junctionCwd.root)))
    expect(fs.readFileSync(junctionCwd.databasePath, 'utf8')).toBe('default sentinel bytes')
    expect(fs.readFileSync(junctionTarget.databasePath, 'utf8')).toBe('junction target database')

    const constructorPath = makeLayout('constructor-failure', 'owned constructor source').databasePath
    const constructorFailure = createDatabaseSnapshotSourceFactory({
      Database: vi.fn(function () {
        throw new Error('private constructor detail: ' + constructorPath)
      }) as unknown as SnapshotDatabaseConstructor,
      resolveDatabasePath: () => constructorPath,
    })
    const constructorError = expectUnavailable(() => constructorFailure())
    expect(constructorError.message.includes(constructorPath)).toBe(false)

    const resolverFailure = createDatabaseSnapshotSourceFactory({
      Database: Database as unknown as SnapshotDatabaseConstructor,
      resolveDatabasePath: () => {
        throw new Error('private resolver detail: ' + constructorPath)
      },
    })
    const resolverError = expectUnavailable(() => resolverFailure())
    expect(resolverError.message.includes(constructorPath)).toBe(false)
  })

  it('passes a migrated owned database through the readonly factory and real backup/inspection services', async () => {
    const sourceDirectory = tmp.mkdir('online-source')
    const sourcePath = path.join(sourceDirectory, 'database.db')
    const source = trackDatabase(new Database(sourcePath))
    const migrationBackupDirectory = tmp.mkdir('migration-backups')
    const migrationResult = await runMigrations(source, {
      backupDir: migrationBackupDirectory,
    })

    expect(migrationResult.ok).toBe(true)
    if (!migrationResult.ok) {
      throw new Error('Owned source migration fixture failed: ' + String(migrationResult.code))
    }

    const marker = JSON.stringify({ marker: 'owned snapshot source' })
    source.prepare(
      'INSERT INTO user (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)',
    ).run('snapshot-source-marker', marker, '2026-10-09T10:20:30.000Z', null)
    source.close()

    __setTestDbPath(sourcePath)
    process.env.VITEST = 'true'

    const openSource = createDatabaseSnapshotSourceFactory({
      Database: Database as unknown as SnapshotDatabaseConstructor,
      resolveDatabasePath: () => getExistingDatabasePathForSnapshot(),
    })
    const readonlySource = trackDatabase(openSource())
    const targetDirectory = path.join(tmp.path, 'verified-online-snapshot')

    expect(readonlySource.open).toBe(true)

    const backupResult = await createDatabaseSnapshotBackup({
      database: readonlySource as Database.Database,
      targetDirectory,
      nowFn: () => SNAPSHOT_TIME,
    })
    expect(backupResult.ok).toBe(true)
    if (backupResult.ok === false) {
      throw new Error('Owned online snapshot failed: ' + String(backupResult.code))
    }

    expect(backupResult.manifest).toEqual({
      format: 'grm-database-snapshot',
      formatVersion: 1,
      scope: 'database-only',
      schemaVersion: LATEST_SCHEMA_VERSION,
      databaseFile: 'database.db',
      createdAt: '2026-10-09T10:20:30.000Z',
    })

    const inspection = inspectDatabaseSnapshotBackup({
      backupDirectory: targetDirectory,
    })
    expect(inspection).toEqual({
      ok: true,
      manifest: backupResult.manifest,
      verification: 'database-only',
      restoreReady: false,
    })

    const output = trackDatabase(
      new Database(path.join(targetDirectory, 'database.db'), {
        readonly: true,
        fileMustExist: true,
      }),
    )
    try {
      expect(output.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
      expect(output.prepare(
        'SELECT jsonData FROM user WHERE id = ?',
      ).get('snapshot-source-marker')).toEqual({ jsonData: marker })
    } finally {
      output.close()
    }

    expect(readonlySource.open).toBe(true)
    readonlySource.close()
    expect(readonlySource.open).toBe(false)
  })
})
