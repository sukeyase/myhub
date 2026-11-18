import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import { toRaw } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { SidebarFooterItem, SidebarNavChild, SidebarNavGroup, SidebarNavItem, SidebarPluginNavigationItem } from '../components/app-shell/types'
import AppBrandMark from '../components/app-shell/AppBrandMark.vue'
import AppNavMenu from '../components/app-shell/AppNavMenu.vue'
import AppSidebar from '../components/app-shell/AppSidebar.vue'
import AppUserSummaryCard from '../components/app-shell/AppUserSummaryCard.vue'

const ThemeIconStub = {
  name: 'AdaptiveThemeIcon',
  props: ['name', 'themeId', 'size', 'decorative'],
  template: '<span class="test-theme-icon" :data-icon-name="name" :data-theme-id="themeId" />',
}

const PLUGIN_ITEM: SidebarPluginNavigationItem = {
  id: 'plugin-category',
  name: '插件分类',
  icon: 'plugin',
}

const FOOTER_ITEMS: SidebarFooterItem[] = [
  { id: 'users', label: '用户', icon: 'user', isActive: false },
  { id: 'settings', label: '设置', icon: 'settings', isActive: true },
]

interface NavigationProps {
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  homeMenuExpanded: boolean
  themeId: string
}

function createNavigationGroups(onCustomCategoryClick: () => void = () => undefined): SidebarNavGroup[] {
  const resourceChildren: SidebarNavChild[] = [
    { id: 'games', label: '游戏', icon: 'game', isActive: false },
    { id: 'images', label: '图片', icon: 'image', isActive: false },
    { id: 'anime-series', label: '番剧', icon: 'anime', isActive: false },
    { id: 'audio', label: '声音', icon: 'audio', isActive: false },
    { id: 'novels', label: '小说', icon: 'novel', isActive: false },
    { id: 'other', label: '其它', icon: 'other', isActive: false },
    { id: 'single-image', label: '单图', icon: 'single-image', isActive: false },
    { id: 'software', label: '软件', icon: 'software', isActive: false },
    { id: 'videos', label: '视频', icon: 'video', isActive: false },
    { id: 'websites', label: '网站', icon: 'website', isActive: false },
    {
      id: 'custom-cat-17',
      label: '我的分类',
      icon: 'folder',
      isActive: false,
      onClick: onCustomCategoryClick,
    },
  ]
  const item = (id: string, label: string, icon = id): SidebarNavItem => ({
    id,
    label,
    icon,
    isActive: false,
  })

  return [
    {
      key: 'resources',
      title: '资源',
      items: [
        {
          id: 'home',
          label: '主页',
          icon: 'home',
          isActive: true,
          children: resourceChildren,
        },
        item('resource-library', '资源库', 'archive'),
        { ...item('batch-import', '批量导入', 'import'), action: 'batch-import' },
      ],
    },
    {
      key: 'management',
      title: '管理',
      items: [
        item('search', '搜索'),
        item('favorites', '收藏中心'),
        item('category-center', '分类中心'),
        item('resource-view', '资源视图'),
        item('recent', '最近浏览'),
        item('database', '本地存档'),
      ],
    },
    {
      key: 'system',
      title: '系统',
      items: [item('messages', '信息中心')],
    },
    {
      key: 'extensions',
      title: '扩展',
      items: [item('future-view', '未来入口')],
    },
  ]
}

function mountNavigation(overrides: Partial<NavigationProps> = {}) {
  return mount(AppNavMenu, {
    props: {
      navGroups: createNavigationGroups(),
      pluginNavigationItems: [PLUGIN_ITEM],
      homeMenuExpanded: true,
      themeId: 'd',
      ...overrides,
    },
    global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
  })
}

function buttonByAccessibleName(wrapper: ReturnType<typeof mountNavigation>, label: string) {
  const button = wrapper.findAll('button')
    .find((candidate) => candidate.attributes('aria-label') === label)
  if (!button) throw new Error('navigation button not found: ' + label)
  return button
}

