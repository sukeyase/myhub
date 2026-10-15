import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import SettingsView from '../pages/SettingsView.vue'
import { normalizeAppearance } from '../models/appearance'

const mounted: Array<{ unmount(): void }> = []
afterEach(() => { mounted.splice(0).forEach(w => w.unmount()); vi.restoreAllMocks() })

describe('Settings direct sidebar route save boundary', () => {
  it.each(['surfaceMaterial', 'categoryCardStyle', 'themeId', 'characterMotionEnabled'])('awaits existing exit owner before navigation and reload of %s', async key => {
    let saved = { appearance: normalizeAppearance({ themeId: 'b', surfaceMaterial: 'frosted', categoryCardStyle: 'minimal' }) }
    let release!: () => void
    const write = new Promise<void>(resolve => { release = resolve })
    const abort = vi.fn()
    let view: any
    const Settings = defineComponent({
      beforeRouteLeave: SettingsView.beforeRouteLeave,
      data: () => ({ exitAttempt: null as any, draft: JSON.parse(JSON.stringify(saved)), locked: false }),
      methods: {
        async prepareExit(id: string) {
          this.exitAttempt = { attemptId: id }
          this.locked = true
          await write
          saved = JSON.parse(JSON.stringify(this.draft))
          return { ok: true }
        },
        abortExit(id: string) { abort(id); this.locked = false; this.exitAttempt = null; return { ok: true } },
      },
      mounted() { view = this },
      render: () => h('div', 'Settings'),
    })
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/settings', component: Settings }, { path: '/category-center', component: { render: () => h('div', 'Category') } },
    ] })
    await router.push('/settings')
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: [router] } }); mounted.push(wrapper)
    await router.isReady(); await nextTick()
    const value = key === 'characterMotionEnabled' ? true : key === 'surfaceMaterial' ? 'ordinary' : key === 'categoryCardStyle' ? 'illustrated' : 'a'
    view.draft.appearance[key] = value
    const leaving = router.push('/category-center')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
    expect(view.locked).toBe(true)
    release(); await leaving; await flushPromises()
    expect(router.currentRoute.value.path).toBe('/category-center')
    expect(abort).toHaveBeenCalledTimes(1)
    await router.push('/settings'); await flushPromises()
    expect(view.draft.appearance[key]).toBe(value)
    expect(JSON.parse(JSON.stringify(saved)).appearance[key]).toBe(value)
  })

  it('blocks navigation on failed save and releases only its own preparation', async () => {
    const abortExit = vi.fn()
    const ctx: any = { exitAttempt: null, abortExit, prepareExit: vi.fn(async (id: string) => { ctx.exitAttempt = { attemptId: id }; return { ok: false, code: 'SAVE_FAILED' } }) }
    expect(await SettingsView.beforeRouteLeave.call(ctx)).toBe(false)
    expect(abortExit).toHaveBeenCalledWith(ctx.exitAttempt.attemptId)
    ctx.exitAttempt = { attemptId: 'application-exit' }
    ctx.prepareExit = vi.fn(async () => ({ ok: false, code: 'EXIT_ATTEMPT_BUSY' }))
    abortExit.mockClear()
    expect(await SettingsView.beforeRouteLeave.call(ctx)).toBe(false)
    expect(abortExit).not.toHaveBeenCalled()
  })
})
