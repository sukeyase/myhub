/**
 * 第23阶段 23A-10 / ACCEPT-068｜首页资源包与推荐入口统一选择链补齐 — 定向测试
 *
 * 覆盖（对应 ACCEPT-068 三个阻断与返工要求）：
 *   P1-1 资源包真实入口：HomePackageCard select → mediaGroup identity → show → onOpened → setRightOpen(true)。
 *   P1-2 推荐真实入口：resource/folder/mediaGroup 命中 → 统一选链打开右栏；不再旧导航；非法命中 fail-closed。
 *   P1-3 测试：真实触发 RecommendationSection / HomePackageCard 的 select emit，不移除入口为 stub；无类型逃逸。
 *
 * 另外覆盖：统一关闭顺序、ESC/遮罩、资源/folder/mediaGroup 身份隔离、A→B 迟到失效、重复选择幂等、
 * 非法命中矩阵、真实 useDetailPanelState/useWorkspacePanels 契约集成、源码门禁（零类型逃逸）。
 *
 * 关键点：useDetailPanelState 与 useWorkspacePanels 仅在“受控观测”下包一层真实实现（记录调用顺序），
 * 底层契约仍是真实 composable（不伪造接口）；useHomeSelection 用真实实现。测试只 mock electronAPI，
 * 不访问真实 SaveData（真实 database.db 零读写）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import HomeView from '../pages/HomeView.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import {
  useHomeSelection,
  isValidHomeSelection,
  buildHomeSelectionKey,
  parseHomeSelectionReference,
} from '../composables/useHomeSelection'
import type {
  HomeSelectionApi,
  HomeSelectionReference,
  HomeSelectionSelectOutcome,
  HomeSelectionEntry,
} from '../composables/useHomeSelection'
import type { RecommendationHit } from '../types/recommendation'
import type { MediaGroupData } from '../types/MediaGroup'

const originalLanguage = getCurrentLanguage()

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

/** 记录 HomeView 选中/关闭接线顺序（由真实-composable 的受控观测层写入）。 */
const seq = vi.hoisted(() => ({ calls: [] as string[] }))

/**
 * 受控观测 useDetailPanelState：包一层真实实现（先写 selectedItem 再置 isOpen，状态提交后调用 onOpened），
 * 仅额外把 show/close 记入 seq.calls；真实契约（isOpen/selectedItem/show/close/dispose）完整保留。
 */
vi.mock('../composables/useDetailPanelState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composables/useDetailPanelState')>()
  return {
    useDetailPanelState: <T>(options: import('../composables/useDetailPanelState').DetailPanelStateOptions<T> = {}) => {
      const ctrl = actual.useDetailPanelState<T>(options)
      const originalShow = ctrl.show
      const originalClose = ctrl.close
      ctrl.show = (item: T) => {
        seq.calls.push('show')
        originalShow(item)
      }
      ctrl.close = () => {
        seq.calls.push('close')
        originalClose()
      }
      return ctrl
    },
  }
})

/** 受控观测 useWorkspacePanels：包一层真实实现，仅额外把 setRightOpen 记入 seq.calls。 */
vi.mock('../composables/useWorkspacePanels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composables/useWorkspacePanels')>()
  return {
    useWorkspacePanels: (options: import('../composables/useWorkspacePanels').WorkspacePanelOptions = {}) => {
      const panels = actual.useWorkspacePanels(options)
      const originalSetRightOpen = panels.setRightOpen
      panels.setRightOpen = (open: boolean) => {
        seq.calls.push('setRightOpen:' + open)
        originalSetRightOpen(open)
      }
      return panels
    },
  }
})

/** 安装 matchMedia（模拟视口宽度；jsdom 无 matchMedia 实现）。 */
function installMatchMedia(width: number) {
  const listeners = new Map<string, Set<QueryListener>>()
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_type: string, listener: QueryListener) => set.add(listener),
      removeEventListener: (_type: string, listener: QueryListener) => set.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
}

