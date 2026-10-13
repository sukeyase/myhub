// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type ReadonlyDatabaseOptions = {
  readonly: true
  fileMustExist: true
}

type RestoreDatabaseHandle = {
  pragma: (source: string, options?: { simple?: boolean }) => unknown
  prepare: (source: string) => unknown
  close: () => void
}

type RestoreDatabaseConstructor = new (
  databasePath: string,
  options: ReadonlyDatabaseOptions,
) => RestoreDatabaseHandle

type InspectionResult =
  | {
      ok: true
      schemaVersion: number
      verification: 'existing-database-readonly'
      restoreReady: false
    }
  | { ok: false; code: string }

type Inspector = { inspect: () => InspectionResult }

type ProbeOptions = {
  constructorError?: Error
  integrityResult?: unknown
  throwOnPragma?: string
  pragmaError?: Error
  closeError?: Error
  afterClose?: () => void
}

type ProbeRecord = {
  openCalls: Array<{ databasePath: string; options: ReadonlyDatabaseOptions }>
  pragmaCalls: string[]
  closeCalls: number
  closedHandles: number
}

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const path = require('node:path') as typeof import('node:path')

const { createDatabaseRestoreTargetInspector } = require(
  '../../../electron/services/database-restore-target-inspection',
) as {
  createDatabaseRestoreTargetInspector: (dependencies: unknown) => Inspector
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

const ownedTempDirs: TempDir[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const tempDir of ownedTempDirs.splice(0)) {
    tempDir.cleanup()
  }
})

function createOwnedTempDir(): TempDir {
  const tempDir = createTempDir()
  ownedTempDirs.push(tempDir)
  return tempDir
}

async function createMigratedDatabase(
  tempDir: TempDir,
  fileName = 'target.db',
  sentinelId = 'sentinel-game',
): Promise<string> {
  const databasePath = path.join(tempDir.path, fileName)
  const database = new Database(databasePath)

  try {
    const migrationResult = await runMigrations(database, { backupDir: tempDir.path })
    if (!migrationResult.ok) {
      throw new Error('owned migration fixture could not be prepared')
    }

    const gameJson = JSON.stringify({ id: sentinelId, title: 'Owned fixture' })
    const settingsJson = JSON.stringify({ sentinel: sentinelId, theme: 'fixture' })
    const userJson = JSON.stringify({ sentinel: sentinelId, name: 'Owned user' })
    const pageId = 'page-' + sentinelId
    const tagName = 'tag-' + sentinelId

    database.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run(sentinelId, gameJson)
    database.prepare('INSERT INTO settings (id, jsonData) VALUES (?, ?)').run('main', settingsJson)
    database.prepare('INSERT INTO "user" (id, jsonData) VALUES (?, ?)').run('main', userJson)
    database.prepare('INSERT INTO pages (id, name) VALUES (?, ?)').run(pageId, 'Owned page')
    database.prepare(
      'INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) ' +
        'VALUES (?, ?, ?, ?, ?)',
    ).run('resource', 'games', sentinelId, tagName, tagName)
  } finally {
    database.close()
  }

  return databasePath
}

function createSchemaVariantDatabase(
  tempDir: TempDir,
  fileName: string,
  variant: 'missing-table' | 'games-view' | 'games-missing-json',
): string {
  const databasePath = path.join(tempDir.path, fileName)
  const database = new Database(databasePath)

  try {
    if (variant === 'missing-table') {
      database.exec('CREATE TABLE fixture_marker (id TEXT PRIMARY KEY)')
    } else {
      if (variant === 'games-view') {
        database.exec('CREATE TABLE games_source (id TEXT, jsonData TEXT)')
        database.exec('CREATE VIEW games AS SELECT id, jsonData FROM games_source')
      } else {
        database.exec('CREATE TABLE games (id TEXT PRIMARY KEY)')
      }

      database.exec('CREATE TABLE settings (id TEXT, jsonData TEXT)')
      database.exec('CREATE TABLE "user" (id TEXT, jsonData TEXT)')
      database.exec('CREATE TABLE pages (id TEXT, name TEXT)')
      database.exec('CREATE TABLE categories (id TEXT)')
      database.exec(
        'CREATE TABLE resource_tags (resourceId TEXT, resourceType TEXT, tagCanonical TEXT)',
      )
    }

    database.pragma('user_version = ' + String(getLatestVersion()))
  } finally {
    database.close()
  }

  return databasePath
}

