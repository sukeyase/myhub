import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { CategoryTagFacet } from '../types/category'
import type {
  SidebarCategoryTagContext,
  SidebarFooterItem,
  SidebarNavChild,
  SidebarNavGroup,
  SidebarPluginNavigationItem,
} from '../components/app-shell/types'
import AppCategoryTagList from '../components/app-shell/AppCategoryTagList.vue'
import AppNavMenu from '../components/app-shell/AppNavMenu.vue'
import AppSidebar from '../components/app-shell/AppSidebar.vue'

const CUSTOM_CATEGORY_ID = 'custom-1760000000000-abcdef12'
const CUSTOM_NAV_ITEM_ID = 'custom-cat-' + CUSTOM_CATEGORY_ID

interface SidebarFixtureProps {
  navGroups: SidebarNavGroup[]
  pluginNavigationItems: SidebarPluginNavigationItem[]
  footerNavItems: SidebarFooterItem[]
  homeMenuExpanded: boolean
  themeId: string
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
  sidebarStyle: Readonly<Record<string, string>>
  narrow: boolean
  visible: boolean
}

type SidebarHarnessOverrides = Partial<SidebarFixtureProps> & {
  /** Legacy attribute kept only to prove retired category-tag input stays inert. */
  categoryTagContext?: SidebarCategoryTagContext | null
}

function createFacet(
  tagCanonical: string,
  tagDisplay: string,
  count: number,
): CategoryTagFacet {
  return { tagCanonical, tagDisplay, count }
}

function createTagContext(
  overrides: Partial<SidebarCategoryTagContext> = {},
): SidebarCategoryTagContext {
  return {
    navItemId: 'games',
    categoryId: 'games',
    facets: [],
    loading: false,
    error: '',
    ...overrides,
  }
}

function createResourceChildren(): SidebarNavChild[] {
  return [
    { id: 'games', label: '游戏', icon: 'game', isActive: false },
    { id: 'audio', label: '声音', icon: 'audio', isActive: false },
    { id: 'videos', label: '视频', icon: 'video', isActive: false },
    {
      id: CUSTOM_NAV_ITEM_ID,
      label: '我的分类',
      icon: 'folder',
      isActive: false,
    },
  ]
}

function createNavigationGroups(
  resourceChildren: SidebarNavChild[] = createResourceChildren(),
): SidebarNavGroup[] {
  return [
    {
      key: 'resources',
      title: '资源分类',
      items: [
        {
          id: 'home',
          label: '主页',
          icon: 'home',
          isActive: true,
          children: resourceChildren,
        },
        { id: 'resource-library', label: '资源库', icon: 'archive', isActive: false },
        {
          id: 'batch-import',
          label: '导入',
          icon: 'import',
          isActive: false,
          action: 'batch-import',
        },
      ],
    },
    {
      key: 'management',
      title: '管理',
      items: [
        { id: 'category-center', label: '分类中心', icon: 'grid', isActive: false },
      ],
    },
  ]
}

function createFooterItems(): SidebarFooterItem[] {
  return [
    { id: 'users', label: '用户', icon: 'user', isActive: false },
    { id: 'settings', label: '设置', icon: 'settings', isActive: false },
  ]
}

function createPluginItems(): SidebarPluginNavigationItem[] {
  return [{ id: 'plugin-category', name: '插件分类', icon: 'plugin' }]
}

function mountSidebar(overrides: SidebarHarnessOverrides = {}) {
  const { categoryTagContext, ...componentProps } = overrides
  return mount(AppSidebar, {
    props: {
      navGroups: createNavigationGroups(),
      pluginNavigationItems: createPluginItems(),
      footerNavItems: createFooterItems(),
      homeMenuExpanded: true,
      themeId: 'a',
      logoIcon: 'app-mark-generic.svg',
      appTitle: '藏经阁',
      appSubtitle: '资源收藏与管理',
      version: '2.4.0',
      sidebarStyle: { width: '232px', minWidth: '232px' },
      narrow: false,
      visible: true,
      ...componentProps,
      ...(categoryTagContext === undefined ? {} : { categoryTagContext }),
    },
  })
}

