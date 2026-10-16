/**
 * useResourceFolders composable — Phase 15
 *
 * All write operations generate sourceOpId (UUID v4) and pass it to IPC.
 * Read operations do not require sourceOpId.
 */
import { ref, computed } from 'vue'
import type { ResourceFolderData, FolderCreateInput, FolderUpdateInput } from '../types/ResourceFolder'
import {
  serializeFolder,
  deserializeFolder,
  filterMetadata,
  sanitizeDefaultOpenMode,
} from '../types/ResourceFolder'

export interface ChildResourcesResult {
  ok: boolean
  data: any[]
  code?: string
  message?: string
}

export function useResourceFolders() {
  const folders = ref<ResourceFolderData[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  const folderCount = computed(() => folders.value.length)

  function getApi() {
    const api = (window as any).electronAPI
    if (!api || !api.folderList) {
      throw new Error('Electron folder API 不可用')
    }
    return api
  }

  function genOpId(): string {
    return crypto.randomUUID()
  }

  // ====================================================================
  // Read operations
  // ====================================================================

  async function loadFolders(pageId: string, resourceTypes: string | string[]): Promise<void> {
    loading.value = true; error.value = null
    try {
      const result = await getApi().folderList({ pageId, resourceType: resourceTypes })
      if (result.ok) {
        folders.value = (result.data || []).map((raw: Record<string, unknown>) => deserializeFolder(raw))
      } else {
        error.value = result.message || '加载文件夹失败'
      }
    } catch (err: any) {
      error.value = '加载文件夹失败'
    } finally { loading.value = false }
  }

  async function getChildResourcesResult(folderId: string): Promise<ChildResourcesResult> {
    try {
      const api = getApi()
      if (!api || typeof api.folderChildren !== 'function') {
        return { ok: false, data: [], code: 'IPC_ERROR', message: '子资源通信失败，请稍后重试' }
      }
      const result = await api.folderChildren({ folderId })
      if (result.ok) return { ok: true, data: result.data || [] }
      return { ok: false, data: [], code: result.code || 'UNKNOWN', message: result.message || '查询子资源失败' }
    } catch (err: any) {
      return { ok: false, data: [], code: 'IPC_ERROR', message: '子资源通信失败，请稍后重试' }
    }
  }

  async function getChildResources(folderId: string): Promise<any[]> {
    try {
      const result = await getApi().folderChildren({ folderId })
      return result.ok ? (result.data || []) : []
    } catch { return [] }
  }

  async function getChildCount(folderId: string): Promise<number> {
    const children = await getChildResources(folderId)
    return children.length
  }

  // ====================================================================
  // Write operations (all carry sourceOpId)
  // ====================================================================

  async function createFolder(input: FolderCreateInput, sourceOpId?: string, shouldCommit: () => boolean = () => true): Promise<ResourceFolderData | null> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderCreate({ ...input, sourceOpId: opId })
      if (result.ok && result.data) {
        const folder = deserializeFolder(result.data)
        if (shouldCommit()) folders.value.push(folder)
        return folder
      }
      return null
    } catch { return null }
  }

  async function updateFolder(folderId: string, updates: FolderUpdateInput, sourceOpId?: string, shouldCommit: () => boolean = () => true): Promise<ResourceFolderData | null> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderUpdate({ folderId, updates, sourceOpId: opId })
      if (result.ok && result.data) {
        const updated = deserializeFolder(result.data)
        const idx = folders.value.findIndex(f => f.id === folderId)
        if (idx !== -1 && shouldCommit()) folders.value[idx] = updated
        return updated
      }
      return null
    } catch { return null }
  }

  async function deleteFolder(folderId: string, strategy?: string, previewToken?: string, sourceOpId?: string): Promise<boolean> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderDelete({ folderId, strategy, previewToken, sourceOpId: opId })
      if (result.ok) {
        folders.value = folders.value.filter(f => f.id !== folderId)
        return true
      }
      return false
    } catch { return false }
  }

  async function assignResource(resourceId: string, resourceType: string, folderId: string, sourceOpId?: string): Promise<boolean> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderAssign({ resourceId, resourceType, folderId, sourceOpId: opId })
      return result.ok
    } catch { return false }
  }

  async function unassignResource(resourceId: string, resourceType: string, sourceOpId?: string): Promise<boolean> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderUnassign({ resourceId, resourceType, sourceOpId: opId })
      return result.ok
    } catch { return false }
  }

  async function syncTagsToChildren(folderId: string, targetResourceIds?: string[], sourceOpId?: string): Promise<{ ok: boolean; updatedCount?: number; code?: string; message?: string }> {
    const opId = sourceOpId || genOpId()
    try {
      const api = getApi()
      if (!api.folderSyncTags) return { ok: false, code: 'NOT_AVAILABLE', message: '同步标签功能不可用' }
      return await api.folderSyncTags({ folderId, targetResourceIds, sourceOpId: opId })
    } catch (err: any) {
      return { ok: false, code: 'ERROR', message: err?.message || '同步失败' }
    }
  }

  async function assignMany(resourceIds: string[], folderId: string, sourceOpId?: string): Promise<{ ok: boolean; assignedCount?: number; code?: string; message?: string }> {
    const opId = sourceOpId || genOpId()
    try {
      const api = getApi()
      if (!api.folderAssignMany) return { ok: false, code: 'NOT_AVAILABLE', message: '批量归属功能不可用' }
      return await api.folderAssignMany({ resourceIds, folderId, sourceOpId: opId })
    } catch (err: any) {
      return { ok: false, code: 'ERROR', message: err?.message || '批量归属失败' }
    }
  }

  async function clearCover(folderId: string, sourceOpId?: string): Promise<{ ok: boolean; code?: string; message?: string }> {
    const opId = sourceOpId || genOpId()
    try {
      const api = getApi()
      if (!api.folderCoverClear) return { ok: false, code: 'NOT_AVAILABLE', message: '清除封面功能不可用' }
      const result = await api.folderCoverClear({ folderId, sourceOpId: opId })
      if (result.ok) {
        const idx = folders.value.findIndex(f => f.id === folderId)
        if (idx !== -1) {
          const updated = { ...folders.value[idx], cachedCoverPath: undefined, coverMode: undefined, coverResourceId: undefined }
          folders.value[idx] = updated as ResourceFolderData
        }
      }
      return result
    } catch (err: any) {
      return { ok: false, code: 'ERROR', message: err?.message || '清除封面失败' }
    }
  }

  // Phase 15: tree operations
  async function folderMove(folderId: string, targetParentFolderId: string | null, expectedOldParentFolderId: string | null, sourceOpId?: string): Promise<boolean> {
    const opId = sourceOpId || genOpId()
    try {
      const result = await getApi().folderMove({ folderId, targetParentFolderId, expectedOldParentFolderId, sourceOpId: opId })
      return result.ok
    } catch { return false }
  }

  async function folderMoveResources(items: Array<{ resourceType: string; resourceId: string; expectedOldParentFolderId: string | null }>, targetFolderId: string | null, sourceOpId?: string): Promise<{ ok: boolean; movedCount?: number; failedResourceId?: string; code?: string; message?: string }> {
    const opId = sourceOpId || genOpId()
    try {
      return await getApi().folderMoveResources({ items, targetFolderId, sourceOpId: opId })
    } catch (err: any) {
      return { ok: false, code: 'ERROR', message: err?.message || '移动资源失败' }
    }
  }

  const utils = { serializeFolder, deserializeFolder, filterMetadata, sanitizeDefaultOpenMode }

  return {
    folders, loading, error, folderCount,
    loadFolders, createFolder, updateFolder, deleteFolder,
    assignResource, unassignResource,
    getChildResources, getChildResourcesResult, getChildCount,
    syncTagsToChildren, assignMany, clearCover,
    folderMove, folderMoveResources,
    ...utils,
  }
}
