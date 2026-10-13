'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { Buffer } = require('node:buffer')
const { TextDecoder } = require('node:util')

const WRITE_INPUT_FIELDS = ['journalDirectory', 'journal', 'expected']
const READ_INPUT_FIELDS = ['journalDirectory', 'expected']
const JOURNAL_FIELDS = [
  'formatVersion',
  'scope',
  'requestId',
  'phase',
  'revision',
]
const EXPECTED_FIELDS = ['requestId', 'phase', 'revision']
const PAIR_FAILURE_FIELDS = ['ok', 'code']
const PAIR_SUCCESS_FIELDS = ['ok', 'journal', 'verification', 'restoreReady']
const ENCODE_SUCCESS_FIELDS = ['ok', 'text', 'verification', 'restoreReady']
const DECODE_SUCCESS_FIELDS = ['ok', 'journal', 'verification', 'restoreReady']
const JOURNAL_SCOPE = 'database-only-restore-journal'
const PAIR_FAILURE_CODES = [
  'INVALID_RESTORE_JOURNAL_RECORD',
  'RESTORE_JOURNAL_MISMATCH',
  'RESTORE_JOURNAL_RECORD_UNAVAILABLE',
]
const CODEC_FAILURE_CODES = [
  'INVALID_RESTORE_JOURNAL_JSON',
  'INVALID_RESTORE_JOURNAL_RECORD',
  'RESTORE_JOURNAL_MISMATCH',
  'RESTORE_JOURNAL_RECORD_UNAVAILABLE',
]
const RESERVED_WINDOWS_DEVICE_NAMES = Object.freeze([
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
])
const MAX_CHECKPOINT_BYTES = 8192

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
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return null
    }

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

function copyJournal(captured) {
  if (captured === null) return null
  return {
    formatVersion: captured.formatVersion,
    scope: captured.scope,
    requestId: captured.requestId,
    phase: captured.phase,
    revision: captured.revision,
  }
}

function copyExpected(captured) {
  if (captured === null) return null
  return {
    requestId: captured.requestId,
    phase: captured.phase,
    revision: captured.revision,
  }
}

function sameJournal(left, right) {
  return (
    left !== null &&
    right !== null &&
    left.formatVersion === right.formatVersion &&
    left.scope === right.scope &&
    left.requestId === right.requestId &&
    left.phase === right.phase &&
    left.revision === right.revision
  )
}

function journalMatchesExpected(journal, expected) {
  return (
    journal !== null &&
    expected !== null &&
    journal.requestId === expected.requestId &&
    journal.phase === expected.phase &&
    journal.revision === expected.revision
  )
}

function inspectKnownFailure(result, fields, codes) {
  const rejected = captureExactDataObject(result, fields)
  if (rejected === null) return null
  if (rejected.ok !== false || codes.indexOf(rejected.code) === -1) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }
  return failed(rejected.code)
}

function loadRecordPairValidator() {
  try {
    const service = require('./database-restore-journal-record')
    if (service === null || typeof service !== 'object') return null
    if (typeof service.validateDatabaseRestoreJournalRecordPair !== 'function') {
      return null
    }
    return service.validateDatabaseRestoreJournalRecordPair
  } catch {
    return null
  }
}

function inspectRecordPairResult(result, journalInput, expectedInput) {
  const rejected = inspectKnownFailure(
    result,
    PAIR_FAILURE_FIELDS,
    PAIR_FAILURE_CODES,
  )
  if (rejected !== null) return rejected

  const accepted = captureExactDataObject(result, PAIR_SUCCESS_FIELDS)
  if (
    accepted === null ||
    accepted.ok !== true ||
    accepted.verification !== 'database-only-journal-record-pair' ||
    accepted.restoreReady !== false
  ) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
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
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  const journalCopy = copyJournal(journal)
  if (
    !sameJournal(journalCopy, journalInput) ||
    !journalMatchesExpected(journalCopy, expectedInput)
  ) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  return { ok: true, journal: journalCopy }
}

