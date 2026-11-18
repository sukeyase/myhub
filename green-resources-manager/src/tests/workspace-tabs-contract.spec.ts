import { describe, expect, it } from 'vitest'
import type { StateResult, WorkspaceTabSnapshot, WorkspaceTabStateSnapshot } from '../types/workspace-tab'

type FolderInput = { folderId: string; pageId: string; mode?: 'reuse-existing' | 'explicit-new-tab' }
type Snapshot = WorkspaceTabSnapshot
type Result = StateResult
type ActivationInput = { opId?: number; tabId?: string; phase: 'native-mounted' | 'native-surface-cleared' }
type RouteInput = { opId?: number; tabId?: string; phase: 'activation' | 'navigation'; routeKey: string }
type FailureInput = { opId?: number; tabId?: string; code?: string }
type UnsafeState = { path: string } & Partial<WorkspaceTabStateSnapshot>
type WorkspaceTabState = {
  snapshot: () => Snapshot
  openFolder: (input: FolderInput) => Result
  addBrowserTab: (input: Record<string, string>) => Result
  requestActivate: (tabId: string) => Result
  activationAck: (input: ActivationInput) => Result
  routeReady: (input: RouteInput) => Result
  failActivation: (input: FailureInput) => Result
  navigateFolder: (tabId: string, input: FolderInput) => Result
  completeNavigation: (input: RouteInput) => Result
  failNavigation: (input: FailureInput) => Result
  captureState: (tabId: string, value: WorkspaceTabStateSnapshot | UnsafeState) => Result
  getState: (tabId: string) => WorkspaceTabStateSnapshot
  closeTab: (tabId: string) => Result
}
const { createWorkspaceTabState } = require('../../electron/window/workspace-tab-state.js') as { createWorkspaceTabState: () => WorkspaceTabState }
const folder = (folderId: string, pageId = 'games'): FolderInput => ({ folderId, pageId })
const EMPTY_STATE: WorkspaceTabStateSnapshot = {
  selectionId: null,
  selectedIds: [],
  searchQuery: '',
  sortBy: 'name-asc',
  pageIndex: 0,
  expandedFolderIds: [],
  scrollTop: 0,
  detail: { open: false, resourceId: null, pageIndex: 0 },
}

