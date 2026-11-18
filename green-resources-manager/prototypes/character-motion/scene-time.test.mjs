import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { phaseForLocalHour, resolveScenePhase, createSceneClock, SCENE_ASSETS } from './scene-time.mjs'

test('local phase boundaries include both sides and midnight', () => {
  for (const [hour, expected] of [[0,'night'],[4+59/60,'night'],[5,'dawn'],[7+59/60,'dawn'],[8,'day'],[16+59/60,'day'],[17,'dusk'],[19+59/60,'dusk'],[20,'night'],[23+59/60,'night']])
    assert.equal(phaseForLocalHour(hour), expected)
})
test('uses Date local getters across calendar boundaries', () => {
  for (const date of [new Date(2026,0,1,5), new Date(2026,11,31,5)]) assert.equal(resolveScenePhase(date),'dawn')
  assert.equal(resolveScenePhase(new Date(2026,0,1,20)), 'night')
})
test('manual phase wins; auto uses current time', () => {
  const midnight = new Date(2026,9,15,0)
  for (const phase of ['dawn','day','dusk','night']) assert.equal(resolveScenePhase(midnight,phase),phase)
  assert.equal(resolveScenePhase(midnight,'auto'),'night')
})
test('invalid clock inputs and overrides are rejected', () => {
  for (const value of [-1,24,NaN,Infinity,'5']) assert.throws(() => phaseForLocalHour(value),RangeError)
  assert.throws(() => resolveScenePhase(new Date('invalid')),TypeError)
  assert.throws(() => resolveScenePhase(new Date(),'automatic'),RangeError)
})
test('minute timer reads fresh clock, keeps manual override, has idempotent lifecycle', () => {
  let date = new Date(2026,9,15,7,59), tick, timers = 0, stops = 0
  const results = []
  const clock = createSceneClock({now: () => date, onPhase: (...value) => results.push(value),
    setEvery(fn, ms) { assert.equal(ms,60_000); tick=fn; timers++; return 17 },
    clearEvery(id) { assert.equal(id,17); stops++ },
  })
  clock.start(); clock.start(); assert.equal(timers,1)
  assert.deepEqual(results.at(-1),['dawn','auto'])
  date = new Date(2026,9,15,8); tick(); assert.deepEqual(results.at(-1),['day','auto'])
  clock.setOverride('night'); date = new Date(2026,9,15,17); tick()
  assert.deepEqual(results.at(-1),['night','night'])
  clock.setOverride('auto'); assert.deepEqual(results.at(-1),['dusk','auto'])
  date = new Date(2026,9,15,2); clock.refresh(); assert.deepEqual(results.at(-1),['night','auto'])
  clock.stop(); clock.stop(); assert.equal(stops,1)
  clock.start(); assert.equal(timers,2)
  assert.throws(() => clock.setOverride('unknown'),RangeError)
})
test('only existing character-free scenery plates are referenced', () => {
  for (const path of Object.values(SCENE_ASSETS)) {
    assert.ok(existsSync(new URL(path, import.meta.url)))
    assert.doesNotMatch(path,/integrated|character/)
  }
  assert.match(SCENE_ASSETS.night,/widescreen-dark.png$/)
})
test('runtime rechecks visibility/resume/focus and preserves motion pause', () => {
  const script = readFileSync(new URL('./scene.mjs',import.meta.url),'utf8')
  assert.match(script,/function sync\(\) \{\s*sceneClock.refresh\(\)/)
  assert.match(script,/visibilitychange', sync/)
  assert.match(script,/focus', \(\) => sceneClock.refresh\(\)/)
  assert.match(script,/pageshow', \(\) => \{ sceneClock.start\(\); sync\(\)/)
  assert.match(script,/sceneClock.stop\(\)/)
  assert.match(script,/!paused && !media.matches && !document.hidden/)
  assert.doesNotMatch(script,/geolocation|navigator.permissions/)
})
