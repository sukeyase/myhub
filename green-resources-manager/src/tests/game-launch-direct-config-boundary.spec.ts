import { EventEmitter } from 'node:events'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { Game } from '../configs/resources/game.ts'
import type { DirectGameLaunchConfig, GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import {
  launchExecutableHandler,
  type ActionHandlerContext,
} from '../utils/ResourceActionHandlers.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'

type InvokeCall = [string, ...unknown[]]
type RegisteredHandler = (event: unknown, ...args: unknown[]) => unknown
type ControlledElectronApi = Record<string, (...args: unknown[]) => unknown> & {
  launchGame: (...args: unknown[]) => Promise<unknown>
}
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
type TimerRecord = { dueAt: number; callback: () => void }

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const PRELOAD_PATH = resolve(process.cwd(), 'electron', 'preload.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const PRELOAD_SOURCE = readFileSync(PRELOAD_PATH, 'utf8')
const RESOURCE_ID = 'owned-direct-config-boundary'
const RESOURCE_NAME = 'Owned boundary game'
const CANONICAL_PATH = 'C:\\owned\\games\\boundary\\game.exe'
const RESOLVED_PATH = 'R:\\Owned Mount\\游戏\\boundary\\game.exe'
const RESOURCE_CWD = 'C:\\owned\\games\\boundary'
const CUSTOM_CWD = 'C:\\owned\\存档 工作区\\数据'
const BACKEND_PID = 4312
const HANDLER_PID = 901
const WINDOW_TITLE = 'Owned boundary window'
const FIXED_TIME = Date.UTC(2026, 9, 7, 0, 0, 0)
const FIXED_LAUNCH_TIME = '2026-10-07T00:00:00.000Z'
const FIXTURE_ENV = { GRM_DIRECT_CONFIG_BOUNDARY_FIXTURE: 'owned' }
const LITERAL_ARGS = ['', ' ', '"two words"', '$HOME', '$(fixture only)', '&&', '--equals=a=b', '带空格 参数']

function directConfig(
  workingDirectory: DirectGameLaunchConfig['workingDirectory'] = { mode: 'resource' },
): DirectGameLaunchConfig {
  return {
    version: 1,
    mode: 'direct',
    extraArgs: [...LITERAL_ARGS],
    workingDirectory,
  }
}

function createGame(input: GameLaunchConfig | null | undefined): Game {
  const json: Record<string, unknown> = {
    id: RESOURCE_ID,
    resourceType: 'game',
    name: RESOURCE_NAME,
    resourcePath: CANONICAL_PATH,
    storageBinding: {
      version: 1,
      stableId: 'volser:9876-ABCD',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'games/boundary/game.exe',
      entryKind: 'file',
      originalDriveLetter: 'C:',
      volumeLabelHint: 'Owned boundary volume',
      createdAt: '2026-02-03T04:05:06.000Z',
      updatedAt: '2026-05-06T07:08:09.000Z',
    },
    playCount: 2,
    playTime: 11,
    visitedSessions: ['2026-05-06T07:08:09.000Z'],
  }
  if (input !== undefined) json.launchConfig = input
  return Game.fromJSON(json)
}

function loadControlledPreload() {
  const calls: InvokeCall[] = []
  let exposedApi: ControlledElectronApi | undefined
  const ipcRenderer = {
    invoke(channel: string, ...args: unknown[]) {
      calls.push([channel, ...args])
      return Promise.resolve({
        success: true,
        pid: HANDLER_PID,
        windowTitles: [WINDOW_TITLE],
      })
    },
    on() {},
    removeListener() {},
  }
  const contextBridge = {
    exposeInMainWorld(name: string, api: Record<string, (...args: unknown[]) => unknown>) {
      if (name !== 'electronAPI' || exposedApi) throw new Error('Unexpected preload exposure')
      exposedApi = api as ControlledElectronApi
    },
  }
  runInNewContext(PRELOAD_SOURCE, {
    require(specifier: string) {
      if (specifier !== 'electron') throw new Error('Blocked preload dependency: ' + specifier)
      return { contextBridge, ipcRenderer }
    },
    process: { env: {} },
    window: { addEventListener() {} },
    console: { log() {} },
  }, { filename: PRELOAD_PATH, timeout: 1000 })

  if (!exposedApi) throw new Error('The actual preload source did not expose electronAPI')
  return { api: exposedApi, calls }
}

function installElectronApi(api: Record<string, (...args: unknown[]) => unknown>): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })
  return () => {
    if (previousDescriptor) Object.defineProperty(window, 'electronAPI', previousDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

function createHandlerHarness(launchGame: (...args: unknown[]) => Promise<unknown>) {
  const restoreElectronApi = installElectronApi({ launchGame })
  const effects = {
    updates: 0,
    registrations: 0,
    initialSaves: 0,
    closes: 0,
  }
  const configRead = vi.spyOn(Game.prototype, 'getLaunchConfigResult')
  const settingsRead = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    game: { localeEmulatorPath: 'C:\\owned\\tools\\LEProc.exe' },
  })
  const toolsRead = vi.spyOn(saveManager, 'loadGameLaunchToolsResult').mockResolvedValue({
    ok: true,
    value: null,
  })
  const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
  const timestamp = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(FIXED_LAUNCH_TIME)
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    timestamp.mockRestore()
    toast.mockRestore()
    toolsRead.mockRestore()
    settingsRead.mockRestore()
    configRead.mockRestore()
    restoreElectronApi()
  }
  return { effects, configRead, settingsRead, toolsRead, toast, restore }
}

