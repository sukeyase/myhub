'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')

const baseline = path.resolve(__dirname, '../../../S00/probes/electron-startup')
const purpose = 's01-legacy-review'
const childFooter = 'main().catch(() => { process.exitCode = 1 })'
const childExports = 'module.exports = { target, witness, check, same, checkOwned, denyHostIo, configureElectron, waitUntil, withinDeadline, save }'

function check(condition, code) {
  if (!condition) {
    const error = new Error(code)
    error.probeStage = code
    throw error
  }
}

function loadRunner() {
  const filename = path.join(baseline, 'run.cjs')
  const source = fs.readFileSync(filename, 'utf8')
  check(source.includes('if (require.main === module) {'), 'S00_RUNNER_ENTRY_CHANGED')
  const helpers = new Module(filename, module)
  helpers.filename = filename
  helpers.paths = Module._nodeModulePaths(baseline)
  helpers._compile(source + '\nmodule.exports = { author, electron, validateDist, prepareOverlay, environment, waitForChild, verifyExit }\n', filename)
  return helpers.exports
}

function childGuardSource() {
  const source = fs.readFileSync(path.join(baseline, 'probe.cjs'), 'utf8').trimEnd()
  const trailer = '\n' + childFooter
  check(source.endsWith(trailer) && source.indexOf(trailer) === source.lastIndexOf(trailer), 'S00_CHILD_ENTRY_CHANGED')
  return source.slice(0, -trailer.length) + '\n' + childExports + '\n'
}

function writeJson(filename, value) {
  fs.writeFileSync(filename, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}

async function runPhase(helpers, overlay, root, data, phase, slotName) {
  const slot = path.join(root, slotName)
  fs.mkdirSync(slot)
  const seed = phase === 'seed'
  const env = {
    ...helpers.environment(root, data, slot, 120, seed),
    MYHUB_REVIEW_PROBE_PHASE: phase,
  }
  const child = spawn(helpers.electron, [path.join(overlay, 'review-probe.cjs')], {
    cwd: overlay, env, windowsHide: true, stdio: 'ignore',
  })
  const exit = await helpers.waitForChild(child)
  let witness
  try { witness = JSON.parse(fs.readFileSync(path.join(slot, 'witness.json'), 'utf8')) } catch { /* Missing or interrupted witness */ }
  const fail = code => {
    writeJson(path.join(slot, 'failure.json'), {
      code, phase, exit, lastStage: witness?.stage ?? null, ownerPid: child.pid,
    })
    check(false, code)
  }
  if (exit.timeout || exit.startError) return fail(exit.timeout ? 'OWNED_PROCESS_TIMEOUT' : 'PROCESS_START_FAILED')
  if (exit.code !== 0 || exit.signaled || witness?.ok !== true) return fail('PHASE_FAILED')
  if (witness.phase !== phase || witness.electron !== '45.3.3' || witness.version !== 8) return fail('PHASE_WITNESS_INVALID')
  if (!seed) {
    const pids = witness.processes
    if (witness.pid !== child.pid || !witness.closed || !witness.willQuit || witness.quitCode !== 0 ||
        !Array.isArray(pids) || !pids.includes(child.pid) || pids.some(pid => !Number.isSafeInteger(pid) || pid < 1)) {
      return fail('NORMAL_EXIT_WITNESS_MISSING')
    }
    if (!await helpers.verifyExit(pids)) return fail('OWNED_PROCESS_STILL_ALIVE')
  }
  return witness
}

async function main(args, runState) {
  check(process.platform === 'win32' && process.versions.node.split('.')[0] === '24', 'WINDOWS_NODE_24_REQUIRED')
  check(args.length === 1, 'USAGE')
  const helpers = loadRunner()
  const temp = fs.realpathSync(os.tmpdir())
  const dist = helpers.validateDist(args[0], temp)
  const engine = JSON.parse(fs.readFileSync(path.join(helpers.author, 'node_modules/electron/package.json'), 'utf8'))
  check(engine.version === '45.3.3' && fs.statSync(helpers.electron).isFile(), 'ELECTRON_45_3_3_REQUIRED')
  const guardSource = childGuardSource()

  const runId = randomUUID().replaceAll('-', '')
  runState.id = runId
  // Use the S00 guard's verified directory shape, with a distinct purpose in
  // the manifest to prevent confusing this owned run with an S00 performance sample.
  const root = path.join(temp, 'myhub-s00-startup-' + runId)
  fs.mkdirSync(root)
  writeJson(path.join(root, 'manifest.json'), { probe: 's00-electron-startup', smoke: true, purpose })
  const overlay = helpers.prepareOverlay(root, dist)
  fs.writeFileSync(path.join(overlay, 'review-guards.cjs'), guardSource, { flag: 'wx' })
  fs.copyFileSync(path.join(__dirname, 'review-probe.cjs'), path.join(overlay, 'review-probe.cjs'), fs.constants.COPYFILE_EXCL)
  const data = path.join(root, 'data-120')
  fs.mkdirSync(data)
  const phases = []
  for (const [phase, slot] of [['seed', '120-seed'], ['review', '120-01'], ['restart', '120-02']]) {
    const witness = await runPhase(helpers, overlay, root, data, phase, slot)
    phases.push({ phase, version: witness.version, stage: witness.stage, checks: witness.checks })
  }
  const result = { ok: true, purpose, runId, phases }
  writeJson(path.join(root, 'result.json'), result)
  process.stdout.write(JSON.stringify(result) + '\n')
}

if (require.main === module) {
  const runState = {}
  main(process.argv.slice(2), runState).catch(error => {
    const baselineStage = error.constructor?.name === 'ProbeFailure' && /^[A-Z_0-9]+$/.test(error.message)
      ? error.message : null
    const stage = error.probeStage || baselineStage || 'PROBE_INFRASTRUCTURE'
    process.stderr.write(JSON.stringify({ ok: false, stage, runId: runState.id }) + '\n')
    process.exitCode = 1
  })
}

module.exports = { loadRunner, childGuardSource }
