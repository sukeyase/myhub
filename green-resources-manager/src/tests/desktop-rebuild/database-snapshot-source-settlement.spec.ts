// @vitest-environment node
import * as path from 'node:path'
import { readFileSync } from 'node:fs'
import { createContext, Script } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const CHANNELS = [
  'database-snapshot-create',
  'database-snapshot-inspect',
  'database-snapshot-open-last',
] as const

const ALLOWED_REQUIRES = [
  'node:fs',
  'node:path',
  'node:crypto',
  '../utils/ipc-gate',
  '../services/database-snapshot-backup',
  '../services/database-snapshot-inspection',
] as const

const PARENT_DIRECTORY = path.resolve('C:\\grm-owned-snapshot-parent')
const BACKUP_FAILURE = Object.freeze({ ok: false, code: 'BACKUP_FAILED' })

const handlerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../electron/ipc/database-snapshot-handlers.js',
)
// The host reads only the handler source for this spec's own R or C root.
const handlerSource = readFileSync(handlerPath, 'utf8')

type Event = {
  sender: object
  authorized?: boolean
  role?: string
}

type RegisteredHandler = (event: Event, ...args: unknown[]) => Promise<unknown>

type GateOptions = {
  allowedRoles: string[]
  deny: () => unknown
}

type StopController = {
  stopAndWait?: unknown
}

type PromiseObservation =
  | { state: 'pending' }
  | { state: 'resolved'; value: unknown }
  | { state: 'rejected'; error: unknown }

type SourceState = {
  open: boolean
  closeCalls: number
  pragmaCalls: number
  backupCalls: number
}

function createWindow() {
  const webContents = { isDestroyed: () => false }
  return {
    webContents,
    isDestroyed: () => false,
  }
}

function eventFor(window: ReturnType<typeof createWindow>): Event {
  return { sender: window.webContents, authorized: true, role: 'main' }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  // A finally-path release can reject before a faulty handler attaches its await.
  void promise.catch(() => undefined)
  return { promise, resolve, reject }
}

function expectResolved(
  observation: PromiseObservation | undefined,
  expected: unknown,
) {
  expect(observation?.state).toBe('resolved')
  if (observation?.state === 'resolved') expect(observation.value).toEqual(expected)
}

async function observePromise(promise: Promise<unknown>): Promise<PromiseObservation> {
  let observation: PromiseObservation = { state: 'pending' }
  void promise.then(
    (value) => { observation = { state: 'resolved', value } },
    (error) => { observation = { state: 'rejected', error } },
  )
  // Drain a fixed number of promise turns; no timer or unbounded await is used.
  for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
  return observation
}

function stopMethod(controller: unknown): ((this: unknown) => unknown) | undefined {
  if (!controller || typeof controller !== 'object') return undefined
  const method = (controller as StopController).stopAndWait
  return typeof method === 'function'
    ? (method as (this: unknown) => unknown)
    : undefined
}

function callStop(controller: unknown): Promise<unknown> {
  const method = stopMethod(controller)
  if (!method) throw new Error('registerDatabaseSnapshotHandlers has no stopAndWait method')
  const result = method.call(controller)
  if (
    !result ||
    (typeof result !== 'object' && typeof result !== 'function') ||
    typeof (result as { then?: unknown }).then !== 'function'
  ) {
    throw new Error('stopAndWait did not return a promise')
  }
  return result as Promise<unknown>
}

