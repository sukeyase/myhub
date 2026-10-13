'use strict'

const INPUT_FIELDS = ['journal', 'expected', 'transition']
const JOURNAL_FIELDS = ['formatVersion', 'scope', 'requestId', 'phase', 'revision']
const EXPECTED_FIELDS = ['requestId', 'phase', 'revision']
const TRANSITION_FIELDS = [
  'nextPhase',
  'target',
  'rollback',
  'offline',
  'connections',
  'sidecars',
  'schema',
]
const RECORD_PAIR_SUCCESS_FIELDS = ['ok', 'journal', 'verification', 'restoreReady']
const RECORD_PAIR_FAILURE_FIELDS = ['ok', 'code']
const PLANNER_SUCCESS_FIELDS = ['ok', 'phase', 'verification', 'restoreReady']
const PLANNER_FAILURE_FIELDS = ['ok', 'code']
const JOURNAL_SCOPE = 'database-only-restore-journal'

function failed(code) {
  return { ok: false, code }
}

function fieldIndex(fields, key) {
  for (let index = 0; index < fields.length; index += 1) {
    if (fields[index] === key) return index
  }
  return -1
}

function captureExactDataObject(value, fields) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null

    const prototype = Reflect.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return null

    const ownKeys = Reflect.ownKeys(value)
    if (ownKeys.length !== fields.length) return null

    for (let keyIndex = 0; keyIndex < ownKeys.length; keyIndex += 1) {
      const key = ownKeys[keyIndex]
      if (typeof key !== 'string' || fieldIndex(fields, key) === -1) return null
    }

    const captured = Object.create(null)
    for (let fieldPosition = 0; fieldPosition < fields.length; fieldPosition += 1) {
      const fieldName = fields[fieldPosition]
      const descriptor = Reflect.getOwnPropertyDescriptor(value, fieldName)
      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        return null
      }
      captured[fieldName] = descriptor.value
    }

    return captured
  } catch {
    return null
  }
}

function loadJournalRecordValidator() {
  try {
    const service = require('./database-restore-journal-record')
    if (service === null || typeof service !== 'object') return null
    if (typeof service.validateDatabaseRestoreJournalRecordPair !== 'function') return null
    return service.validateDatabaseRestoreJournalRecordPair
  } catch {
    return null
  }
}

function loadPhaseTransitionPlanner() {
  try {
    const service = require('./database-restore-phase-transition')
    if (service === null || typeof service !== 'object') return null
    if (typeof service.planDatabaseRestorePhaseTransition !== 'function') return null
    return service.planDatabaseRestorePhaseTransition
  } catch {
    return null
  }
}

function inspectJournalRecordPairResult(result) {
  const rejected = captureExactDataObject(result, RECORD_PAIR_FAILURE_FIELDS)
  if (rejected !== null) {
    if (rejected.ok !== false) return null
    if (
      rejected.code === 'INVALID_RESTORE_JOURNAL_RECORD' ||
      rejected.code === 'RESTORE_JOURNAL_MISMATCH' ||
      rejected.code === 'RESTORE_JOURNAL_RECORD_UNAVAILABLE'
    ) {
      return { ok: false, code: rejected.code }
    }
    return null
  }

  const accepted = captureExactDataObject(result, RECORD_PAIR_SUCCESS_FIELDS)
  if (
    accepted === null ||
    accepted.ok !== true ||
    accepted.verification !== 'database-only-journal-record-pair' ||
    accepted.restoreReady !== false
  ) {
    return null
  }

  const journal = captureExactDataObject(accepted.journal, JOURNAL_FIELDS)
  if (
    journal === null ||
    journal.formatVersion !== 1 ||
    journal.scope !== JOURNAL_SCOPE ||
    typeof journal.requestId !== 'string' ||
    typeof journal.phase !== 'string' ||
    typeof journal.revision !== 'number'
  ) {
    return null
  }

  return { ok: true, journal }
}

function sameJournalValues(left, right) {
  return (
    left.formatVersion === right.formatVersion &&
    left.scope === right.scope &&
    left.requestId === right.requestId &&
    left.phase === right.phase &&
    left.revision === right.revision
  )
}