function validateRecordPair(journal, expected) {
  const validator = loadRecordPairValidator()
  if (validator === null) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  let result
  try {
    result = validator({ journal, expected })
  } catch {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  return inspectRecordPairResult(result, journal, expected)
}

function loadCodecMethod(name) {
  try {
    const service = require('./database-restore-journal-codec')
    if (service === null || typeof service !== 'object') return null
    if (typeof service[name] !== 'function') return null
    return service[name]
  } catch {
    return null
  }
}

function encodeJournal(journal, expected) {
  const encoder = loadCodecMethod('encodeDatabaseRestoreJournalRecord')
  if (encoder === null) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  let result
  try {
    result = encoder(journal, expected)
  } catch {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  const rejected = inspectKnownFailure(
    result,
    PAIR_FAILURE_FIELDS,
    CODEC_FAILURE_CODES,
  )
  if (rejected !== null) return rejected

  const accepted = captureExactDataObject(result, ENCODE_SUCCESS_FIELDS)
  if (
    accepted === null ||
    accepted.ok !== true ||
    accepted.verification !== 'database-only-journal-record-encoded' ||
    accepted.restoreReady !== false ||
    typeof accepted.text !== 'string'
  ) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  return { ok: true, text: accepted.text }
}

function decodeJournal(text, expected) {
  const decoder = loadCodecMethod('decodeDatabaseRestoreJournalRecord')
  if (decoder === null) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  let result
  try {
    result = decoder(text, expected)
  } catch {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  const rejected = inspectKnownFailure(
    result,
    PAIR_FAILURE_FIELDS,
    CODEC_FAILURE_CODES,
  )
  if (rejected !== null) return rejected

  const accepted = captureExactDataObject(result, DECODE_SUCCESS_FIELDS)
  if (
    accepted === null ||
    accepted.ok !== true ||
    accepted.verification !== 'database-only-journal-record-decoded' ||
    accepted.restoreReady !== false
  ) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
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
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  const journalCopy = copyJournal(journal)
  if (!journalMatchesExpected(journalCopy, expected)) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  return { ok: true, journal: journalCopy }
}

function isAsciiLetter(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  )
}

function isCanonicalJournalDirectory(journalDirectory) {
  try {
    if (
      typeof journalDirectory !== 'string' ||
      journalDirectory.length < 4 ||
      journalDirectory.length > 4096 ||
      journalDirectory.trim() !== journalDirectory ||
      journalDirectory.indexOf('\u0000') !== -1 ||
      journalDirectory.indexOf('/') !== -1 ||
      journalDirectory.charCodeAt(1) !== 58 ||
      journalDirectory.charCodeAt(2) !== 92 ||
      !isAsciiLetter(journalDirectory.charCodeAt(0)) ||
      journalDirectory.charCodeAt(journalDirectory.length - 1) === 92
    ) {
      return false
    }

    if (
      journalDirectory.slice(0, 2) === '\\\\' ||
      path.win32.normalize(journalDirectory) !== journalDirectory
    ) {
      return false
    }

    const root = path.win32.parse(journalDirectory).root
    if (root.length !== 3 || journalDirectory.length <= root.length) {
      return false
    }

    const segments = journalDirectory.slice(3).split('\\')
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

      for (let index = 0; index < segment.length; index += 1) {
        const code = segment.charCodeAt(index)
        if (
          code < 32 ||
          code === 34 ||
          code === 42 ||
          code === 58 ||
          code === 60 ||
          code === 62 ||
          code === 63 ||
          code === 124
        ) {
          return false
        }
      }

      const firstDot = segment.indexOf('.')
      const basename = firstDot === -1 ? segment : segment.slice(0, firstDot)
      if (
        RESERVED_WINDOWS_DEVICE_NAMES.indexOf(basename.toUpperCase()) !== -1
      ) {
        return false
      }
    }

    return true
  } catch {
    return false
  }
}

function sameWindowsPath(left, right) {
  try {
    return (
      typeof left === 'string' &&
      typeof right === 'string' &&
      path.win32.normalize(left).toLowerCase() ===
        path.win32.normalize(right).toLowerCase()
    )
  } catch {
    return false
  }
}

function ordinaryDirectoryStats(stats) {
  return (
    stats.isDirectory() &&
    !stats.isSymbolicLink() &&
    typeof stats.dev === 'bigint' &&
    typeof stats.ino === 'bigint'
  )
}

function directoryPaths(journalDirectory) {
  const paths = [journalDirectory.slice(0, 3)]
  const segments = journalDirectory.slice(3).split('\\')
  let current = paths[0]

  for (let index = 0; index < segments.length; index += 1) {
    current += current.charCodeAt(current.length - 1) === 92 ? '' : '\\'
    current += segments[index]
    paths.push(current)
  }

  return paths
}

function captureDirectorySnapshot(journalDirectory) {
  try {
    const paths = directoryPaths(journalDirectory)
    const entries = []

    for (let index = 0; index < paths.length; index += 1) {
      const currentPath = paths[index]
      const stats = fs.lstatSync(currentPath, { bigint: true })
      if (!ordinaryDirectoryStats(stats)) {
        return failed('RESTORE_JOURNAL_DIRECTORY_INVALID')
      }

      const resolvedPath = fs.realpathSync(currentPath)
      if (!sameWindowsPath(currentPath, resolvedPath)) {
        return failed('RESTORE_JOURNAL_DIRECTORY_INVALID')
      }

      entries.push({
        path: currentPath,
        dev: stats.dev,
        ino: stats.ino,
      })
    }

    return { ok: true, entries }
  } catch {
    return failed('RESTORE_JOURNAL_DIRECTORY_INVALID')
  }
}

function directorySnapshotIsCurrent(snapshot) {
  try {
    if (snapshot === null || !Array.isArray(snapshot.entries)) return false

    for (let index = 0; index < snapshot.entries.length; index += 1) {
      const entry = snapshot.entries[index]
      const stats = fs.lstatSync(entry.path, { bigint: true })
      if (
        !ordinaryDirectoryStats(stats) ||
        stats.dev !== entry.dev ||
        stats.ino !== entry.ino
      ) {
        return false
      }

      const resolvedPath = fs.realpathSync(entry.path)
      if (!sameWindowsPath(entry.path, resolvedPath)) return false
    }

    return true
  } catch {
    return false
  }
}

function readFileIdentityFromStats(stats) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    typeof stats.dev !== 'bigint' ||
    typeof stats.ino !== 'bigint' ||
    typeof stats.nlink !== 'bigint' ||
    typeof stats.size !== 'bigint' ||
    typeof stats.mtimeNs !== 'bigint' ||
    typeof stats.ctimeNs !== 'bigint' ||
    stats.nlink !== 1n ||
    stats.size < 1n ||
    stats.size > BigInt(MAX_CHECKPOINT_BYTES)
  ) {
    return null
  }

  return {
    dev: stats.dev,
    ino: stats.ino,
    nlink: stats.nlink,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  }
}

