import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick } from 'vue'
import GenericResourceView from '../components/GenericResourceView.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import readingZhCN from '../locales/zh-CN/reading.json'
import saveManager from '../utils/SaveManager.ts'
import notify from '../utils/NotificationService.ts'
import type { MediaGroupData, MediaGroupsChangedPayload } from '../types/MediaGroup'

const GAMES_PAGE_CONFIG = {
  id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 20,
  resourceTypes: ['Game'], type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加游戏', editButtonText: '保存' },
  toolbarConfig: { items: [], addButtonText: '添加游戏' },
}
const VIDEOS_PAGE_CONFIG = {
  ...GAMES_PAGE_CONFIG,
  id: 'videos', name: '视频', settingsKey: 'videos', resourceTypes: ['Video'], type: 'Video',
  dialogConfig: { addTitle: '添加视频', editTitle: '编辑视频', addButtonText: '添加视频', editButtonText: '保存' },
  toolbarConfig: { items: [], addButtonText: '添加视频' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const pageConfigLoader = {
    getPageConfig: vi.fn((id: string) => id === 'games' ? GAMES_PAGE_CONFIG : id === 'videos' ? VIDEOS_PAGE_CONFIG : undefined),
    getToolbarConfig: vi.fn((id?: string) => ({ items: [], addButtonText: id === 'videos' ? '添加视频' : '添加游戏' })),
    getAllPageConfigs: vi.fn(() => [GAMES_PAGE_CONFIG, VIDEOS_PAGE_CONFIG]),
  }
  return { pageConfigLoader, default: pageConfigLoader, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn(async () => ({ novel: { defaultOpenMode: 'internal' } })),
    saveSettings: vi.fn(async () => ({})),
  },
}))

type Row = Record<string, any>
type GroupStoreOptions = {
  pages: Record<string, Row[]>
  groupResponses: MediaGroupData[][]
  customCategoryIds?: Record<string, string[]>
  deferredPages?: Set<string>
}
type GroupStore = {
  api: Record<string, any>
  getRecord: (type: string, id: string) => Row | undefined
  getReadingState: (id: string) => Row | undefined
  hasMembership: (pageId: string, type: string, id: string) => boolean
  resolvePendingPageReads: () => void
  getMediaGroupSubscriptionState: () => { activeCount: number; releaseCallCounts: number[] }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function sourceKey(type: string, id: string): string {
  return `${type.toLowerCase()}:${id}`
}

function makeNovelRow(id: string, extension: string): Row {
  return {
    id,
    name: `组内小说 ${id}`,
    description: '',
    tags: [],
    resourceType: 'novel',
    resourcePath: `D:\\owned-group-reader\\${id}.${extension}`,
    addedDate: '2026-10-28T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
    currentPage: 1,
    epubLocation: '',
    storageBinding: null,
  }
}

function makeHostGameRow(id: string): Row {
  return {
    id,
    name: `同 id 游戏 ${id}`,
    description: '',
    tags: [],
    resourceType: 'game',
    resourcePath: `D:\\owned-group-reader\\${id}.exe`,
    addedDate: '2026-10-28T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
    playCount: 0,
    playTime: 0,
    folderSize: 1,
    storageBinding: null,
  }
}

function makeGroup(id: string, resourceId: string, pageId = 'games', version = 1, resourceType = 'novel'): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: `${pageId}::${id}`,
    displayName: `阅读组 ${id}`,
    version,
    hasMain: true,
    members: [{
      id: `member-${id}`,
      groupId: id,
      resourceType,
      resourceId,
      role: 'main',
      sortOrder: 0,
      addedAt: '2026-10-28T00:00:00.000Z',
      updatedAt: '2026-10-28T00:00:00.000Z',
    }],
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  }
}

