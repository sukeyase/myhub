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
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type ComponentMountingOptions, type VueWrapper, type DOMWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory, type RouteLocationRaw, type RouteRecordRaw, type Router } from 'vue-router'
import type { App, Component, ComponentPublicInstance, Plugin } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { SidebarFooterItem, SidebarNavChild, SidebarNavGroup, SidebarPluginNavigationItem } from '../components/app-shell/types'
import type { AppShellApi } from '../composables/useAppShell'
import { parseSearchQuery } from '../utils/searchQueryRoute'
import type { CategoriesChangedPayload, CategoryTagFacet, CategoryTagFacetsResult } from '../types/category'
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
    expect(src).toContain('class="grm-desktop-navigation"')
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
    expect(src).toMatch(/<button[\s\S]*?class="grm-desktop-brand__mark-button"[\s\S]*?:aria-label="appTitle"[\s\S]*?:title="appTitle"[\s\S]*?@click="\$emit\('logo-click'\)"/)
    expect(src).toMatch(/<img[\s\S]*?:src="logoIcon"[\s\S]*?class="grm-desktop-brand__logo"[\s\S]*?@error="\$emit\('logo-error'\)"/)
    expect(src).toContain('appSubtitle: string')
    expect(src).toContain('version: string')
    expect(src).not.toContain('resolveThemeAppMark')
    expect(src).not.toContain('themeAssetToUrl')
  })

  it('AppUserSummaryCard 只渲染真实 footer 项与版本，无伪造容量/等级', () => {
    const src = userCardSource()
    expect(src).toMatch(/v-for="item in orderedFooterNavItems"/)
    expect(src).toContain(':data-view-id="item.id"')
    expect(src).toContain(':aria-current="item.isActive ? \'page\' : undefined"')
    expect(src).toContain(':aria-label="item.label"')
    expect(src).toContain(':title="item.label"')
    expect(src).toMatch(/<span class="grm-desktop-user-summary__sr-only">版本 v\{\{ props\.version \}\}<\/span>/)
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

  it('壳层组件使用新的 grm-desktop 命名空间，不复用旧侧栏类作为最终呈现', () => {
    const sources = [sidebarSource(), navMenuSource(), brandSource(), userCardSource()]
    for (const src of sources) {
      expect(src).toContain('grm-desktop-')
      expect(src).not.toContain('class="sidebar"')
      expect(src).not.toContain('class="nav-item"')
    }
    // 旧全局样式本批次不改写；只确认新组件不再依赖它的类名。
    expect(sidebarScssSource()).toContain('.sidebar')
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

interface PartBOwnedMount {
  host: HTMLDivElement
  app: App | null
  wrapper: VueWrapper | null
  restoreMocks?: () => void
}

interface PartBOwnedMountRegistry {
  register(): PartBOwnedMount
}

class PartBMountCleanupError extends Error {
  readonly causes: readonly unknown[]

  constructor(message: string, causes: readonly unknown[]) {
    super(message)
    this.name = 'PartBMountCleanupError'
    this.causes = causes
  }
}

async function withPartBOwnedMounts(run: (mounts: PartBOwnedMountRegistry) => Promise<void>): Promise<void> {
  const ownedMounts: PartBOwnedMount[] = []
  const mounts: PartBOwnedMountRegistry = {
    register() {
      const owned: PartBOwnedMount = {
        host: document.createElement('div'),
        app: null,
        wrapper: null,
      }
      ownedMounts.push(owned)
      document.body.appendChild(owned.host)
      return owned
    },
  }
  let runFailed = false
  let runError: unknown
  try {
    await run(mounts)
  } catch (error) {
    runFailed = true
    runError = error
  }

  const cleanupErrors: unknown[] = []
  for (const owned of ownedMounts.reverse()) {
    try {
      await disposePartBOwnedMount(owned)
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  if (runFailed && cleanupErrors.length > 0) {
    throw new PartBMountCleanupError('Part B assertion and mount cleanup failed', [runError, ...cleanupErrors])
  }
  if (runFailed) throw runError
  if (cleanupErrors.length === 1) throw cleanupErrors[0]
  if (cleanupErrors.length > 1) {
    throw new PartBMountCleanupError('Part B mount cleanup failed', cleanupErrors)
  }
}

function mountPartBOwned<T>(
  owned: PartBOwnedMount,
  component: T,
  options: ComponentMountingOptions<T>,
): VueWrapper {
  const appCapture: Plugin = {
    install(app: App) {
      if (owned.app) throw new Error('Part B mount owner already captured an App')
      owned.app = app
    },
  }
  const wrapper = mount(component, {
    ...options,
    attachTo: owned.host,
    global: {
      ...options.global,
      plugins: [appCapture, ...(options.global?.plugins ?? [])],
    },
  })
  owned.wrapper = wrapper
  return wrapper
}

async function disposePartBOwnedMount(owned: PartBOwnedMount): Promise<void> {
  const errors: unknown[] = []
  try {
    if (owned.wrapper) owned.wrapper.unmount()
    else owned.app?.unmount()
  } catch (error) {
    errors.push(error)
  }
  try {
    await flushPromises()
  } catch (error) {
    errors.push(error)
  }
  try {
    owned.restoreMocks?.()
  } catch (error) {
    errors.push(error)
  }
  try {
    owned.host.remove()
  } catch (error) {
    errors.push(error)
  }
  owned.wrapper = null
  owned.app = null
  owned.restoreMocks = undefined
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new PartBMountCleanupError('Part B mount disposal failed', errors)
}

function partBButtonByLabel(w: VueWrapper, label: string): DOMWrapper<Element> {
  const button = w.findAll('button').find((candidate) => candidate.attributes('aria-label') === label)
  if (!button) throw new Error('accessible button not found: ' + label)
  return button
}

function partBButtonByViewId(w: VueWrapper, viewId: string): DOMWrapper<Element> {
  const button = w.findAll('button[data-view-id]').find((candidate) => candidate.attributes('data-view-id') === viewId)
  if (!button) throw new Error('navigation button not found: ' + viewId)
  return button
}

async function mockPartBUserProfileRead(owned: PartBOwnedMount): Promise<void> {
  const saveManager = (await import('../utils/SaveManager')).default
  const profileSpy = vi.spyOn(saveManager, 'loadUserProfile')
  owned.restoreMocks = () => profileSpy.mockRestore()
  profileSpy.mockResolvedValue({
    name: '',
    joinDate: '',
    loginHistory: [],
    checkInDays: [],
    totalUsageTime: 0,
  })
}

function itemByText(w: VueWrapper, text: string): DOMWrapper<Element> {
  const items = [
    ...w.findAll('.grm-desktop-navigation__item'),
    ...w.findAll('.grm-desktop-user-summary__item'),
  ]
  const el = items.find((n) => (n.text() ?? '').includes(text))
  if (!el) throw new Error('nav item not found: ' + text)
  return el
}

describe('AppBrandMark（要求 11/12）', () => {
  it('logo 使用品牌按钮的可访问名称与 tooltip，并上抛 logo-click 与 logo-error', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const { default: AppBrandMark } = await import('../components/app-shell/AppBrandMark.vue')
      const w = mountPartBOwned(owned, AppBrandMark, {
        props: { logoIcon: './app-mark-generic.svg', appTitle: '自定义标题', appSubtitle: '自定义副标题', version: '0.7.5' },
      })
      const markButton = partBButtonByLabel(w, '自定义标题')
      expect(markButton.attributes('title')).toBe('自定义标题')
      const img = markButton.find('img')
      expect(img.exists()).toBe(true)
      expect(img.attributes('src')).toBe('./app-mark-generic.svg')
      await markButton.trigger('click')
      expect(w.emitted('logo-click')).toEqual([[]])
      await img.trigger('error')
      expect(w.emitted('logo-error')).toEqual([[]])
    })
  })
})

describe('AppNavMenu（要求 4/5/6/7/8/9/10）', () => {
  async function mountNav(owned: PartBOwnedMount, homeMenuExpanded = true): Promise<VueWrapper> {
    const { default: AppNavMenu } = await import('../components/app-shell/AppNavMenu.vue')
    return mountPartBOwned(owned, AppNavMenu, {
      props: { navGroups: NAV_GROUPS, pluginNavigationItems: PLUGIN_ITEMS, homeMenuExpanded, themeId: 'd' },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })
  }

  it('普通导航项点击上抛 navigate 且带 active class；主题 id 透传', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountNav(owned)
      expect(w.find('[aria-label="资源分类导航"] h2').text()).toBe('资源')
      const home = partBButtonByViewId(w, 'home')
      expect(home.attributes('aria-current')).toBe('page')
      expect(home.classes()).toContain('grm-desktop-navigation__rail-item--active')
      const search = partBButtonByViewId(w, 'search')
      expect(search.attributes('aria-label')).toBe('搜索')
      await search.trigger('click')
      expect(w.emitted('navigate')).toEqual([['search']])
      const icon = search.find('.stub-theme-icon')
      expect(icon.exists()).toBe(true)
      expect(icon.attributes('data-theme-id')).toBe('d')
      expect(w.emitted('child-navigate')).toBeFalsy()
      expect(w.emitted('toggle-home-menu')).toBeFalsy()
      expect(w.emitted('plugin-navigate')).toBeFalsy()
      expect(w.emitted('batch-import')).toBeFalsy()
    })
  })

  it('批量导入项点击只上抛 batch-import（不调用 App 方法），图标为 import', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const expandedOwner = mounts.register()
      const expanded = await mountNav(expandedOwner)
      const categoryPanel = expanded.find('[aria-label="资源分类导航"]')
      const expandedBatch = categoryPanel.find('header [data-nav-action="batch-import"]')
      expect(expandedBatch.attributes('aria-label')).toBe('批量导入')
      expect(expandedBatch.attributes('title')).toBe('批量导入')
      expect(expandedBatch.find('.stub-theme-icon').attributes('data-icon-name')).toBe('import')
      await expandedBatch.trigger('click')
      expect(expanded.emitted('batch-import')).toHaveLength(1)
      expect(expanded.emitted('navigate')).toBeFalsy()
      expect(expanded.emitted('child-navigate')).toBeFalsy()

      const collapsedOwner = mounts.register()
      const collapsed = await mountNav(collapsedOwner, false)
      expect(collapsed.find('[aria-label="资源分类导航"]').exists()).toBe(false)
      const collapsedBatch = partBButtonByLabel(collapsed, '批量导入')
      expect(collapsedBatch.attributes('data-nav-action')).toBe('batch-import')
      expect(collapsedBatch.attributes('title')).toBe('批量导入')
      expect(collapsedBatch.find('.stub-theme-icon').attributes('data-icon-name')).toBe('import')
      await collapsedBatch.trigger('click')
      expect(collapsed.emitted('batch-import')).toHaveLength(1)
      expect(collapsed.emitted('navigate')).toBeFalsy()
      expect(collapsed.emitted('child-navigate')).toBeFalsy()
    })
  })

  it('子项点击上抛 child-navigate（保持原回调/导航行为）', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountNav(owned)
      const categoryList = w.find('ul[aria-label="资源分类"]')
      const child = categoryList.find('button[data-view-id="games"]')
      expect(child.attributes('aria-label')).toBe('游戏')
      expect(child.attributes('title')).toBe('游戏')
      expect(child.attributes('aria-current')).toBeUndefined()
      await child.trigger('click')
      expect(w.emitted('child-navigate')).toHaveLength(1)
      const payload = w.emitted('child-navigate')![0][0] as SidebarNavChild
      expect(payload.id).toBe('games')
      expect(payload.label).toBe('游戏')
      expect(typeof payload.onClick).toBe('function')
      expect(w.emitted('navigate')).toBeFalsy()
      expect(w.emitted('batch-import')).toBeFalsy()
    })
  })

  it('首页菜单展开箭头行为（toggle-home-menu）', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const expandedOwner = mounts.register()
      const expanded = await mountNav(expandedOwner)
      const expandedToggle = expanded.find('nav[aria-label="全局导航"] button[aria-controls="app-resource-category-panel"]')
      expect(expandedToggle.attributes('aria-label')).toBe('收起资源分类')
      expect(expandedToggle.attributes('title')).toBe('收起资源分类')
      expect(expandedToggle.attributes('aria-expanded')).toBe('true')
      expect(expanded.find('[aria-label="资源分类导航"]').exists()).toBe(true)
      await expandedToggle.trigger('click')
      expect(expanded.emitted('toggle-home-menu')).toHaveLength(1)
      expect(expanded.emitted('navigate')).toBeFalsy()
      expect(expanded.emitted('batch-import')).toBeFalsy()

      const collapsedOwner = mounts.register()
      const collapsed = await mountNav(collapsedOwner, false)
      const collapsedToggle = collapsed.find('nav[aria-label="全局导航"] button[aria-controls="app-resource-category-panel"]')
      expect(collapsedToggle.attributes('aria-label')).toBe('展开资源分类')
      expect(collapsedToggle.attributes('title')).toBe('展开资源分类')
      expect(collapsedToggle.attributes('aria-expanded')).toBe('false')
      expect(collapsed.find('[aria-label="资源分类导航"]').exists()).toBe(false)
      await collapsedToggle.trigger('click')
      expect(collapsed.emitted('toggle-home-menu')).toHaveLength(1)
      expect(collapsed.emitted('navigate')).toBeFalsy()
      expect(collapsed.emitted('batch-import')).toBeFalsy()
    })
  })

  it('插件导航项点击上抛 plugin-navigate', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountNav(owned)
      const plugin = partBButtonByLabel(w, '插件入口')
      expect(plugin.attributes('data-plugin-id')).toBe('plugin-nav')
      expect(plugin.attributes('title')).toBe('插件入口')
      await plugin.trigger('click')
      expect(w.emitted('plugin-navigate')).toHaveLength(1)
      const payload = w.emitted('plugin-navigate')![0][0] as SidebarPluginNavigationItem
      expect(payload.id).toBe('plugin-nav')
      expect(payload.name).toBe('插件入口')
      expect(payload).toEqual(PLUGIN_ITEMS[0])
      expect(w.emitted('navigate')).toBeFalsy()
      expect(w.emitted('child-navigate')).toBeFalsy()
      expect(w.emitted('batch-import')).toBeFalsy()
    })
  })
})

