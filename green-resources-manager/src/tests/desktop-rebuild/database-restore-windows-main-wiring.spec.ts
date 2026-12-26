// @vitest-environment node
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { registerDatabaseSnapshotHandlers } = require(
  '../../../electron/ipc/database-snapshot-handlers',
) as {
  registerDatabaseSnapshotHandlers: (ipcMain: unknown, deps: Record<string, unknown>) => { stopAndWait: () => Promise<unknown> }
}
const { registerTrustedWebContents, clearTrustedWebContents } = require(
  '../../../electron/utils/trusted-webcontents',
) as {
  registerTrustedWebContents: (webContents: object, role: string) => boolean
  clearTrustedWebContents: () => void
}
const { configureSenderValidation } = require(
  '../../../electron/utils/validate-sender-frame',
) as {
  configureSenderValidation: (options: { isDev: boolean; indexPath: string | null }) => void
}
const windowsPortableModule = require('../../../electron/utils/windows-portable') as {
  resolveWindowsPortableContext: (options: {
    platform: string
    isPackaged: boolean
    env: Record<string, string>
  }) => { directory: string; executablePath: string } | null
}

const MAIN_URL = 'http://localhost:5173/'
const RESTORE_CHANNEL = 'database-snapshot-restore'
const OPEN_LAST_CHANNEL = 'database-snapshot-open-last'

type IpcEvent = {
  sender: { id: number; isDestroyed: () => boolean }
  senderFrame: { parent: object | null; url: string }
}

type IpcHandler = (event: IpcEvent, ...args: unknown[]) => unknown

type WindowsRestoreRequestOptions = {
  getMainWindow: () => unknown
  requestExit: (intent: unknown) => unknown
  relaunch: (options: unknown) => unknown
  argv: string[]
}

