<template>
  <ul class="nav-menu">
    <!-- Round 23A-16：navGroups 分组导航（数据由 App.vue computed 生成，经 props 下发） -->
    <template v-for="group in navGroups" :key="group.key">
      <li class="nav-group-title">{{ group.title }}</li>
      <template v-for="item in group.items" :key="item.id">
        <!-- 带子菜单的项（主页：可展开/折叠资源子菜单） -->
        <li v-if="item.children" class="nav-item-wrapper">
          <div class="nav-item" :class="{ active: item.isActive }">
            <div class="nav-item-content" @click="$emit('navigate', item.id)">
              <span class="nav-icon"><AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="20" /></span>
              <span class="nav-text">{{ item.label }}</span>
            </div>
            <span
              class="nav-arrow"
              :class="{ expanded: homeMenuExpanded }"
              @click.stop="$emit('toggle-home-menu')"
            ><AdaptiveThemeIcon name="chevron-right" :theme-id="themeId" decorative size="14" /></span>
          </div>
          <ul class="nav-submenu" :class="{ expanded: homeMenuExpanded }">
            <li v-for="child in item.children" :key="child.id" class="nav-submenu-item">
              <div
                class="nav-item nav-item-child"
                :class="{ active: child.isActive }"
                @click="$emit('child-navigate', child)"
              >
                <span class="nav-icon"><AdaptiveThemeIcon :name="child.icon" :theme-id="themeId" decorative size="20" /></span>
                <span class="nav-text">{{ child.label }}</span>
              </div>
            </li>
          </ul>
        </li>
        <!-- Round 23A-16：批量导入一级入口（识别在 AppSidebar 导航子树；点击上抛 batch-import） -->
        <!-- 23B-01：键盘可达 + aria 语义（role=button / tabindex / Enter / Space），入口具明确文案与图标。 -->
        <li v-else-if="item.action === 'batch-import'" class="nav-item-wrapper">
          <div
            class="nav-item"
            role="button"
            :tabindex="0"
            :aria-label="item.label"
            @click="$emit('batch-import')"
            @keydown.enter.self="$emit('batch-import')"
            @keydown.space.self.prevent="$emit('batch-import')"
          >
            <span class="nav-icon nav-icon-import"><AdaptiveThemeIcon name="import" :theme-id="themeId" decorative size="20" /></span>
            <span class="nav-text">{{ item.label }}</span>
          </div>
        </li>
        <!-- 普通导航项 -->
        <li v-else class="nav-item-wrapper">
          <div
            class="nav-item"
            :class="{ active: item.isActive }"
            @click="$emit('navigate', item.id)"
          >
            <span class="nav-icon"><AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="20" /></span>
            <span class="nav-text">{{ item.label }}</span>
          </div>
        </li>
      </template>
    </template>
    <!-- 插件注册的导航项 -->
    <li
      v-for="navItem in pluginNavigationItems"
      :key="navItem.id"
      class="nav-item-wrapper"
    >
      <div
        class="nav-item"
        @click="$emit('plugin-navigate', navItem)"
      >
        <span class="nav-icon"><AdaptiveThemeIcon :name="navItem.icon" :theme-id="themeId" decorative size="20" /></span>
        <span class="nav-text">{{ navItem.name }}</span>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import AdaptiveThemeIcon from '../theme-icons/AdaptiveThemeIcon.vue'
import type { SidebarNavChild, SidebarNavGroup, SidebarPluginNavigationItem } from './types'

/**
 * Round 23A-16：左导航菜单（分组 / 普通项 / 带 children 的主页资源菜单 / 子项 /
 * 插件导航项 / 批量导入特殊入口）。
 *
 * 纯展示：只上抛具名、带类型事件（navigate / child-navigate / toggle-home-menu /
 * plugin-navigate / batch-import），不访问 router / IPC / 数据库 / 全局 window 事件，
 * 不直接调用 App.vue 实例方法。
 */
defineProps<{
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  /** 主页资源子菜单展开态。 */
  homeMenuExpanded: boolean
  /** 当前主题包 id（透明传给 AdaptiveThemeIcon）。 */
  themeId: string
}>()

defineEmits<{
  navigate: [viewId: string]
  'child-navigate': [child: SidebarNavChild]
  'toggle-home-menu': []
  'plugin-navigate': [item: SidebarPluginNavigationItem]
  'batch-import': []
}>()
</script>

<style>
/* Round 23A-16：导航菜单仅消费全局 sidebar.scss 的 .nav-menu / .nav-item / .nav-submenu
   等结构样式；本组件不重复定义任何视觉规则。 */
</style>
