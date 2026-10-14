<template>
  <!--
    Round 23C 批 3 返工｜分类“更多”权限菜单（通用组件）

    契约（设计 v4 §11.2 / §14；ACCEPT-112 P1/P2 返工）：
    - P1 浮层脱离卡片裁切链：菜单面板经 <Teleport to="body"> 挂载为 document.body 直接子节点，
      并以内联 position:fixed + 计算坐标定位。卡片祖先的 overflow:hidden、相邻卡片层级、
      隐藏分类 opacity 形成的 stacking context 都不再能裁切或压制菜单。
    - 定位算法（唯一锚点 = 触发按钮 getBoundingClientRect）：
      垂直优先向下展开（top = trigger.bottom + gap）；下方放不下且上方可行时改为向上展开
      （top = trigger.top - gap - menu.height）；两侧都放不下时选择空间更大的一侧并夹取进视口。
      水平默认与触发器右缘对齐（延续既有 right:0 锚点），随后整体夹取进视口左右边界内。
    - 打开期间订阅 window resize 与 capture 阶段 scroll：一律按最新矩形重新锚定触发器
      （重算位置），浮层绝不漂离触发器。
    - 新增监听器（document pointerdown / window resize / window scroll[capture]）
      只在打开期间存在：关闭与卸载路径都成对移除。
    - 外部点击判定同时覆盖 rootEl（触发器容器）与 menuRef（Teleport 后的浮层）：
      点击菜单内部不会被当成外部点击提前关闭，菜单动作仍能执行。
    - Escape 关闭并把焦点归还触发按钮；Tab 关闭；激活动作后焦点归还触发按钮
      （编辑/删除对话框在其自身可见性 watcher 的 nextTick 中接管焦点，时序晚于本组件归还，不受破坏）。
    - P2 触发器样式所有权：.category-more-trigger 完整基础样式定义在本组件 scoped 样式中
      （normal/hover/focus-visible/active/disabled 五态，全部使用主题令牌），
      不再借用父组件 scoped 的 .category-action-btn（该规则本来就无法作用到子组件内部元素）。
    - 危险项统一置底 + 分隔线隔离；点击触发按钮/菜单项绝不冒泡触发卡片的“进入分类”。
    - 正式 UI 不使用 Emoji；不使用无边界 :deep() 穿透。
  -->
  <div v-if="items.length > 0" ref="rootEl" class="category-more" data-testid="category-more" @click.stop>
    <button
      ref="triggerRef"
      type="button"
      class="category-more-trigger"
      :class="{ 'category-more-trigger--icon-only': iconOnly }"
      :title="iconOnly ? triggerAriaLabel : undefined"
      :aria-haspopup="'menu'"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-label="triggerAriaLabel"
      data-testid="category-more-trigger"
      @click="toggle"
      @keydown.enter.stop.prevent="toggle"
      @keydown.space.stop.prevent="toggle"
      @keydown.esc="close(true)"
    >
      <AppIcon :name="iconOnly ? 'more' : 'chevron-down'" decorative :size="iconOnly ? 20 : 14" />
      <span v-if="!iconOnly" class="category-more-trigger-label">{{ moreText }}</span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="menuRef"
        class="category-more-menu"
        role="menu"
        :aria-label="menuLabel"
        data-testid="category-more-menu"
        :data-menu-placement="placement"
        :style="menuStyle"
        @keydown="onMenuKeydown"
        @click.stop
      >
        <template v-for="(item, idx) in items" :key="item.id">
          <div
            v-if="item.danger === true && (idx === 0 || items[idx - 1].danger !== true)"
            class="category-more-divider"
            role="separator"
          ></div>
          <button
            ref="itemRefs"
            type="button"
            role="menuitem"
            class="category-more-item"
            :class="{
              'category-more-item--danger': item.danger === true,
              'category-more-item--disabled': item.disabled === true,
            }"
            :tabindex="idx === rovingIndex ? 0 : -1"
            :data-action-id="item.id"
            :aria-disabled="item.disabled === true ? 'true' : undefined"
            @click="activate(item)"
            @keydown.enter.stop.prevent="activateOnKey(item, $event)"
            @keydown.space.stop.prevent="activateOnKey(item, $event)"
          >
            <AppIcon v-if="item.iconKey" :name="item.iconKey" decorative :size="14" class="category-more-item__icon" />
            <span class="category-more-item__label">{{ item.label }}</span>
          </button>
        </template>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from '../../common/AppIcon.vue'
