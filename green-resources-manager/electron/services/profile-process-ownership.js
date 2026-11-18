'use strict'

// flock(2) belongs to an open file description. The helper inherits our open
// description as fd 3; after it exits our fd keeps the lock until PROCESS EXIT.
// Never release this lease in before-quit or after stopping selected services:
// application teardown can still open short-lived database connections.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const held = new Map()

function acquireProfileProcessOwnership(root) {
  if (process.platform !== 'linux' || !path.isAbsolute(root)) throw new Error('PROFILE_LOCK_UNSUPPORTED')
  if (held.has(root)) return held.get(root)
  const lockPath = path.join(root, '.restore.lock')
  const fd = fs.openSync(lockPath, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600)
  try {
    const opened = fs.fstatSync(fd)
    const named = fs.lstatSync(lockPath)
    if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== process.getuid() ||
        named.dev !== opened.dev || named.ino !== opened.ino) throw new Error('PROFILE_LOCK_INVALID')
    const result = spawnSync('/usr/bin/flock', ['-n', '-E', '75', '3'], {
      stdio: ['ignore', 'pipe', 'pipe', fd], timeout: 10000,
    })
    if (result.status === 75) throw new Error('PROFILE_BUSY')
    if (result.error || result.status !== 0) throw new Error('PROFILE_LOCK_UNAVAILABLE')
    const after = fs.lstatSync(lockPath)
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.nlink !== 1) throw new Error('PROFILE_LOCK_CHANGED')
    const lease = Object.freeze({ root, pid: process.pid })
    // Intentionally retain the descriptor, without exporting a release method.
    held.set(root, lease)
    return lease
  } catch (error) {
    fs.closeSync(fd)
    throw error
  }
}

module.exports = { acquireProfileProcessOwnership }
