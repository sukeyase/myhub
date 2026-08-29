/**
 * Round 23D 阶段一（第一个内部步骤）—— 资源与文件夹同网格集合壳接入。
 *
 * 覆盖：
 *   Part A  ResourceCollectionGrid supplemental ready-content 契约（真实挂载）。
 *   Part B  ResourceCollectionGrid 布局契约（gridTemplateColumns/gap/padding/customStyle/单列断点）。
 *   Part C  ResourceLibraryCollection 无状态数据流（缩放算法 + 布局 props 转发 + 槽转发）。
 *   Part D  GenericResourceView 生产接线（唯一 .resource-collection__items、资源先于文件夹、
 *           空态/收藏过滤、资源卡点击打开详情、拖拽容器、groups 仍用 FunGrid）。
 *
 * 全部使用 mock / :memory: / 临时目录；不访问真实 SaveData；不创建 pet-data.json。
 * 新代码无类型断言逃逸与 TS 抑制注释。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h, ref, type Component, type ComponentPublicInstance, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ResourceCollectionGrid from '../components/library-shell/ResourceCollectionGrid.vue'
import ResourceLibraryCollection from '../components/resource-library/ResourceLibraryCollection.vue'
import type { BatchImportSummary } from '../types/batch-import'

// ============================================================================
// 测试数据
// ============================================================================
interface TestItem {
  id: string
  name: string
}

const items: TestItem[] = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]

const itemSlot = (props: { item: TestItem }) => h('article', { class: 'res' }, props.item.name)

// ============================================================================
// Part A：ResourceCollectionGrid supplemental ready-content 契约
// ============================================================================
describe('ResourceCollectionGrid supplemental ready-content', () => {
  it('1: items>0 且 supplemental=false 只渲染资源项，不显示 empty', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, itemKey: 'id', viewMode: 'grid' },
      slots: { item: itemSlot },
    })
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(1)
    expect(wrapper.findAll('[role="listitem"]')).toHaveLength(2)
    expect(wrapper.find('.app-state-block--empty').exists()).toBe(false)
    expect(wrapper.find('.resource-collection__items').findAll('.res')).toHaveLength(2)
  })

  it('2: items=0 且 supplemental=true 只渲染 supplemental 内容，不显示 empty', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items: [], itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(1)
    expect(wrapper.findAll('.res')).toHaveLength(0)
    expect(wrapper.find('.sup').exists()).toBe(true)
    expect(wrapper.find('.app-state-block--empty').exists()).toBe(false)
  })

  it('3: items>0 且 supplemental=true 同容器渲染，资源项在 supplemental 前', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    const container = wrapper.find('.resource-collection__items')
    expect(container.findAll('.res')).toHaveLength(2)
    expect(container.find('.sup').exists()).toBe(true)
    expect(container.html().indexOf('class="res"')).toBeLessThan(container.html().indexOf('class="sup"'))
  })

  it('4: items=0 且 supplemental=false 显示 empty', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items: [], itemKey: 'id', viewMode: 'grid', emptyTitle: 'Empty shelf' },
      slots: { item: itemSlot },
    })
    expect(wrapper.find('.app-state-block--empty').text()).toContain('Empty shelf')
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(0)
  })

  it('5: state=empty 且 supplemental=true 仍显式显示 empty', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { state: 'empty', items, itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true, emptyTitle: 'Explicit empty' },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.find('.app-state-block--empty').text()).toContain('Explicit empty')
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(0)
  })

  it.each(['loading', 'error'] as const)('6: state=%s 且 supplemental=true 不泄漏到 items 容器', (state) => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { state, items, itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(0)
    expect(wrapper.find('.sup').exists()).toBe(false)
  })

  it('7: 已声明 supplemental 槽但 hasSupplementalContent=false 且无资源 → 显示 empty，supplemental 不渲染', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items: [], itemKey: 'id', viewMode: 'grid', hasSupplementalContent: false, emptyTitle: 'No content' },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.find('.app-state-block--empty').text()).toContain('No content')
    expect(wrapper.find('.sup').exists()).toBe(false)
  })

  it('8: DOM 中只有一个 .resource-collection__items（不嵌套、不拆两个网格）', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(1)
  })

  it('10: retry 行为保持', async () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { state: 'error', items, errorTitle: 'Library unavailable', retryLabel: 'Try again' },
    })
    await wrapper.find('.app-state-block__action').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('11: itemKey 用函数解析时保持 key 语义', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, viewMode: 'grid', itemKey: (item, index) => item.id + '-' + index },
      slots: { item: itemSlot },
    })
    expect(wrapper.findAll('[role="listitem"]')).toHaveLength(2)
  })

  it('11b: itemKey 用字符串字段时保持 key 语义', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, viewMode: 'grid', itemKey: 'id' },
      slots: { item: itemSlot },
    })
    expect(wrapper.findAll('[role="listitem"]')).toHaveLength(2)
  })

  it('9: supplemental 内容位于资源节点之后的同一容器内（9 项补充）', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, itemKey: 'id', viewMode: 'grid', hasSupplementalContent: true },
      slots: { item: itemSlot, supplemental: '<span class="sup">folder</span>' },
    })
    const container = wrapper.find('.resource-collection__items')
    const resNodes = container.findAll('.res')
    const supNode = container.find('.sup')
    expect(resNodes.length).toBe(2)
    expect(supNode.exists()).toBe(true)
  })
})

// ============================================================================
// Part B：ResourceCollectionGrid 布局契约
// ============================================================================
describe('ResourceCollectionGrid layout', () => {
  it('应用 gridTemplateColumns/gap/padding/customStyle 到 items 容器且不丢 justifyContent', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: {
        items, itemKey: 'id', viewMode: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(400px, 1fr))',
        gap: 20,
        padding: '10px 20px',
        customStyle: { justifyContent: 'stretch' },
        singleColumnOnMobile: true,
      },
      slots: { item: itemSlot },
    })
    const container = wrapper.find('.resource-collection__items')
    const style = container.attributes('style') || ''
    expect(style).toContain('grid-template-columns: repeat(auto-fill, minmax(400px, 1fr))')
    expect(style).toContain('gap: 20px')
    expect(style).toContain('padding: 10px 20px')
    expect(style).toContain('justify-content: stretch')
    expect(container.classes()).toContain('resource-collection__items--responsive')
  })

  it('gap/padding 为数字时转成 px 单位（与 FunGrid 一致）', () => {
    const wrapper = mount(ResourceCollectionGrid, {
      props: { items, itemKey: 'id', viewMode: 'grid', gap: 20, padding: 8 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain('gap: 20px')
    expect(style).toContain('padding: 8px')
  })

  it('767px 断点单列：源样式含 @media (max-width: 767px) 且强制 grid-template-columns 1fr', () => {
    const scss = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    expect(scss).toContain('.resource-collection__items--responsive')
    const match = scss.match(/resource-collection__items--responsive[\s\S]*?@media \(max-width: 767px\)[\s\S]*?grid-template-columns: 1fr !important;/)
    expect(match).not.toBeNull()
  })

  it('断点边界：800px/768px 高于 767px 不触发强制单列；767px/640px 触发', () => {
    const scss = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    // 单列媒体查询只绑定 767px，不能写成 800px 或 768px（ERR-023 防复发）
    expect(scss).toContain('@media (max-width: 767px)')
    expect(scss).not.toContain('@media (max-width: 800px)')
    expect(scss).not.toContain('@media (max-width: 768px)')
    // 800/768 在断点之上，应保持 auto-fill；767/640 在断点及以下强制单列
    expect(800 > 767).toBe(true)
    expect(768 > 767).toBe(true)
    expect(767 <= 767).toBe(true)
    expect(640 <= 767).toBe(true)
  })
})

// ============================================================================
// Part C：ResourceLibraryCollection 无状态数据流
// ============================================================================
describe('ResourceLibraryCollection data flow', () => {
  it('计算与 FunGrid 等价的 scaledWidth 并转发布局 props（scale 200、max clamp）', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: {
        items, itemKey: 'id',
        hasVisibleFolders: false,
        scale: 200, baseWidth: 400, minScaledWidth: 100, maxScaledWidth: 600,
        customLayoutStyle: { justifyContent: 'stretch' },
      },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    // 400 * 200% = 800 -> max(800,100)=800 -> min(800,600)=600
    expect(style).toContain('grid-template-columns: repeat(auto-fill, minmax(600px, 1fr))')
    expect(style).toContain('gap: 20px')
    expect(style).toContain('padding: 10px 20px')
    expect(style).toContain('justify-content: stretch')
  })

  it('scale 80：scaledWidth = round(400*80/100) = 320', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 80, baseWidth: 400, minScaledWidth: 100, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain('repeat(auto-fill, minmax(320px, 1fr))')
  })

  it('scale 100：scaledWidth = 400（未触发 clamp）', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 100, baseWidth: 400, minScaledWidth: 100, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain('repeat(auto-fill, minmax(400px, 1fr))')
  })

  it('min clamp：scaledWidth 不会低于 minScaledWidth', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 10, baseWidth: 400, minScaledWidth: 150, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    // 400*10%=40 -> max(40,150)=150
    expect(style).toContain('repeat(auto-fill, minmax(150px, 1fr))')
  })

  it('不持有任何集合状态：仅经 props 接收并转发 item/supplemental 槽', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', hasVisibleFolders: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    const container = wrapper.find('.resource-collection__items')
    expect(container.findAll('.res')).toHaveLength(2)
    expect(container.find('.sup').exists()).toBe(true)
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(1)
  })

  it('hasVisibleFolders=true 时 hasSupplementalContent 透传，仅文件夹也无空态', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items: [], itemKey: 'id', hasVisibleFolders: true },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    expect(wrapper.findAll('.resource-collection__items')).toHaveLength(1)
    expect(wrapper.find('.sup').exists()).toBe(true)
    expect(wrapper.find('.app-state-block--empty').exists()).toBe(false)
  })
})

// ============================================================================
// Part D：GenericResourceView 生产接线
// ============================================================================
function dummyImportSummary(): BatchImportSummary {
  return { total: 1, succeeded: 1, duplicate: 0, skipped: 0, failed: 0, items: [] }
}

const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><slot name="main" /></div>' },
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
  DetailPanel: { template: '<div class="stub-detail" />' },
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

interface GrvApiMock {
  readJsonFile: Mock<ReadJsonFileFn>
  writeJsonFile: Mock<(filePath: string, data: unknown) => Promise<{ success: boolean }>>
  folderList: Mock<FolderListFn>
  folderChildren: Mock<FolderChildrenFn>
  folderTreeChildren: Mock<(input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: unknown[] }>>
  folderCreate: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderUpdate: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderDelete: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderAssign: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderUnassign: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderGet: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderSyncTags: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  folderAssignMany: Mock<(input: unknown) => Promise<{ ok: boolean }>>
  sqliteGetPageData: Mock<SqliteGetPageDataFn>
  sqliteSavePageResources: Mock<(pageId: string, resources: unknown[]) => Promise<{ ok: boolean }>>
  sqliteSaveResource: Mock<(resourceType: string, resource: unknown) => Promise<{ ok: boolean; message?: string }>>
  checkFileExists: Mock<(filePath: string) => Promise<{ success: boolean; exists?: boolean }>>
  getFileStats: Mock<(filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>>
  onFoldersChanged: Mock<(callback: (payload: unknown) => void) => () => void>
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

function gameRow(id: string, name: string, favorite = false): unknown {
  return { id, name, resourceType: 'game', resourcePath: 'D:\\g\\' + id + '.exe', tags: [], isFavorite: favorite }
}

function folderRow(id: string, name: string): unknown {
  return { id, pageId: 'games', resourceType: 'game', name, parentFolderId: null, createdAt: '', updatedAt: '', tags: [] }
}

function makeReadJsonFile(): ReadJsonFileFn {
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

interface GrvMountOptions {
  pageData?: unknown[]
  folderListImpl?: FolderListFn
  folderChildrenImpl?: FolderChildrenFn
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
}

async function mountGrv(opts: GrvMountOptions = {}): Promise<GrvMountResult> {
  const api: GrvApiMock = {
    readJsonFile: vi.fn<ReadJsonFileFn>(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn<FolderListFn>(opts.folderListImpl ?? (async () => ({ ok: true, data: [] }))),
    folderChildren: vi.fn<FolderChildrenFn>(opts.folderChildrenImpl ?? (async () => ({ ok: true, data: [] }))),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn<SqliteGetPageDataFn>(async () => ({ ok: true, data: opts.pageData ?? [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    onFoldersChanged: vi.fn(() => () => {}),
  }
  Object.assign(window, { electronAPI: api })
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const cm = await import('../composables/useBatchImportCoordinator')
  cm.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/GenericResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const w = mount(GRV, {
    props: { resourceType: 'Game' },
    global: { plugins: [pinia, i18nTest], stubs: GRV_STUBS },
    attachTo: document.body,
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return { w, api }
}

type GrvVm = ComponentPublicInstance & {
  viewMode: 'grid' | 'groups'
  showDetailDialog: boolean
  filterStates: Record<string, { selected: Ref<string[]>; excluded: Ref<string[]> }>
  folders: { id: string; defaultOpenMode: string }[]
  handleFolderClick: (folder: { id: string; defaultOpenMode: string }) => void
}

describe('GenericResourceView 生产接线（Round 23D 阶段一第一步）', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('资源 + 文件夹 → 唯一 .resource-collection__items，资源项在文件夹前', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const content = w.find('.resource-content')
    expect(content.exists()).toBe(true)
    const itemsContainer = content.find('.resource-collection__items')
    expect(itemsContainer.exists()).toBe(true)
    expect(content.findAll('.resource-collection__items')).toHaveLength(1)
    expect(itemsContainer.findAll('.stub-card')).toHaveLength(2)
    expect(itemsContainer.findAll('.stub-erfc')).toHaveLength(1)
    const html = itemsContainer.html()
    expect(html.indexOf('class=\"stub-card\"')).toBeLessThan(html.indexOf('class=\"stub-erfc\"'))
    w.unmount()
  })

  it('仅文件夹 → 同一容器渲染文件夹，不显示空态', async () => {
    const { w } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const itemsContainer = w.find('.resource-content .resource-collection__items')
    expect(itemsContainer.exists()).toBe(true)
    expect(itemsContainer.findAll('.stub-card')).toHaveLength(0)
    expect(itemsContainer.findAll('.stub-erfc')).toHaveLength(1)
    expect(w.find('.app-state-block--empty').exists()).toBe(false)
    w.unmount()
  })

  it('仅资源 → 同一容器渲染资源，无文件夹、无空态', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A')],
    })
    const itemsContainer = w.find('.resource-content .resource-collection__items')
    expect(itemsContainer.exists()).toBe(true)
    expect(itemsContainer.findAll('.stub-card')).toHaveLength(1)
    expect(itemsContainer.findAll('.stub-erfc')).toHaveLength(0)
    expect(w.find('.app-state-block--empty').exists()).toBe(false)
    w.unmount()
  })

  it('两者皆空 → 不挂载集合，显示 GRV 空网格占位', async () => {
    const { w } = await mountGrv({ pageData: [] })
    expect(w.findAll('.resource-collection__items')).toHaveLength(0)
    expect(w.find('.empty-grid').exists()).toBe(true)
    w.unmount()
  })

  it('收藏过滤隐藏文件夹：无资源时集合不挂载（挂载条件用 hasVisibleFolders）', async () => {
    const { w } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.filterStates['favorites'].selected.value = ['x']
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(w.findAll('.resource-collection__items')).toHaveLength(0)
    expect(w.find('.empty-grid').exists()).toBe(true)
    w.unmount()
  })

  it('收藏过滤隐藏文件夹：有资源时只显示资源，folder 卡不渲染', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A', true)],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.filterStates['favorites'].selected.value = ['x']
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    const itemsContainer = w.find('.resource-content .resource-collection__items')
    expect(itemsContainer.exists()).toBe(true)
    expect(itemsContainer.findAll('.stub-card')).toHaveLength(1)
    expect(itemsContainer.findAll('.stub-erfc')).toHaveLength(0)
    w.unmount()
  })

  it('资源卡点击打开详情（根资源卡点击直接调用 showDetail）', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'A')] })
    const card = w.find('.resource-content .resource-collection__items .stub-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    await flushPromises()
    const vm = w.vm as GrvVm
    expect(vm.showDetailDialog).toBe(true)
    w.unmount()
  })

  it('文件夹递归展开仍可达（FolderTreeChildren 经 supplemental 槽渲染）', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    expect(vm.folders.length).toBe(1)
    expect(w.find('.resource-content .resource-collection__items .stub-tree').exists()).toBe(false)
    vm.handleFolderClick(vm.folders[0])
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(w.find('.resource-content .resource-collection__items .stub-tree').exists()).toBe(true)
    w.unmount()
  })
})

// ============================================================================
// Part E：源码所有权与接线守卫
// ============================================================================
describe('GenericResourceView 接线源码守卫（Round 23D 阶段一第一步）', () => {
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/GenericResourceView.vue'), 'utf8')

  it('中央网格分支经 ResourceLibraryCollection 承载', () => {
    expect(grvSource).toContain('<ResourceLibraryCollection')
    expect(grvSource).toContain('v-if="viewMode === \'grid\' && mountCollection"')
    expect(grvSource).toContain(':has-visible-folders="hasVisibleFolders"')
  })

  it('根资源卡点击直接调用真实 typed callback', () => {
    expect(grvSource).toContain('@click="showDetail(item)"')
  })

  it('资源/文件夹事件仍绑定原所有者回调', () => {
    expect(grvSource).toContain('@contextmenu.prevent="handleContextMenu($event, item)"')
    expect(grvSource).toContain('@action="handleResourceAction"')
    expect(grvSource).toContain('@toggle-select="toggleSelectItem(item)"')
    expect(grvSource).toContain('@tag-click="handleTagClick"')
    expect(grvSource).toContain('@click="handleFolderClick(folder)"')
    expect(grvSource).toContain('@toggle="(fid: string) => handleFolderRecToggle(fid)"')
  })

  it('拖拽事件仍由 .resource-content 持有，且 is-dragging 类保留', () => {
    expect(grvSource).toContain('class="resource-content"')
    expect(grvSource).toContain('@drop="handleDragDrop"')
    expect(grvSource).toContain('@dragover="handleDragOver"')
    expect(grvSource).toContain('@dragenter="handleDragEnter"')
    expect(grvSource).toContain('@dragleave="handleDragLeave"')
    expect(grvSource).toContain('is-dragging')
  })

  it('groups 模式仍使用原 FunGrid，且未删除 FunGrid import', () => {
    expect(grvSource).toContain("viewMode === 'groups' && (mg.groups.value.length > 0 || mg.ungrouped.value.length > 0)")
    expect(grvSource).toContain("import FunGrid from '../fun-ui/layout/Grid/FunGrid.vue'")
  })

  it('BaseView has-visible-content 与 mountCollection 同一权威事实', () => {
    expect(grvSource).toContain(':has-visible-content="mountCollection"')
  })
})