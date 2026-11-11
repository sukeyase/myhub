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
type ExecCallback = (error: Error | null, stdout: string, stderr: string) => void
type ExecFileOptions = {
  shell: boolean
  windowsHide: boolean
  env: Record<string, string>
}

type ResolverCall = {
  command: string
  args: string[]
  options: ExecFileOptions
}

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
const FIXTURE_ENV = {
  GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned',
  GRM_SHORTCUT_LITERAL_PATH: 'pre-existing-fixture-value',
}
const SHORTCUT_PATH = 'C:\\owned\\shortcuts\\sample.lnk'
const TARGET_PATH = 'C:\\owned\\games\\Sample Game\\game.exe'
const WORKING_DIRECTORY = 'C:\\owned\\games\\Sample Game'
const GAME_NAME = 'Owned Shortcut Game'
const GAME_WINDOW_TITLE = 'Owned Shortcut Game Window'
const NORMAL_PID = 4312
const RESOLVER_SCRIPT = '$wshell = New-Object -ComObject WScript.Shell; ' +
  '$shortcut = $wshell.CreateShortcut($env:GRM_SHORTCUT_LITERAL_PATH); ' +
  '$result = @{ TargetPath = $shortcut.TargetPath; ' +
  'WorkingDirectory = $shortcut.WorkingDirectory; ' +
  'Arguments = $shortcut.Arguments }; ' +
  '$result | ConvertTo-Json'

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
  constructor(readonly pid: number) {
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

type ShortcutFixture = {
  child: OwnedChildProcess
  resolverCalls: ResolverCall[]
  shellFallbackCalls: string[]
  spawnCalls: SpawnCall[]
  sentMessages: SentMessage[]
  titleLookups: unknown[]
  timers: OwnedTimerClock
  start: (channel: string, ...args: unknown[]) => Promise<LaunchResult>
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

function createShortcutFixture(argumentsValue: string): ShortcutFixture {
  const timers = new OwnedTimerClock()
  const child = new OwnedChildProcess(NORMAL_PID)
  const resolverCalls: ResolverCall[] = []
  const shellFallbackCalls: string[] = []
  const spawnCalls: SpawnCall[] = []
  const sentMessages: SentMessage[] = []
  const titleLookups: unknown[] = []
  const handlers = new Map<string, Handler>()
  const virtualFiles = new Set([SHORTCUT_PATH, TARGET_PATH])
  let handlerPromise: Promise<LaunchResult> | undefined
  let handlerSettled = false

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

  const childProcessMock = new Proxy({
    spawn(command: string, args: string[], options: SpawnOptions): OwnedChildProcess {
      if (command !== TARGET_PATH) {
        throw new Error('Unexpected external spawn command: ' + command)
      }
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
    exec(command: string, callback: ExecCallback): void {
      shellFallbackCalls.push(command)
      callback(new Error('Blocked fixture shell fallback'), '', '')
    },
    execFile(
      command: string,
      args: string[],
      options: ExecFileOptions,
      callback: ExecCallback,
    ): void {
      resolverCalls.push({
        command,
        args: [...args],
        options: { ...options, env: { ...options.env } },
      })
      callback(null, JSON.stringify({
        TargetPath: TARGET_PATH,
        WorkingDirectory: WORKING_DIRECTORY,
        Arguments: argumentsValue,
      }), '')
    },
  }, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'symbol') return undefined
      return () => {
        throw new Error('Blocked fixture child_process operation: ' + String(property))
      }
    },
  })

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

  try {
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
      if (handlerPromise) throw new Error('A shortcut fixture can invoke only one public handler')
      const handler = handlers.get(channel)
      if (!handler) throw new Error('The real registration did not capture ' + channel)

      handlerPromise = Promise.resolve(handler({}, ...args)) as Promise<LaunchResult>
      void handlerPromise.then(
        () => { handlerSettled = true },
        () => { handlerSettled = true },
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

        if (handlerPromise && !handlerSettled) {
          throw new Error('Public launch handler did not settle during bounded fixture cleanup')
        }
        if (handlerPromise) await handlerPromise.catch(() => undefined)
      } finally {
        timers.clearAll()
        child.removeAllListeners()
      }
    }

    return {
      child,
      resolverCalls,
      shellFallbackCalls,
      spawnCalls,
      sentMessages,
      titleLookups,
      timers,
      start,
      isHandlerSettled: () => handlerSettled,
      getGameProcessesCount: service.getGameProcessesCount,
      cleanup,
    }
  } catch (error) {
    timers.clearAll()
    child.removeAllListeners()
    throw error
  }
}

