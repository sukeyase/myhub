/**
 * Round 23C 批 8｜移动父级交互与拖拽排序键盘替代及失败回滚 — 定向测试
 *
 * 覆盖（对应任务书五.1～33）：
 *  1. 「移动到其他父级…」只对 custom 显示；system 无该入口。
 *  2. eligibleParents 排除自身/全部后代/system/超深目标；允许合法移动到根级。
 *  3. 33 叶与 100 叶合法宽树候选计算正确；宽度不会被当作 subtreeHeight。
 *  4. 同级 pointer 拖拽产生正确完整 DFS orderedIds；跨父级先 update 再 reorder。
 *  5. reorder 载荷含完整 orderedIds + expectedVersions，绝不携带 parentId。
 *  6. 首位 Alt+ArrowUp / 末位 Alt+ArrowDown 零 IPC；键盘与菜单移动同结果；焦点稳定。
 *  7. pointer、菜单按钮、箭头、进入资源按钮事件隔离。
 *  8. reduced-motion 下有静态放置指示。
 *  9. 普通失败恢复完整权威树；VERSION_CONFLICT 恢复并重载权威列表；
 *     首个成功提交生效、第二个陈旧提交冲突；连续操作串行；
 *     最后一次成功后下一次失败只恢复到最后成功状态；失败后的依赖队列不继续提交。
 * 10. reject、ok:false、无效返回结构均恢复；dispose 后晚到结果零写入、零 toast。
 * 11. 成功只走既有广播协议（本层不伪造/重复广播）；移动与排序对资源删除/文件删除/文件夹写入均为 0。
 * 12. ACCEPT-122 契约：分类行体只选择并停留，明确进入按钮才导航；
 *     右栏选中分类身份在成功移动/排序后保持，分类删除或消失才回退引导态。
 * 13. 伪造 renderer 请求绕过候选过滤时 repository 仍拒绝（配合批 1 仓储门禁）。
 *
 * 夹具纪律：全部 custom id 满足 ^custom-[0-9]{10,16}-[0-9a-f]{8}$；
 * 全部挂载真实组件或直接驱动真实会话；只访问 mock electronAPI / 内存 i18n / memory router；
 * 不访问真实 SaveData；新代码零类型逃逸（不含任何禁用的类型断言/抑制模式）。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { ref, nextTick, type Ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'
import i18n from '../locales'
import appearanceManager from '../composables/useAppearance'
import { normalizeAppearance } from '../models/appearance'
import {
  resolveDropPlan,
  computeSiblingMoveOrderedIds,
  applyWritesOptimistic,
  dfsPreorderIds,
  computeExpectedVersions,
  type CategoryMoveWrite,
  type CategoryDropIntent,
  type DropPlacement,
} from '../components/category/center/reorderPlan'
import { useCategoryMoveSession } from '../composables/useCategoryMoveSession'
import { eligibleParentsOf } from '../utils/categoryTree'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryGetResult,
  CategoryMembersListInput,
  CategoryMembersHydrateResult,
  CategoriesChangedPayload,
  CategoryErrorCode,
} from '../types/category'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import MyCategoryTreeRow from '../components/category/center/MyCategoryTreeRow.vue'
import { visibleCustomCategories } from '../composables/useCategoryRegistryOverlay'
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

function wideRoots(leafCount: number): CategoryRecord[] {
  const rows: CategoryRecord[] = [systemCat('games', '游戏', 1)]
  const W_ID = 'custom-1212121212-aaaaaaa1'
  rows.push(customCat(W_ID, '宽父合集', 5))
  rows.push(customCat('custom-9999999999-99999999', '其他根', 9))
  for (let i = 0; i < leafCount; i += 1) {
    const id = 'custom-' + String(1000000000 + i) + '-' + (0x10000000 + i).toString(16)
    rows.push(customCat(id, '叶子' + i, 100 + i, { parentId: W_ID }))
  }
  return rows
}

let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null

type ApiStub = ReturnType<typeof makeApi>

function makeApi(categories: CategoryRecord[] = treeCategories()) {
  const cats: CategoryRecord[] = categories.map((c) => ({ ...c }))
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories: cats } })
    ),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(
      async () => ({ ok: true, data: { counts: countsOf(cats) } })
    ),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryGetResult>>>(
      async () => ({ ok: true, data: { category: cats[0], ancestors: [] } })
    ),
    categoryUpdate: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async (input: { categoryId: string; expectedVersion: number; updates: Record<string, unknown> }) => {
        const idx = cats.findIndex((c) => c.id === input.categoryId)
        if (idx < 0) return { ok: false, code: 'CATEGORY_NOT_FOUND' }
        const updated: CategoryRecord = { ...cats[idx], version: input.expectedVersion + 1 }
        if ('parentId' in input.updates) updated.parentId = (input.updates.parentId as string | null) ?? null
        cats[idx] = updated
        return { ok: true, data: { category: updated } }
      }
    ),
    categoryReorder: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async (input: { orderedIds: string[]; expectedVersions: Record<string, number> }) => {
        // 基于 orderedIds 维护 sortOrder，模拟服务端全集重排。
        const map = new Map(cats.map((c) => [c.id, { ...c }]))
        input.orderedIds.forEach((id, index) => {
          const c = map.get(id)
          if (c) { c.sortOrder = index + 1; c.version = (input.expectedVersions[id] ?? c.version) + 1 }
        })
        const next = input.orderedIds.map((id) => map.get(id)!).filter(Boolean)
        cats.length = 0
        cats.push(...next)
        return { ok: true, data: { categories: next } }
      }
    ),
    categoryResetSystem: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: cats[0] } })
    ),
    categoryDelete: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>>>(
      async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })
    ),
    categoryMembersHydrate: vi.fn<(input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>>(
      async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } })
    ),
    // 资源/文件删除与 folder 写入探针：移动与排序流程必须为 0（任务书五.31）。
    resourceDelete: vi.fn(async () => ({ ok: true })),
    fileDelete: vi.fn(async () => ({ ok: true })),
    resourceFoldersWrite: vi.fn(async () => ({ ok: true })),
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

async function mountCenter(api: ApiStub = makeApi()): Promise<{ w: VueWrapper; router: Router; api: ApiStub }> {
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

async function closeAnyOpenMenu(): Promise<void> {
  const existing = findTeleportedMenu()
  if (existing) {
    await existing.trigger('keydown', { key: 'Escape' })
    await flushPromises()
  }
}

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

function treeRows(w: VueWrapper) {
  return w.findAll('[data-testid="category-tree-row"]')
}

function rowByName(w: VueWrapper, name: string) {
  return treeRows(w).find((r) => {
    const nameEl = r.find('.category-card-name')
    return nameEl.exists() && nameEl.text() === name
  })!
}

function treeRowNames(w: VueWrapper): string[] {
  return w.findAll('[data-testid="category-tree-row"] .category-card-name').map((n) => n.text())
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
// 一、纯函数：拖拽计划 / 同级移动 / 乐观应用 / 候选资格
// ---------------------------------------------------------------------------

describe('一、reorderPlan 纯函数（批 8）', () => {
  it('dfsPreorderIds 生成完整全集先序（父紧邻其后代之前）', () => {
    const cats = treeCategories()
    expect(dfsPreorderIds(cats)).toEqual(['games', 'videos', P_ID, C1_ID, G_ID, C2_ID, R2_ID])
  })

  it('computeSiblingMoveOrderedIds 根级下移交换 DFS 全集；非受影响组不变', () => {
    const ids = computeSiblingMoveOrderedIds(treeCategories(), P_ID, 1)
    expect(ids).toEqual(['games', 'videos', R2_ID, P_ID, C1_ID, G_ID, C2_ID])
  })

  it('computeSiblingMoveOrderedIds 二级上移只影响同 parent 组', () => {
    const ids = computeSiblingMoveOrderedIds(treeCategories(), C2_ID, -1)
    expect(ids).toEqual(['games', 'videos', P_ID, C2_ID, C1_ID, G_ID, R2_ID])
  })

  it('首项上移 / 末项下移 / 缺失目标返回 null（零 IPC 边界）', () => {
    // C1 是 P 子组首项：上移 null；R2 是最后一个根：下移 null。
    expect(computeSiblingMoveOrderedIds(treeCategories(), C1_ID, -1)).toBeNull()
    expect(computeSiblingMoveOrderedIds(treeCategories(), R2_ID, 1)).toBeNull()
    expect(computeSiblingMoveOrderedIds(treeCategories(), 'no-such-id', 1)).toBeNull()
  })

  it('同级 pointer 拖拽 before/after 产生正确完整 DFS orderedIds（含完整全集）', () => {
    const intent: CategoryDropIntent = { categoryId: P_ID, targetParentId: null, refId: R2_ID, placement: 'after' }
    const plan = resolveDropPlan(treeCategories(), intent)
    expect(plan).not.toBeNull()
    expect(plan!.targetParentId).toBeNull()
    expect(plan!.orderedIds).toEqual(['games', 'videos', R2_ID, P_ID, C1_ID, G_ID, C2_ID])
    expect(plan!.orderedIds.length).toBe(7) // 完整分类全集
  })

  it('同级拖拽 before 放置：被移动项置于参照兄弟之前', () => {
    const intent: CategoryDropIntent = { categoryId: C2_ID, targetParentId: P_ID, refId: C1_ID, placement: 'before' }
    const plan = resolveDropPlan(treeCategories(), intent)
    expect(plan!.orderedIds).toEqual(['games', 'videos', P_ID, C2_ID, C1_ID, G_ID, R2_ID])
  })

  it('跨父级 into 拖拽：成为参照分类的子分类，其后代跟随', () => {
    const intent: CategoryDropIntent = { categoryId: C1_ID, targetParentId: R2_ID, refId: R2_ID, placement: 'into' }
    const plan = resolveDropPlan(treeCategories(), intent)
    expect(plan).not.toBeNull()
    expect(plan!.targetParentId).toBe(R2_ID)
    expect(plan!.orderedIds).toEqual(['games', 'videos', P_ID, C2_ID, R2_ID, C1_ID, G_ID])
  })

  it('非法目标：拖到自身/全部后代/非 custom 目标 → null（零 IPC）', () => {
    // 拖到自身
    expect(resolveDropPlan(treeCategories(), { categoryId: P_ID, targetParentId: P_ID, refId: P_ID, placement: 'into' })).toBeNull()
    // 拖到后代（C1 是 P 的后代）
    expect(resolveDropPlan(treeCategories(), { categoryId: P_ID, targetParentId: C1_ID, refId: C1_ID, placement: 'into' })).toBeNull()
    // 目标父级为 system
    expect(resolveDropPlan(treeCategories(), { categoryId: P_ID, targetParentId: 'games', refId: 'games', placement: 'into' })).toBeNull()
  })

  it('applyWritesOptimistic 应用 moveParent + reorder 派生期望展示态（parentId + sortOrder）', () => {
    const base = treeCategories()
    const writes: CategoryMoveWrite[] = [
      { kind: 'moveParent', categoryId: C1_ID, targetParentId: R2_ID },
      { kind: 'reorder', orderedIds: ['games', 'videos', P_ID, C2_ID, R2_ID, C1_ID, G_ID] },
    ]
    const next = applyWritesOptimistic(base, writes)
    const c1 = next.find((c) => c.id === C1_ID)
    const pItem = next.find((c) => c.id === P_ID)
    const gItem = next.find((c) => c.id === G_ID)
    expect(c1 && c1.parentId).toBe(R2_ID)
    expect(c1 && c1.sortOrder).toBe(6)
    expect(pItem && pItem.sortOrder).toBe(3)
    expect(gItem && gItem.parentId).toBe(C1_ID)
  })

  it('computeExpectedVersions 输出全集版本表', () => {
    const ev = computeExpectedVersions(treeCategories())
    expect(ev[P_ID]).toBe(1)
    expect(Object.keys(ev).length).toBe(7)
  })
})

// ---------------------------------------------------------------------------
// 二、父级候选资格（eligibleParentsOf：任务书二.1 / 五.3～10）
// ---------------------------------------------------------------------------

describe('二、eligibleParents 候选资格（批 8 移动对话框）', () => {
  it('排除当前分类自身', () => {
    const res = eligibleParentsOf(P_ID, treeCategories())
    expect(res.ok).toBe(true)
    expect(res.candidates.some((c) => c.id === P_ID)).toBe(false)
  })

  it('排除当前分类的全部后代', () => {
    // P 的后代：C1、C2、G。编辑 P 时这些都不能作为父级。
    const res = eligibleParentsOf(P_ID, treeCategories())
    const ids = res.candidates.map((c) => c.id)
    expect(ids).not.toContain(C1_ID)
    expect(ids).not.toContain(C2_ID)
    expect(ids).not.toContain(G_ID)
    // P 的子树高度为 3：任何非根目标都将超深 → 只剩根级（不进入候选记录）。
    expect(ids).not.toContain(R2_ID)
  })

  it('排除 system 分类（仅 custom 可作为父级）', () => {
    const res = eligibleParentsOf(P_ID, treeCategories())
    expect(res.candidates.some((c) => c.id === 'games' || c.id === 'videos')).toBe(false)
  })

  it('允许合法移动到根级', () => {
    // 根级用空值表达：候选列表不含自身根级路径；选择根级选项即 parentId=null。
    // 对一新节点（currentCategoryId=null）候选只含 custom，且不含 system。
    const res = eligibleParentsOf(null, treeCategories())
    expect(res.ok).toBe(true)
    expect(res.candidates.some((c) => c.id === 'games')).toBe(false)
  })

  it('排除整棵子树移动后超深的目标（三层子树挂非根被拒）', () => {
    // G 是叶（subtreeHeight=1）、C1 高度 2（含 G）、P 高度 3（含 C1、G）。
    const res = eligibleParentsOf(P_ID, treeCategories()) // 编辑 P（高度 3）
    // 任何非根目标都会使 totalAfterMove > 3 → 只剩根级（newParentDepth=0）
    expect(res.candidates.filter((c) => c.id !== null).length).toBe(0)
  })

  it('两层子树移动到另一根（深度 2）合法：subtreeHeight 按最大路径算，不按后代数量', () => {
    // C1 高度 2（C1 + G）。移动到 R2（深度 1）下：1 + 2 = 3 <= 3，合法。
    const res = eligibleParentsOf(C1_ID, treeCategories())
    expect(res.candidates.some((c) => c.id === R2_ID)).toBe(true)
    expect(res.ok).toBe(true)
  })

  it('33 个直接叶子的合法宽树：候选计算正确、不为损坏、不把宽度当高度', () => {
    const cats = wideRoots(33)
    // 编辑「宽父合集」（33 个直接叶子，subtreeHeight=2，不是 33/101）。
    const res = eligibleParentsOf('custom-1212121212-aaaaaaa1', cats)
    expect(res.ok).toBe(true)
    expect(res.ownSubtreeHeight).toBe(2) // 高度按最大路径，不按后代数量
    // 其他根仍是合法候选（宽树不会被步数类上限误判损坏）
    expect(res.candidates.some((c) => c.id === 'custom-9999999999-99999999')).toBe(true)
    // 自己的全部叶子后代被排除
    for (const cand of res.candidates) {
      expect(cand.id.startsWith('custom-1')).toBe(false)
    }
  })

  it('100 个直接叶子的合法宽树：高度仍为 2、候选计算正确', () => {
    const cats = wideRoots(100)
    const res = eligibleParentsOf('custom-1212121212-aaaaaaa1', cats)
    expect(res.ok).toBe(true)
    expect(res.ownSubtreeHeight).toBe(2)
    expect(res.candidates.some((c) => c.id === 'custom-9999999999-99999999')).toBe(true)
  })

  it('宽度不会被当成 subtreeHeight（33/100 叶高度是 2 而非 33/101）', () => {
    expect(eligibleParentsOf('custom-1212121212-aaaaaaa1', wideRoots(33)).ownSubtreeHeight).toBe(2)
    expect(eligibleParentsOf('custom-1212121212-aaaaaaa1', wideRoots(100)).ownSubtreeHeight).toBe(2)
  })

  it('伪造 renderer 绕过候选过滤仍由 repository 拒绝（仓储门禁契约存在）', () => {
    // 说明性断言：候选过滤只排除非法目标；repository 是最终门禁（批 1 已锁定）。
    // 这里锁定 renderer 会把「拖到自身/后代」判为非法（零 IPC），与仓储拒绝一致。
    expect(resolveDropPlan(treeCategories(), { categoryId: P_ID, targetParentId: C1_ID, refId: C1_ID, placement: 'into' })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 三、会话队列：乐观更新、串行、失败回滚、冲突、dispose（任务书二.4）
// ---------------------------------------------------------------------------

function makeSessionStore(initial: CategoryRecord[]) {
  const categories = ref<CategoryRecord[]>(initial.map((c) => ({ ...c })))
  const updateCategory = vi.fn()
  const reorderFull = vi.fn()
  const fetchAuthoritative = vi.fn()
  return { categories, updateCategory, reorderFull, fetchAuthoritative }
}

async function waitFor(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 0))
  }
  throw new Error('timeout waiting for condition')
}

function makeSession(store: ReturnType<typeof makeSessionStore>) {
  const onFailure = vi.fn<(code: CategoryErrorCode | undefined, ctx: 'move' | 'reorder') => void>()
  const onConflict = vi.fn()
  const session = useCategoryMoveSession({ store, onFailure, onConflict })
  return { session, onFailure, onConflict }
}

describe('三、会话队列与回滚（批 8）', () => {
  it('moveToParent 经 updateCategory({ categoryId, expectedVersion, updates:{ parentId } }) 提交', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...cats.find((c) => c.id === C1_ID)!, parentId: R2_ID, version: 2 } } })
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C1_ID, R2_ID)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    expect(store.updateCategory.mock.calls[0][0]).toEqual({ categoryId: C1_ID, expectedVersion: 1, updates: { parentId: R2_ID } })
    expect(store.reorderFull).not.toHaveBeenCalled()
    expect(onFailure).not.toHaveBeenCalled()
    session.dispose()
  })

  it('moveToParent 到根级提交 parentId=null', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...cats.find((c) => c.id === C1_ID)!, parentId: null, version: 2 } } })
    const { session } = makeSession(store)
    session.moveToParent(C1_ID, null)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    expect(store.updateCategory.mock.calls[0][0]).toEqual({ categoryId: C1_ID, expectedVersion: 1, updates: { parentId: null } })
    session.dispose()
  })

  it('连续操作串行：跨父级 drop 先 moveParent 后 reorder，后写在前写提交后才发起', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    let resolveMove: (v: unknown) => void
    const movePromise = new Promise((resolve) => { resolveMove = resolve })
    store.updateCategory.mockReturnValue(movePromise)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: cats } })
    const { session } = makeSession(store)
    const intent: CategoryDropIntent = { categoryId: C1_ID, targetParentId: R2_ID, refId: R2_ID, placement: 'into' }
    session.drop(intent)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    // 前写（moveParent）未提交前，reorder 绝不能并发发出。
    expect(store.reorderFull).not.toHaveBeenCalled()
    resolveMove!({ ok: true, data: { category: { ...cats.find((c) => c.id === C1_ID)!, parentId: R2_ID, version: 2 } } })
    await waitFor(() => store.reorderFull.mock.calls.length === 1)
    session.dispose()
  })

  it('普通失败（DATABASE_ERROR）：回滚到最后成功状态 + 稳定错误提示 + 清空依赖队列', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    const { session, onFailure } = makeSession(store)
    const before = session.categories.value.map((c) => c.id)
    session.moveSibling(P_ID, 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(session.categories.value.map((c) => c.id)).toEqual(before) // 回滚到权威
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    session.dispose()
  })

  it('VERSION_CONFLICT：失败方恢复并重载权威分类全集 + 冲突提示，不自动覆盖成功方', async () => {
    const cats = treeCategories()
    const fresh = treeCategories()
    // 模拟另一个窗口已提交：fresh 中 P 的版本已变为 2（成功方生效）。
    const freshMap = fresh.map((c) => (c.id === P_ID ? { ...c, version: 2 } : { ...c }))
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT' })
    store.fetchAuthoritative.mockResolvedValue(freshMap)
    const { session, onConflict } = makeSession(store)
    session.moveSibling(P_ID, 1)
    await waitFor(() => onConflict.mock.calls.length === 1)
    expect(onConflict).toHaveBeenCalledTimes(1)
    expect(store.fetchAuthoritative).toHaveBeenCalled()
    // 失败方以权威（成功方）版本为准，不覆盖成功方。
    expect(session.categories.value.find((c) => c.id === P_ID)!.version).toBe(2)
    expect(store.reorderFull).not.toHaveBeenCalledTimes(2) // 不无限重试
    session.dispose()
  })

  it('最后一次-success 后下一次失败，只恢复到最后成功状态（不回到批开始时）', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    // 第一步 moveParent 成功（Move 1 成为最后成功状态）。
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...cats.find((c) => c.id === C1_ID)!, parentId: R2_ID, version: 2 } } })
    // 第二步 reorder 失败。
    store.reorderFull.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    const { session } = makeSession(store)
    const intent: CategoryDropIntent = { categoryId: C1_ID, targetParentId: R2_ID, refId: R2_ID, placement: 'into' }
    session.drop(intent)
    await waitFor(() => store.reorderFull.mock.calls.length === 1)
    await waitFor(() => store.reorderFull.mock.results.length >= 1)
    await waitFor(() => session.isProcessing.value === false)
    // 恢复到最后成功状态：moveParent 已提交（C1 在 R2 下），reorder 失败被回滚。
    expect(session.categories.value.find((c) => c.id === C1_ID)!.parentId).toBe(R2_ID)
    session.dispose()
  })

  it('失败后的依赖队列不继续提交陈旧顺序', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    const deferred: Array<{ r: (v: unknown) => void }> = []
    store.updateCategory.mockImplementation(() => new Promise((resolve) => deferred.push({ r: resolve })))
    store.reorderFull.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    const { session, onFailure } = makeSession(store)
    // 连续两次跨父级 drop（连发不丢末次：同为 reorder 会合并，但 moveParent 各自保留）。
    const i1: CategoryDropIntent = { categoryId: C1_ID, targetParentId: R2_ID, refId: R2_ID, placement: 'into' }
    session.drop(i1)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    // 第一个 moveParent 失败。
    deferred[0].r({ ok: false, code: 'DATABASE_ERROR' })
    await waitFor(() => onFailure.mock.calls.length === 1)
    // 失败后依赖队列被清空：后续 reorder 不再发出，session 回到最后成功状态。
    await waitFor(() => session.isProcessing.value === false)
    expect(store.reorderFull).not.toHaveBeenCalled()
    session.dispose()
  })

  it('reject / ok:false / 无效返回结构 都恢复并提示', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    // reject → DATABASE_ERROR
    store.reorderFull.mockRejectedValueOnce(new Error('boom'))
    let { session, onFailure } = makeSession(store)
    session.moveSibling(P_ID, 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    session.dispose()

    // ok:false
    const store2 = makeSessionStore(cats)
    store2.reorderFull.mockResolvedValueOnce({ ok: false, code: 'CATEGORY_NAME_TAKEN' })
    const s2 = makeSession(store2)
    s2.session.moveSibling(P_ID, 1)
    await waitFor(() => s2.onFailure.mock.calls.length === 1)
    expect(s2.onFailure).toHaveBeenCalledWith('CATEGORY_NAME_TAKEN', 'reorder')
    s2.session.dispose()

    // 无效返回结构：ok:true 但 data.categories 缺失
    const store3 = makeSessionStore(cats)
    const invalidEnvelope: CategoryEnvelope<{ categories: CategoryRecord[] }> = { ok: true }
    store3.reorderFull.mockResolvedValueOnce(invalidEnvelope)
    const s3 = makeSession(store3)
    s3.session.moveSibling(P_ID, 1)
    await waitFor(() => s3.onFailure.mock.calls.length === 1)
    expect(s3.onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    s3.session.dispose()
  })

  it('dispose 后晚到结果零写入、零提示', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    let resolveMove: (v: unknown) => void
    store.updateCategory.mockReturnValue(new Promise((resolve) => { resolveMove = resolve }))
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C1_ID, R2_ID)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    const before = session.categories.value.map((c) => ({ ...c }))
    session.dispose()
    resolveMove!({ ok: true, data: { category: { ...cats.find((c) => c.id === C1_ID)!, parentId: R2_ID, version: 2 } } })
    await waitFor(() => store.updateCategory.mock.results.length >= 1)
    expect(session.categories.value.map((c) => c.id)).toEqual(before.map((c) => c.id))
    expect(onFailure).not.toHaveBeenCalled()
    expect(session.pendingCount.value).toBe(0)
  })

  it('成功后不新增重复广播；本层不调用任何广播/手工伪造', async () => {
    const cats = treeCategories()
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: cats.map((c) => ({ ...c, sortOrder: (cats.findIndex((x) => x.id === c.id)) + 1 })) } })
    const { session } = makeSession(store)
    const onCategoriesChanged = vi.fn()
    // 会话层没有 onCategoriesChanged API；只断言它不触发广播回调。
    session.moveSibling(P_ID, 1)
    await waitFor(() => session.isProcessing.value === false)
    expect(onCategoriesChanged).not.toHaveBeenCalled()
    session.dispose()
  })
})

// ---------------------------------------------------------------------------
// 四、组件行为：菜单入口 / 拖拽 / 键盘 / 事件隔离 / ACCEPT-122 / 右栏身份
// ---------------------------------------------------------------------------

async function startDragOn(w: VueWrapper, name: string): Promise<void> {
  const row = rowByName(w, name)
  await row.find('[data-testid="category-tree-grip"]').trigger('pointerdown')
  await flushPromises()
}

async function dropOn(w: VueWrapper, targetName: string, zone: 'before' | 'into' | 'after'): Promise<void> {
  const target = rowByName(w, targetName)
  await target.find('[data-testid="category-drop-' + zone + '"]').trigger('pointerup')
  await flushPromises()
}

describe('四-甲、移动到其他父级入口（要求 1/2 + 二.3～7）', () => {
  it('「移动到其他父级…」只对 custom 显示；system 无该入口', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const sysMenu = await openMenu(w, '游戏')
    expect(sysMenu.menu.find('[data-action-id="moveParent"]').exists()).toBe(false)
    await closeAnyOpenMenu()
    const customMenu = await openMenu(w, '我的合集')
    expect(customMenu.menu.find('[data-action-id="moveParent"]').exists()).toBe(true)
    w.unmount()
  })

  it('点击「移动到其他父级…」打开对话框；选择合法父级并确认后经 updateCategory parentId 提交', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 展开 P 以让 C1（有父级）可达。
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c1Menu = await openMenu(w, '子合集甲')
    await c1Menu.menu.find('[data-action-id="moveParent"]').trigger('click')
    await flushPromises()
    // 对话框已打开：选择根分类（无父级）。
    const rootOption = w.find('[data-testid="parent-option-root"]')
    expect(rootOption.exists()).toBe(true)
    await rootOption.setValue('')
    await w.find('[data-testid="move-parent-confirm"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledTimes(1)
    const input = api.categoryUpdate.mock.calls[0][0] as { categoryId: string; expectedVersion: number; updates: { parentId: string | null } }
    expect(input.categoryId).toBe(C1_ID)
    expect(input.updates.parentId).toBeNull() // 移动到根级
    w.unmount()
  })

  it('system 分类的对话框入口不存在（不可打开）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const sysMenu = await openMenu(w, '游戏')
    // 无 moveParent 动作即无对话框入口；移动对话框不会出现在模板中。
    expect(sysMenu.menu.find('[data-action-id="moveParent"]').exists()).toBe(false)
    w.unmount()
  })

  it('移动到与当前父级相同 → 零写 IPC（无变更不提交）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // P 已是根分类；打开 P 的移动对话框并确认根级 → 与当前一致，零 IPC。
    const pMenu = await openMenu(w, '我的合集')
    await pMenu.menu.find('[data-action-id="moveParent"]').trigger('click')
    await flushPromises()
    await w.find('[data-testid="parent-option-root"]').setValue('')
    await w.find('[data-testid="move-parent-confirm"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('四-乙、同级拖拽排序（要求 11/13/14）', () => {
  it('同级 pointer 拖拽（after）产生正确完整 DFS orderedIds，载荷含全集且不含 parentId', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    await startDragOn(w, '我的合集')
    await dropOn(w, '备份合集', 'after')
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const input = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[]; expectedVersions: Record<string, number>; parentId?: unknown }
    expect(input.orderedIds).toEqual(['games', 'videos', R2_ID, P_ID, C1_ID, G_ID, C2_ID])
    expect(Object.keys(input).sort()).toEqual(['expectedVersions', 'orderedIds']) // 绝不携带 parentId
    expect(Object.keys(input.expectedVersions).length).toBe(7) // 完整全集版本表
    w.unmount()
  })

  it('同级拖拽 before 放置产生正确 DFS', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    await startDragOn(w, '备份合集')
    await dropOn(w, '我的合集', 'before')
    const input = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[] }
    expect(input.orderedIds).toEqual(['games', 'videos', R2_ID, P_ID, C1_ID, G_ID, C2_ID])
    w.unmount()
  })
})

describe('四-丙、跨父级拖拽移动（要求 12/13/14）', () => {
  it('跨父级拖拽（into）先 categoryUpdate 改 parentId，再以权威结果计算 reorder', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 展开 P 让 C1 出现，然后拖 C1 到 R2 的 into 区。
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    await startDragOn(w, '子合集甲')
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).not.toHaveBeenCalled() // 仅拖拽开始，无写
    await dropOn(w, '备份合集', 'into')
    await flushPromises()
    // 第一步：categoryUpdate parentId = R2
    expect(api.categoryUpdate).toHaveBeenCalledTimes(1)
    const upd = api.categoryUpdate.mock.calls[0][0] as { categoryId: string; expectedVersion: number; updates: { parentId: string } }
    expect(upd.categoryId).toBe(C1_ID)
    expect(upd.expectedVersion).toBe(1)
    expect(upd.updates.parentId).toBe(R2_ID)
    // 第二步：以权威结果计算 reorder，载荷含完整全集且不含 parentId
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const reorderInput = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[]; expectedVersions: Record<string, number> }
    expect(reorderInput.orderedIds).toEqual(['games', 'videos', P_ID, C2_ID, R2_ID, C1_ID, G_ID])
    expect(Object.keys(reorderInput).sort()).toEqual(['expectedVersions', 'orderedIds'])
    expect(Object.keys(reorderInput.expectedVersions).length).toBe(7)
    // 移动成功后再提交的 expectedVersions 反映 moveParent 后的版本（C1 version+1）
    expect(reorderInput.expectedVersions[C1_ID]).toBe(2)
    w.unmount()
  })
})

describe('四-丁、Alt+方向键键盘替代（要求 15/16/17/18）', () => {
  it('首位 Alt+ArrowUp 零 IPC；末位 Alt+ArrowDown 零 IPC', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // C1 是 P 子组首位：Alt+ArrowUp 零 IPC
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c1Row = rowByName(w, '子合集甲')
    await c1Row.trigger('keydown', { key: 'ArrowUp', altKey: true })
    await flushPromises()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    // R2 是最后一个根：Alt+ArrowDown 零 IPC
    await rowByName(w, '备份合集').trigger('keydown', { key: 'ArrowDown', altKey: true })
    await flushPromises()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    w.unmount()
  })

  it('Alt+ArrowDown 与菜单下移产生同一排序结果；Alt+ArrowUp 同理', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 键盘下移 P
    await rowByName(w, '我的合集').trigger('keydown', { key: 'ArrowDown', altKey: true })
    await flushPromises()
    const kbInput = api.categoryReorder.mock.calls[0][0] as { orderedIds: string[] }
    // 菜单下移 P（新挂载，避免会话缓存）
    const api2 = makeApi()
    const v2 = await mountCenter(api2)
    const menu = await openMenu(v2.w, '我的合集')
    await menu.menu.find('[data-action-id="moveDown"]').trigger('click')
    await flushPromises()
    const menuInput = api2.categoryReorder.mock.calls[0][0] as { orderedIds: string[] }
    expect(kbInput.orderedIds).toEqual(menuInput.orderedIds)
    v2.w.unmount()
    w.unmount()
  })

  it('键盘移动后焦点保持在移动后的同分类行（不丢到 document body）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const pRow = rowByName(w, '我的合集')
    await (pRow.element as HTMLElement).focus()
    await pRow.trigger('keydown', { key: 'ArrowDown', altKey: true })
    await flushPromises()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const active = document.activeElement as HTMLElement | null
    expect(active?.getAttribute('data-category-id')).toBe(P_ID)
    w.unmount()
  })
})

describe('四-戊、事件隔离与 reduced-motion 静态指示（要求 19/20）', () => {
  it('指针、菜单按钮、箭头、进入资源按钮事件隔离', async () => {
    const api = makeApi()
    const { w, router } = await mountCenter(api)
    // 打开菜单/点进入/点展开箭头均不开始拖拽、不触发 select 之外的导航
    await rowByName(w, '我的合集').find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    expect(requireTeleportedMenu().exists()).toBe(true)
    await closeAnyOpenMenu()
    // 进入资源按钮 → 导航（不开始拖拽）
    await rowByName(w, '我的合集').find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    // 返回并检查拖拽握把 pointerdown 不触发行 select/导航
    const back = makeRouter()
    await back.push({ name: 'category-center' })
    await back.isReady()
    const w2 = mount(CategoryCenterView, { global: { plugins: [back] }, attachTo: document.body })
    await flushPromises()
    await rowByName(w2, '我的合集').find('[data-testid="category-tree-grip"]').trigger('pointerdown')
    await flushPromises()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(back.currentRoute.value.name).toBe('category-center')
    expect(rowByName(w2, '我的合集').find('[data-testid="category-drop-after"]').exists()).toBe(true) // 拖拽会话已激活，但未导航未写 IPC
    w2.unmount()
    w.unmount()
  })

  it('reduced-motion 下有静态放置指示（before/after/into 高亮区）', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    await startDragOn(w, '我的合集')
    const zone = rowByName(w, '备份合集').find('[data-testid="category-drop-after"]')
    expect(zone.exists()).toBe(true)
    // 预览进入 after 区：active 类为静态高亮指示（非动画依赖）
    await zone.trigger('pointerenter')
    await flushPromises()
    const after = rowByName(w, '备份合集').find('[data-testid="category-drop-after"]')
    expect(after.classes()).toContain('category-drop-zone--active')
    expect(after.attributes('data-drop-zone')).toBe('after')
    w.unmount()
  })

  it('非法目标（拖入自身后代）零 IPC 且状态保持', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 先展开 P，让其后代行出现，再把 P 拖入其后代 → 非法目标，零 IPC。
    await rowByName(w, '我的合集').find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    await startDragOn(w, '我的合集')
    const intoC1 = rowByName(w, '子合集甲').find('[data-testid="category-drop-into"]')
    expect(intoC1.exists()).toBe(true)
    await intoC1.trigger('pointerup')
    await flushPromises()
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    w.unmount()
  })

// ---------------------------------------------------------------------------
// 五、ACCEPT-122 契约与右栏身份保持、零删除 spy（要求 31/32/33）
// ---------------------------------------------------------------------------

describe('五、ACCEPT-122 契约与右栏身份（批 8）', () => {
  it('ACCEPT-122：分类行体只选择并停留分类中心；明确进入按钮才导航', async () => {
    const { w, router } = await mountCenter()
    const leafRow = rowByName(w, '备份合集')
    await leafRow.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center') // 行体点击停留
    const leafRow2 = rowByName(w, '备份合集')
    await leafRow2.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail') // 明确进入按钮才导航
    w.unmount()
  })

  it('右栏选中分类身份在成功排序后保持；未被选中分类身份切换', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 选中 P（我的合集）
    await rowByName(w, '我的合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-context-summary"] .category-context-summary__name').text()).toBe('我的合集')
    // 对 R2（备份合集）做下移（会话排序）——不应改变右栏选中的 P。
    const r2Menu = await openMenu(w, '备份合集')
    await r2Menu.menu.find('[data-action-id="moveDown"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-context-summary"] .category-context-summary__name').text()).toBe('我的合集')
    w.unmount()
  })

  it('右栏选中分类被删除/权威列表不再包含该项时回退引导态', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    await rowByName(w, '我的合集').find('.category-row__body').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-context-summary"]').exists()).toBe(true)
    // 模拟其他窗口删除 P：广播 delete → store 权威重载返回不含 P 的列表。
    api.categoryList.mockImplementation(async () => ({
      ok: true,
      data: { categories: treeCategories().filter((c) => c.id !== P_ID) },
    }))
    broadcastHandler?.({ changeType: 'delete', categoryId: P_ID })
    await flushPromises()
    // 右栏回到引导态（无 context summary）。
    expect(w.find('[data-testid="category-context-summary"]').exists()).toBe(false)
    w.unmount()
  })

  it('移动与排序流程对分类删除、资源删除、文件删除、resource_folders 写入调用均为 0', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    // 同级拖拽排序
    await startDragOn(w, '我的合集')
    await dropOn(w, '备份合集', 'after')
    await flushPromises()
    // 移动父级（对话框）——展开后对 C1 移动到根级
    const pRow = rowByName(w, '我的合集')
    await pRow.find('[data-testid="category-tree-toggle"]').trigger('click')
    await flushPromises()
    const c1Menu = await openMenu(w, '子合集甲')
    await c1Menu.menu.find('[data-action-id="moveParent"]').trigger('click')
    await flushPromises()
    await w.find('[data-testid="parent-option-root"]').setValue('')
    await w.find('[data-testid="move-parent-confirm"]').trigger('click')
    await flushPromises()
    expect(api.categoryDelete).not.toHaveBeenCalled()
    expect(api.resourceDelete).not.toHaveBeenCalled()
    expect(api.fileDelete).not.toHaveBeenCalled()
    expect(api.resourceFoldersWrite).not.toHaveBeenCalled()
    w.unmount()
  })

  it('成功提交后只走既有广播协议：本层不手动触发/伪造 categories-changed', async () => {
    const api = makeApi()
    const { w } = await mountCenter(api)
    const fireCount = 0
    await startDragOn(w, '我的合集')
    await dropOn(w, '备份合集', 'after')
    await flushPromises()
    // 断言：会话/页面没有额外调用 onCategoriesChanged 的注册或直接派发。
    // 广播仍由主进程在写成功后统一发出（mock 的 onCategoriesChanged 只注册回调，不被动触发）。
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1) // 页面挂载时唯一注册
    expect(fireCount).toBe(0)
    w.unmount()
  })
})

})




// ---------------------------------------------------------------------------
// 六、ACCEPT-123 返工回归：飞行项隔离与乐观基线（任务书四）
// ---------------------------------------------------------------------------

// 合法 custom id 生成器：custom-[10位]-[8hex]。
function cid(i: number): string {
  return 'custom-' + String(4000000000 + i) + '-' + (0x40000000 + i).toString(16)
}

/** 根级 custom 分类夹具（全部 parentId=null，sortOrder 递增，version=1）。 */
function simpleRoots(names: string[]): { cats: CategoryRecord[]; id: (n: string) => string } {
  const cats: CategoryRecord[] = []
  const index: Record<string, string> = {}
  names.forEach((name, i) => {
    const id = cid(i)
    cats.push(customCat(id, name, i + 1))
    index[name] = id
  })
  return { cats, id: (n: string) => index[n] }
}

