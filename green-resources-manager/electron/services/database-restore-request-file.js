'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { Buffer } = require('node:buffer')
const { randomUUID } = require('node:crypto')
const { TextDecoder } = require('node:util')
const {
  parseDatabaseRestoreLaunchRequest,
} = require('./database-restore-launch-request')
const {
  decodeDatabaseRestoreRequestMetadata,
  encodeDatabaseRestoreRequestMetadata,
} = require('./database-restore-request-codec')
const {
  createDatabaseRestoreWindowsFiles,
} = require('./database-restore-windows-files')

const MAX_REQUEST_BYTES = 65536
const REQUEST_ARGUMENT_PREFIX = '--grm-restore-request='
const CLAIM_MARKER_TEXT = 'claimed\n'
const CLAIM_INPUT_FIELDS = Object.freeze([
  'requestDirectory',
  'requestId',
  'expected',
])
const PUBLISH_INPUT_FIELDS = Object.freeze([
  'requestDirectory',
  'record',
  'expected',
])
const disarmReceipts = new WeakMap()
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

function failure(code, recoveryRequired) {
  const result = { ok: false, code }
  if (typeof recoveryRequired === 'boolean') {
    result.recoveryRequired = recoveryRequired
  }
  return result
}

function captureExactInput(input, fields = CLAIM_INPUT_FIELDS) {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return null
    }

    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return null

    const keys = Reflect.ownKeys(input)
    if (keys.length !== fields.length) return null

    const captured = Object.create(null)
    const seenFields = new Set()

    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]
      if (!fields.includes(key)) return null

      const descriptor = Reflect.getOwnPropertyDescriptor(input, key)
      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      ) {
        return null
      }

      captured[key] = descriptor.value
      seenFields.add(key)
    }

    if (!fields.every((field) => seenFields.has(field))) return null
    return captured
  } catch {
    return null
  }
}

function isAsciiLetter(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  )
}