describe('AppUserSummaryCard（要求 13/14）', () => {
  it('渲染真实 footer 项与版本，点击上抛 navigate，无伪造容量/等级', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      await mockPartBUserProfileRead(owned)
      const { default: AppUserSummaryCard } = await import('../components/app-shell/AppUserSummaryCard.vue')
      const footerItems = FOOTER_ITEMS.map((item) => ({ ...item, isActive: item.id === 'settings' }))
      const w = mountPartBOwned(owned, AppUserSummaryCard, {
        props: { footerNavItems: footerItems, version: '0.7.5', themeId: 'd' },
        global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
      })
      await flushPromises()
      const settings = partBButtonByViewId(w, 'settings')
      const users = partBButtonByViewId(w, 'users')
      expect(w.findAll('button[data-view-id]').map((button) => button.attributes('data-view-id'))).toEqual(['settings', 'users'])
      expect(settings.attributes('aria-label')).toBe('设置')
      expect(settings.attributes('title')).toBe('设置')
      expect(settings.attributes('aria-current')).toBe('page')
      expect(settings.classes()).toContain('grm-desktop-user-summary__item--active')
      expect(users.attributes('aria-label')).toBe('用户')
      expect(users.attributes('title')).toBe('用户')
      expect(users.attributes('aria-current')).toBeUndefined()
      expect(w.find('.grm-desktop-user-summary__sr-only').text()).toBe('版本 v0.7.5')
      await settings.trigger('click')
      expect(w.emitted('navigate')).toEqual([['settings']])
      await users.trigger('click')
      expect(w.emitted('navigate')).toEqual([['settings'], ['users']])
      expect(w.text()).not.toMatch(/1\s*TB|Lv\.\s*10/)
    })
  })

  it('无真实数据（空 footer）时保持稳定空态，不显示伪造数值', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const { default: AppUserSummaryCard } = await import('../components/app-shell/AppUserSummaryCard.vue')
      const w = mountPartBOwned(owned, AppUserSummaryCard, {
        props: { footerNavItems: [], version: '0.7.5', themeId: 'd' },
        global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
      })
      expect(w.findAll('button[data-view-id]')).toHaveLength(0)
      expect(w.find('.grm-desktop-user-summary__sr-only').text()).toBe('版本 v0.7.5')
      expect(w.attributes('data-theme-pack')).toBe('d')
      expect(w.text()).not.toMatch(/1\s*TB|Lv\.\s*10/)
    })
  })
})

describe('AppSidebar 组合（要求 2）', () => {
  async function mountSidebar(owned: PartBOwnedMount, overrides: Record<string, unknown> = {}): Promise<VueWrapper> {
    await mockPartBUserProfileRead(owned)
    const { default: AppSidebar } = await import('../components/app-shell/AppSidebar.vue')
    const wrapper = mountPartBOwned(owned, AppSidebar, {
      props: {
        navGroups: NAV_GROUPS,
        pluginNavigationItems: PLUGIN_ITEMS,
        footerNavItems: FOOTER_ITEMS,
        homeMenuExpanded: true,
        themeId: 'd',
        logoIcon: './app-mark-generic.svg',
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
    await flushPromises()
    return wrapper
  }

  it('组合三个子组件并透传主题 id / 品牌 / 版本', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountSidebar(owned)
      const nav = w.find('#app-primary-navigation')
      expect(nav.exists()).toBe(true)
      expect(nav.classes()).toContain('grm-desktop-navigation')
      expect(nav.attributes('aria-label')).toBe('主导航')
      expect(nav.attributes('data-theme-pack')).toBe('d')
      expect(w.find('.grm-desktop-brand').exists()).toBe(true)
      expect(w.find('.grm-desktop-navigation__menu').exists()).toBe(true)
      expect(w.find('nav[aria-label="全局导航"]').exists()).toBe(true)
      expect(w.find('.grm-desktop-user-summary').exists()).toBe(true)
      const markButton = partBButtonByLabel(w, '标题')
      expect(markButton.attributes('title')).toBe('标题')
      expect(markButton.find('img').attributes('src')).toBe('./app-mark-generic.svg')
      expect(w.find('.grm-desktop-user-summary__sr-only').text()).toBe('版本 v0.7.5')
      expect(w.findAll('.grm-desktop-user-summary__item').map((button) => button.attributes('data-view-id'))).toEqual(['settings', 'users'])
      expect(partBButtonByViewId(w, 'search').find('.stub-theme-icon').attributes('data-theme-id')).toBe('d')
    })
  })

  it('批量导入点击经 AppSidebar 向上上抛 batch-import', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountSidebar(owned)
      const categoryPanel = w.find('[aria-label="资源分类导航"]')
      const batch = categoryPanel.find('header [data-nav-action="batch-import"]')
      expect(batch.attributes('aria-label')).toBe('批量导入')
      await batch.trigger('click')
      expect(w.emitted('batch-import')).toHaveLength(1)
      expect(w.emitted('navigate')).toBeFalsy()
      expect(w.emitted('child-navigate')).toBeFalsy()
    })
  })

  it('普通导航 / 子项 / 展开箭头 / 插件导航 / 底部入口均向上转发', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountSidebar(owned)
      await partBButtonByViewId(w, 'search').trigger('click')
      expect(w.emitted('navigate')).toEqual([['search']])
      const child = w.find('ul[aria-label="资源分类"] button[data-view-id="games"]')
      await child.trigger('click')
      expect(w.emitted('child-navigate')).toHaveLength(1)
      expect(w.emitted('navigate')).toEqual([['search']])
      const railToggle = w.find('nav[aria-label="全局导航"] button[aria-controls="app-resource-category-panel"]')
      await railToggle.trigger('click')
      expect(w.emitted('toggle-home-menu')).toHaveLength(1)
      const plugin = partBButtonByLabel(w, '插件入口')
      expect(plugin.attributes('data-plugin-id')).toBe('plugin-nav')
      await plugin.trigger('click')
      expect(w.emitted('plugin-navigate')).toHaveLength(1)
      expect(w.emitted('plugin-navigate')![0][0]).toEqual(PLUGIN_ITEMS[0])
      await partBButtonByViewId(w, 'users').trigger('click')
      expect(w.emitted('navigate')).toEqual([['search'], ['users']])
      expect(w.emitted('batch-import')).toBeFalsy()
      expect(w.emitted('logo-click')).toBeFalsy()
    })
  })

  it('narrow / visible 与 sidebarStyle 正确绑定到根 nav', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const visibleOwner = mounts.register()
      const visible = await mountSidebar(visibleOwner, {
        narrow: true,
        sidebarStyle: { width: '120px', minWidth: '120px' },
        visible: true,
      })
      const nav = visible.find('#app-primary-navigation')
      expect(nav.classes()).toContain('grm-desktop-navigation--narrow')
      expect((nav.element as HTMLElement).style.width).toBe('120px')
      expect((nav.element as HTMLElement).style.display).not.toBe('none')
    })

    await withPartBOwnedMounts(async (mounts) => {
      const hiddenOwner = mounts.register()
      const hidden = await mountSidebar(hiddenOwner, { visible: false })
      expect((hidden.find('#app-primary-navigation').element as HTMLElement).style.display).toBe('none')
    })
  })

  it('logo 点击与加载失败经 AppSidebar 上抛', async () => {
    await withPartBOwnedMounts(async (mounts) => {
      const owned = mounts.register()
      const w = await mountSidebar(owned)
      const markButton = partBButtonByLabel(w, '标题')
      await markButton.trigger('click')
      expect(w.emitted('logo-click')).toEqual([[]])
      await markButton.find('img').trigger('error')
      expect(w.emitted('logo-error')).toEqual([[]])
    })
  })
})

// ============================================================================
// Part C：真实 App.vue 集成（要求 1 / 3 / 4 / 15 / 16 / 17 / 18 / 19）
// ============================================================================
type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>
type CategoryTagFacetsFn = (input: { categoryId: string }) => Promise<{
  ok: boolean
  data?: CategoryTagFacetsResult
  code?: string
}>
type CategoriesChangedHandler = (payload: CategoriesChangedPayload) => void
type AppTabKind = 'home' | 'browser-view' | 'folder-route' | 'start-page'
type AppTabSurfaceStatus = 'confirmed' | 'pending' | 'unknown'

interface AppTabProjectionFixture {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: AppTabSurfaceStatus
  tabs: Array<{ id: string; kind: AppTabKind; title: string; isHome: boolean }>
}

type TabStateChangedHandler = (projection: AppTabProjectionFixture) => void

interface CategoryEventsControl {
  emit(payload: CategoriesChangedPayload): void
  listenerCount(): number
  subscriptionCount(): number
  unsubscriptionCount(): number
}

