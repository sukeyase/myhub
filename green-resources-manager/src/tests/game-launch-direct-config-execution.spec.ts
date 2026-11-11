import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import { Software } from '../configs/resources/soft.ts'
import type { DirectGameLaunchConfig, GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import {
  launchExecutableHandler,
  type ActionHandlerContext,
} from '../utils/ResourceActionHandlers.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type LaunchResult = {
  success: boolean
  pid?: number
  windowTitles?: string[]
  error?: string
}

type LaunchGameSession = (...args: unknown[]) => Promise<unknown>

type RegisteredHandler = (event: unknown, ...args: unknown[]) => unknown

type SpawnOptions = {
  detached?: boolean
  stdio?: string
  cwd?: string
  env?: Record<string, string>
}

type SpawnCall = {
  command: unknown
  args: unknown
  options: SpawnOptions
}

type SentMessage = {
  channel: string
  payload: unknown
}

type TimerRecord = {
  dueAt: number
  callback: () => void
}

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const FIXED_START_TIME = Date.UTC(2026, 9, 7, 0, 0, 0)
const FIXED_LAUNCH_TIME = '2026-10-07T00:00:00.000Z'
const FIXTURE_ENV: Record<string, string> = { GRM_DIRECT_CONFIG_FIXTURE: 'owned' }
const RESOURCE_ID = 'game-direct-config-owned-fixture'
const RESOURCE_NAME = 'Owned direct-config game'
const CANONICAL_RESOURCE_PATH = 'C:\\owned\\games\\sample\\game.exe'
const RESOLVED_RESOURCE_PATH = 'R:\\Owned Mount\\游戏\\sample.exe'
const RESOURCE_DIRECTORY = 'C:\\owned\\games\\sample'
const CUSTOM_WORKING_DIRECTORY = 'C:\\owned\\存档 工作区\\数据'
const INITIAL_PLAY_COUNT = 6
const INITIAL_PLAY_TIME = 37
const INITIAL_VISITED_SESSIONS = [
  '2026-02-03T04:05:06.000Z',
  '2026-05-06T07:08:09.000Z',
]
const HANDLER_PID = 901
const BACKEND_PID = 4312
const GAME_WINDOW_TITLE = 'Owned direct-config window'
const EXTRA_ARGS = [
  '',
  ' ',
  '"two words"',
  '$HOME',
  '$(fixture only)',
  '&&',
  '--equals=a=b',
  '带空格 参数',
]

function createDirectConfig(
  workingDirectory: DirectGameLaunchConfig['workingDirectory'],
): DirectGameLaunchConfig {
  return {
    version: 1,
    mode: 'direct',
    extraArgs: [...EXTRA_ARGS],
    workingDirectory,
  }
}

function createGameJson(): Record<string, unknown> {
  return {
    id: RESOURCE_ID,
    resourceType: 'game',
    name: RESOURCE_NAME,
    resourcePath: CANONICAL_RESOURCE_PATH,
    storageBinding: {
      version: 1,
      stableId: 'volser:1234-ABCD',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'games/sample/game.exe',
      entryKind: 'file',
      originalDriveLetter: 'C:',
      volumeLabelHint: 'Owned fixture volume',
      createdAt: '2026-02-03T04:05:06.000Z',
      updatedAt: '2026-05-06T07:08:09.000Z',
    },
    playCount: INITIAL_PLAY_COUNT,
    playTime: INITIAL_PLAY_TIME,
    visitedSessions: [...INITIAL_VISITED_SESSIONS],
  }
}

type GameLaunchInput =
  | { kind: 'omitted' }
  | { kind: 'null' }
  | { kind: 'value'; value: GameLaunchConfig }

function createGame(input: GameLaunchInput = { kind: 'omitted' }): Game {
  const json = createGameJson()
  if (input.kind === 'null') json.launchConfig = null
  if (input.kind === 'value') json.launchConfig = input.value
  return Game.fromJSON(json)
}

function snapshotGame(game: Game) {
  return {
    id: game.id.value,
    resourcePath: game.resourcePath.value,
    storageBinding: JSON.stringify(game.storageBinding.value),
    launchConfig: JSON.stringify(game.launchConfig.value),
    playCount: game.playCount.value,
    playTime: game.playTime.value,
    visitedSessions: JSON.stringify(game.visitedSessions.value),
  }
}

