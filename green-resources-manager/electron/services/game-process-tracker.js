'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { TextDecoder } = require('node:util')

const PROTOCOL_VERSION = 1
const MAX_FRAME_BYTES = 256 * 1024
const MAX_BUFFER_BYTES = MAX_FRAME_BYTES + 4
const HELPER_RELATIVE_PATH = path.join('game-process-tracker', 'GrmGameProcessTracker.exe')
const HELLO_TIMEOUT_MS = 2000
const OP_TIMEOUT_MS = Object.freeze({
  init: 3000,
  cancelDiscovery: 1000,
  list: 2000,
  prepareBind: 1000,
  commitBind: 1000,
  abortBind: 1000,
  sample: 1000,
  terminate: 3000,
  minimize: 1000,
  release: 1000
})

const HELPER_ERROR_CODES = new Set([
  'INVALID_ARGUMENT',
  'BAD_PROTOCOL',
  'BAD_TOKEN',
  'BAD_REQUEST_ID',
  'UNKNOWN_OPERATION',
  'INIT_ALREADY_USED',
  'WORKING_DIRECTORY_UNAVAILABLE',
  'COMMAND_LINE_TOO_LONG',
  'JOB_CREATE_FAILED',
  'JOB_ATTRIBUTES_UNAVAILABLE',
  'PROCESS_CREATE_FAILED',
  'JOB_UNAVAILABLE',
  'JOB_SNAPSHOT_FAILED',
  'JOB_LIST_TRUNCATED',
  'UNREADABLE_JOB_MEMBER',
  'SNAPSHOT_RATE_LIMITED',
  'CANDIDATE_STALE',
  'CANDIDATE_EXITED',
  'BINDING_BUSY',
  'BINDING_STALE',
  'BINDING_CHANGED',
  'BINDING_COMMITTED',
  'EXIT_MONITOR_UNAVAILABLE',
  'PROCESS_STATE_UNKNOWN',
  'TERMINATION_NOT_OWNED',
  'TERMINATION_FAILED',
  'TERMINATION_UNCONFIRMED',
  'MINIMIZE_NOT_OWNED',
  'INTERNAL_ERROR'
])

const CAPABILITIES = Object.freeze([
  'job-start',
  'candidate-snapshot',
  'monotonic-sample',
  'cancel-discovery'
])

class TrackerProtocolError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'TrackerProtocolError'
    this.code = code
  }
}

function exactKeys(value, keys) {
  if (!isPlainRecord(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}

function isBoundedString(value, max = 32760, allowEmpty = false) {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value.length > 0) && !value.includes('\0')
}

function isInt(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= min && value <= max
}

function assertSafeHelperPath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
  }
  let linkInfo
  let fileInfo
  try {
    linkInfo = fs.lstatSync(filePath)
    fileInfo = fs.statSync(filePath)
    fs.accessSync(filePath, fs.constants.R_OK)
  } catch (_) {
    throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
  }
  if (linkInfo.isSymbolicLink() || !fileInfo.isFile()) {
    throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
  }
  return filePath
}

function resolveHelperPath(options = {}) {
  const platform = options.platform || process.platform
  if (platform !== 'win32') throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')

  const isPackaged = options.isPackaged === true
  const base = isPackaged ? options.resourcesPath : options.appRoot
  if (!isBoundedString(base, 32760) || !path.isAbsolute(base)) {
    throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
  }
  const relative = isPackaged
    ? HELPER_RELATIVE_PATH
    : path.join('build', HELPER_RELATIVE_PATH)
  const filePath = path.resolve(base, relative)
  if (path.dirname(filePath) !== path.resolve(base, path.dirname(relative))) {
    throw new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE')
  }
  return assertSafeHelperPath(filePath)
}

function encodeFrame(value) {
  const json = Buffer.from(JSON.stringify(value), 'utf8')
  if (json.length < 1 || json.length > MAX_FRAME_BYTES) {
    throw new TrackerProtocolError('PROTOCOL_FRAME_TOO_LARGE')
  }
  const frame = Buffer.allocUnsafe(json.length + 4)
  frame.writeUInt32LE(json.length, 0)
  json.copy(frame, 4)
  return frame
}

