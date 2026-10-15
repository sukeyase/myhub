/**
 * Round 23C 批 7｜右栏分类上下文摘要 + 子分类区 + 代表资源懒加载 — 定向测试
 *
 * 覆盖（对应任务要求 1～26）：
 *  1. 未选择分类时显示引导态且零 categoryMembersHydrate 请求。
 *  2. 选择 custom 分类后显示真实摘要、数量和完整编辑入口。
 *  3. 选择 system 分类时只显示允许的受限配置入口。
 *  4. 直属数量未知时显示占位（绝不显示 0）。
 *  5. 当前分类的（后代）子分类按真实层级与顺序显示。
 *  6. 点击子分类进入正确 category-detail。
 *  7. 三层结构可达，不制造第四层。
 *  8. 无子分类时显示稳定空态。
 *  9. 选择后才调用 categoryMembersHydrate。
 * 10. 同一有效会话重复触发至多一发请求。
 * 11. 请求使用小额 limit，不读取整个分类。
 * 12. A pending、B 先完成、A 晚到时只显示 B。
 * 13. A→B→C 连续切换只提交 C。
 * 14. 卸载后晚到结果零写入。
 * 15. 分类切换后旧资源、旧错误和旧选中高亮全部清除。
 * 16. 加载失败显示错误空态；重试成功后恢复。
 * 17. 无成员显示真实空态且不创建假封面。
 * 18. 孤儿或身份不匹配成员按现有 hydrate 纪律拒绝。
 * 19. 缺盘或不可用资源仍保留名称，并呈现不可用状态。
 * 20. 单击代表资源只选中高亮，不调用播放/阅读/打开/启动入口。
 * 21. “查看全部”进入当前 category-detail。
 * 22. 当前分类 delete 广播后右栏退回引导态。
 * 23. 旧分类 members/delete 广播不影响当前分类。
 * 24. 多次切换不叠加 onCategoriesChanged 订阅，卸载后释放。
 * 25. 四语言新增键树一致且真实 DOM 可访问名称正确。
 * 26. 所有 timer、订阅和异步会话结束后无泄漏。
 * 27. 成功 facet 为原生可聚焦按钮；loading/error/empty/count=0 不可点击。
 * 28. 系统与自定义分类 Tag 点击均同时保留 categoryIds 和真实 Tag。
 * 29. 分类切换同一轮内旧按钮事件与晚到 facet 均不能导航。
 *
 * ACCEPT-121 返工补充：
 *  - 阻断一：摘要直属数量随 props.count 与语言切换响应更新（6 例）。
 *  - 阻断二：真实 root router-view 验证选中停留与进入资源分离（6 例）。
 *
 * 夹具纪律：custom id 全部满足 ^custom-[0-9]{10,16}-[0-9a-f]{8}$；真实挂载组件驱动事件。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage, getCurrentLanguage } from '../locales'
import i18n from '../locales'
import zhCN from '../locales/zh-CN/categories.json'
import zhTW from '../locales/zh-TW/categories.json'
import enCategories from '../locales/en/categories.json'
import jaCategories from '../locales/ja/categories.json'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryMembersListInput,
  CategoryMembersHydrateResult,
  CategoryHydratedMemberItem,
  CategoriesChangedPayload,
  CategoryTagFacet,
  CategoryTagFacetsResult,
} from '../types/category'
import type { ResolveResult } from '../types/storageBinding'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import CategoryContextContent from '../components/category/center/CategoryContextContent.vue'
import { contextDescendantRows, type ContextChildRow } from '../components/category/center/myCategoryTree'
import type { ContextRepresentativeResource } from '../composables/useCategoryContextMembers'
import { findTeleportedMenu } from './helpers'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------
const P_ID = 'custom-1111111111-aaaaaaaa' // 根 我的合集（有子分类）
const R2_ID = 'custom-5555555555-eeeeeeee' // 根 备份合集（叶子）
const R3_ID = 'custom-6666666666-ffffffff' // 根 归档合集（叶子）
const C1_ID = 'custom-2222222222-bbbbbbbb' // P 的子 子合集甲
const C2_ID = 'custom-3333333333-cccccccc' // P 的子 子合集乙
const G_ID = 'custom-4444444444-dddddddd' // C1 的子 孙合集
// 第四层（应被上下文子分类函数拒绝）
const GG_ID = 'custom-7777777777-abcdef01'

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: 'game', color: '',
    description: name + '描述', allowedResourceTypes: [id === 'audio' ? 'audio' : 'games'],
    sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}
function customCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'custom', displayName: name, icon: '', color: '#5285e0',
    description: '', allowedResourceTypes: [], sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}
function treeCategories(): CategoryRecord[] {
  return [
    systemCat('games', '游戏', 1),
    systemCat('videos', '电影', 2),
    customCat(P_ID, '我的合集', 11),
    customCat(R2_ID, '备份合集', 15),
    customCat(R3_ID, '归档合集', 16),
    customCat(C1_ID, '子合集甲', 21, { parentId: P_ID }),
    customCat(C2_ID, '子合集乙', 22, { parentId: P_ID }),
    customCat(G_ID, '孙合集', 31, { parentId: C1_ID }),
  ]
}
/** 确定性计数：以 sortOrder 作为数量（互不相同，断言可预期）；也可针对性覆盖。 */
function countsMap(cats: CategoryRecord[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const c of cats) counts[c.id] = c.sortOrder
  return counts
}
/** 四层损坏链（真实数据不应存在，纯函数必须拒绝第四层）。 */
function fourLevelCategories(): CategoryRecord[] {
  return [
    customCat(P_ID, '我的合集', 1),
    customCat(C1_ID, '子合集甲', 2, { parentId: P_ID }),
    customCat(G_ID, '孙合集', 3, { parentId: C1_ID }),
    customCat(R3_ID, '第四层', 4, { parentId: G_ID }),
  ]
}