function makeHostVideoRow(id: string): Row {
  return {
    id,
    name: `同 id 视频 ${id}`,
    description: '',
    tags: [],
    resourceType: 'video',
    resourcePath: `D:\\owned-group-reader\\${id}.mp4`,
    addedDate: '2026-10-28T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
    fileExists: true,
    storageBinding: null,
  }
}

/** Owned synthetic page/resource store. Page membership is separate from resource-row writes. */
function createGroupStore(options: GroupStoreOptions): GroupStore {
  const records = new Map<string, Row>()
  const pageMembers = new Map<string, string[]>()
  for (const [pageId, rows] of Object.entries(options.pages)) {
    const keys: string[] = []
    for (const row of rows) {
      const key = sourceKey(String(row.resourceType), String(row.id))
      records.set(key, clone(row))
      keys.push(key)
    }
    pageMembers.set(pageId, keys)
  }
  let groupReadIndex = 0
  const pendingPageReads: Array<() => void> = []
  const groupResponses = options.groupResponses.length ? options.groupResponses : [[]]
  const mediaGroupListeners = new Set<(payload: MediaGroupsChangedPayload) => void>()
  const mediaGroupListenerRegistrations: Array<(payload: MediaGroupsChangedPayload) => void> = []
  const mediaGroupListenerReleaseCalls = new Map<(payload: MediaGroupsChangedPayload) => void, number>()
  const api = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn((pageId: string) => {
      const result = {
        ok: true,
        data: (pageMembers.get(pageId) ?? [])
          .map(key => records.get(key))
          .filter((record): record is Row => Boolean(record))
          .map(clone),
      }
      if (options.deferredPages?.has(pageId)) {
        return new Promise<{ ok: boolean; data: Row[] }>(resolve => {
          pendingPageReads.push(() => resolve(result))
        })
      }
      return Promise.resolve(result)
    }),
    sqliteSavePageResources: vi.fn(async (pageId: string, payload: Row[]) => {
      const keys: string[] = []
      for (const record of payload) {
        const key = sourceKey(String(record.resourceType), String(record.id))
        records.set(key, clone(record))
        keys.push(key)
      }
      pageMembers.set(pageId, keys)
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (resourceType: string, payload: Row) => {
      records.set(sourceKey(resourceType, String(payload.id)), clone(payload))
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: `E:\\resolved\\${String(originalPath ?? '').split(/[\\/]/).pop()}`,
      binding: null,
    })),
    openExternal: vi.fn(async () => ({ success: true })),
    launchGame: vi.fn(async () => ({ success: true, pid: 42, windowTitles: [] })),
    openVideoWindow: vi.fn(async () => ({ success: true })),
    openResourceWith: vi.fn(async () => ({ success: true as const, disposition: 'internal' as const })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'owned-group-activity' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async (reference: { resourceType: string; resourceId: string }) => ({
      ok: true,
      data: { categoryIds: options.customCategoryIds?.[sourceKey(reference.resourceType, reference.resourceId)] ?? [] },
    })),
    mediaGroupList: vi.fn(async () => {
      const response = groupResponses[Math.min(groupReadIndex, groupResponses.length - 1)]
      groupReadIndex += 1
      return { ok: true, data: response }
    }),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn((listener: (payload: MediaGroupsChangedPayload) => void) => {
      mediaGroupListenerRegistrations.push(listener)
      mediaGroupListeners.add(listener)
      return () => {
        mediaGroupListenerReleaseCalls.set(
          listener,
          (mediaGroupListenerReleaseCalls.get(listener) ?? 0) + 1,
        )
        mediaGroupListeners.delete(listener)
      }
    }),
    mediaGroupGet: vi.fn(async (input: { groupId: string }) => ({
      ok: true,
      data: groupResponses.flat().find(group => group.id === input.groupId) ?? null,
    })),
    getNovelReadingState: vi.fn(async (input: { resourceId: string }) => ({
      ok: true,
      state: readingStates.get(input.resourceId) ?? defaultReadingState(),
    })),
    createTextSession: vi.fn(async (input: any) => ({
      ok: true,
      sessionId: `text-${String(input.resourceId ?? 'owned')}`,
      detected: 'utf-8',
      encoding: 'utf-8',
      confidence: 'high',
      candidates: [{ encoding: 'utf-8', score: 100, preview: '合成正文' }],
      fileInfo: { size: 32 },
    })),
    buildTextIndex: vi.fn(async (input: any) => ({
      ok: true,
      totalChars: 80,
      lineCount: 2,
      anchorCount: 2,
      operationId: input.operationId,
    })),
    readTextChunk: vi.fn(async (input: any) => ({
      ok: true,
      text: '合成小说正文',
      truncated: true,
      cursorId: input.cursorId ?? 'owned-cursor',
      startAnchorRef: { anchorId: 1, sessionId: input.sessionId },
      endAnchorRef: { anchorId: 2, sessionId: input.sessionId },
      operationId: input.operationId,
    })),
    updateNovelReadingState: vi.fn(async (input: any) => {
      const previous = readingStates.get(input.resourceId) ?? defaultReadingState()
      const state = { ...previous, ...(input.patch ?? {}) }
      readingStates.set(input.resourceId, state)
      return { ok: true, state }
    }),
    closeTextSession: vi.fn(async () => ({ ok: true })),
    closeTextCursor: vi.fn(async () => ({ ok: true })),
    cancelTextOperation: vi.fn(async () => ({ ok: true })),
    searchText: vi.fn(async () => ({ ok: true, matches: [], truncated: false })),
  }
  const readingStates = new Map<string, Row>()
  function defaultReadingState(): Row {
    return {
      readProgress: 0,
      currentPage: 0,
      currentChapter: 0,
      readTime: 0,
      totalWords: 0,
      totalChars: 0,
      encoding: 'utf-8',
      textFileFingerprint: { size: 32, mtimeMs: 1 },
    }
  }
  return {
    api,
    getRecord: (type, id) => {
      const record = records.get(sourceKey(type, id))
      return record ? clone(record) : undefined
    },
    getReadingState: id => {
      const state = readingStates.get(id)
      return state ? clone(state) : undefined
    },
    hasMembership: (pageId, type, id) => (pageMembers.get(pageId) ?? []).includes(sourceKey(type, id)),
    getMediaGroupSubscriptionState: () => ({
      activeCount: mediaGroupListeners.size,
      releaseCallCounts: mediaGroupListenerRegistrations.map(listener =>
        mediaGroupListenerReleaseCalls.get(listener) ?? 0,
      ),
    }),
    resolvePendingPageReads: () => {
      while (pendingPageReads.length > 0) pendingPageReads.shift()!()
    },
  }
}