class FrameDecoder {
  constructor(onFrame, onError) {
    this.onFrame = onFrame
    this.onError = onError
    this.pending = Buffer.alloc(0)
    this.textDecoder = new TextDecoder('utf-8', { fatal: true })
    this.closed = false
  }

  push(chunk) {
    if (this.closed) return
    if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk)
    if (chunk.length > MAX_BUFFER_BYTES * 4 || this.pending.length + chunk.length > MAX_BUFFER_BYTES * 4) {
      this.fail(new TrackerProtocolError('PROTOCOL_BUFFER_LIMIT'))
      return
    }
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    try {
      let offset = 0
      while (this.pending.length - offset >= 4) {
        const length = this.pending.readUInt32LE(offset)
        if (length < 1 || length > MAX_FRAME_BYTES) throw new TrackerProtocolError('PROTOCOL_BAD_FRAME_LENGTH')
        if (this.pending.length - offset < length + 4) break
        const jsonBytes = this.pending.subarray(offset + 4, offset + 4 + length)
        const jsonText = this.textDecoder.decode(jsonBytes)
        let frame
        try { frame = JSON.parse(jsonText) } catch (_) {
          throw new TrackerProtocolError('PROTOCOL_BAD_JSON')
        }
        this.onFrame(frame)
        if (this.closed) return
        offset += length + 4
      }
      if (offset > 0) this.pending = this.pending.subarray(offset)
      if (this.pending.length > MAX_BUFFER_BYTES) throw new TrackerProtocolError('PROTOCOL_BUFFER_LIMIT')
    } catch (error) {
      this.fail(error instanceof TrackerProtocolError ? error : new TrackerProtocolError('PROTOCOL_DECODE_FAILED'))
    }
  }

  fail(error) {
    if (this.closed) return
    this.close()
    this.onError(error)
  }

  close() {
    this.closed = true
    this.pending = Buffer.alloc(0)
  }
}

