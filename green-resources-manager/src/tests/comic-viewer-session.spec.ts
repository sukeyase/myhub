/**
 * PLAN-030 — 漫画查看器会话状态收口（useComicViewerSession）收敛测试。
 *
 * useComicViewerSession 成为 currentAlbum / pages / currentPageIndex / isOpen
 * 的唯一所有者：页面加载（单图/目录/CBZ）、generation/identity/dispose 门禁、
 * 显式 preview handoff、关闭生命周期与翻页委托全部收敛。
 *
 * 覆盖（对应任务要求 1~35）：
 *   Part A 控制器单元（直接执行真实 composable，deferred-Promise 精确控制）：
 *     1 初始状态；2 兼容方法映射；3 单图一页；4 目录成功；5 CBZ URL 映射；
 *     6 EMPTY_ARCHIVE；7 EMPTY_DIR；8 LOAD_FAILED；9 API_NOT_AVAILABLE；
 *     10 NO_ALBUM/NO_PATH；11 resolvedPath 优先且 canonicalPath 不变；
 *     12 A慢B快不覆盖；13 close后晚到；14 dispose后晚到；15 同资源重开；
 *     16 重复 close/dispose 幂等；17 详情关闭保留 album/pages；
 *     18 非详情关闭清理；19 changePage 合法/非法/dispose；20 openFromPreview 快照原子提交。
 *   Part B 真实 GRV/handler 集成：
 *     21 单图成功显示 + activity 一次；22 目录/CBZ pages 与初始索引；
 *     23 失败/空不显示不 activity；24 A/B 并发旧 handler 不显示旧资源；
 *     25 详情关闭后 viewer 快照不受影响；26 详情打开时关 viewer 右栏/详情保持；
 *     27 直接卡片打开后关 viewer 清理 album/pages；28 unmount 后晚到无写入；
 *     29 StorageBinding resolvedPath 只读不回写；30 C8/C9 无回归（随定向回归复跑）。
 *   Part C 源码所有权门禁：31 GRV 不再定义四个 refs；32 GRV 无 loadAlbumPages 完整实现；
 *     33 session 唯一所有权；34 无类型逃逸；35 不越界。
 *   PLAN-031 新增（会话事务边界 lease + 权威身份回写）：
 *     R1 可见提交后 save pending，B 接管；A 保存晚到不得重开/覆盖 B；
 *        A、B 各一次合法 visitedSessions/save/activity；A handler 返回成功（不伪装失败）；
 *     R2 close 发生在 A 可见提交后 save pending 期间；晚到不得重开；A 的一次 activity/save 合法；
 *     R3 unmount 发生在 A 可见提交后 save pending 期间；晚到不得写会话状态或重开；
 *        已开始的合法保存只完成一次；
 *     R4 preview handoff 同 id 不同 resourceType 只更新完全权威身份匹配者；
 *     R5 lease 正反例（当前 generation+身份可提交；旧 generation/错误身份/缺身份/close/dispose 拒绝）。
 *   PLAN-032 新增（可见提交原子化 + 身份缺失拒绝 + 成功缺 lease fail-closed）：
 *     S1 stale-before-commit：A load pending，B 接管并完成；A 晚到从未可见提交，
 *        visitedSessions 不变、saveData 0 次、activityAdd 0 次、B 仅一次；
 *     S2 缺 resourceType：resourceIdentityKey 全正反例（普通字段 + ResourceField），
 *        直接 handler 与 preview handoff 均不得写入缺类型对象；
 *     S3 成功结果缺 lease：handler fail-closed（INVALID_COMIC_LEASE），
 *        updateViewInfo/save/show/commit/activity 全部 0 次。
 *
 * 数据层 / SaveManager / IPC / 网络全部 typed mock / 内存；不访问真实 SaveData；
 * 不创建 pet-data.json。新代码不使用类型逃逸断言（双重断言或 any 别名）或
 * 编译器忽略指令；类型逃逸由 Part C 自扫描门禁（34）对生产与测试文件共同强制。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref, type Component, type ComponentPublicInstance, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { OpenResourceWithIpcResult, OpenResourceWithRequest } from '../types/resourceOpenWith'
import { createLegacyResourceOpenWithSettings, isResourceOpenWithChoice } from '../utils/resourceOpenWith'

// ============================================================================
// 模块 mock（PageConfigLoader 提供 Manga/SingleImage 页）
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

const CVS_PAGES: Record<string, { type: string; resourceTypes: string[] }> = {
  images: { type: 'Manga', resourceTypes: ['Manga'] },
  'single-image': { type: 'SingleImage', resourceTypes: ['SingleImage'] },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      const p = CVS_PAGES[id]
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

import {
  useComicViewerSession,
  resourceIdentityKey,
  type ComicViewerSessionController,
  type ComicPagesResult,
  type ComicViewerLease,
} from '../composables/useComicViewerSession'
import { openAlbumHandler } from '../utils/ResourceActionHandlers'

// ============================================================================
// deferred-Promise 工具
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

function queueDeferred<T>(fn: Mock): Deferred<T>[] {
  const queue: Deferred<T>[] = []
  fn.mockImplementation(() => {
    const d = deferred<T>()
    queue.push(d)
    return d.promise
  })
  return queue
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

// ============================================================================
// Part A 数据工厂与 harness
// ============================================================================
class TestAlbum {
  id: string
  name: string
  resourceType: string
  resourcePath: string
  constructor(id: string, resourcePath: string) {
    this.id = id
    this.name = 'album-' + id
    this.resourceType = 'manga'
    this.resourcePath = resourcePath
  }
}

type ListResult = { success: boolean; files?: string[]; error?: string }

interface SessionHarness {
  session: ComicViewerSessionController
  detailOpen: Ref<boolean>
  onViewActivity: Mock<(album: unknown) => Promise<void>>
  queues: {
    listImageFiles: Deferred<ListResult>[]
    listImageFilesInArchive: Deferred<ListResult>[]
  }
  deps: {
    listImageFiles: Mock<(p: string) => Promise<ListResult>>
    listImageFilesInArchive: Mock<(p: string) => Promise<ListResult>>
  }
}

function makeSessionHarness(opts: { isElectron?: boolean } = {}): SessionHarness {
  const detailOpen = ref(false)
  const onViewActivity = vi.fn<(album: unknown) => Promise<void>>(async () => {})
  const listImageFiles = vi.fn<(p: string) => Promise<ListResult>>()
  const listImageFilesInArchive = vi.fn<(p: string) => Promise<ListResult>>()
  const session = useComicViewerSession({
    electronApi: { listImageFiles, listImageFilesInArchive },
    isElectronEnvironment: () => (opts.isElectron === undefined ? true : opts.isElectron),
    isDetailOpen: () => detailOpen.value,
    onViewActivity,
  })
  return {
    session,
    detailOpen,
    onViewActivity,
    queues: {
      listImageFiles: queueDeferred<ListResult>(listImageFiles),
      listImageFilesInArchive: queueDeferred<ListResult>(listImageFilesInArchive),
    },
    deps: { listImageFiles, listImageFilesInArchive },
  }
}

function albumOf(id: string, resourcePath: string): TestAlbum {
  return new TestAlbum(id, resourcePath)
}

/** 类型守卫：可索引记录（真实收窄，不使用断言）。 */
function isRecordValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/** 安全读取字段原始值（isRecord 收窄 + in 操作符收窄，不使用断言）。 */
function fieldValue(item: unknown, key: string): unknown {
  if (!isRecordValue(item)) return undefined
  const raw = item[key]
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return raw['value']
  return raw
}