interface HomeApiMock {
  activityQuery: ReturnType<typeof vi.fn>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  recommendQuery: ReturnType<typeof vi.fn>
  categoryList: ReturnType<typeof vi.fn>
  categoryResourceCounts: ReturnType<typeof vi.fn>
  mediaGroupList: ReturnType<typeof vi.fn>
  activityAdd: ReturnType<typeof vi.fn>
  sqliteSaveResource: ReturnType<typeof vi.fn>
}

function installApi(): HomeApiMock {
  const api: HomeApiMock = {
    activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'x' } })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
      { path: '/games', name: 'games', component: { template: '<div class="stub-games" />' } },
      { path: '/videos', name: 'videos', component: { template: '<div class="stub-videos" />' } },
    ],
  })
}

/** 最近条目活动工厂。 */
function recentActivity(resourceId: string, resourceType: string, pageId: string, id: string) {
  return { id, resourceId, resourceType, pageId, action: 'view' as const, occurredAt: '2026-08-20T10:00:00.000Z' }
}

/** 填充最近浏览数据（activityQuery + sqliteGetPageData），使横向条目轨渲染一张卡。 */
function seedRecent(api: HomeApiMock) {
  api.activityQuery.mockResolvedValue({ ok: true, data: [recentActivity('g1', 'game', 'games', 'a1')] })
  api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
    pageId === 'games' ? { ok: true, data: [{ id: 'g1', name: '游戏A', resourceType: 'game' }] } : { ok: true, data: [] },
  )
}

/** 一个真实形态的媒体组（MediaGroupData）。 */
function makeGroup(overrides: Partial<MediaGroupData> = {}): MediaGroupData {
  return {
    id: 'mg1',
    pageId: 'videos',
    canonicalGroupKey: 'videos::mg1',
    displayName: '视频合集',
    version: 1,
    hasMain: true,
    members: [
      { id: 'm1', groupId: 'mg1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
    ],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-20T10:00:00.000Z',
    ...overrides,
  }
}

/** 填充资源包数据（categoryList → mediaGroupList → sqliteGetPageData），使资源包大卡渲染。 */
function seedPackage(api: HomeApiMock, group: MediaGroupData = makeGroup()) {
  api.categoryList.mockResolvedValue({
    ok: true,
    data: { categories: [{ id: 'videos', allowedResourceTypes: ['video'], isHidden: false, sortOrder: 1 }] },
  })
  api.mediaGroupList.mockResolvedValue({ ok: true, data: [group] })
  api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
    pageId === 'videos' ? { ok: true, data: [{ id: 'v1', name: '视频A', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' }] } : { ok: true, data: [] },
  )
}

/** 推荐命中工厂（默认合法 resource 命中）。 */
function makeHit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  const base: RecommendationHit = {
    kind: 'resource',
    entityKey: 'entity:g1',
    pageId: 'games',
    name: '游戏A',
    tags: ['rpg'],
    score: 0.9,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'g1',
  }
  return { ...base, ...overrides }
}

/** 填充推荐数据（recommendQuery），使 RecommendationSection 渲染命中卡。 */
function seedRecommendation(api: HomeApiMock, hits: RecommendationHit[]) {
  api.recommendQuery.mockResolvedValue({ ok: true, data: { hits, total: hits.length, disabled: false, warnings: [] } })
}

/** 记录当前挂载实例（afterEach 统一卸载，避免断言失败时遗留 DOM/keydown 监听污染后续测试）。 */
let activeWrapper: { w: { unmount: () => void } } | null = null

async function mountHome(api: HomeApiMock) {
  const router = makeHomeRouter()
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: {
      plugins: [router, i18n],
    },
    attachTo: document.body,
  })
  await flushPromises()
  activeWrapper = { w }
  return { w, router }
}

/** 读取 HomeView setup 暴露的引用（真实控制器与 ref）。 */
interface HomeVmRefs {
  homeSelection: HomeSelectionApi
  detailPanel: {
    isOpen: { value: boolean }
    selectedItem: { value: unknown }
    close: () => void
    show: (item: unknown) => void
    dispose: () => void
  }
  workspaceRightOpen: boolean
}
function vmOf(w: { vm: unknown }): HomeVmRefs {
  return w.vm as HomeVmRefs
}

beforeEach(() => {
  setLanguage('zh-CN')
  seq.calls.length = 0
})

