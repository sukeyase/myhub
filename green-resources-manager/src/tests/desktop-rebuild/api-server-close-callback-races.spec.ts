/** @vitest-environment node */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const apiServerSource = readFileSync(resolve(process.cwd(), 'electron/api-server.js'), 'utf8')

type VmFunction = (...args: unknown[]) => unknown
type CloseCallback = (error?: unknown) => void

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

interface ControlledCloseCallback {
  callback: CloseCallback
  invocationCount: number
}

type CloseOutcome = { kind: 'success' } | { kind: 'error'; error: unknown }
type CloseBehavior = { kind: 'pending' } | { kind: 'synchronous-callback'; outcome: CloseOutcome }

interface ServerRecord {
  port: number
  host: string
  handle: ServerHandle
  closeCalls: number
  closeCallbacks: ControlledCloseCallback[]
  listeners: Array<{ event: string; listener: unknown }>
  nextCloseBehavior: CloseBehavior
}

interface ConsoleRecord {
  method: 'log' | 'error'
  args: unknown[]
}

type StopSettlement =
  | { kind: 'fulfilled'; value: unknown }
  | { kind: 'rejected'; reason: unknown }
  | { kind: 'threw'; reason: unknown }

interface StopObservation {
  returned: unknown
  completion: Promise<StopSettlement>
  isSettled(): boolean
  settlementCount(): number
}

