'use strict'

const { decideDatabaseRestoreRecovery } = require('./database-restore-recovery-policy')

const INPUT_FIELDS = [
  'fromPhase',
  'nextPhase',
  'target',
  'rollback',
  'offline',
  'connections',
  'sidecars',
  'schema',
]

function failed(code) {
  return { ok: false, code }
}

function isPhase(value) {
  return (
    value === 'prepared' ||
    value === 'original-moved' ||
    value === 'candidate-installed' ||
    value === 'committed' ||
    value === 'rolled-back'
  )
}

function hasValidVocabulary(facts) {
  return (
    isPhase(facts.fromPhase) &&
    isPhase(facts.nextPhase) &&
    (facts.target === 'original-verified' ||
      facts.target === 'candidate-verified' ||
      facts.target === 'rollback-verified' ||
      facts.target === 'absent' ||
      facts.target === 'unverified') &&
    (facts.rollback === 'verified' ||
      facts.rollback === 'absent' ||
      facts.rollback === 'unverified') &&
    (facts.offline === 'confirmed' || facts.offline === 'not-confirmed') &&
    (facts.connections === 'clear' ||
      facts.connections === 'blocked' ||
      facts.connections === 'unknown') &&
    (facts.sidecars === 'clear' ||
      facts.sidecars === 'blocked' ||
      facts.sidecars === 'unknown') &&
    (facts.schema === 'matched' ||
      facts.schema === 'mismatch' ||
      facts.schema === 'unknown')
  )
}

function expectedTargetForTransition(fromPhase, nextPhase) {
  if (fromPhase === 'prepared' && nextPhase === 'original-moved') return 'absent'
  if (fromPhase === 'original-moved' && nextPhase === 'candidate-installed') {
    return 'candidate-verified'
  }
  if (fromPhase === 'candidate-installed' && nextPhase === 'committed') {
    return 'candidate-verified'
  }
  if (
    (fromPhase === 'prepared' ||
      fromPhase === 'original-moved' ||
      fromPhase === 'candidate-installed') &&
    nextPhase === 'rolled-back'
  ) {
    return 'rollback-verified'
  }
  return null
}

function planDatabaseRestorePhaseTransition(input) {
  let facts

  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return failed('INVALID_INPUT')
    }

    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) {
      return failed('INVALID_INPUT')
    }

    const ownKeys = Reflect.ownKeys(input)
    if (ownKeys.length !== INPUT_FIELDS.length) {
      return failed('INVALID_INPUT')
    }

    for (const key of ownKeys) {
      if (typeof key !== 'string' || !INPUT_FIELDS.includes(key)) {
        return failed('INVALID_INPUT')
      }
    }

    facts = Object.create(null)
    for (const fieldName of INPUT_FIELDS) {
      const descriptor = Object.getOwnPropertyDescriptor(input, fieldName)
      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        return failed('INVALID_INPUT')
      }
      facts[fieldName] = descriptor.value
    }
  } catch (_error) {
    return failed('INVALID_INPUT')
  }

  if (!hasValidVocabulary(facts)) {
    return failed('INVALID_INPUT')
  }

  const recovery = decideDatabaseRestoreRecovery({
    phase: facts.nextPhase,
    target: facts.target,
    rollback: facts.rollback,
    offline: facts.offline,
    connections: facts.connections,
    sidecars: facts.sidecars,
    schema: facts.schema,
  })

  if (recovery.ok !== true) {
    if (
      recovery.code === 'OFFLINE_NOT_CONFIRMED' ||
      recovery.code === 'CONNECTIONS_NOT_CLEAR' ||
      recovery.code === 'SIDECARS_NOT_CLEAR' ||
      recovery.code === 'SCHEMA_NOT_MATCHED'
    ) {
      return failed(recovery.code)
    }
    if (recovery.code !== 'RECOVERY_AMBIGUOUS') {
      throw new Error('Unexpected database restore recovery policy result')
    }
  }

  const expectedTarget = expectedTargetForTransition(facts.fromPhase, facts.nextPhase)
  if (expectedTarget === null) {
    return failed('PHASE_TRANSITION_NOT_ALLOWED')
  }

  if (
    recovery.ok !== true ||
    facts.target !== expectedTarget ||
    facts.rollback !== 'verified'
  ) {
    return failed('PHASE_TRANSITION_FACTS_NOT_CONFIRMED')
  }

  return {
    ok: true,
    phase: facts.nextPhase,
    verification: 'database-only-phase-transition-plan',
    restoreReady: false,
  }
}

module.exports = { planDatabaseRestorePhaseTransition }
