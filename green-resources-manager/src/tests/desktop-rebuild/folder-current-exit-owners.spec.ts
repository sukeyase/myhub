/**
 * Current-folder child exit-owner consumer contract.
 *
 * FolderWindowPage, GenericResourceView, its real exit controllers, and
 * TextReader stay mounted. Only the documented config loader, Electron-facing
 * responses, and SaveManager public preference boundary are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import FolderWindowPage from '../../pages/FolderWindowPage.vue'
import GenericResourceView from '../../components/GenericResourceView.vue'
import readingZhCN from '../../locales/zh-CN/reading.json'
import { FOLDER_ALLOWED_PAGE_IDS, FOLDER_ID_RE } from '../../constants/folderConstants'
import type { PageConfig, PageConfigLoader, PageConfigMeta } from '../../configs/pages/PageConfigLoader.ts'
import saveManager from '../../utils/SaveManager'
import type {
  BuildTextIndexResult,
  CreateTextSessionInput,
  CreateTextSessionResult,
  ReadTextChunkInput,
  ReadTextChunkResult,
  UpdateReadingStateResult,
} from '../../services/textReadingService'
import type {
  NovelReadingState,
  UpdateNovelReadingStateInput,
} from '../../types/textReading'

interface ExitResult {
  ok: boolean
  code?: string
}

interface ExitOwner {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

interface SyntheticNovel extends Record<string, unknown> {
  id: string
  name: string
  description: string
  tags: string[]
  resourceType: 'novel'
  resourcePath: string
  addedDate: string
  isFavorite: boolean
  visitedSessions: string[]
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

interface SyntheticFolder {
  id: string
  pageId: 'novels'
  name: string
  parentFolderId: string | null
}

interface FolderReply {
  ok: boolean
  data?: SyntheticFolder
  code?: string
  message?: string
}

interface PublicFolderWindowPage {
  getWorkspacePanelsExitOwner(): unknown
  getTextReaderExitOwner(): unknown
}

interface PublicResourcePage {
  handleResourceAction(
    resource: unknown,
    options?: { handlerName?: string }
  ): Promise<unknown> | unknown
  getWorkspacePanelsExitOwner(): unknown
  getTextReaderExitOwner(): unknown
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

interface EventQueue<T> {
  emit(value: T): void
  next(): Promise<T>
  close(): void
}

type GrvPageConfigLoader = Pick<
  PageConfigLoader,
  'ready' | 'getPageConfig' | 'getToolbarConfig' | 'getAllPageConfigs'
>

const { pageConfigLoaderMock } = vi.hoisted(() => {
  const config: PageConfig & {
    type: 'Novel'
    toolbarConfig: PageConfig['toolbarConfig'] & { addButtonText: string }
  } = {
    id: 'novels',
    name: '小说',
    icon: '',
    settingsKey: 'novels',
    defaultPageSize: 20,
    resourceTypes: ['Novel'],
    type: 'Novel',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
    emptyStateConfig: {
      icon: '',
      title: '暂无小说',
      description: '',
      buttonText: '添加',
      buttonAction: '',
    },
    filterConfig: [],
    dialogConfig: {
      addTitle: '添加小说',
      editTitle: '编辑小说',
      addButtonText: '添加小说',
      editButtonText: '保存',
    },
    toolbarConfig: { items: [], addButtonText: '添加小说' },
  }

  const loader = {
    ready: vi.fn(async () => undefined),
    getPageConfig: vi.fn((id: string) => (id === 'novels' ? config : undefined)),
    getToolbarConfig: vi.fn((id: string) => {
      if (id !== 'novels') return null
      return {
        ...config.toolbarConfig,
        sortOptions: config.sortOptions,
        pageType: config.id,
      }
    }),
    getAllPageConfigs: vi.fn((): PageConfigMeta[] => [
      { config, order: 0, isHidden: false, isDefault: true },
    ]),
  } satisfies GrvPageConfigLoader

  return { pageConfigLoaderMock: loader }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => ({
  pageConfigLoader: pageConfigLoaderMock,
}))

// These are display-only children. FolderWindowPage, GRV, controllers and
// TextReader are intentionally not stubbed.
const DISPLAY_STUBS = {
  teleport: true,
  FolderBreadcrumb: { template: '<div class="folder-breadcrumb-stub" />' },
  BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="folder-card-stub" />' },
  FolderChildrenGrid: { template: '<div class="folder-children-stub" />' },
  DetailPanel: { template: '<div class="detail-panel-stub" />', emits: ['close', 'action'] },
  'fun-pagination': { template: '<div class="pagination-stub" />' },
  'fun-empty-state': { template: '<div class="empty-state-stub" />' },
  'fun-context-menu': { template: '<div class="context-menu-stub" />' },
  GameToolbar: { template: '<div class="toolbar-stub" />' },
  ResourcesEditDialog: { template: '<div class="resource-dialog-stub" />' },
  ResourceFolderEditDialog: { template: '<div class="folder-dialog-stub" />' },
  FolderPickerDialog: { template: '<div class="folder-picker-stub" />' },
  BatchImportDialog: { template: '<div class="batch-import-stub" />' },
  BookmarkImportDialog: { template: '<div class="bookmark-import-stub" />' },
  BatchAddTagDialog: { template: '<div class="batch-add-tag-stub" />' },
  BatchDeleteTagDialog: { template: '<div class="batch-delete-tag-stub" />' },
  BatchDeleteConfirmDialog: { template: '<div class="batch-delete-confirm-stub" />' },
  PathUpdateDialog: { template: '<div class="path-update-stub" />' },
  ScraperUpdateDialog: { template: '<div class="scraper-update-stub" />' },
  AlbumPagesGrid: { template: '<div class="album-pages-stub" />' },
  ComicViewer: { template: '<div class="comic-viewer-stub" />' },
  PdfReader: {
    name: 'PdfReader',
    template: '<div class="pdf-reader-stub" />',
    props: ['visible', 'filePath', 'initialPage'],
    emits: ['page-changed'],
  },
  EbookReader: { template: '<div class="ebook-reader-stub" />' },
  ContentView: { template: '<div class="content-view-stub" />' },
  FolderVideosGrid: { template: '<div class="folder-videos-stub" />' },
}

const pendingExternal = new Set<Promise<unknown>>()
const deferredReleases = new Set<() => void>()
const eventQueueClosers: Array<() => void> = []
const mountedViews: VueWrapper[] = []
const routers: Router[] = []

let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousMutationObserverDescriptor: PropertyDescriptor | undefined
let previousResizeObserverDescriptor: PropertyDescriptor | undefined
let previousActivePinia: ReturnType<typeof getActivePinia>
let storageSnapshot: Array<[string, string]> = []

function trackExternal<T>(promise: Promise<T>): Promise<T> {
  pendingExternal.add(promise)
  void promise.then(
    () => pendingExternal.delete(promise),
    () => pendingExternal.delete(promise)
  )
  return promise
}

function createOwnedDeferred<T>(cleanupValue: T): Deferred<T> {
  let settled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    deferredReleases.delete(release)
    resolvePromise(value)
  }
  const reject = (reason: unknown): void => {
    if (settled) return
    settled = true
    deferredReleases.delete(release)
    rejectPromise(reason)
  }
  const release = (): void => resolve(cleanupValue)
  deferredReleases.add(release)
  return { promise, resolve, reject }
}

function createEventQueue<T>(): EventQueue<T> {
  const values: T[] = []
  const waiters: Array<{
    resolve(value: T): void
    reject(reason: unknown): void
  }> = []

  const close = (): void => {
    for (const waiter of waiters.splice(0)) {
      waiter.reject(new Error('Synthetic event queue closed'))
    }
    values.length = 0
  }
  eventQueueClosers.push(close)

  return {
    emit(value: T): void {
      const waiter = waiters.shift()
      if (waiter) waiter.resolve(value)
      else values.push(value)
    },
    next(): Promise<T> {
      if (values.length > 0) {
        const value = values.shift()
        if (value !== undefined) return Promise.resolve(value)
      }
      return new Promise<T>((resolve, reject) => waiters.push({ resolve, reject }))
    },
    close,
  }
}

function makeReadingState(
  overrides: Partial<NovelReadingState> = {}
): NovelReadingState {
  return {
    readProgress: 0,
    currentPage: 0,
    currentChapter: 0,
    readTime: 0,
    totalWords: 0,
    totalChars: 0,
    encoding: 'utf-8',
    // This fixture represents an already initialized reader.
    textFileFingerprint: { size: 80, mtimeMs: 1 },
    ...overrides,
  }
}

function makeReadResult(input: ReadTextChunkInput, text: string): ReadTextChunkResult {
  return {
    ok: true,
    text,
    truncated: true,
    cursorId: input.cursorId || 'cursor-' + input.sessionId,
    startAnchorRef: { anchorId: 1, sessionId: input.sessionId },
    endAnchorRef: { anchorId: 2, sessionId: input.sessionId },
    operationId: input.operationId,
  }
}

function makeNovel(id: string, fileName: string): SyntheticNovel {
  return {
    id,
    name: '合成小说 ' + id,
    description: '',
    tags: [],
    resourceType: 'novel',
    resourcePath: 'C:\\grm-owned-fixtures\\' + fileName,
    addedDate: '2026-10-13T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
  }
}

function currentFolderNovel(view: VueWrapper, resourceId: string): unknown {
  const grv = view.findComponent({ name: 'GenericResourceView' })
  if (!grv.exists()) throw new Error('The current GenericResourceView child is missing')
  const item = ((grv.vm as any).items as any[]).find(candidate =>
    String(candidate.id?.value ?? candidate.id ?? '') === resourceId,
  )
  if (!item) throw new Error(`The loaded current folder Novel instance is missing: ${resourceId}`)
  return item
}

function makeFolder(id: string): SyntheticFolder {
  return { id, pageId: 'novels', name: '合成文件夹 ' + id, parentFolderId: null }
}

function createSyntheticApi(initialFolderIds: string[], initialResources: SyntheticNovel[] = []) {
  const folders = new Map<string, SyntheticFolder>(initialFolderIds.map((id) => [id, makeFolder(id)]))
  const failedFolderIds = new Set<string>()
  const scopedResources = new Map<string, SyntheticNovel[]>()
  const sourceRows: Array<Record<string, unknown>> = initialResources.map(resource => clone(resource))
  for (const folderId of initialFolderIds) scopedResources.set(folderId, initialResources)

  const folderGetRequests = createEventQueue<string>()
  const folderChildrenRequests = createEventQueue<string>()
  const readRequests = createEventQueue<ReadTextChunkInput>()
  const updateRequests = createEventQueue<UpdateNovelReadingStateInput>()
  const heldFolderGets = new Map<string, Deferred<FolderReply>>()
  let nextUpdateGate: Deferred<UpdateReadingStateResult> | null = null
  let sessionSequence = 0

  const api = {
    sqliteGetSettings: vi.fn(() => trackExternal(Promise.resolve({
      ok: true,
      settings: {
        novel: {
          defaultOpenMode: 'internal',
          readerSettings: {
            fontSize: 16,
            lineHeight: 1.6,
            fontFamily: 'Microsoft YaHei, sans-serif',
            backgroundColor: '#ffffff',
            textColor: '#333333',
          },
        },
      },
    }))),
    sqliteGetPageData: vi.fn((_pageId?: string) => trackExternal(Promise.resolve({ ok: true, data: sourceRows.map(row => clone(row)) }))),
    sqliteSavePageResources: vi.fn(() => trackExternal(Promise.resolve({ ok: true }))),
    sqliteSaveResource: vi.fn((_resourceType: string, payload: Record<string, unknown>) => {
      const index = sourceRows.findIndex(row => String(row.id ?? '') === String(payload.id ?? '') &&
        String(row.resourceType ?? '') === String(payload.resourceType ?? _resourceType))
      if (index >= 0) sourceRows[index] = clone(payload)
      return trackExternal(Promise.resolve({ ok: true }))
    }),
    folderList: vi.fn(() => trackExternal(Promise.resolve({ ok: true, data: [] }))),
    folderGet: vi.fn((input: { folderId: string }) => {
      folderGetRequests.emit(input.folderId)
      const held = heldFolderGets.get(input.folderId)
      if (held) {
        heldFolderGets.delete(input.folderId)
        return trackExternal(held.promise)
      }
      if (failedFolderIds.has(input.folderId)) {
        return trackExternal(Promise.resolve({ ok: false, code: 'SYNTHETIC_FOLDER_FAILURE' }))
      }
      const folder = folders.get(input.folderId)
      return trackExternal(Promise.resolve(folder
        ? { ok: true, data: folder }
        : { ok: false, code: 'SYNTHETIC_FOLDER_MISSING' }))
    }),
    folderChildren: vi.fn((input: { folderId: string }) => {
      folderChildrenRequests.emit(input.folderId)
      return trackExternal(Promise.resolve({
        ok: true,
        data: scopedResources.get(input.folderId) ?? [],
      }))
    }),
    folderTreeChildren: vi.fn((_input: { pageId: string; parentFolderId: string | null }) => (
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    )),
    folderAncestors: vi.fn((_input: { folderId: string }) => (
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    )),
    checkFileExists: vi.fn((_path: string) => trackExternal(Promise.resolve({ exists: true }))),
    getFileStats: vi.fn((_path: string) => trackExternal(Promise.resolve({ success: true, isFile: true, size: 24 }))),
    resolveResourcePath: vi.fn((_binding: unknown, rawPath: string) => trackExternal(Promise.resolve({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: rawPath,
      binding: null,
    }))),
    activityAdd: vi.fn(() => trackExternal(Promise.resolve({ ok: true, data: { id: 'synthetic-activity' } }))),
    openExternal: vi.fn(() => trackExternal(Promise.resolve({ success: true }))),
    openFolder: vi.fn(() => trackExternal(Promise.resolve({ success: true }))),
    listImageFiles: vi.fn(() => trackExternal(Promise.resolve({ success: true, files: [] }))),
    listImageFilesInArchive: vi.fn(() => trackExternal(Promise.resolve({ success: true, files: [] }))),
    readJsonFile: vi.fn((_path: string) => trackExternal(Promise.resolve({ success: false }))),
    writeJsonFile: vi.fn((_path: string, _data: unknown) => trackExternal(Promise.resolve({ success: true }))),
    getNovelReadingState: vi.fn((_input: { resourceId: string }) => trackExternal(Promise.resolve({
      ok: true,
      state: makeReadingState(),
    }))),
    createTextSession: vi.fn((_input: CreateTextSessionInput) => {
      sessionSequence += 1
      const result: CreateTextSessionResult = {
        ok: true,
        sessionId: 'folder-text-session-' + sessionSequence,
        detected: 'utf-8',
        encoding: 'utf-8',
        confidence: 'high',
        candidates: [{ encoding: 'utf-8', score: 100, preview: '合成正文' }],
        fileInfo: { size: 24 },
      }
      return trackExternal(Promise.resolve(result))
    }),
    buildTextIndex: vi.fn((input: { sessionId: string; operationId: string }) => {
      const result: BuildTextIndexResult = {
        ok: true,
        totalChars: 80,
        lineCount: 2,
        anchorCount: 2,
        operationId: input.operationId,
      }
      return trackExternal(Promise.resolve(result))
    }),
    readTextChunk: vi.fn((input: ReadTextChunkInput) => {
      readRequests.emit(input)
      return trackExternal(Promise.resolve(makeReadResult(input, '合成正文第一段')))
    }),
    updateNovelReadingState: vi.fn((input: UpdateNovelReadingStateInput) => {
      updateRequests.emit(input)
      const gate = nextUpdateGate
      if (gate) {
        nextUpdateGate = null
        return trackExternal(gate.promise)
      }
      return trackExternal(Promise.resolve({
        ok: true,
        state: makeReadingState(input.patch),
      }))
    }),
    closeTextSession: vi.fn((_input: { sessionId: string }) => trackExternal(Promise.resolve({ ok: true }))),
    closeTextCursor: vi.fn((_input: { sessionId: string; cursorId: string }) => (
      trackExternal(Promise.resolve({ ok: true }))
    )),
    cancelTextOperation: vi.fn((_input: { sessionId: string; operationId: string }) => (
      trackExternal(Promise.resolve({ ok: true }))
    )),
    searchText: vi.fn(() => trackExternal(Promise.resolve({ ok: true, matches: [], truncated: false }))),
    holdFolderGet(folderId: string): Deferred<FolderReply> {
      if (heldFolderGets.has(folderId)) throw new Error('A held folder metadata response already exists')
      const gate = createOwnedDeferred<FolderReply>({ ok: false, code: 'CLEANUP_FOLDER_RELEASE' })
      heldFolderGets.set(folderId, gate)
      return gate
    },
    holdNextUpdate(): Deferred<UpdateReadingStateResult> {
      if (nextUpdateGate) throw new Error('A held reading-state update already exists')
      const gate = createOwnedDeferred<UpdateReadingStateResult>({
        ok: true,
        state: makeReadingState(),
      })
      nextUpdateGate = gate
      return gate
    },
    failFolder(folderId: string): void {
      failedFolderIds.add(folderId)
    },
    setFolder(folder: SyntheticFolder): void {
      folders.set(folder.id, folder)
    },
    folderGetRequests,
    folderChildrenRequests,
    readRequests,
    updateRequests,
  }

  return api
}

type SyntheticApi = ReturnType<typeof createSyntheticApi>

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isPublicFolderWindowPage(value: unknown): value is PublicFolderWindowPage {
  if (!isObject(value)) return false
  return 'getWorkspacePanelsExitOwner' in value &&
    typeof value.getWorkspacePanelsExitOwner === 'function' &&
    'getTextReaderExitOwner' in value &&
    typeof value.getTextReaderExitOwner === 'function'
}

function isPublicResourcePage(value: unknown): value is PublicResourcePage {
  if (!isObject(value)) return false
  return 'getWorkspacePanelsExitOwner' in value &&
    typeof value.getWorkspacePanelsExitOwner === 'function' &&
    'getTextReaderExitOwner' in value &&
    typeof value.getTextReaderExitOwner === 'function' &&
    'handleResourceAction' in value &&
    typeof value.handleResourceAction === 'function'
}

function isExitOwner(value: unknown): value is ExitOwner {
  if (!isObject(value)) return false
  return 'prepareExit' in value &&
    typeof value.prepareExit === 'function' &&
    'abortExit' in value &&
    typeof value.abortExit === 'function' &&
    'commitExit' in value &&
    typeof value.commitExit === 'function'
}

function requireFolderWindowPage(view: VueWrapper): PublicFolderWindowPage {
  if (!isPublicFolderWindowPage(view.vm)) {
    throw new Error('FolderWindowPage public child-owner getters are unavailable')
  }
  return view.vm
}

function requireResourcePage(view: VueWrapper): PublicResourcePage {
  const child = view.findComponent(GenericResourceView)
  if (!child.exists() || !isPublicResourcePage(child.vm)) {
    throw new Error('The mounted real GenericResourceView public surface is unavailable')
  }
  return child.vm
}

function requireExitOwner(value: unknown, label: string): ExitOwner {
  if (!isExitOwner(value)) throw new Error('Expected the real ' + label + ' exit owner')
  return value
}

function captureStorage(storage: Storage): Array<[string, string]> {
  const snapshot: Array<[string, string]> = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) snapshot.push([key, storage.getItem(key) ?? ''])
  }
  return snapshot
}

function restoreDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

async function withDeadline<T>(promise: Promise<T>, label: string, timeoutMs = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(label + ' exceeded the ' + timeoutMs + 'ms deadline')),
      timeoutMs
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function drainExternal(): Promise<void> {
  const deadline = Date.now() + 1000
  while (pendingExternal.size > 0) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error('Synthetic external/public promise drain exceeded 1000ms')
    await withDeadline(
      Promise.allSettled(Array.from(pendingExternal)),
      'Synthetic external/public promise drain',
      remaining
    )
    await flushPromises()
  }
}

function installPublicPreferenceSpies() {
  const getWorkspaceLayout = vi.spyOn(saveManager, 'getWorkspaceLayout')
    .mockImplementation(() => trackExternal(Promise.resolve(null)))
  const saveWorkspaceLayout = vi.spyOn(saveManager, 'saveWorkspaceLayout')
    .mockImplementation(() => trackExternal(Promise.resolve(true)))
  return { getWorkspaceLayout, saveWorkspaceLayout }
}

function apiCallSnapshot(api: SyntheticApi) {
  return {
    sqliteGetSettings: api.sqliteGetSettings.mock.calls.length,
    sqliteGetPageData: api.sqliteGetPageData.mock.calls.length,
    sqliteSavePageResources: api.sqliteSavePageResources.mock.calls.length,
    folderList: api.folderList.mock.calls.length,
    folderGet: api.folderGet.mock.calls.length,
    folderChildren: api.folderChildren.mock.calls.length,
    folderTreeChildren: api.folderTreeChildren.mock.calls.length,
    folderAncestors: api.folderAncestors.mock.calls.length,
    checkFileExists: api.checkFileExists.mock.calls.length,
    getFileStats: api.getFileStats.mock.calls.length,
    resolveResourcePath: api.resolveResourcePath.mock.calls.length,
    activityAdd: api.activityAdd.mock.calls.length,
    openExternal: api.openExternal.mock.calls.length,
    openFolder: api.openFolder.mock.calls.length,
    listImageFiles: api.listImageFiles.mock.calls.length,
    listImageFilesInArchive: api.listImageFilesInArchive.mock.calls.length,
    readJsonFile: api.readJsonFile.mock.calls.length,
    writeJsonFile: api.writeJsonFile.mock.calls.length,
    getNovelReadingState: api.getNovelReadingState.mock.calls.length,
    createTextSession: api.createTextSession.mock.calls.length,
    readTextChunk: api.readTextChunk.mock.calls.length,
    updateNovelReadingState: api.updateNovelReadingState.mock.calls.length,
    closeTextSession: api.closeTextSession.mock.calls.length,
    closeTextCursor: api.closeTextCursor.mock.calls.length,
    cancelTextOperation: api.cancelTextOperation.mock.calls.length,
    searchText: api.searchText.mock.calls.length,
  }
}

function preferenceCallSnapshot(preferences: ReturnType<typeof installPublicPreferenceSpies>) {
  return {
    getWorkspaceLayout: preferences.getWorkspaceLayout.mock.calls.length,
    saveWorkspaceLayout: preferences.saveWorkspaceLayout.mock.calls.length,
  }
}

function pageLoaderCallSnapshot() {
  return {
    ready: pageConfigLoaderMock.ready.mock.calls.length,
    getPageConfig: pageConfigLoaderMock.getPageConfig.mock.calls.length,
    getToolbarConfig: pageConfigLoaderMock.getToolbarConfig.mock.calls.length,
    getAllPageConfigs: pageConfigLoaderMock.getAllPageConfigs.mock.calls.length,
  }
}

async function waitForCurrentPanelOwner(view: VueWrapper): Promise<void> {
  await withDeadline(vi.waitFor(async () => {
    await nextTick()
    await flushPromises()
    const child = view.findComponent(GenericResourceView)
    if (!child.exists() || !isPublicResourcePage(child.vm)) {
      throw new Error('Waiting for the current real GenericResourceView')
    }
    const childOwner = child.vm.getWorkspacePanelsExitOwner()
    if (!isExitOwner(childOwner)) {
      throw new Error('Waiting for the current real workspace-panels owner')
    }
    const parent = requireFolderWindowPage(view)
    if (parent.getWorkspacePanelsExitOwner() !== childOwner) {
      throw new Error('Waiting for the FolderWindowPage getter to match its current child')
    }
  }, { timeout: 1000 }), 'current folder child owner readiness')
}

async function mountFolderWindow(folderId: string, resources: SyntheticNovel[] = []) {
  const api = createSyntheticApi([folderId], resources)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/folder/:folderId', name: 'folder-window', component: FolderWindowPage },
    ],
  })
  routers.push(router)
  await router.push({ name: 'folder-window', params: { folderId }, query: { pageId: 'novels' } })
  await router.isReady()

  const pinia = createPinia()
  setActivePinia(pinia)
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': { reading: readingZhCN } },
    fallbackWarn: false,
    missingWarn: false,
  })
  const view = mount(FolderWindowPage, {
    global: { plugins: [pinia, router, i18n], stubs: DISPLAY_STUBS },
  })
  mountedViews.push(view)

  const requestedFolderId = await withDeadline(api.folderGetRequests.next(), 'initial folder metadata request')
  if (requestedFolderId !== folderId) throw new Error('FolderWindowPage requested unexpected folder metadata')
  const scopedFolderId = await withDeadline(api.folderChildrenRequests.next(), 'initial scoped child-resource request')
  if (scopedFolderId !== folderId) throw new Error('GenericResourceView requested an unexpected scoped folder')
  await waitForCurrentPanelOwner(view)
  await drainExternal()

  return { api, router, view, windowPage: requireFolderWindowPage(view) }
}

function unmountFolderWindow(view: VueWrapper): void {
  const index = mountedViews.indexOf(view)
  if (index >= 0) mountedViews.splice(index, 1)
  view.unmount()
}

async function openTextResource(
  page: PublicResourcePage,
  view: VueWrapper,
  api: SyntheticApi,
  resource: SyntheticNovel
): Promise<ReadTextChunkInput> {
  const firstRead = api.readRequests.next()
  const action = Promise.resolve(page.handleResourceAction(currentFolderNovel(view, resource.id), { handlerName: 'openNovelReader' }))
  const [, readInput] = await withDeadline(
    Promise.all([action, firstRead]),
    'public novel action and real TextReader first read'
  )
  await nextTick()
  await flushPromises()
  if (!view.find('.novel-reader-overlay').exists()) {
    throw new Error('The public resource action did not mount the real TextReader')
  }
  return readInput
}

function settlementFlag(promise: Promise<unknown>): () => boolean {
  let settled = false
  void promise.then(
    () => { settled = true },
    () => { settled = true }
  )
  return () => settled
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousMutationObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'MutationObserver')
  previousResizeObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver')
  previousActivePinia = getActivePinia()
  storageSnapshot = captureStorage(window.localStorage)
  vi.clearAllMocks()
})

afterEach(async () => {
  for (const release of Array.from(deferredReleases)) release()
  for (const view of mountedViews.splice(0).reverse()) view.unmount()

  try {
    await nextTick()
    await flushPromises()
    await drainExternal()
  } finally {
    for (const close of eventQueueClosers.splice(0)) close()
    routers.length = 0
    restoreDescriptor(window, 'electronAPI', previousElectronApiDescriptor)
    restoreDescriptor(window, 'MutationObserver', previousMutationObserverDescriptor)
    restoreDescriptor(window, 'ResizeObserver', previousResizeObserverDescriptor)
    window.localStorage.clear()
    for (const [key, value] of storageSnapshot) window.localStorage.setItem(key, value)
    setActivePinia(previousActivePinia)
    vi.restoreAllMocks()
  }
})

describe('FolderWindowPage current child exit-owner discovery', () => {
  it('returns the current real child owners on an ordinary novels folder without discovery I/O', async () => {
    const preferences = installPublicPreferenceSpies()
    const folderId = 'foldercurrenta01'
    const { api, view, windowPage } = await mountFolderWindow(
      folderId,
      [makeNovel('folder-child-novel-01', 'folder-child-01.txt')]
    )
    expect(FOLDER_ALLOWED_PAGE_IDS.has('novels')).toBe(true)
    expect(FOLDER_ID_RE.test(folderId)).toBe(true)
    expect(api.folderGet).toHaveBeenCalledWith({ folderId })
    expect(api.folderChildren).toHaveBeenCalledWith({ folderId })
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()

    const child = requireResourcePage(view)
    const childPanelsOwner = requireExitOwner(child.getWorkspacePanelsExitOwner(), 'child workspace-panels')
    const callsAtReady = {
      api: apiCallSnapshot(api),
      preferences: preferenceCallSnapshot(preferences),
      pageLoader: pageLoaderCallSnapshot(),
    }

    expect(windowPage.getWorkspacePanelsExitOwner()).toBe(childPanelsOwner)
    expect(windowPage.getWorkspacePanelsExitOwner()).toBe(childPanelsOwner)
    expect(child.getWorkspacePanelsExitOwner()).toBe(childPanelsOwner)
    expect(windowPage.getTextReaderExitOwner()).toBeNull()
    expect(child.getTextReaderExitOwner()).toBeNull()
    expect(apiCallSnapshot(api)).toEqual(callsAtReady.api)
    expect(preferenceCallSnapshot(preferences)).toEqual(callsAtReady.preferences)
    expect(pageLoaderCallSnapshot()).toEqual(callsAtReady.pageLoader)
    expect(preferences.saveWorkspaceLayout).not.toHaveBeenCalled()
  })

  it('delegates a held TXT progress save through the same real reader owner and clears it on the real close control', async () => {
    const preferences = installPublicPreferenceSpies()
    const folderId = 'foldercurrentb02'
    const resource = makeNovel('folder-reader-novel-02', 'reader-02.txt')
    const { api, view, windowPage } = await mountFolderWindow(folderId, [resource])
    const child = requireResourcePage(view)
    const heldInitialSave = api.holdNextUpdate()
    const firstRead = await openTextResource(child, view, api, resource)
    expect(firstRead.maxChars).toBe(1000)

    const initialSaveInput = await withDeadline(api.updateRequests.next(), 'held initial reading-state save')
    expect(initialSaveInput).toEqual(expect.objectContaining({
      resourceId: resource.id,
      sessionId: firstRead.sessionId,
      mode: 'normal-progress',
      patch: expect.objectContaining({ currentPage: 1, readProgress: 9, totalChars: 80 }),
    }))
    expect(initialSaveInput.patch).toStrictEqual({ currentPage: 1, readProgress: 9, totalChars: 80 })
    expect(initialSaveInput.expectedOldState).toEqual(makeReadingState())
    expect(typeof initialSaveInput.sourceOpId).toBe('string')
    expect(initialSaveInput.sourceOpId.length).toBeGreaterThan(0)
    expect(api.updateNovelReadingState.mock.calls[0]?.[0]).toEqual(initialSaveInput)

    const childReaderOwner = requireExitOwner(child.getTextReaderExitOwner(), 'child text-reader')
    const readerOwner = requireExitOwner(windowPage.getTextReaderExitOwner(), 'parent-discovered text-reader')
    expect(readerOwner).toBe(childReaderOwner)
    const attemptId = 'folder-current-reader-held-save'
    const preparation = trackExternal(readerOwner.prepareExit(attemptId))
    expect(readerOwner.prepareExit(attemptId)).toBe(preparation)
    const settled = settlementFlag(preparation)
    await nextTick()
    await flushPromises()
    expect(settled()).toBe(false)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    heldInitialSave.resolve({ ok: true, state: makeReadingState(initialSaveInput.patch) })
    await expect(withDeadline(preparation, 'parent-discovered reader preparation')).resolves.toEqual({ ok: true })
    expect(readerOwner.abortExit(attemptId)).toEqual({ ok: true })
    await flushPromises()
    expect(windowPage.getTextReaderExitOwner()).toBe(readerOwner)
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(1)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    const closeButton = view.find('.btn-close-reader')
    expect(closeButton.exists()).toBe(true)
    await closeButton.trigger('click')
    await nextTick()
    await flushPromises()
    await drainExternal()
    expect(view.find('.novel-reader-overlay').exists()).toBe(false)
    expect(windowPage.getTextReaderExitOwner()).toBeNull()
    expect(api.closeTextCursor).toHaveBeenCalledTimes(1)
    expect(api.closeTextSession).toHaveBeenCalledTimes(1)
    expect(preferences.saveWorkspaceLayout).not.toHaveBeenCalled()
  })

  it('drops A during B metadata, rejects stale owners through invalid and error routes, and clears the live owner on unmount', async () => {
    const folderA = 'foldercurrenta03'
    const folderB = 'foldercurrentb03'
    const folderC = 'foldercurrentc03'
    const errorFolder = 'foldercurrenterr03'
    const { api, router, view, windowPage } = await mountFolderWindow(folderA)
    const childOwnerA = requireResourcePage(view).getWorkspacePanelsExitOwner()
    const ownerA = requireExitOwner(windowPage.getWorkspacePanelsExitOwner(), 'parent-discovered folder A workspace-panels')
    expect(ownerA).toBe(childOwnerA)

    const heldFolderB = api.holdFolderGet(folderB)
    const folderBRequest = api.folderGetRequests.next()
    const folderBChildrenRequest = api.folderChildrenRequests.next()
    await router.push({ name: 'folder-window', params: { folderId: folderB }, query: { pageId: 'novels' } })
    await nextTick()
    expect(await withDeadline(folderBRequest, 'folder B metadata admission')).toBe(folderB)
    expect(windowPage.getWorkspacePanelsExitOwner()).toBeNull()
    expect(windowPage.getTextReaderExitOwner()).toBeNull()

    heldFolderB.resolve({ ok: true, data: makeFolder(folderB) })
    expect(await withDeadline(folderBChildrenRequest, 'folder B scoped child-resource request')).toBe(folderB)
    await waitForCurrentPanelOwner(view)
    await drainExternal()
    const ownerB = requireExitOwner(windowPage.getWorkspacePanelsExitOwner(), 'parent-discovered folder B workspace-panels')
    expect(ownerB).toBe(requireResourcePage(view).getWorkspacePanelsExitOwner())
    expect(ownerB).not.toBe(ownerA)
    expect(windowPage.getWorkspacePanelsExitOwner()).toBe(ownerB)
    await expect(withDeadline(
      trackExternal(ownerA.prepareExit('folder-A-after-replacement')),
      'replaced folder A owner disposal'
    )).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_DISPOSED' })

    const folderGetCallsBeforeInvalidPage = api.folderGet.mock.calls.length
    await router.push({
      name: 'folder-window',
      params: { folderId: 'foldercurrentbad03' },
      query: { pageId: 'unsupported-page' },
    })
    await nextTick()
    await flushPromises()
    expect(windowPage.getWorkspacePanelsExitOwner()).toBeNull()
    expect(windowPage.getTextReaderExitOwner()).toBeNull()
    expect(api.folderGet).toHaveBeenCalledTimes(folderGetCallsBeforeInvalidPage)

    api.failFolder(errorFolder)
    const errorFolderRequest = api.folderGetRequests.next()
    await router.push({
      name: 'folder-window',
      params: { folderId: errorFolder },
      query: { pageId: 'novels' },
    })
    expect(await withDeadline(errorFolderRequest, 'error-folder metadata request')).toBe(errorFolder)
    await flushPromises()
    await nextTick()
    await drainExternal()
    expect(windowPage.getWorkspacePanelsExitOwner()).toBeNull()
    expect(windowPage.getTextReaderExitOwner()).toBeNull()

    api.setFolder(makeFolder(folderC))
    const folderCRequest = api.folderGetRequests.next()
    const folderCChildrenRequest = api.folderChildrenRequests.next()
    await router.push({
      name: 'folder-window',
      params: { folderId: folderC },
      query: { pageId: 'novels' },
    })
    expect(await withDeadline(folderCRequest, 'folder C metadata request')).toBe(folderC)
    expect(await withDeadline(folderCChildrenRequest, 'folder C scoped child-resource request')).toBe(folderC)
    await waitForCurrentPanelOwner(view)
    await drainExternal()
    const ownerC = requireExitOwner(windowPage.getWorkspacePanelsExitOwner(), 'parent-discovered folder C workspace-panels')
    expect(ownerC).toBe(requireResourcePage(view).getWorkspacePanelsExitOwner())
    expect(ownerC).not.toBe(ownerB)
    expect(windowPage.getWorkspacePanelsExitOwner()).toBe(ownerC)

    unmountFolderWindow(view)
    expect(windowPage.getWorkspacePanelsExitOwner()).toBeNull()
    expect(windowPage.getTextReaderExitOwner()).toBeNull()
    await expect(withDeadline(
      trackExternal(ownerC.prepareExit('folder-C-after-unmount')),
      'unmounted folder C owner disposal'
    )).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_DISPOSED' })
  })
})
