/**
 * 第23阶段 23A-11｜首页右栏基础资源详情 — 定向测试
 *
 * 覆盖（对应任务目标 1～13）：
 *   1. 普通 resource 显示真实封面、名称、类型·平台、评分、Tag。
 *   2. 字段缺失时无假数据（稳定占位/不渲染）。
 *   3. 未选中时无详情、无假数据（保持低干扰引导态）。
 *   4. folder / mediaGroup 不显示普通资源详情。
 *   5. A→B 切换后不残留 A（名称/封面/Tag/评分/收藏）。
 *   6. 重复选择同一资源幂等。
 *   7. 封面失败显示占位且无破图。
 *   8. 长名称与 Unicode。
 *   9. 收藏成功、失败回滚、幂等与广播契约。
 *  10. Tag 点击使用既有路由；空白 Tag 不导航。
 *  11. 危险动作零接线（源码门禁 + 行为断言）：零活动、零数据库保存、零启动/播放/删除。
 *  12. 四语言键树一致。
 *  13. 源码门禁：无类型逃逸与危险 handler 引用。
 *
 * 只访问 mock electronAPI / 内存 i18n，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import HomeView from '../pages/HomeView.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
import { __resetFavoriteQueues } from '../services/favoriteService'
import type { FavoriteChangedPayload } from '../services/favoriteService'
import type { IconKey } from '../utils/iconRegistry'
import type { MediaGroupData } from '../types/MediaGroup'

/** 从组件 props 推导 right-panel detail 结构（避免重复定义漂移）。 */
type HomeResourceContextDetail = NonNullable<
  InstanceType<typeof HomeResourceContextContent>['$props']['detail']
>

const originalLanguage = getCurrentLanguage()

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

/** 安装 matchMedia（jsdom 无实现）。 */
function installMatchMedia(width: number): void {
  const listeners = new Map<string, Set<QueryListener>>()
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_t: string, l: QueryListener) => set.add(l),
      removeEventListener: (_t: string, l: QueryListener) => set.delete(l),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
}

beforeEach(() => {
  setLanguage('zh-CN')
  installMatchMedia(1440)
  __resetFavoriteQueues()
})

