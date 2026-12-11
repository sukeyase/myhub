/**
 * Round 23｜可见浮层右栏关闭入口真实集成回归（next）
 *
 * 范围：挂载真实 GenericResourceView + 真实 AdaptiveWorkspaceShell（不 stub 这两者），
 * 只把外部服务/IPC 换成内存替身（readJsonFile、writeJsonFile、folder 系列、sqlite 系列、mediaGroup 系列
 * 全部是 vi.fn 内存实现），用真实 DOM 点击验证右栏关闭入口的消费者契约。
 * 不复制生产关闭 handler，不 DOM click 生产逻辑，不强制 style。
 *
 * 报告与实际右关闭调用差异（只读记录；冻结工具本批未执行、未修改）：
 * - 报告 deepseek-tasks/results/deepseek-visible-overlay-control-report.md:40（“最小修复”第 7 条）
 *   声称“右关闭保持 [data-testid="grv-right-close"] 详情关闭契约”。
 * - 实际冻结 wrapper deepseek-tasks/results/23-visual-runtime-evidence.cjs
 *   （SHA256 A3009BDA342CEF6789DAC52661C7132CF56B97CD379AEE9E8A92781FCF5DEAA1，与报告第 27 行后像一致）
 *   第 1111 行调用的是 `resourceCloseControlClick(cdp, runner, rightOpened, 'right', ...)`；
 *   其选择函数 `resolveResourceCloseControl`（同文件 :509-515）按当前真实状态在
 *   `.generic-resource-workspace .adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close`
 *   （:498-500 overlayCloseSelector('right')）与右 header toggle 之间选择，
 *   整条右关闭路径都不使用 `[data-testid="grv-right-close"]`。
 *   即 wrapper 的实际右关闭契约是“浮层关闭行按钮（800/1100）/ docked 右 toggle（1440）”，
 *   报告该句只描述了产品内右栏动作按钮，与 wrapper 实际调用不一致。
 * - 另一条冻结入口 green-resources-manager/scripts/round23-resource-accept.cjs
 *   （SHA256 585AEEFB9075992D594EF6129CB999E07D67648927216CBFBE2599ADDC7F72B2）
 *   在 :3210/:3215 对 docked 右栏使用 `[data-testid="grv-right-close"]`；该 runner 属冻结工具，
 *   本批不执行、不修改，仅在此记录其与 wrapper 的调用差异。
 *
 * 生产源码证据位置（本批白名单内，只读引用）：
 * - green-resources-manager/src/components/MyhubResourceView.vue:4-15
 *   （真实 shell 接线：:right-open="workspaceRightVisible"、:overlay-close-rail="true"、
 *   @update:right-open="onRightPanelToggle"）
 * - 同上 :247-279（右 slot 接收 shell 提供的 closePanel；ResourceContextPanel #actions 内
 *   data-testid="grv-right-close" 调用它；资源详情自身的 @close 仍单独关闭详情）
 * - 同上 :267-290（ResourceLibraryContextContent @close="closeDetail"：内部内容 close 只关详情）
 * - 同上 :360（无详情时的 .grv-right-panel-empty 空态）
 * - 同上 :5633-5645（onRightPanelToggle：先写 right=false 再 closeDetail，同一详情控制器）
 * - green-resources-manager/src/components/ui-shell/AdaptiveWorkspaceShell.vue:696-712
 *   （右 slot 的 closeRightPanelFromSlot 按 docked/overlay 申请对应回焦，再 emit update:rightOpen false）
 * - 同上 :985-993（右 slot 在 docked 与 overlay 下都收到 close-panel 回调）
 * - 同上 :11-29 / :62-67（共享组件默认 overlayCloseRail=false，仅 opt-in 且浮层打开才抑制旧 toggle）
 *
 * 安全边界：只挂载真实组件 + 内存 electronAPI/IPC 替身（readJsonFile、writeJsonFile、folder、sqlite、
 * mediaGroup 各方法均为 vi.fn 内存实现），不访问真实 SaveData/SQLite/文件系统；不复制生产关闭 handler，
 * 不 DOM click 生产逻辑、不强制 style；冻结 wrapper/runner 未执行、未修改。
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AdaptiveWorkspaceShell from '../components/ui-shell/AdaptiveWorkspaceShell.vue'
import enViews from '../locales/en/views.json'

// ---------------------------------------------------------------------------
// 复用既有安全测试设施：viewport 由 matchMedia 替身驱动（与 ui-framework/
// adaptive-workspace-shell.spec.ts 同一做法），不启动真实浏览器/Electron。
// ---------------------------------------------------------------------------

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

interface MediaHarness {
  removeEventListener: ReturnType<typeof vi.fn>
}

function installMatchMedia(width: number): MediaHarness {
  const listeners = new Map<string, Set<QueryListener>>()
  const removeEventListener = vi.fn((query: string, listener: QueryListener) => {
    listeners.get(query)?.delete(listener)
  })
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_type: string, listener: QueryListener) => set.add(listener),
      removeEventListener: (_type: string, listener: QueryListener) => removeEventListener(query, listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
  return { removeEventListener }
}

// ---------------------------------------------------------------------------
// 内存 IPC / 外部服务替身（零真实 SaveData、SQLite、文件系统访问）
// ---------------------------------------------------------------------------

const GAME_PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加' },
}

function makeReadJsonFile() {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: GAME_PAGE_CONFIG }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

function buildGrvApi(apiOverrides: Record<string, unknown>, pageData: unknown[]): Record<string, unknown> {
  const api: Record<string, unknown> = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: pageData })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    listFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: [] })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  Object.assign(api, apiOverrides)
  return api
}

function clearElectronApi(): void {
  Reflect.deleteProperty(window, 'electronAPI')
}

// ---------------------------------------------------------------------------
// 真实组件挂载：GRV + 真实 AdaptiveWorkspaceShell；只替换外部服务/IPC
// ---------------------------------------------------------------------------

/**
 * 叶子组件替身沿用既有 Part B 安全设施（round23-resource-library-context-shell-selection.spec.ts:325-364），
 * 但刻意不包含 AdaptiveWorkspaceShell：本 spec 必须挂载真实共享外壳。
 * DetailPanel 替身只上抛公开 close 事件（不复制任何生产关闭 handler）。
 */
