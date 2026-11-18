import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import FunUI from '../../fun-ui'
import i18n from '../../locales'
import type { ResourceOpenWithSettingsV1 } from '../../types/resourceOpenWith'
import AudioSettings from '../../components/settings/AudioSettings.vue'
import VideoSettings from '../../components/settings/VideoSettings.vue'
import WebsiteSettings from '../../components/settings/WebsiteSettings.vue'

describe('basic synchronous settings exit owners', () => {
  it.each([
    { component: AudioSettings, retainsCommittedReceipt: false },
    { component: VideoSettings, retainsCommittedReceipt: true },
    { component: WebsiteSettings, retainsCommittedReceipt: true },
  ])('owns the attempt protocol for $component.name', async ({ component, retainsCommittedReceipt }) => {
    const wrapper = mount(component, {
      props: { settings: { videoPlayMode: 'internal' } },
      global: { plugins: [FunUI, i18n] },
    })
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
    expect(await vm.commitExit('retry')).toEqual(retainsCommittedReceipt ? { ok: true } : { ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(await vm.commitExit('after-unmount')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(await vm.prepareExit('after-unmount')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })

  it('blocks Video open-with changes during preparation and restores them on abort', async () => {
    const settings = reactive<{ videoPlayMode: string; resourceOpenWith?: ResourceOpenWithSettingsV1 }>({
      videoPlayMode: 'internal',
    })
    const saveResourceOpenWith = vi.fn(async (candidate: unknown) => {
      settings.resourceOpenWith = candidate as ResourceOpenWithSettingsV1
      return { ok: true }
    })
    const wrapper = mount(VideoSettings, {
      props: { settings, saveResourceOpenWith },
      global: { plugins: [FunUI, i18n] },
    })
    const select = wrapper.get<HTMLSelectElement>('select[data-testid="open-with-default-video"]')
    try {
      await select.setValue('system')
      await flushPromises()
      expect(saveResourceOpenWith).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        defaults: expect.objectContaining({ video: { mode: 'system' } }),
      }), {})
      await expect(wrapper.vm.prepareExit('lock')).resolves.toEqual({ ok: true })
      await nextTick()
      expect(wrapper.get('fieldset').element.disabled).toBe(true)
      select.element.value = 'internal'
      select.element.dispatchEvent(new Event('change', { bubbles: true }))
      await flushPromises()
      expect(saveResourceOpenWith).toHaveBeenCalledTimes(1)
      expect(wrapper.vm.abortExit('lock')).toEqual({ ok: true })
      await nextTick()
      expect(wrapper.get('fieldset').element.disabled).toBe(false)
      await select.setValue('internal')
      await flushPromises()
      expect(saveResourceOpenWith).toHaveBeenCalledTimes(2)
      expect(saveResourceOpenWith).toHaveBeenLastCalledWith(expect.objectContaining({
        defaults: expect.objectContaining({ video: { mode: 'internal' } }),
      }), {})
    } finally { wrapper.unmount() }
    select.element.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(saveResourceOpenWith).toHaveBeenCalledTimes(2)
  })
})
