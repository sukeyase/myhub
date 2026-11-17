import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

type FakeElectron = {
  BrowserView: new (options: unknown) => FakeView
  shell: { openExternal: ReturnType<typeof vi.fn> }
  app: { getAppPath: () => string }
}

class FakeWebContents extends EventEmitter {
  destroyed = false
  loadError: Error | null = null
  destroyError: Error | null = null
  destroyMarksDestroyed = true
  loadPromise: Promise<void> | null = null
  isDestroyed() { return this.destroyed }
  destroy() { if (this.destroyMarksDestroyed) this.destroyed = true; if (this.destroyError) throw this.destroyError }
  loadURL() { return this.loadError ? Promise.reject(this.loadError) : (this.loadPromise || Promise.resolve()) }
  setWindowOpenHandler() {}
}

class FakeView {
  webContents = new FakeWebContents()
  setBounds() {}
}

class FakeMainWindow extends EventEmitter {
  webContents = { send: vi.fn() }
  destroyed = false
  mounted = new Set<FakeView>()
  isDestroyed() { return this.destroyed }
  setBrowserView(view: FakeView) { this.mounted.add(view) }
  removeBrowserView(view: FakeView) { this.mounted.delete(view) }
  getBounds() { return { width: 1200, height: 800 } }
}

const moduleApi = require('module') as { _load: Function }
const originalLoad = moduleApi._load
let loadedManager: { getTabManager: Function; resetTabManager: Function; drainRetiredManagers: () => { remaining: number } } | null = null

function loadManager(electron: FakeElectron) {
  moduleApi._load = (request: string, parent: unknown, isMain: boolean) => request === 'electron' ? electron : originalLoad.call(moduleApi, request, parent, isMain)
  const modulePath = require.resolve('../../electron/window/tab-manager.js')
  delete require.cache[modulePath]
  loadedManager = require(modulePath)
  return loadedManager
}

function restoreModuleLoader() {
  moduleApi._load = originalLoad
  if (loadedManager) loadedManager.resetTabManager()
  loadedManager = null
}

function loadHandlers(electron: FakeElectron, mainWindow: FakeMainWindow, useRealGate = false) {
  const handlers = new Map<string, Function>()
  const ipcMain = { handle: (channel: string, handler: Function) => { handlers.set(channel, handler) } }
  const gate = { secureHandle: (_ipc: unknown, channel: string, handler: Function) => { handlers.set(channel, handler) } }
  moduleApi._load = (request: string, parent: unknown, isMain: boolean) => {
    if (request === 'electron') return electron
    if (!useRealGate && request.endsWith('utils/ipc-gate')) return gate
    return originalLoad.call(moduleApi, request, parent, isMain)
  }
  delete require.cache[require.resolve('../../electron/window/tab-manager.js')]
  const modulePath = require.resolve('../../electron/ipc/tab-handlers.js')
  delete require.cache[modulePath]
  require(modulePath).registerTabHandlers(ipcMain, mainWindow, true)
  loadedManager = require('../../electron/window/tab-manager.js')
  return handlers
}

function fakeElectron(loadError: Error | null = null, destroyError: Error | null = null, destroyMarksDestroyed = true, loadPromise: Promise<void> | null = null): FakeElectron {
  class TestView extends FakeView {
    constructor(options: unknown) { super(); this.webContents.loadError = loadError; this.webContents.destroyError = destroyError; this.webContents.destroyMarksDestroyed = destroyMarksDestroyed; this.webContents.loadPromise = loadPromise }
  }
  return { BrowserView: TestView, shell: { openExternal: vi.fn() }, app: { getAppPath: () => process.cwd() } }
}

afterEach(() => {
  restoreModuleLoader()
  vi.restoreAllMocks()
})

