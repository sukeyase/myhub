/**
 * Round 23A-17 —— App 壳层全局对话框宿主与启动遮罩组件化回归测试。
 *
 * 覆盖（对应任务行为验收 1～10 与“新测试必须检查真实生产入口和组件边界”）：
 *   1. App.vue 确实挂载三个宿主组件（GlobalDialogHost / GlobalBatchImportHost / AppBootOverlay）；
 *   2. 旧内联模板与重复处理器已从 App.vue 移除（覆盖层模板、ESC 注册、phase watcher、焦点治理、
 *      目标页构造、确认处理函数不再保留第二份）；
 *   3. home-open-batch-import 监听所有权仍在 App.vue，且注册/注销恰一次；
 *   4. GlobalBatchImportHost 拥有目标页构造、确认处理、phase watcher 与焦点治理的唯一所有权；
 *   5. 启动遮罩由 AppBootOverlay 持有（出现/消失时机仍由 App.vue 的 isLoading 控制）；
 *   6. 迁移后的 scoped 样式没有降级为无所有者的裸全局选择器；
 *   7. 类型逃逸门禁扫描新增组件与测试自身，并含自探针证明会拒绝坏样例。
 *
 * 环境：只访问 mock electronAPI / 内存路由 / 内存 SaveManager，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { Component, ComponentPublicInstance } from 'vue'
import ts from 'typescript'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

function parseVueScript(fileName: string, sourceText: string): ts.SourceFile {
  const script = sourceText.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)?.[1] ?? ''
  return ts.createSourceFile(fileName + '.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

function propertyName(name: ts.PropertyName | undefined): string | undefined {
  if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))) return name.text
  return undefined
}

function findObjectMethod(source: ts.SourceFile, objectName: string, methodName: string): ts.ObjectLiteralElementLike | undefined {
  let found: ts.ObjectLiteralElementLike | undefined
  function visit(node: ts.Node): void {
    if (found) return
    if (ts.isPropertyAssignment(node) && propertyName(node.name) === objectName && ts.isObjectLiteralExpression(node.initializer)) {
      found = node.initializer.properties.find(member => propertyName(member.name) === methodName)
      if (found) return
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function collectIdentifierNames(node: ts.Node): string[] {
  const names: string[] = []
  function visit(current: ts.Node): void {
    if (ts.isIdentifier(current)) names.push(current.text)
    ts.forEachChild(current, visit)
  }
  visit(node)
  return names
}

function collectCallNames(node: ts.Node): string[] {
  const names: string[] = []
  function visit(current: ts.Node): void {
    if (ts.isCallExpression(current)) {
      if (ts.isIdentifier(current.expression)) names.push(current.expression.text)
      if (ts.isPropertyAccessExpression(current.expression)) names.push(current.expression.name.text)
    }
    ts.forEachChild(current, visit)
  }
  visit(node)
  return names
}

// ============================================================================
// Part A：源码所有权与组件边界（静态读取真实生产文件）
// ============================================================================
describe('Round 23A-17：App 壳层全局对话框宿主与启动遮罩组件化（源码所有权）', () => {
  const appSource = read('src/App.vue')
  const dialogHostSource = read('src/components/app-shell/GlobalDialogHost.vue')
  const batchImportHostSource = read('src/components/app-shell/GlobalBatchImportHost.vue')
  const bootOverlaySource = read('src/components/app-shell/AppBootOverlay.vue')

  it('App.vue 挂载三个宿主组件：GlobalDialogHost / GlobalBatchImportHost / AppBootOverlay', () => {
    expect(appSource).toContain('<GlobalDialogHost')
    expect(appSource).toContain('<GlobalBatchImportHost')
    expect(appSource).toContain('<AppBootOverlay')
    // 宿主组件自身存在且非空
    expect(dialogHostSource.length).toBeGreaterThan(0)
    expect(batchImportHostSource.length).toBeGreaterThan(0)
    expect(bootOverlaySource.length).toBeGreaterThan(0)
  })

  it('通知仅投影到独立 notifications slot，GlobalDialogHost 与其他 modal 仍留在 overlays', () => {
    expect(appSource).toContain('<template #notifications>')
    expect(appSource).toContain(':ref="setNotificationTarget"')
    expect(appSource).toContain(':notification-target="notificationTarget"')
    expect(appSource).toContain('<template #overlays>')
    expect(appSource.indexOf('<GlobalDialogHost')).toBeGreaterThan(appSource.indexOf('<template #overlays>'))
    expect(appSource.indexOf('<GlobalBatchImportHost')).toBeGreaterThan(appSource.indexOf('<template #overlays>'))

    expect(dialogHostSource).toContain('<Teleport')
    expect(dialogHostSource).toContain(':disabled="!notificationTarget"')
    expect(dialogHostSource).toContain(':inline="true"')
    expect(dialogHostSource).toContain('notificationTarget')
    expect((dialogHostSource.match(/notificationService\.init/g) ?? [])).toHaveLength(1)
  })

  it('App.vue 已移除批量导入内联覆盖层模板，并保留导航 ESC 的单一监听', () => {
    expect(appSource).not.toContain("batchImportCoordinator.state.visible && batchImportCoordinator.state.phase === 'selecting-target'")
    expect(appSource).not.toContain('batch-import-overlay')
    expect(appSource).not.toContain('onTargetPageClick(')
    expect(appSource).toContain("document.addEventListener('keydown', this._sidebarEscapeHandler)")
    expect(appSource).not.toContain('batchImportEscHandler')
    expect((appSource.match(/document\.addEventListener\('keydown'/g) ?? [])).toHaveLength(1)
    expect((batchImportHostSource.match(/document\.addEventListener\('keydown'/g) ?? [])).toHaveLength(1)
    expect((batchImportHostSource.match(/document\.removeEventListener\('keydown'/g) ?? [])).toHaveLength(1)
  })

  it('App.vue 已移除批量导入重复处理器，但不限制导航自身的焦点治理 API', () => {
    const appScript = parseVueScript('App.vue', appSource)
    const batchImportOwnershipNames = [
      'buildBatchImportTargetPages',
      'onTargetPageClick',
      'onSharedBatchImportConfirm',
      'setupBatchImportModal',
      'teardownBatchImportModal',
      'batchImportTargetDialog',
      'batchImportPrevFocus',
      'batchImportModalCleanup',
      'batchImportEscHandler',
    ]
    const appIdentifiers = collectIdentifierNames(appScript)
    expect(appIdentifiers.filter(name => batchImportOwnershipNames.includes(name))).toEqual([])

    // App 可以观察协调器高层 phase 来让导航交出焦点，但不得在该 watcher 中重新接管导入流程。
    const phaseWatcher = findObjectMethod(appScript, 'watch', 'batchImportCoordinator.state.phase')
    expect(phaseWatcher).toBeDefined()
    const phaseWatcherCalls = collectCallNames(phaseWatcher!)
    expect(phaseWatcherCalls).toContain('syncNavigationOverlayFocus')
    expect(phaseWatcherCalls.filter(name => batchImportOwnershipNames.includes(name))).toEqual([])
  })

  it('home-open-batch-import subscription ownership remains in App.vue (ACCEPT-040)', () => {
    const subscriptionCount = appSource.split("onRendererEvent('home-open-batch-import'").length - 1
    expect(subscriptionCount).toBe(1)
    expect(appSource).toContain('rendererEventUnsubscribers.splice(0)')
  })

  it('GlobalBatchImportHost 拥有目标页构造、确认处理、phase watcher、焦点治理与 ESC 的唯一所有权', () => {
    expect(batchImportHostSource).toContain('buildBatchImportTargetPages')
    expect(batchImportHostSource).toContain('onSharedBatchImportConfirm')
    expect(batchImportHostSource).toContain('onTargetPageClick')
    // phase watcher：监听 coordinator 的 phase
    expect(batchImportHostSource).toContain('watch(')
    expect(batchImportHostSource).toContain('coordinator.state.phase')
    // 焦点治理 + 背景隔离
    expect(batchImportHostSource).toContain('activateFocusTrap')
    expect(batchImportHostSource).toContain('isolateBackground')
    // ESC 治理：宿主注册 document keydown
    expect(batchImportHostSource).toContain("document.addEventListener('keydown'")
    // 公开入口方法
    expect(batchImportHostSource).toContain('openBatchImport')
    expect(batchImportHostSource).toContain('defineExpose')
    // 服务单例仍是同一协调器，不新建第二套状态机
    expect(batchImportHostSource).toContain('useBatchImportCoordinator()')
  })

  it('GlobalDialogHost 承接五个全局对话框宿主并绑定服务单例', () => {
    expect(dialogHostSource).toContain('<fun-notification')
    expect(dialogHostSource).toContain('<fun-alert')
    expect(dialogHostSource).toContain('<InsertDriveDialog')
    expect(dialogHostSource).toContain('<fun-confirm-dialog')
    expect(dialogHostSource).toContain('<FunModal')
    expect(dialogHostSource).toContain('changelogEntries.length > 0')
    expect(dialogHostSource).toContain('registerInsertDriveDialog')
    expect(dialogHostSource).toContain('notificationService.init')
    expect(dialogHostSource).toContain('alertService.init')
    expect(dialogHostSource).toContain('confirmService.init')
  })

  it('AppBootOverlay 承接启动遮罩（时序由 App.vue 的 isLoading 控制，不改变启动流程）', () => {
    expect(bootOverlaySource).toContain('v-if="visible"')
    expect(bootOverlaySource).toContain('withDefaults(defineProps<')
    expect(bootOverlaySource).toContain('visible: boolean')
    expect(bootOverlaySource).toContain('appTitle?: string')
    expect(bootOverlaySource).toContain('<FunLoading')
    // App.vue 传入 isLoading 与当前品牌标题，品牌文案由 App 的 appTitle 所有。
    expect(appSource).toContain('<AppBootOverlay :visible="isLoading" :app-title="appTitle"')
  })

  it('迁移后的 scoped 样式没有降级为无所有者的裸全局选择器', () => {
    // 启动遮罩样式归 AppBootOverlay scoped 所有，使用新的 grm-desktop 命名空间。
    expect(bootOverlaySource).toMatch(/<style scoped>/)
    expect(bootOverlaySource).toMatch(/\.grm-desktop-boot-overlay\s*\{/)
    expect(bootOverlaySource).toMatch(/\.grm-desktop-boot-overlay__content\s*\{/)
    // 版本弹窗样式归 GlobalDialogHost scoped 所有
    expect(dialogHostSource).toMatch(/<style scoped>/)
    expect(dialogHostSource).toMatch(/\.version-modal-body\s*\{/)
    // App.vue 不再保留这两份样式（所有权已迁移）
    expect(appSource).not.toContain('.version-modal-body')
    // 批量导入布局样式仍由既有共享文件 batch-import-overlay.scss 持有（设计如此，非无所有者裸全局）
    const shared = read('src/styles/components/batch-import-overlay.scss')
    expect(shared).toMatch(/\.batch-import-overlay\s*\{/)
    expect(shared).toMatch(/\.batch-import-content\s*\{/)
  })
})

// ============================================================================
// Part B：类型逃逸门禁（TS AST，扫描新增组件与测试自身，含自探针）
// ============================================================================

interface TypeEscapeViolation {
  line: number
  kind: 'as-any' | 'as-unknown' | 'as-unknown-as' | 'ts-ignore' | 'ts-nocheck'
}

/**
 * 只检查真实语法节点（AsExpression）与真实注释范围；不扫描字符串/正则/注释中的术语，
 * 因此不会把测试描述、检测正则或注释里的术语自指当作逃逸。
 */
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

