/**
 * 首页推荐接入测试（Phase 19 Round 1，设计报告 v11 §2 / 任务三第 1、7 条）
 *
 * 覆盖：
 * - 首页用真实 recommendationQuery（context {kind:'home'}）替换旧随机 shuffle 推荐；
 * - 首页推荐卡片点击进入统一选择链并打开右栏引导态（resource/folder/mediaGroup 三类身份），
 *   不再执行旧页面导航，不构造深链 query；
 * - 全程 mock IPC（recommendQuery / sqliteGetPageData），不打开真实数据库。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager'
import HomeView from '../../pages/HomeView.vue'
import type { RecommendationHit, RecommendationResult } from '../../types/recommendation'

const originalLanguage = getCurrentLanguage()

function hit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::r1',
    pageId: 'games',
    name: '引擎推荐游戏',
    tags: [],
    score: 0.9,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'r1',
    ...overrides,
  }
}

let recommendQueryMock: ReturnType<typeof vi.fn>

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
      { path: '/websites', name: 'websites', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/anime-series', name: 'anime-series', component: { template: '<div />' } },
      { path: '/recent', name: 'recent', component: { template: '<div />' } },
    ],
  })
}

async function mountHome(router: Router, hits: RecommendationHit[] = []) {
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: { plugins: [router, i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  setLanguage('zh-CN')
  recommendQueryMock = vi.fn<() => Promise<RecommendationResult>>()
  vi.stubGlobal('electronAPI', {
    recommendQuery: recommendQueryMock,
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: false, data: null }),
  })
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: true } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
  document.body.innerHTML = ''
})

describe('首页真实推荐接入（替换旧随机 shuffle）', () => {
  it('mounted 后以 {kind:"home"} 上下文调用 recommendQuery 并渲染引擎命中', async () => {
    recommendQueryMock.mockResolvedValue({
      ok: true,
      data: { hits: [hit({ name: '引擎推荐游戏' })], total: 1, disabled: false, warnings: [] },
    })
    const router = makeRouter()
    const w = await mountHome(router)

    expect(recommendQueryMock).toHaveBeenCalledTimes(1)
    expect(recommendQueryMock.mock.calls[0][0]).toMatchObject({ context: { kind: 'home' }, limit: 6 })

    const text = w.text()
    expect(text).toContain('为您推荐')
    expect(text).toContain('引擎推荐游戏')
    w.unmount()
  })

  it('旧随机 shuffle 推荐逻辑已移除（无 generateRandomRecommendations、无 home.refreshBatch 文案）', async () => {
    recommendQueryMock.mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })
    const router = makeRouter()
    const w = await mountHome(router)

    expect((w.vm as { generateRandomRecommendations?: unknown }).generateRandomRecommendations).toBeUndefined()
    expect(w.text()).not.toContain('再来一批！')
    expect(w.text()).not.toContain('暂无推荐资源')
    // 推荐区空态使用 recommendation.empty 文案
    expect(w.text()).toContain('暂无推荐')
    w.unmount()
  })

  it('推荐开关关闭时首页推荐区完全隐藏且不调用 recommendQuery', async () => {
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: false } })
    const router = makeRouter()
    const w = await mountHome(router)
    await flushPromises()

    expect(recommendQueryMock).not.toHaveBeenCalled()
    expect(w.find('.recommendation-section').exists()).toBe(false)
    w.unmount()
  })
})

describe('首页推荐命中进入统一选择链并打开右栏引导态（不再旧导航）', () => {
  it('resource 命中点击 → 进入统一选链并打开右栏引导态（不再旧导航）', async () => {
    recommendQueryMock.mockResolvedValue({
      ok: true,
      data: { hits: [hit({ resourceType: 'games' })], total: 1, disabled: false, warnings: [] },
    })
    const router = makeRouter()
    const w = await mountHome(router)

    await w.find('.recommendation-card').trigger('click')
    await flushPromises()
    // ACCEPT-068：合法推荐命中进入统一选链并打开右栏引导态，不再执行旧页面导航。
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('home')
    expect(router.currentRoute.value.query.resourceId).toBeUndefined()
    w.unmount()
  })

  it('folder 命中点击 → folder 身份进入统一选链并打开右栏引导态（不再导航）', async () => {
    recommendQueryMock.mockResolvedValue({
      ok: true,
      data: {
        hits: [hit({ kind: 'folder', entityKey: 'folder::f1', folderId: 'f1', pageId: 'games', resourceType: undefined, resourceId: undefined, name: '合集', reasons: [{ code: 'folder-collapse', detail: 'x' }] })],
        total: 1, disabled: false, warnings: [],
      },
    })
    const router = makeRouter()
    const w = await mountHome(router)

    await w.find('.recommendation-card').trigger('click')
    await flushPromises()
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('home')
    expect(router.currentRoute.value.query.folderId).toBeUndefined()
    w.unmount()
  })

  it('mediaGroup 命中点击 → mediaGroup 身份进入统一选链并打开右栏引导态（不再导航）', async () => {
    recommendQueryMock.mockResolvedValue({
      ok: true,
      data: {
        hits: [hit({ kind: 'mediaGroup', entityKey: 'group::g1', groupId: 'g1', pageId: 'videos', resourceType: undefined, resourceId: undefined, name: '媒体组', reasons: [{ code: 'group-members', detail: 'x' }] })],
        total: 1, disabled: false, warnings: [],
      },
    })
    const router = makeRouter()
    const w = await mountHome(router)

    await w.find('.recommendation-card').trigger('click')
    await flushPromises()
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('home')
    expect(router.currentRoute.value.query.groupId).toBeUndefined()
    w.unmount()
  })
})
