'use strict'

const fs = require('node:fs')
const path = require('node:path')
const base = path.resolve(__dirname, '../../../S02/probes/window')
const { stagingRoot } = require(path.join(base, 'run.cjs'))

function extend(source, anchor, replacement) {
  const start = source.indexOf(anchor)
  if (start < 0 || source.indexOf(anchor, start + anchor.length) !== -1) {
    throw new Error('S03_S02_ANCHOR')
  }
  return source.slice(0, start) + replacement + source.slice(start + anchor.length)
}

function runnerSource() {
  let code = fs.readFileSync(path.join(base, 'run.cjs'), 'utf8').replace(/\r\n/g, '\n')
  for (const [anchor, replacement] of [
    ['S02_PROBE_ROOT: root, S02_PROBE_SOURCE: source, S02_PROBE_PHASE: phase',
      "S02_PROBE_ROOT: root, S02_PROBE_SOURCE: source, S02_PROBE_PHASE: phase, S03_IMPORT_PROBE: '1',\n" +
      "    ...(backup && { S03_IMPORT_BACKUP: '1' })"],
    ['function environment(root, source, phase)', 'function environment(root, source, phase, backup)'],
    ['function launch(executable, source, root, phase)', 'function launch(executable, source, root, phase, backup)'],
    ['env: environment(root, source, phase)', 'env: environment(root, source, phase, backup)'],
    ['timeout: 65_000', 'timeout: backup ? 107_000 : 65_000'],
    ["(args.length !== 1 && !(args.length === 2 && args[1] === '--host'))",
      "(args.length !== 1 && !(args.length === 2 && args[1] === '--backup'))"],
    ["const phases = args.length === 2 ? ['HOST'] : ['SOLO', 'COLD']",
      "const phases = ['HOST']"],
    ['let good = false\n  if (fs.existsSync(report)) {',
      "let good = false\n  if (!fs.existsSync(report)) output('HOST_BEFORE_ISOLATION_REPORT', false)\n  if (fs.existsSync(report)) {"],
    ['return phases.every(phase => launch(executable, source, root, phase))',
      `const backup = args[1] === '--backup'
  if (!phases.every(phase => launch(executable, source, root, phase, backup))) return false
  return require('./probe.cjs').inspect(root, output, backup)`]
  ]) code = extend(code, anchor, replacement)
  return code
}

module.exports = { base, extend, runnerSource, stagingRoot }
if (require.main === module) {
  try {
    const vm = require('node:vm')
    new vm.Script(require('./probe.cjs').probeSource())
    module._compile(runnerSource(), __filename)
  } catch {
    process.stdout.write('{"stage":"RUNNER","ok":false}\n')
    process.exitCode = 1
  }
}
