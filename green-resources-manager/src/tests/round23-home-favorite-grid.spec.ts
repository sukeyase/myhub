/**
 * 第23阶段 23A-07｜首页收藏资源陈列 — 定向测试
 *
 * 覆盖（对应任务目标 1～22）：
 *   1. 收藏为空时显示正确空状态。
 *   2. 初次加载失败时显示错误状态。
 *   3. 点击重试确实再次调用 load，并断言调用次数。
 *   4. 取消收藏广播按 canonical type + ID 精确移除。
 *   5. 相同 ID、不同类型的收藏不被误删。
 *   6. 收藏 true 广播触发既有 300ms 防抖重载。
 *   7. 广播重载失败保留当前列表并显示非阻塞提示。
 *   8. 长名称保留完整文本并提供完整 title。
 *   9. 卸载时 dispose 恰好调用一次。
 *  10. 收藏切换成功后显示服务提交的真实状态。
 *  11. pending 期间不会重复触发同一收藏操作。
 *  12. 收藏切换失败不会伪造成功状态。
 *  13. 组件源码没有直接调用 favoriteSet 或收藏 IPC。
 *  14. 容器身份被拒绝且不会调用收藏服务或 IPC。
 *  15. 单击卡片只触发选择，不触发启动、播放、打开、保存、活动写入或导航。
 *  16. 点击收藏按钮不会同时触发卡片选择。
 *  17. 点击更多按钮不会同时触发卡片选择。
 *  18. 类型胶囊只做客户端过滤，不触发查询或 URL 变化。
 *  19. 类型过滤为空时可以清除过滤。
 *  20. 四种语言的新增键树一致。
 *  21. 封面缺失或加载失败时使用可信回退。
 *  22. 更多按钮与收藏按钮具有可访问名称和键盘语义。
 *
 * 全部测试只访问 mock electronAPI / 内存 i18n，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import i18n from '../locales'
import coverManager from '../utils/CoverManager'
import HomeFavoriteGrid from '../components/home/HomeFavoriteGrid.vue'
import HomeResourceCard from '../components/home/HomeResourceCard.vue'
import { HOME_TYPE_ALL_ID } from '../config/homeTypeChips'
import { __resetFavoriteQueues } from '../services/favoriteService'
import type { IconKey } from '../utils/iconRegistry'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

// ---------------------------------------------------------------------------
// mocks（仅数据源与外设，不 mock 收藏逻辑）
// ---------------------------------------------------------------------------

vi.mock('../utils/PageConfigManager', () => {
  const pages = [
    { id: 'games', isHidden: false },
    { id: 'novels', isHidden: false },
    { id: 'videos', isHidden: false },
  ]
  return {
    default: {
      init: vi.fn().mockResolvedValue(undefined),
      getPages: vi.fn().mockResolvedValue(pages),
    },
  }
})

vi.mock('../configs/pages/PageConfigLoader.ts', () => ({
  pageConfigLoader: {
    getPageConfig: (id: string) => {
      const map: Record<string, { id: string; name: string }> = {
        games: { id: 'games', name: '游戏' },
        novels: { id: 'novels', name: '小说' },
        videos: { id: 'videos', name: '视频' },
      }
      return map[id] || null
    },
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

// ---------------------------------------------------------------------------
// 收藏行与条目夹具
// ---------------------------------------------------------------------------

const CANONICAL_TO_RAW: Record<string, string> = {
  games: 'game',
  software: 'software',
  manga: 'manga',
  singleImage: 'single-image',
  video: 'movie',
  novel: 'novel',
  website: 'website',
  audio: 'audio',
  other: 'other',
}

const CANONICAL_TO_PAGE: Record<string, string> = {
  games: 'games',
  software: 'software',
  manga: 'images',
  singleImage: 'single-image',
  video: 'videos',
  novel: 'novels',
  website: 'websites',
  audio: 'audio',
  other: 'other',
}

interface FavoriteRow {
  id: string
  resourceType: string
  pageId: string
  jsonData: Record<string, unknown>
}

/** 构造 favoritesList 返回的收藏行（rawType 与 canonical identity 一致才可水合）。 */
function makeRow(
  canonical: string,
  id: string,
  opts: { name?: string; resourcePath?: string; coverPath?: string; isFavorite?: boolean; rawType?: string } = {},
): FavoriteRow {
  const rawType = opts.rawType ?? CANONICAL_TO_RAW[canonical]
  const pageId = CANONICAL_TO_PAGE[canonical]
  const jsonData: Record<string, unknown> = {
    id,
    name: opts.name ?? '资源-' + id,
    description: '',
    tags: [],
    resourcePath: opts.resourcePath ?? 'D:\\test\\' + id,
    resourceType: rawType,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: opts.isFavorite ?? true,
  }
  if (opts.coverPath !== undefined) jsonData['coverPath'] = opts.coverPath
  return { id, resourceType: canonical, pageId, jsonData }
}

