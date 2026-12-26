'use strict'

const { spawn } = require('node:child_process')
const { createHash, X509Certificate } = require('node:crypto')
const { existsSync, mkdtempSync, realpathSync } = require('node:fs')
const https = require('node:https')
const { connect: connectTcp } = require('node:net')
const { networkInterfaces, tmpdir } = require('node:os')
const path = require('node:path')
const tls = require('node:tls')
const { preflight } = require('../lan-stability/run.cjs')

const application = path.resolve(__dirname, '../../../../..', 'green-resources-manager')
const address = process.env.MYHUB_LAN_STABILITY_ADDRESS ?? process.env.MYHUB_S00_LAN_ADDRESS
const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
const waitMs = 5_000
const phases = new Set([
  'RUNTIME', 'ISOLATION', 'INTERFACE', 'CHILD_START', 'LISTENER_START', 'CERTIFICATE',
  'BEFORE_PAIR', 'PAIR', 'REPLAY', 'SYNTHETIC_LIST', 'PINNED_SOCKET', 'STOP',
  'PORT_REFUSAL', 'RESTART', 'TOKEN_REVOKED', 'FINAL_STOP', 'CHILD_EXIT', 'CLEANUP',
])
const networkCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'PIN_MISMATCH', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_HANDSHAKE_TIMEOUT',
])

class Failure extends Error {
  constructor(side, phase, code = 'CHECK_FAILED') {
    super(code)
    this.side = side
    this.phase = phase
    this.code = code
  }
}
const check = (condition, side, phase, code) => {
  if (!condition) throw new Failure(side, phase, code)
}
function emit(record) {
  process.stdout.write(JSON.stringify(record) + '\n')
}

function isolatedEnv(root) {
  const env = {}
  for (const key of ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'ComSpec']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return {
    ...env,
    TEMP: root, TMP: root, TMPDIR: root,
    MYHUB_LAN_STABILITY_ADDRESS: address,
    MYHUB_LAN_STABILITY: process.env.MYHUB_LAN_STABILITY,
  }
}

function verifyInterface(factory, side) {
  const matches = Object.entries(networkInterfaces()).filter(([, entries]) =>
    entries.some(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address),
  )
  const status = factory({ readLibrary: () => null }).status()
  const first = status.interfaces[0]
  check(status.ok && !status.enabled && matches.length === 1 &&
    first?.address === address && first.name === matches[0][0], side, 'INTERFACE', 'FIRST_INTERFACE_MISMATCH')
}

function hostFactory() {
  return require(path.join(application, 'electron/lan/lan-server.js')).createLanMobileHost
}

