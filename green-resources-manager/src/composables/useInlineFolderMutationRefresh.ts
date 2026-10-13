/**
 * useInlineFolderMutationRefresh — Phase 10
 *
 * Composes complete resource actions (from useResourceFolderActions) with
 * folder-expansion state management.
 *
 * Ownership rules:
 * - Complete actions (handleDeleteFolder/handleUnassignResource/handleMoveResource)
 *   own: API call, local parentFolderId update, count refresh, saveData.
 * - This composable owns: collapse-before-delete, reload-expanded-children after
 *   success, and post-import count refresh (only import doesn't go through a
 *   complete resource action).
 */
export interface AssignOutcome {
  assignedCount: number
  warning?: string
}

export interface MutationRefreshDeps {
  getExpandedFolderId: () => string | null
  collapseFolder: () => void
  reloadExpandedChildren: (folderId: string) => Promise<void>

  /** Complete delete action from useResourceFolderActions. Owns API + model + counts + save. */
  deleteFolder: (folderId: string) => Promise<boolean>
  /** Complete unassign action. Owns API + model + counts + save. */
  unassignResource: (resource: any) => Promise<boolean>
  /** Complete move/assign action. Owns API + model + counts + save + picker close. */
  moveResource: (resource: any, targetFolderId: string) => Promise<boolean>
  /** Count refresh — only used for post-import (which doesn't go through a resource action). */
  refreshFolderChildCounts: () => Promise<void>
}

export function useInlineFolderMutationRefresh(deps: MutationRefreshDeps) {
  const {
    getExpandedFolderId,
    collapseFolder,
    reloadExpandedChildren,
    deleteFolder,
    unassignResource,
    moveResource,
    refreshFolderChildCounts,
  } = deps

  /**
   * Delete a folder. If it is the currently expanded folder,
   * collapse first (invalidates in-flight token), then delete.
   * Counts/save handled by the complete deleteFolder action.
   */
  async function deleteFolderAndCollapse(folderId: string): Promise<boolean> {
    if (getExpandedFolderId() === folderId) {
      collapseFolder()
    }
    return await deleteFolder(folderId)
  }

  /**
   * Unassign a resource (complete action handles API + counts + save).
   * On success, reload the current expanded folder's children.
   */
  async function unassignResourceAndRefresh(resource: any): Promise<void> {
    const ok = await unassignResource(resource)
    if (!ok) return
    const fid = getExpandedFolderId()
    if (fid) {
      await reloadExpandedChildren(fid)
    }
  }

  /**
   * Move/assign a resource via the complete action (handles API + model +
   * counts + save + picker close).  On success, reload expanded children.
   */
  async function moveResourceAndRefresh(resource: any, targetFolderId: string): Promise<void> {
    const ok = await moveResource(resource, targetFolderId)
    if (!ok) return
    const fid = getExpandedFolderId()
    if (fid) {
      await reloadExpandedChildren(fid)
    }
  }

  /**
   * Post-import refresh.  Only import does not go through a complete resource
   * action, so we own the count refresh here.
   */
  async function refreshAfterImport(
    targetFolderId: string | null,
    assignOutcome: AssignOutcome,
  ): Promise<void> {
    if (!targetFolderId) return
    if (assignOutcome.assignedCount <= 0) return
    await refreshFolderChildCounts()
    if (getExpandedFolderId() === targetFolderId) {
      await reloadExpandedChildren(targetFolderId)
    }
  }

  return {
    deleteFolderAndCollapse,
    unassignResourceAndRefresh,
    moveResourceAndRefresh,
    refreshAfterImport,
  }
}
