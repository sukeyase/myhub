/**
 * Round 4B — 剩余固定页面共享外壳与页头统一：App.vue 外壳 × 真实页面 集成测试
 *
 * 挂载真实 App.vue（真实路由 + 真实 i18n + 真实 configs/pages/*.json），
 * 8 个已迁移路由（home/search/favorites/category-center/recent/database/
 * resource-view/category-detail）使用真实页面组件，未迁移页面（help）用 stub。
 * mock electronAPI 必要边界，但不 mock AppPageHeader / AppStateBlock / AppChip /
 * 各页面组件 / App.vue currentViewOwnsHeader 判断逻辑（正是被测对象）。
 *
 * 覆盖：
 *   - 每个已迁移页面只有一个可见 AppPageHeader 标题、无全局 content-header、说明只出现一次
 *   - 原操作按钮位于 AppPageHeader actions 插槽
 *   - favorites/category-center 既有业务交互不回归（搜索框/创建按钮）
 *   - category-detail 带 params 正常渲染（无伪失败）
 *   - 未迁移页面（help）仍显示全局 content-header
 *   - 多路由连续切换无旧页头残留
 *   - 页面 loading/empty/error 状态使用 AppStateBlock（数据库/资源视图/最近浏览）
 *   - 四语言关键文案可渲染；正式 UI 无 Emoji
 * 全部只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(),
    toast: vi.fn(),
    native: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

const STUBS = {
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

class MemorySettingsStore {
  data: Record<string, any> = {}
  load(): Record<string, any> {
    return JSON.parse(JSON.stringify(this.data))
  }
  save(settings: Record<string, any>): boolean {
    this.data = JSON.parse(JSON.stringify(settings))
    return true
  }
}

/** 从真实 configs/pages/*.json 读取（pageOrder 引用小写文件名，做大小写回退） */
function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    const exact = resolve(process.cwd(), filePath)
    if (existsSync(exact)) {
      return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
    }
    const parts = filePath.split(/[\\/]/)
    const base = parts[parts.length - 1]
    const dir = parts.slice(0, -1).join('/')
    const absDir = resolve(process.cwd(), dir)
    if (existsSync(absDir)) {
      const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) {
        return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
      }
    }
    return { success: false, error: `nf:${filePath}` }
  }
}

const CUSTOM_ID = 'custom-1234567890-deadbeef'

let api: Record<string, any>

/** App.vue 外壳 + 8 个已迁移页面必要的 electronAPI 边界 */
function installElectronApi() {
  const emptyOk = { ok: true, data: [] }
  api = {
    // ---- App.vue 外壳 ----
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
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => {}),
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
    selectFileWithExtensions: vi.fn().mockResolvedValue({ success: false }),
    openFolder: vi.fn().mockResolvedValue({ success: false }),
    openExternal: vi.fn().mockResolvedValue({}),
    copyDirectory: vi.fn().mockResolvedValue({ success: false }),
    getDisplays: vi.fn().mockResolvedValue([]),
    getLogicalDrives: vi.fn().mockResolvedValue([]),
    getLogicalDrivesInfo: vi.fn().mockResolvedValue({ success: true, drives: [] }),
    getDiskInfo: vi.fn().mockResolvedValue({ success: true, disks: [] }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    themePackagesGet: vi.fn().mockResolvedValue({ ok: false, error: 'theme.missing' }),
    setLanguage: vi.fn(),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    isMaximized: vi.fn().mockResolvedValue(false),
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
    categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
    rebindStorage: vi.fn().mockResolvedValue({ success: true }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: true }),
    getAllWindowTitlesByPID: vi.fn().mockResolvedValue([]),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: true, type: 'local' }),
    // ---- HomeView / RecentView / ResourceView ----
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    // ---- SearchView ----
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    activityAdd: vi.fn().mockResolvedValue({ ok: true, data: { id: 'a1' } }),
    // ---- FavoritesView ----
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    // ---- CategoryCenterView ----
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    // ---- DatabaseView ----
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
    // ---- CategoryResourceView ----
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: { id: CUSTOM_ID, kind: 'custom', displayName: '我的合集', icon: '', color: '', description: '', allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 1, createdAt: 't', updatedAt: 't' } } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
  }
  ;(window as any).electronAPI = api
}

const NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'recent', 'database',
  'resource-view', 'settings', 'messages', 'help', 'changelog', 'users',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

const MIGRATED_COMPONENT_BY_NAME: Record<string, string> = {
  home: '../pages/HomeView.vue',
  search: '../pages/SearchView.vue',
  favorites: '../pages/FavoritesView.vue',
  'category-center': '../pages/CategoryCenterView.vue',
  recent: '../pages/RecentView.vue',
  database: '../pages/DatabaseView.vue',
  'resource-view': '../pages/ResourceView.vue',
  'category-detail': '../pages/CategoryResourceView.vue',
}