function createRuntime() {
  const filesystemCalls: string[] = []
  const filesystemPaths: string[] = []
  const unexpectedFilesystemAccesses: string[] = []
  const requireRequests: string[] = []
  const unexpectedRequires: string[] = []
  const serviceCalls = { backup: 0, inspection: 0 }
  const secureRegistrations: Array<{ channel: string; allowedRoles: string[] }> = []

  function requireOwnedParent(operation: string, candidate: string): string {
    filesystemCalls.push(operation + ':' + candidate)
    filesystemPaths.push(candidate)
    let resolved: string
    try {
      resolved = path.resolve(candidate)
    } catch (_) {
      unexpectedFilesystemAccesses.push(operation + ':invalid-path')
      throw new Error('Only the owned virtual parent directory is permitted')
    }
    if (resolved !== PARENT_DIRECTORY) {
      unexpectedFilesystemAccesses.push(operation + ':' + candidate)
      throw new Error('Only the owned virtual parent directory is permitted')
    }
    return resolved
  }

  const realpathSync = Object.assign(
    (_candidate: string) => {
      unexpectedFilesystemAccesses.push('realpathSync:non-native')
      throw new Error('Only realpathSync.native is permitted')
    },
    {
      native(candidate: string) {
        return requireOwnedParent('realpathSync.native', candidate)
      },
    },
  )

  const filesystemStub = new Proxy(Object.create(null) as object, {
    get(_target, property) {
      if (property === 'lstatSync') {
        return (candidate: string) => {
          requireOwnedParent('lstatSync', candidate)
          return {
            dev: 71,
            ino: 910,
            mode: 0o40755,
            isDirectory: () => true,
            isSymbolicLink: () => false,
          }
        }
      }
      if (property === 'realpathSync') return realpathSync
      unexpectedFilesystemAccesses.push(String(property))
      throw new Error('Unexpected filesystem API in the controlled VM')
    },
  })

  const gateDependency = {
    isAuthorizedSender(event: Event) {
      return event?.authorized === true
    },
    isRoleAllowed(event: Event, allowedRoles: string[]) {
      return allowedRoles.includes(String(event?.role))
    },
    secureHandle(
      ipcMain: { handle(channel: string, handler: RegisteredHandler): void },
      channel: string,
      handler: RegisteredHandler,
      options: GateOptions,
    ) {
      secureRegistrations.push({ channel, allowedRoles: [...options.allowedRoles] })
      ipcMain.handle(channel, async (event, ...args) => {
        if (
          !gateDependency.isAuthorizedSender(event) ||
          !gateDependency.isRoleAllowed(event, options.allowedRoles)
        ) {
          return options.deny()
        }
        return handler(event, ...args)
      })
    },
  }

  const testRequire = (request: string): unknown => {
    requireRequests.push(request)
    switch (request) {
      case 'node:fs':
        return filesystemStub
      case 'node:path':
        return path
      case 'node:crypto':
        return { randomUUID: () => 'owned-test-id' }
      case '../utils/ipc-gate':
        return gateDependency
      case '../services/database-snapshot-backup':
        return {
          createDatabaseSnapshotBackup() {
            serviceCalls.backup += 1
            return backupOperation()
          },
        }
      case '../services/database-snapshot-inspection':
        return {
          inspectDatabaseSnapshotBackup() {
            serviceCalls.inspection += 1
            throw new Error('Inspection service access is blocked in this controlled VM')
          },
        }
      default:
        unexpectedRequires.push(request)
        throw new Error('Unexpected handler dependency: ' + request)
    }
  }

  let backupOperation: () => unknown = () => BACKUP_FAILURE
  const module = { exports: {} as Record<string, unknown> }
  const inertConsole = Object.freeze({
    log: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  })
  const context = createContext({
    module,
    require: testRequire,
    process: Object.freeze({ platform: 'win32' }),
    console: inertConsole,
  })
  new Script(handlerSource, { filename: 'database-snapshot-handlers.js' }).runInContext(context)

  const register = module.exports.registerDatabaseSnapshotHandlers
  if (typeof register !== 'function') {
    throw new Error('The real handler source did not expose its public registration export')
  }

  return {
    register: register as (ipcMain: unknown, dependencies: unknown) => unknown,
    filesystemCalls,
    filesystemPaths,
    unexpectedFilesystemAccesses,
    requireRequests,
    unexpectedRequires,
    serviceCalls,
    secureRegistrations,
    setBackupOperation(next: () => unknown) {
      backupOperation = next
    },
  }
}

function createFakeSource(closeOperation: () => Promise<void> = () => Promise.resolve()) {
  const state: SourceState = {
    open: true,
    closeCalls: 0,
    pragmaCalls: 0,
    backupCalls: 0,
  }
  const database = {
    get open() {
      return state.open
    },
    pragma() {
      state.pragmaCalls += 1
    },
    backup() {
      state.backupCalls += 1
      throw new Error('The controlled backup service must not use a real database backup')
    },
    close() {
      state.closeCalls += 1
      return Promise.resolve()
        .then(closeOperation)
        .then(() => {
          state.open = false
        })
    },
  }
  return { database, state }
}

