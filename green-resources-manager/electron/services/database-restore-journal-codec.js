'use strict'

const MAX_JOURNAL_TEXT_LENGTH = 2048
const JOURNAL_FIELDS = ['formatVersion', 'scope', 'requestId', 'phase', 'revision']
const PAIR_FAILURE_FIELDS = ['ok', 'code']
const PAIR_SUCCESS_FIELDS = ['ok', 'journal', 'verification', 'restoreReady']
const JOURNAL_SCOPE = 'database-only-restore-journal'
const RECORD_FAILURE_CODES = [
  'INVALID_RESTORE_JOURNAL_RECORD',
  'RESTORE_JOURNAL_MISMATCH',
  'RESTORE_JOURNAL_RECORD_UNAVAILABLE',
]

function failed(code) {
  return { ok: false, code }
}

function invalidJournalJson() {
  return failed('INVALID_RESTORE_JOURNAL_JSON')
}

function unavailable() {
  return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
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

function loadRecordPairValidator() {
  try {
    const service = require('./database-restore-journal-record')
    if (service === null || typeof service !== 'object') return null
    if (typeof service.validateDatabaseRestoreJournalRecordPair !== 'function') return null
    return service.validateDatabaseRestoreJournalRecordPair
  } catch {
    return null
  }
}

function inspectRecordPairResult(result) {
  const rejected = captureExactDataObject(result, PAIR_FAILURE_FIELDS)
  if (rejected !== null) {
    if (rejected.ok !== false || RECORD_FAILURE_CODES.indexOf(rejected.code) === -1) {
      return unavailable()
    }
    return failed(rejected.code)
  }

  const accepted = captureExactDataObject(result, PAIR_SUCCESS_FIELDS)
  if (
    accepted === null ||
    accepted.ok !== true ||
    accepted.verification !== 'database-only-journal-record-pair' ||
    accepted.restoreReady !== false
  ) {
    return unavailable()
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
    return unavailable()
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
  }
}

function validatePair(journal, expected) {
  const validator = loadRecordPairValidator()
  if (validator === null) return unavailable()

  let result
  try {
    result = validator({ journal, expected })
  } catch {
    return unavailable()
  }

  return inspectRecordPairResult(result)
}

function isJsonWhitespace(code) {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
}

function isDigit(code) {
  return code >= 0x30 && code <= 0x39
}

function isHexDigit(code) {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  )
}

function skipJsonWhitespace(text, state) {
  while (state.index < text.length) {
    const code = text.charCodeAt(state.index)
    if (!isJsonWhitespace(code)) return
    state.index += 1
  }
}

function parseJsonStringToken(text, start) {
  if (text.charCodeAt(start) !== 0x22) return null

  let cursor = start + 1
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor)

    if (code === 0x22) {
      const end = cursor + 1
      try {
        return { value: JSON.parse(text.slice(start, end)), end }
      } catch {
        return null
      }
    }

    if (code <= 0x1f) return null

    if (code === 0x5c) {
      cursor += 1
      if (cursor >= text.length) return null

      const escapedCode = text.charCodeAt(cursor)
      if (escapedCode === 0x75) {
        for (let offset = 1; offset <= 4; offset += 1) {
          if (!isHexDigit(text.charCodeAt(cursor + offset))) return null
        }
        cursor += 4
      } else if (
        escapedCode !== 0x22 &&
        escapedCode !== 0x5c &&
        escapedCode !== 0x2f &&
        escapedCode !== 0x62 &&
        escapedCode !== 0x66 &&
        escapedCode !== 0x6e &&
        escapedCode !== 0x72 &&
        escapedCode !== 0x74
      ) {
        return null
      }
    }

    cursor += 1
  }

  return null
}

