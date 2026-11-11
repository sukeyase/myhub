import { EventEmitter } from 'node:events'
import { randomUUID as nodeRandomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve, win32, posix } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GameLaunchConfig, ToolGameLaunchConfigV2 } from '../types/gameLaunchConfig'
import type { GameLaunchToolsV2 } from '../types/gameLaunchTools'

type LaunchResult = { success: boolean; pid?: number; windowTitles?: string[]; error?: string; launchKind?: 'engine' }
type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown> | unknown
type SpawnOptions = { shell?: boolean; detached?: boolean; stdio?: string; cwd?: string; env?: Record<string, string> }
type SpawnCall = { command: string; args: string[]; options: SpawnOptions }
type FakeEntry = {
  kind: 'file' | 'directory'
  bytes: Buffer
  readable: boolean
  mtimeMs: number
  dev: number
  ino: number
}
type StatHook = (count: number, entry: FakeEntry) => void

const SERVICE_PATH = resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const ANCHOR = 'R:\\Owned Mount\\games\\entry.exe'
const KRKR_ENTRY = 'R:\\Owned Mount\\games\\project'
const KRKR_XP3 = 'R:\\Owned Mount\\games\\data.xp3'
const KRKR_TOOL = 'C:\\Owned Tools\\tvpwin64.exe'
const ONS_TOOL = 'C:\\Owned Tools\\onsyuri_v0.7.6_x64_win.exe'
const GAME_NAME = 'Owned engine fixture'
const FIXED_TIME = Date.UTC(2026, 9, 28, 0, 0, 0)

function pathApi() {
  return {
    resolve: win32.resolve,
    normalize: win32.normalize,
    extname: win32.extname,
    dirname: win32.dirname,
    basename: win32.basename,
    join: win32.join,
    parse: win32.parse,
    isAbsolute: win32.isAbsolute,
    win32,
    posix,
  }
}

function fileError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code })
}

class OwnedFileSystem {
  private readonly entries = new Map<string, FakeEntry>()
  private readonly descriptors = new Map<number, string>()
  private readonly statCounts = new Map<string, number>()
  private readonly statHooks = new Map<string, StatHook>()
  private nextDescriptor = 1
  private nextInode = 10
  readonly constants = { R_OK: 4 }

  private key(filePath: string): string {
    return win32.resolve(filePath).toLowerCase()
  }

  addDirectory(filePath: string, readable = true): void {
    this.entries.set(this.key(filePath), {
      kind: 'directory', bytes: Buffer.alloc(0), readable, mtimeMs: 1000, dev: 1, ino: this.nextInode++,
    })
  }

  addFile(filePath: string, content: string | Buffer = 'owned fixture', readable = true): void {
    this.entries.set(this.key(filePath), {
      kind: 'file',
      bytes: Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(content, 'utf8'),
      readable,
      mtimeMs: 1000,
      dev: 1,
      ino: this.nextInode++,
    })
  }

  setReadable(filePath: string, readable: boolean): void {
    const entry = this.entries.get(this.key(filePath))
    if (entry) entry.readable = readable
  }

  setMtime(filePath: string, mtimeMs: number): void {
    const entry = this.entries.get(this.key(filePath))
    if (entry) entry.mtimeMs = mtimeMs
  }

  readStored(filePath: string): Buffer {
    return Buffer.from(this.required(filePath).bytes)
  }

  setStatHook(filePath: string, hook: StatHook): void {
    this.statHooks.set(this.key(filePath), hook)
  }

  private required(filePath: string): FakeEntry {
    const entry = this.entries.get(this.key(filePath))
    if (!entry) throw fileError('ENOENT')
    return entry
  }

  private stats(entry: FakeEntry) {
    return {
      size: entry.kind === 'file' ? entry.bytes.length : 0,
      mtimeMs: entry.mtimeMs,
      dev: entry.dev,
      ino: entry.ino,
      isFile: () => entry.kind === 'file',
      isDirectory: () => entry.kind === 'directory',
    }
  }

  statSync(filePath: string) {
    const key = this.key(filePath)
    const entry = this.required(filePath)
    const count = (this.statCounts.get(key) ?? 0) + 1
    this.statCounts.set(key, count)
    this.statHooks.get(key)?.(count, entry)
    return this.stats(entry)
  }

  existsSync(filePath: string): boolean {
    return this.entries.has(this.key(filePath))
  }

  accessSync(filePath: string): void {
    const entry = this.required(filePath)
    if (!entry.readable) throw fileError('EACCES')
  }

  openSync(filePath: string): number {
    const entry = this.required(filePath)
    if (!entry.readable) throw fileError('EACCES')
    const descriptor = this.nextDescriptor++
    this.descriptors.set(descriptor, this.key(filePath))
    return descriptor
  }

  fstatSync(descriptor: number) {
    const filePath = this.descriptors.get(descriptor)
    if (!filePath) throw fileError('EBADF')
    return this.stats(this.required(filePath))
  }

  readSync(descriptor: number, target: Buffer, offset: number, length: number, position: number): number {
    const filePath = this.descriptors.get(descriptor)
    if (!filePath) throw fileError('EBADF')
    const entry = this.required(filePath)
    const count = Math.max(0, Math.min(length, entry.bytes.length - position))
    entry.bytes.copy(target, offset, position, position + count)
    return count
  }

  closeSync(descriptor: number): void {
    this.descriptors.delete(descriptor)
  }
}

class OwnedTimers {
  private elapsedMs = 0
  private nextId = 1
  private readonly timers = new Map<number, { dueAt: number; callback: () => void }>()

  now(): number {
    return FIXED_TIME + this.elapsedMs
  }

  readonly setTimeout = (callback: () => void, delay = 0): number => {
    const id = this.nextId++
    this.timers.set(id, { dueAt: this.elapsedMs + Math.max(0, delay), callback })
    return id
  }

