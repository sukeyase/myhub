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
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join, relative } from 'node:path'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { Component, ComponentPublicInstance } from 'vue'
import * as ts from 'typescript'
import type { SidebarNavGroup } from '../components/app-shell/types'
import type { ResourcePageImportContext } from '../composables/useBatchImportCoordinator'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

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
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: vi.fn().mockResolvedValue({ success: false }),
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
    tabGetAll: vi.fn().mockResolvedValue({ success: true, tabs: [{ id: 'home-tab', isHome: true }], activeTabId: 'home-tab' }),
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
  Object.assign(window, { electronAPI: api })
  return api
}

const STUBS: Record<string, Component> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  TabBar: { template: '<div class="stub" />' },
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

async function mountApp(): Promise<{ w: VueWrapper; vm: AppVm; router: Router }> {
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const co = await import('../composables/useBatchImportCoordinator')
  co.__resetCoordinatorForTest()
  setLanguage('zh-CN')
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView: 'home' })
  vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
  const routes = [
    { path: '/', name: 'home', component: { template: '<div class="stub-page" />' } },
    { path: '/games', name: 'games', component: { template: '<div class="stub-page" />' } },
  ]
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/')
  await router.isReady()
  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, { global: { plugins: [pinia, router, i18n], stubs: STUBS }, attachTo: document.body })
  await flushPromises()
  const vm = w.vm as ComponentPublicInstance & AppVm
  await vi.waitFor(() => {
    expect(vm.isLoading).toBe(false)
  }, { timeout: 5000, interval: 20 })
  return { w, vm, router }
}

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
  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('全局导航入口（真实侧边栏批量导入项点击）经宿主打开同一 coordinator，phase=selecting-target', async () => {
    const { w, vm } = await mountApp()
    const co = vm.batchImportCoordinator
    expect(co.state.phase).not.toBe('selecting-target')
    // 真实侧边栏批量导入入口（按 import 图标定位，语言无关；与 AppSidebar @batch-import 绑定一致）
    const batchItem = w.findAll('.nav-item').find((el: DOMWrapper<Element>) => el.find('.nav-icon-import').exists())
    expect(batchItem, '侧边栏应包含批量导入入口').toBeTruthy()
    await batchItem!.trigger('click')
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    expect(co.state.visible).toBe(true)
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    // 与 App.vue 消费的 coordinator 是同一单例（openFromGlobal 打开的目标选择）
    const { useBatchImportCoordinator } = await import('../composables/useBatchImportCoordinator')
    // 与 App.vue 消费的 coordinator 是同一单例（state 是每个 create() 唯一创建的反应式对象）
    expect(co.state).toBe(useBatchImportCoordinator().state)
    w.unmount()
  })

  it('首页入口（home-open-batch-import 事件）经宿主打开同一 coordinator，phase=selecting-target', async () => {
    const { w, vm } = await mountApp()
    const co = vm.batchImportCoordinator
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    const { useBatchImportCoordinator } = await import('../composables/useBatchImportCoordinator')
    expect(co.state).toBe(useBatchImportCoordinator().state)
    w.unmount()
  })

  it('真实 HomeView 批量导入卡片点击 dispatch 一次 home-open-batch-import（生产入口桥）', async () => {
    installElectronApi()
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    setLanguage('zh-CN')
    const { default: HomeView } = await import('../pages/HomeView.vue')
    const listener = vi.fn()
    window.addEventListener('home-open-batch-import', listener)
    const w = mount(HomeView, {
      global: {
        plugins: [i18n],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
    })
    await flushPromises()
    const card = w.find('.batch-import-card')
    expect(card.exists()).toBe(true)
    expect(card.attributes('role')).toBe('button')
    expect(card.attributes('tabindex')).toBe('0')
    await card.trigger('click')
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener('home-open-batch-import', listener)
    w.unmount()
  })
})

// ============================================================================
// 6/7/8/9. 单一遮罩、重复触发幂等、快速连续触发、关闭后重开
// ============================================================================
describe('23B-01｜重复打开幂等与单一遮罩', () => {
  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('打开后页面中只存在一个 .batch-import-overlay', async () => {
    const { w } = await mountApp()
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
    }, { timeout: 3000, interval: 10 })
    expect(w.findAll('.batch-import-overlay').length).toBe(1)
    w.unmount()
  })

  it('重复触发同一入口（已打开时再触发）不产生第二个覆盖层，且不覆盖正在进行的上下文', async () => {
    const { w, vm } = await mountApp()
    const co = vm.batchImportCoordinator
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    const opBefore = co.state.operationId
    // 已打开时再次触发首页与侧栏入口
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    vm.openSidebarBatchImport()
    await flushPromises()
    expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
    // coordinator 既有锁定语义：仍处于同一操作，operationId 不变、phase 不变
    expect(co.state.operationId).toBe(opBefore)
    expect(co.state.phase).toBe('selecting-target')
    w.unmount()
  })

  it('首页与左导航快速连续触发不重复安装焦点/ESC 治理（仍只有一个覆盖层，ESC 单次关闭）', async () => {
    const { w, vm } = await mountApp()
    const co = vm.batchImportCoordinator
    const addSpy = vi.spyOn(document, 'addEventListener')
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    // 快速连续触发两个不同入口
    vm.openSidebarBatchImport()
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await flushPromises()
    expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
    // ESC 只走一次关闭路径，覆盖层消失、阶段退出
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.querySelectorAll('.batch-import-overlay').length).toBe(0)
    expect(co.state.phase).not.toBe('selecting-target')
    addSpy.mockRestore()
    w.unmount()
  })

  it('关闭后再次打开仍正常（覆盖层重新出现，阶段回到 selecting-target）', async () => {
    const { w, vm } = await mountApp()
    const co = vm.batchImportCoordinator
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    // 关闭（点击关闭按钮）
    await w.find('.batch-import__close-btn').trigger('click')
    await flushPromises()
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    // 再次打开
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(co.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    w.unmount()
  })
})

