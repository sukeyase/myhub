/**
 * Round 5B — 真实组件行为覆盖（整改三）
 *
 * 在保留 round5b-page-semantics 源码契约的同时，用真实组件 / 尽量浅的受控挂载
 * 验证各页面空状态语义插画与动态资源页 emptyStateKind 判定：
 * - FavoritesView：无收藏 → favorites 语义；有收藏但筛选无结果 → filter 语义。
 * - CategoryCenterView：无自定义分类 → folder 语义。
 * - CategoryResourceView：分类为空 → folder 语义。
 * - DatabaseView：数据为空 → library 语义；加载错误 → error 语义并保留真实错误文本。
 * - RecentView：无最近记录 → library 语义。
 * - HomeView：最近浏览为空 → library 语义。
 * - GenericResourceView/BaseView：普通页空库 → library；文件夹窗口空 → folder；
 *   文字搜索无结果 → search；仅筛选无结果 → filter；有可见资源/子文件夹 → 不显示空状态。
 *
 * 全部数据层 / SaveManager / IPC / 网络 mock；不访问真实 SaveData / database.db；
 * 不为了数量重复断言（BaseView 渲染侧已由 round5b-page-semantics「8-12」覆盖，此处只补
 * 页面真实挂载与 GRV emptyStateKind 映射）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import i18n, { setLanguage } from '../locales'
import { resolveThemeEmptyState } from '../utils/themeRuntime'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

// ===========================================================================
// 可控 appearanceManager（唯一主题权威来源，保证解析到 'a' 包）
// ===========================================================================
const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(cb)
        const un = vi.fn(() => {
          handlers.delete(cb)
        })
        unsubscribes.push(un)
        return un
      },
    ),
    __resetForTest: vi.fn(),
  }
  const emit = (detail: Record<string, unknown>): void => {
    for (const cb of [...handlers]) cb(detail)
  }
  return { manager, handlers, unsubscribes, emit, state: { theme: 'a' } }
})

vi.mock('../composables/useAppearance', async (importOriginal) => ({
  ...await importOriginal<typeof import('../composables/useAppearance')>(),
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

// 隔离持久化 / 提示 / 弹窗 / 引擎检测，防止真实 SaveData / IPC / 网络访问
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

// FavoritesView / GenericResourceView 依赖的页面配置源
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

import FavoritesView from '../pages/FavoritesView.vue'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import DatabaseView from '../pages/DatabaseView.vue'
import RecentView from '../pages/RecentView.vue'
import HomeView from '../pages/HomeView.vue'
import GenericResourceView from '../components/MyhubResourceView.vue'

let wrappers: VueWrapper[] = []

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

function resetAppearanceMock(): void {
  fake.handlers.clear()
  fake.unsubscribes.length = 0
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => ({ themeId: fake.state.theme }))
  fake.manager.onAppearanceChanged.mockReset()
  fake.manager.onAppearanceChanged.mockImplementation(
    (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
      fake.handlers.add(cb)
      const un = vi.fn(() => {
        fake.handlers.delete(cb)
      })
      fake.unsubscribes.push(un)
      return un
    },
  )
}

/** 断言空状态插画 img 命中指定语义（'a' 包冻结映射 + 受信资产索引）。 */
function expectSemanticImg(w: VueWrapper, semantic: string): string {
  const img = w.find('img.app-state-block__illustration')
  expect(img.exists()).toBe(true)
  const src = img.attributes('src')!
  expect(src).toBe(resolveThemeEmptyState('a', semantic))
  expect(hasThemeAsset(src)).toBe(true)
  return src
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/recent', name: 'recent', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
}

