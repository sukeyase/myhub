'use strict'

const { app, BrowserView, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')
const { sameLocalPath } = require('../utils/validate-sender-frame')
const { isAllowedExternalHttpUrl } = require('../utils/external-url-policy')
const { createWorkspaceTabState } = require('./workspace-tab-state')

const ROUTE_TIMEOUT_MS = 10000
const DESTROY_TIMEOUT_MS = 2000
const ROUTE_FAILURE_CODES = new Set(['ROUTE_NOT_FOUND', 'ROUTE_MISMATCH', 'ROUTE_LOAD_FAILED'])
let currentManager = null
const retiredManagers = new Set()

function blankPagePaths() {
  const appPath = app.getAppPath()
  return [
    path.join(appPath, 'public', 'html', 'blank-tab.html'),
    path.join(appPath, 'html', 'blank-tab.html'),
    path.join(__dirname, '..', '..', 'html', 'blank-tab.html'),
  ]
}

function isAllowedTabUrl(url, isDev) {
  if (typeof url !== 'string' || !url) return false
  let parsed
  try { parsed = new URL(url) } catch { return false }
  if (isDev) {
    if (parsed.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(parsed.hostname) || parsed.port !== '5173') return false
    return parsed.username === '' && parsed.password === ''
  }
  if (parsed.protocol !== 'file:') return false
  const allowedPaths = [path.join(app.getAppPath(), 'dist', 'index.html'), ...blankPagePaths()]
  return allowedPaths.some(candidate => sameLocalPath(url, candidate))
}

function failure(error) {
  return { success: false, error: error instanceof Error ? error.message : String(error) }
}

function fromCore(result) {
  if (!result.ok) return failure(result.code)
  const output = { success: true }
  for (const key of ['tabId', 'opId', 'activeTabId', 'routeKey']) {
    if (result[key] !== undefined) output[key] = result[key]
  }
  return output
}

/** The core owns identities, ordering, routes, snapshots and operation tokens.
 * This adapter owns native surfaces and waits for the renderer to confirm each
 * folder route before treating its activation or navigation as committed. */
class TabManager {
  constructor(mainWindow, isDev) {
    this.mainWindow = mainWindow
    this.isDev = isDev
    this.core = createWorkspaceTabState()
    this.nativeViews = new Map()
    this.nativeContents = new Map()
    this.mountedView = null
    this.nativeHandlers = new Map()
    this.routeWaiters = new Map()
    this.destructionWaiters = new Map()
    this.destroyed = false
    this.nativeSequence = 0
    this.terminalCleanupError = null
    this.onResize = () => this.updateBounds()
    this.onWindowClosed = () => retireManager(this)
    if (mainWindow) {
      mainWindow.on('resize', this.onResize)
      if (typeof mainWindow.once === 'function') mainWindow.once('closed', this.onWindowClosed)
      else mainWindow.on('closed', this.onWindowClosed)
    }
    this.send('tab-loaded', { tabId: 'home-tab', url: null })
    this.send('tab-activated', { tabId: 'home-tab' })
    this.publish()
  }

  windowIsAlive() { return this.mainWindow && !this.mainWindow.isDestroyed() }

  send(channel, payload) {
    if (this.destroyed || !this.windowIsAlive()) return
    const contents = this.mainWindow.webContents
    if (contents && (!contents.isDestroyed || !contents.isDestroyed())) contents.send(channel, payload)
  }

  publish() { this.send('tab-state-changed', this.core.snapshot()) }
  getTabSnapshot() { return this.core.snapshot() }
  getAllTabs() { return this.getTabSnapshot().tabs }
  getActiveTabId() { return this.getTabSnapshot().activeTabId }
  findTab(tabId) { return this.getAllTabs().find(tab => tab.id === tabId) }

  createBlankTarget() {
    const candidates = blankPagePaths()
    return pathToFileURL(candidates.find(candidate => fs.existsSync(candidate)) || candidates[0]).href
  }

  openExternal(url) {
    if (!isAllowedExternalHttpUrl(url)) return
    try {
      const opened = shell.openExternal(url.trim())
      if (opened && typeof opened.catch === 'function') opened.catch(error => console.error('打开外部链接失败:', error))
    } catch (error) { console.error('打开外部链接失败:', error) }
  }

  ownView(tabId) {
    const view = new BrowserView({
      webPreferences: { nodeIntegration: false, contextIsolation: true, webSecurity: true },
    })
    const contents = view.webContents
    // Retain the owner before any operation that can throw or defer.
    this.nativeViews.set(tabId, view)
    this.nativeContents.set(tabId, contents)
    const loaded = () => {
      if (this.destroyed || this.nativeViews.get(tabId) !== view || !this.findTab(tabId)) return
      const url = typeof view.webContents.getURL === 'function' ? view.webContents.getURL() : this.findTab(tabId).url
      this.core.setTabMetadata(tabId, { url })
      this.send('tab-loaded', { tabId, url })
      this.publish()
    }
    const titled = (_event, title) => {
      if (this.nativeViews.get(tabId) === view) this.updateTabTitle(tabId, title)
    }
    const navigating = (event, url) => {
      if (!isAllowedTabUrl(url, this.isDev)) {
        event.preventDefault()
        if (!this.destroyed) this.openExternal(url)
      }
    }
    this.nativeHandlers.set(tabId, { loaded, titled, navigating })
    view.webContents.on('did-finish-load', loaded)
    view.webContents.on('page-title-updated', titled)
    view.webContents.on('will-navigate', navigating)
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (!this.destroyed && !isAllowedTabUrl(url, this.isDev)) this.openExternal(url)
      return { action: 'deny' }
    })
    return view
  }

  removeViewListeners(tabId, view) {
    const handlers = this.nativeHandlers.get(tabId)
    if (!handlers) return
    const contents = this.nativeContents.get(tabId) || view.webContents
    contents.removeListener('did-finish-load', handlers.loaded)
    contents.removeListener('page-title-updated', handlers.titled)
    contents.removeListener('will-navigate', handlers.navigating)
    this.nativeHandlers.delete(tabId)
  }

  clearNativeSurface() {
    if (!this.windowIsAlive()) throw new Error('MAIN_WINDOW_DESTROYED')
    for (const view of this.nativeViews.values()) this.mainWindow.removeBrowserView(view)
    this.mountedView = null
  }

  mountSurface(tabId) {
    const tab = this.findTab(tabId)
    if (!tab) throw new Error('TAB_NOT_FOUND')
    this.clearNativeSurface()
    if (tab.kind !== 'browser-view') return
    const view = this.nativeViews.get(tabId)
    if (!view || view.webContents.isDestroyed()) throw new Error('TAB_NATIVE_VIEW_NOT_FOUND')
    this.mainWindow.setBrowserView(view)
    this.mountedView = view
    this.updateBounds(tabId)
  }

  restoreNative(tabId) {
    this.mountSurface(tabId)
    return this.nativeSurfaceMatches(tabId)
  }

  nativeSurfaceMatches(tabId) {
    if (!this.windowIsAlive()) return false
    const tab = this.findTab(tabId)
    if (!tab) return false
    const mounted = typeof this.mainWindow.getBrowserViews === 'function'
      ? this.mainWindow.getBrowserViews()
      : this.mountedView ? [this.mountedView] : []
    if (tab.kind !== 'browser-view') return mounted.length === 0
    const view = this.nativeViews.get(tabId)
    return !!view && !view.webContents.isDestroyed() && mounted.length === 1 && mounted[0] === view
  }

  updateTabBounds(tabId) { this.updateBounds(tabId) }
  updateAllTabBounds() {
    for (const tabId of this.nativeViews.keys()) this.updateBounds(tabId)
  }

  updateBounds(tabId = this.getActiveTabId()) {
    if (this.destroyed || !this.windowIsAlive()) return
    const view = this.nativeViews.get(tabId)
    if (!view || view.webContents.isDestroyed()) return
    const { width, height } = this.mainWindow.getBounds()
    view.setBounds({ x: 0, y: 40, width: Math.max(0, width), height: Math.max(0, height - 40 - 80) })
  }

  updateTabTitle(tabId, title) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const result = this.core.setTabMetadata(tabId, { title })
    if (result.ok) {
      this.send('tab-title-updated', { tabId, title })
      this.publish()
    }
    return fromCore(result)
  }

  async createTab(url, title = '新标签页') {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (url === undefined || url === null) {
      const added = this.core.addStartPage({ title })
      if (!added.ok) return fromCore(added)
      const activated = await this.setActiveTab(added.tabId)
      if (!activated.success) {
        if (!this.destroyed && this.getActiveTabId() !== added.tabId) {
          this.core.discardTab(added.tabId)
          this.publish()
        }
        return activated
      }
      this.send('tab-loaded', { tabId: added.tabId, url: null })
      return { success: true, tabId: added.tabId }
    }
    if (!isAllowedTabUrl(url, this.isDev)) {
      this.openExternal(url)
      url = this.createBlankTarget()
    }
    const tabId = `native-tab-${++this.nativeSequence}`
    try {
      const view = this.ownView(tabId)
      await view.webContents.loadURL(url)
      if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
      const added = this.core.addBrowserTab({ id: tabId, title, url })
      if (!added.ok) throw new Error(added.code)
      const activated = await this.setActiveTab(tabId)
      if (!activated.success) throw new Error(activated.error)
      this.send('tab-loaded', { tabId, url })
      return { success: true, tabId }
    } catch (error) {
      const cleanup = this.tryDestroyView(tabId)
      if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
      if (!this.destroyed && this.getActiveTabId() !== tabId) this.core.discardTab(tabId)
      if (!this.destroyed) this.publish()
      return failure(`${error.message || 'TAB_CREATE_FAILED'}${cleanup.error || !cleanup.destroyed ? '; cleanup failed' : ''}`)
    }
  }

  settleRoute(waiter, result) {
    if (this.routeWaiters.get(waiter.opId) !== waiter) return
    clearTimeout(waiter.timer)
    this.routeWaiters.delete(waiter.opId)
    waiter.resolve(result)
  }

  cancelSupersededRoutes(opId) {
    for (const waiter of this.routeWaiters.values()) {
      if (waiter.opId !== opId) this.settleRoute(waiter, failure(waiter.phase === 'activation' ? 'STALE_TAB_ACTIVATION' : 'STALE_FOLDER_NAVIGATION'))
    }
  }

  waitForRoute(action, previousTabId, restoreAttempt = false) {
    if (!action) return Promise.resolve(failure('FOLDER_ROUTE_ACTION_MISSING'))
    const existing = this.routeWaiters.get(action.opId)
    if (existing) return existing.promise
    let resolve
    const promise = new Promise(done => { resolve = done })
    const waiter = {
      tabId: action.tabId, opId: action.opId, phase: action.phase,
      routeKey: `${action.route.pageId}:${action.route.folderId}`,
      previousTabId, restoreAttempt, promise, resolve, timer: null,
    }
    this.routeWaiters.set(waiter.opId, waiter)
    waiter.timer = setTimeout(() => {
      const code = waiter.phase === 'activation' ? 'FOLDER_ROUTE_READY_TIMEOUT' : 'FOLDER_NAVIGATION_TIMEOUT'
      void this.rollbackRoute(waiter, code, 'ROUTE_LOAD_FAILED')
    }, ROUTE_TIMEOUT_MS)
    this.publish()
    this.send('tab-action', action)
    return promise
  }

  async performActivation(request, previousTabId, restoreAttempt = false) {
    if (!request.ok) return fromCore(request)
    this.cancelSupersededRoutes(request.opId)
    const action = request.actions?.find(item => item.type === 'mount-browser-view' || item.type === 'clear-native-surface')
    if (!action) return failure('TAB_ACTIVATION_FAILED')
    const { tabId, opId } = action
    try {
      this.mountSurface(tabId)
      if (!this.nativeSurfaceMatches(tabId)) throw new Error('TAB_ACTIVATION_FAILED')
      const tab = this.findTab(tabId)
      const ack = this.core.activationAck({ tabId, opId, phase: tab.kind === 'browser-view' ? 'native-mounted' : 'native-surface-cleared' })
      if (!ack.ok) return fromCore(ack)
      const route = ack.actions?.find(item => item.type === 'navigate-folder-route')
      if (route) return this.waitForRoute(route, previousTabId, restoreAttempt)
      this.send('tab-activated', { tabId })
      this.publish()
      return { success: true, tabId, opId }
    } catch (error) {
      let restoreFailed = false
      try { this.mountSurface(previousTabId) } catch { restoreFailed = true }
      const failed = this.core.failActivation({ tabId, opId, code: error.message || 'TAB_ACTIVATION_FAILED', restoredTabId: previousTabId, restoreFailed })
      this.publish()
      return fromCore(failed)
    }
  }

  async setActiveTab(tabId, restoreAttempt = false) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const previousTabId = this.getActiveTabId()
    return this.performActivation(this.core.requestActivate(tabId), previousTabId, restoreAttempt)
  }

  async openFolderInTab(input) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const previousTabId = this.getActiveTabId()
    const opened = this.core.openFolder(input)
    if (!opened.ok) return fromCore(opened)
    const waiting = opened.actions?.find(action => action.type === 'await-folder-navigation')
    if (waiting) return this.routeWaiters.get(waiting.opId)?.promise || failure('STALE_FOLDER_NAVIGATION')
    return this.performActivation(opened, previousTabId)
  }

  captureFolderTabState({ tabId, state } = {}) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (this.findTab(tabId)?.kind !== 'folder-route') return failure('FOLDER_TAB_NOT_FOUND')
    // The direct ACK leaves the renderer's current capture owner valid. The
    // next operation publishes the core's complete, newly revised snapshot.
    return fromCore(this.core.captureState(tabId, state))
  }

  async navigateFolder({ tabId, folderId, pageId } = {}) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const previousTabId = this.getActiveTabId()
    const result = this.core.navigateFolder(tabId, { folderId, pageId })
    if (!result.ok) return fromCore(result)
    const waiting = result.actions?.find(action => action.type === 'await-folder-navigation')
    if (waiting) return this.routeWaiters.get(waiting.opId)?.promise || failure('STALE_FOLDER_NAVIGATION')
    if (result.actions?.some(action => action.type === 'clear-native-surface' || action.type === 'mount-browser-view')) return this.performActivation(result, previousTabId)
    this.cancelSupersededRoutes(result.opId)
    return this.waitForRoute(result.actions?.find(action => action.type === 'navigate-folder-route'), previousTabId)
  }

  completeFolderRoute(input = {}) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (!['activation', 'navigation'].includes(input.phase)) return failure('INVALID_FOLDER_ROUTE_PHASE')
    const waiter = this.routeWaiters.get(input.opId)
    if (!waiter || waiter.tabId !== input.tabId || waiter.phase !== input.phase) return failure(input.phase === 'navigation' ? 'STALE_NAVIGATION' : 'STALE_ROUTE_READY')
    const result = input.phase === 'activation' ? this.core.routeReady(input) : this.core.completeNavigation(input)
    if (!result.ok) return fromCore(result)
    if (input.phase === 'activation') this.send('tab-activated', { tabId: input.tabId })
    this.publish()
    this.settleRoute(waiter, fromCore(result))
    return fromCore(result)
  }

  async rollbackRoute(waiter, publicCode, coreCode = publicCode) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (this.routeWaiters.get(waiter.opId) !== waiter) return failure(waiter.phase === 'navigation' ? 'STALE_NAVIGATION_FAILURE' : 'STALE_ACTIVATION_FAILURE')
    const input = { tabId: waiter.tabId, opId: waiter.opId, code: coreCode }
    // A rollback has its own bounded renderer ACK. If that attempt also fails,
    // leave the surface explicitly unknown instead of retrying indefinitely.
    if (waiter.restoreAttempt) {
      const failed = this.core.failActivation({ ...input, restoreFailed: true })
      this.settleRoute(waiter, failure(failed.code))
      this.publish()
      return { success: false, rolledBack: false, error: failed.code }
    }
    const result = waiter.phase === 'activation' ? this.core.failActivation(input) : this.core.failNavigation(input)
    if (result.code !== coreCode) return fromCore(result)
    this.settleRoute(waiter, failure(publicCode))
    const restored = await this.setActiveTab(waiter.previousTabId, true)
    return restored.success
      ? { success: true, rolledBack: true, error: publicCode }
      : { success: false, rolledBack: false, error: restored.error || 'ACTIVATION_RESTORE_FAILED' }
  }

  async failFolderRoute(input = {}) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (!['activation', 'navigation'].includes(input.phase)) return failure('INVALID_FOLDER_ROUTE_PHASE')
    if (!ROUTE_FAILURE_CODES.has(input.code)) return failure('INVALID_ROUTE_FAILURE_CODE')
    const waiter = this.routeWaiters.get(input.opId)
    if (!waiter || waiter.tabId !== input.tabId || waiter.phase !== input.phase) return failure(input.phase === 'navigation' ? 'STALE_NAVIGATION_FAILURE' : 'STALE_ACTIVATION_FAILURE')
    return this.rollbackRoute(waiter, input.code)
  }

  /** Never drop a live owner just because destroy() was called or threw. */
  tryDestroyView(tabId) {
    const view = this.nativeViews.get(tabId)
    if (!view) return { destroyed: true, error: null }
    const contents = this.nativeContents.get(tabId) || view.webContents
    let error = null
    try {
      if (this.windowIsAlive()) this.mainWindow.removeBrowserView(view)
      if (this.mountedView === view) this.mountedView = null
    } catch (caught) { error = caught }
    this.removeViewListeners(tabId, view)
    try {
      if (!contents.isDestroyed()) contents.destroy()
    } catch (caught) { error = error || caught }
    const destroyed = contents.isDestroyed()
    if (destroyed && this.nativeViews.get(tabId) === view) {
      this.nativeViews.delete(tabId)
      this.nativeContents.delete(tabId)
    }
    return { destroyed, error }
  }

  disposeView(tabId) {
    const view = this.nativeViews.get(tabId)
    if (!view) return Promise.resolve({ success: true })
    const contents = this.nativeContents.get(tabId) || view.webContents
    return new Promise(resolve => {
      let timer
      let settled = false
      const finish = result => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        contents.removeListener('destroyed', destroyed)
        this.destructionWaiters.delete(tabId)
        if (contents.isDestroyed() && this.nativeViews.get(tabId) === view) {
          this.nativeViews.delete(tabId)
          this.nativeContents.delete(tabId)
        }
        resolve(result)
      }
      const destroyed = () => {
        if (contents.isDestroyed()) finish({ success: true })
      }
      contents.on('destroyed', destroyed)
      this.destructionWaiters.set(tabId, finish)
      const disposed = this.tryDestroyView(tabId)
      if (disposed.error) finish(failure(disposed.error))
      else if (disposed.destroyed) finish({ success: true })
      else if (!settled) timer = setTimeout(() => finish(failure('TAB_NATIVE_DESTROY_INCOMPLETE')), DESTROY_TIMEOUT_MS)
    })
  }

  async closeTab(tabId) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const closing = this.core.beginClose(tabId)
    if (!closing.ok) return fromCore(closing)
    for (const waiter of this.routeWaiters.values()) {
      if (waiter.tabId === tabId) this.settleRoute(waiter, failure('TAB_CLOSED'))
    }
    if (closing.wasActive) {
      const activated = await this.setActiveTab(closing.replacementTabId)
      if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
      if (!activated.success) {
        this.core.failClose({ tabId, opId: closing.opId, code: activated.error || 'REPLACEMENT_ACTIVATION_FAILED' })
        this.publish()
        return activated
      }
    }
    const disposed = await this.disposeView(tabId)
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    if (!disposed.success) {
      this.core.failClose({ tabId, opId: closing.opId, code: disposed.error })
      this.publish()
      return disposed
    }
    const committed = this.core.commitClose({ tabId, opId: closing.opId })
    if (!committed.ok) return fromCore(committed)
    this.send('tab-closed', { tabId })
    this.publish()
    return { success: true, tabId, closed: true, activeTabId: this.getActiveTabId() }
  }

  navigateTab(tabId, url) {
    if (this.destroyed) return failure('TAB_MANAGER_DESTROYED')
    const view = this.nativeViews.get(tabId)
    if (!view || !this.findTab(tabId) || view.webContents.isDestroyed()) return failure('TAB_NOT_FOUND')
    if (!isAllowedTabUrl(url, this.isDev)) {
      this.openExternal(url)
      return failure('TAB_URL_NOT_ALLOWED')
    }
    try {
      const loading = view.webContents.loadURL(url)
      if (loading && typeof loading.catch === 'function') loading.catch(error => {
        if (!this.destroyed) console.error('标签页导航失败:', error)
      })
      this.core.setTabMetadata(tabId, { url })
      this.publish()
      return { success: true }
    } catch (error) { return failure(error) }
  }

  destroy() {
    if (!this.destroyed) {
      this.destroyed = true
      if (this.mainWindow) {
        this.mainWindow.removeListener('resize', this.onResize)
        this.mainWindow.removeListener('closed', this.onWindowClosed)
      }
      for (const waiter of this.routeWaiters.values()) this.settleRoute(waiter, failure('TAB_MANAGER_DESTROYED'))
      for (const finish of this.destructionWaiters.values()) finish(failure('TAB_MANAGER_DESTROYED'))
      this.core.destroyState()
    }
    for (const tabId of this.nativeViews.keys()) {
      const result = this.tryDestroyView(tabId)
      if (result.error && !this.terminalCleanupError) this.terminalCleanupError = result.error
    }
    if (this.nativeViews.size) retiredManagers.add(this)
    else retiredManagers.delete(this)
  }
}

function retireManager(manager) {
  if (currentManager === manager) currentManager = null
  manager.destroy()
}

function getTabManager(mainWindow, isDev) {
  if (currentManager && (currentManager.destroyed || currentManager.mainWindow !== mainWindow)) retireManager(currentManager)
  if (!currentManager) currentManager = new TabManager(mainWindow, isDev)
  return currentManager
}

function resetTabManager() {
  if (currentManager) retireManager(currentManager)
}

function drainRetiredManagers() {
  for (const manager of retiredManagers) manager.destroy()
  return { remaining: retiredManagers.size }
}

module.exports = { getTabManager, resetTabManager, drainRetiredManagers, isAllowedTabUrl }