describe('Round 23A-17：新增文件与测试自身无类型逃逸（含自探针）', () => {
  it('三个新宿主组件与 App.vue 无类型逃逸（App.vue 的 legacy as-any 豁免，仅关心编译抑制指令与 unknown 链）', () => {
    for (const path of ['src/components/app-shell/GlobalDialogHost.vue', 'src/components/app-shell/GlobalBatchImportHost.vue', 'src/components/app-shell/AppBootOverlay.vue']) {
      const violations = findForbiddenTypeEscapes(path, read(path))
      expect(violations, path + ' 应无类型逃逸: ' + JSON.stringify(violations)).toHaveLength(0)
    }
    // App.vue：允许既有 legacy as-any（历史债务），但禁止 unknown 链/编译抑制指令新增
    const appViolations = findForbiddenTypeEscapes('App.vue', read('src/App.vue')).filter((v) => v.kind !== 'as-any')
    expect(appViolations, 'App.vue 不应含 unknown 链断言或编译抑制指令: ' + JSON.stringify(appViolations)).toHaveLength(0)
  })

  it('门禁扫描测试自身：当前测试文件无类型逃逸（不自指误报）', () => {
    const self = readFileSync(resolve(ROOT, 'src/tests/round23-app-shell-global-dialog-host-componentization.spec.ts'), 'utf8')
    const violations = findForbiddenTypeEscapes('round23-app-shell-global-dialog-host-componentization.spec.ts', self)
    expect(violations, '测试自身不应含类型逃逸: ' + JSON.stringify(violations)).toHaveLength(0)
  })

  it('自探针：门禁会拒绝坏样例（as any / unknown 链 / @ts-ignore / @ts-nocheck），并放过正常断言', () => {
    // 坏样例：as any
    expect(findForbiddenTypeEscapes('probe-any.ts', 'const a = b as any').some((v) => v.kind === 'as-any')).toBe(true)
    // 坏样例：as unknown as X 嵌套链
    expect(findForbiddenTypeEscapes('probe-unknown.ts', 'const a = b as unknown as Foo').some((v) => v.kind === 'as-unknown-as')).toBe(true)
    // 坏样例：单行编译抑制指令注释
    expect(findForbiddenTypeEscapes('probe-ignore.ts', '// @ts-ignore\nconst a = 1').some((v) => v.kind === 'ts-ignore')).toBe(true)
    // 坏样例：整文件编译抑制指令注释
    expect(findForbiddenTypeEscapes('probe-nocheck.ts', '// @ts-nocheck\nconst a = 1').some((v) => v.kind === 'ts-nocheck')).toBe(true)
    // 正常样例：明确的非 any/unknown 类型断言不视为逃逸
    expect(findForbiddenTypeEscapes('probe-ok.ts', 'const el: HTMLElement = document.querySelector(".x") as HTMLElement')).toHaveLength(0)
    // 字符串/正则/注释中的术语不误报
    expect(findForbiddenTypeEscapes('probe-string.ts', 'const s = "const a = b as any"')).toHaveLength(0)
  })
})

