/**
 * Phase 12 定点修复回归：GenericResourceView 深链消费必须在真实 Router 下工作。
 *
 * 与 folder-inline-expand.spec 的无 Router 冒烟测试互补：
 * 该文件安装真实 vue-router（memory history），证明 Router 安全边界修复
 * 没有以"禁用深链功能"的方式实现 —— 深链打开详情、记录一次 view、清理 query 均真实发生。
 *
 * 抗 flaky 修复（Phase 13 修复轮）：
 * - 组件冷加载移出单测计时：此前在 mountWithRouter 内 `await import(...)`，
 *   首个 it 要为 GenericResourceView 的转译/冷加载买单，全量运行时经常触发超时。
 *   现改为模块级静态 import（vi.mock 工厂由 vitest 提升到所有 import 之前，mock 仍生效），
 *   冷加载发生在文件收集阶段，不计入任何 it 的超时预算。
 * - 移除全部固定 sleep（setTimeout 20ms/10ms/0ms），改为等待显式状态：
 *   vi.waitFor 等待 Vue 组件状态 / Router query / mock 调用等确定性信号，
 *   配合 flushPromises 清空微任务队列。不提高全局 testTimeout。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'

const _favI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

// ---- 与 folder-inline-expand.spec 相同的页面配置 mock ----
const GAMES_PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [
    { id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const },
  ],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加游戏' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => (id === 'games' ? GAMES_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加游戏' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import notify from '../utils/NotificationService.ts'
// 模块级静态加载：冷加载移出 it 计时（vi.mock 已被提升，上方 mock 依然生效）
import GenericResourceView from '../components/GenericResourceView.vue'

const MEDIACARD_STUB = {
  template: '<div class="media-card-stub" @click.stop="$emit(\'click\', item)" />',
  props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected'],
  emits: ['click', 'contextmenu', 'action', 'toggle-select'],
}
const FUNGRID_STUB = { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode', 'scale', 'baseWidth', 'minScaledWidth', 'maxScaledWidth', 'gap', 'padding', 'singleColumnOnMobile', 'customStyle'] }

const STUBS = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  FunGrid: FUNGRID_STUB,
  MediaCard: MEDIACARD_STUB,
  ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />', props: ['folder', 'childCount', 'scale', 'isExpanded'], emits: ['click', 'contextmenu'] },
  FolderChildrenGrid: { template: '<div class="fcg-stub" />', props: ['children', 'loading', 'error', 'warning', 'folderId', 'scale', 'isElectronEnvironment', 'isMultiSelectMode', 'fileExists', 'isRunning', 'isSelected'], emits: ['show-detail', 'resource-action', 'context-menu', 'toggle-select', 'import-resources', 'retry'] },
  DetailPanel: { template: '<div class="detail-panel-stub" />', props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'], emits: ['close', 'action'] },
  'fun-pagination': { template: '<div />', props: ['currentPage', 'totalPages', 'pageSize', 'totalItems', 'itemType'] },
  'fun-empty-state': { template: '<div />', props: ['icon', 'title', 'description', 'showButton', 'buttonText'] },
  'fun-context-menu': { template: '<div />', props: ['visible', 'position', 'menuItems'], emits: ['item-click'] },
  GameToolbar: { template: '<div />', props: ['searchQuery', 'sortBy', 'items', 'addButtonText', 'addFolderButtonText', 'importBookmarkButtonText', 'searchPlaceholder', 'sortOptions', 'pageType', 'scale', 'showLayoutControl', 'isMultiSelectMode'], emits: ['add-item', 'add-folder', 'import-bookmark', 'button-click', 'search', 'update:searchQuery', 'update:sortBy', 'sort-changed', 'update:scale', 'toggle-multi-select'] },
  ResourcesEditDialog: { template: '<div />', props: ['visible', 'mode', 'resourceClass', 'resourceData', 'isElectronEnvironment', 'availableTags', 'availableTagsByField'], emits: ['close', 'confirm', 'randomize-thumbnail'] },
  ResourceFolderEditDialog: { template: '<div />', props: ['visible', 'mode', 'resourceClass', 'folderData', 'isElectronEnvironment', 'availableTags', 'availableTagsByField'], emits: ['close', 'confirm'] },
  FolderPickerDialog: { template: '<div />', props: ['visible', 'folders', 'title'], emits: ['close', 'select', 'create-new'] },
  BatchImportDialog: { template: '<div />', props: ['visible', 'candidates', 'rootPath', 'loading', 'showSummary', 'summary', 'targetFolderContext'], emits: ['close', 'confirm'] },
  BookmarkImportDialog: { template: '<div />', props: ['visible'], emits: ['close', 'confirm'] },
  BatchAddTagDialog: { template: '<div />', props: ['visible'], emits: ['close', 'confirm'] },
  BatchDeleteTagDialog: { template: '<div />', props: ['visible'], emits: ['close', 'confirm'] },
  BatchDeleteConfirmDialog: { template: '<div />', props: ['visible', 'count'], emits: ['close', 'confirm'] },
  PathUpdateDialog: { template: '<div />', props: ['visible'], emits: ['confirm', 'cancel'] },
  ScraperUpdateDialog: { template: '<div />', props: ['visible', 'matches', 'currentItem'], emits: ['confirm', 'cancel'] },
  AlbumPagesGrid: { template: '<div />', props: ['pages', 'currentPage', 'pageSize', 'totalPages', 'resolveImage', 'handleImageError'] },
  ComicViewer: { template: '<div />', props: ['visible', 'album', 'pages', 'initialPageIndex'], emits: ['close', 'page-change'] },
  PdfReader: { template: '<div />', props: ['filePath', 'initialPage'], emits: ['page-changed'] },
  TextReader: { template: '<div />', props: ['filePath', 'initialPage'], emits: ['page-changed', 'progress-changed'] },
  EbookReader: { template: '<div />', props: ['filePath'], emits: ['close', 'navigation-updated', 'rendition-ready'] },
  ContentView: { template: '<div />', props: ['ifShowContent', 'navigation', 'bookAvailable'], emits: ['jumpTo'] },
  FolderVideosGrid: { template: '<div />', props: ['videos', 'getThumbnailUrl', 'handleThumbnailError'], emits: ['playVideo', 'generateThumbnail'] },
}

function gameRow(id: string) {
  return {
    id,
    name: `游戏-${id}`,
    description: '',
    tags: [],
    resourcePath: `D:\\g\\${id}.exe`,
    resourceType: 'game',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
  }
}

/** 统计 activityAdd 中 action === 'view' 的调用次数 */
function viewCallCount(activityAdd: ReturnType<typeof vi.fn>) {
  return activityAdd.mock.calls.filter((c: any[]) => c[0]?.action === 'view').length
}

