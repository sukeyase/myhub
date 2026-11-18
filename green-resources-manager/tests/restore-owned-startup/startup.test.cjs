'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync, spawn } = require('node:child_process')
const { once } = require('node:events')
const Database = require('better-sqlite3')
const { seed } = require('./seed.cjs')
const startup = require('../../electron/services/database-restore-startup')
const prefix = `startup-${Date.now()}`
let count = 0
const fixture = () => seed(`${prefix}-${++count}`)
function run(root, action = '', fault = '', requestId = '') {
  const p = spawnSync(process.execPath, [path.join(__dirname, 'worker.cjs'), action], {
    encoding: 'utf8', timeout: 30000, env: { ...process.env, GRM_TEMP_DATA_ROOT: root, STARTUP_FAULT: fault, STARTUP_REQUEST_ID: requestId },
  })
  return { ...p, result: p.stdout.trim() ? JSON.parse(p.stdout.trim().split('\n').at(-1)) : null }
}
function success(p) { assert.equal(p.status, 0, p.stdout + p.stderr); assert.equal(p.result.ok, true); return p.result }
function edit(root, title) {
  const db = new Database(path.join(root, 'SaveData', 'database.db'))
  try { db.prepare('UPDATE games SET jsonData=? WHERE id=?').run(JSON.stringify({ id: 'sentinel', title }), 'sentinel') } finally { db.close() }
}
function title(root) {
  const db = new Database(path.join(root, 'SaveData', 'database.db'), { readonly: true })
  try { return JSON.parse(db.prepare('SELECT jsonData FROM games WHERE id=?').get('sentinel').jsonData).title } finally { db.close() }
}
test('synthetic prefix owns every launch; ordinary profile remains unenabled', () => {
  assert.equal(startup.isOwnedProfileSelected({}), false)
  assert.equal(startup.isOwnedProfileSelected({ GRM_TEMP_DATA_ROOT: '/tmp/ordinary' }), false)
  assert.equal(startup.isOwnedProfileSelected({ GRM_TEMP_DATA_ROOT: path.join(startup.profiles, 'test') }), true)
  assert.equal(startup.isOwnedProfileSelected({ GRM_OWNED_RESTORE_STARTUP: '1' }), true)
  for (const suffix of ['/', '/.', '/../test']) assert.equal(startup.isOwnedProfileSelected({ GRM_TEMP_DATA_ROOT: path.join(startup.profiles, 'test') + suffix }), true)
  assert.equal(startup.isOwnedProfileSelected({ GRM_TEMP_DATA_ROOT: '  ' + path.join(startup.profiles, 'test') + '  ' }), true)
  assert.equal(startup.isOwnedProfileSelected({ GRM_OWNED_RESTORE_ACTION: 'restore' }), true)
})
test('explicit invalid root never falls back', () => {
  const p = run('/tmp/not-an-owned-app-profile', 'restore')
  assert.notEqual(p.status, 0); assert.equal(p.result.code, 'EXPLICIT_SYNTHETIC_APP_PROFILE_REQUIRED')
})
test('normal owned startup does not replace database or create restore stage', async () => {
  const root = await fixture()
  assert.equal(success(run(root)).admitted, false)
  assert.equal(title(root), 'original'); assert.equal(fs.existsSync(path.join(root, '.restore')), false)
})
test('cold restore admits before application writes; two later boots retain new writes', async () => {
  const root = await fixture()
  assert.equal(success(run(root, 'restore')).admitted, true)
  assert.equal(title(root), 'snapshot')
  edit(root, 'written-after-admission')
  assert.equal(success(run(root)).resumed, true)
  assert.equal(success(run(root)).resumed, true)
  assert.equal(title(root), 'written-after-admission')
})
for (const fault of ['before-admission', 'after-admission']) {
  test(`SIGKILL ${fault} resumes safely`, async () => {
    const root = await fixture(); const killed = run(root, 'restore', fault)
    assert.equal(killed.signal, 'SIGKILL', killed.stdout + killed.stderr)
    if (fault === 'after-admission') edit(root, 'later-write')
    success(run(root)); success(run(root))
    assert.equal(title(root), fault === 'after-admission' ? 'later-write' : 'snapshot')
  })
}
test('torn admission blocks without rolling back live writes', async () => {
  const root = await fixture(); success(run(root, 'restore')); edit(root, 'retain-me')
  fs.writeFileSync(path.join(root, '.restore', 'startup-admitted.json'), '{')
  assert.notEqual(run(root).status, 0); assert.equal(title(root), 'retain-me')
})
test('mismatched admission blocks without rollback', async () => {
  const root = await fixture(); success(run(root, 'restore')); edit(root, 'retain-me')
  const file = path.join(root, '.restore', 'startup-admitted.json'); const value = JSON.parse(fs.readFileSync(file)); value.profile += '-other'; fs.writeFileSync(file, JSON.stringify(value))
  assert.equal(run(root).result.code, 'STARTUP_ADMISSION_INVALID'); assert.equal(title(root), 'retain-me')
})
test('whole-process flock survives helper exit and releases on SIGKILL', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-startup-lock-'))
  const service = path.resolve(__dirname, '../../electron/services/profile-process-ownership.js')
  const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(service)}).acquireProfileProcessOwnership(${JSON.stringify(root)});console.log('held');setInterval(()=>{},1000)`], { stdio: ['ignore', 'pipe', 'pipe'] })
  await once(child.stdout, 'data')
  try { assert.equal(spawnSync('/usr/bin/flock', ['-n', '-E', '75', path.join(root, '.restore.lock'), 'true']).status, 75) }
  finally { child.kill('SIGKILL'); await once(child, 'exit') }
  assert.equal(spawnSync('/usr/bin/flock', ['-n', '-E', '75', path.join(root, '.restore.lock'), 'true']).status, 0)
})

test('actual bootstrap applies GPU flags before awaiting admission and imports main only afterward', async () => {
  const vm = require('node:vm')
  const source = fs.readFileSync(path.resolve(__dirname, '../../electron/bootstrap.js'), 'utf8')
  const trace = []; let admit
  const pending = new Promise(resolve => { admit = resolve })
  vm.runInNewContext(source, {
    process: { argv: [] }, console,
    require(name) {
      if (name.endsWith('database-restore-launch-request')) return { parseDatabaseRestoreLaunchRequest: () => ({ ok: true, mode: 'normal' }) }
      if (name.endsWith('database-restore-startup')) return { isOwnedProfileSelected: () => true, startOwnedProfile: () => { trace.push('ownership-admission'); return pending } }
      if (name.endsWith('electron-early-startup')) return { configureEarlyStartup: () => trace.push('gpu') }
      if (name === 'electron') return { app: { exit: code => trace.push(`exit-${code}`) } }
      if (name === './main') { trace.push('main'); return {} }
      throw new Error(name)
    },
  })
  assert.deepEqual(trace, ['gpu', 'ownership-admission'])
  admit(true); await pending; await Promise.resolve()
  assert.deepEqual(trace, ['gpu', 'ownership-admission', 'main'])
})
test('blocked owned admission never falls through to ordinary main', async () => {
  const vm = require('node:vm')
  const source = fs.readFileSync(path.resolve(__dirname, '../../electron/bootstrap.js'), 'utf8')
  const trace = []
  vm.runInNewContext(source, {
    process: { argv: [] }, console: { error() {} },
    require(name) {
      if (name.endsWith('database-restore-launch-request')) return { parseDatabaseRestoreLaunchRequest: () => ({ ok: true, mode: 'normal' }) }
      if (name.endsWith('database-restore-startup')) return { isOwnedProfileSelected: () => true, startOwnedProfile: async () => { throw new Error('PROFILE_BUSY') } }
      if (name.endsWith('electron-early-startup')) return { configureEarlyStartup() {} }
      if (name === 'electron') return { app: { exit: code => trace.push(`exit-${code}`) } }
      if (name === './main') { trace.push('main'); return {} }
      throw new Error(name)
    },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(trace, ['exit-75'])
})
test('bootstrap ownership precedes database-capable context import', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../electron/services/database-restore-startup.js'), 'utf8')
  const start = source.slice(source.indexOf('async function startOwnedProfile'))
  assert.ok(start.indexOf('acquireProfileProcessOwnership(root)') < start.indexOf('openOwnedContext(root)'))
})

test('owned path aliases match actual data-root normalization and fail closed', async () => {
  const root = await fixture()
  const dataRoot = require('../../electron/utils/data-root')
  const saved = process.env.GRM_TEMP_DATA_ROOT
  try {
    for (const alias of [root + '/.', root + '/unused/..', '  ' + root + '  ']) {
      process.env.GRM_TEMP_DATA_ROOT = alias
      assert.equal(dataRoot.getTempDataRoot(), root)
      assert.equal(startup.isOwnedProfileSelected(), true)
      const result = run(alias)
      assert.notEqual(result.status, 0)
      assert.equal(title(root), 'original')
      assert.equal(fs.existsSync(path.join(root, '.restore')), false)
    }
  } finally {
    if (saved === undefined) delete process.env.GRM_TEMP_DATA_ROOT
    else process.env.GRM_TEMP_DATA_ROOT = saved
  }
})
test('symlink alias outside fixture prefix cannot route around startup ownership', async () => {
  const root = await fixture()
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-startup-alias-'))
  const alias = path.join(parent, 'alias')
  fs.symlinkSync(root, alias)
  assert.equal(startup.isOwnedProfileSelected({ GRM_TEMP_DATA_ROOT: alias }), true)
  assert.notEqual(run(alias).status, 0)
  assert.equal(title(root), 'original')
})

function armPending(root) {
  const crypto = require('node:crypto')
  const snapshotDirectory = path.join(root, 'chosen-snapshot')
  fs.renameSync(path.join(root, 'snapshot'), snapshotDirectory)
  const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const requestId = crypto.randomUUID()
  fs.writeFileSync(path.join(root, '.restore-request.json'), JSON.stringify({ version: 1, kind: 'grm-owned-ui-restore-request', requestId,
    profile: root, snapshotDirectory, manifestSha256: hash(path.join(snapshotDirectory, 'manifest.json')), databaseSha256: hash(path.join(snapshotDirectory, 'database.db')) }), { flag: 'wx', mode: 0o600 })
  return { requestId, snapshotDirectory }
}
test('cold boot consumes selected pending snapshot and matching UUID', async () => {
  const root = await fixture(); const pending = armPending(root)
  success(run(root, 'boot', '', pending.requestId)); assert.equal(title(root), 'snapshot')
  // Actual renderer has not started in this Node test: do not manufacture an ack.
  assert.equal(fs.readdirSync(path.join(root, '.restore')).some(name => name.startsWith('started-')), false)
})
test('normal cold boot consumes pending request without needing relaunch argument', async () => {
  const root = await fixture(); armPending(root)
  success(run(root, 'boot')); assert.equal(title(root), 'snapshot')
})
test('mismatched UUID blocks before replacement', async () => {
  const root = await fixture(); armPending(root)
  const p = run(root, 'boot', '', require('node:crypto').randomUUID())
  assert.equal(p.result.code, 'RESTORE_REQUEST_MISMATCH'); assert.equal(title(root), 'original')
  assert.equal(fs.existsSync(path.join(root, '.restore')), false)
})
test('admitted startup ignores later snapshot removal and preserves app writes', async () => {
  const root = await fixture(); const pending = armPending(root)
  success(run(root, 'boot')); edit(root, 'keep-new-write')
  fs.renameSync(pending.snapshotDirectory, path.join(root, 'retained-selected-snapshot'))
  success(run(root, 'boot')); success(run(root, 'boot'))
  assert.equal(title(root), 'keep-new-write')
})

test('renderer readiness wait aborts on timeout or destruction and clears listeners', async () => {
  const { EventEmitter } = require('node:events')
  function contents() { const wc = new EventEmitter(); wc.isDestroyed = () => false; wc.executeJavaScript = () => new Promise(() => {}); return wc }
  const timed = contents()
  await assert.rejects(startup.waitForRendererReady(timed, 10), /MAIN_RENDERER_TIMEOUT/)
  assert.equal(timed.listenerCount('destroyed'), 0)
  const destroyed = contents(); const waiting = startup.waitForRendererReady(destroyed, 1000)
  destroyed.emit('destroyed')
  await assert.rejects(waiting, /MAIN_RENDERER_UNAVAILABLE/)
  assert.equal(destroyed.listenerCount('render-process-gone'), 0)
})
test('renderer readiness wait resolves only supplied real renderer result', async () => {
  const wc = new (require('node:events').EventEmitter)()
  wc.isDestroyed = () => false
  wc.executeJavaScript = async () => ({ bridge: true, mounted: true })
  assert.deepEqual(await startup.waitForRendererReady(wc, 1000), { bridge: true, mounted: true })
  assert.equal(wc.listenerCount('destroyed'), 0)
})

test('main-frame reload revokes synthetic restore capability until restart', async () => {
  const root = await fixture()
  const result = success(run(root, 'boot-reload'))
  assert.equal(result.readyBefore, true)
  assert.equal(result.readyAfter, false)
})

for (const action of ['boot-outcome', 'boot-outcome-send-fails']) {
  test(`${action}: outcome follows durable renderer acknowledgment and delivery cannot revoke it`, async () => {
    const root = await fixture(); const pending = armPending(root)
    const result = success(run(root, action))
    assert.equal(result.beforeReady, null)
    assert.equal(result.ready, true)
    assert.deepEqual(result.signals, [{ channel: 'database-restore-outcome-ready', durableStarted: true }])
    assert.equal(result.outcome.initiatingRequestId, pending.requestId)
    assert.equal(result.outcome.outcome, 'restored')
    assert.notEqual(result.outcome.requestId, pending.requestId)
    assert.equal(result.afterNavigation, null)
  })
}
test('normal startup without UI-request admission emits no outcome', async () => {
  const root = await fixture()
  const result = success(run(root, 'boot-outcome'))
  assert.equal(result.ready, true); assert.equal(result.outcome, null)
  assert.deepEqual(result.signals, [])
})
test('outcome accessor rejects unknown phase and requires readiness plus UI request', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../electron/services/database-restore-startup.js'), 'utf8')
  const module = { exports: {} }
  require('node:vm').runInNewContext(source + '\nmodule.exports.setTestState = (value, ready) => { startup = value; rendererReady = ready }', {
    module, require, process, console,
  })
  const service = module.exports
  const context = {}
  const state = { context, initiatingRequestId: 'ui-request', admission: { requestId: 'engine-session', phase: 'rolled-back' } }
  service.setTestState(state, true)
  assert.equal(service.getOwnedRestoreOutcome().outcome, 'rolled-back')
  assert.equal(service.getOwnedRestoreOutcome().context, context)
  service.setTestState({ ...state, admission: { ...state.admission, phase: 'candidate-installed' } }, true)
  assert.equal(service.getOwnedRestoreOutcome(), null)
  service.setTestState(state, false); assert.equal(service.getOwnedRestoreOutcome(), null)
  service.setTestState({ ...state, initiatingRequestId: null }, true); assert.equal(service.getOwnedRestoreOutcome(), null)
})
