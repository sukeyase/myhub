const { BrowserView, shell } = require('electron')
const path = require('path')
const { pathToFileURL } = require('url')
const { sameLocalPath } = require('../utils/validate-sender-frame')
const { createWorkspaceTabState } = require('./workspace-tab-state')

async function destroyBrowserContents(contents) {
  if (contents.isDestroyed()) return

  let timer
  let onDestroyed
  const destroyed = new Promise(resolve => {
    onDestroyed = () => resolve(true)
    contents.once('destroyed', onDestroyed)
    timer = setTimeout(() => resolve(contents.isDestroyed()), 2000)
  })
  try {
    contents.destroy()
    if (!contents.isDestroyed() && !await destroyed) {
      throw new Error('TAB_NATIVE_DESTROY_INCOMPLETE')
    }
  } finally {
    clearTimeout(timer)
    contents.removeListener('destroyed', onDestroyed)
  }
}

// Main-process-owned candidates shared by creation and navigation admission.
function getBlankPagePaths() {
  const appPath = require('electron').app.getAppPath()
  return [
    path.join(appPath, 'public', 'html', 'blank-tab.html'),
    path.join(appPath, 'html', 'blank-tab.html'),
    path.join(__dirname, '../../html/blank-tab.html'),
  ]
}

function isAllowedTabUrl(url, isDev) {
  if (typeof url !== 'string' || !url.trim()) return false
  let parsed
  try { parsed = new URL(url) } catch { return false }
  if (isDev) {
    if (parsed.protocol !== 'http:') return false
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) return false
    if (parsed.port !== '5173') return false
    return true
  }
  if (parsed.protocol !== 'file:') return false
  let indexPath = null
  try { indexPath = path.join(require('electron').app.getAppPath(), 'dist', 'index.html') } catch (_) {}
  if (indexPath && sameLocalPath(url, indexPath)) return true
  try { return getBlankPagePaths().some(candidate => sameLocalPath(url, candidate)) } catch (_) { return false }
}

class TabManager {
  constructor(mainWindow, isDev = false) {
    this.mainWindow = mainWindow
    this.isDev = isDev
    this.core = createWorkspaceTabState()
    this.nativeViews = new Map()
    this.activationWaiters = new Map()
    this.navigationWaiters = new Map()
    this.mountedTabId = 'home-tab'
    this.destroyed = false
    this.terminalCleanupAttempts = 0
    this.tabBarHeight = 40
    this.audioPlayerHeight = 80
    this.resizeHandler = () => this.updateAllTabBounds()
    if (mainWindow) mainWindow.on('resize', this.resizeHandler)
    this.send('tab-loaded', { tabId: 'home-tab', url: null })
    this.send('tab-activated', { tabId: 'home-tab' })
    this.emitState()
  }

  send(channel, payload) {
    if (!this.destroyed && this.mainWindow && !this.mainWindow.isDestroyed()) this.mainWindow.webContents.send(channel, payload)
  }

  emitState() { this.send('tab-state-changed', this.core.snapshot()) }

  createBlankTarget() {
    const paths = getBlankPagePaths()
    const fs = require('fs')
    const blank = paths.find(candidate => fs.existsSync(candidate)) || paths[0]
    return pathToFileURL(blank).href
  }

