<template>
  <!--
    Round 23C 批 6｜「我的分类」树节点行（根与子分类共用；页面按 DFS 展开态平铺渲染）。

    契约（设计 v4 §8 / §14 / 任务书二、三）：
    - 收起父行：图标 + 名称 + 真实直属资源数量 + 至多 4 枚真实直接子分类胶囊 +
      真实溢出计数（绝不伪造第 5 枚假分类）+ 既有更多菜单 + 展开/收起箭头。
    - 整行可获得键盘焦点；行自身获得焦点时 Enter/Space 切换展开；
      内部控件（菜单/胶囊/进入/箭头）的点击与按键一律不触发行展开。
    - 展开按钮携带准确 aria-expanded 与可访问名称。
    - 展开面板：代表资源挂载点（批 7 懒加载前保持空置，不渲染假封面/假资源/假数量）
      + 「查看全部」入口（进入既有 category-detail 路由）。
    - 叶子行（无子分类）：点击/Enter 直接进入分类详情，行为与既有 CategoryRow 一致。
    - 隐藏分类：隐藏徽标 + 降低透明度，仍可读可聚焦。
  -->
  <div class="category-tree-entry" :style="{ marginLeft: depth * 18 + 'px' }">
    <article
      class="category-card category-card--custom category-tree-row"
      :class="{
        'category-tree-row--expanded': expanded,
        'category-card-hidden': record.isHidden,
      }"
      :aria-label="record.displayName"
      :data-category-id="record.id"
      data-kind="custom"
      data-testid="category-tree-row"
      role="listitem"
      tabindex="0"
      @click="onRowClick"
      @keydown="onRowKeydown"
    >
      <span v-if="record.color" class="category-card-colorbar" :style="{ background: record.color }" aria-hidden="true"></span>
      <div class="category-row-main">
        <span class="category-card-icon category-row__icon" aria-hidden="true">
          <AppIcon :name="resolveIconKey(record.icon || '')" decorative :size="22" />
        </span>
        <div class="category-row__body">
          <div class="category-card-head">
            <span class="category-card-name" :title="record.displayName">{{ record.displayName }}</span>
            <span class="category-card-badge category-card-badge--kind">{{ kindBadge }}</span>
            <span v-if="record.isHidden" class="category-card-badge category-card-badge--hidden">{{ hiddenBadgeLabel }}</span>
          </div>
          <p v-if="record.description" class="category-card-desc" :title="record.description">{{ record.description }}</p>
          <p
            class="category-card-count"
            :class="{ 'category-card-count--unknown': count === null }"
            :data-count-unknown="count === null ? 'true' : 'false'"
            :title="countTooltip"
          >{{ countLabel }}</p>

          <!-- 直属子分类胶囊：真实数据至多 4 枚；溢出只给计数，不伪造子分类。 -->
          <div
            v-if="hasChildren"
            class="category-tree-chips"
            :aria-label="childChipsLabel"
            data-testid="category-tree-chips"
            @click.stop
            @keydown.stop
          >
            <button
              v-for="cap in capsules"
              :key="cap.id"
              type="button"
              class="category-tree-chip"
              :data-category-id="cap.id"
              data-testid="category-tree-chip"
              @click.stop="emit('enterChild', cap)"
            >
              <AppIcon name="folder" decorative :size="12" />
              <span class="category-tree-chip__name">{{ cap.displayName }}</span>
            </button>
            <span
              v-if="hiddenCount > 0"
              class="category-tree-chip category-tree-chip--overflow"
              :title="overflowTitle"
              :aria-label="overflowTitle"
              data-testid="category-child-overflow"
            >+{{ hiddenCount }}</span>
          </div>
        </div>
        <div class="category-card-actions category-row__actions" @click.stop @keydown.stop>
          <button
            class="category-action-btn category-action-enter"
            :aria-label="enterLabel + ' ' + record.displayName"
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
          <button
            v-if="hasChildren"
            type="button"
            class="category-tree-toggle"
            :aria-expanded="expanded ? 'true' : 'false'"
            :aria-label="expanded ? collapseAria : expandAria"
            data-testid="category-tree-toggle"
            @click.stop="emit('toggle')"
          >
            <AppIcon :name="expanded ? 'chevron-up' : 'chevron-down'" decorative :size="16" />
          </button>
        </div>
      </div>
    </article>

    <!-- 展开面板：代表资源挂载点（批 7 接入前的诚实空置结构）+ 查看全部。 -->
    <div
      v-if="expanded && hasChildren"
      class="category-tree-panel"
      data-testid="category-tree-panel"
    >
      <div class="category-tree-rep-slot" data-testid="category-representative-slot" aria-hidden="true"></div>
      <button
        type="button"
        class="category-tree-viewall"
        :title="countTooltip"
        data-testid="category-view-all"
        @click="emit('enter')"
      >
        <AppIcon name="chevron-right" decorative :size="13" /> {{ viewAllLabel }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import AppIcon from '../../common/AppIcon.vue'
import CategoryMoreMenu from './CategoryMoreMenu.vue'
import { resolveIconKey } from '../../../utils/iconRegistry'
import type { CategoryRecord } from '../../../types/category'
import type { CategoryMenuAction } from './categoryMenu'

const props = defineProps<{
  /** 本行分类记录。 */
  record: CategoryRecord
  /** 树深度：根=0（渲染缩进用）。 */
  depth: number
  /** 是否有真实直接子分类（决定可展开性与箭头/胶囊区渲染）。 */
  hasChildren: boolean
  /** 当前展开状态（页面内存集合派生）。 */
  expanded: boolean
  /** 直属资源数量；null=未知占位。 */
  count: number | null
  /** 收起行展示的真实直接子分类（已截取至多 4 枚）。 */
  capsules: CategoryRecord[]
  /** 超出胶囊上限的真实子分类数量（不伪造为胶囊）。 */
  hiddenCount: number
  /** 文案（页面本地化后传入）。 */
  countLabel: string
  countTooltip: string
  kindBadge: string
  hiddenBadgeLabel: string
  enterLabel: string
  childChipsLabel: string
  overflowTitle: string
  expandAria: string
  collapseAria: string
  viewAllLabel: string
  menuMoreText: string
  menuLabel: string
  menuTriggerAria: string
  actions: CategoryMenuAction[]
}>()

const emit = defineEmits<{
  /** 展开/收起切换（仅含子分类的行会触发）。 */
  toggle: []
  /** 进入本分类详情。 */
  enter: []
  /** 点击子分类胶囊 → 进入对应子分类详情。 */
  enterChild: [child: CategoryRecord]
  /** 批 7｜行体被激活（点击/行聚焦 Enter/Space）→ 选为右栏当前上下文分类。 */
  select: []
}>()

/** 行体点击：先选择为右栏上下文分类；有子分类 → 保持既有展开/收起切换；
 *  叶子行只选择、绝不自动导航离开分类中心（进入资源经内部「进入资源」按钮）。 */
function onRowClick(): void {
  emit('select')
  if (props.hasChildren) emit('toggle')
}

/**
 * 行键盘激活：仅当事件目标是行本身时响应 Enter/Space；
 * 内部控件（菜单/胶囊/按钮）的按键拥有各自语义，绝不触发行切换。
 */
function onRowKeydown(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  emit('select')
  if (props.hasChildren) emit('toggle')
}
</script>

<style scoped>
/* 树节点行：与 CategoryRow 视觉同构；展开行以主题主色弱描边表达选中层级。 */
.category-tree-row {
  display: flex;
  cursor: pointer;
  transition: border-color var(--duration-fast) var(--ease-out);
}

.category-tree-row:focus-visible {
  outline: 2px solid var(--color-primary, #3b82f6);
  outline-offset: 2px;
}

.category-tree-row--expanded {
  border-color: var(--color-primary);
  box-shadow: inset 0 0 0 1px var(--color-primary-soft, rgba(59, 130, 246, 0.25));
}

.category-row-main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  min-width: 0;
}

.category-row__icon { flex-shrink: 0; }
.category-row__body { flex: 1; min-width: 0; }
.category-row__actions { flex: 0 0 auto; margin-top: 0; }

.category-card {
  position: relative;
  border: 1px solid rgba(128, 128, 128, 0.3);
  border-radius: 10px;
  overflow: hidden;
  background: var(--card-bg, rgba(255, 255, 255, 0.6));
}

.category-card-hidden { opacity: 0.6; }
.category-card-colorbar { width: 4px; flex: none; }

.category-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.category-card-icon { font-size: 18px; display: inline-flex; }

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

.category-card-badge--hidden { background: rgba(107, 114, 128, 0.35); }

.category-card-desc {
  margin: 4px 0 0;
  font-size: 12px;
  opacity: 0.75;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-card-count { margin: 4px 0 0; font-size: 12px; opacity: 0.8; }
.category-card-count--unknown { color: var(--text-secondary); }

/* 子分类胶囊：真实直接子分类，至多 4 枚；溢出为纯计数徽标。 */
.category-tree-chips {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.category-tree-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 160px;
  padding: 2px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  line-height: var(--line-height-tight, 1.3);
  cursor: pointer;
}

button.category-tree-chip:hover {
  background: var(--bg-input-hover);
  color: var(--text-primary);
}

button.category-tree-chip:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.category-tree-chip__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-tree-chip--overflow {
  cursor: default;
  color: var(--text-tertiary);
  background: rgba(128, 128, 128, 0.12);
}

/* 展开/收起箭头：独立按钮，承载准确 aria-expanded。 */
.category-tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.category-tree-toggle:hover { background: var(--bg-input-hover); color: var(--text-primary); }
.category-tree-toggle:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }

/* 展开面板：代表资源挂载点（批 7 前 空）+ 查看全部入口。 */
.category-tree-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 6px 0 2px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: transparent;
}

.category-tree-rep-slot { flex: 1 1 auto; min-height: 4px; }

.category-tree-viewall {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  border: 1px solid var(--color-primary, #3b82f6);
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--color-primary, #3b82f6);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.category-tree-viewall:hover { background: var(--color-primary-soft); }
.category-tree-viewall:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
</style>