afterEach(() => {
  if (activeWrapper) {
    activeWrapper.w.unmount()
    activeWrapper = null
  }
  setLanguage(originalLanguage)
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// useHomeSelection：身份与代次
// ---------------------------------------------------------------------------
describe('useHomeSelection 身份键与请求代次', () => {
  const resourceA: HomeSelectionReference = { kind: 'resource', reference: { resourceId: 'x1', resourceType: 'games', pageId: 'games' } }
  const resourceB: HomeSelectionReference = { kind: 'resource', reference: { resourceId: 'x2', resourceType: 'games', pageId: 'games' } }
  const folderX: HomeSelectionReference = { kind: 'folder', folderId: 'x1', pageId: 'games' }
  const groupX: HomeSelectionReference = { kind: 'mediaGroup', groupId: 'x1', pageId: 'videos' }

  it('resource/folder/mediaGroup 即使 ID 文本相同也是不同身份键', () => {
    expect(buildHomeSelectionKey(resourceA)).toBe('games:x1')
    expect(buildHomeSelectionKey(folderX)).toBe('folder:x1')
    expect(buildHomeSelectionKey(groupX)).toBe('mediaGroup:x1')
    expect(buildHomeSelectionKey(resourceA)).not.toBe(buildHomeSelectionKey(folderX))
    expect(buildHomeSelectionKey(resourceA)).not.toBe(buildHomeSelectionKey(groupX))
    expect(buildHomeSelectionKey(folderX)).not.toBe(buildHomeSelectionKey(groupX))
  })

  it('A 选择后立刻选择 B：B 成为当前选择，A 的 generation/identity 失效', () => {
    const sel = useHomeSelection()
    const aOut = sel.select(resourceA)
    const bOut = sel.select(resourceB)
    expect(aOut.valid).toBe(true)
    expect(bOut.valid).toBe(true)
    expect(bOut.changed).toBe(true)
    expect(bOut.generation).toBeGreaterThan(aOut.generation)
    expect(sel.current.value?.key).toBe('games:x2')
    expect(sel.isCurrent(resourceA, aOut.generation)).toBe(false)
    expect(sel.isCurrent(resourceB, bOut.generation)).toBe(true)
    sel.dispose()
  })

  it('resource A → mediaGroup B 的迟到结果不能覆盖 B', () => {
    const sel = useHomeSelection()
    const gB: HomeSelectionReference = { kind: 'mediaGroup', groupId: 'mgB', pageId: 'videos' }
    const aOut = sel.select(resourceA)
    const bOut = sel.select(gB)
    expect(bOut.generation).toBeGreaterThan(aOut.generation)
    expect(sel.current.value?.key).toBe('mediaGroup:mgB')
    expect(sel.isCurrent(resourceA, aOut.generation)).toBe(false)
    expect(sel.isCurrent(gB, bOut.generation)).toBe(true)
    sel.dispose()
  })

  it('mediaGroup A → folder B 的迟到结果不能覆盖 B', () => {
    const sel = useHomeSelection()
    const fB: HomeSelectionReference = { kind: 'folder', folderId: 'fB', pageId: 'games' }
    const aOut = sel.select(groupX)
    const bOut = sel.select(fB)
    expect(bOut.generation).toBeGreaterThan(aOut.generation)
    expect(sel.current.value?.key).toBe('folder:fB')
    expect(sel.isCurrent(groupX, aOut.generation)).toBe(false)
    expect(sel.isCurrent(fB, bOut.generation)).toBe(true)
    sel.dispose()
  })

  it('重复选择同一实体幂等：不重复递增代次，不产生副作用', () => {
    const sel = useHomeSelection()
    const first = sel.select(resourceA)
    const second = sel.select(resourceA)
    expect(first.valid).toBe(true)
    expect(second.valid).toBe(true)
    expect(second.changed).toBe(false)
    expect(second.generation).toBe(first.generation)
    expect(sel.current.value?.generation).toBe(first.generation)
    expect(sel.isCurrent(resourceA, first.generation)).toBe(true)
    sel.dispose()
  })

  it('非法身份 fail-closed：返回 valid=false，不建立状态', () => {
    const sel = useHomeSelection()
    const cases: HomeSelectionReference[] = [
      { kind: 'resource', reference: { resourceId: '', resourceType: 'games', pageId: 'games' } },
      { kind: 'resource', reference: { resourceId: '   ', resourceType: 'games', pageId: 'games' } },
      { kind: 'resource', reference: { resourceId: 'g1', resourceType: '', pageId: 'games' } },
      { kind: 'resource', reference: { resourceId: 'g1', resourceType: 'games', pageId: '' } },
      { kind: 'folder', folderId: '', pageId: 'games' },
      { kind: 'folder', folderId: 'f1', pageId: '   ' },
      { kind: 'mediaGroup', groupId: '', pageId: 'videos' },
      { kind: 'mediaGroup', groupId: 'mg1', pageId: '' },
    ]
    for (const bad of cases) {
      const out = sel.select(bad)
      expect(out.valid).toBe(false)
    }
    expect(sel.current.value).toBeNull()
    sel.dispose()
  })

  it('invalidate 使当前选择失效（仍可重新选择）', () => {
    const sel = useHomeSelection()
    const aOut = sel.select(resourceA)
    sel.invalidate()
    expect(sel.current.value).toBeNull()
    expect(sel.isCurrent(resourceA, aOut.generation)).toBe(false)
    const again = sel.select(resourceA)
    expect(again.changed).toBe(true)
    expect(again.generation).toBeGreaterThan(aOut.generation)
    sel.dispose()
  })

  it('dispose 后：select 无副作用、isCurrent 恒 false、不打开右栏', () => {
    const sel = useHomeSelection()
    const aOut = sel.select(resourceA)
    sel.dispose()
    expect(sel.current.value).toBeNull()
    expect(sel.isCurrent(resourceA, aOut.generation)).toBe(false)
    const after = sel.select(resourceB)
    expect(after.valid).toBe(true)
    expect(after.changed).toBe(false)
    expect(sel.isCurrent(resourceB, after.generation)).toBe(false)
    sel.dispose()
  })

  it('合法资源类型规范化：别名与规范类型生成相同身份键，且同一资源判为同一身份', () => {
    const aliasKey = buildHomeSelectionKey({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'game', pageId: 'games' } })
    const canonicalKey = buildHomeSelectionKey({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })
    expect(aliasKey).toBe('games:g1')
    expect(aliasKey).toBe(canonicalKey)
    const sel = useHomeSelection()
    const a = sel.select({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'game', pageId: 'games' } })
    const b = sel.select({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })
    expect(a.valid).toBe(true)
    expect(b.valid).toBe(true)
    expect(b.changed).toBe(false)
    expect(sel.current.value?.key).toBe('games:g1')
    sel.dispose()
  })

  it('未知 resourceType 被拒绝（fail-closed）', () => {
    const sel = useHomeSelection()
    const out = sel.select({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'unknown-type', pageId: 'games' } })
    expect(out.valid).toBe(false)
    expect(sel.current.value).toBeNull()
    sel.dispose()
  })

  it('resourceType=folder / mediaGroup 被拒绝，不产生容器身份键', () => {
    const sel = useHomeSelection()
    expect(sel.select({ kind: 'resource', reference: { resourceId: 'same', resourceType: 'folder', pageId: 'games' } }).valid).toBe(false)
    expect(sel.select({ kind: 'resource', reference: { resourceId: 'same', resourceType: 'mediaGroup', pageId: 'games' } }).valid).toBe(false)
    expect(sel.current.value).toBeNull()
    const folderOut = sel.select({ kind: 'folder', folderId: 'same', pageId: 'games' })
    expect(folderOut.valid).toBe(true)
    expect(sel.current.value?.key).toBe('folder:same')
    expect(parseHomeSelectionReference({ kind: 'resource', reference: { resourceId: 'same', resourceType: 'folder', pageId: 'games' } })).toBeNull()
    sel.dispose()
  })

  it('相同文本 ID 的合法 resource / folder / mediaGroup 三者身份键互不相同', () => {
    const rKey = buildHomeSelectionKey({ kind: 'resource', reference: { resourceId: 'same', resourceType: 'games', pageId: 'games' } })
    const fKey = buildHomeSelectionKey({ kind: 'folder', folderId: 'same', pageId: 'games' })
    const gKey = buildHomeSelectionKey({ kind: 'mediaGroup', groupId: 'same', pageId: 'videos' })
    expect(rKey).toBe('games:same')
    expect(fKey).toBe('folder:same')
    expect(gKey).toBe('mediaGroup:same')
    expect(rKey).not.toBe(fKey)
    expect(rKey).not.toBe(gKey)
    expect(fKey).not.toBe(gKey)
  })

  it('dispose 后畸形运行时输入不抛异常且无副作用', () => {
    const sel = useHomeSelection()
    sel.select({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })
    sel.dispose()
    expect(parseHomeSelectionReference(null)).toBeNull()
    expect(parseHomeSelectionReference(undefined)).toBeNull()
    expect(parseHomeSelectionReference(42)).toBeNull()
    expect(parseHomeSelectionReference('x')).toBeNull()
    expect(parseHomeSelectionReference({})).toBeNull()
    expect(parseHomeSelectionReference({ kind: 'bogus' })).toBeNull()
    expect(parseHomeSelectionReference({ kind: 'resource', reference: { resourceType: 'folder', resourceId: 'x', pageId: 'p' } })).toBeNull()
    expect(parseHomeSelectionReference({ kind: 'folder', folderId: '', pageId: 'p' })).toBeNull()
    expect(parseHomeSelectionReference({ kind: 'mediaGroup', groupId: '   ', pageId: 'videos' })).toBeNull()
    const out = sel.select({ kind: 'resource', reference: { resourceId: 'x', resourceType: 'folder', pageId: 'games' } })
    expect(out.valid).toBe(false)
    expect(out.changed).toBe(false)
    expect(sel.current.value).toBeNull()
    const out2 = sel.select({ kind: 'resource', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })
    expect(out2.valid).toBe(true)
    expect(out2.changed).toBe(false)
    expect(sel.current.value).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 统一选链顺序（受控观测：show → onOpened → setRightOpen(true)）
// ---------------------------------------------------------------------------
describe('统一选链顺序（受控观测）', () => {
  it('最近浏览项 select → show(item) → onOpened → setRightOpen(true)，且右栏元素可见', async () => {
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    seq.calls.length = 0
    const button = w.find('[data-entry-key="games::games::g1"]')
    expect(button.exists()).toBe(true)
    await button.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    w.unmount()
  })

  it('资源包卡（真实 HomePackageCard）select → mediaGroup → show → setRightOpen(true)', async () => {
    const api = installApi()
    seedPackage(api)
    const { w } = await mountHome(api)
    seq.calls.length = 0
    const card = w.find('.home-package-card__body')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('mediaGroup:mg1')
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    w.unmount()
  })

  it('推荐资源命中（真实 RecommendationSection）select → show → setRightOpen(true)，且不再旧导航', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit()])
    const { w, router } = await mountHome(api)
    const routeBefore = router.currentRoute.value.name
    seq.calls.length = 0
    const rec = w.find('.recommendation-card')
    expect(rec.exists()).toBe(true)
    await rec.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    expect(router.currentRoute.value.name).toBe(routeBefore)
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 推荐 folder / mediaGroup 命中
// ---------------------------------------------------------------------------
describe('推荐 folder / mediaGroup 命中', () => {
  it('folder 命中 → folder 身份 → 打开右栏引导态，不实现详情请求', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ kind: 'folder', folderId: 'folder-1', pageId: 'videos', resourceType: undefined, resourceId: undefined, entityKey: 'folder:folder-1', name: '文件夹A' })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    await w.find('.recommendation-card').trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('folder:folder-1')
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    w.unmount()
  })

  it('mediaGroup 命中 → mediaGroup 身份 → 打开右栏引导态，不加载成员', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ kind: 'mediaGroup', groupId: 'group-1', pageId: 'videos', resourceType: undefined, resourceId: undefined, entityKey: 'group:group-1', name: '分组A' })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    await w.find('.recommendation-card').trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('mediaGroup:group-1')
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 非法推荐命中 fail-closed 矩阵
// ---------------------------------------------------------------------------
describe('推荐命中冲突 fail-closed 与 reference/fallback 一致性', () => {
  const invalidHits: Array<{ name: string; hit: RecommendationHit }> = [
    { name: 'resource 缺 resourceId', hit: makeHit({ resourceId: undefined }) },
    { name: 'resource 缺 resourceType', hit: makeHit({ resourceType: undefined }) },
    { name: 'resource 缺 pageId', hit: makeHit({ pageId: '' }) },
    { name: 'resource 空白 ID', hit: makeHit({ resourceId: '   ' }) },
    { name: 'folder 缺 folderId', hit: makeHit({ kind: 'folder', folderId: undefined, pageId: 'videos', resourceType: undefined, resourceId: undefined, name: 'f' }) },
    { name: 'mediaGroup 缺 groupId', hit: makeHit({ kind: 'mediaGroup', groupId: undefined, pageId: 'videos', resourceType: undefined, resourceId: undefined, name: 'g' }) },
    { name: 'resource 缺字段且带 folderId', hit: makeHit({ kind: 'resource', resourceId: undefined, resourceType: undefined, folderId: 'folder-1' }) },
    { name: 'resource + 非空 folderId 冲突', hit: makeHit({ folderId: 'folder-1' }) },
    { name: 'resource + 非空 groupId 冲突', hit: makeHit({ groupId: 'group-1' }) },
    { name: 'folder + resource 身份冲突', hit: makeHit({ kind: 'folder', folderId: 'folder-1', pageId: 'games', entityKey: 'folder:folder-1', name: 'f' }) },
    { name: 'folder + 非空 groupId 冲突', hit: makeHit({ kind: 'folder', folderId: 'folder-1', pageId: 'games', groupId: 'group-1', resourceType: undefined, resourceId: undefined, name: 'f' }) },
    { name: 'mediaGroup + resource 身份冲突', hit: makeHit({ kind: 'mediaGroup', groupId: 'group-1', pageId: 'videos', entityKey: 'group:group-1', name: 'g' }) },
    { name: 'mediaGroup + 非空 folderId 冲突', hit: makeHit({ kind: 'mediaGroup', groupId: 'group-1', pageId: 'videos', folderId: 'folder-1', resourceType: undefined, resourceId: undefined, name: 'g' }) },
    { name: 'reference 与 fallback 的 id 冲突', hit: makeHit({ reference: { resourceId: 'r2', resourceType: 'games', pageId: 'games' } }) },
    { name: 'reference 与 fallback 的 type 冲突', hit: makeHit({ reference: { resourceId: 'r1', resourceType: 'video', pageId: 'games' } }) },
    { name: 'reference 与 fallback 的 pageId 冲突', hit: makeHit({ reference: { resourceId: 'r1', resourceType: 'games', pageId: 'videos' } }) },
  ]

  it.each(invalidHits)('$name：0 次 show / 0 次打开右栏 / 0 次导航 / activityAdd 0 / save 0', async ({ hit }) => {
    const api = installApi()
    seedRecommendation(api, [hit])
    const { w, router } = await mountHome(api)
    const routeBefore = router.currentRoute.value.name
    seq.calls.length = 0
    const rec = w.find('.recommendation-card')
    expect(rec.exists()).toBe(true)
    await rec.trigger('click')
    expect(seq.calls).toEqual([])
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe(routeBefore)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })

  it('reference 与 fallback 规范化后完全一致时允许（打开右栏、不再导航）', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })])
    const { w, router } = await mountHome(api)
    const routeBefore = router.currentRoute.value.name
    seq.calls.length = 0
    const card = w.find('.recommendation-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    expect(router.currentRoute.value.name).toBe(routeBefore)
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })

  it('reference 与 fallback 别名（game 与 games）规范化后一致时允许', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ resourceType: 'game', reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' } })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    const card2 = w.find('.recommendation-card')
    expect(card2.exists()).toBe(true)
    await card2.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    w.unmount()
  })

  it('合法 reference-only 推荐命中打开右栏且不导航', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourceType: undefined, resourceId: undefined })])
    const { w, router } = await mountHome(api)
    const routeBefore = router.currentRoute.value.name
    seq.calls.length = 0
    const card = w.find('.recommendation-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    expect(router.currentRoute.value.name).toBe(routeBefore)
    expect(w.find('.resource-context-panel').exists()).toBe(true)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })

  it('reference-only 顶层 pageId 与 reference.pageId 冲突时拒绝', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourceType: undefined, resourceId: undefined, pageId: 'videos' })])
    const { w, router } = await mountHome(api)
    const routeBefore = router.currentRoute.value.name
    seq.calls.length = 0
    await w.find('.recommendation-card').trigger('click')
    expect(seq.calls).toEqual([])
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe(routeBefore)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })

  it('reference + 只有顶层 resourceType 时拒绝（不完整 fallback）', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourceType: 'games', resourceId: undefined })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    await w.find('.recommendation-card').trigger('click')
    expect(seq.calls).toEqual([])
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    w.unmount()
  })

  it('reference + 只有顶层 resourceId 时拒绝（不完整 fallback）', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourceType: undefined, resourceId: 'g1' })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    await w.find('.recommendation-card').trigger('click')
    expect(seq.calls).toEqual([])
    expect(w.find('.resource-context-panel').exists()).toBe(false)
    w.unmount()
  })

  it('reference + 空白 resourceType/resourceId 按 reference-only 处理', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: { resourceId: 'g1', resourceType: 'games', pageId: 'games' }, resourceType: '   ', resourceId: '   ' })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    const card = w.find('.recommendation-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    w.unmount()
  })

  it('无 reference、只有完整 fallback 时允许', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit({ reference: undefined })])
    const { w } = await mountHome(api)
    seq.calls.length = 0
    const card = w.find('.recommendation-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(seq.calls).toEqual(['show', 'setRightOpen:true'])
    expect(vmOf(w).homeSelection.current.value?.key).toBe('games:g1')
    w.unmount()
  })

  it('无 reference、fallback 缺 resourceType/resourceId/pageId 任一项时拒绝', async () => {
    const cases = [
      makeHit({ reference: undefined, resourceType: undefined }),
      makeHit({ reference: undefined, resourceId: undefined }),
      makeHit({ reference: undefined, pageId: '' }),
    ]
    for (const hit of cases) {
      const api = installApi()
      seedRecommendation(api, [hit])
      const { w } = await mountHome(api)
      seq.calls.length = 0
      await w.find('.recommendation-card').trigger('click')
      expect(seq.calls).toEqual([])
      expect(w.find('.resource-context-panel').exists()).toBe(false)
      w.unmount()
    }
  })
})

