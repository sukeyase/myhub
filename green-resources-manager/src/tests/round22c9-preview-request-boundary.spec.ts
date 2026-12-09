/**
 * Round 22C9 — 详情预览请求边界（useResourceViewers）收敛测试。
 *
 * useResourceViewers 成为 GenericResourceView 详情预览异步加载的唯一请求边界：
 *   - 真实加载分支：Image/Manga 自身图片目录、CBZ/ZIP archive、游戏截图目录、
 *     Anime folderVideos、图片预览设置加载、detailPages 提交与分页更新、
 *     pagesCount/folderVideos/videoCount 资源字段回写。
 *   - 并发语义：generation / current identity / dispose 四重门禁；
 *     A/B 串页、close/unmount 晚到、同资源重开、失败收敛、items 同身份实例回写。
 *
 * 覆盖（对应任务要求 1~14）：
 *   Part A loader 单元（直接执行真实 composable，deferred-Promise 精确控制）：
 *     1 图片目录 A 慢 B 快只显示 B；2 archive A 不串入 B；3 截图多 await 链旧结果失效；
 *     4 Anime A 成功晚到不写过期字段；5 Anime A 失败晚到不写 folderVideos=[];
 *     6 当前有效 Anime 成功写当前资源与 items 同身份实例；7 图片 pagesCount 同身份回写；
 *     8 close 后图片晚到无写入；9 close 后 Anime 晚到无字段回写；
 *     10 dispose 后晚到无写入（图片 + Anime）；11 同资源重开旧 generation 不覆盖；
 *     12 图片设置晚到不影响新资源预览；13 当前有效失败保持既有清理/提示，过期失败不清 B。
 *   Part B 真实 GRV 集成：B1 Manga 自目录 A/B 串页门禁 + pagesCount 回写；
 *     B2 Anime folderVideos 真实 useVideoFolder 链成功写回；B3 C8 controller、
 *     明确关闭偏好优先级、activity 顺序与 close 清预览回归。
 *   Part C 源码所有权门禁（要求 14）：异步预览写入集中在新边界；GRV 无第二套
 *     generation / 晚到提交链 / detailPages 写入 / 资源字段回写。
 *
 * 数据层 / SaveManager / IPC / 网络全部 typed mock / 内存；不访问真实 SaveData；
 * 不创建 pet-data.json。新代码不使用类型逃逸断言（双重断言或 any 别名）或编译器忽略指令；
 * 类型逃逸由 Part C 自扫描门禁（14f/14g）对 loader 与本测试文件共同强制。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref, type App, type Component, type ComponentPublicInstance, type Plugin, type Ref } from 'vue'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getCurrentLanguage, setLanguage } from '../locales'

// ============================================================================
// 模块 mock（与 C8/deep-link 同一模式；PageConfigLoader 提供 Manga/Anime/Game 页）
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

const C9_PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  games: { type: 'Game', resourceTypes: ['Game'] },
  images: { type: 'Manga', resourceTypes: ['Manga'] },
  'anime-series': { type: 'Anime', resourceTypes: ['Anime'] },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = C9_PAGES[id]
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

import { useResourceViewers, type ResourceViewerDeps } from '../composables/useResourceViewers'
import type { FolderVideo, VideoFolder } from '../types/video'
import confirmService from '../utils/ConfirmService'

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
function queueDeferred<T>(fn: Mock): Deferred<T>[] {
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

// ============================================================================
// Part A 数据工厂与 harness
// ============================================================================
class PreviewImageItem {
  static detailPanelConfig = { type: 'image' as const, previewArea: 'useSelfFolder' as const }
  id: string
  name: string
  resourceType: string
  resourcePath: string
  pagesCount: { value: number }
  constructor(id: string, resourcePath: string, pagesCountValue = 0) {
    this.id = id
    this.name = 'img-' + id
    this.resourceType = 'manga'
    this.resourcePath = resourcePath
    this.pagesCount = { value: pagesCountValue }
  }
}

class PreviewGameItem {
  static detailPanelConfig = { type: 'game' as const, previewArea: 'useScreenshotFolder' as const }
  id: string
  name: string
  resourceType: string
  constructor(id: string) {
    this.id = id
    this.name = 'game-' + id
    this.resourceType = 'game'
  }
}

function animeItem(id: string, resourcePath?: string): Record<string, unknown> {
  return { id, name: 'anime-' + id, resourceType: 'animation', resourcePath: resourcePath ?? 'D:\\anime\\' + id }
}

type ListImagesResult = { success: boolean; files?: string[]; error?: string }

interface Harness {
  loader: ReturnType<typeof useResourceViewers>
  isOpen: Ref<boolean>
  selectedItem: Ref<unknown | null>
  items: Ref<unknown[]>
  detailPages: Ref<string[]>
  queues: {
    loadImageSettings: Deferred<void>[]
    listImageFiles: Deferred<ListImagesResult>[]
    listImageFilesInArchive: Deferred<ListImagesResult>[]
    listFiles: Deferred<ListImagesResult>[]
    getGameScreenshotFolderPath: Deferred<string>[]
    getFolderVideos: Deferred<FolderVideo[]>[]
  }
  deps: {
    loadImageSettings: Mock<() => Promise<void>>
    resetPagination: Mock<() => void>
    updateTotalPages: Mock<() => void>
    listImageFiles: Mock<(p: string) => Promise<ListImagesResult>>
    listImageFilesInArchive: Mock<(p: string) => Promise<ListImagesResult>>
    listFiles: Mock<(p: string) => Promise<ListImagesResult>>
    getGameScreenshotFolderPath: Mock<(gid: string, name: string, env: boolean) => Promise<string>>
    getFolderVideos: Mock<(folder: VideoFolder) => Promise<FolderVideo[]>>
  }
  dispose: () => void
}

function makeHarness(opts: { resourceType?: string } = {}): Harness {
  const isOpen = ref(false)
  const selectedItem = ref<unknown | null>(null)
  const items = ref<unknown[]>([])
  const detailPages = ref<string[]>([])
  const loadImageSettings = vi.fn<() => Promise<void>>()
  const resetPagination = vi.fn<() => void>(() => {})
  const updateTotalPages = vi.fn<() => void>(() => {})
  const listImageFiles = vi.fn<(p: string) => Promise<ListImagesResult>>()
  const listImageFilesInArchive = vi.fn<(p: string) => Promise<ListImagesResult>>()
  const listFiles = vi.fn<(p: string) => Promise<ListImagesResult>>()
  const getGameScreenshotFolderPath = vi.fn<(gid: string, name: string, env: boolean) => Promise<string>>()
  const getFolderVideos = vi.fn<(folder: VideoFolder) => Promise<FolderVideo[]>>()
  const loader = useResourceViewers({
    selectedItem,
    isOpen,
    resourceType: () => opts.resourceType ?? 'Manga',
    items,
    detailPages,
    electronApi: { listImageFiles, listImageFilesInArchive, listFiles },
    isElectronEnvironment: () => true,
    loadImageSettings,
    resetPagination,
    updateTotalPages,
    getGameScreenshotFolderPath,
    getFolderVideos,
  })
  return {
    loader,
    isOpen,
    selectedItem,
    items,
    detailPages,
    queues: {
      loadImageSettings: queueDeferred<void>(loadImageSettings),
      listImageFiles: queueDeferred<ListImagesResult>(listImageFiles),
      listImageFilesInArchive: queueDeferred<ListImagesResult>(listImageFilesInArchive),
      listFiles: queueDeferred<ListImagesResult>(listFiles),
      getGameScreenshotFolderPath: queueDeferred<string>(getGameScreenshotFolderPath),
      getFolderVideos: queueDeferred<FolderVideo[]>(getFolderVideos),
    },
    deps: { loadImageSettings, resetPagination, updateTotalPages, listImageFiles, listImageFilesInArchive, listFiles, getGameScreenshotFolderPath, getFolderVideos },
    dispose: () => loader.dispose(),
  }
}

/** 与 C8 controller 相同顺序：先选 item 再打开（loader 内部 watch 触发新请求）。 */
async function showItem(h: Harness, item: unknown): Promise<void> {
  h.selectedItem.value = item
  h.isOpen.value = true
  await nextTick()
}

