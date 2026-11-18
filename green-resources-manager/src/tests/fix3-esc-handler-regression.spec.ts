/**
 * Fix3 定向回归测试：批量导入目标选择器的全局键盘监听冲突。
 *
 * 真实问题（Codex fix2-acceptance P1）：src/App.vue 的 document 级 keydown
 * 处理器（_batchImportEscHandler）不接收事件、不判断 event.key，只要 phase 为
 * 'selecting-target'，任何按键（Tab / Shift+Tab / 方向键 / 字母键…）都会调用
 * coordinator.close() 关闭弹窗，导致真实焦点循环无法工作。
 *
 * Fix2 测试为何未发现：fix2 集成测试发送 Tab 后立即断言焦点，没有等待 Vue 因
 * close() 触发的下一轮 DOM 更新，也没有在每次按键后断言 .batch-import-overlay
 * 仍存在，因此能在旧 DOM 尚未卸载时通过。
 *
 * 本文件（Fix3）：
 *   - 挂载真实 App.vue，并通过真实 coordinator（home-open-batch-import 事件）
 *     打开目标选择器；
 *   - 对 Tab / Shift+Tab / ArrowDown / Enter / Space / 字母 a 逐个发送按键，
 *     每次发送后都等待 Vue 完成响应式更新（vm.$nextTick + flushPromises），
 *     再断言 .batch-import-overlay 仍存在、phase 仍为 selecting-target、
 *     焦点仍在弹窗内部——不再检查旧 DOM；
 *   - 首尾 Tab/Shift+Tab 焦点回绕；
 *   - Escape 只关闭一次、close 只调用一次、焦点恢复到触发按钮；
 *   - 连续 打开→关闭→再次打开 不重复注册监听器；
 *   - 关闭后背景 inert/aria-hidden 完整恢复；
 *   - 打开期间背景不能通过 Tab 获得焦点。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    init: vi.fn(), toast: vi.fn(), native: vi.fn(), success: vi.fn(),
    error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  },
}))

const ROOT = process.cwd()

const STUBS: Record<string, any> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FilterSidebar: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub" />' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
  BatchImportDialog: { template: '<div class="stub" />' },
}

interface OwnedAppMount {
  host: HTMLElement
  wrapper: { unmount: () => void } | null
  released: boolean
}

const ownedAppMounts: OwnedAppMount[] = []

function releaseAppMount(record: OwnedAppMount) {
  if (record.released) return
  record.released = true
  try {
    record.wrapper?.unmount()
  } finally {
    record.host.remove()
    const index = ownedAppMounts.indexOf(record)
    if (index >= 0) ownedAppMounts.splice(index, 1)
  }
}

function unmountApp(wrapper: any) {
  const record = ownedAppMounts.find((candidate) => candidate.wrapper === wrapper)
  if (record) releaseAppMount(record)
  else wrapper.unmount()
}

function cleanupOwnedAppMounts() {
  let firstFailure: unknown
  let failed = false
  for (const record of [...ownedAppMounts].reverse()) {
    try {
      releaseAppMount(record)
    } catch (error) {
      if (!failed) firstFailure = error
      failed = true
    }
  }
  if (failed) throw firstFailure
}

let previousElectronApiDescriptor: PropertyDescriptor | undefined
let hasPreviousElectronApiDescriptor = false

function restoreElectronApiDescriptor() {
  if (!hasPreviousElectronApiDescriptor) return
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    delete (window as any).electronAPI
  }
  previousElectronApiDescriptor = undefined
  hasPreviousElectronApiDescriptor = false
}

function makeReadJsonFile() {
  return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
    const exact = resolve(ROOT, filePath)
    if (existsSync(exact)) return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
    const parts = filePath.split(/[\\/]/)
    const base = parts[parts.length - 1]
    const dir = parts.slice(0, -1).join('/')
    const absDir = resolve(ROOT, dir)
    if (existsSync(absDir)) {
      const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

function installElectronApi() {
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
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    searchTagReconcile: vi.fn().mockResolvedValue({ ok: true, data: { indexedRows: 0 } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null }),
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
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [{ tableName: 'games', rows: [] }] }),
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
  }
  ;(window as any).electronAPI = api
  return api
}

async function mountApp() {
  let mountRecord: OwnedAppMount | null = null
  let completed = false
  try {
    installElectronApi()
    vi.resetModules()
    const { default: App } = await import('../App.vue')
    const { createRouter, createMemoryHistory } = await import('vue-router')
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default

    setLanguage('zh-CN')

    const store = { data: { theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } } }
    vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => JSON.parse(JSON.stringify(store.data)))
    vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => { store.data = JSON.parse(JSON.stringify(s)); return true })
    vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 } as any)
    vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
    vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
    ;(saveManager as any).__resetSettingsSaveStateForTest?.()
    ;(appearanceManager as any).__resetForTest?.()
    vi.spyOn(window, 'setInterval').mockReturnValue(1 as any)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'home', component: { template: '<div class="home-stub" />' } }],
    })
    await router.push('/')
    await router.isReady()
    // Fix3：与真实 main.ts 引导一致安装 Pinia（目标分类选择会导航到真实动态资源
    // 路由并挂载 GenericResourceView，其 setup 使用 useGameRunningStore）
    const { createPinia } = await import('pinia')
    const pinia = createPinia()
    const host = document.createElement('div')
    document.body.appendChild(host)
    mountRecord = { host, wrapper: null, released: false }
    ownedAppMounts.push(mountRecord)
    const w = mount(App, {
      global: { plugins: [pinia, router, i18n], stubs: STUBS },
      attachTo: host,
    })
    mountRecord.wrapper = w
    await flushPromises()
    await vi.waitFor(() => {
      expect((w.vm as any).pages.length).toBeGreaterThanOrEqual(10)
    }, { timeout: 5000, interval: 20 })
    completed = true
    return w
  } finally {
    if (!completed) {
      try {
        if (mountRecord) releaseAppMount(mountRecord)
      } finally {
        restoreElectronApiDescriptor()
      }
    }
  }
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  hasPreviousElectronApiDescriptor = true
  installElectronApi()
})

afterEach(() => {
  try {
    cleanupOwnedAppMounts()
  } finally {
    try {
      vi.restoreAllMocks()
    } finally {
      restoreElectronApiDescriptor()
    }
  }
})

// ---- Fix3 集成辅助 ----

async function openSelector(w: any) {
  window.dispatchEvent(new CustomEvent('home-open-batch-import'))
  await vi.waitFor(() => {
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
  }, { timeout: 3000, interval: 10 })
  await flushPromises()
}

/** 每次发送按键后都必须等待 Vue 完成响应式更新，禁止检查旧 DOM。 */
async function waitVueUpdate(w: any) {
  await (w.vm as any).$nextTick()
  await flushPromises()
}