  async createTab(url, title = '新标签页') {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    if (url === undefined || url === null) {
      let startPageId = null
      try {
        const added = this.core.addStartPage({ title })
        if (!added.ok || !added.tabId) return { success: false, error: added.code || 'TAB_CREATE_FAILED' }
        startPageId = added.tabId
        const activated = await this.setActiveTab(startPageId)
        if (this.destroyed) throw new Error('TAB_MANAGER_DESTROYED')
        if (!activated.success) throw new Error(activated.error || 'TAB_ACTIVATION_FAILED')
        return { success: true, tabId: startPageId }
      } catch (error) {
        if (startPageId) {
          const discarded = this.core.discardTab(startPageId)
          if (discarded.ok) {
            try { this.emitState() } catch (_) {}
          }
        }
        const message = error instanceof Error ? error.message : String(error)
        return { success: false, error: message }
      }
    }
    const tabId = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    let view = null
    let targetUrl = url
    let coreAdded = false
    try {
      view = new BrowserView({ webPreferences: { nodeIntegration: false, contextIsolation: true, webSecurity: true } })
      this.nativeViews.set(tabId, view)
      if (targetUrl && !isAllowedTabUrl(targetUrl, this.isDev)) { try { shell.openExternal(targetUrl) } catch (_) {}; targetUrl = null }
      if (!targetUrl) targetUrl = this.createBlankTarget()
      view.webContents.on('will-navigate', (event, navigationUrl) => {
        if (this.destroyed || !this.nativeViews.has(tabId) || view.webContents.isDestroyed()) return
        if (!isAllowedTabUrl(navigationUrl, this.isDev)) { try { shell.openExternal(navigationUrl) } catch (_) {}; event.preventDefault() }
      })
      view.webContents.setWindowOpenHandler(({ url: openUrl }) => {
        if (this.destroyed || !this.nativeViews.has(tabId) || view.webContents.isDestroyed()) return { action: 'deny' }
        try { shell.openExternal(openUrl) } catch (_) {}
        return { action: 'deny' }
      })
      view.webContents.on('page-title-updated', (_event, nextTitle) => {
        if (this.destroyed || !this.nativeViews.has(tabId) || view.webContents.isDestroyed()) return
        const result = this.core.setTabMetadata(tabId, { title: nextTitle })
        if (result.ok) { this.send('tab-title-updated', { tabId, title: nextTitle }); this.emitState() }
      })
      view.webContents.on('did-finish-load', () => {
        if (this.destroyed || !this.nativeViews.has(tabId) || view.webContents.isDestroyed()) return
        this.send('tab-loaded', { tabId, url: targetUrl })
      })
      const loaded = view.webContents.loadURL(targetUrl)
      if (loaded && typeof loaded.then === 'function') await loaded
      if (this.destroyed) throw new Error('TAB_MANAGER_DESTROYED')
      const added = this.core.addBrowserTab({ id: tabId, title, url: targetUrl })
      if (!added.ok) throw new Error(added.code || 'TAB_CREATE_FAILED')
      coreAdded = true
      const activated = await this.setActiveTab(tabId)
      if (!activated.success) throw new Error(activated.error || 'TAB_ACTIVATION_FAILED')
      return { success: true, tabId }
    } catch (error) {
      let cleanupError = null
      if (view) {
        try { if (!view.webContents.isDestroyed()) view.webContents.destroy() } catch (cleanup) { cleanupError = cleanup }
        if (view.webContents.isDestroyed()) this.nativeViews.delete(tabId)
      }
      if (coreAdded && (!view || view.webContents.isDestroyed())) this.core.discardTab(tabId)
      if (cleanupError) console.error('创建标签页清理失败:', cleanupError)
      const message = error instanceof Error ? error.message : String(error)
      return { success: false, error: cleanupError ? `${message}; cleanup failed` : message }
    }
  }

