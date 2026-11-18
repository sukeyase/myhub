'use strict'
// Trusted offline session owner. Admission/whole-session profile locking belong
// to the caller; no app startup, UI, CLI or test dependencies are loaded here.
// verifyRestart(session, hash) is synchronous and must acknowledge the same
// request, hash and schema. The current developer CLI supplies a read-only probe.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
function must(result) { if (!result || result.ok !== true) throw new Error(result?.code || 'OPERATION_FAILED'); return result }
function present(file) { try { fs.lstatSync(file); return true } catch (e) { if (e.code === 'ENOENT') return false; throw e } }
function capture(context, file) { return must(context.owner.captureRegularFile(file)).identity }
function digest(context, file) { return must(context.owner.digest(capture(context, file))).sha256 }
function inspect(context, file) { return must(context.owner.inspectDatabase(capture(context, file))).inspection }
function readJson(context, file) { return JSON.parse(must(context.owner.readSmallFile(capture(context, file))).bytes.toString('utf8')) }
function writeJson(context, file, value) { return must(context.owner.writeExclusiveDurable(file, Buffer.from(JSON.stringify(value)))) }
function syncDirectory(directory) { const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW); try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) } }

const { createDatabaseRestoreExecutionCoordinator } = require('./database-restore-execution-coordinator')
const { validateDatabaseRestoreJournalRecordPair } = require('./database-restore-journal-record')
const { planDatabaseRestoreJournalUpdate } = require('./database-restore-journal-plan')
const { decideDatabaseRestoreRecovery } = require('./database-restore-recovery-policy')
const { inspectDatabaseSnapshotBackup } = require('./database-snapshot-inspection')
const { getLatestVersion } = require('../database/migrations')
const expected = journal => ({ requestId: journal.requestId, phase: journal.phase, revision: journal.revision })
const facts = target => ({ target, rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' })
const makeInitial = requestId => ({ formatVersion: 1, scope: 'database-only-restore-journal', requestId, phase: 'prepared', revision: 0 })
function loadSession(c) {
  const value = readJson(c, path.join(c.stage, 'session.json'))
  const fields = ['version', 'kind', 'requestId', 'schemaVersion', 'originalHash', 'candidateHash']
  if (!value || Object.keys(value).length !== fields.length || fields.some(k => !Object.hasOwn(value, k)) || value.version !== 1 ||
      value.kind !== 'grm-owned-restore-session' || value.schemaVersion !== getLatestVersion() ||
      !/^[a-f0-9]{64}$/.test(value.originalHash) || !/^[a-f0-9]{64}$/.test(value.candidateHash) ||
      !validateDatabaseRestoreJournalRecordPair({ journal: makeInitial(value.requestId), expected: expected(makeInitial(value.requestId)) }).ok) throw new Error('SESSION_INVALID')
  return value
}
function persist(c, journal) {
  must(validateDatabaseRestoreJournalRecordPair({ journal, expected: expected(journal) }))
  writeJson(c, path.join(c.stage, `r${journal.revision}.json`), journal)
  return { ok: true, journal: { ...journal }, verification: 'database-only-journal-checkpoint-written', restoreReady: false }
}
function next(c, journal, phase, target) {
  const planned = must(planDatabaseRestoreJournalUpdate({ journal, expected: expected(journal), transition: { nextPhase: phase, ...facts(target) } }))
  persist(c, planned.journal)
  return planned.journal
}
function journals(c, session) {
  let previous = null
  let missing = false
  for (let revision = 0; revision < 4; revision++) {
    const file = path.join(c.stage, `r${revision}.json`)
    if (!present(file)) { missing = true; continue }
    if (missing) throw new Error('JOURNAL_GAP')
    const record = readJson(c, file)
    must(validateDatabaseRestoreJournalRecordPair({ journal: record, expected: { requestId: session.requestId, phase: record.phase, revision } }))
    if (revision === 0 && record.phase !== 'prepared') throw new Error('JOURNAL_INVALID')
    if (previous) {
      const target = record.phase === 'original-moved' ? 'absent' : record.phase === 'rolled-back' ? 'rollback-verified' : 'candidate-verified'
      const plan = must(planDatabaseRestoreJournalUpdate({ journal: previous, expected: expected(previous), transition: { nextPhase: record.phase, ...facts(target) } }))
      if (JSON.stringify(plan.journal) !== JSON.stringify(record)) throw new Error('JOURNAL_INVALID')
    }
    previous = record
  }
  if (fs.readdirSync(c.stage).some(name => /^r\d+\.json$/.test(name) && !/^r[0-3]\.json$/.test(name))) throw new Error('JOURNAL_INVALID')
  return previous
}
function verifiedHash(c, file, expectedHash) { inspect(c, file); if (digest(c, file) !== expectedHash) throw new Error('DATABASE_IDENTITY_MISMATCH') }
function checkRetained(c, session) { verifiedHash(c, c.rollback, session.originalHash); verifiedHash(c, c.candidate, session.candidateHash) }
function quarantine(c, session) {
  if (!present(c.target)) return
  for (let n = 0; n < 1000; n++) {
    const file = path.join(c.stage, `failed-candidate-${n}.db`)
    if (!present(file)) {
      const metadata = file + '.json'
      const sha256 = digest(c, c.target)
      if (present(metadata)) {
        const existing = readJson(c, metadata)
        if (existing.version !== 1 || existing.requestId !== session.requestId || existing.sha256 !== sha256) continue
      } else writeJson(c, metadata, { version: 1, requestId: session.requestId, sha256 })
      must(c.owner.retainIncompleteCandidate(capture(c, c.target), file)); return
    }
  }
  throw new Error('RETAINED_FILE_LIMIT')
}
function restoreOriginal(c, session) {
  checkRetained(c, session)
  if (present(c.target) && digest(c, c.target) === session.originalHash) { inspect(c, c.target); return }
  quarantine(c, session)
  must(c.owner.copyExclusiveDurable(capture(c, c.rollback), c.target))
  verifiedHash(c, c.target, session.originalHash)
}
function probe(c, session, hash) {
  if (typeof c.verifyRestart !== 'function') throw new Error('RESTART_OWNER_REQUIRED')
  const result = c.verifyRestart(session, hash)
  if (result.ok !== true || result.sha256 !== hash || result.requestId !== session.requestId || result.schemaVersion !== session.schemaVersion) throw new Error('FRESH_PROCESS_VERIFICATION_FAILED')
  return result
}
async function restore(c) {
  if (typeof c.verifyRestart !== 'function') throw new Error('RESTART_OWNER_REQUIRED')
  if (present(c.stage)) throw new Error('SESSION_EXISTS_USE_RECOVER')
  const requestId = crypto.randomUUID()
  let session
  let rollingBack = false
  const owners = {
    acquireOffline: async () => ({ ok: true, lease: Object.freeze({ profile: c.root, pid: process.pid }) }),
    prepare: async () => {
      const current = inspect(c, c.target)
      const selected = path.join(c.snapshot, 'database.db')
      inspect(c, selected)
      must(inspectDatabaseSnapshotBackup({ backupDirectory: c.snapshot }))
      fs.mkdirSync(c.stage, { mode: 0o700 }); syncDirectory(c.root)
      const rollback = must(c.owner.copyExclusiveDurable(capture(c, c.target), c.rollback))
      const candidate = must(c.owner.copyExclusiveDurable(capture(c, selected), c.candidate))
      session = { version: 1, kind: 'grm-owned-restore-session', requestId, schemaVersion: current.schemaVersion, originalHash: rollback.sha256, candidateHash: candidate.sha256 }
      writeJson(c, path.join(c.stage, 'session.json'), session)
      return { ok: true, schemaVersion: current.schemaVersion, verification: 'database-only-preparation', restoreReady: false }
    },
    observe: async ({ journal }) => {
      checkRetained(c, session)
      if (!present(c.target)) return facts('absent')
      const receipt = capture(c, c.target); must(c.owner.inspectSidecars(receipt))
      const hash = must(c.owner.digest(receipt)).sha256
      if (rollingBack && hash === session.originalHash) { inspect(c, c.target); return facts('rollback-verified') }
      if (journal.phase === 'prepared' && !present(c.original) && hash === session.originalHash) { inspect(c, c.target); return facts('original-verified') }
      if (hash === session.candidateHash) { inspect(c, c.target); return facts('candidate-verified') }
      if (hash === session.originalHash) { inspect(c, c.target); return facts('rollback-verified') }
      return facts('unverified')
    },
    moveOriginal: async () => { must(c.owner.movePreservingNoReplace(capture(c, c.target), c.original)) },
    installCandidate: async () => { must(c.owner.copyExclusiveDurable(capture(c, c.candidate), c.target)) },
    verifyInstalled: async () => { verifiedHash(c, c.target, session.candidateHash); return { ok: true } },
    restoreOriginal: async () => { rollingBack = true; restoreOriginal(c, session) },
    writeCheckpoint: async ({ journal }) => persist(c, journal),
    restartAndVerify: async () => { probe(c, session, session.candidateHash); return { ok: true, requestId, phase: 'committed' } },
  }
  const result = await createDatabaseRestoreExecutionCoordinator(owners).execute(requestId)
  return { ...result, requestId, verification: 'owned-profile-fresh-readonly-process' }
}
function recover(c) {
  if (typeof c.verifyRestart !== 'function') throw new Error('RESTART_OWNER_REQUIRED')
  const session = loadSession(c)
  checkRetained(c, session)
  let journal = journals(c, session)
  if (!journal) {
    verifiedHash(c, c.target, session.originalHash)
    return { ok: true, phase: 'not-started', outcome: 'original-kept', requestId: session.requestId }
  }
  if (present(c.target) && present(c.original)) {
    const a = fs.lstatSync(c.target, { bigint: true }); const b = fs.lstatSync(c.original, { bigint: true })
    if (a.ino === b.ino && a.dev === b.dev && a.nlink === 2n && b.nlink === 2n) {
      if (journal.phase !== 'prepared') throw new Error('UNEXPECTED_LINK_PAIR')
      must(c.owner.finishRetainedPair(c.target, c.original, session.originalHash))
    }
  }
  if (present(c.target)) {
    const targetStat = fs.lstatSync(c.target, { bigint: true })
    if (targetStat.nlink === 2n) {
      let completed = false
      for (const name of fs.readdirSync(c.stage).filter(name => /^failed-candidate-\d+\.db$/.test(name))) {
        const file = path.join(c.stage, name)
        const retained = fs.lstatSync(file, { bigint: true })
        if (retained.ino !== targetStat.ino || retained.dev !== targetStat.dev || retained.nlink !== 2n) continue
        const intent = readJson(c, file + '.json')
        if (Object.keys(intent).length !== 3 || intent.version !== 1 || intent.requestId !== session.requestId || !/^[a-f0-9]{64}$/.test(intent.sha256)) throw new Error('RETAINED_INTENT_INVALID')
        must(c.owner.finishRetainedPair(c.target, file, intent.sha256, true))
        completed = true
        break
      }
      if (!completed) throw new Error('UNEXPECTED_LINK_PAIR')
    }
  }
  if (journal.phase === 'committed') {
    verifiedHash(c, c.target, session.candidateHash); probe(c, session, session.candidateHash)
    return { ok: true, phase: 'committed', outcome: 'restored-kept', requestId: session.requestId }
  }
  if (journal.phase === 'rolled-back') {
    verifiedHash(c, c.target, session.originalHash); probe(c, session, session.originalHash)
    return { ok: true, phase: 'rolled-back', outcome: 'original-kept', requestId: session.requestId }
  }
  let target = 'absent'
  if (present(c.target)) {
    const hash = digest(c, c.target)
    if (journal.phase === 'prepared' && hash === session.originalHash) target = 'original-verified'
    else if (hash === session.candidateHash) target = 'candidate-verified'
    else if (hash === session.originalHash) target = 'rollback-verified'
    else target = 'unverified'
  }
  const decision = decideDatabaseRestoreRecovery({ phase: journal.phase, ...facts(target) })
  if (decision.ok && decision.action === 'KEEP_RESTORED') {
    verifiedHash(c, c.target, session.candidateHash)
    journal = next(c, journal, 'committed', 'candidate-verified')
    probe(c, session, session.candidateHash)
    return { ok: true, phase: journal.phase, outcome: 'restored-kept', requestId: session.requestId }
  }
  // An incomplete target is preserved, never deleted. Only this known session's
  // synthetic offline profile is eligible; the production policy stays unchanged.
  if (!decision.ok) {
    if (target !== 'unverified' || !['prepared', 'original-moved'].includes(journal.phase)) throw new Error('RECOVERY_AMBIGUOUS')
    // A prepared checkpoint can survive original movement and a later interrupted
    // rollback copy. Require the moved original as well as the verified rollback.
    verifiedHash(c, c.original, session.originalHash)
  }
  restoreOriginal(c, session)
  journal = next(c, journal, 'rolled-back', 'rollback-verified')
  probe(c, session, session.originalHash)
  return { ok: true, phase: journal.phase, outcome: 'original-kept', requestId: session.requestId }
}
module.exports = { restore, recover, loadSession, probe, journals, must, present, capture, digest, inspect, readJson, writeJson, syncDirectory }
