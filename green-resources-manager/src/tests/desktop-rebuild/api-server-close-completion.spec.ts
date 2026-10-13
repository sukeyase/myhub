/** @vitest-environment node */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const apiServerSource = readFileSync(resolve(process.cwd(), 'electron/api-server.js'), 'utf8')

type VmFunction = (...args: unknown[]) => unknown
type CloseCallback = (...args: unknown[]) => void

interface ApiServerModule {
  startHttpServer(): unknown
  stopHttpServer(): unknown
}

interface ApiApplication {
  use(...middleware: unknown[]): void
  get(path: string, handler: unknown): void
  listen(port: number, host: string, callback?: unknown): ServerHandle
}

interface ServerHandle {
  close(callback?: CloseCallback): void
  on(event: string, listener: unknown): void
}

interface RouteRecord {
  method: string
  path: string
  handler: unknown
}

interface ApplicationRecord {
  handle: ApiApplication | undefined
  middleware: unknown[]
  routes: RouteRecord[]
}

interface ControlledCloseCallback {
  callback: CloseCallback
  completed: boolean
}

interface ServerRecord {
  port: number
  host: string
  listenCallback: unknown
  handle: ServerHandle
  closeCalls: number
  closeWithoutCallback: number
  listeners: Array<{ event: string; listener: unknown }>
  closeCallbacks: ControlledCloseCallback[]
  nextSynchronousThrow: { error: unknown } | undefined
}

interface ConsoleRecord {
  method: 'log' | 'error'
  args: unknown[]
}

type CloseOutcome = { kind: 'success' } | { kind: 'callback-error'; error: unknown }

type StopSettlement =
  | { kind: 'fulfilled'; value: unknown }
  | { kind: 'rejected'; reason: unknown }
  | { kind: 'threw'; reason: unknown }

interface StopObservation {
  returned: unknown
  completion: Promise<StopSettlement>
  isSettled(): boolean
}

