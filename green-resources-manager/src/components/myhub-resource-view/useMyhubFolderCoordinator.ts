import type { ComputedRef, Ref } from 'vue'
import i18n from '../../locales'
import notify from '../../utils/NotificationService'
import coverManager from '../../utils/CoverManager'
import { useBatchImportCoordinator } from '../../composables/useBatchImportCoordinator'
import { useResourceFolderActions } from '../../composables/useResourceFolderActions'
import type { MyhubResourceWriteScope, MyhubResourceWriteScopeController } from './useMyhubResourceWriteScope'
import type { useMyhubFolderState } from './useMyhubFolderState'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import type { ResourceFolderData } from '../../types/ResourceFolder'
import { errorMessageOrFallback } from './errorMessage'

type FolderState = ReturnType<typeof useMyhubFolderState>
type PageWriteScope = MyhubResourceWriteScope<BaseResources>

type PendingFolderContext = { folderId: string; folderTags: string[]; syncTags: boolean }
type PageWrites = {
  isPreparing(): boolean
  track<T>(operation: Promise<T>): Promise<T>
}

type FolderCoordinatorOptions = {
  folderState: FolderState
  currentPageId: ComputedRef<string>
  pageConfigId: ComputedRef<string | undefined>
  resourceType: ComputedRef<string>
  canonicalResourceType: string
  items: Ref<BaseResources[]>
  isElectronEnvironment: Ref<boolean>
  pendingFolderContext: Ref<PendingFolderContext | null>
  writeScope: MyhubResourceWriteScopeController<BaseResources>
  pageWrites: PageWrites
  captureBatchSaveScope: () => PageWriteScope
  isBatchSaveScopeCurrent: (scope: PageWriteScope) => boolean
  persistPageScope: (scope: PageWriteScope) => Promise<unknown>
  enqueueResourceViewWrite: <T>(scope: PageWriteScope, task: (scope: PageWriteScope) => Promise<T>) => Promise<T>
  folderActions: ReturnType<typeof useResourceFolderActions>
  batchImportCoordinator: ReturnType<typeof useBatchImportCoordinator>
  saveData: () => Promise<void>
  reloadCurrentView: () => Promise<void>
}

