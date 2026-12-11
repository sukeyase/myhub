import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import SettingsView from '../../pages/SettingsView.vue'
import ArchiveSettings from '../../components/settings/ArchiveSettings.vue'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import i18n from '../../locales'
import appearanceManager from '../../composables/useAppearance'

const wrappers: any[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
function deferred<T>() {
  let resolve!: (result: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
async function fixture() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })))
  appearanceManager.__resetForTest()
  const native = {
    readArchivePasswords: vi.fn().mockResolvedValue({ success: true, passwords: ['synthetic-parent-A'] }),
    writeArchivePasswords: vi.fn().mockResolvedValue({ success: true }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: native })
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ theme: 'auto', recommendations: { enabled: false } } as any)
  vi.spyOn(saveManager, 'loadSettingsResult').mockResolvedValue({
    ok: true,
    source: 'stored',
    settings: { theme: 'auto', recommendations: { enabled: false } },
  } as any)
  const save = vi.spyOn(saveManager, 'saveSettingsDiff').mockResolvedValue(true)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(notify, 'toast').mockImplementation(() => {})
  vi.spyOn(notify, 'autoSaveSettings').mockImplementation(() => {})
  // Only layout is stubbed. Parent lifecycle, child rendering/ref and Archive are real.
  const wrapper = mount(SettingsView, {
    global: { plugins: [i18n], stubs: {
      AdaptiveWorkspaceShell: { template: '<div><slot name="header"/><slot name="left"/><slot name="main"/></div>' },
      AppPageHeader: true, AppIcon: true,
    } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  expect(wrapper.findComponent(ArchiveSettings).exists()).toBe(false)
  expect(native.readArchivePasswords).not.toHaveBeenCalled()
  await wrapper.get('[data-category="archive"]').trigger('click')
  await flushPromises()
  expect(native.readArchivePasswords).toHaveBeenCalledTimes(1)
  save.mockClear()
  const vm = wrapper.vm as any
  const archive = wrapper.getComponent(ArchiveSettings)
  expect(vm.resolveSettingsExitOwner().prepareExit).toBe((archive.vm as any).prepareExit)
  return { wrapper, vm, archive, native, save }
}
afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  await flushPromises()
  appearanceManager.__resetForTest()
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('SettingsView real Archive exit handoff', () => {
  it('waits for final password acknowledgement before parent snapshot and does not leak rows', async () => {
    const f = await fixture()
    const write = deferred<any>(); f.native.writeArchivePasswords.mockReturnValueOnce(write.promise)
    await f.archive.get('input').setValue('synthetic-parent-B')
    const preparing = f.vm.prepareExit('archive-parent')
    await flushPromises()
    expect(f.native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith(['synthetic-parent-B'])
    expect(f.save).not.toHaveBeenCalled()
    expect((await f.vm.commitExit('archive-parent')).ok).toBe(false)
    write.resolve({ success: true })
    expect(await preparing).toEqual({ ok: true })
    expect(f.save).not.toHaveBeenCalled()
    expect(f.wrapper.emitted('settings-saved')).toHaveLength(1)
    expect(await f.vm.commitExit('archive-parent')).toEqual({ ok: true })
    f.wrapper.unmount(); await flushPromises()
    expect(f.native.writeArchivePasswords).toHaveBeenCalledTimes(1)
  })

  it('blocks parent persistence on child failure then permits abort and fresh retry', async () => {
    const f = await fixture()
    await f.archive.get('input').setValue('synthetic-parent-retry')
    f.native.writeArchivePasswords.mockResolvedValueOnce({ success: false })
    expect(await f.vm.prepareExit('failed-child')).toEqual({ ok: false, code: 'ARCHIVE_WRITE_FAILED' })
    expect(f.save).not.toHaveBeenCalled()
    expect(f.wrapper.emitted('settings-saved')).toBeUndefined()
    expect(f.vm.abortExit('failed-child')).toEqual({ ok: true })
    expect((f.archive.vm as any).exitLocked).toBe(false)
    expect(await f.vm.prepareExit('retry-child')).toEqual({ ok: true })
    expect(f.native.writeArchivePasswords).toHaveBeenCalledTimes(2)
    expect(f.save).not.toHaveBeenCalled()
  })

  it('parent final-write failure preserves child draft and abort restores editing without duplicate password save', async () => {
    const f = await fixture()
    await f.archive.get('input').setValue('synthetic-parent-retain')
    f.vm.handleSettingUpdate({ key: 'customAppTitle', value: 'Synthetic parent edit' })
    if (f.vm.autoSaveTimer) clearTimeout(f.vm.autoSaveTimer)
    f.vm.autoSaveTimer = null
    f.save.mockResolvedValueOnce(false)
    expect(await f.vm.prepareExit('failed-parent')).toEqual({ ok: false, code: 'EXIT_SAVE_FAILED' })
    expect(f.vm.abortExit('failed-parent')).toEqual({ ok: true })
    expect((f.archive.vm as any).passwords).toEqual(['synthetic-parent-retain'])
    expect((f.archive.vm as any).exitLocked).toBe(false)
    expect(await f.vm.prepareExit('retry-parent')).toEqual({ ok: true })
    expect(f.native.writeArchivePasswords).toHaveBeenCalledTimes(1)
    expect(f.save).toHaveBeenCalledTimes(2)
    const submittedParentSnapshots = f.save.mock.calls.map(([snapshot]) => snapshot)
    expect(submittedParentSnapshots).toHaveLength(2)
    for (const snapshot of submittedParentSnapshots) {
      expect(snapshot.customAppTitle).toBe('Synthetic parent edit')
      expect(JSON.stringify(snapshot)).not.toContain('synthetic-parent-retain')
    }
  })

  it('ordinary category navigation flushes an unblurred empty draft', async () => {
    const f = await fixture()
    await f.archive.get('.btn-remove').trigger('click')
    await f.wrapper.get('[data-category="audios"]').trigger('click')
    await flushPromises()
    expect(f.wrapper.findComponent(ArchiveSettings).exists()).toBe(false)
    expect(f.native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith([])
  })
})
