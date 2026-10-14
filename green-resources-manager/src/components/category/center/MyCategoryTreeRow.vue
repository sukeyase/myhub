<template>
  <!--
    Round 23C 批 6｜「我的分类」树节点行（根与子分类共用；页面按 DFS 展开态平铺渲染）。

    批 8 追加（设计 v4 §7 行 6/7/8、§14；任务书二.2/二.3）：
    - 行首拖拽握把：仅 pointerdown 开始拖拽，绝不触发行体 select/toggle；
    - 拖拽期间渲染三个放置区（before/into/after）并高亮当前预览，非法目标示非法；
    - 行聚焦时 Alt+ArrowUp/Down 同级上移/下移（与菜单共用同一排序算法）；
    - 菜单/胶囊/箭头/进入按钮 continue 保留既有 @click.stop 事件隔离，绝不触发拖拽或重复选择。
  -->
  <div class="category-tree-entry" :style="{ marginLeft: depth * 18 + 'px' }">
    <article
      class="category-card category-card--custom category-tree-row"
      :class="{
        'category-tree-row--expanded': expanded,
        'category-card-hidden': record.isHidden,
        'category-tree-row--dragging': dragging,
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
        <span class="category-tree-grip" role="button" tabindex="-1" :aria-label="dragGripAria" data-testid="category-tree-grip" @pointerdown.stop.prevent="onGripPointerDown" @click.stop.prevent>
          <span class="category-tree-grip__dots" aria-hidden="true"></span>
        </span>
        <span class="category-card-icon category-row__icon" aria-hidden="true">
          <AdaptiveThemeIcon :name="resolveIconKey(record.icon || '')" :theme-id="themePack" :size="24" decorative />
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
            type="button"
            class="category-action-btn category-action-enter"
            :aria-label="enterLabel + ' ' + record.displayName"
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

      <!-- 批 8：拖拽放置区（仅在拖拽会话激活时呈现；before/into/after 三区）。 -->
      <template v-if="dragging">
        <div
          class="category-drop-zone category-drop-zone--before"
          :class="zoneClass('before')"
          data-testid="category-drop-before"
          data-drop-zone="before"
          :data-target-category-id="record.id"
          @pointerenter="onZoneEnter('before')"
          @pointerup.stop.prevent="onZoneDrop('before')"
        ></div>
        <div
          class="category-drop-zone category-drop-zone--into"
          :class="zoneClass('into')"
          data-testid="category-drop-into"
          data-drop-zone="into"
          :data-target-category-id="record.id"
          @pointerenter="onZoneEnter('into')"
          @pointerup.stop.prevent="onZoneDrop('into')"
        ></div>
        <div
          class="category-drop-zone category-drop-zone--after"
          :class="zoneClass('after')"
          data-testid="category-drop-after"
          data-drop-zone="after"
          :data-target-category-id="record.id"
          @pointerenter="onZoneEnter('after')"
          @pointerup.stop.prevent="onZoneDrop('after')"
        ></div>
      </template>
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
import AdaptiveThemeIcon from '../../theme-icons/AdaptiveThemeIcon.vue'
import CategoryMoreMenu from './CategoryMoreMenu.vue'
import { useThemePack } from '../../../composables/themeAssets/useThemeAssets'
import { resolveIconKey } from '../../../utils/iconRegistry'
import type { CategoryRecord } from '../../../types/category'
import type { CategoryMenuAction } from './categoryMenu'
import type { DropPlacement, CategoryDropIntent } from './reorderPlan'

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
  dragGripAria: string
  actions: CategoryMenuAction[]
  /** 当前是否有全局拖拽会话激活（页面派生）。 */
  dragging: boolean
  /** 当前预览的放置区（页面派生；本行据此高亮/标非法）。 */
  activeDropZone: { kind: DropPlacement; categoryId: string } | null
  /** 当前预览的放置是否合法（resolveDropPlan 非空）。 */
  dropValid: boolean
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
  /** 批 8｜行首握把开始拖拽。 */
  dragstart: [record: CategoryRecord]
  /** 批 8｜指针进入某放置区（更新预览）。 */
  dragPreview: [intent: CategoryDropIntent]
  /** 批 8｜在某放置区落下（提交移动/排序）。 */
  drop: [intent: CategoryDropIntent]
  /** 批 8｜拖拽取消/结束。 */
  dragend: []
  /** 批 8｜行聚焦时 Alt+方向键同级移动。 */
  moveSibling: [record: CategoryRecord, direction: -1 | 1]
}>()
const themePack = useThemePack()