function mountDirectMenu(
  overrides: Partial<Pick<SidebarFixtureProps, 'navGroups'>> & Pick<SidebarHarnessOverrides, 'categoryTagContext'> = {},
) {
  const { categoryTagContext, ...componentProps } = overrides
  return mount(AppNavMenu, {
    props: {
      navGroups: createNavigationGroups(),
      pluginNavigationItems: [],
      homeMenuExpanded: true,
      themeId: 'd',
      ...componentProps,
      ...(categoryTagContext === undefined ? {} : { categoryTagContext }),
      // `narrow` is intentionally omitted for the direct-consumer contract.
    },
  })
}

type NavigationWrapper = ReturnType<typeof mountSidebar> | ReturnType<typeof mountDirectMenu>

function expectNoMainNavigationTagSubtree(wrapper: NavigationWrapper): void {
  expect(wrapper.findAllComponents(AppCategoryTagList)).toHaveLength(0)
  expect(wrapper.findAll('.grm-sidebar-category-tags')).toHaveLength(0)
  expect(wrapper.findAll('.grm-sidebar-category-tags__tag')).toHaveLength(0)
  expect(wrapper.findAll('.grm-sidebar-category-tags__retry')).toHaveLength(0)
}

function expectNoLegacyTagActions(wrapper: NavigationWrapper): void {
  expect(wrapper.emitted('category-tag-navigate')).toBeUndefined()
  expect(wrapper.emitted('retry-category-tags')).toBeUndefined()
}

function snapshotInputs(
  navGroups: SidebarNavGroup[],
  categoryTagContext?: SidebarCategoryTagContext | null,
): string {
  return JSON.stringify({ navGroups, categoryTagContext })
}

function setRetiredCategoryTagContext(
  wrapper: ReturnType<typeof mountSidebar>,
  navGroups: SidebarNavGroup[],
  categoryTagContext: SidebarCategoryTagContext | null,
) {
  // `categoryTagContext` is an undeclared attr now; keep a supported prop in the
  // update payload so the test-utils call remains checked against AppSidebar.
  const nextProps = { navGroups, categoryTagContext }
  return wrapper.setProps(nextProps)
}

function navigationButton(
  wrapper: NavigationWrapper,
  id: string,
  accessibleName: string,
) {
  const matches = wrapper.findAll('button[data-view-id]')
    .filter((candidate) => candidate.attributes('data-view-id') === id)
  expect(matches).toHaveLength(1)

  const button = matches[0]
  if (!button) throw new Error('navigation button not found: ' + id)
  expect(button.attributes('aria-label')).toBe(accessibleName)
  return button
}

async function clickChildNavigation(
  wrapper: NavigationWrapper,
  id: string,
  accessibleName: string,
): Promise<void> {
  await navigationButton(wrapper, id, accessibleName).trigger('click')
  expect(wrapper.emitted('child-navigate')).toHaveLength(1)
  expect(wrapper.emitted('child-navigate')?.[0]?.[0]).toMatchObject({ id, label: accessibleName })
  expect(wrapper.emitted('navigate')).toBeUndefined()
  expect(wrapper.emitted('batch-import')).toBeUndefined()
  expect(wrapper.emitted('plugin-navigate')).toBeUndefined()
  expect(wrapper.emitted('toggle-home-menu')).toBeUndefined()
  expectNoLegacyTagActions(wrapper)
}

async function clickViewNavigation(
  wrapper: NavigationWrapper,
  id: string,
  accessibleName: string,
): Promise<void> {
  await navigationButton(wrapper, id, accessibleName).trigger('click')
  expect(wrapper.emitted('navigate')).toEqual([[id]])
  expect(wrapper.emitted('child-navigate')).toBeUndefined()
  expect(wrapper.emitted('batch-import')).toBeUndefined()
  expect(wrapper.emitted('plugin-navigate')).toBeUndefined()
  expectNoLegacyTagActions(wrapper)
}