const Passthrough = defineComponent({
  name: 'GroupReaderPassthrough',
  inheritAttrs: false,
  setup(_props, { attrs, slots }) {
    return () => h('div', attrs, slots.default?.())
  },
})

const ShellSlots = defineComponent({
  name: 'GroupReaderShellSlots',
  setup(_props, { slots }) {
    return () => h('div', { class: 'group-reader-shell' }, [
      slots.header?.(), slots.left?.(), slots.main?.(), slots.right?.({ closePanel: () => {} }), slots.default?.(),
    ])
  },
})

const PageFrameSlots = defineComponent({
  name: 'GroupReaderPageFrameSlots',
  setup(_props, { slots }) {
    return () => h('div', { class: 'group-reader-page-frame' }, [slots.categories?.(), slots.default?.()])
  },
})

const CollectionSlots = defineComponent({
  name: 'GroupReaderCollectionSlots',
  props: { items: { type: Array, default: () => [] }, viewMode: { type: String, default: 'grid' } },
  setup(props, { slots }) {
    return () => h('div', { class: 'group-reader-collection' }, (props.items as Row[]).map((item, index) =>
      h('div', { class: 'group-reader-card', key: String(item.id) },
        slots.item?.({ item, index, viewMode: props.viewMode })),
    ))
  },
})

