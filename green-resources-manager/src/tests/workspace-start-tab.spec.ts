import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

type BrowserViewOptions = {
  webPreferences: {
    nodeIntegration: boolean
    contextIsolation: boolean
    webSecurity: boolean
    preload?: string
  }
}

type LoadBehavior = (url: string) => Promise<void>

class FakeWebContents extends EventEmitter {
  destroyed = false
  loadedUrls: string[] = []

  constructor(private readonly loadBehavior: LoadBehavior) {
    super()
  }

  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true }

  loadURL(url: string) {
    this.loadedUrls.push(url)
    return this.loadBehavior(url)
  }

  setWindowOpenHandler(_handler: (details: { url: string }) => { action: string }) {}
}

class FakeView {
  readonly webContents: FakeWebContents

  constructor(
    readonly options: BrowserViewOptions,
    loadBehavior: LoadBehavior,
  ) {
    this.webContents = new FakeWebContents(loadBehavior)
  }

  setBounds(_bounds: { x: number; y: number; width: number; height: number }) {}
}

type FakeElectron = {
  BrowserView: new (options: BrowserViewOptions) => FakeView
  shell: { openExternal: (url: string) => void }
  app: { getAppPath: () => string }
}

class FakeMainWindow extends EventEmitter {
  readonly sent: Array<{ channel: string; payload: unknown }> = []
  readonly removedViews: FakeView[] = []
  mountedView: FakeView | null = null
  destroyed = false
  readonly webContents = {
    send: (channel: string, payload: unknown) => {
      this.sent.push({ channel, payload })
    },
  }

  isDestroyed() { return this.destroyed }
  setBrowserView(view: FakeView) { this.mountedView = view }

  removeBrowserView(view: FakeView) {
    this.removedViews.push(view)
    if (this.mountedView === view) this.mountedView = null
  }

  getBounds() { return { width: 1200, height: 800 } }
}

type TabKind = 'home' | 'browser-view' | 'folder-route' | 'start-page'
type TabProjection = {
  id: string
  kind: TabKind
  title: string
  isHome: boolean
  url: string | null
}
type TabSnapshot = {
  tabs: readonly TabProjection[]
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: 'confirmed' | 'pending' | 'unknown'
  revision: number
  opId: number
}
type TabOperationResult = {
  success: boolean
  tabId?: string
  activeTabId?: string
  closed?: boolean
  error?: string
}
type TabManager = {
  createTab(url?: string | null, title?: string): Promise<TabOperationResult>
  setActiveTab(tabId: string): Promise<TabOperationResult>
  closeTab(tabId: string): Promise<TabOperationResult>
  getTabSnapshot(): TabSnapshot
  destroy(): unknown
}
type TabManagerModule = {
  getTabManager(mainWindow: FakeMainWindow, isDev: boolean): TabManager
  resetTabManager(): void
  drainRetiredManagers(): { remaining: number }
}
type StartPageCoreResult = {
  ok: boolean
  code?: string
  tabId?: string
  opId?: number
  actions?: readonly { type: string; tabId: string; opId: number }[]
  snapshot: TabSnapshot
}
type StartPageCore = {
  addStartPage(input?: { id?: string; title?: string }): StartPageCoreResult
  requestActivate(tabId: string): StartPageCoreResult
  activationAck(input: { opId: number; tabId: string; phase: 'native-mounted' | 'native-surface-cleared' }): StartPageCoreResult
}
type StartPageCoreModule = { createWorkspaceTabState(): StartPageCore }
type CacheEntry = (typeof require.cache)[string]

const moduleApi = require('node:module') as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown
}
const originalLoad = moduleApi._load
const managerPath = require.resolve('../../electron/window/tab-manager.js')
const statePath = require.resolve('../../electron/window/workspace-tab-state.js')
const ownedModulePaths = [managerPath, statePath]
let originalCacheEntries: Array<{ path: string; entry: CacheEntry }> = []
let loadedManager: TabManagerModule | null = null

