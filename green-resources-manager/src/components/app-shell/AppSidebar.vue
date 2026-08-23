<template>
  <nav
    id="app-primary-navigation"
    class="sidebar"
    :class="{ 'sidebar-narrow': narrow }"
    :style="sidebarStyle"
    v-show="visible"
  >
    <AppBrandMark
      :logo-icon="logoIcon"
      :app-title="appTitle"
      :app-subtitle="appSubtitle"
      :version="version"
      @logo-click="$emit('logo-click')"
      @logo-error="$emit('logo-error')"
    />
    <AppNavMenu
      :nav-groups="navGroups"
      :plugin-navigation-items="pluginNavigationItems"
      :home-menu-expanded="homeMenuExpanded"
      :theme-id="themeId"
      @navigate="$emit('navigate', $event)"
      @child-navigate="$emit('child-navigate', $event)"
      @toggle-home-menu="$emit('toggle-home-menu')"
      @plugin-navigate="$emit('plugin-navigate', $event)"
      @batch-import="$emit('batch-import')"
    />
    <AppUserSummaryCard
      :footer-nav-items="footerNavItems"
      :version="version"
      :theme-id="themeId"
      @navigate="$emit('navigate', $event)"
    />
  </nav>
</template>

<script setup lang="ts">
import AppBrandMark from './AppBrandMark.vue'
import AppNavMenu from './AppNavMenu.vue'
import AppUserSummaryCard from './AppUserSummaryCard.vue'
import type { SidebarFooterItem, SidebarNavChild, SidebarNavGroup, SidebarPluginNavigationItem } from './types'

/**
 * Round 23A-16：左导航整体结构壳层组件。
 *
 * 组合 AppBrandMark + AppNavMenu + AppUserSummaryCard，接收 App.vue 提供的真实导航
 * 数据与显示状态（navGroups / footerNavItems / pluginNavigationItems / 展开态 /
 * 主题包 / 品牌 / 宽度 / 窄栏 / 可见性），并以具名、带类型事件向上转发用户操作。
 *
 * 不访问 router / Electron IPC / 数据库 / 文件系统 / 全局 window 事件；不直接调用
 * App.vue 实例方法。
 */
defineProps<{
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  footerNavItems: readonly SidebarFooterItem[]
  /** 主页资源子菜单展开态。 */
  homeMenuExpanded: boolean
  /** 当前主题包 id。 */
  themeId: string
  /** 已解析的品牌 / App mark 资源地址。 */
  logoIcon: string
  /** 应用标题。 */
  appTitle: string
  /** 应用副标题。 */
  appSubtitle: string
  /** 版本号。 */
  version: string
  /** App.vue 委托 useAppShell 派生的侧边栏宽度样式。 */
  sidebarStyle: Readonly<Record<string, string>>
  /** sidebarWidth < 200 时触发 sidebar-narrow。 */
  narrow: boolean
  /** 显示边界：!isLoading && activeTabIsHome && shell.state.sidebarVisible。 */
  visible: boolean
}>()

defineEmits<{
  navigate: [viewId: string]
  'child-navigate': [child: SidebarNavChild]
  'toggle-home-menu': []
  'plugin-navigate': [item: SidebarPluginNavigationItem]
  'batch-import': []
  'logo-click': []
  'logo-error': []
}>()
</script>

<style>
/* Round 23A-16：壳层仅消费全局 sidebar.scss 的 .sidebar / .sidebar-header / .nav-menu /
   .nav-footer 等结构样式；本组件不重复定义任何视觉规则。 */
</style>
