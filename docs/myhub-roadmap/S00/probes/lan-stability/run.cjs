'use strict'

const { execFileSync, spawnSync } = require('node:child_process')
const { appendFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync } = require('node:fs')
const { isIPv4 } = require('node:net')
const { tmpdir } = require('node:os')
const path = require('node:path')

const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
const deadline = 120_000

function emit(record) {
  process.stdout.write(JSON.stringify(record) + '\n')
}

function privateAddress(address) {
  if (!address || !isIPv4(address)) return false
  const [first, second] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

function preflight(env) {
  if (process.platform !== 'win32' || !privateAddress(env.MYHUB_LAN_STABILITY_ADDRESS)) return false
  try {
    const proof = readFileSync(path.join(__dirname, 'isolation.ps1'), 'utf8').replace(/^\uFEFF/, '')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', proof],
      { env, stdio: 'ignore', timeout: 20_000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

function records(file) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(line => {
      try { return [JSON.parse(line)] } catch { return [] }
    })
  } catch {
    return []
  }
}

function classify(child, result, final, expected) {
  if (child.error?.code === 'ETIMEDOUT') return 'ROUND_TIMEOUT'
  if (child.error) return 'SPAWN_FAILURE'
  if (child.status !== null && (child.status >>> 30) === 3) return 'WINDOWS_NATIVE_EXIT'
  if (child.signal) return 'PROCESS_SIGNAL'
  if (!result) return 'REPORT_MISSING'
  if (result.rejected || result.otherUnhandled) return 'UNHANDLED_ERROR'
  if (result.failed || result.moduleErrors) return 'TEST_FAILURE'
  if (result.modules !== 1 || result.passed !== expected || result.skipped || result.pending) return 'INCOMPLETE_GROUP'
  if (child.status !== 0) return 'NONZERO_EXIT'
  if (!final || !final.dbOpened || !final.serversListening || !final.bootstrapWithTrust ||
      !final.abortTransitions || !final.timerCreated || !final.nativeAsyncCreated) return 'MEASUREMENT_MISSING'
  if (final.dbUnclosed || final.residualListeners || final.monitorExceptions || final.guardsDenied) return 'OBSERVED_RESIDUE_OR_GUARD'
  return 'GROUP_PASSED'
}

function run() {
  const args = process.argv.slice(2)
  const original = args.length === 1 && args[0] === '--original-21'
  if (args.length && !original) {
    emit({ status: 'BLOCKED', reason: 'INVALID_PROBE_MODE' })
    return 2
  }
  const expected = original ? 21 : 29
  const rounds = original ? 1 : 10
  const baseEnv = {
    ...process.env,
    MYHUB_LAN_STABILITY_ADDRESS: process.env.MYHUB_LAN_STABILITY_ADDRESS ?? process.env.MYHUB_S00_LAN_ADDRESS,
  }
  if (baseEnv.MYHUB_LAN_STABILITY !== '1' || !preflight(baseEnv)) {
    emit({ status: 'BLOCKED', reason: 'APPROVED_OFFLINE_HOST_ONLY_REQUIRED' })
    return 2
  }
  const application = process.cwd()
  const vitest = path.join(application, 'node_modules/vitest/vitest.mjs')
  if (!existsSync(vitest) || !existsSync(path.join(application, 'src/tests/lan-mobile-host.spec.ts'))) {
    emit({ status: 'BLOCKED', reason: 'QA_APPLICATION_DIRECTORY_REQUIRED' })
    return 2
  }
  if (original && !existsSync(path.join(application, 'src/tests/only-original-21.spec.ts'))) {
    emit({ status: 'BLOCKED', reason: 'FROZEN_TEST_FILE_MISSING' })
    return 2
  }

  const owned = mkdtempSync(path.join(tmpdir(), 'myhub-lan-stability-'))
  const summary = path.join(owned, 'summary.jsonl')
  let firstFailure = null
  let attempted = 0
  for (let round = 1; round <= rounds; round++) {
    const runDirectory = path.join(owned, canary + '-' + round)
    mkdirSync(runDirectory)
    const observations = path.join(runDirectory, 'observations.jsonl')
    const env = {
      ...baseEnv,
      TEMP: runDirectory, TMP: runDirectory, TMPDIR: runDirectory, GRM_TEMP_DATA_ROOT: runDirectory,
      MYHUB_LAN_STABILITY_RUN: runDirectory,
      MYHUB_LAN_STABILITY_MODE: original ? 'original-21' : 'current-29',
      MYHUB_LAN_STABILITY_APP: application,
    }
    for (const option of ['NODE_OPTIONS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'NODE_DEBUG', 'NODE_PATH', 'NODE_V8_COVERAGE', 'NODE_COMPILE_CACHE']) delete env[option]

    // Run the proof immediately before launching every round.
    if (!preflight(env)) {
      const result = { round, status: 'BLOCKED', reason: 'ISOLATION_PREFLIGHT_FAILED' }
      appendFileSync(summary, JSON.stringify(result) + '\n')
      emit(result)
      firstFailure ??= { round, status: result.status }
      break
    }

    attempted++
    const child = spawnSync(process.execPath, [
      vitest, 'run', '--configLoader', 'native',
      '--config', path.join(__dirname, 'vitest.config.mjs'),
    ], { cwd: application, env, stdio: 'ignore', timeout: deadline, windowsHide: true })

    const seen = records(observations)
    const result = seen.findLast(record => record.phase === 'result') ?? null
    const final = seen.findLast(record => record.phase === 'final') ?? null
    const checkpoint = seen.findLast(record => record.phase === 'test-start' || record.phase === 'test-end') ?? null
    const guard = seen.findLast(record => record.phase === 'guard-denied')?.guard ?? null
    const status = classify(child, result, final, expected)
    const row = {
      round, expected, status, guard,
      exitCode: child.status === null ? null : child.status >>> 0,
      signal: child.signal ?? null,
      result, checkpoint, final,
    }
    appendFileSync(summary, JSON.stringify(row) + '\n')
    emit(row)
    if (status !== 'GROUP_PASSED') firstFailure ??= { round, status }
    if (seen.some(record => record.guardsDenied > 0)) break
  }
  emit({
    status: firstFailure ? 'INCOMPLETE_OR_FAILED' : original ? 'ORIGINAL_GROUP_PASSED' : 'TEN_GROUPS_PASSED',
    attempted, firstFailure,
  })
  return firstFailure ? 1 : 0
}

module.exports = { classify, privateAddress, preflight }
if (require.main === module) {
  try {
    process.exitCode = run()
  } catch {
    emit({ status: 'PROBE_FAILURE', reason: 'LOCAL_OBSERVATION_IO_OR_RUNTIME' })
    process.exitCode = 1
  }
}
