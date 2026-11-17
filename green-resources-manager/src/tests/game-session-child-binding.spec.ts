// @vitest-environment node

import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import nodePath from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SERVICE_PATH = nodePath.resolve(process.cwd(), 'electron', 'services', 'game-process.js')
const serviceRequire = createRequire(SERVICE_PATH)
const nativeRequire = createRequire(import.meta.url)
const moduleApi = nativeRequire('node:module') as {
  _load: (request: string, parent: { filename?: string } | null, isMain: boolean) => unknown
}
const GAME_PATH = 'C:\\owned\\games\\binding\\game.exe'
const SECOND_GAME_PATH = 'C:\\owned\\games\\binding\\second.exe'
const RUNNER_PATH = 'C:\\owned\\tools\\runner.exe'
const FILETIME_2024 = '133485408000000000'
const CHILD_KEY = 'a'.repeat(32)
const RENDERER_KEY = 'b'.repeat(32)
const BIND_NONCE = 'c'.repeat(32)
const RESOURCE_REF = { resourceType: 'games', resourceId: 'binding-game' }
const SECOND_RESOURCE_REF = { resourceType: 'games', resourceId: 'binding-game-2' }
const LAUNCH_CONFIG = {
  version: 3,
  mode: 'tool',
  toolId: 'custom-runner',
  entry: null,
  extraArgs: ['--quiet'],
  workingDirectory: { mode: 'resource' },
}

const activeFixtures = new Set<{ cleanup(): void; release(): Promise<void> }>()

