import { EventEmitter } from 'node:events'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type LaunchKind = 'ordinary' | 'locale'

type LaunchResult = {
  success: boolean
  pid?: number
  windowTitles?: string[]
  error?: string
}

type TitleQueryResult = {
  success: boolean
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

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  isSettled: () => boolean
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
  start: (kind: LaunchKind) => Promise<LaunchResult>
  queryTitles: (pid: unknown) => Promise<TitleQueryResult>
  emitSpawn: () => void
  emitExit: () => void
  releaseTitleLookups: () => void
  isTitleLookupPending: () => boolean
  isHandlerSettled: () => boolean
  getGameProcessesCount: () => number
  cleanup: () => Promise<void>
}

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const FIXED_START_TIME = Date.UTC(2026, 9, 7, 0, 0, 0)
const FIXTURE_ENV = { GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned' }
const GAME_EXECUTABLE = 'C:\\owned\\games\\sample\\game.exe'
const GAME_DIRECTORY = 'C:\\owned\\games\\sample'
const LOCALE_EXECUTABLE = 'C:\\owned\\tools\\LEProc.exe'
const GAME_NAME = 'Owned Game'
const GAME_WINDOW_TITLE = 'Owned Game Window'
const NORMAL_PID = 4312
const MAX_OWNED_MICROTASK_PASSES = 12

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

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
  })

  return {
    promise,
    resolve: value => resolvePromise(value),
    isSettled: () => settled,
  }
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

