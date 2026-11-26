import { onBeforeUnmount, ref } from 'vue'
import type { Router } from 'vue-router'
import { createResourceFilterPresentation } from '../resource-library/resourceFilterPresentation'
import type { ResourceFilterResult, ResourceFilterSnapshot } from '../../composables/useResourceFilter'
import { buildSearchLocation } from '../../utils/searchQueryRoute'
import { buildTagSearchLocation } from '../../utils/tagQueryRoute'

export type MyhubFilterEvent = 'filter-select' | 'filter-exclude' | 'filter-clear'

export interface MyhubFilterBridgeOptions<T> {
  emit: (event: 'filter-data-updated', payload: { filters: ResourceFilterSnapshot[] }) => void
  getFilters: () => ResourceFilterResult<T>
  canAcceptInput: () => boolean
  router: () => Router | undefined
  hasRouterContext: () => boolean
  isFolderWindow: () => boolean
  currentPageId: () => string
}

/** Owns the resource page's in-page filter mirror and the bridge to its sidebar. */
export function useMyhubFilterBridge<T>({
  emit,
  getFilters,
  canAcceptInput,
  router,
  hasRouterContext,
  isFolderWindow,
  currentPageId,
}: MyhubFilterBridgeOptions<T>) {
  const pageFilterData = ref<{ filters: ResourceFilterSnapshot[] }>({ filters: [] })
  const pageFilterLoading = ref(true)
  const filterPresentation = createResourceFilterPresentation()
  onBeforeUnmount(() => filterPresentation.dispose())

  const publishFilterData = (filterData: { filters: ResourceFilterSnapshot[] } | null | undefined) => {
    pageFilterData.value = filterData && Array.isArray(filterData.filters) ? filterData : { filters: [] }
    pageFilterLoading.value = false
    emit('filter-data-updated', pageFilterData.value)
  }

  const updateFilterData = () => {
    if (!canAcceptInput()) return
    publishFilterData(getFilters().getFilterData())
  }

  const handleFilterEvent = (event: MyhubFilterEvent, data: unknown) => {
    if (!canAcceptInput()) return
    const filters = getFilters()
    const key = typeof data === 'string' ? data : (data as { filterKey?: unknown } | null)?.filterKey
    if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(filters.filterStates, key)) return

    const suffix = key.charAt(0).toUpperCase() + key.slice(1)
    const method = event === 'filter-select'
      ? `filterBy${suffix}`
      : event === 'filter-exclude'
        ? `excludeBy${suffix}`
        : event === 'filter-clear'
          ? `clear${suffix}Filter`
          : null
    if (!method) return
    if (event !== 'filter-clear' && (
      typeof data !== 'object' || data === null || typeof (data as { itemName?: unknown }).itemName !== 'string'
    )) return
    if (!Object.prototype.hasOwnProperty.call(filters, method)) return
    const action = (filters as Record<string, unknown>)[method]
    if (typeof action !== 'function') return
    if (event === 'filter-clear') action.call(filters)
    else action.call(filters, (data as { itemName: string }).itemName)
    updateFilterData()
  }

  // Page-local FilterSidebar forwards through the same typed handler exposed to
  // the parent, without depending on the component public proxy.
  const dispatchFilterSelect = (payload: unknown) => handleFilterEvent('filter-select', payload)
  const dispatchFilterExclude = (payload: unknown) => handleFilterEvent('filter-exclude', payload)
  const dispatchFilterClear = (filterKey: string) => handleFilterEvent('filter-clear', filterKey)

  const handleTagClick = (tag: string) => {
    if (!hasRouterContext()) return
    const activeRouter = router()
    if (!activeRouter) return
    if (isFolderWindow()) {
      void activeRouter.push(buildTagSearchLocation([tag])).catch(() => { /* Ignore closed navigation contexts. */ })
      return
    }
    const pageId = currentPageId()
    if (!pageId) return
    void activeRouter.push(buildSearchLocation({ categoryIds: [pageId], tags: [tag], tagMode: 'all' }))
      .catch(() => { /* Ignore closed navigation contexts. */ })
  }

  return {
    pageFilterData,
    pageFilterLoading,
    filterPresentation,
    publishFilterData,
    dispatchFilterSelect,
    dispatchFilterExclude,
    dispatchFilterClear,
    updateFilterData,
    handleFilterEvent,
    handleTagClick,
  }
}
