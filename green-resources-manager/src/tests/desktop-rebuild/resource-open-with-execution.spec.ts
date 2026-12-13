// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { isResourceOpenWithSettingsV1 } from '../../utils/resourceOpenWith'

type SettingsRead =
  | { ok: true; settings: unknown }
  | { ok: false; code?: string; message?: string }

type ResourceOpenWithService = {
  getResourceOpenWithOptions(request: unknown): Promise<unknown>
  openResourceWith(request: unknown): Promise<unknown>
}

type ServiceFactory = {
  createResourceOpenWithService(dependencies?: Record<string, unknown>): ResourceOpenWithService
}

type SpawnOptions = {
  cwd: string
  shell: boolean
  stdio: string
}

type SpawnCall = {
  executablePath: unknown
  args: unknown
  options: unknown
  child: EventEmitter & { unref: () => void }
  unrefCalls: number
}

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
}

type FixtureOptions = {
  settings?: SettingsRead
  settingsError?: Error
  getSettingsFromSqlite?: () => Promise<unknown>
  platform?: string
  openPathResult?: string
  rejectOpenExternal?: boolean
  throwOnSpawn?: boolean
  fileEntries?: Record<string, 'file' | 'directory'>
}

type ServiceFixture = {
  service: ResourceOpenWithService
  settingsReads: () => number
  spawnCalls: SpawnCall[]
  shellPathCalls: string[]
  shellUrlCalls: string[]
  spawnStarted: Promise<SpawnCall>
  statPaths: string[]
}

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
type IpcMainFake = { handle(channel: string, handler: IpcHandler): void }
type SystemHandlers = {
  registerIpcHandlers(
    ipcMain: IpcMainFake,
    app: unknown,
    windowsUtils: unknown,
    shell: unknown,
    getMainWindow: () => unknown,
    options: { resourceOpenWithService: ResourceOpenWithService },
  ): void
}
type TrustedWebContentsApi = {
  clearTrustedWebContents(): void
  registerTrustedWebContents(wc: FakeWebContents, role: string, page?: { type?: string; path?: string | null }): boolean
}
type SenderValidationApi = {
  configureSenderValidation(config: { isDev?: boolean; indexPath?: string | null; pagesRoot?: string | null }): void
}
type FakeWebContents = { id: number; isDestroyed(): boolean }
type FakeIpcEvent = {
  sender: FakeWebContents
  senderFrame: { parent: null; url: string }
}
type ActualSqliteResult = {
  ok: boolean
  code?: string
  settings?: unknown
  message?: string
}
type ActualSqliteApi = {
  __setTestDbPath(value: string): void
  __resetTestDbPath(): void
  getSettingsFromSqlite(): Promise<ActualSqliteResult>
}
type SqliteMemoryDatabase = {
  exec(statement: string): void
  prepare(statement: string): { get(...args: unknown[]): unknown }
  close(): void
}
type SqliteDatabaseConstructor = new (filename: string) => SqliteMemoryDatabase
type StrictSqliteHarness = {
  api: ActualSqliteApi
  databasePaths: string[]
  closedDatabasePaths: string[]
  blockedDatabasePaths: string[]
  blockedFilesystemCalls: string[]
  blockedDataRootCalls: string[]
}

const APP_ROOT = path.resolve(process.cwd())
const TARGET_FILE = 'C:\\Owned Open With Fixture\\art & 100% (猫).png'
const TARGET_FOLDER = 'C:\\Owned Open With Fixture\\album'
const PROGRAM_IMAGE = 'C:\\Program Files\\Owned Image\\viewer.exe'
const PROGRAM_BROWSER = 'C:\\Program Files\\Owned Browser\\browser.exe'
const PROGRAM_VIDEO = 'C:\\Program Files\\Owned Player\\player.exe'
const systemHandlersPath = path.join(APP_ROOT, 'electron', 'ipc', 'system-handlers.js')
const appRequire = createRequire(systemHandlersPath)
const serviceModule = appRequire('../services/resource-open-with') as ServiceFactory
const ipcGate = appRequire('../utils/ipc-gate')
const trusted = appRequire('../utils/trusted-webcontents') as TrustedWebContentsApi
const senderValidation = appRequire('../utils/validate-sender-frame') as SenderValidationApi
const systemHandlersSource = readFileSync(systemHandlersPath, 'utf8')
const VIDEO_ENTRY = 'C:\\app\\public\\html\\video-player.html'

function deferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve })
  return { promise, resolve(value) { resolvePromise(value) } }
}

function normalizedWindowsPath(value: string): string {
  return value.replace(/[\\/]+/g, '\\').toLowerCase()
}

function createNamespace(defaultVideo: { mode: string; programId?: string } = { mode: 'internal' }) {
  return {
    version: 1,
    programs: [
      { id: 'browser', label: 'Owned Browser', kind: 'browser', executablePath: PROGRAM_BROWSER },
      { id: 'image', label: 'Owned Image', kind: 'image', executablePath: PROGRAM_IMAGE },
      { id: 'video', label: 'Owned Player', kind: 'video', executablePath: PROGRAM_VIDEO },
    ],
    defaults: {
      website: { mode: 'system' },
      singleImage: { mode: 'internal' },
      manga: { mode: 'internal' },
      video: defaultVideo,
    },
  }
}

function settingsRead(namespace = createNamespace()): SettingsRead {
  return { ok: true, settings: { resourceOpenWith: namespace } }
}

function createFixture(options: FixtureOptions = {}): ServiceFixture {
  let settingsReadCount = 0
  const settingsValue = options.settings ?? settingsRead()
  const spawnCalls: SpawnCall[] = []
  const shellPathCalls: string[] = []
  const shellUrlCalls: string[] = []
  const statPaths: string[] = []
  const spawnWaiter = deferred<SpawnCall>()
  const files = new Map<string, 'file' | 'directory'>([
    [normalizedWindowsPath(PROGRAM_BROWSER), 'file'],
    [normalizedWindowsPath(PROGRAM_IMAGE), 'file'],
    [normalizedWindowsPath(PROGRAM_VIDEO), 'file'],
    [normalizedWindowsPath(TARGET_FILE), 'file'],
    [normalizedWindowsPath(TARGET_FOLDER), 'directory'],
  ])
  for (const [target, type] of Object.entries(options.fileEntries ?? {})) {
    files.set(normalizedWindowsPath(target), type)
  }

  const fsBoundary = {
    statSync(target: string) {
      statPaths.push(target)
      const type = files.get(normalizedWindowsPath(target))
      if (!type) throw Object.assign(new Error('synthetic missing path'), { code: 'ENOENT' })
      return {
        isFile: () => type === 'file',
        isDirectory: () => type === 'directory',
      }
    },
  }

  const spawnBoundary = (executablePath: unknown, args: unknown, spawnOptions: unknown) => {
    if (options.throwOnSpawn) throw new Error('SYNTHETIC_SPAWN_SECRET')
    const child = new EventEmitter() as EventEmitter & { unref: () => void }
    const call: SpawnCall = {
      executablePath,
      args,
      options: spawnOptions,
      child,
      unrefCalls: 0,
    }
    child.unref = () => { call.unrefCalls += 1 }
    spawnCalls.push(call)
    spawnWaiter.resolve(call)
    return child
  }

  const shell = {
    async openExternal(target: string) {
      shellUrlCalls.push(target)
      if (options.rejectOpenExternal) throw new Error('SYNTHETIC_URL_SECRET')
    },
    async openPath(target: string) {
      shellPathCalls.push(target)
      return options.openPathResult ?? ''
    },
  }

  const readSettings = async (): Promise<unknown> => {
    settingsReadCount += 1
    if (options.settingsError) throw options.settingsError
    if (options.getSettingsFromSqlite) return options.getSettingsFromSqlite()
    return settingsValue
  }

  const service = serviceModule.createResourceOpenWithService({
    getSettingsFromSqlite: readSettings,
    fs: fsBoundary,
    path,
    spawn: spawnBoundary,
    shell,
    platform: options.platform ?? 'win32',
  })

  return {
    service,
    settingsReads: () => settingsReadCount,
    spawnCalls,
    shellPathCalls,
    shellUrlCalls,
    spawnStarted: spawnWaiter.promise,
    statPaths,
  }
}

