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
import type { MediaCoverUpdated } from '../types/mediaBookmark'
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

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

let favoritesList: ReturnType<typeof vi.fn>
let broadcastCb: ((p: any) => void) | null
let disposeSpy: ReturnType<typeof vi.fn>

const layoutPreferenceKey = 'myhub.resource-view-mode.favorites'
let previousLayoutPreference: string | null

beforeEach(() => {
  previousLayoutPreference = localStorage.getItem(layoutPreferenceKey)
  localStorage.setItem(layoutPreferenceKey, 'grid')
})
afterEach(() => {
  if (previousLayoutPreference === null) localStorage.removeItem(layoutPreferenceKey)
  else localStorage.setItem(layoutPreferenceKey, previousLayoutPreference)
})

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

it('收藏布局默认瀑布流，并在重新进入时独立恢复', async () => {
  localStorage.removeItem(layoutPreferenceKey)
  favoritesList.mockResolvedValue(okList([makeRow('games', 'g1')]))
  const first = mountView()
  await flushPromises()
  const mode = (name: string) => first.get('[data-testid="resource-view-' + name + '"]')
  const fitSelector = '[role="group"][aria-label="' + i18n.global.t('common.mediaCoverFit.label') + '"]'
  expect(first.get('.resource-masonry-feed .media-card--masonry').attributes('data-library-cover-fit')).toBe('cover')
  await mode('grid').trigger('click')
  const contain = first.get(fitSelector).findAll('button')
    .find(button => button.text() === i18n.global.t('common.mediaCoverFit.contain'))!
  await contain.trigger('click')
  expect(first.get('[data-myhub-media-card]').attributes('data-library-cover-fit')).toBe('contain')

  await mode('list').trigger('click')
  expect(first.find(fitSelector).exists()).toBe(false)
  expect(first.get('.resource-collection__items--list [data-myhub-media-card]').attributes('data-library-cover-fit')).toBeUndefined()

  await mode('masonry').trigger('click')
  expect(first.find(fitSelector).exists()).toBe(true)
  expect(first.get('.resource-masonry-feed .media-card--masonry').attributes('data-library-cover-fit')).toBe('contain')
  await mode('list').trigger('click')
  first.unmount()
  const restored = mountView()
  await flushPromises()
  expect(restored.get('[data-testid="resource-view-list"]').attributes('aria-pressed')).toBe('true')
  restored.unmount()
})

