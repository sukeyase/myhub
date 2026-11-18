'use strict'

const { validateDatabaseRestoreJournalRecordPair } = require('./database-restore-journal-record')
const { planDatabaseRestoreJournalUpdate } = require('./database-restore-journal-plan')
const { decideDatabaseRestoreRecovery } = require('./database-restore-recovery-policy')

const METHODS = [
  'acquireOffline', 'prepare', 'observe', 'moveOriginal', 'installCandidate',
  'verifyInstalled', 'restoreOriginal', 'writeCheckpoint', 'restartAndVerify',
]
const FACT_FIELDS = ['target', 'rollback', 'offline', 'connections', 'sidecars', 'schema']

function capture(value, fields) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return null
    const keys = Reflect.ownKeys(value)
    if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) return null
    const result = {}
    for (const field of fields) {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return null
      result[field] = descriptor.value
    }
    return result
  } catch (_) { return null }
}

function expected(journal) {
  return { requestId: journal.requestId, phase: journal.phase, revision: journal.revision }
}

/**
 * Internal orchestration, NOT an Electron/IPC entry point or filesystem adapter.
 * Each injected owner is trusted main-process code bound to ONE admitted request.
 * acquireOffline must drain renderer work, stop writers, close every database and
 * acquire exclusive process ownership. That ownership must survive every await
 * until restartAndVerify transfers it to the verified new process. No timeout here
 * races an unresolved mutating operation. Owners preserve original/rollback files;
 * this coordinator never deletes files or grants permission from caller booleans.
 *
 * Production admission remains disabled until native owners and crash recovery are
 * implemented and verified. In particular, facts are observations, not authority.
 */