function isCanonicalRequestId(requestId) {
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

function isCanonicalRequestDirectory(requestDirectory) {
  if (
    typeof requestDirectory !== 'string' ||
    requestDirectory.length < 4 ||
    requestDirectory.length > 4096 ||
    requestDirectory.trim() !== requestDirectory ||
    requestDirectory.indexOf('\u0000') !== -1 ||
    requestDirectory.indexOf('/') !== -1 ||
    requestDirectory.charCodeAt(1) !== 58 ||
    requestDirectory.charCodeAt(2) !== 92 ||
    !isAsciiLetter(requestDirectory.charCodeAt(0)) ||
    requestDirectory.charCodeAt(requestDirectory.length - 1) === 92
  ) {
    return false
  }

  if (
    requestDirectory.slice(0, 2) === '\\\\' ||
    path.win32.normalize(requestDirectory) !== requestDirectory
  ) {
    return false
  }

  const root = path.win32.parse(requestDirectory).root
  if (root.length !== 3 || requestDirectory.length <= root.length) return false

  const segments = requestDirectory.slice(3).split('\\')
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
  return stats.isDirectory() && !stats.isSymbolicLink()
}

function directoryPaths(requestDirectory) {
  const paths = [requestDirectory.slice(0, 3)]
  const segments = requestDirectory.slice(3).split('\\')
  let current = paths[0]

  for (let index = 0; index < segments.length; index += 1) {
    current += current.charCodeAt(current.length - 1) === 92 ? '' : '\\'
    current += segments[index]
    paths.push(current)
  }

  return paths
}

function captureDirectorySnapshot(requestDirectory) {
  try {
    const paths = directoryPaths(requestDirectory)
    const entries = []

    for (let index = 0; index < paths.length; index += 1) {
      const currentPath = paths[index]
      const stats = fs.lstatSync(currentPath, { bigint: true })
      if (!ordinaryDirectoryStats(stats)) {
        return failure('RESTORE_REQUEST_DIRECTORY_INVALID')
      }

      const resolvedPath = fs.realpathSync(currentPath)
      if (!sameWindowsPath(currentPath, resolvedPath)) {
        return failure('RESTORE_REQUEST_DIRECTORY_INVALID')
      }

      entries.push({
        path: currentPath,
        dev: stats.dev,
        ino: stats.ino,
      })
    }

    return {
      ok: true,
      requestDirectory,
      entries,
    }
  } catch {
    return failure('RESTORE_REQUEST_DIRECTORY_INVALID')
  }
}

function directorySnapshotIsCurrent(snapshot) {
  try {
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

function fileIdentityFromStats(stats) {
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
    stats.size > BigInt(MAX_REQUEST_BYTES)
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

function sameFileIdentity(left, right) {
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

function inspectRequestFile(requestPath, expectedIdentity) {
  let stats
  try {
    stats = fs.lstatSync(requestPath, { bigint: true })
  } catch {
    return failure(
      expectedIdentity === null
        ? 'RESTORE_REQUEST_FILE_UNAVAILABLE'
        : 'RESTORE_REQUEST_FILE_CHANGED',
    )
  }

  const identity = fileIdentityFromStats(stats)
  if (identity === null) {
    return failure(
      expectedIdentity === null
        ? 'RESTORE_REQUEST_FILE_INVALID'
        : 'RESTORE_REQUEST_FILE_CHANGED',
    )
  }

  let resolvedPath
  try {
    resolvedPath = fs.realpathSync(requestPath)
  } catch {
    return failure(
      expectedIdentity === null
        ? 'RESTORE_REQUEST_FILE_UNAVAILABLE'
        : 'RESTORE_REQUEST_FILE_CHANGED',
    )
  }

  if (!sameWindowsPath(requestPath, resolvedPath)) {
    return failure(
      expectedIdentity === null
        ? 'RESTORE_REQUEST_FILE_INVALID'
        : 'RESTORE_REQUEST_FILE_CHANGED',
    )
  }

  if (
    expectedIdentity !== null &&
    !sameFileIdentity(identity, expectedIdentity)
  ) {
    return failure('RESTORE_REQUEST_FILE_CHANGED')
  }

  return { ok: true, identity }
}

function readOpenedRequestFile(
  requestPath,
  descriptor,
  expectedIdentity,
  directorySnapshot,
) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  let openedStats
  try {
    openedStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failure('RESTORE_REQUEST_FILE_READ_FAILED')
  }

  const openedIdentity = fileIdentityFromStats(openedStats)
  if (!sameFileIdentity(openedIdentity, expectedIdentity)) {
    return failure('RESTORE_REQUEST_FILE_CHANGED')
  }

  const pathBeforeRead = inspectRequestFile(requestPath, expectedIdentity)
  if (!pathBeforeRead.ok) return pathBeforeRead

  const requestSize = Number(expectedIdentity.size)
  const bytes = Buffer.alloc(MAX_REQUEST_BYTES + 1)
  let offset = 0

  while (offset < requestSize) {
    const remaining = requestSize - offset
    const bytesRead = fs.readSync(
      descriptor,
      bytes,
      offset,
      remaining,
      offset,
    )

    if (
      !Number.isInteger(bytesRead) ||
      bytesRead < 0 ||
      bytesRead > remaining
    ) {
      return failure('RESTORE_REQUEST_FILE_READ_FAILED')
    }
    if (bytesRead === 0) return failure('RESTORE_REQUEST_FILE_CHANGED')
    offset += bytesRead
  }

  const extraByteCount = fs.readSync(
    descriptor,
    bytes,
    requestSize,
    1,
    requestSize,
  )
  if (
    !Number.isInteger(extraByteCount) ||
    extraByteCount < 0 ||
    extraByteCount > 1
  ) {
    return failure('RESTORE_REQUEST_FILE_READ_FAILED')
  }
  if (extraByteCount !== 0) return failure('RESTORE_REQUEST_FILE_CHANGED')

  let afterReadStats
  try {
    afterReadStats = fs.fstatSync(descriptor, { bigint: true })
  } catch {
    return failure('RESTORE_REQUEST_FILE_READ_FAILED')
  }

  if (
    !sameFileIdentity(
      fileIdentityFromStats(afterReadStats),
      expectedIdentity,
    )
  ) {
    return failure('RESTORE_REQUEST_FILE_CHANGED')
  }

  const pathAfterRead = inspectRequestFile(requestPath, expectedIdentity)
  if (!pathAfterRead.ok) return pathAfterRead
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  let text
  try {
    const decoder = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    })
    text = decoder.decode(bytes.subarray(0, requestSize))
  } catch {
    return failure('INVALID_RESTORE_REQUEST_ENCODING')
  }

  return {
    ok: true,
    text,
    identity: expectedIdentity,
  }
}

function readAndCloseRequestFile(requestPath, directorySnapshot) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  const initialInspection = inspectRequestFile(requestPath, null)
  if (!initialInspection.ok) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }
    return initialInspection
  }
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  let descriptor
  try {
    descriptor = fs.openSync(requestPath, 'r')
  } catch {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }
    return failure('RESTORE_REQUEST_FILE_UNAVAILABLE')
  }

  let result
  let closeFailed = false
  try {
    try {
      result = readOpenedRequestFile(
        requestPath,
        descriptor,
        initialInspection.identity,
        directorySnapshot,
      )
    } catch {
      result = failure('RESTORE_REQUEST_FILE_READ_FAILED')
    }
  } finally {
    try {
      fs.closeSync(descriptor)
    } catch {
      closeFailed = true
    }
  }

  if (closeFailed) return failure('RESTORE_REQUEST_FILE_CLOSE_FAILED')
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }
  return result || failure('RESTORE_REQUEST_FILE_READ_FAILED')
}

