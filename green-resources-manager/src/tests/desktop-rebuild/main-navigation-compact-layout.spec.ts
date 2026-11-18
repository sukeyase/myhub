import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, toRaw } from 'vue'
import AppSidebar from '../../components/app-shell/AppSidebar.vue'
import type {
  SidebarCategoryTagContext,
  SidebarFooterItem,
  SidebarNavChild,
  SidebarNavGroup,
  SidebarPluginNavigationItem,
} from '../../components/app-shell/types'

interface SidebarTestProps {
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  footerNavItems: readonly SidebarFooterItem[]
  homeMenuExpanded: boolean
  themeId: string
  categoryTagContext: SidebarCategoryTagContext | null
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
  sidebarStyle: Readonly<Record<string, string>>
  narrow: boolean
  visible: boolean
}

interface OwnedSidebarMount {
  host: HTMLElement
  root: HTMLElement
  inner: HTMLElement
  wrapper: VueWrapper | undefined
}

const gamePage: SidebarNavChild = {
  id: 'games',
  label: '游戏',
  icon: 'game',
  isActive: true,
}

const customCategory: SidebarNavChild = {
  id: 'custom-cat-reading-list',
  label: '阅读收藏',
  icon: 'novel',
  isActive: false,
}

const pluginEntry: SidebarPluginNavigationItem = {
  id: 'plugin-reading-tools',
  name: '阅读工具',
  icon: 'book',
}

const navGroups: readonly SidebarNavGroup[] = [
  {
    key: 'resources',
    title: '资源',
    items: [
      {
        id: 'home',
        label: '主页',
        icon: 'home',
        isActive: true,
        children: [gamePage, customCategory],
      },
      { id: 'resource-library', label: '资源库', icon: 'archive', isActive: false },
      { id: 'batch-import', label: '批量导入', icon: 'import', isActive: false, action: 'batch-import' },
    ],
  },
  {
    key: 'management',
    title: '管理',
    items: [
      { id: 'search', label: '搜索', icon: 'search', isActive: false },
      { id: 'favorites', label: '收藏', icon: 'star', isActive: false },
      { id: 'category-center', label: '分类管理', icon: 'category', isActive: false },
      { id: 'resource-view', label: '资源浏览', icon: 'grid', isActive: false },
      { id: 'recent', label: '最近使用', icon: 'history', isActive: false },
      { id: 'database', label: '数据管理', icon: 'database', isActive: false },
    ],
  },
  {
    key: 'system',
    title: '系统',
    items: [{ id: 'messages', label: '消息', icon: 'message', isActive: false }],
  },
  {
    key: 'future-tools',
    title: '新增工具',
    items: [{ id: 'theme-tools', label: '主题工具', icon: 'palette', isActive: false }],
  },
]

const footerNavItems: readonly SidebarFooterItem[] = [
  { id: 'users', label: '用户', icon: 'user', isActive: false },
  { id: 'settings', label: '设置', icon: 'settings', isActive: false },
]

const defaultProps: SidebarTestProps = {
  navGroups,
  pluginNavigationItems: [pluginEntry],
  footerNavItems,
  homeMenuExpanded: true,
  themeId: 'a',
  categoryTagContext: null,
  logoIcon: '/themes/a/brand/app-mark.svg',
  appTitle: '我的资源馆',
  appSubtitle: '用户自定义副标题',
  version: '1.0.0',
  sidebarStyle: { width: '240px', minWidth: '240px' },
  narrow: false,
  visible: true,
}

const ownedMounts: OwnedSidebarMount[] = []

function removeOwnedMountContainers(ownedMount: OwnedSidebarMount): void {
  ownedMount.inner.remove()
  ownedMount.root.remove()
  ownedMount.host.remove()
}

function mountSidebar(overrides: Partial<SidebarTestProps> = {}): VueWrapper {
  const host = document.createElement('div')
  const root = document.createElement('div')
  const inner = document.createElement('div')
  host.append(root)
  root.append(inner)
  document.body.append(host)
  const ownedMount: OwnedSidebarMount = { host, root, inner, wrapper: undefined }
  ownedMounts.push(ownedMount)

  try {
    const wrapper = mount(AppSidebar, {
      props: { ...defaultProps, ...overrides },
      attachTo: inner,
    })
    ownedMount.wrapper = wrapper
    return wrapper
  } catch (mountError) {
    removeOwnedMountContainers(ownedMount)
    const ownedMountIndex = ownedMounts.indexOf(ownedMount)
    if (ownedMountIndex >= 0) ownedMounts.splice(ownedMountIndex, 1)
    throw mountError
  }
}

