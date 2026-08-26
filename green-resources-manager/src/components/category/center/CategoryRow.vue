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
      <span class="category-card-icon category-row__icon" aria-hidden="true">
        <AppIcon :name="resolveIconKey(category.icon || '')" decorative :size="22" />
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
          class="category-action-btn category-action-enter"
          :aria-label="enterLabel + ' ' + category.displayName"
          data-testid="category-enter-action"
          @click="emit('enter')"
        >
          <AppIcon name="chevron-right" decorative :size="14" /> {{ enterLabel }}
        </button>
        <CategoryMoreMenu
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
import CategoryMoreMenu from './CategoryMoreMenu.vue'
import { resolveIconKey } from '../../../utils/iconRegistry'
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
</script>

<style scoped>
/* 自定义分类行：纵向行布局（与系统横向卡同构字段，仅排版为行）。 */
.category-card--custom {
  display: flex;
}

.category-row-main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  min-width: 0;
}

.category-row__icon {
  flex-shrink: 0;
}

.category-row__body {
  flex: 1;
  min-width: 0;
}

.category-row__actions {
  flex: 0 0 auto;
  margin-top: 0;
}

/* 通用卡片（与 CategoryCard 视觉同构，仅布局不同） */
.category-card {
  position: relative;
  border: 1px solid rgba(128, 128, 128, 0.3);
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  background: var(--card-bg, rgba(255, 255, 255, 0.6));
}

.category-card:focus-visible {
  outline: 2px solid var(--primary-color, #3b82f6);
  outline-offset: 2px;
}

.category-card-hidden {
  opacity: 0.6;
}

.category-card-colorbar {
  width: 4px;
  flex: none;
}

.category-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.category-card-icon {
  font-size: 18px;
  display: inline-flex;
}

.category-card-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-card-badge {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.18);
}

.category-card-badge--hidden {
  background: rgba(107, 114, 128, 0.35);
}

.category-card-desc {
  margin: 4px 0 0;
  font-size: 12px;
  opacity: 0.75;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-card-count {
  margin: 4px 0 0;
  font-size: 12px;
  opacity: 0.8;
}

.category-card-count--unknown {
  color: var(--text-secondary);
}

/* 批 4：搜索命中非根分类时的父路径（根 → 直接父）；弱化展示，不与名称争夺层级。 */
.category-card-parent-path {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}

.category-action-btn {
  padding: 2px 8px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.category-action-btn:hover {
  background: rgba(128, 128, 128, 0.12);
}

.category-action-enter {
  color: var(--color-primary, #3b82f6);
  border-color: var(--color-primary, #3b82f6);
}
</style>
