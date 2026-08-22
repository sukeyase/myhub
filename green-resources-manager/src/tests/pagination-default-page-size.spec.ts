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
})
