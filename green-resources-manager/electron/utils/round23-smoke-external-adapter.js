'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const SMOKE_TEST_ENV = 'GRM_SMOKE_TEST'
const ADAPTER_ENV = 'GRM_ROUND23_EXTERNAL_IO'
const TEMP_ROOT_ENV = 'GRM_TEMP_DATA_ROOT'
const ROOT_TOKEN_ENV = 'GRM_ROUND23_ROOT_TOKEN'
const RUN_ID_ENV = 'GRM_ROUND23_RUN_ID'
const ROOT_MARKER_NAME = '.grm-round23-owned-root.json'
const ROOT_MARKER_VERSION = 1
const ROOT_MARKER_OWNER = 'round23-electron-acceptance'
const LOG_NAME = 'round23-external-actions.jsonl'

let nextSyntheticPid = 910000
let nextAdapterInstanceId = 1
const sharedAdapters = new Map()

const RECORDED_OPERATIONS = new Set(['adapter-ready', 'spawn', 'openExternal', 'openPath'])

function isContained(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)
}

function samePath(a, b) {
  const left = path.resolve(a)
  const right = path.resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

function isReparsePoint(stat) {
  return stat?.isSymbolicLink?.() === true || stat?.isReparsePoint === true
}

function isDirectory(stat) {
  return typeof stat?.isDirectory === 'function' && stat.isDirectory()
}

function isFile(stat) {
  return typeof stat?.isFile === 'function' && stat.isFile()
}

function resolveState(options = {}, internal = {}) {
  const env = options.env || process.env
  const fsApi = options.fsApi || fs
  const requested = env[ADAPTER_ENV] === 'record'
  if (!requested) return { requested: false, enabled: false, reason: 'disabled' }
  if (env[SMOKE_TEST_ENV] !== '1') return { requested: true, enabled: false, reason: 'smoke-test-required' }
  const rawRoot = typeof env[TEMP_ROOT_ENV] === 'string' ? env[TEMP_ROOT_ENV].trim() : ''
  if (!rawRoot || !path.isAbsolute(rawRoot)) return { requested: true, enabled: false, reason: 'absolute-temp-root-required' }
  const token = typeof env[ROOT_TOKEN_ENV] === 'string' ? env[ROOT_TOKEN_ENV].trim() : ''
  if (!token) return { requested: true, enabled: false, reason: 'root-ownership-token-required' }
  const runId = typeof env[RUN_ID_ENV] === 'string' ? env[RUN_ID_ENV].trim() : ''
  if (!/^[A-Za-z0-9-]{1,128}$/.test(runId)) return { requested: true, enabled: false, reason: 'run-id-required' }
  const root = path.resolve(rawRoot)
  try {
    if (typeof fsApi.lstatSync !== 'function' || typeof fsApi.realpathSync !== 'function' || typeof fsApi.readFileSync !== 'function') {
      return { requested: true, enabled: false, reason: 'root-ownership-proof-unavailable' }
    }
    const canonicalTempDir = fsApi.realpathSync(path.resolve(os.tmpdir()))
    if (samePath(root, canonicalTempDir)) return { requested: true, enabled: false, reason: 'temp-root-must-not-be-os-tempdir' }
    if (!samePath(path.dirname(root), canonicalTempDir)) {
      return { requested: true, enabled: false, reason: 'temp-root-must-be-mkdtemp-child' }
    }
    const rootStat = fsApi.lstatSync(root)
    if (!isDirectory(rootStat)) return { requested: true, enabled: false, reason: 'temp-root-must-exist' }
    if (isReparsePoint(rootStat)) return { requested: true, enabled: false, reason: 'temp-root-reparse-point-rejected' }
    const canonicalRoot = fsApi.realpathSync(root)
    if (!samePath(canonicalRoot, root)) return { requested: true, enabled: false, reason: 'temp-root-realpath-mismatch' }
    if (!samePath(path.dirname(canonicalRoot), canonicalTempDir)) return { requested: true, enabled: false, reason: 'temp-root-must-be-mkdtemp-child' }

    const markerPath = path.join(root, ROOT_MARKER_NAME)
    const markerStat = fsApi.lstatSync(markerPath)
    if (!isFile(markerStat)) return { requested: true, enabled: false, reason: 'root-ownership-marker-required' }
    if (isReparsePoint(markerStat)) return { requested: true, enabled: false, reason: 'root-ownership-marker-reparse-point-rejected' }
    if (!samePath(fsApi.realpathSync(markerPath), markerPath)) return { requested: true, enabled: false, reason: 'root-ownership-marker-realpath-mismatch' }
    let marker
    let markerRaw
    try {
      markerRaw = fsApi.readFileSync(markerPath, 'utf8')
      marker = JSON.parse(markerRaw)
    } catch (_) {
      return { requested: true, enabled: false, reason: 'root-ownership-marker-invalid' }
    }
    if (marker?.version !== ROOT_MARKER_VERSION || marker?.owner !== ROOT_MARKER_OWNER) {
      return { requested: true, enabled: false, reason: 'root-ownership-marker-invalid' }
    }
    if (typeof marker.root !== 'string' || !path.isAbsolute(marker.root) || !samePath(marker.root, canonicalRoot)) {
      return { requested: true, enabled: false, reason: 'root-ownership-marker-root-mismatch' }
    }
    if (marker.token !== token) return { requested: true, enabled: false, reason: 'root-ownership-token-mismatch' }
    const logPath = path.join(canonicalRoot, LOG_NAME)
    const logExists = typeof fsApi.existsSync === 'function' && fsApi.existsSync(logPath)
    if (typeof fsApi.existsSync !== 'function' || (logExists && internal.allowExistingLog !== true)) {
      return { requested: true, enabled: false, reason: 'external-action-log-must-not-preexist' }
    }
    return { requested: true, enabled: true, root: canonicalRoot, logPath, fsApi, token, runId, logExists, markerRaw }
  } catch (_) {
    return { requested: true, enabled: false, reason: 'root-ownership-proof-failed' }
  }
}

function appendRecord(state, record) {
  const serialized = {
    ...record,
    version: 1,
    at: new Date().toISOString(),
    root: state.root,
    rootOwnershipToken: state.token,
    runId: state.runId,
    adapterInstanceId: state.adapterInstanceId,
  }
  const line = JSON.stringify(serialized) + '\n'
  state.memoryRecords.push(serialized)
  state.fsApi.appendFileSync(state.logPath, line, 'utf8')
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validateRecord(record) {
  if (!isObject(record)) return 'record-not-object'
  if (record.version !== 1) return 'record-version-invalid'
  if (typeof record.at !== 'string' || record.at.length === 0) return 'record-timestamp-invalid'
  if (typeof record.root !== 'string' || !path.isAbsolute(record.root)) return 'record-root-invalid'
  if (typeof record.rootOwnershipToken !== 'string' || record.rootOwnershipToken.length === 0) return 'record-token-invalid'
  if (typeof record.runId !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(record.runId)) return 'record-run-id-invalid'
  if (typeof record.adapterInstanceId !== 'string' || record.adapterInstanceId.length === 0) return 'record-instance-invalid'
  if (!RECORDED_OPERATIONS.has(record.operation)) return 'record-operation-invalid'
  if (typeof record.inputKind !== 'string' || record.inputKind.length === 0) return 'record-input-kind-invalid'
  if (typeof record.called !== 'boolean') return 'record-called-invalid'
  if (!isObject(record.result)) return 'record-result-invalid'
  if (record.externalBoundary !== 'none' && record.externalBoundary !== 'rejected') return 'record-boundary-invalid'
  if (typeof record.sideEffect !== 'boolean') return 'record-side-effect-invalid'
  if (record.operation === 'adapter-ready') {
    if (record.called !== false || record.inputKind !== 'none' || record.externalBoundary !== 'none' || record.sideEffect !== false) {
      return 'adapter-ready-record-invalid'
    }
  } else if (record.called !== true || record.externalBoundary !== 'none' || record.sideEffect !== false) {
    return 'operation-record-invalid'
  }
  return null
}

function isOwnedSharedLog(log, state) {
  if (!log || log.exists !== true) return false
  if (!Array.isArray(log.records) || !Array.isArray(log.invalidLines) || !Array.isArray(log.invalidRecords)) return false
  if (log.invalidLines.length !== 0 || log.invalidRecords.length !== 0) return false
  if (log.records.length < 1) return false
  const first = log.records[0]
  if (validateRecord(first) !== null) return false
  if (first.operation !== 'adapter-ready' || first.adapterInstanceId !== state.adapterInstanceId || first.rootOwnershipToken !== state.token || first.runId !== state.runId || !samePath(first.root, state.root)) return false
  return log.records.every(record => validateRecord(record) === null && record.adapterInstanceId === state.adapterInstanceId && record.rootOwnershipToken === state.token && record.runId === state.runId && samePath(record.root, state.root))
}

function disabledAdapter(state) {
  return {
    requested: state.requested,
    enabled: false,
    reason: state.reason || null,
    root: state.root || null,
    logPath: state.logPath || null,
    records() { return readRound23ExternalActionLog(state.root, state.fsApi).records },
  }
}

function safeFailure(inputKind, error) {
  return {
    called: false,
    inputKind,
    result: { success: false, error },
    externalBoundary: 'rejected',
    sideEffect: false,
  }
}

function ownedPathInput(state, value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return null
  const resolved = path.resolve(value)
  return isContained(state.root, resolved) ? resolved : null
}

function recordOwnedOperation(state, operation, inputKind, input, result = { success: true }) {
  const observation = {
    called: true,
    operation,
    inputKind,
    input,
    result,
    externalBoundary: 'none',
    sideEffect: false,
  }
  appendRecord(state, observation)
  return observation
}

function createSyntheticChild(observation) {
  const listeners = new Map()
  const child = {
    pid: nextSyntheticPid++,
    killed: false,
    exitCode: null,
    signalCode: null,
    round23Observation: observation,
    on(event, listener) {
      const list = listeners.get(event) || []
      list.push({ listener, once: false })
      listeners.set(event, list)
      return this
    },
    once(event, listener) {
      const list = listeners.get(event) || []
      list.push({ listener, once: true })
      listeners.set(event, list)
      return this
    },
    emit(event, ...args) {
      const list = listeners.get(event) || []
      for (const item of [...list]) {
        if (item.once) {
          const current = listeners.get(event) || []
          listeners.set(event, current.filter(candidate => candidate !== item))
        }
        item.listener(...args)
      }
      return list.length > 0
    },
    unref() { return this },
    kill(signal = 'SIGTERM') {
      if (this.killed || this.exitCode !== null) return false
      this.killed = true
      this.exitCode = 0
      this.signalCode = signal
      queueMicrotask(() => this.emit('exit', 0, signal))
      return true
    },
  }
  queueMicrotask(() => {
    if (!child.killed && child.exitCode === null) {
      child.exitCode = 0
      child.emit('exit', 0, null)
    }
  })
  return child
}

function createRound23SmokeExternalAdapter(options = {}) {
  const state = resolveState(options, { allowExistingLog: true })
  if (!state.enabled) return disabledAdapter(state)

  const key = `${state.root}\u0000${state.token}\u0000${state.runId}`
  const shared = sharedAdapters.get(key)
  if (shared) {
    if (shared.state.fsApi !== state.fsApi || state.logExists !== true || !isOwnedSharedLog(readRound23ExternalActionLog(state.root, state.fsApi), shared.state)) {
      return disabledAdapter({ ...state, enabled: false, reason: 'shared-adapter-ownership-proof-failed' })
    }
    return shared.adapter
  }
  if (state.logExists === true) return disabledAdapter({ ...state, enabled: false, reason: 'external-action-log-must-not-preexist' })

  state.adapterInstanceId = `round23-adapter-${process.pid}-${nextAdapterInstanceId++}`
  state.memoryRecords = []
  const adapter = {
    requested: state.requested,
    enabled: state.enabled,
    reason: state.reason || null,
    root: state.root || null,
    logPath: state.logPath || null,
    records() { return readRound23ExternalActionLog(state.root, state.fsApi).records },
  }

  appendRecord(state, {
    operation: 'adapter-ready',
    inputKind: 'none',
    called: false,
    result: { success: true },
    externalBoundary: 'none',
    sideEffect: false,
  })

  adapter.spawn = (command, args = [], spawnOptions = {}) => {
    const commandPath = ownedPathInput(state, command)
    if (!commandPath) throw new Error('Round23 smoke spawn rejected: command must be an absolute path inside the owned temp root')
    const observation = recordOwnedOperation(state, 'spawn', 'owned-executable', {
      command: commandPath,
      args: Array.isArray(args) ? args.map(String) : [],
      cwd: typeof spawnOptions.cwd === 'string' ? path.resolve(spawnOptions.cwd) : null,
    })
    return createSyntheticChild(observation)
  }

  adapter.openExternal = (value) => {
    const input = typeof value === 'string' ? value.trim() : ''
    if (!/^https?:\/\//i.test(input)) throw new Error('Round23 smoke external URL rejected: only http/https is recordable')
    recordOwnedOperation(state, 'openExternal', 'http-url', input)
    return undefined
  }

  adapter.openPath = (value) => {
    const input = ownedPathInput(state, value)
    if (!input) throw new Error('Round23 smoke openPath rejected: path must be inside the owned temp root')
    recordOwnedOperation(state, 'openPath', 'owned-file', input)
    return ''
  }

  sharedAdapters.set(key, { state, adapter })
  return adapter
}

function readRound23ExternalActionLog(root, fsApi = fs) {
  if (!root) return { path: null, exists: false, raw: '', records: [], invalidLines: [], invalidRecords: [] }
  const logPath = path.join(path.resolve(root), LOG_NAME)
  if (!fsApi.existsSync(logPath)) return { path: logPath, exists: false, raw: '', records: [], invalidLines: [], invalidRecords: [] }
  const records = []
  const invalidLines = []
  const invalidRecords = []
  const raw = fsApi.readFileSync(logPath, 'utf8')
  const rawLines = raw.split(/\r?\n/)
  if (rawLines[rawLines.length - 1] === '') rawLines.pop()
  for (const line of rawLines) {
    if (line.trim() === '') {
      invalidLines.push(line)
      continue
    }
    try {
      const record = JSON.parse(line)
      records.push(record)
      const reason = validateRecord(record)
      if (reason) invalidRecords.push({ line, reason })
    } catch (_) { invalidLines.push(line) }
  }
  return { path: logPath, exists: true, raw, records, invalidLines, invalidRecords }
}

module.exports = {
  ADAPTER_ENV,
  LOG_NAME,
  ROOT_MARKER_NAME,
  ROOT_MARKER_OWNER,
  ROOT_MARKER_VERSION,
  ROOT_TOKEN_ENV,
  RUN_ID_ENV,
  createRound23SmokeExternalAdapter,
  readRound23ExternalActionLog,
  validateRound23ExternalActionRecord: validateRecord,
  resolveRound23SmokeExternalState: resolveState,
}
