import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingFilePicker from '../components/settings/SettingFilePicker.vue'
import en from '../locales/en/settings.json'
import zhCN from '../locales/zh-CN/settings.json'
import zhTW from '../locales/zh-TW/settings.json'
import ja from '../locales/ja/settings.json'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
const notice = en.storageRelocationUnsupported
type PickerType = 'file' | 'directory' | 'screenshots' | 'saveData' | 'executable' | 'image'
const mountPicker = (pickerType: PickerType) => mount(SettingFilePicker, {
  props: { title: 'Library', modelValue: '/synthetic/current-library', pickerType },
  global: { mocks: { $t: (key: string) => key === 'settings.storageRelocationUnsupported' ? notice : key } },
})

describe('library relocation safety explanation', () => {
  it('shows a localized, accessible explanation without changing the current path', async () => {
    const setSaveDataDirectory = vi.fn(async () => ({ success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED', error: 'backend fallback' }))
    vi.stubGlobal('electronAPI', { setSaveDataDirectory })
    const alert = vi.fn()
    vi.stubGlobal('alert', alert)
    const wrapper = mountPicker('saveData')
    expect(wrapper.find('.storage-relocation-notice').text()).toBe(notice)
    expect(wrapper.find('input').attributes('aria-describedby')).toBe(wrapper.find('.storage-relocation-notice').attributes('id'))
    await wrapper.find('button').trigger('click')
    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(notice))
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('browse')).toBeUndefined()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('/synthetic/current-library')
    expect(await (wrapper.vm as any).prepareExit('after-refusal')).toEqual({ ok: true })
    wrapper.unmount()
  })

  it.each(['directory', 'file', 'screenshots', 'executable', 'image'] as const)('does not disable or show relocation restrictions for %s', (type) => {
    const wrapper = mountPicker(type)
    expect(wrapper.find('.storage-relocation-notice').exists()).toBe(false)
    expect(wrapper.find('button').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('provides the explanation in every supported locale', () => {
    for (const locale of [en, zhCN, zhTW, ja]) expect(locale.storageRelocationUnsupported.length).toBeGreaterThan(20)
  })
})
