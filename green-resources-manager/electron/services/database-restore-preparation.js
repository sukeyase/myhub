'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {
  createDatabaseSnapshotSourceFactory,
} = require('./database-snapshot-source')
const { createDatabaseSnapshotBackup } = require('./database-snapshot-backup')
const { inspectDatabaseSnapshotBackup } = require('./database-snapshot-inspection')
const {
  createDatabaseRestoreTargetInspector,
} = require('./database-restore-target-inspection')
const { getLatestVersion } = require('../database/migrations')

const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']
const FAILURE_CODES = new Set([
  'UNSUPPORTED_PLATFORM',
  'INVALID_ARGUMENT',
  'INVALID_SNAPSHOT',
  'INVALID_TARGET',
  'STAGING_INVALID',
  'STAGING_EXISTS',
  'SOURCE_OPEN_FAILED',
  'STAGING_CREATE_FAILED',
  'STAGING_CHANGED',
  'ROLLBACK_PREPARATION_FAILED',
  'CANDIDATE_PREPARATION_FAILED',
  'PREPARATION_VERIFICATION_FAILED',
  'SOURCE_CHANGED',
  'SOURCE_CLOSE_FAILED',
  'CANCELLED',
  'RESTORE_PREPARATION_UNAVAILABLE',
])
const PREPARATION_FAILURE = Symbol('database-restore-preparation-failure')

function unavailableError() {
  const error = new Error('RESTORE_PREPARATION_UNAVAILABLE')
  error.code = 'RESTORE_PREPARATION_UNAVAILABLE'
  return error
}

function preparationError(code) {
  const error = new Error(code)
  error[PREPARATION_FAILURE] = code
  return error
}

function dataValue(object, name) {
  const descriptor = Object.getOwnPropertyDescriptor(object, name)
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
    return { valid: false }
  }
  return {
    valid: true,
    value: descriptor.value,
    enumerable: descriptor.enumerable,
  }
}

function readDependencies(dependencies) {
  try {
    if (
      !dependencies ||
      typeof dependencies !== 'object' ||
      Array.isArray(dependencies)
    ) {
      throw unavailableError()
    }

    const prototype = Object.getPrototypeOf(dependencies)
    if (prototype !== Object.prototype && prototype !== null) throw unavailableError()

    const keys = Reflect.ownKeys(dependencies)
    if (
      keys.some((key) => typeof key !== 'string') ||
      keys.some((key) => !['Database', 'resolveDatabasePath', 'nowFn'].includes(key))
    ) {
      throw unavailableError()
    }

    const database = dataValue(dependencies, 'Database')
    const resolver = dataValue(dependencies, 'resolveDatabasePath')
    const clock = dataValue(dependencies, 'nowFn')
    if (
      !database.valid ||
      !resolver.valid ||
      (keys.includes('nowFn') && !clock.valid) ||
      typeof database.value !== 'function' ||
      typeof resolver.value !== 'function' ||
      (clock.valid && typeof clock.value !== 'function')
    ) {
      throw unavailableError()
    }

    return {
      Database: database.value,
      resolveDatabasePath: resolver.value,
      hasNowFn: clock.valid,
      nowFn: clock.value,
    }
  } catch (_) {
    throw unavailableError()
  }
}

function isOrdinaryWindowsAbsolutePath(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    value.includes('\u0000') ||
    !path.isAbsolute(value) ||
    /^\\\\[?.]\\/.test(value)
  ) {
    return false
  }

  return /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(value)
}

function normalizePathForComparison(value) {
  let normalized = path.normalize(value)

  normalized = normalized
    .replace(/^\\\\\?\\UNC\\/i, '\\\\')
    .replace(/^\\\\\?\\/, '')
    .toLowerCase()

  const root = path.parse(normalized).root
  while (normalized.length > root.length && normalized.endsWith(path.sep)) {
    normalized = normalized.slice(0, -1)
  }

  return normalized
}

function samePath(left, right) {
  return normalizePathForComparison(left) === normalizePathForComparison(right)
}

function isPathInside(rootPath, candidatePath) {
  const relative = path.relative(
    normalizePathForComparison(rootPath),
    normalizePathForComparison(candidatePath),
  )
  return relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
}