  readonly clearTimeout = (id: unknown): void => {
    if (typeof id === 'number') this.timers.delete(id)
  }

  advanceBy(milliseconds: number): void {
    const end = this.elapsedMs + milliseconds
    let passes = 0
    while (true) {
      const next = Array.from(this.timers.entries())
        .filter(([, timer]) => timer.dueAt <= end)
        .sort((left, right) => left[1].dueAt - right[1].dueAt || left[0] - right[0])[0]
      if (!next) break
      if (++passes > 64) throw new Error('Owned timer fixture exceeded its bounded callback count')
      this.elapsedMs = next[1].dueAt
      this.timers.delete(next[0])
      next[1].callback()
    }
    this.elapsedMs = end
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

  kill(): boolean {
    return true
  }
}

type RuntimeHarness = {
  fileSystem: OwnedFileSystem
  timers: OwnedTimers
  spawnCalls: SpawnCall[]
  children: OwnedChildProcess[]
  sentMessages: Array<{ channel: string; payload: unknown }>
  settingsRead: ReturnType<typeof vi.fn>
  handlers: Map<string, Handler>
  getGameProcessesCount(): number
  launch(resourcePath: string, config?: GameLaunchConfig | null): Promise<LaunchResult>
  acknowledge(operation: Promise<LaunchResult>, child?: OwnedChildProcess): Promise<LaunchResult>
  flushMicrotasks(): Promise<void>
  cleanup(): void
}

function defaultRegistry(adapterId: 'krkrz-1.4.0r2' | 'onsyuri-0.7.6' | null = 'krkrz-1.4.0r2'): GameLaunchToolsV2 {
  const kind = adapterId === 'onsyuri-0.7.6' ? 'ons' : 'krkr'
  return {
    version: 2,
    profiles: [{ id: 'owned-profile', label: 'Owned engine', kind, executablePath: kind === 'ons' ? ONS_TOOL : KRKR_TOOL, adapterId }],
  }
}

function toolConfig(
  entry: ToolGameLaunchConfigV2['entry'],
  extraArgs: string[] = [],
  workingDirectory: ToolGameLaunchConfigV2['workingDirectory'] = { mode: 'resource' },
): ToolGameLaunchConfigV2 {
  return { version: 2, mode: 'tool', toolId: 'owned-profile', entry, extraArgs: [...extraArgs], workingDirectory }
}

function createRuntime(options: {
  registry?: unknown
  settingsResult?: unknown
  spawnedPid?: number | null
} = {}): RuntimeHarness {
  const timers = new OwnedTimers()
  const fileSystem = new OwnedFileSystem()
  const spawnCalls: SpawnCall[] = []
  const children: OwnedChildProcess[] = []
  const sentMessages: Array<{ channel: string; payload: unknown }> = []
  let nextPid: number | undefined = options.spawnedPid === null ? undefined : options.spawnedPid ?? 4312
  const spawn = vi.fn((command: string, args: string[], spawnOptions: SpawnOptions) => {
    spawnCalls.push({ command, args: [...args], options: { ...spawnOptions, env: { ...(spawnOptions.env ?? {}) } } })
    const child = new OwnedChildProcess(nextPid)
    if (typeof nextPid === 'number') nextPid += 1
    children.push(child)
    return child
  })
  const settingsResult = options.settingsResult ?? ({
    ok: true,
    settings: { game: { launchTools: options.registry ?? defaultRegistry() } },
  })
  const handlers = new Map<string, Handler>()
  const ipcMain = {
    handle(channel: string, handler: Handler) {
      handlers.set(channel, handler)
    },
  }
  const mainWindow = {
    isDestroyed: () => false,
    webContents: {
      send(channel: string, payload: unknown) {
        sentMessages.push({ channel, payload })
      },
    },
  }
  const windowsUtils = {
    getAllWindowTitlesByPID: vi.fn(async () => ['Owned engine window']),
    getParentProcessID: vi.fn(async () => 1),
    minimizeWindowByPID: vi.fn(async () => true),
  }
  const childProcess = { spawn, exec: vi.fn(), execFile: vi.fn() }
  const settingsResultJson = JSON.stringify(settingsResult)
  const modules: Record<string, unknown> = {
    crypto: { randomUUID: nodeRandomUUID },
    child_process: childProcess,
    fs: fileSystem,
    path: pathApi(),
    electron: { app: { isPackaged: false, getAppPath: () => 'C:\\owned-fixture\\app' } },
    '../utils/ipc-gate': { secureHandle: (target: typeof ipcMain, channel: string, handler: Handler) => target.handle(channel, handler) },
    '../utils/windows-utils': windowsUtils,
    '../utils/file-utils': { readJsonFile: vi.fn() },
    '../utils/data-root': { usesRedirectedStorage: () => false },
    '../database/sqlite': { getSettingsFromSqlite: vi.fn(), getSaveDataDirectory: () => 'C:\\owned-fixture\\SaveData' },
    '../utils/round23-smoke-external-adapter': {
      createRound23SmokeExternalAdapter: () => ({ requested: false, enabled: false, reason: '', spawn: vi.fn() }),
    },
  }
  const module = { exports: {} as Record<string, unknown> }
  const requireModule = (name: string): unknown => {
    if (!Object.prototype.hasOwnProperty.call(modules, name)) throw new Error('Unexpected module in owned VM: ' + name)
    return modules[name]
  }
  const NativeDate = Date
  class FixtureDate extends NativeDate {
    static now(): number { return timers.now() }
  }
  const sandbox = {
    module,
    exports: module.exports,
    require: requireModule,
    process: { env: { GRM_ENGINE_EXECUTION_FIXTURE: 'owned' }, cwd: () => 'C:\\owned-fixture', execPath: 'C:\\owned-fixture\\app.exe' },
    console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    Date: FixtureDate,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    Buffer,
    __settingsResultJson: settingsResultJson,
  }
  const context = createContext(sandbox)
  const settingsRead = vi.fn(async () => runInContext('JSON.parse(__settingsResultJson)', context))
  modules['../database/sqlite'] = { getSettingsFromSqlite: settingsRead, getSaveDataDirectory: () => 'C:\\owned-fixture\\SaveData' }
  runInContext(SERVICE_SOURCE, context, { filename: SERVICE_PATH })
  const service = module.exports as {
    registerIpcHandlers(target: typeof ipcMain, getMainWindow: () => typeof mainWindow): void
    getGameProcessesCount(): number
  }
  service.registerIpcHandlers(ipcMain, () => mainWindow)

  const flushMicrotasks = async () => {
    for (let pass = 0; pass < 16; pass += 1) await Promise.resolve()
  }
  const launch = (resourcePath: string, config?: GameLaunchConfig | null) => {
    const callback = handlers.get('launch-game')
    if (!callback) throw new Error('The actual launch-game callback was not registered')
    return Promise.resolve(callback({}, resourcePath, GAME_NAME, config)) as Promise<LaunchResult>
  }
  const acknowledge = async (operation: Promise<LaunchResult>, child = children[0]) => {
    if (!child) throw new Error('Expected an owned spawned child process')
    await flushMicrotasks()
    child.emit('spawn')
    await flushMicrotasks()
    timers.advanceBy(1000)
    await flushMicrotasks()
    return operation
  }

  const runtime: RuntimeHarness = {
    fileSystem,
    timers,
    spawnCalls,
    children,
    sentMessages,
    settingsRead,
    handlers,
    getGameProcessesCount: () => service.getGameProcessesCount(),
    launch,
    acknowledge,
    flushMicrotasks,
    cleanup() {
      for (const child of children) child.emit('exit', 0, null)
      timers.clearAll()
    },
  }
  return runtime
}

function addKrkrFiles(runtime: RuntimeHarness, options: { anchor?: string; entry?: string; tool?: string } = {}): void {
  const anchor = options.anchor ?? ANCHOR
  const entry = options.entry ?? KRKR_ENTRY
  const tool = options.tool ?? KRKR_TOOL
  runtime.fileSystem.addFile(anchor)
  runtime.fileSystem.addFile(tool, 'synthetic PE bytes')
  runtime.fileSystem.addDirectory(entry)
  runtime.fileSystem.addFile(win32.join(entry, 'startup.tjs'), 'synthetic script')
}

function addOnsFiles(runtime: RuntimeHarness, options: { anchor?: string; entry?: string; tool?: string; localOptions?: string | Buffer } = {}): void {
  const anchor = options.anchor ?? ANCHOR
  const entry = options.entry ?? KRKR_ENTRY
  const tool = options.tool ?? ONS_TOOL
  runtime.fileSystem.addFile(anchor)
  runtime.fileSystem.addFile(tool, 'synthetic PE bytes')
  runtime.fileSystem.addDirectory(entry)
  runtime.fileSystem.addFile(win32.join(entry, '0.txt'), 'synthetic ONS script')
  if (options.localOptions !== undefined) {
    runtime.fileSystem.addFile(win32.join(entry, 'ons_args'), options.localOptions)
  }
}

function onsDirectoryConfig(
  entryDirectory: string,
  workingDirectory: ToolGameLaunchConfigV2['workingDirectory'] = { mode: 'resource' },
): ToolGameLaunchConfigV2 {
  return toolConfig({
    kind: 'directory',
    relativePath: win32.relative(win32.dirname(ANCHOR), entryDirectory),
  }, [], workingDirectory)
}

const ownedRuntimes: RuntimeHarness[] = []

function createOwnedRuntime(options: Parameters<typeof createRuntime>[0] = {}): RuntimeHarness {
  const runtime = createRuntime(options)
  ownedRuntimes.push(runtime)
  return runtime
}

async function completeLaunch(runtime: RuntimeHarness, operation: Promise<LaunchResult>, child = runtime.children[0]): Promise<LaunchResult> {
  return runtime.acknowledge(operation, child)
}

function getEndPayload(runtime: RuntimeHarness): Record<string, unknown> {
  const message = runtime.sentMessages.find((item) => item.channel === 'game-process-ended')
  if (!message || typeof message.payload !== 'object' || message.payload === null || Array.isArray(message.payload)) {
    throw new Error('Expected one owned game-process-ended payload')
  }
  return message.payload as Record<string, unknown>
}

afterEach(() => {
  for (const runtime of ownedRuntimes.splice(0)) runtime.cleanup()
  vi.restoreAllMocks()
})

describe('real game-process callbacks for KRKRZ and ONS Yuri adapters', () => {
  it('spawns KRKRZ with directory entry, stop marker, literal args, cwd, and original anchor ownership', async () => {
    const runtime = createOwnedRuntime()
    addKrkrFiles(runtime)
    const args = ['', '中文 参数', '"quoted value"', '$HOME', '&&', '--literal']
    const operation = runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }, args))
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls).toEqual([{
      command: KRKR_TOOL,
      args: [KRKR_ENTRY, '--', ...args],
      options: expect.objectContaining({ shell: false, detached: true, stdio: 'ignore', cwd: KRKR_ENTRY }),
    }])
    expect(runtime.settingsRead).toHaveBeenCalledTimes(1)
    const result = await completeLaunch(runtime, operation)
    expect(result).toEqual({ success: true, pid: 4312, windowTitles: ['Owned engine window'], launchKind: 'engine', adapterId: 'krkrz-1.4.0r2' })
    expect(runtime.getGameProcessesCount()).toBe(1)

