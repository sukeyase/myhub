import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import GenericResourceView from '../../components/MyhubResourceView.vue'
import BookmarkImportDialog from '../../components/BookmarkImportDialog.vue'
import { Website } from '../../configs/resources/website'
import { SingleImage } from '../../configs/resources/singleImage'
import { Novel } from '../../configs/resources/novel'
import notify from '../../utils/NotificationService.ts'
import type { CreateBindingResult, StorageBinding } from '../../types/storageBinding'

const pageConfigs = vi.hoisted(() => {
  const configs = {
    singleImage: {
      id: 'single-image',
      name: '单图',
      icon: '',
      settingsKey: 'single-image',
      defaultPageSize: 20,
      resourceTypes: ['SingleImage'],
      type: 'SingleImage',
      displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
      sortOptions: [{ id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' }],
      emptyStateConfig: { icon: '', title: '暂无单图', description: '', buttonText: '添加', buttonAction: '' },
      filterConfig: [],
      dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
      toolbarConfig: { items: [] },
    },
    novels: {
      id: 'novels',
      name: '小说',
      icon: '',
      settingsKey: 'novels',
      defaultPageSize: 20,
      resourceTypes: ['Novel'],
      type: 'Novel',
      displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
      sortOptions: [{ id: 'name-asc', label: '名称升序', field: 'name', order: 'asc' }],
      emptyStateConfig: { icon: '', title: '暂无小说', description: '', buttonText: '添加', buttonAction: '' },
      filterConfig: [],
      dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
      toolbarConfig: { items: [] },
    },
  }
  return { ...configs, websites: { ...configs.novels, id: 'websites', resourceTypes: ['Website'], type: 'Website' } }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => {
  const configs = {
    'single-image': pageConfigs.singleImage,
    novels: pageConfigs.novels,
    websites: pageConfigs.websites,
  }
  const loader = {
    getPageConfig: vi.fn((id: string) => configs[id as keyof typeof configs]),
    getToolbarConfig: vi.fn(() => ({ items: [] })),
    getAllPageConfigs: vi.fn(() => Object.values(configs).map(config => ({ config }))),
  }
  return { pageConfigLoader: loader, default: loader }
})

const DefaultSlotStub = defineComponent({
  setup(_props, { slots }) {
    return () => h('div', null, slots.default?.() ?? [])
  },
})

const WorkspaceShellStub = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  emits: ['update:rightOpen'],
  setup(_props, { slots, emit }) {
    return () => h('div', { class: 'workspace-shell-stub' }, [
      ...(slots.header?.() ?? []),
      ...(slots.left?.() ?? []),
      h('main', null, slots.main?.() ?? []),
      h(
        'aside',
        null,
        slots.right?.({ closePanel: () => emit('update:rightOpen', false) }) ?? [],
      ),
    ])
  },
})

const ResourceLibraryCollectionSlot = defineComponent({
  props: {
    items: { type: Array as PropType<unknown[]>, default: () => [] },
  },
  setup(props, { slots }) {
    return () => h('div', { class: 'resource-library-collection-stub' }, [
      ...props.items.flatMap((item, index) =>
        slots.item?.({ item, index, viewMode: 'grid' }) ?? [],
      ),
      ...(slots.supplemental?.() ?? []),
    ])
  },
})

const TEST_STUBS = {
  default: true,
  AdaptiveWorkspaceShell: WorkspaceShellStub,
  LibraryPageFrame: DefaultSlotStub,
  BaseView: DefaultSlotStub,
  ResourceLibraryCollection: ResourceLibraryCollectionSlot,
  MediaCard: false,
  ResourceLibraryMediaCard: false,
  MediaCardCover: false,
  FunCard: DefaultSlotStub,
  'fun-card': DefaultSlotStub,
}

interface PageRow {
  id: string
  name: string
  resourceType: string
  resourcePath: string
  coverPath?: string
  tags?: string[]
}

const nativeFilePaths = new WeakMap<File, string>()

function makeElectronApi(pageData: PageRow[]) {
  return {
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: {} })),
    sqliteGetPageData: vi.fn(async (_pageId: string) => ({ ok: true, data: pageData })),
    sqliteSavePageResources: vi.fn(async (_pageId: string, _resources: unknown[]) => ({ ok: true })),
    sqliteSaveResource: vi.fn(async (_type: string, _resource: unknown) => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    checkFileExists: vi.fn(async (_filePath: string) => ({ exists: true })),
    getFileStats: vi.fn(async (_filePath: string) => ({ success: true, size: 1, isDirectory: false })),
    importScanSelectedSources: vi.fn(async () => ({ success: true as const, candidates: [], warnings: [], rootPath: '' })),
    createStorageBindingsBatch: vi.fn<(filePaths: string[]) => Promise<{ success: true; data: { results: CreateBindingResult[] } }>>(
      async (filePaths) => ({
        success: true,
        data: { results: filePaths.map(() => ({ success: false, error: { code: 'QA', message: 'not configured' } })) },
      }),
    ),
    getPathForFile: vi.fn((file: File) => nativeFilePaths.get(file) ?? ''),
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: originalPath,
      binding: null,
    })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'qa-activity' } })),
    readJsonFile: vi.fn(async (_filePath: string) => ({ success: false })),
    writeJsonFile: vi.fn(async (_filePath: string, _data: unknown) => ({ success: true })),
    onFoldersChanged: vi.fn(() => () => undefined),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: [] })),
  }
}