class OwnedTimerClock {
  private elapsedMs = 0
  private nextId = 1
  private readonly timers = new Map<number, TimerRecord>()

  now(): number {
    return FIXED_TIME + this.elapsedMs
  }

  readonly setTimeout = (callback: () => void, delay = 0): number => {
    const id = this.nextId++
    this.timers.set(id, { dueAt: this.elapsedMs + Math.max(0, Number(delay) || 0), callback })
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

  clearAll(): void {
    this.timers.clear()
  }
}

class OwnedChildProcess extends EventEmitter {
  readonly pid = BACKEND_PID
  unref(): this { return this }
}

type ServiceApi = {
  getGameProcessesCount: () => number
  registerIpcHandlers: (ipcMain: object, getMainWindow: () => unknown) => void
}
type BackendFixture = {
  child: OwnedChildProcess
  calls: SpawnCall[]
  ipcCalls: Map<string, RegisteredHandler>
  ipcRegistrationCount: number
  execCalls: number
  existsCalls: string[]
  settingsReads: number
  blockedCalls: string[]
  messages: Array<{ channel: string; payload: unknown }>
  titleLookups: unknown[]
  clock: OwnedTimerClock
  start: (executablePath: string, config?: unknown) => Promise<unknown>
  finish: (promise: Promise<unknown>) => Promise<unknown>
  isSettled: () => boolean
  getGameProcessesCount: () => number
  cleanup: () => void
}

function createBackendFixture(): BackendFixture {
  const clock = new OwnedTimerClock()
  const child = new OwnedChildProcess()
  const calls: SpawnCall[] = []
  const ipcCalls = new Map<string, RegisteredHandler>()
  const existsCalls: string[] = []
  const messages: Array<{ channel: string; payload: unknown }> = []
  const titleLookups: unknown[] = []
  const blockedCalls: string[] = []
  let ipcRegistrationCount = 0
  let execCalls = 0
  let settingsReads = 0
  let handlerPromise: Promise<unknown> | undefined
  let settled = false
  const virtualFiles = new Set([
    CANONICAL_PATH,
    CANONICAL_PATH.replace(/\.exe$/i, '.lnk'),
    CANONICAL_PATH.replace(/\.exe$/i, '.swf'),
    CANONICAL_PATH.replace(/\.exe$/i, '.bat'),
    CANONICAL_PATH.replace(/\.exe$/i, '.zip'),
  ])
  const fileSystem = new Proxy({
    existsSync(candidate: unknown): boolean {
      if (typeof candidate !== 'string' || !virtualFiles.has(candidate)) {
        blockedCalls.push('fs.existsSync')
        throw new Error('Blocked unowned filesystem path')
      }
      existsCalls.push(candidate)
      return true
    },
  }, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'symbol') return undefined
      return () => {
        blockedCalls.push('fs.' + String(property))
        throw new Error('Blocked filesystem operation: ' + String(property))
      }
    },
  })
  const windowsUtils = new Proxy({
    async getAllWindowTitlesByPID(pid: unknown): Promise<string[]> {
      titleLookups.push(pid)
      return [WINDOW_TITLE]
    },
  }, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'symbol') return undefined
      return () => {
        blockedCalls.push('windows-utils.' + String(property))
        throw new Error('Blocked windows-utils operation: ' + String(property))
      }
    },
  })
  const childProcess = {
    spawn(command: unknown, args: unknown, options: SpawnOptions): OwnedChildProcess {
      calls.push({
        command,
        args: Array.isArray(args) ? [...args] : args,
        options: { ...options, env: options.env ? { ...options.env } : undefined },
      })
      return child
    },
    exec(): never {
      execCalls += 1
      throw new Error('Shell execution is blocked in this fixture')
    },
  }
  const fileUtils = new Proxy({}, {
    get(_target, property) {
      if (property === 'readJsonFile') {
        return async () => {
          settingsReads += 1
          return { success: false }
        }
      }
      if (typeof property === 'symbol') return undefined
      return () => {
        blockedCalls.push('file-utils.' + String(property))
        throw new Error('Blocked file-utils operation: ' + String(property))
      }
    },
  })
  const fixtureRequire = (specifier: string): unknown => {
    switch (specifier) {
      case 'crypto': return { randomUUID: nodeRandomUUID }
      case 'child_process': return childProcess
      case '../utils/ipc-gate':
        return {
          secureHandle(_ipcMain: unknown, channel: string, callback: RegisteredHandler) {
            ipcRegistrationCount += 1
            if (ipcCalls.has(channel)) throw new Error('Duplicate IPC registration')
            ipcCalls.set(channel, callback)
          },
        }
      case 'fs': return fileSystem
      case 'path': return win32
      case 'electron': return { app: { isPackaged: false, getAppPath: () => 'C:\\owned\\application' } }
      case '../utils/windows-utils': return windowsUtils
      case '../utils/file-utils': return fileUtils
      case '../utils/round23-smoke-external-adapter': return {
        createRound23SmokeExternalAdapter: () => ({ requested: false }),
      }
      default:
        blockedCalls.push('require.' + specifier)
        throw new Error('Blocked production dependency: ' + specifier)
    }
  }
  class FixtureDate extends Date {
    constructor(value?: string | number) {
      super(value === undefined ? clock.now() : value)
    }
    static now(): number { return clock.now() }
  }
  const moduleObject = { exports: {} as Record<string, unknown> }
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
    console: { log() {}, warn() {}, error() {} },
    Date: FixtureDate,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  }, { filename: SERVICE_PATH, timeout: 1000 })

  const service = moduleObject.exports as unknown as ServiceApi
  const mainWindow = () => ({
    isDestroyed: () => false,
    webContents: {
      send(channel: string, payload: unknown) { messages.push({ channel, payload }) },
    },
  })
  service.registerIpcHandlers({}, mainWindow)
  const start = (executablePath: string, config?: unknown): Promise<unknown> => {
    if (handlerPromise) throw new Error('Fixture permits one launch invocation')
    const callback = ipcCalls.get('launch-game')
    if (!callback) throw new Error('The actual CJS service did not register launch-game')
    const args = config === undefined ? [executablePath, RESOURCE_NAME] : [executablePath, RESOURCE_NAME, config]
    handlerPromise = Promise.resolve(callback({}, ...args)).then(
      result => { settled = true; return result },
      error => { settled = true; throw error },
    )
    return handlerPromise
  }
  const finish = async (promise: Promise<unknown>): Promise<unknown> => {
    for (let pass = 0; pass < 16 && !settled; pass += 1) {
      clock.runNext()
      await Promise.resolve()
      await Promise.resolve()
    }
    if (!settled) throw new Error('Actual launch callback did not settle within owned timer bound')
    return promise
  }
  const cleanup = () => {
    clock.clearAll()
    if (child.listenerCount('exit') > 0) child.emit('exit', 0, null)
    child.removeAllListeners()
  }

  return {
    child,
    calls,
    ipcCalls,
    get ipcRegistrationCount() { return ipcRegistrationCount },
    get execCalls() { return execCalls },
    existsCalls,
    get settingsReads() { return settingsReads },
    blockedCalls,
    messages,
    titleLookups,
    clock,
    start,
    finish,
    isSettled: () => settled,
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

function ownDirectConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    mode: 'direct',
    extraArgs: [...LITERAL_ARGS],
    workingDirectory: { mode: 'resource' },
    ...overrides,
  }
}