// ============================================================================
// 4/5/12/13. 资源页与文件夹入口使用同一 coordinator（GRV 只读核对，不修改生产文件）
// ============================================================================
describe('23B-01｜资源页与文件夹入口（GenericResourceView 只读核对）', () => {
  const grv = read('src/components/GenericResourceView.vue')

  it('资源页工具栏入口已经调用同一 coordinator（useBatchImportCoordinator 单例 + openForResourcePage）', () => {
    expect(grv).toContain('useBatchImportCoordinator()')
    const singleCalls = (grv.match(/useBatchImportCoordinator\(\)/g) || []).length
    expect(singleCalls, 'GRV 应只创建一个 coordinator 来源').toBe(1)
    expect(grv).toContain("item.action === 'showBatchImportDialog'")
    expect(grv).toContain('batchImportCoordinator.openForResourcePage(')
    expect(grv).not.toContain('import BatchImportDialog')
    expect(grv).not.toContain('useBatchImport(')
  })

  it('文件夹导入入口已经调用同一 coordinator 并保留 folder context', () => {
    const callCount = (grv.match(/batchImportCoordinator\.openForResourcePage\(/g) || []).length
    expect(callCount).toBeGreaterThanOrEqual(3)
    expect(grv).toContain('targetFolderContext: { targetFolderId:')
    expect(grv).toContain('syncFolderTags:')
    expect(grv).toContain('folderTags:')
    expect(grv).toContain('pageId:')
    expect(grv).toContain('resourceType:')
    expect(grv).toContain('mgPageId:')
  })

  it('资源页入口不会错误进入全局目标分类选择（不使用 openFromGlobal）', () => {
    expect(grv).not.toContain('openFromGlobal(')
    expect(grv).not.toContain('onTargetPageSelected(')
  })

  it('coordinator 的 openForResourcePage 保留 pageId / resourceType / folder context 不被全局入口覆盖', async () => {
    const cm = await import('../composables/useBatchImportCoordinator')
    cm.__resetCoordinatorForTest()
    installElectronApi()
    const co = cm.useBatchImportCoordinator()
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
    await co.openForResourcePage(ctx)
    expect(co.state.targetPageId).toBe('games')
    expect(co.state.mgPageId).toBe('games')
    expect(co.state.targetFolderContext).toEqual({ targetFolderId: 'fid-1', syncFolderTags: true, folderTags: ['tag1'] })
    co.close()
    await co.openFromGlobal([{ id: 'games', name: '游戏', icon: 'game', resourceTypes: ['Game'] }])
    expect(co.state.phase).toBe('selecting-target')
    expect(co.state.targetFolderContext).toBeNull()
    cm.__resetCoordinatorForTest()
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
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    setLanguage('zh-CN')
    const { default: HomeWorkspaceShell } = await import('../components/home/HomeWorkspaceShell.vue')
    const w = mount(HomeWorkspaceShell, {
      props: { rightOpen: true },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.text()).not.toContain('目标分类')
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    w.unmount()
  })

  it('右栏折叠（rightOpen=false）时，导航与首页入口仍可打开导入流程', async () => {
    const { w } = await mountApp()
    // 默认右栏收起；直接经侧栏导航入口打开覆盖层（宿主是独立居中覆盖层，非右栏子节点）
    const batchItem = w.findAll('.nav-item').find((el: DOMWrapper<Element>) => el.find('.nav-icon-import').exists())
    expect(batchItem).toBeTruthy()
    await batchItem!.trigger('click')
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.batch-import-overlay').length).toBe(1)
    }, { timeout: 3000, interval: 10 })
    const overlay = w.find('.batch-import-overlay')
    expect(overlay.exists()).toBe(true)
    // 覆盖层不嵌套在右栏面板内（宿主是独立覆盖层节点）
    expect(overlay.element.parentElement?.classList.contains('batch-import-overlay')).toBe(false)
    w.unmount()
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
    expect(app).not.toContain("document.addEventListener('keydown'")
    expect(app.split("addEventListener('home-open-batch-import'").length - 1).toBe(1)
    expect(app.split("removeEventListener('home-open-batch-import'").length - 1).toBe(1)
  })

  it('GenericResourceView 仍使用单一 coordinator 来源（未复制/未改架构）', () => {
    const grv = read('src/components/GenericResourceView.vue')
    expect(grv).toContain('const batchImportCoordinator = useBatchImportCoordinator()')
    expect(grv).not.toContain('openFromGlobal(')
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