async function waitForOwnedShortcutSpawn(fixture: ShortcutFixture): Promise<void> {
  for (let pass = 0; pass < 12; pass += 1) {
    await Promise.resolve()
    await Promise.resolve()
    const delays = fixture.timers.pendingDelays()
    if (
      fixture.spawnCalls.length === 1
      && delays.length === 1
      && delays[0] === 1000
    ) {
      return
    }
  }
  throw new Error('The public shortcut launch did not reach its owned spawn and 1000ms timer')
}

async function finishPublicLaunch(
  fixture: ShortcutFixture,
  launchPromise: Promise<LaunchResult>,
): Promise<LaunchResult> {
  for (let pass = 0; pass < 12 && !fixture.isHandlerSettled(); pass += 1) {
    await Promise.resolve()
    await Promise.resolve()
  }
  if (!fixture.isHandlerSettled()) {
    throw new Error('Public shortcut launch handler did not settle after bounded timer advancement')
  }
  return await launchPromise
}

async function runPublicShortcutLaunch(
  fixture: ShortcutFixture,
): Promise<LaunchResult> {
  const launchPromise = fixture.start('launch-game', SHORTCUT_PATH, GAME_NAME)
  await waitForOwnedShortcutSpawn(fixture)
  fixture.child.emit('spawn')
  fixture.timers.advanceBy(1000)
  return await finishPublicLaunch(fixture, launchPromise)
}

function expectShortcutResolverCall(fixture: ShortcutFixture): void {
  expect(fixture.resolverCalls).toEqual([{
    command: 'powershell.exe',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      RESOLVER_SCRIPT,
    ],
    options: {
      shell: false,
      windowsHide: true,
      env: {
        ...FIXTURE_ENV,
        GRM_SHORTCUT_LITERAL_PATH: SHORTCUT_PATH,
      },
    },
  }])
  expect(fixture.resolverCalls[0]?.args[3]).not.toContain(SHORTCUT_PATH)
  expect(fixture.shellFallbackCalls).toEqual([])
}

function expectSuccessfulShortcutLaunch(
  fixture: ShortcutFixture,
  result: LaunchResult,
  expectedArgs: string[],
): void {
  expectShortcutResolverCall(fixture)
  expect(fixture.spawnCalls).toEqual([{
    command: TARGET_PATH,
    args: expectedArgs,
    options: {
      detached: true,
      stdio: 'ignore',
      cwd: WORKING_DIRECTORY,
      env: FIXTURE_ENV,
    },
  }])
  expect(result.success).toBe(true)
  expect(result.pid).toBe(NORMAL_PID)
  expect(result.windowTitles).toEqual([GAME_WINDOW_TITLE])
  expect(fixture.titleLookups).toEqual([NORMAL_PID])
  expect(fixture.getGameProcessesCount()).toBe(1)
  expect(fixture.sentMessages.filter(message => message.channel === 'game-process-ended')).toEqual([])
}

describe('quoted shortcut arguments through the registered launch-game callback', () => {
  it('keeps a quoted configuration path with spaces as one unquoted argument', async () => {
    const fixture = createShortcutFixture('--config "C:/owned/config files/profile.ini" --safe')
    try {
      const result = await runPublicShortcutLaunch(fixture)
      expectSuccessfulShortcutLaunch(
        fixture,
        result,
        ['--config', 'C:/owned/config files/profile.ini', '--safe'],
      )
    } finally {
      await fixture.cleanup()
    }
  })

  it('splits a simple mode pair into its two arguments', async () => {
    const fixture = createShortcutFixture('--mode easy')
    try {
      const result = await runPublicShortcutLaunch(fixture)
      expectSuccessfulShortcutLaunch(fixture, result, ['--mode', 'easy'])
    } finally {
      await fixture.cleanup()
    }
  })

  it('passes empty shortcut Arguments as an empty argument array', async () => {
    const fixture = createShortcutFixture('')
    try {
      const result = await runPublicShortcutLaunch(fixture)
      expectSuccessfulShortcutLaunch(fixture, result, [])
    } finally {
      await fixture.cleanup()
    }
  })

  it('treats repeated spaces and a tab as separators without empty or tab-prefixed arguments', async () => {
    const fixture = createShortcutFixture('--safe  	--log')
    try {
      const result = await runPublicShortcutLaunch(fixture)
      expectSuccessfulShortcutLaunch(fixture, result, ['--safe', '--log'])
    } finally {
      await fixture.cleanup()
    }
  })
})
