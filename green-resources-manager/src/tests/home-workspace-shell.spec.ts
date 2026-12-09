/**
 * 第23阶段 H1｜首页工作区外壳与三栏骨架接入 — 定向测试（PLAN-041 §12.2 H1，ACCEPT-041）
 *
 * 覆盖（对应任务目标 1～9）：
 *   1. HomeWorkspaceShell 套用 AdaptiveWorkspaceShell：无 #left 插槽、无左面板、无左折叠按钮；
 *      left-open 恒 false；header 渲染 AppPageHeader（首页自渲染页头）。
 *   2. 右栏开关只由 useWorkspacePanels 管理：rightOpen 初值 false（右栏收起）；
 *      右折叠按钮点击 → update:rightOpen 单向透传。
 *   3. 右栏打开时渲染 ResourceContextPanel + 稳定引导态（无假数据、无批量导入分类器）。
 *   4. HomeView 集成：主内容（推荐区/批量导入卡/最近浏览）保留在 #main；
 *      批量导入入口仍 dispatch 既有 'home-open-batch-import'（coordinator/GlobalBatchImportHost 不变）。
 *   5. 全局左导航不被复制：HomeView 不导入 useAppShell、不定义 sidebar 状态。
 *   6. 源码头门：HomeWorkspaceShell 不引用 #left 插槽；HomeView 不引用 AppPageHeader（已迁入外壳）。
 *   7. i18n 契约：home.workspaceRight* 三键四语言齐备且非空。
 *
 * 全部只访问 mock electronAPI / 内存 i18n，不访问真实 SaveData。
 * 新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸。
 * 该声明由文件末尾新增的类型逃逸门禁测试持续验证（扫描首个 import 之后的代码区段）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createMemoryHistory, createRouter } from 'vue-router'
import HomeWorkspaceShell from '../components/home/HomeWorkspaceShell.vue'
import HomeView from '../pages/HomeView.vue'
import AdaptiveWorkspaceShell from '../components/ui-shell/AdaptiveWorkspaceShell.vue'
import ResourceContextPanel from '../components/library-shell/ResourceContextPanel.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

const originalLanguage = getCurrentLanguage()

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  setLanguage(originalLanguage)
  // electronAPI 经 vi.stubGlobal 注入，统一由 unstubAllGlobals 恢复原状（原值不存在则删除）
  vi.unstubAllGlobals()
})

interface ElectronApiMock {
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data?: unknown[] }>
  recommendQuery: (payload: unknown) => Promise<{ ok: boolean; data?: { hits: unknown[]; total: number; disabled: boolean; warnings: unknown[] } }>
}

function installElectronApi(): ElectronApiMock {
  const api: ElectronApiMock = {
    sqliteGetPageData: async () => ({ ok: true, data: [] }),
    recommendQuery: async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function installElectronApiWithPackage(): void {
  const packageGroup = {
    id: 'order-package',
    pageId: 'videos',
    canonicalGroupKey: 'order-package',
    displayName: '顺序验证包',
    version: 1,
    hasMain: true,
    members: [{
      id: 'order-package-member',
      groupId: 'order-package',
      resourceType: 'video',
      resourceId: 'v-order',
      role: 'main',
      sortOrder: 0,
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  const baseApi = installElectronApi()
  vi.stubGlobal('electronAPI', {
    ...baseApi,
    categoryList: async () => ({
      ok: true,
      data: {
        categories: [{
          id: 'videos',
          kind: 'system',
          displayName: '视频',
          icon: 'video',
          color: '#000000',
          description: '',
          allowedResourceTypes: ['video'],
          parentId: null,
          sortOrder: 0,
          isHidden: false,
          version: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }],
      },
    }),
    mediaGroupList: async () => ({ ok: true, data: [packageGroup] }),
  })
}

const GUIDE_ZH_CN = zhCNHome.workspaceRightGuide as string

describe('HomeWorkspaceShell 三栏骨架', () => {
  it('初始右栏收起：无左面板/右面板，header 渲染 AppPageHeader，右折叠按钮存在、左折叠按钮不存在', () => {
    const w = mount(HomeWorkspaceShell, {
      props: { rightOpen: false },
      global: { plugins: [i18n] },
    })
    const shell = w.findComponent(AdaptiveWorkspaceShell)
    expect(shell.exists()).toBe(true)
    expect(shell.props('leftOpen')).toBe(false)
    expect(shell.props('rightOpen')).toBe(false)
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    expect(w.find('.adaptive-workspace-shell__toggle--left').exists()).toBe(false)
    expect(w.find('.adaptive-workspace-shell__toggle--right').exists()).toBe(true)
    // 页头由外壳自渲染（首页自渲染，主题无关）
    expect(w.find('.app-page-header__title').exists()).toBe(true)
    expect(w.find('.app-page-header__title').text().length).toBeGreaterThan(0)
    w.unmount()
  })

  it('右栏打开时渲染 ResourceContextPanel 与稳定引导态，且无左面板', async () => {
    const w = mount(HomeWorkspaceShell, {
      props: { rightOpen: true },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    const panel = w.find('.adaptive-workspace-shell__panel--right')
    expect(panel.exists()).toBe(true)
    expect(w.findComponent(ResourceContextPanel).exists()).toBe(true)
    expect(w.find('.home-workspace-shell__guide').exists()).toBe(true)
    expect(w.find('.home-workspace-shell__guide-text').text()).toBe(GUIDE_ZH_CN)
    // 引导态不出现批量导入分类器语义
    expect(w.text()).not.toContain('目标分类')
    w.unmount()
  })

  it('右折叠按钮点击单向透传 update:rightOpen', async () => {
    const w = mount(HomeWorkspaceShell, {
      props: { rightOpen: false },
      global: { plugins: [i18n] },
    })
    await w.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    const emitted = w.emitted('update:rightOpen')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1]).toEqual([true])
    w.unmount()
  })

  it('右栏折叠按钮/遮罩关闭语义收敛到 update:rightOpen=false（H5 起再与详情关闭接线）', async () => {
    const w = mount(HomeWorkspaceShell, {
      props: { rightOpen: true },
      global: { plugins: [i18n] },
    })
    await w.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    const emitted = w.emitted('update:rightOpen')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1]).toEqual([false])
    w.unmount()
  })
})

describe('HomeView 接入工作区外壳', () => {
  it('资源包分区标题“查看全部”进入无筛选条件的 Collections 目录', async () => {
    installElectronApiWithPackage()
    setLanguage('zh-CN')
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: HomeView },
        { path: '/collections', name: 'collections', component: { template: '<div />' } },
      ],
    })
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, {
      global: {
        plugins: [i18n, router],
        stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
      },
    })
    await flushPromises()

    await w.find('[data-testid="home-package-view-all"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('collections')
    expect(router.currentRoute.value.query).toEqual({})
    w.unmount()
  })

  it('套用外壳：无 #left、主内容保留、右栏初始收起', async () => {
    installElectronApi()
    setLanguage('zh-CN')
    const w = mount(HomeView, {
      global: {
        plugins: [i18n],
        stubs: {
          RecommendationSection: { template: '<div class="stub-recommendations" />' },
        },
      },
    })
    await flushPromises()
    const shell = w.findComponent(HomeWorkspaceShell)
    expect(shell.exists()).toBe(true)
    expect(shell.props('rightOpen')).toBe(false)
    // 主内容三块保留在 #main
    expect(w.find('.batch-import-card').exists()).toBe(true)
    expect(w.find('.recent-section').exists()).toBe(true)
    expect(w.find('.stub-recommendations').exists()).toBe(true)
    // 无左面板/无左折叠按钮
    expect(w.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(w.find('.adaptive-workspace-shell__toggle--left').exists()).toBe(false)
    // 右栏初始收起
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    w.unmount()
  })

  it('首页表现顺序：推荐整区位于分类之后，包卡位于收藏与继续阅读之间', async () => {
    installElectronApiWithPackage()
    setLanguage('zh-CN')
    const w = mount(HomeView, {
      global: {
        plugins: [i18n],
        stubs: {
          RecommendationSection: { template: '<div class="stub-recommendations" />' },
        },
      },
    })
    await flushPromises()

    const main = w.find('.home-content')
    const following = (before: ReturnType<typeof w.find>, after: ReturnType<typeof w.find>) =>
      (before.element.compareDocumentPosition(after.element) & 4) === 4
    const search = main.find('.home-search-bar')
    const chips = main.find('.home-type-chips')
    const importCard = w.find('.app-page-header__actions .batch-import-card')
    const recent = main.find('.recent-section')
    const favorites = main.find('.home-favorite-grid')
    const continueSection = main.find('.home-continue-section')
    const categories = main.find('[data-testid="home-category-entries"]')
    const recommendations = main.find('.stub-recommendations')

    expect(search.exists()).toBe(true)
    expect(chips.exists()).toBe(true)
    expect(importCard.exists()).toBe(true)
    expect(recent.exists()).toBe(true)
    expect(favorites.exists()).toBe(true)
    expect(continueSection.exists()).toBe(true)
    expect(categories.exists()).toBe(true)
    expect(recommendations.exists()).toBe(true)
    expect(following(search, chips)).toBe(true)
    expect(main.find('.batch-import-card').exists()).toBe(false)
    expect(importCard.element.tagName).toBe('BUTTON')
    expect(following(chips, recent)).toBe(true)
    expect(following(recent, favorites)).toBe(true)
    expect(following(favorites, continueSection)).toBe(true)
    expect(following(continueSection, categories)).toBe(true)
    expect(following(categories, recommendations)).toBe(true)

    const packageSection = main.find('[data-testid="home-package-section"]')
    expect(packageSection.exists()).toBe(true)
    expect(main.find('.home-gallery--with-packages').exists()).toBe(true)
    expect(favorites.element.parentElement).toBe(packageSection.element.parentElement)
    expect(following(favorites, packageSection)).toBe(true)
    expect(following(packageSection, continueSection)).toBe(true)
    w.unmount()
  })

  it('右折叠按钮打开右栏：ResourceContextPanel 引导态出现；再点收起', async () => {
    installElectronApi()
    setLanguage('zh-CN')
    const w = mount(HomeView, {
      global: {
        plugins: [i18n],
        stubs: {
          RecommendationSection: { template: '<div class="stub-recommendations" />' },
        },
      },
    })
    await flushPromises()
    await w.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    expect(w.find('.home-workspace-shell__guide-text').text()).toBe(GUIDE_ZH_CN)
    await w.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    await flushPromises()
    expect(w.find('.adaptive-workspace-shell__panel--right').exists()).toBe(false)
    w.unmount()
  })

  it('uses the existing HomeView panel owner for host pressure and preserves right-open state', async () => {
    installElectronApi()
    const w = mount(HomeView, { global: { plugins: [i18n] } })
    await flushPromises()
    const shell = w.findComponent(HomeWorkspaceShell)
    shell.vm.$emit('viewport-mode', 'desktop')
    shell.vm.$emit('update:host-width', 600)
    shell.vm.$emit('update:rightOpen', true)
    await flushPromises()
    expect(shell.props('layoutPressure')).toBe(true)
    expect(shell.props('rightOpen')).toBe(true)
    shell.vm.$emit('update:host-width', 1300)
    await flushPromises()
    expect(shell.props('layoutPressure')).toBe(false)
    expect(shell.props('rightOpen')).toBe(true)
    w.unmount()
  })

  it('批量导入入口仍 dispatch home-open-batch-import（coordinator/GlobalBatchImportHost 契约不变）', async () => {
    installElectronApi()
    setLanguage('zh-CN')
    const listener = vi.fn()
    window.addEventListener('home-open-batch-import', listener)
    const w = mount(HomeView, {
      global: {
        plugins: [i18n],
        stubs: {
          RecommendationSection: { template: '<div class="stub-recommendations" />' },
        },
      },
    })
    await flushPromises()
    await w.find('.batch-import-card').trigger('click')
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener('home-open-batch-import', listener)
    w.unmount()
  })

  it('右栏开关只由 useWorkspacePanels 管理：HomeView 不复制 sidebar 状态、不导入 useAppShell', () => {
    const src = readFileSync(resolve(process.cwd(), 'src', 'pages', 'HomeView.vue'), 'utf-8')
    expect(src).toContain("import HomeWorkspaceShell from '../components/home/HomeWorkspaceShell.vue'")
    expect(src).toContain("import { useWorkspacePanels } from '../composables/useWorkspacePanels'")
    expect(src).not.toContain("useAppShell")
    expect(src).not.toContain('sidebarVisible')
    expect(src).not.toContain('sidebarWidth')
    expect(src).not.toContain("AppPageHeader")
  })

  it('HomeWorkspaceShell 源码头门：无 #left 插槽、left-open 恒 false、右栏仅引导态', () => {
    const src = readFileSync(resolve(process.cwd(), 'src', 'components', 'home', 'HomeWorkspaceShell.vue'), 'utf-8')
    expect(src).toContain(':left-open="false"')
    expect(src).not.toContain('template #left')
    expect(src).not.toContain('name="left"')
    expect(src).toContain('ResourceContextPanel')
    expect(src).toContain('home.workspaceRightGuide')
  })
})

describe('i18n 契约：home.workspaceRight* 四语言齐备', () => {
  it('home.json 键树四语言完全一致且新增三键非空', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    expect(zhKeys).toContain('workspaceRightLabel')
    expect(zhKeys).toContain('workspaceRightTitle')
    expect(zhKeys).toContain('workspaceRightGuide')
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      expect(home.workspaceRightLabel).toBeTypeOf('string')
      expect(home.workspaceRightTitle).toBeTypeOf('string')
      expect(home.workspaceRightGuide).toBeTypeOf('string')
      expect((home.workspaceRightLabel as string).length).toBeGreaterThan(0)
      expect((home.workspaceRightTitle as string).length).toBeGreaterThan(0)
      expect((home.workspaceRightGuide as string).length).toBeGreaterThan(0)
    }
  })
})

describe('H1 新增测试代码类型逃逸门禁', () => {
  it('本测试文件代码区段无显式 any 标注与 ts 抑制指令（六类禁用模式均为零）', () => {
    // 检测模式全部动态拼接：禁用短语不以字面量出现在本文件源码中，
    // 避免自扫描把门禁自身的拼接源码或注释误判为违规（沿用 PLAN-029 / SK-G1 判例）。
    const join = (head: string, tail: string) => head + tail
    const forbidden: string[] = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const selfSource = readFileSync(resolve(process.cwd(), 'src/tests/home-workspace-shell.spec.ts'), 'utf8')
    // 只扫描首个 import 之后的代码区段：文件头部注释中的声明性措辞不参与自扫描
    const codeStart = selfSource.indexOf('import {')
    expect(codeStart).toBeGreaterThanOrEqual(0)
    const hits = forbidden.filter((needle) => selfSource.slice(codeStart).includes(needle))
    expect(hits).toEqual([])
  })
})
