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

const alternateConfig = vi.hoisted(() => ({ current: null as object | null }))

vi.mock('../configs/pages/PageConfigLoader.ts', () => {
  const config = {
    id: 'games', name: '游戏',
    filterConfig: [
      { key: 'name', title: '名称', fieldAccessor: 'name' },
      { key: 'custom', title: '自定义', fieldAccessor: (item: TestItem) => item.name },
    ],
    sortOptions: [{ id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' }],
  }
  return { pageConfigLoader: { getPageConfig: (id: string) => (id === 'games' ? config : alternateConfig.current) } }
})

import { useResourceFilter } from '../composables/useResourceFilter'
import { setLanguage } from '../locales'

const stops: Array<() => void> = []
afterEach(() => {
  while (stops.length) { try { stops.pop()!() } catch { /* ignore */ } }
  alternateConfig.current = null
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
  it('skips inactive default field reads, preserves always-on custom matchers, and matches active array constraints', () => {
    const reads = { names: 0, tags: 0, files: 0 }
    const matchFn = vi.fn((item: { allowed: boolean }) => item.allowed)
    alternateConfig.current = {
      filterConfig: [
        { key: 'tags', title: 'Tags', isArray: true, fieldAccessor: 'tags' },
        { key: 'custom', title: 'Custom', matchFn },
      ],
      sortOptions: [],
    }
    const items = ref(Array.from({ length: 128 }, (_, index) => ({
      get name() { reads.names++; return 'entry-' + index },
      get tags() { reads.tags++; return index % 2 ? ['a', 'b'] : ['a', 'b', 'excluded'] },
      get fileExists() { reads.files++; return true },
      allowed: index !== 0,
    })))
    const query = ref('')
    const filter = useResourceFilter(items, query, ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)
    const states = filter.filterStates
    if (!('tags' in states) || !('missing-resources' in states)) throw new Error('Missing filter fixture')
    expect(filter.filteredItems.value).toHaveLength(127)
    expect(reads).toEqual({ names: 0, tags: 0, files: 0 })
    expect(matchFn).toHaveBeenCalledTimes(128)

    states.tags.selected.value = ['a', 'b']
    states.tags.excluded.value = ['excluded']
    expect(filter.filteredItems.value).toHaveLength(64)
    expect(reads).toEqual({ names: 0, tags: 128, files: 0 })
    query.value = 'ENTRY-127'
    expect(filter.filteredItems.value.map(item => item.name)).toEqual(['entry-127'])
  })

  it('refreshes availability plus unknown dependent extractors without rebuilding unrelated standard counts', () => {
    const customExtract = vi.fn(() => [{ name: 'custom', count: 1 }])
    const items = ref([{ name: 'A', tags: ['t'], fileExists: true }])
    const tagsAccessor = vi.fn((item: { tags: string[] }) => item.tags)
    alternateConfig.current = {
      filterConfig: [
        { key: 'tags', title: 'Tags', filterType: 'resourceField', params: { field: 'tags' }, isArray: true },
        { key: 'dynamic', title: 'Dynamic', fieldAccessor: tagsAccessor, extractFn: customExtract },
      ],
      sortOptions: [],
    }
    const filter = useResourceFilter(items, ref(''), ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)
    const states = filter.filterStates
    if (!('tags' in states) || !('missing-resources' in states)) throw new Error('Missing filter fixture')
    filter.extractAllFilters()
    const originalTags = states.tags.items.value
    expect(originalTags).toEqual([{ name: 't', count: 1 }])
    items.value[0].fileExists = false
    filter.extractAvailabilityFilters()
    expect(states['missing-resources'].items.value[0].count).toBe(1)
    expect(states.tags.items.value).toBe(originalTags)
    expect(customExtract).toHaveBeenCalledTimes(2)
  })

})
