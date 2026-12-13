import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'

const FIXTURE_DB_TOKEN = 'owned-sqlite-read-close-fixture'
const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]
const PAGE_EXISTENCE_SQL = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
const GAMES_SELECT_ALL_SQL = "SELECT row.id, row.jsonData, row.timestamp, row.version FROM \"games\" AS row ORDER BY json_extract(row.jsonData, '$.addedDate') DESC"
const GAMES_SELECT_BY_ID_SQL = 'SELECT id, jsonData, timestamp, version FROM "games" WHERE id = ?'
const EXPECTED_VM_REQUIRES = [
  'path',
  'fs',
  'node:util',
  '../utils/data-root',
  '../utils/constants',
  './reading-state-repository',
  './resource-table-map',
  './category-ids',
  './resource-identity',
  './tag-index-repository',
  'better-sqlite3',
]

type ScenarioMode =
  | 'constructor-throws'
  | 'ensure-throws'
  | 'select-and-close-throw'
  | 'select-success-close-throws'

type GetTarget = 'all' | 'get'

type SqlitePublicApi = {
  __setTestDbPath(path: string): void
  __resetTestDbPath(): void
  getTableResources(inputType: string, conditions: undefined): Promise<unknown>
  getResourceById(inputType: string, resourceId: string): Promise<unknown>
}

type FakeStatement = {
  all?: () => unknown
  get?: (...args: unknown[]) => unknown
}

type FakeConnection = {
  readonly open: boolean
  exec(sql: string): void
  prepare(sql: string): FakeStatement
  close(): void
  releaseForTestCleanup(): void
}

type ScenarioCounters = {
  vmRequires: string[]
  fsTouches: string[]
  cwdCalls: number
  tagSyncCalls: number
  tagDeleteCalls: number
  databaseConstructorCalls: number
  databasePaths: unknown[]
  connections: FakeConnection[]
  execSql: string[]
  preparedSql: string[]
  gamesPageLookupArgs: unknown[]
  allCalls: number
  getCalls: number
  getArgs: unknown[]
  closeCalls: number
  cleanupReleases: number
  unexpectedOperations: string[]
}

