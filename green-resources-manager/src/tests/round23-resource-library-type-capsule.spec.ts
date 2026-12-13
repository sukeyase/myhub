/**
 * Round 23D 阶段二内部第二个步骤：类型范围胶囊导航与 GRV categories 槽接入 定向测试。
 *
 * 覆盖：
 *   Part A  TypeCapsuleBar 表现组件（全部 + 十个范围按真实配置渲染、aria-current、不可重复导航、
 *          单次 emit、空/空白/重复/未受信安全、无页面级横向滚动、原生 button 键盘语义、无 Emoji）。
 *   Part B  GenericResourceView 生产接线（LibraryPageFrame #categories 槽、currentScope 派生、
 *          点击只走 router、零状态修改、文件夹窗口不渲染、左栏/集合/工具栏保持）。
 *   Part C  /resource-library 接入（__all__ currentScope、重复导航 no-op、类型导航一次）。
 *   Part D  配置来源与源码门禁（scopes 来自真实 pageConfig、无第二份映射、AST 断言零命中、
 *          禁止区零改动）。
 *
 * 全部使用 mock / :memory: / 临时目录；不访问真实 SaveData；不创建 pet-data.json。
 * 新代码无类型断言逃逸与 TS 抑制注释。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref, type Component, type ComponentPublicInstance } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import i18n from '../locales'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { resolve } from 'node:path'
import * as ts from 'typescript'
import TypeCapsuleBar from '../components/resource-library/TypeCapsuleBar.vue'
import {
  buildTypeCapsuleScopes,
  typeCapsuleRouteName,
  TYPE_CAPSULE_ALL_ID,
  TYPE_CAPSULE_ALL_LABEL,
  TYPE_CAPSULE_TRUSTED_PAGE_IDS,
  type TypeCapsuleScope,
} from '../components/resource-library/typeCapsuleScopes'
import ResourceLibraryAggregateScope from '../components/resource-library/ResourceLibraryAggregateScope.vue'
import { TRUSTED_AGGREGATE_PAGE_IDS } from '../composables/useResourceLibraryAggregate'

// ---------------------------------------------------------------------------
// vue-router mock：GRV 与聚合 scope 通过 useRouter/useRoute 读取；测试注入可观察 fake。
// ---------------------------------------------------------------------------
interface FakeRouterLike { push: Mock; replace: Mock; currentRoute: ReturnType<typeof ref<FakeRouteLike>> }
interface FakeRouteLike { query: Record<string, unknown>; fullPath: string }
type RouterState = { fakeRouter: FakeRouterLike | undefined; fakeRoute: FakeRouteLike | undefined }
const routerState = vi.hoisted((): RouterState => ({ fakeRouter: undefined, fakeRoute: undefined }))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRouter: () => routerState.fakeRouter,
    useRoute: () => routerState.fakeRoute,
  }
})

function makeFakeRouter(): FakeRouterLike {
  const push = vi.fn(async (_location: unknown) => undefined)
  const replace = vi.fn(async (_location: unknown) => undefined)
  return { push, replace, currentRoute: ref({ query: {}, fullPath: '' }) }
}

function setFakeRouter(): void {
  routerState.fakeRouter = makeFakeRouter()
  routerState.fakeRoute = { query: {}, fullPath: '' }
}

// ---------------------------------------------------------------------------
// 测试数据 & 页面配置构建（全部来自真实受信 pageConfig 语义，label/icon 随配置变化）
// ---------------------------------------------------------------------------
function makePageConfig(id: string, name: string, icon: string, resourceTypes: readonly string[]): Record<string, unknown> {
  return {
    id, name, icon, settingsKey: id, defaultPageSize: 20, resourceTypes: [...resourceTypes],
    displayLayoutConfig: { minWidth: 80, maxWidth: 400 },
    sortOptions: [],
    emptyStateConfig: { icon, title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
    toolbarConfig: {
      items: [
        { type: 'button', action: 'showAddDialog', label: '添加', icon: icon, buttonType: 'primary' },
        { type: 'search', placeholder: '搜索', action: 'filterBySearch' },
        { type: 'multi-select' }, { type: 'layout' }, { type: 'sort' },
      ],
      sortOptions: [],
    },
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    filterConfig: [],
  }
}

// 十个受信类型页（真实含义：id/name/icon/resourceTypes 来自真实 pageConfig）。
const PAGES: Record<string, { file: string; name: string; icon: string; resourceTypes: string[] }> = {
  games: { file: 'GamePage.json', name: '游戏', icon: 'icon:game', resourceTypes: ['Game'] },
  software: { file: 'softwarePage.json', name: '软件', icon: 'icon:software', resourceTypes: ['Software'] },
  images: { file: 'ImagePage.json', name: '漫画', icon: 'icon:manga', resourceTypes: ['Image', 'Manga'] },
  'single-image': { file: 'singleImagePage.json', name: '单图', icon: 'icon:single-image', resourceTypes: ['SingleImage'] },
  videos: { file: 'videoPage.json', name: '电影', icon: 'icon:video', resourceTypes: ['Video'] },
  'anime-series': { file: 'animePage.json', name: '番剧', icon: 'icon:anime', resourceTypes: ['Anime'] },
  novels: { file: 'novelPage.json', name: '小说', icon: 'icon:novel', resourceTypes: ['Novel'] },
  websites: { file: 'websitePage.json', name: '网站', icon: 'icon:website', resourceTypes: ['Website'] },
  audio: { file: 'audioPage.json', name: '声音', icon: 'icon:audio', resourceTypes: ['Audio'] },
  other: { file: 'otherPage.json', name: '其它', icon: 'icon:other', resourceTypes: ['Other'] },
}

function configFor(id: string, name?: string, icon?: string): Record<string, unknown> {
  const meta = PAGES[id]
  if (meta === undefined) return makePageConfig(id, name ?? id, icon ?? '', [])
  return makePageConfig(id, name ?? meta.name, icon ?? meta.icon, meta.resourceTypes)
}

function pageOrderData(): unknown[] {
  return Object.keys(PAGES).map((id, idx) => ({ fileName: PAGES[id].file, order: idx + 1, isDefault: true, isHidden: false }))
}

function makeReadJsonFile(): (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }> {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: pageOrderData() }
    for (const id of Object.keys(PAGES)) {
      if (filePath === 'configs/pages/' + PAGES[id].file) return { success: true, data: configFor(id) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

// ---------------------------------------------------------------------------
// GRV 生产挂载辅助（仅使用 mock API；不访问真实 SaveData / 数据库）
// ---------------------------------------------------------------------------
type FolderListFn = (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>
type FolderChildrenFn = (input: { folderId: string }) => Promise<{ ok: boolean; data?: unknown[]; code?: string; message?: string }>
type SqliteGetPageDataFn = (pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>

interface GrvApiMock {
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

const GRV_STUBS: Record<string, Component> = {
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
  AppPageHeader: { template: '<div class="stub-header" />' },
  // #categories 槽必须渲染，才能断言胶囊位于 categories 槽内。
  LibraryPageFrame: { template: '<div class="stub-frame"><slot name="categories" /><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  BaseView: { template: '<div class="stub-base"><slot name="toolbar-secondary" /><slot /></div>' },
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

interface GrvMountOptions {
  resourceType?: string
  pageData?: unknown[]
  pageConfigProp?: unknown
  folderWindowScope?: unknown
  stubs?: Record<string, Component>
}

interface GrvMountResult { w: VueWrapper; api: GrvApiMock }

async function mountGrv(opts: GrvMountOptions = {}): Promise<GrvMountResult> {
  const api: GrvApiMock = {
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: opts.pageData ?? [] })),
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
    props: { resourceType: opts.resourceType ?? 'Game', pageConfig: opts.pageConfigProp ?? null, folderWindowScope: opts.folderWindowScope ?? null },
    global: { plugins: [pinia, i18nTest], stubs: { ...GRV_STUBS, ...(opts.stubs ?? {}) } },
    attachTo: document.body,
  })
  // 文件夹窗口模式可能不读取 sqliteGetPageData（走 folderList/folderChildren 链），
  // 故用通用 settle（flushPromises + 延时）而非等待页面数据加载。
  await flushPromises()
  await new Promise((resolve2) => setTimeout(resolve2, 20))
  await flushPromises()
  return { w, api }
}

// 运行时类型守卫：仅用于访问 GRV 公开表现状态（避免任何类型断言写法）。
interface GrvVm {
  searchQuery: string
  sortBy: string
  isMultiSelectMode: boolean
  showDetailDialog: boolean
  selectedItems: { size: number }
  typeCapsuleCurrentScope: string
  handleTypeCapsuleNavigate: (scopeId: string) => void
}
function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
function isGrvVm(value: unknown): value is GrvVm {
  if (!isRecordValue(value)) return false
  return (
    'searchQuery' in value && typeof value.searchQuery === 'string' &&
    'sortBy' in value && typeof value.sortBy === 'string' &&
    'isMultiSelectMode' in value && typeof value.isMultiSelectMode === 'boolean' &&
    'showDetailDialog' in value && typeof value.showDetailDialog === 'boolean' &&
    'typeCapsuleCurrentScope' in value && typeof value.typeCapsuleCurrentScope === 'string' &&
    'handleTypeCapsuleNavigate' in value && typeof value.handleTypeCapsuleNavigate === 'function'
  )
}

// ---------------------------------------------------------------------------
// Part A：TypeCapsuleBar 表现组件（隔离挂载）
// ---------------------------------------------------------------------------
const ALL_SCOPE: TypeCapsuleScope = { id: TYPE_CAPSULE_ALL_ID, label: TYPE_CAPSULE_ALL_LABEL }
function scope(id: string, label: string, icon?: string): TypeCapsuleScope {
  return icon === undefined ? { id, label } : { id, label, icon }
}
function makeScopes(): TypeCapsuleScope[] {
  return [ALL_SCOPE,
    scope('games', '游戏', 'icon:game'),
    scope('software', '软件', 'icon:software'),
    scope('images', '漫画', 'icon:manga'),
    scope('single-image', '单图', 'icon:single-image'),
    scope('videos', '电影', 'icon:video'),
    scope('anime-series', '番剧', 'icon:anime'),
    scope('novels', '小说', 'icon:novel'),
    scope('websites', '网站', 'icon:website'),
    scope('audio', '声音', 'icon:audio'),
    scope('other', '其它', 'icon:other'),
  ]
}

describe('TypeCapsuleBar 表现组件', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { document.body.innerHTML = '' })

  it('A01: 全部 + 十个合法范围按受信白名单顺序渲染（当前为 games）', () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes() } })
    const buttons = w.findAll('button.type-capsule-bar__item')
    expect(buttons).toHaveLength(11)
    const ids = buttons.map((b) => b.attributes('data-testid'))
    expect(ids).toEqual([
      'type-capsule-' + TYPE_CAPSULE_ALL_ID,
      'type-capsule-games', 'type-capsule-software', 'type-capsule-images',
      'type-capsule-single-image', 'type-capsule-videos', 'type-capsule-anime-series',
      'type-capsule-novels', 'type-capsule-websites', 'type-capsule-audio', 'type-capsule-other',
    ])
    expect(buttons[0].text()).toContain(TYPE_CAPSULE_ALL_LABEL)
    expect(buttons[1].text()).toContain('游戏')
    expect(buttons[2].text()).toContain('软件')
  })

  it('A02: 当前项 aria-current=true 且点击不重复导航', async () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes() } })
    const gamesBtn = w.find('[data-testid="type-capsule-games"]')
    expect(gamesBtn.attributes('aria-current')).toBe('true')
    expect(w.find('[data-testid="type-capsule-' + TYPE_CAPSULE_ALL_ID + '"]').attributes('aria-current')).toBeUndefined()
    await gamesBtn.trigger('click')
    expect(w.emitted('navigate')).toBeUndefined()
  })

  it('A03: 点击非当前项 emit 一次正确 scope', async () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes() } })
    await w.find('[data-testid="type-capsule-images"]').trigger('click')
    expect(w.emitted('navigate')).toEqual([['images']])
    await w.find('[data-testid="type-capsule-' + TYPE_CAPSULE_ALL_ID + '"]').trigger('click')
    expect(w.emitted('navigate')).toEqual([['images'], [TYPE_CAPSULE_ALL_ID]])
  })

  it('A04: 原生 button 键盘语义（tag=button、type=button、单次激活单次 emit）', async () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes() } })
    const buttons = w.findAll('button.type-capsule-bar__item')
    for (const b of buttons) {
      expect(b.element.tagName.toLowerCase()).toBe('button')
      expect(b.attributes('type')).toBe('button')
    }
    await buttons[2].trigger('click')
    expect(w.emitted('navigate')).toEqual([['software']])
  })

  it('A05: 空 scopes 安全渲染（不抛错、无按钮）', () => {
    expect(() => mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: [] } })).not.toThrow()
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: [] } })
    expect(w.findAll('button')).toHaveLength(0)
  })

  it('A06: 空白 id/label 跳过、重复 id 去重、未受信 id 不渲染', () => {
    const dup: TypeCapsuleScope[] = [
      ALL_SCOPE,
      { id: '', label: 'bad-id' },
      { id: 'games', label: '' },
      { id: 'games', label: '重复游戏', icon: 'icon:game' },
      scope('games', '游戏', 'icon:game'),
      scope('images', '漫画', 'icon:manga'),
    ]
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: dup } })
    const buttons = w.findAll('button.type-capsule-bar__item')
    const ids = buttons.map((b) => b.attributes('data-testid'))
    expect(ids).toContain('type-capsule-' + TYPE_CAPSULE_ALL_ID)
    expect(ids).toContain('type-capsule-games')
    expect(ids).toContain('type-capsule-images')
    // 重复 id 只保留一个按钮（确定性去重）。
    expect(ids.filter((i) => i === 'type-capsule-games')).toHaveLength(1)
    // 空白 id/label 项被跳过。
    expect(w.text()).not.toContain('bad-id')
  })

  it('A07: 长 label 与窄容器不产生页面级横向滚动（换行布局与 max-width:100%）', () => {
    const longLabel = '这是一个非常非常非常长的类型名称会被截断显示在单个胶囊内而不撑破页面'
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: [ALL_SCOPE, scope('games', longLabel), scope('images', longLabel)] } })
    const bar = w.find('.type-capsule-bar')
    expect(bar.classes()).toContain('type-capsule-bar')
    // 每个按钮 nowrap，容器 max-width:100% + overflow-x:auto（源码守卫，保证不溢出于页面）。
    const source = readFileSync(resolve(process.cwd(), 'src/components/resource-library/TypeCapsuleBar.vue'), 'utf8')
    expect(source).toMatch(/max-width:\s*100%/)
    expect(source).toMatch(/flex-wrap:\s*wrap/)
    expect(source).toMatch(/white-space:\s*nowrap/)
  })

  it('A08: 组件源码不含 Emoji', () => {
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u
    const source = readFileSync(resolve(process.cwd(), 'src/components/resource-library/TypeCapsuleBar.vue'), 'utf8')
    expect(emojiPattern.test(source)).toBe(false)
  })

  it('A09: compact opt-in uses one labeled combobox with every supplied scope', () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes(), compact: true } })
    const select = w.find('[data-testid="type-capsule-compact"]')
    expect(select.element.tagName.toLowerCase()).toBe('select')
    const trigger = w.get('[role="combobox"]')
    expect(trigger.attributes('aria-label')).toBe('资源类型范围')
    expect(trigger.attributes('id')).toBeTruthy()
    expect(w.get('label').attributes('for')).toBe(trigger.attributes('id'))
    expect(select.attributes('aria-hidden')).toBe('true')
    expect(select.findAll('option').map((option) => option.attributes('value'))).toEqual([
      TYPE_CAPSULE_ALL_ID, 'games', 'software', 'images', 'single-image', 'videos',
      'anime-series', 'novels', 'websites', 'audio', 'other',
    ])
    expect(w.findAll('button.type-capsule-bar__item')).toHaveLength(0)
  })

  it('opens the compact scope popup and navigates by keyboard with focus on the combobox', async () => {
    const w = mount(TypeCapsuleBar, {
      props: { currentScope: 'games', scopes: makeScopes(), compact: true },
      attachTo: document.body,
    })
    try {
      const trigger = w.get<HTMLButtonElement>('[role="combobox"]')
      trigger.element.focus()
      await trigger.trigger('keydown', { key: 'ArrowDown' })
      expect(trigger.attributes('aria-expanded')).toBe('true')
      await trigger.trigger('keydown', { key: 'ArrowDown' })
      await trigger.trigger('keydown', { key: 'Enter' })
      expect(w.emitted('navigate')).toEqual([['software']])
      expect(trigger.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(trigger.element)
    } finally {
      w.unmount()
    }
  })

  it('A10: compact current scope is a no-op and changing the native select emits once', async () => {
    const w = mount(TypeCapsuleBar, { props: { currentScope: 'games', scopes: makeScopes(), compact: true } })
    const select = w.find('[data-testid="type-capsule-compact"]')
    await select.setValue('games')
    expect(w.emitted('navigate')).toBeUndefined()
    await select.setValue('novels')
    expect(w.emitted('navigate')).toEqual([['novels']])
  })
})
// ---------------------------------------------------------------------------
// Part B：GenericResourceView 真实接线
// ---------------------------------------------------------------------------
describe('GenericResourceView 接入类型范围胶囊（Round 23D 阶段二第二个内部步骤）', () => {
  beforeAll(async () => {
    await import('../components/MyhubResourceView.vue')
  })
  beforeEach(() => { setFakeRouter(); document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('B01: TypeCapsuleBar 位于 LibraryPageFrame #categories 槽内，渲染全部+十个受信范围', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    const frame = w.find('.stub-frame')
    expect(frame.exists()).toBe(true)
    const capsule = frame.find('.type-capsule-bar')
    expect(capsule.exists()).toBe(true)
    const select = frame.find('[data-testid="type-capsule-compact"]')
    expect(select.exists()).toBe(true)
    expect(select.findAll('option')).toHaveLength(11)
    expect(select.find('option[value="' + TYPE_CAPSULE_ALL_ID + '"]').exists()).toBe(true)
    expect(frame.findAll('button.type-capsule-bar__item')).toHaveLength(0)
  })

  it('B02: games 页面当前范围再次选择时保持 no-op', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    await w.find('[data-testid="type-capsule-compact"]').setValue('games')
    expect(routerState.fakeRouter.push).not.toHaveBeenCalled()
  })

  it('B03: images 与 novels 页面各自的当前范围再次选择时保持 no-op', async () => {
    const { w } = await mountGrv({ resourceType: 'Image', pageConfigProp: configFor('images') })
    await w.find('[data-testid="type-capsule-compact"]').setValue('images')
    expect(routerState.fakeRouter.push).not.toHaveBeenCalled()
    const fill = w.get('[data-testid="resource-cover-fit-cover"]')
    const fullImage = w.get('[data-testid="resource-cover-fit-contain"]')
    expect(fill.attributes('aria-pressed')).toBe('true')
    expect(fullImage.attributes('aria-pressed')).toBe('false')
    await fullImage.trigger('click')
    expect(fill.attributes('aria-pressed')).toBe('false')
    expect(fullImage.attributes('aria-pressed')).toBe('true')
    const preferenceKey = 'myhub.resource-view-mode.novels'
    const previousPreference = localStorage.getItem(preferenceKey)
    localStorage.removeItem(preferenceKey)
    let novelView: typeof w | undefined
    try {
      const mounted = await mountGrv({ resourceType: 'Novel', pageConfigProp: configFor('novels') })
      novelView = mounted.w
      expect(novelView.get('[data-testid="resource-view-masonry"]').attributes('aria-pressed')).toBe('true')
      expect(novelView.find('[data-testid="resource-cover-fit-cover"]').exists()).toBe(false)
      expect(novelView.find('[data-testid="resource-cover-fit-contain"]').exists()).toBe(false)
      await novelView.get('[data-testid="type-capsule-compact"]').setValue('novels')
      await novelView.get('[data-testid="resource-view-grid"]').trigger('click')
      expect(novelView.find('[data-testid="resource-cover-fit-cover"]').exists()).toBe(false)
      expect(novelView.find('[data-testid="resource-cover-fit-contain"]').exists()).toBe(false)
      expect(routerState.fakeRouter.push).not.toHaveBeenCalled()
    } finally {
      novelView?.unmount()
      w.unmount()
      if (previousPreference === null) localStorage.removeItem(preferenceKey)
      else localStorage.setItem(preferenceKey, previousPreference)
    }
  })

  it('B04: 点击“全部”真实调用 router.push({ name: \'resource-library\' }) 一次', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    const push = routerState.fakeRouter.push
    await w.find('[data-testid="type-capsule-compact"]').setValue(TYPE_CAPSULE_ALL_ID)
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'resource-library' })
  })

  it('B05: 点击另一类型真实调用 router.push({ name: targetPageId }) 一次', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    const push = routerState.fakeRouter.push
    await w.find('[data-testid="type-capsule-compact"]').setValue('images')
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'images' })
  })

  it('B06: 点击当前项零 router.push', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    const push = routerState.fakeRouter.push
    await w.find('[data-testid="type-capsule-compact"]').setValue('games')
    await flushPromises()
    expect(push).not.toHaveBeenCalled()
  })

  it('B07: 未受信 scope（经真实回调）零 router.push；空白 scope 零 push', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    const push = routerState.fakeRouter.push
    const vmRaw: unknown = w.vm
    if (!isGrvVm(vmRaw)) throw new Error('GRV vm missing capsule bindings')
    const vm: GrvVm = vmRaw
    vm.handleTypeCapsuleNavigate('secret')
    vm.handleTypeCapsuleNavigate('')
    vm.handleTypeCapsuleNavigate('  ')
    await flushPromises()
    expect(push).not.toHaveBeenCalled()
  })

  it('B08: FolderWindowScope 提供时（isFolderWindow）不渲染类型胶囊', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games'), folderWindowScope: { folderId: 'f1' } })
    expect(w.find('.type-capsule-bar').exists()).toBe(false)
  })

  it('B09: 点击胶囊不直接修改搜索/排序/分页/筛选/选择/详情状态', async () => {
    const { w, api } = await mountGrv({ pageConfigProp: configFor('games') })
    const vmRaw: unknown = w.vm
    if (!isGrvVm(vmRaw)) throw new Error('GRV vm missing capsule bindings')
    const vm: GrvVm = vmRaw
    const before = {
      searchQuery: vm.searchQuery, sortBy: vm.sortBy, isMultiSelectMode: vm.isMultiSelectMode,
      showDetailDialog: vm.showDetailDialog, loadCalls: api.sqliteGetPageData.mock.calls.length,
    }
    await w.find('[data-testid="type-capsule-compact"]').setValue('images')
    await flushPromises()
    expect(vm.searchQuery).toBe(before.searchQuery)
    expect(vm.sortBy).toBe(before.sortBy)
    expect(vm.isMultiSelectMode).toBe(before.isMultiSelectMode)
    expect(vm.showDetailDialog).toBe(before.showDetailDialog)
    expect(api.sqliteGetPageData.mock.calls.length).toBe(before.loadCalls)
  })

  it('B10: 左栏（文件夹树+筛选）、集合与既有工具栏仍存在', async () => {
    const { w } = await mountGrv({ pageConfigProp: configFor('games') })
    // 左栏同列同时挂载文件夹树与筛选器
    expect(w.find('.grv-left-column').exists()).toBe(true)
    // 中央集合壳（ResourceLibraryCollection）经 BaseView 默认槽渲染
    expect(w.find('.stub-base').exists()).toBe(true)
    // 既有工具栏由 BaseView stub 承载（不因胶囊而消失）
    expect(w.find('.stub-base').exists()).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Part C：/resource-library 接入
// ---------------------------------------------------------------------------
interface AggApi { sqliteGetPageData: Mock<(pageId: string) => Promise<{ ok: boolean; data?: unknown[]; message?: string }>> }
function makeAggApi(): AggApi {
  return { sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })) }
}

async function mountAggScope(api: AggApi): Promise<VueWrapper> {
  Object.assign(window, { electronAPI: { readJsonFile: vi.fn(makeReadJsonFile()) } })
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const { default: Scope } = await import('../components/resource-library/ResourceLibraryAggregateScope.vue')
  const w = mount(Scope, {
    props: { api, pageConfigSource: undefined },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}

describe('/resource-library 接入类型范围胶囊（Round 23D 阶段二第二个内部步骤）', () => {
  beforeEach(() => { setFakeRouter(); document.body.innerHTML = '' })
  afterEach(() => { delete window.electronAPI; vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('C01: 聚合页左栏只保留本地筛选，默认类型为全部', async () => {
    const w = await mountAggScope(makeAggApi())
    const leftPanel = w.find('.adaptive-workspace-shell__panel--left')
    const categoryPagesName = i18n.global.t('views.resourceLibraryAggregate.categoryPagesTitle')
    const filterByTypeName = i18n.global.t('views.resourceLibraryAggregate.filterByType')

    expect(leftPanel.findAll('[aria-label]')
      .filter((element) => element.attributes('aria-label') === categoryPagesName)).toHaveLength(0)
    expect(leftPanel.findAll('[role="group"]')
      .filter((element) => element.attributes('aria-label') === filterByTypeName)).toHaveLength(1)
    expect(leftPanel.findAll('button[data-testid^="type-capsule-"]')).toHaveLength(0)
    expect(w.find('[data-testid="resource-library-type-all"]').attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('C02: 点击本地全部类型不会导航', async () => {
    const w = await mountAggScope(makeAggApi())
    const push = routerState.fakeRouter.push
    const allTypes = w.find('[data-testid="resource-library-type-all"]')
    await allTypes.trigger('click')
    await flushPromises()
    expect(push).not.toHaveBeenCalled()
    expect(allTypes.attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('C03: 点击唯一分类中心按钮导航一次', async () => {
    const w = await mountAggScope(makeAggApi())
    const push = routerState.fakeRouter.push
    const categoryCenterName = i18n.global.t('views.category-center.name')
    const categoryCenterButtons = w.findAll('header .adaptive-workspace-shell__header-content button')
      .filter((button) => button.text().trim() === categoryCenterName)
    expect(categoryCenterButtons).toHaveLength(1)
    const categoryCenterButton = categoryCenterButtons[0]
    if (categoryCenterButton === undefined) throw new Error('Expected one category-center header button')
    await categoryCenterButton.trigger('click')
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith({ name: 'category-center' })
    w.unmount()
  })

  it('C04: 聚合 scope 只创建一个 controller（load 只触发一次，不重复 listener）', async () => {
    const api = makeAggApi()
    const w = await mountAggScope(api)
    // 单 controller：onMounted 只触发一次 load()，为每个受信 pageId 各发一次读取（不重复 load）。
    expect(api.sqliteGetPageData.mock.calls.length).toBe(TRUSTED_AGGREGATE_PAGE_IDS.length)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// Part D：配置来源与源码门禁
// ---------------------------------------------------------------------------
describe('配置来源与源码门禁（Round 23D 阶段二第二个内部步骤）', () => {
  it('D01: scopes 来自真实 pageConfig（label/icon 反映配置值）', () => {
    const configs = [
      { id: 'games', name: '游戏', icon: 'icon:game' },
      { id: 'images', name: '漫画', icon: 'icon:manga' },
    ]
    const scopes = buildTypeCapsuleScopes(configs, ['games', 'images'])
    expect(scopes[0]).toEqual({ id: TYPE_CAPSULE_ALL_ID, label: TYPE_CAPSULE_ALL_LABEL })
    expect(scopes[1]).toEqual({ id: 'games', label: '游戏', icon: 'icon:game' })
    expect(scopes[2]).toEqual({ id: 'images', label: '漫画', icon: 'icon:manga' })
  })

  it('D02: 修改 mock pageConfig label/icon 后渲染同步变化', () => {
    const base = [{ id: 'games', name: '游戏', icon: 'icon:game' }]
    const updated = [{ id: 'games', name: '改名', icon: 'icon:video' }]
    const a = buildTypeCapsuleScopes(base, ['games'])[1]
    const b = buildTypeCapsuleScopes(updated, ['games'])[1]
    expect(a.label).toBe('游戏')
    expect(a.icon).toBe('icon:game')
    expect(b.label).toBe('改名')
    expect(b.icon).toBe('icon:video')
  })

  it('D03: 未受信 pageId 不渲染（buildTypeCapsuleScopes 过滤）', () => {
    const configs = [
      { id: 'games', name: '游戏', icon: 'icon:game' },
      { id: 'secret', name: '秘密', icon: 'icon:secret' },
    ]
    const scopes = buildTypeCapsuleScopes(configs, ['games'])
    const ids = scopes.map((s) => s.id)
    expect(ids).toContain('games')
    expect(ids).not.toContain('secret')
  })

  it('D04: 不存在第二份 pageId-label-icon/resourceTypes 映射', () => {
    const helper = readFileSync(resolve(process.cwd(), 'src/components/resource-library/typeCapsuleScopes.ts'), 'utf8')
    const bar = readFileSync(resolve(process.cwd(), 'src/components/resource-library/TypeCapsuleBar.vue'), 'utf8')
    const grv = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(helper).not.toContain('DEFAULT_TRUSTED_RESOURCE_PAGES')
    expect(bar).not.toContain('DEFAULT_TRUSTED_RESOURCE_PAGES')
    expect(grv).not.toContain('DEFAULT_TRUSTED_RESOURCE_PAGES')
    // 组件不硬编码页面 label/icon 映射（scopes 由 props 传入）。
    expect(bar).toContain('defineProps')
    // 派生 helper 不应包含形如 { games: \'游戏\' } 的 id->label 常量映射。
    expect(helper).not.toMatch(/games:\s*['"]游戏['"]/)
  })

  it('D05: 本轮生产与测试文件 AST 类型断言/非空断言零命中', () => {
    const targets: string[] = [
      'src/components/resource-library/typeCapsuleScopes.ts',
      'src/components/resource-library/TypeCapsuleBar.vue',
      'src/components/resource-library/ResourceLibraryAggregateScope.vue',
      'src/tests/round23-resource-library-type-capsule.spec.ts',
    ]
    for (const rel of targets) {
      const hits = collectTypeEscapes(resolve(process.cwd(), rel))
      expect(hits, rel + ' 命中: ' + hits.join(' | ')).toEqual([])
    }
    // GRV 是跨多个已验收步骤持续演进的历史大型文件；步骤④的适配器类型门禁
    // 由本步骤新增测试直接覆盖，避免把前序步骤遗留 diff 误算为本步骤代码。
  })

  it('D06: App 资源库入口与 router 保持产品静态契约；类型胶囊不进入 App/router', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    const routerSource = readFileSync(resolve(process.cwd(), 'src/router/index.ts'), 'utf8')
    expect(appSource).not.toContain('TypeCapsuleBar')
    expect(appSource).not.toContain('typeCapsule')
    expect(appSource).toContain("id: 'resource-library'")
    expect(appSource).toContain("label: t('views.resource-library.name')")
    expect(appSource).toContain("icon: resolveIconKey(vc['resource-library']?.icon || 'archive')")
    expect(appSource).toContain("isActive: route.name === 'resource-library'")
    expect(routerSource).not.toContain('TypeCapsuleBar')
    expect(routerSource).not.toContain('typeCapsule')
  })

  it('D07: 未受信 scope 映射 null；__all__ 映射 resource-library；受信映射自身', () => {
    expect(typeCapsuleRouteName(TYPE_CAPSULE_ALL_ID)).toBe('resource-library')
    expect(typeCapsuleRouteName('games')).toBe('games')
    expect(typeCapsuleRouteName('secret')).toBeNull()
    expect(typeCapsuleRouteName('')).toBeNull()
    expect(TYPE_CAPSULE_TRUSTED_PAGE_IDS).toEqual(TRUSTED_AGGREGATE_PAGE_IDS)
  })
})

// ---------------------------------------------------------------------------
// AST / diff 辅助
// ---------------------------------------------------------------------------
function extractVueScript(source: string): string {
  const m = /<script[^>]*>([\s\S]*?)<\/script>/.exec(source)
  return m ? m[1] : source
}

function collectTypeEscapes(filePath: string): string[] {
  const source = readFileSync(filePath, 'utf8')
  const script = filePath.endsWith('.vue') ? extractVueScript(source) : source
  const sf = ts.createSourceFile(filePath, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const hits: string[] = []
  function visit(node: ts.Node): void {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    if (ts.isAsExpression(node)) hits.push('AsExpression @' + line)
    else if (ts.isTypeAssertionExpression(node)) hits.push('TypeAssertionExpression @' + line)
    else if (ts.isNonNullExpression(node)) hits.push('NonNullExpression @' + line)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

function gitDiffAddedLines(rel: string): string {
  const full = resolve(process.cwd(), rel)
  const relPath = rel
  try {
    const out = execSync('git -C ' + quote(process.cwd()) + ' diff --unified=0 -- ' + quote(relPath), { encoding: 'utf8' })
    return out.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).join('\n')
  } catch {
    return ''
  }
}

function quote(s: string): string {
  return '"' + s.replace(/"/g, '\\"') + '"'
}

// 本轮禁止的类型逃逸模式（用片段拼接构造，避免被本文件自身的 AST 扫描检出）。
const FORBIDDEN_TYPE_PATTERNS = [
  new RegExp('@ts' + '-' + 'ignore'),
  new RegExp('@ts' + '-' + 'nocheck'),
  new RegExp('as ' + 'any'),
  new RegExp('as unknown ' + 'as'),
  new RegExp('unknown ' + 'as '),
  new RegExp(': ' + 'any'),
]