function markerIdentityFromStats(stats, expectedSize) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    typeof stats.dev !== 'bigint' ||
    typeof stats.ino !== 'bigint' ||
    typeof stats.nlink !== 'bigint' ||
    typeof stats.size !== 'bigint' ||
    stats.nlink !== 1n ||
    stats.size !== expectedSize
  ) {
    return null
  }

  return { dev: stats.dev, ino: stats.ino }
}

function sameMarkerIdentity(left, right) {
  return (
    left !== null &&
    right !== null &&
    left.dev === right.dev &&
    left.ino === right.ino
  )
}

function captureOpenMarkerIdentity(descriptor, markerPath, expectedSize) {
  const descriptorStats = fs.fstatSync(descriptor, { bigint: true })
  const descriptorIdentity = markerIdentityFromStats(
    descriptorStats,
    expectedSize,
  )
  if (descriptorIdentity === null) return null

  const pathStats = fs.lstatSync(markerPath, { bigint: true })
  const pathIdentity = markerIdentityFromStats(pathStats, expectedSize)
  if (!sameMarkerIdentity(descriptorIdentity, pathIdentity)) return null

  const resolvedPath = fs.realpathSync(markerPath)
  if (!sameWindowsPath(markerPath, resolvedPath)) return null

  return descriptorIdentity
}

function verifyOpenMarkerIdentity(
  descriptor,
  markerPath,
  expectedIdentity,
  expectedSize,
) {
  const currentIdentity = captureOpenMarkerIdentity(
    descriptor,
    markerPath,
    expectedSize,
  )
  return sameMarkerIdentity(currentIdentity, expectedIdentity)
}

function verifyClosedMarkerIdentity(
  markerPath,
  expectedIdentity,
  expectedSize,
) {
  try {
    const pathStats = fs.lstatSync(markerPath, { bigint: true })
    const pathIdentity = markerIdentityFromStats(pathStats, expectedSize)
    if (!sameMarkerIdentity(pathIdentity, expectedIdentity)) return false

    const resolvedPath = fs.realpathSync(markerPath)
    return sameWindowsPath(markerPath, resolvedPath)
  } catch {
    return false
  }
}