async function mountWithRouter(query: Record<string, string> | null) {
  const activityAdd = vi.fn(async () => ({ ok: true, data: { id: 'a1' } }))
  const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: [gameRow('g1'), gameRow('g2')] }))
  ;(window as any).electronAPI = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData,
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd,
  }

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
    ],
  })
  await router.push(query ? { name: 'games', query } : { name: 'games' })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: { plugins: [pinia, router, _favI18n], stubs: STUBS },
  })
  // 确定性信号：挂载后的页面数据加载已发起，再清空微任务队列（无固定 sleep）
  await vi.waitFor(() => {
    expect(sqliteGetPageData).toHaveBeenCalled()
  })
  await flushPromises()
  return { w, router, activityAdd, sqliteGetPageData }
}

describe('GenericResourceView 深链消费（真实 Router）', () => {
  afterEach(() => {
    delete (window as any).electronAPI
    vi.mocked(notify.toast).mockClear()
  })

  it('携带 ResourceReference query → 打开对应资源详情、恰记一次 view、清理 query', async () => {
    const { w, router, activityAdd } = await mountWithRouter({
      resourceId: 'g1',
      resourceType: 'game',
      pageId: 'games',
    })
    const vm = w.vm as any
    // 等待显式组件状态：详情已打开
    await vi.waitFor(() => {
      expect(vm.showDetailDialog).toBe(true)
    })
    const selId = vm.selectedItem?.id?.value ?? vm.selectedItem?.id
    expect(String(selId)).toBe('g1')
    // 活动记录恰一次 view：先等首个 view 出现，再清空队列后确认没有第二次
    await vi.waitFor(() => {
      expect(viewCallCount(activityAdd)).toBeGreaterThan(0)
    })
    await flushPromises()
    expect(viewCallCount(activityAdd)).toBe(1)
    // query 已被 removeReferenceFields + replace 清理（等待真实 Router 状态）
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query.resourceId).toBeUndefined()
    })
    expect(router.currentRoute.value.query.resourceType).toBeUndefined()
    expect(router.currentRoute.value.query.pageId).toBeUndefined()
    w.unmount()
  })

  it('无深链 query → 不打开详情、不误报', async () => {
    const { w } = await mountWithRouter(null)
    // mountWithRouter 已等到数据加载 + flushPromises；再清一轮微任务后断言否定态
    await flushPromises()
    expect((w.vm as any).showDetailDialog).toBe(false)
    expect(notify.toast).not.toHaveBeenCalled()
    w.unmount()
  })

  it('深链指向不存在的资源 → 不打开详情、提示 resourceNotFound、query 仍被清理', async () => {
    const { w, router } = await mountWithRouter({
      resourceId: 'ghost',
      resourceType: 'game',
      pageId: 'games',
    })
    // 等待显式信号：错误提示已发出
    await vi.waitFor(() => {
      expect(notify.toast).toHaveBeenCalled()
    })
    expect((w.vm as any).showDetailDialog).toBe(false)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query.resourceId).toBeUndefined()
    })
    w.unmount()
  })

  it('挂载后路由 query 变化（同页二次深链）→ watcher 消费并打开新详情', async () => {
    const { w, router, activityAdd } = await mountWithRouter(null)
    const vm = w.vm as any
    await flushPromises()
    expect(vm.showDetailDialog).toBe(false)
    await router.replace({ name: 'games', query: { resourceId: 'g2', resourceType: 'game', pageId: 'games' } })
    // 等待显式组件状态：watcher 已消费二次深链
    await vi.waitFor(() => {
      expect(vm.showDetailDialog).toBe(true)
    })
    const selId = vm.selectedItem?.id?.value ?? vm.selectedItem?.id
    expect(String(selId)).toBe('g2')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query.resourceId).toBeUndefined()
    })
    await flushPromises()
    expect(viewCallCount(activityAdd)).toBe(1)
    w.unmount()
  })
})