  restoreNative(tabId) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) throw new Error('MAIN_WINDOW_DESTROYED')
    const entry = this.core.snapshot().tabs.find(tab => tab.id === tabId)
    if (!entry) throw new Error('TAB_NOT_FOUND')
    if (entry.kind === 'home' || entry.kind === 'folder-route' || entry.kind === 'start-page') {
      for (const view of this.nativeViews.values()) this.mainWindow.removeBrowserView(view)
      this.mountedTabId = tabId
      return
    }
    const target = this.nativeViews.get(tabId)
    if (!target) throw new Error('TAB_NATIVE_VIEW_NOT_FOUND')
    for (const [id, view] of this.nativeViews) if (id !== tabId) this.mainWindow.removeBrowserView(view)
    this.mainWindow.setBrowserView(target)
    this.updateTabBounds(tabId)
    this.mountedTabId = tabId
  }

  async setActiveTab(tabId) {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    const request = this.core.requestActivate(tabId)
    if (!request.ok) return { success: false, error: request.code }
    return this.performActivation(request, tabId)
  }

  async performActivation(request, tabId) {
    if (!request?.ok || !Number.isInteger(request.opId)) return { success: false, error: request?.code || 'TAB_ACTIVATION_FAILED' }
    const opId = request.opId
    const previous = request.snapshot.activeTabId || 'home-tab'
    const target = request.snapshot.tabs.find(tab => tab.id === tabId)
    if (!target) return { success: false, error: 'TAB_NOT_FOUND' }
    this.cancelSupersededWaiters(opId)
    try {
      if (target.kind === 'browser-view') this.restoreNative(tabId)
      else this.clearNativeSurface(tabId)
      if (this.destroyed || this.core.snapshot().opId !== opId) return { success: false, error: 'STALE_TAB_ACTIVATION' }
      const phase = target.kind === 'browser-view' ? 'native-mounted' : 'native-surface-cleared'
      const ack = this.core.activationAck({ opId, tabId, phase })
      if (!ack.ok) return { success: false, error: ack.code }
      if (target.kind !== 'folder-route') {
        this.send('tab-activated', { tabId })
        this.emitState()
        return { success: true, opId }
      }
      this.emitState()
      const pending = this.createWaiter(this.activationWaiters, opId, 'FOLDER_ROUTE_READY_TIMEOUT', () => this.failFolderRoute({ tabId, opId, phase: 'activation', code: 'ROUTE_LOAD_FAILED' }))
      const action = (ack.actions || []).find(candidate => candidate.type === 'navigate-folder-route')
      if (!action) {
        this.settleWaiter(this.activationWaiters, opId, { success: false, error: 'FOLDER_ROUTE_ACTION_MISSING' })
        return pending
      }
      this.send('tab-action', action)
      return pending
    } catch (error) {
      if (this.core.snapshot().opId !== opId) return { success: false, error: 'STALE_TAB_ACTIVATION' }
      let restored = false
      try { this.restoreNative(previous); restored = this.nativeSurfaceMatches(previous) } catch (_) {}
      const failed = this.core.failActivation({ opId, tabId, code: error instanceof Error ? error.message : String(error), restoredTabId: previous, restoreFailed: !restored })
      this.emitState()
      const failure = { success: false, error: failed.code || 'TAB_ACTIVATION_FAILED' }
      this.settleWaiter(this.activationWaiters, opId, failure)
      return failure
    }
  }

  nativeSurfaceMatches(tabId) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return false
    if (this.mountedTabId !== tabId) return false
    const target = this.core.snapshot().tabs.find(tab => tab.id === tabId)
    if (!target) return false
    if (target.kind === 'browser-view') return this.nativeViews.has(tabId)
    return true
  }

  async closeTab(tabId) {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    const started = this.core.beginClose(tabId)
    if (!started.ok) return { success: false, error: started.code }
    const target = this.nativeViews.get(tabId)
    try {
      if (started.wasActive) {
        const activated = await this.setActiveTab(started.replacementTabId)
        if (!activated.success) throw new Error(activated.error || 'REPLACEMENT_ACTIVATION_FAILED')
      }
      if (target) {
        if (started.wasActive) this.mainWindow.removeBrowserView(target)
        await destroyBrowserContents(target.webContents)
      }
      this.nativeViews.delete(tabId)
      const committed = this.core.commitClose({ opId: started.opId, tabId })
      if (!committed.ok) return { success: false, error: committed.code }
      this.send('tab-closed', { tabId }); this.emitState()
      return { success: true, closed: true, activeTabId: committed.activeTabId }
    } catch (error) {
      if (target && target.webContents.isDestroyed()) {
        console.error('标签页销毁后报告异常，按已销毁收尾:', error)
        this.nativeViews.delete(tabId)
        const committed = this.core.commitClose({ opId: started.opId, tabId })
        if (committed.ok) { this.send('tab-closed', { tabId }); this.emitState(); return { success: true, closed: true, activeTabId: committed.activeTabId } }
      }
      const failed = this.core.failClose({ opId: started.opId, tabId, code: error instanceof Error ? error.message : String(error) })
      this.emitState()
      return { success: false, error: failed.code || 'TAB_CLOSE_FAILED' }
    }
  }

  navigateTab(tabId, url) {
    const view = this.nativeViews.get(tabId)
    if (!view) return { success: false, error: 'TAB_NOT_FOUND' }
    if (!isAllowedTabUrl(url, this.isDev)) { try { shell.openExternal(url) } catch (_) {}; return { success: false, error: 'TAB_URL_NOT_ALLOWED' } }
    const result = this.core.setTabMetadata(tabId, { url })
    if (!result.ok) return { success: false, error: result.code }
    view.webContents.loadURL(url).catch(() => {}); this.emitState(); return { success: true }
  }

  updateTabTitle(tabId, title) {
    const result = this.core.setTabMetadata(tabId, { title })
    if (result.ok) { this.send('tab-title-updated', { tabId, title }); this.emitState() }
    return result
  }

  updateTabBounds(tabId) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    const view = this.nativeViews.get(tabId)
    if (!view) return
    const bounds = this.mainWindow.getBounds()
    view.setBounds({ x: 0, y: this.tabBarHeight, width: bounds.width, height: bounds.height - this.tabBarHeight - this.audioPlayerHeight })
  }

  updateAllTabBounds() { const active = this.core.snapshot().activeTabId; if (active !== 'home-tab') this.updateTabBounds(active) }

  createWaiter(collection, opId, timeoutCode, onTimeout) {
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        const waiter = collection.get(opId)
        if (!waiter) return
        collection.delete(opId)
        Promise.resolve().then(() => typeof onTimeout === 'function' ? onTimeout() : undefined).catch(() => {}).finally(() => {
          resolve({ success: false, error: timeoutCode })
        })
      }, 10000)
      collection.set(opId, { resolve, timer })
    })
  }

  settleWaiter(collection, opId, result) {
    const waiter = collection.get(opId)
    if (!waiter) return false
    clearTimeout(waiter.timer)
    collection.delete(opId)
    waiter.resolve(result)
    return true
  }

  cancelSupersededWaiters(opId) {
    for (const pendingId of [...this.activationWaiters.keys()]) {
      if (pendingId !== opId) this.settleWaiter(this.activationWaiters, pendingId, { success: false, error: 'STALE_TAB_ACTIVATION' })
    }
    for (const pendingId of [...this.navigationWaiters.keys()]) {
      if (pendingId !== opId) this.settleWaiter(this.navigationWaiters, pendingId, { success: false, error: 'STALE_FOLDER_NAVIGATION' })
    }
  }

  clearNativeSurface(tabId) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) throw new Error('MAIN_WINDOW_DESTROYED')
    for (const view of this.nativeViews.values()) this.mainWindow.removeBrowserView(view)
    this.mountedTabId = tabId
  }

  async openFolderInTab(input) {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    if (!input || input.mode !== 'explicit-new-tab') return { success: false, error: 'INVALID_FOLDER_TAB_MODE' }
    const request = this.core.openFolder(input)
    if (!request.ok) return { success: false, error: request.code }
    return this.performActivation(request, request.tabId)
  }

  captureFolderTabState(input) {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    const target = this.core.snapshot().tabs.find(tab => tab.id === input?.tabId)
    if (!target || target.kind !== 'folder-route') return { success: false, error: 'FOLDER_TAB_NOT_FOUND' }
    const captured = this.core.captureState(input.tabId, input.state)
    return captured.ok ? { success: true, tabId: input.tabId } : { success: false, error: captured.code }
  }

  async navigateFolder(input) {
    if (this.destroyed) return { success: false, error: 'TAB_MANAGER_DESTROYED' }
    const result = this.core.navigateFolder(input.tabId, { folderId: input.folderId, pageId: input.pageId })
    if (!result.ok) return { success: false, error: result.code }
    const activation = result.actions?.find(action => action.type === 'clear-native-surface' || action.type === 'mount-browser-view')
    if (activation) return this.performActivation(result, result.tabId)
    const action = result.actions?.find(candidate => candidate.type === 'navigate-folder-route')
    if (!action) return { success: true, opId: result.opId, pending: true }
    this.cancelSupersededWaiters(result.opId)
    this.emitState()
    const pending = this.createWaiter(this.navigationWaiters, result.opId, 'FOLDER_NAVIGATION_TIMEOUT', () => this.failFolderRoute({ tabId: result.tabId, opId: result.opId, phase: 'navigation', code: 'ROUTE_LOAD_FAILED' }))
    this.send('tab-action', action)
    return pending
  }

  completeFolderRoute(input) {
    if (input?.phase === 'activation') {
      const result = this.core.routeReady(input)
      if (!result.ok) return { success: false, error: result.code }
      this.send('tab-activated', { tabId: result.tabId })
      this.emitState()
      this.settleWaiter(this.activationWaiters, input.opId, { success: true, opId: input.opId, tabId: input.tabId })
      return { success: true, tabId: input.tabId, opId: input.opId }
    }
    if (input?.phase === 'navigation') {
      const result = this.core.completeNavigation(input)
      if (!result.ok) return { success: false, error: result.code }
      this.emitState()
      this.settleWaiter(this.navigationWaiters, input.opId, { success: true, opId: input.opId, tabId: input.tabId })
      return { success: true, tabId: input.tabId, opId: input.opId }
    }
    return { success: false, error: 'INVALID_FOLDER_ROUTE_PHASE' }
  }

  async failFolderRoute(input) {
    if (!['ROUTE_NOT_FOUND', 'ROUTE_MISMATCH', 'ROUTE_LOAD_FAILED'].includes(input?.code)) return { success: false, error: 'INVALID_ROUTE_FAILURE_CODE' }
    if (input.phase === 'activation') {
      const failed = this.core.failActivation({ opId: input.opId, tabId: input.tabId, code: input.code })
      if (failed.code === 'STALE_ACTIVATION_FAILURE') return { success: false, error: failed.code }
      this.settleWaiter(this.activationWaiters, input.opId, { success: false, error: input.code })
      this.emitState()
      const fallbackTabId = failed.activeTabId || this.core.snapshot().activeTabId || 'home-tab'
      if (fallbackTabId !== input.tabId) {
        const rollback = await this.setActiveTab(fallbackTabId)
        return rollback.success ? { success: true, rolledBack: true, error: input.code } : { success: false, rolledBack: false, error: rollback.error || input.code }
      }
      try { this.restoreNative(fallbackTabId) } catch (_) {}
      return { success: true, rolledBack: true, error: input.code }
    }
    if (input.phase === 'navigation') {
      const failed = this.core.failNavigation({ opId: input.opId, tabId: input.tabId, code: input.code })
      if (failed.code === 'STALE_NAVIGATION_FAILURE') return { success: false, error: failed.code }
      this.settleWaiter(this.navigationWaiters, input.opId, { success: false, error: input.code })
      this.emitState()
      const rollback = await this.setActiveTab(input.tabId)
      return rollback.success ? { success: true, rolledBack: true, error: input.code } : { success: false, rolledBack: false, error: rollback.error || input.code }
    }
    return { success: false, error: 'INVALID_FOLDER_ROUTE_PHASE' }
  }

  getAllTabs() {
    const snapshot = this.core.snapshot()
    return snapshot.tabs.map(tab => ({ id: tab.id, url: tab.url, title: tab.title, isHome: tab.kind === 'home' }))
  }

  getTabSnapshot() {
    const snapshot = this.core.snapshot()
    return { tabs: snapshot.tabs, activeTabId: snapshot.activeTabId, pendingTabId: snapshot.pendingTabId, activeSurfaceStatus: snapshot.activeSurfaceStatus, revision: snapshot.revision, opId: snapshot.opId }
  }

  getActiveTabId() { return this.core.snapshot().activeTabId || 'home-tab' }

  destroy() {
    if (!this.destroyed) {
      this.destroyed = true
      if (this.mainWindow && typeof this.mainWindow.removeListener === 'function') this.mainWindow.removeListener('resize', this.resizeHandler)
    }
    this.terminalCleanupAttempts += 1
    for (const opId of [...this.activationWaiters.keys()]) this.settleWaiter(this.activationWaiters, opId, { success: false, error: 'TAB_MANAGER_DESTROYED' })
    for (const opId of [...this.navigationWaiters.keys()]) this.settleWaiter(this.navigationWaiters, opId, { success: false, error: 'TAB_MANAGER_DESTROYED' })
    let firstError = null
    const canRemoveViews = Boolean(this.mainWindow && !this.mainWindow.isDestroyed())
    for (const [tabId, view] of this.nativeViews) {
      let detached = !canRemoveViews
      if (canRemoveViews) {
        try {
          this.mainWindow.removeBrowserView(view)
          detached = true
        } catch (error) {
          if (!firstError) firstError = error
        }
      }
      try { if (!view.webContents.isDestroyed()) view.webContents.destroy() } catch (error) { if (!firstError) firstError = error }
      if (view.webContents.isDestroyed() && detached) this.nativeViews.delete(tabId)
    }
    this.mountedTabId = null
    try { this.core.destroyState() } catch (error) { if (!firstError) firstError = error }
    if (firstError && !this.terminalCleanupError) this.terminalCleanupError = firstError
    return firstError
  }
}

let tabManagerInstance = null
const retiredManagers = new Set()
function drainRetiredManagers() {
  const remaining = []
  for (const manager of retiredManagers) {
    manager.destroy()
    if (manager.nativeViews.size === 0) retiredManagers.delete(manager)
    else remaining.push(manager)
  }
  return { remaining: remaining.length }
}
function getTabManager(mainWindow, isDev) { if (!tabManagerInstance) tabManagerInstance = new TabManager(mainWindow, isDev); return tabManagerInstance }
function resetTabManager() {
  if (!tabManagerInstance) return
  const retired = tabManagerInstance
  retired.destroy()
  if (retired.nativeViews.size > 0) retiredManagers.add(retired)
  tabManagerInstance = null
}

module.exports = { getTabManager, resetTabManager, drainRetiredManagers, isAllowedTabUrl }
