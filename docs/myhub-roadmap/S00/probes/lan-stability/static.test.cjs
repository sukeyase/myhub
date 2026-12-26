'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { classify, privateAddress } = require('./run.cjs')

test('preflight address shape permits only private IPv4', () => {
  for (const address of ['10.1.2.3', '172.16.1.2', '192.168.1.2']) assert.equal(privateAddress(address), true)
  for (const address of ['', '127.0.0.1', '0.0.0.0', '172.32.1.2', '169.254.1.1', '::1']) {
    assert.equal(privateAddress(address), false)
  }
})

test('original and current group verdicts require the exact count and actual observation', () => {
  const processResult = { status: 0 }
  const result = { modules: 1, passed: 29, skipped: 0, pending: 0, failed: 0, moduleErrors: 0 }
  const final = {
    dbOpened: 1, serversListening: 1, bootstrapWithTrust: 1, abortTransitions: 1,
    timerCreated: 1, nativeAsyncCreated: 1,
  }
  assert.equal(classify(processResult, result, final, 29), 'GROUP_PASSED')
  assert.equal(classify(processResult, { ...result, passed: 21 }, final, 21), 'GROUP_PASSED')
  assert.equal(classify(processResult, { ...result, passed: 20, skipped: 1 }, final, 21), 'INCOMPLETE_GROUP')
  assert.equal(classify(processResult, result, null, 29), 'MEASUREMENT_MISSING')
  assert.equal(classify(processResult, result, { ...final, dbUnclosed: 1 }, 29), 'OBSERVED_RESIDUE_OR_GUARD')
  assert.equal(classify(processResult, { ...result, rejected: 1 }, final, 29), 'UNHANDLED_ERROR')
  assert.equal(classify({ status: 0xC0000409 }, null, null, 21), 'WINDOWS_NATIVE_EXIT')
  assert.equal(classify({ status: 0, error: { code: 'ETIMEDOUT' } }, null, null, 21), 'ROUND_TIMEOUT')
})
