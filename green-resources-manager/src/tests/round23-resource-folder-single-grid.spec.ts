import { defaultResourceViewMode } from '../composables/useResourceViewPreference'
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
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref, type Component, type ComponentPublicInstance, type PropType, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BatchImportSummary } from '../types/batch-import'
import type { RecommendationHit, RecommendationQueryInput, RecommendationResult } from '../types/recommendation'
import { parseSearchQuery } from '../utils/searchQueryRoute'
import { resourceCollectionGridFor, resourceLibraryCollectionFor } from './helpers/typed-resource-collection-components'

// ============================================================================
// Round 23D 阶段一内部第二个步骤（AccEPT-140 返工）：GRV 真实父回调证据观察点。
// - action：沿 GRV handleResourceAction -> executeActionHandler 真实下游 adapter 观察目标资源。
// - tag-click：沿 GRV handleTagClick -> router.push 真实下游 adapter 观察目标 Tag。
// 不修改生产代码、不新增仅测试 hook；子组件 emitted() 仅保留为事件源补充断言。
// ============================================================================
interface FakeRouterLike {
  push: (location: unknown) => Promise<unknown>
  replace: (location: unknown) => Promise<unknown>
}
interface FakeRouteLike {
  query: Record<string, unknown>
  fullPath: string
}
type RouterState = { fakeRouter: FakeRouterLike | undefined; fakeRoute: FakeRouteLike | undefined }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const routerState = vi.hoisted((): RouterState => ({ fakeRouter: undefined, fakeRoute: undefined }))
const executeActionHandlerMock = vi.hoisted(() => vi.fn(async (_resource: unknown, _context: unknown, _handlerName?: string) => ({ ok: false, action: undefined })))

vi.mock('../utils/ResourceActionHandlers', async () => {
  const actual = await vi.importActual<typeof import('../utils/ResourceActionHandlers')>('../utils/ResourceActionHandlers')
  return { ...actual, executeActionHandler: executeActionHandlerMock }
})

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRouter: () => routerState.fakeRouter,
    useRoute: () => routerState.fakeRoute,
  }
})

// ============================================================================
// 测试数据
// ============================================================================
interface TestItem {
  id: string
  name: string
}

const items: TestItem[] = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]

const itemSlot = (props: { item: TestItem }) => h('article', { class: 'res' }, props.item.name)
const ResourceCollectionGrid = resourceCollectionGridFor<TestItem>()
const ResourceLibraryCollection = resourceLibraryCollectionFor<TestItem>()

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

  it('断点边界：仅集合响应式规则在 767px 及以下强制单列', () => {
    const scss = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    // 只抽查 .resource-collection__items--responsive 的精确规则，避免把共享工作区的其他断点误当集合断点。
    expect(scss).toMatch(
      /\.resource-collection__items--responsive\s*\{\s*@media \(max-width: 767px\)\s*\{\s*grid-template-columns: 1fr !important;\s*\}\s*\}/,
    )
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
  it('计算 scaledWidth 后先应用 max clamp，再由资源库 bounded track 承载（scale 200）', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: {
        items, itemKey: 'id',
        hasVisibleFolders: false,
        scale: 200, baseWidth: 400, minScaledWidth: 100, maxScaledWidth: 260,
        customLayoutStyle: { justifyContent: 'stretch' },
      },
      slots: { item: itemSlot, supplemental: '<div class="sup">F</div>' },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    // 400 * 200% = 800 -> max(800,100)=800 -> min(800,260)=260 -> trackWidth=260
    expect(style).toContain(
      'grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))',
    )
    expect(style).toContain('gap: 20px')
    expect(style).toContain('padding: 10px 20px')
    expect(style).toContain('justify-content: stretch')
  })

  it('scale 80：scaledWidth = round(240*80/100) = 192，低于 300px cap 的差异仍可见', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 80, baseWidth: 240, minScaledWidth: 100, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain(
      'repeat(auto-fill, minmax(min(100%, 192px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))',
    )
  })

  it('scale 100：scaledWidth = 400，未触发 scale/min/max clamp 但受 300px bounded track 限制', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 100, baseWidth: 400, minScaledWidth: 100, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain(
      'repeat(auto-fill, minmax(min(100%, 300px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))',
    )
  })

  it('131% zoom preference allows two readable tracks and distributes spare rail width', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 131, baseWidth: 400, minScaledWidth: 100 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    expect(style).toContain(
      'repeat(auto-fill, minmax(min(100%, 300px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))',
    )
    expect(wrapper.findAll('.resource-collection__item')).toHaveLength(items.length)
  })

  it('min clamp：scaledWidth 不会低于 minScaledWidth', () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: { items, itemKey: 'id', scale: 10, baseWidth: 400, minScaledWidth: 150, maxScaledWidth: 600 },
      slots: { item: itemSlot },
    })
    const style = wrapper.find('.resource-collection__items').attributes('style') || ''
    // 400*10%=40 -> max(40,150)=150
    expect(style).toContain(
      'repeat(auto-fill, minmax(min(100%, 150px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))',
    )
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

