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
  windowOpenHandler: ((details: { url: string }) => unknown) | null = null
  loadedUrls: string[] = []
  isDestroyed() { return this.destroyed }
  destroy() { if (this.destroyMarksDestroyed) this.destroyed = true; if (this.destroyError) throw this.destroyError }
  loadURL(url: string) { this.loadedUrls.push(url); return this.loadError ? Promise.reject(this.loadError) : (this.loadPromise || Promise.resolve()) }
  setWindowOpenHandler(handler: (details: { url: string }) => unknown) { this.windowOpenHandler = handler }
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
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('workspace tab adapter real module seam', () => {
  it('delegates only valid HTTP(S) tab targets through the shared external policy', async () => {
    const electron = fakeElectron()
    const manager = loadManager(electron).getTabManager(new FakeMainWindow(), true)
    const tab = await manager.createTab('http://localhost:5173/', 'Trusted development page')
    expect(tab.success).toBe(true)

    const contents = manager.nativeContents.get(tab.tabId) as FakeWebContents
    const popupUrl = 'https://owned.example.test/popup'
    expect(contents.windowOpenHandler?.({ url: popupUrl })).toEqual({ action: 'deny' })
    const navigationEvent = { preventDefault: vi.fn() }
    contents.emit('will-navigate', navigationEvent, 'https://owned.example.test/navigation')
    expect(navigationEvent.preventDefault).toHaveBeenCalledOnce()
    expect(manager.navigateTab(tab.tabId, 'https://owned.example.test/api-navigation')).toMatchObject({ success: false, error: 'TAB_URL_NOT_ALLOWED' })

    const externalTab = await manager.createTab('https://owned.example.test/create', 'External HTTP(S) page')
    expect(externalTab.success).toBe(true)
    expect(electron.shell.openExternal.mock.calls).toEqual([
      ['https://owned.example.test/popup'],
      ['https://owned.example.test/navigation'],
      ['https://owned.example.test/api-navigation'],
      ['https://owned.example.test/create'],
    ])

    const malformed = await manager.createTab('https://', 'Malformed URL')
    expect(malformed.success).toBe(true)
    expect(electron.shell.openExternal).toHaveBeenCalledTimes(4)
    expect(manager.nativeContents.get(externalTab.tabId)?.loadedUrls[0]).toContain('blank-tab.html')
  })

  it('retains its WebContents owner when Electron detaches it from the disposed view', async () => {
    const manager = loadManager(fakeElectron()).getTabManager(new FakeMainWindow(), true)
    const tab = await manager.createTab('http://localhost:5173/', 'Disposed native owner')
    const view = manager.nativeViews.get(tab.tabId) as FakeView
    const contents = view.webContents
    vi.spyOn(contents, 'destroy').mockImplementationOnce(() => {
      queueMicrotask(() => {
        contents.destroyed = true
        Object.defineProperty(view, 'webContents', { value: undefined })
        contents.emit('destroyed')
      })
    })
    expect(await manager.closeTab(tab.tabId)).toMatchObject({ success: true, activeTabId: 'home-tab' })
    expect(manager.nativeViews.size).toBe(0)
    expect(manager.nativeContents.size).toBe(0)
    expect(contents.listenerCount('destroyed')).toBe(0)
  })
  it('retires the closed window owner and isolates a replacement from its captured old callback', async () => {
    const managerModule = loadManager(fakeElectron(null, new Error('destroy failed'), false))
    const window = new FakeMainWindow()
    const externalResize = () => undefined
    const externalClosed = () => undefined
    window.on('resize', externalResize)
    window.on('closed', externalClosed)
    const manager = managerModule.getTabManager(window, true)
    const capturedClosed = window.listeners('closed').find(listener => listener !== externalClosed)!
    const tab = await manager.createTab('http://localhost:5173/', 'Old window')
    const retained = manager.nativeViews.get(tab.tabId).webContents as FakeWebContents

    try {
      window.destroyed = true
      window.emit('closed')
      expect(manager.getTabSnapshot().tabs).toEqual([])
      expect(window.listeners('resize')).toEqual([externalResize])
      expect(window.listeners('closed')).toEqual([externalClosed])
      expect(managerModule.drainRetiredManagers()).toEqual({ remaining: 1 })

      const replacement = managerModule.getTabManager(new FakeMainWindow(), true)
      expect(replacement).not.toBe(manager)
      const newTab = await replacement.createTab()
      capturedClosed()
      expect(replacement.getActiveTabId()).toBe(newTab.tabId)
      expect(await replacement.setActiveTab('home-tab')).toMatchObject({ success: true })

      retained.destroyError = null
      retained.destroyMarksDestroyed = true
      expect(managerModule.drainRetiredManagers()).toEqual({ remaining: 0 })
      expect(manager.nativeViews.size).toBe(0)
    } finally {
      retained.destroyError = null
      retained.destroyMarksDestroyed = true
      managerModule.drainRetiredManagers()
    }
  })

  it('requires the current renderer ACK and rejects a superseded activation without mutating the replacement', async () => {
    const window = new FakeMainWindow()
    const manager = loadManager(fakeElectron()).getTabManager(window, true)
    const actions = () => window.webContents.send.mock.calls.filter(([channel]) => channel === 'tab-action').map(([, action]) => action)
    const first = manager.openFolderInTab({ folderId: 'first', pageId: 'games', mode: 'explicit-new-tab' })
    const firstAction = actions()[0]
    const second = manager.openFolderInTab({ folderId: 'second', pageId: 'games', mode: 'explicit-new-tab' })
    const secondAction = actions()[1]

    await expect(first).resolves.toMatchObject({ success: false, error: 'STALE_TAB_ACTIVATION' })
    const beforeLateAck = manager.getTabSnapshot()
    expect(manager.completeFolderRoute({ ...firstAction, routeKey: 'games:first' })).toMatchObject({ success: false, error: 'STALE_ROUTE_READY' })
    expect(manager.getTabSnapshot()).toEqual(beforeLateAck)
    expect(manager.completeFolderRoute({ ...secondAction, routeKey: 'games:wrong' })).toMatchObject({ success: false, error: 'ROUTE_MISMATCH' })
    expect(manager.getActiveTabId()).toBe('home-tab')
    expect(manager.completeFolderRoute({ ...secondAction, routeKey: 'games:second' })).toMatchObject({ success: true })
    await expect(second).resolves.toMatchObject({ success: true, tabId: secondAction.tabId })
    expect(manager.getTabSnapshot()).toMatchObject({ activeTabId: secondAction.tabId, pendingTabId: null, activeSurfaceStatus: 'confirmed' })
  })

  it('cancels a superseded navigation while retaining the committed route until the matching ACK', async () => {
    const window = new FakeMainWindow()
    const manager = loadManager(fakeElectron()).getTabManager(window, true)
    const actions = () => window.webContents.send.mock.calls.filter(([channel]) => channel === 'tab-action').map(([, action]) => action)
    const opening = manager.openFolderInTab({ folderId: 'root', pageId: 'games', mode: 'explicit-new-tab' })
    const initial = actions()[0]
    manager.completeFolderRoute({ ...initial, routeKey: 'games:root' })
    await opening
    const first = manager.navigateFolder({ tabId: initial.tabId, folderId: 'childa', pageId: 'games' })
    const firstAction = actions()[1]
    const second = manager.navigateFolder({ tabId: initial.tabId, folderId: 'childb', pageId: 'games' })
    const secondAction = actions()[2]
    await expect(first).resolves.toMatchObject({ success: false, error: 'STALE_FOLDER_NAVIGATION' })
    const beforeLateAck = manager.getTabSnapshot()
    expect(manager.completeFolderRoute({ ...firstAction, routeKey: 'games:childa' })).toMatchObject({ success: false, error: 'STALE_NAVIGATION' })
    expect(manager.getTabSnapshot()).toEqual(beforeLateAck)
    expect(manager.getTabSnapshot().tabs.find((tab: { id: string }) => tab.id === initial.tabId)).toMatchObject({ currentRouteKey: 'games:root', pendingRouteKey: 'games:childb' })
    manager.completeFolderRoute({ ...secondAction, routeKey: 'games:childb' })
    await expect(second).resolves.toMatchObject({ success: true, tabId: initial.tabId })
    expect(manager.getTabSnapshot().tabs.find((tab: { id: string }) => tab.id === initial.tabId)).toMatchObject({ currentRouteKey: 'games:childb', pendingRouteKey: null })
  })

  it('expires an unacknowledged folder activation at ten seconds and removes its new pending tab', async () => {
    vi.useFakeTimers()
    const manager = loadManager(fakeElectron()).getTabManager(new FakeMainWindow(), true)
    const opening = manager.openFolderInTab({ folderId: 'root', pageId: 'games', mode: 'explicit-new-tab' })
    await vi.advanceTimersByTimeAsync(9999)
    expect(manager.getTabSnapshot()).toMatchObject({ activeTabId: 'home-tab', activeSurfaceStatus: 'pending' })
    await vi.advanceTimersByTimeAsync(1)
    await expect(opening).resolves.toMatchObject({ success: false, error: 'FOLDER_ROUTE_READY_TIMEOUT' })
    expect(manager.getTabSnapshot()).toMatchObject({ activeTabId: 'home-tab', activeSurfaceStatus: 'confirmed', tabs: [{ id: 'home-tab' }] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('expires folder navigation and waits for a fresh activation ACK to restore its committed route', async () => {
    vi.useFakeTimers()
    const window = new FakeMainWindow()
    const manager = loadManager(fakeElectron()).getTabManager(window, true)
    const actions = () => window.webContents.send.mock.calls.filter(([channel]) => channel === 'tab-action').map(([, action]) => action)
    const opening = manager.openFolderInTab({ folderId: 'root', pageId: 'games', mode: 'explicit-new-tab' })
    const initial = actions()[0]
    manager.completeFolderRoute({ ...initial, routeKey: 'games:root' })
    await opening
    const navigating = manager.navigateFolder({ tabId: initial.tabId, folderId: 'child', pageId: 'games' })
    const navigation = actions()[1]
    await vi.advanceTimersByTimeAsync(10000)
    await expect(navigating).resolves.toMatchObject({ success: false, error: 'FOLDER_NAVIGATION_TIMEOUT' })
    const rollback = actions()[2]
    expect(rollback).toMatchObject({ phase: 'activation', route: { folderId: 'root', pageId: 'games' } })
    expect(manager.getTabSnapshot()).toMatchObject({ pendingTabId: initial.tabId, activeSurfaceStatus: 'pending' })
    const beforeLateAck = manager.getTabSnapshot()
    expect(manager.completeFolderRoute({ ...navigation, routeKey: 'games:child' }).success).toBe(false)
    expect(manager.getTabSnapshot()).toEqual(beforeLateAck)
    manager.completeFolderRoute({ ...rollback, routeKey: 'games:root' })
    expect(manager.getTabSnapshot()).toMatchObject({ pendingTabId: null, activeSurfaceStatus: 'confirmed' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the native owner and tab when destruction is still incomplete after its deadline', async () => {
    vi.useFakeTimers()
    const manager = loadManager(fakeElectron()).getTabManager(new FakeMainWindow(), true)
    const tab = await manager.createTab('http://localhost:5173/', 'Held owner')
    const contents = manager.nativeViews.get(tab.tabId).webContents as FakeWebContents
    contents.destroyMarksDestroyed = false
    const closing = manager.closeTab(tab.tabId)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(closing).resolves.toMatchObject({ success: false, error: 'TAB_NATIVE_DESTROY_INCOMPLETE' })
    expect(manager.nativeViews.has(tab.tabId)).toBe(true)
    expect(manager.getTabSnapshot().tabs.some((candidate: { id: string }) => candidate.id === tab.tabId)).toBe(true)
    expect(contents.listenerCount('destroyed')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    contents.destroyMarksDestroyed = true
    expect(await manager.closeTab(tab.tabId)).toMatchObject({ success: true })
    expect(manager.nativeViews.has(tab.tabId)).toBe(false)
  })

  it('ends a failed rollback after its own deadline with an unknown surface and no recurring timers', async () => {
    vi.useFakeTimers()
    const window = new FakeMainWindow()
    const manager = loadManager(fakeElectron()).getTabManager(window, true)
    const actions = () => window.webContents.send.mock.calls.filter(([channel]) => channel === 'tab-action').map(([, action]) => action)
    const opening = manager.openFolderInTab({ folderId: 'root', pageId: 'games', mode: 'explicit-new-tab' })
    const initial = actions()[0]
    manager.completeFolderRoute({ ...initial, routeKey: 'games:root' })
    await opening
    const navigating = manager.navigateFolder({ tabId: initial.tabId, folderId: 'child', pageId: 'games' })
    const navigation = actions()[1]
    const rollback = manager.failFolderRoute({ ...navigation, code: 'ROUTE_LOAD_FAILED' })
    await expect(navigating).resolves.toMatchObject({ success: false, error: 'ROUTE_LOAD_FAILED' })
    expect(actions()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(10000)
    await expect(rollback).resolves.toEqual({ success: false, rolledBack: false, error: 'ACTIVATION_RESTORE_FAILED' })
    expect(manager.getTabSnapshot()).toMatchObject({ activeSurfaceStatus: 'unknown', pendingTabId: null })
    expect(actions()).toHaveLength(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects a late failed load as a destroyed-manager operation without publishing new state', async () => {
    let rejectLoad!: (error: Error) => void
    const loadPromise = new Promise<void>((_resolve, reject) => { rejectLoad = reject })
    const managerModule = loadManager(fakeElectron(null, null, true, loadPromise))
    const window = new FakeMainWindow()
    const manager = managerModule.getTabManager(window, true)
    const creation = manager.createTab('http://localhost:5173/', 'Late failure')
    managerModule.resetTabManager()
    const sendsAfterReset = window.webContents.send.mock.calls.length
    rejectLoad(new Error('late failed load'))
    await expect(creation).resolves.toMatchObject({ success: false, error: 'TAB_MANAGER_DESTROYED' })
    expect(manager.getTabSnapshot().tabs).toEqual([])
    expect(window.webContents.send.mock.calls.length).toBe(sendsAfterReset)
    expect(manager.nativeViews.size).toBe(0)
  })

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