// ---------------------------------------------------------------------------
// API mock（含可暂停 categoryMembersHydrate 与 resolveResourcePath）
// ---------------------------------------------------------------------------
let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null
interface HydrateCall { input: CategoryMembersListInput; resolve: (v: CategoryEnvelope<CategoryMembersHydrateResult>) => void }
interface TagFacetCall {
  input: { categoryId: string }
  resolve: (v: CategoryEnvelope<CategoryTagFacetsResult>) => void
}

function makeApi(opts: {
  categories?: CategoryRecord[]
  counts?: Record<string, number>
  manualHydrate?: boolean
  hydrate?: (input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>
  manualTagFacets?: boolean
  loadTagFacets?: (input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryTagFacetsResult>>
  resolvePath?: (binding: unknown, path?: string, isWebsite?: boolean) => Promise<ResolveResult>
} = {}) {
  const categories = opts.categories ?? treeCategories()
  const counts = opts.counts ?? countsMap(categories)
  const hydrateCalls: HydrateCall[] = []
  const tagFacetCalls: TagFacetCall[] = []
  const api = {
    categoryList: vi.fn(async () => ({ ok: true, data: { categories } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts } })),
    categoryGet: vi.fn(async () => ({ ok: true, data: { category: categories[0], ancestors: [] } })),
    categoryUpdate: vi.fn(async () => ({ ok: true, data: { category: categories[0] } })),
    categoryReorder: vi.fn(async () => ({ ok: true, data: { categories } })),
    categoryResetSystem: vi.fn(async () => ({ ok: true, data: { category: categories[0] } })),
    categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })),
    openResource: vi.fn(async (_x: unknown) => ({ ok: true })),
    categoryMembersHydrate: vi.fn((input: CategoryMembersListInput) => {
      if (opts.manualHydrate) {
        return new Promise<CategoryEnvelope<CategoryMembersHydrateResult>>((resolve) => hydrateCalls.push({ input, resolve }))
      }
      if (opts.hydrate) return opts.hydrate(input)
      return Promise.resolve({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: input.limit } })
    }),
    categoryTagFacets: vi.fn((input: { categoryId: string }) => {
      if (opts.manualTagFacets) {
        return new Promise<CategoryEnvelope<CategoryTagFacetsResult>>((resolve) => tagFacetCalls.push({ input, resolve }))
      }
      if (opts.loadTagFacets) return opts.loadTagFacets(input)
      return Promise.resolve({ ok: true, data: { categoryId: input.categoryId, facets: [] } })
    }),
    resolveResourcePath: vi.fn(async (binding: unknown, path?: string, isWebsite?: boolean) => {
      if (opts.resolvePath) return opts.resolvePath(binding, path, isWebsite)
      return ({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/Media/x' }) as ResolveResult
    }),
    onCategoriesChanged: vi.fn((cb: (payload: CategoriesChangedPayload) => void) => {
      broadcastHandler = cb
      return () => { if (broadcastHandler === cb) broadcastHandler = null }
    }),
  }
  Object.assign(window, { electronAPI: api })
  return { api, hydrateCalls, tagFacetCalls }
}
type ApiStub = ReturnType<typeof makeApi>['api']

// ---------------------------------------------------------------------------
// 水合行构造（jsonData.resourceType 反转映射须与 RAW_TYPE_TO_CATEGORY_IDENTITY 一致）
// ---------------------------------------------------------------------------
const RAW_BY_IDENTITY: Record<string, string> = {
  games: 'game', software: 'software', manga: 'manga', singleImage: 'single-image',
  video: 'movie', videoFolder: 'animation', novel: 'novel', website: 'website',
  audio: 'audio', audioFolder: 'audioFolder', other: 'other',
}
function member(type: string, id: string, name: string, overrides: Record<string, unknown> = {}): CategoryHydratedMemberItem {
  return {
    resourceType: type, resourceId: id, addedAt: 't',
    jsonData: {
      resourceType: RAW_BY_IDENTITY[type] ?? type,
      name,
      resourcePath: 'C:\\Media\\' + id + '.dat',
      ...overrides,
    },
  }
}
function hydrateOk(items: CategoryHydratedMemberItem[]): CategoryEnvelope<CategoryMembersHydrateResult> {
  return { ok: true, data: { items, total: items.length, nextCursor: null, skippedOrphans: 0, limit: 5 } }
}

// ---------------------------------------------------------------------------
// 挂载辅助
// ---------------------------------------------------------------------------
function makeRouter(): Router {
  const stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: stub },
      { path: '/games', name: 'games', component: stub },
      { path: '/videos', name: 'videos', component: stub },
      { path: '/search', name: 'search', component: stub },
      { path: '/category-center', name: 'category-center', component: stub },
      { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ],
  })
}