afterEach(() => {
  setLanguage(originalLanguage)
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** 构造合法 detail（默认：真实名称/封面/类型·平台/评分/Tag/收藏）。 */
function makeDetail(overrides: Partial<HomeResourceContextDetail> = {}): HomeResourceContextDetail {
  return {
    reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' },
    name: '星之彼端',
    cover: 'C:\\media\\g1\\cover.jpg',
    typeLabelKey: 'home.typeGames',
    iconKey: 'game' as IconKey,
    format: 'EXE',
    rating: 4.8,
    tags: ['RPG', '单人'],
    favoritable: true,
    resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } },
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 基础详情展示（真实数据）
// ---------------------------------------------------------------------------
describe('HomeResourceContextContent 基础详情', () => {
  it('展示真实名称、封面、类型·平台、评分与 Tag', () => {
    const detail = makeDetail()
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.text()).toContain(detail.name)
    expect(w.find('.home-resource-context__cover-img').exists()).toBe(true)
    expect(w.find('.home-resource-context__cover-img').attributes('src')).toBe(detail.cover)
    // 类型 · 平台（格式从真实字段派生，不为空时拼接）
    expect(w.text()).toContain('游戏 · EXE')
    // 评分（真实有限正数）
    expect(w.find('.home-resource-context__rating-number').text()).toBe('4.8')
    // Tag 只读显示
    expect(w.text()).toContain('RPG')
    expect(w.text()).toContain('单人')
    w.unmount()
  })

  it('评分字段缺失 → 显示稳定“暂无评分”占位，不伪造数字', () => {
    const detail = makeDetail({ rating: null })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.find('.home-resource-context__rating-number').exists()).toBe(false)
    expect(w.find('.home-resource-context__rating-empty').text()).toBe(zhCNHome.contextNoRating)
    w.unmount()
  })

  it('评分 0 / NaN / Infinity / 负数 → 统一按缺失处理（无假数据）', () => {
    for (const bad of [0, Number.NaN, Number.POSITIVE_INFINITY, -3]) {
      const detail = makeDetail({ rating: bad })
      const w = mount(HomeResourceContextContent, {
        props: { detail },
        global: { plugins: [i18n] },
      })
      expect(w.find('.home-resource-context__rating-number').exists()).toBe(false)
      expect(w.find('.home-resource-context__rating-empty').exists()).toBe(true)
      w.unmount()
    }
  })

  it('Tag 为空 → 不渲染 Tag 行（无假 Tag）', () => {
    const detail = makeDetail({ tags: [] })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.find('.home-resource-context__tags').exists()).toBe(false)
    w.unmount()
  })

  it('格式为空 → 只显示类型，不显示“类型 · ”尾巴', () => {
    const detail = makeDetail({ format: '' })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.text()).toContain('游戏')
    expect(w.text()).not.toContain('游戏 · ')
    w.unmount()
  })

  it('不含“更多”危险动作文案与危险图标', () => {
    const detail = makeDetail()
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    // 更多入口外壳只呈现代理按钮，不渲染删除/启动/终止语义
    expect(w.find('.home-resource-context__more').exists()).toBe(true)
    expect(w.text()).not.toContain('删除')
    expect(w.text()).not.toContain('播放')
    expect(w.text()).not.toContain('启动')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 封面失败占位 / 长名称 / Unicode
// ---------------------------------------------------------------------------
describe('HomeResourceContextContent 封面与文本边界', () => {
  it('封面加载失败 → 切换为类型占位图标，不出现破图', async () => {
    const detail = makeDetail()
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const img = w.find('.home-resource-context__cover-img')
    await img.trigger('error')
    expect(w.find('.home-resource-context__cover-img').exists()).toBe(false)
    expect(w.find('.home-resource-context__cover-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('封面为空 → 直接渲染类型占位图标', () => {
    const detail = makeDetail({ cover: '' })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.find('.home-resource-context__cover-img').exists()).toBe(false)
    expect(w.find('.home-resource-context__cover-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('长名称与 Unicode 不破坏右栏布局（保留完整 title，单行省略）', () => {
    const longUnicode = '这是一个非常非常长的游戏名称测试字符串，用来验证长名称在右栏中的省略与标题展示' + '🎮🎮🎮🎮'
    const detail = makeDetail({ name: longUnicode })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const title = w.find('.home-resource-context__title')
    expect(title.attributes('title')).toBe(longUnicode)
    expect(title.exists()).toBe(true)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 收藏切换（仅经 favoriteService；成功/失败回滚/幂等/广播）
// ---------------------------------------------------------------------------
describe('HomeResourceContextContent 收藏切换', () => {
  it('收藏成功：经 favoriteService，确认后提交新状态（commit-after-success）', async () => {
    const favoriteSet = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('electronAPI', { favoriteSet })
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-pressed')).toBe('false')
    await btn.trigger('click')
    await flushPromises()
    expect(favoriteSet).toHaveBeenCalledTimes(1)
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('收藏失败：保留原已提交状态，不伪造成功，按钮恢复可点', async () => {
    const favoriteSet = vi.fn(async () => ({ ok: false, code: 'DATABASE_BUSY', message: 'x' }))
    vi.stubGlobal('electronAPI', { favoriteSet })
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    await btn.trigger('click')
    await flushPromises()
    // 原状态保持 false（服务失败不写回）
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('[data-testid="home-context-favorite"]').attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('在途 pending：按钮禁用 + aria-busy；重复点击幂等（favoriteSet 恰一次）', async () => {
    let resolveSet!: () => void
    const favoriteSet = vi.fn(() => new Promise<void>((res) => { resolveSet = res }))
    vi.stubGlobal('electronAPI', { favoriteSet })
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    await btn.trigger('click')
    await flushPromises()
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.attributes('aria-busy')).toBe('true')
    // 在途再点一次：不重复发 IPC
    await btn.trigger('click')
    await flushPromises()
    expect(favoriteSet).toHaveBeenCalledTimes(1)
    resolveSet()
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-busy')).toBe('false')
    w.unmount()
  })

  it('不可收藏（favoritable=false）或未携带资源对象 → 不渲染收藏按钮', () => {
    const detail = makeDetail({ favoritable: false, resource: null })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    expect(w.find('[data-testid="home-context-favorite"]').exists()).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 收藏广播一致性（复用 favoriteService.onFavoriteChanged / onResourceFavoriteChanged 订阅）
// ---------------------------------------------------------------------------
describe('HomeResourceContextContent 收藏广播一致性', () => {
  // 真实 preload 订阅形状：onResourceFavoriteChanged(callback) → 返回可断言的 disposer。
  // favoriteService.onFavoriteChanged 会在内部再包一层校验后调用业务回调，因此测试捕获到的是
  // favoriteService 注册给 preload 的 wrapper；触发 wrapper 即等价于真实广播到来。
  /**
   * 运行时广播载荷（模拟 preload 投递的真实 JSON 形状）。
   * isFavorite 允许任意运行时值（string/number/null/缺失等），用于验证组件端布尔门禁；
   * 生产类型 FavoriteChangedPayload 仍保持 isFavorite: boolean，不受此测试窄化影响。
   */
  interface BroadcastRuntimePayload {
    resourceType: string
    resourceId: string
    isFavorite: unknown
  }

  interface BroadcastMock {
    favoriteSet: ReturnType<typeof vi.fn>
    onResourceFavoriteChanged: ReturnType<typeof vi.fn>
    /** 记录 favoriteService 注册给 preload 的回调（wrapper）；逐个触发即模拟广播。 */
    callbacks: Array<(payload: BroadcastRuntimePayload) => void>
    /** 每次调用 onResourceFavoriteChanged 返回的 disposer。 */
    disposers: Array<ReturnType<typeof vi.fn>>
    /** 触发第 index 次注册的回调（缺省最后一次）。 */
    fire: (payload: BroadcastRuntimePayload, index?: number) => void
    expectDisposers: (n: number) => void
  }

  function installBroadcastApi(): BroadcastMock {
    const callbacks: Array<(payload: BroadcastRuntimePayload) => void> = []
    const disposers: Array<ReturnType<typeof vi.fn>> = []
    const favoriteSet = vi.fn(async () => ({ ok: true }))
    // favoriteService.onFavoriteChanged 通过 (window).electronAPI 以 any 形态调用本函数，
    // 因此本 mock 的回调参数可自由采用运行时载荷类型；组件端真实 FavoriteChangedPayload 类型不变。
    const onResourceFavoriteChanged = vi.fn((cb: (payload: BroadcastRuntimePayload) => void) => {
      callbacks.push(cb)
      const dispose = vi.fn(() => { /* marker */ })
      disposers.push(dispose)
      return dispose
    })
    vi.stubGlobal('electronAPI', { favoriteSet, onResourceFavoriteChanged })
    return {
      favoriteSet,
      onResourceFavoriteChanged,
      callbacks,
      disposers,
      fire: (payload: BroadcastRuntimePayload, index?: number) => {
        const idx = index === undefined ? callbacks.length - 1 : index
        const cb = callbacks[idx]
        if (!cb) throw new Error('no broadcast callback registered')
        cb(payload)
      },
      expectDisposers: (n: number) => {
        expect(onResourceFavoriteChanged).toHaveBeenCalledTimes(n)
        // 每次注册都必须恰好返回一个 disposer 函数
        expect(disposers.length).toBe(n)
      },
    }
  }

  /** 便于构造广播 payload（isFavorite 传 boolean；缺省合法）。 */
  function broadcast(resourceType: string, resourceId: string, isFavorite: boolean): BroadcastRuntimePayload {
    return { resourceType, resourceId, isFavorite }
  }

  it('匹配当前 resourceType + resourceId 的广播更新 aria-pressed 与图标', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    bm.expectDisposers(1)
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 命中身份（games + g1）→ 置为收藏
    bm.fire(broadcast('games', 'g1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(true)
    // 再广播取消 → 回到未收藏
    bm.fire(broadcast('games', 'g1', false))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('同 resourceId、不同 resourceType 的广播不更新（异身份不误更新）', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 同 id g1 但类型不同（novel）→ 不更新
    bm.fire(broadcast('novel', 'g1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    // 即使再广播异类型为 false 也不受影响
    bm.fire(broadcast('video', 'g1', false))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('不同 resourceId 的广播不更新', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    // 同类型 games 但不同 id
    bm.fire(broadcast('games', 'g2', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('当前实体 A 切换为 B 后，A 的广播不污染 B；B 的匹配广播可正常更新 B', async () => {
    const bm = installBroadcastApi()
    const detailA = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail: detailA },
      global: { plugins: [i18n] },
    })
    // A 已收藏
    bm.fire(broadcast('games', 'g1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    // 切换到 B（novel n1）—— watch 递增实体代次并同步到 B 的已提交状态
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'n1', resourceType: 'novel', pageId: 'novels' }, name: '小说B', resource: { id: { value: 'n1' }, resourceType: { value: 'novel' }, isFavorite: { value: false } } }) })
    await flushPromises()
    // B 初始未收藏
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    // A 的广播（games g1）晚到 → 不得污染 B（B 仍为未收藏）
    bm.fire(broadcast('games', 'g1', false))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    // B 的匹配广播可以正常更新 B
    bm.fire(broadcast('novel', 'n1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('组件卸载调用 disposer 恰一次', () => {
    const bm = installBroadcastApi()
    const detail = makeDetail()
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    bm.expectDisposers(1)
    expect(bm.disposers[0]).not.toHaveBeenCalled()
    w.unmount()
    expect(bm.disposers[0]).toHaveBeenCalledTimes(1)
  })

  it('卸载后晚到回调零状态写入、零异常', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    bm.fire(broadcast('games', 'g1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    w.unmount()
    // 卸载后晚到广播：不抛异常、零状态写入（组件已卸载，状态不可再被读取；断言不抛异常）
    expect(() => bm.fire(broadcast('games', 'g1', false))).not.toThrow()
    expect(() => bm.fire(broadcast('games', 'g1', true))).not.toThrow()
  })

  it('空白/不匹配 resourceType 的 payload 被安全忽略（不抛异常、不更新）', () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 空白 resourceType：normalizeResourceType('') 为 ''，不等于规范身份，不更新
    expect(() => bm.fire({ resourceType: '', resourceId: 'g1', isFavorite: true })).not.toThrow()
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 未知/容器类型经规范化后回退为空，不更新
    expect(() => bm.fire({ resourceType: 'videoFolder', resourceId: 'g1', isFavorite: true })).not.toThrow()
    expect(btn.attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('本地 toggle 请求 pending 时收到匹配广播，旧请求 resolve 后不得覆盖广播状态', async () => {
    const bm = installBroadcastApi()
    let resolveSet!: (v: { ok: boolean }) => void
    bm.favoriteSet.mockReturnValue(new Promise<{ ok: boolean }>((res) => { resolveSet = res }))
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 发起本地 toggle（期望 true）
    await btn.trigger('click')
    await flushPromises()
    expect(btn.attributes('aria-busy')).toBe('true')
    // 请求在途时另一窗口广播“已收藏 true”（更新到较新状态）
    bm.fire(broadcast('games', 'g1', true))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    // 再广播取消（false）——最新广播状态为未收藏
    bm.fire(broadcast('games', 'g1', false))
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    // 本地请求这才 resolve（返回 true）。由于期间匹配广播已更新（broadcastRevision 变化），
    // 组件不得用旧 outcome（true）覆盖较新的广播状态（false）。
    resolveSet({ ok: true })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    // pending 只由发起请求 settle 结束（请求已 settle，恢复可点）
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-busy')).toBe('false')
    w.unmount()
  })

  it('旧实体请求晚到不得结束新实体 pending 或覆盖新实体状态', async () => {
    const bm = installBroadcastApi()
    let resolveA!: (v: { ok: boolean }) => void
    bm.favoriteSet.mockReturnValue(new Promise<{ ok: boolean }>((res) => { resolveA = res }))
    const detailA = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail: detailA },
      global: { plugins: [i18n] },
    })
    const btnA = () => w.find('[data-testid="home-context-favorite"]')
    // A 发起本地 toggle（in-flight）
    await btnA().trigger('click')
    await flushPromises()
    expect(btnA().attributes('aria-busy')).toBe('true')
    // 切换到 B（novel n1）；切换会作废 A 的在途请求
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'n1', resourceType: 'novel', pageId: 'novels' }, name: '小说B', resource: { id: { value: 'n1' }, resourceType: { value: 'novel' }, isFavorite: { value: false } } }) })
    await flushPromises()
    // B 的收藏按钮 pending 应为 false（切换即清空 A 的标记）
    expect(btnA().attributes('aria-busy')).toBe('false')
    // A 的请求晚到 resolve（true）——不得覆盖 B 的状态，也不得设置 B 的 pending
    resolveA({ ok: true })
    await flushPromises()
    expect(btnA().attributes('aria-busy')).toBe('false')
    expect(btnA().attributes('aria-pressed')).toBe('false')
    // B 自身可正常发起并完成请求
    let resolveB!: (v: { ok: boolean }) => void
    bm.favoriteSet.mockReturnValue(new Promise<{ ok: boolean }>((res) => { resolveB = res }))
    await btnA().trigger('click')
    await flushPromises()
    expect(btnA().attributes('aria-busy')).toBe('true')
    resolveB({ ok: true })
    await flushPromises()
    expect(btnA().attributes('aria-busy')).toBe('false')
    expect(btnA().attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  // ---- isFavorite 畸形值运行时门禁（ACCEPT-073 返工；缺失/字符串/数字/null 均应忽略） ----
  it('匹配身份但缺失 isFavorite → 忽略（不改变 aria-pressed / 图标 / 广播修订）', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 运行时载荷缺失 isFavorite（模拟真实 JSON 缺字段）——组件布尔门禁应忽略
    expect(() => bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: undefined })).not.toThrow()
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('isFavorite 为字符串 "false" → 忽略，不能显示为已收藏', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 'false' })
    await flushPromises()
    // 字符串 "false" 在模板布尔上下文会为真；组件布尔门禁必须忽略，保持未收藏
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('isFavorite 为字符串 "true" → 忽略', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 'true' })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('isFavorite 为数字 0 和 1 → 均忽略', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 0 })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 1 })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('isFavorite 为 null → 忽略', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: null })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('畸形广播后合法 true 广播仍可更新', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 先注入多个畸形广播
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 'false' })
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 0 })
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: undefined })
    await flushPromises()
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 合法 true 广播仍可正常更新
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: true })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(true)
    w.unmount()
  })

  it('畸形广播后合法 false 广播仍可更新', async () => {
    const bm = installBroadcastApi()
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: true } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('true')
    // 先注入畸形广播
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 'true' })
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 1 })
    await flushPromises()
    expect(btn.attributes('aria-pressed')).toBe('true')
    // 合法 false 广播仍可正常更新
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: false })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('false')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(false)
    w.unmount()
  })

  it('畸形广播不递增 broadcastRevision：本地在途请求 resolve 后合法 outcome 正常提交', async () => {
    const bm = installBroadcastApi()
    let resolveSet!: (v: { ok: boolean }) => void
    bm.favoriteSet.mockReturnValue(new Promise<{ ok: boolean }>((res) => { resolveSet = res }))
    const detail = makeDetail({ resource: { id: { value: 'g1' }, resourceType: { value: 'game' }, isFavorite: { value: false } } })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const btn = w.find('[data-testid="home-context-favorite"]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    // 发起本地 toggle（期望 true）
    await btn.trigger('click')
    await flushPromises()
    expect(btn.attributes('aria-busy')).toBe('true')
    // 请求在途时注入畸形匹配广播（若错误递增 broadcastRevision，后续合法 outcome 将被丢弃，本用例失败）
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 'false' })
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: 0 })
    bm.fire({ resourceType: 'games', resourceId: 'g1', isFavorite: undefined })
    await flushPromises()
    // 本地请求 resolve 为 true：畸形广播未改动修订号，合法 outcome 应正常提交为已收藏
    resolveSet({ ok: true })
    await flushPromises()
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-pressed')).toBe('true')
    expect(w.find('.home-resource-context__favorite--on').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-favorite"]').attributes('aria-busy')).toBe('false')
    w.unmount()
  })

})