type DropPageType = 'SingleImage' | 'Novel' | 'Website'

interface MountedPage {
  wrapper: VueWrapper
  api: ReturnType<typeof makeElectronApi>
  page: {
    items: Array<SingleImage | Novel | Website>
    handleButtonClick: (item: { action: string }) => Promise<void>
    getPageExitOwners: () => Array<{ prepareExit: (id: string) => Promise<{ ok: boolean }> } | null>
  }
}

const mountedWrappers: VueWrapper[] = []
let previousElectronApi: PropertyDescriptor | undefined
let previousActivePinia: ReturnType<typeof getActivePinia>
let previousStorage: Array<[string, string]> = []
let previousHtmlLanguage: { existed: boolean; value: string | null } = { existed: false, value: null }

function captureStorage(): Array<[string, string]> {
  const snapshot: Array<[string, string]> = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (key !== null) snapshot.push([key, window.localStorage.getItem(key) ?? ''])
  }
  return snapshot
}

function restoreElectronApi(): void {
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
}

async function mountPage(type: DropPageType, pageData: PageRow[], folderId?: string): Promise<MountedPage> {
  const api = makeElectronApi(pageData)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })

  const pageConfig = type === 'SingleImage' ? pageConfigs.singleImage : type === 'Novel' ? pageConfigs.novels : pageConfigs.websites
  const pageId = pageConfig.id
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/single-image', name: 'single-image', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
      { path: '/websites', name: 'websites', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: pageId })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': {} },
    fallbackWarn: false,
    missingWarn: false,
  })
  const wrapper = shallowMount(GenericResourceView, {
    props: { resourceType: type, pageConfig, folderWindowScope: folderId ? { folderId, pageId } : null },
    global: { plugins: [pinia, router, i18n], stubs: TEST_STUBS },
  })
  mountedWrappers.push(wrapper)

  await vi.waitFor(() => {
    if (folderId) expect(api.folderChildren).toHaveBeenCalledWith({ folderId })
    else expect(api.sqliteGetPageData).toHaveBeenCalledWith(pageId)
  })
  await flushPromises()
  await nextTick()

  api.sqliteSavePageResources.mockClear()
  return {
    wrapper,
    api,
    page: wrapper.vm as unknown as MountedPage['page'],
  }
}

interface SyntheticTransfer {
  files: FileList
  types: string[]
  dropEffect: DataTransfer['dropEffect']
}

function makeTransfer(files: File[], types: string[] = []): SyntheticTransfer {
  return {
    files: files as unknown as FileList,
    types,
    dropEffect: 'none',
  }
}

