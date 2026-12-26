'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { spawnSync } = require('node:child_process')

const same = (left, right) => left.toLowerCase() === right.toLowerCase()
const token = () => randomBytes(16).toString('hex')

function physicalDirectory(directory) {
  const physical = fs.realpathSync.native(directory)
  if (!fs.lstatSync(directory).isDirectory() || !same(directory, physical)) throw new Error()
  return physical
}

function stagingRoot(input, temp) {
  const source = physicalDirectory(path.resolve(input))
  const stage = path.dirname(source)
  const owner = path.dirname(stage)
  if (path.basename(source) !== 'green-resources-manager' || path.basename(stage) !== 'stage' ||
      !/^myhub-s02-[a-f0-9]{32}$/.test(path.basename(owner)) || !same(path.dirname(owner), temp)) throw new Error()
  return source
}

function output(stage, ok) {
  process.stdout.write(JSON.stringify({ stage, ok }) + '\n')
}

function environment(root, source, phase) {
  const env = {}
  for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const profile = path.join(root, 'profile')
  return {
    ...env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    HOMEDRIVE: path.parse(profile).root.slice(0, 2), HOMEPATH: profile.slice(2),
    GRM_TEMP_DATA_ROOT: path.join(root, 'ordinary'), GRM_FORCE_PRODUCTION: '1', GRM_SMOKE_TEST: '1',
    ...(phase === 'HOST' && { GRM_S02_PRIVATE_HOLD_OPEN: '1' }),
    S02_PROBE_ROOT: root, S02_PROBE_SOURCE: source, S02_PROBE_PHASE: phase
  }
}

function launch(executable, source, root, phase) {
  const report = path.join(root, phase + '.jsonl')
  const child = spawnSync(executable, [path.join(__dirname, 'probe.cjs')], {
    cwd: root, env: environment(root, source, phase), stdio: 'ignore',
    windowsHide: true, timeout: 65_000
  })
  let good = false
  if (fs.existsSync(report)) {
    const records = fs.readFileSync(report, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    for (const { stage, ok } of records) {
      if (!/^[A-Z][A-Z0-9_]{2,48}$/.test(stage) || typeof ok !== 'boolean') throw new Error()
      output(stage, ok)
    }
    good = records.at(-1)?.stage === phase + '_DONE' && records.every(record => record.ok)
  }
  const exited = child.status === 0 && !child.error
  output(phase + '_EXIT', exited)
  return good && exited
}

function run(args) {
  if (process.platform !== 'win32' || process.arch !== 'x64' ||
      (args.length !== 1 && !(args.length === 2 && args[1] === '--host'))) throw new Error()
  const temp = fs.realpathSync.native(os.tmpdir())
  const source = stagingRoot(args[0], temp)
  const executable = path.join(source, 'node_modules', 'electron', 'dist', 'electron.exe')
  const info = fs.lstatSync(executable)
  if (!info.isFile() || info.isSymbolicLink() || !same(fs.realpathSync.native(executable), executable)) throw new Error()

  const root = path.join(temp, 'myhub-s02-' + token())
  fs.mkdirSync(root)
  physicalDirectory(root)
  for (const name of ['ordinary', 'browser', 'private', 'profile']) fs.mkdirSync(path.join(root, name))
  fs.writeFileSync(path.join(root, '.myhub-s02-witness'), randomBytes(32).toString('hex'), { flag: 'wx' })
  const phases = args.length === 2 ? ['HOST'] : ['SOLO', 'COLD']
  return phases.every(phase => launch(executable, source, root, phase))
}

if (require.main === module) {
  try {
    process.exitCode = run(process.argv.slice(2)) ? 0 : 1
  } catch {
    output('RUNNER', false)
    process.exitCode = 1
  }
}

module.exports = { stagingRoot }