interface TabStateEventsControl {
  emit(projection: AppTabProjectionFixture): void
  listenerCount(): number
  subscriptionCount(): number
  unsubscriptionCount(): number
}

function appTab(
  id: string,
  kind: AppTabKind,
  title: string,
  isHome = kind === 'home',
): AppTabProjectionFixture['tabs'][number] {
  return { id, kind, title, isHome }
}

function appTabProjection(
  activeTabId: string,
  tabs: AppTabProjectionFixture['tabs'],
  revision: number,
  activeSurfaceStatus: AppTabSurfaceStatus = 'confirmed',
): AppTabProjectionFixture {
  return {
    revision,
    opId: revision,
    activeTabId,
    pendingTabId: null,
    activeSurfaceStatus,
    tabs,
  }
}

interface MountAppOptions {
  initialRoute?: RouteLocationRaw
  waitForReady?: boolean
  initializationGate?: Promise<void>
  categoryList?: ElectronApiMock['categoryList']
  categoryTagFacets?: CategoryTagFacetsFn
  initialTabProjection?: AppTabProjectionFixture
}

interface AppMountFixture {
  w: VueWrapper
  router: Router
  vm: AppVm
  api: ElectronApiMock
  categoryEvents: CategoryEventsControl
  tabStateEvents: TabStateEventsControl
  close(): Promise<void>
}

function makeReadJsonFile(): ReadJsonFileFn {
  return async (filePath: string) => {
    if (typeof filePath !== 'string' || filePath.length === 0) {
      return { success: false, error: 'path.not.allowed' }
    }
    const path = await import('node:path')
    const normalizedPath = filePath.replace(/\\/g, '/')
    const pathSegments = normalizedPath.split('/')
    const approvedFileName = pathSegments[2]
    if (
      path.isAbsolute(filePath)
      || path.win32.isAbsolute(filePath)
      || /^[A-Za-z]:/.test(filePath)
      || pathSegments.length !== 3
      || pathSegments.some((segment) => segment === '' || segment === '.' || segment === '..')
      || pathSegments[0]?.toLowerCase() !== 'configs'
      || pathSegments[1]?.toLowerCase() !== 'pages'
      || typeof approvedFileName !== 'string'
      || !/^[^/\\<>:"|?*\u0000-\u001f]+\.json$/i.test(approvedFileName)
    ) return { success: false, error: 'path.not.allowed' }

    const root = process.cwd()
    const approvedPagesDirectory = path.resolve(root, 'configs', 'pages')
    const exact = path.resolve(approvedPagesDirectory, approvedFileName)
    const relativeToApprovedDirectory = path.relative(approvedPagesDirectory, exact)
    if (
      relativeToApprovedDirectory === '..'
      || relativeToApprovedDirectory.startsWith('..' + path.sep)
      || path.isAbsolute(relativeToApprovedDirectory)
    ) return { success: false, error: 'path.not.allowed' }

    const fs = await import('node:fs')
    if (fs.existsSync(exact)) return { success: true, data: JSON.parse(fs.readFileSync(exact, 'utf8')) }
    if (fs.existsSync(approvedPagesDirectory)) {
      const hit = fs.readdirSync(approvedPagesDirectory).find((f) => f.toLowerCase() === approvedFileName.toLowerCase())
      if (hit) {
        const caseInsensitiveMatch = path.resolve(approvedPagesDirectory, hit)
        return { success: true, data: JSON.parse(fs.readFileSync(caseInsensitiveMatch, 'utf8')) }
      }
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
  tabGetAll: () => Promise<{ success: boolean } & AppTabProjectionFixture>
  onTabStateChanged: (callback: TabStateChangedHandler) => () => void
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
  categoryTagFacets: CategoryTagFacetsFn
  onCategoriesChanged: (callback: CategoriesChangedHandler) => () => void
  selectFolder: () => Promise<{ success: boolean; path?: string }>
  scanImportCandidates: () => Promise<{ success: boolean; candidates: unknown[]; warnings: unknown[] }>
  createStorageBinding: (filePath: string) => Promise<{ success: boolean; data: { binding: { id: string } } }>
  rebindStorage: () => Promise<{ success: boolean }>
  recommendQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; disabled: boolean; warnings: unknown[] } }>
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data: unknown[] }>
  searchQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; nextCursor: null; facets: unknown[]; warnings: unknown[] } }>
  onMediaGroupsChanged: NonNullable<Window['electronAPI']>['onMediaGroupsChanged']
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

let latestCategoryEvents: CategoryEventsControl | null = null
let latestTabStateEvents: TabStateEventsControl | null = null

function installElectronApi(options: Pick<MountAppOptions, 'categoryList' | 'categoryTagFacets' | 'initialTabProjection'> = {}): ElectronApiMock {
  const listeners = new Set<CategoriesChangedHandler>()
  const tabStateListeners = new Set<TabStateChangedHandler>()
  let subscriptions = 0
  let unsubscriptions = 0
  let tabStateSubscriptions = 0
  let tabStateUnsubscriptions = 0
  const initialTabProjection = options.initialTabProjection ?? {
    revision: 0,
    opId: 0,
    activeTabId: 'home-tab',
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed' as const,
    tabs: [{ id: 'home-tab', kind: 'home' as const, title: '主页', isHome: true }],
  }
  const categoryEvents: CategoryEventsControl = {
    emit(payload) {
      for (const listener of [...listeners]) listener(payload)
    },
    listenerCount: () => listeners.size,
    subscriptionCount: () => subscriptions,
    unsubscriptionCount: () => unsubscriptions,
  }
  latestCategoryEvents = categoryEvents
  const tabStateEvents: TabStateEventsControl = {
    emit(projection) {
      for (const listener of [...tabStateListeners]) listener(projection)
    },
    listenerCount: () => tabStateListeners.size,
    subscriptionCount: () => tabStateSubscriptions,
    unsubscriptionCount: () => tabStateUnsubscriptions,
  }
  latestTabStateEvents = tabStateEvents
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
    tabGetAll: vi.fn().mockResolvedValue({ success: true, ...initialTabProjection }),
    onTabStateChanged: vi.fn((callback: TabStateChangedHandler) => {
      tabStateSubscriptions += 1
      tabStateListeners.add(callback)
      let subscribed = true
      return () => {
        if (!subscribed) return
        subscribed = false
        tabStateUnsubscriptions += 1
        tabStateListeners.delete(callback)
      }
    }),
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
    categoryList: options.categoryList ?? vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryTagFacets: options.categoryTagFacets ?? vi.fn(async ({ categoryId }: { categoryId: string }) => ({
      ok: true,
      data: { categoryId, facets: [] },
    })),
    onCategoriesChanged: vi.fn((callback: CategoriesChangedHandler) => {
      subscriptions += 1
      listeners.add(callback)
      let subscribed = true
      return () => {
        if (!subscribed) return
        subscribed = false
        unsubscriptions += 1
        listeners.delete(callback)
      }
    }),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
    rebindStorage: vi.fn().mockResolvedValue({ success: true }),
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    onMediaGroupsChanged: vi.fn().mockReturnValue(() => {}),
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
  'home', 'search', 'favorites', 'category-center', 'dossiers', 'resource-view', 'resource-library', 'recent',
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
  isMainRenderer: boolean
  registryCategories: unknown[] | null
  initCategoryRegistryOverlay(): Promise<void>
  batchImportCoordinator: BatchImportCoordinatorTestApi
  shell: AppShellApi
}

interface OwnedAppCleanupFailure {
  operation: string
  error: unknown
}

interface OwnedAppCleanupAction {
  operation: string
  run: () => void | Promise<void>
  completed: boolean
}

interface OwnedAppFinalizer {
  operation: string
  run: () => void | Promise<void>
}

class OwnedAppCleanupError extends Error {
  readonly failures: readonly OwnedAppCleanupFailure[]

  constructor(operation: string, failures: readonly OwnedAppCleanupFailure[]) {
    const details = failures.map(({ operation: failedOperation, error }) => {
      let reason: string
      try {
        reason = error instanceof Error ? error.message : String(error)
      } catch {
        reason = '[unprintable cleanup error]'
      }
      return `${failedOperation}: ${reason}`
    }).join('; ')
    super(`${operation}: ${failures.length} owned cleanup operation(s) failed${details ? `; ${details}` : ''}`)
    this.name = 'OwnedAppCleanupError'
    this.failures = [...failures]
  }
}

const ownedAppMountCleanups = new Set<() => Promise<void>>()
const ownedAppCleanupFailures: OwnedAppCleanupFailure[] = []

function ownedAppCleanupAction(
  operation: string,
  run: () => void | Promise<void>,
): OwnedAppCleanupAction {
  return { operation, run, completed: false }
}

function appendOwnedAppCleanupFailure(
  failures: OwnedAppCleanupFailure[],
  operation: string,
  error: unknown,
): void {
  if (error instanceof OwnedAppCleanupError) failures.push(...error.failures)
  else failures.push({ operation, error })
}

async function attemptOwnedAppCleanupAction(
  owner: string,
  action: OwnedAppCleanupAction,
  failures: OwnedAppCleanupFailure[],
): Promise<void> {
  if (action.completed) return
  try {
    await action.run()
    action.completed = true
  } catch (error) {
    appendOwnedAppCleanupFailure(failures, `${owner}: ${action.operation}`, error)
  }
}

async function runOwnedAppFinalizers(
  owner: string,
  finalizers: readonly OwnedAppFinalizer[],
): Promise<void> {
  for (const finalizer of finalizers) {
    try {
      await finalizer.run()
    } catch (error) {
      appendOwnedAppCleanupFailure(
        ownedAppCleanupFailures,
        `${owner}: ${finalizer.operation}`,
        error,
      )
    }
  }
}

async function closeOwnedAppMounts(): Promise<void> {
  const unexpectedFailures: OwnedAppCleanupFailure[] = []
  for (const cleanup of [...ownedAppMountCleanups].reverse()) {
    try {
      await cleanup()
    } catch (error) {
      appendOwnedAppCleanupFailure(unexpectedFailures, 'close owned App mount', error)
    }
  }
  latestCategoryEvents = null
  latestTabStateEvents = null

  const failures = [...ownedAppCleanupFailures.splice(0), ...unexpectedFailures]
  if (failures.length > 0) throw new OwnedAppCleanupError('closeOwnedAppMounts', failures)
}