// ============================================================================
// Part C：真实生产入口集成（mount App，验证 home-open-batch-import → 宿主 → coordinator → 覆盖层）
// ============================================================================
interface BatchImportCoordinatorTestApi {
  state: { phase: string }
  close(): void
}

interface AppVm {
  pages: Array<{ id: string; isHidden: boolean }>
  isLoading: boolean
  batchImportCoordinator: BatchImportCoordinatorTestApi
  openSidebarBatchImport(): void
}

type SmartImportEmitter = (name: 'collections-open-smart-package-import', detail: void) => void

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
    importScanSelectedSources: vi.fn().mockResolvedValue({ success: false, code: 'CANCELLED', message: 'Cancelled' }),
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

async function mountApp(): Promise<{ w: VueWrapper; vm: AppVm; router: Router; emitRendererEvent: SmartImportEmitter }> {
  vi.resetModules()
  const { default: App } = await import('../App.vue')
  const { emitRendererEvent } = await import('../services/rendererEventBus')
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
  // 只等待壳层初始化完成（pages 加载在 mock 环境下可能为 0，不影响宿主目标选择流程）
  await vi.waitFor(() => {
    expect(vm.isLoading).toBe(false)
  }, { timeout: 5000, interval: 20 })
  return { w, vm, router, emitRendererEvent }
}

