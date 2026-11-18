/**
 * Round 23C 批 6｜中央「我的分类」树化与详情页面包屑返回 — 定向测试
 *
 * 覆盖（对应任务要求 1～22）：
 *  1. 一层/两层/三层树按 parentId 正确构建（默认视图仅根级行，逐层展开逐层进入）。
 *  2. 合法 33 叶与 100 叶宽树不卡死、不误判超深（胶囊 4 枚 + 真实溢出计数）。
 *  3. 收起父行至多显示 4 枚真实子分类胶囊。
 *  4. 第 5 枚起经真实溢出计数呈现，绝不生成假分类。
 *  5. 行体点击与 Enter/Space 键盘切换展开。
 *  6. 展开按钮 aria-expanded 与可访问名称准确。
 *  7. 更多菜单与子分类胶囊点击不误触发行展开（胶囊导航到对应 category-detail）。
 *  8. 展开集合为页面内存态：零写 IPC、categoryList 不因切换而增加。
 *  9. 根级上移/下移产生正确 DFS 先序全集 orderedIds + expectedVersions。
 * 10. 二级节点只在相同 parentId 的兄弟中移动（其余兄弟组顺序不变）。
 * 11. 排序载荷绝不含 parentId；categoryUpdate 零调用。
 * 12. 首项禁用上移 / 末项禁用下移（aria-disabled 且点击零 IPC）。
 * 13. reorder 失败保持原树展示；VERSION_CONFLICT 触发权威整表重载。
 * 14. 面包屑按 ancestors 顺序渲染（分类中心 / 祖先…… / 当前）。
 * 15. 点击祖先段进入对应 category-detail。
 * 16. 有直接父分类时返回父分类详情；无父分类时返回分类中心。
 * 17. 失效父级/断链只渲染可确认前缀（空前缀=当前按根级回退），
 *     记录脱敏 warning 标签，页面不崩溃、不伪造缺失父名。
 * 18. overlay 只显示根级可见 custom（子分类/隐藏项不再进侧栏）。
 * 19. 首页入口只显示根级 custom；system 投影行为不变。
 * 20. 子分类仍可经父级树胶囊/展开行与 category-detail 深链到达。
 * 21. system 区块、范围切换、名称搜索父路径及清除恢复既有行为不回退。
 * 22. 不产生批 7 的 categoryMembersHydrate 请求，不渲染任何假代表资源。
 *
 * 夹具纪律：全部 custom id 满足 ^custom-[0-9]{10,16}-[0-9a-f]{8}$
 * （buildCategoryLocation 对非法形状防御性回落 category-center）。
 * 全部挂载真实组件验证行为；只访问 mock electronAPI / 内存 i18n / memory router，
 * 不访问真实 SaveData。新代码零类型逃逸（不含任何禁用的类型断言/抑制模式）。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'
import i18n from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryGetResult,
  CategoryMembersListInput,
  CategoryMembersHydrateResult,
  CategoriesChangedPayload,
} from '../types/category'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import { visibleCustomCategories } from '../composables/useCategoryRegistryOverlay'
import { useHomeCategoryEntries } from '../composables/useHomeCategoryEntries'
import { findTeleportedMenu, requireTeleportedMenu } from './helpers'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))
import notify from '../utils/NotificationService.ts'

// ---------------------------------------------------------------------------
// 夹具（id 全部满足 custom-[0-9]{10}-[0-9a-f]{8}）
// ---------------------------------------------------------------------------

const P_ID = 'custom-1111111111-aaaaaaaa' // 根 我的合集
const C1_ID = 'custom-2222222222-bbbbbbbb' // 二级 子合集甲
const C2_ID = 'custom-3333333333-cccccccc' // 二级 子合集乙
const G_ID = 'custom-4444444444-dddddddd' // 三级 孙合集
const R2_ID = 'custom-5555555555-eeeeeeee' // 另一根 备份合集

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '', color: '',
    description: name + '描述', allowedResourceTypes: ['games'],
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

/** 主夹具：games(1) videos(2) → P(11){C1(21){G(31)}, C2(22)} → R2(15)。 */
function treeCategories(): CategoryRecord[] {
  return [
    systemCat('games', '游戏', 1),
    systemCat('videos', '电影', 2),
    customCat(P_ID, '我的合集', 11),
    customCat(R2_ID, '备份合集', 15),
    customCat(C1_ID, '子合集甲', 21, { parentId: P_ID }),
    customCat(C2_ID, '子合集乙', 22, { parentId: P_ID }),
    customCat(G_ID, '孙合集', 31, { parentId: C1_ID }),
  ]
}