afterEach(async () => {
  try {
    for (const fixture of [...activeFixtures]) {
      try {
        await fixture.release()
      } finally {
        fixture.cleanup()
      }
    }
  } finally {
    activeFixtures.clear()
    vi.clearAllTimers()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(reason: unknown): void }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

class FakeTracker extends EventEmitter {
  child = { pid: 909 }
  initCalls: any[] = []
  listCalls = 0
  prepareCalls: string[] = []
  commitCalls: string[] = []
  cancelDiscoveryCalls = 0
  terminateCalls: string[] = []
  minimizeCalls: string[] = []
  releaseCalls = 0
  targetAlive = true
  sampleElapsedSeconds = 12
  failLaunchInitCode: string | null = null
  commitTimeouts = 0
  commitGate: Deferred<any> | null = null
  commitStarted: Deferred<void> | null = null
  closeBeforeCommitAck = false
  deferredList: Deferred<any> | null = null
  deferredListStarted: Deferred<void> | null = null
  terminateResult: any = null
  emitExitBeforeTerminateAck = false
  minimizeCount = 1
  targetPid = 303
  targetImagePath = GAME_PATH
  creationTime = FILETIME_2024
  canTerminate = true
  prepareGate: Deferred<any> | null = null
  prepareStarted: Deferred<void> | null = null
  sampleGate: Deferred<any> | null = null
  sampleStarted: Deferred<void> | null = null
  sampleFailure = false
  sampleFailureClosesConnection = false
  launchSettingsMarker: string | null = null

  async init(payload: any) {
    this.initCalls.push(copy(payload))
    if (payload.mode === 'launch-child' && this.failLaunchInitCode) {
      const error = new Error(this.failLaunchInitCode) as Error & { code: string }
      error.code = this.failLaunchInitCode
      throw error
    }
    return payload.mode === 'observe-only'
      ? { mode: 'observe-only' }
      : { mode: 'job', rootPid: 808, rootCreationTime: FILETIME_2024 }
  }

  async cancelDiscovery() {
    this.cancelDiscoveryCalls += 1
    return { cancelled: true }
  }

  async listCandidates() {
    this.listCalls += 1
    if (this.deferredList) {
      const pending = this.deferredList
      this.deferredList = null
      this.deferredListStarted?.resolve()
      return await pending.promise
    }
    return {
      candidates: [
        {
          candidateKey: RENDERER_KEY,
          pid: 202,
          displayName: 'Electron.exe',
          imagePath: 'C:\\owned\\app\\Electron.exe',
          windowTitle: null,
          startedAt: FILETIME_2024,
        },
        {
          candidateKey: CHILD_KEY,
          pid: this.targetPid,
          displayName: 'game.exe',
          imagePath: this.targetImagePath,
          windowTitle: 'Game Window',
          startedAt: this.creationTime,
        },
      ],
      truncated: false,
      expiresInMs: 30000,
    }
  }

  async prepareBind(candidateKey: string) {
    this.prepareCalls.push(candidateKey)
    if (candidateKey !== CHILD_KEY) throw Object.assign(new Error('CANDIDATE_STALE'), { code: 'CANDIDATE_STALE' })
    this.prepareStarted?.resolve()
    if (this.prepareGate) return await this.prepareGate.promise
    return {
      bindNonce: BIND_NONCE,
      identity: {
        pid: this.targetPid,
        creationTime: this.creationTime,
        imagePath: this.targetImagePath,
        userSid: 'S-1-5-21-owned',
        sessionId: 1,
        inJob: true,
      },
      canTerminate: this.canTerminate,
    }
  }

  async commitBind(bindNonce: string) {
    this.commitCalls.push(bindNonce)
    this.commitStarted?.resolve()
    if (this.commitGate) return await this.commitGate.promise
    if (this.commitTimeouts > 0) {
      this.commitTimeouts -= 1
      throw Object.assign(new Error('HELPER_REQUEST_TIMEOUT'), { code: 'HELPER_REQUEST_TIMEOUT' })
    }
    if (this.closeBeforeCommitAck) {
      this.closeBeforeCommitAck = false
      this.emit('close', { code: 0, signal: null })
    }
    return { pid: this.targetPid, confirmedAt: FILETIME_2024, elapsedSeconds: 0, canTerminate: this.canTerminate }
  }

  async abortBind() { return { aborted: true } }

  async sample() {
    if (this.sampleStarted) this.sampleStarted.resolve()
    if (this.sampleFailure) {
      const error = Object.assign(new Error('HELPER_DISCONNECTED'), { code: 'HELPER_DISCONNECTED' })
      if (this.sampleFailureClosesConnection) this.emit('protocolError', error)
      throw error
    }
    if (this.sampleGate) {
      const gate = this.sampleGate
      this.sampleGate = null
      return await gate.promise
    }
    return { elapsedSeconds: this.sampleElapsedSeconds, live: this.targetAlive }
  }

  async terminate(bindNonce: string) {
    this.terminateCalls.push(bindNonce)
    this.targetAlive = false
    if (this.emitExitBeforeTerminateAck) {
      this.emit('exited', { bindNonce, elapsedSeconds: this.sampleElapsedSeconds, exitCode: 0 })
    }
    return this.terminateResult ?? { terminated: true, elapsedSeconds: this.sampleElapsedSeconds }
  }

  async minimize(bindNonce: string) {
    this.minimizeCalls.push(bindNonce)
    return { minimizedCount: this.minimizeCount }
  }

  async release() {
    this.releaseCalls += 1
    // Closing the helper channel deliberately leaves the synthetic game alive.
    return { released: true }
  }
}

class FakeDirectChild extends EventEmitter {
  exitCode: number | null = null
  signalCode: string | null = null
  killed = false

  constructor(
    readonly pid: number,
    private readonly killCalls: Array<{ pid: number; signal: string }>,
  ) {
    super()
  }

  unref() { return this }

  kill(signal: string) {
    this.killCalls.push({ pid: this.pid, signal })
    this.killed = true
    return true
  }

  emitExit(code: number | null = 0, signal: string | null = null) {
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
  }
}

function createFixture(options: {
  oldMarker?: boolean
  failLaunchInitCode?: string
  openGameProcessTrackerRejectOnceCode?: string
  failedStartWrites?: number
  failOperationBatches?: number
  metricsUnavailable?: boolean
  directPids?: number[]
} = {}) {
  const handlers = new Map<string, (...args: any[]) => any>()
  const registrationOptions = new Map<string, any>()
  const tracker = new FakeTracker()
  tracker.failLaunchInitCode = options.failLaunchInitCode ?? null
  const trackerInstances = [tracker]
  let trackerOpenIndex = 0
  let helperOpenCalls = 0
  const helperOpenRejectCode = options.openGameProcessTrackerRejectOnceCode ?? null
  let helperOpenRejects = helperOpenRejectCode ? 1 : 0
  const timerCallbacks: Array<() => void> = []
  const timerIds: number[] = []
  let timerId = 0
  let fakeNow = Date.now()
  const timers = new Map<number, { callback: () => void; cleared: boolean }>()
  const setOwnedTimeout = (callback: () => void) => {
    const id = ++timerId
    timers.set(id, { callback, cleared: false })
    timerCallbacks.push(callback)
    timerIds.push(id)
    return { id, unref() {} }
  }
  const clearOwnedTimeout = (handle: any) => {
    if (handle && Number.isSafeInteger(handle.id)) {
      const timer = timers.get(handle.id)
      if (timer) timer.cleared = true
    }
  }
  const sent: Array<{ channel: string; payload: any }> = []
  const otherSent: Array<{ channel: string; payload: any }> = []
  const statsWrites: any[] = []
  const directChildren: FakeDirectChild[] = []
  const directKillCalls: Array<{ pid: number; signal: string }> = []
  const execCommands: string[] = []
  const minimizeCalls: number[] = []
  const titleLookups: unknown[] = []
  let minimizeImplementation: (pid: number) => Promise<boolean> = async () => true
  let titleLookupImplementation: (pid: unknown) => Promise<unknown> = async () => []
  let failedStartWrites = options.failedStartWrites ?? 0
  let failedOperationBatches = options.failOperationBatches ?? 0
  let uuid = 0
  const marker = options.oldMarker
    ? {
      version: 1,
      sessionId: 'old-session',
      revision: 4,
      phase: 'started',
      confirmedAt: 1704060000000,
      durationSeconds: 45,
      accountedSeconds: 45,
    }
    : null
  const records = new Map<string, any>([[RESOURCE_REF.resourceId, {
    id: RESOURCE_REF.resourceId,
    name: 'Binding game',
    resourcePath: GAME_PATH,
    storageBinding: null,
    launchConfig: copy(LAUNCH_CONFIG),
    playTime: marker ? 45 : 0,
    playCount: marker ? 2 : 0,
    visitedSessions: marker ? ['old'] : [],
    executableSessionV1: marker,
  }]])
  const statsFor = (row: any) => ({
    playTime: row?.playTime ?? 0,
    playCount: row?.playCount ?? 0,
    visitedSessions: [...(row?.visitedSessions ?? [])],
  })
  const applyStats = (input: any) => {
    const row = records.get(input.resourceRef.resourceId)
    if (!row) return { ok: true, status: 'resource-missing', marker: null, stats: null }
    if (input.phase === 'start') {
      const nextMarker = {
        version: 1,
        sessionId: input.sessionId,
        revision: (row.executableSessionV1?.revision ?? 0) + 1,
        phase: 'started',
        confirmedAt: input.confirmedAt,
        durationSeconds: 0,
        accountedSeconds: 0,
      }
      row.playCount = (row.playCount ?? 0) + 1
      row.visitedSessions = [...(row.visitedSessions ?? []), new Date(input.confirmedAt).toISOString()]
      row.executableSessionV1 = nextMarker
      return { ok: true, status: 'saved', marker: copy(nextMarker), stats: statsFor(row) }
    }
    if (input.phase === 'checkpoint') {
      const previous = row.executableSessionV1
      const elapsedSeconds = Math.max(previous?.accountedSeconds ?? 0, input.elapsedSeconds)
      row.playTime = (row.playTime ?? 0) + Math.max(0, elapsedSeconds - (previous?.accountedSeconds ?? 0))
      const nextMarker = {
        ...(previous ?? { version: 1, sessionId: input.sessionId, confirmedAt: input.confirmedAt, phase: 'started' }),
        revision: (previous?.revision ?? 0) + 1,
        durationSeconds: elapsedSeconds,
        accountedSeconds: elapsedSeconds,
        lastCheckpointAt: input.checkpointAt,
      }
      row.executableSessionV1 = nextMarker
      return { ok: true, status: 'saved', marker: copy(nextMarker), stats: statsFor(row) }
    }
    const previous = row.executableSessionV1
    const durationSeconds = Math.max(previous?.accountedSeconds ?? 0, input.durationSeconds)
    row.playTime = (row.playTime ?? 0) + Math.max(0, durationSeconds - (previous?.accountedSeconds ?? 0))
    const nextMarker = {
      ...(previous ?? { version: 1, sessionId: input.sessionId, confirmedAt: input.confirmedAt }),
      revision: (previous?.revision ?? 0) + 1,
      phase: 'ended',
      durationSeconds,
      accountedSeconds: durationSeconds,
    }
    row.executableSessionV1 = nextMarker
    return { ok: true, status: 'saved', marker: copy(nextMarker), stats: statsFor(row) }
  }
  const sqlite = {
    async getResourceById(_type: string, id: string) {
      const row = records.get(id)
      return row ? copy(row) : null
    },
    async getSettingsFromSqlite() {
      return {
        ok: true,
        settings: {
          game: {
            launchTools: {
              version: 3,
              profiles: [{
                id: 'custom-runner',
                label: 'Custom runner',
                kind: 'custom',
                executablePath: RUNNER_PATH,
                customLaunch: {
                  version: 1,
                  lifecycle: 'child',
                  argv: [{ kind: 'extraArgs' }],
                },
              }],
            },
          },
        },
      }
    },
    recordExecutableSessionStats(input: any) {
      statsWrites.push(copy(input))
      if (!Array.isArray(input.operations) && input.phase === 'start' && failedStartWrites > 0) {
        failedStartWrites -= 1
        return { ok: false, code: 'DATABASE_BUSY' }
      }
      if (Array.isArray(input.operations)) {
        if (failedOperationBatches > 0) {
          failedOperationBatches -= 1
          return { ok: false, code: 'DATABASE_BUSY' }
        }
        const results = input.operations.map(applyStats)
        return { ok: true, results }
      }
      const result = applyStats(input)
      return { ok: true, result }
    },
  }

  vi.useFakeTimers({ now: fakeNow })

  const mainFrame = { processId: 2, osProcessId: 202, routingId: 20, url: 'app://main' }
  const sender = Object.assign(new EventEmitter(), {
    mainFrame,
    isDestroyed: () => false,
    send: (channel: string, payload: any) => sent.push({ channel, payload: copy(payload) }),
  })
  const otherFrame = { processId: 4, osProcessId: 404, routingId: 40, url: 'app://folder' }
  const otherSender = Object.assign(new EventEmitter(), {
    mainFrame: otherFrame,
    isDestroyed: () => false,
    send: (channel: string, payload: any) => otherSent.push({ channel, payload: copy(payload) }),
  })
  const trustedById = new Map([[1, sender], [2, otherSender]])
  const trustedRoles = new Map<object, string>([[sender, 'main'], [otherSender, 'folder']])
  const app = {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getAppMetrics: () => {
      if (options.metricsUnavailable) throw new Error('metrics unavailable')
      return [{ pid: mainFrame.osProcessId }, { pid: otherFrame.osProcessId }, { pid: 405 }]
    },
  }
  const helperModule = {
    TrackerProtocolError: class extends Error {
      code: string
      constructor(code: string) { super(code); this.code = code }
    },
    openGameProcessTracker: async () => {
      helperOpenCalls += 1
      if (helperOpenRejects > 0) {
        helperOpenRejects -= 1
        const error = new Error(helperOpenRejectCode || 'helper open rejected') as Error & { code: string }
        error.code = helperOpenRejectCode || 'CUSTOM_CHILD_HELPER_UNAVAILABLE'
        throw error
      }
      const instance = trackerInstances[trackerOpenIndex++]
      if (!instance) throw new Error('No owned fake tracker available')
      return instance
    },
  }
  const dependencyModules: Record<string, unknown> = {
    child_process: {
      spawn() {
        const pid = options.directPids?.[directChildren.length]
        if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
          throw new Error('unexpected self spawn')
        }
        const child = new FakeDirectChild(pid, directKillCalls)
        directChildren.push(child)
        void Promise.resolve().then(() => child.emit('spawn'))
        return child
      },
      exec(command: string, callback?: (error: Error | null, stdout: string, stderr: string) => void) {
        execCommands.push(command)
        callback?.(null, '', '')
      },
      execFile() {},
    },
    '../utils/ipc-gate': {
      secureHandle: (_ipcMain: any, channel: string, handler: (...args: any[]) => unknown, registeredOptions: any) => {
        handlers.set(channel, handler)
        registrationOptions.set(channel, registeredOptions)
      },
    },
    fs: {
      constants: { R_OK: 4 },
      statSync(filePath: string) {
        const isFile = nodePath.win32.extname(filePath).length > 0
        return { isFile: () => isFile, isDirectory: () => !isFile }
      },
      accessSync() {},
      existsSync: () => true,
    },
    path: nodePath.win32,
    electron: { app },
    '../utils/windows-utils': {
      getAllWindowTitlesByPID: async (pid: unknown) => {
        titleLookups.push(pid)
        return await titleLookupImplementation(pid)
      },
      getParentProcessID: async () => 1,
      minimizeWindowByPID: async (pid: number) => {
        minimizeCalls.push(pid)
        return await minimizeImplementation(pid)
      },
    },
    '../utils/file-utils': {},
    '../utils/data-root': { usesRedirectedStorage: () => false, getSaveDataDirectory: () => 'C:\\owned\\data' },
    '../utils/round23-smoke-external-adapter': {
      createRound23SmokeExternalAdapter: () => ({ requested: false, enabled: false, spawn() { throw new Error('unexpected smoke spawn') } }),
    },
    '../database/resource-identity': { canonicalResourceIdentity: (value: unknown) => value === 'games' || value === 'game' ? 'games' : null },
    '../database/sqlite': sqlite,
    '../services/storage-resolver': {
      listStorageVolumes: async () => ({ success: true, data: [] }),
      getStorageInfoForPath: async () => ({ success: true, data: { matchedVolume: { stableId: 'owned', identitySource: 'volume-guid', identityReliable: true } } }),
      normalizeDriveLetter: (value: string) => value,
    },
    './storage-binding-service': {
      createStorageBindingService: () => ({
        resolveResourcePath: async (_binding: unknown, originalPath: string) => ({
          success: true,
          status: 'AVAILABLE',
          resolvedPath: originalPath,
        }),
      }),
    },
    './game-process-tracker': helperModule,
    '../utils/trusted-webcontents': {
      getTrustedWebContentsIds: () => [1, 2],
      getTrustedWebContents: (id: number) => trustedById.get(id),
      getTrustedRole: (contents: object) => trustedRoles.get(contents) ?? null,
    },
    crypto: { randomUUID: () => `owned-uuid-${++uuid}` },
  }

  const ipcMain = { handle() {} }
  const originalLoad = moduleApi._load
  const serviceId = serviceRequire.resolve(SERVICE_PATH)
  const previousServiceModule = serviceRequire.cache[serviceId]
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  let cleaned = false
  let service: {
    registerIpcHandlers(target: typeof ipcMain, getMainWindow: () => null): void
    beginApplicationExit(attemptId: string, kind: string): Promise<{ ok: boolean; code?: string }>
    abortApplicationExit(attemptId: string, code: string): boolean
    checkpointApplicationQuit(attemptId: string): Promise<{ ok: boolean; code?: string }>
    getGameProcessesCount(): number
    minimizeAllGameWindows(): Promise<{ success: boolean; minimizedCount?: number; error?: string }>
    releaseChildProcessTrackers(): Promise<void>
  } | null = null
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    for (const timer of timers.values()) timer.cleared = true
    timers.clear()
    timerCallbacks.length = 0
    for (const instance of trackerInstances) instance.removeAllListeners()
    sender.removeAllListeners()
    otherSender.removeAllListeners()
    moduleApi._load = originalLoad
    delete serviceRequire.cache[serviceId]
    if (previousServiceModule) serviceRequire.cache[serviceId] = previousServiceModule
    if (originalPlatformDescriptor) Object.defineProperty(process, 'platform', originalPlatformDescriptor)
    activeFixtures.delete(fixtureOwner)
  }
  const fixtureOwner = {
    cleanup,
    release: async () => {
      for (const child of directChildren) {
        if (child.exitCode === null && child.listenerCount('exit') > 0) child.emitExit()
      }
      await service?.releaseChildProcessTrackers()
    },
  }
  activeFixtures.add(fixtureOwner)

  try {
    if (originalPlatformDescriptor && process.platform !== 'win32') {
      Object.defineProperty(process, 'platform', { ...originalPlatformDescriptor, value: 'win32' })
    }
    vi.stubGlobal('setTimeout', setOwnedTimeout)
    vi.stubGlobal('clearTimeout', clearOwnedTimeout)
    delete serviceRequire.cache[serviceId]
    moduleApi._load = function(request, parent, isMain) {
      if (parent?.filename && nodePath.resolve(parent.filename).toLowerCase() === SERVICE_PATH.toLowerCase()) {
        const isExactServiceEntry = nodePath.isAbsolute(request) &&
          nodePath.resolve(request).toLowerCase() === SERVICE_PATH.toLowerCase()
        if (isExactServiceEntry) return originalLoad.call(this, request, parent, isMain)
        if (Object.prototype.hasOwnProperty.call(dependencyModules, request)) return dependencyModules[request]
        throw new Error('Unexpected game-process dependency: ' + request)
      }
      return originalLoad.call(this, request, parent, isMain)
    }
    const loadedService = serviceRequire(SERVICE_PATH) as NonNullable<typeof service>
    service = loadedService
    loadedService.registerIpcHandlers(ipcMain, () => null)
    const invoke = async (channel: string, ...args: any[]): Promise<any> => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error('Missing IPC channel: ' + channel)
      return await handler(...args)
    }
    const event = { sender, senderFrame: mainFrame }
    const otherEvent = { sender: otherSender, senderFrame: otherFrame }
    return {
      handlers,
      registrationOptions,
      tracker,
      trackerInstances,
      helperOpenCalls: () => helperOpenCalls,
      addTracker(targetPid = 303, targetImagePath = GAME_PATH) {
        const next = new FakeTracker()
        next.targetPid = targetPid
        next.targetImagePath = targetImagePath
        trackerInstances.push(next)
        return next
      },
      addResource(resourceId: string, resourcePath: string) {
        records.set(resourceId, {
          id: resourceId,
          name: resourceId,
          resourcePath,
          storageBinding: null,
          launchConfig: copy(LAUNCH_CONFIG),
          playTime: 0,
          playCount: 0,
          visitedSessions: [],
          executableSessionV1: null,
        })
      },
      timerCallbacks,
      timers,
      runNextTimerFrom(startIndex: number) {
        for (let index = startIndex; index < timerCallbacks.length; index += 1) {
          const timer = timers.get(timerIds[index])
          if (!timer || timer.cleared) continue
          timer.cleared = true
          timer.callback()
          return true
        }
        return false
      },
      advanceTime(milliseconds: number) {
        fakeNow += milliseconds
        vi.setSystemTime(fakeNow)
      },
      records,
      statsWrites,
      directChildren,
      directKillCalls,
      execCommands,
      minimizeCalls,
      setMinimizeImplementation(implementation: (pid: number) => Promise<boolean>) {
        minimizeImplementation = implementation
      },
      setTitleLookupImplementation(implementation: (pid: unknown) => Promise<unknown>) {
        titleLookupImplementation = implementation
      },
      titleLookups,
      sent,
      otherSent,
      app,
      event,
      otherEvent,
      sender,
      invoke,
      service: loadedService,
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

async function launchChild(fixture: ReturnType<typeof createFixture>) {
  return await launchChildFor(fixture, RESOURCE_REF, GAME_PATH)
}

async function launchChildFor(
  fixture: ReturnType<typeof createFixture>,
  resourceRef: { resourceType: string; resourceId: string },
  executablePath: string,
) {
  const result = await fixture.invoke('launch-game-session', fixture.event, {
    resourceRef,
    executablePath,
    launchRoute: 'normal',
    launchConfig: copy(LAUNCH_CONFIG),
  })
  expect(result.success, `Child launch must succeed before session assertions; received ${JSON.stringify(result)}`).toBe(true)
  expect(result.session, `Successful child launch must include a session; received ${JSON.stringify(result)}`).toBeDefined()
  return result
}

async function launchDirectGame(
  fixture: ReturnType<typeof createFixture>,
  executablePath: string,
  gameName: string,
) {
  const timerStartIndex = fixture.timerCallbacks.length
  let settled = false
  const operation = fixture.invoke('launch-game', fixture.event, executablePath, gameName).then(result => {
    settled = true
    return result
  })
  for (let pass = 0; pass < 32 && !settled; pass += 1) {
    fixture.runNextTimerFrom(timerStartIndex)
    for (let microtask = 0; microtask < 4; microtask += 1) await Promise.resolve()
  }
  if (!settled) throw new Error('Direct game launch did not settle after its owned timers')
  const result = await operation
  expect(result.success, `Direct launch must succeed before window assertions; received ${JSON.stringify(result)}`).toBe(true)
  return result
}

describe('custom child game-session Main bridge', () => {
  it.each(['HELPER_DISCONNECTED', 'PROTOCOL_BAD_GREETING'])(
    'closes a helper failure before handshake and permits only an explicit retry (%s)',
    async openErrorCode => {
      const fixture = createFixture({ openGameProcessTrackerRejectOnceCode: openErrorCode })
      const launchInput = {
        resourceRef: RESOURCE_REF,
        executablePath: GAME_PATH,
        launchRoute: 'normal',
        launchConfig: copy(LAUNCH_CONFIG),
      }
      const failedLaunch = await fixture.invoke('launch-game-session', fixture.event, launchInput)
      const helperOpenCallsAfterFailure = fixture.helperOpenCalls()
      const launchInitCallsAfterFailure = fixture.trackerInstances
        .flatMap(instance => instance.initCalls)
        .filter(call => call.mode === 'launch-child').length
      const firstAttemptMessages = fixture.otherSent.filter(message =>
        message.channel === 'game-session-changed' &&
        message.payload.resourceRef?.resourceType === RESOURCE_REF.resourceType &&
        message.payload.resourceRef?.resourceId === RESOURCE_REF.resourceId)
      const closedBroadcast = firstAttemptMessages.find(message => message.payload.phase === 'binding-closed')?.payload
      const attemptSessionId = firstAttemptMessages[firstAttemptMessages.length - 1]?.payload.sessionId ??
        'missing-prelaunch-attempt-session'
      const fullSync = await fixture.invoke('sync-game-sessions', fixture.event, { targets: [] })
      const targetedSync = await fixture.invoke('sync-game-sessions', fixture.event, {
        targets: [{ resourceRef: RESOURCE_REF, sessionId: attemptSessionId }],
      })
      const gameStartedAfterFailure = fixture.sent.some(message => message.channel === 'game-started')
      const statsWritesAfterFailure = fixture.statsWrites.length

      const explicitRetry = await fixture.invoke('launch-game-session', fixture.event, launchInput)
      const launchInitCallsAfterRetry = fixture.trackerInstances
        .flatMap(instance => instance.initCalls)
        .filter(call => call.mode === 'launch-child').length

      expect({
        firstLaunch: {
          success: failedLaunch.success,
          error: failedLaunch.error,
          hasSession: Boolean(failedLaunch.session),
        },
        helperOpenCallsAfterFailure,
        launchInitCallsAfterFailure,
        statsWritesAfterFailure,
        closedBroadcastOnOtherWindow: closedBroadcast ? {
          resourceRef: closedBroadcast.resourceRef,
          sessionId: closedBroadcast.sessionId,
          phase: closedBroadcast.phase,
        } : null,
        fullSync,
        targetedSync,
        gameStartedAfterFailure,
        explicitRetry: {
          success: explicitRetry.success,
          error: explicitRetry.error,
          launchKind: explicitRetry.launchKind,
          phase: explicitRetry.session?.phase,
        },
        helperOpenCallsAfterRetry: fixture.helperOpenCalls(),
        launchInitCallsAfterRetry,
      }).toEqual({
        firstLaunch: {
          success: false,
          error: 'CUSTOM_CHILD_HELPER_UNAVAILABLE',
          hasSession: false,
        },
        helperOpenCallsAfterFailure: 1,
        launchInitCallsAfterFailure: 0,
        statsWritesAfterFailure: 0,
        closedBroadcastOnOtherWindow: {
          resourceRef: RESOURCE_REF,
          sessionId: expect.any(String),
          phase: 'binding-closed',
        },
        fullSync: { success: true, sessions: [] },
        targetedSync: { success: true, sessions: [] },
        gameStartedAfterFailure: false,
        explicitRetry: {
          success: true,
          error: undefined,
          launchKind: 'custom',
          phase: 'binding-required',
        },
        helperOpenCallsAfterRetry: 2,
        launchInitCallsAfterRetry: 1,
      })

      await fixture.service.releaseChildProcessTrackers()
    },
  )

  it('returns an unconfirmed session without stats and does not resurrect an older targeted marker', async () => {
    const fixture = createFixture({ oldMarker: true })
    const launched = await launchChild(fixture)

    expect(launched.success).toBe(true)
    expect(launched.launchKind).toBe('custom')
    expect(launched.session).toMatchObject({
      phase: 'binding-required',
      pid: null,
      confirmedAt: null,
      elapsedSeconds: 0,
      accountedSeconds: 0,
      statsStatus: 'not-applicable',
      statsRevision: null,
      stats: null,
    })
    expect(fixture.statsWrites).toEqual([])
    expect(fixture.tracker.initCalls.filter(call => call.mode === 'launch-child')).toHaveLength(1)
    expect(fixture.tracker.initCalls[0]).toMatchObject({ command: RUNNER_PATH, expectedImage: GAME_PATH })

    const stale = await fixture.invoke('sync-game-sessions', fixture.event, {
      targets: [{ resourceRef: RESOURCE_REF, sessionId: 'old-session' }],
    })
    expect(stale).toEqual({ success: true, sessions: [] })
    expect(fixture.sent.some(message => message.channel === 'game-started')).toBe(false)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('filters renderer PIDs against OS process IDs, converts candidate FILETIME and starts stats only after an owned bind commit', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })

    expect(listed.success).toBe(true)
    expect(listed.expiresAt).toBeGreaterThan(Date.now())
    expect(listed.candidates).toEqual([{
      candidateId: expect.any(String),
      pid: 303,
      displayName: 'game.exe',
      imagePath: GAME_PATH,
      windowTitle: 'Game Window',
      startedAt: 1704067200000,
    }])
    expect(fixture.statsWrites).toEqual([])
    expect(fixture.registrationOptions.get('list-game-session-candidates')).toEqual({ allowedRoles: ['main', 'folder'] })
    expect(fixture.registrationOptions.get('bind-game-session-candidate')).toEqual({ allowedRoles: ['main', 'folder'] })
    expect(fixture.registrationOptions.get('cancel-game-session-binding')).toEqual({ allowedRoles: ['main', 'folder'] })

    const candidate = listed.candidates[0]
    const bindInput = {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    }
    const wrongSender = await fixture.invoke('bind-game-session-candidate', fixture.otherEvent, bindInput)
    expect(wrongSender).toEqual({ success: false, error: 'CANDIDATE_STALE' })

    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, bindInput)
    expect(bound.success).toBe(true)
    expect(bound.session).toMatchObject({
      phase: 'running',
      pid: 303,
      confirmedAt: 1704067200000,
      elapsedSeconds: 0,
      binding: 'manual',
      canTerminate: true,
    })
    expect(fixture.statsWrites).toHaveLength(1)
    expect(fixture.statsWrites[0]).toMatchObject({ phase: 'start', confirmedAt: 1704067200000 })
    const duplicate = await fixture.invoke('bind-game-session-candidate', fixture.event, bindInput)
    expect(duplicate).toEqual(bound)
    expect(fixture.tracker.commitCalls).toEqual([BIND_NONCE])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('does not copy a prior marker watermark into a new session after start-write failure and helper loss', async () => {
    const fixture = createFixture({ oldMarker: true, failedStartWrites: 2 })
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const candidate = listed.candidates[0]
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    })
    expect(bound.session).toMatchObject({ phase: 'running', accountedSeconds: 0, statsStatus: 'pending' })

    fixture.tracker.sampleElapsedSeconds = 12
    const sample = await fixture.invoke('sync-game-sessions', fixture.event, {
      targets: [{ resourceRef: RESOURCE_REF, sessionId: bound.session.sessionId }],
    })
    expect(sample.sessions[0]).toMatchObject({ phase: 'running', elapsedSeconds: 12, accountedSeconds: 0 })
    fixture.tracker.emit('protocolError', Object.assign(new Error('HELPER_DISCONNECTED'), { code: 'HELPER_DISCONNECTED' }))
    const recovered = await fixture.invoke('sync-game-sessions', fixture.event, {
      targets: [{ resourceRef: RESOURCE_REF, sessionId: bound.session.sessionId }],
    })

    expect(recovered.sessions[0]).toMatchObject({ phase: 'untracked', accountedSeconds: 12, statsStatus: 'saved' })
    expect(fixture.service.getGameProcessesCount()).toBe(0)
    expect(fixture.statsWrites.filter(write => write.phase === 'checkpoint').map(write => write.elapsedSeconds)).toEqual([12])
    expect(fixture.records.get(RESOURCE_REF.resourceId).playTime).toBe(57)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('does not partially checkpoint any session when one child sample fails', async () => {
    const fixture = createFixture()
    fixture.addResource(SECOND_RESOURCE_REF.resourceId, SECOND_GAME_PATH)
    const secondTracker = fixture.addTracker(606, SECOND_GAME_PATH)
    const firstLaunch = await launchChild(fixture)
    const secondLaunch = await launchChildFor(fixture, SECOND_RESOURCE_REF, SECOND_GAME_PATH)
    const firstList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: firstLaunch.session.sessionId,
    })
    const secondList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: secondLaunch.session.sessionId,
    })
    const firstBound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: firstLaunch.session.sessionId,
      selectionId: firstList.selectionId,
      candidateId: firstList.candidates[0].candidateId,
    })
    const secondBound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: secondLaunch.session.sessionId,
      selectionId: secondList.selectionId,
      candidateId: secondList.candidates[0].candidateId,
    })
    expect(firstBound.success && secondBound.success).toBe(true)

    secondTracker.sampleFailure = true
    expect(await fixture.service.beginApplicationExit('quit-sample-failure', 'quit')).toEqual({ ok: true })
    expect(await fixture.service.checkpointApplicationQuit('quit-sample-failure'))
      .toEqual({ ok: false, code: 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED' })
    expect(fixture.statsWrites.every(write => !Array.isArray(write.operations))).toBe(true)
    expect(fixture.statsWrites.map(write => write.phase)).toEqual(['start', 'start'])
    fixture.service.abortApplicationExit('quit-sample-failure', 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED')
    await fixture.service.releaseChildProcessTrackers()
  })

  it('retains another session terminal sample for abort when a sibling helper disconnects', async () => {
    const fixture = createFixture()
    fixture.addResource(SECOND_RESOURCE_REF.resourceId, SECOND_GAME_PATH)
    const secondTracker = fixture.addTracker(606, SECOND_GAME_PATH)
    const firstLaunch = await launchChild(fixture)
    const secondLaunch = await launchChildFor(fixture, SECOND_RESOURCE_REF, SECOND_GAME_PATH)
    const firstList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: firstLaunch.session.sessionId,
    })
    const secondList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: secondLaunch.session.sessionId,
    })
    const firstBound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: firstLaunch.session.sessionId,
      selectionId: firstList.selectionId,
      candidateId: firstList.candidates[0].candidateId,
    })
    const secondBound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: secondLaunch.session.sessionId,
      selectionId: secondList.selectionId,
      candidateId: secondList.candidates[0].candidateId,
    })
    expect(firstBound.success && secondBound.success).toBe(true)
    fixture.tracker.targetAlive = false
    fixture.tracker.sampleElapsedSeconds = 21
    secondTracker.sampleFailure = true
    secondTracker.sampleFailureClosesConnection = true

    expect(await fixture.service.beginApplicationExit('quit-sibling-loss', 'quit')).toEqual({ ok: true })
    expect(await fixture.service.checkpointApplicationQuit('quit-sibling-loss'))
      .toEqual({ ok: false, code: 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED' })
    expect(fixture.statsWrites.every(write => !Array.isArray(write.operations))).toBe(true)
    expect(fixture.records.get(RESOURCE_REF.resourceId).executableSessionV1.phase).toBe('started')

    fixture.service.abortApplicationExit('quit-sibling-loss', 'EXIT_GAME_SESSION_SAMPLE_UNCONFIRMED')
    const firstSync = await fixture.invoke('sync-game-sessions', fixture.event, {
      targets: [{ resourceRef: RESOURCE_REF, sessionId: firstBound.session.sessionId }],
    })
    expect(firstSync.sessions[0].phase).toBe('ended')
    expect(fixture.records.get(RESOURCE_REF.resourceId).executableSessionV1)
      .toMatchObject({ phase: 'ended', durationSeconds: 21 })
    expect(fixture.records.get(SECOND_RESOURCE_REF.resourceId).executableSessionV1.phase).toBe('started')
    expect(fixture.statsWrites[fixture.statsWrites.length - 1]).toMatchObject({
      resourceRef: RESOURCE_REF,
      phase: 'end',
      durationSeconds: 21,
    })
    await fixture.service.releaseChildProcessTrackers()
  })

  it('ignores an old quit A sample after abort while a newer quit B owns the checkpoint', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(bound.success).toBe(true)

    const oldSample = deferred<any>()
    fixture.tracker.sampleGate = oldSample
    fixture.tracker.sampleStarted = deferred<void>()
    expect(await fixture.service.beginApplicationExit('quit-A', 'quit')).toEqual({ ok: true })
    const oldCheckpoint = fixture.service.checkpointApplicationQuit('quit-A')
    await fixture.tracker.sampleStarted.promise
    expect(fixture.service.abortApplicationExit('quit-A', 'EXIT_SERVICE_FAILED')).toBe(true)

    expect(await fixture.service.beginApplicationExit('quit-B', 'quit')).toEqual({ ok: true })
    expect(await fixture.service.checkpointApplicationQuit('quit-B')).toEqual({ ok: true })
    fixture.service.abortApplicationExit('quit-B', 'EXIT_SERVICE_FAILED')
    oldSample.resolve({ elapsedSeconds: 99, live: true })
    expect(await oldCheckpoint).toEqual({ ok: false, code: 'EXIT_GAME_SESSION_BUSY' })
    const checkpoints = fixture.statsWrites.flatMap(write => write.operations ?? []).filter(operation => operation.phase === 'checkpoint')
    expect(checkpoints.map(operation => operation.elapsedSeconds)).toEqual([12])
    const current = await fixture.invoke('sync-game-sessions', fixture.event, { targets: [{ resourceRef: RESOURCE_REF, sessionId: bound.session.sessionId }] })
    expect(current.sessions[0].elapsedSeconds).toBe(12)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('persists a confirmed exit after quit abort when the atomic checkpoint batch fails', async () => {
    const fixture = createFixture({ failOperationBatches: 1 })
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(bound.success).toBe(true)
    fixture.tracker.targetAlive = false
    fixture.tracker.sampleElapsedSeconds = 21

    expect(await fixture.service.beginApplicationExit('quit-abort-end', 'quit')).toEqual({ ok: true })
    expect(await fixture.service.checkpointApplicationQuit('quit-abort-end'))
      .toEqual({ ok: false, code: 'EXIT_GAME_SESSION_STATS_UNSAVED' })
    expect(fixture.statsWrites[fixture.statsWrites.length - 1]).toMatchObject({ operations: [{ phase: 'end', durationSeconds: 21 }] })
    expect(fixture.records.get(RESOURCE_REF.resourceId).executableSessionV1.phase).toBe('started')

    expect(fixture.service.abortApplicationExit('quit-abort-end', 'EXIT_GAME_SESSION_STATS_UNSAVED')).toBe(true)
    const synced = await fixture.invoke('sync-game-sessions', fixture.event, {
      targets: [{ resourceRef: RESOURCE_REF, sessionId: bound.session.sessionId }],
    })
    expect(synced.sessions[0].phase).toBe('ended')
    expect(fixture.records.get(RESOURCE_REF.resourceId).executableSessionV1).toMatchObject({ phase: 'ended', durationSeconds: 21 })
    expect(fixture.statsWrites[fixture.statsWrites.length - 1]).toMatchObject({ phase: 'end', durationSeconds: 21 })
    await fixture.service.releaseChildProcessTrackers()
  })

  it('fails closed when the app cannot provide its current process scope', async () => {
    const fixture = createFixture({ metricsUnavailable: true })
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })

    expect(listed).toEqual({ success: false, error: 'PROCESS_SCOPE_UNAVAILABLE' })
    expect(fixture.tracker.listCalls).toBe(0)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('invalidates a selection on same-URL main-frame reload', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const candidate = listed.candidates[0]
    const bindInput = {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    }

    // Electron emits this on reload even when the final URL and frame IDs are unchanged.
    fixture.sender.emit('did-start-navigation', {}, 'app://main', false, true)
    expect(await fixture.invoke('bind-game-session-candidate', fixture.event, bindInput))
      .toEqual({ success: false, error: 'CANDIDATE_STALE' })
    expect(fixture.tracker.prepareCalls).toEqual([])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('does not let a slower earlier list replace a newer selection', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const slowListing = deferred<any>()
    const slowStarted = deferred<void>()
    fixture.tracker.deferredList = slowListing
    fixture.tracker.deferredListStarted = slowStarted
    const input = { resourceRef: RESOURCE_REF, sessionId: launched.session.sessionId }
    const slowRequest = fixture.invoke('list-game-session-candidates', fixture.event, input)
    await slowStarted.promise
    const newest = await fixture.invoke('list-game-session-candidates', fixture.event, input)
    expect(newest.success).toBe(true)
    slowListing.resolve({
      candidates: [],
      truncated: false,
      expiresInMs: 30000,
    })
    expect(await slowRequest).toEqual({ success: false, error: 'CANDIDATE_STALE' })
    const candidate = newest.candidates[0]
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      ...input,
      selectionId: newest.selectionId,
      candidateId: candidate.candidateId,
    })
    expect(bound.success).toBe(true)
    expect(fixture.tracker.commitCalls).toEqual([BIND_NONCE])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('invalidates old candidates and initializes a replacement observer before listing', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const oldList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    fixture.tracker.emit('protocolError', Object.assign(new Error('HELPER_DISCONNECTED'), { code: 'HELPER_DISCONNECTED' }))
    const oldBind = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: oldList.selectionId,
      candidateId: oldList.candidates[0].candidateId,
    })
    expect(oldBind).toEqual({ success: false, error: 'CANDIDATE_STALE' })

    const replacement = fixture.addTracker()
    const newList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    expect(replacement.initCalls.map(call => call.mode)).toEqual(['observe-only'])
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: newList.selectionId,
      candidateId: newList.candidates[0].candidateId,
    })
    expect(bound.success).toBe(true)
    expect(replacement.prepareCalls).toEqual([CHILD_KEY])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('keeps an accepted bind alive across expiry and rejects refresh or cancel while it is pending', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const candidate = listed.candidates[0]
    const commitGate = deferred<any>()
    fixture.tracker.commitGate = commitGate
    fixture.tracker.commitStarted = deferred<void>()
    const bindInput = {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    }
    const bind = fixture.invoke('bind-game-session-candidate', fixture.event, bindInput)
    await fixture.tracker.commitStarted.promise

    // Model a deadline callback already queued when Main accepted confirmation.
    fixture.timerCallbacks[0]?.()
    expect(await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })).toEqual({ success: false, error: 'BINDING_BUSY' })
    expect(await fixture.invoke('cancel-game-session-binding', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      scope: 'selection',
      selectionId: listed.selectionId,
    })).toEqual({ success: false, error: 'BINDING_BUSY' })
    expect(await fixture.invoke('cancel-game-session-binding', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      scope: 'attempt',
    })).toEqual({ success: false, error: 'BINDING_BUSY' })

    commitGate.resolve({ pid: 303, confirmedAt: FILETIME_2024, elapsedSeconds: 0, canTerminate: true })
    const bound = await bind
    expect(bound.success).toBe(true)
    expect(bound.session.phase).toBe('running')
    await fixture.service.releaseChildProcessTrackers()
  })

  it('resumes the original attempt expiry after an accepted bind fails', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const candidate = listed.candidates[0]
    const prepareGate = deferred<any>()
    fixture.tracker.prepareGate = prepareGate
    fixture.tracker.prepareStarted = deferred<void>()
    const bind = fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    })
    await fixture.tracker.prepareStarted.promise
    fixture.advanceTime(10 * 60 * 1000)
    fixture.timerCallbacks[0]?.()

    prepareGate.reject(Object.assign(new Error('CANDIDATE_EXITED'), { code: 'CANDIDATE_EXITED' }))
    const bindResult = await bind
    expect(bindResult.success).toBe(false)
    fixture.timerCallbacks[fixture.timerCallbacks.length - 1]?.()
    const sync = await fixture.invoke('sync-game-sessions', fixture.event, { targets: [{
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    }] })
    expect(sync.sessions[0]).toMatchObject({ phase: 'binding-closed', bindingReason: 'expired', stats: null })
    expect(fixture.statsWrites).toEqual([])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('keeps an unknown launch acknowledgement pending without retrying the root', async () => {
    const fixture = createFixture({ failLaunchInitCode: 'HELPER_REQUEST_TIMEOUT' })
    const launched = await launchChild(fixture)
    expect(launched.success).toBe(true)
    expect(launched.session).toMatchObject({ phase: 'binding-required', bindingReason: 'launch-unconfirmed', stats: null })
    expect(fixture.tracker.initCalls.filter(call => call.mode === 'launch-child')).toHaveLength(1)
    expect(fixture.statsWrites).toEqual([])
    const repeated = await launchChild(fixture)
    expect(repeated.session.sessionId).toBe(launched.session.sessionId)
    expect(fixture.tracker.initCalls.filter(call => call.mode === 'launch-child')).toHaveLength(1)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('reconciles one commit ACK timeout with the same nonce and never recreates the root', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    fixture.tracker.commitTimeouts = 1
    const candidate = listed.candidates[0]
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    })

    expect(bound.success).toBe(true)
    expect(fixture.tracker.commitCalls).toEqual([BIND_NONCE, BIND_NONCE])
    expect(fixture.tracker.initCalls.filter(call => call.mode === 'launch-child')).toHaveLength(1)
    expect(fixture.statsWrites.filter(write => write.phase === 'start')).toHaveLength(1)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('keeps a trusted commit count but returns untracked when the helper closes before ACK continuation', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    fixture.tracker.closeBeforeCommitAck = true
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })

    expect(bound.success).toBe(true)
    expect(bound.session).toMatchObject({
      phase: 'untracked',
      pid: 303,
      confirmedAt: 1704067200000,
      elapsedSeconds: 0,
      accountedSeconds: 0,
      statsStatus: 'saved',
    })
    expect(fixture.statsWrites.filter(write => write.phase === 'start')).toHaveLength(1)
    expect(fixture.service.getGameProcessesCount()).toBe(0)
    expect(fixture.sent.some(message => message.channel === 'game-started')).toBe(false)
  })

  it('releases an unresolved commit observer and allows only an explicit observer/manual fallback', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const firstList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    fixture.tracker.commitTimeouts = 2
    const firstCandidate = firstList.candidates[0]
    const uncertain = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: firstList.selectionId,
      candidateId: firstCandidate.candidateId,
    })
    expect(uncertain).toEqual({ success: false, error: 'GAME_SESSION_LAUNCH_FAILED' })
    expect(fixture.statsWrites.filter(write => write.phase === 'start')).toEqual([])

    const observer = fixture.addTracker()
    const secondList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    expect(fixture.tracker.releaseCalls).toBe(1)
    expect(observer.initCalls.map(call => call.mode)).toEqual(['observe-only'])
    const secondCandidate = secondList.candidates[0]
    const confirmed = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: secondList.selectionId,
      candidateId: secondCandidate.candidateId,
    })
    expect(confirmed.success).toBe(true)
    expect(confirmed.session.phase).toBe('running')
    expect(observer.initCalls.some(call => call.mode === 'launch-child')).toBe(false)
    expect(fixture.statsWrites.filter(write => write.phase === 'start')).toHaveLength(1)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('releases an unconfirmed identity claim when the user explicitly abandons the attempt', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    fixture.tracker.commitTimeouts = 2
    const uncertain = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(uncertain.success).toBe(false)

    const abandoned = await fixture.invoke('cancel-game-session-binding', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      scope: 'attempt',
    })
    expect(abandoned.session).toMatchObject({ phase: 'binding-closed', bindingReason: 'cancelled' })

    fixture.addResource(SECOND_RESOURCE_REF.resourceId, SECOND_GAME_PATH)
    const nextTracker = fixture.addTracker(303, GAME_PATH)
    const nextLaunch = await launchChildFor(fixture, SECOND_RESOURCE_REF, SECOND_GAME_PATH)
    const nextList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: nextLaunch.session.sessionId,
    })
    expect(nextList.candidates.some(candidate => candidate.pid === 303)).toBe(true)
    const confirmed = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: nextLaunch.session.sessionId,
      selectionId: nextList.selectionId,
      candidateId: nextList.candidates.find(candidate => candidate.pid === 303).candidateId,
    })
    expect(confirmed.success).toBe(true)
    expect(nextTracker.commitCalls).toEqual([BIND_NONCE])
    await fixture.service.releaseChildProcessTrackers()
  })

  it('cancels only the unconfirmed attempt and releases the helper without terminating a game', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const cancelled = await fixture.invoke('cancel-game-session-binding', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      scope: 'attempt',
    })

    expect(cancelled.success).toBe(true)
    expect(cancelled.session).toMatchObject({ phase: 'binding-closed', bindingReason: 'cancelled', stats: null })
    expect(fixture.tracker.cancelDiscoveryCalls).toBe(1)
    expect(fixture.tracker.terminateCalls).toEqual([])
    expect(fixture.statsWrites).toEqual([])
    expect(fixture.tracker.targetAlive).toBe(true)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('finalizes an already-exited helper target and releases it even when the event arrives after ACK', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(bound.success).toBe(true)
    fixture.tracker.terminateResult = { terminated: false, alreadyExited: true, elapsedSeconds: 17 }

    const terminated = await fixture.invoke('terminate-game-session', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: bound.session.sessionId,
    })
    expect(terminated.success).toBe(true)
    expect(terminated.session).toMatchObject({ phase: 'ended', durationSeconds: 17 })
    expect(fixture.service.getGameProcessesCount()).toBe(0)
    expect(fixture.tracker.releaseCalls).toBe(1)
    const writeCount = fixture.statsWrites.length
    fixture.tracker.emit('exited', { bindNonce: BIND_NONCE, elapsedSeconds: 17, exitCode: 0 })
    expect(fixture.statsWrites).toHaveLength(writeCount)
    await fixture.service.releaseChildProcessTrackers()

    fixture.addResource(SECOND_RESOURCE_REF.resourceId, SECOND_GAME_PATH)
    const reusedPidTracker = fixture.addTracker(303, GAME_PATH)
    reusedPidTracker.creationTime = '133485408100000000'
    const nextLaunch = await launchChildFor(fixture, SECOND_RESOURCE_REF, SECOND_GAME_PATH)
    const nextList = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: nextLaunch.session.sessionId,
    })
    expect(nextList.candidates.some(candidate => candidate.pid === 303 && candidate.startedAt === 1704067210000)).toBe(true)
    const nextBinding = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: SECOND_RESOURCE_REF,
      sessionId: nextLaunch.session.sessionId,
      selectionId: nextList.selectionId,
      candidateId: nextList.candidates.find(candidate => candidate.pid === 303).candidateId,
    })
    expect(nextBinding.success).toBe(true)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('releases identity and helper when the exited event arrives before terminate ACK', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(bound.success).toBe(true)
    fixture.tracker.emitExitBeforeTerminateAck = true
    const ended = await fixture.invoke('terminate-game-session', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: bound.session.sessionId,
    })

    expect(ended.success).toBe(true)
    expect(ended.session.phase).toBe('ended')
    expect(fixture.service.getGameProcessesCount()).toBe(0)
    expect(fixture.tracker.releaseCalls).toBe(1)
    expect(fixture.statsWrites.filter(write => write.phase === 'end')).toHaveLength(1)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('counts confirmed child-only sessions and minimizes by Job ownership without terminate permission', async () => {
    const fixture = createFixture()
    fixture.tracker.canTerminate = false
    const launched = await launchChild(fixture)
    expect(fixture.service.getGameProcessesCount()).toBe(0)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: listed.candidates[0].candidateId,
    })
    expect(bound.session.canTerminate).toBe(false)
    expect(fixture.service.getGameProcessesCount()).toBe(1)
    const minimized = await fixture.service.minimizeAllGameWindows()
    expect(minimized).toEqual({ success: true, minimizedCount: 1 })
    expect(fixture.tracker.minimizeCalls).toEqual([BIND_NONCE])
    expect(fixture.tracker.terminateCalls).toEqual([])

    fixture.tracker.minimizeCount = 0
    const statsBeforeFailure = copy(fixture.statsWrites)
    expect(await fixture.service.minimizeAllGameWindows()).toEqual({
      success: false,
      minimizedCount: 0,
      error: 'GAME_PROCESS_MINIMIZE_FAILED',
    })
    expect(fixture.service.getGameProcessesCount()).toBe(1)
    expect(fixture.statsWrites).toEqual(statsBeforeFailure)
    await fixture.service.releaseChildProcessTrackers()
  })

  it('ignores a delayed minimize success after an exited PID is reused by a new owned child', async () => {
    const fixture = createFixture({ directPids: [404, 404] })
    const delayedMinimize = deferred<boolean>()
    fixture.setMinimizeImplementation(async () => await delayedMinimize.promise)
    try {
      await launchDirectGame(fixture, GAME_PATH, 'Old direct game')
      expect(fixture.service.getGameProcessesCount()).toBe(1)

      const oldMinimize = fixture.service.minimizeAllGameWindows()
      expect(fixture.minimizeCalls).toEqual([404])

      fixture.directChildren[0].emitExit()
      expect(fixture.service.getGameProcessesCount()).toBe(0)

      await launchDirectGame(fixture, SECOND_GAME_PATH, 'New direct game')
      expect(fixture.service.getGameProcessesCount()).toBe(1)
      const statsBeforeMinimizeSettles = copy(fixture.statsWrites)
      const messagesBeforeMinimizeSettles = copy(fixture.sent)

      delayedMinimize.resolve(true)
      expect(await oldMinimize).toEqual({ success: true, minimizedCount: 0 })
      expect(fixture.service.getGameProcessesCount()).toBe(1)

      fixture.setMinimizeImplementation(async () => true)
      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 1 })
      expect(fixture.minimizeCalls).toEqual([404, 404])
      expect(fixture.service.getGameProcessesCount()).toBe(1)
      expect(fixture.directKillCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.statsWrites).toEqual(statsBeforeMinimizeSettles)
      expect(fixture.sent).toEqual(messagesBeforeMinimizeSettles)
    } finally {
      await fixture.service.releaseChildProcessTrackers()
    }
  })

  it('keeps the title query PID validation, pass-through, fallback, and error contract', async () => {
    const fixture = createFixture()
    const channel = 'get-all-window-titles-by-pid'
    try {
      expect(await fixture.invoke(channel, fixture.event, 0)).toEqual({ success: false, error: 'PID 不能为空' })
      expect(fixture.titleLookups).toEqual([])

      fixture.setTitleLookupImplementation(async () => null)
      expect(await fixture.invoke(channel, fixture.event, '404')).toEqual({ success: true, windowTitles: [] })
      expect(fixture.titleLookups).toEqual(['404'])
      expect(fixture.registrationOptions.get(channel)).toBeUndefined()

      fixture.setTitleLookupImplementation(async () => { throw new Error('controlled title lookup failure') })
      expect(await fixture.invoke(channel, fixture.event, '405')).toEqual({
        success: false,
        error: 'controlled title lookup failure',
        windowTitles: [],
      })
      expect(fixture.titleLookups).toEqual(['404', '405'])
    } finally {
      await fixture.service.releaseChildProcessTrackers()
    }
  })

  it('retains current direct registrations when minimization returns false or rejects', async () => {
    const fixture = createFixture({ directPids: [404] })
    try {
      await launchDirectGame(fixture, GAME_PATH, 'Direct game')
      const statsBeforeMinimize = copy(fixture.statsWrites)
      const messagesBeforeMinimize = copy(fixture.sent)

      fixture.setMinimizeImplementation(async () => false)
      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 0 })
      expect(fixture.service.getGameProcessesCount()).toBe(1)

      fixture.setMinimizeImplementation(async () => { throw new Error('controlled minimize failure') })
      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 0 })
      expect(fixture.service.getGameProcessesCount()).toBe(1)
      expect(fixture.minimizeCalls).toEqual([404, 404])
      expect(fixture.directKillCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.statsWrites).toEqual(statsBeforeMinimize)
      expect(fixture.sent).toEqual(messagesBeforeMinimize)
    } finally {
      await fixture.service.releaseChildProcessTrackers()
    }
  })

  it('sums direct and child minimize results while preserving mixed and child-only failure policy', async () => {
    const fixture = createFixture({ directPids: [404] })
    fixture.tracker.canTerminate = false
    try {
      const launched = await launchChild(fixture)
      const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
        resourceRef: RESOURCE_REF,
        sessionId: launched.session.sessionId,
      })
      const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
        resourceRef: RESOURCE_REF,
        sessionId: launched.session.sessionId,
        selectionId: listed.selectionId,
        candidateId: listed.candidates[0].candidateId,
      })
      expect(bound.session.canTerminate).toBe(false)
      await launchDirectGame(fixture, SECOND_GAME_PATH, 'Direct game')
      expect(fixture.service.getGameProcessesCount()).toBe(2)
      const statsBeforeMinimize = copy(fixture.statsWrites)
      const messagesBeforeMinimize = copy(fixture.sent)

      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 2 })
      fixture.setMinimizeImplementation(async () => false)
      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 1 })
      fixture.tracker.minimizeCount = 0
      expect(await fixture.service.minimizeAllGameWindows()).toEqual({ success: true, minimizedCount: 0 })

      expect(fixture.minimizeCalls).toEqual([404, 404, 404])
      expect(fixture.tracker.minimizeCalls).toEqual([BIND_NONCE, BIND_NONCE, BIND_NONCE])
      expect(fixture.tracker.terminateCalls).toEqual([])
      expect(fixture.directKillCalls).toEqual([])
      expect(fixture.execCommands).toEqual([])
      expect(fixture.statsWrites).toEqual(statsBeforeMinimize)
      expect(fixture.sent).toEqual(messagesBeforeMinimize)
      expect(fixture.service.getGameProcessesCount()).toBe(2)
    } finally {
      await fixture.service.releaseChildProcessTrackers()
    }
  })

  it('checkpoints the helper watermark on quit and releases only the helper process', async () => {
    const fixture = createFixture()
    const launched = await launchChild(fixture)
    const listed = await fixture.invoke('list-game-session-candidates', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
    })
    const candidate = listed.candidates[0]
    const bound = await fixture.invoke('bind-game-session-candidate', fixture.event, {
      resourceRef: RESOURCE_REF,
      sessionId: launched.session.sessionId,
      selectionId: listed.selectionId,
      candidateId: candidate.candidateId,
    })
    expect(bound.success).toBe(true)
    expect(await fixture.service.beginApplicationExit('quit-owned', 'quit')).toEqual({ ok: true })
    expect(await fixture.service.checkpointApplicationQuit('quit-owned')).toEqual({ ok: true })
    expect(fixture.statsWrites[fixture.statsWrites.length - 1]).toMatchObject({
      operations: [{ phase: 'checkpoint', elapsedSeconds: 12, confirmedAt: 1704067200000 }],
    })
    await fixture.service.releaseChildProcessTrackers()
    expect(fixture.tracker.releaseCalls).toBe(1)
    expect(fixture.tracker.terminateCalls).toEqual([])
    expect(fixture.tracker.targetAlive).toBe(true)
  })
})
