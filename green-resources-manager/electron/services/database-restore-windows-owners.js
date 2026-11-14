'use strict'

const fs = require('node:fs')
const path = require('node:path')

const { createDatabaseRestoreExecutionCoordinator } = require('./database-restore-execution-coordinator')
const { createDatabaseRestorePreparation } = require('./database-restore-preparation')
const { createDatabaseRestoreTargetInspector } = require('./database-restore-target-inspection')
const { inspectDatabaseSnapshotBackup } = require('./database-snapshot-inspection')
const { createDatabaseRestoreWindowsFiles } = require('./database-restore-windows-files')
const { decideDatabaseRestoreRecovery } = require('./database-restore-recovery-policy')
const { writeDatabaseRestoreJournalCheckpoint } = require('./database-restore-journal-store')

const DEPENDENCY_FIELDS = [
  'Database', 'bindings', 'acquireOffline', 'verifyOfflineLease', 'restartAndVerify',
]
const BINDING_FIELDS = [
  'rootDirectory', 'targetDatabasePath', 'backupDirectory', 'stagingDirectory',
]
const EXECUTION_CONTEXT_FIELDS = ['requestId', 'lease', 'journal']
const CHECKPOINT_CONTEXT_FIELDS = ['requestId', 'lease', 'journal', 'expected']
const SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']

function captureDataObject(value, fields) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return null
    const keys = Reflect.ownKeys(value)
    if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) return null
    const captured = Object.create(null)
    for (const field of fields) {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return null
      captured[field] = descriptor.value
    }
    return captured
  } catch (_) {
    return null
  }
}