import type { CategoryMenuAction } from './categoryMenu'

const props = defineProps<{
  actions: CategoryMenuAction[]
  /** Compact quiet action; the full category-specific label remains accessible. */
  iconOnly?: boolean
  /** 触发按钮可见文字（如“更多”）。 */
  moreText: string
  /** 菜单角色 aria-label。 */
  menuLabel: string
  /** 触发按钮可访问名（已含分类名，如“更多操作：游戏”）。 */
  triggerAriaLabel: string
}>()

/** 浮层距视口上下左右的最低安全边距（px）。 */
const VIEWPORT_MARGIN_PX = 8
/** 浮层与触发按钮之间的间距（px，对应 spacing-xs 量级）。 */
const TRIGGER_GAP_PX = 4

type MenuPlacement = 'below' | 'above'

const rootEl = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const itemRefs = ref<HTMLButtonElement[]>([])
const open = ref(false)
const rovingIndex = ref(0)
const placement = ref<MenuPlacement>('below')
const menuTop = ref(0)
const menuLeft = ref(0)
/** 首次完成测量定位前保持不可见，避免闪现在错误坐标。 */
const positioned = ref(false)

const menuStyle = computed<Record<string, string>>(() => ({
  position: 'fixed',
  top: `${menuTop.value}px`,
  left: `${menuLeft.value}px`,
  zIndex: 'var(--z-popover, 1060)',
  visibility: positioned.value ? 'visible' : 'hidden',
}))

/** 普通项 → 危险项置底（隔离）。 */
const items = computed<CategoryMenuAction[]>(() => [
  ...props.actions.filter((a) => a.danger !== true),
  ...props.actions.filter((a) => a.danger === true),
])

function focusItem(index: number): void {
  const total = items.value.length
  if (total === 0) return
  const safe = ((index % total) + total) % total
  rovingIndex.value = safe
  const el = itemRefs.value[safe]
  if (el) el.focus()
}

function activate(item: CategoryMenuAction): void {
  if (item.disabled === true) return
  item.onClick()
  close(true)
}

/** 键盘激活（Enter/Space）：preventDefault 阻止原生按钮合成 click，避免重复触发 activate。 */
function activateOnKey(item: CategoryMenuAction, event: KeyboardEvent): void {
  event.preventDefault()
  activate(item)
}

function toggle(): void {
  if (open.value) close(true)
  else open.value = true
}

function close(focusTrigger: boolean): void {
  if (!open.value) return
  open.value = false
  if (focusTrigger) triggerRef.value?.focus()
}

/**
 * 以触发按钮当前矩形重新计算浮层坐标（垂直 + 水平边界处理见模板头注释）。
 * resize / scroll 时同样调用本函数，保证浮层始终锚定触发器。
 */
function updateMenuPosition(): void {
  const trigger = triggerRef.value
  const menu = menuRef.value
  if (!trigger || !menu) return
  const t = trigger.getBoundingClientRect()
  const m = menu.getBoundingClientRect()
  const viewportW = window.innerWidth
  const viewportH = window.innerHeight

  // 垂直：优先向下；下方放不下且上方可行时向上；两侧都不足时选空间更大一侧并夹取进视口。
  const belowTop = t.bottom + TRIGGER_GAP_PX
  const aboveTop = t.top - TRIGGER_GAP_PX - m.height
  const fitsBelow = belowTop + m.height <= viewportH - VIEWPORT_MARGIN_PX
  const fitsAbove = aboveTop >= VIEWPORT_MARGIN_PX
  if (fitsBelow || (!fitsAbove && viewportH - t.bottom >= t.top)) {
    placement.value = 'below'
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, viewportH - VIEWPORT_MARGIN_PX - m.height)
    menuTop.value = Math.min(belowTop, maxTop)
  } else {
    placement.value = 'above'
    menuTop.value = Math.max(aboveTop, VIEWPORT_MARGIN_PX)
  }

  // 水平：默认与触发器右缘对齐，越出任一边界则整体夹取回视口内。
  const alignedLeft = t.right - m.width
  let left = alignedLeft
  if (left + m.width > viewportW - VIEWPORT_MARGIN_PX) left = viewportW - VIEWPORT_MARGIN_PX - m.width
  if (left < VIEWPORT_MARGIN_PX) left = VIEWPORT_MARGIN_PX
  menuLeft.value = left

  positioned.value = true
}

function onMenuKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      focusItem(rovingIndex.value + 1)
      break
    case 'ArrowUp':
      event.preventDefault()
      focusItem(rovingIndex.value - 1)
      break
    case 'Home':
      event.preventDefault()
      focusItem(0)
      break
    case 'End':
      event.preventDefault()
      focusItem(items.value.length - 1)
      break
    case 'Escape':
      event.preventDefault()
      close(true)
      break
    case 'Tab':
      event.preventDefault()
      close(true)
      break
    default:
      break
  }
}

/** 外部 pointerdown 判定：Teleport 后浮层在 body 下，rootEl 与 menuRef 都属于“内部”。 */
function onDocPointerDown(event: PointerEvent): void {
  if (!open.value) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (rootEl.value?.contains(target)) return
  if (menuRef.value?.contains(target)) return
  open.value = false
}

/** 选定契约：resize/scroll 一律重新锚定触发器（重算位置），不漂移也不突兀关闭。 */
function onViewportChange(): void {
  if (!open.value) return
  updateMenuPosition()
}

function attachGlobalListeners(): void {
  document.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
}

function detachGlobalListeners(): void {
  document.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
}

watch(open, (value) => {
  if (value) {
    rovingIndex.value = 0
    positioned.value = false
    attachGlobalListeners()
    void nextTick(() => {
      updateMenuPosition()
      focusItem(0)
    })
  } else {
    detachGlobalListeners()
  }
})

onBeforeUnmount(() => {
  detachGlobalListeners()
})
</script>

<style scoped>
/* “更多”控制区：触发器留在原位承载卡片布局；浮层经 Teleport 挂到 body，不再依赖本容器定位。 */
.category-more {
  display: inline-flex;
}

/*
 * P2｜触发器完整基础样式（所有权归本组件）：
 * 与“进入资源”按钮同属一个视觉体系（同尺寸档位/圆角/主题令牌描边）但强调度更低——
 * 中性文字与边框，hover 提亮，active 才出现主色。五态齐全，全部走主题令牌。
 */
.category-more-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.75rem;
  min-height: 2.75rem;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-tight);
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out);
}

.category-more-trigger:hover:not(:disabled) {
  background: var(--bg-input-hover);
  border-color: transparent;
  color: var(--text-primary);
}

.category-more-trigger:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.category-more-trigger:active:not(:disabled) {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.category-more-trigger:disabled {
  border-color: var(--border-color);
  background: var(--bg-input-hover);
  color: var(--text-tertiary);
  cursor: not-allowed;
}

.category-more-trigger--icon-only {
  flex: 0 0 2.75rem;
  width: 2.75rem;
  padding: 0;
}

.category-more-trigger[aria-expanded="true"] {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.category-more-trigger-label {
  white-space: normal;
  overflow-wrap: anywhere;
}

/* 浮层视觉层：定位（fixed/top/left/z-index）全部由内联样式提供（见 script menuStyle）。 */
.category-more-menu {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 168px;
  padding: var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
}

.category-more-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--font-size-sm);
  text-align: left;
  cursor: pointer;
}

.category-more-item__icon {
  flex-shrink: 0;
}

.category-more-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.category-more-item:hover:not(:disabled) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.category-more-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/*
 * 批 6｜边界禁用动作（首项上移/末项下移）用 aria-disabled + 弱化样式表达：
 * 原生 disabled 会让按钮不可聚焦，破坏菜单方向键漫游（focus 落点停滞）；
 * aria-disabled 保持可聚焦，激活路径由 activate() 的 disabled 守卫拦截（零 IPC）。
 */
.category-more-item--disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.category-more-item--disabled:hover {
  background: transparent;
  color: var(--text-primary);
}

/* 危险项：与普通项在视觉与语义上隔离（尾部组 + 分隔线 + 错误色）。 */
.category-more-item--danger {
  color: var(--status-error);
  background: transparent;
}

.category-more-item--danger:hover:not(:disabled) {
  background: var(--status-error-soft);
  color: var(--status-error);
}

.category-more-divider {
  height: 1px;
  flex: none;
  margin: var(--spacing-xs) 0;
  background: var(--border-color);
}
</style>
