import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ApplicationExitGuard from '../../components/app/ApplicationExitGuard.vue'
import type { AppExitRequest } from '../../composables/useApplicationExit'
const wrappers: ReturnType<typeof mount>[] = []
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); vi.unstubAllGlobals() })
function fixture(cancelAppExit?: () => Promise<{ ok: boolean; code?: string }>) {
  let send!: (message: AppExitRequest) => void
  const requestAppExit = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('electronAPI', { cancelAppExit, requestAppExit, respondAppExit: async () => ({ ok: true }), onAppExitRequest: (callback: typeof send) => { send = callback; return () => undefined } })
  const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [{ prepareExit: () => ({ ok: false, code: 'SAVE_FAILED' }), abortExit: () => ({ ok: true }) }], flush: async () => true } })
  wrappers.push(wrapper)
  send({ attemptId: 'restore-attempt', phase: 'prepare', purpose: 'restore' })
  return { wrapper, requestAppExit }
}
describe('restore cancellation acknowledgment', () => {
  it('keeps the guard visible and deduplicates clicks until main confirms cancellation', async () => {
    let resolve!: (value: { ok: boolean }) => void
    const cancel = vi.fn(() => new Promise<{ ok: boolean }>(done => { resolve = done }))
    const f = fixture(cancel)
    await flushPromises()
    const buttons = f.wrapper.findAll('button')
    await buttons[buttons.length - 1].trigger('click')
    expect(f.wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    expect(f.wrapper.findAll('button').every(button => (button.element as HTMLButtonElement).disabled)).toBe(true)
    await f.wrapper.get('.application-exit-backdrop').trigger('keydown', { key: 'Escape' })
    expect(cancel).toHaveBeenCalledOnce()
    resolve({ ok: true })
    await flushPromises()
    expect(f.wrapper.find('[role="alertdialog"]').exists()).toBe(false)
  })
  it('does not dismiss recovery-required refusal or a missing cancellation bridge', async () => {
    const f = fixture(async () => ({ ok: false, code: 'EXIT_RESTORE_RECOVERY_REQUIRED' }))
    await flushPromises()
    await f.wrapper.findAll('button')[1].trigger('click')
    await flushPromises()
    expect(f.wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    expect(f.wrapper.findAll('button')).toHaveLength(0)
    const missing = fixture()
    await flushPromises()
    await missing.wrapper.findAll('button')[1].trigger('click')
    await flushPromises()
    expect(missing.wrapper.find('[role="alertdialog"]').exists()).toBe(true)
  })
})