function pathsOverlap(left, right) {
  return samePath(left, right) || isPathInside(left, right) || isPathInside(right, left)
}

function isMissing(error) {
  try {
    return Boolean(error && typeof error === 'object' && error.code === 'ENOENT')
  } catch (_) {
    return false
  }
}

function hasErrorCode(error, expected) {
  try {
    return Boolean(error && typeof error === 'object' && error.code === expected)
  } catch (_) {
    return false
  }
}

function readOrdinaryDirectory(directoryPath) {
  try {
    const stats = fs.lstatSync(directoryPath, { bigint: true })
    if (!stats.isDirectory() || stats.isSymbolicLink()) return null
    if (typeof stats.dev !== 'bigint' || typeof stats.ino !== 'bigint' || stats.dev === 0n || stats.ino === 0n) {
      return null
    }

    const canonicalPath = fs.realpathSync.native(directoryPath)
    if (typeof canonicalPath !== 'string' || !samePath(canonicalPath, directoryPath)) return null

    return {
      path: directoryPath,
      canonicalPath,
      dev: stats.dev,
      ino: stats.ino,
    }
  } catch (_) {
    return null
  }
}

function readOrdinaryDirectoryChain(directoryPath) {
  const absolutePath = path.resolve(directoryPath)
  const root = path.parse(absolutePath).root
  if (!root) return null

  const observations = []
  let currentPath = root
  let observation = readOrdinaryDirectory(currentPath)
  if (!observation) return null
  observations.push(observation)

  const segments = absolutePath.slice(root.length).split(path.sep).filter(Boolean)
  for (const segment of segments) {
    currentPath = path.join(currentPath, segment)
    observation = readOrdinaryDirectory(currentPath)
    if (!observation) return null
    observations.push(observation)
  }

  return observations
}

function sameDirectoryObservation(current, expected) {
  return Boolean(
    current &&
    expected &&
    samePath(current.path, expected.path) &&
    samePath(current.canonicalPath, expected.canonicalPath) &&
    current.dev === expected.dev &&
    current.ino === expected.ino,
  )
}

function sameDirectoryChain(current, expected) {
  if (!current || !expected || current.length !== expected.length) return false
  return expected.every((entry, index) => sameDirectoryObservation(current[index], entry))
}

function readOrdinaryFile(filePath) {
  try {
    const stats = fs.lstatSync(filePath, { bigint: true })
    if (!stats.isFile() || stats.isSymbolicLink()) return null
    if (
      typeof stats.dev !== 'bigint' ||
      typeof stats.ino !== 'bigint' ||
      typeof stats.size !== 'bigint' ||
      typeof stats.mtimeNs !== 'bigint' ||
      typeof stats.ctimeNs !== 'bigint' ||
      typeof stats.nlink !== 'bigint' ||
      stats.dev === 0n ||
      stats.ino === 0n ||
      stats.nlink !== 1n
    ) {
      return null
    }

    const canonicalPath = fs.realpathSync.native(filePath)
    if (typeof canonicalPath !== 'string' || !samePath(canonicalPath, filePath)) return null

    return {
      path: filePath,
      canonicalPath,
      dev: stats.dev,
      ino: stats.ino,
      size: stats.size,
      mtimeNs: stats.mtimeNs,
      ctimeNs: stats.ctimeNs,
      nlink: stats.nlink,
    }
  } catch (_) {
    return null
  }
}

function sameFileObservation(current, expected) {
  return Boolean(
    current &&
    expected &&
    samePath(current.path, expected.path) &&
    samePath(current.canonicalPath, expected.canonicalPath) &&
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.size === expected.size &&
    current.mtimeNs === expected.mtimeNs &&
    current.ctimeNs === expected.ctimeNs &&
    current.nlink === expected.nlink,
  )
}

function pathExists(filePath) {
  try {
    fs.lstatSync(filePath, { bigint: true })
    return true
  } catch (error) {
    if (isMissing(error)) return false
    return null
  }
}