function sameReadFileIdentity(left, right) {
  return (
    left !== null &&
    right !== null &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  )
}

function inspectInitialReadFile(filePath) {
  let stats
  try {
    stats = fs.lstatSync(filePath, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_UNAVAILABLE')
  }

  const identity = readFileIdentityFromStats(stats)
  if (identity === null) return failed('RESTORE_JOURNAL_FILE_INVALID')

  let resolvedPath
  try {
    resolvedPath = fs.realpathSync(filePath)
  } catch {
    return failed('RESTORE_JOURNAL_FILE_UNAVAILABLE')
  }
  if (!sameWindowsPath(filePath, resolvedPath)) {
    return failed('RESTORE_JOURNAL_FILE_INVALID')
  }

  return { ok: true, identity }
}

function readPathMatchesIdentity(filePath, expectedIdentity) {
  try {
    const stats = fs.lstatSync(filePath, { bigint: true })
    const identity = readFileIdentityFromStats(stats)
    if (!sameReadFileIdentity(identity, expectedIdentity)) return false

    const resolvedPath = fs.realpathSync(filePath)
    return sameWindowsPath(filePath, resolvedPath)
  } catch {
    return false
  }
}

function readOpenedCheckpointFile(
  filePath,
  descriptor,
  expectedIdentity,
  directorySnapshot,
  expected,
) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }

  let openedStats
  try {
    openedStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
  }
  if (
    !sameReadFileIdentity(
      readFileIdentityFromStats(openedStats),
      expectedIdentity,
    )
  ) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }
  if (!readPathMatchesIdentity(filePath, expectedIdentity)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  const requestSize = Number(expectedIdentity.size)
  const bytes = Buffer.alloc(MAX_CHECKPOINT_BYTES + 1)
  let offset = 0

  while (offset < requestSize) {
    const remaining = requestSize - offset
    let bytesRead
    try {
      bytesRead = fs.readSync(
        descriptor,
        bytes,
        offset,
        remaining,
        offset,
      )
    } catch {
      return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
    }

    if (
      !Number.isInteger(bytesRead) ||
      bytesRead < 0 ||
      bytesRead > remaining
    ) {
      return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
    }
    if (bytesRead === 0) return failed('RESTORE_JOURNAL_FILE_CHANGED')
    offset += bytesRead
  }

  let extraByteCount
  try {
    extraByteCount = fs.readSync(
      descriptor,
      bytes,
      requestSize,
      1,
      requestSize,
    )
  } catch {
    return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
  }
  if (
    !Number.isInteger(extraByteCount) ||
    extraByteCount < 0 ||
    extraByteCount > 1
  ) {
    return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
  }
  if (extraByteCount !== 0) return failed('RESTORE_JOURNAL_FILE_CHANGED')

  let afterReadStats
  try {
    afterReadStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
  }
  if (
    !sameReadFileIdentity(
      readFileIdentityFromStats(afterReadStats),
      expectedIdentity,
    )
  ) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }
  if (!readPathMatchesIdentity(filePath, expectedIdentity)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  let text
  try {
    const decoder = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    })
    text = decoder.decode(bytes.subarray(0, requestSize))
  } catch {
    return failed('INVALID_RESTORE_JOURNAL_ENCODING')
  }

  return decodeJournal(text, expected)
}