function createProbe(options: ProbeOptions = {}): {
  Database: RestoreDatabaseConstructor
  record: ProbeRecord
} {
  const record: ProbeRecord = {
    openCalls: [],
    pragmaCalls: [],
    closeCalls: 0,
    closedHandles: 0,
  }

  class ProbedDatabase {
    private readonly inner: Database.Database

    constructor(databasePath: string, openOptions: ReadonlyDatabaseOptions) {
      record.openCalls.push({
        databasePath,
        options: { readonly: openOptions.readonly, fileMustExist: openOptions.fileMustExist },
      })
      if (options.constructorError) throw options.constructorError
      this.inner = new Database(databasePath, openOptions)
    }

    pragma(source: string, pragmaOptions?: { simple?: boolean }): unknown {
      record.pragmaCalls.push(source)
      if (options.throwOnPragma === source) {
        throw options.pragmaError || new Error('PRIVATE pragma failure')
      }
      if (
        source === 'integrity_check' &&
        Object.prototype.hasOwnProperty.call(options, 'integrityResult')
      ) {
        return options.integrityResult
      }
      return this.inner.pragma(source, pragmaOptions)
    }

    prepare(source: string) {
      return this.inner.prepare(source)
    }

    close(): void {
      record.closeCalls += 1
      this.inner.close()
      if (!this.inner.open) record.closedHandles += 1
      if (options.afterClose) options.afterClose()
      if (options.closeError) throw options.closeError
    }
  }

  return {
    Database: ProbedDatabase as unknown as RestoreDatabaseConstructor,
    record,
  }
}

function createInspector(
  DatabaseConstructor: RestoreDatabaseConstructor,
  resolveDatabasePath: () => unknown,
): Inspector {
  return createDatabaseRestoreTargetInspector({
    Database: DatabaseConstructor,
    resolveDatabasePath,
  })
}

function expectFailure(result: InspectionResult, code: string): void {
  expect(result).toEqual({ ok: false, code })
}

function expectSuccess(result: InspectionResult): void {
  expect(result).toEqual({
    ok: true,
    schemaVersion: getLatestVersion(),
    verification: 'existing-database-readonly',
    restoreReady: false,
  })
}

function sortedDirectoryEntries(directoryPath: string): string[] {
  return fs.readdirSync(directoryPath).sort()
}

function installWriteGuards() {
  const blockedWrite = () => {
    throw new Error('PRIVATE write attempt')
  }

  return {
    mkdir: vi.spyOn(fs, 'mkdirSync').mockImplementation(blockedWrite),
    writeFile: vi.spyOn(fs, 'writeFileSync').mockImplementation(blockedWrite),
    copyFile: vi.spyOn(fs, 'copyFileSync').mockImplementation(blockedWrite),
    rename: vi.spyOn(fs, 'renameSync').mockImplementation(blockedWrite),
    unlink: vi.spyOn(fs, 'unlinkSync').mockImplementation(blockedWrite),
    rm: vi.spyOn(fs, 'rmSync').mockImplementation(blockedWrite),
  }
}

function expectNoWrites(guards: ReturnType<typeof installWriteGuards>): void {
  expect(guards.mkdir).not.toHaveBeenCalled()
  expect(guards.writeFile).not.toHaveBeenCalled()
  expect(guards.copyFile).not.toHaveBeenCalled()
  expect(guards.rename).not.toHaveBeenCalled()
  expect(guards.unlink).not.toHaveBeenCalled()
  expect(guards.rm).not.toHaveBeenCalled()
}

async function expectSidecarRejected(suffix: string, sidecarBytes: Buffer): Promise<void> {
  const tempDir = createOwnedTempDir()
  const databasePath = await createMigratedDatabase(tempDir)
  const targetBytesBefore = fs.readFileSync(databasePath)
  const sidecarPath = databasePath + suffix
  fs.writeFileSync(sidecarPath, sidecarBytes)
  const sidecarBytesBefore = fs.readFileSync(sidecarPath)
  const probe = createProbe()

  expectFailure(createInspector(probe.Database, () => databasePath).inspect(), 'TARGET_SIDECARS_PRESENT')
  expect(probe.record.openCalls).toHaveLength(0)
  expect(fs.readFileSync(databasePath).equals(targetBytesBefore)).toBe(true)
  expect(fs.readFileSync(sidecarPath).equals(sidecarBytesBefore)).toBe(true)
}

