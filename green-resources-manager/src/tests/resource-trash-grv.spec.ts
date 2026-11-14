import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick, toRaw } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { setLanguage } from '../locales'
import BaseView from '../components/BaseView.vue'
import MediaCard from '../components/MediaCard.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import confirmService from '../utils/ConfirmService'
import notify from '../utils/NotificationService.ts'

type PageType = 'Game' | 'Website' | 'Manga' | 'Video' | 'Audio'
type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }
type PageConfig = {
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: string[]
  type: string
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  sortOptions: Array<{ id: string; label: string; field: string; order: 'asc' }>
  emptyStateConfig: { icon: string; title: string; description: string; buttonText: string; buttonAction: string }
  filterConfig: unknown[]
  dialogConfig: { addTitle: string; editTitle: string; addButtonText: string; editButtonText: string }
  toolbarConfig: { items: unknown[] }
}

function makePageConfig(id: string, name: string, settingsKey: string, type: string): PageConfig {
  return {
    id,
    name,
    icon: '',
    description: '',
    settingsKey,
    defaultPageSize: 24,
    resourceTypes: [type],
    type,
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无数据', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [] },
  }
}

const PAGE_CONFIGS: Record<PageType, PageConfig> = {
  Website: makePageConfig('websites', '网站', 'websites', 'Website'),
  Game: makePageConfig('games', '游戏', 'games', 'Game'),
  Manga: makePageConfig('images', '漫画', 'image', 'Manga'),
  Video: makePageConfig('videos', '视频', 'videos', 'Video'),
  Audio: makePageConfig('audio', '音频', 'audio', 'Audio'),
}

const PAGE_FILES: Record<string, PageConfig> = {
  'configs/pages/WebsitePage.json': PAGE_CONFIGS.Website,
  'configs/pages/GamePage.json': PAGE_CONFIGS.Game,
  'configs/pages/ImagePage.json': PAGE_CONFIGS.Manga,
  'configs/pages/VideoPage.json': PAGE_CONFIGS.Video,
  'configs/pages/AudioPage.json': PAGE_CONFIGS.Audio,
}

const PAGE_ORDER = [
  { fileName: 'WebsitePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'GamePage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'ImagePage.json', order: 3, isDefault: true, isHidden: false },
  { fileName: 'VideoPage.json', order: 4, isDefault: true, isHidden: false },
  { fileName: 'AudioPage.json', order: 5, isDefault: true, isHidden: false },
]

const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

function simpleStub(template = '<div><slot /></div>') {
  return { template }
}

const contextContentStub = {
  template: '<div data-testid="context-content"><slot name="extra" /></div>',
  props: ['selectedItem'],
  emits: ['action', 'group-member-select'],
}

function storageBinding(entryKind: 'file' | 'directory', relativePath: string) {
  return {
    version: 1,
    stableId: 'volser:TRASH-UI-QA-001',
    identitySource: 'volume-serial',
    identityReliable: true,
    relativePath,
    entryKind,
    originalDriveLetter: 'D:',
    volumeLabelHint: 'Synthetic Volume',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function gameRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: 'Game ' + id,
    description: '',
    tags: [],
    resourcePath: 'D:\\Library\\' + id + '.exe',
    resourceType: 'game',
    folderSize: 1,
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    fileExists: true,
    storageBinding: storageBinding('file', 'Library/' + id + '.exe'),
    ...extra,
  }
}

function websiteRow(id: string, resourcePath: string) {
  return {
    id,
    name: 'Website ' + id,
    description: '',
    tags: [],
    resourcePath,
    resourceType: 'website',
    visitedSessions: [],
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    storageBinding: null,
  }
}

function mangaDirectoryRow(id: string) {
  return {
    id,
    name: 'Manga ' + id,
    description: '',
    tags: [],
    resourcePath: 'D:\\Library\\' + id + '\\',
    resourceType: 'manga',
    currentPage: 0,
    visitedSessions: [],
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    fileExists: true,
    storageBinding: storageBinding('directory', 'Library/' + id),
  }
}

