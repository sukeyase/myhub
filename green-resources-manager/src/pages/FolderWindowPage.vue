<template>
  <div class="folder-window-page grm-desktop-folder-window-page">
    <div v-if="loadError" class="folder-window-error" role="alert">
      <p class="error-title">{{ t('common.folders.tree.cannotOpenFolder') }}</p>
      <p class="error-message">{{ loadError }}</p>
    </div>

    <template v-else-if="scope && pageConfig">
      <FolderBreadcrumb
        v-if="currentFolder"
        :ancestors="ancestors"
        :current-name="currentFolder.name || ''"
        :page-label="pageLabel"
        :loading="loading"
        @navigate="handleBreadcrumbNavigate"
      />

      <!-- Sub-folders -->
      <div v-if="subFolders.length" class="sub-folders-section grm-desktop-folder-window-page__subfolders">
        <button v-for="sf in subFolders" :key="sf.id" type="button" class="sub-folder-card grm-desktop-folder-window-page__subfolder"
          :data-folder-id="sf.id" @click="enterFolder(sf)">
          <span class="sf-icon"><AppIcon name="folder" decorative size="16" /></span>
          <span class="sf-name">{{ sf.name }}</span>
        </button>
      </div>

      <GenericResourceView
        v-if="!workspaceContext || workspaceTabState"
        :key="scope.folderId"
        ref="genericResourceViewRef"
        :page-config="pageConfig"
        :folder-window-scope="scope"
        :workspace-tab-state="workspaceTabState"
        @workspace-ready="handleWorkspaceReady"
      />

      <div class="root-nav grm-desktop-folder-window-page__root-nav">
        <button class="btn-root grm-desktop-folder-window-page__root-button" @click="navigateToRoot">{{ t('common.folders.tree.returnToPageRoot') }}</button>
      </div>
    </template>

    <div v-else-if="loading" class="loading-hint">{{ t('common.folders.tree.loading') }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { getPageExitOwners as collectPageExitOwners } from '../composables/useApplicationExit'
import GenericResourceView from '../components/GenericResourceView.vue'
import FolderBreadcrumb from '../components/FolderBreadcrumb.vue'
import AppIcon from '../components/common/AppIcon.vue'
import { FOLDER_ALLOWED_PAGE_IDS } from '../constants/folderConstants'
import type { FolderRouteFailureCode, FolderRoutePhase, WorkspaceTabStateSnapshot } from '../types/workspace-tab'
import type { useWorkspacePanels } from '../composables/useWorkspacePanels'
import type { UseTextReading } from '../composables/useTextReading'

type FolderTabContext = { tabId: string; opId: number; phase: FolderRoutePhase; committed?: boolean }
type TextReaderExitOwner = Pick<UseTextReading, 'prepareExit' | 'abortExit' | 'commitExit'>
type WorkspacePanelsExitOwner = Pick<
  ReturnType<typeof useWorkspacePanels>,
  'prepareExit' | 'abortExit' | 'commitExit'
>
type GenericResourceViewHandle = {
  readonly folderWindowScope?: Readonly<{ folderId: string; pageId: string }> | null
  captureWorkspaceTabState?: () => WorkspaceTabStateSnapshot
  getTextReaderExitOwner?: () => TextReaderExitOwner | null
  getWorkspacePanelsExitOwner?: () => WorkspacePanelsExitOwner | null
}
type WorkspaceReadyPayload = { ok: boolean; folderId: string; pageId: string }
type FolderTabSnapshotEntry = { id: string; kind: string; currentRouteKey: string | null; pendingRouteKey: string | null; state: WorkspaceTabStateSnapshot }
type FolderTabSnapshot = {
  success: boolean
  tabs: readonly FolderTabSnapshotEntry[]
  activeTabId: string
  pendingTabId?: string | null
  activeSurfaceStatus: 'pending' | 'confirmed' | 'unknown'
  opId: number
}

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/
const TAB_ID_RE = /^[a-z0-9-]{1,128}$/

const loadError = ref<string | null>(null)
const scope = ref<{ folderId: string; pageId: string } | null>(null)
const workspaceTabState = ref<WorkspaceTabStateSnapshot | null>(null)
const genericResourceViewRef = ref<GenericResourceViewHandle | null>(null)
const pageConfig = ref<any>(null)
const currentFolder = ref<any>(null)
const ancestors = ref<any[]>([])
const subFolders = ref<any[]>([])
const loading = ref(false)
const pageLabel = ref('')
const workspaceContext = ref<FolderTabContext | null>(null)
let requestId = 0
let routeRevision = 0
let disposed = false

function api() { return (window as any).electronAPI }

function resetState() {
  scope.value = null
  pageConfig.value = null
  currentFolder.value = null
  ancestors.value = []
  subFolders.value = []
  loadError.value = null
}

function parseWorkspaceContext(): FolderTabContext | null {
  const tabId = route.query?.workspaceTabId
  const opIdValue = route.query?.workspaceOpId
  const phase = route.query?.workspacePhase
  if (tabId === undefined && opIdValue === undefined && phase === undefined) return null
  if (typeof tabId !== 'string' || !TAB_ID_RE.test(tabId) || typeof opIdValue !== 'string' || !/^\d+$/.test(opIdValue)) return null
  const opId = Number(opIdValue)
  if (!Number.isSafeInteger(opId) || opId < 1 || (phase !== 'activation' && phase !== 'navigation')) return null
  return { tabId, opId, phase }
}

function hasWorkspaceContext(): boolean {
  return route.query?.workspaceTabId !== undefined
    || route.query?.workspaceOpId !== undefined
    || route.query?.workspacePhase !== undefined
}

function routeKey(folderId: string, pageId: string): string { return `${pageId}:${folderId}` }

function isCurrentRequest(rid: number): boolean { return !disposed && rid === requestId }

async function reportRouteFailure(context: FolderTabContext | null, code: FolderRouteFailureCode): Promise<void> {
  if (!context) return
  try { await api()?.folderTabRouteFailed?.({ ...context, code }) } catch { /* fixed failure remains visible in the page */ }
}

async function readWorkspaceState(context: FolderTabContext, folderId: string, pageId: string, rid: number): Promise<{ state: WorkspaceTabStateSnapshot | null; context?: FolderTabContext; stale: boolean; ok: boolean }> {
  try {
    const response = await api()?.tabGetAll?.() as FolderTabSnapshot | undefined
    if (!isCurrentRequest(rid)) return { state: null, stale: true, ok: false }
    if (!response?.success || !Array.isArray(response.tabs)) return { state: null, stale: false, ok: false }
    const tab = response.tabs.find(candidate => candidate.id === context.tabId)
    if (!tab || tab.kind !== 'folder-route') return { state: null, stale: false, ok: false }
    const expectedKey = routeKey(folderId, pageId)
    const committedActive = response.activeTabId === context.tabId
      && response.activeSurfaceStatus === 'confirmed'
      && tab.currentRouteKey === expectedKey
      && tab.pendingRouteKey !== expectedKey
    if (committedActive) {
      return { state: tab.state, context: { ...context, opId: response.opId, committed: true }, stale: false, ok: true }
    }
    if (response.opId !== context.opId) return { state: null, stale: true, ok: false }
    const projectionMatches = context.phase === 'activation'
      ? response.pendingTabId === context.tabId && response.activeSurfaceStatus === 'pending'
      : response.activeTabId === context.tabId && response.activeSurfaceStatus === 'confirmed'
    if (!projectionMatches) return { state: null, stale: true, ok: false }
    const expectedPendingRoute = context.phase === 'activation'
      ? tab.pendingRouteKey === expectedKey || (!tab.pendingRouteKey && tab.currentRouteKey === expectedKey)
      : tab.pendingRouteKey === expectedKey
    if (!expectedPendingRoute) return { state: null, stale: false, ok: false }
    return { state: tab.state, context, stale: false, ok: true }
  } catch {
    return { state: null, stale: !isCurrentRequest(rid), ok: false }
  }
}

async function loadPage(folderId: string, pageId: string, context: FolderTabContext | null) {
  const rid = ++requestId
  workspaceContext.value = context
  workspaceTabState.value = null
  resetState()
  loading.value = true
  const a = api()

  try {
    const folderRes = await a?.folderGet?.({ folderId })
    if (!isCurrentRequest(rid)) return
    if (!folderRes?.ok || !folderRes.data) {
      loadError.value = t('common.folders.tree.folderNotFound')
      loading.value = false
      await reportRouteFailure(context, 'ROUTE_NOT_FOUND')
      return
    }
    const f = folderRes.data
    if (String(f.id) !== folderId || String(f.pageId) !== String(pageId)) {
      loadError.value = t('common.folders.tree.pageIdMismatch')
      loading.value = false
      await reportRouteFailure(context, 'ROUTE_MISMATCH')
      return
    }
    if (!isCurrentRequest(rid)) return

    currentFolder.value = f
    pageLabel.value = f.pageId
    scope.value = { folderId: f.id, pageId: f.pageId }

    // Load page config - fail on error, no fallback
    try {
      const { default: pcm } = await import('../utils/PageConfigManager')
      await pcm.init()
      const cfg = await pcm.getPage(f.pageId)
      if (!isCurrentRequest(rid)) return
      if (!cfg) {
        loadError.value = t('common.folders.tree.pageConfigNotFound')
        loading.value = false
        await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
        return
      }
      pageLabel.value = cfg.name || t('common.folders.tree.unnamed')
      pageConfig.value = cfg
    } catch {
      if (!isCurrentRequest(rid)) return
      loadError.value = t('common.folders.tree.pageConfigLoadFailed')
      loading.value = false
      await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
      return
    }

    if (context) {
      const restored = await readWorkspaceState(context, f.id, f.pageId, rid)
      if (!isCurrentRequest(rid)) return
      if (restored.stale) {
        loadError.value = t('common.folders.tree.loadFailed')
        loading.value = false
        return
      }
      if (!restored.ok || !restored.state) {
        loadError.value = t('common.folders.tree.loadFailed')
        loading.value = false
        await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
        return
      }
      workspaceTabState.value = restored.state
      if (restored.context) workspaceContext.value = restored.context
    }

    // Sub-folders
    a?.folderTreeChildren?.({ pageId, parentFolderId: folderId }).then(rr => {
      if (isCurrentRequest(rid) && rr?.ok) subFolders.value = rr.data || []
    }).catch(() => {})

    // Ancestors
    a?.folderAncestors?.({ folderId }).then(rr => {
      if (isCurrentRequest(rid) && rr?.ok) ancestors.value = rr.data || []
    }).catch(() => {})

    if (rid === requestId && !disposed && !context) loading.value = false
  } catch {
    if (!isCurrentRequest(rid)) return
    loadError.value = t('common.folders.tree.loadFailed')
    loading.value = false
    await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
  }
}

async function navigateWithinFolderTab(folderId: string): Promise<void> {
  const context = workspaceContext.value
  const pageId = currentFolder.value?.pageId
  if (!context || !pageId) return
  const captured = await captureWorkspaceTabState()
  if (!captured.success) return
  const result = await api()?.navigateFolderTab?.({ tabId: context.tabId, folderId, pageId })
  if (!result?.success && !disposed) loadError.value = t('common.folders.tree.loadFailed')
}

function enterFolder(folder: any) {
  if (workspaceContext.value) {
    void navigateWithinFolderTab(String(folder.id))
    return
  }
  if (folder.defaultOpenMode === 'window') {
    api()?.openFolderWindow?.({ folderId: folder.id }).catch(() => {})
    return
  }
  router.replace({ params: { folderId: folder.id }, query: { pageId: route.query?.pageId as string } }).catch(() => {})
}

function handleBreadcrumbNavigate(folderId: string | null) {
  if (folderId === null) { navigateToRoot(); return }
  if (workspaceContext.value) {
    void navigateWithinFolderTab(folderId)
    return
  }
  router.replace({ params: { folderId }, query: { pageId: route.query?.pageId as string } }).catch(() => {})
}

async function captureWorkspaceTabState(): Promise<{ success: boolean; error?: string }> {
  const context = workspaceContext.value
  if (!context) return { success: true }
  const state = genericResourceViewRef.value?.captureWorkspaceTabState?.()
  if (!state) return { success: false, error: 'FOLDER_TAB_STATE_UNAVAILABLE' }
  try {
    const result = await api()?.captureFolderTabState?.({ tabId: context.tabId, state })
    return result?.success ? { success: true } : { success: false, error: result?.error || 'FOLDER_TAB_STATE_CAPTURE_FAILED' }
  } catch {
    return { success: false, error: 'FOLDER_TAB_STATE_CAPTURE_FAILED' }
  }
}

async function handleWorkspaceReady(payload: WorkspaceReadyPayload): Promise<void> {
  const context = workspaceContext.value
  const currentScope = scope.value
  const rid = requestId
  if (!context || !currentScope || payload?.folderId !== currentScope.folderId || payload?.pageId !== currentScope.pageId) return
  if (context.committed) {
    loading.value = false
    return
  }
  if (!payload.ok) {
    loadError.value = t('common.folders.tree.loadFailed')
    loading.value = false
    await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
    return
  }
  try {
    const result = await api()?.folderTabRouteReady?.({ ...context, routeKey: routeKey(currentScope.folderId, currentScope.pageId) })
    if (!isCurrentRequest(rid)) return
    if (!result?.success) {
      if (!['STALE_ROUTE_READY', 'STALE_NAVIGATION'].includes(result?.error || '')) {
        loadError.value = t('common.folders.tree.loadFailed')
        await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
      }
      loading.value = false
      return
    }
    loading.value = false
  } catch {
    if (!isCurrentRequest(rid)) return
    loadError.value = t('common.folders.tree.loadFailed')
    loading.value = false
    await reportRouteFailure(context, 'ROUTE_LOAD_FAILED')
  }
}

async function navigateToRoot() {
  const context = workspaceContext.value
  if (context) {
    const a = api()
    try {
      const activated = await a?.tabActivate?.('home-tab')
      if (!activated?.success) {
        loadError.value = t('common.folders.tree.cannotReturnToPageRoot')
        return
      }
      const closed = await a?.tabClose?.(context.tabId)
      if (!closed?.success) loadError.value = t('common.folders.tree.cannotReturnToPageRoot')
    } catch {
      loadError.value = t('common.folders.tree.cannotReturnToPageRoot')
    }
    return
  }
  const a = api()
  let ok = false
  try {
    const r = await a?.focusMainWindow?.()
    ok = r?.ok === true
  } catch { ok = false }
  if (ok) {
    window.close()
  } else {
    loadError.value = t('common.folders.tree.cannotReturnToPageRoot')
  }
}

watch(() => [route.params.folderId, route.query.pageId, route.query.workspaceTabId, route.query.workspaceOpId, route.query.workspacePhase], async () => {
  const revision = ++routeRevision
  const p = parseRoute()
  if (!p.ok) { workspaceContext.value = null; loadError.value = p.msg; loading.value = false; return }
  const context = parseWorkspaceContext()
  if (hasWorkspaceContext() && !context) {
    workspaceContext.value = null
    loadError.value = t('common.folders.tree.loadFailed')
    loading.value = false
    return
  }
  if (workspaceContext.value && genericResourceViewRef.value && !loadError.value) {
    const captured = await captureWorkspaceTabState()
    if (!captured.success) { loadError.value = t('common.folders.tree.loadFailed'); loading.value = false; return }
  }
  if (revision !== routeRevision || disposed) return
  await loadPage(p.folderId!, p.pageId!, context)
}, { immediate: true })

function parseRoute() {
  const fid = route.params?.folderId as string | undefined
  if (typeof fid !== 'string' || !FOLDER_ID_RE.test(fid)) return { ok: false, msg: t('common.folders.tree.invalidFolderId') }
  const pid = route.query?.pageId as string | undefined
  if (!pid || !FOLDER_ALLOWED_PAGE_IDS.has(pid.trim())) return { ok: false, msg: t('common.folders.tree.invalidPageId') }
  return { ok: true, folderId: fid, pageId: pid.trim() }
}

function getCurrentGenericResourceView(): GenericResourceViewHandle | null {
  if (disposed || loading.value || loadError.value !== null || !scope.value || !pageConfig.value) return null

  const routeFolderId = route.params?.folderId
  const routePageId = route.query?.pageId
  if (typeof routeFolderId !== 'string' || typeof routePageId !== 'string') return null

  const parsedRoute = parseRoute()
  const currentScope = scope.value
  if (
    !parsedRoute.ok ||
    parsedRoute.folderId !== currentScope.folderId ||
    parsedRoute.pageId !== currentScope.pageId
  ) return null

  const child = genericResourceViewRef.value
  const childScope = child?.folderWindowScope
  if (
    !child ||
    !childScope ||
    childScope.folderId !== currentScope.folderId ||
    childScope.pageId !== currentScope.pageId
  ) return null

  return child
}

function getTextReaderExitOwner(): TextReaderExitOwner | null {
  const child = getCurrentGenericResourceView()
  if (!child || typeof child.getTextReaderExitOwner !== 'function') return null

  const owner = child.getTextReaderExitOwner()
  if (
    !owner ||
    typeof owner.prepareExit !== 'function' ||
    typeof owner.abortExit !== 'function' ||
    typeof owner.commitExit !== 'function'
  ) return null

  return owner
}

function getWorkspacePanelsExitOwner(): WorkspacePanelsExitOwner | null {
  const child = getCurrentGenericResourceView()
  if (!child || typeof child.getWorkspacePanelsExitOwner !== 'function') return null

  const owner = child.getWorkspacePanelsExitOwner()
  if (
    !owner ||
    typeof owner.prepareExit !== 'function' ||
    typeof owner.abortExit !== 'function' ||
    typeof owner.commitExit !== 'function'
  ) return null

  return owner
}

function getPageExitOwners() { return collectPageExitOwners(getCurrentGenericResourceView()) }
defineExpose({ captureWorkspaceTabState, getTextReaderExitOwner, getWorkspacePanelsExitOwner, getPageExitOwners })

onBeforeUnmount(() => {
  void captureWorkspaceTabState()
  disposed = true
  requestId++
  routeRevision++
})
</script>

<style scoped>
.grm-desktop-folder-window-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-page);
  color: var(--text-primary);
}