const REAL_SHELL_GRV_STUBS: Record<string, unknown> = {
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot name="categories" /><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  BaseView: { template: '<div class="stub-base"><slot /></div>' },
  FunGrid: { template: '<div class="stub-grid"><slot /></div>' },
  MediaCard: { template: '<div class="stub-card" @click="$emit(\'click\')" />', emits: ['click'] },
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
  DetailPanel: {
    template: '<div class="dp-stub"><button class="dp-close" data-testid="dp-close" @click="$emit(\'close\')" /><slot /><slot name="extra" /></div>',
    emits: ['close'],
  },
  RecommendationSection: { template: '<div class="stub-rec" />' },
  ResourcesEditDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div class="stub-album" />' },
  ComicViewer: { template: '<div />' },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  FolderVideosGrid: { template: '<div class="stub-fvd" />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  GroupCreateDialog: { template: '<div />' },
  GroupMergeConfirmDialog: { template: '<div />' },
  GroupSplitDialog: { template: '<div />' },
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolveFn: (value: T) => void = () => {}
  let rejectFn: (reason?: unknown) => void = () => {}
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolveFn = resolvePromise
    rejectFn = rejectPromise
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

interface GrvVm {
  showDetailDialog: boolean
  selectedItem: unknown
  workspaceRightOpen: boolean
  workspaceLeftOpen: boolean
  workspaceLeftVisible: boolean
  onRightPanelToggle: (open: boolean) => void
  detailPages: string[]
  previewLoading: boolean
  previewError: string | null
}

function isGrvVm(value: unknown): value is GrvVm {
  if (value === null || typeof value !== 'object') return false
  return (
    'showDetailDialog' in value &&
    'selectedItem' in value &&
    'workspaceRightOpen' in value &&
    'workspaceLeftOpen' in value &&
    'onRightPanelToggle' in value &&
    'detailPages' in value
  )
}

function grvVm(wrapper: VueWrapper): GrvVm {
  const vm: unknown = wrapper.vm
  if (!isGrvVm(vm)) throw new Error('真实 GRV 实例缺少右栏/详情状态')
  return vm
}

function idOf(item: unknown): string {
  if (item === null || typeof item !== 'object') return ''
  const raw = Reflect.get(item, 'id')
  if (raw !== null && typeof raw === 'object') {
    const value = Reflect.get(raw, 'value')
    return typeof value === 'string' ? value : ''
  }
  return typeof raw === 'string' ? raw : ''
}

function gameRow(id: string, name: string): Record<string, unknown> {
  return { id, name, resourceType: 'game', resourcePath: 'D:/g/' + id + '.exe', tags: [], isFavorite: false }
}

interface Harness {
  w: VueWrapper
  api: Record<string, unknown>
  router: Router
  media: MediaHarness
}

let wrappers: VueWrapper[] = []

async function mountGrvAt(width: number, options: { pageData?: unknown[]; apiOverrides?: Record<string, unknown> } = {}): Promise<Harness> {
  const media = installMatchMedia(width)
  const api = buildGrvApi(options.apiOverrides ?? {}, options.pageData ?? [])
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const coordinator = await import('../composables/useBatchImportCoordinator')
  coordinator.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const { leftPanelLabel, rightPanelLabel } = enViews.resourceLibraryAggregate
  const i18nTest = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { views: { resourceLibraryAggregate: { leftPanelLabel, rightPanelLabel } } } },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
    ],
  })
  await router.push('/games')
  await router.isReady()
  const w = mount(GRV, {
    props: { resourceType: 'Game', folderWindowScope: null },
    global: { plugins: [pinia, i18nTest, router], stubs: REAL_SHELL_GRV_STUBS },
    attachTo: document.body,
  })
  wrappers.push(w)
  await vi.waitFor(() => {
    expect(api.sqliteGetPageData).toHaveBeenCalled()
  }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return { w, api, router, media }
}