function videoFolderRow(id: string) {
  return {
    id,
    name: 'Video folder ' + id,
    description: '',
    tags: [],
    resourcePath: 'D:\\Library\\' + id,
    resourceType: 'videoFolder',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    fileExists: true,
    storageBinding: storageBinding('directory', 'Library/' + id),
  }
}

function audioFolderRow(id: string) {
  return {
    id,
    name: 'Audio folder ' + id,
    description: '',
    tags: [],
    resourcePath: 'D:\\Library\\' + id,
    resourceType: 'audioFolder',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    fileExists: true,
    storageBinding: storageBinding('directory', 'Library/' + id),
  }
}

const FILE_PREVIEW = {
  ok: true as const,
  previewToken: 'file-preview-token',
  targetPath: 'D:\\Resolved\\g1.exe',
  volume: { driveLetter: 'D:', label: 'Synthetic Volume', fileSystem: 'NTFS' },
  count: 1 as const,
  sizeBytes: 42,
  expiresAt: 1_800_000_000_000,
}

const FILE_COMMIT = {
  ok: true as const,
  targetPath: FILE_PREVIEW.targetPath,
  volume: FILE_PREVIEW.volume,
  count: 1 as const,
  sizeBytes: FILE_PREVIEW.sizeBytes,
}

const DIRECTORY_PREVIEW = {
  ok: true as const,
  targetKind: 'directory' as const,
  fileCount: 3,
  previewToken: 'directory-preview-token',
  targetPath: 'D:\\Resolved\\manga-owned',
  volume: { driveLetter: 'D:', label: 'Synthetic Volume', fileSystem: 'NTFS' },
  count: 1 as const,
  sizeBytes: 4096,
  expiresAt: 1_800_000_000_000,
}

const DIRECTORY_COMMIT = {
  ok: true as const,
  targetKind: 'directory' as const,
  fileCount: DIRECTORY_PREVIEW.fileCount,
  targetPath: DIRECTORY_PREVIEW.targetPath,
  volume: DIRECTORY_PREVIEW.volume,
  count: 1 as const,
  sizeBytes: DIRECTORY_PREVIEW.sizeBytes,
}

const DIRECTORY_RESOURCE_CASES: Array<{ pageType: PageType; row: Record<string, unknown>; id: string }> = [
  { pageType: 'Manga', row: mangaDirectoryRow('manga-folder'), id: 'manga-folder' },
  { pageType: 'Video', row: videoFolderRow('video-owned'), id: 'video-owned' },
  { pageType: 'Audio', row: audioFolderRow('audio-owned'), id: 'audio-owned' },
]

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function fieldValue(value: unknown) {
  if (value !== null && typeof value === 'object' && 'value' in value) {
    return (value as { value: unknown }).value
  }
  return value
}

function resourceById(wrapper: VueWrapper, id: string): BaseResources {
  const items = (wrapper.vm as any).items as BaseResources[]
  const resource = items.find(item => String(BaseResources.extractPrimitiveValue(item.id)) === id)
  if (!resource) throw new Error('Loaded resource is missing: ' + id)
  return resource
}

