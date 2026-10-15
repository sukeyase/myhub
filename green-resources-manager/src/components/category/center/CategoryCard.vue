<template>
  <!--
    Round 23C 批 3｜系统分类横向媒体入口卡。

    契约（设计 v4 §7 / §11.1 / 批 3）：
    - 卡片本身仅选择分类并显示右侧上下文；显式“进入资源”按钮单独导航。
    - 字段：受信图标、名称、非空简介、真实资源数量（null=未知时稳定占位，绝不显示随机数或伪 0）、
      kind 徽标 + 隐藏徽标、受信色条、进入主动作、低频“更多”菜单。
    - 隐藏分类：隐藏徽标 + 适度降低透明度，仍保持可读、可聚焦、可操作。
    - 动作区与“更多”菜单 @click.stop，避免动作点击冒泡到卡片选择。
  -->
  <article
    class="category-card category-card--system"
    :class="{
      'category-card-hidden': category.isHidden,
      'category-card--selected': selected,
    }"
    data-kind="system"
    @click="selectCategory"
  >
    <!-- Native selection is a sibling of entry/menu actions, never their interactive ancestor.
         The transparent hit area leaves the existing content geometry unchanged. -->
    <button
      ref="selectionButton"
      type="button"
      class="category-card-select"
      :aria-label="category.displayName"
      :aria-pressed="selected ? 'true' : 'false'"
      data-testid="category-select-action"
    />
    <span v-if="category.color" class="category-card-colorbar" :style="{ background: category.color }" aria-hidden="true"></span>
    <div class="category-card-main">
      <div v-if="cardStyle === 'illustrated' && category.kind === 'system'" class="category-card-art-strip" aria-hidden="true">
        <CategoryArtwork :type="category.id" :icon="category.icon || ''" />
      </div>
      <div class="category-card-head">
        <span v-if="cardStyle !== 'illustrated' || category.kind !== 'system'" class="category-card-icon" aria-hidden="true">
          <CategoryGlyph :name="category.icon || ''" :size="28" decorative />
        </span>
        <span class="category-card-name" :title="category.displayName">{{ category.displayName }}</span>
        <span class="category-card-badge category-card-badge--kind">{{ kindBadge }}</span>
        <span v-if="category.isHidden" class="category-card-badge category-card-badge--hidden">{{ hiddenBadgeLabel }}</span>
      </div>
      <p v-if="category.description" class="category-card-desc" :title="category.description">{{ category.description }}</p>
      <p
        v-if="parentPath"
        class="category-card-parent-path"
        :title="parentPath"
        data-testid="category-parent-path"
      >{{ parentPath }}</p>
      <div class="category-card-footer">
        <p
          class="category-card-count"
          :class="{ 'category-card-count--unknown': count === null }"
          :data-count-unknown="count === null ? 'true' : 'false'"
          :title="countTooltip"
        >{{ countLabel }}</p>
        <div class="category-card-actions" @click.stop>
          <button
            type="button"
            class="category-action-btn category-action-enter"
            :aria-label="enterLabel + ' ' + category.displayName"
            data-testid="category-enter-action"
            @click="emit('enter')"
          >
            <span>{{ enterLabel }}</span>
            <AppIcon name="chevron-right" decorative :size="16" />
          </button>
          <CategoryMoreMenu
            icon-only
            :actions="actions"
            :more-text="menuMoreText"
            :menu-label="menuLabel"
            :trigger-aria-label="menuTriggerAria"
          />
        </div>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '../../common/AppIcon.vue'
import CategoryGlyph from './CategoryGlyph.vue'
import CategoryArtwork from './CategoryArtwork.vue'
import { useCategoryCardStyle } from '../../../composables/useAppearance'
import CategoryMoreMenu from './CategoryMoreMenu.vue'
import type { CategoryRecord } from '../../../types/category'
import type { CategoryMenuAction } from './categoryMenu'

withDefaults(defineProps<{
  /** 持续选中态由页面的右栏上下文owner派生。 */
  selected?: boolean
  category: CategoryRecord
  /** 真实资源数量；null = 未知（稳定占位，绝不猜 0）。 */
  count: number | null
  /** 已本地化的数量标签（未知时用占位文案；0 与正数照常）。 */
  countLabel: string
  /** 数量 tooltip（区分系统/自定义口径）。 */
  countTooltip: string
  /** kind 徽标（系统/自定义）。 */
  kindBadge: string
  /** 隐藏徽标文案。 */
  hiddenBadgeLabel: string
  /** 进入主动作文案。 */
  enterLabel: string
  /** 搜索命中时的父路径（根 → 直接父）；null/空 = 不显示（根分类或链路损坏降级）。 */
  parentPath?: string | null
  /** “更多”菜单动作（权限矩阵由页面按 kind 构建）。 */
  actions: CategoryMenuAction[]
  /** 菜单触发按钮文案（如“更多”）。 */
  menuMoreText: string
  /** 菜单角色 aria-label。 */
  menuLabel: string
  /** 触发按钮可访问名（含分类名）。 */
  menuTriggerAria: string
}>(), {
  selected: false,
})

