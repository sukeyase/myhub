import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick } from 'vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { Novel } from '../configs/resources/novel'
import GenericResourceView from '../components/MyhubResourceView.vue'
import { executeActionHandler, openNovelReaderHandler, type ActionHandlerContext } from '../utils/ResourceActionHandlers'
import saveManager from '../utils/SaveManager.ts'
import notify from '../utils/NotificationService.ts'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../services/InsertDriveDialogCoordinator'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../services/dialogRegistry'

const NOVEL_PAGE_CONFIG = {
  id: 'novels', name: '小说', icon: '', settingsKey: 'novels', defaultPageSize: 20,
  resourceTypes: ['Novel'], type: 'Novel',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
  emptyStateConfig: { icon: '', title: '暂无小说', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加小说', editTitle: '编辑小说', addButtonText: '添加小说', editButtonText: '保存' },
  toolbarConfig: { items: [], addButtonText: '添加小说' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const pageConfigLoader = {
    getPageConfig: vi.fn((id: string) => id === 'novels' ? NOVEL_PAGE_CONFIG : undefined),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加小说' })),
    getAllPageConfigs: vi.fn(() => [NOVEL_PAGE_CONFIG]),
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
type SourceStore = {
  api: Record<string, any>
  getRecord: (type: string, id: string) => Row | undefined
  holdNextSave: () => void
  isSaveHeld: () => boolean
  resolveHeldSave: () => void
}

function sourceKey(type: string, id: string): string {
  return `${type.toLowerCase()}:${id}`
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function novelRow(id: string, extension: string): Row {
  return {
    id,
    name: `合成小说 ${id}`,
    description: '',
    tags: [],
    resourceType: 'novel',
    resourcePath: `D:\\owned-reader-fixtures\\${id}.${extension}`,
    addedDate: '2026-10-28T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
    currentPage: 1,
    epubLocation: '',
    storageBinding: null,
  }
}

/** Owned synthetic page/resource store. It never opens the application's SaveData. */
function createSourceStore(rows: Row[]): SourceStore {
  const records = new Map<string, Row>()
  const pageMembers = new Map<string, string[]>()
  const pageId = 'novels'
  pageMembers.set(pageId, [])
  for (const row of rows) {
    const key = sourceKey(String(row.resourceType), String(row.id))
    records.set(key, clone(row))
    pageMembers.get(pageId)!.push(key)
  }
  let holdNextSave = false
  let heldSave: { key: string; record: Row; resolve: (result: { ok: boolean }) => void } | null = null
  const api = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async (requestedPageId: string) => ({
      ok: true,
      data: (pageMembers.get(requestedPageId) ?? [])
        .map(key => records.get(key))
        .filter((record): record is Row => Boolean(record))
        .map(clone),
    })),
    sqliteSavePageResources: vi.fn(async (requestedPageId: string, payload: Row[]) => {
      const keys: string[] = []
      for (const record of payload) {
        const key = sourceKey(String(record.resourceType), String(record.id))
        records.set(key, clone(record))
        keys.push(key)
      }
      pageMembers.set(requestedPageId, keys)
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (resourceType: string, payload: Row) => {
      const key = sourceKey(resourceType, String(payload.id))
      if (holdNextSave) {
        holdNextSave = false
        return new Promise<{ ok: boolean }>(resolve => {
          heldSave = { key, record: clone(payload), resolve }
        })
      }
      records.set(key, clone(payload))
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath?: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: originalPath, binding: null,
    })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'owned-activity' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
  }
  return {
    api,
    getRecord: (type, id) => {
      const record = records.get(sourceKey(type, id))
      return record ? clone(record) : undefined
    },
    holdNextSave: () => { holdNextSave = true },
    isSaveHeld: () => heldSave !== null,
    resolveHeldSave: () => {
      if (!heldSave) throw new Error('No owned source save is held')
      const pending = heldSave
      heldSave = null
      records.set(pending.key, clone(pending.record))
      pending.resolve({ ok: true })
    },
  }
}

const Passthrough = defineComponent({
  name: 'ReaderContractPassthrough',
  inheritAttrs: false,
  setup(_props, { attrs, slots }) {
    return () => h('div', attrs, slots.default?.())
  },
})

const ShellSlots = defineComponent({
  name: 'ReaderContractShellSlots',
  setup(_props, { slots }) {
    return () => h('div', { class: 'reader-contract-shell' }, [
      slots.header?.(), slots.left?.(), slots.main?.(), slots.right?.({ closePanel: () => {} }), slots.default?.(),
    ])
  },
})

const PageFrameSlots = defineComponent({
  name: 'ReaderContractPageFrameSlots',
  setup(_props, { slots }) {
    return () => h('div', { class: 'reader-contract-page-frame' }, [slots.categories?.(), slots.default?.()])
  },
})

const CollectionSlots = defineComponent({
  name: 'ReaderContractCollectionSlots',
  props: { items: { type: Array, default: () => [] }, viewMode: { type: String, default: 'grid' } },
  setup(props, { slots }) {
    return () => h('div', { class: 'reader-contract-collection' }, (props.items as Row[]).map((item, index) =>
      h('div', { class: 'reader-contract-card', key: String(item.id) },
        slots.item?.({ item, index, viewMode: props.viewMode })),
    ))
  },
})

const PdfReaderEventStub = defineComponent({
  name: 'PdfReader',
  props: { filePath: { type: String, default: '' }, initialPage: { type: Number, default: 1 } },
  emits: ['page-changed'],
  setup(_props, { emit }) {
    return () => h('button', { type: 'button', 'data-testid': 'pdf-page-change', onClick: () => emit('page-changed', 5) }, '翻页')
  },
})

const STUBS = {
  AdaptiveWorkspaceShell: ShellSlots,
  LibraryPageFrame: PageFrameSlots,
  ResourceLibraryCollection: CollectionSlots,
  ResourceLibraryFolderTree: Passthrough,
  ResourceContextPanel: Passthrough,
  ResourceLibraryContextContent: Passthrough,
  ResourceLibraryGroupSection: Passthrough,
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
  TextReader: { name: 'TextReader', template: '<div />', props: ['resourceRef', 'title'], emits: ['close'] },
  EbookReader: { name: 'EbookReader', template: '<div />', props: ['filePath', 'saveLocation', 'initialLocation'], emits: ['close'] },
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

function unmountOwned(wrapper: VueWrapper): void {
  const index = mounted.indexOf(wrapper)
  if (index >= 0) mounted.splice(index, 1)
  wrapper.unmount()
}

async function mountNovelPage(store: SourceStore): Promise<VueWrapper> {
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
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
    ],
  })
  routers.push(router)
  await router.push({ name: 'novels' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Novel' },
    attachTo: document.body,
    global: {
      plugins: [pinia, router, i18n],
      components: {
        'fun-context-menu': FunContextMenu,
        'fun-card': Passthrough,
        'fun-tag': Passthrough,
      },
      stubs: STUBS,
    },
  })
  mounted.push(wrapper)
  await vi.waitFor(() => expect(store.api.sqliteGetPageData).toHaveBeenCalled())
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.findComponent({ name: 'MediaCard' }).exists()).toBe(true))
  return wrapper
}