function flattenItems(items: MenuItem[]): MenuItem[] {
  return items.flatMap(item => [item, ...(item.children ? flattenItems(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('The real resource context menu is not open')
  return menu.props('menuItems') as MenuItem[]
}

async function openResourceMenu(wrapper: VueWrapper, resource: BaseResources): Promise<MenuItem[]> {
  const menu = wrapper.findComponent(FunContextMenu)
  if (menu.exists() && menu.props('visible')) {
    const baseView = wrapper.findComponent(BaseView)
    if (baseView.exists()) (baseView.vm as any).closeContextMenu()
    await nextTick()
  }
  const card = wrapper.findAllComponents(MediaCard)
    .find(candidate => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error('No real MediaCard was rendered for ' + BaseResources.extractPrimitiveValue(resource.id))
  await card.trigger('contextmenu', { button: 2, clientX: 120, clientY: 160 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

function menuRowByLabel(label: string): HTMLElement | undefined {
  return Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find(element => element.querySelector('.fun-context-label')?.textContent === label)
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const item = flattenItems(menuItemsOf(wrapper)).find(candidate => candidate.key === key)
  if (!item) throw new Error('Real context menu does not contain ' + key)
  const row = menuRowByLabel(item.label)
  if (!row) throw new Error('Rendered context menu entry is missing: ' + item.label)
  row.click()
  await nextTick()
  await flushPromises()
}

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        home: { favoriteToggleOff: '收藏', favoriteToggleOn: '取消收藏' },
        categories: {
          contextMenu: { manage: '管理分类', batchAdd: '批量增加分类', batchRemove: '批量移出分类' },
          picker: { skippedInvalid: '跳过无效资源：{count}' },
        },
        common: { detail: { rightEmptyHint: '选择资源查看详情' } },
      },
    },
  })
}

let GenericResourceView: typeof import('../components/GenericResourceView.vue')['default']
function readPageConfig(path: string) {
  if (path === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
  const config = PAGE_FILES[path]
  return config ? { success: true, data: config } : { success: false, error: 'not found' }
}

async function mountResourcePage(options: {
  pageType: PageType
  rows: Array<Record<string, unknown>>
  trashApi?: boolean
}) {
  const pageConfig = PAGE_CONFIGS[options.pageType]
  const pageRows = new Map<string, Array<Record<string, unknown>>>([
    [pageConfig.id, structuredClone(options.rows)],
  ])
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (path: string) => readPageConfig(path)),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    sqliteGetPageData: vi.fn(async (pageId: string) => ({
      ok: true,
      data: structuredClone(pageRows.get(pageId) ?? []),
    })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async (_binding: unknown, path?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: path ?? null,
      binding: null,
    })),
    listImageFiles: vi.fn(async (path: string) => ({ success: true, files: [path + '\\page-01.jpg'] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: ['page-01.jpg'] })),
    getResourceOpenWithOptions: vi.fn(async () => ({
      success: true,
      defaultChoice: { mode: 'system' },
      effectiveChoice: { mode: 'system' },
      programs: [],
      legacy: false,
    })),
    openResourceWith: vi.fn(async () => ({ success: true, disposition: 'external', mode: 'system' })),
    openExternal: vi.fn(async () => ({ success: true })),
    showNotification: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async (filePath: string) => {
      const path = filePath.toLowerCase().replace(/[\\/]+$/, '')
      const isDirectory = path.endsWith('\\manga-owned') || path.endsWith('\\video-owned') || path.endsWith('\\audio-owned')
      return { success: true, isFile: !isDirectory, isDirectory, size: isDirectory ? 4096 : 42 }
    }),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'trash-ui-activity' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  if (options.trashApi !== false) {
    api.resourceTrashPreview = vi.fn(async () => FILE_PREVIEW)
    api.resourceTrashCommit = vi.fn(async () => FILE_COMMIT)
  }
  Object.assign(window, { electronAPI: api })

  const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/websites', name: 'websites', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push('/' + pageConfig.id)
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: pageConfig.type, pageConfig },
    global: {
      plugins: [router, createTestI18n(), pinia],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: {
          props: ['pageId', 'pageType'],
          setup() { return { closePanel: vi.fn() } },
          template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" :closePanel="closePanel" /></div>',
        },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: contextContentStub,
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        FilterSidebar: simpleStub(),
        AppIcon: simpleStub('<span />'),
        'fun-card': {
          name: 'FunCard',
          emits: ['click', 'contextmenu'],
          template: '<div @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
        },
        'fun-tag': simpleStub('<span />'),
        AlbumPagesGrid: simpleStub(),
        ComicViewer: simpleStub(),
        PdfReader: simpleStub(),
        TextReader: simpleStub(),
        EbookReader: simpleStub(),
        ContentView: simpleStub(),
        PathUpdateDialog: simpleStub(),
        ScraperUpdateDialog: simpleStub(),
        ResourceFolderEditDialog: simpleStub(),
        ExpandableResourceFolderCard: simpleStub(),
        FolderChildrenGrid: simpleStub(),
        FolderTreeChildren: simpleStub(),
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
        ResourceOpenWithDialog: simpleStub(),
        ResourcesEditDialog: simpleStub(),
        BatchAddTagDialog: simpleStub(),
        BatchDeleteTagDialog: simpleStub(),
        BatchDeleteConfirmDialog: simpleStub(),
        CategoryPickerDialog: simpleStub(),
        BookmarkImportDialog: simpleStub(),
        GroupCreateDialog: simpleStub(),
        GroupMergeConfirmDialog: simpleStub(),
        GroupSplitDialog: simpleStub(),
        MediaGroupDetailPanel: simpleStub(),
        RecommendationSection: simpleStub(),
      },
    },
    attachTo: document.body,
  })
  wrappers.add(wrapper)
  await vi.waitFor(() => expect(api.sqliteGetPageData).toHaveBeenCalledWith(pageConfig.id))
  await flushPromises()
  await nextTick()
  return { wrapper, api, pageConfig }
}

