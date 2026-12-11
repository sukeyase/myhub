/**
 * Fix2 定向测试：批量导入“目标分类选择”覆盖层的模态焦点约束与背景隔离。
 *
 * 真实问题（Codex ACCEPT-005）：选择器打开并聚焦 dialog 后，按一次 Shift+Tab
 * 焦点逃到应用根文档；背景导航和主内容仍留在辅助技术可访问树。Fix1 只实现了
 * 打开聚焦/关闭恢复，没有 Tab/Shift+Tab 焦点循环，也没有 inert/背景隔离。
 *
 * 本文件覆盖（全部使用真实 App.vue + useBatchImportCoordinator 行为，不复制
 * 生产逻辑伪造）：
 *   1. 打开后焦点位于弹窗内部；
 *   2. 第一个元素 Shift+Tab 循环到最后一个、最后一个 Tab 回到第一个、中间
 *      元素正常前后移动；
 *   3. 弹窗打开时背景可聚焦按钮无法获得焦点（focusin 行为守卫）；
 *   4. 背景兄弟区域获得 inert + aria-hidden，弹窗自身与 #app 不受影响；
 *   5. ESC / 遮罩 / 关闭按钮等真实关闭路径恢复背景与焦点；选择目标后转入
 *      扫描时仍保持同一模态会话，直到真实关闭才恢复入口；
 *   6. 连续打开关闭两次不残留监听器 / inert / aria-hidden；快速 开→关
 *      （nextTick 前）不激活残留约束；
 *   7. 组件卸载时恢复背景；
 *   8. 动态目标分类列表变化后焦点循环实时重算，不命中失效节点；
 *   9. 既有居中 / 滚动 / 44×44 / 无横向滚动 SCSS 契约不回归。
 * 自定义分类 Fix1 测试（fix1-category-create-chain.spec.ts）由验证命令单独
 * 运行，本文件不重复。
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

const ownedFixtureNodes = new Set<HTMLElement>()

function appendOwnedFixtureNode<T extends HTMLElement>(node: T): T {
  document.body.appendChild(node)
  ownedFixtureNodes.add(node)
  return node
}

function cleanupOwnedFixtureNodes() {
  for (const node of ownedFixtureNodes) node.remove()
  ownedFixtureNodes.clear()
}

// ============================================================================
// 工具层单测：modalFocus.ts（无 DOM 依赖的纯行为，先于 App 集成验证）
// ============================================================================
import {
  isFocusable,
  getFocusableElements,
  activateFocusTrap,
  isolateBackground,
} from '../utils/modalFocus'

describe('Fix2：modalFocus 工具 —— 可聚焦元素收集', () => {
  function buildScope() {
    const scope = document.createElement('div')
    scope.innerHTML = [
      '<button id="ok1">可见按钮</button>',
      '<button id="hidden" style="display:none">隐藏按钮</button>',
      '<button id="disabled" disabled>禁用按钮</button>',
      '<button id="tabneg" tabindex="-1">tabindex=-1</button>',
      '<a id="link" href="#x">链接</a>',
      '<div id="rolebtn" role="button" tabindex="0">role=button</div>',
      '<input id="text" type="text" />',
      '<input id="hiddenInput" type="hidden" />',
    ].join('')
    return appendOwnedFixtureNode(scope)
  }

  afterEach(cleanupOwnedFixtureNodes)

  it('isFocusable / getFocusableElements 排除 disabled、tabindex=-1、隐藏与不可见元素', () => {
    const scope = buildScope()
    const ok1 = scope.querySelector('#ok1') as HTMLElement
    const hidden = scope.querySelector('#hidden') as HTMLElement
    const disabled = scope.querySelector('#disabled') as HTMLElement
    const tabneg = scope.querySelector('#tabneg') as HTMLElement
    const link = scope.querySelector('#link') as HTMLElement
    const rolebtn = scope.querySelector('#rolebtn') as HTMLElement
    const text = scope.querySelector('#text') as HTMLElement
    const hiddenInput = scope.querySelector('#hiddenInput') as HTMLElement

    expect(isFocusable(ok1)).toBe(true)
    expect(isFocusable(link)).toBe(true)
    expect(isFocusable(rolebtn)).toBe(true)
    expect(isFocusable(text)).toBe(true)
    expect(isFocusable(hidden)).toBe(false)
    expect(isFocusable(disabled)).toBe(false)
    expect(isFocusable(tabneg)).toBe(false)
    expect(isFocusable(hiddenInput)).toBe(false)

    const list = getFocusableElements(scope).map(el => el.id)
    expect(list).toEqual(['ok1', 'link', 'rolebtn', 'text'])
  })

  it('inert 祖先内的元素不视为可聚焦（配合背景隔离的行为依据）', () => {
    const scope = document.createElement('div')
    scope.innerHTML = '<div id="bg" inert><button id="inside">背景按钮</button></div>'
    appendOwnedFixtureNode(scope)
    const inside = scope.querySelector('#inside') as HTMLElement
    expect(isFocusable(inside)).toBe(false)
  })
})

describe('Fix2：modalFocus 工具 —— 焦点循环', () => {
  function buildTrapScope() {
    const container = document.createElement('div')
    container.tabIndex = -1
    container.innerHTML = [
      '<button id="first">关闭</button>',
      '<button id="mid">中间</button>',
      '<button id="last">最后</button>',
    ].join('')
    return appendOwnedFixtureNode(container)
  }

  afterEach(cleanupOwnedFixtureNodes)

  function pressTab(shift = false) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }))
  }

  it('Tab 从最后一个回到第一个；Shift+Tab 从第一个回到最后一个；中间正常前后移动', () => {
    const container = buildTrapScope()
    const deactivate = activateFocusTrap({ container, initialFocus: container })
    const first = container.querySelector('#first') as HTMLElement
    const mid = container.querySelector('#mid') as HTMLElement
    const last = container.querySelector('#last') as HTMLElement

    expect(document.activeElement).toBe(container) // 初始焦点在容器内
    pressTab()
    expect(document.activeElement).toBe(first)
    pressTab()
    expect(document.activeElement).toBe(mid)
    pressTab()
    expect(document.activeElement).toBe(last)
    pressTab() // 最后一个 Tab → 回到第一个
    expect(document.activeElement).toBe(first)
    pressTab(true) // 第一个 Shift+Tab → 回到最后一个
    expect(document.activeElement).toBe(last)
    pressTab(true)
    expect(document.activeElement).toBe(mid)
    pressTab(true)
    expect(document.activeElement).toBe(first)
    deactivate()
  })

  it('没有可交互元素时 Tab 保持焦点在容器，不进入背景', () => {
    const container = document.createElement('div')
    container.tabIndex = -1
    container.innerHTML = '<p>暂时没有按钮</p>'
    appendOwnedFixtureNode(container)
    const deactivate = activateFocusTrap({ container, initialFocus: container })
    expect(document.activeElement).toBe(container)
    pressTab()
    expect(document.activeElement).toBe(container)
    pressTab(true)
    expect(document.activeElement).toBe(container)
    deactivate()
  })

  it('停用后不再拦截 Tab（不会在 document 上永久拦截），且监听器以原函数引用移除', () => {
    const container = buildTrapScope()
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const deactivate = activateFocusTrap({ container, initialFocus: container })

    const keydownAdds = addSpy.mock.calls.filter(c => c[0] === 'keydown')
    const focusinAdds = addSpy.mock.calls.filter(c => c[0] === 'focusin')
    expect(keydownAdds.length).toBeGreaterThan(0)
    expect(focusinAdds.length).toBeGreaterThan(0)

    deactivate()

    const keydownRemoves = removeSpy.mock.calls.filter(c => c[0] === 'keydown')
    const focusinRemoves = removeSpy.mock.calls.filter(c => c[0] === 'focusin')
    expect(keydownRemoves.length).toBe(1)
    expect(focusinRemoves.length).toBe(1)
    // 必须使用原函数引用移除（而不是匿名新函数）
    expect(keydownRemoves[0][1]).toBe(keydownAdds[0][1])
    expect(focusinRemoves[0][1]).toBe(focusinAdds[0][1])

    // 停用后 Tab 不再移动焦点
    const first = container.querySelector('#first') as HTMLElement
    first.focus()
    pressTab()
    expect(document.activeElement).toBe(first) // 未被拦截
  })

  it('focusin 守卫：弹窗打开期间试图聚焦背景元素会被拉回弹窗内（行为级隔离）', () => {
    const container = buildTrapScope()
    const bgBtn = document.createElement('button')
    bgBtn.id = 'bg-btn'
    appendOwnedFixtureNode(bgBtn)
    const deactivate = activateFocusTrap({ container, initialFocus: container })
    const first = container.querySelector('#first') as HTMLElement

    bgBtn.focus()
    expect(document.activeElement).not.toBe(bgBtn)
    expect(container.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(first)

    deactivate()
    bgBtn.focus() // 停用后允许背景聚焦
    expect(document.activeElement).toBe(bgBtn)
  })
})

describe('Fix2：modalFocus 工具 —— 背景隔离与精确恢复', () => {
  afterEach(cleanupOwnedFixtureNodes)

  it('只隔离弹窗兄弟节点（含既有 aria-hidden/inert 原值精确恢复），不动 #app 与弹窗祖先', () => {
    const app = document.createElement('div')
    app.innerHTML = [
      '<div id="app">',
      '  <div id="sibling-plain"><button>背景按钮</button></div>',
      '  <div id="sibling-false" aria-hidden="false"></div>',
      '  <div id="sibling-custom" aria-hidden="old-value"></div>',
      '  <div id="sibling-inert" inert></div>',
      '  <div id="modal-host"><div id="modal-el" tabindex="-1">弹窗</div></div>',
      '</div>',
    ].join('')
    const appRoot = app.querySelector('#app') as HTMLElement
    appendOwnedFixtureNode(app)
    const modal = app.querySelector('#modal-el') as HTMLElement

    const restore = isolateBackground({ modalElement: modal, root: appRoot })

    const plain = app.querySelector('#sibling-plain') as HTMLElement
    const falseEl = app.querySelector('#sibling-false') as HTMLElement
    const custom = app.querySelector('#sibling-custom') as HTMLElement
    const inertEl = app.querySelector('#sibling-inert') as HTMLElement
    const host = app.querySelector('#modal-host') as HTMLElement

    expect(plain.hasAttribute('inert')).toBe(true)
    expect(plain.getAttribute('aria-hidden')).toBe('true')
    expect(falseEl.hasAttribute('inert')).toBe(true)
    expect(falseEl.getAttribute('aria-hidden')).toBe('true')
    expect(custom.hasAttribute('inert')).toBe(true)
    expect(custom.getAttribute('aria-hidden')).toBe('true')
    expect(inertEl.hasAttribute('inert')).toBe(true) // 原本就有 inert → 保持
    expect(inertEl.getAttribute('aria-hidden')).toBe('true')
    // 弹窗自身与包含弹窗的祖先不隔离
    expect(modal.hasAttribute('inert')).toBe(false)
    expect(modal.hasAttribute('aria-hidden')).toBe(false)
    expect(host.hasAttribute('inert')).toBe(false)
    expect(host.hasAttribute('aria-hidden')).toBe(false)
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(appRoot.hasAttribute('aria-hidden')).toBe(false)

    restore()

    expect(plain.hasAttribute('inert')).toBe(false)
    expect(plain.hasAttribute('aria-hidden')).toBe(false)
    expect(falseEl.getAttribute('aria-hidden')).toBe('false') // 恢复原值
    expect(custom.getAttribute('aria-hidden')).toBe('old-value') // 恢复原值
    expect(inertEl.hasAttribute('inert')).toBe(true) // 原有 inert 不被错误删除
    expect(inertEl.hasAttribute('aria-hidden')).toBe(false)
    expect(modal.hasAttribute('inert')).toBe(false)
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('恢复函数幂等：重复调用不产生额外副作用', () => {
    const app = document.createElement('div')
    app.innerHTML = '<div id="app"><div id="s"><button>b</button></div><div id="m" tabindex="-1">m</div></div>'
    appendOwnedFixtureNode(app)
    const appRoot = app.querySelector('#app') as HTMLElement
    const modal = app.querySelector('#m') as HTMLElement
    const restore = isolateBackground({ modalElement: modal, root: appRoot })
    restore()
    restore()
    const s = app.querySelector('#s') as HTMLElement
    expect(s.hasAttribute('inert')).toBe(false)
    expect(s.hasAttribute('aria-hidden')).toBe(false)
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })
})

// ============================================================================
// App.vue + coordinator 集成（真实行为）
// ============================================================================

const STUBS: Record<string, any> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FilterSidebar: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub notification-stub"><button type="button">关闭通知</button></div>' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
}

interface OwnedAppMount {
  host: HTMLElement
  wrapper: { unmount: () => void } | null
  released: boolean
}

const ownedAppMounts: OwnedAppMount[] = []

const batchImportFocusHandoffProbe: {
  sequence: number
  phaseReader: (() => string | null) | null
  events: Array<Record<string, unknown>>
} = { sequence: 0, phaseReader: null, events: [] }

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
    const { defineComponent, onMounted, ref } = await import('vue')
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
    // Fix3：与真实 main.ts 引导一致安装 Pinia——目标分类选择测试会导航到真实动态
    // 资源路由并挂载 GenericResourceView（setup 使用 useGameRunningStore）；缺少
    // Pinia 会抛 getActivePinia() 错误并产生未处理拒绝（全量运行 Unhandled Errors）。
    const { createPinia } = await import('pinia')
    const pinia = createPinia()
    const BatchImportDialogFocusStub = defineComponent({
      name: 'BatchImportDialog',
      setup(_props, { expose }) {
        const dialogContainer = ref<HTMLElement | null>(null)
        const describeElement = (value: unknown) => {
          if (!(value instanceof HTMLElement)) {
            return value == null ? null : { type: Object.prototype.toString.call(value) }
          }
          const inert = value.closest<HTMLElement>('[inert]')
          const hidden = value.closest<HTMLElement>('[aria-hidden="true"]')
          return {
            tag: value.tagName,
            id: value.id,
            className: value.className,
            role: value.getAttribute('role'),
            isConnected: value.isConnected,
            inertAncestor: inert ? { tag: inert.tagName, className: inert.className } : null,
            ariaHiddenAncestor: hidden ? { tag: hidden.tagName, className: hidden.className } : null,
          }
        }
        const record = (event: string) => {
          batchImportFocusHandoffProbe.events.push({
            sequence: ++batchImportFocusHandoffProbe.sequence,
            event,
            phase: batchImportFocusHandoffProbe.phaseReader?.() ?? null,
            container: describeElement(dialogContainer.value),
            activeElement: describeElement(document.activeElement),
          })
        }
        const setDialogContainer = (element: Element | null) => {
          dialogContainer.value = element instanceof HTMLElement ? element : null
          record('dialog-root-ref-set')
        }
        onMounted(() => record('dialog-stub-mounted'))
        expose({
          get dialogContainer() {
            record('shared-dialog-container-read')
            return dialogContainer.value
          },
        })
        return { setDialogContainer }
      },
      template: '<div :ref="setDialogContainer" class="batch-import-content" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="batch-import-focus-stub-title"><h3 id="batch-import-focus-stub-title">批量导入</h3></div>',
    })
    const appStubs = { ...STUBS, BatchImportDialog: BatchImportDialogFocusStub }
    const host = document.createElement('div')
    document.body.appendChild(host)
    mountRecord = { host, wrapper: null, released: false }
    ownedAppMounts.push(mountRecord)
    const w = mount(App, {
      global: { plugins: [pinia, router, i18n], stubs: appStubs },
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
    try {
      cleanupOwnedAppMounts()
    }
    finally {
      try {
        vi.restoreAllMocks()
      } finally {
        try {
          restoreElectronApiDescriptor()
        } finally {
          cleanupOwnedFixtureNodes()
        }
      }
    }
  } finally {
    batchImportFocusHandoffProbe.phaseReader = null
    batchImportFocusHandoffProbe.events.length = 0
    batchImportFocusHandoffProbe.sequence = 0
  }
})

// ---- 集成辅助 ----
function pressTab(shift = false) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }))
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

function assertBackgroundIsolated(w: any) {
  const els = backgroundElements(w)
  expect(els.length).toBeGreaterThan(0)
  for (const el of els) {
    expect(el.hasAttribute('inert'), '背景节点 ' + el.tagName + ' 应有 inert').toBe(true)
    expect(el.getAttribute('aria-hidden'), '背景节点 ' + el.tagName + ' 应 aria-hidden=true').toBe('true')
  }
  const overlay = appRoot(w).querySelector('.batch-import-overlay')
  expect(overlay?.hasAttribute('inert')).toBeFalsy()
  expect(overlay?.getAttribute('aria-hidden')).not.toBe('true')
  expect(appRoot(w).hasAttribute('inert')).toBeFalsy()
}

function assertBackgroundRestored(w: any) {
  const els = backgroundElements(w)
  for (const el of els) {
    expect(el.hasAttribute('inert'), el.tagName + ' 不应残留 inert').toBe(false)
    expect(el.hasAttribute('aria-hidden'), el.tagName + ' 不应残留 aria-hidden').toBe(false)
  }
  expect(appRoot(w).hasAttribute('inert')).toBeFalsy()
}

async function openSelector(w: any) {
  window.dispatchEvent(new CustomEvent('home-open-batch-import'))
  await vi.waitFor(() => {
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
  }, { timeout: 3000, interval: 10 })
  await flushPromises()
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

describe('Fix2：批量导入目标选择器 —— 打开焦点与 Tab 循环（真实 App.vue）', () => {
  it('打开后焦点位于弹窗内部；第一个 Shift+Tab 回到最后、最后一个 Tab 回到第一个、中间正常移动', async () => {
    const w = await mountApp()
    await openSelector(w)

    const content = w.find('.batch-import-content')
    expect(document.activeElement).toBe(content.element) // 焦点在 dialog 容器内（Fix1 契约保持）

    const closeBtn = w.find('.batch-import__close-btn').element as HTMLElement
    const items = w.findAll('.target-page-item').map(x => x.element as HTMLElement)
    expect(items.length).toBeGreaterThan(2)

    closeBtn.focus()
    pressTab(true) // 第一个可交互元素 Shift+Tab → 最后一个
    expect(document.activeElement).toBe(items[items.length - 1])

    pressTab(true)
    expect(document.activeElement).toBe(items[items.length - 2]) // 中间向后

    const mid = items[Math.floor(items.length / 2)]
    mid.focus()
    pressTab()
    expect(document.activeElement).toBe(items[Math.floor(items.length / 2) + 1]) // 中间向前

    items[items.length - 1].focus()
    pressTab() // 最后一个 Tab → 回到第一个
    expect(document.activeElement).toBe(closeBtn)

    // 关闭路径不残留
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    assertBackgroundRestored(w)
    unmountApp(w)
  })

  it('弹窗打开时背景可聚焦按钮无法获得焦点（focusin 行为守卫 + inert）', async () => {
    const w = await mountApp()
    await openSelector(w)
    const toggle = findAppLeadingToggle(w)
    const titlebar = toggle.closest('.grm-desktop-frame__titlebar') as HTMLElement
    expect(titlebar.hasAttribute('inert')).toBe(true) // 实际承载 leading toggle 的标题栏被隔离
    expect(titlebar.getAttribute('aria-hidden')).toBe('true')

    toggle.focus() // 直接程序化聚焦背景按钮
    const content = w.find('.batch-import-content')
    expect(document.activeElement).not.toBe(toggle)
    expect(content.element.contains(document.activeElement)).toBe(true)

    const notificationButton = appRoot(w).querySelector('.notification-stub button') as HTMLButtonElement | null
    expect(notificationButton).not.toBeNull()
    notificationButton?.focus()
    expect(document.activeElement).not.toBe(notificationButton)
    expect(content.element.contains(document.activeElement)).toBe(true)

    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    unmountApp(w)
  })

  it('弹窗打开时背景兄弟区域获得 inert + aria-hidden；弹窗自身与 #app 不受影响', async () => {
    const w = await mountApp()
    await openSelector(w)
    assertBackgroundIsolated(w)
    // 关闭后完整恢复
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    assertBackgroundRestored(w)
    unmountApp(w)
  })

  it('动态目标分类列表变化后焦点循环实时重算，不命中失效节点', async () => {
    const w = await mountApp()
    await openSelector(w)

    const state = (w.vm as any).batchImportCoordinator.state
    expect(state.availablePages.length).toBeGreaterThan(0)
    const oldFirst = w.findAll('.target-page-item')[0].element as HTMLElement
    const oldCount = w.findAll('.target-page-item').length

    // 动态替换分类列表（真实 coordinator state，触发 v-for 重渲染）
    state.availablePages = [
      { id: 'games', name: '动态一', icon: 'game', resourceTypes: ['Game'] },
      { id: 'novels', name: '动态二', icon: 'book', resourceTypes: ['Novel'] },
    ]
    await (w.vm as any).$nextTick()
    await flushPromises()

    const items = w.findAll('.target-page-item').map(x => x.element as HTMLElement)
    expect(items.length).toBe(2)
    expect(oldCount).toBeGreaterThan(2)
    expect(oldFirst.isConnected).toBe(false) // 旧节点已失效

    const content = w.find('.batch-import-content').element as HTMLElement
    const closeBtn = w.find('.batch-import__close-btn').element as HTMLElement
    const smartButtons = w.findAll('.global-batch-import__smart-button').map(x => x.element as HTMLElement)
    const sourceButtons = w.findAll('.global-batch-import__source-switch button').map(x => x.element as HTMLElement)
    const focusables = getFocusableElements(content)
    expect(smartButtons).toHaveLength(2)
    expect(sourceButtons).toHaveLength(2)
    expect(sourceButtons.map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    expect(focusables).toEqual([closeBtn, ...smartButtons, sourceButtons[0], ...items])
    expect(focusables).not.toContain(oldFirst)

    for (let index = 0; index < focusables.length - 1; index += 1) {
      focusables[index].focus()
      pressTab()
      expect(document.activeElement).toBe(focusables[index + 1])
    }
    focusables[focusables.length - 1].focus()
    pressTab()
    expect(document.activeElement).toBe(focusables[0])
    focusables[0].focus()
    pressTab(true)
    expect(document.activeElement).toBe(focusables[focusables.length - 1])

    sourceButtons[0].focus()
    sourceButtons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushPromises()
    expect(document.activeElement).toBe(sourceButtons[1])
    expect(sourceButtons.map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    pressTab()
    expect(document.activeElement).toBe(items[0])

    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    unmountApp(w)
  })
})

describe('Fix2：关闭路径清理与焦点恢复（ESC / 遮罩 / 关闭按钮 / 选择目标）', () => {
  it('关闭按钮：恢复背景并恢复焦点到打开前的原入口', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    await openSelector(w)
    expect(document.activeElement).not.toBe(opener)
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    assertBackgroundRestored(w)
    expect(document.activeElement).toBe(opener)
    unmountApp(w)
  })

  it('ESC：完成相同清理并恢复焦点', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    await openSelector(w)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    assertBackgroundRestored(w)
    expect(document.activeElement).toBe(opener)
    unmountApp(w)
  })

  it('点击遮罩：完成相同清理并恢复焦点', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    await openSelector(w)
    await w.find('.batch-import-overlay').trigger('mousedown')
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    assertBackgroundRestored(w)
    expect(document.activeElement).toBe(opener)
    unmountApp(w)
  })

  it('目标选择后处于导航阶段时保持焦点会话，真实关闭后才恢复原入口', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    await openSelector(w)
    batchImportFocusHandoffProbe.sequence = 0
    batchImportFocusHandoffProbe.events.length = 0
    batchImportFocusHandoffProbe.phaseReader = () =>
      (w.vm as any).batchImportCoordinator.state.phase

    const state = (w.vm as any).batchImportCoordinator.state
    const page = state.availablePages[0]
    // 注册与第一个目标页相同的上下文；本用例只验证目标选择器离场后的
    // navigating-to-target 焦点会话交接，不等待路由、目录选择或候选扫描。
    const unregister = (w.vm as any).batchImportCoordinator.registerPageContext(page.id, {
      pageId: page.id,
      resourceType: page.resourceTypes[0],
      existingItems: { value: [] },
      saveData: async () => {},
      notify: { toast: () => {} },
    })

    await w.findAll('.target-page-item')[0].trigger('click')
    await flushPromises()
    await w.vm.$nextTick()

    expect(w.find('.batch-import-overlay').exists()).toBe(false) // 已离开 selecting-target
    expect((w.vm as any).batchImportCoordinator.state.phase).toBe('navigating-to-target')
    const dialog = w.find('.batch-import-content')
    expect(dialog.exists()).toBe(true)
    expect(dialog.attributes('role')).toBe('dialog')
    expect(dialog.attributes('aria-modal')).toBe('true')
    const realDialogElement = dialog.element as HTMLElement
    const hostReadEvents = batchImportFocusHandoffProbe.events.slice()
    const exposedDialog = w.findComponent({ name: 'BatchImportDialog' })
    const exposedContainer = exposedDialog.exists()
      ? (exposedDialog.vm as any).dialogContainer
      : undefined
    const describeDiagnosticNode = (value: unknown) => {
      if (!(value instanceof HTMLElement)) {
        return value == null ? null : { type: Object.prototype.toString.call(value) }
      }
      const inert = value.closest<HTMLElement>('[inert]')
      const hidden = value.closest<HTMLElement>('[aria-hidden="true"]')
      return {
        tag: value.tagName,
        id: value.id,
        className: value.className,
        role: value.getAttribute('role'),
        isConnected: value.isConnected,
        inertAncestor: inert ? { tag: inert.tagName, className: inert.className } : null,
        ariaHiddenAncestor: hidden ? { tag: hidden.tagName, className: hidden.className } : null,
      }
    }
    console.info('[fix2-focus-handoff-diagnostic]', JSON.stringify({
      phase: (w.vm as any).batchImportCoordinator.state.phase,
      eventsBeforeExplicitProbe: hostReadEvents,
      exposedComponentExists: exposedDialog.exists(),
      exposedContainerMatchesStubElement: exposedContainer === realDialogElement,
      exposedContainer: describeDiagnosticNode(exposedContainer),
      stubElement: describeDiagnosticNode(realDialogElement),
      activeElement: describeDiagnosticNode(document.activeElement),
    }))
    assertBackgroundIsolated(w)
    expect(document.activeElement).toBe(dialog.element)

    ;(w.vm as any).batchImportCoordinator.close()
    await flushPromises()
    assertBackgroundRestored(w)
    expect(document.activeElement).toBe(opener)
    unregister()
    unmountApp(w)
  })

  it('原入口已被销毁时安全回退到应用主区域', async () => {
    const w = await mountApp()
    const opener = focusOpener(w)
    await openSelector(w)
    opener.remove() // 打开期间销毁原入口
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    assertBackgroundRestored(w)
    const main = appRoot(w).querySelector('main.grm-desktop-frame__main') as HTMLElement
    expect(main).not.toBeNull()
    expect(document.activeElement).toBe(main) // 回退到主内容区
    unmountApp(w)
  })

  it('停用后不再拦截 Tab：关闭后背景按钮按 Tab 焦点不被动（无永久拦截）', async () => {
    const w = await mountApp()
    await openSelector(w)
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    const toggle = findAppLeadingToggle(w)
    toggle.focus()
    pressTab()
    expect(document.activeElement).toBe(toggle) // trap 已移除，Tab 不改变焦点
    unmountApp(w)
  })
})

describe('Fix2：状态不累积与卸载清理', () => {
  it('连续打开关闭两次不残留监听器 / inert / aria-hidden', async () => {
    const w = await mountApp()
    for (let i = 0; i < 2; i++) {
      await openSelector(w)
      expect(appRoot(w).querySelector('.batch-import-content')).not.toBeNull()
      await w.find('.batch-import__close-btn').trigger('click')
      await flushPromises()
      assertBackgroundRestored(w)
      expect(w.find('.batch-import-overlay').exists()).toBe(false)
    }
    // 第二次打开前焦点仍正常
    const opener = focusOpener(w)
    await openSelector(w)
    const content = w.find('.batch-import-content')
    expect(document.activeElement).toBe(content.element)
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(opener) // 恢复到最后一次打开的原入口
    assertBackgroundRestored(w)
    unmountApp(w)
  })

  it('快速 打开→关闭（nextTick 前）不激活残留约束（旧异步结果不污染）', async () => {
    const w = await mountApp()
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    // 立即关闭（在 watcher 的 nextTick 回调执行前离开 selecting-target）
    ;(w.vm as any).batchImportCoordinator.close()
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    assertBackgroundRestored(w)
    // 没有任何残留约束
    const toggle = findAppLeadingToggle(w)
    toggle.focus()
    pressTab()
    expect(document.activeElement).toBe(toggle)
    unmountApp(w)
  })

  it('组件卸载时完成焦点循环停用与背景恢复', async () => {
    const w = await mountApp()
    await openSelector(w)
    const mainEl = appRoot(w).querySelector('main.grm-desktop-frame__main') as HTMLElement
    const navEl = appRoot(w).querySelector('.grm-desktop-frame__navigation') as HTMLElement
    expect(mainEl.hasAttribute('inert')).toBe(true)
    expect(navEl.getAttribute('aria-hidden')).toBe('true')
    unmountApp(w)
    // 卸载后（节点已脱离文档）属性已恢复，无 inert / aria-hidden 残留
    expect(mainEl.hasAttribute('inert')).toBe(false)
    expect(mainEl.hasAttribute('aria-hidden')).toBe(false)
    expect(navEl.hasAttribute('inert')).toBe(false)
    expect(navEl.hasAttribute('aria-hidden')).toBe(false)
    expect(appRoot(w).querySelectorAll('[inert]').length).toBe(0)
  })
})

describe('Fix2：既有布局契约不回归（居中 / 滚动 / 44×44 / 无横向滚动）', () => {
  it('共享 SCSS 仍拥有 fixed 遮罩、居中限宽限高、内部滚动与 44×44 目标', () => {
    const shared = readFileSync(resolve(ROOT, 'src/styles/components/batch-import-overlay.scss'), 'utf8')
    expect(shared).toMatch(/\.batch-import-overlay\s*\{/)
    expect(shared).toContain('position: fixed')
    expect(shared).toMatch(/width:\s*min\(92vw,\s*680px\)/)
    expect(shared).toMatch(/max-height:\s*min\(85vh,\s*720px\)/)
    expect(shared).toContain('overflow-y: auto')
    expect(shared).toMatch(/\.batch-import__close-btn\s*\{[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/)
    expect(shared).toMatch(/\.target-page-item\s*\{[\s\S]*?min-height:\s*44px/)
    expect(shared).toMatch(/\.target-page-list\s*\{[\s\S]*?overflow-y:\s*auto/)
  })
})
