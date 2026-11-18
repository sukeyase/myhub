// @vitest-environment node

import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import nodePath from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import type { GameSessionOperationResult, GameSessionSnapshot, GameSessionSyncResult } from '../types/gameSession'

const require = createRequire(import.meta.url)
const SERVICE_PATH = nodePath.resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const SERVICE_SOURCE = readFileSync(SERVICE_PATH, 'utf8')
const GAME_PATH = 'C:\\owned\\games\\session\\game.exe'
const SECOND_GAME_PATH = 'C:\\owned\\games\\session\\second.exe'
const LOCALE_PATH = 'C:\\owned\\tools\\LEProc.exe'
const FLASH_PATH = 'C:\\owned\\games\\session\\fixture.swf'
const CUSTOM_FLASH_PLAYER_PATH = 'C:\\owned\\tools\\custom-flash-player.exe'
const RUFFLE_LEAF = 'ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe'
const RUFFLE_RELATIVE_PATH = nodePath.win32.join('third-party', 'ruffle-nightly-2025_12_20-windows-x86_64', 'ruffle.exe')
const DEV_RUFFLE_PATH = nodePath.win32.resolve(nodePath.win32.dirname(SERVICE_PATH), '../..', 'src', 'third-party', RUFFLE_LEAF)

type Handler = (...args: any[]) => unknown
type Deferred<T> = { promise: Promise<T>; resolve(value: T): void }

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function isGameSessionSnapshot(value: unknown): value is GameSessionSnapshot {
  if (!isRecord(value) || !isRecord(value.resourceRef) || !isRecord(value.stats)) return false
  const resourceRef = value.resourceRef
  const stats = value.stats
  return (resourceRef.resourceType === 'games' || resourceRef.resourceType === 'software') &&
    typeof resourceRef.resourceId === 'string' &&
    typeof value.sessionId === 'string' &&
    (value.pid === null || typeof value.pid === 'number') &&
    (value.phase === 'running' || value.phase === 'ended' || value.phase === 'untracked') &&
    typeof value.confirmedAt === 'number' &&
    typeof value.elapsedSeconds === 'number' &&
    typeof value.accountedSeconds === 'number' &&
    isStringArray(value.windowTitles) &&
    (value.gameName === null || typeof value.gameName === 'string') &&
    (value.statsStatus === 'saved' || value.statsStatus === 'pending' ||
      value.statsStatus === 'resource-missing' || value.statsStatus === 'conflict') &&
    (value.statsRevision === null || typeof value.statsRevision === 'number') &&
    typeof stats.playTime === 'number' &&
    typeof stats.playCount === 'number' &&
    isStringArray(stats.visitedSessions) &&
    (value.endedAt === undefined || typeof value.endedAt === 'number') &&
    (value.durationSeconds === undefined || typeof value.durationSeconds === 'number') &&
    (value.exitCode === undefined || value.exitCode === null || typeof value.exitCode === 'number') &&
    (value.exitSignal === undefined || value.exitSignal === null || typeof value.exitSignal === 'string')
}

function isSuccessfulOperationResult(
  value: unknown,
): value is Extract<GameSessionOperationResult, { success: true }> {
  return isRecord(value) && value.success === true && isGameSessionSnapshot(value.session)
}

function requireSuccessfulOperationResult(value: unknown): Extract<GameSessionOperationResult, { success: true }> {
  if (!isSuccessfulOperationResult(value)) {
    throw new Error('Expected a successful game-session operation result with a public snapshot')
  }
  return value
}

function isGameSessionSnapshotArray(value: unknown): value is GameSessionSnapshot[] {
  return Array.isArray(value) && value.every(isGameSessionSnapshot)
}

function isSuccessfulSyncResult(
  value: unknown,
): value is Extract<GameSessionSyncResult, { success: true }> {
  return isRecord(value) && value.success === true && isGameSessionSnapshotArray(value.sessions)
}

function requireSuccessfulSyncResult(value: unknown): Extract<GameSessionSyncResult, { success: true }> {
  if (!isSuccessfulSyncResult(value)) {
    throw new Error('Expected a successful game-session sync result with public snapshots')
  }
  return value
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

class OwnedClock {
  elapsedMs = 0
  private sequence = 0
  private timers = new Map<number, { dueAt: number; callback: () => void }>()

  readonly setTimeout = (callback: () => void, delay = 0): number => {
    const id = ++this.sequence
    this.timers.set(id, { dueAt: this.elapsedMs + Math.max(0, delay), callback })
    return id
  }

  readonly clearTimeout = (id: unknown): void => {
    if (typeof id === 'number') this.timers.delete(id)
  }

  advanceBy(milliseconds: number): void {
    const deadline = this.elapsedMs + milliseconds
    let count = 0
    while (true) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.dueAt <= deadline)
        .sort((left, right) => left[1].dueAt - right[1].dueAt || left[0] - right[0])[0]
      if (!next) break
      if (++count > 32) throw new Error('owned launch clock exceeded callback bound')
      this.elapsedMs = next[1].dueAt
      this.timers.delete(next[0])
      next[1].callback()
    }
    this.elapsedMs = deadline
  }

  clearAll(): void {
    this.timers.clear()
  }
}

class OwnedChild extends EventEmitter {
  killCalls: string[] = []
  killResult = true
  exited = false