/** 在弹窗容器上派发按键（真实冒泡路径：container → overlay → document）。 */
function pressKeyOnContainer(w: any, key: string, opts: { shiftKey?: boolean } = {}) {
  const container = w.find('.batch-import-content').element as HTMLElement
  container.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: opts.shiftKey || false, bubbles: true, cancelable: true }))
}

function pressKeyOnDocument(key: string, opts: { shiftKey?: boolean } = {}) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: opts.shiftKey || false, bubbles: true, cancelable: true }))
}

function appRoot(w: any): HTMLElement {
  return w.element as HTMLElement
}

function backgroundElements(w: any): HTMLElement[] {
  return Array.from(appRoot(w).querySelectorAll<HTMLElement>([
    '.grm-desktop-frame__titlebar',
    '.grm-desktop-frame__header',
    '.grm-desktop-frame__navigation',
    'main.grm-desktop-frame__main',
  ].join(', ')))
}

function assertBackgroundRestored(w: any) {
  for (const el of backgroundElements(w)) {
    expect(el.hasAttribute('inert'), el.tagName + ' 不应残留 inert').toBe(false)
    expect(el.hasAttribute('aria-hidden'), el.tagName + ' 不应残留 aria-hidden').toBe(false)
  }
}

function findAppLeadingToggle(w: any): HTMLElement {
  const root = appRoot(w)
  const opener = root.querySelector('.grm-desktop-navigation-toggle') as HTMLElement | null
  if (!opener) throw new Error('缺少 .grm-desktop-navigation-toggle 背景按钮（测试夹具）')
  expect(root.querySelectorAll('.grm-desktop-navigation-toggle')).toHaveLength(1)
  expect(root.querySelectorAll('.grm-desktop-frame__titlebar')).toHaveLength(1)
  expect(opener.closest('.grm-desktop-tabs__leading')).not.toBeNull()
  expect(opener.closest('.grm-desktop-frame__titlebar')).not.toBeNull()
  expect(opener.closest('.grm-desktop-frame__header')).toBeNull()
  return opener
}