beforeAll(async () => {
  setLanguage('zh-CN')
  const bridge = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { readJsonFile: async (path: string) => readPageConfig(path) },
  })
  try {
    GenericResourceView = (await import('../components/GenericResourceView.vue')).default
    const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader.ts')
    await pageConfigLoader.ready()
  } finally {
    if (bridge) Object.defineProperty(window, 'electronAPI', bridge)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}, 15000)

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
  setActivePinia(createPinia())
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  await nextTick()
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

describe('GenericResourceView Recycle Bin action', () => {
  it('previews one persisted file, confirms the resolved target with Cancel focused, then commits only its token', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1'), gameRow('g2')] })
    const vm = mounted.wrapper.vm as any
    const resource = resourceById(mounted.wrapper, 'g1')
    const pendingScan = deferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    let recycled = false
    mounted.api.resourceTrashCommit.mockImplementation(async () => {
      recycled = true
      return FILE_COMMIT
    })
    const resolver = mounted.api.resolveResourcePath
    resolver.mockImplementation(async (_binding: unknown, path?: string) => {
      if (recycled && path?.endsWith('g1.exe')) return { success: true, status: 'RESOURCE_NOT_FOUND' }
      return { success: true, status: 'AVAILABLE', resolvedPath: path }
    })
    resolver.mockImplementationOnce(() => pendingScan.promise)
    const check = vm.checkFileExistence()
    const saveCallsBefore = mounted.api.sqliteSavePageResources.mock.calls.length
    const deleteCallsBefore = mounted.api.sqliteDeleteResource.mock.calls.length
    const menu = await openResourceMenu(mounted.wrapper, resource)
    const recordAction = menu.find(entry => entry.key === 'remove' || entry.key === 'delete')
    expect(recordAction?.label).toBe('移除管理记录')
    expect(menu.some(entry => entry.key === 'resource-trash')).toBe(true)

    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')
    await clickMenuKey(mounted.wrapper, 'resource-trash')
    pendingScan.resolve({ success: true, status: 'AVAILABLE', resolvedPath: FILE_PREVIEW.targetPath })
    await check

    expect(mounted.api.resourceTrashPreview).toHaveBeenCalledExactlyOnceWith({
      resourceRef: { resourceType: 'game', resourceId: 'g1' },
    })
    const [message, title, defaultCancel] = confirmation.mock.calls[0]
    expect(title).toBe('移至回收站？')
    expect(defaultCancel).toBe(true)
    expect(message).toContain('D:\\Resolved\\g1.exe')
    expect(message).toContain('D: Synthetic Volume (NTFS)')
    expect(message).toContain('数量：1')
    expect(message).toContain('42 字节')
    expect(message).toContain('管理记录会保留')
    expect(mounted.api.resourceTrashCommit).toHaveBeenCalledExactlyOnceWith({ previewToken: 'file-preview-token' })
    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(saveCallsBefore)
    expect(mounted.api.sqliteDeleteResource).toHaveBeenCalledTimes(deleteCallsBefore)
    expect(vm.items.some((item: BaseResources) => String(BaseResources.extractPrimitiveValue(item.id)) === 'g1')).toBe(true)
    expect(fieldValue(resource.fileExists)).toBe(false)
    expect(toast).toHaveBeenCalledWith('success', '文件已移至回收站', expect.stringContaining('管理记录仍然保留'))
  })

  it('keeps the file and library record when confirmation is cancelled', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1')] })
    const resource = resourceById(mounted.wrapper, 'g1')
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(false)
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')

    expect(mounted.api.resourceTrashPreview).toHaveBeenCalledTimes(1)
    expect(confirmation).toHaveBeenCalledTimes(1)
    expect(mounted.api.resourceTrashCommit).not.toHaveBeenCalled()
    expect(mounted.api.sqliteDeleteResource).not.toHaveBeenCalled()
    expect((mounted.wrapper.vm as any).items.some((item: BaseResources) =>
      String(BaseResources.extractPrimitiveValue(item.id)) === 'g1',
    )).toBe(true)
  })

  it('does not expose recycle-bin actions when the optional bridge is incomplete', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1')], trashApi: false })
    const resource = resourceById(mounted.wrapper, 'g1')
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(flattenItems(menu).some(entry => entry.key === 'resource-trash')).toBe(false)
  })

  it('uses the Website page for local shortcuts and excludes remote websites', async () => {
    const mounted = await mountResourcePage({
      pageType: 'Website',
      rows: [
        websiteRow('local-url', 'D:\\Sites\\local.url'),
        websiteRow('local-html', 'D:\\Sites\\local-page.html'),
        websiteRow('remote', 'https://example.test/'),
      ],
    })
    const localUrl = resourceById(mounted.wrapper, 'local-url')
    const localHtml = resourceById(mounted.wrapper, 'local-html')
    const remote = resourceById(mounted.wrapper, 'remote')
    expect((await openResourceMenu(mounted.wrapper, localUrl)).some(entry => entry.key === 'resource-trash')).toBe(true)
    expect((await openResourceMenu(mounted.wrapper, localHtml)).some(entry => entry.key === 'resource-trash')).toBe(true)
    expect((await openResourceMenu(mounted.wrapper, remote)).some(entry => entry.key === 'resource-trash')).toBe(false)
  })

  it('does not expose a directory target for an unsupported resource type', async () => {
    const mounted = await mountResourcePage({
      pageType: 'Game',
      rows: [gameRow('game-directory', {
        resourcePath: 'D:\\Library\\game-directory\\',
        storageBinding: storageBinding('directory', 'Library/game-directory'),
      })],
    })
    const resource = resourceById(mounted.wrapper, 'game-directory')
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(flattenItems(menu).some(entry => entry.key === 'resource-trash')).toBe(false)
  })

  it.each(DIRECTORY_RESOURCE_CASES)('offers directory recycling for the registered $pageType resource page', async ({ pageType, row, id }) => {
    const mounted = await mountResourcePage({ pageType, rows: [row] })
    const resource = resourceById(mounted.wrapper, id)
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(menu.some(entry => entry.key === 'resource-trash')).toBe(true)
  })

  it('keeps bulk removal in record-only mode', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1')] })
    const vm = mounted.wrapper.vm as any
    vm.isMultiSelectMode = true
    await nextTick()
    const resource = resourceById(mounted.wrapper, 'g1')
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(menu.some(entry => entry.key === 'batchDelete')).toBe(true)
    expect(flattenItems(menu).some(entry => entry.key === 'resource-trash')).toBe(false)
  })

  it.each([
    ['DIRECTORY_TARGET', '该资源类型或保存的存储信息'],
    ['VOLUME_UNAVAILABLE', '文件所在卷缺失'],
    ['PREVIEW_STALE', '文件或存储位置已变化'],
  ])('shows localized feedback for preview failure %s', async (code, expectedMessage) => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1')] })
    const resource = resourceById(mounted.wrapper, 'g1')
    mounted.api.resourceTrashPreview.mockResolvedValueOnce({ ok: false, code })
    const toast = vi.spyOn(notify, 'toast')
    const confirmation = vi.spyOn(confirmService, 'confirm')
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')

    expect(toast).toHaveBeenCalledWith('error', '无法移至回收站', expect.stringContaining(expectedMessage))
    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.resourceTrashCommit).not.toHaveBeenCalled()
  })

  it('localizes directory scan-limit feedback without asking for confirmation', async () => {
    const mounted = await mountResourcePage({ pageType: 'Manga', rows: [mangaDirectoryRow('manga-owned')] })
    const resource = resourceById(mounted.wrapper, 'manga-owned')
    mounted.api.resourceTrashPreview.mockResolvedValueOnce({ ok: false, code: 'DIRECTORY_SCAN_LIMIT' })
    const toast = vi.spyOn(notify, 'toast')
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')

    expect(toast).toHaveBeenCalledWith(
      'error',
      '无法移至回收站',
      expect.stringContaining('无法完整扫描文件夹'),
    )
    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.resourceTrashCommit).not.toHaveBeenCalled()
  })

  it('explains an expired confirmation token without removing the library record', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1')] })
    const resource = resourceById(mounted.wrapper, 'g1')
    mounted.api.resourceTrashCommit.mockResolvedValueOnce({ ok: false, code: 'TOKEN_EXPIRED' })
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')

    expect(toast).toHaveBeenCalledWith('error', '无法移至回收站', expect.stringContaining('确认已过期'))
    expect(mounted.api.resourceTrashCommit).toHaveBeenCalledWith({ previewToken: 'file-preview-token' })
    expect((mounted.wrapper.vm as any).items.some((item: BaseResources) =>
      String(BaseResources.extractPrimitiveValue(item.id)) === 'g1',
    )).toBe(true)
  })

  it('does not open confirmation if the card leaves the page scope during preview', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1'), gameRow('g2')] })
    const vm = mounted.wrapper.vm as any
    const resource = resourceById(mounted.wrapper, 'g1')
    const preview = deferred<typeof FILE_PREVIEW>()
    mounted.api.resourceTrashPreview.mockReturnValueOnce(preview.promise)
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')
    expect(mounted.api.resourceTrashPreview).toHaveBeenCalledTimes(1)
    vm.items.splice(vm.items.indexOf(resource), 1)
    preview.resolve(FILE_PREVIEW)
    await flushPromises()

    expect(confirmation).not.toHaveBeenCalled()
    expect(mounted.api.resourceTrashCommit).not.toHaveBeenCalled()
  })

  it('does not commit if the card leaves the page scope while confirmation is open', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1'), gameRow('g2')] })
    const vm = mounted.wrapper.vm as any
    const resource = resourceById(mounted.wrapper, 'g1')
    const deferredConfirmation = deferred<boolean>()
    const confirmation = vi.spyOn(confirmService, 'confirm').mockImplementation(() => deferredConfirmation.promise)
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')
    await vi.waitFor(() => expect(confirmation).toHaveBeenCalledTimes(1))
    vm.items.splice(vm.items.indexOf(resource), 1)
    deferredConfirmation.resolve(true)
    await flushPromises()

    expect(mounted.api.resourceTrashCommit).not.toHaveBeenCalled()
  })

  it('does not refresh a stale card if the scope changes while commit is pending', async () => {
    const mounted = await mountResourcePage({ pageType: 'Game', rows: [gameRow('g1'), gameRow('g2')] })
    const vm = mounted.wrapper.vm as any
    const resource = resourceById(mounted.wrapper, 'g1')
    const deferredCommit = deferred<typeof FILE_COMMIT>()
    mounted.api.resourceTrashCommit.mockReturnValueOnce(deferredCommit.promise)
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const fileExists = resource.fileExists
    if (fileExists && typeof fileExists === 'object' && 'value' in fileExists) fileExists.value = true
    else (resource as any).fileExists = true
    await openResourceMenu(mounted.wrapper, resource)

    await clickMenuKey(mounted.wrapper, 'resource-trash')
    await vi.waitFor(() => expect(mounted.api.resourceTrashCommit).toHaveBeenCalledTimes(1))
    vm.items.splice(vm.items.indexOf(resource), 1)
    deferredCommit.resolve(FILE_COMMIT)
    await flushPromises()

    expect(fieldValue(resource.fileExists)).toBe(true)
    expect(mounted.api.sqliteDeleteResource).not.toHaveBeenCalled()
  })

  it.each([
    { pageType: 'Manga' as const, row: mangaDirectoryRow('manga-folder'), id: 'manga-folder' },
    { pageType: 'Video' as const, row: videoFolderRow('video-owned'), id: 'video-owned' },
    { pageType: 'Audio' as const, row: audioFolderRow('audio-owned'), id: 'audio-owned' },
  ])('offers the directory action only on its registered page for $pageType', async ({ pageType, row, id }) => {
    const mounted = await mountResourcePage({ pageType, rows: [row] })
    const resource = resourceById(mounted.wrapper, id)
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(menu.some(entry => entry.key === 'resource-trash')).toBe(true)
  })

  it('confirms and commits one persisted manga directory with its previewed file count and total size', async () => {
    const mounted = await mountResourcePage({ pageType: 'Manga', rows: [mangaDirectoryRow('manga-owned')] })
    const resource = resourceById(mounted.wrapper, 'manga-owned')
    mounted.api.resourceTrashPreview.mockResolvedValueOnce(DIRECTORY_PREVIEW)
    mounted.api.resourceTrashCommit.mockResolvedValueOnce(DIRECTORY_COMMIT)
    const confirmation = vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const toast = vi.spyOn(notify, 'toast')
    const savesBefore = mounted.api.sqliteSavePageResources.mock.calls.length
    const deletesBefore = mounted.api.sqliteDeleteResource.mock.calls.length
    const menu = await openResourceMenu(mounted.wrapper, resource)
    expect(menu.some(entry => entry.key === 'resource-trash')).toBe(true)

    await clickMenuKey(mounted.wrapper, 'resource-trash')

    expect(mounted.api.resourceTrashPreview).toHaveBeenCalledExactlyOnceWith({
      resourceRef: { resourceType: 'manga', resourceId: 'manga-owned' },
    })
    const [message, title, defaultCancel] = confirmation.mock.calls[0]
    expect(title).toBe('将文件夹移至回收站？')
    expect(defaultCancel).toBe(true)
    expect(message).toContain('D:\\Resolved\\manga-owned')
    expect(message).toContain('D: Synthetic Volume (NTFS)')
    expect(message).toContain('目标数量：1 个文件夹')
    expect(message).toContain('其中文件数：3')
    expect(message).toContain('总大小：4096 字节')
    expect(message).toContain('整个顶层文件夹')
    expect(message).toContain('管理记录会保留')
    expect(mounted.api.resourceTrashCommit).toHaveBeenCalledExactlyOnceWith({
      previewToken: 'directory-preview-token',
    })
    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(savesBefore)
    expect(mounted.api.sqliteDeleteResource).toHaveBeenCalledTimes(deletesBefore)
    expect((mounted.wrapper.vm as any).items.some((item: BaseResources) =>
      String(BaseResources.extractPrimitiveValue(item.id)) === 'manga-owned',
    )).toBe(true)
    expect(fieldValue(resource.fileExists)).toBe(false)
    expect(toast).toHaveBeenCalledWith(
      'success',
      '文件夹已移至回收站',
      expect.stringContaining('整个顶层文件夹已移至回收站'),
    )
  })
})
