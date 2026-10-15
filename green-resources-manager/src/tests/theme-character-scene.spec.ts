import { describe, it, expect, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createThemeCharacterScene, scenePhaseForLocalDate, characterScenePose, STATIC_SCENE_POSE, CHARACTER_SCENE_PATHS, type SceneState } from '../utils/themeCharacterScene'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import ThemeCharacterScene from '../components/ThemeCharacterScene.vue'
const eligible = vi.hoisted(() => ({ value: false }))
vi.mock('../composables/useAppearance', () => ({ useCharacterMotionEligible: () => eligible }))
function harness() {
  let time = new Date(2026, 0, 2, 12), id = 0
  const frames = new Map<number, (time: number) => void>(), timers = new Map<number, () => void>()
  const pending: { resolve: () => void; reject: () => void }[] = []
  const publish = vi.fn<(state: SceneState) => void>()
  const decode = vi.fn(() => new Promise<void>((resolve, reject) => pending.push({ resolve, reject: () => reject(new Error('decode')) })))
  const controller = createThemeCharacterScene({ decode, now: () => time, publish,
    requestFrame: cb => { frames.set(++id, cb); return id }, cancelFrame: n => { frames.delete(n) },
    setEvery: (cb, ms) => { expect(ms).toBe(60000); timers.set(++id, cb); return id }, clearEvery: n => { timers.delete(n) },
  })
  const last = () => publish.mock.calls[publish.mock.calls.length - 1]![0]
  const tick = (ms: number) => { const entries = [...frames]; frames.clear(); entries.forEach(([, cb]) => cb(ms)) }
  return { controller, decode, publish, frames, timers, pending, last, tick, setTime: (date: Date) => { time = date } }
}
describe('D scene lifecycle and local clock', () => {
  it('does not load by default and activates only after complete decode', async () => {
    const h = harness(); expect(h.decode).not.toHaveBeenCalled()
    h.controller.setEnabled(true); expect(h.last().ready).toBe(false)
    await flushPromises(); h.pending[0].resolve(); await flushPromises()
    expect(h.last().ready).toBe(true); expect(h.frames.size).toBe(1)
    h.tick(0); h.tick(50); expect(h.last().pose.bodyScale).not.toBe(1)
    h.controller.dispose(); expect(h.frames.size).toBe(0); expect(h.timers.size).toBe(0)
  })
  it('ignores stale enable/decode results and post-disposal completions', async () => {
    const h = harness(); h.controller.setEnabled(true); await flushPromises()
    h.controller.setEnabled(false); h.controller.setEnabled(true); await flushPromises()
    h.pending[0].resolve(); await flushPromises(); expect(h.last().ready).toBe(false)
    h.pending[1].resolve(); await flushPromises(); expect(h.last().ready).toBe(true)
    h.controller.setEnabled(false); expect(h.last().ready).toBe(false)
    h.controller.setEnabled(true); await flushPromises(); h.controller.dispose()
    const count = h.publish.mock.calls.length; h.pending[2].resolve(); await flushPromises()
    expect(h.publish).toHaveBeenCalledTimes(count); expect(h.frames.size).toBe(0)
  })
  it('keeps static backdrop on decode and rendered image failures', async () => {
    const h = harness(); h.controller.setEnabled(true); await flushPromises(); h.pending[0].reject(); await flushPromises()
    expect(h.last().ready).toBe(false); expect(h.frames.size).toBe(0); expect(h.timers.size).toBe(0)
    h.controller.setEnabled(false); h.controller.setEnabled(true); await flushPromises(); h.pending[1].resolve(); await flushPromises()
    h.controller.fail(); expect(h.last().ready).toBe(false); expect(h.frames.size).toBe(0)
    h.controller.dispose()
  })
  it('stops hidden/unfocused/reduced motion and refreshes local clock independently', async () => {
    const h = harness(); h.controller.setEnabled(true); await flushPromises(); h.pending[0].resolve(); await flushPromises()
    for (const env of [{visible:false,focused:true,reduced:false},{visible:true,focused:false,reduced:false},{visible:true,focused:true,reduced:true}]) {
      h.controller.setEnvironment(env); expect(h.frames.size).toBe(0); expect(h.last().pose).toEqual(STATIC_SCENE_POSE)
      h.setTime(new Date(2026, 0, 2, 21)); h.controller.refresh(); expect(h.last().phase).toBe('night')
      expect(h.last().ready).toBe(true)
    }
    h.setTime(new Date(2026, 0, 3, 6)); [...h.timers.values()][0](); expect(h.last().phase).toBe('dawn')
    h.controller.setEnvironment({visible:true,focused:true,reduced:false}); expect(h.frames.size).toBe(1)
    h.controller.dispose()
  })
  it.each([[4,59,'night'],[5,0,'dawn'],[7,59,'dawn'],[8,0,'day'],[16,59,'day'],[17,0,'dusk'],[19,59,'dusk'],[20,0,'night']])('uses actual local Date %s:%s', (h,m,phase) => {
    expect(scenePhaseForLocalDate(new Date(2026, 2, 2, Number(h), Number(m)))).toBe(phase)
  })
  it('bounds two motions without pointer or whole-scene translation', () => {
    for (let n=0;n<120;n+=.1) { const p=characterScenePose(n); expect(Math.abs(p.bodyScale-1)).toBeLessThanOrEqual(.002001); expect(Math.abs(p.headAngle)).toBeLessThanOrEqual(.65001) }
  })
  it('indexes byte-identical prototype layers and character-free plates', () => {
    for (const path of Object.values(CHARACTER_SCENE_PATHS)) expect(hasThemeAsset(path)).toBe(true)
    for (const part of ['head','body']) {
      const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
      expect(sha(`public/themes/d/motion/${part}-v1.png`)).toBe(sha(`prototypes/character-motion/assets/${part}.png`))
    }
    const component=readFileSync('src/components/ThemeCharacterScene.vue','utf8')
    expect(component).toContain('#app:has(> .theme-character-scene[data-ready="true"])::before')
    expect(component).toContain('pointer-events: none')
    expect(component).toContain('aria-hidden="true"')
    expect(component).not.toContain('pointermove')
    expect(component).toContain('height: min(65vh, 660px)')
    expect(component).toContain('right: -7vw')
  })
})

