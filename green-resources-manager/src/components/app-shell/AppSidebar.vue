<template>
  <nav
    id="app-primary-navigation"
    class="grm-desktop-navigation"
    :class="{
      'grm-desktop-navigation--narrow': narrow,
      'grm-desktop-navigation--categories-collapsed': !homeMenuExpanded,
    }"
    :style="sidebarStyle"
    :data-theme-pack="themeId"
    v-show="visible"
    tabindex="-1"
    aria-label="主导航"
  >
    <AppBrandMark
      class="grm-desktop-navigation__brand"
      :logo-icon="logoIcon"
      :app-title="appTitle"
      :app-subtitle="appSubtitle"
      :version="version"
      @logo-click="$emit('logo-click')"
      @logo-error="$emit('logo-error')"
    />
    <div v-if="homeMenuExpanded" class="grm-desktop-navigation__identity">
      <strong class="grm-desktop-navigation__title" :title="appTitle">{{ appTitle }}</strong>
      <span class="grm-desktop-navigation__subtitle" :title="appSubtitle">{{ appSubtitle }}</span>
    </div>
    <div class="grm-desktop-navigation__menu">
      <AppNavMenu
        :nav-groups="navGroups"
        :plugin-navigation-items="pluginNavigationItems"
        :home-menu-expanded="homeMenuExpanded"
        :theme-id="themeId"
        :narrow="narrow"
        @navigate="$emit('navigate', $event)"
        @child-navigate="$emit('child-navigate', $event)"
        @toggle-home-menu="$emit('toggle-home-menu')"
        @plugin-navigate="$emit('plugin-navigate', $event)"
        @batch-import="$emit('batch-import')"
      />
    </div>
    <div class="grm-desktop-navigation__footer">
      <div id="leftbar-audio-player" class="grm-desktop-navigation__audio" />
    <AppUserSummaryCard
      class="grm-desktop-navigation__user-summary"
      :footer-nav-items="footerNavItems"
      :version="version"
      :theme-id="themeId"
      @navigate="$emit('navigate', $event)"
    />
    </div>
  </nav>
</template>

<script setup lang="ts">
import AppBrandMark from './AppBrandMark.vue'
import AppNavMenu from './AppNavMenu.vue'
import AppUserSummaryCard from './AppUserSummaryCard.vue'
import type {
  SidebarFooterItem,
  SidebarNavChild,
  SidebarNavGroup,
  SidebarPluginNavigationItem,
} from './types'

/**
 * 真实导航壳：只组合品牌、导航菜单和底部用户摘要，接收 App.vue 的数据/显示状态，
 * 并转发具名事件。宽度规则仍由 useAppShell 派生后通过 sidebarStyle 输入。
 */
defineProps<{
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  footerNavItems: readonly SidebarFooterItem[]
  homeMenuExpanded: boolean
  themeId: string
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
  sidebarStyle: Readonly<Record<string, string>>
  narrow: boolean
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

<style scoped>
.grm-desktop-navigation {
  display: grid;
  grid-template-columns: 56px minmax(128px, 1fr);
  grid-template-rows: 56px minmax(0, 1fr) auto;
  width: 100%;
  min-width: 56px;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--bg-card, #ffffff);
  color: var(--text-primary, #1f2937);
  border-inline-end: 1px solid var(--border-color, #d7dee8);
}

.grm-desktop-navigation--categories-collapsed {
  grid-template-columns: 56px;
}

.grm-desktop-navigation__brand {
  grid-column: 1;
  grid-row: 1;
}

.grm-desktop-navigation__menu {
  grid-column: 1 / -1;
  grid-row: 2;
  min-width: 0;
  min-height: 0;
}

.grm-desktop-navigation__footer {
  grid-column: 1;
  grid-row: 3;
}

.grm-desktop-navigation__audio { display: flex; justify-content: center; width: 56px; }
.grm-desktop-navigation__audio :deep(.global-audio-player--compact) { margin: 6px 0; }

.grm-desktop-navigation__identity {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  padding: 0 12px;
  gap: 3px;
  border-bottom: 1px solid var(--border-color);
}
.grm-desktop-navigation__title {
  font-size: var(--font-size-lg, 1.125rem);
  font-weight: var(--font-weight-bold, 700);
  letter-spacing: .06em;
}
.grm-desktop-navigation__subtitle {
  font-size: .6875rem;
  color: var(--text-secondary);
}
.grm-desktop-navigation__title,
.grm-desktop-navigation__subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
