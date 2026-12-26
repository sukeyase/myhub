'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const path = require('node:path')
const test = require('node:test')
const { addStages, case19Pattern, classify, parseTests } = require('./phases.cjs')

const workspace = path.resolve(__dirname, '../../../../..')
const requireApplication = createRequire(path.join(workspace, 'green-resources-manager/package.json'))
const ts = requireApplication('typescript')
const frozen = execFileSync('git', [
  'show', '916cee7b:green-resources-manager/src/tests/lan-mobile-host.spec.ts',
], { cwd: workspace, encoding: 'utf8' })

test('preserves the frozen 21-case source and brackets each of the 13 playback awaits', () => {
  const code = addStages(ts, frozen)
  assert.equal(parseTests(ts, code).tests.length, 21)
  const recorded = [...code.matchAll(/^ *\b__s00RecordPhase\((\d+)\)\r?$/gm)].map(match => Number(match[1]))
  assert.deepEqual(recorded, [
    190, 191, 192, 193, 194, 195, 196, 197, 198,
    200, 201, 202, 203, 204, 205, 206, 207,
    210, 211, 212, 213, 214, 215, 216, 217, 218, 219,
  ])
  const interval = code.slice(code.indexOf('__s00RecordPhase(216)'), code.indexOf('__s00RecordPhase(217)'))
  const brackets = [...interval.matchAll(/__s00AfterApi\(\(__s00RecordPhase\((\d+)\), await api\([\s\S]*?\), (\d+)\)/g)]
    .map(match => [Number(match[1]), Number(match[2])])
  assert.deepEqual(brackets, Array.from({ length: 13 }, (_, index) => [220 + 2 * index, 221 + 2 * index]))

  const original = code
    .replace(/\r?\nimport \{ appendFileSync as __s00AppendPhase \}[^\r\n]*\r?\nfunction __s00RecordPhase[^\r\n]*\r?\n[^\r\n]*\r?\n\}/, '')
    .replace(/\r?\nfunction __s00AfterApi[^\r\n]*\r?\n[^\r\n]*\r?\n[^\r\n]*\r?\n\}/, '')
    .replace(/^ *\b__s00RecordPhase\(\d+\)\r?\n/gm, '')
    .replace(/__s00AfterApi\(\(__s00RecordPhase\(2(?:2[02468]|3[02468]|4[024])\), /g, '')
    .replace(/\), 2(?:2[13579]|3[13579]|4[135])\)/g, '')
  assert.equal(original, frozen)
})

test('matches case 19 under either filename and rejects moved or missing anchors', () => {
  const group = parseTests(ts, frozen).tests
  const pattern = new RegExp(case19Pattern())
  assert.match('only-original-21.spec.ts ' + group[18].title, pattern)
  assert.match('phase-copy.spec.ts ' + group[18].title, pattern)
  assert.doesNotMatch('phase-copy.spec.ts ' + group[19].title, pattern)
  const anchor = "const home = await api(address, '/api/home', { token })"
  const target = frozen.lastIndexOf(anchor)
  assert.ok(target > frozen.indexOf(anchor))
  const incompatible = frozen.slice(0, target) + frozen.slice(target + anchor.length)
  assert.throws(() => addStages(ts, incompatible), /FROZEN_STAGE_ANCHOR_193/)
  const missingAwait = frozen.replace('const begin = await api(', 'const begin = api(')
  assert.throws(() => addStages(ts, missingAwait), /FROZEN_STAGE_ANCHOR_216/)
  const missingPosition = frozen.replace('await api(address, \'/api/playback\')).status', 'api(address, \'/api/playback\')).status')
  assert.throws(() => addStages(ts, missingPosition), /FROZEN_PLAYBACK_AWAIT_COUNT/)
  assert.equal(classify({ status: 0xC0000409 }), 'WINDOWS_NATIVE_EXIT')
})