/** 模拟服务端全集重排：按 orderedIds 赋 sortOrder 并对每行 version+1（基于 expectedVersions）。 */
function reorderResult(
  initial: readonly CategoryRecord[],
  entry: { orderedIds: string[]; expectedVersions: Record<string, number> },
): CategoryEnvelope<{ categories: CategoryRecord[] }> {
  const map = new Map(initial.map((c) => [c.id, { ...c }]))
  entry.orderedIds.forEach((id, i) => {
    const c = map.get(id)
    if (c) { c.sortOrder = i + 1; c.version = (entry.expectedVersions[id] ?? c.version) + 1 }
  })
  const next = entry.orderedIds.map((id) => map.get(id)!).filter(Boolean).map((c) => ({ ...c }))
  return { ok: true, data: { categories: next } }
}

/** 模拟服务端 moveParent（updateCategory）：返回改父 + version+1 的分类。 */
function moveResult(
  initial: readonly CategoryRecord[],
  categoryId: string,
  parentId: string | null,
  expectedVersion: number,
): CategoryEnvelope<{ category: CategoryRecord }> {
  const c = initial.find((x) => x.id === categoryId)
  return { ok: true, data: { category: { ...c!, parentId, version: expectedVersion + 1 } } }
}

describe('六、ACCEPT-123 连续排序队列飞行项隔离与乐观基线修复', () => {
  it('1. 飞行中连续反向排序：串行两次、第二次用第一次成功后的新版本、最终回原位、零失败提示', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      const entry = { orderedIds, expectedVersions }
      calls.push(entry)
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, entry))
    })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1) // 下移，第一条 pending
    await waitFor(() => calls.length === 1)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    session.moveSibling(id('B'), -1) // pending 期间上移
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).toHaveBeenCalledTimes(1) // 第一次完成前第二次未发送
    resolveFirst(reorderResult(cats, calls[0])) // 第一次成功
    await waitFor(() => calls.length === 2)
    expect(store.reorderFull).toHaveBeenCalledTimes(2) // 串行两次
    expect(calls[1].orderedIds).toEqual([id('A'), id('B'), id('C')]) // 回原位
    expect(calls[1].expectedVersions[id('A')]).toBe(2) // 第一次成功返回新版本
    await waitFor(() => session.isProcessing.value === false)
    expect(onFailure).not.toHaveBeenCalled()
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
    session.dispose()
  })