describe('workspace tab state contract', () => {
  it('keeps home stable and rejects invalid folder/page input', () => {
    const state = createWorkspaceTabState()
    expect(state.snapshot().tabs).toHaveLength(1)
    expect(state.snapshot().activeTabId).toBe('home-tab')
    expect(state.openFolder(folder('bad id'))).toMatchObject({ ok: false, code: 'INVALID_FOLDER_ID' })
    expect(state.openFolder(folder('abc', 'unknown'))).toMatchObject({ ok: false, code: 'INVALID_PAGE_ID' })
    expect(state.closeTab('home-tab')).toMatchObject({ ok: false, code: 'HOME_CANNOT_CLOSE' })
  })
  it('deduplicates only the committed current route', () => {
    const state = createWorkspaceTabState(); const opened = state.openFolder(folder('root'))
    state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' }); state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:root' })
    expect(state.openFolder(folder('root')).tabId).toBe(opened.tabId); expect(state.snapshot().tabs).toHaveLength(2)
  })
  it('honors explicit new-tab opens even when the same route is already committed', () => {
    const state = createWorkspaceTabState()
    const first = state.openFolder({ ...folder('explicit'), mode: 'explicit-new-tab' })
    state.activationAck({ opId: first.opId, tabId: first.tabId, phase: 'native-surface-cleared' })
    state.routeReady({ phase: 'activation', opId: first.opId, tabId: first.tabId, routeKey: 'games:explicit' })

    const second = state.openFolder({ ...folder('explicit'), mode: 'explicit-new-tab' })
    expect(second.ok).toBe(true)
    expect(second.tabId).not.toBe(first.tabId)
    expect(state.snapshot().tabs.filter(tab => tab.currentRouteKey === 'games:explicit')).toHaveLength(1)
    expect(state.snapshot().tabs.filter(tab => tab.initialFolderKey === 'games:explicit')).toHaveLength(2)
  })
  it('stores independent search, selection, expansion, and scroll snapshots for duplicate folder tabs', () => {
    const state = createWorkspaceTabState()
    const first = state.openFolder({ ...folder('samefolder'), mode: 'explicit-new-tab' })
    state.activationAck({ opId: first.opId, tabId: first.tabId, phase: 'native-surface-cleared' })
    state.routeReady({ phase: 'activation', opId: first.opId, tabId: first.tabId, routeKey: 'games:samefolder' })
    const second = state.openFolder({ ...folder('samefolder'), mode: 'explicit-new-tab' })
    state.activationAck({ opId: second.opId, tabId: second.tabId, phase: 'native-surface-cleared' })
    state.routeReady({ phase: 'activation', opId: second.opId, tabId: second.tabId, routeKey: 'games:samefolder' })

    state.captureState(first.tabId as string, { ...EMPTY_STATE, selectionId: 'resource-a', selectedIds: ['resource-a'], searchQuery: 'alpha', expandedFolderIds: ['branch-a'], scrollTop: 31 })
    state.captureState(second.tabId as string, { ...EMPTY_STATE, selectionId: 'resource-b', selectedIds: ['resource-b'], searchQuery: 'beta', expandedFolderIds: ['branch-b'], scrollTop: 67 })

    expect(state.getState(first.tabId as string)).toMatchObject({ selectionId: 'resource-a', searchQuery: 'alpha', expandedFolderIds: ['branch-a'], scrollTop: 31 })
    expect(state.getState(second.tabId as string)).toMatchObject({ selectionId: 'resource-b', searchQuery: 'beta', expandedFolderIds: ['branch-b'], scrollTop: 67 })
  })
  it('creates a new root tab after root navigates to child', () => {
    const state = createWorkspaceTabState(); const root = state.openFolder(folder('root'))
    state.activationAck({ opId: root.opId, tabId: root.tabId, phase: 'native-surface-cleared' }); state.routeReady({ phase: 'activation',  opId: root.opId, tabId: root.tabId, routeKey: 'games:root' })
    const nav = state.navigateFolder(root.tabId as string, folder('childa')); expect(nav.ok).toBe(true); state.completeNavigation({ phase: 'navigation',  opId: nav.opId, tabId: root.tabId, routeKey: 'games:childa' })
    const reopened = state.openFolder(folder('root')); expect(reopened.tabId).not.toBe(root.tabId); expect(state.snapshot().tabs).toHaveLength(3)
  })
  it('activates an existing target tab without changing the source route', () => {
    const state = createWorkspaceTabState(); const first = state.openFolder(folder('first'))
    state.activationAck({ opId: first.opId, tabId: first.tabId, phase: 'native-surface-cleared' }); state.routeReady({ phase: 'activation',  opId: first.opId, tabId: first.tabId, routeKey: 'games:first' })
    const second = state.openFolder(folder('second')); expect(second.ok).toBe(true); expect(state.activationAck({ opId: second.opId, tabId: second.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: second.opId, tabId: second.tabId, routeKey: 'games:second' })).toMatchObject({ ok: true })
    const firstActivation = state.requestActivate(first.tabId as string); expect(firstActivation.ok).toBe(true); expect(state.activationAck({ opId: firstActivation.opId, tabId: first.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: firstActivation.opId, tabId: first.tabId, routeKey: 'games:first' })).toMatchObject({ ok: true })
    const collision = state.navigateFolder(first.tabId as string, folder('second'))
    expect(collision.actions?.[0]).toMatchObject({ type: 'clear-native-surface', tabId: second.tabId })
    expect(collision.actions?.[1]).toMatchObject({ type: 'activate-existing-folder', tabId: second.tabId })
    expect(state.activationAck({ opId: collision.opId, tabId: second.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true })
    expect(state.routeReady({ phase: 'activation',  opId: collision.opId, tabId: second.tabId, routeKey: 'games:second' })).toMatchObject({ ok: true })
    expect(state.snapshot().tabs.find(tab => tab.id === first.tabId)?.currentRouteKey).toBe('games:first')
  })
  it('keeps different page IDs distinct', () => {
    const state = createWorkspaceTabState(); const games = state.openFolder(folder('same', 'games')); const software = state.openFolder(folder('same', 'software'))
    expect(games.tabId).not.toBe(software.tabId); expect(state.snapshot().tabs).toHaveLength(3)
  })
  it('requires the correct BrowserView/folder activation phase', () => {
    const state = createWorkspaceTabState(); const browser = state.addBrowserTab({ id: 'browser-1', title: '外部标签' }); const request = state.requestActivate(browser.tabId as string)
    expect(state.activationAck({ opId: request.opId, tabId: browser.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: false, code: 'INVALID_BROWSER_ACK' })
    expect(state.activationAck({ opId: request.opId, tabId: browser.tabId, phase: 'native-mounted' })).toMatchObject({ ok: true })
    const folderTab = state.openFolder(folder('route')); expect(state.activationAck({ opId: folderTab.opId, tabId: folderTab.tabId, phase: 'native-mounted' })).toMatchObject({ ok: false, code: 'INVALID_FOLDER_ACK' })
  })
  it('ignores A to B to A stale ACKs', () => {
    const state = createWorkspaceTabState(); const a = state.addBrowserTab({ id: 'a', title: 'A' }); const b = state.addBrowserTab({ id: 'b', title: 'B' })
    const a1 = state.requestActivate(a.tabId as string); const b1 = state.requestActivate(b.tabId as string); const a2 = state.requestActivate(a.tabId as string)
    expect(state.activationAck({ opId: a1.opId, tabId: a.tabId, phase: 'native-mounted' })).toMatchObject({ ok: false, code: 'STALE_ACTIVATION_ACK' })
    expect(state.activationAck({ opId: b1.opId, tabId: b.tabId, phase: 'native-mounted' })).toMatchObject({ ok: false, code: 'STALE_ACTIVATION_ACK' })
    expect(state.activationAck({ opId: a2.opId, tabId: a.tabId, phase: 'native-mounted' })).toMatchObject({ ok: true }); expect(state.snapshot().activeTabId).toBe('a')
  })
  it('rolls back failed activation and ignores late ready after close', () => {
    const state = createWorkspaceTabState(); const a = state.addBrowserTab({ id: 'a', title: 'A' }); const aRequest = state.requestActivate(a.tabId as string)
    state.activationAck({ opId: aRequest.opId, tabId: a.tabId, phase: 'native-mounted' }); const broken = state.openFolder(folder('broken'))
    expect(state.failActivation({ opId: broken.opId, tabId: broken.tabId, code: 'ROUTE_LOAD_FAILED' })).toMatchObject({ ok: false, activeTabId: 'a' })
    const late = state.openFolder(folder('late')); state.closeTab(late.tabId as string)
    expect(state.routeReady({ phase: 'activation',  opId: late.opId, tabId: late.tabId, routeKey: 'games:late' })).toMatchObject({ ok: false, code: 'STALE_ROUTE_READY' })
  })
  it('uses non-current close without focus change and current close left-neighbor priority', () => {
    const state = createWorkspaceTabState(); const a = state.addBrowserTab({ id: 'a', title: 'A' }); const b = state.addBrowserTab({ id: 'b', title: 'B' }); const c = state.addBrowserTab({ id: 'c', title: 'C' })
    const request = state.requestActivate(c.tabId as string); state.activationAck({ opId: request.opId, tabId: c.tabId, phase: 'native-mounted' }); state.closeTab(a.tabId as string)
    expect(state.snapshot().activeTabId).toBe('c'); expect(state.closeTab(c.tabId as string).actions?.[0]).toMatchObject({ type: 'mount-browser-view', tabId: b.tabId })
  })
  it('returns immutable snapshots and isolates state per tab', () => {
    const state = createWorkspaceTabState(); const a = state.addBrowserTab({ id: 'a', title: 'A' }); const b = state.addBrowserTab({ id: 'b', title: 'B' })
    state.captureState(a.tabId as string, { selectionId: 'a1', selectedIds: ['a1'], searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [], scrollTop: 14, detail: { open: false, resourceId: null, pageIndex: 0 } }); state.captureState(b.tabId as string, { selectionId: 'b1', selectedIds: ['b1'], searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [], scrollTop: 0, detail: { open: false, resourceId: null, pageIndex: 0 } })
    const snapshot = state.snapshot(); expect(Object.isFrozen(snapshot)).toBe(true); expect(Object.isFrozen(snapshot.tabs[0])).toBe(true)
    expect(state.getState(a.tabId as string)).toMatchObject({ selectionId: 'a1', scrollTop: 14 }); expect(state.getState(b.tabId as string)).toMatchObject({ selectionId: 'b1', scrollTop: 0 })
    expect(Reflect.set(snapshot.tabs[1], 'title', 'mutated')).toBe(false)
  })
  it('rejects route-ready before native ACK and stale navigation tokens', () => {
    const state = createWorkspaceTabState(); const opened = state.openFolder(folder('phase'))
    expect(state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:phase' })).toMatchObject({ ok: false, code: 'ROUTE_MISMATCH' })
    expect(state.routeReady({ phase: 'navigation', opId: opened.opId, tabId: opened.tabId, routeKey: 'games:phase' })).toMatchObject({ ok: false, code: 'INVALID_ROUTE_READY_PHASE' })
    state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' }); expect(state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:phase' })).toMatchObject({ ok: true })
    const navigation = state.navigateFolder(opened.tabId as string, folder('phasechild')); expect(navigation.ok).toBe(true)
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.pendingRouteKey).toBe('games:phasechild')
    expect(state.completeNavigation({ phase: 'activation', opId: navigation.opId, tabId: opened.tabId, routeKey: 'games:phasechild' })).toMatchObject({ ok: false, code: 'INVALID_ROUTE_READY_PHASE' })
    expect(state.completeNavigation({ phase: 'navigation',  opId: -99, tabId: opened.tabId, routeKey: 'games:phasechild' })).toMatchObject({ ok: false, code: 'STALE_NAVIGATION' })
    expect(state.failNavigation({ opId: navigation.opId, tabId: opened.tabId, code: 'LOAD_FAILED' })).toMatchObject({ ok: false, code: 'LOAD_FAILED' })
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.currentRouteKey).toBe('games:phase')
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.pendingRouteKey).toBeNull()
  })
  it('rejects navigation until reactivation route readiness commits', () => {
    const state = createWorkspaceTabState(); const opened = state.openFolder(folder('replace'))
    expect(state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true })
    expect(state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: false, code: 'INVALID_ACTIVATION_PHASE' })
    expect(state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:replace' })).toMatchObject({ ok: true })
    const activation = state.requestActivate(opened.tabId as string); expect(state.activationAck({ opId: activation.opId, tabId: opened.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true })
    expect(state.navigateFolder(opened.tabId as string, folder('replaced'))).toMatchObject({ ok: false, code: 'FOLDER_NATIVE_PENDING' })
    expect(state.routeReady({ phase: 'activation', opId: activation.opId, tabId: opened.tabId, routeKey: 'games:replace' })).toMatchObject({ ok: true })
    const navigation = state.navigateFolder(opened.tabId as string, folder('replaced'))
    expect(navigation.ok).toBe(true); expect(state.completeNavigation({ phase: 'navigation', opId: navigation.opId, tabId: opened.tabId, routeKey: 'games:replaced' })).toMatchObject({ ok: true })
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.currentRouteKey).toBe('games:replaced')
  })
  it('reserves navigation targets and rejects arbitrary snapshot fields', () => {
    const state = createWorkspaceTabState(); const opened = state.openFolder(folder('reserve'))
    state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' }); state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:reserve' })
    const navigation = state.navigateFolder(opened.tabId as string, folder('reserved')); expect(navigation.ok).toBe(true); const duplicate = state.openFolder(folder('reserved'))
    expect(duplicate.actions?.[0]).toMatchObject({ type: 'await-folder-navigation', opId: navigation.opId })
    const unsafe = { selectionId: null, selectedIds: [], searchQuery: '', sortBy: 'name-asc', pageIndex: 0, expandedFolderIds: [], scrollTop: 0, detail: { open: false, resourceId: null, pageIndex: 0 }, path: 'C:\\secret' }
    expect(state.captureState(opened.tabId as string, unsafe)).toMatchObject({ ok: false, code: 'INVALID_STATE' })
    const actionRoute = navigation.actions?.[0]
    if (actionRoute?.type === 'navigate-folder-route') Reflect.set(actionRoute.route, 'folderId', 'mutated')
    expect(state.completeNavigation({ phase: 'navigation',  opId: navigation.opId, tabId: opened.tabId, routeKey: 'games:reserved' })).toMatchObject({ ok: true })
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.route?.folderId).toBe('reserved')
    expect(state.snapshot().tabs.find(tab => tab.id === opened.tabId)?.currentRouteKey).toBe('games:reserved')
  })
  it('only allows the active stable folder to navigate', () => {
    const state = createWorkspaceTabState(); const root = state.openFolder(folder('activeroot')); expect(root.ok).toBe(true)
    expect(state.activationAck({ opId: root.opId, tabId: root.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: root.opId, tabId: root.tabId, routeKey: 'games:activeroot' })).toMatchObject({ ok: true })
    const browser = state.addBrowserTab({ id: 'active-browser', title: 'Browser' }); const activation = state.requestActivate(browser.tabId as string); state.activationAck({ opId: activation.opId, tabId: browser.tabId, phase: 'native-mounted' })
    expect(state.navigateFolder(root.tabId as string, folder('blocked'))).toMatchObject({ ok: false, code: 'FOLDER_NOT_ACTIVE' })
  })
  it('reopens a pending folder with a new activation after home supersedes its old activation', () => {
    const state = createWorkspaceTabState(); const root = state.openFolder(folder('reservationroot')); expect(root.ok).toBe(true)
    expect(state.activationAck({ opId: root.opId, tabId: root.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: root.opId, tabId: root.tabId, routeKey: 'games:reservationroot' })).toMatchObject({ ok: true })
    const pending = state.openFolder(folder('pending')); expect(pending.ok).toBe(true)
    const homeActivation = state.requestActivate('home-tab'); expect(homeActivation.ok).toBe(true); expect(homeActivation.opId).not.toBe(pending.opId); expect(state.activationAck({ opId: homeActivation.opId, tabId: 'home-tab', phase: 'native-surface-cleared' })).toMatchObject({ ok: true })
    const rootActivation = state.openFolder(folder('reservationroot')); expect(rootActivation.ok).toBe(true); expect(rootActivation.tabId).toBe(root.tabId); expect(state.activationAck({ opId: rootActivation.opId, tabId: rootActivation.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: rootActivation.opId, tabId: rootActivation.tabId, routeKey: 'games:reservationroot' })).toMatchObject({ ok: true })
    const resumed = state.navigateFolder(root.tabId as string, folder('pending')); expect(resumed.ok).toBe(true); expect(resumed.tabId).toBe(pending.tabId); expect(resumed.opId).not.toBe(pending.opId); expect(resumed.actions?.[0]).toMatchObject({ type: 'clear-native-surface', tabId: pending.tabId })
    expect(state.activationAck({ opId: resumed.opId, tabId: pending.tabId, phase: 'native-surface-cleared' })).toMatchObject({ ok: true }); expect(state.routeReady({ phase: 'activation',  opId: resumed.opId, tabId: pending.tabId, routeKey: 'games:pending' })).toMatchObject({ ok: true })
  })
  it('never exposes a deleted active tab while neighbor activation is pending', () => {
    const state = createWorkspaceTabState(); const left = state.addBrowserTab({ id: 'left', title: 'L' }); const current = state.addBrowserTab({ id: 'current', title: 'C' })
    const request = state.requestActivate(current.tabId as string); state.activationAck({ opId: request.opId, tabId: current.tabId, phase: 'native-mounted' }); state.closeTab(current.tabId as string)
    expect(state.snapshot().activeTabId).toBe(left.tabId); expect(state.snapshot().tabs.some(tab => tab.id === state.snapshot().activeTabId)).toBe(true)
  })

  it('releases a replaced navigation reservation and preserves existing browser tabs on failure', () => {
    const state = createWorkspaceTabState(); const opened = state.openFolder(folder('sequence'))
    state.activationAck({ opId: opened.opId, tabId: opened.tabId, phase: 'native-surface-cleared' }); state.routeReady({ phase: 'activation',  opId: opened.opId, tabId: opened.tabId, routeKey: 'games:sequence' })
    const one = state.navigateFolder(opened.tabId as string, folder('onea')); const two = state.navigateFolder(opened.tabId as string, folder('twoa'))
    expect(one.opId).not.toBe(two.opId); expect(state.completeNavigation({ phase: 'navigation',  opId: two.opId, tabId: opened.tabId, routeKey: 'games:twoa' })).toMatchObject({ ok: true })
    expect(state.openFolder(folder('onea')).actions?.[0]).not.toMatchObject({ type: 'await-folder-navigation', opId: one.opId })
    const browser = state.addBrowserTab({ id: 'browser-failure', title: 'Browser' }); const browserActivation = state.requestActivate(browser.tabId as string)
    expect(state.failActivation({ opId: browserActivation.opId, tabId: browser.tabId, code: 'NATIVE_FAILED' })).toMatchObject({ ok: false })
    expect(state.snapshot().tabs.some(tab => tab.id === browser.tabId)).toBe(true)
  })
})