async function clickCard(wrapper: VueWrapper, index: number): Promise<void> {
  const cards = wrapper.findAll('.stub-card')
  expect(cards.length).toBeGreaterThan(index)
  await cards[index].trigger('click')
  await flushPromises()
}

function expectShellViewport(wrapper: VueWrapper, mode: string): void {
  expect(wrapper.get('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe(mode)
}

function expectLeftPreserved(wrapper: VueWrapper): void {
  expect(grvVm(wrapper).workspaceLeftOpen).toBe(true)
  // The saved docked preference survives; narrow overlays require an explicit request.
  expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(grvVm(wrapper).workspaceLeftVisible)
}

function expectRightClosedWithDetailClosed(wrapper: VueWrapper): void {
  const vm = grvVm(wrapper)
  expect(vm.workspaceRightOpen).toBe(false)
  expect(vm.showDetailDialog).toBe(false)
  expect(vm.selectedItem).toBeNull()
  expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
  expect(wrapper.find('.resource-context-panel').exists()).toBe(false)
  expect(wrapper.find('[data-testid="grv-right-close"]').exists()).toBe(false)
}

const RIGHT_OVERLAY_CLOSE = '.adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close'
const RIGHT_TOGGLE = '.adaptive-workspace-shell__toggle--right'
const GRV_RIGHT_CLOSE = '[data-testid="grv-right-close"]'

beforeAll(async () => {
  // Prepare the cold SFC graph outside the first interaction's 5s deadline.
  // mountGrvAt still resets modules and creates fresh IPC and UI state per test.
  vi.stubGlobal('electronAPI', buildGrvApi({}, []))
  try {
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    await import('../components/MyhubResourceView.vue')
  } finally {
    vi.unstubAllGlobals()
  }
})

beforeEach(() => {
  wrappers = []
  document.body.innerHTML = ''
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    try {
      wrapper.unmount()
    } catch {
      /* 已在用例内卸载 */
    }
  }
  document.body.innerHTML = ''
  clearElectronApi()
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ===========================================================================
// 800px compact：真实浮层内部右关闭按钮
// ===========================================================================

describe('800 浮层内部右关闭按钮（真实 GRV + 真实 AdaptiveWorkspaceShell）', () => {
  it('真实点击右浮层关闭行按钮关闭右栏与同一详情，保持左栏状态', async () => {
    const { w } = await mountGrvAt(800, { pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] })
    await clickCard(w, 0)

    const opened = grvVm(w)
    expect(opened.showDetailDialog).toBe(true)
    expect(idOf(opened.selectedItem)).toBe('g1')
    expect(opened.workspaceRightOpen).toBe(true)
    expectLeftPreserved(w)
    expectShellViewport(w, 'compact')
    expect(w.get('.adaptive-workspace-shell__panel--right').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    // opt-in 浮层打开时旧 header toggle 已被产品抑制（wrapper 迁移的真实根因）
    expect(w.get(RIGHT_TOGGLE).attributes('hidden')).toBeDefined()
    expect(w.get(RIGHT_TOGGLE).attributes('inert')).toBeDefined()

    expect(w.find('.grv-right-context-panel > .resource-context-panel__header').exists()).toBe(false)
    expect(w.get('.grv-right-context-panel').attributes('aria-label')).toBeTruthy()
    expect(w.find(GRV_RIGHT_CLOSE).exists()).toBe(false)
    const closeControl = w.get(RIGHT_OVERLAY_CLOSE)
    expect(closeControl.attributes('aria-label')).toBe('Close Resource details')
    ;(closeControl.element as HTMLButtonElement).focus()
    await closeControl.trigger('click')
    await flushPromises()

    expectRightClosedWithDetailClosed(w)
    expectLeftPreserved(w)
    expect(document.activeElement).toBe(w.get(RIGHT_TOGGLE).element)
  })

  it('关闭后重开右栏不凭空恢复旧详情，重新选择资源可正常打开', async () => {
    const { w } = await mountGrvAt(800, { pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] })
    await clickCard(w, 0)
    await w.get(RIGHT_OVERLAY_CLOSE).trigger('click')
    await flushPromises()
    expectRightClosedWithDetailClosed(w)

    // 关闭后旧 header toggle 恢复为可用入口
    expect(w.get(RIGHT_TOGGLE).attributes('hidden')).toBeUndefined()
    expect(w.get(RIGHT_TOGGLE).attributes('inert')).toBeUndefined()
    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()

    const reopened = grvVm(w)
    expect(reopened.workspaceRightOpen).toBe(true)
    expect(reopened.showDetailDialog).toBe(false)
    expect(reopened.selectedItem).toBeNull()
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expect(w.find(RIGHT_OVERLAY_CLOSE).exists()).toBe(true)
    expectLeftPreserved(w)

    // 重新选择资源 → 正常打开同一详情链
    await clickCard(w, 1)
    const reselected = grvVm(w)
    expect(reselected.showDetailDialog).toBe(true)
    expect(idOf(reselected.selectedItem)).toBe('g2')
    expect(reselected.workspaceRightOpen).toBe(true)
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(w.find(GRV_RIGHT_CLOSE).exists()).toBe(false)
    expectLeftPreserved(w)
  })

  it('真实点击 grv-right-close 同样关闭右栏与同一详情（同一 onRightPanelToggle 契约）', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1')] })
    await clickCard(w, 0)
    expect(w.find(GRV_RIGHT_CLOSE).exists()).toBe(true)

    await w.get(GRV_RIGHT_CLOSE).trigger('click')
    await flushPromises()

    expectRightClosedWithDetailClosed(w)
    expectLeftPreserved(w)
  })

  it('切换到左浮层后关闭只作用于左栏，不误关右栏与当前详情', async () => {
    const { w } = await mountGrvAt(800, { pageData: [gameRow('g1', 'G1')] })
    await clickCard(w, 0)

    // Request the other existing panel; the right preference and detail stay intact.
    w.findComponent({ name: 'AdaptiveWorkspaceShell' }).vm.$emit('update:leftOpen', true)
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    await w.get('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close').trigger('click')
    await flushPromises()

    const vm = grvVm(w)
    expect(vm.workspaceLeftOpen).toBe(false)
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    // 右栏与同一详情不受左侧关闭影响
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.showDetailDialog).toBe(true)
    expect(idOf(vm.selectedItem)).toBe('g1')
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(w.find(RIGHT_OVERLAY_CLOSE).exists()).toBe(true)
    expect(w.find(GRV_RIGHT_CLOSE).exists()).toBe(false)
  })
})