function createScenario(mode: ScenarioMode, target: GetTarget) {
  const counters: ScenarioCounters = {
    vmRequires: [],
    fsTouches: [],
    cwdCalls: 0,
    tagSyncCalls: 0,
    tagDeleteCalls: 0,
    databaseConstructorCalls: 0,
    databasePaths: [],
    connections: [],
    execSql: [],
    preparedSql: [],
    gamesPageLookupArgs: [],
    allCalls: 0,
    getCalls: 0,
    getArgs: [],
    closeCalls: 0,
    cleanupReleases: 0,
    unexpectedOperations: [],
  }

  const sourcePath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../electron/database/sqlite.js',
  )
  const source = readFileSync(sourcePath, 'utf8')
  const hostRequire = createRequire(sourcePath)
  const ownedConstructorError = new Error('owned SQLite constructor failure')
  const ownedEnsureError = new Error('owned resource-table ensure failure')
  const ownedSelectError = new Error('owned resource SELECT failure')
  const ownedCloseError = new Error('owned SQLite close failure')

  function rejectUnexpected(operation: string): never {
    counters.unexpectedOperations.push(operation)
    throw new Error('Unexpected isolated SQLite operation: ' + operation)
  }

  const createStatements = RESOURCE_TABLES.map((tableName) =>
    'CREATE TABLE IF NOT EXISTS "' + tableName + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)',
  )
  const allowedCreateStatements = new Set(createStatements)

  const fakeRow = {
    id: 'owned-game',
    jsonData: JSON.stringify({
      resourceType: 'games',
      name: 'Synthetic game',
      developers: ['Synthetic studio'],
      addedDate: '2026-10-10T00:00:00.000Z',
    }),
    timestamp: 'synthetic-timestamp',
    version: 'synthetic-version',
  }

  function createConnection(): FakeConnection {
    let open = true

    const connection: FakeConnection = {
      get open() {
        return open
      },
      exec(sql: string) {
        if (!open) rejectUnexpected('exec after close')
        if (!allowedCreateStatements.has(sql)) rejectUnexpected('exec: ' + sql)
        counters.execSql.push(sql)
        if (mode === 'ensure-throws' && counters.execSql.length === 1) {
          throw ownedEnsureError
        }
      },
      prepare(sql: string) {
        if (!open) rejectUnexpected('prepare after close')
        counters.preparedSql.push(sql)

        if (sql === PAGE_EXISTENCE_SQL && target === 'all') {
          return {
            get(...args: unknown[]) {
              counters.gamesPageLookupArgs.push(args[0])
              if (args[0] !== 'games_page') {
                return rejectUnexpected('games_page existence lookup argument')
              }
              return undefined
            },
          }
        }

        if (sql === GAMES_SELECT_ALL_SQL && target === 'all') {
          return {
            all() {
              counters.allCalls += 1
              if (mode === 'select-and-close-throw') throw ownedSelectError
              return [fakeRow]
            },
          }
        }

        if (sql === GAMES_SELECT_BY_ID_SQL && target === 'get') {
          return {
            get(...args: unknown[]) {
              counters.getCalls += 1
              counters.getArgs.push(args[0])
              if (args[0] !== 'owned-game') {
                return rejectUnexpected('games resource id lookup argument')
              }
              if (mode === 'select-and-close-throw') throw ownedSelectError
              return fakeRow
            },
          }
        }

        return rejectUnexpected('prepare: ' + sql)
      },
      close() {
        counters.closeCalls += 1
        if (!open) rejectUnexpected('close after connection already closed')
        if (mode === 'select-and-close-throw' || mode === 'select-success-close-throws') {
          throw ownedCloseError
        }
        open = false
      },
      releaseForTestCleanup() {
        if (open) {
          open = false
          counters.cleanupReleases += 1
        }
      },
    }

    counters.connections.push(connection)
    return connection
  }

  const fakeDatabase = function FakeDatabase(databasePath: unknown) {
    counters.databaseConstructorCalls += 1
    counters.databasePaths.push(databasePath)
    if (databasePath !== FIXTURE_DB_TOKEN) {
      return rejectUnexpected('Database constructor path')
    }
    if (mode === 'constructor-throws') throw ownedConstructorError
    return createConnection()
  }

  const guardedFs = new Proxy(Object.create(null) as object, {
    get(_target, property) {
      counters.fsTouches.push(String(property))
      return rejectUnexpected('fs.' + String(property))
    },
  })

  const tagIndexDouble = {
    syncEntityTagsTx() {
      counters.tagSyncCalls += 1
      return rejectUnexpected('syncEntityTagsTx')
    },
    deleteEntityTagsTx() {
      counters.tagDeleteCalls += 1
      return rejectUnexpected('deleteEntityTagsTx')
    },
  }

  function guardedRequire(request: string): unknown {
    counters.vmRequires.push(request)
    switch (request) {
      case 'path':
        return hostRequire('path')
      case 'fs':
        return guardedFs
      case 'node:util':
        return { isDeepStrictEqual }
      case '../utils/data-root':
        // Injected DB reads must never consult runtime data roots.
        return new Proxy({}, { get: (_target, key) => rejectUnexpected('data-root.' + String(key)) })
      case '../utils/constants':
        // Read-only games scenarios never use TXT save normalization. Keep its
        // required constant inert rather than loading another runtime boundary.
        return Object.freeze({ TEXT_SESSION_FORMATS: Object.freeze(['.txt']) })
      case './reading-state-repository':
        return Object.freeze({
          NUMERIC_FIELDS: Object.freeze([
            'readProgress', 'currentPage', 'currentChapter', 'readTime', 'totalWords', 'totalChars',
          ]),
        })
      case './resource-table-map':
        return hostRequire('./resource-table-map')
      case './category-ids':
        return hostRequire('./category-ids')
      case './resource-identity':
        return hostRequire('./resource-identity')
      case './tag-index-repository':
        return tagIndexDouble
      case 'better-sqlite3':
        return fakeDatabase
      default:
        return rejectUnexpected('require: ' + request)
    }
  }

  const isolatedModule: { exports: Record<string, unknown> } = { exports: {} }
  const vmProcess = {
    env: Object.freeze({ VITEST: 'true', NODE_ENV: 'test' }),
    cwd() {
      counters.cwdCalls += 1
      return rejectUnexpected('process.cwd')
    },
  }
  const inertConsole = {
    log() {},
    warn() {},
    error() {},
  }

  const factory = new Script(
    '(function (require, module, exports, __filename, __dirname, process, console) {\n' +
      source +
      '\n})',
    { filename: sourcePath },
  ).runInNewContext({})

  factory(
    guardedRequire,
    isolatedModule,
    isolatedModule.exports,
    sourcePath,
    dirname(sourcePath),
    vmProcess,
    inertConsole,
  )

  const sqlite = isolatedModule.exports as unknown as SqlitePublicApi
  sqlite.__setTestDbPath(FIXTURE_DB_TOKEN)

  return {
    sqlite,
    counters,
    createStatements,
    ownedConstructorError,
    ownedEnsureError,
    ownedSelectError,
    ownedCloseError,
    dispose() {
      try {
        for (const connection of counters.connections) {
          connection.releaseForTestCleanup()
        }
      } finally {
        sqlite.__resetTestDbPath()
      }
    },
  }
}