function parseJsonNumberToken(text, start) {
  let cursor = start
  if (text.charCodeAt(cursor) === 0x2d) cursor += 1

  const integerCode = text.charCodeAt(cursor)
  if (integerCode === 0x30) {
    cursor += 1
    if (isDigit(text.charCodeAt(cursor))) return null
  } else if (integerCode >= 0x31 && integerCode <= 0x39) {
    cursor += 1
    while (isDigit(text.charCodeAt(cursor))) cursor += 1
  } else {
    return null
  }

  if (text.charCodeAt(cursor) === 0x2e) {
    cursor += 1
    if (!isDigit(text.charCodeAt(cursor))) return null
    while (isDigit(text.charCodeAt(cursor))) cursor += 1
  }

  const exponentCode = text.charCodeAt(cursor)
  if (exponentCode === 0x65 || exponentCode === 0x45) {
    cursor += 1
    const signCode = text.charCodeAt(cursor)
    if (signCode === 0x2b || signCode === 0x2d) cursor += 1
    if (!isDigit(text.charCodeAt(cursor))) return null
    while (isDigit(text.charCodeAt(cursor))) cursor += 1
  }

  try {
    return { value: JSON.parse(text.slice(start, cursor)), end: cursor }
  } catch {
    return null
  }
}

function parseClosedJournalRecord(text) {
  try {
    const state = { index: 0 }
    skipJsonWhitespace(text, state)
    if (text.charCodeAt(state.index) !== 0x7b) return null
    state.index += 1
    skipJsonWhitespace(text, state)
    if (text.charCodeAt(state.index) === 0x7d) return null

    const record = Object.create(null)
    const seen = Object.create(null)
    let memberCount = 0

    while (true) {
      skipJsonWhitespace(text, state)
      const keyToken = parseJsonStringToken(text, state.index)
      if (keyToken === null) return null

      const key = keyToken.value
      if (
        JOURNAL_FIELDS.indexOf(key) === -1 ||
        Object.prototype.hasOwnProperty.call(seen, key)
      ) {
        return null
      }
      state.index = keyToken.end

      skipJsonWhitespace(text, state)
      if (text.charCodeAt(state.index) !== 0x3a) return null
      state.index += 1
      skipJsonWhitespace(text, state)

      const valueStart = state.index
      const firstCode = text.charCodeAt(valueStart)
      const valueToken =
        firstCode === 0x22
          ? parseJsonStringToken(text, valueStart)
          : firstCode === 0x2d || isDigit(firstCode)
            ? parseJsonNumberToken(text, valueStart)
            : null
      if (valueToken === null) return null

      Object.defineProperty(record, key, {
        configurable: true,
        enumerable: true,
        value: valueToken.value,
        writable: true,
      })
      Object.defineProperty(seen, key, {
        configurable: true,
        enumerable: true,
        value: true,
        writable: true,
      })
      memberCount += 1
      state.index = valueToken.end

      skipJsonWhitespace(text, state)
      const delimiterCode = text.charCodeAt(state.index)
      if (delimiterCode === 0x7d) {
        state.index += 1
        break
      }
      if (delimiterCode !== 0x2c || memberCount >= JOURNAL_FIELDS.length) {
        return null
      }

      state.index += 1
      skipJsonWhitespace(text, state)
      if (text.charCodeAt(state.index) === 0x7d) return null
    }

    if (memberCount !== JOURNAL_FIELDS.length) return null
    skipJsonWhitespace(text, state)
    if (state.index !== text.length) return null
    return record
  } catch {
    return null
  }
}

function encodeDatabaseRestoreJournalRecord(record, expected) {
  const pair = validatePair(record, expected)
  if (pair.ok !== true) return pair

  let text
  try {
    text = JSON.stringify({
      formatVersion: pair.journal.formatVersion,
      scope: pair.journal.scope,
      requestId: pair.journal.requestId,
      phase: pair.journal.phase,
      revision: pair.journal.revision,
    })
  } catch {
    return unavailable()
  }
  if (typeof text !== 'string') return unavailable()

  return {
    ok: true,
    text,
    verification: 'database-only-journal-record-encoded',
    restoreReady: false,
  }
}

function decodeDatabaseRestoreJournalRecord(text, expected) {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > MAX_JOURNAL_TEXT_LENGTH
  ) {
    return invalidJournalJson()
  }

  const record = parseClosedJournalRecord(text)
  if (record === null) return invalidJournalJson()

  const pair = validatePair(record, expected)
  if (pair.ok !== true) return pair

  return {
    ok: true,
    journal: {
      formatVersion: pair.journal.formatVersion,
      scope: pair.journal.scope,
      requestId: pair.journal.requestId,
      phase: pair.journal.phase,
      revision: pair.journal.revision,
    },
    verification: 'database-only-journal-record-decoded',
    restoreReady: false,
  }
}

module.exports = {
  encodeDatabaseRestoreJournalRecord,
  decodeDatabaseRestoreJournalRecord,
}
