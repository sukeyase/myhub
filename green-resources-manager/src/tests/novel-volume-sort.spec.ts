/**
 * 第 20 阶段 Round 4 — 卷号自然排序测试（§15 #17，v7 §十三）
 *
 * 覆盖：阿拉伯数字/中文数字解析；1/2/10 自然排序；同卷名 numeric 兜底；
 * 番外位置；空值位置；createdAt/id 兜底；不修改原数组；
 * 实际书系/文件夹资源展示链路（useInlineFolderExpansion）接入。
 */
import { describe, it, expect, vi } from 'vitest'
import { parseVolume, parseChineseNumber, compareVolumeStrings, sortResourcesByVolume, type VolumeSortAccessors } from '../utils/novelVolumeSort'
import { useInlineFolderExpansion } from '../composables/useInlineFolderExpansion'

/** 构造排序测试条目 */
interface SortItem {
  id: string
  volume: string | null
  createdAt: string
}

function item(id: string, volume: string | null, createdAt = '2026-01-01T00:00:00Z'): SortItem {
  return { id, volume, createdAt }
}

const accessors: VolumeSortAccessors<SortItem> = {
  getVolume: (i) => i.volume,
  getCreatedAt: (i) => i.createdAt,
  getId: (i) => i.id,
}

function ids(result: Array<{ id: string }>): string[] {
  return result.map((i) => i.id)
}

describe('parseVolume 阿拉伯数字', () => {
  const cases: Array<[string, number]> = [
    ['1', 1],
    ['2', 2],
    ['10', 10],
    ['Vol.2', 2],
    ['第3卷', 3],
    ['卷 12', 12],
    ['第 100 卷', 100],
  ]
  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      expect(parseVolume(input)).toBe(expected)
    })
  }

  it('非数字/空 → null', () => {
    expect(parseVolume('')).toBeNull()
    expect(parseVolume('  ')).toBeNull()
    expect(parseVolume(null)).toBeNull()
    expect(parseVolume(undefined)).toBeNull()
    expect(parseVolume('番外')).toBeNull()
    expect(parseVolume('无')).toBeNull()
  })
})

describe('parseChineseNumber 中文数字', () => {
  const cases: Array<[string, number]> = [
    ['一', 1],
    ['二', 2],
    ['十', 10],
    ['十一', 11],
    ['二十', 20],
    ['二十一', 21],
    ['一百', 100],
    ['一百零五', 105],
  ]
  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      expect(parseChineseNumber(input)).toBe(expected)
    })
  }

  it('中文卷号解析', () => {
    expect(parseVolume('第一卷')).toBe(1)
    expect(parseVolume('第 二 卷')).toBe(2)
    expect(parseVolume('第二十一卷')).toBe(21)
    expect(parseVolume('第十卷')).toBe(10)
  })
})

