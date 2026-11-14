/**
 * Round 5B — 页面级空状态语义接线测试
 *
 * 覆盖：
 * - 8 个直接使用 AppStateBlock 的页面补 illustrationSemantic（源码契约，只允许白名单键）：
 *   HomeView=library、SearchView=动态 search/filter、FavoritesView=favorites+filter、
 *   CategoryCenterView=folder、CategoryResourceView=folder、DatabaseView=error+library、
 *   RecentView=library；ResourceView 无 empty 接线点（只读说明）。
 * - SearchView emptySemantic 判定：关键词→search；无关键词+facets/条件→filter；无条件→search。
 * - BaseView 显式 emptyStateKind：folder（文件夹窗口空）/ filter（仅筛选无结果）/
 *   search / library；缺省时保留自动判断（library/search 回归）。
 * - 错误状态不被空状态覆盖：AppStateBlock state=error + illustrationSemantic=error
 *   保留错误标题文本与 role=alert。
 * - 只传 EmptyStateSemanticKey 白名单键；不传任意 URL；插画 aria-hidden。
 * - 不访问真实 SaveData / database.db；mock fetch；无网络依赖。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n, { setLanguage } from '../locales'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { EMPTY_STATE_KEYS } from '../utils/themeAssetIndex'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import BaseView from '../components/BaseView.vue'
import SearchView from '../pages/SearchView.vue'

// ===========================================================================
// 可控 appearanceManager（唯一主题权威来源，被 useThemeAssets 共享）
// ===========================================================================
const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(cb)
        const un = vi.fn(() => {
          handlers.delete(cb)
        })
        unsubscribes.push(un)
        return un
      },
    ),
    __resetForTest: vi.fn(),
  }
  const emit = (detail: Record<string, unknown>): void => {
    for (const cb of [...handlers]) cb(detail)
  }
  return { manager, handlers, unsubscribes, emit, state: { theme: 'a' } }
})

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

// 隔离持久化 / 提示 / 弹窗，防止真实 SaveData / IPC / 网络访问
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    saveSettings: vi.fn().mockResolvedValue(true),
    saveThumbnail: vi.fn().mockResolvedValue('/mock/saved.jpg'),
    deleteThumbnail: vi.fn().mockResolvedValue(true),
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))

// ===========================================================================
// 页面清单与白名单语义契约
// ===========================================================================
const PAGE_EMPTY_SEMANTIC_CONTRACT: Record<string, string[]> = {
  'src/pages/HomeView.vue': ['illustration-semantic="library"'],
  'src/pages/SearchView.vue': [':illustration-semantic="emptySemantic"'],
  'src/pages/FavoritesView.vue': ['illustration-semantic="favorites"', 'illustration-semantic="filter"'],
  'src/pages/CategoryCenterView.vue': ['illustration-semantic="folder"'],
  'src/pages/CategoryResourceView.vue': ['illustration-semantic="folder"'],
  'src/pages/DatabaseView.vue': ['illustration-semantic="error"', 'illustration-semantic="library"'],
  'src/pages/RecentView.vue': ['illustration-semantic="library"'],
}

const WHITELIST_RE = new RegExp(
  `illustration-semantic="(${EMPTY_STATE_KEYS.join('|')})"`,
)

// ===========================================================================
// BaseView mount helper（对齐 round5a 的 stub 布局）
// ===========================================================================
let wrappers: VueWrapper[] = []

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

function mountBaseView(props: Record<string, unknown> = {}): VueWrapper {
  return track(
    mount(BaseView, {
      props: {
        items: [],
        filteredItems: [],
        folders: [],
        hasVisibleContent: false,
        emptyStateConfig: {
          emptyIcon: '', emptyTitle: '还没有内容', emptyDescription: '点击添加按钮开始',
          emptyButtonText: '', emptyButtonAction: null,
          noResultsIcon: 'search', noResultsTitle: '没有找到匹配的内容',
          noResultsDescription: '尝试使用不同的搜索词',
          noPageDataIcon: 'file', noPageDataTitle: '当前页没有内容', noPageDataDescription: '',
        },
        toolbarConfig: { addButtonText: '添加', addFolderButtonText: '添加文件夹', searchPlaceholder: '搜索...' },
        contextMenuItems: [],
        paginationConfig: { currentPage: 1, totalPages: 0, pageSize: 20, totalItems: 0, itemType: '项目' },
        ...props,
      },
      global: {
        stubs: {
          'fun-empty-state': {
            template:
              '<div class="stub-empty"><slot name="icon" /><h3>{{ title }}</h3><p>{{ description }}</p><button v-if="showButton" type="button">{{ buttonText }}</button></div>',
            props: ['icon', 'title', 'description', 'showButton', 'buttonText'],
          },
          'fun-context-menu': { template: '<div />' },
          'fun-grid': { template: '<div><slot /></div>' },
          'fun-pagination': { template: '<div />' },
          GameToolbar: { template: '<div />' },
        },
      },
    }),
  )
}

function resetAppearanceMock(): void {
  fake.handlers.clear()
  fake.unsubscribes.length = 0
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => ({ themeId: fake.state.theme }))
  fake.manager.onAppearanceChanged.mockReset()
  fake.manager.onAppearanceChanged.mockImplementation(
    (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
      fake.handlers.add(cb)
      const un = vi.fn(() => {
        fake.handlers.delete(cb)
      })
      fake.unsubscribes.push(un)
      return un
    },
  )
}

// ===========================================================================
// SearchView mount helper（对齐 search-view-integration 的 electronAPI stub）
// ===========================================================================
let api: Record<string, ReturnType<typeof vi.fn>>

function stubApi() {
  api = {
    searchQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: { id: 'mg1', pageId: 'videos', displayName: 'G1', members: [] } })),
    searchTagReconcile: vi.fn(async () => ({ ok: true, data: { indexedRows: 0 } })),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null })),
    launchGame: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
  }
  ;(window as any).electronAPI = api
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
}

async function mountSearch(): Promise<VueWrapper> {
  stubApi()
  const router = makeRouter()
  await router.push({ name: 'search' })
  const w = track(
    shallowMount(SearchView, {
      global: {
        plugins: [i18n, router],
        stubs: { AppSearchField: false },
      },
    }),
  )
  await flushPromises()
  return w
}

beforeEach(() => {
  fake.state.theme = 'a'
  resetAppearanceMock()
  __resetThemeAssetsForTest()
  wrappers = []
  document.body.innerHTML = ''
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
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
  __resetThemeAssetsForTest()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  delete (window as any).electronAPI
})

// ===========================================================================
// 1. 8 个页面 illustrationSemantic 源码契约（只允许白名单键）
// ===========================================================================
describe('Round 5B — 页面级空状态语义源码契约', () => {
  it('1. 8 个直接使用 AppStateBlock 的页面补 illustrationSemantic（白名单键）', () => {
    for (const [rel, expected] of Object.entries(PAGE_EMPTY_SEMANTIC_CONTRACT)) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8')
      for (const frag of expected) {
        expect(src, `${rel} 应包含 ${frag}`).toContain(frag)
      }
    }
  })

  it('2. 页面只传白名单语义键；ResourceView 无 empty 接线点', () => {
    for (const rel of Object.keys(PAGE_EMPTY_SEMANTIC_CONTRACT)) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8')
      // 静态 illustration-semantic="..." 一律是白名单键；
      // 动态绑定（:illustration-semantic="emptySemantic"）由 SearchView 行为测试单独验证
      const matches = src.match(/(?<!:)illustration-semantic="([^"]+)"/g) || []
      for (const m of matches) {
        expect(m, `${rel} 出现非白名单语义 ${m}`).toMatch(WHITELIST_RE)
      }
    }
    // ResourceView 只有 loading AppStateBlock，无 empty 接线点（审计说明）
    const rv = readFileSync(resolve(process.cwd(), 'src/pages/ResourceView.vue'), 'utf8')
    expect(rv).toContain('state="loading"')
    expect(rv.match(/state="empty"/g) || []).toHaveLength(0)
  })

  it('3. SearchView 不传任意 URL / 不拼接资产路径', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/SearchView.vue'), 'utf8')
    expect(src).toContain('emptySemantic')
    expect(src).not.toContain('themes/')
    expect(src).not.toMatch(/illustration-semantic=["'](?:data:|file:|https?:|\/)/i)
  })
})

// ===========================================================================
// 2. SearchView emptySemantic 判定（真实组件行为）
// ===========================================================================
describe('Round 5B — SearchView emptySemantic 判定', () => {
  it('4. 关键词非空 → search（搜索无结果）', async () => {
    const w = await mountSearch()
    const vm = w.vm as any
    vm.search.applyConditions({ keyword: '不存在的关键词' })
    await nextTick()
    expect(vm.emptySemantic).toBe('search')
    // 语义键必须是 EmptyStateSemanticKey 白名单键（search/filter）
    expect(EMPTY_STATE_KEYS).toContain(vm.emptySemantic)
    w.unmount()
  })

  it('5. 无关键词 + 条件字段（availability）激活 → filter（仅筛选导致无结果）', async () => {
    const w = await mountSearch()
    const vm = w.vm as any
    // 无关键词但设置了 availability 筛选条件（实际可达路径；useGlobalSearch 在 total=0 时清空 facets）
    vm.search.applyConditions({ keyword: '', availability: 'missing' })
    await nextTick()
    expect(vm.emptySemantic).toBe('filter')
    expect(EMPTY_STATE_KEYS).toContain(vm.emptySemantic)
    w.unmount()
  })

  it('6. 无关键词 + 条件字段（tags）激活 → filter', async () => {
    const w = await mountSearch()
    const vm = w.vm as any
    // 只经公开搜索条件接口 applyConditions 构造状态；不直接写只读 state。
    // useGlobalSearch 在 total===0 时自动清空 facets（受控 electronAPI 返回 facets:[]），
    // filter 语义由 tags 条件字段驱动，无需也不应触碰只读 state。
    vm.search.applyConditions({ keyword: '', tags: ['内推'] })
    await nextTick()
    expect(vm.emptySemantic).toBe('filter')
    w.unmount()
  })

  it('7. 完全无条件（整库为空）→ search', async () => {
    const w = await mountSearch()
    const vm = w.vm as any
    // 只经公开搜索条件接口 applyConditions 构造状态；不直接写只读 state。
    // 无条件时 facets 为空（受控 electronAPI 返回 facets:[]，total===0 亦自动清空），
    // emptySemantic 落到 search。
    vm.search.applyConditions({ keyword: '' })
    await nextTick()
    expect(vm.emptySemantic).toBe('search')
    w.unmount()
  })
})

// ===========================================================================
// 3. BaseView folder / filter 语义 + 自动判断回归
// ===========================================================================
describe('Round 5B — BaseView folder/filter 语义接线', () => {
  it('8. folder 语义：显式 emptyStateKind=folder（文件夹窗口空）', async () => {
    fake.state.theme = 'a'
    const w = mountBaseView({ emptyStateKind: 'folder', items: [], filteredItems: [] })
    await flushPromises()
    const img = w.find('img.base-view-empty-state-illustration')
    expect(img.exists()).toBe(true)
    // A 包 folder → empty-library（冻结映射），仍是受信资产
    expect(img.attributes('src')).toBe('themes/a/empty-states/empty-library.svg')
    expect(hasThemeAsset(img.attributes('src')!)).toBe(true)
    expect(img.attributes('aria-hidden')).toBe('true')
    expect(w.find('.stub-empty svg.app-icon').exists()).toBe(false)
    expect(w.text()).toContain('还没有内容')
    w.unmount()
  })

  it('9. folder 语义随主题切换（B 包有 empty-folder）', async () => {
    fake.state.theme = 'b'
    const w = mountBaseView({ emptyStateKind: 'folder', items: [], filteredItems: [] })
    await flushPromises()
    expect(w.find('img.base-view-empty-state-illustration').attributes('src')).toBe(
      'themes/b/empty-states/empty-folder.svg',
    )
    fake.emit({ themeId: 'd' })
    await nextTick()
    // D 包 folder → empty-library（冻结映射）
    expect(w.find('img.base-view-empty-state-illustration').attributes('src')).toBe(
      'themes/d/empty-states/empty-library.svg',
    )
    w.unmount()
  })

  it('10. filter 语义：有数据但仅筛选无结果（emptyStateKind=filter）', async () => {
    fake.state.theme = 'a'
    const w = mountBaseView({ emptyStateKind: 'filter', items: [{ id: '1', name: 'x' }], filteredItems: [] })
    await flushPromises()
    const img = w.find('img.base-view-empty-state-illustration')
    expect(img.exists()).toBe(true)
    // A 包 filter → empty-search（冻结映射）
    expect(img.attributes('src')).toBe('themes/a/empty-states/empty-search.svg')
    expect(hasThemeAsset(img.attributes('src')!)).toBe(true)
    expect(w.text()).toContain('没有找到匹配的内容')
    w.unmount()
  })

  it('11. 缺省自动判断回归：空库 → library、搜索无结果 → search', async () => {
    fake.state.theme = 'a'
    const lib = mountBaseView({ items: [], filteredItems: [] })
    await flushPromises()
    expect(lib.find('img.base-view-empty-state-illustration').attributes('src')).toBe(
      'themes/a/empty-states/empty-library.svg',
    )
    lib.unmount()

    const s = mountBaseView({ items: [{ id: '1', name: 'x' }], filteredItems: [] })
    await flushPromises()
    expect(s.find('img.base-view-empty-state-illustration').attributes('src')).toBe(
      'themes/a/empty-states/empty-search.svg',
    )
    s.unmount()
  })

  it('12. 有可见内容时不显示空状态（folder 显式也不覆盖）', async () => {
    const w = mountBaseView({
      emptyStateKind: 'folder',
      items: [{ id: '1', name: 'x' }],
      filteredItems: [{ id: '1', name: 'x' }],
      hasVisibleContent: true,
    })
    await flushPromises()
    expect(w.find('img.base-view-empty-state-illustration').exists()).toBe(false)
    expect(w.find('.stub-empty').exists()).toBe(false)
    w.unmount()
  })
})

// ===========================================================================
// 4. 错误状态不被空状态覆盖
// ===========================================================================
describe('Round 5B — 错误状态不被空状态覆盖', () => {
  it('13. AppStateBlock state=error + illustrationSemantic=error 保留错误文本与 role', async () => {
    const w = track(
      mount(AppStateBlock, {
        props: { state: 'error', title: '数据库加载失败 (SQLITE_BUSY)', illustrationSemantic: 'error', icon: 'warning' },
        global: { stubs: { AppIcon: { template: '<svg class="app-icon" aria-hidden="true" />' } } },
      }),
    )
    await flushPromises()
    expect(w.attributes('role')).toBe('alert')
    expect(w.text()).toContain('数据库加载失败 (SQLITE_BUSY)')
    // error 语义插画解析成功 → 插画与 AppIcon 互斥（只渲染其一）
    const img = w.find('img.app-state-block__illustration')
    expect(img.exists()).toBe(true)
    expect(hasThemeAsset(img.attributes('src')!)).toBe(true)
    expect(w.find('svg.app-icon').exists()).toBe(false)
    w.unmount()
  })

  it('14. DatabaseView 错误分支保留错误状态，不被伪装成空库', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/DatabaseView.vue'), 'utf8')
    // error 分支 state="error" + 错误标题（真实错误文本，非空库文案）
    expect(src).toContain('state="error"')
    expect(src).toContain('illustration-semantic="error"')
    // 空表分支独立为 empty + library，两个分支文案不同（emptyTable 而非空库 title）
    expect(src).toContain('illustration-semantic="library"')
  })
})