function proof(env, side) {
  check(env.MYHUB_LAN_STABILITY === '1' && preflight(env), side, 'ISOLATION', 'OFFLINE_HOST_ONLY_REQUIRED')
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function bounded(action, side, phase, timeout = waitMs) {
  let timer
  try {
    return await Promise.race([
      action,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Failure(side, phase, 'TIMEOUT')), timeout)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function startListener(host) {
  const original = https.createServer
  let certificate
  https.createServer = function (options, listener) {
    if (typeof options.cert === 'string' || Buffer.isBuffer(options.cert)) {
      certificate = new X509Certificate(options.cert).toString()
    }
    return original.call(this, options, listener)
  }
  let opening
  try {
    opening = host.start({ address })
  } finally {
    https.createServer = original
  }
  const state = await opening
  const active = host.status()
  check(state.ok && active.ok && state.enabled && active.enabled && certificate &&
    state.connectedDevices === 0 && active.code === state.code && active.url === state.url &&
    /^\d{6}$/.test(state.code), 'SERVER', 'LISTENER_START', 'PRODUCT_LISTENER_FAILED')
  return { certificate, url: state.url, fingerprint: state.fingerprint, pairingCode: state.code }
}

async function worker() {
  check(process.argv.length === 3 && process.send && process.env.ELECTRON_RUN_AS_NODE === '1' &&
    process.versions.electron === '45.3.3', 'SERVER', 'RUNTIME', 'ELECTRON_45_3_3_REQUIRED')
  proof(process.env, 'SERVER')
  const createLanMobileHost = hostFactory()
  verifyInterface(createLanMobileHost, 'SERVER')
  const host = createLanMobileHost({
    readLibrary: () => ({ items: [{ name: canary, type: 'audio' }], total: 1, page: 1, pageSize: 24 }),
  })
  let busy = false
  let starts = 0
  const reply = (id, value, after) => process.send({ id, ...value }, after)
  process.on('disconnect', () => { void host.stop() })
  process.on('message', async message => {
    if (busy || !Number.isSafeInteger(message?.id)) return
    busy = true
    const { id } = message
    try {
      switch (message.action) {
        case 'start':
          check(starts++ < 2 && !host.status().enabled, 'SERVER', 'LISTENER_START')
          proof(process.env, 'SERVER')
          verifyInterface(createLanMobileHost, 'SERVER')
          reply(id, { ok: true, listener: await startListener(host) })
          break
        case 'paired':
          {
            const state = host.status()
            check(state.ok && state.enabled && state.connectedDevices === 1 && state.code === undefined,
              'SERVER', 'PAIR', 'SESSION_STATUS_MISMATCH')
            reply(id, { ok: true })
          }
          break
        case 'stop':
          {
            const stopping = host.stop()
            check(!host.status().enabled, 'SERVER', 'STOP', 'LISTENER_STILL_ENABLED')
            const stopped = await stopping
            check(stopped.ok && !stopped.enabled && stopped.url === undefined &&
              stopped.code === undefined && !host.status().enabled && host.renewCode().error === 'LAN_DISABLED',
            'SERVER', 'STOP', 'STOP_OR_CODE_REVOCATION_FAILED')
            reply(id, { ok: true })
          }
          break
        case 'exit':
          await host.stop()
          reply(id, { ok: true }, () => process.disconnect())
          break
        default:
          throw new Failure('SERVER', 'RUNTIME', 'INVALID_WORKER_ACTION')
      }
    } catch (error) {
      const phase = error instanceof Failure && phases.has(error.phase) ? error.phase : 'RUNTIME'
      const code = error instanceof Failure ? error.code : 'WORKER_EXCEPTION'
      reply(id, { ok: false, phase, code })
    } finally {
      busy = false
    }
  })
  process.send({ ready: true, electron: process.versions.electron, node: process.versions.node })
}

function connectWorker(electron, env, root) {
  const child = spawn(electron, [__filename, '--worker'], {
    cwd: root, env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  })
  let pending
  let sequence = 0
  let settleReady
  let rejectReady
  const ready = new Promise((resolve, reject) => { settleReady = resolve; rejectReady = reject })
  const exit = new Promise(resolve => {
    child.once('close', (code, signal) => {
      const failure = new Failure('SERVER', 'CHILD_EXIT', 'UNEXPECTED_EXIT')
      rejectReady(failure)
      pending?.reject(failure)
      resolve({ code, signal })
    })
  })
  child.once('error', () => {
    const error = new Failure('SERVER', 'CHILD_START', 'SPAWN_FAILED')
    rejectReady(error)
    pending?.reject(error)
  })
  child.on('message', message => {
    if (message?.ready) settleReady(message)
    if (pending && message?.id === pending.id) {
      if (message.ok === true) pending.resolve(message)
      else pending.reject(new Failure('SERVER', phases.has(message.phase) ? message.phase : 'RUNTIME',
        typeof message.code === 'string' && /^[A-Z0-9_]+$/.test(message.code) ? message.code : 'WORKER_EXCEPTION'))
    }
    if (message?.bootError) {
      rejectReady(new Failure('SERVER', phases.has(message.phase) ? message.phase : 'RUNTIME',
        typeof message.code === 'string' && /^[A-Z0-9_]+$/.test(message.code) ? message.code : 'WORKER_EXCEPTION'))
    }
  })
  async function command(action, phase, timeout) {
    try {
      check(child.connected && !pending, 'SERVER', phase, 'IPC_UNAVAILABLE')
      return await bounded(new Promise((resolve, reject) => {
        pending = { id: ++sequence, resolve, reject }
        child.send({ id: sequence, action }, error => {
          if (error) reject(new Failure('SERVER', phase, 'IPC_SEND_FAILED'))
        })
      }), 'SERVER', phase, timeout)
    } finally {
      pending = undefined
    }
  }
  return { child, ready, exit, command }
}

function trustedOptions(raw, phase) {
  let target
  let certificate
  try {
    target = new URL(raw.url)
    certificate = new X509Certificate(raw.certificate)
  } catch {
    throw new Failure('CLIENT', phase, 'INVALID_TLS_WITNESS')
  }
  const pin = /^#sha256=([0-9a-f]{64})$/.exec(target.hash)?.[1]
  check(target.protocol === 'https:' && target.hostname === address &&
    Number.isInteger(Number(target.port)) && Number(target.port) > 0 && Number(target.port) <= 65_535 &&
    !target.username && !target.password && target.pathname === '/' && !target.search &&
    pin && pin === raw.fingerprint && pin === sha256(certificate.raw) &&
    certificate.checkIP(address) === address && certificate.subject === certificate.issuer &&
    certificate.verify(certificate.publicKey), 'CLIENT', phase, 'CERTIFICATE_SAN_OR_PIN_MISMATCH')
  return {
    host: address, port: Number(target.port), ca: certificate.toString(),
    rejectUnauthorized: true,
    checkServerIdentity(host, peer) {
      const error = tls.checkServerIdentity(host, peer)
      if (error) return error
      if (!peer.raw || sha256(peer.raw) !== pin) {
        return Object.assign(new Error('Pinned peer mismatch'), { code: 'PIN_MISMATCH' })
      }
    },
    pin,
  }
}

function request(options, phase, route, { token, code } = {}) {
  return new Promise((resolve, reject) => {
    const body = code === undefined ? undefined : JSON.stringify({ code })
    const headers = { Connection: 'close' }
    if (token) headers.Authorization = 'Bearer ' + token
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(body)
    }
    const failure = error => reject(new Failure('CLIENT', phase,
      networkCodes.has(error?.code) ? error.code : 'TLS_OR_HTTP_FAILED'))
    const outgoing = https.request({
      ...options, path: route, method: body === undefined ? 'GET' : 'POST',
      agent: false, headers,
    }, incoming => {
      const chunks = []
      let size = 0
      incoming.on('data', chunk => {
        size += chunk.length
        if (size > 65_536) incoming.destroy()
        else chunks.push(chunk)
      })
      incoming.on('aborted', () => failure())
      incoming.on('error', failure)
      incoming.on('end', () => {
        try {
          resolve({ status: incoming.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
        } catch {
          reject(new Failure('CLIENT', phase, 'INVALID_HTTP_BODY'))
        }
      })
    })
    const timer = setTimeout(() => {
      outgoing.destroy(Object.assign(new Error('Bounded request'), { code: 'ETIMEDOUT' }))
    }, waitMs)
    outgoing.once('close', () => clearTimeout(timer))
    outgoing.once('error', failure)
    outgoing.end(body)
  })
}

function openPinnedSocket(options) {
  const socket = tls.connect(options)
  const closed = new Promise(resolve => socket.once('close', resolve))
  const ready = new Promise((resolve, reject) => {
    socket.once('secureConnect', () => {
      if (socket.authorized) resolve()
      else reject(new Failure('CLIENT', 'PINNED_SOCKET', 'PEER_NOT_AUTHORIZED'))
    })
    socket.on('error', error => reject(new Failure('CLIENT', 'PINNED_SOCKET',
      networkCodes.has(error.code) ? error.code : 'TLS_HANDSHAKE_FAILED')))
  })
  return { socket, ready, closed }
}

function refused({ host, port }) {
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host, port })
    socket.setTimeout(waitMs, () => {
      socket.destroy()
      reject(new Failure('CLIENT', 'PORT_REFUSAL', 'TIMEOUT'))
    })
    socket.once('connect', () => {
      socket.destroy()
      reject(new Failure('CLIENT', 'PORT_REFUSAL', 'LISTENER_STILL_OPEN'))
    })
    socket.once('error', error => {
      if (error.code === 'ECONNREFUSED') resolve()
      else reject(new Failure('CLIENT', 'PORT_REFUSAL', 'UNEXPECTED_SOCKET_RESULT'))
    })
  })
}

