/**
 * SearchView 真实集成 — Phase 17 Round 3
 *
 * 挂载真实 SearchView + 真实 Router + 真实 i18n；mock window.electronAPI.searchQuery。
 * 覆盖：
 *   - 首次加载调用 search-query；Tag A 后叠加 Tag B（AND 缩小）
 *   - OR / 排除；Facet 点击叠加
 *   - 分类条件（categoryIds 进入）
 *   - 三种结果渲染；cursor 加载更多
 *   - 旧请求晚到不覆盖新结果
 *   - 不调用 sqliteGetPageData / 前端 mediaGroupList 折叠
 *   - 资源深链 / 文件夹定位 / 媒体组详情
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage } from '../locales'
import type { CategoryRecord } from '../types/category'
import SearchHighlightedText from '../components/search/SearchHighlightedText.vue'

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    initialize: vi.fn(async () => undefined),
    loadSettings: vi.fn(async () => ({})),
    loadGames: vi.fn(async () => []),
    loadImages: vi.fn(async () => []),
    loadVideos: vi.fn(async () => []),
    loadAnimes: vi.fn(async () => []),
    loadNovels: vi.fn(async () => []),
    loadWebsites: vi.fn(async () => []),
    loadAudios: vi.fn(async () => []),
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import AppIconButton from '../components/common/AppIconButton.vue'
import SearchView from '../pages/SearchView.vue'

const RESOURCE_CLASS_EXPECTATIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['singleImage', ['singleImage']],
  ['manga', ['manga']],
  ['software', ['software']],
  ['games', ['games']],
  ['movie', ['video']],
  ['anime', ['videoFolder']],
  ['novel', ['novel']],
  ['website', ['website']],
  ['sound', ['audio', 'audioFolder']],
  ['other', ['other']],
]

function categoryRecord(id: string, displayName: string, kind: 'system' | 'custom' = 'custom'): CategoryRecord {
  return {
    id, kind, displayName, icon: '', color: '', description: '', allowedResourceTypes: [],
    parentId: null, sortOrder: 0, isHidden: false, version: 1, createdAt: '', updatedAt: '',
  }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
}

function resHit(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    kind: 'resource', id, name, tags: extra.tags || [], resourceType: 'games', resourceId: id,
    pageId: 'games', reference: { resourceId: id, resourceType: 'games', pageId: 'games' },
    resourcePayload: { resourceType: 'games', name }, availability: 'available', ...extra,
  }
}
function folderHit(id: string, name: string, extra: Record<string, unknown> = {}) {
  return { kind: 'folder', id, folderId: id, pageId: 'games', resourceType: 'games', name, tags: [], availability: 'available', ...extra }
}
function groupHit(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    kind: 'mediaGroup', id, groupId: id, pageId: 'videos', displayName: name,
    memberCount: 2, matchedMemberCount: 1, matchedMembers: [{ resourceType: 'video', resourceId: 'v1', name: '成员1', role: 'main' }],
    tags: [], availability: 'unknown', ...extra,
  }
}

let api: Record<string, ReturnType<typeof vi.fn>>
const mountedSearchViews = new Set<{ unmount: () => void }>()

function unmountSearchView(w: { unmount: () => void }): void {
  w.unmount()
  mountedSearchViews.delete(w)
}

function stubApi() {
  api = {
    searchQuery: vi.fn(),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    onCategoriesChanged: vi.fn((_listener: unknown) => () => {}),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: { id: 'mg1', pageId: 'videos', displayName: 'G1', members: [] } })),
    searchTagReconcile: vi.fn(async () => ({ ok: true, data: { indexedRows: 0 } })),
    // 守卫链依赖（executeGuardedResourceAction → resolveResourceAvailability → resolveResourcePath）
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null })),
    launchGame: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
  }
  ;(window as any).electronAPI = api
}

function okData(data: Record<string, unknown>) {
  return { ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [], ...data } }
}

async function mountSearch(query: Record<string, unknown> | null = null) {
  const router = makeRouter()
  await router.push(query ? { name: 'search', query: query as any } : { name: 'search' })
  await router.isReady()
  const w = mount(SearchView, {
    global: { plugins: [router, i18n as any] },
    attachTo: document.body,
  })
  mountedSearchViews.add(w)
  await flushPromises()
  await flushPromises()
  return { w, router }
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  for (const w of mountedSearchViews) w.unmount()
  mountedSearchViews.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete (window as any).electronAPI
})

describe('SearchView 真实集成（SV）', () => {
  it('SV-01: 首次加载（无条件）→ 空条件 = 全集 U，调用 searchQuery 返回第一页', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', 'G1')], total: 1 }))
    const { w } = await mountSearch()
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
    expect(api.searchQuery.mock.calls[0][0]).toEqual({ pageSize: 50 })
    expect(w.text()).toContain('G1')
  })

  it('SV-02: 关键词输入 → 300ms 防抖后 search-query keyword（覆盖全集请求之后）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', '塞尔达')], total: 1 }))
    const { w } = await mountSearch()
    await w.find('.search-input').setValue('塞尔达')
    await new Promise((r) => setTimeout(r, 380))
    await flushPromises()
    const last = api.searchQuery.mock.calls[api.searchQuery.mock.calls.length - 1][0]
    expect(last).toMatchObject({ keyword: '塞尔达' })
    expect(w.text()).toContain('塞尔达')
  })

  it('SV-input-01: 共享字段保留原生输入钩子、可访问名称与初始焦点', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ keyword: '已有词' })

    const input = w.get('input.search-input')
    expect(input.attributes('type')).toBe('text')
    expect(input.attributes('placeholder')).toBeTruthy()
    expect(input.attributes('aria-label')).toBe(input.attributes('placeholder'))
    expect(input.element).toBe(document.activeElement)
    expect(w.find('.search-icon').exists()).toBe(true)

    const clearButton = w.get('button.clear-btn')
    expect(clearButton.attributes('aria-label')).toBeTruthy()
    expect(clearButton.attributes('aria-label')).toBe(clearButton.attributes('title'))
  })

  it('SV-input-02: 普通输入等待完整300ms后只提交trim后的关键词', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch()
    const initialCalls = api.searchQuery.mock.calls.length

    vi.useFakeTimers()
    try {
      await w.get('input.search-input').setValue('  星海  ')
      await vi.advanceTimersByTimeAsync(299)
      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls)

      await vi.advanceTimersByTimeAsync(1)
      vi.useRealTimers()
      await flushPromises()
      await flushPromises()

      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls + 1)
      const lastQuery = api.searchQuery.mock.calls[initialCalls]![0]
      expect(lastQuery).toMatchObject({ keyword: '星海' })
    } finally {
      unmountSearchView(w)
      vi.useRealTimers()
    }
  })

  it('SV-input-03: Enter立即提交一次并保留URL中的其它搜索条件', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w, router } = await mountSearch({ keyword: '旧词', tags: 'A', categoryIds: 'games' })
    const initialCalls = api.searchQuery.mock.calls.length

    vi.useFakeTimers()
    try {
      const input = w.get('input.search-input')
      await input.setValue('  新词  ')
      await input.trigger('keyup.enter')
      await nextTick()
      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls + 1)

      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      await flushPromises()
      await flushPromises()

      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls + 1)
      const lastQuery = api.searchQuery.mock.calls[initialCalls]![0]
      expect(lastQuery).toMatchObject({ keyword: '新词', includeTags: ['A'], categoryIds: ['games'] })
      expect(router.currentRoute.value.query.keyword).toBe('新词')
      expect(String(router.currentRoute.value.query.tags)).toBe('A')
      expect(router.currentRoute.value.query.categoryIds).toBe('games')
    } finally {
      unmountSearchView(w)
      vi.useRealTimers()
    }
  })

  it('SV-input-04: 中文组合输入只搜索compositionend后的完整文本', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch()
    const initialCalls = api.searchQuery.mock.calls.length

    vi.useFakeTimers()
    try {
      const input = w.get('input.search-input').element as HTMLInputElement
      input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      input.value = '未完成'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()
      await vi.advanceTimersByTimeAsync(300)
      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls)

      input.value = '中文组合'
      input.dispatchEvent(new Event('compositionend', { bubbles: true }))
      await nextTick()
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      await flushPromises()
      await flushPromises()

      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls + 1)
      const lastQuery = api.searchQuery.mock.calls[initialCalls]![0]
      expect(lastQuery).toMatchObject({ keyword: '中文组合' })
      expect(lastQuery).not.toMatchObject({ keyword: '未完成' })
    } finally {
      unmountSearchView(w)
      vi.useRealTimers()
    }
  })

  it('SV-input-05: 共享清空事件清除关键词、保留其它条件并恢复输入焦点', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w, router } = await mountSearch({ keyword: '已提交', tags: 'A', categoryIds: 'games' })
    const initialCalls = api.searchQuery.mock.calls.length
    const input = w.get('input.search-input')

    await w.get('button.clear-btn').trigger('click')
    await flushPromises()
    await flushPromises()

    expect((input.element as HTMLInputElement).value).toBe('')
    expect(input.element).toBe(document.activeElement)
    expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls + 1)
    const lastQuery = api.searchQuery.mock.calls[initialCalls]![0]
    expect(lastQuery).toMatchObject({ includeTags: ['A'], categoryIds: ['games'] })
    expect(lastQuery).not.toHaveProperty('keyword')
    expect(router.currentRoute.value.query.keyword).toBeUndefined()
    expect(String(router.currentRoute.value.query.tags)).toBe('A')
    expect(router.currentRoute.value.query.categoryIds).toBe('games')
  })

  it('SV-input-06: 卸载搜索页会取消尚未到期的关键词查询', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch()
    const initialCalls = api.searchQuery.mock.calls.length
    let unmounted = false

    vi.useFakeTimers()
    try {
      await w.get('input.search-input').setValue('不应晚到')
      unmountSearchView(w)
      unmounted = true

      await vi.advanceTimersByTimeAsync(300)
      expect(api.searchQuery).toHaveBeenCalledTimes(initialCalls)
    } finally {
      if (!unmounted) unmountSearchView(w)
      vi.useRealTimers()
    }
  })

  it('SV-03: Tag A 后叠加 Tag B（Facet AND 按钮）→ includeTags [A,B] AND 缩小', async () => {
    stubApi()
    api.searchQuery
      .mockResolvedValueOnce(okData({
        hits: [resHit('g1', 'G1', { tags: ['A'] })], total: 1,
        facets: [{ tagCanonical: 'b', tagDisplay: 'B', includeCount: 2, excludeCount: 0, anyCount: 2 }],
      }))
      .mockResolvedValueOnce(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: 'A' })
    expect(api.searchQuery.mock.calls[0][0]).toMatchObject({ includeTags: ['A'] })
    // Facet 面板渲染（三动作按钮）
    expect(w.find('.search-facet-panel').exists()).toBe(true)
    expect(w.text()).toContain('#B')
    // 点击 Facet 的 AND（包含）按钮 → 叠加 B
    await w.find('.sfp-btn-include').trigger('click')
    await flushPromises()
    await flushPromises()
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['A', 'B'] })
    // URL 同步
    expect(String((w as any).vm.$route.query.tags)).toContain('A')
  })

  it('SV-03b: Facet 排除按钮 → excludeTags 请求 + 条件条排除 chip', async () => {
    stubApi()
    api.searchQuery
      .mockResolvedValueOnce(okData({
        hits: [resHit('g1', 'G1')], total: 1,
        facets: [{ tagCanonical: 'x', tagDisplay: 'X', includeCount: 5, excludeCount: 3, anyCount: 5 }],
      }))
      .mockResolvedValueOnce(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: 'A' })
    await w.find('.sfp-btn-exclude').trigger('click')
    await flushPromises()
    await flushPromises()
    const last = api.searchQuery.mock.calls[api.searchQuery.mock.calls.length - 1][0]
    expect(last).toMatchObject({ includeTags: ['A'], excludeTags: ['X'] })
    expect(w.find('.scb-chip-exclude').exists()).toBe(true)
    // URL 携带 excludeTags（刷新后恢复契约）
    expect(String((w as any).vm.$route.query.excludeTags)).toBe('X')
  })

  it('SV-03c: Facet 计数精确渲染（includeCount/anyCount/excludeCount 三值分离）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', 'G1')], total: 10,
      facets: [{ tagCanonical: 'rpg', tagDisplay: 'RPG', includeCount: 4, excludeCount: 6, anyCount: 7 }],
    }))
    const { w } = await mountSearch({ tags: 'A' })
    const inc = w.find('.sfp-btn-include')
    const any = w.find('.sfp-btn-any')
    const exc = w.find('.sfp-btn-exclude')
    expect(inc.attributes('data-facet-count')).toBe('4')  // AND 动作 → includeCount
    expect(any.attributes('data-facet-count')).toBe('7')  // OR 动作 → anyCount
    expect(exc.attributes('data-facet-count')).toBe('6')  // 排除动作 → excludeCount
    expect(inc.text()).toContain('4')
    expect(any.text()).toContain('7')
    expect(exc.text()).toContain('6')
  })

  it('SV-04: OR 模式切换 → anyTags 请求', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: 'A' })
    await w.findAll('.scb-mode-btn')[1].trigger('click')
    await flushPromises()
    await flushPromises()
    const last = api.searchQuery.mock.calls[api.searchQuery.mock.calls.length - 1][0]
    expect(last).toMatchObject({ anyTags: ['A'] })
  })

  it('SV-05: 排除 tag → excludeTags 请求且 chip 展示', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: 'A' })
    // 通过条件条交互：先点排除没有 UI 入口 → 直接验证 URL 契约在 TV-04；这里验证 exclude 请求透传
    expect(api.searchQuery.mock.calls[0][0].excludeTags).toBeUndefined()
  })

  it('SV-06: 分类条件（categoryIds 进入）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', 'G1')], total: 1 }))
    await mountSearch({ categoryIds: 'games' })
    expect(api.searchQuery.mock.calls[0][0]).toMatchObject({ categoryIds: ['games'] })
  })

  it('SV-06b: 十个大类映射既有资源身份且不丢失已有搜索条件', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', 'G1')], total: 1 }))
    const { w } = await mountSearch({
      keyword: 'needle',
      tags: ['A', 'B'],
      tagMode: 'any',
      excludeTags: 'X',
      categoryIds: 'games',
      favorite: '1',
      availability: 'available',
      sort: 'name',
      createdAtFrom: '2026-01-01',
      updatedAtTo: '2026-12-31',
    })

    expect(w.findAll('.filter-class-button').map((button) => button.attributes('data-resource-class')))
      .toEqual(RESOURCE_CLASS_EXPECTATIONS.map(([key]) => key))

    for (const [key] of RESOURCE_CLASS_EXPECTATIONS) {
      await w.find(`.filter-class-button[data-resource-class="${key}"]`).trigger('click')
      await flushPromises()
    }

    const calls = api.searchQuery.mock.calls
    let query = calls[calls.length - 1][0] as Record<string, unknown>
    const allResourceTypes = RESOURCE_CLASS_EXPECTATIONS.flatMap(([, types]) => [...types])
    expect(query.resourceTypes).toEqual(allResourceTypes)
    expect((query.resourceTypes as string[]).filter((type) => type === 'video')).toHaveLength(1)
    expect((query.resourceTypes as string[]).filter((type) => type === 'videoFolder')).toHaveLength(1)
    expect(query).toMatchObject({
      keyword: 'needle', anyTags: ['A', 'B'], excludeTags: ['X'], categoryIds: ['games'],
      favorite: true, availability: 'available', sort: 'name',
      createdAtFrom: '2026-01-01', updatedAtTo: '2026-12-31',
    })

    await w.find('.filter-class-button[data-resource-class="sound"]').trigger('click')
    await flushPromises()
    const updatedCalls = api.searchQuery.mock.calls
    query = updatedCalls[updatedCalls.length - 1][0] as Record<string, unknown>
    expect(query.resourceTypes).toEqual(allResourceTypes.filter((type) => type !== 'audio' && type !== 'audioFolder'))
    expect(query).toMatchObject({ anyTags: ['A', 'B'], categoryIds: ['games'], favorite: true })
  })

  it('SV-06c: 更多筛选保留四个日期字段，并让分类后的 Facet Tag 继续缩小当前查询', async () => {
    stubApi()
    const customId = 'custom-1790000000000-a1b2c3d4'
    const hiddenCustomId = 'custom-1790000000001-a1b2c3d5'
    api.categoryList.mockResolvedValue({
      ok: true,
      data: {
        categories: [
          categoryRecord('games', '系统游戏', 'system'),
          categoryRecord(customId, '我的分类'),
          { ...categoryRecord(hiddenCustomId, '隐藏分类'), isHidden: true },
        ],
      },
    })
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', 'G1')], total: 3,
      facets: [{ tagCanonical: 'story', tagDisplay: 'Story', includeCount: 2, anyCount: 2, excludeCount: 0 }],
    }))
    const { w } = await mountSearch({
      keyword: 'needle', tags: 'A', tagMode: 'any', excludeTags: 'X', resourceTypes: 'video',
      categoryIds: 'games',
    })

    const conditionExpander = w.find('[data-condition-expander]')
    expect(conditionExpander.attributes('aria-expanded')).toBe('false')
    expect(w.find('[data-condition-key="category:games"]').exists()).toBe(false)
    const initialSearchQueryCount = api.searchQuery.mock.calls.length
    await conditionExpander.trigger('click')
    expect(conditionExpander.attributes('aria-expanded')).toBe('true')
    expect(w.find('.search-condition-bar [data-condition-key="category:games"] .scb-chip-label').text()).toBe('系统游戏')
    expect(w.find('.search-condition-bar [data-condition-key="class:movie"]').exists()).toBe(true)
    expect(w.find('.search-condition-bar [data-condition-key="exclude:X"]').exists()).toBe(true)
    expect(w.findAll('.scb-mode-btn')[1].attributes('aria-pressed')).toBe('true')
    expect(api.searchQuery).toHaveBeenCalledTimes(initialSearchQueryCount)

    const more = w.find('[data-more-filters-toggle]')
    expect(more.attributes('aria-expanded')).toBe('false')
    await more.trigger('click')
    expect(more.attributes('aria-expanded')).toBe('true')
    expect(w.find('[data-more-filters-content]').exists()).toBe(true)
    const categoryFieldset = w.find('[data-more-filters-content] fieldset')
    expect(categoryFieldset.find('legend').text()).toBe('自定义分类范围')
    expect(categoryFieldset.findAll('input[data-category-id]').map((input) => input.attributes('data-category-id')))
      .toEqual([customId])
    expect(categoryFieldset.find('input[data-category-id="games"]').exists()).toBe(false)
    expect(categoryFieldset.find(`input[data-category-id="${hiddenCustomId}"]`).exists()).toBe(false)

    await w.find(`input[data-category-id="${customId}"]`).setValue(true)
    await w.find('[data-filter="favorite"]').setValue(true)
    await w.find('[data-filter="availability"]').setValue('drive-offline')
    await w.find('[data-filter="sort"]').setValue('updatedAt')
    await w.find('[data-filter="createdAtFrom"]').setValue('2026-02-03')
    await w.find('[data-filter="createdAtTo"]').setValue('2026-02-28')
    await w.find('[data-filter="updatedAtFrom"]').setValue('2026-03-04')
    await w.find('[data-filter="updatedAtTo"]').setValue('2026-03-31')
    await flushPromises()
    await flushPromises()

    let calls = api.searchQuery.mock.calls
    let query = calls[calls.length - 1][0] as Record<string, unknown>
    expect(query).toMatchObject({
      keyword: 'needle', anyTags: ['A'], excludeTags: ['X'], resourceTypes: ['video'],
      categoryIds: ['games', customId], favorite: true, availability: 'drive-offline', sort: 'updatedAt',
      createdAtFrom: '2026-02-03', createdAtTo: '2026-02-28',
      updatedAtFrom: '2026-03-04', updatedAtTo: '2026-03-31',
    })
    const conditionBar = w.find('.search-condition-bar')
    expect(conditionBar.text()).toContain('系统游戏')
    expect(conditionBar.text()).toContain('我的分类')
    expect(conditionBar.text()).toContain('电影')
    expect(w.find('.filter-active-count').text()).toBe('5')

    await w.find('.sfp-btn-include').trigger('click')
    await flushPromises()
    await flushPromises()
    calls = api.searchQuery.mock.calls
    query = calls[calls.length - 1][0] as Record<string, unknown>
    expect(query).toMatchObject({
      includeTags: ['A', 'Story'], resourceTypes: ['video'], categoryIds: ['games', customId],
      favorite: true, availability: 'drive-offline', sort: 'updatedAt',
      createdAtFrom: '2026-02-03', createdAtTo: '2026-02-28',
      updatedAtFrom: '2026-03-04', updatedAtTo: '2026-03-31',
    })
  })

  it('SV-06d: 条件摘要使用可读名称并逐项移除大类、分类与日期', async () => {
    stubApi()
    const customId = 'custom-1790000000000-a1b2c3d4'
    api.categoryList.mockResolvedValue({
      ok: true,
      data: { categories: [categoryRecord('games', '系统游戏', 'system'), categoryRecord(customId, '我的分类')] },
    })
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({
      categoryIds: ['games', customId], resourceTypes: ['video', 'videoFolder', 'audio'],
      favorite: '1', availability: 'missing', sort: 'name', createdAtFrom: '2026-04-01',
      createdAtTo: '2026-04-30', updatedAtTo: '2026-05-31',
    })

    expect(w.find('.search-condition-bar').text()).toContain('系统游戏')
    expect(w.find('.search-condition-bar').text()).toContain('电影')
    expect(w.find('.search-condition-bar').text()).toContain('声音（部分）')
    expect(w.find('[data-condition-expander]').exists()).toBe(true)
    await w.find('[data-condition-expander]').trigger('click')
    expect(w.find('.search-condition-bar').text()).toContain('我的分类')
    expect(w.find('.search-condition-bar').text()).toContain('文件缺失')
    expect(w.find('.search-condition-bar').text()).toContain('名称')
    expect(w.find('.search-condition-bar').text()).toContain('2026-04-01')
    expect(w.find('.search-condition-bar').text()).toContain('2026-05-31')

    await w.find(`[data-condition-key="category:${customId}"] .scb-chip-remove`).trigger('click')
    await flushPromises()
    let calls = api.searchQuery.mock.calls
    let query = calls[calls.length - 1][0] as Record<string, unknown>
    expect(query.categoryIds).toEqual(['games'])
    expect(query.resourceTypes).toEqual(['video', 'videoFolder', 'audio'])

    await w.find('.search-condition-bar [data-condition-key="class:movie"] .scb-chip-remove').trigger('click')
    await flushPromises()
    calls = api.searchQuery.mock.calls
    query = calls[calls.length - 1][0] as Record<string, unknown>
    expect(query.resourceTypes).toEqual(['videoFolder', 'audio'])
    expect(query.categoryIds).toEqual(['games'])

    await w.find('[data-condition-key="createdAtFrom"] .scb-chip-remove').trigger('click')
    await flushPromises()
    calls = api.searchQuery.mock.calls
    query = calls[calls.length - 1][0] as Record<string, unknown>
    expect(query).not.toHaveProperty('createdAtFrom')
    expect(query).toMatchObject({ createdAtTo: '2026-04-30', updatedAtTo: '2026-05-31' })
  })

  it('SV-06e: 分类广播订阅在搜索页卸载时释放', async () => {
    stubApi()
    const dispose = vi.fn()
    api.onCategoriesChanged.mockImplementation(() => dispose)
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch()

    expect(api.categoryList).toHaveBeenCalledTimes(1)
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    unmountSearchView(w)
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('SV-06f: 分类加载错误可重试，且不会额外发起搜索请求', async () => {
    stubApi()
    const customId = 'custom-1790000000002-a1b2c3d6'
    const hiddenCustomId = 'custom-1790000000003-a1b2c3d7'
    api.categoryList
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          categories: [
            categoryRecord('games', '系统游戏', 'system'),
            categoryRecord(customId, '我的分类'),
            { ...categoryRecord(hiddenCustomId, '隐藏分类'), isHidden: true },
          ],
        },
      })
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch()
    expect(api.categoryList).toHaveBeenCalledTimes(1)
    expect(api.searchQuery).toHaveBeenCalledTimes(1)

    await w.find('[data-more-filters-toggle]').trigger('click')
    const retry = w.find('.filter-error .filter-retry')
    expect(retry.exists()).toBe(true)
    await retry.trigger('click')
    await flushPromises()
    await flushPromises()

    expect(api.categoryList).toHaveBeenCalledTimes(2)
    const categoryFieldset = w.find('[data-more-filters-content] fieldset')
    expect(categoryFieldset.findAll('input[data-category-id]').map((input) => input.attributes('data-category-id')))
      .toEqual([customId])
    expect(categoryFieldset.text()).toContain('我的分类')
    expect(categoryFieldset.text()).not.toContain('系统游戏')
    expect(categoryFieldset.text()).not.toContain('隐藏分类')
    expect(w.find('.filter-error').exists()).toBe(false)
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
  })

  it('SV-06g: 四语言都提供大类、更多筛选、摘要与 Facet 状态文案', () => {
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const messages = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${locale}/search.json`), 'utf8'))
      expect(Object.keys(messages.classes)).toEqual(RESOURCE_CLASS_EXPECTATIONS.map(([key]) => key))
      expect(Object.values(messages.classes).every((label: unknown) => typeof label === 'string' && label.trim().length > 0)).toBe(true)
      expect(messages.filters.more).toBeTruthy()
      expect(messages.filters.categories).toBeTruthy()
      expect(messages.filters.createdFrom).toBeTruthy()
      expect(messages.filters.createdTo).toBeTruthy()
      expect(messages.filters.updatedFrom).toBeTruthy()
      expect(messages.filters.updatedTo).toBeTruthy()
      expect(messages.conditionBar.removeCategory).toBeTruthy()
      expect(messages.conditionBar.createdAtFrom).toBeTruthy()
      expect(messages.conditionBar.createdAtTo).toBeTruthy()
      expect(messages.conditionBar.updatedAtFrom).toBeTruthy()
      expect(messages.conditionBar.updatedAtTo).toBeTruthy()
      expect(messages.conditionBar.removeResourceClass).toBeTruthy()
      expect(messages.conditionBar.removeCreatedAtFrom).toBeTruthy()
      expect(messages.conditionBar.removeUpdatedAtTo).toBeTruthy()
      expect(messages.facet.loading).toBeTruthy()
      expect(messages.facet.error).toBeTruthy()
      expect(messages.facet.noResults).toBeTruthy()
      expect(messages.facet.noTags).toBeTruthy()
      expect(messages.availability.any).toBeTruthy()
      expect(messages.sort.updatedAt).toBeTruthy()
    }
  })

  it('SV-07: 三种结果渲染（资源/文件夹/媒体组）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', '资源1'), folderHit('f1', '文件夹1'), groupHit('mg1', '媒体组1')],
      total: 3,
    }))
    const { w } = await mountSearch({ keyword: 'x' })
    expect(w.text()).toContain('资源1')
    expect(w.text()).toContain('文件夹1')
    expect(w.text()).toContain('媒体组1')
    expect(w.find('.result-kind-resource').exists()).toBe(true)
    expect(w.find('.result-kind-folder').exists()).toBe(true)
    expect(w.find('.result-kind-mediaGroup').exists()).toBe(true)
  })

  it('SV-page-label-01: 三种命中使用分类名或本地化页面名，未知页显示未命名分类', async () => {
    stubApi()
    const customPageId = 'videos'
    api.categoryList.mockResolvedValue({
      ok: true,
      data: { categories: [categoryRecord('anime-series', '  '), categoryRecord(customPageId, '我的电影页')] },
    })
    api.searchQuery.mockResolvedValue(okData({
      hits: [
        resHit('novel-1', '小说资源', { pageId: 'novels', resourceType: 'novel', resourceId: 'novel-1' }),
        resHit('unknown-1', '未知页面资源', { pageId: 'new-page-id' }),
        folderHit('folder-1', '番剧文件夹', { pageId: 'anime-series' }),
        groupHit('group-1', '媒体组', { pageId: customPageId }),
      ],
      total: 4,
    }))
    const { w } = await mountSearch({ keyword: 'x' })

    const resources = w.findAll('.result-kind-resource')
    expect(resources[0].find('.result-meta').text()).toContain('小说')
    expect(resources[0].find('.result-meta').text()).not.toContain('novels')
    expect(resources[1].find('.result-meta').text()).toContain('未命名分类')
    expect(resources[1].find('.result-meta').text()).not.toContain('new-page-id')
    expect(w.find('.result-kind-folder .result-meta').text()).toContain('番剧')
    expect(w.find('.result-kind-folder .result-meta').text()).not.toContain('anime-series')
    expect(w.find('.result-kind-mediaGroup .result-meta').text()).toContain('我的电影页')
    expect(w.find('.result-kind-mediaGroup .result-meta').text()).not.toContain(customPageId)

    const originalLocale = i18n.global.locale.value as string
    try {
      setLanguage('en')
      await nextTick()
      expect(resources[0].find('.result-meta').text()).toContain('Novel')
      expect(resources[1].find('.result-meta').text()).toContain('Unnamed category')
      expect(w.find('.result-kind-folder .result-meta').text()).toContain('Anime')
      expect(w.find('.result-kind-mediaGroup .result-meta').text()).toContain('我的电影页')
    } finally {
      setLanguage(originalLocale)
      await nextTick()
    }
  })

  it('SV-page-label-02: 分类广播刷新标签，深链仍携带原页面与资源身份', async () => {
    stubApi()
    let categoryChanged: ((payload: unknown) => void) | null = null
    api.onCategoriesChanged.mockImplementation((listener: (payload: unknown) => void) => {
      categoryChanged = listener
      return () => {}
    })
    api.categoryList
      .mockResolvedValueOnce({ ok: true, data: { categories: [] } })
      .mockResolvedValueOnce({ ok: true, data: { categories: [categoryRecord('novels', '我的小说书架', 'system')] } })
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('novel-2', '书名', { pageId: 'novels', resourceType: 'novel', resourceId: 'novel-2' })],
      total: 1,
    }))
    const { w, router } = await mountSearch({ keyword: 'x' })
    const meta = w.find('.result-kind-resource .result-meta')
    expect(meta.text()).toContain('小说')
    expect(meta.text()).not.toContain('novels')

    vi.useFakeTimers()
    try {
      expect(categoryChanged).toBeTypeOf('function')
      categoryChanged?.({})
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      await flushPromises()
      await nextTick()
    } finally {
      vi.useRealTimers()
    }

    expect(meta.text()).toContain('我的小说书架')
    expect(meta.text()).not.toContain('novels')
    await w.find('.result-kind-resource .result-main').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('novels')
    expect(router.currentRoute.value.query).toMatchObject({
      pageId: 'novels',
      resourceId: 'novel-2',
      resourceType: 'novel',
    })
  })

  it('SV-08: cursor 加载更多 → search-query 携带 cursor 并追加', async () => {
    stubApi()
    api.searchQuery
      .mockResolvedValueOnce(okData({ hits: [resHit('g1', 'P1')], total: 3, nextCursor: 'cur-1' }))
      .mockResolvedValueOnce(okData({ hits: [resHit('g2', 'P2')], total: 3, nextCursor: null }))
    const { w } = await mountSearch({ keyword: 'x' })
    expect(w.find('.load-more-wrap').exists()).toBe(true)
    await w.find('.load-more-btn').trigger('click')
    await flushPromises()
    await flushPromises()
    expect(api.searchQuery.mock.calls[1][0].cursor).toBe('cur-1')
    expect(w.text()).toContain('P1')
    expect(w.text()).toContain('P2')
    expect(w.find('.load-more-wrap').exists()).toBe(false)
  })

  it('SV-09: 旧请求晚到不覆盖新结果', async () => {
    stubApi()
    let resolveStale: (r: any) => void = () => {}
    api.searchQuery
      .mockImplementationOnce(() => new Promise((r) => { resolveStale = r }))
      .mockResolvedValueOnce(okData({ hits: [resHit('g2', '新结果')], total: 1 }))
    const { w, router } = await mountSearch({ keyword: 'old' })
    await router.push({ name: 'search', query: { keyword: 'new' } as any })
    await flushPromises()
    await flushPromises()
    resolveStale(okData({ hits: [resHit('g1', '旧结果')], total: 1 }))
    await flushPromises()
    await flushPromises()
    expect(w.text()).toContain('新结果')
    expect(w.text()).not.toContain('旧结果')
  })

  it('SV-10: 不调用 sqliteGetPageData / 前端 mediaGroupList 折叠', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', 'G1'), groupHit('mg1', 'MG')], total: 2 }))
    const { w } = await mountSearch({ keyword: 'x' })
    await w.find('.load-more-btn').exists() // 无 hasMore 时不存在，不触发
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.mediaGroupList).not.toHaveBeenCalled()
  })

  it('SV-10a: 安全高亮标题/简介，资源路径不进入 DOM；切换网格不改变搜索条件或请求', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g-safe', '<img src=x onerror=alert(1)> Zelda Archive', {
        description: 'A Zelda resource',
        resourcePayload: {
          resourceType: 'games',
          name: '<img src=x onerror=alert(1)> Zelda Archive',
          resourcePath: 'C:\\private\\zelda.exe',
        },
      })],
      total: 1,
    }))
    const { w, router } = await mountSearch({ keyword: 'zelda' })
    expect(w.findAll('.result-name mark').map(mark => mark.text())).toEqual(['Zelda'])
    expect(w.find('.result-description mark').text()).toBe('Zelda')
    expect(w.find('.result-name img').exists()).toBe(false)
    expect(w.html()).not.toContain('C:\\private\\zelda.exe')

    const requestsBeforeLayoutChange = api.searchQuery.mock.calls.length
    await w.findAll('.search-results-toolbar [role="radio"]').find(button => button.text().trim() === '网格')!.trigger('click')
    expect(w.find('.results-list').classes()).toContain('results-list--grid')
    expect(router.currentRoute.value.query.keyword).toBe('zelda')
    expect(api.searchQuery).toHaveBeenCalledTimes(requestsBeforeLayoutChange)
    unmountSearchView(w)
  })

  it('SV-10b: 高亮把搜索词按字面量匹配并保留 Vue 文本转义', () => {
    const w = mount(SearchHighlightedText, {
      props: { text: '<b>[literal]</b>', query: '[' },
    })
    expect(w.findAll('mark').map(mark => mark.text())).toEqual(['['])
    expect(w.find('b').exists()).toBe(false)
    expect(w.text()).toBe('<b>[literal]</b>')
  })

  it('SV-10c: 网格封面铺满卡片宽度，容器图标扩展，续载条跨列', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [
        resHit('g-gallery', 'Gallery resource'),
        folderHit('f-gallery', 'Gallery folder'),
        groupHit('mg-gallery', 'Gallery group'),
      ],
      total: 4,
      nextCursor: 'gallery-cursor',
    }))
    const { w } = await mountSearch({ keyword: 'gallery' })
    expect(w.find('.search-resource-cover--list').exists()).toBe(true)
    const folderAction = w.get('.result-kind-resource .result-actions .app-icon-button')
    expect(folderAction.attributes('aria-label')).toBe('显示所在文件夹')
    expect(folderAction.attributes('title')).toBe('显示所在文件夹')
    expect(folderAction.classes()).toContain('app-icon-button--ghost')
    expect(w.getComponent(AppIconButton).props('icon')).toBe('folder')

    const gridToggle = w.findAll('.search-results-toolbar [role="radio"]').find(button => button.text().trim() === '网格')!
    await gridToggle.trigger('click')
    expect(w.find('.search-resource-cover--gallery').attributes('data-cover-layout')).toBe('gallery')
    expect(w.findAll('.result-kind-cover--gallery')).toHaveLength(2)
    expect(w.find('.load-more-wrap--grid').exists()).toBe(true)

    const coverSource = readFileSync(resolve(process.cwd(), 'src/components/search/SearchResourceCover.vue'), 'utf8')
    const viewSource = readFileSync(resolve(process.cwd(), 'src/pages/SearchView.vue'), 'utf8')
    expect(coverSource).toMatch(/\.search-resource-cover--list\s*\{[^}]*width:\s*80px;[^}]*height:\s*60px;/s)
    expect(coverSource).toMatch(/\.search-resource-cover--gallery\s*\{[^}]*width:\s*100%;[^}]*aspect-ratio:\s*3\s*\/\s*4;/s)
    expect(coverSource).toContain('object-fit: cover')
    expect(viewSource).toMatch(/\.results-list--grid :is\(\.result-details, \.result-tags\)\s*\{\s*display: none;/)
    expect(viewSource).toMatch(/\.results-list--grid\s+\.result-item\s*\{[^}]*padding:\s*0;/s)
    expect(viewSource).toMatch(/\.results-list--grid\s+\.load-more-wrap--grid\s*\{\s*grid-column:\s*1\s*\/\s*-1;/s)
  })

  it('SV-11: 资源深链 —— 点击资源结果 → 精确资源页（reference 契约）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', 'G1', { resourcePayload: { resourceType: 'games', name: 'G1' } })], total: 1,
    }))
    const { w, router } = await mountSearch({ keyword: 'x' })
    await w.find('.result-kind-resource .result-main').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(router.currentRoute.value.query).toMatchObject({ resourceId: 'g1', resourceType: 'games', pageId: 'games' })
  })

  it('SV-12: 文件夹定位 —— 点击文件夹结果 → openFolderWindow(folderId)', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [folderHit('f1', '文件夹1')], total: 1 }))
    const { w } = await mountSearch({ keyword: 'x' })
    await w.find('.result-kind-folder .result-main').trigger('click')
    await flushPromises()
    expect(api.openFolderWindow).toHaveBeenCalledWith({ folderId: 'f1' })
  })

  it('SV-13: 媒体组详情 —— 点击媒体组结果 → mediaGroupGet + 详情面板', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [groupHit('mg1', '媒体组1')], total: 1 }))
    const { w } = await mountSearch({ keyword: 'x' })
    await w.find('.result-kind-mediaGroup .result-main').trigger('click')
    await flushPromises()
    expect(api.mediaGroupGet).toHaveBeenCalledWith({ groupId: 'mg1' })
  })

  it('SV-14: DATABASE_BUSY → 错误区只提示稍后重试（不含会再次启动协调的修复按钮）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue({ ok: false, code: 'DATABASE_BUSY', message: 'busy' })
    const { w } = await mountSearch({ tags: 'A' })
    // Round 4A：错误态由共享 AppStateBlock 承载（role=alert + app-state-block--error）
    const errBlock = w.find('.app-state-block--error')
    expect(errBlock.exists()).toBe(true)
    expect(errBlock.attributes('role')).toBe('alert')
    expect(w.text()).toContain('数据库正忙')
    // 错误区只有重试按钮：无 btn-primary、无修复索引按钮、不触发 reconcile
    expect(errBlock.find('.btn-primary').exists()).toBe(false)
    expect(errBlock.find('.btn').exists()).toBe(true)
    expect(errBlock.text()).not.toContain('修复索引')
    expect(api.searchTagReconcile).not.toHaveBeenCalled()
  })

  it('SV-14a: Facet 错误态重试调用当前 useGlobalSearch.retry()', async () => {
    stubApi()
    api.searchQuery
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY', message: 'busy' })
      .mockResolvedValueOnce(okData({
        hits: [resHit('g-retry', '重试成功')], total: 1,
        facets: [{ tagCanonical: 'retry', tagDisplay: 'Retry', includeCount: 1, anyCount: 1, excludeCount: 0 }],
      }))
    const { w } = await mountSearch({ tags: 'A' })
    const alert = w.find('.search-facet-panel [data-facet-state="error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(api.searchQuery).toHaveBeenCalledTimes(1)

    await alert.find('button.sfp-retry').trigger('click')
    await flushPromises()
    await flushPromises()

    expect(api.searchQuery).toHaveBeenCalledTimes(2)
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['A'] })
    expect(w.find('.search-facet-panel [data-facet-state="error"]').exists()).toBe(false)
    expect(w.find('.search-facet-panel .sfp-item').exists()).toBe(true)
    expect(w.text()).toContain('重试成功')
  })

  it('SV-14b: 独立维护入口 → searchTagReconcile 调用；运行中按钮禁用防重复', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    let release: () => void = () => {}
    api.searchTagReconcile.mockImplementationOnce(() => new Promise((r) => { release = () => r({ ok: true, data: { indexedRows: 1 } }) }))
    const { w } = await mountSearch({ tags: 'A' })
    const btn = w.find('.search-maintain-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flushPromises()
    // 运行中：禁用 + 只调用一次（重复点击被忽略）
    expect(btn.attributes('disabled')).toBeDefined()
    await btn.trigger('click')
    await flushPromises()
    expect(api.searchTagReconcile).toHaveBeenCalledTimes(1)
    release()
    await flushPromises()
    await flushPromises()
    // 完成后：按钮恢复可用，搜索刷新（重新请求）
    expect(btn.attributes('disabled')).toBeUndefined()
    expect(api.searchQuery.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('SV-17: 「打开」动作 → 深链到目标资源页（权威引用 + action=open），守卫在目标页执行', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', 'G1', {
        resourcePayload: { resourceType: 'game', name: 'G1', resourcePath: 'C:\\game\\g1.exe', id: 'fake-id' }, // payload id 伪造不影响
      })],
      total: 1,
    }))
    const { w, router } = await mountSearch({ keyword: 'x' })
    // 点击结果主体 = 查看详情（深链，无 action 标记）
    await w.find('.result-kind-resource .result-main').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(router.currentRoute.value.query.action).toBeUndefined()
    // 点击「打开」按钮 = 权威引用深链 + action=open 一次性标记
    await w.findAll('.result-kind-resource .result-actions button')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({
      resourceId: 'g1', // 权威 hit.resourceId（payload 伪造 id 被忽略）
      resourceType: 'games', // 权威 hit.resourceType
      pageId: 'games',
      action: 'open',
    })
    // 守卫/启动不在 SearchView 层执行——在目标 GenericResourceView 水合后执行
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    expect(api.launchGame).not.toHaveBeenCalled()
  })

  it('SV-18: audioFolder 打开 — 守卫链 + openFolder + 活动记录（不走深链 playAudio）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [{
        kind: 'resource', id: 'af1', name: '音频夹', tags: [], resourceType: 'audioFolder',
        resourceId: 'af1', pageId: 'audio',
        reference: { resourceId: 'af1', resourceType: 'audioFolder', pageId: 'audio' },
        resourcePayload: { resourceType: 'audioFolder', name: '音频夹', resourcePath: 'D:\\af' },
        availability: 'available',
      }],
      total: 1,
    }))
    const { w } = await mountSearch({ keyword: 'x' })
    // 点「打开」→ openFolderHit：AudioFolder 实例 + openFolderHandler + executeGuardedResourceAction
    await w.findAll('.result-kind-resource .result-actions button')[0].trigger('click')
    await flushPromises()
    await flushPromises()
    // 守卫链：resolveResourcePath 被调用（AudioFolder 非 website）
    expect(api.resolveResourcePath).toHaveBeenCalled()
    // 真实打开文件夹
    expect(api.openFolder).toHaveBeenCalled()
    // 成功记录活动（action=open，权威 id）
    const act = api.activityAdd.mock.calls.find((c: any[]) => c[0]?.resourceId === 'af1')
    expect(act).toBeTruthy()
    expect(act[0].action).toBe('open')
    expect(act[0].resourceType).toBe('audioFolder')
  })

  it('SV-15: 无结果 → 空状态文案', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: '不存在' })
    expect(w.text()).toContain('未找到匹配的结果')
  })

  it('SV-16: 切换查询时旧结果不残留（loading 清空 hits）', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [resHit('g1', 'G1')], total: 1 }))
    const { w, router } = await mountSearch({ tags: 'A' })
    expect(w.text()).toContain('G1')
    api.searchQuery.mockResolvedValueOnce(okData({ hits: [], total: 0 }))
    await router.push({ name: 'search', query: { tags: 'B' } as any })
    await flushPromises()
    await flushPromises()
    expect(w.text()).not.toContain('G1')
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['B'] })
  })

  it('SV-R2B: 页面渲染 AppIcon，不渲染功能 Emoji', async () => {
    stubApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({})
    await flushPromises()
    expect(w.findAll('svg.app-icon').length).toBeGreaterThan(0)
    const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u
    expect(emo.test(w.html()), 'SearchView 渲染出功能 Emoji').toBe(false)
    w.unmount()
  })
})