async function mountCenter(api: ApiStub, fakeTimers = false): Promise<{
  w: VueWrapper
  router: Router
  api: ApiStub
  dispatch: (payload: CategoriesChangedPayload) => void
}> {
  if (fakeTimers) vi.useFakeTimers()
  const router = makeRouter()
  await router.push({ name: 'category-center' })
  await router.isReady()
  const w = mount(CategoryCenterView, {
    global: { plugins: [router, i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return {
    w, router, api,
    dispatch: (payload) => { if (broadcastHandler) broadcastHandler(payload) },
  }
}

function rowByName(w: VueWrapper, name: string) {
  return w.findAll('.category-card').find((c) => {
    const nameEl = c.find('.category-card-name')
    return nameEl.exists() && nameEl.text() === name
  })!
}
function childRowByDataId(w: VueWrapper, id: string) {
  return w.find('[data-testid="category-context-child-' + id + '"]')
}
async function selectByName(w: VueWrapper, name: string): Promise<void> {
  await rowByName(w, name).find('.category-row__body').trigger('click')
  await flushPromises()
}
async function selectSystemCard(w: VueWrapper, name: string): Promise<void> {
  await rowByName(w, name).trigger('click')
  await flushPromises()
}

const originalLanguage = getCurrentLanguage()
afterEach(() => {
  setLanguage(originalLanguage)
  broadcastHandler = null
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('Round 23C 批 7｜右栏分类上下文', () => {
  it('1. 未选择分类时默认收起且零成员请求', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    expect(w.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
    expect(w.find('[data-testid="category-context"]').exists()).toBe(false)
    expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
    w.unmount()
  })

  it('manual guidance remains available and manual-open intent survives selection deletion', async () => {
    const { api } = makeApi()
    const { w, dispatch } = await mountCenter(api)
    await w.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(true)
    expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
    await selectByName(w, '我的合集')
    dispatch({ changeType: 'delete', categoryId: P_ID })
    await flushPromises()
    expect(w.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(true)
    await w.get('[data-testid="category-workspace-right-close"]').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    w.unmount()
  })

  it('explicit close stays closed until another category selection requests details', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await w.get('[data-testid="category-workspace-right-close"]').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.category-search__input').setValue('备份')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.category-search__input').setValue('')
    await flushPromises()
    await selectByName(w, '备份合集')
    expect(w.find('[data-testid="category-context"]').exists()).toBe(true)
    w.unmount()
  })

  it('native keyboard selection opens compact details and Escape returns focus to the panel toggle', async () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn((query: string) => ({
      matches: true, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
    let w: VueWrapper | undefined
    try {
      const { api } = makeApi()
      w = (await mountCenter(api)).w
      const action = rowByName(w, '游戏').get('[data-testid="category-select-action"]')
      expect(action.element.tagName).toBe('BUTTON')
      ;(action.element as HTMLButtonElement).focus()
      expect(document.activeElement).toBe(action.element)
      // Native Enter/Space activation produces a detail=0 click; jsdom does not synthesize it from keydown.
      await action.trigger('click', { detail: 0 })
      await flushPromises()
      expect(w.find('.adaptive-workspace-shell__panel--overlay').exists()).toBe(true)
      const close = w.get('[data-testid="category-workspace-right-close"]')
      ;(close.element as HTMLButtonElement).focus()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
      expect(document.activeElement).toBe(w.get('.adaptive-workspace-shell__toggle--right').element)
    } finally {
      w?.unmount()
      window.matchMedia = original
    }
  })

  it('2. 选择 custom 分类后显示真实摘要、数量和完整编辑入口', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('我的合集')
    expect(summary.find('.category-context-summary__count').text()).toContain('11')
    expect(w.find('[data-testid="category-context-edit-custom"]').exists()).toBe(true)
    expect(w.find('[data-testid="category-context-edit-system"]').exists()).toBe(false)
    w.unmount()
  })

  it('3. 选择 system 分类时只显示受限配置入口（无子分类空态）', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectSystemCard(w, '游戏')
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('游戏')
    expect(w.find('[data-testid="category-context-edit-system"]').exists()).toBe(true)
    expect(w.find('[data-testid="category-context-edit-custom"]').exists()).toBe(false)
    expect(w.find('[data-testid="category-context-no-children"]').exists()).toBe(true)
    w.unmount()
  })

  it('4. 直属数量未知时显示占位「—」，绝不显示 0', async () => {
    const counts = countsMap(treeCategories())
    delete counts[P_ID]
    const { api } = makeApi({ counts })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    const count = w.find('[data-testid="category-context-summary"] .category-context-summary__count')
    expect(count.text()).toBe(i18n.global.t('categories.center.countUnknown'))
    expect(count.text()).not.toBe(i18n.global.t('categories.card.countLabel', { count: 0 }))
    w.unmount()
  })

  it('5. 当前分类的子分类按真实层级与顺序显示', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    const list = w.find('[data-testid="category-context-children-list"]')
    expect(list.exists()).toBe(true)
    const rows = list.findAll('.category-context-child')
    expect(rows.map((r) => r.attributes('data-category-id'))).toEqual([C1_ID, G_ID, C2_ID])
    expect(rows.map((r) => r.attributes('data-child-depth'))).toEqual(['0', '1', '0'])
    w.unmount()
  })

  it('6. 点击子分类进入正确 category-detail', async () => {
    const { api } = makeApi()
    const { w, router } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await childRowByDataId(w, C1_ID).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(C1_ID)
    w.unmount()
  })

  it('7. 三层结构可达，不制造第四层（纯函数拒绝第四层）', async () => {
    const rows = contextDescendantRows(P_ID, fourLevelCategories())
    expect(rows.map((r) => r.record.id)).toEqual([C1_ID, G_ID])
    expect(rows.map((r) => r.depth)).toEqual([0, 1])
    expect(rows.some((r) => r.record.id === R3_ID)).toBe(false)
  })

  it('8. 无子分类时显示稳定空态', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '备份合集')
    expect(w.find('[data-testid="category-context-no-children"]').exists()).toBe(true)
    w.unmount()
  })

  it('9. 选择后才调用 categoryMembersHydrate', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w } = await mountCenter(api)
    expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
    await selectByName(w, '我的合集')
    expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('10. 同一有效会话重复触发至多一发请求', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '我的合集')
    expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('11. 请求使用小额 limit，不读取整个分类', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    const call = api.categoryMembersHydrate.mock.calls[0]![0]
    expect(call.categoryId).toBe(P_ID)
    expect(call.limit).toBe(5)
    expect(call.limit).not.toBe(200)
    w.unmount()
  })

  it('12. A pending、B 先完成、A 晚到时只显示 B', async () => {
    const { api, hydrateCalls } = makeApi({ manualHydrate: true })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '备份合集')
    expect(hydrateCalls.length).toBe(2)
    hydrateCalls[1]!.resolve(hydrateOk([member('video', 'b1', 'B资源')]))
    await flushPromises()
    expect(w.find('[data-testid="context-rep-list"]').text()).toContain('B资源')
    hydrateCalls[0]!.resolve(hydrateOk([member('games', 'a1', 'A资源')]))
    await flushPromises()
    expect(w.find('[data-testid="context-rep-list"]').text()).toContain('B资源')
    expect(w.find('[data-testid="context-rep-list"]').text()).not.toContain('A资源')
    w.unmount()
  })

  it('13. A→B→C 连续切换只提交 C', async () => {
    const { api, hydrateCalls } = makeApi({ manualHydrate: true })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '备份合集')
    await selectByName(w, '归档合集')
    expect(hydrateCalls.length).toBe(3)
    hydrateCalls[2]!.resolve(hydrateOk([member('manga', 'c1', 'C资源')]))
    await flushPromises()
    expect(w.find('[data-testid="context-rep-list"]').text()).toContain('C资源')
    hydrateCalls[1]!.resolve(hydrateOk([member('video', 'b1', 'B资源')]))
    hydrateCalls[0]!.resolve(hydrateOk([member('games', 'a1', 'A资源')]))
    await flushPromises()
    expect(w.find('[data-testid="context-rep-list"]').text()).toContain('C资源')
    expect(w.find('[data-testid="context-rep-list"]').text()).not.toContain('A资源')
    expect(w.find('[data-testid="context-rep-list"]').text()).not.toContain('B资源')
    w.unmount()
  })

  it('14. 卸载后晚到结果零写入', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => { /* 静默 */ })
    const { api, hydrateCalls } = makeApi({ manualHydrate: true })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    expect(hydrateCalls.length).toBe(1)
    w.unmount()
    hydrateCalls[0]!.resolve(hydrateOk([member('games', 'a1', 'A资源')]))
    await flushPromises()
    expect(errSpy).not.toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it('15. 分类切换后旧资源、旧错误和旧选中高亮全部清除', async () => {
    const { api } = makeApi({
      hydrate: async (input) => {
        if (input.categoryId === P_ID) return { ok: false, code: 'DATABASE_ERROR' }
        if (input.categoryId === R2_ID) return hydrateOk([member('video', 'b1', 'R2资源')])
        return hydrateOk([member('manga', 'c1', 'R3资源')])
      },
    })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-error"]').exists()).toBe(true)
    await selectByName(w, '备份合集')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-error"]').exists()).toBe(false)
    const b1 = w.find('[data-testid="context-rep-item-video:b1"]')
    expect(b1.exists()).toBe(true)
    await b1.trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-item-video:b1"]').attributes('aria-pressed')).toBe('true')
    await selectByName(w, '归档合集')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-item-video:b1"]').exists()).toBe(false)
    expect(w.find('.category-context-rep-card--selected').exists()).toBe(false)
    expect(w.find('[data-testid="context-rep-item-manga:c1"]').exists()).toBe(true)
    w.unmount()
  })

  it('16. 加载失败显示错误空态；重试成功后恢复', async () => {
    let attempt = 0
    const { api } = makeApi({
      hydrate: async () => {
        attempt += 1
        if (attempt === 1) return { ok: false, code: 'DATABASE_ERROR' }
        return hydrateOk([member('games', 'r1', '资源甲')])
      },
    })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-error"]').exists()).toBe(true)
    await w.find('[data-testid="context-rep-retry"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-list"]').text()).toContain('资源甲')
    w.unmount()
  })

  it('17. 无成员显示真实空态且不创建假封面', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([]) })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    expect(w.find('[data-testid="context-rep-empty"]').exists()).toBe(true)
    const repSection = w.find('[data-testid="category-context-representative"]')
    expect(repSection.findAll('img').length).toBe(0)
    w.unmount()
  })

  it('18. 孤儿或身份不匹配成员按现有 hydrate 纪律拒绝', async () => {
    const { api } = makeApi({
      hydrate: async () => hydrateOk([
        member('games', 'r1', '合法资源'),
        member('games', 'r2', '身份不符', { resourceType: 'movie' }),
        { resourceType: 'novel', resourceId: 'r3', addedAt: 't', jsonData: { resourceType: 'weird', name: '未知类型', resourcePath: '' } },
      ]),
    })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    const list = w.find('[data-testid="context-rep-list"]').text()
    expect(list).toContain('合法资源')
    expect(list).not.toContain('身份不符')
    expect(list).not.toContain('未知类型')
    expect(list).not.toContain('孤儿')
    w.unmount()
  })

  it('19. 缺盘或不可用资源仍保留名称，并呈现不可用状态', async () => {
    const { api } = makeApi({
      hydrate: async () => hydrateOk([member('games', 'r1', '缺盘资源')]),
      resolvePath: async () => ({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'missing' } }) as ResolveResult,
    })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    const card = w.find('[data-testid="context-rep-item-games:r1"]')
    expect(card.text()).toContain('缺盘资源')
    expect(card.find('[data-status="missing"]').exists()).toBe(true)
    w.unmount()
  })

  it('20. 单击代表资源只选中高亮，不调用播放/阅读/打开/启动入口', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w, router } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    const beforeRoute = router.currentRoute.value.name
    const beforeList = api.categoryList.mock.calls.length
    await w.find('[data-testid="context-rep-item-games:r1"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe(beforeRoute)
    expect(w.find('[data-testid="context-rep-item-games:r1"]').attributes('aria-pressed')).toBe('true')
    expect(api.categoryList.mock.calls.length).toBe(beforeList)
    w.unmount()
  })

  it('21. 「查看全部」进入当前 category-detail', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w, router } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    await w.find('[data-testid="context-rep-view-all"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(P_ID)
    w.unmount()
  })

  it('22. 当前分类 delete 广播后释放自动打开的右栏', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w, dispatch } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    expect(w.find('[data-testid="category-context"]').exists()).toBe(true)
    dispatch({ changeType: 'delete', categoryId: P_ID })
    await flushPromises()
    expect(w.find('[data-testid="category-context"]').exists()).toBe(false)
    expect(w.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
    w.unmount()
  })

  it('23. 旧分类 members/delete 广播不影响当前分类', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', 'B资源')]) })
    const { w, dispatch } = await mountCenter(api)
    await selectByName(w, '备份合集')
    await flushPromises()
    dispatch({ changeType: 'delete', categoryId: P_ID })
    dispatch({ changeType: 'members', categoryId: P_ID })
    await flushPromises()
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('备份合集')
    expect(w.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
    w.unmount()
  })

  it('24. 多次切换不叠加 onCategoriesChanged 订阅，卸载后释放', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '备份合集')
    await selectByName(w, '归档合集')
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    w.unmount()
    expect(broadcastHandler).toBeNull()
  })

  it('25. 四语言新增键树一致且真实 DOM 可访问名称正确', async () => {
    setLanguage('zh-CN')
    const { api } = makeApi({ hydrate: async () => hydrateOk([member('games', 'r1', '资源甲')]) })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    const summaryEl = w.find('[data-testid="category-context-summary"]')
    expect(summaryEl.attributes('aria-label')).toBe(i18n.global.t('categories.context.summaryAria', { name: '我的合集' }))
    expect(w.find('[data-testid="category-context-tags"] h4').text()).toBe(i18n.global.t('categories.context.tagsTitle'))
    setLanguage('en')
    await flushPromises()
    expect(summaryEl.attributes('aria-label')).toBe(i18n.global.t('categories.context.summaryAria', { name: '我的合集' }))
    expect(w.find('[data-testid="category-context-tags"] h4').text()).toBe('Tags')
    const contextKeys = (j: Record<string, unknown>): string[] => Object.keys((j.context ?? {}) as Record<string, unknown>).sort()
    expect(contextKeys(zhCN)).toEqual(contextKeys(zhTW))
    expect(contextKeys(zhCN)).toEqual(contextKeys(enCategories))
    expect(contextKeys(zhCN)).toEqual(contextKeys(jaCategories))
    w.unmount()
  })

  it('26. 所有 timer、订阅和异步会话结束后无泄漏', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => { /* 静默 */ })
    const { api } = makeApi()
    const { w, dispatch } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '备份合集')
    dispatch({ changeType: 'members', categoryId: R2_ID })
    await flushPromises()
    w.unmount()
    expect(broadcastHandler).toBeNull()
    await flushPromises()
    expect(errSpy).not.toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it('27. 展示当前分类真实 facet 与计数，并提供原生可聚焦筛选按钮', async () => {
    const { api, tagFacetCalls } = makeApi({ manualTagFacets: true })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')

    expect(api.categoryTagFacets).toHaveBeenCalledTimes(1)
    expect(tagFacetCalls[0]?.input).toEqual({ categoryId: P_ID })
    expect(w.find('[data-testid="context-tags-loading"]').exists()).toBe(true)
    expect(w.find('[data-testid="context-tags-empty"]').exists()).toBe(false)
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)

    const returned: CategoryTagFacet[] = [
      { tagCanonical: 'sci-fi', tagDisplay: '科幻长标签名称', count: 3 },
    ]
    tagFacetCalls[0]!.resolve({ ok: true, data: { categoryId: P_ID, facets: returned } })
    await flushPromises()

    const tagSection = w.find('[data-testid="category-context-tags"]')
    const tag = w.find('[data-testid="context-tags-list"] .category-context-tag')
    expect(tag.attributes('data-tag-canonical')).toBe('sci-fi')
    expect(tag.attributes('data-tag-count')).toBe('3')
    expect(tag.find('.category-context-tag__name').text()).toBe('科幻长标签名称')
    expect(tag.find('.category-context-tag__count').text()).toContain('3')
    const filterButton = tag.find('[data-testid="context-tag-search"]')
    expect(filterButton.exists()).toBe(true)
    expect(filterButton.element.tagName).toBe('BUTTON')
    expect(filterButton.attributes('type')).toBe('button')
    expect((filterButton.element as HTMLButtonElement).tabIndex).toBe(0)
    expect(filterButton.attributes('aria-pressed')).toBeUndefined()
    expect(w.findAll('[data-testid="category-context-children"], [data-testid="category-context-tags"], [data-testid="category-context-representative"]')
      .map((section) => section.attributes('data-testid'))
    ).toEqual(['category-context-children', 'category-context-tags', 'category-context-representative'])
    expect(tagSection.attributes('aria-label')).toBe(i18n.global.t('categories.context.tagsTitle'))
    w.unmount()
  })

  it('28. facet 请求失败显示错误而非空态；重试后展示真实返回值', async () => {
    let attempt = 0
    const { api } = makeApi({
      loadTagFacets: async ({ categoryId }) => {
        attempt += 1
        if (attempt === 1) return { ok: false, code: 'DATABASE_ERROR' }
        return {
          ok: true,
          data: { categoryId, facets: [{ tagCanonical: 'cozy', tagDisplay: '温馨', count: 2 }] },
        }
      },
    })
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()

    expect(w.find('[data-testid="context-tags-error"]').exists()).toBe(true)
    expect(w.find('[data-testid="context-tags-empty"]').exists()).toBe(false)
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    await w.find('[data-testid="context-tags-retry"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-context-tags"]').text()).toContain('温馨')
    expect(w.find('[data-testid="context-tags-list"] .category-context-tag').attributes('data-tag-count')).toBe('2')
    expect(api.categoryTagFacets).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('29. 系统与自定义分类 Tag 点击都保留分类和 Tag，并且只导航', async () => {
    const cases = [
      { name: '游戏', categoryId: 'games', tagCanonical: 'indie', tagDisplay: '独立游戏', system: true },
      { name: '我的合集', categoryId: P_ID, tagCanonical: 'cozy', tagDisplay: '温馨', system: false },
    ]

    for (const item of cases) {
      const { api, tagFacetCalls } = makeApi({ manualTagFacets: true })
      const { w, router } = await mountCenter(api)
      if (item.system) await selectSystemCard(w, item.name)
      else await selectByName(w, item.name)

      expect(tagFacetCalls[0]?.input).toEqual({ categoryId: item.categoryId })
      tagFacetCalls[0]!.resolve({
        ok: true,
        data: {
          categoryId: item.categoryId,
          facets: [{ tagCanonical: item.tagCanonical, tagDisplay: item.tagDisplay, count: 2 }],
        },
      })
      await flushPromises()

      const filterButton = w.find('[data-testid="context-tag-search"]')
      expect(filterButton.exists()).toBe(true)
      expect(filterButton.text()).toContain(item.tagDisplay)
      await filterButton.trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('search')
      expect(router.currentRoute.value.query).toEqual({ categoryIds: item.categoryId, tags: item.tagDisplay })
      expect(router.currentRoute.value.query.keyword).toBeUndefined()
      expect(api.openResource).not.toHaveBeenCalled()
      expect(api.resolveResourcePath).not.toHaveBeenCalled()
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      expect(api.categoryDelete).not.toHaveBeenCalled()
      w.unmount()
    }
  })

  it('30. 分类切换后的旧按钮事件不能使用新分类或旧 Tag 导航', async () => {
    const { api, tagFacetCalls } = makeApi({ manualTagFacets: true })
    const { w, router } = await mountCenter(api)
    await selectByName(w, '我的合集')
    tagFacetCalls[0]!.resolve({
      ok: true,
      data: { categoryId: P_ID, facets: [{ tagCanonical: 'shared', tagDisplay: '共用标签', count: 1 }] },
    })
    await flushPromises()
    const staleButton = w.find('[data-testid="context-tag-search"]')
    expect(staleButton.exists()).toBe(true)

    const switchCategory = rowByName(w, '备份合集').find('.category-row__body').trigger('click')
    staleButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await switchCategory
    await flushPromises()

    expect(tagFacetCalls[1]?.input).toEqual({ categoryId: R2_ID })
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('category-center')

    tagFacetCalls[1]!.resolve({
      ok: true,
      data: { categoryId: R2_ID, facets: [{ tagCanonical: 'shared', tagDisplay: '共用标签', count: 1 }] },
    })
    await flushPromises()
    staleButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')

    await w.find('[data-testid="context-tag-search"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query).toEqual({ categoryIds: R2_ID, tags: '共用标签' })
    w.unmount()
  })

  it('31. A 分类请求晚到时不显示其 Tag 或触发导航', async () => {
    const { api, tagFacetCalls } = makeApi({ manualTagFacets: true })
    const { w, router } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await selectByName(w, '备份合集')

    tagFacetCalls[0]!.resolve({
      ok: true,
      data: { categoryId: P_ID, facets: [{ tagCanonical: 'late', tagDisplay: '迟到标签', count: 4 }] },
    })
    await flushPromises()
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    expect(w.find('[data-testid="context-tags-loading"]').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('category-center')

    tagFacetCalls[1]!.resolve({ ok: true, data: { categoryId: R2_ID, facets: [] } })
    await flushPromises()
    expect(w.find('[data-testid="context-tags-empty"]').exists()).toBe(true)
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    w.unmount()
  })

  it('32. 成功空态与零计数输入都没有 Tag 筛选按钮', async () => {
    const { api } = makeApi()
    const { w } = await mountCenter(api)
    await selectByName(w, '我的合集')
    await flushPromises()
    expect(w.find('[data-testid="context-tags-empty"]').exists()).toBe(true)
    expect(w.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    w.unmount()

    const zeroCount = mount(CategoryContextContent, {
      props: {
        category: customCat(P_ID, '我的合集', 11),
        count: 11,
        children: [],
        childCounts: {},
        repLoading: false,
        repError: false,
        repItems: [],
        selectedResourceKey: null,
        kindBadge: '自定义分类',
        tagFacets: [{ tagCanonical: 'empty', tagDisplay: '零计数标签', count: 0 }],
        tagLoading: false,
        tagError: false,
      },
    })
    const facet = zeroCount.find('[data-testid="context-tags-list"] .category-context-tag')
    expect(facet.exists()).toBe(true)
    expect(facet.find('[data-testid="context-tag-search"]').exists()).toBe(false)
    zeroCount.unmount()
  })
})
// ---------------------------------------------------------------------------
// ACCEPT-121 P1-1｜摘要直属数量与语言响应（新增真实挂载回归）
// ---------------------------------------------------------------------------
describe('阻断一｜摘要直属数量与语言响应', () => {
  function mountContent(props: Partial<{
    category: CategoryRecord | null
    count: number | null
    children: ContextChildRow[]
    childCounts: Record<string, number | null>
    repLoading: boolean
    repError: boolean
    repItems: ContextRepresentativeResource[]
    selectedResourceKey: string | null
    kindBadge: string
    tagFacets: CategoryTagFacet[]
    tagLoading: boolean
    tagError: boolean
  }> = {}) {
    return mount(CategoryContextContent, {
      props: {
        category: customCat(P_ID, '我的合集', 11),
        count: 11,
        children: [],
        childCounts: {},
        repLoading: false,
        repError: false,
        repItems: [],
        selectedResourceKey: null,
        kindBadge: i18n.global.t('categories.card.customBadge'),
        tagFacets: [],
        tagLoading: false,
        tagError: false,
        ...props,
      },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
  }
  const countText = (w: VueWrapper) => w.find('.category-context-summary__count').text()

  it('1. setProps count 11→22 后 DOM 显示22且不再显示11', async () => {
    const w = mountContent({ count: 11 })
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    await w.setProps({ count: 22 })
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 22 }))
    expect(countText(w)).not.toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    w.unmount()
  })

  it('2. null→22 正确更新为真实数量', async () => {
    const w = mountContent({ count: null })
    expect(countText(w)).toBe(i18n.global.t('categories.center.countUnknown'))
    await w.setProps({ count: 22 })
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 22 }))
    w.unmount()
  })

  it('3. 22→null 正确回到未知占位', async () => {
    const w = mountContent({ count: 22 })
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 22 }))
    await w.setProps({ count: null })
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.center.countUnknown'))
    w.unmount()
  })

  it('4. 0 与未知占位明确不同（0 是真实值，未知是占位）', async () => {
    const w = mountContent({ count: 0 })
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 0 }))
    expect(countText(w)).not.toBe(i18n.global.t('categories.center.countUnknown'))
    await w.setProps({ count: null })
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.center.countUnknown'))
    w.unmount()
  })

  it('5. 同一挂载实例 zh-CN→en→ja 数量文案逐次更新', async () => {
    setLanguage('zh-CN')
    const w = mountContent({ count: 11 })
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    setLanguage('en')
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    setLanguage('ja')
    await flushPromises()
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    setLanguage(originalLanguage)
    w.unmount()
  })

  it('6. 从分类 A 切到 B 时名称/数量/kind徽标/编辑入口保持同一分类身份', async () => {
    setLanguage('zh-CN')
    const w = mountContent({ category: customCat(P_ID, '合集A', 11), count: 11, kindBadge: i18n.global.t('categories.card.customBadge') })
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.text()).toContain('合集A')
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 11 }))
    expect(w.find('[data-testid="category-context-edit-custom"]').exists()).toBe(true)
    await w.setProps({ category: systemCat('games', '游戏', 1), count: 22, kindBadge: i18n.global.t('categories.card.systemBadge') })
    await flushPromises()
    expect(summary.text()).toContain('游戏')
    expect(summary.text()).not.toContain('合集A')
    expect(countText(w)).toBe(i18n.global.t('categories.card.countLabel', { count: 22 }))
    expect(w.find('[data-testid="category-context-edit-system"]').exists()).toBe(true)
    expect(w.find('[data-testid="category-context-edit-custom"]').exists()).toBe(false)
    setLanguage(originalLanguage)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// ACCEPT-121 P1-2｜真实 router-view 选中停留与进入资源分离
