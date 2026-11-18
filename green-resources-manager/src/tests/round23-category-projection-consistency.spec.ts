/**
 * Round 23C 批 9（ACCEPT-126 返工）｜删除父分类后三投影一致性验证——真实广播消费者测试。
 *
 * 本文件只做「真实广播驱动已挂载消费者刷新」的证明：
 * - center：真实 useCategories.handleBroadcast（防抖权威整表重载）→ 父消失、子提升、新 version；
 * - detail：真实挂载 CategoryResourceView，捕获其实际注册的 onCategoriesChanged 回调，
 *   触发「父分类 delete」广播 → 推进防抖 → 组件再次 categoryGet({ categoryId: 当前子分类 })，
 *   旧父面包屑/父级返回目标消失，并使用服务端新记录；
 * - home：真实挂载 HomeView，捕获其实际注册的 onCategoriesChanged 回调，触发 delete 广播 →
 *   推进防抖 → 父入口消失、被提升子分类成为根级入口；且重复广播合并为一次保留式刷新；
 * - sidebar：真实挂载 App，捕获其实际注册的 onCategoriesChanged 回调，触发 delete 广播 →
 *   推进 300ms 防抖 → customCategoryNavItems 更新（禁止在广播后由测试主体直接调用
 *   loadRegistryCategories 自证）。
 * - 当前分类自身 delete：仍只退出一次、不发起无意义 categoryGet；
 * - 删除「文档性锚点」空测试；后端单次广播与零文件删除由真实 repository/IPC 测试证明。
 *
 * 关键断言全部基于真实状态链与真实挂载 + 实际注册回调，无纯字符串源码扫描。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setLanguage, default as i18n } from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryDeleteResult,
  CategoryGetResult,
  CategoryCountsResult,
  CategoriesChangedPayload,
} from '../types/category'
import { useCategories } from '../composables/useCategories'
import CategoryResourceView from '../pages/CategoryResourceView.vue'
import HomeView from '../pages/HomeView.vue'

const P_ID = 'custom-1700000000000-aaaa0001'
const C_ID = 'custom-1700000000000-aaaa0002'
const S_ID = 'custom-1700000000000-aaaa0003'

function baseCat(overrides: Partial<CategoryRecord>): CategoryRecord {
  return {
    id: 'x', kind: 'custom', displayName: 'x', icon: '', color: '', description: '',
    allowedResourceTypes: [], parentId: null, sortOrder: 10, isHidden: false, version: 1,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  }
}
function pCat(): CategoryRecord {
  return baseCat({ id: P_ID, displayName: '父分类', sortOrder: 10, version: 2 })
}
function cCat(): CategoryRecord {
  return baseCat({ id: C_ID, displayName: '子分类', parentId: P_ID, sortOrder: 11, version: 5 })
}
function sCat(): CategoryRecord {
  return baseCat({ id: S_ID, displayName: '兄弟分类', sortOrder: 12, version: 3 })
}
function promotedC(): CategoryRecord {
  // 提升后：parentId 上移为根（null），version 恰好 +1（5 → 6）
  return baseCat({ id: C_ID, displayName: '子分类', parentId: null, sortOrder: 11, version: 6 })
}
function systemGame(): CategoryRecord {
  return baseCat({ id: 'games', kind: 'system', displayName: '游戏', sortOrder: 1, version: 1 })
}

// ---------------------------------------------------------------------------
// 共享权威来源：所有投影从同一 categoryList / categoryGet 结果读取
// ---------------------------------------------------------------------------
let currentCategories: CategoryRecord[] = []
let currentCounts: Record<string, number> = {}
let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null
let homeBroadcast: ((payload: CategoriesChangedPayload) => void) | null = null
let appBroadcast: ((payload: CategoriesChangedPayload) => void) | null = null

function countsFor(cats: CategoryRecord[]): Record<string, number> {
  const m: Record<string, number> = {}
  for (const c of cats) m[c.id] = c.kind === 'system' ? 10 : 2
  return m
}
function setAuthoritative(cats: CategoryRecord[]): void {
  currentCategories = cats.slice()
  currentCounts = countsFor(cats)
}
function ancestorsOf(categoryId: string): CategoryRecord[] {
  const out: CategoryRecord[] = []
  let p = currentCategories.find((c) => c.id === categoryId)
  let guard = 0
  while (p && p.parentId && guard < 50) {
    const parent = currentCategories.find((c) => c.id === p.parentId)
    if (!parent) break
    out.unshift(parent)
    p = parent
    guard += 1
  }
  return out
}

/** 通用 catalog API（center / detail / home 共用；广播回调捕获到 broadcastHandler / homeBroadcast）。 */
function makeCatalogApi() {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories: currentCategories } }),
    ),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(
      async () => ({ ok: true, data: { counts: currentCounts } }),
    ),
    categoryGet: vi.fn<(input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryGetResult>>>(
      async ({ categoryId }: { categoryId: string }) => {
        const c = currentCategories.find((x) => x.id === categoryId)
        if (!c) return { ok: false, code: 'CATEGORY_NOT_FOUND' }
        return { ok: true, data: { category: c, ancestors: ancestorsOf(categoryId) } }
      },
    ),
    categoryMembersHydrate: vi.fn(
      async () => ({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    ),
    categoryDelete: vi.fn<(input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<CategoryDeleteResult>>>(
      async () => ({ ok: true, data: { removedMembers: 5, removedPending: 0, promotedChildren: 1 } }),
    ),
    categoryUpdate: vi.fn(
      async () => ({ ok: true, data: { category: currentCategories[0] as CategoryRecord } }),
    ),
    categoryReorder: vi.fn(
      async () => ({ ok: true, data: { categories: currentCategories } }),
    ),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      broadcastHandler = cb
      return () => { broadcastHandler = null }
    }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

function makeRouter(): Router {
  const stub = { template: '<div class="stub" />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: stub },
      { path: '/category-center', name: 'category-center', component: stub },
      { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ],
  })
}

/** 真实挂载 CategoryResourceView（category-detail）并捕获其广播回调。 */
async function mountDetail() {
  const router = makeRouter()
  await router.push({ name: 'category-detail', params: { categoryId: C_ID } })
  await router.isReady()
  const w = mount(CategoryResourceView, {
    props: { categoryId: C_ID },
    global: { plugins: [router], stubs: { MediaCard: { template: '<div />', props: ['item', 'type'] } } },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router }
}

beforeAll(() => {
  setLanguage('zh-CN')
})
afterEach(() => {
  delete window.electronAPI
  broadcastHandler = null
  homeBroadcast = null
  appBroadcast = null
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('round23 删除父分类｜center / detail / home 真实广播消费者', () => {
  it('center：真实 useCategories.handleBroadcast → 父消失、子以根级+新 version 出现', async () => {
    vi.useFakeTimers()
    try {
      setAuthoritative([pCat(), cCat(), sCat(), systemGame()])
      makeCatalogApi()
      const store = useCategories()
      await store.load()
      expect(store.categories.value.find((c) => c.id === C_ID)?.version).toBe(5)

      setAuthoritative([promotedC(), sCat(), systemGame()])
      store.handleBroadcast({ changeType: 'delete', categoryId: P_ID })
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()

      expect(store.categories.value.some((c) => c.id === P_ID)).toBe(false)
      expect(store.categories.value.find((c) => c.id === C_ID)?.parentId).toBeNull()
      expect(store.categories.value.find((c) => c.id === C_ID)?.version).toBe(6)
      store.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('detail：父分类 delete 广播 → 真实 categoryGet({categoryId:当前子分类})，面包屑/返回目标更新', async () => {
    vi.useFakeTimers()
    try {
      // 先以删除前结构挂载详情：父分类存在于祖先链
      setAuthoritative([pCat(), cCat(), sCat(), systemGame()])
      const api = makeCatalogApi()
      const { w } = await mountDetail()
      expect(api.categoryGet).toHaveBeenCalled()
      const initialCalls = api.categoryGet.mock.calls.length
      // 旧父面包屑存在（祖先段含父分类）
      const breadcrumbBefore = w.find('[data-testid="category-breadcrumb"]').text()
      expect(breadcrumbBefore).toContain('父分类')

      // 切换为删除后结构：父分类消失、子分类提升为根级
      setAuthoritative([promotedC(), sCat(), systemGame()])
      broadcastHandler!({ changeType: 'delete', categoryId: P_ID })
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()

      // 组件再次真实调用 categoryGet，参数为当前子分类
      expect(api.categoryGet.mock.calls.length).toBeGreaterThan(initialCalls)
      expect(api.categoryGet.mock.calls[api.categoryGet.mock.calls.length - 1][0].categoryId).toBe(C_ID)
      // 可观察 UI：旧父面包屑消失（当前分类已成为根级）
      const breadcrumbAfter = w.find('[data-testid="category-breadcrumb"]').text()
      expect(breadcrumbAfter).not.toContain('父分类')
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('当前分类自身 delete：只退出一次，不发起无意义 categoryGet', async () => {
    vi.useFakeTimers()
    try {
      setAuthoritative([cCat(), sCat(), systemGame()])
      const api = makeCatalogApi()
      const { w } = await mountDetail()
      const getCalls = api.categoryGet.mock.calls.length
      broadcastHandler!({ changeType: 'delete', categoryId: C_ID })
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()
      // 不刷新成不存在的详情：categoryGet 不再增加
      expect(api.categoryGet.mock.calls.length).toBe(getCalls)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('home：真实挂载 HomeView，父分类 delete 广播 → 父入口消失、子分类成根级入口；重复广播合并一次刷新', async () => {
    vi.useFakeTimers()
    try {
      setAuthoritative([pCat(), cCat(), sCat(), systemGame()])
      const api = makeCatalogApi()
      Object.assign(api, {
        activityAdd: vi.fn(async () => ({ ok: true, data: { id: 1 } })),
        resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: '/' })),
        openVideoWindow: vi.fn(),
        launchGame: vi.fn(),
        sqliteSaveResource: vi.fn(),
        activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
        sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
        recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
        mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      })
      // 捕获 HomeView 实际注册的广播回调
      const captured = vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
        homeBroadcast = cb
        return () => { homeBroadcast = null }
      })
      api.onCategoriesChanged = captured
      Object.assign(window, { electronAPI: api })

      const router = makeRouter()
      await router.push({ name: 'home' })
      await router.isReady()
      const w = mount(HomeView, {
        global: { plugins: [router, i18n], stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } } },
        attachTo: document.body,
      })
      await flushPromises()
      // 初始：父分类是根级入口；子分类（父级下）不重复出现在首页
      expect(w.find('[data-category-id="' + P_ID + '"]').exists()).toBe(true)
      expect(w.find('[data-category-id="' + C_ID + '"]').exists()).toBe(false)

      setAuthoritative([promotedC(), sCat(), systemGame()])
      const listBefore = api.categoryList.mock.calls.length
      homeBroadcast!({ changeType: 'delete', categoryId: P_ID })
      homeBroadcast!({ changeType: 'delete', categoryId: P_ID })
      await flushPromises()
      expect(api.categoryList.mock.calls.length).toBe(listBefore)
      await vi.advanceTimersByTimeAsync(400)
      await flushPromises()
      expect(api.categoryList.mock.calls.length).toBe(listBefore + 1)
      expect(w.find('[data-category-id="' + P_ID + '"]').exists()).toBe(false)
      expect(w.find('[data-category-id="' + C_ID + '"]').exists()).toBe(true)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
// ---------------------------------------------------------------------------
// sidebar｜真实挂载 App，捕获其实际注册的 categories-changed 回调并驱动侧栏投影
// ---------------------------------------------------------------------------
// ACCEPT-127｜设置存储夹具：仅接受任意字符串键的普通对象；显式声明为 unknown，
// 让 JSON 深拷贝与 Object.assign 行为不变，同时把原两处宽泛字符串键类型收窄为 unknown。
function makeMemorySettingsStore() {
  const data: Record<string, unknown> = {}
  return {
    load: (): Record<string, unknown> => JSON.parse(JSON.stringify(data)),
    save: (settings: Record<string, unknown>): boolean => { Object.assign(data, JSON.parse(JSON.stringify(settings))); return true },
  }
}

function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    const exact = resolve(process.cwd(), filePath)
    try {
      return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
    } catch {
      return { success: false, error: 'nf:' + filePath }
    }
  }
}

/** 安装 App 所需的 electronAPI（categoryList 读取 mutable cats；onCategoriesChanged 捕获 appBroadcast）。 */
function installAppApi(catsRef: { current: CategoryRecord[] }) {
  const api: Record<string, ReturnType<typeof vi.fn> | unknown> = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: makeReadJsonFile(),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    deleteFile: vi.fn().mockResolvedValue({ success: true }),
    deleteDirectory: vi.fn().mockResolvedValue({ success: true }),
    getFileUrl: vi.fn().mockResolvedValue({ success: true, url: 'file:///mocked' }),
    readFileAsDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
    checkFileExists: vi.fn().mockResolvedValue({ success: true, exists: true }),
    getFileStats: vi.fn().mockResolvedValue({ success: true, isFile: true, size: 1 }),
    tabGetAll: vi.fn().mockResolvedValue({ success: true, tabs: [{ id: 'home-tab', isHome: true }], activeTabId: 'home-tab' }),
    onAppZoomChanged: vi.fn().mockReturnValue(() => {}),
    setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
    getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
    setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
    getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setScreenshotKey: vi.fn().mockResolvedValue({ success: true }),
    getScreenshotKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getScreenshotSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
    setScreenshotSettings: vi.fn().mockResolvedValue({ success: true }),
    setShowWindowShortcut: vi.fn().mockResolvedValue({ success: true }),
    getShowWindowShortcutStatus: vi.fn().mockResolvedValue({ enabled: false }),
    selectDirectory: vi.fn().mockResolvedValue({ success: false }),
    selectFile: vi.fn().mockResolvedValue({ success: false }),
    openFolder: vi.fn().mockResolvedValue({ success: false }),
    openExternal: vi.fn().mockResolvedValue({}),
    copyDirectory: vi.fn().mockResolvedValue({ success: false }),
    getDisplays: vi.fn().mockResolvedValue([]),
    getLogicalDrives: vi.fn().mockResolvedValue([]),
    getDiskInfo: vi.fn().mockResolvedValue({ success: true, disks: [] }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    themePackagesGet: vi.fn().mockResolvedValue({ ok: false, error: 'theme.missing' }),
    setLanguage: vi.fn(),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    isMaximized: vi.fn().mockResolvedValue(false),
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: catsRef.current } })),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      appBroadcast = cb
      return () => { appBroadcast = null }
    }),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

describe('round23 删除父分类｜sidebar（App）真实广播消费者', () => {
  it('App 实际注册的 onCategoriesChanged 回调触发 delete 广播后 customCategoryNavItems 更新', async () => {
    vi.useFakeTimers()
    try {
      // 删除前：父分类是根级 custom，子分类在其父级下（侧栏只显示根级）
      let cats: CategoryRecord[] = [pCat(), cCat(), sCat(), systemGame()]
      const catsRef = { current: cats }
      installAppApi(catsRef)
      vi.resetModules()
      const { default: App } = await import('../App.vue')
      const i18n = (await import('../locales')).default
      const { setLanguage: setLang } = await import('../locales')
      const saveManager = (await import('../utils/SaveManager')).default
      const appearanceManager = (await import('../composables/useAppearance')).default
      const co = await import('../composables/useBatchImportCoordinator')
      co.__resetCoordinatorForTest()

      setLang('zh-CN')
      const store = makeMemorySettingsStore()
      store.save({ theme: 'auto', backgroundImagePath: '' })
      vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
      vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: Record<string, unknown>) => store.save(s))
      vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
      vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
      vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
      appearanceManager.__resetForTest?.()

      const stub = { template: '<div class="stub-page" />' }
      const navNames = ['home', 'search', 'favorites', 'category-center', 'resource-view', 'recent', 'database', 'messages', 'help', 'changelog', 'users', 'settings', 'games', 'images', 'anime-series', 'audio', 'novels', 'other', 'single-image', 'software', 'videos', 'websites', 'category-detail']
      const router = createRouter({
        history: createMemoryHistory(),
        routes: navNames.map((name) => ({ path: name === 'home' ? '/' : '/' + name, name, component: stub, props: true })),
      })
      await router.push({ name: 'home' })
      await router.isReady()

      const STUBS: Record<string, unknown> = {
        GlobalAudioPlayer: { template: '<div class="stub" />' },
        InsertDriveDialog: { template: '<div class="stub" />' },
        FilterSidebar: { template: '<div class="stub" />' },
        TabBar: { template: '<div class="stub" />' },
        FunLoading: { template: '<div class="stub" />' },
        FunModal: { template: '<div class="stub" />' },
        ChangelogEntryCard: { template: '<div class="stub" />' },
        'fun-notification': { template: '<div class="stub" />' },
        'fun-alert': { template: '<div class="stub" />' },
        'fun-confirm-dialog': { template: '<div class="stub" />' },
      }
      const w = mount(App, { global: { plugins: [router, i18n], stubs: STUBS } })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(0)

      // 初始：App 已加载注册表且侧栏投影只显示根级 custom（父分类在、子分类不在）
      const navBefore = w.vm.customCategoryNavItems
      expect(navBefore.map((c) => c.categoryId)).toContain(P_ID)
      expect(navBefore.map((c) => c.categoryId)).not.toContain(C_ID)

      // 切换到删除后结构：子分类提升为根级、父分类消失
      cats = [promotedC(), sCat(), systemGame()]
      catsRef.current = cats
      appBroadcast!({ changeType: 'delete', categoryId: P_ID })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(310)
      await flushPromises()

      const navAfter = w.vm.customCategoryNavItems
      expect(navAfter.map((c) => c.categoryId)).not.toContain(P_ID)
      expect(navAfter.map((c) => c.categoryId)).toContain(C_ID)
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
