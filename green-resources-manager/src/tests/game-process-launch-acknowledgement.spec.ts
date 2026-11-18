import { EventEmitter } from 'node:events'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type LaunchResult = {
  success: boolean
  pid?: number
  windowTitles?: string[]
  error?: string
}

type Handler = (...args: unknown[]) => unknown

type SpawnOptions = {
  detached: boolean
  stdio: string
  cwd: string
  env: Record<string, string>
}

type SpawnCall = {
  command: string
  args: string[]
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
const FIXTURE_ENV = { GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned' }
const GAME_EXECUTABLE = 'C:\\owned\\games\\sample\\game.exe'
const GAME_DIRECTORY = 'C:\\owned\\games\\sample'
const LOCALE_EXECUTABLE = 'C:\\owned\\tools\\LEProc.exe'
const GAME_WINDOW_TITLE = 'Owned Game Window'
const NORMAL_PID = 4312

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
    this.timers.set(id, {
      dueAt: this.elapsedMs + normalizedDelay,
      callback,
    })
    return id
  }

  readonly clearTimeout = (handle: unknown): void => {
    if (typeof handle === 'number') this.timers.delete(handle)
  }

  pendingDelays(): number[] {
    return [...this.timers.values()]
      .map(timer => timer.dueAt - this.elapsedMs)
      .sort((left, right) => left - right)
  }

  advanceBy(milliseconds: number): void {
    const targetTime = this.elapsedMs + milliseconds
    let executed = 0

    while (true) {
      const next = this.nextTimer(targetTime)
      if (!next) break
      if (executed >= 32) {
        throw new Error('Owned timer advance exceeded its 32-callback bound')
      }

      executed += 1
      this.elapsedMs = next.timer.dueAt
      this.timers.delete(next.id)
      next.timer.callback()
    }

    this.elapsedMs = targetTime
  }

  runNext(): boolean {
    const next = this.nextTimer(Number.POSITIVE_INFINITY)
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

  private nextTimer(deadline: number): { id: number; timer: TimerRecord } | undefined {
    let selected: { id: number; timer: TimerRecord } | undefined
    for (const [id, timer] of this.timers) {
      if (timer.dueAt > deadline) continue
      if (
        !selected ||
        timer.dueAt < selected.timer.dueAt ||
        (timer.dueAt === selected.timer.dueAt && id < selected.id)
      ) {
        selected = { id, timer }
      }
    }
    return selected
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

type LaunchFixture = {
  child: OwnedChildProcess
  spawnCalls: SpawnCall[]
  sentMessages: SentMessage[]
  titleLookups: unknown[]
  timers: OwnedTimerClock
  start: (channel: string, ...args: unknown[]) => Promise<LaunchResult>
  emitSpawnError: (error: Error) => void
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

function createLaunchFixture(pid: number | undefined): LaunchFixture {
  const timers = new OwnedTimerClock()
  const child = new OwnedChildProcess(pid)
  const spawnCalls: SpawnCall[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: unknown[] = []
  const handlers = new Map<string, Handler>()
  const virtualFiles = new Set([GAME_EXECUTABLE, LOCALE_EXECUTABLE])
  let handlerPromise: Promise<LaunchResult> | undefined
  let handlerSettled = false
  let spawnErrorEmitted = false

  const fileSystemMock = new Proxy({
    existsSync(candidate: unknown): boolean {
      if (typeof candidate !== 'string' || !virtualFiles.has(candidate)) {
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
    async getAllWindowTitlesByPID(pidToInspect: unknown): Promise<string[]> {
      titleLookups.push(pidToInspect)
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
    spawn(command: string, args: string[], options: SpawnOptions): OwnedChildProcess {
      spawnCalls.push({
        command,
        args: [...args],
        options: {
          ...options,
          env: { ...options.env },
        },
      })
      return child
    },
    exec(): never {
      throw new Error('Shell execution is blocked in this fixture')
    },
  }

  const fixtureRequire = (specifier: string): unknown => {
    switch (specifier) {
      case 'crypto':
        return { randomUUID: nodeRandomUUID }
      case 'child_process':
        return childProcessMock
      case '../utils/ipc-gate':
        return {
          secureHandle(_ipcMain: unknown, channel: string, handler: Handler): void {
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

  const start = (channel: string, ...args: unknown[]): Promise<LaunchResult> => {
    if (handlerPromise) throw new Error('A launch fixture can invoke only one public handler')
    const handler = handlers.get(channel)
    if (!handler) throw new Error('The real registration did not capture ' + channel)

    handlerPromise = Promise.resolve(handler({}, ...args)) as Promise<LaunchResult>
    void handlerPromise.then(
      () => { handlerSettled = true },
      () => { handlerSettled = true },
    )
    return handlerPromise
  }

  const emitSpawnError = (error: Error): void => {
    spawnErrorEmitted = true
    child.emit('error', error)
  }

  const cleanup = async (): Promise<void> => {
    try {
      for (let pass = 0; pass < 12 && handlerPromise && !handlerSettled; pass += 1) {
        timers.drainBounded()
        await Promise.resolve()
      }

      if (handlerPromise && handlerSettled) {
        await handlerPromise.catch(() => undefined)
      }

      if (!spawnErrorEmitted && child.listenerCount('exit') > 0) {
        child.emit('exit', 0, null)
      }
    } finally {
      timers.clearAll()
      child.removeAllListeners()
    }
  }

  return {
    child,
    spawnCalls,
    sentMessages,
    titleLookups,
    timers,
    start,
    emitSpawnError,
    isHandlerSettled: () => handlerSettled,
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

async function finishLaunch(
  fixture: LaunchFixture,
  launchPromise: Promise<LaunchResult>,
): Promise<LaunchResult> {
  for (let pass = 0; pass < 12 && !fixture.isHandlerSettled(); pass += 1) {
    fixture.timers.runNext()
    await Promise.resolve()
    await Promise.resolve()
  }
  if (!fixture.isHandlerSettled()) {
    throw new Error('Public launch handler did not settle after bounded owned timers')
  }
  return await launchPromise
}

function endedMessages(fixture: LaunchFixture): SentMessage[] {
  return fixture.sentMessages.filter(message => message.channel === 'game-process-ended')
}

describe('game process launch acknowledgement through registered IPC callbacks', () => {
  it('reports an asynchronous ordinary-executable spawn error as a failure', async () => {
    const fixture = createLaunchFixture(undefined)
    try {
      const launchPromise = fixture.start('launch-game', GAME_EXECUTABLE, 'Owned Game')

      expect(fixture.timers.pendingDelays()).toEqual([1000])
      expect(fixture.spawnCalls).toEqual([{
        command: GAME_EXECUTABLE,
        args: [],
        options: {
          detached: true,
          stdio: 'ignore',
          cwd: GAME_DIRECTORY,
          env: FIXTURE_ENV,
        },
      }])
      expect(fixture.child.listenerCount('error')).toBeGreaterThan(0)

      fixture.emitSpawnError(Object.assign(new Error('spawn ENOENT for owned fixture'), { code: 'ENOENT' }))
      // The error has no spawn event and is delivered after the real listener is attached,
      // while the owned one-second window-creation timer is still pending.
      fixture.timers.advanceBy(1000)

      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(false)
      expect(typeof result.error).toBe('string')
      expect(result.error?.trim().length).toBeGreaterThan(0)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('reports an asynchronous locale-tool spawn error as a failure', async () => {
    const fixture = createLaunchFixture(undefined)
    try {
      const launchPromise = fixture.start(
        'launch-game-with-locale',
        LOCALE_EXECUTABLE,
        GAME_EXECUTABLE,
        'Owned Game',
      )

      expect(fixture.timers.pendingDelays()).toEqual([1000])
      expect(fixture.spawnCalls).toEqual([{
        command: LOCALE_EXECUTABLE,
        args: [GAME_EXECUTABLE],
        options: {
          detached: true,
          stdio: 'ignore',
          cwd: GAME_DIRECTORY,
          env: FIXTURE_ENV,
        },
      }])
      expect(fixture.child.listenerCount('error')).toBeGreaterThan(0)

      fixture.emitSpawnError(Object.assign(new Error('spawn ENOENT for owned fixture'), { code: 'ENOENT' }))
      fixture.timers.advanceBy(1000)

      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(false)
      expect(typeof result.error).toBe('string')
      expect(result.error?.trim().length).toBeGreaterThan(0)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps a normally spawned ordinary executable acknowledged and registered', async () => {
    const fixture = createLaunchFixture(NORMAL_PID)
    try {
      const launchPromise = fixture.start('launch-game', GAME_EXECUTABLE, 'Owned Game')

      expect(fixture.timers.pendingDelays()).toEqual([1000])
      expect(fixture.spawnCalls).toEqual([{
        command: GAME_EXECUTABLE,
        args: [],
        options: {
          detached: true,
          stdio: 'ignore',
          cwd: GAME_DIRECTORY,
          env: FIXTURE_ENV,
        },
      }])
      fixture.child.emit('spawn')
      fixture.timers.advanceBy(1000)

      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(true)
      expect(result.pid).toBe(NORMAL_PID)
      expect(result.windowTitles).toEqual([GAME_WINDOW_TITLE])
      expect(fixture.titleLookups).toEqual([NORMAL_PID])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps a normally spawned locale-tool process acknowledged and registered', async () => {
    const fixture = createLaunchFixture(NORMAL_PID)
    try {
      const launchPromise = fixture.start(
        'launch-game-with-locale',
        LOCALE_EXECUTABLE,
        GAME_EXECUTABLE,
        'Owned Game',
      )

      expect(fixture.timers.pendingDelays()).toEqual([1000])
      expect(fixture.spawnCalls).toEqual([{
        command: LOCALE_EXECUTABLE,
        args: [GAME_EXECUTABLE],
        options: {
          detached: true,
          stdio: 'ignore',
          cwd: GAME_DIRECTORY,
          env: FIXTURE_ENV,
        },
      }])
      fixture.child.emit('spawn')
      fixture.timers.advanceBy(1000)

      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(true)
      expect(result.pid).toBe(NORMAL_PID)
      expect(result.windowTitles).toEqual([GAME_WINDOW_TITLE])
      expect(fixture.titleLookups).toEqual([NORMAL_PID])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })
})