describe('sortResourcesByVolume 全规则', () => {
  it('阿拉伯数字自然排序（1/2/10）', () => {
    const items = [item('a', '10'), item('b', '1'), item('c', '2')]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['b', 'c', 'a'])
  })

  it('中文数字与阿拉伯数字混合按数值升序', () => {
    const items = [item('a', '二十一'), item('b', '二'), item('c', '十'), item('d', '1'), item('e', '20')]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['d', 'b', 'c', 'e', 'a'])
  })

  it('Vol.2 与 第2卷 同数值 → localeCompare numeric 兜底', () => {
    const items = [item('a', 'Vol.2'), item('b', '第2卷')]
    const sorted = sortResourcesByVolume(items, accessors)
    // 同数值（均为 2）：compareVolumeStrings 决定顺序（localeCompare，numeric）
    const byText = compareVolumeStrings('第2卷', 'Vol.2')
    expect(byText).not.toBe(0)
    expect(ids(sorted)).toEqual([byText < 0 ? ['b', 'a'] : ['a', 'b']][0])
  })

  it('番外排在有效卷之后、空卷之前', () => {
    const items = [item('a', ''), item('b', '番外'), item('c', '1'), item('d', '番外篇'), item('e', '2')]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['c', 'e', 'b', 'd', 'a'])
  })

  it('空卷号排在最后，空/无值等价', () => {
    const items = [item('a', null), item('b', '2'), item('c', ''), item('d', '  ')]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['b', 'a', 'c', 'd'])
  })

  it('无法区分（同卷名同 createdAt）→ id ASC', () => {
    const items = [item('z', '3', '2026-01-01'), item('a', '3', '2026-01-01'), item('m', '3', '2026-01-01')]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['a', 'm', 'z'])
  })

  it('同数值不同卷名 → 不触发 createdAt 兜底（先按 localeCompare 排定）', () => {
    // 三卷同值（1）：顺序完全由 compareVolumeStrings 决定
    const items = [
      item('a', 'Vol.1', '2026-05-01'),
      item('b', '第1卷', '2026-01-01'),
      item('c', 'vol.1', '2026-03-01'),
    ]
    const sorted = sortResourcesByVolume(items, accessors)
    expect(sorted).toHaveLength(3)
    const byText = [...items].sort((x, y) => compareVolumeStrings(x.volume, y.volume)).map((i) => i.id)
    expect(ids(sorted)).toEqual(byText)
  })

  it('createdAt 相同且 volume 相同 → id ASC（真正的 createdAt 兜底路径）', () => {
    const items = [
      item('b', '3', '2026-01-01'),
      item('a', '3', '2026-01-01'),
      item('c', '3', '2026-01-01'),
    ]
    expect(ids(sortResourcesByVolume(items, accessors))).toEqual(['a', 'b', 'c'])
  })

  it('不修改输入数组', () => {
    const items = [item('a', '2'), item('b', '1'), item('c', '番外'), item('d', '')]
    const before = items.map((i) => i.id)
    const sorted = sortResourcesByVolume(items, accessors)
    expect(items.map((i) => i.id)).toEqual(before)
    expect(sorted).not.toBe(items)
    expect(ids(sorted)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('排序稳定（重复键不丢失元素）', () => {
    const items = Array.from({ length: 40 }, (_, i) => item(`id-${i}`, String(i % 7 + 1)))
    const sorted = sortResourcesByVolume(items, accessors)
    expect(sorted).toHaveLength(40)
    expect(new Set(ids(sorted)).size).toBe(40)
  })
})

describe('实际书系/文件夹资源展示链路接入（useInlineFolderExpansion）', () => {
  function makeNovelItem(id: string, volume: string, addedDate = '2026-06-01T00:00:00.000Z') {
    return {
      id: { value: id },
      name: { value: `小说 ${id}` },
      volume: { value: volume },
      addedDate: { value: addedDate },
      resourceType: { value: 'novel' },
      tags: { value: [] },
    }
  }

  it('含卷号的子资源按卷号自然排序展示', async () => {
    const children = [
      makeNovelItem('n10', '10'),
      makeNovelItem('n1', '1'),
      makeNovelItem('n2', '2'),
      makeNovelItem('nfan', '番外'),
    ]
    const getChildResourcesResult = vi.fn(async () => ({ ok: true, data: children }))
    const getItems = () => children
    const expansion = useInlineFolderExpansion({ getChildResourcesResult, getItems })
    await expansion.loadExpandedChildren('folder1')
    const shown = expansion.expandedChildren.value
    const shownIds = shown.map((i: any) => i.id?.value ?? i.id)
    expect(shownIds).toEqual(['n1', 'n2', 'n10', 'nfan'])
  })

  it('无卷号的文件夹保持原顺序（行为不变）', async () => {
    const children = [
      makeNovelItem('a', ''),
      makeNovelItem('b', ''),
      makeNovelItem('c', ''),
    ]
    const getChildResourcesResult = vi.fn(async () => ({ ok: true, data: children }))
    const expansion = useInlineFolderExpansion({ getChildResourcesResult, getItems: () => children })
    await expansion.loadExpandedChildren('folder1')
    const shownIds = expansion.expandedChildren.value.map((i: any) => i.id?.value ?? i.id)
    expect(shownIds).toEqual(['a', 'b', 'c'])
  })
})