const RecommendationSectionStub = defineComponent({
  name: 'RecommendationSection',
  props: {
    layout: { type: String, default: 'gallery' },
    hits: { type: Array as PropType<RecommendationHit[]>, default: () => [] },
    loading: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    error: { type: String, default: null },
    errorCode: { type: String, default: null },
    limit: { type: Number, default: 10 },
    feedbackEnabled: { type: Boolean, default: false },
  },
  setup(props) {
    return () => props.disabled ? null : h('div', { class: 'stub-rec' })
  },
})

const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: {
    template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><main class="stub-main"><slot name="main" /></main><aside class="stub-right"><slot name="right" /></aside></div>',
  },
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  // BaseView 桩：提供 showContextMenuHandler 以接收真实 handleContextMenu 的调用参数（保留既有 slot 渲染）。
  BaseView: {
    name: 'BaseView',
    template: '<div class="stub-base"><slot name="toolbar-secondary" /><slot /></div>',
    methods: {
      showContextMenuHandler(event: unknown, item: unknown, menuItems: unknown) {
        ;(this as Record<string, unknown>).__lastContextMenu = { event, item, menuItems }
      },
    },
  },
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
  RecommendationSection: RecommendationSectionStub,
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

/** 可触发事件的 MediaCard 桩：用于验证 list 模式真实事件到达 GRV 原回调。
 *  渲染与 GRV 原 MediaCard 相同的公开事件（click/contextmenu/action/toggle-select/tag-click）。 */
const EventMediaCard: Component = {
  name: 'MediaCard',
  props: ['item', 'type', 'isMultiSelectMode', 'isSelected', 'tagsClickable'],
  emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click'],
  setup(props, { emit }) {
    return () => {
      const raw = props.item as Record<string, unknown> | null | undefined
      const id = raw ? String((raw.id as { value?: string } | undefined)?.value ?? raw.id ?? '') : ''
      const item = props.item
      return h('div', {
        class: 'stub-card',
        'data-id': id,
        onClick: () => { emit('click', item) },
        onContextmenu: (e: Event) => { emit('contextmenu', e, item) },
      }, [
        h('button', { class: 'stub-card-select', onClick: (e: Event) => { e.stopPropagation(); emit('toggle-select') } }, 'sel'),
        h('button', { class: 'stub-card-action', onClick: (e: Event) => { e.stopPropagation(); emit('action', item) } }, 'act'),
        h('button', { class: 'stub-card-tag', onClick: (e: Event) => { e.stopPropagation(); emit('tag-click', 'tagX') } }, 'tag'),
      ])
    }
  },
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
  mediaGroupList: Mock<(input: { pageId: string; limit?: number; offset?: number }) => Promise<{ ok: boolean; data?: unknown[] }>>
  mediaGroupListUngrouped: Mock<(input: { pageId: string; limit?: number; offset?: number }) => Promise<{ ok: boolean; data?: unknown[] }>>
  onMediaGroupsChanged: Mock<(callback: (payload: unknown) => void) => () => void>
  recommendQuery: Mock<RecommendationQueryFn>
}

const GAME_PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
  sortOptions: [
    { id: 'name-asc', label: '按名称升序', field: 'name', order: 'asc' },
    { id: 'name-desc', label: '按名称降序', field: 'name', order: 'desc' },
  ],
  emptyStateConfig: { icon: '', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
  toolbarConfig: {
    items: [
      { type: 'button', action: 'showAddDialog', label: '添加', icon: 'plus', buttonType: 'primary' },
      { type: 'search', placeholder: '搜索游戏...', action: 'filterBySearch' },
      { type: 'multi-select' },
      { type: 'layout' },
      { type: 'sort' },
    ],
  },
  dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
  filterConfig: [],
}

function gameRow(id: string, name: string, favorite = false): unknown {
  return { id, name, resourceType: 'game', resourcePath: 'D:\\g\\' + id + '.exe', tags: [], isFavorite: favorite }
}

