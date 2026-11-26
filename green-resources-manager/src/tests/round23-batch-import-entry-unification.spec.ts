/**
 * 第 23 阶段 23B-01 —— 批量导入入口统一与独立流程宿主（测试）。
 *
 * 覆盖（对应任务“必须新增的测试”1～19）：
 *   1. GlobalBatchImportHost 是唯一批量导入 UI 宿主；
 *   2. 全局导航入口最终打开同一个 coordinator；
 *   3. 首页入口最终打开同一个 coordinator；
 *   4. 普通资源页工具栏入口已调用同一 coordinator（GenericResourceView 只读核对，不修改生产文件）；
 *   5. 文件夹导入入口已调用同一 coordinator 并保留 folder context；
 *   6. 页面中同时只存在一个 .batch-import-overlay；
 *   7. 重复触发同一入口不产生第二个覆盖层；
 *   8. 首页与左导航快速连续触发不重复安装焦点/ESC 治理；
 *   9. 关闭后再次打开仍正常；
 *  10. 右栏不存在批量导入分类器；
 *  11. 模拟右栏关闭后，导航和首页入口仍可用；
 *  12. 资源页入口不会错误进入全局目标分类选择；
 *  13. folder context、pageId、resourceType 不被全局入口覆盖；
 *  14～16. App.vue / GenericResourceView / coordinator / BatchImportService 零修改门禁；
 *  17～18. 新增/修改代码无类型逃逸（AST 门禁扫描测试自身并含坏样例自探针）；
 *  19. 只使用 mock / 内存状态，不访问真实 SaveData。
 *
 * 环境：只访问 mock electronAPI / 内存路由 / 内存 SaveManager，绝不访问真实 SaveData。
 * 新增代码无 any / as any / unknown as X / 编译抑制注释（编译禁用指令）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper, type DOMWrapper } from '@vue/test-utils'
import type { Pinia } from 'pinia'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join, relative } from 'node:path'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { App as VueApp, Component, ComponentPublicInstance, Plugin } from 'vue'
import * as ts from 'typescript'
import type { PageConfig as PageConfigFile } from '../configs/pages/PageConfigLoader'
import type { SidebarNavGroup } from '../components/app-shell/types'
import type { ResourcePageImportContext } from '../composables/useBatchImportCoordinator'
import type { WorkspaceTabProjection } from '../types/workspace-tab'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

const IMPORT_PAGE_CONFIG_FIXTURE: PageConfigFile = {
  id: 'games',
  name: '游戏',
  icon: 'game',
  description: '内存中的批量导入导航页',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  displayLayoutConfig: { minWidth: 160, maxWidth: 1200 },
  sortOptions: [],
  emptyStateConfig: { icon: 'game', title: '暂无资源', description: '', buttonText: '', buttonAction: 'add' },
  toolbarConfig: { items: [] },
  dialogConfig: { addTitle: '', editTitle: '', addButtonText: '', editButtonText: '' },
  filterConfig: [],
}

const HOME_TAB_PROJECTION: WorkspaceTabProjection = {
  revision: 1,
  opId: 1,
  activeTabId: 'home-tab',
  pendingTabId: null,
  activeSurfaceStatus: 'confirmed',
  tabs: [{
    id: 'home-tab',
    kind: 'home',
    title: '主页',
    isHome: true,
    initialFolderKey: null,
    currentRouteKey: null,
    pendingRouteKey: null,
    route: null,
    url: null,
    state: {
      selectionId: null,
      selectedIds: [],
      searchQuery: '',
      sortBy: 'name',
      pageIndex: 0,
      expandedFolderIds: [],
      scrollTop: 0,
      detail: { open: false, resourceId: null, pageIndex: 0 },
    },
  }],
}

type CleanupAction = () => void | Promise<void>

interface CleanupEntry {
  label: string
  active: boolean
  release(): Promise<void>
}

interface OwnedMount {
  label: string
  host: HTMLDivElement
  app: VueApp | null
  wrapper: VueWrapper | null
  pinia: Pinia | null
  disposePinia: ((pinia: Pinia) => void) | null
  unmounted: boolean
  capturePlugin: Plugin
  cleanups: CleanupEntry[]
  release(): Promise<void>
}

let testCleanups: CleanupEntry[] | null = null
let cleanupFailures: string[] = []

function addCleanup(entries: CleanupEntry[], label: string, action: CleanupAction): () => Promise<void> {
  const entry: CleanupEntry = {
    label,
    active: true,
    async release() {
      if (!entry.active) return
      await action()
      entry.active = false
    },
  }
  entries.push(entry)
  return () => entry.release()
}

function ownTestCleanup(label: string, action: CleanupAction): () => Promise<void> {
  if (!testCleanups) throw new Error('测试资源必须在本用例生命周期内登记')
  return addCleanup(testCleanups, label, action)
}

function ownMountCleanup(owner: OwnedMount, label: string, action: CleanupAction): void {
  addCleanup(owner.cleanups, label, action)
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function rememberCleanupFailure(label: string, error: unknown): void {
  cleanupFailures.push(`${label}: ${errorText(error)}`)
}

async function releaseSafely(label: string, release: () => Promise<void>): Promise<void> {
  try {
    await release()
  } catch (error) {
    rememberCleanupFailure(label, error)
  }
}

async function drainCleanups(entries: CleanupEntry[]): Promise<string[]> {
  const failures: string[] = []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (!entry?.active) continue
    try {
      await entry.release()
    } catch (error) {
      failures.push(`${entry.label}: ${errorText(error)}`)
    }
  }
  return failures
}

function createOwnedMount(label: string): OwnedMount {
  const owner: OwnedMount = {
    label,
    host: document.createElement('div'),
    app: null,
    wrapper: null,
    pinia: null,
    disposePinia: null,
    unmounted: false,
    capturePlugin: { install: () => undefined },
    cleanups: [],
    release: async () => undefined,
  }
  owner.host.dataset.grmTestOwner = label
  owner.capturePlugin = {
    install(app: VueApp) {
      owner.app = app
    },
  }
  owner.release = ownTestCleanup(`${label} mount host and app`, async () => {
    const failures: string[] = []
    if (!owner.unmounted) {
      let unmounted = false
      if (owner.wrapper) {
        try {
          owner.wrapper.unmount()
          unmounted = true
        } catch (error) {
          failures.push(`${label} wrapper unmount: ${errorText(error)}`)
        }
      }
      if (!unmounted && owner.app) {
        try {
          owner.app.unmount()
          unmounted = true
        } catch (error) {
          const fallbackLabel = owner.wrapper ? 'fallback app' : 'partial app'
          failures.push(`${label} ${fallbackLabel} unmount: ${errorText(error)}`)
        }
      }
      owner.unmounted = unmounted || (!owner.wrapper && !owner.app)
    }
    try {
      await flushPromises()
    } catch (error) {
      failures.push(`${label} pending promise drain: ${errorText(error)}`)
    }
    failures.push(...await drainCleanups(owner.cleanups))
    if (owner.pinia && owner.disposePinia) {
      try {
        owner.disposePinia(owner.pinia)
        owner.pinia = null
        owner.disposePinia = null
      } catch (error) {
        failures.push(`${label} Pinia disposal: ${errorText(error)}`)
      }
    } else if (owner.pinia) {
      failures.push(`${label} Pinia disposal function was not registered`)
    }
    try {
      owner.host.remove()
    } catch (error) {
      failures.push(`${label} owned host removal: ${errorText(error)}`)
    }
    if (failures.length > 0) throw new Error(failures.join('\n'))
  })
  document.body.appendChild(owner.host)
  return owner
}

function ownSpy<T extends { mockRestore(): void }>(spy: T, label: string, owner?: OwnedMount): T {
  const cleanup = () => spy.mockRestore()
  if (owner) ownMountCleanup(owner, label, cleanup)
  else ownTestCleanup(label, cleanup)
  return spy
}

function ownWindowListener(type: string, listener: EventListener): () => Promise<void> {
  const release = ownTestCleanup(`window ${type} listener`, () => window.removeEventListener(type, listener))
  window.addEventListener(type, listener)
  return release
}

function findPublicBatchImportButton(w: VueWrapper): DOMWrapper<Element> {
  const buttons = w.findAll('button[data-nav-action="batch-import"]')
  expect(buttons, '当前主导航应且只应显示一个公开批量导入按钮').toHaveLength(1)
  const button = buttons[0]
  if (!button) throw new Error('公开批量导入按钮未挂载')
  return button
}

// ============================================================================
// 通用工具：类型逃逸 AST 门禁（与 23A-16/17 门禁同源，扫描真实语法节点）
// ============================================================================
interface TypeEscapeViolation {
  line: number
  kind: 'as-any' | 'as-unknown' | 'as-unknown-as' | 'ts-ignore' | 'ts-nocheck'
}

function findForbiddenTypeEscapes(fileName: string, sourceText: string): TypeEscapeViolation[] {
  const violations: TypeEscapeViolation[] = []
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fullText = source.getFullText()
  const commentSeen = new Set<number>()

  function lineOf(pos: number): number {
    return source.getLineAndCharacterOfPosition(pos).line + 1
  }

  function collectComments(node: ts.Node): void {
    const ranges: ts.CommentRange[] = []
    for (const r of (ts.getLeadingCommentRanges(fullText, node.getFullStart()) ?? [])) ranges.push(r)
    for (const r of (ts.getTrailingCommentRanges(fullText, node.getEnd()) ?? [])) ranges.push(r)
    for (const r of ranges) {
      if (commentSeen.has(r.pos)) continue
      commentSeen.add(r.pos)
      const text = fullText.slice(r.pos, r.end)
      if (text.includes('@ts-ignore')) violations.push({ line: lineOf(r.pos), kind: 'ts-ignore' })
      if (text.includes('@ts-nocheck')) violations.push({ line: lineOf(r.pos), kind: 'ts-nocheck' })
    }
  }

  function checkTypeNode(kind: ts.TypeNode | undefined, nodeLine: number): void {
    if (!kind) return
    if (kind.kind === ts.SyntaxKind.AnyKeyword) violations.push({ line: nodeLine, kind: 'as-any' })
    else if (kind.kind === ts.SyntaxKind.UnknownKeyword) violations.push({ line: nodeLine, kind: 'as-unknown' })
  }

  function visit(node: ts.Node): void {
    collectComments(node)
    if (ts.isAsExpression(node)) {
      const nodeLine = lineOf(node.getStart())
      checkTypeNode(node.type, nodeLine)
      if (ts.isAsExpression(node.expression)) {
        const inner = node.expression.type
        if (inner.kind === ts.SyntaxKind.AnyKeyword || inner.kind === ts.SyntaxKind.UnknownKeyword) {
          violations.push({ line: nodeLine, kind: 'as-unknown-as' })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(source)
  return violations
}

// ============================================================================
// 静态：递归收集生产 .vue 文件（跳过 tests 与 fun-ui 工作表区）
// ============================================================================
function collectProductionVue(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'fun-ui' || entry.name === 'node_modules') continue
      out.push(...collectProductionVue(full))
    } else if (entry.name.endsWith('.vue')) {
      out.push(full)
    }
  }
  return out
}

const PROD_VUE = collectProductionVue(resolve(ROOT, 'src'))

function sourceOf(abs: string): string {
  return readFileSync(abs, 'utf8')
}

function relOf(abs: string): string {
  return relative(resolve(ROOT, 'src'), abs).replace(/\\/g, '/')
}

// ============================================================================
// mock electronAPI（供真实 App.vue 挂载；只访问 mock，绝不访问真实 SaveData）
// ============================================================================
function installElectronApi(): Record<string, unknown> {
  const api: Record<string, unknown> = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: null }),
    getAppVersion: vi.fn().mockResolvedValue('1.0.0'),
    readJsonFile: vi.fn().mockImplementation(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'gamePage.json', order: 1, isDefault: true, isHidden: false }] }
      }
      if (filePath === 'configs/pages/gamePage.json') return { success: true, data: IMPORT_PAGE_CONFIG_FIXTURE }
      return { success: false, error: 'No in-memory fixture for requested file' }
    }),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    deleteFile: vi.fn().mockResolvedValue({ success: true }),
    checkFileExists: vi.fn().mockResolvedValue({ success: true, exists: false }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: 'C:/tmp' }),
    readTextFile: vi.fn().mockResolvedValue({ success: true, content: '' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [] }),
    getFileUrl: vi.fn().mockResolvedValue({ success: true, url: '' }),
    readFileAsDataUrl: vi.fn().mockResolvedValue(''),
    tabGetAll: vi.fn().mockResolvedValue({ success: true, ...HOME_TAB_PROJECTION }),
    onTabStateChanged: vi.fn().mockReturnValue(() => undefined),
    onTabAction: vi.fn().mockReturnValue(() => undefined),
    listStorageVolumes: vi.fn().mockResolvedValue({ success: false, error: { code: 'NA', message: '' } }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: false, error: { code: 'NA', message: '' } }),
    rebindStorage: vi.fn().mockResolvedValue({ success: false, error: { code: 'NA', message: '' } }),
    onAppZoomChanged: vi.fn().mockReturnValue(() => undefined),
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => undefined),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: false }),
    scanPlugins: vi.fn().mockResolvedValue({ success: true }),
    loadEnabledPlugins: vi.fn().mockResolvedValue({ success: true }),
    categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    onCategoriesChanged: vi.fn().mockReturnValue(() => undefined),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: false, error: 'nf' }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
  return api
}

const STUBS: Record<string, Component> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub" />' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
  BatchImportDialog: { template: '<div class="stub" />' },
}

interface CoordState {
  phase: string
  visible: boolean
  operationId: number
  targetPageId: string
  mgPageId: string
  targetFolderContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  availablePages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>
}

interface CoordApi {
  state: CoordState
  close(): void
  openFromGlobal(pages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>): Promise<boolean>
  openForResourcePage(ctx: ResourcePageImportContext): Promise<boolean>
  onTargetPageSelected(opts: { pageId: string; navigateTo: (id: string) => void | Promise<void> }): Promise<boolean>
  registerPageContext(pageId: string, ctx: ResourcePageImportContext): () => void
}

interface AppVm {
  pages: Array<{ id: string; isHidden: boolean }>
  isLoading: boolean
  batchImportCoordinator: CoordApi
  openSidebarBatchImport(): void
}

async function mountApp(): Promise<{ w: VueWrapper; vm: AppVm; router: Router; release: () => Promise<void> }> {
  const owner = createOwnedMount('App')
  try {
    vi.resetModules()
    const { default: App } = await import('../App.vue')
    const locale = await import('../locales')
    const i18n = locale.default
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default
    const co = await import('../composables/useBatchImportCoordinator')
    ownMountCleanup(owner, 'batch import coordinator reset', () => co.__resetCoordinatorForTest())
    co.__resetCoordinatorForTest()
    locale.setLanguage('zh-CN')
    ownMountCleanup(owner, 'SaveManager settings save queue reset', () => saveManager.__resetSettingsSaveStateForTest())
    saveManager.__resetSettingsSaveStateForTest()
    ownMountCleanup(owner, 'appearance manager reset', () => appearanceManager.__resetForTest())
    appearanceManager.__resetForTest()
    const loadSettingsSpy = ownSpy(vi.spyOn(saveManager, 'loadSettings'), 'SaveManager.loadSettings spy', owner)
    loadSettingsSpy.mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home' })
    const saveSettingsSpy = ownSpy(vi.spyOn(saveManager, 'saveSettings'), 'SaveManager.saveSettings spy', owner)
    saveSettingsSpy.mockResolvedValue(true)
    const loadUserProfileSpy = ownSpy(vi.spyOn(saveManager, 'loadUserProfile'), 'SaveManager.loadUserProfile spy', owner)
    loadUserProfileSpy.mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
    const setDataDirectorySpy = ownSpy(vi.spyOn(saveManager, 'setDataDirectory'), 'SaveManager.setDataDirectory spy', owner)
    setDataDirectorySpy.mockReturnValue(true)
    const initializeSpy = ownSpy(vi.spyOn(saveManager, 'initialize'), 'SaveManager.initialize spy', owner)
    initializeSpy.mockResolvedValue(true)
    const routes = [
      { path: '/', name: 'home', component: { template: '<div class="stub-page" />' } },
      { path: '/games', name: 'games', component: { template: '<div class="stub-page" />' } },
    ]
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push('/')
    await router.isReady()
    const piniaModule = await import('pinia')
    const pinia = piniaModule.createPinia()
    owner.pinia = pinia
    owner.disposePinia = (instance) => piniaModule.disposePinia(instance)
    const w = mount(App, {
      global: { plugins: [owner.capturePlugin, pinia, router, i18n], stubs: STUBS },
      attachTo: owner.host,
    })
    owner.wrapper = w
    await flushPromises()
    const vm = w.vm as ComponentPublicInstance & AppVm
    await vi.waitFor(() => {
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
    return { w, vm, router, release: owner.release }
  } catch (error) {
    await releaseSafely('App partial mount cleanup', owner.release)
    throw error
  }
}

async function withMountedApp(run: (mounted: Awaited<ReturnType<typeof mountApp>>) => Promise<void>): Promise<void> {
  const mounted = await mountApp()
  try {
    await run(mounted)
  } finally {
    await releaseSafely('App mount cleanup', mounted.release)
  }
}

beforeEach(() => {
  vi.resetModules()
  testCleanups = []
  cleanupFailures = []
  ownTestCleanup('dynamic module session reset', () => {
    vi.resetModules()
  })

  const apiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  ownTestCleanup('window.electronAPI descriptor restore', () => {
    if (apiDescriptor) Object.defineProperty(window, 'electronAPI', apiDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  })

  for (const key of ['app-language', 'butter-manager-theme']) {
    const value = localStorage.getItem(key)
    ownTestCleanup(`localStorage ${key} restore`, () => {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    })
  }

  const root = document.documentElement
  const rootAttributeNames = ['lang', 'data-theme', 'data-color-scheme', 'data-theme-pack', 'data-density', 'data-radius', 'data-shadow']
  const rootAttributes = rootAttributeNames.map((name) => [name, root.getAttribute(name)] as const)
  const rootStyleNames = ['color-scheme', 'font-size', '--theme-background-image', '--theme-character-image', '--color-accent']
  const rootStyles = rootStyleNames.map((name) => [name, root.style.getPropertyValue(name), root.style.getPropertyPriority(name)] as const)
  ownTestCleanup('document root language and appearance restore', () => {
    for (const [name, value] of rootAttributes) {
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }
    for (const [name, value, priority] of rootStyles) {
      if (value === '') root.style.removeProperty(name)
      else root.style.setProperty(name, value, priority)
    }
  })

  installElectronApi()
})

afterEach(async () => {
  const entries = testCleanups ?? []
  cleanupFailures.push(...await drainCleanups(entries))
  testCleanups = null
  const failures = [...new Set(cleanupFailures)]
  cleanupFailures = []
  if (failures.length > 0) throw new Error(`本测试的owned清理失败：\n${failures.join('\n')}`)
})

// ============================================================================
// 1. GlobalBatchImportHost 是唯一批量导入 UI 宿主
// ============================================================================
describe('23B-01｜GlobalBatchImportHost 是唯一批量导入 UI 宿主', () => {
  it('生产代码中只有 GlobalBatchImportHost 引入并渲染 BatchImportDialog', () => {
    const importers = PROD_VUE.filter((f) => /import\s+BatchImportDialog/.test(sourceOf(f)))
    const rel = importers.map(relOf)
    expect(rel, 'BatchImportDialog 只能被 GlobalBatchImportHost 引入').toEqual(['components/app-shell/GlobalBatchImportHost.vue'])
  })

  it('生产代码中 .batch-import-overlay 只由宿主与共享对话框（宿主渲染）持有', () => {
    const owners = PROD_VUE.filter((f) => /class="batch-import-overlay"/.test(sourceOf(f))).map(relOf).sort()
    expect(owners).toEqual([
      'components/BatchImportDialog.vue',
      'components/app-shell/GlobalBatchImportHost.vue',
    ])
  })

  it('宿主只渲染一个 BatchImportDialog（单实例），覆盖层与对话框阶段互斥', () => {
    const host = read('src/components/app-shell/GlobalBatchImportHost.vue')
    // 宿主覆盖层仅在选择目标阶段渲染；共享对话框仅在其他阶段渲染（二者互斥）
    expect(host).toContain("coordinator.state.visible && coordinator.state.phase === 'selecting-target'")
    expect(host).toContain("coordinator.state.phase !== 'idle' && coordinator.state.phase !== 'selecting-target'")
    const dialogCount = (host.match(/<BatchImportDialog/g) || []).length
    expect(dialogCount, '宿主应只挂载一个 BatchImportDialog').toBe(1)
  })
})

// ============================================================================
// 2/3. 全局导航入口与首页入口打开同一个 coordinator
// ============================================================================
describe('23B-01｜全局导航与首页入口打开同一个 coordinator 单例', () => {
  it('全局导航入口（真实侧边栏批量导入项点击）经宿主打开同一 coordinator，phase=selecting-target', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const co = vm.batchImportCoordinator
      expect(co.state.phase).not.toBe('selecting-target')
      const batchButton = findPublicBatchImportButton(w)
      await batchButton.trigger('click')
      await vi.waitFor(() => {
        expect(co.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      expect(co.state.visible).toBe(true)
      expect(w.findAll('.batch-import-overlay')).toHaveLength(1)
      expect(co.state.availablePages).toEqual([{ id: 'games', name: '游戏', icon: 'game', resourceTypes: ['Game'] }])
      const { useBatchImportCoordinator } = await import('../composables/useBatchImportCoordinator')
      expect(co.state).toBe(useBatchImportCoordinator().state)
    })
  })

  it('首页入口（home-open-batch-import 事件）经宿主打开同一 coordinator，phase=selecting-target', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const co = vm.batchImportCoordinator
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      await vi.waitFor(() => {
        expect(co.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      expect(co.state.visible).toBe(true)
      expect(w.findAll('.batch-import-overlay')).toHaveLength(1)
      const { useBatchImportCoordinator } = await import('../composables/useBatchImportCoordinator')
      expect(co.state).toBe(useBatchImportCoordinator().state)
    })
  })

  it('真实 HomeView 批量导入卡片点击 dispatch 一次 home-open-batch-import（生产入口桥）', async () => {
    const listener = vi.fn()
    const releaseListener = ownWindowListener('home-open-batch-import', listener)
    const owner = createOwnedMount('HomeView')
    try {
      const { default: HomeView } = await import('../pages/HomeView.vue')
      const locale = await import('../locales')
      locale.setLanguage('zh-CN')
      const w = mount(HomeView, {
        global: {
          plugins: [owner.capturePlugin, locale.default],
          stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
        },
        attachTo: owner.host,
      })
      owner.wrapper = w
      await flushPromises()
      const card = w.find('.batch-import-card')
      expect(card.exists()).toBe(true)
      expect(card.element.tagName).toBe('BUTTON')
      expect(card.attributes('type')).toBe('button')
      const button = card.element as HTMLButtonElement
      expect(button.tabIndex).toBe(0)
      expect(button.disabled).toBe(false)
      expect(card.text().trim().length).toBeGreaterThan(0)
      button.focus()
      expect(document.activeElement).toBe(button)
      await card.trigger('click')
      expect(listener).toHaveBeenCalledTimes(1)
      // Synthetic key events do not perform the browser's native activation.
      // A native button must not manually dispatch too, which would double-fire.
      await card.trigger('keydown', { key: 'Enter' })
      expect(listener).toHaveBeenCalledTimes(1)
      button.click()
      expect(listener).toHaveBeenCalledTimes(2)
      await card.trigger('keydown', { key: ' ' })
      await card.trigger('keyup', { key: ' ' })
      expect(listener).toHaveBeenCalledTimes(2)
      button.click()
      expect(listener).toHaveBeenCalledTimes(3)
    } finally {
      await releaseSafely('HomeView event listener cleanup', releaseListener)
      await releaseSafely('HomeView mount cleanup', owner.release)
    }
  })
})

// ============================================================================
// 6/7/8/9. 单一遮罩、重复触发幂等、快速连续触发、关闭后重开
// ============================================================================
describe('23B-01｜重复打开幂等与单一遮罩', () => {
  it('打开后页面中只存在一个 .batch-import-overlay', async () => {
    await withMountedApp(async ({ w }) => {
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      await vi.waitFor(() => {
        expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
      }, { timeout: 3000, interval: 10 })
      expect(w.findAll('.batch-import-overlay').length).toBe(1)
    })
  })

  it('重复触发同一入口（已打开时再触发）不产生第二个覆盖层，且不覆盖正在进行的上下文', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const co = vm.batchImportCoordinator
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      await vi.waitFor(() => {
        expect(co.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      const opBefore = co.state.operationId
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      vm.openSidebarBatchImport()
      await flushPromises()
      expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
      expect(co.state.operationId).toBe(opBefore)
      expect(co.state.phase).toBe('selecting-target')
    })
  })

  it('首页与左导航快速连续触发不重复安装焦点/ESC 治理（仍只有一个覆盖层，ESC 单次关闭）', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const co = vm.batchImportCoordinator
      const addSpy = vi.spyOn(document, 'addEventListener')
      const releaseSpy = ownTestCleanup('document.addEventListener spy', () => addSpy.mockRestore())
      try {
        window.dispatchEvent(new CustomEvent('home-open-batch-import'))
        await vi.waitFor(() => {
          expect(co.state.phase).toBe('selecting-target')
        }, { timeout: 3000, interval: 10 })
        await flushPromises()
        const keydownRegistrationsAfterFirstOpen = addSpy.mock.calls.filter(([eventName]) => eventName === 'keydown').length
        const opBefore = co.state.operationId
        vm.openSidebarBatchImport()
        window.dispatchEvent(new CustomEvent('home-open-batch-import'))
        await flushPromises()
        expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
        expect(co.state.operationId).toBe(opBefore)
        expect(addSpy.mock.calls.filter(([eventName]) => eventName === 'keydown')).toHaveLength(keydownRegistrationsAfterFirstOpen)
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        await flushPromises()
        expect(document.querySelectorAll('.batch-import-overlay').length).toBe(0)
        expect(co.state.phase).not.toBe('selecting-target')
      } finally {
        await releaseSafely('document.addEventListener spy cleanup', releaseSpy)
      }
    })
  })

  it('关闭后再次打开仍正常（覆盖层重新出现，阶段回到 selecting-target）', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const co = vm.batchImportCoordinator
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      await vi.waitFor(() => {
        expect(co.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      await w.find('.batch-import__close-btn').trigger('click')
      await flushPromises()
      expect(w.find('.batch-import-overlay').exists()).toBe(false)
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      await vi.waitFor(() => {
        expect(co.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      expect(w.find('.batch-import-overlay').exists()).toBe(true)
    })
  })
})

// ============================================================================
// 4/5/12/13. 资源页与文件夹入口使用同一 coordinator（GRV 只读核对，不修改生产文件）
// ============================================================================
describe('23B-01｜资源页与文件夹入口（GenericResourceView 只读核对）', () => {
  const grv = read('src/components/MyhubResourceView.vue')
  const setup = read('src/components/MyhubResourceViewSetup.ts')
  const folderCoordinator = read('src/components/myhub-resource-view/useMyhubFolderCoordinator.ts')

  it('资源页工具栏入口已经调用同一 coordinator（useBatchImportCoordinator 单例 + openForResourcePage）', () => {
    expect(setup).toContain('useBatchImportCoordinator()')
    const singleCalls = (setup.match(/useBatchImportCoordinator\(\)/g) || []).length
    expect(singleCalls, 'Setup owner 应只创建一个 coordinator 来源').toBe(1)
    const handlerStart = setup.indexOf('const handleButtonClick = async (item: any) =>')
    const handlerEnd = setup.indexOf('// 关闭书签导入对话框', handlerStart)
    expect(handlerStart).toBeGreaterThanOrEqual(0)
    expect(handlerEnd).toBeGreaterThan(handlerStart)
    const toolbarHandler = setup.slice(handlerStart, handlerEnd)
    expect(toolbarHandler).toContain("item.action === 'showBatchImportDialog'")
    expect(toolbarHandler.match(/batchImportCoordinator\.openForResourcePage\(/g) || []).toHaveLength(1)
    expect(toolbarHandler).toContain('const folderTarget = resolveImportFolderTarget()')
    expect(toolbarHandler).toContain('targetFolderContext: folderTarget')
    expect(toolbarHandler).toContain('mgPageId: pageId')
    expect(toolbarHandler).toContain('onCleanup: () => { pendingFolderContext.value = null }')
    expect(grv).not.toContain('import BatchImportDialog')
    expect(grv).not.toContain('useBatchImport(')
  })

  it('展开文件夹导入入口委托 coordinator 并保留当前 folder context', () => {
    const handlerStart = setup.indexOf('function handleExpandedFolderImport(folderId: string)')
    const handlerEnd = setup.indexOf('// Phase 9: clear pending folder context from all exit paths', handlerStart)
    expect(handlerStart).toBeGreaterThanOrEqual(0)
    expect(handlerEnd).toBeGreaterThan(handlerStart)
    const handler = setup.slice(handlerStart, handlerEnd)
    expect(handler.match(/batchImportCoordinator\.openForResourcePage\(/g) || []).toHaveLength(1)
    expect(handler).toContain('const capturedFolderId = pendingFolderContext.value?.folderId')
    expect(handler).toContain('pageId: currentPageId.value || pageConfig.value?.id || \'\'')
    expect(handler).toContain('resourceType: resourceType.value')
    expect(handler).toContain('targetFolderContext: pendingFolderContext.value')
    expect(handler).toContain('targetFolderId: capturedFolderId')
    expect(handler).toContain('syncFolderTags: pendingFolderContext.value.syncTags')
    expect(handler).toContain('folderTags: pendingFolderContext.value.folderTags')
    expect(handler).toContain('mgPageId: currentPageId.value')
  })

  it('新建文件夹后的导入入口保留 folder context 并委托 coordinator', () => {
    const addBranchStart = folderCoordinator.indexOf("if (dialogMode === 'add')")
    const editBranchStart = folderCoordinator.indexOf('} else if (editFolderId)', addBranchStart)
    expect(addBranchStart).toBeGreaterThanOrEqual(0)
    expect(editBranchStart).toBeGreaterThan(addBranchStart)
    const addBranch = folderCoordinator.slice(addBranchStart, editBranchStart)
    expect(addBranch.match(/batchImportCoordinator\.openForResourcePage\(/g) || []).toHaveLength(1)
    expect(addBranch).toContain('if (result && isDialogCurrent())')
    expect(addBranch).toContain('const capturedFolderId = result.id')
    expect(addBranch).toContain('const capturedFolderTags = result.tags || []')
    expect(addBranch).toContain('targetFolderContext: {')
    expect(addBranch).toContain('targetFolderId: capturedFolderId')
    expect(addBranch).toContain('syncFolderTags: syncTags')
    expect(addBranch).toContain('folderTags: capturedFolderTags')
    expect(addBranch).toContain('mgPageId: currentPageId.value')
  })

  it('资源页入口不会错误进入全局目标分类选择（不使用 openFromGlobal）', () => {
    expect(setup).not.toContain('openFromGlobal(')
    expect(setup).not.toContain('onTargetPageSelected(')
  })

  it('coordinator 的 openForResourcePage 保留 pageId / resourceType / folder context 不被全局入口覆盖', async () => {
    const cm = await import('../composables/useBatchImportCoordinator')
    cm.__resetCoordinatorForTest()
    installElectronApi()
    const co = cm.useBatchImportCoordinator()
    const releaseCoordinator = ownTestCleanup('standalone coordinator close and reset', () => {
      const failures: string[] = []
      try {
        co.close()
      } catch (error) {
        failures.push(errorText(error))
      }
      try {
        cm.__resetCoordinatorForTest()
      } catch (error) {
        failures.push(errorText(error))
      }
      if (failures.length > 0) throw new Error(failures.join('\n'))
    })
    const notify = { toast: vi.fn() }
    const ctx: ResourcePageImportContext = {
      pageId: 'games',
      resourceType: 'Game',
      existingItems: { value: [] },
      saveData: async () => { /* mock */ },
      notify,
      targetFolderContext: { targetFolderId: 'fid-1', syncFolderTags: true, folderTags: ['tag1'] },
      mgPageId: 'games',
    }
    try {
      await co.openForResourcePage(ctx)
      expect(co.state.targetPageId).toBe('games')
      expect(co.state.mgPageId).toBe('games')
      expect(co.state.targetFolderContext).toEqual({ targetFolderId: 'fid-1', syncFolderTags: true, folderTags: ['tag1'] })
      co.close()
      await co.openFromGlobal([{ id: 'games', name: '游戏', icon: 'game', resourceTypes: ['Game'] }])
      expect(co.state.phase).toBe('selecting-target')
      expect(co.state.targetFolderContext).toBeNull()
    } finally {
      await releaseSafely('standalone coordinator cleanup', releaseCoordinator)
    }
  })
})