// Transform the cold SFC graph during setup, not the first interaction's 5s budget.
// No App is mounted here; mountApp still resets modules and owns fresh IPC,
// Pinia, router, manager state, and cleanup for every integration test.
beforeAll(async () => {
  const originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const originalCategoryEvents = latestCategoryEvents
  const originalTabStateEvents = latestTabStateEvents
  const originalLanguageStorage = window.localStorage.getItem('app-language')
  const originalDocumentLanguage = document.documentElement.getAttribute('lang')
  try {
    installElectronApi({})
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    await PageConfigLoader.getInstance().ready()
    await import('../App.vue')
    await import('../components/resource-library/ResourceLibraryRoute.vue')
  } finally {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    latestCategoryEvents = originalCategoryEvents
    latestTabStateEvents = originalTabStateEvents
    if (originalLanguageStorage === null) window.localStorage.removeItem('app-language')
    else window.localStorage.setItem('app-language', originalLanguageStorage)
    if (originalDocumentLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', originalDocumentLanguage)
    vi.resetModules()
  }
})

async function mountApp(lastView = 'home', options: MountAppOptions = {}): Promise<AppMountFixture> {
  const host = document.createElement('div')
  const originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const originalLanguageStorage = window.localStorage.getItem('app-language')
  const originalDocumentLanguage = document.documentElement.getAttribute('lang')
  const appSpyRestorers: OwnedAppCleanupAction[] = []
  let restoreLanguage: (() => void) | null = null
  let restoreSaveManagerState: (() => void) | null = null
  let restoreAppearanceManagerState: (() => void) | null = null
  let restoreCoordinatorState: (() => void) | null = null
  let capturedApp: App | null = null
  let w: VueWrapper | null = null
  let closed = false

  function ownAppSpy<T extends { mockRestore(): void }>(spy: T): T {
    appSpyRestorers.push(ownedAppCleanupAction(
      `restore App spy ${appSpyRestorers.length + 1}`,
      () => spy.mockRestore(),
    ))
    return spy
  }

  host.dataset.codexOwnedAppHost = 'true'
  document.body.append(host)
  const unmountAction = ownedAppCleanupAction('unmount App', () => {
    if (w) w.unmount()
    else capturedApp?.unmount()
  })
  const flushPromisesAction = ownedAppCleanupAction('flush pending Vue promises', async () => {
    await flushPromises()
  })
  const saveManagerResetAction = ownedAppCleanupAction(
    'reset SaveManager state',
    () => restoreSaveManagerState?.(),
  )
  const appearanceManagerResetAction = ownedAppCleanupAction(
    'reset appearance manager state',
    () => restoreAppearanceManagerState?.(),
  )
  const coordinatorResetAction = ownedAppCleanupAction(
    'reset batch import coordinator state',
    () => restoreCoordinatorState?.(),
  )
  const languageRestoreAction = ownedAppCleanupAction(
    'restore locale',
    () => restoreLanguage?.(),
  )
  const localStorageRestoreAction = ownedAppCleanupAction('restore app-language storage', () => {
    if (originalLanguageStorage === null) window.localStorage.removeItem('app-language')
    else window.localStorage.setItem('app-language', originalLanguageStorage)
  })
  const documentLanguageRestoreAction = ownedAppCleanupAction('restore document language', () => {
    if (originalDocumentLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', originalDocumentLanguage)
  })
  const electronApiRestoreAction = ownedAppCleanupAction('restore electronAPI descriptor', () => {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  })
  const hostRemovalAction = ownedAppCleanupAction('remove owned App host', () => host.remove())
  const allMountActions = (): OwnedAppCleanupAction[] => [
    unmountAction,
    flushPromisesAction,
    ...appSpyRestorers,
    saveManagerResetAction,
    appearanceManagerResetAction,
    coordinatorResetAction,
    languageRestoreAction,
    localStorageRestoreAction,
    documentLanguageRestoreAction,
    electronApiRestoreAction,
    hostRemovalAction,
  ]
  const cleanup = async (): Promise<void> => {
    if (closed) return
    const failures: OwnedAppCleanupFailure[] = []
    await attemptOwnedAppCleanupAction('mountApp', unmountAction, failures)
    await attemptOwnedAppCleanupAction('mountApp', flushPromisesAction, failures)
    for (const restoreAction of [...appSpyRestorers].reverse()) {
      await attemptOwnedAppCleanupAction('mountApp', restoreAction, failures)
    }
    for (const action of [
      saveManagerResetAction,
      appearanceManagerResetAction,
      coordinatorResetAction,
      languageRestoreAction,
      localStorageRestoreAction,
      documentLanguageRestoreAction,
      electronApiRestoreAction,
      hostRemovalAction,
    ]) {
      await attemptOwnedAppCleanupAction('mountApp', action, failures)
    }
    try {
      if (!ownedAppMountCleanups.delete(cleanup)) {
        appendOwnedAppCleanupFailure(
          failures,
          'mountApp: deregister cleanup',
          new Error('Owned cleanup was not registered during deregistration'),
        )
      }
    } catch (error) {
      appendOwnedAppCleanupFailure(failures, 'mountApp: deregister cleanup', error)
    }

    if (failures.length > 0) {
      ownedAppCleanupFailures.push(...failures)
      closed = false
      try {
        ownedAppMountCleanups.add(cleanup)
      } catch (error) {
        appendOwnedAppCleanupFailure(ownedAppCleanupFailures, 'mountApp: retain failed cleanup', error)
      }
      return
    }

    closed = allMountActions().every((action) => action.completed)
    if (!closed) {
      appendOwnedAppCleanupFailure(
        ownedAppCleanupFailures,
        'mountApp: cleanup completion state',
        new Error('One or more owned cleanup actions remain incomplete'),
      )
      try {
        ownedAppMountCleanups.add(cleanup)
      } catch (error) {
        appendOwnedAppCleanupFailure(ownedAppCleanupFailures, 'mountApp: retain incomplete cleanup', error)
      }
    }
  }
  ownedAppMountCleanups.add(cleanup)

  try {
    const api = installElectronApi(options)
    vi.resetModules()
    const { default: App } = await import('../App.vue')
    const i18n = (await import('../locales')).default
    const { setLanguage } = await import('../locales')
    const originalLocale = i18n.global.locale.value
    restoreLanguage = () => setLanguage(originalLocale)
    const saveManager = (await import('../utils/SaveManager')).default
    const appearanceManager = (await import('../composables/useAppearance')).default
    const co = await import('../composables/useBatchImportCoordinator')
    restoreSaveManagerState = () => saveManager.__resetSettingsSaveStateForTest()
    restoreAppearanceManagerState = () => appearanceManager.__resetForTest()
    restoreCoordinatorState = () => co.__resetCoordinatorForTest()
    restoreCoordinatorState()
    setLanguage('zh-CN')
    ownAppSpy(vi.spyOn(saveManager, 'loadSettings'))
      .mockResolvedValue({ theme: 'auto', backgroundImagePath: '', lastView })
    ownAppSpy(vi.spyOn(saveManager, 'saveSettings')).mockResolvedValue(true)
    ownAppSpy(vi.spyOn(saveManager, 'loadUserProfile'))
      .mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
    ownAppSpy(vi.spyOn(saveManager, 'setDataDirectory')).mockReturnValue(true)
    ownAppSpy(vi.spyOn(saveManager, 'initialize')).mockImplementation(async () => {
      if (options.initializationGate) await options.initializationGate
      return true
    })
    saveManager.__resetSettingsSaveStateForTest()
    appearanceManager.__resetForTest()
    const { default: ResourceLibraryRoute } = await import('../components/resource-library/ResourceLibraryRoute.vue')
    const routes: RouteRecordRaw[] = APP_NAV_NAMES.map((name) => ({
      path: name === 'home' ? '/' : name === 'category-detail' ? '/category/:categoryId' : '/' + name,
      name,
      component: name === 'resource-library' ? ResourceLibraryRoute : { template: '<div class="stub-page" />' },
      props: true,
    }))
    routes.push({
      path: '/folder/:folderId',
      name: 'folder-window',
      component: { template: '<div class="stub-page" />' },
      props: true,
      meta: { isFolderWindow: true },
    })
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push(options.initialRoute ?? { name: 'home' })
    await router.isReady()
    const { createPinia } = await import('pinia')
    const pinia = createPinia()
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
    const captureAppPlugin: Plugin = { install(app) { capturedApp = app } }
    const mounted = mount(App, {
      global: { plugins: [pinia, router, i18n, captureAppPlugin], stubs: STUBS },
      attachTo: host,
    })
    w = mounted
    await flushPromises()
    const vm = mounted.vm as ComponentPublicInstance & AppVm
    if (options.waitForReady !== false) {
      await vi.waitFor(() => {
        expect(vm.pages.length).toBeGreaterThanOrEqual(10)
        expect(vm.isLoading).toBe(false)
      }, { timeout: 5000, interval: 20 })
    } else {
      await nextTick()
    }
    const categoryEvents = latestCategoryEvents
    const tabStateEvents = latestTabStateEvents
    if (!categoryEvents || !tabStateEvents) throw new Error('App event fixtures were not initialized')
    return { w: mounted, router, vm, api, categoryEvents, tabStateEvents, close: cleanup }
  } catch (error) {
    try {
      await cleanup()
    } catch (cleanupError) {
      appendOwnedAppCleanupFailure(ownedAppCleanupFailures, 'mountApp: cleanup after mount failure', cleanupError)
    }
    throw error
  }
}

interface CategoryRowFixture {
  id: string
  kind: 'system' | 'custom'
  displayName: string
  icon: string
  isHidden: boolean
  sortOrder: number
  parentId: string | null
}

function categoryRow(
  id: string,
  kind: CategoryRowFixture['kind'],
  displayName: string,
  options: Partial<Pick<CategoryRowFixture, 'isHidden' | 'sortOrder' | 'parentId'>> = {},
): CategoryRowFixture {
  return {
    id,
    kind,
    displayName,
    icon: kind === 'system' ? 'gamepad' : 'folder',
    isHidden: options.isHidden ?? false,
    sortOrder: options.sortOrder ?? 10,
    parentId: options.parentId ?? null,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function categoryTagSuccess(categoryId: string, facets: CategoryTagFacet[] = []): CategoryTagFacetsResult {
  return { categoryId, facets }
}

function workspaceStartCategoryButton(w: VueWrapper, label: string) {
  const button = w.findAll('button.workspace-start-page__category')
    .find((candidate) => candidate.find('.workspace-start-page__category-label').text().trim() === label)
  if (!button) throw new Error('WorkspaceStartPage category button not found: ' + label)
  return button
}

function workspaceStartTagButton(w: VueWrapper, label: string) {
  const button = w.findAll('button.workspace-start-page__tag').find((candidate) => {
    const tagLabel = candidate.find('.workspace-start-page__tag-label')
    return tagLabel.exists() && tagLabel.text().trim() === label
  })
  if (!button) throw new Error('WorkspaceStartPage Tag button not found: ' + label)
  return button
}

function navEl(w: VueWrapper): HTMLElement {
  return w.find('#app-primary-navigation').element as HTMLElement
}

describe('真实 App.vue 集成：组件化后的导航子树（要求 1/3/4/15/16/17）', () => {
  afterEach(async () => { await closeOwnedAppMounts() })

  it('App.vue 通过 DesktopFrame + AppSidebar 渲染左导航', async () => {
    const { w } = await mountApp()
    expect(w.find('#app-primary-navigation').exists()).toBe(true)
    expect(w.find('nav.grm-desktop-navigation').exists()).toBe(true)
    expect(w.find('.grm-desktop-navigation__primary-rail').attributes('aria-label')).toBe('全局导航')
    expect(w.find('ul.grm-desktop-navigation__primary-fixed').exists()).toBe(true)
    expect(w.find('aside.grm-desktop-navigation__category-column').exists()).toBe(true)
    expect(w.find('.grm-desktop-user-summary').exists()).toBe(true)
    const brand = w.get('svg.grm-desktop-brand__logo--compact')
    expect(brand.attributes('viewBox')).toBe('0 0 24 24')
    expect(brand.attributes('width')).toBe('24')
    expect(brand.attributes('height')).toBe('24')
    expect(brand.attributes('aria-hidden')).toBe('true')
    expect(w.get('.grm-desktop-brand__mark-button').attributes('aria-label')).toBeTruthy()
    const leading = w.find('.grm-desktop-tabs__leading')
    expect(leading.find('.grm-desktop-navigation-toggle').attributes('aria-controls')).toBe('app-primary-navigation')
    const batch = w.findAll('button[data-nav-action="batch-import"]').find((button) => button.isVisible())
    expect(batch).toBeTruthy()
  })

  it('普通导航项点击 → 真实路由跳转', async () => {
    const { w, router } = await mountApp()
    const search = w.find('button[data-view-id="search"]')
    expect(search.attributes('aria-label')).toBe('搜索')
    await search.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('search'), { timeout: 3000, interval: 20 })
  })

  it('批量导入项点击打开同一个既有协调器（phase selecting-target）', async () => {
    const { w, vm, close } = await mountApp()
    const batch = w.find('button[data-nav-action="batch-import"]')
    expect(batch.attributes('aria-label')).toBe('批量导入')
    expect(vm.batchImportCoordinator.state.phase).not.toBe('selecting-target')
    await batch.trigger('click')
    await flushPromises()
    expect(vm.batchImportCoordinator.state.phase).toBe('selecting-target')
    const overlay = w.find('.batch-import-overlay')
    expect(overlay.exists()).toBe(true)
    await close()
  })

  it('左栏折叠与恢复（sidebarVisible / Frame grid mode / aria-expanded）', async () => {
    const { w, vm } = await mountApp()
    const toggle = w.find('.grm-desktop-navigation-toggle')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(true)
    expect(w.findAll('#app-primary-navigation')).toHaveLength(1)
    expect(w.findAll('aside.grm-desktop-frame__navigation')).toHaveLength(1)
    expect(navEl(w).style.display).not.toBe('none')
    expect(w.find('.grm-desktop-frame').classes()).toContain('grm-desktop-frame--navigation-docked')
    await toggle.trigger('click')
    await nextTick()
    expect(vm.shell.state.sidebarVisible).toBe(false)
    expect(w.findAll('#app-primary-navigation')).toHaveLength(0)
    expect(w.findAll('nav.grm-desktop-navigation')).toHaveLength(0)
    expect(w.findAll('aside.grm-desktop-frame__navigation')).toHaveLength(0)
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(true)
    expect(w.findAll('.grm-desktop-tabs__leading .grm-desktop-navigation-toggle')).toHaveLength(1)
    const collapsedToggle = w.find('.grm-desktop-tabs__leading .grm-desktop-navigation-toggle')
    expect(collapsedToggle.exists()).toBe(true)
    expect(collapsedToggle.attributes('aria-expanded')).toBe('false')
    expect(w.find('.grm-desktop-frame').classes()).not.toContain('grm-desktop-frame--navigation-docked')
    await collapsedToggle.trigger('click')
    await nextTick()
    expect(vm.shell.state.sidebarVisible).toBe(true)
    expect(w.findAll('#app-primary-navigation')).toHaveLength(1)
    expect(w.findAll('nav.grm-desktop-navigation')).toHaveLength(1)
    expect(w.findAll('aside.grm-desktop-frame__navigation')).toHaveLength(1)
    expect(navEl(w).style.display).not.toBe('none')
    expect(w.find('.grm-desktop-tabs__leading').exists()).toBe(true)
    expect(w.findAll('.grm-desktop-tabs__leading .grm-desktop-navigation-toggle')).toHaveLength(1)
    expect(w.find('.grm-desktop-tabs__leading .grm-desktop-navigation-toggle').attributes('aria-expanded')).toBe('true')
    expect(w.find('.grm-desktop-frame').classes()).toContain('grm-desktop-frame--navigation-docked')
  })

  it('分类边缘收起按钮保持独立状态，关闭后焦点回到可展开的图标栏按钮', async () => {
    const { w, vm } = await mountApp()
    const collapse = w.get('.grm-desktop-navigation__collapse-button')
    expect(collapse.attributes('title')).toBe('收起资源分类')
    expect(collapse.attributes('aria-controls')).toBe('app-resource-category-panel')
    expect(collapse.get('svg').attributes('data-icon-key')).toBe('chevron-left')
    expect(collapse.get('svg').attributes('width')).toBe('20')
    await collapse.trigger('click')
    await nextTick()
    const expand = w.get('.grm-desktop-navigation__resource-toggle')
    expect(expand.attributes('aria-expanded')).toBe('false')
    expect(expand.attributes('title')).toBe('展开资源分类')
    expect(document.activeElement).toBe(expand.element)
    expect(vm.shell.state.sidebarVisible).toBe(true)
    expect(w.find('#app-resource-category-panel').exists()).toBe(false)
    await expand.trigger('click')
    await nextTick()
    expect(w.find('#app-resource-category-panel').exists()).toBe(true)
    expect(expand.attributes('aria-expanded')).toBe('true')
    expect(vm.shell.state.sidebarVisible).toBe(true)
  })

  it('宽度拖拽与窄栏阈值（100～200 边界）', async () => {
    const { w, vm } = await mountApp()
    const resizer = w.find('.grm-desktop-navigation-resizer')
    await resizer.trigger('mousedown', { clientX: 400 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 350 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(230)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150 }))
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navEl(w).style.width).toBe('184px')
    expect(navEl(w).style.minWidth).toBe('184px')
    expect(navEl(w).classList.contains('grm-desktop-navigation--narrow')).toBe(true)
    const categoryToggle = w.find('button.grm-desktop-navigation__resource-toggle')
    await categoryToggle.trigger('click')
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navEl(w).style.width).toBe('56px')
    expect(categoryToggle.attributes('aria-expanded')).toBe('false')
    await categoryToggle.trigger('click')
    await nextTick()
    expect(vm.shell.state.sidebarWidth).toBe(100)
    expect(navEl(w).style.width).toBe('184px')
    expect(categoryToggle.attributes('aria-expanded')).toBe('true')
    document.dispatchEvent(new MouseEvent('mouseup'))
    await nextTick()
    expect(vm.shell.state.isSidebarResizing).toBe(false)
  })

  it('卸载后不遗留拖拽 document mousemove/mouseup 监听', async () => {
    const { w, close } = await mountApp()
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    try {
      const resizer = w.find('.grm-desktop-navigation-resizer')
      await resizer.trigger('mousedown', { clientX: 400 })
      expect(addSpy.mock.calls.some(([type]) => type === 'mousemove')).toBe(true)
      expect(addSpy.mock.calls.some(([type]) => type === 'mouseup')).toBe(true)
      await close()
      await nextTick()
      const moveRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mousemove')
      const upRemoves = removeSpy.mock.calls.filter((call) => call[0] === 'mouseup')
      expect(moveRemoves.length).toBeGreaterThanOrEqual(1)
      expect(upRemoves.length).toBeGreaterThanOrEqual(1)
      expect(document.body.style.cursor).toBe('')
      expect(document.body.style.userSelect).toBe('')
    } finally {
      await runOwnedAppFinalizers('document drag spy cleanup', [
        { operation: 'restore removeEventListener spy', run: () => removeSpy.mockRestore() },
        { operation: 'restore addEventListener spy', run: () => addSpy.mockRestore() },
      ])
    }
  })
})

