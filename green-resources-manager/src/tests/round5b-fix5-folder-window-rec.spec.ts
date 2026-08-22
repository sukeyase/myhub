/**
 * Round 5B-Fix 5 — 文件夹窗口推荐隔离 + GRV 日志清理契约。
 *
 * 真实 mount GenericResourceView：
 *  - 文件夹窗口打开某个资源详情后，RecommendationSection 仍不存在（!isFolderWindow 守卫）；
 *  - 普通资源页打开同一资源详情后可以渲染 RecommendationSection；
 *  - 测试实际设置 selectedItem / showDetailDialog（非初始空状态）；
 *  - 目标 mount 测试中 Vue warning 视为失败；
 *  - 静态契约：GenericResourceView.vue 不再出现 console.log / console.debug。
 * 数据层 / SaveManager / IPC / 网络全部 mock；不访问真实 SaveData / database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import i18n, { setLanguage } from '../locales'

const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(cb)
        return vi.fn(() => { handlers.delete(cb) })
      },
    ),
    __resetForTest: vi.fn(),
  }
  return { manager, handlers }
})

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    initialize: vi.fn(async () => undefined),
    loadSettings: vi.fn(async () => ({})),
    saveSettings: vi.fn(async () => true),
    saveThumbnail: vi.fn(async () => '/mock/saved.jpg'),
    deleteThumbnail: vi.fn(async () => true),
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
    loadCollections: vi.fn(async () => []),
    saveCollections: vi.fn(async () => undefined),
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../utils/AlertService.ts', () => ({
  default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))
vi.mock('../utils/ConfirmService.ts', () => ({
  default: { confirm: vi.fn(async () => false) },
}))
vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))
vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn().mockResolvedValue(undefined),
    getPages: vi.fn().mockResolvedValue([
      { id: 'games', isHidden: false },
      { id: 'videos', isHidden: false },
      { id: 'novels', isHidden: false },
      { id: 'hidden-page', isHidden: true },
    ]),
  },
}))

const VIDEOS_PAGE_CONFIG = {
  id: 'videos', name: '视频', icon: '', settingsKey: 'videos', defaultPageSize: 24,
  resourceTypes: ['Video'], type: 'Video',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
  emptyStateConfig: {
    emptyIcon: '', emptyTitle: '还没有内容', emptyDescription: '点击添加按钮开始',
    emptyButtonText: '', emptyButtonAction: null,
    noResultsIcon: 'search', noResultsTitle: '没有找到匹配的内容', noResultsDescription: '尝试使用不同的搜索词',
  },
  filterConfig: [],
  dialogConfig: { addTitle: '添加视频', editTitle: '编辑视频', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加视频' },
}

vi.mock('../configs/pages/PageConfigLoader.ts', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => (id === 'videos' ? VIDEOS_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加视频' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/CoverManager.ts', () => ({
  default: {
    getCoverUrl: vi.fn(async () => ''),
    resolveCover: vi.fn(async () => ''),
  },
}))

import GenericResourceView from '../components/GenericResourceView.vue'

const STUBS: Record<string, any> = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode', 'scale', 'baseWidth', 'minScaledWidth', 'maxScaledWidth', 'gap', 'padding', 'singleColumnOnMobile', 'customStyle'] },
  MediaCard: { template: '<div class="media-card-stub" />', props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected', 'tagsClickable'], emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click'] },
  MediaGroupCard: { template: '<div class="mg-card-stub" />', props: ['group'], emits: ['click', 'contextmenu'] },
  MediaGroupDetailPanel: { template: '<div class="mg-detail-stub" />', props: ['visible', 'group'], emits: ['close', 'change-main', 'add-member', 'remove-member', 'dissolve'] },
  ExpandableResourceFolderCard: { template: '<div />', props: ['folder', 'childCount', 'scale', 'isExpanded'] },
  FolderChildrenGrid: { template: '<div />' },
  FolderTreeChildren: { template: '<div />', props: ['pageId', 'parentFolderId', 'expandedIds', 'nodeStates', 'childrenCache'] },
  // Round 5B-Fix 5：DetailPanel stub 渲染 #extra slot（详情推荐在里面），RecommendationSection 用可识别 stub
  DetailPanel: { template: '<div class="detail-panel-stub"><slot /><slot name="extra" /></div>', props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'] },
  RecommendationSection: { template: '<div class="recommendation-stub" />', props: ['hits', 'loading', 'disabled', 'error', 'errorCode', 'limit', 'feedbackEnabled'] },
  ResourcesEditDialog: { template: '<div />', props: ['visible', 'mode', 'resourceClass', 'resourceData', 'isElectronEnvironment', 'availableTags', 'availableTagsByField', 'enableEngineAutoDetect', 'enableScreenshotCover', 'enableRandomizeThumbnail', 'addTitle', 'editTitle', 'addButtonText', 'editButtonText'] },
  ResourceFolderEditDialog: { template: '<div />', props: ['visible', 'mode', 'resourceClass', 'folderData', 'isElectronEnvironment', 'availableTags', 'availableTagsByField', 'parentFolderId', 'trackPendingOp', 'clearPendingOp'] },
  BatchImportDialog: { template: '<div />', props: ['visible', 'candidates', 'rootPath', 'loading', 'showSummary', 'summary', 'targetFolderContext', 'mgPageId'] },
  BookmarkImportDialog: { template: '<div />', props: ['visible'] },
  BatchAddTagDialog: { template: '<div />', props: ['visible'] },
  BatchDeleteTagDialog: { template: '<div />', props: ['visible'] },
  BatchDeleteConfirmDialog: { template: '<div />', props: ['visible', 'count'] },
  PathUpdateDialog: { template: '<div />', props: ['visible'] },
  ScraperUpdateDialog: { template: '<div />', props: ['visible', 'matches', 'currentItem'] },
  AlbumPagesGrid: { template: '<div />', props: ['pages', 'currentPage', 'pageSize', 'totalPages', 'resolveImage', 'handleImageError'] },
  ComicViewer: { template: '<div />', props: ['visible', 'album', 'pages', 'initialPageIndex'] },
  PdfReader: { template: '<div />', props: ['filePath', 'initialPage'] },
  TextReader: { template: '<div />', props: ['filePath', 'initialPage'] },
  EbookReader: { template: '<div />', props: ['filePath'] },
  ContentView: { template: '<div />', props: ['ifShowContent', 'navigation', 'bookAvailable'] },
  FolderVideosGrid: { template: '<div />', props: ['videos', 'getThumbnailUrl', 'handleThumbnailError'] },
  FolderPickerDialog: { template: '<div />', props: ['visible', 'pageId', 'showRootOption', 'disabledFolderIds', 'title', 'descendantScanning', 'descendantError'] },
  FolderDeleteConfirmDialog: { template: '<div />', props: ['visible', 'folderId', 'isLeaf', 'preview', 'loadingPreview', 'errorMsg', 'confirming'] },
  FolderBreadcrumb: { template: '<div />' },
  ResourceFolderCard: { template: '<div />', props: ['folder'] },
  CategoryPickerDialog: { template: '<div />', props: ['visible', 'mode', 'members', 'skippedCount'] },
  GroupMergeConfirmDialog: { template: '<div />', props: ['visible', 'sourceGroups', 'targetGroup', 'submitting', 'hasMore'] },
  GroupSplitDialog: { template: '<div />', props: ['visible', 'group', 'submitting'] },
  GroupPickerDialog: { template: '<div />', props: ['visible', 'title', 'groups', 'hasMore', 'loading', 'error'] },
  CandidateGroupPanel: { template: '<div />', props: ['groups', 'selectedMap', 'overriddenRoles'] },
  AppStateBlock: { template: '<div class="stub-state-block"><slot /></div>' },
  AdaptiveWorkspaceShell: { template: '<div class="ws-shell"><slot name="left" /><slot name="right" /></div>', props: ['rightOpen'] },
  LibraryPageFrame: { template: '<div class="library-frame"><slot /></div>' },
}

function videoRow(id: string, overrides: Record<string, any> = {}) {
  return {
    id,
    name: `视频-${id}`,
    resourceType: 'video',
    filePath: `D:\\v\\${id}.mp4`,
    description: '',
    isFavorite: false,
    tags: [],
    ...overrides,
  }
}

function grvApi(overrides: Record<string, any> = {}) {
  return {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupCreate: vi.fn(async () => ({ ok: true, data: { groupId: 'mg_new' } })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupAddMember: vi.fn(async () => ({ ok: true, data: { memberId: 'mgm_new' } })),
    mediaGroupDissolve: vi.fn(async () => ({ ok: true })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupMerge: vi.fn(async () => ({ ok: true })),
    mediaGroupSplit: vi.fn(async () => ({ ok: true, data: { newGroupId: 'mg_split' } })),
    onMediaGroupsChanged: vi.fn(() => vi.fn()),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    ...overrides,
  }
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
}

let wrappers: VueWrapper[] = []
function track<T extends VueWrapper>(w: T): T { wrappers.push(w); return w }

beforeEach(() => {
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => ({ themeId: 'a' }))
  fake.manager.onAppearanceChanged.mockReset()
  setLanguage('zh-CN')
  wrappers = []
  document.body.innerHTML = ''
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(async () => {
  await flushPromises()
  for (const w of wrappers) { try { w.unmount() } catch { /* 已卸载 */ } }
  wrappers = []
  vi.unstubAllGlobals()
  delete (window as any).electronAPI
  document.body.innerHTML = ''
})