async function closeDetailState(h: Harness): Promise<void> {
  h.isOpen.value = false
  h.selectedItem.value = null
  await nextTick()
}

function videosOf(n: number): FolderVideo[] {
  const out: FolderVideo[] = []
  for (let i = 1; i <= n; i++) {
    out.push({ name: 'ep' + i, path: 'D:\\anime\\ep' + i + '.mp4', size: 0, thumbnail: null, isGeneratingThumbnail: false })
  }
  return out
}

/** 类型守卫：普通对象记录（真实类型收窄，不使用断言）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** 安全读取字段原始值（isRecord 收窄 + in 操作符收窄，不使用断言）。
 *  ResourceField 形态（含 value 键的对象）自动解包为原始值。 */
function fieldValue(item: unknown, key: string): unknown {
  if (!isRecord(item)) return undefined
  const raw = item[key]
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return raw['value']
  return raw
}

/** 权威 id 原始值（与 loader/既有测试同一提取规则；null/undefined 归一为空串）。 */
function primitiveIdOf(item: unknown): string {
  const id = fieldValue(item, 'id')
  return id === undefined || id === null ? '' : String(id)
}

// ============================================================================
// Part A：loader 单元（直接执行真实 composable）
// ============================================================================
describe('useResourceViewers 请求边界（要求 1~13）', () => {
  it('1: 图片目录 A 慢、B 快，最终只显示 B（A 晚到不覆盖 detailPages 与 pagesCount）', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a')
    const b = new PreviewImageItem('B', 'D:\\img\\b')
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledWith('D:\\img\\a')
    await showItem(h, b)
    h.queues.loadImageSettings[1].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenLastCalledWith('D:\\img\\b')
    // B 先完成：只提交 B
    h.queues.listImageFiles[1].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.jpg', 'b2.jpg'])
    expect(h.deps.updateTotalPages).toHaveBeenCalled()
    expect(fieldValue(b, 'pagesCount')).toBe(2)
    // A 晚到：不覆盖 detailPages，不写 A 的 pagesCount
    h.queues.listImageFiles[0].resolve({ success: true, files: ['a1.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.jpg', 'b2.jpg'])
    expect(fieldValue(a, 'pagesCount')).toBe(0)
    expect(h.loader.isLoading.value).toBe(false)
    expect(h.loader.error.value).toBeNull()
    h.dispose()
  })

  it('2: archive A 慢、B 快，A 的 archive 结果不串入 B（无 archive:// 条目残留）', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\comics\\a.cbz')
    const b = new PreviewImageItem('B', 'D:\\comics\\b')
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFilesInArchive).toHaveBeenCalledWith('D:\\comics\\a.cbz')
    expect(h.deps.listImageFiles).not.toHaveBeenCalled()
    await showItem(h, b)
    h.queues.loadImageSettings[1].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledWith('D:\\comics\\b')
    // B 完成
    h.queues.listImageFiles[0].resolve({ success: true, files: ['b1.png'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.png'])
    // A 的 archive 晚到：不得写入 B
    h.queues.listImageFilesInArchive[0].resolve({ success: true, files: ['p1.jpg', 'p2.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.png'])
    expect(h.detailPages.value.some((p) => p.startsWith('archive://'))).toBe(false)
    h.dispose()
  })

  it('3: 游戏截图多 await 链中切换资源，A 的旧路径结果不再发起 A 的 listImageFiles', async () => {
    const h = makeHarness({ resourceType: 'Game' })
    const a = new PreviewGameItem('A')
    const b = new PreviewGameItem('B')
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.getGameScreenshotFolderPath).toHaveBeenCalledTimes(1)
    await showItem(h, b)
    h.queues.loadImageSettings[1].resolve()
    await settle()
    expect(h.deps.getGameScreenshotFolderPath).toHaveBeenCalledTimes(2)
    // B 的路径先返回
    h.queues.getGameScreenshotFolderPath[1].resolve('D:\\shots\\B')
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    // A 的路径晚到：A 的链在门禁处失效，不得再发起 A 的 listImageFiles
    h.queues.getGameScreenshotFolderPath[0].resolve('D:\\shots\\A')
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    expect(h.deps.listImageFiles).toHaveBeenLastCalledWith('D:\\shots\\B')
    // B 的截图完成并提交
    h.queues.listImageFiles[0].resolve({ success: true, files: ['shot1.png'] })
    await settle()
    expect(h.detailPages.value).toEqual(['shot1.png'])
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })

  it('4: Anime A 成功晚到，不写 A/B 的过期 folderVideos/videoCount 字段', async () => {
    const h = makeHarness({ resourceType: 'Anime' })
    const a = animeItem('A')
    const b = animeItem('B')
    h.items.value = [a, b]
    await showItem(h, a)
    expect(h.deps.getFolderVideos).toHaveBeenCalledTimes(1)
    await showItem(h, b)
    expect(h.deps.getFolderVideos).toHaveBeenCalledTimes(2)
    // B 先成功
    h.queues.getFolderVideos[1].resolve(videosOf(2))
    await settle()
    expect(fieldValue(b, 'folderVideos')).toHaveLength(2)
    expect(fieldValue(b, 'videoCount')).toBe(2)
    // A 成功晚到：不得写入 A（selectedItem 与 items 中的 A 实例都不得写）
    h.queues.getFolderVideos[0].resolve(videosOf(5))
    await settle()
    expect(fieldValue(a, 'folderVideos')).toBeUndefined()
    expect(fieldValue(a, 'videoCount')).toBeUndefined()
    expect(h.loader.error.value).toBeNull()
    h.dispose()
  })

  it('5: Anime A 失败晚到，不执行 folderVideos=[] 的过期写入', async () => {
    const h = makeHarness({ resourceType: 'Anime' })
    const a = animeItem('A')
    const b = animeItem('B')
    h.items.value = [a, b]
    await showItem(h, a)
    await showItem(h, b)
    // B 先成功
    h.queues.getFolderVideos[1].resolve(videosOf(1))
    await settle()
    expect(fieldValue(b, 'folderVideos')).toHaveLength(1)
    // A 失败晚到：不得写 A.folderVideos=[]，不得触碰 error（B 仍是当前有效请求）
    h.queues.getFolderVideos[0].reject(new Error('scan failed'))
    await settle()
    expect(fieldValue(a, 'folderVideos')).toBeUndefined()
    expect(fieldValue(b, 'folderVideos')).toHaveLength(1)
    expect(h.loader.error.value).toBeNull()
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })

  it('6: 当前有效 Anime 成功，正确更新当前资源及 items 中同一权威身份实例', async () => {
    const h = makeHarness({ resourceType: 'Anime' })
    const itemsInstance = animeItem('A')
    const other = animeItem('OTHER')
    const separateCurrent = animeItem('A') // 与 items 中 A 同身份、不同对象引用
    h.items.value = [itemsInstance, other]
    await showItem(h, separateCurrent)
    h.queues.getFolderVideos[0].resolve(videosOf(3))
    await settle()
    // 当前资源（selectedItem 对象）
    expect(fieldValue(separateCurrent, 'folderVideos')).toHaveLength(3)
    expect(fieldValue(separateCurrent, 'videoCount')).toBe(3)
    // items 中同一权威身份（animation:A）实例
    expect(fieldValue(itemsInstance, 'folderVideos')).toHaveLength(3)
    expect(fieldValue(itemsInstance, 'videoCount')).toBe(3)
    // 不同身份实例不得被写入
    expect(fieldValue(other, 'folderVideos')).toBeUndefined()
    expect(fieldValue(other, 'videoCount')).toBeUndefined()
    h.dispose()
  })

  it('7: 当前有效图片成功，pagesCount 写入当前资源及 items 中同一权威身份实例', async () => {
    const h = makeHarness()
    const itemsInstance = new PreviewImageItem('M', 'D:\\manga\\m')
    const separateCurrent = new PreviewImageItem('M', 'D:\\manga\\m')
    const other = new PreviewImageItem('OTHER', 'D:\\manga\\other')
    h.items.value = [itemsInstance, other]
    await showItem(h, separateCurrent)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    h.queues.listImageFiles[0].resolve({ success: true, files: ['m1.jpg', 'm2.jpg', 'm3.jpg'] })
    await settle()
    expect(fieldValue(separateCurrent, 'pagesCount')).toBe(3)
    expect(fieldValue(itemsInstance, 'pagesCount')).toBe(3)
    expect(fieldValue(other, 'pagesCount')).toBe(0)
    h.dispose()
  })

  it('8: close 后图片结果晚到，不重新填充 detailPages，不改资源字段', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a', 7)
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    await closeDetailState(h)
    expect(h.detailPages.value).toEqual([])
    expect(h.loader.isLoading.value).toBe(false)
    // 晚到结果：无任何写入
    h.queues.listImageFiles[0].resolve({ success: true, files: ['late1.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual([])
    expect(fieldValue(a, 'pagesCount')).toBe(7)
    expect(h.loader.error.value).toBeNull()
    h.dispose()
  })

  it('9: close 后 Anime 结果晚到，无 folderVideos/videoCount 字段回写', async () => {
    const h = makeHarness({ resourceType: 'Anime' })
    const a = animeItem('A')
    h.items.value = [a]
    await showItem(h, a)
    expect(h.deps.getFolderVideos).toHaveBeenCalledTimes(1)
    await closeDetailState(h)
    h.queues.getFolderVideos[0].resolve(videosOf(4))
    await settle()
    expect(fieldValue(a, 'folderVideos')).toBeUndefined()
    expect(fieldValue(a, 'videoCount')).toBeUndefined()
    expect(h.detailPages.value).toEqual([])
    h.dispose()
  })

  it('10: dispose 后图片与 Anime 结果晚到，无任何 UI 或资源字段写入', async () => {
    // 图片分支
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a', 9)
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    h.dispose()
    h.queues.listImageFiles[0].resolve({ success: true, files: ['x.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual([])
    expect(fieldValue(a, 'pagesCount')).toBe(9)
    expect(h.loader.isLoading.value).toBe(false)

    // Anime 分支
    const h2 = makeHarness({ resourceType: 'Anime' })
    const b = animeItem('B')
    h2.items.value = [b]
    await showItem(h2, b)
    expect(h2.deps.getFolderVideos).toHaveBeenCalledTimes(1)
    h2.dispose()
    h2.queues.getFolderVideos[0].resolve(videosOf(2))
    await settle()
    expect(fieldValue(b, 'folderVideos')).toBeUndefined()
    expect(fieldValue(b, 'videoCount')).toBeUndefined()
    expect(h2.detailPages.value).toEqual([])
  })

  it('11: 同一资源关闭后重新打开，旧 generation 不覆盖新 generation', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a')
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    await closeDetailState(h)
    // 重新打开同一资源：新请求（新 generation）
    await showItem(h, a)
    h.queues.loadImageSettings[1].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(2)
    // 新请求先完成
    h.queues.listImageFiles[1].resolve({ success: true, files: ['new1.jpg', 'new2.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['new1.jpg', 'new2.jpg'])
    // 旧请求晚到：不得覆盖
    h.queues.listImageFiles[0].resolve({ success: true, files: ['old1.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['new1.jpg', 'new2.jpg'])
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })

  it('12: 图片设置请求晚到时不能影响新资源预览', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a')
    const b = new PreviewImageItem('B', 'D:\\img\\b')
    await showItem(h, a)
    // A 的设置仍 pending
    expect(h.queues.loadImageSettings).toHaveLength(1)
    await showItem(h, b)
    // B 的设置先返回：B 继续加载并提交
    h.queues.loadImageSettings[1].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    expect(h.deps.listImageFiles).toHaveBeenLastCalledWith('D:\\img\\b')
    h.queues.listImageFiles[0].resolve({ success: true, files: ['b1.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.jpg'])
    // A 的设置晚到：A 的链在设置门禁处失效，不得发起 A 的 listImageFiles，不得影响 B 的预览
    h.queues.loadImageSettings[0].resolve()
    await settle()
    expect(h.deps.listImageFiles).toHaveBeenCalledTimes(1)
    expect(h.detailPages.value).toEqual(['b1.jpg'])
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })

  it('13a: 当前有效图片失败保持既有清理（detailPages 清空）与错误收敛', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a', 4)
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    h.queues.listImageFiles[0].reject(new Error('boom'))
    await settle()
    expect(h.detailPages.value).toEqual([])
    expect(h.loader.error.value).toBe('加载图片列表失败')
    expect(h.loader.isLoading.value).toBe(false)
    expect(fieldValue(a, 'pagesCount')).toBe(4)
    h.dispose()
  })

  it('13b: 当前有效 Anime 失败保持既有行为（folderVideos=[] 仅当前资源）', async () => {
    const h = makeHarness({ resourceType: 'Anime' })
    const a = animeItem('A')
    h.items.value = [a]
    await showItem(h, a)
    h.queues.getFolderVideos[0].reject(new Error('scan boom'))
    await settle()
    expect(fieldValue(a, 'folderVideos')).toEqual([])
    expect(h.loader.error.value).toBe('加载番剧视频列表失败')
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })

  it('13c: 过期请求失败不得清空当前 B 的数据，也不得设置 error', async () => {
    const h = makeHarness()
    const a = new PreviewImageItem('A', 'D:\\img\\a')
    const b = new PreviewImageItem('B', 'D:\\img\\b')
    await showItem(h, a)
    h.queues.loadImageSettings[0].resolve()
    await settle()
    await showItem(h, b)
    h.queues.loadImageSettings[1].resolve()
    await settle()
    // B 先成功提交
    h.queues.listImageFiles[1].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
    await settle()
    expect(h.detailPages.value).toEqual(['b1.jpg', 'b2.jpg'])
    // A 失败晚到：不得清空 detailPages，不得写 A，不得设置 error
    h.queues.listImageFiles[0].reject(new Error('late fail'))
    await settle()
    expect(h.detailPages.value).toEqual(['b1.jpg', 'b2.jpg'])
    expect(fieldValue(a, 'pagesCount')).toBe(0)
    expect(h.loader.error.value).toBeNull()
    expect(h.loader.isLoading.value).toBe(false)
    h.dispose()
  })
})

// ============================================================================
// Part B：真实 GenericResourceView 集成
// ============================================================================
// 受控 shell 按公开 rightOpen/slot 与 update:right-open 事件收敛；DetailPanel 仅发公开 close 事件。
// 该挂载验证真实 GRV/controller 链，不是实际 Electron GUI 验收。
const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: {
    props: { rightOpen: { type: Boolean, default: false } },
    template: '<div class="stub-shell"><button class="shell-close" @click="$emit(\'update:right-open\', false)" /><slot name="left" /><slot name="main" /><div v-if="rightOpen" class="stub-right"><slot name="right" /></div></div>',
    emits: ['update:left-open', 'update:right-open'],
  },
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  BaseView: { template: '<div class="stub-base"><slot /></div>' },
  FunGrid: { template: '<div class="stub-grid"><slot /></div>' },
  MediaCard: { template: "<div class=\"stub-card\" @click=\"$emit('click')\" />", emits: ['click'] },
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
  DetailPanel: { template: '<div class="detail-panel-stub"><button class="dp-close" @click="$emit(\'close\')" /><slot /><slot name="extra" /></div>', emits: ['close'] },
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

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>
type FolderListFn = (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type FolderChildrenFn = (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
type SqliteGetPageDataFn = (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type SqliteGetSettingsFn = () => Promise<{ ok: boolean; settings?: Record<string, unknown> }>
type SqliteSaveSettingsFn = (settings: Record<string, unknown>) => Promise<{ ok: boolean }>
type OkBooleanFn = (input: unknown) => Promise<{ ok: boolean }>
type ActivityAddFn = (input: { resourceId: string; resourceType: string; pageId: string; action: string }) => Promise<{ ok: boolean; data?: { id?: string; skipped?: boolean } }>
type ListFilesFn = (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>

interface GrvApiMock {
  readJsonFile: Mock<ReadJsonFileFn>
  writeJsonFile: Mock<(filePath: string, data: unknown) => Promise<{ success: boolean }>>
  folderList: Mock<FolderListFn>
  folderChildren: Mock<FolderChildrenFn>
  folderTreeChildren: Mock<(input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: unknown[] }>>
  folderCreate: Mock<OkBooleanFn>
  folderUpdate: Mock<OkBooleanFn>
  folderDelete: Mock<OkBooleanFn>
  folderAssign: Mock<OkBooleanFn>
  folderUnassign: Mock<OkBooleanFn>
  folderGet: Mock<OkBooleanFn>
  folderSyncTags: Mock<OkBooleanFn>
  folderAssignMany: Mock<OkBooleanFn>
  sqliteGetPageData: Mock<SqliteGetPageDataFn>
  sqliteGetSettings: Mock<SqliteGetSettingsFn>
  sqliteSaveSettings: Mock<SqliteSaveSettingsFn>
  sqlitePatchSettings: Mock<(operations: Array<{ op: 'set' | 'delete'; path: string[]; value?: unknown }>) => Promise<{ ok: boolean; settings?: Record<string, unknown> }>>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  mediaGroupList: Mock<NonNullable<Window['electronAPI']>['mediaGroupList']>
  mediaGroupListUngrouped: Mock<NonNullable<Window['electronAPI']>['mediaGroupListUngrouped']>
  onMediaGroupsChanged: Mock<NonNullable<Window['electronAPI']>['onMediaGroupsChanged']>
  activityAdd: Mock<ActivityAddFn>
  recommendQuery: Mock<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>
  listFiles: Mock<ListFilesFn>
  listImageFiles: Mock<ListFilesFn>
  listImageFilesInArchive: Mock<ListFilesFn>
}

interface GrvMountOptions {
  resourceType: string
  pageData?: unknown[]
  listImageFilesImpl?: ListFilesFn
  listFilesImpl?: ListFilesFn
  initialRightPreference?: boolean
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
  router: Router
  savedSettings: () => Record<string, unknown>
}

function mangaRow(id: string, name: string, resourcePath: string): unknown {
  return { id, name, resourceType: 'manga', resourcePath, tags: [], isFavorite: false, pagesCount: 5 }
}

function animeRow(id: string, name: string, resourcePath: string): unknown {
  return { id, name, resourceType: 'animation', resourcePath, tags: [], isFavorite: false, videoCount: 1 }
}

const WORKSPACE_LAYOUT_SETTINGS_KEY = 'workspaceLayoutSettingsV1'
const WORKSPACE_PANEL_SURFACE_KEY = 'resource-library:categories'
const RECOMMENDATION_FEEDBACK_KEY = 'grm-recommendation-feedback'

interface StorageSnapshot {
  existed: boolean
  value: string | null
}

interface AttributeSnapshot {
  existed: boolean
  value: string | null
}

interface LanguageSnapshot {
  locale: string
  appLanguage: StorageSnapshot
  feedback: StorageSnapshot
  htmlLang: AttributeSnapshot
}

interface OwnedGrvFixture {
  root: HTMLDivElement
  api: GrvApiMock
  previousPinia: Pinia | undefined
  previousElectronApi: PropertyDescriptor | undefined
  previousFetch: PropertyDescriptor | undefined
  fetchValue: unknown
  electronApiInstalled: boolean
  fetchInstalled: boolean
  app?: App
  wrapper?: VueWrapper
  resetBatchImport?: () => void
  resetWorkspacePanelSession?: () => void
  resetSettings?: () => void
}

interface CleanupFailure {
  label: string
  error: unknown
}

interface OwnedDeferred {
  release: () => void
  promise: Promise<unknown>
}

const ownedFixtures: OwnedGrvFixture[] = []
const ownedDeferreds: OwnedDeferred[] = []
let languageSnapshot: LanguageSnapshot | undefined

function captureStorageSnapshot(key: string): StorageSnapshot {
  const value = window.localStorage.getItem(key)
  return { existed: value !== null, value }
}

function restoreStorageSnapshot(key: string, snapshot: StorageSnapshot): void {
  if (snapshot.existed) window.localStorage.setItem(key, snapshot.value ?? '')
  else window.localStorage.removeItem(key)
}

function captureHtmlLangSnapshot(): AttributeSnapshot {
  const existed = document.documentElement.hasAttribute('lang')
  return {
    existed,
    value: existed ? document.documentElement.getAttribute('lang') : null,
  }
}

function restoreHtmlLangSnapshot(snapshot: AttributeSnapshot): void {
  if (snapshot.existed) document.documentElement.setAttribute('lang', snapshot.value ?? '')
  else document.documentElement.removeAttribute('lang')
}

function captureLanguageSnapshot(): LanguageSnapshot {
  return {
    locale: getCurrentLanguage(),
    appLanguage: captureStorageSnapshot('app-language'),
    feedback: captureStorageSnapshot(RECOMMENDATION_FEEDBACK_KEY),
    htmlLang: captureHtmlLangSnapshot(),
  }
}

function describeCleanupError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function attemptCleanup(label: string, action: () => void, failures: CleanupFailure[]): void {
  try {
    action()
  } catch (error) {
    failures.push({ label, error })
  }
}

async function attemptAsyncCleanup(
  label: string,
  action: () => Promise<unknown>,
  failures: CleanupFailure[],
): Promise<void> {
  try {
    await action()
  } catch (error) {
    failures.push({ label, error })
  }
}

function throwCleanupFailures(label: string, failures: CleanupFailure[]): void {
  if (failures.length === 0) return
  const error = new Error(label + '\n' + failures.map((failure) => (
    failure.label + ': ' + describeCleanupError(failure.error)
  )).join('\n'))
  Object.defineProperties(error, {
    cause: { value: failures[0].error },
    cleanupErrors: { value: [...failures] },
  })
  throw error
}

function installOwnedGlobal(
  key: 'electronAPI' | 'fetch',
  value: unknown,
  previous: PropertyDescriptor | undefined,
): void {
  if (previous?.configurable === false) {
    throw new Error('Cannot replace non-configurable owned test global: ' + key)
  }
  Object.defineProperty(globalThis, key, {
    configurable: true,
    enumerable: previous?.enumerable ?? true,
    writable: true,
    value,
  })
}

function restoreOwnedGlobal(
  key: 'electronAPI' | 'fetch',
  expectedValue: unknown,
  previous: PropertyDescriptor | undefined,
): void {
  const current = Object.getOwnPropertyDescriptor(globalThis, key)
  if (!current || current.value !== expectedValue) {
    throw new Error('Owned test global changed before cleanup: ' + key)
  }
  if (previous) Object.defineProperty(globalThis, key, previous)
  else if (!Reflect.deleteProperty(globalThis, key)) {
    throw new Error('Could not remove owned test global: ' + key)
  }
}

function captureAppPlugin(fixture: OwnedGrvFixture): Plugin {
  return {
    install(app: App) {
      fixture.app = app
    },
  }
}

function ownGrvFixture(api: GrvApiMock): OwnedGrvFixture {
  const root = document.createElement('div')
  root.dataset.testid = 'round22c9-owned-grv-root'
  const fixture: OwnedGrvFixture = {
    root,
    api,
    previousPinia: getActivePinia(),
    previousElectronApi: Object.getOwnPropertyDescriptor(globalThis, 'electronAPI'),
    previousFetch: Object.getOwnPropertyDescriptor(globalThis, 'fetch'),
    fetchValue: vi.fn(() => Promise.resolve({
      ok: true,
      headers: { get: () => '0' },
    })),
    electronApiInstalled: false,
    fetchInstalled: false,
  }
  ownedFixtures.push(fixture)
  document.body.appendChild(root)
  installOwnedGlobal('electronAPI', api, fixture.previousElectronApi)
  fixture.electronApiInstalled = true
  installOwnedGlobal('fetch', fixture.fetchValue, fixture.previousFetch)
  fixture.fetchInstalled = true
  return fixture
}

function ownDeferred<T>(item: Deferred<T>, fallback: T): Deferred<T> {
  let released = false
  ownedDeferreds.push({
    release: () => {
      if (released) return
      released = true
      item.resolve(fallback)
    },
    promise: item.promise,
  })
  return item
}

async function releaseOwnedDeferreds(failures: CleanupFailure[]): Promise<void> {
  while (ownedDeferreds.length > 0) {
    const current = ownedDeferreds.splice(0)
    for (const item of current) {
      attemptCleanup('release owned deferred response', item.release, failures)
    }
    const results = await Promise.allSettled(current.map((item) => item.promise))
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        failures.push({
          label: 'drain owned deferred response ' + index,
          error: result.reason,
        })
      }
    })
    await attemptAsyncCleanup('flush deferred Vue work', flushPromises, failures)
    await attemptAsyncCleanup('advance deferred Vue tick', nextTick, failures)
    await attemptAsyncCleanup('flush remaining deferred Vue work', flushPromises, failures)
  }
}

function savedRightPreference(settings: Record<string, unknown>): unknown {
  const layouts = settings[WORKSPACE_LAYOUT_SETTINGS_KEY]
  if (layouts === null || typeof layouts !== 'object') return undefined
  const surface = Reflect.get(layouts, WORKSPACE_PANEL_SURFACE_KEY)
  if (surface === null || typeof surface !== 'object') return undefined
  return Reflect.get(surface, 'rightOpen')
}

async function releaseGrvFixture(fixture: OwnedGrvFixture): Promise<void> {
  const failures: CleanupFailure[] = []
  let wrapperUnmountFailed = false
  if (fixture.wrapper) {
    try {
      fixture.wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      failures.push({ label: 'unmount owned Vue wrapper', error })
    }
  }
  if ((!fixture.wrapper || wrapperUnmountFailed) && fixture.app) {
    await attemptAsyncCleanup('fallback unmount captured public Vue app', async () => (
      fixture.app?.unmount()
    ), failures)
  }
  await releaseOwnedDeferreds(failures)
  await attemptAsyncCleanup('flush owned Vue work', flushPromises, failures)
  await attemptAsyncCleanup('advance owned Vue tick', nextTick, failures)
  await attemptAsyncCleanup('flush remaining owned Vue work', flushPromises, failures)
  attemptCleanup('reset owned workspace panel session', () => fixture.resetWorkspacePanelSession?.(), failures)
  attemptCleanup('reset owned batch import coordinator', () => fixture.resetBatchImport?.(), failures)
  attemptCleanup('reset owned SaveManager memory', () => fixture.resetSettings?.(), failures)
  attemptCleanup('restore active Pinia', () => setActivePinia(fixture.previousPinia), failures)
  if (fixture.fetchInstalled) {
    attemptCleanup('restore owned fetch descriptor', () => restoreOwnedGlobal(
      'fetch',
      fixture.fetchValue,
      fixture.previousFetch,
    ), failures)
  }
  if (fixture.electronApiInstalled) {
    attemptCleanup('restore owned electronAPI descriptor', () => restoreOwnedGlobal(
      'electronAPI',
      fixture.api,
      fixture.previousElectronApi,
    ), failures)
  }
  attemptCleanup('remove owned GRV host', () => {
    if (fixture.root.parentNode) fixture.root.parentNode.removeChild(fixture.root)
  }, failures)
  throwCleanupFailures('GRV fixture cleanup failed', failures)
}

async function mountGrv(opts: GrvMountOptions): Promise<GrvMountResult> {
  const initialLayouts = opts.initialRightPreference === undefined
    ? {}
    : {
        [WORKSPACE_PANEL_SURFACE_KEY]: {
          rightOpen: opts.initialRightPreference,
        },
      }
  let savedSettings: Record<string, unknown> = {
    [WORKSPACE_LAYOUT_SETTINGS_KEY]: initialLayouts,
  }
  const api: GrvApiMock = {
    readJsonFile: vi.fn<ReadJsonFileFn>(async () => ({ success: false, error: 'nf' })),
    writeJsonFile: vi.fn<(filePath: string, data: unknown) => Promise<{ success: boolean }>>(async () => ({ success: true })),
    folderList: vi.fn<FolderListFn>(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn<FolderChildrenFn>(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn<(input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: unknown[] }>>(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderUpdate: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderDelete: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderAssign: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderUnassign: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderGet: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderSyncTags: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    folderAssignMany: vi.fn<OkBooleanFn>(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn<SqliteGetPageDataFn>(async () => ({ ok: true, data: opts.pageData ?? [] })),
    sqliteGetSettings: vi.fn<SqliteGetSettingsFn>(async () => ({ ok: true, settings: savedSettings })),
    sqliteSaveSettings: vi.fn<SqliteSaveSettingsFn>(async (settings) => {
      savedSettings = settings
      return { ok: true }
    }),
    sqlitePatchSettings: vi.fn(async (operations) => {
      const next = structuredClone(savedSettings)
      for (const { op, path, value } of operations) {
        if (path.length === 0) return { ok: false }
        let target = next
        for (const key of path.slice(0, -1)) {
          const child = target[key]
          if (isRecord(child)) {
            target = child
          } else {
            const branch: Record<string, unknown> = {}
            target[key] = branch
            target = branch
          }
        }
        const key = path[path.length - 1]
        if (op === 'delete') delete target[key]
        else target[key] = value
      }
      savedSettings = next
      return { ok: true, settings: savedSettings }
    }),
    sqliteSavePageResources: vi.fn<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>(async () => ({ ok: true })),
    checkFileExists: vi.fn<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn<(callback: (payload: unknown) => void) => () => void>(() => () => {}),
    mediaGroupList: vi.fn<NonNullable<Window['electronAPI']>['mediaGroupList']>(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn<NonNullable<Window['electronAPI']>['mediaGroupListUngrouped']>(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    activityAdd: vi.fn<ActivityAddFn>(async () => ({ ok: true, data: { id: 'a1' } })),
    recommendQuery: vi.fn<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    listFiles: vi.fn<ListFilesFn>(opts.listFilesImpl ?? (async () => ({ success: true, files: [] }))),
    listImageFiles: vi.fn<ListFilesFn>(opts.listImageFilesImpl ?? (async () => ({ success: true, files: [] }))),
    listImageFilesInArchive: vi.fn<ListFilesFn>(async () => ({ success: true, files: [] })),
  }
  const fixture = ownGrvFixture(api)
  vi.resetModules()
  const cm = await import('../composables/useBatchImportCoordinator')
  fixture.resetBatchImport = cm.__resetCoordinatorForTest
  cm.__resetCoordinatorForTest()
  const workspacePanels = await import('../composables/useWorkspacePanels')
  fixture.resetWorkspacePanelSession = workspacePanels.__resetWorkspacePanelSessionForTest
  const saveManagerModule = await import('../utils/SaveManager')
  fixture.resetSettings = () => saveManagerModule.default.__resetSettingsSaveStateForTest()
  saveManagerModule.default.__resetSettingsSaveStateForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
      { path: '/anime-series', name: 'anime-series', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: opts.resourceType === 'Anime' ? 'anime-series' : 'images' })
  await router.isReady()
  const wrapper = mount(GRV, {
    props: { resourceType: opts.resourceType },
    global: { plugins: [captureAppPlugin(fixture), pinia, router, i18nTest], stubs: GRV_STUBS },
    attachTo: fixture.root,
  })
  fixture.wrapper = wrapper
  await vi.waitFor(() => {
    expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return { w: wrapper, api, router, savedSettings: () => savedSettings }
}

interface HydratedItemView {
  id: { value: string } | string
  name: { value: string } | string
  resourceType: { value: string } | string
}

interface GrvVm extends ComponentPublicInstance {
  detailPages: string[]
  showDetailDialog: boolean
  selectedItem: HydratedItemView | null
  workspaceRightOpen: boolean
  onRightPanelToggle: (open: boolean) => void
  closeDetail: () => void
  items: HydratedItemView[]
  previewLoading: boolean
  previewError: string | null
}

beforeEach(() => {
  ownedFixtures.length = 0
  ownedDeferreds.length = 0
  languageSnapshot = captureLanguageSnapshot()
})

afterEach(async () => {
  const failures: CleanupFailure[] = []
  for (const fixture of [...ownedFixtures].reverse()) {
    await attemptAsyncCleanup('release owned GRV fixture', () => releaseGrvFixture(fixture), failures)
  }
  await releaseOwnedDeferreds(failures)
  ownedFixtures.length = 0
  const snapshot = languageSnapshot
  if (snapshot) {
    attemptCleanup('restore test locale', () => setLanguage(snapshot.locale), failures)
    attemptCleanup('restore owned app-language key', () => (
      restoreStorageSnapshot('app-language', snapshot.appLanguage)
    ), failures)
    attemptCleanup('restore owned recommendation feedback key', () => (
      restoreStorageSnapshot(RECOMMENDATION_FEEDBACK_KEY, snapshot.feedback)
    ), failures)
    attemptCleanup('restore html lang attribute', () => restoreHtmlLangSnapshot(snapshot.htmlLang), failures)
  }
  languageSnapshot = undefined
  throwCleanupFailures('C9 test cleanup failed', failures)
})

describe('真实 GRV 集成：预览请求边界（要求 1/3/4/6/7/8/13）', () => {
  beforeAll(async () => {
    await import('../components/MyhubResourceView.vue')
  }, 15000)

  it('B1: Manga 自目录 A 慢、B 快，只显示 B 且 pagesCount 只写当前身份（含 items 实例）', async () => {
    const calls: Array<{ path: string; d: Deferred<{ success: boolean; files?: string[] }> }> = []
    const listImageFilesImpl: ListFilesFn = async (dirPath) => {
      const d = ownDeferred(
        deferred<{ success: boolean; files?: string[] }>(),
        { success: true, files: [] },
      )
      calls.push({ path: dirPath, d })
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\manga\\m1'), mangaRow('m2', 'M2', 'D:\\manga\\m2')],
      listImageFilesImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(vm.items.length).toBe(2)
    }, { timeout: 5000, interval: 20 })
    // 打开 m1（A 请求）
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(() => {
      expect(calls.length).toBe(1)
      expect(calls[0].path).toBe('D:\\manga\\m1')
    }, { timeout: 5000, interval: 20 })
    expect(vm.previewLoading).toBe(true)
    // 切到 m2（B 请求）
    await w.findAll('.stub-card')[1].trigger('click')
    await vi.waitFor(() => {
      expect(calls.length).toBe(2)
      expect(calls[1].path).toBe('D:\\manga\\m2')
    }, { timeout: 5000, interval: 20 })
    // B 先完成
    calls[1].d.resolve({ success: true, files: ['m2-1.jpg', 'm2-2.jpg', 'm2-3.jpg'] })
    await settle()
    expect(vm.detailPages).toEqual(['m2-1.jpg', 'm2-2.jpg', 'm2-3.jpg'])
    expect(vm.previewLoading).toBe(false)
    // items 中 m2 实例的 pagesCount 更新（同身份回写）
    const m2Item = vm.items.find((i) => primitiveIdOf(i) === 'm2')
    expect(m2Item).toBeDefined()
    expect(fieldValue(m2Item, 'pagesCount')).toBe(3)
    // A 晚到：不覆盖
    calls[0].d.resolve({ success: true, files: ['m1-1.jpg'] })
    await settle()
    expect(vm.detailPages).toEqual(['m2-1.jpg', 'm2-2.jpg', 'm2-3.jpg'])
    const m1Item = vm.items.find((i) => primitiveIdOf(i) === 'm1')
    expect(m1Item).toBeDefined()
    expect(fieldValue(m1Item, 'pagesCount')).toBe(5)
    expect(vm.previewError).toBeNull()
  })

  it('B2: Anime folderVideos 走真实 useVideoFolder 链，成功写当前资源与 items 同身份实例', async () => {
    const fileQueues: Deferred<{ success: boolean; files?: string[] }>[] = []
    const listFilesImpl: ListFilesFn = async () => {
      const d = ownDeferred(
        deferred<{ success: boolean; files?: string[] }>(),
        { success: true, files: [] },
      )
      fileQueues.push(d)
      return d.promise
    }
    const { w } = await mountGrv({
      resourceType: 'Anime',
      pageData: [animeRow('a1', 'A1', 'D:\\anime\\a1')],
      listFilesImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(vm.items.length).toBe(1)
    }, { timeout: 5000, interval: 20 })
    // 页级 calculateAnimeVideoCounts（onMounted/items watcher）可能先行发起
    // 相同路径的 folderVideos 扫描；详情预览请求以“点击之后新增的 listFiles 调用”为准。
    const before = fileQueues.length
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(() => {
      expect(fileQueues.length).toBeGreaterThan(before)
    }, { timeout: 5000, interval: 20 })
    const previewQueueIndex = before
    expect(vm.previewLoading).toBe(true)
    fileQueues[previewQueueIndex].resolve({ success: true, files: ['D:\\anime\\a1\\ep1.mp4', 'D:\\anime\\a1\\ep2.mkv'] })
    await settle()
    expect(vm.previewLoading).toBe(false)
    const selected = vm.selectedItem
    const fv = fieldValue(selected, 'folderVideos')
    expect(Array.isArray(fv)).toBe(true)
    if (Array.isArray(fv)) expect(fv.length).toBe(2)
    expect(fieldValue(selected, 'videoCount')).toBe(2)
    // items 中同一身份实例（同对象：GRV 深链选择保持 items 引用）
    const a1Item = vm.items.find((i) => primitiveIdOf(i) === 'a1')
    expect(a1Item).toBeDefined()
    const fvItem = fieldValue(a1Item, 'folderVideos')
    expect(Array.isArray(fvItem)).toBe(true)
    if (Array.isArray(fvItem)) expect(fvItem.length).toBe(2)
    expect(vm.previewError).toBeNull()
  })

  it('B3: 默认临时右栏可见详情关闭；明确关闭偏好与预览路径无回归', async () => {
    const calls: Array<{ d: Deferred<{ success: boolean; files?: string[] }> }> = []
    const listImageFilesImpl: ListFilesFn = async () => {
      const d = ownDeferred(
        deferred<{ success: boolean; files?: string[] }>(),
        { success: true, files: [] },
      )
      calls.push({ d })
      return d.promise
    }
    const { w, api, savedSettings } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\manga\\m1')],
      listImageFilesImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(vm.items.length).toBe(1)
    }, { timeout: 5000, interval: 20 })
    expect(vm.workspaceRightOpen).toBe(false)
    expect(savedRightPreference(savedSettings())).toBeUndefined()
    // 无显式偏好：资源详情临时打开右栏，公开 DetailPanel close 必须处于可见槽内。
    await w.findAll('.stub-card')[0].trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.workspaceRightOpen).toBe(true)
    expect(savedRightPreference(savedSettings())).toBeUndefined()
    expect(api.activityAdd).toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(calls.length).toBe(1)
    }, { timeout: 5000, interval: 20 })
    calls[0].d.resolve({ success: true, files: ['m1-1.jpg'] })
    await settle()
    expect(vm.detailPages).toEqual(['m1-1.jpg'])
    expect(vm.previewError).toBeNull()
    expect(vm.workspaceRightOpen).toBe(true)
    expect(w.find('.dp-close').exists()).toBe(true)
    // 公开 close 清详情/预览；释放临时申请后右栏恢复默认关闭，且没有写入显式偏好。
    await w.find('.dp-close').trigger('click')
    await w.vm.$nextTick()
    await settle()
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.detailPages).toEqual([])
    expect(vm.previewLoading).toBe(false)
    expect(savedRightPreference(savedSettings())).toBeUndefined()
    // right toggle=false：保持既有单向入口断言，并显式保存关闭偏好。
    vm.onRightPanelToggle(false)
    await vi.waitFor(() => {
      expect(savedRightPreference(savedSettings())).toBe(false)
    }, { timeout: 5000, interval: 20 })
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.showDetailDialog).toBe(false)
    // 明确关闭偏好优先于后续详情/预览请求，右栏槽保持隐藏。
    await w.findAll('.stub-card')[0].trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.workspaceRightOpen).toBe(false)
    await vi.waitFor(() => {
      expect(calls.length).toBe(2)
    }, { timeout: 5000, interval: 20 })
    expect(vm.previewLoading).toBe(true)
    // shell update:right-open=false：保持详情打开时的既有关闭与预览清空断言。
    await w.find('.shell-close').trigger('click')
    await w.vm.$nextTick()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.detailPages).toEqual([])
    expect(vm.previewLoading).toBe(false)
    calls[1].d.resolve({ success: true, files: ['late-shell.jpg'] })
    await settle()
    expect(vm.detailPages).toEqual([])
    expect(vm.previewLoading).toBe(false)
    expect(vm.previewError).toBeNull()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(savedRightPreference(savedSettings())).toBe(false)
    expect(api.sqlitePatchSettings).toHaveBeenCalledWith([{
      op: 'set',
      path: [WORKSPACE_LAYOUT_SETTINGS_KEY, WORKSPACE_PANEL_SURFACE_KEY, 'rightOpen'],
      value: false,
    }], undefined)

    vm.onRightPanelToggle(true)
    await vi.waitFor(() => {
      expect(savedRightPreference(savedSettings())).toBe(true)
    })
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.detailPages).toEqual([])
    expect(calls).toHaveLength(2)
  })
})

// ============================================================================
// Part C：源码所有权门禁（要求 14）
// ============================================================================
describe('源码所有权门禁（Round 22C9）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
  const loaderSource = readFileSync(resolve(process.cwd(), 'src/composables/useResourceViewers.ts'), 'utf8')
  const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/round22c9-preview-request-boundary.spec.ts'), 'utf8')

  // 类型逃逸自扫描门禁（PLAN-029 修复）：检测模式全部动态拼接，禁用短语不以
  // 字面量出现在本文件源码中，避免自扫描把门禁自身的拼接源码或注释误判为违规。
  const PATTERN_AS_UNKNOWN_AS = 'as ' + 'unknown ' + 'as '
  const PATTERN_AS_ANY = 'as ' + 'any'
  const PATTERN_COLON_ANY = ':' + ' any'
  const PATTERN_TS_IGNORE = '@' + 'ts-ignore'
  const PATTERN_TS_NOCHECK = '@' + 'ts-nocheck'
  const TYPE_ESCAPE_PATTERNS: string[] = [
    PATTERN_AS_UNKNOWN_AS,
    PATTERN_AS_ANY,
    PATTERN_COLON_ANY,
    PATTERN_TS_IGNORE,
    PATTERN_TS_NOCHECK,
  ]

  function findTypeEscapes(source: string): string[] {
    const hits: string[] = []
    for (const needle of TYPE_ESCAPE_PATTERNS) {
      if (source.includes(needle)) hits.push(needle)
    }
    return hits
  }

  it('14a: GRV 不再保留第二套 preview generation 或晚到提交链（旧 watcher 已删除）', () => {
    expect(grvSource).not.toMatch(/watch\(\s*\(\s*\)\s*=>\s*\[resourcePage\.showDetailDialog\.value/)
    expect(grvSource).not.toContain('let generation')
    expect(grvSource).not.toContain('++generation')
    expect(grvSource).not.toMatch(/detailPages\.value\s*=/)
    expect(grvSource).not.toMatch(/selectedItem\.folderVideos\s*=/)
    expect(grvSource).not.toMatch(/selectedItem\.videoCount\s*=/)
    expect(grvSource).not.toMatch(/selectedItem.pagesCount/)
    expect(grvSource).not.toMatch(/imagePagesComposable\.(resetPagination|updateTotalPages|loadImageSettings)\(/)
  })

  it('14b: GRV 通过 previewLoader 注入并消费唯一请求边界', () => {
    expect(grvSource).toContain("import { useResourceViewers } from '../composables/useResourceViewers'")
    expect(grvSource).toContain('const previewLoader = useResourceViewers({')
    expect(grvSource).toContain('selectedItem: detailPanel.selectedItem,')
    expect(grvSource).toContain('isOpen: detailPanel.isOpen,')
    expect(grvSource).toContain('electronApi: window.electronAPI ?? undefined,')
    expect(grvSource).toContain('getFolderVideos: videoFolderComposable.getFolderVideos,')
    expect(grvSource).toContain('previewLoader.dispose()')
    expect(grvSource).toContain('previewLoading: previewLoader.isLoading,')
    expect(grvSource).toContain('previewError: previewLoader.error,')
  })

  it('14c: loader 唯一拥有 generation/identity/dispose/detailPages 提交与字段回写', () => {
    expect(loaderSource).toContain('++generation')
    expect(loaderSource).toContain('function isCurrentRequest')
    expect(loaderSource).toContain('identityKey')
    expect(loaderSource).toContain('disposed')
    expect(loaderSource).toContain('detailPages.value = files')
    expect(loaderSource).toContain('writePagesCount')
    expect(loaderSource).toContain('writeFolderVideos')
    expect(loaderSource).toContain('deps.getGameScreenshotFolderPath(')
    expect(loaderSource).toContain('await readImageResourceEntries(electronApi, resourcePath)')
  })

  it('14d: loader 不越界（不拥有 C8 详情状态/右栏/activity/推荐/媒体组/阅读器）', () => {
    expect(loaderSource).not.toMatch(/const selectedItem\s*=\s*(?:ref|shallowRef)/)
    expect(loaderSource).not.toMatch(/const isOpen\s*=\s*ref/)
    expect(loaderSource).not.toContain('setWorkspaceRightOpen')
    expect(loaderSource).not.toContain('closeDetail')
    expect(loaderSource).not.toMatch(/currentAlbum|currentPageIndex|ComicViewer|RecommendationSection|MediaGroup/i)
    expect(loaderSource).not.toContain(PATTERN_TS_IGNORE)
    expect(loaderSource).not.toContain(PATTERN_TS_NOCHECK)
    expect(loaderSource).not.toContain(PATTERN_AS_ANY)
    expect(loaderSource).not.toContain(PATTERN_AS_UNKNOWN_AS)
    expect(loaderSource).not.toContain(PATTERN_COLON_ANY)
    expect(loaderSource).not.toMatch(/unknown\s+as\s+/)
    expect(loaderSource).not.toContain('resolvedPath')
  })

  it('14e: GRV 仍保留 C8 controller 唯一所有权与 dispose 链', () => {
    expect(grvSource).toContain('const detailPanel = useDetailPanelState<unknown>()')
    expect(grvSource).toContain('detailPanel: detailPanel,')
    expect(grvSource).toContain('detailPanel.dispose()')
    expect(grvSource).toContain('collection.dispose()')
    expect(grvSource).not.toContain('setWorkspaceRightOpen(true)')
  })

  it('14f: 类型逃逸自扫描（生产 loader + 本测试文件）零命中', () => {
    expect(findTypeEscapes(loaderSource)).toEqual([])
    expect(findTypeEscapes(selfSource)).toEqual([])
  })

  it('14g: 类型逃逸自扫描正反例（人工违规命中、安全守卫不命中）', () => {
    // 违规样本全部运行时拼接，禁用短语不以字面量出现在本文件
    const violationUnknownAs = 'const v = obj ' + PATTERN_AS_UNKNOWN_AS + 'Record<string, unknown>'
    expect(findTypeEscapes(violationUnknownAs)).toEqual([PATTERN_AS_UNKNOWN_AS])
    const violationAsAny = 'const v = obj ' + PATTERN_AS_ANY
    expect(findTypeEscapes(violationAsAny)).toEqual([PATTERN_AS_ANY])
    const violationColonAny = 'function f(v' + PATTERN_COLON_ANY + '): void {}'
    expect(findTypeEscapes(violationColonAny)).toEqual([PATTERN_COLON_ANY])
    const violationIgnore = '// ' + PATTERN_TS_IGNORE
    expect(findTypeEscapes(violationIgnore)).toEqual([PATTERN_TS_IGNORE])
    const violationNocheck = '// ' + PATTERN_TS_NOCHECK
    expect(findTypeEscapes(violationNocheck)).toEqual([PATTERN_TS_NOCHECK])
    // 安全类型守卫代码（与生产/测试使用的收窄一致）不得误命中
    const safeCode = [
      'function isRecord(value: unknown): value is Record<string, unknown> {',
      '  return value !== null && typeof value === "object"',
      '}',
      'function fieldValue(item: unknown, key: string): unknown {',
      '  if (!isRecord(item)) return undefined',
      '  const raw = item[key]',
      '  if (raw !== null && typeof raw === "object" && "value" in raw) return raw["value"]',
      '  return raw',
      '}',
      'const id = fieldValue(item, "id")',
    ].join('\n')
    expect(findTypeEscapes(safeCode)).toEqual([])
  })
})
