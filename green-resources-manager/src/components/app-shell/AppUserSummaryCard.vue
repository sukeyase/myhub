<template>
  <!-- Round 23A-16：左下角用户 / 设置入口 + 版本。设计（D 基准 §5.4）要求的用户/主题
       摘要区域，若未来接入真实容量 / 等级 / 用户名 / 头像 / 主题统计，应作为真实输入下发；
       当前无真实数据，故只渲染既有真实 footerNavItems（用户 + 设置）与版本号，
       绝不出现伪造的容量 / 等级 / 用户名 / 头像 / 主题统计。 -->
  <div class="nav-footer">
    <div
      v-for="item in footerNavItems"
      :key="item.id"
      :class="['nav-item', { active: item.isActive }]"
      @click="$emit('navigate', item.id)"
    >
      <span class="nav-icon"><AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="20" /></span>
      <span class="nav-text">{{ item.label }}</span>
    </div>
    <p class="version">v{{ version }}</p>
  </div>
</template>

<script setup lang="ts">
import AdaptiveThemeIcon from '../theme-icons/AdaptiveThemeIcon.vue'
import type { SidebarFooterItem } from './types'

/**
 * Round 23A-16：左导航左下角用户 / 设置入口与版本信息。
 *
 * 只消费 App.vue 下发的真实 footerNavItems 与版本，点击上抛 navigate。
 * 不访问 router / IPC / 数据库 / 全局 window 事件，不伪造任何容量 / 等级 / 用户名 /
 * 头像 / 主题统计数据（无真实数据时保持既有真实文本）。
 */
defineProps<{
  footerNavItems: readonly SidebarFooterItem[]
  version: string
  /** 当前主题包 id（透明传给 AdaptiveThemeIcon）。 */
  themeId: string
}>()

defineEmits<{
  navigate: [viewId: string]
}>()
</script>

<style>
/* Round 23A-16：底部区域仅消费全局 sidebar.scss 的 .nav-footer / .nav-item / .version 样式；
   本组件不重复定义任何视觉规则。 */
</style>
