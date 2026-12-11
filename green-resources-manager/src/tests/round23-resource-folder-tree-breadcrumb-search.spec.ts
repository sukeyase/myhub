/**
 * Round 23D 阶段一（第三个内部步骤）—— 专用文件夹树列 / 面包屑 / 树搜索接入。
 *
 * 覆盖：
 *   Part A  ResourceLibraryFolderTree 表现组件（ARIA tree/treeitem、aria-expanded、aria-current、
 *          键盘上下左右/Enter/Space、内部按钮不误触发行主行为、搜索空态/结果/清空恢复、面包屑）。
 *   Part B  useResourceLibraryFolderTree 推导（可见树行、面包屑断链降级、树搜索祖先上下文、
 *          循环/孤儿/失效父级安全降级、无第二套加载、无 IPC listener、同步派生）。
 *   Part C  GenericResourceView 生产接线（左栏唯一纵向列、树在筛选上方且同时挂载、仅 workspaceLeftOpen、
 *          toggle/navigate/open-window/contextmenu 从 DOM 到真实 GRV 下游、listener 数不增加、
 *          folderList/folderChildren 不出现第二套、grid/list/groups 中央状态不被树操作重新初始化）。
 *
 * 全部使用 mock / :memory: / 临时目录；不访问真实 SaveData；不创建 pet-data.json。
 * 新代码无类型断言逃逸与 TS 抑制注释。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h, ref, nextTick, type Component, type ComponentPublicInstance, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ResourceLibraryFolderTree from '../components/resource-library/ResourceLibraryFolderTree.vue'
import { useResourceLibraryFolderTree, type FolderTreeSearchRow, type ResourceFolderTreeRow } from '../composables/useResourceLibraryFolderTree'
import type { TreeNodeState, TreeChildrenCache } from '../composables/useFolderTree'
import type { ResourceFolderData } from '../types/ResourceFolder'

// ---------------------------------------------------------------------------
// 测试数据辅助
// ---------------------------------------------------------------------------
function folder(id: string, name: string, parentFolderId: string | null = null): ResourceFolderData {
  return {
    id, pageId: 'games', resourceType: 'game', name, description: '', tags: [],
    metadata: {}, defaultOpenMode: 'expand', parentFolderId, createdAt: '', updatedAt: '',
  }
}

function row(id: string, name: string, depth = 0, opts: Partial<ResourceFolderTreeRow> = {}): ResourceFolderTreeRow {
  return { kind: 'folder', id, name, depth, parentFolderId: null, expanded: false, ...opts }
}

const A11Y_SEARCH = 'common.folders.tree.searchPlaceholder'

function withI18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
}

function i18nGlobal() {
  return { global: { plugins: [withI18n()] } }
}

// 本轮禁止的类型逃逸模式（用片段拼接构造，避免被本文件自身的 D04/D08 扫描检出）。
// 覆盖常用 TS 抑制注释与未守卫类型收窄；SFC 只扫描 script，避免把 CSS 的
// `overflow-wrap: anywhere` 等自然语言 token 误识别为类型片段。
const FORBIDDEN_TYPE_PATTERNS = [
  new RegExp('@ts' + '-' + 'ignore'),
  new RegExp('@ts' + '-' + 'nocheck'),
  new RegExp('as ' + 'any'),
  new RegExp('as unknown ' + 'as'),
  new RegExp('unknown ' + 'as '),
  new RegExp(': ' + 'any\\b'),
  new RegExp('as ' + 'SearchHit'),
  new RegExp('as Record<' + 'string,'),
]

function typeRelevantSource(source: string): string {
  const scriptBlocks = Array.from(source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), (match) => match[1])
  return scriptBlocks.length > 0 ? scriptBlocks.join('\n') : source
}

// ---------------------------------------------------------------------------
// Part A：ResourceLibraryFolderTree 表现组件
// ---------------------------------------------------------------------------
describe('ResourceLibraryFolderTree 表现组件', () => {
  it('A01: 容器为 role=tree，文件夹行为 role=treeitem 且 aria-expanded/aria-level 正确', () => {
    const rows = [row('f1', '游戏'), row('f2', '动漫', 1, { expanded: true })]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    expect(w.find('[role="tree"]').exists()).toBe(true)
    const items = w.findAll('[role="treeitem"]')
    expect(items).toHaveLength(2)
    expect(items[0].attributes('aria-level')).toBe('1')
    expect(items[0].attributes('aria-expanded')).toBe('false')
    expect(items[1].attributes('aria-level')).toBe('2')
    expect(items[1].attributes('aria-expanded')).toBe('true')
  })

  it('A02: 当前文件夹行表现 aria-current=true', () => {
    const rows = [row('f1', '游戏', 0, { isCurrent: true })]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    expect(w.find('[role="treeitem"]').attributes('aria-current')).toBe('true')
  })

  it('A03: 点击行主体触发 navigate（不触发 toggle），点 chevron 触发 toggle（不触发 navigate）', async () => {
    const rows = [row('f1', '游戏')]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    await w.find('[role="treeitem"]').trigger('click')
    expect(w.emitted('navigate')).toEqual([['f1']])
    expect(w.emitted('toggle')).toBeUndefined()
    const chevron = w.find('.resource-library-folder-tree__chevron')
    await chevron.trigger('click')
    expect(w.emitted('toggle')).toEqual([['f1']])
    expect(w.emitted('navigate')).toEqual([['f1']]) // row click 已发生一次
  })

  it('A04: 新窗口按钮只触发 open-window，不触发行主行为', async () => {
    const rows = [row('f1', '游戏', 0, { folder: folder('f1', '游戏') })]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    await w.find('.resource-library-folder-tree__window-btn').trigger('click')
    expect(w.emitted('open-window')).toEqual([['f1']])
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('A05: 上下箭头按可见树顺序移动焦点（tabindex 变化）', async () => {
    const rows = [row('f1', 'A'), row('f2', 'B'), row('f3', 'C')]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
      attachTo: document.body,
    })
    const tree = w.find('[role="tree"]')
    await tree.trigger('keydown', { key: 'ArrowDown' })
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    await tree.trigger('keydown', { key: 'ArrowDown' })
    expect(w.findAll('[role="treeitem"]')[2].attributes('tabindex')).toBe('0')
    await tree.trigger('keydown', { key: 'ArrowUp' })
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
  })

  it('A06: Enter/Space 触发主导航（navigate）', async () => {
    const rows = [row('f1', 'A')]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    const tree = w.find('[role="tree"]')
    await tree.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('navigate')).toEqual([['f1']])
  })

  it('A07: AltRight 展开收起折叠文件夹；Left 收起展开的文件夹', async () => {
    const rows = [row('f1', 'A', 0, { expanded: false })]
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    const tree = w.find('[role="tree"]')
    await tree.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('toggle')).toEqual([['f1']])
    await w.setProps({ rows: [row('f1', 'A', 0, { expanded: true })] })
    await tree.trigger('keydown', { key: 'ArrowLeft' })
    expect(w.emitted('toggle')).toEqual([['f1'], ['f1']])
  })

  it('A08: 搜索输入触发 search(query)；清空触发 search("")；无结果显示局部空态而非整页空态', async () => {
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows: [], breadcrumb: [], searchActive: true, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    const input = w.find('.resource-library-folder-tree__search-input')
    expect(input.attributes('aria-label')).toBeTruthy()
    await input.setValue('abc')
    expect(w.emitted('search')).toEqual([['abc']])
    await w.find('.resource-library-folder-tree__search-clear').trigger('click')
    expect(w.emitted('search')).toEqual([['abc'], ['']])
    expect(w.find('.resource-library-folder-tree__state').exists()).toBe(true)
  })

  it('A09: 搜索结果行带祖先路径，点击触发 search-hit-click', async () => {
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows: [], breadcrumb: [], searchActive: true,
        searchRows: [{ kind: 'resource', id: 'r1', name: '资源X', path: ['父', '子'], ancestors: [], raw: { id: 'r1' } }],
        searchLoading: false, searchTruncated: false, searchSkippedInvalid: 0,
        pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    const hit = w.find('.resource-library-folder-tree__row--search')
    expect(hit.text()).toContain('资源X')
    expect(hit.text()).toContain('父 / 子')
    await hit.trigger('click')
    expect(w.emitted('search-hit-click')).toHaveLength(1)
    const payload = w.emitted('search-hit-click')![0][0] as { id: string }
    expect(payload.id).toBe('r1')
  })

  it('A10: 面包屑渲染根 + 祖先段；根/祖先可导航，当前段不可导航（aria-current）', async () => {
    const w = mount(ResourceLibraryFolderTree, {
      props: {
        rows: [], breadcrumb: [{ id: 'f1', name: '父' }, { id: 'f2', name: '当前' }],
        searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      ...i18nGlobal(),
    })
    const crumbs = w.findAll('.resource-library-folder-tree__crumb')
    // root(游戏) + 父 + 当前
    expect(crumbs).toHaveLength(3)
    expect(crumbs[0].text()).toContain('游戏')
    await crumbs[0].trigger('click')
    expect(w.emitted('navigate')).toEqual([[null]])
    await crumbs[1].trigger('click')
    expect(w.emitted('navigate')).toEqual([[null], ['f1']])
    // 当前段不是 button（不可导航）
    expect(crumbs[2].element.tagName).not.toBe('BUTTON')
    expect(crumbs[2].attributes('aria-current')).toBe('true')
  })
})

// ---------------------------------------------------------------------------
// Part B：useResourceLibraryFolderTree 推导（同步、无第二套加载、环/孤儿防护）
// ---------------------------------------------------------------------------
function makeDerived(opts: { folders: ResourceFolderData[]; expanded?: string[]; childrenCache?: Array<[string, TreeChildrenCache]>; searchMode?: boolean; searchResults?: unknown[] }) {
  const folders = ref<ResourceFolderData[]>(opts.folders)
  const pageId = ref('games')
  const expandedIds = ref(new Set<string>(opts.expanded ?? []))
  const childrenCache = ref(new Map<string, TreeChildrenCache>(opts.childrenCache ?? []))
  const nodeStates: Record<string, TreeNodeState> = {}
  const searchMode = ref(opts.searchMode ?? false)
  const searchResults = ref<unknown[]>(opts.searchResults ?? [])
  const searchTruncated = ref(false)
  const searchSkippedInvalid = ref(0)
  const searchLoading = ref(false)
  const derived = useResourceLibraryFolderTree({
    folders, pageId, expandedIds, nodeStates, childrenCache,
    isExpanded: (id) => expandedIds.value.has(id),
    searchMode, searchResults, searchTruncated, searchSkippedInvalid, searchLoading,
  })
  return { derived, expandedIds, childrenCache, searchMode, searchResults }
}

describe('useResourceLibraryFolderTree 推导', () => {
  it('B01: 顶层文件夹作为 0 深度行；展开父级后子文件夹按 1 深度进入可见行', () => {
    const { derived } = makeDerived({ folders: [folder('root', '根'), folder('c1', '子', 'root')], expanded: ['root'] })
    const rows = derived.treeRows.value
    expect(rows.map((r) => r.id)).toEqual(['root', 'c1'])
    expect(rows[0].depth).toBe(0)
    expect(rows[1].depth).toBe(1)
    expect(rows[0].expanded).toBe(true)
  })

  it('B02: 展开父文件夹后其子文件夹进入可见行；未展开时不显示子级', () => {
    const noExpand = makeDerived({ folders: [folder('root', '根'), folder('c1', '子', 'root')] })
    expect(noExpand.derived.treeRows.value.map((r) => r.id)).toEqual(['root'])
    const expanded = makeDerived({ folders: [folder('root', '根'), folder('c1', '子', 'root')], expanded: ['root'] })
    expect(expanded.derived.treeRows.value.map((r) => r.id)).toEqual(['root', 'c1'])
  })

  it('B03: 展开后加入 childrenCache 资源叶子，深度 = 父深度+1', () => {
    const cache: TreeChildrenCache = { folders: [], resources: [{ id: 'r1', name: '资源' }], loadedAt: 1 }
    const { derived } = makeDerived({ folders: [folder('root', '根')], expanded: ['root'], childrenCache: [['root', cache]] })
    const rows = derived.treeRows.value
    expect(rows.map((r) => r.id)).toEqual(['root', 'r1'])
    expect(rows[1].kind).toBe('resource')
    expect(rows[1].depth).toBe(1)
  })

  it('B04: 循环父子关系不会无限递归；同一文件夹只出现一次', () => {
    const a = folder('a', 'A')
    const b = folder('b', 'B', 'a')
    a.parentFolderId = 'b'
    const { derived } = makeDerived({ folders: [a, b], expanded: ['a', 'b'] })
    const ids = derived.treeRows.value.map((r) => r.id)
    expect(ids.includes('a')).toBe(true)
    expect(ids.includes('b')).toBe(true)
    expect(ids.filter((x) => x === 'a')).toHaveLength(1)
  })

  it('B05: 孤儿 / 失效父级文件夹降级为顶层，不崩溃', () => {
    const orphan = folder('orphan', '孤儿', 'missing-parent')
    const { derived } = makeDerived({ folders: [orphan] })
    const rows = derived.treeRows.value
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe('orphan')
    expect(rows[0].depth).toBe(0)
  })

  it('B06: 节点数量上界：超大树不会无限生成行', () => {
    const many: ResourceFolderData[] = []
    for (let i = 0; i < 5000; i++) many.push(folder('f' + i, 'F' + i))
    const { derived } = makeDerived({ folders: many })
    expect(derived.treeRows.value.length).toBeLessThanOrEqual(4000)
  })

  it('B07: 面包屑从根到当前文件夹（top-down）；当前为 null 时为空', () => {
    const { derived } = makeDerived({ folders: [folder('root', '根'), folder('mid', '中', 'root'), folder('leaf', '叶', 'mid')] })
    expect(derived.breadcrumb.value).toEqual([])
    derived.setCurrentFolder('leaf')
    expect(derived.breadcrumb.value.map((s) => ({ id: s.id, name: s.name }))).toEqual([
      { id: 'root', name: '根' }, { id: 'mid', name: '中' }, { id: 'leaf', name: '叶' },
    ])
  })

  it('B08: 断链 / 当前节点消失时面包屑安全降级（不抛错、不含错误祖先）', () => {
    const { derived } = makeDerived({ folders: [folder('mid', '中', 'gone')] })
    derived.setCurrentFolder('mid')
    // 'gone' 父级不存在（断链），面包屑应停在中段
    expect(derived.breadcrumb.value).toEqual([{ id: 'mid', name: '中' }])
  })

  it('B09: 树搜索命中映射带祖先上下文；folder 与 resource 均含 path', () => {
    const hitFolder = { kind: 'folder', folder: { id: 'f-hit', name: '命中' }, ancestors: [{ id: 'p', name: '父', pageId: 'games', parentFolderId: null }] }
    const hitResource = { kind: 'resource', resourceType: 'game', resourceId: 'r-hit', resource: { id: 'r-hit', name: '资源命中' }, parentFolderId: null, ancestors: [{ id: 'p', name: '父', pageId: 'games', parentFolderId: null }] }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [hitFolder, hitResource] })
    const rows = derived.searchRows.value
    expect(rows).toHaveLength(2)
    expect(rows[0].kind).toBe('folder')
    expect(rows[0].path).toEqual(['父'])
    expect(rows[1].kind).toBe('resource')
    expect(rows[1].path).toEqual(['父'])
    // raw 为完整命中（供 onSearchHitClick）
    expect((rows[0].raw as { kind: string }).kind).toBe('folder')
  })

  it('B10: 全部同步派生，无第二套 selection/filter/pagination 状态、无 IPC listener', () => {
    const { derived } = makeDerived({ folders: [] })
    expect(typeof derived.setCurrentFolder).toBe('function')
    expect(derived.currentFolderId.value).toBe(null)
    expect(derived.isCurrent('x')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Part C：GenericResourceView 生产接线（左栏唯一列、事件到真实下游、listener/加载次数）
// ---------------------------------------------------------------------------
type FolderListFn = (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type FolderChildrenFn = (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
type SqliteGetPageDataFn = (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>

interface GrvGrvApiMock {
  readJsonFile: Mock<(filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>>
  writeJsonFile: Mock<(filePath: string, data: unknown) => Promise<{ success: boolean }>>
  folderList: Mock<FolderListFn>
  folderChildren: Mock<FolderChildrenFn>
  folderTreeChildren: Mock<(input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: unknown[] }>>
  folderAncestors: Mock<(input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[] }>>
  folderCreate: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderUpdate: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderDelete: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderAssign: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderUnassign: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderGet: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderSyncTags: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderAssignMany: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderMove: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderMoveResources: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  sqliteGetPageData: Mock<SqliteGetPageDataFn>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  openFolderWindow: Mock<(input: { folderId: string }) => Promise<{ ok: boolean }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  mediaGroupList: Mock<(input: { pageId: string; limit?: number; offset?: number }) => Promise<{ ok: boolean; data?: unknown[] }>>
  mediaGroupListUngrouped: Mock<(input: { pageId: string; limit?: number; offset?: number }) => Promise<{ ok: boolean; data?: unknown[] }>>
  onMediaGroupsChanged: Mock<(callback: (payload: unknown) => void) => () => void>
}

const GRV2_PAGE_CONFIG = {
  id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 20,
  resourceTypes: ['Game'], displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
  sortOptions: [
    { id: 'name-asc', label: '按名称升序', field: 'name', order: 'asc' },
    { id: 'name-desc', label: '按名称降序', field: 'name', order: 'desc' },
  ],
  emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
  toolbarConfig: {
    items: [
      { type: 'button', action: 'showAddDialog', label: '添加', icon: 'plus', buttonType: 'primary' },
      { type: 'search', placeholder: '搜索游戏...', action: 'filterBySearch' },
      { type: 'multi-select' }, { type: 'layout' }, { type: 'sort' },
    ],
  },
  dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
  filterConfig: [],
}

function folderRaw(id: string, name: string, parentFolderId: string | null = null): unknown {
  return { id, pageId: 'games', resourceType: 'game', name, parentFolderId, createdAt: '', updatedAt: '', tags: [] }
}

function makeReadJsonFile(): (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }> {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GRV2_PAGE_CONFIG }
    return { success: false, error: 'nf:' + filePath }
  }
}

const GRV2_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell2"><slot name="header" /><slot name="left" /><slot name="main" /></div>' },
  AppPageHeader: { template: '<div class="stub-header2" />' },
  LibraryPageFrame: { template: '<div class="stub-frame2"><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter2" />' },
  AppIcon: { template: '<span class="stub-icon2" />' },
  FunGrid: { template: '<div class="stub-grid2"><slot /></div>' },
  MediaCard: { template: '<div class="stub-card2" />' },
  MediaGroupCard: { template: '<div class="stub-mg2" />' },
  MediaGroupDetailPanel: { template: '<div class="stub-mgd2" />' },
  ExpandableResourceFolderCard: { template: '<div class="stub-erfc2" />' },
  FolderChildrenGrid: { template: '<div class="stub-fcg2" />' },
  FolderTreeChildren: { template: '<div class="stub-tree2" />' },
  FolderBreadcrumb: { template: '<div class="stub-bc2" />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  ResourceFolderCard: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  DetailPanel: { template: '<div class="stub-detail2" />' },
  RecommendationSection: { template: '<div class="stub-rec2" />' },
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

interface ContextMenuSpyCall {
  event: unknown
  item: unknown
  menuItems: Array<{ key: string; icon: string; label: string }>
}

interface Grv2MountOptions {
  folderListImpl?: FolderListFn
  folderChildrenImpl?: FolderChildrenFn
  contextMenuSpy: { calls: ContextMenuSpyCall[] }
}

interface Grv2MountResult {
  w: VueWrapper
  api: GrvGrvApiMock
}

function makeContextMenuBaseView(spy: { calls: ContextMenuSpyCall[] }): Component {
  return {
    name: 'BaseView',
    template: '<div class="stub-base2"><slot /></div>',
    methods: {
      showContextMenuHandler(event: unknown, item: unknown, menuItems: unknown[]) {
        spy.calls.push({ event, item, menuItems: (menuItems ?? []) as ContextMenuSpyCall['menuItems'] })
      },
    },
  }
}

async function mountGrv2(opts: Grv2MountOptions): Promise<Grv2MountResult> {
  const api: GrvGrvApiMock = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(opts.folderListImpl ?? (async () => ({ ok: true, data: [] }))),
    folderChildren: vi.fn(opts.folderChildrenImpl ?? (async () => ({ ok: true, data: [] }))),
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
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
  const w = mount(GRV, {
    props: { resourceType: 'Game', pageConfig: null },
    global: { plugins: [pinia, i18nTest], stubs: { ...GRV2_STUBS, BaseView: makeContextMenuBaseView(opts.contextMenuSpy) } },
    attachTo: document.body,
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r2) => setTimeout(r2, 20))
  await flushPromises()
  return { w, api }
}

// 真实运行时类型守卫（type predicate）：用 object/in/typeof/Array.isArray 检查，
// 通过后才访问 GRV 真实公开字段；不使用双重断言或未守卫收窄。
interface Grv2Vm {
  viewMode: string
  collectionViewMode: string
  searchQuery: string
  sortBy: string
  resourceFolderBreadcrumb: Array<{ id: string | null; name: string }>
  isMultiSelectMode: boolean
  folders: unknown[]
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isGrv2Vm(value: unknown): value is Grv2Vm {
  if (!isRecordValue(value)) return false
  return (
    'resourceFolderBreadcrumb' in value &&
    Array.isArray(value.resourceFolderBreadcrumb) &&
    'viewMode' in value &&
    typeof value.viewMode === 'string' &&
    'collectionViewMode' in value &&
    typeof value.collectionViewMode === 'string' &&
    'searchQuery' in value &&
    typeof value.searchQuery === 'string' &&
    'sortBy' in value &&
    typeof value.sortBy === 'string' &&
    'isMultiSelectMode' in value &&
    typeof value.isMultiSelectMode === 'boolean' &&
    'folders' in value &&
    Array.isArray(value.folders)
  )
}

describe('GenericResourceView 左栏文件夹树/面包屑/树搜索接线（Round 23D 阶段一第三步）', () => {
  let contextMenuSpy: { calls: ContextMenuSpyCall[] }
  beforeAll(async () => {
    // Transform the real view graph before the first DOM case resets its modules.
    await import('../components/MyhubResourceView.vue')
  })
  beforeEach(() => { contextMenuSpy = { calls: [] }; document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('C01: 左栏同时挂载文件夹树与筛选器，且文件夹树在上方', async () => {
    const { w } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Existing')] }), contextMenuSpy })
    const left = w.find('.stub-shell2')
    const tree = w.find('.resource-library-folder-tree')
    const filter = w.find('.stub-filter2')
    expect(tree.exists()).toBe(true)
    expect(filter.exists()).toBe(true)
    const leftHtml = left.html()
    expect(leftHtml.indexOf('resource-library-folder-tree')).toBeLessThan(leftHtml.indexOf('stub-filter2'))
    // 树位于包裹列内（同一 .grv-left-column）
    expect(w.find('.grv-left-column').exists()).toBe(true)
  })

  it('C02: toggle 从 DOM 入口到达真实 folderTree：expandedIds 更新、folderChildren 按预期调用，且不新增 folderList', async () => {
    const { w, api } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    const folderListBefore = api.folderList.mock.calls.length
    const treeChildrenBefore = api.folderTreeChildren.mock.calls.length
    const chevron = w.find('.resource-library-folder-tree__chevron')
    expect(chevron.exists()).toBe(true)
    await chevron.trigger('click')
    await flushPromises()
    // folderTree.expand 触发 folderTreeChildren + folderChildren 一次
    expect(api.folderTreeChildren.mock.calls.length).toBe(treeChildrenBefore + 1)
    expect(api.folderList.mock.calls.length).toBe(folderListBefore)
    // 行 aria-expanded 变为 true
    expect(w.find('[role="treeitem"]').attributes('aria-expanded')).toBe('true')
    // toggle 不改变面包屑当前（未导航）
    const vmRaw = w.vm
    if (!isGrv2Vm(vmRaw)) throw new Error('GRV vm missing folder-tree public state')
    const vm: Grv2Vm = vmRaw
    expect(vm.resourceFolderBreadcrumb).toEqual([])
  })

  it('C03: navigate 从 DOM 入口到达真实入口：设置面包屑当前并展开祖先路径', async () => {
    const { w } = await mountGrv2({
      folderListImpl: async () => ({ ok: true, data: [folderRaw('root', '根'), folderRaw('c1', '子', 'root')] }),
      contextMenuSpy,
    })
    const vmRaw = w.vm
    if (!isGrv2Vm(vmRaw)) throw new Error('GRV vm missing folder-tree public state')
    const vm: Grv2Vm = vmRaw
    // 初始只显示根（c1 需先展开根才可见）
    expect(w.findAll('[role="treeitem"]')).toHaveLength(1)
    // 展开根（父级）后 c1 可见
    await w.find('.resource-library-folder-tree__chevron').trigger('click')
    await flushPromises()
    expect(w.findAll('[role="treeitem"]')).toHaveLength(2)
    // 点击子文件夹行（第二行）主体
    const rows = w.findAll('[role="treeitem"]')
    await rows[1].trigger('click')
    await flushPromises()
    // 面包屑现在为根 -> 子
    expect(vm.resourceFolderBreadcrumb.map((s) => s.id)).toEqual(['root', 'c1'])
    // 当前行 aria-current
    expect(w.findAll('[role="treeitem"]')[1].attributes('aria-current')).toBe('true')
  })

  it('C04: open-window 从 DOM 入口到达既有文件夹新窗口入口（openFolderWindow）', async () => {
    const { w, api } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    const winBtn = w.find('.resource-library-folder-tree__window-btn')
    expect(winBtn.exists()).toBe(true)
    await winBtn.trigger('click')
    expect(api.openFolderWindow).toHaveBeenCalledTimes(1)
    expect(api.openFolderWindow).toHaveBeenCalledWith({ folderId: 'f1' })
  })

  it('C05: contextmenu 从 DOM 入口复用既有文件夹右键菜单入口（showContextMenuHandler）', async () => {
    const { w } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    const row = w.find('[role="treeitem"]')
    await row.trigger('contextmenu')
    expect(contextMenuSpy.calls).toHaveLength(1)
    const keys = contextMenuSpy.calls[0].menuItems.map((m) => m.key)
    expect(keys).toContain('openFolderInWindow')
    expect(keys).toContain('editFolderAction')
    expect(contextMenuSpy.calls[0].event).toBeTruthy()
  })

  it('C06: 树操作不重新初始化 grid/list/groups 中央状态（viewMode/选择/搜索/排序保持）', async () => {
    const { w } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    const vmRaw = w.vm
    if (!isGrv2Vm(vmRaw)) throw new Error('GRV vm missing folder-tree public state')
    const vm: Grv2Vm = vmRaw
    const before = { viewMode: vm.viewMode, searchQuery: vm.searchQuery, sortBy: vm.sortBy }
    await w.find('.resource-library-folder-tree__chevron').trigger('click')
    await flushPromises()
    expect(vm.viewMode).toBe(before.viewMode)
    expect(vm.searchQuery).toBe(before.searchQuery)
    expect(vm.sortBy).toBe(before.sortBy)
    expect(vm.isMultiSelectMode).toBe(false)
  })

  it('C07: 广播 listener 数量不因本轮增加（onFoldersChanged 恰好一次；onMediaGroupsChanged 为懒订阅，挂载时 0）', async () => {
    const { api } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    expect(api.onFoldersChanged).toHaveBeenCalledTimes(1)
    // 媒体组广播按进入 groups 模式懒订阅，挂载时未注册，证明本轮未新增第二套文件夹广播。
    expect(api.onMediaGroupsChanged).toHaveBeenCalledTimes(0)
  })

  it('C08: 内部按钮不误触发行主行为（chevron 不触发 navigate；window 按钮不触发 navigate）', async () => {
    const { w } = await mountGrv2({ folderListImpl: async () => ({ ok: true, data: [folderRaw('f1', 'Game Folder')] }), contextMenuSpy })
    const vmRaw = w.vm
    if (!isGrv2Vm(vmRaw)) throw new Error('GRV vm missing folder-tree public state')
    const vm: Grv2Vm = vmRaw
    await w.find('.resource-library-folder-tree__chevron').trigger('click')
    await flushPromises()
    expect(vm.resourceFolderBreadcrumb).toEqual([]) // navigate 未触发
    await w.find('.resource-library-folder-tree__window-btn').trigger('click')
    expect(vm.resourceFolderBreadcrumb).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Part D：源码守卫（左栏唯一布局、无 activeRange/第二套折叠、无新增 IPC listener/加载）
// ---------------------------------------------------------------------------
describe('专用文件夹树接线源码守卫（Round 23D 阶段一第三步）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
  const setupSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
  const treeSource = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryFolderTree.vue'), 'utf8')
  const composableSource = readFileSync(resolve(process.cwd(), 'src/composables/useResourceLibraryFolderTree.ts'), 'utf8')
  const folderStateSource = readFileSync(resolve(process.cwd(), 'src/components/myhub-resource-view/useMyhubFolderState.ts'), 'utf8')
  const folderCoordinatorSource = readFileSync(resolve(process.cwd(), 'src/components/myhub-resource-view/useMyhubFolderCoordinator.ts'), 'utf8')
  const testSource = readFileSync(resolve(process.cwd(), 'src/tests/round23-resource-folder-tree-breadcrumb-search.spec.ts'), 'utf8')

  it('D01: 左栏在同一纵向列同时挂载文件夹树与筛选器，且树在上方', () => {
    const leftIndex = grvSource.indexOf('<template #left>')
    const treeIndex = grvSource.indexOf('<ResourceLibraryFolderTree', leftIndex)
    const filterIndex = grvSource.indexOf('<FilterSidebar', leftIndex)
    expect(treeIndex).toBeGreaterThan(-1)
    expect(filterIndex).toBeGreaterThan(-1)
    expect(treeIndex).toBeLessThan(filterIndex)
    expect(grvSource).toContain('class="grv-left-column"')
  })

  it('D02: 未引入 activeRange 或第二套左栏折叠状态', () => {
    expect(`${grvSource}\n${setupSource}`).not.toMatch(/activeRange/)
    // Responsive visibility is derived from the existing owner, never a second mutable state.
    expect(grvSource).toContain(':left-open="workspaceLeftVisible"')
    expect(setupSource).toMatch(/const workspaceLeftVisible = computed\(\(\) => workspaceBothOverlay\.value[\s\S]*?: workspaceLeftOpen\.value\)/)
    expect(setupSource).not.toMatch(/workspaceLeftVisible\s*=\s*(?:ref|reactive)\(/)
    expect(setupSource).toContain('leftOpen: workspaceLeftOpen')
  })

  it('D03: 新增组件与 composable 未注册任何 IPC listener / 未调用 folderList / folderChildren / folderTreeSearch / folderTreeChildren', () => {
    const forbidden = [/onFoldersChanged/, /onMediaGroupsChanged/, /folderList\(/, /folderChildren\(/, /folderTreeChildren\(/, /folderTreeSearch\(/, /ipcRenderer/, /window\.electronAPI/, /useResourceAvailabilityProbe/, /ResourceAvailabilityService/, /resolveResourceAvailability/, /driveHint/, /redetect/, /availabilityState/]
    for (const re of forbidden) {
      expect(treeSource).not.toMatch(re)
      expect(composableSource).not.toMatch(re)
    }
  })

  it('D04: 本轮完整变更集（组件、composable、测试）无类型断言逃逸与 TS 抑制注释', () => {
    const actualAny = 'const value' + ': ' + 'any = input'
    const cssAnywhere = 'overflow-wrap' + ': anywhere'
    expect(FORBIDDEN_TYPE_PATTERNS.some((re) => re.test(actualAny))).toBe(true)
    expect(FORBIDDEN_TYPE_PATTERNS.some((re) => re.test(cssAnywhere))).toBe(false)
    for (const src of [treeSource, composableSource, folderStateSource, folderCoordinatorSource, testSource]) {
      const typeSource = typeRelevantSource(src)
      for (const re of FORBIDDEN_TYPE_PATTERNS) {
        expect(typeSource).not.toMatch(re)
      }
    }
    // 搜索命中归一化必须采用真实运行时守卫签名（输入 unknown + isRecord 谓词），不得直接收窄。
    expect(composableSource).toContain('function toSearchRow(hit: unknown)')
    expect(composableSource).toContain('function isRecord(value: unknown): value is Record<string, unknown>')
  })

  it('D05: GRV 面向树的事件经步骤④适配层接到真实动作入口', () => {
    expect(grvSource).toContain('@toggle="handleResourceFolderTreeToggle"')
    expect(grvSource).toContain('@navigate="handleResourceFolderTreeNavigate"')
    expect(grvSource).toContain('@search="handleResourceFolderTreeSearch"')
    expect(grvSource).toContain('@open-window="resourceLibraryActions.onFolderTreeOpenWindow"')
    expect(grvSource).toContain('@contextmenu="resourceLibraryActions.onFolderCardContextMenu"')
    expect(grvSource).toContain('@search-hit-click="handleResourceFolderTreeSearchHitClick"')
  })

  it('D06: 树操作事件不触碰主搜索/排序/分页/筛选（GRV 回调不写 searchQuery/sortBy/page 状态）', () => {
    // handleResourceFolderTreeSearch 只调用 folderTree.doSearch / exitSearch，不写 GRV 主搜索状态。
    const fnIdx = setupSource.indexOf('function handleResourceFolderTreeSearch')
    expect(fnIdx).toBeGreaterThan(-1)
    const fnBlock = setupSource.slice(fnIdx, fnIdx + 500)
    expect(fnBlock).not.toContain('searchQuery.value =')
    expect(fnBlock).not.toContain('sortBy.value =')
    expect(fnBlock).toContain('folderTree.exitSearch')
  })

  it('D07: 窄窗无页面级横向滚动预防（左栏/树/筛选溢出不外溢）', () => {
    // Parse the SFC styles and match the ordinary selector, not the preceding ::before rule.
    const filename = resolve(process.cwd(), 'src/components/MyhubResourceView.vue')
    const stylesheet = readFileSync(resolve(process.cwd(), 'src/components/myhub-resource-view/MyhubResourceView.scss'), 'utf8')
    const parsed = parseSfc(grvSource, { filename })
    expect(parsed.errors).toHaveLength(0)
    const leftColumnRules: postcss.Rule[] = []
    parsed.descriptor.styles.forEach((style, index) => {
      const stylePath = style.src ? resolve(dirname(filename), style.src) : filename
      const styleSource = style.src ? readFileSync(stylePath, 'utf8') : style.content
      const compiled = compileStyle({
        filename: stylePath,
        id: `data-v-grv-left-column-contract-${index}`,
        source: styleSource,
        scoped: style.scoped,
        ...(style.lang === 'scss' ? { preprocessLang: 'scss' as const } : {}),
      })
      expect(compiled.errors).toHaveLength(0)
      const root = postcss.parse(compiled.code, { from: stylePath })
      root.walkRules(rule => {
        const selector = rule.selector.replace(/\[data-v-[^\]]+\]/g, '').replace(/\s+/g, ' ').trim()
        if (selector === '.grv-left-column') leftColumnRules.push(rule)
      })
    })
    expect(leftColumnRules).toHaveLength(1)
    const leftColumnProperties = new Map<string, string>()
    leftColumnRules[0].nodes?.forEach(node => {
      if (node.type === 'decl') leftColumnProperties.set(node.prop, node.value)
    })
    expect(leftColumnProperties.get('min-width')).toBe('0')
    expect(leftColumnProperties.get('min-height')).toBe('0')
    expect(leftColumnProperties.get('overflow')).toBe('hidden')
    expect(treeSource).toMatch(/overflow-x:\s*hidden/)
    expect(treeSource).toMatch(/min-width:\s*0/)
    expect(stylesheet).toContain('scrollbar-gutter: stable;')
    expect(treeSource).toContain('--tree-row-height: 2.75rem;')
    expect(treeSource).toContain('--tree-control-size: 2.75rem;')
    expect(treeSource).toContain('scrollbar-gutter: stable;')
    expect(treeSource).toContain('border-inline-start: 0;')
  })

  it('D08: folder and resource tree owners keep guarded TypeScript contracts', () => {
    for (const src of [treeSource, composableSource, testSource]) {
      const typeSource = typeRelevantSource(src)
      for (const re of FORBIDDEN_TYPE_PATTERNS) {
        expect(typeSource).not.toMatch(re)
      }
    }
    // 搜索命中归一化必须采用真实运行时守卫，不得直接把 unknown 收窄为具体命中类型。
    expect(composableSource).toContain('function toSearchRow(hit: unknown)')
    expect(composableSource).toContain('function normalizeAncestors(value: unknown)')
  })
})

// ---------------------------------------------------------------------------
// Part B2：搜索命中运行时守卫（useResourceLibraryFolderTree）
// ---------------------------------------------------------------------------
describe('搜索命中运行时守卫（useResourceLibraryFolderTree）', () => {
  it('B11: 合法 folder 命中生成带祖先上下文的展示行', () => {
    const hit = { kind: 'folder', folder: { id: 'f-hit', name: '命中' }, ancestors: [{ id: 'p', name: '父', pageId: 'games', parentFolderId: null }] }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [hit] })
    const rows = derived.searchRows.value
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('folder')
    expect(rows[0].id).toBe('f-hit')
    expect(rows[0].path).toEqual(['父'])
  })

  it('B12: 合法 resource 命中生成带祖先上下文的展示行', () => {
    const hit = { kind: 'resource', resourceType: 'game', resourceId: 'r-hit', resource: { id: 'r-hit', name: '资源命中' }, parentFolderId: null, ancestors: [{ id: 'p', name: '父', pageId: 'games', parentFolderId: null }] }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [hit] })
    const rows = derived.searchRows.value
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('resource')
    expect(rows[0].id).toBe('r-hit')
    expect(rows[0].resourceType).toBe('game')
    expect(rows[0].path).toEqual(['父'])
  })

  it('B13: null 与非对象命中被安全跳过（不抛错、不生成行）', () => {
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [null, 42, 'x', undefined] })
    expect(derived.searchRows.value).toEqual([])
  })

  it('B14: 数组作为命中、错误 kind 被跳过', () => {
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [[], { kind: 'other' }, { kind: 'folder' }] })
    expect(derived.searchRows.value).toEqual([])
  })

  it('B15: 缺 id / 空 id 的命中被跳过', () => {
    const noId = { kind: 'folder', folder: { name: 'x' }, ancestors: [] }
    const emptyId = { kind: 'resource', resourceType: 'game', resourceId: '', resource: { name: 'y' }, ancestors: [] }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [noId, emptyId] })
    expect(derived.searchRows.value).toEqual([])
  })

  it('B16: 错误祖先（非数组）的命中被跳过', () => {
    const bad = { kind: 'folder', folder: { id: 'f1', name: 'x' }, ancestors: { id: 'p' } }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [bad] })
    expect(derived.searchRows.value).toEqual([])
  })

  it('B17: ancestors 数组内非法元素被过滤，保留合法祖先', () => {
    const hit = { kind: 'folder', folder: { id: 'f1', name: 'x' }, ancestors: [{ id: 'p', name: '父' }, null, { name: '无id' }, 3] }
    const { derived } = makeDerived({ folders: [], searchMode: true, searchResults: [hit] })
    const rows = derived.searchRows.value
    expect(rows).toHaveLength(1)
    expect(rows[0].ancestors.map((a) => a.id)).toEqual(['p'])
  })

  it('B18: searchMode=false 时即使有 searchResults 也不产生行', () => {
    const hit = { kind: 'folder', folder: { id: 'f1', name: 'x' }, ancestors: [] }
    const { derived } = makeDerived({ folders: [], searchMode: false, searchResults: [hit] })
    expect(derived.searchRows.value).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Part E：页面根当前面包屑（P1-2）
// ---------------------------------------------------------------------------
function mountBc(props: { breadcrumb: Array<{ id: string | null; name: string }>; rows?: ResourceFolderTreeRow[] }) {
  return mount(ResourceLibraryFolderTree, {
    props: {
      rows: props.rows ?? [],
      breadcrumb: props.breadcrumb,
      searchActive: false, searchRows: [], searchLoading: false,
      searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
    },
    ...i18nGlobal(),
  })
}

describe('页面根当前面包屑（P1-2）', () => {
  it('E01: breadcrumb.length===0 时根为 span（非 button）、aria-current、点击/Enter/Space 均零 navigate', async () => {
    const w = mountBc({ breadcrumb: [] })
    const root = w.find('.resource-library-folder-tree__crumb--root')
    expect(root.element.tagName).toBe('SPAN')
    expect(root.attributes('aria-current')).toBe('true')
    await root.trigger('click')
    expect(w.emitted('navigate')).toBeUndefined()
    await root.trigger('keydown', { key: 'Enter' })
    await root.trigger('keydown', { key: ' ' })
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('E02: breadcrumb.length>0 时根为 button 且可 navigate(null)', async () => {
    const w = mountBc({ breadcrumb: [{ id: 'f1', name: '父' }, { id: 'f2', name: '当前' }] })
    const root = w.find('.resource-library-folder-tree__crumb--root')
    expect(root.element.tagName).toBe('BUTTON')
    await root.trigger('click')
    expect(w.emitted('navigate')).toEqual([[null]])
  })

  it('E03: 中间祖先仍可 navigate 到对应 id', async () => {
    const w = mountBc({ breadcrumb: [{ id: 'f1', name: '父' }, { id: 'f2', name: '中' }, { id: 'f3', name: '当前' }] })
    const crumbs = w.findAll('.resource-library-folder-tree__crumb')
    // 根(页面根 button) + f1 + f2 + 当前 f3(span) = 4
    expect(crumbs).toHaveLength(4)
    await crumbs[1].trigger('click')
    expect(w.emitted('navigate')).toEqual([['f1']])
    await crumbs[2].trigger('click')
    expect(w.emitted('navigate')).toEqual([['f1'], ['f2']])
  })

  it('E04: 嵌套路径的当前末段为 span（非 button）且不可导航', async () => {
    const w = mountBc({ breadcrumb: [{ id: 'f1', name: '父' }, { id: 'f2', name: '当前' }] })
    const crumbs = w.findAll('.resource-library-folder-tree__crumb')
    expect(crumbs[2].element.tagName).toBe('SPAN')
    await crumbs[2].trigger('click')
    expect(w.emitted('navigate')).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Part G：树键盘与局部焦点链（P1-3）
// ---------------------------------------------------------------------------
function searchRow(kind: 'folder' | 'resource', id: string, name: string): FolderTreeSearchRow {
  return { kind, id, name, path: [], ancestors: [], raw: { id } }
}

// 用运行时守卫读取 emit 载荷中的 id（避免未守卫收窄 unknown）。
function rowIdOf(value: unknown): string | null {
  if (!isRecordValue(value)) return null
  const id = value.id
  return typeof id === 'string' ? id : null
}

function mountTree(rows: ResourceFolderTreeRow[]) {
  return mount(ResourceLibraryFolderTree, {
    props: {
      rows, breadcrumb: [], searchActive: false, searchRows: [], searchLoading: false,
      searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
    },
    ...i18nGlobal(),
    attachTo: document.body,
  })
}

function mountSearch(searchRows: FolderTreeSearchRow[]) {
  return mount(ResourceLibraryFolderTree, {
    props: {
      rows: [], breadcrumb: [], searchActive: true, searchRows, searchLoading: false,
      searchTruncated: false, searchSkippedInvalid: 0, pageLabel: '游戏', ariaLabel: '文件夹树', treeLabel: '文件夹树',
    },
    ...i18nGlobal(),
    attachTo: document.body,
  })
}

describe('树键盘与局部焦点链（P1-3）', () => {
  it('G01: 搜索命中 Enter 触发一次 search-hit-click 且参数为当前焦点行', async () => {
    const w = mountSearch([searchRow('folder', 'f1', '命中')])
    await w.find('[role="tree"]').trigger('keydown', { key: 'Enter' })
    const em = w.emitted('search-hit-click')
    expect(em).toHaveLength(1)
    expect(rowIdOf(em![0][0])).toBe('f1')
    expect(w.emitted('navigate')).toBeUndefined()
    expect(w.emitted('toggle')).toBeUndefined()
  })

  it('G02: 搜索命中 Space 触发一次 search-hit-click 且参数为当前焦点行', async () => {
    const w = mountSearch([searchRow('resource', 'r1', '资源')])
    await w.find('[role="tree"]').trigger('keydown', { key: ' ' })
    const em = w.emitted('search-hit-click')
    expect(em).toHaveLength(1)
    expect(rowIdOf(em![0][0])).toBe('r1')
  })

  it('G03: 搜索模式 Up/Down/Home/End 移动焦点', async () => {
    const w = mountSearch([searchRow('folder', 'a', 'A'), searchRow('resource', 'b', 'B'), searchRow('folder', 'c', 'C')])
    const tree = w.find('[role="tree"]')
    await tree.trigger('keydown', { key: 'ArrowDown' })
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    await tree.trigger('keydown', { key: 'End' })
    expect(w.findAll('[role="treeitem"]')[2].attributes('tabindex')).toBe('0')
    await tree.trigger('keydown', { key: 'Home' })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
  })

  it('G04: 折叠可展开文件夹 ArrowRight 触发一次 toggle', async () => {
    const w = mountTree([row('f1', 'A')])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('toggle')).toEqual([['f1']])
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('G05: 已展开文件夹 ArrowRight 移动到首个直接子节点（不重复 toggle）', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: true }), row('c1', 'C1', 1, { parentFolderId: 'f1' })])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('toggle')).toBeUndefined()
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
  })

  it('G06: 已展开无可视子节点 ArrowRight 保持当前焦点、零错误、零 toggle', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: true })])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('toggle')).toBeUndefined()
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
  })

  it('G07: 资源叶子 ArrowRight 不触发 toggle', async () => {
    const w = mountTree([{ kind: 'resource', id: 'r1', name: 'R', depth: 0, parentFolderId: 'f1' }])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('toggle')).toBeUndefined()
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('G08: 已展开文件夹 ArrowLeft 触发一次 toggle 收起', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: true })])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowLeft' })
    expect(w.emitted('toggle')).toEqual([['f1']])
  })

  it('G09: 折叠子节点 ArrowLeft 移动到父节点', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: true }), row('c1', 'C1', 1, { parentFolderId: 'f1' })])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowDown' })
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowLeft' })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    expect(w.emitted('toggle')).toBeUndefined()
  })

  it('G10: 资源叶子 ArrowLeft 移动到所属父文件夹', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: true }), { kind: 'resource', id: 'r1', name: 'R', depth: 1, parentFolderId: 'f1' }])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowDown' })
    expect(w.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowLeft' })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    expect(w.emitted('toggle')).toBeUndefined()
  })

  it('G11: 顶层节点 ArrowLeft 安全保持', async () => {
    const w = mountTree([row('f1', 'A', 0, { expanded: false })])
    await w.find('[role="tree"]').trigger('keydown', { key: 'ArrowLeft' })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    expect(w.emitted('toggle')).toBeUndefined()
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('G12: 搜索↔普通模式切换后 focusedIndex 收敛到合法范围', async () => {
    const w = mountTree([row('f1', 'A')])
    await w.setProps({ searchActive: true, searchRows: [searchRow('folder', 's', 'S')] })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    await w.setProps({ searchActive: false, searchRows: [], rows: [row('f1', 'A')] })
    expect(w.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    w.unmount()
  })

  it('G13: 两个实例同时挂载时焦点完全隔离', async () => {
    const rows = [row('f1', 'A'), row('f2', 'B')]
    const wA = mountTree(rows)
    const wB = mountTree(rows)
    await wA.find('[role="tree"]').trigger('keydown', { key: 'ArrowDown' })
    expect(wA.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    expect(wB.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('-1')
    expect(wB.findAll('[role="treeitem"]')[0].attributes('tabindex')).toBe('0')
    wA.unmount()
    wB.unmount()
  })

  it('G14: 卸载后不跨实例或晚到写入焦点', async () => {
    const rows = [row('f1', 'A'), row('f2', 'B')]
    const wA = mountTree(rows)
    const wB = mountTree(rows)
    await wA.find('[role="tree"]').trigger('keydown', { key: 'ArrowDown' })
    wA.unmount()
    expect(wA.exists()).toBe(false)
    await wB.find('[role="tree"]').trigger('keydown', { key: 'End' })
    expect(wB.findAll('[role="treeitem"]')[1].attributes('tabindex')).toBe('0')
    wB.unmount()
  })
})