function createLaunchFixture(
  pid: number | undefined,
  deferTitleLookup = false,
): LaunchFixture {
  const timers = new OwnedTimerClock()
  const child = new OwnedChildProcess(pid)
  const spawnCalls: SpawnCall[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: unknown[] = []
  const pendingTitleLookups: Deferred<string[]>[] = []
  const handlers = new Map<string, Handler>()
  const virtualFiles = new Set([GAME_EXECUTABLE, LOCALE_EXECUTABLE])
  let handlerPromise: Promise<LaunchResult> | undefined
  let handlerSettled = false
  let spawnEmitted = false
  let exitEmitted = false
  let releaseAllTitleLookups = false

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
    getAllWindowTitlesByPID(pidToInspect: unknown): Promise<string[]> {
      titleLookups.push(pidToInspect)
      if (deferTitleLookup && !releaseAllTitleLookups) {
        const gate = createDeferred<string[]>()
        pendingTitleLookups.push(gate)
        return gate.promise
      }
      return Promise.resolve([GAME_WINDOW_TITLE])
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
        options: { ...options, env: { ...options.env } },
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

  const start = (kind: LaunchKind): Promise<LaunchResult> => {
    if (handlerPromise) throw new Error('A launch fixture can invoke only one public handler')
    const channel = kind === 'ordinary' ? 'launch-game' : 'launch-game-with-locale'
    const args = kind === 'ordinary'
      ? [GAME_EXECUTABLE, GAME_NAME]
      : [LOCALE_EXECUTABLE, GAME_EXECUTABLE, GAME_NAME]
    const handler = handlers.get(channel)
    if (!handler) throw new Error('The real registration did not capture ' + channel)

    handlerPromise = Promise.resolve(handler({}, ...args)) as Promise<LaunchResult>
    void handlerPromise.then(
      () => { handlerSettled = true },
      () => { handlerSettled = true },
    )
    return handlerPromise
  }

  const queryTitles = async (pidToInspect: unknown): Promise<TitleQueryResult> => {
    const handler = handlers.get('get-all-window-titles-by-pid')
    if (!handler) throw new Error('The real registration did not capture get-all-window-titles-by-pid')
    return await handler({}, pidToInspect) as TitleQueryResult
  }

  const emitSpawn = (): void => {
    if (spawnEmitted) throw new Error('Owned child spawn may be emitted only once')
    spawnEmitted = true
    child.emit('spawn')
  }

  const emitExit = (): void => {
    if (exitEmitted) throw new Error('Owned child exit may be emitted only once')
    exitEmitted = true
    child.emit('exit', 0, null)
  }

  const releaseTitleLookups = (): void => {
    releaseAllTitleLookups = true
    for (const gate of pendingTitleLookups) {
      if (!gate.isSettled()) gate.resolve([GAME_WINDOW_TITLE])
    }
    pendingTitleLookups.length = 0
  }

  const cleanup = async (): Promise<void> => {
    try {
      releaseTitleLookups()
      if (handlerPromise && !handlerSettled && !spawnEmitted && child.listenerCount('spawn') > 0) {
        spawnEmitted = true
        child.emit('spawn')
      }

      for (let pass = 0; pass < MAX_OWNED_MICROTASK_PASSES && handlerPromise && !handlerSettled; pass += 1) {
        timers.runNext()
        await flushOwnedMicrotasks()
      }

      if (handlerPromise && handlerSettled) {
        await handlerPromise.catch(() => undefined)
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
    queryTitles,
    emitSpawn,
    emitExit,
    releaseTitleLookups,
    isTitleLookupPending: () => pendingTitleLookups.some(gate => !gate.isSettled()),
    isHandlerSettled: () => handlerSettled,
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

async function flushOwnedMicrotasks(): Promise<void> {
  for (let pass = 0; pass < 4; pass += 1) await Promise.resolve()
}

async function advanceToTitleLookup(fixture: LaunchFixture): Promise<void> {
  for (let pass = 0; pass < MAX_OWNED_MICROTASK_PASSES; pass += 1) {
    if (fixture.titleLookups.length > 0) return
    fixture.timers.runNext()
    await flushOwnedMicrotasks()
  }
}

async function finishLaunch(
  fixture: LaunchFixture,
  launchPromise: Promise<LaunchResult>,
): Promise<LaunchResult> {
  for (let pass = 0; pass < MAX_OWNED_MICROTASK_PASSES && !fixture.isHandlerSettled(); pass += 1) {
    fixture.timers.runNext()
    await flushOwnedMicrotasks()
  }
  if (!fixture.isHandlerSettled()) {
    throw new Error('Public launch callback did not settle after bounded owned gates')
  }
  return await launchPromise
}

function expectedSpawn(kind: LaunchKind): SpawnCall {
  return {
    command: kind === 'ordinary' ? GAME_EXECUTABLE : LOCALE_EXECUTABLE,
    args: kind === 'ordinary' ? [] : [GAME_EXECUTABLE],
    options: {
      detached: true,
      stdio: 'ignore',
      cwd: GAME_DIRECTORY,
      env: { ...FIXTURE_ENV },
    },
  }
}

function endedMessages(fixture: LaunchFixture): SentMessage[] {
  return fixture.sentMessages.filter(message => message.channel === 'game-process-ended')
}

describe('game process start confirmation boundary through registered IPC callbacks', () => {
  it('rejects an ordinary launch with no valid PID or spawn confirmation', async () => {
    const fixture = createLaunchFixture(undefined)
    try {
      const launchPromise = fixture.start('ordinary')
      await advanceToTitleLookup(fixture)
      const result = await finishLaunch(fixture, launchPromise)

      expect(result.success).toBe(false)
      expect(result.pid).toBeUndefined()
      expect(fixture.spawnCalls).toEqual([expectedSpawn('ordinary')])
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(fixture.titleLookups).toEqual([])
      expect(endedMessages(fixture)).toEqual([])

      const invalidPidTitleQuery = await fixture.queryTitles(result.pid)
      expect(invalidPidTitleQuery.success).toBe(false)
      expect(fixture.titleLookups).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects a locale-tool launch with no valid PID or spawn confirmation and preserves its arguments', async () => {
    const fixture = createLaunchFixture(undefined)
    try {
      const launchPromise = fixture.start('locale')
      await advanceToTitleLookup(fixture)
      const result = await finishLaunch(fixture, launchPromise)

      expect(result.success).toBe(false)
      expect(result.pid).toBeUndefined()
      expect(fixture.spawnCalls).toEqual([expectedSpawn('locale')])
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(fixture.titleLookups).toEqual([])
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not acknowledge an ordinary child that exits while its title confirmation is pending', async () => {
    const fixture = createLaunchFixture(NORMAL_PID, true)
    try {
      const launchPromise = fixture.start('ordinary')
      fixture.emitSpawn()
      await advanceToTitleLookup(fixture)

      expect(fixture.spawnCalls).toEqual([expectedSpawn('ordinary')])
      expect(fixture.titleLookups).toEqual([NORMAL_PID])
      expect(fixture.isTitleLookupPending()).toBe(true)

      fixture.emitExit()
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])

      fixture.releaseTitleLookups()
      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(false)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not acknowledge an exited locale wrapper without owned child takeover evidence', async () => {
    const fixture = createLaunchFixture(NORMAL_PID, true)
    try {
      const launchPromise = fixture.start('locale')
      fixture.emitSpawn()
      await advanceToTitleLookup(fixture)

      expect(fixture.spawnCalls).toEqual([expectedSpawn('locale')])
      expect(fixture.titleLookups).toEqual([NORMAL_PID])
      expect(fixture.isTitleLookupPending()).toBe(true)

      fixture.emitExit()
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])

      fixture.releaseTitleLookups()
      const result = await finishLaunch(fixture, launchPromise)
      expect(result.success).toBe(false)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('acknowledges normal ordinary and locale callbacks, then emits one ended event per exit', async () => {
    for (const kind of ['ordinary', 'locale'] as const) {
      const fixture = createLaunchFixture(NORMAL_PID)
      try {
        const launchPromise = fixture.start(kind)
        fixture.emitSpawn()
        await advanceToTitleLookup(fixture)
        const result = await finishLaunch(fixture, launchPromise)

        expect(fixture.spawnCalls).toEqual([expectedSpawn(kind)])
        expect(fixture.titleLookups).toEqual([NORMAL_PID])
        expect(result.success).toBe(true)
        expect(result.pid).toBe(NORMAL_PID)
        expect(result.windowTitles).toEqual([GAME_WINDOW_TITLE])
        expect(fixture.getGameProcessesCount()).toBe(1)
        expect(endedMessages(fixture)).toEqual([])

        fixture.emitExit()
        expect(endedMessages(fixture)).toHaveLength(1)
        expect(endedMessages(fixture)[0].payload).toMatchObject({
          pid: NORMAL_PID,
          executablePath: GAME_EXECUTABLE,
          playTime: expect.any(Number),
        })
        expect(fixture.getGameProcessesCount()).toBe(0)
      } finally {
        await fixture.cleanup()
      }
    }
  })
})
