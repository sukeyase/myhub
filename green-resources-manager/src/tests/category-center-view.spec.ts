/**
 * Phase 14 — T-V1: CategoryCenterView（真实组件 + 真实 useCategories composable；
 * 仅 mock window.electronAPI 与 NotificationService 边界）
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'
import appearanceManager from '../composables/useAppearance'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryUpdateInput,
  CategoryReorderInput,
  CategoriesChangedPayload,
  CategoryDeleteResult,
} from '../types/category'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
// 批 5：恢复默认确认改走 ConfirmService 应用内模态（GlobalDialogHost 注入）。
// Escape/Enter/焦点的真实模态链路由 round23-category-app-confirm-modal.spec.ts 验证。
vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService.ts'

const confirmMock = vi.mocked(confirmService.confirm)
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import { requireTeleportedMenu } from './helpers'

const CUSTOM_ID = 'custom-1234567890-deadbeef'

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '🎮', color: '', description: `${name}描述`,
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
  return [
    systemCat('games', '游戏', 1),
    systemCat('videos', '电影', 2),
    customCat(),
  ]
}

let broadcastHandler: ((payload: any) => void) | null = null

/** 修复轮：vi.fn 全部携带明确函数签名（mock.calls 元组类型正确，零 any 掩盖） */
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
    categoryDelete: vi.fn<(input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<CategoryDeleteResult>>>(
      async () => ({ ok: true, data: { removedMembers: 5, removedPending: 0, promotedChildren: 0 } })
    ),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: customCat({ version: 3 }) } })
    ),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      broadcastHandler = cb
      return () => { broadcastHandler = null }
    }),
  }
  ;(window as any).electronAPI = api
  return api
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
}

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

/** 打开指定文本分类下的“更多”菜单并返回浮层（批 3 返工后 Teleport 到 document.body）。 */
type MountedView = Awaited<ReturnType<typeof mountView>>

async function openCardMenu(w: MountedView['w'], text: string) {
  const card = w.findAll('.category-card').find((c) => c.text().includes(text))!
  await card.find('[data-testid="category-more-trigger"]').trigger('click')
  await flushPromises()
  // ACCEPT-112 P1 返工：浮层不再是卡片后代，返回 body 直挂的浮层 wrapper（断言语义不变）
  return requireTeleportedMenu()
}

beforeAll(() => {
  setLanguage('zh-CN')
})

beforeEach(() => {
  // 默认应答 = 确认（既有用例语义不变）；取消语义用例内用 useConfirmResult(false) 覆盖
  useConfirmResult(true)
})