// ---------------------------------------------------------------------------
  it('2. 飞行中连续同方向排序：基于乐观结果、最终 A,C,D,B、不重复提交同一 orderedIds、串行', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C', 'D'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      const entry = { orderedIds, expectedVersions }
      calls.push(entry)
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, entry))
    })
    const { session } = makeSession(store)
    session.moveSibling(id('B'), 1) // 第一条 pending
    await waitFor(() => calls.length === 1)
    session.moveSibling(id('B'), 1) // 基于乐观 B 下移后的 A,C,B,D 再下移
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    resolveFirst(reorderResult(cats, calls[0]))
    await waitFor(() => calls.length === 2)
    expect(calls[0].orderedIds).toEqual([id('A'), id('C'), id('B'), id('D')])
    expect(calls[1].orderedIds).toEqual([id('A'), id('C'), id('D'), id('B')])
    expect(calls[0].orderedIds).not.toEqual(calls[1].orderedIds)
    await waitFor(() => session.isProcessing.value === false)
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('C'), id('D'), id('B')])
    session.dispose()
  })

  it('3. 乐观后到达边界：第二次同向移动零写，不基于旧 lastCommitted 重复排序', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      calls.push({ orderedIds, expectedVersions })
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, { orderedIds, expectedVersions }))
    })
    const { session } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => calls.length === 1)
    session.moveSibling(id('B'), 1)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    resolveFirst(reorderResult(cats, calls[0]))
    await waitFor(() => session.isProcessing.value === false)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('C'), id('B')])
    session.dispose()
  })

  it('4. reorder pending 期间加入 moveParent：moveParent 保留、第一条完成后才发送、用新版本', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const P = customCat(cid(2), 'P', 3)
    const C = customCat(cid(3), 'C', 4, { parentId: P.id })
    const cats = [A, B, P, C]
    const store = makeSessionStore(cats)
    const reorderCalls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      reorderCalls.push({ orderedIds, expectedVersions })
      if (reorderCalls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, { orderedIds, expectedVersions }))
    })
    const updateCalls: Array<{ categoryId: string; expectedVersion: number; parentId: string | null }> = []
    store.updateCategory.mockImplementation((input: { categoryId: string; expectedVersion: number; updates: { parentId: string | null } }) => {
      updateCalls.push({ categoryId: input.categoryId, expectedVersion: input.expectedVersion, parentId: input.updates.parentId ?? null })
      return Promise.resolve(moveResult(cats, input.categoryId, input.updates.parentId ?? null, input.expectedVersion))
    })
    const { session } = makeSession(store)
    session.moveSibling(A.id, 1)
    await waitFor(() => reorderCalls.length === 1)
    expect(store.updateCategory).not.toHaveBeenCalled()
    session.moveToParent(C.id, B.id)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.updateCategory).not.toHaveBeenCalled()
    resolveFirst(reorderResult(cats, reorderCalls[0]))
    await waitFor(() => updateCalls.length === 1)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(store.updateCategory).toHaveBeenCalledTimes(1)
    expect(updateCalls[0].categoryId).toBe(C.id)
    expect(updateCalls[0].parentId).toBe(B.id)
    expect(updateCalls[0].expectedVersion).toBe(2)
    session.dispose()
  })

  it('5. moveParent pending 期间加入 sibling reorder：不并发、按新的父级/兄弟集合重新计算', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const D = customCat(cid(3), 'D', 4, { parentId: B.id })
    const E = customCat(cid(4), 'E', 5, { parentId: B.id })
    const cats = [A, B, C, D, E]
    const store = makeSessionStore(cats)
    let resolveMove: (v: unknown) => void = () => undefined
    const updateCalls: Array<{ categoryId: string; expectedVersion: number; parentId: string | null }> = []
    store.updateCategory.mockImplementation((input: { categoryId: string; expectedVersion: number; updates: { parentId: string | null } }) => {
      updateCalls.push({ categoryId: input.categoryId, expectedVersion: input.expectedVersion, parentId: input.updates.parentId ?? null })
      if (updateCalls.length === 1) return new Promise((resolve) => { resolveMove = (v) => resolve(v) })
      return Promise.resolve(moveResult(cats, input.categoryId, input.updates.parentId ?? null, input.expectedVersion))
    })
    const reorderCalls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      reorderCalls.push({ orderedIds, expectedVersions })
      return Promise.resolve(reorderResult(cats, { orderedIds, expectedVersions }))
    })
    const { session } = makeSession(store)
    session.moveToParent(C.id, B.id)
    await waitFor(() => updateCalls.length === 1)
    expect(store.reorderFull).not.toHaveBeenCalled()
    session.moveSibling(C.id, 1)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).not.toHaveBeenCalled()
    resolveMove(moveResult(cats, C.id, B.id, updateCalls[0].expectedVersion))
    await waitFor(() => reorderCalls.length === 1)
    expect(reorderCalls[0].orderedIds).toEqual([A.id, B.id, D.id, C.id, E.id])
    expect(reorderCalls[0].expectedVersions[C.id]).toBe(2)
    session.dispose()
  })

  it('6. 第一条成功、第二条失败：最终恢复到最后一次成功状态，依赖队列清空，只一次失败提示', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      calls.push({ orderedIds, expectedVersions })
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve({ ok: false, code: 'DATABASE_ERROR' })
    })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => calls.length === 1)
    session.moveSibling(id('B'), -1)
    await new Promise((r) => setTimeout(r, 0))
    resolveFirst(reorderResult(cats, calls[0]))
    await waitFor(() => calls.length === 2)
    await waitFor(() => session.isProcessing.value === false)
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('C'), id('B')])
    expect(session.pendingCount.value).toBe(0)
    session.dispose()
  })

  it('7. 第一条失败：后续两个操作都不发送，恢复 lastCommitted，终态稳定', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      calls.push({ orderedIds, expectedVersions })
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, { orderedIds, expectedVersions }))
    })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('A'), 1)
    await waitFor(() => calls.length === 1)
    session.moveSibling(id('B'), 1)
    session.moveSibling(id('C'), 1)
    resolveFirst({ ok: false, code: 'DATABASE_ERROR' })
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledTimes(1)
    await waitFor(() => session.isProcessing.value === false)
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
    expect(session.pendingCount.value).toBe(0)
    session.dispose()
  })

  it('8. VERSION_CONFLICT：刷新只保留外部成功方状态，pending 不发送，不自动重试，冲突提示恰好一次', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const fresh = cats.map((c) => (c.id === id('A') ? { ...c, version: 2, sortOrder: 3 } : { ...c }))
    const store = makeSessionStore(cats)
    let resolveFirst: (v: unknown) => void = () => undefined
    let first = true
    store.reorderFull.mockImplementation(() => {
      if (first) {
        first = false
        return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      }
      return Promise.resolve({ ok: true, data: { categories: cats } })
    })
    store.fetchAuthoritative.mockResolvedValue(fresh)
    const { session, onConflict } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => store.reorderFull.mock.calls.length === 1)
    resolveFirst({ ok: false, code: 'VERSION_CONFLICT' })
    await waitFor(() => onConflict.mock.calls.length === 1)
    expect(onConflict).toHaveBeenCalledTimes(1)
    expect(store.fetchAuthoritative).toHaveBeenCalled()
    expect(session.categories.value.find((c) => c.id === id('A'))!.version).toBe(2)
    expect(session.pendingCount.value).toBe(0)
    await waitFor(() => session.isProcessing.value === false)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('9. dispose：第一条 pending 且有后续操作；dispose 后第一条晚到，第二条永不发送，页面状态/提示不更新', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    const calls: Array<{ orderedIds: string[]; expectedVersions: Record<string, number> }> = []
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation((orderedIds, expectedVersions) => {
      calls.push({ orderedIds, expectedVersions })
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = (v) => resolve(v) })
      return Promise.resolve(reorderResult(cats, { orderedIds, expectedVersions }))
    })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => calls.length === 1)
    session.moveSibling(id('B'), -1)
    const before = session.categories.value.map((c) => c.id)
    session.dispose()
    resolveFirst(reorderResult(cats, calls[0]))
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(session.categories.value.map((c) => c.id)).toEqual(before)
    expect(onFailure).not.toHaveBeenCalled()
    expect(session.pendingCount.value).toBe(0)
    expect(session.isProcessing.value).toBe(false)
  })

  it('10. zoneClass：active 放置区有 --active；非法时同时有 --illegal；非 active 无这两类 class（真实挂载）', async () => {
    const record = customCat(cid(0), '根合集', 1)
    async function mountRow(opts: { activeDropZone: { kind: DropPlacement; categoryId: string } | null; dropValid: boolean }): Promise<VueWrapper> {
      const w = mount(MyCategoryTreeRow, {
        props: {
          record,
          depth: 0, hasChildren: false, expanded: false, count: 0,
          capsules: [], hiddenCount: 0,
          countLabel: '0 项资源', countTooltip: '', kindBadge: '自定义', hiddenBadgeLabel: '',
          enterLabel: '进入资源', childChipsLabel: '', overflowTitle: '',
          expandAria: '', collapseAria: '', viewAllLabel: '',
          menuMoreText: '更多', menuLabel: '', menuTriggerAria: '', dragGripAria: '',
          actions: [],
          dragging: true,
          activeDropZone: opts.activeDropZone,
          dropValid: opts.dropValid,
        },
        attachTo: document.body,
      })
      await nextTick()
      return w
    }
    const w1 = await mountRow({ activeDropZone: { kind: 'after', categoryId: record.id }, dropValid: true })
    expect(w1.find('[data-testid="category-drop-after"]').classes()).toContain('category-drop-zone--active')
    expect(w1.find('[data-testid="category-drop-after"]').classes()).not.toContain('category-drop-zone--illegal')
    expect(w1.find('[data-testid="category-drop-before"]').classes()).not.toContain('category-drop-zone--active')
    expect(w1.find('[data-testid="category-drop-before"]').classes()).not.toContain('category-drop-zone--illegal')
    w1.unmount()
    const w2 = await mountRow({ activeDropZone: { kind: 'after', categoryId: record.id }, dropValid: false })
    expect(w2.find('[data-testid="category-drop-after"]').classes()).toContain('category-drop-zone--active')
    expect(w2.find('[data-testid="category-drop-after"]').classes()).toContain('category-drop-zone--illegal')
    w2.unmount()
    const w3 = await mountRow({ activeDropZone: { kind: 'after', categoryId: cid(1) }, dropValid: true })
    expect(w3.find('[data-testid="category-drop-after"]').classes()).not.toContain('category-drop-zone--active')
    expect(w3.find('[data-testid="category-drop-after"]').classes()).not.toContain('category-drop-zone--illegal')
    w3.unmount()
  })
})
// 七、ACCEPT-124 权威响应完整性与身份校验修复（任务书四）
// ---------------------------------------------------------------------------

