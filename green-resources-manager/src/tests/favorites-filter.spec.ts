/**
 * T6: favoriteStatus 真实工厂契约 + "仅看收藏"筛选链 + 四语言切换（Phase 12）
 *
 * 全部经真实链路：useResourceFilter → resolveFilterConfigs → getFilterFunctions → favoriteStatus(params)。
 * 仅 mock 页面配置数据源（PageConfigLoader），不 mock 任何筛选逻辑。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

vi.mock('../configs/pages/PageConfigLoader.ts', () => {
  const config = {
    id: 'games',
    name: '游戏',
    filterConfig: [
      {
        key: 'tags',
        title: '标签筛选',
        filterType: 'resourceField',
        params: { resource: 'game', field: 'tags' },
        isArray: true,
      },
    ],
    sortOptions: [
      { id: 'name-asc', label: '按名称排序', field: 'name', order: 'asc' },
    ],
  }
  return {
    pageConfigLoader: {
      getPageConfig: (id: string) => (id === 'games' ? config : null),
    },
  }
})

import { getFilterFunctions } from '../configs/filters/filterLibrary.ts'
import { useResourceFilter } from '../composables/useResourceFilter'
import i18n, { setLanguage } from '../locales'
import FilterSidebar from '../components/FilterSidebar.vue'
import { Game } from '@resources/game.ts'
import { AudioFolder } from '@resources/audioFolder.ts'

function makeGame(id: string, opts: { favorite?: any; tags?: string[]; name?: string } = {}) {
  return Game.fromJSON({
    id,
    name: opts.name ?? `游戏-${id}`,
    description: '',
    tags: opts.tags ?? [],
    resourcePath: `D:\\g\\${id}.exe`,
    resourceType: 'game',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: opts.favorite ?? false,
  })
}

function makeComposable(items: any[]) {
  const itemsRef = ref<any[]>(items)
  const searchQuery = ref('')
  const sortBy = ref('name-asc')
  const rebuilt = vi.fn()
  const fc = useResourceFilter(itemsRef, searchQuery, sortBy, 'games', {}, { onFiltersRebuilt: rebuilt })
  return { itemsRef, searchQuery, sortBy, fc: fc as any, rebuilt }
}

const composablesToStop: any[] = []
afterEach(() => {
  while (composablesToStop.length) {
    try { composablesToStop.pop().stopLocaleWatch() } catch { /* ignore */ }
  }
  setLanguage('zh-CN')
})

beforeEach(() => {
  setLanguage('zh-CN')
  ;(window as any).electronAPI = {
    sqliteSaveResource: vi.fn(),
    sqliteSavePageResources: vi.fn(),
  }
})

