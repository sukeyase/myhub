/**
 * 通用资源页面 Composable
 * 抽象所有资源页面的共同逻辑，包括：
 * - 分页管理
 * - 排序管理
 * - 筛选数据更新
 * - 路径更新对话框
 * - 空状态处理
 * - 事件处理
 */
import { ref, computed, getCurrentInstance, onBeforeUnmount, type Ref } from 'vue'
import saveManager from '../utils/SaveManager'

export interface ResourcePageConfig {
  pageType: string
  itemType: string
  defaultPageSize?: number
  defaultSortBy?: string
}

export type ResourcePageConfigOrBase = ResourcePageConfig

export type ResourceSortSaveExitFailureCode =
  | 'INVALID_EXIT_ATTEMPT'
  | 'STALE_EXIT_ATTEMPT'
  | 'EXIT_ATTEMPT_BUSY'
  | 'EXIT_NOT_PREPARED'
  | 'EXIT_PREPARE_CANCELLED'
  | 'EXIT_COMMIT_IN_PROGRESS'
  | 'EXIT_OWNER_DISPOSED'
  | 'SORT_SAVE_FAILED'

export interface ResourceSortSaveExitResult {
  ok: boolean
  code?: ResourceSortSaveExitFailureCode
}

export interface ResourceSortSaveExitOwner {
  prepareExit(attemptId: string): Promise<ResourceSortSaveExitResult>
  abortExit(attemptId: string): ResourceSortSaveExitResult
  commitExit(attemptId: string): Promise<ResourceSortSaveExitResult>
}

export interface EmptyStateConfig {
  emptyIcon: string
  emptyTitle: string
  emptyDescription: string
  emptyButtonText: string
  emptyButtonAction: string
  noResultsIcon: string
  noResultsTitle: string
  noResultsDescription: string
  noPageDataIcon: string
  noPageDataTitle: string
  noPageDataDescription: string
}

export interface ToolbarItemBase {
  type: string
}

export interface ToolbarButtonItem extends ToolbarItemBase {
  type: 'button'
  label: string
  action: string
  icon?: string
  buttonType?: 'primary' | 'secondary'
}

export interface ToolbarSearchItem extends ToolbarItemBase {
  type: 'search'
  placeholder: string
  action: string
}

export interface ToolbarSortItem extends ToolbarItemBase {
  type: 'sort'
}

export interface ToolbarLayoutItem extends ToolbarItemBase {
  type: 'layout'
}

export type ToolbarItem = ToolbarButtonItem | ToolbarSearchItem | ToolbarSortItem | ToolbarLayoutItem

export interface FlexibleToolbarConfig {
  items: ToolbarItem[]
  sortOptions?: Array<{ id: string; label: string }>
  pageType?: string
  scale?: number
  showLayoutControl?: boolean
}

export interface LegacyToolbarConfig {
  addButtonText: string
  addFolderButtonText?: string
  importBookmarkButtonText?: string
  searchPlaceholder: string
  sortOptions: Array<{ id: string; label: string }>
  pageType: string
}

export type ToolbarConfig = LegacyToolbarConfig | FlexibleToolbarConfig

export interface PathUpdateInfo {
  existingItem: any | null
  newPath: string
  newFileName: string
}

interface PendingSortSave {
  sequence: number
  completion: Promise<boolean>
  resolveCompletion: ((result: boolean) => void) | null
  settled: boolean
}

type SortSaveExitLeaseState =
  | 'preparing'
  | 'ready'
  | 'committing'
  | 'committed'
  | 'aborted'
  | 'failed'
  | 'disposed'

interface SortSaveExitLease {
  attemptId: string
  sequence: number
  state: SortSaveExitLeaseState
  preparePromise: Promise<ResourceSortSaveExitResult>
  resolvePrepare: ((result: ResourceSortSaveExitResult) => void) | null
  prepareSettled: boolean
  commitPromise: Promise<ResourceSortSaveExitResult> | null
}

