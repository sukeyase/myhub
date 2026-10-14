<template>
  <div class="category-center-workspace">
    <!--
      Round 23C 批 2｜分类中心工作区薄壳。

      结构契约（对照 23-category-center-collection-gallery-architecture-design.md §9/§10）：
      - 三栏薄壳；左栏由壳层能力决定——本页不渲染左导航（无 #left 插槽，left-open 恒 false），
        不复制 App 全局导航。
      - #header：页面自绘 AppPageHeader（页面只拥有一个标题，无双页头）。
      - #toolbar：工具行布局槽位——范围切换【批 4】、搜索【批 4】、新建分类（本批可用）。
        范围与搜索在本阶段仅为槽位占位（aria-disabled、非交互），不伪装为已完成能力。
      - #main：中央分类内容（现有分类网格与全部操作能力原样保留）。
      - #right：ResourceContextPanel；本阶段未选中分类时只提供稳定、明确的引导态，
        不显示虚假分类详情；【批 7】起经 #right-content 替换为真实分类上下文。
    -->
    <AdaptiveWorkspaceShell
      class="category-center-workspace__shell"
      :left-open="false"
      :right-open="rightOpen"
      :overlay-close-rail="true"
      :right-label="rightLabel"
      @update:right-open="emit('update:rightOpen', $event)"
    >
      <template #header>
        <slot name="header" />
        <div class="category-center-workspace__toolbar" role="toolbar" :aria-label="toolbarLabel">
          <slot name="toolbar" />
        </div>
      </template>

      <template #main>
        <slot name="main" />
      </template>

      <template #right>
        <ResourceContextPanel
          class="category-center-workspace__context"
          :title="rightTitle"
          :aria-label="rightLabel"
        >
          <template #footer>
            <button
              type="button"
              class="category-center-workspace__close"
              :aria-label="rightCloseLabel"
              :title="rightCloseLabel"
              data-testid="category-workspace-right-close"
              @click="emit('close')"
            >
              <AppIcon name="close" decorative size="18" />
            </button>
          </template>
          <slot name="right-content">
            <!-- 稳定引导态：未选中分类阶段不伪造任何分类详情（批 7 起替换为真实上下文） -->
            <div class="category-center-workspace__guide" data-testid="category-workspace-right-guide">
              <AppIcon name="folder" decorative size="36" />
              <p class="category-center-workspace__guide-text">{{ rightGuide }}</p>
            </div>
          </slot>
        </ResourceContextPanel>
      </template>
    </AdaptiveWorkspaceShell>
  </div>
</template>

<script setup lang="ts">
import AdaptiveWorkspaceShell from '../../ui-shell/AdaptiveWorkspaceShell.vue'
import ResourceContextPanel from '../../library-shell/ResourceContextPanel.vue'
import AppIcon from '../../common/AppIcon.vue'

defineProps<{
  /** 右栏是否打开（由页面经 useWorkspacePanels 注入）。 */
  rightOpen: boolean
  rightLabel: string
  rightTitle: string
  rightGuide: string
  rightCloseLabel: string
  toolbarLabel: string
}>()

const emit = defineEmits<{
  'update:rightOpen': [open: boolean]
  // 右栏内部关闭按钮：只发出关闭意图，由页面统一处理；本壳层不清理任何选择/数据状态。
  close: []
}>()
</script>

<style scoped>
.category-center-workspace {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.category-center-workspace__shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

/* 工具行：页面标题下方的一排控制按钮-槽位。范围/搜索为后续批次（批 4）槽位占位。 */
.category-center-workspace__toolbar {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  margin: 0;
  min-width: 0;
}

/* 右栏引导态：稳定占位，不伪造容量/详情/数据（对照 HomeWorkspaceShell 先例）。 */
.category-center-workspace__guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-2xl) var(--spacing-lg);
  text-align: center;
  color: var(--text-tertiary);
  user-select: none;
}

.category-center-workspace__guide-text {
  margin: 0;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-relaxed);
  overflow-wrap: anywhere;
}

/* 右栏内部关闭按钮（只发出关闭意图，由页面统一处理）。 */
.category-center-workspace__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.category-center-workspace__context :deep(.resource-context-panel__footer) {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex: 0 0 auto;
  min-height: 2.75rem;
  padding-block-start: var(--spacing-sm);
  padding-inline: var(--spacing-xs);
  border-block-start: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  backdrop-filter: blur(0.75rem);
}

.category-center-workspace__close:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.category-center-workspace__close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 右侧分类上下文使用三段式 panel：header/footer 不滚动，内容单独滚动。
 * close 继续保留当前 footer emit，不改 rightOpen 或分类选择 owner。 */
.category-center-workspace__context.resource-context-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  border: 0;
  border-radius: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
}

.category-center-workspace__context :deep(.resource-context-panel__header) {
  flex: 0 0 auto;
  min-height: 2.75rem;
  align-items: center;
}

.category-center-workspace__context :deep(.resource-context-panel__content) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
/* Overlay chrome already supplies the accessible drawer title. */
.category-center-workspace__shell :deep(.adaptive-workspace-shell__panel--overlay .resource-context-panel__header) {
  display: none;
}
</style>
