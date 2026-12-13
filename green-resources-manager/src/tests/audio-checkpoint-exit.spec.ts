import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ApplicationExitGuard from '../components/app/ApplicationExitGuard.vue'
import type { AppExitRequest } from '../composables/useApplicationExit'

function fixture() {
  let send!: (message: AppExitRequest) => void
  const respond = vi.fn(async () => ({ ok: true }))
  const prepareExit = vi.fn().mockResolvedValue({ ok: true })
  const flush = vi.fn().mockResolvedValue(true)
  const flushAudio = vi.fn().mockResolvedValue(true)
  const owner = { prepareExit, abortExit: vi.fn() }
  let next: AppExitRequest = { attemptId: 'retry', phase: 'prepare' }
  const retry = vi.fn(async () => { send(next); return { ok: true } })
  vi.stubGlobal('electronAPI', {
    onAppExitRequest: (callback: typeof send) => { send = callback },
    respondAppExit: respond,
    requestAppExit: retry,
  })
  const wrapper = mount(ApplicationExitGuard, { props: { getOwners: () => [owner], flush, flushAudio } })
  return { wrapper, flush, flushAudio, respond, owner, send, retry, setRetry: (message: AppExitRequest) => { next = message } }
}

describe('audio exit checkpoint', () => {
  it.each([
    [false, 'EXIT_AUDIO_CHECKPOINT_TIMEOUT', '超时'],
    ['failed', 'EXIT_AUDIO_CHECKPOINT_FAILED', '失败'],
  ])('distinguishes %s and retries the checkpoint on ordinary retry', async (result, code, status) => {
    const f = fixture()
    try {
      f.flushAudio.mockResolvedValueOnce(result)
      f.send({ attemptId: 'initial', phase: 'prepare' })
      await flushPromises()
      expect(f.respond).toHaveBeenLastCalledWith({ attemptId: 'initial', phase: 'prepare', ok: false, code })
      expect(f.wrapper.get('[role="status"]').text()).toContain(status)
      await f.wrapper.get('button').trigger('click')
      await flushPromises()
      expect(f.flushAudio).toHaveBeenCalledTimes(2)
      expect(f.respond).toHaveBeenLastCalledWith({ attemptId: 'retry', phase: 'prepare', ok: true })
    } finally { f.wrapper.unmount(); vi.unstubAllGlobals() }
  })

  it.each(['quit', 'core failure', 'restore'] as const)('scopes consent to the audio checkpoint for %s', async scenario => {
    const f = fixture()
    try {
      f.flushAudio.mockResolvedValue('failed')
      f.send({ attemptId: 'initial', phase: 'prepare' })
      await flushPromises()
      if (scenario === 'core failure') f.flush.mockResolvedValueOnce(false)
      if (scenario === 'restore') f.setRetry({ attemptId: 'retry', phase: 'prepare', purpose: 'restore' })
      const proceed = f.wrapper.findAll('button').find(button => button.text().includes('可能丢失最新音频进度'))
      expect(proceed).toBeDefined()
      await proceed!.trigger('click')
      await flushPromises()
      expect(f.owner.prepareExit).toHaveBeenCalledTimes(2)
      expect(f.flush).toHaveBeenCalledTimes(2)
      expect(f.flushAudio).toHaveBeenCalledTimes(scenario === 'restore' ? 2 : 1)
      expect(f.respond).toHaveBeenLastCalledWith(expect.objectContaining({ attemptId: 'retry', ok: scenario === 'quit' }))
      expect(f.wrapper.findAll('button').every(button => !button.text().includes('可能丢失最新音频进度'))).toBe(true)
    } finally { f.wrapper.unmount(); vi.unstubAllGlobals() }
  })

  it('clears consent after a failed bridge request and the next ordinary attempt checks audio again', async () => {
    const f = fixture()
    try {
      f.retry.mockRejectedValueOnce(new Error('bridge unavailable'))
      f.flushAudio.mockResolvedValue('failed')
      f.send({ attemptId: 'first', phase: 'prepare' })
      await flushPromises()
      await f.wrapper.findAll('button')[1].trigger('click')
      await flushPromises()
      expect(f.wrapper.get('[role="status"]').text()).toContain('无法重新发起退出')
      f.send({ attemptId: 'manual', phase: 'prepare' })
      await flushPromises()
      expect(f.flushAudio).toHaveBeenCalledTimes(2)
      expect(f.respond).toHaveBeenLastCalledWith(expect.objectContaining({ attemptId: 'manual', ok: false }))
    } finally { f.wrapper.unmount(); vi.unstubAllGlobals() }
  })

  it('consumes consent once and runs audio on a new attempt after native abort and cancel', async () => {
    const f = fixture()
    try {
      f.flushAudio.mockResolvedValue('failed')
      f.send({ attemptId: 'first', phase: 'prepare' })
      await flushPromises()
      await f.wrapper.findAll('button')[1].trigger('click')
      await flushPromises()
      expect(f.respond).toHaveBeenLastCalledWith(expect.objectContaining({ attemptId: 'retry', ok: true }))
      f.send({ attemptId: 'retry', phase: 'abort', code: 'EXIT_SERVICE_FAILED' })
      await flushPromises()
      const buttons = f.wrapper.findAll('button')
      await buttons[buttons.length - 1].trigger('click')
      await flushPromises()
      expect(f.wrapper.find('[role="status"]').exists()).toBe(false)
      f.send({ attemptId: 'manual', phase: 'prepare' })
      await flushPromises()
      expect(f.flushAudio).toHaveBeenCalledTimes(2)
      expect(f.respond).toHaveBeenLastCalledWith(expect.objectContaining({ attemptId: 'manual', ok: false }))
    } finally { f.wrapper.unmount(); vi.unstubAllGlobals() }
  })

})