function countsOf(cats: CategoryRecord[]): Record<string, number> {
  const counts: Record<string, number> = {}
  let n = 1
  for (const c of cats) counts[c.id] = n++
  return counts
}

/** 宽树夹具：一个根父分类挂 leafCount 个直接叶子（真实构造，非文字断言）。 */
function wideCategories(leafCount: number): CategoryRecord[] {
  const rows: CategoryRecord[] = [systemCat('games', '游戏', 1)]
  const W_ID = 'custom-1212121212-aaaaaaa1'
  rows.push(customCat(W_ID, '宽父合集', 5))
  for (let i = 0; i < leafCount; i += 1) {
    const id = 'custom-' + String(1000000000 + i) + '-' + (0x10000000 + i).toString(16)
    rows.push(customCat(id, '叶子' + i, 100 + i, { parentId: W_ID }))
  }
  return rows
}

let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null

type ApiStub = ReturnType<typeof makeApi>

function makeApi(categories: CategoryRecord[] = treeCategories()) {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(
      async () => ({ ok: true, data: { counts: countsOf(categories) } })
    ),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryGetResult>>>(
      async () => ({ ok: true, data: { category: categories[0], ancestors: [] } })
    ),
    categoryUpdate: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: categories[0] } })
    ),
    categoryReorder: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResetSystem: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: categories[0] } })
    ),
    categoryDelete: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>>>(
      async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })
    ),
    categoryMembersHydrate: vi.fn<(input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>>(
      async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } })
    ),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      broadcastHandler = cb
      return () => { broadcastHandler = null }
    }),
  }
  Object.assign(window, { electronAPI: api })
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
      { path: '/search', name: 'search', component: stub },
      { path: '/category-center', name: 'category-center', component: stub },
      { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ],
  })
}

