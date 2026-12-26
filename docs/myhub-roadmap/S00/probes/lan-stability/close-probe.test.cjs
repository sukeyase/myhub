'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { Script } = require('node:vm')
const test = require('node:test')
const { instrumentTest, instrumentServer, quietStages, reverse } = require('./close-probe.cjs')
const { parseTests } = require('./phases.cjs')

const workspace = path.resolve(__dirname, '../../../../..')
const app = path.join(workspace, 'green-resources-manager')
const ts = createRequire(path.join(app, 'package.json'))('typescript')
const frozen = execFileSync('git', [
  'show', '916cee7b:green-resources-manager/src/tests/lan-mobile-host.spec.ts',
], { cwd: workspace, encoding: 'utf8' })

test('the two client modes revert exactly and keep request, TLS and assertion text', () => {
  for (const copiedServer of [false, true]) {
    const result = instrumentTest(ts, frozen, copiedServer)
    assert.equal(reverse(result), frozen)
    assert.equal(parseTests(ts, result.generated).tests.length, 21)
    assert.deepEqual([...result.generated.matchAll(/\b__s00CloseStage\((\d+)\)/g)].map(match => +match[1]),
      [250, 254, 255, 256, 257, 259, 251, 252, 253, 234, 235])
    assert.equal(result.generated.includes('process.env.MYHUB_LAN_CLOSE_SERVER ?? '), copiedServer)
    assert.equal(result.generated.match(/incoming\.socket\?\.destroy\(\)/g).length,
      frozen.match(/incoming\.socket\?\.destroy\(\)/g).length)
  }
})

test('the optional server copy is insertion-only and brackets the existing operations', () => {
  const source = fs.readFileSync(path.join(app, 'electron/lan/lan-server.js'), 'utf8')
  const result = instrumentServer(source)
  assert.equal(reverse(result), source)
  assert.doesNotThrow(() => new Script(result.generated))
  assert.match(result.generated, /__s00CloseStage\(260\)\r?\n *void handle\(state, request, response\)/)
  assert.match(result.generated, /__s00CloseStage\(265\)\r?\n *const closed = playbackService\.close\([^\r\n]*\r?\n *if \(__s00CloseActive\(\)\) __s00CloseStage\(266\)/)
  assert.match(result.generated, /__s00CloseStage\(270\)\r?\n *response\.end\(body\)\r?\n *if \(__s00CloseActive\(\)\) __s00CloseStage\(271\)/)
  assert.throws(() => instrumentServer(source.replace('const closed = playbackService.close', 'const renamed = playbackService.close')))
})

test('the phase log reader accepts only supported numeric markers', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-close-static-'))
  const output = path.join(folder, 'stages.log')
  try {
    fs.writeFileSync(output, '234\n250\nnot-a-marker\n271\n700\n235\n', { flag: 'wx' })
    assert.deepEqual(quietStages(output), ['234', '250', '271', '235'])
  } finally {
    fs.unlinkSync(output)
    fs.rmdirSync(folder)
  }
})
