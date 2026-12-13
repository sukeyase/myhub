/**
 * Round 22C6 — GenericResourceView 资源集合加载状态域（第一小片）收敛到 useResourceCollection。
 *
 * 覆盖（对应任务要求 1~20）：
 *   Part A 单元（typed mock + deferred Promise）：
 *     1 normal 成功读取/水合/顺序/一次提交；2 normal 缺 pageId；3 normal 环境或 API 不可用；
 *     4 normal result 失败；5 normal 水合 fail-fast 且不提交半成品；6 scoped 成功且只调用 folderChildren；
 *     7 scoped 单行水合失败跳过并继续；8 scoped result 失败；9 scoped 缺 folderId 不读取 normal 数据；
 *     10 normal commit 回调一次；11 scoped 不触发 normal 回调；12 A 旧/B 新乱序只有 B 生效；
 *     13 旧请求失败不覆盖 B；14 pending 后 dispose 无晚到副作用（成功/失败两路）；15 重复 dispose 幂等。
 *   Part B 真实 GRV 集成（typed mock electronAPI + 真实 PageConfigLoader/ResourceClass 水合）：
 *     16 真实 GRV normal 挂载走新入口（sqliteGetPageData 一次 + 顺序 + filter-data-updated 提交回调）；
 *     17 真实 folder-window 只读取直接子资源（folderChildren 一次 + 无 sqliteGetPageData +
 *        scopedSaver 快照恰好一次：改一条保存只写一条）；
 *     18 normal reload 仍刷新资源、文件夹和子计数；19 scoped reload 不加载整个分类或文件夹列表。
 *   Part C 源码所有权门禁：20 GRV 不再保留重复加载实现（loadData 方法体 / window.electronAPI 直读均已删除，
 *     唯一实现位于 useResourceCollection，GRV 仅薄适配）。
 *
 * 全部使用 typed mock / 内存状态；不访问真实 SaveData；不创建 pet-data.json。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 虚假 interface / 宽泛索引签名。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref, type Component, type ComponentPublicInstance, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PageConfig } from '../configs/pages/PageConfigLoader'
import {
  useResourceCollection,
  type ResourceCollectionApi,
  type ResourceCollectionController,
  type ResourceCollectionDeps,
} from '../composables/useResourceCollection'
import type { ResourcePageImportContext } from '../composables/useBatchImportCoordinator'
import type { BatchImportSummary } from '../types/batch-import'

// ============================================================================
// Part A：useResourceCollection 单元测试（typed mock + deferred Promise）
// ============================================================================

interface TestRow {
  id: string
  resourceType: string
  name: string
}

/** 无断言逃逸的类型收窄（不使用 unknown as X）。 */
function isTestRow(row: unknown): row is TestRow {
  if (typeof row !== 'object' || row === null) return false
  return (
    'id' in row &&
    'resourceType' in row &&
    'name' in row &&
    typeof row.id === 'string' &&
    typeof row.resourceType === 'string' &&
    typeof row.name === 'string'
  )
}

function testRow(id: string, name: string, resourceType = 'game'): TestRow {
  return { id, resourceType, name }
}

interface TestItem {
  id: string
  resourceType: string
  name: string
}

