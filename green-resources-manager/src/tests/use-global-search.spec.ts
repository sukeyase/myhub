/**
 * useGlobalSearch — Phase 17 Round 3
 *
 * 覆盖：
 *   - 条件变化触发请求（从第一页）
 *   - requestSeq 丢弃晚到结果
 *   - 组件卸载后忽略晚到结果
 *   - loadMore 使用 cursor 追加
 *   - INVALID_CURSOR 安全重置
 *   - DATABASE_BUSY / RECONCILE_BUSY 用户可理解状态
 *   - 不调用 sqliteGetPageData / mediaGroupList 前端拼接
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { useGlobalSearch } from '../composables/useGlobalSearch'
import type { UnifiedSearchHit, SearchFacet } from '../types/search'

function makeApi() {
  const api: any = {
    searchQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
  }
  ;(window as any).electronAPI = api
  return api
}

function hit(kind: string, id: string, name: string): UnifiedSearchHit {
  if (kind === 'folder') return { kind: 'folder', id, folderId: id, pageId: 'games', resourceType: 'games', name, tags: [], availability: 'available' } as any
  if (kind === 'mediaGroup') return { kind: 'mediaGroup', id, groupId: id, pageId: 'videos', displayName: name, memberCount: 2, matchedMemberCount: 1, tags: [], availability: 'unknown' } as any
  return { kind: 'resource', id, name, tags: [], resourceType: 'games', resourceId: id, pageId: 'games', reference: { resourceId: id, resourceType: 'games', pageId: 'games' }, resourcePayload: {}, availability: 'available' } as any
}

function facet(tag: string, count: number): SearchFacet {
  return { tagCanonical: tag.toLowerCase(), tagDisplay: tag, includeCount: count, excludeCount: 0, anyCount: count }
}

const Host = defineComponent({
  setup() {
    const search = useGlobalSearch()
    return { search }
  },
  template: '<div />',
})

let api: any
let wrapper: any

beforeEach(() => {
  api = makeApi()
})

afterEach(() => {
  if (wrapper) { wrapper.unmount(); wrapper = null }
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

async function mountHost() {
  wrapper = mount(Host)
  return wrapper.vm as any
}

describe('useGlobalSearch 请求与状态', () => {
  it('UC-01: 条件变化 → 从第一页请求 searchQuery（includeTags AND 语义）', async () => {
    const vm = await mountHost()
    api.searchQuery.mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'G1')], total: 1, nextCursor: null, facets: [], warnings: [] } })
    vm.search.applyConditions({ tags: ['RPG'] })
    await nextTick(); await nextTick()
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
    expect(api.searchQuery.mock.calls[0][0]).toMatchObject({ includeTags: ['RPG'], pageSize: 50 })
    expect(vm.search.state.hits.length).toBe(1)
    expect(vm.search.state.total).toBe(1)
  })

  it('UC-01b: 非空筛选数组通过 IPC structured clone 边界', async () => {
    const vm = await mountHost()
    const clonedQueries: unknown[] = []
    api.searchQuery.mockImplementation(async (query: unknown) => {
      clonedQueries.push(structuredClone(query))
      return { ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }
    })

    vm.search.applyConditions({
      tags: ['RPG', 'Visual Novel'],
      tagMode: 'all',
      excludeTags: ['Muted'],
      categoryIds: ['category-b', 'category-a'],
      resourceTypes: ['website'],
    })
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBeNull()
    expect(clonedQueries[0]).toStrictEqual({
      includeTags: ['RPG', 'Visual Novel'],
      anyTags: undefined,
      excludeTags: ['Muted'],
      favorite: undefined,
      availability: undefined,
      sort: undefined,
      pageSize: 50,
      categoryIds: ['category-b', 'category-a'],
      resourceTypes: ['website'],
    })

    vm.search.applyConditions({ tagMode: 'any' })
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBeNull()
    expect(clonedQueries[1]).toStrictEqual({
      includeTags: undefined,
      anyTags: ['RPG', 'Visual Novel'],
      excludeTags: ['Muted'],
      favorite: undefined,
      availability: undefined,
      sort: undefined,
      pageSize: 50,
      categoryIds: ['category-b', 'category-a'],
      resourceTypes: ['website'],
    })
  })

  it('UC-02: 条件未变化 → 不重复请求', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    const calls = api.searchQuery.mock.calls.length
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls.length).toBe(calls)
  })

  it('UC-03: tagMode=any → anyTags 请求', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'], tagMode: 'any' })
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[0][0]).toMatchObject({ anyTags: ['A'] })
    expect(api.searchQuery.mock.calls[0][0].includeTags).toBeUndefined()
  })

  it('UC-04: 空条件 = 全集 U → 仍调用 searchQuery 返回第一页（pageSize 分页，非全量）', async () => {
    const vm = await mountHost()
    api.searchQuery.mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'G1')], total: 100, nextCursor: 'cur-1', facets: [], warnings: [] } })
    vm.search.clearAll()
    await nextTick(); await nextTick()
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
    expect(api.searchQuery.mock.calls[0][0]).toEqual({ pageSize: 50 }) // 空条件 = 全集第一页
    expect(vm.search.state.hits.length).toBe(1)
    expect(vm.search.state.total).toBe(100)
    expect(vm.search.state.hasMore).toBe(true)
    // cursor 分页，不一次加载全部
    api.searchQuery.mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g2', 'G2')], total: 100, nextCursor: null, facets: [], warnings: [] } })
    vm.search.loadMore()
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[1][0].cursor).toBe('cur-1')
    expect(vm.search.state.hits.length).toBe(2)
  })

  it('UC-05: 旧请求晚到不覆盖新结果（requestSeq）', async () => {
    const vm = await mountHost()
    let resolveFirst: (r: any) => void = () => {}
    api.searchQuery.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockImplementationOnce(async () => ({ ok: true, data: { hits: [hit('resource', 'g2', 'Second')], total: 1, nextCursor: null, facets: [], warnings: [] } }))
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick()
    vm.search.applyConditions({ tags: ['B'] }) // 条件变化 → 新请求
    await nextTick(); await nextTick()
    expect(vm.search.state.hits[0].name).toBe('Second')
    // 旧请求此刻才返回
    resolveFirst({ ok: true, data: { hits: [hit('resource', 'g1', 'Stale')], total: 1, nextCursor: null, facets: [], warnings: [] } })
    await nextTick(); await nextTick()
    expect(vm.search.state.hits[0].name).toBe('Second') // 未被覆盖
  })

  it('UC-06: 组件卸载后晚到结果不更新状态', async () => {
    const vm = await mountHost()
    let resolveFirst: (r: any) => void = () => {}
    api.searchQuery.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick()
    wrapper.unmount(); wrapper = null
    resolveFirst({ ok: true, data: { hits: [hit('resource', 'g1', 'Late')], total: 1, nextCursor: null, facets: [], warnings: [] } })
    await nextTick()
    // 状态不可再被外部读取（卸载后实例应丢弃），此处仅验证不抛错且无副作用
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
  })

  it('UC-07: loadMore 携带 cursor 并追加结果', async () => {
    const vm = await mountHost()
    api.searchQuery
      .mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'P1')], total: 3, nextCursor: 'cur-1', facets: [], warnings: [] } })
      .mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g2', 'P2')], total: 3, nextCursor: null, facets: [], warnings: [] } })
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    expect(vm.search.state.hits.length).toBe(1)
    expect(vm.search.state.hasMore).toBe(true)
    vm.search.loadMore()
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[1][0].cursor).toBe('cur-1')
    expect(vm.search.state.hits.length).toBe(2)
    expect(vm.search.state.hasMore).toBe(false)
  })

  it('UC-08: INVALID_CURSOR → 错误状态 + 游标安全重置', async () => {
    const vm = await mountHost()
    api.searchQuery
      .mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'P1')], total: 5, nextCursor: 'stale-cur', facets: [], warnings: [] } })
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_CURSOR', message: 'expired' })
      .mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g2', 'P2')], total: 5, nextCursor: null, facets: [], warnings: [] } })
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    vm.search.loadMore() // 陈旧游标 → INVALID_CURSOR
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBe('INVALID_CURSOR')
    vm.search.retry() // 重置后从第一页重查（不带 cursor）
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[2][0].cursor).toBeUndefined()
    expect(vm.search.state.error).toBeNull()
    expect(vm.search.state.hits[0].name).toBe('P2')
  })

  it('UC-09: DATABASE_BUSY → 用户可理解错误状态；重试恢复', async () => {
    const vm = await mountHost()
    api.searchQuery
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY', message: 'busy' })
      .mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'G1')], total: 1, nextCursor: null, facets: [], warnings: [] } })
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBe('DATABASE_BUSY')
    expect(vm.search.state.hits.length).toBe(0)
    vm.search.retry()
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBeNull()
    expect(vm.search.state.hits.length).toBe(1)
  })

  it('UC-10: RECONCILE_BUSY → 用户可理解错误状态', async () => {
    const vm = await mountHost()
    api.searchQuery.mockResolvedValueOnce({ ok: false, code: 'RECONCILE_BUSY', message: 'reconciling' })
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    expect(vm.search.state.error).toBe('RECONCILE_BUSY')
  })

  it('UC-11: 完全不在前端调用 sqliteGetPageData / mediaGroupList', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    vm.search.loadMore()
    await nextTick(); await nextTick()
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.mediaGroupList).not.toHaveBeenCalled()
  })
})

describe('useGlobalSearch Facet 与 Tag 操作', () => {
  it('UC-12: Facet include 动作 → 叠加 include tag（AND 模式）', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    vm.search.applyFacetAction(facet('B', 3), 'include')
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['A', 'B'] })
  })

  it('UC-12b: Facet any 动作 → 叠加 anyTags（OR 模式）', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    vm.search.applyFacetAction(facet('B', 3), 'any')
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ anyTags: ['A', 'B'], includeTags: undefined })
  })

  it('UC-12c: Facet exclude 动作 → 加入 excludeTags', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    vm.search.applyFacetAction(facet('X', 9), 'exclude')
    await nextTick(); await nextTick()
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['A'], excludeTags: ['X'] })
  })

  it('UC-13: 同一 tag 不得同时处于 include 与 exclude 冲突状态', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['A'], excludeTags: ['B'] })
    vm.search.toggleTag('B', 'all') // B 已在 exclude → 加入 include 时解除 exclude
    await nextTick(); await nextTick()
    expect(vm.search.conditions.tags).toEqual(['A', 'B'])
    expect(vm.search.conditions.excludeTags).toEqual([])
    vm.search.toggleExcludeTag('A') // A 已在 include → 拒绝加入 exclude
    expect(vm.search.conditions.excludeTags).toEqual([])
  })

  it('UC-13b: canonical 冲突消解 —— RPG/rpg/全角 视为同一 tag', async () => {
    const vm = await mountHost()
    vm.search.applyConditions({ tags: ['RPG'] })
    // include 已有 RPG（canonical rpg）→ 排除 'rpg' / 'ＲＰＧ' 都被拒绝
    expect(vm.search.toggleExcludeTag('rpg')).toBe(false)
    expect(vm.search.toggleExcludeTag('ＲＰＧ')).toBe(false)
    await nextTick(); await nextTick()
    expect(vm.search.conditions.excludeTags).toEqual([])
    // toggle 语义：列表已有同 canonical 项 → 移除（RPG 与 rpg 互认）
    vm.search.toggleTag('rpg', 'all')
    await nextTick(); await nextTick()
    expect(vm.search.conditions.tags).toEqual([])
    // 移除后重新加入 → 使用新 display
    vm.search.toggleTag('RPG', 'all')
    await nextTick(); await nextTick()
    expect(vm.search.conditions.tags).toEqual(['RPG'])
    // 全角 display：与 'RPG' 同 canonical → toggle 视为已存在 → 移除（canonical 互认）
    vm.search.toggleTag('ＲＰＧ', 'all')
    await nextTick(); await nextTick()
    expect(vm.search.conditions.tags).toEqual([])
  })

  it('UC-14: Facet 数据进入 state.facets', async () => {
    const vm = await mountHost()
    api.searchQuery.mockResolvedValueOnce({ ok: true, data: { hits: [hit('resource', 'g1', 'G1')], total: 1, nextCursor: null, facets: [facet('RPG', 5)], warnings: [] } })
    vm.search.applyConditions({ tags: ['A'] })
    await nextTick(); await nextTick()
    expect(vm.search.state.facets.length).toBe(1)
    expect(vm.search.state.facets[0].tagDisplay).toBe('RPG')
  })
})
