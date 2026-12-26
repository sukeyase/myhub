// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import * as nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

type StopResult = { ok: true } | { ok: false; code: 'ARCHIVE_DRAIN_FAILED' }
type GameExitCheckpointResult = { ok: true } | { ok: false; code?: string }
type Deferred<T> = {
  promise: Promise<T>
  settled: boolean
  resolve(value: T): void
  reject(reason: unknown): void
}

type FakeWindow = EventEmitter & {
  webContents: { send(channel: string, payload: any): void }
  close(): void
  isDestroyed(): boolean
}

type FixtureState = {
  app: any
  events: string[]
  promises: Promise<unknown>[]
  listenerErrors: unknown[]
  windows: FakeWindow[]
  registrations: Record<string, number>
  requireCounts: Record<string, number>
  unknownRequires: string[]
  unknownApis: string[]
  exitWarnings: any[]
  beforeQuitEvents: Array<{ defaultPrevented: boolean }>
  willQuitEvents: Array<{ defaultPrevented: boolean }>
  databaseInitializationCalls: number
  snapshotRegistrationCalls: number
  snapshotStopCalls: number
  archiveStopCalls: number
  gameExitBegins: Array<{ attemptId: string; kind: string }>
  gameExitGate: { attemptId: string; kind: string } | null
  gameExitCheckpoints: number
  gameExitCheckpointAttempts: string[]
  gameExitAborts: Array<{ attemptId: string; code: string; kind: string }>
  gameExitBusy: boolean
  readyCallbacksStarted: number
  readyCallbacksCompleted: number
  windowCloseCount: number
  terminationCount: number
  quitInvocations: number
  quitDepth: number
  maxQuitDepth: number
  recursionGuardTrips: number
  forbidden: {
    filesystemCalls: number
    childProcessCalls: number
    databaseConstructors: number
    nativeConstructors: number
    networkCalls: number
    timerCalls: number
    guiCalls: number
    appExitCalls: number
    processExitCalls: number
    processKillCalls: number
  }
}

type MainFixture = {
  state: FixtureState
  ready: Promise<unknown>
  snapshotStop: Deferred<StopResult>
  archiveStop: Deferred<StopResult>
  holdLanStop(): Deferred<StopResult>
  deferGameExitCheckpoint(): Deferred<GameExitCheckpointResult>
  setGameExitCheckpointResult(result: GameExitCheckpointResult): void
  fireLatestExitTimeout(): void
  requestExit(sender?: unknown): unknown
  requestRestore(intent: { commit: () => unknown }): unknown
  recoverSnapshotStop(): void
  recoverArchiveStop(): void
  releaseAll(): void
  flushMicrotasks(): Promise<void>
  drainPromises(): Promise<void>
  dispose(): Promise<void>
}

const mainPath = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../electron/main.js')
// The host reads Main and the pure exit coordinator as source; both execute with
// explicit in-memory boundaries, including manually-triggered coordinator timers.
const mainSource = readFileSync(mainPath, 'utf8')
const exitSource = readFileSync(nodePath.join(nodePath.dirname(mainPath), 'services/application-exit.js'), 'utf8')

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return {
    promise,
    get settled() { return settled },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
  }
}

function cancellableEvent() {
  return {
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true
    },
  }
}