afterEach(() => {
  delete (window as any).electronAPI
  broadcastHandler = null
  confirmMock.mockReset()
  vi.mocked(notify.toast).mockClear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

/** 设定本轮 ConfirmService.confirm 的应答值。 */
function useConfirmResult(value: boolean): void {
  confirmMock.mockReset()
  confirmMock.mockImplementation(async () => value)
}

describe('CategoryCenterView 渲染 (T-V1)', () => {
  it('系统/自定义分区、计数、颜色条、描述渲染正确', async () => {
    const { w } = await mountView()
    const text = w.text()
    expect(text).toContain('系统分类')
    expect(text).toContain('自定义分类')
    expect(text).toContain('游戏')
    expect(text).toContain('我的合集')
    expect(text).toContain('12 项资源')
    expect(text).toContain('5 项资源')
    expect(w.find('.category-card-colorbar').exists()).toBe(true) // 自定义有色条
    w.unmount()
  })

  it('隐藏分类带徽标；默认“全部”范围从视图过滤，“隐藏项目”范围可见（纯视图切换，不写库）', async () => {
    const api = makeApi([systemCat('games', '游戏', 1), customCat({ isHidden: true })])
    const { w } = await mountView(api)
    expect(w.text()).not.toContain('我的合集')
    await w.find('[data-testid="category-scope-hidden"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('我的合集')
    expect(w.text()).toContain('已隐藏')
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    w.unmount()
  })

  it('系统分类菜单无删除项且有恢复默认；自定义菜单有删除项且无恢复默认', async () => {
    const { w } = await mountView()
    const cards = w.findAll('.category-card')
    const systemCard = cards.find((c) => c.text().includes('游戏'))!
    const customCard = cards.find((c) => c.text().includes('我的合集'))!
    // 系统菜单：无删除项；包含恢复默认
    const sysCard = await openCardMenu(w, '游戏')
    expect(sysCard.find('[data-action-id="delete"]').exists()).toBe(false)
    expect(sysCard.find('[data-action-id="reset"]').exists()).toBe(true)
    expect(sysCard.findAll('[role="menuitem"]').map((b) => b.attributes('data-action-id'))).toEqual(['search', 'edit', 'moveUp', 'moveDown', 'toggleHidden', 'reset'])
    await sysCard.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    // 自定义菜单：有删除项；无恢复默认
    const cusCard = await openCardMenu(w, '我的合集')
    expect(cusCard.find('[data-action-id="delete"]').exists()).toBe(true)
    expect(cusCard.find('[data-action-id="reset"]').exists()).toBe(false)
    expect(cusCard.findAll('[role="menuitem"]').map((b) => b.attributes('data-action-id'))).toEqual(['search', 'edit', 'moveUp', 'moveDown', 'toggleHidden', 'moveParent', 'delete'])
    expect(systemCard.find('[data-action-id="delete"]').exists()).toBe(false)
    w.unmount()
  })

  it('卡片点击：只选中右栏上下文并停留分类中心；进入分类经「进入资源」按钮', async () => {
    const { w, router } = await mountView()
    const cards = w.findAll('.category-card')
    const systemCard = cards.find((c) => c.text().includes('游戏'))!
    const customCard = cards.find((c) => c.text().includes('我的合集'))!
    // 系统卡面点击：只 select，停留分类中心（不立即离开）
    await systemCard.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    // 自定义卡面点击：只 select，停留分类中心（不立即离开）
    await customCard.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    // 显式「进入资源」按钮：进入资源路由
    await customCard.find('.category-action-enter').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(CUSTOM_ID)
    w.unmount()
  })

  it('自定义分类卡提供"进入资源"主按钮；点击直达 category-detail（零资源也可进入空页）', async () => {
    const { w, router } = await mountView()
    const cards = w.findAll('.category-card')
    const systemCard = cards.find((c) => c.text().includes('游戏'))!
    const customCard = cards.find((c) => c.text().includes('我的合集'))!
    // 系统与自定义分类都必须有"进入资源"主动作（辅助"在搜索中查看"不得取代它）
    expect(systemCard.find('.category-action-enter').exists()).toBe(true)
    expect(customCard.find('.category-action-enter').exists()).toBe(true)
    expect(customCard.find('.category-action-enter').text()).toContain('进入资源')
    // 点击"进入资源" → category-detail（与卡片点击同路由）
    await customCard.find('.category-action-enter').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(CUSTOM_ID)
    w.unmount()
  })
})

describe('CategoryCenterView 写操作 (T-V1)', () => {
  it('隐藏动作（菜单）→ categoryUpdate({ isHidden: true }) 携带当前 version', async () => {
    const { w, api } = await mountView()
    const customCard = await openCardMenu(w, '我的合集')
    const hideBtn = customCard.find('[data-action-id="toggleHidden"]')
    expect(hideBtn.text()).toBe('隐藏')
    await hideBtn.trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledWith({
      categoryId: CUSTOM_ID, expectedVersion: 2, updates: { isHidden: true },
    })
    w.unmount()
  })

  it('上移（菜单）→ categoryReorder 携带全集 orderedIds + expectedVersions', async () => {
    const { w, api } = await mountView()
    const videosCard = await openCardMenu(w, '电影')
    const upBtn = videosCard.find('[data-action-id="moveUp"]')
    expect(upBtn.find('svg.app-icon[data-icon-key="chevron-up"]').exists()).toBe(true)
    await upBtn.trigger('click')
    await flushPromises()
    expect(api.categoryReorder).toHaveBeenCalledTimes(1)
    const input = api.categoryReorder.mock.calls[0][0]
    expect(input.orderedIds).toEqual(['videos', 'games', CUSTOM_ID]) // 相邻交换后的全集
    expect(input.expectedVersions).toEqual({ games: 1, videos: 1, [CUSTOM_ID]: 2 })
    w.unmount()
  })

  it('恢复默认（菜单）改走 ConfirmService：确认 → 恰一次 categoryResetSystem；取消 → 零调用', async () => {
    const { w, api } = await mountView()
    let systemCard = await openCardMenu(w, '游戏')
    const resetBtn = systemCard.find('[data-action-id="reset"]')
    expect(resetBtn.text()).toBe('恢复默认')
    await resetBtn.trigger('click')
    await flushPromises()
    // 确认后恰调用一次既有 resetSystem 封装（载荷协议不变）
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(confirmMock.mock.calls[0][0]).toContain('恢复为默认值')
    expect(api.categoryResetSystem).toHaveBeenCalledTimes(1)
    expect(api.categoryResetSystem).toHaveBeenCalledWith({ categoryId: 'games', expectedVersion: 1 })

    useConfirmResult(false)
    api.categoryResetSystem.mockClear()
    systemCard = await openCardMenu(w, '游戏')
    await systemCard.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    // 取消：零写 IPC
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(api.categoryResetSystem).not.toHaveBeenCalled()
    w.unmount()
  })

  it('批5：整个恢复默认流程不直接调用 window.confirm', async () => {
    const windowConfirmSpy = vi.fn(() => true)
    const prev = Object.getOwnPropertyDescriptor(window, 'confirm')
    Object.defineProperty(window, 'confirm', { value: windowConfirmSpy, configurable: true, writable: true })
    try {
      const { w, api } = await mountView()
      const systemCard = await openCardMenu(w, '游戏')
      await systemCard.find('[data-action-id="reset"]').trigger('click')
      await flushPromises()
      expect(api.categoryResetSystem).toHaveBeenCalledTimes(1) // 流程完成
      expect(windowConfirmSpy).not.toHaveBeenCalled() // 原生 confirm 零调用
      w.unmount()
    } finally {
      if (prev) Object.defineProperty(window, 'confirm', prev)
      else (window as { confirm?: unknown }).confirm = undefined
    }
  })

  it('批5：确认进行中重复触发不叠加多个确认请求；结束后可再次发起', async () => {
    let resolveConfirm!: (v: boolean) => void
    confirmMock.mockReset()
    confirmMock.mockImplementation(() => new Promise<boolean>((res) => { resolveConfirm = res }))
    const { w, api } = await mountView()
    let systemCard = await openCardMenu(w, '游戏')
    await systemCard.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(1)

    // 确认挂起期间再次触发（重开菜单点恢复默认）
    systemCard = await openCardMenu(w, '游戏')
    await systemCard.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(1) // 不叠加第二个确认请求

    resolveConfirm(false) // 取消
    await flushPromises()
    expect(api.categoryResetSystem).not.toHaveBeenCalled()

    // 结束后可再次发起确认
    systemCard = await openCardMenu(w, '游戏')
    await systemCard.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('批5：组件卸载后晚到的确认结果不调用 reset', async () => {
    let resolveConfirm!: (v: boolean) => void
    confirmMock.mockReset()
    confirmMock.mockImplementation(() => new Promise<boolean>((res) => { resolveConfirm = res }))
    const { w, api } = await mountView()
    const systemCard = await openCardMenu(w, '游戏')
    await systemCard.find('[data-action-id="reset"]').trigger('click')
    await flushPromises()
    expect(api.categoryResetSystem).not.toHaveBeenCalled() // 仍在等待确认

    w.unmount() // 先卸载组件
    resolveConfirm(true) // 之后确认结果才到达
    await flushPromises()
    expect(api.categoryResetSystem).not.toHaveBeenCalled() // 陈旧结果被丢弃，零写 IPC
  })

  it('VERSION_CONFLICT（菜单隐藏）→ toast 提示 + 整表重载（v3 §3.4 协议）', async () => {
    const api = makeApi()
    api.categoryUpdate.mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT' })
    const { w } = await mountView(api)
    expect(api.categoryList).toHaveBeenCalledTimes(1)
    const customCard = await openCardMenu(w, '我的合集')
    await customCard.find('[data-action-id="toggleHidden"]').trigger('click')
    await flushPromises()
    expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    expect(api.categoryList.mock.calls.length).toBeGreaterThanOrEqual(2) // 冲突后重载
    w.unmount()
  })

  it('删除确认流（菜单删除项）：确认后 toast 携带 removedMembers', async () => {
    const { w, api } = await mountView()
    const customCard = await openCardMenu(w, '我的合集')
    await customCard.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    // 删除确认对话框出现（知情勾选 + 确认）
    const dialog = w.find('.category-delete-dialog')
    expect(dialog.exists()).toBe(true)
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    expect(vi.mocked(notify.toast)).toHaveBeenCalledWith('success', expect.any(String), expect.stringContaining('5'))
    w.unmount()
  })

  it('未知计数分类打开删除确认 → memberCount 传 null，显示未知文案而非虚假 0（ACCEPT-110 P1-2）', async () => {
    // CUSTOM_ID 的计数未知（counts map 缺该 key）
    const api = makeApi(baseCategories(), { games: 12, videos: 3 })
    const { w } = await mountView(api)
    const customCard = await openCardMenu(w, '我的合集')
    await customCard.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    expect(dialog.exists()).toBe(true)
    // 未知成员数：显示独立未知文案，不得声称“将解除 0 条关系”
    expect(dialog.text()).toContain('暂不可用')
    expect(dialog.text()).not.toContain('将解除 0 条')
    expect(dialog.text()).not.toContain('0 条')
    w.unmount()
  })
})

describe('CategoryCenterView 广播同步与清理 (T-V1)', () => {
  it('members 广播 → 300ms 防抖后计数重载', async () => {
    vi.useFakeTimers()
    try {
      const { w, api } = await mountView()
      expect(api.categoryResourceCounts).toHaveBeenCalledTimes(1)
      broadcastHandler!({ changeType: 'members' })
      broadcastHandler!({ changeType: 'members' }) // 防抖合并
      await vi.advanceTimersByTimeAsync(350)
      expect(api.categoryResourceCounts).toHaveBeenCalledTimes(2)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('卸载后广播不再触发重载（订阅清理）', async () => {
    const { w, api } = await mountView()
    const callsBefore = api.categoryList.mock.calls.length
    w.unmount()
    expect(broadcastHandler).toBeNull() // 退订已执行
    expect(api.categoryList.mock.calls.length).toBe(callsBefore)
  })

  it('加载失败 → 错误态 + 重试按钮可用', async () => {
    const api = makeApi()
    api.categoryList.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    const { w } = await mountView(api)
    expect(w.text()).toContain('分类加载失败')
    const retryBtn = w.findAll('button').find((b) => b.text() === '重试')!
    await retryBtn.trigger('click')
    await flushPromises()
    expect(w.text()).toContain('我的合集')
    w.unmount()
  })

  it('键盘可达：原生选择按钮只选中右栏并停留；进入经独立按钮', async () => {
    const { w, router } = await mountView()
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    expect(card.attributes('tabindex')).toBeUndefined()
    expect(card.attributes('role')).toBeUndefined()
    const select = card.get('[data-testid="category-select-action"]')
    expect(select.element.tagName).toBe('BUTTON')
    expect(select.attributes('aria-pressed')).toBe('false')
    await select.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(select.attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid="category-context-summary"]').text()).toContain('游戏')
    // 「进入资源」按钮进入系统资源路由
    await card.find('.category-action-enter').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    w.unmount()
  })
})

describe('CategoryCenterView VERSION_CONFLICT 父子集成（修复轮，v3 §3.4） (T-V1)', () => {
  it('编辑冲突：对话框保持打开保留输入 + 父级整表重载（categoryList 与 categoryResourceCounts 均重调）+ 冲突 toast', async () => {
    const { w, api } = await mountView()
    api.categoryUpdate.mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT' })
    const listCallsBefore = api.categoryList.mock.calls.length
    const countsCallsBefore = api.categoryResourceCounts.mock.calls.length

    // 打开自定义分类的编辑对话框（菜单“编辑…”，批 3 后的进入路径）
    const customCard = await openCardMenu(w, '我的合集')
    await customCard.find('[data-action-id="edit"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-dialog')
    expect(dialog.exists()).toBe(true)

    // 修改名称并提交 → 冲突
    const nameInput = dialog.find('input[type="text"]')
    await nameInput.setValue('冲突后保留的输入')
    await dialog.find('.category-btn-primary').trigger('click')
    await flushPromises()

    // 对话框保持打开、输入保留、expectedVersion 已经 categoryGet 刷新
    expect(w.find('.category-dialog').exists()).toBe(true)
    expect((w.find('.category-dialog input[type="text"]').element as HTMLInputElement).value).toBe('冲突后保留的输入')
    expect(api.categoryGet).toHaveBeenCalled()
    // 父级整表重载：两个只读通道均重调
    expect(api.categoryList.mock.calls.length).toBeGreaterThan(listCallsBefore)
    expect(api.categoryResourceCounts.mock.calls.length).toBeGreaterThan(countsCallsBefore)
    // 固定冲突 toast
    expect(vi.mocked(notify.toast)).toHaveBeenCalledWith(
      'warning', expect.any(String), expect.stringContaining('已为你刷新最新数据')
    )
    w.unmount()
  })

  it('删除冲突：确认框关闭 + 父级整表重载（两通道均重调）+ 冲突 toast', async () => {
    const { w, api } = await mountView()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
    const listCallsBefore = api.categoryList.mock.calls.length
    const countsCallsBefore = api.categoryResourceCounts.mock.calls.length

    const customCard = await openCardMenu(w, '我的合集')
    await customCard.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    expect(dialog.exists()).toBe(true)
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()

    // 确认框已关闭（由父级刷新后重新发起）
    expect(w.find('.category-delete-dialog').exists()).toBe(false)
    expect(api.categoryList.mock.calls.length).toBeGreaterThan(listCallsBefore)
    expect(api.categoryResourceCounts.mock.calls.length).toBeGreaterThan(countsCallsBefore)
    expect(vi.mocked(notify.toast)).toHaveBeenCalledWith(
      'warning', expect.any(String), expect.stringContaining('已为你刷新最新数据')
    )
    w.unmount()
  })
})

describe('CategoryCenterView 主题图标消费者 (T-V1)', () => {
  it('CategoryCenterView-R2B: 页面渲染 AppIcon，不渲染功能 Emoji', async () => {
    const { w } = await mountView()
    await flushPromises()
    expect(w.findAll('svg.app-icon').length).toBeGreaterThan(0)
    const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u
    expect(emo.test(w.html()), 'CategoryCenterView 渲染出功能 Emoji').toBe(false)
    w.unmount()
  })

  it('分类中心卡片和筛选行使用简约 SVG，操作仍使用共享 AppIcon', async () => {
    const childId = 'category-icon-child'
    const categories = [
      systemCat('games', '游戏', 1, { icon: '🎮' }),
      systemCat('videos', '电影', 2, { icon: '🎬' }),
      customCat({ icon: 'novel' }),
      customCat({ id: childId, displayName: '子分类', icon: 'audio', sortOrder: 12, parentId: CUSTOM_ID }),
    ]
    const api = makeApi(categories, { games: 12, videos: 3, [CUSTOM_ID]: 5, [childId]: 2 })
    const { w } = await mountView(api)
    try {
      const workspace = w.get('.category-center-workspace')
      const readConsumers = () => workspace.findAll('.category-card-icon').map((slot) => {
        const asset = slot.find('svg.category-glyph, svg.app-icon')
        return {
          kind: slot.element.closest('.category-card')?.getAttribute('data-kind') ?? 'missing',
          width: asset.exists() ? asset.attributes('width') : null,
          usesTrustedSvg: slot.find('svg.category-glyph, svg.app-icon').exists(),
        }
      })

      const unfiltered = readConsumers()
      expect(workspace.findAll('.category-card-icon svg.category-glyph')).toHaveLength(2)
      expect(workspace.findAll('.category-card-icon .adaptive-theme-icon svg.app-icon')).toHaveLength(1)
      await w.get('[data-testid="category-search-input"]').setValue('我的合集')
      await flushPromises()
      const filtered = readConsumers()
      const missing = [...unfiltered, ...filtered].filter((consumer) => consumer.width === null || !consumer.usesTrustedSvg)

      expect(missing, '真实分类主图标缺少受信简约 SVG 几何').toEqual([])
      expect(unfiltered).toEqual([
        { kind: 'system', width: '52', usesTrustedSvg: true },
        { kind: 'system', width: '52', usesTrustedSvg: true },
        { kind: 'custom', width: '24', usesTrustedSvg: true },
      ])
      expect(filtered).toEqual([{ kind: 'custom', width: '24', usesTrustedSvg: true }])

      const enter = workspace.get('[data-testid="category-enter-action"]')
      expect(enter.find('svg.app-icon').exists()).toBe(true)
      expect(enter.find('img.adaptive-theme-icon__asset').exists()).toBe(false)
    } finally {
      w.unmount()
    }
  })

  it('简约分类图标在主题切换中保持几何，分类树监听器在卸载时释放', async () => {
    __resetThemeAssetsForTest()
    const getAppearance = vi.spyOn(appearanceManager, 'getAppearance').mockReturnValue(null)
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    const childId = 'category-icon-theme-child'
    const categories = [
      systemCat('games', '游戏', 1, { icon: '🎮' }),
      systemCat('videos', '电影', 2, { icon: '🎬' }),
      customCat({ displayName: '游戏合集', icon: 'novel' }),
      customCat({ id: childId, displayName: '子分类', icon: 'audio', sortOrder: 12, parentId: CUSTOM_ID }),
    ]
    const api = makeApi(categories, { games: 12, videos: 3, [CUSTOM_ID]: 5, [childId]: 2 })
    const { w } = await mountView(api)
    const workspace = w.get('.category-center-workspace')
    const activeAppearanceListeners = () => (
      addWindowListener.mock.calls.filter(([type]) => type === 'appearance-changed').length
      - removeWindowListener.mock.calls.filter(([type]) => type === 'appearance-changed').length
    )
    const readAssetStates = () => workspace.findAll('.category-card-icon').map((slot) => {
      const host = slot.find('.adaptive-theme-icon')
      const asset = slot.find('svg.category-glyph, svg.app-icon')
      return {
        themePack: host.exists() ? host.attributes('data-theme-pack') : null,
        variant: host.exists() ? host.attributes('data-icon-variant') : null,
        logicalSize: host.exists() ? host.attributes('data-logical-size') : null,
        width: asset.exists() ? asset.attributes('width') : null,
        key: asset.exists() ? asset.attributes('data-icon-key') : null,
        geometry: asset.exists() ? asset.html() : null,
      }
    })
    const emitTheme = (themeId: string) => {
      window.dispatchEvent(new CustomEvent('appearance-changed', {
        detail: { appearance: null, themeId, resolvedTheme: 'light' },
      }))
    }
    let listenersAfterUnmount = -1

    try {
      expect(getAppearance).toHaveBeenCalled()
      expect(activeAppearanceListeners()).toBe(1)
      const aAssets = readAssetStates()
      expect(aAssets.map((asset) => asset.themePack)).toEqual([null, null, 'a'])
      expect(aAssets.map((asset) => asset.variant)).toEqual([null, null, 'standard'])
      expect(aAssets.map((asset) => asset.logicalSize)).toEqual([null, null, '24'])
      expect(aAssets.map((asset) => asset.width)).toEqual(['52', '52', '24'])
      expect(aAssets.map((asset) => asset.key)).toEqual(['game', 'video', 'novel'])
      expect(workspace.find('img.adaptive-theme-icon__asset').exists()).toBe(false)
      expect(aAssets.every((asset) => asset.geometry?.includes('<path'))).toBe(true)

      for (const action of workspace.findAll('[data-testid="category-enter-action"]')) {
        expect(action.find('svg.app-icon').exists()).toBe(true)
        expect(action.find('img.adaptive-theme-icon__asset').exists()).toBe(false)
      }
      expect(workspace.get('[data-testid="category-more-trigger"]').find('svg.app-icon').exists()).toBe(true)
      expect(workspace.get('[data-testid="category-tree-toggle"]').find('svg.app-icon').exists()).toBe(true)
      expect(workspace.get('[data-testid="category-tree-chip"]').find('svg.app-icon').exists()).toBe(true)

      emitTheme('d')
      await flushPromises()
      const dAssets = readAssetStates()
      expect(dAssets.map((asset) => asset.themePack)).toEqual([null, null, 'd'])
      expect(dAssets.map((asset) => asset.variant)).toEqual([null, null, 'standard'])
      expect(dAssets.map((asset) => asset.width)).toEqual(['52', '52', '24'])
      expect(dAssets.map((asset) => asset.geometry)).toEqual(aAssets.map((asset) => asset.geometry))

      await w.get('[data-testid="category-search-input"]').setValue('游戏')
      await flushPromises()
      const mixedViewAssets = readAssetStates()
      expect(mixedViewAssets).toHaveLength(2)
      expect(mixedViewAssets.map((asset) => asset.themePack)).toEqual([null, null])
      expect(mixedViewAssets.map((asset) => asset.variant)).toEqual([null, null])
      expect(mixedViewAssets.map((asset) => asset.key)).toEqual(['game', 'novel'])
      expect(activeAppearanceListeners()).toBe(0)

      const rowIcon = workspace.get('[data-testid="category-row-list"] .category-card-icon .category-glyph')
      expect(rowIcon.find('img').exists()).toBe(false)
      const fallback = rowIcon
      expect(fallback.attributes('data-icon-key')).toBe('novel')
      expect(fallback.attributes('width')).toBe('24')
      expect(fallback.attributes('height')).toBe('24')
      expect(rowIcon.attributes('viewBox')).toBe('0 0 24 24')

      emitTheme('b')
      await flushPromises()
      const bAssets = readAssetStates()
      expect(bAssets.map((asset) => asset.themePack)).toEqual([null, null])
      expect(bAssets.map((asset) => asset.variant)).toEqual([null, null])
      expect(bAssets.map((asset) => asset.width)).toEqual(['52', '24'])
      expect(bAssets.map((asset) => asset.geometry)).toEqual(mixedViewAssets.map((asset) => asset.geometry))
      expect(activeAppearanceListeners()).toBe(0)
    } finally {
      w.unmount()
      listenersAfterUnmount = activeAppearanceListeners()
      __resetThemeAssetsForTest()
    }

    expect(listenersAfterUnmount).toBe(0)
  })
})

describe('CategoryCenterView 批 9｜删除父分类子分类提升数量与投影同步 (T-V1)', () => {
  const P_ID = 'custom-parent-1'
  const C_ID = 'custom-child-1'
  const S_ID = 'custom-sibling-1'
  const G_ID = 'custom-grandchild-1'

  function pCat(): CategoryRecord {
    return customCat({ id: P_ID, displayName: '父分类', version: 2 })
  }
  function cCat(): CategoryRecord {
    return customCat({ id: C_ID, displayName: '子分类', parentId: P_ID, version: 5 })
  }
  function gCat(): CategoryRecord {
    return customCat({ id: G_ID, displayName: '孙分类', parentId: C_ID, version: 7 })
  }
  function sCat(): CategoryRecord {
    return customCat({ id: S_ID, displayName: '兄弟分类', version: 3 })
  }
  function promotedC(): CategoryRecord {
    return customCat({ id: C_ID, displayName: '子分类', parentId: null, version: 6 })
  }

  /** 可变更分类全集的 API：支持广播重载读取“删除后”结构。 */
  function makeDeleteApi(initial: CategoryRecord[], promotedChildren: number) {
    let cats = initial.slice()
    const countMap = (): Record<string, number> => {
      const m: Record<string, number> = {}
      for (const c of cats) m[c.id] = c.kind === 'system' ? 10 : 2
      return m
    }
    const api = makeApi(initial, countMap())
    api.categoryList.mockImplementation(async () => ({ ok: true, data: { categories: cats } }))
    api.categoryResourceCounts.mockImplementation(async () => ({ ok: true, data: { counts: countMap() } }))
    api.categoryDelete.mockImplementation(async () => ({ ok: true, data: { removedMembers: 5, removedPending: 0, promotedChildren } }))
    return { api, setCategories: (next: CategoryRecord[]): void => { cats = next.slice() } }
  }

  it('批9-1：删除入口只对 custom 分类存在；system 无删除入口且删除 IPC 为 0', async () => {
    const api = makeApi()
    const { w } = await mountView(api)
    const sysCard = await openCardMenu(w, '游戏')
    expect(sysCard.find('[data-action-id="delete"]').exists()).toBe(false)
    expect(api.categoryDelete).not.toHaveBeenCalled()
    await sysCard.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    const cusCard = await openCardMenu(w, '我的合集')
    expect(cusCard.find('[data-action-id="delete"]').exists()).toBe(true)
    w.unmount()
  })

  it('批9-2：打开删除确认框时传入正确的直接子分类数量（只统计直接子分类）', async () => {
    const { api } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 1)
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '父分类')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    expect(dialog.exists()).toBe(true)
    expect(dialog.text()).toContain('1 个直接子分类将上移一级')
    expect(dialog.text()).not.toContain('2 个直接子分类')
    w.unmount()
  })

  it('批9-3：孙分类不计入 childrenCount（只统计 parentId 等于被删分类的直接子分类）', async () => {
    const { api } = makeDeleteApi([pCat(), cCat(), gCat(), sCat(), systemCat('games', '游戏', 1)], 1)
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '父分类')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    expect(dialog.text()).toContain('1 个直接子分类将上移一级')
    expect(dialog.text()).not.toContain('2 个直接子分类')
    expect(dialog.text()).not.toContain('3 个直接子分类')
    w.unmount()
  })

  it('批9-4：成功 toast 使用服务端返回的 promotedChildren，而非打开时的估算数量', async () => {
    // 打开时估算 childrenCount=1（1 个直接子分类），但服务端回执 promotedChildren=7
    const { api } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 7)
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '父分类')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    const successCalls = vi.mocked(notify.toast).mock.calls.filter((c) => c[0] === 'success')
    expect(successCalls.length).toBeGreaterThan(0)
    const msg = successCalls[successCalls.length - 1][2] as string
    expect(msg).toContain('上移 7 个子分类')
    expect(msg).not.toContain('上移 1 个子分类')
    w.unmount()
  })

  it('批9-5：删除成功后，被删分类从中心消失，右栏若选中它则退回引导态', async () => {
    vi.useFakeTimers()
    try {
      const { api, setCategories } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 1)
      const { w } = await mountView(api)
      const parentRow = w.find('[data-category-id="custom-parent-1"]')
      expect(parentRow.exists()).toBe(true)
      await parentRow.trigger('click')
      await flushPromises()
      expect(w.find('[data-testid="category-context"]').exists()).toBe(true)

      const card = await openCardMenu(w, '父分类')
      await card.find('[data-action-id="delete"]').trigger('click')
      await flushPromises()
      const dialog = w.find('.category-delete-dialog')
      await dialog.find('input[type="checkbox"]').setValue(true)
      await dialog.find('.category-btn-danger').trigger('click')
      await flushPromises()

      setCategories([promotedC(), sCat(), systemCat('games', '游戏', 1)])
      broadcastHandler!({ changeType: 'delete', categoryId: 'custom-parent-1' })
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()

      expect(w.find('[data-category-id="custom-parent-1"]').exists()).toBe(false)
      expect(w.find('[data-testid="category-context"]').exists()).toBe(false)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('批9-6：被提升子分类继续可见，并以广播后的新 parentId/version 渲染', async () => {
    vi.useFakeTimers()
    try {
      const { api, setCategories } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 1)
      const { w } = await mountView(api)
      const card = await openCardMenu(w, '父分类')
      await card.find('[data-action-id="delete"]').trigger('click')
      await flushPromises()
      const dialog = w.find('.category-delete-dialog')
      await dialog.find('input[type="checkbox"]').setValue(true)
      await dialog.find('.category-btn-danger').trigger('click')
      await flushPromises()

      setCategories([sCat(), promotedC(), systemCat('games', '游戏', 1)])
      broadcastHandler!({ changeType: 'delete', categoryId: 'custom-parent-1' })
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()

      const childRow = w.find('[data-category-id="custom-child-1"]')
      expect(childRow.exists()).toBe(true)
      // 被提升子分类以根级渲染（其外层 category-tree-entry 深度缩进为 0px）
      const entry = childRow.element.parentElement
      expect(entry).not.toBeNull()
      expect((entry as HTMLElement).style?.marginLeft).toBe('0px')

      // 用真实状态链证明其 version = 提升后的 6：对子分类做同级上移，reorder 的 expectedVersions 使用新 version
      const childMenu = await openCardMenu(w, '子分类')
      await childMenu.find('[data-action-id="moveUp"]').trigger('click')
      await flushPromises()
      expect(api.categoryReorder).toHaveBeenCalled()
      const reorderInput = api.categoryReorder.mock.calls[api.categoryReorder.mock.calls.length - 1][0]
      expect(reorderInput.expectedVersions['custom-child-1']).toBe(6)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('批9-7：删除 VERSION_CONFLICT 只出现一次冲突提示并触发权威重载，不重复提交', async () => {
    const api = makeApi()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
    const listCallsBefore = api.categoryList.mock.calls.length
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '我的合集')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.find('.category-delete-dialog').exists()).toBe(false)
    expect(api.categoryList.mock.calls.length).toBeGreaterThan(listCallsBefore)
    const warnCalls = vi.mocked(notify.toast).mock.calls.filter((c) => c[0] === 'warning')
    expect(warnCalls.length).toBe(1)
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('批9-8：删除流程中资源删除与文件删除相关调用全部为 0', async () => {
    const { api } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 1)
    const fileSpies = {
      deleteResourceFromTable: vi.fn(),
      sqliteDeleteResource: vi.fn(),
      deleteFile: vi.fn(),
      trashItem: vi.fn(),
      folderDelete: vi.fn(),
      categoryMembersRemove: vi.fn(),
      categoryMembersApply: vi.fn(),
      sqliteSavePageResources: vi.fn(),
    }
    Object.assign(api, fileSpies)
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '父分类')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()
    for (const [k, fn] of Object.entries(fileSpies)) {
      expect(fn, `不应调用: ${k}`).not.toHaveBeenCalled()
    }
    w.unmount()
  })

  it('批9-9：畸形成功回执（缺失 promotedChildren）→ 不显示成功 toast、对话框保持打开、不重复删除（ACCEPT-126 阻断一）', async () => {
    const { api } = makeDeleteApi([pCat(), cCat(), sCat(), systemCat('games', '游戏', 1)], 1)
    // 覆盖为「合法信封 + 畸形 data」的成功响应（promotedChildren 缺失）；故意违反回执契约，
    // 用 as never 让 mock 接受该畸形载荷（此断言本身无类型逃逸语法使用）。
    api.categoryDelete.mockResolvedValueOnce({ ok: true, data: { removedMembers: 5, removedPending: 0 } } as never)
    const { w } = await mountView(api)
    const card = await openCardMenu(w, '父分类')
    await card.find('[data-action-id="delete"]').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-delete-dialog')
    await dialog.find('input[type="checkbox"]').setValue(true)
    await dialog.find('.category-btn-danger').trigger('click')
    await flushPromises()
    // 无 success toast（不回退伪造“上移 0 个”）
    const successCalls = vi.mocked(notify.toast).mock.calls.filter((c) => c[0] === 'success')
    expect(successCalls.length).toBe(0)
    // 对话框保持打开、显示稳定 DATABASE_ERROR
    expect(dialog.exists()).toBe(true)
    expect(dialog.text()).toContain('分类操作失败，请稍后重试')
    // categoryDelete 只调用一次
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    w.unmount()
  })

})