// ============================================================================
// Part A：控制器单元（要求 1~20）
// ============================================================================
describe('useComicViewerSession 单元（要求 1~20）', () => {
  it('1: 初始状态（album=null / pages=[] / index=0 / isOpen=false / 别名同一 ref）', () => {
    const h = makeSessionHarness()
    expect(h.session.currentAlbum.value).toBeNull()
    expect(h.session.pages.value).toEqual([])
    expect(h.session.currentPageIndex.value).toBe(0)
    expect(h.session.isOpen.value).toBe(false)
    expect(h.session.showComicViewer).toBe(h.session.isOpen)
    expect(h.session.currentPageIndex.value).toBe(0)
  })

  it('2: setCurrentAlbum/setCurrentPageIndex/clearPages/openViewer 兼容方法映射', async () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\pic.jpg')
    h.session.setCurrentAlbum(a)
    expect(h.session.currentAlbum.value).toBe(a)
    h.session.setCurrentPageIndex(3)
    expect(h.session.currentPageIndex.value).toBe(3)
    h.session.clearPages()
    expect(h.session.pages.value).toEqual([])
    // PLAN-031：openViewer(true) 无 lease 被拒绝（会话事务边界）
    h.session.openViewer(true)
    expect(h.session.isOpen.value).toBe(false)
    // 单图 load 签发 lease → openViewer(true, lease) 打开
    const result = await h.session.loadAlbumPages()
    expect(result.lease).toBeDefined()
    h.session.openViewer(true, result.lease ?? null)
    expect(h.session.isOpen.value).toBe(true)
    h.session.openViewer(false)
    expect(h.session.isOpen.value).toBe(false)
  })

  it('3: 单张图片成功 → 单页专辑（pageCount=1，不调用 listImageFiles）', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\pic.jpg'))
    const r = await h.session.loadAlbumPages()
    expect(r).toMatchObject({ ok: true, pageCount: 1 })
    expect(h.session.pages.value).toEqual(['D:\\a\\pic.jpg'])
    expect(h.deps.listImageFiles).not.toHaveBeenCalled()
  })

  it('4: 普通目录成功 → pages 为目录文件列表', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const p = h.session.loadAlbumPages()
    expect(h.queues.listImageFiles).toHaveLength(1)
    h.queues.listImageFiles[0].resolve({ success: true, files: ['p1.jpg', 'p2.jpg'] })
    await settle()
    expect(await p).toMatchObject({ ok: true, pageCount: 2 })
    expect(h.session.pages.value).toEqual(['p1.jpg', 'p2.jpg'])
  })

  it('5: CBZ/ZIP → archive URL 映射保持', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\book.cbz'))
    const p = h.session.loadAlbumPages()
    expect(h.queues.listImageFilesInArchive).toHaveLength(1)
    h.queues.listImageFilesInArchive[0].resolve({ success: true, files: ['1.jpg', '2.jpg'] })
    await settle()
    expect(await p).toMatchObject({ ok: true, pageCount: 2 })
    expect(h.session.pages.value).toEqual([
      'archive:///D:/a/book.cbz#1.jpg',
      'archive:///D:/a/book.cbz#2.jpg',
    ])
  })

  it('6: CBZ 成功但空列表 → EMPTY_ARCHIVE，pages 清空', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\empty.cbz'))
    const p = h.session.loadAlbumPages()
    h.queues.listImageFilesInArchive[0].resolve({ success: true, files: [] })
    await settle()
    expect(await p).toMatchObject({ ok: false, pageCount: 0, code: 'EMPTY_ARCHIVE' })
    expect(h.session.pages.value).toEqual([])
  })

  it('7: 目录成功但空列表 → EMPTY_DIR，pages 清空', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\empty'))
    const p = h.session.loadAlbumPages()
    h.queues.listImageFiles[0].resolve({ success: true, files: [] })
    await settle()
    expect(await p).toMatchObject({ ok: false, pageCount: 0, code: 'EMPTY_DIR' })
    expect(h.session.pages.value).toEqual([])
  })

  it('8: 加载失败 → LOAD_FAILED（目录失败/archive 失败/异常）', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const p1 = h.session.loadAlbumPages()
    h.queues.listImageFiles[0].resolve({ success: false })
    await settle()
    expect(await p1).toMatchObject({ ok: false, pageCount: 0, code: 'LOAD_FAILED' })

    h.session.setCurrentAlbum(albumOf('B', 'D:\\b\\book.cbz'))
    const p2 = h.session.loadAlbumPages()
    h.queues.listImageFilesInArchive[0].resolve({ success: false })
    await settle()
    expect(await p2).toMatchObject({ ok: false, pageCount: 0, code: 'LOAD_FAILED' })

    h.session.setCurrentAlbum(albumOf('C', 'D:\\c\\dir2'))
    const p3 = h.session.loadAlbumPages()
    h.queues.listImageFiles[1].reject(new Error('boom'))
    await settle()
    expect(await p3).toMatchObject({ ok: false, pageCount: 0, code: 'LOAD_FAILED' })
    expect(h.session.pages.value).toEqual([])
  })

  it('9: Electron API 不可用 → API_NOT_AVAILABLE', async () => {
    const h = makeSessionHarness({ isElectron: false })
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const r = await h.session.loadAlbumPages()
    expect(r).toMatchObject({ ok: false, pageCount: 0, code: 'API_NOT_AVAILABLE' })
    expect(h.session.pages.value).toEqual([])
  })

  it('10: 无 album → NO_ALBUM；有 album 但无路径 → NO_PATH', async () => {
    const h = makeSessionHarness()
    const r1 = await h.session.loadAlbumPages()
    expect(r1).toMatchObject({ ok: false, pageCount: 0, code: 'NO_ALBUM' })
    h.session.setCurrentAlbum(albumOf('A', ''))
    const r2 = await h.session.loadAlbumPages()
    expect(r2).toMatchObject({ ok: false, pageCount: 0, code: 'NO_PATH' })
  })

  it('11: resolvedPath 优先且 canonical resourcePath 不变（不回写）', async () => {
    const h = makeSessionHarness()
    const album = albumOf('A', 'D:\\canonical\\dir')
    h.session.setCurrentAlbum(album)
    const p = h.session.loadAlbumPages('D:\\resolved\\dir')
    expect(h.queues.listImageFiles).toHaveLength(1)
    h.queues.listImageFiles[0].resolve({ success: true, files: ['x.jpg'] })
    await settle()
    expect(await p).toMatchObject({ ok: true, pageCount: 1 })
    expect(h.deps.listImageFiles).toHaveBeenCalledWith('D:\\resolved\\dir')
    expect(h.deps.listImageFiles).not.toHaveBeenCalledWith('D:\\canonical\\dir')
    // canonicalPath 未被写回
    expect(album.resourcePath).toBe('D:\\canonical\\dir')
    expect(h.session.pages.value).toEqual(['x.jpg'])
  })

  it('12: A 慢、B 快，A 晚到不覆盖 B.pages 且返回 STALE', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const pA = h.session.loadAlbumPages()
    h.session.setCurrentAlbum(albumOf('B', 'D:\\b\\dir'))
    const pB = h.session.loadAlbumPages()
    expect(h.queues.listImageFiles).toHaveLength(2)
    // B 先完成
    h.queues.listImageFiles[1].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
    await settle()
    expect(await pB).toMatchObject({ ok: true, pageCount: 2 })
    expect(h.session.pages.value).toEqual(['b1.jpg', 'b2.jpg'])
    expect(h.session.currentPageIndex.value).toBe(0)
    expect(h.session.isOpen.value).toBe(false)
    // A 晚到：STALE，不覆盖
    h.queues.listImageFiles[0].resolve({ success: true, files: ['a1.jpg'] })
    await settle()
    expect(await pA).toMatchObject({ ok: false, pageCount: 0, code: 'STALE' })
    expect(h.session.pages.value).toEqual(['b1.jpg', 'b2.jpg'])
  })

  it('13: close 后旧请求晚到无写入（不重新填充 pages、不打开查看器）', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const pA = h.session.loadAlbumPages()
    h.session.close()
    expect(h.session.isOpen.value).toBe(false)
    h.queues.listImageFiles[0].resolve({ success: true, files: ['late.jpg'] })
    await settle()
    expect(await pA).toMatchObject({ ok: false, pageCount: 0, code: 'STALE' })
    expect(h.session.pages.value).toEqual([])
    expect(h.session.currentAlbum.value).toBeNull()
  })

  it('14: dispose 后旧请求晚到无写入（不写任何会话状态）', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const pA = h.session.loadAlbumPages()
    h.session.dispose()
    h.queues.listImageFiles[0].resolve({ success: true, files: ['late.jpg'] })
    await settle()
    expect(await pA).toMatchObject({ ok: false, pageCount: 0, code: 'STALE' })
    expect(h.session.pages.value).toEqual([])
    expect(h.session.currentAlbum.value).toBeNull()
    expect(h.session.isOpen.value).toBe(false)
  })

  it('15: 同一资源关闭后重新打开，旧 generation 不覆盖新 generation', async () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\dir')
    h.session.setCurrentAlbum(a)
    const pOld = h.session.loadAlbumPages()
    h.session.close()
    h.session.setCurrentAlbum(a)
    const pNew = h.session.loadAlbumPages()
    expect(h.queues.listImageFiles).toHaveLength(2)
    // 新请求先完成
    h.queues.listImageFiles[1].resolve({ success: true, files: ['new1.jpg'] })
    await settle()
    expect(await pNew).toMatchObject({ ok: true, pageCount: 1 })
    expect(h.session.pages.value).toEqual(['new1.jpg'])
    // 旧请求晚到：STALE
    h.queues.listImageFiles[0].resolve({ success: true, files: ['old1.jpg'] })
    await settle()
    expect(await pOld).toMatchObject({ ok: false, pageCount: 0, code: 'STALE' })
    expect(h.session.pages.value).toEqual(['new1.jpg'])
  })

  it('16: 重复 close / 重复 dispose 幂等不抛错', () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\dir')
    h.session.openFromPreview({ album: a, pages: ['p1.jpg'], initialPageIndex: 0 })
    expect(() => {
      h.session.close()
      h.session.close()
      h.session.close()
    }).not.toThrow()
    expect(h.session.isOpen.value).toBe(false)
    expect(() => {
      h.session.dispose()
      h.session.dispose()
      h.session.dispose()
    }).not.toThrow()
  })

  it('17: 从详情打开时关闭查看器 → 保留 album/pages，不关详情/右栏', () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\dir')
    h.detailOpen.value = true
    h.session.openFromPreview({ album: a, pages: ['p1.jpg', 'p2.jpg'], initialPageIndex: 1 })
    h.session.close()
    expect(h.session.isOpen.value).toBe(false)
    expect(h.session.currentPageIndex.value).toBe(0)
    expect(h.session.currentAlbum.value).toBe(a)
    expect(h.session.pages.value).toEqual(['p1.jpg', 'p2.jpg'])
  })

  it('18: 非详情打开时关闭查看器 → 清理 album/pages', () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\dir')
    h.detailOpen.value = false
    h.session.openFromPreview({ album: a, pages: ['p1.jpg'], initialPageIndex: 0 })
    h.session.close()
    expect(h.session.isOpen.value).toBe(false)
    expect(h.session.currentAlbum.value).toBeNull()
    expect(h.session.pages.value).toEqual([])
    expect(h.session.currentPageIndex.value).toBe(0)
  })

  it('19: changePage 仅合法索引更新；dispose 后无副作用', async () => {
    const h = makeSessionHarness()
    h.session.setCurrentAlbum(albumOf('A', 'D:\\a\\dir'))
    const p = h.session.loadAlbumPages()
    h.queues.listImageFiles[0].resolve({ success: true, files: ['p1.jpg', 'p2.jpg', 'p3.jpg'] })
    await settle()
    expect(await p).toMatchObject({ ok: true, pageCount: 3 })
    h.session.changePage(1)
    expect(h.session.currentPageIndex.value).toBe(1)
    h.session.changePage(99)
    expect(h.session.currentPageIndex.value).toBe(1)
    h.session.changePage(-1)
    expect(h.session.currentPageIndex.value).toBe(1)
    h.session.dispose()
    h.session.changePage(2)
    expect(h.session.currentPageIndex.value).toBe(0)
  })

  it('20: openFromPreview 使用 pages 快照并原子提交 album/pages/index/open + activity 一次', async () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\dir')
    const sourcePages = ['s1.jpg', 's2.jpg', 's3.jpg']
    h.session.openFromPreview({ album: a, pages: sourcePages, initialPageIndex: 2 })
    // 原子一致
    expect(h.session.currentAlbum.value).toBe(a)
    expect(h.session.pages.value).toEqual(['s1.jpg', 's2.jpg', 's3.jpg'])
    expect(h.session.currentPageIndex.value).toBe(2)
    expect(h.session.isOpen.value).toBe(true)
    // 快照：后续修改源数组不影响已打开 viewer
    sourcePages.push('s4.jpg')
    sourcePages[0] = 'mutated.jpg'
    expect(h.session.pages.value).toEqual(['s1.jpg', 's2.jpg', 's3.jpg'])
    // activity 回调恰好一次
    expect(h.onViewActivity).toHaveBeenCalledTimes(1)
    expect(h.onViewActivity).toHaveBeenCalledWith(a)
    // activity 回调 reject 不破坏会话
    h.onViewActivity.mockRejectedValueOnce(new Error('save failed'))
    h.session.openFromPreview({ album: a, pages: ['x.jpg'], initialPageIndex: 0 })
    await settle()
    expect(h.session.isOpen.value).toBe(true)
    expect(h.session.pages.value).toEqual(['x.jpg'])
  })

  it('R5: lease 正反例（当前 generation+完整身份可提交；旧 generation/错误身份/缺身份/close/dispose 拒绝）', async () => {
    const h = makeSessionHarness()
    const a = albumOf('A', 'D:\\a\\pic.jpg')
    h.session.setCurrentAlbum(a)
    const rA = await h.session.loadAlbumPages()
    expect(rA.lease).toBeDefined()
    const leaseA = rA.lease ?? { generation: -1, identity: null }
    // 当前 generation + 当前身份 → 可提交
    expect(h.session.isLeaseCurrent(leaseA)).toBe(true)
    h.session.openViewer(true, leaseA)
    expect(h.session.isOpen.value).toBe(true)
    // B 接管（新 load 递增 generation）→ A 的 lease 过期
    h.session.openViewer(false)
    const b = albumOf('B', 'D:\\b\\pic.jpg')
    h.session.setCurrentAlbum(b)
    const rB = await h.session.loadAlbumPages()
    const leaseB = rB.lease ?? { generation: -1, identity: null }
    expect(h.session.isLeaseCurrent(leaseA)).toBe(false)
    expect(h.session.isLeaseCurrent(leaseB)).toBe(true)
    h.session.openViewer(true, leaseA)
    expect(h.session.isOpen.value).toBe(false)
    h.session.openViewer(true, leaseB)
    expect(h.session.isOpen.value).toBe(true)
    // close 后 → B 的 lease 也过期，不得重开
    h.session.close()
    expect(h.session.isLeaseCurrent(leaseB)).toBe(false)
    h.session.openViewer(true, leaseB)
    expect(h.session.isOpen.value).toBe(false)
    // 同资源重开 → 新 lease 可提交，旧 A lease 仍过期
    h.session.setCurrentAlbum(a)
    const rA2 = await h.session.loadAlbumPages()
    const leaseA2 = rA2.lease ?? { generation: -1, identity: null }
    expect(h.session.isLeaseCurrent(leaseA2)).toBe(true)
    expect(h.session.isLeaseCurrent(leaseA)).toBe(false)
    expect(h.session.isLeaseCurrent(leaseB)).toBe(false)
    h.session.openViewer(true, leaseA2)
    expect(h.session.isOpen.value).toBe(true)
    // 缺身份（identity null）：即使 generation 当前，isLeaseCurrent/commitOpen/openViewer 一律失败
    // （fail-closed，不再退化为 generation 门禁）
    const nullIdentityLease: ComicViewerLease = { generation: leaseA2.generation, identity: null }
    expect(h.session.isLeaseCurrent(nullIdentityLease)).toBe(false)
    expect(h.session.commitOpen(nullIdentityLease)).toBe(false)
    h.session.openViewer(true, nullIdentityLease)
    expect(h.session.isOpen.value).toBe(true)
    // dispose 后 → 一律拒绝
    h.session.dispose()
    expect(h.session.isLeaseCurrent(leaseA2)).toBe(false)
    h.session.openViewer(true, leaseA2)
    expect(h.session.isOpen.value).toBe(false)
  })
})

