import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { poseAt } from './motion.mjs'

test('static mode has no positional or deformation motion', () => {
  assert.deepEqual(poseAt(999, { x: 1, y: -1 }, false), poseAt(0, { x: 0, y: 0 }, false))
  assert.equal(poseAt(3, undefined, false).bodyScale, 1)
})
test('breathing is slow and bounded; feet-origin is retained', () => {
  for (let t = 0; t < 120; t += .1) {
    const p = poseAt(t)
    assert.ok(Math.abs(p.bodyScale - 1) <= .002001)
    assert.ok(Math.abs(p.headY) <= 2.50001)
    assert.ok(Math.abs(p.headAngle) <= .65001)
  }
})
test('pointer is clamped and malformed pointer values cannot poison transforms', () => {
  assert.deepEqual(poseAt(3, { x: 99, y: -99 }), poseAt(3, { x: 1, y: -1 }))
  assert.deepEqual(poseAt(3, { x: NaN, y: Infinity }), poseAt(3))
})
test('foreground and character have independently different depth motion', () => {
  const p = poseAt(0, { x: 1, y: 1 })
  assert.equal(p.foregroundX, p.planeX * 3)
  assert.notEqual(p.foregroundY, p.planeY)
})
test('body and head do not share one whole-picture transform', () => {
  const p = poseAt(1.45)
  assert.ok(p.bodyScale > 1)
  assert.ok(p.headY < 0)
  assert.notEqual(p.headAngle, 0)
  const script = readFileSync(new URL('./scene.mjs', import.meta.url), 'utf8')
  assert.match(script, /\$\('body'\)\.style\.transform/)
  assert.match(script, /\$\('head'\)\.style\.transform/)
})
test('static fallback, no pointer interception, hidden and reduced-motion guards exist', () => {
  const script = readFileSync(new URL('./scene.mjs', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./scene.css', import.meta.url), 'utf8')
  assert.match(script, /!paused && !media.matches && !document.hidden/)
  assert.match(script, /cancelAnimationFrame\(frame\)/)
  assert.match(script, /visibilitychange/)
  assert.match(script, /\.catch\(\(\) => sync\(\)\)/)
  assert.match(css, /pointer-events:none/)
  assert.match(css, /prefers-reduced-motion:reduce/)
  assert.match(css, /\.rig\{[^}]*display:none/)
})
test('all local layer assets are persisted in the project', () => {
  for (const name of ['body.png', 'head.png', 'static-character.png'])
    assert.ok(existsSync(new URL(`./assets/${name}`, import.meta.url)))
})