const PdfReaderEventStub = defineComponent({
  name: 'PdfReader',
  props: { filePath: { type: String, default: '' }, initialPage: { type: Number, default: 1 } },
  emits: ['page-changed'],
  setup(_props, { emit }) {
    return () => h('button', { type: 'button', 'data-testid': 'pdf-page-change', onClick: () => emit('page-changed', 6) }, '翻页')
  },
})

const EbookReaderSaveStub = defineComponent({
  name: 'EbookReader',
  props: {
    filePath: { type: String, default: '' },
    initialLocation: { type: String, default: '' },
    saveLocation: { type: Function, default: null },
  },
  emits: ['close'],
  setup(_props, { expose }) {
    expose({ flushLocation: async () => undefined })
    return () => h('div', { 'data-testid': 'epub-reader-stub' })
  },
})

const STUBS = {
  AdaptiveWorkspaceShell: ShellSlots,
  LibraryPageFrame: PageFrameSlots,
  ResourceLibraryCollection: CollectionSlots,
  ResourceLibraryFolderTree: Passthrough,
  ResourceContextPanel: Passthrough,
  ResourceLibraryContextContent: Passthrough,
  ResourceFilterSummary: Passthrough,
  TypeCapsuleBar: Passthrough,
  FilterSidebar: Passthrough,
  DetailPanel: { template: '<div />', props: ['visible', 'item', 'type'], emits: ['close', 'action'] },
  GameToolbar: { template: '<div />' },
  ExpandableResourceFolderCard: { template: '<div />' },
  FolderTreeChildren: { template: '<div />' },
  FolderChildrenGrid: { template: '<div />' },
  ResourcesEditDialog: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  BatchImportDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  ComicViewer: { template: '<div />' },
  PdfReader: PdfReaderEventStub,
  EbookReader: EbookReaderSaveStub,
  ContentView: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  GlobalAudioPlayer: { template: '<div />' },
  ChangelogEntryCard: { template: '<div />' },
  LayoutControl: { template: '<div />' },
  InsertDriveDialog: { template: '<div />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  SyncTagsDialog: { template: '<div />' },
  'fun-empty-state': { template: '<div />' },
  'fun-pagination': { template: '<div />' },
}

const mounted: VueWrapper[] = []
const routers: Router[] = []
const storesForCleanup: GroupStore[] = []

function expectMediaGroupSubscriptionsReleased(store: GroupStore): void {
  const state = store.getMediaGroupSubscriptionState()
  expect(state.activeCount).toBe(0)
  expect(state.releaseCallCounts).toEqual(Array(state.releaseCallCounts.length).fill(1))
  expect(state.releaseCallCounts).toHaveLength(store.api.onMediaGroupsChanged.mock.calls.length)
}

async function mountGameGroup(store: GroupStore, pageId = 'games', resourceType = 'Game'): Promise<VueWrapper> {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: store.api,
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
  routers.push(router)
  await router.push({ name: pageId })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        reading: readingZhCN,
        common: { mediaGroups: {
          scanning: '扫描中', noCandidates: '暂无内容', modeGroups: '媒体组', openDetail: '打开详情',
          play: '播放', addMember: '添加成员', changeMain: '更换主资源', merge: '合并', split: '拆分',
          dissolve: '解散', mainMissing: '缺少主资源', mainMissingCannotPlay: '缺少主资源不能播放',
          mainResourceNotFound: '主资源不存在', genericError: '操作失败', memberCount: '{count} 个成员',
          roleKey: { main: '主资源', cover: '封面', gallery: '图库', alternateVideo: '备选视频', audioTrack: '音轨', subtitle: '字幕', attachment: '附件' },
        } },
      },
    },
  })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType },
    attachTo: document.body,
    global: {
      plugins: [pinia, router, i18n],
      components: { 'fun-context-menu': FunContextMenu, 'fun-card': Passthrough, 'fun-tag': Passthrough },
      stubs: STUBS,
    },
  })
  mounted.push(wrapper)
  storesForCleanup.push(store)
  await vi.waitFor(() => expect(store.api.sqliteGetPageData).toHaveBeenCalled())
  await flushPromises()
  const vm = wrapper.vm as any
  vm.toggleViewMode()
  await vi.waitFor(() => expect(store.api.mediaGroupList).toHaveBeenCalled())
  await vi.waitFor(() => expect(wrapper.find('.rlg-group').exists()).toBe(true))
  await flushPromises()
  const subscriptionState = store.getMediaGroupSubscriptionState()
  expect(subscriptionState.activeCount).toBe(1)
  expect(subscriptionState.releaseCallCounts.filter(count => count === 0)).toHaveLength(1)
  expect(subscriptionState.releaseCallCounts.every(count => count <= 1)).toBe(true)
  expect(store.api.onMediaGroupsChanged).toHaveBeenCalled()
  return wrapper
}

