/**
 * rebindStorageHandler — InsertDriveDialog rebind 持久化链（Phase 19 Round 3 v5）
 *
 * App.vue onRebindRequested 与测试共用同一实现。
 * 流程：selectPath → rebindStorage → 成功才 onRebindComplete（→ resolveRebind）；失败 cancel。
 */
import { getInsertDriveDialogCoordinator } from '../services/InsertDriveDialogCoordinator'
import type { StorageBinding } from '../types/storageBinding'

export interface RebindRequestPayload {
  operationId: string
  resourceId?: string
  resourceType?: string
  entryKind?: string
  expectedOldBinding?: StorageBinding
}

export interface RebindDeps {
  selectPath: (entryKind?: string) => Promise<string | null | { path: string }>
  rebindStorage: (
    ident: { resourceId: string; resourceType: string },
    newPath: string,
    expectedOldBinding?: StorageBinding,
  ) => Promise<{ success: boolean; data?: { binding: StorageBinding } }>
  onRebindComplete: (opId: string, binding: StorageBinding) => void
}

export async function handleRebindRequested(payload: RebindRequestPayload, deps: RebindDeps): Promise<void> {
  const capturedOpId = payload.operationId

  let selectResult: string | null | { path: string }
  try {
    selectResult = await deps.selectPath(payload.entryKind)
  } catch {
    getInsertDriveDialogCoordinator().cancel(capturedOpId)
    return
  }
  if (!selectResult) {
    getInsertDriveDialogCoordinator().cancel(capturedOpId)
    return
  }
  const newPath = typeof selectResult === 'string' ? selectResult : selectResult.path
  if (!newPath) {
    getInsertDriveDialogCoordinator().cancel(capturedOpId)
    return
  }

  try {
    const rebindResult = await deps.rebindStorage(
      { resourceId: payload.resourceId || '', resourceType: payload.resourceType || 'other' },
      newPath,
      payload.expectedOldBinding,
    )
    if (rebindResult.success && rebindResult.data?.binding) {
      deps.onRebindComplete(capturedOpId, rebindResult.data.binding)
    } else {
      getInsertDriveDialogCoordinator().cancel(capturedOpId)
    }
  } catch {
    getInsertDriveDialogCoordinator().cancel(capturedOpId)
  }
}