// ===========================================================================
// 1440px desktop docked：真实右 header toggle
// ===========================================================================

describe('1440 docked 右 toggle（真实 GRV + 真实 AdaptiveWorkspaceShell）', () => {
  it('真实点击 docked 右 toggle 关闭右栏与同一详情，保持左栏状态', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] })
    await clickCard(w, 0)

    const opened = grvVm(w)
    expect(opened.showDetailDialog).toBe(true)
    expect(idOf(opened.selectedItem)).toBe('g1')
    expect(opened.workspaceRightOpen).toBe(true)
    expectLeftPreserved(w)
    expectShellViewport(w, 'desktop')
    expect(w.get('.adaptive-workspace-shell__panel--right').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
    // docked 没有浮层关闭行，右 toggle 就是 wrapper 记录的真实关闭入口
    expect(w.find(RIGHT_OVERLAY_CLOSE).exists()).toBe(false)
    expect(w.get(RIGHT_TOGGLE).attributes('hidden')).toBeUndefined()

    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()

    expectRightClosedWithDetailClosed(w)
    expectLeftPreserved(w)
  })

  it('关闭后重开右栏不凭空恢复旧详情，重新选择资源可正常打开', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] })
    await clickCard(w, 0)
    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()
    expectRightClosedWithDetailClosed(w)

    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()

    const reopened = grvVm(w)
    expect(reopened.workspaceRightOpen).toBe(true)
    expect(reopened.showDetailDialog).toBe(false)
    expect(reopened.selectedItem).toBeNull()
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expectLeftPreserved(w)

    await clickCard(w, 1)
    const reselected = grvVm(w)
    expect(reselected.showDetailDialog).toBe(true)
    expect(idOf(reselected.selectedItem)).toBe('g2')
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expectLeftPreserved(w)
  })

  it('docked close retains a single focusable native button and keyboard-generated click semantics', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1')] })
    await clickCard(w, 0)
    expect(w.findAll(GRV_RIGHT_CLOSE)).toHaveLength(1)
    expect(w.find(RIGHT_OVERLAY_CLOSE).exists()).toBe(false)
    const close = w.get<HTMLButtonElement>(GRV_RIGHT_CLOSE)
    expect(close.element.tagName).toBe('BUTTON')
    expect(close.attributes('type')).toBe('button')
    expect(close.attributes('aria-label')).toBeTruthy()
    expect(close.attributes('title')).toBe(close.attributes('aria-label'))
    expect(close.element.disabled).toBe(false)
    expect(close.element.tabIndex).toBe(0)
    close.element.focus()
    expect(document.activeElement).toBe(close.element)
    // Native Enter/Space dispatch a detail=0 click. Happy DOM cannot reproduce
    // browser key default actions; verify their resulting event is not filtered.
    await close.trigger('click', { detail: 0 })
    await flushPromises()
    expectRightClosedWithDetailClosed(w)
    expectLeftPreserved(w)
  })

  it('真实点击 docked 下的 grv-right-close 同样关闭右栏与同一详情', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1')] })
    await clickCard(w, 0)
    expect(w.find(GRV_RIGHT_CLOSE).exists()).toBe(true)

    await w.get(GRV_RIGHT_CLOSE).trigger('click')
    await flushPromises()

    expectRightClosedWithDetailClosed(w)
    expectLeftPreserved(w)
  })
})

