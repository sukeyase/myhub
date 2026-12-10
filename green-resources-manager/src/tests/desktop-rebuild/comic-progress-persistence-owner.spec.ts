/**
 * Synthetic GenericResourceView progress writes with typed Electron API mocks.
 * No database, SaveData, filesystem media, or real IPC is accessed.
 */
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { type Component, type ComponentPublicInstance } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import type { Manga } from '../../configs/resources/manga'
import type { OpenResourceWithIpcResult, OpenResourceWithRequest } from '../../types/resourceOpenWith'
import { createLegacyResourceOpenWithSettings, isResourceOpenWithChoice } from '../../utils/resourceOpenWith'

vi.mock('../../configs/pages/PageConfigLoader', () => {
  const mangaPage = {
    id: 'images',
    name: '漫画',
    icon: '',
    settingsKey: 'images',
    defaultPageSize: 20,
    resourceTypes: ['Manga'],
    type: 'Manga',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  }
  const singleton = {
    getPageConfig: vi.fn((id: string) => id === 'images' ? mangaPage : undefined),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
    getAllPageConfigs: vi.fn(() => [mangaPage]),
  }
  return { pageConfigLoader: singleton, default: singleton, getPageConfigById: vi.fn() }
})
vi.mock('../../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true), show: vi.fn(async () => true), init: vi.fn() },
}))
vi.mock('../../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../../utils/audioPlaybackConfirmation', () => ({
  waitForAudioPlaybackConfirmation: vi.fn(async () => true),
  createAudioConfirmationListener: vi.fn(),
}))

type PageRow = Record<string, unknown>
type Result = { ok: boolean; message?: string }
type ResourceActionOptions = { handlerName?: string }

type SaveMangaReading = (input: {
  resourceId: string
  sourcePageId: string
  sourcePath: string
  currentPage?: number
  visitedAt?: string
}) => Promise<Result & { visitedSessions?: string[] }>
type MediaCoverUpdate = { resourceType: 'manga' | 'video'; resourceId: string; coverPath: string }

