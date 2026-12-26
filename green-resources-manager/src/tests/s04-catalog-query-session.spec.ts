/** @vitest-environment node */
import { mkdtempSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3-multiple-ciphers')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { ensureLibraryPolicySchema, getLibraryPolicy, setReviewState } = require('../../electron/database/library-policy-repository')
const { assertOrdinaryTransferClear } = require('../../electron/private/library-transfer')
const { resolveExistingDatabaseSnapshotPath } = require('../../electron/services/database-snapshot-source')
const { createCatalogQueryConnection } = require('../../electron/services/catalog-query-connection')
const { createCatalogSessionController } = require('../../electron/services/catalog-session')
const CANARY = 'PRIVATE_CANARY_7429'
type Sqlite = InstanceType<typeof Database>

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'myhub-s04-query-host-'))
  const databasePath = join(root, 'fixture.sqlite')
  const writer = new Database(databasePath)
  for (const migration of MIGRATIONS) {
    writer.transaction(() => {
      migration.up(writer)
      writer.pragma('user_version = ' + migration.version)
    })()
  }
  const { libraryId } = ensureLibraryPolicySchema(writer)
  setReviewState(writer, 'completed')
  const insert = writer.prepare("INSERT INTO novel (id, jsonData, timestamp, version) VALUES (?, ?, '2026-01-01', 'test')")
  const addResource = (id: string) => insert.run(id, JSON.stringify({ name: CANARY, contentRating: 'general' }))
  addResource('first')
  let current = true
  const connections: Sqlite[] = []
  const assertCurrent = () => { if (!current) throw new Error('CATALOG_UNAVAILABLE') }
  const validateSlice = vi.fn()
  const createConnection = (idleMs?: number, assertPathCurrent?: () => void) => createCatalogQueryConnection({
    Database: class extends Database {
      constructor(path: string, options: object) {
        super(path, options)
        connections.push(this)
      }
    },
    databasePath,
    assertCurrent,
    assertPathCurrent,
    idleMs,
    validateDatabase(db: Sqlite) {
      validateSlice()
      assertOrdinaryTransferClear(db)
      const policy = getLibraryPolicy(db)
      if (policy.libraryId !== libraryId || policy.reviewState !== 'completed') throw new Error('CATALOG_UNAVAILABLE')
    },
  })
  return {
    root, databasePath, writer, libraryId, connections, addResource, createConnection, validateSlice, assertCurrent,
    revoke() { current = false },
    close() {
      for (const db of connections) if (db.open) db.close()
      if (writer.open) writer.close()
      rmSync(root, { recursive: true })
    },
  }
}

const countResources = (db: Sqlite) => db.prepare('SELECT count(*) FROM novel').pluck().get()
function readQuery(connection: ReturnType<typeof createCatalogQueryConnection>, read = countResources) {
  return connection.withQueryDatabase((db: Sqlite, validateSlice: () => void) => db.transaction(() => {
    validateSlice()
    return read(db)
  })())
}

it('lazily reuses a read-only file connection, sees external commits, and reopens after idle', () => {
  vi.useFakeTimers()
  const item = fixture()
  const query = item.createConnection(1000)
  try {
    expect(item.connections).toHaveLength(0)
    expect(readQuery(query)).toBe(1)
    const [connection] = item.connections
    expect(connection.readonly).toBe(true)
    expect(connection.inTransaction).toBe(false)
    item.addResource('second')
    expect(readQuery(query)).toBe(2)
    expect(item.connections).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(connection.open).toBe(false)
    expect(readQuery(query)).toBe(2)
    expect(item.connections).toHaveLength(2)
    query.disposeQueryDatabase()
    expect(item.connections[1].open).toBe(false)
    expect(() => readQuery(query)).toThrow('CATALOG_UNAVAILABLE')
  } finally {
    query.disposeQueryDatabase()
    item.close()
    vi.useRealTimers()
  }
})

