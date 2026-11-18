'use strict'

const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/
const ALLOWED_PAGE_IDS = new Set(['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other'])
const TAB_KINDS = new Set(['home', 'browser-view', 'folder-route', 'start-page'])

function clone(value) {
  if (Array.isArray(value)) return value.map(clone)
  if (value && typeof value === 'object') {
    const output = {}
    for (const [key, child] of Object.entries(value)) output[key] = clone(child)
    return output
  }
  return value
}
function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) freeze(child)
  return Object.freeze(value)
}
function immutable(value) { return freeze(clone(value)) }
function validText(value) { return typeof value === 'string' && value.trim().length > 0 }
const STATE_KEYS = new Set(['selectionId', 'selectedIds', 'searchQuery', 'sortBy', 'pageIndex', 'expandedFolderIds', 'scrollTop', 'detail'])
const DETAIL_KEYS = new Set(['open', 'resourceId', 'pageIndex'])
const DEFAULT_STATE = Object.freeze({ selectionId: null, selectedIds: [], searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [], scrollTop: 0, detail: Object.freeze({ open: false, resourceId: null, pageIndex: 0 }) })
function plainObject(value) { return value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) }
function safeStringList(value) { return Array.isArray(value) && value.every(item => typeof item === 'string' && item.length <= 256) }
function normalizeState(value) {
  if (!plainObject(value) || Object.keys(value).some(key => !STATE_KEYS.has(key))) return null
  const defaults = { selectionId: null, selectedIds: [], searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [], scrollTop: 0, detail: { open: false, resourceId: null, pageIndex: 0 } }
  const state = { ...defaults, ...value }
  if (state.selectionId !== null && typeof state.selectionId !== 'string') return null
  if (!safeStringList(state.selectedIds) || !safeStringList(state.expandedFolderIds)) return null
  if (typeof state.searchQuery !== 'string' || typeof state.sortBy !== 'string') return null
  if (!Number.isInteger(state.pageIndex) || state.pageIndex < 0 || !Number.isFinite(state.scrollTop) || state.scrollTop < 0) return null
  if (!plainObject(state.detail) || Object.keys(state.detail).some(key => !DETAIL_KEYS.has(key))) return null
  if (typeof state.detail.open !== 'boolean' || (state.detail.resourceId !== null && typeof state.detail.resourceId !== 'string') || !Number.isInteger(state.detail.pageIndex) || state.detail.pageIndex < 0) return null
  return {
    selectionId: state.selectionId,
    selectedIds: [...state.selectedIds],
    searchQuery: state.searchQuery,
    sortBy: state.sortBy,
    pageIndex: state.pageIndex,
    expandedFolderIds: [...state.expandedFolderIds],
    scrollTop: state.scrollTop,
    detail: { open: state.detail.open, resourceId: state.detail.resourceId, pageIndex: state.detail.pageIndex },
  }
}
function folderInput(input) {
  if (!input || typeof input !== 'object') return { ok: false, code: 'INVALID_FOLDER_INPUT' }
  const { folderId, pageId } = input
  if (!validText(folderId) || !FOLDER_ID_RE.test(folderId)) return { ok: false, code: 'INVALID_FOLDER_ID' }
  if (!validText(pageId) || !ALLOWED_PAGE_IDS.has(pageId)) return { ok: false, code: 'INVALID_PAGE_ID' }
  return { ok: true, folderId, pageId, key: `${pageId}:${folderId}` }
}

