'use strict'

const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { performance } = require('node:perf_hooks')

const author = path.resolve(__dirname, '../../../../..', 'green-resources-manager')
const electron = path.join(author, 'node_modules/electron/dist/electron.exe')
const sizes = [10_000, 100_000]
const timeout = 150_000
let runId

class ProbeFailure extends Error {}

function check(ok, code) {
  if (!ok) throw new ProbeFailure(code)
}

function equal(a, b) {
  return a.toLowerCase() === b.toLowerCase()
}

function physical(directory) {
  const info = fs.lstatSync(directory)
  return info.isDirectory() && !info.isSymbolicLink() && equal(fs.realpathSync(directory), directory)
}

function validateDist(argument, temp) {
  check(path.isAbsolute(argument), 'INVALID_BUILD_PATH')
  const dist = path.normalize(argument)
  const vite = path.dirname(dist)
  const build = path.dirname(vite)
  check(path.basename(dist) === 'dist' && path.basename(vite) === 'vite' &&
    /^myhub-s00-[a-f0-9]{32}$/.test(path.basename(build)) &&
    equal(path.dirname(build), temp), 'INVALID_BUILD_PATH')
  check([build, vite, dist].every(physical), 'LINKED_BUILD_PATH')
  const directories = [dist]
  while (directories.length) {
    const directory = directories.pop()
    for (const name of fs.readdirSync(directory)) {
      const child = path.join(directory, name)
      const info = fs.lstatSync(child)
      check(!info.isSymbolicLink() && (info.isDirectory() || (info.isFile() && info.nlink === 1)),
        'LINKED_BUILD_ASSET')
      if (info.isDirectory()) directories.push(child)
    }
  }
  const entry = fs.lstatSync(path.join(dist, 'index.html'))
  check(entry.isFile() && !entry.isSymbolicLink() && entry.nlink === 1, 'INVALID_BUILD_ENTRY')
  return dist
}

function prepareOverlay(root, dist) {
  const overlay = path.join(root, 'application')
  fs.mkdirSync(overlay)
  for (const directory of ['electron', 'shared', 'node_modules']) {
    fs.symlinkSync(path.join(author, directory), path.join(overlay, directory), 'junction')
  }
  fs.symlinkSync(dist, path.join(overlay, 'dist'), 'junction')
  for (const directory of ['configs/pages', 'public']) {
    fs.mkdirSync(path.join(overlay, directory), { recursive: true })
  }
  for (const name of fs.readdirSync(path.join(author, 'configs/pages'))) {
    if (/^[a-z][a-z0-9]*\.json$/i.test(name)) {
      fs.copyFileSync(path.join(author, 'configs/pages', name), path.join(overlay, 'configs/pages', name))
    }
  }
  for (const name of ['package.json', 'public/app-icon.ico', 'public/app-icon.png']) {
    fs.copyFileSync(path.join(author, name), path.join(overlay, name))
  }
  fs.copyFileSync(path.join(__dirname, 'probe.cjs'), path.join(overlay, 'probe.cjs'))
  return overlay
}

function environment(root, data, slot, size, seed) {
  const env = {}
  for (const name of ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'ComSpec']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  const profile = path.join(slot, 'profile')
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR']) {
    env[key] = path.join(profile, key.toLowerCase())
    fs.mkdirSync(env[key], { recursive: true })
  }
  Object.assign(env, {
    MYHUB_STARTUP_ROOT: root,
    MYHUB_STARTUP_SLOT: slot,
    MYHUB_STARTUP_SIZE: String(size),
    MYHUB_STARTUP_MODE: seed ? 'seed' : 'launch',
    GRM_TEMP_DATA_ROOT: data,
    GRM_FORCE_PRODUCTION: '1',
  })
  if (seed) env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

function waitForChild(child) {
  return new Promise(resolve => {
    const watchdog = setTimeout(() => {
      child.unref()
      resolve({ timeout: true })
    }, timeout)
    child.once('error', () => {
      clearTimeout(watchdog)
      resolve({ startError: true })
    })
    child.once('close', (code, signal) => {
      clearTimeout(watchdog)
      resolve({ code, signaled: Boolean(signal) })
    })
  })
}