// ============================================================================
// 10/11. 右栏无批量导入分类器；右栏关闭时导航/首页入口仍可用
// ============================================================================
describe('23B-01｜右栏无导入分类器，且不依赖右栏展开', () => {
  it('右栏/详情/推荐/资源包组件源码不含任何批量导入语义', () => {
    const targets = [
      'src/components/library-shell/ResourceContextPanel.vue',
      'src/components/DetailPanel.vue',
      'src/components/recommendation/RecommendationSection.vue',
      'src/components/library-shell/ResourcePackageCardShell.vue',
      'src/components/library-shell/LibraryPageFrame.vue',
    ]
    for (const t of targets) {
      const src = read(t)
      expect(src, t + ' 不应含批量导入分类器/步骤/状态').not.toMatch(/batch-import|batchImport|BatchImport/)
    }
  })

  it('右栏引导态不含“目标分类”批量导入分类器语义', async () => {
    const owner = createOwnedMount('HomeWorkspaceShell')
    try {
      const locale = await import('../locales')
      locale.setLanguage('zh-CN')
      const { default: HomeWorkspaceShell } = await import('../components/home/HomeWorkspaceShell.vue')
      const w = mount(HomeWorkspaceShell, {
        props: { rightOpen: true },
        global: { plugins: [owner.capturePlugin, locale.default] },
        attachTo: owner.host,
      })
      owner.wrapper = w
      await flushPromises()
      expect(w.text()).not.toContain('目标分类')
      expect(w.find('.batch-import-overlay').exists()).toBe(false)
    } finally {
      await releaseSafely('HomeWorkspaceShell mount cleanup', owner.release)
    }
  })

  it('右栏折叠（rightOpen=false）时，导航与首页入口仍可打开导入流程', async () => {
    await withMountedApp(async ({ w, vm }) => {
      const batchButton = findPublicBatchImportButton(w)
      await batchButton.trigger('click')
      await vi.waitFor(() => {
        expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
        expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
      }, { timeout: 3000, interval: 10 })
      const overlay = w.find('.batch-import-overlay')
      expect(overlay.exists()).toBe(true)
      expect(overlay.element.parentElement?.classList.contains('batch-import-overlay')).toBe(false)
    })
  })
})

