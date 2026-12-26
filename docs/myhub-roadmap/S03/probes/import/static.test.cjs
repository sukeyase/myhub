'use strict'

const assert = require('node:assert/strict')
const vm = require('node:vm')
const test = require('node:test')
const { extend, runnerSource } = require('./run.cjs')
const { probeSource } = require('./probe.cjs')

test('extensions reject missing and repeated anchors', () => {
  assert.throws(() => extend('before after', 'absent', 'new'), /S03_S02_ANCHOR/)
  assert.throws(() => extend('anchor then anchor', 'anchor', 'new'), /S03_S02_ANCHOR/)
  assert.equal(extend('before anchor after', 'anchor', 'new'), 'before new after')
})

test('generated runner parses and keeps stage, witness and process restrictions', () => {
  const code = runnerSource()
  assert.doesNotThrow(() => new vm.Script(code))
  for (const guard of [
    'stagingRoot(args[0], temp)', "process.platform !== 'win32'", "process.arch !== 'x64'",
    "stdio: 'ignore'", "'.myhub-s02-witness'", "const phases = ['HOST']",
    "S03_IMPORT_PROBE: '1'", "'HOST_BEFORE_ISOLATION_REPORT'",
    "args[1] === '--backup'", "S03_IMPORT_BACKUP: '1'",
    "require('./probe.cjs').inspect(root, output, backup)",
  ]) assert.ok(code.includes(guard), guard)
})

test('generated probe parses and keeps the S02 denial and host checks', () => {
  const code = probeSource()
  assert.doesNotThrow(() => new vm.Script(code))
  for (const guard of [
    'authorizePrivateSmokeTest({ root, witness })', 'enableNetworkEmulation({ offline: true })',
    "['clipboard',", "['shell',", 'names.includes(name) ? deny',
    "api === 'dialog' && name === 'showOpenDialog'",
    'await importChecks.exercise(privateWin, wiring.url)',
    'await importChecks.reopen(privateWin)', "'HOST_FAST_LOCK'", 'await contentIsolated()',
    "'BACKUP_CREATE_UI'", "'BACKUP_LOCKED_WINDOW'", "'BACKUP_REOPENED_LIST'",
  ]) assert.ok(code.includes(guard), guard)
})
