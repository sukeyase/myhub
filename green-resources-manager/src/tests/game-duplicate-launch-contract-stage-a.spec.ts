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

type KillCall = {
  pid: number
  signal: string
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

type PendingTitleGate = {
  pid: number
  deferred: Deferred<string[]>
}

type TrackedLaunch = {
  promise: Promise<LaunchResult>
  isSettled: () => boolean
}

type GameProcessService = {
  getGameProcessesCount: () => number
  registerIpcHandlers: (ipcMain: object, getMainWindow: () => unknown) => void
}

type FixtureOptions = {
  pids?: number[]
  deferTitleLookups?: boolean
}

type LaunchFixture = {
  children: OwnedChildProcess[]
  spawnCalls: SpawnCall[]
  killCalls: KillCall[]
  execCommands: string[]
  sentMessages: SentMessage[]
  titleLookups: number[]
  clock: OwnedTimerClock
  startOrdinary: (executablePath: string, gameName?: string) => TrackedLaunch
  startLocale: (executablePath: string, localeExecutablePath?: string, gameName?: string) => TrackedLaunch
  emitSpawn: (child: OwnedChildProcess) => void
  emitExit: (child: OwnedChildProcess) => void
  emitError: (child: OwnedChildProcess, error: Error) => void
  releaseTitleLookups: () => void
  getGameProcessesCount: () => number
  cleanup: () => Promise<void>
}

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const FIXED_START_TIME = Date.UTC(2026, 9, 7, 0, 0, 0)
const FIXTURE_ENV = { GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned' }
const GAME_A_PATH = 'C:\\owned\\games\\alpha\\game.exe'
const GAME_B_PATH = 'C:\\owned\\games\\beta\\game.exe'
const LOCALE_EXECUTABLE = 'C:\\owned\\tools\\LEProc.exe'
const GAME_A_NAME = 'Owned Alpha'
const GAME_B_NAME = 'Owned Beta'
const GAME_WINDOW_TITLE = 'Owned Game Window'
const FIRST_PID = 4312
const MAX_OWNED_STEPS = 64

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

  pendingCount(): number {
    return this.timers.size
  }

  runNext(): boolean {
    let selected: { id: number; timer: TimerRecord } | undefined
    for (const [id, timer] of this.timers) {
      if (
        !selected ||
        timer.dueAt < selected.timer.dueAt ||
        (timer.dueAt === selected.timer.dueAt && id < selected.id)
      ) {
        selected = { id, timer }
      }
    }
    if (!selected) return false

    this.elapsedMs = Math.max(this.elapsedMs, selected.timer.dueAt)
    this.timers.delete(selected.id)
    selected.timer.callback()
    return true
  }

  clearAll(): void {
    this.timers.clear()
  }
}

class OwnedChildProcess extends EventEmitter {
  private spawnWasEmitted = false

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

  hasSpawned(): boolean {
    return this.spawnWasEmitted
  }

  emitSpawn(): void {
    this.spawnWasEmitted = true
    this.emit('spawn')
  }

  emitExit(code: number | null = 0, signal: string | null = null): void {
    this.emit('exit', code, signal)
  }

  emitError(error: Error): void {
    this.emit('error', error)
  }

  kill(signal: string): boolean {
    this.killCalls.push({ pid: this.pid, signal })
    this.killed = true
    return true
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

function createLaunchFixture(options: FixtureOptions = {}): LaunchFixture {
  const clock = new OwnedTimerClock()
  const children: OwnedChildProcess[] = []
  const spawnCalls: SpawnCall[] = []
  const killCalls: KillCall[] = []
  const execCommands: string[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: number[] = []
  const handlers = new Map<string, Handler>()
  const operations: TrackedLaunch[] = []
  const titleGates: PendingTitleGate[] = []
  const configuredPids = options.pids || []
  const deferTitleLookups = options.deferTitleLookups === true
  const virtualFiles = new Set([GAME_A_PATH, GAME_B_PATH, LOCALE_EXECUTABLE])
  let releaseFutureTitleLookups = false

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
      if (typeof pidToInspect !== 'number') {
        throw new Error('Unexpected virtual window PID: ' + String(pidToInspect))
      }
      titleLookups.push(pidToInspect)
      if (!deferTitleLookups) return Promise.resolve([GAME_WINDOW_TITLE])

      const deferred = createDeferred<string[]>()
      titleGates.push({ pid: pidToInspect, deferred })
      if (releaseFutureTitleLookups) deferred.resolve([GAME_WINDOW_TITLE])
      return deferred.promise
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
    spawn(command: string, args: string[], spawnOptions: SpawnOptions): OwnedChildProcess {
      const childIndex = children.length
      const pid = configuredPids[childIndex] ?? (FIRST_PID + childIndex)
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new Error('Owned fixture requires a positive safe-integer PID')
      }

      const child = new OwnedChildProcess(pid, killCalls)
      children.push(child)
      spawnCalls.push({
        command,
        args: [...args],
        options: {
          ...spawnOptions,
          env: { ...spawnOptions.env },
        },
      })
      return child
    },
    exec(command: string): never {
      execCommands.push(command)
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
      super(value === undefined ? clock.now() : value)
    }

    static now(): number {
      return clock.now()
    }
  }

  // Evaluate the complete real service source. secureHandle is only captured here;
  // this fixture does not exercise Electron sender authorization.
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

  const invoke = (channel: string, ...args: unknown[]): TrackedLaunch => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error('The real registration did not capture ' + channel)

    let settled = false
    const promise = Promise.resolve(handler({}, ...args)) as Promise<LaunchResult>
    void promise.then(
      () => { settled = true },
      () => { settled = true },
    )
    const operation = {
      promise,
      isSettled: () => settled,
    }
    operations.push(operation)
    return operation
  }

  const releaseTitleLookups = (): void => {
    releaseFutureTitleLookups = true
    for (const titleGate of titleGates) {
      if (!titleGate.deferred.isSettled()) {
        titleGate.deferred.resolve([GAME_WINDOW_TITLE])
      }
    }
  }

  const cleanup = async (): Promise<void> => {
    const drainErrors: unknown[] = []
    try {
      releaseTitleLookups()
      for (const child of children) {
        if (!child.hasSpawned() && child.listenerCount('spawn') > 0) child.emitSpawn()
      }

      try {
        await finishOperations({ clock, operations }, operations, 'fixture cleanup')
      } catch (error) {
        drainErrors.push(error)
      }

      for (const child of children) child.emitExit()
      await flushOwnedMicrotasks()

      expect(drainErrors).toEqual([])
      expect(operations.filter(operation => !operation.isSettled())).toEqual([])
      expect(clock.pendingCount()).toBe(0)
      expect(titleGates.filter(titleGate => !titleGate.deferred.isSettled())).toEqual([])
      expect(service.getGameProcessesCount()).toBe(0)
    } finally {
      clock.clearAll()
      for (const child of children) child.removeAllListeners()
      handlers.clear()
      titleGates.length = 0
    }
  }

  return {
    children,
    spawnCalls,
    killCalls,
    execCommands,
    sentMessages,
    titleLookups,
    clock,
    startOrdinary: (executablePath, gameName = GAME_A_NAME) => (
      invoke('launch-game', executablePath, gameName)
    ),
    startLocale: (executablePath, localeExecutablePath = LOCALE_EXECUTABLE, gameName = GAME_A_NAME) => (
      invoke('launch-game-with-locale', localeExecutablePath, executablePath, gameName)
    ),
    emitSpawn: child => child.emitSpawn(),
    emitExit: child => child.emitExit(),
    emitError: (child, error) => child.emitError(error),
    releaseTitleLookups,
    getGameProcessesCount: service.getGameProcessesCount,
    cleanup,
  }
}

async function flushOwnedMicrotasks(): Promise<void> {
  for (let pass = 0; pass < 4; pass += 1) await Promise.resolve()
}

async function finishImmediately(operation: TrackedLaunch, label: string): Promise<LaunchResult> {
  for (let pass = 0; pass < MAX_OWNED_STEPS; pass += 1) {
    if (operation.isSettled()) return await operation.promise
    await flushOwnedMicrotasks()
  }

  throw new Error(label + ' did not settle without advancing owned time')
}

async function finishOperations(
  fixture: { clock: OwnedTimerClock; operations?: TrackedLaunch[] },
  operations: TrackedLaunch[],
  label: string,
): Promise<LaunchResult[]> {
  for (let pass = 0; pass < MAX_OWNED_STEPS; pass += 1) {
    await flushOwnedMicrotasks()
    if (operations.every(operation => operation.isSettled())) break
    if (!fixture.clock.runNext()) {
      await flushOwnedMicrotasks()
      if (!operations.every(operation => operation.isSettled())) {
        throw new Error(label + ' is waiting without a runnable owned timer')
      }
      break
    }
  }

  if (!operations.every(operation => operation.isSettled())) {
    throw new Error(label + ' did not settle within the owned timer bound')
  }

  const results: LaunchResult[] = []
  for (const operation of operations) results.push(await operation.promise)
  return results
}

async function advanceUntilTitleLookup(
  fixture: LaunchFixture,
  pid: number,
  occurrence: number,
): Promise<void> {
  for (let pass = 0; pass < MAX_OWNED_STEPS; pass += 1) {
    await flushOwnedMicrotasks()
    if (fixture.titleLookups.filter(lookedUpPid => lookedUpPid === pid).length >= occurrence) return
    if (!fixture.clock.runNext()) break
  }

  throw new Error('Owned launch did not reach the requested window-title lookup')
}

function expectedSpawn(executablePath: string, kind: LaunchKind = 'ordinary'): SpawnCall {
  const isLocale = kind === 'locale'
  return {
    command: isLocale ? LOCALE_EXECUTABLE : executablePath,
    args: isLocale ? [executablePath] : [],
    options: {
      detached: true,
      stdio: 'ignore',
      cwd: win32.dirname(executablePath),
      env: { ...FIXTURE_ENV },
    },
  }
}

function endedMessages(fixture: LaunchFixture): SentMessage[] {
  return fixture.sentMessages.filter(message => message.channel === 'game-process-ended')
}

function expectNoKillOrExec(fixture: LaunchFixture): void {
  expect(fixture.killCalls).toEqual([])
  expect(fixture.execCommands).toEqual([])
}

describe('duplicate game launches through the registered game-process IPC callbacks', () => {
  it('blocks a same-path ordinary reentry before the first child emits spawn', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID + 1] })
    try {
      const first = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const firstChild = fixture.children[0]!
      const duplicate = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)

      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(0)

      const duplicateResult = await finishImmediately(duplicate, 'Pending duplicate ordinary launch')
      expect(duplicateResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(duplicateResult.pid).toBeUndefined()

      fixture.emitSpawn(firstChild)
      const [firstResult] = await finishOperations(fixture, [first], 'First ordinary launch')

      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('blocks a same-path locale reentry after ordinary spawn but before ACK', async () => {
    const fixture = createLaunchFixture({ deferTitleLookups: true })
    try {
      const first = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const firstChild = fixture.children[0]!
      fixture.emitSpawn(firstChild)
      await advanceUntilTitleLookup(fixture, FIRST_PID, 1)
      expect(fixture.getGameProcessesCount()).toBe(1)

      const duplicate = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])

      const duplicateResult = await finishImmediately(duplicate, 'Spawned but unacknowledged locale duplicate')
      expect(duplicateResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(duplicateResult.pid).toBeUndefined()

      fixture.releaseTitleLookups()
      const [firstResult] = await finishOperations(fixture, [first], 'First ordinary ACK')

      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('blocks an ordinary reentry while the same-path locale wrapper is pending', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID + 1] })
    try {
      const first = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      const firstWrapper = fixture.children[0]!
      const duplicate = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)

      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH, 'locale')])
      const duplicateResult = await finishImmediately(duplicate, 'Pending ordinary duplicate of locale wrapper')
      expect(duplicateResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(duplicateResult.pid).toBeUndefined()

      fixture.emitSpawn(firstWrapper)
      const [firstResult] = await finishOperations(fixture, [first], 'First locale wrapper ACK')

      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH, 'locale')])
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects ordinary and locale reentries while the acknowledged first child remains active', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID + 1, FIRST_PID + 2] })
    try {
      const first = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const firstChild = fixture.children[0]!
      fixture.emitSpawn(firstChild)
      const [firstResult] = await finishOperations(fixture, [first], 'First active ordinary launch')
      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)

      const ordinaryDuplicate = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const localeDuplicate = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)

      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      const ordinaryResult = await finishImmediately(ordinaryDuplicate, 'Active ordinary duplicate')
      const localeResult = await finishImmediately(localeDuplicate, 'Active locale duplicate')
      expect(ordinaryResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(localeResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(ordinaryResult.pid).toBeUndefined()
      expect(localeResult.pid).toBeUndefined()
      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('allows a same-path retry after pre-ACK error and ignores late callbacks from the failed child', async () => {
    const fixture = createLaunchFixture({
      pids: [FIRST_PID, FIRST_PID],
      deferTitleLookups: true,
    })
    try {
      const failedLaunch = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const failedChild = fixture.children[0]!
      fixture.emitSpawn(failedChild)
      await advanceUntilTitleLookup(fixture, FIRST_PID, 1)
      fixture.emitError(failedChild, new Error('Controlled pre-ACK spawn failure'))
      fixture.releaseTitleLookups()

      const [failedResult] = await finishOperations(fixture, [failedLaunch], 'Pre-ACK failed launch')
      expect(failedResult).toMatchObject({
        success: false,
        error: 'Controlled pre-ACK spawn failure',
      })
      expect(failedResult.pid).toBeUndefined()
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toEqual([])

      const reopened = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const reopenedChild = fixture.children[1]!
      fixture.emitSpawn(reopenedChild)
      await advanceUntilTitleLookup(fixture, FIRST_PID, 2)
      fixture.releaseTitleLookups()
      const [reopenedResult] = await finishOperations(fixture, [reopened], 'Reopened ordinary launch')

      expect(reopenedResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(GAME_A_PATH),
      ])
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitError(failedChild, new Error('Late error from the failed child'))
      fixture.emitExit(failedChild)
      fixture.emitExit(failedChild)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toEqual([])

      fixture.emitExit(reopenedChild)
      fixture.emitExit(reopenedChild)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)
      expect(endedMessages(fixture)[0]?.payload).toMatchObject({
        pid: FIRST_PID,
        executablePath: GAME_A_PATH,
      })
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('allows a same-path retry after real exit and ignores duplicate old-child exit callbacks', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID + 1] })
    try {
      const first = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const firstChild = fixture.children[0]!
      fixture.emitSpawn(firstChild)
      const [firstResult] = await finishOperations(fixture, [first], 'First acknowledged launch')
      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })

      fixture.emitExit(firstChild)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)

      const reopened = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const reopenedChild = fixture.children[1]!
      fixture.emitSpawn(reopenedChild)
      const [reopenedResult] = await finishOperations(fixture, [reopened], 'Launch after real exit')

      expect(reopenedResult).toMatchObject({
        success: true,
        pid: FIRST_PID + 1,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(reopenedResult.pid).not.toBe(firstResult.pid)
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitExit(firstChild)
      fixture.emitExit(firstChild)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toHaveLength(1)

      fixture.emitExit(reopenedChild)
      fixture.emitExit(reopenedChild)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(2)
      expect(endedMessages(fixture).map(message => message.payload)).toEqual([
        expect.objectContaining({ pid: FIRST_PID, executablePath: GAME_A_PATH }),
        expect.objectContaining({ pid: FIRST_PID + 1, executablePath: GAME_A_PATH }),
      ])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('allows distinct literal paths to launch in parallel with their normal arguments and working directories', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID + 1] })
    try {
      const launchA = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const launchB = fixture.startOrdinary(GAME_B_PATH, GAME_B_NAME)
      const childA = fixture.children[0]!
      const childB = fixture.children[1]!

      expect(fixture.spawnCalls).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(GAME_B_PATH),
      ])

      fixture.emitSpawn(childA)
      fixture.emitSpawn(childB)
      const [resultA, resultB] = await finishOperations(
        fixture,
        [launchA, launchB],
        'Parallel distinct-path launches',
      )

      expect(resultA).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(resultB).toMatchObject({
        success: true,
        pid: FIRST_PID + 1,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(2)
      expect(fixture.spawnCalls).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(GAME_B_PATH),
      ])
      expect(fixture.titleLookups).toEqual([FIRST_PID, FIRST_PID + 1])

      fixture.emitExit(childA)
      expect(fixture.getGameProcessesCount()).toBe(1)
      fixture.emitExit(childA)
      expect(endedMessages(fixture)).toHaveLength(1)

      fixture.emitExit(childB)
      expect(fixture.getGameProcessesCount()).toBe(0)
      fixture.emitExit(childB)
      expect(endedMessages(fixture)).toHaveLength(2)
      expect(endedMessages(fixture).map(message => message.payload)).toEqual([
        expect.objectContaining({ pid: FIRST_PID, executablePath: GAME_A_PATH }),
        expect.objectContaining({ pid: FIRST_PID + 1, executablePath: GAME_B_PATH }),
      ])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })
})