function isGone(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

async function verifyExit(pids) {
  for (let attempt = 0; attempt < 25; attempt++) {
    if (pids.every(isGone)) return true
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}

async function run(overlay, root, data, size, index, seed = false) {
  const slot = path.join(root, size + '-' + (seed ? 'seed' : String(index).padStart(2, '0')))
  fs.mkdirSync(slot)
  const env = environment(root, data, slot, size, seed)
  const start = performance.now()
  const child = spawn(electron, [path.join(overlay, 'probe.cjs')], {
    cwd: overlay, env, windowsHide: true, stdio: 'ignore',
  })
  const result = await waitForChild(child)
  const exitMs = performance.now() - start
  const file = path.join(slot, 'witness.json')
  const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  const failure = stage => {
    fs.writeFileSync(path.join(slot, 'failure.json'), JSON.stringify({
      stage, size, index, seed, ...result, witnessStage: report?.stage ?? null,
    }) + '\n', { flag: 'wx' })
    throw new ProbeFailure(stage)
  }
  if (result.timeout || result.startError) failure(result.timeout ? 'OWNED_PROCESS_TIMEOUT' : 'PROCESS_START_FAILED')
  if (result.code !== 0 || result.signaled || !report?.ok) failure('CHILD_FAILED')
  if (report.size !== size || report.electron !== '45.3.3') failure('WITNESS_MISMATCH')
  if (seed) {
    if (typeof report.sqliteVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(report.sqliteVersion)) failure('INVALID_SQLITE_VERSION')
    return { seedMs: exitMs, sqliteVersion: report.sqliteVersion }
  }
  if (report.pid !== child.pid || !report.closed || !report.willQuit || report.quitCode !== 0 ||
      !Array.isArray(report.processes) || !report.processes.includes(child.pid) ||
      report.processes.some(pid => !Number.isInteger(pid) || pid <= 0)) failure('EXIT_WITNESS_MISSING')
  if (!(await verifyExit(report.processes))) failure('OWNED_PROCESS_STILL_ALIVE')
  // Child timestamps are from performance.timeOrigin in the new Electron process.
  const spawnToFirstScreenMs = report.readyUnixMs - (performance.timeOrigin + start)
  const spawnToRenderedFrameMs = report.frameUnixMs - (performance.timeOrigin + start)
  if (report.total !== size || spawnToRenderedFrameMs > spawnToFirstScreenMs ||
      !Number.isSafeInteger(report.blockedRequests) || report.blockedRequests < 0) failure('INVALID_READY_WITNESS')
  const metrics = {
    spawnToRenderedFrameMs, spawnToFirstScreenMs, exitMs,
    mainRssBytes: report.memory?.mainRssBytes,
    mainHeapUsedBytes: report.memory?.mainHeapUsedBytes,
    electronWorkingSetBytes: report.memory?.electronWorkingSetBytes,
    rendererWorkingSetBytes: report.memory?.rendererWorkingSetBytes,
  }
  if (Object.values(metrics).some(value => !Number.isFinite(value) || value <= 0)) failure('INVALID_METRIC')
  const sample = { index, total: report.total, ...metrics, blockedRequests: report.blockedRequests }
  fs.writeFileSync(path.join(slot, 'sample.json'), JSON.stringify(sample) + '\n', { flag: 'wx' })
  return sample
}

function summarize(samples) {
  const output = {}
  for (const key of ['spawnToRenderedFrameMs', 'spawnToFirstScreenMs', 'mainRssBytes', 'mainHeapUsedBytes', 'electronWorkingSetBytes', 'rendererWorkingSetBytes']) {
    const ordered = samples.map(sample => sample[key]).sort((a, b) => a - b)
    output[key] = { p50: ordered[Math.ceil(ordered.length * .50) - 1], p95: ordered[Math.ceil(ordered.length * .95) - 1] }
  }
  return output
}

async function main(args) {
  check(process.platform === 'win32' && process.versions.node.split('.')[0] === '24', 'WINDOWS_NODE_24_REQUIRED')
  check(args.length === 2 && ['--smoke', '--full'].includes(args[0]) && args[1], 'USAGE')
  const temp = fs.realpathSync(os.tmpdir())
  const dist = validateDist(args[1], temp)
  const manifest = JSON.parse(fs.readFileSync(path.join(author, 'node_modules/electron/package.json'), 'utf8'))
  check(manifest.version === '45.3.3' && fs.statSync(electron).isFile(), 'ELECTRON_45_3_3_REQUIRED')
  runId = randomUUID().replaceAll('-', '')
  const root = path.join(temp, 'myhub-s00-startup-' + runId)
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ probe: 's00-electron-startup', smoke: args[0] === '--smoke' }) + '\n', { flag: 'wx' })
  const overlay = prepareOverlay(root, dist)
  const smoke = args[0] === '--smoke'
  const warmupRounds = smoke ? 0 : 3
  const rounds = smoke ? 1 : 30
  const datasets = []
  for (const size of smoke ? [120] : sizes) {
    const data = path.join(root, 'data-' + size)
    fs.mkdirSync(data)
    const seed = await run(overlay, root, data, size, 0, true)
    const warmup = []
    const samples = []
    for (let index = 1; index <= warmupRounds + rounds; index++) {
      const sample = await run(overlay, root, data, size, index)
      const destination = index <= warmupRounds ? warmup : samples
      destination.push(sample)
    }
    datasets.push({ size, ...seed, warmup, samples, summary: summarize(samples) })
  }
  const report = { schemaVersion: 1, runId, smoke, electron: '45.3.3', warmupRounds, rounds, datasets }
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  process.stdout.write(JSON.stringify(report) + '\n')
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    const stage = error instanceof ProbeFailure ? error.message : 'STARTUP_PROBE_INFRASTRUCTURE_FAILED'
    process.stderr.write(JSON.stringify({ ok: false, stage, runId }) + '\n')
    process.exitCode = 1
  })
}
