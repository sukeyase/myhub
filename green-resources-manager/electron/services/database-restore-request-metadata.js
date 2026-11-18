'use strict'

const path = require('node:path')
const {
  parseDatabaseRestoreLaunchRequest,
} = require('./database-restore-launch-request')

const RESTORE_REQUEST_TTL_MS = 300000
const REQUEST_ARGUMENT_PREFIX = '--grm-restore-request='
const RECORD_FIELDS = [
  'formatVersion',
  'scope',
  'requestId',
  'targetDatabasePath',
  'stagingDirectoryPath',
  'schemaVersion',
  'createdAtMs',
  'expiresAtMs',
]
const EXPECTED_FIELDS = [
  'requestId',
  'targetDatabasePath',
  'stagingDirectoryPath',
  'schemaVersion',
  'nowMs',
]
const RESERVED_WINDOWS_DEVICE_NAMES = [
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]

function invalidMetadata() {
  return { ok: false, code: 'INVALID_RESTORE_REQUEST_METADATA' }
}

function captureExactOwnDataFields(input, expectedFields) {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return null
    }

    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return null

    const ownKeys = Reflect.ownKeys(input)
    let shapeIsValid = ownKeys.length === expectedFields.length
    const seenKeys = Object.create(null)

    for (let keyIndex = 0; keyIndex < ownKeys.length; keyIndex += 1) {
      const key = ownKeys[keyIndex]
      let isExpectedField = false

      if (typeof key === 'string') {
        for (let fieldIndex = 0; fieldIndex < expectedFields.length; fieldIndex += 1) {
          if (key === expectedFields[fieldIndex]) {
            isExpectedField = true
            break
          }
        }
      }

      if (!isExpectedField || seenKeys[key] === true) {
        shapeIsValid = false
        continue
      }

      seenKeys[key] = true
    }

    const fields = Object.create(null)
    for (let fieldIndex = 0; fieldIndex < expectedFields.length; fieldIndex += 1) {
      const field = expectedFields[fieldIndex]
      if (seenKeys[field] !== true) shapeIsValid = false

      let descriptor
      try {
        descriptor = Reflect.getOwnPropertyDescriptor(input, field)
      } catch {
        shapeIsValid = false
        continue
      }

      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        shapeIsValid = false
        continue
      }

      fields[field] = descriptor.value
    }

    return shapeIsValid ? fields : null
  } catch {
    return null
  }
}

function isCanonicalRestoreRequestId(requestId) {
  if (typeof requestId !== 'string' || requestId.length !== 36) return false

  const parsed = parseDatabaseRestoreLaunchRequest([
    REQUEST_ARGUMENT_PREFIX + requestId,
  ])

  return (
    parsed.ok === true &&
    parsed.mode === 'restore-request' &&
    parsed.requestId === requestId
  )
}

function isAsciiLetter(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  )
}

function isCanonicalWindowsAbsolutePath(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 4096 ||
    value.indexOf('\u0000') !== -1 ||
    value.trim() !== value
  ) {
    return false
  }

  if (
    value.length <= 3 ||
    !isAsciiLetter(value.charCodeAt(0)) ||
    value.charCodeAt(1) !== 58 ||
    value.charCodeAt(2) !== 92 ||
    value.indexOf('/') !== -1
  ) {
    return false
  }

  for (let index = 2; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 32) return false

    if (
      code === 34 ||
      code === 42 ||
      code === 60 ||
      code === 62 ||
      code === 63 ||
      code === 124 ||
      (code === 58 && index !== 1)
    ) {
      return false
    }
  }

  const segments = value.slice(3).split('\\')
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex]
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.endsWith('.') ||
      segment.endsWith(' ')
    ) {
      return false
    }

    const firstDot = segment.indexOf('.')
    const basename = firstDot === -1 ? segment : segment.slice(0, firstDot)
    if (
      RESERVED_WINDOWS_DEVICE_NAMES.indexOf(basename.toUpperCase()) !== -1
    ) {
      return false
    }
  }

  return path.win32.normalize(value) === value
}

function isSchemaVersion(value) {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  )
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function isWithinStagingDirectory(targetDatabasePath, stagingDirectoryPath) {
  const target = targetDatabasePath.toLowerCase()
  const staging = stagingDirectoryPath.toLowerCase()

  return target === staging || target.startsWith(staging + '\\')
}

