import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { FolderWindowScope } from '../../types/ResourceFolder'

export type MyhubBatchDialogKind = 'add-tag' | 'delete-tag' | 'delete-record'

export interface MyhubResourceWriteScope<T> {
  readonly key: string
  readonly version: number
  readonly items: T[]
}

export interface MyhubResourceWriteScopeOptions<T> {
  items: Ref<T[]>
  isFolderWindow: ComputedRef<boolean>
  currentPageId: ComputedRef<string>
  pageConfigId: () => string
  resourceTypeProp: () => string | null | undefined
  folderWindowScope: () => FolderWindowScope | null
  onScopeChanged: () => void
}

export interface MyhubResourceWriteScopeController<T> {
  showBookmarkImportDialog: Ref<boolean>
  showBatchAddTagDialog: Ref<boolean>
  showBatchDeleteTagDialog: Ref<boolean>
  showBatchDeleteConfirmDialog: Ref<boolean>
  batchSavePending: Ref<boolean>
  batchSaveScopeKey: ComputedRef<string>
  captureBatchSaveScope: () => MyhubResourceWriteScope<T>
  isBatchSaveScopeCurrent: (scope: MyhubResourceWriteScope<T>) => boolean
  advancePresentation: (kind: MyhubBatchDialogKind) => number
  presentationId: (kind: MyhubBatchDialogKind) => number
  isDialogPresentationCurrent: (kind: MyhubBatchDialogKind, id: number, scope: MyhubResourceWriteScope<T>) => boolean
  currentScopeVersion: () => number
  isDisposed: () => boolean
}

/** One page/window identity and pending-write session for all resource mutations. */
export function useMyhubResourceWriteScope<T>(options: MyhubResourceWriteScopeOptions<T>): MyhubResourceWriteScopeController<T> {
  const {
    items,
    isFolderWindow,
    currentPageId,
    pageConfigId,
    resourceTypeProp,
    folderWindowScope,
    onScopeChanged,
  } = options

  const showBookmarkImportDialog = ref(false)
  const showBatchAddTagDialog = ref(false)
  const showBatchDeleteTagDialog = ref(false)
  const showBatchDeleteConfirmDialog = ref(false)
  const batchSavePending = ref(false)
  let batchSaveScopeVersion = 0
  let batchSaveDisposed = false
  let batchAddTagPresentationId = 0
  let batchDeleteTagPresentationId = 0
  let batchDeletePresentationId = 0

  const batchSaveScopeKey = computed(() => {
    const scope = folderWindowScope()
    return JSON.stringify([
      isFolderWindow.value ? 'folder-window' : 'page',
      currentPageId.value,
      pageConfigId(),
      resourceTypeProp() ?? '',
      scope?.pageId ?? '',
      scope?.folderId ?? '',
    ])
  })

  watch(batchSaveScopeKey, () => {
    batchSaveScopeVersion += 1
    batchAddTagPresentationId += 1
    batchDeleteTagPresentationId += 1
    batchDeletePresentationId += 1
    showBatchAddTagDialog.value = false
    showBatchDeleteTagDialog.value = false
    showBatchDeleteConfirmDialog.value = false
    showBookmarkImportDialog.value = false
    onScopeChanged()
  }, { flush: 'sync' })

  const captureBatchSaveScope = (): MyhubResourceWriteScope<T> => ({
    key: batchSaveScopeKey.value,
    version: batchSaveScopeVersion,
    items: items.value,
  })

  const isBatchSaveScopeCurrent = (scope: MyhubResourceWriteScope<T>): boolean => !batchSaveDisposed
    && scope.version === batchSaveScopeVersion
    && scope.key === batchSaveScopeKey.value
    && scope.items === items.value

  const advancePresentation = (kind: MyhubBatchDialogKind): number => {
    if (kind === 'add-tag') return ++batchAddTagPresentationId
    if (kind === 'delete-tag') return ++batchDeleteTagPresentationId
    return ++batchDeletePresentationId
  }

  const presentationId = (kind: MyhubBatchDialogKind): number => {
    if (kind === 'add-tag') return batchAddTagPresentationId
    if (kind === 'delete-tag') return batchDeleteTagPresentationId
    return batchDeletePresentationId
  }

  const isDialogPresentationCurrent = (
    kind: MyhubBatchDialogKind,
    id: number,
    scope: MyhubResourceWriteScope<T>,
  ): boolean => {
    if (!isBatchSaveScopeCurrent(scope)) return false
    if (kind === 'add-tag') return id === batchAddTagPresentationId && showBatchAddTagDialog.value
    if (kind === 'delete-tag') return id === batchDeleteTagPresentationId && showBatchDeleteTagDialog.value
    return id === batchDeletePresentationId && showBatchDeleteConfirmDialog.value
  }

  const dispose = () => {
    if (batchSaveDisposed) return
    batchSaveDisposed = true
    batchSaveScopeVersion += 1
    batchAddTagPresentationId += 1
    batchDeleteTagPresentationId += 1
    batchDeletePresentationId += 1
  }
  onBeforeUnmount(dispose)

  return {
    showBookmarkImportDialog,
    showBatchAddTagDialog,
    showBatchDeleteTagDialog,
    showBatchDeleteConfirmDialog,
    batchSavePending,
    batchSaveScopeKey,
    captureBatchSaveScope,
    isBatchSaveScopeCurrent,
    advancePresentation,
    presentationId,
    isDialogPresentationCurrent,
    currentScopeVersion: () => batchSaveScopeVersion,
    isDisposed: () => batchSaveDisposed,
  }
}