// ===========================================================================
// 既有差异：内部内容 close 只关闭详情
// ===========================================================================

describe('内部内容 close 与右栏关闭的既有差异', () => {
  it('800 浮层下用户显式开栏后，DetailPanel close 只关闭详情，右栏保持打开显示空态，左栏不变', async () => {
    const { w } = await mountGrvAt(800, { pageData: [gameRow('g1', 'G1')] })

    // 只覆盖用户显式打开的场景，不把默认关闭状态下的临时详情请求当成已打开偏好。
    const beforeExplicitOpen = grvVm(w)
    expect(beforeExplicitOpen.workspaceRightOpen).toBe(false)
    expect(beforeExplicitOpen.showDetailDialog).toBe(false)
    expect(beforeExplicitOpen.selectedItem).toBeNull()
    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()
    const explicitlyOpened = grvVm(w)
    expect(explicitlyOpened.workspaceRightOpen).toBe(true)
    expect(explicitlyOpened.showDetailDialog).toBe(false)
    expect(explicitlyOpened.selectedItem).toBeNull()

    await clickCard(w, 0)
    expect(w.find('[data-testid="dp-close"]').exists()).toBe(true)

    await w.get('[data-testid="dp-close"]').trigger('click')
    await flushPromises()

    const vm = grvVm(w)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    // 差异保留：内部 close 不关闭右栏
    expect(vm.workspaceRightOpen).toBe(true)
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expect(w.find(RIGHT_OVERLAY_CLOSE).exists()).toBe(true)
    expectLeftPreserved(w)
  })

  it('1440 docked 下用户显式开栏后，DetailPanel close 同样只关闭详情，右栏与左栏保持', async () => {
    const { w } = await mountGrvAt(1440, { pageData: [gameRow('g1', 'G1')] })

    // 只覆盖用户显式打开的场景，不把默认关闭状态下的临时详情请求当成已打开偏好。
    const beforeExplicitOpen = grvVm(w)
    expect(beforeExplicitOpen.workspaceRightOpen).toBe(false)
    expect(beforeExplicitOpen.showDetailDialog).toBe(false)
    expect(beforeExplicitOpen.selectedItem).toBeNull()
    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()
    const explicitlyOpened = grvVm(w)
    expect(explicitlyOpened.workspaceRightOpen).toBe(true)
    expect(explicitlyOpened.showDetailDialog).toBe(false)
    expect(explicitlyOpened.selectedItem).toBeNull()

    await clickCard(w, 0)
    await w.get('[data-testid="dp-close"]').trigger('click')
    await flushPromises()

    const vm = grvVm(w)
    expect(vm.showDetailDialog).toBe(false)
    expect(vm.selectedItem).toBeNull()
    expect(vm.workspaceRightOpen).toBe(true)
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expectLeftPreserved(w)
  })
})