function invokePublicGet(scenario: ReturnType<typeof createScenario>, target: GetTarget) {
  return target === 'all'
    ? scenario.sqlite.getTableResources('games', undefined)
    : scenario.sqlite.getResourceById('games', 'owned-game')
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

function expectIsolatedBoundary(scenario: ReturnType<typeof createScenario>) {
  expect(scenario.counters.vmRequires).toEqual(EXPECTED_VM_REQUIRES)
  expect(scenario.counters.fsTouches).toEqual([])
  expect(scenario.counters.cwdCalls).toBe(0)
  expect(scenario.counters.tagSyncCalls).toBe(0)
  expect(scenario.counters.tagDeleteCalls).toBe(0)
  expect(scenario.counters.databaseConstructorCalls).toBe(1)
  expect(scenario.counters.databasePaths).toEqual([FIXTURE_DB_TOKEN])
  expect(scenario.counters.unexpectedOperations).toEqual([])
}

function expectNoResourceSelect(scenario: ReturnType<typeof createScenario>) {
  expect(scenario.counters.preparedSql).toEqual([])
  expect(scenario.counters.gamesPageLookupArgs).toEqual([])
  expect(scenario.counters.allCalls).toBe(0)
  expect(scenario.counters.getCalls).toBe(0)
  expect(scenario.counters.getArgs).toEqual([])
}

function expectResourceTablesEnsured(scenario: ReturnType<typeof createScenario>) {
  expect(scenario.counters.execSql).toEqual(scenario.createStatements)
}

function expectResourceSelectReached(
  scenario: ReturnType<typeof createScenario>,
  target: GetTarget,
) {
  expect(scenario.counters.preparedSql).toEqual(
    target === 'all'
      ? [PAGE_EXISTENCE_SQL, GAMES_SELECT_ALL_SQL]
      : [GAMES_SELECT_BY_ID_SQL],
  )
  expect(scenario.counters.allCalls).toBe(target === 'all' ? 1 : 0)
  expect(scenario.counters.getCalls).toBe(target === 'get' ? 1 : 0)
  expect(scenario.counters.gamesPageLookupArgs).toEqual(
    target === 'all' ? ['games_page'] : [],
  )
  expect(scenario.counters.getArgs).toEqual(
    target === 'get' ? ['owned-game'] : [],
  )
}

it('getTableResources preserves its constructor error without creating a connection', async () => {
  const scenario = createScenario('constructor-throws', 'all')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'all'))

    expect(rejection).toBe(scenario.ownedConstructorError)
    expectIsolatedBoundary(scenario)
    expect(scenario.counters.connections).toHaveLength(0)
    expect(scenario.counters.execSql).toEqual([])
    expectNoResourceSelect(scenario)
    expect(scenario.counters.closeCalls).toBe(0)
  } finally {
    scenario.dispose()
  }
})