function installElectronApi(
  launchGame: (...args: unknown[]) => Promise<LaunchResult>,
  launchGameSession?: LaunchGameSession,
): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: { launchGame, ...(launchGameSession ? { launchGameSession } : {}) },
  })

  return () => {
    if (previousDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  }
}

function createHandlerHarness(launchGameSession?: LaunchGameSession) {
  const launchGame = vi.fn(async (..._args: unknown[]): Promise<LaunchResult> => ({
    success: true,
    pid: HANDLER_PID,
    windowTitles: ['Owned public-handler window'],
  }))
  const restoreElectronApi = installElectronApi(launchGame, launchGameSession)
  const updateResource = vi.fn<ActionHandlerContext['updateResource']>(async () => undefined)
  const addRunningResource = vi.fn<NonNullable<ActionHandlerContext['addRunningResource']>>(() => undefined)
  const saveInitialPlayTime = vi.fn<NonNullable<ActionHandlerContext['saveInitialPlayTime']>>(() => undefined)
  const closeDetail = vi.fn<NonNullable<ActionHandlerContext['closeDetail']>>(() => undefined)
  const context: ActionHandlerContext = {
    isElectronEnvironment: true,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
  }
  const loadSettings = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    game: { localeEmulatorPath: 'C:\\owned\\tools\\LEProc.exe' },
  })
  const loadGameLaunchToolsResult = vi.spyOn(saveManager, 'loadGameLaunchToolsResult').mockResolvedValue({
    ok: true,
    value: null,
  })
  const gameLaunchConfigRead = vi.spyOn(Game.prototype, 'getLaunchConfigResult')
  const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
  const launchTimestamp = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(FIXED_LAUNCH_TIME)

  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    launchTimestamp.mockRestore()
    toast.mockRestore()
    gameLaunchConfigRead.mockRestore()
    loadGameLaunchToolsResult.mockRestore()
    loadSettings.mockRestore()
    restoreElectronApi()
  }

  return {
    launchGame,
    context,
    updateResource,
    addRunningResource,
    saveInitialPlayTime,
    closeDetail,
    loadSettings,
    loadGameLaunchToolsResult,
    gameLaunchConfigRead,
    toast,
    restore,
  }
}

function summarizeHandler(
  harness: ReturnType<typeof createHandlerHarness>,
  result: unknown,
  game: Game | Software,
) {
  return {
    result,
    launchCalls: harness.launchGame.mock.calls,
    gameLaunchConfigReads: harness.gameLaunchConfigRead.mock.calls.length,
    gameLaunchToolsReads: harness.loadGameLaunchToolsResult.mock.calls.length,
    settingsReads: harness.loadSettings.mock.calls.length,
    resourceUpdates: harness.updateResource.mock.calls.length,
    runningRegistrations: harness.addRunningResource.mock.calls.length,
    initialPlayTimeSaves: harness.saveInitialPlayTime.mock.calls.length,
    detailCloses: harness.closeDetail.mock.calls.length,
    successNotifications: harness.toast.mock.calls.filter(([kind]) => kind === 'success').length,
    modelAfter: game instanceof Game ? snapshotGame(game) : {
      id: game.id.value,
      resourcePath: game.resourcePath.value,
      playCount: game.playCount.value,
      playTime: game.playTime.value,
      visitedSessions: JSON.stringify(game.visitedSessions.value),
    },
  }
}

class OwnedTimerClock {
  private elapsedMs = 0
  private nextId = 1
  private readonly timers = new Map<number, TimerRecord>()

  now(): number {
    return FIXED_START_TIME + this.elapsedMs
  }

  readonly setTimeout = (callback: () => void, delay = 0): number => {
    if (typeof callback !== 'function') {
      throw new Error('Owned timer requires a callback')
    }
    const normalizedDelay = Number.isFinite(delay) ? Math.max(0, delay) : 0
    const id = this.nextId++
    this.timers.set(id, { dueAt: this.elapsedMs + normalizedDelay, callback })
    return id
  }

  readonly clearTimeout = (handle: unknown): void => {
    if (typeof handle === 'number') this.timers.delete(handle)
  }

  runNext(): boolean {
    let next: { id: number; timer: TimerRecord } | undefined
    for (const [id, timer] of this.timers) {
      if (!next || timer.dueAt < next.timer.dueAt || (timer.dueAt === next.timer.dueAt && id < next.id)) {
        next = { id, timer }
      }
    }
    if (!next) return false
    this.elapsedMs = Math.max(this.elapsedMs, next.timer.dueAt)
    this.timers.delete(next.id)
    next.timer.callback()
    return true
  }

