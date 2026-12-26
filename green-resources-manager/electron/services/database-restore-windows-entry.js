'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const REQUEST_TTL_MS = 300000
const ACTIVE_FIELDS = ['formatVersion', 'kind', 'requestId']
const SEAL_FIELDS = [
  'version', 'kind', 'requestId', 'targetDatabasePath', 'stagingDirectoryPath',
  'schemaVersion', 'sourceManifest', 'sourceManifestSha256', 'sourceDatabaseSha256',
  'snapshotManifest', 'snapshotManifestSha256', 'snapshotDatabaseSha256',
]
const ADMISSION_FIELDS = [
  'version', 'kind', 'requestId', 'targetDatabasePath', 'stagingDirectoryPath',
  'schemaVersion', 'phase', 'outcome', 'bootId', 'pid', 'verification',
]
const RESULT_FIELDS = [
  'version', 'kind', 'requestId', 'phase', 'outcome', 'schemaVersion',
  'bootId', 'pid', 'verification',
]
const ACK_FIELDS = [
  'version', 'kind', 'initiatingRequestId', 'requestId', 'outcome',
]
const MANIFEST_FIELDS = [
  'format', 'formatVersion', 'scope', 'schemaVersion', 'databaseFile', 'createdAt',
]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const SHA256 = /^[0-9a-f]{64}$/
const MAX_MANIFEST_BYTES = 16 * 1024

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function captureExact(value, fields) {
  try {
    if (!isPlainObject(value)) return null
    const keys = Reflect.ownKeys(value)
    if (keys.length !== fields.length || keys.some(key => typeof key !== 'string' || !fields.includes(key))) return null
    const output = Object.create(null)
    for (const field of fields) {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      if (!descriptor || descriptor.enumerable !== true || !Object.hasOwn(descriptor, 'value')) return null
      output[field] = descriptor.value
    }
    return output
  } catch (_) {
    return null
  }
}

function samePath(left, right, platform) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  let first
  let second
  if (platform === 'win32') {
    first = path.win32.normalize(left).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
    second = path.win32.normalize(right).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase()
  } else {
    first = path.resolve(left)
    second = path.resolve(right)
  }
  return first === second
}

function requirePlainPath(value, platform) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || value.includes('\u0000')) {
    fail('RESTORE_PATH_INVALID')
  }
  const parser = platform === 'win32' ? path.win32 : path
  if (!parser.isAbsolute(value)) fail('RESTORE_PATH_INVALID')
  const absolute = parser.resolve(value)
  if (platform === 'win32') {
    const root = path.win32.parse(absolute).root
    if (root.length !== 3 || root.startsWith('\\\\')) fail('RESTORE_PATH_INVALID')
  }
  return absolute
}

function statKey(stat) {
  return [
    String(stat.dev), String(stat.ino), String(stat.size), String(stat.mode),
    String(stat.mtimeNs === undefined ? stat.mtimeMs : stat.mtimeNs),
    String(stat.ctimeNs === undefined ? stat.ctimeMs : stat.ctimeNs), String(stat.nlink),
  ].join(':')
}

function samePathIdentity(before, after) {
  return before && after && statKey(before) === statKey(after)
}