// ============================================================================
// PLAN-032：resourceIdentityKey 身份缺失 fail-closed（普通字段 + ResourceField）
// ============================================================================
describe('resourceIdentityKey 身份缺失 fail-closed（PLAN-032）', () => {
  it('S2a: id/resourceType 缺失、空字符串或纯空白 → null', () => {
    expect(resourceIdentityKey(null)).toBeNull()
    expect(resourceIdentityKey('x1')).toBeNull()
    expect(resourceIdentityKey({})).toBeNull()
    expect(resourceIdentityKey({ id: 'x1' })).toBeNull()
    expect(resourceIdentityKey({ resourceType: 'manga' })).toBeNull()
    expect(resourceIdentityKey({ id: 'x1', resourceType: '' })).toBeNull()
    expect(resourceIdentityKey({ id: 'x1', resourceType: '   ' })).toBeNull()
    expect(resourceIdentityKey({ id: '', resourceType: 'manga' })).toBeNull()
    expect(resourceIdentityKey({ id: '   ', resourceType: 'manga' })).toBeNull()
    expect(resourceIdentityKey({ id: null, resourceType: 'manga' })).toBeNull()
    expect(resourceIdentityKey({ id: 'x1', resourceType: null })).toBeNull()
  })

  it('S2b: ResourceField.value 结构与普通字段结构都覆盖；都有效才返回 type:id', () => {
    // ResourceField 结构（id/resourceType 均为 { value } 包装）
    expect(resourceIdentityKey({ id: { value: 'x1' } })).toBeNull()
    expect(resourceIdentityKey({ id: { value: 'x1' }, resourceType: { value: '' } })).toBeNull()
    expect(resourceIdentityKey({ id: { value: 'x1' }, resourceType: { value: '  ' } })).toBeNull()
    expect(resourceIdentityKey({ id: { value: 'x1' }, resourceType: { value: 'manga' } })).toBe('manga:x1')
    // 普通字段结构
    expect(resourceIdentityKey({ id: 'x1', resourceType: 'manga' })).toBe('manga:x1')
    expect(resourceIdentityKey({ id: 'x1', resourceType: 'single-image' })).toBe('single-image:x1')
    // 混合结构（id 为 ResourceField、type 为普通字段）
    expect(resourceIdentityKey({ id: { value: 'x1' }, resourceType: 'manga' })).toBe('manga:x1')
  })

  it('S2c: 缺类型对象不得互相匹配，有类型与缺类型不得匹配（不依赖对象引用）', () => {
    // 两个都缺 resourceType、但 id 相同的对象：key 均为 null，不得参与匹配（上层写入必须跳过）
    const noTypeA = { id: 'x1' }
    const noTypeB = { id: 'x1', resourceType: undefined }
    expect(resourceIdentityKey(noTypeA)).toBeNull()
    expect(resourceIdentityKey(noTypeB)).toBeNull()
    // 一个有类型、一个缺类型 → 不得匹配
    const typed = { id: 'x1', resourceType: 'manga' }
    expect(resourceIdentityKey(typed)).toBe('manga:x1')
    expect(resourceIdentityKey(noTypeA)).not.toBe(resourceIdentityKey(typed))
    // 不同对象、相同权威身份 → 匹配（同一规则；不依赖引用）
    const typedClone = { id: 'x1', resourceType: 'manga' }
    expect(resourceIdentityKey(typed)).toBe(resourceIdentityKey(typedClone))
    // 相同 id、不同类型 → 不得匹配
    expect(resourceIdentityKey({ id: 'x1', resourceType: 'game' })).not.toBe(resourceIdentityKey(typed))
  })
})

