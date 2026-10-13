/**
 * Phase 9: Folder create-import flow helper.
 *
 * Extracted from GenericResourceView.handleBatchImportConfirm so that
 * the assignMany + context-clear logic is a testable production unit.
 */
import type { BatchImportSummary } from '../types/batch-import'

export interface AssignManyResult {
  ok: boolean
  assignedCount?: number
  code?: string
  message?: string
}

export interface FolderImportAssignResult {
  /** Whether assignMany was attempted (there were success IDs) */
  assigned: boolean
  /** Number of resources assigned (if successful) */
  assignedCount: number
  /** Warning message to show to the user, or null */
  warning: string | null
}

/**
 * Extract success resourceIds from a BatchImportSummary.
 * Matches GenericResourceView.handleBatchImportConfirm line 3413-3414 pattern.
 */
export function extractSuccessResourceIds(summary: BatchImportSummary): string[] {
  if (!summary || !summary.items) return []
  return summary.items
    .filter((i) => i.status === 'success' && i.resourceId)
    .map((i) => i.resourceId!)
}

/**
 * Assign successfully imported resources to a folder.
 * Calls assignMany exactly once if there are success IDs.
 * Returns a result indicating whether assignment happened and any warning.
 *
 * @param summary  - BatchImportSummary from a completed import
 * @param folderId - Target folder ID
 * @param sourceOpId - operation ID for echo suppression
 * @param assignMany - Function that calls the folderAssignMany IPC
 * @returns FolderImportAssignResult
 */
export async function assignImportedResourcesToFolder(
  summary: BatchImportSummary | null,
  folderId: string,
  sourceOpId: string,
  assignMany: (resourceIds: string[], folderId: string, sourceOpId: string) => Promise<AssignManyResult>,
): Promise<FolderImportAssignResult> {
  const resourceIds = extractSuccessResourceIds(summary!)

  if (resourceIds.length === 0) {
    return { assigned: false, assignedCount: 0, warning: null }
  }

  try {
    const assignResult = await assignMany(resourceIds, folderId, sourceOpId)
    if (!assignResult.ok) {
      return {
        assigned: true,
        assignedCount: 0,
        warning: assignResult.message || '资源已导入但未能归属到文件夹',
      }
    }
    return {
      assigned: true,
      assignedCount: resourceIds.length,
      warning: null,
    }
  } catch (err: any) {
    return {
      assigned: true,
      assignedCount: 0,
      warning: '资源已导入但未能归属到文件夹',
    }
  }
}

/**
 * Orchestrated import-to-folder flow with sourceOpId tracking.
 * Only generates and tracks sourceOpId when there are success IDs.
 * Automatically cleans up the pending op via finally.
 *
 * @returns FolderImportAssignResult
 */
export async function assignImportedWithTracking(
  summary: BatchImportSummary | null,
  folderId: string,
  assignMany: (resourceIds: string[], folderId: string, sourceOpId: string) => Promise<AssignManyResult>,
  trackPendingOp: (id: string) => void,
  clearPendingOp: (id: string) => void,
): Promise<FolderImportAssignResult> {
  const resourceIds = extractSuccessResourceIds(summary!)

  if (resourceIds.length === 0) {
    return { assigned: false, assignedCount: 0, warning: null }
  }

  const sourceOpId = crypto.randomUUID()
  trackPendingOp(sourceOpId)
  try {
    return await assignImportedResourcesToFolder(summary, folderId, sourceOpId, assignMany)
  } finally {
    clearPendingOp(sourceOpId)
  }
}