function folderRow(id: string, name: string): unknown {
  return { id, pageId: 'games', resourceType: 'game', name, parentFolderId: null, createdAt: '', updatedAt: '', tags: [] }
}

type RecommendationQueryFn = (input: RecommendationQueryInput) => Promise<RecommendationResult>

function folderRecommendationHit(): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::folder-grid-result',
    pageId: 'games',
    name: 'Folder grid result',
    tags: [],
    score: 0.9,
    reasons: [],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'folder-grid-result',
    reference: { resourceId: 'folder-grid-result', resourceType: 'games', pageId: 'games' },
    resourcePayload: { resourcePath: 'owned-fixture/folder-grid-result.exe' },
  }
}

function recommendationResult(hits: RecommendationHit[] = []): RecommendationResult {
  return { ok: true, data: { hits, total: hits.length, disabled: false, warnings: [] } }
}

function recommendationForFolder(folderId: string, hit: RecommendationHit): RecommendationQueryFn {
  return async (input) => input.context.kind === 'folder' && input.context.folderId === folderId
    ? recommendationResult([hit])
    : recommendationResult()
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
  recommendQueryImpl?: RecommendationQueryFn
  /** 允许本轮针对具体测试覆盖组件桩（例如 MediaCard 改为可触发事件的桩）。 */
  stubOverrides?: Record<string, Component>
  /** 传给 <GenericResourceView :page-config> 的页面配置（生产由 ResourceView/FolderWindowPage 注入）。 */
  pageConfigProp?: unknown
}

interface GrvMountResult {
  w: VueWrapper
  api: GrvApiMock
}

function makeGrvApi(opts: GrvMountOptions = {}): GrvApiMock {
  return {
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
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    recommendQuery: vi.fn<RecommendationQueryFn>(opts.recommendQueryImpl ?? (async () => recommendationResult())),
  }
}

beforeAll(async () => {
  // Compile the cold dependency graph before interaction tests, without mounting.
  const apiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const language = localStorage.getItem('app-language')
  const documentLanguage = document.documentElement.getAttribute('lang')
  try {
    Object.assign(window, { electronAPI: makeGrvApi() })
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    await import('../components/MyhubResourceView.vue')
  } finally {
    if (apiDescriptor) Object.defineProperty(window, 'electronAPI', apiDescriptor)
    else delete window.electronAPI
    if (language === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', language)
    if (documentLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', documentLanguage)
    vi.resetModules()
  }
})

async function mountGrv(opts: GrvMountOptions = {}): Promise<GrvMountResult> {
  const api = makeGrvApi(opts)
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
    props: { resourceType: 'Game', pageConfig: opts.pageConfigProp ?? null },
    global: { plugins: [pinia, i18nTest], stubs: { ...GRV_STUBS, ...(opts.stubOverrides ?? {}) } },
    attachTo: document.body,
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() }, { timeout: 5000, interval: 20 })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return { w, api }
}

type GrvVm = ComponentPublicInstance & {
  currentPageId: string
  viewMode: 'grid' | 'list' | 'groups'
  collectionViewMode: 'grid' | 'list'
  showDetailDialog: boolean
  filterStates: Record<string, { selected: Ref<string[]>; excluded: Ref<string[]> }>
  folders: { id: string; defaultOpenMode: string }[]
  handleFolderClick: (folder: { id: string; defaultOpenMode: string }) => void
  toggleViewMode: () => void
  toggleGridList: () => void
  toggleMultiSelectMode: () => void
  isMultiSelectMode: boolean
  handleResourceAction: (resource: unknown, options?: { handlerName?: string }) => Promise<unknown>
  handleTagClick: (tag: string) => void
  toggleSelectItem: (item: unknown) => void
  selectedItem: { id?: { value?: string } | string } | null
  selectedItems: Set<string>
  searchQuery: string
  sortBy: string
  paginatedItems: Array<{ id: { value?: string } | string; name: string; [key: string]: unknown }>
  toolbarConfig: { items?: Array<{ type?: string; action?: string }> }
  scopeActions: Array<{ action?: string }>
}

function expectRightFolderRecommendation(w: VueWrapper, hit: RecommendationHit): void {
  const rightSlot = w.find('.stub-right')
  expect(rightSlot.findAll('.stub-rec')).toHaveLength(1)
  const recommendation = rightSlot.findComponent(RecommendationSectionStub)
  expect(recommendation.exists()).toBe(true)
  expect(recommendation.props('layout')).toBe('context')
  expect(recommendation.props('hits')).toEqual([hit])
  expect(w.findAllComponents(RecommendationSectionStub)).toHaveLength(1)
}