function readCheckpointFile(filePath, directorySnapshot, expected) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }

  const initialInspection = inspectInitialReadFile(filePath)
  if (!initialInspection.ok) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }
    return initialInspection
  }
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }

  let descriptor
  try {
    descriptor = fs.openSync(filePath, 'r')
  } catch {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }
    return failed('RESTORE_JOURNAL_FILE_UNAVAILABLE')
  }

  let result
  let closeFailed = false
  try {
    try {
      result = readOpenedCheckpointFile(
        filePath,
        descriptor,
        initialInspection.identity,
        directorySnapshot,
        expected,
      )
    } catch {
      result = failed('RESTORE_JOURNAL_FILE_READ_FAILED')
    }
  } finally {
    try {
      fs.closeSync(descriptor)
    } catch {
      closeFailed = true
    }
  }

  if (closeFailed) return failed('RESTORE_JOURNAL_FILE_CLOSE_FAILED')

  const directoryCurrent = directorySnapshotIsCurrent(directorySnapshot)
  if (!directoryCurrent) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }
  const fileCurrent = readPathMatchesIdentity(
    filePath,
    initialInspection.identity,
  )
  if (result === undefined || result === null) {
    return failed('RESTORE_JOURNAL_FILE_READ_FAILED')
  }
  if (result.ok !== true) return result
  if (!fileCurrent) return failed('RESTORE_JOURNAL_FILE_CHANGED')

  return result
}

function initialWriteIdentityFromStats(stats) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    typeof stats.dev !== 'bigint' ||
    typeof stats.ino !== 'bigint' ||
    typeof stats.nlink !== 'bigint' ||
    typeof stats.size !== 'bigint' ||
    stats.nlink !== 1n ||
    stats.size !== 0n
  ) {
    return null
  }

  return { dev: stats.dev, ino: stats.ino, nlink: stats.nlink }
}

function completeWriteIdentityFromStats(stats, expectedSize) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    typeof stats.dev !== 'bigint' ||
    typeof stats.ino !== 'bigint' ||
    typeof stats.nlink !== 'bigint' ||
    typeof stats.size !== 'bigint' ||
    typeof stats.mtimeNs !== 'bigint' ||
    typeof stats.ctimeNs !== 'bigint' ||
    stats.nlink !== 1n ||
    stats.size !== BigInt(expectedSize)
  ) {
    return null
  }

  return {
    dev: stats.dev,
    ino: stats.ino,
    nlink: stats.nlink,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  }
}

function sameInitialWriteIdentity(left, right) {
  return (
    left !== null &&
    right !== null &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.nlink === right.nlink
  )
}

