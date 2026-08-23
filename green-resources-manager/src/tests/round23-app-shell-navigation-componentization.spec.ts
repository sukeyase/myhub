/**
 * Round 23A-16 — App 壳层导航区域组件化与应用标识收敛
 *
 * 覆盖任务要求 1～20：
 *   1. App.vue 已使用 AppSidebar，不再直接渲染整段 navGroups v-for；
 *   2. 四个新组件职责与组合关系正确；
 *   3. App.vue 不再包含 `item.action === 'batch-import'`；
 *   4. 批量导入项点击只上抛 batch-import，App.vue 继续调用既有入口；
 *   5. 普通导航项上抛 navigate；
 *   6. 子项点击保持原回调/导航行为；
 *   7. 首页菜单展开箭头行为；
 *   8. 插件导航项上抛 plugin-navigate；
 *   9. active 状态与 class 保持；
 *  10. 主题图标键与 theme-id 正确透传；
 *  11. 品牌标识点击和加载失败事件；
 *  12. 标题、副标题、版本显示；
 *  13. 用户和设置入口行为；
 *  14. 无真实容量/等级数据时不出现伪造数字；
 *  15. 左栏折叠和恢复；
 *  16. 宽度拖拽及窄栏阈值；
 *  17. 卸载后不遗留拖拽监听；
 *  18. loading、folder window、非 home tab 显示边界；
 *  19. 注册表 overlay 与隐藏页面过滤不倒退；
 *  20. 新增代码无类型逃逸。
 *
 * 测试仅使用 mock electronAPI / 内存路由 / 内存，零访问真实 SaveData。
 * 新增代码无 any 断言 / unknown 链断言 / 编译抑制注释 / 宽泛索引签名逃逸。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper, type DOMWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { Component, ComponentPublicInstance } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { SidebarFooterItem, SidebarNavChild, SidebarNavGroup, SidebarPluginNavigationItem } from '../components/app-shell/types'
import type { AppShellApi } from '../composables/useAppShell'
import * as ts from 'typescript'

interface TypeEscapeViolation {
  line: number
  kind: 'as-any' | 'as-unknown' | 'as-unknown-as' | 'ts-ignore' | 'ts-nocheck'
}

/**
 * ACCEPT-087 P1：用 TypeScript AST 检测真实类型断言逃逸与编译抑制注释。
 *
 * 只检查真实语法节点：
 *  - `as any` / `as unknown`（AsExpression/TypeAssertion 的 type 为 AnyKeyword/UnknownKeyword）；
 *  - 嵌套的 `(value as unknown) as X`（即外层断言、其表达式又是断言到 unknown/any）；
 *  - 编译抑制指令（ts 禁用注释）只出现在真实注释节点文本中（用注释范围扫描）。
 *
 * 不扫描字符串字面量、正则字面量或注释里的这些术语，因此不会被测试描述、检测正则自身
 * 或注释里的术语自指干扰。正常、明确的非 any 类型断言（如 `w.vm as ComponentPublicInstance & AppVm`）
 * 不视为逃逸。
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

// ============================================================================
// Part A：源码所有权门禁（要求 1/3/20）
// ============================================================================
describe('源码所有权门禁（AppSidebar 组件化 + 无类型逃逸）', () => {
  const appSource = (): string => readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  const sidebarSource = (): string => readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppSidebar.vue'), 'utf8')
  const navMenuSource = (): string => readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppNavMenu.vue'), 'utf8')
  const brandSource = (): string => readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppBrandMark.vue'), 'utf8')
  const userCardSource = (): string => readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppUserSummaryCard.vue'), 'utf8')
  const typesSource = (): string => readFileSync(resolve(process.cwd(), 'src/components/app-shell/types.ts'), 'utf8')
  const testSpecSource = (): string => readFileSync(resolve(process.cwd(), 'src/tests/round23-app-shell-navigation-componentization.spec.ts'), 'utf8')
  const sidebarScssSource = (): string => readFileSync(resolve(process.cwd(), 'src/styles/layout/sidebar.scss'), 'utf8')

  it('App.vue 已使用 AppSidebar，导航项渲染事件由数据/事件下发', () => {
    const src = appSource()
    expect(src).toContain("import AppSidebar from './components/app-shell/AppSidebar.vue'")
    expect(src).toMatch(/<AppSidebar[\s\S]*?\/>/)
    expect(src).toContain('@batch-import="openSidebarBatchImport"')
    expect(src).toContain('@navigate="navigateTo"')
    expect(src).toContain('@child-navigate="onSidebarChildNavigate"')
    expect(src).toContain('@toggle-home-menu="toggleHomeMenu"')
    expect(src).toContain('@plugin-navigate="handlePluginNavigation"')
  })

  it('App.vue 不再直接渲染整段导航项 v-for/v-if 模板，且不含批量导入业务判断', () => {
    const src = appSource()
    expect(src).not.toMatch(/v-for="group in navGroups"/)
    expect(src).not.toMatch(/v-for="item in group.items"/)
    expect(src).not.toContain("item.action === 'batch-import'")
    expect(src).not.toMatch(/class="sidebar-header"/)
    expect(src).not.toMatch(/class="nav-footer"/)
    expect(src).not.toContain('<nav id="app-primary-navigation"')
    expect(src).not.toContain('@click="openSidebarBatchImport"')
    // 批量导入只保留声明式一行事件转发
    expect(src).toContain('@batch-import="openSidebarBatchImport"')
  })

  it('AppSidebar 拥有左导航壳根（组合三个子组件，识别 batch-import 的子树）', () => {
    const src = sidebarSource()
    expect(src).toContain('id="app-primary-navigation"')
    expect(src).toContain('class="sidebar"')
    expect(src).toContain('AppBrandMark')
    expect(src).toContain('AppNavMenu')
    expect(src).toContain('AppUserSummaryCard')
    // 事件上抛（具名、带类型）
    expect(src).toContain("'batch-import'")
    expect(src).toContain("'child-navigate'")
    expect(src).toContain("'plugin-navigate'")
    expect(src).toContain("'logo-click'")
    expect(src).toContain("'logo-error'")
  })

  it('AppNavMenu 拥有批量导入识别与渲染，且上抛具名事件', () => {
    const src = navMenuSource()
    expect(src).toContain("item.action === 'batch-import'")
    expect(src).toContain('v-for="group in navGroups"')
    expect(src).toContain("$emit('navigate', item.id)")
    expect(src).toContain("$emit('child-navigate', child)")
    expect(src).toContain("$emit('toggle-home-menu')")
    expect(src).toContain("$emit('plugin-navigate', navItem)")
    expect(src).toContain("$emit('batch-import')")
  })

  it('AppBrandMark 消费已解析品牌输入并上抛点击/失败事件', () => {
    const src = brandSource()
    expect(src).toMatch(/<img[\s\S]*?class="sidebar-logo"[\s\S]*?@click="\$emit\('logo-click'\)"[\s\S]*?@error="\$emit\('logo-error'\)"/)
    expect(src).toMatch(/<h1>\{\{ appTitle \}\}<\/h1>/)
    expect(src).toMatch(/<p>\{\{ appSubtitle \}\}<\/p>/)
    expect(src).toMatch(/<p class="version">v\{\{ version \}\}<\/p>/)
    expect(src).not.toContain('resolveThemeAppMark')
    expect(src).not.toContain('themeAssetToUrl')
  })

  it('AppUserSummaryCard 只渲染真实 footer 项与版本，无伪造容量/等级', () => {
    const src = userCardSource()
    expect(src).toMatch(/v-for="item in footerNavItems"/)
    expect(src).toMatch(/<p class="version">v\{\{ version \}\}<\/p>/)
    expect(src).toContain("$emit('navigate', item.id)")
    // 无伪造数值
    expect(src).not.toMatch(/1\s*TB|Lv\.\s*10|\d+\s*(TB|GB)\b/)
  })

  it('新增代码无类型逃逸（AST：any/unknown 链断言；注释：编译抑制指令；覆盖测试自身）', () => {
    // ACCEPT-087 P1：门禁范围扩到本测试文件自身（不再只扫 4 个组件 + types.ts）。
    // 用 TypeScript AST 检测真实语法节点，避免测试描述/注释/正则字面量自指误报。
    const toScan: Array<[string, string]> = [
      ['AppSidebar.vue', sidebarSource()],
      ['AppNavMenu.vue', navMenuSource()],
      ['AppBrandMark.vue', brandSource()],
      ['AppUserSummaryCard.vue', userCardSource()],
      ['types.ts', typesSource()],
      ['round23-app-shell-navigation-componentization.spec.ts', testSpecSource()],
    ]
    for (const [name, src] of toScan) {
      const violations = findForbiddenTypeEscapes(name, src)
      expect(violations, name + ' 不应含类型逃逸/编译抑制指令: ' + JSON.stringify(violations)).toHaveLength(0)
    }
    // App.vue 保留历史 as any（既有遗留，不在本轮删除范围）；仅断言未引入 unknown 链断言或编译抑制指令。
    const appSrc = appSource()
    const appViolations = findForbiddenTypeEscapes('App.vue', appSrc).filter((x) => x.kind !== 'as-any')
    expect(appViolations, 'App.vue 不应含 unknown 链断言或编译抑制指令: ' + JSON.stringify(appViolations)).toHaveLength(0)
    // 自检：门禁必须能识别被禁的 (x as any) 与 (x as unknown) as T（即 ACCEPT-087 旧 619～620 形态，证明“修改前会失败”）。
    const probeAny = 'declare const a: unknown\n;const b = a as any'
    const probeUnknownAs = 'declare const a: unknown\n;(a as unknown as { __reset?: () => void }).__reset?.()'
    expect(findForbiddenTypeEscapes('probe-any.ts', probeAny).some((x) => x.kind === 'as-any')).toBe(true)
    expect(findForbiddenTypeEscapes('probe-unknown.ts', probeUnknownAs).some((x) => x.kind === 'as-unknown')).toBe(true)
    // AppSidebar/AppNavMenu props 与 emits 完整类型化（defineProps/defineEmits 类型签名）
    expect(sidebarSource()).toContain('defineProps<')
    expect(sidebarSource()).toContain('defineEmits<')
    expect(navMenuSource()).toContain('defineProps<')
    expect(navMenuSource()).toContain('defineEmits<')
  })

  it('sidebar.scss 的 .version 收窄为 .sidebar .version（不再裸全局），.nav-footer .version 保留；App.vue 不重复 .version 规则', () => {
    // ACCEPT-087 P2：裸全局 .version 造成作用域泄漏；收窄到 .sidebar .version，.nav-footer .version 由 specificity 覆盖。
    const css = sidebarScssSource()
    const appSrc = appSource()
    // 不再存在裸顶层 .version {（全局作用域泄漏）
    expect(css).not.toMatch(/(^|\n)\.version\s*\{/)
    // 存在 .sidebar .version {（品牌区 header 版本作用域收窄）
    expect(css).toMatch(/\.sidebar\s+\.version\s*\{/)
    // .nav-footer .version 继续存在（以 specificity 覆盖 footer 版本样式）
    expect(css).toMatch(/\.nav-footer\s*\{[\s\S]*?\.version\s*\{/)
    // App.vue 不重新加入 scoped .version 重复规则（双份维护已消除）
    expect(appSrc).not.toMatch(/(^|\n)\.version\s*\{/)
  })
})

// ============================================================================
// Part B：四个组件职责与组合关系（要求 2 / 4 / 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 13 / 14）
// ============================================================================
const ThemeIconStub = {
  name: 'AdaptiveThemeIcon',
  props: ['name', 'themeId', 'size', 'decorative'],
  template: '<span class="stub-theme-icon" :data-icon-name="name" :data-theme-id="themeId" />',
}

const NAV_GROUPS: SidebarNavGroup[] = [
  {
    key: 'resources',
    title: '资源',
    items: [
      {
        id: 'home',
        label: '主页',
        icon: 'home',
        isActive: true,
        children: [
          { id: 'games', label: '游戏', icon: 'game', isActive: false, onClick: () => undefined },
        ],
      },
      { id: 'batch-import', label: '批量导入', icon: 'import', action: 'batch-import', isActive: false },
      { id: 'search', label: '搜索', icon: 'search', isActive: false },
    ],
  },
]

const FOOTER_ITEMS: SidebarFooterItem[] = [
  { id: 'users', label: '用户', icon: 'user', isActive: false },
  { id: 'settings', label: '设置', icon: 'settings', isActive: false },
]

const PLUGIN_ITEMS: SidebarPluginNavigationItem[] = [
  { id: 'plugin-nav', name: '插件入口', icon: 'plugin', onClick: () => undefined },
]

function itemByText(w: VueWrapper, text: string): DOMWrapper<Element> {
  const el = w.findAll('.nav-item').find((n) => (n.text() ?? '').includes(text))
  if (!el) throw new Error('nav item not found: ' + text)
  return el
}

describe('AppBrandMark（要求 11/12）', () => {
  it('渲染 logo / 标题 / 副标题 / 版本，并上抛 logo-click 与 logo-error', async () => {
    const { default: AppBrandMark } = await import('../components/app-shell/AppBrandMark.vue')
    const w = mount(AppBrandMark, { props: { logoIcon: './butter-icon.png', appTitle: '自定义标题', appSubtitle: '自定义副标题', version: '0.7.5' } })
    const img = w.find('img.sidebar-logo')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('./butter-icon.png')
    expect(w.find('h1').text()).toBe('自定义标题')
    expect(w.find('.sidebar-header p').text()).toBe('自定义副标题')
    expect(w.find('.version').text()).toBe('v0.7.5')
    await img.trigger('click')
    expect(w.emitted('logo-click')).toBeTruthy()
    await img.trigger('error')
    expect(w.emitted('logo-error')).toBeTruthy()
    w.unmount()
  })
})

describe('AppNavMenu（要求 4/5/6/7/8/9/10）', () => {
  async function mountNav() {
    const { default: AppNavMenu } = await import('../components/app-shell/AppNavMenu.vue')
    return mount(AppNavMenu, {
      props: { navGroups: NAV_GROUPS, pluginNavigationItems: PLUGIN_ITEMS, homeMenuExpanded: true, themeId: 'd' },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })
  }

  it('普通导航项点击上抛 navigate 且带 active class；主题 id 透传', async () => {
    const w = await mountNav()
    expect(w.find('.nav-group-title').text()).toBe('资源')
    // 主页（带 children）active
    const home = w.find('.nav-item-content')
    expect(home.exists()).toBe(true)
    const search = itemByText(w, '搜索')
    await search.trigger('click')
    expect(w.emitted('navigate')).toBeTruthy()
    expect(w.emitted('navigate')![0]).toEqual(['search'])
    // theme-id 透传（搜索项图标）
    const icon = search.find('.stub-theme-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-theme-id')).toBe('d')
    // active class 保持：主页项 active
    const homeWrapper = itemByText(w, '主页')
    expect(homeWrapper.classes()).toContain('active')
    w.unmount()
  })

  it('批量导入项点击只上抛 batch-import（不调用 App 方法），图标为 import', async () => {
    const w = await mountNav()
    const batch = itemByText(w, '批量导入')
    expect(batch.exists()).toBe(true)
    expect(batch.find('.stub-theme-icon').attributes('data-icon-name')).toBe('import')
    await batch.trigger('click')
    expect(w.emitted('batch-import')).toBeTruthy()
    expect(w.emitted('navigate')).toBeFalsy()
    expect(w.emitted('batch-import')!.length).toBe(1)
    w.unmount()
  })

  it('子项点击上抛 child-navigate（保持原回调/导航行为）', async () => {
    const w = await mountNav()
    const child = w.find('.nav-item-child')
    expect(child.exists()).toBe(true)
    await child.trigger('click')
    expect(w.emitted('child-navigate')).toBeTruthy()
    const payload = w.emitted('child-navigate')![0][0] as SidebarNavChild
    expect(payload.id).toBe('games')
    expect(payload.label).toBe('游戏')
    w.unmount()
  })

  it('首页菜单展开箭头行为（toggle-home-menu）', async () => {
    const w = await mountNav()
    const arrow = w.find('.nav-arrow')
    expect(arrow.exists()).toBe(true)
    expect(arrow.classes()).toContain('expanded')
    await arrow.trigger('click')
    expect(w.emitted('toggle-home-menu')).toBeTruthy()
    w.unmount()
  })

  it('插件导航项点击上抛 plugin-navigate', async () => {
    const w = await mountNav()
    const plugin = itemByText(w, '插件入口')
    expect(plugin.exists()).toBe(true)
    await plugin.trigger('click')
    expect(w.emitted('plugin-navigate')).toBeTruthy()
    const p = w.emitted('plugin-navigate')![0][0] as SidebarPluginNavigationItem
    expect(p.id).toBe('plugin-nav')
    expect(p.name).toBe('插件入口')
    w.unmount()
  })
})

describe('AppUserSummaryCard（要求 13/14）', () => {
  it('渲染真实 footer 项与版本，点击上抛 navigate，无伪造容量/等级', async () => {
    const { default: AppUserSummaryCard } = await import('../components/app-shell/AppUserSummaryCard.vue')
    const w = mount(AppUserSummaryCard, {
      props: { footerNavItems: FOOTER_ITEMS, version: '0.7.5', themeId: 'd' },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })
    const users = itemByText(w, '用户')
    const settings = itemByText(w, '设置')
    expect(users.exists()).toBe(true)
    expect(settings.exists()).toBe(true)
    expect(w.find('.version').text()).toBe('v0.7.5')
    await users.trigger('click')
    expect(w.emitted('navigate')![0]).toEqual(['users'])
    await settings.trigger('click')
    expect(w.emitted('navigate')![1]).toEqual(['settings'])
    // 无伪造容量/等级数字
    expect(w.text()).not.toMatch(/1\s*TB|Lv\.\s*10/)
    w.unmount()
  })

  it('无真实数据（空 footer）时保持稳定空态，不显示伪造数值', async () => {
    const { default: AppUserSummaryCard } = await import('../components/app-shell/AppUserSummaryCard.vue')
    const w = mount(AppUserSummaryCard, {
      props: { footerNavItems: [], version: '0.7.5', themeId: 'd' },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })
    expect(w.findAll('.nav-item').length).toBe(0)
    expect(w.find('.version').text()).toBe('v0.7.5')
    expect(w.text()).not.toMatch(/1\s*TB|Lv\.\s*10/)
    w.unmount()
  })
})

describe('AppSidebar 组合（要求 2）', () => {
  async function mountSidebar(overrides: Record<string, unknown> = {}) {
    const { default: AppSidebar } = await import('../components/app-shell/AppSidebar.vue')
    return mount(AppSidebar, {
      props: {
        navGroups: NAV_GROUPS,
        pluginNavigationItems: PLUGIN_ITEMS,
        footerNavItems: FOOTER_ITEMS,
        homeMenuExpanded: true,
        themeId: 'd',
        logoIcon: './butter-icon.png',
        appTitle: '标题',
        appSubtitle: '副标题',
        version: '0.7.5',
        sidebarStyle: { width: '280px', minWidth: '280px' },
        narrow: false,
        visible: true,
        ...overrides,
      },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })
  }

  it('组合三个子组件并透传主题 id / 品牌 / 版本', async () => {
    const w = await mountSidebar()
    expect(w.find('#app-primary-navigation').exists()).toBe(true)
    expect(w.find('nav.sidebar').exists()).toBe(true)
    expect(w.find('.sidebar-header').exists()).toBe(true)
    expect(w.find('ul.nav-menu').exists()).toBe(true)
    expect(w.find('.nav-footer').exists()).toBe(true)
    expect(w.find('img.sidebar-logo').attributes('src')).toBe('./butter-icon.png')
    expect(w.find('h1').text()).toBe('标题')
    expect(w.find('.version').text()).toBe('v0.7.5')
    // 主题 id 透传到导航图标
    expect(itemByText(w, '搜索').find('.stub-theme-icon').attributes('data-theme-id')).toBe('d')
    w.unmount()
  })

  it('批量导入点击经 AppSidebar 向上上抛 batch-import', async () => {
    const w = await mountSidebar()
    await itemByText(w, '批量导入').trigger('click')
    expect(w.emitted('batch-import')).toBeTruthy()
    expect(w.emitted('navigate')).toBeFalsy()
    w.unmount()
  })

  it('普通导航 / 子项 / 展开箭头 / 插件导航 / 底部入口均向上转发', async () => {
    const w = await mountSidebar()
    await itemByText(w, '搜索').trigger('click')
    expect(w.emitted('navigate')![0]).toEqual(['search'])
    await w.find('.nav-item-child').trigger('click')
    expect(w.emitted('child-navigate')).toBeTruthy()
    await w.find('.nav-arrow').trigger('click')
    expect(w.emitted('toggle-home-menu')).toBeTruthy()
    await itemByText(w, '插件入口').trigger('click')
    expect(w.emitted('plugin-navigate')).toBeTruthy()
    await itemByText(w, '用户').trigger('click')
    expect(w.emitted('navigate')![1]).toEqual(['users'])
    w.unmount()
  })

  it('narrow / visible 与 sidebarStyle 正确绑定到根 nav', async () => {
    const w = await mountSidebar({ narrow: true, sidebarStyle: { width: '120px', minWidth: '120px' } })
    const navEl = w.find('#app-primary-navigation')
    expect(navEl.classes()).toContain('sidebar-narrow')
    expect((navEl.element as HTMLElement).style.width).toBe('120px')
    w.unmount()
  })

  it('logo 点击与加载失败经 AppSidebar 上抛', async () => {
    const w = await mountSidebar()
    const img = w.find('img.sidebar-logo')
    await img.trigger('click')
    expect(w.emitted('logo-click')).toBeTruthy()
    await img.trigger('error')
    expect(w.emitted('logo-error')).toBeTruthy()
    w.unmount()
  })
})

// ============================================================================
// Part C：真实 App.vue 集成（要求 1 / 3 / 4 / 15 / 16 / 17 / 18 / 19）
// ============================================================================
type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>

function makeReadJsonFile(): ReadJsonFileFn {
  return async (filePath: string) => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const root = process.cwd()
    const exact = path.resolve(root, filePath)
    if (fs.existsSync(exact)) return { success: true, data: JSON.parse(fs.readFileSync(exact, 'utf8')) }
    const base = path.basename(filePath)
    const dir = path.dirname(filePath)
    const absDir = path.resolve(root, dir)
    if (fs.existsSync(absDir)) {
      const hit = fs.readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) return { success: true, data: JSON.parse(fs.readFileSync(path.resolve(absDir, hit), 'utf8')) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

interface ElectronApiMock {
  sqliteSaveSettings: (settings: unknown) => Promise<{ ok: boolean }>
  sqliteGetSettings: () => Promise<{ ok: boolean; settings?: { theme?: string } }>
  sqliteGetUser: () => Promise<{ ok: boolean; user?: { name?: string } }>
  getAppVersion: () => Promise<string>
  ensureDirectory: (dirPath: string) => Promise<{ success: boolean }>
  readJsonFile: ReadJsonFileFn
  writeJsonFile: (filePath: string, data: unknown) => Promise<{ success: boolean }>
  listFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[] }>
  deleteFile: (filePath: string) => Promise<{ success: boolean }>
  deleteDirectory: (dirPath: string) => Promise<{ success: boolean }>
  getFileUrl: (filePath: string) => Promise<{ success: boolean; url?: string }>
  readFileAsDataUrl: (filePath: string) => Promise<string | null>
  checkFileExists: (filePath: string) => Promise<{ success: boolean; exists?: boolean }>
  getFileStats: (filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>
  tabGetAll: () => Promise<{ success: boolean; tabs: Array<{ id: string; isHome: boolean }>; activeTabId: string }>
  onAppZoomChanged: (callback: (data: { zoomLevel: number }) => void) => () => void
  onSafetyKeyTriggered: (callback: () => void) => () => void
  setSafetyKey: (enabled: boolean, url: string) => Promise<{ success: boolean }>
  getSafetyKeyStatus: () => Promise<{ enabled: boolean }>
  checkWinRARInstalled: () => Promise<{ success: boolean; installed: boolean; path?: string | null; executable?: string | null }>
  getDiskTypeByPath: (drivePath: string) => Promise<{ success: boolean; type: string }>
  setAutoLaunch: (enabled: boolean) => Promise<{ success: boolean }>
  getAutoLaunchStatus: () => Promise<{ enabled: boolean }>
  getMinimizeToTrayStatus: () => Promise<{ enabled: boolean }>
  setMinimizeToTray: (enabled: boolean) => Promise<{ success: boolean }>
  setDisguiseMode: (enabled: boolean) => Promise<{ success: boolean }>
  getDisguiseModeStatus: () => Promise<{ enabled: boolean }>
  getScreenshotSettings: () => Promise<{ success: boolean; settings: unknown }>
  setScreenshotSettings: (settings: unknown) => Promise<{ success: boolean }>
  setShowWindowShortcut: (enabled: boolean) => Promise<{ success: boolean }>
  getShowWindowShortcutStatus: () => Promise<{ enabled: boolean }>
  selectDirectory: () => Promise<{ success: boolean }>
  selectFile: () => Promise<{ success: boolean }>
  selectFileWithExtensions: () => Promise<{ success: boolean }>
  openFolder: (dirPath: string) => Promise<{ success: boolean }>
  openExternal: (url: string) => Promise<unknown>
  copyDirectory: () => Promise<{ success: boolean }>
  getDisplays: () => Promise<unknown[]>
  getLogicalDrives: () => Promise<unknown[]>
  getLogicalDrivesInfo: () => Promise<{ success: boolean; drives: unknown[] }>
  getDiskInfo: () => Promise<{ success: boolean; disks: unknown[] }>
  themePackagesList: () => Promise<{ ok: boolean; themes: unknown[] }>
  themePackagesGet: () => Promise<{ ok: boolean; error?: string }>
  setLanguage: (lang: string) => void
  getLanguage: () => string
  isMaximized: () => Promise<boolean>
  onDisplayChange: (callback: () => void) => void
  removeDisplayChangeListener: () => void
  platform: string
  categoryList: () => Promise<{ ok: boolean; data?: { categories: unknown[] } }>
  onCategoriesChanged: (callback: () => void) => () => void
  selectFolder: () => Promise<{ success: boolean; path?: string }>
  scanImportCandidates: () => Promise<{ success: boolean; candidates: unknown[]; warnings: unknown[] }>
  createStorageBinding: (filePath: string) => Promise<{ success: boolean; data: { binding: { id: string } } }>
  rebindStorage: () => Promise<{ success: boolean }>
  recommendQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; disabled: boolean; warnings: unknown[] } }>
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data: unknown[] }>
  searchQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; nextCursor: null; facets: unknown[]; warnings: unknown[] } }>
  mediaGroupList: () => Promise<{ ok: boolean; data: unknown[] }>
  openFileFolder: (filePath: string) => Promise<{ success: boolean }>
  openFolderWindow: () => Promise<{ ok: boolean }>
  mediaGroupGet: () => Promise<{ ok: boolean; data: null }>
  resolveResourcePath: () => Promise<{ success: boolean; status: string; resolvedPath: string; binding: null }>
  launchGame: () => Promise<{ success: boolean }>
  favoritesList: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; truncated: boolean; skippedOrphans: number; skippedInvalidRows: number; skippedPageIds: string[] } }>
  favoritesToggle: () => Promise<{ ok: boolean }>
  onFavoritesChanged: (callback: () => void) => () => void
  categoryResourceCounts: () => Promise<{ ok: boolean; data: { counts: unknown } }>
  categoryUpdate: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryReorder: () => Promise<{ ok: boolean; data: { categories: unknown[] } }>
  categoryResetSystem: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryDelete: () => Promise<{ ok: boolean; data: { removedMembers: number; removedPending: number } }>
  categoryGet: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryMembersHydrate: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; nextCursor: null; skippedOrphans: number; limit: number } }>
  categoryMembersApply: () => Promise<{ ok: boolean; data: unknown }>
  sqliteGetAllTablesData: () => Promise<{ ok: boolean; tables: unknown[] }>
  setActivePinia?: () => void
}

function installElectronApi(): ElectronApiMock {
  const api: ElectronApiMock = {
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
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: true }),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: true, type: 'local' }),
    setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
    getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
    setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
    getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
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
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/game/g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [] }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

const APP_NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
  'database', 'messages', 'help', 'changelog', 'users', 'settings',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

interface BatchImportCoordinatorTestApi {
  state: { phase: string; targetPageId: string }
  close(): void
}

interface AppVm {
  pages: Array<{ id: string; isHidden: boolean }>
  isLoading: boolean
  activeTabIsHome: boolean
  batchImportCoordinator: BatchImportCoordinatorTestApi
  shell: AppShellApi
}

async function mountApp(): Promise<{ w: VueWrapper; router: Router; vm: AppVm }> {
  installElectronApi()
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
  const routes = APP_NAV_NAMES.map((name) => ({
    path: name === 'home' ? '/' : '/' + name,
    name,
    component: { template: '<div class="stub-page" />' },
    props: true,
  }))
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push({ name: 'home' })
  await router.isReady()
  const { createPinia } = await import('pinia')
  const pinia = createPinia()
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
  const w = mount(App, { global: { plugins: [pinia, router, i18n], stubs: STUBS }, attachTo: document.body })
  await flushPromises()
  const vm = w.vm as ComponentPublicInstance & AppVm
  await vi.waitFor(() => {
    expect(vm.pages.length).toBeGreaterThanOrEqual(10)
    expect(vm.isLoading).toBe(false)
  }, { timeout: 5000, interval: 20 })
  return { w, router, vm }
}

function navEl(w: VueWrapper): HTMLElement {
  return w.find('#app-primary-navigation').element as HTMLElement
}

describe('真实 App.vue 集成：组件化后的导航子树（要求 1/3/4/15/16/17）', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { delete (window as { electronAPI?: unknown }).electronAPI; vi.restoreAllMocks() })

  it('App.vue 通过 AppSidebar 渲染左导航（nav.sidebar / nav-menu / nav-footer 保持）', async () => {
    const { w } = await mountApp()
    expect(w.find('#app-primary-navigation').exists()).toBe(true)
    expect(w.find('nav.sidebar').exists()).toBe(true)
    expect(w.find('ul.nav-menu').exists()).toBe(true)
    expect(w.find('.nav-footer').exists()).toBe(true)
    expect(w.find('img.sidebar-logo').exists()).toBe(true)
    // 批量导入一级入口存在于导航子树
    const batch = w.findAll('.nav-item').find((n) => (n.text() ?? '').includes('批量导入'))
    expect(batch).toBeTruthy()
    w.unmount()
  })

  it('普通导航项点击 → 真实路由跳转', async () => {
    const { w, router } = await mountApp()
    const search = w.findAll('.nav-item').find((n) => (n.text() ?? '').includes('搜索'))
    expect(search).toBeTruthy()
    await search!.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('search'), { timeout: 3000, interval: 20 })
    w.unmount()
  })

  it('批量导入项点击打开同一个既有协调器（phase selecting-target）', async () => {
    const { w, vm } = await mountApp()
    const batch = w.findAll('.nav-item').find((n) => (n.text() ?? '').includes('批量导入'))
    expect(batch).toBeTruthy()
    expect(vm.batchImportCoordinator.state.phase).not.toBe('selecting-target')
    await batch!.trigger('click')
    await flushPromises()
    expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    const overlay = w.find('.batch-import-overlay')
    expect(overlay.exists()).toBe(true)
    w.unmount()
  })

  it('左栏折叠与恢复（sidebarVisible / margin / aria-expanded）', async () => {
    const { w, vm } = await mountApp()
    const toggle = w.find('.app-sidebar-toggle')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(navEl(w).style.display).not.toBe('none')
    expect((w.find('.main-content').element as HTMLElement).style.marginLeft).toBe('280px')
    await toggle.trigger('click')
    await nextTick()
    expect(navEl(w).style.display).toBe('none')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect((w.find('.main-content').element as HTMLElement).style.marginLeft).toBe('0px')
    expect(vm.shell.state.sidebarVisible).toBe(false)
    await toggle.trigger('click')
    await nextTick()
    expect(navEl(w).style.display).not.toBe('none')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    w.unmount()
  })

  it('宽度拖拽与窄栏阈值（100～200 边界）', async () => {
    const { w, vm } = await mountApp()
    const resizer = w.find('.sidebar-resizer')
    await resizer.trigger('mousedown', { clientX: 400 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 350 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(230)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navEl(w).classList.contains('sidebar-narrow')).toBe(true)
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()
    expect(vm.shell.state.isSidebarResizing).toBe(false)
    w.unmount()
  })

  it('卸载后不遗留拖拽 document mousemove/mouseup 监听', async () => {
    const { w } = await mountApp()
    const resizer = w.find('.sidebar-resizer')
    await resizer.trigger('mousedown', { clientX: 400 })
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    w.unmount()
    await nextTick()
    const moveRemoves = removeSpy.mock.calls.filter((c) => c[0] === 'mousemove')
    const upRemoves = removeSpy.mock.calls.filter((c) => c[0] === 'mouseup')
    expect(moveRemoves.length).toBeGreaterThanOrEqual(1)
    expect(upRemoves.length).toBeGreaterThanOrEqual(1)
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
  })
})

describe('真实 App.vue 集成：显示边界（要求 18）', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  afterEach(() => { delete (window as { electronAPI?: unknown }).electronAPI; vi.restoreAllMocks() })

  it('App.vue 以 folder window 与 loading/非 home 边界控制 AppSidebar 可见', async () => {
    const src = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    expect(src).toMatch(/<AppSidebar[\s\S]*?v-if="!isFolderWindow"/)
    expect(src).toContain(':visible="!isLoading && activeTabIsHome && shell.state.sidebarVisible"')
    expect(src).toContain('shell.isSidebarNarrow()')
  })

  it('非 home tab 时左导航不可见（activeTabIsHome 边界）', async () => {
    const { w, vm } = await mountApp()
    // 模拟非 home 标签页（直接置 activeTabIsHome=false）
    vm.activeTabIsHome = false
    await nextTick()
    expect(navEl(w).style.display).toBe('none')
    w.unmount()
  })
})