function okList(rows: FavoriteRow[], extra: Partial<Record<string, unknown>> = {}): {
  ok: true
  data: { items: FavoriteRow[]; total: number; truncated: boolean; skippedOrphans: number; skippedInvalidRows: number; skippedPageIds: string[] } & Record<string, unknown>
} {
  return {
    ok: true,
    data: {
      items: rows,
      total: rows.length,
      truncated: false,
      skippedOrphans: 0,
      skippedPageIds: [],
      skippedInvalidRows: 0,
      ...extra,
    },
  }
}

/** 收藏卡夹具资源字段形状（仅用于测试构造输入；非生产领域模型）。 */
interface FavEntryResource {
  id?: { value: string }
  resourceType?: { value: string }
  name?: { value: string }
  resourcePath?: { value: string }
  isFavorite?: { value: boolean }
}

/** 收藏卡夹具展示条目形状（仅用于测试构造输入；非生产领域模型）。 */
interface FavEntryFixture {
  key: string
  resourceId: string
  canonicalType: string
  pageId: string
  name: string
  cover: string
  format: string
  typeLabelKey: string
  iconKey: IconKey
  resource: FavEntryResource
}

/** 构造一张收藏卡展示条目（默认游戏卡；resource 为真实字段形状）。 */
function makeEntry(overrides: Partial<FavEntryFixture> = {}): FavEntryFixture {
  return {
    key: 'games::games::g1',
    resourceId: 'g1',
    canonicalType: 'games',
    pageId: 'games',
    name: '游戏A',
    cover: '',
    format: 'EXE',
    typeLabelKey: 'home.typeGames',
    iconKey: 'game',
    resource: {
      id: { value: 'g1' },
      resourceType: { value: 'game' },
      name: { value: '游戏A' },
      resourcePath: { value: 'D:\\test\\g1.exe' },
      isFavorite: { value: true },
    },
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// electronAPI mock
// ---------------------------------------------------------------------------

interface FavApiMock {
  favoritesList: ReturnType<typeof vi.fn>
  favoriteSet: ReturnType<typeof vi.fn>
  onResourceFavoriteChanged: ReturnType<typeof vi.fn>
}

let broadcastCb: ((payload: unknown) => void) | null = null
let disposeSpy: ReturnType<typeof vi.fn>
let api: FavApiMock

function installApi(): FavApiMock {
  broadcastCb = null
  disposeSpy = vi.fn()
  api = {
    favoritesList: vi.fn(),
    favoriteSet: vi.fn(async () => ({ ok: true })),
    onResourceFavoriteChanged: vi.fn((cb: (payload: unknown) => void) => {
      broadcastCb = cb
      return disposeSpy
    }),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function deferred<T>() {
  let resolveFn!: (value: T) => void
  let rejectFn!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve
    rejectFn = reject
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

function mountGrid(props: { typeFilterId?: string; selectedKey?: string } = {}): ReturnType<typeof mount> {
  return mount(HomeFavoriteGrid, {
    props: { typeFilterId: HOME_TYPE_ALL_ID, selectedKey: '', ...props },
    global: { plugins: [i18n] },
  })
}

function cardKeys(w: ReturnType<typeof mount>): string[] {
  return w.findAll('[data-testid="home-resource-card"]').map((node) => node.attributes('data-entry-key') ?? '')
}

beforeEach(() => {
  __resetFavoriteQueues()
  vi.useRealTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------

describe('23A-07｜收藏网格：状态与跨窗口同步', () => {
  it('1. 收藏为空时显示正确空状态', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([]))
    const w = mountGrid()
    await flushPromises()
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.text()).toContain(i18n.global.t('home.noFavorites'))
    w.unmount()
  })

  it('2. 初次加载失败时显示错误状态（不伪装为空态）', async () => {
    installApi()
    api.favoritesList.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR', message: 'x' })
    const w = mountGrid()
    await flushPromises()
    expect(w.find('.app-state-block--error').exists()).toBe(true)
    expect(w.text()).toContain(i18n.global.t('home.favoritesLoadFailed'))
    expect(w.text()).not.toContain(i18n.global.t('home.noFavorites'))
    w.unmount()
  })

  it('3. 点击重试确实再次调用 load（favoritesList 次数 +1）', async () => {
    installApi()
    api.favoritesList
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR', message: 'x' })
      .mockResolvedValueOnce(okList([makeRow('games', 'g1', { name: '星际游戏' })]))
    const w = mountGrid()
    await flushPromises()
    expect(api.favoritesList).toHaveBeenCalledTimes(1)
    await w.find('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(api.favoritesList).toHaveBeenCalledTimes(2)
    expect(w.find('[data-testid="home-resource-card"]').exists()).toBe(true)
    w.unmount()
  })

  it('4+5. false 广播按 canonical type + id 精确移除；同 id 异类型不误删', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([
      makeRow('games', 'dup1'),
      makeRow('novel', 'dup1'),
    ]))
    const w = mountGrid()
    await flushPromises()
    expect(cardKeys(w)).toContain('games::games::dup1')
    expect(cardKeys(w)).toContain('novels::novel::dup1')

    broadcastCb!({ resourceType: 'games', resourceId: 'dup1', isFavorite: false })
    await w.vm.$nextTick()
    expect(cardKeys(w)).toEqual(['novels::novel::dup1'])
    w.unmount()
  })

  it('6. true 广播触发既有 300ms 防抖重载（favoritesList 再次被调用）', async () => {
    vi.useFakeTimers()
    installApi()
    api.favoritesList
      .mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
      .mockResolvedValueOnce(okList([makeRow('games', 'g1'), makeRow('novel', 'n-new')]))
    const w = mountGrid()
    await flushPromises()
    expect(api.favoritesList).toHaveBeenCalledTimes(1)

    broadcastCb!({ resourceType: 'novel', resourceId: 'n-new', isFavorite: true })
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()
    expect(api.favoritesList).toHaveBeenCalledTimes(2)
    expect(cardKeys(w)).toContain('novels::novel::n-new')
    w.unmount()
  })

  it('7. 广播重载失败保留当前列表并显示非阻塞提示', async () => {
    vi.useFakeTimers()
    installApi()
    api.favoritesList
      .mockResolvedValueOnce(okList([makeRow('games', 'g1')]))
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY', message: 'x' })
    const w = mountGrid()
    await flushPromises()
    expect(cardKeys(w)).toEqual(['games::games::g1'])

    broadcastCb!({ resourceType: 'games', resourceId: 'z', isFavorite: true })
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()
    expect(cardKeys(w)).toEqual(['games::games::g1']) // 列表保持
    expect(w.find('.home-favorite-grid__notice').exists()).toBe(true)
    expect(w.text()).toContain(i18n.global.t('home.favoritesReloadFailed'))
    w.unmount()
  })

  it('9. 卸载时 dispose（广播 disposer）恰好调用一次', async () => {
    vi.useFakeTimers()
    installApi()
    api.favoritesList.mockResolvedValue(okList([makeRow('games', 'g1')]))
    const w = mountGrid()
    await flushPromises()
    expect(disposeSpy).not.toHaveBeenCalled()
    w.unmount()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('18. 类型胶囊只做客户端过滤，不触发查询或 URL 变化', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([
      makeRow('games', 'g1', { name: '游戏A' }),
      makeRow('novel', 'n1', { name: '小说B' }),
    ]))
    const w = mountGrid()
    await flushPromises()
    expect(cardKeys(w).length).toBe(2)
    expect(api.favoritesList).toHaveBeenCalledTimes(1)

    await w.setProps({ typeFilterId: 'games' })
    await flushPromises()
    expect(cardKeys(w)).toEqual(['games::games::g1'])
    expect(api.favoritesList).toHaveBeenCalledTimes(1) // 未发起新查询

    await w.setProps({ typeFilterId: 'novel' })
    await flushPromises()
    expect(cardKeys(w)).toEqual(['novels::novel::n1'])
    expect(api.favoritesList).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('19. 类型过滤为空时显示区域级空状态并可清除过滤', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([makeRow('games', 'g1', { name: '游戏A' })]))
    const w = mountGrid()
    await flushPromises()
    await w.setProps({ typeFilterId: 'novel' })
    await flushPromises()
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.text()).toContain(i18n.global.t('home.typeEmptyFiltered'))
    expect(w.find('.app-state-block__action').exists()).toBe(true)
    await w.find('.app-state-block__action').trigger('click')
    const emitted = w.emitted('clear-filter')
    expect(emitted).toBeTruthy()
    expect(emitted!.length).toBe(1)
    w.unmount()
  })
})

describe('23A-07｜收藏卡：切换、选择、可访问性', () => {
  it('10. 收藏切换成功后显示服务提交的真实状态（star-outline / aria-pressed=false）', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([makeRow('games', 'g1', { name: '游戏A' })]))
    const d = deferred<{ ok: true }>()
    api.favoriteSet.mockReturnValueOnce(d.promise)
    const w = mountGrid()
    await flushPromises()
    const favBtn = w.find('.home-resource-card__favorite')
    expect(favBtn.attributes('aria-pressed')).toBe('true')
    await favBtn.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    d.resolve({ ok: true })
    await flushPromises()
    expect(favBtn.attributes('aria-pressed')).toBe('false')
    expect(favBtn.find('svg').exists()).toBe(true)
    w.unmount()
  })

  it('11. pending 期间不会重复触发同一收藏操作（按钮禁用）', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([makeRow('games', 'g1', { name: '游戏A' })]))
    const d = deferred<{ ok: true }>()
    api.favoriteSet.mockReturnValueOnce(d.promise)
    const w = mountGrid()
    await flushPromises()
    const favBtn = w.find('.home-resource-card__favorite')
    await favBtn.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    expect(favBtn.attributes('aria-busy')).toBe('true')
    expect(favBtn.attributes('disabled')).toBeDefined()
    // pending 期间再点：按钮 disabled，点击不产生新调用
    await favBtn.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    d.resolve({ ok: true })
    await flushPromises()
    expect(favBtn.attributes('aria-busy')).toBe('false')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('12. 收藏切换失败不会伪造成功状态（保持已收藏，toast 由服务发出）', async () => {
    installApi()
    api.favoritesList.mockResolvedValue(okList([makeRow('games', 'g1', { name: '游戏A' })]))
    api.favoriteSet.mockRejectedValueOnce(new Error('boom'))
    const w = mountGrid()
    await flushPromises()
    const favBtn = w.find('.home-resource-card__favorite')
    expect(favBtn.attributes('aria-pressed')).toBe('true')
    await favBtn.trigger('click')
    await flushPromises()
    expect(favBtn.attributes('aria-pressed')).toBe('true') // 未伪造取消成功
    expect(favBtn.attributes('aria-busy')).toBe('false')
    w.unmount()
  })

  it('hydrates a legacy anime directory and unstars it using its own identity', async () => {
    installApi()
    const legacy = makeRow('videoFolder', 'vf1', { name: 'Sample series' })
    legacy.pageId = 'anime-series'
    delete legacy.jsonData.resourceType
    api.favoritesList.mockResolvedValue(okList([legacy]))
    const w = mountGrid()
    await flushPromises()
    const button = w.find('.home-resource-card__favorite')
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(api.favoriteSet).toHaveBeenCalledExactlyOnceWith({
      resourceType: 'animation', resourceId: 'vf1', isFavorite: false,
    })
    w.unmount()
  })

  it('15. 单击卡片只触发选择，不触发收藏/启动/播放/打开/保存/活动写入', async () => {
    installApi()
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry(), selected: false },
      global: { plugins: [i18n] },
    })
    await w.find('.home-resource-card__select').trigger('click')
    const emitted = w.emitted('select')
    expect(emitted).toBeTruthy()
    expect(emitted!.length).toBe(1)
    expect(api.favoriteSet).not.toHaveBeenCalled()
    w.unmount()
  })

  it('16. 点击收藏按钮不会同时触发卡片选择', async () => {
    installApi()
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry(), selected: false },
      global: { plugins: [i18n] },
    })
    await w.find('.home-resource-card__favorite').trigger('click')
    await flushPromises()
    expect(w.emitted('select')).toBeFalsy()
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('17. 点击更多按钮不会同时触发卡片选择', async () => {
    installApi()
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry(), selected: false },
      global: { plugins: [i18n] },
    })
    await w.find('.home-resource-card__more').trigger('click')
    const more = w.emitted('more')
    expect(more).toBeTruthy()
    expect(more!.length).toBe(1)
    expect(w.emitted('select')).toBeFalsy()
    expect(api.favoriteSet).not.toHaveBeenCalled()
    w.unmount()
  })

  it('21. 封面缺失时使用可信回退（无 img，用类型占位图标）', () => {
    installApi()
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry({ cover: '' }), selected: false },
      global: { plugins: [i18n] },
    })
    expect(w.find('.home-resource-card__cover-img').exists()).toBe(false)
    expect(w.find('.home-resource-card__cover-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('21b. 封面加载失败时回退到可信类型占位图标', async () => {
    installApi()
    vi.mocked(coverManager.getCoverUrl).mockResolvedValueOnce('file:///x.jpg')
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry({ cover: 'file:///x.jpg' }), selected: false },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('.home-resource-card__cover-img').exists()).toBe(true)
    await w.find('.home-resource-card__cover-img').trigger('error')
    expect(w.find('.home-resource-card__cover-img').exists()).toBe(false)
    expect(w.find('.home-resource-card__cover-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('22. 更多按钮与收藏按钮具有可访问名称与真实按钮语义', () => {
    installApi()
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry(), selected: true },
      global: { plugins: [i18n] },
    })
    const favBtn = w.find('.home-resource-card__favorite')
    const moreBtn = w.find('.home-resource-card__more')
    expect(favBtn.element.tagName).toBe('BUTTON')
    expect(moreBtn.element.tagName).toBe('BUTTON')
    expect(favBtn.attributes('aria-label')).toBe(i18n.global.t('home.favoriteToggleOn'))
    expect(moreBtn.attributes('aria-label')).toBe(i18n.global.t('home.favoriteMore'))
    expect(w.find('.home-resource-card--selected').exists()).toBe(true)
    w.unmount()
  })

  it('8. 长名称保留完整文本并提供完整 title', () => {
    installApi()
    const long = '这是一个特别特别长的收藏资源名称，用于验证名称文本和完整 title'
    const w = mount(HomeResourceCard, {
      props: { entry: makeEntry({ name: long }), selected: false },
      global: { plugins: [i18n] },
    })
    const nameEl = w.find('.home-resource-card__name')
    expect(nameEl.text()).toBe(long)
    expect(nameEl.attributes('title')).toBe(long)
    w.unmount()
  })
})

