<template>
  <!-- Icon-led system entry: one centered visual, a subordinate name, then quiet metadata/actions.
       Selection and entry remain separate native controls. -->
  <article
    class="category-card category-card--system"
    :class="{
      'category-card-hidden': category.isHidden,
      'category-card--selected': selected,
      'category-card--illustrated': cardStyle === 'illustrated' && category.kind === 'system',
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
      :aria-description="category.description || undefined"
      :aria-pressed="selected ? 'true' : 'false'"
      data-testid="category-select-action"
    />
    <span v-if="category.color" class="category-card-colorbar" :style="{ background: category.color }" aria-hidden="true"></span>
    <div class="category-card-main">
      <div class="category-card-visual">
        <button
          v-if="cardStyle === 'illustrated' && category.kind === 'system'"
          type="button"
          class="category-card-art-strip"
          :aria-label="enterLabel + ' ' + category.displayName"
          :aria-description="category.description || undefined"
          data-testid="category-image-enter-action"
          @click.stop="emit('enter')"
        >
          <CategoryArtwork :type="category.id" :icon="category.icon || ''" :fallback-size="64" />
        </button>
        <span v-else class="category-card-icon">
          <CategoryGlyph :name="category.icon || ''" :size="52" decorative />
        </span>
      </div>
      <div class="category-card-head">
        <span class="category-card-name" :title="category.displayName">{{ category.displayName }}</span>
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
        <div class="category-card-meta">
          <span class="category-card-badge category-card-badge--kind">{{ kindBadge }}</span>
          <p
            class="category-card-count"
            :class="{ 'category-card-count--unknown': count === null }"
            :data-count-unknown="count === null ? 'true' : 'false'"
            :title="countTooltip"
          >{{ countLabel }}</p>
        </div>
        <div class="category-card-actions" @click.stop>
          <button
            v-if="cardStyle !== 'illustrated' || category.kind !== 'system'"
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
  min-block-size: 12rem;
  align-self: stretch;
}

/* 通用卡片（与 CategoryRow 视觉同构，仅布局不同） */
.category-card {
  container: category-tile / inline-size;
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
  padding: 1rem 1rem 0.5rem;
  gap: 0.375rem;
  min-width: 0;
}

.category-card-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  justify-content: center;
  flex-wrap: wrap;
  min-width: 0;
}

.category-card-visual {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 5rem;
  block-size: 5rem;
  margin-block-end: 0.375rem;
  color: var(--color-primary);
  pointer-events: none;
}

.category-card-icon {
  display: inline-flex;
  flex: 0 0 5rem;
  width: 5rem;
  height: 5rem;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: transparent;
}

.category-card-name {
  min-width: 0;
  max-inline-size: 100%;
  text-align: center;
  color: var(--text-primary);
  font-size: var(--font-size-card-title);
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
  padding: 0;
  border: 0;
}

.category-card-badge--hidden {
  border-style: dashed;
  border-color: var(--border-color-strong);
}

/* Descriptions remain available to assistive technology without competing
   with the icon/name hierarchy; the selection control exposes the same text. */
.category-card-desc {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  font-size: var(--font-size-sm);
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
  text-align: center;
  color: var(--text-secondary);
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
  padding-block-start: 0.625rem;
}

.category-card-actions {
  margin-inline-start: auto;
  gap: 0.375rem;
}

.category-card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.125rem 0.5rem;
  min-width: 0;
}

/* The explicit entry stays readable without competing with the visual. */
.category-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs) 0.5rem;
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
  color: var(--text-secondary);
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

/* Illustrated cards are image-entry controls, not decorative thumbnails. */
.category-card-art-strip {
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-primary);
  cursor: pointer;
  pointer-events: auto;
}

.category-card-art-strip:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -3px;
}

/* Keep two compact cards useful in a 380px gallery. The footer stacks only
   inside a narrow card; all native action targets retain their 44px height. */
@container category-tile (max-width: 15rem) {
  .category-card-main {
    padding: 0.75rem 0.5rem 0.25rem;
  }

  .category-card-visual {
    flex-basis: 3.5rem;
    block-size: 3.5rem;
    margin-block-end: 0.125rem;
  }

  .category-card-icon {
    block-size: 3.5rem;
    height: 3.5rem;
    inline-size: 5rem;
  }

  .category-card-footer {
    flex-direction: column;
    justify-content: center;
    gap: 0;
    padding-block-start: 0.25rem;
  }

  .category-card-meta {
    justify-content: center;
  }

  .category-card-actions {
    margin-inline-start: 0;
    justify-content: center;
  }
}
/* Artwork takes the main stage; a compact non-button caption keeps the
   name/count readable without consuming the native image-entry target. */
.category-card--illustrated {
  min-block-size: 0;
}

.category-card--illustrated .category-card-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 9fr) minmax(2.25rem, 1fr);
  aspect-ratio: 1;
  padding: 0;
  gap: 0;
}

.category-card--illustrated .category-card-visual {
  grid-column: 1 / -1;
  grid-row: 1;
  min-block-size: 0;
  block-size: auto;
  margin: 0;
  pointer-events: auto;
}

.category-card--illustrated .category-card-head {
  grid-column: 1;
  grid-row: 2;
  justify-content: flex-start;
  padding: 0.375rem 0.75rem;
  gap: 0.25rem;
}

.category-card--illustrated .category-card-name {
  font-size: var(--font-size-card-title);
  text-align: start;
  -webkit-line-clamp: 1;
}

.category-card--illustrated .category-card-footer {
  grid-column: 2;
  grid-row: 2;
  justify-content: center;
  margin: 0;
  padding: 0.375rem 0.75rem 0.375rem 0;
}

.category-card--illustrated .category-card-badge--kind {
  display: none;
}

.category-card--illustrated .category-card-actions {
  position: absolute;
  inset-block-start: 0.25rem;
  inset-inline-end: 0.25rem;
  margin: 0;
  border-radius: var(--radius-lg);
  background: var(--bg-card);
}

.category-card--illustrated .category-card-parent-path {
  grid-column: 1 / -1;
  grid-row: 3;
  padding: 0 0.75rem 0.5rem;
}
/* D's bundled illustrations have verified transparent margins. A bounded
   enlargement uses that empty space without cropping faces or opaque A/B art. */
.category-card--illustrated .category-card-art-strip {
  overflow: hidden;
}

.category-card--illustrated .category-card-art-strip :deep(.category-artwork[src^="themes/d/category-art/"]) {
  transform: scale(1.12);
  transform-origin: center;
}
</style>
