/**
 * SearchView Tag 查询真实集成（Phase 17 Round 3 — 由 Phase 14 占位测试改写为真搜索）
 *
 * 挂载真实 SearchView + 真实 Router + 真实 i18n；mock window.electronAPI.searchQuery。
 * 覆盖：
 *   - URL tags → 条件条 chip + search-query includeTags（AND）
 *   - 多 Tag AND、OR 模式、排除
 *   - 移除 chip → 新请求 + URL 更新
 *   - 非法 tags 参数安全忽略
 *   - 全程不调用 sqliteGetPageData / mediaGroupList 前端折叠
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage } from '../locales'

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

import SearchView from '../pages/SearchView.vue'

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
}

function emptyResult(overrides: Record<string, unknown> = {}) {
  return { ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [], ...overrides } }
}

let searchQueryMock: ReturnType<typeof vi.fn>
let sqliteGetPageDataMock: ReturnType<typeof vi.fn>
let mediaGroupListMock: ReturnType<typeof vi.fn>

function stubApi() {
  searchQueryMock = vi.fn(async () => emptyResult())
  sqliteGetPageDataMock = vi.fn(async () => ({ ok: true, data: [] }))
  mediaGroupListMock = vi.fn(async () => ({ ok: true, data: [] }))
  ;(window as any).electronAPI = {
    searchQuery: searchQueryMock,
    sqliteGetPageData: sqliteGetPageDataMock,
    mediaGroupList: mediaGroupListMock,
    openFileFolder: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: null })),
    searchTagReconcile: vi.fn(async () => ({ ok: true, data: {} })),
  }
}

async function mountSearch(query: Record<string, unknown> | null) {
  const router = makeRouter()
  await router.push(query ? { name: 'search', query: query as any } : { name: 'search' })
  await router.isReady()
  const w = mount(SearchView, {
    global: { plugins: [router, i18n as any] },
    attachTo: document.body,
  })
  await flushPromises()
  await flushPromises()
  return { w, router }
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete (window as any).electronAPI
})

describe('SearchView Tag 真实搜索（T-V7 改写）', () => {
  it('TV-01: ?tags=中文标签 → 条件条 chip + search-query includeTags（Unicode 无损）', async () => {
    stubApi()
    const { w } = await mountSearch({ tags: '中文标签' })
    expect(searchQueryMock).toHaveBeenCalledTimes(1)
    expect(searchQueryMock.mock.calls[0][0]).toMatchObject({ includeTags: ['中文标签'], pageSize: 50 })
    expect(w.find('.search-condition-bar').exists()).toBe(true)
    expect(w.text()).toContain('#中文标签')
  })

  it('TV-02: 多 Tag ?tags=a&tags=b → AND（includeTags 数组）', async () => {
    stubApi()
    const { w } = await mountSearch({ tags: ['a', 'b'] })
    expect(searchQueryMock.mock.calls[0][0]).toMatchObject({ includeTags: ['a', 'b'] })
    expect(w.text()).toContain('#a')
    expect(w.text()).toContain('#b')
  })

  it('TV-03: ?tags=a&tagMode=any → anyTags（OR 模式）', async () => {
    stubApi()
    await mountSearch({ tags: 'a', tagMode: 'any' })
    expect(searchQueryMock.mock.calls[0][0]).toMatchObject({ anyTags: ['a'] })
    expect(searchQueryMock.mock.calls[0][0].includeTags).toBeUndefined()
  })

  it('TV-04: ?excludeTags=x 与 tags 并存 → excludeTags 请求 + 排除 chip', async () => {
    stubApi()
    const { w } = await mountSearch({ tags: 'a', excludeTags: 'x' })
    expect(searchQueryMock.mock.calls[0][0]).toMatchObject({ includeTags: ['a'], excludeTags: ['x'] })
    expect(w.text()).toContain('#a')
  })

  it('TV-05: 移除 chip → 条件变化触发新请求，URL 同步更新（无循环）', async () => {
    stubApi()
    const { w, router } = await mountSearch({ tags: ['a', 'b'] })
    expect(searchQueryMock).toHaveBeenCalledTimes(1)
    const removeBtn = w.find('.scb-chip-tag .scb-chip-x')
    expect(removeBtn.exists()).toBe(true)
    await removeBtn.trigger('click')
    await flushPromises()
    await flushPromises()
    // 第二次请求：只剩 b
    expect(searchQueryMock.mock.calls.length).toBeGreaterThanOrEqual(2)
    const last = searchQueryMock.mock.calls[searchQueryMock.mock.calls.length - 1][0]
    expect(last.includeTags).toEqual(['b'])
    // URL 同步（tags=b 数组或单值）
    expect(String(router.currentRoute.value.query.tags)).toBe('b')
    // 无循环：URL 已稳定
    const url1 = router.currentRoute.value.fullPath
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(url1)
  })

  it('TV-06: 非法 tags 参数（空串/纯空白/超长）安全忽略，不抛异常', async () => {
    stubApi()
    const { w } = await mountSearch({ tags: ['ok', '', '   ', 'x'.repeat(101)] })
    expect(searchQueryMock.mock.calls[0][0]).toMatchObject({ includeTags: ['ok'] })
    expect(w.text()).toContain('#ok')
    expect(w.text()).not.toContain('#x'.repeat(101))
  })

  it('TV-07: 清除全部条件 → 空条件 = 全集 U，重新请求第一页且不再带条件', async () => {
    stubApi()
    const { w } = await mountSearch({ tags: 'a' })
    expect(searchQueryMock).toHaveBeenCalledTimes(1)
    await w.find('.scb-clear').trigger('click')
    await flushPromises()
    await flushPromises()
    // clearAll 后空条件 → 仍调用 searchQuery（全集第一页，不带 tag 过滤）
    expect(searchQueryMock.mock.calls.length).toBeGreaterThanOrEqual(2)
    const last = searchQueryMock.mock.calls[searchQueryMock.mock.calls.length - 1][0]
    expect(last).toEqual({ pageSize: 50 })
    expect(last.includeTags).toBeUndefined()
    expect(w.find('.search-condition-bar').exists()).toBe(false)
  })

  it('TV-08: 全程不调用 sqliteGetPageData / mediaGroupList 前端拼接', async () => {
    stubApi()
    searchQueryMock.mockResolvedValueOnce(emptyResult({
      hits: [{ kind: 'resource', id: 'g1', name: 'G1', tags: ['a'], resourceType: 'games', resourceId: 'g1', pageId: 'games', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourcePayload: {}, availability: 'available' }],
      total: 1,
    }))
    await mountSearch({ tags: 'a' })
    expect(sqliteGetPageDataMock).not.toHaveBeenCalled()
    expect(mediaGroupListMock).not.toHaveBeenCalled()
  })
})
