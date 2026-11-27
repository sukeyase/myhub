/**
 * Round 23D 阶段三·第二个内部步骤 — 相似推荐结果投影与反馈事件接入 定向测试。
 *
 * 核心目标：
 *  - ResourceLibraryContextContent 经明确推荐投影 props（detailRecommendations.state 只读投影）
 *    渲染既有 RecommendationSection，并经 typed events 回传 GRV 既有推荐与反馈链。
 *  - GenericResourceView 继续唯一持有 detailRecommendations（useRecommendations 实例）。
 *  - 详情反馈回到 detail owner（detailRecommendations.refresh），folder owner 不被错误刷新。
 *  - FolderWindowPage 仍绝不渲染详情推荐。
 *  - A→B 晚到结果隔离复用既有 useRecommendations 身份/代次门禁。
 *  - DATABASE_BUSY / errorCode 原样投影到表现层。
 *
 * 门禁：真实组件挂载 + 真实 DOM 事件 + 生产回调（feedbackService / recommendQuery）验证；
 *      不得用子组件 emitted() 冒充父组件实际收到事件。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { DOMWrapper, mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

import { setLanguage, getCurrentLanguage } from '../locales'
import i18n from '../locales'
import { __resetFavoriteQueues } from '../services/favoriteService'

import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import type { RecommendationHit, RecommendationResult, RecommendationQueryInput } from '../types/recommendation'

type ResourceLibraryContextProps = InstanceType<typeof ResourceLibraryContextContent>['$props']

const originalLanguage = getCurrentLanguage()
const FEEDBACK_KEY = 'grm-recommendation-feedback'
const mountedWrappers = new Set<VueWrapper>()
let originalFeedback: string | null = null

beforeEach(() => {
  setLanguage('zh-CN')
  __resetFavoriteQueues()
  originalFeedback = window.localStorage.getItem(FEEDBACK_KEY)
  window.localStorage.removeItem(FEEDBACK_KEY)
})
afterEach(async () => {
  // 单一清理入口：断言失败也先卸载真实组件，再释放全局 API / mock。
  try {
    for (const wrapper of mountedWrappers) wrapper.unmount()
    await flushPromises()
  } finally {
    mountedWrappers.clear()
    if (originalFeedback === null) window.localStorage.removeItem(FEEDBACK_KEY)
    else window.localStorage.setItem(FEEDBACK_KEY, originalFeedback)
    setLanguage(originalLanguage)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  }
})

function ownWrapper(wrapper: VueWrapper): VueWrapper {
  mountedWrappers.add(wrapper)
  return wrapper
}

function clearFeedbackDialog(wrapper: VueWrapper): DOMWrapper<HTMLElement> {
  const dialogs = document.body.querySelectorAll<HTMLElement>('.rec-confirm-overlay')
  expect(dialogs).toHaveLength(1)
  const overlay = dialogs[0]
  if (!overlay) throw new Error('Expected the body-Teleported clear-feedback dialog')
  expect(overlay.parentElement).toBe(document.body)
  expect(wrapper.element.contains(overlay)).toBe(false)
  expect(overlay.dataset.layout).toBe('context')
  expect(overlay.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true')
  return new DOMWrapper(overlay)
}

async function expectRecommendation(wrapper: VueWrapper, title: string): Promise<void> {
  await vi.waitFor(async () => {
    await flushPromises()
    expect(wrapper.find('.recommendation-card .rc-title').text()).toBe(title)
  })
}

// ---------- runtime guards（零类型断言） ----------
function isRecordValue(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}
function firstArg(emitted: unknown[][] | undefined, index = 0): unknown {
  if (emitted === undefined || emitted.length === 0) return undefined
  return emitted[index][0]
}
// ---------- 生产反馈 store 读取（验证 feedbackService 真实写入） ----------
function readFeedbackStore(): Record<string, unknown> {
  let raw: string | null = null
  try { raw = window.localStorage.getItem(FEEDBACK_KEY) } catch { return {} }
  if (raw === null) return {}
  try {
    const p: unknown = JSON.parse(raw)
    return isRecordValue(p) ? p : {}
  } catch { return {} }
}
function dismissedKeys(store: Record<string, unknown>): string[] {
  const k = store['dismissedEntityKeys']
  if (!Array.isArray(k)) return []
  return k.filter((x): x is string => typeof x === 'string')
}
function reducedTags(store: Record<string, unknown>): Record<string, unknown> {
  const t = store['reducedTags']
  return isRecordValue(t) ? t : {}
}

// ---------- 推荐命中工厂（真实 RecommendationHit） ----------
function recHit(entityKey: string, name: string, overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey,
    pageId: 'games',
    name,
    tags: ['rpg'],
    score: 0.9,
    reasons: [{ code: 'tag-overlap', detail: '相似标签' }],
    availability: 'available',
    resourceType: 'Game',
    resourceId: entityKey.split('::')[2] ?? entityKey,
    matchedTagCanonicals: ['rpg'],
    ...overrides,
  }
}
function recResult(hits: RecommendationHit[], disabled = false): RecommendationResult {
  return { ok: true, data: { hits, total: hits.length, disabled, warnings: [] } }
}

// ============================================================================
// Part A：ResourceLibraryContextContent 推荐投影（真实 RecommendationSection）
// ============================================================================
const DetailPanelStub = {
  props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  emits: ['close', 'action', 'tag-click', 'refresh', 'dismiss', 'reduce-tag', 'clear-feedback'],
  template: [
    '<div class="dp-stub" data-testid="dp-stub">',
    '<button class="dp-close" data-testid="dp-close" @click="$emit(\'close\')" />',
    '<slot name="extra" />',
    '</div>',
  ].join(''),
}
const AppIconStub = { template: '<span class="app-icon-stub" />', props: ['name', 'decorative', 'size'] }

function baseContentProps(): ResourceLibraryContextProps {
  return {
    selectedItem: { id: { value: 'v1' }, resourceType: { value: 'video' }, name: { value: '夏日物语' } },
    detailPanelType: 'video',
    isRunning: false,
    visible: true,
    reference: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' },
    parentFolderId: null,
    onUpdateResource: vi.fn(async () => {}),
    onToggleFavorite: vi.fn(),
    recommendationVisible: true,
    recommendationHits: [recHit('resource::games::g1', 'G1'), recHit('resource::games::g2', 'G2')],
    recommendationLoading: false,
    recommendationDisabled: false,
    recommendationError: null,
    recommendationErrorCode: null,
    recommendationLimit: 4,
    recommendationFeedbackEnabled: true,
  }
}
function installApi(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const api = Object.assign({
    folderGet: vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
  }, overrides || {})
  vi.stubGlobal('electronAPI', api)
  return api
}
function mountContent(props: ResourceLibraryContextProps, extraSlot?: string) {
  const slots = extraSlot ? { extra: extraSlot } : undefined
  return ownWrapper(mount(ResourceLibraryContextContent, {
    props,
    slots,
    global: { plugins: [i18n], stubs: { DetailPanel: DetailPanelStub, AppIcon: AppIconStub } },
  }))
}

describe('Part A｜ResourceLibraryContextContent 推荐投影（真实 RecommendationSection + 真实事件）', () => {
  it('A01 recommendationVisible=false → RecommendationSection 完全隐藏', () => {
    installApi({})
    const w = mountContent(Object.assign(baseContentProps(), { recommendationVisible: false }))
    expect(w.find('.recommendation-section').exists()).toBe(false)
  })

  it('A02 真实 RecommendationSection 渲染命中卡：hits 原样传递（卡片数量 + entityKey）', () => {
    installApi({})
    const w = mountContent(baseContentProps())
    expect(w.find('.recommendation-section').exists()).toBe(true)
    const cards = w.findAll('.recommendation-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].find('.rc-title').text()).toBe('G1')
    expect(cards[1].find('.rc-title').text()).toBe('G2')
  })

  it('A03 loading=true 且 hits 为空 → skeleton 渲染（limit 原样传递）', () => {
    installApi({})
    const w = mountContent(Object.assign(baseContentProps(), { recommendationLoading: true, recommendationHits: [], recommendationLimit: 3 }))
    expect(w.find('[data-test="recommendation-loading"]').exists()).toBe(true)
    expect(w.findAll('.rec-skeleton')).toHaveLength(3)
  })

  it('A04 disabled=true → 即使命中也不渲染区域或卡片', () => {
    installApi({})
    const w = mountContent(Object.assign(baseContentProps(), { recommendationDisabled: true }))
    expect(w.find('.recommendation-section').exists()).toBe(false)
    expect(w.findAll('.recommendation-card')).toHaveLength(0)
  })

  it('A05 error + errorCode 原样投影（DATABASE_BUSY 脱敏文案 + retry）', () => {
    installApi({})
    const w = mountContent(Object.assign(baseContentProps(), {
      recommendationLoading: false,
      recommendationHits: [],
      recommendationError: '数据库繁忙',
      recommendationErrorCode: 'DATABASE_BUSY',
    }))
    expect(w.find('[data-test="recommendation-error"]').exists()).toBe(true)
    expect(w.text()).toContain('数据库繁忙')
  })

  it('A06 empty hits → 诚实空态', () => {
    installApi({})
    const w = mountContent(Object.assign(baseContentProps(), { recommendationHits: [] }))
    expect(w.find('[data-test="recommendation-empty"]').exists()).toBe(true)
  })

  it('A07 refresh 事件：点击 refresh 按钮 → emit( refresh ) 一次，无参数', async () => {
    installApi({})
    const w = mountContent(baseContentProps())
    await w.find('.rec-refresh').trigger('click')
    const ev = w.emitted('refresh')
    expect(ev).toHaveLength(1)
    expect(ev?.[0]).toEqual([])
  })

  it('A08 dismiss 事件：点击卡片不感兴趣按钮 → emit( dismiss, 真实 entityKey ) 一次', async () => {
    installApi({})
    const w = mountContent(baseContentProps())
    const firstCard = w.findAll('.recommendation-card')[0]
    const dismissBtn = firstCard.findAll('.rc-feedback-btn')[0]
    await dismissBtn.trigger('click')
    const ev = w.emitted('dismiss')
    expect(ev).toHaveLength(1)
    expect(firstArg(ev)).toBe('resource::games::g1')
  })

  it('A09 reduce-tag 事件：点击reduceTag按钮 → emit( reduce-tag, 真实 tag ) 一次', async () => {
    installApi({})
    const w = mountContent(baseContentProps())
    const firstCard = w.findAll('.recommendation-card')[0]
    const buttons = firstCard.findAll('.rc-feedback-btn')
    // 第二个反馈按钮为 reduce-tag（displayTags[0] = 'rpg'）
    await buttons[1].trigger('click')
    const ev = w.emitted('reduce-tag')
    expect(ev).toHaveLength(1)
    expect(firstArg(ev)).toBe('rpg')
  })

  it('A10 clear-feedback 事件：清除确认 → emit( clear-feedback ) 一次', async () => {
    installApi({})
    const w = mountContent(baseContentProps())
    await w.find('.rec-clear').trigger('click')
    await clearFeedbackDialog(w).get('.rec-confirm-cancel').trigger('click')
    expect(w.emitted('clear-feedback')).toBeUndefined()
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
    await w.find('.rec-clear').trigger('click')
    await clearFeedbackDialog(w).get('.rec-confirm-ok').trigger('click')
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
    const ev = w.emitted('clear-feedback')
    expect(ev).toHaveLength(1)
    expect(ev?.[0]).toEqual([])
  })

  it('A11 #extra 槽原样透传（图片/漫画预览、Anime folderVideos 不丢）', () => {
    installApi({})
    const w = mountContent(baseContentProps(), '<div class="extra-slot-content" data-testid="extra-content" />')
    expect(w.find('[data-testid="extra-content"]').exists()).toBe(true)
  })
})

// ============================================================================
// Part B：GenericResourceView 详情反馈链 + 推荐隔离（真实 DOM → 生产回调）
// ============================================================================
const GAME_PAGE_CONFIG = {
  id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 24,
  resourceTypes: ['Game'], type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加' },
}

const GRV_STUBS = {
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell"><button class="shell-close" @click="$emit(\'update:right-open\', false)" /><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>', emits: ['update:right-open'] },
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
  DetailPanel: DetailPanelStub,
  // RecommendationSection 不 stub：用真实组件证明投影复用与事件链。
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

function gameRow(id: string, name: string): Record<string, unknown> {
  return { id, name, resourceType: 'game', resourcePath: 'D:/g/' + id + '.exe', tags: [], isFavorite: false }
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
function buildGrvApi(apiOverrides: Record<string, unknown> = {}, pageData?: unknown[]): Record<string, unknown> {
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: pageData ?? [] })),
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
    recommendQuery: vi.fn(async () => recResult([recHit('resource::games::g2', 'G2')])),
  }
  Object.assign(api, apiOverrides)
  return api
}

async function mountGrv(opts: { pageData?: unknown[]; folderWindowScope?: unknown; expectedCards?: number; apiOverrides?: Record<string, unknown>; useRealMessages?: boolean } = {}): Promise<{ w: VueWrapper; api: Record<string, unknown>; router: Router }> {
  const api = buildGrvApi(opts.apiOverrides ?? {}, opts.pageData)
  vi.stubGlobal('electronAPI', api)
  vi.resetModules()
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  const cm = await import('../composables/useBatchImportCoordinator')
  cm.__resetCoordinatorForTest()
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const messages = opts.useRealMessages
    ? { 'zh-CN': i18n.global.getLocaleMessage('zh-CN') }
    : { 'zh-CN': {} }
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', name: 'home', component: { template: '<div />' } }, { path: '/games', name: 'games', component: { template: '<div />' } }] })
  await router.push('/games')
  await router.isReady()
  const props: Record<string, unknown> = { resourceType: 'Game', folderWindowScope: opts.folderWindowScope ?? null }
  const w = ownWrapper(mount(GRV, { props, global: { plugins: [pinia, i18nTest, router], stubs: GRV_STUBS }, attachTo: document.body }))
  await vi.waitFor(async () => {
    await flushPromises()
    expect(w.findAll('.stub-card')).toHaveLength(opts.expectedCards ?? opts.pageData?.length ?? 0)
  })
  return { w, api, router }
}

/** 从 mock 函数（vi.fn）读取调用参数（context.kind 序列）；零类型断言。 */
function getMockCalls(fn: unknown): unknown[] {
  if (typeof fn !== 'function') return []
  const mock = Reflect.get(fn, 'mock')
  if (!isRecordValue(mock)) return []
  const calls = mock['calls']
  return Array.isArray(calls) ? calls : []
}
function recommendContextKinds(api: Record<string, unknown>): string[] {
  const kinds: string[] = []
  const calls = getMockCalls(api['recommendQuery'])
  for (const c of calls) {
    if (!Array.isArray(c)) continue
    const arg = c[0]
    if (isRecordValue(arg)) {
      const ctx = arg['context']
      if (isRecordValue(ctx)) {
        const kind = ctx['kind']
        if (typeof kind === 'string') kinds.push(kind)
      }
    }
  }
  return kinds
}

