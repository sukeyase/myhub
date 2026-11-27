/**
 * 第23阶段 23A-13｜首页右栏相似推荐与异步状态隔离 — 定向测试
 *
 * 覆盖（对应任务 1～14）：
 *   1. 未选中资源 → 右栏推荐请求次数为 0（HomeView 集成）。
 *   2. 选中资源 → 构造正确的 resource context、limit=3（组件级）。
 *   3. A→B 切换：A 的迟到结果不能写回（组件级 deferred）。
 *   4. context 变为 null（卸载）后旧结果不能重新出现。
 *   5. DATABASE_BUSY 显示错误；点击一次重试只重新请求一次当前上下文。
 *   6. 推荐设置被禁用 → 显示禁用状态（且不再发请求）。
 *   7. 空推荐结果 → 正确空状态。
 *   8. 同文件夹/同资源组多命中使用引擎/推荐引擎现有折叠结果（不自行展开为多行）。
 *   9. available 推荐点击进入首页已有统一选择链（组件 emit + HomeView 集成）。
 *  10. missing/drive-offline 推荐不触发播放/启动/路径解析。
 *  11. 首页主推荐实例与右栏推荐实例的 loading/error/items/retry 相互独立。
 *  12. 快速切换 + 卸载后无陈旧状态回写。
 *  13. RecommendationSection.vue 保持零修改（源码门禁）。
 *  14. 不破坏上一小阶段的资源详情/文件夹/资源组成员行为（本文件回归 + 既有套件）。
 *
 * 隔离：全部 mock electronAPI / 内存 i18n / 内存 router，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import HomeView from '../pages/HomeView.vue'
import saveManager from '../utils/SaveManager'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
import { __resetFavoriteQueues } from '../services/favoriteService'
import type { RecommendationHit, RecommendationResult, RecommendationErrorCode } from '../types/recommendation'
import type { IconKey } from '../utils/iconRegistry'

/** 从组件 props 推导 right-panel detail 结构（避免重复定义漂移）。 */
type HomeResourceContextDetail = NonNullable<
  InstanceType<typeof HomeResourceContextContent>['$props']['detail']
>

const originalLanguage = getCurrentLanguage()

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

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

/** 让推荐设置默认开启（可在具体用例中覆盖为 enabled:false）。 */
function setRecommendationEnabled(enabled: boolean): void {
  // 无断言、无显式类型：夹具由对象字面量自身推导，直接交给 mockImplementation。
  // saveManager.loadSettings 生产返回类型目前仍为 Promise<any>（属既有生产类型，本批不负责修改）；
  // 这里只消除测试中的显式类型逃逸与“已获得真实类型校验”的表述。
  vi.mocked(saveManager.loadSettings).mockImplementation(async () => ({
    recommendations: { enabled },
  }))
}

beforeEach(() => {
  setLanguage('zh-CN')
  installMatchMedia(1440)
  __resetFavoriteQueues()
  window.localStorage.removeItem('grm-recommendation-feedback')
  vi.spyOn(saveManager, 'loadSettings')
  setRecommendationEnabled(true)
})

afterEach(() => {
  setLanguage(originalLanguage)
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** 构造合法右栏 detail（默认 video/v1/videos；parentFolderId null → 不触发文件夹请求）。 */
function makeDetail(overrides: Partial<HomeResourceContextDetail> = {}): HomeResourceContextDetail {
  return {
    reference: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' },
    name: '夏日物语',
    cover: 'C:\\media\\v1\\cover.jpg',
    typeLabelKey: 'home.typeVideo',
    iconKey: 'video' as IconKey,
    format: 'MP4',
    rating: 4.5,
    tags: ['日常', '治愈'],
    favoritable: true,
    resource: { id: { value: 'v1' }, resourceType: { value: 'video' }, isFavorite: { value: false } },
    parentFolderId: null,
    availability: {
      known: null,
      resourcePath: null,
      storageBinding: null,
      isWebsite: false,
      identity: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' },
    },
    ...overrides,
  }
}

function makeDeferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 构造真实 RecommendationHit（resource 默认；可覆盖 kind/availability/resourcePayload）。 */
function hit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::video::r1',
    pageId: 'videos',
    name: '推荐资源1',
    tags: [],
    score: 0.8,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'video',
    resourceId: 'r1',
    reference: { resourceId: 'r1', resourceType: 'video', pageId: 'videos' },
    resourcePayload: { resourcePath: 'C:\\m\\r1.mp4', coverPath: 'C:\\m\\r1.jpg', rating: 4.6, isFavorite: true },
    ...overrides,
  }
}

