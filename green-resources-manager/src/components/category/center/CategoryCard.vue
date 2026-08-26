<template>
  <!--
    Round 23C 批 3｜系统分类横向媒体入口卡。

    契约（设计 v4 §7 / §11.1 / 批 3）：
    - 卡片本身是进入分类的主要入口（整卡可点 + 显式“进入资源”按钮均经 buildCategoryLocation）。
    - 字段：受信图标、名称、非空简介、真实资源数量（null=未知时稳定占位，绝不显示随机数或伪 0）、
      kind 徽标 + 隐藏徽标、受信色条、进入主动作、低频“更多”菜单。
    - 隐藏分类：隐藏徽标 + 适度降低透明度，仍保持可读、可聚焦、可操作。
    - 卡片容器 @click 只做“进入”；动作区与“更多”菜单 @click.stop，绝不因点击菜单触发进入。
  -->
  <article
    class="category-card category-card--system"
    :class="{ 'category-card-hidden': category.isHidden }"
    :aria-label="category.displayName"
    data-kind="system"
    role="button"
    tabindex="0"
    @click="emit('select')"
    @keydown.enter.self="emit('select')"
  >
    <span v-if="category.color" class="category-card-colorbar" :style="{ background: category.color }" aria-hidden="true"></span>
    <div class="category-card-main">
      <div class="category-card-head">
        <span class="category-card-icon" aria-hidden="true">
          <AppIcon :name="resolveIconKey(category.icon || '')" decorative :size="20" />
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
      <p
        class="category-card-count"
        :class="{ 'category-card-count--unknown': count === null }"
        :data-count-unknown="count === null ? 'true' : 'false'"
        :title="countTooltip"
      >{{ countLabel }}</p>
      <div class="category-card-actions" @click.stop>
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
}>()

const emit = defineEmits<{ enter: []; select: [] }>()
</script>

<style scoped>
/* 系统分类横向媒体入口卡：尺寸/层级参考 D 分类目标图 §7（165~178×90 级），
   比例用令牌表达，不硬编码像素。 */
.category-card--system {
  display: flex;
  min-height: 0;
}

/* 通用卡片（与 CategoryRow 视觉同构，仅布局不同） */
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

.category-card-main {
  flex: 1;
  padding: 10px 12px;
  min-width: 0;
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