interface ApiMock {
  saveMangaReading?: Mock<SaveMangaReading>
  onMediaCoverUpdated: Mock<(callback: (event: MediaCoverUpdate) => void) => () => void>
  onMediaGroupsChanged: Window['electronAPI']['onMediaGroupsChanged']
  readJsonFile: Mock<(path: string) => Promise<{ success: boolean; data?: unknown; error?: string }>>
  writeJsonFile: Mock<(path: string, data: unknown) => Promise<{ success: boolean }>>
  folderList: Mock<(input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>>
  folderChildren: Mock<(input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>>
  folderTreeChildren: Mock<(input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: unknown[] }>>
  folderCreate: Mock<(input: unknown) => Promise<Result>>
  folderUpdate: Mock<(input: unknown) => Promise<Result>>
  folderDelete: Mock<(input: unknown) => Promise<Result>>
  folderAssign: Mock<(input: unknown) => Promise<Result>>
  folderUnassign: Mock<(input: unknown) => Promise<Result>>
  folderGet: Mock<(input: unknown) => Promise<Result>>
  folderSyncTags: Mock<(input: unknown) => Promise<Result>>
  folderAssignMany: Mock<(input: unknown) => Promise<Result>>
  sqliteGetPageData: Mock<(pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<Result>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<Result>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  activityAdd: Mock<(input: unknown) => Promise<Result>>
  openResourceWith: Mock<(request: OpenResourceWithRequest) => Promise<OpenResourceWithIpcResult>>
  recommendQuery: Mock<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>
  resolveResourcePath: Mock<(binding: unknown, rawPath?: string, isWebsite?: boolean) => Promise<{ success: boolean; status?: string; resolvedPath?: string | null; binding?: unknown; error?: { code: string; message: string } }>>
  listFiles: Mock<(path: string) => Promise<{ success: boolean; files?: string[]; error?: string }>>
  listImageFiles: Mock<(path: string) => Promise<{ success: boolean; files?: string[]; error?: string }>>
  listImageFilesInArchive: Mock<(path: string) => Promise<{ success: boolean; files?: string[]; error?: string }>>
}

interface ExitOwner {
  prepareExit(attemptId: string): Promise<{ ok: boolean; code?: string }>
  abortExit(attemptId: string): { ok: boolean; code?: string }
}

interface ResourcePageVm extends ComponentPublicInstance {
  items: Manga[]
  currentAlbum: Manga | null
  currentPageIndex: number
  pages: string[]
  detailPages: string[]
  showComicViewer: boolean
  handleResourceAction(resource: Manga, options?: ResourceActionOptions): Promise<unknown>
  handleComicViewerPageChange(index: number): Promise<void> | void
  getPageExitOwners(): ExitOwner[]
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const stubs: Record<string, Component> = {
  AdaptiveWorkspaceShell: { template: '<div><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
  AppPageHeader: { template: '<div />' },
  LibraryPageFrame: { template: '<div><slot /></div>' },
  FilterSidebar: { template: '<div />' },
  AppIcon: { template: '<span />' },
  BaseView: { template: '<div><slot /></div>' },
  FunGrid: { template: '<div><slot /></div>' },
  MediaCard: { template: '<div class="stub-card" @click="$emit(\'click\')" />', emits: ['click'] },
  MediaGroupCard: { template: '<div />' },
  MediaGroupDetailPanel: { template: '<div />' },
  ExpandableResourceFolderCard: { template: '<div />' },
  FolderChildrenGrid: { template: '<div />' },
  FolderTreeChildren: { template: '<div />' },
  FolderBreadcrumb: { template: '<div />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  ResourceFolderCard: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  DetailPanel: { template: '<div><button class="dp-close" @click="$emit(\'close\')" /><slot /><slot name="extra" /></div>', emits: ['close'] },
  RecommendationSection: { template: '<div />' },
  ResourcesEditDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div><button class="ap-page" @click="$emit(\'page-click\', 1)" /></div>', emits: ['page-click', 'page-change'] },
  ComicViewer: {
    name: 'ComicViewer',
    template: '<div class="comic-stub"><button class="cv-close" @click="$emit(\'close\')" /><button class="cv-next" @click="$emit(\'page-change\', 1)" /></div>',
    props: ['visible', 'album', 'pages', 'initialPageIndex'],
    emits: ['close', 'page-change'],
  },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  GroupCreateDialog: { template: '<div />' },
  GroupMergeConfirmDialog: { template: '<div />' },
  GroupSplitDialog: { template: '<div />' },
}

function controlledOpenWith(request: OpenResourceWithRequest): OpenResourceWithIpcResult {
  const settings = createLegacyResourceOpenWithSettings('internal')
  const choice = request.temporaryChoice ?? request.resourceChoice ?? settings.defaults[request.kind]
  if (!isResourceOpenWithChoice(choice, request.kind)) {
    return { success: false, code: 'OPEN_WITH_INVALID_CHOICE', error: 'Invalid controlled choice' }
  }
  return choice.mode === 'internal'
    ? { success: true, disposition: 'internal' }
    : { success: true, disposition: 'external', mode: choice.mode === 'program' ? 'program' : 'system' }
}

function mangaRow(id: string, resourcePath: string, currentPage = 0): PageRow {
  return {
    id,
    resourceType: 'manga',
    name: id,
    description: '',
    author: '',
    tags: [],
    resourcePath,
    coverPath: '',
    currentPage,
    visitedSessions: ['2026-01-01T00:00:00.000Z'],
    addedDate: '2026-01-01T00:00:00.000Z',
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
    preservedMarker: `keep-${id}`,
  }
}

interface MountOptions {
  rows: PageRow[]
  saveMangaReading?: SaveMangaReading
  listImageFiles?: (path: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
  saveResource?: (resourceType: string, resource: unknown) => Promise<Result>
}

interface MountedPage {
  api: ApiMock
  router: Router
  wrapper: VueWrapper
  page: ResourcePageVm
}

async function mountMangaPage(options: MountOptions): Promise<MountedPage> {
  const api: ApiMock = {
    ...(options.saveMangaReading ? { saveMangaReading: vi.fn(options.saveMangaReading) } : {}),
    onMediaCoverUpdated: vi.fn(() => () => {}),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    readJsonFile: vi.fn(async () => ({ success: false, error: 'not found' })),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: options.rows })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(options.saveResource ?? (async () => ({ ok: true }))),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn(() => () => {}),
    activityAdd: vi.fn(async () => ({ ok: true })),
    openResourceWith: vi.fn(async (request: OpenResourceWithRequest) => controlledOpenWith(request)),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    resolveResourcePath: vi.fn(async (_binding, rawPath) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: rawPath ?? null,
      binding: null,
    })),
    listFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFiles: vi.fn(options.listImageFiles ?? (async () => ({ success: true, files: ['001.jpg', '002.jpg'] }))),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: ['001.jpg', '002.jpg'] })),
  }
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const batchImport = await import('../../composables/useBatchImportCoordinator')
  batchImport.__resetCoordinatorForTest()
  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')

  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'images' })
  await router.isReady()
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: 'Manga' },
    global: { plugins: [pinia, router, i18n], stubs },
  })
  await vi.waitFor(() => expect(api.sqliteGetPageData).toHaveBeenCalled(), { timeout: 5000, interval: 20 })
  await flushPromises()
  return { api, router, wrapper, page: wrapper.vm as ResourcePageVm }
}