  drainBounded(maxCallbacks = 32): void {
    let executed = 0
    while (this.timers.size > 0) {
      if (executed >= maxCallbacks) {
        this.clearAll()
        throw new Error('Owned timer cleanup exceeded its callback bound')
      }
      executed += 1
      this.runNext()
    }
  }

  clearAll(): void {
    this.timers.clear()
  }
}

class OwnedChildProcess extends EventEmitter {
  constructor(readonly pid: number | undefined) {
    super()
  }

  unref(): this {
    return this
  }
}

type GameProcessService = {
  getGameProcessesCount: () => number
  registerIpcHandlers: (ipcMain: object, getMainWindow: () => unknown) => void
}

type BackendFixture = {
  child: OwnedChildProcess
  spawnCalls: SpawnCall[]
  shellCalls: () => number
  sentMessages: SentMessage[]
  titleLookups: unknown[]
  timers: OwnedTimerClock
  start: (channel: string, ...args: unknown[]) => Promise<unknown>
  isHandlerSettled: () => boolean
  getGameProcessesCount: () => number
  cleanup: () => Promise<void>
}

function blockedModule(label: string): object {
  return new Proxy({}, {
    get(_target, property) {
      if (typeof property === 'symbol') return undefined
      return () => {
        throw new Error('Blocked fixture dependency call: ' + label + '.' + String(property))
      }
    },
  })
}