describe('Round 23A-17：真实 App.vue 集成（home-open-batch-import → 宿主 → coordinator → 覆盖层）', () => {
  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('首页入口（home-open-batch-import 事件）打开同一个 coordinator，覆盖层经宿主渲染', async () => {
    const { w, vm } = await mountApp()
    expect(vm.batchImportCoordinator.state.phase).not.toBe('selecting-target')
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    const overlay = w.find('.batch-import-overlay')
    expect(overlay.exists()).toBe(true)
    expect(overlay.find('.batch-import-content').exists()).toBe(true)
    w.unmount()
  })

  it('Collections smart-package event enters folder auto scan through the App-owned host', async () => {
    installElectronApi()
    const { w, emitRendererEvent } = await mountApp()
    const api = window.electronAPI as Record<string, any>

    emitRendererEvent('collections-open-smart-package-import', undefined)
    await vi.waitFor(() => {
      expect(api.importScanSelectedSources).toHaveBeenCalledOnce()
    }, { timeout: 3000, interval: 10 })

    expect(api.importScanSelectedSources).toHaveBeenCalledWith(expect.objectContaining({
      source: 'folder', mode: 'auto', operationId: expect.any(Number),
    }))
    w.unmount()
  }, 10000)

  it('侧栏入口（openSidebarBatchImport）同样经宿主打开同一 coordinator 覆盖层', async () => {
    const { w, vm } = await mountApp()
    // 通过 App 实例方法直接触发侧栏入口（与 AppSidebar @batch-import 绑定一致）
    vm.openSidebarBatchImport()
    await flushPromises()
    expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    expect(w.find('.batch-import-overlay').exists()).toBe(true)
    w.unmount()
  })

  it('覆盖层关闭（coordinator.close）后焦点/phase 恢复，宿主不残留监听', async () => {
    const { w, vm } = await mountApp()
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    await vi.waitFor(() => {
      expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    }, { timeout: 3000, interval: 10 })
    // ESC 关闭（document keydown 由宿主注册）
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(vm.batchImportCoordinator.state.phase).not.toBe('selecting-target')
    expect(w.find('.batch-import-overlay').exists()).toBe(false)
    w.unmount()
  })
})