async function mountGrv(props: Record<string, any>, api: Record<string, any>) {
  ;(window as any).electronAPI = api
  const router = makeRouter()
  await router.push({ name: 'videos' })
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = track(
    mount(GenericResourceView, {
      props: { resourceType: 'Video', ...props },
      global: { plugins: [pinia, router, i18n as any], stubs: STUBS },
      attachTo: document.body,
    }),
  )
  await vi.waitFor(() => {
    if (props.folderWindowScope) expect(api.folderChildren).toHaveBeenCalled()
    else expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 3000 })
  await flushPromises()
  return { w, api }
}

describe('Round 5B-Fix 5 — 文件夹窗口详情推荐隔离（真实 mount）', () => {
  it('文件夹窗口打开某个资源详情后，RecommendationSection 仍不存在（无 Vue warning）', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = grvApi({
        folderChildren: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })),
      })
      const { w } = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'videos' } }, api)
      // 实际设置 selectedItem / showDetailDialog（非初始空状态）
      const items = (w.vm as any).filteredItems || []
      const vm = w.vm as any
      vm.selectedItem = items[0]
      vm.showDetailDialog = true
      await w.vm.$nextTick()
      await flushPromises()
      // 文件夹窗口：详情面板打开且存在选中项，但推荐仍不渲染
      expect(vm.showDetailDialog).toBe(true)
      expect(vm.selectedItem).toBeTruthy()
      expect(w.find('.recommendation-stub').exists()).toBe(false)
      // Vue warning（isFolderWindow 模板访问等）视为失败
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/was accessed during render/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
      w.unmount()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('普通资源页打开同一资源详情后可以渲染 RecommendationSection（无 Vue warning）', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = grvApi({
        sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })),
      })
      const { w } = await mountGrv({}, api)
      const vm = w.vm as any
      const items = vm.filteredItems || []
      vm.selectedItem = items[0]
      vm.showDetailDialog = true
      await w.vm.$nextTick()
      await flushPromises()
      expect(vm.showDetailDialog).toBe(true)
      expect(vm.selectedItem).toBeTruthy()
      expect(w.find('.recommendation-stub').exists()).toBe(true)
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/was accessed during render/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
      w.unmount()
    } finally {
      warnSpy.mockRestore()
    }
  })
})

describe('Round 5B-Fix 5 — GenericResourceView 日志清理静态契约', () => {
  it('GenericResourceView.vue 不再出现 console.log / console.debug', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/GenericResourceView.vue'), 'utf8')
    expect(src).not.toMatch(/console\.(log|debug)\s*\(/)
  })

  it('文件夹窗口三个推荐入口全部带 !isFolderWindow 守卫', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/GenericResourceView.vue'), 'utf8')
    const guards = src.match(/v-if="!isFolderWindow/g) || []
    // 嵌套推荐 + 顶层推荐 + 详情推荐
    expect(guards.length).toBe(3)
  })
})