describe('真实 App.vue 集成：显示边界（要求 18）', () => {
  afterEach(async () => { await closeOwnedAppMounts() })

  it('App.vue 以 folder window 与 loading/非 home 边界控制 AppSidebar 可见', async () => {
    const src = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    expect(src).toMatch(/<template #navigation v-if="!isFolderWindow && !isLoading && activeTabIsHome">[\s\S]*?<AppSidebar/)
    expect(src).toContain(':visible="shell.state.sidebarVisible"')
    expect(src).toContain(':narrow="sidebarRenderWidth < 200"')
    expect(src).not.toContain('useSidebarCategoryTags')
    expect(src).not.toContain('sidebarCategoryTagsOwner')
    expect(src).not.toContain('categoryTagContext')
    expect(src).toContain('this.workspaceStartPageOwner?.handleBroadcast(payload)')
    const sidebarSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppSidebar.vue'), 'utf8')
    const menuSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppNavMenu.vue'), 'utf8')
    expect(sidebarSource).not.toContain('category-tag-context')
    expect(sidebarSource).not.toContain('category-tag-navigate')
    expect(sidebarSource).not.toContain('retry-category-tags')
    expect(menuSource).not.toContain('category-tag-context')
    expect(menuSource).not.toContain('category-tag-navigate')
    expect(menuSource).not.toContain('retry-category-tags')
  })

  it('home / unknown / non-home 标签快照经公开变化事件控制左导航与 leading', async () => {
    const { w, tabStateEvents } = await mountApp()
    const home = appTab('home-tab', 'home', '主页', true)
    tabStateEvents.emit(appTabProjection('home-tab', [home], 1, 'unknown'))
    await nextTick()
    expect(w.find('#app-primary-navigation').exists()).toBe(false)
    expect(w.find('.grm-desktop-navigation-toggle').exists()).toBe(false)

    tabStateEvents.emit(appTabProjection('home-tab', [home], 2))
    await nextTick()
    expect(w.find('#app-primary-navigation').exists()).toBe(true)
    expect(w.find('.grm-desktop-tabs__leading .grm-desktop-navigation-toggle').exists()).toBe(true)

    const browserTab = appTab('browser-tab', 'browser-view', '浏览器')
    tabStateEvents.emit(appTabProjection('browser-tab', [home, browserTab], 3))
    await nextTick()
    expect(w.find('#app-primary-navigation').exists()).toBe(false)
    expect(w.find('.grm-desktop-navigation-toggle').exists()).toBe(false)
  })
})

// Keep the existing full test identity while giving its cold resource graph
// fixture setup a separate lifecycle from the route behavior's five-second budget.
describe('Round 23D 阶段四步骤一：资源库 App 一级导航', () => {
  let fixture: AppMountFixture | undefined

  beforeEach(async () => {
    fixture = await mountApp()
    // mountApp has already reset modules and installed the controlled API/spies.
    // Import the real dynamic route component, without replacing its lazy loader.
    await import('../components/ResourceView.vue')
  })

  afterEach(async () => {
    try { await closeOwnedAppMounts() }
    finally { fixture = undefined }
  })

  it('十类资源路由仍可达，且资源视图与资源库保持不同路由', async () => {
    if (!fixture) throw new Error('Resource navigation fixture was not prepared')
    const { router, close } = fixture
    try {
      const resourceTypeRoutes = [
        'games', 'images', 'anime-series', 'audio', 'novels',
        'other', 'single-image', 'software', 'videos', 'websites'
      ]
      for (const routeName of resourceTypeRoutes) {
        await router.push({ name: routeName })
        expect(router.currentRoute.value.name).toBe(routeName)
      }
      expect(router.resolve({ name: 'resource-view' }).path).toBe('/resource-view')
      expect(router.resolve({ name: 'resource-library' }).path).toBe('/resource-library')
    } finally {
      await close()
    }
  })
})

describe('Round 23D 阶段四步骤一：资源库 App 一级导航', () => {
  afterEach(async () => { await closeOwnedAppMounts() })

  it('资源库导航只出现一次，单击一次到 /resource-library，并精确高亮', async () => {
    const { w, router, close } = await mountApp()
    try {
      const resourceItems = w.findAll('button[data-view-id="resource-library"]')
      expect(resourceItems).toHaveLength(1)
      const resourceItem = resourceItems[0]
      if (!resourceItem) throw new Error('资源库一级导航项不存在')

      await resourceItem.trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('resource-library'), { timeout: 3000, interval: 20 })
      expect(resourceItem.attributes('aria-current')).toBe('page')
      expect(resourceItem.classes()).toContain('grm-desktop-navigation__category-item--active')

      expect(w.findAll('button[data-view-id="resource-library"]')).toHaveLength(1)
      expect(w.findAll('.grm-desktop-frame__page-header')).toHaveLength(0)

      const aggregateHeaders = w.findAll('.resource-library-aggregate-scope__header')
      expect(aggregateHeaders).toHaveLength(1)
      const aggregateHeader = aggregateHeaders[0]
      if (!aggregateHeader) throw new Error('资源库聚合标题栏不存在')
      const resourceTitles = aggregateHeader.findAll('h1.resource-library-scope__title')
      expect(resourceTitles).toHaveLength(1)
      expect(resourceTitles[0]?.text().trim()).toBe('资源库')
    } finally {
      await close()
    }
  })

  it('资源视图与文件夹窗口的既有宿主接线保持不变', () => {
    const routerSource = readFileSync(resolve(process.cwd(), 'src/router/index.ts'), 'utf8')
    const resourceViewSource = readFileSync(resolve(process.cwd(), 'src/components/ResourceView.vue'), 'utf8')
    const folderWindowSource = readFileSync(resolve(process.cwd(), 'src/pages/FolderWindowPage.vue'), 'utf8')
    expect(routerSource).toContain("name: 'resource-view'")
    expect(routerSource).toContain("component: () => import('../pages/ResourceView.vue')")
    expect(routerSource).toContain("name: 'folder-window'")
    expect(routerSource).toContain("component: () => import('../pages/FolderWindowPage.vue')")
    expect(resourceViewSource).toContain('MyhubResourceView')
    expect(folderWindowSource).toContain('MyhubResourceView')
  })
})

