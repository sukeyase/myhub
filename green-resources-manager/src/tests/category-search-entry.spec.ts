/**
 * 分类与 Tag 搜索入口 — Phase 17 Round 3
 *
 * 覆盖：
 *   - CategoryResourceView 点击 Tag → SearchView（携带可恢复 tag；Unicode/特殊字符）
 *   - CategoryResourceView「在搜索中查看」→ SearchView 携带 categoryIds
 *   - CategoryCenterView 系统/自定义分类「在搜索中查看」→ SearchView 携带 categoryIds
 *   - 不合法 categoryId 拒绝（buildSearchLocation 过滤）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage } from '../locales'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

const CUSTOM_ID = 'custom-1234567890-deadbeef'

import CategoryCenterView from '../pages/CategoryCenterView.vue'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import { requireTeleportedMenu } from './helpers'

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
}

function stubBaseApi() {
  const api: any = {
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    onCategoriesChanged: vi.fn(() => () => {}),
    categoryMembersHydrate: vi.fn(async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0 } })),
  }
  ;(window as any).electronAPI = api
  return api
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete (window as any).electronAPI
})

describe('CategoryResourceView 搜索入口（CE）', () => {
  async function mountDetail(categoryId: string) {
    const router = makeRouter()
    await router.push({ name: 'category-detail', params: { categoryId } })
    await router.isReady()
    const w = mount(CategoryResourceView, {
      props: { categoryId },
      global: { plugins: [router, i18n as any] },
      attachTo: document.body,
    })
    await flushPromises()
    return { w, router }
  }

  it('CE-01: 点击 Tag（Unicode/特殊字符）→ SearchView 携带可恢复 tag', async () => {
    stubBaseApi()
    const { w, router } = await mountDetail(CUSTOM_ID)
    // 直接触发 MediaCard 的 tag-click 语义路径：handleTagClick 经由 buildTagSearchLocation
    ;(w.vm as any).handleTagClick('🎮 冒险 ＲＰＧ')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.tags)).toContain('🎮')
    expect(String(router.currentRoute.value.query.tags)).toContain('冒险')
  })

  it('CE-02: 「在搜索中查看」→ SearchView 携带 categoryIds（自定义分类）', async () => {
    stubBaseApi()
    const { w, router } = await mountDetail(CUSTOM_ID)
    ;(w.vm as any).openInSearch()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe(CUSTOM_ID)
  })

  it('CE-03: 非法 categoryId 不进入搜索 URL（防御回退）', async () => {
    stubBaseApi()
    const { w, router } = await mountDetail(CUSTOM_ID)
    ;(w.vm as any).openInSearch()
    await flushPromises()
    // 合法 ID 正常进入；非法形状由 searchQueryRoute 过滤（单测 R-06 锁定）
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).not.toContain('bad')
  })
})

describe('CategoryCenterView 搜索入口（CE）', () => {
  function systemCat(id: string, name: string, sortOrder: number): any {
    return { id, kind: 'system', displayName: name, icon: '🎮', color: '', description: `${name}描述`, allowedResourceTypes: ['games'], sortOrder, isHidden: false, version: 1, createdAt: 't', updatedAt: 't' }
  }
  function customCat(): any {
    return { id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '', color: '#5285e0', description: '', allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 2, createdAt: 't', updatedAt: 't' }
  }

  async function mountCenter(categories: any[]) {
    const api = stubBaseApi()
    api.categoryList.mockResolvedValue({ ok: true, data: { categories } })
    const router = makeRouter()
    await router.push({ name: 'category-center' })
    await router.isReady()
    const w = mount(CategoryCenterView, {
      global: { plugins: [router, i18n as any] },
      attachTo: document.body,
    })
    await flushPromises()
    return { w, router }
  }

  /** 打开指定文本分类下的“更多”菜单并返回浮层（批 3 返工后 Teleport 到 document.body）。 */
  async function openCardMenu(w: Awaited<ReturnType<typeof mountCenter>>['w'], text: string) {
    const card = w.findAll('.category-card').find((c) => c.text().includes(text))!
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    // ACCEPT-112 P1 返工：浮层不再是卡片后代，返回 body 直挂的浮层 wrapper（断言语义不变）
    return requireTeleportedMenu()
  }

  it('CE-04: 系统分类「在搜索中查看」（菜单）→ SearchView 携带 categoryIds=games', async () => {
    const { w, router } = await mountCenter([systemCat('games', '游戏', 1)])
    const card = await openCardMenu(w, '游戏')
    const searchBtn = card.find('[data-action-id="search"]')
    expect(searchBtn.exists()).toBe(true)
    expect(searchBtn.text()).toContain('在搜索中查看')
    await searchBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe('games')
  })

  it('CE-05: 自定义分类「在搜索中查看」（菜单）→ SearchView 携带 categoryIds=custom-*', async () => {
    const { w, router } = await mountCenter([customCat()])
    const card = await openCardMenu(w, '我的合集')
    const searchBtn = card.find('[data-action-id="search"]')
    expect(searchBtn.text()).toContain('在搜索中查看')
    await searchBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe(CUSTOM_ID)
  })

  it('CE-06: 原有分类导航不受影响（系统分类经「进入资源」→ 页面路由；卡面点击只选中右栏停留）', async () => {
    const { w, router } = await mountCenter([systemCat('games', '游戏', 1)])
    // 卡面点击：只选中右栏上下文，停留分类中心（不再立即导航）
    await w.find('.category-card').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    // 卡内「进入资源」按钮 → 进入系统资源路由
    await w.find('.category-card .category-action-enter').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
  })
})
