/**
 * 第23阶段 23C 批 2｜分类中心工作区外壳与数据加载状态收口 — 定向测试
 *
 * 覆盖（对应任务要求）：
 *  1. 首次加载显示 loading。
 *  2. 成功非空进入 loaded。
 *  3. 成功全空进入 emptyAll。
 *  4. 首次失败且无旧数据进入 listError。
 *  5. 已有列表时刷新失败仍保留旧列表。
 *  6. 未知计数显示占位符而不是 0。
 *  7. 真实计数 0 仍正确显示 0。
 *  8. 任意计数未知时显示 countsUnknown。
 *  9. 全部计数已知时不显示 countsUnknown。
 * 10. 右栏在未选分类阶段显示稳定引导态。
 * 11. 现有卡片和操作按钮仍可达（工作区封装不吞能力）。
 * 12. HomeView 收到 categories-changed 后防抖刷新主要分类入口。
 * 13. 连续多个广播合并刷新，不产生重复请求风暴。
 * 14. 重复挂载或刷新不累积订阅。
 * 15. 卸载后注销监听，晚到结果不写回。
 * 16. 首页重载失败保留旧分类入口。
 * 17. 三栏工作区和工具行槽位的真实组件契约。
 *
 * 全部测试只访问 mock electronAPI / 内存 i18n / memory router，不访问真实 SaveData。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setLanguage } from '../locales'
import i18n from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoriesChangedPayload,
} from '../types/category'
import { useCategories, normalizeCategoryCount } from '../composables/useCategories'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import HomeView from '../pages/HomeView.vue'
import { requireTeleportedMenu } from './helpers'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

const CUSTOM_ID = 'custom-1234567890-deadbeef'
const CUSTOM_B = 'custom-9999999999-aaaaaaaa'

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '', color: '', description: name + '描述',
    allowedResourceTypes: [id === 'audio' ? 'audio' : 'games'], sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}

function customCat(overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '', color: '#5285e0',
    description: '', allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 2,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}

function baseCategories(): CategoryRecord[] {
  return [systemCat('games', '游戏', 1), systemCat('videos', '电影', 2), customCat()]
}

function okList(categories: CategoryRecord[]) {
  return { ok: true as const, data: { categories } }
}

function okCounts(counts: Record<string, number>) {
  return { ok: true as const, data: { counts } }
}

let lastBroadcast: ((p: CategoriesChangedPayload) => void) | null = null

function makeApi(categories: CategoryRecord[] = baseCategories(), counts: Record<string, number> = { games: 12, videos: 3, [CUSTOM_ID]: 5 }) {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(async () => okList(categories)),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(async () => okCounts(counts)),
    categoryUpdate: vi.fn<() => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(async () => ({ ok: true, data: { category: customCat({ version: 3 }) } })),
    categoryReorder: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(async () => okList(categories)),
    categoryResetSystem: vi.fn<() => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(async () => ({ ok: true, data: { category: systemCat('games', '游戏', 1) } })),
    categoryDelete: vi.fn<() => Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>>>(async () => ({ ok: true, data: { removedMembers: 5, removedPending: 0 } })),
    categoryGet: vi.fn<() => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(async () => ({ ok: true, data: { category: customCat({ version: 3 }) } })),
    onCategoriesChanged: vi.fn<(cb: (p: CategoriesChangedPayload) => void) => () => void>((cb) => {
      lastBroadcast = cb
      return () => { lastBroadcast = null }
    }),
  }
  return api
}

function makeRouter(): Router {
  const stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: stub },
      { path: '/games', name: 'games', component: stub },
      { path: '/videos', name: 'videos', component: stub },
      { path: '/category-center', name: 'category-center', component: stub },
      { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ],
  })
}

async function mountView(api = makeApi()) {
  ;(window as { electronAPI?: unknown }).electronAPI = api
  const router = makeRouter()
  await router.push({ name: 'category-center' })
  await router.isReady()
  const w = mount(CategoryCenterView, {
    global: { plugins: [router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router, api }
}

/** 打开指定文本分类下的“更多”菜单并返回浮层（批 3 返工后 Teleport 到 document.body）。 */
async function openCardMenu(w: Awaited<ReturnType<typeof mountView>>['w'], text: string) {
  const card = w.findAll('.category-card').find((c) => c.text().includes(text))!
  await card.find('[data-testid="category-more-trigger"]').trigger('click')
  await flushPromises()
  // ACCEPT-112 P1 返工：浮层不再是卡片后代，返回 body 直挂的浮层 wrapper（断言语义不变）
  return requireTeleportedMenu()
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  lastBroadcast = null
  document.body.innerHTML = ''
})