async function playGroupFromRealContextMenu(wrapper: VueWrapper): Promise<void> {
  const group = wrapper.find('.rlg-group')
  if (!group.exists()) throw new Error('The real ResourceLibraryGroupSection group row is missing')
  await group.trigger('contextmenu', { clientX: 48, clientY: 52 })
  await nextTick()
  const entries = wrapper.findAll('.group-context-menu > div')
  if (entries.length < 2) throw new Error('The production group context menu did not render Play')
  await entries[1].trigger('click')
  await flushPromises()
}

function unmountOwned(wrapper: VueWrapper, store: GroupStore): void {
  const index = mounted.indexOf(wrapper)
  if (index >= 0) mounted.splice(index, 1)
  wrapper.unmount()
  expectMediaGroupSubscriptionsReleased(store)
}

beforeEach(() => {
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: { defaultOpenMode: 'internal' } } as any)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  for (const store of new Set(storesForCleanup.splice(0))) expectMediaGroupSubscriptionsReleased(store)
  routers.splice(0)
  delete (window as any).electronAPI
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('media-group novel source and progress owner', () => {
  it('TXT group main uses the real TextReader state owner and records activity on the novel source page', async () => {
    const novelId = 'group-txt-same-id'
    const group = makeGroup(`group-${novelId}`, novelId)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'txt')] },
      groupResponses: [[group]],
    })
    const wrapper = await mountGameGroup(store)
    const vm = wrapper.vm as any
    expect(vm.items.some((item: any) =>
      String(item.id?.value ?? item.id) === novelId &&
      String(item.resourceType?.value ?? item.resourceType).toLowerCase() === 'game',
    )).toBe(true)

    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(vm.showNovelReader).toBe(true))
    const textReader = wrapper.findComponent({ name: 'TextReader' })
    expect(textReader.exists()).toBe(true)
    expect(textReader.props('resourceRef')).toEqual({ resourceType: 'novel', resourceId: novelId })
    await vi.waitFor(() => expect((textReader.vm as any).reading.loading.value).toBe(false))

    await (textReader.vm as any).reading.nextPage()
    await vi.waitFor(() => expect(store.api.updateNovelReadingState).toHaveBeenCalled())
    expect(store.api.updateNovelReadingState.mock.calls.some((call: any[]) => call[0]?.resourceId === novelId)).toBe(true)
    expect(store.api.activityAdd).toHaveBeenCalledWith({
      resourceId: novelId,
      resourceType: 'novel',
      pageId: 'novels',
      action: 'read',
    })
    expect(store.getRecord('novel', novelId)?.readProgress).toBeUndefined()
    expect(store.getRecord('novel', novelId)?.currentPage).toBe(1)
    expect(store.hasMembership('games', 'game', novelId)).toBe(true)
    expect(store.hasMembership('novels', 'novel', novelId)).toBe(true)
    expect(store.api.sqliteSavePageResources).not.toHaveBeenCalled()

    await vm.closeNovelReader()
    expect(vm.showNovelReader).toBe(false)
    const stateReadsBeforeReopen = store.api.getNovelReadingState.mock.calls.length
    unmountOwned(wrapper, store)
    const reopened = await mountGameGroup(store)
    await playGroupFromRealContextMenu(reopened)
    await vi.waitFor(() => expect((reopened.vm as any).showNovelReader).toBe(true))
    const reopenedTextReader = reopened.findComponent({ name: 'TextReader' })
    await vi.waitFor(() => expect((reopenedTextReader.vm as any).reading.loading.value).toBe(false))
    expect(store.api.getNovelReadingState.mock.calls.length).toBeGreaterThan(stateReadsBeforeReopen)
    expect(store.api.getNovelReadingState.mock.calls.some((call: any[]) => call[0]?.resourceId === novelId)).toBe(true)
  })

  it('PDF group main saves the confirmed page to its source row and reopens from that page', async () => {
    const novelId = 'group-pdf-same-id'
    const group = makeGroup(`group-${novelId}`, novelId)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'pdf')] },
      groupResponses: [[group]],
    })
    const wrapper = await mountGameGroup(store)
    const vm = wrapper.vm as any
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(vm.showNovelReader).toBe(true))
    expect(vm.getPageExitOwners()).toContain(vm.novelReaderSession.progressOwner.owner)
    const reader = wrapper.findComponent({ name: 'PdfReader' })
    expect(reader.props('filePath')).toBe('E:\\resolved\\group-pdf-same-id.pdf')

    await reader.find('[data-testid="pdf-page-change"]').trigger('click')
    await vi.waitFor(() => expect(store.getRecord('novel', novelId)?.currentPage).toBe(6))
    expect(store.api.activityAdd).toHaveBeenCalledWith({
      resourceId: novelId, resourceType: 'novel', pageId: 'novels', action: 'read',
    })
    expect(store.getRecord('game', novelId)?.currentPage).toBeUndefined()
    expect(store.api.sqliteSavePageResources).not.toHaveBeenCalled()
    await vm.closeNovelReader()
    expect(vm.showNovelReader).toBe(false)
    unmountOwned(wrapper, store)

    const reopened = await mountGameGroup(store)
    await playGroupFromRealContextMenu(reopened)
    await vi.waitFor(() => expect((reopened.vm as any).showNovelReader).toBe(true))
    expect(reopened.findComponent({ name: 'PdfReader' }).props('initialPage')).toBe(6)
  })

  it('EPUB group main saves and restores its CFI from a custom-category source page', async () => {
    const novelId = 'group-epub-custom-source'
    const categoryId = 'custom-1234567890-deadbeef'
    const group = makeGroup(`group-${novelId}`, novelId)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], [categoryId]: [makeNovelRow(novelId, 'epub')] },
      groupResponses: [[group]],
      customCategoryIds: { [sourceKey('novel', novelId)]: [categoryId] },
    })
    const wrapper = await mountGameGroup(store)
    const vm = wrapper.vm as any
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(vm.showEbookReaderV2).toBe(true))
    expect(vm.getPageExitOwners()).toContain(vm.novelReaderSession.progressOwner.owner)
    const reader = wrapper.findComponent({ name: 'EbookReader' })
    expect(reader.props('filePath')).toBe('E:\\resolved\\group-epub-custom-source.epub')
    const cfi = 'epubcfi(/6/2[owned-chapter]!/4/2/10:0)'
    await (reader.props('saveLocation') as (value: string) => Promise<void>)(cfi)
    expect(store.getRecord('novel', novelId)?.epubLocation).toBe(cfi)
    expect(store.api.activityAdd).toHaveBeenCalledWith({
      resourceId: novelId, resourceType: 'novel', pageId: categoryId, action: 'read',
    })
    expect(store.hasMembership(categoryId, 'novel', novelId)).toBe(true)
    expect(store.hasMembership('games', 'game', novelId)).toBe(true)
    expect(store.api.sqliteSavePageResources).not.toHaveBeenCalled()
    await vm.closeEbookReaderV2()
    expect(vm.showEbookReaderV2).toBe(false)
    unmountOwned(wrapper, store)

    const reopened = await mountGameGroup(store)
    await playGroupFromRealContextMenu(reopened)
    await vi.waitFor(() => expect((reopened.vm as any).showEbookReaderV2).toBe(true))
    expect(reopened.findComponent({ name: 'EbookReader' }).props('initialLocation')).toBe(cfi)
  })

  it('replacing the captured group object before its source row resolves opens no stale reader', async () => {
    const novelId = 'stale-group-member'
    const groupA = makeGroup('same-group-id', novelId, 'games', 7)
    const groupB = makeGroup('same-group-id', novelId, 'games', 7)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'epub')] },
      groupResponses: [[groupA], [groupB]],
      deferredPages: new Set(['novels']),
    })
    const wrapper = await mountGameGroup(store)
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(store.api.sqliteGetPageData.mock.calls.filter((call: any[]) => call[0] === 'novels').length).toBeGreaterThanOrEqual(2))

    const vm = wrapper.vm as any
    vm.toggleViewMode()
    vm.toggleViewMode()
    await vi.waitFor(() => expect(store.api.mediaGroupList).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(store.api.sqliteGetPageData.mock.calls.filter((call: any[]) => call[0] === 'novels').length).toBeGreaterThanOrEqual(3))
    store.resolvePendingPageReads()
    await flushPromises()

    expect(vm.showNovelReader).toBe(false)
    expect(vm.showEbookReaderV2).toBe(false)
    expect(store.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(store.api.activityAdd).not.toHaveBeenCalled()
    expect(store.api.resolveResourcePath).not.toHaveBeenCalled()
  })

  it('changing the captured main member and version while lookup is pending opens no old reader', async () => {
    const novelId = 'changing-group-main'
    const group = makeGroup('mutated-group', novelId, 'games', 4)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'epub')] },
      groupResponses: [[group]],
      deferredPages: new Set(['novels']),
    })
    const wrapper = await mountGameGroup(store)
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(store.api.sqliteGetPageData.mock.calls.filter((call: any[]) => call[0] === 'novels').length).toBeGreaterThanOrEqual(2))

    group.version += 1
    group.members[0].resourceId = 'replacement-main'
    const vm = wrapper.vm as any
    vm.toggleViewMode()
    vm.toggleViewMode()
    await vi.waitFor(() => expect(store.api.mediaGroupList).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(store.api.sqliteGetPageData.mock.calls.filter((call: any[]) => call[0] === 'novels').length).toBeGreaterThanOrEqual(3))
    store.resolvePendingPageReads()
    await flushPromises()

    expect(vm.showNovelReader).toBe(false)
    expect(vm.showEbookReaderV2).toBe(false)
    expect(store.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(store.api.activityAdd).not.toHaveBeenCalled()
    expect(store.api.resolveResourcePath).not.toHaveBeenCalled()
  })

  it.each([
    { pageId: 'games', resourceType: 'Game', memberType: 'game', expectedActivityType: 'games', action: 'open' },
    { pageId: 'videos', resourceType: 'Video', memberType: 'video', expectedActivityType: 'video', action: 'play' },
  ])('$memberType group main retains its existing shared action chain', async ({ pageId, resourceType, memberType, expectedActivityType, action }) => {
    const resourceId = `group-control-${memberType}`
    const group = makeGroup(`group-${resourceId}`, resourceId, pageId, 1, memberType)
    const hostRow = memberType === 'game' ? makeHostGameRow(resourceId) : makeHostVideoRow(resourceId)
    const store = createGroupStore({ pages: { [pageId]: [hostRow] }, groupResponses: [[group]] })
    const wrapper = await mountGameGroup(store, pageId, resourceType)
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(store.api.activityAdd).toHaveBeenCalled())

    if (memberType === 'game') expect(store.api.launchGame).toHaveBeenCalled()
    else expect(store.api.openVideoWindow).toHaveBeenCalled()
    expect(store.api.activityAdd).toHaveBeenCalledWith({
      resourceId,
      resourceType: expectedActivityType,
      pageId,
      action,
    })
    expect((wrapper.vm as any).showNovelReader).toBe(false)
    expect((wrapper.vm as any).showEbookReaderV2).toBe(false)
  })

  it('a failed PDF save keeps the model unchanged and its reader owner retries before close', async () => {
    const novelId = 'group-pdf-retry'
    const group = makeGroup(`group-${novelId}`, novelId)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'pdf')] },
      groupResponses: [[group]],
    })
    const wrapper = await mountGameGroup(store)
    const vm = wrapper.vm as any
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(vm.showNovelReader).toBe(true))
    const novel = vm.currentReadingNovel
    const originalSave = store.api.sqliteSaveResource.getMockImplementation()
    let firstProgressWrite = true
    store.api.sqliteSaveResource.mockImplementation(async (resourceType: string, payload: Row) => {
      if (firstProgressWrite && payload.currentPage === 6) {
        firstProgressWrite = false
        return { ok: false, message: 'owned synthetic write failure' }
      }
      return originalSave!(resourceType, payload)
    })
    await wrapper.findComponent({ name: 'PdfReader' }).find('[data-testid="pdf-page-change"]').trigger('click')
    await vi.waitFor(() => expect(notify.toast).toHaveBeenCalledWith('error', '保存阅读位置失败', expect.any(String)))
    expect(Number(novel.currentPage?.value ?? novel.currentPage)).toBe(1)
    expect(store.getRecord('novel', novelId)?.currentPage).toBe(1)

    await vm.closeNovelReader()
    expect(vm.showNovelReader).toBe(false)
    expect(store.getRecord('novel', novelId)?.currentPage).toBe(6)
  })

  it.each(['false', 'reject'] as const)('an EPUB save %s rejects its callback and retries the same CFI before close', async mode => {
    const novelId = `group-epub-${mode}-retry`
    const group = makeGroup(`group-${novelId}`, novelId)
    const store = createGroupStore({
      pages: { games: [makeHostGameRow(novelId)], novels: [makeNovelRow(novelId, 'epub')] },
      groupResponses: [[group]],
    })
    const wrapper = await mountGameGroup(store)
    const vm = wrapper.vm as any
    await playGroupFromRealContextMenu(wrapper)
    await vi.waitFor(() => expect(vm.showEbookReaderV2).toBe(true))
    const reader = wrapper.findComponent({ name: 'EbookReader' })
    const cfi = 'epubcfi(/6/2[retry-chapter]!/4/2/12:0)'
    const originalSave = store.api.sqliteSaveResource.getMockImplementation()
    let failFirstCfiWrite = true
    store.api.sqliteSaveResource.mockImplementation(async (resourceType: string, payload: Row) => {
      if (failFirstCfiWrite && payload.epubLocation === cfi) {
        failFirstCfiWrite = false
        if (mode === 'reject') throw new Error('owned synthetic rejection')
        return { ok: false, message: 'owned synthetic false result' }
      }
      return originalSave!(resourceType, payload)
    })

    const saveLocation = reader.props('saveLocation') as (value: string) => Promise<void>
    await expect(saveLocation(cfi)).rejects.toThrow()
    expect(store.getRecord('novel', novelId)?.epubLocation).toBe('')
    expect(vm.showEbookReaderV2).toBe(true)

    await vm.closeEbookReaderV2()
    expect(vm.showEbookReaderV2).toBe(false)
    expect(store.getRecord('novel', novelId)?.epubLocation).toBe(cfi)
  })
})