function loadActualSqliteWithStrictMemoryPath(): StrictSqliteHarness {
  const sqlitePath = path.join(APP_ROOT, 'electron', 'database', 'sqlite.js')
  const sqliteSource = readFileSync(sqlitePath, 'utf8')
  const sqliteRequire = createRequire(sqlitePath)
  const ActualDatabase = sqliteRequire('better-sqlite3') as SqliteDatabaseConstructor
  const databasePaths: string[] = []
  const closedDatabasePaths: string[] = []
  const blockedDatabasePaths: string[] = []
  const blockedFilesystemCalls: string[] = []
  const blockedDataRootCalls: string[] = []

  function MemoryOnlyDatabase(this: unknown, filename: string) {
    if (filename !== ':memory:') {
      blockedDatabasePaths.push(filename)
      throw new Error('strict SQLite test path guard rejected a non-memory database')
    }
    databasePaths.push(filename)
    const database = new ActualDatabase(filename)
    return {
      exec(statement: string) { database.exec(statement) },
      prepare(statement: string) { return database.prepare(statement) },
      close() {
        closedDatabasePaths.push(filename)
        database.close()
      },
    }
  }

  const guardedFs = new Proxy<Record<string, unknown>>({}, {
    get(_target, property) {
      return (..._args: unknown[]) => {
        blockedFilesystemCalls.push(String(property))
        throw new Error('strict SQLite test filesystem guard rejected access')
      }
    },
  })
  const guardedDataRoot = new Proxy<Record<string, unknown>>({}, {
    get(_target, property) {
      return (..._args: unknown[]) => {
        blockedDataRootCalls.push(String(property))
        throw new Error('strict SQLite test data-root guard rejected access')
      }
    },
  })
  const dependencyMap = new Map<string, unknown>([
    ['path', path],
    ['fs', guardedFs],
    ['node:util', { isDeepStrictEqual }],
    ['../utils/data-root', guardedDataRoot],
    ['../utils/constants', { TEXT_SESSION_FORMATS: [] }],
    ['./reading-state-repository', { NUMERIC_FIELDS: [] }],
    ['./resource-table-map', { resolveTableName: () => null, isAllowedTableName: () => false, RESOURCE_TABLES: [] }],
    ['./category-ids', { legacyPageIdToPageTableName: () => null, SYSTEM_CATEGORY_IDS: new Set(), validateCategoryId: () => false }],
    ['./resource-identity', {
      canonicalResourceIdentity: () => null,
      identityToTableName: () => null,
      CONTAINER_IDENTITIES: new Set(),
      TABLE_LEGACY_DEFAULT_TYPE: {},
    }],
    ['./tag-index-repository', { syncEntityTagsTx: () => undefined, deleteEntityTagsTx: () => undefined }],
    ['better-sqlite3', MemoryOnlyDatabase],
  ])
  const module = { exports: {} as Record<string, unknown> }

  runInNewContext(sqliteSource, {
    module,
    exports: module.exports,
    __dirname: path.dirname(sqlitePath),
    process: { env: { VITEST: 'true', NODE_ENV: 'test' } },
    console: { log() {}, warn() {}, error() {} },
    require(request: string) {
      if (!dependencyMap.has(request)) throw new Error('unexpected SQLite VM dependency: ' + request)
      return dependencyMap.get(request)
    },
  }, { filename: sqlitePath })

  return {
    api: module.exports as unknown as ActualSqliteApi,
    databasePaths,
    closedDatabasePaths,
    blockedDatabasePaths,
    blockedFilesystemCalls,
    blockedDataRootCalls,
  }
}

function rehydrateSqliteResultForService(result: ActualSqliteResult): ActualSqliteResult {
  return JSON.parse(JSON.stringify(result)) as ActualSqliteResult
}

function loadSystemHandlers(): SystemHandlers {
  const module = { exports: {} as Record<string, unknown> }
  const electron = { Notification: { isSupported: () => false } }
  runInNewContext(systemHandlersSource, {
    module,
    exports: module.exports,
    process,
    console,
    __dirname: path.dirname(systemHandlersPath),
    require(request: string) {
      if (request === 'electron') return electron
      if (request === '../utils/ipc-gate') return ipcGate
      if (request === '../services/resource-open-with') return serviceModule
      return appRequire(request)
    },
  }, { filename: systemHandlersPath })
  return module.exports as unknown as SystemHandlers
}