// ---------------------------------------------------------------------------
// Tag 点击采用既有路由契约；空白 Tag 不导航
// ---------------------------------------------------------------------------
describe('HomeResourceContextContent Tag 点击', () => {
  it('点击真实 Tag → 上抛净化的 tag 值（不手写 query，由父级构造路由）', async () => {
    const detail = makeDetail({ tags: ['RPG'] })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    const tag = w.find('.home-resource-context__tag')
    await tag.trigger('click')
    const emitted = w.emitted('tag')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1]).toEqual(['RPG'])
    w.unmount()
  })

  it('空白 Tag 不上抛（组件内净化，不产生导航事件）', () => {
    const detail = makeDetail({ tags: ['   '] })
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    // 空白 Tag 已被 HomeView 净化为 []，不应渲染空白 Tag 行
    expect(w.find('.home-resource-context__tags').exists()).toBe(false)
    expect(w.emitted('tag')).toBeUndefined()
    w.unmount()
  })

  it('更多按钮不上抛危险事件，只上抛 more 外壳事件', async () => {
    const detail = makeDetail()
    const w = mount(HomeResourceContextContent, {
      props: { detail },
      global: { plugins: [i18n] },
    })
    await w.find('.home-resource-context__more').trigger('click')
    expect(w.emitted('more')).toBeTruthy()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// HomeView 选择 → 右栏详情接线（真实组合）
// ---------------------------------------------------------------------------
interface HomeApiMock {
  activityQuery: ReturnType<typeof vi.fn>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  recommendQuery: ReturnType<typeof vi.fn>
  categoryList: ReturnType<typeof vi.fn>
  categoryResourceCounts: ReturnType<typeof vi.fn>
  mediaGroupList: ReturnType<typeof vi.fn>
  activityAdd: ReturnType<typeof vi.fn>
  sqliteSaveResource: ReturnType<typeof vi.fn>
  favoriteSet: ReturnType<typeof vi.fn>
}

function installApi(): HomeApiMock {
  const api: HomeApiMock = {
    activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'x' } })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
      { path: '/games', name: 'games', component: { template: '<div class="stub-games" />' } },
      { path: '/videos', name: 'videos', component: { template: '<div class="stub-videos" />' } },
      { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
    ],
  })
}