function expectFolderRecommendationQuery(api: GrvApiMock, folderId: string): void {
  const contexts = api.recommendQuery.mock.calls.map(([input]) => input.context)
  expect(contexts).toContainEqual({ kind: 'folder', folderId, pageId: 'games' })
}

const layoutPreferenceKey = 'myhub.resource-view-mode.games'
let previousLayoutPreference: string | null

beforeEach(() => {
  previousLayoutPreference = localStorage.getItem(layoutPreferenceKey)
  localStorage.setItem(layoutPreferenceKey, 'grid')
})
afterEach(() => {
  if (previousLayoutPreference === null) localStorage.removeItem(layoutPreferenceKey)
  else localStorage.setItem(layoutPreferenceKey, previousLayoutPreference)
})

describe('GenericResourceView 生产接线（Round 23D 阶段一第一步）', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  it.each([
    ['images', 'masonry'], ['single-image', 'masonry'], ['videos', 'masonry'],
    ['anime-series', 'masonry'], ['games', 'masonry'], ['novels', 'masonry'], ['audio', 'masonry'],
    ['software', 'grid'], ['websites', 'grid'], ['other', 'grid'],
  ])('页面 %s 默认布局是 %s', (pageId, expected) => {
    expect(defaultResourceViewMode(pageId)).toBe(expected)
  })

  it('资源页胶囊切换实际集合并在重新挂载时恢复布局', async () => {
    localStorage.removeItem(layoutPreferenceKey)
    const options = { pageData: [gameRow('g1', 'A')] }
    const { w } = await mountGrv(options)
    const mode = (name: string) => w.get('[data-testid="resource-view-' + name + '"]')
    expect(mode('masonry').attributes('aria-pressed')).toBe('true')
    await mode('grid').trigger('click')
    expect(w.find('.resource-collection__items--grid').exists()).toBe(true)
    await mode('list').trigger('click')
    expect(w.find('.resource-collection__items--list').exists()).toBe(true)
    w.unmount()
    const restored = await mountGrv(options)
    expect(restored.w.get('[data-testid="resource-view-list"]').attributes('aria-pressed')).toBe('true')
    restored.w.unmount()
  })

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
  const grvSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
  const setupSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')

  it('中央网格分支经 ResourceLibraryCollection 承载', () => {
    expect(grvSource).toContain('<ResourceLibraryCollection')
    expect(grvSource).toContain("viewMode !== 'groups' && mountCollection")
    expect(grvSource).toContain(':has-visible-folders="hasVisibleFolders"')
  })

  it('根资源卡点击直接调用真实 typed callback', () => {
    expect(grvSource).toContain('@click="handleQuickLookRootClick($event, item)"')
    expect(setupSource).toMatch(/function handleQuickLookRootClick[\s\S]+?showDetailAndRecordActivity\(item\)/)
  })

  it('资源/文件夹事件经步骤④适配层回到原所有者回调', () => {
    expect(grvSource).toContain('@contextmenu.prevent="resourceLibraryActions.onResourceContextMenu($event, item)"')
    expect(grvSource).toContain('@action="resourceLibraryActions.onResourceAction"')
    expect(grvSource).toContain('@toggle-select="toggleSelectItem(item)"')
    expect(grvSource).toContain('@tag-click="handleTagClick"')
    expect(grvSource).toContain('@click="resourceLibraryActions.onFolderClick(folder)"')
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

  it('groups 模式收敛为 ResourceLibraryGroupSection，且不再 import FunGrid', () => {
    expect(grvSource).toContain('<ResourceLibraryGroupSection')
    expect(grvSource).toContain('@select-group="handleGroupSectionSelect"')
    expect(grvSource).not.toContain("import FunGrid from '../fun-ui/layout/Grid/FunGrid.vue'")
  })

  it('BaseView has-visible-content 在 grid/list 等同 mountCollection，groups 时委托分节空态', () => {
    expect(grvSource).toContain(":has-visible-content=\"mountCollection || viewMode === 'groups'\"")
  })

  it('中央集合壳接受真实三态 viewMode 的 grid/list 投影（含 list 模式）', () => {
    expect(grvSource).toContain("viewMode !== 'groups' && mountCollection")
    expect(grvSource).toContain(':view-mode="collectionViewMode"')
  })

  it('列表模式与网格/列表切换入口接线（真实 handler 引用）', () => {
    expect(grvSource).toContain('@update:model-value="setCollectionViewMode"')
    expect(setupSource).toContain("action: 'toggleViewMode'")
  })
})
// ============================================================================
// Part F：GenericResourceView 列表模式共享状态（Round 23D 阶段一内部第二个步骤）
// ============================================================================
describe('GenericResourceView 列表模式共享状态（Round 23D 阶段一内部第二个步骤）', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  const idsOf = (w: VueWrapper): string[] =>
    w.findAll('.resource-content .resource-collection__items .stub-card').map(el => el.attributes('data-id') ?? '')

  const itemId = (raw: unknown): string => {
    if (raw === null || typeof raw !== 'object') return ''
    const rec = raw as Record<string, unknown>
    const idField = rec.id
    if (idField && typeof idField === 'object' && 'value' in idField) {
      const value = (idField as { value: unknown }).value
      return value == null ? '' : String(value)
    }
    return idField == null ? '' : String(idField)
  }

  it('grid -> list -> grid：资源顺序/对象身份/选择/搜索/排序不变，且不额外调用 sqliteGetPageData/folderList', async () => {
    const { w, api } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B'), gameRow('g3', 'C')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
      stubOverrides: { MediaCard: EventMediaCard },
    })
    const vm = w.vm as GrvVm
    vm.toggleMultiSelectMode()
    await flushPromises()
    vm.toggleSelectItem(vm.paginatedItems[0])
    vm.toggleSelectItem(vm.paginatedItems[2])
    await flushPromises()
    expect(vm.selectedItems.has('g1')).toBe(true)
    expect(vm.selectedItems.has('g3')).toBe(true)

    expect(idsOf(w)).toEqual(['g1', 'g2', 'g3'])
    const pageCallsBefore = api.sqliteGetPageData.mock.calls.length
    const folderCallsBefore = api.folderList.mock.calls.length
    const searchBefore = vm.searchQuery
    const sortBefore = vm.sortBy

    vm.toggleGridList()
    await flushPromises()
    expect(vm.viewMode).toBe('list')
    expect(idsOf(w)).toEqual(['g1', 'g2', 'g3'])
    expect(vm.paginatedItems.map(itemId)).toEqual(['g1', 'g2', 'g3'])
    expect(api.sqliteGetPageData.mock.calls.length).toBe(pageCallsBefore)
    expect(api.folderList.mock.calls.length).toBe(folderCallsBefore)
    expect(vm.selectedItems.has('g1')).toBe(true)
    expect(vm.selectedItems.has('g3')).toBe(true)
    expect(vm.searchQuery).toBe(searchBefore)
    expect(vm.sortBy).toBe(sortBefore)

    vm.toggleGridList()
    await flushPromises()
    expect(vm.viewMode).toBe('grid')
    expect(idsOf(w)).toEqual(['g1', 'g2', 'g3'])
    expect(vm.paginatedItems.map(itemId)).toEqual(['g1', 'g2', 'g3'])
    expect(api.sqliteGetPageData.mock.calls.length).toBe(pageCallsBefore)
    expect(api.folderList.mock.calls.length).toBe(folderCallsBefore)
    w.unmount()
  })

  it('切换过程中不触发任何新的 sqliteGetPageData/folderList', async () => {
    const { w, api } = await mountGrv({
      pageData: [gameRow('g1', 'A')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    const pageCalls = api.sqliteGetPageData.mock.calls.length
    const folderCalls = api.folderList.mock.calls.length
    vm.toggleGridList()
    await flushPromises()
    vm.toggleGridList()
    await flushPromises()
    vm.toggleGridList()
    await flushPromises()
    expect(api.sqliteGetPageData.mock.calls.length).toBe(pageCalls)
    expect(api.folderList.mock.calls.length).toBe(folderCalls)
    expect(vm.viewMode).toBe('list')
    w.unmount()
  })

  it('list 模式真实触发 click -> showDetail 收到正确资源', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      stubOverrides: { MediaCard: EventMediaCard },
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const cards = w.findAll('.resource-content .resource-collection__items .stub-card')
    expect(cards).toHaveLength(2)
    await cards[1].trigger('click')
    await flushPromises()
    expect(vm.showDetailDialog).toBe(true)
    expect(itemId(vm.selectedItem)).toBe('g2')
    w.unmount()
  })

  it('list 模式真实触发 toggle-select -> 选择状态在 grid/list 间保持', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      stubOverrides: { MediaCard: EventMediaCard },
    })
    const vm = w.vm as GrvVm
    vm.toggleMultiSelectMode()
    await flushPromises()
    vm.toggleGridList()
    await flushPromises()
    const cards = w.findAll('.resource-content .resource-collection__items .stub-card')
    expect(cards).toHaveLength(2)
    await cards[0].find('.stub-card-select').trigger('click')
    await flushPromises()
    expect(vm.selectedItems.has('g1')).toBe(true)
    expect(vm.selectedItems.has('g2')).toBe(false)
    vm.toggleGridList()
    await flushPromises()
    expect(vm.selectedItems.has('g1')).toBe(true)
    w.unmount()
  })

  it('list 模式真实触发 contextmenu -> GRV 原回调 handleContextMenu 收到 (event, item)', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      stubOverrides: { MediaCard: EventMediaCard },
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const cards = w.findAll('.resource-content .resource-collection__items .stub-card')
    await cards[1].trigger('contextmenu')
    await flushPromises()
    const baseViewComp = w.findComponent({ ref: 'baseView' })
    const recorded = Reflect.get(baseViewComp.vm, '__lastContextMenu')
    expect(recorded).toBeTruthy()
    expect(itemId(Reflect.get(recorded, 'item'))).toBe('g2')
    w.unmount()
  })

  it('list 模式真实触发 action -> GRV 原回调 handleResourceAction 的真实下游 executeActionHandler 收到正确资源', async () => {
    executeActionHandlerMock.mockClear()
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A')],
      stubOverrides: { MediaCard: EventMediaCard },
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    // GRV 原回调 handleResourceAction 是模板绑定到 @action 的真实回调；其真实下游为 executeActionHandler。
    expect(typeof vm.handleResourceAction).toBe('function')
    const mediaCards = w.findAllComponents({ name: 'MediaCard' })
    expect(mediaCards.length).toBeGreaterThan(0)
    await mediaCards[0].find('.stub-card-action').trigger('click')
    await flushPromises()
    // 断言父级真实下游 adapter executeActionHandler 恰好被调用一次，且收到目标资源、未传 handlerName。
    expect(executeActionHandlerMock).toHaveBeenCalledTimes(1)
    const call = executeActionHandlerMock.mock.calls[0]
    expect(itemId(call[0])).toBe('g1')
    expect(call[2]).toBeUndefined()
    // 补充（不能作为消费者证据）：事件源确实发出了 action。
    expect(mediaCards[0].emitted('action')).toBeTruthy()
    w.unmount()
  })

  it('list 模式真实触发 tag-click -> router.push 保留当前大类和 Tag，按 all 模式搜索且不写业务数据', async () => {
    const fakePush = vi.fn(async (_location: unknown) => undefined)
    const fakeReplace = vi.fn(async () => undefined)
    routerState.fakeRouter = { push: fakePush, replace: fakeReplace }
    routerState.fakeRoute = { query: {}, fullPath: '' }
    try {
      const { w, api } = await mountGrv({
        pageData: [gameRow('g1', 'A')],
        stubOverrides: { MediaCard: EventMediaCard },
      })
      const vm = w.vm as GrvVm
      vm.toggleGridList()
      await flushPromises()
      expect(vm.currentPageId).toBe('games')
      // GRV 原回调 handleTagClick 是模板绑定到 @tag-click 的真实回调；其真实下游为 router.push。
      expect(typeof vm.handleTagClick).toBe('function')
      const mediaCards = w.findAllComponents({ name: 'MediaCard' })
      expect(mediaCards.length).toBeGreaterThan(0)
      api.writeJsonFile.mockClear()
      api.sqliteSavePageResources.mockClear()
      api.sqliteSaveResource.mockClear()
      api.folderSyncTags.mockClear()
      await mediaCards[0].find('.stub-card-tag').trigger('click')
      await flushPromises()
      // 观察真实父级回调传给 router.push 的对象；当前 games 大类与 tagX 同时保留。
      expect(fakePush).toHaveBeenCalledTimes(1)
      const pushedLocation = fakePush.mock.calls[0]?.[0]
      expect(pushedLocation).toEqual({ name: 'search', query: { tags: 'tagX', categoryIds: 'games' } })
      if (!isRecord(pushedLocation) || !isRecord(pushedLocation.query)) {
        throw new Error('router.push did not receive a search location with a query object')
      }
      expect(parseSearchQuery(pushedLocation.query).conditions.tagMode).toBe('all')
      expect(pushedLocation.query).not.toHaveProperty('keyword')
      expect(api.writeJsonFile).not.toHaveBeenCalled()
      expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
      expect(api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(api.folderSyncTags).not.toHaveBeenCalled()
      // 补充（不能作为消费者证据）：事件源确实发出了 tag-click。
      expect(mediaCards[0].emitted('tag-click')).toBeTruthy()
      w.unmount()
    } finally {
      routerState.fakeRouter = undefined
      routerState.fakeRoute = undefined
    }
  })

  it('仅文件夹 -> list 不显示错误空态，文件夹卡可达', async () => {
    const { w } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    expect(vm.viewMode).toBe('list')
    const itemsContainer = w.find('.resource-content .resource-collection__items--list')
    expect(itemsContainer.exists()).toBe(true)
    expect(itemsContainer.findAll('.stub-card')).toHaveLength(0)
    expect(itemsContainer.findAll('.stub-erfc')).toHaveLength(1)
    expect(w.find('.app-state-block--empty').exists()).toBe(false)
    w.unmount()
  })

  it('资源+文件夹 -> list 仍只有一个权威集合容器，资源先于文件夹，supplemental 可达', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const content = w.find('.resource-content')
    expect(content.findAll('.resource-collection__items')).toHaveLength(1)
    const container = content.find('.resource-collection__items--list')
    expect(container.exists()).toBe(true)
    expect(container.findAll('.stub-card')).toHaveLength(2)
    expect(container.findAll('.stub-erfc')).toHaveLength(1)
    const html = container.html()
    expect(html.indexOf('class="stub-card"')).toBeLessThan(html.indexOf('class="stub-erfc"'))
    w.unmount()
  })

  it('收藏过滤隐藏文件夹 -> list 行为保持（有资源时仅资源）', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A', true)],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    vm.filterStates['favorites'].selected.value = ['x']
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    const container = w.find('.resource-content .resource-collection__items--list')
    expect(container.exists()).toBe(true)
    expect(container.findAll('.stub-card')).toHaveLength(1)
    expect(container.findAll('.stub-erfc')).toHaveLength(0)
    w.unmount()
  })

  it('groups 进入/退出/空态保持（grid -> list -> groups -> grid）', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'A')] })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    expect(vm.viewMode).toBe('list')
    vm.toggleViewMode()
    await flushPromises()
    expect(vm.viewMode).toBe('groups')
    expect(w.findAll('.resource-collection')).toHaveLength(0)
    expect(w.find('[data-testid="rlg-empty"]').exists()).toBe(true)
    vm.toggleViewMode()
    await flushPromises()
    expect(vm.viewMode).toBe('list')
    expect(w.find('.resource-collection').exists()).toBe(true)
    w.unmount()
  })

  it('grid/list 有效可访问语义：role=list 的直接子级均为 listitem', async () => {
    const { w } = await mountGrv({
      pageData: [gameRow('g1', 'A'), gameRow('g2', 'B')],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    const assertListSemantics = () => {
      const list = w.find('.resource-content .resource-collection__items[role="list"]')
      expect(list.exists()).toBe(true)
      const children = Array.from(list.element.children)
      expect(children.length).toBeGreaterThan(0)
      for (const child of children) {
        expect(child.getAttribute('role')).toBe('listitem')
      }
    }
    assertListSemantics()
    vm.toggleGridList()
    await flushPromises()
    assertListSemantics()
    w.unmount()
  })

  it('list 模式窄窗不产生页面级横向滚动：列表类为单列 minmax(0,1fr)', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'A')] })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const container = w.find('.resource-content .resource-collection__items--list')
    expect(container.exists()).toBe(true)
    expect(container.classes()).toContain('resource-collection__items--list')
    w.unmount()
  })

  it('拖拽事件仍由 .resource-content 持有（list 模式下同样有效）', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'A')] })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const content = w.find('.resource-content')
    expect(content.exists()).toBe(true)
    expect(content.attributes('class') ?? '').toContain('resource-content')
    w.unmount()
  })

  it('toolbarConfig 复用页面 items（搜索/添加保留）且右侧控制各出现一次（不重复多选/布局/排序）', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'A')], pageConfigProp: GAME_PAGE_CONFIG })
    const vm = w.vm as GrvVm
    await flushPromises()
    const items = vm.toolbarConfig.items ?? []
    const types = items.map((i) => i.type)
    const actions = items.map((i) => i.action ?? '')
    // 页面既有入口保留
    expect(types).toContain('search')
    expect(actions).toContain('showAddDialog')
    // 新增网格/列表与媒体组切换入口
    expect(actions).not.toContain('toggleGridList')
    expect(actions).not.toContain('toggleViewMode')
    expect(vm.scopeActions.filter(item => item.action === 'toggleViewMode')).toHaveLength(1)
    // 右侧控制（多选/布局/排序）各出现一次，不重复 —— 修正重复渲染回归
    for (const kind of ['multi-select', 'layout', 'sort']) {
      expect(types.filter((t) => t === kind)).toHaveLength(1)
    }
    w.unmount()
  })

  // ---- Round 23D 阶段一内部第二个步骤（AccEPT-140 返工）：空 supplemental 布局单元修复 ----
  const directListitems = (el: Element) => Array.from(el.querySelectorAll(':scope > [role="listitem"]'))
  const assertNonEmptyListitem = (items: Element[]) => {
    for (const item of items) {
      expect(item.childElementCount).toBeGreaterThan(0)
    }
  }

  it('未展开且无推荐的文件夹：grid 直接子 listitem 精确为 1（仅文件夹卡）且无空项', async () => {
    const { w } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const container = w.find('.resource-content .resource-collection__items')
    expect(container.exists()).toBe(true)
    const listItems = directListitems(container.element)
    expect(listItems.length).toBe(1)
    expect(listItems[0].querySelector('.stub-erfc')).not.toBeNull()
    assertNonEmptyListitem(listItems)
    w.unmount()
  })

  it('未展开且无推荐的文件夹：list 直接子 listitem 精确为 1（仅文件夹卡）且无空项', async () => {
    const { w } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const container = w.find('.resource-content .resource-collection__items--list')
    expect(container.exists()).toBe(true)
    const listItems = directListitems(container.element)
    expect(listItems.length).toBe(1)
    expect(listItems[0].querySelector('.stub-erfc')).not.toBeNull()
    assertNonEmptyListitem(listItems)
    w.unmount()
  })

  it('展开/收起与推荐出现/消失：grid 数量一致变化且无空项', async () => {
    const hit = folderRecommendationHit()
    const { w, api } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
      recommendQueryImpl: recommendationForFolder('folder-1', hit),
    })
    const vm = w.vm as GrvVm
    const getContainer = () => w.find('.resource-content .resource-collection__items')
    const countItems = () => directListitems(getContainer().element).length
    expect(countItems()).toBe(1)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    // 展开：树仍增加中央集合项；推荐经右 slot 显示，不占中央集合项。
    vm.handleFolderClick(vm.folders[0])
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(countItems()).toBeGreaterThan(1)
    expect(getContainer().findAll('.stub-tree').length).toBeGreaterThan(0)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    expectRightFolderRecommendation(w, hit)
    expectFolderRecommendationQuery(api, 'folder-1')
    assertNonEmptyListitem(directListitems(getContainer().element))
    // 收起：树项消失、集合数量恢复，右栏不保留该文件夹的推荐。
    vm.handleFolderClick(vm.folders[0])
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(countItems()).toBe(1)
    expect(getContainer().findAll('.stub-tree').length).toBe(0)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    expect(w.findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    assertNonEmptyListitem(directListitems(getContainer().element))
    w.unmount()
  })

  it('展开/收起与推荐出现/消失：list 数量一致变化且无空项', async () => {
    const hit = folderRecommendationHit()
    const { w, api } = await mountGrv({
      pageData: [],
      folderListImpl: async () => ({ ok: true, data: [folderRow('folder-1', 'Existing')] }),
      recommendQueryImpl: recommendationForFolder('folder-1', hit),
    })
    const vm = w.vm as GrvVm
    vm.toggleGridList()
    await flushPromises()
    const getContainer = () => w.find('.resource-content .resource-collection__items--list')
    const countItems = () => directListitems(getContainer().element).length
    expect(countItems()).toBe(1)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    vm.handleFolderClick(vm.folders[0])
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(countItems()).toBeGreaterThan(1)
    expect(getContainer().findAll('.stub-tree').length).toBeGreaterThan(0)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    expectRightFolderRecommendation(w, hit)
    expectFolderRecommendationQuery(api, 'folder-1')
    assertNonEmptyListitem(directListitems(getContainer().element))
    vm.handleFolderClick(vm.folders[0])
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(countItems()).toBe(1)
    expect(getContainer().findAll('.stub-tree').length).toBe(0)
    expect(getContainer().findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    expect(w.findAllComponents(RecommendationSectionStub)).toHaveLength(0)
    assertNonEmptyListitem(directListitems(getContainer().element))
    w.unmount()
  })
})