beforeEach(() => {
  fake.state.theme = 'a'
  resetAppearanceMock()
  __resetThemeAssetsForTest()
  setLanguage('zh-CN')
  wrappers = []
  document.body.innerHTML = ''
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(async () => {
  await flushPromises()
  for (const w of wrappers) {
    try {
      w.unmount()
    } catch {
      /* 已卸载 */
    }
  }
  wrappers = []
  __resetThemeAssetsForTest()
  vi.unstubAllGlobals()
  delete (window as any).electronAPI
  document.body.innerHTML = ''
})

// ===========================================================================
// 1. FavoritesView
// ===========================================================================
describe('Round 5B 行为 — FavoritesView 空状态语义', () => {
  function favRow(table: 'games' | 'novel', id: string) {
    return {
      id,
      resourceType: table,
      pageId: table === 'games' ? 'games' : 'novels',
      jsonData: {
        id, resourceType: table === 'games' ? 'game' : 'novel', name: `资源-${id}`,
        description: '', tags: [], resourcePath: `D:\\r\\${id}`, addedDate: '2026-01-01T00:00:00.000Z',
        isFavorite: true,
      },
    }
  }
  function okList(rows: any[]) {
    return {
      ok: true,
      data: { items: rows, total: rows.length, truncated: false, skippedOrphans: 0, skippedPageIds: [], skippedInvalidRows: 0 },
    }
  }

  async function mountFavorites(listResult: any): Promise<VueWrapper> {
    const router = makeRouter()
    await router.push({ name: 'home' })
    ;(window as any).electronAPI = {
      favoritesList: vi.fn(async () => listResult),
      favoriteSet: vi.fn(async () => ({ ok: true })),
      onResourceFavoriteChanged: vi.fn(() => () => {}),
    }
    return track(
      mount(FavoritesView as any, {
        global: {
          plugins: [i18n as any, router],
          stubs: {
            MediaCard: { template: '<div class="media-card-stub" />' },
            AppPageHeader: { template: '<div><slot name="actions" /></div>' },
            AppChip: { template: '<button type="button"><slot /></button>' },
          },
        },
      }),
    )
  }

  it('无任何收藏 → favorites 语义插画', async () => {
    const w = await mountFavorites(okList([]))
    await flushPromises()
    expectSemanticImg(w, 'favorites')
    expect(w.text()).toContain(i18n.global.t('common.favorites.empty'))
    w.unmount()
  })

  it('有收藏但筛选无结果 → filter 语义插画', async () => {
    const w = await mountFavorites(okList([favRow('games', 'g1'), favRow('novel', 'n1')]))
    await flushPromises()
    expect(w.find('img.app-state-block__illustration').exists()).toBe(false) // 有数据无空状态
    ;(w.vm as any).nameQuery = '不存在的关键词xyz'
    await w.vm.$nextTick()
    expectSemanticImg(w, 'filter')
    expect(w.text()).toContain(i18n.global.t('common.favorites.filteredEmpty'))
    w.unmount()
  })
})

// ===========================================================================
// 2. CategoryCenterView
// ===========================================================================
describe('Round 5B 行为 — CategoryCenterView 空分类 folder 语义', () => {
  async function mountCategoryCenter(): Promise<VueWrapper> {
    const router = makeRouter()
    await router.push({ name: 'category-center' })
    ;(window as any).electronAPI = {
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
      categoryGet: vi.fn(async () => ({ ok: true, data: { category: null } })),
      categoryUpdate: vi.fn(async () => ({ ok: true, data: { category: null } })),
      categoryReorder: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
      categoryResetSystem: vi.fn(async () => ({ ok: true, data: { category: null } })),
      categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })),
      onCategoriesChanged: vi.fn(() => () => {}),
    }
    return track(
      mount(CategoryCenterView as any, {
        global: {
          plugins: [router],
          stubs: {
            AppPageHeader: { template: '<div><slot name="actions" /></div>' },
            AppIcon: { template: '<span />' },
            AppStateBlock: false,
            CategoryEditDialog: { template: '<div />' },
            CategoryDeleteConfirmDialog: { template: '<div />' },
          },
        },
        attachTo: document.body,
      }),
    )
  }

  it('无自定义分类 → folder 语义插画', async () => {
    const w = await mountCategoryCenter()
    await flushPromises()
    expectSemanticImg(w, 'folder')
    // Round 23C 批 2：空分类列表（系统 + 自定义均为空）进入 emptyAll 主状态（稳定 folder 空语义 + 新建入口）。
    expect(w.text()).toContain(i18n.global.t('categories.center.emptyAll'))
    w.unmount()
  })
})

// ===========================================================================
// 3. CategoryResourceView
// ===========================================================================
describe('Round 5B 行为 — CategoryResourceView 空分类 folder 语义', () => {
  const CUSTOM_ID = 'custom-1234567890-deadbeef'

  async function mountCategoryResource(): Promise<VueWrapper> {
    const router = makeRouter()
    await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
    ;(window as any).electronAPI = {
      categoryGet: vi.fn(async () => ({
        ok: true,
        data: { category: { id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '', color: '', description: '', allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 1, createdAt: 't', updatedAt: 't' } },
      })),
      categoryMembersHydrate: vi.fn(async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } })),
      categoryMembersApply: vi.fn(async () => ({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } })),
      onCategoriesChanged: vi.fn(() => () => {}),
    }
    return track(
      mount(CategoryResourceView as any, {
        props: { categoryId: CUSTOM_ID },
        global: {
          plugins: [router],
          stubs: {
            AppPageHeader: { template: '<div><slot name="actions" /></div>' },
            AppIcon: { template: '<span />' },
            AppStateBlock: false,
            MediaCard: { template: '<div class="media-card-stub" />' },
          },
        },
        attachTo: document.body,
      }),
    )
  }

  it('分类为空 → folder 语义插画', async () => {
    const w = await mountCategoryResource()
    await flushPromises()
    expectSemanticImg(w, 'folder')
    expect(w.text()).toContain(i18n.global.t('categories.detail.empty'))
    w.unmount()
  })
})

