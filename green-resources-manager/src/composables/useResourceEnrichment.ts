/**
 * 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断：
 * GenericResourceView 六类页面富集作业（checkFileExistence / calculateResourceSizes /
 * calculateMangaPagesCounts / calculateAnimeVideoCounts / refreshUnknownVideoDurations /
 * refreshUnknownAudioDurations）的统一生命周期门禁。
 *
 * 根因（ACCEPT-034）：富集作业在 onMounted 与 items.length watcher 中启动，卸载不失效；
 * 多个作业在每个 await 返回后直接修改启动时捕获的旧资源对象，并继续调用整页 saveData →
 * sqliteSavePageResources，可能以旧组件快照覆盖同一页面的新数据。
 *
 * 语义（最新批次胜出，可证明）：
 * - beginBatch()：递增 generation 并返回本次批次令牌；dispose 后返回 null（不再调度）。
 *   onMounted 与 items.length watcher 都只经由同一个批次执行器调用 beginBatch，因此
 *   任何一次新调度都使在途旧批次在下一个门禁处失效——不存在两个都能保存的无门禁批次。
 * - isCurrent(gen)：未 dispose 且 gen === 当前 generation。每个 await 返回后、修改任何
 *   资源字段、发布筛选数据、显示提醒或调用 saveData 之前必须验证。
 * - commit(gen, capturedItem, writer)：四重验证后只写“当前 items 中同权威身份的实例”：
 *   1) 未 dispose；2) gen 仍当前；3) 权威身份键非 null（fail-closed，缺失 id 或
 *   resourceType 一律拒绝）；4) 当前 items 中仍存在该权威身份。
 *   writer 接收的是按身份在当前 items 中查找到的实例（通常即批次启动时的同一对象；
 *   若集合已重载为同身份新实例，则写入新实例）；查找不到（资源已移除或身份已变化）
 *   时绝不写入并返回 false。失效批次因此不可能修改旧资源对象或当前 items。
 * - dispose()：幂等；置 disposed 并递增 generation，使全部在途批次与后续调度失效。
 *   onBeforeUnmount 调用后，晚到的富集结果不写字段、不发布筛选、不提醒、不 saveData、
 *   不 sqliteSavePageResources。
 *
 * 权威身份规则复用 resourceIdentityKey（与 executeGuardedResourceAction.getResourceKey
 * 同一规则：`${resourceType}:${id}`；缺失即 null）。
 *
 * 安全：无类型逃逸断言、无编译器忽略指令、无虚假 interface（由定向测试 C3 自扫描强制）。
 */

import { computed } from 'vue'
import { resourceIdentityKey } from './useComicViewerSession'

export interface ResourceEnrichmentDeps<T> {
  /** 当前权威 items 提供器：提交门禁按权威身份在其中查找目标资源（读取时机为提交时）。 */
  getItems: () => T[]
}

export interface ResourceEnrichmentController<T> {
  /**
   * 开始一个新富集批次：递增 generation 并返回批次令牌（最新批次胜出，旧批次全部失效）。
   * dispose 后返回 null，调用方必须直接放弃整个批次。
   */
  beginBatch(): number | null
  /** 批次仍有效：未 dispose 且 gen 为当前 generation。每个 await 返回后必须验证。 */
  isCurrent(gen: number): boolean
  /**
   * 身份门禁提交：四重验证通过且当前 items 中仍存在 capturedItem 的权威身份时，
   * 对查找到的当前实例执行 writer 并返回 true；否则不写入并返回 false（fail-closed）。
   */
  commit(gen: number, capturedItem: unknown, writer: (currentItem: T) => void): boolean
  /** 组件是否已 dispose。 */
  isDisposed(): boolean
  /** 卸载清理：幂等；之后所有在途批次的 isCurrent/commit 一律失败，beginBatch 返回 null。 */
  dispose(): void
}

export function useResourceEnrichment<T>(deps: ResourceEnrichmentDeps<T>): ResourceEnrichmentController<T> {
  /** 批次代次：每次 beginBatch/dispose 递增；晚到结果与当前代次不一致即整体作废。 */
  let generation = 0
  let disposed = false

  // Rebuild when collection membership or an identity changes. Keep first-match
  // semantics so duplicate identities behave the same as before.
  const itemsByIdentity = computed(() => {
    const index = new Map<string, T>()
    for (const item of deps.getItems()) {
      const key = resourceIdentityKey(item)
      if (key !== null && !index.has(key)) index.set(key, item)
    }
    return index
  })

  function beginBatch(): number | null {
    if (disposed) return null
    generation += 1
    return generation
  }

  function isCurrent(gen: number): boolean {
    return !disposed && gen === generation
  }

  function commit(gen: number, capturedItem: unknown, writer: (currentItem: T) => void): boolean {
    if (!isCurrent(gen)) return false
    const identityKey = resourceIdentityKey(capturedItem)
    if (identityKey === null) return false
    const item = itemsByIdentity.value.get(identityKey)
    if (item === undefined) return false
    writer(item)
    return true
  }

  function isDisposed(): boolean {
    return disposed
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
  }

  return { beginBatch, isCurrent, commit, isDisposed, dispose }
}
