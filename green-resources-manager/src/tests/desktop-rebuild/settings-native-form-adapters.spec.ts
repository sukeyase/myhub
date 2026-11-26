import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import GameSettings from '../../components/settings/GameSettings.vue'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'
import notify from '../../utils/NotificationService'
import { onRendererEvent } from '../../services/rendererEventBus'

vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../utils/SaveManager', () => ({ default: { setDataDirectory: vi.fn() } }))

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('native setting form adapters', () => {
  it('enables backup with one consistent interval before parent props refresh', () => {
    const updates: unknown[] = []
    const published: Array<{ interval: number }> = []
    const unsubscribe = onRendererEvent('auto-backup-interval-changed', detail => published.push(detail))
    const owner = {
      settings: { autoBackupEnabled: false, autoBackupInterval: 0 },
      canAdmitGeneralSettingsIntent: () => true,
      updateSetting: (key: string, value: unknown) => updates.push({ key, value }),
      t: (key: string, args?: unknown) => args ? JSON.stringify(args) : key,
    }
    try {
      GeneralSettings.methods!.onAutoBackupEnabledChange.call(owner as never, true)
      expect(updates).toEqual([{ key: 'autoBackupEnabled', value: true }, { key: 'autoBackupInterval', value: 5 }])
      expect(published).toEqual([{ interval: 5 }])
      expect(notify.success).toHaveBeenCalledWith('settings.general.autoBackupEnabled', '{"interval":5}')
    } finally {
      unsubscribe()
    }
  })

  it('rejects malformed child picker paths before requesting a settings save', () => {
    const update = vi.fn()
    const emit = vi.fn()
    const owner = { isGameSettingsOwnerActive: () => true, updateSettingFromAcceptedChild: update, $emit: emit }
    expect(() => GameSettings.methods!.handleFlashPlayerBrowse.call(owner as never, { path: 17 } as never)).not.toThrow()
    GameSettings.methods!.handleScreenshotsBrowse.call(owner as never, { path: { fake: true } } as never)
    expect(update).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })

  it('keeps an admitted picker reply attached to its original type after props change', async () => {
    let resolve!: (value: string) => void
    vi.stubGlobal('electronAPI', { setScreenshotsDirectory: vi.fn(() => new Promise<string>(yes => { resolve = yes })) })
    const wrapper = mount(SettingFilePicker, { props: { title: 'path', modelValue: '', pickerType: 'screenshots' } })
    try {
      await wrapper.get('button').trigger('click')
      await wrapper.setProps({ pickerType: 'image' })
      resolve(' C:/literal path ')
      await flushPromises()
      expect(wrapper.emitted('update:modelValue')).toEqual([[' C:/literal path ']])
      expect(wrapper.emitted('browse')).toEqual([[{ type: 'screenshots', path: ' C:/literal path ' }]])
    } finally { wrapper.unmount() }
  })

  it('settles the deliberate storage refusal without publishing a selection or blocking exit', async () => {
    vi.stubGlobal('electronAPI', { setSaveDataDirectory: vi.fn(async () => ({ success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED' })) })
    vi.stubGlobal('alert', vi.fn())
    const wrapper = mount(SettingFilePicker, { props: { title: 'path', modelValue: 'existing', pickerType: 'saveData' }, global: { mocks: { $t: () => 'storage refusal' } } })
    try {
      await wrapper.get('button').trigger('click')
      const api = wrapper.vm as unknown as { prepareExit(id: string): Promise<unknown>; commitExit(id: string): Promise<unknown> }
      await expect(api.prepareExit('refusal')).resolves.toEqual({ ok: true })
      expect(wrapper.emitted('browse')).toBeUndefined()
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
      await expect(api.commitExit('refusal')).resolves.toEqual({ ok: true })
      expect(window.alert).toHaveBeenCalledWith('storage refusal')
    } finally { wrapper.unmount() }
  })

  it.each(['directory', 'file'] as const)('ignores an unmounted %s picker reply', async pickerType => {
    let resolve!: (value: unknown) => void
    const select = vi.fn(() => new Promise(yes => { resolve = yes }))
    vi.stubGlobal('electronAPI', { selectFolder: select, selectFile: select })
    const wrapper = mount(SettingFilePicker, { props: { title: 'path', modelValue: 'existing', pickerType } })
    await wrapper.get('button').trigger('click')
    wrapper.unmount()
    resolve(pickerType === 'directory' ? { success: true, path: 'late directory' } : 'late file')
    await flushPromises()
    expect(wrapper.emitted('browse')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
