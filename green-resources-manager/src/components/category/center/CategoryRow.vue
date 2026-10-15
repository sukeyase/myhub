<template>
  <!--
    Round 23C 批 3｜自定义分类行。

    契约（设计 v4 §8 / §11.1 / 批 3）：与收藏馆目标一致的纵向分类行——
    左侧图标/名称/真实数量 + kind 徽标 + 隐藏徽标；非空简介；受信色条；
    进入主动作 + 低频“更多”菜单。整行可点击进入 + 显式“进入资源”按钮。
    隐藏分类：隐藏徽标 + 降低透明度，仍可读可聚焦。
  -->
  <article
    class="category-card category-card--custom"
    :class="{ 'category-card-hidden': category.isHidden }"
    :aria-label="category.displayName"
    data-kind="custom"
    role="button"
    tabindex="0"
    @click="emit('enter')"
    @keydown.enter.self="emit('enter')"
  >
    <span v-if="category.color" class="category-card-colorbar" :style="{ background: category.color }" aria-hidden="true"></span>
    <div class="category-row-main">
      <span class="category-card-icon category-row__icon" :class="{ 'category-card-icon--illustrated': cardStyle === 'illustrated' && category.kind === 'system' }" aria-hidden="true">
        <CategoryArtwork v-if="cardStyle === 'illustrated' && category.kind === 'system'" :type="category.id" :icon="category.icon || ''" />
        <CategoryGlyph v-else :name="category.icon || ''" :size="24" decorative />
      </span>
      <div class="category-row__body">
        <div class="category-card-head">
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
        <p
          class="category-card-count"
          :class="{ 'category-card-count--unknown': count === null }"
          :data-count-unknown="count === null ? 'true' : 'false'"
          :title="countTooltip"
        >{{ countLabel }}</p>
      </div>
      <div class="category-card-actions category-row__actions" @click.stop>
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
  </article>
</template>

<script setup lang="ts">
import AppIcon from '../../common/AppIcon.vue'
import CategoryGlyph from './CategoryGlyph.vue'
import CategoryArtwork from './CategoryArtwork.vue'
import { useCategoryCardStyle } from '../../../composables/useAppearance'
import CategoryMoreMenu from './CategoryMoreMenu.vue'
import type { CategoryRecord } from '../../../types/category'
import type { CategoryMenuAction } from './categoryMenu'

defineProps<{
  category: CategoryRecord
  count: number | null
  countLabel: string
  countTooltip: string
  kindBadge: string
  hiddenBadgeLabel: string
  enterLabel: string
  /** 搜索命中时的父路径（根 → 直接父）；null/空 = 不显示（根分类或链路损坏降级）。 */
  parentPath?: string | null
  actions: CategoryMenuAction[]
  menuMoreText: string
  menuLabel: string
  menuTriggerAria: string
}>()

const emit = defineEmits<{ enter: [] }>()
const cardStyle = useCategoryCardStyle()
</script>

<style scoped>
/* 自定义分类行：纵向行布局（与系统横向卡同构字段，仅排版为行）。 */
.category-card--custom {
  display: flex;
}

.category-row-main {
  flex: 1 1 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
  min-width: 0;
}

.category-row__icon {
  flex: 0 0 auto;
}

.category-row__body {
  flex: 1 1 12rem;
  min-width: 0;
}

.category-row__actions {
  flex: 1 1 10rem;
  min-width: 0;
  justify-content: flex-end;
  margin-inline-start: auto;
  margin-top: 0;
}

/* 通用卡片（与 CategoryCard 视觉同构，仅布局不同） */
.category-card {
  position: relative;
  display: flex;
  min-width: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  overflow: hidden;
  cursor: pointer;
  background: var(--bg-card);
}

.category-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.category-card-hidden {
  border-style: dashed;
  border-color: var(--border-color-strong);
}

.category-card-colorbar {
  width: 4px;
  flex: none;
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
  flex: 0 0 auto;
  align-items: center;
}

.category-card-name {
  min-width: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-tight);
  overflow-wrap: anywhere;
}

.category-card-badge {
  display: inline-flex;
  align-items: center;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-pill);
  background: var(--bg-input-hover);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
}

.category-card-badge--hidden {
  border-style: dashed;
}

.category-card-desc {
  min-width: 0;
  margin: var(--spacing-xs) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.category-card-count {
  min-width: 0;
  margin: var(--spacing-md) 0 0;
  padding-top: var(--spacing-sm);
  border-top: 1px solid var(--border-color);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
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

.category-card-icon--illustrated {
  flex: 0 0 4rem;
  width: 4rem;
  height: 2.75rem;
}
</style>