// ===========================================================================
// 4. DatabaseView
// ===========================================================================
describe('Round 5B 行为 — DatabaseView 空库 library / 错误 error 语义', () => {
  async function mountDatabase(allTablesResult: any): Promise<VueWrapper> {
    ;(window as any).electronAPI = {
      sqliteGetAllTablesData: vi.fn(async () => allTablesResult),
    }
    return track(
      mount(DatabaseView as any, {
        global: {
          plugins: [i18n as any],
          stubs: {
            AppPageHeader: { template: '<div><slot name="actions" /></div>' },
            FunSwitch: { template: '<button type="button" />' },
            FunPagination: { template: '<div />' },
            FunDataTable: { template: '<div />' },
            VueJsonPretty: { template: '<div />' },
          },
        },
        attachTo: document.body,
      }),
    )
  }

  it('数据为空（表存在但无行）→ library 语义', async () => {
    const w = await mountDatabase({ ok: true, tables: [{ tableName: 'settings', rows: [] }] })
    await flushPromises()
    expectSemanticImg(w, 'library')
    expect(w.text()).toContain(i18n.global.t('common.database.emptyTable'))
    w.unmount()
  })

  it('加载错误 → error 语义并保留真实错误文本', async () => {
    const w = await mountDatabase({ ok: false, message: '数据库被锁定 (SQLITE_BUSY)' })
    await flushPromises()
    const block = w.find('.app-state-block--error')
    expect(block.exists()).toBe(true)
    expect(block.attributes('role')).toBe('alert')
    expect(block.text()).toContain('数据库被锁定 (SQLITE_BUSY)')
    expectSemanticImg(w, 'error')
    w.unmount()
  })
})

// ===========================================================================
// 5. RecentView
// ===========================================================================
describe('Round 5B 行为 — RecentView 无最近记录 library 语义', () => {
  async function mountRecent(): Promise<VueWrapper> {
    const router = makeRouter()
    await router.push({ name: 'recent' })
    ;(window as any).electronAPI = {
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    }
    return track(
      mount(RecentView as any, {
        global: {
          plugins: [i18n as any, router],
          stubs: {
            AppPageHeader: { template: '<div><slot /></div>' },
            ResourceCard: { template: '<div class="resource-card-stub" />' },
          },
        },
        attachTo: document.body,
      }),
    )
  }

  it('无最近记录 → library 语义插画', async () => {
    const w = await mountRecent()
    await flushPromises()
    expectSemanticImg(w, 'library')
    expect(w.text()).toContain(i18n.global.t('recent.noRecent'))
    w.unmount()
  })
})

// ===========================================================================
// 6. HomeView
// ===========================================================================
describe('Round 5B 行为 — HomeView 最近浏览为空 library 语义', () => {
  async function mountHome(): Promise<VueWrapper> {
    const router = makeRouter()
    await router.push({ name: 'home' })
    ;(window as any).electronAPI = {
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    }
    return track(
      mount(HomeView as any, {
        global: {
          plugins: [i18n as any, router],
          stubs: {
            AppPageHeader: { template: '<div><slot /></div>' },
            AppIcon: { template: '<span />' },
            ResourceCard: { template: '<div class="resource-card-stub" />' },
            RecommendationSection: { template: '<div class="recommendation-stub" />' },
          },
        },
        attachTo: document.body,
      }),
    )
  }

  it('最近浏览为空 → library 语义插画', async () => {
    const w = await mountHome()
    await flushPromises()
    expectSemanticImg(w, 'library')
    expect(w.text()).toContain(i18n.global.t('home.noRecentBrowsing'))
    w.unmount()
  })
})