type MainWiringFailures = {
  databaseFactory?: Error
  backgroundProviderRegistration?: Error
  isPackaged?: boolean
  env?: Record<string, string>
  restored?: boolean
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function createMainWiringHarness(
  migrationPromise: Promise<Record<string, unknown>>,
  failures: MainWiringFailures = {},
) {
  const startup = deferred<{ ok: true } | { ok: false; code: string }>()
  let liveWindow: Record<string, unknown> | null = null
  let snapshotDependencies: Record<string, unknown> | null = null
  let outcomeDependencies: Record<string, unknown> | null = null
  let handlerStateAtReady: Partial<{ databaseInitialized: boolean; windowObserved: boolean; snapshotRegistered: boolean; outcomeRegistered: boolean }> | null = null
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const databaseFactory = vi.fn(() => ({ name: 'C:\\fixture\\SaveData\\database.db' }))
  const initializationStarted = deferred<unknown>()
  const migrationResult = { ok: true, fromVersion: 12, toVersion: 12, appliedMigrations: [], backupPath: null }
  const initialized = vi.fn((input: unknown) => { handlerStateAtReady = { ...(handlerStateAtReady || {}), databaseInitialized: Boolean(input) } })
  const observed = vi.fn((window: unknown) => { liveWindow = window as Record<string, unknown>; handlerStateAtReady = { ...(handlerStateAtReady || {}), windowObserved: true } })
  const restoreRequests = {
    offer: vi.fn(() => ({ state: 'unavailable', code: 'RESTORE_NOT_READY' })),
    request: vi.fn(async () => ({ ok: true, status: 'exit-pending' })),
    invalidate: vi.fn(),
    cancelPending: vi.fn(),
  }
  let mainSender: unknown = null
  const windowsOutcome = {
    platform: 'win32',
    verification: 'windows-main-ready',
    initiatingRequestId: 'fixture-initiating-request',
    requestId: 'fixture-request',
    outcome: 'restored',
    context: { stage: 'C:\\fixture\\restore', owner: {} },
    onAcknowledged: vi.fn(),
  }
  const entry = {
    hasSingleInstanceLock: vi.fn(() => true),
    createWindowsRestoreRequests: vi.fn((_options: WindowsRestoreRequestOptions) => restoreRequests),
    getMainDatabaseFactory: vi.fn(() => {
      if (failures.databaseFactory) {
        initializationStarted.resolve({ blockedBeforeInitialization: true })
        throw failures.databaseFactory
      }
      return databaseFactory
    }),
    requiresRestoredLibraryReview: vi.fn(() => failures.restored === true),
    markDatabaseInitialized: vi.fn((input: { migrationResult: Record<string, unknown>; persistReview?: () => void }) =>
      initialized(input.migrationResult)),
    observeMainWindow: vi.fn((window: unknown) => observed(window)),
    markMainHandlersReady: vi.fn(() => {
      handlerStateAtReady = {
        databaseInitialized: Boolean(handlerStateAtReady?.databaseInitialized),
        windowObserved: Boolean(handlerStateAtReady?.windowObserved),
        snapshotRegistered: Boolean(snapshotDependencies),
        outcomeRegistered: Boolean(outcomeDependencies),
      }
      startup.resolve({ ok: true })
    }),
    failMainStartup: vi.fn((code: string) => startup.resolve({ ok: false, code })),
    getWindowsRestoreOutcome: vi.fn(() => windowsOutcome),
  }
  const ownedStartup = {
    hasSingleInstanceLock: vi.fn(() => false),
    getOwnedStartupContext: vi.fn(() => null),
    getOwnedRestoreOutcome: vi.fn(() => null),
    observeMainWindow: vi.fn(),
  }
  const applicationExit = {
    beforeQuit: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
    requestRestore: vi.fn(() => ({ ok: true })),
    respond: vi.fn((event: { sender?: unknown }, response: { attemptId?: string }) =>
      response?.attemptId === 'accepted' && event?.sender === mainSender
        ? { ok: true }
        : { ok: false, code: 'EXIT_STALE_RESPONSE' }),
  }
  const app = {
    isPackaged: failures.isPackaged === true,
    requestSingleInstanceLock: vi.fn(() => false),
    whenReady: () => Promise.resolve(),
    on: vi.fn(),
    quit: vi.fn(),
    exit: vi.fn(),
    relaunch: vi.fn(),
    getAppPath: () => 'C:\\fixture\\app',
    getName: () => 'myhub-test',
    getVersion: () => '0.0.0-test',
    getPath: () => 'C:\\fixture\\user-data',
  }
  const webContents = { isDestroyed: () => false, send: vi.fn(), on: vi.fn(), once: vi.fn(), prependListener: vi.fn() }
  mainSender = webContents
  const mainWindow = {
    webContents,
    isDestroyed: () => false,
    on: vi.fn(),
    once: vi.fn(),
    prependListener: vi.fn(),
    isMinimized: () => false,
    restore: vi.fn(),
    focus: vi.fn(),
  }
  const mainWindowModule = {
    setApplicationExitCoordinator: vi.fn(),
    getMainWindow: vi.fn(() => liveWindow),
    createMainWindow: vi.fn(() => { liveWindow = mainWindow; return mainWindow }),
    showAndFocusMainWindow: vi.fn(),
    registerIpcHandlers: vi.fn(),
  }
  const databaseSnapshotHandlers = {
    registerDatabaseSnapshotHandlers: vi.fn((_ipcMain: unknown, dependencies: Record<string, unknown>) => {
      snapshotDependencies = dependencies
      handlerStateAtReady = { ...(handlerStateAtReady || {}), snapshotRegistered: true }
      return { stopAndWait: vi.fn(async () => ({ ok: true })) }
    }),
  }
  const outcomeHandlers = {
    registerDatabaseRestoreOutcomeHandlers: vi.fn((_ipcMain: unknown, dependencies: Record<string, unknown>) => {
      outcomeDependencies = dependencies
      handlerStateAtReady = { ...(handlerStateAtReady || {}), outcomeRegistered: true }
    }),
  }
  const sqlite = {
    initializeDatabase: vi.fn((options?: unknown) => {
      initializationStarted.resolve(options)
      return migrationPromise
    }),
    getSaveDataDirectory: vi.fn(() => 'C:\\fixture\\SaveData'),
    getExistingDatabasePathForSnapshot: vi.fn(() => 'C:\\fixture\\SaveData\\database.db'),
    getSettingsFromSqlite: vi.fn(async () => ({ ok: false })),
  }
  const dataRoot = {
    configureDataRoot: vi.fn(),
    getTempDataRoot: vi.fn(() => null),
    isPackagedLinux: vi.fn(() => false),
    logIfRedirected: vi.fn(),
    getSaveDataDir: vi.fn(() => 'C:\\fixture\\SaveData'),
  }
  const backgroundProviderHandlers = {
    registerIpcHandlers: vi.fn(() => {
      if (failures.backgroundProviderRegistration) throw failures.backgroundProviderRegistration
    }),
  }
  const review = {
    initialize: vi.fn(),
    persistRestoredReview: vi.fn(),
    locked: () => failures.restored === true,
    snapshot: () => failures.restored ? { state: 'active' } : { libraryId: 'fixture-library', generation: 1 },
  }
  const modules: Record<string, unknown> = {
    'electron': {
      app,
      BrowserWindow: { getAllWindows: vi.fn(() => liveWindow ? [liveWindow] : []) },
      dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn(async () => ({ response: 1 })) },
      ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) },
      shell: {},
      screen: {},
      nativeImage: {},
      protocol: { registerBufferProtocol: vi.fn(), handle: vi.fn() },
    },
    'electron-updater': { autoUpdater: {} },
    'path': path,
    'fs': { existsSync: vi.fn(() => false) },
    'child_process': { spawn: vi.fn() },
    'os': { tmpdir: () => 'C:\\fixture\\temp' },
    './services/electron-early-startup': { configureEarlyStartup: vi.fn() },
    './services/database-restore-startup': ownedStartup,
    './services/database-restore-windows-entry': entry,
    './services/application-exit': { createApplicationExitCoordinator: vi.fn(() => applicationExit) },
    './services/database-restore-ui-request': { createSyntheticRestoreRequests: vi.fn(() => ({})) },
    './services/database-snapshot-source': { createDatabaseSnapshotSourceFactory: vi.fn(() => databaseFactory) },
    './services/database-restore-outcome': outcomeHandlers,
    './ipc/database-snapshot-handlers': databaseSnapshotHandlers,
    './ipc/facet-handlers': { registerFacetIpcHandlers: vi.fn() },
    './ipc/dossier-handlers': { registerDossierIpcHandlers: vi.fn() },
    './lan/lan-collections': {
      createLanCollectionsReader: vi.fn(() => ({
        readCollections: vi.fn(), readCollection: vi.fn(), readFolderCover: vi.fn(),
      })),
    },
    './lan/lan-server': { createLanMobileHost: vi.fn(() => ({ stop: vi.fn(async () => undefined) })) },
    './utils/development-preview-protocol': { createDevelopmentPreviewProtocol: vi.fn(() => ({ register: vi.fn() })) },
    './window/main-window': mainWindowModule,
    './utils/data-root': dataRoot,
    './utils/windows-portable': windowsPortableModule,
    './utils/destructive-path-guard': { buildGuardConfig: vi.fn(() => ({})) },
    './ipc/catalog-handlers': { registerCatalogHandlers: vi.fn() },
    './services/catalog-query-connection': { createCatalogQueryConnection: vi.fn() },
    './services/catalog-session': { createCatalogSessionController: () => ({ dispose: vi.fn() }) },
    './private/private-host': {
      createPrivateHost: vi.fn(() => ({
        initialize: vi.fn(),
        open: vi.fn(() => ({ ok: false, code: 'PRIVATE_UNAVAILABLE' })),
        lock: vi.fn(),
        shutdown: vi.fn(),
        shouldHoldSmokeWindow: () => false,
      })),
    },
    './private/ordinary-boundary': { hasPrivateBoundary: () => false },
    './ipc/library-review-handlers': {
      createLibraryReview: vi.fn(() => review),
      registerLibraryReviewHandlers: vi.fn(),
    },
    './utils/ipc-gate': { setLibraryReviewGate: vi.fn(), secureHandle: (ipc: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => void }, channel: string, handler: (...args: unknown[]) => unknown) => ipc.handle(channel, handler) },
    './utils/validate-sender-frame': { configureSenderValidation: vi.fn(), validateSenderFrame: vi.fn(() => true) },
    './database/sqlite': sqlite,
    './database/category-legacy-import': {
      importLegacySources: vi.fn(() => ({ ok: false, code: 'FIXTURE' })),
      reconcilePendingMembers: vi.fn(() => ({ ok: false, code: 'FIXTURE' })),
    },
    './ipc/background-provider-handlers': backgroundProviderHandlers,
  }
  const genericModule = new Proxy({}, {
    get(_target, property) {
      if (property === 'then') return undefined
      return vi.fn()
    },
  })
  const mainPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../electron/main.js')
  const source = readFileSync(mainPath, 'utf8')
  const fakeProcess = {
    platform: 'win32',
    env: { NODE_ENV: 'test', ...failures.env },
    argv: ['GreenResourcesManager.exe'],
    versions: { electron: 'fixture', node: 'fixture' },
    pid: 12345,
    resourcesPath: 'C:\\fixture\\resources',
    on: vi.fn(),
  }

  runInNewContext(source, {
    require: (specifier: string) => {
      if (specifier === 'better-sqlite3') return function FixtureDatabase() {}
      return modules[specifier] ?? genericModule
    },
    process: fakeProcess,
    console: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
    __dirname: path.dirname(mainPath),
    __filename: mainPath,
  })

  return {
    app,
    entry,
    ownedStartup,
    applicationExit,
    databaseFactory,
    migrationResult,
    sqlite,
    mainWindow,
    mainWindowModule,
    restoreRequests,
    databaseSnapshotHandlers,
    outcomeHandlers,
    backgroundProviderHandlers,
    review,
    handlers,
    startup: startup.promise,
    initializationStarted: initializationStarted.promise,
    getSnapshotDependencies: () => snapshotDependencies,
    getOutcomeDependencies: () => outcomeDependencies,
    getHandlerStateAtReady: () => handlerStateAtReady,
    getObservedWindow: () => observed.mock.calls[0]?.[0],
  }
}

