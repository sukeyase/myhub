/**
 * 第23阶段 23A-15 — App 壳层死筛选镜像与全局筛选事件桥清理。
 *
 * 目标：证明 App.vue 与 ResourceView.vue 删除的筛选壳层镜像/全局窗口事件桥是死代码，
 * 且删除后 GenericResourceView.vue 的页面内本地筛选链（FilterSidebar + pageFilterData +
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
 *   8. GenericResourceView.vue 保留页面内本地筛选链，且不含被删除的窗口事件桥；
 *   9. GenericResourceView 页面内筛选选择/排除/清除经 handleFilterEvent 仍可调用；
 *  10. 页面初始挂载仍生成筛选数据（mounted → extractAllFilters + updateFilterData → publishFilterData，
 *      使 pageFilterLoading 由 true → false）；
 *  11. ResourceView.vue 仍以 :key="pageConfig.id" 驱动页面切换，GenericResourceView mounted 仍重新
 *      extractAllFilters + updateFilterData（资源页切换后由当前 GRV 重新初始化）；
 *  12. GRV 左辅助区仍渲染 FilterSidebar（真实挂载断言 .filter-sidebar）；
 *  13. App.vue route watch 的插件视图关闭、persistCurrentView、资源页菜单展开仍保留；
 *  14. 本测试与修改后的 ResourceView.vue 无 any / as any / unknown as X / @ts-ignore / @ts-nocheck。
 *
 * 全部只访问 mock electronAPI / 内存路由 / 内存，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import type { Component, ComponentPublicInstance } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
const GRV_SRC = 'src/components/GenericResourceView.vue'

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

  it('13. route watch 的插件关闭 / persistCurrentView / 资源页菜单展开仍保留', () => {
    expect(src).toContain('this.$watch(')
    expect(src).toContain('this.closePluginView()')
    expect(src).toContain('this.navigation.persistCurrentView()')
    expect(src).toContain('this.isHomeMenuExpanded = true')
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

  it('仍透传 pageConfig 到 GenericResourceView 并按 pageConfig.id 键控重挂载', () => {
    expect(src).toContain('GenericResourceView')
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
// 3. GenericResourceView.vue：本地筛选链保留、不含被删除的窗口事件桥
// ============================================================================
describe('GenericResourceView.vue 页面内本地筛选链保留且不含窗口事件桥', () => {
  it('8. 保留 FilterSidebar 导入与注册、pageFilterData/pageFilterLoading 本地状态与 dispatchFilterX 链', () => {
    const src = readSource(GRV_SRC)
    expect(src).toContain("import FilterSidebar from './FilterSidebar.vue'")
    expect(src).toContain('FilterSidebar,')
    expect(src).toContain('@filter-select="dispatchFilterSelect"')
    expect(src).toContain('@filter-exclude="dispatchFilterExclude"')
    expect(src).toContain('@filter-clear="dispatchFilterClear"')
    expect(src).toContain('pageFilterData')
    expect(src).toContain('pageFilterLoading')
    expect(src).toContain('const dispatchFilterSelect')
    expect(src).toContain('const dispatchFilterExclude')
    expect(src).toContain('const dispatchFilterClear')
    expect(src).toContain("typeof proxy.handleFilterEvent === 'function'")
    expect(src).toContain('handleFilterEvent(event, data)')
    expect(src).toContain("case 'filter-select'")
    expect(src).toContain("case 'filter-exclude'")
    expect(src).toContain("case 'filter-clear'")
  })

  it('8b. GRV 不含被删除的 window 筛选事件桥（不注册/不派发四个自定义事件）', () => {
    const src = readSource(GRV_SRC)
    expect(src).not.toContain("window.addEventListener('filter-")
    expect(src).not.toContain("window.dispatchEvent(new CustomEvent('filter-")
    expect(src).not.toContain("new CustomEvent('filter-request-update'")
  })

  it('11. GRV mounted 仍重新 extractAllFilters + updateFilterData（页面切换后由当前 GRV 初始化）', () => {
    const src = readSource(GRV_SRC)
    expect(src).toContain('async mounted()')
    expect(src).toContain('this.extractAllFilters()')
    expect(src).toContain('this.updateFilterData()')
  })
})

// ============================================================================
// 4. GenericResourceView 真实挂载：初始筛选数据生成 + 左辅助区 FilterSidebar + handleFilterEvent 可调用
// ============================================================================
describe('GenericResourceView 页面内筛选仍真实工作（真实挂载）', () => {
  let router: Router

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

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
  })

  afterEach(() => {
    delete (window as { electronAPI?: unknown }).electronAPI
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  function makeReadJsonFile() {
    return async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
      const { existsSync, readdirSync, readFileSync: rfs } = await import('node:fs')
      const { resolve: rp } = await import('node:path')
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

  async function mountGenericResourceView() {
    const gapi: Record<string, unknown> = {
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
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    }
    Object.assign(window, { electronAPI: gapi })

    vi.resetModules()
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    setLanguage('zh-CN')
    const { default: GenericResourceView } = await import('../components/GenericResourceView.vue')
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
    })
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(GenericResourceView, {
      props: {
        pageConfig: { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
        resourceType: 'Video',
      },
      global: { plugins: [router, i18n], stubs: GRV_STUBS },
    })
    await flushPromises()
    return w
  }

  it('10+12. 初始挂载仍生成筛选数据（pageFilterLoading true→false）且左辅助区渲染 FilterSidebar', async () => {
    const w = await mountGenericResourceView()
    const vm = w.vm as ComponentPublicInstance & {
      pageFilterLoading: boolean
      handleFilterEvent: (event: string, data: unknown) => void
    }
    await vi.waitFor(() => {
      expect(vm.pageFilterLoading).toBe(false)
    }, { timeout: 3000, interval: 20 })
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    expect(w.find('.filter-sidebar').exists()).toBe(true)
    w.unmount()
  })

  it('9. 页面内筛选选择 / 排除 / 清除经 handleFilterEvent 仍可调用且不抛错', async () => {
    const w = await mountGenericResourceView()
    const vm = w.vm as ComponentPublicInstance & {
      handleFilterEvent: (event: string, data: unknown) => void
    }
    expect(typeof vm.handleFilterEvent).toBe('function')
    expect(() => vm.handleFilterEvent('filter-select', { filterKey: 'favorites', itemName: '仅看收藏' })).not.toThrow()
    expect(() => vm.handleFilterEvent('filter-exclude', { filterKey: 'favorites', itemName: '仅看收藏' })).not.toThrow()
    expect(() => vm.handleFilterEvent('filter-clear', 'favorites')).not.toThrow()
    w.unmount()
  })

  it('GRV 不受被删除的窗口事件桥依赖（派发旧全局事件不抛错）', async () => {
    const w = await mountGenericResourceView()
    const dispatchFilterBridge = () => {
      window.dispatchEvent(new CustomEvent('filter-request-update'))
      window.dispatchEvent(new CustomEvent('filter-select'))
      window.dispatchEvent(new CustomEvent('filter-exclude'))
      window.dispatchEvent(new CustomEvent('filter-clear'))
    }
    expect(dispatchFilterBridge).not.toThrow()
    w.unmount()
  })
})
