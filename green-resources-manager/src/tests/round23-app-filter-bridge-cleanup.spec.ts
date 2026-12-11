/**
 * 第23阶段 23A-15 — App 壳层死筛选镜像与全局筛选事件桥清理。
 *
 * 目标：证明 App.vue 与 ResourceView.vue 删除的筛选壳层镜像/全局窗口事件桥是死代码，
 * 且删除后 MyhubResourceView.vue 的页面内本地筛选链（FilterSidebar + pageFilterData +
 * dispatchFilterSelect/Exclude/Clear → handleFilterEvent）保持真实工作。
 *
 * 覆盖（对应任务要求 1～14）：
 *   1. App.vue 不再导入或注册 FilterSidebar；
 *   2. App.vue 不再声明筛选镜像状态（showFilterSidebar/isFilterSidebarLoading/currentFilterData）
 *      与桥接方法（resetFilterData/updateFilterData/onFilterSelect/onFilterExclude/onFilterClear）；
 *   3. App.vue 不再监听 filter-data-updated；
 *   4. App.vue 不再 dispatch filter-select / filter-exclude / filter-clear / filter-request-update；
 *   5. ResourceView.vue 不再注册上述四个 window 事件；
 *   6. ResourceView.vue 不再向上 emit filter-data-updated；
 *   7. ResourceView.vue 卸载不遗留筛选事件监听（其源码不含任何 addEventListener/removeEventListener）；
 *   8. MyhubResourceView.vue 模板保留筛选控件与公开输入事件；MyhubResourceViewSetup.ts
 *      持有 FilterSidebar 注册、筛选状态/桥接 action 与 mounted 初始化；typed bridge 仍可调用；
 *   9. GenericResourceView 页面内筛选选择/排除/清除经 handleFilterEvent 仍可调用；
 *  10. 页面初始挂载仍生成筛选数据（mounted → extractAllFilters + updateFilterData → publishFilterData，
 *      使 pageFilterLoading 由 true → false）；
 *  11. ResourceView.vue 仍以 :key="pageConfig.id" 驱动页面切换，GenericResourceView mounted 仍重新
 *      extractAllFilters + updateFilterData（资源页切换后由当前 GRV 重新初始化）；
 *  12. GRV 左辅助区仍渲染 FilterSidebar（真实挂载断言 .filter-sidebar）；
 *  13. App.vue route watch 的插件视图关闭、persistCurrentView 仍保留，且不强制展开菜单；
 *  14. 本测试与修改后的 ResourceView.vue 无 any / as any / unknown as X / @ts-ignore / @ts-nocheck。
 *
 * 全部只访问 mock electronAPI / 内存路由 / 内存，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import type { Component, ComponentPublicInstance } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

// ============================================================================
// 唯一需要隔离的全局依赖：通知服务（GRV 真实挂载会用到通知 API）
// ============================================================================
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

const APP_SRC = 'src/App.vue'
const RESOURCE_VIEW_SRC = 'src/components/ResourceView.vue'
const GRV_SRC = 'src/components/MyhubResourceView.vue'
const GRV_SETUP_SRC = 'src/components/MyhubResourceViewSetup.ts'
const FILTER_BRIDGE_SRC = 'src/components/myhub-resource-view/useMyhubFilterBridge.ts'

// 禁止的类型逃逸标记（本测试所有源码守卫使用统一判定）
const FORBIDDEN_PATTERNS = ['@ts-ignore', '@ts-nocheck', 'as unknown as', 'unknown as']

function readSource(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), 'utf8')
}

function hasForbidden(raw: string): string | null {
  for (const p of FORBIDDEN_PATTERNS) {
    if (raw.includes(p)) return p
  }
  return null
}

// ============================================================================
// 1. App.vue 死镜像与全局桥删除
// ============================================================================
describe('App.vue 死筛选镜像与全局筛选事件桥已删除', () => {
  let src: string

  beforeEach(() => {
    src = readSource(APP_SRC)
  })

  it('1. 不再导入或注册 FilterSidebar', () => {
    expect(src).not.toContain('FilterSidebar')
    expect(src).not.toContain('import FilterSidebar from')
  })

  it('2. 不再声明筛选镜像状态与桥接方法', () => {
    expect(src).not.toContain('showFilterSidebar')
    expect(src).not.toContain('isFilterSidebarLoading')
    expect(src).not.toContain('currentFilterData')
    expect(src).not.toContain('resetFilterData')
    expect(src).not.toContain('updateFilterData')
    expect(src).not.toContain('onFilterSelect')
    expect(src).not.toContain('onFilterExclude')
    expect(src).not.toContain('onFilterClear')
  })

  it('3. 不再监听 filter-data-updated', () => {
    expect(src).not.toContain('filter-data-updated')
  })

  it('4. 不再 dispatch filter-select / filter-exclude / filter-clear / filter-request-update', () => {
    expect(src).not.toContain("new CustomEvent('filter-select'")
    expect(src).not.toContain("new CustomEvent('filter-exclude'")
    expect(src).not.toContain("new CustomEvent('filter-clear'")
    expect(src).not.toContain("new CustomEvent('filter-request-update'")
    expect(src).not.toContain('filter-select')
    expect(src).not.toContain('filter-exclude')
    expect(src).not.toContain('filter-clear')
    expect(src).not.toContain('filter-request-update')
  })

  it('13. route watch 保留插件关闭与 persistCurrentView，且不强制展开菜单', () => {
    const routeWatchStart = src.indexOf('this.$watch(')
    expect(routeWatchStart).toBeGreaterThanOrEqual(0)
    const routeWatchEnd = src.indexOf('{ immediate: true }', routeWatchStart)
    expect(routeWatchEnd).toBeGreaterThan(routeWatchStart)
    const routeWatch = src.slice(routeWatchStart, routeWatchEnd)

    expect(routeWatch).toContain('() => this.$route')
    expect(routeWatch).toContain('this.closePluginView()')
    expect(routeWatch).toContain('this.navigation.persistCurrentView()')
    expect(routeWatch).not.toContain('this.isHomeMenuExpanded = true')
  })

  it('14. App.vue 不新增类型逃逸（既有 as any 属历史代码，不在本阶段范围）', () => {
    expect(hasForbidden(src)).toBeNull()
  })
})

// ============================================================================
// 2. ResourceView.vue 桥与窗口监听删除，且仍透传 pageConfig
// ============================================================================
describe('ResourceView.vue 全局筛选事件桥已删除且仍透传 pageConfig', () => {
  let src: string

  beforeEach(() => {
    src = readSource(RESOURCE_VIEW_SRC)
  })

  it('5. 不再注册四个 window 筛选事件', () => {
    expect(src).not.toContain("addEventListener('filter-select'")
    expect(src).not.toContain("addEventListener('filter-exclude'")
    expect(src).not.toContain("addEventListener('filter-clear'")
    expect(src).not.toContain("addEventListener('filter-request-update'")
    expect(src).not.toContain('filter-select')
    expect(src).not.toContain('filter-exclude')
    expect(src).not.toContain('filter-clear')
    expect(src).not.toContain('filter-request-update')
  })

  it('6. 不再向上 emit filter-data-updated', () => {
    expect(src).not.toContain('filter-data-updated')
    expect(src).not.toContain('$emit')
    expect(src).not.toContain('emit')
    expect(src).not.toContain('emits')
  })

  it('7. 卸载不遗留筛选事件监听（源码无任何 addEventListener / removeEventListener）', () => {
    expect(src).not.toContain('addEventListener')
    expect(src).not.toContain('removeEventListener')
    expect(src).not.toContain('onMounted')
    expect(src).not.toContain('onUnmounted')
    expect(src).not.toContain('handleFilterEvent')
    expect(src).not.toContain('handleGlobalFilterEvent')
    expect(src).not.toContain('handleFilterUpdateRequest')
    expect(src).not.toContain('expose')
  })

  it('仍透传 pageConfig 到 MyhubResourceView 并按 pageConfig.id 键控重挂载', () => {
    expect(src).toContain('MyhubResourceView')
    expect(src).toContain(':page-config="pageConfig"')
    expect(src).toContain(':key="pageConfig.id"')
  })

  it('14. ResourceView.vue 无 any / as any / as unknown as / @ts-ignore / @ts-nocheck', () => {
    expect(src).not.toContain(' as any')
    expect(src).not.toContain('as any')
    expect(hasForbidden(src)).toBeNull()
  })
})

// ============================================================================
// 3. MyhubResourceView 模板、Setup owner 与 typed bridge 分别保留各自职责
// ============================================================================
describe('MyhubResourceView 页面内筛选链按当前 owner 保留且不含窗口事件桥', () => {
  it('8. SFC 模板仍渲染 FilterSidebar 并保留公开 props / 事件绑定', () => {
    const src = readSource(GRV_SRC)
    expect(src).toContain('<FilterSidebar')
    expect(src).toContain(':filters="pageFilterData.filters"')
    expect(src).toContain(':is-loading="pageFilterLoading"')
    expect(src).toContain(':scope-key="filterPresentationScopeKey"')
    expect(src).toContain('@filter-select="dispatchFilterSelect"')
    expect(src).toContain('@filter-exclude="dispatchFilterExclude"')
    expect(src).toContain('@filter-clear="dispatchFilterClear"')
  })

  it('8b. Setup owner 注册 FilterSidebar 并公开本地筛选状态与真实桥接 actions', () => {
    const setup = readSource(GRV_SETUP_SRC)
    expect(setup).toContain("import FilterSidebar from './FilterSidebar.vue'")
    expect(setup).toContain('FilterSidebar,')
    expect(setup).toContain("import { useMyhubFilterBridge }")
    expect(setup).toContain('const resourceFilterBridge = useMyhubFilterBridge({')
    expect(setup).toContain('pageFilterData,')
    expect(setup).toContain('dispatchFilterSelect,')
    expect(setup).toContain('dispatchFilterExclude,')
    expect(setup).toContain('dispatchFilterClear,')
    expect(setup).toContain('filterBridgeActions: {')
    expect(setup).toContain('updateFilterData: resourceFilterBridge.updateFilterData')
    expect(setup).toContain('handleFilterEvent: resourceFilterBridge.handleFilterEvent')
  })

  it('8c. typed filter bridge owns the mirror, validates event input, and forwards each filter branch', () => {
    const bridge = readSource(FILTER_BRIDGE_SRC)
    expect(bridge).toContain("export type MyhubFilterEvent = 'filter-select' | 'filter-exclude' | 'filter-clear'")
    expect(bridge).toContain('export interface MyhubFilterBridgeOptions<T>')
    expect(bridge).toContain('const pageFilterData')
    expect(bridge).toContain('const pageFilterLoading')
    expect(bridge).toContain("handleFilterEvent('filter-select', payload)")
    expect(bridge).toContain("handleFilterEvent('filter-exclude', payload)")
    expect(bridge).toContain("handleFilterEvent('filter-clear', filterKey)")
    expect(bridge).toContain('filterBy${suffix}')
    expect(bridge).toContain('excludeBy${suffix}')
    expect(bridge).toContain('clear${suffix}Filter')
    expect(bridge).not.toContain('getCurrentInstance')
  })

  it('8d. SFC 与 Setup 不依赖已删除的 window 筛选事件桥', () => {
    const sources = [readSource(GRV_SRC), readSource(GRV_SETUP_SRC)]
    for (const src of sources) {
      expect(src).not.toContain("window.addEventListener('filter-")
      expect(src).not.toContain("window.dispatchEvent(new CustomEvent('filter-")
      expect(src).not.toContain("new CustomEvent('filter-request-update'")
    }
  })

  it('11. Setup mounted 仍重新 extractAllFilters + updateFilterData（页面切换后由当前 GRV 初始化）', () => {
    const src = readSource(GRV_SETUP_SRC)
    expect(src).toContain('async mounted()')
    expect(src).toContain('this.extractAllFilters()')
    expect(src).toContain('this.updateFilterData()')
  })
})

// ============================================================================
// 4. GenericResourceView 真实挂载：初始筛选数据生成 + 左辅助区 FilterSidebar + handleFilterEvent 可调用
// ============================================================================
describe('GenericResourceView 页面内筛选仍真实工作（真实挂载）', () => {
  const GRV_STUBS: Record<string, Component> = {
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
    AppStateBlock: { template: '<div class="stub-state-block"><slot /></div>' },
  }

  type FixtureStageResult<T> =
    | { status: 'completed'; value: T }
    | { status: 'cancelled' }

  type FixtureWrapper = ReturnType<typeof mount>

  type OwnedMountAttempt = {
    active: boolean
    activeAttemptsBefore: number
    cancelled: Promise<void>
    cancel: () => void
    host: HTMLDivElement
    wrapper?: FixtureWrapper
  }

  type MountedFixture = {
    attempt: OwnedMountAttempt
    wrapper: FixtureWrapper
  }

  function fixtureErrorWithCauses(message: string, causes: unknown[]): Error {
    const error = new Error(message) as Error & { causes?: unknown[] }
    error.name = 'FixtureCleanupError'
    error.causes = causes
    return error
  }

  const mountAttempts = new Set<OwnedMountAttempt>()
  const fixtureDiagnosticEnabled = process.env.GRM_FIXTURE_DIAGNOSTIC === '1'
  let baselineElectronApiDescriptor: PropertyDescriptor | undefined
  let baselineDescriptorCaptured = false
  let originalElectronApiDescriptor: PropertyDescriptor | undefined
  let externalSentinel: HTMLDivElement | undefined
  let externalSentinelSnapshot: string | undefined

  function samePropertyDescriptor(
    actual: PropertyDescriptor | undefined,
    expected: PropertyDescriptor | undefined,
  ): boolean {
    if (!actual || !expected) return actual === expected
    return actual.configurable === expected.configurable
      && actual.enumerable === expected.enumerable
      && actual.writable === expected.writable
      && Object.is(actual.value, expected.value)
      && actual.get === expected.get
      && actual.set === expected.set
  }

  function recordFixtureStage(
    stage: string,
    status: 'started' | 'completed' | 'failed' | 'cancelled',
    startedAt: number,
    detail: Record<string, string | number | boolean> = {},
  ): void {
    if (!fixtureDiagnosticEnabled) return
    const elapsedMs = Math.round((performance.now() - startedAt) * 100) / 100
    console.error(`[GRM_FIXTURE_DIAGNOSTIC] ${JSON.stringify({ stage, status, elapsedMs, ...detail })}`)
  }

  function observeSyncFixtureStage<T>(
    attempt: OwnedMountAttempt,
    stage: string,
    run: () => T,
    detail: Record<string, string | number | boolean> = {},
  ): FixtureStageResult<T> {
    const startedAt = performance.now()
    if (!attempt.active) {
      recordFixtureStage(stage, 'cancelled', startedAt, detail)
      return { status: 'cancelled' }
    }
    recordFixtureStage(stage, 'started', startedAt, detail)
    try {
      const value = run()
      recordFixtureStage(stage, 'completed', startedAt, detail)
      return { status: 'completed', value }
    } catch (error) {
      recordFixtureStage(stage, 'failed', startedAt, detail)
      throw error
    }
  }

  function reportCancelledFixtureStage<T>(
    result: FixtureStageResult<T>,
    fixtureStartedAt: number,
  ): result is Extract<FixtureStageResult<T>, { status: 'cancelled' }> {
    if (result.status !== 'cancelled') return false
    recordFixtureStage('fixture_total', 'cancelled', fixtureStartedAt)
    return true
  }

  async function observeAsyncFixtureStage<T>(
    attempt: OwnedMountAttempt,
    stage: string,
    run: () => Promise<T>,
  ): Promise<FixtureStageResult<T>> {
    const startedAt = performance.now()
    if (!attempt.active) {
      recordFixtureStage(stage, 'cancelled', startedAt)
      return { status: 'cancelled' }
    }
    recordFixtureStage(stage, 'started', startedAt)

    let pending: Promise<T>
    try {
      pending = run()
    } catch (error) {
      recordFixtureStage(stage, 'failed', startedAt)
      throw error
    }

    try {
      const result = await Promise.race([
        pending.then((value) => ({ status: 'completed' as const, value })),
        attempt.cancelled.then(() => ({ status: 'cancelled' as const })),
      ])
      if (result.status === 'cancelled' || !attempt.active) {
        recordFixtureStage(stage, 'cancelled', startedAt)
        return { status: 'cancelled' }
      }
      recordFixtureStage(stage, 'completed', startedAt)
      return result
    } catch (error) {
      recordFixtureStage(stage, 'failed', startedAt)
      throw error
    }
  }

  function createMountAttempt(): OwnedMountAttempt {
    const activeAttemptsBefore = mountAttempts.size
    const host = document.createElement('div')
    host.dataset.testOwner = 'round23-grv-filter-fixture'
    document.body.append(host)

    let resolveCancelled!: () => void
    const cancelled = new Promise<void>((resolve) => {
      resolveCancelled = resolve
    })

    let attempt!: OwnedMountAttempt
    attempt = {
      active: true,
      activeAttemptsBefore,
      cancelled,
      host,
      cancel: () => {
        if (!attempt.active) return
        attempt.active = false
        resolveCancelled()
      },
    }
    mountAttempts.add(attempt)
    return attempt
  }

  function installMockElectronApi(api: Record<string, unknown>): void {
    const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    if (current && !current.configurable) {
      if (!('value' in current) || current.writable !== true) {
        throw new Error('Cannot safely replace the existing electronAPI fixture')
      }
      Object.defineProperty(window, 'electronAPI', { value: api })
      return
    }

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: current?.enumerable ?? true,
      writable: true,
      value: api,
    })
  }

  function releaseMountAttempt(attempt: OwnedMountAttempt): void {
    const startedAt = performance.now()
    recordFixtureStage('fixture_cleanup', 'started', startedAt, {
      ownedAttempts: mountAttempts.size,
    })
    const cleanupErrors: unknown[] = []
    attempt.cancel()

    if (attempt.wrapper) {
      const wrapper = attempt.wrapper
      attempt.wrapper = undefined
      try {
        wrapper.unmount()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    try {
      attempt.host.remove()
    } catch (error) {
      cleanupErrors.push(error)
    }
    mountAttempts.delete(attempt)

    recordFixtureStage(
      'fixture_cleanup',
      cleanupErrors.length === 0 ? 'completed' : 'failed',
      startedAt,
      { ownedAttempts: mountAttempts.size },
    )
    if (cleanupErrors.length === 1) throw cleanupErrors[0]
    if (cleanupErrors.length > 1) {
      throw fixtureErrorWithCauses('Failed to release the owned GRV mount fixture', cleanupErrors)
    }
  }

  beforeAll(async () => {
    // Warm the exact real component graph before fixture module resets. The reset
    // still exercises a fresh component import; this keeps the first public mount
    // within Vitest's default per-test budget without extending that budget.
    await import('../components/MyhubResourceView.vue')
  })

  beforeEach(() => {
    originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    if (!baselineDescriptorCaptured) {
      baselineElectronApiDescriptor = originalElectronApiDescriptor
      baselineDescriptorCaptured = true
    }
    externalSentinel = document.createElement('div')
    externalSentinel.dataset.testOwner = 'outside-grv-fixture'
    externalSentinel.textContent = 'outside-grv-fixture'
    externalSentinelSnapshot = externalSentinel.outerHTML
    document.body.append(externalSentinel)
  })

  afterEach(() => {
    const cleanupErrors: unknown[] = []
    for (const attempt of [...mountAttempts]) {
      try {
        releaseMountAttempt(attempt)
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    try {
      if (originalElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
      } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Could not remove the owned electronAPI fixture')
      }
      if (!samePropertyDescriptor(
        Object.getOwnPropertyDescriptor(window, 'electronAPI'),
        originalElectronApiDescriptor,
      )) {
        throw new Error('The original electronAPI property descriptor was not restored')
      }
    } catch (error) {
      cleanupErrors.push(error)
    }

    const sentinelPreserved = Boolean(
      externalSentinel
        && externalSentinel.parentNode === document.body
        && document.body.contains(externalSentinel)
        && externalSentinel.outerHTML === externalSentinelSnapshot,
    )
    recordFixtureStage('fixture_cleanup_sentinel', sentinelPreserved ? 'completed' : 'failed', performance.now(), {
      sentinelPreserved,
    })
    if (!sentinelPreserved) cleanupErrors.push(new Error('Fixture cleanup removed the outside sentinel'))
    try {
      externalSentinel?.remove()
    } catch (error) {
      cleanupErrors.push(error)
    } finally {
      externalSentinel = undefined
      externalSentinelSnapshot = undefined
      try {
        vi.restoreAllMocks()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    if (cleanupErrors.length === 1) throw cleanupErrors[0]
    if (cleanupErrors.length > 1) {
      throw fixtureErrorWithCauses('GRV fixture afterEach cleanup failed', cleanupErrors)
    }
  })

  function makeReadJsonFile() {
    return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
      const { existsSync, readdirSync, readFileSync: rfs } = await import('node:fs')
      const { resolve: rp } = await import('node:path')
      if (!/^configs\/pages\/[\w.-]+\.json$/.test(filePath)) {
        return { success: false, error: 'nf:' + filePath }
      }
      const exact = rp(process.cwd(), filePath)
      if (existsSync(exact)) {
        return { success: true, data: JSON.parse(rfs(exact, 'utf8')) }
      }
      const parts = filePath.split(/[\/]/)
      const base = parts[parts.length - 1]
      const dir = parts.slice(0, -1).join('/')
      const absDir = rp(process.cwd(), dir)
      if (existsSync(absDir)) {
        const hit = readdirSync(absDir).find((f: string) => f.toLowerCase() === base.toLowerCase())
        if (hit) return { success: true, data: JSON.parse(rfs(rp(absDir, hit), 'utf8')) }
      }
      return { success: false, error: 'nf:' + filePath }
    }
  }

  async function mountGenericResourceView(): Promise<MountedFixture | null> {
    const attempt = createMountAttempt()
    const fixtureStartedAt = performance.now()
    recordFixtureStage('fixture_total', 'started', fixtureStartedAt, {
      activeOwnedAttemptsBefore: attempt.activeAttemptsBefore,
    })
    try {
      const apiFixture = observeSyncFixtureStage(attempt, 'mock_api_create', () => ({
        readJsonFile: vi.fn(makeReadJsonFile()),
        writeJsonFile: vi.fn(async () => ({ success: true })),
        folderList: vi.fn(async () => ({ ok: true, data: [] })),
        folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
        folderGet: vi.fn(async () => ({ ok: true, data: null })),
        sqliteGetPageData: vi.fn(async () => ({
          ok: true,
          data: [
            {
              id: 'v1',
              name: '视频-v1',
              resourceType: 'video',
              filePath: 'D:\\v\\v1.mp4',
              description: '',
              isFavorite: false,
              tags: [],
            },
          ],
        })),
        sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
        checkFileExists: vi.fn(async () => ({ exists: true })),
        getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
        activityAdd: vi.fn(async () => ({ ok: true })),
        resolveResourcePath: vi.fn(async (_b: unknown, originalPath: string) => ({
          success: true,
          status: 'AVAILABLE',
          resolvedPath: originalPath,
          binding: null,
        })),
        openFolder: vi.fn(async () => ({ success: true })),
        openFileFolder: vi.fn(async () => ({ success: true })),
        mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
        mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
        onMediaGroupsChanged: vi.fn(() => vi.fn()),
        recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      }))
      if (reportCancelledFixtureStage(apiFixture, fixtureStartedAt)) return null
      const gapi: Record<string, unknown> = apiFixture.value

      const setup = observeSyncFixtureStage(attempt, 'fixture_setup', () => {
        if (attempt.activeAttemptsBefore !== 0) {
          throw new Error('A previous owned GRV mount attempt was not released')
        }
        if (!samePropertyDescriptor(originalElectronApiDescriptor, baselineElectronApiDescriptor)) {
          throw new Error('The electronAPI descriptor differs from the test-file baseline')
        }
        setActivePinia(createPinia())
        installMockElectronApi(gapi)
      }, {
        activeOwnedAttemptsBefore: attempt.activeAttemptsBefore,
        electronApiDescriptorMatchesBaseline: samePropertyDescriptor(
          originalElectronApiDescriptor,
          baselineElectronApiDescriptor,
        ),
      })
      if (reportCancelledFixtureStage(setup, fixtureStartedAt)) return null

      const moduleReset = observeSyncFixtureStage(attempt, 'module_reset', () => vi.resetModules())
      if (reportCancelledFixtureStage(moduleReset, fixtureStartedAt)) return null

      const localesResult = await observeAsyncFixtureStage(
        attempt,
        'locale_module_import',
        () => import('../locales'),
      )
      if (reportCancelledFixtureStage(localesResult, fixtureStartedAt)) return null
      const i18n = localesResult.value.default

      const localeApiResult = await observeAsyncFixtureStage(
        attempt,
        'locale_api_import',
        () => import('../locales'),
      )
      if (reportCancelledFixtureStage(localeApiResult, fixtureStartedAt)) return null

      const language = observeSyncFixtureStage(attempt, 'language_setup', () => {
        localeApiResult.value.setLanguage('zh-CN')
      })
      if (reportCancelledFixtureStage(language, fixtureStartedAt)) return null

      const componentResult = await observeAsyncFixtureStage(
        attempt,
        'grv_module_import',
        () => import('../components/MyhubResourceView.vue'),
      )
      if (reportCancelledFixtureStage(componentResult, fixtureStartedAt)) return null
      const GenericResourceView = componentResult.value.default

      const routerResult = observeSyncFixtureStage(attempt, 'memory_router_create', () => createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
      }))
      if (reportCancelledFixtureStage(routerResult, fixtureStartedAt)) return null
      const router = routerResult.value

      const routePush = await observeAsyncFixtureStage(
        attempt,
        'memory_router_push',
        () => router.push({ name: 'home' }),
      )
      if (reportCancelledFixtureStage(routePush, fixtureStartedAt)) return null

      const routerReady = await observeAsyncFixtureStage(
        attempt,
        'memory_router_ready',
        () => router.isReady(),
      )
      if (reportCancelledFixtureStage(routerReady, fixtureStartedAt)) return null

      const mountResult = observeSyncFixtureStage(attempt, 'vue_mount', () => {
        const wrapper = mount(GenericResourceView, {
          attachTo: attempt.host,
          props: {
            pageConfig: { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
            resourceType: 'Video',
          },
          global: { plugins: [router, i18n], stubs: GRV_STUBS },
        })
        attempt.wrapper = wrapper
        return wrapper
      })
      if (reportCancelledFixtureStage(mountResult, fixtureStartedAt)) return null

      const flushResult = await observeAsyncFixtureStage(
        attempt,
        'flush_promises',
        () => flushPromises(),
      )
      if (reportCancelledFixtureStage(flushResult, fixtureStartedAt)) return null

      recordFixtureStage('fixture_total', 'completed', fixtureStartedAt)
      return { attempt, wrapper: mountResult.value }
    } catch (error) {
      recordFixtureStage('fixture_total', 'failed', fixtureStartedAt)
      try {
        releaseMountAttempt(attempt)
      } catch (cleanupError) {
        throw fixtureErrorWithCauses('GRV fixture setup and cleanup both failed', [error, cleanupError])
      }
      throw error
    }
  }

  it('10+12. 初始挂载仍生成筛选数据（pageFilterLoading true→false）且左辅助区渲染 FilterSidebar', async () => {
    const fixture = await mountGenericResourceView()
    if (!fixture) return
    const { attempt, wrapper: w } = fixture
    try {
      const vm = w.vm as ComponentPublicInstance & {
        pageFilterLoading: boolean
        handleFilterEvent: (event: string, data: unknown) => void
      }
      const readyWait = await observeAsyncFixtureStage(attempt, 'ready_wait', () => vi.waitFor(() => {
        expect(vm.pageFilterLoading).toBe(false)
      }, { timeout: 3000, interval: 20 }))
      if (readyWait.status === 'cancelled') return
      expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
      expect(w.find('.filter-sidebar').exists()).toBe(true)
    } finally {
      releaseMountAttempt(attempt)
    }
  })

  it('9. 页面内筛选选择 / 排除 / 清除经 handleFilterEvent 仍可调用且不抛错', async () => {
    const fixture = await mountGenericResourceView()
    if (!fixture) return
    const { attempt, wrapper: w } = fixture
    try {
      const vm = w.vm as ComponentPublicInstance & {
        handleFilterEvent: (event: string, data: unknown) => void
      }
      expect(typeof vm.handleFilterEvent).toBe('function')
      expect(() => vm.handleFilterEvent('filter-select', { filterKey: 'favorites', itemName: '仅看收藏' })).not.toThrow()
      expect(() => vm.handleFilterEvent('filter-exclude', { filterKey: 'favorites', itemName: '仅看收藏' })).not.toThrow()
      expect(() => vm.handleFilterEvent('filter-clear', 'favorites')).not.toThrow()
    } finally {
      releaseMountAttempt(attempt)
    }
  })

  it('GRV 不受被删除的窗口事件桥依赖（派发旧全局事件不抛错）', async () => {
    const fixture = await mountGenericResourceView()
    if (!fixture) return
    const { attempt } = fixture
    try {
      const dispatchFilterBridge = () => {
        window.dispatchEvent(new CustomEvent('filter-request-update'))
        window.dispatchEvent(new CustomEvent('filter-select'))
        window.dispatchEvent(new CustomEvent('filter-exclude'))
        window.dispatchEvent(new CustomEvent('filter-clear'))
      }
      expect(dispatchFilterBridge).not.toThrow()
    } finally {
      releaseMountAttempt(attempt)
    }
  })
})
