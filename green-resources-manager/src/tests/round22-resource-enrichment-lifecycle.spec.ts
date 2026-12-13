/**
 * 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断 —— 富集生命周期定向测试。
 *
 * ACCEPT-034 阻断的真实调用链：GenericResourceView 的 onMounted 与 items.length watcher
 * 启动六类富集作业（checkFileExistence / calculateResourceSizes / calculateMangaPagesCounts /
 * calculateAnimeVideoCounts / refreshUnknownVideoDurations / refreshUnknownAudioDurations），
 * 卸载不失效，await 返回后直接修改启动时捕获的旧资源对象并调用整页 saveData →
 * sqliteSavePageResources，可能以旧组件快照覆盖同一页面的新数据。
 *
 * 本轮门禁（useResourceEnrichment + runEnrichmentBatch + ResourceSizeCommitGate）：
 * generation（最新批次胜出）+ dispose（卸载作废全部在途批次）+ 权威身份提交门禁
 * （resourceIdentityKey：只写当前 items 中同身份实例）。
 *
 * 覆盖（任务强制清单 1~8，全部使用受控 deferred Promise）：
 *   R1 folderSize 探测 pending 时卸载，结果晚到：旧对象/当前 items 不修改、0 次保存。
 *   R2 视频时长 pending 时卸载，结果晚到：duration 不写、不保存。
 *   R3 音频时长 pending 时卸载，结果晚到：duration 不写、不保存、single-flight 最终释放。
 *   R4 pagesCount / videoCount pending 时卸载：不发生晚到字段写入。
 *   R5 checkFileExistence pending 时卸载：不写 fileExists、不发布陈旧筛选数据、
 *      不显示晚到缺失文件提示。
 *   R6 批次 A 慢、批次 B 后启动且先完成：只允许 B 提交；A 晚到不覆盖 B；A 不触发整页保存。
 *      （含音频 single-flight 跨批次复用变体：不重复 IPC，由当前有效批次提交）
 *   R7 当前有效批次正常完成：六类字段按既有语义更新；需要保存时正常保存（不倒退）。
 *   R8 同一 id 但权威 resourceType 不同，或目标已从当前 items 移除：不写入错误资源。
 *   Part C 源码门禁：calculateResourceSizesBatch 计算/提交分离（无直接修改）、
 *      GRV 唯一批次执行器 + 卸载 dispose + 保存门禁、类型逃逸自扫描。
 *
 * 数据层 / IPC 全部 typed mock / 内存；不访问真实 SaveData；不创建 pet-data.json。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, type Component, type ComponentPublicInstance } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'

// ============================================================================
// 模块 mock（与 C9/AID 同一模式；PageConfigLoader 提供六类富集页面）
// ============================================================================
function makePageConfig(id: string, type: string, resourceTypes: string[]) {
  return {
    id,
    name: id,
    icon: '',
    settingsKey: id,
    defaultPageSize: 20,
    resourceTypes,
    type,
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' as const }],
    emptyStateConfig: { icon: '', title: '暂无', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  }
}

const PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  games: { type: 'Game', resourceTypes: ['Game'] },
  videos: { type: 'Video', resourceTypes: ['Video'] },
  audio: { type: 'Audio', resourceTypes: ['Audio'] },
  images: { type: 'Manga', resourceTypes: ['Manga'] },
  'anime-series': { type: 'Anime', resourceTypes: ['Anime'] },
  websites: { type: 'Website', resourceTypes: ['Website'] },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = PAGES[id]
      return p ? makePageConfig(id, p.type, p.resourceTypes) : undefined
    }),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true), show: vi.fn(async () => true), init: vi.fn() },
}))
vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
vi.mock('../utils/audioPlaybackConfirmation', () => ({
  waitForAudioPlaybackConfirmation: vi.fn(async () => true),
  createAudioConfirmationListener: vi.fn(),
}))

// ---- 时长探测 composable mock（模块级可变实现；默认 0 = 无时长可补） ----
type DurationProbeFn = (filePath: string) => Promise<number>
interface DurationImpl {
  getVideoDuration: Mock<DurationProbeFn>
  getAudioDuration: Mock<DurationProbeFn>
  buildFileUrl: Mock<(filePath: string) => string>
}
let videoDurationImpl: Pick<DurationImpl, 'getVideoDuration' | 'buildFileUrl'> | null = null
let audioDurationImpl: Pick<DurationImpl, 'getAudioDuration' | 'buildFileUrl'> | null = null
vi.mock('../composables/video/useVideoDuration', () => ({
  useVideoDuration: () => videoDurationImpl || { getVideoDuration: vi.fn(async () => 0), buildFileUrl: vi.fn() },
}))
vi.mock('../composables/audio/useAudioDuration', () => ({
  useAudioDuration: () => audioDurationImpl || { getAudioDuration: vi.fn(async () => 0), buildFileUrl: vi.fn() },
}))

import notify from '../utils/NotificationService.ts'

// 每个用例都重新导入 GRV 模块图（与 C9 同一模式）；冷导入在高负载下可能需要数秒，
// 放宽超时避免环境计时抖动造成假失败。
vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 })

// ============================================================================
// deferred-Promise 工具（由测试精确控制 resolve/reject 顺序）
// ============================================================================
interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 让 mock 每次调用产生一个新 deferred 并排队，测试按任意顺序 resolve/reject。 */
function queueDeferred<A extends unknown[], T>(fn: Mock<(...args: A) => Promise<T>>): Deferred<T>[] {
  const queue: Deferred<T>[] = []
  fn.mockImplementation(() => {
    const d = deferred<T>()
    queue.push(d)
    return d.promise
  })
  return queue
}

/** 宏任务/微任务稳定结算辅助。 */
async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

/** 真实计时等待（watcher 的 100ms 批次调度、筛选发布延迟）。 */
function waitMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** 类型守卫：普通对象记录（真实类型收窄，不使用断言）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** 安全读取字段原始值（ResourceField 形态自动解包；不使用断言）。 */
function fieldValue(item: unknown, key: string): unknown {
  if (!isRecord(item)) return undefined
  const raw = item[key]
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return raw['value']
  return raw
}