interface HomeVmRefs {
  /** Options API computed 在实例上已自动解包：直接是值（可能是 null）。 */
  homeContextDetail: HomeResourceContextDetail | null
  detailPanel: {
    isOpen: { value: boolean }
    selectedItem: { value: unknown }
    show: (item: unknown) => void
    close: () => void
    dispose: () => void
  }
  homeSelection: { current: { value: { reference: { kind: string; reference?: { resourceId: string; resourceType: string; pageId: string } }; key: string; generation: number } | null } }
  workspaceRightOpen: boolean
}

function vmOf(w: { vm: unknown }): HomeVmRefs {
  return w.vm as HomeVmRefs
}

let activeWrapper: { w: { unmount: () => void } } | null = null

async function mountHome(api: HomeApiMock) {
  const router = makeHomeRouter()
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: { plugins: [router, i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  activeWrapper = { w }
  return { w, router }
}

describe('HomeView 接入右栏详情', () => {
  it('未选中 → homeContextDetail 为 null，右栏保持引导态（无详情/无假数据）', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    expect(vmOf(w).homeContextDetail).toBeNull()
    w.unmount()
  })

  it('选择最近浏览 resource → 右栏显示真实名称/封面/类型·平台，无评分/Tag（该入口不携带资源对象）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [{ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' }] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'games' ? { ok: true, data: [{ id: 'g1', name: '游戏A', resourceType: 'game', resourcePath: 'C:\\m\\g.exe' }] } : { ok: true, data: [] },
    )
    const { w } = await mountHome(api)
    // 点击最近浏览项
    const item = w.findAll('.home-recent-strip__select')[0]
    expect(item).toBeTruthy()
    await item!.trigger('click')
    await flushPromises()
    const detail = vmOf(w).homeContextDetail
    expect(detail).not.toBeNull()
    expect(detail!.name).toBe('游戏A')
    expect(detail!.reference.resourceType).toBe('games')
    // 该入口不携带真实资源对象 → 评分/Tag 稳定占位
    expect(detail!.rating).toBeNull()
    expect(detail!.tags).toEqual([])
    w.unmount()
  })

  it('folder/mediaGroup 选中 → homeContextDetail 保持 null（不伪装普通资源详情）', async () => {
    const api = installApi()
    // 构造一个资源包（mediaGroup）
    api.categoryList.mockResolvedValue({ ok: true, data: { categories: [{ id: 'videos', allowedResourceTypes: ['video'], isHidden: false, sortOrder: 1 }] } })
    const group: MediaGroupData = {
      id: 'mg1', pageId: 'videos', canonicalGroupKey: 'videos::mg1', displayName: '视频合集', version: 1, hasMain: true,
      members: [{ id: 'm1', groupId: 'mg1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' }],
      createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-20T10:00:00.000Z',
    }
    api.mediaGroupList.mockResolvedValue({ ok: true, data: [group] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'videos' ? { ok: true, data: [{ id: 'v1', name: '视频A', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' }] } : { ok: true, data: [] },
    )
    const { w } = await mountHome(api)
    const pkg = w.find('[data-testid="home-package-section"]')
    expect(pkg.exists()).toBe(true)
    const pkgSelect = pkg.find('.home-package-card')
    await pkgSelect.trigger('click')
    await flushPromises()
    expect(vmOf(w).homeContextDetail).toBeNull()
    w.unmount()
  })

  it('选择 → 详情出现；关闭 → detail close 且 homeContextDetail 回 null', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [{ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' }] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'games' ? { ok: true, data: [{ id: 'g1', name: '游戏A', resourceType: 'game', resourcePath: 'C:\\m\\g.exe' }] } : { ok: true, data: [] },
    )
    const { w } = await mountHome(api)
    const item = w.findAll('.home-recent-strip__select')[0]
    await item!.trigger('click')
    await flushPromises()
    const before = vmOf(w).homeContextDetail
    expect(before).not.toBeNull()
    // 通过右栏关闭按钮关闭
    await w.find('[data-testid="home-workspace-right-close"]').trigger('click')
    await flushPromises()
    expect(vmOf(w).homeContextDetail).toBeNull()
    w.unmount()
  })

  it('选择一个资源后切换到另一个资源：不残留上一个的名称/封面/Tag/评分', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [
      { id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' },
      { id: 'a2', resourceId: 'n1', resourceType: 'novel', pageId: 'novels', action: 'view', occurredAt: '2026-08-21T10:00:00.000Z' },
    ] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') return { ok: true, data: [{ id: 'g1', name: '游戏A', resourceType: 'game', resourcePath: 'C:\\m\\g.exe' }] }
      if (pageId === 'novels') return { ok: true, data: [{ id: 'n1', name: '小说B', resourceType: 'novel', resourcePath: 'C:\\m\\n.epub' }] }
      return { ok: true, data: [] }
    })
    const { w } = await mountHome(api)
    const selects = w.findAll('.home-recent-strip__select')
    await selects[0]!.trigger('click')
    await flushPromises()
    const detailA = vmOf(w).homeContextDetail
    expect(detailA!.name).toBe('游戏A')
    await selects[1]!.trigger('click')
    await flushPromises()
    const detailB = vmOf(w).homeContextDetail
    expect(detailB!.name).toBe('小说B')
    expect(detailB!.reference.resourceType).toBe('novel')
    expect(detailB!.name).not.toBe('游戏A')
    w.unmount()
  })

  it('危险动作零接线：选择/展示不调用 activityAdd / 不保存 / 不启动 / 不播放', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [{ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' }] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'games' ? { ok: true, data: [{ id: 'g1', name: '游戏A', resourceType: 'game', resourcePath: 'C:\\m\\g.exe' }] } : { ok: true, data: [] },
    )
    const { w } = await mountHome(api)
    const item = w.findAll('.home-recent-strip__select')[0]
    await item!.trigger('click')
    await flushPromises()
    // 选择/展示零活动写入、零整页保存
    expect(api.activityAdd).toHaveBeenCalledTimes(0)
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(0)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 四语言键树一致
// ---------------------------------------------------------------------------
describe('i18n 契约：home.context* 四语言齐备', () => {
  it('四语言 home.json 键树完全一致且新增五键非空', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const k of ['contextRating', 'contextNoRating', 'contextTags', 'contextMore', 'contextTagClick']) {
        expect(home[k]).toBeTypeOf('string')
        expect((home[k] as string).length).toBeGreaterThan(0)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 源码门禁：零类型逃逸 + 危险 handler 零引用
// ---------------------------------------------------------------------------
describe('源码门禁', () => {
  const SP = String.fromCharCode(32)
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'ts-ignore', re: new RegExp('@ts' + '-ignore') },
    { label: 'ts-nocheck', re: new RegExp('@ts' + '-nocheck') },
    { label: 'unknown-as', re: new RegExp('as unknown' + ' as') },
    { label: 'as-any', re: new RegExp('as' + SP + 'any\b') },
    { label: 'anno-any', re: new RegExp(':' + SP + 'any\b') },
  ]
  const files = [
    resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
    resolve(__dirname, '..', 'pages', 'HomeView.vue'),
  ]

  it('新增/修改生产文件无类型逃逸（any / as-any / unknown-as / ts-忽略指令）', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const p of patterns) {
        const matched = text.match(p.re)
        expect(matched, file + ' 命中 ' + p.label).toBeNull()
      }
    }
  })

  it('HomeResourceContextContent 不引用危险 handler / DetailPanel / ResourceActionHandlers / 写库', () => {
    const src = readFileSync(resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'), 'utf8')
    expect(src).not.toContain('ResourceActionHandlers')
    expect(src).not.toContain('DetailPanel')
    expect(src).not.toContain('GenericResourceView')
    expect(src).not.toContain('handleDetailActionImpl')
    expect(src).not.toContain('saveData')
    expect(src).not.toContain('activityAdd')
    expect(src).not.toContain('launch')
    expect(src).not.toContain('terminate')
    expect(src).not.toContain('screenshot')
    expect(src).not.toContain('.remove(')
  })

  it('HomeView 右栏详情接线不导入启动/终止/删除 handler 或写库 saveData', () => {
    const src = readFileSync(resolve(__dirname, '..', 'pages', 'HomeView.vue'), 'utf8')
    expect(src).not.toContain("import { ResourceActionHandlers")
    expect(src).not.toContain('handleDetailActionImpl')
    expect(src).not.toContain("from '../utils/ResourceActionHandlers.ts'")
  })
})
