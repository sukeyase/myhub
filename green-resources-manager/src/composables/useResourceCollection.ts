/**
 * Round 22C6：GenericResourceView 资源集合加载状态域（第一小片）——
 * 普通页面/文件夹窗口的数据读取、水合、loading/loaded 状态、刷新入口与异步晚到保护的唯一实现。
 *
 * 职责边界（只提取资源集合加载，不迁移其他状态域）：
 * - normal 模式：只调用 sqliteGetPageData；缺 pageId / 非 Electron / API 不可用 / result.ok=false
 *   均按失败抛出；按每行真实 resourceType 多态水合并保持顺序；单行水合失败 fail-fast，不提交半成品；
 *   只有最新请求成功提交后才触发 onNormalCommitted（筛选重建回调由调用方提供）。
 * - scoped 模式：只调用 folderChildren，绝不调用 sqliteGetPageData；缺 folderId 时不得读取整个分类；
 *   单行水合失败跳过该行并继续；成功提交后触发 onScopedCommitted（scoped 保存器快照初始化由调用方提供）；
 *   不加载分类文件夹列表，不刷新整个分类，不触发 normal 回调。
 * - 并发与生命周期：请求代次（generation）+ disposed 标志。请求 A pending 时启动 B，B 先完成后，
 *   A 晚到不得覆盖 B 的 items/loading/loaded/回调；旧请求失败不得覆盖新请求状态，也不产生未处理拒绝；
 *   dispose 后 pending 请求成功或失败均不得修改 items/flags 或执行回调；isLoadingData 只能由最新有效
 *   请求结束；hasLoadedData 只反映最新有效请求已结算；dispose 幂等。
 * - 安全：不输出原始数据库记录、本地路径或敏感错误堆栈；不含 any / as any / unknown as X /
 *   @ts-ignore / @ts-nocheck / 虚假 interface / 宽泛索引签名。
 *
 * 不复制资源类、筛选 composable、scoped 保存器或组件实例；items 写入唯一位于本 composable。
 */

import { ref, type Ref } from 'vue'

