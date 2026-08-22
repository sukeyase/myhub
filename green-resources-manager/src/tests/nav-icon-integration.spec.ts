/**
 * 第 21 阶段 Round 2A（含修复轮） — App.vue 主导航图标接入集成测试
 *
 * 挂载真实 App.vue（mock electronAPI + 真实 configs/pages/*.json + 真实 PageConfigManager），验证：
 * 1. 主导航使用 AppIcon（不再直接输出 item.icon / Emoji）
 * 2. 10 个资源分类使用规范图标键（icon:<key> 解析到 canonical key）
 * 3. footer 用户/设置 与批量导入入口使用 AppIcon
 * 4. sponsor/workshop/scraper 不进入导航
 * 5. 点击、展开、路由与 Round 3 行为不变
 * 6. 侧边栏/首页批量导入入口 → 真实数据流：10 个目标页 + 规范 AppIcon（不绕过入口）
 * 7. 点击目标页 → 进入既有导航链
 * 8. 目标选择弹窗四语言国际化（common.batchImport.selectTargetPage / common.close）
 * 9. 未知自定义分类图标 → placeholder，不回显未知 Emoji
 *
 * 隔离：mock saveManager + electronAPI；纯内存。禁止访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveIconKey } from '../utils/iconRegistry'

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

interface CatFixture {
  id: string
  kind: 'system' | 'custom'
  displayName: string
  icon: string
  color: string
  description: string
  allowedResourceTypes: string[]
  sortOrder: number
  isHidden: boolean
  version: number
  createdAt: string
  updatedAt: string
}

function installElectronApi(categories: CatFixture[] | null) {
  ;(window as any).electronAPI = {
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
    categoryList: vi.fn().mockResolvedValue(
      categories === null
        ? { ok: false, error: 'no-cats' }
        : { ok: true, data: { categories } },
    ),
    onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
  }
}

async function setupApp(categories: CatFixture[] | null = null, lang = 'zh-CN') {
  installElectronApi(categories)
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const { mount, flushPromises } = await import('@vue/test-utils')
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const co = await import('../composables/useBatchImportCoordinator')
  co.__resetCoordinatorForTest()

  setLanguage(lang)

  const store = new MemorySettingsStore()
  store.save({ theme: 'auto', backgroundImagePath: '' })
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
  const navNames = [
    'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
    'database', 'messages', 'help', 'changelog', 'users', 'settings',
    'games', 'images', 'anime-series', 'audio', 'novels', 'other',
    'single-image', 'software', 'videos', 'websites', 'category-detail',
  ]
  const routes = navNames.map((name) => ({
    path: name === 'home' ? '/' : `/${name}`,
    name,
    component: stub,
    props: true,
  }))
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push({ name: 'home' })
  await router.isReady()

  const w = mount(App, { global: { plugins: [router, i18n], stubs: STUBS } })
  await flushPromises()

  return { w, router, saveManager, appearanceManager }
}

async function waitForPages(w: any, min = 10, timeout = 5000) {
  await vi.waitFor(() => {
    expect(w.vm.pages.length).toBeGreaterThanOrEqual(min)
  }, { timeout, interval: 20 })
}

function iconKeyFromElement(el: any): string | undefined {
  const fallback = el.find('svg.app-icon')
  if (fallback.exists()) return fallback.attributes('data-icon-key')

  const image = el.find('img.adaptive-theme-icon__asset')
  if (!image.exists()) return undefined
  const src = image.attributes('src')
  try {
    const url = new URL(src, window.location.href)
    if (url.origin !== window.location.origin) return undefined
    return url.pathname.match(/^\/themes\/[abd]\/icons\/(?:core\/|future\/|compact\/|decorated\/)?([a-z0-9-]+)\.svg$/)?.[1]
  } catch {
    return undefined
  }
}

function iconKeys(root: any): string[] {
  const themed = root.findAll('.adaptive-theme-icon').map(iconKeyFromElement).filter(Boolean) as string[]
  const directFallbacks = root.findAll('svg.app-icon')
    .filter((svg: any) => !svg.element.closest('.adaptive-theme-icon'))
    .map((svg: any) => svg.attributes('data-icon-key'))
    .filter(Boolean)
  return [...themed, ...directFallbacks]
}

function expectOnlyLocalThemeAssets(root: any) {
  for (const image of root.findAll('img.adaptive-theme-icon__asset')) {
    const url = new URL(image.attributes('src'), window.location.href)
    expect(url.origin).toBe(window.location.origin)
    expect(url.pathname).toMatch(/^\/themes\/[abd]\/icons\/(?:core\/|future\/|compact\/|decorated\/)?[a-z0-9-]+\.svg$/)
    expect(image.attributes('src')).not.toMatch(/^(?:data|javascript):/i)
  }
}

function sidebarIcons(w: any): string[] {
  return iconKeys(w.find('nav.sidebar'))
}

function navItemByText(w: any, text: string) {
  const items = w.find('nav.sidebar').findAll('.nav-item')
  return items.find((el: any) => el.text().includes(text))
}

/** 按 AppIcon 图标键查找导航项（语言无关） */
function navItemByIcon(w: any, iconKey: string) {
  return w.find('nav.sidebar').findAll('.nav-item').find((el: any) =>
    iconKeys(el).includes(iconKey),
  )
}