interface ApiHarness {
  api: ApiServerModule
  servers: ServerRecord[]
  consoleCalls: ConsoleRecord[]
  callbackErrors: unknown[]
  completeClose(server: ServerRecord, outcome: CloseOutcome): void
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

function isThenable(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
  return typeof (value as { then?: unknown }).then === 'function'
}

function createApiHarness(): ApiHarness {
  const servers: ServerRecord[] = []
  const consoleCalls: ConsoleRecord[] = []
  const callbackErrors: unknown[] = []
  const jsonMiddleware: VmFunction = () => undefined

  const createServer = (port: number, host: string): ServerRecord => {
    let record: ServerRecord | undefined
    const handle: ServerHandle = {
      close(callback) {
        if (!record) throw new Error('Controlled server record was unavailable')
        record.closeCalls += 1
        if (typeof callback !== 'function') return

        let entry: ControlledCloseCallback
        const controlledCallback: CloseCallback = (error) => {
          entry.invocationCount += 1
          try {
            if (error === undefined) callback()
            else callback(error)
          } catch (reason) {
            callbackErrors.push(reason)
            throw reason
          }
        }
        entry = { callback: controlledCallback, invocationCount: 0 }
        record.closeCallbacks.push(entry)

        const behavior = record.nextCloseBehavior
        record.nextCloseBehavior = { kind: 'pending' }
        if (behavior.kind === 'synchronous-callback') {
          if (behavior.outcome.kind === 'success') controlledCallback()
          else controlledCallback(behavior.outcome.error)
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
      handle,
      closeCalls: 0,
      closeCallbacks: [],
      listeners: [],
      nextCloseBehavior: { kind: 'pending' },
    }
    return record
  }

  const expressFactory = Object.assign(
    (): ApiApplication => ({
      use() {},
      get() {},
      listen(port, host) {
        const server = createServer(port, host)
        servers.push(server)
        return server.handle
      },
    }),
    { json: () => jsonMiddleware },
  )

  const moduleRecord: { exports: unknown } = { exports: {} }
  const sandbox = {
    module: moduleRecord,
    require: (specifier: string): unknown => {
      if (specifier === 'express') return expressFactory
      if (specifier === './apis') return { registerAllRoutes: (_application: unknown) => undefined }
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
    const pending = server.closeCallbacks.find((entry) => entry.invocationCount === 0)
    if (!pending) throw new Error('No controlled close callback was pending')
    if (outcome.kind === 'success') pending.callback()
    else pending.callback(outcome.error)
  }

  const releasePendingCloseCallbacks = (): void => {
    for (const server of servers) {
      for (const entry of server.closeCallbacks) {
        if (entry.invocationCount !== 0) continue
        try {
          entry.callback()
        } catch (reason) {
          callbackErrors.push(reason)
        }
      }
    }
  }

  return { api: moduleRecord.exports, servers, consoleCalls, callbackErrors, completeClose, releasePendingCloseCallbacks }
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
      settlementCount: () => 1,
    }
  }

  let settled = false
  let settlements = 0
  const completion = Promise.resolve(returned).then(
    (value): StopSettlement => {
      settled = true
      settlements += 1
      return { kind: 'fulfilled', value }
    },
    (reason): StopSettlement => {
      settled = true
      settlements += 1
      return { kind: 'rejected', reason }
    },
  )
  return {
    returned,
    completion,
    isSettled: () => settled,
    settlementCount: () => settlements,
  }
}

async function drainMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function waitForStopCompletion(observation: StopObservation): Promise<StopSettlement> {
  await drainMicrotasks()
  if (!observation.isSettled()) throw new Error('Stop did not settle after the controlled close outcome')
  return observation.completion
}

function asPlainRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError('Public stop result was not an object')
  return Object.fromEntries(Object.entries(value))
}

function expectStopResult(settlement: StopSettlement, expected: Record<string, unknown>): void {
  if (settlement.kind !== 'fulfilled') throw new Error('Public stop did not fulfill')
  expect(asPlainRecord(settlement.value)).toEqual(expected)
}

function onlyServer(harness: ApiHarness, index = 0): ServerRecord {
  const server = harness.servers[index]
  if (!server) throw new Error(`Expected controlled server ${index + 1} to exist`)
  return server
}

function onlyCloseCallback(server: ServerRecord, index = 0): CloseCallback {
  const entry = server.closeCallbacks[index]
  if (!entry) throw new Error(`Expected controlled close callback ${index + 1} to exist`)
  return entry.callback
}

async function releaseAndDrain(harness: ApiHarness, observations: StopObservation[]): Promise<void> {
  harness.releasePendingCloseCallbacks()
  await drainMicrotasks()
  if (harness.callbackErrors.length > 0) throw new Error('A controlled close callback threw while draining')
  if (observations.some((observation) => !observation.isSettled())) {
    throw new Error('A stop remained pending after all controlled close callbacks were released')
  }
  await Promise.all(observations.map((observation) => observation.completion))
}

describe('API server synchronous and late close callback boundaries', () => {
  it('settles a synchronous successful close, returns idle, and allows a normal restart', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const firstServer = onlyServer(harness)
      firstServer.nextCloseBehavior = {
        kind: 'synchronous-callback',
        outcome: { kind: 'success' },
      }

      const firstStop = observeStop(harness.api)
      observations.push(firstStop)
      expect(isThenable(firstStop.returned)).toBe(true)
      expectStopResult(await waitForStopCompletion(firstStop), { ok: true, status: 'stopped' })
      expect(firstServer.closeCalls).toBe(1)
      expect(firstServer.closeCallbacks[0]?.invocationCount).toBe(1)

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
      expect(firstServer.closeCalls).toBe(1)

      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(2)
      const restartedServer = onlyServer(harness, 1)
      const restartedStop = observeStop(harness.api)
      observations.push(restartedStop)
      expect(isThenable(restartedStop.returned)).toBe(true)
      await drainMicrotasks()
      expect(restartedStop.isSettled()).toBe(false)
      expect(restartedServer.closeCalls).toBe(1)

      harness.completeClose(restartedServer, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(restartedStop), { ok: true, status: 'stopped' })
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('reports a synchronous callback error and permits a distinct synchronous retry on the same server', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const server = onlyServer(harness)
      server.nextCloseBehavior = {
        kind: 'synchronous-callback',
        outcome: { kind: 'error', error: new Error('opaque close failure') },
      }

      const failedStop = observeStop(harness.api)
      observations.push(failedStop)
      expect(isThenable(failedStop.returned)).toBe(true)
      expectStopResult(await waitForStopCompletion(failedStop), { ok: false, code: 'API_SERVER_CLOSE_FAILED' })
      expect(server.closeCalls).toBe(1)

      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(1)

      server.nextCloseBehavior = {
        kind: 'synchronous-callback',
        outcome: { kind: 'success' },
      }
      const retry = observeStop(harness.api)
      observations.push(retry)
      expect(retry.returned).not.toBe(failedStop.returned)
      expectStopResult(await waitForStopCompletion(retry), { ok: true, status: 'stopped' })
      expect(server.closeCalls).toBe(2)

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('ignores a repeated old success callback after restart while the new server close remains pending', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const oldServer = onlyServer(harness)
      const oldStop = observeStop(harness.api)
      observations.push(oldStop)
      const oldCallback = onlyCloseCallback(oldServer)
      expect(isThenable(oldStop.returned)).toBe(true)
      await drainMicrotasks()
      expect(oldStop.isSettled()).toBe(false)
      expect(oldServer.closeCalls).toBe(1)

      oldCallback()
      expectStopResult(await waitForStopCompletion(oldStop), { ok: true, status: 'stopped' })
      const logCountAfterFirstSuccess = harness.consoleCalls.length

      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(2)
      const newServer = onlyServer(harness, 1)

      oldCallback()
      await drainMicrotasks()
      expect(oldStop.settlementCount()).toBe(1)
      expect(harness.consoleCalls).toHaveLength(logCountAfterFirstSuccess)

      const newStop = observeStop(harness.api)
      observations.push(newStop)
      expect(newStop.returned).not.toBe(oldStop.returned)
      expect(newServer.closeCalls).toBe(1)
      await drainMicrotasks()
      expect(newStop.isSettled()).toBe(false)
      expect(newServer.closeCallbacks[0]?.invocationCount).toBe(0)

      harness.completeClose(newServer, { kind: 'success' })
      expectStopResult(await waitForStopCompletion(newStop), { ok: true, status: 'stopped' })
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })

  it('keeps an explicit retry pending when an old error callback later reports success', async () => {
    const harness = createApiHarness()
    const observations: StopObservation[] = []
    try {
      harness.api.startHttpServer()
      const server = onlyServer(harness)
      const failedStop = observeStop(harness.api)
      observations.push(failedStop)
      const oldCallback = onlyCloseCallback(server)
      await drainMicrotasks()
      expect(failedStop.isSettled()).toBe(false)

      oldCallback(new Error('opaque callback failure'))
      expectStopResult(await waitForStopCompletion(failedStop), { ok: false, code: 'API_SERVER_CLOSE_FAILED' })
      expect(server.closeCalls).toBe(1)

      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(1)

      const retry = observeStop(harness.api)
      observations.push(retry)
      const retryCallback = onlyCloseCallback(server, 1)
      expect(retry.returned).not.toBe(failedStop.returned)
      expect(server.closeCalls).toBe(2)
      await drainMicrotasks()
      expect(retry.isSettled()).toBe(false)
      const logCountBeforeStaleSuccess = harness.consoleCalls.length

      oldCallback()
      await drainMicrotasks()
      expect(failedStop.settlementCount()).toBe(1)
      expect(retry.isSettled()).toBe(false)
      expect(server.closeCalls).toBe(2)
      expect(harness.servers).toHaveLength(1)
      expect(harness.consoleCalls).toHaveLength(logCountBeforeStaleSuccess)
      harness.api.startHttpServer()
      expect(harness.servers).toHaveLength(1)

      const duringRetry = observeStop(harness.api)
      observations.push(duringRetry)
      expect(duringRetry.returned).toBe(retry.returned)
      await drainMicrotasks()
      expect(duringRetry.isSettled()).toBe(false)

      retryCallback()
      expectStopResult(await waitForStopCompletion(retry), { ok: true, status: 'stopped' })
      expectStopResult(await waitForStopCompletion(duringRetry), { ok: true, status: 'stopped' })

      const idle = observeStop(harness.api)
      observations.push(idle)
      expectStopResult(await waitForStopCompletion(idle), { ok: true, status: 'idle' })
    } finally {
      await releaseAndDrain(harness, observations)
    }
  })
})
