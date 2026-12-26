'use strict'

const assert = require('node:assert/strict')
const vm = require('node:vm')
const test = require('node:test')
const { runnerSource } = require('./run.cjs')
const { catalogChecks, importFixtureSource, probeSource } = require('./probe.cjs')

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

test('S02.3 checks the saved idle selection across fast lock and private window lock', () => {
  const code = probeSource()
  let offset = 0
  for (const anchor of [
    "'HOST_UNLOCKED_ISOLATION'",
    "'PRIVATE_IDLE_SAVE_UI', () => catalog.saveIdle(privateWin)",
    "'HOST_FAST_LOCK'", "'HOST_REOPEN_LOCKED'",
    "'PRIVATE_IDLE_LOCKED', () => catalog.idleLocked(privateWin)",
    'await unlock(privateWin, password)',
    "'PRIVATE_IDLE_REOPEN_UI', () => catalog.idleRestored(privateWin)",
    "'PRIVATE_CATALOG_LOCK_UI'", "click(privateWin, '#lock')",
    'await until(() => privateWin.isDestroyed())', "privateWin = await open('unlock')",
    "'PRIVATE_IDLE_RELOCKED', () => catalog.idleLocked(privateWin)",
    'await unlock(privateWin, password)',
    "'PRIVATE_IDLE_RESTORED_UI', () => catalog.idleRestored(privateWin)",
    "'IMPORT_REOPENED_LIST'",
  ]) {
    const index = code.indexOf(anchor, offset)
    assert.ok(index >= offset, anchor)
    offset = index + anchor.length
  }
  const checks = catalogChecks.toString()
  for (const guard of [
    'idleSelection(win, 5)', "select.value = '15'", "click(win, '#private-idle-save')",
    "await until(() => evaluate(win, () => document.querySelector('#status').textContent.includes('已保存')))",
    'async function idleLocked(win, attempt = 1)', 'await api.setIdleMinutes(minutes)', "result.code === 'PRIVATE_LOCKED'",
    "Object.keys(result).sort().join(',') === 'code,ok'", "!('idleMinutes' in state)",
    'await until(() => idleSelection(win, 15))',
  ]) assert.ok(checks.includes(guard), guard)
})

test('only explicit idle expiry runs get an extra host budget and a passive close check', () => {
  const runner = runnerSource()
  for (const guard of [
    "(args.length !== 1 && !(args.length === 2 && args[1] === '--idle-expiry'))",
    "const idleExpiry = args[1] === '--idle-expiry'", 'const backup = false',
    "idleExpiry && { S04_IDLE_EXPIRY: '1' }", 'timeout: idleExpiry ? 200_000 : 105_000',
    'phase => launch(executable, source, root, phase, idleExpiry)',
    'env: environment(root, source, phase, idleExpiry)',
  ]) assert.ok(runner.includes(guard), guard)
  const code = probeSource()
  const optional = code.indexOf("if (process.env.S04_IDLE_EXPIRY === '1')")
  assert.ok(optional > code.indexOf("await step('PRIVATE_CATALOG_INCOGNITO_REFRESH'"))
  assert.ok(code.includes('}, 95_000)'))
  const expiry = code.slice(optional, code.indexOf('async function main()'))
  assert.match(expiry, /watchdog\.refresh\(\)[\s\S]*await catalog\.expireIdle\(privateWin\)[\s\S]*await catalog\.idleLocked\(privateWin, 15\)[\s\S]*await unlock\(privateWin, password\)[\s\S]*catalog\.idleSelection\(privateWin, 1\)/)
  const checks = catalogChecks.toString()
  const wait = checks.slice(checks.indexOf("await step('PRIVATE_IDLE_CLOSED_60_TO_70_SECONDS'"), checks.indexOf('async function idleLocked'))
  assert.ok(checks.includes("win.once('closed', () => resolve(performance.now()))"))
  assert.ok(wait.includes('const elapsed = (await closed) - started'))
  assert.ok(wait.includes('elapsed >= 59_999 && elapsed <= 70_000 && win.isDestroyed()'))
  assert.doesNotMatch(wait, /evaluate\(|click\(|until\(|\.destroy\(|\.close\(/)
})
