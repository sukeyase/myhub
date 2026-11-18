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
import { sortBy } from '../utils/sortBy'

const stops: Array<() => void> = []
afterEach(() => {
  while (stops.length) { try { stops.pop()!() } catch { /* ignore */ } }
  alternateConfig.current = null
  setLanguage('zh-CN')
})

describe('resource sort accessor', () => {
  it('reads each date once and returns the same stable descending order', () => {
    let reads = 0
    const items = Array.from({ length: 10_000 }, (_, id) => {
      const date = new Date(Date.UTC(2026, 0, 1 + (id * 341) % 1095)).toISOString()
      return { id, date: id % 31 === 0 ? null : date }
    })
    const expected = items.filter(item => item.date !== null)
      .sort((left, right) => Date.parse(right.date!) - Date.parse(left.date!))
      .concat(items.filter(item => item.date === null))

    const sorted = sortBy(items, {
      order: 'desc',
      fieldAccessor: item => {
        reads++
        return item.date === null ? null : Date.parse(item.date)
      },
    })

    expect(sorted.map(item => item.id)).toEqual(expected.map(item => item.id))
    expect(items[0].id).toBe(0)
    expect(reads).toBe(items.length)
  })

  it('uses the custom comparator for present keys and preserves sparse slots', () => {
    const first = { name: '猫a' }
    const second = { name: '猫b' }
    const third = { name: '長い項目名' }
    const empty = { name: null }
    const items = [first, second, third, empty, undefined]
    items.length = 6
    const accessor = vi.fn(item => item.name)
    const compare = vi.fn((left: string, right: string) => left.length - right.length)

    const result = sortBy(items, { fieldAccessor: accessor, compareFn: compare, order: 'desc' })
    expect(result.slice(0, 5)).toEqual([third, first, second, empty, undefined])
    expect(result).toHaveLength(6)
    expect(5 in result).toBe(false)
    expect(accessor).toHaveBeenCalledTimes(4)
    expect(compare.mock.calls.flat()).not.toContain(null)
  })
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

  it('uses isArray to choose generic extraction and default-match semantics', () => {
    alternateConfig.current = {
      filterConfig: [
        { key: 'scalar', title: 'Scalar', fieldAccessor: 'scalarValue', isArray: false },
        { key: 'array', title: 'Array', fieldAccessor: 'arrayValue', isArray: true },
      ],
      sortOptions: [],
    }
    const items = ref([
      { id: 'array-scalar-a', name: 'Array Scalar A', scalarValue: ['left', 'right'], arrayValue: 'legacy' },
      { id: 'array-scalar-b', name: 'Array Scalar B', scalarValue: ['left', 'right'], arrayValue: 'legacy' },
      { id: 'mixed', name: 'Mixed', scalarValue: 'left,right', arrayValue: ['needle', 'other'] },
    ])
    const filter = useResourceFilter(items, ref(''), ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)

    filter.extractAllFilters()
    expect(filter.filterStates.scalar.items.value).toEqual([{ name: 'left,right', count: 3 }])
    expect(filter.filterStates.array.items.value).toEqual([
      { name: 'needle', count: 1 },
      { name: 'other', count: 1 },
    ])

    filter.filterByScalar('left,right')
    expect(filter.filteredItems.value.map(item => item.id)).toEqual([
      'array-scalar-a',
      'array-scalar-b',
      'mixed',
    ])
    filter.clearScalarFilter()

    filter.filterByArray('legacy')
    expect(filter.filteredItems.value).toEqual([])
    filter.clearArrayFilter()
    filter.filterByArray('needle')
    expect(filter.filteredItems.value.map(item => item.id)).toEqual(['mixed'])
  })

  it('search follows isArray and short-circuits names and earlier field matches', () => {
    const fieldReads = { scalar: 0, array: 0 }
    alternateConfig.current = {
      filterConfig: [
        {
          key: 'scalar',
          title: 'Scalar',
          isArray: false,
          fieldAccessor: (item: { scalarValue: unknown }) => {
            fieldReads.scalar++
            return item.scalarValue
          },
        },
        {
          key: 'array',
          title: 'Array',
          isArray: true,
          fieldAccessor: (item: { arrayValue: unknown }) => {
            fieldReads.array++
            return item.arrayValue
          },
        },
      ],
      sortOptions: [],
    }
    const items = ref([
      { id: 'name', name: 'left,right', scalarValue: ['ignored'], arrayValue: ['ignored'] },
      { id: 'scalar-array', name: 'Alpha', scalarValue: ['left', 'right'], arrayValue: ['ignored'] },
      { id: 'scalar-text', name: 'Beta', scalarValue: 'left,right', arrayValue: ['ignored'] },
      { id: 'array-search', name: 'Gamma', scalarValue: 'other', arrayValue: ['needle', 'other'] },
      { id: 'array-scalar', name: 'Delta', scalarValue: 'other', arrayValue: 'needle' },
    ])
    const query = ref('left,right')
    const filter = useResourceFilter(items, query, ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)

    expect(filter.filteredItems.value.map(item => item.id)).toEqual([
      'name',
      'scalar-array',
      'scalar-text',
    ])
    expect(fieldReads).toEqual({ scalar: 4, array: 2 })

    fieldReads.scalar = 0
    fieldReads.array = 0
    query.value = 'needle'
    expect(filter.filteredItems.value.map(item => item.id)).toEqual(['array-search'])
    expect(fieldReads).toEqual({ scalar: 5, array: 5 })
  })

  it('runs resourceField custom extractors during availability-only extraction', () => {
    const customExtract = vi.fn(() => [{ name: 'custom', count: 1 }])
    const items = ref([{ name: 'A', tags: ['t'], fileExists: true }])
    alternateConfig.current = {
      filterConfig: [
        { key: 'tags', title: 'Tags', filterType: 'resourceField', params: { field: 'tags' }, isArray: true },
        {
          key: 'custom-tags',
          title: 'Custom tags',
          filterType: 'resourceField',
          params: { field: 'tags' },
          isArray: true,
          extractFn: customExtract,
        },
      ],
      sortOptions: [],
    }
    const filter = useResourceFilter(items, ref(''), ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)

    filter.extractAllFilters()
    const originalTags = filter.filterStates.tags.items.value
    const originalCustomItems = filter.filterStates['custom-tags'].items.value
    expect(customExtract).toHaveBeenCalledTimes(1)

    filter.extractAvailabilityFilters()

    expect(customExtract).toHaveBeenCalledTimes(2)
    expect(filter.filterStates.tags.items.value).toBe(originalTags)
    expect(filter.filterStates['custom-tags'].items.value).not.toBe(originalCustomItems)
  })

  it('refreshes prepared conditions after in-place edits and preserves duplicate identities and stable order', () => {
    alternateConfig.current = {
      filterConfig: [{ key: 'tags', title: 'Tags', fieldAccessor: 'tags', isArray: true }],
      sortOptions: [{ id: 'rank', field: 'rank', order: 'asc' }],
    }
    const shared = { id: 'shared', rank: 1, tags: { value: ['a', 'b', '0', 'false'] as unknown[] } }
    const items = ref([
      { id: 'first', rank: 1, tags: { value: [{ value: 'a' }, 0, false, '', null, undefined] as unknown[] } },
      shared,
      shared,
      { id: 'blocked', rank: 0, tags: { value: ['a', 'b', '0', 'false', 'blocked'] as unknown[] } },
      { id: 'unknown', rank: 0, tags: { value: [null, undefined, { value: undefined }] as unknown[] } },
    ])
    const filter = useResourceFilter(items, ref(''), ref('rank'), 'custom')
    stops.push(filter.stopLocaleWatch)
    const state = filter.filterStates.tags
    state.selected.value = ['a', 'a', '0', 'false']
    state.excluded.value = ['blocked']
    const result = filter.filteredItems.value
    expect(result).toEqual(items.value.slice(0, 3))
    expect(result[0]).toBe(items.value[0])
    expect(result[1]).toBe(result[2])

    state.selected.value.push('b')
    expect(filter.filteredItems.value).toEqual([items.value[1], items.value[2]])
    items.value[0].tags.value.push('b')
    expect(filter.filteredItems.value).toEqual(items.value.slice(0, 3))
    state.excluded.value.push('0')
    expect(filter.filteredItems.value).toEqual([])
    state.excluded.value.splice(1, 1)
    expect(filter.filteredItems.value).toEqual(items.value.slice(0, 3))

    const snapshot = filter.getFilterData().filters.find(entry => entry.key === 'tags')!
    snapshot.selected.push('unselected')
    expect(state.selected.value).toEqual(['a', 'a', '0', 'false', 'b'])
    expect(state.excluded.value).toEqual(['blocked'])
  })

  it('keeps custom matchers on live arrays and observes a later filter activated by the callback', () => {
    let filter: ReturnType<typeof useResourceFilter>
    const matchFn = vi.fn((_item, selected, excluded) => {
      expect(selected).toBe(filter.filterStates.custom.selected.value)
      expect(excluded).toBe(filter.filterStates.custom.excluded.value)
      filter.filterStates.tags.selected.value = ['b']
      return true
    })
    alternateConfig.current = {
      filterConfig: [
        { key: 'custom', title: 'Custom', matchFn },
        { key: 'tags', title: 'Tags', fieldAccessor: 'tags', isArray: true },
      ],
      sortOptions: [],
    }
    const items = ref([{ name: 'Alpha', tags: ['a'] }, { name: 'Beta', tags: ['b'] }])
    filter = useResourceFilter(items, ref(''), ref(''), 'custom')
    stops.push(filter.stopLocaleWatch)
    expect(filter.filteredItems.value).toEqual([items.value[1]])
    expect(matchFn).toHaveBeenCalledTimes(2)
  })
})
