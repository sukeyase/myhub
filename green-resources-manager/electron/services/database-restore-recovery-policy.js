'use strict'

/**
 * Pure recovery decision only. The supplied observations do not prove that
 * callers have stopped writes, closed connections, or verified sidecars.
 * This module performs no I/O, grants no authority, and does not start the app.
 */
function decideDatabaseRestoreRecovery(input) {
  let facts

  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    const fieldNames = [
      'phase',
      'target',
      'rollback',
      'offline',
      'connections',
      'sidecars',
      'schema',
    ]
    const ownKeys = Reflect.ownKeys(input)
    if (ownKeys.length !== fieldNames.length) {
      return { ok: false, code: 'INVALID_INPUT' }
    }

    for (const key of ownKeys) {
      if (typeof key !== 'string' || !fieldNames.includes(key)) {
        return { ok: false, code: 'INVALID_INPUT' }
      }
    }

    facts = Object.create(null)
    for (const fieldName of fieldNames) {
      const descriptor = Object.getOwnPropertyDescriptor(input, fieldName)
      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        return { ok: false, code: 'INVALID_INPUT' }
      }
      facts[fieldName] = descriptor.value
    }
  } catch (_error) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  const validPhase =
    facts.phase === 'prepared' ||
    facts.phase === 'original-moved' ||
    facts.phase === 'candidate-installed' ||
    facts.phase === 'committed' ||
    facts.phase === 'rolled-back'
  const validTarget =
    facts.target === 'original-verified' ||
    facts.target === 'candidate-verified' ||
    facts.target === 'rollback-verified' ||
    facts.target === 'absent' ||
    facts.target === 'unverified'
  const validRollback =
    facts.rollback === 'verified' ||
    facts.rollback === 'absent' ||
    facts.rollback === 'unverified'
  const validOffline = facts.offline === 'confirmed' || facts.offline === 'not-confirmed'
  const validConnections = facts.connections === 'clear' || facts.connections === 'blocked' || facts.connections === 'unknown'
  const validSidecars = facts.sidecars === 'clear' || facts.sidecars === 'blocked' || facts.sidecars === 'unknown'
  const validSchema = facts.schema === 'matched' || facts.schema === 'mismatch' || facts.schema === 'unknown'

  if (!validPhase || !validTarget || !validRollback || !validOffline || !validConnections || !validSidecars || !validSchema) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  if (facts.offline !== 'confirmed') {
    return { ok: false, code: 'OFFLINE_NOT_CONFIRMED' }
  }
  if (facts.connections !== 'clear') {
    return { ok: false, code: 'CONNECTIONS_NOT_CLEAR' }
  }
  if (facts.sidecars !== 'clear') {
    return { ok: false, code: 'SIDECARS_NOT_CLEAR' }
  }
  if (facts.schema !== 'matched') {
    return { ok: false, code: 'SCHEMA_NOT_MATCHED' }
  }

  let action = null

  if (facts.phase === 'prepared') {
    if (facts.target === 'original-verified') action = 'KEEP_ORIGINAL'
    else if (facts.target === 'absent' && facts.rollback === 'verified') action = 'ROLLBACK'
  } else if (facts.phase === 'original-moved') {
    if (facts.target === 'rollback-verified' && facts.rollback === 'verified') {
      action = 'KEEP_ORIGINAL'
    } else if (
      (facts.target === 'absent' || facts.target === 'candidate-verified') &&
      facts.rollback === 'verified'
    ) {
      action = 'ROLLBACK'
    }
  } else if (facts.phase === 'candidate-installed') {
    if (facts.target === 'candidate-verified' && facts.rollback === 'verified') {
      action = 'KEEP_RESTORED'
    } else if (
      (facts.target === 'absent' || facts.target === 'unverified') &&
      facts.rollback === 'verified'
    ) {
      action = 'ROLLBACK'
    } else if (facts.target === 'rollback-verified' && facts.rollback === 'verified') {
      action = 'KEEP_ORIGINAL'
    }
  } else if (facts.phase === 'committed' && facts.target === 'candidate-verified') {
    action = 'KEEP_RESTORED'
  } else if (facts.phase === 'rolled-back' && facts.target === 'rollback-verified') {
    action = 'KEEP_ORIGINAL'
  }

  if (action === null) {
    return { ok: false, code: 'RECOVERY_AMBIGUOUS' }
  }

  return { ok: true, action }
}

module.exports = { decideDatabaseRestoreRecovery }