// ===========================================================================
// 7. GenericResourceView — emptyStateKind 映射（BaseView 渲染侧已覆盖）
// ===========================================================================
describe('Round 5B 行为 — GenericResourceView emptyStateKind 判定', () => {
  const STUBS: Record<string, any> = {
    BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
    FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode', 'scale', 'baseWidth', 'minScaledWidth', 'maxScaledWidth', 'gap', 'padding', 'singleColumnOnMobile', 'customStyle'] },
    MediaCard: { template: '<div class="media-card-stub" />', props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected', 'tagsClickable'], emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click'] },
    MediaGroupCard: { template: '<div class="mg-card-stub" />', props: ['group'], emits: ['click', 'contextmenu'] },
    MediaGroupDetailPanel: { template: '<div class="mg-detail-stub" />', props: ['visible', 'group'], emits: ['close', 'change-main', 'add-member', 'remove-member', 'dissolve'] },
    ExpandableResourceFolderCard: { template: '<div />', props: ['folder', 'childCount', 'scale', 'isExpanded'] },
    FolderChildrenGrid: { template: '<div />' },
    FolderTreeChildren: { template: '<div />', props: ['pageId', 'parentFolderId', 'expandedIds', 'nodeStates', 'childrenCache'] },
    DetailPanel: { template: '<div />', props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'] },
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
  }

  /** sqliteGetPageData 返回原始 JSON 行，由真实 ResourceClass.fromJSON 水合。 */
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
      ...overrides,
    }
  }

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

  it('普通资源页空库 → library', async () => {
    const api = grvApi()
    const { w } = await mountGrv({}, api)
    expect((w.vm as any).emptyStateKind).toBe('library')
    w.unmount()
  })

  it('文件夹窗口为空 → folder', async () => {
    const api = grvApi()
    const { w } = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'videos' } }, api)
    expect((w.vm as any).emptyStateKind).toBe('folder')
    w.unmount()
  })

  it('文字搜索无结果 → search', async () => {
    const api = grvApi({ sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })) })
    const { w } = await mountGrv({}, api)
    const vm = w.vm as any
    expect(vm.emptyStateKind).toBe('') // 有可见资源
    vm.searchQuery = '不存在的关键词xyz'
    await w.vm.$nextTick()
    expect(vm.emptyStateKind).toBe('search')
    w.unmount()
  })

  it('仅筛选（收藏筛选）无结果 → filter', async () => {
    const api = grvApi({ sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })) })
    const { w } = await mountGrv({}, api)
    const vm = w.vm as any
    expect(vm.emptyStateKind).toBe('')
    const label = i18n.global.t('common.favorites.onlyFavorites')
    // 经公开 handleFilterEvent 激活"仅看收藏"；非收藏资源被筛除
    vm.handleFilterEvent('filter-select', { filterKey: 'favorites', itemName: label })
    await w.vm.$nextTick()
    expect(vm.filteredItems).toHaveLength(0)
    expect(vm.emptyStateKind).toBe('filter')
    w.unmount()
  })

  it('有可见资源或子文件夹 → 不显示空状态', async () => {
    // 有子文件夹
    const withFolder = grvApi({ folderList: vi.fn(async () => ({ ok: true, data: [{ id: 'f1', name: '合集', parentFolderId: null }] })) })
    const { w: wf } = await mountGrv({}, withFolder)
    await flushPromises()
    expect((wf.vm as any).emptyStateKind).toBe('')
    wf.unmount()

    // 有可见资源
    const withItems = grvApi({ sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })) })
    const { w: wi } = await mountGrv({}, withItems)
    expect((wi.vm as any).emptyStateKind).toBe('')
    wi.unmount()
  })

  // =========================================================================
  // Round 5B-Fix 4：isFolderWindow 模板状态 / Vue 警告 / 推荐容器
  // =========================================================================
  it('普通资源页 folderWindowScope=null → isFolderWindow=false，无 Vue warning', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = grvApi()
      const { w } = await mountGrv({}, api)
      expect((w.vm as any).isFolderWindow).toBe(false)
      // 不得再出现模板访问未定义属性 / toRefs(普通对象) 警告
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
      expect(warns).not.toMatch(/was accessed during render/i)
      w.unmount()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('文件夹窗口 folderWindowScope 有值 → isFolderWindow=true，且不渲染推荐容器', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = grvApi()
      const { w } = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'videos' } }, api)
      expect((w.vm as any).isFolderWindow).toBe(true)
      // 文件夹窗口绝不渲染 RecommendationSection（v-if !isFolderWindow 守卫）
      expect(w.find('.recommendation-stub').exists()).toBe(false)
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
      w.unmount()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('setup 不再暴露保留前缀属性 _filterComposable / _handleContextMenuClickOriginal', async () => {
    const api = grvApi()
    const { w } = await mountGrv({}, api)
    const vm = w.vm as any
    expect(vm._filterComposable).toBeUndefined()
    expect(vm._handleContextMenuClickOriginal).toBeUndefined()
    // 无保留前缀的明确名称存在
    expect(vm.filterComposable).toBeTruthy()
    w.unmount()
  })
})
