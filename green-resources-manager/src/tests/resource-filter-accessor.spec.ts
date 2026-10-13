/**
 * useResourceFilter fieldAccessor 收窄契约（Round 22B Fix1）
 * 字符串 fieldAccessor 在 resolveFilterConfigs 阶段收窄为函数；函数访问器原样保留。
 * 测试使用明确资源类型，无类型断言或忽略指令。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ref } from 'vue'

/** 测试资源形状：仅含 name 字段。 */
interface TestItem {
  name: string
}

vi.mock('../configs/pages/PageConfigLoader.ts', () => {
  const config = {
    id: 'games', name: '游戏',
    filterConfig: [
      { key: 'name', title: '名称', fieldAccessor: 'name' },
      { key: 'custom', title: '自定义', fieldAccessor: (item: TestItem) => item.name },
    ],
    sortOptions: [{ id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' }],
  }
  return { pageConfigLoader: { getPageConfig: (id: string) => (id === 'games' ? config : null) } }
})

import { useResourceFilter } from '../composables/useResourceFilter'
import { setLanguage } from '../locales'

const stops: Array<() => void> = []
afterEach(() => {
  while (stops.length) { try { stops.pop()!() } catch { /* ignore */ } }
  setLanguage('zh-CN')
})

describe('useResourceFilter fieldAccessor 收窄', () => {
  it('字符串 fieldAccessor 解析为函数并正确提取', () => {
    const items = ref<TestItem[]>([{ name: 'alpha' }, { name: 'beta' }])
    const fc = useResourceFilter<TestItem>(items, ref(''), ref('name-asc'), 'games')
    stops.push(fc.stopLocaleWatch)
    fc.extractAllFilters()
    const nameFilter = fc.getFilterData().filters.find((f) => f.key === 'name')
    expect(nameFilter?.items).toEqual([{ name: 'alpha', count: 1 }, { name: 'beta', count: 1 }])
  })

  it('函数 fieldAccessor 正确提取（与字符串等价）', () => {
    const items = ref<TestItem[]>([{ name: 'alpha' }, { name: 'beta' }])
    const fc = useResourceFilter<TestItem>(items, ref(''), ref('name-asc'), 'games')
    stops.push(fc.stopLocaleWatch)
    fc.extractAllFilters()
    const customFilter = fc.getFilterData().filters.find((f) => f.key === 'custom')
    expect(customFilter?.items).toEqual([{ name: 'alpha', count: 1 }, { name: 'beta', count: 1 }])
  })
})
