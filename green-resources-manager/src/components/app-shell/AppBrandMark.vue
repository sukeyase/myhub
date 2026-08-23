<template>
  <div class="sidebar-header">
    <img
      :src="logoIcon"
      alt="Butter Manager"
      class="sidebar-logo"
      @click="$emit('logo-click')"
      @error="$emit('logo-error')"
    >
    <h1>{{ appTitle }}</h1>
    <p>{{ appSubtitle }}</p>
    <p class="version">v{{ version }}</p>
  </div>
</template>

<script setup lang="ts">
/**
 * Round 23A-16：App 壳层左侧品牌标识区。
 *
 * 消费 App.vue 已经解析的 logo / 标题 / 副标题 / 版本输入，并上抛 logo 点击与
 * 加载失败事件。主题 App mark 的可信解析与回退决策全部留在 App.vue（logoIcon 输入
 * 已包含回退链结果），本组件不复制任何主题资产解析逻辑、不访问 router / IPC / 数据库。
 */
defineProps<{
  /** 已解析的 logo / App mark 资源地址（App.vue logoIcon computed 输出）。 */
  logoIcon: string
  /** 应用标题（App.vue customAppTitle || $t('app.appTitle')）。 */
  appTitle: string
  /** 应用副标题（App.vue customAppSubtitle || $t('app.appSubtitle')）。 */
  appSubtitle: string
  /** 版本号。 */
  version: string
}>()

defineEmits<{
  /** logo 被点击（App.vue 继续处理解锁音效 / 图标切换 / 成就）。 */
  'logo-click': []
  /** logo 资源加载失败（App.vue 标记 themeAppMarkFailed 回退既有产品标识）。 */
  'logo-error': []
}>()
</script>

<style>
/* Round 23A-16：品牌区仅消费全局 sidebar.scss 的 .sidebar-header 样式；
   本组件不重复定义任何视觉规则，避免与全局文件双份维护。 */
</style>
