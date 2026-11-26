import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import i18n from '../../locales'
import { useDescendantScan } from '../../composables/useDescendantScan'
import { useInlineFolderExpansion } from '../../composables/useInlineFolderExpansion'
import { useFolderTree } from '../../composables/useFolderTree'
import { useResourceFolders } from '../../composables/useResourceFolders'
import { createResourceClassByTypeMap } from '../../utils/resourceTypeRegistry'
import type { ResourceFolderData } from '../../types/ResourceFolder'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'

export interface MyhubFolderStateOptions {
  currentPageId: ComputedRef<string>
  resourceType: ComputedRef<string>
  canonicalResourceType: string
  items: Ref<BaseResources[]>
}

/** Owns the page folder controllers and all folder dialog/tree presentation state. */
export function useMyhubFolderState(options: MyhubFolderStateOptions) {
  const { currentPageId, resourceType, canonicalResourceType, items } = options
  const folderComposable = useResourceFolders()
  const folderTree = useFolderTree()
  const folderTreeResourceClassByType = createResourceClassByTypeMap()
  const folderTreeResourceInstances = new WeakMap<object, BaseResources>()

  const showFolderDialog = ref(false)
  const folderDialogMode = ref<'add' | 'edit'>('add')
  const editingFolder = ref<ResourceFolderData | null>(null)
  const showFolderPicker = ref(false)
  const folderPickerSaving = ref(false)
  const folderPickerSaveFailed = ref(false)
  const pickerMode = ref<'assign-resource' | 'move-resource' | 'move-folder'>('assign-resource')
  const pickerTargetResource = ref<BaseResources | null>(null)
  const pickerTargetFolder = ref<ResourceFolderData | null>(null)
  const pickerShowRootOption = computed(() => pickerMode.value === 'move-resource' || pickerMode.value === 'move-folder')
  const descendantScan = useDescendantScan({
    getApi: () => window.electronAPI,
    getPageId: () => currentPageId.value,
  })
  const pickerDisabledFolderIds = descendantScan.disabledFolderIds
  const pickerDescendantScanning = descendantScan.scanning
  const pickerDescendantError = descendantScan.error

  watch(showFolderPicker, (open) => {
    if (!open) {
      descendantScan.reset()
      return
    }
    if (pickerMode.value === 'move-folder' && pickerTargetFolder.value) {
      descendantScan.startScan(pickerTargetFolder.value.id)
    } else {
      pickerDisabledFolderIds.value = []
    }
  }, { immediate: false })

  const pickerTitle = computed(() => {
    if (pickerMode.value === 'move-folder') return i18n.global.t('common.folders.tree.moveFolderTitle')
    if (pickerMode.value === 'move-resource') return i18n.global.t('common.folders.tree.moveResourceTitle')
    return i18n.global.t('common.folders.tree.selectTargetFolder')
  })
  const pendingCreateParentFolderId = ref<string | null>(null)
  const folderDialogSaving = ref(false)
  const folderDialogSaveFailed = ref(false)
  const folderDialogFromPicker = ref(false)
  let folderDialogDisposed = false

  const pendingCreateParentFolderName = computed(() => {
    const parentId = pendingCreateParentFolderId.value
    if (!parentId) return ''
    const known = new Map(folderComposable.folders.value.map(folder => [folder.id, folder]))
    for (const cache of folderTree.childrenCache.value.values()) {
      for (const folder of cache.folders) known.set(folder.id, folder)
    }
    const parts: string[] = []
    const seen = new Set<string>()
    let id: string | null = parentId
    while (id && !seen.has(id)) {
      seen.add(id)
      const folder = known.get(id)
      if (!folder) break
      parts.unshift(folder.name)
      id = folder.parentFolderId ?? null
    }
    return parts.join(' / ') || i18n.global.t('common.folders.tree.unnamed')
  })

  const showSyncTagsDialog = ref(false)
  const showFolderCoverPicker = ref(false)
  const pendingFolderContext = ref<{ folderId: string; folderTags: string[]; syncTags: boolean } | null>(null)
  const showDeleteConfirm = ref(false)
  const deletingFolder = ref<ResourceFolderData | null>(null)
  const deletePreview = ref<unknown>(null)
  const deletePreviewLoading = ref(false)
  const deleteConfirming = ref(false)
  const deletePreviewError = ref<string | null>(null)

  const expansion = useInlineFolderExpansion({
    getChildResourcesResult: (folderId: string) => folderComposable.getChildResourcesResult(folderId),
    getItems: () => items.value,
  })
  const folderQueryTypes = computed<string[]>(() => resourceType.value === 'Audio'
    ? ['audio', 'audioFolder']
    : [canonicalResourceType])
  const folderChildCounts = ref<Record<string, number>>({})

  const loadFolders = async () => {
    const pageId = currentPageId.value
    if (!pageId) return
    try {
      await folderComposable.loadFolders(pageId, folderQueryTypes.value)
    } catch (error: unknown) {
      console.error('[MyhubResourceView] loadFolders failed:', error)
    }
  }

  const refreshFolderChildCounts = async (shouldCommit: () => boolean = () => true) => {
    const folders = folderComposable.folders.value ?? []
    for (const folder of folders) {
      try {
        const count = await folderComposable.getChildCount(folder.id)
        if (!shouldCommit()) return
        folderChildCounts.value = { ...folderChildCounts.value, [folder.id]: count }
      } catch {
        // A folder count is auxiliary presentation data.
      }
    }
  }

  return {
    folderComposable,
    folderTree,
    folderTreeResourceClassByType,
    folderTreeResourceInstances,
    showFolderDialog,
    folderDialogMode,
    editingFolder,
    showFolderPicker,
    folderPickerSaving,
    folderPickerSaveFailed,
    pickerMode,
    pickerTargetResource,
    pickerTargetFolder,
    pickerShowRootOption,
    descendantScan,
    pickerDisabledFolderIds,
    pickerDescendantScanning,
    pickerDescendantError,
    pickerTitle,
    pendingCreateParentFolderId,
    pendingCreateParentFolderName,
    folderDialogSaving,
    folderDialogSaveFailed,
    folderDialogFromPicker,
    isFolderDialogDisposed: () => folderDialogDisposed,
    disposeFolderDialog: () => { folderDialogDisposed = true },
    showSyncTagsDialog,
    showFolderCoverPicker,
    pendingFolderContext,
    showDeleteConfirm,
    deletingFolder,
    deletePreview,
    deletePreviewLoading,
    deleteConfirming,
    deletePreviewError,
    expansion,
    expandedFolderId: expansion.expandedFolderId,
    reloadExpandedChildren: expansion.reloadExpandedChildren,
    folderQueryTypes,
    folderChildCounts,
    loadFolders,
    refreshFolderChildCounts,
  }
}