describe('database restore target readonly inspection', () => {
  it('01 accepts a real current migrated database without changing bytes or entries', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const entriesBefore = sortedDirectoryEntries(tempDir.path)
    const probe = createProbe()
    const guards = installWriteGuards()
    const headerOpenSpy = vi.spyOn(fs, 'openSync')
    const headerCloseSpy = vi.spyOn(fs, 'closeSync')

    let result: InspectionResult
    try {
      result = createInspector(probe.Database, () => databasePath).inspect()
      expectSuccess(result)
      expectNoWrites(guards)
      expect(headerOpenSpy).toHaveBeenCalledTimes(1)
      expect(headerCloseSpy).toHaveBeenCalledTimes(1)
      expect(probe.record.pragmaCalls).toEqual([
        'journal_mode',
        'integrity_check',
        'user_version',
      ])
    } finally {
      vi.restoreAllMocks()
    }

    expect(probe.record.openCalls).toEqual([{
      databasePath,
      options: { readonly: true, fileMustExist: true },
    }])
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
    expect(sortedDirectoryEntries(tempDir.path)).toEqual(entriesBefore)

    const verificationDatabase = new Database(databasePath, {
      readonly: true,
      fileMustExist: true,
    })
    try {
      const game = verificationDatabase.prepare(
        'SELECT id, jsonData FROM games WHERE id = ?',
      ).get('sentinel-game') as { id: string; jsonData: string } | undefined
      const settings = verificationDatabase.prepare(
        'SELECT id, jsonData FROM settings WHERE id = ?',
      ).get('main') as { id: string; jsonData: string } | undefined
      const user = verificationDatabase.prepare(
        'SELECT id, jsonData FROM "user" WHERE id = ?',
      ).get('main') as { id: string; jsonData: string } | undefined
      const page = verificationDatabase.prepare(
        'SELECT id, name FROM pages WHERE id = ?',
      ).get('page-sentinel-game') as { id: string; name: string } | undefined
      const tag = verificationDatabase.prepare(
        'SELECT resourceId, resourceType, tagCanonical FROM resource_tags WHERE resourceId = ?',
      ).get('sentinel-game') as {
        resourceId: string
        resourceType: string
        tagCanonical: string
      } | undefined

      expect(game?.id).toBe('sentinel-game')
      expect(game?.jsonData).toBe(JSON.stringify({ id: 'sentinel-game', title: 'Owned fixture' }))
      expect(settings?.jsonData).toBe(
        JSON.stringify({ sentinel: 'sentinel-game', theme: 'fixture' }),
      )
      expect(user?.jsonData).toBe(
        JSON.stringify({ sentinel: 'sentinel-game', name: 'Owned user' }),
      )
      expect(page).toEqual({ id: 'page-sentinel-game', name: 'Owned page' })
      expect(tag).toEqual({
        resourceId: 'sentinel-game',
        resourceType: 'games',
        tagCanonical: 'tag-sentinel-game',
      })
    } finally {
      verificationDatabase.close()
    }
  })

  it('02 rejects non SQLite and short headers before opening a database', async () => {
    const tempDir = createOwnedTempDir()
    const nonSqlitePath = path.join(tempDir.path, 'not-sqlite.db')
    const shortHeaderPath = path.join(tempDir.path, 'short-header.db')
    const nonSqliteBytes = Buffer.from('not a SQLite database', 'utf8')
    const shortHeaderBytes = Buffer.alloc(50)
    Buffer.from('SQLite format 3\u0000', 'ascii').copy(shortHeaderBytes)
    fs.writeFileSync(nonSqlitePath, nonSqliteBytes)
    fs.writeFileSync(shortHeaderPath, shortHeaderBytes)
    const probe = createProbe()

    expectFailure(createInspector(probe.Database, () => nonSqlitePath).inspect(), 'TARGET_HEADER_INVALID')
    expectFailure(createInspector(probe.Database, () => shortHeaderPath).inspect(), 'TARGET_HEADER_INVALID')
    expect(probe.record.openCalls).toHaveLength(0)
    expect(fs.readFileSync(nonSqlitePath).equals(nonSqliteBytes)).toBe(true)
    expect(fs.readFileSync(shortHeaderPath).equals(shortHeaderBytes)).toBe(true)
  })

  it('03 rejects a missing target without creating a file or falling back', () => {
    const tempDir = createOwnedTempDir()
    const missingPath = path.join(tempDir.path, 'absent.db')
    const entriesBefore = sortedDirectoryEntries(tempDir.path)
    const probe = createProbe()

    expectFailure(createInspector(probe.Database, () => missingPath).inspect(), 'TARGET_NOT_FOUND')
    expect(probe.record.openCalls).toHaveLength(0)
    expect(sortedDirectoryEntries(tempDir.path)).toEqual(entriesBefore)
    expect(fs.existsSync(missingPath)).toBe(false)
  })

  it('04 rejects invalid dependencies and throwing accessors without resolving or reading paths', () => {
    const calls = { resolver: 0, database: 0 }
    class CountedDatabase {
      constructor() {
        calls.database += 1
      }
    }
    const resolveDatabasePath = () => {
      calls.resolver += 1
      return 'C:\\owned\\target.db'
    }
    const lstatSpy = vi.spyOn(fs, 'lstatSync')
    const openSpy = vi.spyOn(fs, 'openSync')

    let missingDependencyError: unknown
    let incorrectDependencyError: unknown
    let incorrectResolverError: unknown
    let accessorError: unknown
    try {
      try {
        createDatabaseRestoreTargetInspector({
          resolveDatabasePath,
        })
      } catch (error) {
        missingDependencyError = error
      }
      try {
        createDatabaseRestoreTargetInspector({
          Database: 3,
          resolveDatabasePath,
        })
      } catch (error) {
        incorrectDependencyError = error
      }
      try {
        createDatabaseRestoreTargetInspector({
          Database: CountedDatabase,
          resolveDatabasePath: 4,
        })
      } catch (error) {
        incorrectResolverError = error
      }
      const throwingAccessor = Object.defineProperty({}, 'Database', {
        get() {
          throw new Error('PRIVATE dependency getter')
        },
      })
      try {
        createDatabaseRestoreTargetInspector(throwingAccessor)
      } catch (error) {
        accessorError = error
      }

      for (const error of [
        missingDependencyError,
        incorrectDependencyError,
        incorrectResolverError,
        accessorError,
      ]) {
        expect(error).toBeInstanceOf(Error)
        expect((error as { message?: unknown }).message).toBe(
          'TARGET_PREFLIGHT_UNAVAILABLE',
        )
        expect((error as { code?: unknown }).code).toBe(
          'TARGET_PREFLIGHT_UNAVAILABLE',
        )
      }
      expect(calls).toEqual({ resolver: 0, database: 0 })
      expect(lstatSpy).not.toHaveBeenCalled()
      expect(openSpy).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('05 converts a resolver exception to a fixed path rejection without database access', () => {
    const probe = createProbe()
    const lstatSpy = vi.spyOn(fs, 'lstatSync')
    const openSpy = vi.spyOn(fs, 'openSync')
    const resolver = vi.fn(() => {
      throw new Error('PRIVATE resolver detail')
    })

    try {
      expectFailure(createInspector(probe.Database, resolver).inspect(), 'TARGET_PATH_INVALID')
      expect(resolver).toHaveBeenCalledTimes(1)
      expect(probe.record.openCalls).toHaveLength(0)
      expect(lstatSpy).not.toHaveBeenCalled()
      expect(openSpy).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('06 rejects relative empty URI NUL and padded target paths as one invalid path set', () => {
    const invalidPaths = [
      'relative.db',
      '',
      'file:///C:/owned/target.db',
      'C:\\owned\\target.db\u0000tail',
      ' C:\\owned\\target.db',
      'C:\\owned\\target.db ',
    ]
    let resolverCalls = 0
    const probe = createProbe()
    const lstatSpy = vi.spyOn(fs, 'lstatSync')
    const openSpy = vi.spyOn(fs, 'openSync')
    const inspector = createInspector(probe.Database, () => {
      const value = invalidPaths[resolverCalls]
      resolverCalls += 1
      return value
    })

    try {
      for (let index = 0; index < invalidPaths.length; index += 1) {
        expectFailure(inspector.inspect(), 'TARGET_PATH_INVALID')
      }
      expect(resolverCalls).toBe(invalidPaths.length)
      expect(probe.record.openCalls).toHaveLength(0)
      expect(lstatSpy).not.toHaveBeenCalled()
      expect(openSpy).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('07 rejects a directory target before opening a database', () => {
    const tempDir = createOwnedTempDir()
    const directoryPath = tempDir.mkdir('database-directory')
    const probe = createProbe()

    expectFailure(createInspector(probe.Database, () => directoryPath).inspect(), 'TARGET_PATH_INVALID')
    expect(probe.record.openCalls).toHaveLength(0)
    expect(fs.statSync(directoryPath).isDirectory()).toBe(true)
  })

  it('08 rejects an owned ancestor junction while preserving the real target', async () => {
    const tempDir = createOwnedTempDir()
    const realDirectory = tempDir.mkdir('ordinary-targets')
    const databasePath = await createMigratedDatabase(
      { ...tempDir, path: realDirectory },
      'junction-target.db',
    )
    const junctionPath = path.join(tempDir.path, 'owned-junction')
    fs.symlinkSync(realDirectory, junctionPath, 'junction')
    const junctionTargetPath = path.join(junctionPath, 'junction-target.db')
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const probe = createProbe()

    expectFailure(
      createInspector(probe.Database, () => junctionTargetPath).inspect(),
      'TARGET_PATH_INVALID',
    )
    expect(probe.record.openCalls).toHaveLength(0)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
    expect(fs.existsSync(junctionTargetPath)).toBe(true)
  })

  it('09 rejects a real hard link with multiple links and preserves both files', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const hardLinkPath = path.join(tempDir.path, 'target-hard-link.db')
    fs.linkSync(databasePath, hardLinkPath)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const hardLinkBytesBefore = fs.readFileSync(hardLinkPath)
    const probe = createProbe()

    expectFailure(createInspector(probe.Database, () => databasePath).inspect(), 'TARGET_PATH_INVALID')
    expect(probe.record.openCalls).toHaveLength(0)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
    expect(fs.readFileSync(hardLinkPath).equals(hardLinkBytesBefore)).toBe(true)
  })

  it('10 rejects an existing WAL sidecar including empty and short owned sentinels', async () => {
    await expectSidecarRejected('-wal', Buffer.alloc(0))
    await expectSidecarRejected('-wal', Buffer.from('short WAL sentinel', 'utf8'))
  })

  it('11 rejects and preserves an existing shared memory sidecar', async () => {
    await expectSidecarRejected('-shm', Buffer.from('owned shm sentinel', 'utf8'))
  })

  it('12 rejects and preserves an existing rollback journal sidecar', async () => {
    await expectSidecarRejected('-journal', Buffer.from('owned journal sentinel', 'utf8'))
  })

  it('13 rejects a closed real WAL database from its header without opening SQLite', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const database = new Database(databasePath)
    try {
      const journalMode = database.pragma('journal_mode = WAL', { simple: true })
      expect(journalMode).toBe('wal')
    } finally {
      database.close()
    }

    const targetBytesBefore = fs.readFileSync(databasePath)
    const probe = createProbe()

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_JOURNAL_MODE_UNSAFE',
    )
    expect(probe.record.openCalls).toHaveLength(0)
    expect(fs.readFileSync(databasePath).equals(targetBytesBefore)).toBe(true)
    expect(fs.existsSync(databasePath + '-wal')).toBe(false)
    expect(fs.existsSync(databasePath + '-shm')).toBe(false)
  })

  it('14 rejects an older user version without migrating or changing the target', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const database = new Database(databasePath)
    try {
      database.pragma('user_version = ' + String(getLatestVersion() - 1))
    } finally {
      database.close()
    }
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const probe = createProbe()

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_VERSION_MISMATCH',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
  })

  it('15 rejects a non ok integrity result and closes the real readonly handle', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const probe = createProbe({ integrityResult: 'PRIVATE integrity detail' })

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_INTEGRITY_FAILED',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
  })

  it('16 maps a throwing readonly constructor to open failed without cleanup writes', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const entriesBefore = sortedDirectoryEntries(tempDir.path)
    const probe = createProbe({ constructorError: new Error('PRIVATE open detail') })

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_OPEN_FAILED',
    )
    expect(probe.record.openCalls).toHaveLength(1)
    expect(probe.record.closeCalls).toBe(0)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
    expect(sortedDirectoryEntries(tempDir.path)).toEqual(entriesBefore)
  })

  it('17 maps a private pragma exception to read failed and closes the handle', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const probe = createProbe({
      throwOnPragma: 'journal_mode',
      pragmaError: new Error('PRIVATE pragma detail'),
    })

    const result = createInspector(probe.Database, () => databasePath).inspect()
    expectFailure(result, 'TARGET_READ_FAILED')
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
  })

  it('18 rejects a current version database with a missing required table', () => {
    const tempDir = createOwnedTempDir()
    const databasePath = createSchemaVariantDatabase(
      tempDir,
      'missing-table.db',
      'missing-table',
    )
    const probe = createProbe()

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_SCHEMA_INVALID',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
  })

  it('19 rejects a view masquerading as a table and a table missing a required column', () => {
    const tempDir = createOwnedTempDir()
    const viewPath = createSchemaVariantDatabase(tempDir, 'games-view.db', 'games-view')
    const missingColumnPath = createSchemaVariantDatabase(
      tempDir,
      'games-missing-json.db',
      'games-missing-json',
    )
    const probe = createProbe()

    expectFailure(createInspector(probe.Database, () => viewPath).inspect(), 'TARGET_SCHEMA_INVALID')
    expectFailure(
      createInspector(probe.Database, () => missingColumnPath).inspect(),
      'TARGET_SCHEMA_INVALID',
    )
    expect(probe.record.closeCalls).toBe(2)
    expect(probe.record.closedHandles).toBe(2)
  })

  it('20 gives one failed database close priority and does not retry it', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const probe = createProbe({ closeError: new Error('PRIVATE close detail') })

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_CLOSE_FAILED',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
  })

  it('21 maps a header descriptor close failure to read failed and closes it in the fixture finally', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const probe = createProbe()
    const originalCloseSync = fs.closeSync.bind(fs)
    let descriptorToClose: number | undefined
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      descriptorToClose = descriptor
      throw new Error('PRIVATE descriptor close detail')
    })

    try {
      expectFailure(
        createInspector(probe.Database, () => databasePath).inspect(),
        'TARGET_READ_FAILED',
      )
      expect(closeSpy).toHaveBeenCalledTimes(1)
      expect(descriptorToClose).toBeTypeOf('number')
      expect(probe.record.openCalls).toHaveLength(0)
    } finally {
      vi.restoreAllMocks()
      if (descriptorToClose !== undefined) originalCloseSync(descriptorToClose)
    }
  })

  it('22 rejects replacement of the target after the readonly handle closes', async () => {
    const tempDir = createOwnedTempDir()
    const targetPath = await createMigratedDatabase(tempDir, 'target.db', 'original-target')
    const replacementPath = await createMigratedDatabase(
      tempDir,
      'replacement.db',
      'replacement-target',
    )
    const preservedOriginalPath = path.join(tempDir.path, 'original-preserved.db')
    const originalBytesBefore = fs.readFileSync(targetPath)
    const replacementBytesBefore = fs.readFileSync(replacementPath)
    const probe = createProbe({
      afterClose: () => {
        fs.renameSync(targetPath, preservedOriginalPath)
        fs.renameSync(replacementPath, targetPath)
      },
    })

    expectFailure(
      createInspector(probe.Database, () => targetPath).inspect(),
      'TARGET_CHANGED',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(fs.readFileSync(preservedOriginalPath).equals(originalBytesBefore)).toBe(true)
    expect(fs.readFileSync(targetPath).equals(replacementBytesBefore)).toBe(true)
  })

  it('23 rejects a sidecar appearing after close and leaves it in place', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const sourceBytesBefore = fs.readFileSync(databasePath)
    const sidecarPath = databasePath + '-wal'
    const sidecarBytes = Buffer.from('post close WAL marker', 'utf8')
    const probe = createProbe({
      afterClose: () => {
        fs.writeFileSync(sidecarPath, sidecarBytes)
      },
    })

    expectFailure(
      createInspector(probe.Database, () => databasePath).inspect(),
      'TARGET_SIDECARS_PRESENT',
    )
    expect(probe.record.closeCalls).toBe(1)
    expect(fs.readFileSync(databasePath).equals(sourceBytesBefore)).toBe(true)
    expect(fs.readFileSync(sidecarPath).equals(sidecarBytes)).toBe(true)
  })

  it('24 keeps frozen configuration and each result independent after failure and target changes', async () => {
    const tempDir = createOwnedTempDir()
    const firstTarget = await createMigratedDatabase(tempDir, 'first.db', 'sentinel-first')
    const secondTarget = await createMigratedDatabase(tempDir, 'second.db', 'sentinel-second')
    const firstBytesBefore = fs.readFileSync(firstTarget)
    const secondBytesBefore = fs.readFileSync(secondTarget)
    const resolutions = ['relative.db', firstTarget, secondTarget]
    let resolverCalls = 0
    const resolver = () => {
      const value = resolutions[resolverCalls]
      resolverCalls += 1
      return value
    }
    const probe = createProbe()
    const frozenDependencies = Object.freeze({
      Database: probe.Database,
      resolveDatabasePath: resolver,
    })
    const inspector = createDatabaseRestoreTargetInspector(frozenDependencies)

    const firstResult = inspector.inspect()
    expectFailure(firstResult, 'TARGET_PATH_INVALID')

    const secondResult = inspector.inspect()
    expectSuccess(secondResult)
    if (secondResult.ok) {
      Object.assign(secondResult, { restoreReady: true, verification: 'mutated' })
    }

    const thirdResult = inspector.inspect()
    expectSuccess(thirdResult)
    expect(thirdResult).not.toBe(secondResult)
    if (thirdResult.ok) expect(thirdResult.restoreReady).toBe(false)

    expect(Object.isFrozen(frozenDependencies)).toBe(true)
    expect(resolverCalls).toBe(3)
    expect(resolutions).toEqual(['relative.db', firstTarget, secondTarget])
    expect(probe.record.openCalls.map((call) => call.databasePath)).toEqual([
      firstTarget,
      secondTarget,
    ])
    expect(probe.record.closeCalls).toBe(2)
    expect(fs.readFileSync(firstTarget).equals(firstBytesBefore)).toBe(true)
    expect(fs.readFileSync(secondTarget).equals(secondBytesBefore)).toBe(true)
  })

  it('25 accepts a current target when only its owned parent directory contents change after header close', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const targetBytesBefore = fs.readFileSync(databasePath)
    const targetDirectory = path.dirname(databasePath)
    const directoryBefore = fs.lstatSync(targetDirectory, { bigint: true })
    const canonicalDirectoryBefore = fs.realpathSync.native(targetDirectory)
    const siblingPath = path.join(targetDirectory, 'header-close-owned-sibling.txt')
    const siblingBytes = Buffer.from('owned sibling directory entry', 'utf8')
    const differentMtime = new Date(
      Number(directoryBefore.mtimeNs / 1_000_000n) + 10_000,
    )
    const probe = createProbe()
    const originalOpenSync = fs.openSync.bind(fs)
    const originalCloseSync = fs.closeSync.bind(fs)
    let headerDescriptor: number | undefined
    let headerOpenCalls = 0
    let headerCloseCalls = 0
    let headerClosed = false
    let siblingCreatedAfterHeaderClose = false
    vi.spyOn(fs, 'openSync').mockImplementation((openedPath, flags, mode) => {
      const descriptor = originalOpenSync(openedPath, flags, mode)
      if (typeof openedPath === 'string' && openedPath === databasePath) {
        headerOpenCalls += 1
        headerDescriptor = descriptor
      }
      return descriptor
    })
    vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      if (descriptor === headerDescriptor && !headerClosed) {
        originalCloseSync(descriptor)
        headerClosed = true
        headerCloseCalls += 1
        fs.writeFileSync(siblingPath, siblingBytes)
        fs.utimesSync(targetDirectory, differentMtime, differentMtime)
        siblingCreatedAfterHeaderClose = true
        return
      }
      originalCloseSync(descriptor)
    })

    let result: InspectionResult
    try {
      result = createInspector(probe.Database, () => databasePath).inspect()
      expect(headerOpenCalls).toBe(1)
      expect(headerDescriptor).toBeTypeOf('number')
      expect(headerClosed).toBe(true)
      expect(headerCloseCalls).toBe(1)
    } finally {
      vi.restoreAllMocks()
    }

    const directoryAfter = fs.lstatSync(targetDirectory, { bigint: true })
    expect(siblingCreatedAfterHeaderClose).toBe(true)
    expect(directoryBefore.isDirectory()).toBe(true)
    expect(directoryAfter.isDirectory()).toBe(true)
    expect(directoryAfter.dev).toBe(directoryBefore.dev)
    expect(directoryAfter.ino).toBe(directoryBefore.ino)
    expect(directoryAfter.mtimeNs).not.toBe(directoryBefore.mtimeNs)
    expect(fs.realpathSync.native(targetDirectory)).toBe(canonicalDirectoryBefore)
    expectSuccess(result)
    expect(fs.readFileSync(siblingPath).equals(siblingBytes)).toBe(true)
    expect(fs.readFileSync(databasePath).equals(targetBytesBefore)).toBe(true)
    expect(fs.existsSync(databasePath + '-wal')).toBe(false)
    expect(fs.existsSync(databasePath + '-shm')).toBe(false)
    expect(fs.existsSync(databasePath + '-journal')).toBe(false)
    expect(probe.record.openCalls).toEqual([{
      databasePath,
      options: { readonly: true, fileMustExist: true },
    }])
    expect(probe.record.pragmaCalls).toEqual([
      'journal_mode',
      'integrity_check',
      'user_version',
    ])
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
  })

  it('26 reports integrity failure when owned parent content changes after header close', async () => {
    const tempDir = createOwnedTempDir()
    const databasePath = await createMigratedDatabase(tempDir)
    const targetBytesBefore = fs.readFileSync(databasePath)
    const targetDirectory = path.dirname(databasePath)
    const directoryBefore = fs.lstatSync(targetDirectory, { bigint: true })
    const canonicalDirectoryBefore = fs.realpathSync.native(targetDirectory)
    const siblingPath = path.join(targetDirectory, 'integrity-close-owned-sibling.txt')
    const siblingBytes = Buffer.from('owned integrity sibling entry', 'utf8')
    const differentMtime = new Date(
      Number(directoryBefore.mtimeNs / 1_000_000n) + 10_000,
    )
    const probe = createProbe({ integrityResult: 'not ok' })
    const originalOpenSync = fs.openSync.bind(fs)
    const originalCloseSync = fs.closeSync.bind(fs)
    let headerDescriptor: number | undefined
    let headerOpenCalls = 0
    let headerCloseCalls = 0
    let headerClosed = false
    let siblingCreatedAfterHeaderClose = false
    vi.spyOn(fs, 'openSync').mockImplementation((openedPath, flags, mode) => {
      const descriptor = originalOpenSync(openedPath, flags, mode)
      if (typeof openedPath === 'string' && openedPath === databasePath) {
        headerOpenCalls += 1
        headerDescriptor = descriptor
      }
      return descriptor
    })
    vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      if (descriptor === headerDescriptor && !headerClosed) {
        originalCloseSync(descriptor)
        headerClosed = true
        headerCloseCalls += 1
        fs.writeFileSync(siblingPath, siblingBytes)
        fs.utimesSync(targetDirectory, differentMtime, differentMtime)
        siblingCreatedAfterHeaderClose = true
        return
      }
      originalCloseSync(descriptor)
    })

    let result: InspectionResult
    try {
      result = createInspector(probe.Database, () => databasePath).inspect()
      expect(headerOpenCalls).toBe(1)
      expect(headerDescriptor).toBeTypeOf('number')
      expect(headerClosed).toBe(true)
      expect(headerCloseCalls).toBe(1)
    } finally {
      vi.restoreAllMocks()
    }

    const directoryAfter = fs.lstatSync(targetDirectory, { bigint: true })
    expect(siblingCreatedAfterHeaderClose).toBe(true)
    expect(directoryBefore.isDirectory()).toBe(true)
    expect(directoryAfter.isDirectory()).toBe(true)
    expect(directoryAfter.dev).toBe(directoryBefore.dev)
    expect(directoryAfter.ino).toBe(directoryBefore.ino)
    expect(directoryAfter.mtimeNs).not.toBe(directoryBefore.mtimeNs)
    expect(fs.realpathSync.native(targetDirectory)).toBe(canonicalDirectoryBefore)
    expectFailure(result, 'TARGET_INTEGRITY_FAILED')
    expect(fs.readFileSync(siblingPath).equals(siblingBytes)).toBe(true)
    expect(fs.readFileSync(databasePath).equals(targetBytesBefore)).toBe(true)
    expect(fs.existsSync(databasePath + '-wal')).toBe(false)
    expect(fs.existsSync(databasePath + '-shm')).toBe(false)
    expect(fs.existsSync(databasePath + '-journal')).toBe(false)
    expect(probe.record.openCalls).toEqual([{
      databasePath,
      options: { readonly: true, fileMustExist: true },
    }])
    expect(probe.record.pragmaCalls).toEqual(['journal_mode', 'integrity_check'])
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
  })

  it('27 rejects replacement of an owned target parent by a different owned directory', async () => {
    const tempDir = createOwnedTempDir()
    const targetParent = tempDir.mkdir('target-parent')
    const replacementParent = tempDir.mkdir('replacement-parent')
    const targetPath = await createMigratedDatabase(
      { ...tempDir, path: targetParent },
      'target.db',
      'original-target-parent',
    )
    const replacementPath = await createMigratedDatabase(
      { ...tempDir, path: replacementParent },
      'target.db',
      'replacement-target-parent',
    )
    const originalBytesBefore = fs.readFileSync(targetPath)
    const replacementBytesBefore = fs.readFileSync(replacementPath)
    const originalParentBefore = fs.lstatSync(targetParent, { bigint: true })
    const replacementParentBefore = fs.lstatSync(replacementParent, { bigint: true })
    const originalParentCanonical = fs.realpathSync.native(targetParent)
    const replacementParentCanonical = fs.realpathSync.native(replacementParent)
    const displacedParent = path.join(tempDir.path, 'displaced-target-parent')

    expect(originalParentBefore.isDirectory()).toBe(true)
    expect(replacementParentBefore.isDirectory()).toBe(true)
    expect(
      originalParentBefore.dev !== replacementParentBefore.dev ||
        originalParentBefore.ino !== replacementParentBefore.ino,
    ).toBe(true)
    expect(originalParentCanonical).not.toBe(replacementParentCanonical)

    let directorySwapCompleted = false
    const probe = createProbe({
      afterClose: () => {
        fs.renameSync(targetParent, displacedParent)
        fs.renameSync(replacementParent, targetParent)
        directorySwapCompleted = true
      },
    })

    expectFailure(
      createInspector(probe.Database, () => targetPath).inspect(),
      'TARGET_CHANGED',
    )

    const displacedParentAfter = fs.lstatSync(displacedParent, { bigint: true })
    const targetParentAfter = fs.lstatSync(targetParent, { bigint: true })
    const displacedDatabasePath = path.join(displacedParent, 'target.db')
    const replacementDatabaseAtTargetPath = path.join(targetParent, 'target.db')
    expect(directorySwapCompleted).toBe(true)
    expect(fs.existsSync(displacedParent)).toBe(true)
    expect(fs.existsSync(targetParent)).toBe(true)
    expect(fs.existsSync(replacementParent)).toBe(false)
    expect(displacedParentAfter.dev).toBe(originalParentBefore.dev)
    expect(displacedParentAfter.ino).toBe(originalParentBefore.ino)
    expect(targetParentAfter.dev).toBe(replacementParentBefore.dev)
    expect(targetParentAfter.ino).toBe(replacementParentBefore.ino)
    expect(fs.realpathSync.native(targetParent)).toBe(originalParentCanonical)
    expect(fs.realpathSync.native(displacedParent)).not.toBe(originalParentCanonical)
    expect(fs.readFileSync(displacedDatabasePath).equals(originalBytesBefore)).toBe(true)
    expect(fs.readFileSync(replacementDatabaseAtTargetPath).equals(replacementBytesBefore)).toBe(true)
    expect(fs.existsSync(displacedDatabasePath + '-wal')).toBe(false)
    expect(fs.existsSync(displacedDatabasePath + '-shm')).toBe(false)
    expect(fs.existsSync(displacedDatabasePath + '-journal')).toBe(false)
    expect(fs.existsSync(replacementDatabaseAtTargetPath + '-wal')).toBe(false)
    expect(fs.existsSync(replacementDatabaseAtTargetPath + '-shm')).toBe(false)
    expect(fs.existsSync(replacementDatabaseAtTargetPath + '-journal')).toBe(false)
    expect(probe.record.openCalls).toEqual([{
      databasePath: targetPath,
      options: { readonly: true, fileMustExist: true },
    }])
    expect(probe.record.pragmaCalls).toEqual([
      'journal_mode',
      'integrity_check',
      'user_version',
    ])
    expect(probe.record.closeCalls).toBe(1)
    expect(probe.record.closedHandles).toBe(1)
  })
})