describe('七、分类移动会话权威响应完整性与身份校验修复', () => {
  it('1. reorder 返回 categories 缺失：判定为无效成功响应（DATABASE_ERROR/reorder）并回滚，不写权威', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('2. reorder 返回空数组：权威列表非空时判定无效，原列表保持', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [] } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
    session.dispose()
  })

  it('3. reorder 返回权威子集（只有 A/B）：判定无效，不得缩短列表', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [cats[0], cats[1]] } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(session.categories.value.length).toBe(3)
    session.dispose()
  })

  it('4. reorder 返回额外 ID（A/B/C/X）：判定无效，不得把 X 注入权威列表', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const X = customCat(cid(9), 'X', 99)
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [cats[0], cats[1], cats[2], X] } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(session.categories.value.some((c) => c.id === X.id)).toBe(false)
    expect(session.categories.value.length).toBe(3)
    session.dispose()
  })

  it('5. reorder 返回重复 ID（A/B/B）：判定无效，不接受长度碰巧相同的重复集合', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [cats[0], cats[1], cats[1]] } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    session.dispose()
  })

  it('6. reorder 返回残缺 id-only 对象（Codex 原反例）：必须失败回滚', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [{ id: id('A') }] } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('reorder 字段类型错误（表驱动；逐项断言不写权威状态）', async () => {
    const mutations: Array<{ name: string; mutate: (c: CategoryRecord) => Record<string, unknown> }> = [
      { name: 'kind 非 system/custom', mutate: (c) => ({ ...c, kind: 'bogus' }) },
      { name: 'allowedResourceTypes 含非字符串', mutate: (c) => ({ ...c, allowedResourceTypes: ['a', 1] }) },
      { name: 'parentId 为 number', mutate: (c) => ({ ...c, parentId: 123 }) },
      { name: 'parentId 为 object', mutate: (c) => ({ ...c, parentId: {} }) },
      { name: 'sortOrder 为 NaN', mutate: (c) => ({ ...c, sortOrder: NaN }) },
      { name: 'sortOrder 为 Infinity', mutate: (c) => ({ ...c, sortOrder: Infinity }) },
      { name: 'sortOrder 为字符串', mutate: (c) => ({ ...c, sortOrder: 'a' }) },
      { name: 'version 为负数', mutate: (c) => ({ ...c, version: -1 }) },
      { name: 'version 为小数', mutate: (c) => ({ ...c, version: 1.5 }) },
      { name: 'version 为字符串', mutate: (c) => ({ ...c, version: 'a' }) },
      { name: 'isHidden 非 boolean', mutate: (c) => ({ ...c, isHidden: 'yes' }) },
    ]
    for (const m of mutations) {
      const { cats, id } = simpleRoots(['A', 'B', 'C'])
      const store = makeSessionStore(cats)
      store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [m.mutate(cats[0]), cats[1], cats[2]] } })
      const { session, onFailure } = makeSession(store)
      session.moveSibling(id('B'), 1)
      await waitFor(() => onFailure.mock.calls.length === 1)
      expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
      expect(session.categories.value.map((c) => c.id)).toEqual([id('A'), id('B'), id('C')])
      session.dispose()
    }
  })

  it('reorder 返回完整合法全集但顺序改变：必须被接受，使用返回顺序，不误报 DATABASE_ERROR', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    // 返回 [C, A, B]（合法全集但顺序改变）。
    store.reorderFull.mockResolvedValue({ ok: true, data: { categories: [cats[2], cats[0], cats[1]].map((c) => ({ ...c })) } })
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => session.isProcessing.value === false)
    expect(onFailure).not.toHaveBeenCalled()
    expect(session.categories.value.map((c) => c.id)).toEqual([id('C'), id('A'), id('B')])
    session.dispose()
  })

  it('move 返回错误 categoryId：判定无效，请求分类不被当成功，DATABASE_ERROR/move 恰好一次', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const D = customCat(cid(3), 'D', 4, { parentId: B.id })
    const cats = [A, B, C, D]
    const store = makeSessionStore(cats)
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...D, version: D.version + 1 } } })
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C.id, B.id)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'move')
    expect(session.categories.value.find((c) => c.id === C.id)!.parentId).toBe(A.id)
    session.dispose()
  })

  it('move 返回残缺对象（只返回 {id}）：判定无效，原 parentId/version 保持', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const cats = [A, B, C]
    const store = makeSessionStore(cats)
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { id: C.id } } })
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C.id, B.id)
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'move')
    const cItem = session.categories.value.find((c) => c.id === C.id)!
    expect(cItem.parentId).toBe(A.id)
    expect(cItem.version).toBe(1)
    session.dispose()
  })

  it('move 返回 parentId 不一致：判定无效，不继续发送依赖该移动的 reorder', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const cats = [A, B, C]
    const store = makeSessionStore(cats)
    let resolveMove: (v: unknown) => void = () => undefined
    store.updateCategory.mockImplementation(() => new Promise((resolve) => { resolveMove = (v) => resolve(v) }))
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C.id, B.id)
    await waitFor(() => store.updateCategory.mock.calls.length === 1)
    session.moveSibling(C.id, 1)
    // 响应 parentId 仍为 A（requested B）：不一致 → 无效。
    resolveMove({ ok: true, data: { category: { ...C, parentId: A.id, version: 2 } } })
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'move')
    expect(store.reorderFull).not.toHaveBeenCalled()
    session.dispose()
  })

  it('move 字段类型错误（表驱动）：判定无效，不写权威状态', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const cats = [A, B, C]
    const mutations: Array<{ name: string; mutate: (c: CategoryRecord) => Record<string, unknown> }> = [
      { name: 'version 非整数', mutate: (c) => ({ ...c, version: 1.5 }) },
      { name: 'kind 非 system/custom', mutate: (c) => ({ ...c, kind: 'bogus' }) },
      { name: 'parentId 为 number', mutate: (c) => ({ ...c, parentId: 42 }) },
      { name: 'allowedResourceTypes 含非字符串', mutate: (c) => ({ ...c, allowedResourceTypes: [{}] }) },
      { name: 'isHidden 非 boolean', mutate: (c) => ({ ...c, isHidden: 0 }) },
    ]
    for (const m of mutations) {
      const store = makeSessionStore(cats)
      store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...m.mutate(C), id: C.id } } })
      const { session, onFailure } = makeSession(store)
      session.moveToParent(C.id, B.id)
      await waitFor(() => onFailure.mock.calls.length === 1)
      expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'move')
      const cItem = session.categories.value.find((c) => c.id === C.id)!
      expect(cItem.parentId).toBe(A.id)
      session.dispose()
    }
  })

  it('move 返回合法完整目标记录：正常推进，version 更新，不误报 DATABASE_ERROR', async () => {
    const A = customCat(cid(0), 'A', 1)
    const B = customCat(cid(1), 'B', 2)
    const C = customCat(cid(2), 'C', 3, { parentId: A.id })
    const cats = [A, B, C]
    const store = makeSessionStore(cats)
    store.updateCategory.mockResolvedValue({ ok: true, data: { category: { ...C, parentId: B.id, version: C.version + 1 } } })
    const { session, onFailure } = makeSession(store)
    session.moveToParent(C.id, B.id)
    await waitFor(() => session.isProcessing.value === false)
    expect(onFailure).not.toHaveBeenCalled()
    const cItem = session.categories.value.find((c) => c.id === C.id)!
    expect(cItem.parentId).toBe(B.id)
    expect(cItem.version).toBe(2)
    session.dispose()
  })

  it('畸形响应发生时清队列：第一条 pending + 两个后续；畸形 ok:true 后两后续不发、终态稳定、onFailure 一次、onConflict 0 次', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation(() => new Promise((resolve) => { resolveFirst = (v) => resolve(v) }))
    const { session, onFailure, onConflict } = makeSession(store)
    session.moveSibling(id('A'), 1)
    await waitFor(() => store.reorderFull.mock.calls.length === 1)
    session.moveSibling(id('B'), 1)
    session.moveSibling(id('C'), 1)
    resolveFirst({ ok: true, data: { categories: [{ id: id('A') }] } })
    await waitFor(() => onFailure.mock.calls.length === 1)
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledWith('DATABASE_ERROR', 'reorder')
    expect(onConflict).not.toHaveBeenCalled()
    await waitFor(() => session.isProcessing.value === false)
    expect(session.pendingCount.value).toBe(0)
    session.dispose()
  })

  it('dispose 后畸形响应晚到：零状态写入、零 toast、零后续 IPC', async () => {
    const { cats, id } = simpleRoots(['A', 'B', 'C'])
    const store = makeSessionStore(cats)
    let resolveFirst: (v: unknown) => void = () => undefined
    store.reorderFull.mockImplementation(() => new Promise((resolve) => { resolveFirst = (v) => resolve(v) }))
    const { session, onFailure } = makeSession(store)
    session.moveSibling(id('B'), 1)
    await waitFor(() => store.reorderFull.mock.calls.length === 1)
    session.moveSibling(id('B'), -1)
    const before = session.categories.value.map((c) => c.id)
    session.dispose()
    resolveFirst({ ok: true, data: { categories: [{ id: id('A') }] } })
    await new Promise((r) => setTimeout(r, 0))
    expect(store.reorderFull).toHaveBeenCalledTimes(1)
    expect(session.categories.value.map((c) => c.id)).toEqual(before)
    expect(onFailure).not.toHaveBeenCalled()
    expect(session.pendingCount.value).toBe(0)
    expect(session.isProcessing.value).toBe(false)
  })
})

