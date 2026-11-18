'use strict'
// Main-owned, synthetic-profile-only handoff. Renderer tokens never carry paths.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')
const inspectionService = require('./database-snapshot-inspection')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HASH = /^[0-9a-f]{64}$/
const pendingPath = c => path.join(c.root, '.restore-request.json')
const must = value => { if (!value || value.ok !== true) throw new Error(value?.code || 'RESTORE_REQUEST_INVALID'); return value }
function exists(file) { try { fs.lstatSync(file); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
function capture(c, file) { return must(c.owner.captureRegularFile(file)).identity }
function read(c, file) { return must(c.owner.readSmallFile(capture(c, file))).bytes }
function digest(c, file) { return must(c.owner.digest(capture(c, file))).sha256 }
function checkContext(c) {
  if (process.platform !== 'linux' || !c || typeof c.root !== 'string' ||
    path.dirname(c.root) !== path.join(os.tmpdir(), 'grm-owned-app-restore-profiles') ||
    !/^[a-z0-9-]+$/.test(path.basename(c.root))) throw new Error('SYNTHETIC_PROFILE_REQUIRED')
  const marker = JSON.parse(read(c, path.join(c.root, 'synthetic-profile.json')).toString('utf8'))
  if (!marker || Object.keys(marker).length !== 2 || marker.kind !== 'grm-owned-app-restore-fixture' || marker.version !== 1) throw new Error('SYNTHETIC_PROFILE_REQUIRED')
}
function checkSnapshotPath(c, directory) {
  if (typeof directory !== 'string' || directory !== path.resolve(directory) || !directory.startsWith(c.root + path.sep)) throw new Error('SNAPSHOT_OUTSIDE_SYNTHETIC_PROFILE')
  const first = path.relative(c.root, directory).split(path.sep)[0]
  if (first === 'SaveData' || first.startsWith('.')) throw new Error('SNAPSHOT_OUTSIDE_SYNTHETIC_PROFILE')
}
function snapshotFacts(c, directory) {
  checkSnapshotPath(c, directory)
  const manifestSha256 = digest(c, path.join(directory, 'manifest.json'))
  const databaseSha256 = digest(c, path.join(directory, 'database.db'))
  const inspection = must(inspectionService.inspectDatabaseSnapshotBackup({ backupDirectory: directory }))
  // Capture twice around verification, detecting replacement while inspecting.
  if (digest(c, path.join(directory, 'manifest.json')) !== manifestSha256 || digest(c, path.join(directory, 'database.db')) !== databaseSha256) throw new Error('SNAPSHOT_CHANGED')
  return { manifestSha256, databaseSha256, manifest: inspection.manifest }
}
function readPendingSyntheticRestore(c, { revalidateSnapshot = true } = {}) {
  checkContext(c)
  if (!exists(pendingPath(c))) return null
  const value = JSON.parse(read(c, pendingPath(c)).toString('utf8'))
  const fields = ['version', 'kind', 'requestId', 'profile', 'snapshotDirectory', 'manifestSha256', 'databaseSha256']
  if (!value || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key)) ||
    value.version !== 1 || value.kind !== 'grm-owned-ui-restore-request' || typeof value.requestId !== 'string' || !UUID.test(value.requestId) ||
    value.profile !== c.root || typeof value.manifestSha256 !== 'string' || typeof value.databaseSha256 !== 'string' || !HASH.test(value.manifestSha256) || !HASH.test(value.databaseSha256)) throw new Error('RESTORE_REQUEST_INVALID')
  checkSnapshotPath(c, value.snapshotDirectory)
  if (revalidateSnapshot) {
    const facts = snapshotFacts(c, value.snapshotDirectory)
    if (facts.manifestSha256 !== value.manifestSha256 || facts.databaseSha256 !== value.databaseSha256) throw new Error('SNAPSHOT_CHANGED')
  }
  return { requestId: value.requestId, snapshotDirectory: value.snapshotDirectory }
}
function createSyntheticRestoreRequests({ getContext, requestExit, relaunch, argv = process.argv }) {
  const candidates = new WeakMap()
  function availableContext() {
    const c = getContext()
    if (!c) throw new Error('RESTORE_NOT_READY')
    checkContext(c)
    if (exists(c.stage) || exists(pendingPath(c))) throw new Error('RESTORE_SESSION_EXISTS')
    return c
  }
  function offer(sender, snapshotDirectory, manifest) {
    candidates.delete(sender)
    try {
      const c = availableContext()
      const facts = snapshotFacts(c, snapshotDirectory)
      if (JSON.stringify(facts.manifest) !== JSON.stringify(manifest)) throw new Error('SNAPSHOT_CHANGED')
      const candidateId = randomUUID()
      candidates.set(sender, { candidateId, c, snapshotDirectory, ...facts })
      return { state: 'ready', candidateId, displayName: path.basename(snapshotDirectory) }
    } catch (error) { return { state: 'unavailable', code: error.message === 'SNAPSHOT_OUTSIDE_SYNTHETIC_PROFILE' ? error.message : 'RESTORE_NOT_READY' } }
  }
  function request(sender, candidateId) {
    if (typeof candidateId !== 'string' || !UUID.test(candidateId)) return { ok: false, code: 'INVALID_ARGUMENT' }
    const selected = candidates.get(sender)
    if (!selected || selected.candidateId !== candidateId) return { ok: false, code: 'RESTORE_SELECTION_EXPIRED' }
    try {
      const c = availableContext()
      if (c !== selected.c) throw new Error('RESTORE_SELECTION_EXPIRED')
      const verify = () => {
        if (availableContext() !== c) throw new Error('RESTORE_SELECTION_EXPIRED')
        const facts = snapshotFacts(c, selected.snapshotDirectory)
        if (facts.manifestSha256 !== selected.manifestSha256 || facts.databaseSha256 !== selected.databaseSha256) throw new Error('SNAPSHOT_CHANGED')
      }
      verify()
      const requestId = randomUUID()
      const result = requestExit({
        requestId,
        commit() {
          verify()
          const record = { version: 1, kind: 'grm-owned-ui-restore-request', requestId, profile: c.root,
            snapshotDirectory: selected.snapshotDirectory, manifestSha256: selected.manifestSha256, databaseSha256: selected.databaseSha256 }
          const disarm = () => {
            const pending = readPendingSyntheticRestore(c, { revalidateSnapshot: false })
            if (!pending || pending.requestId !== requestId) throw new Error('RESTORE_DISARM_FAILED')
            // Retain the canceled receipt, but remove its actionable name durably.
            fs.renameSync(pendingPath(c), path.join(c.root, `.restore-request-canceled-${randomUUID()}.json`))
            const fd = fs.openSync(c.root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW)
            try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
          }
          try {
            must(c.owner.writeExclusiveDurable(pendingPath(c), Buffer.from(JSON.stringify(record))))
            relaunch({ args: argv.slice(1).filter(arg => !arg.startsWith('--grm-restore')).concat(`--grm-restore-request=${requestId}`) })
          } catch (error) {
            if (exists(pendingPath(c))) {
              try { disarm() } catch (_) { throw new Error('RESTORE_DISARM_FAILED') }
            }
            throw error
          }
          return disarm
        },
      })
      if (!result || result.ok !== true) return { ok: false, code: result?.code || 'RESTORE_EXIT_FAILED' }
      candidates.delete(sender)
      return { ok: true, status: 'exit-pending' }
    } catch (error) {
      return { ok: false, code: ['SNAPSHOT_CHANGED', 'RESTORE_SELECTION_EXPIRED'].includes(error.message) ? error.message : 'RESTORE_NOT_READY' }
    }
  }
  return { offer, request, invalidate: sender => candidates.delete(sender) }
}
module.exports = { createSyntheticRestoreRequests, readPendingSyntheticRestore }