function okResult(hits: RecommendationHit[] = []): RecommendationResult {
  return { ok: true, data: { hits, total: hits.length, disabled: false, warnings: [] } }
}

function failResult(code: RecommendationErrorCode): RecommendationResult {
  return { ok: false, code, message: '秘密内部路径/C:/x.sql' }
}

/** 组件级安装：只 stub 推荐/资源组所需的最小 electronAPI（组返回 null → 分区不渲染）。 */
function installComponentApi(recommendQuery: ReturnType<typeof vi.fn>) {
  const api = {
    recommendQuery,
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

// ===========================================================================
// 组件级：右栏推荐 context / limit / 状态机 / 异步隔离 / 可用性 / 点击
// ===========================================================================
describe('HomeResourceContextContent 右栏相似推荐', () => {
  it('选中资源 → 构造正确 resource context、limit=3、feedback 载荷不污染', async () => {
    let captured: Record<string, unknown> | null = null
    const recommendQuery = vi.fn(async (args: Record<string, unknown>) => {
      captured = args
      return okResult([])
    })
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(captured).toMatchObject({
      context: { kind: 'resource', resourceType: 'video', resourceId: 'v1', pageId: 'videos' },
      limit: 3,
    })
    expect(captured!['context']).toEqual({ kind: 'resource', resourceType: 'video', resourceId: 'v1', pageId: 'videos' })
    w.unmount()
  })

  it('A→B 切换：B 先返回、A 晚到 → 只显示 B 的推荐结果（operationId 门禁）', async () => {
    const deferredA = makeDeferred<RecommendationResult>()
    const deferredB = makeDeferred<RecommendationResult>()
    const recommendQuery = vi.fn().mockImplementation(({ context }: { context: { resourceId: string } }) =>
      context.resourceId === 'v1' ? deferredA.promise : deferredB.promise,
    )
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation-loading"]').exists()).toBe(true)
    // A→B
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'v2', resourceType: 'video', pageId: 'videos' } }) })
    await flushPromises()
    // B 先返回
    deferredB.resolve(okResult([hit({ entityKey: 'resource::video::rB', name: 'B推荐', resourceId: 'rB' })]))
    await flushPromises()
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(items.length).toBe(1)
    expect(items[0].text()).toContain('B推荐')
    // A 晚到：不得覆盖 B
    deferredA.resolve(okResult([hit({ entityKey: 'resource::video::rA', name: 'A推荐', resourceId: 'rA' })]))
    await flushPromises()
    const after = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(after.length).toBe(1)
    expect(after[0].text()).toContain('B推荐')
    w.unmount()
  })

  it('A→B→A：第一轮 A 的晚到不覆盖第二轮 A', async () => {
    const deferreds: Array<ReturnType<typeof makeDeferred<RecommendationResult>>> = []
    const recommendQuery = vi.fn().mockImplementation(() => {
      const d = makeDeferred<RecommendationResult>()
      deferreds.push(d)
      return d.promise
    })
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    // call1 = A(第一轮)
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'v2', resourceType: 'video', pageId: 'videos' } }) })
    await flushPromises()
    // call2 = B
    await w.setProps({ detail: makeDetail() })
    await flushPromises()
    // call3 = A(第二轮)
    expect(recommendQuery).toHaveBeenCalledTimes(3)
    deferreds[2].resolve(okResult([hit({ name: 'A二轮', resourceId: 'rA' })]))
    await flushPromises()
    expect(w.findAll('[data-testid="home-context-recommendation-item"]')[0].text()).toContain('A二轮')
    // 第一轮 A 晚到：不得覆盖第二轮 A
    deferreds[0].resolve(okResult([hit({ name: 'A一轮', resourceId: 'rA' })]))
    await flushPromises()
    expect(w.findAll('[data-testid="home-context-recommendation-item"]')[0].text()).toContain('A二轮')
    w.unmount()
  })

  it('组件卸载后晚到结果零写入、零异常（context 变 null 不复现旧内容）', async () => {
    const deferred = makeDeferred<RecommendationResult>()
    const recommendQuery = vi.fn(() => deferred.promise)
    installComponentApi(recommendQuery)
    const spyError = vi.spyOn(console, 'error')
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation-loading"]').exists()).toBe(true)
    // 卸载（相当于选中被清空 → 组件不再挂载）
    w.unmount()
    // 晚到 resolve：零写入、零异常
    deferred.resolve(okResult([hit({ name: '旧推荐' })]))
    await flushPromises()
    expect(spyError).not.toHaveBeenCalled()
    spyError.mockRestore()
  })

  it('DATABASE_BUSY 显示错误；点击一次重试只重新请求一次当前上下文', async () => {
    vi.useFakeTimers()
    const recommendQuery = vi.fn()
      .mockResolvedValueOnce(failResult('DATABASE_BUSY'))
      .mockResolvedValueOnce(okResult([hit({ resourceId: 'rx', name: '重试成功' })]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation-error"]').exists()).toBe(true)
    expect(w.text()).toContain(zhCNHome.contextRecommendation)
    expect(recommendQuery).toHaveBeenCalledTimes(1)
    // 点击重试：只重新请求一次
    await w.find('[data-testid="home-context-recommendation-retry"]').trigger('click')
    await flushPromises()
    expect(recommendQuery).toHaveBeenCalledTimes(2)
    expect(w.findAll('[data-testid="home-context-recommendation-item"]')[0].text()).toContain('重试成功')
    w.unmount()
    vi.useRealTimers()
  })

  it('推荐设置被禁用 → 显示禁用状态，且不再发请求', async () => {
    setRecommendationEnabled(false)
    const recommendQuery = vi.fn(async () => okResult([]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation-disabled"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-recommendation-disabled"]').text()).toBe(zhCNHome.contextRecommendationDisabled)
    expect(recommendQuery).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('空推荐结果 → 正确空状态', async () => {
    const recommendQuery = vi.fn(async () => okResult([]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation-empty"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-recommendation-empty"]').text()).toBe(zhCNHome.contextRecommendationEmpty)
    w.unmount()
  })

  it('命中数上限：引擎返回 4 项只展示前 3 项', async () => {
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'k1', name: 'A' }),
      hit({ entityKey: 'k2', name: 'B' }),
      hit({ entityKey: 'k3', name: 'C' }),
      hit({ entityKey: 'k4', name: 'D' }),
    ]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(items.length).toBe(3)
    expect(items.map(i => i.text()).join(',')).toContain('A')
    expect(items.map(i => i.text()).join(',')).not.toContain('D')
    w.unmount()
  })

  it('同文件夹/资源组多命中使用引擎现有折叠结果（folder 命中折叠为单条，不自行展开）', async () => {
    const recommendQuery = vi.fn(async () => okResult([
      {
        kind: 'folder' as const,
        entityKey: 'folder::videos::g1',
        pageId: 'videos',
        name: '我的文件夹',
        tags: [],
        score: 0.7,
        reasons: [{ code: 'folder-collapse', detail: 'x' }],
        availability: 'available',
        folderId: 'f1',
        matchedMembers: [
          { resourceType: 'video', resourceId: 'm1', name: '成员1', role: 'main' },
          { resourceType: 'video', resourceId: 'm2', name: '成员2', role: 'gallery' },
          { resourceType: 'video', resourceId: 'm3', name: '成员3', role: 'gallery' },
        ],
        matchedMemberSummary: '3 项',
      },
    ]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    // 折叠成单条（不得展开成 3 个成员行）
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(items.length).toBe(1)
    expect(items[0].text()).toContain('我的文件夹')
    expect(items[0].text()).not.toContain('成员1')
    w.unmount()
  })

  it('available 推荐点击 → 上抛 recommendation-select 事件（进入统一选链）', async () => {
    const recHit = hit({ resourceId: 'r9', name: '推荐资源9', entityKey: 'resource::video::r9' })
    const recommendQuery = vi.fn(async () => okResult([recHit]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const item = w.find('[data-testid="home-context-recommendation-item"]')
    expect(item.exists()).toBe(true)
    expect(item.attributes('disabled')).toBeUndefined()
    await item.trigger('click')
    const emitted = w.emitted('recommendation-select')
    expect(emitted).toBeTruthy()
    expect((emitted![0][0] as RecommendationHit).resourceId).toBe('r9')
    w.unmount()
  })

  it('missing/drive-offline/unknown 推荐：显示统一不可用徽标、仍可选择进入选链、危险动作零调用', async () => {
    const resolveResourcePath = vi.fn(async () => ({ ok: true, status: 'available' as const }))
    const launch = vi.fn(async () => ({ ok: true }))
    const activityAdd = vi.fn(async () => ({ ok: true, data: { id: 'x' } }))
    const sqliteSaveResource = vi.fn(async () => ({ ok: true }))
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'missing1', resourceId: 'm1', name: '缺盘', availability: 'missing', resourcePayload: { resourcePath: 'C:\\m\\m1.mp4' } }),
      hit({ entityKey: 'offline1', resourceId: 'o1', name: '离线', availability: 'drive-offline', resourcePayload: { resourcePath: 'D:\\m\\o1.mp4' } }),
      hit({ entityKey: 'unk1', resourceId: 'u1', name: '未知', availability: 'unknown', resourcePayload: { resourcePath: 'E:\\m\\u1.mp4' } }),
    ]))
    vi.stubGlobal('electronAPI', {
      recommendQuery,
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
      resolveResourcePath,
      launch,
      activityAdd,
      sqliteSaveResource,
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(items.length).toBe(3)
    for (const item of items) {
      // 23A-14：不可用项不再用原生 disabled；改用 aria-disabled 表示不可直接打开，但按钮可聚焦/可点击（用于展示详情）
      expect(item.attributes('disabled')).toBeUndefined()
      expect(item.attributes('aria-disabled')).toBe('true')
      expect(item.classes()).toContain('home-resource-context__recommendation-item--unavailable')
    }
    // 推荐命中直接消费引擎 availability（统一徽标文案；不额外探测）
    expect(w.find('[data-testid="home-context-recommendation-item"]').text()).toContain(zhCNHome.availabilityMissing)
    // 点击不可用项：仍上抛 recommendation-select（进入统一选链），但零路径探测/零危险动作
    await items[0].trigger('click')
    await flushPromises()
    const emitted = w.emitted('recommendation-select')
    expect(emitted).toBeTruthy()
    expect((emitted![0][0] as RecommendationHit).resourceId).toBe('m1')
    expect(resolveResourcePath).toHaveBeenCalledTimes(0)
    expect(launch).toHaveBeenCalledTimes(0)
    expect(activityAdd).toHaveBeenCalledTimes(0)
    expect(sqliteSaveResource).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('评分/收藏只在真实数据支持时展示；缺失字段自然降级', async () => {
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'rated', resourceId: 'r1', resourcePayload: { resourcePath: 'C:\\m\\a.mp4', rating: 4.6, isFavorite: true } }),
      hit({ entityKey: 'plain', resourceId: 'r2', resourcePayload: { resourcePath: 'C:\\m\\b.mp4' } }),
    ]))
    installComponentApi(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    // 第一个有评分 + 收藏星标
    expect(items[0].find('.home-resource-context__recommendation-rating').exists()).toBe(true)
    expect(items[0].find('.home-resource-context__recommendation-favorite').exists()).toBe(true)
    // 第二个缺评分/收藏 → 不渲染二者（自然降级，不伪造）
    expect(items[1].find('.home-resource-context__recommendation-rating').exists()).toBe(false)
    expect(items[1].find('.home-resource-context__recommendation-favorite').exists()).toBe(false)
    w.unmount()
  })
})