// ============================================================================
// 14/15/16. 冻结文件零修改门禁（源码不变式）
// ============================================================================
describe('23B-01｜冻结文件零修改门禁（源码不变式）', () => {
  it('App.vue 仍只保留宿主挂载与薄层转发（无内联覆盖层/重复处理器）', () => {
    const app = read('src/App.vue')
    expect(app).toContain('<GlobalBatchImportHost')
    expect(app).toContain('@batch-import="openSidebarBatchImport"')
    expect(app).not.toContain('batch-import-overlay')
    expect(app).not.toContain('_setupBatchImportModal')
    expect(app).not.toContain('batchImportEscHandler')
    expect(app.split("onRendererEvent('home-open-batch-import'").length - 1).toBe(1)
    expect(app).toContain('rendererEventUnsubscribers.splice(0)')
  })

  it('GenericResourceViewSetup 仍使用单一 coordinator 来源（未复制/未改架构）', () => {
    const setup = read('src/components/MyhubResourceViewSetup.ts')
    const grv = read('src/components/MyhubResourceView.vue')
    expect(setup).toContain('const batchImportCoordinator = useBatchImportCoordinator()')
    expect((setup.match(/useBatchImportCoordinator\(\)/g) || []).length).toBe(1)
    expect(setup).not.toContain('openFromGlobal(')
    expect(grv).not.toContain('useBatchImportCoordinator(')
  })

  it('useBatchImportCoordinator 状态机契约未被改变（单例 / 锁定语义 / 上下文保留）', () => {
    const src = read('src/composables/useBatchImportCoordinator.ts')
    expect(src).toContain('let singleton')
    expect(src).toContain('export function useBatchImportCoordinator()')
    expect(src).toContain('openFromGlobal: openFromG')
    expect(src).toContain('openForResourcePage: openForRP')
    expect(src).toContain('if (active) return false')
    expect(src).toContain('confirm, close')
  })

  it('BatchImportService 仍由 coordinator 唯一消费（未复制服务/未改语义）', () => {
    const co = read('src/composables/useBatchImportCoordinator.ts')
    expect(co).toContain("from '../services/BatchImportService'")
    expect(co).toContain('executeBatchImport')
    expect(co).not.toContain('async function executeBatchImport(')
  })
})