afterEach(() => {
  const currentMounts = ownedMounts.splice(0)
  let firstUnmountError: unknown
  let unmountFailed = false

  try {
    for (const ownedMount of currentMounts) {
      try {
        ownedMount.wrapper?.unmount()
      } catch (unmountError) {
        if (!unmountFailed) {
          firstUnmountError = unmountError
          unmountFailed = true
        }
      } finally {
        ownedMount.wrapper = undefined
      }
    }
  } finally {
    for (const ownedMount of currentMounts) removeOwnedMountContainers(ownedMount)
  }

  if (unmountFailed) throw firstUnmountError
})

function expectRawIdentity<T extends object>(payload: unknown, expected: T): void {
  if (payload === null || typeof payload !== 'object') {
    throw new Error('Expected navigation event to emit an object payload')
  }

  expect(toRaw(payload)).toBe(expected)
}

describe('紧凑浅色主导航公开行为', () => {
  it('把系统入口、资源管理和未知分组放在全局轨，并把分类和两项资源管理放在次栏', () => {
    const wrapper = mountSidebar()

    for (const id of ['home', 'search', 'favorites', 'resource-view', 'recent', 'database', 'messages', 'theme-tools']) {
      expect(wrapper.find(`.grm-desktop-navigation__primary-rail [data-view-id="${id}"]`).exists()).toBe(true)
    }
    expect(wrapper.find('[data-nav-group="future-tools"]').exists()).toBe(true)
    expect(wrapper.find('#app-resource-category-panel [data-view-id="games"]').exists()).toBe(true)
    expect(wrapper.find('#app-resource-category-panel [data-view-id="custom-cat-reading-list"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-view-id="resource-library"]')).toHaveLength(1)
    expect(wrapper.find('#app-resource-category-panel [data-view-id="resource-library"]').exists()).toBe(true)
    expect(wrapper.find('#app-resource-category-panel [data-view-id="category-center"]').exists()).toBe(true)
  })

  it('点击系统分类和自定义分类时只上抛原分类对象', async () => {
    const wrapper = mountSidebar()

    await wrapper.get('#app-resource-category-panel [data-view-id="games"]').trigger('click')
    await wrapper.get('#app-resource-category-panel [data-view-id="custom-cat-reading-list"]').trigger('click')

    const childEvents = wrapper.emitted('child-navigate')
    expect(childEvents).toHaveLength(2)
    expectRawIdentity(childEvents?.[0]?.[0], gamePage)
    expectRawIdentity(childEvents?.[1]?.[0], customCategory)
    expect(wrapper.emitted('navigate')).toBeUndefined()
  })

  it('分类栏折叠后保留全局导航、展开控制、导入和资源管理入口', async () => {
    const wrapper = mountSidebar({ homeMenuExpanded: false, sidebarStyle: { width: '56px', minWidth: '56px' } })

    expect(wrapper.get('#app-primary-navigation').classes()).toContain('grm-desktop-navigation--categories-collapsed')
    expect(wrapper.find('#app-resource-category-panel').exists()).toBe(false)
    expect(wrapper.find('[data-view-id="search"]').exists()).toBe(true)
    expect(wrapper.find('[data-view-id="resource-library"]').exists()).toBe(true)
    expect(wrapper.find('[data-view-id="category-center"]').exists()).toBe(true)
    expect(wrapper.find('[data-nav-action="batch-import"]').exists()).toBe(true)

    await wrapper.get('.grm-desktop-navigation__resource-toggle').trigger('click')
    expect(wrapper.emitted('toggle-home-menu')).toHaveLength(1)
    await wrapper.setProps({ homeMenuExpanded: true })
    expect(wrapper.find('#app-resource-category-panel').exists()).toBe(true)
    expect(wrapper.get('.grm-desktop-navigation__resource-toggle').attributes('aria-expanded')).toBe('true')
  })

  it('从次栏顶部收起后把焦点交还给常驻的全局展开按钮', async () => {
    const wrapper = mountSidebar()
    const collapseButton = wrapper.get('.grm-desktop-navigation__collapse-button')
    const collapseElement = collapseButton.element
    if (!(collapseElement instanceof HTMLElement)) {
      throw new Error('Expected the category collapse control to be an HTMLElement')
    }
    collapseElement.focus()

    await collapseButton.trigger('click')
    await nextTick()

    expect(wrapper.emitted('toggle-home-menu')).toHaveLength(1)
    expect(document.activeElement).toBe(wrapper.get('.grm-desktop-navigation__resource-toggle').element)
  })

  it('批量导入只发一次事件，插件入口保留原对象', async () => {
    const wrapper = mountSidebar()

    await wrapper.get('#app-resource-category-panel [data-nav-action="batch-import"]').trigger('click')
    await wrapper.get('[data-plugin-id="plugin-reading-tools"]').trigger('click')

    expect(wrapper.emitted('batch-import')).toHaveLength(1)
    const pluginEvents = wrapper.emitted('plugin-navigate')
    expect(pluginEvents).toHaveLength(1)
    expectRawIdentity(pluginEvents?.[0]?.[0], pluginEntry)
  })

  it('次栏窄时仍保留分类名称和自定义分类入口', () => {
    const wrapper = mountSidebar({
      narrow: true,
      sidebarStyle: { width: '184px', minWidth: '184px' },
    })

    expect(wrapper.get('.grm-desktop-navigation__content').classes()).toContain('grm-desktop-navigation__content--narrow')
    expect(wrapper.get('#app-resource-category-panel [data-view-id="games"]').text()).toContain('游戏')
    expect(wrapper.get('#app-resource-category-panel [data-view-id="custom-cat-reading-list"]').text()).toContain('阅读收藏')
  })

  it('设置在用户入口上方，并将点击分别转发为真实 view id', async () => {
    const wrapper = mountSidebar()
    const footerIds = wrapper
      .findAll('.grm-desktop-user-summary > [data-view-id]')
      .map((button) => button.attributes('data-view-id'))

    expect(footerIds).toEqual(['settings', 'users'])
    await wrapper.get('.grm-desktop-user-summary [data-view-id="settings"]').trigger('click')
    await wrapper.get('.grm-desktop-user-summary [data-view-id="users"]').trigger('click')
    expect(wrapper.emitted('navigate')?.map(([viewId]) => viewId)).toEqual(['settings', 'users'])
  })

  it('保留自定义品牌名、点击与自定义图片加载失败事件', async () => {
    const wrapper = mountSidebar({ logoIcon: '/custom/collection-mark.png' })
    const markButton = wrapper.get('.grm-desktop-brand__mark-button')

    expect(markButton.attributes('aria-label')).toBe('我的资源馆')
    expect(markButton.attributes('title')).toBe('我的资源馆')
    await markButton.trigger('click')
    const customLogo = wrapper.get('img.grm-desktop-brand__logo')
    expect(customLogo.attributes('src')).toBe('/custom/collection-mark.png')
    expect(customLogo.attributes('alt')).toBe('')
    expect(wrapper.find('svg.grm-desktop-brand__logo').exists()).toBe(false)
    await customLogo.trigger('error')

    expect(wrapper.emitted('logo-click')).toHaveLength(1)
    expect(wrapper.emitted('logo-error')).toHaveLength(1)
  })

  it.each(['a', 'b', 'd'])('保留主题 %s 的导航语义且不在分类栏输出 Tag 树', (themeId) => {
    const categoryTagContext: SidebarCategoryTagContext = {
      navItemId: 'games',
      categoryId: 'games',
      facets: [{ tagCanonical: 'coop', tagDisplay: '合作', count: 3 }],
      loading: false,
      error: '',
    }
    const wrapper = mountSidebar({ themeId, categoryTagContext })

    expect(wrapper.get('#app-primary-navigation').attributes('data-theme-pack')).toBe(themeId)
    // Asset-pack identity must not override inherited light/dark color tokens.
    expect(wrapper.get('#app-primary-navigation').attributes('data-theme')).toBeUndefined()
    expect(wrapper.get('.grm-desktop-navigation__content').attributes('data-theme')).toBeUndefined()
    expect(wrapper.get('#app-resource-category-panel').attributes('data-theme')).toBeUndefined()
    expect(wrapper.get('.grm-desktop-navigation__content').attributes('data-theme-pack')).toBe(themeId)
    expect(wrapper.find('.grm-sidebar-category-tags').exists()).toBe(false)
    expect(wrapper.find('#app-resource-category-panel [data-view-id="games"]').exists()).toBe(true)
  })

  it('资源分类已激活时不把全局主页误标为当前页', () => {
    const wrapper = mountSidebar()
    const homeButton = wrapper.get('.grm-desktop-navigation__primary-rail [data-view-id="home"]')

    expect(homeButton.attributes('aria-current')).toBeUndefined()
    expect(homeButton.classes()).not.toContain('grm-desktop-navigation__rail-item--active')
  })
})