/**
 * 通用资源页面 Composable
 * @param config - 页面配置对象（ResourcePageConfig 接口）
 * @param items - 资源列表
 * @param filteredItems - 筛选后的资源列表
 * @param searchQuery - 搜索查询
 * @param sortBy - 排序方式
 */
export function useResourcePage<T>(
  config: ResourcePageConfigOrBase,
  items: Ref<T[]>,
  filteredItems: Ref<T[]>,
  searchQuery: Ref<string>,
  sortBy: Ref<string>
) {
  let alive = true
  let sortSaveSequence = 0
  let latestSortSaveSequence: number | null = null
  let latestSortSaveResult: boolean | undefined
  const pendingSortSaves = new Map<number, PendingSortSave>()
  let sortExitSequence = 0
  let activeSortSaveExitLease: SortSaveExitLease | null = null
  const retiredSortExitAttempts = new Set<string>()

  const exitFailure = (code: ResourceSortSaveExitFailureCode): ResourceSortSaveExitResult => ({
    ok: false,
    code
  })

  const isValidSortExitAttemptId = (attemptId: string): boolean =>
    typeof attemptId === 'string' &&
    attemptId.length > 0 &&
    attemptId.length <= 128 &&
    attemptId.trim() === attemptId

  const registerSortSave = (): PendingSortSave => {
    let resolveCompletion!: (result: boolean) => void
    const completion = new Promise<boolean>((resolve) => {
      resolveCompletion = resolve
    })
    const record: PendingSortSave = {
      sequence: ++sortSaveSequence,
      completion,
      resolveCompletion,
      settled: false
    }

    pendingSortSaves.set(record.sequence, record)
    latestSortSaveSequence = record.sequence
    latestSortSaveResult = undefined
    return record
  }

  const settleSortSave = (record: PendingSortSave, result: boolean) => {
    if (record.settled) return

    record.settled = true
    pendingSortSaves.delete(record.sequence)
    if (latestSortSaveSequence === record.sequence) {
      latestSortSaveResult = result
    }

    const resolve = record.resolveCompletion
    record.resolveCompletion = null
    resolve?.(result)
  }

  const settleSortExitPrepare = (lease: SortSaveExitLease, result: ResourceSortSaveExitResult) => {
    if (lease.prepareSettled) return

    lease.prepareSettled = true
    const resolve = lease.resolvePrepare
    lease.resolvePrepare = null
    resolve?.(result)
  }

  const finishSortExitPrepare = (sequence: number, result: ResourceSortSaveExitResult) => {
    const lease = activeSortSaveExitLease
    if (!lease || lease.sequence !== sequence || lease.state !== 'preparing') return

    if (result.ok) {
      lease.state = 'ready'
    } else {
      lease.state = 'failed'
      activeSortSaveExitLease = null
      retiredSortExitAttempts.add(lease.attemptId)
    }

    settleSortExitPrepare(lease, result)
  }

  const prepareSortSaveExit = (attemptId: string): Promise<ResourceSortSaveExitResult> => {
    if (!isValidSortExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (!alive) return Promise.resolve(exitFailure('EXIT_OWNER_DISPOSED'))
    if (retiredSortExitAttempts.has(attemptId)) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }

    const activeLease = activeSortSaveExitLease
    if (activeLease) {
      if (activeLease.attemptId === attemptId) return activeLease.preparePromise
      return Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
    }

    let resolvePrepare!: (result: ResourceSortSaveExitResult) => void
    const preparePromise = new Promise<ResourceSortSaveExitResult>((resolve) => {
      resolvePrepare = resolve
    })
    const lease: SortSaveExitLease = {
      attemptId,
      sequence: ++sortExitSequence,
      state: 'preparing',
      preparePromise,
      resolvePrepare,
      prepareSettled: false,
      commitPromise: null
    }
    activeSortSaveExitLease = lease
    const leaseSequence = lease.sequence

    const pendingSnapshot = Array.from(pendingSortSaves.values())
    if (pendingSnapshot.length === 0) {
      finishSortExitPrepare(
        leaseSequence,
        latestSortSaveResult === false ? exitFailure('SORT_SAVE_FAILED') : { ok: true }
      )
    } else {
      void Promise.all(pendingSnapshot.map((record) => record.completion)).then((results) => {
        const allAcceptedSavesSucceeded = results.every((result) => result === true)
        const latestSaveSucceeded = latestSortSaveResult !== false
        finishSortExitPrepare(
          leaseSequence,
          allAcceptedSavesSucceeded && latestSaveSucceeded
            ? { ok: true }
            : exitFailure('SORT_SAVE_FAILED')
        )
      })
    }

    return preparePromise
  }

  const abortSortSaveExit = (attemptId: string): ResourceSortSaveExitResult => {
    if (!isValidSortExitAttemptId(attemptId)) return exitFailure('INVALID_EXIT_ATTEMPT')
    if (!alive) return exitFailure('EXIT_OWNER_DISPOSED')
    if (retiredSortExitAttempts.has(attemptId)) return exitFailure('STALE_EXIT_ATTEMPT')

    const lease = activeSortSaveExitLease
    if (!lease || lease.attemptId !== attemptId) return exitFailure('EXIT_NOT_PREPARED')
    if (lease.state === 'committing' || lease.state === 'committed') {
      return exitFailure('EXIT_COMMIT_IN_PROGRESS')
    }
    if (lease.state !== 'preparing' && lease.state !== 'ready') {
      return exitFailure('STALE_EXIT_ATTEMPT')
    }

    activeSortSaveExitLease = null
    lease.state = 'aborted'
    retiredSortExitAttempts.add(lease.attemptId)
    if (!lease.prepareSettled) {
      settleSortExitPrepare(lease, exitFailure('EXIT_PREPARE_CANCELLED'))
    }
    return { ok: true }
  }

  const commitSortSaveExit = (attemptId: string): Promise<ResourceSortSaveExitResult> => {
    if (!isValidSortExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (!alive) return Promise.resolve(exitFailure('EXIT_OWNER_DISPOSED'))
    if (retiredSortExitAttempts.has(attemptId)) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }

    const lease = activeSortSaveExitLease
    if (!lease || lease.attemptId !== attemptId) {
      return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
    }
    if (lease.state === 'committing' || lease.state === 'committed') {
      return lease.commitPromise ?? Promise.resolve({ ok: true })
    }
    if (lease.state !== 'ready') {
      return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
    }

    lease.state = 'committing'
    lease.commitPromise = Promise.resolve({ ok: true })
    lease.state = 'committed'
    return lease.commitPromise
  }

  const sortSaveExitOwner: ResourceSortSaveExitOwner = {
    prepareExit: prepareSortSaveExit,
    abortExit: abortSortSaveExit,
    commitExit: commitSortSaveExit
  }

  const disposeSortSaveExitOwner = () => {
    const lease = activeSortSaveExitLease
    if (!lease) return

    activeSortSaveExitLease = null
    lease.state = 'disposed'
    retiredSortExitAttempts.add(lease.attemptId)
    if (!lease.prepareSettled) {
      settleSortExitPrepare(lease, exitFailure('EXIT_OWNER_DISPOSED'))
    }
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      alive = false
      disposeSortSaveExitOwner()
    })
  }

  // 从 config 中提取属性
  const pageType = (config as ResourcePageConfig).pageType
  const itemType = (config as ResourcePageConfig).itemType
  const defaultPageSize = (config as ResourcePageConfig).defaultPageSize || 20
  const defaultSortBy = (config as ResourcePageConfig).defaultSortBy
  
  const configForInternal: ResourcePageConfig = {
    pageType,
    itemType,
    defaultPageSize,
    defaultSortBy
  }
  
  // 路径更新对话框状态
  const showPathUpdateDialog = ref(false)
  const pathUpdateInfo = ref<PathUpdateInfo>({
    existingItem: null,
    newPath: '',
    newFileName: ''
  })

  /**
   * 处理空状态按钮点击
   * 注意：此函数在 createResourcePage 中已被重新实现，这里保留是为了向后兼容
   * @deprecated 建议使用 createResourcePage 工厂函数中的实现
   */
  const handleEmptyStateAction = (actionName: string, expectedAction: string, handler: () => void) => {
    if (actionName === expectedAction) {
      handler()
    }
  }

  /**
   * 处理搜索查询变化
   */
  const handleSearchQueryChanged = (newValue: string) => {
    searchQuery.value = newValue
  }

  /**
   * 处理排序变化
   */
  const handleSortByChanged = (newValue: string) => {
    if (activeSortSaveExitLease) return
    sortBy.value = newValue
    console.log(`✅ ${itemType}页面 排序方式已更新:`, newValue)
  }

  /**
   * 保存排序设置
   */
  const handleSortChanged = ({ pageType: pt, sortBy: sortValue }: { pageType: string; sortBy: string }): Promise<boolean> => {
    if (!alive || activeSortSaveExitLease) return Promise.resolve(false)

    const pendingSave = registerSortSave()
    const operation = (async (): Promise<boolean> => {
      try {
        const saved = await saveManager.saveSortSetting(pt, sortValue)
        if (saved !== true) return false

        console.log(`✅ 已保存${pt}页面排序方式:`, sortValue)
        return true
      } catch (error) {
        console.warn('保存排序方式失败:', error)
        return false
      }
    })()

    void operation.then(
      (result) => settleSortSave(pendingSave, result),
      () => settleSortSave(pendingSave, false)
    )
    return operation
  }

  /**
   * 加载排序设置
   */
  const loadSortSetting = async () => {
    try {
      const savedSortBy = await saveManager.getSortSetting(pageType)
      if (savedSortBy && savedSortBy !== sortBy.value) {
        sortBy.value = savedSortBy
        console.log(`✅ 已加载${itemType}页面排序方式:`, savedSortBy)
      }
    } catch (error) {
      console.warn('加载排序方式失败:', error)
    }
  }

  /**
   * 关闭路径更新对话框
   */
  const closePathUpdateDialog = () => {
    showPathUpdateDialog.value = false
    pathUpdateInfo.value = {
      existingItem: null,
      newPath: '',
      newFileName: ''
    }
  }

  /**
   * 显示路径更新对话框
   */
  const showPathUpdateDialogHandler = (info: PathUpdateInfo) => {
    pathUpdateInfo.value = info
    showPathUpdateDialog.value = true
  }

  return {
    // 路径更新对话框
    showPathUpdateDialog,
    pathUpdateInfo,
    closePathUpdateDialog,
    showPathUpdateDialogHandler,
    
    // 事件处理
    handleEmptyStateAction,
    handleSearchQueryChanged,
    handleSortByChanged,
    handleSortChanged,
    loadSortSetting,
    sortSaveExitOwner
  }
}

/**
 * 创建空状态配置的工厂函数
 */
export function createEmptyStateConfig(
  itemType: string,
  emptyIcon: string,
  emptyTitle: string,
  emptyDescription: string,
  emptyButtonText: string,
  emptyButtonAction: string
): EmptyStateConfig {
  return {
    emptyIcon,
    emptyTitle,
    emptyDescription,
    emptyButtonText,
    emptyButtonAction,
    noResultsIcon: 'search',
    noResultsTitle: `没有找到匹配的${itemType}`,
    noResultsDescription: '尝试使用不同的搜索词',
    noPageDataIcon: 'file',
    noPageDataTitle: `当前页没有${itemType}`,
    noPageDataDescription: '请切换到其他页面查看'
  }
}

/**
 * 创建工具栏配置的工厂函数
 */
export function createToolbarConfig(
  pageType: string,
  itemType: string,
  addButtonText: string,
  searchPlaceholder: string,
  sortOptions: Array<{ id: string; label: string }>,
  options?: {
    addFolderButtonText?: string
    importBookmarkButtonText?: string
  }
): ToolbarConfig {
  return {
    addButtonText,
    searchPlaceholder,
    sortOptions,
    pageType,
    ...options
  }
}
