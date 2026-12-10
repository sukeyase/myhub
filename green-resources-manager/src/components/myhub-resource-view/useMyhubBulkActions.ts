import { computed, ref, toRaw, type ComputedRef, type Ref } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { categoryMemberRefFromItem, categoryMemberRefsFromItems } from '../../utils/categoryMemberRef'
import type { MyhubResourceWriteScopeController } from './useMyhubResourceWriteScope'
import notify from '../../utils/NotificationService'
import i18n from '../../locales'

export interface MyhubBulkActionsOptions<T extends BaseResources> {
  items: Ref<T[]>
  expandedChildren: Ref<unknown[]>
  resourceType: ComputedRef<string>
  saveData: () => Promise<unknown>
  writeScope: MyhubResourceWriteScopeController<T>
}

export const getBatchSaveErrorMessage = (error: unknown, fallback: string): string => {
  const message = (error as { message?: unknown } | null)?.message
  if (typeof message === 'string' && message.trim().length > 0) return message
  return error == null ? fallback : String(error)
}

/** Owns selection, bulk tag/record/category actions, and their dialog state. */
export function useMyhubBulkActions<T extends BaseResources>({
  items,
  expandedChildren,
  resourceType,
  saveData,
  writeScope,
}: MyhubBulkActionsOptions<T>) {
  const isMultiSelectMode = ref(false)
  const selectedItems = ref<Set<string>>(new Set())
  const {
    showBatchAddTagDialog,
    showBatchDeleteTagDialog,
    showBatchDeleteConfirmDialog,
    batchSavePending,
    captureBatchSaveScope,
    isBatchSaveScopeCurrent,
    advancePresentation,
    presentationId,
    isDialogPresentationCurrent,
  } = writeScope

  const toggleMultiSelectMode = () => {
    isMultiSelectMode.value = !isMultiSelectMode.value
    if (!isMultiSelectMode.value) selectedItems.value.clear()
  }

  const isItemSelected = (item: any): boolean => {
    const itemId = item.id?.value || item.id
    return selectedItems.value.has(itemId)
  }

  const toggleSelectItem = (item: any) => {
    const itemId = item.id?.value || item.id
    if (selectedItems.value.has(itemId)) selectedItems.value.delete(itemId)
    else selectedItems.value.add(itemId)
  }

  const handleBatchAddTag = () => {
    if (selectedItems.value.size === 0) {
      notify.toast('warning', '批量增加tag', '请先选择要操作的项目')
      return
    }
    advancePresentation('add-tag')
    showBatchAddTagDialog.value = true
  }

  const closeBatchAddTagDialog = () => {
    advancePresentation('add-tag')
    showBatchAddTagDialog.value = false
  }

  const handleBatchDeleteTag = () => {
    if (selectedItems.value.size === 0) {
      notify.toast('warning', '批量删除tag', '请先选择要操作的项目')
      return
    }
    advancePresentation('delete-tag')
    showBatchDeleteTagDialog.value = true
  }

  const closeBatchDeleteTagDialog = () => {
    advancePresentation('delete-tag')
    showBatchDeleteTagDialog.value = false
  }

  const handleBatchDelete = () => {
    if (selectedItems.value.size === 0) {
      notify.toast(
        'warning',
        String(i18n.global.t('common.resourceTrash.batchRemoveTitle')),
        String(i18n.global.t('common.resourceTrash.batchRemoveEmpty')),
      )
      return
    }
    advancePresentation('delete-record')
    showBatchDeleteConfirmDialog.value = true
  }

  const closeBatchDeleteConfirmDialog = () => {
    advancePresentation('delete-record')
    showBatchDeleteConfirmDialog.value = false
  }

  const rawBatchTagValue = (value: any) =>
    value && typeof value === 'object' ? toRaw(value) : value

  const restoreBatchTagMutations = (
    scope: ReturnType<typeof captureBatchSaveScope>,
    mutations: Array<{
      item: any
      valueHolder: any | null
      hadOwnTags: boolean
      previousValue: any
      nextValue: string[]
    }>,
  ) => {
    if (!isBatchSaveScopeCurrent(scope)) return
    for (const mutation of mutations) {
      if (!scope.items.includes(mutation.item)) continue
      if (mutation.valueHolder) {
        if (mutation.item.tags !== mutation.valueHolder
          || rawBatchTagValue(mutation.valueHolder.value) !== mutation.nextValue) continue
        mutation.valueHolder.value = mutation.previousValue
      } else {
        if (rawBatchTagValue(mutation.item.tags) !== mutation.nextValue) continue
        if (mutation.hadOwnTags) mutation.item.tags = mutation.previousValue
        else delete mutation.item.tags
      }
    }
  }

  const commitBatchTagChange = async (kind: 'add-tag' | 'delete-tag', tags: string[]) => {
    if (batchSavePending.value) return
    if (!Array.isArray(tags) || tags.length === 0) {
      notify.toast('warning', kind === 'add-tag' ? '批量增加tag' : '批量删除tag', '请至少输入一个标签')
      return
    }

    batchSavePending.value = true
    const scope = captureBatchSaveScope()
    const currentPresentationId = presentationId(kind)
    const selectedIds = Array.from(selectedItems.value)
    const submittedTags = [...tags]
    const submittedTagSet = new Set(submittedTags)
    const mutations: Array<{
      item: any
      valueHolder: any | null
      hadOwnTags: boolean
      previousValue: any
      nextValue: string[]
    }> = []
    const title = kind === 'add-tag' ? '批量增加tag' : '批量删除tag'
    let successCount = 0
    let failCount = 0
    let saveCompleted = false

    try {
      for (const itemId of selectedIds) {
        const item = scope.items.find((candidate: any) => (candidate.id?.value || candidate.id) === itemId)
        if (!item) continue
        try {
          const currentTags = BaseResources.extractPrimitiveValue(item.tags?.value ?? item.tags) || []
          const nextTags = kind === 'add-tag'
            ? [...new Set([...currentTags, ...submittedTags])]
            : currentTags.filter((tag: string) => !submittedTagSet.has(tag))
          const valueHolder = item.tags && typeof item.tags === 'object' && 'value' in item.tags
            ? item.tags
            : null
          const storedValue = valueHolder ? valueHolder.value : item.tags
          const mutation = {
            item,
            valueHolder,
            hadOwnTags: Object.prototype.hasOwnProperty.call(item, 'tags'),
            previousValue: Array.isArray(storedValue) ? [...storedValue] : storedValue,
            nextValue: nextTags,
          }

          if (valueHolder) valueHolder.value = nextTags
          else item.tags = nextTags
          mutations.push(mutation)
          successCount += 1
        } catch (error) {
          console.error(`[MyhubResourceView] ${kind === 'add-tag' ? '批量增加tag' : '批量删除tag'}失败: ${itemId}`, error)
          failCount += 1
        }
      }

      if (successCount === 0) {
        notify.toast('error', title, kind === 'add-tag' ? '添加失败' : '删除失败')
        return
      }

      await saveData()
      saveCompleted = true
    } catch (error) {
      if (!saveCompleted) {
        restoreBatchTagMutations(scope, mutations)
        if (isBatchSaveScopeCurrent(scope)) {
          const action = kind === 'add-tag' ? '添加' : '删除'
          const detail = getBatchSaveErrorMessage(error, '未知保存错误')
          notify.toast('error', title, `${action}失败，保存未完成：${detail}`)
        }
      }
      return
    } finally {
      batchSavePending.value = false
    }

    if (isDialogPresentationCurrent(kind, currentPresentationId, scope)) {
      const message = kind === 'add-tag'
        ? `成功为 ${successCount} 个项目添加标签${failCount > 0 ? `，${failCount} 个失败` : ''}`
        : `成功从 ${successCount} 个项目删除标签${failCount > 0 ? `，${failCount} 个失败` : ''}`
      notify.toast('success', title, message)
      if (kind === 'add-tag') closeBatchAddTagDialog()
      else closeBatchDeleteTagDialog()
    }
  }

  const handleBatchAddTagConfirm = (tags: string[]) => commitBatchTagChange('add-tag', tags)
  const handleBatchDeleteTagConfirm = (tags: string[]) => commitBatchTagChange('delete-tag', tags)

  const restoreBatchDeletedItems = (
    scope: ReturnType<typeof captureBatchSaveScope>,
    originalOrder: any[],
    removedEntries: Array<{ item: any; index: number }>,
  ) => {
    if (!isBatchSaveScopeCurrent(scope)) return
    for (const entry of removedEntries.slice().sort((left, right) => left.index - right.index)) {
      if (scope.items.includes(entry.item)) continue
      let insertionIndex = -1
      for (let index = entry.index - 1; index >= 0; index -= 1) {
        const previousIndex = scope.items.indexOf(originalOrder[index])
        if (previousIndex >= 0) {
          insertionIndex = previousIndex + 1
          break
        }
      }
      if (insertionIndex < 0) {
        for (let index = entry.index + 1; index < originalOrder.length; index += 1) {
          const nextIndex = scope.items.indexOf(originalOrder[index])
          if (nextIndex >= 0) {
            insertionIndex = nextIndex
            break
          }
        }
      }
      if (insertionIndex < 0) insertionIndex = Math.min(entry.index, scope.items.length)
      scope.items.splice(insertionIndex, 0, entry.item)
    }
  }

  const handleBatchDeleteConfirm = async () => {
    if (batchSavePending.value) return

    batchSavePending.value = true
    const scope = captureBatchSaveScope()
    const currentPresentationId = presentationId('delete-record')
    const selectedIds = Array.from(selectedItems.value)
    const originalOrder = [...scope.items]
    const wasMultiSelectMode = isMultiSelectMode.value
    const removedEntries = selectedIds
      .map((itemId) => {
        const index = originalOrder.findIndex((item: any) => (item.id?.value || item.id) === itemId)
        return index < 0 ? null : { item: originalOrder[index], index }
      })
      .filter((entry): entry is { item: any; index: number } => entry !== null)
    let saveCompleted = false

    try {
      for (const entry of removedEntries.slice().sort((left, right) => right.index - left.index)) {
        const index = scope.items.indexOf(entry.item)
        if (index >= 0) scope.items.splice(index, 1)
      }

      await saveData()
      saveCompleted = true
    } catch (error) {
      if (!saveCompleted) {
        restoreBatchDeletedItems(scope, originalOrder, removedEntries)
        if (isBatchSaveScopeCurrent(scope)) {
          if (isDialogPresentationCurrent('delete-record', currentPresentationId, scope)) {
            selectedItems.value.clear()
            for (const itemId of selectedIds) selectedItems.value.add(itemId)
            isMultiSelectMode.value = wasMultiSelectMode
          }
          const detail = getBatchSaveErrorMessage(error, '未知保存错误')
          notify.toast(
            'error',
            String(i18n.global.t('common.resourceTrash.batchRemoveTitle')),
            String(i18n.global.t('common.resourceTrash.batchRemoveFailure', { detail })),
          )
        }
      }
      return
    } finally {
      batchSavePending.value = false
    }

    if (!isBatchSaveScopeCurrent(scope)) return
    for (const itemId of selectedIds) selectedItems.value.delete(itemId)
    if (isDialogPresentationCurrent('delete-record', currentPresentationId, scope)) {
      if (selectedItems.value.size === 0) isMultiSelectMode.value = false
      closeBatchDeleteConfirmDialog()
    }
    notify.toast(
      'success',
      String(i18n.global.t('common.resourceTrash.batchRemoveSuccessTitle')),
      String(i18n.global.t('common.resourceTrash.batchRemoveSuccess', { count: selectedIds.length })),
    )
  }

  const contextMenuItems = computed(() => {
    if (isMultiSelectMode.value) {
      return [
        { key: 'batchAddTag', icon: 'tag', label: '批量增加tag' },
        { key: 'batchDeleteTag', icon: 'tag', label: '批量删除tag' },
        { key: 'batchAddCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchAdd') },
        { key: 'batchRemoveCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchRemove') },
        { key: 'batchDelete', icon: 'trash', label: i18n.global.t('common.resourceTrash.batchRemoveRecords') as string },
      ]
    }
    // Single-resource menus are supplied only by handleContextMenu after the
    // actual registered instance has been resolved. Never expose page-class
    // actions as BaseView's fallback for a mixed resource row.
    return []
  })

  const categoryPickerVisible = ref(false)
  const categoryPickerMode = ref<'single' | 'batchAdd' | 'batchRemove'>('single')
  const categoryPickerMembers = ref<Array<{ resourceType: string; resourceId: string }>>([])
  const categoryPickerSkipped = ref(0)

  const openCategoryPickerForResource = (item: any) => {
    const memberRef = categoryMemberRefFromItem(item)
    if (!memberRef) {
      notify.toast('warning', i18n.global.t('categories.contextMenu.manage') as string,
        i18n.global.t('categories.picker.skippedInvalid', { count: 1 }) as string)
      return
    }
    categoryPickerMembers.value = [memberRef]
    categoryPickerSkipped.value = 0
    categoryPickerMode.value = 'single'
    categoryPickerVisible.value = true
  }

  const collectSelectedInstances = (): { instances: any[]; missingCount: number } => {
    const pool: any[] = [...(items.value as any[]), ...((expandedChildren.value as any[]) || [])]
    const byId = new Map<string, any>()
    for (const item of pool) {
      const rawId = item?.id !== null && typeof item?.id === 'object' && 'value' in item.id ? item.id.value : item?.id
      if (typeof rawId === 'string') byId.set(rawId, item)
    }
    const instances: any[] = []
    let missingCount = 0
    for (const id of selectedItems.value) {
      const found = byId.get(id)
      if (found) instances.push(found)
      else missingCount += 1
    }
    return { instances, missingCount }
  }

  const openBatchCategoryPicker = (mode: 'batchAdd' | 'batchRemove') => {
    if (selectedItems.value.size === 0) {
      notify.toast('warning', i18n.global.t(`categories.contextMenu.${mode}`) as string,
        '请先选择要操作的项目')
      return
    }
    const { instances, missingCount } = collectSelectedInstances()
    const { refs, skippedCount } = categoryMemberRefsFromItems(instances, resourceType.value)
    if (refs.length === 0) {
      notify.toast('warning', i18n.global.t(`categories.contextMenu.${mode}`) as string,
        i18n.global.t('categories.picker.skippedInvalid', { count: skippedCount + missingCount }) as string)
      return
    }
    categoryPickerMembers.value = refs
    categoryPickerSkipped.value = skippedCount + missingCount
    categoryPickerMode.value = mode
    categoryPickerVisible.value = true
  }

  const closeCategoryPicker = () => { categoryPickerVisible.value = false }

  const handleCategoryApplied = (data: any) => {
    const parts: string[] = []
    if (data && (data.addedCount > 0 || data.duplicateCount > 0)) {
      parts.push(i18n.global.t('categories.picker.resultAdded', { added: data.addedCount, dup: data.duplicateCount }) as string)
    }
    if (data && (data.removedCount > 0 || data.missingCount > 0)) {
      parts.push(i18n.global.t('categories.picker.resultRemoved', { removed: data.removedCount, missing: data.missingCount }) as string)
    }
    notify.toast('success', i18n.global.t('categories.contextMenu.manage') as string,
      parts.join(' · ') || i18n.global.t('categories.picker.resultNoChange') as string)
  }

  return {
    isMultiSelectMode,
    selectedItems,
    toggleMultiSelectMode,
    isItemSelected,
    toggleSelectItem,
    handleBatchAddTag,
    closeBatchAddTagDialog,
    handleBatchAddTagConfirm,
    handleBatchDeleteTag,
    closeBatchDeleteTagDialog,
    handleBatchDeleteTagConfirm,
    handleBatchDelete,
    closeBatchDeleteConfirmDialog,
    handleBatchDeleteConfirm,
    contextMenuItems,
    collectSelectedInstances,
    categoryPickerVisible,
    categoryPickerMode,
    categoryPickerMembers,
    categoryPickerSkipped,
    openCategoryPickerForResource,
    openBatchCategoryPicker,
    closeCategoryPicker,
    handleCategoryApplied,
  }
}