// ---------------------------------------------------------------------------
// 统一关闭入口
// ---------------------------------------------------------------------------
describe('统一关闭入口与顺序', () => {
  it('update:rightOpen(false) 顺序：setRightOpen(false) → detail close → 选择作废', async () => {
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    await w.find('[data-entry-key="games::games::g1"]').trigger('click')
    seq.calls.length = 0
    await w.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(seq.calls).toEqual(['setRightOpen:false', 'close'])
    expect(vmOf(w).homeSelection.current.value).toBeNull()
    w.unmount()
  })

  it('右栏内部关闭按钮只发出 close 意图，由同一 closeHomeContext 处理', async () => {
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    await w.find('[data-entry-key="games::games::g1"]').trigger('click')
    seq.calls.length = 0
    const closeBtn = w.find('[data-testid="home-workspace-right-close"]')
    expect(closeBtn.exists()).toBe(true)
    await closeBtn.trigger('click')
    expect(seq.calls).toEqual(['setRightOpen:false', 'close'])
    expect(vmOf(w).homeSelection.current.value).toBeNull()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// ESC 与遮罩关闭
// ---------------------------------------------------------------------------
describe('ESC 与遮罩关闭', () => {
  it('ESC 与右栏关闭按钮走同一 HomeView 关闭入口与同一状态结果', async () => {
    installMatchMedia(1000)
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    await w.find('[data-entry-key="games::games::g1"]').trigger('click')
    seq.calls.length = 0
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(seq.calls).toEqual(['setRightOpen:false', 'close'])
    expect(vmOf(w).homeSelection.current.value).toBeNull()
    w.unmount()
  })

  it('tablet/compact 遮罩关闭与桌面关闭行为一致（同一 closeHomeContext）', async () => {
    installMatchMedia(1000)
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    await w.find('[data-entry-key="games::games::g1"]').trigger('click')
    expect(w.find('.adaptive-workspace-shell__backdrop').exists()).toBe(true)
    seq.calls.length = 0
    await w.find('.adaptive-workspace-shell__backdrop').trigger('click')
    expect(seq.calls).toEqual(['setRightOpen:false', 'close'])
    expect(vmOf(w).homeSelection.current.value).toBeNull()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 真实 composable 契约集成（不伪造接口）
// ---------------------------------------------------------------------------
describe('真实 useDetailPanelState / useWorkspacePanels 契约集成', () => {
  it('选择 → selectedItem/isOpen 真实写入 → onOpened → rightOpen；关闭 → detail close → 选择失效', async () => {
    const api = installApi()
    seedRecent(api)
    const { w } = await mountHome(api)
    const vm = vmOf(w)
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.detailPanel.isOpen.value).toBe(false)
    expect(vm.detailPanel.selectedItem.value).toBeNull()
    await w.find('[data-entry-key="games::games::g1"]').trigger('click')
    expect(vm.workspaceRightOpen).toBe(true)
    expect(vm.detailPanel.isOpen.value).toBe(true)
    expect(vm.detailPanel.selectedItem.value).not.toBeNull()
    expect(vm.homeSelection.current.value?.key).toBe('games:g1')
    vm.detailPanel.close()
    expect(vm.detailPanel.isOpen.value).toBe(false)
    expect(vm.detailPanel.selectedItem.value).toBeNull()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 重复资源包与推荐选择幂等
// ---------------------------------------------------------------------------
describe('重复资源包 / 推荐选择幂等', () => {
  it('重复点击同一资源包卡不重复 show、不递增代次、不重复打开', async () => {
    const api = installApi()
    seedPackage(api)
    const { w } = await mountHome(api)
    const card = w.find('.home-package-card__body')
    await card.trigger('click')
    seq.calls.length = 0
    await card.trigger('click')
    expect(seq.calls).toEqual([])
    expect(vmOf(w).homeSelection.current.value?.generation).toBe(1)
    w.unmount()
  })

  it('重复点击同一推荐资源卡不重复 show、不递增代次', async () => {
    const api = installApi()
    seedRecommendation(api, [makeHit()])
    const { w } = await mountHome(api)
    const rec = w.find('.recommendation-card')
    await rec.trigger('click')
    seq.calls.length = 0
    await rec.trigger('click')
    expect(seq.calls).toEqual([])
    expect(vmOf(w).homeSelection.current.value?.generation).toBe(1)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 源码门禁（本轮修改/新增的 4 个生产/测试文件零类型逃逸 + 零副作用接线）
// ---------------------------------------------------------------------------
describe('源码门禁', () => {
  // 用拼接构造正则，带词边界（\b），避免“anywhere”（CSS）误报，也避免本文件源码自身命中“检测目标字面量”。
  const SP = String.fromCharCode(32)
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'ts-ignore 指令', re: new RegExp('@ts' + '-ignore') },
    { label: 'ts-nocheck 指令', re: new RegExp('@ts' + '-nocheck') },
    { label: 'unknown-as 逃逸', re: new RegExp('as unknown' + ' as') },
    { label: 'as-any 逃逸', re: new RegExp('as' + SP + 'any\\b') },
    { label: '类型标注 any', re: new RegExp(':' + SP + 'any\\b') },
  ]
  const files = [
    resolve(__dirname, '..', 'composables', 'useHomeSelection.ts'),
    resolve(__dirname, '..', 'pages', 'HomeView.vue'),
    resolve(__dirname, 'round23-home-selection.spec.ts'),
    resolve(__dirname, 'recommendation-ui', 'home-recommendations-ui.spec.ts'),
  ]

  it('修改/新增文件无类型逃逸（any 标注 / as-any / unknown-as / ts-忽略指令）', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const p of patterns) {
        const matched = text.match(p.re)
        const label = file + ' 命中 ' + p.label
        expect(matched, label).toBeNull()
      }
    }
  })
})
