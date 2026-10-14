// @vitest-environment node
import Database from 'better-sqlite3'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const { inspectOpenDatabase } = require('../../../electron/services/database-restore-semantic-inspection')
const { createDatabaseSnapshotSourceFactory } = require('../../../electron/services/database-snapshot-source')
const { getLatestVersion } = require('../../../electron/database/migrations')
const tempDirs: TempDir[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const directory of tempDirs.splice(0)) directory.cleanup()
})

function fixture(alter?: (database: Database.Database) => void) {
  const directory = createTempDir()
  tempDirs.push(directory)
  const databasePath = join(directory.path, 'synthetic.db')
  const database = new Database(databasePath)
  try {
    database.exec(`
      CREATE TABLE games (id TEXT, jsonData TEXT);
      CREATE TABLE settings (id TEXT, jsonData TEXT);
      CREATE TABLE user (id TEXT, jsonData TEXT);
      CREATE TABLE pages (id TEXT, name TEXT);
      CREATE TABLE categories (id TEXT);
      CREATE TABLE resource_tags (resourceId TEXT, resourceType TEXT, tagCanonical TEXT);
    `)
    database.pragma('user_version = ' + getLatestVersion())
    alter?.(database)
  } finally {
    database.close()
  }
  return { directory, databasePath }
}

function inspectFixture(
  owned: ReturnType<typeof fixture>,
  expected: unknown,
  beforeInspect?: (database: Database.Database) => void,
) {
  const bytes = readFileSync(owned.databasePath)
  const entries = readdirSync(owned.directory.path).sort()
  const open = createDatabaseSnapshotSourceFactory({
    Database,
    resolveDatabasePath: () => owned.databasePath,
  })
  const database: Database.Database = open()
  const close = vi.spyOn(database, 'close')
  try {
    expect(database.readonly).toBe(true)
    beforeInspect?.(database)
    expect(inspectOpenDatabase(database)).toEqual(expected)
    expect(close).not.toHaveBeenCalled()
    expect(database.open).toBe(true)
    // The caller still owns a usable native connection after every result.
    expect(database.prepare('SELECT 1 AS value').get()).toEqual({ value: 1 })
    expect(readFileSync(owned.databasePath)).toEqual(bytes)
    expect(readdirSync(owned.directory.path).sort()).toEqual(entries)
  } finally {
    database.close()
  }
  expect(close).toHaveBeenCalledTimes(1)
  expect(database.open).toBe(false)
  expect(readFileSync(owned.databasePath)).toEqual(bytes)
  expect(readdirSync(owned.directory.path).sort()).toEqual(entries)
}

const failure = (code: string) => ({ ok: false, code })

describe('shared readonly restore semantic inspection with native SQLite', () => {
  it('accepts the current identity schema without admitting restore or owning the connection', () => {
    inspectFixture(fixture(), {
      ok: true,
      schemaVersion: getLatestVersion(),
      verification: 'existing-database-readonly',
      restoreReady: false,
    })
  })

  it('rejects a native non-delete connection journal mode', () => {
    inspectFixture(fixture(), failure('TARGET_JOURNAL_MODE_UNSAFE'), (database) => {
      // Connection-local mode, configured by the fixture, not by inspection.
      expect(database.pragma('journal_mode = MEMORY', { simple: true })).toBe('memory')
    })
  })

  it('rejects a real integrity_check failure', () => {
    let indexPage = 0
    let pageSize = 0
    const owned = fixture((database) => {
      database.exec("INSERT INTO games VALUES ('fixture', '{}'); CREATE INDEX fixture_index ON games(id)")
      indexPage = (database.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'fixture_index'").get() as { rootpage: number }).rootpage
      pageSize = database.pragma('page_size', { simple: true }) as number
    })
    // Corrupt only the owned fixture's index leaf cell count, leaving the table
    // readable. Native integrity_check must detect its missing index entry.
    const bytes = readFileSync(owned.databasePath)
    const pageOffset = (indexPage - 1) * pageSize
    expect(bytes[pageOffset]).toBe(0x0a)
    bytes.writeUInt16BE(0, pageOffset + 3)
    writeFileSync(owned.databasePath, bytes)
    inspectFixture(owned, failure('TARGET_INTEGRITY_FAILED'))
  })

  it.each([0, getLatestVersion() + 1])('rejects user_version %s', (version) => {
    inspectFixture(fixture((database) => {
      database.pragma('user_version = ' + version)
    }), failure('TARGET_VERSION_MISMATCH'))
  })

  it.each([
    ['missing table', 'DROP TABLE resource_tags'],
    ['missing column', 'ALTER TABLE games DROP COLUMN jsonData'],
    ['view instead of table', 'DROP TABLE games; CREATE VIEW games AS SELECT 1 AS id, 2 AS jsonData'],
  ])('rejects %s', (_name, sql) => {
    inspectFixture(fixture((database) => database.exec(sql)), failure('TARGET_SCHEMA_INVALID'))
  })

  it.each(['journal_mode', 'integrity_check', 'user_version'])('maps a %s read exception without leaking detail', (statement) => {
    inspectFixture(fixture(), failure('TARGET_READ_FAILED'), (database) => {
      const pragma = database.pragma.bind(database)
      vi.spyOn(database, 'pragma').mockImplementation((source, options) => {
        if (source === statement) throw new Error('PRIVATE synthetic query failure')
        return pragma(source, options)
      })
    })
  })

  it.each(['SELECT type FROM sqlite_master', 'PRAGMA table_info'])('maps a schema query exception at %s', (statement) => {
    inspectFixture(fixture(), failure('TARGET_READ_FAILED'), (database) => {
      const prepare = database.prepare.bind(database)
      vi.spyOn(database, 'prepare').mockImplementation((source) => {
        if (source.startsWith(statement)) throw new Error('PRIVATE synthetic schema failure')
        return prepare(source)
      })
    })
  })

  it('issues only the existing readonly pragma/schema queries in order', () => {
    inspectFixture(fixture(), {
      ok: true,
      schemaVersion: getLatestVersion(),
      verification: 'existing-database-readonly',
      restoreReady: false,
    }, (database) => {
      const pragma = vi.spyOn(database, 'pragma')
      const prepare = vi.spyOn(database, 'prepare')
      inspectOpenDatabase(database)
      expect(pragma.mock.calls).toEqual([
        ['journal_mode', { simple: true }],
        ['integrity_check', { simple: true }],
        ['user_version', { simple: true }],
      ])
      expect(prepare.mock.calls.map(([sql]) => sql)).toEqual(
        ['games', 'settings', 'user', 'pages', 'categories', 'resource_tags'].flatMap((table) => [
          'SELECT type FROM sqlite_master WHERE name = ?',
          'PRAGMA table_info("' + table + '")',
        ]),
      )
    })
  })
})