// ===========================================================================
// 关闭后的晚到异步结果 / 卸载清理
// ===========================================================================

describe('关闭后的晚到异步结果与卸载清理', () => {
  it('关闭右栏后晚到的预览结果不复活旧详情，重开右栏仍为空态', async () => {
    const pending: Array<Deferred<{ success: boolean; files?: string[] }>> = []
    const listImageFiles = vi.fn(async () => {
      const request = deferred<{ success: boolean; files?: string[] }>()
      pending.push(request)
      return request.promise
    })
    const { w } = await mountGrvAt(800, {
      pageData: [gameRow('g1', 'G1')],
      apiOverrides: { listImageFiles },
    })

    await clickCard(w, 0)
    await vi.waitFor(() => {
      expect(listImageFiles).toHaveBeenCalled()
    }, { timeout: 5000, interval: 20 })
    expect(grvVm(w).previewLoading).toBe(true)
    expect(pending.length).toBe(1)

    // 真实浮层关闭行关闭右栏 + 同一详情
    await w.get(RIGHT_OVERLAY_CLOSE).trigger('click')
    await flushPromises()
    expectRightClosedWithDetailClosed(w)

    // 晚到结果落地：不得复活旧详情、不得回填预览、不得产生错误态
    pending[0].resolve({ success: true, files: ['shot-1.png', 'shot-2.png'] })
    await flushPromises()
    await nextTick()

    const after = grvVm(w)
    expect(after.showDetailDialog).toBe(false)
    expect(after.selectedItem).toBeNull()
    expect(after.workspaceRightOpen).toBe(false)
    expect(after.detailPages).toEqual([])
    expect(after.previewLoading).toBe(false)
    expect(after.previewError).toBeNull()
    expect(w.find('.resource-context-panel').exists()).toBe(false)

    // 重开右栏仍为空态（不凭空恢复旧详情）
    await w.get(RIGHT_TOGGLE).trigger('click')
    await flushPromises()
    expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expectLeftPreserved(w)
  })

  it('卸载后晚到结果无任何写入，shell 键鼠与 media 监听成对移除', async () => {
    const pending: Array<Deferred<{ success: boolean; files?: string[] }>> = []
    const listImageFiles = vi.fn(async () => {
      const request = deferred<{ success: boolean; files?: string[] }>()
      pending.push(request)
      return request.promise
    })
    const { w, media } = await mountGrvAt(800, {
      pageData: [gameRow('g1', 'G1')],
      apiOverrides: { listImageFiles },
    })

    await clickCard(w, 0)
    await vi.waitFor(() => {
      expect(listImageFiles).toHaveBeenCalled()
    }, { timeout: 5000, interval: 20 })
    expect(pending.length).toBe(1)

    const removeWindowListener = vi.spyOn(window, 'removeEventListener')
    w.unmount()

    // 真实 shell 卸载：两个 media query 监听 + window keydown 监听成对移除
    expect(media.removeEventListener).toHaveBeenCalledTimes(2)
    expect(removeWindowListener).toHaveBeenCalledWith('keydown', expect.any(Function))

    pending[0].resolve({ success: true, files: ['late.png'] })
    await flushPromises()
    await nextTick()

    expect(document.querySelector('.resource-context-panel')).toBeNull()
    expect(document.querySelector('.grv-right-panel-empty')).toBeNull()
    expect(document.querySelector('.adaptive-workspace-shell')).toBeNull()
    expect(document.querySelector(GRV_RIGHT_CLOSE)).toBeNull()
  })
})