function createFixture() {
  const runtime = createRuntime()
  const window = createWindow()
  const handlers = new Map<string, RegisteredHandler>()
  const dependencyCalls = {
    getMainWindow: 0,
    dialog: 0,
    dbFactory: 0,
    shell: 0,
  }
  let databaseFactory: () => unknown = () => null

  const ipcMain = {
    handle(channel: string, handler: RegisteredHandler) {
      if (handlers.has(channel)) throw new Error('Duplicate registration for ' + channel)
      handlers.set(channel, handler)
    },
  }
  const dependencies = {
    getMainWindow() {
      dependencyCalls.getMainWindow += 1
      return window
    },
    dialog: {
      async showOpenDialog() {
        dependencyCalls.dialog += 1
        return { canceled: false, filePaths: [PARENT_DIRECTORY] }
      },
    },
    dbFactory() {
      dependencyCalls.dbFactory += 1
      return databaseFactory()
    },
    shell: {
      async openPath() {
        dependencyCalls.shell += 1
        throw new Error('owned shell must not run')
      },
    },
    nowFn: () => '2026-10-10T00:00:00.000Z',
    idFn: () => 'owned-snapshot-id',
  }

  return {
    runtime,
    window,
    handlers,
    dependencyCalls,
    sourceState: null as SourceState | null,
    setDatabaseFactory(next: () => unknown) {
      databaseFactory = next
    },
    setBackupOperation(next: () => unknown) {
      runtime.setBackupOperation(next)
    },
    register() {
      return runtime.register(ipcMain, dependencies)
    },
    invoke(channel: string, event: Event = eventFor(window), ...args: unknown[]) {
      const handler = handlers.get(channel)
      if (!handler) throw new Error('Handler was not registered for ' + channel)
      return handler(event, ...args)
    },
  }
}

function callsSnapshot(fixture: ReturnType<typeof createFixture>) {
  return {
    ...fixture.dependencyCalls,
    backupService: fixture.runtime.serviceCalls.backup,
    inspectionService: fixture.runtime.serviceCalls.inspection,
    filesystemCalls: [...fixture.runtime.filesystemCalls],
    filesystemPaths: [...fixture.runtime.filesystemPaths],
    source: fixture.sourceState ? { ...fixture.sourceState } : null,
  }
}

function invokeAllChannels(fixture: ReturnType<typeof createFixture>) {
  return CHANNELS.map((channel) => fixture.invoke(channel))
}

async function expectAllStopped(
  fixture: ReturnType<typeof createFixture>,
  invocations: Promise<unknown>[],
  before: ReturnType<typeof callsSnapshot>,
) {
  const observations = await Promise.all(invocations.map(observePromise))
  for (const observation of observations) {
    expectResolved(observation, { ok: false, code: 'SNAPSHOT_STOPPED' })
  }
  expect(callsSnapshot(fixture)).toEqual(before)
}

function expectBoundedVm(fixture: ReturnType<typeof createFixture>) {
  expect([...fixture.runtime.requireRequests].sort()).toEqual([...ALLOWED_REQUIRES].sort())
  expect(fixture.runtime.unexpectedRequires).toEqual([])
  expect(fixture.runtime.unexpectedFilesystemAccesses).toEqual([])
  expect(fixture.runtime.filesystemPaths.every((candidate) => candidate === PARENT_DIRECTORY)).toBe(true)
  expect(fixture.runtime.serviceCalls.inspection).toBe(0)
}

