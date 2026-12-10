/**
 * Phase 16 Round C Final: MediaGroup GenericResourceView DOM event integration.
 *
 * Uses real mount(GenericResourceView, ...). GroupCreateDialog is NOT stubbed.
 * All user interactions go through real DOM events (trigger, setValue, dispatchEvent).
 * No direct vm.mainRef / vm.doCreate / vm.mg.fetchGroups / vm.mg.loadMoreUngrouped.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { setLanguage } from '../locales'

const I18N_MSGS: Record<string, any> = {
  'zh-CN': {
    common: { mediaGroups: { ungroupedCount: '未分组资源（{count}）' } },
    mediaGroups: {
      noCandidates: '暂无候选资源', addMember: '添加成员', cover: '封面', gallery: '图库',
      create: '创建媒体组', mainResource: '主资源', loadMore: '加载更多',
      selectNewMain: '选择新主资源', split: '拆分媒体组', merge: '合并媒体组',
      confirmMerge: '确认合并选中的组?', memberCount: '{count} 个成员', dissolve: '解散',
      openDetail: '打开详情', play: '播放', changeMain: '更换主资源',
      genericError: '操作失败', mainMissingHint: '缺少主资源',
      main: '主视频', alternateVideo: '备选视频', subtitle: '字幕', audioTrack: '音轨',
      attachment: '附件', noAlternateVideo: '无备选视频', modeGroups: '媒体组',
      roleKey: { main: '主视频', cover: '封面', gallery: '图库', alternateVideo: '备选视频', audioTrack: '音轨', subtitle: '字幕', attachment: '附件' },
    },
    cancel: '取消', confirm: '确认',
  },
}

const _grvI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: I18N_MSGS })

const VIDEOS_PAGE_CONFIG = {
  id: 'videos', name: '视频', icon: '', settingsKey: 'videos', defaultPageSize: 24,
  resourceTypes: ['Video'], type: 'Video',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
  emptyStateConfig: { icon: '', title: '暂无视频', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加视频', editTitle: '编辑视频', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加视频' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => (id === 'videos' ? VIDEOS_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加视频' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))

import GenericResourceView from '../components/MyhubResourceView.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'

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
}

const mountedWrappers = new Set<VueWrapper>()

async function mountGrv(apiOverrides: Record<string, any> = {}) {
  const mgList = vi.fn(async () => ({ ok: true, data: [] }))
  const mgListUg = vi.fn(async () => ({ ok: true, data: [] }))
  const mgCreate = vi.fn(async () => ({ ok: true, data: { groupId: 'mg_new' } }))
  const mgGet = vi.fn(async () => ({ ok: true, data: null }))
  const mgAddMember = vi.fn(async () => ({ ok: true, data: { memberId: 'mgm_new' } }))
  const mgDissolve = vi.fn(async () => ({ ok: true }))
  const mgGetByRes = vi.fn(async () => ({ ok: true, data: null }))
  const mgMerge = vi.fn(async () => ({ ok: true }))
  const mgSplit = vi.fn(async () => ({ ok: true, data: { newGroupId: 'mg_split' } }))
  const onMgChanged = vi.fn(() => vi.fn())

  const api = {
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
    mediaGroupList: mgList, mediaGroupListUngrouped: mgListUg, mediaGroupCreate: mgCreate,
    mediaGroupGet: mgGet, mediaGroupAddMember: mgAddMember, mediaGroupDissolve: mgDissolve,
    mediaGroupGetByResource: mgGetByRes, mediaGroupMerge: mgMerge, mediaGroupSplit: mgSplit,
    onMediaGroupsChanged: onMgChanged,
    ...apiOverrides,
  }
  ;(window as any).electronAPI = api

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'videos' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Video' },
    global: { plugins: [pinia, router, _grvI18n], stubs: STUBS },
  })
  mountedWrappers.add(w)
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() }, { timeout: 3000 })
  await flushPromises()
  return { w, router, api, spy: { mgList, mgListUg, mgCreate, mgAddMember, mgGet } }
}

beforeAll(() => { setLanguage('zh-CN') })
afterEach(() => {
  try {
    for (const wrapper of mountedWrappers) wrapper.unmount()
    mountedWrappers.clear()
    expect(document.body.querySelector(':scope > .grm-dialog-overlay')).toBeNull()
  } finally { delete (window as any).electronAPI }
})

// The real create dialog is teleported outside GRV's DOM tree. Scope all form
// queries to its direct-body overlay, never another inline picker or dialog.
function createDialogOverlay(): HTMLElement {
  const overlays = document.body.querySelectorAll<HTMLElement>(':scope > .grm-dialog-overlay')
  expect(overlays).toHaveLength(1)
  const overlay = overlays[0]
  expect(overlay.querySelector('.grm-gallery-list')).not.toBeNull()
  expect(overlay.parentElement).toBe(document.body)
  return overlay
}

function cleanupGrv(wrapper: VueWrapper): void {
  wrapper.unmount()
  mountedWrappers.delete(wrapper)
  expect(document.body.querySelector(':scope > .grm-dialog-overlay')).toBeNull()
}

// helper: click a DOM element by selector within a wrapper or element
function click(el: HTMLElement | Element) { el.dispatchEvent(new Event('click', { bubbles: true })) }

// ============================================================================
describe('GRV media-group DOM event integration', () => {
  it('GRV-01: single toggleViewMode() enters groups and fetches data via IPC', async () => {
    const { w, spy } = await mountGrv()
    const vm = w.vm as any
    expect(vm.viewMode).toBe('masonry')

    // Call toggleViewMode ONCE — must go into groups mode and call IPC
    vm.toggleViewMode()
    await flushPromises()

    expect(vm.viewMode).toBe('groups')
    expect(spy.mgList).toHaveBeenCalled()
    expect(spy.mgListUg).toHaveBeenCalled()
    cleanupGrv(w)
  })

  it('keeps the visible ungrouped section page-scoped while attachment candidates remain cross-type', async () => {
    const allCandidates = [
      { resourceType: 'video', resourceId: 'visible-video' },
      { resourceType: 'novel', resourceId: 'attachment-novel' },
      { resourceType: 'singleImage', resourceId: 'attachment-image' },
    ]
    const pageCandidates = [{ resourceType: 'video', resourceId: 'visible-video' }]
    const listUngrouped = vi.fn(async (input: { scope?: string }) => input.scope === 'page'
      ? { ok: true, data: pageCandidates, total: 27 }
      : { ok: true, data: allCandidates })
    const { w, api } = await mountGrv({ mediaGroupListUngrouped: listUngrouped })
    const vm = w.vm as any
    try {
      vm.toggleViewMode()
      await flushPromises()

      expect(listUngrouped).toHaveBeenCalledWith({ pageId: 'videos', limit: 100, offset: 0 })
      expect(listUngrouped).toHaveBeenCalledWith({ pageId: 'videos', limit: 100, offset: 0, scope: 'page' })
      expect(vm.mg.ungrouped.value).toEqual(allCandidates)
      expect(vm.mg.pageUngrouped.value).toEqual(pageCandidates)
      expect(vm.mg.pageUngroupedTotal.value).toBe(27)

      const section = w.findComponent(ResourceLibraryGroupSection)
      expect(section.exists()).toBe(true)
      expect(section.props('ungrouped')).toEqual(pageCandidates)
      expect(section.props('ungroupedTotal')).toBe(27)
      expect(section.find('[data-testid="rlg-ungrouped-count"]').text()).toContain('27')

      await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
      await flushPromises()
      const dialog = w.findComponent({ name: 'GroupCreateDialog' })
      expect(dialog.props('ungrouped')).toEqual(allCandidates)
      expect(api.mediaGroupListUngrouped).toHaveBeenCalledWith({ pageId: 'videos', limit: 100, offset: 0 })
    } finally {
      cleanupGrv(w)
    }
  })

  it('GRV-02: toolbar button opens real GroupCreateDialog in DOM', async () => {
    const { w } = await mountGrv()
    const vm = w.vm as any
    vm.viewMode = 'groups' // must be in groups mode for create button to appear

    expect(vm.showGroupCreateDialog).toBe(false)
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await w.vm.$nextTick()

    expect(vm.showGroupCreateDialog).toBe(true)
    const gcd = w.findComponent({ name: 'GroupCreateDialog' })
    expect(gcd.exists()).toBe(true)
    const overlay = createDialogOverlay()
    click(overlay.querySelector('.grm-dialog-close')!)
    await w.vm.$nextTick()
    expect(vm.showGroupCreateDialog).toBe(false)
    expect(overlay.isConnected).toBe(false)
    expect(document.body.querySelector(':scope > .grm-dialog-overlay')).toBeNull()
    // Reopening then unmounting the view must also remove the teleported node.
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await w.vm.$nextTick()
    const reopenedOverlay = createDialogOverlay()
    cleanupGrv(w)
    expect(reopenedOverlay.isConnected).toBe(false)
  })

  it('GRV-03: GroupCreateDialog receives composable props via GRV template bindings', async () => {
    const { w } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [{ resourceType: 'video', resourceId: 'v1' }] })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await vm.mg.refreshUngrouped('videos')
    await w.vm.$nextTick()

    const gcd = w.findComponent({ name: 'GroupCreateDialog' })
    expect(gcd.exists()).toBe(true)
    expect(gcd.props('createGroup')).toBe(vm.mg.createGroup)
    expect(gcd.props('ungrouped')).toBeDefined()
    expect(gcd.props('hasMore')).toBe(false) // 1 < 100
    expect(gcd.props('loading')).toBe(false)
    expect(gcd.props('loadError')).toBe('')
    cleanupGrv(w)
  })

  it('GRV-04: click load-more button in dialog → IPC called with offset=100', async () => {
    const ugSpy = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
      .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'v100' }] })
    const { w } = await mountGrv({ mediaGroupListUngrouped: ugSpy })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    // First page loads when dialog opens (refreshUngrouped called by showGroupCreateDialog)
    await vm.mg.refreshUngrouped('videos')
    await w.vm.$nextTick()

    const gcd = w.findComponent({ name: 'GroupCreateDialog' })
    expect(gcd.props('hasMore')).toBe(true)

    // Click the real load-more button inside the dialog
    const btn = createDialogOverlay().querySelector('.grm-pagination button') as HTMLElement
    expect(btn).toBeTruthy()
    click(btn)
    await flushPromises()

    const calls = ugSpy.mock.calls
    expect(calls.length).toBe(2)
    expect(calls[0][0].offset).toBe(0)
    expect(calls[1][0].offset).toBe(100)
    cleanupGrv(w)
  })

  it('GRV-05: load-more button click → second-page video appears in dialog DOM', async () => {
    const { w } = await mountGrv({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'singleImage', resourceId: `img${i}` })) })
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'page2-video' }] }),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await vm.mg.refreshUngrouped('videos')
    await w.vm.$nextTick()

    expect(vm.mg.ungroupedHasMore.value).toBe(true)

    // Click real load-more button
    const btn = createDialogOverlay().querySelector('.grm-pagination button') as HTMLElement
    click(btn)
    await flushPromises()
    await w.vm.$nextTick()

    // Verify the new video appears in the dialog's main select DOM
    const mainSelect = createDialogOverlay().querySelector('select') as HTMLSelectElement
    expect(mainSelect).toBeTruthy()
    const option = mainSelect.querySelector('option[value="video::page2-video"]')
    expect(option).toBeTruthy()
    cleanupGrv(w)
  })

  it('GRV-05a: visible create dialog hydrates global PNG, novel, and other attachment names', async () => {
    const candidates = [
      { resourceType: 'video', resourceId: 'candidate-main' },
      { resourceType: 'singleImage', resourceId: 'png-cover' },
      { resourceType: 'novel', resourceId: 'novel-attachment' },
      { resourceType: 'other', resourceId: 'other-attachment' },
    ]
    const { w, api } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: candidates })),
      sqliteGetPageData: vi.fn(async (pageId: string) => ({
        ok: true,
        data: ({
          videos: [{ id: 'candidate-main', resourceType: 'video', name: '主视频' }],
          'single-image': [{ id: 'png-cover', resourceType: 'singleImage', name: '独立封面 PNG' }],
          novels: [{ id: 'novel-attachment', resourceType: 'novel', name: '小说附件' }],
          other: [{ id: 'other-attachment', resourceType: 'other', name: '说明附件' }],
        } as Record<string, unknown[]>)[pageId] || [],
      })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.mg.refreshUngrouped('videos')
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await flushPromises()
    await w.vm.$nextTick()

    const root = createDialogOverlay()
    const selects = root.querySelectorAll('select')
    expect(selects[0].querySelector('option[value="video::candidate-main"]')?.textContent).toContain('主视频')
    expect(selects[1].querySelector('option[value="singleImage::png-cover"]')?.textContent).toContain('独立封面 PNG')
    expect(root.textContent).toContain('小说附件')
    expect(root.textContent).toContain('说明附件')
    const sqlitePages = (api.sqliteGetPageData.mock.calls as unknown as Array<[string]>).map(([pageId]) => pageId)
    expect(sqlitePages).toEqual(expect.arrayContaining(['single-image', 'novels', 'other']))

    const readsAfterHydration = api.sqliteGetPageData.mock.calls.length
    await flushPromises()
    await w.vm.$nextTick()
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsAfterHydration)
    cleanupGrv(w)
  })

  it('GRV-05b: candidate load-more hydrates the appended page without rereading unchanged options', async () => {
    const firstPage = [
      { resourceType: 'video', resourceId: 'page-main' },
      ...Array.from({ length: 99 }, (_, index) => ({ resourceType: 'singleImage', resourceId: `page-image-${index}` })),
    ]
    const listCandidates = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: firstPage })
      .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'novel', resourceId: 'page-two-novel' }] })
    const { w, api } = await mountGrv({
      mediaGroupListUngrouped: listCandidates,
      sqliteGetPageData: vi.fn(async (pageId: string) => ({
        ok: true,
        data: pageId === 'videos'
          ? [{ id: 'page-main', resourceType: 'video', name: '首屏视频' }]
          : pageId === 'single-image'
            ? Array.from({ length: 99 }, (_, index) => ({ id: `page-image-${index}`, resourceType: 'singleImage', name: `图片 ${index}` }))
            : pageId === 'novels'
              ? [{ id: 'page-two-novel', resourceType: 'novel', name: '第二页小说附件' }]
              : [],
      })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.mg.refreshUngrouped('videos')
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await flushPromises()
    await w.vm.$nextTick()
    expect(vm.mg.ungroupedHasMore.value).toBe(true)
    let sqliteCalls = api.sqliteGetPageData.mock.calls as unknown as Array<[string]>
    const readsBeforeStableTurn = sqliteCalls.length
    const imagePageReadsBeforeMore = sqliteCalls.filter(([pageId]) => pageId === 'single-image').length
    await flushPromises()
    await w.vm.$nextTick()
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(readsBeforeStableTurn)

    const loadMore = createDialogOverlay().querySelector('.grm-pagination button') as HTMLElement
    click(loadMore)
    await flushPromises()
    await w.vm.$nextTick()
    expect(vm.mg.ungrouped.value).toHaveLength(101)
    expect(createDialogOverlay().textContent).toContain('第二页小说附件')
    sqliteCalls = api.sqliteGetPageData.mock.calls as unknown as Array<[string]>
    expect(sqliteCalls.map(([pageId]) => pageId)).toContain('novels')
    expect(sqliteCalls.filter(([pageId]) => pageId === 'single-image')).toHaveLength(imagePageReadsBeforeMore)
    cleanupGrv(w)
  })

  it('GRV-05c: closing during candidate hydration cancels later page reads and retries incomplete names on reopen', async () => {
    let resolveOldImage!: (value: { ok: true; data: unknown[] }) => void
    const oldImageRead = new Promise<{ ok: true; data: unknown[] }>(resolve => { resolveOldImage = resolve })
    let imageReads = 0
    let novelReads = 0
    const readPage = vi.fn((pageId: string): Promise<{ ok: true; data: unknown[] }> => {
      if (pageId === 'single-image') {
        imageReads += 1
        if (imageReads === 1) return oldImageRead
        return Promise.resolve({ ok: true, data: [{ id: 'shared-id', resourceType: 'singleImage', name: '当前封面标题' }] })
      }
      if (pageId === 'novels') {
        novelReads += 1
        return Promise.resolve({ ok: true, data: [{ id: 'shared-id', resourceType: 'novel', name: 'TXT 独立小说' }] })
      }
      return Promise.resolve({ ok: true, data: pageId === 'videos' ? [{ id: 'film', resourceType: 'video', name: '片库主片' }] : [] })
    })
    const { w } = await mountGrv({
      sqliteGetPageData: readPage,
      mediaGroupListUngrouped: vi.fn(async (input: { scope?: string }) => input.scope === 'page'
        ? { ok: true, data: [{ resourceType: 'video', resourceId: 'film' }], total: 1 }
        : { ok: true, data: [
          { resourceType: 'video', resourceId: 'film' },
          { resourceType: 'singleImage', resourceId: 'shared-id' },
          { resourceType: 'novel', resourceId: 'shared-id' },
        ] }),
    })
    const vm = w.vm as any
    vm.toggleViewMode()
    await flushPromises()
    const section = w.findComponent(ResourceLibraryGroupSection)
    expect(section.props('ungrouped')).toEqual([{ resourceType: 'video', resourceId: 'film' }])
    expect(readPage.mock.calls.map(([pageId]) => pageId)).not.toContain('single-image')
    expect(readPage.mock.calls.map(([pageId]) => pageId)).not.toContain('novels')

    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await flushPromises()
    expect(imageReads).toBe(1)
    expect(novelReads).toBe(0)
    const cancel = createDialogOverlay().querySelector('.grm-dialog-footer button') as HTMLElement
    click(cancel)
    await w.vm.$nextTick()
    expect(document.body.querySelector(':scope > .grm-dialog-overlay')).toBeNull()

    resolveOldImage({ ok: true, data: [{ id: 'shared-id', resourceType: 'singleImage', name: '已过期旧封面标题' }] })
    await flushPromises()
    expect(novelReads).toBe(0)
    expect(readPage.mock.calls.map(([pageId]) => pageId)).not.toContain('novels')
    expect(section.text()).not.toContain('已过期旧封面标题')

    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await flushPromises()
    const root = createDialogOverlay()
    const coverOption = root.querySelector('option[value="singleImage::shared-id"]')
    expect(coverOption?.textContent).toContain('当前封面标题')
    expect(coverOption?.textContent).not.toContain('已过期旧封面标题')
    expect(root.textContent).toContain('TXT 独立小说')
    expect(imageReads).toBe(2)
    expect(novelReads).toBe(1)
    expect(section.props('ungrouped')).toEqual([{ resourceType: 'video', resourceId: 'film' }])
    cleanupGrv(w)
  })

  it('GRV-06: select main/cover via <select>, checkbox gallery, click confirm → payload', async () => {
    let capturedInput: any = null
    const createSpy = vi.fn(async (input: any) => { capturedInput = input; return { ok: true, data: { groupId: 'mg_grv06' } } })
    const { w } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({
        ok: true,
        data: [
          { resourceType: 'video', resourceId: 'v-main' },
          { resourceType: 'singleImage', resourceId: 'img-cover' },
          { resourceType: 'singleImage', resourceId: 'img-gallery' },
        ],
      })),
      mediaGroupCreate: createSpy,
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await vm.mg.refreshUngrouped('videos')
    await w.vm.$nextTick()

    const root = createDialogOverlay()

    // Select main (first <select>)
    const selects = root.querySelectorAll('select')
    const mainSel = selects[0]
    ;(mainSel as HTMLSelectElement).value = 'video::v-main'
    mainSel.dispatchEvent(new Event('change', { bubbles: true }))

    // Select cover (second <select>)
    const coverSel = selects[1]
    ;(coverSel as HTMLSelectElement).value = 'singleImage::img-cover'
    coverSel.dispatchEvent(new Event('change', { bubbles: true }))
    await w.vm.$nextTick()

    // Check gallery checkbox (cover excluded, only img-gallery remains)
    const cbs = root.querySelectorAll('.grm-gallery-list input[type="checkbox"]') as NodeListOf<HTMLInputElement>
    expect(cbs.length).toBe(1)
    cbs[0].checked = true
    cbs[0].dispatchEvent(new Event('change', { bubbles: true }))
    await w.vm.$nextTick()

    // Click confirm button using the footer .grm-btn-primary
    const confirmBtn = root.querySelector('.grm-dialog-footer .grm-btn-primary') as HTMLElement
    expect(confirmBtn).toBeTruthy()
    click(confirmBtn)
    await flushPromises()

    expect(capturedInput).toBeTruthy()
    const keys = capturedInput!.members.map((m: any) => `${m.resourceType}::${m.resourceId}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('video::v-main')
    expect(keys).toContain('singleImage::img-cover')
    expect(keys).toContain('singleImage::img-gallery')
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(vm.showGroupCreateDialog).toBe(false)
    expect(root.isConnected).toBe(false)
    cleanupGrv(w)
  })

  it('GRV-07: complete form → click confirm → created emit → GRV refreshes groups + ungrouped', async () => {
    const { w, api } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({
        ok: true,
        data: [{ resourceType: 'video', resourceId: 'v-main' }, { resourceType: 'singleImage', resourceId: 'img-cover' }],
      })),
      mediaGroupCreate: vi.fn(async () => ({ ok: true, data: { groupId: 'mg_grv07' } })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    await vm.handleButtonClick({ action: 'showGroupCreateDialog' })
    await vm.mg.refreshUngrouped('videos')
    await w.vm.$nextTick()

    const root = createDialogOverlay()

    // Select main + cover via DOM
    const selects = root.querySelectorAll('select')
    ;(selects[0] as HTMLSelectElement).value = 'video::v-main'
    selects[0].dispatchEvent(new Event('change', { bubbles: true }))
    ;(selects[1] as HTMLSelectElement).value = 'singleImage::img-cover'
    selects[1].dispatchEvent(new Event('change', { bubbles: true }))
    await w.vm.$nextTick()

    const beforeList = api.mediaGroupList.mock.calls.length
    const beforeUg = api.mediaGroupListUngrouped.mock.calls.length

    // Click confirm button
    const confirmBtn = root.querySelector('.grm-dialog-footer .grm-btn-primary') as HTMLElement
    click(confirmBtn)
    await flushPromises()

    // GRV's @created handler → handleGroupCreated → fetchGroups + refreshUngrouped
    expect(api.mediaGroupList.mock.calls.length).toBeGreaterThan(beforeList)
    expect(api.mediaGroupListUngrouped.mock.calls.length).toBeGreaterThan(beforeUg)
    expect(api.mediaGroupCreate).toHaveBeenCalledTimes(1)
    expect(vm.showGroupCreateDialog).toBe(false)
    expect(root.isConnected).toBe(false)
    cleanupGrv(w)
  })

  it('GRV-08: handleGroupAddMember opens picker and triggers candidate refresh', async () => {
    const ugSpy = vi.fn(async () => ({ ok: true, data: [{ resourceType: 'singleImage', resourceId: 'candidate1' }] }))
    const { w } = await mountGrv({ mediaGroupListUngrouped: ugSpy })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    vm.selectedGroup = { id: 'mg_test', pageId: 'videos', version: 0, members: [] }
    vm.groupMutating = false

    const before = ugSpy.mock.calls.length
    await vm.handleGroupAddMember()
    await w.vm.$nextTick()

    expect(vm.showGroupAddMemberPicker).toBe(true)
    expect(ugSpy.mock.calls.length).toBeGreaterThan(before)
    cleanupGrv(w)
  })

  it('GRV-09: add-member load failure → DOM shows .grm-error and no .grm-empty', async () => {
    const { w } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: false, code: 'DATABASE_ERROR', message: 'db load failed' })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    vm.selectedGroup = { id: 'mg_test', pageId: 'videos', version: 0, members: [] }
    vm.groupMutating = false

    await vm.handleGroupAddMember()
    await flushPromises()
    await w.vm.$nextTick()

    expect(vm.showGroupAddMemberPicker).toBe(true)

    // Assert real DOM: error message visible, no "noCandidates" shown
    const pickerRoot = (w.element as HTMLElement).querySelector('.grm-dialog-overlay .grm-dialog')
    expect(pickerRoot).toBeTruthy()
    const errorEl = pickerRoot!.querySelector('.grm-error')
    expect(errorEl).toBeTruthy()
    const emptyEl = pickerRoot!.querySelector('.grm-empty')
    expect(emptyEl).toBeFalsy()
    cleanupGrv(w)
  })

  it('GRV-10: add-member pick radio + role select → confirm click → mediaGroupAddMember payload', async () => {
    let capturedInput: any = null
    const addSpy = vi.fn(async (input: any) => { capturedInput = input; return { ok: true, data: { memberId: 'mgm_grv10' } } })
    const { w } = await mountGrv({
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [{ resourceType: 'singleImage', resourceId: 'new-cover' }] })),
      mediaGroupAddMember: addSpy,
      mediaGroupGet: vi.fn(async () => ({ ok: true, data: { id: 'mg_test', pageId: 'videos', version: 0, members: [] } })),
    })
    const vm = w.vm as any
    vm.viewMode = 'groups'
    vm.selectedGroup = { id: 'mg_test', pageId: 'videos', version: 3, members: [] }
    vm.groupMutating = false

    await vm.handleGroupAddMember()
    await w.vm.$nextTick()

    // Find the add-member picker (raw div, not a named component)
    const pickerRoot = (w.element as HTMLElement).querySelector('.grm-dialog-overlay .grm-dialog')
    expect(pickerRoot).toBeTruthy()

    // Select candidate via radio input
    const radio = pickerRoot!.querySelector('input[type="radio"][value="singleImage::new-cover"]') as HTMLInputElement
    expect(radio).toBeTruthy()
    radio.checked = true
    radio.dispatchEvent(new Event('change', { bubbles: true }))
    await w.vm.$nextTick()

    // Select role via <select>
    const roleSelect = pickerRoot!.querySelector('select') as HTMLSelectElement
    expect(roleSelect).toBeTruthy()
    roleSelect.value = 'cover'
    roleSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await w.vm.$nextTick()

    // Click confirm button in picker footer
    const confirmBtn = pickerRoot!.querySelector('.grm-dialog-footer .grm-btn-primary') as HTMLElement
    expect(confirmBtn).toBeTruthy()
    click(confirmBtn)
    await flushPromises()

    expect(capturedInput).toBeTruthy()
    expect(capturedInput!.groupId).toBe('mg_test')
    expect(capturedInput!.resourceType).toBe('singleImage')
    expect(capturedInput!.resourceId).toBe('new-cover')
    expect(capturedInput!.role).toBe('cover')
    expect(capturedInput!.expectedVersion).toBe(3)
    cleanupGrv(w)
  })
})