.grm-desktop-folder-window-page .folder-window-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: var(--spacing-sm);
  padding: var(--spacing-2xl);
  color: var(--text-secondary);
  text-align: center;
}

.grm-desktop-folder-window-page .error-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
}

.grm-desktop-folder-window-page .error-message {
  max-width: 36rem;
  margin: 0;
  color: var(--text-secondary);
}

.grm-desktop-folder-window-page .loading-hint {
  padding: var(--spacing-2xl);
  color: var(--text-secondary);
  text-align: center;
}

.grm-desktop-folder-window-page__subfolders {
  display: grid;
  flex: 0 1 auto;
  grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr));
  align-content: start;
  min-height: 0;
  max-height: min(32%, 16rem);
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  overflow-x: hidden;
  overflow-y: auto;
  border-block-end: 1px solid var(--border-color);
  scrollbar-width: thin;
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
}

.grm-desktop-folder-window-page__subfolder {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  width: 100%;
  min-width: 0;
  min-height: 2.75rem;
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
}

.grm-desktop-folder-window-page__subfolder:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.grm-desktop-folder-window-page__subfolder .sf-icon {
  display: inline-grid;
  place-items: center;
  flex: 0 0 1.25rem;
  color: var(--color-primary);
}

.grm-desktop-folder-window-page__subfolder .sf-name {
  min-width: 0;
  overflow: hidden;
  font-weight: var(--font-weight-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-desktop-folder-window-page__root-nav {
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-start;
  padding: var(--spacing-sm) var(--spacing-md);
  border-block-start: 1px solid var(--border-color);
  background: var(--bg-card);
}

.grm-desktop-folder-window-page__root-button {
  min-height: 2.75rem;
  padding: 0 var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
}

.grm-desktop-folder-window-page__root-button:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.grm-desktop-folder-window-page__root-button:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-folder-window-page > :deep(.generic-resource-view) {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

/* Match the shared workspace material without repainting the scene-facing canvas. */
:root[data-surface-material="frosted"] .grm-desktop-folder-window-page,
:root[data-surface-material="frosted"] .grm-desktop-folder-window-page__subfolders,
:root[data-surface-material="frosted"] .grm-desktop-folder-window-page__root-nav {
  background: transparent;
}

:root[data-surface-material="frosted"] .grm-desktop-folder-window-page__subfolder {
  background: var(--surface-reading-background, var(--bg-card));
  border-color: var(--surface-border-color, var(--border-color));
  backdrop-filter: var(--surface-reading-filter, none);
  -webkit-backdrop-filter: var(--surface-reading-filter, none);
}

:root[data-surface-material="frosted"] .grm-desktop-folder-window-page__subfolder:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

@media (max-width: 50rem) {
  .grm-desktop-folder-window-page__subfolders,
  .grm-desktop-folder-window-page__root-nav {
    padding-inline: var(--spacing-sm);
  }

  .grm-desktop-folder-window-page__subfolder,
  .grm-desktop-folder-window-page__root-button {
    min-height: 2.75rem;
  }
}
</style>