function createDatabaseRestoreExecutionCoordinator(dependencies) {
  const owners = capture(dependencies, METHODS)
  if (!owners || METHODS.some(method => typeof owners[method] !== 'function')) {
    throw new TypeError('RESTORE_EXECUTION_OWNERS_REQUIRED')
  }
  let used = false

  async function execute(requestId) {
    const initial = {
      formatVersion: 1, scope: 'database-only-restore-journal', requestId,
      phase: 'prepared', revision: 0,
    }
    if (!validateDatabaseRestoreJournalRecordPair({ journal: initial, expected: expected(initial) }).ok) {
      return { ok: false, code: 'INVALID_RESTORE_REQUEST' }
    }
    // An owner set is bound to one operation; even a failed attempt needs newly
    // admitted owners rather than silently reusing a partially closed application.
    if (used) return { ok: false, code: 'RESTORE_EXECUTION_ALREADY_USED' }
    used = true
    let journal = Object.freeze(initial)
    let lease
    let mutationStarted = false
    let checkpointUncertain = false
    let committed = false
    let step = 'OFFLINE_ACQUIRE_FAILED'

    const context = () => Object.freeze({ requestId, lease, journal })
    const fail = (code, recoveryRequired = false) => ({
      ok: false, code, phase: journal.phase, revision: journal.revision,
      recoveryRequired, restartAttempted: false,
    })
    const observe = async () => {
      const facts = capture(await owners.observe(context()), FACT_FIELDS)
      if (!facts) throw new Error('INVALID_RESTORE_OBSERVATION')
      return facts
    }
    const safeFacts = facts => facts.offline === 'confirmed' &&
      facts.connections === 'clear' && facts.sidecars === 'clear' &&
      facts.schema === 'matched' && facts.rollback === 'verified'

    async function checkpoint(next) {
      // A rejected/throwing write can still have reached disk. Never roll back or
      // restart using a guessed phase; the recovery entry must reconcile the disk.
      checkpointUncertain = true
      const receipt = await owners.writeCheckpoint(Object.freeze({
        requestId, lease, journal: Object.freeze(next), expected: Object.freeze(expected(next)),
      }))
      const captured = capture(receipt, ['ok', 'journal', 'verification', 'restoreReady'])
      if (!captured || captured.ok !== true ||
          captured.verification !== 'database-only-journal-checkpoint-written' ||
          captured.restoreReady !== false ||
          !validateDatabaseRestoreJournalRecordPair({ journal: captured.journal, expected: expected(next) }).ok) {
        throw new Error('RESTORE_CHECKPOINT_FAILED')
      }
      journal = Object.freeze({ ...next })
      checkpointUncertain = false
    }
    async function transition(nextPhase, facts) {
      const plan = planDatabaseRestoreJournalUpdate({
        journal, expected: expected(journal), transition: { nextPhase, ...facts },
      })
      if (!plan.ok) throw new Error(plan.code)
      step = 'RESTORE_CHECKPOINT_FAILED'
      await checkpoint(plan.journal)
    }

    try {
      const acquired = capture(await owners.acquireOffline(Object.freeze({ requestId })), ['ok', 'lease'])
      if (!acquired || acquired.ok !== true || !acquired.lease ||
          (typeof acquired.lease !== 'object' && typeof acquired.lease !== 'function')) return fail(step)
      lease = acquired.lease
      step = 'RESTORE_PREPARATION_FAILED'
      const preparation = capture(await owners.prepare(context()), ['ok', 'schemaVersion', 'verification', 'restoreReady'])
      if (!preparation || preparation.ok !== true ||
          !Number.isSafeInteger(preparation.schemaVersion) || preparation.schemaVersion < 0 ||
          preparation.verification !== 'database-only-preparation' || preparation.restoreReady !== false) return fail(step)
      step = 'RESTORE_PRECONDITIONS_FAILED'
      let facts = await observe()
      if (!safeFacts(facts) || facts.target !== 'original-verified') return fail(step)
      step = 'RESTORE_CHECKPOINT_FAILED'
      await checkpoint(journal)
      // Reobserve after durable preparation: no stale pre-write observation may
      // authorize the first move, even while an offline lease is held.
      step = 'RESTORE_PRECONDITIONS_FAILED'
      facts = await observe()
      if (!safeFacts(facts) || facts.target !== 'original-verified') return fail(step)
      step = 'ORIGINAL_MOVE_FAILED'
      mutationStarted = true
      await owners.moveOriginal(context())
      await transition('original-moved', await observe())
      step = 'CANDIDATE_INSTALL_FAILED'
      facts = await observe()
      if (!safeFacts(facts) || facts.target !== 'absent') throw new Error(step)
      await owners.installCandidate(context())
      step = 'CANDIDATE_VERIFICATION_FAILED'
      // Must reopen candidate through the schema/semantic inspector and close it.
      // A successful copy/rename alone is never acceptance.
      const verified = capture(await owners.verifyInstalled(context()), ['ok'])
      if (!verified || verified.ok !== true) throw new Error(step)
      await transition('candidate-installed', await observe())
      await transition('committed', await observe())
      committed = true
    } catch (_) {
      if (checkpointUncertain) return fail('RESTORE_CHECKPOINT_UNCERTAIN', true)
      if (!mutationStarted) return fail(step)
      const failureCode = step
      try {
        const facts = await observe()
        const recovery = decideDatabaseRestoreRecovery({ phase: journal.phase, ...facts })
        if (!safeFacts(facts) || !recovery.ok) return fail(failureCode, true)
        if (recovery.action === 'KEEP_ORIGINAL' && facts.target === 'original-verified') {
          return fail(failureCode)
        }
        // Failed work is never promoted to committed solely because a file looks
        // like the candidate. Revert only with a verified retained original.
        if (recovery.action !== 'ROLLBACK' && recovery.action !== 'KEEP_RESTORED') {
          return fail(failureCode, true)
        }
        await owners.restoreOriginal(context())
        await transition('rolled-back', await observe())
        return { ...fail(failureCode), rolledBack: true }
      } catch (_) {
        return fail(checkpointUncertain ? 'RESTORE_CHECKPOINT_UNCERTAIN' : 'RESTORE_ROLLBACK_FAILED', true)
      }
    }

    if (committed) {
      // Once restarted, connections may be live. A missing acknowledgement must
      // never trigger filesystem rollback underneath the new application.
      try {
        const result = capture(await owners.restartAndVerify(context()), ['ok', 'requestId', 'phase'])
        if (result && result.ok === true && result.requestId === requestId && result.phase === 'committed') {
          return { ok: true, phase: 'committed', revision: journal.revision, restartVerified: true }
        }
      } catch (_) {}
      return {
        ...fail('RESTORE_RESTART_UNVERIFIED', true), restartAttempted: true,
        committed: true,
      }
    }
  }
  return Object.freeze({ execute })
}

module.exports = { createDatabaseRestoreExecutionCoordinator }