function createElectronFixture(deferredLoad?: { url: string; promise: Promise<void> }) {
  const views: FakeView[] = []
  const openExternal = vi.fn((_url: string) => undefined)

  class TestBrowserView extends FakeView {
    constructor(options: BrowserViewOptions) {
      super(options, (url) => deferredLoad?.url === url ? deferredLoad.promise : Promise.resolve())
      views.push(this)
    }
  }

  const electron: FakeElectron = {
    BrowserView: TestBrowserView,
    shell: { openExternal },
    app: { getAppPath: () => process.cwd() },
  }

  return { electron, views, openExternal }
}

function restoreManagerEnvironment() {
  let cleanupError: unknown
  try { loadedManager?.resetTabManager() } catch (error) { cleanupError = error }
  try { loadedManager?.drainRetiredManagers() } catch (error) { cleanupError ??= error }

  moduleApi._load = originalLoad
  for (const path of ownedModulePaths) delete require.cache[path]
  for (const { path, entry } of originalCacheEntries) {
    if (entry) require.cache[path] = entry
  }
  originalCacheEntries = []
  loadedManager = null

  if (cleanupError !== undefined) throw cleanupError
}

function loadManager(electron: FakeElectron): TabManagerModule {
  originalCacheEntries = ownedModulePaths.map(path => ({ path, entry: require.cache[path] }))
  try {
    for (const path of ownedModulePaths) delete require.cache[path]
    moduleApi._load = (request, parent, isMain) => request === 'electron'
      ? electron
      : originalLoad.call(moduleApi, request, parent, isMain)
    loadedManager = require(managerPath) as TabManagerModule
    return loadedManager
  } catch (error) {
    restoreManagerEnvironment()
    throw error
  }
}

function loadWorkspaceTabState(): StartPageCoreModule {
  originalCacheEntries = ownedModulePaths.map(path => ({ path, entry: require.cache[path] }))
  try {
    for (const path of ownedModulePaths) delete require.cache[path]
    return require(statePath) as StartPageCoreModule
  } catch (error) {
    restoreManagerEnvironment()
    throw error
  }
}

function latestTabStateEvent(window: FakeMainWindow) {
  return [...window.sent].reverse().find(event => event.channel === 'tab-state-changed')?.payload
}

function stateEvents(window: FakeMainWindow) {
  return window.sent.filter(event => event.channel === 'tab-state-changed')
}

afterEach(() => {
  try { restoreManagerEnvironment() } finally { vi.restoreAllMocks() }
})

