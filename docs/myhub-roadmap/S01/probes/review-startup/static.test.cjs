'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { loadRunner, childGuardSource } = require('./run.cjs')
const author = path.resolve(__dirname, '../../../../..', 'green-resources-manager')

test('reuses the original ownership, process and offline guard functions without running S00', () => {
  const runner = loadRunner()
  for (const key of ['validateDist', 'prepareOverlay', 'environment', 'waitForChild', 'verifyExit']) {
    assert.equal(typeof runner[key], 'function')
  }
  assert.match(runner.validateDist.toString(), /LINKED_BUILD_ASSET/)
  assert.match(runner.environment.toString(), /MYHUB_STARTUP_ROOT/)
  const adapted = childGuardSource()
  assert.match(adapted, /enableNetworkEmulation\(\{ offline: true \}\)/)
  assert.match(adapted, /onBeforeRequest/)
  assert.match(adapted, /Socket\.prototype\.connect = deny/)
  assert.match(adapted, /function checkOwned/)
  assert.match(adapted, /offscreen: true/)
  assert.doesNotMatch(adapted, /main\(\)\.catch\(/)
})

test('the new witness drives production bootstrap, bridge and unchanged fixture verification', () => {
  const source = fs.readFileSync(path.join(__dirname, 'review-probe.cjs'), 'utf8')
  assert.match(source, /require\('\.\/electron\/bootstrap\.js'\)/)
  assert.match(source, /DROP TABLE IF EXISTS library_source_rules; DROP TABLE IF EXISTS library_policy/)
  assert.match(source, /waitForScreen\('pending',[\s\S]+verifyRestricted\(\)[\s\S]+waitForScreen\('active',[\s\S]+verifyRestricted\(\)/)
  assert.match(source, /libraryReviewConfirm\(\{ items:/)
  assert.match(source, /waitForScreen\('completed',[\s\S]+assertDatabase\('completed'\)/)
  assert.match(source, /app\.quit\(\)/)
  assert.doesNotMatch(source, /app\.exit\(|process\.kill\(/)
})

test('fixture stores the canonical website identity that the production index can consume', () => {
  const source = fs.readFileSync(path.join(__dirname, 'review-probe.cjs'), 'utf8')
  const { canonicalResourceIdentity } = require(path.join(author, 'electron/database/resource-identity.js'))
  const fixtureType = source.match(/const recordType = '([^']+)'/)?.[1]
  assert.equal(fixtureType, 'website')
  assert.equal(canonicalResourceIdentity(fixtureType), fixtureType)
  assert.equal(canonicalResourceIdentity('Website'), null)
  assert.match(source, /resourceType: recordType/)
  assert.match(source, /SEED_FIXED_TYPE_NOT_INDEXED/)
})
