'use strict'

const {
  validateDatabaseRestoreRequestMetadata,
} = require('./database-restore-request-metadata')

const MAX_REQUEST_TEXT_LENGTH = 65536
const RECORD_FIELDS = Object.freeze([
  'formatVersion',
  'scope',
  'requestId',
  'targetDatabasePath',
  'stagingDirectoryPath',
  'schemaVersion',
  'createdAtMs',
  'expiresAtMs',
])

function invalidRequestJson() {
  return { ok: false, code: 'INVALID_RESTORE_REQUEST_JSON' }
}

function captureClosedRequestRecord(record) {
  try {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      return null
    }

    const prototype = Object.getPrototypeOf(record)
    if (prototype !== Object.prototype && prototype !== null) return null

    const ownKeys = Reflect.ownKeys(record)
    if (ownKeys.length !== RECORD_FIELDS.length) return null

    const seen = Object.create(null)
    for (let keyIndex = 0; keyIndex < ownKeys.length; keyIndex += 1) {
      const key = ownKeys[keyIndex]
      if (
        typeof key !== 'string' ||
        RECORD_FIELDS.indexOf(key) === -1 ||
        seen[key] === true
      ) {
        return null
      }

      seen[key] = true
    }

    const projection = Object.create(null)
    for (let fieldIndex = 0; fieldIndex < RECORD_FIELDS.length; fieldIndex += 1) {
      const field = RECORD_FIELDS[fieldIndex]
      if (seen[field] !== true) return null

      const descriptor = Reflect.getOwnPropertyDescriptor(record, field)
      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        return null
      }

      Object.defineProperty(projection, field, {
        configurable: true,
        enumerable: true,
        value: descriptor.value,
        writable: true,
      })
    }

    return projection
  } catch {
    return null
  }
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

function parseClosedRestoreRequest(text) {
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
        RECORD_FIELDS.indexOf(key) === -1 ||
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
      if (delimiterCode !== 0x2c || memberCount >= RECORD_FIELDS.length) {
        return null
      }

      state.index += 1
      skipJsonWhitespace(text, state)
      if (text.charCodeAt(state.index) === 0x7d) return null
    }

    if (memberCount !== RECORD_FIELDS.length) return null
    skipJsonWhitespace(text, state)
    if (state.index !== text.length) return null
    return record
  } catch {
    return null
  }
}

function decodeDatabaseRestoreRequestMetadata(text, expected) {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > MAX_REQUEST_TEXT_LENGTH
  ) {
    return invalidRequestJson()
  }

  const record = parseClosedRestoreRequest(text)
  if (record === null) return invalidRequestJson()

  return validateDatabaseRestoreRequestMetadata(record, expected)
}

function encodeDatabaseRestoreRequestMetadata(record, expected) {
  const projection = captureClosedRequestRecord(record)
  if (projection === null) return invalidRequestJson()

  const metadataResult = validateDatabaseRestoreRequestMetadata(
    projection,
    expected,
  )
  if (metadataResult.ok !== true) return metadataResult

  let text
  try {
    text = JSON.stringify(projection)
  } catch {
    return invalidRequestJson()
  }

  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > MAX_REQUEST_TEXT_LENGTH
  ) {
    return invalidRequestJson()
  }

  return {
    ok: true,
    text,
    requestId: metadataResult.requestId,
    verification: metadataResult.verification,
    restoreReady: false,
  }
}

module.exports = {
  decodeDatabaseRestoreRequestMetadata,
  encodeDatabaseRestoreRequestMetadata,
}