let handlers: Map<string, IpcHandler>
let sender: IpcEvent['sender']
let window: { isDestroyed: () => boolean; webContents: IpcEvent['sender'] }

function eventFor(contents = sender): IpcEvent {
  return { sender: contents, senderFrame: { parent: null, url: MAIN_URL } }
}

function invoke(channel: string, ...args: unknown[]): Promise<Record<string, unknown>> {
  const handler = handlers.get(channel)
  if (!handler) throw new Error('Missing snapshot handler: ' + channel)
  return Promise.resolve(handler(eventFor(), ...args)) as Promise<Record<string, unknown>>
}

beforeEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null })
  let destroyed = false
  sender = { id: 91001, isDestroyed: () => destroyed }
  window = {
    isDestroyed: () => destroyed,
    webContents: sender,
  }
  destroyed = false
  expect(registerTrustedWebContents(sender, 'main')).toBe(true)
  handlers = new Map()
})

afterEach(() => {
  vi.restoreAllMocks()
  clearTrustedWebContents()
})

describe('Windows restore Main-to-snapshot IPC handoff', () => {
  it('keeps staging pending until it settles, then releases stopAndWait without waiting for exit', async () => {
    const staging = deferred<{ ok: true; status: 'exit-pending' }>()
    const request = vi.fn(() => staging.promise)
    const control = registerDatabaseSnapshotHandlers(
      { handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler) },
      {
        getMainWindow: () => window,
        restoreRequests: { request },
      },
    )

    const restoreResult = invoke(RESTORE_CHANNEL, 'opaque-candidate-id')
    expect(request).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledWith(sender, 'opaque-candidate-id')
    await expect(invoke(OPEN_LAST_CHANNEL)).resolves.toEqual({ ok: false, code: 'SNAPSHOT_BUSY' })

    let stopSettled = false
    const stopResult = control.stopAndWait().then((result) => {
      stopSettled = true
      return result
    })
    await Promise.resolve()
    expect(stopSettled).toBe(false)

    staging.resolve({ ok: true, status: 'exit-pending' })
    await expect(restoreResult).resolves.toEqual({ ok: true, status: 'exit-pending' })
    await expect(stopResult).resolves.toEqual({ ok: true, status: 'settled' })
    await expect(invoke(OPEN_LAST_CHANNEL)).resolves.toEqual({ ok: false, code: 'SNAPSHOT_STOPPED' })
  })

  it('sanitizes a rejected restore request and clears the pending slot in finally', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('private fixture path'))
      .mockResolvedValueOnce({ ok: true, status: 'exit-pending' })
    registerDatabaseSnapshotHandlers(
      { handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler) },
      {
        getMainWindow: () => window,
        restoreRequests: { request },
      },
    )

    await expect(invoke(RESTORE_CHANNEL, 'candidate-one')).resolves.toEqual({ ok: false, code: 'RESTORE_FAILED' })
    await expect(invoke(RESTORE_CHANNEL, 'candidate-two')).resolves.toEqual({ ok: true, status: 'exit-pending' })
    expect(request).toHaveBeenCalledTimes(2)
  })
})