function baseHydrator(row: unknown, index: number): TestItem | null {
  if (!isTestRow(row)) return null
  return { id: row.id, resourceType: row.resourceType, name: row.name }
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface ApiMock extends ResourceCollectionApi {
  sqliteGetPageData: Mock<ResourceCollectionApi['sqliteGetPageData']>
  folderChildren: Mock<ResourceCollectionApi['folderChildren']>
}

function makeApi(): ApiMock {
  return {
    sqliteGetPageData: vi.fn<ResourceCollectionApi['sqliteGetPageData']>(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn<ResourceCollectionApi['folderChildren']>(async () => ({ ok: true, data: [] })),
  }
}

interface SetupResult {
  api: ApiMock
  items: Ref<TestItem[]>
  collection: ResourceCollectionController<TestItem>
  normalCommitted: TestItem[][]
  scopedCommitted: TestItem[][]
}

function setup(overrides: Partial<ResourceCollectionDeps<TestItem>> = {}): SetupResult {
  const api = makeApi()
  const items = ref<TestItem[]>([])
  const normalCommitted: TestItem[][] = []
  const scopedCommitted: TestItem[][] = []
  const collection = useResourceCollection<TestItem>({
    items,
    api,
    isElectronEnvironment: true,
    normalHydrator: baseHydrator,
    scopedHydrator: baseHydrator,
    onNormalCommitted: (committed) => {
      normalCommitted.push([...committed])
    },
    onScopedCommitted: (committed) => {
      scopedCommitted.push([...committed])
    },
    ...overrides,
  })
  return { api, items, collection, normalCommitted, scopedCommitted }
}

describe('useResourceCollection normal 模式（要求 1~5）', () => {
  it('1: normal 成功读取、水合、顺序保持、恰好一次提交', async () => {
    const { api, items, collection, normalCommitted } = setup()
    api.sqliteGetPageData.mockResolvedValueOnce({
      ok: true,
      data: [testRow('g2', 'B'), testRow('g1', 'A')],
    })
    await collection.loadData('games')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(api.sqliteGetPageData).toHaveBeenCalledWith('games')
    expect(api.folderChildren).not.toHaveBeenCalled()
    expect(items.value.map((i) => i.id)).toEqual(['g2', 'g1'])
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
    expect(normalCommitted).toHaveLength(1)
    expect(normalCommitted[0].map((i) => i.id)).toEqual(['g2', 'g1'])
  })

  it('2: normal 缺 pageId 直接失败，不发起任何读取', async () => {
    const { api, items, collection } = setup()
    await expect(collection.loadData('')).rejects.toThrow('没有 pageId')
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(items.value).toEqual([])
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(false)
  })

  it('3a: normal API 不可用（api 缺失）直接失败', async () => {
    const { collection } = setup({ api: undefined })
    await expect(collection.loadData('games')).rejects.toThrow('数据库 API 不可用')
  })

  it('3b: normal 非 Electron 环境直接失败且不读取', async () => {
    const { api, collection } = setup({ isElectronEnvironment: false })
    await expect(collection.loadData('games')).rejects.toThrow('不在 Electron 环境或数据库 API 不可用')
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
  })

  it('4: normal result.ok=false 使用脱敏错误失败，不提交', async () => {
    const { api, items, collection, normalCommitted } = setup()
    api.sqliteGetPageData.mockResolvedValueOnce({ ok: false, message: 'DB_ERR' })
    await expect(collection.loadData('games')).rejects.toThrow('DB_ERR')
    expect(items.value).toEqual([])
    expect(normalCommitted).toHaveLength(0)
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
  })

  it('5: normal 单行水合失败 fail-fast，不提交半成品', async () => {
    const failingHydrator = (row: unknown, index: number): TestItem | null => {
      if (index === 1) throw new Error('hydrate boom')
      return baseHydrator(row, index)
    }
    const { api, items, collection, normalCommitted } = setup({ normalHydrator: failingHydrator })
    api.sqliteGetPageData.mockResolvedValueOnce({
      ok: true,
      data: [testRow('a', 'A'), testRow('b', 'B'), testRow('c', 'C')],
    })
    await expect(collection.loadData('games')).rejects.toThrow('hydrate boom')
    expect(items.value).toEqual([])
    expect(normalCommitted).toHaveLength(0)
    expect(collection.isLoadingData.value).toBe(false)
  })
})

describe('useResourceCollection scoped 模式（要求 6~9、11）', () => {
  it('6: scoped 成功且只调用 folderChildren（绝不调用 sqliteGetPageData）', async () => {
    const { api, items, collection, scopedCommitted } = setup()
    api.folderChildren.mockResolvedValueOnce({ ok: true, data: [testRow('f1', 'F1'), testRow('f2', 'F2')] })
    await collection.loadScoped('folder-1')
    expect(api.folderChildren).toHaveBeenCalledTimes(1)
    expect(api.folderChildren).toHaveBeenCalledWith({ folderId: 'folder-1' })
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(items.value.map((i) => i.id)).toEqual(['f1', 'f2'])
    expect(scopedCommitted).toHaveLength(1)
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
  })

  it('7: scoped 单行水合失败跳过该行并继续其他行', async () => {
    const skippingHydrator = (row: unknown, index: number): TestItem | null => {
      if (index === 1) return null
      return baseHydrator(row, index)
    }
    const { api, items, collection, scopedCommitted } = setup({ scopedHydrator: skippingHydrator })
    api.folderChildren.mockResolvedValueOnce({
      ok: true,
      data: [testRow('a', 'A'), testRow('bad', 'BAD'), testRow('c', 'C')],
    })
    await collection.loadScoped('folder-1')
    expect(items.value.map((i) => i.id)).toEqual(['a', 'c'])
    expect(scopedCommitted).toHaveLength(1)
    expect(scopedCommitted[0].map((i) => i.id)).toEqual(['a', 'c'])
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
  })

  it('8: scoped result.ok=false 使用脱敏错误失败，不提交', async () => {
    const { api, items, collection, scopedCommitted } = setup()
    api.folderChildren.mockResolvedValueOnce({ ok: false, message: 'SCOPE_ERR' })
    await expect(collection.loadScoped('folder-1')).rejects.toThrow('SCOPE_ERR')
    expect(items.value).toEqual([])
    expect(scopedCommitted).toHaveLength(0)
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
  })

  it('9: scoped 缺 folderId 直接失败，绝不读取任何数据', async () => {
    const { api, collection } = setup()
    await expect(collection.loadScoped('')).rejects.toThrow('没有 folderId')
    expect(api.folderChildren).not.toHaveBeenCalled()
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
  })

  it('11: scoped 成功提交不触发 normal 回调', async () => {
    const { api, collection, normalCommitted, scopedCommitted } = setup()
    api.folderChildren.mockResolvedValueOnce({ ok: true, data: [testRow('f1', 'F1')] })
    await collection.loadScoped('folder-1')
    expect(normalCommitted).toHaveLength(0)
    expect(scopedCommitted).toHaveLength(1)
  })
})

describe('useResourceCollection 回调与并发（要求 10、12~15）', () => {
  it('10: normal commit 回调一次（每次最新成功提交恰好一次）', async () => {
    const { api, collection, normalCommitted } = setup()
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [testRow('x', 'X')] })
    await collection.loadData('games')
    expect(normalCommitted).toHaveLength(1)
    await collection.loadData('games')
    expect(normalCommitted).toHaveLength(2)
  })

  it('12: A 旧/B 新乱序——B 先完成时只有 B 生效，A 晚到不覆盖 items/flags/回调', async () => {
    const { api, items, collection, normalCommitted } = setup()
    const gateA = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    const gateB = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    api.sqliteGetPageData
      .mockImplementationOnce(() => gateA.promise)
      .mockImplementationOnce(() => gateB.promise)

    const pA = collection.loadData('games')
    const pB = collection.loadData('games')
    gateB.resolve({ ok: true, data: [testRow('B1', 'B1')] })
    await pB
    // A 晚到
    gateA.resolve({ ok: true, data: [testRow('A1', 'A1')] })
    await pA

    expect(items.value.map((i) => i.id)).toEqual(['B1'])
    expect(normalCommitted).toHaveLength(1)
    expect(normalCommitted[0].map((i) => i.id)).toEqual(['B1'])
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
  })

  it('13: 旧请求失败不覆盖 B 的状态，也不产生未处理拒绝', async () => {
    const { api, items, collection, normalCommitted } = setup()
    const gateA = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    const gateB = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    api.sqliteGetPageData
      .mockImplementationOnce(() => gateA.promise)
      .mockImplementationOnce(() => gateB.promise)

    const pA = collection.loadData('games')
    const pB = collection.loadData('games')
    gateB.resolve({ ok: true, data: [testRow('B1', 'B1')] })
    await pB
    gateA.reject(new Error('A boom'))
    await pA // 旧请求失败被整体丢弃，不 reject

    expect(items.value.map((i) => i.id)).toEqual(['B1'])
    expect(normalCommitted).toHaveLength(1)
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(true)
  })

  it('14a: pending 请求后 dispose——成功晚到不修改 items/flags/回调', async () => {
    const { api, items, collection, normalCommitted, scopedCommitted } = setup()
    const gate = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    api.sqliteGetPageData.mockReturnValueOnce(gate.promise)
    const p = collection.loadData('games')
    collection.dispose()
    gate.resolve({ ok: true, data: [testRow('late', 'LATE')] })
    await p
    expect(items.value).toEqual([])
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(false)
    expect(normalCommitted).toHaveLength(0)
    expect(scopedCommitted).toHaveLength(0)
  })

  it('14b: pending 请求后 dispose——失败晚到不产生未处理拒绝且不修改状态', async () => {
    const { api, items, collection, normalCommitted } = setup()
    const gate = deferred<{ ok: boolean; data?: unknown[]; message?: string }>()
    api.sqliteGetPageData.mockReturnValueOnce(gate.promise)
    const p = collection.loadData('games')
    collection.dispose()
    gate.reject(new Error('late fail'))
    await p // dispose 后旧请求失败整体丢弃
    expect(items.value).toEqual([])
    expect(normalCommitted).toHaveLength(0)
    expect(collection.isLoadingData.value).toBe(false)
    expect(collection.hasLoadedData.value).toBe(false)
  })

  it('15: 重复 dispose 幂等，dispose 后 loadData/loadScoped 无副作用', async () => {
    const { api, collection, normalCommitted } = setup()
    collection.dispose()
    collection.dispose()
    await collection.loadData('games')
    await collection.loadScoped('folder-1')
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.folderChildren).not.toHaveBeenCalled()
    expect(normalCommitted).toHaveLength(0)
  })
})

