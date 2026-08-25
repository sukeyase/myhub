/**
 * Phase 14 — T-V5: CategoryResourceView（真实组件 + 真实 useCategoryMembers 水合；
 * 仅 mock window.electronAPI 与 NotificationService 边界）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
import notify from '../utils/NotificationService.ts'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryMembersListInput,
  CategoryMembersHydrateResult,
  CategoryMembersApplyInput,
  CategoryMembersApplyResult,
  CategoriesChangedPayload,
} from '../types/category'

const CUSTOM_ID = 'custom-1234567890-deadbeef'

const MEDIACARD_STUB = {
  template: '<div class="media-card-stub" @click="$emit(\'click\')">{{ item?.name?.value ?? item?.name }}</div>',
  props: ['item', 'type', 'isElectronEnvironment', 'tagsClickable', 'scale'],
  emits: ['click', 'contextmenu', 'tag-click'],
}

function gameRow(id: string) {
  return {
    resourceType: 'games',
    resourceId: id,
    addedAt: `2026-01-0${id.slice(-1)}T00:00:00.000Z`,
    jsonData: { id, resourceType: 'game', name: `游戏-${id}`, tags: ['RPG'] },
  }
}

let broadcastHandler: ((payload: any) => void) | null = null

/** 修复轮：vi.fn 全部携带明确函数签名（mock.calls 元组类型正确，零 any 掩盖） */
function makeApi() {
  const categoryRecord: CategoryRecord = {
    id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '🗂️', color: '', description: '',
    allowedResourceTypes: [], parentId: null, sortOrder: 11, isHidden: false, version: 1, createdAt: 't', updatedAt: 't',
  }
  const api = {
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: categoryRecord } })
    ),
    categoryMembersHydrate: vi.fn<(input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>>(
      async () => ({ ok: true, data: {
        items: [gameRow('g-1'), gameRow('g-2')],
        total: 3, nextCursor: 'cursor-1', skippedOrphans: 1, limit: 200,
      } })
    ),
    categoryMembersApply: vi.fn<(input: CategoryMembersApplyInput) => Promise<CategoryEnvelope<CategoryMembersApplyResult>>>(
      async () => ({ ok: true, data: {
        addedCount: 0, duplicateCount: 0, removedCount: 1, missingCount: 0, byCategory: {},
      } })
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
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
}

async function mountView(categoryId = CUSTOM_ID, api = makeApi()) {
  const router = makeRouter()
  await router.push({ name: 'category-detail', params: { categoryId } })
  await router.isReady()
  const w = mount(CategoryResourceView, {
    props: { categoryId },
    global: { plugins: [router], stubs: { MediaCard: MEDIACARD_STUB } },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router, api }
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  delete (window as any).electronAPI
  broadcastHandler = null
  vi.mocked(notify.toast).mockClear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('CategoryResourceView 参数守卫 (T-V5)', () => {
  it('系统 ID → replace 到既有稳定路由（重命名不影响该路径）', async () => {
    const { w, router } = await mountView('games')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    w.unmount()
  })

  it('非法 id → toast + 回分类中心；不发起任何 IPC', async () => {
    const api = makeApi()
    const { w, router } = await mountView('test-game', api)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('CategoryResourceView 跨类型加载与 load-more (T-V5)', () => {
  it('hydrate 首页渲染真实水合的 MediaCard；失效计数外显；标题为分类名', async () => {
    const { w } = await mountView()
    const cards = w.findAll('.media-card-stub')
    expect(cards.length).toBe(2)
    expect(w.text()).toContain('游戏-g-1')
    expect(w.text()).toContain('我的合集')
    expect(w.text()).toContain('已失效') // skippedOrphans=1 外显
    expect(w.text()).toContain('加载更多')
    w.unmount()
  })

  it('load-more 追加下一页（携带 cursor）且去重；游标耗尽后按钮消失', async () => {
    const api = makeApi()
    api.categoryMembersHydrate
      .mockResolvedValueOnce({ ok: true, data: {
        items: [gameRow('g-1'), gameRow('g-2')], total: 3, nextCursor: 'cursor-1', skippedOrphans: 0, limit: 200,
      } })
      .mockResolvedValueOnce({ ok: true, data: {
        items: [gameRow('g-2'), gameRow('g-3')], // g-2 重复（并发边界）→ 追加时去重
        total: 3, nextCursor: null, skippedOrphans: 0, limit: 200,
      } })
    const { w } = await mountView(CUSTOM_ID, api)
    const loadMoreBtn = w.findAll('button').find((b) => b.text().includes('加载更多'))!
    await loadMoreBtn.trigger('click')
    await flushPromises()
    expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(2)
    expect(api.categoryMembersHydrate.mock.calls[1][0]).toEqual({
      categoryId: CUSTOM_ID, limit: 200, cursor: 'cursor-1',
    })
    expect(w.findAll('.media-card-stub').length).toBe(3) // 去重后 3 张
    expect(w.findAll('button').find((b) => b.text().includes('加载更多'))).toBeUndefined()
    w.unmount()
  })

  it('排序仅作用已加载集合；hasMore 时显示排序范围提示', async () => {
    const { w } = await mountView()
    const select = w.find('select')
    await select.setValue('nameDesc')
    expect(w.text()).toContain('排序仅覆盖已加载')
    const names = w.findAll('.media-card-stub').map((c) => c.text())
    expect(names).toEqual(['游戏-g-2', '游戏-g-1']) // 名称降序
    w.unmount()
  })

  it('卡片点击 → ResourceReference 深链（原始 resourceType 进 query）', async () => {
    const { w, router } = await mountView()
    await w.findAll('.media-card-stub')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(router.currentRoute.value.query).toEqual({
      resourceId: 'g-1', resourceType: 'game', pageId: 'games',
    })
    w.unmount()
  })

  it('tag-click → Tag 路由契约（search + tags query）', async () => {
    const { w, router } = await mountView()
    const stub = w.findComponent(MEDIACARD_STUB as any)
    stub.vm.$emit('tag-click', '中文标签')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query.tags).toBe('中文标签')
    w.unmount()
  })

  it('加载失败 → 错误态 + 重试', async () => {
    const api = makeApi()
    api.categoryMembersHydrate
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      .mockResolvedValueOnce({ ok: true, data: { items: [gameRow('g-1')], total: 1, nextCursor: null, skippedOrphans: 0, limit: 200 } })
    const { w } = await mountView(CUSTOM_ID, api)
    expect(w.text()).toContain('分类资源加载失败')
    const retryBtn = w.findAll('button').find((b) => b.text() === '重试')!
    await retryBtn.trigger('click')
    await flushPromises()
    expect(w.findAll('.media-card-stub').length).toBe(1)
    w.unmount()
  })
})

describe('CategoryResourceView 成员操作与广播 (T-V5)', () => {
  it('右键"从此分类移出" → 一次 categoryMembersApply（纯 remove 报文）', async () => {
    const { w, api } = await mountView()
    await w.findAll('.media-card-stub')[0].trigger('contextmenu')
    // 组件用 @contextmenu 接管：直接调用暴露的处理链
    const vm = w.vm as any
    vm.showCardMenu({ clientX: 0, clientY: 0 } as MouseEvent, vm.rawItems[0])
    await flushPromises()
    await w.find('.category-resource-context-item').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1)
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [{ resourceType: 'games', resourceId: 'g-1' }],
      addCategoryIds: [],
      removeCategoryIds: [CUSTOM_ID],
    })
    w.unmount()
  })

  it('members 广播（无 categoryId，apply 形态）→ 防抖整体重载', async () => {
    vi.useFakeTimers()
    try {
      const { w, api } = await mountView()
      expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(1)
      broadcastHandler!({ changeType: 'members' })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(2)
      // 其他分类的单播不触发
      broadcastHandler!({ changeType: 'members', categoryId: 'custom-1234567890-ffffffff' })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(2)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('delete 广播命中自身 → toast + 退回分类中心', async () => {
    const { w, router } = await mountView()
    broadcastHandler!({ changeType: 'delete', categoryId: CUSTOM_ID })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-center')
    expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    w.unmount()
  })
})
