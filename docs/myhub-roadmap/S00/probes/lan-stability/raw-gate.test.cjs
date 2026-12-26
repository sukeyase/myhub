'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const test = require('node:test')
const { qaInputs, roundResult } = require('./raw-gate.cjs')

const app = path.resolve('synthetic-app')
const spec = 'src/tests/lan-mobile-host.spec.ts'
const frozen = 'src/tests/only-original-21.spec.ts'

function report(file, total) {
  return {
    numTotalTestSuites: 1,
    numTotalTests: total,
    numPassedTests: total,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    success: true,
    testResults: [{
      name: path.join(app, file), status: 'passed', message: '',
      assertionResults: Array.from({ length: total }, () => ({ status: 'passed' })),
    }],
  }
}

function child(stats, extra = {}) {
  return { status: 0, stdout: 'synthetic setup message\n' + JSON.stringify(stats) + '\n', stderr: '', ...extra }
}

test('both exact file counts pass and a second report is rejected', () => {
  for (const [file, total] of [[spec, 29], [frozen, 21]]) {
    const result = roundResult(child(report(file, total)), app, file, total)
    assert.equal(result.status, 'GROUP_PASSED')
    assert.equal(result.counts.passed, total)
  }
  const input = child(report(spec, 29))
  input.stdout += input.stdout
  assert.equal(roundResult(input, app, spec, 29).status, 'REPORT_MISSING_OR_INVALID')
})

test('zero process exit cannot substitute for complete, exact-file assertions', () => {
  for (const stats of [
    report(spec, 28),
    report(frozen, 29),
    { ...report(spec, 29), numPendingTests: 1 },
    { ...report(spec, 29), numTodoTests: 1 },
    { ...report(spec, 29), success: false },
  ]) assert.equal(roundResult(child(stats), app, spec, 29).status, 'INCOMPLETE_GROUP')

  const skipped = report(spec, 29)
  skipped.testResults[0].assertionResults[0].status = 'skipped'
  assert.equal(roundResult(child(skipped), app, spec, 29).status, 'INCOMPLETE_GROUP')
  assert.equal(roundResult({ status: 0 }, app, spec, 29).status, 'REPORT_MISSING_OR_INVALID')
})

test('captures distinct errors without exposing test text or paths', () => {
  const stats = report(spec, 29)
  for (const [extra, status] of [
    [{ status: -1073740791 }, 'WINDOWS_NATIVE_EXIT'],
    [{ error: { code: 'ETIMEDOUT' }, status: null }, 'ROUND_TIMEOUT'],
    [{ error: { code: 'ENOBUFS' } }, 'SPAWN_FAILURE'],
    [{ signal: 'SIGTERM', status: null }, 'PROCESS_SIGNAL'],
    [{ stderr: 'Vitest caught 1 unhandled error\nUnhandled Rejection: private detail' }, 'UNHANDLED_ERROR'],
    [{ stderr: ['PRIVATE', 'CANARY', '7429'].join('_') }, 'PRIVACY_SENTINEL'],
    [{ status: 1 }, 'NONZERO_EXIT'],
  ]) {
    const result = roundResult(child(stats, extra), app, spec, 29)
    assert.equal(result.status, status)
    assert.doesNotMatch(JSON.stringify(result), /private detail|synthetic-app/)
  }
  const native = roundResult({ status: -1073740791 }, app, spec, 29)
  assert.equal(native.nativeExitCode, 3221226505)
  assert.equal(native.counts, null)
})

test('missing QA location and default invocation fail closed before any preflight', () => {
  assert.equal(qaInputs(app, '', spec), null)
  const run = spawnSync(process.execPath, [path.join(__dirname, 'raw-gate.cjs')], {
    encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot },
  })
  assert.equal(run.status, 2)
  assert.equal(run.stderr, '')
  assert.equal(JSON.parse(run.stdout).status, 'BLOCKED')
})