function dispatchDragEvent(
  target: Element,
  type: 'dragstart' | 'dragenter' | 'dragover' | 'dragleave' | 'drop',
  transfer: SyntheticTransfer,
  relatedTarget: Element | null = null,
): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent
  Object.defineProperty(event, 'dataTransfer', { configurable: true, value: transfer })
  Object.defineProperty(event, 'relatedTarget', { configurable: true, value: relatedTarget })
  target.dispatchEvent(event)
  return event
}

async function dropOnResourceContent(wrapper: VueWrapper, transfer: SyntheticTransfer): Promise<DragEvent> {
  const target = wrapper.find('.resource-content')
  if (!target.exists()) throw new Error('The mounted GenericResourceView has no .resource-content drop target')
  const event = dispatchDragEvent(target.element, 'drop', transfer)
  await flushPromises()
  await nextTick()
  return event
}

function fileAt(path: string): File {
  const name = path.split(/[\\/]/).pop() || 'resource.png'
  const file = new File(['qa fixture'], name, { type: 'image/png' })
  nativeFilePaths.set(file, path)
  return file
}

function singleImageRow(path: string): PageRow {
  return {
    id: 'qa-existing-image',
    name: 'existing.png',
    resourceType: 'single-image',
    resourcePath: path,
    tags: [],
  }
}

function novelRow(): PageRow {
  return {
    id: 'qa-existing-novel',
    name: 'Existing novel',
    resourceType: 'novel',
    resourcePath: 'C:/qa/books/existing.txt',
    coverPath: 'file:///C:/qa/covers/existing-cover.png',
    tags: [],
  }
}

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousActivePinia = getActivePinia()
  previousStorage = captureStorage()
  previousHtmlLanguage = {
    existed: document.documentElement.hasAttribute('lang'),
    value: document.documentElement.getAttribute('lang'),
  }
})

afterEach(async () => {
  for (const wrapper of mountedWrappers.splice(0).reverse()) wrapper.unmount()
  await nextTick()
  await flushPromises()
  restoreElectronApi()
  window.localStorage.clear()
  for (const [key, value] of previousStorage) window.localStorage.setItem(key, value)
  if (previousHtmlLanguage.existed) {
    document.documentElement.setAttribute('lang', previousHtmlLanguage.value ?? '')
  } else {
    document.documentElement.removeAttribute('lang')
  }
  setActivePinia(previousActivePinia)
  vi.restoreAllMocks()
})