// ---------------------------------------------------------------------------
describe('阻断二｜真实 router-view 选中停留与进入资源分离', () => {
  function makeRouterViewRouter(): Router {
    const stub = { template: '<div />' }
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: stub },
        { path: '/games', name: 'games', component: stub },
        { path: '/videos', name: 'videos', component: stub },
        { path: '/search', name: 'search', component: stub },
        { path: '/category-center', name: 'category-center', component: CategoryCenterView },
        { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
      ],
    })
  }
  const RouterHost = { template: '<div id="host"><router-view /></div>' }
  async function mountHost(api: ApiStub): Promise<{ w: VueWrapper; router: Router; api: ApiStub }> {
    const router = makeRouterViewRouter()
    await router.push({ name: 'category-center' })
    await router.isReady()
    const w = mount(RouterHost, { global: { plugins: [router, i18n] }, attachTo: document.body })
    await flushPromises()
    return { w, router, api }
  }
  const systemCard = (w: VueWrapper, name: string) => w.findAll('.category-card').find((c) => c.text().includes(name))!
  const treeRow = (w: VueWrapper, name: string) => w.findAll('.category-card').find((c) => c.find('.category-card-name').text() === name)!

  it('1. 系统卡面点击：停留分类中心、组件未卸载、右栏稳定、hydrate 使用系统分类 ID', async () => {
    const { api } = makeApi({ hydrate: async (input) => hydrateOk(input.categoryId === 'games' ? [member('games', 'r1', '游戏资源')] : []) })
    const { w, router } = await mountHost(api)
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    await systemCard(w, '游戏').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('游戏')
    expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(1)
    expect(api.categoryMembersHydrate.mock.calls[0]![0].categoryId).toBe('games')
    w.unmount()
  })

  it('2. 系统卡内部「进入资源」按钮才离开分类中心进入系统资源路由（页面卸载）', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([]) })
    const { w, router } = await mountHost(api)
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    await systemCard(w, '游戏').find('.category-action-enter').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(w.findComponent(CategoryCenterView).exists()).toBe(false)
    w.unmount()
  })

  it('3. custom 叶子行体点击：停留分类中心、右栏稳定显示该叶分类、hydrate 使用叶分类 ID', async () => {
    const { api } = makeApi({ hydrate: async (input) => hydrateOk(input.categoryId === R2_ID ? [member('video', 'r2', '叶资源')] : []) })
    const { w, router } = await mountHost(api)
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    await treeRow(w, '备份合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toContain('备份合集')
    expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(1)
    expect(api.categoryMembersHydrate.mock.calls[0]![0].categoryId).toBe(R2_ID)
    w.unmount()
  })

  it('4. 叶子行内部「进入资源」按钮才进入 category-detail（页面卸载）', async () => {
    const { api } = makeApi({ hydrate: async () => hydrateOk([]) })
    const { w, router } = await mountHost(api)
    await treeRow(w, '备份合集').find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(R2_ID)
    expect(w.findComponent(CategoryCenterView).exists()).toBe(false)
    w.unmount()
  })

  it('5. 父行点击仍能选中右栏并保持既有展开行为', async () => {
    const { api } = makeApi({ hydrate: async (input) => hydrateOk([]) })
    const { w, router } = await mountHost(api)
    await treeRow(w, '我的合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    expect(w.find('[data-testid="category-context-summary"]').text()).toContain('我的合集')
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(1)
    w.unmount()
  })

  it('6. 展开箭头/更多菜单/摘要编辑不误触发路由或重复请求', async () => {
    const { api } = makeApi({ hydrate: async (input) => hydrateOk([]) })
    const { w, router } = await mountHost(api)
    const hydrateInitial = api.categoryMembersHydrate.mock.calls.length
    // 展开箭头：仅切换展开，不选中、不导航、不发起成员请求
    await treeRow(w, '我的合集').find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(api.categoryMembersHydrate.mock.calls.length).toBe(hydrateInitial)
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(1)
    // 选中父行 → 右栏摘要 + 完整编辑入口出现
    await treeRow(w, '我的合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-context-summary"]').exists()).toBe(true)
    const summary = w.find('[data-testid="category-context-summary"]')
    expect(summary.text()).toContain('我的合集')
    expect(w.find('[data-testid="category-context-edit-custom"]').exists()).toBe(true)
    const hydrateAfterSelect = api.categoryMembersHydrate.mock.calls.length
    // 摘要编辑按钮：打开编辑对话框，不导航、不重复成员请求
    await w.find('[data-testid="category-context-edit-custom"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(api.categoryMembersHydrate.mock.calls.length).toBe(hydrateAfterSelect)
    w.unmount()
  })

  it('7. 更多菜单/子分类胶囊不误触发路由或重复请求', async () => {
    const { api } = makeApi({ hydrate: async (input) => hydrateOk([]) })
    const { w, router } = await mountHost(api)
    await treeRow(w, '我的合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    const hydrateAfterSelect = api.categoryMembersHydrate.mock.calls.length
    await treeRow(w, '我的合集').find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(w.findComponent(CategoryCenterView).exists()).toBe(true)
    expect(api.categoryMembersHydrate.mock.calls.length).toBe(hydrateAfterSelect)
    const menu = findTeleportedMenu()
    if (menu) await menu.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    const chip = treeRow(w, '我的合集').find('[data-testid="category-tree-chip"][data-category-id="' + C1_ID + '"]')
    expect(chip.exists()).toBe(true)
    await chip.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(C1_ID)
    expect(w.findComponent(CategoryCenterView).exists()).toBe(false)
    w.unmount()
  })
})