describe('Part B｜GenericResourceView 详情推荐反馈链 + 隔离', () => {
  beforeAll(async () => {
    // Prepare the cold SFC dependency graph outside the first interaction's 5s
    // deadline. Each mount still resets modules and builds its own actual fixture.
    vi.stubGlobal('electronAPI', buildGrvApi({}, []))
    try {
      const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
      await PageConfigLoader.getInstance().ready()
      await import('../components/MyhubResourceView.vue')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('B01 选择资源后详情推荐命中渲染（真实 RecommendationSection）', async () => {
    const rq = vi.fn(async () => recResult([recHit('resource::games::g2', 'G2推荐')]))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')], apiOverrides: { recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await expectRecommendation(w, 'G2推荐')
    expect(w.find('.recommendation-card').exists()).toBe(true)
  })

  it('B01a 资源详情右栏复用媒体组打开详情标题与 aria-label', async () => {
    const rq = vi.fn(async () => recResult([]))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')], apiOverrides: { recommendQuery: rq }, useRealMessages: true })
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    const label = i18n.global.t('common.mediaGroups.openDetail')
    const panel = w.find('.resource-context-panel')
    expect(label).not.toBe('common.mediaGroups.openDetail')
    expect(panel.attributes('aria-label')).toBe(label)
    expect(panel.find('.resource-context-panel__title').text()).toBe(label)
  })

  it('B02 dismiss 反馈回到 detail owner：生产 feedbackService.dismissEntityKey 写入真实 entityKey，且只刷新 detail（resource context），folder 零刷新', async () => {
    const rq = vi.fn(async () => recResult([recHit('resource::games::g2', 'G2')]))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')], apiOverrides: { recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await expectRecommendation(w, 'G2')
    const before = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    await w.find('.recommendation-card').findAll('.rc-feedback-btn')[0].trigger('click')
    await flushPromises()
    expect(dismissedKeys(readFeedbackStore())).toContain('resource::games::g2')
    const after = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    expect(after).toBe(before + 1)
    expect(recommendContextKinds({ recommendQuery: rq })).not.toContain('folder')
  })

  it('B03 reduce-tag 反馈回到 detail owner：生产 feedbackService.reduceTag 写入真实 canonical tag，且刷新 detail（resource context）', async () => {
    const rq = vi.fn(async () => recResult([recHit('resource::games::g2', 'G2')]))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')], apiOverrides: { recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await expectRecommendation(w, 'G2')
    const before = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    await w.find('.recommendation-card').findAll('.rc-feedback-btn')[1].trigger('click')
    await flushPromises()
    expect(reducedTags(readFeedbackStore())['rpg']).toBe(0.5)
    const after = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    expect(after).toBe(before + 1)
    expect(recommendContextKinds({ recommendQuery: rq })).not.toContain('folder')
  })

  it('B04 clear-feedback 回到 detail owner：生产 feedbackService.clearFeedback 清空本地反馈，且刷新 detail（resource context）', async () => {
    window.localStorage.setItem(FEEDBACK_KEY, JSON.stringify({ version: 1, dismissedEntityKeys: ['preseed'], reducedTags: {}, updatedAt: 'x' }))
    const rq = vi.fn(async () => recResult([recHit('resource::games::g2', 'G2')]))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')], apiOverrides: { recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await expectRecommendation(w, 'G2')
    const before = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    await w.find('.rec-clear').trigger('click')
    await clearFeedbackDialog(w).get('.rec-confirm-cancel').trigger('click')
    await flushPromises()
    expect(dismissedKeys(readFeedbackStore())).toEqual(['preseed'])
    expect(recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource')).toHaveLength(before)
    await w.find('.rec-clear').trigger('click')
    await clearFeedbackDialog(w).get('.rec-confirm-ok').trigger('click')
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
    await flushPromises()
    const store = readFeedbackStore()
    expect(dismissedKeys(store)).toEqual([])
    expect(Object.keys(reducedTags(store))).toEqual([])
    const after = recommendContextKinds({ recommendQuery: rq }).filter(k => k === 'resource').length
    expect(after).toBe(before + 1)
    expect(recommendContextKinds({ recommendQuery: rq })).not.toContain('folder')
  })

  it('B05 FolderWindowPage 打开资源详情 → 推荐卡不渲染（详情推荐隔离），且无 detail context 请求', async () => {
    const rq = vi.fn(async () => recResult([recHit('resource::games::g2', 'G2')]))
    const folderChildren = vi.fn(async () => ({ ok: true, data: [gameRow('r1', 'R1')] }))
    const { w } = await mountGrv({ folderWindowScope: { folderId: 'f1', pageId: 'games' }, expectedCards: 1, apiOverrides: { folderChildren, recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await flushPromises()
    expect(w.find('.dp-stub').exists()).toBe(true)
    expect(w.find('.recommendation-card').exists()).toBe(false)
    expect(recommendContextKinds({ recommendQuery: rq })).not.toContain('resource')
  })

  it('B06 A→B 快速切换：A 晚到结果不显示，只显示 B（复用 useRecommendations 身份/代次门禁）', async () => {
    let resolveA: (value: RecommendationResult) => void = () => { throw new Error('A resolver 未初始化') }
    const pendingA = new Promise<RecommendationResult>((resolve) => { resolveA = resolve })
    const rq = vi.fn((input: RecommendationQueryInput): Promise<RecommendationResult> => {
      if (input.context.kind !== 'resource') throw new Error('预期详情资源 context')
      if (input.context.resourceId === 'g1') return pendingA
      if (input.context.resourceId === 'g2') return Promise.resolve(recResult([recHit('resource::games::g2', 'B命中')]))
      throw new Error('未知推荐资源身份')
    })
    const lateA = recResult([recHit('resource::games::g1', 'A晚到')])
    try {
      const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')], apiOverrides: { recommendQuery: rq } })
      const cards = w.findAll('.stub-card')
      await cards[0].trigger('click')
      await flushPromises()
      expect(rq).toHaveBeenCalledTimes(1)
      expect(rq).toHaveBeenNthCalledWith(1, expect.objectContaining({
        context: { kind: 'resource', pageId: 'games', resourceType: 'games', resourceId: 'g1' },
      }))
      expect(w.find('[data-test="recommendation-loading"]').exists()).toBe(true)
      await cards[1].trigger('click')
      await expectRecommendation(w, 'B命中')
      expect(rq).toHaveBeenCalledTimes(2)
      expect(rq).toHaveBeenNthCalledWith(2, expect.objectContaining({
        context: { kind: 'resource', pageId: 'games', resourceType: 'games', resourceId: 'g2' },
      }))
      // 必须交付并收尾 A 响应，不能通过可选 resolver 静默跳过“晚到”。
      resolveA(lateA)
      await pendingA
      await flushPromises()
      expect(w.find('.recommendation-card .rc-title').text()).toBe('B命中')
      expect(w.findAll('.recommendation-card .rc-title').map(e => e.text())).not.toContain('A晚到')
      expect(rq).toHaveBeenCalledTimes(2)
    } finally {
      resolveA(lateA)
      await pendingA
      await flushPromises()
    }
  })

  it('B07 DATABASE_BUSY errorCode 原样投影（推荐区显示错误态）', async () => {
    const rq = vi.fn(async () => ({ ok: false, code: 'DATABASE_BUSY', message: 'busy' }))
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')], apiOverrides: { recommendQuery: rq } })
    await w.findAll('.stub-card')[0].trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(w.find('[data-test="recommendation-error"]').exists()).toBe(true)
    })
    const section = w.findComponent({ name: 'RecommendationSection' })
    expect(section.props('errorCode')).toBe('DATABASE_BUSY')
    expect(section.props('loading')).toBe(false)
    expect(w.find('.rec-state-text').text()).toBe('数据库繁忙')
    expect(w.find('.rec-retry').exists()).toBe(true)
    expect(rq).toHaveBeenCalledTimes(1)
  })
})

// ============================================================================
// Part C：安全门禁（AST 类型逃逸 + 零第二套状态 + 白名单）
// ============================================================================
interface EscapeCounts { asExpr: number; typeAssertion: number; nonNull: number }
function countTypeEscapes(fileName: string, source: string): EscapeCounts {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  let asExpr = 0
  let typeAssertion = 0
  let nonNull = 0
  function visit(node: ts.Node): void {
    if (ts.isAsExpression(node)) asExpr += 1
    else if (ts.isTypeAssertionExpression(node)) typeAssertion += 1
    else if (ts.isNonNullExpression(node)) nonNull += 1
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { asExpr, typeAssertion, nonNull }
}
function compScript(): string {
  const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
  return (src.split('<script setup lang="ts">')[1] || '').split('</script>')[0]
}
/** GRV 本轮新增的详情推荐投影行（推荐 props + typed events，均在 <template>）。
    注：MyhubResourceView.vue 整体含前序已验收的既有类型断言/模板，故只扫描本轮新增的
    推荐投影片段（模板绑定，非 TypeScript），断言不含任何禁止类型逃逸写法。 */
function grvRecommendationFragment(): string {
  const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
  const lines = src.split('\n')
  let frag = ''
  let started = false
  for (const ln of lines) {
    if (ln.includes(':recommendation-visible=')) started = true
    if (started) frag += ln + '\n'
    if (started && ln.includes('@clear-feedback=')) break
  }
  return frag
}

describe('Part C｜安全门禁', () => {
  it('C01 改动文件 AST 类型逃逸为 0（AsExpression/TypeAssertionExpression/NonNullExpression）', () => {
    const comp = countTypeEscapes('ResourceLibraryContextContent.ts', compScript())
    const testSrc = readFileSync(resolve(process.cwd(), 'src/tests/round23-resource-library-context-recommendations.spec.ts'), 'utf8')
    const test = countTypeEscapes('round23-resource-library-context-recommendations.spec.ts', testSrc)
    expect(comp.asExpr).toBe(0); expect(comp.typeAssertion).toBe(0); expect(comp.nonNull).toBe(0)
    expect(test.asExpr).toBe(0); expect(test.typeAssertion).toBe(0); expect(test.nonNull).toBe(0)
    // GRV 本轮新增为模板绑定（非 TS）；断言推荐投影片段不含任何禁止类型逃逸写法。
    const grvFrag = grvRecommendationFragment()
    expect(grvFrag.length).toBeGreaterThan(0)
    expect(grvFrag).not.toContain('as any')
    expect(grvFrag).not.toContain('as unknown as')
    expect(grvFrag).not.toContain('@ts-ignore')
    expect(grvFrag).not.toContain('@ts-nocheck')
  })

  it('C02 ResourceLibraryContextContent 零 useRecommendations 调用、零 listener、零第二套推荐状态', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    expect(src).not.toContain('useRecommendations(')
    expect(src).not.toContain('addEventListener')
    expect(src).not.toContain('window.electronAPI')
  })

  it('C03 GenericResourceView 仍为 detailRecommendations 唯一 owner（只经推荐投影 props 注入）', () => {
    const setupSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
    const templateSource = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(setupSource).toContain('const detailRecommendations = useRecommendations({')
    expect(templateSource).toContain(':recommendation-hits="detailRecommendations.state.hits"')
    expect(templateSource).toContain('@dismiss="setFeedbackSource(\'detail\'); handleRecDismiss($event)"')
  })
})