describe('23C 批 2｜useCategories 互斥状态机', () => {
  it('首次加载进行中 → loading', async () => {
    const api = makeApi()
    let resolveList!: (v: unknown) => void
    api.categoryList.mockImplementationOnce(() => new Promise((res) => { resolveList = res }))
    vi.stubGlobal('electronAPI', api)
    const store = useCategories()
    expect(store.status.value).toBe('loading')
    const p = store.load()
    await flushPromises()
    expect(store.loading.value).toBe(true)
    expect(store.status.value).toBe('loading')
    resolveList(okList(baseCategories()))
    await p
    expect(store.status.value).toBe('loaded')
    store.dispose()
  })

  it('成功非空 → loaded', async () => {
    vi.stubGlobal('electronAPI', makeApi())
    const store = useCategories()
    await store.load()
    expect(store.status.value).toBe('loaded')
    expect(store.categories.value.length).toBe(3)
    store.dispose()
  })

  it('成功且系统/自定义均为空 → emptyAll', async () => {
    vi.stubGlobal('electronAPI', makeApi([], {}))
    const store = useCategories()
    await store.load()
    expect(store.status.value).toBe('emptyAll')
    expect(store.categories.value.length).toBe(0)
    store.dispose()
  })

  it('首次失败且无历史数据 → listError（可重试）', async () => {
    const api = makeApi()
    api.categoryList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    vi.stubGlobal('electronAPI', api)
    const store = useCategories()
    await store.load()
    expect(store.status.value).toBe('listError')
    expect(store.loadError.value).toBe('DATABASE_ERROR')
    expect(store.categories.value.length).toBe(0)
    store.dispose()
  })

  it('已有列表时刷新失败仍保留旧列表（不切换成 listError/emptyAll）', async () => {
    vi.useFakeTimers()
    try {
      const api = makeApi()
      vi.stubGlobal('electronAPI', api)
      const store = useCategories()
      await store.load()
      expect(store.status.value).toBe('loaded')
      api.categoryList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      store.scheduleReload()
      await vi.advanceTimersByTimeAsync(350)
      expect(store.status.value).toBe('loaded')
      expect(store.categories.value.length).toBe(3)
      expect(store.reloadFailed.value).toBe(true)
      store.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('23C 批 2｜useCategories 计数纪律（unknown 与真实 0 区分）', () => {
  it('normalizeCategoryCount：仅接受有限非负数字，其余 null', () => {
    expect(normalizeCategoryCount(7)).toBe(7)
    expect(normalizeCategoryCount(0)).toBe(0)
    expect(normalizeCategoryCount(-1)).toBeNull()
    expect(normalizeCategoryCount(Number.NaN)).toBeNull()
    expect(normalizeCategoryCount(Number.POSITIVE_INFINITY)).toBeNull()
    expect(normalizeCategoryCount('5')).toBeNull()
    expect(normalizeCategoryCount(null)).toBeNull()
    expect(normalizeCategoryCount(undefined)).toBeNull()
  })

  it('未知计数 → countOf 返回 null（占位），不猜 0', async () => {
    // CUSTOM_ID 缺少权威计数
    vi.stubGlobal('electronAPI', makeApi(baseCategories(), { games: 12, videos: 3 }))
    const store = useCategories()
    await store.load()
    expect(store.countOf(CUSTOM_ID)).toBeNull()
    expect(store.countsUnknown.value).toBe(true)
    store.dispose()
  })

  it('真实计数 0 → countOf 返回 0（非 unknown）', async () => {
    vi.stubGlobal('electronAPI', makeApi(baseCategories(), { games: 12, videos: 3, [CUSTOM_ID]: 0 }))
    const store = useCategories()
    await store.load()
    expect(store.countOf(CUSTOM_ID)).toBe(0)
    expect(store.countsUnknown.value).toBe(false)
    store.dispose()
  })

  it('多分类部分未知 → countsUnknown=true', async () => {
    vi.stubGlobal('electronAPI', makeApi(baseCategories(), { games: 12 }))
    const store = useCategories()
    await store.load()
    expect(store.countsUnknown.value).toBe(true)
    store.dispose()
  })

  it('全部权威计数返回 → countsUnknown=false', async () => {
    vi.stubGlobal('electronAPI', makeApi(baseCategories(), { games: 12, videos: 3, [CUSTOM_ID]: 5 }))
    const store = useCategories()
    await store.load()
    expect(store.countsUnknown.value).toBe(false)
    store.dispose()
  })

  it('刷新失败（计数源失败）不把旧权威计数覆盖为未知或 0', async () => {
    vi.useFakeTimers()
    try {
      const aCat = customCat({ id: 'custom-1111111111-11111111', displayName: 'A' })
      const api = makeApi([aCat], { [aCat.id]: 5 })
      vi.stubGlobal('electronAPI', api)
      const store = useCategories()
      await store.load()
      expect(store.countOf(aCat.id)).toBe(5)

      // 刷新：列表成功（新增 B），计数接口失败
      const bCat = customCat({ id: CUSTOM_B, displayName: 'B' })
      api.categoryList.mockResolvedValueOnce(okList([aCat, bCat]))
      api.categoryResourceCounts.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      store.scheduleReload()
      await vi.advanceTimersByTimeAsync(350)
      expect(store.countOf(aCat.id)).toBe(5) // 旧权威计数保留，不覆盖成 0/null
      expect(store.countOf(bCat.id)).toBeNull() // 新分类无权威计数 → 未知
      expect(store.countsUnknown.value).toBe(true)
      expect(store.status.value).toBe('loaded')
      store.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('23C 批 2｜CategoryCenterView 工作区外壳与加载状态', () => {
  it('未知计数显示占位符而不是 0，且显示 countsUnknown 提示条', async () => {
    const api = makeApi(baseCategories(), { games: 12, videos: 3 })
    const { w } = await mountView(api)
    const customCard = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    const countEl = customCard.find('.category-card-count')
    expect(countEl.attributes('data-count-unknown')).toBe('true')
    expect(countEl.text()).toBe(i18n.global.t('categories.center.countUnknown'))
    expect(countEl.text()).not.toContain('0')
    expect(w.find('[data-testid="category-counts-unknown"]').exists()).toBe(true)
    w.unmount()
  })

  it('真实计数 0 仍正确显示 0，且不显示 countsUnknown', async () => {
    const api = makeApi(baseCategories(), { games: 12, videos: 3, [CUSTOM_ID]: 0 })
    const { w } = await mountView(api)
    const customCard = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    const countEl = customCard.find('.category-card-count')
    expect(countEl.attributes('data-count-unknown')).toBe('false')
    expect(countEl.text()).toContain('0 项资源')
    expect(w.find('[data-testid="category-counts-unknown"]').exists()).toBe(false)
    w.unmount()
  })

  it('右栏在未选分类阶段显示稳定引导态', async () => {
    const { w } = await mountView()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    const guide = w.find('[data-testid="category-workspace-right-guide"]')
    expect(guide.exists()).toBe(true)
    expect(guide.text()).toContain(i18n.global.t('categories.center.workspaceRightGuide'))
    w.unmount()
  })

  it('右栏关闭控件达到 44px 且位于检查器标题操作区，点击后仅关闭右栏', async () => {
    const { w } = await mountView()
    await w.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    const close = w.find('[data-testid="category-workspace-right-close"]')
    expect(close.exists()).toBe(true)
    expect(close.attributes('aria-label')).toBe(i18n.global.t('categories.center.workspaceRightClose'))

    const context = w.find('.category-center-workspace__context')
    expect(context.classes()).toContain('resource-context-panel')
    expect(context.find('.resource-context-panel__header').element.parentElement).toBe(context.element)
    expect(context.find('.resource-context-panel__content').element.parentElement).toBe(context.element)
    expect(context.find('.resource-context-panel__footer').exists()).toBe(false)
    expect(close.element.closest('.resource-context-panel__actions')).not.toBeNull()
    expect(close.element.closest('.resource-context-panel__header')).toBe(context.find('.resource-context-panel__header').element)

    const src = readFileSync(resolve(process.cwd(), 'src/components/category/center/CategoryCenterWorkspace.vue'), 'utf8')
    expect(src).toContain('width: 44px;')
    expect(src).toContain('height: 44px;')
    expect(src).toContain('<template #actions>')
    expect(src).toContain('.category-center-workspace__context :deep(.resource-context-panel__header)')
    expect(src).toContain('.category-center-workspace__context.resource-context-panel')
    expect(src).not.toContain('.category-center-workspace__context :deep(.resource-context-panel) {')
    expect(src).toContain('position: sticky;')
    expect(src).toContain('display: flex;')
    expect(src).toContain('flex-direction: column;')
    expect(src).toContain('overflow-y: auto;')
    expect(src).toContain('scrollbar-gutter: stable;')

    await close.trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    w.unmount()
  })

  it('现有卡片和操作按钮仍可达（工作区封装不吞能力；批 3 卡面 + 更多菜单同批）', async () => {
    const { w } = await mountView()
    expect(w.findAll('.category-card').length).toBeGreaterThanOrEqual(3)
    // 每张卡都保留“进入资源”主要动作（显式按钮）
    expect(w.findAll('.category-action-enter').length).toBeGreaterThanOrEqual(3)
    // 系统卡菜单无删除项；自定义卡菜单有删除危险项
    const systemCard = await openCardMenu(w, '游戏')
    expect(systemCard.find('[data-action-id="delete"]').exists()).toBe(false)
    await systemCard.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    const customCard = await openCardMenu(w, '我的合集')
    expect(customCard.find('[data-action-id="delete"]').exists()).toBe(true)
    const createBtn = w.get('.app-page-header__actions button.fun-button--primary.fun-button--solid')
    expect(createBtn.text()).toBe('新建分类')
    await createBtn.trigger('click')
    expect(w.find('.category-dialog-overlay').exists()).toBe(true)
    w.unmount()
  })

  it('三栏工作区与工具行真实控件契约（批 4：范围 chips + 名称搜索可用）', async () => {
    const { w } = await mountView()
    expect(w.find('.adaptive-workspace-shell').exists()).toBe(true)
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    // 范围组：四个范围 chip 全部存在、可交互（不再是非交互占位）
    expect(w.find('[data-testid="category-scope"]').exists()).toBe(true)
    for (const scope of ['all', 'system', 'custom', 'hidden']) {
      const chip = w.find('[data-testid="category-scope-' + scope + '"]')
      expect(chip.exists()).toBe(true)
      expect(chip.attributes('aria-disabled')).toBeUndefined()
    }
    expect(w.find('[data-testid="category-scope-all"]').attributes('aria-pressed')).toBe('true')
    // 搜索输入：真实输入框，可聚焦可输入
    const searchInput = w.find('[data-testid="category-search-input"]')
    expect(searchInput.exists()).toBe(true)
    expect(searchInput.attributes('aria-disabled')).toBeUndefined()
    expect(w.get('.app-page-header__actions button.fun-button--primary.fun-button--solid').text()).toBe('新建分类')
    w.unmount()
  })
})

describe('23C 批 2｜HomeView 订阅 categories-changed', () => {
  function makeCategory(partial: Partial<CategoryRecord> & { id: string }): CategoryRecord {
    return {
      kind: partial.kind ?? 'custom',
      displayName: partial.displayName ?? ('分类-' + partial.id),
      icon: partial.icon ?? 'folder',
      color: partial.color ?? '#000000',
      description: partial.description ?? '',
      allowedResourceTypes: partial.allowedResourceTypes ?? [],
      parentId: partial.parentId ?? null,
      sortOrder: partial.sortOrder ?? 0,
      isHidden: partial.isHidden ?? false,
      version: partial.version ?? 1,
      createdAt: partial.createdAt ?? '2026-01-01T00:00:00.000Z',
      updatedAt: partial.updatedAt ?? '2026-01-01T00:00:00.000Z',
      ...partial,
    }
  }

  let homeBroadcast: ((p: CategoriesChangedPayload) => void) | null = null

  function installHomeApi(categories: CategoryRecord[], counts: Record<string, number>) {
    const api = {
      categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(async () => okList(categories)),
      categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(async () => okCounts(counts)),
      onCategoriesChanged: vi.fn<(cb: (p: CategoriesChangedPayload) => void) => () => void>((cb) => {
        homeBroadcast = cb
        return () => { homeBroadcast = null }
      }),
      activityAdd: vi.fn(async () => ({ ok: true, data: { id: 1 } })),
      resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: '/' })),
      openVideoWindow: vi.fn(),
      launchGame: vi.fn(),
      sqliteSaveResource: vi.fn(),
      activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    }
    vi.stubGlobal('electronAPI', api)
    return api
  }

  function makeCategoryRouter(): Router {
    const stub = { template: '<div />' }
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: stub },
        { path: '/search', name: 'search', component: stub },
        { path: '/category-center', name: 'category-center', component: stub },
        { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
        ...['games', 'videos'].map((id) => ({ path: '/' + id, name: id, component: stub })),
      ],
    })
  }

  async function mountHome() {
    const router = makeCategoryRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: {
        plugins: [router, i18n],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
      attachTo: document.body,
    })
    await flushPromises()
    return { w, router }
  }

  it('收到 categories-changed 后防抖刷新主要分类入口', async () => {
    vi.useFakeTimers()
    try {
      const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
      const api = installHomeApi([games], { games: 3 })
      const { w } = await mountHome()
      const listBefore = api.categoryList.mock.calls.length
      const countsBefore = api.categoryResourceCounts.mock.calls.length
      expect(listBefore).toBeGreaterThanOrEqual(1)
      homeBroadcast!({ changeType: 'update' })
      await flushPromises()
      expect(api.categoryList.mock.calls.length).toBe(listBefore) // 防抖未到
      await vi.advanceTimersByTimeAsync(310)
      expect(api.categoryList.mock.calls.length).toBe(listBefore + 1) // 防抖后刷新（仅主要分类入口）
      expect(api.categoryResourceCounts.mock.calls.length).toBe(countsBefore + 1)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('连续多个广播合并刷新，不产生重复请求风暴', async () => {
    vi.useFakeTimers()
    try {
      const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
      const api = installHomeApi([games], { games: 3 })
      const { w } = await mountHome()
      const listBefore = api.categoryList.mock.calls.length
      expect(listBefore).toBeGreaterThanOrEqual(1)
      homeBroadcast!({ changeType: 'update' })
      homeBroadcast!({ changeType: 'create' })
      homeBroadcast!({ changeType: 'reorder' })
      await flushPromises()
      expect(api.categoryList.mock.calls.length).toBe(listBefore)
      await vi.advanceTimersByTimeAsync(310)
      expect(api.categoryList.mock.calls.length).toBe(listBefore + 1) // 三次广播合并为一次刷新
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('重复挂载/刷新不累积订阅', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = installHomeApi([games], { games: 3 })
    const { w } = await mountHome()
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    w.unmount()
    // 退订函数已返回（是函数）
    expect(typeof api.onCategoriesChanged.mock.results[0].value).toBe('function')
    // 再次挂载 → 新订阅（不累积旧监听）
    const second = await mountHome()
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(2)
    second.w.unmount()
  })

  it('卸载后注销监听，晚到结果不写回', async () => {
    vi.useFakeTimers()
    try {
      const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
      const api = installHomeApi([games], { games: 3 })
      const { w } = await mountHome()
      const listBefore = api.categoryList.mock.calls.length
      expect(listBefore).toBeGreaterThanOrEqual(1)
      const handler = api.onCategoriesChanged.mock.calls[0][0]
      w.unmount()
      expect(homeBroadcast).toBeNull() // 退订已执行
      // 晚到广播被 alive 门禁拦截：不再触发刷新
      handler({ changeType: 'update' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(310)
      expect(api.categoryList.mock.calls.length).toBe(listBefore)
    } finally {
      vi.useRealTimers()
    }
  })

  it('首页重载失败保留旧分类入口（计数源失败不把入口清空）', async () => {
    vi.useFakeTimers()
    try {
      const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
      const api = installHomeApi([games], { games: 3 })
      const { w } = await mountHome()
      const listBefore = api.categoryList.mock.calls.length
      expect(listBefore).toBeGreaterThanOrEqual(1)
      // 重载：列表成功但计数源失败 → 分类入口保留，计数未知
      api.categoryResourceCounts.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      homeBroadcast!({ changeType: 'update' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(310)
      expect(w.findAll('[data-category-id="games"]').length).toBeGreaterThan(0)
      expect(w.text()).toContain('游戏')
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('首页广播刷新 categoryList 失败仍保留旧分类入口（P1-1 修复）', async () => {
    vi.useFakeTimers()
    try {
      const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
      const api = installHomeApi([games], { games: 3 })
      const { w } = await mountHome()
      const listBefore = api.categoryList.mock.calls.length
      expect(listBefore).toBeGreaterThanOrEqual(1)
      // 广播后 categoryList ok:false → 保留式刷新失败：旧入口保留，非阻断
      api.categoryList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      homeBroadcast!({ changeType: 'update' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(310)
      expect(w.findAll('[data-category-id="games"]').length).toBeGreaterThan(0)
      expect(w.text()).toContain('游戏')
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
