<template>
  <div class="home-workspace-shell">
    <!--
      第23阶段 H1｜首页工作区外壳（三栏骨架接入）

      结构契约（PLAN-041 §2/§8，ACCEPT-041 通过）：
      - 无 #left 插槽：首页不渲染左筛选轨，也不渲染左折叠按钮
        （AdaptiveWorkspaceShell 对无 left 插槽的 toggle 有 v-if 守卫；left-open 恒 false）。
      - #header：AppPageHeader（页面标题由首页自渲染，主题无关）。
      - #main：首页中央内容（由 HomeView 注入）。
      - #right：ResourceContextPanel 右上下文栏；右栏开关只由 useWorkspacePanels
        （HomeView 注入）管理，本壳层只做单向透传。
      - 未选中资源（H1 阶段尚无选中态）时右栏显示稳定引导态，不显示批量导入分类器；
        批量导入流程永不常驻右栏（PLAN-041 §5/§6）。
      - H4/H5 通过 #right-content 插槽替换引导态为真实详情内容；H1 只完成结构接入。
    -->
    <AdaptiveWorkspaceShell
      class="home-workspace-shell__workspace"
      :left-open="false"
      :right-open="rightOpen"
      :layout-pressure="layoutPressure"
      :overlay-close-rail="true"
      @update:host-width="emit('update:host-width', $event)"
      @viewport-mode="emit('viewport-mode', $event)"
      :right-label="$t('home.workspaceRightLabel')"
      @update:right-open="handleRightToggle"
    >
      <template #header>
        <AppPageHeader
          :title="$t('views.home.name')"
          :description="$t('views.home.description')"
          icon="home"
        >
          <template v-if="$slots['header-actions']" #actions>
            <slot name="header-actions" />
          </template>
        </AppPageHeader>
      </template>

      <template #main>
        <slot name="main" />
      </template>

      <template #right>
        <ResourceContextPanel
          class="home-workspace-shell__context"
          :title="$t('home.workspaceRightTitle')"
          :aria-label="$t('home.workspaceRightLabel')"
        >
          <template #actions>
            <button
              type="button"
              class="home-workspace-shell__close"
              :aria-label="$t('home.workspaceRightClose')"
              :title="$t('home.workspaceRightClose')"
              data-testid="home-workspace-right-close"
              @click="emit('close')"
            >
              <AppIcon name="close" decorative size="18" />
            </button>
          </template>
          <slot name="right-content">
            <!-- 稳定引导态：无假数据；H5 接入 useDetailPanelState 选中联动后替换为详情内容 -->
            <div class="home-workspace-shell__guide">
              <AppIcon name="eye" decorative size="36" />
              <p class="home-workspace-shell__guide-text">{{ $t('home.workspaceRightGuide') }}</p>
            </div>
          </slot>
        </ResourceContextPanel>
      </template>
    </AdaptiveWorkspaceShell>
  </div>
</template>

<script setup lang="ts">
import AdaptiveWorkspaceShell from '../ui-shell/AdaptiveWorkspaceShell.vue'
import ResourceContextPanel from '../library-shell/ResourceContextPanel.vue'
import AppPageHeader from '../common/AppPageHeader.vue'
import AppIcon from '../common/AppIcon.vue'

defineProps<{
  rightOpen: boolean
  layoutPressure?: boolean
}>()

const emit = defineEmits<{
  'update:rightOpen': [open: boolean]
  'update:host-width': [width: number]
  'viewport-mode': [mode: 'desktop' | 'tablet' | 'compact']
  // 右栏内部关闭按钮：只发出关闭意图，由 HomeView 的统一 closeHomeContext 处理；本壳层不清理选择状态。
  close: []
}>()

// 右栏开关只由 useWorkspacePanels 管理（HomeView 注入）；本壳层单向透传。
// 关闭语义（toggle/ESC/遮罩 → update:rightOpen=false）与“关闭详情”的单一契约
// 在 H5 与 useDetailPanelState 接线，H1 阶段右栏仅承载稳定引导态。
function handleRightToggle(open: boolean) {
  emit('update:rightOpen', open)
}
</script>

<style scoped>
.home-workspace-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.home-workspace-shell__workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

/* 首页页头局部层级：不改全局 AppPageHeader，避免标题占满主区。 */
.home-workspace-shell :deep(.app-page-header) {
  margin-bottom: 0;
  padding: var(--spacing-sm) var(--spacing-lg);
}

.home-workspace-shell :deep(.app-page-header__title) {
  font-size: var(--font-size-2xl);
  line-height: var(--line-height-tight);
  letter-spacing: var(--letter-spacing-title);
}

.home-workspace-shell :deep(.app-page-header__desc) {
  max-width: 42rem;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

/* 右栏引导态：稳定占位，不伪造容量/数据（PLAN-041 §5 未选中资源语义） */
.home-workspace-shell__guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-2xl) var(--spacing-lg);
  text-align: center;
  color: var(--text-tertiary);
  user-select: none;
}

.home-workspace-shell__guide-text {
  margin: 0;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

/* 右栏内部关闭按钮（只服务右栏关闭；点击只发出关闭意图，由 HomeView 统一 closeHomeContext 处理） */
.home-workspace-shell__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.home-workspace-shell__close:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-workspace-shell__close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
