'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { test } = require('node:test')
const { Script } = require('node:vm')
const { stagingRoot } = require('./run.cjs')

test('runner and Electron entry parse without starting the application', () => {
  for (const name of ['run.cjs', 'probe.cjs']) {
    const filename = path.join(__dirname, name)
    assert.doesNotThrow(() => new Script(fs.readFileSync(filename, 'utf8'), { filename }))
  }
})

test('the author tree and the system temporary directory are rejected as stage sources', () => {
  const temp = fs.realpathSync.native(os.tmpdir())
  const authorSource = path.resolve(__dirname, '../../../../../green-resources-manager')
  assert.throws(() => stagingRoot(authorSource, temp))
  assert.throws(() => stagingRoot(temp, temp))
})

test('the runner rejects invalid arguments with a stage and a boolean only', () => {
  const child = spawnSync(process.execPath, [path.join(__dirname, 'run.cjs'), '--invalid', '--host'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000
  })
  assert.equal(child.status, 1)
  assert.equal(child.stderr, '')
  assert.deepEqual(JSON.parse(child.stdout), { stage: 'RUNNER', ok: false })
})
