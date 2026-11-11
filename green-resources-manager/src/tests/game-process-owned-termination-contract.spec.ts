import { EventEmitter } from 'node:events'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type ProcessResult = {
  success: boolean
  pid?: number
  playTime?: number
  error?: string
  windowTitles?: string[]
}

type Handler = (...args: unknown[]) => unknown
type KillBehavior = 'success' | 'false' | 'throw'

type TimerRecord = {
  dueAt: number
  callback: () => void
}

type SentMessage = {
  channel: string
  payload: unknown
}

type SpawnCall = {
  command: string
  args: string[]
  cwd: string
}

type KillCall = {
  pid: number
  signal: string
}

type GameProcessService = {
  getGameProcessesCount: () => number
  registerIpcHandlers: (ipcMain: object, getMainWindow: () => unknown) => void
}

type TerminationFixture = {
  children: OwnedChildProcess[]
  spawnCalls: SpawnCall[]
  killCalls: KillCall[]
  execCommands: string[]
  sentMessages: SentMessage[]
  windowTitleLookups: number[]
  clock: OwnedTimerClock
  invoke: (channel: string, ...args: unknown[]) => Promise<ProcessResult>
  isPending: (operation: Promise<unknown>) => boolean
  getGameProcessesCount: () => number
  cleanup: () => Promise<void>
}

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const FIXED_START_TIME = Date.UTC(2026, 9, 7, 0, 0, 0)
const FIXTURE_ENV = { GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned' }
const GAME_A_PATH = 'C:\\owned\\games\\alpha\\game.exe'
const GAME_B_PATH = 'C:\\owned\\games\\beta\\game.exe'
const UNKNOWN_GAME_PATH = 'C:\\owned\\games\\untracked\\game.exe'
const GAME_A_NAME = 'Owned Alpha'
const GAME_B_NAME = 'Owned Beta'
const GAME_WINDOW_TITLE = 'Owned Game Window'
const GAME_A_PID = 4312
const GAME_B_PID = 4313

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
    if (!Number.isFinite(milliseconds) || milliseconds < 0) {
      throw new Error('Owned timer advance requires a finite nonnegative duration')
    }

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
  private killBehavior: KillBehavior = 'success'
  private exited = false

  constructor(
    readonly pid: number,
    private readonly killCalls: KillCall[],
  ) {
    super()
  }

  killed = false

  unref(): this {
    return this
  }

  setKillBehavior(behavior: KillBehavior): void {
    this.killBehavior = behavior
  }

  kill(signal: string): boolean {
    this.killCalls.push({ pid: this.pid, signal })
    if (this.killBehavior === 'throw') {
      throw new Error('Controlled owned-child kill failure')
    }
    if (this.killBehavior === 'false') return false
    this.killed = true
    return true
  }

  emitExit(code: number | null = 0, signal: string | null = null): void {
    this.exited = true
    this.emit('exit', code, signal)
  }

  hasExited(): boolean {
    return this.exited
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

function createTerminationFixture(pids: number[] = [GAME_A_PID]): TerminationFixture {
  const clock = new OwnedTimerClock()
  const children: OwnedChildProcess[] = []
  const spawnCalls: SpawnCall[] = []
  const killCalls: KillCall[] = []
  const execCommands: string[] = []
  const sentMessages: SentMessage[] = []
  const windowTitleLookups: number[] = []
  const handlers = new Map<string, Handler>()
  const pendingOperations = new Set<Promise<unknown>>()
  const virtualFiles = new Set([GAME_A_PATH, GAME_B_PATH])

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
      if (typeof pidToInspect !== 'number') {
        throw new Error('Unexpected virtual window PID: ' + String(pidToInspect))
      }
      windowTitleLookups.push(pidToInspect)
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
    spawn(command: string, args: string[], options: { cwd: string }): OwnedChildProcess {
      const pid = pids[children.length]
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
        throw new Error('Owned fixture has no valid PID for this spawn')
      }

      const child = new OwnedChildProcess(pid, killCalls)
      children.push(child)
      spawnCalls.push({ command, args: [...args], cwd: options.cwd })
      return child
    },
    exec(command: string, callback: (error: Error | null, stdout: string, stderr: string) => void): object {
      execCommands.push(command)
      callback(null, '', '')
      return {}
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
      super(value === undefined ? clock.now() : value)
    }

    static now(): number {
      return clock.now()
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
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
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

  const invoke = (channel: string, ...args: unknown[]): Promise<ProcessResult> => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error('The real registration did not capture ' + channel)

    const operation = Promise.resolve(handler({}, ...args)) as Promise<ProcessResult>
    pendingOperations.add(operation)
    void operation.then(
      () => { pendingOperations.delete(operation) },
      () => { pendingOperations.delete(operation) },
    )
    return operation
  }

  const cleanup = async (): Promise<void> => {
    try {
      for (const child of children) {
        if (!child.hasExited() && child.listenerCount('exit') > 0) child.emitExit()
      }

      for (let pass = 0; pass < 16 && pendingOperations.size > 0; pass += 1) {
        clock.drainBounded()
        await Promise.resolve()
        await Promise.resolve()
        for (const child of children) {
          if (!child.hasExited() && child.listenerCount('exit') > 0) child.emitExit()
        }
      }

      if (pendingOperations.size > 0) {
        throw new Error('Owned operation cleanup did not drain all registered IPC promises')
      }
    } finally {
      clock.clearAll()
      for (const child of children) child.removeAllListeners()
    }
  }

  return {
    children,
    spawnCalls,
    killCalls,
    execCommands,
    sentMessages,
    windowTitleLookups,
    clock,
    invoke,
    isPending: operation => pendingOperations.has(operation),
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

async function settleWithOwnedTimers<T>(
  fixture: TerminationFixture,
  operation: Promise<T>,
  label: string,
): Promise<T> {
  for (let pass = 0; pass < 32 && fixture.isPending(operation); pass += 1) {
    fixture.clock.runNext()
    await flushMicrotasks()
  }

  if (fixture.isPending(operation)) {
    throw new Error(label + ' did not settle after bounded owned timers and microtasks')
  }
  return await operation
}

async function launchOwnedGame(
  fixture: TerminationFixture,
  executablePath: string,
  gameName: string,
): Promise<{ child: OwnedChildProcess; result: ProcessResult }> {
  const launchOperation = fixture.invoke('launch-game', executablePath, gameName)
  const child = fixture.children[fixture.children.length - 1]
  if (!child) throw new Error('The registered launch handler did not create an owned fake child')

  child.emit('spawn')
  fixture.clock.advanceBy(1000)
  const result = await settleWithOwnedTimers(fixture, launchOperation, 'Registered launch handler')
  return { child, result }
}

function endedMessages(fixture: TerminationFixture): SentMessage[] {
  return fixture.sentMessages.filter(message => message.channel === 'game-process-ended')
}

function payloadOf(message: SentMessage): Record<string, unknown> {
  if (!message.payload || typeof message.payload !== 'object') {
    throw new Error('Expected game-process-ended to carry an object payload')
  }
  return message.payload as Record<string, unknown>
}

describe('owned game-process termination through registered IPC callbacks', () => {
  it('rejects an unknown path without killing, scanning, or ending any process', async () => {
    const fixture = createTerminationFixture()
    try {
      const result = await fixture.invoke('terminate-game', UNKNOWN_GAME_PATH, 'Untracked Title')

      expect(result.success).toBe(false)
      expect(result.error).toBe('GAME_PROCESS_NOT_OWNED')
      expect(fixture.killCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([])
      expect(endedMessages(fixture)).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(0)
    } finally {
      await fixture.cleanup()
    }
  })

  it('ends only an acknowledged owned child and reports its confirmed exit duration once', async () => {
    const fixture = createTerminationFixture()
    try {
      const { child, result: launchResult } = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)
      expect(launchResult.success).toBe(true)
      expect(launchResult.pid).toBe(GAME_A_PID)
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.clock.advanceBy(2500)
      const terminateOperation = fixture.invoke('terminate-game', GAME_A_PATH, GAME_A_NAME)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(fixture.clock.pendingDelays()).toEqual([2000])
      expect(fixture.isPending(terminateOperation)).toBe(true)
      expect(endedMessages(fixture)).toEqual([])

      fixture.clock.advanceBy(1250)
      child.emitExit(0, null)
      const result = await settleWithOwnedTimers(fixture, terminateOperation, 'Owned termination handler')
      const ended = endedMessages(fixture)

      expect(result.success).toBe(true)
      expect(result.pid).toBe(GAME_A_PID)
      expect(result.playTime).toBe(4)
      expect(ended).toHaveLength(1)
      expect(payloadOf(ended[0])).toMatchObject({
        pid: GAME_A_PID,
        executablePath: GAME_A_PATH,
        playTime: 4,
      })
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID])
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects a repeated termination after the registered child has exited', async () => {
    const fixture = createTerminationFixture()
    try {
      const { child, result: launchResult } = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)
      expect(launchResult.success).toBe(true)
      child.emitExit(0, null)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)

      const result = await fixture.invoke('terminate-game', GAME_A_PATH, GAME_A_NAME)

      expect(result.success).toBe(false)
      expect(result.error).toBe('GAME_PROCESS_NOT_OWNED')
      expect(fixture.killCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID])
      expect(endedMessages(fixture)).toHaveLength(1)
      expect(fixture.getGameProcessesCount()).toBe(0)
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps a live registration when kill returns false and no exit is confirmed', async () => {
    const fixture = createTerminationFixture()
    try {
      const { child, result: launchResult } = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)
      expect(launchResult.success).toBe(true)
      child.setKillBehavior('false')

      const terminateOperation = fixture.invoke('terminate-game', GAME_A_PATH, GAME_A_NAME)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(endedMessages(fixture)).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID])

      if (fixture.clock.pendingDelays().length > 0) {
        expect(fixture.clock.pendingDelays().every(delay => delay <= 2000)).toBe(true)
        fixture.clock.advanceBy(2000)
      }
      const result = await settleWithOwnedTimers(fixture, terminateOperation, 'Unconfirmed termination handler')

      expect(result.success).toBe(false)
      expect(result.error).toBe('GAME_PROCESS_TERMINATION_UNCONFIRMED')
      expect(endedMessages(fixture)).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(fixture.killCalls.length).toBeLessThanOrEqual(2)
      expect(fixture.killCalls.every(call => call.pid === GAME_A_PID)).toBe(true)
      expect(fixture.killCalls[0]?.signal).toBe('SIGTERM')
      expect(fixture.execCommands).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })

  it('reports a thrown owned-child kill failure without clearing or ending the live child', async () => {
    const fixture = createTerminationFixture()
    try {
      const { child, result: launchResult } = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)
      expect(launchResult.success).toBe(true)
      child.setKillBehavior('throw')

      const terminateOperation = fixture.invoke('terminate-game', GAME_A_PATH, GAME_A_NAME)
      const result = await settleWithOwnedTimers(fixture, terminateOperation, 'Failed termination handler')

      expect(result.success).toBe(false)
      expect(result.error).toBe('GAME_PROCESS_TERMINATION_FAILED')
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID])
      expect(endedMessages(fixture)).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(1)
    } finally {
      await fixture.cleanup()
    }
  })

  it('waits for the requested child exit and keeps another owned registration independently controllable', async () => {
    const fixture = createTerminationFixture([GAME_A_PID, GAME_B_PID])
    try {
      const first = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)
      const second = await launchOwnedGame(fixture, GAME_B_PATH, GAME_B_NAME)
      expect(first.result.success).toBe(true)
      expect(second.result.success).toBe(true)
      expect(fixture.getGameProcessesCount()).toBe(2)

      const terminateFirst = fixture.invoke('terminate-game', GAME_A_PATH, GAME_A_NAME)
      expect(fixture.isPending(terminateFirst)).toBe(true)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(fixture.getGameProcessesCount()).toBe(2)
      expect(endedMessages(fixture)).toEqual([])

      fixture.clock.advanceBy(750)
      first.child.emitExit(0, null)
      const firstResult = await settleWithOwnedTimers(fixture, terminateFirst, 'First owned termination handler')
      expect(firstResult.success).toBe(true)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID, GAME_B_PID])
      expect(endedMessages(fixture)).toHaveLength(1)
      expect(payloadOf(endedMessages(fixture)[0])).toMatchObject({
        pid: GAME_A_PID,
        executablePath: GAME_A_PATH,
      })

      first.child.emitExit(0, null)
      await flushMicrotasks()
      expect(endedMessages(fixture)).toHaveLength(1)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(fixture.killCalls).toEqual([{ pid: GAME_A_PID, signal: 'SIGTERM' }])

      const terminateSecond = fixture.invoke('terminate-game', GAME_B_PATH, GAME_B_NAME)
      expect(fixture.isPending(terminateSecond)).toBe(true)
      expect(fixture.killCalls).toEqual([
        { pid: GAME_A_PID, signal: 'SIGTERM' },
        { pid: GAME_B_PID, signal: 'SIGTERM' },
      ])
      expect(endedMessages(fixture)).toHaveLength(1)

      second.child.emitExit(0, null)
      const secondResult = await settleWithOwnedTimers(fixture, terminateSecond, 'Second owned termination handler')
      expect(secondResult.success).toBe(true)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(2)
      expect(payloadOf(endedMessages(fixture)[1])).toMatchObject({
        pid: GAME_B_PID,
        executablePath: GAME_B_PATH,
      })
      expect(fixture.execCommands).toEqual([])
      expect(fixture.windowTitleLookups).toEqual([GAME_A_PID, GAME_B_PID])
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps the ordinary launch-only registration control without termination side effects', async () => {
    const fixture = createTerminationFixture()
    try {
      const { result } = await launchOwnedGame(fixture, GAME_A_PATH, GAME_A_NAME)

      expect(result.success).toBe(true)
      expect(result.pid).toBe(GAME_A_PID)
      expect(fixture.spawnCalls).toEqual([{
        command: GAME_A_PATH,
        args: [],
        cwd: 'C:\\owned\\games\\alpha',
      }])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(fixture.killCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(endedMessages(fixture)).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })
})