function hasStringId(value: unknown): value is { id: string } {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string'
}

describe('主导航的分组与事件投影', () => {
  it('把主页与资源分类拆开且不修改 App 传入的 children', async () => {
    const groups = createNavigationGroups()
    const homeItem = groups[0]?.items[0]
    const originalChildren = homeItem?.children
    const wrapper = mountNavigation({ navGroups: groups })

    try {
      const runtimeHomeItem = (wrapper.props() as NavigationProps).navGroups[0]?.items[0]
      if (!runtimeHomeItem) throw new Error('mounted home navigation fixture is missing')
      const homeButton = wrapper.find('button[data-view-id="home"]')
      const categoryPanel = wrapper.find('#app-resource-category-panel')
      const categoryList = categoryPanel.find('[aria-label="资源分类"]')
      const categoryButtons = categoryList.findAll('button[data-view-id]')

      expect(homeButton.exists()).toBe(true)
      expect(homeButton.attributes('aria-label')).toBe('主页')
      expect(categoryPanel.attributes('aria-label')).toBe('资源分类导航')
      expect(categoryButtons.map((button) => button.attributes('data-view-id')))
        .toEqual(originalChildren?.map((child) => child.id))
      expect(homeButton.element.closest('#app-resource-category-panel')).toBeNull()
      expect(toRaw(runtimeHomeItem)).toBe(homeItem)
      expect(toRaw(runtimeHomeItem.children)).toBe(originalChildren)
      expect(homeItem?.children).toBe(originalChildren)
      expect(groups[0]?.items[0]).toBe(homeItem)

      await homeButton.trigger('click')
      expect(wrapper.emitted('navigate')).toEqual([['home']])
      expect(wrapper.emitted('toggle-home-menu')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  it('将批量导入放在资源标题工具区并且一次点击只上抛 batch-import', async () => {
    const wrapper = mountNavigation()
    try {
      const categoryPanel = wrapper.find('#app-resource-category-panel')
      const importButtons = wrapper.findAll('button[data-nav-action="batch-import"]')
      const importButton = importButtons[0]
      if (!importButton) throw new Error('batch-import action button is missing')

      expect(importButtons).toHaveLength(1)
      expect(importButton.attributes('aria-label')).toBe('批量导入')
      expect(importButton.text()).toBe('批量导入')
      expect(importButton.find('.test-theme-icon').attributes('data-icon-name')).toBe('import')
      expect(categoryPanel.find('h2').text()).toBe('资源')

      await importButton.trigger('click')
      expect(wrapper.emitted('batch-import')).toEqual([[]])
      expect(wrapper.emitted('navigate')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  it('保留入口、自定义分类、插件与未知分组，并保持资源库入口单例', async () => {
    const groups = createNavigationGroups()
    const sourceChildren = groups[0]?.items[0]?.children ?? []
    const wrapper = mountNavigation({ navGroups: groups })
    try {
      const runtimePluginItem = (wrapper.props() as NavigationProps).pluginNavigationItems[0]
      if (!runtimePluginItem) throw new Error('plugin navigation fixture is missing')
      expect(toRaw(runtimePluginItem)).toBe(PLUGIN_ITEM)

      const routeEntries: Array<[string, string]> = [
        ['home', '主页'],
        ['resource-library', '资源库'],
        ['search', '搜索'],
        ['favorites', '收藏中心'],
        ['category-center', '分类中心'],
        ['resource-view', '资源视图'],
        ['recent', '最近浏览'],
        ['database', '本地存档'],
        ['messages', '信息中心'],
        ['future-view', '未来入口'],
      ]
      const childEntries: Array<[string, string]> = [
        ['games', '游戏'], ['images', '图片'], ['anime-series', '番剧'], ['audio', '声音'],
        ['novels', '小说'], ['other', '其它'], ['single-image', '单图'], ['software', '软件'],
        ['videos', '视频'], ['websites', '网站'], ['custom-cat-17', '我的分类'],
      ]

      for (const [id, label] of routeEntries) {
        const button = wrapper.find(`button[data-view-id="${id}"]`)
        expect(button.exists(), 'missing navigation id: ' + id).toBe(true)
        expect(button.attributes('aria-label')).toBe(label)
      }
      for (const [id, label] of childEntries) {
        const button = wrapper.find(`button[data-view-id="${id}"]`)
        expect(button.exists(), 'missing category id: ' + id).toBe(true)
        expect(button.attributes('aria-label')).toBe(label)
      }

      const resourceLibraries = wrapper.findAll('button[data-view-id="resource-library"]')
      expect(resourceLibraries).toHaveLength(1)
      expect(resourceLibraries[0]?.element.closest('[aria-label="资源管理"]')).not.toBeNull()
      expect(wrapper.find('[data-nav-group="extensions"]').attributes('aria-label'))
        .toBe('扩展')

      for (const [id] of routeEntries) {
        await wrapper.get(`button[data-view-id="${id}"]`).trigger('click')
      }
      expect(wrapper.emitted('navigate')?.map(([id]) => id))
        .toEqual(routeEntries.map(([id]) => id))

      for (const [id] of childEntries) {
        await wrapper.get(`button[data-view-id="${id}"]`).trigger('click')
      }
      const emittedChildren = wrapper.emitted('child-navigate') ?? []
      expect(emittedChildren).toHaveLength(childEntries.length)
      const emittedChildIds = emittedChildren.map(([child], index) => {
        if (!hasStringId(child)) {
          throw new Error('child-navigate payload has no string id at index ' + index)
        }
        return child.id
      })
      expect(emittedChildIds)
        .toEqual(childEntries.map(([id]) => id))
      for (const [index, [child]] of emittedChildren.entries()) {
        if (!hasStringId(child)) {
          throw new Error('child-navigate payload has no string id at index ' + index)
        }
        expect(toRaw(child)).toBe(sourceChildren[index])
      }

      const pluginButton = wrapper.get('button[data-plugin-id="plugin-category"]')
      expect(pluginButton.attributes('aria-label')).toBe('插件分类')
      await pluginButton.trigger('click')
      const emittedPlugin = wrapper.emitted('plugin-navigate')?.[0]?.[0]
      expect(toRaw(emittedPlugin)).toBe(PLUGIN_ITEM)
    } finally {
      wrapper.unmount()
    }

    const fallbackChild: SidebarNavChild = {
      id: 'fallback-child',
      label: '原子项',
      icon: 'folder',
      isActive: false,
    }
    const fallbackEntry: SidebarNavItem = {
      id: 'unrecognized-entry',
      label: '未知分组入口',
      icon: 'home',
      isActive: false,
      children: [fallbackChild],
    }
    const fallbackGroups: SidebarNavGroup[] = [{
      key: 'unrecognized',
      title: '原分组',
      items: [fallbackEntry],
    }]
    const fallback = mountNavigation({ navGroups: fallbackGroups, pluginNavigationItems: [] })
    try {
      const fallbackGroup = fallback.get('[data-nav-group="unrecognized"]')
      const fallbackButton = fallback.get('button[data-view-id="unrecognized-entry"]')
      const runtimeFallbackEntry = (fallback.props() as NavigationProps).navGroups[0]?.items[0]
      if (!runtimeFallbackEntry) throw new Error('fallback navigation fixture is missing')

      expect(fallbackGroup.attributes('aria-label')).toBe('原分组')
      expect(fallbackButton.attributes('aria-label')).toBe('未知分组入口')
      expect(toRaw(runtimeFallbackEntry)).toBe(fallbackEntry)
      await fallbackButton.trigger('click')
      expect(fallback.emitted('navigate')).toEqual([['unrecognized-entry']])

      const fallbackChildButton = fallback.get('button[data-view-id="fallback-child"]')
      expect(fallbackChildButton.attributes('aria-label')).toBe('原子项')
      await fallbackChildButton.trigger('click')
      const emittedFallbackChild = fallback.emitted('child-navigate')?.[0]?.[0]
      expect(toRaw(emittedFallbackChild)).toBe(fallbackChild)
      expect(fallback.emitted('navigate')).toEqual([['unrecognized-entry']])
    } finally {
      fallback.unmount()
    }
  })

  it('折叠只发 toggle、折叠面板没有可聚焦子项，展开后子项只上抛给父级', async () => {
    const customClick = vi.fn()
    const groups = createNavigationGroups(customClick)
    const sourceChildren = groups[0]?.items[0]?.children ?? []
    const originalChild = sourceChildren[10]
    if (!originalChild) throw new Error('custom navigation fixture is missing')
    const wrapper = mountNavigation({ navGroups: groups, homeMenuExpanded: false })

    try {
      const runtimeChild = (wrapper.props() as NavigationProps).navGroups[0]?.items[0]?.children?.[10]
      if (!runtimeChild) throw new Error('mounted custom navigation fixture is missing')
      expect(toRaw(runtimeChild)).toBe(originalChild)

      const toggle = buttonByAccessibleName(wrapper, '展开资源分类')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(toggle.attributes('title')).toBe('展开资源分类')
      expect(wrapper.find('#app-resource-category-panel').exists()).toBe(false)
      expect(wrapper.findAll('#app-resource-category-panel button')).toHaveLength(0)
      for (const child of sourceChildren) {
        expect(wrapper.find(`button[data-view-id="${child.id}"]`).exists())
          .toBe(false)
      }

      await toggle.trigger('click')
      expect(wrapper.emitted('toggle-home-menu')).toEqual([[]])
      expect(wrapper.emitted('navigate')).toBeUndefined()

      await wrapper.setProps({ homeMenuExpanded: true })
      const customChild = wrapper.get('button[data-view-id="custom-cat-17"]')
      expect(customChild.attributes('aria-label')).toBe('我的分类')
      await customChild.trigger('click')
      const emittedChild = wrapper.emitted('child-navigate')?.[0]?.[0]
      expect(toRaw(emittedChild)).toBe(originalChild)
      expect(wrapper.emitted('navigate')).toBeUndefined()
      expect(customClick).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })
})

describe('品牌、窄栏和滚动布局合同', () => {
  it('品牌以图标呈现，保留长标题无障碍名称、logo 事件与页脚版本节点', async () => {
    const longTitle = '一个自定义的超长资源收藏与管理应用名称'
    const brand = mount(AppBrandMark, {
      props: {
        logoIcon: './app-mark-generic.svg',
        appTitle: longTitle,
        appSubtitle: '长副标题仍来自应用配置',
        version: '2.4.0',
      },
    })
    const mountedWrappers: Array<{ unmount: () => void }> = [brand]

    try {
      const footer = mount(AppUserSummaryCard, {
        props: { footerNavItems: FOOTER_ITEMS, version: '2.4.0', themeId: 'd' },
        global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
      })
      mountedWrappers.push(footer)

      const logoButton = brand.get('.grm-desktop-brand__mark-button')
      const logo = brand.get('.grm-desktop-brand__logo')
      expect(logoButton.attributes('aria-label')).toBe(longTitle)
      expect(logoButton.attributes('title')).toBe(longTitle)
      expect(logoButton.text()).toBe('')
      expect(brand.text()).toBe('')
      expect(logo.attributes('alt')).toBe('')
      expect(logo.attributes('src')).toBe('./app-mark-generic.svg')

      const version = footer.get('.grm-desktop-user-summary__sr-only')
      expect(version.element.tagName.toLowerCase()).toBe('span')
      expect(version.text()).toBe('版本 v2.4.0')

      await logoButton.trigger('click')
      await logo.trigger('error')
      expect(brand.emitted('logo-click')).toEqual([[]])
      expect(brand.emitted('logo-error')).toEqual([[]])
    } finally {
      mountedWrappers.reverse().forEach((wrapper) => wrapper.unmount())
    }
  })

  it('保留窄栏、显示/宽度绑定及纵向 settings→users 按钮顺序与导航事件', async () => {
    const wrapper = mount(AppSidebar, {
      props: {
        navGroups: createNavigationGroups(),
        pluginNavigationItems: [PLUGIN_ITEM],
        footerNavItems: FOOTER_ITEMS,
        homeMenuExpanded: true,
        themeId: 'd',
        logoIcon: './app-mark-generic.svg',
        appTitle: '资源库',
        appSubtitle: '资源收藏与管理',
        version: '2.4.0',
        sidebarStyle: { width: '200px', minWidth: '200px' },
        narrow: true,
        visible: true,
      },
      global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } },
    })

    try {
      const nav = wrapper.get('#app-primary-navigation')
      const content = wrapper.get('.grm-desktop-navigation__content')
      expect(nav.attributes('aria-label')).toBe('主导航')
      expect(nav.classes()).toContain('grm-desktop-navigation--narrow')
      expect(content.classes()).toContain('grm-desktop-navigation__content--narrow')
      expect((nav.element as HTMLElement).style.width).toBe('200px')
      expect((nav.element as HTMLElement).style.minWidth).toBe('200px')
      expect((nav.element as HTMLElement).style.display).not.toBe('none')

      const directChildren = Array.from(nav.element.children)
      const brand = wrapper.get('.grm-desktop-brand').element
      const identity = wrapper.get('.grm-desktop-navigation__identity').element
      const menu = wrapper.get('.grm-desktop-navigation__menu').element
      const summary = wrapper.get('.grm-desktop-user-summary').element
      const footer = wrapper.get('.grm-desktop-navigation__footer').element
      const audioHost = wrapper.get('#leftbar-audio-player').element
      expect(directChildren).toEqual([brand, identity, menu, footer])
      expect(Array.from(footer.children)).toEqual([audioHost, summary])
      expect(identity.textContent).toContain('资源库')
      expect(menu.contains(content.element)).toBe(true)

      const footerButtons = wrapper.findAll('.grm-desktop-user-summary button[data-view-id]')
      expect(footerButtons.map((button) => button.attributes('data-view-id')))
        .toEqual(['settings', 'users'])
      expect(footerButtons.map((button) => button.attributes('aria-label')))
        .toEqual(['设置', '用户'])
      await footerButtons[0]?.trigger('click')
      await footerButtons[1]?.trigger('click')
      expect(wrapper.emitted('navigate')).toEqual([['settings'], ['users']])

      await wrapper.setProps({ visible: false })
      expect((nav.element as HTMLElement).style.display).toBe('none')
      expect((nav.element as HTMLElement).style.width).toBe('200px')
    } finally {
      wrapper.unmount()
    }
  })

  it('四个实际组件的 scoped CSS 保持两独立滚动区、纵向固定页脚与主题 token 边界', () => {
    const files = [
      { path: 'src/components/app-shell/AppSidebar.vue', scope: 'data-v-nav-sidebar' },
      { path: 'src/components/app-shell/AppBrandMark.vue', scope: 'data-v-nav-brand' },
      { path: 'src/components/app-shell/AppNavMenu.vue', scope: 'data-v-nav-menu' },
      { path: 'src/components/app-shell/AppUserSummaryCard.vue', scope: 'data-v-nav-footer' },
    ]
    const compiled = new Map<string, string>()

    for (const file of files) {
      const filename = resolve(process.cwd(), file.path)
      const source = readFileSync(filename, 'utf8')
      const parsed = parse(source, { filename })
      expect(parsed.errors, file.path).toHaveLength(0)
      const scopedStyle = parsed.descriptor.styles.find((style) => style.scoped)
      if (!scopedStyle) throw new Error('scoped component style is missing: ' + file.path)

      const result = compileStyle({
        filename,
        id: file.scope,
        source: scopedStyle.content,
        scoped: true,
      })
      expect(result.errors, file.path).toHaveLength(0)
      expect(result.code, file.path).toContain('[' + file.scope + ']')
      expect(result.code, file.path).not.toContain(':global')
      expect(result.code, file.path).not.toContain('!important')
      expect(result.code, file.path).not.toMatch(/\.theme-(?:a|b|d)\b/)
      expect(result.code, file.path).not.toMatch(/(?:^|[},])\s*(?::root|html|body)\b/)
      compiled.set(file.path, result.code)
    }

    const sidebarCss = compiled.get('src/components/app-shell/AppSidebar.vue') ?? ''
    const menuCss = compiled.get('src/components/app-shell/AppNavMenu.vue') ?? ''
    const brandCss = compiled.get('src/components/app-shell/AppBrandMark.vue') ?? ''
    const footerCss = compiled.get('src/components/app-shell/AppUserSummaryCard.vue') ?? ''
    const allCss = sidebarCss + menuCss + brandCss + footerCss

    expect(sidebarCss).toMatch(/\.grm-desktop-navigation\[data-v-nav-sidebar\]\s*\{[^}]*overflow:\s*hidden/s)
    expect(sidebarCss).toContain('grid-template-columns: 56px minmax(128px, 1fr)')
    expect(sidebarCss).toContain('grid-template-rows: 56px minmax(0, 1fr) auto')
    expect(sidebarCss).toMatch(/\.grm-desktop-navigation__footer\[data-v-nav-sidebar\]\s*\{[^}]*grid-column:\s*1[^}]*grid-row:\s*3/s)
    expect(menuCss).toContain('grid-template-columns: 56px minmax(128px, 1fr)')
    expect(menuCss).toContain('grid-template-columns: 56px;')
    expect(menuCss).toMatch(/\.grm-desktop-navigation__primary-scroll\[data-v-nav-menu\]\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/s)
    expect(menuCss).toMatch(/\.grm-desktop-navigation__category-items\[data-v-nav-menu\]\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/s)
    const stylesheet = postcss.parse(menuCss)
    const scrollers: Array<{ selector: string; container?: string }> = []
    stylesheet.walkDecls('overflow-y', decl => {
      if (!['auto', 'scroll'].includes(decl.value) || decl.parent?.type !== 'rule') return
      const owner = decl.parent.parent
      scrollers.push({
        selector: decl.parent.selector,
        ...(owner?.type === 'atrule' && owner.name === 'container' ? { container: owner.params } : {}),
      })
    })
    expect(scrollers).toEqual([
      { selector: '.grm-desktop-navigation__primary-scroll[data-v-nav-menu]' },
      { selector: '.grm-desktop-navigation__category-items[data-v-nav-menu]' },
      {
        selector: '.grm-desktop-navigation__category-column[data-v-nav-menu]',
        container: 'grm-navigation-menu (max-height: 320px)',
      },
    ])
    const compactMenu = stylesheet.nodes.find(node => node.type === 'atrule' &&
      node.name === 'container' && node.params === 'grm-navigation-menu (max-height: 320px)')
    expect(compactMenu?.toString())
      .toMatch(/\.grm-desktop-navigation__category-items\[data-v-nav-menu\]\s*\{[^}]*overflow:\s*visible/s)
    expect(brandCss).toMatch(/\.grm-desktop-brand\[data-v-nav-brand\]\s*\{[^}]*width:\s*56px[^}]*height:\s*56px/s)
    expect(footerCss).toMatch(/\.grm-desktop-user-summary\[data-v-nav-footer\]\s*\{[^}]*flex:\s*0 0 auto[^}]*flex-direction:\s*column/s)
    expect(footerCss).toContain('width: 56px;')
    expect(footerCss).toMatch(/\.grm-desktop-user-summary__item\[data-v-nav-footer\]\s*\{[^}]*flex:\s*0 0 40px/s)
    expect(footerCss).toMatch(/\.grm-desktop-user-summary__sr-only\[data-v-nav-footer\]\s*\{[^}]*clip:\s*rect\(0, 0, 0, 0\)[^}]*clip-path:\s*inset\(50%\)/s)
    expect(allCss).toContain('var(--color-primary')
    expect(allCss).toContain('var(--bg-card')
  })
})