function validateStageDirectory(stagingDirectory, backupDirectory) {
  const root = path.parse(stagingDirectory).root
  if (!root || samePath(root, stagingDirectory) || !path.basename(stagingDirectory)) {
    return { code: 'STAGING_INVALID' }
  }

  const exists = pathExists(stagingDirectory)
  if (exists === true) return { code: 'STAGING_EXISTS' }
  if (exists === null) return { code: 'STAGING_INVALID' }
  if (pathsOverlap(stagingDirectory, backupDirectory)) return { code: 'STAGING_INVALID' }

  const parentPath = path.dirname(stagingDirectory)
  const parentChain = readOrdinaryDirectoryChain(parentPath)
  if (!parentChain) return { code: 'STAGING_INVALID' }

  return {
    parentPath,
    parentChain,
  }
}

function readInput(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null
    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return null

    const keys = Reflect.ownKeys(input)
    if (keys.some((key) => typeof key !== 'string')) return null
    if (
      keys.length < 2 ||
      keys.length > 3 ||
      !keys.includes('backupDirectory') ||
      !keys.includes('stagingDirectory') ||
      keys.some((key) => !['backupDirectory', 'stagingDirectory', 'signal'].includes(key))
    ) {
      return null
    }

    const backupDirectory = dataValue(input, 'backupDirectory')
    const stagingDirectory = dataValue(input, 'stagingDirectory')
    const signal = dataValue(input, 'signal')
    if (
      !backupDirectory.valid ||
      !stagingDirectory.valid ||
      !backupDirectory.enumerable ||
      !stagingDirectory.enumerable ||
      (keys.includes('signal') && (!signal.valid || !signal.enumerable))
    ) {
      return null
    }

    if (
      !isOrdinaryWindowsAbsolutePath(backupDirectory.value) ||
      !isOrdinaryWindowsAbsolutePath(stagingDirectory.value)
    ) {
      return null
    }

    let parsedSignal
    if (keys.includes('signal')) {
      const NativeAbortSignal = globalThis.AbortSignal
      if (
        !signal.value ||
        typeof NativeAbortSignal !== 'function' ||
        !(signal.value instanceof NativeAbortSignal)
      ) {
        return null
      }
      parsedSignal = signal.value
      if (typeof parsedSignal.aborted !== 'boolean') return null
    }

    return {
      backupDirectory: path.resolve(backupDirectory.value),
      stagingDirectory: path.resolve(stagingDirectory.value),
      signal: parsedSignal,
    }
  } catch (_) {
    return null
  }
}

function signalAborted(signal) {
  if (signal === undefined) return false
  try {
    return signal.aborted === true
  } catch (_) {
    return true
  }
}

function makeFailure(code, stagingCreated) {
  return {
    ok: false,
    code: FAILURE_CODES.has(code) ? code : 'RESTORE_PREPARATION_UNAVAILABLE',
    stagingCreated: stagingCreated === true,
  }
}

function failureCodeFrom(error) {
  try {
    const code = error && error[PREPARATION_FAILURE]
    return typeof code === 'string' && FAILURE_CODES.has(code) ? code : null
  } catch (_) {
    return null
  }
}

function sidecarsAreAbsent(filePath) {
  for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
    const exists = pathExists(filePath + suffix)
    if (exists !== false) return false
  }
  return true
}

function captureSourceFiles(targetPath, snapshotDatabasePath, manifestPath) {
  const target = readOrdinaryFile(targetPath)
  if (!target) return { code: 'INVALID_TARGET' }

  const snapshotDatabase = readOrdinaryFile(snapshotDatabasePath)
  const manifest = readOrdinaryFile(manifestPath)
  if (!snapshotDatabase || !manifest) return { code: 'INVALID_SNAPSHOT' }

  if (!sidecarsAreAbsent(targetPath) || !sidecarsAreAbsent(snapshotDatabasePath)) {
    return { code: 'SOURCE_CHANGED' }
  }

  return {
    files: [target, snapshotDatabase, manifest],
    sidecarPaths: [targetPath, snapshotDatabasePath],
  }
}

function verifySourceFiles(state) {
  if (!sameDirectoryObservation(
    readOrdinaryDirectory(state.snapshotDirectory.path),
    state.snapshotDirectory,
  )) {
    return false
  }

  for (const expected of state.sourceFiles) {
    if (!sameFileObservation(readOrdinaryFile(expected.path), expected)) return false
  }

  return state.sidecarPaths.every(sidecarsAreAbsent)
}

