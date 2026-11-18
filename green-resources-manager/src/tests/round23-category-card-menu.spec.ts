/**
 * Round 23C 批 3｜分类中心收藏馆卡片行重构与权限更多菜单同批落地 — 定向测试
 * （ACCEPT-112 P1/P2 返工扩展版）
 *
 * 原有覆盖（27 例，全部保留，不削弱）：
 *  1. system 权限矩阵逐格断言（搜索/编辑/上移/下移/隐藏取消隐藏/恢复默认）。
 *  2. custom 权限矩阵逐格断言（搜索/编辑/上移/下移/隐藏取消隐藏/删除）。
 *  3. system 无删除、无移动父级。
 *  4. custom 无恢复默认、无移动父级。
 *  5. 所有菜单动作通过既有 useCategories/store 封装触发（api spy：update/reorder/reset/delete）。
 *  6. 进入分类继续使用 buildCategoryLocation（系统 → 稳定 pageId 路由；custom → category-detail）。
 *  7. unknown 数量不显示为 0（稳定占位，data-count-unknown=true）。
 *  8. 隐藏徽标与隐藏视觉状态（.category-card-hidden + 徽标）。
 *  9. 点击菜单不触发卡片进入（路由不变）。
 * 10. 键盘打开、漫游、Enter/Space 激活、Escape 关闭、焦点返回触发按钮。
 * 11. 删除危险项隔离（置底 + 分隔线）。
 * 12. 首项、末项与边界按键行为稳定（循环漫游）。
 * 13. 系统分类注册表顺序和可见性保持（顺序即返回顺序；showHidden 过滤纯视图）。
 * 14. 菜单关闭或组件卸载后不残留全局 pointerdown 监听器。
 *
 * 返工新增（浮层裁切修复 + 触发器样式所有权）：
 *  15. 打开后浮层是 document.body 直接子节点，不再是 .category-card 后代。
 *  16. system 卡与 custom 行使用同一条不受裁切的浮层路径（body 直挂 + position:fixed）。
 *  17. 浮层使用内联 fixed 定位（不依赖偶然布局，不受祖先 overflow 影响）。
 *  18. 模拟 trigger/menu getBoundingClientRect 后向下展开坐标正确。
 *  19. 下方空间不足时向上展开（data-menu-placement="above"）。
 *  20. 靠近视口右缘/左缘时水平夹取，不越出边界。
 *  21. 点击 Teleport 菜单内部不被当成外部点击，也不触发卡片进入。
 *  22. 菜单动作执行真实 store/router 调用（Teleport 后路径）。
 *  23. 外部 pointerdown 正常关闭。
 *  24. Escape 关闭并把焦点返回原触发按钮（Teleport 结构下）。
 *  25. resize/scroll 后按契约重新锚定触发器位置。
 *  26. 关闭与卸载后 pointerdown/resize/scroll 监听器全部成对移除（引用级配对）。
 *  27. 多张卡片依次打开菜单时不留多个活动浮层或监听器。
 *  28. 触发器样式由 CategoryMoreMenu 自身拥有（运行时 scope/class 断言 + 样式块结构契约）。
 *  29. 从菜单激活编辑/删除时对话框正常打开且焦点接管不被破坏；body 不残留浮层节点。
 *
 * 全部只访问 mock electronAPI / 内存 i18n / memory router，不访问真实 SaveData。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setLanguage } from '../locales'
import i18n from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryUpdateInput,
  CategoryReorderInput,
  CategoriesChangedPayload,
} from '../types/category'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import { findTeleportedMenu, requireTeleportedMenu, countActiveMenus, type TeleportedMenu } from './helpers'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
// 批 5：恢复默认确认改走 ConfirmService 应用内模态（原 window.confirm stub 移除）。
vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))
import confirmService from '../utils/ConfirmService'

const confirmMock = vi.mocked(confirmService.confirm)

const CUSTOM_ID = 'custom-1234567890-deadbeef'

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

let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null

function makeApi(
  categories: CategoryRecord[] = baseCategories(),
  counts: Record<string, number> = { games: 12, videos: 3, [CUSTOM_ID]: 5 },
) {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(
      async () => ({ ok: true, data: { counts } })
    ),
    categoryUpdate: vi.fn<(input: CategoryUpdateInput) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: customCat({ version: 3 }) } })
    ),
    categoryReorder: vi.fn<(input: CategoryReorderInput) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResetSystem: vi.fn<(input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: systemCat('games', '游戏', 1) } })
    ),
    categoryDelete: vi.fn<(input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>>>(
      async () => ({ ok: true, data: { removedMembers: 5, removedPending: 0 } })
    ),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: customCat({ version: 3 }) } })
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

type Mounted = Awaited<ReturnType<typeof mountView>>
type MountedWrapper = Mounted['w']

async function mountView(api = makeApi()) {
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

function cardByText(w: MountedWrapper, text: string) {
  return w.findAll('.category-card').find((c) => c.text().includes(text))!
}

/** 打开指定分类的“更多”菜单；返回卡片与 Teleport 到 body 的浮层。 */
async function openMenu(w: MountedWrapper, text: string): Promise<{ card: DomNode; menu: TeleportedMenu }> {
  const card = cardByText(w, text)
  await card.find('[data-testid="category-more-trigger"]').trigger('click')
  await flushPromises()
  return { card, menu: requireTeleportedMenu() }
}