const CANONICAL_KEYS = ['game', 'software', 'manga', 'single-image', 'video', 'anime', 'novel', 'website', 'audio', 'other']

/** 点击真实侧边栏「批量导入」入口（按 import 图标键定位，语言无关），等待目标选择阶段 */
async function openTargetPicker(w: any) {
  const batchItem = navItemByIcon(w, 'import')
  expect(batchItem, '侧边栏应包含批量导入入口').toBeTruthy()
  await batchItem.trigger('click')
  await vi.waitFor(() => {
    expect((w.vm as any).batchImportCoordinator.state.phase).toBe('selecting-target')
  }, { timeout: 3000, interval: 20 })
}

/** 断言目标选择界面完整状态：10 个目标页 + 规范 AppIcon + 关闭按钮 */
function assertFullTargetPicker(w: any) {
  const co = (w.vm as any).batchImportCoordinator
  expect(co.state.phase).toBe('selecting-target')
  // 目标页数量 = 10（仅真实未隐藏资源页面）
  expect(co.state.availablePages.length).toBe(10)
  const overlay = w.find('.batch-import-overlay')
  expect(overlay.exists()).toBe(true)
  // 目标按钮数量 = 10
  expect(overlay.findAll('.target-page-item').length).toBe(10)
  // 10 个规范 AppIcon 真实渲染
  const keys = iconKeys(overlay)
  for (const k of CANONICAL_KEYS) {
    expect(keys, `目标页缺少 ${k}`).toContain(k)
  }
  expectOnlyLocalThemeAssets(overlay)
  // 关闭按钮 AppIcon close
  expect(keys).toContain('close')
  // 无 Emoji
  expect(EMOJI_RE.test(overlay.html())).toBe(false)
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('nav-icon-integration — App.vue 主导航', () => {
  it('主导航使用 AppIcon，且 10 个资源分类使用规范图标键', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    const keys = sidebarIcons(w)
    // 10 个规范分类键全部出现（icon:<key> 解析到 canonical key）
    const canonical = ['game', 'software', 'manga', 'single-image', 'video', 'anime', 'novel', 'website', 'audio', 'other']
    for (const k of canonical) {
      expect(keys, `缺少分类图标键 ${k}`).toContain(k)
    }
    // 一级导航键
    expect(keys).toContain('home')
    expect(keys).toContain('search')
    // 子菜单渲染的是 svg.app-icon（无 Emoji 文本回显）
    const navHtml = w.find('nav.sidebar').html()
    expect(EMOJI_RE.test(navHtml)).toBe(false)
    expectOnlyLocalThemeAssets(w.find('nav.sidebar'))
    w.unmount()
  })

  it('footer 用户/设置 与批量导入入口使用 AppIcon', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    const footer = w.find('nav.sidebar .nav-footer')
    const footerKeys = iconKeys(footer)
    expect(footerKeys).toContain('user')
    expect(footerKeys).toContain('settings')

    // 批量导入一级入口（navGroups action=batch-import）使用 import 图标
    const batchItem = navItemByText(w, '批量导入')
    expect(batchItem).toBeTruthy()
    expect(iconKeys(batchItem)).toContain('import')
    w.unmount()
  })

  it('sponsor/workshop/scraper 不进入导航', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    const navText = w.find('nav.sidebar').text()
    expect(navText).not.toContain('赞助')
    expect(navText).not.toContain('创意工坊')
    expect(navText).not.toContain('刮削库')
    const keys = sidebarIcons(w)
    expect(keys).not.toContain('sponsor')
    expect(keys).not.toContain('workshop')
    w.unmount()
  })

  it('点击导航项 → 真实路由跳转（Round 3 行为不变）', async () => {
    const { w, router } = await setupApp(null)
    await waitForPages(w)

    const searchItem = navItemByText(w, '搜索')
    expect(searchItem).toBeTruthy()
    await searchItem.trigger('click')
    await router.isReady()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('search')
    }, { timeout: 3000, interval: 20 })
    w.unmount()
  })

  it('主页子菜单展开/折叠箭头行为不变', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    const submenu = w.find('nav.sidebar .nav-submenu')
    const arrow = w.find('nav.sidebar .nav-arrow')
    expect(submenu.classes()).toContain('expanded') // 默认展开
    await arrow.trigger('click')
    expect(submenu.classes()).not.toContain('expanded')
    await arrow.trigger('click')
    expect(submenu.classes()).toContain('expanded')
    w.unmount()
  })

  it('侧边栏批量导入入口 → 真实数据流：10 个目标页 + 规范 AppIcon', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    await openTargetPicker(w)
    assertFullTargetPicker(w)
    w.unmount()
  })

  it('首页 home-open-batch-import 事件 → 真实数据流：10 个目标页 + 规范 AppIcon', async () => {
    const { w } = await setupApp(null)
    await waitForPages(w)

    // 触发真实首页快捷入口事件
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect((w.vm as any).batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 20 })

    assertFullTargetPicker(w)
    w.unmount()
  })

  it('点击目标页 → 进入既有导航/扫描链（coordinator 阶段推进 + navigateTo 触发）', async () => {
    const { w, router } = await setupApp(null)
    await waitForPages(w)

    await openTargetPicker(w)
    const overlay = w.find('.batch-import-overlay')
    const targetItems = overlay.findAll('.target-page-item')
    expect(targetItems.length).toBe(10)

    // 拦截 router.push：断言 navigateTo 链被正确触发（GenericResourceView 无法在 happy-dom 完整挂载，
    // 由既有固定路由跳转测试覆盖 vue-router 端到端；此处验证 coordinator → navigateTo 的接线）
    const pushSpy = vi.spyOn(router, 'push').mockResolvedValue(undefined as never)

    // 点击「游戏」目标（按规范图标键定位，语言无关）
    const gameItem = targetItems.find((el: any) =>
      iconKeys(el).includes('game'),
    )
    expect(gameItem, '目标列表应包含游戏').toBeTruthy()
    await gameItem.trigger('click')

    // coordinator 进入 navigating-to-target 且锁定目标页
    await vi.waitFor(() => {
      const co = (w.vm as any).batchImportCoordinator.state
      expect(co.phase).toBe('navigating-to-target')
      expect(co.targetPageId).toBe('games')
    }, { timeout: 3000, interval: 20 })
    // navigateTo → router.push({ name: 'games' })
    await vi.waitFor(() => {
      expect(pushSpy).toHaveBeenCalledWith({ name: 'games' })
    }, { timeout: 3000, interval: 20 })

    // 清理 waiter 定时器（未注册 context，等待器 15s 超时前手动释放）
    ;(w.vm as any).batchImportCoordinator.close()
    pushSpy.mockRestore()
    w.unmount()
  })

  it('目标选择弹窗国际化：四语言提示与关闭按钮（无 missing-key warning）', async () => {
    const langs = ['zh-CN', 'zh-TW', 'ja', 'en'] as const
    const commons = {
      'zh-CN': await import('../locales/zh-CN/common.json'),
      'zh-TW': await import('../locales/zh-TW/common.json'),
      'ja': await import('../locales/ja/common.json'),
      'en': await import('../locales/en/common.json'),
    }
    for (const lang of langs) {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { w } = await setupApp(null, lang)
      await waitForPages(w)
      await openTargetPicker(w)

      const overlay = w.find('.batch-import-overlay')
      const hint = overlay.text()
      const c = (commons[lang] as any).default ?? (commons[lang] as any)
      expect(hint, `${lang} 目标提示文案`).toContain(c.batchImport.selectTargetPage)
      const closeBtn = overlay.find('.batch-import__close-btn')
      expect(closeBtn.attributes('aria-label'), `${lang} 关闭按钮名称`).toBe(c.close)
      // 不得出现 vue-i18n missing-key warning
      const missingWarnings = warnSpy.mock.calls.filter((call) =>
        String(call[0]).toLowerCase().includes('intlify') ||
        String(call[0]).toLowerCase().includes('missing'),
      )
      expect(missingWarnings, `${lang} 出现 missing-key warning: ${JSON.stringify(missingWarnings)}`).toEqual([])
      warnSpy.mockRestore()
      w.unmount()
    }
  })

  it('未知自定义分类图标 → placeholder，不回显未知 Emoji', async () => {
    const cats: CatFixture[] = [
      {
        id: 'custom-1-abc12345', kind: 'custom', displayName: '自定义喵',
        icon: '🚀', color: '', description: '', allowedResourceTypes: [],
        sortOrder: 50, isHidden: false, version: 1, createdAt: 't', updatedAt: 't',
      },
    ]
    const { w } = await setupApp(cats)
    await waitForPages(w)

    // 等待自定义分类项出现
    await vi.waitFor(() => {
      const item = navItemByText(w, '自定义喵')
      expect(item).toBeTruthy()
    }, { timeout: 5000, interval: 20 })

    const customItem = navItemByText(w, '自定义喵')
    // 解析为 placeholder
    expect(resolveIconKey('🚀')).toBe('placeholder')
    expect(iconKeys(customItem)).toContain('placeholder')
    // 不回显未知 Emoji
    const navHtml = w.find('nav.sidebar').html()
    expect(navHtml).not.toContain('🚀')
    expect(EMOJI_RE.test(customItem.html())).toBe(false)
    w.unmount()
  })
})
