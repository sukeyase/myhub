import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import AudioSettings from '../../components/settings/AudioSettings.vue'
import VideoSettings from '../../components/settings/VideoSettings.vue'
import WebsiteSettings from '../../components/settings/WebsiteSettings.vue'

describe('basic synchronous settings exit owners', () => {
  it.each([AudioSettings, VideoSettings, WebsiteSettings])('owns the attempt protocol for $name', async (component) => {
    const wrapper = mount(component, { props: { settings: { videoPlayMode: 'internal' } } })
    const vm = wrapper.vm as unknown as {
      prepareExit(id: string): Promise<unknown>
      commitExit(id: string): Promise<unknown>
      abortExit(id: string): unknown
      exitLocked: boolean
    }
    try {
      for (const id of ['', ' ', 'x'.repeat(129)]) {
        expect(await vm.prepareExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
        expect(await vm.commitExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
        expect(vm.abortExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      }
      expect(await vm.commitExit('fresh')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
      expect(vm.abortExit('fresh')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
      const preparation = vm.prepareExit('first')
      expect(vm.prepareExit('first')).toBe(preparation)
      expect(await preparation).toEqual({ ok: true })
      expect(vm.exitLocked).toBe(true)
      expect(await vm.prepareExit('other')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(await vm.commitExit('other')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(vm.abortExit('other')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(vm.abortExit('first')).toEqual({ ok: true })
      expect(vm.exitLocked).toBe(false)
      expect(await vm.prepareExit('first')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await vm.commitExit('first')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(vm.abortExit('first')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await vm.prepareExit('retry')).toEqual({ ok: true })
      expect(await vm.commitExit('retry')).toEqual({ ok: true })
      expect(await vm.commitExit('retry')).toEqual({ ok: true })
      expect(await vm.prepareExit('retry')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(vm.abortExit('retry')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(await vm.commitExit('new')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    } finally { wrapper.unmount() }
    expect(await vm.commitExit('retry')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(await vm.prepareExit('after-unmount')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })

  it('blocks new Video DOM and method ingress during preparation and restores it on abort', async () => {
    const onUpdate = vi.fn()
    const wrapper = mount(VideoSettings, { props: { settings: { videoPlayMode: 'internal' }, 'onUpdate:settings': onUpdate } })
    const vm = wrapper.vm as any
    try {
      await wrapper.get('select').setValue('external')
      expect(wrapper.emitted('update:settings')).toEqual([[{ key: 'videoPlayMode', value: 'external' }]])
      await vm.prepareExit('lock')
      expect(wrapper.get('fieldset').element.disabled).toBe(true)
      vm.updateSetting('videoPlayMode', 'internal')
      await wrapper.get('select').trigger('change')
      expect(wrapper.emitted('update:settings')).toHaveLength(1)
      vm.abortExit('lock')
      vm.updateSetting('videoPlayMode', 'internal')
      expect(wrapper.emitted('update:settings')).toHaveLength(2)
    } finally { wrapper.unmount() }
    vm.updateSetting('videoPlayMode', 'external')
    expect(onUpdate).toHaveBeenCalledTimes(2)
  })
})
