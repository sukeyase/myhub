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

type ResolverCall = {
  command: string
  args: string[]
  options: ExecFileOptions
}

type ResolverReply = 'success' | 'exec-error' | 'invalid-json' | 'missing-target'

type TimerRecord = {
  dueAt: number
  callback: () => void
}

type ShortcutFixture = {
  child: EventEmitter & { pid: number; unref: () => EventEmitter }
  fileSystemPaths: string[]
  resolverCalls: ResolverCall[]
  shellFallbackCalls: string[]
  spawnCalls: SpawnCall[]
  sentMessages: Array<{ channel: string; payload: unknown }>
  timers: OwnedTimerClock
  start: (shortcutPath: string) => Promise<LaunchResult>
  isHandlerSettled: () => boolean
  getProcessEnvironment: () => Record<string, string>
  getGameProcessesCount: () => number
  cleanup: () => Promise<void>
}

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const FIXED_START_TIME = Date.UTC(2026, 9, 22, 0, 0, 0)
const FIXTURE_ENV = {
  GRM_OWNED_GAME_PROCESS_FIXTURE: 'shortcut-path-literal',
  GRM_SHORTCUT_LITERAL_PATH: 'pre-existing-fixture-value',
}
const RESOLVER_SCRIPT = '$wshell = New-Object -ComObject WScript.Shell; ' +
  '$shortcut = $wshell.CreateShortcut($env:GRM_SHORTCUT_LITERAL_PATH); ' +
  '$result = @{ TargetPath = $shortcut.TargetPath; ' +
  'WorkingDirectory = $shortcut.WorkingDirectory; ' +
  'Arguments = $shortcut.Arguments }; ' +
  '$result | ConvertTo-Json'
