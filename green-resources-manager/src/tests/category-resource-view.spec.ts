/**
 * Phase 14 — T-V5: CategoryResourceView（真实组件 + 真实 useCategoryMembers 水合；
 * 仅 mock window.electronAPI 与 NotificationService 边界）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage } from '../locales'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
import notify from '../utils/NotificationService.ts'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import { useQuickLookContext } from '../composables/useQuickLookContext'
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

const DETAIL_PANEL_STUB = { template: '<div class="detail-panel-stub" />', props: ['visible', 'embedded', 'item', 'type'] }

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
    jsonData: { id, resourceType: 'game', name: `游戏-${id}`, tags: ['RPG'], developers: [`Studio ${id}`] },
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

async function mountView(categoryId = CUSTOM_ID, api = makeApi(), realCards = false) {
  const router = makeRouter()
  await router.push({ name: 'category-detail', params: { categoryId } })
  await router.isReady()
  const w = mount(CategoryResourceView, {
    props: { categoryId },
    global: { plugins: realCards ? [router, i18n, createPinia()] : [router], stubs: {
      MediaCard: realCards ? false : MEDIACARD_STUB,
      DetailPanel: DETAIL_PANEL_STUB,
    } },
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

it('分类布局偏好使用各自分类 ID，离开后恢复原选择', async () => {
  const nextId = 'custom-1234567891-aabbccdd'
  const keys = [CUSTOM_ID, nextId].map(id => 'myhub.resource-view-mode.category.' + id)
  const previous = keys.map(key => localStorage.getItem(key))
  keys.forEach(key => localStorage.removeItem(key))
  const { w } = await mountView(CUSTOM_ID, makeApi(), true)
  const mode = (name: string) => w.get('[data-testid="resource-view-' + name + '"]')
  try {
    expect(mode('masonry').attributes('aria-pressed')).toBe('true')
    expect(w.findAll('.resource-masonry-feed .media-card--masonry')).toHaveLength(2)
    await w.get('button.media-editorial-credit').trigger('click')
    expect(w.findAll('.resource-masonry-feed .media-card--masonry')).toHaveLength(1)
    expect(w.find('.detail-panel-stub').exists()).toBe(false)
    await w.get('.creator-filter').trigger('click')
    expect(w.findAll('.resource-masonry-feed .media-card--masonry')).toHaveLength(2)
    const menuButton = w.get('button.media-editorial-more')
    vi.spyOn(menuButton.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(21, 31, 20, 16))
    await menuButton.trigger('click', { detail: 0 })
    expect(w.vm.cardMenu).toMatchObject({ visible: true, x: 21, y: 47 })
    w.vm.hideCardMenu()
    expect(w.find('.detail-panel-stub').exists()).toBe(false)
    const [firstCard, secondCard] = w.findAll('.resource-masonry-feed .media-card--masonry')
    await secondCard.trigger('click')
    const existingPreview = w.vm.selectedPreview
    expect(secondCard.attributes('aria-current')).toBe('true')
    await menuButton.trigger('click', { detail: 0 })
    expect(w.vm.cardMenu.target).not.toBe(existingPreview)
    expect(w.vm.selectedPreview).toBe(existingPreview)
    expect(firstCard.attributes('aria-current')).toBeUndefined()
    w.vm.hideCardMenu()


    await mode('grid').trigger('click')
    const fitSelector = '[role="group"][aria-label="' + i18n.global.t('common.mediaCoverFit.label') + '"]'
    const contain = w.get(fitSelector).findAll('button')
      .find(button => button.text() === i18n.global.t('common.mediaCoverFit.contain'))!
    await contain.trigger('click')
    expect(w.get('[data-myhub-media-card]').attributes('data-library-cover-fit')).toBe('contain')
    await mode('masonry').trigger('click')
    expect(w.get('.resource-masonry-feed [data-myhub-media-card]').attributes('data-library-cover-fit')).toBe('contain')
    await mode('list').trigger('click')
    expect(w.find(fitSelector).exists()).toBe(false)
    expect(w.get('[data-myhub-media-card]').attributes('data-library-cover-fit')).toBeUndefined()
    await mode('grid').trigger('click')
    await w.setProps({ categoryId: nextId })
    await flushPromises()
    expect(mode('masonry').attributes('aria-pressed')).toBe('true')
    await mode('list').trigger('click')
    await w.setProps({ categoryId: CUSTOM_ID })
    await flushPromises()
    expect(mode('grid').attributes('aria-pressed')).toBe('true')
  } finally {
    w.unmount()
    keys.forEach((key, index) => {
      const value = previous[index]
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    })
  }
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

  it('卡片可聚焦；Enter 选择，Space 打开 Quick Look 且恢复焦点标记跟随选中项', async () => {
    const { w, router } = await mountView()
    const quickLook = useQuickLookContext()
    try {
      const cards = w.findAll('.media-card-stub')
      expect(cards[0]!.attributes('role')).toBe('button')
      expect(cards[0]!.attributes('tabindex')).toBe('0')
      expect(cards[0]!.attributes('data-quicklook-selectable')).toBe('true')
      expect(cards[0]!.attributes('data-quicklook-key')).toBe('games::g-1')

      await cards[0]!.trigger('keydown', { key: 'Enter' })
      expect((w.vm as any).selectedPreview.resourceId).toBe('g-1')
      expect(cards[0]!.attributes('aria-current')).toBe('true')

      await cards[1]!.trigger('keydown', { key: ' ', code: 'Space' })
      expect(quickLook.isOpen.value).toBe(true)
      expect(quickLook.currentItem.value?.key).toBe('games::g-2')
      expect(cards[1]!.attributes('aria-current')).toBe('true')
      expect(await quickLook.openCurrent('internal')).toBe(true)
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('games')
      expect(router.currentRoute.value.query.action).toBe('open')
      expect(quickLook.isOpen.value).toBe(false)
    } finally {
      quickLook.close()
      w.unmount()
    }
  })

  it('卡片快捷键遵循共享弹层守卫并保留嵌套标签的 Enter/Space', async () => {
    const { w } = await mountView()
    const quickLook = useQuickLookContext()
    const card = w.find('.media-card-stub')
    try {
      const nestedTag = document.createElement('span')
      nestedTag.setAttribute('role', 'button')
      nestedTag.tabIndex = 0
      const tagShortcutKeys: string[] = []
      nestedTag.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        tagShortcutKeys.push(event.key)
      })
      card.element.appendChild(nestedTag)
      const nestedEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      const nestedSpace = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
      nestedTag.dispatchEvent(nestedEnter)
      nestedTag.dispatchEvent(nestedSpace)
      expect(nestedEnter.defaultPrevented).toBe(true)
      expect(nestedSpace.defaultPrevented).toBe(true)
      expect(tagShortcutKeys).toEqual(['Enter', ' '])
      expect(quickLook.isOpen.value).toBe(false)

      const overlay = document.createElement('div')
      overlay.className = 'fun-modal__overlay'
      document.body.appendChild(overlay)
      const blockedSpace = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
      card.element.dispatchEvent(blockedSpace)
      expect(blockedSpace.defaultPrevented).toBe(false)
      expect(quickLook.isOpen.value).toBe(false)
      overlay.remove()
    } finally {
      quickLook.close()
      w.unmount()
    }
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

  it('水合批次无可用行时仍可续载；关键词无命中不隐藏游标入口', async () => {
    const api = makeApi()
    api.categoryMembersHydrate
      .mockResolvedValueOnce({ ok: true, data: {
        items: [], total: 3, nextCursor: 'cursor-empty', skippedOrphans: 1, limit: 200,
      } })
      .mockResolvedValueOnce({ ok: true, data: {
        items: [gameRow('g-1')], total: 3, nextCursor: null, skippedOrphans: 0, limit: 200,
      } })
    const { w } = await mountView(CUSTOM_ID, api)
    const vm = w.vm as any
    vm.keywordFilter = 'not loaded'
    await flushPromises()
    expect(w.text()).toContain('当前已加载资源中没有匹配项')
    const loadMore = w.find('.category-resource-loadmore')
    expect(loadMore.exists()).toBe(true)
    await loadMore.trigger('click')
    await flushPromises()
    expect(api.categoryMembersHydrate.mock.calls[1][0]).toEqual({
      categoryId: CUSTOM_ID, limit: 200, cursor: 'cursor-empty',
    })
    expect(w.find('.category-resource-loadmore').exists()).toBe(false)
    vm.keywordFilter = ''
    await flushPromises()
    expect(w.findAll('.media-card-stub').length).toBe(1)
    w.unmount()
  })

  it('右键打开资源通过可信引用入口附加 action=open', async () => {
    const { w, router } = await mountView()
    const vm = w.vm as any
    vm.showCardMenu({ clientX: 0, clientY: 0 } as MouseEvent, vm.rawItems[0])
    vm.handleCardMenuItemClick({ key: 'open' })
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({
      resourceId: 'g-1', resourceType: 'game', pageId: 'games', action: 'open',
    })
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

  it('卡片点击在本页预览；显式点击源页面操作后打开 ResourceReference 深链', async () => {
    const { w, router } = await mountView()
    await w.findAll('.media-card-stub')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(w.find('.category-resource-preview').exists()).toBe(true)
    await w.find('.category-resource-preview__actions .category-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(router.currentRoute.value.query).toEqual({
      resourceId: 'g-1', resourceType: 'game', pageId: 'games',
    })
    w.unmount()
  })

  it('tag-click → 保留当前自定义分类范围与真实 Tag（不带 keyword）', async () => {
    const { w, router, api } = await mountView(CUSTOM_ID)
    const stub = w.findComponent(MEDIACARD_STUB as any)
    stub.vm.$emit('tag-click', '中文标签')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query.categoryIds).toBe(CUSTOM_ID)
    expect(router.currentRoute.value.query.tags).toBe('中文标签')
    expect(router.currentRoute.value.query).not.toHaveProperty('keyword')
    expect(api.categoryMembersApply).not.toHaveBeenCalled()
    w.unmount()
  })

  it('routes an embedded detail tag to its exact discovery dimension', async () => {
    const api = Object.assign(makeApi(), { facetsListSummary: vi.fn(), facetsQueryResources: vi.fn() })
    const { w, router } = await mountView(CUSTOM_ID, api)
    try {
      await w.findAll('.media-card-stub')[0].trigger('click')
      w.getComponent(DETAIL_PANEL_STUB).vm.$emit('tag-click', '作者： Ｆoo')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('category-center')
      expect(router.currentRoute.value.query).toEqual({ dimension: 'creator', canonical: 'foo' })
    } finally {
      w.unmount()
    }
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
  it('Shift+F10 打开卡片菜单，Escape 关闭并把焦点还给卡片', async () => {
    const { w } = await mountView()
    try {
      const card = w.get('.media-card-stub')
      await card.trigger('keydown', { key: 'F10', shiftKey: true })
      await flushPromises()
      const firstItem = document.body.querySelector<HTMLButtonElement>('.fun-context-menu [role="menuitem"]')
      expect(firstItem).not.toBeNull()
      expect(document.activeElement).toBe(firstItem)
      firstItem!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(document.body.querySelector('.fun-context-menu')).toBeNull()
      expect(document.activeElement).toBe(card.element)
    } finally {
      w.unmount()
    }
  })

  it('音频文件夹的打开和速览打开走目录动作，所在目录使用定位动作', async () => {
    const path = 'D:\\synthetic-audio'
    const api = Object.assign(makeApi(), {
      resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: path, binding: null })),
      openFolder: vi.fn(async () => ({ success: true })),
      openFileFolder: vi.fn(async () => ({ success: true })),
    })
    api.categoryMembersHydrate.mockResolvedValue({
      ok: true, data: {
        items: [{
          resourceType: 'audioFolder', resourceId: 'af-1', addedAt: '2026-01-01',
          jsonData: { id: 'af-1', resourceType: 'audioFolder', name: '音频夹', resourcePath: path },
        }],
        total: 1, nextCursor: null, skippedOrphans: 0, limit: 200,
      },
    })
    const { w } = await mountView(CUSTOM_ID, api)
    const quickLook = useQuickLookContext()
    const card = w.findComponent(MEDIACARD_STUB)
    async function selectMenuItem(index: number) {
      card.vm.$emit('contextmenu', new MouseEvent('contextmenu'))
      await flushPromises()
      document.body.querySelectorAll<HTMLButtonElement>('.fun-context-menu .fun-context-item')[index]!.click()
      await flushPromises()
    }
    try {
      await selectMenuItem(0)
      expect(api.resolveResourcePath).toHaveBeenCalled()
      expect(api.openFolder).toHaveBeenCalledExactlyOnceWith(path)
      expect(api.openFileFolder).not.toHaveBeenCalled()
      await selectMenuItem(1)
      expect(api.openFileFolder).toHaveBeenCalledExactlyOnceWith(path)
      expect(quickLook.openSelected()).toBe(true)
      expect(await quickLook.openCurrent('internal')).toBe(true)
      expect(api.openFolder).toHaveBeenCalledTimes(2)
      expect(api.openFileFolder).toHaveBeenCalledTimes(1)
    } finally {
      quickLook.close()
      w.unmount()
    }
  })

  it('opens Cover Studio for the resource whose context menu is active', async () => {
    const api = Object.assign(makeApi(), {
      coverStudioGetOverride: vi.fn(),
      coverStudioSaveFromBytes: vi.fn(),
    })
    const { w } = await mountView(CUSTOM_ID, api)
    try {
      w.findAllComponents(MEDIACARD_STUB)[1].vm.$emit('contextmenu', new MouseEvent('contextmenu'))
      await flushPromises()
      const action = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.fun-context-item'))
        .find(button => button.textContent?.includes('更换封面'))
      expect(action).toBeDefined()
      action!.click()
      await flushPromises()
      expect(unifiedCoverStudioRequest.value?.target).toEqual({
        targetKind: 'resource', targetType: 'games', targetId: 'g-2',
      })
      expect(document.body.querySelector('.fun-context-menu')).toBeNull()
    } finally {
      unifiedCoverStudioRequest.value = null
      w.unmount()
    }
  })

  it('移出确认后清理对应详情和速览，失败时保留详情', async () => {
    const api = makeApi()
    api.categoryMembersApply.mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
    const { w } = await mountView(CUSTOM_ID, api)
    const quickLook = useQuickLookContext()
    const card = w.findComponent(MEDIACARD_STUB)
    const remove = async () => {
      card.vm.$emit('contextmenu', new MouseEvent('contextmenu'))
      await flushPromises()
      const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.fun-context-item'))
        .find(item => item.textContent?.includes('从此分类移出'))
      expect(button).toBeDefined()
      button!.click()
      await flushPromises()
    }
    try {
      await remove()
      expect(w.find('.category-resource-preview').exists()).toBe(true)
      expect(notify.toast).toHaveBeenCalled()
      expect(quickLook.openSelected()).toBe(true)
      await remove()
      expect(w.find('.category-resource-preview').exists()).toBe(false)
      expect(quickLook.isOpen.value).toBe(false)
    } finally {
      quickLook.close()
      w.unmount()
    }
  })

  it('移出响应保留已改选详情，只有完整刷新才能确认另一成员已不在分类', async () => {
    const api = makeApi()
    const pending = defer<CategoryEnvelope<CategoryMembersApplyResult>>()
    api.categoryMembersApply.mockReturnValueOnce(pending.promise)
    const { w } = await mountView(CUSTOM_ID, api)
    vi.useFakeTimers()
    try {
      const [first, second] = w.findAllComponents(MEDIACARD_STUB)
      first!.vm.$emit('contextmenu', new MouseEvent('contextmenu'))
      await flushPromises()
      const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.fun-context-item'))
        .find(item => item.textContent?.includes('从此分类移出'))
      expect(button).toBeDefined()
      button!.click()
      await second!.trigger('click')
      pending.resolve({ ok: true, data: {
        addedCount: 0, duplicateCount: 0, removedCount: 1, missingCount: 0, byCategory: {},
      } })
      await flushPromises()
      expect((w.vm as any).selectedPreview?.resourceId).toBe('g-2')

      api.categoryMembersHydrate.mockResolvedValueOnce({ ok: true, data: {
        items: [], total: 1, nextCursor: 'partial', skippedOrphans: 0, limit: 200,
      } })
      broadcastHandler!({ changeType: 'members', categoryId: CUSTOM_ID })
      await vi.advanceTimersByTimeAsync(350)
      expect((w.vm as any).selectedPreview?.resourceId).toBe('g-2')

      api.categoryMembersHydrate.mockResolvedValueOnce({ ok: true, data: {
        items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200,
      } })
      broadcastHandler!({ changeType: 'members', categoryId: CUSTOM_ID })
      await vi.advanceTimersByTimeAsync(350)
      expect(w.find('.category-resource-preview').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
      w.unmount()
    }
  })

  it('右键"从此分类移出" → 一次 categoryMembersApply（纯 remove 报文）', async () => {
    const { w, api } = await mountView()
    await w.findAll('.media-card-stub')[0].trigger('contextmenu')
    // 组件用 @contextmenu 接管：直接调用暴露的处理链
    const vm = w.vm as any
    vm.showCardMenu({ clientX: 0, clientY: 0 } as MouseEvent, vm.rawItems[0])
    await flushPromises()
    const removeButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.fun-context-menu .fun-context-item'))
      .find((button) => button.textContent?.includes('从此分类移出'))
    expect(removeButton).toBeDefined()
    removeButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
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

// ---------------------------------------------------------------------------
// Round 23C 批 6 返工（ACCEPT-119 P1）｜同路由参数切换的真实集成测试
//
// 用真实 createRouter + 真实 <router-view> 挂载真实 CategoryResourceView，
// 验证同 category-detail 路由只改变 categoryId 参数时页面整体切换会话：
// 元数据、面包屑、成员列表、分页/错误/删除状态、广播身份全部切到新分类；
// 旧分类晚到结果零写入；连续 A→B→C 只提交当前分类；订阅不叠加、卸载完整释放。
// 只访问 mock electronAPI / 内存 i18n / memory router，不访问真实 SaveData。
// ---------------------------------------------------------------------------

const GRAND_ID = 'custom-7010101010-aaaaaaaa'
const PARENT_ID = 'custom-7020202020-bbbbbbbb'
const LEAF2_ID = 'custom-7030303030-cccccccc'

function catRecord(id: string, name: string, parentId: string | null): CategoryRecord {
  return {
    id, kind: 'custom', displayName: name, icon: '', color: '#5285e0',
    description: '', allowedResourceTypes: [], sortOrder: 1, isHidden: false, version: 1,
    parentId, createdAt: 't', updatedAt: 't',
  }
}

function okGet(id: string): CategoryEnvelope<{ category: CategoryRecord; ancestors: CategoryRecord[] }> {
  const grand = catRecord(GRAND_ID, '根合集', null)
  const parent = catRecord(PARENT_ID, '父合集', GRAND_ID)
  const leaf = catRecord(LEAF2_ID, '叶合集', PARENT_ID)
  const map: Record<string, { category: CategoryRecord; ancestors: CategoryRecord[] }> = {
    [GRAND_ID]: { category: grand, ancestors: [] },
    [PARENT_ID]: { category: parent, ancestors: [grand] },
    [LEAF2_ID]: { category: leaf, ancestors: [grand, parent] },
  }
  const entry = map[id]
  if (!entry) return { ok: false, code: 'CATEGORY_NOT_FOUND' }
  return { ok: true, data: entry }
}

function okHyd(id: string, cursor: string | null = null): CategoryEnvelope<CategoryMembersHydrateResult> {
  const itemsByCat: Record<string, ReturnType<typeof gameRow>[]> = {
    [GRAND_ID]: [gameRow('g-grand-1')],
    [PARENT_ID]: [gameRow('g-parent-1')],
    [LEAF2_ID]: [gameRow('g-leaf-1'), gameRow('g-leaf-2')],
  }
  const items = itemsByCat[id] ?? []
  return { ok: true, data: { items, total: items.length, nextCursor: cursor, skippedOrphans: 0, limit: 200 } }
}

function makeSwitchApi() {
  const api = {
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<{ category: CategoryRecord; ancestors: CategoryRecord[] }>>>(
      async (input) => okGet(input.categoryId),
    ),
    categoryMembersHydrate: vi.fn<(input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>>(
      async (input) => okHyd(input.categoryId),
    ),
    categoryMembersApply: vi.fn(async () => ({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } })),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      broadcastHandler = cb
      return () => { broadcastHandler = null }
    }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

function makeSwitchRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: CategoryResourceView, props: true },
    ],
  })
}

/** 以真实 <router-view> 挂载 CategoryResourceView（页面实例由路由复用，非手工改 props）。 */
async function mountViaRouter(api = makeSwitchApi()) {
  const router = makeSwitchRouter()
  await router.push({ name: 'category-detail', params: { categoryId: LEAF2_ID } })
  await router.isReady()
  const w = mount({ template: '<router-view />' }, {
    global: { plugins: [router], stubs: { MediaCard: MEDIACARD_STUB } },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router, api }
}

function defer<T>() {
  let resolveFn!: (value: T) => void
  let rejectFn!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res
    rejectFn = rej
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

function lastCallCategoryId(calls: ReadonlyArray<ReadonlyArray<{ categoryId?: string }>>): string | undefined {
  const call = calls[calls.length - 1]
  const input = call ? call[0] : undefined
  return input ? input.categoryId : undefined
}

describe('ACCEPT-119 P1 返工｜真实 router-view 同路由参数切换（批 6）', () => {
  it('同路由切换后 Tag 点击使用当前分类 ID 并只导航搜索、不产生业务写入', async () => {
    const api = makeSwitchApi()
    const { w, router } = await mountViaRouter(api)

    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    expect(router.currentRoute.value.params.categoryId).toBe(PARENT_ID)
    expect(w.text()).toContain('游戏-g-parent-1')

    w.findComponent(MEDIACARD_STUB as any).vm.$emit('tag-click', '父类标签')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query.categoryIds).toBe(PARENT_ID)
    expect(router.currentRoute.value.query.tags).toBe('父类标签')
    expect(router.currentRoute.value.query).not.toHaveProperty('keyword')
    expect(api.categoryMembersApply).not.toHaveBeenCalled()
    w.unmount()
  })

  it('点击直接父分类面包屑：URL 变父ID，categoryGet/hydrate 以父ID，标题/面包屑/成员同步，返回目标变祖父', async () => {
    const api = makeSwitchApi()
    const { w, router } = await mountViaRouter(api)
    // 初始叶分类
    expect(router.currentRoute.value.params.categoryId).toBe(LEAF2_ID)
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('叶合集')
    expect(w.text()).toContain('游戏-g-leaf-1')

    // 点击直接父分类面包屑 → 同名路由仅换参数
    await w.find('[data-testid="breadcrumb-ancestor"][data-category-id="' + PARENT_ID + '"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.params.categoryId).toBe(PARENT_ID)
    expect(lastCallCategoryId(api.categoryGet.mock.calls)).toBe(PARENT_ID)
    expect(lastCallCategoryId(api.categoryMembersHydrate.mock.calls)).toBe(PARENT_ID)
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('父合集')
    expect(w.text()).toContain('游戏-g-parent-1')
    expect(w.text()).not.toContain('游戏-g-leaf-1')

    // 返回目标变为父分类的父级（直接父=GRAND）
    const backBtn = w.findAll('.category-btn').find((b) => b.text().includes('根合集'))
    expect(backBtn.exists()).toBe(true)
    await backBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.params.categoryId).toBe(GRAND_ID)
    expect(lastCallCategoryId(api.categoryGet.mock.calls)).toBe(GRAND_ID)
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('根合集')
    expect(w.text()).toContain('游戏-g-grand-1')
    w.unmount()
  })

  it('A 的晚到 categoryGet/hydrate 不覆盖已切换的 B；A→B→C 只提交当前 C', async () => {
    const api = makeSwitchApi()
    const aGet = defer<CategoryEnvelope<{ category: CategoryRecord; ancestors: CategoryRecord[] }>>()
    const aHyd = defer<CategoryEnvelope<CategoryMembersHydrateResult>>()
    api.categoryGet.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return aGet.promise
      if (input.categoryId === PARENT_ID) return Promise.resolve(okGet(PARENT_ID))
      return Promise.resolve(okGet(GRAND_ID))
    })
    api.categoryMembersHydrate.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return aHyd.promise
      if (input.categoryId === PARENT_ID) return Promise.resolve(okHyd(PARENT_ID))
      return Promise.resolve(okHyd(GRAND_ID))
    })
    const router = makeSwitchRouter()
    await router.push({ name: 'category-detail', params: { categoryId: LEAF2_ID } })
    await router.isReady()
    const w = mount({ template: '<router-view />' }, { global: { plugins: [router], stubs: { MediaCard: MEDIACARD_STUB } }, attachTo: document.body })
    await flushPromises()
    // A 仍 pending：无内容提交（loading 态，不冒充 A 成员）
    expect(w.findAll('.media-card-stub').length).toBe(0)

    // A→B：B 立即完成
    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('父合集')
    expect(w.text()).toContain('游戏-g-parent-1')

    // A 晚到结果：零写入，页面保持 B
    aGet.resolve(okGet(LEAF2_ID))
    aHyd.resolve(okHyd(LEAF2_ID))
    await flushPromises()
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('父合集')
    expect(w.text()).toContain('游戏-g-parent-1')
    expect(w.text()).not.toContain('游戏-g-leaf-1')
    expect(lastCallCategoryId(api.categoryGet.mock.calls)).toBe(PARENT_ID)
    expect(lastCallCategoryId(api.categoryMembersHydrate.mock.calls)).toBe(PARENT_ID)

    // A→B→C：C 同步完成，B 也被覆盖晚到 → 只提交 C
    const bGet = defer<CategoryEnvelope<{ category: CategoryRecord; ancestors: CategoryRecord[] }>>()
    const bHyd = defer<CategoryEnvelope<CategoryMembersHydrateResult>>()
    api.categoryGet.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return Promise.reject(new Error('stale'))
      if (input.categoryId === PARENT_ID) return bGet.promise
      return Promise.resolve(okGet(GRAND_ID))
    })
    api.categoryMembersHydrate.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return Promise.reject(new Error('stale'))
      if (input.categoryId === PARENT_ID) return bHyd.promise
      return Promise.resolve(okHyd(GRAND_ID))
    })
    await router.push({ name: 'category-detail', params: { categoryId: GRAND_ID } })
    await flushPromises()
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('根合集')
    // B 晚到：零写入
    bGet.resolve(okGet(PARENT_ID))
    bHyd.resolve(okHyd(PARENT_ID))
    await flushPromises()
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('根合集')
    expect(w.text()).toContain('游戏-g-grand-1')
    expect(w.text()).not.toContain('游戏-g-parent-1')
    expect(lastCallCategoryId(api.categoryGet.mock.calls)).toBe(GRAND_ID)
    expect(lastCallCategoryId(api.categoryMembersHydrate.mock.calls)).toBe(GRAND_ID)
    w.unmount()
  })

  it('卸载后 A 的晚到结果零写入，且广播订阅释放', async () => {
    const api = makeSwitchApi()
    const aGet = defer<CategoryEnvelope<{ category: CategoryRecord; ancestors: CategoryRecord[] }>>()
    const aHyd = defer<CategoryEnvelope<CategoryMembersHydrateResult>>()
    api.categoryGet.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return aGet.promise
      return Promise.resolve(okGet(PARENT_ID))
    })
    api.categoryMembersHydrate.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return aHyd.promise
      return Promise.resolve(okHyd(PARENT_ID))
    })
    const router = makeSwitchRouter()
    await router.push({ name: 'category-detail', params: { categoryId: LEAF2_ID } })
    await router.isReady()
    const w = mount({ template: '<router-view />' }, { global: { plugins: [router], stubs: { MediaCard: MEDIACARD_STUB } }, attachTo: document.body })
    await flushPromises()
    // 订阅恰一次
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    w.unmount()
    // 晚到 resolves 不应抛错/写入（静默丢弃）
    aGet.resolve(okGet(LEAF2_ID))
    aHyd.resolve(okHyd(LEAF2_ID))
    await flushPromises()
    // 卸载后订阅已释放（broadcastHandler 置空）
    expect(broadcastHandler).toBeNull()
  })

  it('同路由多次切换：广播订阅仍为 1（不叠加）；卸载后完整释放', async () => {
    const api = makeSwitchApi()
    const { w, router } = await mountViaRouter(api)
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    await router.push({ name: 'category-detail', params: { categoryId: GRAND_ID } })
    await flushPromises()
    expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1) // 同实例始终只订阅一次
    expect(w.find('[data-testid="breadcrumb-current"]').text()).toBe('根合集')
    w.unmount()
    expect(broadcastHandler).toBeNull()
  })

  it('状态重置：cursor/分页与右键菜单不跨分类泄漏，从第一页重新加载', async () => {
    const api = makeSwitchApi()
    // LEAF 首响应带 cursor（制造 hasMore），用于分页状态
    api.categoryMembersHydrate.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return Promise.resolve(okHyd(LEAF2_ID, 'cursor-leaf'))
      return Promise.resolve(okHyd(input.categoryId))
    })
    const { w, router } = await mountViaRouter(api)
    expect(w.text()).toContain('加载更多')
    // 打开右键菜单（旧分类目标）；MEDIACARD_STUB 声明 contextmenu emit →
    // 以真实 MouseEvent（含 preventDefault）从组件实例发出，避免 .prevent 缺方法报错
    const menuEvent = new MouseEvent('contextmenu', { clientX: 1, clientY: 1 })
    w.findComponent(MEDIACARD_STUB).vm.$emit('contextmenu', menuEvent)
    await flushPromises()
    expect(document.body.querySelector('.fun-context-menu')).not.toBeNull()

    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    // 成员从第一页重新请求（无 cursor），不再显示旧分页/更多
    const parentsCalls = api.categoryMembersHydrate.mock.calls.filter((c) => (c[0] as { categoryId: string }).categoryId === PARENT_ID)
    expect(parentsCalls.length).toBeGreaterThan(0)
    expect((parentsCalls[parentsCalls.length - 1][0] as { cursor?: string }).cursor).toBeUndefined()
    expect(w.text()).not.toContain('加载更多')
    // 右键目标已清空（菜单不再被 A 状态带出）
    expect(document.body.querySelector('.fun-context-menu')).toBeNull()
    w.unmount()
  })

  it('错误状态不跨分类泄漏；切换后从加载态重新进入', async () => {
    const api = makeSwitchApi()
    api.categoryMembersHydrate.mockImplementation((input) => {
      if (input.categoryId === LEAF2_ID) return Promise.resolve({ ok: false, code: 'DATABASE_ERROR' })
      return Promise.resolve(okHyd(input.categoryId))
    })
    const { w, router } = await mountViaRouter(api)
    expect(w.text()).toContain('分类资源加载失败')

    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    expect(w.text()).not.toContain('分类资源加载失败') // A 的错误不泄漏到 B
    expect(w.text()).toContain('游戏-g-parent-1')
    w.unmount()
  })

  it('广播身份按当前分类：旧分类 delete/members 不影响；当前分类 members 重载、delete 退出', async () => {
    const api = makeSwitchApi()
    const { w, router } = await mountViaRouter(api)
    // 先切到父分类
    await router.push({ name: 'category-detail', params: { categoryId: PARENT_ID } })
    await flushPromises()
    const hydrateCallsBefore = api.categoryMembersHydrate.mock.calls.length

    vi.useFakeTimers()
    try {
      // 旧分类（叶）delete：不退出
      broadcastHandler!({ changeType: 'delete', categoryId: LEAF2_ID })
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('category-detail')
      expect(router.currentRoute.value.params.categoryId).toBe(PARENT_ID)

      // 旧分类（叶）members 单播：不重载
      broadcastHandler!({ changeType: 'members', categoryId: LEAF2_ID })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.categoryMembersHydrate.mock.calls.length).toBe(hydrateCallsBefore)

      // 无 categoryId 的 members apply 广播：触发当前分类重载
      broadcastHandler!({ changeType: 'members' })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.categoryMembersHydrate.mock.calls.length).toBe(hydrateCallsBefore + 1)
      expect(lastCallCategoryId(api.categoryMembersHydrate.mock.calls)).toBe(PARENT_ID)

      // 当前分类 delete：正确退出并按返回语义回到其直接父（父分类详情）
      broadcastHandler!({ changeType: 'delete', categoryId: PARENT_ID })
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('category-detail')
      expect(router.currentRoute.value.params.categoryId).toBe(GRAND_ID)
      expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
    w.unmount()
  })
})
