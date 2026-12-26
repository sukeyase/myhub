import asyncHooks from 'node:async_hooks'
import fs from 'node:fs'
import https from 'node:https'
import Module from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import { isMainThread } from 'node:worker_threads'
import runner from './run.cjs'

const env = process.env
const address = env.MYHUB_LAN_STABILITY_ADDRESS
const runDirectory = env.MYHUB_LAN_STABILITY_RUN
const marker = ['PRIVATE', 'CANARY', '7429'].join('_')
if (env.MYHUB_LAN_STABILITY !== '1' || isMainThread || !runDirectory ||
    !path.basename(runDirectory).startsWith(marker + '-') || !runner.preflight(env)) {
  throw new Error('BLOCKED: isolated LAN probe worker required')
}

const owned = fs.realpathSync(runDirectory)
if (fs.realpathSync(os.tmpdir()) !== owned) throw new Error('BLOCKED: owned temporary directory required')
const output = path.join(owned, 'observations.jsonl')
const interfaceList = os.networkInterfaces
const selected = Object.entries(interfaceList()).flatMap(([name, entries]) =>
  (entries ?? []).filter(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address)
    .map(entry => ({ name, entry })),
)
if (selected.length !== 1) throw new Error('BLOCKED: expected exactly one eligible adapter')

const counters = {
  dbOpened: 0, dbCloseCalls: 0, dbClosed: 0, dbUnclosed: 0,
  abortCalls: 0, abortTransitions: 0,
  serversListening: 0, serversClosed: 0, bootstrapWithTrust: 0,
  timerCreated: 0, nativeAsyncCreated: 0, nativeBindingsLoaded: 0,
  monitorExceptions: 0, guardsDenied: 0,
}
let testNumber = 0
let capture = false
const listeners = new Set()
const certificates = new Map()
const pendingCertificates = new WeakMap()
const nativeAsyncTypes = new Set([
  'TCPWRAP', 'TCPCONNECTWRAP', 'TCPSERVERWRAP', 'TLSWRAP', 'SHUTDOWNWRAP',
  'FSREQCALLBACK', 'FSREQPROMISE', 'FILEHANDLE', 'FILEHANDLECLOSEREQ', 'PIPEWRAP',
])
const liveTimers = new Map()
const liveNativeAsync = new Map()
const hook = asyncHooks.createHook({
  init(id, type, _trigger, resource) {
    if (!capture) return
    if (type === 'Timeout' || type === 'Immediate') {
      counters.timerCreated++
      liveTimers.set(id, new WeakRef(resource))
    } else if (nativeAsyncTypes.has(type)) {
      counters.nativeAsyncCreated++
      liveNativeAsync.set(id, type)
    }
  },
  destroy(id) {
    liveTimers.delete(id)
    liveNativeAsync.delete(id)
  },
}).enable()

function snapshot(phase, guard) {
  const nativeAsync = {}
  for (const type of liveNativeAsync.values()) nativeAsync[type] = (nativeAsync[type] ?? 0) + 1
  let timersReferenced = 0
  let timersUnreferenced = 0
  for (const reference of liveTimers.values()) {
    const timer = reference.deref()
    if (timer?.hasRef?.()) timersReferenced++
    else if (timer) timersUnreferenced++
  }
  fs.appendFileSync(output, JSON.stringify({
    phase, guard, testNumber, ...counters,
    residualListeners: [...listeners].filter(server => server.listening).length,
    timersObservedLive: liveTimers.size, timersReferenced, timersUnreferenced,
    nativeAsync,
  }) + '\n')
}

function deny(kind) {
  counters.guardsDenied++
  snapshot('guard-denied', kind)
  throw new Error(kind)
}

// Keep the suite's first-interface selection deterministic without changing the OS or product code.
os.networkInterfaces = () => {
  const { name, entry } = selected[0]
  const current = (interfaceList()[name] ?? []).filter(candidate =>
    !candidate.internal && candidate.family === 'IPv4' && candidate.address === address &&
    candidate.netmask === entry.netmask,
  )
  return current.length === 1 ? { [name]: current } : {}
}

const createServer = https.createServer
https.createServer = function (options, listener) {
  const server = Reflect.apply(createServer, this, arguments)
  const cert = options?.cert
  if (typeof cert === 'string' || Buffer.isBuffer(cert)) pendingCertificates.set(server, cert)
  return server
}