describe('decorative Vue scene boundary', () => {
  it('renders no replacement until images decode; disable removes it and disposes listeners', async () => {
    eligible.value = true
    const pending: (() => void)[] = []
    const decode = vi.fn(() => new Promise<void>(resolve => pending.push(resolve)))
    vi.stubGlobal('Image', class { src=''; decode=decode })
    const add=vi.fn(), remove=vi.fn()
    vi.spyOn(window,'matchMedia').mockReturnValue({matches:true,addEventListener:add,removeEventListener:remove} as any)
    const docRemove=vi.spyOn(document,'removeEventListener'), winRemove=vi.spyOn(window,'removeEventListener')
    const w=mount(ThemeCharacterScene)
    try {
      await flushPromises(); expect(decode).toHaveBeenCalledTimes(4)
      expect(w.find('.theme-character-scene').exists()).toBe(false)
      pending.forEach(resolve => resolve()); await flushPromises()
      expect(w.find('.theme-character-scene').attributes('aria-hidden')).toBe('true')
      expect(w.find('.theme-character-scene').attributes('data-ready')).toBe('true')
      expect(w.find('.theme-character-scene__body').attributes('style')).toContain('scaleY(1)')
      expect(w.findAll('button,input,a,select')).toHaveLength(0)
      await w.setProps({active:false}); expect(w.find('.theme-character-scene').exists()).toBe(false)
    } finally {
      w.unmount(); expect(remove).toHaveBeenCalledWith('change',expect.any(Function))
      expect(docRemove).toHaveBeenCalledWith('visibilitychange',expect.any(Function))
      for(const event of ['focus','blur','pageshow','pagehide']) expect(winRemove).toHaveBeenCalledWith(event,expect.any(Function))
      vi.unstubAllGlobals(); vi.restoreAllMocks(); eligible.value=false
    }
  })
})