function validateDatabaseRestoreRequestMetadata(record, expected) {
  const recordFields = captureExactOwnDataFields(record, RECORD_FIELDS)
  const expectedFields = captureExactOwnDataFields(expected, EXPECTED_FIELDS)

  if (recordFields === null || expectedFields === null) return invalidMetadata()

  const recordFormatIsValid = recordFields.formatVersion === 1
  const recordScopeIsValid =
    recordFields.scope === 'database-only-restore-request'
  const recordRequestIdIsValid = isCanonicalRestoreRequestId(recordFields.requestId)
  const recordTargetPathIsValid = isCanonicalWindowsAbsolutePath(
    recordFields.targetDatabasePath,
  )
  const recordStagingPathIsValid = isCanonicalWindowsAbsolutePath(
    recordFields.stagingDirectoryPath,
  )
  const recordSchemaIsValid = isSchemaVersion(recordFields.schemaVersion)
  const recordCreatedAtIsValid = isNonNegativeSafeInteger(recordFields.createdAtMs)
  const recordExpiresAtIsValid = isNonNegativeSafeInteger(recordFields.expiresAtMs)
  const recordTtlIsValid =
    recordCreatedAtIsValid &&
    recordExpiresAtIsValid &&
    recordFields.createdAtMs <= Number.MAX_SAFE_INTEGER - RESTORE_REQUEST_TTL_MS &&
    recordFields.expiresAtMs ===
      recordFields.createdAtMs + RESTORE_REQUEST_TTL_MS
  const recordPathsAreSeparated =
    recordTargetPathIsValid &&
    recordStagingPathIsValid &&
    !isWithinStagingDirectory(
      recordFields.targetDatabasePath,
      recordFields.stagingDirectoryPath,
    )

  const expectedRequestIdIsValid = isCanonicalRestoreRequestId(
    expectedFields.requestId,
  )
  const expectedTargetPathIsValid = isCanonicalWindowsAbsolutePath(
    expectedFields.targetDatabasePath,
  )
  const expectedStagingPathIsValid = isCanonicalWindowsAbsolutePath(
    expectedFields.stagingDirectoryPath,
  )
  const expectedSchemaIsValid = isSchemaVersion(expectedFields.schemaVersion)
  const expectedNowIsValid = isNonNegativeSafeInteger(expectedFields.nowMs)
  const expectedPathsAreSeparated =
    expectedTargetPathIsValid &&
    expectedStagingPathIsValid &&
    !isWithinStagingDirectory(
      expectedFields.targetDatabasePath,
      expectedFields.stagingDirectoryPath,
    )

  if (
    !recordFormatIsValid ||
    !recordScopeIsValid ||
    !recordRequestIdIsValid ||
    !recordTargetPathIsValid ||
    !recordStagingPathIsValid ||
    !recordSchemaIsValid ||
    !recordTtlIsValid ||
    !recordPathsAreSeparated ||
    !expectedRequestIdIsValid ||
    !expectedTargetPathIsValid ||
    !expectedStagingPathIsValid ||
    !expectedSchemaIsValid ||
    !expectedNowIsValid ||
    !expectedPathsAreSeparated
  ) {
    return invalidMetadata()
  }

  if (
    recordFields.requestId !== expectedFields.requestId ||
    recordFields.targetDatabasePath !== expectedFields.targetDatabasePath ||
    recordFields.stagingDirectoryPath !== expectedFields.stagingDirectoryPath ||
    recordFields.schemaVersion !== expectedFields.schemaVersion
  ) {
    return { ok: false, code: 'RESTORE_REQUEST_MISMATCH' }
  }

  if (expectedFields.nowMs < recordFields.createdAtMs) {
    return { ok: false, code: 'RESTORE_REQUEST_NOT_YET_VALID' }
  }

  if (expectedFields.nowMs >= recordFields.expiresAtMs) {
    return { ok: false, code: 'RESTORE_REQUEST_EXPIRED' }
  }

  return {
    ok: true,
    requestId: recordFields.requestId,
    verification: 'database-only-request-metadata',
    restoreReady: false,
  }
}

module.exports = { validateDatabaseRestoreRequestMetadata }