describe('database snapshot source and close settlement', () => {
  it('waits for a held dbFactory and rejects admission until null settles as SOURCE_UNAVAILABLE', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const factoryGate = deferred<unknown>()
    fixture.setDatabaseFactory(() => factoryGate.promise)
    let createPromise: Promise<unknown> | undefined
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    let stoppedCalls: Promise<unknown>[] = []

    try {
      createPromise = fixture.invoke(CHANNELS[0])
      const factoryObservation = await observePromise(createPromise)
      expect(factoryObservation.state).toBe('pending')
      expect(fixture.dependencyCalls.dbFactory).toBe(1)

      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')

      const beforeStoppedCommands = callsSnapshot(fixture)
      stoppedCalls = invokeAllChannels(fixture)
      await expectAllStopped(fixture, stoppedCalls, beforeStoppedCommands)
    } finally {
      factoryGate.resolve(null)
      await observePromise(factoryGate.promise)
      if (createPromise) createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
      await Promise.all(stoppedCalls.map(observePromise))
    }

    expectResolved(createObservation, { ok: false, code: 'SOURCE_UNAVAILABLE' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expect(fixture.dependencyCalls.dbFactory).toBe(1)
    expect(fixture.runtime.serviceCalls.backup).toBe(0)
    expectBoundedVm(fixture)
  })

  it('waits for a held backup result, then closes once before preserving BACKUP_FAILED', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const source = createFakeSource()
    const backupGate = deferred<unknown>()
    fixture.sourceState = source.state
    fixture.setDatabaseFactory(() => source.database)
    fixture.setBackupOperation(() => backupGate.promise)
    let createPromise: Promise<unknown> | undefined
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    let stoppedCalls: Promise<unknown>[] = []

    try {
      createPromise = fixture.invoke(CHANNELS[0])
      const backupObservation = await observePromise(createPromise)
      expect(backupObservation.state).toBe('pending')
      expect(fixture.runtime.serviceCalls.backup).toBe(1)
      expect(source.state.closeCalls).toBe(0)

      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')

      const beforeStoppedCommands = callsSnapshot(fixture)
      stoppedCalls = invokeAllChannels(fixture)
      await expectAllStopped(fixture, stoppedCalls, beforeStoppedCommands)
    } finally {
      backupGate.resolve(BACKUP_FAILURE)
      await observePromise(backupGate.promise)
      if (createPromise) createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
      await Promise.all(stoppedCalls.map(observePromise))
    }

    expectResolved(createObservation, { ok: false, code: 'BACKUP_FAILED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expect(fixture.runtime.serviceCalls.backup).toBe(1)
    expect(source.state.closeCalls).toBe(1)
    expect(source.database.open).toBe(false)
    expectBoundedVm(fixture)
  })

  it('keeps create and stop pending until source.close resolves after backup failure', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const closeGate = deferred<void>()
    const source = createFakeSource(() => closeGate.promise)
    fixture.sourceState = source.state
    fixture.setDatabaseFactory(() => source.database)
    fixture.setBackupOperation(() => BACKUP_FAILURE)
    let createPromise: Promise<unknown> | undefined
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    let stoppedCalls: Promise<unknown>[] = []

    try {
      createPromise = fixture.invoke(CHANNELS[0])
      createObservation = await observePromise(createPromise)
      expect(createObservation.state).toBe('pending')
      expect(source.state.closeCalls).toBe(1)

      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')
      createObservation = await observePromise(createPromise)
      expect(createObservation.state).toBe('pending')

      const beforeStoppedCommands = callsSnapshot(fixture)
      stoppedCalls = invokeAllChannels(fixture)
      await expectAllStopped(fixture, stoppedCalls, beforeStoppedCommands)
    } finally {
      closeGate.resolve(undefined)
      await observePromise(closeGate.promise)
      if (createPromise) createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
      await Promise.all(stoppedCalls.map(observePromise))
    }

    expectResolved(createObservation, { ok: false, code: 'BACKUP_FAILED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expect(fixture.runtime.serviceCalls.backup).toBe(1)
    expect(source.state.closeCalls).toBe(1)
    expect(source.database.open).toBe(false)
    expectBoundedVm(fixture)
  })

  it('settles after source.close rejects while preserving SOURCE_CLOSE_FAILED and the still-open source', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const closeGate = deferred<void>()
    const source = createFakeSource(() => closeGate.promise)
    fixture.sourceState = source.state
    fixture.setDatabaseFactory(() => source.database)
    fixture.setBackupOperation(() => BACKUP_FAILURE)
    let createPromise: Promise<unknown> | undefined
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined

    try {
      createPromise = fixture.invoke(CHANNELS[0])
      createObservation = await observePromise(createPromise)
      expect(createObservation.state).toBe('pending')
      expect(source.state.closeCalls).toBe(1)

      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')
      createObservation = await observePromise(createPromise)
      expect(createObservation.state).toBe('pending')
    } finally {
      closeGate.reject(new Error('controlled source close rejection'))
      await observePromise(closeGate.promise)
      if (createPromise) createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
    }

    expectResolved(createObservation, { ok: false, code: 'SOURCE_CLOSE_FAILED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expect(fixture.runtime.serviceCalls.backup).toBe(1)
    expect(source.state.closeCalls).toBe(1)
    expect(source.database.open).toBe(true)

    const beforeStoppedCommands = callsSnapshot(fixture)
    const stoppedCalls = invokeAllChannels(fixture)
    await expectAllStopped(fixture, stoppedCalls, beforeStoppedCommands)
    await Promise.all(stoppedCalls.map(observePromise))
    expect(source.state.closeCalls).toBe(1)
    expect(source.database.open).toBe(true)
    expectBoundedVm(fixture)
  })
})
