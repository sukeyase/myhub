'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync, spawn } = require('node:child_process')
const { seed } = require('./seed.cjs')
const { Database } = require('../../scripts/restore-owned-profile/profile.cjs')
const cli = path.resolve(__dirname, '../../scripts/restore-owned-profile/restore-owned-profile.cjs')
const prefix = `test-${Date.now()}`
let counter = 0
const evidence = []
function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
function title(root) {
  const db = new Database(path.join(root, 'database.db'), { readonly: true, fileMustExist: true })
  try { return JSON.parse(db.prepare('SELECT jsonData FROM games WHERE id=?').get('sentinel').jsonData).title } finally { db.close() }
}
async function fixture(identical = false) {
  const root = await seed(`${prefix}-${++counter}`, identical)
  return { root, originalHash: hash(path.join(root, 'database.db')), snapshotHash: hash(path.join(root, 'snapshot', 'database.db')) }
}
function run(root, action, fault) {
  const result = spawnSync(process.execPath, [cli, action, root], {
    encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024,
    env: { ...process.env, GRM_TEMP_DATA_ROOT: root, GRM_RESTORE_FAULT: fault || '', NODE_OPTIONS: fault ? `--require=${path.join(__dirname, 'fault-injection.cjs')}` : '' },
  })
  const lines = result.stdout.trim().split('\n').filter(Boolean)
  const last = lines.length ? JSON.parse(lines.at(-1)) : null
  return { ...result, result: last }
}
function success(result) { assert.equal(result.status, 0, result.stdout + result.stderr); assert.equal(result.result.ok, true); return result.result }
function retained(f) {
  const stage = path.join(f.root, '.restore')
  assert.equal(hash(path.join(stage, 'rollback.db')), f.originalHash)
  assert.equal(hash(path.join(stage, 'candidate.db')), f.snapshotHash)
  if (fs.existsSync(path.join(stage, 'original-retained.db'))) assert.equal(hash(path.join(stage, 'original-retained.db')), f.originalHash)
}
test('actual restore, independent sentinel reopen and repeated recover', async () => {
  const f = await fixture()
  const result = success(run(f.root, 'restore'))
  assert.equal(result.phase, 'committed'); assert.equal(result.restartVerified, true)
  assert.equal(title(f.root), 'snapshot'); retained(f)
  assert.equal(success(run(f.root, 'recover')).phase, 'committed')
  assert.equal(success(run(f.root, 'recover')).phase, 'committed')
  retained(f); evidence.push({ case: 'restore', root: f.root, phase: result.phase })
})
test('identical snapshot contents restore without confusing file roles', async () => {
  const f = await fixture(true)
  success(run(f.root, 'restore')); assert.equal(title(f.root), 'original')
  success(run(f.root, 'recover')); retained(f)
})
for (const fault of ['before-r0','after-r0','before-original-link','after-original-link','after-original-unlink','before-r1','after-r1','during-install-copy','after-install-copy','before-r2','after-r2','before-r3','after-r3']) {
  test(`SIGKILL at ${fault}, recover in a new process, recover again`, async () => {
    const f = await fixture()
    const killed = run(f.root, 'restore', fault)
    assert.notEqual(killed.status, 0); assert.equal(killed.result?.fault, fault, killed.stdout + killed.stderr)
    retained(f)
    const recovered = success(run(f.root, 'recover'))
    const committed = ['after-r2','before-r3','after-r3'].includes(fault)
    assert.equal(title(f.root), committed ? 'snapshot' : 'original')
    assert.equal(success(run(f.root, 'recover')).phase, recovered.phase)
    retained(f)
    if (fault === 'during-install-copy') {
      assert.equal(fs.statSync(path.join(f.root, '.restore', 'failed-candidate-0.db')).size, 129)
    }
    evidence.push({ case: fault, root: f.root, recoveredPhase: recovered.phase, sentinel: title(f.root) })
  })
}
for (const recoveryFault of ['after-quarantine-link','during-rollback-copy','after-rollback-copy']) {
  test(`SIGKILL during recovery at ${recoveryFault} remains recoverable`, async () => {
    const f = await fixture()
    assert.equal(run(f.root, 'restore', 'during-install-copy').result.fault, 'during-install-copy')
    const killed = run(f.root, 'recover', recoveryFault)
    assert.notEqual(killed.status, 0); assert.equal(killed.result?.fault, recoveryFault, killed.stdout + killed.stderr)
    const recovered = success(run(f.root, 'recover'))
    assert.equal(recovered.phase, 'rolled-back'); assert.equal(title(f.root), 'original')
    assert.equal(success(run(f.root, 'recover')).phase, 'rolled-back'); retained(f)
    evidence.push({ case: recoveryFault, root: f.root, recoveredPhase: recovered.phase, sentinel: title(f.root) })
  })
}
for (const startFault of ['after-original-link', 'after-original-unlink']) {
  for (const recoveryFault of ['during-rollback-copy', 'after-rollback-copy', 'before-r1', 'after-r1']) {
    test(`prepared recovery after ${startFault}, SIGKILL at ${recoveryFault}, then recover twice`, async () => {
      const f = await fixture()
      assert.equal(run(f.root, 'restore', startFault).result.fault, startFault)
      const killed = run(f.root, 'recover', recoveryFault)
      assert.notEqual(killed.status, 0)
      assert.equal(killed.result?.fault, recoveryFault, killed.stdout + killed.stderr)
      const recovered = success(run(f.root, 'recover'))
      assert.equal(recovered.phase, 'rolled-back')
      assert.equal(title(f.root), 'original')
      assert.equal(success(run(f.root, 'recover')).phase, 'rolled-back')
      retained(f)
      evidence.push({ case: startFault + '/' + recoveryFault, root: f.root, recoveredPhase: recovered.phase })
    })
  }
}
test('second worker is refused while kernel flock is held', async () => {
  const f = await fixture()
  const lock = path.join(f.root, '.restore.lock')
  const holder = spawn('/usr/bin/flock', ['-F', lock, process.execPath, '-e', 'console.log("locked");setInterval(()=>{},10000)'], { stdio: ['ignore','pipe','pipe'] })
  await new Promise((resolve, reject) => { holder.stdout.once('data', resolve); holder.once('error', reject) })
  try { const blocked = run(f.root, 'restore'); assert.equal(blocked.status, 75); assert.equal(blocked.result.code, 'PROFILE_BUSY') }
  finally { holder.kill('SIGKILL'); await new Promise(resolve => holder.once('exit', resolve)) }
  success(run(f.root, 'restore')); retained(f)
})
test('wrong or missing explicit profile cannot fall back to real data', async () => {
  const f = await fixture()
  const result = spawnSync(process.execPath, [cli, 'restore', f.root], { encoding: 'utf8', env: { ...process.env, GRM_TEMP_DATA_ROOT: '', NODE_OPTIONS: '' } })
  assert.notEqual(result.status, 0); assert.match(result.stdout, /EXPLICIT_SYNTHETIC_PROFILE_REQUIRED/)
  assert.equal(hash(path.join(f.root, 'database.db')), f.originalHash)
})
test('sidecar-free WAL snapshot preflight does not create sidecars or change target', async () => {
  const f = await fixture(); const selected = path.join(f.root, 'snapshot', 'database.db')
  const db = new Database(selected); db.pragma('journal_mode = WAL'); db.close()
  const before = fs.readdirSync(path.dirname(selected)).sort(); const selectedHash = hash(selected)
  assert.notEqual(run(f.root, 'restore').status, 0)
  assert.deepEqual(fs.readdirSync(path.dirname(selected)).sort(), before)
  assert.equal(hash(selected), selectedHash); assert.equal(hash(path.join(f.root, 'database.db')), f.originalHash)
})
test('torn or conflicting journal blocks without replacing either database', async () => {
  const f = await fixture(); run(f.root, 'restore', 'after-r1')
  const file = path.join(f.root, '.restore', 'r1.json'); fs.writeFileSync(file, '{')
  const before = hash(path.join(f.root, '.restore', 'rollback.db'))
  assert.notEqual(run(f.root, 'recover').status, 0)
  assert.equal(hash(path.join(f.root, '.restore', 'rollback.db')), before)
  assert.equal(fs.existsSync(path.join(f.root, 'database.db')), false)
})
test.after(() => fs.writeFileSync(path.join(require('node:os').tmpdir(), prefix + '-restore-evidence.json'), JSON.stringify({ generatedAt: new Date().toISOString(), evidence }, null, 2)))
