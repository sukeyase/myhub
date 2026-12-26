'use strict'

const assert = require('node:assert/strict')
const vm = require('node:vm')
const test = require('node:test')
const { runnerSource } = require('./run.cjs')
const { importFixtureSource, probeSource } = require('./probe.cjs')

test('S04 composes a one-argument staged runner retaining the S02 isolation witnesses', () => {
  const code = runnerSource()
  assert.doesNotThrow(() => new vm.Script(code))
  for (const guard of [
    'stagingRoot(args[0], temp)', 'args.length !== 1', 'physicalDirectory(root)',
    'fs.realpathSync.native(executable)', "stdio: 'ignore'", 'windowsHide: true',
    "'.myhub-s02-witness'", "const phases = ['HOST']", "S04_CATALOG_PROBE: '1'",
    "'HOST_BEFORE_ISOLATION_REPORT'", 'inspect(root, output, backup)',
  ]) assert.ok(code.includes(guard), guard)
  assert.ok(!code.includes('--backup'))
})

test('S04 extends the real S03 host and retains staged path and network guards', () => {
  const code = probeSource()
  assert.doesNotThrow(() => new vm.Script(code))
  for (const guard of [
    'authorizePrivateSmokeTest({ root, witness })', "requireProduct('bootstrap.js')",
    'enableNetworkEmulation({ offline: true })', 'names.includes(name) ? deny',
    'show: false, skipTaskbar: true', "const canary = 'PRIVATE_CANARY_7429'",
    'await importChecks.exercise(privateWin, wiring.url)', 'importChecks.importCover(privateWin, wiring.url)', 'await catalog.exercise(privateWin)',
    'await catalog.ordinary(win)', 'await catalog.rejectedWhileLocked(privateWin)',
    "'PRIVATE_CATALOG_REOPEN_UI'", "'PRIVATE_CATALOG_LOCK_UI'", 'await importChecks.reopen(privateWin)',
    "'HOST_FAST_LOCK'", "'HOST_DISGUISE_LOCK'", 'await contentIsolated()',
  ]) assert.ok(code.includes(guard), guard)
})

test('the synthetic PNG uses the existing one-use picker and extends the post-exit inspection', () => {
  const code = importFixtureSource()
  assert.doesNotThrow(() => new vm.Script(code))
  for (const guard of [
    "cover: source('cover.png')", "fs.writeFileSync(files.cover, COVER_BYTES, { flag: 'wx' })",
    "importFile(win, url, files.cover, 'managed', 'general', { added: 1 })",
    'selection = undefined', 'caller === expected.win',
    'BrowserWindow.fromWebContents(caller.webContents) === caller',
    'sameFileURL(caller.webContents.mainFrame.url, expected.url)',
    "options.properties.join(',') === 'openFile'", 'physicalFile(expected.filename)',
    'MANAGED_TWO_BLOCK_OBJECT', 'MANAGED_COVER_OBJECT', 'COVER_ORIGINAL_PRESERVED',
  ]) assert.ok(code.includes(guard), guard)
})

test('the probe reports the incognito refresh check after the prior host controls', () => {
  const code = probeSource()
  const lastHostCheck = code.lastIndexOf('electron.powerMonitor.emit(resumeEvent)')
  const refresh = code.indexOf("await step('PRIVATE_CATALOG_INCOGNITO_REFRESH'")
  assert.ok(lastHostCheck >= 0 && refresh > lastHostCheck)
})
