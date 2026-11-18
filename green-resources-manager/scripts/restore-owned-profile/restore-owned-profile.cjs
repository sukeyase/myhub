#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { openProfile, present, capture } = require('./profile.cjs')
try {
  const [action, root, ...extra] = process.argv.slice(2)
  if (extra.length || !['restore', 'recover', 'verify'].includes(action)) throw new Error('USAGE_RESTORE_RECOVER_VERIFY_PROFILE')
  const c = openProfile(root)
  const lock = path.join(root, '.restore.lock')
  if (!present(lock)) {
    try { const fd = fs.openSync(lock, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600); fs.closeSync(fd) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  capture(c, lock)
  if (!fs.existsSync('/usr/bin/flock')) throw new Error('FLOCK_UNAVAILABLE')
  const result = spawnSync('/usr/bin/flock', ['-n', '-F', '-E', '75', lock, process.execPath, path.join(__dirname, 'worker.cjs'), action, root], {
    stdio: 'inherit', env: { ...process.env, GRM_RESTORE_FLOCK_WORKER: '1' },
  })
  if (result.status === 75) console.log(JSON.stringify({ ok: false, code: 'PROFILE_BUSY' }))
  if (result.error) throw new Error('WORKER_START_FAILED')
  process.exitCode = result.status ?? 1
} catch (error) { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 }