function verifyStage(state) {
  if (!sameDirectoryChain(readOrdinaryDirectoryChain(state.parentPath), state.parentChain)) {
    return false
  }
  return sameDirectoryObservation(readOrdinaryDirectory(state.stagingDirectory), state.rootIdentity)
}

function closeSourceLeases(state) {
  let closeFailed = false

  for (const lease of state.leases) {
    if (lease.closeAttempted) continue
    lease.closeAttempted = true

    try {
      if (lease.database.open === true) {
        if (typeof lease.database.close !== 'function') {
          closeFailed = true
        } else {
          lease.database.close()
        }
      }
    } catch (_) {
      closeFailed = true
    }
  }

  return closeFailed
}

function createTargetInspector(Database, targetPath) {
  return createDatabaseRestoreTargetInspector({
    Database,
    resolveDatabasePath: () => targetPath,
  })
}

function createSnapshotSource(Database, databasePath) {
  return createDatabaseSnapshotSourceFactory({
    Database,
    resolveDatabasePath: () => databasePath,
  })
}

function openSourceLease(state, openDatabaseSnapshotSource) {
  const database = openDatabaseSnapshotSource()
  if (!database || (typeof database !== 'object' && typeof database !== 'function')) {
    throw preparationError('SOURCE_OPEN_FAILED')
  }
  const lease = { database, closeAttempted: false }
  state.leases.push(lease)
  if (database.open !== true) throw preparationError('SOURCE_OPEN_FAILED')
  return database
}

function backupOptions(database, targetDirectory, dependencies) {
  const options = { database, targetDirectory }
  if (dependencies.hasNowFn) options.nowFn = dependencies.nowFn
  return options
}

