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

const handlerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../electron/ipc/database-snapshot-handlers.js',
)
// The host reads only the named handler source. Its VM receives no real filesystem.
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

type DependencyCalls = {
  getMainWindow: number
  dialog: number
  dbFactory: number
  shell: number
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
  return { promise, resolve, reject }
}

function expectResolved(
  observation: PromiseObservation | undefined,
  expected: unknown,
) {
  expect(observation?.state).toBe('resolved')
  if (observation?.state === 'resolved') expect(observation.value).toEqual(expected)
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

async function observePromise(promise: Promise<unknown>): Promise<PromiseObservation> {
  let observation: PromiseObservation = { state: 'pending' }
  void promise.then(
    (value) => { observation = { state: 'resolved', value } },
    (error) => { observation = { state: 'rejected', error } },
  )
  // Drain a fixed number of promise turns. This is deterministic and uses no timer.
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve()
  return observation
}

function createRuntime() {
  const filesystemTouches: string[] = []
  const unexpectedRequires: string[] = []
  const serviceCalls = { backup: 0, inspection: 0 }
  const secureRegistrations: Array<{ channel: string; allowedRoles: string[] }> = []
  const filesystemStub = new Proxy(Object.create(null) as object, {
    get(_target, property) {
      filesystemTouches.push(String(property))
      throw new Error('Filesystem access is blocked in this controlled VM')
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
            throw new Error('Backup service access is blocked in this controlled VM')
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
    register: register as (ipcMain: unknown, deps: unknown) => unknown,
    filesystemTouches,
    unexpectedRequires,
    serviceCalls,
    secureRegistrations,
  }
}

function createFixture(runtime = createRuntime()) {
  const window = createWindow()
  const handlers = new Map<string, RegisteredHandler>()
  const dependencyCalls: DependencyCalls = {
    getMainWindow: 0,
    dialog: 0,
    dbFactory: 0,
    shell: 0,
  }
  let showDialog: () => Promise<unknown> = async () => ({ canceled: true, filePaths: [] })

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
      showOpenDialog() {
        dependencyCalls.dialog += 1
        return showDialog()
      },
    },
    dbFactory() {
      dependencyCalls.dbFactory += 1
      throw new Error('Database access is blocked in this controlled fixture')
    },
    shell: {
      openPath() {
        dependencyCalls.shell += 1
        throw new Error('Shell access is blocked in this controlled fixture')
      },
    },
  }

  return {
    runtime,
    window,
    handlers,
    dependencyCalls,
    setDialog(next: () => Promise<unknown>) {
      showDialog = next
    },
    register() {
      return runtime.register(ipcMain, dependencies)
    },
    invoke(
      channel: string,
      event: Event = eventFor(window),
      ...args: unknown[]
    ) {
      const handler = handlers.get(channel)
      if (!handler) throw new Error('Handler was not registered for ' + channel)
      return handler(event, ...args)
    },
  }
}

function callsSnapshot(calls: DependencyCalls): DependencyCalls {
  return { ...calls }
}

function expectNoBlockedAccess(runtime: ReturnType<typeof createRuntime>) {
  expect(runtime.filesystemTouches).toEqual([])
  expect(runtime.unexpectedRequires).toEqual([])
  expect(runtime.serviceCalls).toEqual({ backup: 0, inspection: 0 })
}

describe('database snapshot stop and in-flight settlement contract', () => {
  it('registers snapshot and restore channels with main-only authorization and argument checks', async () => {
    const fixture = createFixture()
    fixture.register()

    const registeredChannels = [...CHANNELS, 'database-snapshot-restore']
    expect([...fixture.handlers.keys()]).toEqual(registeredChannels)
    expect(fixture.runtime.secureRegistrations).toEqual(
      registeredChannels.map((channel) => ({ channel, allowedRoles: ['main'] })),
    )

    for (const channel of registeredChannels) {
      expect(
        await fixture.invoke(channel, { sender: {}, authorized: false, role: 'main' }),
      ).toEqual({ ok: false, code: 'UNAUTHORIZED' })
      expect(
        await fixture.invoke(channel, { sender: {}, authorized: true, role: 'folder' }),
      ).toEqual({ ok: false, code: 'UNAUTHORIZED' })
      expect(
        await fixture.invoke(channel, eventFor(fixture.window), 'owned-invalid-argument', ...(channel === 'database-snapshot-restore' ? ['unexpected-extra'] : [])),
      ).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
    }

    expect(fixture.dependencyCalls).toEqual({
      getMainWindow: 0,
      dialog: 0,
      dbFactory: 0,
      shell: 0,
    })
    expectNoBlockedAccess(fixture.runtime)
  })

  it('returns the settled result when stop begins with no in-flight operation and rejects all later legal commands', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const stopAndWaitAvailable = typeof stopMethod(controller) === 'function'
    expect(stopAndWaitAvailable, 'the registration returns its public stopAndWait control').toBe(true)

    const stopPromise = callStop(controller)
    const stopObservation = await observePromise(stopPromise)
    expect(stopObservation.state).toBe('resolved')
    if (stopObservation.state === 'resolved') {
      expect(stopObservation.value).toEqual({ ok: true, status: 'settled' })
    }
    expect(await stopPromise).toEqual({ ok: true, status: 'settled' })

    const callsBeforeStoppedInvocations = callsSnapshot(fixture.dependencyCalls)
    const stoppedObservations = await Promise.all(
      CHANNELS.map((channel) => observePromise(fixture.invoke(channel))),
    )
    for (const observation of stoppedObservations) {
      expectResolved(observation, { ok: false, code: 'SNAPSHOT_STOPPED' })
    }
    expect(fixture.dependencyCalls).toEqual(callsBeforeStoppedInvocations)
    expect(fixture.dependencyCalls).toEqual({
      getMainWindow: 0,
      dialog: 0,
      dbFactory: 0,
      shell: 0,
    })
    expectNoBlockedAccess(fixture.runtime)
  })

  it('keeps stop pending through a held create dialog and settles after the original cancellation', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const heldDialog = deferred<unknown>()
    fixture.setDialog(() => {
      return heldDialog.promise
    })

    const createPromise = fixture.invoke(CHANNELS[0])
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    let stoppedCalls: Promise<unknown>[] = []
    try {
      expect(fixture.dependencyCalls.dialog).toBe(1)
      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')

      const callsBeforeStoppedInvocations = callsSnapshot(fixture.dependencyCalls)
      stoppedCalls = CHANNELS.map((channel) => fixture.invoke(channel))
      const stoppedObservations = await Promise.all(stoppedCalls.map(observePromise))
      for (const observation of stoppedObservations) {
        expectResolved(observation, { ok: false, code: 'SNAPSHOT_STOPPED' })
      }
      expect(fixture.dependencyCalls).toEqual(callsBeforeStoppedInvocations)
      expectNoBlockedAccess(fixture.runtime)
    } finally {
      heldDialog.resolve({ canceled: true, filePaths: [] })
      createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
      if (stoppedCalls.length > 0) {
        await Promise.all(stoppedCalls.map(observePromise))
      }
    }

    expectResolved(createObservation, { ok: false, code: 'CANCELED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expectNoBlockedAccess(fixture.runtime)
  })

  it('keeps stop pending through an inspect dialog rejection and preserves INSPECTION_FAILED', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const heldDialog = deferred<unknown>()
    fixture.setDialog(() => {
      return heldDialog.promise
    })

    const inspectPromise = fixture.invoke(CHANNELS[1])
    let stopPromise: Promise<unknown> | undefined
    let inspectObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    try {
      expect(fixture.dependencyCalls.dialog).toBe(1)
      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')
      expect(fixture.runtime.serviceCalls.inspection).toBe(0)
      expect(fixture.runtime.filesystemTouches).toEqual([])
    } finally {
      if (fixture.dependencyCalls.dialog > 0) {
        heldDialog.reject(new Error('controlled dialog rejection'))
      }
      inspectObservation = await observePromise(inspectPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
    }

    expectResolved(inspectObservation, { ok: false, code: 'INSPECTION_FAILED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expect(fixture.runtime.serviceCalls.inspection).toBe(0)
    expectNoBlockedAccess(fixture.runtime)
  })

  it('returns one permanent stop promise across concurrent and later calls', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const heldDialog = deferred<unknown>()
    fixture.setDialog(() => {
      return heldDialog.promise
    })

    const createPromise = fixture.invoke(CHANNELS[0])
    let firstStop: Promise<unknown> | undefined
    let stopObservation: PromiseObservation | undefined
    let settlementCallbacks = 0
    let createObservation: PromiseObservation | undefined
    let stoppedCalls: Promise<unknown>[] = []
    try {
      expect(fixture.dependencyCalls.dialog).toBe(1)
      firstStop = callStop(controller)
      const concurrentStop = callStop(controller)
      expect(concurrentStop).toBe(firstStop)
      void firstStop.then(
        () => { settlementCallbacks += 1 },
        () => { settlementCallbacks += 1 },
      )
      stopObservation = await observePromise(firstStop)
      expect(stopObservation.state).toBe('pending')

      stoppedCalls = CHANNELS.map((channel) => fixture.invoke(channel))
      const stoppedObservations = await Promise.all(stoppedCalls.map(observePromise))
      for (const observation of stoppedObservations) {
        expectResolved(observation, { ok: false, code: 'SNAPSHOT_STOPPED' })
      }
    } finally {
      heldDialog.resolve({ canceled: true, filePaths: [] })
      createObservation = await observePromise(createPromise)
      if (firstStop) stopObservation = await observePromise(firstStop)
      if (stoppedCalls.length > 0) {
        await Promise.all(stoppedCalls.map(observePromise))
      }
    }

    expectResolved(createObservation, { ok: false, code: 'CANCELED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    const laterStop = callStop(controller)
    expect(laterStop).toBe(firstStop)
    const laterObservation = await observePromise(laterStop)
    expectResolved(laterObservation, { ok: true, status: 'settled' })
    expect(settlementCallbacks).toBe(1)
    expectNoBlockedAccess(fixture.runtime)
  })

  it('stops only its own registration while another registration can finish its cancellation', async () => {
    const runtime = createRuntime()
    const fixtureA = createFixture(runtime)
    const fixtureB = createFixture(runtime)
    const controllerA = fixtureA.register()
    const controllerB = fixtureB.register()
    const heldA = deferred<unknown>()
    const heldB = deferred<unknown>()
    fixtureA.setDialog(() => {
      return heldA.promise
    })
    fixtureB.setDialog(() => {
      return heldB.promise
    })

    const createA = fixtureA.invoke(CHANNELS[0])
    const createB = fixtureB.invoke(CHANNELS[0])
    let stopA: Promise<unknown> | undefined
    let stopAObservation: PromiseObservation | undefined
    let resultAObservation: PromiseObservation | undefined
    let resultBObservation: PromiseObservation | undefined
    try {
      expect(fixtureA.dependencyCalls.dialog).toBe(1)
      expect(fixtureB.dependencyCalls.dialog).toBe(1)
      stopA = callStop(controllerA)
      stopAObservation = await observePromise(stopA)
      expect(stopAObservation.state).toBe('pending')

      expectResolved(
        await observePromise(fixtureB.invoke(CHANNELS[2])),
        { ok: false, code: 'SNAPSHOT_BUSY' },
      )

      heldA.resolve({ canceled: true, filePaths: [] })
      resultAObservation = await observePromise(createA)
      expectResolved(resultAObservation, { ok: false, code: 'CANCELED' })
      stopAObservation = await observePromise(stopA)
      expectResolved(stopAObservation, { ok: true, status: 'settled' })
      expectResolved(
        await observePromise(fixtureB.invoke(CHANNELS[2])),
        { ok: false, code: 'SNAPSHOT_BUSY' },
      )
    } finally {
      heldA.resolve({ canceled: true, filePaths: [] })
      heldB.resolve({ canceled: true, filePaths: [] })
      resultAObservation = await observePromise(createA)
      resultBObservation = await observePromise(createB)
      if (stopA) stopAObservation = await observePromise(stopA)
    }

    expectResolved(resultAObservation, { ok: false, code: 'CANCELED' })
    expectResolved(resultBObservation, { ok: false, code: 'CANCELED' })
    expectResolved(stopAObservation, { ok: true, status: 'settled' })
    expectResolved(
      await observePromise(fixtureA.invoke(CHANNELS[0])),
      { ok: false, code: 'SNAPSHOT_STOPPED' },
    )
    expectResolved(
      await observePromise(fixtureB.invoke(CHANNELS[2])),
      { ok: false, code: 'NOT_AVAILABLE' },
    )
    expect(runtime.serviceCalls).toEqual({ backup: 0, inspection: 0 })
    expect(runtime.filesystemTouches).toEqual([])
    expect(runtime.unexpectedRequires).toEqual([])
  })

  it('keeps authorization and invalid-argument results ahead of the stopped response', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const stopPromise = callStop(controller)
    expectResolved(
      await observePromise(stopPromise),
      { ok: true, status: 'settled' },
    )

    expect(
      await fixture.invoke(CHANNELS[0], {
        sender: {},
        authorized: false,
        role: 'main',
      }),
    ).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(
      await fixture.invoke(CHANNELS[1], {
        sender: {},
        authorized: true,
        role: 'folder',
      }),
    ).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(
      await fixture.invoke(CHANNELS[2], eventFor(fixture.window), 'owned-invalid-argument'),
    ).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })

    expect(fixture.dependencyCalls).toEqual({
      getMainWindow: 0,
      dialog: 0,
      dbFactory: 0,
      shell: 0,
    })
    expectNoBlockedAccess(fixture.runtime)
  })

  it('preserves argument validation during an in-flight operation before permanently stopping admission', async () => {
    const fixture = createFixture()
    const controller = fixture.register()
    const heldDialog = deferred<unknown>()
    fixture.setDialog(() => {
      return heldDialog.promise
    })

    const createPromise = fixture.invoke(CHANNELS[0])
    let stopPromise: Promise<unknown> | undefined
    let createObservation: PromiseObservation | undefined
    let stopObservation: PromiseObservation | undefined
    try {
      expect(fixture.dependencyCalls.dialog).toBe(1)
      const callsWhileHeld = callsSnapshot(fixture.dependencyCalls)
      expectResolved(
        await observePromise(
          fixture.invoke(CHANNELS[0], eventFor(fixture.window), 'owned-invalid-argument'),
        ),
        { ok: false, code: 'INVALID_ARGUMENT' },
      )
      expect(fixture.dependencyCalls).toEqual(callsWhileHeld)
      expect(fixture.dependencyCalls.dialog).toBe(1)

      stopPromise = callStop(controller)
      stopObservation = await observePromise(stopPromise)
      expect(stopObservation.state).toBe('pending')
      expectResolved(
        await observePromise(fixture.invoke(CHANNELS[0])),
        { ok: false, code: 'SNAPSHOT_STOPPED' },
      )
    } finally {
      heldDialog.resolve({ canceled: true, filePaths: [] })
      createObservation = await observePromise(createPromise)
      if (stopPromise) stopObservation = await observePromise(stopPromise)
    }

    expectResolved(createObservation, { ok: false, code: 'CANCELED' })
    expectResolved(stopObservation, { ok: true, status: 'settled' })
    expectNoBlockedAccess(fixture.runtime)
  })
})