async function openResourceMenu(wrapper: VueWrapper, resourceId: string): Promise<void> {
  const card = wrapper.findAllComponents({ name: 'MediaCard' }).find((candidate) => {
    const item = candidate.props('item') as any
    return String(item?.id?.value ?? item?.id) === resourceId
  })
  if (!card) throw new Error(`Real MediaCard not found for ${resourceId}`)
  await card.trigger('contextmenu', { clientX: 32, clientY: 44 })
  await nextTick()
  await flushPromises()
  expect(document.querySelector('.fun-context-menu')).toBeTruthy()
}

function menuLabel(label: string): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>('.fun-context-label'))
    .find(element => element.textContent?.trim() === label) ?? null
}

async function clickMenuLabel(label: string): Promise<void> {
  const target = menuLabel(label)?.closest('.fun-context-item')
  if (!target) throw new Error(`Real FunContextMenu leaf not found: ${label}`)
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  resetCoordinatorForTest()
  unregisterInsertDriveDialog()
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: { defaultOpenMode: 'internal' } } as any)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  routers.splice(0)
  unregisterInsertDriveDialog()
  resetCoordinatorForTest()
  delete (window as any).electronAPI
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('explicit EPUB V2 resource action contract', () => {
  it('shows V2 only for EPUB and the real context-menu leaf overrides external default', async () => {
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: { defaultOpenMode: 'external' } } as any)
    const store = createSourceStore([
      novelRow('epub-main', 'epub'),
      novelRow('txt-hidden', 'txt'),
      novelRow('pdf-hidden', 'pdf'),
      novelRow('unknown-hidden', 'xyz'),
    ])
    const wrapper = await mountNovelPage(store)
    const vm = wrapper.vm as any

    await openResourceMenu(wrapper, 'txt-hidden')
    expect(menuLabel('使用 EPUB 阅读器 V2')).toBeNull()
    await openResourceMenu(wrapper, 'pdf-hidden')
    expect(menuLabel('使用 EPUB 阅读器 V2')).toBeNull()
    await openResourceMenu(wrapper, 'unknown-hidden')
    expect(menuLabel('使用 EPUB 阅读器 V2')).toBeNull()

    await openResourceMenu(wrapper, 'epub-main')
    expect(menuLabel('使用 EPUB 阅读器 V2')).toBeTruthy()
    await clickMenuLabel('使用 EPUB 阅读器 V2')
    await flushPromises()

    expect(vm.showEbookReaderV2).toBe(true)
    expect(vm.showNovelReader).toBe(false)
    expect(vm.ebookReaderV2FilePath).toBe('D:\\owned-reader-fixtures\\epub-main.epub')
    expect(store.api.openExternal).not.toHaveBeenCalled()
    expect(store.getRecord('novel', 'epub-main')?.visitedSessions).toHaveLength(1)
    expect(store.api.sqliteSaveResource).toHaveBeenCalled()
  })

  it('keeps keyboard focus inside the EPUB dialog and gives settings the first Escape', async () => {
    const store = createSourceStore([novelRow('epub-focus', 'epub')])
    const wrapper = await mountNovelPage(store)
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()

    const vm = wrapper.vm as any
    const novel = vm.items.find((item: Novel) => item.id.value === 'epub-focus')
    await vm.handleDetailAction('read-v2', novel)
    await flushPromises()
    const dialog = document.querySelector<HTMLElement>('.novel-reader-content--epub[role="dialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent).toContain('epub-focus')
    expect(document.activeElement).toBe(dialog)
    expect(opener.hasAttribute('inert')).toBe(true)

    opener.focus()
    expect(dialog?.contains(document.activeElement)).toBe(true)
    const target = document.activeElement as HTMLElement
    target.addEventListener('keydown', event => {
      event.preventDefault()
      event.stopPropagation()
    }, { once: true })
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.querySelector('.novel-reader-content--epub')).toBe(dialog)

    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.querySelector('.novel-reader-content--epub')).toBeNull()
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('persists EPUB location changes through the committed V2 session', async () => {
    const store = createSourceStore([novelRow('epub-progress', 'epub')])
    const wrapper = await mountNovelPage(store)
    const vm = wrapper.vm as any
    const novel = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'epub-progress')

    await openResourceMenu(wrapper, 'epub-progress')
    await clickMenuLabel('使用 EPUB 阅读器 V2')
    await vi.waitFor(() => expect(vm.showEbookReaderV2).toBe(true))
    await vi.waitFor(() => expect(store.getRecord('novel', 'epub-progress')?.visitedSessions).toHaveLength(1))

    const location = 'epubcfi(/6/4[chapter-1]!/4/2/2:17)'
    const saveLocation = wrapper.findComponent({ name: 'EbookReader' }).props('saveLocation') as (cfi: string) => Promise<void>
    await saveLocation(location)
    await flushPromises()

    expect(store.getRecord('novel', 'epub-progress')?.epubLocation).toBe(location)
    expect(novel.epubLocation?.value ?? novel.epubLocation).toBe(location)
  })

  it('ordinary read still follows the external default, while the detail read-v2 action selects V2', async () => {
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ novel: { defaultOpenMode: 'external' } } as any)
    const store = createSourceStore([novelRow('ordinary-text', 'txt'), novelRow('detail-epub', 'epub')])
    const wrapper = await mountNovelPage(store)
    const vm = wrapper.vm as any
    const text = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'ordinary-text')
    const epub = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'detail-epub')

    await vm.handleResourceAction(text)
    expect(store.api.openExternal).toHaveBeenCalledWith('D:\\owned-reader-fixtures\\ordinary-text.txt')
    expect(vm.showEbookReaderV2).toBe(false)

    await vm.handleDetailAction('read-v2', epub)
    await flushPromises()
    expect(vm.showEbookReaderV2).toBe(true)
    expect(store.api.openExternal).toHaveBeenCalledTimes(1)
  })

  it('direct detail read-v2 refuses a non-EPUB resource without external fallback or another reader', async () => {
    const store = createSourceStore([novelRow('detail-txt-v2', 'txt')])
    const wrapper = await mountNovelPage(store)
    const vm = wrapper.vm as any
    const novel = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'detail-txt-v2')

    const result = await vm.handleDetailAction('read-v2', novel)

    expect(result).toEqual({ ok: false, code: 'EPUB_REQUIRED' })
    expect(vm.showNovelReader).toBe(false)
    expect(vm.showEbookReaderV2).toBe(false)
    expect(store.api.openExternal).not.toHaveBeenCalled()
  })

  it('an ACK for the same resource reference does not project an older session into a reopened reader', async () => {
    const store = createSourceStore([novelRow('same-reader-reference', 'pdf')])
    const wrapper = await mountNovelPage(store)
    const vm = wrapper.vm as any
    const novel = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'same-reader-reference')

    await vm.handleResourceAction(novel)
    await vi.waitFor(() => expect(vm.showNovelReader).toBe(true))
    const sessionA = vm.novelReaderSession
    expect(sessionA).toBeTruthy()
    store.holdNextSave()

    await wrapper.findComponent({ name: 'PdfReader' }).find('[data-testid="pdf-page-change"]').trigger('click')
    await vi.waitFor(() => expect(store.isSaveHeld()).toBe(true))

    const openSessionB = vm.handleResourceAction(novel)
    await vi.waitFor(() => expect(vm.novelReaderSession?.key).not.toBe(sessionA.key))
    expect(vm.currentReadingNovel).toBe(novel)
    expect(Number(novel.currentPage?.value ?? novel.currentPage)).toBe(1)

    store.resolveHeldSave()
    await openSessionB
    await flushPromises()

    expect(vm.novelReaderSession?.key).not.toBe(sessionA.key)
    expect(vm.currentReadingNovel).toBe(novel)
    expect(Number(novel.currentPage?.value ?? novel.currentPage)).toBe(1)
    expect(store.getRecord('novel', 'same-reader-reference')?.currentPage).toBe(5)
  })

  it('closes a PDF novel with Escape, restores focus and retires its exit owner', async () => {
    const store = createSourceStore([novelRow('retired-reader-owner', 'pdf')])
    const wrapper = await mountNovelPage(store)
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const vm = wrapper.vm as any
    const novel = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'retired-reader-owner')

    await vm.handleResourceAction(novel)
    await vi.waitFor(() => expect(vm.showNovelReader).toBe(true))
    await vi.waitFor(() => expect(store.getRecord('novel', 'retired-reader-owner')?.visitedSessions).toHaveLength(1))
    await flushPromises()

    const ownersWhileOpen = vm.getPageExitOwners()
    expect(vm.novelReaderSession).toBeTruthy()

    const dialog = document.querySelector<HTMLElement>('.novel-reader-content[role="dialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent)
      .toContain('retired-reader-owner')
    expect(document.activeElement).toBe(dialog)
    expect(opener.hasAttribute('inert')).toBe(true)

    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()

    expect(vm.showNovelReader).toBe(false)
    expect(document.activeElement).toBe(opener)
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(vm.getPageExitOwners()).toHaveLength(ownersWhileOpen.length - 1)
  })

  it.each(['same-id replacement', 'unmount'] as const)(
    'a settings await followed by %s prevents a late internal reader commit',
    async (transition) => {
      const store = createSourceStore([novelRow('deferred-reader-action', 'epub')])
      const wrapper = await mountNovelPage(store)
      const vm = wrapper.vm as any
      const original = vm.items.find((item: any) => String(item.id?.value ?? item.id) === 'deferred-reader-action')
      const settings = deferred<any>()
      vi.mocked(saveManager.loadSettings).mockReturnValueOnce(settings.promise)

      const pendingAction = vm.handleResourceAction(original)
      await vi.waitFor(() => expect(saveManager.loadSettings).toHaveBeenCalled())
      if (transition === 'same-id replacement') {
        vm.items.splice(0, vm.items.length, Novel.fromJSON(novelRow('deferred-reader-action', 'epub')))
      } else {
        unmountOwned(wrapper)
      }
      settings.resolve({ novel: { defaultOpenMode: 'internal' } })
      const result = await pendingAction
      await flushPromises()

      expect(result).toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
      expect(vm.showNovelReader).toBe(false)
      expect(vm.showEbookReaderV2).toBe(false)
      expect(store.api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(store.api.activityAdd).not.toHaveBeenCalled()
      expect(store.api.openExternal).not.toHaveBeenCalled()
    },
  )

  it('the real novel handler fails closed when its internal reader context is missing', async () => {
    const novel = Novel.fromJSON(novelRow('missing-reader-context', 'epub'))
    const context = {
      isElectronEnvironment: true,
      updateResource: vi.fn(async () => undefined),
      getGlobalSettings: vi.fn(async () => ({ novel: { defaultOpenMode: 'internal' } })),
      getFileType: () => 'epub',
    } as unknown as ActionHandlerContext

    const result = await openNovelReaderHandler(novel, context, 'D:\\resolved\\missing-reader-context.epub')

    expect(result).toEqual({ ok: false, code: 'READER_CONTEXT_UNAVAILABLE' })
    expect(context.updateResource).not.toHaveBeenCalled()
    expect(context.commitNovelOpen).toBeUndefined()
    expect(notify.native).not.toHaveBeenCalled()
  })

  it('a SHARED drive retry does not report success for the explicit V2 handler that never ran', async () => {
    const binding = { bindingId: 'owned-drive', volumeId: 'owned-volume', canonicalRoot: 'D:\\owned-reader-fixtures' } as any
    const novel = Novel.fromJSON({ ...novelRow('shared-epub', 'epub'), storageBinding: binding })
    const pathResults = [
      { success: true, status: 'DRIVE_NOT_CONNECTED', binding },
      { success: true, status: 'DRIVE_NOT_CONNECTED', binding },
      { success: true, status: 'AVAILABLE', resolvedPath: 'E:\\rebound\\shared-epub.epub', binding },
    ]
    const openExternal = vi.fn(async () => ({ success: true }))
    ;(window as any).electronAPI = {
      resolveResourcePath: vi.fn(async () => pathResults.shift() ?? { success: true, status: 'AVAILABLE', resolvedPath: 'E:\\rebound\\shared-epub.epub', binding }),
      openExternal,
    }
    let dialogRequest: { operationId: string } | null = null
    registerInsertDriveDialog({ show: options => { dialogRequest = options } })
    const firstContext = {
      isElectronEnvironment: true,
      updateResource: vi.fn(async () => undefined),
      getGlobalSettings: vi.fn(async () => ({ novel: { defaultOpenMode: 'external' } })),
      updateReadingStats: vi.fn(async () => undefined),
      isCurrent: () => true,
    } as unknown as ActionHandlerContext
    const secondCommit = vi.fn(() => true)
    const secondContext = {
      ...firstContext,
      getGlobalSettings: vi.fn(async () => ({ novel: { defaultOpenMode: 'internal' } })),
      updateReadingStats: vi.fn(async () => undefined),
      commitNovelOpen: secondCommit,
      saveNovelProgress: vi.fn(async () => undefined),
    } as unknown as ActionHandlerContext

    const first = executeActionHandler(novel, firstContext)
    await vi.waitFor(() => expect(dialogRequest).toBeTruthy())
    const second = executeActionHandler(novel, secondContext, 'openEpubReaderV2')
    await vi.waitFor(() => expect((window as any).electronAPI.resolveResourcePath).toHaveBeenCalledTimes(2))
    getInsertDriveDialogCoordinator().resolveFound(dialogRequest!.operationId)
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(firstResult).toEqual({ ok: true, action: 'read' })
    expect(secondResult).toEqual({ ok: false, code: 'ACTION_NOT_EXECUTED' })
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith('E:\\rebound\\shared-epub.epub')
    expect(secondCommit).not.toHaveBeenCalled()
    expect(secondContext.updateReadingStats).not.toHaveBeenCalled()
  })
})