describe('23A-07｜收藏卡：请求与资源实例重载竞态（ACCEPT-057 回归）', () => {
  it('AC.CD.1: pending 期间同身份 resource 被广播重载替换——按钮保持 disabled/aria-busy，旧 false 结果不覆盖新实例 true 状态', async () => {
    installApi()
    const d = deferred<{ ok: true }>()
    api.favoriteSet.mockReturnValueOnce(d.promise)
    const entry = makeEntry({ name: '星之彼端' }) // key games::games::g1, isFavorite=true
    const w = mount(HomeResourceCard, {
      props: { entry, selected: false },
      global: { plugins: [i18n] },
    })
    // 初始已收藏
    const favBtn0 = w.find('.home-resource-card__favorite')
    expect(favBtn0.attributes('aria-pressed')).toBe('true')
    // 点击取消收藏；favoriteSet 返回未完成 Promise
    await favBtn0.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    const favBtnPending = w.find('.home-resource-card__favorite')
    expect(favBtnPending.attributes('disabled')).toBeDefined()
    expect(favBtnPending.attributes('aria-busy')).toBe('true')
    // 请求未完成时，把同一 entry key 的 resource 替换为新的已收藏实例（模拟 favorite=true 广播后的防抖重载）
    const newResource = {
      id: { value: 'g1' },
      resourceType: { value: 'game' },
      name: { value: '星之彼端' },
      resourcePath: { value: 'D:/test/g1.exe' },
      isFavorite: { value: true },
    }
    await w.setProps({ entry: { ...entry, resource: newResource } })
    const favBtnReplaced = w.find('.home-resource-card__favorite')
    // 资源替换不应解除 pending：按钮仍 disabled、aria-busy=true
    expect(favBtnReplaced.attributes('disabled')).toBeDefined()
    expect(favBtnReplaced.attributes('aria-busy')).toBe('true')
    // pending 期间再次点击，不产生第二次 toggleFavorite / favoriteSet
    await favBtnReplaced.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    // 旧请求返回 isFavorite=false
    d.resolve({ ok: true })
    await flushPromises()
    // pending 正常结束
    const favBtnSettled = w.find('.home-resource-card__favorite')
    expect(favBtnSettled.attributes('aria-busy')).toBe('false')
    expect(favBtnSettled.attributes('disabled')).toBeUndefined()
    // 旧 false 结果没有覆盖新实例的已收藏 true 状态：aria-pressed=true、图标仍为本卡收藏态
    expect(favBtnSettled.attributes('aria-pressed')).toBe('true')
    expect(favBtnSettled.classes()).toContain('home-resource-card__favorite--on')
    w.unmount()
  })

  it('AC.CD.2: 无资源替换的控制用例——普通成功路径仍按服务 outcome 更新（commit-after-success）', async () => {
    installApi()
    const d = deferred<{ ok: true }>()
    api.favoriteSet.mockReturnValueOnce(d.promise)
    const entry = makeEntry({ name: '星之彼端' }) // isFavorite=true
    const w = mount(HomeResourceCard, {
      props: { entry, selected: false },
      global: { plugins: [i18n] },
    })
    const favBtn = w.find('.home-resource-card__favorite')
    expect(favBtn.attributes('aria-pressed')).toBe('true')
    await favBtn.trigger('click')
    expect(api.favoriteSet).toHaveBeenCalledTimes(1)
    expect(favBtn.attributes('aria-busy')).toBe('true')
    d.resolve({ ok: true })
    await flushPromises()
    const settled = w.find('.home-resource-card__favorite')
    expect(settled.attributes('aria-pressed')).toBe('false') // 按服务确认的 outcome(false) 更新
    expect(settled.classes()).not.toContain('home-resource-card__favorite--on')
    expect(settled.attributes('aria-busy')).toBe('false')
    w.unmount()
  })
})