function isKnownPlannerFailure(code) {
  return (
    code === 'OFFLINE_NOT_CONFIRMED' ||
    code === 'CONNECTIONS_NOT_CLEAR' ||
    code === 'SIDECARS_NOT_CLEAR' ||
    code === 'SCHEMA_NOT_MATCHED' ||
    code === 'PHASE_TRANSITION_NOT_ALLOWED' ||
    code === 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED' ||
    code === 'INVALID_INPUT'
  )
}

function planDatabaseRestoreJournalUpdate(input) {
  const capturedInput = captureExactDataObject(input, INPUT_FIELDS)
  if (capturedInput === null) return failed('INVALID_RESTORE_JOURNAL_PLAN')

  const journal = captureExactDataObject(capturedInput.journal, JOURNAL_FIELDS)
  const expected = captureExactDataObject(capturedInput.expected, EXPECTED_FIELDS)
  const transition = captureExactDataObject(capturedInput.transition, TRANSITION_FIELDS)
  if (journal === null || expected === null || transition === null) {
    return failed('INVALID_RESTORE_JOURNAL_PLAN')
  }

  const recordValidator = loadJournalRecordValidator()
  if (recordValidator === null) return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')

  let recordPairResult
  try {
    recordPairResult = recordValidator({ journal, expected })
  } catch {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const recordPair = inspectJournalRecordPairResult(recordPairResult)
  if (recordPair === null) return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  if (recordPair.ok !== true) {
    if (recordPair.code === 'INVALID_RESTORE_JOURNAL_RECORD') {
      return failed('INVALID_RESTORE_JOURNAL_PLAN')
    }
    if (recordPair.code === 'RESTORE_JOURNAL_MISMATCH') {
      return failed('RESTORE_JOURNAL_MISMATCH')
    }
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const validatedJournal = recordPair.journal
  if (!sameJournalValues(journal, validatedJournal)) {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const planner = loadPhaseTransitionPlanner()
  if (planner === null) return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')

  let plannerResult
  try {
    plannerResult = planner({
      fromPhase: validatedJournal.phase,
      nextPhase: transition.nextPhase,
      target: transition.target,
      rollback: transition.rollback,
      offline: transition.offline,
      connections: transition.connections,
      sidecars: transition.sidecars,
      schema: transition.schema,
    })
  } catch {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const plannerFailure = captureExactDataObject(plannerResult, PLANNER_FAILURE_FIELDS)
  if (plannerFailure !== null) {
    if (plannerFailure.ok === false && isKnownPlannerFailure(plannerFailure.code)) {
      return failed(plannerFailure.code)
    }
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const plannerSuccess = captureExactDataObject(plannerResult, PLANNER_SUCCESS_FIELDS)
  if (
    plannerSuccess === null ||
    plannerSuccess.ok !== true ||
    plannerSuccess.phase !== transition.nextPhase ||
    plannerSuccess.verification !== 'database-only-phase-transition-plan' ||
    plannerSuccess.restoreReady !== false
  ) {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const nextRevision = validatedJournal.revision + 1
  const nextJournal = {
    formatVersion: 1,
    scope: JOURNAL_SCOPE,
    requestId: validatedJournal.requestId,
    phase: plannerSuccess.phase,
    revision: nextRevision,
  }
  let nextRecordPairResult
  try {
    nextRecordPairResult = recordValidator({
      journal: nextJournal,
      expected: {
        requestId: validatedJournal.requestId,
        phase: plannerSuccess.phase,
        revision: nextRevision,
      },
    })
  } catch {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  const nextRecordPair = inspectJournalRecordPairResult(nextRecordPairResult)
  if (
    nextRecordPair === null ||
    nextRecordPair.ok !== true ||
    !sameJournalValues(nextJournal, nextRecordPair.journal)
  ) {
    return failed('RESTORE_JOURNAL_PLAN_UNAVAILABLE')
  }

  return {
    ok: true,
    journal: {
      formatVersion: nextRecordPair.journal.formatVersion,
      scope: nextRecordPair.journal.scope,
      requestId: nextRecordPair.journal.requestId,
      phase: nextRecordPair.journal.phase,
      revision: nextRecordPair.journal.revision,
    },
    verification: 'database-only-journal-update-plan',
    restoreReady: false,
  }
}

module.exports = { planDatabaseRestoreJournalUpdate }
