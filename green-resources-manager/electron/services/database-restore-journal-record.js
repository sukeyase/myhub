'use strict'

const JOURNAL_FIELDS = ['formatVersion', 'scope', 'requestId', 'phase', 'revision']
const EXPECTED_FIELDS = ['requestId', 'phase', 'revision']
const PAIR_FIELDS = ['journal', 'expected']
const PARSER_SUCCESS_FIELDS = ['ok', 'mode', 'requestId']
const PARSER_FAILURE_FIELDS = ['ok', 'code']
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

function isPhase(value) {
  return (
    value === 'prepared' ||
    value === 'original-moved' ||
    value === 'candidate-installed' ||
    value === 'committed' ||
    value === 'rolled-back'
  )
}

function isValidRevision(value) {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    !Object.is(value, -0)
  )
}

function isValidRecordState(phase, revision) {
  if (phase === 'prepared') return revision === 0
  if (phase === 'original-moved') return revision === 1
  if (phase === 'candidate-installed') return revision === 2
  if (phase === 'committed') return revision === 3
  if (phase === 'rolled-back') {
    return revision === 1 || revision === 2 || revision === 3
  }
  return false
}

function canBeRequestId(value) {
  return typeof value === 'string' && value.length === 36
}

function loadLaunchRequestParser() {
  try {
    const service = require('./database-restore-launch-request')
    if (service === null || typeof service !== 'object') return null
    if (typeof service.parseDatabaseRestoreLaunchRequest !== 'function') return null
    return service.parseDatabaseRestoreLaunchRequest
  } catch {
    return null
  }
}

function validateRequestId(parser, requestId) {
  let result
  try {
    result = parser(['--grm-restore-request=' + requestId])
  } catch {
    return 'unavailable'
  }

  const accepted = captureExactDataObject(result, PARSER_SUCCESS_FIELDS)
  if (accepted !== null) {
    if (
      accepted.ok === true &&
      accepted.mode === 'restore-request' &&
      accepted.requestId === requestId
    ) {
      return 'valid'
    }
    return 'unavailable'
  }

  const rejected = captureExactDataObject(result, PARSER_FAILURE_FIELDS)
  if (rejected !== null && rejected.ok === false && rejected.code === 'INVALID_RESTORE_ARGUMENTS') {
    return 'invalid'
  }
  return 'unavailable'
}

function validateDatabaseRestoreJournalRecordPair(input) {
  const capturedInput = captureExactDataObject(input, PAIR_FIELDS)
  if (capturedInput === null) return failed('INVALID_RESTORE_JOURNAL_RECORD')

  const journal = captureExactDataObject(capturedInput.journal, JOURNAL_FIELDS)
  const expected = captureExactDataObject(capturedInput.expected, EXPECTED_FIELDS)
  if (journal === null || expected === null) {
    return failed('INVALID_RESTORE_JOURNAL_RECORD')
  }

  if (
    journal.formatVersion !== 1 ||
    journal.scope !== JOURNAL_SCOPE ||
    !isPhase(journal.phase) ||
    !isValidRevision(journal.revision) ||
    !isValidRecordState(journal.phase, journal.revision) ||
    !canBeRequestId(journal.requestId) ||
    !isPhase(expected.phase) ||
    !isValidRevision(expected.revision) ||
    !isValidRecordState(expected.phase, expected.revision) ||
    !canBeRequestId(expected.requestId)
  ) {
    return failed('INVALID_RESTORE_JOURNAL_RECORD')
  }

  const parser = loadLaunchRequestParser()
  if (parser === null) return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')

  const journalIdStatus = validateRequestId(parser, journal.requestId)
  if (journalIdStatus === 'unavailable') {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }
  if (journalIdStatus !== 'valid') return failed('INVALID_RESTORE_JOURNAL_RECORD')

  const expectedIdStatus = validateRequestId(parser, expected.requestId)
  if (expectedIdStatus === 'unavailable') {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }
  if (expectedIdStatus !== 'valid') return failed('INVALID_RESTORE_JOURNAL_RECORD')

  if (
    journal.requestId !== expected.requestId ||
    journal.phase !== expected.phase ||
    journal.revision !== expected.revision
  ) {
    return failed('RESTORE_JOURNAL_MISMATCH')
  }

  return {
    ok: true,
    journal: {
      formatVersion: journal.formatVersion,
      scope: journal.scope,
      requestId: journal.requestId,
      phase: journal.phase,
      revision: journal.revision,
    },
    verification: 'database-only-journal-record-pair',
    restoreReady: false,
  }
}

module.exports = { validateDatabaseRestoreJournalRecordPair }
