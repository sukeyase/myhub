'use strict'

/**
 * Round 23: opt-in, read-only explanation of one denied settings IPC call.
 *
 * This module is deliberately not an authorization layer.  The caller invokes
 * it only after secureHandle has already rejected a request.  It reports the
 * existing sender/frame/page/role predicates as stable enums and never copies
 * a URL, path, token, exception, or renderer payload into the observation.
 */

const fs = require('fs')
const {
  ADAPTER_ENV,
  resolveRound23SmokeExternalState,
} = require('./round23-smoke-external-adapter')

const SMOKE_TEST_ENV = 'GRM_SMOKE_TEST'
const DIAGNOSTIC_ENV = 'GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC'
const RUN_ID_ENV = 'GRM_ROUND23_RUN_ID'
const TARGET_CHANNEL = 'get-save-data-directory'
const OBSERVATION_NAME = 'round23-ipc-denial-observation.json'
const OBSERVATION_VERSION = 1
const CHECK_NAMES = Object.freeze(['senderObject', 'topLevelFrame', 'boundPage', 'channelRole'])
const CHECK_VALUES = new Set(['pass', 'fail', 'not-evaluated'])
const REJECTION_FOR_CHECK = Object.freeze({ senderObject: 'sender-object', topLevelFrame: 'top-level-frame', boundPage: 'bound-page', channelRole: 'channel-role' })
const REJECTIONS = new Set(Object.values(REJECTION_FOR_CHECK))

function isSafeRunId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]{1,128}$/.test(value)
}

function sanitizeDecision(decision) {
  const checks = Object.fromEntries(CHECK_NAMES.map(name => [name, 'not-evaluated']))
  if (!decision || typeof decision !== 'object') return null
  if (!decision.checks || typeof decision.checks !== 'object' || Array.isArray(decision.checks) || Object.keys(decision.checks).length !== CHECK_NAMES.length) return null
  for (const name of CHECK_NAMES) {
    const value = decision.checks[name]
    if (!CHECK_VALUES.has(value)) return null
    checks[name] = value
  }
  if (typeof decision.requestId !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(decision.requestId)) return null
  if (decision.handlerInvoked !== false) return null
  const rejection = REJECTIONS.has(decision.rejection) ? decision.rejection : null
  if (rejection === null) return null
  const failedChecks = CHECK_NAMES.filter(name => checks[name] === 'fail')
  if (failedChecks.length !== 1) return null
  const failedIndex = CHECK_NAMES.indexOf(failedChecks[0])
  if (CHECK_NAMES.some((name, index) => index < failedIndex ? checks[name] !== 'pass' : index === failedIndex ? false : checks[name] !== 'not-evaluated')) return null
  if (rejection !== REJECTION_FOR_CHECK[failedChecks[0]]) return null
  return { checks, rejection, requestId: decision.requestId }
}

function disabled(reason) {
  return {
    requested: true,
    enabled: false,
    reason,
    observe() { return null },
    result() { return null },
  }
}

function createRound23IpcDenialObserver(options = {}) {
  const env = options.env || process.env
  const fsApi = options.fsApi || fs
  if (env[DIAGNOSTIC_ENV] !== '1') return { requested: false, enabled: false, reason: 'disabled', observe() { return null }, result() { return null } }
  if (env[SMOKE_TEST_ENV] !== '1') return disabled('smoke-test-required')
  if (!isSafeRunId(env[RUN_ID_ENV])) return disabled('run-id-required')
  const state = resolveRound23SmokeExternalState({
    ...options,
    env: { ...env, [ADAPTER_ENV]: 'record' },
  }, { allowExistingLog: true })
  if (!state.enabled) return disabled(state.reason || 'root-ownership-proof-failed')
  const observationPath = require('path').join(state.root, OBSERVATION_NAME)
  if (typeof fsApi.existsSync !== 'function' || fsApi.existsSync(observationPath)) return disabled('ipc-observation-must-not-preexist')
  if (typeof fsApi.writeFileSync !== 'function') return disabled('ipc-observation-write-unavailable')

  let used = false
  let observed = null
  return {
    requested: true,
    enabled: true,
    reason: null,
    observe(channel, _event, _allowedRoles, decision) {
      if (used || channel !== TARGET_CHANNEL) return null
      const safeDecision = sanitizeDecision(decision)
      if (!safeDecision) return null
      used = true
      observed = {
        version: OBSERVATION_VERSION,
        diagnostic: 'round23-ipc-denial-v1',
        runId: env[RUN_ID_ENV],
        requestId: safeDecision.requestId,
        channel: TARGET_CHANNEL,
        outcome: 'denied',
        handlerInvoked: false,
        checks: safeDecision.checks,
        rejection: safeDecision.rejection,
      }
      try {
        fsApi.writeFileSync(observationPath, JSON.stringify(observed) + '\n', 'utf8')
      } catch (_) {
        observed = null
      }
      return observed
    },
    result() { return observed },
  }
}

function readRound23IpcDenialObservation(root, fsApi = fs) {
  if (!root) return { exists: false, value: null, error: 'root-missing' }
  const observationPath = require('path').join(require('path').resolve(root), OBSERVATION_NAME)
  if (!fsApi.existsSync(observationPath)) return { exists: false, value: null, error: null }
  try {
    const value = JSON.parse(fsApi.readFileSync(observationPath, 'utf8'))
    return { exists: true, value, error: null }
  } catch (_) {
    return { exists: true, value: null, error: 'invalid-observation' }
  }
}

module.exports = {
  DIAGNOSTIC_ENV,
  RUN_ID_ENV,
  OBSERVATION_NAME,
  OBSERVATION_VERSION,
  TARGET_CHANNEL,
  createRound23IpcDenialObserver,
  readRound23IpcDenialObservation,
}