type DomNode = ReturnType<MountedWrapper['find']>

function menuActionIds(menu: TeleportedMenu) {
  return menu.findAll('[role="menuitem"]').map((b) => b.attributes('data-action-id'))
}

// ---------------------------------------------------------------------------
// 浮层定位测试辅助：显式 mock getBoundingClientRect 与视口尺寸（happy-dom 无真实布局）
// ---------------------------------------------------------------------------

const DEFAULT_VIEWPORT_W = 1024
const DEFAULT_VIEWPORT_H = 768

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height })
}

function makeRect(top: number, left: number, height: number, width: number): DOMRect {
  return {
    top, left, height, width,
    bottom: top + height,
    right: left + width,
    x: left,
    y: top,
    toJSON: () => ({ top, left, height, width }),
  }
}

let mockedTriggerRect = makeRect(0, 0, 0, 0)
let mockedMenuRect = makeRect(0, 0, 0, 0)

/** 对真实挂载组件拦截 getBoundingClientRect：仅触发器与浮层返回受控矩形，其余为零矩形。 */
function spyLayoutRects(): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('category-more-trigger')) return mockedTriggerRect
    if (this.matches('[data-testid="category-more-menu"]')) return mockedMenuRect
    return makeRect(0, 0, 0, 0)
  })
}

/** 派发冒泡的 pointerdown（模拟真实指针序列的第一步）。 */
function firePointerDown(el: Element): void {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  Reflect.deleteProperty(window, 'electronAPI')
  broadcastHandler = null
  confirmMock.mockReset()
  confirmMock.mockImplementation(async () => true)
  vi.restoreAllMocks()
  vi.useRealTimers()
  setViewport(DEFAULT_VIEWPORT_W, DEFAULT_VIEWPORT_H)
  mockedTriggerRect = makeRect(0, 0, 0, 0)
  mockedMenuRect = makeRect(0, 0, 0, 0)
  document.body.innerHTML = ''
})

// ---------------------------------------------------------------------------
// 一、权限矩阵：system
// ---------------------------------------------------------------------------

