/**
 * Round 5B-Fix 5 — 文件夹窗口推荐隔离 + GRV 日志清理契约。
 *
 * 真实 mount GenericResourceView：
 *  - 通过实际资源卡的公开 click 事件选择资源并打开详情；
 *  - 文件夹窗口有详情、无推荐且不发推荐查询；
 *  - 普通资源页同一资源的推荐只投影到右栏，并发出当前资源上下文；
 *  - 目标 mount 测试中 Vue warning 视为失败；
 *  - 静态契约：MyhubResourceView.vue 不再出现 console.log / console.debug。
 * 数据层 / SaveManager / IPC / 网络全部 mock；不访问真实 SaveData / database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'
import type { App as VueApp, Plugin } from 'vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'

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
    icon: 'file', title: '视频库为空', description: '请添加视频到库中',
    buttonText: '添加视频', buttonAction: 'showAddDialog',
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

import GenericResourceView from '../components/MyhubResourceView.vue'

const STUBS: Record<string, any> = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode', 'scale', 'baseWidth', 'minScaledWidth', 'maxScaledWidth', 'gap', 'padding', 'singleColumnOnMobile', 'customStyle'] },
  MediaCard: { template: "<button class=\"media-card-stub\" type=\"button\" :data-resource-id=\"item?.id?.value ?? item?.id\" @click=\"$emit('click', item)\">选择资源</button>", props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected', 'tagsClickable'], emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click'] },
  MediaGroupCard: { template: '<div class="mg-card-stub" />', props: ['group'], emits: ['click', 'contextmenu'] },
  MediaGroupDetailPanel: { template: '<div class="mg-detail-stub" />', props: ['visible', 'group'], emits: ['close', 'change-main', 'add-member', 'remove-member', 'dissolve'] },
  ExpandableResourceFolderCard: { template: '<div />', props: ['folder', 'childCount', 'scale', 'isExpanded'] },
  FolderChildrenGrid: { template: '<div />' },
  FolderTreeChildren: { template: '<div />', props: ['pageId', 'parentFolderId', 'expandedIds', 'nodeStates', 'childrenCache'] },
  // Round 5B-Fix 5：DetailPanel stub 渲染 #extra slot（详情推荐在里面），RecommendationSection 用可识别 stub
  DetailPanel: { template: '<div class="detail-panel-stub" :data-resource-id="item?.id?.value ?? item?.id"><slot /><slot name="extra" /></div>', props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'] },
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
  AdaptiveWorkspaceShell: { template: '<div class="ws-shell"><section class="workspace-left"><slot name="left" /></section><main class="workspace-main"><slot name="main" /></main><aside class="workspace-right"><slot name="right" /></aside></div>', props: ['rightOpen'] },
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
    recommendQuery: vi.fn(async (_request: unknown) => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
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

type AppearanceHandler = (detail: Record<string, unknown>) => void

interface OwnedMount {
  host: HTMLElement
  app: VueApp | null
  wrapper: VueWrapper | null
  pinia: ReturnType<typeof createPinia> | null
  disposePiniaFn: typeof disposePinia | null
  capturePlugin: Plugin
  mountStarted: boolean
  releaseStarted: boolean
}

let mountOwners: OwnedMount[] = []
let fetchDescriptorBefore: PropertyDescriptor | undefined
let electronApiDescriptorBefore: PropertyDescriptor | undefined
let activePiniaBefore: ReturnType<typeof getActivePinia> = undefined
let languageBefore = 'zh-CN'
let languageStorageBefore: string | null = null
let documentLanguageBefore: string | null = null
let appearanceHandlersBefore = new Set<AppearanceHandler>()
let appearanceGetImplementationBefore: ReturnType<typeof fake.manager.getAppearance.getMockImplementation>
let fixtureStateCaptured = false

function cleanupDescription(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function attemptCleanup(label: string, cleanup: () => void, failures: string[]): void {
  try {
    cleanup()
  } catch (error) {
    failures.push(`${label}: ${cleanupDescription(error)}`)
  }
}

function restoreProperty(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
    return
  }
  if (!Reflect.deleteProperty(target, key)) throw new Error(`could not remove owned ${key} property`)
}

function sourceSection(source: string, start: string, end: string): string {
  const startAt = source.indexOf(start)
  if (startAt < 0) throw new Error(`source section start not found: ${start}`)
  const bodyAt = startAt + start.length
  const endAt = source.indexOf(end, bodyAt)
  if (endAt < 0) throw new Error(`source section end not found: ${end}`)
  return source.slice(bodyAt, endAt)
}

function createOwnedMount(): OwnedMount {
  const owner: OwnedMount = {
    host: document.createElement('div'),
    app: null,
    wrapper: null,
    pinia: null,
    disposePiniaFn: null,
    capturePlugin: { install: () => undefined },
    mountStarted: false,
    releaseStarted: false,
  }
  owner.host.className = 'round5b-folder-window-rec-owned-host'
  owner.capturePlugin = {
    install(app: VueApp) {
      owner.app = app
    },
  }
  mountOwners.push(owner)
  return owner
}

async function releaseOwnedMount(owner: OwnedMount): Promise<void> {
  if (owner.releaseStarted) return
  owner.releaseStarted = true
  const failures: string[] = []
  let wrapperUnmounted = false

  try {
    await flushPromises()
  } catch (error) {
    failures.push('pre-unmount promise drain: ' + cleanupDescription(error))
  }
  if (owner.wrapper) {
    try {
      owner.wrapper.unmount()
      wrapperUnmounted = true
    } catch (error) {
      failures.push('wrapper unmount: ' + cleanupDescription(error))
    }
  }
  if (!wrapperUnmounted && owner.app) {
    try {
      owner.app.unmount()
    } catch (error) {
      failures.push((owner.wrapper ? 'fallback App unmount: ' : 'partial App unmount: ') + cleanupDescription(error))
    }
  } else if (!owner.wrapper && !owner.app && owner.mountStarted) {
    failures.push('mount started without a captured wrapper or Vue App to unmount')
  }

  try {
    await flushPromises()
  } catch (error) {
    failures.push('post-unmount promise drain: ' + cleanupDescription(error))
  }
  if (owner.pinia && owner.disposePiniaFn) {
    const pinia = owner.pinia
    const dispose = owner.disposePiniaFn
    attemptCleanup('owned Pinia disposal', () => {
      dispose(pinia)
      owner.pinia = null
      owner.disposePiniaFn = null
    }, failures)
  } else if (owner.pinia) {
    failures.push('owned Pinia has no registered disposePinia function')
  }
  attemptCleanup('owned host removal', () => owner.host.remove(), failures)

  if (failures.length > 0) {
    throw new Error('Owned mount cleanup failed:\n' + failures.join('\n'))
  }
}

async function releaseMountCase(
  warnSpy: { mockRestore(): void },
  owner: OwnedMount | undefined,
  testFailure: unknown,
): Promise<void> {
  const failures: string[] = []
  attemptCleanup('console.warn spy restore', () => warnSpy.mockRestore(), failures)
  if (owner) {
    try {
      await releaseOwnedMount(owner)
    } catch (error) {
      failures.push('owned mount release: ' + cleanupDescription(error))
    }
  }
  if (failures.length > 0) {
    const primaryFailure = testFailure === undefined ? '' : 'Test body failure: ' + cleanupDescription(testFailure) + '\n'
    throw new Error(primaryFailure + 'Case cleanup failures:\n' + failures.join('\n'))
  }
}

async function mountGrv(props: Record<string, any>, api: Record<string, any>) {
  let registeredOwner: OwnedMount | undefined
  try {
    const owner = createOwnedMount()
    registeredOwner = owner
    document.body.appendChild(owner.host)
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: api,
    })
    const router = makeRouter()
    await router.push({ name: 'videos' })
    const pinia = createPinia()
    owner.pinia = pinia
    owner.disposePiniaFn = disposePinia
    setActivePinia(pinia)
    owner.mountStarted = true
    const wrapper = mount(GenericResourceView, {
      props: { resourceType: 'Video', ...props },
      global: { plugins: [owner.capturePlugin, pinia, router, i18n as any], stubs: STUBS },
      attachTo: owner.host,
    })
    owner.wrapper = wrapper
    await vi.waitFor(() => {
      if (props.folderWindowScope) expect(api.folderChildren).toHaveBeenCalled()
      else expect(api.sqliteGetPageData).toHaveBeenCalled()
    }, { timeout: 3000 })
    await flushPromises()
    return { w: wrapper, api, owner }
  } catch (error) {
    try {
      if (registeredOwner) await releaseOwnedMount(registeredOwner)
    } catch (cleanupError) {
      throw new Error(
        'GRV mount failed: ' + cleanupDescription(error) +
        '\nInitialization cleanup errors:\n' + cleanupDescription(cleanupError),
      )
    }
    throw error
  }
}

describe('Round 5B-Fix 5 — 文件夹窗口详情推荐隔离（真实 mount）', () => {
  beforeEach(() => {
    mountOwners = []
    fixtureStateCaptured = false
    fetchDescriptorBefore = undefined
    electronApiDescriptorBefore = undefined
    activePiniaBefore = undefined
    languageBefore = 'zh-CN'
    languageStorageBefore = null
    documentLanguageBefore = null
    appearanceHandlersBefore = new Set<AppearanceHandler>()
    appearanceGetImplementationBefore = undefined
    fetchDescriptorBefore = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
    electronApiDescriptorBefore = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    activePiniaBefore = getActivePinia()
    languageBefore = getCurrentLanguage()
    languageStorageBefore = localStorage.getItem('app-language')
    documentLanguageBefore = document.documentElement.getAttribute('lang')
    appearanceHandlersBefore = new Set(fake.handlers)
    appearanceGetImplementationBefore = fake.manager.getAppearance.getMockImplementation()
    fixtureStateCaptured = true
    fake.manager.getAppearance.mockClear()
    fake.manager.getAppearance.mockImplementation(() => ({ themeId: 'a' }))
    fake.manager.onAppearanceChanged.mockClear()
    setLanguage('zh-CN')
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })),
    })
  })

  afterEach(async () => {
    const cleanupFailures: string[] = []
    try {
      await flushPromises()
    } catch (error) {
      cleanupFailures.push(`pre-unmount promise drain: ${cleanupDescription(error)}`)
    }
    for (const [index, owner] of [...mountOwners].reverse().entries()) {
      try {
        await releaseOwnedMount(owner)
      } catch (error) {
        cleanupFailures.push('mount ' + (index + 1) + ' cleanup: ' + cleanupDescription(error))
      }
    }
    mountOwners = []
    try {
      await flushPromises()
    } catch (error) {
      cleanupFailures.push(`post-unmount promise drain: ${cleanupDescription(error)}`)
    }

    if (fixtureStateCaptured) {
      const leakedHandlers = [...fake.handlers].filter(handler => !appearanceHandlersBefore.has(handler))
      if (leakedHandlers.length > 0) {
        cleanupFailures.push(`appearance listener cleanup left ${leakedHandlers.length} owned listener(s)`)
        for (const [index, handler] of leakedHandlers.entries()) {
          attemptCleanup('owned appearance listener ' + (index + 1) + ' removal', () => {
            if (!fake.handlers.delete(handler)) throw new Error('owned listener was no longer registered')
          }, cleanupFailures)
        }
      }

      attemptCleanup('fetch descriptor restore', () => restoreProperty(globalThis, 'fetch', fetchDescriptorBefore), cleanupFailures)
      attemptCleanup('electronAPI descriptor restore', () => restoreProperty(window, 'electronAPI', electronApiDescriptorBefore), cleanupFailures)
      attemptCleanup('active Pinia restore', () => setActivePinia(activePiniaBefore), cleanupFailures)
      attemptCleanup('i18n locale restore', () => setLanguage(languageBefore), cleanupFailures)
      attemptCleanup('language storage restore', () => {
        if (languageStorageBefore === null) localStorage.removeItem('app-language')
        else localStorage.setItem('app-language', languageStorageBefore)
      }, cleanupFailures)
      attemptCleanup('document language restore', () => {
        if (documentLanguageBefore === null) document.documentElement.removeAttribute('lang')
        else document.documentElement.setAttribute('lang', documentLanguageBefore)
      }, cleanupFailures)
      attemptCleanup('appearance getAppearance mock implementation restore', () => {
        if (appearanceGetImplementationBefore) {
          fake.manager.getAppearance.mockImplementation(appearanceGetImplementationBefore)
        } else {
          fake.manager.getAppearance.mockReset()
        }
      }, cleanupFailures)
    }
    fixtureStateCaptured = false

    if (cleanupFailures.length > 0) {
      throw new Error(`Owned fixture cleanup failed:\n${cleanupFailures.join('\n')}`)
    }
  })

  it('empty folder copy is scoped while parent library data and add actions stay intact', async () => {
    const api = grvApi({ sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1'), videoRow('v2'), videoRow('v3')] })) })
    const { w } = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'videos' } }, api)
    const vm = w.vm as any
    expect(vm.emptyStateKind).toBe('folder')
    const config = (w.findComponent('.base-view-stub') as VueWrapper<any>).props('emptyStateConfig')
    expect(config).toEqual({ ...vm.emptyStateConfig, emptyTitle: '此文件夹为空', emptyDescription: '' })
    expect(config.emptyButtonAction).toBe('showAddDialog')
    expect(config.emptyButtonText).toBe('添加视频')
    expect(vm.emptyStateConfig.emptyTitle).not.toBe('此文件夹为空')
  })

  it('library, search and filter copy keep the existing page config', async () => {
    const { w } = await mountGrv({}, grvApi())
    const vm = w.vm as any
    expect(vm.emptyStateKind).toBe('library')
    expect(vm.scopedEmptyStateConfig).toEqual(vm.emptyStateConfig)
    // Exercise the reactive projection without changing collection loading or persistence.
    vm.items.push(videoRow('v1'))
    vm.searchQuery = 'no-such-video'
    await flushPromises()
    expect(vm.emptyStateKind).toBe('search')
    expect(vm.scopedEmptyStateConfig).toEqual(vm.emptyStateConfig)
    vm.searchQuery = ''
    vm.filterComposable.filterStates['missing-resources'].selected.value = ['丢失的资源']
    await flushPromises()
    expect(vm.emptyStateKind).toBe('filter')
    expect(vm.scopedEmptyStateConfig).toEqual(vm.emptyStateConfig)
  })

  it('文件夹窗口通过真实资源卡选择资源后，右栏详情存在但无推荐和推荐查询（无 Vue warning）', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let owner: OwnedMount | undefined
    let testFailure: unknown
    try {
      const api = grvApi({
        folderChildren: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })),
      })
      const mounted = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'videos' } }, api)
      owner = mounted.owner
      const w = mounted.w
      expect(w.get('.media-card-stub').attributes('data-resource-id')).toBe('v1')
      await w.get('.media-card-stub').trigger('click')
      await flushPromises()
      // 公开资源卡点击已打开右栏详情；文件夹窗口不创建详情或文件夹推荐查询。
      expect(w.get('.workspace-right .detail-panel-stub').attributes('data-resource-id')).toBe('v1')
      expect(w.find('.recommendation-stub').exists()).toBe(false)
      expect(w.find('.workspace-right .recommendation-stub').exists()).toBe(false)
      expect(w.find('.workspace-main .recommendation-stub').exists()).toBe(false)
      expect(w.find('.workspace-left .recommendation-stub').exists()).toBe(false)
      expect(api.recommendQuery).not.toHaveBeenCalled()
      // Vue warning（isFolderWindow 模板访问等）视为失败
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/was accessed during render/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
    } catch (error) {
      testFailure = error
      throw error
    } finally {
      await releaseMountCase(warnSpy, owner, testFailure)
    }
  })

  it('普通资源页通过同一资源卡选择后只在右栏显示推荐并查询 videos/v1（无 Vue warning）', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let owner: OwnedMount | undefined
    let testFailure: unknown
    try {
      const api = grvApi({
        sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [videoRow('v1')] })),
      })
      const mounted = await mountGrv({}, api)
      owner = mounted.owner
      const w = mounted.w
      expect(w.get('.media-card-stub').attributes('data-resource-id')).toBe('v1')
      await w.get('.media-card-stub').trigger('click')
      await flushPromises()
      await vi.waitFor(() => {
        expect(api.recommendQuery).toHaveBeenCalledWith(expect.objectContaining({
          context: { kind: 'resource', pageId: 'videos', resourceType: 'video', resourceId: 'v1' },
        }))
      }, { timeout: 3000 })
      expect(api.recommendQuery).toHaveBeenCalledTimes(1)
      expect(w.find('.recommendation-stub').exists()).toBe(true)
      expect(w.get('.workspace-right .detail-panel-stub').attributes('data-resource-id')).toBe('v1')
      expect(w.find('.workspace-right .recommendation-stub').exists()).toBe(true)
      expect(w.find('.workspace-main .recommendation-stub').exists()).toBe(false)
      expect(w.find('.workspace-left .recommendation-stub').exists()).toBe(false)
      const warns = warnSpy.mock.calls.map(c => String(c[0])).join('\n')
      expect(warns).not.toMatch(/isFolderWindow/i)
      expect(warns).not.toMatch(/was accessed during render/i)
      expect(warns).not.toMatch(/toRefs\(\)/i)
    } catch (error) {
      testFailure = error
      throw error
    } finally {
      await releaseMountCase(warnSpy, owner, testFailure)
    }
  })
})

describe('Round 5B-Fix 5 — GenericResourceView 日志清理静态契约', () => {
  it('MyhubResourceView.vue 不再出现 console.log / console.debug', () => {
    const componentRoot = join(process.cwd(), 'src/components')
    const domainRoot = join(componentRoot, 'myhub-resource-view')
    const src = [
      readFileSync(join(componentRoot, 'MyhubResourceView.vue'), 'utf8'),
      readFileSync(join(componentRoot, 'MyhubResourceViewSetup.ts'), 'utf8'),
      ...readdirSync(domainRoot)
        .filter(file => file.endsWith('.ts'))
        .map(file => readFileSync(join(domainRoot, file), 'utf8')),
    ].join('\n')
    expect(src).not.toMatch(/console\.(log|debug)\s*\(/)
  })

  it('文件夹窗口隔离由两个 nullable context 与右栏详情推荐投影保护', () => {
    const grv = readFileSync(join(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
    const template = readFileSync(join(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    const contextContent = readFileSync(join(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    const detailContext = sourceSection(
      grv,
      'const detailRecContext = computed<RecommendationContext | null>(() => {',
      'const detailRecommendations = useRecommendations',
    )
    const folderContext = sourceSection(
      grv,
      'const folderRecContext = computed<RecommendationContext | null>(() => {',
      'const folderRecommendations = useRecommendations',
    )
    const rightOwner = sourceSection(
      grv,
      'const rightContextOwner = computed<',
      'watch(rightContextOwner',
    )
    const rightSlot = sourceSection(
      template,
      '<template #right="{ closePanel }">',
      '</AdaptiveWorkspaceShell>',
    )
    const contextContentBinding = sourceSection(
      rightSlot,
      '<ResourceLibraryContextContent',
      '</ResourceLibraryContextContent>',
    )
    const contextRecommendation = sourceSection(
      contextContent,
      '<RecommendationSection',
      '/>',
    )

    expect(detailContext).toContain('if (isFolderWindow.value) return null')
    expect(folderContext).toContain('if (isFolderWindow.value) return null')
    expect(rightOwner).toContain("return 'resource-detail'")
    expect(rightOwner).toContain('folderRecContext.value !== null')
    expect(rightSlot).toContain('v-if="rightContextOwner !== null"')
    expect(rightSlot).toContain('@click="closePanel"')
    expect(rightSlot).toContain('@close="closeDetail"')
    expect(contextContentBinding).toContain(':recommendation-visible="!isFolderWindow"')
    expect(contextRecommendation).toContain('v-if="recommendationVisible"')
  })
})
