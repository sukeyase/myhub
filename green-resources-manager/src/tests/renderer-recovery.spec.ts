import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createApplicationExitCoordinator } = require('../../electron/services/application-exit')

it('routes an already-crashed, undestroyed window through native confirmation and service shutdown', async () => {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, isCrashed: () => true, send: vi.fn() })
  const window = { isDestroyed: () => false, webContents: contents, destroy: vi.fn() }
  const stopServices = vi.fn(async () => ({ ok: true }))
  const quit = vi.fn()
  const promptUnavailable = vi.fn()
  const coordinator = createApplicationExitCoordinator({
    getWindow: () => window, stopServices, quit, promptUnavailable, notifyFailure: vi.fn(),
  })

  coordinator.beforeQuit({ preventDefault: vi.fn() })
  expect(contents.send).not.toHaveBeenCalled()
  expect(stopServices).not.toHaveBeenCalled()
  expect(promptUnavailable).toHaveBeenCalledWith(window, 'quit')
  coordinator.discardUnavailable(window, 'quit')
  await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce())
  expect(window.destroy).toHaveBeenCalledBefore(quit)
  expect(stopServices).toHaveBeenCalledBefore(window.destroy)
})

const { installRendererRecovery } = require('../../electron/window/renderer-recovery')

type RecoveryPromptOptions = {
  buttons: string[]
  defaultId: number
  cancelId: number
  signal: AbortSignal
}

function windowFixture(retryStartup = false) {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, isCrashed: vi.fn(() => false) })
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, isVisible: () => true, webContents: contents })
  const prompts: Array<{ options: RecoveryPromptOptions, choose: (response: number) => void }> = []
  const dialog = {
    showMessageBox: vi.fn((_window: unknown, options: RecoveryPromptOptions) => new Promise(resolve => {
      prompts.push({ options, choose: response => resolve({ response }) })
    })),
  }
  const load = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const onDiscard = vi.fn()
  const onUnavailable = vi.fn()
  const recovery = installRendererRecovery({ window, dialog, label: '主窗口', load, onDiscard, onUnavailable, retryStartup, requireHandshake: true })
  const choose = async (response: number) => {
    prompts[prompts.length - 1]?.choose(response)
    await Promise.resolve()
  }
  return { contents, window, prompts, load, onDiscard, onUnavailable, recovery, choose }
}

it('blocks prepare during startup and after crash until the new document finishes and subscribes', async () => {
  const f = windowFixture()
  await f.recovery.open()
  f.contents.emit('did-finish-load')
  expect(f.recovery.isUnavailable()).toBe(true)
  f.recovery.markSubscribed()
  expect(f.recovery.isUnavailable()).toBe(false)

  f.contents.emit('render-process-gone', {}, { reason: 'crashed' })
  f.contents.emit('render-process-gone', {}, { reason: 'crashed' })
  expect(f.prompts).toHaveLength(1)
  expect(f.load).toHaveBeenCalledOnce()
  expect(f.prompts[0].options).toMatchObject({ buttons: ['重新加载', '保持打开', '退出应用'], defaultId: 1, cancelId: 1 })
  await f.choose(0)
  expect(f.load).toHaveBeenCalledTimes(2)
  expect(f.recovery.isUnavailable()).toBe(true)
  f.recovery.ask('quit')
  expect(f.prompts[f.prompts.length - 1]?.options.buttons).toEqual(['保持打开', '退出应用'])

  f.recovery.markSubscribed()
  f.contents.emit('did-finish-load')
  expect(f.recovery.isUnavailable()).toBe(false)
  expect(f.prompts[f.prompts.length - 1]?.options.signal.aborted).toBe(true)
  await f.choose(1)
  expect(f.onDiscard).not.toHaveBeenCalled()
  f.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  expect(f.recovery.isUnavailable()).toBe(false)
  f.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(f.recovery.isUnavailable()).toBe(true)
})

it('ignores subframe and aborted loads, retries one pre-document failure, and asks after the next failure', async () => {
  vi.useFakeTimers()
  try {
    const f = windowFixture(true)
    await f.recovery.open()
    f.contents.emit('did-fail-load', {}, -105, '', '', false)
    f.contents.emit('did-fail-load', {}, -3, '', '', true)
    expect(vi.getTimerCount()).toBe(0)
    f.contents.emit('did-fail-load', {}, -105, '', '', true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(f.load).toHaveBeenCalledTimes(2)
    expect(f.prompts).toHaveLength(0)
    f.contents.emit('did-fail-load', {}, -105, '', '', true)
    expect(f.prompts).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('waits for a hung renderer and ignores stale discard choices after responsiveness or close', async () => {
  const f = windowFixture()
  f.recovery.markSubscribed()
  f.contents.emit('did-finish-load')
  f.window.emit('unresponsive')
  expect(f.prompts[0].options.buttons).toEqual(['等待响应', '退出应用'])
  expect(f.recovery.isUnavailable()).toBe(true)
  f.window.emit('responsive')
  await f.choose(1)
  expect(f.onDiscard).not.toHaveBeenCalled()
  expect(f.recovery.isUnavailable()).toBe(false)

  f.contents.emit('render-process-gone', {}, { reason: 'crashed' })
  f.window.emit('closed')
  await f.choose(2)
  expect(f.onDiscard).not.toHaveBeenCalled()
  expect(f.contents.listenerCount('render-process-gone')).toBe(0)
  expect(f.window.listenerCount('unresponsive')).toBe(0)
})

it('rejects restore while the renderer is unavailable without committing or offering discard', () => {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, isCrashed: () => true, send: vi.fn() })
  const window = { isDestroyed: () => false, webContents: contents }
  const commit = vi.fn()
  const stopServices = vi.fn()
  const promptUnavailable = vi.fn()
  const coordinator = createApplicationExitCoordinator({
    getWindow: () => window, stopServices, quit: vi.fn(), promptUnavailable, notifyFailure: vi.fn(),
  })
  expect(coordinator.requestRestore({ commit })).toEqual({ ok: false, code: 'EXIT_RENDERER_UNAVAILABLE' })
  expect(commit).not.toHaveBeenCalled()
  expect(contents.send).not.toHaveBeenCalled()
  expect(stopServices).not.toHaveBeenCalled()
  expect(promptUnavailable).not.toHaveBeenCalled()
})