    runtime.timers.advanceBy(3000)
    runtime.children[0]?.emit('exit', 0, null)
    expect(getEndPayload(runtime)).toMatchObject({ executablePath: ANCHOR, pid: 4312, playTime: 4 })
    expect(runtime.getGameProcessesCount()).toBe(0)
    expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(1)
  })

  it('passes a KRKR XP3 entry as a single argv item and uses its parent as resource cwd', async () => {
    const runtime = createOwnedRuntime()
    addKrkrFiles(runtime)
    runtime.fileSystem.addDirectory(win32.dirname(KRKR_XP3))
    runtime.fileSystem.addFile(KRKR_XP3, 'synthetic XP3 bytes')
    const operation = runtime.launch(ANCHOR, toolConfig({ kind: 'xp3', relativePath: 'data.xp3' }, ['--chapter', 'two words']))
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: KRKR_TOOL,
      args: [KRKR_XP3, '--', '--chapter', 'two words'],
      options: { shell: false, cwd: win32.dirname(KRKR_XP3) },
    })
    expect(await completeLaunch(runtime, operation)).toMatchObject({ success: true, launchKind: 'engine' })
  })

  it('uses a validated custom OS cwd while keeping the KRKR project entry in argv', async () => {
    const runtime = createOwnedRuntime()
    const customCwd = 'C:\\Owned Session Data\\Game Work'
    addKrkrFiles(runtime)
    runtime.fileSystem.addDirectory(customCwd)
    const operation = runtime.launch(ANCHOR, toolConfig(
      { kind: 'directory', relativePath: 'project' },
      ['--script-arg'],
      { mode: 'custom', path: customCwd },
    ))
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: KRKR_TOOL,
      args: [KRKR_ENTRY, '--', '--script-arg'],
      options: { shell: false, cwd: customCwd },
    })
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it('spawns ONS Yuri with --root and validates, but does not rewrite, its local ons_args', async () => {
    const localOptions = '--window --font local-fixture.ttf'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { localOptions })
    const operation = runtime.launch(ANCHOR, toolConfig(
      { kind: 'directory', relativePath: 'project' },
      ['--width', '1024', '--font', 'C:\\Owned Font\\project.ttf'],
    ))
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls).toEqual([{
      command: ONS_TOOL,
      args: ['--root', '.', '--width', '1024', '--font', 'C:\\Owned Font\\project.ttf'],
      options: expect.objectContaining({ shell: false, detached: true, stdio: 'ignore', cwd: KRKR_ENTRY }),
    }])
    expect(runtime.fileSystem.readStored(win32.join(KRKR_ENTRY, 'ons_args'))).toEqual(Buffer.from(localOptions))
    expect(await completeLaunch(runtime, operation)).toMatchObject({ success: true, launchKind: 'engine', adapterId: 'onsyuri-0.7.6' })
  })

  it('accepts the complete bounded ONS Yuri 0.7.6 zero- and one-value option set', async () => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime)
    const args = [
      '--debug:1', '--enc:sjis', '--enc:gbk', '--enc:utf8', '--window', '--fullscreen', '--fullscreen2',
      '--no-video', '--no-vsync', '--cdaudio', '--force-button-shortcut', '--enable-wheeldown-advance',
      '--disable-rescale', '--render-font-outline', '--edit', '--fontcache',
      '-f', 'C:\\Owned Font\\short.ttf', '--font', 'C:\\Owned Font\\long.ttf',
      '--save-dir', 'C:\\Owned Saves', '--width', '1024', '--height', '720', '--sharpness', '0.75',
      '--cdnumber', '1', '--registry', 'registry.dat', '--dll', 'helper.dll', '--key-exe', 'keys.exe',
    ]
    const operation = runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }, args))
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', '.', ...args],
      options: { shell: false, cwd: KRKR_ENTRY },
    })
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it('uses an ASCII relative root for a Chinese resource entry without mutating its saved config', async () => {
    const entryDirectory = 'R:\\中文 空格\\ONS'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    const config = onsDirectoryConfig(entryDirectory)
    const before = JSON.stringify(config)
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', '.'],
      options: { shell: false, cwd: entryDirectory },
    })
    expect(config).toEqual(JSON.parse(before))
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it('uses dot for a custom cwd equivalent to the ONS entry and preserves its original spelling', async () => {
    const entryDirectory = 'R:\\中文 空格\\ONS'
    const customCwd = 'r:/中文 空格/ons/'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    const config = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const before = JSON.stringify(config)
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', '.'],
      options: { shell: false, cwd: customCwd },
    })
    expect(config).toEqual(JSON.parse(before))
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it.each([
    ['sibling', 'R:\\中文 空格\\ONS project', 'R:\\中文 空格\\run', '..\\ONS project'],
    ['ancestor', 'R:\\中文 空格\\ONS project', 'R:\\中文 空格', 'ONS project'],
    ['descendant', 'R:\\中文 空格\\ONS', 'R:\\中文 空格\\ONS\\work', '..'],
  ])('uses the expected ASCII root for a same-drive %s custom cwd', async (_label, entryDirectory, customCwd, rootArg) => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    runtime.fileSystem.addDirectory(customCwd)
    const config = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const before = JSON.stringify(config)
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', rootArg],
      options: { shell: false, cwd: customCwd },
    })
    expect(config).toEqual(JSON.parse(before))
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it('reads the real ONS entry and ons_args instead of decoys in the selected custom cwd', async () => {
    const entryDirectory = 'R:\\中文 空格\\ONS project'
    const customCwd = 'R:\\中文 空格\\run'
    const entryOptions = '--window'
    const cwdOptions = '--help'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory, localOptions: entryOptions })
    runtime.fileSystem.addDirectory(customCwd)
    runtime.fileSystem.addFile(win32.join(customCwd, '0.txt'), 'decoy ONS script')
    runtime.fileSystem.addFile(win32.join(customCwd, 'ons_args'), cwdOptions)
    const config = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const configBefore = JSON.stringify(config)
    const entryOptionsPath = win32.join(entryDirectory, 'ons_args')
    const cwdOptionsPath = win32.join(customCwd, 'ons_args')
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', '..\\ONS project'],
      options: { shell: false, cwd: customCwd },
    })
    expect(runtime.fileSystem.readStored(entryOptionsPath)).toEqual(Buffer.from(entryOptions))
    expect(runtime.fileSystem.readStored(cwdOptionsPath)).toEqual(Buffer.from(cwdOptions))
    expect(config).toEqual(JSON.parse(configBefore))
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
  })

  it('rejects an unrepresentable same-drive Unicode root, releases the reservation, and permits an explicit resource-cwd retry', async () => {
    const entryDirectory = 'R:\\中文项目\\ONS'
    const customCwd = 'R:\\另一个中文目录\\run'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    runtime.fileSystem.addDirectory(customCwd)
    const customConfig = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const customBefore = JSON.stringify(customConfig)

    expect(await runtime.launch(ANCHOR, customConfig))
      .toEqual({ success: false, error: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
    expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(0)
    expect(customConfig).toEqual(JSON.parse(customBefore))

    const resourceConfig = onsDirectoryConfig(entryDirectory)
    const resourceBefore = JSON.stringify(resourceConfig)
    const retry = runtime.launch(ANCHOR, resourceConfig)
    await runtime.flushMicrotasks()
    expect(runtime.spawnCalls).toHaveLength(1)
    expect(runtime.spawnCalls[0]?.args).toEqual(['--root', '.'])
    expect((await completeLaunch(runtime, retry)).success).toBe(true)
    expect(runtime.getGameProcessesCount()).toBe(1)
    expect(resourceConfig).toEqual(JSON.parse(resourceBefore))
  })

  it.each([
    ['ASCII', 'R:\\Owned Games\\ONS', true],
    ['Unicode', 'R:\\中文 空格\\ONS', false],
  ])('handles a cross-drive %s ONS entry without misusing a drive-relative root', async (_label, entryDirectory, supported) => {
    const customCwd = 'C:\\Owned Session Data\\Run'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    runtime.fileSystem.addDirectory(customCwd)
    const config = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const before = JSON.stringify(config)
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    if (supported) {
      expect(runtime.spawnCalls[0]).toMatchObject({
        command: ONS_TOOL,
        args: ['--root', entryDirectory],
        options: { shell: false, cwd: customCwd },
      })
      expect((await completeLaunch(runtime, operation)).success).toBe(true)
    } else {
      expect(await operation).toEqual({ success: false, error: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' })
      expect(runtime.spawnCalls).toHaveLength(0)
      expect(runtime.getGameProcessesCount()).toBe(0)
      expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(0)
    }
    expect(config).toEqual(JSON.parse(before))
  })

  it.each([
    ['242-byte', 239, true],
    ['243-byte', 240, false],
  ])('applies the fixed-script buffer boundary to a %s ASCII absolute root', async (_label, componentLength, supported) => {
    const entryDirectory = 'R:\\' + 'a'.repeat(componentLength)
    const customCwd = 'C:\\Owned Session Data\\Run'
    expect(entryDirectory.length).toBe(supported ? 242 : 243)
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { entry: entryDirectory })
    runtime.fileSystem.addDirectory(customCwd)
    const config = onsDirectoryConfig(entryDirectory, { mode: 'custom', path: customCwd })
    const operation = runtime.launch(ANCHOR, config)
    await runtime.flushMicrotasks()

    if (supported) {
      expect(runtime.spawnCalls[0]).toMatchObject({
        command: ONS_TOOL,
        args: ['--root', entryDirectory],
        options: { shell: false, cwd: customCwd },
      })
      expect((await completeLaunch(runtime, operation)).success).toBe(true)
    } else {
      expect(await operation).toEqual({ success: false, error: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' })
      expect(runtime.spawnCalls).toHaveLength(0)
      expect(runtime.getGameProcessesCount()).toBe(0)
      expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(0)
    }
  })

  it.each([
    ['UNC', '\\\\owned-server\\share\\run'],
    ['device namespace', '\\\\?\\C:\\Owned Session Data\\Run'],
  ])('rejects an ONS custom cwd in a %s namespace without spawning', async (_label, customCwd) => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime)
    runtime.fileSystem.addDirectory(customCwd)
    const config = onsDirectoryConfig(KRKR_ENTRY, { mode: 'custom', path: customCwd })
    const before = JSON.stringify(config)

    expect(await runtime.launch(ANCHOR, config))
      .toEqual({ success: false, error: 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED' })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
    expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(0)
    expect(config).toEqual(JSON.parse(before))
  })

  it('keeps an invalid custom cwd as a working-directory error even when resource cwd could use dot', async () => {
    const missingCwd = 'C:\\Owned Session Data\\missing'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime)

    expect(await runtime.launch(ANCHOR, onsDirectoryConfig(KRKR_ENTRY, { mode: 'custom', path: missingCwd })))
      .toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
  })

  it('derives the ONS root from the current resolved anchor while ended events retain that resource identity', async () => {
    const resolvedAnchor = 'S:\\Mounted Games\\games\\entry.exe'
    const entryDirectory = 'S:\\Mounted Games\\games\\project'
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { anchor: resolvedAnchor, entry: entryDirectory })
    const config = toolConfig({ kind: 'directory', relativePath: 'project' })
    const before = JSON.stringify(config)
    const operation = runtime.launch(resolvedAnchor, config)
    await runtime.flushMicrotasks()

    expect(runtime.spawnCalls[0]).toMatchObject({
      command: ONS_TOOL,
      args: ['--root', '.'],
      options: { shell: false, cwd: entryDirectory },
    })
    expect((await completeLaunch(runtime, operation)).success).toBe(true)
    runtime.children[0]?.emit('exit', 0, null)

    expect(getEndPayload(runtime)).toMatchObject({ executablePath: resolvedAnchor, pid: 4312 })
    expect(runtime.getGameProcessesCount()).toBe(0)
    expect(runtime.sentMessages.filter((item) => item.channel === 'game-process-ended')).toHaveLength(1)
    expect(config).toEqual(JSON.parse(before))
  })

  it('keeps direct V1 launch behavior and rejects a script anchor without a V2 engine config', async () => {
    const direct = createOwnedRuntime()
    direct.fileSystem.addFile(ANCHOR)
    const directConfig: GameLaunchConfig = {
      version: 1,
      mode: 'direct',
      extraArgs: ['', '中文', '&&'],
      workingDirectory: { mode: 'resource' },
    }
    const directOperation = direct.launch(ANCHOR, directConfig)
    await direct.flushMicrotasks()
    expect(direct.settingsRead).not.toHaveBeenCalled()
    expect(direct.spawnCalls[0]).toMatchObject({ command: ANCHOR, args: directConfig.extraArgs, options: { cwd: win32.dirname(ANCHOR) } })
    expect((await completeLaunch(direct, directOperation)).success).toBe(true)

    const scriptRuntime = createOwnedRuntime()
    const scriptAnchor = 'R:\\Owned Mount\\games\\startup.tjs'
    scriptRuntime.fileSystem.addFile(scriptAnchor)
    const scriptResult = await scriptRuntime.launch(scriptAnchor)
    expect(scriptResult).toEqual({ success: false, error: 'GAME_LAUNCH_CONFIGURATION_REQUIRED' })
    expect(scriptRuntime.spawnCalls).toHaveLength(0)
    expect(scriptRuntime.settingsRead).not.toHaveBeenCalled()
  })

  it('uses the main-process V2 registry instead of renderer-supplied tool paths', async () => {
    const trustedPath = 'C:\\Current Settings\\trusted-krkr.exe'
    const runtime = createOwnedRuntime({ registry: {
      version: 2,
      profiles: [{ id: 'owned-profile', label: 'Trusted', kind: 'krkr', executablePath: trustedPath, adapterId: 'krkrz-1.4.0r2' }],
    } })
    addKrkrFiles(runtime, { tool: trustedPath })
    const operation = runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await runtime.flushMicrotasks()
    expect(runtime.spawnCalls[0]?.command).toBe(trustedPath)
    await completeLaunch(runtime, operation)

    const tampered = createOwnedRuntime()
    addKrkrFiles(tampered)
    const maliciousConfig = {
      ...toolConfig({ kind: 'directory', relativePath: 'project' }),
      executablePath: 'C:\\Renderer Supplied\\untrusted.exe',
    } as unknown as GameLaunchConfig
    expect(await tampered.launch(ANCHOR, maliciousConfig)).toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_CONFIG' })
    expect(tampered.settingsRead).not.toHaveBeenCalled()
    expect(tampered.spawnCalls).toHaveLength(0)
  })

  it('fails closed for missing adapters, missing tools, and kind-adapter mismatches', async () => {
    const missingAdapter = createOwnedRuntime({ registry: {
      version: 1,
      profiles: [{ id: 'owned-profile', label: 'Legacy', kind: 'krkr', executablePath: KRKR_TOOL }],
    } })
    addKrkrFiles(missingAdapter)
    expect(await missingAdapter.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_TOOL_ADAPTER_REQUIRED' })
    expect(missingAdapter.spawnCalls).toHaveLength(0)

    const mismatch = createOwnedRuntime({ registry: {
      version: 2,
      profiles: [{ id: 'owned-profile', label: 'Wrong kind', kind: 'ons', executablePath: ONS_TOOL, adapterId: 'krkrz-1.4.0r2' }],
    } })
    addOnsFiles(mismatch)
    expect(await mismatch.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' })
    expect(mismatch.spawnCalls).toHaveLength(0)

    const missingTool = createOwnedRuntime()
    addKrkrFiles(missingTool)
    expect(await missingTool.launch(ANCHOR, {
      version: 2,
      mode: 'tool',
      toolId: 'removed-profile',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    })).toEqual({ success: false, error: 'GAME_LAUNCH_TOOL_NOT_FOUND' })
    expect(missingTool.spawnCalls).toHaveLength(0)

    const missingProgram = createOwnedRuntime({ registry: {
      version: 2,
      profiles: [{ id: 'owned-profile', label: 'Missing file', kind: 'krkr', executablePath: 'C:\\Owned Tools\\missing.exe', adapterId: 'krkrz-1.4.0r2' }],
    } })
    addKrkrFiles(missingProgram)
    expect(await missingProgram.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_TOOL_NOT_FOUND' })
    expect(missingProgram.spawnCalls).toHaveLength(0)
  })

  it('rejects a legacy V1 tool config as entry-required and never routes it to direct spawn', async () => {
    const runtime = createOwnedRuntime()
    addKrkrFiles(runtime)
    const legacyTool: GameLaunchConfig = {
      version: 1,
      mode: 'tool',
      toolId: 'owned-profile',
      extraArgs: ['--legacy'],
      workingDirectory: { mode: 'resource' },
    }

    expect(await runtime.launch(ANCHOR, legacyTool)).toEqual({ success: false, error: 'GAME_LAUNCH_ENTRY_REQUIRED' })
    expect(runtime.settingsRead).not.toHaveBeenCalled()
    expect(runtime.spawnCalls).toHaveLength(0)
  })

  it('fails closed on unknown versions, accessors, and sparse argv before settings reads', async () => {
    const runtime = createOwnedRuntime()
    addKrkrFiles(runtime)
    const unknownVersion = { ...toolConfig({ kind: 'directory', relativePath: 'project' }), version: 3 } as unknown as GameLaunchConfig
    expect(await runtime.launch(ANCHOR, unknownVersion)).toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_CONFIG' })

    let getterCalls = 0
    const accessorConfig: Record<string, unknown> = {
      version: 2,
      mode: 'tool',
      entry: { kind: 'directory', relativePath: 'project' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    }
    Object.defineProperty(accessorConfig, 'toolId', {
      enumerable: true,
      get() { getterCalls += 1; return 'owned-profile' },
    })
    expect(await runtime.launch(ANCHOR, accessorConfig as unknown as GameLaunchConfig))
      .toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_CONFIG' })
    expect(getterCalls).toBe(0)

    const sparseArguments = new Array<string>(1)
    const sparseConfig = { ...toolConfig({ kind: 'directory', relativePath: 'project' }), extraArgs: sparseArguments } as unknown as GameLaunchConfig
    expect(await runtime.launch(ANCHOR, sparseConfig)).toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_CONFIG' })
    expect(runtime.settingsRead).not.toHaveBeenCalled()
    expect(runtime.spawnCalls).toHaveLength(0)
  })

  it.each([
    ['a missing entry', { kind: 'directory', relativePath: 'missing-project' }, 'GAME_LAUNCH_ENTRY_NOT_FOUND'],
    ['an ONS XP3 entry', { kind: 'xp3', relativePath: 'data.xp3' }, 'GAME_LAUNCH_ENTRY_INVALID'],
  ] as Array<[string, ToolGameLaunchConfigV2['entry'], string]>)('rejects %s before spawn', async (_label, entry, expectedCode) => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime)
    const result = await runtime.launch(ANCHOR, toolConfig(entry))
    expect(result).toEqual({ success: false, error: expectedCode })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
  })

  it('rejects a directory entry that is unreadable or has the wrong file type', async () => {
    const unreadable = createOwnedRuntime()
    addKrkrFiles(unreadable)
    unreadable.fileSystem.setReadable(KRKR_ENTRY, false)
    expect(await unreadable.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_ENTRY_INVALID' })

    const wrongType = createOwnedRuntime()
    addKrkrFiles(wrongType)
    wrongType.fileSystem.addFile(KRKR_ENTRY, 'not a directory')
    expect(await wrongType.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_ENTRY_INVALID' })
    expect(unreadable.spawnCalls).toHaveLength(0)
    expect(wrongType.spawnCalls).toHaveLength(0)
  })

  it('validates custom cwd type and availability without falling back to the entry directory', async () => {
    const missingCwd = createOwnedRuntime()
    addKrkrFiles(missingCwd)
    expect(await missingCwd.launch(ANCHOR, toolConfig(
      { kind: 'directory', relativePath: 'project' },
      [],
      { mode: 'custom', path: 'R:\\Owned Mount\\missing cwd' },
    ))).toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' })
    expect(missingCwd.spawnCalls).toHaveLength(0)

    const fileCwd = createOwnedRuntime()
    addKrkrFiles(fileCwd)
    fileCwd.fileSystem.addFile('R:\\Owned Mount\\games\\not-a-directory')
    expect(await fileCwd.launch(ANCHOR, toolConfig(
      { kind: 'directory', relativePath: 'project' },
      [],
      { mode: 'custom', path: 'R:\\Owned Mount\\games\\not-a-directory' },
    ))).toEqual({ success: false, error: 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY' })
    expect(fileCwd.spawnCalls).toHaveLength(0)
  })

  it.each([
    [['--root', 'other'], 'GAME_ENGINE_ENTRY_CONFLICT'],
    [['-r', 'other'], 'GAME_ENGINE_ENTRY_CONFLICT'],
    [['--help'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['-v'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--font'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--font', '--window'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--unknown'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['loose-position'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--width', '0'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--height', '1.5'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
    [['--sharpness', 'NaN'], 'GAME_LAUNCH_ARGUMENTS_INVALID'],
  ] as Array<[string[], string]>)('rejects unsafe ONS command options %j', async (extraArgs, expectedCode) => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime)
    expect(await runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }, extraArgs)))
      .toEqual({ success: false, error: expectedCode })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
  })

  it.each([
    ['entry root override', '--root other'],
    ['help action', '--help'],
    ['version action', '-v'],
    ['unknown option', '--unknown'],
    ['missing value', '--font'],
    ['recognized option used as a value', '--font --window'],
    ['a value option at the end of the 16-token window', Array.from({ length: 15 }, () => '--window').join(' ') + ' --font'],
  ])('rejects %s in ons_args before spawn', async (_label, localOptions) => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { localOptions })
    expect(await runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(runtime.spawnCalls).toHaveLength(0)
  })

  it('rejects an unreadable local ons_args without attempting a second launch path', async () => {
    const runtime = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(runtime, { localOptions: '--window' })
    runtime.fileSystem.setReadable(win32.join(KRKR_ENTRY, 'ons_args'), false)
    expect(await runtime.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(runtime.spawnCalls).toHaveLength(0)
    expect(runtime.getGameProcessesCount()).toBe(0)
  })

  it('bounds ons_args reads, rejects a 64-byte token, ignores tokens after the real 16-token limit, and detects pre-spawn changes', async () => {
    const tooLong = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(tooLong, { localOptions: '--font ' + 'x'.repeat(64) })
    expect(await tooLong.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(tooLong.spawnCalls).toHaveLength(0)

    const tooLongMultibyte = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(tooLongMultibyte, { localOptions: '--font ' + '字'.repeat(22) })
    expect(await tooLongMultibyte.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(tooLongMultibyte.spawnCalls).toHaveLength(0)

    const tooLarge = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    addOnsFiles(tooLarge, { localOptions: Buffer.alloc(64 * 1024 + 1, 0x20) })
    expect(await tooLarge.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(tooLarge.spawnCalls).toHaveLength(0)

    const maxSize = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    const maxSizeContent = Buffer.alloc(64 * 1024, 0x20)
    Buffer.from(Array.from({ length: 16 }, () => '--window').join(' ')).copy(maxSizeContent)
    addOnsFiles(maxSize, { localOptions: maxSizeContent })
    const maxSizeOperation = maxSize.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await maxSize.flushMicrotasks()
    expect(maxSize.spawnCalls).toHaveLength(1)
    expect((await completeLaunch(maxSize, maxSizeOperation)).success).toBe(true)

    const ignoredAfter16 = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    const sixteen = Array.from({ length: 16 }, () => '--window').join(' ')
    addOnsFiles(ignoredAfter16, { localOptions: sixteen + ' --help' })
    const ignoredOperation = ignoredAfter16.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await ignoredAfter16.flushMicrotasks()
    expect(ignoredAfter16.spawnCalls).toHaveLength(1)
    expect((await completeLaunch(ignoredAfter16, ignoredOperation)).success).toBe(true)

    const changed = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    const onsArgsPath = win32.join(KRKR_ENTRY, 'ons_args')
    addOnsFiles(changed, { localOptions: '--window' })
    changed.fileSystem.setStatHook(onsArgsPath, (count, entry) => {
      if (count === 3) {
        entry.mtimeMs += 1
        entry.bytes = Buffer.concat([entry.bytes, Buffer.from(' ')])
      }
    })
    expect(await changed.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ENGINE_LOCAL_OPTIONS_INVALID' })
    expect(changed.spawnCalls).toHaveLength(0)
  })

  it('requires a script under the ONS root and fails closed when the live settings read fails', async () => {
    const noScript = createOwnedRuntime({ registry: defaultRegistry('onsyuri-0.7.6') })
    noScript.fileSystem.addFile(ANCHOR)
    noScript.fileSystem.addFile(ONS_TOOL)
    noScript.fileSystem.addDirectory(KRKR_ENTRY)
    expect(await noScript.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_ENTRY_NOT_FOUND' })
    expect(noScript.spawnCalls).toHaveLength(0)

    const readFailure = createOwnedRuntime({ registry: defaultRegistry(), settingsResult: { ok: false, message: 'fixture failure' } })
    addKrkrFiles(readFailure)
    expect(await readFailure.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_LAUNCH_TOOLS_READ_FAILED' })
    expect(readFailure.spawnCalls).toHaveLength(0)
  })

  it('reuses the anchor reservation for duplicates, releases failed reservations, and permits different games in parallel', async () => {
    const duplicate = createOwnedRuntime()
    addKrkrFiles(duplicate)
    const first = duplicate.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await duplicate.flushMicrotasks()
    duplicate.children[0]?.emit('spawn')
    await duplicate.flushMicrotasks()
    expect(await duplicate.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ALREADY_RUNNING' })
    expect(duplicate.spawnCalls).toHaveLength(1)
    expect((await completeLaunch(duplicate, first, duplicate.children[0])).success).toBe(true)
    expect(await duplicate.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' })))
      .toEqual({ success: false, error: 'GAME_ALREADY_RUNNING' })

    const parallel = createOwnedRuntime()
    const secondAnchor = 'R:\\Owned Mount\\games\\second.exe'
    addKrkrFiles(parallel)
    parallel.fileSystem.addFile(secondAnchor)
    const firstGame = parallel.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    const secondGame = parallel.launch(secondAnchor, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await parallel.flushMicrotasks()
    parallel.children[0]?.emit('spawn')
    parallel.children[1]?.emit('spawn')
    await parallel.flushMicrotasks()
    parallel.timers.advanceBy(1000)
    await parallel.flushMicrotasks()
    expect((await firstGame).success).toBe(true)
    expect((await secondGame).success).toBe(true)
    expect(parallel.spawnCalls).toHaveLength(2)
    expect(parallel.getGameProcessesCount()).toBe(2)
  })

  it('does not acknowledge a missing PID, an asynchronous spawn error, or an exit before confirmation', async () => {
    const noPid = createOwnedRuntime({ spawnedPid: null })
    addKrkrFiles(noPid)
    const missingPidOperation = noPid.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await noPid.flushMicrotasks()
    noPid.children[0]?.emit('spawn')
    await noPid.flushMicrotasks()
    noPid.timers.advanceBy(1000)
    await noPid.flushMicrotasks()
    expect(await missingPidOperation).toMatchObject({ success: false })
    expect(noPid.getGameProcessesCount()).toBe(0)
    expect(noPid.sentMessages).toHaveLength(0)

    const spawnError = createOwnedRuntime()
    addKrkrFiles(spawnError)
    const spawnErrorOperation = spawnError.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await spawnError.flushMicrotasks()
    spawnError.children[0]?.emit('error', new Error('owned spawn error'))
    spawnError.timers.advanceBy(1000)
    await spawnError.flushMicrotasks()
    expect(await spawnErrorOperation).toMatchObject({ success: false })
    expect(spawnError.getGameProcessesCount()).toBe(0)
    expect(spawnError.sentMessages).toHaveLength(0)

    const earlyExit = createOwnedRuntime()
    addKrkrFiles(earlyExit)
    const earlyExitOperation = earlyExit.launch(ANCHOR, toolConfig({ kind: 'directory', relativePath: 'project' }))
    await earlyExit.flushMicrotasks()
    earlyExit.children[0]?.emit('spawn')
    earlyExit.children[0]?.emit('exit', 1, null)
    earlyExit.timers.advanceBy(1000)
    await earlyExit.flushMicrotasks()
    expect(await earlyExitOperation).toMatchObject({ success: false })
    expect(earlyExit.getGameProcessesCount()).toBe(0)
    expect(earlyExit.sentMessages).toHaveLength(0)
  })
})
