/** Small first-party 2.5D scene driver. No Cubism, mesh rig, or user model loading. */
export type ScenePhase = 'dawn' | 'day' | 'dusk' | 'night'
export interface ScenePose { bodyScale: number; headY: number; headAngle: number }
export interface SceneState { ready: boolean; phase: ScenePhase; pose: ScenePose }
export const STATIC_SCENE_POSE: ScenePose = Object.freeze({ bodyScale: 1, headY: 0, headAngle: 0 })
export const CHARACTER_SCENE_PATHS = Object.freeze({
  day: 'themes/d/raster/widescreen-background.png',
  night: 'themes/d/raster/widescreen-dark.png',
  body: 'themes/d/motion/body-v1.png',
  head: 'themes/d/motion/head-v1.png',
})
export function scenePhaseForLocalDate(date: Date): ScenePhase {
  const hour = date.getHours() + date.getMinutes() / 60
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid local date')
  if (hour < 5 || hour >= 20) return 'night'
  if (hour < 8) return 'dawn'
  if (hour < 17) return 'day'
  return 'dusk'
}
export function characterScenePose(seconds: number): ScenePose {
  const breath = Math.sin(seconds * Math.PI * 2 / 5.8)
  return { bodyScale: 1 + breath * .002, headY: -breath * 2.5, headAngle: Math.sin(seconds * Math.PI * 2 / 12) * .65 }
}
interface SceneDependencies {
  decode: () => Promise<unknown>
  now: () => Date
  requestFrame: (callback: (time: number) => void) => number
  cancelFrame: (id: number) => void
  setEvery: (callback: () => void, ms: number) => number
  clearEvery: (id: number) => void
  publish: (state: SceneState) => void
}
/** All asynchronous work is generation-guarded. Only publish changes Vue state. */
export function createThemeCharacterScene(deps: SceneDependencies) {
  let enabled = false, disposed = false, ready = false, failed = false
  let visible = true, focused = true, reduced = false, generation = 0
  let frame: number | null = null, timer: number | null = null, previous: number | null = null, elapsed = 0
  let phase: ScenePhase = scenePhaseForLocalDate(deps.now())
  let pose = STATIC_SCENE_POSE
  const publish = () => { if (!disposed) deps.publish({ ready, phase, pose }) }
  const stopFrame = () => { if (frame !== null) deps.cancelFrame(frame); frame = null; previous = null }
  const stopTimer = () => { if (timer !== null) deps.clearEvery(timer); timer = null }
  const canAnimate = () => enabled && ready && !failed && visible && focused && !reduced && !disposed
  const tick = (time: number) => {
    frame = null
    if (!canAnimate()) return
    if (previous !== null) elapsed += Math.max(0, Math.min((time - previous) / 1000, .05))
    previous = time; pose = characterScenePose(elapsed); publish()
    frame = deps.requestFrame(tick)
  }
  const refresh = () => { if (enabled && !disposed) { phase = scenePhaseForLocalDate(deps.now()); publish() } }
  const sync = () => {
    stopFrame(); stopTimer()
    if (enabled && !disposed) {
      refresh()
      if (visible && !failed) timer = deps.setEvery(refresh, 60_000)
    }
    if (canAnimate()) frame = deps.requestFrame(tick)
    else { pose = STATIC_SCENE_POSE; publish() }
  }
  return {
    setEnabled(value: boolean) {
      if (disposed || enabled === value) return
      enabled = value; const ticket = ++generation
      ready = false; failed = false; elapsed = 0; pose = STATIC_SCENE_POSE; sync(); publish()
      if (!value) return
      // Convert synchronous decode failures into the same static-fallback path.
      Promise.resolve().then(() => {
        if (disposed || !enabled || generation !== ticket) return
        return deps.decode()
      }).then(() => {
        if (disposed || !enabled || generation !== ticket || failed) return
        ready = true; sync(); publish()
      }, () => {
        if (disposed || generation !== ticket) return
        failed = true; ready = false; sync(); publish()
      })
    },
    setEnvironment(environment: { visible: boolean; focused: boolean; reduced: boolean }) {
      if (disposed) return
      visible = environment.visible; focused = environment.focused; reduced = environment.reduced; sync()
    },
    refresh,
    fail() { if (!disposed) { ++generation; failed = true; ready = false; sync(); publish() } },
    dispose() { if (disposed) return; ++generation; enabled = false; stopFrame(); stopTimer(); disposed = true },
  }
}