describe('真实 App.vue 集成：开始页本类 Tag 接线与生命周期', () => {
  const rootCategoryId = 'custom-1759000000000-abcdef01'
  const childCategoryId = 'custom-1759000000001-abcdef02'
  const hiddenCategoryId = 'custom-1759000000002-abcdef03'

  async function resolveAndDrainDeferred<T>(
    pending: { promise: Promise<T>; resolve: (value: T) => void },
    value: T,
  ): Promise<void> {
    pending.resolve(value)
    await pending.promise
    await Promise.resolve()
    await Promise.resolve()
    await nextTick()
  }

  function startPageProjection(tabId = 'start-a', revision = 1): AppTabProjectionFixture {
    return appTabProjection(tabId, [appTab(tabId, 'start-page', '开始页')], revision)
  }

  function workspaceStartCategoryButton(wrapper: VueWrapper, label: string) {
    const button = wrapper.findAll('.workspace-start-page__category')
      .find((candidate) => candidate.find('.workspace-start-page__category-label').text() === label)
    if (!button) throw new Error('workspace start category button not found: ' + label)
    return button
  }

  function workspaceStartTagButton(wrapper: VueWrapper, label: string) {
    const button = wrapper.findAll('.workspace-start-page__tag').find((candidate) => {
      const tagLabel = candidate.find('.workspace-start-page__tag-label')
      return tagLabel.exists() && tagLabel.text().trim() === label
    })
    if (!button) throw new Error('workspace start Tag button not found: ' + label)
    return button
  }

  afterEach(async () => {
    const failures: OwnedAppCleanupFailure[] = []
    try {
      await closeOwnedAppMounts()
    } catch (error) {
      appendOwnedAppCleanupFailure(failures, 'Part C afterEach: close owned App mounts', error)
    }
    try {
      vi.useRealTimers()
    } catch (error) {
      appendOwnedAppCleanupFailure(failures, 'Part C afterEach: restore real timers', error)
    }
    if (failures.length > 0) throw new OwnedAppCleanupError('Part C afterEach', failures)
  })

  it('只把当前可见系统类或可见根自定义类投影到开始页选项，导航静止时不加载 Tag', async () => {
    const categoryTagRequests: string[] = []
    const categories = [
      categoryRow('games', 'system', '游戏', { sortOrder: 1 }),
      categoryRow('images', 'system', '图片', { isHidden: true, sortOrder: 2 }),
      categoryRow(rootCategoryId, 'custom', '我的根分类', { sortOrder: 3 }),
      categoryRow(childCategoryId, 'custom', '我的子分类', { parentId: rootCategoryId, sortOrder: 4 }),
      categoryRow(hiddenCategoryId, 'custom', '隐藏分类', { isHidden: true, sortOrder: 5 }),
    ]
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return {
        ok: true,
        data: categoryTagSuccess(categoryId, [{
          tagCanonical: `tag-${categoryId}`,
          tagDisplay: `本类标签-${categoryId}`,
          count: 2,
        }]),
      }
    }
    const app = await mountApp('home', {
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories } }),
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })
    const { w } = app

    try {
      await vi.waitFor(() => {
        const labels = w.findAll('.workspace-start-page__category-label').map((label) => label.text())
        expect(labels).toContain('游戏')
        expect(labels).toContain('我的根分类')
      }, { timeout: 3000 })
      const categoryLabels = w.findAll('.workspace-start-page__category-label').map((label) => label.text())
      expect(categoryLabels).toContain('游戏')
      expect(categoryLabels).toContain('我的根分类')
      expect(categoryLabels).not.toContain('隐藏分类')
      expect(categoryLabels).not.toContain('我的子分类')
      expect(categoryTagRequests).toEqual([])

      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      await workspaceStartCategoryButton(w, '我的根分类').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games', rootCategoryId]), { timeout: 3000 })
      await nextTick()
      expect(categoryTagRequests).not.toContain(childCategoryId)
      expect(categoryTagRequests).not.toContain(hiddenCategoryId)
      expect(w.findAll('.grm-sidebar-category-tags')).toHaveLength(0)
    } finally {
      await runOwnedAppFinalizers('visible category projection fixture cleanup', [
        { operation: 'close App fixture', run: app.close },
      ])
    }
  })

  it('search 保留解析后的单类 ID，URL 不触发中央 Tag 请求', async () => {
    const categoryTagRequests: string[] = []
    const categories = [
      categoryRow('games', 'system', '游戏'),
      categoryRow('images', 'system', '图片', { isHidden: true }),
      categoryRow(rootCategoryId, 'custom', '我的根分类'),
    ]
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return { ok: true, data: categoryTagSuccess(categoryId) }
    }
    const { router, close } = await mountApp('home', {
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories } }),
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      await router.push({ name: 'search', query: { categoryIds: 'games' } })
      expect(parseSearchQuery(router.currentRoute.value.query).conditions.categoryIds).toEqual(['games'])
      await router.push({ name: 'search', query: { categoryIds: ['games', 'images'] } })
      await router.push({ name: 'search', query: { categoryIds: ['games', 'invalid-id'] } })
      await router.push({ name: 'search', query: {} })
      await router.push({ name: 'search', query: { categoryIds: 'images' } })
      await nextTick()

      await router.push({ name: 'search', query: { categoryIds: rootCategoryId } })
      const parsed = parseSearchQuery(router.currentRoute.value.query)
      expect(parsed.invalidKeys).not.toContain('categoryIds')
      expect(parsed.conditions.categoryIds).toEqual([rootCategoryId])
      expect(categoryTagRequests).toEqual([])
    } finally {
      await runOwnedAppFinalizers('search query fixture cleanup', [
        { operation: 'close App fixture', run: close },
      ])
    }
  })

  it('开始页选类后加载 Tag，选中 Tag 并进入类别时保留类别与 Tag 搜索条件', async () => {
    const pending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return pending.promise
    }
    const { w, router, close } = await mountApp('home', {
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      await nextTick()
      expect(w.text()).toContain('正在加载本类标签…')

      pending.resolve({
        ok: true,
        data: categoryTagSuccess('games', [{ tagCanonical: 'role-playing', tagDisplay: '角色扮演', count: 24 }]),
      })
      await flushPromises()
      const tagButton = workspaceStartTagButton(w, '角色扮演')
      expect(tagButton.find('.workspace-start-page__tag-count').text()).toBe('24')
      expect(tagButton.attributes('aria-pressed')).toBe('false')

      await tagButton.trigger('click')
      await nextTick()
      expect(tagButton.attributes('aria-pressed')).toBe('true')
      await w.get('.workspace-start-page__enter').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('search')
      const parsed = parseSearchQuery(router.currentRoute.value.query)
      expect(parsed.conditions.categoryIds).toEqual(['games'])
      expect(parsed.conditions.tags).toEqual(['角色扮演'])
    } finally {
      await runOwnedAppFinalizers('selected Tag deferred fixture cleanup', [
        { operation: 'close App fixture', run: close },
        {
          operation: 'resolve and drain category Tag request',
          run: () => resolveAndDrainDeferred(pending, { ok: true, data: categoryTagSuccess('games') }),
        },
      ])
    }
  })

  it('开始页空态、错误态和当前错误重试彼此区分，加载中不接受第二次重试', async () => {
    const retryPending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const categoryList = vi.fn().mockResolvedValue({
      ok: true,
      data: { categories: [
        categoryRow('games', 'system', '游戏', { sortOrder: 1 }),
        categoryRow('images', 'system', '图片', { sortOrder: 2 }),
      ] },
    })
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      if (categoryId === 'games') return Promise.resolve({ ok: true, data: categoryTagSuccess(categoryId) })
      const imageRequests = categoryTagRequests.filter((id) => id === 'images').length
      if (imageRequests === 1) return Promise.resolve({ ok: false, code: 'DATABASE_ERROR' })
      return retryPending.promise
    }
    const { w, close } = await mountApp('home', {
      categoryList,
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      await flushPromises()
      expect(w.get('.workspace-start-page__tag-state').text()).toContain('此分类暂无标签')

      await workspaceStartCategoryButton(w, '图片').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games', 'images']), { timeout: 3000 })
      await flushPromises()
      expect(w.get('.workspace-start-page__tag-state').text()).toContain('标签加载失败')
      expect(categoryTagRequests).toEqual(['games', 'images'])

      const retryButton = w.get('.workspace-start-page__retry')
      expect(retryButton.attributes('disabled')).toBeUndefined()
      // 同步派发两次真实 click，在 Vue 更新移除 retry 按钮之前验证 owner loading guard。
      const firstRetryClick = retryButton.trigger('click')
      const secondRetryClick = retryButton.trigger('click')
      await Promise.all([firstRetryClick, secondRetryClick])
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games', 'images', 'images']), { timeout: 3000 })
      expect(w.get('.workspace-start-page__tag-state').text()).toContain('正在加载本类标签…')
      expect(w.find('.workspace-start-page__retry').exists()).toBe(false)
      expect(categoryTagRequests).toEqual(['games', 'images', 'images'])

      retryPending.resolve({
        ok: true,
        data: categoryTagSuccess('images', [{ tagCanonical: 'strategy', tagDisplay: '策略', count: 8 }]),
      })
      await flushPromises()
      expect(w.text()).toContain('策略')
    } finally {
      await runOwnedAppFinalizers('Tag retry deferred fixture cleanup', [
        { operation: 'close App fixture', run: close },
        {
          operation: 'resolve and drain retry request',
          run: () => resolveAndDrainDeferred(retryPending, { ok: true, data: categoryTagSuccess('images') }),
        },
      ])
    }
  })

  it('旧 start-page 的迟到 Tag 结果不能覆盖当前 start-page 类别 B', async () => {
    const gamesPending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const imagesPending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const categoryList = vi.fn().mockResolvedValue({
      ok: true,
      data: { categories: [
        categoryRow('games', 'system', '游戏', { sortOrder: 1 }),
        categoryRow('images', 'system', '图片', { sortOrder: 2 }),
      ] },
    })
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return categoryId === 'games' ? gamesPending.promise : imagesPending.promise
    }
    const { w, router, tabStateEvents, close } = await mountApp('home', {
      categoryList,
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      tabStateEvents.emit(appTabProjection(
        'start-b',
        [appTab('start-a', 'start-page', '工作区甲'), appTab('start-b', 'start-page', '工作区乙')],
        2,
      ))
      await nextTick()
      await workspaceStartCategoryButton(w, '图片').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games', 'images']), { timeout: 3000 })
      expect(categoryTagRequests).toEqual(['games', 'images'])

      gamesPending.resolve({
        ok: true,
        data: categoryTagSuccess('games', [{ tagCanonical: 'rpg', tagDisplay: '旧游戏标签', count: 1 }]),
      })
      await flushPromises()
      expect(w.text()).not.toContain('旧游戏标签')
      expect(w.get('.workspace-start-page__category[aria-pressed="true"] .workspace-start-page__category-label').text())
        .toBe('图片')

      imagesPending.resolve({
        ok: true,
        data: categoryTagSuccess('images', [{ tagCanonical: 'strategy', tagDisplay: '当前图片标签', count: 3 }]),
      })
      await flushPromises()
      expect(w.text()).toContain('当前图片标签')
      await workspaceStartTagButton(w, '当前图片标签').trigger('click')
      await w.get('.workspace-start-page__enter').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('search')
      const parsed = parseSearchQuery(router.currentRoute.value.query)
      expect(parsed.conditions.categoryIds).toEqual(['images'])
      expect(parsed.conditions.tags).toEqual(['当前图片标签'])
      expect(categoryTagRequests).toEqual(['games', 'images'])
    } finally {
      await runOwnedAppFinalizers('late Tag result deferred fixture cleanup', [
        { operation: 'close App fixture', run: close },
        {
          operation: 'resolve and drain games request',
          run: () => resolveAndDrainDeferred(gamesPending, {
            ok: true,
            data: categoryTagSuccess('games'),
          }),
        },
        {
          operation: 'resolve and drain images request',
          run: () => resolveAndDrainDeferred(imagesPending, {
            ok: true,
            data: categoryTagSuccess('images'),
          }),
        },
      ])
    }
  })

  it('开始页 Tag 使用不依赖侧栏的内容区，保留用户收起与窄栏状态', async () => {
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return { ok: true, data: categoryTagSuccess(categoryId) }
    }
    const { w, vm, close } = await mountApp('home', {
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      vm.shell.state.sidebarVisible = false
      vm.shell.state.sidebarWidth = 100
      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      await nextTick()
      expect(vm.shell.state.sidebarVisible).toBe(false)
      expect(vm.shell.state.sidebarWidth).toBe(100)
      expect(w.find('.workspace-start-page__tag-panel').exists()).toBe(true)
      expect(w.findAll('.grm-sidebar-category-tags')).toHaveLength(0)
    } finally {
      await runOwnedAppFinalizers('sidebar-independent Tag fixture cleanup', [
        { operation: 'close App fixture', run: close },
      ])
    }
  })

  it('唯一 categories-changed 监听转发当前/全局/异类 members，删除后不复活旧分类 Tag', async () => {
    let categories: CategoryRowFixture[] = [categoryRow(rootCategoryId, 'custom', '待删除根类')]
    const categoryList = vi.fn(async () => ({ ok: true, data: { categories } }))
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return {
        ok: true,
        data: categoryTagSuccess(categoryId, [{ tagCanonical: 'mine', tagDisplay: '当前标签', count: 1 }]),
      }
    }
    const { w, vm, categoryEvents, api, close } = await mountApp('home', {
      categoryList,
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })

    try {
      await vi.waitFor(() => expect(categoryList).toHaveBeenCalledTimes(1), { timeout: 3000 })
      await vi.waitFor(() => expect(
        w.findAll('.workspace-start-page__category-label').map((label) => label.text()),
      ).toContain('待删除根类'), { timeout: 3000 })
      await workspaceStartCategoryButton(w, '待删除根类').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual([rootCategoryId]), { timeout: 3000 })
      expect(categoryEvents.subscriptionCount()).toBe(1)
      expect(categoryEvents.listenerCount()).toBe(1)
      await vm.initCategoryRegistryOverlay()
      await vm.initCategoryRegistryOverlay()
      expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
      expect(categoryEvents.subscriptionCount()).toBe(1)

      vi.useFakeTimers()
      categoryEvents.emit({ changeType: 'members', categoryId: childCategoryId })
      await vi.advanceTimersByTimeAsync(120)
      expect(categoryTagRequests).toEqual([rootCategoryId])

      categoryEvents.emit({ changeType: 'members', categoryId: rootCategoryId })
      await vi.advanceTimersByTimeAsync(120)
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId])

      categoryEvents.emit({ changeType: 'members' })
      await vi.advanceTimersByTimeAsync(120)
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId, rootCategoryId])

      categories = []
      categoryEvents.emit({ changeType: 'delete', categoryId: rootCategoryId })
      await nextTick()
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId, rootCategoryId])

      await vi.advanceTimersByTimeAsync(300)
      await nextTick()
      expect(categoryList).toHaveBeenCalledTimes(2)
      expect(w.findAll('.workspace-start-page__category-label').map((label) => label.text()))
        .not.toContain('待删除根类')
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId, rootCategoryId])
    } finally {
      await runOwnedAppFinalizers('categories changed fixture cleanup', [
        { operation: 'close App fixture', run: close },
        { operation: 'restore real timers', run: () => { vi.useRealTimers() } },
      ])
    }
    expect(categoryEvents.subscriptionCount()).toBe(1)
    expect(categoryEvents.unsubscriptionCount()).toBe(1)
    expect(categoryEvents.listenerCount()).toBe(0)
  })

  it('loading、非 start-page 和独立 folder renderer 不会自动触发 Tag 请求；folder 不订阅注册表', async () => {
    const folderCategoryList = vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } })
    const folderTagFacets = vi.fn(async ({ categoryId }: { categoryId: string }) => ({
      ok: true,
      data: categoryTagSuccess(categoryId),
    }))
    const folder = await mountApp('home', {
      initialRoute: { name: 'folder-window', params: { folderId: 'folder-1' } },
      waitForReady: false,
      categoryList: folderCategoryList,
      categoryTagFacets: folderTagFacets,
    })

    try {
      await vi.waitFor(() => expect(folder.vm.isLoading).toBe(false), { timeout: 5000 })
      expect(folder.vm.isMainRenderer).toBe(false)
      expect(folderCategoryList).not.toHaveBeenCalled()
      expect(folder.api.onCategoriesChanged).not.toHaveBeenCalled()
      expect(folderTagFacets).not.toHaveBeenCalled()
    } finally {
      await runOwnedAppFinalizers('folder renderer fixture cleanup', [
        { operation: 'close folder App fixture', run: folder.close },
      ])
    }

    const nonHomeRequests: string[] = []
    const nonHome = await mountApp('home', {
      categoryTagFacets: async ({ categoryId }) => {
        nonHomeRequests.push(categoryId)
        return { ok: true, data: categoryTagSuccess(categoryId) }
      },
      initialTabProjection: appTabProjection(
        'browser-tab',
        [appTab('browser-tab', 'browser-view', '浏览器页', false)],
        1,
      ),
    })
    try {
      await nonHome.router.push({ name: 'games' })
      await nextTick()
      expect(nonHome.w.find('.workspace-start-page').exists()).toBe(false)
      expect(nonHomeRequests).toEqual([])
    } finally {
      await runOwnedAppFinalizers('non-home fixture cleanup', [
        { operation: 'close non-home App fixture', run: nonHome.close },
      ])
    }

    const initializationGate = deferred<void>()
    const loadingRequests: string[] = []
    const loading = await mountApp('games', {
      waitForReady: false,
      initializationGate: initializationGate.promise,
      initialTabProjection: startPageProjection(),
      categoryTagFacets: async ({ categoryId }) => {
        loadingRequests.push(categoryId)
        return { ok: true, data: categoryTagSuccess(categoryId) }
      },
    })
    let gateReleased = false
    try {
      await loading.router.push({ name: 'games' })
      await nextTick()
      expect(loading.vm.isLoading).toBe(true)
      expect(loadingRequests).toEqual([])

      initializationGate.resolve()
      gateReleased = true
      await vi.waitFor(() => expect(loading.vm.isLoading).toBe(false), { timeout: 5000 })
      expect(loadingRequests).toEqual([])
      await workspaceStartCategoryButton(loading.w, '游戏').trigger('click')
      await vi.waitFor(() => expect(loadingRequests).toEqual(['games']), { timeout: 3000 })
    } finally {
      await runOwnedAppFinalizers('initialization gate fixture cleanup', [
        { operation: 'close loading App fixture', run: loading.close },
        {
          operation: 'release initialization gate',
          run: () => {
            if (gateReleased) return
            initializationGate.resolve()
            gateReleased = true
          },
        },
        { operation: 'drain initialization gate', run: () => initializationGate.promise },
        { operation: 'flush initialization promises', run: () => flushPromises() },
        { operation: 'flush initialization Vue updates', run: () => nextTick() },
      ])
    }
  })

  it('卸载期间完成的初始注册表请求不会再安装广播订阅', async () => {
    const initialCategories = deferred<{ ok: boolean; data: { categories: unknown[] } }>()
    const categoryList = vi.fn(() => initialCategories.promise)
    const app = await mountApp('home', { categoryList })
    const { api, categoryEvents } = app

    try {
      expect(categoryList).toHaveBeenCalledTimes(1)
      expect(api.onCategoriesChanged).not.toHaveBeenCalled()
      await app.close()
      initialCategories.resolve({ ok: true, data: { categories: [] } })
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(api.onCategoriesChanged).not.toHaveBeenCalled()
      expect(categoryEvents.subscriptionCount()).toBe(0)
    } finally {
      await runOwnedAppFinalizers('initial registry deferred fixture cleanup', [
        { operation: 'close App fixture', run: app.close },
        {
          operation: 'resolve and drain initial registry request',
          run: () => resolveAndDrainDeferred(initialCategories, { ok: true, data: { categories: [] } }),
        },
      ])
    }
  })

  it('卸载取消 registry 300ms 与 owner 120ms timer，并拒绝 pending reload 的晚到写入', async () => {
    const pendingReload = deferred<{ ok: boolean; data: { categories: unknown[] } }>()
    let categoryListCalls = 0
    const categoryList = vi.fn(() => {
      categoryListCalls += 1
      return categoryListCalls === 1
        ? Promise.resolve({ ok: true, data: { categories: [categoryRow(rootCategoryId, 'custom', '原始名称')] } })
        : pendingReload.promise
    })
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return { ok: true, data: categoryTagSuccess(categoryId) }
    }
    const app = await mountApp('home', {
      categoryList,
      categoryTagFacets,
      initialTabProjection: startPageProjection(),
    })
    const { w, api, vm, categoryEvents, close } = app

    try {
      await vi.waitFor(() => expect(categoryListCalls).toBe(1), { timeout: 3000 })
      await vi.waitFor(() => expect(
        w.findAll('.workspace-start-page__category-label').map((label) => label.text()),
      ).toContain('原始名称'), { timeout: 3000 })
      await workspaceStartCategoryButton(w, '原始名称').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual([rootCategoryId]), { timeout: 3000 })
      vi.useFakeTimers()

      categoryEvents.emit({ changeType: 'members', categoryId: rootCategoryId })
      await vi.advanceTimersByTimeAsync(120)
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId])
      await vi.advanceTimersByTimeAsync(180)
      expect(categoryListCalls).toBe(2)

      categoryEvents.emit({ changeType: 'members', categoryId: rootCategoryId })
      await close()
      pendingReload.resolve({ ok: true, data: { categories: [categoryRow(rootCategoryId, 'custom', '迟到名称')] } })
      await vi.advanceTimersByTimeAsync(600)
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()

      expect(vm.registryCategories).toEqual([categoryRow(rootCategoryId, 'custom', '原始名称')])
      expect(categoryListCalls).toBe(2)
      expect(categoryTagRequests).toEqual([rootCategoryId, rootCategoryId])
      expect(categoryEvents.unsubscriptionCount()).toBe(1)
      expect(categoryEvents.listenerCount()).toBe(0)
      expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    } finally {
      await runOwnedAppFinalizers('pending registry reload fixture cleanup', [
        { operation: 'close App fixture', run: close },
        {
          operation: 'resolve and drain pending registry reload',
          run: () => resolveAndDrainDeferred(pendingReload, { ok: true, data: { categories: [] } }),
        },
        { operation: 'restore real timers', run: () => { vi.useRealTimers() } },
      ])
    }
  })

  it('较旧的 registry reload 结果不能覆盖后发的新结果', async () => {
    const olderReload = deferred<{ ok: boolean; data: { categories: unknown[] } }>()
    const newerReload = deferred<{ ok: boolean; data: { categories: unknown[] } }>()
    let categoryListCalls = 0
    const categoryList = vi.fn(() => {
      categoryListCalls += 1
      if (categoryListCalls === 1) {
        return Promise.resolve({ ok: true, data: { categories: [categoryRow(rootCategoryId, 'custom', '初始名称')] } })
      }
      return categoryListCalls === 2 ? olderReload.promise : newerReload.promise
    })
    const { w, router, categoryEvents, close } = await mountApp('home', { categoryList })

    try {
      await router.push({ name: 'category-detail', params: { categoryId: rootCategoryId } })
      await nextTick()
      vi.useFakeTimers()

      categoryEvents.emit({ changeType: 'update', categoryId: rootCategoryId })
      await vi.advanceTimersByTimeAsync(300)
      expect(categoryListCalls).toBe(2)

      categoryEvents.emit({ changeType: 'update', categoryId: rootCategoryId })
      await vi.advanceTimersByTimeAsync(300)
      expect(categoryListCalls).toBe(3)

      newerReload.resolve({ ok: true, data: { categories: [categoryRow(rootCategoryId, 'custom', '最新名称')] } })
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(w.text()).toContain('最新名称')

      olderReload.resolve({ ok: true, data: { categories: [categoryRow(rootCategoryId, 'custom', '过期名称')] } })
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(w.text()).toContain('最新名称')
      expect(w.text()).not.toContain('过期名称')
    } finally {
      await runOwnedAppFinalizers('ordered registry reload fixture cleanup', [
        { operation: 'close App fixture', run: close },
        {
          operation: 'resolve and drain older registry reload',
          run: () => resolveAndDrainDeferred(olderReload, {
            ok: true,
            data: { categories: [] },
          }),
        },
        {
          operation: 'resolve and drain newer registry reload',
          run: () => resolveAndDrainDeferred(newerReload, {
            ok: true,
            data: { categories: [] },
          }),
        },
        { operation: 'restore real timers', run: () => { vi.useRealTimers() } },
      ])
    }
  })

  it('真实 App 将全局 tags 转发到开始页 owner，刷新后仍由开始页进入搜索', async () => {
    const initialPending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const refreshedPending = deferred<{ ok: boolean; data?: CategoryTagFacetsResult; code?: string }>()
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return categoryTagRequests.length === 1 ? initialPending.promise : refreshedPending.promise
    }
    const categoryList = vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } })
    let app: AppMountFixture | null = null

    try {
      app = await mountApp('games', {
        categoryList,
        categoryTagFacets,
        initialTabProjection: startPageProjection(),
      })
      const { w, router, vm, api, categoryEvents } = app
      await workspaceStartCategoryButton(w, '游戏').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual(['games']), { timeout: 3000 })
      await vi.waitFor(() => expect(categoryList).toHaveBeenCalledTimes(1), { timeout: 3000 })
      expect(categoryEvents.subscriptionCount()).toBe(1)
      expect(categoryEvents.listenerCount()).toBe(1)

      await resolveAndDrainDeferred(initialPending, {
        ok: true,
        data: categoryTagSuccess('games', [{ tagCanonical: 'old-rpg', tagDisplay: '旧游戏标签', count: 2 }]),
      })
      await vi.waitFor(() => expect(w.text()).toContain('旧游戏标签'), { timeout: 3000 })
      expect(workspaceStartTagButton(w, '旧游戏标签').find('.workspace-start-page__tag-count').text()).toBe('2')

      vm.shell.state.sidebarVisible = false
      vm.shell.state.sidebarWidth = 100
      vi.useFakeTimers()
      categoryEvents.emit({ changeType: 'tags' })
      await nextTick()
      expect(vm.shell.state.sidebarVisible).toBe(false)
      expect(vm.shell.state.sidebarWidth).toBe(100)
      expect(w.text()).toContain('正在加载本类标签…')
      expect(w.text()).not.toContain('旧游戏标签')

      await vi.advanceTimersByTimeAsync(30)
      categoryEvents.emit({ changeType: 'tags' })
      await vi.advanceTimersByTimeAsync(30)
      categoryEvents.emit({ changeType: 'members', categoryId: 'games' })
      await vi.advanceTimersByTimeAsync(119)
      expect(categoryTagRequests).toEqual(['games'])
      expect(categoryList).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1)
      expect(categoryTagRequests).toEqual(['games', 'games'])
      expect(categoryList).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(179)
      expect(categoryList).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(categoryList).toHaveBeenCalledTimes(2)
      await nextTick()

      await resolveAndDrainDeferred(refreshedPending, {
        ok: true,
        data: categoryTagSuccess('games', [{ tagCanonical: 'new-rpg', tagDisplay: '新游戏标签', count: 7 }]),
      })
      expect(vm.shell.state.sidebarVisible).toBe(false)
      expect(vm.shell.state.sidebarWidth).toBe(100)

      await nextTick()
      const refreshedTag = workspaceStartTagButton(w, '新游戏标签')
      expect(refreshedTag.find('.workspace-start-page__tag-count').text()).toBe('7')

      await refreshedTag.trigger('click')
      await w.get('.workspace-start-page__enter').trigger('click')
      await nextTick()
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('search')
      const parsed = parseSearchQuery(router.currentRoute.value.query)
      expect(parsed.conditions.categoryIds).toEqual(['games'])
      expect(parsed.conditions.tags).toEqual(['新游戏标签'])
      expect(categoryTagRequests).toEqual(['games', 'games'])
      expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
    } finally {
      await runOwnedAppFinalizers('global Tag broadcast fixture cleanup', [
        {
          operation: 'close App fixture',
          run: async () => { if (app) await app.close() },
        },
        {
          operation: 'resolve and drain initial Tag request',
          run: () => resolveAndDrainDeferred(initialPending, { ok: true, data: categoryTagSuccess('games') }),
        },
        {
          operation: 'resolve and drain refreshed Tag request',
          run: () => resolveAndDrainDeferred(refreshedPending, { ok: true, data: categoryTagSuccess('games') }),
        },
        { operation: 'restore real timers', run: () => { vi.useRealTimers() } },
      ])
    }
  })

  it('自定义类只由开始页选择触发 Tag；离开开始页并卸载后不再触发请求', async () => {
    const categories = [categoryRow(rootCategoryId, 'custom', '我的根分类')]
    const categoryList = vi.fn(async () => ({ ok: true, data: { categories } }))
    const categoryTagRequests: string[] = []
    const categoryTagFacets: CategoryTagFacetsFn = async ({ categoryId }) => {
      categoryTagRequests.push(categoryId)
      return {
        ok: true,
        data: categoryTagSuccess(categoryId, [{ tagCanonical: 'mine', tagDisplay: '自定义原标签', count: 3 }]),
      }
    }
    let app: AppMountFixture | null = null

    try {
      app = await mountApp('home', {
        categoryList,
        categoryTagFacets,
        initialTabProjection: startPageProjection(),
      })
      const { w, router, api, categoryEvents } = app
      await vi.waitFor(() => expect(categoryList).toHaveBeenCalledTimes(1), { timeout: 3000 })
      await vi.waitFor(() => expect(
        w.findAll('.workspace-start-page__category-label').map((label) => label.text()),
      ).toContain('我的根分类'), { timeout: 3000 })
      await workspaceStartCategoryButton(w, '我的根分类').trigger('click')
      await vi.waitFor(() => expect(categoryTagRequests).toEqual([rootCategoryId]), { timeout: 3000 })
      await vi.waitFor(() => expect(categoryList).toHaveBeenCalledTimes(1), { timeout: 3000 })
      await vi.waitFor(() => expect(w.text()).toContain('自定义原标签'), { timeout: 3000 })
      expect(categoryEvents.subscriptionCount()).toBe(1)
      expect(categoryEvents.listenerCount()).toBe(1)

      vi.useFakeTimers()
      categoryEvents.emit({ changeType: 'tags', categoryId: rootCategoryId })
      await nextTick()
      expect(w.text()).toContain('自定义原标签')
      expect(w.text()).not.toContain('正在加载本类标签…')
      expect(categoryTagRequests).toEqual([rootCategoryId])
      await vi.advanceTimersByTimeAsync(120)
      expect(categoryTagRequests).toEqual([rootCategoryId])
      expect(categoryList).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(180)
      expect(categoryList).toHaveBeenCalledTimes(2)
      await nextTick()

      const originalTag = workspaceStartTagButton(w, '自定义原标签')
      await originalTag.trigger('click')
      await w.get('.workspace-start-page__enter').trigger('click')
      await nextTick()
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('search')
      const parsed = parseSearchQuery(router.currentRoute.value.query)
      expect(parsed.conditions.categoryIds).toEqual([rootCategoryId])
      expect(parsed.conditions.tags).toEqual(['自定义原标签'])

      app.tabStateEvents.emit(appTabProjection(
        'browser-tab',
        [appTab('browser-tab', 'browser-view', '浏览器页', false)],
        2,
      ))
      await nextTick()
      categoryEvents.emit({ changeType: 'tags' })
      await vi.advanceTimersByTimeAsync(300)
      expect(categoryTagRequests).toEqual([rootCategoryId])
      expect(categoryList).toHaveBeenCalledTimes(3)

      await app.close()
      expect(categoryEvents.unsubscriptionCount()).toBe(1)
      expect(categoryEvents.listenerCount()).toBe(0)
      categoryEvents.emit({ changeType: 'tags' })
      await vi.advanceTimersByTimeAsync(600)
      await nextTick()
      expect(categoryTagRequests).toEqual([rootCategoryId])
      expect(categoryList).toHaveBeenCalledTimes(3)
      expect(categoryEvents.listenerCount()).toBe(0)
    } finally {
      await runOwnedAppFinalizers('custom category Tag fixture cleanup', [
        {
          operation: 'close App fixture',
          run: async () => { if (app) await app.close() },
        },
        { operation: 'restore real timers', run: () => { vi.useRealTimers() } },
      ])
    }
  })
})