function writePersistentClaim(
  markerPath,
  requestPath,
  requestIdentity,
  directorySnapshot,
) {
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  const requestBeforeClaim = inspectRequestFile(
    requestPath,
    requestIdentity,
  )
  if (!requestBeforeClaim.ok) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }
    return requestBeforeClaim
  }

  let descriptor = null
  let openResult
  try {
    descriptor = fs.openSync(markerPath, 'wx', 0o600)
  } catch (error) {
    openResult =
      error && error.code === 'EEXIST'
        ? failure('RESTORE_REQUEST_ALREADY_CLAIMED')
        : failure('RESTORE_REQUEST_CLAIM_FAILED')
  }

  if (descriptor === null) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }
    return openResult || failure('RESTORE_REQUEST_CLAIM_FAILED')
  }

  let markerIdentity = null
  let result = { ok: true }
  let closeFailed = false

  try {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      result = failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }

    if (result.ok) {
      markerIdentity = captureOpenMarkerIdentity(
        descriptor,
        markerPath,
        0n,
      )
      if (markerIdentity === null) {
        result = failure('RESTORE_REQUEST_CLAIM_FAILED')
      }
    }

    if (result.ok) {
      const markerBytes = Buffer.from(CLAIM_MARKER_TEXT, 'ascii')
      let written = 0

      while (written < markerBytes.length) {
        const remaining = markerBytes.length - written
        const bytesWritten = fs.writeSync(
          descriptor,
          markerBytes,
          written,
          remaining,
          written,
        )

        if (
          !Number.isInteger(bytesWritten) ||
          bytesWritten <= 0 ||
          bytesWritten > remaining
        ) {
          result = failure('RESTORE_REQUEST_CLAIM_FAILED')
          break
        }
        written += bytesWritten
      }
    }

    if (result.ok) {
      if (!directorySnapshotIsCurrent(directorySnapshot)) {
        result = failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
      } else {
        fs.fsyncSync(descriptor)
        if (
          !verifyOpenMarkerIdentity(
            descriptor,
            markerPath,
            markerIdentity,
            8n,
          )
        ) {
          result = failure('RESTORE_REQUEST_CLAIM_FAILED')
        }
      }
    }
  } catch {
    result = failure('RESTORE_REQUEST_CLAIM_FAILED')
  } finally {
    try {
      fs.closeSync(descriptor)
    } catch {
      closeFailed = true
    }
  }

  if (closeFailed) {
    return failure('RESTORE_REQUEST_CLAIM_CLOSE_FAILED')
  }
  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }
  if (!result.ok) return result

  if (!verifyClosedMarkerIdentity(markerPath, markerIdentity, 8n)) {
    return failure('RESTORE_REQUEST_CLAIM_FAILED')
  }

  const requestAfterClaim = inspectRequestFile(
    requestPath,
    requestIdentity,
  )
  if (!requestAfterClaim.ok) {
    if (!directorySnapshotIsCurrent(directorySnapshot)) {
      return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
    }
    return requestAfterClaim
  }

  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  return { ok: true }
}

function isKnownCodecRejection(code) {
  return (
    code === 'INVALID_RESTORE_REQUEST_JSON' ||
    code === 'INVALID_RESTORE_REQUEST_METADATA' ||
    code === 'RESTORE_REQUEST_MISMATCH' ||
    code === 'RESTORE_REQUEST_NOT_YET_VALID' ||
    code === 'RESTORE_REQUEST_EXPIRED'
  )
}

function requestMarkerState(markerPath) {
  try {
    fs.lstatSync(markerPath, { bigint: true })
    return 'exists'
  } catch (error) {
    return error && error.code === 'ENOENT' ? 'absent' : 'unavailable'
  }
}

function captureFileOperationFailure(result, fallbackCode) {
  const code =
    result && typeof result.code === 'string' ? result.code : fallbackCode
  const recoveryRequired =
    result && typeof result.recoveryRequired === 'boolean'
      ? result.recoveryRequired
      : undefined
  return failure(code, recoveryRequired)
}