it('getResourceById preserves its constructor error without creating a connection', async () => {
  const scenario = createScenario('constructor-throws', 'get')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'get'))

    expect(rejection).toBe(scenario.ownedConstructorError)
    expectIsolatedBoundary(scenario)
    expect(scenario.counters.connections).toHaveLength(0)
    expect(scenario.counters.execSql).toEqual([])
    expectNoResourceSelect(scenario)
    expect(scenario.counters.closeCalls).toBe(0)
  } finally {
    scenario.dispose()
  }
})

it('getTableResources preserves its ensure error and closes its owned connection', async () => {
  const scenario = createScenario('ensure-throws', 'all')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'all'))

    expect(rejection).toBe(scenario.ownedEnsureError)
    expectIsolatedBoundary(scenario)
    expect(scenario.counters.connections).toHaveLength(1)
    expect(scenario.counters.execSql).toEqual([scenario.createStatements[0]])
    expectNoResourceSelect(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(false)
  } finally {
    scenario.dispose()
  }
})

it('getResourceById preserves its ensure error and closes its owned connection', async () => {
  const scenario = createScenario('ensure-throws', 'get')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'get'))

    expect(rejection).toBe(scenario.ownedEnsureError)
    expectIsolatedBoundary(scenario)
    expect(scenario.counters.connections).toHaveLength(1)
    expect(scenario.counters.execSql).toEqual([scenario.createStatements[0]])
    expectNoResourceSelect(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(false)
  } finally {
    scenario.dispose()
  }
})

it('getTableResources preserves its SELECT error when close also fails', async () => {
  const scenario = createScenario('select-and-close-throw', 'all')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'all'))

    expect(rejection).toBe(scenario.ownedSelectError)
    expectResourceSelectReached(scenario, 'all')
    expectIsolatedBoundary(scenario)
    expectResourceTablesEnsured(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(true)
  } finally {
    scenario.dispose()
  }
})

it('getResourceById preserves its SELECT error when close also fails', async () => {
  const scenario = createScenario('select-and-close-throw', 'get')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'get'))

    expect(rejection).toBe(scenario.ownedSelectError)
    expectResourceSelectReached(scenario, 'get')
    expectIsolatedBoundary(scenario)
    expectResourceTablesEnsured(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(true)
  } finally {
    scenario.dispose()
  }
})

it('getTableResources rejects with the close error after a successful SELECT', async () => {
  const scenario = createScenario('select-success-close-throws', 'all')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'all'))

    expect(rejection).toBe(scenario.ownedCloseError)
    expectResourceSelectReached(scenario, 'all')
    expectIsolatedBoundary(scenario)
    expectResourceTablesEnsured(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(true)
  } finally {
    scenario.dispose()
  }
})

it('getResourceById rejects with the close error after a successful SELECT', async () => {
  const scenario = createScenario('select-success-close-throws', 'get')
  try {
    const rejection = await captureRejection(invokePublicGet(scenario, 'get'))

    expect(rejection).toBe(scenario.ownedCloseError)
    expectResourceSelectReached(scenario, 'get')
    expectIsolatedBoundary(scenario)
    expectResourceTablesEnsured(scenario)
    expect(scenario.counters.closeCalls).toBe(1)
    expect(scenario.counters.connections[0]?.open).toBe(true)
  } finally {
    scenario.dispose()
  }
})