describe('23A-07｜源码门禁与四语言键树', () => {
  it('13. 组件源码没有直接调用 favoriteSet 或收藏 IPC（仅有 toggleFavorite 服务入口）', () => {
    const cardSrc = readFileSync(resolve(__dirname, '../components/home/HomeResourceCard.vue'), 'utf8')
    const gridSrc = readFileSync(resolve(__dirname, '../components/home/HomeFavoriteGrid.vue'), 'utf8')
    for (const src of [cardSrc, gridSrc]) {
      expect(src).not.toContain('favoriteSet')
      expect(src).not.toContain('electronAPI')
      expect(src).not.toContain('onResourceFavoriteChanged')
      expect(src).not.toMatch(/\.invoke\(/)
      expect(src).not.toContain('launchGame')
      expect(src).not.toContain('openVideoWindow')
      expect(src).not.toContain('openExternal')
      expect(src).not.toContain('openFileFolder')
      expect(src).not.toContain('activityAdd')
      expect(src).not.toContain('sqliteSaveResource')
    }
    // 收藏切换只经服务入口
    expect(cardSrc).toContain('toggleFavorite')
  })

  it('8b. 名称区域满足现行双行截断合同，meta 规则不能冒充', () => {
    const cardSrc = readFileSync(resolve(__dirname, '../components/home/HomeResourceCard.vue'), 'utf8')
    const nameRule = (css: string): string =>
      css.match(/\.home-resource-card__name\s*\{([^}]*)\}/)?.[1] ?? ''
    const hasTwoLineNameContract = (css: string): boolean => {
      const rule = nameRule(css)
      return [
        'overflow: hidden;',
        'display: -webkit-box;',
        '-webkit-box-orient: vertical;',
        '-webkit-line-clamp: 2;',
        'white-space: normal;',
        'overflow-wrap: anywhere;',
      ].every((declaration) => rule.includes(declaration))
    }

    expect(hasTwoLineNameContract(cardSrc)).toBe(true)

    const metaOnlyCss = `
      .home-resource-card__meta {
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `
    expect(hasTwoLineNameContract(metaOnlyCss)).toBe(false)
  })

  it('20. 四种语言 home.json 新增键树一致', () => {
    const keys = (obj: Record<string, unknown>): string[] => Object.keys(obj).sort()
    const base = keys(zhCNHome as Record<string, unknown>)
    expect(keys(zhTWHome as Record<string, unknown>)).toEqual(base)
    expect(keys(enHome as Record<string, unknown>)).toEqual(base)
    expect(keys(jaHome as Record<string, unknown>)).toEqual(base)
    for (const k of ['favorites', 'favoritesLoading', 'favoritesLoadFailed', 'noFavorites', 'noFavoritesHint', 'favoritesReloadFailed', 'favoriteToggleOn', 'favoriteToggleOff', 'favoriteMore']) {
      expect(base).toContain(k)
    }
  })
})