function publishDatabaseRestoreRequestFile(input) {
  if (process.platform !== 'win32') {
    return failure('UNSUPPORTED_PLATFORM')
  }

  const captured = captureExactInput(input, PUBLISH_INPUT_FIELDS)
  if (captured === null) {
    return failure('INVALID_RESTORE_REQUEST_FILE_ARGUMENT')
  }

  if (!isCanonicalRequestDirectory(captured.requestDirectory)) {
    return failure('RESTORE_REQUEST_DIRECTORY_INVALID')
  }

  const directorySnapshot = captureDirectorySnapshot(
    captured.requestDirectory,
  )
  if (!directorySnapshot.ok) return directorySnapshot

  let encoded
  try {
    encoded = encodeDatabaseRestoreRequestMetadata(
      captured.record,
      captured.expected,
    )
  } catch {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }

  if (encoded === null || typeof encoded !== 'object') {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }
  if (encoded.ok !== true) {
    if (encoded.ok === false && isKnownCodecRejection(encoded.code)) {
      return failure(encoded.code)
    }
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }
  if (!isCanonicalRequestId(encoded.requestId)) {
    return failure('RESTORE_REQUEST_MISMATCH')
  }
  if (typeof encoded.text !== 'string' || encoded.text.length === 0) {
    return failure('INVALID_RESTORE_REQUEST_JSON')
  }

  let bytes
  try {
    bytes = Buffer.from(encoded.text, 'utf8')
  } catch {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }
  if (bytes.length < 1 || bytes.length > MAX_REQUEST_BYTES) {
    return failure('INVALID_RESTORE_REQUEST_JSON')
  }

  if (!directorySnapshotIsCurrent(directorySnapshot)) {
    return failure('RESTORE_REQUEST_DIRECTORY_CHANGED')
  }

  const requestPath =
    captured.requestDirectory +
    '\\' +
    encoded.requestId +
    '.request.json'
  const markerPath =
    captured.requestDirectory + '\\' + encoded.requestId + '.claimed'
  const markerState = requestMarkerState(markerPath)
  if (markerState === 'exists') {
    return failure('RESTORE_REQUEST_ALREADY_CLAIMED')
  }
  if (markerState !== 'absent') {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }

  let windowsFiles
  try {
    windowsFiles = createDatabaseRestoreWindowsFiles({
      rootDirectory: captured.requestDirectory,
    })
  } catch {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED')
  }

  let writeResult
  try {
    writeResult = windowsFiles.writeExclusiveFlushed(requestPath, bytes)
  } catch {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED', true)
  }
  if (writeResult === null || typeof writeResult !== 'object') {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED', true)
  }
  if (writeResult.ok !== true) {
    if (writeResult.code === 'DESTINATION_EXISTS') {
      return failure(
        'RESTORE_REQUEST_ALREADY_PUBLISHED',
        writeResult.recoveryRequired,
      )
    }
    return captureFileOperationFailure(
      writeResult,
      'RESTORE_REQUEST_PUBLISH_FAILED',
    )
  }
  if (writeResult.fileFlushed !== true || !writeResult.identity) {
    return failure('RESTORE_REQUEST_PUBLISH_FAILED', true)
  }

  const receipt = Object.freeze(Object.create(null))
  disarmReceipts.set(receipt, {
    owner: windowsFiles,
    identity: writeResult.identity,
    requestDirectory: captured.requestDirectory,
    requestId: encoded.requestId,
    requestPath,
    markerPath,
  })

  return {
    ok: true,
    requestId: encoded.requestId,
    receipt,
    fileFlushed: true,
    restoreReady: false,
    verification: 'database-only-request-file-published',
  }
}