it('rejects missing and replaced files, even when the replacement has the same library identity', async () => {
  const item = fixture()
  const previous = item.createConnection(1000)
  const unchangedSession = item.createConnection(1000)
  const retiredPath = join(item.root, 'retired.sqlite')
  const replacementPath = join(item.root, 'replacement.sqlite')
  try {
    await item.writer.backup(replacementPath)
    item.writer.close()
    vi.useFakeTimers()
    expect(readQuery(previous)).toBe(1)
    expect(readQuery(unchangedSession)).toBe(1)
    if (process.platform === 'win32') {
      // SQLite's Windows file handle denies replacement until the owner closes it.
      vi.advanceTimersByTime(1000)
    }
    renameSync(item.databasePath, retiredPath)
    expect(() => readQuery(previous)).toThrow('CATALOG_UNAVAILABLE')
    expect(item.connections[0].open).toBe(false)
    renameSync(replacementPath, item.databasePath)
    expect(() => readQuery(unchangedSession)).toThrow('CATALOG_UNAVAILABLE')
    expect(item.connections[1].open).toBe(false)
    const fresh = item.createConnection()
    try {
      expect(readQuery(fresh)).toBe(1)
    } finally {
      fresh.disposeQueryDatabase()
    }
  } finally {
    previous.disposeQueryDatabase()
    unchangedSession.disposeQueryDatabase()
    vi.useRealTimers()
    item.close()
  }
})

it('checks the current policy and transfer lock on the reused handle and closes on mid-slice revocation', () => {
  const item = fixture()
  const query = item.createConnection()
  try {
    expect(readQuery(query)).toBe(1)
    setReviewState(item.writer, 'pending')
    expect(() => readQuery(query)).toThrow('CATALOG_UNAVAILABLE')
    expect(item.connections[0].open).toBe(false)
    setReviewState(item.writer, 'completed')
    expect(readQuery(query)).toBe(1)
    item.writer.exec("CREATE TABLE ordinary_transfer_lock (singleton, operation, active); INSERT INTO ordinary_transfer_lock VALUES (1, 'fixture', 1)")
    expect(() => readQuery(query)).toThrow('TRANSFER_PAUSED')
    expect(item.connections[1].open).toBe(false)
    item.writer.exec('DELETE FROM ordinary_transfer_lock')
    expect(() => readQuery(query, (db: Sqlite) => {
      expect(countResources(db)).toBe(1)
      item.revoke()
      query.disposeQueryDatabase()
      expect(db.open).toBe(true)
      return countResources(db)
    })).toThrow('CATALOG_UNAVAILABLE')
    expect(item.connections[2].open).toBe(false)
  } finally {
    query.disposeQueryDatabase()
    item.close()
  }
})

it('requires authorization inside the transaction and refuses asynchronous slices', () => {
  const item = fixture()
  const query = item.createConnection()
  try {
    expect(() => query.withQueryDatabase(countResources)).toThrow('CATALOG_QUERY_MUST_BE_SYNCHRONOUS')
    expect(item.connections[0].open).toBe(false)
    expect(() => query.withQueryDatabase((_db: Sqlite, validateSlice: () => void) => validateSlice()))
      .toThrow('CATALOG_QUERY_REQUIRES_TRANSACTION')
    expect(item.connections[1].open).toBe(false)
    expect(() => query.withQueryDatabase((db: Sqlite, validateSlice: () => void) => {
      db.transaction(validateSlice)()
      return Promise.resolve(1)
    })).toThrow('CATALOG_QUERY_MUST_BE_SYNCHRONOUS')
    expect(item.connections[2].open).toBe(false)
  } finally {
    query.disposeQueryDatabase()
    item.close()
  }
})

