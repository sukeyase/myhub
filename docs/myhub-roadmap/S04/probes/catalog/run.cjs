'use strict'

const vm = require('node:vm')
const { extend, runnerSource: importRunner, stagingRoot } = require('../../../S03/probes/import/run.cjs')

function runnerSource() {
  let code = importRunner()
  for (const [anchor, replacement] of [
    ["S03_IMPORT_PROBE: '1'", "S04_CATALOG_PROBE: '1'"],
    ["...(backup && { S03_IMPORT_BACKUP: '1' })", "...(idleExpiry && { S04_IDLE_EXPIRY: '1' })"],
    ['function environment(root, source, phase, backup)', 'function environment(root, source, phase, idleExpiry)'],
    ['function launch(executable, source, root, phase, backup)', 'function launch(executable, source, root, phase, idleExpiry)'],
    ['env: environment(root, source, phase, backup)', 'env: environment(root, source, phase, idleExpiry)'],
    ['timeout: backup ? 107_000 : 65_000', 'timeout: idleExpiry ? 200_000 : 105_000'],
    ["args[1] === '--backup'))", "args[1] === '--idle-expiry'))"],
    ["const backup = args[1] === '--backup'", "const backup = false\n  const idleExpiry = args[1] === '--idle-expiry'"],
    ['phase => launch(executable, source, root, phase, backup)', 'phase => launch(executable, source, root, phase, idleExpiry)'],
  ]) code = extend(code, anchor, replacement)
  return code
}

module.exports = { runnerSource, stagingRoot }
if (require.main === module) {
  try {
    new vm.Script(require('./probe.cjs').probeSource())
    module._compile(runnerSource(), __filename)
  } catch {
    process.stdout.write('{"stage":"RUNNER","ok":false}\n')
    process.exitCode = 1
  }
}