// ============================================================================
// Part B：真实 GenericResourceView 集成（typed mock electronAPI + 真实水合链）
// ============================================================================

/** GRV 注册的 onImported 不消费 summary；传入完整类型的最小假摘要。 */
function dummyImportSummary(): BatchImportSummary {
  return { total: 1, succeeded: 1, duplicate: 0, skipped: 0, failed: 0, items: [] }
}

const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: {
    template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><slot name="main" /></div>',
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
  DetailPanel: { template: '<div />' },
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
type OkBooleanFn = (input: unknown) => Promise<{ ok: boolean }>

type SubscribeFavoriteChanged = (callback: (payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => void) => () => void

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
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  onResourceFavoriteChanged: Mock<SubscribeFavoriteChanged>
}

/** PageConfig also accepts the renderer's legacy string fieldAccessor fixture. */
type RuntimeFilterConfigFixture = Partial<PageConfig['filterConfig'][number]>
  & Pick<PageConfig['filterConfig'][number], 'key' | 'title'>
  & { fieldAccessor?: string }

interface GrvMountOptions {
  resourceType?: string
  folderWindowScope?: { folderId: string; pageId: string } | null
  pageData?: unknown[]
  filterConfig?: RuntimeFilterConfigFixture[]
  folderChildrenImpl?: FolderChildrenFn
  folderListImpl?: FolderListFn
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
  getRegisteredContext: (pageId: string) => ResourcePageImportContext | undefined
}

const GAME_PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
  sortOptions: [],
  emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
  toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
  dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
  filterConfig: [],
}

