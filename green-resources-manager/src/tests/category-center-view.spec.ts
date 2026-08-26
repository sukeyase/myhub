/**
 * Phase 14 — T-V1: CategoryCenterView（真实组件 + 真实 useCategories composable；
 * 仅 mock window.electronAPI 与 NotificationService 边界）
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoryUpdateInput,
  CategoryReorderInput,
  CategoriesChangedPayload,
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

  it('键盘可达：分类卡片 tabindex=0，卡面 Enter 只选中右栏并停留；进入经按钮', async () => {
    const { w, router } = await mountView()
    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    expect(card.attributes('tabindex')).toBe('0')
    expect(card.attributes('role')).toBe('button')
    await card.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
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

  it('CategoryCenterView-R2B: 页面渲染 AppIcon，不渲染功能 Emoji', async () => {
    const { w } = await mountView()
    await flushPromises()
    expect(w.findAll('svg.app-icon').length).toBeGreaterThan(0)
    const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u
    expect(emo.test(w.html()), 'CategoryCenterView 渲染出功能 Emoji').toBe(false)
    w.unmount()
  })
})