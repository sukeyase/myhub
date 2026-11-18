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
  missingOnFirstExists?: string[]
  throwOnFirstSpawn?: boolean
  throwTitlePids?: number[]
  deferredTitlePids?: number[]
}

type LaunchFixture = {
  children: OwnedChildProcess[]
  spawnAttempts: SpawnCall[]
  spawnCalls: SpawnCall[]
  killCalls: KillCall[]
  execCommands: string[]
  sentMessages: SentMessage[]
  titleLookups: number[]
  clock: OwnedTimerClock
  startOrdinary: (executablePath: string, gameName?: string, launchConfig?: unknown) => TrackedLaunch
  startLocale: (executablePath: string, localeExecutablePath?: string, gameName?: string) => TrackedLaunch
  emitSpawn: (child: OwnedChildProcess) => void
  emitExit: (child: OwnedChildProcess) => void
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
const CUSTOM_WORKING_DIRECTORY = 'C:\\owned\\working'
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
  const spawnAttempts: SpawnCall[] = []
  const spawnCalls: SpawnCall[] = []
  const killCalls: KillCall[] = []
  const execCommands: string[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: number[] = []
  const handlers = new Map<string, Handler>()
  const operations: TrackedLaunch[] = []
  const titleGates: PendingTitleGate[] = []
  const configuredPids = options.pids || []
  const missingOnFirstExists = new Set(options.missingOnFirstExists || [])
  const throwingTitlePids = new Set(options.throwTitlePids || [])
  const deferredTitlePids = new Set(options.deferredTitlePids || [])
  const virtualFiles = new Set([GAME_A_PATH, GAME_B_PATH, LOCALE_EXECUTABLE])
  let throwOnFirstSpawn = options.throwOnFirstSpawn === true
  let releaseFutureTitleLookups = false

  const fileSystemMock = new Proxy({
    existsSync(candidate: unknown): boolean {
      if (typeof candidate !== 'string') {
        throw new Error('Unexpected virtual fs.existsSync path: ' + String(candidate))
      }
      if (missingOnFirstExists.delete(candidate)) return false
      if (!virtualFiles.has(candidate)) {
        throw new Error('Unexpected virtual fs.existsSync path: ' + candidate)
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
      if (throwingTitlePids.delete(pidToInspect)) {
        return Promise.reject(new Error('Controlled window-title failure'))
      }
      if (!deferredTitlePids.has(pidToInspect)) {
        return Promise.resolve([GAME_WINDOW_TITLE])
      }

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
      const spawnAttempt: SpawnCall = {
        command,
        args: [...args],
        options: {
          ...spawnOptions,
          env: { ...spawnOptions.env },
        },
      }
      spawnAttempts.push(spawnAttempt)
      if (throwOnFirstSpawn) {
        throwOnFirstSpawn = false
        throw new Error('Controlled synchronous nativeSpawn failure')
      }

      const childIndex = children.length
      const pid = configuredPids[childIndex] ?? (FIRST_PID + childIndex)
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new Error('Owned fixture requires a positive safe-integer PID')
      }

      const child = new OwnedChildProcess(pid, killCalls)
      children.push(child)
      spawnCalls.push(spawnAttempt)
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
    spawnAttempts,
    spawnCalls,
    killCalls,
    execCommands,
    sentMessages,
    titleLookups,
    clock,
    startOrdinary: (executablePath, gameName = GAME_A_NAME, launchConfig) => (
      invoke('launch-game', executablePath, gameName, launchConfig)
    ),
    startLocale: (executablePath, localeExecutablePath = LOCALE_EXECUTABLE, gameName = GAME_A_NAME) => (
      invoke('launch-game-with-locale', localeExecutablePath, executablePath, gameName)
    ),
    emitSpawn: child => child.emitSpawn(),
    emitExit: child => child.emitExit(),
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

function expectedSpawn(
  executablePath: string,
  kind: LaunchKind = 'ordinary',
  ordinaryArgs: string[] = [],
  workingDirectory = win32.dirname(executablePath),
): SpawnCall {
  const isLocale = kind === 'locale'
  return {
    command: isLocale ? LOCALE_EXECUTABLE : executablePath,
    args: isLocale ? [executablePath] : ordinaryArgs,
    options: {
      detached: true,
      stdio: 'ignore',
      cwd: workingDirectory,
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

async function verifyMissingFileReleasesReservation(
  kind: LaunchKind,
  missingPath: string,
): Promise<void> {
  const fixture = createLaunchFixture({ missingOnFirstExists: [missingPath] })
  try {
    const failed = kind === 'ordinary'
      ? fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      : fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
    const [failure] = await finishOperations(fixture, [failed], 'Missing-file launch')

    expect(failure?.success).toBe(false)
    expect(failure?.error).toBe(kind === 'ordinary'
      ? '游戏文件不存在'
      : '转区工具不存在: ' + LOCALE_EXECUTABLE)
    expect(fixture.spawnAttempts).toEqual([])
    expect(fixture.getGameProcessesCount()).toBe(0)

    const reopened = kind === 'ordinary'
      ? fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      : fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
    const child = fixture.children[0]!
    fixture.emitSpawn(child)
    const [result] = await finishOperations(fixture, [reopened], 'Launch after file recovery')

    expect(result).toMatchObject({ success: true, pid: FIRST_PID })
    expect(fixture.spawnCalls).toEqual([
      expectedSpawn(GAME_A_PATH, kind),
    ])
    expect(fixture.getGameProcessesCount()).toBe(1)
    fixture.emitExit(child)
    expect(fixture.getGameProcessesCount()).toBe(0)
    expect(endedMessages(fixture)).toHaveLength(1)
    expectNoKillOrExec(fixture)
  } finally {
    await fixture.cleanup()
  }
}

describe('same-path game launch reservation through registered service callbacks', () => {
  it('releases the owned reservation after synchronous nativeSpawn throws', async () => {
    const fixture = createLaunchFixture({ throwOnFirstSpawn: true })
    try {
      const failed = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const failure = await finishImmediately(failed, 'Synchronous nativeSpawn failure')

      expect(failure).toMatchObject({
        success: false,
        error: 'Controlled synchronous nativeSpawn failure',
      })
      expect(failure.pid).toBeUndefined()
      expect(fixture.spawnAttempts).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.spawnCalls).toEqual([])
      expect(fixture.children).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(0)

      const reopened = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const child = fixture.children[0]!
      fixture.emitSpawn(child)
      const [result] = await finishOperations(fixture, [reopened], 'Launch after synchronous spawn failure')

      expect(result).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnAttempts).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(GAME_A_PATH),
      ])
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitExit(child)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('releases reservations after ordinary-file and locale-tool existence failures', async () => {
    await verifyMissingFileReleasesReservation('ordinary', GAME_A_PATH)
    await verifyMissingFileReleasesReservation('locale', LOCALE_EXECUTABLE)
  })

  it('rejects invalid direct configurations before spawn and preserves valid args and cwd', async () => {
    const fixture = createLaunchFixture()
    try {
      const owner = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const ownerChild = fixture.children[0]!
      const invalidWhilePending = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME, {
        version: 1,
        mode: 'direct',
        extraArgs: '--not-an-array',
        workingDirectory: { mode: 'resource' },
      })
      const invalidPendingResult = await finishImmediately(
        invalidWhilePending,
        'Invalid direct configuration while another launch owns the path',
      )
      expect(invalidPendingResult).toMatchObject({
        success: false,
        error: 'INVALID_GAME_LAUNCH_CONFIG',
      })

      const duplicateWhilePending = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const pendingDuplicateResult = await finishImmediately(
        duplicateWhilePending,
        'Pending duplicate after an unowned validation failure',
      )
      expect(pendingDuplicateResult).toMatchObject({
        success: false,
        error: 'GAME_ALREADY_RUNNING',
      })
      expect(pendingDuplicateResult.pid).toBeUndefined()
      expect(fixture.spawnAttempts).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(0)

      fixture.emitSpawn(ownerChild)
      const [ownerResult] = await finishOperations(fixture, [owner], 'Reservation owner launch')
      expect(ownerResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)
      fixture.emitExit(ownerChild)
      expect(fixture.getGameProcessesCount()).toBe(0)

      const invalidConfigurations: Array<{ value: unknown; error: string }> = [
        {
          value: {
            version: 1,
            mode: 'direct',
            extraArgs: '--not-an-array',
            workingDirectory: { mode: 'resource' },
          },
          error: 'INVALID_GAME_LAUNCH_CONFIG',
        },
        {
          value: {
            version: 1,
            mode: 'direct',
            extraArgs: [],
            workingDirectory: { mode: 'custom', path: 'relative\\workdir' },
          },
          error: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY',
        },
        {
          value: {
            version: 1,
            mode: 'tool',
            extraArgs: [],
            workingDirectory: { mode: 'resource' },
          },
          error: 'INVALID_GAME_LAUNCH_CONFIG',
        },
      ]

      for (const [index, invalid] of invalidConfigurations.entries()) {
        const operation = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME, invalid.value)
        const result = await finishImmediately(operation, 'Invalid direct configuration ' + index)
        expect(result).toMatchObject({ success: false, error: invalid.error })
        expect(result.pid).toBeUndefined()
      }
      expect(fixture.spawnAttempts).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(0)

      const config = {
        version: 1,
        mode: 'direct',
        extraArgs: ['--profile', 'two words'],
        workingDirectory: { mode: 'custom', path: CUSTOM_WORKING_DIRECTORY },
      }
      const launch = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME, config)
      const child = fixture.children[1]!
      fixture.emitSpawn(child)
      const [result] = await finishOperations(fixture, [launch], 'Valid configured direct launch')

      expect(result).toMatchObject({
        success: true,
        pid: FIRST_PID + 1,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(
          GAME_A_PATH,
          'ordinary',
          ['--profile', 'two words'],
          CUSTOM_WORKING_DIRECTORY,
        ),
      ])
      expect(fixture.getGameProcessesCount()).toBe(1)
      fixture.emitExit(child)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(2)
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('blocks a duplicate active locale wrapper until its real exit and ignores stale exit callbacks', async () => {
    const fixture = createLaunchFixture({ pids: [FIRST_PID, FIRST_PID] })
    try {
      const first = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      const firstWrapper = fixture.children[0]!
      fixture.emitSpawn(firstWrapper)
      const [firstResult] = await finishOperations(fixture, [first], 'First locale wrapper ACK')
      expect(firstResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)

      const duplicate = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      const duplicateResult = await finishImmediately(duplicate, 'Active same-path locale duplicate')
      expect(duplicateResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(duplicateResult.pid).toBeUndefined()
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH, 'locale')])
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitExit(firstWrapper)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)

      const reopened = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      const reopenedWrapper = fixture.children[1]!
      fixture.emitSpawn(reopenedWrapper)
      const [reopenedResult] = await finishOperations(fixture, [reopened], 'Locale launch after wrapper exit')
      expect(reopenedResult).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitExit(firstWrapper)
      fixture.emitExit(firstWrapper)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toHaveLength(1)

      fixture.emitExit(reopenedWrapper)
      fixture.emitExit(reopenedWrapper)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(2)
      expect(endedMessages(fixture).map(message => message.payload)).toEqual([
        expect.objectContaining({ pid: FIRST_PID, executablePath: GAME_A_PATH }),
        expect.objectContaining({ pid: FIRST_PID, executablePath: GAME_A_PATH }),
      ])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps a title-query failure acknowledged and active until the child exits', async () => {
    const fixture = createLaunchFixture({
      pids: [FIRST_PID, FIRST_PID + 1],
      throwTitlePids: [FIRST_PID],
    })
    try {
      const first = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const firstChild = fixture.children[0]!
      fixture.emitSpawn(firstChild)
      const [firstResult] = await finishOperations(fixture, [first], 'Launch with failed title lookup')

      expect(firstResult).toMatchObject({ success: true, pid: FIRST_PID })
      expect(firstResult.windowTitles).toBeUndefined()
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(fixture.titleLookups).toEqual([FIRST_PID])

      const duplicate = fixture.startLocale(GAME_A_PATH, LOCALE_EXECUTABLE, GAME_A_NAME)
      const duplicateResult = await finishImmediately(duplicate, 'Active duplicate after title-query error')
      expect(duplicateResult).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })
      expect(duplicateResult.pid).toBeUndefined()
      expect(fixture.spawnCalls).toEqual([expectedSpawn(GAME_A_PATH)])
      expect(fixture.getGameProcessesCount()).toBe(1)

      fixture.emitExit(firstChild)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(1)

      const reopened = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const reopenedChild = fixture.children[1]!
      fixture.emitSpawn(reopenedChild)
      const [reopenedResult] = await finishOperations(fixture, [reopened], 'Launch after title-query failure')

      expect(reopenedResult).toMatchObject({
        success: true,
        pid: FIRST_PID + 1,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)
      fixture.emitExit(reopenedChild)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture)).toHaveLength(2)
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })

  it('allows a different-path locale launch to finish while an ordinary launch holds its title gate', async () => {
    const fixture = createLaunchFixture({
      pids: [FIRST_PID, FIRST_PID + 1],
      deferredTitlePids: [FIRST_PID],
    })
    try {
      const launchA = fixture.startOrdinary(GAME_A_PATH, GAME_A_NAME)
      const childA = fixture.children[0]!
      fixture.emitSpawn(childA)
      await advanceUntilTitleLookup(fixture, FIRST_PID, 1)
      expect(fixture.getGameProcessesCount()).toBe(1)

      const launchB = fixture.startLocale(GAME_B_PATH, LOCALE_EXECUTABLE, GAME_B_NAME)
      const childB = fixture.children[1]!
      fixture.emitSpawn(childB)
      const [resultB] = await finishOperations(fixture, [launchB], 'Distinct-path locale launch')

      expect(resultB).toMatchObject({
        success: true,
        pid: FIRST_PID + 1,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.spawnCalls).toEqual([
        expectedSpawn(GAME_A_PATH),
        expectedSpawn(GAME_B_PATH, 'locale'),
      ])
      expect(fixture.getGameProcessesCount()).toBe(2)
      fixture.emitExit(childB)
      expect(fixture.getGameProcessesCount()).toBe(1)
      expect(endedMessages(fixture)).toHaveLength(1)

      fixture.releaseTitleLookups()
      const [resultA] = await finishOperations(fixture, [launchA], 'Held ordinary launch after locale exit')
      expect(resultA).toMatchObject({
        success: true,
        pid: FIRST_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)
      fixture.emitExit(childA)
      expect(fixture.getGameProcessesCount()).toBe(0)
      expect(endedMessages(fixture).map(message => message.payload)).toEqual([
        expect.objectContaining({ pid: FIRST_PID + 1, executablePath: GAME_B_PATH }),
        expect.objectContaining({ pid: FIRST_PID, executablePath: GAME_A_PATH }),
      ])
      expectNoKillOrExec(fixture)
    } finally {
      await fixture.cleanup()
    }
  })
})