describe('权限矩阵 system（批 3）', () => {
  it('system 菜单项恰为 搜索/编辑/上移/下移/隐藏/恢复默认（无删除、无移动父级）', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menuActionIds(menu)).toEqual(['search', 'edit', 'moveUp', 'moveDown', 'toggleHidden', 'reset'])
    // 无越权项（在打开的浮层内断言，而非已被 Teleport 掏空的卡片子树）
    expect(menu.find('[data-action-id="delete"]').exists()).toBe(false)
    expect(menu.find('[data-action-id="moveParent"]').exists()).toBe(false)
    w.unmount()
  })

  it('system 搜索 → buildSearchLocation 携带 categoryIds=games', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    await menu.find('[data-action-id="search"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe('games')
    w.unmount()
  })

  it('system 编辑 → 打开编辑对话框', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    await menu.find('[data-action-id="edit"]').trigger('click')
    await flushPromises()
    expect(w.find('.category-dialog').exists()).toBe(true)
    w.unmount()
  })

  it('system 上移/下移 → categoryReorder 携带全集 orderedIds + expectedVersions', async () => {
    const { w, api } = await mountView()
    let persisted = baseCategories()
    api.categoryReorder.mockImplementation(async input => {
      persisted = input.orderedIds.map((id, index) => ({
        ...persisted.find(c => c.id === id)!, sortOrder: index + 1,
        version: input.expectedVersions[id] + 1,
      }))
      return { ok: true, data: { categories: persisted } }
    })
    try {
      let { menu } = await openMenu(w, '电影')
      await menu.find('[data-action-id="moveUp"]').trigger('click')
      await flushPromises()
      expect(api.categoryReorder).toHaveBeenCalledTimes(1)
      const upInput = api.categoryReorder.mock.calls[0][0]
      expect(upInput.orderedIds).toEqual(['videos', 'games', CUSTOM_ID])
      expect(upInput.expectedVersions).toEqual({ videos: 1, games: 1, [CUSTOM_ID]: 2 })

      api.categoryReorder.mockClear()
      ;({ menu } = await openMenu(w, '电影'))
      await menu.find('[data-action-id="moveDown"]').trigger('click')
      await flushPromises()
      expect(api.categoryReorder).toHaveBeenCalledTimes(1)
      const downInput = api.categoryReorder.mock.calls[0][0]
      expect(downInput.orderedIds).toEqual(['games', 'videos', CUSTOM_ID])
      expect(downInput.expectedVersions).toEqual({ videos: 2, games: 2, [CUSTOM_ID]: 3 })
    } finally { w.unmount() }
  })

  it('system 隐藏 → categoryUpdate({ isHidden: true }) 携带当前 version', async () => {
    const { w, api } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    await menu.find('[data-action-id="toggleHidden"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledWith({
      categoryId: 'games', expectedVersion: 1, updates: { isHidden: true },
    })
    w.unmount()
  })

  it('已隐藏分类：菜单 toggleHidden 项显示“取消隐藏”（批 4 起经“隐藏项目”范围访问）', async () => {
    const api = makeApi([systemCat('games', '游戏', 1, { isHidden: true }), customCat()])
    const { w } = await mountView(api)
    // 默认“全部”范围不显示隐藏项；切到“隐藏项目”后该卡可达（纯视图切换）
    await w.find('[data-testid="category-scope-hidden"]').trigger('click')
    await flushPromises()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.find('[data-action-id="toggleHidden"]').text()).toContain('取消隐藏')
    w.unmount()
  })

  it('system 恢复默认：ConfirmService 确认通过 → categoryResetSystem；取消 → 零调用（批5 应用内确认）', async () => {
    const { w, api } = await mountView()
    let { menu } = await openMenu(w, '游戏')
    await menu.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(confirmMock.mock.calls[0][0]).toContain('恢复为默认值')
    expect(api.categoryResetSystem).toHaveBeenCalledWith({ categoryId: 'games', expectedVersion: 1 })

    confirmMock.mockReset()
    confirmMock.mockImplementation(async () => false)
    api.categoryResetSystem.mockClear()
    ;({ menu } = await openMenu(w, '游戏'))
    await menu.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(api.categoryResetSystem).not.toHaveBeenCalled() // 取消 → 零写 IPC
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 二、权限矩阵：custom
// ---------------------------------------------------------------------------

describe('权限矩阵 custom（批 3）', () => {
  it('custom 菜单项恰为 搜索/编辑/上移/下移/隐藏/移动父级/删除（无恢复默认）', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '我的合集')
    expect(menuActionIds(menu)).toEqual(['search', 'edit', 'moveUp', 'moveDown', 'toggleHidden', 'moveParent', 'delete'])
    expect(menu.find('[data-action-id="reset"]').exists()).toBe(false)
    expect(menu.find('[data-action-id="moveParent"]').exists()).toBe(true)
    w.unmount()
  })

  it('custom 删除 → 打开删除确认对话框；进入资源仍可达', async () => {
    const { w, router } = await mountView()
    const { menu, card } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    expect(w.find('.category-delete-dialog').exists()).toBe(true)

    await router.push({ name: 'category-center' })
    await card.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    w.unmount()
  })

  it('custom 搜索 → buildSearchLocation 携带 categoryIds=custom-*', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="search"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe(CUSTOM_ID)
    w.unmount()
  })

  it('custom 编辑上移下移隐藏动作经 store 封装触发（不绕过）', async () => {
    const { w, api } = await mountView()

    // 编辑 → 打开对话框（不发 IPC）
    let { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="edit"]').trigger('click')
    await flushPromises()
    expect(w.find('.category-dialog').exists()).toBe(true)
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    // 关闭编辑对话框继续
    await w.find('.category-dialog .category-btn').trigger('click')
    await flushPromises()

    // 上移 → categoryReorder
    api.categoryReorder.mockClear()
    ;({ menu } = await openMenu(w, '我的合集'))
    await menu.find('[data-action-id="moveUp"]').trigger('click')
    await flushPromises()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)

    // 隐藏 → categoryUpdate isHidden
    api.categoryUpdate.mockClear()
    ;({ menu } = await openMenu(w, '我的合集'))
    await menu.find('[data-action-id="toggleHidden"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledWith({
      categoryId: CUSTOM_ID, expectedVersion: 2, updates: { isHidden: true },
    })
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 三、进入主动作（buildCategoryLocation）与未知计数、隐藏状态
// ---------------------------------------------------------------------------

describe('进入主动作与计数/隐藏状态（批 3）', () => {
  it('进入资源：系统 → 稳定 pageId 路由；custom → category-detail', async () => {
    const { w, router } = await mountView()
    const cards = w.findAll('.category-card')
    const systemCard = cards.find((c) => c.text().includes('游戏'))!
    const customCard = cards.find((c) => c.text().includes('我的合集'))!
    expect(systemCard.find('[data-testid="category-enter-action"]').text()).toContain('进入资源')
    expect(customCard.find('[data-testid="category-enter-action"]').text()).toContain('进入资源')

    await systemCard.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')

    await router.push({ name: 'category-center' })
    await customCard.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(CUSTOM_ID)
    w.unmount()
  })

  it('未知计数显示稳定占位（—），绝不显示 0', async () => {
    const api = makeApi(baseCategories(), { games: 12, videos: 3 })
    const { w } = await mountView(api)
    const customCard = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    const countEl = customCard.find('.category-card-count')
    expect(countEl.attributes('data-count-unknown')).toBe('true')
    expect(countEl.text()).toBe(i18n.global.t('categories.center.countUnknown'))
    expect(countEl.text()).not.toContain('0')
    expect(countEl.text()).not.toContain('0 项资源')
    w.unmount()
  })

  it('真实计数 0 仍显示 0 项资源（非 unknown）', async () => {
    const api = makeApi(baseCategories(), { games: 12, videos: 3, [CUSTOM_ID]: 0 })
    const { w } = await mountView(api)
    const customCard = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    const countEl = customCard.find('.category-card-count')
    expect(countEl.attributes('data-count-unknown')).toBe('false')
    expect(countEl.text()).toContain('0 项资源')
    w.unmount()
  })

  it('隐藏分类：隐藏徽标 + .category-card-hidden 降透明，且仍可进入（批 4 起经“隐藏项目”范围访问）', async () => {
    const api = makeApi([systemCat('games', '游戏', 1), customCat({ isHidden: true })])
    const { w, router } = await mountView(api)
    // 默认“全部”范围不显示隐藏项；切到“隐藏项目”后该行可达（纯视图切换）
    await w.find('[data-testid="category-scope-hidden"]').trigger('click')
    await flushPromises()
    const customCard = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    expect(customCard.classes()).toContain('category-card-hidden')
    expect(customCard.text()).toContain(i18n.global.t('categories.card.hiddenBadge'))
    await customCard.find('[data-testid="category-enter-action"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 四、点击菜单不触发卡片进入；危险项隔离
// ---------------------------------------------------------------------------

describe('菜单点击不误触卡片进入 + 危险项隔离（批 3）', () => {
  it('点击菜单项不触发放卡片进入（路由保持 category-center）', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    // 点击编辑菜单项（会打开编辑对话框，但绝不导航进入分类）
    await menu.find('[data-action-id="edit"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(w.find('.category-dialog').exists()).toBe(true)
    w.unmount()
  })

  it('点击“更多”触发按钮本身不触发卡片进入', async () => {
    const { w, router } = await mountView()
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    w.unmount()
  })

  it('危险删除项置底 + 分隔线隔离（仅 delete）', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '我的合集')
    const items = menu.findAll('[role="menuitem"]')
    const dangerEls = menu.findAll('[class*="category-more-item--danger"]')
    expect(dangerEls.length).toBe(1)
    expect(dangerEls[0].attributes('data-action-id')).toBe('delete')
    expect(menu.find('.category-more-divider').exists()).toBe(true)
    // 危险项是最后一个菜单项（置底）
    expect(items[items.length - 1].attributes('class')).toContain('category-more-item--danger')
    expect(items[items.length - 1].attributes('data-action-id')).toBe('delete')
    // 普通项不带危险类
    for (const item of items.slice(0, items.length - 1)) {
      expect(item.attributes('class')).not.toContain('category-more-item--danger')
    }
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、键盘行为
// ---------------------------------------------------------------------------

describe('键盘打开/漫游/激活/Escape/焦点返回（批 3）', () => {
  it('触发按钮键盘 Enter/Space 默认可打开；打开后聚焦首个菜单项', async () => {
    const { w } = await mountView()
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    const trigger = card.find('[data-testid="category-more-trigger"]')
    expect(trigger.attributes('aria-haspopup')).toBe('menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')

    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(trigger.attributes('aria-expanded')).toBe('true')
    const menu = requireTeleportedMenu()
    const items = menu.findAll('[role="menuitem"]')
    expect(document.activeElement).toBe(items[0].element)
    w.unmount()
  })

  it('方向键漫游：ArrowDown/ArrowUp 移动焦点，首尾循环', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    const items = menu.findAll('[role="menuitem"]')
    expect(items.length).toBe(6)
    expect(document.activeElement).toBe(items[0].element)

    await menu.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1].element)
    await menu.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[0].element)
    // 首项向上 → 循环到末项
    await menu.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[5].element)
    // 末项向下 → 循环到首项
    await menu.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[0].element)
    w.unmount()
  })

  it('Home/End 跳转首尾项', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    const items = menu.findAll('[role="menuitem"]')
    await menu.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(items[items.length - 1].element)
    await menu.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(items[0].element)
    w.unmount()
  })

  it('Enter 激活当前菜单项；Space 激活当前菜单项', async () => {
    const { w, api } = await mountView()
    // Enter 激活“隐藏”
    let { menu } = await openMenu(w, '游戏')
    const toggle = menu.find('[data-action-id="toggleHidden"]')
    await toggle.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledWith({ categoryId: 'games', expectedVersion: 1, updates: { isHidden: true } })

    // Space 激活“上移” on videos card
    api.categoryReorder.mockClear()
    ;({ menu } = await openMenu(w, '电影'))
    const up = menu.find('[data-action-id="moveUp"]')
    await up.trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    expect(api.categoryReorder.mock.calls[0][0].orderedIds).toEqual(['videos', 'games', CUSTOM_ID])
    w.unmount()
  })

  it('Escape 关闭菜单并把焦点归还触发按钮', async () => {
    const { w } = await mountView()
    // Inspector now starts closed; explicitly open it before testing Escape ownership.
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    const { card, menu } = await openMenu(w, '游戏')
    const trigger = card.find('[data-testid="category-more-trigger"]')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    await menu.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(findTeleportedMenu()).toBeNull()
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger.element)
    // 事件所有权：菜单已消费的 Escape 不得再冒泡成侧栏关闭（原断言保留，此处只加强覆盖）
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.adaptive-workspace-shell__toggle--right').attributes('aria-expanded')).toBe('true')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 六、系统注册表顺序/可见性 + 菜单关闭/卸载无残留监听
// ---------------------------------------------------------------------------

describe('系统注册表顺序/可见性与监听器卫生（批 3）', () => {
  it('系统分类按注册表返回顺序渲染（顺序保持），不硬编码伪排序', async () => {
    const cats = [
      systemCat('audio', '声音', 1),
      systemCat('games', '游戏', 2),
      systemCat('videos', '电影', 3),
      customCat(),
    ]
    const api = makeApi(cats, { audio: 0, games: 2, videos: 1, [CUSTOM_ID]: 5 })
    const { w } = await mountView(api)
    const galleryCards = w.findAll('.category-system-gallery .category-card')
    const names = galleryCards.map((c) => c.find('.category-card-name').text())
    expect(names).toEqual(['声音', '游戏', '电影'])
    w.unmount()
  })

  it('默认“全部”范围不含隐藏项；“隐藏项目”范围可见且保持身份语义（纯视图切换，不写库）', async () => {
    const api = makeApi([systemCat('games', '游戏', 1), customCat({ isHidden: true })])
    const { w } = await mountView(api)
    // 默认范围（全部）：未隐藏项可见，隐藏的自定义行不在列表
    expect(w.text()).toContain('游戏')
    expect(w.text()).not.toContain('我的合集')
    // 切到“隐藏项目”：隐藏行出现且带已隐藏徽标；系统区按身份规则不渲染隐藏外条目
    await w.find('[data-testid="category-scope-hidden"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('我的合集')
    expect(w.text()).toContain('已隐藏')
    // 纯视图切换：零写 IPC
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    w.unmount()
  })

  it('菜单关闭后不残留全局 pointerdown 监听器', async () => {
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const { w } = await mountView()
    const countAdd = (n: string) => addSpy.mock.calls.filter((c) => c[0] === n).length
    const countRemove = (n: string) => removeSpy.mock.calls.filter((c) => c[0] === n).length

    const addBefore = countAdd('pointerdown')
    const removeBefore = countRemove('pointerdown')
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    expect(countAdd('pointerdown')).toBeGreaterThan(addBefore) // 打开时订阅了一个 pointerdown

    await requireTeleportedMenu().trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(countRemove('pointerdown')).toBeGreaterThan(removeBefore) // 关闭时移除
    w.unmount()
  }, 30000)

  it('组件卸载（菜单仍打开）时移除全局 pointerdown 监听器', async () => {
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const { w } = await mountView()
    const countRemove = (n: string) => removeSpy.mock.calls.filter((c) => c[0] === n).length
    const removeBefore = countRemove('pointerdown')
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    expect(countRemove('pointerdown')).toBe(removeBefore)
    w.unmount()
    expect(countRemove('pointerdown')).toBeGreaterThan(removeBefore) // 卸载清理
  }, 30000)
})

// ---------------------------------------------------------------------------
// 七、返工新增｜浮层脱离卡片裁切链（ACCEPT-112 P1）
// ---------------------------------------------------------------------------

describe('浮层 DOM 所有权：Teleport 到 body（返工 P1）', () => {
  it('打开后浮层是 document.body 直接子节点，不再是 .category-card 后代；触发器仍在卡内', async () => {
    const { w } = await mountView()
    const { card } = await openMenu(w, '游戏')
    const menu = requireTeleportedMenu()
    expect(menu.element.parentElement).toBe(document.body)
    expect(card.element.contains(menu.element)).toBe(false)
    // 卡片祖先链（含 overflow:hidden 的 .category-card）都不包含浮层
    for (const ancestor of w.findAll('.category-card')) {
      expect(ancestor.element.contains(menu.element)).toBe(false)
    }
    const trigger = card.find('[data-testid="category-more-trigger"]')
    expect(card.element.contains(trigger.element)).toBe(true)
    w.unmount()
  })

  it('system 卡与 custom 行使用同一不受裁切浮层路径（均 body 直挂且 fixed 定位）', async () => {
    const { w } = await mountView()
    // 系统分类卡
    const { menu: sysMenu, card: sysCard } = await openMenu(w, '游戏')
    expect(sysMenu.element.parentElement).toBe(document.body)
    expect(sysMenu.element.style.position).toBe('fixed')
    expect(sysCard.element.contains(sysMenu.element)).toBe(false)
    await sysMenu.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(findTeleportedMenu()).toBeNull()

    // 自定义分类行
    const { menu: cusMenu, card: cusCard } = await openMenu(w, '我的合集')
    expect(cusMenu.element.parentElement).toBe(document.body)
    expect(cusMenu.element.style.position).toBe('fixed')
    expect(cusCard.element.contains(cusMenu.element)).toBe(false)
    w.unmount()
  })

  it('浮层使用内联 fixed 定位与 popover 层级（不依赖任何祖先 stacking context）', async () => {
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.element.style.position).toBe('fixed')
    expect(menu.element.style.zIndex).not.toBe('')
    expect(menu.attributes('data-menu-placement')).toBe('below')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 八、返工新增｜定位算法（mock getBoundingClientRect + 视口）
// ---------------------------------------------------------------------------

describe('浮层定位算法（返工 P1）', () => {
  it('默认向下展开：坐标来自触发器矩形（下方空间充足）', async () => {
    spyLayoutRects()
    setViewport(1200, 800)
    // 触发器 top=100 bottom=130 left=200 right=280；菜单高 200 宽 180
    mockedTriggerRect = makeRect(100, 200, 30, 80)
    mockedMenuRect = makeRect(0, 0, 200, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.attributes('data-menu-placement')).toBe('below')
    expect(menu.element.style.top).toBe('134px') // bottom 130 + gap 4
    expect(menu.element.style.left).toBe('100px') // 右缘对齐 280 - 宽 180
    w.unmount()
  })

  it('下方空间不足时向上展开（placement=above，top = trigger.top - gap - 高度）', async () => {
    spyLayoutRects()
    setViewport(1200, 720)
    mockedTriggerRect = makeRect(650, 300, 30, 80) // bottom=680；下方只剩 40px
    mockedMenuRect = makeRect(0, 0, 200, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.attributes('data-menu-placement')).toBe('above')
    expect(menu.element.style.top).toBe('446px') // 650 - 4 - 200
    expect(menu.element.style.left).toBe('200px') // 380 - 180
    w.unmount()
  })

  it('靠近视口右缘时水平夹取，不越出右边界', async () => {
    spyLayoutRects()
    setViewport(900, 800) // 允许右缘 = 900 - 8 = 892
    mockedTriggerRect = makeRect(100, 815, 30, 80) // right=895，几乎贴边
    mockedMenuRect = makeRect(0, 0, 160, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.attributes('data-menu-placement')).toBe('below') // 垂直方向不受影响
    const left = Number(menu.element.style.left.replace('px', ''))
    expect(left).toBe(712) // 892 - 180
    expect(left + 180).toBeLessThanOrEqual(892)
    w.unmount()
  })

  it('触发器越过视口左缘时夹取回左边界，不越出左侧', async () => {
    spyLayoutRects()
    setViewport(1200, 800)
    mockedTriggerRect = makeRect(100, -40, 30, 60) // right=20
    mockedMenuRect = makeRect(0, 0, 160, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.element.style.left).toBe('8px')
    w.unmount()
  })

  it('窗口 resize 后按最新触发器矩形重新锚定（不漂离触发器）', async () => {
    spyLayoutRects()
    setViewport(1200, 800)
    mockedTriggerRect = makeRect(100, 200, 30, 80)
    mockedMenuRect = makeRect(0, 0, 200, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.element.style.top).toBe('134px')

    // 触发器随布局移动到新位置，随后窗口 resize → 重算
    mockedTriggerRect = makeRect(500, 400, 30, 80)
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(menu.element.style.top).toBe('534px') // 530 + 4
    expect(menu.element.style.left).toBe('300px') // 480 - 180
    w.unmount()
  })

  it('滚动容器滚动后按最新触发器矩形重新锚定（capture 阶段 scroll）', async () => {
    spyLayoutRects()
    setViewport(1200, 800)
    mockedTriggerRect = makeRect(100, 200, 30, 80)
    mockedMenuRect = makeRect(0, 0, 200, 180)
    const { w } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    expect(menu.element.style.top).toBe('134px')

    // 工作区滚动容器（非 window 本体）发生滚动：capture 监听同样收到事件
    mockedTriggerRect = makeRect(240, 210, 30, 80)
    const scroller = w.find('.category-center')
    scroller.element.dispatchEvent(new Event('scroll', { bubbles: false }))
    await flushPromises()
    expect(menu.element.style.top).toBe('274px')
    expect(menu.element.style.left).toBe('110px') // 290 - 180
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 九、返工新增｜Teleport 后的外部点击 / 菜单内部点击 / 外部关闭
// ---------------------------------------------------------------------------

describe('Teleport 后的点击判定（返工 P1）', () => {
  it('点击浮层内部（含菜单项）不会被当成外部点击提前关闭', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    // 指针按下落在浮层自身（padding 区）
    firePointerDown(menu.element)
    await flushPromises()
    expect(findTeleportedMenu()).not.toBeNull()
    // 指针按下落在菜单项上
    const item = menu.find('[data-action-id="toggleHidden"]')
    firePointerDown(item.element)
    await flushPromises()
    expect(findTeleportedMenu()).not.toBeNull()
    // 全程未导航离开分类中心
    expect(router.currentRoute.value.name).toBe('category-center')
    w.unmount()
  })

  it('点击浮层内的普通区域不触发卡片进入（Teleport 后点击无法冒泡到卡片）', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    await menu.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(findTeleportedMenu()).not.toBeNull()
    w.unmount()
  })

  it('外部 pointerdown 正常关闭浮层', async () => {
    const { w } = await mountView()
    const { card, menu } = await openMenu(w, '游戏')
    const trigger = card.find('[data-testid="category-more-trigger"]')
    expect(findTeleportedMenu()).not.toBeNull()
    // 在页面其他区域（页面标题）按下指针
    firePointerDown(w.find('.category-section-title').element)
    await flushPromises()
    expect(findTeleportedMenu()).toBeNull()
    expect(trigger.attributes('aria-expanded')).toBe('false')
    w.unmount()
  })

  it('菜单动作仍能执行真实 store/router 调用（Teleport 路径）', async () => {
    const { w, api, router } = await mountView()
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="search"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(String(router.currentRoute.value.query.categoryIds)).toBe(CUSTOM_ID)

    // 回到中心再次验证写路径：toggleHidden → api.categoryUpdate 真实载荷
    await router.push({ name: 'category-center' })
    await flushPromises()
    const reopened = await openMenu(w, '我的合集')
    await reopened.menu.find('[data-action-id="toggleHidden"]').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledWith({
      categoryId: CUSTOM_ID, expectedVersion: 2, updates: { isHidden: true },
    })
    w.unmount()
  })

  it('Escape 关闭并把焦点返回原触发按钮（Teleport 结构下）', async () => {
    const { w } = await mountView()
    // Inspector now starts closed; explicitly open it before testing Escape ownership.
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    const { card, menu } = await openMenu(w, '我的合集')
    const trigger = card.find('[data-testid="category-more-trigger"]')
    await menu.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(findTeleportedMenu()).toBeNull()
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger.element)
    // 事件所有权：真实挂载路径下侧栏同样不得被这次菜单 Escape 误关（原断言保留）
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.adaptive-workspace-shell__toggle--right').attributes('aria-expanded')).toBe('true')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 十、返工新增｜监听器完整生命周期与多实例卫生
// ---------------------------------------------------------------------------

describe('监听器生命周期（返工 P1）', () => {
  it('关闭与卸载后 pointerdown/resize/scroll 监听器全部成对移除（引用级配对）', async () => {
    const addDoc = vi.spyOn(document, 'addEventListener')
    const removeDoc = vi.spyOn(document, 'removeEventListener')
    const addWin = vi.spyOn(window, 'addEventListener')
    const removeWin = vi.spyOn(window, 'removeEventListener')
    const { w } = await mountView()
    const shellResize = addWin.mock.calls.filter(c => c[0] === 'resize')
    const menuDocStart = addDoc.mock.calls.length
    const menuWinStart = addWin.mock.calls.length

    const { menu } = await openMenu(w, '游戏')
    // 打开期：三类监听器各订阅一次（scroll 带 capture）
    expect(addDoc.mock.calls.some((c) => c[0] === 'pointerdown')).toBe(true)
    expect(addWin.mock.calls.some((c) => c[0] === 'resize')).toBe(true)
    const scrollAdd = addWin.mock.calls.find((c) => c[0] === 'scroll')
    expect(scrollAdd).toBeTruthy()
    expect(scrollAdd![2]).toBe(true)

    // 关闭：三类全部按相同引用成对移除
    await menu.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    for (const [name, target] of [
      ['pointerdown', addDoc],
      ['resize', addWin],
      ['scroll', addWin],
    ] as const) {
      const added = target.mock.calls.slice(name === 'pointerdown' ? menuDocStart : menuWinStart).filter((c) => c[0] === name)
      const removed = (name === 'pointerdown' ? removeDoc : removeWin).mock.calls.filter(
        (c) => c[0] === name && added.some((a) => a[1] === c[1]),
      )
      expect(added.length, name).toBeGreaterThan(0)
      expect(removed.length, name).toBe(added.length)
    }
    // The mounted shell retains its own host-width listener until unmount.
    expect(shellResize.length).toBeGreaterThan(0)
    for (const registration of shellResize) {
      expect(removeWin.mock.calls.some(c => c[0] === 'resize' && c[1] === registration[1])).toBe(false)
    }
    // scroll 的移除必须携带同样的 capture 标记
    const scrollRemove = removeWin.mock.calls.find((c) => c[0] === 'scroll')
    expect(scrollRemove![2]).toBe(true)

    // 再次打开后直接卸载组件：三类监听器同样被清理
    const reopen = await openMenu(w, '游戏')
    const addedResizeBeforeUnmount = addWin.mock.calls.filter((c) => c[0] === 'resize').length
    w.unmount()
    const removedResizeRefs = removeWin.mock.calls
      .filter((c) => c[0] === 'resize')
      .map((c) => c[1])
    const addedResizeRefs = addWin.mock.calls
      .filter((c) => c[0] === 'resize')
      .slice(0, addedResizeBeforeUnmount)
      .map((c) => c[1])
    for (const ref of addedResizeRefs) expect(removedResizeRefs).toContain(ref)
    expect(reopen.menu.element.isConnected).toBe(false)
  }, 30000)

  it('多张卡片依次打开菜单时不留下多个活动浮层或监听器', async () => {
    const addDoc = vi.spyOn(document, 'addEventListener')
    const removeDoc = vi.spyOn(document, 'removeEventListener')
    const { w } = await mountView()
    const cards = w.findAll('.category-card')
    const sysTrigger = cards.find((c) => c.text().includes('游戏'))!.find('[data-testid="category-more-trigger"]')
    const cusTrigger = cards.find((c) => c.text().includes('我的合集'))!.find('[data-testid="category-more-trigger"]')

    // 真实指针序列打开第一张卡：pointerdown（在触发器内部）→ click
    firePointerDown(sysTrigger.element)
    await sysTrigger.trigger('click')
    await flushPromises()
    expect(countActiveMenus()).toBe(1)

    // 打开第二张卡：真实用户先在外部触发器上按下（关闭第一个），再 click 打开第二个
    firePointerDown(cusTrigger.element)
    await flushPromises()
    expect(countActiveMenus()).toBe(0) // 第一张卡的浮层已随外部按下关闭
    await cusTrigger.trigger('click')
    await flushPromises()
    expect(countActiveMenus()).toBe(1)

    // Escape 关闭后：零活动浮层；pointerdown 订阅与移除完全配对
    await requireTeleportedMenu().trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(countActiveMenus()).toBe(0)
    const added = addDoc.mock.calls.filter((c) => c[0] === 'pointerdown').map((c) => c[1])
    const removed = removeDoc.mock.calls.filter((c) => c[0] === 'pointerdown').map((c) => c[1])
    expect(added.length).toBe(2)
    for (const ref of added) expect(removed).toContain(ref)
    w.unmount()
  }, 30000)

  it('卸载后 body 下不残留浮层节点', async () => {
    const { w } = await mountView()
    await openMenu(w, '游戏')
    expect(countActiveMenus()).toBe(1)
    w.unmount()
    expect(countActiveMenus()).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 十一、返工新增｜触发器样式所有权（ACCEPT-112 P2）
// ---------------------------------------------------------------------------

describe('触发器样式所有权（返工 P2）', () => {
    it('触发按钮由 CategoryMoreMenu 自身拥有样式类：不再借用父组件 scoped 的 category-action-btn', async () => {
    const { w } = await mountView()
    const { card } = await openMenu(w, '游戏')
    const trigger = card.find('[data-testid="category-more-trigger"]')
    expect(trigger.classes()).toContain('category-more-trigger')
    expect(trigger.classes()).not.toContain('category-action-btn')

    // 运行时 scope 归属证明：触发按钮不是卡片模板元素，不携带卡片的作用域 id；
    // 父组件 scoped 规则（.category-action-btn[data-v-卡片id]）结构上不可能命中它，
    // 其样式只能来自 CategoryMoreMenu 自己的 scoped 规则。（原生 DOM 查询，Element 类型自带 getAttributeNames）
    const cardNative = Array.from(document.querySelectorAll('.category-card')).find(
      (el) => el.textContent !== null && el.textContent.includes('游戏'),
    )
    expect(cardNative).toBeTruthy()
    const triggerNative = cardNative!.querySelector('[data-testid="category-more-trigger"]')
    expect(triggerNative).toBeTruthy()
    const cardScopeAttr = cardNative!.getAttributeNames().find((n) => n.startsWith('data-v-'))
    expect(cardScopeAttr).toBeTruthy()
    const triggerScopeAttrs = triggerNative!.getAttributeNames().filter((n) => n.startsWith('data-v-'))
    expect(triggerScopeAttrs.length).toBeGreaterThan(0)
    expect(triggerScopeAttrs).not.toContain(cardScopeAttr!)
    w.unmount()
  })

  it('结构契约：CategoryMoreMenu 样式块自带触发器五态完整规则（normal/hover/focus-visible/active/disabled），且无 ：deep() 穿透', async () => {
    // 真实挂载行为测试见上方用例；此处为补充的结构契约断言（两者同时存在）。
    const here = dirname(fileURLToPath(import.meta.url))
    const source = readFileSync(resolve(here, '../components/category/center/CategoryMoreMenu.vue'), 'utf8')
    const styleStart = source.indexOf('<style scoped>')
    const styleEnd = source.indexOf('</style>', styleStart)
    expect(styleStart).toBeGreaterThan(-1)
    expect(styleEnd).toBeGreaterThan(styleStart)
    const styleBlock = source.slice(styleStart, styleEnd)

    // 基础规则存在且声明关键属性
    const ruleStart = styleBlock.indexOf('.category-more-trigger {')
    expect(ruleStart).toBeGreaterThan(-1)
    const ruleEnd = styleBlock.indexOf('}', ruleStart)
    const baseRule = styleBlock.slice(ruleStart, ruleEnd)
    for (const declaration of ['padding:', 'border:', 'border-radius:', 'background:', 'color:', 'font-size:', 'cursor:']) {
      expect(baseRule).toContain(declaration)
    }
    // 五态选择器齐全
    for (const selector of [
      '.category-more-trigger:hover:not(:disabled)',
      '.category-more-trigger:focus-visible',
      '.category-more-trigger:active:not(:disabled)',
      '.category-more-trigger:disabled',
    ]) {
      expect(styleBlock).toContain(selector)
    }
    // 使用主题令牌而非硬编码旧商务色；不使用无边界 :deep()
    expect(baseRule).toContain('var(--')
    expect(styleBlock).not.toContain(':deep(')
    expect(styleBlock).not.toMatch(/#[0-9a-fA-F]{6}/)
  })
})

// ---------------------------------------------------------------------------
// 十二、返工新增｜激活动作后的对话框焦点接管
// ---------------------------------------------------------------------------

describe('对话框焦点接管（返工 P1）', () => {
  it('从浮层激活“编辑”：对话框打开、焦点由对话框输入框接管、浮层从 body 移除', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '游戏')
    await menu.find('[data-action-id="edit"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-dialog')
    expect(dialog.exists()).toBe(true)
    expect(findTeleportedMenu()).toBeNull()
    expect(router.currentRoute.value.name).toBe('category-center')
    // 对话框既有焦点接管（name input 在自身 nextTick 中聚焦）未被破坏
    const active = document.activeElement
    expect(active).not.toBeNull()
    expect(dialog.element.contains(active)).toBe(true)
    w.unmount()
  })

  it('从浮层激活“删除”：确认对话框打开、浮层从 body 移除、路由不变', async () => {
    const { w, router } = await mountView()
    const { menu } = await openMenu(w, '我的合集')
    await menu.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    expect(w.find('.category-delete-dialog').exists()).toBe(true)
    expect(findTeleportedMenu()).toBeNull()
    expect(router.currentRoute.value.name).toBe('category-center')
    w.unmount()
  })
})