// @vitest-environment node

import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import nodePath from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolGameLaunchConfigV3 } from '../types/gameLaunchConfig'
import type { GameLaunchToolProfileCustomV3, GameLaunchToolsV3 } from '../types/gameLaunchTools'

const SERVICE_PATH = nodePath.resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const serviceRequire = createRequire(SERVICE_PATH)
const nativeRequire = createRequire(import.meta.url)
const moduleApi = nativeRequire('node:module') as {
  _load: (request: string, parent: { filename?: string } | null, isMain: boolean) => unknown
}

type SpawnOptions = { shell?: boolean; cwd?: string; detached?: boolean; stdio?: string }
type SpawnCall = { command: string; args: string[]; options: SpawnOptions; child: OwnedChild }
type Handler = (...args: unknown[]) => Promise<unknown> | unknown

class OwnedChild extends EventEmitter {
  constructor(readonly pid: number) { super() }
  unref(): this { return this }
  kill(): boolean { return true }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function makeProfile(lifecycle: string = 'self'): GameLaunchToolProfileCustomV3 {
  return {
    id: 'custom-self',
    label: 'Owned custom runner',
    kind: 'custom',
    executablePath: 'D:\\Tools\\Runner.exe',
    customLaunch: {
      version: 1,
      lifecycle: lifecycle as 'self',
      argv: [
        { kind: 'arg', parts: [{ kind: 'token', token: 'resourceDirectory' }] },
        { kind: 'extraArgs' },
        { kind: 'arg', parts: [] },
        { kind: 'arg', parts: [{ kind: 'token', token: 'entryFile' }] },
        { kind: 'arg', parts: [{ kind: 'token', token: 'entryDirectory' }] },
      ],
    },
  }
}

function makeConfig(): ToolGameLaunchConfigV3 {
  return {
    version: 3,
    mode: 'tool',
    toolId: 'custom-self',
    entry: { kind: 'file', location: { base: 'resource-directory', relativePath: 'rom.nsp' } },
    extraArgs: ['--label', 'two words', '"still literal"'],
    workingDirectory: { mode: 'resource' },
  }
}

function createRuntime(profile: GameLaunchToolProfileCustomV3) {
  const entries = new Map<string, 'file' | 'directory'>([
    ['d:\\tools\\runner.exe', 'file'],
    ['c:\\games\\title', 'directory'],
    ['c:\\games\\title\\rom.nsp', 'file'],
  ])
  const statCalls: string[] = []
  const statsWrites: unknown[] = []
  const spawnCalls: SpawnCall[] = []
  const spawned = deferred<OwnedChild>()
  const handlers = new Map<string, Handler>()
  const child = new OwnedChild(5274)
  const canonicalResourceIdentity = (value: unknown) => value === 'games' || value === 'game' ? 'games' : value
  const fakeFs = {
    constants: { R_OK: 4 },
    statSync(filePath: string) {
      statCalls.push(filePath)
      const kind = entries.get(nodePath.win32.normalize(filePath).toLowerCase())
      if (!kind) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return {
        isFile: () => kind === 'file',
        isDirectory: () => kind === 'directory',
      }
    },
    accessSync() {},
    existsSync(filePath: string) {
      return entries.has(nodePath.win32.normalize(filePath).toLowerCase())
    },
  }
  const fakeSqlite = {
    async getSettingsFromSqlite() {
      const registry: GameLaunchToolsV3 = { version: 3, profiles: [profile] }
      return { ok: true, settings: { game: { launchTools: registry } } }
    },
    async getResourceById() {
      return { name: 'Owned custom resource', playTime: 0, playCount: 0, visitedSessions: [] }
    },
    async recordExecutableSessionStats(input: unknown) {
      statsWrites.push(input)
      return { ok: true, status: 'saved' }
    },
  }
  const childProcess = {
    spawn(command: string, args: string[], options: SpawnOptions) {
      spawnCalls.push({ command, args: [...args], options: { ...options }, child })
      spawned.resolve(child)
      return child
    },
    exec() {},
    execFile() {},
  }
  const ipcMain = {
    handle(channel: string, handler: Handler) { handlers.set(channel, handler) },
  }
  const mainWindow = {
    isDestroyed: () => false,
    webContents: { send() {} },
  }
  const dependencyModules: Record<string, unknown> = {
    child_process: childProcess,
    'node:child_process': childProcess,
    fs: fakeFs,
    'node:fs': fakeFs,
    path: nodePath,
    'node:path': nodePath,
    crypto: nativeRequire('node:crypto'),
    'node:crypto': nativeRequire('node:crypto'),
    electron: { app: { isPackaged: false, getAppPath: () => 'C:\\OwnedFixture\\app' } },
    '../utils/ipc-gate': {
      secureHandle(target: typeof ipcMain, channel: string, handler: Handler) { target.handle(channel, handler) },
    },
    '../utils/windows-utils': {
      async getAllWindowTitlesByPID() { return ['Owned custom window'] },
      async getParentProcessID() { return 1 },
      async minimizeWindowByPID() { return true },
    },
    '../utils/file-utils': { readJsonFile() { return null } },
    '../utils/data-root': { usesRedirectedStorage() { return false } },
    '../utils/round23-smoke-external-adapter': {
      createRound23SmokeExternalAdapter() {
        return { requested: false, enabled: false, reason: '', spawn() { throw new Error('unexpected adapter spawn') } }
      },
    },
    '../database/sqlite': fakeSqlite,
    '../database/resource-identity': { canonicalResourceIdentity },
    '../utils/trusted-webcontents': {
      getTrustedWebContentsIds() { return [] },
      getTrustedWebContents() { return null },
      getTrustedRole() { return null },
    },
  }
  const originalLoad = moduleApi._load
  const serviceId = serviceRequire.resolve(SERVICE_PATH)
  delete serviceRequire.cache[serviceId]
  moduleApi._load = function(request, parent, isMain) {
    if (parent?.filename && nodePath.resolve(parent.filename).toLowerCase() === SERVICE_PATH.toLowerCase()) {
      const isExactServiceEntry = nodePath.isAbsolute(request) &&
        nodePath.resolve(request).toLowerCase() === SERVICE_PATH.toLowerCase()
      if (isExactServiceEntry) return originalLoad.call(this, request, parent, isMain)
      if (Object.prototype.hasOwnProperty.call(dependencyModules, request)) return dependencyModules[request]
      throw new Error(`Unexpected game-process dependency: ${request}`)
    }
    return originalLoad.call(this, request, parent, isMain)
  }

  let setupComplete = false
  try {
    const service = serviceRequire(SERVICE_PATH) as {
      registerIpcHandlers(target: typeof ipcMain, getMainWindow: () => typeof mainWindow): void
    }
    service.registerIpcHandlers(ipcMain, () => mainWindow)
    setupComplete = true
  } finally {
    if (!setupComplete) {
      moduleApi._load = originalLoad
      delete serviceRequire.cache[serviceId]
    }
  }

  const operations: Promise<unknown>[] = []
  let spawnEmitted = false
  const emitSpawn = () => {
    if (spawnEmitted) return
    spawnEmitted = true
    child.emit('spawn')
  }

  return {
    statCalls,
    statsWrites,
    spawnCalls,
    spawned: spawned.promise,
    handlers,
    child,
    emitSpawn,
    launch(input: unknown) {
      const handler = handlers.get('launch-game-session')
      if (!handler) throw new Error('The actual game-session launch handler was not registered')
      const operation = Promise.resolve().then(() => handler({}, input))
      operations.push(operation)
      return operation
    },
    async cleanup() {
      try {
        if (operations.length > 0) {
          const operationSettled = Promise.allSettled(operations).then(() => false)
          const spawnStarted = spawned.promise.then(() => true)
          if (await Promise.race([operationSettled, spawnStarted])) {
            emitSpawn()
            await vi.advanceTimersByTimeAsync(1000)
          }
          const settled = await Promise.allSettled(operations)
          const rejected = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')
          if (rejected) throw rejected.reason
        }
      } finally {
        vi.clearAllTimers()
        moduleApi._load = originalLoad
        delete serviceRequire.cache[serviceId]
      }
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('custom game launch execution through the production CommonJS service', () => {
  it('uses Node native ESM loading for the shared plan and sends literal argv to spawn(shell:false)', async () => {
    vi.useFakeTimers()
    const runtime = createRuntime(makeProfile())
    try {
      const operation = runtime.launch({
        resourceRef: { resourceType: 'games', resourceId: 'owned-title' },
        executablePath: 'C:\\Games\\Title',
        gameName: 'Owned title',
        launchRoute: 'normal',
        launchConfig: makeConfig(),
      })
      const beforeSpawn = await Promise.race([
        runtime.spawned.then(child => ({ kind: 'spawn' as const, child })),
        operation.then(
          result => ({ kind: 'settled' as const, result }),
          error => ({ kind: 'rejected' as const, error }),
        ),
      ])
      if (beforeSpawn.kind === 'settled') {
        const resultText = (() => {
          try { return JSON.stringify(beforeSpawn.result) ?? String(beforeSpawn.result) } catch { return String(beforeSpawn.result) }
        })()
        const earlyResultError = new Error(`Custom launch settled before an owned spawn: ${resultText}`)
        Object.assign(earlyResultError, { result: beforeSpawn.result })
        throw earlyResultError
      }
      if (beforeSpawn.kind === 'rejected') throw beforeSpawn.error
      const child = beforeSpawn.child
      runtime.emitSpawn()
      await vi.advanceTimersByTimeAsync(1000)
      const result = await operation as {
        success: boolean
        launchKind?: string
        session?: { statsStatus?: string }
      }

      expect(result.success).toBe(true)
      expect(result.launchKind).toBe('custom')
      expect(result.session?.statsStatus).toBe('saved')
      expect(runtime.spawnCalls).toHaveLength(1)
      expect(runtime.spawnCalls[0]).toMatchObject({
        command: 'D:\\Tools\\Runner.exe',
        args: [
          'C:\\Games\\Title',
          '--label',
          'two words',
          '"still literal"',
          '',
          'C:\\Games\\Title\\rom.nsp',
          'C:\\Games\\Title',
        ],
        options: { shell: false, cwd: 'C:\\Games\\Title', detached: true, stdio: 'ignore' },
      })
      expect(runtime.statsWrites).toHaveLength(1)
      expect(runtime.statCalls).toEqual(expect.arrayContaining([
        'C:\\Games\\Title',
        'D:\\Tools\\Runner.exe',
        'C:\\Games\\Title\\rom.nsp',
      ]))
    } finally {
      await runtime.cleanup()
    }
  })

  it('rejects an unknown lifecycle before filesystem stats, spawn and session-stat writes', async () => {
    vi.useFakeTimers()
    const runtime = createRuntime(makeProfile('future-mode'))
    try {
      const result = await runtime.launch({
        resourceRef: { resourceType: 'games', resourceId: 'owned-title' },
        executablePath: 'C:\\Games\\Title',
        gameName: 'Owned title',
        launchRoute: 'normal',
        launchConfig: makeConfig(),
      }) as { success: boolean; error?: string }

      expect(result).toEqual({ success: false, error: 'CUSTOM_MODE_UNSUPPORTED' })
      expect(runtime.statCalls).toEqual([])
      expect(runtime.spawnCalls).toEqual([])
      expect(runtime.statsWrites).toEqual([])
    } finally {
      await runtime.cleanup()
    }
  })
})