const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (options) {
  if (!options || options.host !== address || options.port !== 0 || !pendingCertificates.has(this) ||
      !Object.values(os.networkInterfaces()).some(entries => entries.length === 1)) {
    return deny('PROBE_BIND_OUTSIDE_APPROVED_INTERFACE')
  }
  this.prependOnceListener('listening', () => {
    const port = this.address().port
    counters.serversListening++
    listeners.add(this)
    certificates.set(port, pendingCertificates.get(this))
    this.once('close', () => {
      counters.serversClosed++
      listeners.delete(this)
      certificates.delete(port)
    })
  })
  return Reflect.apply(listen, this, arguments)
}

const connectTls = tls.connect
tls.connect = function (options) {
  if (!options || options.host !== address) return deny('PROBE_TLS_OUTSIDE_APPROVED_INTERFACE')
  if (options.rejectUnauthorized !== false) return Reflect.apply(connectTls, this, arguments)
  // The old file probes the certificate before checking its pin. Seed trust
  // from this exact in-process listener so the probe also verifies TLS.
  const certificate = certificates.get(Number(options.port))
  if (!certificate) return deny('PROBE_TLS_TRUST_UNAVAILABLE')
  counters.bootstrapWithTrust++
  const args = Array.from(arguments)
  args[0] = { ...options, ca: certificate, rejectUnauthorized: true }
  return Reflect.apply(connectTls, this, args)
}

const requestHttps = https.request
https.request = function (target) {
  if (!(target instanceof URL) || target.protocol !== 'https:' || target.hostname !== address) {
    return deny('PROBE_HTTPS_OUTSIDE_APPROVED_INTERFACE')
  }
  return Reflect.apply(requestHttps, this, arguments)
}
Module.syncBuiltinESMExports()

const abort = AbortController.prototype.abort
AbortController.prototype.abort = function () {
  const lan = (new Error().stack ?? '').includes('lan-server.js')
  if (lan) counters.abortCalls++
  const before = this.signal.aborted
  try {
    return Reflect.apply(abort, this, arguments)
  } finally {
    if (lan && !before && this.signal.aborted) counters.abortTransitions++
  }
}

function allowDatabase(filename) {
  if (filename === ':memory:') return true
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) return false
  const local = path.relative(owned, path.resolve(filename))
  if (!local || local === '..' || local.startsWith('..' + path.sep) || path.isAbsolute(local)) return false

  // Reject junctions, symlinks and non-directory ancestors under the owned root.
  const components = local.split(path.sep)
  let next = owned
  for (const [index, part] of components.entries()) {
    next = path.join(next, part)
    const info = fs.lstatSync(next, { throwIfNoEntry: false })
    const leaf = index === components.length - 1
    if (!info && leaf) return true
    if (!info || info.isSymbolicLink() || (leaf ? !info.isFile() : !info.isDirectory())) return false
  }
  return true
}

const load = Module._load
const databaseWrappers = new WeakMap()
function wrapDatabase(opened) {
  counters.dbOpened++
  counters.dbUnclosed++
  const close = opened.close
  Object.defineProperty(opened, 'close', {
    configurable: true,
    value: function () {
      counters.dbCloseCalls++
      const before = this.open
      try {
        return Reflect.apply(close, this, arguments)
      } finally {
        if (before && !this.open) {
          counters.dbClosed++
          counters.dbUnclosed--
        }
      }
    },
  })
  return opened
}

Module._load = function (id) {
  if (id !== 'better-sqlite3') return Reflect.apply(load, this, arguments)
  const database = Reflect.apply(load, this, arguments)
  if (databaseWrappers.has(database)) return databaseWrappers.get(database)
  const wrapper = new Proxy(database, {
    apply(target, receiver, args) {
      if (!allowDatabase(args[0])) return deny('PROBE_DATABASE_OUTSIDE_OWNED_ROOT')
      return wrapDatabase(Reflect.apply(target, receiver, args))
    },
    construct(target, args, newTarget) {
      if (!allowDatabase(args[0])) return deny('PROBE_DATABASE_OUTSIDE_OWNED_ROOT')
      return wrapDatabase(Reflect.construct(target, args, newTarget))
    },
  })
  databaseWrappers.set(database, wrapper)
  return wrapper
}

const dlopen = process.dlopen
process.dlopen = function () {
  const result = Reflect.apply(dlopen, this, arguments)
  counters.nativeBindingsLoaded++
  return result
}

process.on('uncaughtExceptionMonitor', () => {
  counters.monitorExceptions++
  snapshot('uncaught-monitor')
})
snapshot('worker-ready')

beforeEach(() => {
  testNumber++
  snapshot('test-start')
  capture = true
})
afterEach(() => {
  capture = false
  snapshot('test-end')
})
afterAll(async () => {
  capture = false
  snapshot('suite-end')
  // One event-loop turn lets queued close/destroy instrumentation report.
  await new Promise(resolve => setImmediate(resolve))
  snapshot('final')
  hook.disable()
})
