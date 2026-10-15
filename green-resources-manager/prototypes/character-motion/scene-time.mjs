// Fixed local wall-clock art direction, not astronomical sunrise/sunset.
export const PHASES = Object.freeze(['dawn', 'day', 'dusk', 'night'])
export const PHASE_LABELS = Object.freeze({ dawn: '清晨', day: '白天', dusk: '黄昏', night: '夜晚' })
export const SCENE_ASSETS = Object.freeze({
  dawn: '../../public/themes/d/raster/widescreen-background.png',
  day: '../../public/themes/d/raster/widescreen-background.png',
  dusk: '../../public/themes/d/raster/widescreen-background.png',
  night: '../../public/themes/d/raster/widescreen-dark.png',
})
export function phaseForLocalHour(hour) {
  if (!Number.isFinite(hour) || hour < 0 || hour >= 24) throw new RangeError('Local hour must be within [0, 24)')
  if (hour < 5 || hour >= 20) return 'night'
  if (hour < 8) return 'dawn'
  if (hour < 17) return 'day'
  return 'dusk'
}
export function resolveScenePhase(date, override = 'auto') {
  if (PHASES.includes(override)) return override
  if (override !== 'auto') throw new RangeError('Unknown scene override')
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new TypeError('A valid local Date is required')
  return phaseForLocalHour(date.getHours() + date.getMinutes() / 60)
}

// Every callback reads a fresh Date: system-clock/timezone changes are not cached.
// Rechecking does not depend on animation frames, so motion pause cannot freeze time.
export function createSceneClock({ onPhase, now = () => new Date(), setEvery = setInterval, clearEvery = clearInterval }) {
  let override = 'auto', timer = null
  const refresh = () => { const phase = resolveScenePhase(now(), override); onPhase(phase, override); return phase }
  return {
    refresh,
    start() { refresh(); if (timer === null) timer = setEvery(refresh, 60_000) },
    stop() { if (timer !== null) clearEvery(timer); timer = null },
    setOverride(value) {
      if (value !== 'auto' && !PHASES.includes(value)) throw new RangeError('Unknown scene override')
      override = value; return refresh()
    },
  }
}
