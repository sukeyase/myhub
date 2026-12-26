'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { Script } = require('node:vm')
const { extend } = require('../../../S03/probes/import/run.cjs')
const base = path.resolve(__dirname, '../../../S02/probes/window')
const { stagingRoot } = require(path.join(base, 'run.cjs'))

const fields = new Set(['rows', 'total', 'page', 'pageCount', 'items', 'ms', 'firstItemsMs', 'partial', 'code', 'resolverCalls', 'resolverMs', 'maxLoopGapMs', 'earlySubmit', 'openPartial', 'openFirstItemsMs', 'openToSubmitMs', 'submitWaitMs'])
function sanitize(record) {
  if (!record || typeof record.stage !== 'string' || !/^[A-Z][A-Z0-9_]{2,48}$/.test(record.stage) || typeof record.ok !== 'boolean') throw new Error()
  const output = { stage: record.stage, ok: record.ok }
  for (const [key, value] of Object.entries(record)) {
    if (key === 'stage' || key === 'ok') continue
    if (!fields.has(key) || typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error()
    output[key] = value
  }
  return output
}

function launchWithReport(executable, source, root, phase, environment, mode) {
  const child = spawnSync(executable, [path.join(__dirname, 'probe.cjs')], {
    cwd: root,
    env: {
      ...environment(root, source, phase),
      ...(mode === '--timing' && { S04_CATALOG_UI_TIMING: '1' }),
      ...(mode === '--interactive' && { S04_CATALOG_UI_INTERACTIVE: '1' }),
    },
    stdio: 'ignore', windowsHide: true, timeout: 115_000,
  })
  const report = path.join(root, phase + '.jsonl')
  let records = []
  if (fs.existsSync(report)) {
    const info = fs.lstatSync(report)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 ||
        fs.realpathSync.native(report).toLowerCase() !== report.toLowerCase()) throw new Error()
    records = fs.readFileSync(report, 'utf8').trim().split('\n').filter(Boolean)
      .map(line => sanitize(JSON.parse(line)))
  }
  for (const record of records) process.stdout.write(JSON.stringify(record) + '\n')
  if (!records.length) process.stdout.write('{"stage":"HOST_BEFORE_REPORT","ok":false}\n')
  const exited = !child.error && child.status === 0
  const code = Number.isSafeInteger(child.status) && child.status >= 0 ? child.status : undefined
  process.stdout.write(JSON.stringify({ stage: 'HOST_EXIT', ok: exited, code }) + '\n')
  return exited && records.at(-1)?.stage === 'HOST_DONE' && records.every(record => record.ok)
}

function runnerSource() {
  let source = fs.readFileSync(path.join(base, 'run.cjs'), 'utf8').replace(/\r\n/g, '\n')
  const start = source.indexOf('function launch(')
  const end = source.indexOf('function run(', start)
  if (start < 0 || end <= start) throw new Error()
  source = source.slice(0, start) + 'function launch(executable, source, root, phase, mode) {\n' +
    "  return require('./run.cjs').launchWithReport(executable, source, root, phase, environment, mode)\n}\n\n" +
    source.slice(end)
  return [
    ["(args.length !== 1 && !(args.length === 2 && args[1] === '--host'))", "(args.length !== 1 && !(args.length === 2 && ['--timing', '--interactive'].includes(args[1])))"],
    ['launch(executable, source, root, phase))', "launch(executable, source, root, phase, args[1]))"],
    ["const phases = args.length === 2 ? ['HOST'] : ['SOLO', 'COLD']", "const phases = ['HOST']"],
    ["['ordinary', 'browser', 'private', 'profile']", "['ordinary', 'browser', 'profile']"],
    ["    ...(phase === 'HOST' && { GRM_S02_PRIVATE_HOLD_OPEN: '1' }),\n", ''],
    [" GRM_SMOKE_TEST: '1',", ''],
    ['S02_PROBE_PHASE: phase', "S02_PROBE_PHASE: phase, S04_CATALOG_UI_COST: '1'"],
  ].reduce((code, [anchor, replacement]) => extend(code, anchor, replacement), source)
}

module.exports = { stagingRoot, runnerSource, launchWithReport, sanitize }
if (require.main === module) {
  try {
    new Script(require('./probe.cjs').probeSource())
    module._compile(runnerSource(), __filename)
  } catch {
    process.stdout.write('{"stage":"RUNNER","ok":false}\n')
    process.exitCode = 1
  }
}
