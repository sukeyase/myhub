/**
 * Resource Folder IPC Handlers — Phase 15
 *
 * Registers 22 IPC channels for folder operations.
 * All handlers validate senderFrame, input shape, delegate to
 * ResourceFolderRepository, broadcast folders-changed on write success,
 * and return sanitized { ok, code?, message?, data? } responses.
 *
 * previewToken management is owned entirely by the Repository module.
 * Handlers only validate senderFrame, input shape, sourceOpId,
 * call Repository, and broadcast on successful writes.
 */

const repo = require('../database/resource-folder-repository')
const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')

// ---------------------------------------------------------------------------
// UUID v4 validation (sourceOpId)
// ---------------------------------------------------------------------------

const SOURCE_OP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function validateSourceOpId(opId) {
  return typeof opId === 'string' && opId.length === 36 && SOURCE_OP_ID_RE.test(opId)
}

// ---------------------------------------------------------------------------
// UNAUTHORIZED envelope
// ---------------------------------------------------------------------------

function unauthorized() {
  return { ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' }
}

// ---------------------------------------------------------------------------
// Broadcast infrastructure
// ---------------------------------------------------------------------------

let broadcastSeq = 0
let _getAllWindows = null // injectable for tests

function _defaultGetAllWindows() {
  try {
    const { BrowserWindow } = require('electron')
    return BrowserWindow.getAllWindows()
  } catch (_) {
    return []
  }
}

function setGetAllWindows(fn) { _getAllWindows = fn }

function broadcast(payload) {
  const windows = _getAllWindows ? _getAllWindows() : _defaultGetAllWindows()
  for (const win of windows) {
    if (win.isDestroyed()) continue
    try { win.webContents.send('folders-changed', payload) } catch (_) { /* isolate */ }
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

function registerFolderIpcHandlers(ipcMain, lifecycleCallbacks) {
  // ---- folder-create ----
  secureHandle(ipcMain, 'folder-create', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.pageId || !input.resourceType || !input.folder) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    if (!input.folder.name || String(input.folder.name).trim() === '') {
      return { ok: false, code: 'INVALID_INPUT', message: '文件夹名称不能为空' }
    }
    const result = await repo.createFolder({
      pageId: input.pageId,
      resourceType: input.resourceType,
      name: input.folder.name,
      description: input.folder.description,
      tags: input.folder.tags,
      metadata: input.folder.metadata,
      physicalFolderPath: input.folder.physicalFolderPath,
      storageBinding: input.folder.storageBinding,
      defaultOpenMode: input.folder.defaultOpenMode,
      parentFolderId: input.folder.parentFolderId ?? null,
    })
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'create', pageId: input.pageId,
        folderId: result.data?.id,
        affectedFolderIds: result.data?.parentFolderId ? [result.data.parentFolderId] : [],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-update ----
  secureHandle(ipcMain, 'folder-update', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.updates) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const result = await repo.updateFolder(input.folderId, input.updates)
    if (result.ok && lifecycleCallbacks?.onFolderUpdated) {
      lifecycleCallbacks.onFolderUpdated(input.folderId, result.data)
    }
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'update', pageId: result.data?.pageId || '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-get ----
  secureHandle(ipcMain, 'folder-get', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    return await repo.getFolderById(input.folderId)
  })

  // ---- folder-list ----
  secureHandle(ipcMain, 'folder-list', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.pageId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 pageId' }
    }
    const resourceTypes = input.resourceType
    if (!resourceTypes || (Array.isArray(resourceTypes) && resourceTypes.length === 0)) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 resourceType' }
    }
    return await repo.getFoldersByPage(input.pageId, resourceTypes)
  })

  // ---- folder-delete ----
  secureHandle(ipcMain, 'folder-delete', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const result = await repo.deleteFolder({
      folderId: input.folderId,
      strategy: input.strategy,
      previewToken: input.previewToken,
    })
    if (result.ok && lifecycleCallbacks?.onFolderDeleted) {
      lifecycleCallbacks.onFolderDeleted(input.folderId)
    }
    if (result.ok) {
      const changeType = input.strategy === 'purge-records' ? 'delete-purge' : 'delete-promote'
      broadcastSeq++
      broadcast({
        changeType, pageId: '',
        folderId: input.folderId,
        affectedFolderIds: result.deletedFolders ? [input.folderId] : [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-move (Phase 15) ----
  secureHandle(ipcMain, 'folder-move', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    if (!('expectedOldParentFolderId' in input)) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 expectedOldParentFolderId' }
    }
    const result = await repo.moveFolder({
      folderId: input.folderId,
      targetParentFolderId: input.targetParentFolderId,
      expectedOldParentFolderId: input.expectedOldParentFolderId,
    })
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'move', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-move-resources (Phase 15) ----
  secureHandle(ipcMain, 'folder-move-resources', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.items || !Array.isArray(input.items)) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const affectedFolderIds = new Set(input.targetFolderId ? [input.targetFolderId] : [])
    const result = await repo.moveResourcesToFolder({
      items: input.items,
      targetFolderId: input.targetFolderId,
      sourceOpId: input.sourceOpId,
    }, affectedFolderIds)
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'resources-moved', pageId: '',
        folderId: input.targetFolderId,
        affectedFolderIds: [...affectedFolderIds],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-tree-children (Phase 15) ----
  secureHandle(ipcMain, 'folder-tree-children', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.pageId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 pageId' }
    }
    return await repo.listFolderChildren(input.pageId, input.parentFolderId ?? null)
  })

  // ---- folder-ancestors (Phase 15) ----
  secureHandle(ipcMain, 'folder-ancestors', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    return await repo.getFolderAncestors(input.folderId)
  })

  // ---- folder-child-counts (Phase 15) ----
  secureHandle(ipcMain, 'folder-child-counts', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.pageId || !input.folderIds || !Array.isArray(input.folderIds)) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    return await repo.getFolderChildCounts(input.pageId, input.folderIds)
  })

  // ---- folder-delete-preview (Phase 15) ----
  secureHandle(ipcMain, 'folder-delete-preview', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    return await repo.getFolderDeletePreview(input.folderId)
  })

  // ---- folder-tree-search (Phase 15) ----
  secureHandle(ipcMain, 'folder-tree-search', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.pageId || !input.query) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    return await repo.searchFolderTree({
      pageId: input.pageId,
      query: input.query,
      limit: input.limit,
    })
  })

  // ---- folder-children ----
  secureHandle(ipcMain, 'folder-children', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    return await repo.getChildResources(input.folderId)
  })

  // ---- folder-assign ----
  secureHandle(ipcMain, 'folder-assign', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.resourceId || !input.resourceType || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const affectedFolderIds = new Set([input.folderId])
    const result = await repo.assignResourceToFolder(
      input.resourceId, input.resourceType, input.folderId, affectedFolderIds
    )
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'resources-moved', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [...affectedFolderIds],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-unassign ----
  secureHandle(ipcMain, 'folder-unassign', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.resourceId || !input.resourceType) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const affectedFolderIds = new Set()
    const result = await repo.unassignResourceFromFolder(input.resourceId, input.resourceType, affectedFolderIds)
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'resources-moved', pageId: '',
        affectedFolderIds: [...affectedFolderIds],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- folder-assign-many ----
  secureHandle(ipcMain, 'folder-assign-many', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.resourceIds || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    if (!Array.isArray(input.resourceIds) || input.resourceIds.length === 0) {
      return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 无效' }
    }
    const uniqueIds = [...new Set(input.resourceIds)]
    for (const rid of uniqueIds) {
      if (typeof rid !== 'string' || rid.trim().length === 0) {
        return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 包含无效 ID' }
      }
    }
    const result = await repo.assignManyResources(uniqueIds, input.folderId)
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'resources-moved', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // ---- Phase 9: Cover lifecycle ----

  // folder-cover-stage
  secureHandle(ipcMain, 'folder-cover-stage', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.coverMode || !input.operationId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    return await repo.stageFolderCover({
      folderId: input.folderId, coverMode: input.coverMode,
      coverResourceId: input.coverResourceId, sourcePath: input.sourcePath,
      operationId: input.operationId,
    })
  })

  // folder-cover-finalize
  secureHandle(ipcMain, 'folder-cover-finalize', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.stagingToken || !input.expectedOperationId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const result = await repo.finalizeFolderCover({
      folderId: input.folderId, stagingToken: input.stagingToken,
      expectedOperationId: input.expectedOperationId,
    })
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'update', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // folder-cover-discard
  secureHandle(ipcMain, 'folder-cover-discard', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.stagingToken || !input.expectedOperationId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    return await repo.discardFolderCoverStage({
      folderId: input.folderId, stagingToken: input.stagingToken,
      expectedOperationId: input.expectedOperationId,
    })
  })

  // folder-cover-clear
  secureHandle(ipcMain, 'folder-cover-clear', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 folderId' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    const result = await repo.clearFolderCover(input.folderId)
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'update', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })

  // folder-cover-staging-preview
  secureHandle(ipcMain, 'folder-cover-staging-preview', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.stagingToken) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    return await repo.getStagingPreviewDataUrl(input.folderId, input.stagingToken)
  })

  // ---- Phase 9: Tag sync ----

  // folder-sync-tags
  secureHandle(ipcMain, 'folder-sync-tags', async (event, input) => {
    if (!validateSenderFrame(event)) return unauthorized()
    if (!input || !input.folderId || !input.targetResourceIds) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少必填参数' }
    }
    if (!validateSourceOpId(input.sourceOpId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'sourceOpId 无效' }
    }
    if (!Array.isArray(input.targetResourceIds) || input.targetResourceIds.length === 0) {
      return { ok: false, code: 'INVALID_INPUT', message: 'targetResourceIds 无效' }
    }
    const uniqueIds = [...new Set(input.targetResourceIds)]
    for (const rid of uniqueIds) {
      if (typeof rid !== 'string' || rid.trim().length === 0) {
        return { ok: false, code: 'INVALID_INPUT', message: 'targetResourceIds 包含无效 ID' }
      }
    }
    const result = await repo.syncFolderTags(input.folderId, uniqueIds)
    if (result.ok) {
      broadcastSeq++
      broadcast({
        changeType: 'update', pageId: '',
        folderId: input.folderId,
        affectedFolderIds: [input.folderId],
        invalidateScope: 'nodes', sourceOpId: input.sourceOpId, seq: broadcastSeq,
      })
    }
    return result
  })
}

module.exports = { registerFolderIpcHandlers, setGetAllWindows }
