import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ApplicationExitGuard from '../../components/app/ApplicationExitGuard.vue'
import { createPendingWriteExitOwner } from '../../composables/createPendingWriteExitOwner'
import type { AppExitRequest, AppExitResponse } from '../../composables/useApplicationExit'
const require = createRequire(import.meta.url)
const { createApplicationExitCoordinator } = require('../../../electron/services/application-exit')
afterEach(() => vi.unstubAllGlobals())

describe('real renderer guard and native coordinator round trip', () => {
  it('cancels pending writes, ignores stale completion, aborts on service failure, and retries explicit Quit', async () => {
    let receive!: (message: AppExitRequest) => void
    let closed = false
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => closed,
      send: (_channel: string, message: AppExitRequest) => receive(message),
    })
    const window = { isDestroyed: () => closed, webContents: contents }
    const stopServices = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true })
    const notifyFailure = vi.fn()
    let native: ReturnType<typeof createApplicationExitCoordinator>
    const quit = vi.fn(() => {
      const event = { preventDefault: vi.fn() }
      native.beforeQuit(event)
      if (!event.preventDefault.mock.calls.length) closed = true
    })
    native = createApplicationExitCoordinator({ getWindow: () => window, stopServices, quit, notifyFailure })
    const requestAppExit = vi.fn(async () => { native.retry(); return { ok: true } })
    vi.stubGlobal('electronAPI', {
      onAppExitRequest: (callback: typeof receive) => { receive = callback; return () => undefined },
      respondAppExit: async (response: AppExitResponse) => native.respond({ sender: contents }, response),
      requestAppExit,
      closeWindow: vi.fn(() => { throw new Error('Retry must not invoke tray-aware closeWindow') }),
    })
    let settleWrite!: (ok: boolean) => void
    const page = createPendingWriteExitOwner()
    const acceptedWrite = page.track(new Promise<boolean>(resolve => { settleWrite = resolve }))
    const commit = vi.fn()
    const pageOwner = { ...page.owner, commitExit: commit }
    const checkpoint = vi.fn(async () => true)
    const guard = mount(ApplicationExitGuard, { props: { getOwners: () => [pageOwner], flush: checkpoint } })
    try {
      quit()
      await flushPromises()
      expect(guard.text()).toContain('正在保存')
      expect(stopServices).not.toHaveBeenCalled()
      await guard.get('button').trigger('click')
      expect(closed).toBe(false)
      expect(guard.find('section').exists()).toBe(false)
      settleWrite(true)
      await acceptedWrite
      await flushPromises()
      expect(checkpoint).not.toHaveBeenCalled()
      expect(stopServices).not.toHaveBeenCalled()

      quit()
      await flushPromises()
      expect(checkpoint).toHaveBeenCalledOnce()
      expect(stopServices).toHaveBeenCalledOnce()
      expect(closed).toBe(false)
      expect(guard.text()).toContain('暂时无法退出')
      expect(guard.text()).toContain('API')
      expect(notifyFailure).toHaveBeenCalledWith('EXIT_SERVICE_FAILED')
      expect(commit).not.toHaveBeenCalled()

      await guard.get('button').trigger('click')
      await flushPromises()
      expect(requestAppExit).toHaveBeenCalledOnce()
      expect(stopServices).toHaveBeenCalledTimes(2)
      expect(checkpoint).toHaveBeenCalledTimes(2)
      expect(closed).toBe(true)
      expect(commit).not.toHaveBeenCalled()
    } finally { guard.unmount() }
  })
  it('renderer retry of a failed main-only close never becomes whole-app Quit', async () => {
    let receive!: (message: AppExitRequest) => void
    let closed = false
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => closed,
      send: (_channel: string, message: AppExitRequest) => receive(message),
    })
    let native: ReturnType<typeof createApplicationExitCoordinator>
    const window = {
      isDestroyed: () => closed,
      webContents: contents,
      close: vi.fn(() => {
        const event = { preventDefault: vi.fn() }
        native.beforeWindowClose(event)
        if (!event.preventDefault.mock.calls.length) closed = true
      }),
    }
    const quit = vi.fn()
    const stopServices = vi.fn()
    native = createApplicationExitCoordinator({ getWindow: () => window, stopServices, quit, notifyFailure: vi.fn() })
    vi.stubGlobal('electronAPI', {
      onAppExitRequest: (callback: typeof receive) => { receive = callback; return () => undefined },
      respondAppExit: async (response: AppExitResponse) => native.respond({ sender: contents }, response),
      requestAppExit: async () => { native.retry(); return { ok: true } },
    })
    const flush = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const guard = mount(ApplicationExitGuard, { props: { getOwners: () => [], flush } })
    try {
      window.close()
      await flushPromises()
      expect(closed).toBe(false)
      expect(guard.text()).toContain('暂时无法退出')
      await guard.get('button').trigger('click')
      await flushPromises()
      expect(closed).toBe(true)
      expect(window.close).toHaveBeenCalledTimes(2)
      expect(quit).not.toHaveBeenCalled()
      expect(stopServices).not.toHaveBeenCalled()
    } finally { guard.unmount() }
  })

})