function statPathIfPresent(fsModule, filePath) {
  try {
    return fsModule.lstatSync(filePath, { bigint: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    fail('RESTORE_PATH_UNAVAILABLE')
  }
}

function assertOrdinaryDirectory(fsModule, pathModule, directoryPath, platform) {
  const absolute = requirePlainPath(directoryPath, platform)
  const parser = platform === 'win32' ? path.win32 : pathModule
  const root = parser.parse(absolute).root
  if (!root) fail('RESTORE_DIRECTORY_INVALID')
  const checkOne = current => {
    let stat
    try { stat = fsModule.lstatSync(current) } catch (_) { fail('RESTORE_DIRECTORY_INVALID') }
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('RESTORE_DIRECTORY_INVALID')
    let real
    try { real = (fsModule.realpathSync.native || fsModule.realpathSync)(current) } catch (_) {
      fail('RESTORE_DIRECTORY_INVALID')
    }
    if (!samePath(real, current, platform)) fail('RESTORE_DIRECTORY_INVALID')
  }
  checkOne(root)
  const segments = absolute.slice(root.length).split(/[\\/]+/).filter(Boolean)
  let current = root
  for (const segment of segments) {
    current = parser.join(current, segment)
    checkOne(current)
  }
  return absolute
}

function assertOrdinaryFile(fsModule, pathModule, filePath, platform) {
  const absolute = requirePlainPath(filePath, platform)
  assertOrdinaryDirectory(fsModule, pathModule, pathModule.dirname(absolute), platform)
  let stat
  try { stat = fsModule.lstatSync(absolute, { bigint: true }) } catch (_) { fail('RESTORE_FILE_INVALID') }
  if (!stat.isFile() || stat.isSymbolicLink()) fail('RESTORE_FILE_INVALID')
  let real
  try { real = (fsModule.realpathSync.native || fsModule.realpathSync)(absolute) } catch (_) {
    fail('RESTORE_FILE_INVALID')
  }
  if (!samePath(real, absolute, platform)) fail('RESTORE_FILE_INVALID')
  return { path: absolute, stat }
}

function readStableFile(fsModule, pathModule, filePath, platform, maxBytes = Number.MAX_SAFE_INTEGER, includeBytes = false) {
  const checked = assertOrdinaryFile(fsModule, pathModule, filePath, platform)
  if (checked.stat.size > BigInt(maxBytes)) fail('RESTORE_FILE_TOO_LARGE')
  const noFollow = fsModule.constants.O_NOFOLLOW || 0
  let descriptor
  let operationError = null
  let digest
  let bytes = null
  const hash = crypto.createHash('sha256')
  const size = Number(checked.stat.size)
  const buffer = Buffer.alloc(64 * 1024)
  try {
    descriptor = fsModule.openSync(checked.path, fsModule.constants.O_RDONLY | noFollow)
    const openedBefore = fsModule.fstatSync(descriptor, { bigint: true })
    if (!openedBefore.isFile() || !samePathIdentity(checked.stat, openedBefore)) fail('RESTORE_FILE_CHANGED')
  if (includeBytes) bytes = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      const requested = Math.min(buffer.length, size - offset)
      const count = fsModule.readSync(descriptor, buffer, 0, requested, offset)
      if (!Number.isSafeInteger(count) || count <= 0 || count > requested) fail('RESTORE_FILE_READ_FAILED')
      hash.update(buffer.subarray(0, count))
      if (bytes) buffer.copy(bytes, offset, 0, count)
      offset += count
    }
    const openedAfter = fsModule.fstatSync(descriptor, { bigint: true })
    if (!samePathIdentity(openedBefore, openedAfter)) fail('RESTORE_FILE_CHANGED')
  } catch (error) {
    operationError = error
  }
  if (descriptor !== undefined) {
    try { fsModule.closeSync(descriptor) } catch (_) { operationError = new Error('RESTORE_FILE_CLOSE_FAILED') }
  }
  if (operationError) {
    if (operationError.code && /^RESTORE_[A-Z0-9_]+$/.test(operationError.code)) throw operationError
    fail('RESTORE_FILE_READ_FAILED')
  }
  const after = assertOrdinaryFile(fsModule, pathModule, checked.path, platform)
  if (!samePathIdentity(checked.stat, after.stat)) fail('RESTORE_FILE_CHANGED')
  digest = hash.digest('hex')
  return { sha256: digest, bytes, identity: statKey(after.stat) }
}

function captureManifest(value) {
  const manifest = captureExact(value, MANIFEST_FIELDS)
  if (!manifest || manifest.format !== 'grm-database-snapshot' || manifest.formatVersion !== 1 ||
      manifest.scope !== 'database-only' || !Number.isSafeInteger(manifest.schemaVersion) ||
      manifest.schemaVersion < 0 || manifest.databaseFile !== 'database.db' ||
      typeof manifest.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(manifest.createdAt)) {
    return null
  }
  return {
    format: manifest.format,
    formatVersion: manifest.formatVersion,
    scope: manifest.scope,
    schemaVersion: manifest.schemaVersion,
    databaseFile: manifest.databaseFile,
    createdAt: manifest.createdAt,
  }
}

function sameManifest(left, right) {
  const first = captureManifest(left)
  const second = captureManifest(right)
  return Boolean(first && second && MANIFEST_FIELDS.every(field => first[field] === second[field]))
}

function parseOwnedJson(bytes, fields) {
  if (!Buffer.isBuffer(bytes)) fail('RESTORE_RECORD_INVALID')
  let value
  try { value = JSON.parse(bytes.toString('utf8')) } catch (_) { fail('RESTORE_RECORD_INVALID') }
  const captured = captureExact(value, fields)
  if (!captured) fail('RESTORE_RECORD_INVALID')
  let canonical
  try { canonical = Buffer.from(JSON.stringify(captured), 'utf8') } catch (_) { fail('RESTORE_RECORD_INVALID') }
  if (!canonical.equals(bytes)) fail('RESTORE_RECORD_INVALID')
  return captured
}

function checkOwnerResult(result, code) {
  if (!result || typeof result !== 'object' || result.ok !== true) fail(result && result.code || code)
  return result
}

function readOwnedFile(owner, filePath) {
  const captured = checkOwnerResult(owner.captureRegularFile(filePath), 'RESTORE_FILE_UNAVAILABLE')
  if (!captured.identity) fail('RESTORE_FILE_UNAVAILABLE')
  const read = checkOwnerResult(owner.readSmallFile(captured.identity), 'RESTORE_FILE_UNAVAILABLE')
  if (!Buffer.isBuffer(read.bytes)) fail('RESTORE_FILE_UNAVAILABLE')
  checkOwnerResult(owner.verifyCapturedFile(captured.identity), 'RESTORE_FILE_CHANGED')
  return { identity: captured.identity, bytes: read.bytes }
}

function writeOwnedFile(owner, filePath, bytes) {
  const written = checkOwnerResult(owner.writeExclusiveFlushed(filePath, bytes), 'RESTORE_FILE_WRITE_FAILED')
  if (written.fileFlushed !== true || !written.identity) fail('RESTORE_FILE_WRITE_FAILED')
  const readback = checkOwnerResult(owner.readSmallFile(written.identity), 'RESTORE_FILE_READBACK_FAILED')
  if (!Buffer.isBuffer(readback.bytes) || !readback.bytes.equals(bytes)) fail('RESTORE_FILE_READBACK_FAILED')
  checkOwnerResult(owner.verifyCapturedFile(written.identity), 'RESTORE_FILE_CHANGED')
  return written.identity
}

function fileExists(fsModule, filePath) {
  return statPathIfPresent(fsModule, filePath) !== null
}

function canonicalUuid(value) {
  return typeof value === 'string' && UUID.test(value)
}

function isLegalTerminalTuple(phase, outcome) {
  return (phase === 'committed' && outcome === 'restored') ||
    (phase === 'rolled-back' && outcome === 'rolled-back') ||
    (phase === 'original-preserved' && outcome === null)
}

function isOriginalPreservedTuple(record) {
  return Boolean(record && record.phase === 'original-preserved' && record.outcome === null)
}

function defaultFailureNotice(code) {
  try {
    const electron = require('electron')
    const dialog = electron && electron.dialog
    if (dialog && typeof dialog.showErrorBox === 'function') {
      dialog.showErrorBox('数据库恢复未完成', `数据库恢复流程未能确认完成（${code}）。`)
      return true
    }
  } catch (_) {}
  return false
}

function createWindowsRestoreEntry(dependencies = {}) {
  const services = {
    fs: dependencies.fs || fs,
    path: dependencies.path || path,
    platform: dependencies.platform || (() => process.platform),
    env: dependencies.env || (() => process.env),
    cwd: dependencies.cwd || (() => process.cwd()),
    nowMs: dependencies.nowMs || (() => Date.now()),
    randomUUID: dependencies.randomUUID || (() => crypto.randomUUID()),
    pid: dependencies.pid || (() => process.pid),
    getContext: dependencies.getContext || null,
    resolveBootLocation: dependencies.resolveDatabaseBootLocation || (context =>
      require('./database-snapshot-source').resolveDatabaseBootLocation(context)),
    resolveRestoreTarget: dependencies.resolveDatabaseRestoreTargetPath || (context =>
      require('./database-snapshot-source').resolveDatabaseRestoreTargetPath(context)),
    createSnapshotSourceFactory: dependencies.createDatabaseSnapshotSourceFactory || (options =>
      require('./database-snapshot-source').createDatabaseSnapshotSourceFactory(options)),
    createWindowsFiles: dependencies.createDatabaseRestoreWindowsFiles || (options =>
      require('./database-restore-windows-files').createDatabaseRestoreWindowsFiles(options)),
    inspectSnapshot: dependencies.inspectDatabaseSnapshotBackup || (options =>
      require('./database-snapshot-inspection').inspectDatabaseSnapshotBackup(options)),
    createSnapshotBackup: dependencies.createDatabaseSnapshotBackup || (options =>
      require('./database-snapshot-backup').createDatabaseSnapshotBackup(options)),
    publishRequest: dependencies.publishDatabaseRestoreRequestFile || (input =>
      require('./database-restore-request-file').publishDatabaseRestoreRequestFile(input)),
    disarmRequest: dependencies.disarmDatabaseRestoreRequestFile || (receipt =>
      require('./database-restore-request-file').disarmDatabaseRestoreRequestFile(receipt)),
    claimRequest: dependencies.claimDatabaseRestoreRequestFile || (input =>
      require('./database-restore-request-file').claimDatabaseRestoreRequestFile(input)),
    decodeRequest: dependencies.decodeDatabaseRestoreRequestMetadata || ((text, expected) =>
      require('./database-restore-request-codec').decodeDatabaseRestoreRequestMetadata(text, expected)),
    createWindowsOwners: dependencies.createDatabaseRestoreWindowsOwners || (options =>
      require('./database-restore-windows-owners').createDatabaseRestoreWindowsOwners(options)),
    waitForRendererReady: dependencies.waitForRendererReady || ((webContents, timeoutMs) =>
      require('./database-restore-startup').waitForRendererReady(webContents, timeoutMs)),
    Database: dependencies.Database || null,
    assertTransferClear: dependencies.assertTransferClear || (() => {}),
    showFailureNotice: dependencies.showFailureNotice || defaultFailureNotice,
  }

  const state = {
    started: false,
    app: null,
    lockHeld: false,
    focusPending: false,
    mainHandlersReady: false,
    loadMainCalled: false,
    mainLoadCompleted: false,
    normalPlan: null,
    restoreBoot: null,
    mainWindow: null,
    requestController: null,
    generation: 0,
    preparing: null,
    pendingIntent: null,
  }

  function currentPlatform() {
    try { return services.platform() } catch (_) { return 'unknown' }
  }

  function getContext() {
    if (services.getContext) return services.getContext()
    const env = services.env()
    const tempDataRoot = Object.prototype.hasOwnProperty.call(env, 'GRM_TEMP_DATA_ROOT')
      ? env.GRM_TEMP_DATA_ROOT
      : null
    return {
      testDatabasePath: null,
      testMode: env.VITEST === 'true' || env.NODE_ENV === 'test',
      tempDataRoot,
      smokeMode: env.GRM_SMOKE_TEST === '1',
      cwd: services.cwd(),
    }
  }

  function resolveLocation() {
    let location
    try { location = services.resolveBootLocation(getContext()) } catch (_) { fail('SOURCE_UNAVAILABLE') }
    const captured = captureExact(location, [
      'selectionKind', 'targetDatabasePath', 'saveDataDirectory', 'selectedParentDirectory',
      'saveDataState', 'databaseState',
    ])
    if (!captured || !['default', 'custom', 'temporary', 'explicit-test'].includes(captured.selectionKind) ||
        !['present', 'absent'].includes(captured.saveDataState) ||
        !['present', 'absent'].includes(captured.databaseState)) fail('SOURCE_UNAVAILABLE')
    const platform = currentPlatform()
    captured.targetDatabasePath = requirePlainPath(captured.targetDatabasePath, platform)
    captured.saveDataDirectory = requirePlainPath(captured.saveDataDirectory, platform)
    captured.selectedParentDirectory = requirePlainPath(captured.selectedParentDirectory, platform)
    return Object.freeze(captured)
  }

  function sameLocation(left, right) {
    return left && right && left.selectionKind === right.selectionKind &&
      samePath(left.targetDatabasePath, right.targetDatabasePath, currentPlatform()) &&
      samePath(left.saveDataDirectory, right.saveDataDirectory, currentPlatform()) &&
      samePath(left.selectedParentDirectory, right.selectedParentDirectory, currentPlatform())
  }

  function getDatabaseConstructor() {
    return services.Database || require('better-sqlite3')
  }

  function ensureChildDirectory(parentPath, childPath, allowExisting) {
    const platform = currentPlatform()
    const parser = platform === 'win32' ? path.win32 : services.path
    const parent = assertOrdinaryDirectory(services.fs, services.path, parentPath, platform)
    const expected = parser.join(parent, parser.basename(childPath))
    if (!samePath(expected, childPath, platform)) fail('RESTORE_DIRECTORY_INVALID')
    const existing = statPathIfPresent(services.fs, expected)
    if (existing === null) {
      try { services.fs.mkdirSync(expected, { mode: 0o700 }) } catch (error) {
        if (!allowExisting || !error || error.code !== 'EEXIST') fail('RESTORE_DIRECTORY_CREATE_FAILED')
      }
    } else if (!allowExisting) {
      fail('RESTORE_SESSION_EXISTS')
    }
    return assertOrdinaryDirectory(services.fs, services.path, expected, platform)
  }

  function ensureSaveDataDirectory(location) {
    const platform = currentPlatform()
    let current = resolveLocation()
    if (!sameLocation(location, current)) fail('RESTORE_TARGET_CHANGED')
    if (current.saveDataState === 'absent') {
      if (current.selectionKind === 'explicit-test' ||
          !samePath((platform === 'win32' ? path.win32 : services.path).dirname(current.saveDataDirectory),
            current.selectedParentDirectory, platform) ||
          (platform === 'win32' ? path.win32 : services.path).basename(current.saveDataDirectory).toLowerCase() !== 'savedata') {
        fail('RESTORE_TARGET_UNAVAILABLE')
      }
      ensureChildDirectory(current.selectedParentDirectory, current.saveDataDirectory, true)
      current = resolveLocation()
      if (!sameLocation(location, current) || current.saveDataState !== 'present') fail('RESTORE_TARGET_CHANGED')
    }
    assertOrdinaryDirectory(services.fs, services.path, current.saveDataDirectory, platform)
    return current
  }

  function makeFilesOwner(rootDirectory) {
    try { return services.createWindowsFiles({ rootDirectory }) } catch (_) { fail('RESTORE_FILE_OWNER_UNAVAILABLE') }
  }

  function pathsFor(location, requestId) {
    const platform = currentPlatform()
    const join = platform === 'win32' ? path.win32.join : services.path.join
    const restoreRoot = join(location.saveDataDirectory, '.database-restores')
    const requestsDirectory = join(restoreRoot, 'requests')
    const sessionDirectory = join(restoreRoot, requestId)
    return Object.freeze({
      restoreRoot,
      requestsDirectory,
      activePath: join(restoreRoot, 'active.json'),
      sessionDirectory,
      snapshotDirectory: join(sessionDirectory, 'snapshot'),
      stagingDirectory: join(sessionDirectory, 'work'),
      sealPath: join(sessionDirectory, 'snapshot-seal.json'),
      admissionPath: join(sessionDirectory, 'main-write-admission.json'),
      resultPath: join(sessionDirectory, 'result.json'),
      acknowledgmentPath: join(sessionDirectory, 'result-notified.json'),
      requestPath: join(requestsDirectory, requestId + '.request.json'),
      claimPath: join(requestsDirectory, requestId + '.claimed'),
    })
  }

  function readActive(location, owner) {
    if (location.saveDataState !== 'present') return null
    const platform = currentPlatform()
    const join = platform === 'win32' ? path.win32.join : services.path.join
    const root = join(location.saveDataDirectory, '.database-restores')
    const rootStat = statPathIfPresent(services.fs, root)
    if (rootStat === null) return null
    assertOrdinaryDirectory(services.fs, services.path, root, platform)
    const activePath = join(root, 'active.json')
    const activeStat = statPathIfPresent(services.fs, activePath)
    if (activeStat === null) return null
    if (!activeStat.isFile() || activeStat.isSymbolicLink()) fail('RESTORE_ACTIVE_INVALID')
    const activeOwner = owner || makeFilesOwner(location.saveDataDirectory)
    const captured = readOwnedFile(activeOwner, activePath)
    const record = parseOwnedJson(captured.bytes, ACTIVE_FIELDS)
    if (record.formatVersion !== 1 || record.kind !== 'grm-windows-database-restore-active' ||
        !canonicalUuid(record.requestId)) fail('RESTORE_ACTIVE_INVALID')
    return { record, identity: captured.identity, path: activePath, owner: activeOwner }
  }

  function assertActiveCurrent(active, requestId) {
    if (!active || !active.identity || active.record.requestId !== requestId) fail('RESTORE_ACTIVE_CHANGED')
    checkOwnerResult(active.owner.verifyCapturedFile(active.identity), 'RESTORE_ACTIVE_CHANGED')
    const current = readOwnedFile(active.owner, active.path)
    if (!current.identity || !sameJsonRecord(parseOwnedJson(current.bytes, ACTIVE_FIELDS), active.record, ACTIVE_FIELDS)) {
      fail('RESTORE_ACTIVE_CHANGED')
    }
    return current
  }

  function sameJsonRecord(left, right, fields) {
    return fields.every(field => left[field] === right[field])
  }

  function sameJsonValue(left, right) {
    try { return JSON.stringify(left) === JSON.stringify(right) } catch (_) { return false }
  }

  function makeActiveRecord(requestId) {
    return { formatVersion: 1, kind: 'grm-windows-database-restore-active', requestId }
  }

  function readAdmission(owner, paths, expected) {
    if (!fileExists(services.fs, paths.admissionPath)) return null
    const captured = readOwnedFile(owner, paths.admissionPath)
    const record = parseOwnedJson(captured.bytes, ADMISSION_FIELDS)
    if (record.version !== 1 || record.kind !== 'grm-windows-main-write-admission' ||
        record.requestId !== expected.requestId ||
        !samePath(record.targetDatabasePath, expected.targetDatabasePath, currentPlatform()) ||
        !samePath(record.stagingDirectoryPath, paths.stagingDirectory, currentPlatform()) ||
        !Number.isSafeInteger(record.schemaVersion) || record.schemaVersion < 0 ||
        (expected.schemaVersion !== null && record.schemaVersion !== expected.schemaVersion) ||
        !isLegalTerminalTuple(record.phase, record.outcome) ||
        !canonicalUuid(record.bootId) || !Number.isSafeInteger(record.pid) || record.pid < 1 ||
        record.verification !== 'windows-main-write-admission') fail('RESTORE_ADMISSION_INVALID')
    return { record, identity: captured.identity }
  }

  function readResult(owner, paths, admission) {
    if (!fileExists(services.fs, paths.resultPath)) return null
    const captured = readOwnedFile(owner, paths.resultPath)
    const result = parseOwnedJson(captured.bytes, RESULT_FIELDS)
    const expectedOutcome = admission.record.outcome
    const expectedPhase = admission.record.phase
    if (result.version !== 1 || result.kind !== 'grm-windows-database-restore-result' ||
        result.requestId !== admission.record.requestId || result.phase !== expectedPhase ||
        result.outcome !== expectedOutcome || !isLegalTerminalTuple(result.phase, result.outcome) ||
        result.schemaVersion !== admission.record.schemaVersion || !canonicalUuid(result.bootId) ||
        !Number.isSafeInteger(result.pid) || result.pid < 1 ||
        result.verification !== 'windows-main-ready') fail('RESTORE_RESULT_INVALID')
    return { record: result, identity: captured.identity }
  }

  function readAcknowledgment(owner, paths, result) {
    if (!fileExists(services.fs, paths.acknowledgmentPath)) return null
    const captured = readOwnedFile(owner, paths.acknowledgmentPath)
    const acknowledgment = parseOwnedJson(captured.bytes, ACK_FIELDS)
    const expectedKind = isOriginalPreservedTuple(result)
      ? 'grm-windows-restore-failure-notified'
      : 'grm-windows-restore-result-notified'
    if (!isLegalTerminalTuple(result.phase, result.outcome) ||
        acknowledgment.version !== 1 || acknowledgment.kind !== expectedKind ||
        acknowledgment.initiatingRequestId !== result.requestId ||
        acknowledgment.requestId !== result.requestId || acknowledgment.outcome !== result.outcome) {
      fail('RESTORE_ACKNOWLEDGMENT_INVALID')
    }
    return { record: acknowledgment, identity: captured.identity }
  }

  function verifyRetiredActive(restoreBoot) {
    if (!restoreBoot.retiredActiveIdentity || !restoreBoot.retiredActivePath) return false
    const verified = restoreBoot.owner.verifyCapturedFile(restoreBoot.retiredActiveIdentity)
    return Boolean(verified && verified.ok === true)
  }

  function retirePriorAcknowledgedActive(restoreBoot) {
    if (!restoreBoot || !restoreBoot.result) fail('RESTORE_RESULT_UNAVAILABLE')
    if (restoreBoot.retiredActiveIdentity) {
      if (verifyRetiredActive(restoreBoot)) return { ok: true, alreadyRetired: true }
      fail('RESTORE_ACTIVE_RETIREMENT_FAILED')
    }
    const acknowledgment = readAcknowledgment(restoreBoot.owner, restoreBoot.paths, restoreBoot.result.record)
    if (!acknowledgment) fail('RESTORE_ACKNOWLEDGMENT_MISSING')
    const resultRead = readOwnedFile(restoreBoot.owner, restoreBoot.paths.resultPath)
    const resultRecord = parseOwnedJson(resultRead.bytes, RESULT_FIELDS)
    if (!sameJsonRecord(resultRecord, restoreBoot.result.record, RESULT_FIELDS)) fail('RESTORE_RESULT_CHANGED')
    assertActiveCurrent(restoreBoot.active, restoreBoot.requestId)
    const retiredPath = (currentPlatform() === 'win32' ? path.win32 : services.path).join(
      restoreBoot.paths.restoreRoot,
      `active-retired-${restoreBoot.requestId}.json`,
    )
    const moved = restoreBoot.owner.movePreservingNoReplace(restoreBoot.active.identity, retiredPath)
    checkOwnerResult(moved, 'RESTORE_ACTIVE_RETIREMENT_FAILED')
    if (!moved.identity) fail('RESTORE_ACTIVE_RETIREMENT_FAILED')
    restoreBoot.retiredActiveIdentity = moved.identity
    restoreBoot.retiredActivePath = retiredPath
    checkOwnerResult(restoreBoot.owner.verifyCapturedFile(moved.identity), 'RESTORE_ACTIVE_RETIREMENT_FAILED')
    return { ok: true }
  }

  function retireAcknowledgedActive(restoreBoot) {
    if (!restoreBoot || !restoreBoot.result || !restoreBoot.readyForOutcome || !restoreBoot.bootValid) {
      fail('RESTORE_OUTCOME_NOT_READY')
    }
    const result = retirePriorAcknowledgedActive(restoreBoot)
    if (!state.normalPlan) {
      state.normalPlan = {
        location: restoreBoot.location,
        owner: restoreBoot.owner,
        normalFactoryCalls: 0,
        factoryOpenedPath: restoreBoot.factoryOpenedPath,
        databaseFactory: null,
      }
    }
    return result
  }

  function makeContext() {
    const context = getContext()
    const keys = ['testDatabasePath', 'testMode', 'tempDataRoot', 'smokeMode', 'cwd']
    const captured = captureExact(context, keys)
    if (!captured) fail('SOURCE_UNAVAILABLE')
    return captured
  }

  function captureExternalSnapshot(snapshotDirectory) {
    const platform = currentPlatform()
    const absoluteDirectory = requirePlainPath(snapshotDirectory, platform)
    const inspection = services.inspectSnapshot({ backupDirectory: absoluteDirectory })
    if (!inspection || inspection.ok !== true || inspection.verification !== 'database-only' ||
        inspection.restoreReady !== false) fail(inspection && inspection.code || 'SNAPSHOT_UNAVAILABLE')
    const manifest = captureManifest(inspection.manifest)
    if (!manifest) fail('SNAPSHOT_MANIFEST_INVALID')
    const join = platform === 'win32' ? path.win32.join : services.path.join
    const manifestFile = readStableFile(
      services.fs, services.path, join(absoluteDirectory, 'manifest.json'), platform, MAX_MANIFEST_BYTES, true,
    )
    const databaseFile = readStableFile(services.fs, services.path, join(absoluteDirectory, 'database.db'), platform)
    let parsedManifest
    try { parsedManifest = JSON.parse(manifestFile.bytes.toString('utf8')) } catch (_) { fail('SNAPSHOT_MANIFEST_INVALID') }
    if (!sameManifest(parsedManifest, manifest)) fail('SNAPSHOT_CHANGED')
    return Object.freeze({
      manifest,
      manifestSha256: manifestFile.sha256,
      databaseSha256: databaseFile.sha256,
      manifestIdentity: manifestFile.identity,
      databaseIdentity: databaseFile.identity,
    })
  }

  function captureOwnedSnapshot(owner, snapshotDirectory) {
    const inspection = services.inspectSnapshot({ backupDirectory: snapshotDirectory })
    if (!inspection || inspection.ok !== true || inspection.verification !== 'database-only' ||
        inspection.restoreReady !== false) fail(inspection && inspection.code || 'SNAPSHOT_UNAVAILABLE')
    const manifest = captureManifest(inspection.manifest)
    if (!manifest) fail('SNAPSHOT_MANIFEST_INVALID')
    const platform = currentPlatform()
    const join = platform === 'win32' ? path.win32.join : services.path.join
    const manifestRead = readOwnedFile(owner, join(snapshotDirectory, 'manifest.json'))
    const databaseRead = checkOwnerResult(
      owner.captureRegularFile(join(snapshotDirectory, 'database.db')),
      'SNAPSHOT_CHANGED',
    )
    if (!databaseRead.identity) fail('SNAPSHOT_CHANGED')
    const manifestText = manifestRead.bytes.toString('utf8')
    let parsedManifest
    try { parsedManifest = JSON.parse(manifestText) } catch (_) { fail('SNAPSHOT_MANIFEST_INVALID') }
    const manifestCaptured = captureManifest(parsedManifest)
    const manifestDigest = checkOwnerResult(owner.digestCapturedFile(manifestRead.identity), 'SNAPSHOT_CHANGED')
    const databaseDigest = checkOwnerResult(owner.digestCapturedFile(databaseRead.identity), 'SNAPSHOT_CHANGED')
    checkOwnerResult(owner.verifyCapturedFile(manifestRead.identity), 'SNAPSHOT_CHANGED')
    checkOwnerResult(owner.verifyCapturedFile(databaseRead.identity), 'SNAPSHOT_CHANGED')
    if (!sameManifest(manifestCaptured, manifest) || typeof manifestDigest.sha256 !== 'string' ||
        !SHA256.test(manifestDigest.sha256) || typeof databaseDigest.sha256 !== 'string' ||
        !SHA256.test(databaseDigest.sha256)) fail('SNAPSHOT_CHANGED')
    return Object.freeze({
      manifest,
      manifestSha256: manifestDigest.sha256,
      databaseSha256: databaseDigest.sha256,
    })
  }

  function verifySeal(owner, paths, expected) {
    const captured = readOwnedFile(owner, paths.sealPath)
    const seal = parseOwnedJson(captured.bytes, SEAL_FIELDS)
    if (seal.version !== 1 || seal.kind !== 'grm-windows-database-restore-snapshot-seal' ||
        seal.requestId !== expected.requestId ||
        !samePath(seal.targetDatabasePath, expected.targetDatabasePath, currentPlatform()) ||
        !samePath(seal.stagingDirectoryPath, paths.stagingDirectory, currentPlatform()) ||
        seal.schemaVersion !== expected.schemaVersion ||
        !SHA256.test(seal.sourceManifestSha256) || !SHA256.test(seal.sourceDatabaseSha256) ||
        !SHA256.test(seal.snapshotManifestSha256) || !SHA256.test(seal.snapshotDatabaseSha256) ||
        !sameManifest(seal.sourceManifest, seal.sourceManifest) ||
        !sameManifest(seal.snapshotManifest, seal.snapshotManifest) ||
        seal.snapshotManifest.schemaVersion !== seal.schemaVersion) fail('RESTORE_SNAPSHOT_SEAL_INVALID')
    const snapshotFacts = captureOwnedSnapshot(owner, paths.snapshotDirectory)
    if (snapshotFacts.manifestSha256 !== seal.snapshotManifestSha256 ||
        snapshotFacts.databaseSha256 !== seal.snapshotDatabaseSha256 ||
        !sameManifest(snapshotFacts.manifest, seal.snapshotManifest)) fail('RESTORE_SNAPSHOT_SEAL_MISMATCH')
    return { record: seal, identity: captured.identity, snapshotFacts }
  }

  function checkActiveSessionArtifacts(paths) {
    const claimExists = fileExists(services.fs, paths.claimPath)
    const workExists = statPathIfPresent(services.fs, paths.stagingDirectory) !== null
    const journalPath = (currentPlatform() === 'win32' ? path.win32 : services.path).join(paths.stagingDirectory, 'journal')
    const journalExists = statPathIfPresent(services.fs, journalPath) !== null
    const admissionExists = fileExists(services.fs, paths.admissionPath)
    const resultExists = fileExists(services.fs, paths.resultPath)
    const acknowledgmentExists = fileExists(services.fs, paths.acknowledgmentPath)
    return { claimExists, workExists, journalExists, admissionExists, resultExists, acknowledgmentExists }
  }

  function makeAdmissionRecord(restoreBoot, phase, outcome) {
    return {
      version: 1,
      kind: 'grm-windows-main-write-admission',
      requestId: restoreBoot.requestId,
      targetDatabasePath: restoreBoot.location.targetDatabasePath,
      stagingDirectoryPath: restoreBoot.paths.stagingDirectory,
      schemaVersion: restoreBoot.schemaVersion,
      phase,
      outcome,
      bootId: services.randomUUID(),
      pid: services.pid(),
      verification: 'windows-main-write-admission',
    }
  }

  function writeAdmission(restoreBoot, phase, outcome) {
    assertActiveCurrent(restoreBoot.active, restoreBoot.requestId)
    const record = makeAdmissionRecord(restoreBoot, phase, outcome)
    const bytes = Buffer.from(JSON.stringify(record), 'utf8')
    const identity = writeOwnedFile(restoreBoot.owner, restoreBoot.paths.admissionPath, bytes)
    restoreBoot.admission = { record, identity }
    restoreBoot.leaseValid = false
    return restoreBoot.admission
  }

  function writeResult(restoreBoot) {
    if (!restoreBoot.admission ||
        !isLegalTerminalTuple(restoreBoot.admission.record.phase, restoreBoot.admission.record.outcome)) {
      fail('RESTORE_ADMISSION_INVALID')
    }
    const result = {
      version: 1,
      kind: 'grm-windows-database-restore-result',
      requestId: restoreBoot.requestId,
      phase: restoreBoot.admission.record.phase,
      outcome: restoreBoot.admission.record.outcome,
      schemaVersion: restoreBoot.schemaVersion,
      bootId: services.randomUUID(),
      pid: services.pid(),
      verification: 'windows-main-ready',
    }
    const bytes = Buffer.from(JSON.stringify(result), 'utf8')
    const identity = writeOwnedFile(restoreBoot.owner, restoreBoot.paths.resultPath, bytes)
    const parsed = parseOwnedJson(bytes, RESULT_FIELDS)
    restoreBoot.result = { record: parsed, identity }
    return restoreBoot.result
  }

  function verifyExistingResult(restoreBoot) {
    const result = readResult(restoreBoot.owner, restoreBoot.paths, restoreBoot.admission)
    if (!result) return null
    restoreBoot.result = result
    return result
  }

  function revokeBoot(restoreBoot, code) {
    if (!restoreBoot || !restoreBoot.bootValid) return
    restoreBoot.bootValid = false
    restoreBoot.readyForOutcome = false
    restoreBoot.rendererReady = false
    restoreBoot.outcome = null
    if (restoreBoot.readyReject && !restoreBoot.readySettled) {
      restoreBoot.readySettled = true
      restoreBoot.readyReject(new Error(code || 'MAIN_RENDERER_UNAVAILABLE'))
    }
  }

  function createReadyGate(restoreBoot) {
    if (restoreBoot.readyPromise) return restoreBoot.readyPromise
    restoreBoot.readyPromise = new Promise((resolve, reject) => {
      restoreBoot.readyResolve = resolve
      restoreBoot.readyReject = reject
    })
    restoreBoot.readyPromise.catch(() => {})
    return restoreBoot.readyPromise
  }

  function maybeResolveReady(restoreBoot) {
    if (!restoreBoot || restoreBoot.readySettled || !restoreBoot.bootValid ||
        restoreBoot.databaseReady !== true || restoreBoot.handlersReady !== true ||
        restoreBoot.rendererReady !== true) return
    restoreBoot.readySettled = true
    restoreBoot.readyResolve(true)
  }

  function verifyReadyBoot(restoreBoot) {
    if (!restoreBoot || !restoreBoot.bootValid || restoreBoot.databaseReady !== true ||
        restoreBoot.handlersReady !== true || restoreBoot.rendererReady !== true ||
        !restoreBoot.mainWindow || !restoreBoot.mainWindow.webContents ||
        restoreBoot.mainWindow.webContents.isDestroyed()) fail('MAIN_RENDERER_UNAVAILABLE')
    if (!restoreBoot.factoryOpenedPath ||
        !samePath(restoreBoot.factoryOpenedPath, restoreBoot.location.targetDatabasePath, currentPlatform())) {
      fail('MAIN_DATABASE_BINDING_MISMATCH')
    }
    if (!restoreBoot.migrationResult || restoreBoot.migrationResult.ok !== true) fail('MAIN_DATABASE_INITIALIZATION_FAILED')
  }

  function sendOutcomeReady(restoreBoot) {
    const outcome = getWindowsRestoreOutcome()
    if (!outcome || !restoreBoot.mainWindow || !restoreBoot.mainWindow.webContents) return false
    const contents = restoreBoot.mainWindow.webContents
    if (contents.isDestroyed()) return false
    try { contents.send('database-restore-outcome-ready'); return true } catch (_) { return false }
  }

  function verifyOriginalPreservedReady(restoreBoot) {
    if (state.restoreBoot !== restoreBoot || !restoreBoot || !restoreBoot.admission ||
        !isOriginalPreservedTuple(restoreBoot.admission.record) || restoreBoot.bootValid !== true ||
        restoreBoot.failureTerminalAttempted !== true) fail('RESTORE_FAILURE_TERMINAL_UNAVAILABLE')
    verifyReadyBoot(restoreBoot)
    if (!restoreBoot.result || !restoreBoot.result.identity) fail('RESTORE_RESULT_UNAVAILABLE')
    checkOwnerResult(restoreBoot.owner.verifyCapturedFile(restoreBoot.result.identity), 'RESTORE_RESULT_CHANGED')
    const result = readResult(restoreBoot.owner, restoreBoot.paths, restoreBoot.admission)
    if (!result || !sameJsonRecord(result.record, restoreBoot.result.record, RESULT_FIELDS)) {
      fail('RESTORE_RESULT_CHANGED')
    }
    assertActiveCurrent(restoreBoot.active, restoreBoot.requestId)
    return result
  }

  function makeFailureAcknowledgment(restoreBoot) {
    if (!restoreBoot || !isOriginalPreservedTuple(restoreBoot.admission && restoreBoot.admission.record)) {
      fail('RESTORE_ACKNOWLEDGMENT_INVALID')
    }
    return {
      version: 1,
      kind: 'grm-windows-restore-failure-notified',
      initiatingRequestId: restoreBoot.requestId,
      requestId: restoreBoot.requestId,
      outcome: null,
    }
  }

  function activateNormalAfterFailure(restoreBoot, factoryOpenedPath) {
    if (!restoreBoot || state.restoreBoot !== restoreBoot || !restoreBoot.bootValid ||
        !isOriginalPreservedTuple(restoreBoot.admission && restoreBoot.admission.record) ||
        !restoreBoot.retiredActiveIdentity || !verifyRetiredActive(restoreBoot) ||
        !samePath(factoryOpenedPath, restoreBoot.location.targetDatabasePath, currentPlatform())) return false
    const normalPlan = {
      location: restoreBoot.location,
      owner: restoreBoot.owner,
      normalFactoryCalls: 0,
      factoryOpenedPath,
      databaseFactory: null,
    }
    if (state.restoreBoot !== restoreBoot ||
        !isOriginalPreservedTuple(restoreBoot.admission && restoreBoot.admission.record)) return false
    state.normalPlan = normalPlan
    if (state.restoreBoot !== restoreBoot ||
        !isOriginalPreservedTuple(restoreBoot.admission && restoreBoot.admission.record)) {
      if (state.normalPlan === normalPlan) state.normalPlan = null
      return false
    }
    state.restoreBoot = null
    return true
  }

  function finalizeOriginalPreservedFailure(restoreBoot) {
    if (!restoreBoot || restoreBoot.failureTerminalAttempted) return false
    restoreBoot.failureTerminalAttempted = true
    if (restoreBoot.retirementAttempted) return false
    try {
      verifyOriginalPreservedReady(restoreBoot)
      let acknowledgment = readAcknowledgment(restoreBoot.owner, restoreBoot.paths, restoreBoot.result.record)
      if (!acknowledgment) {
        let confirmed = false
        try {
          confirmed = services.showFailureNotice(restoreBoot.failureCode || 'RESTORE_NOT_COMPLETED') === true
        } catch (_) {}
        if (!confirmed) return false

        verifyOriginalPreservedReady(restoreBoot)
        const record = makeFailureAcknowledgment(restoreBoot)
        writeOwnedFile(restoreBoot.owner, restoreBoot.paths.acknowledgmentPath,
          Buffer.from(JSON.stringify(record), 'utf8'))
        acknowledgment = readAcknowledgment(restoreBoot.owner, restoreBoot.paths, restoreBoot.result.record)
        if (!acknowledgment || !sameJsonRecord(acknowledgment.record, record, ACK_FIELDS)) {
          fail('RESTORE_ACKNOWLEDGMENT_INVALID')
        }
      }

      verifyOriginalPreservedReady(restoreBoot)
      if (restoreBoot.retirementAttempted) return false
      restoreBoot.retirementAttempted = true
      const retirement = retirePriorAcknowledgedActive(restoreBoot)
      if (!retirement || retirement.ok !== true) return false
      return activateNormalAfterFailure(restoreBoot, restoreBoot.factoryOpenedPath)
    } catch (_) {
      return false
    }
  }

  async function finishMainHandoff(restoreBoot, loadMain, writeNewResult) {
    createReadyGate(restoreBoot)
    invokeLoadMain(loadMain)
    await restoreBoot.readyPromise
    verifyReadyBoot(restoreBoot)
    if (restoreBoot.outcomeBlocked) {
      if (writeNewResult) fail('RESTORE_RESULT_UNAVAILABLE')
      restoreBoot.readyForOutcome = false
      restoreBoot.outcome = null
      try { services.showFailureNotice('RESTORE_OUTCOME_UNAVAILABLE') } catch (_) {}
      return null
    }
    if (writeNewResult) writeResult(restoreBoot)
    else if (!restoreBoot.result) verifyExistingResult(restoreBoot)
    // The installed database has already passed restore verification, and the
    // renderer is behind the review gate. Record the gate before exposing an ACK
    // that can retire the active restore marker.
    restoreBoot.persistReview?.()
    if (isOriginalPreservedTuple(restoreBoot.admission.record)) {
      restoreBoot.readyForOutcome = false
      restoreBoot.outcome = null
      finalizeOriginalPreservedFailure(restoreBoot)
      return restoreBoot.result
    }
    if (restoreBoot.admission.record.outcome && !restoreBoot.alreadyAcknowledged) {
      if (!restoreBoot.result) fail('RESTORE_RESULT_UNAVAILABLE')
      restoreBoot.readyForOutcome = true
      restoreBoot.outcome = makeTrustedOutcome(restoreBoot)
      sendOutcomeReady(restoreBoot)
    } else {
      restoreBoot.readyForOutcome = false
      restoreBoot.outcome = null
    }
    return restoreBoot.result
  }

  async function finishMainHandoffSafely(restoreBoot, loadMain, writeNewResult) {
    try {
      await finishMainHandoff(restoreBoot, loadMain, writeNewResult)
      return true
    } catch (error) {
      if (!state.mainLoadCompleted) throw error
      const code = safePublicCode(error, 'RESTORE_MAIN_STARTUP_UNVERIFIED')
      failMainStartup(code)
      try { services.showFailureNotice(code) } catch (_) {}
      return false
    }
  }

  function invokeLoadMain(loadMain) {
    if (state.loadMainCalled) fail('WINDOWS_MAIN_ALREADY_LOADED')
    if (typeof loadMain !== 'function') fail('WINDOWS_MAIN_LOADER_REQUIRED')
    state.loadMainCalled = true
    state.mainImported = true
    let loaded
    try { loaded = loadMain() } catch (_) {
      if (state.restoreBoot) revokeBoot(state.restoreBoot, 'MAIN_LOAD_FAILED')
      fail('MAIN_LOAD_FAILED')
    }
    state.mainLoadCompleted = true
    if (loaded && typeof loaded.then === 'function') {
      Promise.resolve(loaded).catch(() => {
        if (state.restoreBoot) revokeBoot(state.restoreBoot, 'MAIN_LOAD_FAILED')
        try { services.showFailureNotice('MAIN_LOAD_FAILED') } catch (_) {}
      })
    }
  }

  function makeTrustedOutcome(restoreBoot) {
    if (!restoreBoot || !restoreBoot.result || !restoreBoot.readyForOutcome || !restoreBoot.bootValid ||
        !restoreBoot.result.record || !['restored', 'rolled-back'].includes(restoreBoot.result.record.outcome)) return null
    if (restoreBoot.outcome) return restoreBoot.outcome
    restoreBoot.outcome = Object.freeze({
      platform: 'win32',
      verification: 'windows-main-ready',
      initiatingRequestId: restoreBoot.requestId,
      requestId: restoreBoot.requestId,
      outcome: restoreBoot.result.record.outcome,
      context: Object.freeze({ stage: restoreBoot.paths.sessionDirectory, owner: restoreBoot.owner }),
      onAcknowledged: () => retireAcknowledgedActive(restoreBoot),
    })
    return restoreBoot.outcome
  }

  function getWindowsRestoreOutcome() {
    const restoreBoot = state.restoreBoot
    if (!restoreBoot || restoreBoot.outcomeBlocked || !restoreBoot.readyForOutcome ||
        !restoreBoot.bootValid || !restoreBoot.result) return null
    try {
      checkOwnerResult(restoreBoot.owner.verifyCapturedFile(restoreBoot.result.identity), 'RESTORE_RESULT_CHANGED')
      const result = readOwnedFile(restoreBoot.owner, restoreBoot.paths.resultPath)
      const parsed = parseOwnedJson(result.bytes, RESULT_FIELDS)
      if (!sameJsonRecord(parsed, restoreBoot.result.record, RESULT_FIELDS)) return null
      if (restoreBoot.retiredActiveIdentity) {
        if (!verifyRetiredActive(restoreBoot)) return null
      } else {
        assertActiveCurrent(restoreBoot.active, restoreBoot.requestId)
      }
      return restoreBoot.outcome || makeTrustedOutcome(restoreBoot)
    } catch (_) {
      return null
    }
  }

  function makeDatabaseFactory(mode, expected) {
    return function openBoundDatabase() {
      const platform = currentPlatform()
      let current = resolveLocation()
      if (!sameLocation(expected.location, current)) fail('RESTORE_TARGET_CHANGED')
      if (mode === 'normal') {
        current = ensureSaveDataDirectory(expected.location)
        const active = readActive(current, expected.owner)
        if (active) fail('RESTORE_ACTIVE_SESSION_PRESENT')
      } else {
        if (!expected.admission || !state.restoreBoot || state.restoreBoot !== expected.restoreBoot) {
          fail('RESTORE_ADMISSION_REQUIRED')
        }
        const admission = readAdmission(expected.owner, expected.paths, {
          requestId: expected.restoreBoot.requestId,
          targetDatabasePath: expected.location.targetDatabasePath,
          schemaVersion: expected.restoreBoot.schemaVersion,
        })
        if (!admission || !sameJsonRecord(admission.record, expected.admission.record, ADMISSION_FIELDS)) {
          fail('RESTORE_ADMISSION_INVALID')
        }
        if (expected.restoreBoot.retiredActiveIdentity) {
          if (!verifyRetiredActive(expected.restoreBoot)) fail('RESTORE_ACTIVE_CHANGED')
        } else {
          assertActiveCurrent(expected.restoreBoot.active, expected.restoreBoot.requestId)
        }
        if (current.databaseState !== 'present') fail('RESTORE_TARGET_MISSING')
      }

      let strictTarget
      try { strictTarget = services.resolveRestoreTarget(makeContext()) } catch (_) { fail('RESTORE_TARGET_UNAVAILABLE') }
      if (!samePath(strictTarget, expected.location.targetDatabasePath, platform)) fail('RESTORE_TARGET_CHANGED')
      assertOrdinaryDirectory(services.fs, services.path, current.saveDataDirectory, platform)
      const targetStat = statPathIfPresent(services.fs, strictTarget)
      if (mode === 'restore' && targetStat === null) fail('RESTORE_TARGET_MISSING')
      if (targetStat !== null) assertOrdinaryFile(services.fs, services.path, strictTarget, platform)
      if (mode === 'normal' && targetStat === null) {
        const parent = assertOrdinaryDirectory(services.fs, services.path, services.path.dirname(strictTarget), platform)
        if (!samePath(parent, current.saveDataDirectory, platform) ||
            (platform === 'win32' ? path.win32.basename(strictTarget) : services.path.basename(strictTarget)).toLowerCase() !== 'database.db') {
          fail('RESTORE_TARGET_UNAVAILABLE')
        }
        let descriptor
        try {
          descriptor = services.fs.openSync(strictTarget,
            services.fs.constants.O_WRONLY | services.fs.constants.O_CREAT | services.fs.constants.O_EXCL,
            0o600)
          services.fs.fsyncSync(descriptor)
        } catch (error) {
          if (!error || error.code !== 'EEXIST') fail('RESTORE_DATABASE_CREATE_FAILED')
        } finally {
          if (descriptor !== undefined) {
            try { services.fs.closeSync(descriptor) } catch (_) { fail('RESTORE_DATABASE_CREATE_FAILED') }
          }
        }
        assertOrdinaryFile(services.fs, services.path, strictTarget, platform)
      }

      current = resolveLocation()
      if (!sameLocation(expected.location, current) || current.saveDataState !== 'present') {
        fail('RESTORE_TARGET_CHANGED')
      }
      try { strictTarget = services.resolveRestoreTarget(makeContext()) } catch (_) {
        fail('RESTORE_TARGET_UNAVAILABLE')
      }
      if (!samePath(strictTarget, expected.location.targetDatabasePath, platform)) fail('RESTORE_TARGET_CHANGED')
      if (mode === 'normal') {
        if (readActive(current, expected.owner)) fail('RESTORE_ACTIVE_SESSION_PRESENT')
      } else {
        if (current.databaseState !== 'present') fail('RESTORE_TARGET_MISSING')
        const active = readActive(current, expected.owner)
        if (expected.restoreBoot.retiredActiveIdentity) {
          if (active) fail('RESTORE_ACTIVE_SESSION_PRESENT')
          if (!verifyRetiredActive(expected.restoreBoot)) fail('RESTORE_ACTIVE_CHANGED')
        } else if (!active || active.record.requestId !== expected.restoreBoot.requestId) {
          fail('RESTORE_ACTIVE_CHANGED')
        }
      }
      const finalTargetStat = statPathIfPresent(services.fs, strictTarget)
      if (finalTargetStat === null) fail('RESTORE_TARGET_MISSING')
      assertOrdinaryFile(services.fs, services.path, strictTarget, platform)
      services.assertTransferClear(strictTarget)

      let database
      try { database = new (getDatabaseConstructor())(strictTarget, { fileMustExist: true }) } catch (_) {
        fail('DATABASE_OPEN_FAILED')
      }
      const actualName = database && typeof database.name === 'string' ? database.name : null
      if (!actualName || !samePath(actualName, strictTarget, platform)) {
        try { if (database && database.open && typeof database.close === 'function') database.close() } catch (_) {}
        fail('MAIN_DATABASE_BINDING_MISMATCH')
      }
      if (mode === 'normal') {
        expected.normalFactoryCalls += 1
        expected.factoryOpenedPath = actualName
      } else {
        expected.restoreBoot.factoryCalls += 1
        expected.restoreBoot.factoryOpenedPath = actualName
      }
      return database
    }
  }

  function getMainDatabaseFactory() {
    if (currentPlatform() !== 'win32') return null
    if (state.restoreBoot && state.restoreBoot.admission &&
        state.restoreBoot.admission.record.phase !== 'original-preserved') {
      const restoreBoot = state.restoreBoot
      if (!restoreBoot.databaseFactory) {
        restoreBoot.databaseFactory = makeDatabaseFactory('restore', {
          location: restoreBoot.location,
          paths: restoreBoot.paths,
          owner: restoreBoot.owner,
          admission: restoreBoot.admission,
          restoreBoot,
        })
      }
      return restoreBoot.databaseFactory
    }
    if (state.restoreBoot && state.restoreBoot.admission &&
        state.restoreBoot.admission.record.phase === 'original-preserved') {
      const restoreBoot = state.restoreBoot
      if (!restoreBoot.databaseFactory) {
        restoreBoot.databaseFactory = makeDatabaseFactory('restore', {
          location: restoreBoot.location,
          paths: restoreBoot.paths,
          owner: restoreBoot.owner,
          admission: restoreBoot.admission,
          restoreBoot,
        })
      }
      return restoreBoot.databaseFactory
    }
    if (!state.normalPlan) return null
    if (!state.normalPlan.databaseFactory) {
      state.normalPlan.databaseFactory = makeDatabaseFactory('normal', state.normalPlan)
    }
    return state.normalPlan.databaseFactory
  }

  function requiresRestoredLibraryReview() {
    const record = state.restoreBoot?.admission?.record
    return record?.phase === 'committed' && record.outcome === 'restored'
  }

  function markDatabaseInitialized({ migrationResult, persistReview } = {}) {
    if (!state.restoreBoot || !state.restoreBoot.admission) return true
    const restoreBoot = state.restoreBoot
    if (restoreBoot.bootValid !== true || restoreBoot.factoryCalls !== 1 ||
        !restoreBoot.factoryOpenedPath ||
        !samePath(restoreBoot.factoryOpenedPath, restoreBoot.location.targetDatabasePath, currentPlatform()) ||
        !migrationResult || migrationResult.ok !== true ||
        migrationResult.toVersion !== restoreBoot.schemaVersion) {
      failMainStartup('MAIN_DATABASE_INITIALIZATION_FAILED')
      return false
    }
    restoreBoot.migrationResult = migrationResult
    if (requiresRestoredLibraryReview()) restoreBoot.persistReview = persistReview
    restoreBoot.databaseReady = true
    maybeResolveReady(restoreBoot)
    return true
  }

  function markMainHandlersReady() {
    const restoreBoot = state.restoreBoot
    if (restoreBoot?.admission && !restoreBoot.bootValid) return false
    state.mainHandlersReady = true
    if (state.focusPending && focusMainWindow(state.mainWindow)) state.focusPending = false
    if (restoreBoot?.admission) {
      restoreBoot.handlersReady = true
      maybeResolveReady(restoreBoot)
    }
    return true
  }

  function failMainStartup(code) {
    if (state.restoreBoot) revokeBoot(state.restoreBoot, code || 'MAIN_STARTUP_FAILED')
    return false
  }

  function focusMainWindow(window) {
    if (!window) return false
    try { if (typeof window.isDestroyed === 'function' && window.isDestroyed()) return false } catch (_) { return false }
    try { if (window.isMinimized && window.isMinimized()) window.restore() } catch (_) {}
    try { if (window.show) window.show() } catch (_) {}
    try { if (window.focus) window.focus() } catch (_) {}
    return true
  }

  function observeRequestLifecycle(window, contents) {
    const invalidateRequest = () => {
      if (state.requestController && typeof state.requestController.invalidate === 'function') {
        state.requestController.invalidate(contents)
      }
    }
    contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) invalidateRequest()
    })
    contents.once('destroyed', invalidateRequest)
    contents.once('render-process-gone', invalidateRequest)
    if (typeof window.once === 'function') window.once('closed', invalidateRequest)
  }

  function observeMainWindow(window) {
    if (!window || !window.webContents) return false
    state.mainWindow = window
    if (state.mainHandlersReady && state.focusPending) {
      focusMainWindow(window)
      state.focusPending = false
    }

    const restoreBoot = state.restoreBoot
    const contents = window.webContents
    observeRequestLifecycle(window, contents)
    if (!restoreBoot || !restoreBoot.admission) {
      return true
    }
    restoreBoot.mainWindow = window
    restoreBoot.webContents = contents
    restoreBoot.navigationRevision = 0
    restoreBoot.initialLoadFinished = false
    const destroyed = () => revokeBoot(restoreBoot, 'MAIN_RENDERER_UNAVAILABLE')
    const onNavigation = (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && restoreBoot.initialLoadFinished) {
        restoreBoot.navigationRevision += 1
        revokeBoot(restoreBoot, 'MAIN_RENDERER_NAVIGATED')
      }
    }
    contents.on('did-start-navigation', onNavigation)
    contents.once('destroyed', destroyed)
    contents.once('render-process-gone', destroyed)
    if (typeof window.once === 'function') window.once('closed', destroyed)
    contents.on('did-fail-load', (_event, _errorCode, _description, _url, isMainFrame) => {
      if (isMainFrame) revokeBoot(restoreBoot, 'MAIN_RENDERER_LOAD_FAILED')
    })
    contents.once('did-finish-load', async () => {
      restoreBoot.initialLoadFinished = true
      const observedRevision = restoreBoot.navigationRevision
      if (!restoreBoot.bootValid || contents.isDestroyed()) return
      let ready
      try { ready = await services.waitForRendererReady(contents) } catch (_) {
        revokeBoot(restoreBoot, 'MAIN_RENDERER_UNAVAILABLE')
        return
      }
      if (!restoreBoot.bootValid || observedRevision !== restoreBoot.navigationRevision ||
          contents.isDestroyed() || ready?.bridge !== true || ready?.mounted !== true) {
        revokeBoot(restoreBoot, 'MAIN_RENDERER_NOT_READY')
        return
      }
      restoreBoot.rendererReady = true
      maybeResolveReady(restoreBoot)
    })
    return true
  }

  function invalidateOperation(sender) {
    const matchesPreparing = state.preparing && (!sender || state.preparing.sender === sender)
    const matchesIntent = state.pendingIntent && (!sender || state.pendingIntent.sender === sender)
    if (!matchesPreparing && !matchesIntent) return
    state.generation += 1
    if (matchesPreparing) {
      state.preparing.cancelled = true
    }
    if (matchesIntent) {
      state.pendingIntent.cancelled = true
      state.pendingIntent = null
    }
  }

  function checkCurrentWindow(sender, getMainWindow) {
    if (!sender || typeof sender !== 'object' || typeof getMainWindow !== 'function') return false
    let window
    try { window = getMainWindow() } catch (_) { return false }
    if (!window || !window.webContents || window.webContents !== sender) return false
    try { return !window.isDestroyed() && !sender.isDestroyed() } catch (_) { return false }
  }

  function ensureNoActive(location, owner) {
    const current = resolveLocation()
    if (!sameLocation(location, current)) fail('RESTORE_TARGET_CHANGED')
    if (current.saveDataState === 'absent') return current
    const active = readActive(current, owner)
    if (active) fail('RESTORE_ACTIVE_SESSION_PRESENT')
    return current
  }

  function prepareRestoreDirectories(location, requestId) {
    const paths = pathsFor(location, requestId)
    assertOrdinaryDirectory(services.fs, services.path, location.saveDataDirectory, currentPlatform())
    ensureChildDirectory(location.saveDataDirectory, paths.restoreRoot, true)
    ensureChildDirectory(paths.restoreRoot, paths.requestsDirectory, true)
    ensureChildDirectory(paths.restoreRoot, paths.sessionDirectory, false)
    if (fileExists(services.fs, paths.activePath)) fail('RESTORE_ACTIVE_SESSION_PRESENT')
    if (fileExists(services.fs, paths.requestPath) || fileExists(services.fs, paths.claimPath)) {
      fail('RESTORE_REQUEST_ALREADY_EXISTS')
    }
    return paths
  }

  function requestIsCurrent(operation, getMainWindow) {
    return state.preparing === operation && !operation.cancelled &&
      operation.generation === state.generation &&
      checkCurrentWindow(operation.sender, getMainWindow) &&
      state.normalPlan === operation.normalPlan &&
      !state.pendingIntent
  }

  function intentIsCurrent(operation, intent, getMainWindow) {
    return Boolean(intent && !intent.cancelled && state.pendingIntent === intent &&
      intent.generation === state.generation && operation && !operation.cancelled &&
      operation.generation === state.generation && checkCurrentWindow(operation.sender, getMainWindow) &&
      state.normalPlan === operation.normalPlan)
  }

  function currentSnapshotFactsEqual(directory, expectedFacts) {
    const current = captureExternalSnapshot(directory)
    return current.manifestSha256 === expectedFacts.manifestSha256 &&
      current.databaseSha256 === expectedFacts.databaseSha256 &&
      current.manifestIdentity === expectedFacts.manifestIdentity &&
      current.databaseIdentity === expectedFacts.databaseIdentity &&
      sameManifest(current.manifest, expectedFacts.manifest)
  }

  function safePublicCode(error, fallback) {
    const candidate = error && typeof error.code === 'string' ? error.code : error && error.message
    return typeof candidate === 'string' && /^[A-Z0-9_]{2,80}$/.test(candidate) ? candidate : fallback
  }

  function disarmPublished(activeOwner, activeIdentity, activePath, requestReceipt, requestId) {
    let failure = false
    let identityToMove = activeIdentity
    let activePresent = false
    if (!identityToMove) {
      try { activePresent = fileExists(services.fs, activePath) } catch (_) { failure = true }
    }
    if (!identityToMove && activePresent) {
      try {
        const captured = readOwnedFile(activeOwner, activePath)
        const record = parseOwnedJson(captured.bytes, ACTIVE_FIELDS)
        if (record.requestId !== requestId || record.formatVersion !== 1 ||
            record.kind !== 'grm-windows-database-restore-active') {
          failure = true
        } else {
          identityToMove = captured.identity
        }
      } catch (_) {
        failure = true
      }
    }
    if (identityToMove) {
      try {
        const parser = currentPlatform() === 'win32' ? path.win32 : services.path
        const retiredPath = (currentPlatform() === 'win32' ? path.win32 : services.path).join(
          parser.dirname(activePath),
          `active-canceled-${services.randomUUID()}.json`,
        )
        const moved = activeOwner.movePreservingNoReplace(identityToMove, retiredPath)
        if (!moved || moved.ok !== true || !moved.identity) failure = true
      } catch (_) { failure = true }
    }
    if (requestReceipt) {
      try {
        const disarmed = services.disarmRequest(requestReceipt)
        if (!disarmed || disarmed.ok !== true) failure = true
      } catch (_) { failure = true }
    }
    if (failure) fail('RESTORE_DISARM_FAILED')
  }

  function publishCommittedRequest(operation, intent, paths, record, expected, filesOwner, relaunch, argv) {
    if (!intentIsCurrent(operation, intent, operation.getMainWindow)) fail('RESTORE_SELECTION_EXPIRED')
    ensureNoActive(operation.location, filesOwner)
    const current = captureOwnedSnapshot(filesOwner, paths.snapshotDirectory)
    if (current.manifestSha256 !== operation.seal.snapshotManifestSha256 ||
        current.databaseSha256 !== operation.seal.snapshotDatabaseSha256 ||
        !sameManifest(current.manifest, operation.seal.snapshotManifest)) fail('RESTORE_SNAPSHOT_SEAL_MISMATCH')
    const published = services.publishRequest({
      requestDirectory: paths.requestsDirectory,
      record,
      expected,
    })
    if (!published || published.ok !== true || !published.receipt || published.fileFlushed !== true ||
        published.requestId !== operation.requestId) {
      fail(published && published.code || 'RESTORE_REQUEST_PUBLISH_FAILED')
    }
    let activeIdentity = null
    try {
      if (!intentIsCurrent(operation, intent, operation.getMainWindow)) fail('RESTORE_SELECTION_EXPIRED')
      ensureNoActive(operation.location, filesOwner)
      const bytes = Buffer.from(JSON.stringify(makeActiveRecord(operation.requestId)), 'utf8')
      activeIdentity = writeOwnedFile(filesOwner, paths.activePath, bytes)
      const activeRecord = parseOwnedJson(readOwnedFile(filesOwner, paths.activePath).bytes, ACTIVE_FIELDS)
      if (!sameJsonRecord(activeRecord, makeActiveRecord(operation.requestId), ACTIVE_FIELDS)) {
        fail('RESTORE_ACTIVE_PUBLISH_FAILED')
      }
      const args = Array.isArray(argv) ? argv.slice(1).filter(argument =>
        typeof argument === 'string' && !argument.trimStart().toLowerCase().startsWith('--grm-restore'),
      ) : null
      if (!args) fail('RESTORE_ARGUMENTS_INVALID')
      args.push(`--grm-restore-request=${operation.requestId}`)
      if (typeof relaunch !== 'function') fail('RESTORE_RELAUNCH_UNAVAILABLE')
      relaunch({ args })
    } catch (error) {
      try { disarmPublished(filesOwner, activeIdentity, paths.activePath, published.receipt, operation.requestId) } catch (_) {
        fail('RESTORE_DISARM_FAILED')
      }
      throw error
    }
    let disarmed = false
    return () => {
      if (disarmed) return
      disarmPublished(filesOwner, activeIdentity, paths.activePath, published.receipt, operation.requestId)
      disarmed = true
    }
  }

  function normalizeLaunchRequest(launchRequest) {
    if (!isPlainObject(launchRequest) || !['normal', 'restore-request'].includes(launchRequest.mode)) {
      fail('INVALID_RESTORE_ARGUMENTS')
    }
    const fields = launchRequest.mode === 'normal' ? ['ok', 'mode'] : ['ok', 'mode', 'requestId']
    const captured = captureExact(launchRequest, fields)
    if (!captured || captured.ok !== true || captured.mode !== launchRequest.mode ||
        (captured.mode === 'restore-request' && !canonicalUuid(captured.requestId))) {
      fail('INVALID_RESTORE_ARGUMENTS')
    }
    return captured.mode === 'normal'
      ? Object.freeze({ mode: 'normal' })
      : Object.freeze({ mode: 'restore-request', requestId: captured.requestId })
  }

  async function startWindowsProfile(app, launchRequest, options = {}) {
    if (currentPlatform() !== 'win32') fail('UNSUPPORTED_PLATFORM')
    if (state.started) fail('WINDOWS_PROFILE_ALREADY_STARTED')
    state.started = true
    state.app = app
    if (!app || typeof app.requestSingleInstanceLock !== 'function' || typeof app.hasSingleInstanceLock !== 'function') {
      fail('WINDOWS_APP_LOCK_UNAVAILABLE')
    }
    const request = normalizeLaunchRequest(launchRequest)
    let lock
    try { lock = app.requestSingleInstanceLock() } catch (_) { fail('WINDOWS_APP_LOCK_UNAVAILABLE') }
    state.lockHeld = lock === true
    if (!state.lockHeld) {
      try { if (typeof app.exit === 'function') app.exit(0) } catch (_) {}
      return
    }
    try {
      app.on('second-instance', () => {
        const window = state.mainWindow
        if (!state.mainHandlersReady || !window || !focusMainWindow(window)) state.focusPending = true
      })
    } catch (_) { fail('WINDOWS_APP_LOCK_UNAVAILABLE') }
    const loadMain = options && options.loadMain
    if (typeof loadMain !== 'function') fail('WINDOWS_MAIN_LOADER_REQUIRED')
    const location = resolveLocation()
    if (location.databaseState === 'present') services.assertTransferClear(location.targetDatabasePath)
    const active = readActive(location, null)
    if (!active) {
      if (request.mode === 'restore-request') fail('RESTORE_REQUEST_MISMATCH')
      state.normalPlan = {
        location,
        owner: null,
        normalFactoryCalls: 0,
        factoryOpenedPath: null,
        databaseFactory: null,
      }
      invokeLoadMain(loadMain)
      return
    }
    if (request.mode === 'restore-request' && request.requestId !== active.record.requestId) {
      fail('RESTORE_REQUEST_MISMATCH')
    }
    if (location.saveDataState !== 'present') fail('RESTORE_TARGET_UNAVAILABLE')
    state.normalPlan = null
    await resolveActiveSession(location, active, request, loadMain)
  }

  async function resolveActiveSession(location, active, launchRequest, loadMain) {
    const requestId = active.record.requestId
    const paths = pathsFor(location, requestId)
    const owner = active.owner
    const restoreBoot = {
      location,
      active,
      owner,
      paths,
      requestId,
      schemaVersion: null,
      admission: null,
      result: null,
      retiredActiveIdentity: null,
      retiredActivePath: null,
      lease: null,
      leaseValid: false,
      mainImported: false,
      factoryCalls: 0,
      factoryOpenedPath: null,
      databaseReady: false,
      handlersReady: false,
      rendererReady: false,
      initialLoadFinished: false,
      bootValid: true,
      readyForOutcome: false,
      readyPromise: null,
      readyResolve: null,
      readyReject: null,
      readySettled: false,
      outcome: null,
      outcomeBlocked: false,
      migrationResult: null,
      failureCode: null,
      failureTerminalAttempted: false,
      retirementAttempted: false,
    }
    state.restoreBoot = restoreBoot
    const hasAdmission = fileExists(services.fs, paths.admissionPath)
    const preliminaryArtifacts = hasAdmission
      ? {
          claimExists: false,
          workExists: false,
          journalExists: false,
          admissionExists: true,
          resultExists: false,
          acknowledgmentExists: false,
        }
      : checkActiveSessionArtifacts(paths)
    let admission = null
    let expected
    if (hasAdmission) {
      admission = readAdmission(owner, paths, {
        requestId,
        targetDatabasePath: location.targetDatabasePath,
        schemaVersion: null,
      })
      if (!admission) fail('RESTORE_ADMISSION_INVALID')
      restoreBoot.admission = admission
      restoreBoot.schemaVersion = admission.record.schemaVersion
      expected = {
        requestId,
        targetDatabasePath: location.targetDatabasePath,
        schemaVersion: restoreBoot.schemaVersion,
      }
    } else {
      if (preliminaryArtifacts.admissionExists) fail('RESTORE_ADMISSION_CHANGED')
      if (!fileExists(services.fs, paths.sealPath)) fail('RESTORE_RECOVERY_REQUIRED')
      const sealRead = readOwnedFile(owner, paths.sealPath)
      let sealRecord
      try { sealRecord = parseOwnedJson(sealRead.bytes, SEAL_FIELDS) } catch (_) {
        fail('RESTORE_SNAPSHOT_SEAL_INVALID')
      }
      if (sealRecord.version !== 1 || sealRecord.kind !== 'grm-windows-database-restore-snapshot-seal' ||
          sealRecord.requestId !== requestId ||
          !samePath(sealRecord.targetDatabasePath, location.targetDatabasePath, currentPlatform()) ||
          !samePath(sealRecord.stagingDirectoryPath, paths.stagingDirectory, currentPlatform()) ||
          !Number.isSafeInteger(sealRecord.schemaVersion) || sealRecord.schemaVersion < 0) {
        fail('RESTORE_SNAPSHOT_SEAL_INVALID')
      }
      restoreBoot.schemaVersion = sealRecord.schemaVersion
      restoreBoot.seal = { record: sealRecord, identity: sealRead.identity }
      expected = {
        requestId,
        targetDatabasePath: location.targetDatabasePath,
        stagingDirectoryPath: paths.stagingDirectory,
        schemaVersion: restoreBoot.schemaVersion,
      }
    }
    if (admission) {
      if (launchRequest.mode === 'restore-request' && launchRequest.requestId !== requestId) fail('RESTORE_REQUEST_MISMATCH')
      if (location.databaseState !== 'present') fail('RESTORE_TARGET_MISSING')
      try { restoreBoot.result = readResult(owner, paths, admission) } catch (_) {
        restoreBoot.outcomeBlocked = true
      }
      let acknowledgment = null
      if (restoreBoot.result) {
        try { acknowledgment = readAcknowledgment(owner, paths, restoreBoot.result.record) } catch (_) {
          restoreBoot.outcomeBlocked = true
        }
      } else {
        try {
          if (fileExists(services.fs, paths.acknowledgmentPath)) restoreBoot.outcomeBlocked = true
        } catch (_) {
          restoreBoot.outcomeBlocked = true
        }
      }
      if (acknowledgment) {
        if (isOriginalPreservedTuple(admission.record)) {
          restoreBoot.failureTerminalAttempted = true
          restoreBoot.retirementAttempted = true
          try {
            retirePriorAcknowledgedActive(restoreBoot)
            if (state.restoreBoot !== restoreBoot || !isOriginalPreservedTuple(restoreBoot.admission.record)) {
              fail('RESTORE_ACTIVE_RETIREMENT_FAILED')
            }
            state.normalPlan = {
              location,
              owner,
              normalFactoryCalls: 0,
              factoryOpenedPath: null,
              databaseFactory: null,
            }
            if (state.restoreBoot !== restoreBoot || !isOriginalPreservedTuple(restoreBoot.admission.record)) {
              state.normalPlan = null
              fail('RESTORE_ACTIVE_RETIREMENT_FAILED')
            }
            state.restoreBoot = null
            invokeLoadMain(loadMain)
            return null
          } catch (_) {
            // The persisted failure ACK prevents another same-boot retirement attempt.
          }
        } else {
        try {
          retirePriorAcknowledgedActive(restoreBoot)
          state.restoreBoot = null
          state.normalPlan = {
            location,
            owner,
            normalFactoryCalls: 0,
            factoryOpenedPath: null,
            databaseFactory: null,
          }
          invokeLoadMain(loadMain)
          return null
        } catch (_) {
          // Keep the trusted result available so the outcome owner can retry retirement.
        }
        }
      }
      const writeNewResult = !restoreBoot.result &&
        (admission.record.outcome !== null || admission.record.phase === 'original-preserved')
      await finishMainHandoffSafely(restoreBoot, loadMain, writeNewResult)
      return restoreBoot
    }

    if (preliminaryArtifacts.claimExists || preliminaryArtifacts.workExists || preliminaryArtifacts.journalExists ||
        preliminaryArtifacts.resultExists || preliminaryArtifacts.acknowledgmentExists) {
      fail('RESTORE_RECOVERY_REQUIRED')
    }
    if (location.databaseState !== 'present') fail('RESTORE_TARGET_MISSING')
    const seal = verifySeal(owner, paths, expected)
    services.assertTransferClear(services.path.join(paths.snapshotDirectory, 'database.db'))
    restoreBoot.seal = seal
    const requestRead = readOwnedFile(owner, paths.requestPath)
    const requestText = requestRead.bytes.toString('utf8')
    const expectedRequest = {
      requestId,
      targetDatabasePath: location.targetDatabasePath,
      stagingDirectoryPath: paths.stagingDirectory,
      schemaVersion: restoreBoot.schemaVersion,
      nowMs: services.nowMs(),
    }
    let decoded
    try { decoded = services.decodeRequest(requestText, expectedRequest) } catch (_) { fail('RESTORE_REQUEST_INVALID') }
    if (!decoded || decoded.ok !== true || decoded.restoreReady !== false || decoded.requestId !== requestId) {
      fail(decoded && decoded.code || 'RESTORE_REQUEST_INVALID')
    }
    assertActiveCurrent(active, requestId)
    const originalReceipt = checkOwnerResult(owner.captureRegularFile(location.targetDatabasePath), 'RESTORE_TARGET_UNAVAILABLE')
    if (!originalReceipt.identity) fail('RESTORE_TARGET_UNAVAILABLE')
    const claim = services.claimRequest({ requestDirectory: paths.requestsDirectory, requestId, expected: expectedRequest })
    if (!claim || claim.ok !== true || claim.requestId !== requestId ||
        claim.verification !== 'database-only-request-file-claimed' || claim.restoreReady !== false) {
      fail(claim && claim.code || 'RESTORE_REQUEST_CLAIM_FAILED')
    }
    const owners = services.createWindowsOwners({
      Database: getDatabaseConstructor(),
      bindings: {
        rootDirectory: location.saveDataDirectory,
        targetDatabasePath: location.targetDatabasePath,
        backupDirectory: paths.snapshotDirectory,
        stagingDirectory: paths.stagingDirectory,
      },
      acquireOffline: async () => {
        if (!state.lockHeld || state.mainImported || restoreBoot.mainImported ||
            !state.app || state.app.hasSingleInstanceLock() !== true || restoreBoot.leaseValid) {
          return { ok: false, lease: null }
        }
        const lease = Object.freeze(Object.create(null))
        restoreBoot.lease = lease
        restoreBoot.leaseValid = true
        return { ok: true, lease }
      },
      verifyOfflineLease: async lease => {
        const held = Boolean(restoreBoot.leaseValid && lease === restoreBoot.lease &&
          !state.mainImported && !restoreBoot.mainImported && state.lockHeld && state.app &&
          state.app.hasSingleInstanceLock() === true)
        return held
          ? { ok: true, offline: 'confirmed', connections: 'clear' }
          : { ok: false, offline: 'unknown', connections: 'unknown' }
      },
      restartAndVerify: async context => {
        if (!context || context.requestId !== requestId || context.phase !== 'committed' ||
            !context.journal || context.journal.phase !== 'committed') return { ok: false, requestId: null, phase: null }
        restoreBoot.schemaVersion = seal.record.schemaVersion
        writeAdmission(restoreBoot, 'committed', 'restored')
        await finishMainHandoff(restoreBoot, loadMain, true)
        return { ok: true, requestId, phase: 'committed' }
      },
    })
    if (!owners || typeof owners.execute !== 'function') fail('RESTORE_WINDOWS_OWNERS_UNAVAILABLE')
    const execution = await owners.execute(requestId)
    if (execution && execution.ok === true && execution.phase === 'committed' && execution.restartVerified === true &&
        execution.restoreReady === false && execution.integrationScope === 'internal-windows-database-restore-owners') {
      if (!restoreBoot.admission || !restoreBoot.result) {
        if (state.mainLoadCompleted) {
          failMainStartup('RESTORE_RESULT_UNAVAILABLE')
          try { services.showFailureNotice('RESTORE_RESULT_UNAVAILABLE') } catch (_) {}
          return restoreBoot
        }
        fail('RESTORE_RESULT_UNAVAILABLE')
      }
      return restoreBoot
    }
    if (execution && execution.ok === false && execution.rolledBack === true &&
        execution.phase === 'rolled-back' && execution.recoveryRequired === false &&
        execution.restoreReady === false &&
        execution.integrationScope === 'internal-windows-database-restore-owners') {
      restoreBoot.schemaVersion = seal.record.schemaVersion
      writeAdmission(restoreBoot, 'rolled-back', 'rolled-back')
      await finishMainHandoffSafely(restoreBoot, loadMain, true)
      return restoreBoot
    }
    if (execution && execution.ok === false && execution.recoveryRequired === false &&
        execution.rolledBack !== true && execution.restoreReady === false &&
        execution.integrationScope === 'internal-windows-database-restore-owners') {
      const unchanged = owner.verifyCapturedFile(originalReceipt.identity)
      if (!unchanged || unchanged.ok !== true) fail('RESTORE_ORIGINAL_NOT_VERIFIED')
      restoreBoot.schemaVersion = seal.record.schemaVersion
      restoreBoot.failureCode = safePublicCode(execution, 'RESTORE_NOT_COMPLETED')
      writeAdmission(restoreBoot, 'original-preserved', null)
      state.restoreBoot = restoreBoot
      await finishMainHandoffSafely(restoreBoot, loadMain, true)
      return restoreBoot
    }
    const failureCode = execution && execution.code || 'RESTORE_RECOVERY_REQUIRED'
    if (state.mainLoadCompleted) {
      failMainStartup(failureCode)
      try { services.showFailureNotice(failureCode) } catch (_) {}
      return restoreBoot
    }
    fail(failureCode)
  }

  function createWindowsRestoreRequests(options = {}) {
    if (currentPlatform() !== 'win32' || !state.lockHeld ||
        (!state.normalPlan && !state.restoreBoot) || state.loadMainCalled === false) {
      fail('RESTORE_NOT_READY')
    }
    if (state.requestController) return state.requestController
    const captured = captureExact(options, ['getMainWindow', 'requestExit', 'relaunch', 'argv'])
    if (!captured || typeof captured.getMainWindow !== 'function' ||
        typeof captured.requestExit !== 'function' || typeof captured.relaunch !== 'function' ||
        !Array.isArray(captured.argv)) fail('RESTORE_NOT_READY')
    const candidates = new WeakMap()

    function normalProfileForRequest() {
      const priorOutcomeRetired = Boolean(state.restoreBoot && state.restoreBoot.readyForOutcome &&
        state.restoreBoot.bootValid && state.restoreBoot.retiredActiveIdentity)
      if (!state.normalPlan || (state.restoreBoot && !priorOutcomeRetired) || !state.lockHeld || !state.app ||
          state.app.hasSingleInstanceLock() !== true) fail('RESTORE_NOT_READY')
      const current = ensureNoActive(state.normalPlan.location, state.normalPlan.owner)
      if (current.saveDataState !== 'present' || current.databaseState !== 'present') fail('RESTORE_NOT_READY')
      let strict
      try { strict = services.resolveRestoreTarget(makeContext()) } catch (_) { fail('RESTORE_NOT_READY') }
      if (!samePath(strict, current.targetDatabasePath, currentPlatform())) fail('RESTORE_NOT_READY')
      if (!state.normalPlan.owner) state.normalPlan.owner = makeFilesOwner(current.saveDataDirectory)
      return { location: current, owner: state.normalPlan.owner }
    }

    function senderReady(sender) {
      return checkCurrentWindow(sender, captured.getMainWindow)
    }

    function offer(sender, snapshotDirectory, manifest) {
      if (sender && typeof sender === 'object') candidates.delete(sender)
      try {
        if (!senderReady(sender)) fail('RESTORE_NOT_READY')
        const profile = normalProfileForRequest()
        const facts = captureExternalSnapshot(snapshotDirectory)
        const supplied = captureManifest(manifest)
        if (!supplied || !sameManifest(facts.manifest, supplied)) fail('SNAPSHOT_CHANGED')
        const candidateId = services.randomUUID()
        if (!canonicalUuid(candidateId)) fail('RESTORE_REQUEST_ID_INVALID')
        candidates.set(sender, {
          candidateId,
          sender,
          snapshotDirectory: requirePlainPath(snapshotDirectory, currentPlatform()),
          location: profile.location,
          sourceFacts: facts,
        })
        return { state: 'ready', candidateId, displayName: services.path.basename(snapshotDirectory) }
      } catch (error) {
        return { state: 'unavailable', code: safePublicCode(error, 'RESTORE_NOT_READY') }
      }
    }

    async function request(sender, candidateId) {
      if (typeof candidateId !== 'string' || !canonicalUuid(candidateId)) return { ok: false, code: 'INVALID_ARGUMENT' }
      if (state.preparing || state.pendingIntent) return { ok: false, code: 'RESTORE_REQUEST_BUSY' }
      const selected = sender && typeof sender === 'object' ? candidates.get(sender) : null
      if (!selected || selected.candidateId !== candidateId) return { ok: false, code: 'RESTORE_SELECTION_EXPIRED' }
      candidates.delete(sender)
      const operation = {
        sender,
        candidateId,
        generation: ++state.generation,
        cancelled: false,
        location: selected.location,
        normalPlan: state.normalPlan,
        getMainWindow: captured.getMainWindow,
      }
      state.preparing = operation
      let source = null
      try {
        if (!requestIsCurrent(operation, captured.getMainWindow)) fail('RESTORE_SELECTION_EXPIRED')
        const profile = normalProfileForRequest()
        if (!sameLocation(selected.location, profile.location)) fail('RESTORE_TARGET_CHANGED')
        if (!currentSnapshotFactsEqual(selected.snapshotDirectory, selected.sourceFacts)) fail('SNAPSHOT_CHANGED')
        operation.location = profile.location
        operation.owner = profile.owner
        operation.requestId = services.randomUUID()
        if (!canonicalUuid(operation.requestId)) fail('RESTORE_REQUEST_ID_INVALID')
        operation.paths = prepareRestoreDirectories(profile.location, operation.requestId)
        let backupResult = null
        let backupError = null
        try {
          const openSource = services.createSnapshotSourceFactory({
            Database: getDatabaseConstructor(),
            resolveDatabasePath: () => (currentPlatform() === 'win32' ? path.win32 : services.path).join(
              selected.snapshotDirectory,
              'database.db',
            ),
          })
          source = openSource()
          if (!source || source.open !== true) fail('SNAPSHOT_SOURCE_UNAVAILABLE')
          backupResult = await services.createSnapshotBackup({
            database: source,
            targetDirectory: operation.paths.snapshotDirectory,
          })
        } catch (error) {
          backupError = error
        } finally {
          if (source && source.open === true) {
            try { source.close() } catch (_) { backupError = new Error('SNAPSHOT_SOURCE_CLOSE_FAILED') }
          }
          source = null
        }
        if (backupError) throw backupError
        if (!backupResult || backupResult.ok !== true ||
            !samePath(backupResult.backupDirectory, operation.paths.snapshotDirectory, currentPlatform())) {
          fail(backupResult && backupResult.code || 'SNAPSHOT_STAGE_FAILED')
        }
        if (!requestIsCurrent(operation, captured.getMainWindow)) fail('RESTORE_SELECTION_EXPIRED')
        const afterSource = captureExternalSnapshot(selected.snapshotDirectory)
        if (afterSource.manifestSha256 !== selected.sourceFacts.manifestSha256 ||
            afterSource.databaseSha256 !== selected.sourceFacts.databaseSha256 ||
            afterSource.manifestIdentity !== selected.sourceFacts.manifestIdentity ||
            afterSource.databaseIdentity !== selected.sourceFacts.databaseIdentity ||
            !sameManifest(afterSource.manifest, selected.sourceFacts.manifest)) fail('SNAPSHOT_CHANGED')
        const snapshotFacts = captureOwnedSnapshot(profile.owner, operation.paths.snapshotDirectory)
        const returnedManifest = captureManifest(backupResult.manifest)
        if (!returnedManifest || !sameManifest(returnedManifest, snapshotFacts.manifest) ||
            snapshotFacts.manifest.schemaVersion !== selected.sourceFacts.manifest.schemaVersion) {
          fail('SNAPSHOT_STAGE_VERIFICATION_FAILED')
        }
        operation.seal = {
          version: 1,
          kind: 'grm-windows-database-restore-snapshot-seal',
          requestId: operation.requestId,
          targetDatabasePath: profile.location.targetDatabasePath,
          stagingDirectoryPath: operation.paths.stagingDirectory,
          schemaVersion: snapshotFacts.manifest.schemaVersion,
          sourceManifest: selected.sourceFacts.manifest,
          sourceManifestSha256: selected.sourceFacts.manifestSha256,
          sourceDatabaseSha256: selected.sourceFacts.databaseSha256,
          snapshotManifest: snapshotFacts.manifest,
          snapshotManifestSha256: snapshotFacts.manifestSha256,
          snapshotDatabaseSha256: snapshotFacts.databaseSha256,
        }
        const sealBytes = Buffer.from(JSON.stringify(operation.seal), 'utf8')
        operation.sealIdentity = writeOwnedFile(profile.owner, operation.paths.sealPath, sealBytes)
        if (!requestIsCurrent(operation, captured.getMainWindow)) fail('RESTORE_SELECTION_EXPIRED')
        ensureNoActive(profile.location, profile.owner)
        if (fileExists(services.fs, operation.paths.stagingDirectory) ||
            fileExists(services.fs, operation.paths.requestPath) || fileExists(services.fs, operation.paths.activePath)) {
          fail('RESTORE_SESSION_EXISTS')
        }
        const pendingIntent = { sender, generation: operation.generation, requestId: operation.requestId, cancelled: false }
        state.pendingIntent = pendingIntent
        const result = captured.requestExit({
          requestId: operation.requestId,
          commit() {
            if (!intentIsCurrent(operation, pendingIntent, captured.getMainWindow)) {
              fail('RESTORE_SELECTION_EXPIRED')
            }
            ensureNoActive(profile.location, profile.owner)
            const seal = verifySeal(profile.owner, operation.paths, {
              requestId: operation.requestId,
              targetDatabasePath: profile.location.targetDatabasePath,
              schemaVersion: operation.seal.schemaVersion,
            })
            if (!sameJsonValue(seal.record, operation.seal)) fail('RESTORE_SNAPSHOT_SEAL_MISMATCH')
            const createdAtMs = services.nowMs()
            if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0 ||
                createdAtMs > Number.MAX_SAFE_INTEGER - REQUEST_TTL_MS) fail('RESTORE_REQUEST_TIME_INVALID')
            const record = {
              formatVersion: 1,
              scope: 'database-only-restore-request',
              requestId: operation.requestId,
              targetDatabasePath: profile.location.targetDatabasePath,
              stagingDirectoryPath: operation.paths.stagingDirectory,
              schemaVersion: operation.seal.schemaVersion,
              createdAtMs,
              expiresAtMs: createdAtMs + REQUEST_TTL_MS,
            }
            const expected = {
              requestId: operation.requestId,
              targetDatabasePath: profile.location.targetDatabasePath,
              stagingDirectoryPath: operation.paths.stagingDirectory,
              schemaVersion: operation.seal.schemaVersion,
              nowMs: createdAtMs,
            }
            const disarm = publishCommittedRequest(operation, pendingIntent, operation.paths, record, expected,
              profile.owner, captured.relaunch, captured.argv)
            pendingIntent.committed = true
            state.pendingIntent = null
            state.normalPlan = null
            return disarm
          },
        })
        if (!result || result.ok !== true) {
          pendingIntent.cancelled = true
          if (state.pendingIntent === pendingIntent) state.pendingIntent = null
          return { ok: false, code: result && result.code || 'RESTORE_EXIT_FAILED' }
        }
        return { ok: true, status: 'exit-pending' }
      } catch (error) {
        if (state.pendingIntent && state.pendingIntent.requestId === operation.requestId) {
          state.pendingIntent.cancelled = true
          state.pendingIntent = null
        }
        return { ok: false, code: safePublicCode(error, 'RESTORE_NOT_READY') }
      } finally {
        if (source && source.open === true) {
          try { source.close() } catch (_) {}
        }
        if (state.preparing === operation) state.preparing = null
      }
    }

    function invalidate(sender) {
      if (sender && typeof sender === 'object') candidates.delete(sender)
      invalidateOperation(sender)
    }

    function cancelPending(sender) {
      if (sender && typeof sender === 'object' && !checkCurrentWindow(sender, captured.getMainWindow)) {
        return { ok: false, code: 'EXIT_STALE_RESPONSE' }
      }
      invalidateOperation(sender)
      return { ok: true }
    }

    state.requestController = Object.freeze({ offer, request, invalidate, cancelPending })
    return state.requestController
  }

  function hasSingleInstanceLock() {
    if (!state.lockHeld || !state.app) return false
    try { return state.app.hasSingleInstanceLock() === true } catch (_) { return false }
  }

  return Object.freeze({
    startWindowsProfile,
    hasSingleInstanceLock,
    createWindowsRestoreRequests,
    getMainDatabaseFactory,
    requiresRestoredLibraryReview,
    observeMainWindow,
    markDatabaseInitialized,
    failMainStartup,
    markMainHandlersReady,
    getWindowsRestoreOutcome,
  })
}

const productionEntry = createWindowsRestoreEntry({
  assertTransferClear(databasePath) {
    const Database = require('better-sqlite3')
    const db = new Database(databasePath, { readonly: true, fileMustExist: true })
    try {
      require('../private/library-transfer').assertOrdinaryTransferClear(db)
    } finally {
      db.close()
    }
  },
})

module.exports = {
  createWindowsRestoreEntry,
  startWindowsProfile: productionEntry.startWindowsProfile,
  hasSingleInstanceLock: productionEntry.hasSingleInstanceLock,
  createWindowsRestoreRequests: productionEntry.createWindowsRestoreRequests,
  getMainDatabaseFactory: productionEntry.getMainDatabaseFactory,
  requiresRestoredLibraryReview: productionEntry.requiresRestoredLibraryReview,
  observeMainWindow: productionEntry.observeMainWindow,
  markDatabaseInitialized: productionEntry.markDatabaseInitialized,
  failMainStartup: productionEntry.failMainStartup,
  markMainHandlersReady: productionEntry.markMainHandlersReady,
  getWindowsRestoreOutcome: productionEntry.getWindowsRestoreOutcome,
}