function disarmDatabaseRestoreRequestFile(receipt) {
  if (process.platform !== 'win32') {
    return failure('UNSUPPORTED_PLATFORM')
  }
  if (receipt === null || typeof receipt !== 'object') {
    return failure('INVALID_RESTORE_REQUEST_RECEIPT')
  }

  const details = disarmReceipts.get(receipt)
  if (!details) return failure('INVALID_RESTORE_REQUEST_RECEIPT')
  disarmReceipts.delete(receipt)

  const markerState = requestMarkerState(details.markerPath)
  if (markerState === 'exists') {
    return failure('RESTORE_REQUEST_ALREADY_CLAIMED')
  }
  if (markerState !== 'absent') {
    return failure('RESTORE_REQUEST_DISARM_FAILED', true)
  }

  let canceledPath
  try {
    canceledPath =
      details.requestDirectory +
      '\\' +
      details.requestId +
      '.canceled-' +
      randomUUID() +
      '.json'
  } catch {
    return failure('RESTORE_REQUEST_DISARM_FAILED', true)
  }

  let moveResult
  try {
    moveResult = details.owner.movePreservingNoReplace(
      details.identity,
      canceledPath,
    )
  } catch {
    return failure('RESTORE_REQUEST_DISARM_FAILED', true)
  }
  if (moveResult === null || typeof moveResult !== 'object') {
    return failure('RESTORE_REQUEST_DISARM_FAILED', true)
  }
  if (moveResult.ok !== true) {
    return failure(
      'RESTORE_REQUEST_DISARM_FAILED',
      typeof moveResult.recoveryRequired === 'boolean'
        ? moveResult.recoveryRequired
        : true,
    )
  }

  return {
    ok: true,
    requestId: details.requestId,
    canceledPath,
  }
}

function claimDatabaseRestoreRequestFile(input) {
  if (process.platform !== 'win32') {
    return failure('UNSUPPORTED_PLATFORM')
  }

  const captured = captureExactInput(input)
  if (captured === null) {
    return failure('INVALID_RESTORE_REQUEST_FILE_ARGUMENT')
  }

  if (!isCanonicalRequestId(captured.requestId)) {
    return failure('INVALID_RESTORE_REQUEST_FILE_ARGUMENT')
  }
  if (!isCanonicalRequestDirectory(captured.requestDirectory)) {
    return failure('RESTORE_REQUEST_DIRECTORY_INVALID')
  }

  try {
    const directorySnapshot = captureDirectorySnapshot(
      captured.requestDirectory,
    )
    if (!directorySnapshot.ok) return directorySnapshot

    const requestPath =
      captured.requestDirectory +
      '\\' +
      captured.requestId +
      '.request.json'
    const markerPath =
      captured.requestDirectory +
      '\\' +
      captured.requestId +
      '.claimed'

    const readResult = readAndCloseRequestFile(
      requestPath,
      directorySnapshot,
    )
    if (!readResult.ok) return failure(readResult.code)

    let decoded
    try {
      decoded = decodeDatabaseRestoreRequestMetadata(
        readResult.text,
        captured.expected,
      )
    } catch {
      return failure('RESTORE_REQUEST_CLAIM_FAILED')
    }

    if (decoded === null || typeof decoded !== 'object') {
      return failure('RESTORE_REQUEST_CLAIM_FAILED')
    }

    if (decoded.ok !== true) {
      if (decoded.ok === false && isKnownCodecRejection(decoded.code)) {
        return failure(decoded.code)
      }
      return failure('RESTORE_REQUEST_CLAIM_FAILED')
    }

    if (
      decoded.restoreReady !== false ||
      decoded.requestId !== captured.requestId
    ) {
      return failure('RESTORE_REQUEST_MISMATCH')
    }

    const claimResult = writePersistentClaim(
      markerPath,
      requestPath,
      readResult.identity,
      directorySnapshot,
    )
    if (!claimResult.ok) return failure(claimResult.code)

    return {
      ok: true,
      requestId: captured.requestId,
      verification: 'database-only-request-file-claimed',
      restoreReady: false,
    }
  } catch {
    return failure('RESTORE_REQUEST_CLAIM_FAILED')
  }
}

module.exports = {
  claimDatabaseRestoreRequestFile,
  publishDatabaseRestoreRequestFile,
  disarmDatabaseRestoreRequestFile,
}