describe('T6: favoriteStatus 筛选', () => {
  it('真实工厂契约：getFilterFunctions("favoriteStatus", params) 返回 extractFn/matchFn，不抛 filterFactory is not a function', () => {
    const fns = getFilterFunctions('favoriteStatus' as any, { getLabel: () => '仅看收藏' })
    expect(typeof fns.extractFn).toBe('function')
    expect(typeof fns.matchFn).toBe('function')
  })

  it('extractFn 输出真实 FilterItem {name, count}；count 只计叶子已收藏', () => {
    const fns = getFilterFunctions('favoriteStatus' as any, { getLabel: () => '仅看收藏' })
    const container = AudioFolder.fromJSON({
      id: 'af', name: 'x', description: '', tags: [], resourcePath: 'D:\\a',
      resourceType: 'audioFolder', addedDate: '2026-01-01T00:00:00.000Z', isFavorite: true,
    })
    const items = [
      makeGame('g1', { favorite: true }),
      makeGame('g2', { favorite: false }),
      makeGame('g3', { favorite: 'true' }), // 字符串不算
      container,                             // 容器不算
    ]
    const out = fns.extractFn!(items)
    expect(out).toEqual([{ name: '仅看收藏', count: 1 }])
  })

  it('matchFn 存在性语义：selected 非空即过滤，不比较 name 字符串', () => {
    const fns = getFilterFunctions('favoriteStatus' as any, { getLabel: () => '仅看收藏' })
    const fav = makeGame('g1', { favorite: true })
    const not = makeGame('g2', { favorite: false })
    expect(fns.matchFn!(fav, ['任意旧语言标签'], [])).toBe(true)
    expect(fns.matchFn!(not, ['任意旧语言标签'], [])).toBe(false)
    expect(fns.matchFn!(fav, [], [])).toBe(true)
    expect(fns.matchFn!(not, [], [])).toBe(true)
  })

  it('excluded 语义：排除已收藏', () => {
    const fns = getFilterFunctions('favoriteStatus' as any, { getLabel: () => '仅看收藏' })
    expect(fns.matchFn!(makeGame('g1', { favorite: true }), [], ['x'])).toBe(false)
    expect(fns.matchFn!(makeGame('g2', { favorite: false }), [], ['x'])).toBe(true)
  })

  it('useResourceFilter 注入：filterStates.favorites 存在，getFilterData 含以当前语言命名的条目', () => {
    const { fc } = makeComposable([makeGame('g1', { favorite: true })])
    composablesToStop.push(fc)
    expect(fc.filterStates.favorites).toBeTruthy()
    fc.extractAllFilters()
    const data = fc.getFilterData()
    const fav = data.filters.find((f: any) => f.key === 'favorites')
    expect(fav).toBeTruthy()
    expect(fav.items).toEqual([{ name: i18n.global.t('common.favorites.onlyFavorites'), count: 1 }])
  })

  it('组合筛选：仅看收藏 × 名称搜索 × tags AND 交集正确', () => {
    const items = [
      makeGame('g1', { favorite: true, tags: ['科幻'], name: '星际游戏' }),
      makeGame('g2', { favorite: true, tags: ['奇幻'], name: '星际漫游' }),
      makeGame('g3', { favorite: false, tags: ['科幻'], name: '星际战争' }),
      makeGame('g4', { favorite: true, tags: ['科幻'], name: '农场物语' }),
    ]
    const { fc, searchQuery } = makeComposable(items)
    composablesToStop.push(fc)
    fc.extractAllFilters()
    fc.filterByFavorites(i18n.global.t('common.favorites.onlyFavorites'))
    fc.filterByTags('科幻')
    searchQuery.value = '星际'
    const names = fc.filteredItems.value.map((g: any) => g.name.value)
    expect(names).toEqual(['星际游戏'])
  })

  it('容器资源卡在"仅看收藏"下不显示（audio 页混合数据语义）', () => {
    const container = AudioFolder.fromJSON({
      id: 'af', name: '收藏容器', description: '', tags: [], resourcePath: 'D:\\a',
      resourceType: 'audioFolder', addedDate: '2026-01-01T00:00:00.000Z', isFavorite: true,
    })
    const { fc } = makeComposable([container, makeGame('g1', { favorite: true })])
    composablesToStop.push(fc)
    fc.filterByFavorites('x')
    const ids = fc.filteredItems.value.map((g: any) => g.id?.value ?? g.id)
    expect(ids).toEqual(['g1'])
  })

  it('四语言切换电池：title/name 更新、favorites 选中清空、tags 选中保持', async () => {
    const { fc } = makeComposable([
      makeGame('g1', { favorite: true, tags: ['科幻'] }),
    ])
    composablesToStop.push(fc)
    fc.extractAllFilters()
    fc.filterByFavorites(i18n.global.t('common.favorites.onlyFavorites'))
    fc.filterByTags('科幻')

    for (const lang of ['en', 'ja', 'zh-TW', 'zh-CN']) {
      setLanguage(lang)
      await nextTick()
      const data = fc.getFilterData()
      const fav = data.filters.find((f: any) => f.key === 'favorites')
      expect(fav.title, lang).toBe(i18n.global.t('common.favorites.filterTitle'))
      expect(fav.items[0].name, lang).toBe(i18n.global.t('common.favorites.onlyFavorites'))
      expect(fav.selected, lang).toEqual([])          // favorites 旧语言选中被清空
      expect(fc.filterStates.tags.selected.value).toEqual(['科幻']) // 其它筛选保持
      // 为下一轮重新选中
      fc.filterByFavorites(i18n.global.t('common.favorites.onlyFavorites'))
    }
  })

  it('语言切换触发 onFiltersRebuilt 回调', async () => {
    const { fc, rebuilt } = makeComposable([makeGame('g1')])
    composablesToStop.push(fc)
    setLanguage('en')
    await nextTick()
    expect(rebuilt).toHaveBeenCalled()
  })

  it('stopLocaleWatch 后不再响应语言切换', async () => {
    const { fc, rebuilt } = makeComposable([makeGame('g1')])
    fc.stopLocaleWatch()
    rebuilt.mockClear()
    setLanguage('ja')
    await nextTick()
    expect(rebuilt).not.toHaveBeenCalled()
  })

  it('两个 composable 实例筛选状态互相独立', () => {
    const a = makeComposable([makeGame('g1', { favorite: true }), makeGame('g2')])
    const b = makeComposable([makeGame('g1', { favorite: true }), makeGame('g2')])
    composablesToStop.push(a.fc, b.fc)
    a.fc.filterByFavorites('x')
    expect(a.fc.filteredItems.value.length).toBe(1)
    expect(b.fc.filteredItems.value.length).toBe(2)
  })

  it('FilterSidebar 完整事件链：点击条目 → filter-select → 动态方法 → filteredItems 变化', async () => {
    const { fc } = makeComposable([
      makeGame('g1', { favorite: true }),
      makeGame('g2', { favorite: false }),
    ])
    composablesToStop.push(fc)
    fc.extractAllFilters()
    const sidebar = mount(FilterSidebar as any, {
      props: { filters: fc.getFilterData().filters, isLoading: false },
    })
    const favName = i18n.global.t('common.favorites.onlyFavorites') as string
    const target = sidebar.findAll('button.filter-item--include')
      .find((el) => el.attributes('aria-label')?.includes(favName))
    expect(target).toBeTruthy()
    await target!.trigger('click')
    const emitted = sidebar.emitted('filter-select')!
    expect(emitted[0][0]).toEqual({ filterKey: 'favorites', itemName: favName })
    // 事件链下游：GRV.handleFilterEvent 会调用动态方法 filterByFavorites
    fc.filterByFavorites(favName)
    expect(fc.filteredItems.value.map((g: any) => g.id.value)).toEqual(['g1'])
    expect((window as any).electronAPI.sqliteSaveResource).not.toHaveBeenCalled()
    expect((window as any).electronAPI.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('筛选纯计算：全程 0 次 sqliteSave*，parentFolderId 不变', () => {
    const g = makeGame('g1', { favorite: true })
    const { fc } = makeComposable([g])
    composablesToStop.push(fc)
    fc.extractAllFilters()
    fc.filterByFavorites('x')
    fc.clearFavoritesFilter()
    expect((window as any).electronAPI.sqliteSaveResource).not.toHaveBeenCalled()
    expect((window as any).electronAPI.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(g.parentFolderId.value ?? null).toBeNull()
  })
})