describe('direct game launch configuration trust boundaries', () => {
  it('passes one validated direct config from the public Game handler through the actual preload source', async () => {
    const preload = loadControlledPreload()
    const config = directConfig()
    const raw = {
      id: RESOURCE_ID,
      resourceType: 'game',
      name: RESOURCE_NAME,
      resourcePath: CANONICAL_PATH,
      storageBinding: {
        version: 1,
        stableId: 'volser:9876-ABCD',
        identitySource: 'volume-serial',
        identityReliable: true,
        relativePath: 'games/boundary/game.exe',
        entryKind: 'file',
        originalDriveLetter: 'C:',
        volumeLabelHint: 'Owned boundary volume',
        createdAt: '2026-02-03T04:05:06.000Z',
        updatedAt: '2026-05-06T07:08:09.000Z',
      },
      playCount: 2,
      playTime: 11,
      visitedSessions: ['2026-05-06T07:08:09.000Z'],
      launchConfig: config,
    }
    const rawBefore = JSON.stringify(raw)
    const game = Game.fromJSON(raw)
    const modelConfigBefore = JSON.stringify(game.launchConfig.value)
    const harness = createHandlerHarness((...args) => preload.api.launchGame(...args))
    try {
      const result = await launchExecutableHandler(game, {
        isElectronEnvironment: true,
        updateResource: async () => { harness.effects.updates += 1 },
        addRunningResource: () => { harness.effects.registrations += 1 },
        saveInitialPlayTime: () => { harness.effects.initialSaves += 1 },
        closeDetail: () => { harness.effects.closes += 1 },
      }, RESOLVED_PATH)
      expect(result).toEqual({ ok: true, action: 'open' })
      expect(preload.calls).toEqual([['launch-game', RESOLVED_PATH, RESOURCE_NAME, config]])
      expect(harness.configRead).toHaveBeenCalledTimes(1)
      expect(harness.settingsRead).not.toHaveBeenCalled()
      expect(harness.toolsRead).not.toHaveBeenCalled()
      expect(harness.effects).toEqual({ updates: 1, registrations: 1, initialSaves: 1, closes: 1 })
      expect(game.resourcePath.value).toBe(CANONICAL_PATH)
      expect(game.storageBinding.value?.stableId).toBe('volser:9876-ABCD')
      expect(JSON.stringify(game.launchConfig.value)).toBe(modelConfigBefore)
      expect(JSON.stringify(raw)).toBe(rawBefore)
    } finally {
      harness.restore()
    }
  })

  it('keeps omitted and null configuration on the exact legacy two-argument preload call', async () => {
    const preload = loadControlledPreload()
    await preload.api.launchGame(CANONICAL_PATH, RESOURCE_NAME)
    await preload.api.launchGame(CANONICAL_PATH, RESOURCE_NAME, null)
    expect(preload.calls).toEqual([
      ['launch-game', CANONICAL_PATH, RESOURCE_NAME],
      ['launch-game', CANONICAL_PATH, RESOURCE_NAME],
    ])
  })

  it('keeps absent and null configuration on the ordinary backend argv and resource cwd', async () => {
    for (const config of [undefined, null]) {
      const fixture = createBackendFixture()
      try {
        const promise = fixture.start(CANONICAL_PATH, config)
        fixture.child.emit('spawn')
        const result = await fixture.finish(promise)
        expect(result).toEqual({
          success: true,
          pid: BACKEND_PID,
          windowTitles: [WINDOW_TITLE],
        })
        expect(fixture.calls).toEqual([{
          command: CANONICAL_PATH,
          args: [],
          options: {
            detached: true,
            stdio: 'ignore',
            cwd: RESOURCE_CWD,
            env: FIXTURE_ENV,
          },
        }])
        expect(fixture.execCalls).toBe(0)
        expect(fixture.existsCalls).toEqual([CANONICAL_PATH])
        expect(fixture.settingsReads).toBe(0)
        expect(fixture.blockedCalls).toEqual([])
        expect(fixture.getGameProcessesCount()).toBe(1)
        expect(fixture.messages).toEqual([])
      } finally {
        fixture.cleanup()
      }
    }
  })

  it('fails unsupported and invalid Game configs before launch, statistics, or registration', async () => {
    const cases: Array<{ config: GameLaunchConfig | null; expected: string }> = [
      { config: { version: 1, mode: 'tool', toolId: 'owned-tool', extraArgs: [], workingDirectory: { mode: 'resource' } }, expected: 'GAME_LAUNCH_ENTRY_REQUIRED' },
      { config: { version: 2, mode: 'direct', extraArgs: [], workingDirectory: { mode: 'resource' } } as unknown as GameLaunchConfig, expected: 'INVALID_GAME_LAUNCH_CONFIG' },
    ]
    for (const item of cases) {
      const launchGame = vi.fn(async () => ({ success: true, pid: HANDLER_PID }))
      const harness = createHandlerHarness(launchGame)
      const game = createGame(item.config)
      try {
        const result = await launchExecutableHandler(game, harnessContext(harness.effects), RESOLVED_PATH)
        expect(result).toEqual({ ok: false, code: item.expected })
        expect(launchGame).not.toHaveBeenCalled()
        expect(harness.configRead).toHaveBeenCalledTimes(1)
        expect(harness.settingsRead).not.toHaveBeenCalled()
        expect(harness.toolsRead).not.toHaveBeenCalled()
        expect(harness.effects).toEqual({ updates: 0, registrations: 0, initialSaves: 0, closes: 0 })
      } finally {
        harness.restore()
      }
    }
  })

  it('dispatches a saved locale config through the legacy locale API and reports its synthetic failure', async () => {
    const localeEmulatorPath = 'C:\\owned\\tools\\LEProc.exe'
    const failureMessage = 'Synthetic locale launch failure'
    const launchGameWithLocale = vi.fn(async () => ({ success: false, error: failureMessage }))
    const restoreElectronApi = installElectronApi({ launchGameWithLocale })
    const settingsRead = vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
      game: { localeEmulatorPath },
    })
    const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
    const effects = { updates: 0, registrations: 0, initialSaves: 0, closes: 0 }
    const game = createGame({
      version: 1,
      mode: 'locale',
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    })

    try {
      const result = await launchExecutableHandler(game, harnessContext(effects), RESOLVED_PATH)

      expect(result).toEqual({ ok: false, code: 'LAUNCH_FAILED' })
      expect(settingsRead).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledTimes(1)
      expect(launchGameWithLocale).toHaveBeenCalledWith(localeEmulatorPath, RESOLVED_PATH, RESOURCE_NAME)
      expect(toast).toHaveBeenCalledWith('error', '启动失败', failureMessage)
      expect(effects).toEqual({ updates: 0, registrations: 0, initialSaves: 0, closes: 0 })
    } finally {
      toast.mockRestore()
      settingsRead.mockRestore()
      restoreElectronApi()
    }
  })

  it('rejects malformed direct configs before any process, shell, settings, or process-map effects', async () => {
    let accessorReads = 0
    const accessorConfig = ownDirectConfig()
    Object.defineProperty(accessorConfig, 'extraArgs', {
      enumerable: true,
      configurable: true,
      get() { accessorReads += 1; return [] },
    })
    const sparseArgs = new Array(1)
    const malformed: Array<{ label: string; config: unknown; code: string }> = [
      { label: 'wrong version', config: ownDirectConfig({ version: 2 }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'unrecognized mode', config: ownDirectConfig({ mode: 'shell' }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'extra top-level field', config: ownDirectConfig({ unexpected: true }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'accessor field', config: accessorConfig, code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'NUL argument', config: ownDirectConfig({ extraArgs: ['bad\u0000arg'] }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'non-string argument', config: ownDirectConfig({ extraArgs: [1] }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'sparse argument array', config: ownDirectConfig({ extraArgs: sparseArgs }), code: 'INVALID_GAME_LAUNCH_CONFIG' },
      { label: 'extra working-directory field', config: ownDirectConfig({ workingDirectory: { mode: 'resource', unexpected: true } }), code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' },
      { label: 'blank custom working directory', config: ownDirectConfig({ workingDirectory: { mode: 'custom', path: '  ' } }), code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' },
      { label: 'relative custom working directory', config: ownDirectConfig({ workingDirectory: { mode: 'custom', path: 'relative\\save-data' } }), code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' },
      { label: 'NUL custom working directory', config: ownDirectConfig({ workingDirectory: { mode: 'custom', path: 'C:\\owned\\bad\u0000path' } }), code: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' },
    ]

    for (const item of malformed) {
      const fixture = createBackendFixture()
      const registrationsBefore = fixture.ipcRegistrationCount
      try {
        const result = await fixture.finish(fixture.start(CANONICAL_PATH, item.config))
        expect(result).toEqual({ success: false, error: item.code })
        expect(fixture.calls).toEqual([])
        expect(fixture.execCalls).toBe(0)
        expect(fixture.existsCalls).toEqual([])
        expect(fixture.settingsReads).toBe(0)
        expect(fixture.blockedCalls).toEqual([])
        expect(fixture.getGameProcessesCount()).toBe(0)
        expect(fixture.ipcRegistrationCount).toBe(registrationsBefore)
        expect(fixture.messages).toEqual([])
        expect(fixture.titleLookups).toEqual([])
      } finally {
        fixture.cleanup()
      }
    }
    expect(accessorReads).toBe(0)
  })

  it('rejects valid locale/tool modes and configured non-EXE targets without fallback', async () => {
    const unsupportedConfigs: Array<{ config: unknown; error: string }> = [
      { config: { version: 1, mode: 'locale', extraArgs: [], workingDirectory: { mode: 'resource' } }, error: 'GAME_LAUNCH_MODE_UNSUPPORTED' },
      { config: { version: 1, mode: 'tool', toolId: 'owned-tool', extraArgs: [], workingDirectory: { mode: 'resource' } }, error: 'GAME_LAUNCH_ENTRY_REQUIRED' },
    ]
    for (const item of unsupportedConfigs) {
      const fixture = createBackendFixture()
      const registrationsBefore = fixture.ipcRegistrationCount
      try {
        const result = await fixture.finish(fixture.start(CANONICAL_PATH, item.config))
        expect(result).toEqual({ success: false, error: item.error })
        expect(fixture.calls).toEqual([])
        expect(fixture.execCalls).toBe(0)
        expect(fixture.existsCalls).toEqual([])
        expect(fixture.settingsReads).toBe(0)
        expect(fixture.blockedCalls).toEqual([])
        expect(fixture.getGameProcessesCount()).toBe(0)
        expect(fixture.ipcRegistrationCount).toBe(registrationsBefore)
        expect(fixture.messages).toEqual([])
      } finally {
        fixture.cleanup()
      }
    }

    const nonExecutablePaths = [
      CANONICAL_PATH.replace(/\.exe$/i, '.lnk'),
      CANONICAL_PATH.replace(/\.exe$/i, '.swf'),
      CANONICAL_PATH.replace(/\.exe$/i, '.bat'),
      CANONICAL_PATH.replace(/\.exe$/i, '.zip'),
    ]
    for (const target of nonExecutablePaths) {
      const fixture = createBackendFixture()
      const registrationsBefore = fixture.ipcRegistrationCount
      try {
        const result = await fixture.finish(fixture.start(target, directConfig()))
        expect(result).toEqual({ success: false, error: 'GAME_LAUNCH_MODE_UNSUPPORTED' })
        expect(fixture.calls).toEqual([])
        expect(fixture.execCalls).toBe(0)
        expect(fixture.existsCalls).toEqual([])
        expect(fixture.settingsReads).toBe(0)
        expect(fixture.blockedCalls).toEqual([])
        expect(fixture.getGameProcessesCount()).toBe(0)
        expect(fixture.ipcRegistrationCount).toBe(registrationsBefore)
        expect(fixture.messages).toEqual([])
      } finally {
        fixture.cleanup()
      }
    }
  })

  it('uses copied literal argv and exact resource/custom cwd through the actual registered CJS callback', async () => {
    const cases = [
      { workingDirectory: { mode: 'resource' } as const, expectedCwd: RESOURCE_CWD },
      { workingDirectory: { mode: 'custom', path: CUSTOM_CWD } as const, expectedCwd: CUSTOM_CWD },
    ]
    for (const item of cases) {
      const fixture = createBackendFixture()
      const config = directConfig(item.workingDirectory)
      const configBefore = JSON.stringify(config)
      try {
        const promise = fixture.start(CANONICAL_PATH, config)
        fixture.child.emit('spawn')
        const result = await fixture.finish(promise)
        expect(result).toEqual({
          success: true,
          pid: BACKEND_PID,
          windowTitles: [WINDOW_TITLE],
        })
        expect(fixture.calls).toEqual([{
          command: CANONICAL_PATH,
          args: LITERAL_ARGS,
          options: {
            detached: true,
            stdio: 'ignore',
            cwd: item.expectedCwd,
            env: FIXTURE_ENV,
          },
        }])
        expect(fixture.execCalls).toBe(0)
        expect(fixture.existsCalls).toEqual([CANONICAL_PATH])
        expect(fixture.blockedCalls).toEqual([])
        expect(fixture.settingsReads).toBe(0)
        expect(fixture.getGameProcessesCount()).toBe(1)
        expect(fixture.titleLookups).toEqual([BACKEND_PID])
        expect(fixture.messages).toEqual([])
        expect(JSON.stringify(config)).toBe(configBefore)
      } finally {
        fixture.cleanup()
      }
    }
  })
})

function harnessContext(effects: { updates: number; registrations: number; initialSaves: number; closes: number }): ActionHandlerContext {
  return {
    isElectronEnvironment: true,
    updateResource: async () => { effects.updates += 1 },
    addRunningResource: () => { effects.registrations += 1 },
    saveInitialPlayTime: () => { effects.initialSaves += 1 },
    closeDetail: () => { effects.closes += 1 },
  }
}
