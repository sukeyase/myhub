import { describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { COORDINATED_CHARACTER_LOOPS } from '../utils/coordinatedCharacterLoop'
import {
  CHARACTER_SCENE_DESCRIPTORS,
  createThemeCharacterScene,
  getCharacterSceneDescriptor,
  LEGACY_CHARACTER_LOCAL_MOTIONS,
  sceneLocalMotionKeyframes,
  sceneLightForLocalDate,
  scenePhaseForLocalDate,
  type SceneLightingSample,
  type SceneLocalMotion,
  type SceneState,
} from '../utils/themeCharacterScene'
import type { CharacterSceneContext } from '../models/appearance'

function context(pack: 'a' | 'b' | 'd', mode: 'light' | 'dark' = 'light', enabled = true): CharacterSceneContext {
  return { pack, mode, available: true, enabled }
}

type ReleaseMock = Mock<() => void>

function harness(initialDate = new Date(2026, 0, 2, 12)) {
  let time = initialDate
  let id = 0
  const timers = new Map<number, () => void>()
  const pending: { resolve: () => void; reject: (reason?: unknown) => void; release: ReleaseMock }[] = []
  const decode = vi.fn(() => {
    let resolve!: () => void
    let reject!: () => void
    const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
    const release = vi.fn<() => void>()
    pending.push({ resolve, reject, release })
    return { promise, release }
  })
  const publish = vi.fn<(state: SceneState) => void>()
  const startMotion = vi.fn()
  const stopMotion = vi.fn()
  const applyLighting = vi.fn<(sample: SceneLightingSample) => void>()
  const controller = createThemeCharacterScene({
    decode,
    now: () => new Date(time.getTime()),
    setEvery: (callback, milliseconds) => {
      expect(milliseconds).toBe(60_000)
      timers.set(++id, callback)
      return id
    },
    clearEvery: key => { timers.delete(key) },
    publish,
    startMotion,
    stopMotion,
    applyLighting,
  })
  const lastState = () => publish.mock.calls[publish.mock.calls.length - 1]?.[0]
  const currentTimer = () => [...timers.values()][0]
  return {
    controller, decode, pending, timers, publish, startMotion, stopMotion, applyLighting, lastState,
    currentTimer,
    setTime(date: Date) { time = date },
    async resolve(index: number) { await flushPromises(); pending[index].resolve(); await flushPromises() },
    async cleanup() {
      controller.dispose()
      for (const item of pending) {
        if (item.release.mock.calls.length === 0) item.release()
        item.resolve()
      }
      await flushPromises()
      expect(timers.size).toBe(0)
    },
  }
}

function dateAt(hour: number, minute = 0, second = 0, millisecond = 0, day = 2): Date {
  return new Date(2026, 0, day, hour, minute, second, millisecond)
}

describe('A/B/D layered scene descriptors', () => {
  it.each([
    ['a', 'v4', 1200, 330, 'coordinated-v1/base.png'],
    ['b', 'v4', 1218, 278, 'coordinated-v1/base.png'],
    ['d', 'v4', 1210, 330, 'coordinated-v1/base.png'],
  ] as const)('%s uses its contracted scene revision in the shared frame and approved subject rect', (pack, revision, x, y, subjectFile) => {
    const descriptor = getCharacterSceneDescriptor(pack)
    if (!descriptor) throw new Error(`Missing scene descriptor for ${pack}`)
    expect(descriptor).toEqual(CHARACTER_SCENE_DESCRIPTORS[pack])
    expect(descriptor).toMatchObject({
      pack,
      revision,
      paths: {
        day: `themes/${pack}/motion/far-day-v2.png`,
        night: `themes/${pack}/motion/far-night-v2.png`,
        subject: `themes/${pack}/motion/${subjectFile}`,
        foreground: `themes/${pack}/motion/foreground-v2.png`,
      },
      frame: { width: 1672, height: 941, overscan: 16 },
      subjectRect: { x, y, width: 360, height: 540 },
      motion: {
        far: { distance: 2, duration: 24_000 },
        middle: { distance: 6, duration: 20_000 },
        near: { distance: 12, duration: 18_000 },
      },
    })
    expect(descriptor.coordinatedLoop).toEqual(COORDINATED_CHARACTER_LOOPS[pack])
    expect(descriptor).not.toHaveProperty('localMotion')
    const expectedLocalMotion = {
      a: {
        atlasPath: 'themes/a/motion/hair-atlas-v1.png',
        sourceSize: [1024, 1536],
        atlasSize: [736, 824],
        cellSize: [92, 103],
        grid: [8, 8],
        frameCount: 64,
        durationMs: 8000,
        cellRectInSource: [934, 614, 92, 103],
        transparentGutterPx: 2,
        pivotSource: [936, 632],
        pinThroughXSource: 946,
      },
      b: {
        atlasPath: 'themes/b/motion/local-atlas-v1.png',
        sourceSize: [1024, 1536],
        atlasSize: [296, 248],
        cellSize: [37, 31],
        grid: [8, 8],
        frameCount: 64,
        durationMs: 6000,
        cellRectInSource: [419, 272, 37, 31],
        transparentGutterPx: 2,
        pivotSource: [434, 278],
        pinThroughYSource: 281,
      },
      d: {
        atlasPath: 'themes/d/motion/local-atlas-v1.png',
        sourceSize: [1024, 1536],
        atlasSize: [288, 208],
        cellSize: [36, 26],
        grid: [8, 8],
        frameCount: 64,
        durationMs: 8000,
        cellRectInSource: [409, 280, 36, 26],
        transparentGutterPx: 2,
        pivotSource: [420, 283],
        pinThroughYSource: 286,
      },
    } as const
    const localMotion: SceneLocalMotion = LEGACY_CHARACTER_LOCAL_MOTIONS[pack]
    expect(localMotion).toEqual(expectedLocalMotion[pack])
    expect([
      Object.prototype.hasOwnProperty.call(localMotion, 'pinThroughXSource'),
      Object.prototype.hasOwnProperty.call(localMotion, 'pinThroughYSource'),
    ]).toEqual(pack === 'a' ? [true, false] : [false, true])
    for (const path of Object.values(descriptor.paths)) expect(hasThemeAsset(path), path).toBe(true)
    expect(hasThemeAsset(localMotion.atlasPath), localMotion.atlasPath).toBe(true)
  })
})

describe('A/B/D legacy local motion atlas keyframes', () => {
  it.each(['a', 'b', 'd'] as const)('%s keeps 64 legacy discrete cells and repeats frame zero at offset one', pack => {
    const localMotion: SceneLocalMotion = LEGACY_CHARACTER_LOCAL_MOTIONS[pack]
    const frames = sceneLocalMotionKeyframes(localMotion)
    const percentages = (frame: Keyframe) => {
      if (typeof frame.transform !== 'string') throw new Error('Atlas keyframe transform must be a string')
      const values = /^translate\((-?\d+(?:\.\d+)?%),\s*(-?\d+(?:\.\d+)?%)\)$/.exec(frame.transform)
      if (!values) throw new Error(`Atlas transform must be a two-axis percentage translation: ${frame.transform}`)
      const x = values[1], y = values[2]
      if (x === undefined || y === undefined) throw new Error(`Atlas transform is missing an axis: ${frame.transform}`)
      return [Number(x.slice(0, -1)), Number(y.slice(0, -1))]
    }
    const columns = [0, -12.5, -25, -37.5, -50, -62.5, -75, -87.5]
    const rows = [0, -12.5, -25, -37.5, -50, -62.5, -75, -87.5]

    expect(frames).toHaveLength(65)
    expect(frames.map(frame => frame.offset)).toEqual(Array.from({ length: 65 }, (_, index) => index / localMotion.frameCount))
    expect(frames.every(frame => frame.easing === 'steps(1,end)')).toBe(true)
    expect(frames.every(frame => Object.keys(frame).every(key => ['offset', 'easing', 'transform'].includes(key)))).toBe(true)
    expect(new Set(frames.slice(0, localMotion.frameCount).map(frame => frame.transform)).size).toBe(localMotion.frameCount)
    expect(frames.slice(0, 64).map(percentages)).toEqual(rows.flatMap(y => columns.map(x => [x, y])))
    expect(percentages(frames[0])).toEqual([0, 0])
    expect(percentages(frames[1])).toEqual([-12.5, 0])
    expect(percentages(frames[7])).toEqual([-87.5, 0])
    expect(percentages(frames[8])).toEqual([0, -12.5])
    expect(percentages(frames[63])).toEqual([-87.5, -87.5])
    expect(frames[localMotion.frameCount].transform).toBe(frames[0].transform)
  })
})

describe('local clock lighting weights', () => {
  it.each([
    [4, 59, 'night'], [5, 0, 'dawn'], [7, 59, 'dawn'], [8, 0, 'day'],
    [16, 59, 'day'], [17, 0, 'dusk'], [19, 59, 'dusk'], [20, 0, 'night'],
  ] as const)('keeps the existing local phase at %s:%s', (hour, minute, phase) => {
    expect(scenePhaseForLocalDate(dateAt(hour, minute))).toBe(phase)
    expect(sceneLightForLocalDate(dateAt(hour, minute)).phase).toBe(phase)
  })

  it('smoothly blends night-to-dawn and day-to-dusk while day and night weights sum to one', () => {
    const dawn = sceneLightForLocalDate(dateAt(6, 30))
    const dusk = sceneLightForLocalDate(dateAt(18, 30))
    expect(dawn.phase).toBe('dawn')
    expect(dawn.dayWeight).toBeCloseTo(0.5, 5)
    expect(dawn.nightWeight).toBeCloseTo(0.5, 5)
    expect(dusk.phase).toBe('dusk')
    expect(dusk.dayWeight).toBeCloseTo(0.5, 5)
    expect(dusk.nightWeight).toBeCloseTo(0.5, 5)
    for (const sample of [dateAt(0), dateAt(4, 59, 59, 999), dateAt(5), dateAt(6, 30), dateAt(8), dateAt(12), dateAt(17), dateAt(18, 30), dateAt(20), dateAt(23, 59, 59, 999)]) {
      const light = sceneLightForLocalDate(sample)
      expect(light.dayWeight).toBeGreaterThanOrEqual(0)
      expect(light.dayWeight).toBeLessThanOrEqual(1)
      expect(light.nightWeight).toBeGreaterThanOrEqual(0)
      expect(light.nightWeight).toBeLessThanOrEqual(1)
      expect(light.dayWeight + light.nightWeight).toBeCloseTo(1, 10)
      expect(light.warmWeight).toBeGreaterThanOrEqual(0)
      expect(light.warmWeight).toBeLessThanOrEqual(0.1)
      expect(Number.isFinite(light.warmWeight)).toBe(true)
    }
  })

  it.each([[5, 8], [8, 17], [17, 20], [20, 24]] as const)('is continuous across the %s:00 boundary', (hour, nextHour) => {
    const before = sceneLightForLocalDate(dateAt(hour, 0, 0, -1))
    const after = sceneLightForLocalDate(dateAt(hour))
    expect(Math.abs(before.dayWeight - after.dayWeight)).toBeLessThan(0.00001)
    expect(Math.abs(before.nightWeight - after.nightWeight)).toBeLessThan(0.00001)
    expect(Math.abs(before.warmWeight - after.warmWeight)).toBeLessThan(0.00001)
    if (nextHour === 24) {
      const beforeMidnight = sceneLightForLocalDate(dateAt(23, 59, 59, 999))
      const afterMidnight = sceneLightForLocalDate(dateAt(0, 0, 0, 1, 3))
      expect(Math.abs(beforeMidnight.dayWeight - afterMidnight.dayWeight)).toBeLessThan(0.00001)
      expect(Math.abs(beforeMidnight.nightWeight - afterMidnight.nightWeight)).toBeLessThan(0.00001)
      expect(Math.abs(beforeMidnight.warmWeight - afterMidnight.warmWeight)).toBeLessThan(0.00001)
    }
  })

  it('rejects an invalid local Date instead of creating NaN lighting weights', () => {
    expect(() => sceneLightForLocalDate(new Date(Number.NaN))).toThrow()
  })
})

describe('scene controller lifecycle and resource generations', () => {
  it('waits for the active pack decode, then publishes ready lighting and one motion group', async () => {
    const h = harness()
    try {
      expect(h.decode).not.toHaveBeenCalled()
      h.controller.setContext(context('a'))
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(1)
      expect(h.decode).toHaveBeenCalledWith(getCharacterSceneDescriptor('a'))
      expect(h.lastState()?.ready).toBe(false)
      expect(h.timers.size).toBe(0)

      await h.resolve(0)
      expect(h.lastState()).toMatchObject({ ready: true, pack: 'a', phase: 'day' })
      expect(h.startMotion).toHaveBeenCalledTimes(1)
      expect(h.applyLighting).toHaveBeenCalled()
      expect(h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0]).toMatchObject({ animate: true })
      expect(h.timers.size).toBe(1)

    } finally { await h.cleanup() }
    expect(h.timers.size).toBe(0)
    expect(h.stopMotion).toHaveBeenCalled()
    expect(h.pending[0].release).toHaveBeenCalledTimes(1)
  })

  it.each(['resolve', 'reject'] as const)('ignores an old same-key A %s after close and reopen', async outcome => {
    const h = harness()
    try {
      h.controller.setContext(context('a'))
      await flushPromises()
      const oldKey = h.lastState()?.key
      const oldSession = h.lastState()?.session
      h.controller.setContext(context('a', 'light', false))
      expect(h.pending[0].release).toHaveBeenCalledTimes(1)
      h.controller.setContext(context('a'))
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(2)
      expect(h.lastState()?.key).toBe(oldKey)
      expect(h.lastState()?.session).not.toBe(oldSession)
      const publicationCount = h.publish.mock.calls.length
      if (outcome === 'resolve') h.pending[0].resolve()
      else h.pending[0].reject(new Error('stale decode'))
      await flushPromises()
      expect(h.publish).toHaveBeenCalledTimes(publicationCount)
      expect(h.lastState()?.ready).toBe(false)

      await h.resolve(1)
      expect(h.lastState()).toMatchObject({ ready: true, pack: 'a' })
      expect(h.startMotion).toHaveBeenCalledTimes(1)
    } finally { await h.cleanup() }
  })

  it('releases a pending pack when hidden and permits only a fresh generation after resume', async () => {
    const h = harness()
    try {
      h.controller.setContext(context('a'))
      await flushPromises()
      const oldSession = h.lastState()?.session
      expect(h.pending).toHaveLength(1)
      h.controller.setEnvironment({ visible: false, focused: true, reduced: false })
      expect(h.pending[0].release).toHaveBeenCalledTimes(1)

      h.controller.setEnvironment({ visible: true, focused: true, reduced: false })
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(2)
      expect(h.lastState()?.session).not.toBe(oldSession)
      const publicationCount = h.publish.mock.calls.length
      h.pending[0].resolve()
      await flushPromises()
      expect(h.publish).toHaveBeenCalledTimes(publicationCount)
      expect(h.lastState()?.ready).toBe(false)

      await h.resolve(1)
      expect(h.lastState()).toMatchObject({ ready: true, pack: 'a' })
      expect(h.startMotion).toHaveBeenCalledTimes(1)
    } finally { await h.cleanup() }
  })

  it('does not reload for UI mode or time changes and computes each lighting sample from the current Date', async () => {
    const h = harness(dateAt(12))
    try {
      h.controller.setContext(context('b', 'light'))
      await h.resolve(0)
      const first = h.lastState()
      const readyLighting = h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0]
      h.controller.setContext(context('b', 'dark'))
      expect(h.decode).toHaveBeenCalledTimes(1)
      expect(h.startMotion).toHaveBeenCalledTimes(1)
      expect(h.lastState()?.key).toBe(first?.key)
      expect(h.lastState()?.session).toBe(first?.session)

      h.setTime(dateAt(6, 30))
      h.currentTimer()?.()
      expect(h.decode).toHaveBeenCalledTimes(1)
      const dawn = h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0]
      expect(dawn.current).toMatchObject({ phase: 'dawn', dayWeight: 0.5, nightWeight: 0.5 })
      expect(dawn.next).toEqual(sceneLightForLocalDate(new Date(dateAt(6, 30).getTime() + 60_000)))
      expect(dawn.animate).toBe(true)
      expect(dawn.durationMs).toBeGreaterThan(0)
      expect(readyLighting.current.phase).toBe('day')
    } finally { await h.cleanup() }
  })

  it('recalibrates after a wall-clock jump and a canceled timer cannot write into the resumed scene', async () => {
    const h = harness(dateAt(12))
    try {
      h.controller.setContext(context('d'))
      await h.resolve(0)
      const staleTimer = h.currentTimer()!
      h.controller.setEnvironment({ visible: false, focused: true, reduced: false })
      expect(h.timers.size).toBe(0)
      expect(h.stopMotion).toHaveBeenCalled()
      const writesWhileHidden = h.applyLighting.mock.calls.length
      h.setTime(dateAt(18, 30))
      staleTimer()
      expect(h.applyLighting).toHaveBeenCalledTimes(writesWhileHidden)

      h.controller.setEnvironment({ visible: true, focused: true, reduced: false })
      expect(h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0].current)
        .toMatchObject({ phase: 'dusk', dayWeight: 0.5, nightWeight: 0.5 })
      expect(h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0].next)
        .toEqual(sceneLightForLocalDate(new Date(dateAt(18, 30).getTime() + 60_000)))
      expect(h.decode).toHaveBeenCalledTimes(1)
      expect(h.startMotion).toHaveBeenCalledTimes(2)
    } finally { await h.cleanup() }
  })

  it('uses static current weights under reduced motion and resumes without replaying elapsed time', async () => {
    const h = harness(dateAt(12))
    try {
      h.controller.setContext(context('a'))
      await h.resolve(0)
      h.controller.setEnvironment({ visible: true, focused: true, reduced: true })
      expect(h.stopMotion).toHaveBeenCalled()
      expect(h.timers.size).toBe(1)
      const staticLighting = h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0]
      expect(staticLighting.animate).toBe(false)
      expect(staticLighting.current).toEqual(sceneLightForLocalDate(dateAt(12)))

      h.setTime(dateAt(6, 30))
      h.currentTimer()?.()
      expect(h.applyLighting.mock.calls[h.applyLighting.mock.calls.length - 1][0]).toMatchObject({
        animate: false,
        current: { phase: 'dawn', dayWeight: 0.5, nightWeight: 0.5 },
      })
      h.controller.setEnvironment({ visible: true, focused: true, reduced: false })
      expect(h.startMotion).toHaveBeenCalledTimes(2)
      expect(h.decode).toHaveBeenCalledTimes(1)
    } finally { await h.cleanup() }
  })

  it('does not let saved choice or stale enable commands cross unavailable context', async () => {
    const h = harness()
    try {
      h.controller.setContext(context('a'))
      await h.resolve(0)
      h.controller.setContext({ pack: 'a', mode: 'dark', available: false, enabled: false })
      const count = h.decode.mock.calls.length
      h.controller.setEnabled(true)
      h.controller.setEnvironment({ visible: true, focused: true, reduced: false })
      expect(h.decode).toHaveBeenCalledTimes(count)
      expect(h.startMotion).toHaveBeenCalledTimes(1)

      h.controller.setContext(context('a'))
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(count + 1)
      await h.resolve(1)
      expect(h.lastState()?.ready).toBe(true)
      expect(h.startMotion).toHaveBeenCalledTimes(2)
    } finally { await h.cleanup() }
  })

  it('ignores a delayed failure tagged with an old key and session', async () => {
    const h = harness()
    try {
      h.controller.setContext(context('a'))
      await flushPromises()
      const oldKey = h.lastState()?.key
      const oldSession = h.lastState()?.session
      h.controller.setContext(context('a', 'light', false))
      h.controller.setContext(context('a'))
      await h.resolve(1)
      const ready = h.lastState()
      const motionCount = h.startMotion.mock.calls.length
      const stopMotionCount = h.stopMotion.mock.calls.length
      h.controller.fail(oldKey, oldSession)
      expect(h.lastState()).toMatchObject({ ready: true, key: ready?.key, session: ready?.session })
      expect(h.startMotion).toHaveBeenCalledTimes(motionCount)
      expect(h.stopMotion).toHaveBeenCalledTimes(stopMotionCount)
    } finally { await h.cleanup() }
  })

  it.each(['throw', 'reject'] as const)('returns to static state and locks the active session after decode %s', async failure => {
    const h = harness()
    try {
      if (failure === 'throw') {
        h.decode.mockImplementationOnce(() => { throw new Error('synchronous decode failure') })
      } else {
        h.decode.mockImplementationOnce(() => ({ promise: Promise.reject(new Error('decode rejection')), release: vi.fn() }))
      }
      h.controller.setContext(context('d'))
      await flushPromises()
      expect(h.lastState()?.ready).toBe(false)
      expect(h.startMotion).not.toHaveBeenCalled()
      const count = h.decode.mock.calls.length
      h.controller.setEnvironment({ visible: false, focused: false, reduced: false })
      h.controller.setEnvironment({ visible: true, focused: true, reduced: false })
      h.controller.setContext(context('d'))
      expect(h.decode).toHaveBeenCalledTimes(count)

      h.controller.setContext(context('d', 'light', false))
      h.controller.setContext(context('d'))
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(count + 1)
    } finally { await h.cleanup() }
  })

  it('keeps the original static state on disposal and releases the active decode once', async () => {
    const h = harness()
    try {
      h.controller.setContext(context('b'))
      await flushPromises()
      expect(h.decode).toHaveBeenCalledTimes(1)
      h.controller.dispose()
      h.pending[0].resolve()
      await flushPromises()
      expect(h.pending[0].release).toHaveBeenCalledTimes(1)
      expect(h.startMotion).not.toHaveBeenCalled()
      expect(h.timers.size).toBe(0)
    } finally { await h.cleanup() }
  })
})