/** 最小数据库/文件夹读取 API（生产为 window.electronAPI；测试为 typed mock）。 */
export interface ResourceCollectionApi {
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
  folderChildren: (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
}

/**
 * 逐行水合器。
 * - normalHydrator：未知类型行返回 null（跳过，保持 PMH-05 语义）；fromJSON 失败抛错（fail-fast）。
 * - scopedHydrator：单行失败返回 null（跳过该行并继续其他行）。
 */
export type ResourceCollectionHydrator<T> = (row: unknown, index: number) => T | null

export interface ResourceCollectionDeps<T> {
  /** 现有模块共享的 items 适配输入（Writable Ref）。加载路径对 items 的写入唯一位于本 composable。 */
  items: Ref<T[]>
  /** 最小读取 API。缺省或对应成员缺失时，相应模式按“API 不可用”失败，不发起读取。 */
  api?: ResourceCollectionApi
  /** Electron 环境标志（setup 时快照；生产为 window.electronAPI 存在性）。 */
  isElectronEnvironment: boolean
  /** normal 逐行水合（多态、保持顺序、fail-fast）。 */
  normalHydrator: ResourceCollectionHydrator<T>
  /** scoped 逐行水合（失败跳过并继续）。 */
  scopedHydrator: ResourceCollectionHydrator<T>
  /** normal 最新请求成功提交后回调（如筛选重建）；只触发一次且只属于最新请求。 */
  onNormalCommitted: (items: readonly T[]) => void
  /** scoped 最新请求成功提交后回调（如 scoped 保存器快照初始化）；只触发一次且只属于最新请求。 */
  onScopedCommitted: (items: readonly T[]) => void
}

export interface ResourceCollectionController<T> {
  readonly isLoadingData: Ref<boolean>
  readonly hasLoadedData: Ref<boolean>
  /** normal 模式：读取 sqliteGetPageData 并水合提交。pageId 缺失/环境或 API 不可用/result 失败时抛错。 */
  loadData(pageId: string): Promise<void>
  /** scoped 模式：读取 folderChildren 并水合提交。folderId 缺失/环境或 API 不可用/result 失败时抛错。 */
  loadScoped(folderId: string): Promise<void>
  /** 卸载清理：幂等；之后所有 pending/后续请求均不得修改 items/flags 或执行回调。 */
  dispose(): void
  patchPending(key: string, update: (items: readonly T[]) => void): void
}

/** 已提交结果的只读判断：未被 dispose 且仍是当前代次。 */
function isLatestRequest(disposed: boolean, generation: number, gen: number): boolean {
  return !disposed && gen === generation
}

export function useResourceCollection<T>(deps: ResourceCollectionDeps<T>): ResourceCollectionController<T> {
  const { items, api, isElectronEnvironment, normalHydrator, scopedHydrator, onNormalCommitted, onScopedCommitted } = deps

  const isLoadingData = ref(false)
  const hasLoadedData = ref(false)
  /** 请求代次：每次发起新请求递增；结果恢复后与发起时代次不一致即视为旧请求，整体丢弃。 */
  let generation = 0
  let disposed = false
  const pendingPatches = new Map<string, (items: readonly T[]) => void>()

  /** 环境与最小 API 校验；任一缺失按“环境/API 不可用”失败（不发起读取）。 */
  function assertApiAvailable(requiredMember: 'sqliteGetPageData' | 'folderChildren'): void {
    if (!isElectronEnvironment || !api) {
      throw new Error('不在 Electron 环境或数据库 API 不可用')
    }
    if (!api[requiredMember]) {
      throw new Error('数据库 API 不可用')
    }
  }

  /**
   * 结算最新有效请求（成功或失败均结算：结束 loading、标记 loaded）。
   * 旧请求晚到 / dispose 后晚到一律不结算，由最新有效请求独占 flags。
   */
  function settleLatest(gen: number): void {
    if (!isLatestRequest(disposed, generation, gen)) return
    isLoadingData.value = false
    pendingPatches.clear()
    hasLoadedData.value = true
  }

  /**
   * 逐行水合。normal fail-fast：任何一行失败直接抛出，不提交半成品；
   * 抛错发生在 items 写入之前，且水合循环内无 await，晚到请求可在写入前被代次检查拦截。
   */
  function hydrateRows(rows: unknown[], hydrator: ResourceCollectionHydrator<T>): T[] {
    const hydrated: T[] = []
    for (let i = 0; i < rows.length; i++) {
      const item = hydrator(rows[i], i)
      if (item === null) continue
      hydrated.push(item)
    }
    return hydrated
  }

  async function loadData(pageId: string): Promise<void> {
    if (disposed) return
    if (!pageId) {
      throw new Error('没有 pageId，无法加载数据')
    }
    assertApiAvailable('sqliteGetPageData')
    const gen = ++generation
    pendingPatches.clear()
    isLoadingData.value = true
    try {
      const result = await api.sqliteGetPageData(pageId)
      if (!isLatestRequest(disposed, generation, gen)) return
      if (!result || !result.ok) {
        settleLatest(gen)
        throw new Error(result?.message || '获取页面数据失败')
      }
      const hydrated = hydrateRows(result.data ?? [], normalHydrator)
      if (!isLatestRequest(disposed, generation, gen)) return
      for (const apply of pendingPatches.values()) apply(hydrated)
      items.value = hydrated
      settleLatest(gen)
      onNormalCommitted(hydrated)
    } catch (error) {
      // 只有最新有效请求的失败才结算并向上抛出；旧请求失败不覆盖新状态，也不产生未处理拒绝。
      if (isLatestRequest(disposed, generation, gen)) {
        settleLatest(gen)
        throw error
      }
    }
  }

  async function loadScoped(folderId: string): Promise<void> {
    if (disposed) return
    if (!folderId) {
      throw new Error('没有 folderId，无法加载作用域数据')
    }
    assertApiAvailable('folderChildren')
    const gen = ++generation
    pendingPatches.clear()
    isLoadingData.value = true
    try {
      const result = await api.folderChildren({ folderId })
      if (!isLatestRequest(disposed, generation, gen)) return
      if (!result || !result.ok) {
        settleLatest(gen)
        throw new Error(result?.message || '加载子资源失败')
      }
      const hydrated = hydrateRows(result.data ?? [], scopedHydrator)
      if (!isLatestRequest(disposed, generation, gen)) return
      for (const apply of pendingPatches.values()) apply(hydrated)
      items.value = hydrated
      settleLatest(gen)
      onScopedCommitted(hydrated)
    } catch (error) {
      if (isLatestRequest(disposed, generation, gen)) {
        settleLatest(gen)
        throw error
      }
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
    pendingPatches.clear()
    // 卸载后不存在任何有效请求：loading/loaded 归零；晚到请求经代次检查整体丢弃，不再触碰 flags
    isLoadingData.value = false
    hasLoadedData.value = false
  }

  function patchPending(key: string, update: (items: readonly T[]) => void) {
    if (!disposed && isLoadingData.value) pendingPatches.set(key, update)
  }

  return { isLoadingData, hasLoadedData, loadData, loadScoped, dispose, patchPending }
}
