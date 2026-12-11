<template>
  <header
    class="app-page-header"
    :class="{ 'app-page-header--scene-readable': sceneReadable, 'app-page-header--page': layout === 'page' }"
  >
    <div class="app-page-header__leading">
      <AppIcon
        v-if="icon"
        :name="icon"
        decorative
        size="24"
        class="app-page-header__icon"
      />
      <div class="app-page-header__text">
        <h1 class="app-page-header__title">
          <span class="app-page-header__title-text">{{ title }}</span>
        </h1>
        <p v-if="description" class="app-page-header__desc">
          <span class="app-page-header__desc-text">{{ description }}</span>
        </p>
      </div>
    </div>
    <div v-if="$slots.actions" class="app-page-header__actions">
      <slot name="actions"></slot>
    </div>
  </header>
</template>

<script lang="ts">
/**
 * AppPageHeader — 主题无关的页面标题区
 *
 * - title / description / 左侧可选图标 + 右侧 actions 插槽；不绑定任何页面业务。
 * - 窄窗口自动换行：flex-wrap + overflow-wrap，长文案在高 DPI / 字体缩放下不截断。
 * - title / description 用文本插值渲染，不把任意字符串当作 HTML/SVG 输出。
 * - 样式只引用设计令牌（tokens.css）。
 */
import { defineComponent, type PropType } from 'vue'
import AppIcon from './AppIcon.vue'

export default defineComponent({
  name: 'AppPageHeader',
  components: { AppIcon },
  props: {
    layout: { type: String as PropType<'default' | 'page'>, default: 'default' },
    /** 页面标题（文本插值渲染，安全） */
    title: { type: String, required: true },
    /** 可选描述 */
    description: { type: String, default: '' },
    /** 左侧可选图标（受信 AppIcon 键） */
    icon: { type: String, default: '' },
    /** 仅在内置场景背景中为标题文字增加局部可读底 */
    sceneReadable: { type: Boolean, default: false },
  },
})
</script>

<style scoped>
.app-page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  margin-bottom: var(--spacing-md);
  min-width: 0;
}

.app-page-header--page {
  flex: 0 0 auto;
  margin-bottom: 0;
  padding-block: var(--page-header-padding-top, 16px) var(--page-header-padding-bottom, 12px);
  gap: var(--page-toolbar-gap, 8px);
}

.app-page-header--page :is(.app-page-header__leading, .app-page-header__actions) {
  gap: var(--page-toolbar-gap, 8px);
}

.app-page-header__leading {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-sm);
  min-width: 0;
  flex: 1 1 auto;
}

.app-page-header__icon {
  color: var(--color-primary);
  flex-shrink: 0;
  margin-top: 2px;
}

.app-page-header__text {
  min-width: 0;
  flex: 1 1 auto;
}

.app-page-header__title {
  margin: 0;
  font-family: var(--font-family-display, var(--font-family-base));
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
  letter-spacing: var(--letter-spacing-title);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.app-page-header__desc {
  margin: var(--spacing-xs) 0 0;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.app-page-header__actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex: 0 1 auto;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
}

:root[data-surface-material="frosted"][data-theme="b"][data-background-source="theme"] .app-page-header--scene-readable .app-page-header__title-text,
:root[data-surface-material="frosted"][data-theme="b"][data-background-source="theme"] .app-page-header--scene-readable .app-page-header__desc-text {
  background: var(--bg-card);
  border-radius: var(--radius-sm);
  box-shadow: 0 0 0 2px var(--bg-card);
}

:root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .app-page-header--scene-readable :is(.app-page-header__title-text, .app-page-header__desc-text),
:root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .app-page-header--scene-readable :is(.app-page-header__title-text, .app-page-header__desc-text) {
  background: transparent;
  border-radius: 0;
  box-shadow: none;
}
</style>