function gameRow(id: string, name: string, tags: string[] = []): unknown {
  return { id, name, resourceType: 'game', resourcePath: 'D:\\g\\' + id + '.exe', tags, isFavorite: false }
}

function makeReadJsonFile(
  extra?: (filePath: string) => { success: boolean; data?: unknown; error?: string } | null,
  filterConfig: RuntimeFilterConfigFixture[] = GAME_PAGE_CONFIG.filterConfig,
): ReadJsonFileFn {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: { ...GAME_PAGE_CONFIG, filterConfig } }
    }
    if (extra) {
      const hit = extra(filePath)
      if (hit) return hit
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

async function mountGrv(opts: GrvMountOptions = {}): Promise<GrvMountResult> {
  const api: GrvApiMock = {
    readJsonFile: vi.fn<ReadJsonFileFn>(makeReadJsonFile(undefined, opts.filterConfig)),
    writeJsonFile: vi.fn<(filePath: string, data: unknown) => Promise<{ success: boolean }>>(async () => ({ success: true })),
    folderList: vi.fn<FolderListFn>(opts.folderListImpl ?? (async () => ({ ok: true, data: [] }))),
    folderChildren: vi.fn<FolderChildrenFn>(opts.folderChildrenImpl ?? (async () => ({ ok: true, data: [] }))),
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
    sqliteSavePageResources: vi.fn<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>(async () => ({ ok: true })),
    checkFileExists: vi.fn<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn<(callback: (payload: unknown) => void) => () => void>(() => vi.fn()),
    onResourceFavoriteChanged: vi.fn<SubscribeFavoriteChanged>(() => vi.fn()),
  }
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const cm = await import('../composables/useBatchImportCoordinator')
  cm.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const props: Record<string, unknown> = { resourceType: opts.resourceType ?? 'Game' }
  if (opts.folderWindowScope !== undefined) props.folderWindowScope = opts.folderWindowScope
  const w = mount(GRV, {
    props,
    global: { plugins: [pinia, i18nTest], stubs: GRV_STUBS },
    attachTo: document.body,
  })
  try {
    await vi.waitFor(() => {
      if (opts.folderWindowScope) expect(api.folderChildren).toHaveBeenCalled()
      else expect(api.sqliteGetPageData).toHaveBeenCalled()
    }, { timeout: 5000, interval: 20 })
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    const co = cm.useBatchImportCoordinator()
    return { w, api, getRegisteredContext: (pageId) => co.getRegisteredContext(pageId) }
  } catch (error) {
    w.unmount()
    throw error
  }
}

interface HydratedItemView {
  id: { value: string } | string
  name: { value: string } | string
  resourceType: { value: string } | string
}

interface MutableItemView {
  id: { value: string } | string
  name: { value: string }
  resourceType: { value: string } | string
}

function primitiveId(item: HydratedItemView): string {
  const raw = item.id
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return String(raw.value)
  return String(raw)
}

function primitiveName(item: HydratedItemView): string {
  const raw = item.name
  if (raw !== null && typeof raw === 'object' && 'value' in raw) return String(raw.value)
  return String(raw)
}

type GrvVm = ComponentPublicInstance & {
  items: HydratedItemView[]
  loadFolders: () => Promise<void>
  refreshFolderChildCounts: () => Promise<void>
  isFolderWindow: boolean
}

describe('真实 GRV 集成：资源集合加载走新入口（要求 16~19）', () => {
  beforeAll(async () => {
    // Warm the real GRV module graph outside the 5s per-test budget. Its first transform
    // includes the large view and resource classes; each test still resets modules and
    // installs its own isolated API/config before mounting.
    Object.assign(window, { electronAPI: { readJsonFile: vi.fn<ReadJsonFileFn>(makeReadJsonFile()) } })
    vi.resetModules()
    const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await pageConfigLoader.ready()
    await import('../components/MyhubResourceView.vue')
    await pageConfigLoader.ready()
    delete window.electronAPI
    vi.resetModules()
  })

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('16: 真实 GRV normal 挂载走新入口——sqliteGetPageData 一次 + 顺序水合 + 提交回调触发', async () => {
    const { w, api } = await mountGrv({
      pageData: [gameRow('g2', 'B'), gameRow('g1', 'A')],
    })
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(api.sqliteGetPageData).toHaveBeenCalledWith('games')
    expect(api.folderChildren).not.toHaveBeenCalled()
    const vm = w.vm as GrvVm
    expect(vm.items.map((it) => primitiveId(it))).toEqual(['g2', 'g1'])
    expect(vm.items.map((it) => primitiveName(it))).toEqual(['B', 'A'])
    // onNormalCommitted 的 setTimeout(100ms) 推送 filter-data-updated（提交回调真实执行）
    await vi.waitFor(() => {
      expect(w.emitted('filter-data-updated')).toBeTruthy()
    }, { timeout: 3000, interval: 30 })
    expect(vm.isFolderWindow).toBe(false)
    w.unmount()
  })

  it('17: 真实 folder-window 只读取直接子资源——folderChildren 一次、无 sqliteGetPageData、scopedSaver 快照恰好一次', async () => {
    const scopedRows = [gameRow('r1', 'Scoped1'), gameRow('r2', 'Scoped2')]
    const { w, api, getRegisteredContext } = await mountGrv({
      resourceType: 'Game',
      folderWindowScope: { folderId: 'fw-1', pageId: 'games' },
      folderChildrenImpl: async () => ({ ok: true, data: scopedRows }),
    })
    expect(api.folderChildren).toHaveBeenCalledTimes(1)
    const fcCall = api.folderChildren.mock.calls[0][0]
    expect(fcCall.folderId).toBe('fw-1')
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.folderList).not.toHaveBeenCalled()
    const vm = w.vm as GrvVm
    expect(vm.isFolderWindow).toBe(true)
    expect(vm.items.map((it) => primitiveId(it))).toEqual(['r1', 'r2'])
    // scopedSaver 快照初始化恰好一次：挂载后无保存；改一条后保存只写一条（新值）
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    const items = w.vm as ComponentPublicInstance & { items: MutableItemView[] }
    items.items[0].name.value = 'Renamed'
    const ctx = getRegisteredContext('games')
    expect(ctx).toBeDefined()
    await ctx!.saveData()
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    const savedPayload = api.sqliteSaveResource.mock.calls[0][1] as { name: string; id: string }
    expect(savedPayload.name).toBe('Renamed')
    expect(savedPayload.id).toBe('r1')
    w.unmount()
  })

  it('replays a favorite commit over a pending scoped read and refreshes only affected membership', async () => {
    const first = deferred<{ ok: boolean; data: unknown[] }>()
    const { w, api } = await mountGrv({
      folderWindowScope: { folderId: 'affected', pageId: 'games' },
      folderChildrenImpl: () => first.promise,
    })
    try {
      const notifyFavorite = api.onResourceFavoriteChanged.mock.calls[0][0]
      const notifyFolders = api.onFoldersChanged.mock.lastCall![0]
      notifyFavorite({ resourceType: 'games', resourceId: 'r1', isFavorite: true })
      first.resolve({ ok: true, data: [gameRow('r1', 'First')] })
      await flushPromises()
      const vm = w.vm as ComponentPublicInstance & { items: Array<{ isFavorite: { value: boolean } }> }
      expect(vm.items[0].isFavorite.value).toBe(true)

      notifyFolders({ changeType: 'resources-moved', affectedFolderIds: ['other'] })
      expect(api.folderChildren).toHaveBeenCalledTimes(1)
      api.folderChildren.mockResolvedValue({ ok: true, data: [] })
      notifyFolders({ changeType: 'resources-moved', affectedFolderIds: ['affected'] })
      await flushPromises()
      expect(api.folderChildren).toHaveBeenCalledTimes(2)
      expect(vm.items).toEqual([])
      expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    } finally {
      w.unmount()
    }
    expect(api.onFoldersChanged.mock.results[api.onFoldersChanged.mock.results.length - 1].value).toHaveBeenCalledOnce()
  })

  it('18: normal reload 仍刷新资源、文件夹和子计数', async () => {
    const { w, api, getRegisteredContext } = await mountGrv({
      pageData: [gameRow('g1', 'A')],
      folderListImpl: async () => ({
        ok: true,
        data: [{ id: 'existing-1', pageId: 'games', resourceType: 'game', name: 'Existing', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] }],
      }),
    })
    const sqliteBefore = api.sqliteGetPageData.mock.calls.length
    const folderListBefore = api.folderList.mock.calls.length
    const folderChildrenBefore = api.folderChildren.mock.calls.length

    const ctx = getRegisteredContext('games')
    expect(ctx).toBeDefined()
    await ctx!.onImported!(dummyImportSummary())

    // 资源刷新一次（collection.loadData）
    expect(api.sqliteGetPageData.mock.calls.length).toBe(sqliteBefore + 1)
    // 文件夹列表刷新一次（loadFolders）
    expect(api.folderList.mock.calls.length).toBe(folderListBefore + 1)
    // 子计数刷新：refreshFolderChildCounts → getChildCount → folderChildren（每个文件夹一次）
    expect(api.folderChildren.mock.calls.length).toBe(folderChildrenBefore + 1)
    expect(api.folderChildren.mock.calls[folderChildrenBefore][0].folderId).toBe('existing-1')
    w.unmount()
  })

  it('19: scoped reload 不加载整个分类或文件夹列表', async () => {
    const scopedRows = [gameRow('r1', 'Scoped1'), gameRow('r2', 'Scoped2')]
    const { w, api, getRegisteredContext } = await mountGrv({
      resourceType: 'Game',
      folderWindowScope: { folderId: 'fw-1', pageId: 'games' },
      folderChildrenImpl: async () => ({ ok: true, data: scopedRows }),
    })
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.folderList).not.toHaveBeenCalled()
    const fcBefore = api.folderChildren.mock.calls.length

    const ctx = getRegisteredContext('games')
    expect(ctx).toBeDefined()
    await ctx!.onImported!(dummyImportSummary())

    // 只刷新当前文件夹直接子资源（folderChildren 再一次），绝不读整类/文件夹列表
    expect(api.folderChildren.mock.calls.length).toBe(fcBefore + 1)
    expect(api.folderChildren.mock.calls[fcBefore][0].folderId).toBe('fw-1')
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(api.folderList).not.toHaveBeenCalled()
    const vm = w.vm as GrvVm
    expect(vm.items.map((it) => primitiveId(it))).toEqual(['r1', 'r2'])
    w.unmount()
  })

  it('20: 文件夹窗口在每次作用域提交后刷新 Tag facets', async () => {
    const folderChildren = vi.fn<FolderChildrenFn>()
      .mockResolvedValueOnce({ ok: true, data: [
        gameRow('old-1', 'Old 1', ['Old Tag', 'Shared']),
        gameRow('old-2', 'Old 2', ['Shared']),
      ] })
      .mockResolvedValueOnce({ ok: true, data: [
        gameRow('new-1', 'New 1', ['Fresh Tag', 'Shared']),
      ] })
    const { w, api, getRegisteredContext } = await mountGrv({
      resourceType: 'Game',
      folderWindowScope: { folderId: 'fw-tags', pageId: 'games' },
      folderChildrenImpl: folderChildren,
      filterConfig: [{ key: 'tags', title: 'Tags', fieldAccessor: 'tags', isArray: true }],
    })
    const tagItemsFromLatestEvent = () => {
      const events = w.emitted('filter-data-updated') ?? []
      const latest = events[events.length - 1]?.[0] as {
        filters?: Array<{ key: string; items: Array<{ name: string; count: number }> }>
      } | undefined
      return latest?.filters?.find(filter => filter.key === 'tags')?.items ?? []
    }

    await vi.waitFor(() => {
      expect(tagItemsFromLatestEvent()).toEqual([
        { name: 'Old Tag', count: 1 },
        { name: 'Shared', count: 2 },
      ])
    }, { timeout: 3000, interval: 30 })
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    const ctx = getRegisteredContext('games')
    expect(ctx).toBeDefined()
    await ctx!.onImported!(dummyImportSummary())

    await vi.waitFor(() => {
      expect(tagItemsFromLatestEvent()).toEqual([
        { name: 'Fresh Tag', count: 1 },
        { name: 'Shared', count: 1 },
      ])
    }, { timeout: 3000, interval: 30 })
    expect(folderChildren).toHaveBeenCalledTimes(2)
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    w.unmount()
  })
})

