/**
 * useFolderRecommendation — 文件夹推荐统一状态管理（Phase 19 Round 2 v4）
 *
 * 顶层 ExpandableResourceFolderCard 和 FolderTreeChildren 递归 toggle 均通过
 * handleFolderRecToggle 入口，确保 activeRecommendationFolderId 准确反映当前展开的推荐目标。
 *
 * 契约：
 * - 展开 → activeRecommendationFolderId = folderId
 * - 折叠当前 active → 清空 active ID
 * - 折叠非 active → 不清空其他文件夹推荐
 * - 页面切换/卸载 → 清空 active ID
 */
import { ref, type Ref } from 'vue'

export interface FolderTreeLike {
  isExpanded(id: string): boolean
  toggleExpand(id: string, pageId: string): void | Promise<void>
}

export interface UseFolderRecommendationOptions {
  /** 与 folderTree.isExpanded / toggleExpand 绑定的树实例 */
  folderTree: FolderTreeLike
  /** 当前 pageId（页面切换时由调用方同步清空 activeId） */
  currentPageId: Ref<string>
}

export function useFolderRecommendation(options: UseFolderRecommendationOptions) {
  const activeRecommendationFolderId = ref<string | null>(null)

  function setActiveRecFolder(folderId: string | null) {
    activeRecommendationFolderId.value = folderId
  }

  function handleFolderRecToggle(folderId: string) {
    const wasExpanded = options.folderTree.isExpanded(folderId)
    if (wasExpanded) {
      // 即将折叠：仅当是当前 active 时才清空
      if (activeRecommendationFolderId.value === folderId) {
        setActiveRecFolder(null)
      }
    } else {
      // 即将展开
      setActiveRecFolder(folderId)
    }
    options.folderTree.toggleExpand(folderId, options.currentPageId.value)
  }

  /** 页面切换/卸载时调用，清空 active 并作废在途 */
  function resetActiveRecFolder() {
    setActiveRecFolder(null)
  }

  return {
    activeRecommendationFolderId,
    setActiveRecFolder,
    handleFolderRecToggle,
    resetActiveRecFolder,
  }
}