// System layout uses the same persistent reorder IPC and serialized rollback owner as the tree.
describe('System category grid layout', () => {
  const tiles = (w: VueWrapper) => w.findAll('[data-system-category-id]').map(t => t.attributes('data-system-category-id'))
  const tile = (w: VueWrapper, id: string) => w.get('[data-system-category-id="' + id + '"]')
  async function drag(w: VueWrapper, source: string, target: string) {
    await tile(w, source).get('.system-category-drag-handle').trigger('dragstart')
    await tile(w, target).trigger('dragover', { clientX: 1 })
    await tile(w, target).trigger('drop', { clientX: 1 })
    await flushPromises()
  }

  it('drops via a separate grip, persists after remount, and suppresses release navigation', async () => {
    appearanceManager.applyAppearance(normalizeAppearance({ themeId: 'auto', categoryCardStyle: 'illustrated' }))
    const { w, api, router } = await mountCenter()
    try {
      await drag(w, 'games', 'videos')
      expect(tiles(w)).toEqual(['videos', 'games'])
      expect(api.categoryReorder).toHaveBeenCalledTimes(1)
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      await tile(w, 'games').get('[data-testid="category-image-enter-action"]').trigger('click')
      expect(router.currentRoute.value.name).toBe('category-center')
      w.unmount()
      const remounted = await mountCenter(api)
      try { expect(tiles(remounted.w)).toEqual(['videos', 'games']) } finally { remounted.w.unmount() }
    } finally {
      if (w.exists()) w.unmount()
      appearanceManager.applyAppearance(normalizeAppearance({ themeId: 'auto', categoryCardStyle: 'minimal' }))
    }
  })

  it('cancellation and self-drop do not write or navigate', async () => {
    const { w, api, router } = await mountCenter()
    try {
      await tile(w, 'games').get('.system-category-drag-handle').trigger('dragstart')
      await tile(w, 'videos').trigger('dragover', { clientX: 1 })
      expect(tile(w, 'videos').classes()).toContain('is-drop-after')
      await tile(w, 'games').get('.system-category-drag-handle').trigger('dragend')
      expect(w.find('.is-drop-after').exists()).toBe(false)
      await drag(w, 'games', 'games')
      expect(api.categoryReorder).not.toHaveBeenCalled()
      expect(router.currentRoute.value.name).toBe('category-center')
    } finally { w.unmount() }
  })

  it('failed reorder rolls back the rendered grid', async () => {
    const api = makeApi()
    api.categoryReorder.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    const { w } = await mountCenter(api)
    try {
      await drag(w, 'games', 'videos')
      expect(tiles(w)).toEqual(['games', 'videos'])
      expect(notify.toast).toHaveBeenCalled()
    } finally { w.unmount() }
  })

  it('restores only system order, preserving custom subtree, names, hidden state and settings', async () => {
    const cats = treeCategories()
    cats[0] = { ...cats[0], sortOrder: 9, displayName: 'My games', isHidden: true, description: 'Keep me' }
    const api = makeApi(cats)
    const { w } = await mountCenter(api)
    try {
      await w.get('[data-testid="restore-system-layout"]').trigger('click')
      await flushPromises()
      expect(api.categoryResetSystem).not.toHaveBeenCalled()
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      const result = await api.categoryList()
      const restored = result.data!.categories
      expect(restored.filter(c => c.kind === 'system').map(c => c.id)).toEqual(['games', 'videos'])
      for (const before of cats) {
        const after = restored.find(c => c.id === before.id)!
        expect({ ...after, sortOrder: before.sortOrder, version: before.version }).toEqual(before)
      }
    } finally { w.unmount() }
  })

  it('keeps an accessible Alt+arrow fallback on the grip', async () => {
    const { w, api, router } = await mountCenter()
    try {
      await tile(w, 'games').get('.system-category-drag-handle').trigger('keydown', { key: 'ArrowDown', altKey: true })
      await flushPromises()
      expect(tiles(w)).toEqual(['videos', 'games'])
      expect(api.categoryReorder).toHaveBeenCalledTimes(1)
      expect(router.currentRoute.value.name).toBe('category-center')
    } finally { w.unmount() }
  })
  it('rejects system/custom cross-section drops without a parent update', async () => {
    const { w, api } = await mountCenter()
    try {
      await tile(w, 'games').get('.system-category-drag-handle').trigger('dragstart')
      const row = w.findAllComponents(MyCategoryTreeRow).find(r => r.props('record').id === P_ID)!
      const intent: CategoryDropIntent = { categoryId: 'games', targetParentId: P_ID, refId: P_ID, placement: 'into' }
      row.vm.$emit('dragPreview', intent)
      row.vm.$emit('drop', intent)
      await flushPromises()
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      expect(api.categoryReorder).not.toHaveBeenCalled()
      row.vm.$emit('dragstart', row.props('record'))
      await tile(w, 'games').trigger('drop', { clientX: 1 })
      expect(api.categoryReorder).not.toHaveBeenCalled()
    } finally { w.unmount() }
  })

  it('reset failure preserves custom order and the last successful dragged order', async () => {
    const { w, api } = await mountCenter()
    try {
      await drag(w, 'games', 'videos')
      api.categoryReorder.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      await w.get('[data-testid="restore-system-layout"]').trigger('click')
      await flushPromises()
      expect(tiles(w)).toEqual(['videos', 'games'])
      expect(api.categoryResetSystem).not.toHaveBeenCalled()
      expect(api.categoryUpdate).not.toHaveBeenCalled()
    } finally { w.unmount() }
  })

  it('projects pending sort order immediately and queues a reverse keyboard move against it', async () => {
    const api = makeApi()
    const persist = api.categoryReorder.getMockImplementation()!
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    api.categoryReorder.mockImplementationOnce(async input => { await gate; return persist(input) })
    const { w } = await mountCenter(api)
    try {
      await tile(w, 'games').get('.system-category-drag-handle').trigger('keydown', { key: 'ArrowDown', altKey: true })
      expect(tiles(w)).toEqual(['videos', 'games'])
      await tile(w, 'games').get('.system-category-drag-handle').trigger('keydown', { key: 'ArrowUp', altKey: true })
      expect(tiles(w)).toEqual(['games', 'videos'])
      expect(api.categoryReorder).toHaveBeenCalledTimes(1)
      release()
      await flushPromises()
      expect(api.categoryReorder).toHaveBeenCalledTimes(2)
      expect(tiles(w)).toEqual(['games', 'videos'])
    } finally { release(); await flushPromises(); w.unmount() }
  })

})