// ============================================================================
// Part C：源码所有权门禁（要求 20）
// ============================================================================
describe('源码所有权门禁（Round 22C6）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
  const collectionSource = readFileSync(resolve(process.cwd(), 'src/composables/useResourceCollection.ts'), 'utf8')

  it('20a: GRV 不再保留原 loadData 方法体（资源读取/水合/提交已迁移）', () => {
    expect(grvSource).not.toContain('async function loadData()')
    expect(grvSource).not.toContain('window.electronAPI.sqliteGetPageData')
  })

  it('20b: GRV 不再保留重复 scoped folderChildren 读取/水合/snapshot 实现', () => {
    expect(grvSource).not.toContain('window.electronAPI.folderChildren')
    expect(grvSource).not.toContain('items.value = converted')
  })

  it('20c: GRV 通过薄适配使用 useResourceCollection（唯一实现位于 composable）', () => {
    expect(grvSource).toContain("import { useResourceCollection } from '../composables/useResourceCollection'")
    expect(grvSource).toContain('const collection = useResourceCollection<BaseResources>(')
    expect(grvSource).toContain('await collection.loadData(pageId)')
    expect(grvSource).toContain('await collection.loadScoped(scope.folderId)')
    expect(grvSource).toContain('collection.dispose()')
  })

  it('20d: composable 不复制 ResourceClass/filterComposable/scopedSaver/组件实例，仅最小 API', () => {
    expect(collectionSource).not.toContain('ResourceClass')
    expect(collectionSource).not.toContain('scopedSaver')
    expect(collectionSource).not.toContain('filterComposable')
    expect(collectionSource).not.toContain('defineComponent')
    expect(collectionSource).toContain('sqliteGetPageData')
    expect(collectionSource).toContain('folderChildren')
  })
})