function registerForIpc(service: ResourceOpenWithService) {
  const handlers = new Map<string, IpcHandler>()
  const ipcMain: IpcMainFake = { handle(channel, handler) { handlers.set(channel, handler) } }
  loadSystemHandlers().registerIpcHandlers(
    ipcMain,
    {},
    {},
    {
      openExternal: async () => undefined,
      openPath: async () => '',
    },
    () => null,
    { resourceOpenWithService: service },
  )
  return handlers
}

function makeWebContents(id: number): FakeWebContents {
  return { id, isDestroyed: () => false }
}

function invokeEvent(sender: FakeWebContents, url: string): FakeIpcEvent {
  return { sender, senderFrame: { parent: null, url } }
}

afterEach(() => {
  trusted.clearTrustedWebContents()
  senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
})

describe('resource open-with backend', () => {
  it('distinguishes missing namespace defaults from unreadable and damaged settings', async () => {
    const missingRow = createFixture({ settings: { ok: false, code: 'SETTINGS_NOT_FOUND' } })
    const missingOptions = await missingRow.service.getResourceOpenWithOptions({ kind: 'video' })
    expect(missingOptions).toMatchObject({
      success: true,
      legacy: true,
      defaultChoice: { mode: 'internal' },
      effectiveChoice: { mode: 'internal' },
    })

    const legacyExternal = createFixture({ settings: { ok: true, settings: { videoPlayMode: 'external' } } })
    const migratedVideo = await legacyExternal.service.getResourceOpenWithOptions({ kind: 'video' })
    expect(migratedVideo).toMatchObject({ success: true, legacy: true, defaultChoice: { mode: 'system' } })

    const unreadable = createFixture({ settingsError: new Error('C:\\private\\database.db') })
    expect(await unreadable.service.getResourceOpenWithOptions({ kind: 'website' }))
      .toEqual({ success: false, code: 'OPEN_WITH_SETTINGS_READ_FAILED', error: '读取打开方式设置失败' })
    const failedRead = createFixture({ settings: { ok: false, message: 'C:\\private\\database.db' } })
    expect(await failedRead.service.getResourceOpenWithOptions({ kind: 'website' }))
      .toMatchObject({ success: false, code: 'OPEN_WITH_SETTINGS_READ_FAILED' })

    const damaged = createFixture({ settings: { ok: true, settings: { resourceOpenWith: null, videoPlayMode: 'external' } } })
    expect(await damaged.service.getResourceOpenWithOptions({ kind: 'video' }))
      .toMatchObject({ success: false, code: 'OPEN_WITH_INVALID_SETTINGS' })
  })

  it('distinguishes the actual SQLite no-row result from the getter fail-closed read error', async () => {
    const sqlite = loadActualSqliteWithStrictMemoryPath()
    sqlite.api.__setTestDbPath(':memory:')
    try {
      const missingRow = await sqlite.api.getSettingsFromSqlite()
      expect(missingRow).toMatchObject({ ok: false, code: 'SETTINGS_NOT_FOUND' })
      expect(Object.getPrototypeOf(missingRow)).not.toBe(Object.prototype)
      expect(sqlite.databasePaths).toEqual([':memory:'])

      const legacyProjection = await createFixture({
        getSettingsFromSqlite: async () => {
          const serviceRealmResult = rehydrateSqliteResultForService(await sqlite.api.getSettingsFromSqlite())
          expect(Object.getPrototypeOf(serviceRealmResult)).toBe(Object.prototype)
          return serviceRealmResult
        },
      }).service.getResourceOpenWithOptions({ kind: 'video' })
      expect(legacyProjection).toMatchObject({
        success: true,
        legacy: true,
        defaultChoice: { mode: 'internal' },
      })
    } finally {
      sqlite.api.__resetTestDbPath()
    }

    const failedRead = await sqlite.api.getSettingsFromSqlite()
    expect(failedRead.ok).toBe(false)
    expect(failedRead.code).toBeUndefined()
    const mappedFailure = await createFixture({
      getSettingsFromSqlite: async () => {
        const serviceRealmResult = rehydrateSqliteResultForService(await sqlite.api.getSettingsFromSqlite())
        expect(Object.getPrototypeOf(serviceRealmResult)).toBe(Object.prototype)
        return serviceRealmResult
      },
    }).service.getResourceOpenWithOptions({ kind: 'website' })
    expect(mappedFailure).toMatchObject({ success: false, code: 'OPEN_WITH_SETTINGS_READ_FAILED' })
    expect(sqlite.databasePaths).toEqual([':memory:', ':memory:'])
    expect(sqlite.closedDatabasePaths).toEqual([':memory:', ':memory:'])
    expect(sqlite.blockedDatabasePaths).toEqual([])
    expect(sqlite.blockedFilesystemCalls).toEqual([])
    expect(sqlite.blockedDataRootCalls).toEqual([])
  })

  it('rejects renderer-supplied executables, arguments and working directories before reading settings', async () => {
    const fixture = createFixture()
    const result = await fixture.service.openResourceWith({
      kind: 'video',
      target: TARGET_FILE,
      executablePath: PROGRAM_VIDEO,
      args: ['--unsafe'],
      cwd: 'C:\\renderer-owned',
    })
    expect(result).toMatchObject({ success: false, code: 'OPEN_WITH_INVALID_REQUEST' })
    expect(fixture.settingsReads()).toBe(0)
    expect(fixture.spawnCalls).toHaveLength(0)
  })

  it('returns only compatible program names and keeps internal disposition free of OS opening', async () => {
    const fixture = createFixture()
    const options = await fixture.service.getResourceOpenWithOptions({ kind: 'singleImage' })
    expect(options).toMatchObject({
      success: true,
      programs: [{ id: 'image', label: 'Owned Image' }],
    })
    expect(JSON.stringify(options)).not.toContain(PROGRAM_IMAGE)

    const internal = await fixture.service.openResourceWith({ kind: 'singleImage', target: TARGET_FILE })
    expect(internal).toEqual({ success: true, disposition: 'internal' })
    expect(fixture.statPaths).toEqual([TARGET_FILE])
    expect(fixture.shellPathCalls).toHaveLength(0)
    expect(fixture.spawnCalls).toHaveLength(0)
  })

  it('uses only the final selected choice when checking a stale lower-priority program reference', async () => {
    const staleDefault = createFixture({ settings: settingsRead(createNamespace({ mode: 'program', programId: 'removed-video' })) })
    const systemOverride = await staleDefault.service.openResourceWith({
      kind: 'video',
      target: TARGET_FILE,
      resourceChoice: { mode: 'system' },
    })
    expect(systemOverride).toEqual({ success: true, disposition: 'external', mode: 'system' })
    expect(staleDefault.shellPathCalls).toEqual([TARGET_FILE])
    expect(staleDefault.spawnCalls).toHaveLength(0)

    const staleResourceChoice = createFixture()
    const temporaryInternal = await staleResourceChoice.service.openResourceWith({
      kind: 'video',
      target: TARGET_FILE,
      resourceChoice: { mode: 'program', programId: 'removed-video' },
      temporaryChoice: { mode: 'internal' },
    })
    expect(temporaryInternal).toEqual({ success: true, disposition: 'internal' })
    expect(staleResourceChoice.settingsReads()).toBe(1)
    expect(staleResourceChoice.spawnCalls).toHaveLength(0)
    expect(staleResourceChoice.shellPathCalls).toHaveLength(0)
  })

  it('reports missing and wrong-kind programs only when that program is selected', async () => {
    const missingProgram = createFixture()
    expect(await missingProgram.service.openResourceWith({
      kind: 'video',
      target: TARGET_FILE,
      resourceChoice: { mode: 'program', programId: 'removed-video' },
    })).toMatchObject({ success: false, code: 'OPEN_WITH_PROGRAM_NOT_FOUND' })

    const wrongKind = createFixture()
    expect(await wrongKind.service.getResourceOpenWithOptions({
      kind: 'video',
      resourceChoice: { mode: 'program', programId: 'image' },
    })).toMatchObject({ success: false, code: 'OPEN_WITH_PROGRAM_KIND_MISMATCH' })
  })

  it('passes the full target as one argv and waits for the real spawn handshake', async () => {
    const fixture = createFixture()
    const pending = fixture.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })
    const spawned = await fixture.spawnStarted

    expect(spawned.executablePath).toBe(PROGRAM_IMAGE)
    expect(spawned.args).toEqual([TARGET_FILE])
    expect(spawned.options).toEqual({
      cwd: 'C:\\Program Files\\Owned Image',
      shell: false,
      stdio: 'ignore',
    } satisfies SpawnOptions)
    expect(spawned.unrefCalls).toBe(0)

    spawned.child.emit('spawn')
    expect(await pending).toEqual({ success: true, disposition: 'external', mode: 'program' })
    expect(spawned.unrefCalls).toBe(1)
  })

  it('keeps client and service aligned for forward-slash local executables and preserves path, argv, and cwd', async () => {
    const forwardSlashExecutable = 'C:/Program Files/Owned Image/viewer.exe'
    const namespace = createNamespace()
    const imageProgram = namespace.programs.find(program => program.id === 'image')
    if (!imageProgram) throw new Error('synthetic image program fixture is missing')
    imageProgram.executablePath = forwardSlashExecutable
    expect(isResourceOpenWithSettingsV1(namespace)).toBe(true)

    const fixture = createFixture({ settings: settingsRead(namespace) })
    const pending = fixture.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })
    const spawned = await fixture.spawnStarted
    expect(spawned.executablePath).toBe(forwardSlashExecutable)
    expect(spawned.args).toEqual([TARGET_FILE])
    expect(spawned.options).toEqual({
      cwd: path.win32.dirname(forwardSlashExecutable),
      shell: false,
      stdio: 'ignore',
    } satisfies SpawnOptions)
    spawned.child.emit('spawn')
    expect(await pending).toEqual({ success: true, disposition: 'external', mode: 'program' })
  })

  it('still rejects UNC, device, drive-relative, and script program paths in both contracts', async () => {
    const invalidExecutablePaths = [
      '\\\\server\\share\\viewer.exe',
      '\\\\?\\C:\\Tools\\viewer.exe',
      'C:relative.exe',
      'C:\\Tools\\viewer.cmd',
    ]

    for (const executablePath of invalidExecutablePaths) {
      const namespace = createNamespace()
      const imageProgram = namespace.programs.find(program => program.id === 'image')
      if (!imageProgram) throw new Error('synthetic image program fixture is missing')
      imageProgram.executablePath = executablePath
      expect(isResourceOpenWithSettingsV1(namespace)).toBe(false)
      expect(await createFixture({ settings: settingsRead(namespace) }).service.getResourceOpenWithOptions({
        kind: 'singleImage',
      })).toMatchObject({ success: false, code: 'OPEN_WITH_INVALID_SETTINGS' })
    }
  })

  it('passes a complete HTTP(S) URL unchanged as one custom browser argv', async () => {
    const fixture = createFixture()
    const target = 'https://owned.example/中文 path?q=a%20b&token=secret'
    const pending = fixture.service.openResourceWith({
      kind: 'website',
      target,
      temporaryChoice: { mode: 'program', programId: 'browser' },
    })
    const spawned = await fixture.spawnStarted

    expect(spawned.executablePath).toBe(PROGRAM_BROWSER)
    expect(spawned.args).toEqual([target])
    expect(spawned.options).toEqual({
      cwd: 'C:\\Program Files\\Owned Browser',
      shell: false,
      stdio: 'ignore',
    } satisfies SpawnOptions)
    spawned.child.emit('spawn')
    expect(await pending).toEqual({ success: true, disposition: 'external', mode: 'program' })
  })

  it('settles once on synchronous throw or child error and does not return exception details', async () => {
    const synchronousThrow = createFixture({ throwOnSpawn: true })
    expect(await synchronousThrow.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })).toEqual({ success: false, code: 'OPEN_WITH_DISPATCH_FAILED', error: '启动所选程序失败' })

    const asynchronousError = createFixture()
    const pending = asynchronousError.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })
    const spawned = await asynchronousError.spawnStarted
    spawned.child.emit('error', new Error('SYNTHETIC_SECRET_PATH'))
    expect(await pending).toEqual({ success: false, code: 'OPEN_WITH_DISPATCH_FAILED', error: '启动所选程序失败' })
    expect(spawned.unrefCalls).toBe(0)
  })

  it('rejects non-executable program files, invalid local target kinds and unsupported platforms without dispatch', async () => {
    const directoryProgram = createFixture({ fileEntries: { [PROGRAM_IMAGE]: 'directory' } })
    expect(await directoryProgram.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })).toMatchObject({ success: false, code: 'OPEN_WITH_PROGRAM_UNAVAILABLE' })

    const directoryVideo = createFixture({ fileEntries: { [TARGET_FILE]: 'directory' } })
    expect(await directoryVideo.service.openResourceWith({ kind: 'video', target: TARGET_FILE }))
      .toMatchObject({ success: false, code: 'OPEN_WITH_TARGET_INVALID' })

    const unsupported = createFixture({ platform: 'linux' })
    expect(await unsupported.service.openResourceWith({
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    })).toMatchObject({ success: false, code: 'UNSUPPORTED_PLATFORM' })
    expect(unsupported.spawnCalls).toHaveLength(0)
  })

  it('validates complete HTTP(S) URLs, passes their original form and checks shell.openPath errors', async () => {
    const website = createFixture()
    const target = 'https://owned.example/path%20with%20space?q=猫&token=secret'
    expect(await website.service.openResourceWith({ kind: 'website', target }))
      .toEqual({ success: true, disposition: 'external', mode: 'system' })
    expect(website.shellUrlCalls).toEqual([target])

    const unsafeUrl = createFixture()
    expect(await unsafeUrl.service.openResourceWith({ kind: 'website', target: 'javascript:alert(1)' }))
      .toMatchObject({ success: false, code: 'OPEN_WITH_TARGET_INVALID' })
    expect(unsafeUrl.shellUrlCalls).toHaveLength(0)

    const shellPathFailure = createFixture({ openPathResult: 'private system error' })
    expect(await shellPathFailure.service.openResourceWith({
      kind: 'manga',
      target: TARGET_FOLDER,
      resourceChoice: { mode: 'system' },
    }))
      .toEqual({ success: false, code: 'OPEN_WITH_DISPATCH_FAILED', error: '无法交给系统默认程序打开' })
    expect(shellPathFailure.shellPathCalls).toEqual([TARGET_FOLDER])
  })

  it('enforces main/folder sender roles through the real secureHandle and performs no denied read or spawn', async () => {
    trusted.clearTrustedWebContents()
    senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })

    const fixture = createFixture()
    const handlers = registerForIpc(fixture.service)
    const main = makeWebContents(88101)
    const folder = makeWebContents(88102)
    const video = makeWebContents(88103)
    expect(trusted.registerTrustedWebContents(main, 'main', { type: 'main' })).toBe(true)
    expect(trusted.registerTrustedWebContents(folder, 'folder', { type: 'folder' })).toBe(true)
    expect(trusted.registerTrustedWebContents(video, 'video', { type: 'video', path: VIDEO_ENTRY })).toBe(true)

    const optionsHandler = handlers.get('get-resource-open-with-options')
    const openHandler = handlers.get('open-resource-with')
    expect(optionsHandler).toBeDefined()
    expect(openHandler).toBeDefined()

    const mainOptions = await optionsHandler!(invokeEvent(main, 'http://localhost:5173/'), { kind: 'singleImage' })
    expect(mainOptions).toMatchObject({ success: true, legacy: false })
    const folderOptions = await optionsHandler!(invokeEvent(folder, 'http://localhost:5173/#/folder/f1?pageId=videos'), { kind: 'video' })
    expect(folderOptions).toMatchObject({ success: true })

    const pendingOpen = Promise.resolve(openHandler!(invokeEvent(main, 'http://localhost:5173/'), {
      kind: 'singleImage',
      target: TARGET_FILE,
      temporaryChoice: { mode: 'program', programId: 'image' },
    }))
    const spawned = await fixture.spawnStarted
    spawned.child.emit('spawn')
    expect(await pendingOpen).toEqual({ success: true, disposition: 'external', mode: 'program' })

    const readsBeforeDenial = fixture.settingsReads()
    const spawnCallsBeforeDenial = fixture.spawnCalls.length
    const denied = await optionsHandler!(
      invokeEvent(video, 'file:///C:/app/public/html/video-player.html?path=C%3A%5Cvideo.mp4'),
      { kind: 'video' },
    )
    expect(denied).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(fixture.settingsReads()).toBe(readsBeforeDenial)
    expect(fixture.spawnCalls).toHaveLength(spawnCallsBeforeDenial)
  })
})
