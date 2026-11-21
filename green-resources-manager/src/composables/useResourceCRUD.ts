/**
 * 通用资源CRUD操作 Composable
 * 抽象所有资源页面的CRUD操作模式
 */
import { getCurrentInstance, onBeforeUnmount, ref, toRaw, type Ref } from 'vue'
import notify from '../utils/NotificationService'
import confirmService from '../utils/ConfirmService'
import i18n from '../locales'
import type { DetailPanelStateController } from './useDetailPanelState'

export interface ResourceCRUDConfig<T> {
  items: Ref<T[]>
  onAdd: (itemData: Partial<T>) => Promise<T | null>
  onUpdate: (id: string, updates: Partial<T>) => Promise<void | false>
  onDelete: (id: string) => Promise<void | false>
  onLoad: () => Promise<void>
  onSave?: () => Promise<void>
  getItemName: (item: T) => string
  itemType: string
  // Round 22C8：详情打开/选择状态由注入的详情控制器唯一拥有；CRUD 只消费
  // closeDetail（showEdit / 删除成功），不再定义任何详情 ref 或方法。
  // 可选：createResourcePage 总会注入（单一注入点），CRUD 缺失时安全跳过关闭。
  detailPanel?: DetailPanelStateController<T>
  // 可选：仅保护确认操作后续的界面反馈，不取消已经开始的回调。
  capturePresentationGuard?: () => () => boolean
}

/**
 * 通用资源CRUD操作
 */
export function useResourceCRUD<T>(config: ResourceCRUDConfig<T>) {
  const {
    items,
    onAdd,
    onUpdate,
    onDelete,
    onLoad,
    onSave,
    getItemName,
    itemType,
    detailPanel,
    capturePresentationGuard
  } = config

  let alive = true
  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      alive = false
    })
  }

  // 对话框状态（详情对话框状态由注入的 detailPanel 唯一拥有，此处不再定义）
  const showAddDialog = ref(false)
  const showEditDialog = ref(false)
  const editForm = ref<Partial<T> | null>(null)

  /**
   * 显示添加对话框
   */
  const showAddDialogHandler = () => {
    if (!alive) return
    showAddDialog.value = true
  }

  /**
   * 关闭添加对话框
   */
  const closeAddDialog = () => {
    if (!alive) return
    showAddDialog.value = false
  }

  /**
   * 处理添加确认
   */
  const handleAddConfirm = async (itemData: Partial<T>) => {
    if (!alive) return
    const isPresentationCurrent = capturePresentationGuard?.() ?? (() => true)
    if (!isPresentationCurrent()) return
    try {
      const newItem = await onAdd(itemData)
      if (!alive || !isPresentationCurrent()) return
      if (onLoad) {
        await onLoad()
        if (!alive || !isPresentationCurrent()) return
      }
      closeAddDialog()
      if (newItem) {
        notify.toast('success', '添加成功', `${itemType} "${getItemName(newItem)}" 已成功添加`)
      }
    } catch (error: any) {
      console.error(`添加${itemType}失败:`, error)
      if (!alive || !isPresentationCurrent()) return
      notify.toast('error', '添加失败', `添加${itemType}失败: ${error.message}`)
    }
  }

  /**
   * 从选中资源的详情打开编辑时保留详情，其余入口沿用关闭详情的行为。
   */
  const showEdit = (item: T, { keepDetail = false } = {}) => {
    if (!alive) return
    editForm.value = { ...item } as Partial<T>
    showEditDialog.value = true
    if (!keepDetail) detailPanel?.closeDetail()
  }

  /**
   * 关闭编辑对话框
   */
  const closeEdit = () => {
    if (!alive) return
    showEditDialog.value = false
    editForm.value = null
  }

  /**
   * 处理编辑确认
   */
  const handleEditConfirm = async (updatedData: Partial<T> & { id: string }) => {
    if (!alive) return
    const isPresentationCurrent = capturePresentationGuard?.() ?? (() => true)
    const submittedForm = editForm.value
    const isEditCurrent = () => alive && editForm.value === submittedForm && isPresentationCurrent()
    if (!isEditCurrent()) return
    try {
      console.log('[handleEditConfirm] 准备更新资源:', {
        updatedData,
        id: updatedData.id,
        idType: typeof updatedData.id,
        idString: String(updatedData.id)
      })
      const updateResult = await onUpdate(updatedData.id, updatedData)
      if (!isEditCurrent() || updateResult === false) return
      if (onLoad) {
        await onLoad()
        if (!isEditCurrent()) return
      }
      closeEdit()
      notify.toast('success', '保存成功', `${itemType}信息已更新`)
    } catch (error: any) {
      console.error(`保存编辑失败:`, error)
      if (!isEditCurrent()) return
      notify.toast('error', '保存失败', `保存编辑失败: ${error.message}`)
    }
  }

  /**
   * 删除资源
   */
  const deleteItem = async (item: T) => {
    if (!alive) return
    const isPresentationCurrent = capturePresentationGuard?.() ?? (() => true)
    const itemName = getItemName(item)
    const confirmed = await confirmService.confirm(
      String(i18n.global.t('common.resourceTrash.removeRecordConfirmMessage', { name: itemName, type: itemType })),
      String(i18n.global.t('common.resourceTrash.removeRecordConfirmTitle')),
      true,
    )
    if (!alive || !confirmed || !isPresentationCurrent()) return

    try {
      // 支持 ResourceField（id 为 { value }）或普通 id
      const rawId = (item as any).id
      const itemId = rawId != null && typeof rawId === 'object' && 'value' in rawId ? rawId.value : rawId
      if (itemId === undefined || itemId === null || itemId === '') {
        throw new Error('资源ID不存在')
      }

      const deleteResult = await onDelete(String(itemId))
      if (!alive || deleteResult === false || !isPresentationCurrent()) return
      if (onLoad) {
        await onLoad()
        if (!alive || !isPresentationCurrent()) return
      }

      notify.toast(
        'success',
        String(i18n.global.t('common.resourceTrash.removeRecordSuccessTitle')),
        String(i18n.global.t('common.resourceTrash.removeRecordSuccessMessage', { name: itemName, type: itemType })),
      )
      const selected = detailPanel?.selectedItem?.value
      const sameSelectedResource = selected === item || (
        selected !== null && selected !== undefined &&
        typeof selected === 'object' && typeof item === 'object' && item !== null &&
        toRaw(selected) === toRaw(item)
      )
      if (sameSelectedResource) detailPanel?.closeDetail()
    } catch (error: any) {
      console.error(`删除${itemType}失败:`, error)
      if (!alive) return
      notify.toast(
        'error',
        String(i18n.global.t('common.resourceTrash.removeRecordFailureTitle')),
        String(i18n.global.t('common.resourceTrash.removeRecordFailureMessage', {
          name: itemName,
          type: itemType,
          detail: error?.message ?? String(error),
        })),
      )
    }
  }

  /**
   * 统一的资源更新函数（用于DetailPanel）
   */
  const updateResource = async (id: string, updates: { rating?: number; comment?: string; isFavorite?: boolean }): Promise<void | false> => {
    if (!alive) return false
    return onUpdate(id, updates as Partial<T>)
  }

  return {
    // 对话框状态（Round 22C8：详情对话框状态由注入 detailPanel 唯一拥有，
    // 此处不再返回 showDetailDialog / selectedItem / showDetail / closeDetail）
    showAddDialog,
    showEditDialog,
    editForm,

    // 方法
    showAddDialogHandler,
    closeAddDialog,
    handleAddConfirm,
    showEdit,
    closeEdit,
    handleEditConfirm,
    deleteItem,
    updateResource
  }
}