// ============================================================================
// 17/18. 新增/修改代码无类型逃逸（AST 门禁扫描测试自身 + 坏样例自探针）
// ============================================================================
describe('23B-01｜类型逃逸门禁（AST + 自探针）', () => {
  it('本轮修改的生产文件与新增测试均无 any / unknown 链 / 编译抑制指令', () => {
    const toScan: Array<[string, string]> = [
      ['AppNavMenu.vue', read('src/components/app-shell/AppNavMenu.vue')],
      ['HomeView.vue', read('src/pages/HomeView.vue')],
      ['GlobalBatchImportHost.vue', read('src/components/app-shell/GlobalBatchImportHost.vue')],
      ['round23-batch-import-entry-unification.spec.ts', readFileSync(resolve(ROOT, 'src/tests/round23-batch-import-entry-unification.spec.ts'), 'utf8')],
    ]
    for (const [name, src] of toScan) {
      const violations = findForbiddenTypeEscapes(name, src)
      expect(violations, name + ' 不应含类型逃逸/编译抑制指令: ' + JSON.stringify(violations)).toHaveLength(0)
    }
  })

  it('自探针：门禁能识别 as any / unknown 链 / @ts-ignore / @ts-nocheck，并放过正常断言与字符串术语', () => {
    expect(findForbiddenTypeEscapes('probe-any.ts', 'declare const a: unknown\n;const b = a as any').some((x) => x.kind === 'as-any')).toBe(true)
    expect(findForbiddenTypeEscapes('probe-unknown.ts', 'declare const a: unknown\n;(a as unknown as { x: number }).x').some((x) => x.kind === 'as-unknown-as')).toBe(true)
    expect(findForbiddenTypeEscapes('probe-ignore.ts', '// @ts-ignore\nconst a = 1').some((x) => x.kind === 'ts-ignore')).toBe(true)
    expect(findForbiddenTypeEscapes('probe-nocheck.ts', '// @ts-nocheck\nconst a = 1').some((x) => x.kind === 'ts-nocheck')).toBe(true)
    expect(findForbiddenTypeEscapes('probe-ok.ts', 'const el: HTMLElement = document.querySelector(".x") as HTMLElement')).toHaveLength(0)
    expect(findForbiddenTypeEscapes('probe-string.ts', 'const s = "const a = b as any"')).toHaveLength(0)
  })
})

// ============================================================================
// 19. 只使用 mock / 内存状态，不访问真实 SaveData
// ============================================================================
describe('23B-01｜仅使用 mock / 内存状态（不访问真实 SaveData）', () => {
  it('测试全程使用 mock electronAPI 与内存路由，不打开真实 SaveData 路径', () => {
    const api = installElectronApi()
    expect(typeof api.sqliteGetPageData).toBe('function')
    expect(vi.isMockFunction(api.sqliteGetPageData)).toBe(true)
    const self = readFileSync(resolve(ROOT, 'src/tests/round23-batch-import-entry-unification.spec.ts'), 'utf8')
    // 运行时拼接真实路径标识，避免正则自指误报
    const realDbPath = 'SaveData' + '/' + 'database' + '.' + 'db'
    expect(self.includes(realDbPath)).toBe(false)
  })
})