describe('workspace start tab public manager contract', () => {
  it('projects omitted and explicit null URLs as independent start pages without native loads', async () => {
    const fixture = createElectronFixture()
    const managerModule = loadManager(fixture.electron)
    const window = new FakeMainWindow()
    const manager = managerModule.getTabManager(window, true)

    const defaultResult = await manager.createTab()
    const defaultSnapshot = manager.getTabSnapshot()
    const defaultPage = defaultSnapshot.tabs.find(tab => tab.id === defaultResult.tabId)
    expect.soft(defaultResult.success, 'the omitted URL should create a tab').toBe(true)
    expect.soft(defaultPage, 'the omitted URL should project an application start page').toMatchObject({
      kind: 'start-page',
      isHome: false,
      url: null,
    })
    expect.soft(defaultPage?.id).not.toBe('home-tab')
    expect.soft(defaultSnapshot.activeTabId).toBe(defaultPage?.id)
    expect.soft(defaultSnapshot.activeSurfaceStatus).toBe('confirmed')

    const nullResult = await manager.createTab(null)
    const nullSnapshot = manager.getTabSnapshot()
    const nullPage = nullSnapshot.tabs.find(tab => tab.id === nullResult.tabId)
    expect.soft(nullResult.success, 'an explicit null URL should create a tab').toBe(true)
    expect.soft(nullPage, 'an explicit null URL should project an application start page').toMatchObject({
      kind: 'start-page',
      isHome: false,
      url: null,
    })
    expect.soft(nullPage?.id).not.toBe('home-tab')
    expect.soft(nullPage?.id).not.toBe(defaultPage?.id)
    expect.soft(nullSnapshot.activeTabId).toBe(nullPage?.id)
    expect.soft(nullSnapshot.activeSurfaceStatus).toBe('confirmed')

    expect.soft(fixture.views, 'default creation must not construct BrowserViews').toHaveLength(0)
    expect.soft(fixture.views.flatMap(view => view.webContents.loadedUrls), 'default creation must not load blank HTML').toEqual([])
    expect.soft(window.mountedView).toBeNull()
    expect.soft(fixture.openExternal, 'default creation must not open an external URL').not.toHaveBeenCalled()
  })

  it('keeps an explicit allowed development URL in a secure browser view with no preload', async () => {
    const fixture = createElectronFixture()
    const manager = loadManager(fixture.electron).getTabManager(new FakeMainWindow(), true)
    const url = 'http://localhost:5173/'

    const result = await manager.createTab(url, 'Development page')
    const snapshot = manager.getTabSnapshot()
    const tab = snapshot.tabs.find(candidate => candidate.id === result.tabId)
    const view = fixture.views[0]

    expect(result).toMatchObject({ success: true })
    expect(tab).toMatchObject({ kind: 'browser-view', isHome: false, url })
    expect(view?.options.webPreferences).toMatchObject({
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    })
    expect(view?.options.webPreferences).not.toHaveProperty('preload')
    expect(view?.webContents.loadedUrls).toEqual([url])
    expect(fixture.openExternal).not.toHaveBeenCalled()
  })

  it('clears the native surface for a start page, preserves the browser tab, and can switch back', async () => {
    const fixture = createElectronFixture()
    const window = new FakeMainWindow()
    const manager = loadManager(fixture.electron).getTabManager(window, true)
    const browserUrl = 'http://localhost:5173/library'

    const browserResult = await manager.createTab(browserUrl, 'Library')
    const browserView = fixture.views[0]
    const startResult = await manager.createTab()
    const afterStart = manager.getTabSnapshot()
    const startPage = afterStart.tabs.find(tab => tab.id === startResult.tabId)
    const retainedBrowser = afterStart.tabs.find(tab => tab.id === browserResult.tabId)

    expect.soft(startResult.success).toBe(true)
    expect.soft(startPage).toMatchObject({ kind: 'start-page', isHome: false, url: null })
    expect.soft(afterStart.activeTabId).toBe(startPage?.id)
    expect.soft(afterStart.activeSurfaceStatus).toBe('confirmed')
    expect.soft(latestTabStateEvent(window)).toEqual(afterStart)
    expect.soft(retainedBrowser).toMatchObject({ kind: 'browser-view', url: browserUrl })
    expect.soft(browserView?.webContents.isDestroyed()).toBe(false)
    expect.soft(window.mountedView).toBeNull()
    expect.soft(window.removedViews).toContain(browserView)

    const switchedBack = await manager.setActiveTab(browserResult.tabId ?? '')
    const afterSwitchBack = manager.getTabSnapshot()
    expect.soft(switchedBack.success).toBe(true)
    expect.soft(afterSwitchBack.activeTabId).toBe(browserResult.tabId)
    expect.soft(window.mountedView).toBe(browserView)
    expect.soft(latestTabStateEvent(window)).toEqual(afterSwitchBack)
  })

  it('creates distinct closeable start pages while retaining one protected home tab', async () => {
    const fixture = createElectronFixture()
    const manager = loadManager(fixture.electron).getTabManager(new FakeMainWindow(), true)

    const first = await manager.createTab()
    const second = await manager.createTab()
    const beforeClose = manager.getTabSnapshot()
    const firstPage = beforeClose.tabs.find(tab => tab.id === first.tabId)
    const secondPage = beforeClose.tabs.find(tab => tab.id === second.tabId)
    const homeTabs = beforeClose.tabs.filter(tab => tab.kind === 'home' || tab.isHome)

    expect.soft(first.success).toBe(true)
    expect.soft(second.success).toBe(true)
    expect.soft(firstPage).toMatchObject({ kind: 'start-page', isHome: false, url: null })
    expect.soft(secondPage).toMatchObject({ kind: 'start-page', isHome: false, url: null })
    expect.soft(first.tabId).not.toBe(second.tabId)
    expect.soft(homeTabs).toHaveLength(1)
    expect.soft(homeTabs[0]).toMatchObject({ id: 'home-tab', kind: 'home', isHome: true })

    const closeSecond = await manager.closeTab(second.tabId ?? '')
    expect.soft(closeSecond).toMatchObject({ success: true, closed: true, activeTabId: first.tabId })
    expect.soft(manager.getTabSnapshot().tabs.some(tab => tab.id === second.tabId)).toBe(false)

    const closeFirst = await manager.closeTab(first.tabId ?? '')
    expect.soft(closeFirst).toMatchObject({ success: true, closed: true, activeTabId: 'home-tab' })
    const closeHome = await manager.closeTab('home-tab')
    const afterClose = manager.getTabSnapshot()
    expect.soft(closeHome).toMatchObject({ success: false, error: 'HOME_CANNOT_CLOSE' })
    expect.soft(afterClose.tabs.filter(tab => tab.kind === 'home' || tab.isHome)).toHaveLength(1)
    expect.soft(afterClose.tabs[0]).toMatchObject({ id: 'home-tab', kind: 'home', isHome: true })
  })

  it('removes only its resize listener and native views on reset, then rejects late creation without projection', async () => {
    const deferredUrl = 'http://localhost:5173/deferred'
    let releaseDeferredLoad!: () => void
    const deferredPromise = new Promise<void>(resolve => { releaseDeferredLoad = resolve })
    const fixture = createElectronFixture({ url: deferredUrl, promise: deferredPromise })
    const window = new FakeMainWindow()
    const externalResizeListener = () => undefined
    window.on('resize', externalResizeListener)
    const managerModule = loadManager(fixture.electron)
    const manager = managerModule.getTabManager(window, true)
    let pendingCreate: Promise<TabOperationResult> | null = null

    try {
      const liveResult = await manager.createTab('http://localhost:5173/live', 'Live')
      expect(liveResult.success).toBe(true)
      const liveView = fixture.views[0]
      expect(window.mountedView).toBe(liveView)
      expect(window.listenerCount('resize')).toBe(2)

      pendingCreate = manager.createTab(deferredUrl, 'Pending')
      expect(fixture.views).toHaveLength(2)
      managerModule.resetTabManager()

      expect.soft(window.listenerCount('resize')).toBe(1)
      expect.soft(window.listeners('resize')).toContain(externalResizeListener)
      expect.soft(window.mountedView).toBeNull()
      expect.soft(fixture.views.every(view => view.webContents.isDestroyed())).toBe(true)

      const stateCountAfterReset = stateEvents(window).length
      releaseDeferredLoad()
      const lateResult = await pendingCreate
      expect.soft(lateResult).toMatchObject({ success: false, error: 'TAB_MANAGER_DESTROYED' })
      expect.soft(manager.getTabSnapshot().tabs).toEqual([])
      expect.soft(stateEvents(window)).toHaveLength(stateCountAfterReset)

      const rejectedResult = await manager.createTab('http://localhost:5173/after-reset', 'Rejected')
      expect.soft(rejectedResult).toMatchObject({ success: false, error: 'TAB_MANAGER_DESTROYED' })
      expect.soft(fixture.views).toHaveLength(2)
      expect.soft(stateEvents(window)).toHaveLength(stateCountAfterReset)
    } finally {
      releaseDeferredLoad()
      if (pendingCreate) await pendingCreate
      manager.destroy()
    }
  })

  it('rejects native-mounted confirmation for a start page but accepts native-surface-cleared', () => {
    const core = loadWorkspaceTabState().createWorkspaceTabState()
    const added = core.addStartPage({ title: 'Start' })
    expect(added).toMatchObject({ ok: true, tabId: expect.any(String) })
    if (!added.tabId) return

    const activation = core.requestActivate(added.tabId)
    expect(activation).toMatchObject({
      ok: true,
      actions: [{ type: 'clear-native-surface', tabId: added.tabId }],
    })
    if (activation.opId === undefined) return

    const rejected = core.activationAck({ opId: activation.opId, tabId: added.tabId, phase: 'native-mounted' })
    expect(rejected).toMatchObject({
      ok: false,
      code: 'INVALID_START_PAGE_ACK',
      snapshot: {
        activeTabId: 'home-tab',
        pendingTabId: added.tabId,
        activeSurfaceStatus: 'pending',
      },
    })

    const confirmed = core.activationAck({ opId: activation.opId, tabId: added.tabId, phase: 'native-surface-cleared' })
    expect(confirmed).toMatchObject({
      ok: true,
      tabId: added.tabId,
      snapshot: {
        activeTabId: added.tabId,
        pendingTabId: null,
        activeSurfaceStatus: 'confirmed',
      },
    })
  })
})