async function performPreparation(input, dependencies, state) {
  let snapshotInspection
  try {
    snapshotInspection = inspectDatabaseSnapshotBackup({
      backupDirectory: input.backupDirectory,
    })
  } catch (_) {
    return makeFailure('INVALID_SNAPSHOT', state.stagingCreated)
  }
  if (!snapshotInspection || snapshotInspection.ok !== true) {
    return makeFailure('INVALID_SNAPSHOT', state.stagingCreated)
  }

  const snapshotDirectory = readOrdinaryDirectory(input.backupDirectory)
  if (!snapshotDirectory) return makeFailure('INVALID_SNAPSHOT', state.stagingCreated)
  if (pathsOverlap(input.stagingDirectory, snapshotDirectory.canonicalPath)) {
    return makeFailure('STAGING_INVALID', state.stagingCreated)
  }

  const snapshotDatabasePath = path.join(snapshotDirectory.canonicalPath, 'database.db')
  const manifestPath = path.join(snapshotDirectory.canonicalPath, 'manifest.json')

  let targetPath
  try {
    targetPath = dependencies.resolveDatabasePath()
  } catch (_) {
    return makeFailure('INVALID_TARGET', state.stagingCreated)
  }
  if (!isOrdinaryWindowsAbsolutePath(targetPath)) {
    return makeFailure('INVALID_TARGET', state.stagingCreated)
  }
  targetPath = path.resolve(targetPath)
  if (pathsOverlap(input.stagingDirectory, targetPath)) {
    return makeFailure('STAGING_INVALID', state.stagingCreated)
  }

  let targetInspection
  let selectedDatabaseInspection
  try {
    targetInspection = createTargetInspector(dependencies.Database, targetPath).inspect()
  } catch (_) {
    return makeFailure('INVALID_TARGET', state.stagingCreated)
  }
  if (!targetInspection || targetInspection.ok !== true || targetInspection.restoreReady !== false) {
    return makeFailure('INVALID_TARGET', state.stagingCreated)
  }

  try {
    selectedDatabaseInspection = createTargetInspector(
      dependencies.Database,
      snapshotDatabasePath,
    ).inspect()
  } catch (_) {
    return makeFailure('INVALID_SNAPSHOT', state.stagingCreated)
  }
  if (
    !selectedDatabaseInspection ||
    selectedDatabaseInspection.ok !== true ||
    selectedDatabaseInspection.restoreReady !== false
  ) {
    return makeFailure('INVALID_SNAPSHOT', state.stagingCreated)
  }

  const sources = captureSourceFiles(targetPath, snapshotDatabasePath, manifestPath)
  if (sources.code) return makeFailure(sources.code, state.stagingCreated)
  state.sourceFiles = sources.files
  state.sidecarPaths = sources.sidecarPaths
  state.snapshotDirectory = snapshotDirectory

  if (!sameDirectoryChain(readOrdinaryDirectoryChain(state.parentPath), state.parentChain)) {
    return makeFailure('STAGING_CHANGED', state.stagingCreated)
  }

  if (signalAborted(input.signal)) return makeFailure('CANCELLED', state.stagingCreated)

  let targetSource
  let selectedSource
  try {
    targetSource = createSnapshotSource(dependencies.Database, targetPath)
    selectedSource = createSnapshotSource(dependencies.Database, snapshotDatabasePath)
    openSourceLease(state, targetSource)
    openSourceLease(state, selectedSource)
  } catch (error) {
    return makeFailure(failureCodeFrom(error) || 'SOURCE_OPEN_FAILED', state.stagingCreated)
  }

  if (signalAborted(input.signal)) return makeFailure('CANCELLED', state.stagingCreated)
  if (!verifySourceFiles(state)) return makeFailure('SOURCE_CHANGED', state.stagingCreated)
  if (!sameDirectoryChain(readOrdinaryDirectoryChain(state.parentPath), state.parentChain)) {
    return makeFailure('STAGING_CHANGED', state.stagingCreated)
  }

  try {
    fs.mkdirSync(input.stagingDirectory, { mode: 0o700 })
    state.stagingCreated = true
  } catch (error) {
    return makeFailure(hasErrorCode(error, 'EEXIST') ? 'STAGING_EXISTS' : 'STAGING_CREATE_FAILED', false)
  }

  state.rootIdentity = readOrdinaryDirectory(input.stagingDirectory)
  if (!state.rootIdentity) return makeFailure('STAGING_CHANGED', state.stagingCreated)
  if (signalAborted(input.signal)) return makeFailure('CANCELLED', state.stagingCreated)
  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)

  let rollbackResult
  let rollbackFailed = false
  try {
    rollbackResult = await createDatabaseSnapshotBackup(
      backupOptions(
        state.leases[0].database,
        path.join(input.stagingDirectory, 'rollback'),
        dependencies,
      ),
    )
  } catch (_) {
    rollbackFailed = true
  }

  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)
  if (rollbackFailed || !rollbackResult || rollbackResult.ok !== true) {
    return makeFailure('ROLLBACK_PREPARATION_FAILED', state.stagingCreated)
  }
  if (!verifySourceFiles(state)) return makeFailure('SOURCE_CHANGED', state.stagingCreated)
  if (signalAborted(input.signal)) return makeFailure('CANCELLED', state.stagingCreated)
  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)

  let candidateResult
  let candidateFailed = false
  try {
    candidateResult = await createDatabaseSnapshotBackup(
      backupOptions(
        state.leases[1].database,
        path.join(input.stagingDirectory, 'candidate'),
        dependencies,
      ),
    )
  } catch (_) {
    candidateFailed = true
  }

  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)
  if (candidateFailed || !candidateResult || candidateResult.ok !== true) {
    return makeFailure('CANDIDATE_PREPARATION_FAILED', state.stagingCreated)
  }
  if (signalAborted(input.signal)) return makeFailure('CANCELLED', state.stagingCreated)
  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)

  if (!hasExpectedDirectoryEntries(input.stagingDirectory, ['candidate', 'rollback'])) {
    return makeFailure('PREPARATION_VERIFICATION_FAILED', state.stagingCreated)
  }
  const rollbackDirectory = path.join(input.stagingDirectory, 'rollback')
  const candidateDirectory = path.join(input.stagingDirectory, 'candidate')
  if (
    !hasExpectedDirectoryEntries(rollbackDirectory, ['database.db', 'manifest.json']) ||
    !hasExpectedDirectoryEntries(candidateDirectory, ['database.db', 'manifest.json'])
  ) {
    return makeFailure('PREPARATION_VERIFICATION_FAILED', state.stagingCreated)
  }

  let rollbackInspection
  let candidateInspection
  try {
    rollbackInspection = inspectDatabaseSnapshotBackup({ backupDirectory: rollbackDirectory })
    candidateInspection = inspectDatabaseSnapshotBackup({ backupDirectory: candidateDirectory })
  } catch (_) {
    return makeFailure('PREPARATION_VERIFICATION_FAILED', state.stagingCreated)
  }

  let currentSchemaVersion
  try {
    currentSchemaVersion = getLatestVersion()
  } catch (_) {
    return makeFailure('PREPARATION_VERIFICATION_FAILED', state.stagingCreated)
  }

  if (
    !Number.isSafeInteger(currentSchemaVersion) ||
    currentSchemaVersion < 1 ||
    !isVerifiedSnapshot(rollbackInspection, currentSchemaVersion) ||
    !isVerifiedSnapshot(candidateInspection, currentSchemaVersion)
  ) {
    return makeFailure('PREPARATION_VERIFICATION_FAILED', state.stagingCreated)
  }

  if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)
  return { prepared: true, schemaVersion: currentSchemaVersion }
}

