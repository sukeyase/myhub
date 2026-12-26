'use strict'

const { readFileSync } = require('node:fs')
const path = require('node:path')
const { Script } = require('node:vm')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { probeSource } = require('./probe.cjs')
const { recordsMatch, steps } = require('./run.cjs')

test('composes the audited S02 window isolation without launching Electron', () => {
  const source = probeSource()
  assert.doesNotThrow(() => new Script(source))
  for (const feature of [
    'enableNetworkEmulation({ offline: true })', 'disabled', 'focusable: false', 'setAudioMuted(true)',
    "require('node:child_process')", "['clipboard'", "['shell'", 'S03_TRANSFER_WITNESS',
    "app.requestSingleInstanceLock()", "electron.powerMonitor.emit('lock-screen')"
  ]) assert.ok(source.includes(feature), feature)
  assert.doesNotMatch(source, /requireStage\(.+electron\/main/)
})

test('accepts only ordered fixed-code boolean evidence', () => {
  const result = steps.map(stage => ({ stage, ok: true }))
  assert.ok(recordsMatch(result))
  assert.ok(recordsMatch([{ stage: steps[0], ok: false }]))
  assert.equal(recordsMatch([result[1], result[0]]), false)
  assert.equal(recordsMatch([{ ...result[0], ok: 'true' }]), false)
  assert.equal(recordsMatch([{ ...result[0], details: 'extra' }]), false)
  assert.equal(recordsMatch([{ ...result[0], ok: false }, result[1]]), false)
})

test('uses the existing dedicated window, preload and confirmation controls', () => {
  const stage = path.resolve(__dirname, '../../../../..', 'green-resources-manager')
  const html = readFileSync(path.join(stage, 'public/html/private-transfer.html'), 'utf8')
  const preload = readFileSync(path.join(stage, 'electron/preload/transfer-preload.js'), 'utf8')
  const renderer = readFileSync(path.join(stage, 'public/html/private-transfer.js'), 'utf8')
  for (const id of ['setup', 'selection', 'confirmation', 'preflight', 'settings', 'affected']) {
    assert.ok(html.includes('id="' + id + '"'))
  }
  for (const field of ['historicalBackupsAcknowledged', 'originalFileAcknowledged']) {
    assert.ok(html.includes('name="' + field + '"'))
  }
  assert.ok(preload.includes("exposeInMainWorld('privateTransfer'"))
  assert.ok(renderer.includes('迁移已完成。'))
})
