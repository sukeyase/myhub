/**
 * Round 23D 阶段四内部步骤②：文件夹卡片 D 主题表现与递归入口。
 *
 * 只使用内存对象和可控的封面 Promise；不访问 Electron、SaveData 或真实文件。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { Game } from '@resources/game.ts'
import i18n, { setLanguage } from '../locales'
import ExpandableResourceFolderCard from '../components/ExpandableResourceFolderCard.vue'
import FolderTreeChildren from '../components/FolderTreeChildren.vue'

type FolderFixture = Record<string, unknown>

const getFolderCoverUrlMock = vi.hoisted(() => vi.fn<(folder: FolderFixture) => Promise<string | null>>())
const coverManagerDefaultMock = vi.hoisted(() => ({
  processCoverForResource: vi.fn(),
  finalizeFolderCover: vi.fn(),
}))

vi.mock('../utils/CoverManager.ts', () => ({
  getFolderCoverUrl: getFolderCoverUrlMock,
  default: {
    ...coverManagerDefaultMock,
    getFolderCoverUrl: getFolderCoverUrlMock,
  },
}))

const mounted: VueWrapper[] = []

class FolderFixtureLifecycleCancelled extends Error {
  constructor() {
    super('文件夹真实入口夹具生命周期已取消')
    this.name = 'FolderFixtureLifecycleCancelled'
  }
}

type FolderFixtureLifecycle = {
  readonly wrappers: Set<VueWrapper>
  readonly cancellation: Promise<{ readonly kind: 'cancelled' }>
  isActive(): boolean
  cancel(): void
}

type FolderPageConfigLoaderHook = (pageConfigLoader: { ready(): Promise<void> }) => void

let activeFolderFixtureOwner: FolderFixtureLifecycle | null = null

function createFolderFixtureLifecycle(): FolderFixtureLifecycle {
  let active = true
  let resolveCancellation: (() => void) | null = null
  const cancellation = new Promise<{ readonly kind: 'cancelled' }>((resolve) => {
    resolveCancellation = () => resolve({ kind: 'cancelled' })
  })
  return {
    wrappers: new Set<VueWrapper>(),
    cancellation,
    isActive: () => active,
    cancel: () => {
      if (!active) return
      active = false
      resolveCancellation?.()
      resolveCancellation = null
    },
  }
}

function assertFolderFixtureActive(owner: FolderFixtureLifecycle): void {
  if (!owner.isActive()) throw new FolderFixtureLifecycleCancelled()
}

async function awaitFolderFixtureBoundary<T>(owner: FolderFixtureLifecycle, operation: PromiseLike<T>): Promise<T> {
  assertFolderFixtureActive(owner)
  const operationResult = Promise.resolve(operation).then((value) => ({ kind: 'value' as const, value }))
  const cancellationResult = owner.cancellation.then(() => ({ kind: 'cancelled' as const }))
  const result = await Promise.race([operationResult, cancellationResult])
  if (result.kind === 'cancelled') throw new FolderFixtureLifecycleCancelled()
  assertFolderFixtureActive(owner)
  return result.value
}

function disposeFolderFixtureWrappers(owner: FolderFixtureLifecycle): void {
  const wrappers = [...owner.wrappers]
  owner.wrappers.clear()
  for (const wrapper of wrappers) wrapper.unmount()
}

function beginFolderFixtureLifecycle(): FolderFixtureLifecycle {
  if (activeFolderFixtureOwner) throw new Error('上一个文件夹真实入口夹具生命周期尚未清理')
  const owner = createFolderFixtureLifecycle()
  activeFolderFixtureOwner = owner
  return owner
}

function requireFolderFixtureLifecycle(): FolderFixtureLifecycle {
  if (!activeFolderFixtureOwner) throw new Error('当前测试没有活动的文件夹真实入口夹具生命周期')
  return activeFolderFixtureOwner
}

function cleanupFolderFixtureLifecycle(owner: FolderFixtureLifecycle | null): void {
  owner?.cancel()
  if (owner && activeFolderFixtureOwner === owner) activeFolderFixtureOwner = null
  try {
    if (owner) disposeFolderFixtureWrappers(owner)
    for (const wrapper of mounted.splice(0)) wrapper.unmount()
  } finally {
    Reflect.deleteProperty(window, 'electronAPI')
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  }
}

function makeFolder(overrides: FolderFixture = {}): FolderFixture {
  return {
    id: 'folder-1',
    pageId: 'games',
    resourceType: 'game',
    name: 'D 主题文件夹',
    description: '这是已有的文件夹描述',
    tags: ['收藏夹', '长标签用于验证截断', '第二标签', '第三标签', '第四标签', '不应显示的第六标签'],
    metadata: { publisher: '已有元数据' },
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function mountCard(props: Record<string, unknown> = {}) {
  const wrapper = mount(ExpandableResourceFolderCard, {
    props: {
      folder: makeFolder(),
      childCount: 7,
      resourceLibraryPresentation: true,
      ...props,
    },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

function deferred<T>() {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((resolveValue, rejectValue) => {
    resolvePromise = resolveValue
    rejectPromise = rejectValue
  })
  return { promise, resolve: resolvePromise, reject: rejectPromise }
}

beforeEach(() => {
  beginFolderFixtureLifecycle()
  document.body.innerHTML = ''
  setLanguage('zh-CN')
  getFolderCoverUrlMock.mockReset()
  baseViewShowContextMenu.mockReset()
  getFolderCoverUrlMock.mockImplementation(async (folder) => {
    const value = folder.cachedCoverPath
    return typeof value === 'string' ? value : null
  })
})

afterEach(() => {
  const owner = activeFolderFixtureOwner
  cleanupFolderFixtureLifecycle(owner)
})

describe('ExpandableResourceFolderCard D 主题表现', () => {
  it('表现开关默认关闭，旧消费者仍使用旧结构、图标和点击语义', async () => {
    const wrapper = mountCard({ resourceLibraryPresentation: false })
    const card = wrapper.find('.folder-card')

    expect(card.classes()).not.toContain('folder-card--resource-library')
    expect(card.attributes('role')).toBeUndefined()
    expect(card.attributes('tabindex')).toBeUndefined()
    expect(wrapper.find('.folder-card-default-icon').exists()).toBe(true)
    expect(wrapper.find('[data-folder-glyph="true"]').exists()).toBe(false)

    await card.trigger('click')
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    card.element.dispatchEvent(enterEvent)
    card.element.dispatchEvent(spaceEvent)
    await nextTick()
    expect(enterEvent.defaultPrevented).toBe(false)
    expect(spaceEvent.defaultPrevented).toBe(false)
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('D 表现清楚表达文件夹容器，展示真实名称、描述、标签、数量和展开状态', async () => {
    const wrapper = mountCard({ folder: makeFolder({ cachedCoverPath: undefined }), isExpanded: false })
    const card = wrapper.find('.folder-card')

    expect(card.classes()).toContain('folder-card--resource-library')
    expect(card.attributes('role')).toBe('button')
    expect(card.attributes('tabindex')).toBe('0')
    expect(card.attributes('aria-expanded')).toBe('false')
    expect(card.attributes('aria-label')).toBe('D 主题文件夹')
    expect(wrapper.find('[data-folder-glyph="true"] svg').exists()).toBe(true)
    expect(wrapper.find('.folder-card-name').text()).toBe('D 主题文件夹')
    expect(wrapper.find('.folder-card-desc').text()).toContain('已有的文件夹描述')
    expect(wrapper.find('.folder-card-count').text()).toContain('7')
    expect(wrapper.find('.folder-card-meta').text()).toContain('已有元数据')
    expect(wrapper.findAll('.folder-tag')).toHaveLength(5)

    await wrapper.setProps({ isExpanded: true })
    expect(card.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('.folder-card-expand-indicator').exists()).toBe(true)
  })

  it('主入口的物理 click、Enter、Space 各只发出一次，右键不启动动作', async () => {
    const wrapper = mountCard()
    const card = wrapper.find('.folder-card')

    await card.trigger('click')
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    card.element.dispatchEvent(enterEvent)
    card.element.dispatchEvent(spaceEvent)
    await nextTick()
    await card.trigger('contextmenu')

    expect(wrapper.emitted('click')).toHaveLength(3)
    expect(wrapper.emitted('contextmenu')).toHaveLength(1)
    expect(enterEvent.defaultPrevented).toBe(true)
    expect(spaceEvent.defaultPrevented).toBe(true)
  })

  it('封面失败后仍有稳定文件夹图标，终态后开关往返不会留下空白', async () => {
    const wrapper = mountCard({ folder: makeFolder({ cachedCoverPath: 'file:///folder-cover.png' }) })
    await flushPromises()
    const image = wrapper.find('img')
    expect(image.attributes('src')).toBe('file:///folder-cover.png')

    await image.trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('[data-folder-glyph="true"] svg').exists()).toBe(true)

    await wrapper.setProps({ resourceLibraryPresentation: false })
    await wrapper.setProps({ resourceLibraryPresentation: true })
    await flushPromises()
    expect(wrapper.find('.folder-card--resource-library').exists()).toBe(true)
    expect(wrapper.find('img').exists()).toBe(true)
    expect(wrapper.find('img').attributes('src')).toBe('file:///folder-cover.png')
  })

  it('同 id 新对象、同对象来源变化和旧 img 晚到 error 均隔离当前封面', async () => {
    const firstFolder = makeFolder({ cachedCoverPath: 'file:///same-cover.png' })
    const currentFolder = makeFolder({ cachedCoverPath: 'file:///same-cover.png' })
    const wrapper = mountCard({ folder: firstFolder })
    await flushPromises()
    const oldImage = wrapper.find('img')

    await wrapper.setProps({ folder: currentFolder })
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe('file:///same-cover.png')
    await oldImage.trigger('error')
    expect(wrapper.find('img').exists()).toBe(true)
    expect(wrapper.find('img').attributes('src')).toBe('file:///same-cover.png')

    const changedFolder = makeFolder({ cachedCoverPath: 'file:///new-cover.png' })
    await wrapper.setProps({ folder: changedFolder })
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe('file:///new-cover.png')

    const reactiveFolder = reactive(makeFolder({ cachedCoverPath: 'file:///source-a.png' }))
    const sourceWrapper = mountCard({ folder: reactiveFolder })
    await flushPromises()
    reactiveFolder.cachedCoverPath = 'file:///source-b.png'
    await nextTick()
    await flushPromises()
    expect(sourceWrapper.find('img').attributes('src')).toBe('file:///source-b.png')
  })

  it('默认关闭时保留旧封面读取与对象生命周期，启用后只对真实来源变化重载', async () => {
    const folder = reactive(makeFolder({ cachedCoverPath: 'file:///stable-cover.png', coverMode: 'child-resource' }))
    const wrapper = mountCard({ folder, resourceLibraryPresentation: false })
    await flushPromises()
    expect(getFolderCoverUrlMock).toHaveBeenCalledTimes(1)
    expect(wrapper.find('img').attributes('src')).toBe('file:///stable-cover.png')

    await wrapper.setProps({ resourceLibraryPresentation: true })
    await flushPromises()
    expect(getFolderCoverUrlMock).toHaveBeenCalledTimes(2)

    await wrapper.setProps({ resourceLibraryPresentation: false })
    await nextTick()
    expect(wrapper.find('img').attributes('src')).toBe('file:///stable-cover.png')

    folder.coverMode = 'custom'
    await nextTick()
    await flushPromises()
    expect(getFolderCoverUrlMock).toHaveBeenCalledTimes(2)
  })

  it('旧封面 Promise 在换项或卸载后到达，不得写入当前 DOM', async () => {
    const oldCover = deferred<string | null>()
    const newCover = deferred<string | null>()
    getFolderCoverUrlMock.mockReset()
    getFolderCoverUrlMock.mockImplementationOnce(() => oldCover.promise)
    getFolderCoverUrlMock.mockImplementationOnce(() => newCover.promise)

    const wrapper = mountCard({ folder: makeFolder({ cachedCoverPath: 'old' }) })
    await wrapper.setProps({ folder: makeFolder({ cachedCoverPath: 'new' }) })
    newCover.resolve('file:///new-cover.png')
    await flushPromises()
    oldCover.resolve('file:///old-cover.png')
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe('file:///new-cover.png')

    const unmountedCover = deferred<string | null>()
    getFolderCoverUrlMock.mockReset()
    getFolderCoverUrlMock.mockImplementationOnce(() => unmountedCover.promise)
    const unmounted = mountCard({ folder: makeFolder({ id: 'folder-unmounted', cachedCoverPath: 'late' }) })
    unmounted.unmount()
    unmountedCover.resolve('file:///late-cover.png')
    await flushPromises()
    expect(document.querySelector('[data-cover-key*="folder-unmounted"]')).toBeNull()
  })
})

describe('FolderTreeChildren D 主题表现接线', () => {
  it('当前与递归文件夹卡均接收表现开关，并把既有 expandedIds 投影到卡片', async () => {
    const childFolder = makeFolder({ id: 'child-folder', name: '子文件夹' })
    const cache = new Map<string, { folders: FolderFixture[]; resources: FolderFixture[]; loadedAt: number }>([
      ['__root__', { folders: [childFolder], resources: [], loadedAt: 1 }],
      ['child-folder', { folders: [makeFolder({ id: 'grandchild-folder', name: '孙文件夹' })], resources: [], loadedAt: 2 }],
    ])
    const wrapper = mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: new Set<string>(),
        nodeStates: {},
        childrenCache: cache,
        resourceLibraryPresentation: true,
      },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    mounted.push(wrapper)

    const currentCard = wrapper.findComponent(ExpandableResourceFolderCard)
    expect(currentCard.props('resourceLibraryPresentation')).toBe(true)
    expect(currentCard.props('isExpanded')).toBe(false)
    expect(wrapper.find('.folder-card--resource-library').exists()).toBe(true)

    await wrapper.setProps({ expandedIds: new Set(['child-folder']) })
    await nextTick()
    expect(wrapper.findAllComponents(ExpandableResourceFolderCard)).toHaveLength(2)
    expect(wrapper.findAllComponents(ExpandableResourceFolderCard)[0].props('isExpanded')).toBe(true)
    expect(wrapper.findAllComponents(ExpandableResourceFolderCard)[1].props('resourceLibraryPresentation')).toBe(true)
  })

  it('递归卡片仍只向上发 folder-contextmenu 和 toggle，不拥有动作实现', async () => {
    const folder = makeFolder({ id: 'child-folder' })
    const cache = new Map<string, { folders: FolderFixture[]; resources: FolderFixture[]; loadedAt: number }>([
      ['__root__', { folders: [folder], resources: [], loadedAt: 1 }],
    ])
    const wrapper = mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: new Set<string>(),
        nodeStates: {},
        childrenCache: cache,
        resourceLibraryPresentation: true,
      },
      global: { plugins: [i18n] },
    })
    mounted.push(wrapper)
    const card = wrapper.find('.folder-card')

    await card.trigger('contextmenu')
    expect(wrapper.emitted('folder-contextmenu')).toHaveLength(1)
    expect(wrapper.emitted('toggle')).toBeUndefined()
    await card.trigger('click')
    expect(wrapper.emitted('toggle')).toHaveLength(1)
  })

  it('资源库递归资源由 MediaCard 自己处理 click/action，外层 wrapper 不重复发 resource-click', async () => {
    const resource = { id: 'resource-child', name: '子资源' }
    const cache = new Map<string, { folders: FolderFixture[]; resources: FolderFixture[]; loadedAt: number }>([
      ['__root__', { folders: [], resources: [resource], loadedAt: 1 }],
    ])
    const wrapper = mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: new Set<string>(),
        nodeStates: {},
        childrenCache: cache,
        resourceLibraryPresentation: true,
      },
      slots: { 'resource-card': '<button data-testid="nested-resource-card" type="button">资源</button>' },
      global: { plugins: [i18n] },
    })
    mounted.push(wrapper)

    await wrapper.find('[data-testid="nested-resource-card"]').trigger('click')
    expect(wrapper.emitted('resource-click')).toBeUndefined()

    const legacyWrapper = mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: new Set<string>(),
        nodeStates: {},
        childrenCache: cache,
      },
      slots: { 'resource-card': '<button data-testid="legacy-resource-card" type="button">资源</button>' },
      global: { plugins: [i18n] },
    })
    mounted.push(legacyWrapper)
    await legacyWrapper.find('[data-testid="legacy-resource-card"]').trigger('click')
    expect(legacyWrapper.emitted('resource-click')).toEqual([[resource]])
  })
})

const grvPageConfig = {
  id: 'games',
  name: '游戏',
  icon: '',
  description: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' as const }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}

const grvSimpleStub = (template = '<div />') => ({ template })

const baseViewShowContextMenu = vi.fn()

const grvBaseViewStub = {
  template: '<div class="base-view"><slot /></div>',
  methods: {
    showContextMenuHandler(...args: unknown[]) {
      baseViewShowContextMenu(...args)
    },
  },
}

async function mountRealGrvFolderEntry(
  owner: FolderFixtureLifecycle = requireFolderFixtureLifecycle(),
  onPageConfigLoaderLoaded?: FolderPageConfigLoaderHook,
) {
  try {
    assertFolderFixtureActive(owner)
    const rootFolder = makeFolder({
      id: 'grv-folder-root',
      name: '真实 GRV 文件夹入口',
      defaultOpenMode: 'window',
      tags: ['真实', '递归'],
    })
    const childFolder = makeFolder({
      id: 'grv-folder-child',
      name: '真实递归子文件夹',
      parentFolderId: 'grv-folder-root',
    })
    const grandchildFolder = makeFolder({
      id: 'grv-folder-grandchild',
      name: '真实递归孙文件夹',
      parentFolderId: 'grv-folder-child',
    })
    const folderTreeChildren = vi.fn(async (input: { parentFolderId: string }) => ({
      ok: true,
      data: input.parentFolderId === 'grv-folder-root'
        ? [childFolder]
        : input.parentFolderId === 'grv-folder-child' ? [grandchildFolder] : [],
    }))
    const openFolderWindow = vi.fn(async (_input: { folderId: string }) => ({ ok: true }))
    let folderRows = [rootFolder]
    const api: Record<string, unknown> = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
      }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: grvPageConfig }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: folderRows })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren,
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    openFolderWindow,
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openExternal: vi.fn(async () => ({ success: true })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
  }
    Object.assign(window, { electronAPI: api })
    setActivePinia(createPinia())

    const { default: GenericResourceView } = await awaitFolderFixtureBoundary(owner, import('../components/MyhubResourceView.vue'))
    const { pageConfigLoader } = await awaitFolderFixtureBoundary(owner, import('../configs/pages/PageConfigLoader.ts'))
    onPageConfigLoaderLoaded?.(pageConfigLoader)
    await awaitFolderFixtureBoundary(owner, pageConfigLoader.ready())
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/games', name: 'games', component: { template: '<div />' } }],
    })
    await awaitFolderFixtureBoundary(owner, router.push('/games'))
    await awaitFolderFixtureBoundary(owner, router.isReady())

    const localI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
    assertFolderFixtureActive(owner)
    const wrapper = mount(GenericResourceView, {
      props: { resourceType: 'Game' },
      global: {
        plugins: [router, localI18n],
        stubs: {
        AdaptiveWorkspaceShell: { template: '<div class="adaptive-workspace-shell"><slot name="header" /><slot name="left" /><main class="adaptive-workspace-shell__main"><slot name="main" /></main><slot name="right" /></div>' },
        AppPageHeader: grvSimpleStub(),
        LibraryPageFrame: { template: '<section class="library-page-frame"><div class="library-page-frame__body"><main class="library-page-frame__main"><slot /></main></div></section>' },
        ResourceContextPanel: grvSimpleStub(),
        ResourceLibraryContextContent: grvSimpleStub(),
        ResourceLibraryFolderTree: grvSimpleStub(),
        TypeCapsuleBar: grvSimpleStub(),
        FilterSidebar: grvSimpleStub(),
        BaseView: grvBaseViewStub,
        MediaCard: { template: '<article class="real-resource-entry" data-resource-id="grv-resource">真实资源</article>' },
        DetailPanel: grvSimpleStub(),
        AppIcon: grvSimpleStub(),
        AlbumPagesGrid: grvSimpleStub(),
        ComicViewer: grvSimpleStub(),
        PdfReader: grvSimpleStub(),
        TextReader: grvSimpleStub(),
        EbookReader: grvSimpleStub(),
        ContentView: grvSimpleStub(),
        PathUpdateDialog: grvSimpleStub(),
        ScraperUpdateDialog: grvSimpleStub(),
        ResourceFolderEditDialog: grvSimpleStub(),
        FolderChildrenGrid: grvSimpleStub(),
        FolderBreadcrumb: grvSimpleStub(),
        FolderDeleteConfirmDialog: grvSimpleStub(),
        FolderPickerDialog: grvSimpleStub(),
        ResourceFolderCard: grvSimpleStub(),
        FolderVideosGrid: grvSimpleStub(),
        ResourcesEditDialog: grvSimpleStub(),
        BatchAddTagDialog: grvSimpleStub(),
        BatchDeleteTagDialog: grvSimpleStub(),
        BatchDeleteConfirmDialog: grvSimpleStub(),
        CategoryPickerDialog: grvSimpleStub(),
        BookmarkImportDialog: grvSimpleStub(),
        GroupCreateDialog: grvSimpleStub(),
        GroupMergeConfirmDialog: grvSimpleStub(),
        GroupSplitDialog: grvSimpleStub(),
        MediaGroupDetailPanel: grvSimpleStub(),
        RecommendationSection: grvSimpleStub(),
        },
      },
      attachTo: document.body,
    })
    owner.wrappers.add(wrapper)
    assertFolderFixtureActive(owner)
    await awaitFolderFixtureBoundary(owner, flushPromises())
    const resource = new Game()
    resource.id.value = 'grv-resource'
    resource.name.value = '真实资源'
    resource.resourceType.value = 'game'
    wrapper.vm.items.splice(0, 0, resource)
    await awaitFolderFixtureBoundary(owner, flushPromises())
    return {
      wrapper,
      folderTreeChildren,
      openFolderWindow,
      rootFolder,
      childFolder,
      grandchildFolder,
      replaceFolderRows(rows: typeof folderRows): void { folderRows = rows },
    }
  } catch (error) {
    disposeFolderFixtureWrappers(owner)
    throw error
  }
}

describe('GenericResourceView 文件夹卡片表现接线', () => {
  beforeAll(async () => {
    // Transform the real view graph before the first mounted case.
    await import('../components/MyhubResourceView.vue')
  })

  it('真实挂载 GRV→中央 ResourceLibraryCollection supplemental→window、递归展开和右键入口', async () => {
    const { wrapper, folderTreeChildren, openFolderWindow } = await mountRealGrvFolderEntry()
    const content = wrapper.find('.resource-content')
    const collection = content.find('.resource-collection')
    const rootCard = content.find('.resource-collection__items > .resource-collection__item .folder-card--resource-library')
    const resource = content.find('[data-resource-id="grv-resource"]')

    expect(content.exists()).toBe(true)
    expect(collection.exists()).toBe(true)
    expect(resource.exists()).toBe(true)
    expect(rootCard.exists()).toBe(true)
    expect(rootCard.attributes('role')).toBe('button')
    expect(rootCard.attributes('tabindex')).toBe('0')
    expect(rootCard.element.compareDocumentPosition(resource.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await rootCard.trigger('click')
    await flushPromises()
    expect(openFolderWindow).toHaveBeenCalledTimes(1)
    expect(openFolderWindow).toHaveBeenCalledWith({ folderId: 'grv-folder-root' })
    expect(folderTreeChildren).not.toHaveBeenCalled()

    const currentRoot = wrapper.vm.folders[0]
    if (!currentRoot) throw new Error('真实 GRV 当前根文件夹缺失')
    currentRoot.defaultOpenMode = 'expand'
    await nextTick()
    await rootCard.trigger('click')
    await flushPromises()
    expect(folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: 'grv-folder-root' })
    const childCard = content.find('[data-folder-id="grv-folder-child"] .folder-card--resource-library')
    expect(childCard.exists()).toBe(true)
    expect(childCard.attributes('role')).toBe('button')

    await childCard.trigger('click')
    await flushPromises()
    const grandchildCard = content.find('[data-folder-id="grv-folder-grandchild"] .folder-card--resource-library')
    expect(grandchildCard.exists()).toBe(true)
    const beforeContextMenu = openFolderWindow.mock.calls.length
    await grandchildCard.trigger('contextmenu')
    expect(baseViewShowContextMenu).toHaveBeenCalledTimes(1)
    expect(openFolderWindow).toHaveBeenCalledTimes(beforeContextMenu)

    const currentGrandchild = wrapper.findAllComponents(ExpandableResourceFolderCard)
      .find((card) => card.props('folder')?.id === 'grv-folder-grandchild')?.props('folder')
    if (!currentGrandchild) throw new Error('真实 GRV 未保留当前孙文件夹实例')
    await wrapper.vm.resourceLibraryActions.onContextMenuClick({
      item: { key: 'openFolderInWindow', icon: 'window', label: '打开文件夹' },
      selectedItem: currentGrandchild,
    })
    expect(openFolderWindow).toHaveBeenCalledTimes(beforeContextMenu + 1)
    expect(openFolderWindow).toHaveBeenLastCalledWith({ folderId: 'grv-folder-grandchild' })
  })

  it('真实 GRV 对同 id 旧文件夹 click、右键和菜单 payload fail-closed，只接受当前实例', async () => {
    const { wrapper, openFolderWindow, replaceFolderRows } = await mountRealGrvFolderEntry()
    const oldFolder = wrapper.vm.folders[0]
    if (!oldFolder) throw new Error('真实 GRV 未加载旧文件夹')
    const replacement = { ...oldFolder, defaultOpenMode: 'window' }
    replaceFolderRows([replacement])
    await wrapper.vm.loadFolders()
    const currentFolder = wrapper.vm.folders[0]
    if (!currentFolder) throw new Error('真实 GRV 未加载当前替换文件夹')
    const menuItem = { key: 'openFolderInWindow', icon: 'window', label: '打开文件夹' }
    const event = new MouseEvent('contextmenu')

    wrapper.vm.resourceLibraryActions.onFolderClick(oldFolder)
    wrapper.vm.resourceLibraryActions.onFolderCardContextMenu({ event, folder: oldFolder, menuItems: [menuItem] })
    await wrapper.vm.resourceLibraryActions.onContextMenuClick({ item: menuItem, selectedItem: oldFolder })
    expect(openFolderWindow).not.toHaveBeenCalled()
    expect(baseViewShowContextMenu).not.toHaveBeenCalled()

    await wrapper.vm.resourceLibraryActions.onFolderClick(currentFolder)
    await wrapper.vm.resourceLibraryActions.onContextMenuClick({ item: menuItem, selectedItem: currentFolder })
    expect(openFolderWindow).toHaveBeenCalledTimes(2)
    expect(openFolderWindow).toHaveBeenNthCalledWith(1, { folderId: currentFolder.id })
    expect(openFolderWindow).toHaveBeenNthCalledWith(2, { folderId: currentFolder.id })
  })

  it('真实 GRV 夹具在 afterEach 间的 pending ready 会被取消，不得跨生命周期晚到挂载', async () => {
    const owner = requireFolderFixtureLifecycle()
    const readyDeferred = deferred<void>()
    let readyCalls = 0
    let staleMountSettled: Promise<void> | null = null

    try {
      const staleMount = mountRealGrvFolderEntry(owner, (pageConfigLoader) => {
        vi.spyOn(pageConfigLoader, 'ready').mockImplementationOnce(() => {
          readyCalls += 1
          return readyDeferred.promise
        })
      })
      staleMountSettled = staleMount.then(() => undefined, () => undefined)
      await vi.waitFor(() => expect(readyCalls).toBe(1), { timeout: 3000, interval: 20 })
      cleanupFolderFixtureLifecycle(owner)
      const nextOwner = beginFolderFixtureLifecycle()
      readyDeferred.resolve(undefined)

      await expect(staleMount).rejects.toBeInstanceOf(FolderFixtureLifecycleCancelled)
      expect(owner.wrappers.size).toBe(0)
      expect(document.body.innerHTML).toBe('')

      const fresh = await mountRealGrvFolderEntry(nextOwner)
      expect(fresh.wrapper.element.isConnected).toBe(true)
      expect(nextOwner.wrappers.size).toBe(1)
    } finally {
      if (activeFolderFixtureOwner) cleanupFolderFixtureLifecycle(activeFolderFixtureOwner)
      if (staleMountSettled) await staleMountSettled
    }
  })
})
