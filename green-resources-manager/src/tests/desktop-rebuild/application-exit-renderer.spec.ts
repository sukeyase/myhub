import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ApplicationExitGuard from '../../components/app/ApplicationExitGuard.vue'
import { getPageExitOwners, type AppExitResponse, type AppExitRequest } from '../../composables/useApplicationExit'
import { useMediaGroups } from '../../composables/useMediaGroups'
import { createPendingWriteExitOwner } from '../../composables/createPendingWriteExitOwner'
import { useAppUsageTracking } from '../../composables/useAppUsageTracking'
vi.mock('../../locales', () => ({ default: { global: { t: (key: string) => key } } }))
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes }); return { promise, resolve } }
afterEach(() => vi.unstubAllGlobals())
function bridge(extra: Record<string, unknown> = {}) {
  let request!: (message: AppExitRequest) => void
  const respond = vi.fn(async (_response: AppExitResponse) => ({ ok: true }))
  const unsubscribe = vi.fn()
  const close = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('electronAPI', { ...extra, respondAppExit: respond, requestAppExit: close, onAppExitRequest: (handler: typeof request) => { request = handler; return unsubscribe } })
  return { send: (attemptId: string, phase: AppExitRequest['phase'] = 'prepare') => request({ attemptId, phase }), respond, close, unsubscribe }
}
describe('production exit guard with native boundary mocked', () => {
  it('waits actual group mutation and all page writes before accepting close', async () => {
    const mutation = deferred<{ ok: true }>()
    const native = bridge({ mediaGroupCreate: () => mutation.promise })
    let groups!: ReturnType<typeof useMediaGroups>
    const host = mount(defineComponent({ setup() { groups = useMediaGroups(); return () => null } }))
    const write = groups.createGroup('videos', [], 'Test')
    const page = createPendingWriteExitOwner()
    const pending = deferred<boolean>()
    page.track(pending.promise)
    const flush = vi.fn(async () => true)
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [groups.mediaGroupWriteExitOwner, page.owner], flush } })
    native.send('close-1')
    await flushPromises()
    expect(native.respond).not.toHaveBeenCalled()
    mutation.resolve({ ok: true }); await write; await flushPromises()
    expect(native.respond).not.toHaveBeenCalled()
    pending.resolve(true); await flushPromises()
    expect(native.respond).toHaveBeenCalledWith({ attemptId: 'close-1', phase: 'prepare', ok: true })
    expect(wrapper.text()).toContain('保存完成，正在退出…')
    expect(wrapper.findAll('button')).toHaveLength(0)
    wrapper.unmount(); host.unmount()
    expect(native.unsubscribe).toHaveBeenCalledOnce()
  })
  it('cancel releases every owner and ignores late completion after a fresh retry', async () => {
    const native = bridge()
    const first = deferred<{ ok: true }>()
    const owner = { prepareExit: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ ok: true }), abortExit: vi.fn(() => ({ ok: true })) }
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [owner], flush: async () => true } })
    native.send('old'); await flushPromises()
    await wrapper.get('button').trigger('click')
    expect(owner.abortExit).toHaveBeenCalledWith('old')
    native.send('new'); await flushPromises()
    first.resolve({ ok: true }); await flushPromises()
    expect(native.respond.mock.calls.map(call => call[0])).toEqual([
      { attemptId: 'old', phase: 'prepare', ok: false, code: 'EXIT_CANCELLED' },
      { attemptId: 'new', phase: 'prepare', ok: true },
    ])
    native.send('old', 'abort'); await flushPromises()
    expect(wrapper.text()).toContain('保存完成，正在退出…')
    wrapper.unmount()
  })
  it('false or rejected persistence keeps open with explicit retry and return actions', async () => {
    const native = bridge()
    const owner = { prepareExit: vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue({ ok: true }), abortExit: vi.fn() }
    const flush = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [owner], flush } })
    native.send('bad-owner'); await flushPromises()
    expect(wrapper.text()).toContain('暂时无法退出')
    expect(owner.abortExit).toHaveBeenCalledWith('bad-owner')
    await wrapper.get('button').trigger('click')
    expect(native.close).toHaveBeenCalledOnce()
    native.send('bad-flush'); await flushPromises()
    expect(wrapper.text()).toContain('返回应用')
    native.send('bad-flush', 'abort')
    await wrapper.findAll('button')[1].trigger('click')
    native.send('success'); await flushPromises()
    expect(native.respond).toHaveBeenLastCalledWith({ attemptId: 'success', phase: 'prepare', ok: true })
    wrapper.unmount()
  })
  it('native service abort releases prepared barriers without destructive commits', async () => {
    const native = bridge()
    const owner = { prepareExit: vi.fn(async () => ({ status: 'ready' })), abortExit: vi.fn(), commitExit: vi.fn() }
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [owner], flush: async () => true } })
    native.send('attempt'); await flushPromises()
    native.send('attempt', 'abort'); await flushPromises()
    expect(owner.abortExit).toHaveBeenCalledWith('attempt')
    expect(owner.commitExit).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('暂时无法退出')
    wrapper.unmount()
  })
  it('unknown save results and rejected IPC acknowledgements fail closed', async () => {
    const native = bridge()
    native.respond.mockResolvedValue({ ok: false })
    const owner = { prepareExit: vi.fn(async () => ({ ok: true })), abortExit: vi.fn() }
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [owner], flush: async () => true } })
    native.send('rejected'); await flushPromises()
    expect(wrapper.text()).toContain('EXIT_RESPONSE_REJECTED')
    expect(owner.abortExit).toHaveBeenCalledWith('rejected')
    wrapper.unmount()
  })
})
describe('exit persistence owners', () => {
  it('failed usage commit can retry without ending the tracker prematurely', async () => {
    const end = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const tracking = useAppUsageTracking({ saveManager: { startUsageTracking: async () => true, endUsageTracking: end }, logger: { log() {}, error() {} } })
    await tracking.start()
    expect(await tracking.prepareExit('first')).toEqual({ ok: true })
    expect(await tracking.commitExit('first')).toEqual({ ok: false, code: 'SAVE_FAILED' })
    expect(await tracking.prepareExit('second')).toEqual({ ok: true })
    expect(await tracking.commitExit('second')).toEqual({ ok: true })
    expect(end).toHaveBeenCalledTimes(2)
  })
  it('page collection rejects malformed owner lists and supports direct settings owner', () => {
    const owner = { prepareExit() {}, abortExit() {} }
    expect(getPageExitOwners(owner)).toEqual([owner])
    expect(getPageExitOwners({ getPageExitOwners: () => [owner] })).toEqual([owner])
    expect(() => getPageExitOwners({ getPageExitOwners: () => [null] })).toThrow('EXIT_OWNER_UNAVAILABLE')
  })
})