function focusOpener(w: any): HTMLElement {
  const opener = findAppLeadingToggle(w)
  opener.focus()
  expect(document.activeElement).toBe(opener)
  return opener
}

describe('Fix3：非 Escape 按键不得关闭批量导入目标选择器（真实 App.vue + coordinator）', () => {
  it('Tab / Shift+Tab / ArrowDown / Enter / Space / 字母 a：逐个发送并等待 Vue 更新后弹窗仍存在、phase 仍为 selecting-target、焦点仍在弹窗内', async () => {
    const w = await mountApp()
    await openSelector(w)

    const container = w.find('.batch-import-content')
    const cases: Array<{ key: string; shiftKey?: boolean }> = [
      { key: 'Tab' },
      { key: 'Tab', shiftKey: true },
      { key: 'ArrowDown' },
      { key: 'Enter' },
      { key: ' ' },
      { key: 'a' },
    ]

    for (const c of cases) {
      // 每次都从弹窗容器派发（无 Enter/Space 动作处理器，且真实冒泡到 document，
      // 直接命中 Fix3 修复的全局 keydown 处理器路径）
      pressKeyOnContainer(w, c.key, { shiftKey: c.shiftKey })
      await waitVueUpdate(w) // 关键：等 Vue 完成响应式更新，不检查旧 DOM

      expect(w.find('.batch-import-overlay').exists(), `按键 ${JSON.stringify(c.key)} 后弹窗应仍存在`).toBe(true)
      expect((w.vm as any).batchImportCoordinator.state.phase, `按键 ${JSON.stringify(c.key)} 后 phase 应仍为 selecting-target`).toBe('selecting-target')
      expect(container.element.contains(document.activeElement), `按键 ${JSON.stringify(c.key)} 后焦点应仍在弹窗内`).toBe(true)
    }
    unmountApp(w)
  })

  it('真实冒泡路径：Tab 在弹窗内循环且不关闭；背景不可通过 Tab 获得焦点', async () => {
    const w = await mountApp()
    await openSelector(w)

    const container = w.find('.batch-import-content')
    const items = w.findAll('.target-page-item').map(x => x.element as HTMLElement)
    const closeBtn = w.find('.batch-import__close-btn').element as HTMLElement
    expect(items.length).toBeGreaterThan(1)

    // 焦点在最后一个分类项上按 Tab → 回绕到第一个（关闭按钮）
    items[items.length - 1].focus()
    pressKeyOnContainer(w, 'Tab')
    await waitVueUpdate(w)
    expect(document.activeElement).toBe(closeBtn)
    expect(w.find('.batch-import-overlay').exists()).toBe(true)

    // 关闭按钮上 Shift+Tab → 回到最后一个
    pressKeyOnContainer(w, 'Tab', { shiftKey: true })
    await waitVueUpdate(w)
    expect(document.activeElement).toBe(items[items.length - 1])
    expect(w.find('.batch-import-overlay').exists()).toBe(true)

    // 连续 Tab 遍历始终在弹窗内，绝不落到背景
    for (let i = 0; i < items.length + 3; i++) {
      pressKeyOnContainer(w, 'Tab')
      await waitVueUpdate(w)
      expect(container.element.contains(document.activeElement)).toBe(true)
      expect(w.find('.batch-import-overlay').exists()).toBe(true)
    }

    // 背景按钮即使被程序化聚焦也会被 focusin 守卫拉回弹窗内
    const toggle = findAppLeadingToggle(w)
    toggle.focus()
    expect(container.element.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(toggle)
    unmountApp(w)
  })
})

describe('Fix3：Escape 单次关闭、close 只调用一次、焦点恢复', () => {
  it('Escape 关闭弹窗：等待 Vue 更新后弹窗消失、phase 离开 selecting-target、close 只调用一次、焦点恢复到触发按钮、背景完整恢复', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    const coordinator = (w.vm as any).batchImportCoordinator
    const closeSpy = vi.spyOn(coordinator, 'close')
    await openSelector(w)

    expect(closeSpy).not.toHaveBeenCalled()
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    expect(document.activeElement).not.toBe(opener) // 弹窗已获得焦点

    pressKeyOnDocument('Escape')
    await waitVueUpdate(w)

    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    expect(coordinator.state.phase).not.toBe('selecting-target')
    expect(closeSpy).toHaveBeenCalledTimes(1) // Escape 一次只能触发一次关闭
    expect(document.activeElement).toBe(opener) // 焦点恢复到打开弹窗的触发按钮
    assertBackgroundRestored(w)

    // 弹窗已关闭后再按 Escape：不得再次调用 close
    pressKeyOnDocument('Escape')
    await waitVueUpdate(w)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    unmountApp(w)
  })

  it('Escape 从弹窗容器真实冒泡路径也只关闭一次（单一可靠入口，无双重 close）', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    const coordinator = (w.vm as any).batchImportCoordinator
    const closeSpy = vi.spyOn(coordinator, 'close')
    await openSelector(w)

    pressKeyOnContainer(w, 'Escape')
    await waitVueUpdate(w)

    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(opener)
    assertBackgroundRestored(w)
    unmountApp(w)
  })
})