function sameCompleteWriteIdentity(left, right) {
  return (
    sameInitialWriteIdentity(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  )
}

function inspectInitialWriteFile(filePath, descriptor) {
  let descriptorStats
  try {
    descriptorStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_WRITE_FAILED')
  }

  const descriptorIdentity = initialWriteIdentityFromStats(descriptorStats)
  if (descriptorIdentity === null) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  let pathStats
  try {
    pathStats = fs.lstatSync(filePath, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }
  const pathIdentity = initialWriteIdentityFromStats(pathStats)
  if (!sameInitialWriteIdentity(descriptorIdentity, pathIdentity)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  let resolvedPath
  try {
    resolvedPath = fs.realpathSync(filePath)
  } catch {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }
  if (!sameWindowsPath(filePath, resolvedPath)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  return { ok: true, identity: descriptorIdentity }
}

function inspectCompletedWriteFile(filePath, descriptor, initialIdentity, size) {
  let descriptorStats
  try {
    descriptorStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_WRITE_FAILED')
  }
  const descriptorIdentity = completeWriteIdentityFromStats(
    descriptorStats,
    size,
  )
  if (
    !sameInitialWriteIdentity(descriptorIdentity, initialIdentity)
  ) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  let pathStats
  try {
    pathStats = fs.lstatSync(filePath, { bigint: true })
  } catch {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }
  const pathIdentity = completeWriteIdentityFromStats(pathStats, size)
  if (!sameCompleteWriteIdentity(pathIdentity, descriptorIdentity)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  let resolvedPath
  try {
    resolvedPath = fs.realpathSync(filePath)
  } catch {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }
  if (!sameWindowsPath(filePath, resolvedPath)) {
    return failed('RESTORE_JOURNAL_FILE_CHANGED')
  }

  return { ok: true, identity: descriptorIdentity }
}

function closedWritePathMatches(filePath, initialIdentity, completedIdentity) {
  try {
    const stats = fs.lstatSync(filePath, { bigint: true })
    if (
      !stats.isFile() ||
      stats.isSymbolicLink() ||
      typeof stats.dev !== 'bigint' ||
      typeof stats.ino !== 'bigint' ||
      typeof stats.nlink !== 'bigint' ||
      stats.nlink !== 1n
    ) {
      return false
    }

    if (
      stats.dev !== initialIdentity.dev ||
      stats.ino !== initialIdentity.ino ||
      stats.nlink !== initialIdentity.nlink
    ) {
      return false
    }

    if (
      completedIdentity !== null &&
      !sameCompleteWriteIdentity(
        completeWriteIdentityFromStats(
          stats,
          Number(completedIdentity.size),
        ),
        completedIdentity,
      )
    ) {
      return false
    }

    const resolvedPath = fs.realpathSync(filePath)
    return sameWindowsPath(filePath, resolvedPath)
  } catch {
    return false
  }
}

function isExistsError(error) {
  try {
    if (error === null || typeof error !== 'object') return false
    const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code')
    return (
      descriptor !== undefined &&
      Object.prototype.hasOwnProperty.call(descriptor, 'value') &&
      descriptor.value === 'EEXIST'
    )
  } catch {
    return false
  }
}

function writeCheckpointFile(filePath, directorySnapshot, bytes) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }

  let descriptor
  try {
    descriptor = fs.openSync(filePath, 'wx', 0o600)
  } catch (error) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }
    if (isExistsError(error)) {
      return failed('RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS')
    }
    return failed('RESTORE_JOURNAL_FILE_UNAVAILABLE')
  }

  let result = null
  let initialIdentity = null
  let completedIdentity = null
  let closeFailed = false

  try {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      result = failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }

    if (result === null) {
      const opened = inspectInitialWriteFile(filePath, descriptor)
      if (!opened.ok) {
        result = opened
      } else {
        initialIdentity = opened.identity
      }
    }

    if (result === null) {
      let written = 0
      while (written < bytes.length) {
        const remaining = bytes.length - written
        let bytesWritten
        try {
          bytesWritten = fs.writeSync(
            descriptor,
            bytes,
            written,
            remaining,
            written,
          )
        } catch {
          result = failed('RESTORE_JOURNAL_FILE_WRITE_FAILED')
          break
        }

        if (
          !Number.isInteger(bytesWritten) ||
          bytesWritten <= 0 ||
          bytesWritten > remaining
        ) {
          result = failed('RESTORE_JOURNAL_FILE_WRITE_FAILED')
          break
        }
        written += bytesWritten
      }
    }

    if (result === null && !directorySnapshotIsCurrent(directorySnapshot)) {
      result = failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }

    if (result === null) {
      const complete = inspectCompletedWriteFile(
        filePath,
        descriptor,
        initialIdentity,
        bytes.length,
      )
      if (!complete.ok) {
        result = complete
      } else {
        completedIdentity = complete.identity
      }
    }

    if (result === null) {
      try {
        fs.fsyncSync(descriptor)
      } catch {
        result = failed('RESTORE_JOURNAL_FILE_FLUSH_FAILED')
      }
    }

    if (result === null && !directorySnapshotIsCurrent(directorySnapshot)) {
      result = failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
    }

    if (result === null) {
      const afterFlush = inspectCompletedWriteFile(
        filePath,
        descriptor,
        initialIdentity,
        bytes.length,
      )
      if (
        !afterFlush.ok ||
        !sameCompleteWriteIdentity(afterFlush.identity, completedIdentity)
      ) {
        result = afterFlush.ok
          ? failed('RESTORE_JOURNAL_FILE_CHANGED')
          : afterFlush
      }
    }
  } catch {
    if (result === null) {
      result = failed('RESTORE_JOURNAL_FILE_WRITE_FAILED')
    }
  } finally {
    try {
      fs.closeSync(descriptor)
    } catch {
      closeFailed = true
    }
  }

  if (closeFailed) {
    return failed('RESTORE_JOURNAL_FILE_CLOSE_FAILED')
  }

  const directoryCurrent = directorySnapshotIsCurrent(directorySnapshot)
  if (!directoryCurrent) {
    return failed('RESTORE_JOURNAL_DIRECTORY_CHANGED')
  }
  const fileCurrent =
    initialIdentity !== null &&
    closedWritePathMatches(filePath, initialIdentity, completedIdentity)
  if (result !== null) return result
  if (!fileCurrent) return failed('RESTORE_JOURNAL_FILE_CHANGED')

  return { ok: true }
}

