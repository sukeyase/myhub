'use strict'
// A notification acknowledgment is separate from restore/admission evidence.
const fs = require('node:fs')
const path = require('node:path')
const { secureHandle } = require('../utils/ipc-gate')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const fields = ['version', 'kind', 'initiatingRequestId', 'requestId', 'outcome']
const WINDOWS_ACK_KIND = 'grm-windows-restore-result-notified'
const fail = code => ({ ok: false, code })
const must = value => { if (!value || value.ok !== true) throw new Error('OUTCOME_ACK_FAILED'); return value }
function same(left, right) {
  return left.initiatingRequestId === right.initiatingRequestId && left.requestId === right.requestId && left.outcome === right.outcome
}
function validIdentity(value) {
  return value && typeof value.initiatingRequestId === 'string' && UUID.test(value.initiatingRequestId) && typeof value.requestId === 'string' && UUID.test(value.requestId)
}
function readAcknowledgment(current) {
  const file = path.join(current.context.stage, 'result-notified.json')
  try { fs.lstatSync(file) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
  const owner = current.context.owner
  const receipt = must(owner.captureRegularFile(file)).identity
  const record = JSON.parse(must(owner.readSmallFile(receipt)).bytes.toString('utf8'))
  if (!record || Object.keys(record).length !== fields.length || fields.some(field => !Object.hasOwn(record, field)) ||
    record.version !== 1 || record.kind !== 'grm-owned-restore-result-notified' || !validIdentity(record) || !same(record, current)) throw new Error('OUTCOME_ACK_INVALID')
  return record
}
function windowsFileOwner(current) {
  const owner = current.context.owner
  if (!owner || typeof owner.captureRegularFile !== 'function' || typeof owner.verifyCapturedFile !== 'function' ||
    typeof owner.readSmallFile !== 'function' || typeof owner.writeExclusiveFlushed !== 'function') throw new Error('OUTCOME_OWNER_INVALID')
  return owner
}
function captureWindowsResult(current, owner) {
  const resultPath = path.join(current.context.stage, 'result.json')
  const captured = must(owner.captureRegularFile(resultPath))
  must(owner.verifyCapturedFile(captured.identity))
  return captured.identity
}
function parseWindowsAcknowledgment(bytes, current) {
  const record = JSON.parse(bytes.toString('utf8'))
  if (!record || Object.keys(record).length !== fields.length || fields.some(field => !Object.hasOwn(record, field)) ||
    record.version !== 1 || record.kind !== WINDOWS_ACK_KIND || !validIdentity(record) ||
    !['restored', 'rolled-back'].includes(record.outcome) || !same(record, current)) throw new Error('OUTCOME_ACK_INVALID')
  return record
}
function readWindowsAcknowledgment(current, owner, resultIdentity) {
  const file = path.join(current.context.stage, 'result-notified.json')
  const captured = owner.captureRegularFile(file)
  if (!captured || captured.ok !== true) {
    try { fs.lstatSync(file) } catch (error) {
      if (error && error.code === 'ENOENT') {
        // The durable result token anchors the parent directory while checking an absent ACK.
        must(owner.verifyCapturedFile(resultIdentity))
        return null
      }
      throw error
    }
    throw new Error('OUTCOME_ACK_CAPTURE_FAILED')
  }
  const record = parseWindowsAcknowledgment(must(owner.readSmallFile(captured.identity)).bytes, current)
  must(owner.verifyCapturedFile(resultIdentity))
  return record
}
function writeWindowsAcknowledgment(current, owner, resultIdentity) {
  const record = { version: 1, kind: WINDOWS_ACK_KIND, initiatingRequestId: current.initiatingRequestId, requestId: current.requestId, outcome: current.outcome }
  const bytes = Buffer.from(JSON.stringify(record))
  const written = must(owner.writeExclusiveFlushed(path.join(current.context.stage, 'result-notified.json'), bytes))
  if (written.fileFlushed !== true || !written.identity) throw new Error('OUTCOME_ACK_UNFLUSHED')
  const readback = must(owner.readSmallFile(written.identity)).bytes
  if (!Buffer.isBuffer(readback) || !readback.equals(bytes)) throw new Error('OUTCOME_ACK_READBACK_MISMATCH')
  parseWindowsAcknowledgment(readback, current)
  must(owner.verifyCapturedFile(written.identity))
  must(owner.verifyCapturedFile(resultIdentity))
}
function retireWindowsOutcome(current) {
  const result = current.onAcknowledged()
  if (result === false || (result && result.ok === false) || (result && typeof result.then === 'function')) {
    throw new Error('OUTCOME_RETIRE_FAILED')
  }
}
function createDatabaseRestoreOutcomeService({ getOutcome }) {
  const issued = new WeakMap()
  function currentOutcome() {
    // getOutcome is the startup owner's trusted accessor, never renderer input.
    const current = getOutcome()
    if (!current) return null
    if (!validIdentity(current) || !['restored', 'rolled-back'].includes(current.outcome) || !current.context?.owner || typeof current.context.stage !== 'string') throw new Error('OUTCOME_INVALID')
    if (process.platform === 'linux') return current
    if (process.platform === 'win32' && current.platform === 'win32' && current.verification === 'windows-main-ready' &&
      typeof current.context.stage === 'string' && typeof current.onAcknowledged === 'function') {
      windowsFileOwner(current)
      return current
    }
    throw new Error('OUTCOME_INVALID')
  }
  function get(sender) {
    try {
      const current = currentOutcome()
      if (!current) return { ok: true, result: null }
      if (process.platform === 'win32') {
        const owner = windowsFileOwner(current)
        const resultIdentity = captureWindowsResult(current, owner)
        if (readWindowsAcknowledgment(current, owner, resultIdentity)) {
          retireWindowsOutcome(current)
          return { ok: true, result: null }
        }
      } else if (readAcknowledgment(current)) return { ok: true, result: null }
      const result = { initiatingRequestId: current.initiatingRequestId, requestId: current.requestId, outcome: current.outcome, scope: 'database-only' }
      issued.set(sender, result)
      return { ok: true, result }
    } catch (_) { return fail('RESTORE_OUTCOME_UNAVAILABLE') }
  }
  function acknowledge(sender, identity) {
    if (!validIdentity(identity) || Object.keys(identity).length !== 2) return fail('INVALID_ARGUMENT')
    try {
      const current = currentOutcome()
      const delivered = issued.get(sender)
      if (!current || !delivered || !same(delivered, current) || identity.initiatingRequestId !== current.initiatingRequestId || identity.requestId !== current.requestId) return fail('RESTORE_OUTCOME_NOT_DELIVERED')
      if (process.platform === 'win32') {
        const owner = windowsFileOwner(current)
        const resultIdentity = captureWindowsResult(current, owner)
        if (readWindowsAcknowledgment(current, owner, resultIdentity)) {
          retireWindowsOutcome(current)
          return { ok: true }
        }
        writeWindowsAcknowledgment(current, owner, resultIdentity)
        retireWindowsOutcome(current)
        return { ok: true }
      }
      if (readAcknowledgment(current)) return { ok: true }
      const record = { version: 1, kind: 'grm-owned-restore-result-notified', initiatingRequestId: current.initiatingRequestId, requestId: current.requestId, outcome: current.outcome }
      must(current.context.owner.writeExclusiveDurable(path.join(current.context.stage, 'result-notified.json'), Buffer.from(JSON.stringify(record))))
      return { ok: true }
    } catch (_) { return fail('RESTORE_OUTCOME_ACK_FAILED') }
  }
  return { get, acknowledge }
}
function registerDatabaseRestoreOutcomeHandlers(ipcMain, { getMainWindow, getOutcome }) {
  const service = createDatabaseRestoreOutcomeService({ getOutcome })
  function authorized(event) {
    const window = getMainWindow()
    return window && !window.isDestroyed() && window.webContents === event.sender && !event.sender.isDestroyed()
  }
  secureHandle(ipcMain, 'database-restore-get-outcome', (event, ...args) => {
    if (!authorized(event)) return fail('UNAUTHORIZED')
    if (args.length) return fail('INVALID_ARGUMENT')
    return service.get(event.sender)
  }, { allowedRoles: ['main'], deny: () => fail('UNAUTHORIZED') })
  secureHandle(ipcMain, 'database-restore-acknowledge-outcome', (event, identity, ...args) => {
    if (!authorized(event)) return fail('UNAUTHORIZED')
    if (args.length) return fail('INVALID_ARGUMENT')
    return service.acknowledge(event.sender, identity)
  }, { allowedRoles: ['main'], deny: () => fail('UNAUTHORIZED') })
}
module.exports = { createDatabaseRestoreOutcomeService, registerDatabaseRestoreOutcomeHandlers }