/** 由记录 + 放置区构造拖拽意图（before/after 参照本行；into 使本行成为父级）。 */
function intentFor(kind: DropPlacement): CategoryDropIntent {
  const refId = props.record.id
  if (kind === 'into') {
    return { categoryId: '', targetParentId: refId, refId, placement: 'into' }
  }
  return { categoryId: '', targetParentId: props.record.parentId, refId, placement: kind }
}

function zoneClass(kind: DropPlacement): Record<string, boolean> {
  const active = props.activeDropZone && props.activeDropZone.kind === kind && props.activeDropZone.categoryId === props.record.id
  return {
    'category-drop-zone--active': active,
    'category-drop-zone--illegal': active && !props.dropValid,
  }
}

function onGripPointerDown(): void {
  emit('dragstart', props.record)
}

function onZoneEnter(kind: DropPlacement): void {
  emit('dragPreview', intentFor(kind))
}

function onZoneDrop(kind: DropPlacement): void {
  emit('drop', intentFor(kind))
  emit('dragend')
}

/** 行体点击：先选择为右栏上下文分类；有子分类 → 保持既有展开/收起切换；
 *  叶子行只选择、绝不自动导航离开分类中心（进入资源经内部「进入资源」按钮）。 */
function onRowClick(): void {
  emit('select')
  if (props.hasChildren) emit('toggle')
}

/**
 * 行键盘激活：仅当事件目标是行本身时响应。
 * - Enter/Space：选择 + 切换展开（既有）。
 * - Alt+ArrowUp/Down：同级上移/下移（与菜单共用同一排序算法；边界零 IPC）。
 * 内部控件（菜单/胶囊/按钮）的按键拥有各自语义，绝不触发行切换/移动。
 */
function onRowKeydown(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return
  if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault()
    emit('moveSibling', props.record, event.key === 'ArrowUp' ? -1 : 1)
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  emit('select')
  if (props.hasChildren) emit('toggle')
}

</script>

<style scoped>
/* 树节点行：与 CategoryRow 视觉同构；展开行以主题主色弱描边表达选中层级。 */
.category-tree-row {
  position: relative;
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
  flex: 1 1 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
  min-width: 0;
}

.category-row__icon { flex: 0 0 auto; }
.category-row__body { flex: 1 1 12rem; min-width: 0; }
.category-row__actions {
  flex: 1 1 10rem;
  min-width: 0;
  justify-content: flex-end;
  margin-inline-start: auto;
  margin-top: 0;
}

/* 拖拽握把：仅在 hover/focus 行显示，不参与卡片点击语义。 */
.category-tree-grip {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  padding: 0 2px;
  color: var(--text-tertiary);
  cursor: grab;
  opacity: 0;
  transition: opacity var(--duration-fast) var(--ease-out);
}
.category-tree-row:hover .category-tree-grip,
.category-tree-row:focus-visible .category-tree-grip {
  opacity: 1;
}
.category-tree-grip__dots {
  width: 8px;
  height: 14px;
  background-image: radial-gradient(circle, currentColor 1.4px, transparent 1.5px);
  background-size: 6px 6px;
  background-position: center;
  background-repeat: repeat;
}

/* 放置区：拖拽会话激活时覆盖行；before/after 为上/下细条，into 为中部。 */
.category-drop-zone {
  position: absolute;
  left: 0;
  right: 0;
  border: 2px dashed transparent;
  border-radius: 6px;
  pointer-events: auto;
  z-index: 3;
}
.category-drop-zone--before { top: 0; height: 16px; }
.category-drop-zone--after { bottom: 0; height: 16px; }
.category-drop-zone--into { top: 18px; bottom: 18px; }
.category-drop-zone--active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.category-drop-zone--illegal {
  border-color: var(--status-error);
  background: var(--status-error-soft);
}

.category-card {
  position: relative;
  display: flex;
  min-width: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  overflow: hidden;
  background: var(--bg-card);
}

.category-card-hidden {
  border-style: dashed;
  border-color: var(--border-color-strong);
}
.category-card-colorbar { width: 4px; flex: none; }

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

.category-card-badge--hidden { border-style: dashed; }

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
.category-card-count--unknown { color: var(--text-tertiary); }

.category-card-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

/* A soft primary entry and a quiet menu keep the card itself in focus. */
.category-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs) 0.875rem;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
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
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.category-action-enter:hover:not(:disabled) {
  background: var(--color-primary);
  color: var(--text-inverse);
}

.category-action-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.category-action-btn:active:not(:disabled) {
  transform: translateY(1px);
}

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

/* prefers-reduced-motion: 保留清晰的静态放置指示；不做任何位移/闪烁/弹跳动画。 */
@media (prefers-reduced-motion: reduce) {
  .category-drop-zone {
    transition: none;
    animation: none;
  }
  .category-tree-row {
    transition: none;
  }
}

</style>