function createMainFixture(): MainFixture {
  const snapshotStop = createDeferred<StopResult>()
  const archiveStop = createDeferred<StopResult>()
  const lanStop = createDeferred<StopResult>()
  let lanStopResult: Promise<StopResult> = Promise.resolve({ ok: true })
  let gameExitCheckpointResult: Promise<GameExitCheckpointResult> = Promise.resolve({ ok: true })
  const gameExitCheckpointDeferreds: Array<Deferred<GameExitCheckpointResult>> = []
  const exitTimers = new Map<number, { callback: () => void; active: boolean }>()
  let exitTimerSequence = 0
  let snapshotStopResult: Promise<StopResult> = snapshotStop.promise
  let archiveStopResult: Promise<StopResult> = archiveStop.promise
  let capturedWindowsRestoreRequestExit: ((intent: { commit: () => unknown }) => unknown) | null = null
  const state: FixtureState = {
    app: null,
    events: [],
    promises: [snapshotStop.promise, archiveStop.promise],
    listenerErrors: [],
    windows: [],
    registrations: {},
    requireCounts: {},
    unknownRequires: [],
    unknownApis: [],
    exitWarnings: [],
    beforeQuitEvents: [],
    willQuitEvents: [],
    databaseInitializationCalls: 0,
    snapshotRegistrationCalls: 0,
    snapshotStopCalls: 0,
    archiveStopCalls: 0,
    gameExitBegins: [],
    gameExitGate: null,
    gameExitCheckpoints: 0,
    gameExitCheckpointAttempts: [],
    gameExitAborts: [],
    gameExitBusy: false,
    readyCallbacksStarted: 0,
    readyCallbacksCompleted: 0,
    windowCloseCount: 0,
    terminationCount: 0,
    quitInvocations: 0,
    quitDepth: 0,
    maxQuitDepth: 0,
    recursionGuardTrips: 0,
    forbidden: {
      filesystemCalls: 0,
      childProcessCalls: 0,
      databaseConstructors: 0,
      nativeConstructors: 0,
      networkCalls: 0,
      timerCalls: 0,
      guiCalls: 0,
      appExitCalls: 0,
      processExitCalls: 0,
      processKillCalls: 0,
    },
  }
  const trackPromise = (promise: Promise<unknown>) => {
    state.promises.push(promise)
    return promise
  }
  const addRegistration = (name: string) => {
    state.registrations[name] = (state.registrations[name] || 0) + 1
  }
  const strictBoundary = <T extends object>(name: string, target: T): T => new Proxy(target, {
    get(boundary, property, receiver) {
      if (!Reflect.has(boundary, property)) {
        state.unknownApis.push(name + '.' + String(property))
        throw new Error('Unapproved Main API request: ' + name + '.' + String(property))
      }
      return Reflect.get(boundary, property, receiver)
    },
  })
  const appEmitter = new EventEmitter()
  const app: any = appEmitter
  state.app = app
  const originalAppOn = appEmitter.on.bind(appEmitter)
  app.on = (eventName: string | symbol, listener: (...args: any[]) => unknown) => {
    const observedListener = (...args: any[]) => {
      const result = listener(...args)
      if (result && typeof (result as any).then === 'function') {
        // EventEmitter still returns immediately. This observer records rejection evidence
        // without awaiting or changing the Electron-style event dispatch.
        const observed = Promise.resolve(result).then(
          () => undefined,
          error => { state.listenerErrors.push(error) },
        )
        trackPromise(observed)
      }
      return result
    }
    return originalAppOn(eventName, observedListener)
  }

  let readyPromise: Promise<unknown> | null = null
  app.isPackaged = false
  app.getPath = (name: string) => {
    expect(name).toBe('userData')
    return '/fixture/user-data'
  }
  app.commandLine = strictBoundary('electron.app.commandLine', { appendSwitch: () => undefined })
  app.requestSingleInstanceLock = () => true
  app.whenReady = () => ({
    then(onFulfilled: () => unknown) {
      const ready = Promise.resolve().then(() => {
        state.readyCallbacksStarted += 1
        return onFulfilled()
      }).then(value => {
        state.readyCallbacksCompleted += 1
        return value
      })
      readyPromise = trackPromise(ready)
      return ready
    },
  })
  app.disableHardwareAcceleration = () => undefined
  app.getAppPath = () => '/fixture/app'
  app.getName = () => 'myhub-fixture'
  app.getVersion = () => '0.0.0-fixture'
  app.exit = () => {
    state.forbidden.appExitCalls += 1
    throw new Error('Blocked app.exit in the Main VM fixture')
  }
  app.relaunch = () => {
    state.forbidden.appExitCalls += 1
    throw new Error('Blocked app.relaunch in the Main VM fixture')
  }
  app.quit = () => {
    state.quitInvocations += 1
    state.quitDepth += 1
    state.maxQuitDepth = Math.max(state.maxQuitDepth, state.quitDepth)
    state.events.push('app.quit')
    try {
      // This guard makes a recursive-quit regression observable without allowing an
      // accidental infinite recursion to escape the controlled fixture.
      if (state.quitInvocations > 12) {
        state.recursionGuardTrips += 1
        return
      }

      const beforeQuit = cancellableEvent()
      state.beforeQuitEvents.push(beforeQuit)
      state.events.push('event:before-quit')
      app.emit('before-quit', beforeQuit)
      if (beforeQuit.defaultPrevented) {
        state.events.push('cancelled:before-quit')
        return
      }

      for (const window of [...state.windows]) {
        if (!window.isDestroyed()) window.close()
      }
      if (state.windows.some(window => !window.isDestroyed())) {
        state.events.push('cancelled:window-close')
        return
      }

      const willQuit = cancellableEvent()
      state.willQuitEvents.push(willQuit)
      state.events.push('event:will-quit')
      app.emit('will-quit', willQuit)
      if (willQuit.defaultPrevented) {
        state.events.push('cancelled:will-quit')
        return
      }

      state.terminationCount += 1
      state.events.push('terminated')
    } finally {
      state.quitDepth -= 1
    }
  }

  const ipcHandlers = new Map<string, Function>()
  const makeWindow = (): FakeWindow => {
    const window = new EventEmitter() as FakeWindow
    let destroyed = false
    const webContents = new EventEmitter() as any
    webContents.isDestroyed = () => destroyed
    webContents.isCrashed = () => false
    webContents.send = (channel: string, payload: any) => {
      if (channel !== 'app-exit-request') throw new Error('Unexpected renderer channel')
      state.events.push('renderer:' + payload.phase)
      if (payload.phase === 'prepare') {
        trackPromise(Promise.resolve().then(() => {
          ipcHandlers.get('app-exit-response')!({ sender: window.webContents }, { ...payload, ok: true })
        }))
      }
    }
    window.webContents = strictBoundary('electron.BrowserWindow.webContents', webContents)
    window.isDestroyed = () => destroyed
    window.close = () => {
      if (destroyed) return
      state.events.push('window:close')
      const closeEvent = cancellableEvent()
      window.emit('close', closeEvent)
      if (closeEvent.defaultPrevented) return
      destroyed = true
      state.windowCloseCount += 1
      state.events.push('window:closed')
      window.emit('closed')
    }
    const strictWindow = strictBoundary('electron.BrowserWindow.instance', window)
    state.windows.push(strictWindow)
    return strictWindow
  }

  class FakeBrowserWindow {
    static getAllWindows() {
      return state.windows.filter(window => !window.isDestroyed())
    }
  }

  const blockedFs = new Proxy(Object.create(null), {
    get(_target, property) {
      state.forbidden.filesystemCalls += 1
      throw new Error('Blocked fs API in the Main VM fixture: ' + String(property))
    },
  })
  const blockedChildProcess = () => {
    state.forbidden.childProcessCalls += 1
    throw new Error('Blocked child_process operation in the Main VM fixture')
  }
  const blockedTimer = () => {
    state.forbidden.timerCalls += 1
    throw new Error('Blocked timer operation in the Main VM fixture')
  }
  const blockedNetwork = () => {
    state.forbidden.networkCalls += 1
    throw new Error('Blocked network operation in the Main VM fixture')
  }
  const blockedDatabaseConstructor = class {
    constructor() {
      state.forbidden.databaseConstructors += 1
      throw new Error('Blocked better-sqlite3 construction in the Main VM fixture')
    }
  }
  const blockedNativeImage = {
    createFromPath: () => {
      state.forbidden.nativeConstructors += 1
      throw new Error('Blocked nativeImage construction in the Main VM fixture')
    },
    createEmpty: () => {
      state.forbidden.nativeConstructors += 1
      throw new Error('Blocked nativeImage construction in the Main VM fixture')
    },
  }

  const strictApp = strictBoundary('electron.app', app)
  state.app = strictApp
  const registerProtocolHandler = () => addRegistration('protocol.handle')
  const fakeElectron = {
    app: strictApp,
    BrowserWindow: strictBoundary('electron.BrowserWindow', FakeBrowserWindow),
    dialog: strictBoundary('electron.dialog', {
      showErrorBox: () => { throw new Error('Unexpected migration error dialog') },
      showMessageBox: (_window: unknown, options: any) => {
        state.exitWarnings.push(options)
        return Promise.resolve({ response: 1 })
      },
    }),
    ipcMain: strictBoundary('electron.ipcMain', {}),
    shell: strictBoundary('electron.shell', { openExternal: blockedNetwork }),
    screen: strictBoundary('electron.screen', {}),
    nativeImage: strictBoundary('electron.nativeImage', blockedNativeImage),
    session: strictBoundary('electron.session', {}),
    protocol: strictBoundary('electron.protocol', {
      handle: registerProtocolHandler,
      registerBufferProtocol: () => addRegistration('protocol.registerBufferProtocol'),
    }),
  }
  const fakeProcessEnvironment = strictBoundary('process.env', {
    NODE_ENV: 'test',
    VITEST: '1',
    GRM_GPU_PROFILE: 'fixture',
    GRM_FORCE_PRODUCTION: undefined,
    ELECTRON_DISABLE_GPU: undefined,
    GRM_DISABLE_GPU: undefined,
    GRM_ANGLE: undefined,
  })
  const fakeProcess = strictBoundary('process', {
    platform: 'win32',
    argv: Object.freeze(['fixture-electron', 'fixture-main.js']),
    env: fakeProcessEnvironment,
    versions: strictBoundary('process.versions', { electron: 'fixture-electron', node: 'fixture-node' }),
    on(eventName: string, listener: (...args: unknown[]) => void) {
      addRegistration('process.' + eventName)
      return listener
    },
    exit: () => {
      state.forbidden.processExitCalls += 1
      throw new Error('Blocked process.exit in the Main VM fixture')
    },
    kill: () => {
      state.forbidden.processKillCalls += 1
      throw new Error('Blocked process.kill in the Main VM fixture')
    },
  })

  const register = (name: string) => (..._args: unknown[]) => addRegistration(name)
  const sqlite = {
    initializeDatabase: async () => {
      state.databaseInitializationCalls += 1
      return {
        ok: true,
        appliedMigrations: [],
        fromVersion: 0,
        toVersion: 0,
      }
    },
    getExistingDatabasePathForSnapshot: () => '/fixture/save-data/database.sqlite',
    getDatabasePath: () => '/fixture/save-data/database.sqlite',
    getSaveDataDirectory: () => '/fixture/save-data',
    getSettingsFromSqlite: async () => ({ ok: true, settings: {} }),
    getAllTablesData: () => [],
    getPageData: () => ({ ok: true }),
    saveResourceToTable: () => ({ ok: true }),
    addResourceToPage: () => ({ ok: true }),
    savePageResources: () => ({ ok: true }),
    deleteResourceFromTable: () => ({ ok: true }),
    saveSettingsToSqlite: () => ({ ok: true }),
    getUserFromSqlite: () => ({ ok: true }),
    saveUserToSqlite: () => ({ ok: true }),
  }
  const mainWindowModule = {
    setApplicationExitCoordinator: register('window.setApplicationExitCoordinator'),
    createMainWindow: () => {
      addRegistration('window.createMainWindow')
      return makeWindow()
    },
    getMainWindow: () => state.windows.find(window => !window.isDestroyed()) || null,
    getRendererRecovery: () => ({ isUnavailable: () => false }),
    showAndFocusMainWindow: register('window.showAndFocusMainWindow'),
    registerIpcHandlers: register('window.registerIpcHandlers'),
  }
  const folderWindowModule = {
    getFolderScope: () => null,
    cleanupAll: register('folderWindow.cleanupAll'),
    configure: register('folderWindow.configure'),
    updateFolderWindowTitle: register('folderWindow.updateFolderWindowTitle'),
    closeFolderWindow: register('folderWindow.closeFolderWindow'),
    registerIpcHandlers: register('folderWindow.registerIpcHandlers'),
  }
  const systemTray = {
    createTray: register('systemTray.createTray'),
    registerIpcHandlers: register('systemTray.registerIpcHandlers'),
    displayBalloon: register('systemTray.displayBalloon'),
    getTray: () => null,
    destroyTray: register('systemTray.destroyTray'),
  }
  const shortcuts = {
    registerIpcHandlers: register('shortcuts.registerIpcHandlers'),
    updateShowWindowShortcut: register('shortcuts.updateShowWindowShortcut'),
    unregisterAllShortcuts: register('shortcuts.unregisterAllShortcuts'),
  }
  const exitModule = { exports: {} }
  runInNewContext(exitSource, {
    module: exitModule,
    setTimeout: (callback: () => void) => {
      const timerId = ++exitTimerSequence
      exitTimers.set(timerId, { callback, active: true })
      return timerId
    },
    clearTimeout: (timerId: number) => {
      const timer = exitTimers.get(timerId)
      if (timer) timer.active = false
    },
  }, { filename: 'application-exit.js' })
  const blockedServiceCall = () => { throw new Error('Service I/O must not run in the quit fixture') }
  const blockedReaderFactory = () => blockedServiceCall
  const moduleValues: Record<string, unknown> = {
    './services/application-exit': exitModule.exports,
    electron: fakeElectron,
    'electron-updater': strictBoundary('electron-updater', {
      autoUpdater: strictBoundary('electron-updater.autoUpdater', {}),
    }),
    path: nodePath,
    'node:url': { fileURLToPath: blockedServiceCall },
    child_process: { spawn: blockedChildProcess, spawnSync: blockedChildProcess },
    fs: blockedFs,
    './tray/system-tray': systemTray,
    './window/main-window': mainWindowModule,
    './window/video-window': {
      registerIpcHandlers: register('videoWindow.registerIpcHandlers'),
      getPlaybackBinding: blockedServiceCall,
      acknowledgePlaybackClose: blockedServiceCall,
      getMediaBookmarkBinding: blockedServiceCall,
    },
    './window/video-episode-scope': { createVideoEpisodeScopeReader: blockedReaderFactory },
    './services/resource-gif-authorizer': { createResourceGifAuthorizer: blockedReaderFactory },
    './lan/lan-library': { createLanLibraryReader: blockedReaderFactory, createLanCatalogItemReader: blockedReaderFactory },
    './lan/lan-cover': { createLanCoverReader: blockedReaderFactory, readDisguiseMode: blockedReaderFactory },
    './lan/lan-catalog': { createLanResourceReader: blockedReaderFactory },
    './lan/lan-similar': { createLanSimilarReader: blockedReaderFactory },
    './lan/lan-discovery': { createLanDiscoveryReader: blockedReaderFactory },
    './database/manga-reading': { createMangaReadingWriter: blockedReaderFactory },
    './ipc/achievement-state-handlers': { registerAchievementStateIpcHandlers: register('registerAchievementStateIpcHandlers') },
    './ipc/library-review-handlers': {
      createLibraryReview: () => strictBoundary('libraryReview', {
        initialize: register('libraryReview.initialize'),
        locked: () => false,
        snapshot: () => ({ ok: true, state: 'completed', libraryId: 'fixture-library', generation: 1 }),
      }),
      registerLibraryReviewHandlers: register('libraryReview.registerHandlers'),
    },
    './database/library-policy-repository': {},
    './ipc/catalog-handlers': { registerCatalogHandlers: register('registerCatalogHandlers') },
    './services/catalog-query-connection': { createCatalogQueryConnection: blockedServiceCall },
    './services/catalog-session': {
      createCatalogSessionController: () => ({ dispose: register('catalog.dispose') }),
      createCatalogDialogs: blockedReaderFactory,
    },
    './services/catalog-health': { safePath: blockedServiceCall },
    './private/library-transfer': { assertOrdinaryTransferClear: blockedServiceCall },
    './services/library-source-policy': {
      evaluateSourcePath: blockedServiceCall,
      loadSourceRules: blockedServiceCall,
      createSourcePathEvaluator: blockedReaderFactory,
    },
    './database/resource-identity': { canonicalResourceIdentity: blockedServiceCall },
    './utils/trusted-webcontents': {
      getTrustedRole: (contents: unknown) => contents === mainWindowModule.getMainWindow()?.webContents ? 'main' : null,
    },
    './private/private-host': {
      createPrivateHost: () => strictBoundary('privateHost', {
        initialize: register('privateHost.initialize'),
        open: blockedServiceCall,
        lock: register('privateHost.lock'),
        shutdown: register('privateHost.shutdown'),
        shouldHoldSmokeWindow: () => false,
      }),
    },
    './private/ordinary-boundary': { hasPrivateBoundary: () => false },
    './private/ordinary-protocol': { installOrdinaryProtocolGuard: blockedServiceCall },
    './services/import-source-token': { setLibrarySessionReader: register('importSourceToken.setLibrarySessionReader') },
    './ipc/resource-preview-handlers': { registerResourcePreviewIpcHandlers: register('registerResourcePreviewIpcHandlers') },
    './ipc/facet-handlers': { registerFacetIpcHandlers: register('registerFacetIpcHandlers') },
    './ipc/dossier-handlers': { registerDossierIpcHandlers: register('registerDossierIpcHandlers') },
    './lan/lan-ipc': { registerLanMobileIpcHandlers: register('registerLanMobileIpcHandlers') },
    './ipc/media-playback-handlers': { registerMediaPlaybackIpcHandlers: register('registerMediaPlaybackIpcHandlers') },
    './ipc/media-bookmark-handlers': { registerMediaBookmarkHandlers: register('registerMediaBookmarkHandlers') },
    './ipc/cover-studio-handlers': { registerCoverStudioHandlers: register('registerCoverStudioHandlers') },
    './lan/lan-server': {
      createLanMobileHost: () => strictBoundary('lanMobile', {
        stop: () => {
          state.events.push('lanMobile.stop')
          return lanStopResult
        },
      }),
    },
    './lan/lan-collections': {
      createLanCollectionsReader: () => strictBoundary('lanCollections', {
        readFolderCover: blockedServiceCall,
        readCollections: blockedServiceCall,
        readCollection: blockedServiceCall,
      }),
    },
    './lan/lan-favorites': { createLanFavorites: () => ({}) },
    './lan/lan-media': { createLanMedia: () => ({}), createMediaPathResolver: blockedReaderFactory },
    './lan/lan-reader': { createLanReader: () => ({}), createLanReadingKey: blockedReaderFactory },
    './database/media-playback': { createMediaPlaybackService: () => strictBoundary('mediaPlayback', {}) },
    './database/media-bookmarks': { createMediaBookmarks: () => strictBoundary('mediaBookmarks', {}) },
    './services/resource-preview-service': { createResourcePreviewService: () => strictBoundary('resourcePreviewService', {}) },
    './services/custom-cover-service': { createCustomCoverService: () => strictBoundary('customCovers', {
      protocolResponse: blockedServiceCall, collectFromDatabase: blockedServiceCall,
    }) },
    './utils/development-preview-protocol': {
      createDevelopmentPreviewProtocol: () => strictBoundary('developmentPreviewProtocol', {
        register: () => { addRegistration('developmentPreviewProtocol.register'); return true },
      }),
    },
    './window/pet-window': { registerIpcHandlers: register('petWindow.registerIpcHandlers') },
    './window/folder-window': folderWindowModule,
    './menu/app-menu': { createMenu: register('appMenu.createMenu') },
    './services/electron-early-startup': { configureEarlyStartup: register('earlyStartup.configure') },
    './services/database-restore-startup': {
      hasSingleInstanceLock: () => false,
      getOwnedStartupContext: () => null,
      observeMainWindow: register('restoreStartup.observeMainWindow'),
    },
    './services/database-restore-windows-entry': {
      hasSingleInstanceLock: () => true,
      requiresRestoredLibraryReview: () => false,
      createWindowsRestoreRequests: ({ requestExit }: { requestExit: (intent: { commit: () => unknown }) => unknown }) => {
        capturedWindowsRestoreRequestExit = requestExit
        return {
          request: (intent: { commit: () => unknown }) => requestExit(intent),
          cancelPending: () => undefined,
        }
      },
      getMainDatabaseFactory: () => () => {
        throw new Error('Windows database factory must not run in the quit fixture')
      },
      observeMainWindow: register('windowsRestoreEntry.observeMainWindow'),
      markDatabaseInitialized: register('windowsRestoreEntry.markDatabaseInitialized'),
      failMainStartup: register('windowsRestoreEntry.failMainStartup'),
      markMainHandlersReady: register('windowsRestoreEntry.markMainHandlersReady'),
      getWindowsRestoreOutcome: () => null,
    },
    './services/database-restore-outcome': {
      registerDatabaseRestoreOutcomeHandlers: register('restoreOutcome.registerHandlers'),
    },
    './services/database-restore-ui-request': {
      createSyntheticRestoreRequests: () => Object.freeze({
        request: () => { throw new Error('Restore request must not execute in quit fixture') },
      }),
    },
    './services/game-process': {
      registerIpcHandlers: register('gameProcess.registerIpcHandlers'),
      releaseChildProcessTrackers: () => { state.events.push('gameProcess.releaseChildProcessTrackers') },
      beginApplicationExit: async (attemptId: string, kind: string) => {
        state.gameExitBegins.push({ attemptId, kind })
        if (state.gameExitBusy || state.gameExitGate) return { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
        state.gameExitGate = { attemptId, kind }
        return { ok: true }
      },
      isApplicationExitCurrent: (attemptId: string, kind: string) =>
        state.gameExitGate?.attemptId === attemptId && state.gameExitGate?.kind === kind,
      checkpointApplicationQuit: (attemptId: string) => {
        state.gameExitCheckpoints += 1
        state.gameExitCheckpointAttempts.push(attemptId)
        return gameExitCheckpointResult
      },
      abortApplicationExit: (attemptId: string, code: string) => {
        const kind = state.gameExitBegins.find(candidate => candidate.attemptId === attemptId)?.kind || 'unknown'
        state.gameExitAborts.push({ attemptId, code, kind })
        if (state.gameExitGate?.attemptId === attemptId && state.gameExitGate?.kind === kind) state.gameExitGate = null
        return true
      },
    },
    './services/screenshot': { registerIpcHandlers: register('screenshot.registerIpcHandlers') },
    './services/shortcuts': shortcuts,
    './services/auto-updater': {
      initAutoUpdater: register('autoUpdater.initAutoUpdater'),
      registerIpcHandlers: register('autoUpdater.registerIpcHandlers'),
    },
    './ipc/dialog-handlers': { registerIpcHandlers: register('dialogHandlers.registerIpcHandlers') },
    './ipc/file-handlers': { registerIpcHandlers: register('fileHandlers.registerIpcHandlers') },
    './ipc/path-handlers': { registerIpcHandlers: register('pathHandlers.registerIpcHandlers') },
    './ipc/system-handlers': {
      registerIpcHandlers: register('systemHandlers.registerIpcHandlers'),
      stopArchiveOperationsAndWait: () => {
        state.archiveStopCalls += 1
        state.events.push('systemHandlers.stopArchiveOperationsAndWait')
        return archiveStopResult
      },
    },
    './ipc/settings-handlers': { registerIpcHandlers: register('settingsHandlers.registerIpcHandlers') },
    './ipc/database-snapshot-handlers': {
      registerDatabaseSnapshotHandlers: () => {
        state.snapshotRegistrationCalls += 1
        addRegistration('snapshot.registerDatabaseSnapshotHandlers')
        return {
          stopAndWait: () => {
            state.snapshotStopCalls += 1
            state.events.push('snapshot.stopAndWait')
            return snapshotStopResult
          },
        }
      },
    },
    './services/database-snapshot-source': {
      createDatabaseSnapshotSourceFactory: () => {
        addRegistration('snapshot.createSourceFactory')
        return () => { throw new Error('Snapshot source factory must not be invoked') }
      },
    },
    'better-sqlite3': blockedDatabaseConstructor,
    './utils/windows-portable': {
      resolveWindowsPortableContext: () => null,
    },
    './ipc/media-handlers': { registerIpcHandlers: register('mediaHandlers.registerIpcHandlers') },
    './ipc/resource-trash-handlers': {
      registerResourceTrashIpcHandlers: register('resourceTrashHandlers.registerResourceTrashIpcHandlers'),
    },
    './ipc/tab-handlers': { registerTabHandlers: register('tabHandlers.registerTabHandlers') },
    './ipc/round23-native-window-witness': {
      registerRound23NativeWindowWitnessWhenEnabled: register('nativeWitness.register'),
    },
    './ipc/storage-handlers': { registerIpcHandlers: register('storageHandlers.registerIpcHandlers') },
    './ipc/storage-binding-handlers': { registerIpcHandlers: register('storageBindingHandlers.registerIpcHandlers') },
    './ipc/import-scanner-handlers': { registerIpcHandlers: register('importScannerHandlers.registerIpcHandlers') },
    './ipc/resource-folder-handlers': { registerFolderIpcHandlers: register('resourceFolderHandlers.registerFolderIpcHandlers') },
    './ipc/favorites-handlers': { registerFavoritesIpcHandlers: register('favoritesHandlers.registerFavoritesIpcHandlers') },
    './ipc/category-handlers': { registerCategoryIpcHandlers: register('categoryHandlers.registerCategoryIpcHandlers') },
    './ipc/media-group-handlers': { registerMediaGroupIpcHandlers: register('mediaGroupHandlers.registerMediaGroupIpcHandlers') },
    './ipc/search-handlers': { registerSearchIpcHandlers: register('searchHandlers.registerSearchIpcHandlers') },
    './ipc/recommendation-handlers': { registerRecommendationIpcHandlers: register('recommendationHandlers.registerRecommendationIpcHandlers') },
    './database/category-legacy-import': {
      importLegacySources: () => ({
        ok: true,
        report: {
          units: { imported: 0, partial: 0, skipped: 0, failed: 0, tombstoned: 0 },
          members: { added: 0, pending: 0 },
        },
      }),
      reconcilePendingMembers: () => ({
        ok: true,
        report: { completed: 0, stillPending: 0, purged: 0 },
      }),
    },
    './utils/validate-sender-frame': { configureSenderValidation: register('senderValidation.configure') },
    './utils/ipc-gate': {
      setLibraryReviewGate: register('ipc.setLibraryReviewGate'),
      secureHandle: (_ipcMain: unknown, channel: string, handler: Function, options?: { allowedRoles?: string[] }) => {
        if (['app-exit-response', 'app-exit-retry'].includes(channel)) expect(options?.allowedRoles).toEqual(['main'])
        addRegistration('ipc.' + channel)
        ipcHandlers.set(channel, handler)
      },
    },
    './ipc/appearance-commit-events': {
      createAppearanceSettingsPatchCommitHandler: () => blockedServiceCall,
      createAppearanceSettingsCommitHandler: (db: any) => (_event: unknown, settings: unknown) => db.saveSettingsToSqlite(settings),
    },
    './ipc/resource-name-commit-events': { publishResourceNameChanged: blockedServiceCall },
    './ipc/category-change-events': {
      createCategoriesChangedBroadcaster: () => () => undefined,
    },
    './ipc/theme-package-handlers': { registerIpcHandlers: register('themePackageHandlers.registerIpcHandlers') },
    './ipc/background-provider-handlers': { registerIpcHandlers: register('backgroundProviderHandlers.registerIpcHandlers') },
    './utils/file-utils': { setDeleteGuardConfig: register('fileUtils.setDeleteGuardConfig') },
    './utils/path-utils': {},
    './utils/windows-utils': {},
    './utils/constants': {},
    './database/sqlite': sqlite,
    './database/resource-activity': { initialCleanup: register('resourceActivity.initialCleanup') },
    './database/scraper-db': {
      scraperDbImportFromArchive: () => ({ ok: true }),
      scraperDbGetAll: () => [],
      scraperDbClear: () => ({ ok: true }),
      scraperDbSearch: () => [],
      scraperDbApplyToResource: () => ({ ok: true }),
      scraperDbReadExternal: () => ({ ok: true }),
      scraperDbMerge: () => ({ ok: true }),
    },
    './smoke/smoke-hooks': {
      installUncaughtHandler: register('smokeHooks.installUncaughtHandler'),
      emit: register('smokeHooks.emit'),
    },
    'adm-zip': class {
      constructor() { throw new Error('Archive constructor must not be invoked') }
    },
    './utils/archive-protocol': {
      readArchiveEntryBuffer: () => { throw new Error('Archive bytes must not be read by the quit fixture') },
    },
    './database/resource-folder-repository': {},
    './utils/destructive-path-guard': {
      buildGuardConfig: () => ({ fixture: true }),
    },
    './utils/data-root': {
      getTempDataRoot: () => null,
      configureDataRoot: (context: unknown) => {
        expect(context).toEqual({ platform: 'win32', isPackaged: false, userData: null })
        addRegistration('dataRoot.configureDataRoot')
      },
      isPackagedLinux: () => false,
      logIfRedirected: register('dataRoot.logIfRedirected'),
      getSaveDataDir: () => '/fixture/save-data',
    },
    os: { tmpdir: () => '/fixture/temp' },
    './ipc/text-handlers': { registerTextIpcHandlers: register('textHandlers.registerTextIpcHandlers') },
  }
  for (const [request, boundary] of Object.entries(moduleValues)) {
    if (request !== 'fs') moduleValues[request] = strictBoundary('require ' + request, boundary as object)
  }

  const vmRequire = (request: string) => {
    state.requireCounts[request] = (state.requireCounts[request] || 0) + 1
    if (!Object.prototype.hasOwnProperty.call(moduleValues, request)) {
      state.unknownRequires.push(request)
      throw new Error('Unapproved Main require request: ' + request)
    }
    return moduleValues[request]
  }
  const blockedGlobal = (counter: keyof FixtureState['forbidden'], name: string) => () => {
    state.forbidden[counter] += 1
    throw new Error('Blocked ' + name + ' in the Main VM fixture')
  }
  const context = {
    require: vmRequire,
    module: { exports: {} },
    exports: {},
    __filename: mainPath,
    __dirname: nodePath.dirname(mainPath),
    process: fakeProcess,
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    Buffer: {
      alloc: () => {
        state.forbidden.nativeConstructors += 1
        throw new Error('Blocked Buffer allocation in the Main VM fixture')
      },
    },
    URL: class {
      constructor() {
        state.forbidden.nativeConstructors += 1
        throw new Error('Blocked URL construction in the Main VM fixture')
      }
    },
    setTimeout: blockedGlobal('timerCalls', 'setTimeout'),
    setInterval: blockedGlobal('timerCalls', 'setInterval'),
    setImmediate: blockedGlobal('timerCalls', 'setImmediate'),
    clearTimeout: blockedGlobal('timerCalls', 'clearTimeout'),
    clearInterval: blockedGlobal('timerCalls', 'clearInterval'),
    clearImmediate: blockedGlobal('timerCalls', 'clearImmediate'),
    fetch: blockedNetwork,
    WebSocket: class {
      constructor() {
        state.forbidden.networkCalls += 1
        throw new Error('Blocked WebSocket construction in the Main VM fixture')
      }
    },
    XMLHttpRequest: class {
      constructor() {
        state.forbidden.networkCalls += 1
        throw new Error('Blocked XMLHttpRequest construction in the Main VM fixture')
      }
    },
  }

  try {
    runInNewContext(mainSource, context, { filename: mainPath })
  } catch (error) {
    snapshotStop.resolve({ ok: true })
    archiveStop.resolve({ ok: true })
    app.removeAllListeners()
    for (const window of state.windows) window.removeAllListeners()
    throw error
  }

  if (!readyPromise) {
    snapshotStop.resolve({ ok: true })
    archiveStop.resolve({ ok: true })
    app.removeAllListeners()
    for (const window of state.windows) window.removeAllListeners()
    throw new Error('The complete Main source did not register app.whenReady().then(...)')
  }

  const fixture: MainFixture = {
    state,
    ready: readyPromise,
    snapshotStop,
    archiveStop,
    holdLanStop() {
      lanStopResult = lanStop.promise
      return lanStop
    },
    deferGameExitCheckpoint() {
      const deferred = createDeferred<GameExitCheckpointResult>()
      gameExitCheckpointDeferreds.push(deferred)
      state.promises.push(deferred.promise)
      gameExitCheckpointResult = deferred.promise
      return deferred
    },
    setGameExitCheckpointResult(result) {
      gameExitCheckpointResult = Promise.resolve(result)
    },
    fireLatestExitTimeout() {
      const timer = [...exitTimers.values()].filter(candidate => candidate.active).pop()
      if (!timer) throw new Error('No active application-exit timer to fire')
      timer.active = false
      timer.callback()
    },
    requestExit(sender = state.windows[0]?.webContents) { return ipcHandlers.get('app-exit-retry')!({ sender }) },
    requestRestore(intent) {
      if (!capturedWindowsRestoreRequestExit) throw new Error('Main did not pass requestExit to the Windows restore stub')
      return capturedWindowsRestoreRequestExit(intent)
    },
    recoverSnapshotStop() { snapshotStopResult = Promise.resolve<StopResult>({ ok: true }) },
    recoverArchiveStop() { archiveStopResult = Promise.resolve<StopResult>({ ok: true }) },
    releaseAll() {
      lanStop.resolve({ ok: true })
      snapshotStop.resolve({ ok: true })
      archiveStop.resolve({ ok: true })
      for (const deferred of gameExitCheckpointDeferreds) deferred.resolve({ ok: true })
    },
    async flushMicrotasks() {
      for (let index = 0; index < 8; index += 1) await Promise.resolve()
    },
    async drainPromises() {
      let drained = 0
      while (drained < state.promises.length) {
        const batch = state.promises.slice(drained)
        drained += batch.length
        await Promise.allSettled(batch)
      }
      // The coordinator deliberately acknowledges IPC before its service continuation.
      await this.flushMicrotasks()
    },
    async dispose() {
      this.releaseAll()
      await this.drainPromises()
      app.removeAllListeners()
      for (const window of state.windows) {
        window.removeAllListeners()
        window.webContents && (window.webContents as any).removeAllListeners?.()
      }
      exitTimers.clear()
      state.gameExitGate = null
    },
  }
  return fixture
}

async function expectReadyMain(fixture: MainFixture) {
  await fixture.ready
  expect(fixture.state.readyCallbacksStarted).toBe(1)
  expect(fixture.state.readyCallbacksCompleted).toBe(1)
  expect(fixture.state.databaseInitializationCalls).toBe(1)
  expect(fixture.state.registrations['dataRoot.configureDataRoot']).toBe(1)
  expect(fixture.state.registrations['libraryReview.initialize']).toBe(1)
  expect(fixture.state.registrations['ipc.setLibraryReviewGate']).toBe(1)
  expect(fixture.state.registrations['libraryReview.registerHandlers']).toBe(1)
  expect(fixture.state.registrations['privateHost.initialize']).toBe(1)
  expect(fixture.state.snapshotRegistrationCalls).toBe(1)
  expect(fixture.state.registrations['restoreOutcome.registerHandlers']).toBe(1)
  expect(fixture.state.registrations['backgroundProviderHandlers.registerIpcHandlers']).toBe(1)
  expect(fixture.state.requireCounts['./services/database-restore-outcome']).toBe(1)
  expect(fixture.state.registrations['window.createMainWindow']).toBe(1)
  expect(fixture.state.requireCounts.electron).toBe(1)
  expect(fixture.state.requireCounts['./window/main-window']).toBe(1)
  expect(fixture.state.requireCounts['./ipc/database-snapshot-handlers']).toBe(1)
  expect(fixture.state.requireCounts['./ipc/system-handlers']).toBe(1)
  expect(fixture.state.registrations['ipc.sqlite-save-resource']).toBe(1)
  expect(fixture.state.registrations['ipc.sqlite-delete-resource']).toBe(1)
  expect(fixture.state.unknownRequires).toEqual([])
  expect(fixture.state.unknownApis).toEqual([])
}

async function expectBlockedQuit(fixture: MainFixture) {
  await fixture.flushMicrotasks()
  expect(fixture.state.terminationCount).toBe(0)
  expect(fixture.state.windowCloseCount).toBe(0)
  expect(fixture.state.willQuitEvents).toHaveLength(0)
  expect(fixture.state.beforeQuitEvents.length).toBeGreaterThan(0)
  expect(fixture.state.beforeQuitEvents[fixture.state.beforeQuitEvents.length - 1]?.defaultPrevented).toBe(true)
}

function expectOrdinaryTermination(fixture: MainFixture, expectedQuitInvocations: number) {
  const events = fixture.state.events
  const beforeQuitIndex = events.indexOf('event:before-quit')
  const windowClosedIndex = events.indexOf('window:closed')
  const willQuitIndex = events.indexOf('event:will-quit')
  const helperReleaseIndex = events.indexOf('gameProcess.releaseChildProcessTrackers')
  const terminatedIndex = events.indexOf('terminated')
  // An ordinary explicit app.quit() does not emit window-all-closed.
  expect(events).not.toContain('event:window-all-closed')
  expect(fixture.state.terminationCount).toBe(1)
  expect(fixture.state.windowCloseCount).toBe(1)
  expect(fixture.state.willQuitEvents).toHaveLength(1)
  expect(fixture.state.quitInvocations).toBe(expectedQuitInvocations)
  expect(fixture.state.maxQuitDepth).toBe(1)
  expect(fixture.state.recursionGuardTrips).toBe(0)
  expect(beforeQuitIndex).toBeGreaterThanOrEqual(0)
  expect(windowClosedIndex).toBeGreaterThan(beforeQuitIndex)
  expect(willQuitIndex).toBeGreaterThan(windowClosedIndex)
  expect(helperReleaseIndex).toBeGreaterThan(willQuitIndex)
  expect(terminatedIndex).toBeGreaterThan(willQuitIndex)
  expect(terminatedIndex).toBeGreaterThan(helperReleaseIndex)
}

function expectContainedFixture(fixture: MainFixture) {
  expect(fixture.state.unknownRequires).toEqual([])
  expect(fixture.state.unknownApis).toEqual([])
  expect(fixture.state.forbidden).toEqual({
    filesystemCalls: 0,
    childProcessCalls: 0,
    databaseConstructors: 0,
    nativeConstructors: 0,
    networkCalls: 0,
    timerCalls: 0,
    guiCalls: 0,
    appExitCalls: 0,
    processExitCalls: 0,
    processKillCalls: 0,
  })
  expect(fixture.state.listenerErrors).toEqual([])
}

describe('Main quits only after all owned services have stopped', () => {
  it('focuses the existing normal-profile window on second instance without reopening services', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.state.app.emit('second-instance', {}, [], '/fixture')
      expect(fixture.state.registrations['window.showAndFocusMainWindow']).toBe(1)
      await expectReadyMain(fixture)
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      fixture.releaseAll()
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 2)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps termination blocked while snapshot stop is pending after the archive drain settles', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.archiveStop.resolve({ ok: true })

      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      expect(fixture.state.snapshotStopCalls).toBe(1)

      fixture.snapshotStop.resolve({ ok: true })
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 2)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expect(fixture.state.snapshotStopCalls).toBe(1)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps termination blocked by LAN shutdown after the snapshot and archive drain settle', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      const lanStop = fixture.holdLanStop()
      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })

      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      expect(fixture.state.events.filter(event => event === 'lanMobile.stop')).toHaveLength(1)
      expect(fixture.state.gameExitCheckpoints).toBe(0)

      lanStop.resolve({ ok: true })
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 2)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('coalesces a repeated quit request while all owned service stops are pending', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)

      fixture.state.app.quit()
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      expect(fixture.state.snapshotStopCalls).toBe(1)
      expect(fixture.state.archiveStopCalls).toBe(1)

      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 3)
      expect(fixture.state.snapshotStopCalls).toBe(1)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('warns about partial service shutdown and can retry a rejected snapshot stop', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.archiveStop.resolve({ ok: true })

      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      expect(fixture.state.snapshotStopCalls).toBe(1)

      fixture.snapshotStop.reject(new Error('controlled snapshot shutdown rejection'))
      await fixture.drainPromises()
      expect(fixture.state.terminationCount).toBe(0)
      expect(fixture.state.windowCloseCount).toBe(0)
      expect(fixture.state.willQuitEvents).toHaveLength(0)
      expect(fixture.state.snapshotStopCalls).toBe(1)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expect(fixture.state.quitInvocations).toBe(1)
      expect(fixture.state.exitWarnings).toHaveLength(1)
      expect(fixture.state.exitWarnings[0].detail).toContain('不代表这些功能已恢复')
      expect(fixture.state.exitWarnings[0].buttons).toEqual(['重试退出', '保持打开'])
      expect(fixture.state.forbidden.appExitCalls).toBe(0)
      expect(fixture.state.forbidden.processExitCalls).toBe(0)
      expect(fixture.state.forbidden.processKillCalls).toBe(0)
      expectContainedFixture(fixture)

      fixture.recoverSnapshotStop()
      expect(fixture.requestExit({})).toEqual({ ok: false, code: 'UNAUTHORIZED' })
      expect(fixture.requestExit()).toEqual({ ok: true })
      await fixture.flushMicrotasks()
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 3)
      expect(fixture.state.snapshotStopCalls).toBe(2)
      expect(fixture.state.archiveStopCalls).toBe(2)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps Main open until the archive process drain settles', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.snapshotStop.resolve({ ok: true })

      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expect(fixture.state.gameExitCheckpoints).toBe(0)
      expect(fixture.state.events).toContain('systemHandlers.stopArchiveOperationsAndWait')

      fixture.archiveStop.resolve({ ok: true })
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 2)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expect(fixture.state.gameExitCheckpoints).toBe(1)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps Main open after an archive drain failure and allows a retry', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.snapshotStop.resolve({ ok: true })

      fixture.state.app.quit()
      await expectBlockedQuit(fixture)
      fixture.archiveStop.resolve({ ok: false, code: 'ARCHIVE_DRAIN_FAILED' })
      await fixture.drainPromises()
      expect(fixture.state.terminationCount).toBe(0)
      expect(fixture.state.windowCloseCount).toBe(0)
      expect(fixture.state.exitWarnings).toHaveLength(1)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expectContainedFixture(fixture)

      fixture.recoverArchiveStop()
      expect(fixture.requestExit()).toEqual({ ok: true })
      await fixture.flushMicrotasks()
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 3)
      expect(fixture.state.archiveStopCalls).toBe(2)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps Main open until the game checkpoint resolves successfully', async () => {
    const fixture = createMainFixture()
    const checkpoint = fixture.deferGameExitCheckpoint()
    try {
      await expectReadyMain(fixture)
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)

      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })
      await fixture.flushMicrotasks()

      expect(fixture.state.gameExitBegins).toHaveLength(1)
      const attempt = fixture.state.gameExitBegins[0]
      expect(attempt.kind).toBe('quit')
      expect(fixture.state.snapshotStopCalls).toBe(1)
      expect(fixture.state.archiveStopCalls).toBe(1)
      expect(fixture.state.gameExitCheckpoints).toBe(1)
      expect(fixture.state.gameExitCheckpointAttempts).toEqual([attempt.attemptId])
      expect(fixture.state.quitInvocations).toBe(1)
      expect(fixture.state.terminationCount).toBe(0)
      expect(fixture.state.windowCloseCount).toBe(0)
      expect(fixture.state.willQuitEvents).toHaveLength(0)
      expectContainedFixture(fixture)

      checkpoint.resolve({ ok: true })
      await fixture.drainPromises()
      expectOrdinaryTermination(fixture, 2)
      expect(fixture.state.gameExitCheckpoints).toBe(1)
      expect(fixture.state.gameExitAborts).toEqual([])
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps Main open, aborts the failed checkpoint attempt, and permits a fresh retry', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.setGameExitCheckpointResult({ ok: false })
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)

      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })
      await fixture.drainPromises()

      expect(fixture.state.gameExitBegins).toHaveLength(1)
      const failedAttempt = fixture.state.gameExitBegins[0]
      expect(failedAttempt.kind).toBe('quit')
      expect(fixture.state.gameExitCheckpointAttempts).toEqual([failedAttempt.attemptId])
      expect(fixture.state.gameExitAborts).toEqual([{
        attemptId: failedAttempt.attemptId,
        code: 'EXIT_SERVICE_FAILED',
        kind: 'quit',
      }])
      expect(fixture.state.terminationCount).toBe(0)
      expect(fixture.state.windowCloseCount).toBe(0)
      expect(fixture.state.willQuitEvents).toHaveLength(0)
      expect(fixture.state.quitInvocations).toBe(1)
      expectContainedFixture(fixture)

      fixture.setGameExitCheckpointResult({ ok: true })
      expect(fixture.requestExit()).toEqual({ ok: true })
      await fixture.flushMicrotasks()
      await fixture.drainPromises()

      expectOrdinaryTermination(fixture, 3)
      expect(fixture.state.gameExitBegins).toHaveLength(2)
      expect(fixture.state.gameExitBegins[1].attemptId).not.toBe(failedAttempt.attemptId)
      expect(fixture.state.gameExitCheckpointAttempts).toEqual([
        failedAttempt.attemptId,
        fixture.state.gameExitBegins[1].attemptId,
      ])
      expect(fixture.state.gameExitAborts).toHaveLength(1)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('keeps Main open and aborts the matching attempt when the game checkpoint rejects', async () => {
    const fixture = createMainFixture()
    const checkpoint = fixture.deferGameExitCheckpoint()
    try {
      await expectReadyMain(fixture)
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)

      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })
      await fixture.flushMicrotasks()

      expect(fixture.state.gameExitBegins).toHaveLength(1)
      const attempt = fixture.state.gameExitBegins[0]
      expect(attempt.kind).toBe('quit')
      expect(fixture.state.gameExitCheckpointAttempts).toEqual([attempt.attemptId])
      expect(fixture.state.quitInvocations).toBe(1)
      expect(fixture.state.terminationCount).toBe(0)

      checkpoint.reject(new Error('controlled checkpoint rejection'))
      await fixture.drainPromises()

      expect(fixture.state.terminationCount).toBe(0)
      expect(fixture.state.windowCloseCount).toBe(0)
      expect(fixture.state.willQuitEvents).toHaveLength(0)
      expect(fixture.state.gameExitAborts).toEqual([{
        attemptId: attempt.attemptId,
        code: 'EXIT_SERVICE_FAILED',
        kind: 'quit',
      }])
      expect(fixture.state.quitInvocations).toBe(1)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('ignores a timed-out quit attempt that finishes its service drain after a retry owns the game gate', async () => {
    const fixture = createMainFixture()
    try {
      await expectReadyMain(fixture)
      fixture.state.app.quit()
      await expectBlockedQuit(fixture)

      expect(fixture.state.gameExitBegins).toHaveLength(1)
      const expiredAttempt = fixture.state.gameExitBegins[0]
      expect(expiredAttempt.kind).toBe('quit')
      expect(fixture.state.gameExitGate).toEqual(expiredAttempt)
      expect(fixture.state.gameExitCheckpoints).toBe(0)

      fixture.fireLatestExitTimeout()
      expect(fixture.state.gameExitAborts).toEqual([{
        attemptId: expiredAttempt.attemptId,
        code: 'EXIT_SERVICE_TIMEOUT',
        kind: 'quit',
      }])
      expect(fixture.state.gameExitGate).toBeNull()
      expect(fixture.state.quitInvocations).toBe(1)
      expect(fixture.state.terminationCount).toBe(0)

      expect(fixture.requestExit()).toEqual({ ok: true })
      await expectBlockedQuit(fixture)
      expect(fixture.state.gameExitBegins).toHaveLength(2)
      const retryAttempt = fixture.state.gameExitBegins[1]
      expect(retryAttempt.kind).toBe('quit')
      expect(retryAttempt.attemptId).not.toBe(expiredAttempt.attemptId)
      expect(fixture.state.gameExitGate).toEqual(retryAttempt)
      expect(fixture.state.snapshotStopCalls).toBe(2)
      expect(fixture.state.archiveStopCalls).toBe(2)
      expect(fixture.state.gameExitCheckpoints).toBe(0)
      expect(fixture.state.quitInvocations).toBe(2)

      fixture.snapshotStop.resolve({ ok: true })
      fixture.archiveStop.resolve({ ok: true })
      await fixture.drainPromises()

      expectOrdinaryTermination(fixture, 3)
      expect(fixture.state.gameExitCheckpointAttempts).toEqual([retryAttempt.attemptId])
      expect(fixture.state.gameExitAborts).toEqual([{
        attemptId: expiredAttempt.attemptId,
        code: 'EXIT_SERVICE_TIMEOUT',
        kind: 'quit',
      }])
      expect(fixture.state.gameExitGate).toEqual(retryAttempt)
      expect(fixture.state.snapshotStopCalls).toBe(2)
      expect(fixture.state.archiveStopCalls).toBe(2)
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })

  it('captures the Windows restore requestExit seam and rejects game-busy before any service drain or intent commit', async () => {
    const fixture = createMainFixture()
    let commitCalls = 0
    const commit = () => { commitCalls += 1; return undefined }
    try {
      await expectReadyMain(fixture)
      fixture.state.gameExitBusy = true

      expect(fixture.requestRestore({ commit })).toEqual({ ok: true })
      await fixture.flushMicrotasks()

      expect(fixture.state.gameExitBegins).toHaveLength(1)
      const attempt = fixture.state.gameExitBegins[0]
      expect(attempt.kind).toBe('restore')
      expect(attempt.attemptId).toMatch(/^exit-/)
      expect(fixture.state.snapshotStopCalls).toBe(0)
      expect(fixture.state.archiveStopCalls).toBe(0)
      expect(fixture.state.gameExitCheckpoints).toBe(0)
      expect(fixture.state.gameExitAborts).toEqual([{
        attemptId: attempt.attemptId,
        code: 'EXIT_GAME_SESSION_BUSY',
        kind: 'restore',
      }])
      expect(commitCalls).toBe(0)
      expect(fixture.state.quitInvocations).toBe(0)
      expect(fixture.state.exitWarnings[0].detail).toContain('游戏仍在运行')
      expectContainedFixture(fixture)
    } finally {
      await fixture.dispose()
    }
  })
})