// ============================================================================
// Part D：版本弹窗关闭持久化语义（ACCEPT-089 P1 返工）
//   真实 GlobalDialogHost + 真实 FunModal，覆盖三条关闭入口、保存成功/失败收敛、
//   isFolderWindow 隐藏与“点击内容区不误关”。只使用内存路由 + mock electronAPI + SaveManager 钩子。
// ============================================================================

interface VersionModalAppVm extends AppVm {
  showVersionModal: boolean
  isFolderWindow: boolean
}

// 版本弹窗测试需要真实 FunModal（不 stub），以验证三条关闭入口到 App.onVersionModalClose 的持久化链路。
const VERSION_STUBS: Record<string, Component> = Object.fromEntries(
  Object.entries(STUBS).filter(([name]) => name !== 'FunModal'),
) as Record<string, Component>

type SaveManagerApi = typeof import('../utils/SaveManager').default
let restoreVersionChangelogFixture: (() => void) | null = null

async function mountVersionApp(opts: { folderWindow?: boolean } = {}): Promise<{ w: VueWrapper; vm: VersionModalAppVm; saveManager: SaveManagerApi }> {
  installElectronApi()
  vi.resetModules()
  // 版本关闭链路只验证非空记录分支；生产数据默认保持空数组。
  const changelog = await import('../data/changelog')
  const fixture = { version: 'v-test', date: '2099-01-01', features: ['test'] }
  changelog.changelogEntries.push(fixture)
  restoreVersionChangelogFixture?.()
  restoreVersionChangelogFixture = () => {
    const fixtureIndex = changelog.changelogEntries.indexOf(fixture)
    if (fixtureIndex >= 0) changelog.changelogEntries.splice(fixtureIndex, 1)
  }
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
  const homeRoute = { path: '/', name: 'home', component: { template: '<div class="stub-page" />' } }
  const folderRoute = { path: '/folder', name: 'folder', component: { template: '<div class="stub-page" />' }, meta: { isFolderWindow: true } }
  const routes = opts.folderWindow ? [folderRoute] : [homeRoute, { path: '/games', name: 'games', component: { template: '<div class="stub-page" />' } }]
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(opts.folderWindow ? folderRoute : homeRoute)
  await router.isReady()
  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, { global: { plugins: [pinia, router, i18n], stubs: VERSION_STUBS }, attachTo: document.body })
  await flushPromises()
  const vm = w.vm as ComponentPublicInstance & VersionModalAppVm
  await vi.waitFor(() => {
    expect(vm.isLoading).toBe(false)
  }, { timeout: 5000, interval: 20 })
  if (!opts.folderWindow) {
    // fixture 含一条发布记录，且 loadSettings 不含 hasShowUpdateDialog → 弹窗应出现
    await vi.waitFor(() => {
      expect(vm.showVersionModal).toBe(true)
    }, { timeout: 5000, interval: 20 })
  }
  return { w, vm, saveManager }
}