const emit = defineEmits<{ enter: []; select: [] }>()
const cardStyle = useCategoryCardStyle()
const selectionButton = ref<HTMLButtonElement | null>(null)
function selectCategory() {
  // Clicking card text uses the same focus/selection target as native keyboard activation.
  selectionButton.value?.focus({ preventScroll: true })
  emit('select')
}
</script>

<style scoped>
/* 系统分类横向媒体入口卡；保留安全操作高度，内容超出基准时自然增高。 */
.category-card--system {
  display: flex;
  inline-size: 100%;
  max-inline-size: none;
  box-sizing: border-box;
  justify-self: stretch;
  min-block-size: 10rem;
  align-self: stretch;
}

/* 通用卡片（与 CategoryRow 视觉同构，仅布局不同） */
.category-card {
  position: relative;
  display: flex;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 80%, transparent);
  border-radius: var(--radius-xl);
  overflow: hidden;
  cursor: pointer;
  background: var(--bg-card);
}

.category-card:has(.category-card-select:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.category-card-select {
  position: absolute;
  inset: 0;
  padding: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
}

.category-card-select:focus-visible {
  outline: none; /* The card supplies the unclipped outer focus ring. */
}

.category-card:hover {
  border-color: var(--border-color-strong);
}

.category-card:active {
  background: var(--bg-input-hover);
}

.category-card-hidden {
  border-style: dashed;
  border-color: var(--border-color-strong);
}

/* 右栏上下文的持续投影优先于 hover/active；focus-visible 轮廓仍保留。 */
.category-card.category-card--selected,
.category-card.category-card--selected:hover,
.category-card.category-card--selected:active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.category-card-colorbar {
  width: 4px;
  flex: none;
}

.category-card-main {
  position: relative; /* Keep text tooltips and sibling actions above the selection hit area. */
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  padding: 1rem;
  gap: 0.625rem;
  min-width: 0;
}

.category-card-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  min-width: 0;
}

.category-card-icon {
  display: inline-flex;
  flex: 0 0 2.5rem;
  width: 2.5rem;
  height: 2.5rem;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: transparent;
}

.category-card-name {
  min-width: 0;
  flex: 1 1 4rem;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-tight);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.category-card-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.125rem 0.375rem;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--bg-input-hover);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
}

.category-card-badge--kind {
  background: transparent;
  padding-inline: 0;
}

.category-card-badge--hidden {
  border-style: dashed;
  border-color: var(--border-color-strong);
}

.category-card-desc {
  min-width: 0;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.category-card-count {
  min-width: 0;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.category-card-count--unknown {
  color: var(--text-tertiary);
}

/* 批 4：搜索命中非根分类时的父路径（根 → 直接父）；弱化展示，不与名称争夺层级。 */
.category-card-parent-path {
  min-width: 0;
  margin: var(--spacing-xs) 0 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.category-card-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

.category-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.375rem 0.75rem;
  margin-top: auto;
}

.category-card-actions {
  margin-inline-start: auto;
  gap: 0.375rem;
}

/* Content leads; the explicit entry is a quiet, readable action. */
.category-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs) 0.875rem;
  border: 1px solid transparent;
  border-radius: var(--radius-lg);
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  text-align: center;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--duration-fast) var(--ease-out), color var(--duration-fast) var(--ease-out);
}

.category-action-enter {
  background: transparent;
  color: var(--color-primary);
}

.category-action-enter:hover:not(:disabled) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.category-action-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.category-action-btn:active:not(:disabled) {
  transform: translateY(1px);
}

/* A separate picture strip, never a busy image behind names or actions.
   Contain preserves faces in both square art and landscape theme covers. */
.category-card-art-strip {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 104px;
  height: 104px;
  margin: -1rem -1rem 0;
  padding: 0.375rem;
  box-sizing: border-box;
  background: color-mix(in srgb, var(--bg-card) 24%, transparent);
  border-block-end: 1px solid var(--surface-border-color, var(--border-color));
  pointer-events: none;
}
</style>
