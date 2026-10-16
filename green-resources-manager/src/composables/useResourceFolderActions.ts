/**
 * useResourceFolderActions — folder assignment/unassignment/deletion helpers.
 * Phase 15: all write actions generate sourceOpId, track via deps,
 * pass opId to composable, and clean up in finally.
 */
import type { Ref } from 'vue'

export interface FolderActionsDeps {
  folderComposable: {
    assignResource: (resourceId: string, resourceType: string, folderId: string, sourceOpId?: string) => Promise<boolean>
    unassignResource: (resourceId: string, resourceType: string, sourceOpId?: string) => Promise<boolean>
    deleteFolder: (folderId: string, strategy?: string, previewToken?: string, sourceOpId?: string) => Promise<boolean>
  }
  items: Ref<any[]>
  folderChildCounts: Ref<Record<string, number>>
  saveData: () => Promise<any>
  refreshFolderChildCounts: () => Promise<void>
  canonicalResourceType: string
  folderPickerTargetResource: Ref<any>
  showFolderPicker: Ref<boolean>
  trackPendingOp?: (sourceOpId: string) => void
  clearPendingOp?: (sourceOpId: string) => void
}

export interface FolderResourceWriteContext {
  isCurrent: () => boolean
  persist: () => Promise<unknown>
  refreshCounts: () => Promise<void>
}

export function useResourceFolderActions(deps: FolderActionsDeps) {
  const {
    folderComposable, items, folderChildCounts, saveData,
    refreshFolderChildCounts, canonicalResourceType,
    folderPickerTargetResource, showFolderPicker,
    trackPendingOp, clearPendingOp,
  } = deps

  function beginOp(): [string, () => void] {
    const id = crypto.randomUUID()
    trackPendingOp?.(id)
    const cleanup = () => clearPendingOp?.(id)
    return [id, cleanup]
  }

  function setResourceParentFolderId(resource: any, folderId: string | null): void {
    if (resource.parentFolderId && typeof resource.parentFolderId === 'object' && 'value' in resource.parentFolderId) {
      resource.parentFolderId.value = folderId
    } else if (resource.parentFolderId !== undefined) {
      resource.parentFolderId = folderId
    }
  }

  async function handleDeleteFolder(folderId: string): Promise<boolean> {
    const [opId, cleanup] = beginOp()
    try {
      const ok = await folderComposable.deleteFolder(folderId, undefined, undefined, opId)
      if (!ok) return false
      for (const item of items.value) {
        const pfid = typeof item.parentFolderId === 'object' && 'value' in item.parentFolderId
          ? item.parentFolderId.value : item.parentFolderId
        if (String(pfid) === String(folderId)) setResourceParentFolderId(item, null)
      }
      const newCounts = { ...folderChildCounts.value }
      delete newCounts[folderId]
      folderChildCounts.value = newCounts
      await saveData()
      return true
    } catch { return false }
    finally { cleanup() }
  }

  async function handleUnassignResource(resource: any, context?: FolderResourceWriteContext): Promise<boolean> {
    const [opId, cleanup] = beginOp()
    try {
      const rid = typeof resource.id === 'object' ? resource.id.value : resource.id
      const ok = await folderComposable.unassignResource(String(rid), canonicalResourceType, opId)
      if (!ok || (context && !context.isCurrent())) return false
      setResourceParentFolderId(resource, null)
      await (context ? context.refreshCounts() : refreshFolderChildCounts())
      if (context && !context.isCurrent()) return false
      await (context ? context.persist() : saveData())
      return !context || context.isCurrent()
    } catch { return false }
    finally { cleanup() }
  }

  async function handleMoveResource(resource: any, selectedFolderId: string, context?: FolderResourceWriteContext): Promise<boolean> {
    const [opId, cleanup] = beginOp()
    try {
      const rid = typeof resource.id === 'object' ? resource.id.value : resource.id
      const ok = await folderComposable.assignResource(String(rid), canonicalResourceType, selectedFolderId, opId)
      if (!ok || (context && !context.isCurrent())) return false
      setResourceParentFolderId(resource, selectedFolderId)
      await (context ? context.refreshCounts() : refreshFolderChildCounts())
      if (context && !context.isCurrent()) return false
      await (context ? context.persist() : saveData())
      if (context && !context.isCurrent()) return false
      showFolderPicker.value = false
      folderPickerTargetResource.value = null
      return true
    } catch { return false }
    finally { cleanup() }
  }

  async function handleFolderPickerSelect(selectedFolderId: string): Promise<boolean> {
    const r = folderPickerTargetResource.value
    if (!r) return false
    return await handleMoveResource(r, selectedFolderId)
  }

  return { setResourceParentFolderId, handleDeleteFolder, handleFolderPickerSelect, handleUnassignResource, handleMoveResource }
}