describe('T7: FavoritesView 与跨窗口同步', () => {
  it('updates a hydrated favorite cover without reloading or affecting the same ID of another type', async () => {
    const favorite = makeRow('games', 'same-id')
    const video = {
      ...favorite, resourceType: 'video', pageId: 'videos',
      jsonData: { ...favorite.jsonData, resourceType: 'video', coverPath: 'video/old.jpg' },
    }
    let updateCover: ((event: MediaCoverUpdated) => void) | undefined
    const unsubscribe = vi.fn()
    window.electronAPI!.onMediaCoverUpdated = callback => {
      updateCover = callback
      return unsubscribe
    }
    favoritesList.mockResolvedValue(okList([favorite, video]))
    const fav = useFavorites()
    fav.subscribe()
    try {
      await fav.load()
      const [game, loadedVideo] = fav.rawItems.value
      const originalGameCover = game.resource.coverPath?.value
      expect(loadedVideo.resource.coverPath.value).toBe('video/old.jpg')
      updateCover!({ resourceType: 'video', resourceId: 'same-id', coverPath: 'video/replaced.jpg' })
      expect(loadedVideo.resource.coverPath.value).toBe('video/replaced.jpg')
      expect(game.resource.coverPath?.value).toBe(originalGameCover)
      expect(favoritesList).toHaveBeenCalledTimes(1)
    } finally {
      fav.dispose()
    }
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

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

  it('收藏Tag候选只来自当前大类与名称范围，不被已选Tag再次缩窄', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'g1', { name: '星际游戏', tags: ['科幻', '共享'] }),
      makeRow('games', 'g2', { name: '森林游戏', tags: ['奇幻', '共享'] }),
      makeRow('novel', 'n1', { name: '星际小说', tags: ['小说专属', '共享'] }),
    ]))
    const w = mountView()
    try {
      await flushPromises()
      const vm = w.vm as any
      vm.selectedTypes = ['games']
      await w.vm.$nextTick()
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 科幻: 1, 共享: 2, 奇幻: 1 })
      vm.nameQuery = '星际'
      vm.selectedTags = ['共享']
      await w.vm.$nextTick()
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 科幻: 1, 共享: 1 })
      expect(vm.filtered.map((item: any) => item.reference.resourceId)).toEqual(['g1'])
      expect(vm.typeOptions.map((type: any) => [type.type, type.count])).toEqual([['games', 2], ['novel', 1]])
    } finally { w.unmount() }
  })

  it('收藏Tag计数按资源去重，不把同一资源内的重复Tag计为多项资源', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'g1', { tags: ['科幻', '科幻', '共享'] }),
      makeRow('games', 'g2', { tags: ['科幻'] }),
      makeRow('novel', 'n1', { tags: ['共享'] }),
    ]))
    const w = mountView()
    try {
      await flushPromises()
      const vm = w.vm as any
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 科幻: 2, 共享: 2 })
      vm.selectedTypes = ['novel', 'games']
      vm.selectedTags = ['共享', '科幻']
      await w.vm.$nextTick()
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 科幻: 2, 共享: 2 })
      expect(vm.filtered.map((item: any) => item.reference.resourceId)).toEqual(['g1'])
      expect(favoritesList).toHaveBeenCalledTimes(1)
    } finally { w.unmount() }
  })

  it('更换收藏大类保留已选Tag，失配条件可见可移除且不写回资源', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'g1', { tags: ['游戏专属'] }),
      makeRow('novel', 'n1', { tags: ['小说专属'] }),
    ]))
    const w = mountView()
    try {
      await flushPromises()
      const vm = w.vm as any
      vm.selectedTags = ['小说专属']
      vm.selectedTypes = ['games']
      await w.vm.$nextTick()
      expect(vm.selectedTags).toEqual(['小说专属'])
      expect(vm.filtered).toHaveLength(0)
      expect(vm.tagOptions).toEqual([{ tag: '游戏专属', count: 1 }])
      const selectedTag = w.findAll('.favorites-selected-tag').find(tag => tag.text().includes('小说专属'))
      expect(selectedTag).toBeTruthy()
      await selectedTag!.trigger('click')
      expect(vm.selectedTags).toEqual([])
      expect(vm.selectedTypes).toEqual(['games'])
      expect(vm.filtered.map((item: any) => item.reference.resourceId)).toEqual(['g1'])
      expect((window as any).electronAPI.favoriteSet).not.toHaveBeenCalled()
      expect(favoritesList).toHaveBeenCalledTimes(1)
    } finally { w.unmount() }
  })

  it('收藏取消广播按完整身份更新当前Tag计数，清空范围后恢复其他大类候选', async () => {
    favoritesList.mockResolvedValue(okList([
      makeRow('games', 'same', { tags: ['RPG', 'RPG'] }),
      makeRow('games', 'g2', { tags: ['动作'] }),
      makeRow('novel', 'same', { tags: ['言情'] }),
    ]))
    const w = mountView()
    try {
      await flushPromises()
      const vm = w.vm as any
      vm.selectedTypes = ['games']
      await w.vm.$nextTick()
      expect(vm.tagOptions.map((tag: any) => tag.tag)).not.toContain('言情')
      broadcastCb?.({ resourceType: 'games', resourceId: 'same', isFavorite: false })
      await w.vm.$nextTick()
      expect(vm.tagOptions).toEqual([{ tag: '动作', count: 1 }])
      expect(vm.filtered.map((item: any) => item.reference.resourceId)).toEqual(['g2'])
      expect(vm.rawItems.some((item: any) => item.canonicalType === 'novel' && item.reference.resourceId === 'same')).toBe(true)
      vm.clearFilters()
      await w.vm.$nextTick()
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 动作: 1, 言情: 1 })
      expect(favoritesList).toHaveBeenCalledTimes(1)
      expect((window as any).electronAPI.favoriteSet).not.toHaveBeenCalled()
    } finally { w.unmount() }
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

  it('较新的公开 load 响应先完成后不被旧响应覆盖', async () => {
    const older = deferred<any>()
    const newer = deferred<any>()
    const electronAPI = (window as any).electronAPI
    const fav = useFavorites()
    let olderLoad: Promise<void> | null = null
    let newerLoad: Promise<void> | null = null

    try {
      favoritesList.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
      olderLoad = fav.load()
      await flushPromises()
      expect(favoritesList).toHaveBeenCalledTimes(1)

      newerLoad = fav.load()
      await flushPromises()

      expect(favoritesList).toHaveBeenCalledTimes(2)

      newer.resolve(okList([
        makeRow('games', 'new-game', { tags: ['动作'] }),
        makeRow('novel', 'new-novel', { tags: ['言情'] }),
      ]))
      await newerLoad
      expect(fav.rawItems.value.map((item) => `${item.canonicalType}:${item.reference.resourceId}`)).toEqual([
        'games:new-game',
        'novel:new-novel',
      ])
      expect(fav.total.value).toBe(2)
      expect(Object.fromEntries(fav.tagOptions.value.map((tag) => [tag.tag, tag.count]))).toEqual({ 动作: 1, 言情: 1 })

      older.resolve(okList([makeRow('games', 'old-game', { tags: ['旧标签'] })]))
      await olderLoad
      expect(fav.rawItems.value.map((item) => `${item.canonicalType}:${item.reference.resourceId}`)).toEqual([
        'games:new-game',
        'novel:new-novel',
      ])
      expect(fav.total.value).toBe(2)
      expect(Object.fromEntries(fav.tagOptions.value.map((tag) => [tag.tag, tag.count]))).toEqual({ 动作: 1, 言情: 1 })
    } finally {
      fav.dispose()
      older.resolve(okList([]))
      newer.resolve(okList([]))
      await Promise.all([olderLoad, newerLoad].filter((load): load is Promise<void> => load !== null))
      favoritesList.mockReset()
      ;(window as any).electronAPI = electronAPI
    }
  })

  it('false 广播期间到达的 true 重载不复活已移除的完整身份键', async () => {
    const staleReload = deferred<any>()
    const electronAPI = (window as any).electronAPI
    let w: ReturnType<typeof mountView> | null = null

    try {
      vi.useFakeTimers()
      favoritesList.mockResolvedValueOnce(okList([
        makeRow('games', 'duplicate', { tags: ['动作'] }),
        makeRow('novel', 'duplicate', { tags: ['言情'] }),
      ]))
      favoritesList.mockReturnValueOnce(staleReload.promise)
      w = mountView()
      await flushPromises()

      broadcastCb!({ resourceType: 'games', resourceId: 'duplicate', isFavorite: true })
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(favoritesList).toHaveBeenCalledTimes(2)

      broadcastCb!({ resourceType: 'games', resourceId: 'duplicate', isFavorite: false })
      await w.vm.$nextTick()
      const vm = w.vm as any
      expect(vm.rawItems.map((item: any) => `${item.canonicalType}:${item.reference.resourceId}`)).toEqual(['novel:duplicate'])

      staleReload.resolve(okList([
        makeRow('games', 'duplicate', { tags: ['动作'] }),
        makeRow('novel', 'duplicate', { tags: ['言情'] }),
      ]))
      await flushPromises()

      expect(vm.rawItems.map((item: any) => `${item.canonicalType}:${item.reference.resourceId}`)).toEqual(['novel:duplicate'])
      expect(Object.fromEntries(vm.typeOptions.map((type: any) => [type.type, type.count]))).toEqual({ novel: 1 })
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 言情: 1 })
      expect(w.find('.favorites-result-summary').text()).toBe(
        i18n.global.t('common.favorites.resultSummary', { count: 1, loaded: 1 })
      )
    } finally {
      w?.unmount()
      staleReload.resolve(okList([]))
      vi.useRealTimers()
      await flushPromises()
      favoritesList.mockReset()
      ;(window as any).electronAPI = electronAPI
    }
  })

  it('末页最后一条取消后回到首屏并同步资源与 Tag 计数', async () => {
    const electronAPI = (window as any).electronAPI
    let w: ReturnType<typeof mountView> | null = null

    try {
      const rows = Array.from({ length: 41 }, (_, index) =>
        makeRow('games', `g${index}`, { name: `资源-g${index}`, tags: ['动作'] })
      )
      favoritesList.mockResolvedValueOnce(okList(rows))
      w = mountView()
      await flushPromises()

      const pagination = w.find('.favorites-pagination')
      expect(pagination.exists()).toBe(true)
      expect(pagination.text()).toContain('1 / 2')
      const buttons = pagination.findAll('button')
      expect(buttons).toHaveLength(2)
      await buttons[1].trigger('click')
      await w.vm.$nextTick()

      expect(w.find('.favorites-pagination').text()).toContain('2 / 2')
      expect(w.find('.favorites-grid .resource-collection__items').element.children).toHaveLength(1)

      broadcastCb!({ resourceType: 'games', resourceId: 'g40', isFavorite: false })
      await w.vm.$nextTick()

      const vm = w.vm as any
      expect(vm.currentPage).toBe(1)
      expect(vm.totalPages).toBe(1)
      expect(w.find('.favorites-pagination').exists()).toBe(false)
      expect(w.find('.favorites-grid .resource-collection__items').element.children).toHaveLength(40)
      expect(vm.rawItems).toHaveLength(40)
      expect(Object.fromEntries(vm.typeOptions.map((type: any) => [type.type, type.count]))).toEqual({ games: 40 })
      expect(Object.fromEntries(vm.tagOptions.map((tag: any) => [tag.tag, tag.count]))).toEqual({ 动作: 40 })
      expect(w.find('.favorites-result-summary').text()).toBe(
        i18n.global.t('common.favorites.resultSummary', { count: 40, loaded: 40 })
      )
      expect(favoritesList).toHaveBeenCalledTimes(1)
      expect(electronAPI.favoriteSet).not.toHaveBeenCalled()
    } finally {
      w?.unmount()
      vi.useRealTimers()
      await flushPromises()
      favoritesList.mockReset()
      ;(window as any).electronAPI = electronAPI
    }
  })
})
it('keeps the committed name across an older Favorites read and preserves other identities', async () => {
  const stale = deferred<ReturnType<typeof okList>>()
  let onNameChanged: ((event: { resourceType: string; resourceId: string; name: string }) => void) | undefined
  const unsubscribe = vi.fn()
  Object.assign(window.electronAPI, {
    onResourceNameChanged: vi.fn(callback => { onNameChanged = callback; return unsubscribe }),
  })
  favoritesList.mockResolvedValueOnce(okList([
    makeRow('novel', 'same', { name: 'Old' }),
    makeRow('games', 'same', { name: 'Game' }),
  ])).mockReturnValueOnce(stale.promise)

  const favorites = useFavorites()
  favorites.subscribe()
  await favorites.load()
  const selected = favorites.rawItems.value[0]
  const pending = favorites.load()
  await flushPromises()
  onNameChanged?.({ resourceType: 'novel', resourceId: 'same', name: 'Committed' })
  expect(selected.resource.name.value).toBe('Committed')
  stale.resolve(okList([makeRow('novel', 'same', { name: 'Old' }), makeRow('games', 'same', { name: 'Game' })]))
  await pending
  expect(favorites.rawItems.value.map(item => item.resource.name.value)).toEqual(['Committed', 'Game'])
  favorites.dispose()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
