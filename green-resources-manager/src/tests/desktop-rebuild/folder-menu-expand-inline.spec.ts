import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import type GenericResourceViewComponent from '../../components/GenericResourceView.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import ExpandableResourceFolderCard from '../../components/ExpandableResourceFolderCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import MediaCard from '../../components/MediaCard.vue'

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

function makePageConfig(): PageConfig {
  return {
    id: 'games',
    name: '游戏',
    icon: '',
    description: '',
    settingsKey: 'games',
    defaultPageSize: 24,
    resourceTypes: ['Game'],
    type: 'Game',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [] },
  }
}

const GAME_PAGE = makePageConfig()
const AUDIO_PAGE = { ...GAME_PAGE, id: 'audio', name: '音频', settingsKey: 'audio', resourceTypes: ['Audio'], type: 'Audio' }
const ANIME_PAGE = { ...GAME_PAGE, id: 'anime-series', name: '番剧', settingsKey: 'anime-series', resourceTypes: ['Anime'], type: 'Anime' }
const PAGE_ORDER = [
  { fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'AudioPage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'AnimePage.json', order: 3, isDefault: true, isHidden: false },
]

function simpleStub(template = '<div />') {
  return { template }
}

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

function makeResource(typeKey: 'Game' | 'Novel', id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  const raw = {
    id,
    name: `QA-${typeKey}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}${typeKey === 'Novel' ? '.epub' : '.exe'}`,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }
  return descriptor.resourceClass.fromJSON(raw) as BaseResources
}

function makeRawResource(typeKey: 'Game' | 'Novel', id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  return {
    id,
    name: `QA-${typeKey}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}${typeKey === 'Novel' ? '.epub' : '.exe'}`,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }
}

function cloneRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function menuItemDom(label: string): HTMLElement {
  const element = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((candidate) => candidate.querySelector('.fun-context-label')?.textContent === label)
  if (!element) throw new Error(`Rendered context-menu row is missing: ${label}`)
  return element
}

function expandableFolderCard(wrapper: VueWrapper, folderId: string) {
  const card = wrapper.findAllComponents(ExpandableResourceFolderCard).find((candidate) =>
    String(candidate.props('folder')?.id) === folderId,
  )
  if (!card) throw new Error(`No real folder card was rendered for ${folderId}`)
  return card
}

async function openFolderMenu(wrapper: VueWrapper, folderId: string): Promise<MenuItem[]> {
  await expandableFolderCard(wrapper, folderId).trigger('contextmenu', { button: 2, clientX: 140, clientY: 180 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

async function clickInlineExpand(): Promise<void> {
  menuItemDom('在当前页展开').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

function resourceCardFor(wrapper: VueWrapper, resourceId: string) {
  const container = wrapper.find(`.folder-tree-children [data-resource-id="${resourceId}"]`)
  if (!container.exists()) throw new Error(`Visible folder-tree resource is missing: ${resourceId}`)
  const card = wrapper.findAllComponents(MediaCard).find((candidate) => container.element.contains(candidate.element))
  if (!card) throw new Error(`No MediaCard is rendered for folder-tree resource ${resourceId}`)
  return card
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

type FolderFixture = {
  wrapper: VueWrapper<InstanceType<typeof GenericResourceViewComponent>>
  api: Record<string, any>
  setFolderRows: (rows: Array<Record<string, unknown>>) => void
  deferFolderLoad: (
    folderId: string | null,
    resources?: Deferred<{ ok: true; data: Array<Record<string, unknown>> }> | null,
    folders?: Deferred<{ ok: true; data: Array<Record<string, unknown>> }> | null,
  ) => void
  emitFoldersChanged: (payload: Record<string, unknown>) => void
}

const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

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

async function mountGrv(options: {
  folderRows: Array<Record<string, unknown>>
  resourcesByFolder: Record<string, Array<Record<string, unknown>>>
  childFoldersByParent: Record<string, Array<Record<string, unknown>>>
}): Promise<FolderFixture> {
  let folderRows = cloneRows(options.folderRows)
  const resourcesByFolder = options.resourcesByFolder
  const childFoldersByParent = options.childFoldersByParent
  let deferFolderId: string | null = null
  let folderResourceDeferred: Deferred<{ ok: true; data: Array<Record<string, unknown>> }> | null = null
  let childFolderDeferred: Deferred<{ ok: true; data: Array<Record<string, unknown>> }> | null = null
  let foldersChangedHandler: ((payload: Record<string, unknown>) => void) | null = null
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE }
      if (filePath === 'configs/pages/AudioPage.json') return { success: true, data: AUDIO_PAGE }
      if (filePath === 'configs/pages/AnimePage.json') return { success: true, data: ANIME_PAGE }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: cloneRows(folderRows) })),
    folderChildren: vi.fn(async ({ folderId }: { folderId: string }) => {
      if (folderId === deferFolderId && folderResourceDeferred) return folderResourceDeferred.promise
      return { ok: true, data: cloneRows(resourcesByFolder[folderId] ?? []) }
    }),
    folderTreeChildren: vi.fn(async ({ pageId, parentFolderId }: { pageId: string; parentFolderId: string }) => {
      if (parentFolderId === deferFolderId && childFolderDeferred) return childFolderDeferred.promise
      if (pageId !== 'games') return { ok: true, data: [] }
      return { ok: true, data: cloneRows(childFoldersByParent[parentFolderId] ?? []) }
    }),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\QA\\resolved' })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-owned' } })),
    onFoldersChanged: vi.fn((handler: (payload: Record<string, unknown>) => void) => {
      foldersChangedHandler = handler
      return () => { foldersChangedHandler = null }
    }),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/GenericResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/anime-series', name: 'anime-series', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push('/games')
  await router.isReady()
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        home: { favoriteToggleOff: '收藏', favoriteToggleOn: '取消收藏' },
        categories: {
          contextMenu: { manage: '管理分类', batchAdd: '批量添加分类', batchRemove: '批量移出分类' },
          picker: { skippedInvalid: '跳过无效资源：{count}' },
        },
        common: {
          detail: { rightEmptyHint: '选择资源查看详情' },
          folders: { tree: {
            childCount: '{count} 个子项',
            expanded: '已展开',
            clickToExpand: '点击展开',
            empty: '暂无子项',
            loadMore: '加载更多 {count}',
            loading: '加载中',
            openInNewWindow: '在新窗口打开',
            expandInline: '在当前页展开',
            createSubfolder: '新建子文件夹',
            moveTo: '移动到',
            editFolder: '编辑文件夹',
            setCover: '设置封面',
            deleteFolder: '删除文件夹',
          } },
        },
      },
    },
  })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: {
      plugins: [router, i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: simpleStub(),
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        FilterSidebar: simpleStub(),
        AppIcon: simpleStub('<span />'),
        'fun-card': FunCardStub,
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
        ExpandableResourceFolderCard: false,
        FolderChildrenGrid: simpleStub(),
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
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
  await flushPromises()
  await nextTick()
  return {
    wrapper,
    api,
    setFolderRows(rows) { folderRows = cloneRows(rows) },
    deferFolderLoad(folderId, resources = null, folders = null) {
      deferFolderId = folderId
      folderResourceDeferred = resources
      childFolderDeferred = folders
    },
    emitFoldersChanged(payload) {
      if (!foldersChangedHandler) throw new Error('Folder change listener was not registered')
      foldersChangedHandler(payload)
    },
  }
}

describe('folder context-menu inline expansion owner', () => {
  it('reuses typed root owners across fresh folder rows with linear ID reads', async () => {
    const { wrapper } = await mountGrv({ folderRows: [], resourcesByFolder: {}, childFoldersByParent: {} })
    const rootCount = 64
    const childCount = 24
    const roots = Array.from({ length: rootCount }, (_, index) => makeResource('Game', 'indexed-' + index))
    const differentType = makeResource('Novel', 'indexed-' + (rootCount - 1))
    wrapper.vm.items.splice(0, wrapper.vm.items.length, differentType, ...roots)
    await flushPromises()
    await nextTick()

    // Count actual root identity reads only, excluding rendering and fixture creation.
    const rootIds = new Set(roots.map(item => toRaw(item.id)))
    const unwrap = BaseResources.extractPrimitiveValue
    let rootReads = 0
    vi.spyOn(BaseResources, 'extractPrimitiveValue').mockImplementation(value => {
      if (value && typeof value === 'object' && rootIds.has(toRaw(value))) rootReads++
      return unwrap(value)
    })
    const firstIndex = rootCount - childCount
    const children = Array.from({ length: childCount }, (_, index) => ({
      id: 'indexed-' + (firstIndex + index),
      resourceType: 'game',
    }))

    for (const [index, row] of children.entries()) {
      const resolved = wrapper.vm.getFolderTreeResourceInstance(row)
      expect(toRaw(resolved)).toBe(roots[firstIndex + index])
    }
    expect(rootReads).toBe(rootCount)
    for (const row of children) {
      expect(wrapper.vm.getFolderTreeResourceInstance({ ...row })?.id.value).toBe(row.id)
    }
    expect(rootReads).toBe(rootCount)
  }, 15000)


  it('opens real folder-card menus into the visible tree and keeps explicit expansion idempotent', async () => {
    const parent = {
      id: 'menu-folder-parent', name: 'QA parent folder', pageId: 'games', resourceType: 'game',
      parentFolderId: null, defaultOpenMode: 'window',
    }
    const nestedRoot = {
      id: 'menu-folder-nested-root', name: 'QA nested root folder', pageId: 'games', resourceType: 'game',
      parentFolderId: null, defaultOpenMode: 'window',
    }
    const nested = {
      id: 'menu-folder-nested', name: 'QA nested folder', pageId: 'games', resourceType: 'game',
      parentFolderId: nestedRoot.id, defaultOpenMode: 'window',
    }
    const directNovel = makeRawResource('Novel', 'menu-folder-direct-novel', {
      name: 'QA direct novel', parentFolderId: parent.id,
    })
    const nestedNovel = makeRawResource('Novel', 'menu-folder-nested-novel', {
      name: 'QA nested novel', parentFolderId: nested.id,
    })
    const mounted = await mountGrv({
      folderRows: [parent, nestedRoot],
      resourcesByFolder: { [parent.id]: [directNovel], [nestedRoot.id]: [], [nested.id]: [nestedNovel] },
      childFoldersByParent: { [parent.id]: [], [nestedRoot.id]: [nested], [nested.id]: [] },
    })
    const rootGame = makeResource('Game', 'menu-folder-root-game', { name: 'QA root game' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, rootGame)
    const originalRoot = toRaw(mounted.wrapper.vm.items[0])
    await flushPromises()
    await nextTick()

    const parentChildren = deferred<{ ok: true; data: Array<Record<string, unknown>> }>()
    const parentFolders = deferred<{ ok: true; data: Array<Record<string, unknown>> }>()
    // The initial folder-count query has settled. Defer only the tree load caused by this menu.
    mounted.api.folderChildren.mockClear()
    mounted.api.folderTreeChildren.mockClear()
    mounted.deferFolderLoad(parent.id, parentChildren, parentFolders)

    const menu = await openFolderMenu(mounted.wrapper, parent.id)
    expect(menu.map((item) => item.key)).toEqual(expect.arrayContaining(['openFolderInWindow', 'expandFolderInline']))
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(parent.id)).toBe(true)
    expect(mounted.api.openFolderWindow).not.toHaveBeenCalled()
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledTimes(1)
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: parent.id })
    expect(mounted.api.folderChildren).toHaveBeenCalledTimes(1)
    expect(mounted.api.folderChildren).toHaveBeenCalledWith({ folderId: parent.id })

    // Reopening while the first request is pending must neither collapse nor start another load.
    await openFolderMenu(mounted.wrapper, parent.id)
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(parent.id)).toBe(true)
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledTimes(1)
    expect(mounted.api.folderChildren).toHaveBeenCalledTimes(1)

    parentChildren.resolve({ ok: true, data: cloneRows([directNovel]) })
    parentFolders.resolve({ ok: true, data: [] })
    mounted.deferFolderLoad(null)
    await flushPromises()
    await nextTick()
    const directCard = resourceCardFor(mounted.wrapper, 'menu-folder-direct-novel')
    expect(directCard.props('item')).toBeInstanceOf(PRODUCTION_RESOURCE_CLASS_MAP.Novel.resourceClass)
    expect(directCard.get('.media-title').text()).toContain('QA direct novel')
    expect(mounted.wrapper.vm.folderTree.isExpanded(parent.id)).toBe(true)
    expect(toRaw(mounted.wrapper.vm.items[0])).toBe(originalRoot)
    expect(BaseResources.extractPrimitiveValue(mounted.wrapper.vm.items[0].resourceType)).toBe('game')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()

    // Once the first dispatch settles, a fresh menu intent remains a no-op while the folder is expanded.
    await openFolderMenu(mounted.wrapper, parent.id)
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(parent.id)).toBe(true)
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledTimes(1)
    expect(mounted.api.folderChildren).toHaveBeenCalledTimes(1)
    expect(resourceCardFor(mounted.wrapper, 'menu-folder-direct-novel').exists()).toBe(true)
    expect(mounted.api.openFolderWindow).not.toHaveBeenCalled()

    // A nested folder uses the same real menu and slot path, and its child is hydrated from its own cache.
    const nestedRootMenu = await openFolderMenu(mounted.wrapper, nestedRoot.id)
    expect(nestedRootMenu.map((item) => item.key)).toContain('expandFolderInline')
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(nestedRoot.id)).toBe(true)
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: nestedRoot.id })
    expect(mounted.api.folderChildren).toHaveBeenCalledWith({ folderId: nestedRoot.id })
    const nestedMenu = await openFolderMenu(mounted.wrapper, nested.id)
    expect(nestedMenu.map((item) => item.key)).toContain('expandFolderInline')
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(nested.id)).toBe(true)
    expect(mounted.api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: nested.id })
    expect(mounted.api.folderChildren).toHaveBeenCalledWith({ folderId: nested.id })
    const nestedCard = resourceCardFor(mounted.wrapper, 'menu-folder-nested-novel')
    expect(nestedCard.props('item')).toBeInstanceOf(PRODUCTION_RESOURCE_CLASS_MAP.Novel.resourceClass)
    expect(nestedCard.get('.media-title').text()).toContain('QA nested novel')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()

    // The explicit menu command stays inline even though ordinary folder clicks honor the window default.
    await expandableFolderCard(mounted.wrapper, parent.id).trigger('click')
    await flushPromises()
    expect(mounted.api.openFolderWindow).toHaveBeenCalledTimes(1)
    expect(mounted.api.openFolderWindow).toHaveBeenCalledWith({ folderId: parent.id })
    expect(mounted.wrapper.vm.folderTree.isExpanded(parent.id)).toBe(true)
  })

  it('rejects an old folder menu leaf after a same-id folder-list/cache refresh', async () => {
    const original = {
      id: 'menu-folder-stale', name: 'QA folder A', pageId: 'games', resourceType: 'game',
      parentFolderId: null, defaultOpenMode: 'window',
    }
    const replacement = { ...original, name: 'QA folder B' }
    const mounted = await mountGrv({
      folderRows: [original],
      resourcesByFolder: { [original.id]: [] },
      childFoldersByParent: { [original.id]: [] },
    })
    await flushPromises()
    await nextTick()
    const oldMenuFolder = expandableFolderCard(mounted.wrapper, original.id).props('folder')
    await openFolderMenu(mounted.wrapper, original.id)
    expect(menuItemsOf(mounted.wrapper).some((item) => item.key === 'expandFolderInline')).toBe(true)
    const baseView = mounted.wrapper.findComponent(BaseView)
    expect(toRaw((baseView.vm as any).selectedItem)).toBe(toRaw(oldMenuFolder))

    // Use the current page invalidation signal and the production folder-list loader to replace A with B.
    mounted.setFolderRows([replacement])
    mounted.emitFoldersChanged({ seq: 1, pageId: 'games', invalidateScope: 'page' })
    await mounted.wrapper.vm.loadFolders()
    await flushPromises()
    await nextTick()
    expect(mounted.wrapper.vm.folders).toHaveLength(1)
    expect(mounted.wrapper.vm.folders[0].name).toBe('QA folder B')
    expect(toRaw(mounted.wrapper.vm.folders[0])).not.toBe(toRaw(oldMenuFolder))
    expect(toRaw((baseView.vm as any).selectedItem)).toBe(toRaw(oldMenuFolder))

    mounted.api.folderTreeChildren.mockClear()
    mounted.api.folderChildren.mockClear()
    menuItemDom('在当前页展开').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    await flushPromises()
    expect(mounted.wrapper.vm.folderTree.isExpanded(original.id)).toBe(false)
    expect(mounted.api.folderTreeChildren).not.toHaveBeenCalled()
    expect(mounted.api.folderChildren).not.toHaveBeenCalled()
    expect(mounted.api.openFolderWindow).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps the existing error result visible and does not retry or invent child cards on repeated expand', async () => {
    const folder = {
      id: 'menu-folder-child-error', name: 'QA folder read error', pageId: 'games', resourceType: 'game',
      parentFolderId: null, defaultOpenMode: 'window',
    }
    const mounted = await mountGrv({
      folderRows: [folder],
      resourcesByFolder: { [folder.id]: [makeRawResource('Novel', 'never-loaded-child', { parentFolderId: folder.id })] },
      childFoldersByParent: { [folder.id]: [] },
    })
    await flushPromises()
    await nextTick()
    mounted.api.folderChildren.mockClear()
    mounted.api.folderTreeChildren.mockClear()
    mounted.api.folderChildren.mockImplementation(async ({ folderId }: { folderId: string }) =>
      folderId === folder.id ? { ok: false, message: 'QA child read failed' } : { ok: true, data: [] },
    )

    await openFolderMenu(mounted.wrapper, folder.id)
    await clickInlineExpand()
    await flushPromises()
    await nextTick()
    expect(mounted.wrapper.vm.folderTree.isExpanded(folder.id)).toBe(true)
    expect(mounted.api.folderChildren).toHaveBeenCalledTimes(1)
    expect(mounted.api.folderChildren).toHaveBeenCalledWith({ folderId: folder.id })
    expect(mounted.wrapper.find('.folder-tree-children .error-banner').text()).toContain('QA child read failed')
    expect(mounted.wrapper.find('.folder-tree-children [data-resource-id="never-loaded-child"]').exists()).toBe(false)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()

    await openFolderMenu(mounted.wrapper, folder.id)
    await clickInlineExpand()
    expect(mounted.wrapper.vm.folderTree.isExpanded(folder.id)).toBe(true)
    expect(mounted.api.folderChildren).toHaveBeenCalledTimes(1)
    expect(mounted.wrapper.find('.folder-tree-children [data-resource-id="never-loaded-child"]').exists()).toBe(false)
  })
})