function hasExpectedDirectoryEntries(directoryPath, expectedNames) {
  try {
    const directory = readOrdinaryDirectory(directoryPath)
    if (!directory) return false

    const entries = fs.readdirSync(directoryPath, { withFileTypes: true })
    const names = entries.map((entry) => entry.name).sort()
    const expected = [...expectedNames].sort()
    if (names.length !== expected.length || names.some((name, index) => name !== expected[index])) {
      return false
    }

    return entries.every((entry) => {
      if (expectedNames.includes('candidate') || expectedNames.includes('rollback')) {
        return entry.isDirectory() && !entry.isSymbolicLink()
      }
      return entry.isFile() && !entry.isSymbolicLink()
    })
  } catch (_) {
    return false
  }
}

function isVerifiedSnapshot(result, schemaVersion) {
  try {
    return Boolean(
      result &&
      result.ok === true &&
      result.verification === 'database-only' &&
      result.restoreReady === false &&
      result.manifest &&
      result.manifest.scope === 'database-only' &&
      result.manifest.schemaVersion === schemaVersion,
    )
  } catch (_) {
    return false
  }
}

async function prepare(input, dependencies) {
  if (process.platform !== 'win32') return makeFailure('UNSUPPORTED_PLATFORM', false)

  const parsedInput = readInput(input)
  if (!parsedInput) return makeFailure('INVALID_ARGUMENT', false)
  if (signalAborted(parsedInput.signal)) return makeFailure('CANCELLED', false)

  const stageValidation = validateStageDirectory(
    parsedInput.stagingDirectory,
    parsedInput.backupDirectory,
  )
  if (stageValidation.code) return makeFailure(stageValidation.code, false)

  const state = {
    stagingDirectory: parsedInput.stagingDirectory,
    parentPath: stageValidation.parentPath,
    parentChain: stageValidation.parentChain,
    rootIdentity: null,
    stagingCreated: false,
    leases: [],
    sourceFiles: [],
    sidecarPaths: [],
    snapshotDirectory: null,
  }

  let result
  try {
    result = await performPreparation(parsedInput, dependencies, state)
  } catch (error) {
    result = makeFailure(failureCodeFrom(error) || 'RESTORE_PREPARATION_UNAVAILABLE', state.stagingCreated)
  }

  const closeFailed = closeSourceLeases(state)
  if (closeFailed) return makeFailure('SOURCE_CLOSE_FAILED', state.stagingCreated)

  if (result && result.prepared === true) {
    if (!verifyStage(state)) return makeFailure('STAGING_CHANGED', state.stagingCreated)
    if (!verifySourceFiles(state)) return makeFailure('SOURCE_CHANGED', state.stagingCreated)
    if (signalAborted(parsedInput.signal)) return makeFailure('CANCELLED', state.stagingCreated)
    return {
      ok: true,
      schemaVersion: result.schemaVersion,
      verification: 'database-only-preparation',
      restoreReady: false,
    }
  }

  if (result && result.ok === false && FAILURE_CODES.has(result.code)) return result
  return makeFailure('RESTORE_PREPARATION_UNAVAILABLE', state.stagingCreated)
}

function createDatabaseRestorePreparation(dependencies) {
  const normalizedDependencies = readDependencies(dependencies)
  return {
    prepare(input) {
      return prepare(input, normalizedDependencies)
    },
  }
}

module.exports = { createDatabaseRestorePreparation }
