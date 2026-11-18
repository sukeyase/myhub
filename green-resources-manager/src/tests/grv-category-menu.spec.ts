/**
 * Phase 14 — T-V8: GenericResourceView 分类菜单接入（真实 GRV 浅层挂载，
 * 沿用 favorites-deep-link-router.spec 的静态 import + mock 边界模式）
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, toRaw } from 'vue'
import { setLanguage } from '../locales'

const _grvI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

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

let lastResourceMenuItems: Array<{ key: string }> = []

const BASE_VIEW_STUB = defineComponent({
  name: 'BaseView',
  props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'],
  emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'],
  setup(_props, { expose, slots }) {
    const showContextMenuHandler = (_event: MouseEvent, _item: unknown, menuItems?: Array<{ key: string }>) => {
      lastResourceMenuItems = menuItems ?? []
    }
    expose({ showContextMenuHandler })
    return () => h('div', { class: 'base-view-stub' }, slots.default?.())
  },
})

const MEDIACARD_STUB = {
  template: '<div class="media-card-stub" @click.stop="$emit(\'click\', item)" @contextmenu="$emit(\'contextmenu\', $event)" />',
  props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected'],
  emits: ['click', 'contextmenu', 'action', 'toggle-select'],
}
const FUNGRID_STUB = { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode', 'scale', 'baseWidth', 'minScaledWidth', 'maxScaledWidth', 'gap', 'padding', 'singleColumnOnMobile', 'customStyle'] }

const STUBS = {
  BaseView: BASE_VIEW_STUB,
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
  ResourceFolderEditDialog: { name: 'ResourceFolderEditDialog', template: '<div class="rfed-stub" />', props: ['visible', 'mode', 'resourceClass', 'folderData', 'isElectronEnvironment', 'availableTags', 'availableTagsByField', 'parentFolderId', 'parentFolderName', 'trackPendingOp', 'clearPendingOp'], emits: ['close', 'confirm'] },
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


// Phase 14: 分类选择器 stub（保持 GRV 挂载轻量；对话框行为由 category-picker-dialog.spec 覆盖）
const CATEGORY_PICKER_STUB = {
  template: '<div class="category-picker-stub" />',
  props: ['visible', 'mode', 'members', 'skippedCount'],
  emits: ['close', 'applied'],
}

function gameRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `游戏-${id}`,
    description: '',
    tags: ['RPG'],
    resourcePath: `D:\\g\\${id}.exe`,
    resourceType: 'game',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    ...extra,
  }
}

async function mountGrv() {
  const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: [
    gameRow('g1'), gameRow('g2'),
  ] }))
  ;(window as any).electronAPI = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData,
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
  }
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'games' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: { plugins: [pinia, router, _grvI18n], stubs: { ...STUBS, CategoryPickerDialog: CATEGORY_PICKER_STUB } },
  })
  await vi.waitFor(() => {
    expect(sqliteGetPageData).toHaveBeenCalled()
  })
  await flushPromises()
  return { w, router }
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.mocked(notify.toast).mockClear()
})

describe('GRV 分类菜单接入 (T-V8)', () => {
  it('单资源公开右键投影 manageCategories；多选含批量加入/移出两项', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    const item = vm.items.find((candidate: any) => (candidate.id?.value ?? candidate.id) === 'g1')
    const mediaCard = w.findAllComponents(MEDIACARD_STUB).find((candidate) =>
      toRaw(candidate.props('item')) === toRaw(item),
    )
    expect(mediaCard).toBeTruthy()
    lastResourceMenuItems = []
    await mediaCard!.trigger('contextmenu', { button: 2, clientX: 120, clientY: 160 })
    await flushPromises()
    const normalKeys = lastResourceMenuItems.map((entry) => entry.key)
    expect(normalKeys).toContain('manageCategories')
    vm.isMultiSelectMode = true
    await w.vm.$nextTick()
    const batchKeys = vm.contextMenuItems.map((i: any) => i.key)
    expect(batchKeys).toContain('batchAddCategory')
    expect(batchKeys).toContain('batchRemoveCategory')
    expect(batchKeys).toContain('batchDelete') // 既有项不受影响
    w.unmount()
  })

  it('单资源 manageCategories → Picker 单资源模式携带正确引用', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    const item = vm.items.find((i: any) => (i.id?.value ?? i.id) === 'g1')
    vm.openCategoryPickerForResource(item)
    await w.vm.$nextTick()
    expect(vm.categoryPickerVisible).toBe(true)
    expect(vm.categoryPickerMode).toBe('single')
    expect(vm.categoryPickerMembers).toEqual([{ resourceType: 'game', resourceId: 'g1' }])
    w.unmount()
  })

  it('多选批量：按 id 反查构造 members；无效 id 项剔除并计入 skipped', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    vm.isMultiSelectMode = true
    vm.selectedItems.add('g1')
    vm.selectedItems.add('g2')
    vm.selectedItems.add('missing-id') // 反查不到 → 剔除计数
    vm.openBatchCategoryPicker('batchAdd')
    await w.vm.$nextTick()
    expect(vm.categoryPickerVisible).toBe(true)
    expect(vm.categoryPickerMode).toBe('batchAdd')
    const ids = vm.categoryPickerMembers.map((m: any) => m.resourceId).sort()
    expect(ids).toEqual(['g1', 'g2'])
    expect(vm.categoryPickerSkipped).toBe(1)
    w.unmount()
  })

  it('多选为空 → 不打开 Picker，toast 提示', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    vm.openBatchCategoryPicker('batchRemove')
    await w.vm.$nextTick()
    expect(vm.categoryPickerVisible).toBe(false)
    expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    w.unmount()
  })

  it('handleTagClick → Tag 路由契约（search + tags）', async () => {
    const { w, router } = await mountGrv()
    const vm = w.vm as any
    vm.handleTagClick('中文标签')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('search')
    expect(router.currentRoute.value.query.tags).toBe('中文标签')
    w.unmount()
  })

  // Phase 15 Round A4 SOP-23: folderTree bridge
  it('SOP-23: folderTree trackPendingOp/clearPendingOp passed to ResourceFolderEditDialog via real GRV mount', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    // GenericResourceView exposes folderTree in its setup return
    const folderTree = vm.folderTree
    expect(folderTree).toBeDefined()
    expect(typeof folderTree.trackPendingOp).toBe('function')
    expect(typeof folderTree.clearPendingOp).toBe('function')

    const trackSpy = vi.spyOn(folderTree, 'trackPendingOp')
    const clearSpy = vi.spyOn(folderTree, 'clearPendingOp')

    // Find the ResourceFolderEditDialog stub
    const rfed = w.findComponent({ name: 'ResourceFolderEditDialog' })
    expect(rfed.exists()).toBe(true)

    const trackProp = rfed.props('trackPendingOp') as Function
    const clearProp = rfed.props('clearPendingOp') as Function
    expect(typeof trackProp).toBe('function')
    expect(typeof clearProp).toBe('function')

    const testId = 'grv-bridge-test-id'
    trackProp(testId)
    clearProp(testId)

    expect(trackSpy).toHaveBeenCalledTimes(1)
    expect(trackSpy).toHaveBeenCalledWith(testId)
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(clearSpy).toHaveBeenCalledWith(testId)

    trackSpy.mockRestore()
    clearSpy.mockRestore()
    w.unmount()
  })
})