async function settle(): Promise<void> {
  await flushPromises()
  await Promise.resolve()
  await flushPromises()
}

let previousElectronApi: PropertyDescriptor | undefined
let mounted: MountedPage[] = []
let deferredReleases: Array<() => void> = []

beforeAll(async () => {
  // Warm Vite's renderer transform before timing any individual behavior case.
  await import('../../components/MyhubResourceView.vue')
}, 15000)

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  mounted = []
  deferredReleases = []
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: { get: () => '0' } })))
})

afterEach(async () => {
  for (const release of deferredReleases.splice(0)) release()
  await settle()
  for (const entry of mounted.splice(0).reverse()) entry.wrapper.unmount()
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else delete (window as Window & { electronAPI?: unknown }).electronAPI
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openManga(page: ResourcePageVm, id: string): Promise<void> {
  await vi.waitFor(() => expect(page.items.length).toBeGreaterThan(0), { timeout: 5000, interval: 20 })
  const manga = page.items.find(item => item.id.value === id)
  if (!manga) throw new Error(`Missing synthetic manga ${id}`)
  await page.handleResourceAction(manga, { handlerName: 'openAlbum' })
  await settle()
}

function savedCandidate(api: ApiMock, index = 0): PageRow {
  const candidate = api.sqliteSaveResource.mock.calls[index]?.[1]
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error('Expected a serialized manga resource candidate')
  }
  return candidate as PageRow
}

describe('comic progress persistence owner', () => {
  it('restores the saved directory position after successful page enumeration', async () => {
    const entry = await mountMangaPage({
      rows: [mangaRow('resume', 'C:\\owned-fixtures\\resume', 3)],
    })
    mounted.push(entry)
    await openManga(entry.page, 'resume')

    expect(entry.page.showComicViewer).toBe(true)
    expect(entry.page.pages).toEqual(['001.jpg', '002.jpg'])
    expect(entry.page.currentPageIndex).toBe(1)
    expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(savedCandidate(entry.api)).toMatchObject({ id: 'resume', currentPage: 2 })
  })

  it('saves the explicit detail-preview page instead of the stored bookmark', async () => {
    const entry = await mountMangaPage({
      rows: [mangaRow('preview', 'C:\\owned-fixtures\\preview', 1)],
      listImageFiles: async () => ({ success: true, files: ['001.jpg', '002.jpg', '003.jpg'] }),
    })
    mounted.push(entry)
    await vi.waitFor(() => expect(entry.page.items.length).toBe(1), { timeout: 5000, interval: 20 })

    await entry.wrapper.find('.stub-card').trigger('click')
    await vi.waitFor(() => expect(entry.page.detailPages).toEqual(['001.jpg', '002.jpg', '003.jpg']), { timeout: 5000, interval: 20 })
    await entry.wrapper.find('.ap-page').trigger('click')
    await settle()

    expect(entry.page.currentPageIndex).toBe(1)
    expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(savedCandidate(entry.api)).toMatchObject({ id: 'preview', currentPage: 2 })
  })

  it('writes native manga reading fields without overwriting a newer cover or marking the whole resource saved', async () => {
    const patch = deferred<Result>()
    deferredReleases.push(() => patch.resolve({ ok: true }))
    const sourcePath = 'C:\\owned-fixtures\\atomic'
    const entry = await mountMangaPage({
      rows: [mangaRow('atomic', sourcePath, 1)],
      saveMangaReading: input => input.visitedAt
        ? Promise.resolve({ ok: true, visitedSessions: [input.visitedAt] })
        : patch.promise,
    })
    mounted.push(entry)
    await openManga(entry.page, 'atomic')
    await vi.waitFor(() => expect(entry.api.saveMangaReading).toHaveBeenCalledWith({
      resourceId: 'atomic', sourcePageId: 'images', sourcePath, visitedAt: expect.any(String),
    }))
    const write = entry.page.handleComicViewerPageChange(1)
    await vi.waitFor(() => expect(entry.api.saveMangaReading).toHaveBeenLastCalledWith({
      resourceId: 'atomic', sourcePageId: 'images', sourcePath, currentPage: 2,
    }))
    const coverUpdated = entry.api.onMediaCoverUpdated.mock.calls[0][0]
    coverUpdated({ resourceType: 'video', resourceId: 'atomic', coverPath: 'video/foreign.jpg' })
    expect(entry.page.items[0].coverPath.value).toBe('')
    coverUpdated({ resourceType: 'manga', resourceId: 'atomic', coverPath: 'manga/new.jpg' })
    patch.resolve({ ok: true })
    await write
    expect(entry.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(entry.page.items[0].coverPath.value).toBe('manga/new.jpg')
    expect(entry.page.items[0].currentPage.value).toBe(2)
  })

  it('persists the 1-based page as a narrow source-row candidate and drains it on page exit', async () => {
    const save = deferred<Result>()
    let saveReleased = false
    deferredReleases.push(() => {
      if (!saveReleased) save.resolve({ ok: true })
    })
    const entry = await mountMangaPage({
      rows: [mangaRow('m1', 'C:\\owned-fixtures\\m1', 1)],
      saveResource: async () => save.promise,
    })
    mounted.push(entry)
    await openManga(entry.page, 'm1')
    const write = entry.page.handleComicViewerPageChange(1)
    await vi.waitFor(() => expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(1), { timeout: 5000, interval: 20 })

    const candidate = savedCandidate(entry.api)
    expect(candidate).toMatchObject({
      id: 'm1',
      resourceType: 'manga',
      currentPage: 2,
      visitedSessions: ['2026-01-01T00:00:00.000Z'],
      preservedMarker: 'keep-m1',
      resourcePath: 'C:\\owned-fixtures\\m1',
      storageBinding: null,
    })
    expect(candidate).not.toHaveProperty('resolvedPath')

    const owners = entry.page.getPageExitOwners()
    const attempts = owners.map((_owner, index) => `comic-page-drain-${index}`)
    let drained = false
    const drain = Promise.all(owners.map((owner, index) => owner.prepareExit(attempts[index]))).then(results => {
      drained = true
      return results
    })
    await settle()
    expect(drained).toBe(false)

    save.resolve({ ok: true })
    saveReleased = true
    await write
    const results = await drain
    expect(results.every(result => result.ok)).toBe(true)
    expect(entry.page.items.find(item => item.id.value === 'm1')?.currentPage.value).toBe(2)
    owners.forEach((owner, index) => owner.abortExit(attempts[index]))
  })

  it('keeps the viewer open on false/rejected saves and retries before a successful close', async () => {
    const entry = await mountMangaPage({
      rows: [mangaRow('m2', 'C:\\owned-fixtures\\m2', 1)],
      saveResource: vi.fn<(resourceType: string, resource: unknown) => Promise<Result>>()
        .mockResolvedValueOnce({ ok: false, message: 'controlled false' })
        .mockRejectedValueOnce(new Error('controlled rejection'))
        .mockResolvedValueOnce({ ok: true }),
    })
    mounted.push(entry)
    await openManga(entry.page, 'm2')
    await entry.page.handleComicViewerPageChange(1)
    await settle()
    expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(entry.page.items.find(item => item.id.value === 'm2')?.currentPage.value).toBe(1)

    await entry.wrapper.find('.cv-close').trigger('click')
    await settle()
    expect(entry.page.showComicViewer).toBe(true)
    expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(2)

    await entry.wrapper.find('.cv-close').trigger('click')
    await settle()
    expect(entry.page.showComicViewer).toBe(false)
    expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(3)
    expect(entry.page.items.find(item => item.id.value === 'm2')?.currentPage.value).toBe(2)
  })

  it('keeps an accepted A write bound to A when B takes over the visible viewer', async () => {
    const save = deferred<Result>()
    let saveReleased = false
    deferredReleases.push(() => {
      if (!saveReleased) save.resolve({ ok: true })
    })
    const entry = await mountMangaPage({
      rows: [
        mangaRow('a', 'C:\\owned-fixtures\\a', 1),
        mangaRow('b', 'C:\\owned-fixtures\\b', 0),
      ],
      listImageFiles: async path => ({
        success: true,
        files: path.endsWith('\\a') ? ['a1.jpg', 'a2.jpg'] : ['b1.jpg', 'b2.jpg'],
      }),
      saveResource: async () => save.promise,
    })
    mounted.push(entry)
    await openManga(entry.page, 'a')
    const writeA = entry.page.handleComicViewerPageChange(1)
    await vi.waitFor(() => expect(entry.api.sqliteSaveResource).toHaveBeenCalledTimes(1), { timeout: 5000, interval: 20 })

    const mangaB = entry.page.items.find(item => item.id.value === 'b')
    if (!mangaB) throw new Error('Missing synthetic manga B')
    const openB = entry.page.handleResourceAction(mangaB, { handlerName: 'openAlbum' })
    const comic = entry.wrapper.findComponent({ name: 'ComicViewer' })
    await vi.waitFor(() => expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg']), { timeout: 5000, interval: 20 })
    await settle()
    expect(comic.props('album')).toMatchObject({ id: { value: 'b' } })
    expect(entry.page.currentPageIndex).toBe(0)

    save.resolve({ ok: true })
    saveReleased = true
    await writeA
    await openB
    await settle()

    expect(entry.page.currentAlbum?.id.value).toBe('b')
    expect(entry.page.currentPageIndex).toBe(0)
    expect(entry.page.items.find(item => item.id.value === 'b')?.currentPage.value).toBe(0)
    expect(entry.page.items.find(item => item.id.value === 'a')?.currentPage.value).toBe(2)
    expect(savedCandidate(entry.api)).toMatchObject({ id: 'a', resourceType: 'manga', currentPage: 2 })
  })
})