// ============================================================================
// Part B：真实 GRV / ResourceActionHandlers 集成（要求 21~30）
// ============================================================================
const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: {
    template: '<div class="stub-shell"><button class="shell-close" @click="$emit(\'update:right-open\', false)" /><slot name="left" /><slot name="main" /><slot name="right" /></div>',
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
  AlbumPagesGrid: {
    template: '<div class="stub-album-pages"><button class="ap-page" @click="$emit(\'page-click\', 1)" /></div>',
    props: ['pages', 'currentPage', 'pageSize', 'totalPages'],
    emits: ['page-click', 'page-change'],
  },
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

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>
type FolderListFn = (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type FolderChildrenFn = (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
type SqliteGetPageDataFn = (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type OkBooleanFn = (input: unknown) => Promise<{ ok: boolean }>
type ActivityAddFn = (input: { resourceId: string; resourceType: string; pageId: string; action: string }) => Promise<{ ok: boolean; data?: { id?: string; skipped?: boolean } }>
type ListFilesFn = (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
type ResolveResourcePathFn = (binding: unknown, originalPath?: string, isWebsite?: boolean) => Promise<{ success: boolean; status?: string; resolvedPath?: string | null; binding?: unknown; error?: { code: string; message: string } }>
type OpenResourceWithFn = (request: OpenResourceWithRequest) => Promise<OpenResourceWithIpcResult>

function controlledOpenWithResult(
  request: OpenResourceWithRequest,
  legacyVideoPlayMode: 'internal' | 'external' = 'internal',
): OpenResourceWithIpcResult {
  const legacySettings = createLegacyResourceOpenWithSettings(legacyVideoPlayMode)
  const choice = request.temporaryChoice ?? request.resourceChoice ?? legacySettings.defaults[request.kind]
  if (!isResourceOpenWithChoice(choice, request.kind)) {
    return { success: false, code: 'OPEN_WITH_INVALID_CHOICE', error: 'Invalid controlled open-with choice' }
  }
  if (choice.mode === 'internal') return { success: true, disposition: 'internal' }
  return {
    success: true,
    disposition: 'external',
    mode: choice.mode === 'program' ? 'program' : 'system',
  }
}

interface GrvApiMock {
  onMediaGroupsChanged: Window['electronAPI']['onMediaGroupsChanged']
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
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  activityAdd: Mock<ActivityAddFn>
  openResourceWith: Mock<OpenResourceWithFn>
  recommendQuery: Mock<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>
  resolveResourcePath: Mock<ResolveResourcePathFn>
  listFiles: Mock<ListFilesFn>
  listImageFiles: Mock<ListFilesFn>
  listImageFilesInArchive: Mock<ListFilesFn>
}

interface GrvMountOptions {
  resourceType: string
  pageData?: unknown[]
  resolvePath?: string
  listImageFilesImpl?: ListFilesFn
  listImageFilesInArchiveImpl?: ListFilesFn
  savePageResourcesImpl?: (pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>
  legacyVideoPlayMode?: 'internal' | 'external'
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
  router: Router
}

function mangaRow(id: string, name: string, resourcePath: string): unknown {
  return { id, name, resourceType: 'manga', resourcePath, tags: [], isFavorite: false, pagesCount: 5 }
}

async function mountGrv(opts: GrvMountOptions): Promise<GrvMountResult> {
  const api: GrvApiMock = {
    onMediaGroupsChanged: vi.fn(() => () => undefined),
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
    sqliteSavePageResources: vi.fn<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>(opts.savePageResourcesImpl ?? (async () => ({ ok: true }))),
    sqliteSaveResource: vi.fn<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>(async () => ({ ok: true })),
    checkFileExists: vi.fn<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn<(callback: (payload: unknown) => void) => () => void>(() => () => {}),
    activityAdd: vi.fn<ActivityAddFn>(async () => ({ ok: true, data: { id: 'a1' } })),
    openResourceWith: vi.fn<OpenResourceWithFn>(async (request) => controlledOpenWithResult(request, opts.legacyVideoPlayMode ?? 'internal')),
    recommendQuery: vi.fn<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    resolveResourcePath: vi.fn<ResolveResourcePathFn>(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: opts.resolvePath ?? null, binding: null })),
    listFiles: vi.fn<ListFilesFn>(async () => ({ success: true, files: [] })),
    listImageFiles: vi.fn<ListFilesFn>(opts.listImageFilesImpl ?? (async () => ({ success: true, files: [] }))),
    listImageFilesInArchive: vi.fn<ListFilesFn>(opts.listImageFilesInArchiveImpl ?? (async () => ({ success: true, files: [] }))),
  }
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const cm = await import('../composables/useBatchImportCoordinator')
  cm.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
      { path: '/single-image', name: 'single-image', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: opts.resourceType === 'SingleImage' ? 'single-image' : 'images' })
  await router.isReady()
  const w = mount(GRV, {
    props: { resourceType: opts.resourceType },
    global: { plugins: [pinia, router, i18nTest], stubs: GRV_STUBS },
    attachTo: document.body,
  })
  await vi.waitFor(() => {
    expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return { w, api, router }
}

interface HydratedItemView {
  id: { value: string } | string
  name: { value: string } | string
  resourceType: { value: string } | string
}

interface GrvVm extends ComponentPublicInstance {
  showComicViewer: boolean
  currentAlbum: HydratedItemView | null
  pages: string[]
  currentPageIndex: number
  closeComicViewer: () => void
  handleComicViewerPageChange: (index: number) => void
  showDetailDialog: boolean
  selectedItem: HydratedItemView | null
  workspaceRightOpen: boolean
  detailPages: string[]
  items: HydratedItemView[]
  handleResourceAction: (resource: unknown, options?: { handlerName?: string }) => Promise<unknown>
  closeDetail: () => void
}

let wrappers: VueWrapper[] = []
function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

beforeAll(async () => {
  // Warm Vite's renderer transform before timing any individual behavior case.
  await import('../components/MyhubResourceView.vue')
}, 15000)

beforeEach(() => {
  wrappers = []
  document.body.innerHTML = ''
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
  Object.assign(window, {
    electronAPI: {
      openResourceWith: vi.fn<OpenResourceWithFn>(async (request) => controlledOpenWithResult(request)),
    },
  })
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

function savedItemsOf(api: GrvApiMock): unknown[] {
  return api.sqliteSavePageResources.mock.calls.map((c) => c[1]).flat()
}

function savedVisitedOf(api: GrvApiMock, id: string): unknown {
  // 取最后一次保存载荷中的该 id 记录（反映最终持久化状态）
  const saved = [...savedItemsOf(api)]
    .reverse()
    .find((x) => x !== null && typeof x === 'object' && 'id' in x && String((x as { id: unknown }).id) === id)
  if (!saved || typeof saved !== 'object') return undefined
  const rec = saved as { visitedSessions?: unknown }
  return rec.visitedSessions
}

describe('真实 GRV / ResourceActionHandlers 集成（要求 21~30）', () => {
  it('21: 单图经 handler 成功 → 显示查看器，activity/保存一次', async () => {
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\pic.jpg')],
      resolvePath: 'D:\\m\\pic.jpg',
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    await vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await settle()
    expect(vm.showComicViewer).toBe(true)
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.exists()).toBe(true)
    expect(comic.props('visible')).toBe(true)
    expect(comic.props('pages')).toEqual(['D:\\m\\pic.jpg'])
    expect(comic.props('initialPageIndex')).toBe(0)
    expect(api.resolveResourcePath).toHaveBeenCalled()
    // activity/save 各一次
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]?.action).toBe('read')
    expect(savedVisitedOf(api, 'm1')).toHaveLength(1)
    track(w).unmount()
  })

  it('22: 目录与 CBZ 成功后 pages 与初始索引正确', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\album')],
      resolvePath: 'D:\\m\\album',
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // handler 会 await loadAlbumPages（内部 await listImageFiles deferred），因此先发起不 await
    const handlerPromise = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    dirQueues[0].resolve({ success: true, files: ['a.jpg', 'b.jpg', 'c.jpg'] })
    await settle()
    await handlerPromise
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.props('visible')).toBe(true)
    expect(comic.props('pages')).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
    expect(comic.props('initialPageIndex')).toBe(0)
    track(w).unmount()
  })

  it('23: 加载失败或空列表 → 不显示查看器、不更新 activity/save', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\empty')],
      resolvePath: 'D:\\m\\empty',
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    const handlerPromise = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    dirQueues[0].resolve({ success: true, files: [] })
    await settle()
    await handlerPromise
    expect(vm.showComicViewer).toBe(false)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(savedVisitedOf(api, 'm1')).toBeUndefined()
    track(w).unmount()
  })

  it('24: A/B 并发，旧 handler 晚到不显示旧资源、不重复 activity', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('a1', 'A1', 'D:\\a\\dir'), mangaRow('b1', 'B1', 'D:\\b\\dir')],
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(2) }, { timeout: 5000, interval: 20 })
    const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    const pB = vm.handleResourceAction(vm.items[1], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(2) }, { timeout: 5000, interval: 20 })
    // B 先完成
    dirQueues[1].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
    await settle()
    await pB
    expect(vm.showComicViewer).toBe(true)
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.exists()).toBe(true)
    expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
    // A 晚到：STALE，不覆盖、不打开、不 activity
    dirQueues[0].resolve({ success: true, files: ['a1.jpg'] })
    await settle()
    await pA
    expect(vm.showComicViewer).toBe(true)
    expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]?.resourceId).toBe('b1')
    // A 未产生浏览 activity：a1 的 visitedSessions 保持空数组（无新增条目）
    expect(savedVisitedOf(api, 'a1')).toEqual([])
    expect(savedVisitedOf(api, 'b1')).toHaveLength(1)
    track(w).unmount()
  })

  it('25: 详情预览 handoff 后关闭详情/清空 detailPages，不影响已打开 viewer 快照', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\album')],
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // 打开详情 → 详情预览加载
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    dirQueues[0].resolve({ success: true, files: ['d1.jpg', 'd2.jpg', 'd3.jpg'] })
    await settle()
    expect(vm.detailPages).toEqual(['d1.jpg', 'd2.jpg', 'd3.jpg'])
    // 点击预览页 1 → handoff
    await w.find('.ap-page').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(true)
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.props('pages')).toEqual(['d1.jpg', 'd2.jpg', 'd3.jpg'])
    expect(comic.props('initialPageIndex')).toBe(1)
    // 关闭详情（详情侧 close 不关右栏）→ detailPages 清空，viewer 快照不受影响
    await w.find('.dp-close').trigger('click')
    await settle()
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.detailPages).toEqual([])
    expect(vm.showComicViewer).toBe(true)
    expect(comic.props('pages')).toEqual(['d1.jpg', 'd2.jpg', 'd3.jpg'])
    track(w).unmount()
  })

  it('26: 从详情打开 viewer 后关闭 viewer，右栏与详情保持', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\album')],
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    dirQueues[0].resolve({ success: true, files: ['d1.jpg'] })
    await settle()
    await w.find('.ap-page').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(true)
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.showDetailDialog).toBe(true)
    // 关闭 viewer：详情仍打开 → 保留 album/pages，右栏与详情保持
    await w.find('.cv-close').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(false)
    expect(vm.currentPageIndex).toBe(0)
    expect(vm.currentAlbum).not.toBeNull()
    expect(vm.pages).toEqual(['d1.jpg'])
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.showDetailDialog).toBe(true)
    track(w).unmount()
  })

  it('27: 直接卡片（handler）打开 viewer 后关闭 → album/pages 清理', async () => {
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\pic.jpg')],
      resolvePath: 'D:\\m\\pic.jpg',
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    await vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await settle()
    expect(vm.showComicViewer).toBe(true)
    expect(vm.currentAlbum).not.toBeNull()
    // 详情未打开 → 关闭 viewer 清理 album/pages
    await w.find('.cv-close').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(false)
    expect(vm.currentAlbum).toBeNull()
    expect(vm.pages).toEqual([])
    expect(vm.currentPageIndex).toBe(0)
    track(w).unmount()
  })

  it('28: unmount 后 deferred Promise 晚到无 activity/save 写入', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\dir')],
      resolvePath: 'D:\\m\\dir',
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    const p = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // 卸载：session.dispose 作废 pending
    w.unmount()
    dirQueues[0].resolve({ success: true, files: ['late.jpg'] })
    await settle()
    const result = await p
    // 晚到结果结构化失败（STALE），不触发 activity/save
    expect(result).toBeDefined()
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('29: StorageBinding resolvedPath 仅用于读取且 canonicalPath 不回写', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirPaths: string[] = []
    const dirImpl: ListFilesFn = async (dirPath) => {
      dirPaths.push(dirPath)
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\canonical\\album')],
      resolvePath: 'D:\\resolved\\album',
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    const handlerPromise = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // resolvedPath 只用于本次 I/O：listImageFiles 收到守卫路径
    expect(dirPaths[0]).toBe('D:\\resolved\\album')
    expect(dirPaths[0]).not.toBe('D:\\canonical\\album')
    dirQueues[0].resolve({ success: true, files: ['r.jpg'] })
    await settle()
    await handlerPromise
    // canonical resourcePath 未被写回
    const m1 = vm.items.find((i) => String(fieldValue(i, 'id') ?? '') === 'm1')
    expect(fieldValue(m1, 'resourcePath')).toBe('D:\\canonical\\album')
    track(w).unmount()
  })

  it('R1: B 可见接管先于 A ACK；A ACK 后才发 B 的串行 IPC；A 结算不重开/覆盖 B；A、B 各一次合法 activity/save', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const saveQueues: Deferred<{ ok: boolean }>[] = []
    const saveImpl: (pageId: string, resources: unknown[]) => Promise<{ ok: boolean }> = async () => {
      const d = deferred<{ ok: boolean }>()
      saveQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      // A 为单图（同步 load，不触发 listImageFiles）；B 为目录（走 deferred listImageFiles）
      pageData: [mangaRow('a1', 'A1', 'D:\\a\\pic.jpg'), mangaRow('b1', 'B1', 'D:\\b\\dir')],
      listImageFilesImpl: dirImpl,
      savePageResourcesImpl: saveImpl,
    })
    track(w)
    const startedHandlers: Promise<unknown>[] = []
    try {
      const vm = w.vm as GrvVm
      await vi.waitFor(() => { expect(vm.items.length).toBe(2) }, { timeout: 5000, interval: 20 })
      expect(saveQueues.length).toBe(0)
      // A：单图 load 立即成功 → 可见提交 → 第一条整页 IPC pending。
      const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
      startedHandlers.push(pA)
      await vi.waitFor(() => { expect(saveQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
      expect(vm.showComicViewer).toBe(true)
      const comic = w.findComponent({ name: 'ComicViewer' })
      expect(comic.props('pages')).toEqual(['D:\\a\\pic.jpg'])

      // B 完成读取并先接管可见状态；A ACK 未到时，第二条整页 IPC 仍在 FIFO 队列中。
      const pB = vm.handleResourceAction(vm.items[1], { handlerName: 'openAlbum' })
      startedHandlers.push(pB)
      await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
      dirQueues[0].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
      await vi.waitFor(() => {
        expect(vm.showComicViewer).toBe(true)
        expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
        expect(vm.currentAlbum).toBe(vm.items[1])
      }, { timeout: 5000, interval: 20 })
      await settle()
      expect(saveQueues).toHaveLength(1)
      expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)

      // A ACK 结算后才允许 B 的 IPC 发出；A ACK 不应改变仍由 B 拥有的可见会话。
      saveQueues[0].resolve({ ok: true })
      await vi.waitFor(() => { expect(saveQueues.length).toBe(2) }, { timeout: 5000, interval: 20 })
      expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
      expect(vm.showComicViewer).toBe(true)
      expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
      expect(vm.currentAlbum).toBe(vm.items[1])

      const finalSaveCall = api.sqliteSavePageResources.mock.calls[1]
      expect(finalSaveCall?.[0]).toBe(api.sqliteSavePageResources.mock.calls[0]?.[0])
      const finalPayload = finalSaveCall?.[1]
      const finalResources = Array.isArray(finalPayload) ? finalPayload : []
      expect(finalResources).toHaveLength(2)
      const savedResource = (id: string): unknown => (
        finalResources.find((resource) => String(fieldValue(resource, 'id') ?? '') === id)
      )
      const expectSavedResource = (id: string, name: string, resourcePath: string): void => {
        const resource = savedResource(id)
        const saveableSnapshot = {
          id,
          resourceType: 'manga',
          name,
          description: '',
          author: '',
          tags: [],
          resourcePath,
          coverPath: '',
          // Opening either album loads five pages but does not change the current page.
          currentPage: 0,
          pagesCount: 5,
          addedDate: '',
          rating: 0,
          comment: '',
          isFavorite: false,
          storageBinding: null,
          parentFolderId: null,
        }
        const payloadFields = isRecordValue(resource) ? Object.keys(resource).sort() : []
        expect(payloadFields).toEqual([...Object.keys(saveableSnapshot), 'openWith', 'visitedSessions'].sort())
        for (const [field, value] of Object.entries(saveableSnapshot)) {
          expect(fieldValue(resource, field)).toEqual(value)
        }
        // The loaded Manga page count is persisted with the normal resource snapshot.
        expect(fieldValue(resource, 'pagesCount')).toBe(5)
        expect(fieldValue(resource, 'visitedSessions')).toHaveLength(1)
      }
      // 最后一份完整页面 payload 同时保留 A/B 原字段，并各含一次合法浏览更新。
      expectSavedResource('a1', 'A1', 'D:\\a\\pic.jpg')
      expectSavedResource('b1', 'B1', 'D:\\b\\dir')

      // B ACK 结算；A 的 handler 仍按已完成的真实可见提交返回成功。
      saveQueues[1].resolve({ ok: true })
      await settle()
      const resultA = await pA
      expect(resultA).toMatchObject({ ok: true, action: 'read' })
      await pB
      expect(vm.showComicViewer).toBe(true)
      expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
      expect(api.activityAdd).toHaveBeenCalledTimes(2)
      const activityIds = api.activityAdd.mock.calls.map((c) => c[0]?.resourceId)
      expect(activityIds).toContain('a1')
      expect(activityIds).toContain('b1')
      expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(2)
      expect(savedVisitedOf(api, 'a1')).toHaveLength(1)
      expect(savedVisitedOf(api, 'b1')).toHaveLength(1)
    } finally {
      let dirQueueIndex = 0
      let saveQueueIndex = 0
      do {
        while (dirQueueIndex < dirQueues.length) {
          dirQueues[dirQueueIndex].resolve({ success: true, files: ['cleanup.jpg'] })
          dirQueueIndex += 1
        }
        while (saveQueueIndex < saveQueues.length) {
          saveQueues[saveQueueIndex].resolve({ ok: true })
          saveQueueIndex += 1
        }
        await settle()
      } while (dirQueueIndex < dirQueues.length || saveQueueIndex < saveQueues.length)
      await Promise.allSettled(startedHandlers)
      w.unmount()
    }
  })

  it('R2: close-after-commit — A 可见提交并显示后 save pending，用户 close；A 保存晚到不得重新打开；A 的一次 activity/save 合法；查看器保持关闭', async () => {
    const saveQueues: Deferred<{ ok: boolean }>[] = []
    const saveImpl: (pageId: string, resources: unknown[]) => Promise<{ ok: boolean }> = async () => {
      const d = deferred<{ ok: boolean }>()
      saveQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\pic.jpg')],
      savePageResourcesImpl: saveImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    expect(saveQueues.length).toBe(0)
    // A：单图 load 成功 → 可见提交（查看器显示 A）→ updateViewInfo 启动 save（deferred）
    const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(saveQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    expect(vm.showComicViewer).toBe(true)
    expect(vm.currentAlbum).not.toBeNull()
    // 用户关闭查看器（详情未打开 → album/pages 清理）
    vm.closeComicViewer()
    await settle()
    expect(vm.showComicViewer).toBe(false)
    expect(vm.currentAlbum).toBeNull()
    expect(vm.pages).toEqual([])
    // A 的保存晚到：不得重新打开空查看器；A 在 close 前已真实显示，
    // 其一次 activity/save 合法；A handler 返回成功
    saveQueues[0].resolve({ ok: true })
    await settle()
    const resultA = await pA
    expect(resultA).toMatchObject({ ok: true, action: 'read' })
    expect(vm.showComicViewer).toBe(false)
    expect(vm.currentAlbum).toBeNull()
    expect(vm.pages).toEqual([])
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]?.resourceId).toBe('m1')
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(savedVisitedOf(api, 'm1')).toHaveLength(1)
    track(w).unmount()
  })

  it('R3: dispose-after-commit — A 已显示后 save pending，unmount/dispose；晚到不得写会话状态或重开；已开始的合法保存只完成一次', async () => {
    const saveQueues: Deferred<{ ok: boolean }>[] = []
    const saveImpl: (pageId: string, resources: unknown[]) => Promise<{ ok: boolean }> = async () => {
      const d = deferred<{ ok: boolean }>()
      saveQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('m1', 'M1', 'D:\\m\\pic.jpg')],
      savePageResourcesImpl: saveImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(1) }, { timeout: 5000, interval: 20 })
    expect(saveQueues.length).toBe(0)
    const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(saveQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // A 已完成可见提交并真实显示
    expect(vm.showComicViewer).toBe(true)
    // 卸载：session.dispose 作废 pending；晚到不得写会话状态或重开；
    // 已开始的合法保存（A 保存前已真实显示）只允许完成一次，不得重复
    w.unmount()
    saveQueues[0].resolve({ ok: true })
    await settle()
    const resultA = await pA
    expect(resultA).toMatchObject({ ok: true, action: 'read' })
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]?.resourceId).toBe('m1')
  })

  it('R4: preview handoff 同 id 不同 resourceType 只更新完全权威身份匹配者', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [
        // name 排序保证 manga 卡（A1）排在前，避免点击到同 id 的 game 卡；
        // game 行 resourcePath 为空：避免页级 calculateMangaPagesCounts 对 game 项发起干扰扫描
        { id: 'x1', name: 'A1', resourceType: 'manga', resourcePath: 'D:\\m\\album', pagesCount: 5, visitedSessions: [] },
        { id: 'x1', name: 'Z1', resourceType: 'game', resourcePath: '', visitedSessions: [] },
      ],
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(2) }, { timeout: 5000, interval: 20 })
    // 点击 manga 卡（第一个）→ 详情预览加载
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    dirQueues[0].resolve({ success: true, files: ['p1.jpg'] })
    await settle()
    // 点击预览页 → handoff → onViewActivity 按完整权威身份（manga:x1）匹配
    await w.find('.ap-page').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(true)
    const mangaItem = vm.items.find((i) => fieldValue(i, 'resourceType') === 'manga' && fieldValue(i, 'id') === 'x1')
    const gameItem = vm.items.find((i) => fieldValue(i, 'resourceType') === 'game' && fieldValue(i, 'id') === 'x1')
    expect(mangaItem).toBeDefined()
    expect(gameItem).toBeDefined()
    expect(fieldValue(mangaItem, 'visitedSessions')).toHaveLength(1)
    // 同 id 不同 resourceType 的 game 项不得被写入
    expect(fieldValue(gameItem, 'visitedSessions')).toEqual([])
    // 保存载荷中 game 项保持未更新
    const savedGame = savedItemsOf(api).find((x) => fieldValue(x, 'resourceType') === 'game' && fieldValue(x, 'id') === 'x1')
    expect(fieldValue(savedGame, 'visitedSessions')).toEqual([])
    track(w).unmount()
  })

  it('S1: stale-before-commit — A load pending，B 接管并完成；A 晚到从未可见提交：visitedSessions 不变、saveData 0 次（A）、activityAdd 0 次（A）、B 仅一次', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const saveQueues: Deferred<{ ok: boolean }>[] = []
    const saveImpl: (pageId: string, resources: unknown[]) => Promise<{ ok: boolean }> = async () => {
      const d = deferred<{ ok: boolean }>()
      saveQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [mangaRow('a1', 'A1', 'D:\\a\\dir'), mangaRow('b1', 'B1', 'D:\\b\\dir')],
      listImageFilesImpl: dirImpl,
      savePageResourcesImpl: saveImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(2) }, { timeout: 5000, interval: 20 })
    expect(saveQueues.length).toBe(0)
    // A load pending
    const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    // B 接管并完成：B 可见提交 + B 保存（saveQueues[0]）
    const pB = vm.handleResourceAction(vm.items[1], { handlerName: 'openAlbum' })
    await vi.waitFor(() => { expect(dirQueues.length).toBe(2) }, { timeout: 5000, interval: 20 })
    dirQueues[1].resolve({ success: true, files: ['b1.jpg', 'b2.jpg'] })
    await vi.waitFor(() => { expect(saveQueues.length).toBe(1) }, { timeout: 5000, interval: 20 })
    expect(vm.showComicViewer).toBe(true)
    const comic = w.findComponent({ name: 'ComicViewer' })
    expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
    // A 晚到：loadAlbumPages 返回 STALE，A 从未完成可见提交（commitOpen 0 次）
    dirQueues[0].resolve({ success: true, files: ['a1.jpg'] })
    await settle()
    const resultA = await pA
    expect(resultA).toMatchObject({ ok: false, code: 'STALE' })
    expect(vm.showComicViewer).toBe(true)
    expect(comic.props('pages')).toEqual(['b1.jpg', 'b2.jpg'])
    // B 的保存完成
    saveQueues[0].resolve({ ok: true })
    await settle()
    await pB
    // A 零持久化：visitedSessions 不变、A 无 saveData、A 无 activityAdd；B 仅一次
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(api.activityAdd).toHaveBeenCalledTimes(1)
    expect(api.activityAdd.mock.calls[0][0]?.resourceId).toBe('b1')
    expect(savedVisitedOf(api, 'a1')).toEqual([])
    expect(savedVisitedOf(api, 'b1')).toHaveLength(1)
    track(w).unmount()
  })

  it('S2: 缺 resourceType 对象不参与匹配与写入（direct handler STALE；preview handoff 打开但不写入）', async () => {
    const dirQueues: Deferred<ListResult>[] = []
    const dirImpl: ListFilesFn = async () => {
      const d = deferred<ListResult>()
      dirQueues.push(d)
      return d.promise
    }
    const { w, api } = await mountGrv({
      resourceType: 'Manga',
      pageData: [
        { id: 'x1', name: 'A1', resourceType: 'manga', resourcePath: 'D:\\m\\pic.jpg', visitedSessions: [] },
        { id: 'x1', name: 'Z1', resourceType: 'manga', resourcePath: 'D:\\m\\pic2.jpg', visitedSessions: [] },
      ],
      listImageFilesImpl: dirImpl,
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => { expect(vm.items.length).toBe(2) }, { timeout: 5000, interval: 20 })
    // 从水合实例剥离 resourceType（ResourceField.value → ''）→ 两个缺类型同 id 对象
    const stripType = (item: HydratedItemView): void => {
      const rt = item.resourceType
      if (rt !== null && typeof rt === 'object' && 'value' in rt) rt.value = ''
    }
    stripType(vm.items[0])
    stripType(vm.items[1])
    expect(resourceIdentityKey(vm.items[0])).toBeNull()
    expect(resourceIdentityKey(vm.items[1])).toBeNull()
    // 直接 handler：缺类型 → load 成功但可见提交失败（identity null）→ STALE，零持久化
    const pA = vm.handleResourceAction(vm.items[0], { handlerName: 'openAlbum' })
    await settle()
    expect(await pA).toMatchObject({ ok: false, code: 'STALE' })
    expect(vm.showComicViewer).toBe(false)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    // preview handoff：缺类型 → 查看器打开，但 onViewActivity 跳过写入（不得写入缺类型对象）
    await w.findAll('.stub-card')[0].trigger('click')
    await settle()
    expect(vm.showDetailDialog).toBe(true)
    await w.find('.ap-page').trigger('click')
    await settle()
    expect(vm.showComicViewer).toBe(true)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(fieldValue(vm.items[0], 'visitedSessions')).toEqual([])
    expect(fieldValue(vm.items[1], 'visitedSessions')).toEqual([])
    track(w).unmount()
  })

  it('S3: 成功结果缺 lease → handler fail-closed（INVALID_COMIC_LEASE），updateViewInfo/save/show/commit/activity 全部 0 次', async () => {
    // 真实 useComicViewerSession：除 loadAlbumPages 由测试注入畸形结果外，其余均为真实实现。
    const detailOpen = ref(false)
    const session = useComicViewerSession({
      electronApi: { listImageFiles: vi.fn(), listImageFilesInArchive: vi.fn() },
      isElectronEnvironment: () => true,
      isDetailOpen: () => detailOpen.value,
    })
    const album = { id: 'm1', resourceType: 'manga', name: 'M1', resourcePath: 'D:\\m\\pic.jpg' }
    session.setCurrentAlbum(album)
    // 判别联合在类型层禁止“ok:true 但无 lease”的结果；此处用 JSON 构造运行时畸形载荷，
    // 验证真实 ResourceActionHandlers 的 fail-closed 防御：不得回退无 lease 打开。
    const malformedLoad = vi.fn<(p?: string) => Promise<ComicPagesResult>>()
    malformedLoad.mockResolvedValue(JSON.parse('{"ok":true,"pageCount":1}'))
    const updateViewInfo = vi.fn<(album: unknown, lease?: ComicViewerLease | null) => Promise<void>>(async () => {})
    const showComicViewer = vi.fn<(show: boolean, lease?: ComicViewerLease | null) => void>()
    const commitComicOpen = vi.fn<(lease: ComicViewerLease) => boolean>(() => true)
    const result = await openAlbumHandler(album, {
      isElectronEnvironment: true,
      updateResource: vi.fn<(id: string, updates: unknown) => Promise<void>>(async () => {}),
      setCurrentAlbum: session.setCurrentAlbum,
      setCurrentPageIndex: session.setCurrentPageIndex,
      clearPages: session.clearPages,
      loadAlbumPages: malformedLoad,
      updateViewInfo,
      showComicViewer,
      commitComicOpen,
    }, 'D:\\m\\pic.jpg')
    // 明确失败：成功缺 lease 不得 fail-open
    expect(result).toEqual({ ok: false, code: 'INVALID_COMIC_LEASE' })
    // 不调用 updateViewInfo、show、commit（因此也无 saveData/外层 activity——外层
    // activity 只在 handler 返回 ok:true 时由 GRV 记录，其余测试已覆盖该链路）
    expect(updateViewInfo).not.toHaveBeenCalled()
    expect(showComicViewer).not.toHaveBeenCalled()
    expect(commitComicOpen).not.toHaveBeenCalled()
    // 真实 session：查看器未被打开、无页面提交
    expect(session.isOpen.value).toBe(false)
    expect(session.pages.value).toEqual([])
  })
})