function createWorkspaceTabState() {
  const tabs = new Map()
  const states = new Map()
  const pendingByKey = new Map()
  let revision = 0
  let opId = 0
  let sequence = 0
  let activeTabId = 'home-tab'
  let committed = { tabId: 'home-tab', kind: 'home' }
  let pendingActivation = null
  let pendingNavigation = null
  let closePending = null
  let destroyed = false
  let activeSurfaceStatus = 'confirmed'
  tabs.set('home-tab', { id: 'home-tab', kind: 'home', title: '主页', isHome: true, initialFolderKey: null, currentRouteKey: null, pendingRouteKey: null, route: null, url: null, pendingCreation: false })

  function snapshot() {
    return immutable({ revision, opId, activeTabId, pendingTabId: pendingActivation?.tabId || null, activeSurfaceStatus, tabs: Array.from(tabs.values()).map(tab => ({ id: tab.id, kind: tab.kind, title: tab.title, isHome: tab.isHome, initialFolderKey: tab.initialFolderKey, currentRouteKey: tab.currentRouteKey, pendingRouteKey: tab.pendingRouteKey, route: tab.route, url: tab.url || null, state: states.get(tab.id) || DEFAULT_STATE })) })
  }
  function result(fields = {}) { return immutable({ ...fields, ok: fields.ok !== false, snapshot: snapshot() }) }
  function bump() { revision += 1 }
  function nextTabId(prefix) { sequence += 1; return `${prefix}-${sequence}` }
  function beginActivation(tabId, previousOverride = null) {
    const target = tabs.get(tabId)
    if (!target) return { ok: false, code: 'TAB_NOT_FOUND' }
    if (pendingNavigation) {
      const reservation = pendingByKey.get(pendingNavigation.nextRouteKey)
      if (reservation?.mode === 'navigation' && reservation?.opId === pendingNavigation.opId) pendingByKey.delete(pendingNavigation.nextRouteKey)
      const navigatingTab = tabs.get(pendingNavigation.tabId)
      if (navigatingTab?.pendingRouteKey === pendingNavigation.nextRouteKey) navigatingTab.pendingRouteKey = null
      pendingNavigation = null
    }
    opId += 1
    const targetRouteKey = target.kind === 'folder-route' ? (target.pendingRouteKey || target.currentRouteKey) : null
    pendingActivation = { opId, tabId, kind: target.kind, phase: 'awaiting-native-ack', targetRouteKey, previous: previousOverride || { ...committed } }
    activeSurfaceStatus = 'pending'
    bump()
    const action = target.kind === 'browser-view' ? { type: 'mount-browser-view', tabId, opId } : { type: 'clear-native-surface', tabId, opId }
    return { ok: true, opId, actions: [action] }
  }
  function openFolder(input) {
    if (destroyed) return result({ ok: false, code: 'TAB_STATE_DESTROYED' })
    const checked = folderInput(input)
    if (!checked.ok) return result({ ok: false, code: checked.code })
    const mode = input.mode === undefined ? 'reuse-existing' : input.mode
    if (mode !== 'reuse-existing' && mode !== 'explicit-new-tab') return result({ ok: false, code: 'INVALID_FOLDER_TAB_MODE' })
    if (mode === 'reuse-existing') {
      const current = Array.from(tabs.values()).find(tab => tab.currentRouteKey === checked.key)
      if (current) return result({ ...beginActivation(current.id), tabId: current.id, routeKey: checked.key })
      const pending = pendingByKey.get(checked.key)
      if (pending && tabs.has(pending.tabId)) {
        if (pending.mode === 'navigation') return result({ tabId: pending.tabId, opId: pending.opId, routeKey: checked.key, actions: [{ type: 'await-folder-navigation', tabId: pending.tabId, opId: pending.opId, routeKey: checked.key }] })
        const activation = beginActivation(pending.tabId)
        pendingByKey.set(checked.key, { tabId: pending.tabId, opId: activation.opId, mode: 'activation' })
        return result({ ...activation, tabId: pending.tabId, routeKey: checked.key })
      }
    }
    const tabId = nextTabId('folder-tab')
    tabs.set(tabId, { id: tabId, kind: 'folder-route', title: checked.folderId, isHome: false, initialFolderKey: checked.key, currentRouteKey: null, pendingRouteKey: checked.key, route: { folderId: checked.folderId, pageId: checked.pageId }, url: null, pendingCreation: true })
    pendingByKey.set(checked.key, { tabId, opId: null, mode: 'activation' })
    const activation = beginActivation(tabId)
    pendingByKey.set(checked.key, { tabId, opId: activation.opId, mode: 'activation' })
    bump()
    return result({ ...activation, tabId, routeKey: checked.key })
  }
  function addBrowserTab(input = {}) {
    if (destroyed) return result({ ok: false, code: 'TAB_STATE_DESTROYED' })
    const tabId = validText(input.id) ? input.id : nextTabId('browser-tab')
    if (tabs.has(tabId)) return result({ ok: false, code: 'TAB_ID_EXISTS' })
    tabs.set(tabId, { id: tabId, kind: 'browser-view', title: validText(input.title) ? input.title : '新标签页', isHome: false, initialFolderKey: null, currentRouteKey: null, pendingRouteKey: null, route: null, url: validText(input.url) ? input.url : null, pendingCreation: false })
    bump()
    return result({ tabId })
  }
  function addStartPage(input = {}) {
    if (destroyed) return result({ ok: false, code: 'TAB_STATE_DESTROYED' })
    const tabId = validText(input.id) ? input.id : nextTabId('start-page')
    if (tabs.has(tabId)) return result({ ok: false, code: 'TAB_ID_EXISTS' })
    tabs.set(tabId, { id: tabId, kind: 'start-page', title: validText(input.title) ? input.title : '新标签页', isHome: false, initialFolderKey: null, currentRouteKey: null, pendingRouteKey: null, route: null, url: null, pendingCreation: false })
    bump()
    return result({ tabId })
  }
  function requestActivate(tabId) {
    if (closePending?.tabId === tabId) return result({ ok: false, code: 'TAB_CLOSE_PENDING' })
    return result(beginActivation(tabId))
  }
  function setTabMetadata(tabId, patch = {}) {
    const target = tabs.get(tabId)
    if (!target) return result({ ok: false, code: 'TAB_NOT_FOUND' })
    const keys = Object.keys(patch)
    if (keys.some(key => !['title', 'url'].includes(key))) return result({ ok: false, code: 'INVALID_TAB_METADATA' })
    if (Object.prototype.hasOwnProperty.call(patch, 'title') && !validText(patch.title)) return result({ ok: false, code: 'INVALID_TAB_TITLE' })
    if (Object.prototype.hasOwnProperty.call(patch, 'url') && patch.url !== null && typeof patch.url !== 'string') return result({ ok: false, code: 'INVALID_TAB_URL' })
    if (Object.prototype.hasOwnProperty.call(patch, 'title')) target.title = patch.title
    if (Object.prototype.hasOwnProperty.call(patch, 'url')) target.url = patch.url
    bump()
    return result({ tabId })
  }
  function validPending(input, code) { return pendingActivation && pendingActivation.opId === input.opId && pendingActivation.tabId === input.tabId ? null : result({ ok: false, code }) }
  function activationAck(input) {
    const stale = validPending(input, 'STALE_ACTIVATION_ACK')
    if (stale) return stale
    if (pendingActivation.phase !== 'awaiting-native-ack') return result({ ok: false, code: 'INVALID_ACTIVATION_PHASE' })
    const target = tabs.get(input.tabId)
    if (!target) return result({ ok: false, code: 'TAB_CLOSED' })
    if (target.kind === 'folder-route') {
      if (input.phase !== 'native-surface-cleared') return result({ ok: false, code: 'INVALID_FOLDER_ACK' })
      pendingActivation.phase = 'awaiting-route'
      return result({ tabId: target.id, opId: input.opId, actions: [{ type: 'navigate-folder-route', phase: 'activation', tabId: target.id, opId: input.opId, route: target.route }] })
    }
    if (target.kind === 'start-page' && input.phase !== 'native-surface-cleared') return result({ ok: false, code: 'INVALID_START_PAGE_ACK' })
    if (target.kind === 'home' && input.phase !== 'native-surface-cleared') return result({ ok: false, code: 'INVALID_HOME_ACK' })
    if (target.kind === 'browser-view' && input.phase !== 'native-mounted') return result({ ok: false, code: 'INVALID_BROWSER_ACK' })
    activeTabId = target.id; committed = { tabId: target.id, kind: target.kind }; activeSurfaceStatus = 'confirmed'; pendingActivation = null; bump()
    return result({ tabId: target.id, opId: input.opId })
  }
  function routeReady(input) {
    if (input.phase !== 'activation') return result({ ok: false, code: 'INVALID_ROUTE_READY_PHASE' })
    const stale = validPending(input, 'STALE_ROUTE_READY')
    if (stale) return stale
    const target = tabs.get(input.tabId)
    if (!target || target.kind !== 'folder-route' || pendingActivation.phase !== 'awaiting-route' || pendingActivation.targetRouteKey !== input.routeKey) return result({ ok: false, code: 'ROUTE_MISMATCH' })
    target.currentRouteKey = input.routeKey; target.pendingRouteKey = null; target.pendingCreation = false
    const reservation = pendingByKey.get(input.routeKey)
    if (reservation?.tabId === target.id && reservation?.opId === input.opId) pendingByKey.delete(input.routeKey)
    activeTabId = target.id; committed = { tabId: target.id, kind: target.kind }; activeSurfaceStatus = 'confirmed'; pendingActivation = null; bump()
    return result({ tabId: target.id, opId: input.opId, routeKey: input.routeKey })
  }
  function failActivation(input = {}) {
    const stale = validPending(input, 'STALE_ACTIVATION_FAILURE')
    if (stale) return stale
    const failed = pendingActivation; pendingActivation = null
    const restoredTabId = input.restoredTabId || failed.previous.tabId
    const fallback = tabs.has(restoredTabId) ? { tabId: restoredTabId, kind: tabs.get(restoredTabId).kind } : { tabId: 'home-tab', kind: 'home' }
    const target = tabs.get(failed.tabId)
    if (target && target.pendingCreation === true && failed.tabId !== fallback.tabId) {
      if (target.pendingRouteKey) {
        const reservation = pendingByKey.get(target.pendingRouteKey)
        if (reservation?.tabId === target.id && reservation?.opId === input.opId) pendingByKey.delete(target.pendingRouteKey)
      }
      tabs.delete(failed.tabId); states.delete(failed.tabId)
    }
    if (input.restoreFailed === true) { activeSurfaceStatus = 'unknown'; bump(); return result({ ok: false, code: 'ACTIVATION_RESTORE_FAILED', activeTabId, actions: [] }) }
    activeTabId = fallback.tabId; committed = fallback; activeSurfaceStatus = 'confirmed'; bump()
    return result({ ok: false, code: input.code || 'ACTIVATION_FAILED', activeTabId: fallback.tabId, actions: [{ type: 'restore-active', tabId: fallback.tabId }] })
  }
  function navigateFolder(tabId, input) {
    const checked = folderInput(input)
    if (!checked.ok) return result({ ok: false, code: checked.code })
    const target = tabs.get(tabId)
    if (!target || target.kind !== 'folder-route') return result({ ok: false, code: 'FOLDER_TAB_NOT_FOUND' })
    if (activeTabId !== tabId || committed.tabId !== tabId || committed.kind !== 'folder-route') return result({ ok: false, code: 'FOLDER_NOT_ACTIVE' })
    if (pendingActivation) return result({ ok: false, code: 'FOLDER_NATIVE_PENDING' })
    if (pendingNavigation && pendingNavigation.tabId !== tabId) return result({ ok: false, code: 'FOLDER_OPERATION_PENDING' })
    if (target.pendingCreation === true || !target.currentRouteKey) return result({ ok: false, code: 'FOLDER_NOT_COMMITTED' })
    const other = Array.from(tabs.values()).find(tab => tab.id !== tabId && tab.currentRouteKey === checked.key)
    if (other) {
      const activation = beginActivation(other.id)
      return result({ ...activation, tabId: other.id, routeKey: checked.key, actions: [...(activation.actions || []), { type: 'activate-existing-folder', tabId: other.id, opId: activation.opId, routeKey: checked.key }] })
    }
    const reserved = pendingByKey.get(checked.key)
    if (reserved && reserved.mode === 'navigation' && pendingNavigation && pendingNavigation.opId === reserved.opId && pendingNavigation.tabId === reserved.tabId && pendingNavigation.nextRouteKey === checked.key) {
      return result({ tabId: reserved.tabId, opId: reserved.opId, routeKey: checked.key, actions: [{ type: 'await-folder-navigation', tabId: reserved.tabId, opId: reserved.opId, routeKey: checked.key }] })
    }
    if (reserved && reserved.mode === 'activation') {
      const reservedTab = tabs.get(reserved.tabId)
      if (reservedTab?.pendingCreation === true && reservedTab.pendingRouteKey === checked.key) {
        const activation = beginActivation(reservedTab.id)
        pendingByKey.set(checked.key, { tabId: reservedTab.id, opId: activation.opId, mode: 'activation' })
        return result({ ...activation, tabId: reservedTab.id, routeKey: checked.key })
      }
      pendingByKey.delete(checked.key)
    }
    pendingActivation = null
    if (pendingNavigation) {
      const reservation = pendingByKey.get(pendingNavigation.nextRouteKey)
      if (reservation?.mode === 'navigation' && reservation?.tabId === pendingNavigation.tabId && reservation?.opId === pendingNavigation.opId) pendingByKey.delete(pendingNavigation.nextRouteKey)
      const navigatingTab = tabs.get(pendingNavigation.tabId)
      if (navigatingTab?.pendingRouteKey === pendingNavigation.nextRouteKey) navigatingTab.pendingRouteKey = null
    }
    opId += 1
    pendingNavigation = { opId, tabId, previousRouteKey: target.currentRouteKey, nextRouteKey: checked.key, previousRoute: target.route, nextRoute: { folderId: checked.folderId, pageId: checked.pageId } }
    target.pendingRouteKey = checked.key
    pendingByKey.set(checked.key, { tabId, opId, mode: 'navigation' })
    bump()
    return result({ tabId, opId, routeKey: checked.key, actions: [{ type: 'navigate-folder-route', phase: 'navigation', tabId, opId, route: pendingNavigation.nextRoute }] })
  }
  function completeNavigation(input) {
    if (input.phase !== 'navigation') return result({ ok: false, code: 'INVALID_ROUTE_READY_PHASE' })
    const target = tabs.get(input.tabId)
    if (!target || target.kind !== 'folder-route') return result({ ok: false, code: 'FOLDER_TAB_NOT_FOUND' })
    if (!pendingNavigation || pendingNavigation.opId !== input.opId || pendingNavigation.tabId !== input.tabId || pendingNavigation.nextRouteKey !== input.routeKey) return result({ ok: false, code: 'STALE_NAVIGATION' })
    target.currentRouteKey = input.routeKey; target.route = pendingNavigation.nextRoute
    if (target.pendingRouteKey === input.routeKey) target.pendingRouteKey = null
    const reservation = pendingByKey.get(input.routeKey)
    if (reservation?.tabId === target.id && reservation?.opId === input.opId) pendingByKey.delete(input.routeKey)
    pendingNavigation = null; bump()
    return result({ tabId: input.tabId, opId: input.opId, routeKey: input.routeKey })
  }
  function failNavigation(input = {}) {
    if (!pendingNavigation || pendingNavigation.opId !== input.opId || pendingNavigation.tabId !== input.tabId) return result({ ok: false, code: 'STALE_NAVIGATION_FAILURE' })
    const target = tabs.get(pendingNavigation.tabId)
    const reservation = pendingByKey.get(pendingNavigation.nextRouteKey)
    if (reservation?.mode === 'navigation' && reservation?.tabId === pendingNavigation.tabId && reservation?.opId === input.opId) pendingByKey.delete(pendingNavigation.nextRouteKey)
    if (target?.pendingRouteKey === pendingNavigation.nextRouteKey) target.pendingRouteKey = null
    pendingNavigation = null; bump()
    return result({ ok: false, code: input.code || 'NAVIGATION_FAILED', actions: [{ type: 'restore-active', tabId: input.tabId }] })
  }
  function captureState(tabId, value) {
    if (!tabs.has(tabId)) return result({ ok: false, code: 'TAB_NOT_FOUND' })
    const normalized = normalizeState(value)
    if (!normalized) return result({ ok: false, code: 'INVALID_STATE' })
    states.set(tabId, normalized); bump(); return result({ tabId })
  }
  function beginClose(tabId) {
    const target = tabs.get(tabId)
    if (!target) return result({ ok: false, code: 'TAB_NOT_FOUND' })
    if (target.isHome) return result({ ok: false, code: 'HOME_CANNOT_CLOSE' })
    if (closePending) return result({ ok: false, code: 'TAB_CLOSE_PENDING' })
    const order = Array.from(tabs.keys())
    const index = order.indexOf(tabId)
    const isPendingTarget = pendingActivation?.tabId === tabId
    const wasActive = activeTabId === tabId || isPendingTarget
    const replacementTabId = isPendingTarget
      ? (pendingActivation.previous?.tabId || 'home-tab')
      : activeTabId !== tabId ? activeTabId : (order[index - 1] || order[index + 1] || 'home-tab')
    if (isPendingTarget) {
      pendingActivation = null
      activeSurfaceStatus = 'confirmed'
    }
    opId += 1
    closePending = { opId, tabId, wasActive, replacementTabId }
    bump()
    return result({ opId, tabId, wasActive: closePending.wasActive, replacementTabId })
  }
  function commitClose(input = {}) {
    if (!closePending || closePending.opId !== input.opId || closePending.tabId !== input.tabId) return result({ ok: false, code: 'STALE_CLOSE' })
    const target = tabs.get(closePending.tabId)
    if (!target) { closePending = null; return result({ ok: false, code: 'TAB_CLOSED' }) }
    if (target.pendingRouteKey) {
      const reservation = pendingByKey.get(target.pendingRouteKey)
      if (reservation?.tabId === target.id) pendingByKey.delete(target.pendingRouteKey)
    }
    tabs.delete(target.id); states.delete(target.id); closePending = null; bump()
    return result({ tabId: input.tabId, activeTabId })
  }
  function failClose(input = {}) {
    if (!closePending || closePending.opId !== input.opId || closePending.tabId !== input.tabId) return result({ ok: false, code: 'STALE_CLOSE_FAILURE' })
    closePending = null; bump()
    return result({ ok: false, code: input.code || 'CLOSE_FAILED', tabId: input.tabId, activeTabId })
  }
  function discardTab(tabId) {
    if (!tabs.has(tabId) || tabId === 'home-tab') return result({ ok: false, code: 'TAB_NOT_FOUND' })
    if (activeTabId === tabId || committed.tabId === tabId) return result({ ok: false, code: 'TAB_ACTIVE' })
    const target = tabs.get(tabId)
    if (target.pendingRouteKey) {
      const reservation = pendingByKey.get(target.pendingRouteKey)
      if (reservation?.tabId === target.id) pendingByKey.delete(target.pendingRouteKey)
    }
    states.delete(tabId); tabs.delete(tabId); bump()
    return result({ tabId })
  }
  function destroyState() {
    destroyed = true; pendingActivation = null; pendingNavigation = null; closePending = null; pendingByKey.clear(); states.clear(); tabs.clear(); bump()
    return result({ ok: true })
  }
  function closeTab(tabId) {
    const target = tabs.get(tabId)
    if (!target) return result({ ok: false, code: 'TAB_NOT_FOUND' })
    if (target.isHome) return result({ ok: false, code: 'HOME_CANNOT_CLOSE' })
    if (pendingActivation?.tabId === tabId) pendingActivation = null
    if (pendingNavigation?.tabId === tabId) {
      const reservation = pendingByKey.get(pendingNavigation.nextRouteKey)
      if (reservation?.mode === 'navigation' && reservation?.tabId === tabId && reservation?.opId === pendingNavigation.opId) pendingByKey.delete(pendingNavigation.nextRouteKey)
      pendingNavigation = null
    }
    if (target.pendingRouteKey) {
      const reservation = pendingByKey.get(target.pendingRouteKey)
      if (reservation?.tabId === target.id) pendingByKey.delete(target.pendingRouteKey)
    }
    const wasActive = activeTabId === tabId; const index = Array.from(tabs.keys()).indexOf(tabId)
    tabs.delete(tabId); states.delete(tabId)
    let actions = []
    if (wasActive) {
      const ids = Array.from(tabs.keys()); const next = ids[index - 1] || ids[index] || 'home-tab'
      activeTabId = next
      const activation = beginActivation(next, { tabId: 'home-tab', kind: 'home' })
      actions = activation.actions || []
    }
    bump(); return result({ tabId, actions, activeTabId: wasActive ? activeTabId : undefined })
  }
  return { snapshot, openFolder, addBrowserTab, addStartPage, requestActivate, setTabMetadata, activationAck, routeReady, failActivation, navigateFolder, completeNavigation, failNavigation, captureState, getState: tabId => immutable(states.get(tabId) || DEFAULT_STATE), beginClose, commitClose, failClose, discardTab, destroyState, closeTab }
}

module.exports = { ALLOWED_PAGE_IDS, FOLDER_ID_RE, TAB_KINDS, createWorkspaceTabState }