describe('workspace tab adapter real module seam', () => {
  it('creates asynchronously, projects kind, and closes current tab to its left neighbor', async () => {
    const managerModule = loadManager(fakeElectron())
    const window = new FakeMainWindow()
    const manager = managerModule.getTabManager(window, true)
    const first = await manager.createTab('http://localhost:5173/', 'A')
    const second = await manager.createTab('http://localhost:5173/', 'B')
    expect(first).toMatchObject({ success: true })
    expect(second).toMatchObject({ success: true })
    expect(manager.getTabSnapshot().tabs[0]).toMatchObject({ kind: 'home', isHome: true })
    expect(await manager.closeTab(second.tabId)).toMatchObject({ success: true, activeTabId: first.tabId })
    expect(manager.getActiveTabId()).toBe(first.tabId)
  })

  it('propagates load failure and keeps cleanup ownership when destroy also fails', async () => {
    const managerModule = loadManager(fakeElectron(new Error('load failed'), new Error('destroy failed')))
    const manager = managerModule.getTabManager(new FakeMainWindow(), true)
    const result = await manager.createTab('http://localhost:5173/', 'broken')
    expect(result).toMatchObject({ success: false, error: 'load failed; cleanup failed' })
  })

  it('retains a live native owner when destroy throws before destruction', async () => {
    const managerModule = loadManager(fakeElectron(new Error('load failed'), new Error('destroy failed'), false))
    const manager = managerModule.getTabManager(new FakeMainWindow(), true)
    const result = await manager.createTab('http://localhost:5173/', 'live')
    expect(result).toMatchObject({ success: false, error: 'load failed; cleanup failed' })
    expect(manager.nativeViews.size).toBe(1)
    const retainedView = [...manager.nativeViews.values()][0]
    try {
      managerModule.resetTabManager()
      expect(manager.terminalCleanupError).toBeInstanceOf(Error)
      expect(managerModule.drainRetiredManagers()).toMatchObject({ remaining: 1 })
      retainedView.webContents.destroyError = null
      expect(managerModule.drainRetiredManagers()).toEqual({ remaining: 1 })
      retainedView.webContents.destroyMarksDestroyed = true
      expect(managerModule.drainRetiredManagers()).toEqual({ remaining: 0 })
      expect(manager.nativeViews.size).toBe(0)
      expect(manager.terminalCleanupError).toHaveProperty('message', 'destroy failed')
    } finally {
      retainedView.webContents.destroyError = null
      retainedView.webContents.destroyMarksDestroyed = true
      managerModule.drainRetiredManagers()
      managerModule.resetTabManager()
    }
  })

  it('rejects activation of a tab while its close token is awaiting replacement', async () => {
    const managerModule = loadManager(fakeElectron())
    const manager = managerModule.getTabManager(new FakeMainWindow(), true)
    const first = await manager.createTab('http://localhost:5173/', 'A')
    const second = await manager.createTab('http://localhost:5173/', 'B')
    const closing = manager.closeTab(second.tabId)
    const conflicting = await manager.setActiveTab(second.tabId)
    expect(conflicting).toMatchObject({ success: false, error: 'TAB_CLOSE_PENDING' })
    await closing
    expect(manager.getActiveTabId()).toBe(first.tabId)
  })

  it('commits browser-tab close only after WebContents emits asynchronous destruction', async () => {
    const managerModule = loadManager(fakeElectron())
    const manager = managerModule.getTabManager(new FakeMainWindow(), true)
    const tab = await manager.createTab('http://localhost:5173/', 'Disposable')
    const contents = manager.nativeViews.get(tab.tabId).webContents as FakeWebContents
    const destroy = vi.spyOn(contents, 'destroy').mockImplementationOnce(() => {
      queueMicrotask(() => {
        contents.destroyed = true
        contents.emit('destroyed')
      })
    })

    expect(await manager.closeTab(tab.tabId)).toMatchObject({ success: true, activeTabId: 'home-tab' })
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(contents.listenerCount('destroyed')).toBe(0)
    expect(manager.nativeViews.has(tab.tabId)).toBe(false)
  })

  it('uses a real CommonJS preload load and returns the exact listener unsubscribe', () => {
    const on = vi.fn()
    const removeListener = vi.fn()
    let exposed: Record<string, Function> | null = null
    const electron = {
      contextBridge: { exposeInMainWorld: (_name: string, api: Record<string, Function>) => { exposed = api } },
      ipcRenderer: { invoke: vi.fn(), on, removeListener },
    }
    moduleApi._load = (request: string, parent: unknown, isMain: boolean) => request === 'electron' ? electron : originalLoad.call(moduleApi, request, parent, isMain)
    const preloadPath = require.resolve('../../electron/preload.js')
    delete require.cache[preloadPath]
    require(preloadPath)
    moduleApi._load = originalLoad
    expect(exposed).not.toBeNull()
    const channels = ['tab-loaded', 'tab-closed', 'tab-activated', 'tab-title-updated', 'tab-state-changed', 'tab-action'] as const
    const subscriptions = channels.map((channel) => ({ channel, unsubscribe: exposed![channel === 'tab-loaded' ? 'onTabLoaded' : channel === 'tab-closed' ? 'onTabClosed' : channel === 'tab-activated' ? 'onTabActivated' : channel === 'tab-title-updated' ? 'onTabTitleUpdated' : channel === 'tab-state-changed' ? 'onTabStateChanged' : 'onTabAction'](vi.fn()) }))
    for (const { channel, unsubscribe } of subscriptions) {
      expect(on).toHaveBeenCalledWith(channel, expect.any(Function))
      const listener = on.mock.calls.find(([registeredChannel]) => registeredChannel === channel)![1]
      unsubscribe()
      unsubscribe()
      expect(removeListener).toHaveBeenCalledWith(channel, listener)
    }
    expect(removeListener).toHaveBeenCalledTimes(channels.length)
  })

  it('terminates a deferred load after manager destruction without adding a tab or emitting late state', async () => {
    let resolveLoad!: () => void
    const loadPromise = new Promise<void>((resolve) => { resolveLoad = resolve })
    const managerModule = loadManager(fakeElectron(null, null, true, loadPromise))
    const window = new FakeMainWindow()
    const manager = managerModule.getTabManager(window, true)
    const initialSends = window.webContents.send.mock.calls.length
    const pending = manager.createTab('http://localhost:5173/', 'deferred')
    try {
      manager.destroy()
      resolveLoad()
      await expect(pending).resolves.toMatchObject({ success: false, error: 'TAB_MANAGER_DESTROYED' })
      expect(manager.getTabSnapshot().tabs).toEqual([])
      expect(window.webContents.send.mock.calls.length).toBe(initialSends)
    } finally {
      resolveLoad()
      await pending
      managerModule.resetTabManager()
    }
  })

  it('maps real IPC manager results to exact legacy envelopes while get-all carries projection revision', async () => {
    const electron = fakeElectron()
    const window = new FakeMainWindow()
    const handlers = loadHandlers(electron, window)
    const create = await handlers.get('tab-create')({}, { title: 'IPC' })
    expect(Object.keys(create).sort()).toEqual(['success', 'tabId'])
    const activate = await handlers.get('tab-activate')({}, { tabId: create.tabId })
    expect(activate).toEqual({ success: true })
    const all = await handlers.get('tab-get-all')({})
    expect(all).toMatchObject({ success: true, revision: expect.any(Number), opId: expect.any(Number) })
    const close = await handlers.get('tab-close')({}, { tabId: create.tabId })
    expect(close).toEqual({ success: true })
  })

  it('authorizes folder-tab lifecycle IPC only for the trusted main top frame and creates a fresh ID after close', async () => {
    const trusted = require('../../electron/utils/trusted-webcontents') as {
      registerTrustedWebContents: (sender: object, role: string) => boolean
      clearTrustedWebContents: () => void
    }
    const senderValidation = require('../../electron/utils/validate-sender-frame') as {
      configureSenderValidation: (options: { isDev: boolean; indexPath: null; pagesRoot: null }) => void
    }
    trusted.clearTrustedWebContents()
    senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const mainSender = { id: 74001, isDestroyed: () => false }
    const folderSender = { id: 74002, isDestroyed: () => false }
    expect(trusted.registerTrustedWebContents(mainSender, 'main')).toBe(true)
    expect(trusted.registerTrustedWebContents(folderSender, 'folder')).toBe(true)
    const mainEvent = { sender: mainSender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    const folderEvent = { sender: folderSender, senderFrame: { parent: null, url: 'http://localhost:5173/#/folder/root?pageId=games' } }
    const browserViewEvent = { sender: { id: 74003, isDestroyed: () => false }, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    const window = new FakeMainWindow()
    const handlers = loadHandlers(fakeElectron(), window, true)
    const invoke = (channel: string, event: unknown, payload?: unknown) => handlers.get(channel)!(event, payload)
    const input = { folderId: 'root', pageId: 'games', mode: 'explicit-new-tab' }
    const actions = () => window.webContents.send.mock.calls.filter(([channel]) => channel === 'tab-action').map(([, action]) => action as { tabId: string; opId: number; phase: 'activation' | 'navigation'; route: { folderId: string; pageId: string } })

    try {
      expect(await invoke('tab-open-folder', folderEvent, input)).toMatchObject({ success: false })
      expect(await invoke('tab-open-folder', { ...mainEvent, senderFrame: { parent: {}, url: mainEvent.senderFrame.url } }, input)).toMatchObject({ success: false })
      expect(await invoke('tab-open-folder', browserViewEvent, input)).toMatchObject({ success: false })
      expect(await invoke('tab-open-folder', { ...mainEvent, senderFrame: { parent: null, url: 'https://outside.example/' } }, input)).toMatchObject({ success: false })
      expect(await invoke('tab-open-folder', mainEvent, { ...input, path: 'C:/private' })).toMatchObject({ success: false, error: 'INVALID_FOLDER_TAB_INPUT' })
      expect(await invoke('tab-get-all', folderEvent)).toMatchObject({ success: false })

      const failedOpen = invoke('tab-open-folder', mainEvent, { ...input, folderId: 'failed' }) as Promise<{ success: boolean; error?: string }>
      await vi.waitFor(() => expect(actions()).toHaveLength(1))
      const failedAction = actions()[0]
      if (!failedAction) throw new Error('failed route action was not received')
      const failRollback = invoke('tab-folder-route-failed', mainEvent, { tabId: failedAction.tabId, opId: failedAction.opId, phase: 'activation', code: 'ROUTE_NOT_FOUND' }) as Promise<{ success: boolean; rolledBack?: boolean }>
      await expect(failedOpen).resolves.toMatchObject({ success: false, error: 'ROUTE_NOT_FOUND' })
      await expect(failRollback).resolves.toMatchObject({ success: true, rolledBack: true })
      expect(await invoke('tab-get-all', mainEvent)).toMatchObject({ activeTabId: 'home-tab', activeSurfaceStatus: 'confirmed', tabs: [{ id: 'home-tab', kind: 'home' }] })

      const firstOpen = invoke('tab-open-folder', mainEvent, input) as Promise<{ success: boolean; tabId?: string }>
      await vi.waitFor(() => expect(actions()).toHaveLength(2))
      const firstAction = actions()[1]
      if (!firstAction) throw new Error('main renderer did not receive its folder route action')
      const pendingSnapshot = await invoke('tab-get-all', mainEvent) as { pendingTabId: string | null; activeSurfaceStatus: string }
      expect(pendingSnapshot).toMatchObject({ pendingTabId: firstAction.tabId, activeSurfaceStatus: 'pending' })
      expect(await invoke('tab-folder-route-ready', mainEvent, { tabId: firstAction.tabId, opId: firstAction.opId, phase: firstAction.phase, routeKey: 'games:root' })).toMatchObject({ success: true })
      const firstResult = await firstOpen
      expect(firstResult.success).toBe(true)
      expect(firstResult.tabId).toBe(firstAction.tabId)

      const failedNavigation = invoke('tab-folder-navigate', mainEvent, { tabId: firstAction.tabId, folderId: 'childa', pageId: 'games' }) as Promise<{ success: boolean; error?: string }>
      await vi.waitFor(() => expect(actions()).toHaveLength(3))
      const navigationAction = actions()[2]
      if (!navigationAction) throw new Error('folder navigation action was not received')
      expect(navigationAction.phase).toBe('navigation')
      const navigationRollback = invoke('tab-folder-route-failed', mainEvent, { tabId: navigationAction.tabId, opId: navigationAction.opId, phase: 'navigation', code: 'ROUTE_LOAD_FAILED' }) as Promise<{ success: boolean; rolledBack?: boolean }>
      await vi.waitFor(() => expect(actions()).toHaveLength(4))
      const rollbackAction = actions()[3]
      if (!rollbackAction) throw new Error('rollback activation action was not received')
      expect(rollbackAction.route).toEqual({ folderId: 'root', pageId: 'games' })
      expect(await invoke('tab-folder-route-ready', mainEvent, { tabId: rollbackAction.tabId, opId: rollbackAction.opId, phase: rollbackAction.phase, routeKey: 'games:root' })).toMatchObject({ success: true })
      await expect(navigationRollback).resolves.toMatchObject({ success: true, rolledBack: true })
      await expect(failedNavigation).resolves.toMatchObject({ success: false, error: 'ROUTE_LOAD_FAILED' })

      expect(await invoke('tab-close', mainEvent, { tabId: firstAction.tabId })).toMatchObject({ success: true })
      expect(await invoke('tab-close', mainEvent, { tabId: 'home-tab' })).toMatchObject({ success: false, error: 'HOME_CANNOT_CLOSE' })

      const secondOpen = invoke('tab-open-folder', mainEvent, input) as Promise<{ success: boolean; tabId?: string }>
      await vi.waitFor(() => expect(actions()).toHaveLength(5))
      const secondAction = actions()[4]
      if (!secondAction) throw new Error('reopened folder route action was not received')
      expect(secondAction.tabId).not.toBe(firstAction.tabId)
      expect(await invoke('tab-folder-route-ready', mainEvent, { tabId: secondAction.tabId, opId: secondAction.opId, phase: secondAction.phase, routeKey: 'games:root' })).toMatchObject({ success: true })
      await expect(secondOpen).resolves.toMatchObject({ success: true, tabId: secondAction.tabId })
    } finally {
      trusted.clearTrustedWebContents()
      restoreModuleLoader()
    }
  })
})