function fail(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function normalizeBoundPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || value.includes('\u0000')) {
    throw fail('RESTORE_WINDOWS_BINDINGS_INVALID')
  }
  const normalized = path.win32.normalize(value)
  const root = path.win32.parse(normalized).root
  if (normalized !== value || !/^[a-z]:\\$/i.test(root)) {
    throw fail('RESTORE_WINDOWS_BINDINGS_INVALID')
  }
  const segments = normalized.slice(root.length).split('\\').filter(Boolean)
  if (segments.length === 0 || segments.some(segment =>
    segment === '.' || segment === '..' || /[<>:"|?*]/.test(segment) || /[ .]$/.test(segment) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
    throw fail('RESTORE_WINDOWS_BINDINGS_INVALID')
  }
  return normalized
}

function samePath(left, right) {
  return path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase()
}

function isStrictChild(root, candidate) {
  const relative = path.win32.relative(root.toLowerCase(), candidate.toLowerCase())
  return relative !== '' && !path.win32.isAbsolute(relative) &&
    relative !== '..' && !relative.startsWith('..\\')
}

function pathsOverlap(left, right) {
  return samePath(left, right) || isStrictChild(left, right) || isStrictChild(right, left)
}

function readBindings(value) {
  const captured = captureDataObject(value, BINDING_FIELDS)
  if (!captured) throw fail('RESTORE_WINDOWS_BINDINGS_INVALID')
  const bindings = Object.create(null)
  for (const field of BINDING_FIELDS) bindings[field] = normalizeBoundPath(captured[field])
  const { rootDirectory, targetDatabasePath, backupDirectory, stagingDirectory } = bindings
  if (!isStrictChild(rootDirectory, targetDatabasePath) ||
      !isStrictChild(rootDirectory, backupDirectory) ||
      !isStrictChild(rootDirectory, stagingDirectory) ||
      pathsOverlap(targetDatabasePath, backupDirectory) ||
      pathsOverlap(targetDatabasePath, stagingDirectory) ||
      pathsOverlap(backupDirectory, stagingDirectory)) {
    throw fail('RESTORE_WINDOWS_BINDINGS_INVALID')
  }
  return Object.freeze(bindings)
}

function readOrdinaryDirectoryIdentity(directoryPath) {
  const stat = fs.lstatSync(directoryPath, { bigint: true })
  if (!stat.isDirectory() || stat.isSymbolicLink() || typeof stat.dev !== 'bigint' || typeof stat.ino !== 'bigint') {
    throw fail('RESTORE_WINDOWS_DIRECTORY_INVALID')
  }
  const canonicalPath = fs.realpathSync.native(directoryPath)
  if (!samePath(canonicalPath, directoryPath)) throw fail('RESTORE_WINDOWS_DIRECTORY_INVALID')
  return Object.freeze({ path: directoryPath, dev: stat.dev, ino: stat.ino })
}

function sameDirectoryIdentity(expected) {
  try {
    const current = readOrdinaryDirectoryIdentity(expected.path)
    return current.dev === expected.dev && current.ino === expected.ino
  } catch (_) {
    return false
  }
}

function captureLeaseEvidence(value) {
  const captured = captureDataObject(value, ['ok', 'offline', 'connections'])
  if (!captured || captured.ok !== true ||
      (captured.offline !== 'confirmed' && captured.offline !== 'not-confirmed') ||
      !['clear', 'blocked', 'unknown'].includes(captured.connections)) return null
  return captured
}

/**
 * Internal Windows owner composition only. acquireOffline returns {ok, lease};
 * verifyOfflineLease returns {ok, offline, connections}, with both facts taken
 * from the same lease. Missing or malformed callbacks fail closed. No production
 * application owner is wired here yet; a future main-process owner must supply
 * real stop-write/connection and restart implementations. Controlled callbacks
 * in tests prove only this composition, never Electron shutdown or a cold restart.
 */
function createDatabaseRestoreWindowsOwners(dependencies) {
  if (process.platform !== 'win32') throw fail('UNSUPPORTED_PLATFORM')
  const captured = captureDataObject(dependencies, DEPENDENCY_FIELDS)
  if (!captured || typeof captured.acquireOffline !== 'function' ||
      typeof captured.verifyOfflineLease !== 'function' ||
      typeof captured.restartAndVerify !== 'function') {
    throw fail('RESTORE_WINDOWS_CALLBACKS_REQUIRED')
  }
  if (typeof captured.Database !== 'function') throw fail('RESTORE_WINDOWS_DATABASE_REQUIRED')

  const bindings = readBindings(captured.bindings)
  const targetParentIdentity = readOrdinaryDirectoryIdentity(path.win32.dirname(bindings.targetDatabasePath))
  const files = createDatabaseRestoreWindowsFiles({ rootDirectory: bindings.rootDirectory })
  const preparation = createDatabaseRestorePreparation({
    Database: captured.Database,
    resolveDatabasePath: () => bindings.targetDatabasePath,
  })
  const targetInspector = createDatabaseRestoreTargetInspector({
    Database: captured.Database,
    resolveDatabasePath: () => bindings.targetDatabasePath,
  })

  const stagingDirectory = bindings.stagingDirectory
  const candidateDirectory = path.win32.join(stagingDirectory, 'candidate')
  const rollbackDirectory = path.win32.join(stagingDirectory, 'rollback')
  const candidatePath = path.win32.join(candidateDirectory, 'database.db')
  const rollbackPath = path.win32.join(rollbackDirectory, 'database.db')
  const originalRetainedPath = path.win32.join(stagingDirectory, 'original-retained.db')
  const failedCandidatePath = path.win32.join(stagingDirectory, 'failed-candidate.db')
  const journalDirectory = path.win32.join(stagingDirectory, 'journal')

  const state = {
    requestId: null,
    lease: null,
    prepared: false,
    schemaVersion: null,
    preparationResult: null,
    targetReceipt: null,
    candidateReceipt: null,
    rollbackReceipt: null,
    originalRetainedReceipt: null,
    failedCandidateReceipt: null,
    candidateVerification: null,
    rollbackVerification: null,
    installedCandidateVerified: false,
    lastObservation: null,
    journalDirectoryIdentity: null,
  }

  function captureReceipt(filePath) {
    const result = files.captureRegularFile(filePath)
    if (!result || result.ok !== true || !result.identity || typeof result.identity !== 'object') return null
    return result.identity
  }

  function verifyReceipt(identity) {
    if (!identity) return { ok: false, code: 'IDENTITY_INVALID' }
    try { return files.verifyCapturedFile(identity) } catch (_) { return { ok: false, code: 'FILESYSTEM_OPERATION_FAILED' } }
  }

  function verifyReceiptPair(first, second) {
    try {
      const result = files.verifyCapturedFiles([first, second])
      if (result && result.ok === true && Array.isArray(result.results) && result.results.length === 2) {
        return result.results
      }
    } catch (_) { /* Fail closed if the shared verification cannot complete. */ }
    return [{ ok: false, code: 'FILESYSTEM_OPERATION_FAILED' }, { ok: false, code: 'FILESYSTEM_OPERATION_FAILED' }]
  }

  function inspectSnapshotContent(directoryPath, before) {
    if (!before || before.ok !== true) {
      return {
        before,
        inspection: { ok: false, code: 'SNAPSHOT_RECEIPT_UNVERIFIED' },
        after: null,
        schemaVersion: null,
        verified: false,
      }
    }
    let inspection
    try { inspection = inspectDatabaseSnapshotBackup({ backupDirectory: directoryPath }) } catch (_) {
      inspection = { ok: false, code: 'SNAPSHOT_UNAVAILABLE' }
    }
    const schemaVersion = inspection && inspection.ok === true && inspection.manifest
      ? inspection.manifest.schemaVersion
      : null
    return { before, inspection, after: null, schemaVersion, verified: false }
  }

  function finishSnapshot(snapshot, after) {
    const { before, inspection, schemaVersion } = snapshot
    const verified = Boolean(before && before.ok === true && inspection && inspection.ok === true &&
      inspection.verification === 'database-only' && inspection.restoreReady === false &&
      Number.isSafeInteger(schemaVersion) && after && after.ok === true)
    return { before, inspection, after, schemaVersion, verified }
  }

  function inspectSnapshot(directoryPath, receipt) {
    const snapshot = inspectSnapshotContent(directoryPath, verifyReceipt(receipt))
    if (!snapshot.before || snapshot.before.ok !== true) return snapshot
    return finishSnapshot(snapshot, verifyReceipt(receipt))
  }

  // Both snapshots remain bracketed by fresh checks in the same synchronous observation.
  function inspectSnapshotPair(candidateReceipt, rollbackReceipt) {
    const before = verifyReceiptPair(candidateReceipt, rollbackReceipt)
    const candidate = inspectSnapshotContent(candidateDirectory, before[0])
    const rollback = inspectSnapshotContent(rollbackDirectory, before[1])
    const candidateReady = candidate.before && candidate.before.ok === true
    const rollbackReady = rollback.before && rollback.before.ok === true
    let candidateAfter = null
    let rollbackAfter = null
    if (candidateReady && rollbackReady) {
      ;[candidateAfter, rollbackAfter] = verifyReceiptPair(candidateReceipt, rollbackReceipt)
    } else if (candidateReady) {
      candidateAfter = verifyReceipt(candidateReceipt)
    } else if (rollbackReady) {
      rollbackAfter = verifyReceipt(rollbackReceipt)
    }
    return [
      candidateReady ? finishSnapshot(candidate, candidateAfter) : candidate,
      rollbackReady ? finishSnapshot(rollback, rollbackAfter) : rollback,
    ]
  }

  async function verifyLease(lease) {
    if (!lease || lease !== state.lease) return null
    let result
    try { result = await captured.verifyOfflineLease(lease) } catch (_) { return null }
    return captureLeaseEvidence(result)
  }

  function readExecutionContext(value) {
    const context = captureDataObject(value, EXECUTION_CONTEXT_FIELDS)
    if (!context || context.requestId !== state.requestId || context.lease !== state.lease || !state.lease) return null
    return context
  }

  function readCheckpointContext(value) {
    const context = captureDataObject(value, CHECKPOINT_CONTEXT_FIELDS)
    if (!context || context.requestId !== state.requestId || context.lease !== state.lease || !state.lease) return null
    return context
  }

  function observeSidecars() {
    const paths = [
      bindings.targetDatabasePath,
      path.win32.join(bindings.backupDirectory, 'database.db'),
      candidatePath,
      rollbackPath,
      originalRetainedPath,
      failedCandidatePath,
    ]
    let unknown = false
    for (const filePath of paths) {
      for (const suffix of SIDECAR_SUFFIXES) {
        try {
          fs.lstatSync(filePath + suffix, { bigint: true })
          return 'blocked'
        } catch (error) {
          if (error && error.code === 'ENOENT') continue
          unknown = true
        }
      }
    }
    return unknown ? 'unknown' : 'clear'
  }

  function arePreparedDirectoriesOrdinary() {
    try {
      readOrdinaryDirectoryIdentity(stagingDirectory)
      readOrdinaryDirectoryIdentity(candidateDirectory)
      readOrdinaryDirectoryIdentity(rollbackDirectory)
      return true
    } catch (_) {
      return false
    }
  }

  function targetStatus(targetInspection, receiptCheck) {
    if (targetInspection && targetInspection.ok === true &&
        targetInspection.verification === 'existing-database-readonly' && targetInspection.restoreReady === false &&
        receiptCheck && receiptCheck.ok === true &&
        targetInspection.schemaVersion === state.schemaVersion && state.targetReceipt) {
      if (state.targetReceipt.kind === 'original') return 'original-verified'
      if (state.targetReceipt.kind === 'rollback') return 'rollback-verified'
      if (state.targetReceipt.kind === 'candidate' && state.installedCandidateVerified) return 'candidate-verified'
    }
    return 'unverified'
  }

  function inspectUnownedTarget(parentCurrent) {
    if (!parentCurrent) return 'unverified'
    try {
      fs.lstatSync(bindings.targetDatabasePath, { bigint: true })
      return 'unverified'
    } catch (error) {
      if (error && error.code === 'ENOENT') return 'absent'
      return 'unverified'
    }
  }

  function schemaStatus(targetInspection, target, candidateVerification, rollbackVerification) {
    if (target === 'unverified' && (!targetInspection || targetInspection.ok !== true)) return 'unknown'
    if (targetInspection && targetInspection.ok !== true) return 'unknown'
    if (!targetInspection && target !== 'absent') return 'unknown'
    if (!rollbackVerification || !rollbackVerification.verified) return 'unknown'
    if (target === 'original-verified' && (!candidateVerification || !candidateVerification.verified)) return 'unknown'
    const versions = [rollbackVerification.schemaVersion]
    if (targetInspection && targetInspection.ok === true) versions.push(targetInspection.schemaVersion)
    if (target === 'original-verified') versions.push(candidateVerification.schemaVersion)
    if (versions.some(version => !Number.isSafeInteger(version))) return 'unknown'
    if (versions.some(version => version !== state.schemaVersion)) return 'mismatch'
    return 'matched'
  }

  async function acquireOffline(input) {
    const request = captureDataObject(input, ['requestId'])
    if (!request || typeof request.requestId !== 'string' || state.lease) return { ok: false, lease: null }
    let result
    try { result = await captured.acquireOffline(Object.freeze({ requestId: request.requestId })) } catch (_) {
      return { ok: false, lease: null }
    }
    const acquired = captureDataObject(result, ['ok', 'lease'])
    if (!acquired || acquired.ok !== true || !acquired.lease ||
        (typeof acquired.lease !== 'object' && typeof acquired.lease !== 'function')) {
      return { ok: false, lease: null }
    }
    state.requestId = request.requestId
    state.lease = acquired.lease
    const evidence = await verifyLease(state.lease)
    if (!evidence || evidence.offline !== 'confirmed' || evidence.connections !== 'clear') {
      state.lease = null
      state.requestId = null
      return { ok: false, lease: null }
    }
    return { ok: true, lease: state.lease }
  }

  async function prepare(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context) return { ok: false, code: 'RESTORE_WINDOWS_CONTEXT_INVALID' }
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear') {
      return { ok: false, code: 'RESTORE_OFFLINE_LEASE_UNVERIFIED' }
    }
    const originalReceipt = captureReceipt(bindings.targetDatabasePath)
    if (!originalReceipt) return { ok: false, code: 'RESTORE_PREPARATION_CAPTURE_FAILED' }

    let result
    try {
      result = await preparation.prepare({
        backupDirectory: bindings.backupDirectory,
        stagingDirectory,
      })
    } catch (_) {
      return { ok: false, code: 'RESTORE_PREPARATION_FAILED' }
    }
    if (!result || result.ok !== true || !Number.isSafeInteger(result.schemaVersion) ||
        result.schemaVersion < 1 || result.verification !== 'database-only-preparation' ||
        result.restoreReady !== false) return result || { ok: false, code: 'RESTORE_PREPARATION_FAILED' }
    const candidateReceipt = captureReceipt(candidatePath)
    const rollbackReceipt = captureReceipt(rollbackPath)
    if (!originalReceipt || !candidateReceipt || !rollbackReceipt) {
      return { ok: false, code: 'RESTORE_PREPARATION_CAPTURE_FAILED' }
    }

    let targetInspection
    try { targetInspection = targetInspector.inspect() } catch (_) { targetInspection = { ok: false } }
    const originalVerification = verifyReceipt(originalReceipt)
    const [candidateVerification, rollbackVerification] = inspectSnapshotPair(candidateReceipt, rollbackReceipt)
    if (!targetInspection || targetInspection.ok !== true ||
        targetInspection.verification !== 'existing-database-readonly' || targetInspection.restoreReady !== false ||
        targetInspection.schemaVersion !== result.schemaVersion ||
        !originalVerification || originalVerification.ok !== true ||
        !candidateVerification.verified || candidateVerification.schemaVersion !== result.schemaVersion ||
        !rollbackVerification.verified || rollbackVerification.schemaVersion !== result.schemaVersion) {
      return { ok: false, code: 'RESTORE_PREPARATION_VERIFICATION_FAILED' }
    }
    const leaseAfterPreparation = await verifyLease(context.lease)
    const originalAfterLease = verifyReceipt(originalReceipt)
    if (!leaseAfterPreparation || leaseAfterPreparation.offline !== 'confirmed' ||
        leaseAfterPreparation.connections !== 'clear' || !originalAfterLease || originalAfterLease.ok !== true) {
      return { ok: false, code: 'RESTORE_PREPARATION_VERIFICATION_FAILED' }
    }

    state.prepared = true
    state.schemaVersion = result.schemaVersion
    state.preparationResult = result
    state.targetReceipt = { kind: 'original', identity: originalReceipt }
    state.candidateReceipt = candidateReceipt
    state.rollbackReceipt = rollbackReceipt
    state.candidateVerification = candidateVerification
    state.rollbackVerification = rollbackVerification
    return {
      ok: true,
      schemaVersion: result.schemaVersion,
      verification: 'database-only-preparation',
      restoreReady: false,
    }
  }

  async function observe(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context || !state.prepared) throw fail('RESTORE_WINDOWS_CONTEXT_INVALID')
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence) throw fail('RESTORE_OFFLINE_LEASE_UNVERIFIED')
    if (leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear') {
      const facts = {
        target: 'unverified', rollback: 'unverified', offline: leaseEvidence.offline,
        connections: leaseEvidence.connections, sidecars: 'unknown', schema: 'unknown',
      }
      state.lastObservation = {
        phase: context.journal.phase,
        revision: context.journal.revision,
        facts,
      }
      return facts
    }

    const [candidateVerification, rollbackVerification] = inspectSnapshotPair(state.candidateReceipt, state.rollbackReceipt)
    state.candidateVerification = candidateVerification
    state.rollbackVerification = rollbackVerification
    if (state.originalRetainedReceipt) {
      const originalRetainedCheck = verifyReceipt(state.originalRetainedReceipt)
      if (!originalRetainedCheck || originalRetainedCheck.ok !== true) throw fail('ORIGINAL_RETAINED_FILE_CHANGED')
    }
    if (state.failedCandidateReceipt) {
      const failedCandidateCheck = verifyReceipt(state.failedCandidateReceipt)
      if (!failedCandidateCheck || failedCandidateCheck.ok !== true) throw fail('FAILED_CANDIDATE_FILE_CHANGED')
    }

    const parentCurrent = sameDirectoryIdentity(targetParentIdentity)
    let target = 'unverified'
    let targetInspection = null
    let receiptCheck = null
    if (parentCurrent && state.targetReceipt) {
      receiptCheck = verifyReceipt(state.targetReceipt.identity)
      if (receiptCheck && receiptCheck.ok === true) {
        try { targetInspection = targetInspector.inspect() } catch (_) {
          targetInspection = { ok: false, code: 'TARGET_READ_FAILED' }
        }
        target = targetStatus(targetInspection, receiptCheck)
      }
    } else if (!state.targetReceipt) {
      target = inspectUnownedTarget(parentCurrent)
    }
    const sidecars = !arePreparedDirectoriesOrdinary() || !parentCurrent ? 'unknown' : observeSidecars()
    const schema = schemaStatus(targetInspection, target, candidateVerification, rollbackVerification)

    const facts = {
      target,
      rollback: rollbackVerification.verified ? 'verified' : 'unverified',
      offline: leaseEvidence.offline,
      connections: leaseEvidence.connections,
      sidecars,
      schema,
    }
    state.lastObservation = {
      phase: context.journal.phase,
      revision: context.journal.revision,
      facts,
    }
    return facts
  }

  async function moveOriginal(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context || !state.prepared) throw fail('RESTORE_WINDOWS_CONTEXT_INVALID')
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear' ||
        !state.targetReceipt || state.targetReceipt.kind !== 'original') throw fail('RESTORE_PRECONDITIONS_FAILED')
    const result = files.movePreservingNoReplace(state.targetReceipt.identity, originalRetainedPath)
    if (!result || result.ok !== true || !result.identity) throw fail(result && result.code || 'ORIGINAL_MOVE_FAILED')
    state.originalRetainedReceipt = result.identity
    state.targetReceipt = null
    state.installedCandidateVerified = false
    const retainedCheck = verifyReceipt(state.originalRetainedReceipt)
    if (!retainedCheck || retainedCheck.ok !== true) throw fail('ORIGINAL_MOVE_VERIFICATION_FAILED')
  }

  async function installCandidate(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context || !state.prepared) throw fail('RESTORE_WINDOWS_CONTEXT_INVALID')
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear' ||
        state.targetReceipt) throw fail('RESTORE_PRECONDITIONS_FAILED')
    if (!state.candidateVerification || !state.candidateVerification.verified) throw fail('CANDIDATE_SNAPSHOT_UNVERIFIED')
    const result = files.copyExclusiveFlushed(state.candidateReceipt, bindings.targetDatabasePath)
    if (!result || result.ok !== true || !result.identity) throw fail(result && result.code || 'CANDIDATE_INSTALL_FAILED')
    state.targetReceipt = { kind: 'candidate', identity: result.identity }
    state.installedCandidateVerified = false
  }

  async function verifyInstalled(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context || !state.prepared || !state.targetReceipt || state.targetReceipt.kind !== 'candidate') return { ok: false }
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear') return { ok: false }
    const [candidateVerification, rollbackVerification] = inspectSnapshotPair(state.candidateReceipt, state.rollbackReceipt)
    state.candidateVerification = candidateVerification
    state.rollbackVerification = rollbackVerification
    if (!candidateVerification.verified || candidateVerification.schemaVersion !== state.schemaVersion ||
        !rollbackVerification.verified || rollbackVerification.schemaVersion !== state.schemaVersion) return { ok: false }
    const receiptCheck = verifyReceipt(state.targetReceipt.identity)
    if (!receiptCheck || receiptCheck.ok !== true) return { ok: false }
    let inspection
    try { inspection = targetInspector.inspect() } catch (_) { inspection = { ok: false } }
    if (!inspection || inspection.ok !== true ||
        inspection.verification !== 'existing-database-readonly' || inspection.restoreReady !== false ||
        inspection.schemaVersion !== state.schemaVersion ||
        !arePreparedDirectoriesOrdinary() || observeSidecars() !== 'clear') return { ok: false }
    state.installedCandidateVerified = true
    return { ok: true }
  }

  async function restoreOriginal(contextValue) {
    const context = readExecutionContext(contextValue)
    const lastObservation = state.lastObservation
    if (!context || !state.prepared || !lastObservation ||
        lastObservation.phase !== context.journal.phase || lastObservation.revision !== context.journal.revision) {
      throw fail('RESTORE_WINDOWS_CONTEXT_INVALID')
    }
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear') {
      throw fail('RESTORE_OFFLINE_LEASE_UNVERIFIED')
    }
    const facts = lastObservation.facts
    const decision = decideDatabaseRestoreRecovery({ phase: context.journal.phase, ...facts })
    // A verified installed candidate may be rolled back before commit when the
    // policy returns KEEP_RESTORED; committed-phase rollback remains excluded.
    const recoveryActionAllowed = decision && decision.ok === true && (
      decision.action === 'ROLLBACK' ||
      (context.journal.phase === 'candidate-installed' && decision.action === 'KEEP_RESTORED')
    )
    if (!recoveryActionAllowed || facts.rollback !== 'verified' ||
        facts.offline !== 'confirmed' || facts.connections !== 'clear' || facts.sidecars !== 'clear' ||
        facts.schema !== 'matched') throw fail('RESTORE_RECOVERY_NOT_ALLOWED')

    if (facts.target === 'candidate-verified') {
      if (!state.installedCandidateVerified || !state.targetReceipt || state.targetReceipt.kind !== 'candidate') {
        throw fail('RESTORE_TARGET_UNVERIFIED')
      }
      const retained = files.movePreservingNoReplace(state.targetReceipt.identity, failedCandidatePath)
      if (!retained || retained.ok !== true || !retained.identity) throw fail(retained && retained.code || 'FAILED_CANDIDATE_RETAIN_FAILED')
      state.failedCandidateReceipt = retained.identity
      state.targetReceipt = null
      state.installedCandidateVerified = false
    } else if (facts.target !== 'absent') {
      throw fail('RESTORE_TARGET_UNVERIFIED')
    }

    const rollbackVerification = inspectSnapshot(rollbackDirectory, state.rollbackReceipt)
    if (!rollbackVerification.verified || rollbackVerification.schemaVersion !== state.schemaVersion) {
      throw fail('ROLLBACK_SNAPSHOT_UNVERIFIED')
    }
    const restored = files.copyExclusiveFlushed(state.rollbackReceipt, bindings.targetDatabasePath)
    if (!restored || restored.ok !== true || !restored.identity) throw fail(restored && restored.code || 'ORIGINAL_RESTORE_FAILED')
    state.targetReceipt = { kind: 'rollback', identity: restored.identity }
    const restoredReceiptCheck = verifyReceipt(restored.identity)
    if (!restoredReceiptCheck || restoredReceiptCheck.ok !== true) {
      throw fail('ORIGINAL_RESTORE_VERIFICATION_FAILED')
    }
    let restoredInspection
    try { restoredInspection = targetInspector.inspect() } catch (_) { restoredInspection = { ok: false } }
    if (!restoredInspection || restoredInspection.ok !== true ||
        restoredInspection.schemaVersion !== state.schemaVersion || restoredInspection.restoreReady !== false) {
      throw fail('ORIGINAL_RESTORE_VERIFICATION_FAILED')
    }
  }

  function ensureJournalDirectory() {
    if (!state.prepared) throw fail('RESTORE_PREPARATION_REQUIRED')
    if (state.journalDirectoryIdentity) {
      if (!sameDirectoryIdentity(state.journalDirectoryIdentity)) throw fail('RESTORE_JOURNAL_DIRECTORY_CHANGED')
      return
    }
    try { fs.mkdirSync(journalDirectory, { mode: 0o700 }) } catch (_) {
      throw fail('RESTORE_JOURNAL_DIRECTORY_CREATE_FAILED')
    }
    state.journalDirectoryIdentity = readOrdinaryDirectoryIdentity(journalDirectory)
  }

  async function writeCheckpoint(input) {
    const context = readCheckpointContext(input)
    if (!context || !state.prepared) throw fail('RESTORE_WINDOWS_CONTEXT_INVALID')
    const leaseEvidence = await verifyLease(context.lease)
    if (!leaseEvidence || leaseEvidence.offline !== 'confirmed' || leaseEvidence.connections !== 'clear') {
      throw fail('RESTORE_OFFLINE_LEASE_UNVERIFIED')
    }
    ensureJournalDirectory()
    return writeDatabaseRestoreJournalCheckpoint({
      journalDirectory,
      journal: context.journal,
      expected: context.expected,
    })
  }

  async function restartAndVerify(contextValue) {
    const context = readExecutionContext(contextValue)
    if (!context || context.journal.phase !== 'committed') return { ok: false, requestId: null, phase: null }
    return captured.restartAndVerify(Object.freeze({
      requestId: context.requestId,
      phase: context.journal.phase,
      lease: context.lease,
      journal: context.journal,
    }))
  }

  // These are trusted main-process injection seams, not production stop-write or
  // restart implementations. A future application owner must supply real lease
  // and restart owners; the controlled callbacks in this batch's spec do not prove
  // that Electron writers stopped, every connection closed, or a new process ran.
  const coordinator = createDatabaseRestoreExecutionCoordinator({
    acquireOffline,
    prepare,
    observe,
    moveOriginal,
    installCandidate,
    verifyInstalled,
    restoreOriginal,
    writeCheckpoint,
    restartAndVerify,
  })

  return Object.freeze({
    async execute(requestId) {
      const result = await coordinator.execute(requestId)
      return Object.freeze({
        ...result,
        integrationScope: 'internal-windows-database-restore-owners',
        restoreReady: false,
      })
    },
  })
}

module.exports = { createDatabaseRestoreWindowsOwners }
