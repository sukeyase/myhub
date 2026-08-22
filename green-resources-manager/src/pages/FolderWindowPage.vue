<template>
  <div class="folder-window-page">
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
      <div v-if="subFolders.length" class="sub-folders-section">
        <div v-for="sf in subFolders" :key="sf.id" class="sub-folder-card"
          :data-folder-id="sf.id" @click="enterFolder(sf)">
          <span class="sf-icon"><AppIcon name="folder" decorative size="16" /></span>
          <span class="sf-name">{{ sf.name }}</span>
        </div>
      </div>

      <GenericResourceView
        :key="scope.folderId"
        :page-config="pageConfig"
        :folder-window-scope="scope"
      />

      <div class="root-nav">
        <button class="btn-root" @click="navigateToRoot">{{ t('common.folders.tree.returnToPageRoot') }}</button>
      </div>
    </template>

    <div v-else-if="loading" class="loading-hint">{{ t('common.folders.tree.loading') }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import GenericResourceView from '../components/GenericResourceView.vue'
import FolderBreadcrumb from '../components/FolderBreadcrumb.vue'
import AppIcon from '../components/common/AppIcon.vue'
import { FOLDER_ALLOWED_PAGE_IDS } from '../constants/folderConstants'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/

const loadError = ref<string | null>(null)
const scope = ref<{ folderId: string; pageId: string } | null>(null)
const pageConfig = ref<any>(null)
const currentFolder = ref<any>(null)
const ancestors = ref<any[]>([])
const subFolders = ref<any[]>([])
const loading = ref(false)
const pageLabel = ref('')
let requestId = 0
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

async function loadPage(folderId: string, pageId: string) {
  const rid = ++requestId
  resetState()
  loading.value = true
  const a = api()

  try {
    const folderRes = await a?.folderGet?.({ folderId })
    if (disposed || rid !== requestId) return
    if (!folderRes?.ok) { loadError.value = t('common.folders.tree.folderNotFound'); loading.value = false; return }
    const f = folderRes.data
    if (String(f.pageId) !== String(pageId)) { loadError.value = t('common.folders.tree.pageIdMismatch'); loading.value = false; return }
    if (disposed || rid !== requestId) return

    currentFolder.value = f
    pageLabel.value = f.pageId
    scope.value = { folderId: f.id, pageId: f.pageId }

    // Load page config - fail on error, no fallback
    try {
      const { default: pcm } = await import('../utils/PageConfigManager')
      await pcm.init()
      const cfg = await pcm.getPage(f.pageId)
      if (disposed || rid !== requestId) return
      if (!cfg) { loadError.value = t('common.folders.tree.pageConfigNotFound'); loading.value = false; return }
      pageConfig.value = cfg
    } catch {
      if (disposed || rid !== requestId) return
      loadError.value = t('common.folders.tree.pageConfigLoadFailed'); loading.value = false; return
    }

    // Sub-folders
    a?.folderTreeChildren?.({ pageId, parentFolderId: folderId }).then(rr => {
      if (!disposed && rid === requestId && rr?.ok) subFolders.value = rr.data || []
    }).catch(() => {})

    // Ancestors
    a?.folderAncestors?.({ folderId }).then(rr => {
      if (!disposed && rid === requestId && rr?.ok) ancestors.value = rr.data || []
    }).catch(() => {})

    if (rid === requestId && !disposed) loading.value = false
  } catch {
    if (!disposed && rid === requestId) { loadError.value = t('common.folders.tree.loadFailed'); loading.value = false }
  }
}

function enterFolder(folder: any) {
  if (folder.defaultOpenMode === 'window') {
    api()?.openFolderWindow?.({ folderId: folder.id }).catch(() => {})
    return
  }
  router.replace({ params: { folderId: folder.id }, query: { pageId: route.query?.pageId as string } }).catch(() => {})
}

function handleBreadcrumbNavigate(folderId: string | null) {
  if (folderId === null) { navigateToRoot(); return }
  router.replace({ params: { folderId }, query: { pageId: route.query?.pageId as string } }).catch(() => {})
}

async function navigateToRoot() {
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

watch(() => [route.params.folderId, route.query.pageId], () => {
  const p = parseRoute()
  if (p.ok) loadPage(p.folderId!, p.pageId!)
  else loadError.value = p.msg
}, { immediate: true })

function parseRoute() {
  const fid = route.params?.folderId as string | undefined
  if (typeof fid !== 'string' || !FOLDER_ID_RE.test(fid)) return { ok: false, msg: t('common.folders.tree.invalidFolderId') }
  const pid = route.query?.pageId as string | undefined
  if (!pid || !FOLDER_ALLOWED_PAGE_IDS.has(pid.trim())) return { ok: false, msg: t('common.folders.tree.invalidPageId') }
  return { ok: true, folderId: fid, pageId: pid.trim() }
}

onBeforeUnmount(() => { disposed = true; requestId++ })
</script>

<style scoped>
.folder-window-page { width: 100%; height: 100vh; display: flex; flex-direction: column; overflow: hidden; background: var(--bg-primary, #f8fafc); }
.folder-window-error { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 8px; padding: 24px; color: var(--text-secondary); }
.error-title { font-size: 1.2rem; font-weight: 600; color: var(--text-primary); }
.loading-hint { text-align: center; padding: 40px; color: var(--text-secondary); }
.sub-folders-section { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 16px; }
.sub-folder-card { display: flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--border-color, #E2E8F0); border-radius: 6px; cursor: pointer; font-size: 13px; }
.sub-folder-card:hover { border-color: var(--accent-color, #2563EB); }
.sf-icon { font-size: 1rem; }
.sf-name { font-weight: 500; }
.root-nav { padding: 8px 16px; border-top: 1px solid var(--border-color, #E2E8F0); }
.btn-root { padding: 6px 14px; border: 1px solid var(--border-color, #E2E8F0); border-radius: 6px; cursor: pointer; background: var(--bg-secondary, #FFF); font-size: 13px; }
</style>
