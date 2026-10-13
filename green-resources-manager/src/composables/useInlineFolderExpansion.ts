/**
 * useInlineFolderExpansion — Phase 10
 *
 * Extracted from GenericResourceView.vue so the expansion state machine
 * can be tested with real production code (not copied algorithms).
 *
 * Dependencies are injected via options so tests can supply mocks.
 */
import { ref, type Ref } from 'vue'
import type { ChildResourcesResult } from './useResourceFolders'
import { createResourceClassByTypeMap, resolveChildInstances, type ResourceClassDescriptor } from '../utils/resourceTypeRegistry'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { sortResourcesByVolume } from '../utils/novelVolumeSort'

export interface InlineExpansionDeps {
  /** Function to fetch child resources with structured result */
  getChildResourcesResult: (folderId: string) => Promise<ChildResourcesResult>
  /** Getter for current resource items (to build ID→instance map) */
  getItems: () => any[]
}

export function useInlineFolderExpansion(deps: InlineExpansionDeps) {
  const { getChildResourcesResult, getItems } = deps

  let loadChildrenToken = 0
  let isDisposed = false

  const expandedFolderId = ref<string | null>(null)
  const expandedChildren = ref<any[]>([])
  const expandedChildrenLoading = ref(false)
  const expandedChildrenError = ref<string | null>(null)
  const expandedChildrenWarning = ref<string | null>(null)

  function buildItemsById(): Map<string, any> {
    const map = new Map<string, any>()
    for (const item of getItems()) {
      const id = String(BaseResources.extractPrimitiveValue(item.id?.value ?? item.id) ?? '')
      if (id) map.set(id, item)
    }
    return map
  }

  async function loadExpandedChildren(folderId: string) {
    ++loadChildrenToken
    const token = loadChildrenToken
    expandedFolderId.value = folderId
    expandedChildren.value = []
    expandedChildrenLoading.value = true
    expandedChildrenError.value = null
    expandedChildrenWarning.value = null

    try {
      const result = await getChildResourcesResult(folderId)
      if (token !== loadChildrenToken || isDisposed || expandedFolderId.value !== folderId) return

      if (result.ok) {
        const itemsById = buildItemsById()
        const resourceClassByType = createResourceClassByTypeMap()
        const { instances, unsupported } = resolveChildInstances(result.data, itemsById, resourceClassByType)

        if (unsupported.length > 0) {
          console.warn('[useInlineFolderExpansion] unsupported children:', unsupported.length)
          if (instances.length === 0) {
            expandedChildrenWarning.value = `有 ${unsupported.length} 个资源类型暂不支持`
          } else {
            expandedChildrenWarning.value = `有 ${unsupported.length} 个资源类型暂不支持，已显示 ${instances.length} 个有效资源`
          }
        }

        // 卷号自然排序（v7 §十三）：仅当子资源含非空卷号（书系场景）时启用；
        // 非书系文件夹不含 volume 字段 → 保持后端顺序，行为不变
        const hasVolume = instances.some((inst: any) => {
          const v = BaseResources.extractPrimitiveValue(inst.volume?.value ?? inst.volume)
          return typeof v === 'string' && v.trim() !== ''
        })
        expandedChildren.value = hasVolume
          ? sortResourcesByVolume(instances, {
              getVolume: (inst: any) => BaseResources.extractPrimitiveValue(inst.volume?.value ?? inst.volume),
              getCreatedAt: (inst: any) => BaseResources.extractPrimitiveValue(inst.addedDate?.value ?? inst.addedDate ?? inst.createdAt),
              getId: (inst: any) => String(BaseResources.extractPrimitiveValue(inst.id?.value ?? inst.id) ?? ''),
            })
          : instances
      } else {
        expandedChildrenError.value = result.message || '子资源加载失败，请稍后重试'
        expandedChildren.value = []
      }
    } catch (e: any) {
      if (token !== loadChildrenToken || isDisposed || expandedFolderId.value !== folderId) return
      expandedChildrenError.value = '子资源通信失败，请稍后重试'
      expandedChildren.value = []
    } finally {
      if (token === loadChildrenToken && !isDisposed && expandedFolderId.value === folderId) {
        expandedChildrenLoading.value = false
      }
    }
  }

  function collapseFolder() {
    ++loadChildrenToken
    expandedFolderId.value = null
    expandedChildren.value = []
    expandedChildrenLoading.value = false
    expandedChildrenError.value = null
    expandedChildrenWarning.value = null
  }

  function expandFolder(folderId: string) {
    expandedChildrenWarning.value = null
    loadExpandedChildren(folderId)
  }

  function forceExpandFolder(folderId: string) {
    expandedChildrenWarning.value = null
    loadExpandedChildren(folderId)
  }

  function toggleFolder(folderId: string) {
    if (expandedFolderId.value === folderId) {
      collapseFolder()
    } else {
      expandFolder(folderId)
    }
  }

  function reloadExpandedChildren(folderId: string) {
    expandedChildrenWarning.value = null
    loadExpandedChildren(folderId)
  }

  /**
   * Called by onBeforeUnmount / test cleanup.
   * After this, all late async responses are blocked from writing state.
   */
  function dispose() {
    isDisposed = true
    ++loadChildrenToken
  }

  /** Exposed only for test assertions; production code uses dispose(). */
  function _getIsDisposed() {
    return isDisposed
  }

  /** Exposed only for test assertions. */
  function _getToken() {
    return loadChildrenToken
  }

  return {
    // State (refs)
    expandedFolderId,
    expandedChildren,
    expandedChildrenLoading,
    expandedChildrenError,
    expandedChildrenWarning,
    // Actions
    loadExpandedChildren,
    expandFolder,
    forceExpandFolder,
    collapseFolder,
    toggleFolder,
    reloadExpandedChildren,
    dispose,
    // Test-only accessors
    _getIsDisposed,
    _getToken,
  }
}