class GameProcessTracker extends EventEmitter {
  constructor(child) {
    super()
    this.child = child
    this.token = null
    this.handshakeState = 'greeting'
    this.handshakeDone = false
    this.closed = false
    this.released = false
    this.nextRequestId = 0
    this.pending = new Map()
    this.serialTail = Promise.resolve()
    this.lastEventSequence = 0
    this.stderrBytes = 0
    this.decoder = new FrameDecoder(frame => this._onFrame(frame), error => this._fail(error))
    this._handshakePromise = null
    this._resolveHandshake = null
    this._rejectHandshake = null

    child.stdout.on('data', chunk => this.decoder.push(chunk))
    child.stderr.on('data', chunk => this._consumeStderr(chunk))
    child.once('error', error => this._fail(new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE', error.message)))
    child.once('close', (code, signal) => {
      const error = new TrackerProtocolError('HELPER_DISCONNECTED')
      this._fail(error)
      this.emit('close', { code, signal })
    })
  }

  handshake() {
    if (this._handshakePromise) return this._handshakePromise
    this._handshakePromise = new Promise((resolve, reject) => {
      this._resolveHandshake = resolve
      this._rejectHandshake = reject
      this._handshakeTimer = setTimeout(() => {
        this._fail(new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE', 'helper handshake timed out'))
      }, HELLO_TIMEOUT_MS)
      this._handshakeTimer.unref?.()
    })
    return this._handshakePromise
  }

  _onFrame(frame) {
    if (!this.handshakeDone) {
      if (this.handshakeState === 'greeting') {
        if (!exactKeys(frame, ['v', 'op', 'capabilities']) || frame.v !== PROTOCOL_VERSION ||
            frame.op !== 'hello' || !sameStringArray(frame.capabilities, CAPABILITIES)) {
          this._fail(new TrackerProtocolError('PROTOCOL_BAD_GREETING'))
          return
        }
        this.token = randomBytes(32).toString('hex')
        this.handshakeState = 'acknowledgement'
        try {
          this.child.stdin.write(encodeFrame({ v: PROTOCOL_VERSION, op: 'hello', token: this.token }), error => {
            if (error) this._fail(new TrackerProtocolError('HELPER_DISCONNECTED'))
          })
        } catch (_) {
          this._fail(new TrackerProtocolError('HELPER_DISCONNECTED'))
        }
        return
      }
      if (this.handshakeState === 'acknowledgement') {
        if (!exactKeys(frame, ['v', 'op', 'token', 'ok', 'capabilities']) || frame.v !== PROTOCOL_VERSION ||
            frame.op !== 'hello' || frame.token !== this.token || frame.ok !== true ||
            !sameStringArray(frame.capabilities, CAPABILITIES)) {
          this._fail(new TrackerProtocolError('PROTOCOL_BAD_HANDSHAKE'))
          return
        }
        this.handshakeDone = true
        this.handshakeState = 'ready'
        clearTimeout(this._handshakeTimer)
        if (this._resolveHandshake) this._resolveHandshake()
        return
      }
    }

    if (!isPlainRecord(frame) || frame.v !== PROTOCOL_VERSION || frame.token !== this.token) {
      this._fail(new TrackerProtocolError('PROTOCOL_BAD_ENVELOPE'))
      return
    }
    if (Object.prototype.hasOwnProperty.call(frame, 'event')) {
      this._acceptEvent(frame)
      return
    }
    this._acceptReply(frame)
  }

  _acceptReply(frame) {
    if (frame.ok === true) {
      if (!exactKeys(frame, ['v', 'token', 'requestId', 'ok', 'value']) || !isBoundedString(frame.requestId, 64)) {
        this._fail(new TrackerProtocolError('PROTOCOL_BAD_REPLY'))
        return
      }
    } else if (frame.ok === false) {
      if (!exactKeys(frame, ['v', 'token', 'requestId', 'ok', 'code']) &&
          !exactKeys(frame, ['v', 'token', 'requestId', 'ok', 'code', 'win32Error'])) {
        this._fail(new TrackerProtocolError('PROTOCOL_BAD_REPLY'))
        return
      }
      if (!isBoundedString(frame.requestId, 64) || !HELPER_ERROR_CODES.has(frame.code) ||
          (frame.win32Error !== undefined && !isInt(frame.win32Error, 1, 65535))) {
        this._fail(new TrackerProtocolError('PROTOCOL_BAD_REPLY'))
        return
      }
    } else {
      this._fail(new TrackerProtocolError('PROTOCOL_BAD_REPLY'))
      return
    }

    const pending = this.pending.get(frame.requestId)
    if (!pending) return
    if (frame.ok === true && !validateResponseValue(pending.op, frame.value)) {
      this._fail(new TrackerProtocolError('PROTOCOL_BAD_RESPONSE_VALUE'))
      return
    }
    this.pending.delete(frame.requestId)
    clearTimeout(pending.timer)
    if (frame.ok === false) {
      const error = new TrackerProtocolError(frame.code)
      if (frame.win32Error !== undefined) error.win32Error = frame.win32Error
      pending.reject(error)
      return
    }
    pending.resolve(frame.value)
  }

  _acceptEvent(frame) {
    if (!exactKeys(frame, ['v', 'token', 'event', 'seq', 'payload']) || !isInt(frame.seq, 1)) {
      this._fail(new TrackerProtocolError('PROTOCOL_BAD_EVENT'))
      return
    }
    if (frame.seq <= this.lastEventSequence) {
      this._fail(new TrackerProtocolError('PROTOCOL_EVENT_SEQUENCE'))
      return
    }
    this.lastEventSequence = frame.seq
    if (!validateEvent(frame.event, frame.payload)) {
      this._fail(new TrackerProtocolError('PROTOCOL_BAD_EVENT_VALUE'))
      return
    }
    this.emit(frame.event, frame.payload)
  }

  _consumeStderr(chunk) {
    this.stderrBytes += chunk.length
    if (this.stderrBytes > 4096) {
      this._fail(new TrackerProtocolError('PROTOCOL_STDERR_LIMIT'))
    }
  }

  _request(op, payload) {
    if (!this.handshakeDone || this.closed) return Promise.reject(new TrackerProtocolError('HELPER_DISCONNECTED'))
    const requestId = (++this.nextRequestId).toString(16).padStart(8, '0') + randomBytes(8).toString('hex')
    const timeoutMs = OP_TIMEOUT_MS[op]
    if (!timeoutMs) return Promise.reject(new TrackerProtocolError('PROTOCOL_UNKNOWN_OPERATION'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new TrackerProtocolError('HELPER_REQUEST_TIMEOUT'))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(requestId, { op, resolve, reject, timer })
      try {
        this.child.stdin.write(encodeFrame({
          v: PROTOCOL_VERSION,
          token: this.token,
          requestId,
          op,
          payload
        }), error => {
          if (error && this.pending.has(requestId)) {
            const pending = this.pending.get(requestId)
            this.pending.delete(requestId)
            clearTimeout(pending.timer)
            pending.reject(new TrackerProtocolError('HELPER_DISCONNECTED'))
          }
        })
      } catch (_) {
        this.pending.delete(requestId)
        clearTimeout(timer)
        reject(new TrackerProtocolError('HELPER_DISCONNECTED'))
      }
    })
  }

  call(op, payload = {}) {
    const validated = validateRequest(op, payload)
    if (!validated) return Promise.reject(new TrackerProtocolError('INVALID_ARGUMENT'))
    const next = this.serialTail.then(() => this._request(op, payload))
    this.serialTail = next.catch(() => undefined)
    return next
  }

  init(payload) { return this.call('init', payload) }
  cancelDiscovery() { return this.call('cancelDiscovery', {}) }
  listCandidates() { return this.call('list', {}) }
  prepareBind(candidateKey) { return this.call('prepareBind', { candidateKey }) }
  commitBind(bindNonce) { return this.call('commitBind', { bindNonce }) }
  abortBind(bindNonce) { return this.call('abortBind', { bindNonce }) }
  sample(bindNonce) { return this.call('sample', { bindNonce }) }
  terminate(bindNonce) { return this.call('terminate', { bindNonce }) }
  minimize(bindNonce) { return this.call('minimize', { bindNonce }) }

  async release() {
    if (this.released) return
    this.released = true
    try { await this.call('release', {}) } catch (_) {}
    try { this.child.stdin.end() } catch (_) {}
    await waitForChildClose(this.child, 1000)
    if (this.child.exitCode === null && this.child.signalCode === null) {
      try { this.child.kill() } catch (_) {}
      await waitForChildClose(this.child, 1000)
    }
  }

  _fail(error) {
    if (this.closed) return
    this.closed = true
    clearTimeout(this._handshakeTimer)
    this.decoder.close()
    if (!this.handshakeDone && this._rejectHandshake) this._rejectHandshake(error)
    for (const [requestId, pending] of this.pending) {
      this.pending.delete(requestId)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try { this.child.stdin.destroy() } catch (_) {}
    }
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      try { this.child.kill() } catch (_) {}
    }
    this.emit('protocolError', error)
  }
}

function sameStringArray(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
}

function validateRequest(op, payload) {
  if (!isPlainRecord(payload)) return false
  switch (op) {
    case 'init':
      if (payload.mode === 'observe-only') return exactKeys(payload, ['mode'])
      return exactKeys(payload, ['mode', 'command', 'args', 'cwd', 'expectedImage']) &&
        payload.mode === 'launch-child' && isBoundedString(payload.command) &&
        isBoundedString(payload.cwd) && (payload.expectedImage === null || isBoundedString(payload.expectedImage)) &&
        Array.isArray(payload.args) && payload.args.length <= 64 &&
        payload.args.every(value => isBoundedString(value, 8192, true))
    case 'cancelDiscovery':
    case 'list':
    case 'release':
      return exactKeys(payload, [])
    case 'prepareBind':
      return exactKeys(payload, ['candidateKey']) && /^[0-9a-f]{32}$/.test(payload.candidateKey)
    case 'commitBind':
    case 'abortBind':
    case 'sample':
    case 'terminate':
    case 'minimize':
      return exactKeys(payload, ['bindNonce']) && /^[0-9a-f]{32}$/.test(payload.bindNonce)
    default:
      return false
  }
}

function validateResponseValue(op, value) {
  if (!isPlainRecord(value)) return false
  switch (op) {
    case 'init':
      return exactKeys(value, ['mode']) && ['observe-only'].includes(value.mode) ||
        exactKeys(value, ['mode', 'rootPid', 'rootCreationTime']) &&
        ['job', 'manual'].includes(value.mode) && isInt(value.rootPid, 1, 0x7fffffff) &&
        /^\d{1,20}$/.test(value.rootCreationTime)
    case 'cancelDiscovery': return exactKeys(value, ['cancelled']) && value.cancelled === true
    case 'list':
      return exactKeys(value, ['candidates', 'truncated', 'expiresInMs']) && Array.isArray(value.candidates) &&
        value.candidates.length <= 64 && typeof value.truncated === 'boolean' && value.expiresInMs === 30000 &&
        value.candidates.every(isCandidateProjection)
    case 'prepareBind':
      return exactKeys(value, ['bindNonce', 'identity', 'canTerminate']) && /^[0-9a-f]{32}$/.test(value.bindNonce) &&
        isIdentityProjection(value.identity) && typeof value.canTerminate === 'boolean'
    case 'commitBind':
      return exactKeys(value, ['pid', 'confirmedAt', 'elapsedSeconds', 'canTerminate']) &&
        isInt(value.pid, 1, 0x7fffffff) && /^\d{1,20}$/.test(value.confirmedAt) &&
        isInt(value.elapsedSeconds) && value.elapsedSeconds === 0 && typeof value.canTerminate === 'boolean'
    case 'abortBind': return exactKeys(value, ['aborted']) && value.aborted === true
    case 'sample': return exactKeys(value, ['elapsedSeconds', 'live']) && isInt(value.elapsedSeconds) && typeof value.live === 'boolean'
    case 'terminate':
      return (exactKeys(value, ['terminated', 'elapsedSeconds']) || exactKeys(value, ['terminated', 'alreadyExited', 'elapsedSeconds'])) &&
        typeof value.terminated === 'boolean' && isInt(value.elapsedSeconds) &&
        (value.alreadyExited === undefined || value.alreadyExited === true)
    case 'minimize': return exactKeys(value, ['minimizedCount']) && isInt(value.minimizedCount, 0, 10000)
    case 'release': return exactKeys(value, ['released']) && value.released === true
    default: return false
  }
}

function isCandidateProjection(candidate) {
  return exactKeys(candidate, ['candidateKey', 'pid', 'displayName', 'imagePath', 'windowTitle', 'startedAt']) &&
    /^[0-9a-f]{32}$/.test(candidate.candidateKey) && isInt(candidate.pid, 1, 0x7fffffff) &&
    isBoundedString(candidate.displayName, 1024) && isBoundedString(candidate.imagePath, 4096) &&
    (candidate.windowTitle === null || isBoundedString(candidate.windowTitle, 256, true)) &&
    /^\d{1,20}$/.test(candidate.startedAt)
}

function isIdentityProjection(identity) {
  return exactKeys(identity, ['pid', 'creationTime', 'imagePath', 'userSid', 'sessionId', 'inJob']) &&
    isInt(identity.pid, 1, 0x7fffffff) && /^\d{1,20}$/.test(identity.creationTime) &&
    isBoundedString(identity.imagePath, 4096) && isBoundedString(identity.userSid, 184) &&
    isInt(identity.sessionId) && typeof identity.inJob === 'boolean'
}

function validateEvent(event, payload) {
  if (!isPlainRecord(payload)) return false
  if (event === 'autoDiscoveryComplete') {
    return exactKeys(payload, ['autoCandidateKey']) && /^[0-9a-f]{32}$/.test(payload.autoCandidateKey) ||
      exactKeys(payload, ['reason']) && isBoundedString(payload.reason, 96)
  }
  if (event === 'exited') {
    return exactKeys(payload, ['bindNonce', 'elapsedSeconds', 'exitCode']) &&
      /^[0-9a-f]{32}$/.test(payload.bindNonce) && isInt(payload.elapsedSeconds) &&
      (payload.exitCode === null || isInt(payload.exitCode, -0x80000000, 0x7fffffff))
  }
  return false
}

function waitForChildClose(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise(resolve => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.removeListener('close', finish)
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    timer.unref?.()
    child.once('close', finish)
  })
}

function openGameProcessTracker(options = {}) {
  let helperPath
  try {
    helperPath = resolveHelperPath(options)
  } catch (error) {
    return Promise.reject(error)
  }
  let child
  try {
    child = spawn(helperPath, [], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
  } catch (_) {
    return Promise.reject(new TrackerProtocolError('CUSTOM_CHILD_HELPER_UNAVAILABLE'))
  }
  const tracker = new GameProcessTracker(child)
  return tracker.handshake().then(() => tracker, error => {
    try { child.kill() } catch (_) {}
    throw error
  })
}

module.exports = {
  GameProcessTracker,
  TrackerProtocolError,
  resolveHelperPath,
  encodeFrame,
  FrameDecoder,
  openGameProcessTracker
}