describe('Round 23A-17 返工：版本弹窗关闭持久化语义（真实 GlobalDialogHost + FunModal）', () => {
  afterEach(() => {
    // 显式归还本测试注入的非空记录，不依赖 vi.resetModules 的隐式隔离。
    restoreVersionChangelogFixture?.()
    restoreVersionChangelogFixture = null
    delete window.electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('点击底部“知道了”：App 持久化关闭回调恰好一次，saveSettings 恰好一次，保存 hasShowUpdateDialog===true', async () => {
    const { w, vm, saveManager } = await mountVersionApp()
    // 真实 FunModal 渲染
    expect(w.find('.fun-modal__overlay').exists()).toBe(true)
    expect(w.find('.btn-confirm').exists()).toBe(true)
    // 清空启动期 init 产生的设置读写调用，只统计本次用户关闭动作
    vi.mocked(saveManager.loadSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockClear()
    await w.find('.btn-confirm').trigger('click')
    await flushPromises()
    expect(vm.showVersionModal).toBe(false)
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    const savedArg = vi.mocked(saveManager.saveSettings).mock.calls[0][0]
    expect(savedArg.hasShowUpdateDialog).toBe(true)
    w.unmount()
  })

  it('点击 FunModal 右上角关闭按钮：同样恰好一次持久化关闭回调与一次保存', async () => {
    const { w, vm, saveManager } = await mountVersionApp()
    expect(w.find('.fun-modal__close').exists()).toBe(true)
    vi.mocked(saveManager.loadSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockClear()
    await w.find('.fun-modal__close').trigger('click')
    await flushPromises()
    expect(vm.showVersionModal).toBe(false)
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    const savedArg = vi.mocked(saveManager.saveSettings).mock.calls[0][0]
    expect(savedArg.hasShowUpdateDialog).toBe(true)
    w.unmount()
  })

  it('对 .fun-modal__overlay 做真实 self mousedown：同样恰好一次持久化关闭回调与一次保存', async () => {
    const { w, vm, saveManager } = await mountVersionApp()
    const overlay = w.find('.fun-modal__overlay')
    expect(overlay.exists()).toBe(true)
    vi.mocked(saveManager.loadSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockClear()
    await overlay.trigger('mousedown')
    await flushPromises()
    expect(vm.showVersionModal).toBe(false)
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    const savedArg = vi.mocked(saveManager.saveSettings).mock.calls[0][0]
    expect(savedArg.hasShowUpdateDialog).toBe(true)
    w.unmount()
  })

  it('点击弹窗内容区域不得触发遮罩关闭（.self 守卫），弹窗保持打开、不保存', async () => {
    const { w, vm, saveManager } = await mountVersionApp()
    const content = w.find('.fun-modal__content')
    expect(content.exists()).toBe(true)
    vi.mocked(saveManager.loadSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockClear()
    await content.trigger('mousedown')
    await flushPromises()
    expect(vm.showVersionModal).toBe(true) // 仍打开
    expect(w.find('.btn-confirm').exists()).toBe(true)
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    w.unmount()
  })

  it('保存失败：弹窗仍关闭，rejection 被收敛为 warning，无 unhandled rejection，不重复保存', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    const { w, vm, saveManager } = await mountVersionApp()
    vi.mocked(saveManager.loadSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockClear()
    vi.mocked(saveManager.saveSettings).mockRejectedValueOnce(new Error('save failed'))
    await w.find('.btn-confirm').trigger('click')
    await flushPromises()
    process.off('unhandledRejection', onUnhandled)
    expect(vm.showVersionModal).toBe(false)
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalled()
    expect(unhandled).toHaveLength(0)
    w.unmount()
  })

  it('isFolderWindow=true 且有发布记录时不渲染 FunModal（版本弹窗不显示）', async () => {
    const { w } = await mountVersionApp({ folderWindow: true })
    // mountVersionApp 已显式注入一条非空发布记录，此处验证 folder-window 守卫本身。
    expect(w.find('.fun-modal__overlay').exists()).toBe(false)
    expect(w.find('.btn-confirm').exists()).toBe(false)
    expect(w.find('.fun-modal__close').exists()).toBe(false)
    w.unmount()
  })
})
