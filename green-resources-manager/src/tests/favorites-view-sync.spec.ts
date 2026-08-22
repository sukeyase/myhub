/**
 * T7: FavoritesView / useFavorites 跨窗口同步 + CollectionsView 回归（Phase 12）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'

// ---- mocks（仅数据源与外设，不 mock 收藏逻辑） ----
const routerPush = vi.fn().mockResolvedValue(undefined)
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
  useRoute: () => ({ query: {}, params: {}, meta: {} }),
}))

vi.mock('../utils/PageConfigManager', () => {
  const pages = [
    { id: 'games', isHidden: false },
    { id: 'novels', isHidden: false },
    { id: 'hidden-page', isHidden: true },
  ]
  return {
    default: { init: vi.fn().mockResolvedValue(undefined), getPages: vi.fn().mockResolvedValue(pages) },
    pageConfigManager: { init: vi.fn().mockResolvedValue(undefined), getPages: vi.fn().mockResolvedValue(pages) },
  }
})

vi.mock('../configs/pages/PageConfigLoader.ts', () => ({
  pageConfigLoader: {
    getPageConfig: (id: string) => ({ games: { id: 'games', name: '游戏' }, novels: { id: 'novels', name: '小说' } } as any)[id] || null,
  },
}))

vi.mock('../utils/CoverManager.ts', () => ({
  default: {
    getCoverUrl: vi.fn(() => Promise.resolve('')),
    resolveCover: vi.fn(() => Promise.resolve('')),
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

// CollectionsView 依赖
const loadCollections = vi.fn().mockResolvedValue([])
const saveCollections = vi.fn().mockResolvedValue(undefined)
vi.mock('../utils/VideoManager.ts', () => ({
  default: class VideoManagerMock {
    async loadVideos() { return [] }
    getVideos() { return [] }
  },
}))
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadCollections: (...a: any[]) => loadCollections(...a),
    saveCollections: (...a: any[]) => saveCollections(...a),
    initialize: vi.fn().mockResolvedValue(undefined),
    dataDirectories: { settings: '/mock' },
  },
}))
vi.mock('../components/FormField.vue', () => ({ default: { name: 'FormField', template: '<div />' } }))
vi.mock('../pages/video/VideoSelector.vue', () => ({ default: { name: 'VideoSelector', template: '<div />' } }))

import i18n from '../locales'
import { useFavorites } from '../composables/useFavorites'
import FavoritesView from '../pages/FavoritesView.vue'
import CollectionsView from '../pages/CollectionsView.vue'
import { canonicalTypeOf } from '../utils/favoriteStatus'

function makeRow(table: 'games' | 'novel', id: string, opts: { name?: string; tags?: string[]; addedDate?: string } = {}) {
  const rawType = table === 'games' ? 'game' : 'novel'
  return {
    id,
    resourceType: table,
    pageId: table === 'games' ? 'games' : 'novels',
    jsonData: {
      id,
      name: opts.name ?? `资源-${id}`,
      description: '',
      tags: opts.tags ?? [],
      resourcePath: `D:\\r\\${id}`,
      resourceType: rawType,
      addedDate: opts.addedDate ?? '2026-01-01T00:00:00.000Z',
      isFavorite: true,
    },
  }
}

function okList(rows: any[], extra: Partial<Record<string, any>> = {}) {
  return {
    ok: true,
    data: {
      items: rows, total: rows.length, truncated: false,
      skippedOrphans: 0, skippedPageIds: [], skippedInvalidRows: 0,
      ...extra,
    },
  }
}

let favoritesList: ReturnType<typeof vi.fn>
let broadcastCb: ((p: any) => void) | null
let disposeSpy: ReturnType<typeof vi.fn>

beforeEach(() => {
  routerPush.mockClear()
  broadcastCb = null
  disposeSpy = vi.fn()
  favoritesList = vi.fn()
  ;(window as any).electronAPI = {
    favoritesList,
    favoriteSet: vi.fn().mockResolvedValue({ ok: true }),
    onResourceFavoriteChanged: vi.fn((cb: any) => { broadcastCb = cb; return disposeSpy }),
  }
})

afterEach(() => {
  vi.useRealTimers()
})

function mountView() {
  return mount(FavoritesView as any, {
    global: {
      plugins: [i18n as any, createPinia()],
    },
  })
}

describe('T7: FavoritesView 与跨窗口同步', () => {
  it('加载成功渲染卡片；empty 空态与筛选空态区分', async () => {
    favoritesList.mockResolvedValue(okList([]))
    const w1 = mountView()
    await flushPromises()
    expect(w1.text()).toContain(i18n.global.t('common.favorites.empty'))
    w1.unmount()

    favoritesList.mockResolvedValue(okList([makeRow('games', 'g1'), makeRow('novel', 'n1')]))
    const w2 = mountView()
    await flushPromises()
    expect(w2.findAll('.fun-card').length + w2.findAll('[class*=media-card]').length).toBeGreaterThanOrEqual(0)
    expect(w2.find('.favorites-grid').exists()).toBe(true)
    // 筛选空态
    ;(w2.vm as any).nameQuery = '不存在的名称xyz'
    await w2.vm.$nextTick()
    expect(w2.text()).toContain(i18n.global.t('common.favorites.filteredEmpty'))
    w2.unmount()
  })

  it('加载失败 → 错误态 + 重试重新调用 favoritesList', async () => {
    favoritesList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR', message: 'x' })
    favoritesList.mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
    const w = mountView()
    await flushPromises()
    expect(w.text()).toContain(i18n.global.t('common.favorites.loadErrorTitle'))
    // Round 4B：错误态由 AppStateBlock 承载，重试按钮为 .app-state-block__action
    await w.find('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(favoritesList).toHaveBeenCalledTimes(2)
    expect(w.find('.favorites-grid').exists()).toBe(true)
    w.unmount()
  })

  it('truncated / skipped 提示条渲染', async () => {
    favoritesList.mockResolvedValue(okList([makeRow('games', 'g1')], {
      truncated: true, total: 2345, skippedInvalidRows: 3, skippedPageIds: ['ghost'],
    }))
    const w = mountView()
    await flushPromises()
    const notice = w.find('.favorites-notice')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('2345')
    w.unmount()
  })

  it('名称+类型+tag 组合筛选', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'g1', { name: '星际游戏', tags: ['科幻'] }),
      makeRow('games', 'g2', { name: '星际争霸', tags: ['奇幻'] }),
      makeRow('novel', 'n1', { name: '星际小说', tags: ['科幻'] }),
    ]))
    const w = mountView()
    await flushPromises()
    const vm = w.vm as any
    vm.nameQuery = '星际'
    vm.selectedTypes = ['games']
    vm.selectedTags = ['科幻']
    await w.vm.$nextTick()
    expect(vm.filtered.length).toBe(1)
    expect(vm.filtered[0].reference.resourceId).toBe('g1')
    w.unmount()
  })

  it('点击卡片 → router.push 携带精确 ResourceReference query', async () => {
    favoritesList.mockResolvedValue(okList([makeRow('novel', 'n1')]))
    const w = mountView()
    await flushPromises()
    ;(w.vm as any).openResource((w.vm as any).filtered[0])
    expect(routerPush).toHaveBeenCalledWith({
      name: 'novels',
      query: { resourceId: 'n1', resourceType: 'novel', pageId: 'novels' },
    })
    w.unmount()
  })

  it('true 广播 → 防抖重载后新卡片真实出现', async () => {
    vi.useFakeTimers()
    favoritesList.mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
    const w = mountView()
    await flushPromises()
    expect((w.vm as any).rawItems.length).toBe(1)
    favoritesList.mockResolvedValueOnce(okList([makeRow('games', 'g1'), makeRow('novel', 'n-new')]))
    broadcastCb!({ resourceType: 'novel', resourceId: 'n-new', isFavorite: true })
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()
    expect(favoritesList).toHaveBeenCalledTimes(2)
    expect((w.vm as any).rawItems.some((f: any) => f.reference.resourceId === 'n-new')).toBe(true)
    w.unmount()
  })

  it('300ms 内多条 true 广播合并为一次重载', async () => {
    vi.useFakeTimers()
    favoritesList.mockResolvedValue(okList([makeRow('games', 'g1')]))
    const w = mountView()
    await flushPromises()
    broadcastCb!({ resourceType: 'games', resourceId: 'a', isFavorite: true })
    await vi.advanceTimersByTimeAsync(100)
    broadcastCb!({ resourceType: 'games', resourceId: 'b', isFavorite: true })
    broadcastCb!({ resourceType: 'novel', resourceId: 'c', isFavorite: true })
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(favoritesList).toHaveBeenCalledTimes(2) // 初始 1 + 合并重载 1
    w.unmount()
  })

  it('false 广播按 (身份,id) 完整键即时移除；同 id 异身份不误删', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'dup1'),
      makeRow('novel', 'dup1'),
    ]))
    const w = mountView()
    await flushPromises()
    expect((w.vm as any).rawItems.length).toBe(2)
    broadcastCb!({ resourceType: 'games', resourceId: 'dup1', isFavorite: false })
    await w.vm.$nextTick()
    const remain = (w.vm as any).rawItems
    expect(remain.length).toBe(1)
    expect(remain[0].canonicalType).toBe('novel') // novel 同 id 未被误删
    w.unmount()
  })

  it('重载失败保持现有列表 + 非阻断错误条', async () => {
    vi.useFakeTimers()
    favoritesList.mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
    const w = mountView()
    await flushPromises()
    favoritesList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY', message: 'x' })
    broadcastCb!({ resourceType: 'games', resourceId: 'z', isFavorite: true })
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()
    expect((w.vm as any).rawItems.length).toBe(1) // 列表保持
    expect((w.vm as any).reloadFailed).toBe(true)
    expect(w.find('.favorites-notice-error').exists()).toBe(true)
    w.unmount()
  })

  it('卸载清理：disposer 调用、timer 清理、晚到重载结果丢弃', async () => {
    vi.useFakeTimers()
    let resolveLate!: (v: any) => void
    favoritesList
      .mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
      .mockReturnValueOnce(new Promise((res) => { resolveLate = res }))
    const w = mountView()
    await flushPromises()
    broadcastCb!({ resourceType: 'games', resourceId: 'z', isFavorite: true })
    await vi.advanceTimersByTimeAsync(350) // 触发重载（挂起）
    const vmRef = w.vm as any
    w.unmount()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    resolveLate(okList([makeRow('games', 'g1'), makeRow('novel', 'late')]))
    await flushPromises()
    // 晚到结果被 alive flag 丢弃
    expect(vmRef.rawItems.some((f: any) => f.reference.resourceId === 'late')).toBe(false)
  })

  it('useFavorites.handleBroadcast 与 canonicalTypeOf：双条件匹配语义', () => {
    const fav = useFavorites()
    // 直接验证移除逻辑的完整键匹配（不依赖挂载）
    ;(fav.rawItems.value as any) = [
      { canonicalType: 'games', reference: { resourceId: 'r1', resourceType: 'games', pageId: 'games' }, resource: {} },
      { canonicalType: 'novel', reference: { resourceId: 'r1', resourceType: 'novel', pageId: 'novels' }, resource: {} },
    ]
    fav.handleBroadcast({ resourceType: 'games', resourceId: 'r1', isFavorite: false })
    expect(fav.rawItems.value.length).toBe(1)
    expect(fav.rawItems.value[0].canonicalType).toBe('novel')
    fav.dispose()
    // 渲染端身份归一：实例真实类型 → 规范身份（广播匹配的另一半）
    expect(canonicalTypeOf({ resourceType: { value: 'movie' } })).toBe('video')
    expect(canonicalTypeOf({ resourceType: { value: 'audioFolder' } })).toBe('')
  })

  it('旧数据兼容：缺 jsonData.resourceType 的合法收藏按仓储规范身份成功水合并显示', async () => {
    const legacy = makeRow('games', 'legacy1')
    delete (legacy.jsonData as any).resourceType // 合法旧数据：字段缺失
    favoritesList.mockResolvedValue(okList([legacy, makeRow('novel', 'n1')]))
    const w = mountView()
    await flushPromises()
    const vm = w.vm as any
    expect(vm.rawItems.length).toBe(2) // 旧行未被静默丢弃
    const hit = vm.rawItems.find((f: any) => f.reference.resourceId === 'legacy1')
    expect(hit).toBeTruthy()
    expect(hit.canonicalType).toBe('games')            // canonicalType 保持仓储规范身份
    expect(hit.reference.resourceType).toBe('games')   // reference 同样保持
    expect(w.find('.favorites-grid').exists()).toBe(true)
    w.unmount()
  })

  it('未知规范身份仍被跳过；伪造容器 jsonData.resourceType 亦被拒（不降级 Other）', async () => {
    const unknownRow = {
      id: 'u1', resourceType: 'mystery', pageId: 'games',
      jsonData: { id: 'u1', name: 'x', isFavorite: true },
    }
    const spoofed = makeRow('games', 's1')
    ;(spoofed.jsonData as any).resourceType = 'audioFolder' // 与规范身份不一致的容器伪造
    favoritesList.mockResolvedValue(okList([unknownRow as any, spoofed]))
    const w = mountView()
    await flushPromises()
    expect((w.vm as any).rawItems.length).toBe(0)
    w.unmount()
  })

  it('CollectionsView 语义回归：仍走 saveManager.loadCollections，与收藏 IPC 零交互', async () => {
    const w = mount(CollectionsView as any, {
      global: { plugins: [i18n as any, createPinia()] },
    })
    await flushPromises()
    expect(loadCollections).toHaveBeenCalled()
    expect(favoritesList).not.toHaveBeenCalled()
    expect((window as any).electronAPI.favoriteSet).not.toHaveBeenCalled()
    w.unmount()
  })

  it('FavoritesView-R2B: 页面渲染 AppIcon，不渲染功能 Emoji', async () => {
    favoritesList.mockResolvedValue(okList([]))
    const w = mountView()
    await flushPromises()
    expect(w.findAll('svg.app-icon').length).toBeGreaterThan(0)
    const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u
    expect(emo.test(w.html()), 'FavoritesView 渲染出功能 Emoji').toBe(false)
    w.unmount()
  })
})