// ============================================================================
// GRV 挂载 harness（与 C9 同一模式）
// ============================================================================
const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: {
    template: '<div class="stub-shell"><slot name="left" /><slot name="main" /><slot name="right" /></div>',
  },
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  BaseView: { template: '<div class="stub-base"><slot /></div>' },
  FunGrid: { template: '<div class="stub-grid"><slot /></div>' },
  MediaCard: { template: '<div class="stub-card" />' },
  MediaGroupCard: { template: '<div class="stub-mg" />' },
  MediaGroupDetailPanel: { template: '<div class="stub-mgd" />' },
  ExpandableResourceFolderCard: { template: '<div class="stub-erfc" />' },
  FolderChildrenGrid: { template: '<div class="stub-fcg" />' },
  FolderTreeChildren: { template: '<div class="stub-tree" />' },
  FolderBreadcrumb: { template: '<div class="stub-bc" />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  ResourceFolderCard: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  DetailPanel: { template: '<div class="detail-panel-stub"><slot /><slot name="extra" /></div>' },
  RecommendationSection: { template: '<div class="stub-rec" />' },
  ResourcesEditDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div />' },
  ComicViewer: { template: '<div />' },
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

type ListFilesFn = (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>

interface GrvApiMock {
  readJsonFile: Mock
  writeJsonFile: Mock
  folderList: Mock
  folderChildren: Mock
  folderTreeChildren: Mock
  folderCreate: Mock
  folderUpdate: Mock
  folderDelete: Mock
  folderAssign: Mock
  folderUnassign: Mock
  folderGet: Mock
  folderSyncTags: Mock
  folderAssignMany: Mock
  sqliteGetPageData: Mock<(pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; isDirectory?: boolean; size?: number }>>
  getFolderSize: Mock<(dirPath: string) => Promise<{ success: boolean; size?: number; error?: string }>>
  onFoldersChanged: Mock
  activityAdd: Mock
  onMediaGroupsChanged: Mock
  recommendQuery: Mock
  listFiles: Mock<ListFilesFn>
  listImageFiles: Mock<ListFilesFn>
  listImageFilesInArchive: Mock<ListFilesFn>
}

type ResolveResourcePath = (binding: StorageBinding, path: string | undefined, isWebsite: boolean) => Promise<ResolveResult>

interface GrvMountOptions {
  resolveResourcePath?: ResolveResourcePath
  resourceType: string
  pageData?: unknown[]
  checkFilesExist?: (paths: string[]) => Promise<{ success: boolean; results?: (boolean | null)[] }>
  checkFileExistsImpl?: (filePath: string) => Promise<{ success: boolean; exists?: boolean }>
  getFileStatsImpl?: (filePath: string) => Promise<{ success: boolean; isFile?: boolean; isDirectory?: boolean; size?: number }>
  getFolderSizeImpl?: (dirPath: string) => Promise<{ success: boolean; size?: number; error?: string }>
  listImageFilesImpl?: ListFilesFn
  listFilesImpl?: ListFilesFn
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
  router: Router
}

const ROUTE_BY_TYPE: Record<string, string> = {
  Game: 'games',
  Video: 'videos',
  Audio: 'audio',
  Manga: 'images',
  Anime: 'anime-series',
  Website: 'websites',
}

async function mountGrv(opts: GrvMountOptions): Promise<GrvMountResult> {
  const api: GrvApiMock = {
    readJsonFile: vi.fn(async () => ({ success: false, error: 'nf' })),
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: opts.pageData ?? [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    ...(opts.resolveResourcePath ? { resolveResourcePath: opts.resolveResourcePath } : {}),
    ...(opts.checkFilesExist ? { checkFilesExist: opts.checkFilesExist } : {}),
    checkFileExists: vi.fn(opts.checkFileExistsImpl ?? (async () => ({ success: true, exists: true }))),
    getFileStats: vi.fn(opts.getFileStatsImpl ?? (async () => ({ success: true, isFile: true, size: 1 }))),
    getFolderSize: vi.fn(opts.getFolderSizeImpl ?? (async () => ({ success: true, size: 1 }))),
    onFoldersChanged: vi.fn(() => () => {}),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    listFiles: vi.fn<ListFilesFn>(opts.listFilesImpl ?? (async () => ({ success: true, files: [] }))),
    listImageFiles: vi.fn<ListFilesFn>(opts.listImageFilesImpl ?? (async () => ({ success: true, files: [] }))),
    listImageFilesInArchive: vi.fn<ListFilesFn>(async () => ({ success: true, files: [] })),
  }
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const cm = await import('../composables/useBatchImportCoordinator')
  cm.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const routeName = ROUTE_BY_TYPE[opts.resourceType] ?? 'games'
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: Object.keys(PAGES).map((id) => ({ path: '/' + id, name: id, component: { template: '<div />' } })),
  })
  await router.push({ name: routeName })
  await router.isReady()
  const w = mount(GRV, {
    props: { resourceType: opts.resourceType },
    global: { plugins: [pinia, router, i18nTest], stubs: GRV_STUBS },
    attachTo: document.body,
  })
  await vi.waitFor(() => {
    expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 20000, interval: 20 })
  await flushPromises()
  return { w, api, router }
}

interface GrvVm extends ComponentPublicInstance {
  items: unknown[]
  audioDurationInFlightKeys: () => string[]
  checkFileExistence: () => Promise<void>
  pageFilterData: { filters: unknown[] }
}

let wrappers: VueWrapper[] = []
function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

beforeEach(() => {
  wrappers = []
  document.body.innerHTML = ''
  videoDurationImpl = { getVideoDuration: vi.fn<DurationProbeFn>(async () => 0), buildFileUrl: vi.fn<(filePath: string) => string>(() => '') }
  audioDurationImpl = { getAudioDuration: vi.fn<DurationProbeFn>(async () => 0), buildFileUrl: vi.fn<(filePath: string) => string>(() => '') }
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(async () => {
  await flushPromises()
  for (const w of wrappers) {
    try {
      w.unmount()
    } catch {
      /* 已卸载 */
    }
  }
  wrappers = []
  vi.unstubAllGlobals()
  delete (window as { electronAPI?: unknown }).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

// ============================================================================
// R1~R5：卸载失效（pending 时卸载，结果晚到）
// ============================================================================
describe('卸载失效：pending 富集结果晚到不得写入或保存（要求 1~5）', () => {
  it('R1: folderSize 探测 pending 时卸载，结果晚到——旧对象/当前 items 不修改、0 次保存', async () => {
    const folderSizeQueue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const d = deferred<{ success: boolean; size?: number }>()
        folderSizeQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(folderSizeQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    // 捕获卸载前的旧资源对象与 folderSize 原值
    const staleItems = vm.items
    const staleItem = vm.items[0]
    const folderSizeBefore = fieldValue(staleItem, 'folderSize')
    const savesBefore = api.sqliteSavePageResources.mock.calls.length
    track(w).unmount()
    // 结果晚到（卸载后才 resolve）
    folderSizeQueue[0].resolve({ success: true, size: 424242 })
    await settle()
    await waitMs(220) // 覆盖 watcher 100ms 批次与所有延迟回调
    await settle()
    // 旧资源对象不被修改
    expect(fieldValue(staleItem, 'folderSize')).toBe(folderSizeBefore)
    // 当前 items（卸载时快照）不被修改
    expect(staleItems.length).toBe(1)
    expect(fieldValue(staleItems[0], 'folderSize')).toBe(folderSizeBefore)
    // saveData / sqliteSavePageResources 为 0 次
    expect(api.sqliteSavePageResources.mock.calls.length).toBe(savesBefore)
    expect(api.sqliteSavePageResources.mock.calls.length).toBe(0)
  })

  it('R2: 视频时长 pending 时卸载，结果晚到——duration 不写、不保存', async () => {
    const durationQueue = queueDeferred(videoDurationImpl!.getVideoDuration)
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'v1', name: 'V1', resourceType: 'movie', resourcePath: 'D:\\v\\v1.mp4' }],
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(durationQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    const staleItem = vm.items[0]
    const durationBefore = fieldValue(staleItem, 'duration')
    track(w).unmount()
    durationQueue[0].resolve(300)
    await settle()
    await waitMs(220)
    await settle()
    expect(fieldValue(staleItem, 'duration')).toBe(durationBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('R3: 音频时长 pending 时卸载，结果晚到——duration 不写、不保存、single-flight 最终释放', async () => {
    const durationQueue = queueDeferred(audioDurationImpl!.getAudioDuration)
    const { w, api } = await mountGrv({
      resourceType: 'Audio',
      pageData: [
        { id: 'a1', name: 'A1', resourceType: 'audio', resourcePath: 'D:\\a\\s.mp3' },
        { id: 'af1', name: 'AF1', resourceType: 'audioFolder', resourcePath: 'D:\\a\\folder' },
      ],
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(durationQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    // single-flight 在途：恰一条目；audioFolder 目录路径绝不参与探测
    expect(vm.audioDurationInFlightKeys().length).toBe(1)
    expect(videoDurationImpl!.getVideoDuration).not.toHaveBeenCalled()
    const probed = audioDurationImpl!.getAudioDuration.mock.calls.map((c) => String(c[0]))
    expect(probed).not.toContain('D:\\a\\folder')
    const staleItem = vm.items.find((i) => fieldValue(i, 'id') === 'a1')
    expect(staleItem).toBeDefined()
    const durationBefore = fieldValue(staleItem, 'duration')
    track(w).unmount()
    durationQueue[0].resolve(180)
    await settle()
    await waitMs(220)
    await settle()
    // duration 不写（旧对象）
    expect(fieldValue(staleItem, 'duration')).toBe(durationBefore)
    // 不保存
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    // single-flight 状态最终正确释放
    expect(vm.audioDurationInFlightKeys().length).toBe(0)
    // 始终只探测了一次（无并发重复）
    expect(audioDurationImpl!.getAudioDuration).toHaveBeenCalledTimes(1)
  })

  it('R4a: pagesCount pending 时卸载，结果晚到——不发生晚到字段写入', async () => {
    const pagesQueue: Deferred<{ success: boolean; files?: string[] }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [{ id: 'm1', name: 'M1', resourceType: 'manga', resourcePath: 'D:\\manga\\m1', pagesCount: 0 }],
      listImageFilesImpl: () => {
        const d = deferred<{ success: boolean; files?: string[] }>()
        pagesQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(pagesQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    const staleItem = vm.items[0]
    track(w).unmount()
    pagesQueue[0].resolve({ success: true, files: ['1.jpg', '2.jpg', '3.jpg'] })
    await settle()
    await waitMs(220)
    await settle()
    expect(fieldValue(staleItem, 'pagesCount')).toBe(0)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps a page count recorded by the detail preview while background listing is pending', async () => {
    const pending = deferred<{ success: boolean; files: string[] }>()
    const listImageFilesImpl = vi.fn(() => pending.promise)
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [{ id: 'm1', name: 'M1', resourceType: 'manga', resourcePath: 'D:\\manga\\m1', pagesCount: 0 }],
      listImageFilesImpl,
    })
    track(w)
    const vm = w.vm as GrvVm
    try {
      await vi.waitFor(() => expect(listImageFilesImpl).toHaveBeenCalled())
      const item = vm.items[0]
      if (!isRecord(item) || !isRecord(item.pagesCount)) throw new Error('Expected a hydrated page count')
      item.pagesCount.value = 12

      pending.resolve({ success: true, files: ['1.jpg', '2.jpg', '3.jpg'] })
      await settle()
      expect(fieldValue(item, 'pagesCount')).toBe(12)
    } finally {
      pending.resolve({ success: true, files: [] })
    }
  })

  it('R4b: videoCount pending 时卸载，结果晚到——不发生晚到字段写入', async () => {
    const filesQueue: Deferred<{ success: boolean; files?: string[] }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: [{ id: 'an1', name: 'AN1', resourceType: 'animation', resourcePath: 'D:\\anime\\an1' }],
      listFilesImpl: () => {
        const d = deferred<{ success: boolean; files?: string[] }>()
        filesQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(filesQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    const staleItem = vm.items[0]
    const videoCountBefore = fieldValue(staleItem, 'videoCount')
    track(w).unmount()
    filesQueue[0].resolve({ success: true, files: ['ep1.mp4', 'ep2.mkv'] })
    await settle()
    await waitMs(220)
    await settle()
    expect(fieldValue(staleItem, 'videoCount')).toBe(videoCountBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('R5: checkFileExistence pending 时卸载——不写 fileExists、不发布陈旧筛选数据、不显示晚到提醒', async () => {
    const existsQueue: Deferred<{ success: boolean; exists?: boolean }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [
        { id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' },
        { id: 'g2', name: 'G2', resourceType: 'game', resourcePath: 'D:\\games\\g2' },
      ],
      checkFileExistsImpl: () => {
        const d = deferred<{ success: boolean; exists?: boolean }>()
        existsQueue.push(d)
        return d.promise
      },
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      const paths = api.checkFileExists.mock.calls.map(([path]) => path)
      expect(paths).toContain('D:\\games\\g1')
      expect(paths).toContain('D:\\games\\g2')
    }, { timeout: 20000, interval: 5 })
    const staleItems = vm.items.slice()
    const fileExistsBefore = staleItems.map((i) => fieldValue(i, 'fileExists'))
    // pageFilterData 是 setup 闭包持有的 Ref：卸载后若有陈旧发布，其 value 仍会变化，
    // 因此用它的值同一性作为“陈旧筛选数据未发布”的可观察证据
    const filterDataBefore = JSON.stringify(vm.pageFilterData)
    // 卸载前合法发布至少发生过一次（集合提交后的筛选重建），证明观察通道有效
    expect((w.emitted('filter-data-updated') ?? []).length).toBeGreaterThanOrEqual(1)
    vi.mocked(notify.toast).mockClear()
    track(w).unmount()
    // 晚到：全部探测返回“文件缺失”
    for (const d of existsQueue) d.resolve({ success: true, exists: false })
    await settle()
    await waitMs(250)
    await settle()
    // 不写 fileExists（旧对象全部保持原值）
    staleItems.forEach((item, idx) => {
      expect(fieldValue(item, 'fileExists')).toBe(fileExistsBefore[idx])
    })
    // 不显示晚到缺失文件提醒
    const toastCalls = vi.mocked(notify.toast).mock.calls
    expect(toastCalls.some((c) => String(c[1]) === '文件检测完成')).toBe(false)
    // 不发布陈旧筛选数据（pageFilterData 值保持卸载前同一性）
    expect(JSON.stringify(vm.pageFilterData)).toBe(filterDataBefore)
    // checkFileExistence 不保存；卸载后也没有任何其它保存发生
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })
})

// ============================================================================
// R6：批次竞争（最新批次胜出）
// ============================================================================
describe('批次竞争：A 慢 B 快，最新批次胜出（要求 6）', () => {
  it('R6a: folderSize 批次 A 慢、B 后启动先完成——只允许 B 提交；A 晚到不覆盖 B；A 不触发整页保存', async () => {
    const folderSizeQueue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const d = deferred<{ success: boolean; size?: number }>()
        folderSizeQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    // 批次 A 探测（#1）pending
    await vi.waitFor(() => {
      expect(folderSizeQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    // 等过 100ms：watcher 批次 B 启动（使 A 失效）并发起自己的探测（#2）
    await waitMs(190)
    await settle()
    await vi.waitFor(() => {
      expect(folderSizeQueue.length).toBe(2)
    }, { timeout: 20000, interval: 5 })
    // B 先完成：提交 111 并保存一次
    folderSizeQueue[1].resolve({ success: true, size: 111 })
    await settle()
    const item = vm.items[0]
    expect(fieldValue(item, 'folderSize')).toBe(111)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    // A 晚到（999）：不覆盖 B，也不触发第二次整页保存
    folderSizeQueue[0].resolve({ success: true, size: 999 })
    await settle()
    await waitMs(150)
    await settle()
    expect(fieldValue(item, 'folderSize')).toBe(111)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    track(w).unmount()
  })

  it('R6b: 音频 single-flight 跨批次复用——A pending、B 复用同一 Promise（不重复 IPC），由当前有效批次 B 提交', async () => {
    const durationQueue: Deferred<number>[] = []
    audioDurationImpl!.getAudioDuration.mockImplementation(() => {
      const d = deferred<number>()
      durationQueue.push(d)
      return d.promise
    })
    const { w, api } = await mountGrv({
      resourceType: 'Audio',
      pageData: [{ id: 'a1', name: 'A1', resourceType: 'audio', resourcePath: 'D:\\a\\s.mp3' }],
      checkFileExistsImpl: async () => ({ success: true, exists: true }),
    })
    const vm = w.vm as GrvVm
    // 批次 A 探测 pending
    await vi.waitFor(() => {
      expect(durationQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    // 等过 100ms：watcher 批次 B 启动；single-flight 复用 → 不产生第二次 IPC
    await waitMs(190)
    await settle()
    expect(durationQueue.length).toBe(1)
    expect(audioDurationImpl!.getAudioDuration).toHaveBeenCalledTimes(1)
    expect(vm.audioDurationInFlightKeys().length).toBe(1)
    // settle 后由当前有效批次 B 提交并保存；A 的晚到等待被门禁丢弃
    durationQueue[0].resolve(180)
    await settle()
    const item = vm.items.find((i) => fieldValue(i, 'id') === 'a1')
    expect(item).toBeDefined()
    expect(fieldValue(item, 'duration')).toBe(180)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(vm.audioDurationInFlightKeys().length).toBe(0)
    track(w).unmount()
  })
})

// ============================================================================
// R7：当前有效批次正常完成（既有成功行为不倒退）
// ============================================================================
describe('当前有效批次正常完成（要求 7）', () => {
  it('R7a: games 页 folderSize 正常写入并保存一次；fileExists=false 正常刷新且缺失提醒正常', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' }],
      checkFileExistsImpl: async () => ({ success: true, exists: false }),
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: async () => ({ success: true, size: 424242 }),
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(vm.items.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    // 等批次 A 完成 + 批次 B（100ms）运行完毕：folderSize 已有值 → B 不再计算、不再保存
    await waitMs(320)
    await settle()
    const item = vm.items[0]
    expect(fieldValue(item, 'folderSize')).toBe(424242)
    expect(fieldValue(item, 'fileExists')).toBe(false)
    // 缺失文件提醒行为不倒退（有效批次显示）
    const toastCalls = vi.mocked(notify.toast).mock.calls
    expect(toastCalls.some((c) => String(c[1]) === '文件检测完成')).toBe(true)
    // 需要持久化的字段正常保存；且批次 B 不产生重复保存
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    const savedRows = api.sqliteSavePageResources.mock.calls[0][1]
    expect(Array.isArray(savedRows)).toBe(true)
    const savedG1 = savedRows.find((r) => isRecord(r) && String(r['id']) === 'g1')
    expect(savedG1).toBeDefined()
    expect(fieldValue(savedG1, 'folderSize')).toBe(424242)
    track(w).unmount()
  })

  it('R7a2: remote Websites skip local existence IPC while local .url and .html paths remain checked', async () => {
    vi.mocked(notify.toast).mockClear()
    const remotePath = 'https://fixture.invalid/resource?keep=1'
    const localUrlPath = 'C:\\QA\\bookmark.url'
    const localHtmlPath = 'C:\\QA\\offline.html'
    const { w, api } = await mountGrv({
      resourceType: 'Website',
      pageData: [
        { id: 'remote', name: 'Remote', resourceType: 'Website', resourcePath: remotePath, fileExists: false },
        { id: 'local-url', name: 'Local URL', resourceType: 'website', resourcePath: localUrlPath, fileExists: true },
        { id: 'local-html', name: 'Local HTML', resourceType: 'website', resourcePath: localHtmlPath, fileExists: true },
      ],
      checkFileExistsImpl: async () => ({ success: true, exists: false }),
      getFileStatsImpl: async () => ({ success: true, isFile: true, size: 0 }),
    })
    const vm = w.vm as GrvVm

    await vi.waitFor(() => {
      expect(api.checkFileExists).toHaveBeenCalledWith(localUrlPath)
      expect(api.checkFileExists).toHaveBeenCalledWith(localHtmlPath)
    }, { timeout: 20000, interval: 5 })
    await waitMs(220)
    await settle()

    const checkedPaths = api.checkFileExists.mock.calls.map(([filePath]) => filePath)
    expect(checkedPaths).not.toContain(remotePath)
    expect(fieldValue(vm.items.find((item) => fieldValue(item, 'id') === 'remote'), 'fileExists')).toBe(false)
    expect(fieldValue(vm.items.find((item) => fieldValue(item, 'id') === 'local-url'), 'fileExists')).toBe(false)
    expect(fieldValue(vm.items.find((item) => fieldValue(item, 'id') === 'local-html'), 'fileExists')).toBe(false)

    const detectionMessages = vi.mocked(notify.toast).mock.calls
      .filter(([ , title]) => String(title) === '文件检测完成')
      .map(([ , , message]) => String(message))
    expect(detectionMessages.length).toBeGreaterThan(0)
    expect(detectionMessages.every((message) => message === '检测到 2 个文件不存在')).toBe(true)
    track(w).unmount()
  })

  it('coalesces shared paths, limits concurrent probes, and counts all missing rows', async () => {
    const resources = Array.from({ length: 30 }, (_, index) => ({
      id: 'scan-' + index,
      name: 'Scan ' + index,
      resourceType: 'game',
      resourcePath: 'D:/qa/asset-' + (index % 15),
      folderSize: 1,
    }))
    const { w, api } = await mountGrv({ resourceType: 'Game', pageData: resources })
    const vm = track(w).vm as GrvVm
    await waitMs(220)
    await settle()
    api.checkFileExists.mockClear()
    vi.mocked(notify.toast).mockClear()

    let active = 0
    let peak = 0
    api.checkFileExists.mockImplementation(async path => {
      peak = Math.max(peak, ++active)
      try {
        await waitMs(5)
        if (path.endsWith('asset-13')) throw Error('synthetic unavailable probe')
        return { success: true, exists: !path.endsWith('asset-14') }
      } finally {
        active--
      }
    })
    await vm.checkFileExistence()

    expect(api.checkFileExists).toHaveBeenCalledTimes(15)
    expect(peak).toBe(8)
    expect(vm.items.filter(item => fieldValue(item, 'fileExists') === false)).toHaveLength(2)
    expect(vi.mocked(notify.toast).mock.calls.filter(([, title]) => title === '文件检测完成'))
      .toEqual([['warning', '文件检测完成', '检测到 2 个文件不存在']])
  })

  it('publishes a local batch while the storage-bound probe remains pending', async () => {
    const path = 'D:/qa/bound'
    const binding: StorageBinding = {
      version: 1, stableId: 'volser:EXAMPLE', identitySource: 'volume-serial', identityReliable: true,
      relativePath: 'qa/bound', entryKind: 'file', originalDriveLetter: 'D',
      volumeLabelHint: null, createdAt: '2026-10-01', updatedAt: '2026-10-01',
    }
    const checkFilesExist = vi.fn(async (paths: string[]) => ({ success: true, results: paths.map(() => false) }))
    const bound = deferred<ResolveResult>()
    const resolveResourcePath = vi.fn<ResolveResourcePath>(() => bound.promise)
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [
        { id: 'bound', name: 'Bound', resourceType: 'game', resourcePath: path, storageBinding: binding, folderSize: 1 },
        { id: 'first', name: 'First local', resourceType: 'game', resourcePath: 'C:/qa/same', folderSize: 1 },
        { id: 'second', name: 'Second local', resourceType: 'game', resourcePath: 'C:/qa/same', folderSize: 1 },
      ],
      resolveResourcePath,
      checkFilesExist,
    })
    const vm = track(w).vm as GrvVm
    try {
      await vi.waitFor(() => {
        expect(resolveResourcePath).toHaveBeenCalledWith(binding, path, false)
        expect(checkFilesExist).toHaveBeenCalledWith(['C:/qa/same'])
        expect(vm.items.filter(item => fieldValue(item, 'fileExists') === false)).toHaveLength(2)
      })
      expect(api.checkFileExists).not.toHaveBeenCalled()
    } finally {
      bound.resolve({ success: true, status: 'AVAILABLE', resolvedPath: path })
      await settle()
    }
  })

  it('uses the bound volume and discards a result after the resource path changes', async () => {
    const oldPath = 'D:\\games\\g1.exe'
    const newPath = 'D:\\games\\moved.exe'
    const binding: StorageBinding = {
      version: 1,
      stableId: 'volser:ABCD-EF01',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'games\\g1.exe',
      entryKind: 'file',
      originalDriveLetter: 'D',
      volumeLabelHint: null,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    }
    const resolveResourcePath = vi.fn<ResolveResourcePath>(async () => ({
      success: true, status: 'AVAILABLE', resolvedPath: 'X:\\games\\g1.exe',
    }))
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: oldPath, storageBinding: binding, fileExists: false }],
      resolveResourcePath,
    })
    const vm = track(w).vm as GrvVm
    await vi.waitFor(() => expect(resolveResourcePath).toHaveBeenCalledWith(binding, oldPath, false))
    await waitMs(220)
    await settle()
    expect(api.checkFileExists).not.toHaveBeenCalled()
    const item = vm.items[0]
    expect(fieldValue(item, 'fileExists')).toBe(true)
    expect(fieldValue(item, 'resourcePath')).toBe(oldPath)
    if (!isRecord(item) || !isRecord(item.resourcePath)) throw new Error('Expected a resource path field')

    vi.mocked(notify.toast).mockClear()
    const pendingResult = deferred<ResolveResult>()
    resolveResourcePath.mockImplementationOnce(() => pendingResult.promise)
    const probe = vm.checkFileExistence()
    item.resourcePath.value = newPath
    pendingResult.resolve({ success: true, status: 'RESOURCE_NOT_FOUND', binding })
    await probe

    expect(fieldValue(item, 'resourcePath')).toBe(newPath)
    expect(fieldValue(item, 'fileExists')).toBe(true)
    expect(vi.mocked(notify.toast).mock.calls.some(([, title]) => title === '文件检测完成')).toBe(false)
  })


  it('R7b: manga 页 pagesCount 正常写入（listImageFiles 成功 → 3 页）', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [{ id: 'm1', name: 'M1', resourceType: 'manga', resourcePath: 'D:\\manga\\m1', pagesCount: 0 }],
      listImageFilesImpl: async () => ({ success: true, files: ['1.jpg', '2.jpg', '3.jpg'] }),
    })
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    expect(fieldValue(vm.items[0], 'pagesCount')).toBe(3)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    track(w).unmount()
  })

  it('R7c: anime 页 videoCount 正常写入（仅统计视频扩展名文件）', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: [{ id: 'an1', name: 'AN1', resourceType: 'animation', resourcePath: 'D:\\anime\\an1' }],
      listFilesImpl: async () => ({ success: true, files: ['ep1.mp4', 'ep2.mkv', 'readme.txt'] }),
    })
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    expect(fieldValue(vm.items[0], 'videoCount')).toBe(2)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    track(w).unmount()
  })

  it('runs manga page reads in a four item lane and saves one dirty batch', async () => {
    let active = 0
    let maximumActive = 0
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: Array.from({ length: 8 }, (_, index) => ({
        id: `manga-${index}`,
        name: `Manga ${index}`,
        resourceType: 'manga',
        resourcePath: `D:\\manga\\${index}`,
        pagesCount: 0,
      })),
      listImageFilesImpl: async () => {
        active += 1
        maximumActive = Math.max(maximumActive, active)
        await Promise.resolve()
        active -= 1
        return { success: true, files: ['1.jpg', '2.jpg'] }
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(vm.items.every(item => fieldValue(item, 'pagesCount') === 2)).toBe(true))
    expect(maximumActive).toBe(4)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('runs anime folder reads in a four item lane and saves one dirty batch', async () => {
    let active = 0
    let maximumActive = 0
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: Array.from({ length: 8 }, (_, index) => ({
        id: `anime-${index}`,
        name: `Anime ${index}`,
        resourceType: 'animation',
        resourcePath: `D:\\anime\\${index}`,
      })),
      listFilesImpl: async () => {
        active += 1
        maximumActive = Math.max(maximumActive, active)
        await Promise.resolve()
        active -= 1
        return { success: true, files: ['ep1.mp4', 'ep2.mkv', 'readme.txt'] }
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(vm.items.every(item => fieldValue(item, 'videoCount') === 2)).toBe(true))
    expect(maximumActive).toBe(4)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('keeps an empty or failed manga listing unknown without dirty-saving zero again', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [{ id: 'empty-manga', name: 'Empty manga', resourceType: 'manga', resourcePath: 'D:\\manga\\empty', pagesCount: 0 }],
      listImageFilesImpl: async () => ({ success: false, files: [] }),
    })
    track(w)
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    expect(fieldValue(vm.items[0], 'pagesCount')).toBe(0)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('saves an unknown anime count as zero once and skips a redundant save for an empty folder', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: [{ id: 'empty-anime', name: 'Empty anime', resourceType: 'animation', resourcePath: 'D:\\anime\\empty' }],
      listFilesImpl: async () => ({ success: true, files: [] }),
    })
    track(w)
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    expect(fieldValue(vm.items[0], 'videoCount')).toBe(0)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('caps video duration probes at three and shares paths across overlapping batches', async () => {
    const queue: Deferred<number>[] = []
    videoDurationImpl!.getVideoDuration.mockImplementation(() => {
      const pending = deferred<number>()
      queue.push(pending)
      return pending.promise
    })
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: Array.from({ length: 7 }, (_, index) => ({
        id: `video-${index}`,
        name: `Video ${index}`,
        resourceType: 'movie',
        resourcePath: `D:\\video\\${index}.mp4`,
      })),
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBe(3))
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(3)

    for (const pending of queue.slice(0, 3)) pending.resolve(90)
    await vi.waitFor(() => expect(queue.length).toBe(6))
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(6)
    for (const pending of queue.slice(3, 6)) pending.resolve(90)
    await vi.waitFor(() => expect(queue.length).toBe(7))
    queue[6].resolve(90)

    await vi.waitFor(() => expect(vm.items.every(item => fieldValue(item, 'duration') === 90)).toBe(true))
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(7)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('starts a new probe when the same path is replaced while an older probe is pending', async () => {
    const queue = queueDeferred(videoDurationImpl!.getVideoDuration)
    let modifiedAt = new Date(1_000)
    const filePath = 'D:\\video\\replaced-while-pending.mp4'
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'replaced-while-pending', name: 'Replaced while pending', resourceType: 'movie', resourcePath: filePath }],
      getFileStatsImpl: async () => ({ success: true, size: 100, isFile: true, mtime: modifiedAt }),
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBe(1))
    const durationBefore = fieldValue(vm.items[0], 'duration')

    modifiedAt = new Date(2_000)
    vm.items.push(vm.items[0])
    await vi.waitFor(() => expect(queue.length).toBe(2))
    queue[0].resolve(7)
    await settle()
    expect(fieldValue(vm.items[0], 'duration')).toBe(durationBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()

    queue[1].resolve(19)
    await vi.waitFor(() => expect(fieldValue(vm.items[0], 'duration')).toBe(19))
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(2)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('remembers a stale timeout when its requesting generation has already ended', async () => {
    const queue = queueDeferred(videoDurationImpl!.getVideoDuration)
    const filePath = 'D:\\video\\stale-timeout.mp4'
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'stale-timeout', name: 'Stale timeout', resourceType: 'movie', resourcePath: filePath }],
      getFileStatsImpl: async () => ({ success: true, size: 100, isFile: true, mtime: new Date(3_000) }),
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBe(1))

    await vm.checkFileExistence()
    queue[0].resolve(0)
    await settle()
    vm.items.push(vm.items[0])
    await waitMs(220)
    await settle()

    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(1)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('retains failed duration signatures across more than 512 distinct paths', async () => {
    const failedPathCount = 700
    videoDurationImpl!.getVideoDuration.mockResolvedValue(0)
    const { w } = await mountGrv({
      resourceType: 'Video',
      pageData: Array.from({ length: failedPathCount }, (_, index) => ({
        id: `failed-video-${index}`,
        name: `Failed video ${index}`,
        resourceType: 'movie',
        resourcePath: `D:\\video\\failed-${index}.mp4`,
      })),
      getFileStatsImpl: async () => ({ success: true, size: 100, isFile: true, mtime: new Date(4_000) }),
    })
    track(w)
    await vi.waitFor(() => expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(failedPathCount), {
      timeout: 30000,
      interval: 20,
    })
    await waitMs(500)
    await settle()
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(failedPathCount)
  })

  it('remembers failed video files for this session and retries when the file at that path changes', async () => {
    let modifiedAt = new Date(1_000)
    const filePath = 'D:\\video\\repaired-in-place.mp4'
    videoDurationImpl!.getVideoDuration.mockResolvedValueOnce(0).mockResolvedValue(91)
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'repaired-in-place', name: 'Repaired in place', resourceType: 'movie', resourcePath: filePath }],
      getFileStatsImpl: async () => ({ success: true, size: 100, isFile: true, mtime: modifiedAt }),
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(1))
    await waitMs(180)
    await settle()
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(1)

    modifiedAt = new Date(2_000)
    vm.items.push(vm.items[0])
    await vi.waitFor(() => expect(fieldValue(vm.items[0], 'duration')).toBe(91))
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledTimes(2)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('R7d: videos 页 duration 正常写入并保存一次', async () => {
    videoDurationImpl!.getVideoDuration.mockResolvedValue(90)
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'v1', name: 'V1', resourceType: 'movie', resourcePath: 'D:\\v\\v1.mp4' }],
    })
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    expect(fieldValue(vm.items[0], 'duration')).toBe(90)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    track(w).unmount()
  })

  it('R7e: audio 页 duration 正常写入并保存一次；audioFolder 不探测；single-flight 释放且仅一次 IPC', async () => {
    audioDurationImpl!.getAudioDuration.mockResolvedValue(180)
    const { w, api } = await mountGrv({
      resourceType: 'Audio',
      pageData: [
        { id: 'a1', name: 'A1', resourceType: 'audio', resourcePath: 'D:\\a\\s.mp3' },
        { id: 'af1', name: 'AF1', resourceType: 'audioFolder', resourcePath: 'D:\\a\\folder' },
      ],
    })
    const vm = w.vm as GrvVm
    await waitMs(320)
    await settle()
    const a1 = vm.items.find((i) => fieldValue(i, 'id') === 'a1')
    const af1 = vm.items.find((i) => fieldValue(i, 'id') === 'af1')
    expect(a1).toBeDefined()
    expect(af1).toBeDefined()
    expect(fieldValue(a1, 'duration')).toBe(180)
    // audioFolder 保持身份且不被动态添加 duration
    expect(fieldValue(af1, 'duration')).toBeUndefined()
    const probed = audioDurationImpl!.getAudioDuration.mock.calls.map((c) => String(c[0]))
    expect(probed).toContain('D:\\a\\s.mp3')
    expect(probed).not.toContain('D:\\a\\folder')
    expect(audioDurationImpl!.getAudioDuration).toHaveBeenCalledTimes(1)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(vm.audioDurationInFlightKeys().length).toBe(0)
    track(w).unmount()
  })
})

// ============================================================================
// R8：权威身份门禁（同 id 不同类型 / 目标已移除）
// ============================================================================
describe('权威身份门禁（要求 8）', () => {
  it('R8a: 同一 id 但权威 resourceType 不同——旧结果不得写入错误资源', async () => {
    const folderSizeQueue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const d = deferred<{ success: boolean; size?: number }>()
        folderSizeQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(folderSizeQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    const staleItem = vm.items[0]
    const folderSizeBefore = fieldValue(staleItem, 'folderSize')
    // 当前 items 被替换为同 id、不同权威 resourceType 的资源（长度不变 → 不触发新批次，
    // 隔离验证身份门禁本身）
    vm.items.splice(0, vm.items.length, { id: 'g1', name: 'Impostor', resourceType: 'software', folderSize: 555 })
    await settle()
    folderSizeQueue[0].resolve({ success: true, size: 999 })
    await settle()
    await waitMs(150)
    await settle()
    // 不同权威身份（software:g1 ≠ game:g1）→ 不写入
    expect(fieldValue(vm.items[0], 'folderSize')).toBe(555)
    // 旧对象也不被修改
    expect(fieldValue(staleItem, 'folderSize')).toBe(folderSizeBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    track(w).unmount()
  })

  it('R8b: 目标资源已从当前 items 移除——旧结果无处写入、不保存', async () => {
    const folderSizeQueue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'g1', name: 'G1', resourceType: 'game', resourcePath: 'D:\\games\\g1' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const d = deferred<{ success: boolean; size?: number }>()
        folderSizeQueue.push(d)
        return d.promise
      },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(folderSizeQueue.length).toBe(1)
    }, { timeout: 20000, interval: 5 })
    const staleItem = vm.items[0]
    const folderSizeBefore = fieldValue(staleItem, 'folderSize')
    // 目标从当前 items 移除（长度变 0 → watcher 条件不成立，不产生新批次）
    vm.items.splice(0, vm.items.length)
    await settle()
    folderSizeQueue[0].resolve({ success: true, size: 999 })
    await settle()
    await waitMs(150)
    await settle()
    expect(vm.items.length).toBe(0)
    expect(fieldValue(staleItem, 'folderSize')).toBe(folderSizeBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    track(w).unmount()
  })
})

// ============================================================================
// Part C：源码门禁（计算/提交分离、唯一批次执行器、类型逃逸自扫描）
// ============================================================================
describe('源码门禁', () => {
  const setupSource = readFileSync(resolve(__dirname, '../components/MyhubResourceViewSetup.ts'), 'utf-8')
  const enrichmentJobsSource = readFileSync(resolve(__dirname, '../components/myhub-resource-view/useMyhubEnrichmentJobs.ts'), 'utf-8')
  const enrichmentLifecycleSource = `${setupSource}\n${enrichmentJobsSource}`
  const sizeServiceSource = readFileSync(resolve(__dirname, '../utils/ResourceSizeService.ts'), 'utf-8')
  const enrichmentSource = readFileSync(resolve(__dirname, '../composables/useResourceEnrichment.ts'), 'utf-8')
  const thisTestSource = readFileSync(resolve(__dirname, 'round22-resource-enrichment-lifecycle.spec.ts'), 'utf-8')

  it('C1: calculateResourceSizesBatch 计算与提交分离——不再直接修改传入资源', () => {
    const start = sizeServiceSource.indexOf('export async function calculateResourceSizesBatch')
    expect(start).toBeGreaterThan(-1)
    const batchBody = sizeServiceSource.slice(start)
    // 批量函数体内不得再直接调用字段写入器（提交必须经 gate）
    expect(batchBody.includes('updateResourceSize(')).toBe(false)
    // 必须验证调用方生命周期并经门禁提交
    expect(batchBody.includes('gate.isAlive()')).toBe(true)
    expect(batchBody.includes('gate.commit(')).toBe(true)
    // 提交门禁接口与缺门禁 fail-closed 保护存在
    expect(sizeServiceSource.includes('export interface ResourceSizeCommitGate')).toBe(true)
    expect(batchBody.includes('缺少提交门禁')).toBe(true)
  })

  it('C2: GRV 六类富集作业唯一执行器 + 卸载 dispose + 保存门禁', () => {
    // 唯一批次执行器：定义 + onMounted 调用 + watcher 调用
    expect(enrichmentLifecycleSource.match(/runEnrichmentBatch\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3)
    // onBeforeUnmount 使富集批次失效
    expect(setupSource.includes('enrichment.dispose()')).toBe(true)
    // 旧的无门禁串行触发模式已移除
    expect(/await checkFileExistence\(\)\s*\n\s*await calculateResourceSizes\(\)/.test(enrichmentLifecycleSource)).toBe(false)
    // 五类会保存的富集作业：saveData 前必须仍是当前有效批次
    expect(enrichmentJobsSource.match(/updatedCount > 0 && enrichment\.isCurrent\(gen\)/g)?.length ?? 0).toBe(5)
    // 音频 single-flight 为 probeKey → Promise（跨批次复用），不再是简单 Set
    expect(setupSource.includes('const audioDurationInFlight = new Map<string, Promise<number>>()')).toBe(true)
    const checkStart = enrichmentJobsSource.indexOf('const checkFileExistenceGated =')
    const nextJobStart = enrichmentJobsSource.indexOf('const checkFileExistence =', checkStart)
    expect(checkStart).toBeGreaterThanOrEqual(0)
    expect(nextJobStart).toBeGreaterThan(checkStart)
    const availabilityJob = enrichmentJobsSource.slice(checkStart, nextJobStart)
    expect(availabilityJob.match(/setFileExists\(/g)).toHaveLength(1)
    expect(availabilityJob).toMatch(/enrichment\.commit\(gen,[^\n]*\{\s*if[\s\S]*?setFileExists\(current, exists\)/)
  })

  it('C3: 新增/修改源码无类型逃逸（动态拼接模式自扫描 useResourceEnrichment 与本测试文件）', () => {
    const patterns: RegExp[] = [
      new RegExp('as' + '\\s+unknown\\s+as'),
      new RegExp('as' + '\\s+any' + '\\b'),
      new RegExp(':' + '\\s*any' + '\\b'),
      new RegExp('@ts-' + 'ignore'),
      new RegExp('@ts-' + 'nocheck'),
    ]
    const scan = (source: string): string[] =>
      patterns.filter((p) => p.test(source)).map((p) => p.source)
    expect(scan(enrichmentSource)).toEqual([])
    expect(scan(thisTestSource)).toEqual([])
    // 反例：违规样本必须被命中
    const violationSample = [
      'const x = y as unknown ' + 'as Z',
      'const a = b as ' + 'any',
      'function f(v: ' + 'any) { return v }',
      '// @ts-' + 'ignore',
      '// @ts-' + 'nocheck',
    ].join('\n')
    expect(scan(violationSample).length).toBe(patterns.length)
  })
})

describe('pending ordinary enrichment results retain current paths and known values', () => {
  function setFieldValue(item: unknown, key: string, value: unknown): void {
    if (!isRecord(item)) throw new Error('Expected a resource record')
    const field = item[key]
    if (isRecord(field) && 'value' in field) {
      field['value'] = value
    } else {
      item[key] = value
    }
  }

  async function settleProbeWindow(): Promise<void> {
    await waitMs(220)
    await settle()
  }

  it('does not apply a pending folder size after its resource path changes', async () => {
    const queue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'size-path', name: 'Size path', resourceType: 'game', resourcePath: 'D:\\games\\before.exe' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const pending = deferred<{ success: boolean; size?: number }>()
        queue.push(pending)
        return pending.promise
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    if (!isRecord(item) || !isRecord(item.resourcePath)) throw new Error('Expected a wrapped resource path')
    const folderSizeBefore = fieldValue(item, 'folderSize')
    item.resourcePath['value'] = 'D:\\games\\after.exe'
    for (const pending of queue) pending.resolve({ success: true, size: 410 })
    await settle()
    expect(fieldValue(item, 'folderSize')).toBe(folderSizeBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('does not replace a folder size entered while its probe is pending', async () => {
    const queue: Deferred<{ success: boolean; size?: number }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Game',
      pageData: [{ id: 'size-known', name: 'Size known', resourceType: 'game', resourcePath: 'D:\\games\\known.exe' }],
      getFileStatsImpl: async () => ({ success: true, isDirectory: true, size: 0 }),
      getFolderSizeImpl: () => {
        const pending = deferred<{ success: boolean; size?: number }>()
        queue.push(pending)
        return pending.promise
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    setFieldValue(item, 'folderSize', 713)
    for (const pending of queue) pending.resolve({ success: true, size: 410 })
    await settle()
    expect(fieldValue(item, 'folderSize')).toBe(713)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('does not apply a pending anime count after its resource path changes', async () => {
    const queue: Deferred<{ success: boolean; files?: string[] }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: [{ id: 'count-path', name: 'Count path', resourceType: 'animation', resourcePath: 'D:\\anime\\before' }],
      listFilesImpl: () => {
        const pending = deferred<{ success: boolean; files?: string[] }>()
        queue.push(pending)
        return pending.promise
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    if (!isRecord(item) || !isRecord(item.resourcePath)) throw new Error('Expected a wrapped resource path')
    item.resourcePath['value'] = 'D:\\anime\\after'
    for (const pending of queue) pending.resolve({ success: true, files: ['ep1.mp4', 'ep2.mkv'] })
    await settle()
    expect(fieldValue(item, 'videoCount')).toBeUndefined()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('does not replace an anime count entered while folder listing is pending', async () => {
    const queue: Deferred<{ success: boolean; files?: string[] }>[] = []
    const { w, api } = await mountGrv({
      resourceType: 'Anime',
      pageData: [{ id: 'count-known', name: 'Count known', resourceType: 'animation', resourcePath: 'D:\\anime\\known' }],
      listFilesImpl: () => {
        const pending = deferred<{ success: boolean; files?: string[] }>()
        queue.push(pending)
        return pending.promise
      },
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    setFieldValue(item, 'videoCount', 37)
    for (const pending of queue) pending.resolve({ success: true, files: ['ep1.mp4', 'ep2.mkv'] })
    await settle()
    expect(fieldValue(item, 'videoCount')).toBe(37)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('does not apply a pending duration after its resource path changes', async () => {
    const queue = queueDeferred(videoDurationImpl!.getVideoDuration)
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'duration-path', name: 'Duration path', resourceType: 'movie', resourcePath: 'D:\\video\\before.mp4' }],
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    if (!isRecord(item) || !isRecord(item.resourcePath)) throw new Error('Expected a wrapped resource path')
    const durationBefore = fieldValue(item, 'duration')
    item.resourcePath['value'] = 'D:\\video\\after.mp4'
    for (const pending of queue) pending.resolve(91)
    await settle()
    expect(fieldValue(item, 'duration')).toBe(durationBefore)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('does not replace a duration entered while its probe is pending', async () => {
    const queue = queueDeferred(videoDurationImpl!.getVideoDuration)
    const { w, api } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'duration-known', name: 'Duration known', resourceType: 'movie', resourcePath: 'D:\\video\\known.mp4' }],
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(queue.length).toBeGreaterThan(0))
    await settleProbeWindow()
    const item = vm.items[0]
    setFieldValue(item, 'duration', 37)
    for (const pending of queue) pending.resolve(91)
    await settle()
    expect(fieldValue(item, 'duration')).toBe(37)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('preserves nonblank path text when starting a normal duration probe', async () => {
    const path = ' D:\\video\\file with spaces.mp4 '
    videoDurationImpl!.getVideoDuration.mockResolvedValue(91)
    const { w } = await mountGrv({
      resourceType: 'Video',
      pageData: [{ id: 'duration-whitespace', name: 'Whitespace path', resourceType: 'movie', resourcePath: path }],
    })
    track(w)
    const vm = w.vm as GrvVm
    await vi.waitFor(() => expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalled())
    await settleProbeWindow()
    expect(videoDurationImpl!.getVideoDuration).toHaveBeenCalledWith(path)
    expect(fieldValue(vm.items[0], 'duration')).toBe(91)
  })
})