interface ApiHarness {
  api: ApiServerModule
  applications: ApplicationRecord[]
  routeRegistrations: unknown[]
  servers: ServerRecord[]
  consoleCalls: ConsoleRecord[]
  jsonMiddleware: VmFunction
  callbackErrors: unknown[]
  completeClose(server: ServerRecord, outcome: CloseOutcome): void
  armSynchronousCloseThrow(server: ServerRecord, error: unknown): void
  releasePendingCloseCallbacks(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isApiServerModule(value: unknown): value is ApiServerModule {
  return isRecord(value) &&
    typeof value.startHttpServer === 'function' &&
    typeof value.stopHttpServer === 'function'
}

function callVmFunction(value: unknown, description: string, ...args: unknown[]): unknown {
  if (typeof value !== 'function') throw new TypeError(`${description} was not registered as a function`)
  return (value as VmFunction)(...args)
}

function createApiHarness(): ApiHarness {
  const applications: ApplicationRecord[] = []
  const routeRegistrations: unknown[] = []
  const servers: ServerRecord[] = []
  const consoleCalls: ConsoleRecord[] = []
  const callbackErrors: unknown[] = []
  const jsonMiddleware: VmFunction = () => undefined

  const createServer = (port: number, host: string, listenCallback: unknown): ServerRecord => {
    let record: ServerRecord | undefined
    const handle: ServerHandle = {
      close(callback) {
        if (!record) throw new Error('Controlled server record was unavailable')
        record.closeCalls += 1
        if (record.nextSynchronousThrow) {
          const { error } = record.nextSynchronousThrow
          record.nextSynchronousThrow = undefined
          throw error
        }
        if (typeof callback === 'function') {
          record.closeCallbacks.push({ callback, completed: false })
        } else {
          record.closeWithoutCallback += 1
        }
      },
      on(event, listener) {
        if (!record) throw new Error('Controlled server record was unavailable')
        record.listeners.push({ event, listener })
      },
    }

    record = {
      port,
      host,
      listenCallback,
      handle,
      closeCalls: 0,
      closeWithoutCallback: 0,
      listeners: [],
      closeCallbacks: [],
      nextSynchronousThrow: undefined,
    }
    return record
  }

  const expressFactory = Object.assign(
    (): ApiApplication => {
      const applicationRecord: ApplicationRecord = { handle: undefined, middleware: [], routes: [] }
      const application: ApiApplication = {
        use(...middleware) {
          applicationRecord.middleware.push(...middleware)
        },
        get(path, handler) {
          applicationRecord.routes.push({ method: 'GET', path, handler })
        },
        listen(port, host, callback) {
          const server = createServer(port, host, callback)
          applicationRecord.handle = application
          applications.push(applicationRecord)
          servers.push(server)
          return server.handle
        },
      }
      return application
    },
    { json: () => jsonMiddleware },
  )

  const moduleRecord: { exports: unknown } = { exports: {} }
  const sandbox = {
    module: moduleRecord,
    require: (specifier: string): unknown => {
      if (specifier === 'express') return expressFactory
      if (specifier === './apis') {
        return { registerAllRoutes: (application: unknown) => routeRegistrations.push(application) }
      }
      throw new Error('Unexpected dependency requested by API server source')
    },
    console: {
      log: (...args: unknown[]) => consoleCalls.push({ method: 'log', args }),
      error: (...args: unknown[]) => consoleCalls.push({ method: 'error', args }),
    },
  }

  runInNewContext(apiServerSource, sandbox, { filename: 'electron/api-server.js' })
  if (!isApiServerModule(moduleRecord.exports)) {
    throw new Error('API server source did not expose its public CommonJS entry points')
  }

  const completeClose = (server: ServerRecord, outcome: CloseOutcome): void => {
    const pending = server.closeCallbacks.find((entry) => !entry.completed)
    if (!pending) throw new Error('No controlled close callback was pending')
    pending.completed = true
    try {
      if (outcome.kind === 'success') pending.callback()
      else pending.callback(outcome.error)
    } catch (error) {
      callbackErrors.push(error)
      throw error
    }
  }

  const armSynchronousCloseThrow = (server: ServerRecord, error: unknown): void => {
    server.nextSynchronousThrow = { error }
  }

  const releasePendingCloseCallbacks = (): void => {
    for (const server of servers) {
      for (const entry of server.closeCallbacks) {
        if (entry.completed) continue
        entry.completed = true
        try {
          entry.callback()
        } catch (error) {
          callbackErrors.push(error)
        }
      }
    }
  }

  return {
    api: moduleRecord.exports,
    applications,
    routeRegistrations,
    servers,
    consoleCalls,
    jsonMiddleware,
    callbackErrors,
    completeClose,
    armSynchronousCloseThrow,
    releasePendingCloseCallbacks,
  }
}

function observeStop(api: ApiServerModule): StopObservation {
  let returned: unknown
  try {
    returned = api.stopHttpServer()
  } catch (reason) {
    return {
      returned: Symbol('stop threw before returning'),
      completion: Promise.resolve({ kind: 'threw', reason }),
      isSettled: () => true,
    }
  }

  let settled = false
  const completion = Promise.resolve(returned).then(
    (value): StopSettlement => {
      settled = true
      return { kind: 'fulfilled', value }
    },
    (reason): StopSettlement => {
      settled = true
      return { kind: 'rejected', reason }
    },
  )
  return { returned, completion, isSettled: () => settled }
}

async function waitForStopCompletion(observation: StopObservation): Promise<StopSettlement> {
  for (let turn = 0; turn < 4 && !observation.isSettled(); turn += 1) {
    await Promise.resolve()
  }
  if (!observation.isSettled()) {
    throw new Error('Stop did not settle after the controlled close outcome')
  }
  return observation.completion
}

function asPlainRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError('Public stop result was not an object')
  return Object.fromEntries(Object.entries(value))
}

function expectStopResult(settlement: StopSettlement, expected: Record<string, unknown>): void {
  expect(settlement.kind).toBe('fulfilled')
  if (settlement.kind !== 'fulfilled') throw new Error('Public stop did not fulfill')
  expect(asPlainRecord(settlement.value)).toEqual(expected)
}

function onlyServer(harness: ApiHarness, index = 0): ServerRecord {
  const server = harness.servers[index]
  if (!server) throw new Error(`Expected controlled server ${index + 1} to exist`)
  return server
}

async function releaseAndDrain(harness: ApiHarness, observations: StopObservation[]): Promise<void> {
  harness.releasePendingCloseCallbacks()
  for (let turn = 0; turn < 4 && observations.some((observation) => !observation.isSettled()); turn += 1) {
    await Promise.resolve()
  }
  if (harness.callbackErrors.length > 0) {
    throw new Error('A controlled close callback threw while the test was draining')
  }
  if (observations.some((observation) => !observation.isSettled())) {
    throw new Error('A stop remained pending after all controlled close callbacks were released')
  }
  await Promise.all(observations.map((observation) => observation.completion))
}

function containsDiagnostic(
  value: unknown,
  originalError: Error,
  privateValues: string[],
  seen = new Set<object>(),
): boolean {
  if (value === originalError) return true
  if (typeof value === 'string') return privateValues.some((privateValue) => value.includes(privateValue))
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  seen.add(value)
  return Object.values(value).some((nested) => containsDiagnostic(nested, originalError, privateValues, seen))
}

function expectCloseDiagnosticNotExposed(
  harness: ApiHarness,
  originalError: Error,
  privatePath: string,
): void {
  const privateValues = [originalError.message, originalError.stack ?? '', privatePath].filter(Boolean)
  const exposed = harness.consoleCalls.some((entry) =>
    entry.args.some((argument) => containsDiagnostic(argument, originalError, privateValues)),
  )
  expect(exposed).toBe(false)
}

describe('API server public close completion contract', () => {
  it('starts the explicit loopback server with request boundary before JSON, root, and routes', () => {
    const harness = createApiHarness()
    try {
      harness.api.startHttpServer()

      expect(harness.applications).toHaveLength(1)
      const application = harness.applications[0]
      if (!application) throw new Error('Expected the started Express application')
      expect(application.middleware).toHaveLength(2)
      expect(application.middleware[1]).toBe(harness.jsonMiddleware)

      const corsHeaders: Array<[string, unknown]> = []
      let nextCalls = 0
      callVmFunction(
        application.middleware[0],
        'Request boundary middleware',
        {
          headers: { host: '127.0.0.1:8765', origin: 'http://127.0.0.1:8765' },
          rawHeaders: ['Host', '127.0.0.1:8765', 'Origin', 'http://127.0.0.1:8765'],
        },
        {
          setHeader: (name: string, value: unknown) => corsHeaders.push([name, value]),
          send: (_value: unknown) => undefined,
        },
        () => { nextCalls += 1 },
      )
      expect(corsHeaders).toEqual([])
      expect(nextCalls).toBe(1)

      expect(application.routes.map(({ method, path }) => ({ method, path }))).toEqual([
        { method: 'GET', path: '/' },
      ])
      const sent: unknown[] = []
      callVmFunction(application.routes[0]?.handler, 'root GET handler', {}, {
        setHeader: (_name: string, _value: unknown) => undefined,
        send: (value: unknown) => sent.push(value),
      })
      expect(sent).toEqual(['hello'])
      expect(harness.routeRegistrations).toHaveLength(1)
      expect(harness.routeRegistrations[0]).toBe(application.handle)

      const server = onlyServer(harness)
      expect(server.port).toBe(8765)
      expect(server.host).toBe('127.0.0.1')
      expect(typeof server.listenCallback).toBe('function')
      expect(server.listeners.map(({ event }) => event)).toEqual(['error'])
      expect(typeof server.listeners[0]?.listener).toBe('function')
      expect(server.closeCalls).toBe(0)
    } finally {
      harness.releasePendingCloseCallbacks()
    }
  })

  it('returns the exact idle result when stop is called before start', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      const stopped = observeStop(harness.api)
      observations.push(stopped)
      expectStopResult(await waitForStopCompletion(stopped), { ok: true, status: 'idle' })
      expect(harness.servers).toHaveLength(0)
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('waits for the close callback before reporting stopped and then returns idle', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const server = onlyServer(harness)
      const stopped = observeStop(harness.api)
      observations.push(stopped)

      await Promise.resolve()
      expect(stopped.isSettled()).toBe(false)
      expect(server.closeCalls).toBe(1)
      expect(server.closeWithoutCallback).toBe(0)
      expect(server.closeCallbacks).toHaveLength(1)
      expect(server.closeCallbacks[0]?.completed).toBe(false)

      harness.completeClose(server, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(stopped), { ok: true, status: 'stopped' })

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
      expect(server.closeCalls).toBe(1)
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('shares one close promise and does not listen again until that server closes', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const originalServer = onlyServer(harness)
      const first = observeStop(harness.api)
      observations.push(first)
      const concurrent = observeStop(harness.api)
      observations.push(concurrent)

      expect(concurrent.returned).toBe(first.returned)
      await Promise.resolve()
      expect(first.isSettled()).toBe(false)
      expect(concurrent.isSettled()).toBe(false)
      expect(originalServer.closeCalls).toBe(1)
      expect(originalServer.closeCallbacks).toHaveLength(1)

      try {
        harness.api.startHttpServer()
      } catch {
        // A start attempt during close may be rejected, but it must not listen twice.
      }
      expect(harness.servers).toHaveLength(1)

      harness.completeClose(originalServer, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(first), { ok: true, status: 'stopped' })
      expectStopResult(await waitForStopCompletion(concurrent), { ok: true, status: 'stopped' })
      expect(originalServer.closeCalls).toBe(1)

      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(2)
      const restartedServer = onlyServer(harness, 1)
      const restartedStop = observeStop(harness.api)
      observations.push(restartedStop)
      expect(restartedServer.closeCalls).toBe(1)
      harness.completeClose(restartedServer, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(restartedStop), { ok: true, status: 'stopped' })
      expect(originalServer.closeCalls).toBe(1)
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('returns a sanitized callback-error result and allows a separate explicit retry', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    const privatePath = 'C:\\private\\opaque-close-target'
    const closeError = Object.assign(new Error('opaque close diagnostic'), { path: privatePath })
    try {
      harness.api.startHttpServer()
      const server = onlyServer(harness)
      const failedStop = observeStop(harness.api)
      observations.push(failedStop)
      harness.completeClose(server, { kind: 'callback-error', error: closeError })

      expectStopResult(await waitForStopCompletion(failedStop), { ok: false, code: 'API_SERVER_CLOSE_FAILED' })
      expect(server.closeCalls).toBe(1)
      expect(server.closeCallbacks[0]?.completed).toBe(true)
      expectCloseDiagnosticNotExposed(harness, closeError, privatePath)

      const retry = observeStop(harness.api)
      observations.push(retry)
      expect(retry.returned).not.toBe(failedStop.returned)
      expect(server.closeCalls).toBe(2)
      harness.completeClose(server, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(retry), { ok: true, status: 'stopped' })

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
      expect(server.closeCalls).toBe(2)
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('converts a synchronous close throw to a sanitized failure and allows an explicit retry', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    const privatePath = 'C:\\private\\opaque-sync-close-target'
    const closeError = Object.assign(new Error('opaque synchronous close diagnostic'), { path: privatePath })
    try {
      harness.api.startHttpServer()
      const server = onlyServer(harness)
      harness.armSynchronousCloseThrow(server, closeError)

      const failedStop = observeStop(harness.api)
      observations.push(failedStop)
      expectStopResult(await waitForStopCompletion(failedStop), { ok: false, code: 'API_SERVER_CLOSE_FAILED' })
      expect(server.closeCalls).toBe(1)
      expect(server.closeCallbacks).toHaveLength(0)
      expectCloseDiagnosticNotExposed(harness, closeError, privatePath)

      const retry = observeStop(harness.api)
      observations.push(retry)
      expect(retry.returned).not.toBe(failedStop.returned)
      expect(server.closeCalls).toBe(2)
      expect(server.closeCallbacks).toHaveLength(1)
      harness.completeClose(server, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(retry), { ok: true, status: 'stopped' })

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
      expect(server.closeCalls).toBe(2)
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })
})