describe('Fix3：连续开关注不泄漏、背景恢复、卸载清理', () => {
  it('连续 打开→关闭→再次打开：监听器不重复注册（每次 Escape 只 close 一次），背景 inert/aria-hidden 不累积', async () => {
    const w = await mountApp()
    const coordinator = (w.vm as any).batchImportCoordinator
    const closeSpy = vi.spyOn(coordinator, 'close')

    for (let round = 1; round <= 2; round++) {
      await openSelector(w)
      expect(w.find('.batch-import-overlay').exists()).toBe(true)
      // 打开期间背景被隔离
      for (const el of backgroundElements(w)) {
        expect(el.hasAttribute('inert')).toBe(true)
        expect(el.getAttribute('aria-hidden')).toBe('true')
      }
      pressKeyOnDocument('Escape')
      await waitVueUpdate(w)
      expect(w.find('.batch-import-overlay').exists()).toBe(false)
      expect(closeSpy).toHaveBeenCalledTimes(round) // 每轮恰好一次，无重复注册
      assertBackgroundRestored(w)
    }
    // 关闭后 Tab 不再被任何监听器拦截
    const toggle = findAppLeadingToggle(w)
    toggle.focus()
    pressKeyOnDocument('Tab')
    await waitVueUpdate(w)
    expect(document.activeElement).toBe(toggle)
    unmountApp(w)
  })

  it('组件卸载时完成清理：无 inert / aria-hidden 残留', async () => {
    const w = await mountApp()
    await openSelector(w)
    const mainEl = appRoot(w).querySelector('main.grm-desktop-frame__main') as HTMLElement
    expect(mainEl.hasAttribute('inert')).toBe(true)
    unmountApp(w)
    expect(mainEl.hasAttribute('inert')).toBe(false)
    expect(mainEl.hasAttribute('aria-hidden')).toBe(false)
    expect(appRoot(w).querySelectorAll('[inert]').length).toBe(0)
  })
})
