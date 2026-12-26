'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const base = path.resolve(__dirname, '../../../S02/probes/window')
const { stagingRoot } = require(path.join(base, 'run.cjs'))

const steps = Object.freeze([
  'ISOLATION', 'EXCLUSIVE_PROCESS', 'EMPTY_FIXTURE', 'ORDINARY_V8', 'SYSTEM_STORAGE',
  'PRIVATE_DRIVER', 'PRIVATE_UNLOCK', 'MAINTENANCE_LEASE', 'ENTRY_CLOSED_WITHOUT_LEASE',
  'WIZARD_OPEN', 'TO_PRIVATE_PREFLIGHT', 'TO_PRIVATE_COMMIT', 'TO_PRIVATE_PROJECTION', 'ORDINARY_PROJECTION_CLEAR',
  'TO_PRIVATE_REPEAT', 'TO_ORDINARY_PREFLIGHT', 'TO_ORDINARY_COMMIT', 'TO_ORDINARY_PROJECTION',
  'TO_ORDINARY_REPEAT', 'SCREEN_LOCK', 'DURABLE_ROUND_TRIP', 'TRANSFER_DONE'
])

function physicalStage(input, temp) {
  const source = stagingRoot(input, temp)
  const permit = path.join(path.dirname(source), '.myhub-s03-transfer-stage')
  const expected = 'S03_OFFLINE_TRANSFER_STAGE_V1'
  const stat = fs.lstatSync(permit)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== expected.length ||
      path.relative(permit, fs.realpathSync.native(permit)) || !fs.readFileSync(permit).equals(Buffer.from(expected))) throw new Error()
  for (const leaf of [
    'node_modules/electron/dist/electron.exe',
    'electron/private/transfer-wizard.js', 'electron/preload/transfer-preload.js',
    'public/html/private-transfer.html', 'public/html/private-transfer.js',
    'public/html/private-transfer.css'
  ]) {
    const file = path.join(source, leaf)
    if (!fs.lstatSync(file).isFile() || path.relative(file, fs.realpathSync.native(file))) throw new Error()
  }
  return source
}

function output(stage, ok) {
  process.stdout.write(JSON.stringify({ stage, ok }) + '\n')
}

function environment(root, source, witness) {
  const env = {}
  for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT',
    'TEMP', 'TMP', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const profile = path.join(root, 'profile')
  return {
    ...env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    HOMEDRIVE: path.parse(profile).root.slice(0, 2), HOMEPATH: profile.slice(2),
    GRM_TEMP_DATA_ROOT: path.join(root, 'ordinary'), GRM_SMOKE_TEST: '1',
    S02_PROBE_ROOT: root, S02_PROBE_SOURCE: source, S02_PROBE_PHASE: 'TRANSFER',
    S03_TRANSFER_WITNESS: witness
  }
}

const commitDiagnostics = new Set([
  'DOM_CHECKBOX', 'DOM_SUBMIT', 'NO_IPC', 'UI_RESULT', 'IPC_STALE', 'IPC_CHANGED', 'IPC_CONFLICT',
  'IPC_CONFIRMATION_REQUIRED', 'IPC_MAINTENANCE_REQUIRED', 'IPC_STORAGE_BEFORE_LOCK',
  'IPC_STORAGE_AFTER_LOCK', 'IPC_STORAGE_UNKNOWN', 'IPC_RECOVERY_REQUIRED', 'IPC_REJECTED'
])

function recordCodeMatches(item, expected) {
  if (item.stage === expected) return true
  return !item.ok && ['TO_PRIVATE_COMMIT', 'TO_ORDINARY_COMMIT'].includes(expected) &&
    item.stage.startsWith(expected + '_') && commitDiagnostics.has(item.stage.slice(expected.length + 1))
}

function recordsMatch(records) {
  return records.length > 0 && records.length <= steps.length &&
    records.every((item, index) => item && Object.keys(item).length === 2 &&
      typeof item.stage === 'string' && typeof item.ok === 'boolean' && recordCodeMatches(item, steps[index]) &&
      (item.ok || index === records.length - 1))
}

function run(args) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || args.length !== 1) throw new Error()
  new (require('node:vm').Script)(require('./probe.cjs').probeSource())
  const temp = fs.realpathSync.native(os.tmpdir())
  const source = physicalStage(args[0], temp)
  const executable = path.join(source, 'node_modules', 'electron', 'dist', 'electron.exe')
  const root = path.join(temp, 'myhub-s03-transfer-' + randomBytes(16).toString('hex'))
  fs.mkdirSync(root)
  if (path.relative(root, fs.realpathSync.native(root))) throw new Error()
  for (const name of ['ordinary', 'browser', 'private', 'profile', 'originals']) {
    fs.mkdirSync(path.join(root, name))
  }
  const witness = randomBytes(32).toString('hex')
  fs.writeFileSync(path.join(root, '.myhub-s02-witness'), witness, { flag: 'wx' })
  const child = spawnSync(executable, [path.join(__dirname, 'probe.cjs')], {
    cwd: root, env: environment(root, source, witness), stdio: 'ignore', windowsHide: true, timeout: 65_000
  })
  const report = path.join(root, 'TRANSFER.jsonl')
  let complete = false
  if (fs.existsSync(report)) {
    const records = fs.readFileSync(report, 'utf8').trim().split('\n').filter(Boolean).map(row => JSON.parse(row))
    if (records.at(-1)?.stage === 'PROBE_DEADLINE' && records.at(-1)?.ok === false &&
        Object.keys(records.at(-1)).length === 2) {
      records.pop()
      if (recordsMatch(records)) for (const record of records) output(record.stage, record.ok)
      output('PROBE_DEADLINE', false)
    } else if (recordsMatch(records)) {
      for (const record of records) output(record.stage, record.ok)
      complete = records.length === steps.length && records.every(record => record.ok)
    } else {
      output('PROBE_REPORT', false)
    }
  } else {
    output('PROBE_OWNERSHIP', false)
  }
  const exited = child.status === 0 && !child.error
  output('TRANSFER_EXIT', exited)
  return complete && exited
}

module.exports = { base, physicalStage, recordsMatch, steps }
if (require.main === module) {
  try {
    process.exitCode = run(process.argv.slice(2)) ? 0 : 1
  } catch {
    output('RUNNER', false)
    process.exitCode = 1
  }
}
