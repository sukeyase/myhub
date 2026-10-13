/**
 * Round 22C8 — 详情面板同步基础状态控制器。
 *
 * 唯一所有者（本 composable 内定义，全仓库不再有第二份）：
 *   - isOpen / showDetailDialog（同一 Ref）
 *   - selectedItem
 *   - show / showDetail（同一函数）
 *   - close / closeDetail（同一函数）
 *   - dispose
 *
 * 状态转换契约（同步基础状态方案，C7 ACCEPT-026 冻结）：
 *   1. show(item)：先 selectedItem.value = item，再 isOpen.value = true；
 *      状态提交完成后才触发显式 onOpened 回调（右栏桥接等）。
 *   2. A→B 连续 show：同步把 selectedItem 从 A 替换为 B，不经过中间关闭，
 *      不复制对象，保持原始资源引用身份。
 *   3. close()：先 isOpen.value = false，再 selectedItem.value = null。
 *   4. 重复 show / 重复 close：确定、幂等、不抛错。
 *   5. dispose()：清理 open 与 selectedItem；dispose 后再 show 不复活状态，
 *      close 安全无副作用；重复 dispose 幂等。
 *
 * 边界（C8 明确不迁移）：preview generation / late callback、图片/CBZ/截图、
 * Anime folderVideos、detailPages、pagesCount/videoCount、推荐、媒体组、
 * currentAlbum/pages/currentPageIndex、阅读器/播放器。本控制器不复制存储绑定、
 * 路径解析或资源动作守卫职责（这些仍由既有守卫链持有，C8 不得降低）。
 */
import { ref, shallowRef, type Ref } from 'vue'

export interface DetailPanelStateOptions<T> {
  /**
   * show 状态提交完成后显式触发的回调（如打开 workspace right 的单向桥接）。
   * 仅在有效 show（未 dispose）后触发，回调观察到完整状态（item 已选中、已打开）。
   */
  onOpened?: (item: T) => void
}

export interface DetailPanelStateController<T> {
  /** 详情打开状态唯一 boolean 真相。 */
  isOpen: Ref<boolean>
  /** 当前选中资源唯一真相；show 保持原引用身份，close/dispose 清 null。 */
  selectedItem: Ref<T | null>
  /** 打开详情（先选后开，状态完成后触发 onOpened）。 */
  show: (item: T) => void
  /** 关闭详情（先关后清）。不负责关闭 workspace right（右栏单向契约）。 */
  close: () => void
  /** 释放：清理 open 与 selectedItem；之后 show/close 无副作用。 */
  dispose: () => void
  /** 旧调用名兼容：与 isOpen 是同一个 Ref，不创建第二份 boolean。 */
  showDetailDialog: Ref<boolean>
  /** 旧调用名兼容：与 show 是同一个函数。 */
  showDetail: (item: T) => void
  /** 旧调用名兼容：与 close 是同一个函数。 */
  closeDetail: () => void
}

export function useDetailPanelState<T>(
  options: DetailPanelStateOptions<T> = {},
): DetailPanelStateController<T> {
  const isOpen = ref(false)
  // shallowRef：selectedItem.value 始终是 show 传入的原始对象（保持引用身份，
  // 不经过 Vue deep unwrap 复制/代理）；生产环境中资源对象本身来自 items 的
  // 深层响应式数组，其属性变更仍被模板正常追踪。
  const selectedItem = shallowRef<T | null>(null)
  let disposed = false

  const show = (item: T): void => {
    if (disposed) return
    selectedItem.value = item
    isOpen.value = true
    if (options.onOpened) {
      options.onOpened(item)
    }
  }

  const close = (): void => {
    if (disposed) return
    isOpen.value = false
    selectedItem.value = null
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    isOpen.value = false
    selectedItem.value = null
  }

  return {
    isOpen,
    selectedItem,
    show,
    close,
    dispose,
    showDetailDialog: isOpen,
    showDetail: show,
    closeDetail: close,
  }
}