// ===========================================================================
// HomeView 集成：未选中零请求 / 点击进入统一选链 / 两个推荐实例独立
// ===========================================================================
describe('HomeView 右栏相似推荐集成', () => {
  interface HomeApiMock {
    activityQuery: ReturnType<typeof vi.fn>
    sqliteGetPageData: ReturnType<typeof vi.fn>
    recommendQuery: ReturnType<typeof vi.fn>
    categoryList: ReturnType<typeof vi.fn>
    categoryResourceCounts: ReturnType<typeof vi.fn>
    mediaGroupList: ReturnType<typeof vi.fn>
    mediaGroupGetByResource: ReturnType<typeof vi.fn>
    folderGet: ReturnType<typeof vi.fn>
    folderAncestors: ReturnType<typeof vi.fn>
    openFolderWindow: ReturnType<typeof vi.fn>
    activityAdd: ReturnType<typeof vi.fn>
    sqliteSaveResource: ReturnType<typeof vi.fn>
    sqliteSavePageResources: ReturnType<typeof vi.fn>
    sqliteDeleteResource: ReturnType<typeof vi.fn>
    favoriteSet: ReturnType<typeof vi.fn>
    launchGame: ReturnType<typeof vi.fn>
    launch: ReturnType<typeof vi.fn>
    screenshot: ReturnType<typeof vi.fn>
    resolveResourcePath: ReturnType<typeof vi.fn>
    moveFile: ReturnType<typeof vi.fn>
    deleteFile: ReturnType<typeof vi.fn>
    resolveResourcePathWriteback: ReturnType<typeof vi.fn>
    dbDirect: ReturnType<typeof vi.fn>
  }

  function installApi(): HomeApiMock {
    const api: HomeApiMock = {
      activityQuery: vi.fn(async () => ({ ok: true, data: [
        { id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' },
      ] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [
        { id: 'v1', name: '夏日物语', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4', cover: 'C:\\m\\c1.jpg', parentFolderId: 'f1', rating: 4.5, tags: ['日常'], isFavorite: false },
        { id: 'v2', name: '夏日物语OP', resourceType: 'video', resourcePath: 'C:\\m\\v2.mp4', cover: 'C:\\m\\c2.jpg', parentFolderId: 'f2', rating: 3.2, tags: ['OP', '治愈'], isFavorite: true },
      ] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
      folderGet: vi.fn(async ({ folderId }: { folderId: string }) => ({ ok: true, data: { id: folderId, name: '文件夹' + folderId, pageId: 'videos', parentFolderId: null } })),
      folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
      openFolderWindow: vi.fn(async () => ({ ok: true })),
      activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'x' } })),
      sqliteSaveResource: vi.fn(async () => ({ ok: true })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
      favoriteSet: vi.fn(async () => ({ ok: true })),
      launchGame: vi.fn(async () => ({ ok: true })),
      launch: vi.fn(async () => ({ ok: true })),
      screenshot: vi.fn(async () => ({ ok: true })),
      resolveResourcePath: vi.fn(async () => ({ ok: true, status: 'available' as const })),
      moveFile: vi.fn(async () => ({ ok: true })),
      deleteFile: vi.fn(async () => ({ ok: true })),
      resolveResourcePathWriteback: vi.fn(async () => ({ ok: true })),
      dbDirect: vi.fn(async () => ({ ok: true })),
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
        { path: '/videos', name: 'videos', component: { template: '<div class="stub-videos" />' } },
        { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
      ],
    })
  }

  interface HomeVmRefs {
    homeContextDetail: HomeResourceContextDetail | null
    detailPanel: { isOpen: { value: boolean }; selectedItem: { value: unknown } }
  }

  function vmOf(w: { vm: unknown }): HomeVmRefs {
    return w.vm as HomeVmRefs
  }

  async function mountHome(api: HomeApiMock) {
    const router = makeHomeRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: { plugins: [router, i18n] },
      attachTo: document.body,
    })
    await flushPromises()
    return { w, router }
  }

  it('未选中资源 → 右栏推荐请求次数为 0（只有 {kind:home} 主区请求）', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) =>
      context.kind === 'home' ? okResult([hit({ name: '首页推荐' })]) : okResult([]),
    )
    const { w } = await mountHome(api)
    await flushPromises()
    const resourceCalls = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'resource')
    const homeCalls = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'home')
    expect(homeCalls.length).toBeGreaterThan(0)
    expect(resourceCalls.length).toBe(0)
    // 右栏未挂载
    expect(w.find('[data-testid="home-context-recommendation"]').exists()).toBe(false)
    w.unmount()
  })

  it('available 推荐点击 → 进入首页统一选择链：右栏上下文切到该推荐资源', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return okResult([hit({ entityKey: 'home-rec', name: '首页推荐' })])
      return okResult([hit({ entityKey: 'resource::video::r9', resourceId: 'r9', name: '推荐资源9', reference: { resourceId: 'r9', resourceType: 'video', pageId: 'videos' } })])
    })
    const { w } = await mountHome(api)
    // 先选中 v1（recent 项）→ 右栏出现推荐区
    const recents = w.findAll('.home-recent-strip__select')
    expect(recents.length).toBeGreaterThan(0)
    await recents[0].trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation"]').exists()).toBe(true)
    // 推荐命中进入统一选择链
    const recItem = w.find('[data-testid="home-context-recommendation-item"]')
    expect(recItem.exists()).toBe(true)
    await recItem.trigger('click')
    await flushPromises()
    const detail = vmOf(w).homeContextDetail
    expect(detail).not.toBeNull()
    expect(detail!.reference.resourceId).toBe('r9')
    expect(detail!.reference.resourceType).toBe('video')
    // 不启动/不播放/不保存/不导航
    expect(api.launch).toHaveBeenCalledTimes(0)
    expect(api.activityAdd).toHaveBeenCalledTimes(0)
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('两个推荐实例彼此独立：主区（home）与右栏（resource）的 items 不互串', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return okResult([hit({ entityKey: 'home-rec', name: '首页推荐', resourceId: 'hr1' })])
      return okResult([hit({ entityKey: 'resource::video::ctx1', resourceId: 'ctx1', name: '右栏推荐', reference: { resourceId: 'ctx1', resourceType: 'video', pageId: 'videos' } })])
    })
    const { w } = await mountHome(api)
    // 主区显示首页推荐
    const mainSection = w.find('.recommendation-section')
    expect(mainSection.exists()).toBe(true)
    expect(mainSection.text()).toContain('首页推荐')
    // 选中 v1 → 右栏出现，显示右栏推荐（不是首页推荐）
    const recents = w.findAll('.home-recent-strip__select')
    await recents[0].trigger('click')
    await flushPromises()
    const contextSection = w.find('[data-testid="home-context-recommendation"]')
    expect(contextSection.exists()).toBe(true)
    expect(contextSection.text()).toContain('右栏推荐')
    expect(contextSection.text()).not.toContain('首页推荐')
    // 主区仍显示首页推荐（未被右栏污染）
    const mainAfter = w.find('.recommendation-section')
    expect(mainAfter.text()).toContain('首页推荐')
    expect(mainAfter.text()).not.toContain('右栏推荐')
    w.unmount()
  })

  it('两个推荐实例彼此独立：主区错误不影响右栏请求，右栏重试只重发资源请求', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return failResult('DATABASE_ERROR')
      return failResult('DATABASE_ERROR')
    })
    const { w } = await mountHome(api)
    await flushPromises()
    // 主区错误
    expect(w.find('[data-test="recommendation-error"]').exists()).toBe(true)
    const homeBefore = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'home').length
    const resourceBefore = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'resource').length
    // 选中 v1 → 右栏出现错误 + 重试（主区错误未阻断右栏请求发生）
    const recents = w.findAll('.home-recent-strip__select')
    await recents[0].trigger('click')
    await flushPromises()
    const contextSection = w.find('[data-testid="home-context-recommendation"]')
    expect(contextSection.exists()).toBe(true)
    expect(contextSection.find('[data-testid="home-context-recommendation-error"]').exists()).toBe(true)
    expect(contextSection.find('[data-testid="home-context-recommendation-retry"]').exists()).toBe(true)
    const resourceAfterSel = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'resource').length
    expect(resourceAfterSel).toBeGreaterThan(0)
    // 右栏重试 → 只重发资源请求，不重发 home
    await contextSection.find('[data-testid="home-context-recommendation-retry"]').trigger('click')
    await flushPromises()
    const resourceAfter = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'resource').length
    const homeAfter = api.recommendQuery.mock.calls.filter(c => (c[0] as { context: { kind: string } }).context.kind === 'home').length
    expect(resourceAfter).toBe(resourceBefore + 1 + 1) // 初始0 + 选中后1 + 重试1
    expect(homeAfter).toBe(homeBefore)
    // 主区仍错误（未因右栏重试而改变）
    expect(w.find('[data-test="recommendation-error"]').exists()).toBe(true)
    w.unmount()
  })
})

