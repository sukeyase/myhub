/**
 * Round 22C8 — 详情面板同步基础状态控制器（useDetailPanelState）收敛测试。
 *
 * useDetailPanelState 成为详情打开状态与当前选中资源的唯一所有者；
 * useResourceCRUD / createResourcePage / GenericResourceView 只做最小注入与薄适配。
 *
 * 覆盖（对应任务要求 1~28）：
 *   Part A 控制器单元：1 初始关闭/null；2 show 先设 item 再打开；3 A→B 同步替换且保持引用身份、
 *     无中间关闭；4 close 同时关开关并清空（先关后清）；5 重复 show/close 幂等不抛错；
 *     6 dispose 清理；7 dispose 后 show 不复活、close 无副作用、重复 dispose 幂等；
 *     8 onOpened 只在有效 show 后触发且观察到完整状态。
 *   Part B CRUD 最小注入：9 showEdit 调同一 controller.closeDetail；10 删除成功调用 close；
 *     11 取消删除不关闭；12 删除失败不关闭。
 *   Part C createResourcePage：13 itemStats/itemActions 读取 controller.selectedItem，
 *     且 page 透出的 showDetailDialog/selectedItem/showDetail/closeDetail 与 controller 同一引用。
 *   Part D 真实 GRV 集成：14 普通资源卡点击打开详情；15 真实深链打开正确资源；
 *     16 默认关闭时 DetailPanel close 释放临时右栏请求；17 onRightPanelToggle(false)
 *     同时关闭右栏和详情；18 ESC/遮罩（shell update:right-open=false）路径保持相同行为；
 *     19 onRightPanelToggle(true) 不创建详情/选中项；20 activity 在 showDetail 状态提交之后发起；
 *     21 activity 失败不回滚详情；25 文件夹窗口推荐 context 仍为 null，不发推荐请求。
 *     偏好正反例另验证明确打开在详情关闭后保持、明确关闭不被临时详情请求覆盖。
 *   Part E 源码所有权门禁：22 showDetailModal 不再是第二个可写 truth（只读 computed 适配）；
 *     23 useResourceCRUD 不再定义详情 refs；24 GRV 不再用 watcher 同步
 *     showDetailDialog→showDetailModal；26 media-group 状态未迁移；27 C6 collection 所有权与
 *     dispose 不回归；28 StorageBinding/ResourceActionHandlers/resolvedPath 守卫不降低；
 *     + 注入链显式引用同一 controller。
 *
 * 数据层 / SaveManager / IPC / 网络全部 typed mock / 内存；不访问真实 SaveData；
 * 不创建 pet-data.json。新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref, watch, type App, type Component, type ComponentPublicInstance, type Plugin, type Ref } from 'vue'
import { createPinia, getActivePinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getCurrentLanguage, setLanguage } from '../locales'

vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true), show: vi.fn(async () => true), init: vi.fn() },
}))
vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import confirmService from '../utils/ConfirmService'
import {
  useDetailPanelState,
  type DetailPanelStateController,
} from '../composables/useDetailPanelState'
import { useResourceCRUD, type ResourceCRUDConfig } from '../composables/useResourceCRUD'
import { createResourcePage } from '../composables/createResourcePage'

interface Item {
  id: string
  name: string
}

function makeItem(id: string): Item {
  return { id, name: 'item-' + id }
}

// ============================================================================
// Part A：useDetailPanelState 单元测试（要求 1~8）
// ============================================================================
describe('useDetailPanelState（要求 1~8）', () => {
  it('1: 初始 isOpen=false、selectedItem=null；旧调用名指向同一 Ref/函数', () => {
    const c = useDetailPanelState<Item>()
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
    expect(c.showDetailDialog.value).toBe(false)
    expect(c.showDetailDialog).toBe(c.isOpen)
    expect(c.showDetail).toBe(c.show)
    expect(c.closeDetail).toBe(c.close)
  })

  it('2: show 先设置 selectedItem 再打开（同步顺序可观测）', () => {
    const c = useDetailPanelState<Item>()
    const order: string[] = []
    const stopItem = watch(c.selectedItem, () => order.push('item'), { flush: 'sync' })
    const stopOpen = watch(c.isOpen, () => order.push('open'), { flush: 'sync' })
    c.show(makeItem('A'))
    expect(order).toEqual(['item', 'open'])
    expect(c.selectedItem.value).not.toBeNull()
    expect(c.isOpen.value).toBe(true)
    stopItem()
    stopOpen()
  })

  it('3: show A→show B 同步替换，保持引用身份，无中间关闭、不复制对象', () => {
    const c = useDetailPanelState<Item>()
    const a = makeItem('A')
    const b = makeItem('B')
    const transitions: Array<string | null> = []
    const stop = watch(c.selectedItem, (v) => transitions.push(v === null ? null : v.id), { flush: 'sync' })
    c.show(a)
    c.show(b)
    expect(transitions).toEqual(['A', 'B'])
    expect(c.selectedItem.value).toBe(b)
    expect(c.selectedItem.value).not.toBe(a)
    expect(c.isOpen.value).toBe(true)
    stop()
  })

  it('4: close 先关闭再清空选中项（同步顺序可观测）', () => {
    const c = useDetailPanelState<Item>()
    const order: string[] = []
    const stopOpen = watch(c.isOpen, () => order.push('open'), { flush: 'sync' })
    const stopItem = watch(c.selectedItem, () => order.push('item'), { flush: 'sync' })
    c.show(makeItem('A'))
    order.length = 0
    c.close()
    expect(order).toEqual(['open', 'item'])
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
    stopOpen()
    stopItem()
  })

  it('5: 重复 show / 重复 close 确定、幂等、不抛错', () => {
    const c = useDetailPanelState<Item>()
    const a = makeItem('A')
    const b = makeItem('B')
    expect(() => {
      c.show(a)
      c.show(a)
      c.show(b)
      c.show(b)
    }).not.toThrow()
    expect(c.isOpen.value).toBe(true)
    expect(c.selectedItem.value).toBe(b)
    expect(() => {
      c.close()
      c.close()
      c.close()
    }).not.toThrow()
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
  })

  it('6: dispose 清理 open 与 selectedItem', () => {
    const c = useDetailPanelState<Item>()
    c.show(makeItem('A'))
    expect(c.isOpen.value).toBe(true)
    c.dispose()
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
  })

  it('7: dispose 后 show 不复活状态、close 安全无副作用、重复 dispose 幂等', () => {
    const c = useDetailPanelState<Item>()
    c.show(makeItem('A'))
    c.dispose()
    c.show(makeItem('B'))
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
    expect(() => c.close()).not.toThrow()
    c.dispose()
    c.dispose()
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
  })

  it('8: onOpened 只在有效 show 后触发，回调观察到完整状态；close/dispose 后不触发', () => {
    const seen: Array<{ item: Item; isOpen: boolean; selectedSame: boolean }> = []
    const c = useDetailPanelState<Item>({
      onOpened: (item) => {
        seen.push({
          item,
          isOpen: c.isOpen.value,
          selectedSame: c.selectedItem.value === item,
        })
      },
    })
    const a = makeItem('A')
    const b = makeItem('B')
    c.show(a)
    c.show(b)
    expect(seen).toEqual([
      { item: a, isOpen: true, selectedSame: true },
      { item: b, isOpen: true, selectedSame: true },
    ])
    seen.length = 0
    c.close()
    expect(seen).toEqual([])
    c.dispose()
    c.show(makeItem('C'))
    expect(seen).toEqual([])
  })
})

// ============================================================================
// Part B：useResourceCRUD 最小依赖注入（要求 9~12）
// ============================================================================
describe('useResourceCRUD 最小依赖注入（要求 9~12）', () => {
  function makeCrud(
    detailPanel: DetailPanelStateController<Item>,
    overrides: Partial<ResourceCRUDConfig<Item>> = {},
  ) {
    const items = ref<Item[]>([])
    const crud = useResourceCRUD<Item>({
      items,
      onAdd: async () => null,
      onUpdate: async () => {},
      onDelete: async () => {},
      onLoad: async () => {},
      getItemName: (item) => item.name,
      itemType: '测试资源',
      detailPanel,
      ...overrides,
    })
    return { crud, items }
  }

  beforeEach(() => {
    vi.mocked(confirmService.confirm).mockReset()
    vi.mocked(confirmService.confirm).mockImplementation(async () => true)
  })

  it('9: showEdit 调用同一 controller.closeDetail（编辑打开、详情关闭）', () => {
    const c = useDetailPanelState<Item>()
    const { crud } = makeCrud(c)
    const item = makeItem('g1')
    c.show(item)
    expect(c.isOpen.value).toBe(true)
    const closeSpy = spyOnCloseDetail(c)
    crud.showEdit(item)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
    expect(crud.showEditDialog.value).toBe(true)
  })

  it('10: 删除成功调用同一 controller.closeDetail', async () => {
    vi.mocked(confirmService.confirm).mockResolvedValueOnce(true)
    const c = useDetailPanelState<Item>()
    const onDelete = vi.fn(async () => {})
    const { crud } = makeCrud(c, { onDelete })
    const item = makeItem('g1')
    c.show(item)
    const closeSpy = spyOnCloseDetail(c)
    await crud.deleteItem(item)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith('g1')
    expect(c.isOpen.value).toBe(false)
    expect(c.selectedItem.value).toBeNull()
  })

  it('11: 取消删除不关闭详情', async () => {
    vi.mocked(confirmService.confirm).mockResolvedValueOnce(false)
    const c = useDetailPanelState<Item>()
    const onDelete = vi.fn(async () => {})
    const { crud } = makeCrud(c, { onDelete })
    c.show(makeItem('g1'))
    await crud.deleteItem(makeItem('g1'))
    expect(onDelete).not.toHaveBeenCalled()
    expect(c.isOpen.value).toBe(true)
    expect(c.selectedItem.value).not.toBeNull()
  })

  it('12: 删除失败不关闭详情', async () => {
    vi.mocked(confirmService.confirm).mockResolvedValueOnce(true)
    const c = useDetailPanelState<Item>()
    const onDelete = vi.fn(async () => {
      throw new Error('delete boom')
    })
    const { crud } = makeCrud(c, { onDelete })
    c.show(makeItem('g1'))
    await crud.deleteItem(makeItem('g1'))
    expect(c.isOpen.value).toBe(true)
    expect(c.selectedItem.value).not.toBeNull()
  })
})

// ============================================================================
// Part C：createResourcePage 读取 controller.selectedItem（要求 13）
// ============================================================================
describe('createResourcePage（要求 13）', () => {
  it('13: itemStats/itemActions 读取 controller.selectedItem，且详情 refs/方法同一引用', () => {
    const items = ref<Item[]>([])
    const filteredItems = ref<Item[]>([])
    const searchQuery = ref('')
    const sortBy = ref('')
    const c = useDetailPanelState<Item>()
    const page = createResourcePage<Item>({
      pageConfig: { pageType: 'games', itemType: '游戏' },
      items,
      filteredItems,
      searchQuery,
      sortBy,
      crudConfig: {
        items,
        onAdd: async () => null,
        onUpdate: async () => {},
        onDelete: async () => {},
        onLoad: async () => {},
        getItemName: (item) => item.name,
        itemType: '游戏',
      },
      detailPanel: c,
      contextMenuItems: [],
      contextMenuHandlers: {},
      emptyState: { icon: '', title: '', description: '', buttonText: '', buttonAction: '' },
      toolbar: { addButtonText: '添加', sortOptions: [] },
      getStats: (item) => [{ label: '名称', value: item.name }],
      getActions: (item) => [{ key: 'edit', icon: '', label: '编辑' }],
    })
    expect(page.itemStats.value).toEqual([])
    expect(page.itemActions.value).toEqual([])
    const item = makeItem('g1')
    c.show(item)
    expect(page.itemStats.value).toEqual([{ label: '名称', value: 'item-g1' }])
    expect(page.itemActions.value).toEqual([{ key: 'edit', icon: '', label: '编辑' }])
    expect(page.showDetailDialog).toBe(c.isOpen)
    expect(page.selectedItem).toBe(c.selectedItem)
    expect(page.showDetail).toBe(c.showDetail)
    expect(page.closeDetail).toBe(c.closeDetail)
    c.close()
    expect(page.itemStats.value).toEqual([])
    expect(page.itemActions.value).toEqual([])
  })
})

// ============================================================================
// Part D：真实 GenericResourceView 集成（要求 14~21、25）
// ============================================================================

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

function gameRow(id: string, name: string): unknown {
  return { id, name, resourceType: 'game', resourcePath: 'D:\\g\\' + id + '.exe', tags: [], isFavorite: false }
}

function primitiveId(item: unknown): string {
  if (item === null || typeof item !== 'object') return String(item ?? '')
  const raw = (item as Record<string, unknown>)['id']
  if (raw !== null && typeof raw === 'object' && 'value' in raw) {
    return String((raw as { value: unknown }).value)
  }
  return String(raw ?? '')
}

function savedRightPreference(settings: Record<string, unknown>): unknown {
  const layouts = settings[WORKSPACE_LAYOUT_SETTINGS_KEY]
  if (layouts === null || typeof layouts !== 'object') return undefined
  const surface = Reflect.get(layouts, WORKSPACE_PANEL_SURFACE_KEY)
  if (surface === null || typeof surface !== 'object') return undefined
  return Reflect.get(surface, 'rightOpen')
}

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>
type FolderListFn = (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type FolderChildrenFn = (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
type SqliteGetPageDataFn = (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type SqliteGetSettingsFn = () => Promise<{ ok: boolean; settings?: Record<string, unknown> }>
type SettingsPatch =
  | { op: 'set'; path: string[]; value: unknown }
  | { op: 'delete'; path: string[] }
type SqlitePatchSettingsFn = (operations: SettingsPatch[], defaults?: Record<string, unknown>) =>
  Promise<{ ok: boolean; settings?: Record<string, unknown> }>
type SqliteSaveSettingsFn = (settings: Record<string, unknown>) => Promise<{ ok: boolean }>
type OkBooleanFn = (input: unknown) => Promise<{ ok: boolean }>
type ActivityAddFn = (input: { resourceId: string; resourceType: string; pageId: string; action: string }) => Promise<{ ok: boolean; data?: { id?: string; skipped?: boolean } }>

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
  sqlitePatchSettings: Mock<SqlitePatchSettingsFn>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  activityAdd: Mock<ActivityAddFn>
  recommendQuery: Mock<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>
}

interface GrvMountOptions {
  resourceType?: string
  folderWindowScope?: { folderId: string; pageId: string } | null
  pageData?: unknown[]
  folderChildrenImpl?: FolderChildrenFn
  folderListImpl?: FolderListFn
  deepLinkQuery?: Record<string, string>
  initialRightPreference?: boolean
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
  router: Router
  savedSettings: () => Record<string, unknown>
}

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

function makeReadJsonFile(extra?: (filePath: string) => { success: boolean; data?: unknown; error?: string } | null): ReadJsonFileFn {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: GAME_PAGE_CONFIG }
    }
    if (extra) {
      const hit = extra(filePath)
      if (hit) return hit
    }
    return { success: false, error: 'nf:' + filePath }
  }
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

const ownedFixtures: OwnedGrvFixture[] = []
const ownedSpyRestorers: Array<() => void> = []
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
  root.dataset.testid = 'round22c-owned-grv-root'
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

function spyOnCloseDetail(controller: DetailPanelStateController<Item>) {
  const spy = vi.spyOn(controller, 'closeDetail')
  ownedSpyRestorers.push(() => spy.mockRestore())
  return spy
}

async function mountGrv(opts: GrvMountOptions = {}): Promise<GrvMountResult> {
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
    readJsonFile: vi.fn<ReadJsonFileFn>(makeReadJsonFile()),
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
    sqliteGetSettings: vi.fn<SqliteGetSettingsFn>(async () => ({ ok: true, settings: savedSettings })),
    sqliteSaveSettings: vi.fn<SqliteSaveSettingsFn>(async (settings) => {
      savedSettings = settings
      return { ok: true }
    }),
    sqlitePatchSettings: vi.fn<SqlitePatchSettingsFn>(async operations => {
      const next = structuredClone(savedSettings)
      for (const operation of operations) {
        const [key, surface, field] = operation.path
        if (key !== WORKSPACE_LAYOUT_SETTINGS_KEY || surface !== WORKSPACE_PANEL_SURFACE_KEY ||
            !field || operation.path.length !== 3) return { ok: false }
        const layouts = next[key] as Record<string, Record<string, unknown>>
        const preference = layouts[surface] ??= {}
        if (operation.op === 'set') preference[field] = operation.value
        else delete preference[field]
      }
      savedSettings = next
      return { ok: true, settings: savedSettings }
    }),
    sqliteSavePageResources: vi.fn<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>(async () => ({ ok: true })),
    checkFileExists: vi.fn<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn<(callback: (payload: unknown) => void) => () => void>(() => () => {}),
    activityAdd: vi.fn<ActivityAddFn>(async () => ({ ok: true, data: { id: 'a1' } })),
    recommendQuery: vi.fn<(input: unknown) => Promise<{ ok: boolean; data?: unknown; message?: string }>>(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  const fixture = ownGrvFixture(api)
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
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
      { path: '/games', name: 'games', component: { template: '<div />' } },
    ],
  })
  await router.push(opts.deepLinkQuery ? { name: 'games', query: opts.deepLinkQuery } : { name: 'games' })
  await router.isReady()
  const props: Record<string, unknown> = { resourceType: opts.resourceType ?? 'Game' }
  if (opts.folderWindowScope !== undefined) props.folderWindowScope = opts.folderWindowScope
  const wrapper = mount(GRV, {
    props,
    global: { plugins: [captureAppPlugin(fixture), pinia, router, i18nTest], stubs: GRV_STUBS },
    attachTo: fixture.root,
  })
  fixture.wrapper = wrapper
  await vi.waitFor(() => {
    if (opts.folderWindowScope) expect(api.folderChildren).toHaveBeenCalled()
    else expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return {
    w: wrapper,
    api,
    router,
    savedSettings: () => savedSettings,
  }
}

interface HydratedItemView {
  id: { value: string } | string
  name: { value: string } | string
  resourceType: { value: string } | string
}

interface GrvVm extends ComponentPublicInstance {
  showDetailDialog: boolean
  selectedItem: unknown
  workspaceRightOpen: boolean
  onRightPanelToggle: (open: boolean) => void
  items: HydratedItemView[]
}

beforeEach(() => {
  ownedFixtures.length = 0
  ownedSpyRestorers.length = 0
  languageSnapshot = captureLanguageSnapshot()
})

afterEach(async () => {
  const failures: CleanupFailure[] = []
  for (const fixture of [...ownedFixtures].reverse()) {
    await attemptAsyncCleanup('release owned GRV fixture', () => releaseGrvFixture(fixture), failures)
  }
  ownedFixtures.length = 0
  for (const restoreSpy of [...ownedSpyRestorers].reverse()) {
    attemptCleanup('restore owned controller spy', restoreSpy, failures)
  }
  ownedSpyRestorers.length = 0
  attemptCleanup('reset mocked confirm function', () => {
    vi.mocked(confirmService.confirm).mockReset()
    vi.mocked(confirmService.confirm).mockImplementation(async () => true)
  }, failures)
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
  throwCleanupFailures('C8 test cleanup failed', failures)
})

describe('真实 GRV 集成：详情打开/关闭与右栏单向契约（要求 14~21、25）', () => {
  beforeAll(async () => {
    // Warm the renderer transform outside the behavior timeout. Each fixture still
    // resets modules and mounts with its own controlled bridge and locale state.
    vi.stubGlobal('electronAPI', undefined)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('NETWORK_DISABLED_IN_TEST')))
    try {
      await import('../components/MyhubResourceView.vue')
    } finally {
      vi.unstubAllGlobals()
    }
  }, 15000)

  it('14: 真实 GRV 普通资源卡点击打开详情（进入同一 controller 状态）', async () => {
    const { w, api } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    await flushPromises()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.selectedItem).not.toBeNull()
    expect(primitiveId(vm.selectedItem)).toBe('g1')
    expect(vm.selectedItem).toBe(vm.items[0])
    expect(api.activityAdd).toHaveBeenCalled()
  })

  it('15: 真实深链打开正确资源（进入同一 controller）', async () => {
    const { w, api } = await mountGrv({
      pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')],
      deepLinkQuery: { resourceId: 'g2', resourceType: 'game', pageId: 'games' },
    })
    const vm = w.vm as GrvVm
    await vi.waitFor(() => {
      expect(vm.showDetailDialog).toBe(true)
    }, { timeout: 5000, interval: 20 })
    expect(primitiveId(vm.selectedItem)).toBe('g2')
    expect(vm.selectedItem).toBe(vm.items[1])
    await vi.waitFor(() => {
      const viewCalls = api.activityAdd.mock.calls.filter((c) => c[0]?.action === 'view')
      expect(viewCalls.length).toBeGreaterThan(0)
    }, { timeout: 5000, interval: 20 })
  })

  it('16: 默认关闭时 DetailPanel close 释放临时右栏请求', async () => {
    const { w, api, savedSettings } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    expect(vm.workspaceRightOpen).toBe(false)
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.workspaceRightOpen).toBe(true)
    expect(savedRightPreference(savedSettings())).toBeUndefined()
    await w.find('.dp-close').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(false)
    expect(savedRightPreference(savedSettings())).toBeUndefined()
    expect(api.sqliteSaveSettings).not.toHaveBeenCalled()
    expect(api.sqlitePatchSettings).not.toHaveBeenCalled()
  })

  it('16a: 明确打开偏好在详情关闭后保留右栏空态', async () => {
    const { w, api, savedSettings } = await mountGrv({ pageData: [gameRow('g-open', 'Open preference')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    expect(vm.workspaceRightOpen).toBe(false)
    vm.onRightPanelToggle(true)
    await vi.waitFor(() => {
      expect(savedRightPreference(savedSettings())).toBe(true)
    }, { timeout: 5000, interval: 20 })
    expect(vm.workspaceRightOpen).toBe(true)
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.workspaceRightOpen).toBe(true)
    await w.find('.dp-close').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    expect(vm.workspaceRightOpen).toBe(true)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expect(savedRightPreference(savedSettings())).toBe(true)
    expect(api.sqlitePatchSettings).toHaveBeenCalledTimes(1)
  })

  it('17: onRightPanelToggle(false) 同时关闭右栏和详情', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    vm.onRightPanelToggle(false)
    await w.vm.$nextTick()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
  })

  it('18: ESC/遮罩路径（shell update:right-open=false）保持相同行为', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    expect(vm.showDetailDialog).toBe(true)
    await w.find('.shell-close').trigger('click')
    await w.vm.$nextTick()
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
  })

  it('19: onRightPanelToggle(true) 只开右栏，不创建详情/选中项', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    vm.onRightPanelToggle(true)
    await w.vm.$nextTick()
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
  })

  it('20: activity 在 showDetail 状态提交之后发起', async () => {
    const { w, api } = await mountGrv({ pageData: [gameRow('a1', 'A1')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    let detailOpenWhenActivityFired: boolean | null = null
    api.activityAdd.mockImplementation(async () => {
      detailOpenWhenActivityFired = vm.showDetailDialog
      return { ok: true, data: { id: 'a1' } }
    })
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    await flushPromises()
    expect(detailOpenWhenActivityFired).toBe(true)
    expect(vm.showDetailDialog).toBe(true)
  })

  it('21: activity 失败不回滚详情', async () => {
    const { w, api } = await mountGrv({ pageData: [gameRow('a2', 'A2')] })
    const vm = w.vm as GrvVm
    await flushPromises()
    api.activityAdd.mockRejectedValueOnce(new Error('activity boom'))
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    expect(vm.showDetailDialog).toBe(true)
    expect(vm.selectedItem).not.toBeNull()
    expect(primitiveId(vm.selectedItem)).toBe('a2')
  })

  it('25: 文件夹窗口 recommendation context 仍为 null，不发推荐请求', async () => {
    const { w, api } = await mountGrv({
      folderWindowScope: { folderId: 'f1', pageId: 'games' },
      folderChildrenImpl: async () => ({ ok: true, data: [gameRow('r1', 'R1')] }),
    })
    const vm = w.vm as GrvVm
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await w.vm.$nextTick()
    await flushPromises()
    expect(vm.showDetailDialog).toBe(true)
    expect(api.recommendQuery).not.toHaveBeenCalled()
    expect(w.find('.stub-rec').exists()).toBe(false)
  })
})

// ============================================================================
// Part E：源码所有权门禁（要求 22~28）
// ============================================================================
describe('源码所有权门禁（Round 22C8）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
  const actionSource = readFileSync(resolve(process.cwd(), 'src/components/myhub-resource-view/useMyhubResourceActionDispatch.ts'), 'utf8')
  const crudSource = readFileSync(resolve(process.cwd(), 'src/composables/useResourceCRUD.ts'), 'utf8')
  const pageSource = readFileSync(resolve(process.cwd(), 'src/composables/createResourcePage.ts'), 'utf8')
  const controllerSource = readFileSync(resolve(process.cwd(), 'src/composables/useDetailPanelState.ts'), 'utf8')

  // Round 22C8 Fix1：唯一所有权门禁正则。单词边界必须是真实反斜杠 + 小写 b
  // （文件字节 0x5C 0x62），不得是退格控制字符（U+0008）——退格会使门禁对真实
  // 违规声明 `const selectedItem = ref(...)` / `const showDetailDialog = ref(...)`
  // 返回 false，形成确定性假阴性。
  // 门禁正则保留 \b 后追加 `= ref( / = shallowRef(` 限定：命中“重新定义详情状态 ref”
  // 的违规类，但不误命中 GRV 合法的派生局部变量 `const selectedItem = resourcePage.selectedItem.value`
  // （GRV 4080/4097/4148 行，读取 controller.selectedItem，已通过 Codex 生产审查）。
  const VIOLATION_SELECTED_ITEM = /const selectedItem\b\s*=\s*(?:ref|shallowRef)\s*(?:<[^>]*>)?\s*\(/
  const VIOLATION_SHOW_DETAIL_DIALOG = /const showDetailDialog\b\s*=\s*(?:ref|shallowRef)\s*(?:<[^>]*>)?\s*\(/

  it('22: showDetailModal 不再是第二个可写 truth（只读 computed 适配同一 controller）', () => {
    expect(grvSource).not.toContain('const showDetailModal = ref')
    expect(grvSource).toContain('const showDetailModal = computed(() => detailPanel.showDetailDialog.value)')
    expect(controllerSource).toContain('const isOpen = ref(false)')
    expect(controllerSource).toContain('showDetailDialog: isOpen')
    expect(controllerSource).toContain('showDetail: show')
    expect(controllerSource).toContain('closeDetail: close')
  })

  it('23: useResourceCRUD 不再定义详情 refs/方法', () => {
    expect(crudSource).not.toContain('const showDetailDialog')
    expect(crudSource).not.toMatch(VIOLATION_SELECTED_ITEM)
    expect(crudSource).not.toContain('const showDetail =')
    expect(crudSource).not.toContain('const closeDetail =')
    expect(crudSource).toMatch(/detailPanel\??\.closeDetail\(\)/)
  })

  it('24: GRV 不再用 watcher 同步 showDetailDialog→showDetailModal', () => {
    expect(grvSource).not.toContain('showDetailModal.value = showDetail')
    expect(grvSource).not.toMatch(/watch\(\s*\(\s*\)\s*=>\s*resourcePage\.showDetailDialog\.value/)
    expect(grvSource).not.toMatch(VIOLATION_SHOW_DETAIL_DIALOG)
    expect(grvSource).not.toMatch(VIOLATION_SELECTED_ITEM)
  })

  it('26: media-group 状态没有被迁移进详情控制器', () => {
    expect(controllerSource).not.toMatch(/mediaGroup|MediaGroup|showGroupDetailPanel|selectedGroup/i)
  })

  it('27: C6 resource collection 所有权与 dispose 不回归', () => {
    const collectionSource = readFileSync(resolve(process.cwd(), 'src/composables/useResourceCollection.ts'), 'utf8')
    expect(grvSource).toContain('collection.dispose()')
    expect(grvSource).toContain('const collection = useResourceCollection<BaseResources>(')
    expect(grvSource).toContain('await collection.loadData(pageId)')
    expect(grvSource).toContain('await collection.loadScoped(scope.folderId)')
    expect(collectionSource).toContain('sqliteGetPageData')
    expect(collectionSource).toContain('folderChildren')
  })

  it('28: StorageBinding/ResourceActionHandlers/resolvedPath 守卫不降低', () => {
    expect(controllerSource).not.toMatch(/resolvedPath|StorageBinding|ResourceActionHandlers/i)
    expect(grvSource).toContain("import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'")
    expect(actionSource).toContain('closeDetail: () => {')
    expect(crudSource).not.toMatch(/resolvedPath|StorageBinding/i)
  })

  it('28b: 注入链显式引用同一 controller（GRV→createResourcePage→CRUD）', () => {
    expect(grvSource).toContain("import { useDetailPanelState } from '../composables/useDetailPanelState'")
    expect(grvSource).toContain('const detailPanel = useDetailPanelState<unknown>()')
    expect(grvSource).not.toContain('setWorkspaceRightOpen(true)')
    expect(grvSource).toContain("const rightContextOwner = computed<'group-management' | 'resource-detail' | 'folder-recommendations' | null>(() => {")
    expect(grvSource).toContain("if (showGroupDetailPanel.value && selectedGroup.value) return 'group-management'")
    expect(grvSource).toContain("if (detailPanel.showDetailDialog.value && detailPanel.selectedItem.value) return 'resource-detail'")
    expect(grvSource).toContain("if (folderRecContext.value !== null) return 'folder-recommendations'")
    expect(grvSource).toMatch(/if \(previousOwner === null && owner !== null\)\s*(?:\{\s*)?requestWorkspacePanelOpen\('right'\)/)
    expect(grvSource).toContain("else if (previousOwner !== null && owner === null) releaseWorkspacePanelRequest('right')")
    expect(grvSource).toContain("if (rightContextOwner.value !== null) releaseWorkspacePanelRequest('right')")
    expect(grvSource).toContain('detailPanel: detailPanel,')
    expect(grvSource).toContain('detailPanel.dispose()')
    expect(grvSource).toContain('detailPanel.closeDetail()')
    expect(pageSource).toContain('...detailPanel,')
    expect(pageSource).toContain('detailPanel.selectedItem.value')
    expect(pageSource).toContain('useResourceCRUD({ ...crudConfig, detailPanel })')
  })

  it('22c: 唯一所有权正则命中真实违规声明，且不误匹配相似长名称（Fix1 反例）', () => {
    // 单词边界为真实反斜杠 + b（0x5C 0x62）：必须命中真实违规声明
    // （Fix1 前 U+0008 退格正会对 const selectedItem = ref(null) 返回 false，形成假阴性）
    expect(/const selectedItem\b/.test('const selectedItem = ref(null)')).toBe(true)
    expect(/const showDetailDialog\b/.test('const showDetailDialog = ref(false)')).toBe(true)
    // 相似长名称不得误命中（\b 区分变量名结尾）
    expect(/const selectedItem\b/.test('const selectedItems = ref(new Set())')).toBe(false)
    expect(/const showDetailDialog\b/.test('const showDetailDialogValue = ref(0)')).toBe(false)
    expect(/const selectedItem\b/.test('const selectedItemFoo = ref(null)')).toBe(false)
    // 门禁正则（追加 = ref( / = shallowRef( 限定）同样命中“重新定义详情状态 ref”违规类
    expect(VIOLATION_SELECTED_ITEM.test('const selectedItem = ref(null)')).toBe(true)
    expect(VIOLATION_SELECTED_ITEM.test('const selectedItem = shallowRef<unknown | null>(null)')).toBe(true)
    expect(VIOLATION_SHOW_DETAIL_DIALOG.test('const showDetailDialog = ref(false)')).toBe(true)
    // 门禁正则不误命中 GRV 合法的派生局部变量（读取 controller.selectedItem）与相似长名称
    expect(VIOLATION_SELECTED_ITEM.test('const selectedItem = resourcePage.selectedItem.value')).toBe(false)
    expect(VIOLATION_SELECTED_ITEM.test('const selectedItems = ref(new Set())')).toBe(false)
    expect(VIOLATION_SHOW_DETAIL_DIALOG.test('const showDetailDialogValue = ref(0)')).toBe(false)
  })

  it('22d: 本测试文件不含除 tab/LF/CR 外任何 C0 控制字符（Fix1 门禁）', () => {
    const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/round22c8-detail-panel-state.spec.ts'), 'utf8')
    const bad: Array<{ index: number; code: number }> = []
    for (let i = 0; i < selfSource.length; i++) {
      const code = selfSource.charCodeAt(i)
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
        bad.push({ index: i, code })
      }
    }
    expect(bad).toEqual([])
  })
})