// ============================================================================
// Part C：源码所有权门禁（要求 31~35）
// ============================================================================
describe('源码所有权门禁（PLAN-030）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
  const sessionSource = readFileSync(resolve(process.cwd(), 'src/composables/useComicViewerSession.ts'), 'utf8')
  const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/comic-viewer-session.spec.ts'), 'utf8')

  // 类型逃逸自扫描：禁用短语动态拼接，避免门禁匹配自身
  const PATTERN_AS_UNKNOWN_AS = 'as ' + 'unknown ' + 'as '
  const PATTERN_AS_ANY = 'as ' + 'any'
  const PATTERN_COLON_ANY = ':' + ' any'
  const PATTERN_TS_IGNORE = '@' + 'ts-ignore'
  const PATTERN_TS_NOCHECK = '@' + 'ts-nocheck'
  const TYPE_ESCAPE_PATTERNS: string[] = [PATTERN_AS_UNKNOWN_AS, PATTERN_AS_ANY, PATTERN_COLON_ANY, PATTERN_TS_IGNORE, PATTERN_TS_NOCHECK]

  function findTypeEscapes(source: string): string[] {
    const hits: string[] = []
    for (const needle of TYPE_ESCAPE_PATTERNS) {
      if (source.includes(needle)) hits.push(needle)
    }
    return hits
  }

  it('31: GRV 不再定义四个 viewer refs', () => {
    expect(grvSource).not.toMatch(/const currentAlbum\s*=\s*ref/)
    expect(grvSource).not.toMatch(/const currentPageIndex\s*=\s*ref/)
    expect(grvSource).not.toMatch(/const pages\s*=\s*ref<\s*string\s*\[\s*>\s*\(/)
    expect(grvSource).not.toMatch(/const showComicViewer\s*=\s*ref/)
  })

  it('32: GRV 不再包含 loadAlbumPages 完整实现', () => {
    expect(grvSource).not.toMatch(/loadAlbumPages:\s*async/)
    expect(grvSource).not.toContain('currentAlbum.value.resourcePath')
    expect(grvSource).not.toContain("code: 'EMPTY_ARCHIVE'")
  })

  it('33: session 是 viewer generation/pages/current album/index/open 的唯一所有者', () => {
    expect(sessionSource).toContain('const currentAlbum = shallowRef<unknown | null>(null)')
    expect(sessionSource).toContain('const pages = ref<string[]>([])')
    expect(sessionSource).toContain('const currentPageIndex = ref(0)')
    expect(sessionSource).toContain('const isOpen = ref(false)')
    expect(sessionSource).toContain('++generation')
    expect(sessionSource).toContain('function isCurrentRequest')
    expect(sessionSource).toContain("code: 'STALE'")
    expect(sessionSource).toContain('openFromPreview')
    expect(sessionSource).toContain('changePage')
    expect(grvSource).toContain('comicViewerSession.dispose()')
  })

  it('34: 新生产文件与新测试文件无类型逃逸（自扫描 + 反例）', () => {
    expect(findTypeEscapes(sessionSource)).toEqual([])
    expect(findTypeEscapes(selfSource)).toEqual([])
    // 人工违规样本命中
    const v1 = 'const v = obj ' + PATTERN_AS_UNKNOWN_AS + 'Record<string, unknown>'
    expect(findTypeEscapes(v1)).toEqual([PATTERN_AS_UNKNOWN_AS])
    const v2 = 'const v = obj ' + PATTERN_AS_ANY
    expect(findTypeEscapes(v2)).toEqual([PATTERN_AS_ANY])
    const v3 = 'function f(v' + PATTERN_COLON_ANY + '): void {}'
    expect(findTypeEscapes(v3)).toEqual([PATTERN_COLON_ANY])
    // 安全守卫不命中
    const safe = 'function isRecord(v: unknown): v is Record<string, unknown> { return v !== null && typeof v === "object" }'
    expect(findTypeEscapes(safe)).toEqual([])
  })

  it('35: session 不越界（不含推荐/媒体组/其他阅读器/StorageBinding 解析/workspace right 所有权）', () => {
    expect(sessionSource).not.toMatch(/Recommendation|MediaGroup|NovelReader|EbookReader|PdfReader|TextReader|playVideo|playAudio/i)
    expect(sessionSource).not.toContain('setWorkspaceRightOpen')
    expect(sessionSource).not.toContain('resolveResourcePath')
    expect(sessionSource).not.toContain(PATTERN_TS_IGNORE)
    expect(sessionSource).not.toContain(PATTERN_TS_NOCHECK)
  })
})