describe('page write retry preparation', () => {
  it('retains a failed page write and persists the current page on retry', async () => {
    const retry = vi.fn(async () => true)
    const page = createPendingWriteExitOwner(retry)
    const failed = page.track(Promise.reject(new Error('disk')))
    const first = page.owner.prepareExit('one')
    await failed.catch(() => undefined)
    expect(await first).toEqual({ ok: false, code: 'PAGE_SAVE_FAILED' })
    page.owner.abortExit('one')
    expect(await page.owner.prepareExit('two')).toEqual({ ok: true })
    expect(retry).toHaveBeenCalledOnce()
  })
  it('cancelled retry remains an accepted write that a fresh exit must await', async () => {
    const retried = deferred<boolean>()
    const page = createPendingWriteExitOwner(() => retried.promise)
    await page.track(Promise.reject(new Error('disk'))).catch(() => undefined)
    const old = page.owner.prepareExit('old')
    await flushPromises()
    page.owner.abortExit('old')
    let ready = false
    const next = Promise.resolve(page.owner.prepareExit('new')).then(result => { ready = true; return result })
    await flushPromises(); expect(ready).toBe(false)
    retried.resolve(true)
    expect(await old).toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
    expect(await next).toEqual({ ok: true })
  })
})

describe('explicit retry and import guidance', () => {
  it('denied retry does not silently dismiss the error', async () => {
    const native = bridge()
    native.close.mockResolvedValue({ ok: false })
    const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => { throw new Error('IMPORT_IN_PROGRESS') }, flush: async () => true } })
    native.send('import'); await flushPromises()
    expect(wrapper.text()).toContain('批量导入尚未结束')
    await wrapper.get('button').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('无法重新发起退出')
    expect(wrapper.text()).toContain('返回应用')
    wrapper.unmount()
  })
})