function checkpointFilePath(journalDirectory, journal) {
  return (
    journalDirectory +
    '\\' +
    journal.requestId +
    '.r' +
    String(journal.revision) +
    '.json'
  )
}

function writeDatabaseRestoreJournalCheckpoint(input) {
  if (process.platform !== 'win32') {
    return failed('UNSUPPORTED_PLATFORM')
  }

  const captured = captureExactDataObject(input, WRITE_INPUT_FIELDS)
  if (captured === null || typeof captured.journalDirectory !== 'string') {
    return failed('INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT')
  }
  if (!isCanonicalJournalDirectory(captured.journalDirectory)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_INVALID')
  }

  const journalCaptured = captureExactDataObject(
    captured.journal,
    JOURNAL_FIELDS,
  )
  const expectedCaptured = captureExactDataObject(
    captured.expected,
    EXPECTED_FIELDS,
  )
  const journal = copyJournal(journalCaptured)
  const expected = copyExpected(expectedCaptured)
  const pair = validateRecordPair(journal, expected)
  if (!pair.ok) return pair

  const encoded = encodeJournal(journal, expected)
  if (!encoded.ok) return encoded

  let bytes
  try {
    bytes = Buffer.from(encoded.text, 'utf8')
  } catch {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }
  if (bytes.length < 1 || bytes.length > MAX_CHECKPOINT_BYTES) {
    return failed('RESTORE_JOURNAL_RECORD_UNAVAILABLE')
  }

  const directorySnapshot = captureDirectorySnapshot(
    captured.journalDirectory,
  )
  if (!directorySnapshot.ok) return directorySnapshot

  const filePath = checkpointFilePath(captured.journalDirectory, pair.journal)
  const stored = writeCheckpointFile(filePath, directorySnapshot, bytes)
  if (!stored.ok) return stored

  return {
    ok: true,
    journal: copyJournal(pair.journal),
    verification: 'database-only-journal-checkpoint-written',
    restoreReady: false,
  }
}

function readDatabaseRestoreJournalCheckpoint(input) {
  if (process.platform !== 'win32') {
    return failed('UNSUPPORTED_PLATFORM')
  }

  const captured = captureExactDataObject(input, READ_INPUT_FIELDS)
  if (captured === null || typeof captured.journalDirectory !== 'string') {
    return failed('INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT')
  }
  if (!isCanonicalJournalDirectory(captured.journalDirectory)) {
    return failed('RESTORE_JOURNAL_DIRECTORY_INVALID')
  }

  const expectedCaptured = captureExactDataObject(
    captured.expected,
    EXPECTED_FIELDS,
  )
  const expected = copyExpected(expectedCaptured)
  const expectedJournal =
    expected === null
      ? null
      : {
          formatVersion: 1,
          scope: JOURNAL_SCOPE,
          requestId: expected.requestId,
          phase: expected.phase,
          revision: expected.revision,
        }
  const pair = validateRecordPair(expectedJournal, expected)
  if (!pair.ok) return pair

  const directorySnapshot = captureDirectorySnapshot(
    captured.journalDirectory,
  )
  if (!directorySnapshot.ok) return directorySnapshot

  const filePath = checkpointFilePath(
    captured.journalDirectory,
    pair.journal,
  )
  const read = readCheckpointFile(filePath, directorySnapshot, expected)
  if (!read.ok) return read

  return {
    ok: true,
    journal: copyJournal(read.journal),
    verification: 'database-only-journal-checkpoint-read',
    restoreReady: false,
  }
}

module.exports = {
  writeDatabaseRestoreJournalCheckpoint,
  readDatabaseRestoreJournalCheckpoint,
}
