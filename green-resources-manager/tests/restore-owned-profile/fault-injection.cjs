'use strict'
// Test-only preload. Never imported by the normal CLI or canonical application.
const fs = require('node:fs')
const path = require('node:path')
const root = process.env.GRM_TEMP_DATA_ROOT
const point = process.env.GRM_RESTORE_FAULT
if (root && point) {
  const target = path.join(root, 'database.db')
  const rawWrite = fs.writeSync
  function kill(name) {
    if (point !== name) return
    rawWrite(1, Buffer.from(JSON.stringify({ fault: name, pid: process.pid }) + '\n'))
    process.kill(process.pid, 'SIGKILL')
  }
  const rawLink = fs.linkSync
  fs.linkSync = function (from, to) {
    const original = from === target && to === path.join(root, '.restore', 'original-retained.db')
    if (original) kill('before-original-link')
    const result = rawLink.apply(this, arguments)
    if (original) kill('after-original-link')
    if (from === target && /failed-candidate-\d+\.db$/.test(to)) kill('after-quarantine-link')
    return result
  }
  const rawUnlink = fs.unlinkSync
  fs.unlinkSync = function (file) {
    const result = rawUnlink.apply(this, arguments)
    if (file === target) kill('after-original-unlink')
    return result
  }
  let outputFd
  let copyKind
  const rawOpen = fs.openSync
  fs.openSync = function (file, flags) {
    const fd = rawOpen.apply(this, arguments)
    if (file === target && typeof flags === 'number' && flags & fs.constants.O_CREAT) outputFd = fd
    return fd
  }
  fs.writeSync = function (fd, buffer, offset, length) {
    if (fd === outputFd && point === `during-${copyKind}-copy`) {
      rawWrite(fd, buffer, offset, Math.min(length, 129))
      kill(point)
    }
    return rawWrite.apply(this, arguments)
  }
  const adapter = require('../../electron/services/database-restore-posix-files')
  const create = adapter.createDatabaseRestorePosixFiles
  adapter.createDatabaseRestorePosixFiles = function (options) {
    const owner = create(options)
    return {
      ...owner,
      writeExclusiveDurable(file, bytes) {
        const match = /\/r([0-3])\.json$/.exec(file)
        if (match) kill(`before-r${match[1]}`)
        const result = owner.writeExclusiveDurable(file, bytes)
        if (match && result.ok) kill(`after-r${match[1]}`)
        return result
      },
      copyExclusiveDurable(source, destination) {
        if (destination === target) copyKind = source.path.endsWith('/rollback.db') ? 'rollback' : 'install'
        const result = owner.copyExclusiveDurable(source, destination)
        if (destination === target && result.ok) kill(`after-${copyKind}-copy`)
        return result
      },
    }
  }
}
