'use strict'

const vm = require('node:vm')
const { extend, runnerSource: importRunner, stagingRoot } = require('../../../S03/probes/import/run.cjs')

function runnerSource() {
  let code = importRunner()
  for (const [anchor, replacement] of [
    ["S03_IMPORT_PROBE: '1'", "S04_CATALOG_PROBE: '1'"],
    [",\n    ...(backup && { S03_IMPORT_BACKUP: '1' })", ''],
    ['timeout: backup ? 107_000 : 65_000', 'timeout: 105_000'],
    ["(args.length !== 1 && !(args.length === 2 && args[1] === '--backup'))", 'args.length !== 1'],
    ["const backup = args[1] === '--backup'", 'const backup = false'],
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
