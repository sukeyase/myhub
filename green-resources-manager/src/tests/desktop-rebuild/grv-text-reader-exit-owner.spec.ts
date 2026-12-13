/**
 * GRV text-reader exit-owner discovery.
 *
 * The page, public resource dispatcher, TextReader, useTextReading, saver, and
 * SaveManager stay real. Electron-facing page, preference, availability, and
 * text-engine APIs return synthetic responses only; no filesystem or database
 * is opened.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import GenericResourceView from '../../components/MyhubResourceView.vue'
import readingZhCN from '../../locales/zh-CN/reading.json'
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
import type { PageConfig, PageConfigLoader } from '../../configs/pages/PageConfigLoader.ts'

type ReaderPageConfigLoader = Pick<
  PageConfigLoader,
  'getPageConfig' | 'getToolbarConfig' | 'getAllPageConfigs'
>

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

interface ExitResult {
  ok: boolean
  code?: string
}

interface TextReaderExitOwner {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

interface PublicResourcePage {
  handleResourceAction(
    resource: unknown,
    options?: { handlerName?: string }
  ): Promise<unknown> | unknown
  quickLookResourceKey(item: unknown): string | null
  getTextReaderExitOwner(): TextReaderExitOwner | null
}

interface MountedView {
  vm: unknown
  find(selector: string): {
    exists(): boolean
    text(): string
    isVisible(): boolean
    attributes(name: string): string | undefined
    trigger(event: string): Promise<void>
  }
  findAll(selector: string): Array<{ trigger(event: string): Promise<void> }>
  unmount(): void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

const { NOVEL_PAGE_CONFIG } = vi.hoisted(() => {
  const pageConfig: PageConfig & {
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
      addButtonText: '添加',
      editButtonText: '保存',
    },
    toolbarConfig: { items: [], addButtonText: '添加小说' },
  }

  return { NOVEL_PAGE_CONFIG: pageConfig }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => {
  const pageConfigLoader: ReaderPageConfigLoader = {
    getPageConfig: vi.fn((id: string) => (id === 'novels' ? NOVEL_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn((id: string) => {
      const config = id === 'novels' ? NOVEL_PAGE_CONFIG : undefined
      if (!config) return null
      return {
        ...config.toolbarConfig,
        sortOptions: config.sortOptions,
        pageType: config.id,
      }
    }),
    getAllPageConfigs: vi.fn(() => [
      { config: NOVEL_PAGE_CONFIG, order: 0, isHidden: false, isDefault: true },
    ]),
  }

  return { pageConfigLoader }
})

// Display-only children are stubbed. TextReader, GRV, its dispatcher, and
// resource-page/controller code are intentionally not stubbed.
const DISPLAY_STUBS = {
  teleport: true,
  BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="folder-card-stub" />' },
  FolderChildrenGrid: { template: '<div class="folder-children-stub" />' },
  DetailPanel: {
    props: ['item'],
    emits: ['close', 'action'],
    template: '<button type="button" class="detail-reader-trigger" @click="$emit(\'action\', \'read\', item, $event.currentTarget)">开始阅读</button>',
  },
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
const ownedDeferredReleases = new Set<() => void>()
const signalQueueClosers: Array<() => void> = []
const mountedViews: MountedView[] = []
const mountedRoots: HTMLElement[] = []
const routers: Router[] = []
const localeRestorers: Array<() => void> = []
let activeReaderCloseDiagnostic: { caseId: string; events: string[]; emit: boolean } | null = null

function readerCloseDiagnosticEnabled(): boolean {
  return (globalThis as any).process?.env?.GRM_READER_CLOSE_DIAGNOSTIC === '1'
}

function readerThemeR3DiagnosticEnabled(): boolean {
  return (globalThis as any).process?.env?.GRM_READER_THEME_R3_DIAGNOSTIC === '1'
}

function readerFailureSurfaceDiagnosticEnabled(): boolean {
  return (globalThis as any).process?.env?.GRM_READER_FAILURE_SURFACE_DIAGNOSTIC === '1'
}

function readerLifecycleObservationEnabled(): boolean {
  return readerCloseDiagnosticEnabled() || readerThemeR3DiagnosticEnabled() ||
    readerFailureSurfaceDiagnosticEnabled() || activeReaderCloseDiagnostic !== null
}

function recordReaderCloseDiagnostic(event: string): void {
  if (activeReaderCloseDiagnostic) activeReaderCloseDiagnostic.events.push(event)
}

function emitReaderCloseDiagnostic(): void {
  const diagnostic = activeReaderCloseDiagnostic
  activeReaderCloseDiagnostic = null
  if (diagnostic?.emit) console.info('[GRM_READER_CLOSE_DIAGNOSTIC] ' + JSON.stringify({
    caseId: diagnostic.caseId,
    events: diagnostic.events,
  }))
}

const textReaderLifecycleDiagnosticMixin = {
  beforeMount(this: any) {
    if (!readerLifecycleObservationEnabled() || this.$options?.name !== 'TextReader') return
    const instanceId = String(this.$?.uid ?? 'unknown')
    const resourceRef = this.$props?.resourceRef || {}
    const resourceKey = `${String(resourceRef.resourceType ?? '')}:${String(resourceRef.resourceId ?? '')}`
    const reading = this.reading as Record<string, any> | undefined
    recordReaderCloseDiagnostic(`TextReader:beforeMount:${instanceId}:${resourceKey}`)
    if (!reading) {
      recordReaderCloseDiagnostic(`TextReader:reading-unavailable:${instanceId}`)
      return
    }

    const wrapReadingMethod = (methodName: 'open' | 'close', origin: string) => {
      const originalMethod = reading[methodName]
      if (typeof originalMethod !== 'function') {
        recordReaderCloseDiagnostic(`TextReader:method-unavailable:${methodName}:${instanceId}`)
        return
      }
      try {
        vi.spyOn(reading, methodName).mockImplementation((...args: any[]) => {
          const sessionId = String(reading.sessionId?.value ?? 'none')
          recordReaderCloseDiagnostic(`reading.${methodName}:call:origin=${origin}:instance=${instanceId}:resource=${resourceKey}:session=${sessionId}`)
          let result: any
          try {
            result = originalMethod.apply(reading, args)
          } catch (error) {
            recordReaderCloseDiagnostic(`reading.${methodName}:throw:instance=${instanceId}`)
            throw error
          }
          if (result && typeof result.then === 'function') {
            void result.then((value: any) => {
              const resolvedSessionId = String(reading.sessionId?.value ?? 'none')
              recordReaderCloseDiagnostic(`reading.${methodName}:resolved:instance=${instanceId}:session=${resolvedSessionId}`)
            }, (error: unknown) => {
              recordReaderCloseDiagnostic(`reading.${methodName}:rejected:instance=${instanceId}`)
            })
            return result
          }
          recordReaderCloseDiagnostic(`reading.${methodName}:returned:instance=${instanceId}`)
          return result
        })
      } catch {
        recordReaderCloseDiagnostic(`TextReader:method-spy-unavailable:${methodName}:${instanceId}`)
      }
    }

    wrapReadingMethod('open', 'TextReader.onMounted')
    wrapReadingMethod('close', 'TextReader.onBeforeUnmount')
  },
  mounted(this: any) {
    if (readerLifecycleObservationEnabled() && this.$options?.name === 'TextReader') {
      const sessionId = String(this.reading?.sessionId?.value ?? 'none')
      recordReaderCloseDiagnostic(`TextReader:mounted:${String(this.$?.uid ?? 'unknown')}:session=${sessionId}`)
    }
  },
  beforeUnmount(this: any) {
    if (readerLifecycleObservationEnabled() && this.$options?.name === 'TextReader') {
      const sessionId = String(this.reading?.sessionId?.value ?? 'none')
      recordReaderCloseDiagnostic(`TextReader:beforeUnmount:${String(this.$?.uid ?? 'unknown')}:session=${sessionId}`)
    }
  },
}

let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousMutationObserverDescriptor: PropertyDescriptor | undefined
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
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    ownedDeferredReleases.delete(release)
    resolvePromise(value)
  }
  const release = () => resolve(cleanupValue)
  ownedDeferredReleases.add(release)
  return { promise, resolve }
}

function createEventQueue<T>() {
  const values: T[] = []
  const waiters: Array<{
    resolve(value: T): void
    reject(reason: unknown): void
  }> = []

  const close = () => {
    for (const waiter of waiters.splice(0)) {
      waiter.reject(new Error('Synthetic event queue closed'))
    }
    values.length = 0
  }
  signalQueueClosers.push(close)

  return {
    emit(value: T) {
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

function makeReadResult(
  input: ReadTextChunkInput,
  text: string
): ReadTextChunkResult {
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

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createSyntheticApi(rows: SyntheticNovel[] = []) {
  const pageDataRequests = createEventQueue<boolean>()
  const readRequests = createEventQueue<ReadTextChunkInput>()
  const updateRequests = createEventQueue<UpdateNovelReadingStateInput>()
  let sessionSequence = 0
  const readsPerSession = new Map<string, number>()
  let nextReadGate: Deferred<ReadTextChunkResult> | null = null
  let nextUpdateGate: Deferred<UpdateReadingStateResult> | null = null
  const pageRows: Array<Record<string, unknown>> = rows.map(row => clone(row))

  const api = {
    sqliteGetSettings: vi.fn(async () =>
      trackExternal(Promise.resolve({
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
      }))
    ),
    sqliteGetPageData: vi.fn(async () => {
      pageDataRequests.emit(true)
      return trackExternal(Promise.resolve({ ok: true, data: pageRows.map(row => clone(row)) }))
    }),
    sqliteSavePageResources: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true }))
    ),
    sqliteSaveResource: vi.fn(async (_resourceType: string, payload: Record<string, unknown>) => {
      const id = String(payload.id ?? '')
      const type = String(payload.resourceType ?? _resourceType)
      const index = pageRows.findIndex(row => String(row.id ?? '') === id && String(row.resourceType ?? '') === type)
      if (index >= 0) pageRows[index] = clone(payload)
      return trackExternal(Promise.resolve({ ok: true }))
    }),
    folderList: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    ),
    folderChildren: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true, data: [] }))
    ),
    folderGet: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true, data: null }))
    ),
    checkFileExists: vi.fn(async () =>
      trackExternal(Promise.resolve({ exists: true }))
    ),
    getFileStats: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true, size: 24 }))
    ),
    resolveResourcePath: vi.fn(async (_binding: unknown, rawPath: string) =>
      trackExternal(Promise.resolve({
        success: true,
        status: 'AVAILABLE',
        resolvedPath: rawPath,
        binding: null,
      }))
    ),
    activityAdd: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true, data: { id: 'synthetic-activity' } }))
    ),
    openExternal: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true }))
    ),
    openFolder: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true }))
    ),
    listImageFiles: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true, files: [] }))
    ),
    listImageFilesInArchive: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true, files: [] }))
    ),
    readJsonFile: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: false }))
    ),
    writeJsonFile: vi.fn(async () =>
      trackExternal(Promise.resolve({ success: true }))
    ),
    getNovelReadingState: vi.fn(async (_input: { resourceId: string }) =>
      trackExternal(Promise.resolve({ ok: true, state: makeReadingState() }))
    ),
    createTextSession: vi.fn(async (_input: CreateTextSessionInput) => {
      sessionSequence += 1
      const result: CreateTextSessionResult = {
        ok: true,
        sessionId: 'text-session-' + sessionSequence,
        detected: 'utf-8',
        encoding: 'utf-8',
        confidence: 'high',
        candidates: [{ encoding: 'utf-8', score: 100, preview: '合成正文' }],
        fileInfo: { size: 24 },
      }
      recordReaderCloseDiagnostic(`createTextSession:resolved:${result.sessionId}`)
      return trackExternal(Promise.resolve(result))
    }),
    buildTextIndex: vi.fn(async (input: {
      sessionId: string
      operationId: string
    }) => {
      const result: BuildTextIndexResult = {
        ok: true,
        totalChars: 80,
        lineCount: 2,
        anchorCount: 2,
        operationId: input.operationId,
      }
      return trackExternal(Promise.resolve(result))
    }),
    readTextChunk: vi.fn(async (input: ReadTextChunkInput) => {
      readRequests.emit(input)
      const readCount = (readsPerSession.get(input.sessionId) ?? 0) + 1
      readsPerSession.set(input.sessionId, readCount)
      const gate = nextReadGate
      if (gate) {
        nextReadGate = null
        return trackExternal(gate.promise)
      }
      const text = readCount === 1 ? '合成正文第一段' : '合成正文后续段'
      return trackExternal(Promise.resolve(makeReadResult(input, text)))
    }),
    updateNovelReadingState: vi.fn(async (input: UpdateNovelReadingStateInput) => {
      updateRequests.emit(input)
      recordReaderCloseDiagnostic(`updateNovelReadingState:start:${input.sessionId}:${input.mode}`)
      const gate = nextUpdateGate
      if (gate) {
        nextUpdateGate = null
        return trackExternal(gate.promise).then(result => {
          recordReaderCloseDiagnostic(`updateNovelReadingState:result:${input.sessionId}:${input.mode}:${result.ok ? 'ok' : result.code || 'failed'}`)
          return result
        }, error => {
          recordReaderCloseDiagnostic(`updateNovelReadingState:rejected:${input.sessionId}:${input.mode}`)
          throw error
        })
      }
      const result: UpdateReadingStateResult = {
        ok: true,
        state: makeReadingState(input.patch),
      }
      recordReaderCloseDiagnostic(`updateNovelReadingState:result:${input.sessionId}:${input.mode}:ok`)
      return trackExternal(Promise.resolve(result))
    }),
    closeTextSession: vi.fn(async (input: { sessionId: string }) => {
      recordReaderCloseDiagnostic(`closeTextSession:${input.sessionId}`)
      return trackExternal(Promise.resolve({ ok: true }))
    }),
    closeTextCursor: vi.fn(async (_input: {
      sessionId: string
      cursorId: string
    }) => {
      recordReaderCloseDiagnostic(`closeTextCursor:${_input.sessionId}`)
      return trackExternal(Promise.resolve({ ok: true }))
    }),
    cancelTextOperation: vi.fn(async (_input: {
      sessionId: string
      operationId: string
    }) => trackExternal(Promise.resolve({ ok: true }))),
    searchText: vi.fn(async () =>
      trackExternal(Promise.resolve({ ok: true, matches: [], truncated: false }))
    ),
    pageDataRequests,
    readRequests,
    updateRequests,
    holdNextRead() {
      if (nextReadGate) throw new Error('A held text read is already installed')
      const gate = createOwnedDeferred<ReadTextChunkResult>({
        ok: true,
        text: '清理用合成内容',
        truncated: true,
        cursorId: 'cleanup-cursor',
        operationId: 'cleanup-operation',
      })
      nextReadGate = gate
      return gate
    },
    holdNextUpdate() {
      if (nextUpdateGate) throw new Error('A held state update is already installed')
      const gate = createOwnedDeferred<UpdateReadingStateResult>({
        ok: true,
        state: makeReadingState(),
      })
      nextUpdateGate = gate
      return gate
    },
  }
  return api
}

type SyntheticApi = ReturnType<typeof createSyntheticApi>

function apiCallSnapshot(api: SyntheticApi) {
  return {
    sqliteGetSettings: api.sqliteGetSettings.mock.calls.length,
    sqliteGetPageData: api.sqliteGetPageData.mock.calls.length,
    sqliteSavePageResources: api.sqliteSavePageResources.mock.calls.length,
    folderList: api.folderList.mock.calls.length,
    folderChildren: api.folderChildren.mock.calls.length,
    folderGet: api.folderGet.mock.calls.length,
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
    buildTextIndex: api.buildTextIndex.mock.calls.length,
    readTextChunk: api.readTextChunk.mock.calls.length,
    updateNovelReadingState: api.updateNovelReadingState.mock.calls.length,
    closeTextSession: api.closeTextSession.mock.calls.length,
    closeTextCursor: api.closeTextCursor.mock.calls.length,
    cancelTextOperation: api.cancelTextOperation.mock.calls.length,
    searchText: api.searchText.mock.calls.length,
  }
}

function isPublicResourcePage(value: unknown): value is PublicResourcePage {
  if (typeof value !== 'object' || value === null) return false
  return 'handleResourceAction' in value &&
    typeof value.handleResourceAction === 'function' &&
    'getTextReaderExitOwner' in value &&
    typeof value.getTextReaderExitOwner === 'function'
}

function isTextReaderExitOwner(value: unknown): value is TextReaderExitOwner {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value &&
    typeof value.prepareExit === 'function' &&
    'abortExit' in value &&
    typeof value.abortExit === 'function' &&
    'commitExit' in value &&
    typeof value.commitExit === 'function'
}

function requirePageApi(view: MountedView): PublicResourcePage {
  if (!isPublicResourcePage(view.vm)) {
    throw new Error('GRV public resource action or text-reader owner getter is unavailable')
  }
  return view.vm
}

function requireReaderOwner(page: PublicResourcePage): TextReaderExitOwner {
  const owner = page.getTextReaderExitOwner()
  if (!isTextReaderExitOwner(owner)) {
    throw new Error('Expected the mounted TextReader public exit surface')
  }
  return owner
}

function observeTextReaderIdentity(page: PublicResourcePage): {
  instanceId: string
  resourceKey: string
  sessionId: string
} | null {
  const owner = page.getTextReaderExitOwner()
  if (!isTextReaderExitOwner(owner)) return null
  const instance = owner as TextReaderExitOwner & {
    $?: { uid?: number }
    $props?: { resourceRef?: { resourceType?: unknown; resourceId?: unknown } }
    reading?: { sessionId?: { value?: unknown } }
  }
  const resourceRef = instance.$props?.resourceRef || {}
  return {
    instanceId: String(instance.$?.uid ?? 'unknown'),
    resourceKey: `${String(resourceRef.resourceType ?? '')}:${String(resourceRef.resourceId ?? '')}`,
    sessionId: String(instance.reading?.sessionId?.value ?? 'none'),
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
    addedDate: '2026-10-12T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
  }
}

function currentNovel(view: MountedView, resourceId: string): unknown {
  const item = ((view.vm as any).items as any[]).find(candidate =>
    String(candidate.id?.value ?? candidate.id ?? '') === resourceId,
  )
  if (!item) throw new Error(`The loaded current Novel instance is missing: ${resourceId}`)
  return item
}

function captureStorage(storage: Storage): Array<[string, string]> {
  const snapshot: Array<[string, string]> = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) snapshot.push([key, storage.getItem(key) ?? ''])
  }
  return snapshot
}

function restoreDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined
) {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

async function withDeadline<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs = 1000
): Promise<T> {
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
    if (remaining <= 0) throw new Error('Synthetic external API drain exceeded 1000ms')
    await withDeadline(
      Promise.allSettled(Array.from(pendingExternal)),
      'Synthetic external API drain',
      remaining
    )
    await flushPromises()
  }
}

async function mountResourcePage(realTeleport = false, attachToBody = false, rows: SyntheticNovel[] = []) {
  const api = createSyntheticApi(rows)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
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
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': { reading: readingZhCN } },
  })
  const priorLocale = i18n.global.locale.value
  localeRestorers.push(() => {
    i18n.global.locale.value = priorLocale
  })

  const attachRoot = attachToBody ? document.createElement('div') : undefined
  if (attachRoot) {
    attachRoot.dataset.testOwner = 'grv-text-reader-exit-owner'
    document.body.append(attachRoot)
    mountedRoots.push(attachRoot)
  }
  const view = mount(GenericResourceView, {
    props: { resourceType: 'Novel', pageConfig: NOVEL_PAGE_CONFIG },
    ...(attachRoot ? { attachTo: attachRoot } : {}),
    global: {
      plugins: [pinia, router, i18n],
      mixins: readerLifecycleObservationEnabled() ? [textReaderLifecycleDiagnosticMixin] : [],
      stubs: { ...DISPLAY_STUBS, teleport: !realTeleport },
    },
  })
  mountedViews.push(view)
  const mounted: MountedView = view
  await withDeadline(api.pageDataRequests.next(), 'GRV page-data response')
  await nextTick()
  await flushPromises()
  await drainExternal()
  return { api, router, pinia, view: mounted, page: requirePageApi(mounted) }
}

async function openTextResource(
  page: PublicResourcePage,
  view: MountedView,
  api: SyntheticApi,
  resource: SyntheticNovel
): Promise<ReadTextChunkInput> {
  const firstRead = api.readRequests.next()
  const action = Promise.resolve(
    page.handleResourceAction(currentNovel(view, resource.id), { handlerName: 'openNovelReader' })
  )
  const [, readInput] = await withDeadline(
    Promise.all([action, firstRead]),
    'public openNovelReader action and real TextReader first read'
  )
  await nextTick()
  await flushPromises()
  if (!view.find('.novel-reader-overlay').exists()) {
    throw new Error('The public resource action did not mount the real text reader')
  }
  if (!view.find('.novel-text').text().includes('合成正文第一段')) {
    throw new Error('The real TextReader did not render the synthetic text response')
  }
  return readInput
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousMutationObserverDescriptor = Object.getOwnPropertyDescriptor(window, 'MutationObserver')
  previousActivePinia = getActivePinia()
  storageSnapshot = captureStorage(window.localStorage)
})

afterEach(async () => {
  for (const release of Array.from(ownedDeferredReleases)) release()
  for (const view of mountedViews.splice(0).reverse()) view.unmount()
  try {
    await nextTick()
    await flushPromises()
    await drainExternal()
  } finally {
    emitReaderCloseDiagnostic()
    for (const root of mountedRoots.splice(0)) root.remove()
    for (const close of signalQueueClosers.splice(0)) close()
    for (const restoreLocale of localeRestorers.splice(0)) restoreLocale()
    // Each memory router belongs only to its now-unmounted wrapper.
    routers.length = 0
    restoreDescriptor(window, 'electronAPI', previousElectronApiDescriptor)
    restoreDescriptor(window, 'MutationObserver', previousMutationObserverDescriptor)
    window.localStorage.clear()
    for (const [key, value] of storageSnapshot) window.localStorage.setItem(key, value)
    setActivePinia(previousActivePinia)
    vi.restoreAllMocks()
  }
})

describe('GRV current text-reader exit owner discovery', () => {
  it('keeps the close owner mounted until an accepted progress write settles, then releases the session', async () => {
    const resource = makeNovel('close-pending', 'close-pending.txt')
    const { api, view, page } = await mountResourcePage(false, false, [resource])
    const held = api.holdNextUpdate()
    await openTextResource(page, view, api, resource)
    const update = await withDeadline(api.updateRequests.next(), 'accepted progress write')
    const owner = requireReaderOwner(page)
    await view.find('.btn-close-reader').trigger('click')
    await flushPromises()
    expect(view.find('.novel-reader-overlay').exists()).toBe(true)
    expect(page.getTextReaderExitOwner()).toBe(owner)
    expect(api.closeTextSession).not.toHaveBeenCalled()
    held.resolve({ ok: true, state: makeReadingState(update.patch) })
    await drainExternal()
    await flushPromises()
    expect(api.closeTextSession).toHaveBeenCalledTimes(1)
    expect(view.find('.novel-reader-overlay').exists()).toBe(false)
    expect(page.getTextReaderExitOwner()).toBeNull()
  })

  it('retains failed close progress in the real body Teleport fixture and retries the same reader', async () => {
    const resource = makeNovel('close-failed', 'close-failed.txt')
    const { api, view, page } = await mountResourcePage(true, true, [resource])

    const firstRead = api.readRequests.next()
    const opening = Promise.resolve(page.handleResourceAction(currentNovel(view, resource.id), { handlerName: 'openNovelReader' }))
    const [, firstReadInput] = await withDeadline(Promise.all([opening, firstRead]), 'failed-close real Teleport open')
    await nextTick()
    await flushPromises()
    await drainExternal()
    const firstRenderedText = document.body.querySelector('.novel-text')?.textContent || ''
    if (!firstRenderedText.includes('合成正文第一段')) throw new Error('The real Teleport reader did not render its synthetic first page')

    const initialUpdate = await withDeadline(api.updateRequests.next(), 'failed-close real Teleport initial progress write')
    await drainExternal()
    const readerBeforeFailure = observeTextReaderIdentity(page)
    if (!readerBeforeFailure) throw new Error('The real Teleport TextReader owner is missing before failure')

    const heldFailure = api.holdNextUpdate()
    const pendingUpdate = api.updateRequests.next()
    const nextRead = api.readRequests.next()
    const nextButton = document.body.querySelector<HTMLButtonElement>('.novel-reader-content .btn-nav:last-child')
    if (!nextButton) throw new Error('The real Teleport next-page button is missing')
    nextButton.click()
    const failedRead = await withDeadline(nextRead, 'failed-close real Teleport next-page read')
    const failedUpdate = await withDeadline(pendingUpdate, 'failed-close real Teleport held progress write')
    await flushPromises()

    const closeButton = document.body.querySelector<HTMLButtonElement>('.novel-reader-content .btn-close-reader')
    if (!closeButton) throw new Error('The real Teleport close button is missing')
    closeButton.click()
    await flushPromises()
    const overlayOpenWhilePending = document.body.querySelector('.novel-reader-overlay') !== null
    const closeCallsWhilePending = api.closeTextSession.mock.calls.length
    const sameOwnerWhilePending = observeTextReaderIdentity(page)?.instanceId === readerBeforeFailure.instanceId

    heldFailure.resolve({ ok: false, code: 'DATABASE_BUSY' })
    await flushPromises()
    await drainExternal()
    await flushPromises()

    const dialog = document.body.querySelector<HTMLElement>('.novel-reader-content')
    const errorSurface = document.body.querySelector<HTMLElement>('.reader-close-error[role="alert"]')
    const overlayOpenAfterFailure = document.body.querySelector('.novel-reader-overlay') !== null
    const dialogRoleIsCorrect = dialog?.getAttribute('role') === 'dialog'
    const dialogIsModal = dialog?.getAttribute('aria-modal') === 'true'
    const errorIsVisible = Boolean(errorSurface && window.getComputedStyle(errorSurface).display !== 'none' && errorSurface.textContent?.trim())
    const readerAfterFailure = observeTextReaderIdentity(page)
    const sameInstanceAfterFailure = Boolean(readerAfterFailure && readerAfterFailure.instanceId === readerBeforeFailure.instanceId)
    const sameResourceAfterFailure = Boolean(readerAfterFailure && readerAfterFailure.resourceKey === readerBeforeFailure.resourceKey)
    const sameSessionAfterFailure = Boolean(readerAfterFailure && readerAfterFailure.sessionId === readerBeforeFailure.sessionId)
    const closeCallsAfterFailure = api.closeTextSession.mock.calls.length
    const createdSessionsAfterFailure = api.createTextSession.mock.calls.length

    api.updateNovelReadingState.mockImplementation(async input => ({ ok: true, state: makeReadingState(input.patch) }))
    const retryCloseButton = document.body.querySelector<HTMLButtonElement>('.novel-reader-content .btn-close-reader')
    if (!retryCloseButton) throw new Error('The real Teleport close button is missing for retry')
    retryCloseButton.click()
    await flushPromises()
    await drainExternal()
    const overlayClosedAfterRetry = document.body.querySelector('.novel-reader-overlay') === null
    const closeCallsAfterRetry = api.closeTextSession.mock.calls.length
    const closedSessionId = String(api.closeTextSession.mock.calls[0]?.[0]?.sessionId ?? 'none')
    const ownerGoneAfterRetry = page.getTextReaderExitOwner() === null

    expect(firstReadInput.sessionId).toBe(initialUpdate.sessionId)
    expect(failedRead.sessionId).toBe(readerBeforeFailure.sessionId)
    expect(failedUpdate.sessionId).toBe(readerBeforeFailure.sessionId)
    expect(failedUpdate.mode).toBe('normal-progress')
    expect(overlayOpenWhilePending).toBe(true)
    expect(sameOwnerWhilePending).toBe(true)
    expect(closeCallsWhilePending).toBe(0)
    expect(overlayOpenAfterFailure).toBe(true)
    expect(dialogRoleIsCorrect).toBe(true)
    expect(dialogIsModal).toBe(true)
    expect(errorIsVisible).toBe(true)
    expect(sameInstanceAfterFailure).toBe(true)
    expect(sameResourceAfterFailure).toBe(true)
    expect(sameSessionAfterFailure).toBe(true)
    expect(createdSessionsAfterFailure).toBe(1)
    expect(closeCallsAfterFailure).toBe(0)
    expect(overlayClosedAfterRetry).toBe(true)
    expect(closeCallsAfterRetry).toBe(1)
    expect(closedSessionId).toBe(readerBeforeFailure.sessionId)
    expect(ownerGoneAfterRetry).toBe(true)
  })

  it('teleports the real reader outside shell stacking contexts and cleans up after close/reopen', async () => {
    const resources = ['teleport-01', 'teleport-02'].map(id => makeNovel(id, `${id}.txt`))
    const { api, view, page } = await mountResourcePage(true, false, resources)
    for (const resource of resources) {
      const id = resource.id
      const read = api.readRequests.next()
      await page.handleResourceAction(currentNovel(view, id), { handlerName: 'openNovelReader' })
      await withDeadline(read, 'teleported reader first read')
      await nextTick()
      await flushPromises()
      const overlay = document.body.querySelector('.novel-reader-overlay')
      expect(overlay?.parentElement).toBe(document.body)
      expect(view.find('.novel-reader-overlay').exists()).toBe(false)
      expect(overlay?.querySelector('.novel-text')?.textContent).toContain('合成正文第一段')
      expect(page.getTextReaderExitOwner()).not.toBeNull()
      const close = overlay?.querySelector<HTMLButtonElement>('.btn-close-reader')
      expect(close).toBeTruthy()
      close!.click()
      await nextTick()
      await flushPromises()
      await drainExternal()
      expect(document.body.querySelector('.novel-reader-overlay')).toBeNull()
      expect(page.getTextReaderExitOwner()).toBeNull()
    }
    expect(api.closeTextSession).toHaveBeenCalledTimes(2)
  })

  it('owns the teleported TXT dialog, contains focus, and returns focus after the saved close', async () => {
    const resource = makeNovel('focus-owner-01', 'focus-owner.txt')
    const { api, view, page } = await mountResourcePage(true, true, [resource])
    const opener = document.createElement('button')
    opener.type = 'button'
    opener.textContent = 'Synthetic novel opener'
    document.body.append(opener)
    opener.focus()

    try {
      const firstRead = api.readRequests.next()
      const opening = Promise.resolve(page.handleResourceAction(
        currentNovel(view, resource.id),
        { handlerName: 'openNovelReader' }
      ))
      await withDeadline(Promise.all([opening, firstRead]), 'owned teleported reader first read')
      await nextTick()
      await flushPromises()
      await drainExternal()
      const dialog = document.body.querySelector<HTMLElement>('.novel-reader-content')
      const closeButton = document.body.querySelector<HTMLButtonElement>('.btn-close-reader')
      const workspace = document.body.querySelector<HTMLElement>('.generic-resource-workspace')
      if (!dialog || !closeButton || !workspace) throw new Error('The teleported TXT focus scope is incomplete')
      let appRoot: HTMLElement = workspace
      while (appRoot.parentElement && appRoot.parentElement !== document.body) {
        appRoot = appRoot.parentElement
      }

      expect(dialog.getAttribute('role')).toBe('dialog')
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.getAttribute('aria-labelledby')).toBeTruthy()
      expect(document.activeElement).toBe(dialog)
      expect(appRoot.hasAttribute('inert')).toBe(true)
      expect(appRoot.getAttribute('aria-hidden')).toBe('true')

      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      dialog.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(closeButton)

      const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
      closeButton.dispatchEvent(shiftTab)
      expect(shiftTab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(document.body.querySelector('.btn-nav:last-child'))

      opener.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      expect(document.activeElement).not.toBe(opener)
      expect(dialog.contains(document.activeElement)).toBe(true)

      const searchButton = document.body.querySelector<HTMLButtonElement>('.reader-toolbar .btn-tool')
      if (!searchButton) throw new Error('The reader search trigger is missing')
      searchButton.click()
      await nextTick()
      expect(document.activeElement).toBe(document.body.querySelector('.search-input'))

      const closeSearch = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      dialog.dispatchEvent(closeSearch)
      await nextTick()
      expect(closeSearch.defaultPrevented).toBe(true)
      expect(document.body.querySelector('.search-panel')).toBeNull()
      expect(document.activeElement).toBe(searchButton)

      const closeReader = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      dialog.dispatchEvent(closeReader)
      await flushPromises()
      await drainExternal()
      await nextTick()
      expect(closeReader.defaultPrevented).toBe(true)
      expect(document.body.querySelector('.novel-reader-overlay')).toBeNull()
      expect(appRoot.hasAttribute('inert')).toBe(false)
      expect(appRoot.hasAttribute('aria-hidden')).toBe(false)
      expect(opener.hasAttribute('inert')).toBe(false)
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })

  it('returns to the detail reader trigger or matching card through the workspace action', async () => {
    const resource = makeNovel('detail-focus-owner', 'detail-focus-owner.txt')
    const { api, view, page } = await mountResourcePage(true, true, [resource])
    const item = currentNovel(view, resource.id)
    const workspace = document.querySelector<HTMLElement>('.generic-resource-workspace')!
    const key = page.quickLookResourceKey(item)
    const card = Array.from(workspace.querySelectorAll<HTMLElement>('[data-quicklook-key]'))
      .find(element => element.dataset.quicklookKey === key)
    if (!card) throw new Error('Missing the current novel card')
    card.click()
    await nextTick()
    const opener = workspace.querySelector<HTMLButtonElement>('.detail-reader-trigger')
    if (!opener) throw new Error('Missing the detail reader action')

    const firstRead = api.readRequests.next()
    opener.click()
    await withDeadline(firstRead, 'detail reader first read')
    await flushPromises()
    await drainExternal()
    const dialog = document.querySelector<HTMLElement>('.novel-reader-content')!
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    await drainExternal()
    await nextTick()
    expect(document.querySelector('.novel-reader-overlay')).toBeNull()
    expect(document.activeElement).toBe(opener.isConnected ? opener : card)
  })
  it('returns null on a ready page without an open text reader and performs no discovery I/O', async () => {
    const { api, view, page } = await mountResourcePage()
    const before = apiCallSnapshot(api)

    expect(page.getTextReaderExitOwner()).toBeNull()
    expect(page.getTextReaderExitOwner()).toBeNull()
    expect(page.getTextReaderExitOwner()).toBeNull()
    expect(view.find('.novel-reader-overlay').exists()).toBe(false)
    expect(apiCallSnapshot(api)).toEqual(before)
  })

  it('discovers the live text owner and waits for a held read and save before commit closes its session', async () => {
    const resource = makeNovel('novel-owner-01', 'owner-01.txt')
    const { api, view, page } = await mountResourcePage(false, false, [resource])
    const heldInitialSave = api.holdNextUpdate()
    const firstRead = await openTextResource(page, view, api, resource)
    expect(firstRead.maxChars).toBe(1000)

    const initialSaveInput = await withDeadline(
      api.updateRequests.next(),
      'held initial reading-state save'
    )
    expect(initialSaveInput).toEqual(expect.objectContaining({
      resourceId: resource.id,
      sessionId: firstRead.sessionId,
      mode: 'normal-progress',
      patch: expect.objectContaining({ currentPage: 1, readProgress: 9, totalChars: 80 }),
    }))
    expect(initialSaveInput.patch).toStrictEqual({ currentPage: 1, readProgress: 9, totalChars: 80 })
    expect(api.updateNovelReadingState.mock.calls[0]?.[0]).toEqual(initialSaveInput)
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(1)

    const owner = requireReaderOwner(page)
    expect(page.getTextReaderExitOwner()).toBe(owner)

    const initialPrimeId = 'grv-text-owner-initial-prime-01'
    const initialPrepare = owner.prepareExit(initialPrimeId)
    let initialPrepareSettled = false
    void initialPrepare.then(
      () => { initialPrepareSettled = true },
      () => { initialPrepareSettled = true }
    )
    await nextTick()
    await flushPromises()
    expect(initialPrepareSettled).toBe(false)
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(1)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    heldInitialSave.resolve({
      ok: true,
      state: makeReadingState(initialSaveInput.patch),
    })
    const initialPrepareResult = await withDeadline(
      initialPrepare,
      'initial reading-state save acknowledgement'
    )
    expect(initialPrepareResult).toEqual({ ok: true })
    expect(owner.abortExit(initialPrimeId)).toEqual({ ok: true })
    await drainExternal()
    await flushPromises()
    expect(page.getTextReaderExitOwner()).toBe(owner)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    const baselineUpdateCalls = api.updateNovelReadingState.mock.calls.length
    expect(baselineUpdateCalls).toBe(1)

    const heldRead = api.holdNextRead()
    const heldSave = api.holdNextUpdate()
    const nextRead = api.readRequests.next()
    const navButtons = view.findAll('.btn-nav')
    const nextButton = navButtons[1]
    if (!nextButton) throw new Error('The real TextReader next-page control is missing')
    await nextButton.trigger('click')
    const nextReadInput = await withDeadline(nextRead, 'held real next-page read')

    const attemptId = 'grv-text-owner-attempt-01'
    const prepare = owner.prepareExit(attemptId)
    let prepareSettled = false
    void prepare.then(
      () => { prepareSettled = true },
      () => { prepareSettled = true }
    )
    expect(owner.prepareExit(attemptId)).toBe(prepare)
    await nextTick()
    await flushPromises()
    expect(prepareSettled).toBe(false)
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(baselineUpdateCalls)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    heldRead.resolve(makeReadResult(nextReadInput, '合成正文第二段'))
    const saveInput = await withDeadline(api.updateRequests.next(), 'held public reading-state save')
    await flushPromises()
    expect(saveInput.resourceId).toBe(resource.id)
    expect(saveInput.sessionId).toBe(nextReadInput.sessionId)
    expect(saveInput.mode).toBe('normal-progress')
    expect(typeof saveInput.patch.currentPage).toBe('number')
    expect(saveInput.patch.currentPage ?? 0).toBeGreaterThan(0)
    expect(api.updateNovelReadingState.mock.calls[baselineUpdateCalls]?.[0]).toEqual(saveInput)
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(baselineUpdateCalls + 1)
    expect(prepareSettled).toBe(false)
    expect(api.closeTextCursor).not.toHaveBeenCalled()
    expect(api.closeTextSession).not.toHaveBeenCalled()

    heldSave.resolve({
      ok: true,
      state: makeReadingState(saveInput.patch),
    })
    expect(await withDeadline(prepare, 'text-reader prepare acknowledgement')).toEqual({ ok: true })
    const callsAtReady = apiCallSnapshot(api)
    expect(page.getTextReaderExitOwner()).toBe(owner)
    expect(page.getTextReaderExitOwner()).toBe(owner)
    expect(apiCallSnapshot(api)).toEqual(callsAtReady)
    expect(view.find('.novel-reader-overlay').exists()).toBe(true)

    expect(await withDeadline(owner.commitExit(attemptId), 'text-reader commit')).toEqual({ ok: true })
    await drainExternal()
    expect(api.updateNovelReadingState).toHaveBeenCalledTimes(baselineUpdateCalls + 1)
    expect(api.closeTextCursor).toHaveBeenCalledTimes(1)
    expect(api.closeTextCursor.mock.calls[0]?.[0]).toEqual({
      sessionId: nextReadInput.sessionId,
      cursorId: 'cursor-' + nextReadInput.sessionId,
    })
    expect(api.closeTextSession).toHaveBeenCalledTimes(1)
    expect(api.closeTextSession.mock.calls[0]?.[0]).toEqual({
      sessionId: nextReadInput.sessionId,
    })
    expect(page.getTextReaderExitOwner()).toBe(owner)
    expect(view.find('.novel-reader-overlay').exists()).toBe(true)
  })

  it('drops the old owner on the real close button and returns a new instance after reopening', async () => {
    const firstResource = makeNovel('novel-owner-close-01', 'close-01.txt')
    const secondResource = makeNovel('novel-owner-close-02', 'close-02.txt')
    const { api, view, page } = await mountResourcePage(false, false, [firstResource, secondResource])
    await openTextResource(page, view, api, firstResource)
    const oldOwner = requireReaderOwner(page)

    const closeButton = view.find('.btn-close-reader')
    expect(closeButton.exists()).toBe(true)
    await closeButton.trigger('click')
    await nextTick()
    await flushPromises()
    await drainExternal()
    expect(view.find('.novel-reader-overlay').exists()).toBe(false)
    expect(page.getTextReaderExitOwner()).toBeNull()
    expect(api.closeTextSession.mock.calls[0]?.[0]).toEqual({ sessionId: 'text-session-1' })
    expect(api.closeTextCursor.mock.calls[0]?.[0]).toEqual({
      sessionId: 'text-session-1',
      cursorId: 'cursor-text-session-1',
    })

    const secondRead = await openTextResource(page, view, api, secondResource)
    const newOwner = requireReaderOwner(page)
    expect(secondRead.sessionId).toBe('text-session-2')
    expect(api.createTextSession).toHaveBeenCalledTimes(2)
    expect(newOwner).not.toBe(oldOwner)
    expect(page.getTextReaderExitOwner()).toBe(newOwner)
  })

  it('keeps PDF outside the text owner boundary, then exposes and releases the TXT owner', async () => {
    const pdfResource = makeNovel('novel-owner-pdf-01', 'nontext-01.pdf')
    const textResource = makeNovel('novel-owner-pdf-followup', 'after-pdf.txt')
    const { api, view, page } = await mountResourcePage(false, false, [pdfResource, textResource])
    await withDeadline(
      Promise.resolve(page.handleResourceAction(currentNovel(view, pdfResource.id), { handlerName: 'openNovelReader' })),
      'public PDF resource action'
    )
    await nextTick()
    await flushPromises()
    await drainExternal()

    expect(api.resolveResourcePath).toHaveBeenCalled()
    expect(view.find('.pdf-reader-stub').exists()).toBe(true)
    expect(page.getTextReaderExitOwner()).toBeNull()
    expect(api.getNovelReadingState).not.toHaveBeenCalled()
    expect(api.createTextSession).not.toHaveBeenCalled()
    expect(api.readTextChunk).not.toHaveBeenCalled()
    expect(api.updateNovelReadingState).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()

    await openTextResource(page, view, api, textResource)
    const textOwner = requireReaderOwner(page)
    expect(page.getTextReaderExitOwner()).toBe(textOwner)

    await view.find('.btn-close-reader').trigger('click')
    await nextTick()
    await flushPromises()
    await drainExternal()
    expect(page.getTextReaderExitOwner()).toBeNull()
  })
})
