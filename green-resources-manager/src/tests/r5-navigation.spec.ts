/**
 * 第 20 阶段 Round 5 — 导航/分类/侧栏阻塞修复测试
 *
 * 覆盖（全部 :memory:/临时目录，不访问真实 SaveData）：
 * - 全新/空 registry 时系统资源导航非空（decorateResourcePages 原样回退）
 * - registry 加载失败（categoryList 抛错/不可用）→ 静态 pageConfig 加载链路
 * - registry overlay 不误删可见系统分类（isHidden=false 全部保留、isHidden=true 才过滤）
 * - 静态 pageConfig 通过真实配置路径加载（'configs/pages/pageOrder.json' + 页面 JSON）
 * - 静态 pageConfig 加载失败（readJsonFile 不可用）→ 结构化错误 + 空配置（R5 v3：
 *   内置简化兜底已删除，绝不静默替换页面资源类型/工具栏——路径语义修复后真实配置必可达）
 * - 首页展开显示小说等资源页（pages 含 novels 且可见）
 * - 小说导航进入小说资源页面（novels 动态路由渲染 GenericResourceView）
 * - 分类中心"进入资源"按钮 → 稳定 pageId 路由（不经搜索绕行）
 * - 空小说页添加与批量导入入口（真实 novelPage.json toolbar 契约，见 r5-path-resolution.spec.ts）
 * - 侧栏 nav-menu/footer 结构与滚动契约（真实 sass 编译产物断言）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import type { CategoryRecord } from '../types/category'
import {
  decorateResourcePages,
  visibleCustomCategories,
  loadRegistryCategories,
  type SidebarPageLike,
} from '../composables/useCategoryRegistryOverlay'
import { buildCategoryLocation } from '../utils/categoryRoute'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '🎮', color: '', description: `${name}描述`,
    allowedResourceTypes: [], sortOrder, isHidden: false, version: 1, parentId: null,
    createdAt: 't', updatedAt: 't', ...overrides,
  }
}

function pageLike(id: string, name: string, icon = '📄'): SidebarPageLike {
  return { id, name, icon }
}

const SYSTEM_PAGES: SidebarPageLike[] = [
  pageLike('games', '游戏'), pageLike('software', '软件'), pageLike('images', '漫画'),
  pageLike('single-image', '单图'), pageLike('videos', '电影'), pageLike('anime-series', '番剧'),
  pageLike('novels', '小说'), pageLike('websites', '网站'), pageLike('audio', '声音'), pageLike('other', '其它'),
]

afterEach(() => {
  ;(window as any).electronAPI = undefined
})

describe('registry 空/失败 → 静态配置回退（导航非空）', () => {
  it('registryCategories = null（加载失败）→ 原样返回全部系统页面', () => {
    const result = decorateResourcePages(SYSTEM_PAGES, null)
    expect(result).toHaveLength(10)
    expect(result.some((p) => p.id === 'novels')).toBe(true)
  })

  it('registryCategories = []（全新库空注册表）→ 原样返回全部系统页面', () => {
    const result = decorateResourcePages(SYSTEM_PAGES, [])
    expect(result).toHaveLength(10)
    expect(result.some((p) => p.id === 'games')).toBe(true)
  })

  it('visibleCustomCategories(null/[]) → 空（不渲染自定义项）', () => {
    expect(visibleCustomCategories(null)).toEqual([])
    expect(visibleCustomCategories([])).toEqual([])
  })

  it('categoryList 抛错 → loadRegistryCategories 返回 null（调用方回退 pageConfig）', async () => {
    ;(window as any).electronAPI = {
      categoryList: vi.fn(async () => { throw new Error('IPC down') }),
    }
    expect(await loadRegistryCategories()).toBeNull()
  })

  it('categoryList 不可用 → 返回 null（回退）', async () => {
    ;(window as any).electronAPI = {}
    expect(await loadRegistryCategories()).toBeNull()
  })
})

describe('registry overlay 不误删可见系统分类', () => {
  it('10 个系统分类 isHidden=false → 全部保留（仅装饰显示名/图标并排序）', () => {
    const registry = SYSTEM_PAGES.map((p, i) =>
      systemCat(p.id, `显示名-${p.id}`, i + 1, { icon: p.icon })
    )
    const result = decorateResourcePages(SYSTEM_PAGES, registry)
    expect(result.map((p) => p.id)).toEqual([
      'games', 'software', 'images', 'single-image', 'videos',
      'anime-series', 'novels', 'websites', 'audio', 'other',
    ])
    // 装饰生效（displayName 来自注册表）
    expect(result.find((p) => p.id === 'novels')?.name).toBe('显示名-novels')
  })

  it('仅 isHidden=true 的系统分类被过滤，其余保留', () => {
    const registry = SYSTEM_PAGES.map((p, i) =>
      systemCat(p.id, p.name, i + 1, { isHidden: p.id === 'novels' })
    )
    const result = decorateResourcePages(SYSTEM_PAGES, registry)
    expect(result.some((p) => p.id === 'novels')).toBe(false)
    expect(result).toHaveLength(9)
    expect(result.some((p) => p.id === 'games')).toBe(true)
  })
})

describe('静态 pageConfig：真实配置路径加载 + 失败时结构化空配置（无简化兜底）', () => {
  it('readJsonFile 不可用 → 结构化错误 + 空配置（不静默启用简化兜底）', async () => {
    // 先安装本次 preload fixture，再导入页面配置 loader。
    ;(window as any).electronAPI = {
      readJsonFile: vi.fn(async () => ({ success: false, error: 'configs 不可读' })),
      writeJsonFile: vi.fn(async () => ({ success: true })),
    }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()
    // 真实配置缺失 → 空配置 + 结构化错误记录；绝不返回手写简化页面
    expect(loader.getAllPageConfigs()).toHaveLength(0)
    expect(loader.getPageConfig('novels')).toBeUndefined()
    expect(loader.getToolbarConfig('novels')).toBeNull()
    expect(errorSpy.mock.calls.some((c) => String(c[0]).includes('PageConfigLoader'))).toBe(true)
    errorSpy.mockRestore()
  })

  it('readJsonFile 可用 → 按真实配置路径加载（pageOrder + 页面 JSON）', async () => {
    const readJsonFile = vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'novelPage.json', order: 1, isDefault: true, isHidden: false }] }
      }
      if (filePath === 'configs/pages/novelPage.json') {
        return {
          success: true,
          data: {
            id: 'novels', name: '小说', icon: '📚', settingsKey: 'novel',
            defaultPageSize: 20, resourceTypes: ['Novel'],
            displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
            sortOptions: [], emptyStateConfig: { icon: '📚', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
            toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
            dialogConfig: { addTitle: '添加小说', editTitle: '编辑小说', addButtonText: '添加小说', editButtonText: '保存' },
            filterConfig: [],
          },
        }
      }
      return { success: false, error: `not found: ${filePath}` }
    })
    ;(window as any).electronAPI = { readJsonFile, writeJsonFile: vi.fn(async () => ({ success: true })) }
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()
    const novels = loader.getPageConfig('novels')
    expect(novels).toBeTruthy()
    expect(novels!.name).toBe('小说')
    // 真实配置路径契约：必须通过 configs/pages/ 白名单相对路径请求
    expect(readJsonFile.mock.calls.map((c) => c[0])).toContain('configs/pages/pageOrder.json')
    expect(readJsonFile.mock.calls.map((c) => c[0])).toContain('configs/pages/novelPage.json')
  })
})

describe('首页展开显示小说等资源页 + 小说导航进入资源页面', () => {
  it('动态路由包含 novels（真实配置加载后）→ 渲染 GenericResourceView', async () => {
    // 模拟真实 pageOrder + novelPage 配置（R5 v3：路径修复后导航来自真实配置，而非内置兜底）
    const readJsonFile = vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') {
        return { success: true, data: [{ fileName: 'novelPage.json', order: 1, isDefault: true, isHidden: false }] }
      }
      if (filePath === 'configs/pages/novelPage.json') {
        return {
          success: true,
          data: {
            id: 'novels', name: '小说', icon: '📚', settingsKey: 'novel',
            defaultPageSize: 20, resourceTypes: ['Novel'],
            displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
            sortOptions: [], emptyStateConfig: { icon: '📚', title: '空', description: '空', buttonText: '添加', buttonAction: 'showAddDialog' },
            toolbarConfig: { items: [{ type: 'button', action: 'showAddDialog' }] },
            dialogConfig: { addTitle: '添加小说', editTitle: '编辑小说', addButtonText: '添加小说', editButtonText: '保存' },
            filterConfig: [],
          },
        }
      }
      return { success: false, error: `not found: ${filePath}` }
    })
    ;(window as any).electronAPI = { readJsonFile, writeJsonFile: vi.fn(async () => ({ success: true })) }
    vi.resetModules()
    const { createAppRouter } = await import('../router/index')
    const router: Router = await createAppRouter(createMemoryHistory())
    // novels 动态路由已注册（配置加载成功后注册）
    expect(readJsonFile.mock.calls.map((c) => c[0])).toContain('configs/pages/pageOrder.json')
    const novelsRoute = router.getRoutes().find((r) => r.name === 'novels')
    expect(novelsRoute).toBeTruthy()
    // 组件为动态 import 的 ResourceView（真实资源页入口，懒加载包装）
    expect(String(novelsRoute!.components.default)).toContain('ResourceView')
    // 导航可进入 novels 资源页
    await router.push({ name: 'novels' })
    expect(router.currentRoute.value.name).toBe('novels')
  })

  it('buildCategoryLocation 系统分类 → 稳定 pageId 路由（不经搜索）', () => {
    const loc = buildCategoryLocation('novels') as { name: string }
    expect(loc.name).toBe('novels')
    expect(String(loc.name)).not.toContain('search')
  })
})

describe('分类中心系统分类卡"进入资源"按钮', () => {
  it('按钮存在且点击进入稳定 pageId 路由', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div />' } },
        { path: '/novels', name: 'novels', component: { template: '<div class="novels-page" />' } },
        { path: '/search', name: 'search', component: { template: '<div />' } },
        { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
        { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
      ],
    })
    await router.push({ name: 'category-center' })
    await router.isReady()
    ;(window as any).electronAPI = {
      categoryList: vi.fn(async () => ({
        ok: true,
        data: { categories: [systemCat('novels', '小说', 7), systemCat('games', '游戏', 1)] },
      })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
      categoryReorder: vi.fn(async () => ({ ok: true, data: {} })),
      categoryUpdate: vi.fn(async () => ({ ok: true, data: {} })),
      categoryReset: vi.fn(async () => ({ ok: true, data: {} })),
      categoryHide: vi.fn(async () => ({ ok: true, data: {} })),
      onCategoriesChanged: vi.fn(() => () => undefined),
      onCategoryCountsChanged: vi.fn(() => () => undefined),
    }
    const { default: CategoryCenterView } = await import('../pages/CategoryCenterView.vue')
    const w = mount(CategoryCenterView, { global: { plugins: [router, i18n] } })
    await flushPromises()
    await vi.waitFor(() => expect(w.findAll('.category-action-enter').length).toBeGreaterThan(0))
    // 小说分类卡的"进入资源"按钮
    const novelCard = w.findAll('.category-card').find((c) => c.text().includes('小说'))
    expect(novelCard).toBeTruthy()
    const enterBtn = novelCard!.find('.category-action-enter')
    expect(enterBtn.exists()).toBe(true)
    await enterBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('novels') // 稳定 pageId 路由直达
  })
})

describe('侧栏 nav-menu/footer 结构与滚动契约（真实 sass 编译）', () => {
  it('nav-menu 独立滚动、footer 固定底部、sidebar 整体不滚动', async () => {
    const sass = await import('sass')
    const fs = await import('node:fs')
    const path = await import('node:path')
    const scss = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/layout/sidebar.scss'), 'utf8')
    const result = sass.compileString(scss)
    const css = result.css
    // .nav-menu 中间独立滚动
    expect(css).toMatch(/\.nav-menu\s*\{[^}]*overflow-y\s*:\s*auto/im)
    // nav-menu 允许 flex 收缩（min-height: 0 是独立滚动的必要条件）
    expect(css).toMatch(/\.nav-menu\s*\{[^}]*min-height\s*:\s*0/im)
    // footer 固定底部（flex-shrink: 0，不随滚动消失）
    expect(css).toMatch(/\.nav-footer\s*\{[^}]*flex-shrink\s*:\s*0/im)
    // sidebar 固定整体高度且不整体滚动
    expect(css).toMatch(/\.sidebar\s*\{[^}]*height\s*:\s*calc\(100vh\s*-\s*40px\)/im)
    expect(css).toMatch(/\.sidebar\s*\{[^}]*overflow\s*:\s*hidden/im)
    // 展开子菜单由内容决定高度，所有分组都留在 nav-menu 的滚动范围内。
    expect(css).toMatch(/\.nav-submenu\.expanded\s*\{[^}]*display\s*:\s*block/im)
    expect(css).not.toMatch(/\.nav-submenu(?:\.expanded)?\s*\{[^}]*max-height\s*:/im)
  })
})