describe('主栏大类导航与页面 Tag 分离', () => {
  it('缺少可选上下文时保留分类、导入与插件公开动作', async () => {
    const wrapper = mountSidebar()
    try {
      expectNoMainNavigationTagSubtree(wrapper)
      await clickChildNavigation(wrapper, 'games', '游戏')

      const importButtons = wrapper.findAll('button[data-nav-action="batch-import"]')
      expect(importButtons).toHaveLength(1)
      const importButton = importButtons[0]
      if (!importButton) throw new Error('batch-import button not found')
      expect(importButton.attributes('aria-label')).toBe('导入')
      await importButton.trigger('click')
      expect(wrapper.emitted('batch-import')).toEqual([[]])
      expectNoLegacyTagActions(wrapper)

      const pluginButton = wrapper.get('button[data-plugin-id="plugin-category"]')
      expect(pluginButton.attributes('aria-label')).toBe('插件分类')
      await pluginButton.trigger('click')
      expect(wrapper.emitted('plugin-navigate')).toHaveLength(1)
      expect(wrapper.emitted('plugin-navigate')?.[0]?.[0]).toMatchObject({ id: 'plugin-category' })
      expect(wrapper.emitted('child-navigate')).toHaveLength(1)
      expect(wrapper.emitted('batch-import')).toEqual([[]])
      expectNoLegacyTagActions(wrapper)
      expectNoMainNavigationTagSubtree(wrapper)
    } finally {
      wrapper.unmount()
    }
  })

  it('有效系统分类上下文不进入主栏，切换或清除上下文后仍由分类按钮导航', async () => {
    const navGroups = createNavigationGroups()
    const systemContext = createTagContext({
      facets: [createFacet('rpg', '角色扮演', 24)],
    })
    const otherSystemContext = createTagContext({
      navItemId: 'videos',
      categoryId: 'videos',
      facets: [createFacet('strategy', '策略', 8)],
    })
    const systemSnapshot = snapshotInputs(navGroups, systemContext)
    const otherSnapshot = snapshotInputs(navGroups, otherSystemContext)
    const wrapper = mountSidebar({ navGroups, categoryTagContext: systemContext })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      await clickChildNavigation(wrapper, 'games', '游戏')

      await setRetiredCategoryTagContext(wrapper, navGroups, otherSystemContext)
      expectNoMainNavigationTagSubtree(wrapper)
      expectNoLegacyTagActions(wrapper)

      await setRetiredCategoryTagContext(wrapper, navGroups, null)
      expectNoMainNavigationTagSubtree(wrapper)
      expectNoLegacyTagActions(wrapper)
      expect(snapshotInputs(navGroups, systemContext)).toBe(systemSnapshot)
      expect(snapshotInputs(navGroups, otherSystemContext)).toBe(otherSnapshot)
    } finally {
      wrapper.unmount()
    }
  })

  it('旧主页 children 回退隔离重复主页项并保留可用的大类导航', async () => {
    const fallbackGroups: SidebarNavGroup[] = [{
      key: 'resources',
      title: '资源分类',
      items: [
        {
          id: 'home',
          label: '主页',
          icon: 'home',
          isActive: true,
          children: [{ id: CUSTOM_NAV_ITEM_ID, label: '我的分类', icon: 'folder', isActive: false }],
        },
        {
          id: 'home',
          label: '主页副本',
          icon: 'home',
          isActive: false,
          children: [{ id: 'videos', label: '视频', icon: 'video', isActive: false }],
        },
      ],
    }]
    const customContext = createTagContext({
      navItemId: CUSTOM_NAV_ITEM_ID,
      categoryId: CUSTOM_CATEGORY_ID,
      facets: [createFacet('indie', '独立游戏', 17)],
    })
    const inputSnapshot = snapshotInputs(fallbackGroups, customContext)
    const wrapper = mountSidebar({ navGroups: fallbackGroups, categoryTagContext: customContext })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      await clickChildNavigation(wrapper, CUSTOM_NAV_ITEM_ID, '我的分类')
      expect(snapshotInputs(fallbackGroups, customContext)).toBe(inputSnapshot)
    } finally {
      wrapper.unmount()
    }

    const secondHomeGroups: SidebarNavGroup[] = [{
      key: 'resources',
      title: '资源分类',
      items: [
        {
          id: 'home',
          label: '主页',
          icon: 'home',
          isActive: true,
          children: [{ id: 'audio', label: '声音', icon: 'audio', isActive: false }],
        },
        {
          id: 'home',
          label: '主页副本',
          icon: 'home',
          isActive: false,
          children: [{ id: CUSTOM_NAV_ITEM_ID, label: '我的分类', icon: 'folder', isActive: false }],
        },
      ],
    }]
    const secondHomeCustomContext = createTagContext({
      navItemId: CUSTOM_NAV_ITEM_ID,
      categoryId: CUSTOM_CATEGORY_ID,
      facets: [createFacet('indie', '独立游戏', 17)],
    })
    const secondHomeInputSnapshot = snapshotInputs(secondHomeGroups, secondHomeCustomContext)
    const secondHomeWrapper = mountSidebar({
      navGroups: secondHomeGroups,
      categoryTagContext: secondHomeCustomContext,
    })

    try {
      expectNoMainNavigationTagSubtree(secondHomeWrapper)
      const secondHomeCustomButtons = secondHomeWrapper.findAll('button[data-view-id]')
        .filter((candidate) => candidate.attributes('data-view-id') === CUSTOM_NAV_ITEM_ID)
      expect(secondHomeCustomButtons).toHaveLength(0)

      await clickChildNavigation(secondHomeWrapper, 'audio', '声音')
      expect(snapshotInputs(secondHomeGroups, secondHomeCustomContext)).toBe(secondHomeInputSnapshot)
      expectNoMainNavigationTagSubtree(secondHomeWrapper)
    } finally {
      secondHomeWrapper.unmount()
    }
  })

  it('直接挂载 AppNavMenu 且未提供 narrow 时仍只暴露大类导航', async () => {
    const navGroups = createNavigationGroups()
    const context = createTagContext({
      facets: [createFacet('strategy', '策略', 8)],
    })
    const inputSnapshot = snapshotInputs(navGroups, context)
    const wrapper = mountDirectMenu({ navGroups, categoryTagContext: context })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      await clickChildNavigation(wrapper, 'games', '游戏')
      expect(snapshotInputs(navGroups, context)).toBe(inputSnapshot)
    } finally {
      wrapper.unmount()
    }
  })

  it('加载、错误、重试与空状态上下文不产生主栏 Tag 子树或旧动作', async () => {
    const staleFacet = createFacet('old', '旧标签', 4)
    const navGroups = createNavigationGroups()
    const contexts = [
      createTagContext({ facets: [staleFacet], loading: true }),
      createTagContext({ facets: [staleFacet], loading: true, error: 'DATABASE_ERROR' }),
      createTagContext({ facets: [staleFacet], loading: false, error: 'DATABASE_ERROR' }),
      createTagContext({ facets: [] }),
    ]
    const snapshots = contexts.map((context) => snapshotInputs(navGroups, context))
    const initialContext = contexts[0]
    if (!initialContext) throw new Error('initial category tag context is missing')

    const inputSnapshot = snapshotInputs(navGroups, initialContext)
    const wrapper = mountSidebar({ navGroups, categoryTagContext: initialContext })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      for (const context of contexts.slice(1)) {
        await setRetiredCategoryTagContext(wrapper, navGroups, context)
        expectNoMainNavigationTagSubtree(wrapper)
        expectNoLegacyTagActions(wrapper)
      }

      await clickChildNavigation(wrapper, 'games', '游戏')
      expect(snapshotInputs(navGroups, initialContext)).toBe(inputSnapshot)
      expectNoMainNavigationTagSubtree(wrapper)
      contexts.forEach((context, index) => {
        const inputSnapshotForContext = snapshots[index]
        if (inputSnapshotForContext !== undefined) {
          expect(snapshotInputs(navGroups, context)).toBe(inputSnapshotForContext)
        }
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('恶意名称、非法计数和无效 facets 不注入主栏或生成 Tag 动作', async () => {
    const longDisplay = '超长标签'.repeat(8) + ' <img src=x onerror=alert(1)>'
    const context = createTagContext({
      facets: [
        createFacet('zero', '零计数', 0),
        createFacet('negative', '负计数', -1),
        createFacet('unsafe-count', '超出安全整数', Number.MAX_SAFE_INTEGER + 1),
        createFacet('  ', '空 canonical', 1),
        createFacet('invalid-display', 'bad\u0000tag', 1),
        createFacet('long-safe', longDisplay, 7),
      ],
    })
    const navGroups = createNavigationGroups()
    const inputSnapshot = snapshotInputs(navGroups, context)
    const wrapper = mountSidebar({ navGroups, categoryTagContext: context })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      expect(wrapper.text()).not.toContain(longDisplay)
      expect(wrapper.findAll('[onerror]')).toHaveLength(0)
      expect(wrapper.findAll('img[src="x"]')).toHaveLength(0)
      await clickChildNavigation(wrapper, 'games', '游戏')
      expect(snapshotInputs(navGroups, context)).toBe(inputSnapshot)
      expectNoMainNavigationTagSubtree(wrapper)
    } finally {
      wrapper.unmount()
    }
  })

  it('错配、消失或非资源组上下文不干扰仍可用的导航按钮', async () => {
    const noGamesGroups = createNavigationGroups(
      createResourceChildren().filter((child) => child.id !== 'games'),
    )
    const outsideResourceGroups: SidebarNavGroup[] = [{
      key: 'management',
      title: '管理',
      items: [{
        id: 'home',
        label: '主页',
        icon: 'home',
        isActive: true,
        children: [{ id: 'games', label: '游戏', icon: 'game', isActive: false }],
      }],
    }]
    const cases: Array<{
      navGroups: SidebarNavGroup[]
      context: SidebarCategoryTagContext
      target:
        | { kind: 'child'; id: string; label: string }
        | { kind: 'view'; id: string; label: string }
    }> = [
      {
        navGroups: createNavigationGroups(),
        context: createTagContext({ categoryId: 'video', navItemId: 'videos' }),
        target: { kind: 'child', id: 'games', label: '游戏' },
      },
      {
        navGroups: createNavigationGroups(),
        context: createTagContext({ categoryId: 'games', navItemId: 'audio' }),
        target: { kind: 'child', id: 'games', label: '游戏' },
      },
      {
        navGroups: createNavigationGroups(),
        context: createTagContext({
          categoryId: CUSTOM_CATEGORY_ID,
          navItemId: CUSTOM_CATEGORY_ID,
        }),
        target: { kind: 'child', id: CUSTOM_NAV_ITEM_ID, label: '我的分类' },
      },
      {
        navGroups: noGamesGroups,
        context: createTagContext(),
        target: { kind: 'child', id: 'audio', label: '声音' },
      },
      {
        navGroups: outsideResourceGroups,
        context: createTagContext(),
        target: { kind: 'view', id: 'home', label: '主页' },
      },
    ]

    for (const scenario of cases) {
      const inputSnapshot = snapshotInputs(scenario.navGroups, scenario.context)
      const wrapper = mountSidebar({
        navGroups: scenario.navGroups,
        categoryTagContext: scenario.context,
      })

      try {
        expectNoMainNavigationTagSubtree(wrapper)
        if (scenario.target.kind === 'child') {
          await clickChildNavigation(wrapper, scenario.target.id, scenario.target.label)
        } else {
          await clickViewNavigation(wrapper, scenario.target.id, scenario.target.label)
        }
        expect(snapshotInputs(scenario.navGroups, scenario.context)).toBe(inputSnapshot)
        expectNoMainNavigationTagSubtree(wrapper)
      } finally {
        wrapper.unmount()
      }
    }
  })

  it('窄栏和折叠状态不挂载 Tag，并由实际资源折叠按钮继续工作', async () => {
    const navGroups = createNavigationGroups()
    const context = createTagContext({
      facets: [createFacet('rpg', '角色扮演', 24)],
    })
    const inputSnapshot = snapshotInputs(navGroups, context)
    const wrapper = mountSidebar({
      navGroups,
      narrow: true,
      categoryTagContext: context,
    })

    try {
      expectNoMainNavigationTagSubtree(wrapper)
      await clickChildNavigation(wrapper, 'games', '游戏')

      const collapseButton = wrapper.get(
        '#app-resource-category-panel button[aria-label="收起资源分类"]',
      )
      await collapseButton.trigger('click')
      expect(wrapper.emitted('toggle-home-menu')).toEqual([[]])
      expectNoLegacyTagActions(wrapper)

      await wrapper.setProps({ narrow: false, homeMenuExpanded: false })
      expect(wrapper.find('#app-resource-category-panel').exists()).toBe(false)
      expectNoMainNavigationTagSubtree(wrapper)

      const expandButton = wrapper.get(
        'button[aria-controls="app-resource-category-panel"][aria-label="展开资源分类"]',
      )
      expect(expandButton.attributes('aria-expanded')).toBe('false')
      await expandButton.trigger('click')
      expect(wrapper.emitted('toggle-home-menu')).toEqual([[], []])
      expectNoLegacyTagActions(wrapper)
      expectNoMainNavigationTagSubtree(wrapper)
      expect(snapshotInputs(navGroups, context)).toBe(inputSnapshot)
    } finally {
      wrapper.unmount()
    }
  })
})
