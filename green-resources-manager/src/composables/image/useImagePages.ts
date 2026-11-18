import { computed, ref, watch, type Ref } from 'vue'
import saveManager from '../../utils/SaveManager'

export interface ImagePagesOptions {
  pages: Ref<string[]>
  defaultPageSize?: number
}

function positivePageSize(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : value
  return typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function useImagePages({ pages, defaultPageSize = 50 }: ImagePagesOptions) {
  const fallbackSize = positivePageSize(defaultPageSize, 50)
  const detailCurrentPage = ref(1)
  const detailPageSize = ref(fallbackSize)
  const detailTotalPages = ref(0)
  const jumpToPageInput = ref(1)

  function setPage(page: number) {
    detailCurrentPage.value = page
    jumpToPageInput.value = page
  }

  function updateTotalPages() {
    detailTotalPages.value = Math.ceil((pages.value?.length ?? 0) / detailPageSize.value)
    const lastPage = Math.max(1, detailTotalPages.value)
    if (detailCurrentPage.value > lastPage) setPage(lastPage)
  }

  watch(() => pages.value?.length, updateTotalPages, { immediate: true })

  const detailCurrentPageStartIndex = computed(() => (detailCurrentPage.value - 1) * detailPageSize.value)
  const paginatedPages = computed(() => {
    const offset = detailCurrentPageStartIndex.value
    return pages.value?.slice(offset, offset + detailPageSize.value) ?? []
  })

  function jumpToPageGroup(page: number) {
    if (Number.isInteger(page) && page >= 1 && page <= detailTotalPages.value) setPage(page)
  }

  function resetPagination() {
    setPage(1)
    detailTotalPages.value = 0
  }

  function updatePageSize(value: number) {
    detailPageSize.value = positivePageSize(value, fallbackSize)
    updateTotalPages()
  }

  async function loadImageSettings() {
    try {
      const settings = await saveManager.loadSettings()
      if (settings?.image) updatePageSize(positivePageSize(settings.image.detailPageSize, fallbackSize))
    } catch {
      updatePageSize(fallbackSize)
    }
  }

  return {
    detailCurrentPage,
    detailPageSize,
    detailTotalPages,
    jumpToPageInput,
    paginatedPages,
    detailCurrentPageStartIndex,
    nextPageGroup: () => jumpToPageGroup(detailCurrentPage.value + 1),
    previousPageGroup: () => jumpToPageGroup(detailCurrentPage.value - 1),
    jumpToPageGroup,
    resetPagination,
    updatePageSize,
    updateTotalPages,
    loadImageSettings,
  }
}