const TARGET_PATH = 'C:\\owned\\games\\Shortcut Sample\\game.exe'
const WORKING_DIRECTORY = 'C:\\owned\\games\\Shortcut Sample'
const GAME_NAME = 'Owned Shortcut Path Fixture'
const GAME_WINDOW_TITLE = 'Owned Shortcut Path Fixture Window'
const NORMAL_PID = 8421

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
      if (executed >= 16) {
        throw new Error('Owned timer advance exceeded its 16-callback bound')
      }

      executed += 1
      this.elapsedMs = next.timer.dueAt
      this.timers.delete(next.id)
      next.timer.callback()
    }

    this.elapsedMs = targetTime
  }

  drainBounded(maxCallbacks = 16): void {
    let executed = 0
    while (this.timers.size > 0) {
      if (executed >= maxCallbacks) {
        this.clearAll()
        throw new Error('Owned timer cleanup exceeded its callback bound')
      }
      executed += 1
      const next = this.nextTimer(Number.POSITIVE_INFINITY)
      if (!next) break
      this.elapsedMs = Math.max(this.elapsedMs, next.timer.dueAt)
      this.timers.delete(next.id)
      next.timer.callback()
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

function createShortcutFixture(
  shortcutPath: string,
  resolverReplies: ResolverReply[] = [],
  targetExists = true,
): ShortcutFixture {
  const timers = new OwnedTimerClock()
  const child = new OwnedChildProcess(NORMAL_PID)
  const fileSystemPaths: string[] = []
  const resolverCalls: ResolverCall[] = []
  const shellFallbackCalls: string[] = []
  const spawnCalls: SpawnCall[] = []
  const sentMessages: Array<{ channel: string; payload: unknown }> = []
  const handlers = new Map<string, Handler>()
  const virtualFiles = new Set([shortcutPath])
  if (targetExists) virtualFiles.add(TARGET_PATH)
  const processEnvironment = { ...FIXTURE_ENV }
  let handlerPromise: Promise<LaunchResult> | undefined
  let handlerSettled = false

  const fileSystemMock = new Proxy({
    existsSync(candidate: unknown): boolean {
      fileSystemPaths.push(String(candidate))
      if (candidate === TARGET_PATH && !targetExists) return false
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
      if (pidToInspect !== NORMAL_PID) {
        throw new Error('Unexpected fixture PID lookup: ' + String(pidToInspect))
      }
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

  const completeShortcutResolution = (
    call: ResolverCall,
    callback: ExecCallback,
  ): void => {
    resolverCalls.push(call)
    const reply = resolverReplies[resolverCalls.length - 1] || 'success'
    if (reply === 'exec-error') {
      callback(new Error('Owned fixture resolver error'), '', '')
      return
    }

    if (reply === 'invalid-json') {
      callback(null, 'Owned fixture invalid JSON', '')
      return
    }

    callback(null, JSON.stringify({
      TargetPath: reply === 'missing-target' ? '' : TARGET_PATH,
      WorkingDirectory: WORKING_DIRECTORY,
      Arguments: '',
    }), '')
  }

  const childProcessMock = new Proxy({
    spawn(command: string, args: string[], options: SpawnOptions): OwnedChildProcess {
      if (command !== TARGET_PATH) {
        throw new Error('Blocked non-fixture spawn command: ' + command)
      }
      spawnCalls.push({
        command,
        args: [...args],
        options: { ...options, env: { ...options.env } },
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
      completeShortcutResolution({
        command,
        args: [...args],
        options: { ...options, env: { ...options.env } },
      }, callback)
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
      if (value === undefined) super(timers.now())
      else super(value)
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
        env: processEnvironment,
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

    const start = (path: string): Promise<LaunchResult> => {
      const handler = handlers.get('launch-game')
      if (!handler) throw new Error('The real registration did not capture launch-game')

      handlerPromise = Promise.resolve(handler({}, path, GAME_NAME)) as Promise<LaunchResult>
      handlerSettled = false
      const currentHandlerPromise = handlerPromise
      void handlerPromise.then(
        () => { if (handlerPromise === currentHandlerPromise) handlerSettled = true },
        () => { if (handlerPromise === currentHandlerPromise) handlerSettled = true },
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
      fileSystemPaths,
      resolverCalls,
      shellFallbackCalls,
      spawnCalls,
      sentMessages,
      timers,
      start,
      isHandlerSettled: () => handlerSettled,
      getProcessEnvironment: () => ({ ...processEnvironment }),
      getGameProcessesCount: service.getGameProcessesCount,
      cleanup,
    }
  } catch (error) {
    timers.clearAll()
    child.removeAllListeners()
    throw error
  }
}

async function runPublicShortcutLaunch(
  fixture: ShortcutFixture,
  shortcutPath: string,
): Promise<LaunchResult> {
  const launchPromise = fixture.start(shortcutPath)
  let ready = false
  for (let pass = 0; pass < 12; pass += 1) {
    await Promise.resolve()
    await Promise.resolve()
    if (
      fixture.spawnCalls.length === 1 &&
      fixture.timers.pendingDelays().length === 1 &&
      fixture.timers.pendingDelays()[0] === 1000
    ) {
      ready = true
      break
    }
  }
  if (!ready) {
    throw new Error('The public shortcut handler did not reach the captured spawn and owned timer')
  }

  fixture.child.emit('spawn')
  fixture.timers.advanceBy(1000)
  for (let pass = 0; pass < 12 && !fixture.isHandlerSettled(); pass += 1) {
    await Promise.resolve()
    await Promise.resolve()
  }
  if (!fixture.isHandlerSettled()) {
    throw new Error('Public shortcut handler did not settle after bounded fake-time advancement')
  }
  return await launchPromise
}

function expectResolverDataSeparation(fixture: ShortcutFixture, shortcutPath: string, index = 0): void {
  const resolverCall = fixture.resolverCalls[index]
  if (!resolverCall) throw new Error('The fixture captured no shortcut resolver call')

  expect(resolverCall).toEqual({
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
        GRM_SHORTCUT_LITERAL_PATH: shortcutPath,
      },
    },
  })
  expect(resolverCall.args[3]).not.toContain(shortcutPath)
  expect(fixture.getProcessEnvironment()).toEqual(FIXTURE_ENV)
}

async function expectSuccessfulLiteralPath(shortcutPath: string): Promise<void> {
  const fixture = createShortcutFixture(shortcutPath)
  try {
    const result = await runPublicShortcutLaunch(fixture, shortcutPath)

    expect(fixture.fileSystemPaths).toEqual([shortcutPath, TARGET_PATH])
    expect(fixture.resolverCalls).toHaveLength(1)
    expectResolverDataSeparation(fixture, shortcutPath)
    expect(fixture.shellFallbackCalls).toEqual([])
    expect(fixture.spawnCalls).toEqual([{
      command: TARGET_PATH,
      args: [],
      options: {
        detached: true,
        stdio: 'ignore',
        cwd: WORKING_DIRECTORY,
        env: FIXTURE_ENV,
      },
    }])
    expect(result).toEqual({
      success: true,
      pid: NORMAL_PID,
      windowTitles: [GAME_WINDOW_TITLE],
    })
    expect(fixture.getGameProcessesCount()).toBe(1)
    expect(fixture.sentMessages.filter(message => message.channel === 'game-process-ended')).toEqual([])
  } finally {
    await fixture.cleanup()
  }
}

async function expectResolutionFailure(shortcutPath: string, reply: ResolverReply): Promise<void> {
  const fixture = createShortcutFixture(shortcutPath, [reply])
  try {
    const result = await fixture.start(shortcutPath)

    expect(result).toEqual({ success: false, error: 'SHORTCUT_RESOLUTION_FAILED' })
    expect(fixture.fileSystemPaths).toEqual([shortcutPath])
    expect(fixture.resolverCalls).toHaveLength(1)
    expectResolverDataSeparation(fixture, shortcutPath)
    expect(fixture.spawnCalls).toEqual([])
    expect(fixture.shellFallbackCalls).toEqual([])
    expect(fixture.timers.pendingDelays()).toEqual([])
    expect(fixture.getGameProcessesCount()).toBe(0)
  } finally {
    await fixture.cleanup()
  }
}

describe('literal .lnk paths through the registered launch-game callback', () => {
  it('passes an ordinary shortcut path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\sample.lnk')
  })

  it('passes spaces and Chinese path text as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\中文 资料\\sample.lnk')
  })

  it('passes a dollar-bearing shortcut path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\$literal-name\\sample.lnk')
  })

  it('passes a PowerShell subexpression-shaped path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\$(1 + 1)\\sample.lnk')
  })

  it('passes a backtick-bearing shortcut path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\back`tick\\sample.lnk')
  })

  it('passes a single-quote-bearing shortcut path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath("C:\\owned\\shortcuts\\driver's choice\\sample.lnk")
  })

  it('passes a percent-bearing shortcut path as independent resolver data', async () => {
    await expectSuccessfulLiteralPath('C:\\owned\\shortcuts\\100% owned\\sample.lnk')
  })

  it('returns a bounded failure when the resolver reports an error', async () => {
    await expectResolutionFailure('C:\\owned\\shortcuts\\resolver-error.lnk', 'exec-error')
  })

  it('returns a bounded failure when the resolver emits invalid JSON', async () => {
    await expectResolutionFailure('C:\\owned\\shortcuts\\invalid-json.lnk', 'invalid-json')
  })

  it('returns a bounded failure when the resolver has no target path', async () => {
    await expectResolutionFailure('C:\\owned\\shortcuts\\missing-target.lnk', 'missing-target')
  })

  it('returns a bounded failure when the resolved target file is absent', async () => {
    const shortcutPath = 'C:\\owned\\shortcuts\\absent-target-file.lnk'
    const fixture = createShortcutFixture(shortcutPath, ['success'], false)
    try {
      const result = await fixture.start(shortcutPath)

      expect(result).toEqual({ success: false, error: 'SHORTCUT_RESOLUTION_FAILED' })
      expect(fixture.fileSystemPaths).toEqual([shortcutPath, TARGET_PATH])
      expect(fixture.resolverCalls).toHaveLength(1)
      expectResolverDataSeparation(fixture, shortcutPath)
      expect(fixture.spawnCalls).toEqual([])
      expect(fixture.shellFallbackCalls).toEqual([])
      expect(fixture.timers.pendingDelays()).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(0)
    } finally {
      await fixture.cleanup()
    }
  })

  it('releases the launch reservation after failure so the same shortcut can be retried', async () => {
    const shortcutPath = 'C:\\owned\\shortcuts\\retry.lnk'
    const fixture = createShortcutFixture(shortcutPath, ['exec-error', 'success'])
    try {
      const firstResult = await fixture.start(shortcutPath)
      expect(firstResult).toEqual({ success: false, error: 'SHORTCUT_RESOLUTION_FAILED' })
      expect(fixture.spawnCalls).toEqual([])
      expect(fixture.shellFallbackCalls).toEqual([])
      expect(fixture.getGameProcessesCount()).toBe(0)

      const retryResult = await runPublicShortcutLaunch(fixture, shortcutPath)

      expect(fixture.fileSystemPaths).toEqual([shortcutPath, shortcutPath, TARGET_PATH])
      expect(fixture.resolverCalls).toHaveLength(2)
      expectResolverDataSeparation(fixture, shortcutPath, 0)
      expectResolverDataSeparation(fixture, shortcutPath, 1)
      expect(fixture.shellFallbackCalls).toEqual([])
      expect(fixture.spawnCalls).toEqual([{
        command: TARGET_PATH,
        args: [],
        options: {
          detached: true,
          stdio: 'ignore',
          cwd: WORKING_DIRECTORY,
          env: FIXTURE_ENV,
        },
      }])
      expect(retryResult).toEqual({
        success: true,
        pid: NORMAL_PID,
        windowTitles: [GAME_WINDOW_TITLE],
      })
      expect(fixture.getGameProcessesCount()).toBe(1)
    } finally {
      await fixture.cleanup()
    }
  })
})
