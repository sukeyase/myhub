import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createApplicationExitCoordinator } = require('../../electron/services/application-exit')

function fixture() {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: vi.fn(() => false), send: vi.fn() })
  const window = { isDestroyed: () => false, webContents: contents, close: vi.fn() }
  const getWindow = vi.fn(() => window as typeof window | null)
  const stopServices = vi.fn(async () => ({ ok: true }))
  const quit = vi.fn()
  const notifyFailure = vi.fn()
  const onExitAborted = vi.fn()
  const coordinator = createApplicationExitCoordinator({ getWindow, stopServices, quit, notifyFailure, onExitAborted, timeoutMs: 100 })
  const start = () => {
    const event = { preventDefault: vi.fn() }
    coordinator.beforeQuit(event)
    return event
  }
  const id = () => {
    const requests = contents.send.mock.calls.filter(call => call[1].phase === 'prepare')
    return requests[requests.length - 1][1].attemptId
  }
  const reply = (ok = true, extra = {}) => coordinator.respond({ sender: contents }, { attemptId: id(), phase: 'prepare', ok, ...extra })
  return { coordinator, window, getWindow, contents, stopServices, quit, notifyFailure, onExitAborted, start, id, reply }
}

afterEach(() => vi.useRealTimers())

describe('native application exit barrier', () => {
  it('coalesces close requests, stops services only after prepare, and quits exactly once', async () => {
    const f = fixture()
    expect(f.start().preventDefault).toHaveBeenCalledOnce()
    f.start()
    expect(f.contents.send).toHaveBeenCalledOnce()
    expect(f.stopServices).not.toHaveBeenCalled()
    expect(f.reply()).toEqual({ ok: true })
    expect(f.reply()).toMatchObject({ ok: false })
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenCalledOnce()
    expect(f.quit).toHaveBeenCalledOnce()
    expect(f.start().preventDefault).not.toHaveBeenCalled()
    expect(f.start().preventDefault).not.toHaveBeenCalled()
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it('cancel aborts without stopping, retry has a new ID and stale or foreign replies cannot close', async () => {
    const f = fixture()
    f.start()
    const oldId = f.id()
    f.reply(false, { code: 'EXIT_CANCELLED' })
    expect(f.notifyFailure).not.toHaveBeenCalled()
    expect(f.contents.send).toHaveBeenLastCalledWith('app-exit-request', { attemptId: oldId, phase: 'abort', code: 'EXIT_CANCELLED' })
    f.start()
    expect(f.id()).not.toBe(oldId)
    expect(f.reply(true, { attemptId: oldId }).ok).toBe(false)
    expect(f.coordinator.respond({ sender: {} }, { attemptId: f.id(), phase: 'prepare', ok: true }).ok).toBe(false)
    expect(f.stopServices).not.toHaveBeenCalled()
    f.reply()
    await Promise.resolve()
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it('renderer failure keeps data open and allows another attempt', async () => {
    const f = fixture()
    f.start()
    f.reply(false, { code: 'SAVE_FAILED' })
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_PREPARE_FAILED')
    expect(f.quit).not.toHaveBeenCalled()
    expect(f.stopServices).not.toHaveBeenCalled()
    f.start()
    f.reply()
    await Promise.resolve()
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it.each(['destroyed', 'render-process-gone'])('a %s renderer cannot release native close', (event) => {
    const f = fixture()
    f.start()
    f.contents.emit(event)
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_RENDERER_UNAVAILABLE')
    expect(f.reply().ok).toBe(false)
    expect(f.stopServices).not.toHaveBeenCalled()
    expect(f.quit).not.toHaveBeenCalled()
  })

  it('times out without discarding, ignores a late acknowledgement, and permits retry', async () => {
    vi.useFakeTimers()
    const f = fixture()
    f.start()
    const oldId = f.id()
    vi.advanceTimersByTime(100)
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_TIMEOUT')
    expect(f.reply().ok).toBe(false)
    expect(f.stopServices).not.toHaveBeenCalled()
    f.start()
    expect(f.id()).not.toBe(oldId)
    f.reply()
    await Promise.resolve()
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it('service failure aborts renderer barriers and preserves a retry path', async () => {
    const f = fixture()
    f.stopServices.mockResolvedValueOnce({ ok: false })
    f.start()
    const failedAttemptId = f.id()
    f.reply()
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenNthCalledWith(1, { attemptId: failedAttemptId, kind: 'quit' })
    expect(f.quit).not.toHaveBeenCalled()
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_SERVICE_FAILED')
    expect(f.contents.send.mock.calls[f.contents.send.mock.calls.length - 1][1].phase).toBe('abort')
    f.start()
    const retryAttemptId = f.id()
    f.reply()
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenNthCalledWith(2, { attemptId: retryAttemptId, kind: 'quit' })
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it('a late service completion after timeout never quits behind the user', async () => {
    vi.useFakeTimers()
    const f = fixture()
    let resolve!: (value: { ok: boolean }) => void
    f.stopServices.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    f.start()
    f.reply()
    vi.advanceTimersByTime(100)
    resolve({ ok: true })
    await Promise.resolve()
    expect(f.quit).not.toHaveBeenCalled()
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_SERVICE_TIMEOUT')
  })
  it('main-only close retry retains its scope and ignores late or concurrent quit attempts', async () => {
    const f = fixture()
    const event = { preventDefault: vi.fn() }
    f.coordinator.beforeWindowClose(event)
    const oldId = f.id()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    f.reply(false, { code: 'SAVE_FAILED' })
    f.coordinator.retry()
    expect(f.id()).not.toBe(oldId)
    f.start()
    expect(f.reply(true, { attemptId: oldId }).ok).toBe(false)
    f.window.close.mockImplementation(() => {
      expect(f.coordinator.isWindowClosePermitted(f.window)).toBe(true)
      expect(f.coordinator.isWindowClosePermitted({})).toBe(false)
    })
    f.reply()
    await Promise.resolve()
    expect(f.window.close).toHaveBeenCalledOnce()
    expect(f.stopServices).not.toHaveBeenCalled()
    expect(f.quit).not.toHaveBeenCalled()
    expect(f.coordinator.isWindowClosePermitted(f.window)).toBe(false)
  })
  it('after the last window closes, ordinary app quit stops services exactly once', async () => {
    const f = fixture()
    f.coordinator.beforeWindowClose({ preventDefault: vi.fn() })
    f.reply()
    await Promise.resolve()
    expect(f.window.close).toHaveBeenCalledOnce()
    f.getWindow.mockReturnValue(null)
    f.start()
    f.start()
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenCalledOnce()
    expect(f.quit).toHaveBeenCalledOnce()
  })

  it('passes only the approved restore busy code through without draining commit or losing the retry', async () => {
    const f = fixture()
    const commit = vi.fn(() => vi.fn())
    const busyResult = { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
    f.stopServices
      .mockResolvedValueOnce(busyResult)
      .mockResolvedValueOnce({ ok: true })

    expect(f.coordinator.requestRestore({ commit })).toEqual({ ok: true })
    const busyAttemptId = f.id()
    expect(f.reply()).toEqual({ ok: true })
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenNthCalledWith(1, { attemptId: busyAttemptId, kind: 'restore' })
    expect(f.notifyFailure).toHaveBeenCalledWith('EXIT_GAME_SESSION_BUSY')
    expect(f.onExitAborted).toHaveBeenCalledWith(busyAttemptId, 'EXIT_GAME_SESSION_BUSY', 'restore')
    expect(commit).not.toHaveBeenCalled()
    expect(f.quit).not.toHaveBeenCalled()

    f.coordinator.retry()
    const retryAttemptId = f.id()
    expect(retryAttemptId).not.toBe(busyAttemptId)
    f.reply()
    await Promise.resolve()
    expect(f.stopServices).toHaveBeenNthCalledWith(2, { attemptId: retryAttemptId, kind: 'restore' })
    expect(commit).toHaveBeenCalledOnce()
    expect(f.quit).toHaveBeenCalledOnce()
  })

})