async function parent() {
  check(process.argv.length === 2 && process.platform === 'win32' &&
    process.versions.node === '24.24.0' && !process.versions.electron,
  'CLIENT', 'RUNTIME', 'WINDOWS_NODE_24_24_0_REQUIRED')
  check(!['NODE_OPTIONS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS',
    'NODE_USE_SYSTEM_CA', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'SSLKEYLOGFILE'].some(key => process.env[key]),
  'CLIENT', 'RUNTIME', 'UNSAFE_TLS_OR_DIAGNOSTIC_ENV')
  check(process.env.MYHUB_LAN_STABILITY === '1' && !!address,
    'CLIENT', 'ISOLATION', 'OFFLINE_HOST_ONLY_REQUIRED')
  const electron = path.join(application, 'node_modules/electron/dist/electron.exe')
  check(existsSync(electron), 'SERVER', 'RUNTIME', 'LOCAL_ELECTRON_REQUIRED')
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'myhub-s00-lan-cross-'))
  const env = isolatedEnv(root)
  proof(env, 'CLIENT')
  verifyInterface(hostFactory(), 'CLIENT')
  const worker = connectWorker(electron, env, root)
  let persistent
  let failure
  try {
    const version = await bounded(worker.ready, 'SERVER', 'CHILD_START', 25_000)
    emit({ side: 'SERVER', phase: 'RUNTIME', electron: version.electron, node: version.node })
    emit({ side: 'CLIENT', phase: 'RUNTIME', node: process.versions.node })
    const first = (await worker.command('start', 'LISTENER_START', 25_000)).listener
    proof(env, 'CLIENT')
    const options = trustedOptions(first, 'CERTIFICATE')
    emit({ side: 'CLIENT', phase: 'CERTIFICATE', status: 'PASSED' })
    const unauthorized = await request(options, 'BEFORE_PAIR', '/api/library')
    check(unauthorized.status === 401, 'CLIENT', 'BEFORE_PAIR', 'UNAUTHORIZED_LIST_GRANTED')
    const pairing = await request(options, 'PAIR', '/api/pair', { code: first.pairingCode })
    const token = pairing.body?.token
    check(pairing.status === 200 && typeof token === 'string' && token.length > 0,
      'CLIENT', 'PAIR', 'PAIRING_FAILED')
    await worker.command('paired', 'PAIR')
    const replay = await request(options, 'REPLAY', '/api/pair', { code: first.pairingCode })
    check(replay.status === 409, 'CLIENT', 'REPLAY', 'PAIRING_CODE_REUSED')
    const library = await request(options, 'SYNTHETIC_LIST', '/api/library', { token })
    check(library.status === 200 && library.body?.total === 1 &&
      library.body.items?.length === 1 && library.body.items[0].name === canary,
    'CLIENT', 'SYNTHETIC_LIST', 'FIXTURE_MISMATCH')
    emit({ side: 'CLIENT', phase: 'SYNTHETIC_LIST', status: 'PASSED', items: 1 })
    persistent = openPinnedSocket(options)
    await bounded(persistent.ready, 'CLIENT', 'PINNED_SOCKET')
    check(!persistent.socket.destroyed, 'CLIENT', 'PINNED_SOCKET', 'SOCKET_CLOSED_BEFORE_STOP')
    const stopping = worker.command('stop', 'STOP')
    await Promise.all([stopping, bounded(persistent.closed, 'CLIENT', 'STOP')])
    await refused(options)
    emit({ side: 'SERVER', phase: 'STOP', status: 'PASSED' })
    const second = (await worker.command('start', 'RESTART', 25_000)).listener
    proof(env, 'CLIENT')
    const restarted = trustedOptions(second, 'RESTART')
    check(restarted.pin !== options.pin, 'CLIENT', 'RESTART', 'CERTIFICATE_REUSED')
    const revoked = await request(restarted, 'TOKEN_REVOKED', '/api/library', { token })
    check(revoked.status === 401, 'CLIENT', 'TOKEN_REVOKED', 'TOKEN_SURVIVED_STOP')
    await worker.command('stop', 'FINAL_STOP')
    await refused(restarted)
    emit({ side: 'CLIENT', phase: 'TOKEN_REVOKED', status: 'PASSED' })
  } catch (error) {
    failure = error
  } finally {
    persistent?.socket.destroy()
    try {
      await worker.command('exit', 'CLEANUP')
      const result = await bounded(worker.exit, 'SERVER', 'CHILD_EXIT')
      check(result.code === 0 && !result.signal, 'SERVER', 'CHILD_EXIT', 'NONZERO_WORKER_EXIT')
    } catch (error) {
      if (worker.child.connected) worker.child.disconnect()
      worker.child.unref()
      if (failure) emit({ side: 'SERVER', phase: 'CLEANUP', status: 'FAILED' })
      else failure = error
    }
  }
  if (failure) throw failure
  emit({ status: 'PASSED', pairing: 1, authenticatedItems: 1, listenersStopped: 2 })
}

if (require.main === module) {
  if (process.argv[2] === '--worker') {
    worker().catch(error => {
      const report = { bootError: true, phase: error instanceof Failure ? error.phase : 'RUNTIME',
        code: error instanceof Failure ? error.code : 'WORKER_EXCEPTION' }
      process.exitCode = 1
      if (process.send) process.send(report, () => process.disconnect())
    })
  } else {
    parent().catch(error => {
      const controlled = error instanceof Failure
      emit({ status: 'FAILED', side: controlled ? error.side : 'CLIENT',
        phase: controlled ? error.phase : 'RUNTIME', code: controlled ? error.code : 'PROBE_EXCEPTION' })
      process.exitCode = 1
    })
  }
}
