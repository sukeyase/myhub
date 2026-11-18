/**
 * usePagination defaultPageSize 可选契约（Round 22B）
 * 缺省回退 20；显式值保持。
 */
import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { usePagination } from '../composables/usePagination'

describe('usePagination defaultPageSize', () => {
  it('缺省 defaultPageSize → pageSize 20', () => {
    const { pageSize } = usePagination(ref([]), {})
    expect(pageSize.value).toBe(20)
  })

  it('显式 defaultPageSize → pageSize 为该值', () => {
    const { pageSize } = usePagination(ref([]), { defaultPageSize: 50 })
    expect(pageSize.value).toBe(50)
  })

  it('preserves the database table size passed as a number', () => {
    const rows = ref(Array.from({ length: 51 }, (_, index) => index))
    const pagination = usePagination(rows, 50, '条记录')
    expect(pagination.paginationConfig.value).toEqual({
      currentPage: 1, pageSize: 50, totalPages: 2, totalItems: 51, itemType: '条记录',
    })
    pagination.handlePageChange(2)
    expect(pagination.paginatedItems.value).toEqual([50])
  })

  it('recalculates in-place collection changes and stays on a valid page', () => {
    const rows = ref(['a', 'b', 'c', 'd', 'e'])
    const pagination = usePagination(rows, { defaultPageSize: 2 })
    pagination.handlePageChange(3)
    expect(pagination.paginatedItems.value).toEqual(['e'])

    rows.value.pop()
    expect(pagination.currentPage.value).toBe(2)
    expect(pagination.currentPageStartIndex.value).toBe(2)
    expect(pagination.paginatedItems.value).toEqual(['c', 'd'])

    rows.value.splice(0, rows.value.length)
    expect(pagination.paginationConfig.value).toEqual({
      currentPage: 1, pageSize: 2, totalPages: 0, totalItems: 0, itemType: '项目',
    })
    rows.value.push('f', 'g', 'h')
    expect(pagination.currentPage.value).toBe(1)
    expect(pagination.paginatedItems.value).toEqual(['f', 'g'])
    expect(pagination.totalPages.value).toBe(2)
  })

  it('bounds explicit page requests and applies a changed page configuration', async () => {
    const options = { defaultPageSize: 2 }
    const pagination = usePagination(ref(['a', 'b', 'c', 'd', 'e']), options)
    pagination.handlePageChange(99)
    expect(pagination.currentPage.value).toBe(3)
    pagination.handlePageChange(0)
    expect(pagination.currentPage.value).toBe(1)
    pagination.currentPage.value = Number.NaN
    expect(pagination.currentPage.value).toBe(1)

    options.defaultPageSize = 3
    await pagination.loadPaginationSettings('fixture')
    expect(pagination.pageSize.value).toBe(3)
    expect(pagination.totalPages.value).toBe(2)
    expect(pagination.paginatedItems.value).toEqual(['a', 'b', 'c'])
  })
})
