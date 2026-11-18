export type TabKind = 'home' | 'browser-view' | 'folder-route' | 'start-page'
export type FolderKey = `${string}:${string}`
export type FolderTabInput = { folderId: string; pageId: string }
export type FolderTabOpenInput = FolderTabInput & { mode: 'explicit-new-tab' }
export type FolderRoute = FolderTabInput
export type FolderRoutePhase = 'activation' | 'navigation'
export type FolderRouteFailureCode = 'ROUTE_NOT_FOUND' | 'ROUTE_MISMATCH' | 'ROUTE_LOAD_FAILED'
export type WorkspaceTabStateSnapshot = Readonly<{
  selectionId: string | null
  selectedIds: readonly string[]
  searchQuery: string
  sortBy: string
  pageIndex: number
  expandedFolderIds: readonly string[]
  scrollTop: number
  detail: Readonly<{
    open: boolean
    resourceId: string | null
    pageIndex: number
  }>
}>
export type WorkspaceTab = {
  id: string
  kind: TabKind
  title: string
  isHome: boolean
  initialFolderKey: FolderKey | null
  currentRouteKey: FolderKey | null
  pendingRouteKey: FolderKey | null
  route: FolderRoute | null
  url: string | null
  state: WorkspaceTabStateSnapshot
}
export type WorkspaceTabSnapshot = { revision: number; opId: number; activeTabId: string; pendingTabId: string | null; activeSurfaceStatus: 'confirmed' | 'pending' | 'unknown'; tabs: readonly WorkspaceTab[] }
export type ActivationPhase = 'native-mounted' | 'native-surface-cleared' | 'awaiting-route'
export type ActivationAck = { opId: number; tabId: string; phase: ActivationPhase }
export type RouteReady = { opId: number; tabId: string; phase: FolderRoutePhase; routeKey: FolderKey }
export type WorkspaceAction =
  | { type: 'clear-native-surface'; tabId: string; opId: number }
  | { type: 'mount-browser-view'; tabId: string; opId: number }
  | { type: 'navigate-folder-route'; phase: FolderRoutePhase; tabId: string; opId: number; route: FolderRoute }
  | { type: 'activate-existing-folder'; tabId: string; opId: number; routeKey: FolderKey }
  | { type: 'await-folder-navigation'; tabId: string; opId: number; routeKey: FolderKey }
  | { type: 'restore-active'; tabId: string }
export type StateResult = {
  ok: boolean
  code?: string
  tabId?: string
  opId?: number
  routeKey?: FolderKey
  activeTabId?: string
  actions?: readonly WorkspaceAction[]
  snapshot: WorkspaceTabSnapshot
}
export type WorkspaceTabMetadataPatch = { title?: string; url?: string | null }
export type WorkspaceTabProjection = WorkspaceTabSnapshot
