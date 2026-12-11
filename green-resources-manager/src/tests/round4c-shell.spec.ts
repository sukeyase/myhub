/**
 * Round 4C — 动态资源页/设置页共享外壳 + 视频默认内置播放 + 左右辅助区接入
 *
 * 覆盖：
 *   1. 视频默认播放方式为 internal（SaveManager 默认值），显式“使用系统默认程序打开”
 *      作为设置项与右键菜单项保留；
 *   2. VideoSettings 选项顺序 internal 置顶、系统默认程序文案明确；
 *   3. 设置页 SettingsView：AppPageHeader（设置）+ AdaptiveWorkspaceShell（左辅助区=分类导航），
 *      右辅助区无 slot 时右侧 toggle 自动隐藏；
 *   4. 动态资源页 GenericResourceView：AppPageHeader（pageConfig 驱动）+
 *      AdaptiveWorkspaceShell（左辅助区=FilterSidebar）+ LibraryPageFrame 画廊页框；
 *   5. App.vue currentViewOwnsHeader：设置页与动态资源页不再显示全局页面标题区域；
 *   6. messages 已迁移并隐藏全局页头；未迁移页面（help）仍由全局页头提供标题；
 *   7. 正式 UI 无 Emoji。
 * 全部只访问 mock electronAPI / 内存路由 / :memory: / 临时目录，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setActivePinia, createPinia } from 'pinia'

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

function makeMediaGroupSubscription() {
  type Subscribe = Window['electronAPI']['onMediaGroupsChanged']
  const listeners = new Set<Parameters<Subscribe>[0]>()
  return vi.fn<Subscribe>((listener) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
}

function installSettingsApi(extra: Record<string, any> = {}) {
  ;(window as any).electronAPI = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: vi.fn().mockResolvedValue({ success: false }),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    setLanguage: vi.fn(),
    platform: 'win32',
    ...extra,
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

// Keep cold SFC graph loading in fixture setup, outside each behavior's 5s budget.
// Reset first, then import the dependencies and component together so spies target
// the exact singleton instances used by the mounted SettingsView.
async function prepareSettings() {
  vi.resetModules()
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  setLanguage('zh-CN')
  const store = new MemorySettingsStore()
  store.save({ theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } })
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => store.save(s))
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(saveManager as any).__resetSettingsSaveStateForTest?.()
  ;(appearanceManager as any).__resetForTest?.()
  installSettingsApi()

  const { default: SettingsView } = await import('../pages/SettingsView.vue')
  return { SettingsView, i18n }
}

type SettingsFixture = Awaited<ReturnType<typeof prepareSettings>>

async function mountSettings({ SettingsView, i18n }: SettingsFixture) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(SettingsView, { global: { plugins: [router, i18n as any] } })
  await flushPromises()
  return w
}

// ---------------------------------------------------------------------------
// 1. 视频默认内置播放（internal）+ 显式系统默认程序打开
// ---------------------------------------------------------------------------
describe('Round 4C 视频默认播放方式', () => {
  it('SaveManager 默认 settings.videoPlayMode === internal', async () => {
    const { default: saveManager } = await import('../utils/SaveManager')
    expect(saveManager.defaultData.settings.videoPlayMode).toBe('internal')
  })

  describe('设置页默认播放方式', () => {
    let fixture: SettingsFixture

    beforeEach(async () => {
      fixture = await prepareSettings()
    })

    it('设置页默认 settings.videoPlayMode === internal', async () => {
      const w = await mountSettings(fixture)
      expect((w.vm as any).settings.videoPlayMode).toBe('internal')
      w.unmount()
    })
  })

  it('VideoSettings 选项：内置播放器置顶，系统默认程序文案明确', async () => {
    vi.resetModules()
    const { default: i18n, setLanguage } = await import('../locales')
    const { default: FunUI } = await import('../fun-ui')
    const { default: VideoSettings } = await import('../components/settings/VideoSettings.vue')
    setLanguage('zh-CN')
    const w = mount(VideoSettings, { props: { settings: {} }, global: { plugins: [FunUI, i18n] } })
    try {
      const select = w.get<HTMLSelectElement>('select[data-testid="open-with-default-video"]')
      expect(select.element.value).toBe('internal')
      expect([...select.element.options].slice(0, 2).map(option => [option.value, option.text.trim()])).toEqual([
        ['internal', i18n.global.t('settings.openWith.mode.internalPlayer')],
        ['system', i18n.global.t('settings.openWith.mode.system')],
      ])
    } finally {
      w.unmount()
    }
  })

  it('Video 资源右键菜单含“使用系统默认程序打开”显式操作（openWithDefault）', async () => {
    vi.resetModules()
    const { Video } = await import('../configs/resources/video')
    const items = (Video as any).contextMenuItems as Array<{ key: string; label: string }>
    const entry = items.find((i) => i.key === 'openWithDefault')
    expect(entry).toBeTruthy()
    expect(entry!.label).toContain('使用系统默认程序打开')
    // 默认播放项仍在（internal 由设置控制）
    expect(items.find((i) => i.key === 'play')).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 2. 设置页共享外壳（AppPageHeader + AdaptiveWorkspaceShell 左辅助区）
// ---------------------------------------------------------------------------
describe('Round 4C 设置页共享外壳', () => {
  let fixture: SettingsFixture

  beforeEach(async () => {
    fixture = await prepareSettings()
  })

  it('渲染 AppPageHeader（设置标题 + 描述）', async () => {
    const w = await mountSettings(fixture)
    const titles = w.findAll('.app-page-header__title')
    expect(titles.length).toBe(1)
    expect(titles[0].text()).toBe('设置')
    expect(w.find('.app-page-header__desc').text()).toContain('管理应用设置')
    w.unmount()
  })

  it('使用 AdaptiveWorkspaceShell：左侧公开分类导航可切换实际内容', async () => {
    const w = await mountSettings(fixture)
    expect(w.find('.adaptive-workspace-shell').exists()).toBe(true)
    const leftPanel = w.find('.adaptive-workspace-shell__panel--left')
    expect(leftPanel.exists()).toBe(true)
    const navigations = w.findAll('nav.settings-category-rail')
    expect(navigations).toHaveLength(1)
    const navigation = navigations[0]
    expect(leftPanel.element.contains(navigation.element)).toBe(true)
    expect(navigation.attributes('aria-label')).toBe('设置')

    const settingsContent = w.find('[data-testid="settings-content"]')
    const categoryContent = w.find('#settings-category-content')
    expect(settingsContent.exists()).toBe(true)
    expect(settingsContent.element.contains(navigation.element)).toBe(false)
    expect(categoryContent.exists()).toBe(true)

    const generalButton = navigation.find('button[data-category="general"]')
    const personalizationButton = navigation.find('button[data-category="personalization"]')
    expect(generalButton.exists()).toBe(true)
    expect(personalizationButton.exists()).toBe(true)
    expect(generalButton.attributes('aria-controls')).toBe(categoryContent.element.id)
    expect(personalizationButton.attributes('aria-controls')).toBe(categoryContent.element.id)
    expect(generalButton.attributes('aria-current')).toBe('page')
    expect(personalizationButton.attributes('aria-current')).toBeUndefined()
    expect(navigation.findAll('button[aria-current="page"]')).toHaveLength(1)
    expect(w.find('#settings-category-title').text()).toBe('通用')
    expect(categoryContent.find('.grm-desktop-general-settings').exists()).toBe(true)

    await personalizationButton.trigger('click')
    expect(navigation.findAll('button[aria-current="page"]')).toHaveLength(1)
    expect(navigation.find('button[aria-current="page"]').attributes('data-category')).toBe('personalization')
    expect(generalButton.attributes('aria-current')).toBeUndefined()
    expect(personalizationButton.attributes('aria-current')).toBe('page')
    expect(w.find('#settings-category-title').text()).toBe('个性化')
    expect(w.find('#settings-category-content').element).toBe(categoryContent.element)
    expect(categoryContent.find('.grm-desktop-general-settings').exists()).toBe(false)
    expect(categoryContent.find('.settings-section').exists()).toBe(true)

    // 右辅助区无 slot → 右侧 toggle 自动隐藏
    expect(w.find('.adaptive-workspace-shell__toggle--right').exists()).toBe(false)
    w.unmount()
  })

  it('设置页正式 UI 无 Emoji', async () => {
    const w = await mountSettings(fixture)
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 3. 动态资源页共享外壳（GenericResourceView + AdaptiveWorkspaceShell + FilterSidebar）
// ---------------------------------------------------------------------------
describe('Round 4C 动态资源页共享外壳', () => {
  const GRV_STUBS: Record<string, any> = {
    BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
    FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
    MediaCard: { template: '<div class="media-card-stub" />' },
    ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
    FolderTreeChildren: { template: '<div />' },
    DetailPanel: { template: '<div />', props: ['visible', 'item', 'type'], emits: ['close', 'action'] },
    'fun-pagination': { template: '<div />' },
    'fun-empty-state': { template: '<div />' },
    'fun-context-menu': { template: '<div />' },
    GameToolbar: { template: '<div />' },
    ResourcesEditDialog: { template: '<div />' },
    ResourceFolderEditDialog: { template: '<div />' },
    FolderPickerDialog: { template: '<div />' },
    FolderDeleteConfirmDialog: { template: '<div />' },
    BookmarkImportDialog: { template: '<div />' },
    BatchAddTagDialog: { template: '<div />' },
    BatchDeleteTagDialog: { template: '<div />' },
    BatchDeleteConfirmDialog: { template: '<div />' },
    CategoryPickerDialog: { template: '<div />' },
    PathUpdateDialog: { template: '<div />' },
    ScraperUpdateDialog: { template: '<div />' },
    AlbumPagesGrid: { template: '<div />' },
    ComicViewer: { template: '<div />', props: ['visible', 'album', 'pages', 'initialPageIndex'] },
    PdfReader: { template: '<div />' },
    TextReader: { template: '<div />' },
    EbookReader: { template: '<div />' },
    ContentView: { template: '<div />' },
    FolderVideosGrid: { template: '<div />' },
    RecommendationSection: { template: '<div />' },
    MediaGroupCard: { template: '<div />' },
    MediaGroupDetailPanel: { template: '<div />' },
    GroupCreateDialog: { template: '<div />' },
    GroupMergeConfirmDialog: { template: '<div />' },
    GroupSplitDialog: { template: '<div />' },
  }

  let i18n: typeof import('../locales')['default']
  let GenericResourceView: typeof import('../components/MyhubResourceView.vue')['default']

  beforeEach(async () => {
    vi.resetModules()
    i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    setLanguage('zh-CN')
    const { readFileSync, existsSync, readdirSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const makeReadJsonFile = () =>
      async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
        const exact = resolve(process.cwd(), filePath)
        if (existsSync(exact)) return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
        const parts = filePath.split(/[\\/]/)
        const base = parts[parts.length - 1]
        const dir = parts.slice(0, -1).join('/')
        const absDir = resolve(process.cwd(), dir)
        if (existsSync(absDir)) {
          const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
          if (hit) return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
        }
        return { success: false, error: `nf:${filePath}` }
      }
    const gapi: any = {
      readJsonFile: makeReadJsonFile(),
      writeJsonFile: vi.fn(async () => ({ success: true })),
      folderList: vi.fn(async () => ({ ok: true, data: [] })),
      folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderGet: vi.fn(async () => ({ ok: true, data: null })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      checkFileExists: vi.fn(async () => ({ exists: true })),
      getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
      activityAdd: vi.fn(async () => ({ ok: true })),
      resolveResourcePath: vi.fn(async (_b: any, originalPath: string) => ({
        success: true, status: 'AVAILABLE', resolvedPath: originalPath, binding: null,
      })),
      openFolder: vi.fn(async () => ({ success: true })),
      openFileFolder: vi.fn(async () => ({ success: true })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      onMediaGroupsChanged: makeMediaGroupSubscription(),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    }
    ;(window as any).electronAPI = gapi
    setActivePinia(createPinia())
    GenericResourceView = (await import('../components/MyhubResourceView.vue')).default
  })

  async function mountGenericResourceView(pageConfig: any, resourceType: string) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
    })
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(GenericResourceView, {
      props: { pageConfig, resourceType },
      global: { plugins: [router, i18n as any], stubs: GRV_STUBS },
    })
    await flushPromises()
    return w
  }

  it('渲染 AppPageHeader（pageConfig 标题/描述/图标）', async () => {
    const w = await mountGenericResourceView(
      { id: 'videos', name: '电影', icon: 'icon:video', description: '可以管理电影等单一的视频' },
      'Video',
    )
    const titles = w.findAll('.app-page-header__title')
    expect(titles.length).toBe(1)
    expect(titles[0].text()).toBe('电影')
    expect(w.find('.app-page-header__desc').text()).toContain('电影')
    w.unmount()
  })

  it('使用 AdaptiveWorkspaceShell：左辅助区含 FilterSidebar，主区含 LibraryPageFrame', async () => {
    const w = await mountGenericResourceView(
      { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
      'Video',
    )
    expect(w.find('.adaptive-workspace-shell').exists()).toBe(true)
    const leftPanel = w.find('.adaptive-workspace-shell__panel--left')
    expect(leftPanel.exists()).toBe(true)
    expect(leftPanel.find('.filter-sidebar').exists()).toBe(true)
    // 主内容区：个人媒体库页框（library-page-frame）
    expect(w.find('.library-page-frame').exists()).toBe(true)
    // Round 5B-Fix 2：右侧资源详情已接入 #right slot → 右侧 toggle 显示（未选资源时右栏为空态提示）
    expect(w.find('.adaptive-workspace-shell__toggle--right').exists()).toBe(true)
    w.unmount()
  })

  it('host pressure overlays one panel without discarding desktop open preferences', async () => {
    const w = await mountGenericResourceView(
      { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' }, 'Video',
    )
    const shell = w.findComponent({ name: 'AdaptiveWorkspaceShell' })
    shell.vm.$emit('viewport-mode', 'desktop')
    shell.vm.$emit('update:host-width', 900)
    await flushPromises()
    shell.vm.$emit('update:rightOpen', true)
    await flushPromises()
    expect(shell.props('layoutPressure')).toBe(true)
    expect(shell.props('rightOpen')).toBe(true)
    expect(shell.props('leftOpen')).toBe(false)
    shell.vm.$emit('update:leftOpen', true)
    await flushPromises()
    expect(shell.props('leftOpen')).toBe(true)
    expect(shell.props('rightOpen')).toBe(false)
    shell.vm.$emit('update:host-width', 1600)
    await flushPromises()
    expect(shell.props('layoutPressure')).toBe(false)
    expect(shell.props('leftOpen')).toBe(true)
    expect(shell.props('rightOpen')).toBe(true)
    shell.vm.$emit('update:rightOpen', false)
    shell.vm.$emit('update:host-width', 680)
    await flushPromises()
    expect(shell.props('layoutPressure')).toBe(true)
    expect(shell.props('leftOpen')).toBe(false)
    expect(shell.props('rightOpen')).toBe(false)
    // Saved left-open is projected closed: the first actual toggle click must open it.
    const leftToggle = shell.get('.adaptive-workspace-shell__toggle--left')
    expect(leftToggle.attributes('aria-expanded')).toBe('false')
    const previousRequests = shell.emitted('update:leftOpen')?.length ?? 0
    await leftToggle.trigger('click')
    await flushPromises()
    expect(shell.emitted('update:leftOpen')?.length).toBe(previousRequests + 1)
    expect(shell.emitted('update:leftOpen')?.slice(-1)[0]).toEqual([true])
    expect(shell.props('leftOpen')).toBe(true)
    expect(shell.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    shell.vm.$emit('update:host-width', 1600)
    await flushPromises()
    expect(shell.props('leftOpen')).toBe(true)
    w.unmount()
  })

  it('动态资源页正式 UI 无 Emoji', async () => {
    const w = await mountGenericResourceView(
      { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
      'Video',
    )
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 4. App.vue 页头所有权：设置页与动态资源页
// ---------------------------------------------------------------------------
describe('Round 4C App.vue 页头所有权（设置页 + 动态资源页）', () => {
  let router: Router
  let wrapper: any

  async function setupAppShell() {
    vi.resetModules()
    const { readFileSync, existsSync, readdirSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const makeReadJsonFile = () =>
      async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
        const exact = resolve(process.cwd(), filePath)
        if (existsSync(exact)) return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
        const parts = filePath.split(/[\\/]/)
        const base = parts[parts.length - 1]
        const dir = parts.slice(0, -1).join('/')
        const absDir = resolve(process.cwd(), dir)
        if (existsSync(absDir)) {
          const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
          if (hit) return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
        }
        return { success: false, error: `nf:${filePath}` }
      }

    const api: Record<string, any> = {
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
      getScreenshotSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
      setScreenshotSettings: vi.fn().mockResolvedValue({ success: true }),
      setShowWindowShortcut: vi.fn().mockResolvedValue({ success: true }),
      getShowWindowShortcutStatus: vi.fn().mockResolvedValue({ enabled: false }),
      selectDirectory: vi.fn().mockResolvedValue({ success: false }),
      selectFile: vi.fn().mockResolvedValue({ success: false }),
      openFolder: vi.fn().mockResolvedValue({ success: false }),
      openExternal: vi.fn().mockResolvedValue({}),
      getLogicalDrivesInfo: vi.fn().mockResolvedValue({ success: true, drives: [] }),
      themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
      themePackagesGet: vi.fn().mockResolvedValue({ ok: false, error: 'theme.missing' }),
      getLanguage: vi.fn().mockReturnValue('zh-CN'),
      setLanguage: vi.fn(),
      platform: 'win32',
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
      onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
      recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
      sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
      searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
      mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onMediaGroupsChanged: makeMediaGroupSubscription(),
      openFileFolder: vi.fn().mockResolvedValue({ success: true }),
      openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
      mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
      resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\g.exe', binding: null }),
      launchGame: vi.fn().mockResolvedValue({ success: true }),
      activityAdd: vi.fn().mockResolvedValue({ ok: true, data: { id: 'a1' } }),
      favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
      favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
      onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
      categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
      categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
      categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
      categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
      categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
      sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [] }),
      categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
      categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
      categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
    }
    ;(window as any).electronAPI = api

    // App routes load real resource/settings views lazily. Prepare their cold
    // module graphs here too, so route assertions do not depend on suite order.
    await import('../pages/SettingsView.vue')
    await import('../components/MyhubResourceView.vue')
    const { default: App } = await import('../App.vue')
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

    const stub = { template: '<div class="stub-page" />' }
    const routes = [
      'home', 'search', 'settings', 'messages', 'help', 'games', 'images', 'videos', 'users',
    ].map((name) => ({
      path: name === 'home' ? '/' : `/${name}`,
      name,
      component: stub,
    }))
    router = createRouter({ history: createMemoryHistory(), routes })
    await router.push({ name: 'home' })
    await router.isReady()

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
    // Real resource routes need their own Pinia, not one left by another test.
    wrapper = mount(App, { global: { plugins: [router, i18n, createPinia()], stubs: STUBS } })
    await flushPromises()
    await vi.waitFor(() => {
      expect(wrapper.vm.pages.length).toBeGreaterThanOrEqual(10)
    }, { timeout: 5000, interval: 20 })
  }

  beforeEach(setupAppShell)

  it('设置页、动态资源页与 messages 不再显示全局页面标题；未迁移页（help）仍显示', async () => {
    const flush = async () => {
      await flushPromises()
      await flushPromises()
    }
    // home（stub，未迁移视图但迁移页之一）——此处 home 路由 stub 不渲染 AppPageHeader，
    // 仅验证 ownership 使全局页面标题区域被抑制
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)

    // settings（Round 4C 迁移）→ 无全局页面标题区域
    await router.push({ name: 'settings' })
    await flush()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)

    // 动态资源页 games（Round 4C 迁移）→ 无全局页面标题区域
    await router.push({ name: 'games' })
    await flush()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)

    // 动态资源页 videos → 无全局页面标题区域
    await router.push({ name: 'videos' })
    await flush()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)

    // messages（已迁移）→ 隐藏全局页面标题区域
    await router.push({ name: 'messages' })
    await flush()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(false)

    // help（未迁移）→ 仍显示全局页面标题区域
    await router.push({ name: 'help' })
    await flush()
    expect(wrapper.find('.grm-desktop-frame__page-header').exists()).toBe(true)
    wrapper.unmount()
  })
})