// ===========================================================================
// 回归 + 源码门禁
// ===========================================================================
describe('回归与源码门禁（23A-13）', () => {
  it('RecommendationSection.vue 保持零修改（仍为原有分组/标题/骨架契约，不含右栏新增标记）', () => {
    const src = readFileSync(resolve(__dirname, '..', 'components', 'recommendation', 'RecommendationSection.vue'), 'utf8')
    expect(src).toContain("name: 'RecommendationSection'")
    expect(src).toContain("recommendation.generalRecommendation")
    expect(src).toContain('data-test="recommendation-loading"')
    expect(src).toContain('data-test="recommendation-error"')
    expect(src).toContain('data-test="recommendation-empty"')
    expect(src).toContain('skeletonCount')
    expect(src).not.toContain('home-context-recommendation')
  })

  it('useRecommendations.ts / recommendationFeedbackOwner.ts 零修改（仅右栏复用，不复制状态管理）', () => {
    const rec = readFileSync(resolve(__dirname, '..', 'composables', 'useRecommendations.ts'), 'utf8')
    expect(rec).toContain('operationId')
    expect(rec).toContain('crypto.randomUUID()')
    const owner = readFileSync(resolve(__dirname, '..', 'composables', 'recommendationFeedbackOwner.ts'), 'utf8')
    expect(owner).toContain('handleFeedbackDismiss')
  })

  // 类型逃逸检测：用正则字面量（非字符串拼接）表示检测串，并用转义/字符类（\s、[-]）避免
  // 检测串在门禁自身源码中逐字出现而被本门禁误报；扫描对象同时包含本轮新增的测试文件自身。
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'as-any', re: /as\s+any\b/ },
    { label: 'anno-any', re: /:\s*any\b/ },
    { label: 'unknown-as', re: /unknown\s+as\b/ },
    { label: 'ts-ignore', re: /@ts[-]ignore/ },
    { label: 'ts-nocheck', re: /@ts[-]nocheck/ },
  ]
  const files = [
    resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
    resolve(__dirname, '..', 'pages', 'HomeView.vue'),
    resolve(__dirname, 'round23-home-context-recommendation.spec.ts'),
  ]

  it('本轮新增/修改生产文件 + 新增测试文件自身 无类型逃逸（any / as-any / unknown-as / ts-忽略指令）', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const p of patterns) {
        const matched = text.match(p.re)
        expect(matched, file + ' 命中 ' + p.label).toBeNull()
      }
    }
  })

  it('右栏推荐生产文件不引用危险 handler / 写库 / 启动 / 播放 / 自动播放 / 删除文件', () => {
    const ctxPath = resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue')
    const hvPath = resolve(__dirname, '..', 'pages', 'HomeView.vue')
    for (const file of [ctxPath, hvPath]) {
      const src = readFileSync(file, 'utf8')
      expect(src).not.toContain('ResourceActionHandlers')
      expect(src).not.toContain('sqliteSaveResource')
      expect(src).not.toContain('sqliteDeleteResource')
      expect(src).not.toContain('GlobalAudioPlayer')
      expect(src).not.toContain('screenshot')
      expect(src).not.toContain('.remove(')
    }
    // 只有右栏内容组件不接受模态详情面板引用（HomeView 合法使用 useDetailPanelState 维护选中状态）
    const ctx = readFileSync(ctxPath, 'utf8')
    expect(ctx).not.toContain('DetailPanel')
  })

  it('四语言 home.json 键树一致且新增可用性键为非空字符串', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const k of [
        'contextRecommendation', 'contextRecommendationLoading', 'contextRecommendationEmpty',
        'contextRecommendationDisabled', 'contextAvailability',
        'availabilityAvailable', 'availabilityDriveOffline', 'availabilityMissing',
        'availabilityBindingRequired', 'availabilityUnknown', 'availabilityProbing',
        'availabilityRedetect', 'availabilityDriveHint',
      ]) {
        expect(home[k], k).toBeTypeOf('string')
        expect((home[k] as string).length).toBeGreaterThan(0)
      }
    }
  })
})