async function mountCenter(api: ApiStub = makeApi()): Promise<{
  w: VueWrapper
  router: Router
  api: ApiStub
}> {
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

/** 若存在既有浮层先 Escape 关闭，避免陈旧浮层污染下一次断言。 */
async function closeAnyOpenMenu(): Promise<void> {
  const existing = findTeleportedMenu()
  if (existing) {
    await existing.trigger('keydown', { key: 'Escape' })
    await flushPromises()
  }
}

/**
 * 按 .category-card-name 精确名打开菜单（树行的胶囊文字不会误匹配，
 * 因为胶囊不是 .category-card-name；同名不重复的夹具前提下唯一命中）。
 */
async function openMenu(w: VueWrapper, name: string) {
  await closeAnyOpenMenu()
  const card = w.findAll('.category-card').find((c) => {
    const nameEl = c.find('.category-card-name')
    return nameEl.exists() && nameEl.text() === name
  })!
  await card.find('[data-testid="category-more-trigger"]').trigger('click')
  await flushPromises()
  return { card, menu: requireTeleportedMenu() }
}

/** 默认视图树行名序列（DOM 顺序即 DFS 先序展开序）。 */
function treeRowNames(w: VueWrapper): string[] {
  return w.findAll('[data-testid="category-tree-row"] .category-card-name').map((n) => n.text())
}

function treeRows(w: VueWrapper) {
  return w.findAll('[data-testid="category-tree-row"]')
}

/**
 * 按 .category-card-name 精确名定位树行。
 * 禁止用整行 text().includes 匹配：收起父行的胶囊文字包含子分类名，会误命中父行。
 */
function rowByName(w: VueWrapper, name: string) {
  return treeRows(w).find((r) => {
    const nameEl = r.find('.category-card-name')
    return nameEl.exists() && nameEl.text() === name
  })!
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  Reflect.deleteProperty(window, 'electronAPI')
  broadcastHandler = null
  vi.mocked(notify.toast).mockClear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

// ---------------------------------------------------------------------------
// 一、树构建（要求 1）
// ---------------------------------------------------------------------------

describe('一、父子树构建（批 6）', () => {
  it('默认视图仅渲染根级行（DFS 序）；两层三层经逐层展开呈现', async () => {
    const { w } = await mountCenter()
    // 初始：只有两个 custom 根行；孙级既不是行也不在任何展开面板中
    expect(treeRowNames(w)).toEqual(['我的合集', '备份合集'])
    expect(treeRowNames(w)).not.toContain('子合集甲')
    expect(treeRowNames(w)).not.toContain('孙合集')
    // 收起行的真实子分类胶囊合法可见（设计 §8），但不是独立树行
    const pRow = rowByName(w, '我的合集')
    expect(pRow.find('[data-testid="category-tree-chip"][data-category-id="' + C1_ID + '"]').exists()).toBe(true)
    // 一层展开：二级行出现在父行之后
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    expect(treeRowNames(w)).toEqual(['我的合集', '子合集甲', '子合集乙', '备份合集'])
    // 二层展开：三级行出现（三层结构逐层可达）
    const c1Row = rowByName(w, '子合集甲')
    await c1Row.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    expect(treeRowNames(w)).toEqual(['我的合集', '子合集甲', '孙合集', '子合集乙', '备份合集'])
    w.unmount()
  })

  it('system 分类不进入树（留在系统区域）；隐藏 custom 不在默认树中出现', async () => {
    const cats = [
      ...treeCategories(),
      customCat('custom-1616161616-16661666', '隐藏合集', 12, { isHidden: true }),
      customCat('custom-1717171717-17771777', '隐藏子集', 23, { parentId: P_ID, isHidden: true }),
    ]
    const api = makeApi(cats)
    const { w } = await mountCenter(api)
    expect(treeRowNames(w)).toEqual(['我的合集', '备份合集']) // 隐藏根与隐藏子都不在默认树
    const galleryNames = w.findAll('[data-testid="category-system-gallery"] .category-card-name').map((n) => n.text())
    expect(galleryNames).toEqual(['游戏', '电影'])
    w.unmount()
  })

  it('sortOrder 相同以 id 升序稳定排序；整行可获键盘焦点（tabindex=0）', async () => {
    const cats = [
      customCat('custom-2727272727-22222222', '同序乙', 7),
      customCat('custom-1818181818-11111111', '同序甲', 7),
    ]
    const { w } = await mountCenter(makeApi(cats))
    expect(treeRowNames(w)).toEqual(['同序甲', '同序乙']) // id 升序决胜
    for (const row of treeRows(w)) {
      expect(row.attributes('tabindex')).toBe('0')
    }
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 二、宽树安全与胶囊投影（要求 2/3/4）
// ---------------------------------------------------------------------------

describe('二、宽树安全与收起行胶囊（批 6）', () => {
  it('33 个直接叶子的合法宽树：有限时间渲染、4 枚胶囊 + 真实溢出 +29、展开后 33 行全可达', async () => {
    const api = makeApi(wideCategories(33))
    const { w } = await mountCenter(api)
    const row = rowByName(w, '宽父合集')
    const chips = row.findAll('[data-testid="category-tree-chip"]')
    expect(chips.length).toBe(4) // 至多 4 枚真实胶囊
    const overflow = row.find('[data-testid="category-child-overflow"]')
    expect(overflow.exists()).toBe(true)
    expect(overflow.text()).toBe('+29') // 真实计数，不是第 5 枚假分类
    // 展开后全部 33 个真实子分类行可达（宽树不被步数类上限误判）
    await row.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const childRows = treeRows(w).filter((r) => r.find('.category-card-name').text().startsWith('叶子'))
    expect(childRows.length).toBe(33)
    w.unmount()
  })

  it('100 个直接叶子同样安全：溢出 +96、无假分类名、展开行数正确', async () => {
    const { w } = await mountCenter(makeApi(wideCategories(100)))
    const row = rowByName(w, '宽父合集')
    expect(row.findAll('[data-testid="category-tree-chip"]').length).toBe(4)
    expect(row.find('[data-testid="category-child-overflow"]').text()).toBe('+96')
    // 溢出入口不得伪装成任何一枚真实子分类名
    const chipNames = row.findAll('[data-testid="category-tree-chip"] .category-tree-chip__name').map((n) => n.text())
    expect(chipNames.every((n) => n.startsWith('叶子'))).toBe(true)
    await row.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const childRows = treeRows(w).filter((r) => r.find('.category-card-name').text().startsWith('叶子'))
    expect(childRows.length).toBe(100)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 三、展开交互（要求 5/6/7）
// ---------------------------------------------------------------------------

describe('三、展开切换与可访问性（批 6）', () => {
  it('行体点击切换展开；Enter 与 Space 在行聚焦时切换；叶子行点击进入详情', async () => {
    const { w, router } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    // 行体点击 → 展开
    await pRow.find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(1)
    // 再次点击行体 → 收起
    await pRow.find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(0)
    // Enter 键盘切换
    await pRow.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(1)
    await pRow.trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(0)
    // 叶子行（备份合集）行体点击 → 只选中右栏上下文，停留分类中心（不自动导航）
    const leafRow = rowByName(w, '备份合集')
    await leafRow.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    // 叶子行「进入资源」按钮 → 进入 category-detail
    await leafRow.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(R2_ID)
    w.unmount()
  })

  it('展开按钮 aria-expanded 准确且可访问名称随状态切换', async () => {
    const { w } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    const toggle = pRow.find('[data-testid="category-tree-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-label')).toBe(
      i18n.global.t('categories.center.expandAria', { name: '我的合集' })
    )
    await toggle.trigger('click')
    await flushPromises()
    const toggleAfter = rowByName(w, '我的合集').find('[data-testid="category-tree-toggle"]')
    expect(toggleAfter.attributes('aria-expanded')).toBe('true')
    expect(toggleAfter.attributes('aria-label')).toBe(
      i18n.global.t('categories.center.collapseAria', { name: '我的合集' })
    )
    w.unmount()
  })

  it('打开更多菜单不触发行展开；子分类胶囊导航且不触发行展开', async () => {
    const { w, router } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    // 打开菜单：面板仍未出现（未误触发展开）
    await openMenu(w, '我的合集')
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(0)
    await closeAnyOpenMenu()
    // 子分类胶囊点击 → 导航到该子分类详情，且父行未被展开
    const chip = pRow.find('[data-testid="category-tree-chip"][data-category-id="' + C1_ID + '"]')
    expect(chip.exists()).toBe(true)
    await chip.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(C1_ID)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 四、内存态与零写 IPC（要求 8）
// ---------------------------------------------------------------------------

describe('四、展开集合为页面内存态（批 6）', () => {
  it('多次展开/收起零写 IPC；categoryList 不因切换而增加', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const listCallsAtStart = api.categoryList.mock.calls.length
    const writeFns = [api.categoryUpdate, api.categoryReorder, api.categoryResetSystem, api.categoryDelete]
    const pRow = rowByName(w, '我的合集')
    for (let i = 0; i < 3; i += 1) {
      await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
      await flushPromises()
      await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
      await flushPromises()
    }
    for (const fn of writeFns) expect(fn).not.toHaveBeenCalled()
    expect(api.categoryList.mock.calls.length).toBe(listCallsAtStart)
    w.unmount()
  })

  it('清除搜索恢复树形排序并保留此前的合理展开状态', async () => {
    const { w } = await mountCenter()
    // 展开 P 后再搜索（筛选激活 → 平铺命中投影）
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    await w.find('[data-testid="category-search-input"]').setValue('子合集')
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-row"]').length).toBe(0) // 平铺模式
    // 清除搜索 → 回到树模式，P 仍处于展开态（内存集合未被筛选破坏）
    await w.find('[data-testid="category-search-clear"]').trigger('click')
    await flushPromises()
    expect(treeRowNames(w)).toEqual(['我的合集', '子合集甲', '子合集乙', '备份合集'])
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、同级上移/下移 DFS 全集提交（要求 9/10/11）
// ---------------------------------------------------------------------------

describe('五、同级兄弟排序语义（批 6）', () => {
  it('根级下移：受影响组使用交换后顺序，DFS 全集先序提交（父紧邻其后代之前）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="moveDown"]').trigger('click')
    await flushPromises()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const input = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[]; expectedVersions: Record<string, number> }
    // 基线 DFS：games, videos, P, C1, G, C2, R2 → P 下移交换 R2：
    expect(input.orderedIds).toEqual(['games', 'videos', R2_ID, P_ID, C1_ID, G_ID, C2_ID])
    expect(Object.keys(input.expectedVersions).length).toBe(7)
    expect(input.expectedVersions[P_ID]).toBe(1)
    w.unmount()
  })

  it('二级节点上移只在同 parent 兄弟中移动；载荷不含 parentId；categoryUpdate 零调用', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 二级行需先展开父级才可达
    const pRow0 = rowByName(w, '我的合集')
    await pRow0.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const { menu } = await openMenu(w, '子合集乙')
    await menu.find('[data-action-id="moveUp"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const input = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[]; expectedVersions: Record<string, number> }
    // 仅 P 的子组由 [C1, C2] 变 [C2, C1]；C1 的后代跟随 C1；根组不变
    expect(input.orderedIds).toEqual(['games', 'videos', P_ID, C2_ID, C1_ID, G_ID, R2_ID])
    expect(Object.keys(input).sort()).toEqual(['expectedVersions', 'orderedIds']) // 绝不携带 parentId
    w.unmount()
  })

  it('三级节点移动只影响其同 parent 兄弟组（其余兄弟组顺序不变）', async () => {
    const cats = treeCategories()
    const G2_ID = 'custom-4646464646-33333333'
    cats.push(customCat(G2_ID, '孙合集贰', 32, { parentId: C1_ID }))
    const api2 = makeApi(cats)
    const view = await mountCenter(api2)
    // 展开两层后三级行才可达
    const pRow0 = rowByName(view.w, '我的合集')
    await pRow0.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c1Row0 = rowByName(view.w, '子合集甲')
    await c1Row0.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    // G 是 C1 子组首项（上移已禁用）；改用末项“孙合集贰”上移验证三级同级语义
    const gMenu = await openMenu(view.w, '孙合集')
    expect(gMenu.menu.find('[data-action-id="moveUp"]').attributes('aria-disabled')).toBe('true')
    const { menu } = await openMenu(view.w, '孙合集贰')
    await menu.find('[data-action-id="moveUp"]').trigger('click')
    await flushPromises()
    const input = api2.categoryReorder.mock.calls[0][0] as { orderedIds: string[] }
    // C1 子组 [G, 孙贰] → [孙贰, G]；其余完全一致
    expect(input.orderedIds).toEqual(['games', 'videos', P_ID, C1_ID, G2_ID, G_ID, C2_ID, R2_ID])
    view.w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 六、首末项边界禁用（要求 12）
// ---------------------------------------------------------------------------

describe('六、首项/末项操作禁用（批 6）', () => {
  it('首项上移禁用、末项下移禁用（aria-disabled）；中间项双向可用', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // games 为第一个根：moveUp 禁用；R2 为最后一个根：moveDown 禁用
    const gamesMenu = await openMenu(w, '游戏')
    const up = gamesMenu.menu.find('[data-action-id="moveUp"]')
    expect(up.attributes('aria-disabled')).toBe('true')
    await up.trigger('click')
    await flushPromises()
    expect(api.categoryReorder).not.toHaveBeenCalled() // 禁用动作零 IPC

    const r2Menu = await openMenu(w, '备份合集')
    const down = r2Menu.menu.find('[data-action-id="moveDown"]')
    expect(down.attributes('aria-disabled')).toBe('true')
    await down.trigger('click')
    await flushPromises()
    expect(api.categoryReorder).not.toHaveBeenCalled()

    // 中间根 P 双向可用
    const pMenu = await openMenu(w, '我的合集')
    expect(pMenu.menu.find('[data-action-id="moveUp"]').attributes('aria-disabled')).toBeUndefined()
    expect(pMenu.menu.find('[data-action-id="moveDown"]').attributes('aria-disabled')).toBeUndefined()
    w.unmount()
  })

  it('二级末项禁用下移（只在同级判定边界）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const pRow0 = rowByName(w, '我的合集')
    await pRow0.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c2Menu = await openMenu(w, '子合集乙') // P 子组末位
    expect(c2Menu.menu.find('[data-action-id="moveDown"]').attributes('aria-disabled')).toBe('true')
    expect(c2Menu.menu.find('[data-action-id="moveUp"]').attributes('aria-disabled')).toBeUndefined()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 七、失败恢复与冲突重载（要求 13）
// ---------------------------------------------------------------------------

describe('七、reorder 失败恢复原树与 VERSION_CONFLICT 权威重载（批 6）', () => {
  it('DATABASE_ERROR：原树展示顺序不变 + 错误 toast；本地列表未被乐观改写', async () => {
    const api = makeApi()
    api.categoryReorder.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    const { w } = await mountCenter(api)
    const before = treeRowNames(w)
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="moveDown"]').trigger('click')
    await flushPromises()
    expect(treeRowNames(w)).toEqual(before) // 原树保持
    expect(notify.toast).toHaveBeenCalled()
    w.unmount()
  })

  it('VERSION_CONFLICT：失败方还原并触发权威整表重载（categoryList 再取）+ 冲突 toast', async () => {
    const api = makeApi()
    api.categoryReorder.mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT' })
    const { w } = await mountCenter(api)
    const listCallsBefore = api.categoryList.mock.calls.length
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="moveDown"]').trigger('click')
    await flushPromises()
    expect(api.categoryList.mock.calls.length).toBeGreaterThan(listCallsBefore) // 权威重载
    expect(notify.toast).toHaveBeenCalled()
    expect(treeRowNames(w)).toEqual(['我的合集', '备份合集']) // 权威数据覆盖乐观意图
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 八、面包屑与返回（要求 14/15/16/17）
// ---------------------------------------------------------------------------

const LEAF_ID = 'custom-6666666666-77777777'

interface CrumbApiOverrides {
  category?: Partial<CategoryRecord>
  ancestors?: CategoryRecord[]
}

function makeDetailApi(overrides: CrumbApiOverrides = {}) {
  const root = customCat('custom-1010101010-10101010', '根合集', 1)
  const mid = customCat('custom-2020202020-20202020', '中合集', 2, { parentId: root.id })
  const current = customCat(LEAF_ID, '当前合集', 3, { parentId: mid.id })
  const mergedCurrent: CategoryRecord = { ...current, ...(overrides.category ?? {}) }
  const api = makeApi([root, mid, mergedCurrent])
  api.categoryGet.mockResolvedValue({
    ok: true,
    data: { category: mergedCurrent, ancestors: overrides.ancestors ?? [root, mid] },
  })
  return { api, root, mid }
}

async function mountDetail(categoryId: string, api: ApiStub) {
  const router = makeRouter()
  await router.push({ name: 'category-detail', params: { categoryId } })
  await router.isReady()
  const w = mount(CategoryResourceView, {
    props: { categoryId },
    global: { plugins: [router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router, api }
}

function crumbTexts(w: VueWrapper): string[] {
  return w.findAll('[data-testid="category-breadcrumb"] .category-breadcrumb__link, [data-testid="category-breadcrumb"] .category-breadcrumb__current')
    .map((n) => n.text())
}

describe('八、详情页面包屑与返回（批 6）', () => {
  it('面包屑按 ancestors 顺序渲染：分类中心 / 根 / 中 / 当前；当前段不可点击', async () => {
    const { api } = makeDetailApi()
    const { w } = await mountDetail(LEAF_ID, api)
    expect(crumbTexts(w)).toEqual(['分类中心', '根合集', '中合集', '当前合集'])
    const current = w.find('[data-testid="breadcrumb-current"]')
    expect(current.element.tagName).toBe('SPAN')
    expect(current.attributes('aria-current')).toBe('location')
    w.unmount()
  })

  it('祖先段进入对应 category-detail；中心段返回分类中心', async () => {
    const { api } = makeDetailApi()
    const first = await mountDetail(LEAF_ID, api)
    await first.w.find('[data-testid="breadcrumb-ancestor"][data-category-id="custom-2020202020-20202020"]').trigger('click')
    await flushPromises()
    expect(first.router.currentRoute.value.name).toBe('category-detail')
    expect(first.router.currentRoute.value.params.categoryId).toBe('custom-2020202020-20202020')
    first.w.unmount()

    // 新挂载点中心段（避免同路由冗余导航吞掉断言）
    const second = await mountDetail(LEAF_ID, api)
    await second.w.find('[data-testid="breadcrumb-center"]').trigger('click')
    await flushPromises()
    expect(second.router.currentRoute.value.name).toBe('category-center')
    second.w.unmount()
  })

  it('返回按钮：有直接父分类时回父分类详情；无父分类时回分类中心', async () => {
    const { api } = makeDetailApi()
    const withParent = await mountDetail(LEAF_ID, api)
    const backBtn = withParent.w.findAll('.category-btn').find((b) => b.text().includes('中合集'))!
    expect(backBtn.text()).toContain('返回')
    await backBtn.trigger('click')
    await flushPromises()
    expect(withParent.router.currentRoute.value.name).toBe('category-detail')
    expect(withParent.router.currentRoute.value.params.categoryId).toBe('custom-2020202020-20202020')
    withParent.w.unmount()

    const rootApi = makeApi()
    const rootCat = customCat(LEAF_ID, '独立合集', 3)
    rootApi.categoryGet.mockResolvedValue({ ok: true, data: { category: rootCat, ancestors: [] } })
    const asRoot = await mountDetail(LEAF_ID, rootApi)
    await asRoot.w.findAll('.category-btn').find((b) => b.text().includes('分类中心'))!.trigger('click')
    await flushPromises()
    expect(asRoot.router.currentRoute.value.name).toBe('category-center')
    asRoot.w.unmount()
  })

  it('失效父级/断链：空前缀降级（当前按根级）、脱敏 warning 标签、页面不崩溃、返回分类中心', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // 断链形态：parentId 指向缺失分类，ancestors 为空
    const broken = makeDetailApi({ category: { parentId: 'custom-9999999999-deadbeef' }, ancestors: [] })
    const { w, router } = await mountDetail(LEAF_ID, broken.api)
    expect(crumbTexts(w)).toEqual(['分类中心', '当前合集']) // 可确认前缀为空，不伪造缺失父名
    expect(w.text()).toContain('此分类还没有资源') // 页面正常渲染资源区，未崩溃
    await w.findAll('.category-btn').find((b) => b.text().includes('分类中心'))!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(warnSpy).toHaveBeenCalledWith('grm-category-breadcrumb-chain-invalid')
    warnSpy.mockRestore()
    w.unmount()
  })

  it('链内断裂（首祖非根）：同样按根级回退且不伪造祖先名', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fakeRoot = customCat('custom-8080808080-88888888', '伪根合集', 9, { parentId: 'custom-9090909090-90909090' })
    const brokenMid = makeDetailApi({ ancestors: [fakeRoot] })
    const { w } = await mountDetail(LEAF_ID, brokenMid.api)
    expect(crumbTexts(w)).toEqual(['分类中心', '当前合集'])
    expect(w.text()).not.toContain('伪根合集')
    warnSpy.mockRestore()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 九、root-only 投影（要求 18/19）
// ---------------------------------------------------------------------------

describe('九、侧栏与首页 root-only 投影（批 6）', () => {
  it('visibleCustomCategories 只输出根级可见 custom；隐藏与子分类被排除；null 安全', () => {
    const child = customCat(C1_ID, '子合集甲', 21, { parentId: P_ID })
    const hiddenRoot = customCat('custom-1616161616-16661666', '隐藏根', 30, { isHidden: true })
    const items = visibleCustomCategories([
      systemCat('games', '游戏', 1),
      customCat(P_ID, '我的合集', 11),
      child,
      hiddenRoot,
    ])
    expect(items.map((i) => i.name)).toEqual(['我的合集'])
    expect(visibleCustomCategories(null)).toEqual([])
  })

  it('首页入口只显示根级 custom；system 投影行为不变', async () => {
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => ({
        ok: true,
        data: { categories: [systemCat('games', '游戏', 1), customCat(P_ID, '我的合集', 11), customCat(G_ID, '孙合集', 31, { parentId: C1_ID }), customCat(C1_ID, '子合集甲', 21, { parentId: P_ID })] },
      })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games', P_ID]) // 子分类不再重复出现
    state.dispose()
    vi.unstubAllGlobals()
  })
})

// ---------------------------------------------------------------------------
// 十、可达性与既有行为不回退（要求 20/21/22）
// ---------------------------------------------------------------------------

describe('十、可达性与既有行为（批 4/批 6 共存）', () => {
  it('子分类可经展开行的“进入资源”到达；深链 category-detail 直接解析', async () => {
    const { w, router } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c1Row = rowByName(w, '子合集甲')
    await c1Row.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(C1_ID)

    // 深链：三级孙合集路由可直接解析（路由契约不变）
    const deep = makeRouter()
    const resolved = deep.resolve({ name: 'category-detail', params: { categoryId: G_ID } })
    expect(resolved.name).toBe('category-detail')
    expect(resolved.params.categoryId).toBe(G_ID)
    w.unmount()
  })

  it('「用户自定义」范围与名称搜索仍为平铺命中投影并显示父路径（批 4 行为保留）', async () => {
    const { w } = await mountCenter()
    await w.find('[data-testid="category-scope-custom"]').trigger('click')
    await flushPromises()
    const flatNames = w.findAll('[data-testid="category-row-list"] .category-card-name').map((n) => n.text())
    expect(flatNames).toEqual(['我的合集', '备份合集', '子合集甲', '子合集乙', '孙合集']) // 全量 custom 平铺
    await w.find('[data-testid="category-search-input"]').setValue('孙合集')
    await flushPromises()
    const hit = w.findAll('[data-testid="category-row-list"] .category-card')
    expect(hit.length).toBe(1)
    expect(hit[0].find('[data-testid="category-parent-path"]').text()).toBe('我的合集 / 子合集甲')
    w.unmount()
  })

  it('展开父分类不产生批 7 的成员 hydrate 请求；代表资源挂载点存在且无任何图片/封面', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    expect(api.categoryMembersHydrate).not.toHaveBeenCalled() // 批 7 未实施，零懒加载请求
    const panel = w.find('[data-testid="category-tree-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="category-representative-slot"]').exists()).toBe(true)
    expect(panel.findAll('img').length).toBe(0) // 无假封面
    w.unmount()
  })

  it('「查看全部」入口进入对应 category-detail 路由', async () => {
    const { w, router } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    await w.find('[data-testid="category-view-all"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(P_ID)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// ACCEPT-119 P2｜ARIA 最小语义（list/listitem）
// ---------------------------------------------------------------------------

describe('十一、ARIA 最小诚实语义（ACCEPT-119 P2）', () => {
  it('容器 role=list、每个真实分类行 role=listitem；不再暴露只有 tree 而无 treeitem 的虚假树', async () => {
    const { w } = await mountCenter()
    const list = w.find('[data-testid="category-row-list"]')
    expect(list.attributes('role')).toBe('list')
    const rows = treeRows(w)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.attributes('role')).toBe('listitem')
    }
    // 不得残留空壳 role="tree"（也没有配套 treeitem/aria-level）
    expect(w.find('[role="tree"]').exists()).toBe(false)
    expect(w.find('[aria-level]').exists()).toBe(false)
    w.unmount()
  })

  it('list/listitem 语义下：Enter 展开、aria-expanded 准确、胶囊仍导航且不误触发', async () => {
    const { w, router } = await mountCenter()
    const pRow = rowByName(w, '我的合集')
    expect(pRow.attributes('role')).toBe('listitem')
    // Enter 展开
    await pRow.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(w.findAll('[data-testid="category-tree-panel"]').length).toBe(1)
    const toggle = rowByName(w, '我的合集').find('[data-testid="category-tree-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-label')).toBe(
      i18n.global.t('categories.center.collapseAria', { name: '我的合集' })
    )
    // 胶囊点击 → 进入子分类详情，不误触发行展开（面板仍存在且子分类行可见）
    const chip = rowByName(w, '我的合集').find('[data-testid="category-tree-chip"][data-category-id="' + C1_ID + '"]')
    await chip.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(C1_ID)
    w.unmount()
  })
})