  constructor(readonly pid: number) { super() }
  unref(): this { return this }
  kill(signal: string): boolean {
    this.killCalls.push(signal)
    return this.killResult
  }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function canonicalType(value: unknown): string | null {
  if (value === 'game' || value === 'games') return 'games'
  if (value === 'soft' || value === 'software') return 'software'
  return null
}

function createFixture(options: {
  settingsReply?: unknown
  legacySettings?: unknown
  isPackaged?: boolean
  execPath?: string
  appPath?: string
  rufflePaths?: string[]
  guardSoftwareLaunchConfig?: boolean
} = {}) {
  const clock = new OwnedClock()
  const handlers = new Map<string, Handler>()
  const registrationOptions = new Map<string, any>()
  const children: OwnedChild[] = []
  const spawnCalls: Array<{ command: string; args: string[] }> = []
  const spawnWaiters = new Map<string, Array<{ afterIndex: number; resolve(child: OwnedChild): void }>>()
  const sentMessages: Array<{ role: string; channel: string; payload: any }> = []
  const records = new Map<string, any>()
  const queuedReads = new Map<string, Promise<any>>()
  const statsWrites: any[] = []
  const settingsReads: unknown[] = []
  const jsonSettingsReads: string[] = []
  const gameLaunchConfigReads: string[] = []
  const existingRufflePaths = new Set((options.rufflePaths ?? []).map(filePath => nodePath.win32.normalize(filePath).toLowerCase()))
  const settingsReply = Object.prototype.hasOwnProperty.call(options, 'settingsReply')
    ? options.settingsReply
    : { ok: true, settings: {} }
  const legacySettings = options.legacySettings ?? { useBuiltInFlashPlayer: true }
  let failedStatsWrites = 0
  let nextPid = 4100
  let forcedNextPid: number | null = null
  let nextSessionId = 0

  const key = (resourceType: string, resourceId: string) => `${resourceType}\u0000${resourceId}`
  const recordFor = (resourceType: string, resourceId: string) => records.get(key(resourceType, resourceId)) ?? null
  const seed = (resourceType: string, resourceId: string, value: any) => records.set(key(resourceType, resourceId), copy(value))
  const queueRead = (resourceType: string, resourceId: string, promise: Promise<any>) => queuedReads.set(key(resourceType, resourceId), promise)

  const applyStatsOperation = (input: any) => {
    const resourceType = canonicalType(input.resourceRef?.resourceType)
    const row = resourceType ? recordFor(resourceType, input.resourceRef.resourceId) : null
    if (!row) return { ok: true, status: 'resource-missing', marker: null, stats: null }
    const marker = row.executableSessionV1 ?? null
    const stats = {
      playTime: row.playTime ?? 0,
      playCount: row.playCount ?? 0,
      visitedSessions: Array.isArray(row.visitedSessions) ? [...row.visitedSessions] : [],
    }
    const expected = input.expectedMarker ?? null
    const sameMarker = JSON.stringify(marker) === JSON.stringify(expected)
    const sameSession = marker?.sessionId === input.sessionId && marker?.confirmedAt === input.confirmedAt
    if (sameSession && (marker.phase === 'ended' || (input.phase === 'start' && marker.phase === 'started'))) {
      return { ok: true, status: 'saved', marker: copy(marker), stats }
    }
    if (!sameMarker && !sameSession) return { ok: false, code: 'EXECUTABLE_SESSION_CONFLICT' }
    const revision = (marker?.revision ?? 0) + 1
    let nextMarker: any
    if (input.phase === 'start') {
      stats.playCount += 1
      stats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
      nextMarker = { version: 1, sessionId: input.sessionId, revision, phase: 'started', confirmedAt: input.confirmedAt, durationSeconds: 0, accountedSeconds: 0 }
    } else if (input.phase === 'checkpoint' && sameSession && marker.phase === 'started') {
      const elapsed = input.elapsedSeconds
      stats.playTime += Math.max(0, elapsed - marker.accountedSeconds)
      nextMarker = { ...marker, revision, durationSeconds: elapsed, accountedSeconds: elapsed, lastCheckpointAt: input.checkpointAt }
    } else if (input.phase === 'checkpoint') {
      stats.playCount += 1
      stats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
      stats.playTime += input.elapsedSeconds
      nextMarker = { version: 1, sessionId: input.sessionId, revision, phase: 'started', confirmedAt: input.confirmedAt, durationSeconds: input.elapsedSeconds, accountedSeconds: input.elapsedSeconds, lastCheckpointAt: input.checkpointAt }
    } else if (input.phase === 'end') {
      if (sameSession && marker.phase === 'started') stats.playTime += Math.max(0, input.durationSeconds - marker.accountedSeconds)
      else {
        stats.playCount += 1
        stats.visitedSessions.push(new Date(input.confirmedAt).toISOString())
        stats.playTime += input.durationSeconds
      }
      nextMarker = { version: 1, sessionId: input.sessionId, revision, phase: 'ended', confirmedAt: input.confirmedAt, durationSeconds: input.durationSeconds, accountedSeconds: input.durationSeconds }
    } else {
      return { ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' }
    }
    const updated = { ...row, ...stats, executableSessionV1: nextMarker }
    records.set(key(resourceType!, input.resourceRef.resourceId), updated)
    return { ok: true, status: 'saved', marker: copy(nextMarker), stats: copy(stats) }
  }

  const sqlite = {
    async getSettingsFromSqlite() {
      settingsReads.push(true)
      return settingsReply
    },
    async getResourceById(resourceTypeInput: string, resourceId: string) {
      const resourceType = canonicalType(resourceTypeInput)
      const resourceKey = resourceType ? key(resourceType, resourceId) : ''
      const queued = queuedReads.get(resourceKey)
      if (queued) {
        queuedReads.delete(resourceKey)
        return copy(await queued)
      }
      const value = recordFor(resourceType || '', resourceId)
      if (!value) return null
      const result = copy(value)
      if (options.guardSoftwareLaunchConfig && resourceType === 'software') {
        Object.defineProperty(result, 'launchConfig', {
          configurable: true,
          get() {
            gameLaunchConfigReads.push(resourceId)
            throw new Error('Software sessions must not read game launch configuration')
          },
        })
      }
      return result
    },
    recordExecutableSessionStats(input: any) {
      statsWrites.push(copy(input))
      if (failedStatsWrites > 0) {
        failedStatsWrites -= 1
        return { ok: false, code: 'DATABASE_BUSY' }
      }
      if (Array.isArray(input?.operations)) {
        const before = new Map(records)
        const results = input.operations.map(applyStatsOperation)
        const failure = results.find(result => !result.ok)
        if (failure) {
          records.clear()
          for (const [recordKey, row] of before) records.set(recordKey, row)
          return { ok: false, code: failure.code }
        }
        return { ok: true, results }
      }
      const result = applyStatsOperation(input)
      return result.ok ? { ok: true, result } : { ok: false, code: result.code }
    },
  }

  const mainContents = {
    isDestroyed: () => false,
    send: (channel: string, payload: any) => sentMessages.push({ role: 'main', channel, payload: copy(payload) }),
  }
  const folderContents = {
    isDestroyed: () => false,
    send: (channel: string, payload: any) => sentMessages.push({ role: 'folder', channel, payload: copy(payload) }),
  }
  const windowsById = new Map([[1, mainContents], [2, folderContents]])
  const roles = new Map<object, 'main' | 'folder'>([[mainContents, 'main'], [folderContents, 'folder']])
  const handlersRequire = (specifier: string): any => {
    if (specifier === 'child_process') return {
      spawn: (command: string, args: string[]) => {
        const child = new OwnedChild(forcedNextPid ?? ++nextPid)
        forcedNextPid = null
        children.push(child)
        const spawnIndex = spawnCalls.length
        spawnCalls.push({ command, args: [...args] })
        const waiters = spawnWaiters.get(command)
        const waiterIndex = waiters?.findIndex(waiter => waiter.afterIndex <= spawnIndex) ?? -1
        const waiter = waiterIndex >= 0 ? waiters?.splice(waiterIndex, 1)[0] : undefined
        if (waiters?.length === 0) spawnWaiters.delete(command)
        waiter?.resolve(child)
        return child
      },
      exec: () => undefined,
      execFile: () => undefined,
    }
    if (specifier === '../utils/ipc-gate') return {
      secureHandle: (_ipcMain: any, channel: string, handler: Handler, options: any) => {
        handlers.set(channel, handler)
        registrationOptions.set(channel, options)
      },
    }
    if (specifier === 'fs') return {
      existsSync: (candidate: unknown) => {
        const normalized = nodePath.win32.normalize(String(candidate))
        if (normalized.toLowerCase().endsWith(`\\${RUFFLE_RELATIVE_PATH.toLowerCase()}`)) {
          return existingRufflePaths.has(normalized.toLowerCase())
        }
        return true
      },
    }
    if (specifier === 'path') return nodePath.win32
    if (specifier === 'electron') return {
      app: {
        isPackaged: options.isPackaged ?? false,
        getAppPath: () => options.appPath ?? 'C:\\owned\\application\\resources\\app.asar',
      },
    }
    if (specifier === '../utils/windows-utils') return {
      getAllWindowTitlesByPID: async (pid: number) => [`window-${pid}`],
      minimizeWindowByPID: async () => true,
    }
    if (specifier === '../utils/file-utils') return {
      readJsonFile: async (candidate: string) => {
        jsonSettingsReads.push(candidate)
        return { success: true, data: { settings: legacySettings } }
      },
    }
    if (specifier === '../utils/data-root') return { usesRedirectedStorage: () => false }
    if (specifier === '../utils/round23-smoke-external-adapter') return {
      createRound23SmokeExternalAdapter: () => ({ requested: false, enabled: false, spawn: () => { throw new Error('unexpected adapter spawn') } }),
    }
    if (specifier === '../database/resource-identity') return { canonicalResourceIdentity: canonicalType }
    if (specifier === '../database/sqlite') return sqlite
    if (specifier === '../utils/trusted-webcontents') return {
      getTrustedWebContentsIds: () => [1, 2],
      getTrustedWebContents: (id: number) => windowsById.get(id),
      getTrustedRole: (contents: object) => roles.get(contents) ?? null,
    }
    if (specifier === 'crypto') return { randomUUID: () => `session-${++nextSessionId}` }
    throw new Error('Unexpected game process dependency: ' + specifier)
  }
  const ipcMain = { handle: () => undefined }
  const processStub = {
    env: { GRM_OWNED_GAME_PROCESS_FIXTURE: 'owned' },
    platform: 'win32',
    execPath: options.execPath ?? 'C:\\owned\\application\\GreenResourcesManager.exe',
    hrtime: { bigint: () => BigInt(Math.floor(clock.elapsedMs * 1e6)) },
  }
  const moduleObject = { exports: {} as any }
  runInNewContext(SERVICE_SOURCE, {
    require: handlersRequire,
    module: moduleObject,
    exports: moduleObject.exports,
    process: processStub,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Date,
    Promise,
    Map,
    Set,
    Number,
    Math,
    JSON,
    Object,
    Array,
    Reflect,
    Symbol,
    Error,
    console: { log() {}, warn() {}, error() {} },
    __dirname: nodePath.dirname(SERVICE_PATH),
  }, { filename: SERVICE_PATH })

  moduleObject.exports.registerIpcHandlers(ipcMain, () => ({ isDestroyed: () => false, webContents: mainContents }))
  const service = moduleObject.exports
  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error('Missing registered IPC channel: ' + channel)
    return await handler({ sender: mainContents }, ...args)
  }
  const flush = async (rounds = 12) => {
    for (let index = 0; index < rounds; index += 1) await Promise.resolve()
  }
  const finishLaunch = async (launch: Promise<any>, child: OwnedChild) => {
    child.emit('spawn')
    clock.advanceBy(1000)
    await flush()
    return await launch
  }
  const waitForSpawn = (command: string, launch: Promise<any>, afterIndex: number): Promise<OwnedChild> => {
    const existingIndex = spawnCalls.findIndex((call, index) => index >= afterIndex && call.command === command)
    if (existingIndex >= 0) {
      const child = children[existingIndex]
      if (!child) return Promise.reject(new Error('Spawn was recorded without its owned child: ' + command))
      return Promise.resolve(child)
    }
    return new Promise((resolve, reject) => {
      let settled = false
      const waiters = spawnWaiters.get(command) ?? []
      const waiter = {
        afterIndex,
        resolve: (child: OwnedChild) => {
          if (settled) return
          settled = true
          resolve(child)
        },
      }
      waiters.push(waiter)
      spawnWaiters.set(command, waiters)
      void launch.then(
        result => {
          if (settled) return
          settled = true
          const current = spawnWaiters.get(command)
          if (current) {
            const index = current.indexOf(waiter)
            if (index >= 0) current.splice(index, 1)
            if (current.length === 0) spawnWaiters.delete(command)
          }
          reject(new Error('Launch settled before the expected owned spawn: ' + JSON.stringify(result)))
        },
        error => {
          if (settled) return
          settled = true
          const current = spawnWaiters.get(command)
          if (current) {
            const index = current.indexOf(waiter)
            if (index >= 0) current.splice(index, 1)
            if (current.length === 0) spawnWaiters.delete(command)
          }
          reject(new Error('Launch rejected before the expected owned spawn: ' + String(error)))
        },
      )
    })
  }
  const cleanup = async () => {
    for (const child of children) {
      if (!child.exited && child.listenerCount('exit') > 0) {
        child.exited = true
        child.emit('exit', 0, null)
      }
    }
    await flush()
    clock.clearAll()
    for (const child of children) child.removeAllListeners()
  }
  return {
    clock, handlers, registrationOptions, children, spawnCalls, sentMessages, statsWrites, settingsReads, jsonSettingsReads,
    gameLaunchConfigReads,
    records, seed, queueRead, service, invoke, flush, finishLaunch, cleanup,
    waitForSpawn,
    failNextStatsWrite: () => { failedStatsWrites += 1 },
    reuseNextPid: (pid: number) => { forcedNextPid = pid },
  }
}

function gameRef(resourceId = 'game-session-fixture'): { resourceType: 'games'; resourceId: string } {
  return { resourceType: 'games', resourceId }
}

function seedGame(fixture: ReturnType<typeof createFixture>, resourceId = 'game-session-fixture') {
  fixture.seed('games', resourceId, {
    id: resourceId,
    resourceType: 'game',
    name: 'Fixture game',
    resourcePath: GAME_PATH,
    playTime: 5,
    playCount: 2,
    visitedSessions: ['old-visit'],
  })
}

function startFlashSession(fixture: ReturnType<typeof createFixture>, resourceId: string) {
  seedGame(fixture, resourceId)
  return fixture.invoke('launch-game-session', {
    resourceRef: gameRef(resourceId),
    executablePath: FLASH_PATH,
    gameName: 'Fixture Flash game',
    launchRoute: 'normal',
  })
}

async function expectFlashSettingsFailure(settingsReply: unknown) {
  const fixture = createFixture({ settingsReply })
  try {
    const result = await startFlashSession(fixture, 'flash-settings-failure')
    expect(result).toMatchObject({ success: false, error: '无法读取 Flash 播放器设置' })
    expect(fixture.spawnCalls).toEqual([])
    expect(fixture.settingsReads).toHaveLength(1)
    expect(fixture.jsonSettingsReads).toEqual([])
  } finally {
    await fixture.cleanup()
  }
}

describe('Flash support through the registered game-session callback', () => {
  it('uses committed SQLite settings and ignores a conflicting JSON decoy', async () => {
    const fixture = createFixture({
      settingsReply: {
        ok: true,
        settings: { useBuiltInFlashPlayer: false, customFlashPlayerPath: CUSTOM_FLASH_PLAYER_PATH },
      },
      legacySettings: { useBuiltInFlashPlayer: true },
    })
    try {
      const launchStart = fixture.spawnCalls.length
      const launch = startFlashSession(fixture, 'flash-sqlite-settings')
      const child = await fixture.waitForSpawn(CUSTOM_FLASH_PLAYER_PATH, launch, launchStart)
      expect(fixture.spawnCalls).toEqual([{ command: CUSTOM_FLASH_PLAYER_PATH, args: [FLASH_PATH] }])
      expect(fixture.settingsReads).toHaveLength(1)
      expect(fixture.jsonSettingsReads).toEqual([])
      const result = await fixture.finishLaunch(launch, child)
      expect(result.success).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  })

  it('finds the fixed development Ruffle file under this checkout', async () => {
    const fixture = createFixture({ rufflePaths: [DEV_RUFFLE_PATH] })
    try {
      const launchStart = fixture.spawnCalls.length
      const launch = startFlashSession(fixture, 'flash-dev-ruffle')
      const child = await fixture.waitForSpawn(DEV_RUFFLE_PATH, launch, launchStart)
      expect(fixture.spawnCalls).toEqual([{ command: DEV_RUFFLE_PATH, args: [FLASH_PATH] }])
      const result = await fixture.finishLaunch(launch, child)
      expect(result.success).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  })

  it.each([
    [
      'packaged primary location',
      {
        isPackaged: true,
        execPath: 'C:\\owned\\application\\GreenResourcesManager.exe',
        appPath: 'C:\\owned\\application\\resources\\app.asar',
        expectedPath: nodePath.win32.join('C:\\owned\\application', RUFFLE_RELATIVE_PATH),
      },
    ],
    [
      'packaged app-path fallback',
      {
        isPackaged: true,
        execPath: 'C:\\owned\\application\\GreenResourcesManager.exe',
        appPath: 'C:\\owned\\alternate\\resources\\app.asar',
        expectedPath: nodePath.win32.resolve('C:\\owned\\alternate\\resources', '..', RUFFLE_RELATIVE_PATH),
      },
    ],
  ])('finds Ruffle at the %s', async (_label, locations) => {
    const { isPackaged, execPath, appPath, expectedPath } = locations as {
      isPackaged: boolean
      execPath: string
      appPath: string
      expectedPath: string
    }
    const fixture = createFixture({ isPackaged, execPath, appPath, rufflePaths: [expectedPath] })
    try {
      const launchStart = fixture.spawnCalls.length
      const launch = startFlashSession(fixture, `flash-${String(_label).replace(/ /g, '-')}`)
      const child = await fixture.waitForSpawn(expectedPath, launch, launchStart)
      expect(fixture.spawnCalls).toEqual([{ command: expectedPath, args: [FLASH_PATH] }])
      const result = await fixture.finishLaunch(launch, child)
      expect(result.success).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  })

  it('fails without spawning when packaged Ruffle is absent', async () => {
    const fixture = createFixture({
      isPackaged: true,
      execPath: 'C:\\owned\\application\\GreenResourcesManager.exe',
      appPath: 'C:\\owned\\application\\resources\\app.asar',
    })
    try {
      const result = await startFlashSession(fixture, 'flash-packaged-ruffle-absent')
      expect(result).toMatchObject({ success: false })
      expect(fixture.spawnCalls).toEqual([])
      expect(fixture.settingsReads).toHaveLength(1)
    } finally {
      await fixture.cleanup()
    }
  })

  it.each([
    ['unsuccessful SQLite reply', { ok: false, code: 'SETTINGS_NOT_FOUND' }],
    ['malformed SQLite settings root', { ok: true, settings: [] }],
  ])('fails closed on an %s without spawning', async (_label, settingsReply) => {
    await expectFlashSettingsFailure(settingsReply)
  })

  it('fails closed when the SQLite settings read rejects without spawning', async () => {
    await expectFlashSettingsFailure(Promise.reject(new Error('synthetic SQLite failure')))
  })
})

describe('software sessions through the registered game-session callback', () => {
  it('records software-table stats without reading game launch config and terminates the exact session', async () => {
    const fixture = createFixture({ guardSoftwareLaunchConfig: true })
    const resourceRef = { resourceType: 'software' as const, resourceId: 'software-modern-session' }
    fixture.seed('software', resourceRef.resourceId, {
      id: resourceRef.resourceId,
      resourceType: 'software',
      name: 'Fixture software',
      resourcePath: GAME_PATH,
      playTime: 4,
      playCount: 1,
      visitedSessions: [],
    })
    const input = {
      resourceRef,
      executablePath: GAME_PATH,
      gameName: 'Fixture software',
      launchRoute: 'normal',
    }
    expect('launchConfig' in input).toBe(false)

    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke('launch-game-session', input)
      const child = await fixture.waitForSpawn(GAME_PATH, launch, spawnStart)
      expect(fixture.spawnCalls).toContainEqual({ command: GAME_PATH, args: [] })

      const running = await fixture.finishLaunch(launch, child)
      expect(running).toMatchObject({
        success: true,
        session: { resourceRef, phase: 'running', statsStatus: 'saved' },
      })
      const sessionId = running.session.sessionId as string
      expect(sessionId).toEqual(expect.any(String))
      expect(fixture.gameLaunchConfigReads).toEqual([])
      expect(fixture.settingsReads).toHaveLength(0)

      const startWrites = fixture.statsWrites.filter(write => write.phase === 'start')
      expect(startWrites).toHaveLength(1)
      expect(startWrites[0]).toMatchObject({ resourceRef, sessionId })
      expect(fixture.records.get(`software\u0000${resourceRef.resourceId}`)).toMatchObject({ playCount: 2 })

      const stale = await fixture.invoke('terminate-game-session', {
        resourceRef,
        sessionId: 'different-session',
      })
      expect(stale).toMatchObject({ success: false, error: 'GAME_SESSION_CHANGED' })
      expect(child.killCalls).toEqual([])

      const terminating = fixture.invoke('terminate-game-session', { resourceRef, sessionId })
      expect(child.killCalls).toEqual(['SIGTERM'])
      child.exited = true
      child.emit('exit', 0, null)
      const ended = requireSuccessfulOperationResult(await terminating)
      expect(ended.session).toMatchObject({ resourceRef, sessionId, phase: 'ended' })

      const endWrites = fixture.statsWrites.filter(write => write.phase === 'end')
      expect(endWrites).toHaveLength(1)
      expect(endWrites[0]).toMatchObject({ resourceRef, sessionId })
      expect(fixture.records.get(`software\u0000${resourceRef.resourceId}`)).toMatchObject({ playCount: 2 })
      expect(fixture.gameLaunchConfigReads).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })
})

describe('game session service through its registered IPC entry points', () => {
  it.each([
    ['launch-game', [GAME_PATH, 'Legacy game'], 'launch-game-with-locale', [LOCALE_PATH, GAME_PATH, 'Blocked locale']],
    ['launch-game-with-locale', [LOCALE_PATH, GAME_PATH, 'Legacy locale'], 'launch-game', [GAME_PATH, 'Blocked normal']],
  ])('uses the same accepted ticket for legacy %s through its result settlement', async (firstChannel, firstArgs, blockedChannel, blockedArgs) => {
    const fixture = createFixture()
    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke(firstChannel, ...firstArgs)
      const child = await fixture.waitForSpawn(String(firstArgs[0]), launch, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(String(firstArgs[0]))
      const gatePromise = fixture.service.beginApplicationExit('exit-ticket', 'quit')
      let gateSettled = false
      void gatePromise.then(() => { gateSettled = true })
      await fixture.flush()
      expect(gateSettled).toBe(false)

      const blocked = await fixture.invoke(blockedChannel, ...blockedArgs)
      expect(blocked).toMatchObject({ success: false, error: 'EXIT_FINISHING' })
      expect(fixture.children).toHaveLength(1)

      const result = await fixture.finishLaunch(launch, child)
      expect(result.success).toBe(true)
      await expect(gatePromise).resolves.toEqual({ ok: true })
      expect(fixture.service.abortApplicationExit('exit-ticket', 'EXIT_CANCELLED')).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  })

  it('holds a modern preflight ticket before its first await and reuses it through the normal launch path', async () => {
    const fixture = createFixture()
    const ref = gameRef()
    seedGame(fixture)
    const preflight = deferred<any>()
    fixture.queueRead('games', ref.resourceId, preflight.promise)
    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke('launch-game-session', {
        resourceRef: ref,
        executablePath: GAME_PATH,
        gameName: 'Fixture game',
        launchRoute: 'normal',
      })
      await fixture.flush()

      const duplicate = await fixture.invoke('launch-game-session', {
        resourceRef: { resourceType: 'game', resourceId: ref.resourceId },
        executablePath: SECOND_GAME_PATH,
        launchRoute: 'normal',
      })
      expect(duplicate).toMatchObject({ success: false, error: 'GAME_ALREADY_RUNNING' })

      const gatePromise = fixture.service.beginApplicationExit('exit-modern', 'quit')
      let gateSettled = false
      void gatePromise.then(() => { gateSettled = true })
      await fixture.flush()
      expect(gateSettled).toBe(false)
      const legacyDuringGate = await fixture.invoke('launch-game-with-locale', LOCALE_PATH, SECOND_GAME_PATH, 'Blocked legacy')
      expect(legacyDuringGate).toMatchObject({ success: false, error: 'EXIT_FINISHING' })

      preflight.resolve(fixture.records.get('games\u0000' + ref.resourceId))
      await fixture.flush()
      const child = await fixture.waitForSpawn(GAME_PATH, launch, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      const result = await fixture.finishLaunch(launch, child)
      expect(result).toMatchObject({
        success: true,
        session: { resourceRef: ref, phase: 'running', statsStatus: 'saved', statsRevision: 1 },
      })
      await expect(gatePromise).resolves.toEqual({ ok: true })
      expect(gateSettled).toBe(true)
      expect(fixture.statsWrites.filter(write => write.phase === 'start')).toHaveLength(1)
      expect(fixture.registrationOptions.get('launch-game-session')).toEqual({ allowedRoles: ['main', 'folder'] })
      expect(fixture.registrationOptions.get('terminate-game-session')).toEqual({ allowedRoles: ['main', 'folder'] })
      expect(fixture.registrationOptions.get('sync-game-sessions')).toEqual({ allowedRoles: ['main', 'folder'] })
      fixture.service.abortApplicationExit('exit-modern', 'EXIT_CANCELLED')
    } finally {
      preflight.resolve(fixture.records.get('games\u0000' + ref.resourceId))
      await fixture.cleanup()
    }
  })

  it('returns an ended session only after the owned exit event and preserves exact target identity', async () => {
    const fixture = createFixture()
    const ref = gameRef()
    seedGame(fixture)
    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke('launch-game-session', {
        resourceRef: ref,
        executablePath: GAME_PATH,
        gameName: 'Fixture game',
        launchRoute: 'normal',
      })
      const child = await fixture.waitForSpawn(GAME_PATH, launch, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      const running = await fixture.finishLaunch(launch, child)
      expect(running.session.phase).toBe('running')
      fixture.clock.advanceBy(7000)

      const wrongTarget = await fixture.invoke('terminate-game-session', { resourceRef: ref, sessionId: 'old-session' })
      expect(wrongTarget).toMatchObject({ success: false, error: 'GAME_SESSION_CHANGED' })
      const terminating = fixture.invoke('terminate-game-session', { resourceRef: ref, sessionId: running.session.sessionId })
      expect(child.killCalls).toEqual(['SIGTERM'])
      child.exited = true
      child.emit('exit', 0, null)
      const ended = requireSuccessfulOperationResult(await terminating)
      expect(ended).toMatchObject({
        success: true,
        session: { phase: 'ended', durationSeconds: 7, elapsedSeconds: 7, statsStatus: 'saved', statsRevision: 2 },
      })
      expect(ended.session.stats).toMatchObject({ playTime: 12, playCount: 3 })
      expect(fixture.sentMessages.filter(item => item.channel === 'game-process-ended')).toEqual([])
      const targeted = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: running.session.sessionId }] }),
      )
      expect(targeted.sessions).toHaveLength(1)
      expect(targeted.sessions[0]).toMatchObject({ sessionId: running.session.sessionId, phase: 'ended', durationSeconds: 7 })

      const nextSpawnStart = fixture.spawnCalls.length
      const nextLaunch = fixture.invoke('launch-game-session', {
        resourceRef: ref,
        executablePath: SECOND_GAME_PATH,
        launchRoute: 'normal',
      })
      const nextChild = await fixture.waitForSpawn(SECOND_GAME_PATH, nextLaunch, nextSpawnStart)
      expect(fixture.children).toContain(nextChild)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(SECOND_GAME_PATH)
      const next = await fixture.finishLaunch(nextLaunch, nextChild)
      expect(next.session.sessionId).not.toBe(running.session.sessionId)
      const stale = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: running.session.sessionId }] }),
      )
      expect(stale.sessions).toEqual([])
      const current = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: next.session.sessionId }] }),
      )
      expect(current.sessions).toMatchObject([{ sessionId: next.session.sessionId, phase: 'running' }])
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not let a late session with a reused PID end or terminate the newer owned process', async () => {
    const fixture = createFixture()
    const firstRef = gameRef('first-resource')
    const secondRef = gameRef('second-resource')
    seedGame(fixture, firstRef.resourceId)
    seedGame(fixture, secondRef.resourceId)
    try {
      const firstSpawnStart = fixture.spawnCalls.length
      const firstLaunch = fixture.invoke('launch-game-session', {
        resourceRef: firstRef, executablePath: GAME_PATH, launchRoute: 'normal',
      })
      const firstChild = await fixture.waitForSpawn(GAME_PATH, firstLaunch, firstSpawnStart)
      expect(fixture.children).toContain(firstChild)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      const first = await fixture.finishLaunch(firstLaunch, firstChild)
      const reusedPid = first.session.pid
      fixture.clock.advanceBy(4000)
      firstChild.exited = true
      firstChild.emit('exit', 0, null)
      await fixture.flush()
      expect(fixture.records.get('games\u0000' + firstRef.resourceId).playTime).toBe(9)

      fixture.reuseNextPid(reusedPid)
      const secondSpawnStart = fixture.spawnCalls.length
      const secondLaunch = fixture.invoke('launch-game-session', {
        resourceRef: secondRef, executablePath: SECOND_GAME_PATH, launchRoute: 'normal',
      })
      const secondChild = await fixture.waitForSpawn(SECOND_GAME_PATH, secondLaunch, secondSpawnStart)
      expect(fixture.children).toContain(secondChild)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(SECOND_GAME_PATH)
      expect(secondChild).not.toBe(firstChild)
      const second = await fixture.finishLaunch(secondLaunch, secondChild)
      expect(second.session.pid).toBe(reusedPid)

      firstChild.emit('exit', 91, null)
      await fixture.flush()
      const staleTerminate = await fixture.invoke('terminate-game-session', {
        resourceRef: firstRef,
        sessionId: first.session.sessionId,
      })
      expect(staleTerminate).toMatchObject({ success: true, session: { phase: 'ended', sessionId: first.session.sessionId } })
      expect(secondChild.killCalls).toEqual([])
      const secondSync = requireSuccessfulSyncResult(await fixture.invoke('sync-game-sessions', {
        targets: [{ resourceRef: secondRef, sessionId: second.session.sessionId }],
      }))
      expect(secondSync.sessions).toMatchObject([{ phase: 'running', sessionId: second.session.sessionId, pid: reusedPid }])
    } finally {
      await fixture.cleanup()
    }
  })

  it('checkpoints only accounted deltas and resumes the same session after an aborted quit', async () => {
    const fixture = createFixture()
    const ref = gameRef('checkpoint-game')
    seedGame(fixture, ref.resourceId)
    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke('launch-game-session', {
        resourceRef: ref,
        executablePath: GAME_PATH,
        launchRoute: 'normal',
      })
      const child = await fixture.waitForSpawn(GAME_PATH, launch, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      const running = await fixture.finishLaunch(launch, child)
      fixture.clock.advanceBy(23000)
      expect(await fixture.service.beginApplicationExit('exit-checkpoint', 'quit')).toEqual({ ok: true })
      expect(await fixture.service.checkpointApplicationQuit('exit-checkpoint')).toEqual({ ok: true })
      expect(fixture.records.get('games\u0000' + ref.resourceId)).toMatchObject({ playTime: 28 })
      const checkpointMessages = fixture.sentMessages
        .filter(item => item.channel === 'game-session-changed' && item.payload.sessionId === running.session.sessionId)
      const afterCheckpoint = checkpointMessages[checkpointMessages.length - 1]?.payload
      expect(afterCheckpoint).toMatchObject({ phase: 'running', accountedSeconds: 23, statsRevision: 2, stats: { playTime: 28 } })

      expect(fixture.service.abortApplicationExit('exit-checkpoint', 'EXIT_RESUME_FAILED')).toBe(true)
      fixture.clock.advanceBy(8000)
      child.exited = true
      child.emit('exit', 0, null)
      await fixture.flush()
      expect(fixture.records.get('games\u0000' + ref.resourceId)).toMatchObject({ playTime: 36, playCount: 3 })
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not retry pending statistics from sync while a restore gate is held', async () => {
    const fixture = createFixture()
    const ref = gameRef('pending-statistics-game')
    seedGame(fixture, ref.resourceId)
    fixture.failNextStatsWrite()
    try {
      const spawnStart = fixture.spawnCalls.length
      const launch = fixture.invoke('launch-game-session', {
        resourceRef: ref,
        executablePath: GAME_PATH,
        launchRoute: 'normal',
      })
      const child = await fixture.waitForSpawn(GAME_PATH, launch, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      const running = await fixture.finishLaunch(launch, child)
      expect(running).toMatchObject({ success: true, session: { statsStatus: 'pending', statsRevision: null } })
      expect(fixture.statsWrites).toHaveLength(1)

      expect(await fixture.service.beginApplicationExit('restore-pending', 'restore'))
        .toEqual({ ok: false, code: 'EXIT_GAME_SESSION_BUSY' })
      const heldSync = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: running.session.sessionId }] }),
      )
      expect(heldSync.sessions).toMatchObject([{ statsStatus: 'pending', sessionId: running.session.sessionId }])
      expect(fixture.statsWrites).toHaveLength(1)

      expect(fixture.service.abortApplicationExit('restore-pending', 'EXIT_GAME_SESSION_BUSY')).toBe(true)
      const retried = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: running.session.sessionId }] }),
      )
      expect(retried.sessions).toMatchObject([{ statsStatus: 'saved', statsRevision: 1 }])
      expect(fixture.statsWrites).toHaveLength(2)
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects restore with an owned child, releases only its matching attempt, and keeps recovery-required closed', async () => {
    const fixture = createFixture()
    try {
      const spawnStart = fixture.spawnCalls.length
      const legacy = fixture.invoke('launch-game', GAME_PATH, 'Legacy game')
      const child = await fixture.waitForSpawn(GAME_PATH, legacy, spawnStart)
      expect(fixture.children).toContain(child)
      expect(fixture.spawnCalls.map(call => call.command)).toContain(GAME_PATH)
      await fixture.finishLaunch(legacy, child)
      expect(await fixture.service.beginApplicationExit('restore-busy', 'restore'))
        .toEqual({ ok: false, code: 'EXIT_GAME_SESSION_BUSY' })
      expect(fixture.statsWrites).toEqual([])
      expect(fixture.service.abortApplicationExit('stale-attempt', 'EXIT_CANCELLED')).toBe(false)
      expect(fixture.service.abortApplicationExit('restore-busy', 'EXIT_GAME_SESSION_BUSY')).toBe(true)

      expect(await fixture.service.beginApplicationExit('restore-recovery', 'restore')).toEqual({ ok: false, code: 'EXIT_GAME_SESSION_BUSY' })
      expect(fixture.service.abortApplicationExit('restore-recovery', 'EXIT_RESTORE_RECOVERY_REQUIRED')).toBe(false)
      const blocked = await fixture.invoke('launch-game', SECOND_GAME_PATH, 'Blocked after recovery error')
      expect(blocked).toMatchObject({ success: false, error: 'EXIT_RESTORE_RECOVERY_REQUIRED' })
    } finally {
      await fixture.cleanup()
    }
  })

  it('projects persisted starts as untracked without clock growth and never returns a newer session for an old target', async () => {
    const fixture = createFixture()
    const ref = gameRef('historical-game')
    fixture.seed('games', ref.resourceId, {
      id: ref.resourceId, resourceType: 'game', name: 'Historical game',
      playTime: 120, playCount: 4, visitedSessions: ['saved'],
      executableSessionV1: {
        version: 1, sessionId: 'persisted-start', revision: 6, phase: 'started',
        confirmedAt: Date.UTC(2026, 9, 31, 11), durationSeconds: 13, accountedSeconds: 13,
      },
    })
    try {
      const first = requireSuccessfulSyncResult(
        await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref, sessionId: 'persisted-start' }] }),
      )
      expect(first.sessions).toMatchObject([{ phase: 'untracked', pid: null, elapsedSeconds: 13, accountedSeconds: 13, statsRevision: 6 }])
      fixture.clock.advanceBy(60000)
      const second = requireSuccessfulSyncResult(await fixture.invoke('sync-game-sessions', { targets: [{ resourceRef: ref }] }))
      expect(second.sessions[0].elapsedSeconds).toBe(13)
      expect(second.sessions[0].accountedSeconds).toBe(13)
      expect(fixture.statsWrites).toEqual([])
    } finally {
      await fixture.cleanup()
    }
  })
})
