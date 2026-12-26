'use strict'

const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { preflight, privateAddress } = require('./run.cjs')

const version = 'v24.24.0'
const rounds = 10
const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
const config = 'vitest.portable.config.js'
const server = 'electron/lan/lan-server.js'
const interfaceProof = [
  "const os = require('node:os')",
  "const { createLanMobileHost } = require('./electron/lan/lan-server.js')",
  'const address = process.env.MYHUB_LAN_STABILITY_ADDRESS',
  "const matches = Object.entries(os.networkInterfaces()).filter(([, entries]) => entries.some(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address))",
  'const status = createLanMobileHost({ readLibrary: () => null }).status()',
  'const first = status.interfaces[0]',
  'if (!status.ok || status.enabled || matches.length !== 1 || first?.address !== address || first.name !== matches[0][0]) process.exitCode = 1',
].join('\n')

function emit(row) {
  process.stdout.write(JSON.stringify({ node: process.version, ...row }) + '\n')
}

function blocked(reason) {
  emit({ status: 'BLOCKED', reason })
  return 2
}

function localFile(application, file) {
  const full = path.join(application, file)
  return fs.lstatSync(full).isFile() && fs.realpathSync(full) === full
}

function qaInputs(directory, temp, spec) {
  if (!temp || !path.isAbsolute(temp)) return null
  try {
    const parent = fs.realpathSync(temp)
    if (parent !== path.resolve(temp) || parent === path.parse(parent).root) return null
    const application = path.join(parent, 'qa', 'green-resources-manager')
    if (fs.realpathSync(directory) !== application || path.resolve(directory) !== application) return null
    if (![spec, config, 'vite.config.js', 'package.json', server].every(file => localFile(application, file))) {
      return null
    }
    const vitest = path.join(application, 'node_modules/vitest/vitest.mjs')
    return fs.statSync(vitest).isFile() ? { application, parent, vitest } : null
  } catch {
    return null
  }
}

function roundEnvironment(system, root) {
  const env = {}
  for (const name of ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'ComSpec', 'MYHUB_LAN_STABILITY_ADDRESS']) {
    if (system[name]) env[name] = system[name]
  }
  for (const [name, folder] of Object.entries({
    HOME: 'home', USERPROFILE: 'home', APPDATA: 'roaming', LOCALAPPDATA: 'local',
    XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data', XDG_CACHE_HOME: 'cache',
    TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp', GRM_TEMP_DATA_ROOT: 'fixture',
  })) {
    env[name] = path.join(root, folder)
    fs.mkdirSync(env[name], { recursive: true })
  }
  return { ...env, CI: 'true', NO_COLOR: '1' }
}

function reportFromOutput(stdout, application, spec) {
  const lines = stdout.split(/\r?\n/).filter(line => line.startsWith('{"numTotalTestSuites":'))
  if (lines.length !== 1) return null
  try {
    const report = JSON.parse(lines[0])
    const file = report.testResults?.[0]
    const counts = {
      total: report.numTotalTests, passed: report.numPassedTests, failed: report.numFailedTests,
      pending: report.numPendingTests, todo: report.numTodoTests, files: report.testResults?.length,
    }
    if (!Object.values(counts).every(value => Number.isSafeInteger(value) && value >= 0)) return null
    const selected = typeof file?.name === 'string' && path.resolve(file.name) === path.join(application, spec)
    const filePassed = file?.status === 'passed' && file.message === ''
    const assertionsPassed = Array.isArray(file?.assertionResults) && file.assertionResults.length === counts.total &&
      file.assertionResults.every(assertion => assertion.status === 'passed')
    return { counts, clean: report.success === true && selected && filePassed && assertionsPassed }
  } catch {
    return null
  }
}