/** Owns folder creation, edit and picker transactions for the resource library. */
export function useMyhubFolderCoordinator(options: FolderCoordinatorOptions) {
  const {
    folderState,
    currentPageId,
    pageConfigId,
    resourceType,
    canonicalResourceType,
    items,
    isElectronEnvironment,
    pendingFolderContext,
    writeScope,
    pageWrites,
    captureBatchSaveScope,
    isBatchSaveScopeCurrent,
    persistPageScope,
    enqueueResourceViewWrite,
    folderActions,
    batchImportCoordinator,
    saveData,
    reloadCurrentView,
  } = options
  const {
    folderComposable,
    folderTree,
    showFolderDialog,
    folderDialogMode,
    editingFolder,
    showFolderPicker,
    folderPickerSaving,
    folderPickerSaveFailed,
    pickerMode,
    pickerTargetResource,
    pickerTargetFolder,
    pendingCreateParentFolderId,
    folderDialogSaving,
    folderDialogSaveFailed,
    folderDialogFromPicker,
    isFolderDialogDisposed,
    folderChildCounts,
    refreshFolderChildCounts,
    expandedFolderId,
    reloadExpandedChildren,
  } = folderState
  const { handleMoveResource, handleUnassignResource } = folderActions

  const openAddFolderDialog = (parentId?: string | null) => {
    if (folderDialogSaving.value || isFolderDialogDisposed()) return
    folderDialogFromPicker.value = false
    folderDialogMode.value = 'add'
    editingFolder.value = null
    pendingCreateParentFolderId.value = parentId ?? null
    showFolderDialog.value = true
  }

  const openFolderDialogFromPicker = () => {
    if (!showFolderPicker.value || folderDialogSaving.value || folderPickerSaving.value || isFolderDialogDisposed()) return
    openAddFolderDialog()
    folderDialogFromPicker.value = true
    // Suspend presentation only: the existing picker still owns its resource/move target.
    showFolderPicker.value = false
  }

  const openEditFolderDialog = (folder: ResourceFolderData) => {
    if (folderDialogSaving.value || isFolderDialogDisposed()) return
    folderDialogFromPicker.value = false
    folderDialogMode.value = 'edit'
    editingFolder.value = folder
    showFolderDialog.value = true
  }

  const closeFolderDialog = () => {
    if (folderDialogSaving.value || isFolderDialogDisposed()) return
    showFolderDialog.value = false
    folderDialogSaveFailed.value = false
    pendingCreateParentFolderId.value = null
    if (folderDialogFromPicker.value) {
      folderDialogFromPicker.value = false
      showFolderPicker.value = true
    }
  }

  type FolderDialogPayload = {
    name: string
    description?: string
    tags?: string[]
    metadata?: Record<string, unknown>
    physicalFolderPath?: string
    storageBinding?: ResourceFolderData['storageBinding']
    defaultOpenMode?: ResourceFolderData['defaultOpenMode']
    parentFolderId?: string | null
    syncTagsToNewImports?: boolean
    coverMode?: ResourceFolderData['coverMode']
    coverResourceId?: string
    cachedCoverPath?: string
    hasStagingCover?: boolean
  }

  const handleFolderConfirm = (folderData: FolderDialogPayload): Promise<void> => {
    if (folderDialogSaving.value || isFolderDialogDisposed() || pageWrites.isPreparing()) return Promise.resolve()
    const pageId = pageConfigId.value
    if (!pageId) return Promise.resolve()
    const dialogMode = folderDialogMode.value
    const editFolderId = editingFolder.value?.id
    const createParentId = pendingCreateParentFolderId.value
    const sourceOpId = crypto.randomUUID()
    const returnToPicker = folderDialogFromPicker.value
    const dialogScope = writeScope.batchSaveScopeKey.value
    const dialogScopeVersion = writeScope.currentScopeVersion()
    const isDialogCurrent = () => !isFolderDialogDisposed()
      && dialogScope === writeScope.batchSaveScopeKey.value
      && dialogScopeVersion === writeScope.currentScopeVersion()
    folderDialogSaving.value = true
    folderTree.trackPendingOp(sourceOpId)
    // Reuse the page's existing exit owner: an admitted save (including cover
    // finalization) must settle before quit; no second drain lifecycle.
    return pageWrites.track((async () => {
      try {
        if (dialogMode === 'add') {
          const syncTags = folderData.syncTagsToNewImports ?? true
          const {
            syncTagsToNewImports: _syncTagsToNewImports,
            coverMode: _coverMode,
            coverResourceId: _coverResourceId,
            cachedCoverPath: _cachedCoverPath,
            hasStagingCover: _hasStagingCover,
            parentFolderId: _parentFolderId,
            ...folderFields
          } = folderData
          const result = await folderComposable.createFolder({
            pageId,
            resourceType: canonicalResourceType,
            folder: { ...folderFields, parentFolderId: createParentId },
          }, sourceOpId, isDialogCurrent)
          if (!result && isDialogCurrent()) folderDialogSaveFailed.value = true
          if (result && isDialogCurrent()) {
            folderDialogSaveFailed.value = false
            showFolderDialog.value = false
            await refreshFolderChildCounts()
            if (!isDialogCurrent()) return
            if (returnToPicker) {
              folderDialogFromPicker.value = false
              pendingCreateParentFolderId.value = null
              showFolderPicker.value = true
              return
            }
            if (pageWrites.isPreparing()) return
            const capturedFolderId = result.id
            const capturedFolderTags = result.tags || []
            pendingFolderContext.value = {
              folderId: capturedFolderId,
              folderTags: capturedFolderTags,
              syncTags,
            }
            if (isElectronEnvironment.value && window.electronAPI) {
              batchImportCoordinator.openForResourcePage({
                pageId: currentPageId.value || pageId,
                resourceType: resourceType.value,
                existingItems: items,
                saveData,
                notify,
                targetFolderContext: {
                  targetFolderId: capturedFolderId,
                  syncFolderTags: syncTags,
                  folderTags: capturedFolderTags,
                },
                mgPageId: currentPageId.value,
                onCleanup: () => { pendingFolderContext.value = null },
                onImported: async () => {
                  await reloadCurrentView()
                  if (capturedFolderId) folderTree.refreshNode(capturedFolderId)
                  pendingFolderContext.value = null
                },
              })
            }
          }
        } else if (editFolderId) {
          const {
            coverMode, coverResourceId, cachedCoverPath, hasStagingCover,
            parentFolderId, syncTagsToNewImports, ...updatableFields
          } = folderData
          const result = await folderComposable.updateFolder(editFolderId, updatableFields, sourceOpId, isDialogCurrent)
          if (!result && isDialogCurrent()) folderDialogSaveFailed.value = true
          if (result && isDialogCurrent()) {
            if (hasStagingCover && coverMode) {
              const finalResult = await coverManager.finalizeFolderCover({
                folderId: editFolderId,
                coverMode,
                coverResourceId,
              })
              if (!isDialogCurrent()) return
              if (!finalResult.ok) {
                folderDialogSaveFailed.value = true
                notify.toast('warning', '封面设置失败', `文件夹信息已保存，封面设置失败：${finalResult.message || '未知错误'}`)
                return
              }
            }
            folderDialogSaveFailed.value = false
            showFolderDialog.value = false
          }
        }
      } catch {
        if (isDialogCurrent()) folderDialogSaveFailed.value = true
      } finally {
        if (folderDialogSaveFailed.value && isDialogCurrent()) {
          notify.toast('error', '保存失败', '文件夹未能完整保存，请重试或取消')
        }
        folderTree.clearPendingOp(sourceOpId)
        folderDialogSaving.value = false
      }
    })())
  }

  const openFolderPickerForResource = (resource: BaseResources) => {
    if (folderPickerSaving.value || isFolderDialogDisposed() || pageWrites.isPreparing()) return
    pickerMode.value = 'assign-resource'
    pickerTargetResource.value = resource
    pickerTargetFolder.value = null
    showFolderPicker.value = true
  }
  const openFolderPickerForMoveResource = (resource: BaseResources) => {
    if (folderPickerSaving.value || isFolderDialogDisposed() || pageWrites.isPreparing()) return
    pickerMode.value = 'move-resource'
    pickerTargetResource.value = resource
    pickerTargetFolder.value = null
    showFolderPicker.value = true
  }
  const openFolderPickerForMoveFolder = (folder: ResourceFolderData) => {
    if (folderPickerSaving.value || isFolderDialogDisposed() || pageWrites.isPreparing()) return
    pickerMode.value = 'move-folder'
    pickerTargetFolder.value = folder
    pickerTargetResource.value = null
    showFolderPicker.value = true
  }

  const closeFolderPicker = () => {
    if (folderPickerSaving.value) return
    folderPickerSaveFailed.value = false
    showFolderPicker.value = false
    pickerTargetResource.value = null
    pickerTargetFolder.value = null
  }

  const handlePickerSelect = async (selectedFolderId: string | null) => {
    if (folderPickerSaving.value || pageWrites.isPreparing() || isFolderDialogDisposed()) return
    if (pickerMode.value === 'move-folder' && pickerTargetFolder.value) {
      const folder = pickerTargetFolder.value
      const oldParent = folder.parentFolderId ?? null
      const sourceOpId = crypto.randomUUID()
      folderTree.trackPendingOp(sourceOpId)
      try {
        const api = window.electronAPI
        if (!api?.folderMove) throw new Error('Folder move API is unavailable')
        const result = await api.folderMove({
          folderId: folder.id,
          targetParentFolderId: selectedFolderId,
          expectedOldParentFolderId: oldParent,
          sourceOpId,
        })
        if (result.ok) {
          closeFolderPicker()
          await folderState.loadFolders()
          if (oldParent) folderTree.invalidateNode(oldParent)
          if (selectedFolderId) folderTree.invalidateNode(selectedFolderId)
          void refreshFolderChildCounts()
        } else {
          notify.toast('error', '移动失败', result.message || '移动文件夹失败')
        }
      } catch (error: unknown) {
        notify.toast('error', '移动失败', errorMessageOrFallback(error, '未知错误'))
      } finally {
        folderTree.clearPendingOp(sourceOpId)
      }
      return
    }

    const resource = pickerTargetResource.value
    if (!resource || (pickerMode.value === 'assign-resource' && !selectedFolderId)) return
    const scope = captureBatchSaveScope()
    const isCurrent = () => isBatchSaveScopeCurrent(scope)
    const previousParent = BaseResources.extractPrimitiveValue(resource.parentFolderId)
    const context = {
      isCurrent,
      persist: () => persistPageScope(scope),
      refreshCounts: () => refreshFolderChildCounts(isCurrent),
    }
    folderPickerSaving.value = true
    try {
      await enqueueResourceViewWrite(scope, async () => {
        const ok = selectedFolderId
          ? await handleMoveResource(resource, selectedFolderId, context)
          : await handleUnassignResource(resource, context)
        if (!isCurrent()) return
        if (!ok) {
          folderPickerSaveFailed.value = true
          notify.toast('error', '操作失败', '文件夹归属未能完整保存，请重试或取消')
          return
        }
        folderPickerSaveFailed.value = false
        showFolderPicker.value = false
        pickerTargetResource.value = null
        pickerTargetFolder.value = null
        const affected = new Set([previousParent, selectedFolderId].filter((id): id is string => typeof id === 'string' && !!id))
        for (const folderId of affected) {
          if (!isCurrent()) return
          await folderTree.refreshNode(folderId)
        }
        const expanded = expandedFolderId.value
        if (expanded && isCurrent()) await reloadExpandedChildren(expanded)
      })
    } catch {
      if (isCurrent()) {
        folderPickerSaveFailed.value = true
        notify.toast('error', '操作失败', '文件夹归属未能完整保存，请重试或取消')
      }
    } finally {
      folderPickerSaving.value = false
    }
  }

  const resetForScopeChange = () => {
    if (folderDialogMode.value === 'add') {
      showFolderDialog.value = false
      folderDialogSaveFailed.value = false
    }
    showFolderPicker.value = false
    folderPickerSaveFailed.value = false
    folderDialogFromPicker.value = false
    pendingCreateParentFolderId.value = null
    pickerTargetResource.value = null
    pickerTargetFolder.value = null
  }

  return {
    openAddFolderDialog,
    openEditFolderDialog,
    openFolderDialogFromPicker,
    closeFolderDialog,
    handleFolderConfirm,
    openFolderPickerForResource,
    openFolderPickerForMoveResource,
    openFolderPickerForMoveFolder,
    closeFolderPicker,
    handlePickerSelect,
    resetForScopeChange,
  }
}
