import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArchiveSettings from '../../components/settings/ArchiveSettings.vue'
import notify from '../../utils/NotificationService'
import { createI18n } from 'vue-i18n'
import zhCN from '../../locales/zh-CN'
import SettingsView from '../../pages/SettingsView.vue'

function deferred<T = any>() {
  let resolve!: (value: T) => void
  let reject!: (error?: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const wrappers: any[] = []
function api() {
  return {
    readArchivePasswords: vi.fn().mockResolvedValue({ success: true, passwords: ['synthetic-A'], filePath: '/synthetic/passwords.txt' }),
    writeArchivePasswords: vi.fn().mockResolvedValue({ success: true }),
    openFolder: vi.fn().mockResolvedValue({ success: true }),
    openExternal: vi.fn().mockResolvedValue({ success: true }),
  }
}
function mountArchive(native = api()) {
  Object.defineProperty(window, 'electronAPI', { value: native, configurable: true, writable: true })
  vi.spyOn(notify, 'toast').mockImplementation(() => {})
  const wrapper = mount(ArchiveSettings, { props: { settings: {} }, global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })] } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, native }
}
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.restoreAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Archive settings draft lifecycle', () => {
  it('saves input without blur, preserving meaningful whitespace, before ready', async () => {
    const { wrapper, vm, native } = mountArchive()
    await flushPromises()
    await wrapper.get('input').setValue(' synthetic-B ')
    expect(vm.hasChanges).toBe(true)
    expect(await vm.prepareExit('exit')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith([' synthetic-B '])
    expect(vm.hasChanges).toBe(false)
    expect(await vm.commitExit('exit')).toEqual({ ok: true })
    wrapper.unmount()
    await flushPromises()
    expect(native.writeArchivePasswords).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(vi.mocked(notify.toast).mock.calls)).not.toContain('synthetic-B')
  })

  it('persists deleting the last row as an empty list', async () => {
    const { vm, native } = mountArchive()
    await flushPromises()
    vm.removePassword(0)
    expect(await vm.prepareExit('empty')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith([])
  })

  it('filters blank rows without changing nonblank password content', async () => {
    const { vm, native } = mountArchive()
    await flushPromises()
    vm.addPassword(); vm.editPassword(1, ' \t ')
    await vm.savePasswords()
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith(['synthetic-A'])
    expect(vm.passwords).toEqual(['synthetic-A'])
  })

  it('blocks initial edits and saves while hydration is pending, and exit drains without writing', async () => {
    const read = deferred()
    const native = api(); native.readArchivePasswords.mockReturnValueOnce(read.promise)
    const { vm, wrapper } = mountArchive(native)
    vm.addPassword(); vm.editPassword(0, 'synthetic-new'); vm.removePassword(0)
    expect(vm.hasChanges).toBe(false)
    expect(vm.passwords).toEqual([])
    expect(await vm.savePasswords()).toEqual({ ok: false, code: 'ARCHIVE_READ_NOT_READY' })
    expect(wrapper.find('.empty-passwords').exists()).toBe(false)
    expect(wrapper.text()).toContain('正在读取密码本')
    const preparing = vm.prepareExit('read')
    await flushPromises()
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
    read.resolve({ success: true, passwords: ['synthetic-old'], filePath: '/synthetic/passwords.txt' })
    expect(await preparing).toEqual({ ok: true })
    expect(vm.passwords).toEqual(['synthetic-old'])
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it('failed initial read keeps editing locked, allows clean exit, and supports visible retry', async () => {
    const native = api(); native.readArchivePasswords.mockRejectedValueOnce(new Error('synthetic'))
    const { vm, wrapper } = mountArchive(native)
    await flushPromises()
    expect(wrapper.find('.empty-passwords').exists()).toBe(false)
    expect(wrapper.text()).toContain('密码本尚未读取成功')
    vm.addPassword(); vm.editPassword(0, 'synthetic-new'); vm.removePassword(0)
    expect(await vm.savePasswords()).toEqual({ ok: false, code: 'ARCHIVE_READ_NOT_READY' })
    expect(vm.hasChanges).toBe(false)
    expect(await vm.prepareExit('failed-read')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
    vm.abortExit('failed-read')
    await wrapper.get('.btn-retry').trigger('click'); await flushPromises()
    expect(vm.hasLoaded).toBe(true)
    expect(vm.passwords).toEqual(['synthetic-A'])
    vm.addPassword(); vm.editPassword(1, 'synthetic-new')
    expect(await vm.prepareExit('retried-read')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith(['synthetic-A', 'synthetic-new'])
  })

  it('does not save an untouched empty editor before initial hydration', async () => {
    const native = api(); const read = deferred(); native.readArchivePasswords.mockReturnValueOnce(read.promise)
    const { vm, wrapper } = mountArchive(native)
    expect(await vm.savePasswords()).toEqual({ ok: false, code: 'ARCHIVE_READ_NOT_READY' })
    expect(wrapper.get('.btn-save').attributes()).toHaveProperty('disabled')
    read.resolve({ success: true, passwords: ['synthetic-loaded'] })
    await flushPromises()
    expect(vm.passwords).toEqual(['synthetic-loaded'])
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
    await vm.savePasswords()
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith(['synthetic-loaded'])
  })

  it('a reload accepted with a dirty draft cannot erase it', async () => {
    const { vm, native } = mountArchive(); await flushPromises()
    vm.editPassword(0, 'synthetic-local')
    native.readArchivePasswords.mockResolvedValueOnce({ success: true, passwords: ['synthetic-disk'] })
    await vm.loadPasswords()
    expect(vm.passwords).toEqual(['synthetic-local'])
    expect(vm.hasChanges).toBe(true)
  })

  it('does not write an inferred empty list after initial read failure', async () => {
    const native = api(); native.readArchivePasswords.mockRejectedValueOnce(new Error('synthetic'))
    const { vm } = mountArchive(native)
    await flushPromises()
    expect(await vm.prepareExit('read-failed')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it('serializes saves and preserves newer edits after an old completion', async () => {
    const { vm, native } = mountArchive()
    await flushPromises()
    const first = deferred(); native.writeArchivePasswords.mockReturnValueOnce(first.promise)
    vm.editPassword(0, 'synthetic-B')
    const saved = vm.savePasswords()
    await flushPromises()
    vm.editPassword(0, 'synthetic-C')
    const preparing = vm.prepareExit('latest')
    await flushPromises()
    expect(native.writeArchivePasswords).toHaveBeenCalledTimes(1)
    first.resolve({ success: true })
    await saved
    expect(vm.passwords).toEqual(['synthetic-C'])
    expect(vm.hasChanges).toBe(true)
    expect(await preparing).toEqual({ ok: true })
    expect(native.writeArchivePasswords.mock.calls).toEqual([[['synthetic-B']], [['synthetic-C']]])
  })

  it('coalesces repeated saves only after real acknowledgement', async () => {
    const { vm, native } = mountArchive()
    await flushPromises()
    const first = deferred(); native.writeArchivePasswords.mockReturnValueOnce(first.promise)
    vm.editPassword(0, 'synthetic-B')
    const saved = vm.savePasswords(); const duplicate = vm.savePasswords()
    let settled = false; void duplicate.then(() => { settled = true })
    await flushPromises(); expect(settled).toBe(false)
    first.resolve({ success: true })
    await Promise.all([saved, duplicate])
    expect(native.writeArchivePasswords).toHaveBeenCalledTimes(1)
  })

  it.each(['reject', 'throw', 'false', 'malformed', 'missing'])('retains draft on %s write failure and retries after abort', async kind => {
    const { vm, native } = mountArchive()
    await flushPromises()
    vm.editPassword(0, 'synthetic-retry')
    if (kind === 'reject') native.writeArchivePasswords.mockRejectedValueOnce(new Error('synthetic-secret-error'))
    if (kind === 'throw') native.writeArchivePasswords.mockImplementationOnce(() => { throw new Error('synthetic-secret-error') })
    if (kind === 'false') native.writeArchivePasswords.mockResolvedValueOnce({ success: false, error: 'synthetic-secret-error' })
    if (kind === 'malformed') native.writeArchivePasswords.mockResolvedValueOnce(undefined)
    if (kind === 'missing') (native as any).writeArchivePasswords = undefined
    expect((await vm.prepareExit('failed')).ok).toBe(false)
    expect(vm.passwords).toEqual(['synthetic-retry']); expect(vm.hasChanges).toBe(true)
    expect((await vm.commitExit('failed')).ok).toBe(false)
    expect(vm.abortExit('failed')).toEqual({ ok: true })
    if (kind === 'missing') native.writeArchivePasswords = vi.fn().mockResolvedValue({ success: true })
    expect(await vm.prepareExit('retry')).toEqual({ ok: true })
    expect(vm.hasChanges).toBe(false)
    expect(JSON.stringify(vi.mocked(notify.toast).mock.calls)).not.toContain('synthetic-secret-error')
  })

  it('allows a clean owner with no optional native API to exit', async () => {
    const { vm } = mountArchive({} as any)
    await flushPromises()
    expect(await vm.prepareExit('clean')).toEqual({ ok: true })
  })

  it('drains full accepted read/open chain and guards all new ingress', async () => {
    const { vm, wrapper, native } = mountArchive()
    await flushPromises()
    vm.passwordFilePath = ''
    const read = deferred(); const opened = deferred()
    native.readArchivePasswords.mockReturnValueOnce(read.promise)
    native.openExternal.mockReturnValueOnce(opened.promise)
    const opening = vm.openPasswordFile()
    const preparation = vm.prepareExit('open')
    let done = false; void preparation.then(() => { done = true })
    vm.addPassword(); vm.removePassword(0); vm.editPassword(0, 'synthetic-blocked')
    await vm.savePasswords(); await vm.loadPasswords(); await vm.openPasswordFolder()
    await wrapper.get('input').setValue('synthetic-blocked')
    expect(vm.passwords).toEqual(['synthetic-A'])
    await flushPromises()
    expect(wrapper.get('fieldset').element.disabled).toBe(true)
    expect(done).toBe(false)
    read.resolve({ success: true, filePath: '/synthetic/passwords.txt' })
    await flushPromises(); expect(done).toBe(false)
    expect(native.openExternal).toHaveBeenCalledExactlyOnceWith('/synthetic/passwords.txt')
    opened.resolve({ success: true }); await opening
    expect(await preparation).toEqual({ ok: true })
    expect(native.openFolder).not.toHaveBeenCalled()
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it('aborts a pending read promptly without launching a retired final save', async () => {
    const native = api(); const read = deferred()
    const { vm } = mountArchive(native); await flushPromises()
    vm.editPassword(0, 'synthetic-new')
    native.readArchivePasswords.mockReturnValueOnce(read.promise)
    void vm.loadPasswords()
    const first = vm.prepareExit('first')
    expect(vm.abortExit('first')).toEqual({ ok: true })
    expect(await first).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    read.resolve({ success: true, passwords: ['synthetic-old'] })
    await flushPromises()
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
    expect(await vm.prepareExit('retry')).toEqual({ ok: true })
  })

  it('fails preparation on an accepted save failure, then retries the retained latest draft', async () => {
    const { vm, native } = mountArchive(); await flushPromises()
    const write = deferred(); native.writeArchivePasswords.mockReturnValueOnce(write.promise)
    vm.editPassword(0, 'synthetic-failed')
    const manual = vm.savePasswords()
    const preparation = vm.prepareExit('accepted-failure')
    write.resolve({ success: false })
    expect((await manual).ok).toBe(false)
    expect(await preparation).toEqual({ ok: false, code: 'ARCHIVE_WRITE_FAILED' })
    expect(vm.hasChanges).toBe(true)
    vm.abortExit('accepted-failure')
    expect(await vm.prepareExit('retry-accepted')).toEqual({ ok: true })
    expect(native.writeArchivePasswords).toHaveBeenCalledTimes(2)
  })

  it('does not let an optional open failure poison a clean exit', async () => {
    const { vm, native } = mountArchive(); await flushPromises()
    native.openExternal.mockRejectedValueOnce(new Error('synthetic-open'))
    const open = vm.openPasswordFile()
    const preparation = vm.prepareExit('open-failed')
    expect((await open).ok).toBe(false)
    expect(await preparation).toEqual({ ok: true })
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it('keeps an aborted dispatched write ordered ahead of newer retry', async () => {
    const { vm, native } = mountArchive(); await flushPromises()
    const write = deferred(); native.writeArchivePasswords.mockReturnValueOnce(write.promise)
    vm.editPassword(0, 'synthetic-B')
    const first = vm.prepareExit('first'); await flushPromises()
    vm.abortExit('first'); expect((await first).ok).toBe(false)
    vm.editPassword(0, 'synthetic-C')
    const retry = vm.prepareExit('retry'); await flushPromises()
    expect(native.writeArchivePasswords).toHaveBeenCalledTimes(1)
    write.resolve({ success: true }); expect(await retry).toEqual({ ok: true })
    expect(native.writeArchivePasswords.mock.calls).toEqual([[['synthetic-B']], [['synthetic-C']]])
    expect(vm.passwords).toEqual(['synthetic-C'])
  })

  it('ordinary unmount flushes empty draft before a remounted read', async () => {
    const { vm, wrapper, native } = mountArchive(); await flushPromises()
    const write = deferred(); native.writeArchivePasswords.mockReturnValueOnce(write.promise)
    vm.removePassword(0); wrapper.unmount()
    const second = mountArchive(native)
    await flushPromises()
    expect(native.writeArchivePasswords).toHaveBeenCalledExactlyOnceWith([])
    expect(native.readArchivePasswords).toHaveBeenCalledTimes(1)
    native.readArchivePasswords.mockResolvedValueOnce({ success: true, passwords: [] })
    write.resolve({ success: true }); await flushPromises()
    expect(native.readArchivePasswords).toHaveBeenCalledTimes(2)
    expect(second.vm.passwords).toEqual([])
  })

  it('ordinary unmount retains newer draft after an accepted earlier save', async () => {
    const { vm, wrapper, native } = mountArchive(); await flushPromises()
    const write = deferred(); native.writeArchivePasswords.mockReturnValueOnce(write.promise)
    vm.editPassword(0, 'synthetic-B'); void vm.savePasswords(); await flushPromises()
    vm.editPassword(0, 'synthetic-C'); wrapper.unmount()
    const feedbackCount = vi.mocked(notify.toast).mock.calls.length
    write.resolve({ success: true }); await flushPromises()
    expect(native.writeArchivePasswords.mock.calls).toEqual([[['synthetic-B']], [['synthetic-C']]])
    expect(notify.toast).toHaveBeenCalledTimes(feedbackCount)
  })

  it('unmount promptly ends preparation and suppresses late feedback', async () => {
    const native = api(); const read = deferred(); native.readArchivePasswords.mockReturnValueOnce(read.promise)
    const { vm, wrapper } = mountArchive(native)
    const preparing = vm.prepareExit('pending'); wrapper.unmount()
    expect(await preparing).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    read.reject(new Error('synthetic')); await flushPromises()
    expect(notify.toast).not.toHaveBeenCalled()
  })

  it('implements invalid, busy, stale, unprepared and ended attempt semantics', async () => {
    const { vm, wrapper } = mountArchive(); await flushPromises()
    for (const id of ['', ' ', ' padded', 'x'.repeat(129)]) {
      expect(await vm.prepareExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await vm.commitExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(vm.abortExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    }
    expect(await vm.commitExit('new')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    const preparation = vm.prepareExit('first')
    expect(vm.prepareExit('first')).toBe(preparation)
    expect(await vm.commitExit('first')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    expect(await vm.prepareExit('other')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(vm.abortExit('other')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(await preparation).toEqual({ ok: true })
    expect(vm.abortExit('first')).toEqual({ ok: true })
    expect(await vm.prepareExit('first')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await vm.prepareExit('second'); expect(await vm.commitExit('second')).toEqual({ ok: true })
    expect(await vm.commitExit('second')).toEqual({ ok: true })
    expect(await vm.prepareExit('third')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(vm.abortExit('second')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    wrapper.unmount()
    expect(await vm.commitExit('second')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })

  it('resolves only the actual Archive owner, preserving missing-ref failure', async () => {
    const { vm } = mountArchive(); await flushPromises()
    const resolve = (SettingsView as any).methods.resolveSettingsExitOwner
    expect(resolve.call({ currentCategory: 'archive', $refs: { archiveSettingsRef: vm } })).toBe(vm)
    expect(resolve.call({ currentCategory: 'archive', $refs: {} })).toBeNull()
    expect(resolve.call({ currentCategory: 'archive', $refs: { archiveSettingsRef: {} } })).toBeNull()
    expect(resolve.call({ currentCategory: 'unknown', $refs: { archiveSettingsRef: vm } })).toBeNull()
  })
})