function roundResult(child, application, spec, expected) {
  const exitCode = Number.isInteger(child.status) ? child.status >>> 0 : null
  const nativeExitCode = exitCode !== null && (exitCode >>> 30) === 3 ? exitCode : null
  const stdout = child.stdout ?? ''
  const stderr = child.stderr ?? ''
  const report = reportFromOutput(stdout, application, spec)
  const counts = report?.counts ?? null
  let status = 'GROUP_PASSED'
  if (child.error?.code === 'ETIMEDOUT') status = 'ROUND_TIMEOUT'
  else if (child.error) status = 'SPAWN_FAILURE'
  else if (nativeExitCode !== null) status = 'WINDOWS_NATIVE_EXIT'
  else if (child.signal) status = 'PROCESS_SIGNAL'
  else if (stdout.includes(canary) || stderr.includes(canary)) status = 'PRIVACY_SENTINEL'
  else if (/Unhandled Errors|Unhandled Rejection|Uncaught Exception/.test(stderr)) status = 'UNHANDLED_ERROR'
  else if (counts?.failed) status = 'TEST_FAILURE'
  else if (exitCode !== 0) status = 'NONZERO_EXIT'
  else if (!report) status = 'REPORT_MISSING_OR_INVALID'
  else if (!report.clean || counts.files !== 1 || counts.total !== expected || counts.passed !== expected ||
      counts.pending !== 0 || counts.todo !== 0) status = 'INCOMPLETE_GROUP'
  return { status, exitCode, nativeExitCode, counts }
}

function run(args) {
  if (process.platform !== 'win32' || process.version !== version) return blocked('WINDOWS_NODE_24_24_REQUIRED')
  const env = process.env
  if (env.MYHUB_LAN_STABILITY !== '1' || env.MYHUB_CI_ISOLATED_CHECKOUT !== '1' ||
      !privateAddress(env.MYHUB_LAN_STABILITY_ADDRESS)) return blocked('EXPLICIT_ISOLATION_REQUIRED')
  if (env.NODE_OPTIONS || process.execArgv.length || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    return blocked('INHERITED_RUNTIME_OPTIONS_OR_UNSAFE_TLS')
  }
  const original = args.length === 1 && args[0] === '--original-21'
  if (args.length && !original) return blocked('INVALID_MODE')
  const expected = original ? 21 : 29
  const spec = 'src/tests/' + (original ? 'only-original-21.spec.ts' : 'lan-mobile-host.spec.ts')
  const inputs = qaInputs(process.cwd(), env.TEMP, spec)
  if (!inputs) return blocked('QA_OR_SELECTED_TEST_MISSING_OR_REDIRECTED')

  const root = fs.mkdtempSync(path.join(inputs.parent, 's00-raw-'))
  const summary = path.join(root, 'results.jsonl')
  const write = row => {
    fs.appendFileSync(summary, JSON.stringify({ node: process.version, ...row }) + '\n')
    emit(row)
  }
  let firstFailure = null
  let attempted = 0
  let isolationFailed = false
  for (let round = 1; round <= rounds; round++) {
    const childEnv = roundEnvironment(env, path.join(root, canary + '-' + round))
    const options = {
      cwd: inputs.application, env: childEnv, encoding: 'utf8',
      windowsHide: true, timeout: 20_000, maxBuffer: 4 * 1024 * 1024,
    }
    const adapterOk = preflight(childEnv)
    const product = adapterOk && spawnSync(process.execPath, ['-e', interfaceProof], options)
    if (!product || product.status !== 0 || product.error || product.signal) {
      const status = adapterOk ? 'PRODUCT_FIRST_INTERFACE_BLOCKED' : 'HOST_ONLY_PREFLIGHT_BLOCKED'
      write({ round, expected, status, exitCode: null, nativeExitCode: null, counts: null })
      firstFailure ??= { round, status }
      isolationFailed = true
      break
    }

    attempted++
    const child = spawnSync(process.execPath, [
      inputs.vitest, 'run', '--config', config, '--pool=threads', '--maxWorkers=1',
      '--reporter=default', '--reporter=json', spec,
    ], { ...options, timeout: 120_000 })
    const result = roundResult(child, inputs.application, spec, expected)
    write({ round, expected, ...result })
    if (result.status !== 'GROUP_PASSED') firstFailure ??= { round, status: result.status }
  }
  const status = isolationFailed ? 'BLOCKED' : firstFailure ? 'FAILED' : 'TEN_GROUPS_PASSED'
  write({ status, expected, attempted, firstFailure })
  return isolationFailed ? 2 : firstFailure ? 1 : 0
}

module.exports = { qaInputs, reportFromOutput, roundResult }
if (require.main === module) {
  try {
    process.exitCode = run(process.argv.slice(2))
  } catch {
    emit({ status: 'FAILED', reason: 'LOCAL_SETUP_OR_IO' })
    process.exitCode = 1
  }
}