it('routes read actions to the retained connection, bounds duplicate calls, and drops late results', async () => {
  const item = fixture()
  const frame = {}
  const withDatabase = vi.fn((operation: (db: Sqlite) => unknown) => operation(item.writer))
  const catalog = createCatalogSessionController({
    resolve(owner: object) {
      if (owner !== frame) return null
      const query = item.createConnection()
      return {
        ...query,
        scope: 'public',
        libraryId: item.libraryId,
        assertCurrent: query.assertQueryDatabaseCurrent,
        withDatabase,
        monitor: { chooseDirectory: async () => null },
      }
    },
  })
  try {
    const start = () => catalog.request(frame, { action: 'session' })
    const session = await start()
    expect(session).toMatchObject({ ok: true })
    const request = (action: string) => catalog.request(frame, {
      action, sessionId: session.sessionId, libraryId: item.libraryId,
    })
    const inFlight = request('query')
    expect(await request('query')).toEqual({ ok: false, code: 'CATALOG_UNAVAILABLE' })
    expect(await inFlight).toMatchObject({ ok: true, total: 1 })
    item.addResource('second')
    expect(await request('statistics')).toMatchObject({ ok: true, total: 2 })
    expect(item.connections).toHaveLength(1)
    expect(withDatabase).not.toHaveBeenCalled()
    expect(await request('savedFilters')).toMatchObject({ ok: true })
    expect(withDatabase).toHaveBeenCalled()
    const late = request('query')
    const replacement = await start()
    expect(await late).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
    expect(item.connections[0].open).toBe(false)
    expect(replacement).toMatchObject({ ok: true })
    expect(await catalog.request(frame, {
      action: 'query', sessionId: replacement.sessionId, libraryId: item.libraryId,
    })).toMatchObject({ ok: true, total: 2 })
    expect(item.connections).toHaveLength(2)
  } finally {
    catalog.dispose()
    item.close()
  }
})

it('runs strict resolution at boundaries only and rejects a path change at final delivery', async () => {
  const item = fixture()
  const frame = {}
  let selectedPath = item.databasePath
  const assertPathCurrent = vi.fn(() => {
    const resolved = resolveExistingDatabaseSnapshotPath({
      testDatabasePath: selectedPath,
      testMode: true,
      tempDataRoot: undefined,
      smokeMode: false,
      cwd: item.root,
    })
    if (resolved !== item.databasePath) throw new Error('CATALOG_UNAVAILABLE')
  })
  const catalog = createCatalogSessionController({
    resolve: () => {
      const query = item.createConnection(undefined, assertPathCurrent)
      return {
        ...query,
        scope: 'public',
        libraryId: item.libraryId,
        assertQueryCurrent: item.assertCurrent,
        assertCurrent() {
          assertPathCurrent()
          query.assertQueryDatabaseCurrent()
        },
        withDatabase: (operation: (db: Sqlite) => unknown) => operation(item.writer),
        monitor: { chooseDirectory: async () => null },
      }
    },
  })
  try {
    const replacementPath = join(item.root, 'other.sqlite')
    await item.writer.backup(replacementPath)
    item.writer.transaction(() => {
      for (let i = 0; i < 8192; i++) item.addResource('item-' + i)
    })()
    const session = await catalog.request(frame, { action: 'session' })
    expect(session).toMatchObject({ ok: true })
    const request = () => catalog.request(frame, {
      action: 'query', sessionId: session.sessionId, libraryId: item.libraryId,
    })
    assertPathCurrent.mockClear()
    expect(await request()).toMatchObject({ ok: true, total: 8193 })
    expect(item.validateSlice.mock.calls.length).toBeGreaterThan(3)
    expect(assertPathCurrent).toHaveBeenCalledTimes(3)

    assertPathCurrent.mockClear()
    const originalCheck = assertPathCurrent.getMockImplementation()!
    assertPathCurrent.mockImplementation(() => {
      if (assertPathCurrent.mock.calls.length === 2) selectedPath = replacementPath
      originalCheck()
    })
    expect(await request()).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
    expect(assertPathCurrent).toHaveBeenCalledTimes(2)
    expect(item.connections).toHaveLength(1)
    expect(item.connections[0].open).toBe(false)
  } finally {
    catalog.dispose()
    item.close()
  }
})
