import type { CharacterSceneContext, CharacterScenePack } from '../models/appearance'
import { COORDINATED_CHARACTER_LOOPS, type CoordinatedCharacterLoop } from './coordinatedCharacterLoop'

export type ScenePhase = 'dawn' | 'day' | 'dusk' | 'night'
export interface SceneLight {
  phase: ScenePhase
  dayWeight: number
  nightWeight: number
  warmWeight: number
}
export interface SceneState extends SceneLight {
  ready: boolean
  key: string | null
  pack: CharacterScenePack | null
  /** Also distinguishes reopening the same pack from its detached old DOM. */
  session: number
}
export interface SceneLocalMotion {
  readonly atlasPath: string
  readonly sourceSize: readonly [number, number]
  readonly atlasSize: readonly [number, number]
  readonly cellSize: readonly [number, number]
  readonly grid: readonly [number, number]
  readonly frameCount: number
  readonly durationMs: number
  readonly cellRectInSource: readonly [number, number, number, number]
  readonly transparentGutterPx: number
  readonly pivotSource: readonly [number, number]
  readonly pinThroughXSource?: number
  readonly pinThroughYSource?: number
}
const A_LOCAL_MOTION: SceneLocalMotion = Object.freeze({
  atlasPath: 'themes/a/motion/hair-atlas-v1.png',
  sourceSize: Object.freeze([1024, 1536] as const),
  atlasSize: Object.freeze([736, 824] as const),
  cellSize: Object.freeze([92, 103] as const),
  grid: Object.freeze([8, 8] as const),
  frameCount: 64, durationMs: 8000,
  cellRectInSource: Object.freeze([934, 614, 92, 103] as const),
  transparentGutterPx: 2,
  pivotSource: Object.freeze([936, 632] as const),
  pinThroughXSource: 946,
})
const B_LOCAL_MOTION: SceneLocalMotion = Object.freeze({
  atlasPath: 'themes/b/motion/local-atlas-v1.png',
  sourceSize: Object.freeze([1024, 1536] as const),
  atlasSize: Object.freeze([296, 248] as const),
  cellSize: Object.freeze([37, 31] as const),
  grid: Object.freeze([8, 8] as const),
  frameCount: 64, durationMs: 6000,
  cellRectInSource: Object.freeze([419, 272, 37, 31] as const),
  transparentGutterPx: 2,
  pivotSource: Object.freeze([434, 278] as const),
  pinThroughYSource: 281,
})
const D_LOCAL_MOTION: SceneLocalMotion = Object.freeze({
  atlasPath: 'themes/d/motion/local-atlas-v1.png',
  sourceSize: Object.freeze([1024, 1536] as const),
  atlasSize: Object.freeze([288, 208] as const),
  cellSize: Object.freeze([36, 26] as const),
  grid: Object.freeze([8, 8] as const),
  frameCount: 64, durationMs: 8000,
  cellRectInSource: Object.freeze([409, 280, 36, 26] as const),
  transparentGutterPx: 2,
  pivotSource: Object.freeze([420, 283] as const),
  pinThroughYSource: 286,
})
export const LEGACY_CHARACTER_LOCAL_MOTIONS: Readonly<Record<CharacterScenePack, SceneLocalMotion>> = Object.freeze({
  a: A_LOCAL_MOTION, b: B_LOCAL_MOTION, d: D_LOCAL_MOTION,
})
/** Discrete atlas sampling; the virtual endpoint reuses frame zero. */
export function sceneLocalMotionKeyframes(motion: SceneLocalMotion): Keyframe[] {
  const [columns, rows] = motion.grid
  return Array.from({ length: motion.frameCount + 1 }, (_, index) => {
    const frame = index % motion.frameCount
    return {
      offset: index / motion.frameCount,
      transform: `translate(${-(frame % columns) * 100 / columns}%, ${-Math.floor(frame / columns) * 100 / rows}%)`,
      easing: 'steps(1,end)',
    }
  })
}
export interface SceneDescriptor {
  readonly pack: CharacterScenePack
  readonly revision: 'v2' | 'v3' | 'v4'
  readonly paths: Readonly<{ day: string; night: string; subject: string; foreground: string }>
  readonly frame: Readonly<{ width: number; height: number; overscan: number }>
  readonly subjectRect: Readonly<{ x: number; y: number; width: number; height: number }>
  readonly motion: Readonly<Record<'far' | 'middle' | 'near', Readonly<{ distance: number; duration: number }>>>
  readonly localMotion?: SceneLocalMotion
  readonly coordinatedLoop?: CoordinatedCharacterLoop
}
function descriptor(pack: CharacterScenePack, x: number, y: number): SceneDescriptor {
  return Object.freeze({
    pack, revision: 'v4',
    paths: Object.freeze({ day: `themes/${pack}/motion/far-day-v2.png`, night: `themes/${pack}/motion/far-night-v2.png`, subject: `themes/${pack}/motion/coordinated-v1/base.png`, foreground: `themes/${pack}/motion/foreground-v2.png` }),
    coordinatedLoop: COORDINATED_CHARACTER_LOOPS[pack],
    frame: Object.freeze({ width: 1672, height: 941, overscan: 16 }),
    subjectRect: Object.freeze({ x, y, width: 360, height: 540 }),
    motion: Object.freeze({
      far: Object.freeze({ distance: 2, duration: 24000 }),
      middle: Object.freeze({ distance: 6, duration: 20000 }),
      near: Object.freeze({ distance: 12, duration: 18000 }),
    }),
  })
}
export const CHARACTER_SCENE_DESCRIPTORS = Object.freeze({
  a: descriptor('a', 1200, 330), b: descriptor('b', 1218, 278), d: descriptor('d', 1210, 330),
})
export function getCharacterSceneDescriptor(pack: unknown): SceneDescriptor | null {
  return pack === 'a' || pack === 'b' || pack === 'd' ? CHARACTER_SCENE_DESCRIPTORS[pack] : null
}
const smoothstep = (x: number) => x * x * (3 - 2 * x)
/** Civil local time, including seconds: no geography, network or UI theme writes. */
export function sceneLightForLocalDate(date: Date): SceneLight {
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid local date')
  const hour = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600 + date.getMilliseconds() / 3600000
  let phase: ScenePhase = 'night', dayWeight = 0
  if (hour >= 5 && hour < 8) { phase = 'dawn'; dayWeight = smoothstep((hour - 5) / 3) }
  else if (hour >= 8 && hour < 17) { phase = 'day'; dayWeight = 1 }
  else if (hour >= 17 && hour < 20) { phase = 'dusk'; dayWeight = 1 - smoothstep((hour - 17) / 3) }
  return { phase, dayWeight, nightWeight: 1 - dayWeight, warmWeight: 4 * dayWeight * (1 - dayWeight) * .09 }
}
export function scenePhaseForLocalDate(date: Date): ScenePhase { return sceneLightForLocalDate(date).phase }
export const SCENE_CLOCK_INTERVAL_MS = 60_000
export interface SceneLightingSample {
  current: SceneLight
  next: SceneLight
  durationMs: number
  animate: boolean
}
export interface SceneDecodeHandle { promise: Promise<unknown>; release: () => void }
export interface SceneDependencies {
  decode: (descriptor: SceneDescriptor) => SceneDecodeHandle
  now: () => Date
  setEvery: (callback: () => void, ms: number) => number
  clearEvery: (id: number) => void
  publish: (state: SceneState) => void
  startMotion: (descriptor: SceneDescriptor) => void
  /** Cancels drift and finite light interpolation; leaves a static composition. */
  stopMotion: () => void
  applyLighting: (sample: SceneLightingSample) => void
}
/** One owned session, one low-frequency clock; no frame callback or global input. */
export function createThemeCharacterScene(deps: SceneDependencies) {
  let context: CharacterSceneContext = { pack: null, mode: 'light', available: false, enabled: false }
  let scene: SceneDescriptor | null = null, key: string | null = null
  let enabled = false, explicitEnabled = true, ready = false, loading = false, failed = false, disposed = false
  let visible = true, focused = true, reduced = false, generation = 0, timerGeneration = 0
  let timer: number | null = null, load: SceneDecodeHandle | null = null
  let light = sceneLightForLocalDate(deps.now()), published: SceneState | undefined
  const active = () => enabled && !disposed && visible && focused
  const publish = () => {
    if (disposed) return
    const next: SceneState = { ...light, ready, key, pack: scene?.pack ?? null, session: generation }
    if (published && Object.keys(next).every(name => next[name as keyof SceneState] === published![name as keyof SceneState])) return
    published = next; deps.publish(next)
  }
  const stopRuntime = () => {
    ++timerGeneration
    if (timer !== null) deps.clearEvery(timer)
    timer = null
    deps.stopMotion()
  }
  const releaseLoad = () => {
    const owned = load; load = null; loading = false
    owned?.release()
  }
  const sample = () => {
    const date = deps.now()
    light = sceneLightForLocalDate(date)
    publish()
    if (ready) deps.applyLighting({ current: light, next: sceneLightForLocalDate(new Date(date.getTime() + SCENE_CLOCK_INTERVAL_MS)), durationMs: SCENE_CLOCK_INTERVAL_MS, animate: active() && !reduced })
  }
  const syncRuntime = () => {
    stopRuntime()
    if (!enabled || failed || disposed) { publish(); return }
    sample()
    if (!ready || !active() || !scene) return
    if (!reduced) deps.startMotion(scene)
    const ticket = timerGeneration
    timer = deps.setEvery(() => {
      if (ticket === timerGeneration && active() && ready && !failed) sample()
    }, SCENE_CLOCK_INTERVAL_MS)
  }
  const fail = (expectedKey = key, expectedSession = generation) => {
    if (disposed || !enabled || expectedKey !== key || expectedSession !== generation || failed) return
    ++generation; ready = false; failed = true
    releaseLoad(); syncRuntime()
  }
  const begin = () => {
    if (!active() || ready || loading || failed || !scene) return
    loading = true
    const ticket = ++generation, selected = scene
    publish()
    // All synchronous throws and asynchronous rejects use the same failure latch.
    void Promise.resolve().then(() => {
      if (disposed || ticket !== generation || !active()) return
      load = deps.decode(selected)
      return load.promise
    }).then(() => {
      if (disposed || ticket !== generation || !active() || failed) return
      loading = false; ready = true; syncRuntime()
    }, () => {
      if (ticket === generation) fail(key, ticket)
    })
  }
  const setContext = (next: CharacterSceneContext) => {
    if (disposed) return
    const nextScene = getCharacterSceneDescriptor(next.pack)
    const nextKey = nextScene ? `${nextScene.pack}:${nextScene.revision}` : null
    const nextEnabled = next.available && next.enabled && explicitEnabled && !!nextScene
    context = { ...next }
    if (key === nextKey && enabled === nextEnabled) return
    ++generation; stopRuntime(); releaseLoad()
    scene = nextScene; key = nextKey; enabled = nextEnabled; ready = false; failed = false
    if (enabled) light = sceneLightForLocalDate(deps.now())
    publish(); begin()
  }
  return {
    setContext,
    // Compatibility gate can pause a valid choice, never override a disabled context.
    setEnabled(value: boolean) { explicitEnabled = value; setContext(context) },
    setEnvironment(environment: { visible: boolean; focused: boolean; reduced: boolean }) {
      if (disposed || (visible === environment.visible && focused === environment.focused && reduced === environment.reduced)) return
      visible = environment.visible; focused = environment.focused; reduced = environment.reduced
      if (!active() && loading) { ++generation; releaseLoad() }
      syncRuntime(); begin()
    },
    refresh() { if (active() && ready && !failed) sample() },
    fail,
    dispose() {
      if (disposed) return
      disposed = true; enabled = false; ++generation
      stopRuntime(); releaseLoad(); ready = false
    },
  }
}