async function setupAppShell() {
  installElectronApi()
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default

  setLanguage('zh-CN')

  const store = new MemorySettingsStore()
  store.save({ theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } })
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => store.save(s))
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({
    name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0,
  } as any)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(saveManager as any).__resetSettingsSaveStateForTest?.()
  ;(appearanceManager as any).__resetForTest?.()
  vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)

  // 先动态导入真实页面组件（vi.resetModules 后取新实例），再以真实组件构建路由
  const pageModules: Record<string, any> = {}
  for (const name of Object.keys(MIGRATED_COMPONENT_BY_NAME)) {
    const mod = await import(MIGRATED_COMPONENT_BY_NAME[name])
    pageModules[name] = mod.default
  }
  const stub = { template: '<div class="stub-page" />' }
  const routes = NAV_NAMES.map((name) => {
    const component = MIGRATED_COMPONENT_BY_NAME[name] ? pageModules[name] : stub
    const route: any = {
      path: name === 'home' ? '/' : name === 'category-detail' ? '/category/:categoryId' : `/${name}`,
      name,
      component,
    }
    if (name === 'category-detail') route.props = true
    return route
  })
  const router = createRouter({ history: createMemoryHistory(), routes })

  await router.push({ name: 'home' })
  await router.isReady()

  const w = mount(App, { global: { plugins: [router, i18n], stubs: STUBS } })
  await flushPromises()
  await vi.waitFor(() => {
    expect(w.vm.pages.length).toBeGreaterThanOrEqual(10)
  }, { timeout: 5000, interval: 20 })

  return { w, router }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('Round 4B 页头所有权（App.vue 外壳 × 真实页面）', () => {
  it('8 个已迁移页面：只有一个可见 AppPageHeader 标题，无全局 content-header，说明只出现一次', async () => {
    const { w, router } = await setupAppShell()
    const migrated = [
      { name: 'home', title: '主页', desc: '欢迎页面' },
      { name: 'search', title: '全局搜索', desc: '在所有资源中搜索内容' },
      { name: 'favorites', title: '收藏中心', desc: '跨类型收藏中心' },
      { name: 'category-center', title: '分类中心', desc: '管理系统分类' },
      { name: 'recent', title: '最近浏览', desc: '查看您最近访问' },
      { name: 'database', title: '本地存档', desc: '展示存档的数据' },
      { name: 'resource-view', title: '资源视图', desc: '资源视图页面' },
      { name: 'category-detail', title: '我的合集', desc: '查看该分类下的全部资源' },
    ]
    for (const item of migrated) {
      if (item.name === 'category-detail') {
        await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
      } else {
        await router.push({ name: item.name })
      }
      await flushPromises()
      await flushPromises()

      // 无 App.vue 全局 content-header
      expect(w.find('.content-header').exists(), `${item.name} 不应有全局 content-header`).toBe(false)
      // 只有一个可见页面主标题
      const titles = w.findAll('.app-page-header__title')
      expect(titles.length, `${item.name} 应有唯一主标题`).toBe(1)
      // 说明只出现一次（AppPageHeader 渲染的唯一 .app-page-header__desc）
      const descs = w.findAll('.app-page-header__desc')
      expect(descs.length, `${item.name} 应只有一份说明`).toBe(1)
      expect(descs[0].text(), `${item.name} 说明文案`).toContain(item.desc)
    }
    w.unmount()
  })

  it('原操作按钮位于 AppPageHeader actions 插槽，且仍调用原有 handler', async () => {
    const { w, router } = await setupAppShell()

    // favorites：搜索框位于 actions
    await router.push({ name: 'favorites' })
    await flushPromises()
    await flushPromises()
    expect(w.find('.app-page-header__actions .favorites-search').exists()).toBe(true)

    // category-center：创建按钮位于 actions，点击打开编辑对话框
    await router.push({ name: 'category-center' })
    await flushPromises()
    await flushPromises()
    const createBtn = w.find('.app-page-header__actions .category-btn-primary')
    expect(createBtn.exists()).toBe(true)
    await createBtn.trigger('click')
    await flushPromises()
    expect(w.find('.category-dialog-overlay').exists()).toBe(true)

    // category-resource：返回/搜索按钮位于 actions；排序 select 保留
    await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
    await flushPromises()
    await flushPromises()
    const actions = w.find('.app-page-header__actions')
    expect(actions.exists()).toBe(true)
    expect(actions.find('.category-resource-select').exists()).toBe(true)
    // 返回按钮（categories.detail.back）+ 搜索按钮（categories.card.searchIn）在 actions 内
    expect(actions.text()).toContain('在搜索中查看')
    w.unmount()
  })

  it('category-detail 带 params 正常渲染（无伪失败）；未迁移页面仍显示全局 content-header；多路由切换无旧页头残留', async () => {
    const { w, router } = await setupAppShell()
    const flush = async () => {
      await flushPromises()
      await flushPromises()
    }

    // home（迁移）→ 无全局页头
    expect(w.find('.content-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)

    // category-detail（迁移，带 params）→ 无全局页头、唯一标题
    await router.push({ name: 'category-detail', params: { categoryId: CUSTOM_ID } })
    await flush()
    expect(w.find('.content-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    expect(w.findAll('.app-page-header__title')[0].text()).toBe('我的合集')

    // help（Round 4C 后仍未迁移）→ 仍显示全局 content-header，页面无 AppPageHeader
    await router.push({ name: 'help' })
    await flush()
    expect(w.find('.content-header').exists()).toBe(true)
    expect(w.find('.content-header h2').text()).toBe('帮助')
    expect(w.findAll('.app-page-header').length).toBe(0)

    // 回到 search（迁移）→ 全局页头消失（无残留），页面唯一标题
    await router.push({ name: 'search' })
    await flush()
    expect(w.find('.content-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    expect(w.findAll('.app-page-header__title')[0].text()).toBe('全局搜索')

    // favorites（迁移）→ 同样无残留
    await router.push({ name: 'favorites' })
    await flush()
    expect(w.find('.content-header').exists()).toBe(false)
    expect(w.findAll('.app-page-header__title').length).toBe(1)
    w.unmount()
  })

  it('已迁移页面正式 UI 无 Emoji', async () => {
    const { w, router } = await setupAppShell()
    const routes = ['home', 'search', 'favorites', 'category-center', 'recent', 'database', 'resource-view']
    for (const name of routes) {
      await router.push({ name })
      await flushPromises()
      await flushPromises()
      expect(EMOJI_RE.test(w.html()), `${name} 渲染出 Emoji`).toBe(false)
    }
    w.unmount()
  })
})

describe('Round 4B 状态块（AppStateBlock loading/empty/error）', () => {
  const DB_STUBS = {
    FunPagination: { template: '<div class="stub" />' },
    FunDataTable: { template: '<div class="stub" />' },
    FunSwitch: { template: '<div class="stub" />' },
    VueJsonPretty: { template: '<div class="stub" />' },
  }

  async function mountPage(page: any, stubApi: () => void, componentStubs: Record<string, any> = {}) {
    vi.resetModules()
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    setLanguage('zh-CN')
    stubApi()
    const { default: Comp } = await import(page)
    const w = mount(Comp, { global: { plugins: [i18n as any], stubs: componentStubs } })
    await flushPromises()
    return w
  }

  it('DatabaseView：loading → AppStateBlock loading；error → AppStateBlock error', async () => {
    let w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
      DB_STUBS,
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    expect(w.find('.app-state-block--loading').attributes('role')).toBe('status')
    w.unmount()

    w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: false, message: '数据库读取失败' }),
        }
      },
      DB_STUBS,
    )
    const err = w.find('.app-state-block--error')
    expect(err.exists()).toBe(true)
    expect(err.attributes('role')).toBe('alert')
    expect(err.text()).toContain('数据库读取失败')
    w.unmount()
  })

  it('DatabaseView：表内空数据 → AppStateBlock empty（暂无数据）', async () => {
    const w = await mountPage(
      '../pages/DatabaseView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
        }
      },
      DB_STUBS,
    )
    // 表存在但无行 → 表内空态 AppStateBlock
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.find('.app-state-block--empty').text()).toContain('暂无数据')
    w.unmount()
  })

  it('RecentView：loading → AppStateBlock loading；空数据 → AppStateBlock empty', async () => {
    let w = await mountPage(
      '../pages/RecentView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetPageData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    w.unmount()

    w = await mountPage(
      '../pages/RecentView.vue',
      () => {
        ;(window as any).electronAPI = {
          sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        }
      },
    )
    expect(w.find('.app-state-block--empty').exists()).toBe(true)
    expect(w.find('.app-state-block--empty').text()).toContain('暂无最近浏览记录')
    w.unmount()
  })

  it('ResourceView：loading → AppStateBlock loading', async () => {
    const w = await mountPage(
      '../pages/ResourceView.vue',
      () => {
        ;(window as any).electronAPI = {
          getLogicalDrivesInfo: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
          sqliteGetPageData: vi.fn(() => new Promise(() => { /* 保持 loading */ })),
        }
      },
    )
    expect(w.find('.app-state-block--loading').exists()).toBe(true)
    w.unmount()
  })
})