describe('GenericResourceView resource drop identity', () => {
  it('only advertises file drops and keeps the file hover while moving inside the content area', async () => {
    const { wrapper, api } = await mountPage('SingleImage', [singleImageRow('C:/qa/library/existing.png')])
    const content = wrapper.get('.resource-content')
    const card = content.get('.media-card')

    const link = makeTransfer([], ['text/uri-list'])
    const linkEnter = dispatchDragEvent(card.element, 'dragenter', link)
    const linkOver = dispatchDragEvent(card.element, 'dragover', link)
    await nextTick()
    expect(linkEnter.defaultPrevented).toBe(true)
    expect(linkOver.defaultPrevented).toBe(true)
    expect(link.dropEffect).toBe('none')
    expect(content.classes()).not.toContain('drag-over')

    // In protected drag mode, the file marker is visible before FileList is readable.
    const protectedFile = makeTransfer([], ['Files'])
    dispatchDragEvent(card.element, 'dragenter', protectedFile)
    dispatchDragEvent(card.element, 'dragover', protectedFile)
    await nextTick()
    expect(protectedFile.dropEffect).toBe('copy')
    expect(content.classes()).toContain('drag-over')

    dispatchDragEvent(card.element, 'dragleave', protectedFile, content.element)
    await nextTick()
    expect(content.classes()).toContain('drag-over')

    dispatchDragEvent(content.element, 'dragleave', protectedFile)
    await nextTick()
    expect(content.classes()).not.toContain('drag-over')
    dispatchDragEvent(content.element, 'dragover', protectedFile)
    await nextTick()
    expect(content.classes()).toContain('drag-over')

    await dropOnResourceContent(wrapper, makeTransfer([fileAt('C:/qa/library/imported.png')], ['Files']))
    expect(content.classes()).not.toContain('drag-over')
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })


  it('renders the real card image with drag opt-out and ignores a URI-only test drop', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [
      singleImageRow('C:/qa/library/existing.png'),
    ])
    const toastSpy = vi.spyOn(notify, 'toast')
    const cardImage = wrapper.find('.media-card img')
    expect(cardImage.exists()).toBe(true)
    expect(cardImage.attributes('draggable')).toBe('false')

    const existingItem = page.items[0]
    const transfer = makeTransfer([], ['text/uri-list'])
    const dragStart = dispatchDragEvent(cardImage.element, 'dragstart', transfer)
    expect(dragStart.defaultPrevented).toBe(true)

    const drop = await dropOnResourceContent(wrapper, transfer)
    expect(drop.defaultPrevented).toBe(true)
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toBe(existingItem)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('rejects a file payload whose exact path already belongs to a displayed item', async () => {
    const existingPath = 'C:/qa/library/existing.png'
    const { wrapper, api, page } = await mountPage('SingleImage', [singleImageRow(existingPath)])
    const toastSpy = vi.spyOn(notify, 'toast')
    const existingItem = page.items[0]

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(existingPath)]))

    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toBe(existingItem)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(
      'error',
      '添加失败',
      expect.stringContaining('1 个文件添加失败'),
    )
  })

  it('does not add an existing item when Windows path case and separators differ', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [
      singleImageRow('C:/qa/library/existing.png'),
    ])
    const toastSpy = vi.spyOn(notify, 'toast')
    const existingItem = page.items[0]

    await dropOnResourceContent(
      wrapper,
      makeTransfer([fileAt('c:\\qa\\library\\EXISTING.png')]),
    )

    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toBe(existingItem)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(
      'error',
      '添加失败',
      expect.stringContaining('1 个文件添加失败'),
    )
  })

  it('adds a repeated path in one external batch only once and reports the rejected copy', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const toastSpy = vi.spyOn(notify, 'toast')
    const path = 'C:/qa/external/repeated.png'

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(path), fileAt(path)]))

    expect(page.items).toHaveLength(1)
    expect(page.items[0].resourcePath.value).toBe(path)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(api.sqliteSavePageResources.mock.calls[0]?.[0]).toBe('single-image')
    expect(api.sqliteSavePageResources.mock.calls[0]?.[1].map(
      row => (row as { resourcePath?: string }).resourcePath,
    )).toEqual([path])
    expect(toastSpy).toHaveBeenCalledWith(
      'success',
      '添加成功',
      expect.stringContaining('1 个资源'),
    )
  })

  it('expands a native dropped folder and writes the aligned batch StorageBinding before page persistence', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const droppedFolder = 'C:/qa/drop/images'
    const candidatePath = 'C:/qa/drop/images/cover.png'
    const binding: StorageBinding = {
      version: 1,
      stableId: '00000000-0000-0000-0000-000000000001',
      identitySource: 'volume-guid' as const,
      identityReliable: true,
      relativePath: 'qa/drop/images/cover.png',
      entryKind: 'file' as const,
      originalDriveLetter: 'C:',
      volumeLabelHint: 'QA',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    api.getFileStats.mockResolvedValueOnce({ success: true, size: 0, isDirectory: true })
    api.importScanSelectedSources.mockResolvedValueOnce({
      success: true,
      candidates: [{
        absolutePath: candidatePath,
        relativePath: 'cover.png',
        kind: 'file',
        name: 'cover.png',
        extension: '.png',
        suggestedResourceType: 'single-image',
        classifiedResourceType: 'SingleImage',
      }],
      warnings: [],
      rootPath: droppedFolder,
    })
    api.createStorageBindingsBatch.mockResolvedValueOnce({
      success: true,
      data: { results: [{ success: true, data: { binding } }] },
    })

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(droppedFolder)], ['Files']))

    expect(api.getPathForFile).toHaveBeenCalledWith(expect.any(File))
    expect(api.importScanSelectedSources).toHaveBeenCalledWith({
      source: 'drop',
      mode: 'page',
      pageId: 'single-image',
      resourceType: 'SingleImage',
      paths: [droppedFolder],
    })
    expect(api.createStorageBindingsBatch).toHaveBeenCalledExactlyOnceWith([candidatePath])
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.resourcePath.value).toBe(candidatePath)
    expect(page.items[0]?.storageBinding.value).toEqual(binding)
    expect(api.sqliteSavePageResources).toHaveBeenCalledWith('single-image', [expect.objectContaining({
      resourcePath: candidatePath,
      storageBinding: binding,
    })])
  })

  it('waits for an admitted drop during exit and only publishes the row after SQLite accepts it', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const incoming = 'C:/qa/library/approved.png'
    let releaseStats: (stats: { success: boolean; size: number; isDirectory: boolean }) => void = () => {}
    api.getFileStats.mockReturnValueOnce(new Promise(resolve => { releaseStats = resolve }))
    let releaseSave: (result: { ok: boolean }) => void = () => {}
    api.sqliteSavePageResources.mockReturnValueOnce(new Promise(resolve => { releaseSave = resolve }))

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(incoming)]))
    expect(api.getFileStats).toHaveBeenCalledWith(incoming)
    const exitOwner = page.getPageExitOwners().find(Boolean)!
    const exit = exitOwner.prepareExit('drop-save')
    let settled = false
    void exit.then(() => { settled = true })
    await flushPromises()
    expect(settled).toBe(false)
    expect(page.items).toHaveLength(0)

    releaseStats({ success: true, size: 12, isDirectory: false })
    await flushPromises()
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(page.items).toHaveLength(0)
    expect(settled).toBe(false)

    releaseSave({ ok: true })
    await expect(exit).resolves.toEqual({ ok: true })
    expect(page.items.map(item => item.resourcePath.value)).toEqual([incoming])
  })

  it('cancels the drop when its page scope changes while a file probe is pending', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const incoming = 'C:/qa/library/stale.png'
    let releaseStats: (stats: { success: boolean; size: number; isDirectory: boolean }) => void = () => {}
    api.getFileStats.mockReturnValueOnce(new Promise(resolve => { releaseStats = resolve }))

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(incoming)]))
    expect(api.getFileStats).toHaveBeenCalledWith(incoming)
    await wrapper.setProps({ pageConfig: pageConfigs.novels })
    releaseStats({ success: true, size: 12, isDirectory: false })
    await flushPromises()

    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(page.items).toHaveLength(0)
  })

  it('does not expose unsaved dropped rows when SQLite rejects the batch', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const toastSpy = vi.spyOn(notify, 'toast')
    api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false })

    await dropOnResourceContent(wrapper, makeTransfer([fileAt('C:/qa/library/declined.png')]))

    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(page.items).toHaveLength(0)
    expect(toastSpy).toHaveBeenCalledWith('error', '处理失败', expect.any(String))
    expect(toastSpy).not.toHaveBeenCalledWith('success', '添加成功', expect.any(String))
  })


  it('commits dropped files to the active folder without replacing the page collection', async () => {
    const incoming = 'C:/qa/library/scoped.png'
    const { wrapper, api, page } = await mountPage('SingleImage', [], 'qa-folder')
    await dropOnResourceContent(wrapper, makeTransfer([fileAt(incoming)]))

    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('single-image', expect.objectContaining({
      resourcePath: incoming,
      parentFolderId: 'qa-folder',
    }))
    expect(page.items.map(item => item.resourcePath.value)).toEqual([incoming])
  })

  it('deduplicates confirmed bookmarks and leaves rejected database rows out of the website page', async () => {
    const existingUrl = 'https://qa.invalid/already-present'
    const importedUrl = 'https://qa.invalid/preserve#anchor'
    const { wrapper, api, page } = await mountPage('Website', [{
      id: 'qa-existing-site', name: 'Existing website', resourceType: 'website', resourcePath: existingUrl,
    }])
    const dialog = wrapper.getComponent(BookmarkImportDialog)
    const addBookmarks = async () => {
      await page.handleButtonClick({ action: 'showBookmarkImportDialog' })
      expect(dialog.props('visible')).toBe(true)
      dialog.vm.$emit('confirm', [
        { name: 'Existing', url: existingUrl },
        { name: 'Imported', url: importedUrl, tags: ['Browser folder'] },
        { name: 'Duplicate', url: importedUrl },
      ])
      await flushPromises()
    }
    api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false })
    await addBookmarks()
    expect(dialog.props('visible')).toBe(false)
    expect(page.items.map(item => item.resourcePath.value)).toEqual([existingUrl])

    await addBookmarks()
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
    expect(api.sqliteSavePageResources).toHaveBeenLastCalledWith('websites', [
      expect.objectContaining({ resourcePath: existingUrl }),
      expect.objectContaining({ name: 'Imported', resourcePath: importedUrl, tags: ['Browser folder'] }),
    ])
    expect(page.items.map(item => item.resourcePath.value)).toEqual([existingUrl, importedUrl])
  })


  it('still imports same-named external files from different directories as separate resources', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const toastSpy = vi.spyOn(notify, 'toast')
    const left = 'C:/qa/external/left/shared.png'
    const right = 'C:/qa/external/right/shared.png'

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(left), fileAt(right)]))

    expect(page.items).toHaveLength(2)
    expect(page.items.map(item => item.resourcePath.value).sort()).toEqual([left, right])
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(api.sqliteSavePageResources.mock.calls[0]?.[1].map(
      row => (row as { resourcePath?: string }).resourcePath,
    ).sort()).toEqual([left, right])
    expect(toastSpy).toHaveBeenCalledWith(
      'success',
      '添加成功',
      expect.stringContaining('2 个资源'),
    )
  })

  it('does not manufacture a resource path from File.name when Electron supplies no usable path', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const toastSpy = vi.spyOn(notify, 'toast')
    const file = new File(['qa fixture'], 'missing-path.png', { type: 'image/png' })

    await dropOnResourceContent(wrapper, makeTransfer([file]))

    expect(page.items).toHaveLength(0)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.getFileStats).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('error', expect.any(String), expect.any(String))
  })

  it('renders a novel cover separately from resourcePath and rejects its PNG on the novels page', async () => {
    const { wrapper, api, page } = await mountPage('Novel', [novelRow()])
    const toastSpy = vi.spyOn(notify, 'toast')
    const cardImage = wrapper.find('.media-card img')
    expect(cardImage.exists()).toBe(true)
    expect(cardImage.attributes('src')).toContain('existing-cover.png')
    const existingItem = page.items[0]
    if (!(existingItem instanceof Novel)) {
      throw new Error('The novels page did not hydrate its row as a Novel resource')
    }
    expect(existingItem.resourcePath.value).toBe('C:/qa/books/existing.txt')
    expect(existingItem.coverPath.value).toBe('file:///C:/qa/covers/existing-cover.png')

    await dropOnResourceContent(
      wrapper,
      makeTransfer([fileAt('C:/qa/covers/existing-cover.png')]),
    )

    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toBe(existingItem)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(
      'error',
      '资源类型不匹配',
      expect.stringContaining('1 个文件'),
    )
  })

  it('keeps POSIX resource paths case-sensitive when checking existing items', async () => {
    const existingPath = '/qa/library/Case.png'
    const incomingPath = '/qa/library/case.png'
    const { wrapper, api, page } = await mountPage('SingleImage', [singleImageRow(existingPath)])
    const toastSpy = vi.spyOn(notify, 'toast')
    const existingItem = page.items[0]

    await dropOnResourceContent(wrapper, makeTransfer([fileAt(incomingPath)]))

    expect(page.items).toHaveLength(2)
    expect(page.items[0]).toBe(existingItem)
    expect(page.items[1]?.resourcePath.value).toBe(incomingPath)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(api.sqliteSavePageResources.mock.calls[0]?.[1].map(
      row => (row as { resourcePath?: string }).resourcePath,
    )).toEqual([existingPath, incomingPath])
    expect(toastSpy).toHaveBeenCalledWith(
      'success',
      '添加成功',
      expect.stringContaining('1 个资源'),
    )
  })

  it('rejects blank, NUL, relative, and URI file paths before stat, construction, or save', async () => {
    const { wrapper, api, page } = await mountPage('SingleImage', [])
    const toastSpy = vi.spyOn(notify, 'toast')
    const fromJSONSpy = vi.spyOn(SingleImage, 'fromJSON')
    const invalidPaths = [
      '',
      '   ',
      'bad\0path.png',
      'relative.png',
      'http://qa.invalid/remote.png',
      'data:image.png',
      'file:///C:/qa/file.png',
    ]

    await dropOnResourceContent(
      wrapper,
      makeTransfer(invalidPaths.map(path => fileAt(path))),
    )

    expect(page.items).toHaveLength(0)
    expect(api.getFileStats).not.toHaveBeenCalled()
    expect(fromJSONSpy).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(
      'error',
      '添加失败',
      expect.stringContaining('7 个文件添加失败'),
    )
  })

  it('does not reimport a novel cover after an uncancelled card dragstart with a controlled synthetic Files drop', async () => {
    const originalResourceTypes = pageConfigs.novels.resourceTypes
    pageConfigs.novels.resourceTypes = ['Novel', 'SingleImage']

    try {
      const { wrapper, api, page } = await mountPage('Novel', [novelRow()])
      const toastSpy = vi.spyOn(notify, 'toast')
      const cardImage = wrapper.find('.media-card img')
      expect(cardImage.exists()).toBe(true)
      expect(cardImage.attributes('src')).toContain('existing-cover.png')

      const existingItem = page.items[0]
      if (!(existingItem instanceof Novel)) {
        throw new Error('The novels page did not hydrate its row as a Novel resource')
      }
      const coverPath = 'C:/qa/covers/existing-cover.png'
      expect(existingItem.resourcePath.value).toBe('C:/qa/books/existing.txt')
      expect(existingItem.coverPath.value).toBe('file:///C:/qa/covers/existing-cover.png')

      // Synthetic File/path input is only a controlled counterexample; it does not model Chromium's native drag payload.
      const dragStart = dispatchDragEvent(cardImage.element, 'dragstart', makeTransfer([]))
      if (!dragStart.defaultPrevented && cardImage.attributes('draggable') !== 'false') {
        await dropOnResourceContent(wrapper, makeTransfer([fileAt(coverPath)], ['Files']))
      }

      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toBe(existingItem)
      expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
      expect(toastSpy).not.toHaveBeenCalled()
    } finally {
      pageConfigs.novels.resourceTypes = originalResourceTypes
    }
  })

  it('cancels direct DOM dragstart from the cover, title, card root, and exe icon when present', async () => {
    const { wrapper } = await mountPage('Novel', [novelRow()])
    const coverImage = wrapper.find('.media-image img')
    const cardTitle = wrapper.find('.media-title span')
    const cardRoot = wrapper.find('.media-card')

    expect(coverImage.exists()).toBe(true)
    expect(coverImage.attributes('draggable')).toBe('false')
    expect(cardTitle.exists()).toBe(true)
    expect(cardRoot.exists()).toBe(true)

    for (const target of [coverImage, cardTitle, cardRoot]) {
      const dragStart = dispatchDragEvent(target.element, 'dragstart', makeTransfer([]))
      expect(dragStart.defaultPrevented).toBe(true)
    }

    const exeIcon = wrapper.find('.media-title .exe-icon')
    if (exeIcon.exists()) {
      expect(exeIcon.attributes('draggable')).toBe('false')
      const exeDragStart = dispatchDragEvent(exeIcon.element, 'dragstart', makeTransfer([]))
      expect(exeDragStart.defaultPrevented).toBe(true)
    }
  })
})