function createBackendFixture(): BackendFixture {
  const timers = new OwnedTimerClock()
  const child = new OwnedChildProcess(BACKEND_PID)
  const spawnCalls: SpawnCall[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: unknown[] = []
  const handlers = new Map<string, RegisteredHandler>()
  let randomUUIDSequence = 0
  const virtualPaths = new Set([
    CANONICAL_RESOURCE_PATH,
    RESOURCE_DIRECTORY,
    CUSTOM_WORKING_DIRECTORY,
  ])
  let handlerPromise: Promise<unknown> | undefined
  let handlerSettled = false
  let shellCallCount = 0

  const fileSystemMock = new Proxy({
    existsSync(candidate: unknown): boolean {
      if (typeof candidate !== 'string' || !virtualPaths.has(candidate)) {
        throw new Error('Unexpected virtual fs.existsSync path: ' + String(candidate))
      }
      return true
    },
  }, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'symbol') return undefined
      return () => {
        throw new Error('Blocked fixture filesystem operation: ' + String(property))
      }
    },
  })

  const windowsUtilsMock = new Proxy({
    async getAllWindowTitlesByPID(pid: unknown): Promise<string[]> {
      titleLookups.push(pid)
      return [GAME_WINDOW_TITLE]
    },
  }, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'symbol') return undefined
      return () => {
        throw new Error('Blocked fixture windows-utils operation: ' + String(property))
      }
    },
  })

  const childProcessMock = {
    spawn(command: unknown, args: unknown, options: SpawnOptions): OwnedChildProcess {
      const argsSnapshot = Array.isArray(args) ? [...args] : args
      const envSnapshot = options.env ? { ...options.env } : undefined
      spawnCalls.push({
        command,
        args: argsSnapshot,
        options: {
          ...options,
          ...(envSnapshot ? { env: envSnapshot } : {}),
        },
      })
      return child
    },
    exec(): never {
      shellCallCount += 1
      throw new Error('Shell execution is blocked in this fixture')
    },
  }

  const fixtureRequire = (specifier: string): unknown => {
    switch (specifier) {
      case 'child_process':
        return childProcessMock
      case '../utils/ipc-gate':
        return {
          secureHandle(_ipcMain: unknown, channel: string, handler: RegisteredHandler): void {
            if (handlers.has(channel)) {
              throw new Error('Duplicate fixture handler registration: ' + channel)
            }
            handlers.set(channel, handler)
          },
        }
      case 'fs':
        return fileSystemMock
      case 'path':
        return win32
      case 'crypto':
        return {
          randomUUID: () => {
            randomUUIDSequence += 1
            return `00000000-0000-4000-8000-${String(randomUUIDSequence).padStart(12, '0')}`
          },
        }
      case 'electron':
        return {
          app: {
            isPackaged: false,
            getAppPath: () => 'C:\\owned\\application',
          },
        }
      case '../utils/windows-utils':
        return windowsUtilsMock
      case '../utils/file-utils':
        return blockedModule('file-utils')
      case '../utils/round23-smoke-external-adapter':
        return {
          createRound23SmokeExternalAdapter: () => ({ requested: false }),
        }
      default:
        throw new Error('Blocked unknown production require: ' + specifier)
    }
  }

  const moduleObject = { exports: {} as Record<string, unknown> }
  class FixtureDate extends Date {
    constructor(value?: string | number) {
      super(value === undefined ? timers.now() : value)
    }

    static now(): number {
      return timers.now()
    }
  }

  runInNewContext(SERVICE_SOURCE, {
    module: moduleObject,
    exports: moduleObject.exports,
    require: fixtureRequire,
    __dirname: dirname(SERVICE_PATH),
    process: {
      env: { ...FIXTURE_ENV },
      cwd: () => 'C:\\owned\\project',
      execPath: 'C:\\owned\\application\\GreenResourcesManager.exe',
    },
    console: {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    Date: FixtureDate,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  }, {
    filename: SERVICE_PATH,
    timeout: 1000,
  })

  const service = moduleObject.exports as unknown as GameProcessService
  const getMainWindow = () => ({
    isDestroyed: () => false,
    webContents: {
      send(channel: string, payload: unknown): void {
        sentMessages.push({ channel, payload })
      },
    },
  })
  service.registerIpcHandlers({}, getMainWindow)

  const start = (channel: string, ...args: unknown[]): Promise<unknown> => {
    if (handlerPromise) throw new Error('A backend fixture can invoke only one registered handler')
    const handler = handlers.get(channel)
    if (!handler) throw new Error('The real registration did not capture ' + channel)
    handlerPromise = Promise.resolve(handler({}, ...args)).then(
      value => {
        handlerSettled = true
        return value
      },
      error => {
        handlerSettled = true
        throw error
      },
    )
    return handlerPromise
  }

  const cleanup = async (): Promise<void> => {
    try {
      for (let pass = 0; pass < 12 && handlerPromise && !handlerSettled; pass += 1) {
        timers.drainBounded()
        await Promise.resolve()
        await Promise.resolve()
      }
      if (handlerPromise && handlerSettled) {
        await handlerPromise.catch(() => undefined)
      }
      if (child.listenerCount('exit') > 0) child.emit('exit', 0, null)
    } finally {
      timers.clearAll()
      child.removeAllListeners()
    }
  }

  return {
    child,
    spawnCalls,
    shellCalls: () => shellCallCount,
    sentMessages,
    titleLookups,
    timers,
    start,
    isHandlerSettled: () => handlerSettled,
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

async function finishLaunch(
  fixture: BackendFixture,
  launchPromise: Promise<unknown>,
): Promise<unknown> {
  for (let pass = 0; pass < 12 && !fixture.isHandlerSettled(); pass += 1) {
    fixture.timers.runNext()
    await Promise.resolve()
    await Promise.resolve()
  }
  if (!fixture.isHandlerSettled()) {
    throw new Error('Registered launch callback did not settle after bounded owned timers')
  }
  return await launchPromise
}

function endedMessages(fixture: BackendFixture): SentMessage[] {
  return fixture.sentMessages.filter(message => message.channel === 'game-process-ended')
}

function expectedBackendSuccess(
  args: string[],
  workingDirectory: string,
) {
  return {
    result: {
      success: true,
      pid: BACKEND_PID,
      windowTitles: [GAME_WINDOW_TITLE],
    },
    spawnCalls: [{
      command: CANONICAL_RESOURCE_PATH,
      args,
      options: {
        detached: true,
        stdio: 'ignore',
        cwd: workingDirectory,
        env: FIXTURE_ENV,
      },
    }],
    shellCalls: 0,
    processCount: 1,
    titleLookups: [BACKEND_PID],
    endedMessages: [],
  }
}

async function observeLegacyGame(kind: 'omitted' | 'null') {
  const handlerHarness = createHandlerHarness()
  let backendFixture: BackendFixture | undefined
  try {
    const game = createGame(kind === 'omitted' ? { kind: 'omitted' } : { kind: 'null' })
    const handlerResult = await launchExecutableHandler(game, handlerHarness.context, RESOLVED_RESOURCE_PATH)

    backendFixture = createBackendFixture()
    const launchPromise = backendFixture.start('launch-game', CANONICAL_RESOURCE_PATH, RESOURCE_NAME)
    backendFixture.child.emit('spawn')
    const backendResult = await finishLaunch(backendFixture, launchPromise)

    return {
      handler: summarizeHandler(handlerHarness, handlerResult, game),
      backend: {
        result: backendResult,
        spawnCalls: backendFixture.spawnCalls,
        shellCalls: backendFixture.shellCalls(),
        processCount: backendFixture.getGameProcessesCount(),
        titleLookups: backendFixture.titleLookups,
        endedMessages: endedMessages(backendFixture),
      },
    }
  } finally {
    if (backendFixture) await backendFixture.cleanup()
    handlerHarness.restore()
  }
}

describe('direct game launch configuration reaches the owned process boundary', () => {
  it('forwards the hydrated V1 direct configuration through the public Game handler', async () => {
    const config = createDirectConfig({ mode: 'resource' })
    const rawGame = createGameJson()
    rawGame.launchConfig = config
    const rawBefore = JSON.stringify(rawGame)
    const game = Game.fromJSON(rawGame)
    const stateBefore = snapshotGame(game)
    const harness = createHandlerHarness()

    try {
      const result = await launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH)
      expect({
        ...summarizeHandler(harness, result, game),
        rawInputAfter: JSON.stringify(rawGame),
      }).toEqual({
        result: { ok: true, action: 'open' },
        launchCalls: [[RESOLVED_RESOURCE_PATH, RESOURCE_NAME, config]],
        gameLaunchConfigReads: 1,
        gameLaunchToolsReads: 0,
        settingsReads: 0,
        resourceUpdates: 1,
        runningRegistrations: 1,
        initialPlayTimeSaves: 1,
        detailCloses: 1,
        successNotifications: 1,
        modelAfter: stateBefore,
        rawInputAfter: rawBefore,
      })
    } finally {
      harness.restore()
    }
  })

  it('routes a saved locale configuration through the legacy locale session and preserves its failure semantics', async () => {
    const config: GameLaunchConfig = {
      version: 1,
      mode: 'locale',
      extraArgs: [...EXTRA_ARGS],
      workingDirectory: { mode: 'custom', path: CUSTOM_WORKING_DIRECTORY },
    }
    const game = createGame({ kind: 'value', value: config })
    const stateBefore = snapshotGame(game)
    const launchGameSession = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
      success: false,
      error: 'LOCALE_START_DENIED',
    }))
    const harness = createHandlerHarness(launchGameSession)
    harness.context.gameSessionResourceRef = { resourceType: 'games', resourceId: RESOURCE_ID }
    harness.context.registerGameSession = vi.fn(() => true)
    harness.context.syncGameSession = vi.fn(async () => true)

    try {
      const result = await launchExecutableHandler(game, harness.context, RESOLVED_RESOURCE_PATH)

      expect({
        result,
        legacyLocaleCalls: launchGameSession.mock.calls,
        normalLaunchCalls: harness.launchGame.mock.calls,
        gameLaunchConfigReads: harness.gameLaunchConfigRead.mock.calls.length,
        settingsReads: harness.loadSettings.mock.calls.length,
        gameLaunchToolsReads: harness.loadGameLaunchToolsResult.mock.calls.length,
        resourceUpdates: harness.updateResource.mock.calls.length,
        runningRegistrations: harness.addRunningResource.mock.calls.length,
        initialPlayTimeSaves: harness.saveInitialPlayTime.mock.calls.length,
        detailCloses: harness.closeDetail.mock.calls.length,
        errorNotifications: harness.toast.mock.calls.filter(([kind]) => kind === 'error').length,
        successNotifications: harness.toast.mock.calls.filter(([kind]) => kind === 'success').length,
        modelAfter: snapshotGame(game),
      }).toEqual({
        result: { ok: false, code: 'LAUNCH_FAILED' },
        legacyLocaleCalls: [[{
          resourceRef: { resourceType: 'games', resourceId: RESOURCE_ID },
          executablePath: RESOLVED_RESOURCE_PATH,
          launchRoute: 'legacy-locale',
          localeEmulatorPath: 'C:\\owned\\tools\\LEProc.exe',
          gameName: RESOURCE_NAME,
        }]],
        normalLaunchCalls: [],
        gameLaunchConfigReads: 2,
        settingsReads: 1,
        gameLaunchToolsReads: 0,
        resourceUpdates: 0,
        runningRegistrations: 0,
        initialPlayTimeSaves: 0,
        detailCloses: 0,
        errorNotifications: 1,
        successNotifications: 0,
        modelAfter: stateBefore,
      })
    } finally {
      harness.restore()
    }
  })

  it('spawns the literal V1 argument array with the resource directory through the registered callback', async () => {
    const fixture = createBackendFixture()
    try {
      const config = createDirectConfig({ mode: 'resource' })
      const launchPromise = fixture.start('launch-game', CANONICAL_RESOURCE_PATH, RESOURCE_NAME, config)
      fixture.child.emit('spawn')
      const result = await finishLaunch(fixture, launchPromise)
      expect({
        result,
        spawnCalls: fixture.spawnCalls,
        shellCalls: fixture.shellCalls(),
        processCount: fixture.getGameProcessesCount(),
        titleLookups: fixture.titleLookups,
        endedMessages: endedMessages(fixture),
      }).toEqual(expectedBackendSuccess([...EXTRA_ARGS], RESOURCE_DIRECTORY))
    } finally {
      await fixture.cleanup()
    }
  })

  it('uses a custom working directory without changing the executable or literal arguments', async () => {
    const fixture = createBackendFixture()
    try {
      const config = createDirectConfig({ mode: 'custom', path: CUSTOM_WORKING_DIRECTORY })
      const launchPromise = fixture.start('launch-game', CANONICAL_RESOURCE_PATH, RESOURCE_NAME, config)
      fixture.child.emit('spawn')
      const result = await finishLaunch(fixture, launchPromise)
      expect({
        result,
        spawnCalls: fixture.spawnCalls,
        shellCalls: fixture.shellCalls(),
        processCount: fixture.getGameProcessesCount(),
        titleLookups: fixture.titleLookups,
        endedMessages: endedMessages(fixture),
      }).toEqual(expectedBackendSuccess([...EXTRA_ARGS], CUSTOM_WORKING_DIRECTORY))
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps omitted and explicit-null Game configuration on the legacy two-argument path', async () => {
    const omitted = await observeLegacyGame('omitted')
    const explicitNull = await observeLegacyGame('null')
    const expected = {
      handler: {
        result: { ok: true, action: 'open' },
        launchCalls: [[RESOLVED_RESOURCE_PATH, RESOURCE_NAME]],
        gameLaunchConfigReads: 1,
        gameLaunchToolsReads: 0,
        settingsReads: 0,
        resourceUpdates: 1,
        runningRegistrations: 1,
        initialPlayTimeSaves: 1,
        detailCloses: 1,
        successNotifications: 1,
        modelAfter: snapshotGame(createGame()),
      },
      backend: expectedBackendSuccess([], RESOURCE_DIRECTORY),
    }

    expect({ omitted, explicitNull }).toEqual({ omitted: expected, explicitNull: expected })
  })

  it('keeps Software on the ordinary two-argument path without reading Game launch settings', async () => {
    const harness = createHandlerHarness()
    const software = Software.fromJSON({
      id: RESOURCE_ID,
      resourceType: 'software',
      name: RESOURCE_NAME,
      resourcePath: CANONICAL_RESOURCE_PATH,
      playCount: INITIAL_PLAY_COUNT,
      playTime: INITIAL_PLAY_TIME,
      visitedSessions: [...INITIAL_VISITED_SESSIONS],
    })

    try {
      const result = await launchExecutableHandler(software, harness.context, RESOLVED_RESOURCE_PATH)
      expect(summarizeHandler(harness, result, software)).toEqual({
        result: { ok: true, action: 'open' },
        launchCalls: [[RESOLVED_RESOURCE_PATH, RESOURCE_NAME]],
        gameLaunchConfigReads: 0,
        gameLaunchToolsReads: 0,
        settingsReads: 0,
        resourceUpdates: 1,
        runningRegistrations: 1,
        initialPlayTimeSaves: 1,
        detailCloses: 1,
        successNotifications: 1,
        modelAfter: {
          id: RESOURCE_ID,
          resourcePath: CANONICAL_RESOURCE_PATH,
          playCount: INITIAL_PLAY_COUNT,
          playTime: INITIAL_PLAY_TIME,
          visitedSessions: JSON.stringify(INITIAL_VISITED_SESSIONS),
        },
      })
    } finally {
      harness.restore()
    }
  })
})