describe('Windows Main profile wiring', () => {
  it('cannot create a window from second-instance while database admission is pending', async () => {
    const migration = deferred<Record<string, unknown>>()
    const harness = createMainWiringHarness(migration.promise)
    await harness.initializationStarted
    const onSecondInstance = (harness.app.on.mock.calls as unknown as [string, () => void][])
      .find(([event]) => event === 'second-instance')?.[1]
    expect(onSecondInstance).toBeDefined()
    onSecondInstance?.()
    expect(harness.mainWindowModule.createMainWindow).not.toHaveBeenCalled()
    expect(harness.mainWindowModule.showAndFocusMainWindow).not.toHaveBeenCalled()
    migration.resolve(harness.migrationResult)
    await expect(harness.startup).resolves.toEqual({ ok: true })
    expect(harness.mainWindowModule.createMainWindow).toHaveBeenCalledOnce()
    expect(harness.mainWindowModule.showAndFocusMainWindow).toHaveBeenCalledOnce()
  })

  it('initializes a restored session behind review and gives persistence to the restore owner', async () => {
    const migration = deferred<Record<string, unknown>>()
    const harness = createMainWiringHarness(migration.promise, { restored: true })
    expect(await harness.initializationStarted).toEqual({ dbFactory: harness.databaseFactory })
    migration.resolve({ ...harness.migrationResult, fromVersion: 8, toVersion: 8 })
    await expect(harness.startup).resolves.toEqual({ ok: true })

    expect(harness.entry.getMainDatabaseFactory).toHaveBeenCalledOnce()
    expect(harness.review.initialize).toHaveBeenCalledWith({ restored: true })
    expect(harness.review.initialize.mock.invocationCallOrder[0])
      .toBeLessThan(harness.mainWindowModule.createMainWindow.mock.invocationCallOrder[0])
    expect(harness.review.persistRestoredReview).not.toHaveBeenCalled()
    const admission = harness.entry.markDatabaseInitialized.mock.calls[0]?.[0]
    expect(admission?.persistReview).toBe(harness.review.persistRestoredReview)
  })

  it('reuses entry ownership, reports readiness, and leaves ordinary packaged relaunch options unchanged', async () => {
    const migration = deferred<Record<string, unknown>>()
    const harness = createMainWiringHarness(migration.promise, { isPackaged: true })
    const databaseOptions = await harness.initializationStarted

    expect(databaseOptions).toEqual({ dbFactory: harness.databaseFactory })
    expect(harness.entry.getMainDatabaseFactory).toHaveBeenCalledOnce()
    expect(harness.entry.markDatabaseInitialized).not.toHaveBeenCalled()
    expect(harness.mainWindowModule.createMainWindow).not.toHaveBeenCalled()
    expect(harness.app.requestSingleInstanceLock).not.toHaveBeenCalled()
    expect(harness.entry.hasSingleInstanceLock).toHaveBeenCalledOnce()
    expect(harness.ownedStartup.hasSingleInstanceLock).not.toHaveBeenCalled()

    migration.resolve(harness.migrationResult)
    await expect(harness.startup).resolves.toEqual({ ok: true })

    expect(harness.entry.markDatabaseInitialized).toHaveBeenCalledWith({ migrationResult: harness.migrationResult })
    expect(harness.entry.observeMainWindow).toHaveBeenCalledWith(harness.mainWindow)
    expect(harness.entry.markMainHandlersReady).toHaveBeenCalledOnce()
    expect(harness.getHandlerStateAtReady()).toEqual({
      databaseInitialized: true,
      windowObserved: true,
      snapshotRegistered: true,
      outcomeRegistered: true,
    })
    expect(harness.backgroundProviderHandlers.registerIpcHandlers).toHaveBeenCalledOnce()

    const snapshotDependencies = harness.getSnapshotDependencies()
    expect(snapshotDependencies?.restoreRequests).toBe(harness.restoreRequests)
    const outcomeDependencies = harness.getOutcomeDependencies() as { getOutcome: () => unknown }
    expect(outcomeDependencies.getOutcome()).toMatchObject({
      platform: 'win32',
      verification: 'windows-main-ready',
      initiatingRequestId: 'fixture-initiating-request',
      requestId: 'fixture-request',
      outcome: 'restored',
    })
    expect(harness.entry.getWindowsRestoreOutcome).toHaveBeenCalledOnce()
    expect(harness.ownedStartup.getOwnedRestoreOutcome).not.toHaveBeenCalled()

    const requestOptions = harness.entry.createWindowsRestoreRequests.mock.calls[0]?.[0] as {
      getMainWindow: () => unknown
      requestExit: (intent: unknown) => unknown
      relaunch: (options: unknown) => unknown
      argv: unknown
    }
    expect(requestOptions.argv).toEqual(['GreenResourcesManager.exe'])
    expect(requestOptions.getMainWindow()).toBe(harness.mainWindow)
    const intent = { requestId: 'owned-request' }
    expect(requestOptions.requestExit(intent)).toEqual({ ok: true })
    expect(harness.applicationExit.requestRestore).toHaveBeenCalledWith(intent)
    const relaunchOptions = { args: ['--grm-restore-request=owned-request'] }
    requestOptions.relaunch(relaunchOptions)
    expect(harness.app.relaunch).toHaveBeenCalledWith(relaunchOptions)
  })

  it('relaunches a packaged portable restore through the outer executable and preserves restore args', async () => {
    const migration = deferred<Record<string, unknown>>()
    const portableDirectory = 'D:\\收藏资料\\便携版'
    const portableExecutable = portableDirectory + '\\藏宝箱 移动版.exe'
    const harness = createMainWiringHarness(migration.promise, {
      isPackaged: true,
      env: {
        PORTABLE_EXECUTABLE_DIR: portableDirectory,
        PORTABLE_EXECUTABLE_FILE: portableExecutable,
      },
    })
    await harness.initializationStarted
    migration.resolve(harness.migrationResult)
    await expect(harness.startup).resolves.toEqual({ ok: true })

    const requestOptions = harness.entry.createWindowsRestoreRequests.mock.calls[0]?.[0] as {
      relaunch: (options: unknown) => unknown
    }
    const relaunchOptions = { args: ['--grm-restore-request=owned-request'] }
    requestOptions.relaunch(relaunchOptions)

    expect(harness.app.relaunch).toHaveBeenCalledWith({
      args: ['--grm-restore-request=owned-request'],
      execPath: portableExecutable,
    })
    expect(relaunchOptions).toEqual({ args: ['--grm-restore-request=owned-request'] })
  })

  it('revokes staging only when the existing exit coordinator accepts cancellation', async () => {
    const migration = deferred<Record<string, unknown>>()
    const harness = createMainWiringHarness(migration.promise)
    await harness.initializationStarted
    migration.resolve(harness.migrationResult)
    await expect(harness.startup).resolves.toEqual({ ok: true })

    const sender = harness.mainWindow.webContents
    const event = { sender }
    const cancelHandler = harness.handlers.get('app-exit-cancel')
    const responseHandler = harness.handlers.get('app-exit-response')
    if (!cancelHandler || !responseHandler) throw new Error('Main exit handoff handlers were not registered')

    harness.applicationExit.cancel
      .mockReturnValueOnce({ ok: false, code: 'EXIT_FINISHING' })
      .mockReturnValueOnce({ ok: true })
    expect(cancelHandler({ sender: {} })).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(harness.applicationExit.cancel).not.toHaveBeenCalled()
    expect(harness.restoreRequests.cancelPending).not.toHaveBeenCalled()
    expect(cancelHandler(event)).toEqual({ ok: false, code: 'EXIT_FINISHING' })
    expect(harness.restoreRequests.cancelPending).not.toHaveBeenCalled()
    expect(cancelHandler(event)).toEqual({ ok: true })
    expect(harness.restoreRequests.cancelPending).toHaveBeenCalledOnce()
    expect(harness.restoreRequests.cancelPending).toHaveBeenCalledWith(sender)

    harness.restoreRequests.cancelPending.mockClear()
    expect(responseHandler({ sender: {} }, { attemptId: 'accepted', phase: 'prepare', ok: false, code: 'EXIT_CANCELLED' }))
      .toEqual({ ok: false, code: 'EXIT_STALE_RESPONSE' })
    expect(harness.restoreRequests.cancelPending).not.toHaveBeenCalled()
    expect(responseHandler(event, { attemptId: 'stale', phase: 'prepare', ok: false, code: 'EXIT_CANCELLED' }))
      .toEqual({ ok: false, code: 'EXIT_STALE_RESPONSE' })
    expect(harness.restoreRequests.cancelPending).not.toHaveBeenCalled()
    expect(responseHandler(event, { attemptId: 'accepted', phase: 'prepare', ok: false, code: 'EXIT_FINISHING' }))
      .toEqual({ ok: true })
    expect(harness.restoreRequests.cancelPending).not.toHaveBeenCalled()
    expect(responseHandler(event, { attemptId: 'accepted', phase: 'prepare', ok: false, code: 'EXIT_CANCELLED' }))
      .toEqual({ ok: true })
    expect(harness.restoreRequests.cancelPending).toHaveBeenCalledOnce()
    expect(harness.restoreRequests.cancelPending).toHaveBeenCalledWith(sender)
  })

  it('fails the startup latch on a real migration failure without observing a window or claiming ready', async () => {
    const migrationFailure = { ok: false, code: 'DB_OPEN_FAILED', message: 'Unable to open fixture database' }
    const harness = createMainWiringHarness(Promise.resolve(migrationFailure))
    await harness.initializationStarted

    await expect(harness.startup).resolves.toEqual({ ok: false, code: 'DATABASE_INITIALIZATION_FAILED' })
    expect(harness.entry.markDatabaseInitialized).not.toHaveBeenCalled()
    expect(harness.entry.failMainStartup).toHaveBeenCalledWith('DATABASE_INITIALIZATION_FAILED')
    expect(harness.mainWindowModule.createMainWindow).not.toHaveBeenCalled()
    expect(harness.entry.observeMainWindow).not.toHaveBeenCalled()
    expect(harness.entry.markMainHandlersReady).not.toHaveBeenCalled()
    expect(harness.app.quit).toHaveBeenCalledOnce()
  })

  it('routes a handler-registration failure after window creation through app.quit, not app.exit', async () => {
    const migration = deferred<Record<string, unknown>>()
    const harness = createMainWiringHarness(migration.promise, {
      backgroundProviderRegistration: new Error('fixture handler registration failed'),
    })
    await harness.initializationStarted

    migration.resolve(harness.migrationResult)
    await expect(harness.startup).resolves.toEqual({ ok: false, code: 'MAIN_STARTUP_FAILED' })

    expect(harness.mainWindowModule.createMainWindow).toHaveBeenCalledOnce()
    expect(harness.entry.observeMainWindow).toHaveBeenCalledWith(harness.mainWindow)
    expect(harness.backgroundProviderHandlers.registerIpcHandlers).toHaveBeenCalledOnce()
    expect(harness.entry.failMainStartup).toHaveBeenCalledWith('MAIN_STARTUP_FAILED')
    expect(harness.app.quit).toHaveBeenCalledOnce()
    expect(harness.app.exit).not.toHaveBeenCalled()
  })

  it('keeps code 78 for a pre-window database-factory admission failure', async () => {
    const harness = createMainWiringHarness(Promise.resolve({
      ok: true,
      fromVersion: 12,
      toVersion: 12,
      appliedMigrations: [],
      backupPath: null,
    }), {
      databaseFactory: new Error('fixture factory admission failed'),
    })
    await expect(harness.initializationStarted).resolves.toEqual({ blockedBeforeInitialization: true })
    await expect(harness.startup).resolves.toEqual({ ok: false, code: 'MAIN_STARTUP_FAILED' })

    expect(harness.entry.getMainDatabaseFactory).toHaveBeenCalledOnce()
    expect(harness.sqlite.initializeDatabase).not.toHaveBeenCalled()
    expect(harness.mainWindowModule.createMainWindow).not.toHaveBeenCalled()
    expect(harness.entry.observeMainWindow).not.toHaveBeenCalled()
    expect(harness.entry.failMainStartup).toHaveBeenCalledWith('MAIN_STARTUP_FAILED')
    expect(harness.app.exit).toHaveBeenCalledWith(78)
    expect(harness.app.quit).not.toHaveBeenCalled()
  })
})
