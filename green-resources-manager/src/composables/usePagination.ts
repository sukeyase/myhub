import { computed, ref, watch, type Ref } from 'vue'

export interface PaginationConfig {
  currentPage: number
  totalPages: number
  pageSize: number
  totalItems: number
  itemType: string
}

export interface PageConfigForPagination {
  defaultPageSize?: number
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

export function usePagination<T>(
  filteredItems: Ref<T[]>,
  pageConfig: PageConfigForPagination | number,
  itemType = '项目',
) {
  const configuredSize = () => typeof pageConfig === 'number' ? pageConfig : pageConfig.defaultPageSize
  const defaultPageSize = positiveInteger(configuredSize(), 20)
  const requestedPage = ref(1)
  const requestedSize = ref(defaultPageSize)
  const normalizedSize = computed(() => positiveInteger(requestedSize.value, defaultPageSize))
  const pageSize = computed({
    get: () => normalizedSize.value,
    set: size => { requestedSize.value = size },
  })
  const totalItems = computed(() => filteredItems.value.length)
  const totalPages = computed(() => Math.ceil(totalItems.value / pageSize.value))

  const clampPage = (page: number) => Math.min(positiveInteger(page, 1), Math.max(1, totalPages.value))
  const currentPage = computed({
    get: () => clampPage(requestedPage.value),
    set: page => { requestedPage.value = clampPage(page) },
  })
  const currentPageStartIndex = computed(() => (currentPage.value - 1) * pageSize.value)
  const paginatedItems = computed(() => {
    const start = currentPageStartIndex.value
    return filteredItems.value.slice(start, start + pageSize.value)
  })

  const paginationConfig = computed<PaginationConfig>(() => ({
    currentPage: currentPage.value,
    totalPages: totalPages.value,
    pageSize: pageSize.value,
    totalItems: totalItems.value,
    itemType,
  }))

  function updatePagination() {
    requestedPage.value = currentPage.value
  }

  watch(totalPages, updatePagination, { flush: 'sync' })

  function handlePageChange(page: number) {
    currentPage.value = page
  }

  function resetToFirstPage() {
    currentPage.value = 1
  }

  // The page already has its configuration; keep the existing async entry for callers.
  async function loadPaginationSettings(_pageId: string) {
    pageSize.value = positiveInteger(configuredSize(), defaultPageSize)
  }

  return {
    currentPage,
    pageSize,
    totalPages,
    paginatedItems,
    currentPageStartIndex,
    paginationConfig,
    updatePagination,
    handlePageChange,
    resetToFirstPage,
    loadPaginationSettings,
  }
}