// ===========================================================================
// 共享组件默认 overlayCloseRail=false 的兼容行为
// ===========================================================================

describe('共享组件默认 overlayCloseRail=false 兼容行为', () => {
  it('默认消费者无浮层关闭行、不抑制旧 toggle、slot 结构不变、Escape 仍关两侧浮层', async () => {
    const media = installMatchMedia(700)
    const w = mount(AdaptiveWorkspaceShell, {
      props: { leftOpen: true, rightOpen: true },
      slots: {
        header: '<h1>Library</h1>',
        left: '<nav>Collections</nav>',
        main: '<article>Resources</article>',
        right: '<section>Details</section>',
      },
      attachTo: document.body,
    })
    wrappers.push(w)
    await nextTick()

    expectShellViewport(w, 'compact')
    expect(w.findAll('.adaptive-workspace-shell__overlay-close-row')).toHaveLength(0)
    expect(w.findAll('.adaptive-workspace-shell__overlay-close')).toHaveLength(0)
    // 默认消费者（未 opt-in）不抑制旧 header toggle
    expect(w.get('.adaptive-workspace-shell__toggle--left').attributes('hidden')).toBeUndefined()
    expect(w.get('.adaptive-workspace-shell__toggle--left').attributes('inert')).toBeUndefined()
    expect(w.get(RIGHT_TOGGLE).attributes('hidden')).toBeUndefined()
    expect(w.get(RIGHT_TOGGLE).attributes('inert')).toBeUndefined()
    // slot 仍是面板直接子节点（未插入关闭行/overlay-body 包装）
    expect(w.get('.adaptive-workspace-shell__panel--left nav').element.parentElement).toBe(
      w.get('.adaptive-workspace-shell__panel--left').element,
    )
    expect(w.get('.adaptive-workspace-shell__panel--right section').element.parentElement).toBe(
      w.get('.adaptive-workspace-shell__panel--right').element,
    )

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(w.emitted('update:leftOpen')).toEqual([[false]])
    expect(w.emitted('update:rightOpen')).toEqual([[false]])

    w.unmount()
    expect(media.removeEventListener).toHaveBeenCalledTimes(2)
  })

  it('GRV 是显式 opt-in 消费者（源码证据），浮层关闭行只在 opt-in 且对应浮层打开时渲染', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(source).toContain(':right-open="workspaceRightVisible"')
    expect(source).toContain(':overlay-close-rail="true"')
    expect(source).toContain('@update:right-open="onRightPanelToggle"')
    expect(source).toContain('data-testid="grv-right-close"')
    expect(source).toContain('<template #right="{ closePanel }">')
    expect(source).toContain('@click="closePanel"')
    expect(source).toContain('@close="closeDetail"')

    const shellSource = readFileSync(
      resolve(process.cwd(), 'src/components/ui-shell/AdaptiveWorkspaceShell.vue'),
      'utf8',
    )
    expect(shellSource).toContain('overlayCloseRail: false')
    expect(shellSource).toMatch(
      /v-if="leftOverlay && overlayCloseRail"[\s\S]*?adaptive-workspace-shell__overlay-close/,
    )
    expect(shellSource).toMatch(
      /v-if="rightOverlay && overlayCloseRail"[\s\S]*?adaptive-workspace-shell__overlay-close/,
    )
    expect(shellSource).toMatch(/function closeRightOverlay\(\)\s*\{[\s\S]*?emit\('update:rightOpen', false\)/)
    expect(shellSource).toContain(':close-panel="closeRightPanelFromSlot"')
    expect(shellSource).toMatch(/function closeRightPanelFromSlot\(\)\s*\{[\s\S]*?emit\('update:rightOpen', false\)/)
    expect(shellSource).toMatch(/function toggleRight\(\)\s*\{\s*emit\('update:rightOpen', !props\.rightOpen\)/)
  })
})
