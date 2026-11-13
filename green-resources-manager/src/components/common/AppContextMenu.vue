<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import AppIcon from './AppIcon.vue'

export interface ContextMenuItem {
  key: string
  icon: string
  label: string
  class?: string
  children?: ContextMenuItem[]
}

interface Point {
  x: number
  y: number
}

const props = withDefaults(defineProps<{
  visible?: boolean
  position?: Point
  menuItems?: ContextMenuItem[]
}>(), {
  visible: false,
  position: () => ({ x: 0, y: 0 }),
  menuItems: () => [],
})

const emit = defineEmits<{ 'item-click': [item: ContextMenuItem] }>()
const panel = ref<HTMLElement | null>(null)
const panelPosition = ref<Point>({ x: 0, y: 0 })
const branch = shallowRef<{ key: string; position: Point } | null>(null)
const branchElement = ref<HTMLElement | null>(null)
const fittedBranchPosition = ref<Point | null>(null)
let leaveTimer: number | undefined

function coordinates(point: Point) {
  return { left: point.x + 'px', top: point.y + 'px' }
}

function fit(point: Point, element: HTMLElement): Point {
  const { width, height } = element.getBoundingClientRect()
  const left = point.x + width > window.innerWidth ? point.x - width : point.x
  return {
    x: Math.max(0, Math.min(left, window.innerWidth - width)),
    y: Math.max(0, Math.min(point.y, window.innerHeight - height)),
  }
}

function cancelLeave() {
  if (leaveTimer !== undefined) window.clearTimeout(leaveTimer)
  leaveTimer = undefined
}

function closeBranch() {
  cancelLeave()
  branch.value = null
  branchElement.value = null
  fittedBranchPosition.value = null
}

function scheduleClose(key: string) {
  if (branch.value?.key !== key) return
  cancelLeave()
  leaveTimer = window.setTimeout(closeBranch, 150)
}

function openBranch(item: ContextMenuItem, row: HTMLElement) {
  if (!item.children?.length) return
  cancelLeave()
  if (branch.value?.key === item.key) return

  const bounds = row.getBoundingClientRect()
  fittedBranchPosition.value = null
  branch.value = { key: item.key, position: { x: bounds.right + 4, y: bounds.top } }
}

watch(branch, opened => {
  if (!opened) return
  void nextTick(() => {
    if (branch.value === opened && branchElement.value) {
      fittedBranchPosition.value = fit(opened.position, branchElement.value)
    }
  })
})

function activateLeaf(item: ContextMenuItem) {
  if (!item.children?.length) emit('item-click', item)
}

function select(item: ContextMenuItem, event: MouseEvent) {
  if (item.children?.length) {
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('.fun-context-item-wrapper')
    if (row) openBranch(item, row)
    return
  }
  activateLeaf(item)
}

watch(
  () => [props.visible, props.position.x, props.position.y, props.menuItems] as const,
  ([visible, x, y], _, onCleanup) => {
    closeBranch()
    if (!visible) return
    const anchor = { x, y }
    panelPosition.value = anchor
    let current = true
    onCleanup(() => { current = false })
    void nextTick(() => {
      if (current && panel.value) panelPosition.value = fit(anchor, panel.value)
    })
  },
  { immediate: true },
)

onBeforeUnmount(closeBranch)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="panel"
      class="fun-context-menu"
      :style="coordinates(panelPosition)"
      @click.stop
    >
      <div
        v-for="item in menuItems"
        :key="item.key"
        class="fun-context-item-wrapper"
        @mouseenter="openBranch(item, $event.currentTarget as HTMLElement)"
        @mouseleave="scheduleClose(item.key)"
      >
        <button
          type="button"
          class="fun-context-item"
          :class="{ 'has-submenu': !!item.children?.length }"
          :aria-expanded="item.children?.length ? branch?.key === item.key : undefined"
          @click.stop="select(item, $event)"
        >
          <span class="fun-context-icon"><AppIcon :name="resolveIconKey(item.icon)" decorative size="16" /></span>
          <span class="fun-context-label">{{ item.label }}</span>
          <span v-if="item.children?.length" class="fun-context-arrow"><AppIcon name="chevron-right" decorative size="12" /></span>
        </button>
        <div
          v-if="item.children?.length && branch?.key === item.key"
          :ref="el => { if (el && (el as HTMLElement).nodeType === 1) branchElement = el as HTMLElement }"
          class="fun-context-submenu"
          :style="coordinates(fittedBranchPosition ?? branch.position)"
          @mouseenter="cancelLeave"
          @mouseleave="scheduleClose(item.key)"
          @click.stop
        >
          <button
            v-for="child in item.children"
            :key="child.key"
            type="button"
            class="fun-context-item"
            @click.stop="activateLeaf(child)"
          >
            <span class="fun-context-icon"><AppIcon :name="resolveIconKey(child.icon)" decorative size="16" /></span>
            <span class="fun-context-label">{{ child.label }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.fun-context-menu,
.fun-context-submenu {
  position: fixed;
  box-sizing: border-box;
  min-inline-size: min(9.375rem, 100vw);
  max-inline-size: 100vw;
  max-block-size: 100vh;
  overflow-y: auto;
  padding: var(--spacing-2xs, 2px);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
}

.fun-context-menu {
  z-index: 1001;
}

.fun-context-submenu {
  z-index: 1002;
}

.fun-context-menu::before,
.fun-context-submenu::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  backdrop-filter: var(--surface-sheet-filter, none);
  pointer-events: none;
  content: '';
}

.fun-context-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: var(--control-min-block-size, 2.75rem);
  padding: var(--spacing-xs) var(--spacing-md);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.fun-context-item:hover,
.fun-context-item[aria-expanded='true'] {
  background: var(--action-secondary-hover);
}

.fun-context-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.fun-context-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.fun-context-icon,
.fun-context-arrow {
  display: grid;
  flex: none;
  place-items: center;
}

.fun-context-arrow {
  color: var(--text-secondary);
}
</style>
