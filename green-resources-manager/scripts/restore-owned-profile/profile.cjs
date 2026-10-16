'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const Database = require('better-sqlite3')
const { must, present, capture, digest, inspect, readJson, writeJson, syncDirectory } = require('../../electron/services/database-restore-session')
const { createDatabaseRestorePosixFiles } = require('../../electron/services/database-restore-posix-files')
const profiles = path.join(require('node:os').tmpdir(), 'grm-owned-restore-profiles')
function openProfile(root) {
  if (process.platform !== 'linux' || typeof root !== 'string' || path.dirname(root) !== profiles ||
      !/^[a-z0-9-]+$/.test(path.basename(root)) || process.env.GRM_TEMP_DATA_ROOT !== root) throw new Error('EXPLICIT_SYNTHETIC_PROFILE_REQUIRED')
  const owner = createDatabaseRestorePosixFiles({ Database, rootDirectory: root })
  const marker = path.join(root, 'synthetic-profile.json')
  const bytes = must(owner.readSmallFile(must(owner.captureRegularFile(marker)).identity)).bytes
  const parsed = JSON.parse(bytes.toString('utf8'))
  if (parsed.kind !== 'grm-owned-restore-fixture' || parsed.version !== 1 || Object.keys(parsed).length !== 2) throw new Error('SYNTHETIC_MARKER_REQUIRED')
  const stage = path.join(root, '.restore')
  return { root, owner, verifyRestart: (session, hash) => verifyRestart(root, session, hash), target: path.join(root, 'database.db'), snapshot: path.join(root, 'snapshot'), stage,
    candidate: path.join(stage, 'candidate.db'), rollback: path.join(stage, 'rollback.db'), original: path.join(stage, 'original-retained.db') }
}
function verifyRestart(root, session, hash) {
  const child = spawnSync(process.execPath, [path.join(__dirname, 'probe.cjs'), root, hash, session.requestId], {
    encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', GRM_RESTORE_FAULT: '' }, timeout: 30000, maxBuffer: 1024 * 1024,
  })
  if (child.status !== 0) throw new Error('FRESH_PROCESS_VERIFICATION_FAILED')
  const result = JSON.parse(child.stdout.trim())
  if (result.ok !== true || result.sha256 !== hash || result.requestId !== session.requestId || result.schemaVersion !== session.schemaVersion) throw new Error('FRESH_PROCESS_VERIFICATION_FAILED')
  return result
}
module.exports = { Database, profiles, openProfile, must, present, capture, digest, inspect, readJson, writeJson, syncDirectory }
