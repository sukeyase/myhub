<template>
  <nav class="home-type-chips" :aria-label="$t('home.typeNavLabel')" data-testid="home-type-chips">
    <div class="home-type-chips__summary">
      <p class="home-type-chips__scope">
        <span>{{ $t('home.typeNavLabel') }}</span>
        <span class="home-type-chips__current" role="status" data-testid="home-type-chips-current">
          {{ $t('home.typeCurrent', { type: selectedTypeLabel }) }}
        </span>
      </p>
      <button
        v-if="searchableSelection"
        type="button"
        class="home-type-chips__search"
        data-testid="home-type-chips-search"
        @click="requestSearch"
      >
        <AppIcon name="search" decorative size="14" />
        <span>{{ $t('home.typeSearchInLibrary', { type: selectedTypeLabel }) }}</span>
      </button>
    </div>

    <div ref="railRef" class="home-type-chips__scroll" data-testid="home-type-chips-scroll">
      <button
        v-for="chip in visibleChips"
        :key="chip.id"
        type="button"
        class="home-type-chips__chip"
        :class="{ 'home-type-chips__chip--active': isSelected(chip.id) }"
        :aria-pressed="isSelected(chip.id) ? 'true' : 'false'"
        :data-chip-id="chip.id"
        @click="selectChip(chip)"
      >
        <AppIcon :name="chip.iconKey" decorative size="15" class="home-type-chips__chip-icon" />
        <span class="home-type-chips__chip-label">{{ $t(chip.labelKey) }}</span>
      </button>
    </div>

    <div
      ref="overflowControlRef"
      class="home-type-chips__overflow"
      data-testid="home-type-chips-overflow"
      @focusout="handleOverflowFocusOut"
    >
      <button
        ref="overflowTriggerRef"
        type="button"
        class="home-type-chips__chip home-type-chips__overflow-trigger"
        :class="{
          'home-type-chips__chip--active': hiddenSelectionActive,
          'home-type-chips__overflow-trigger--open': overflowOpen,
        }"
        aria-haspopup="menu"
        :aria-expanded="overflowOpen"
        :aria-controls="overflowOpen ? overflowMenuId : undefined"
        :aria-label="overflowTriggerLabel"
        data-chip-id="overflow"
        @click="toggleOverflow"
        @keydown.down.prevent="openOverflow('first')"
        @keydown.up.prevent="openOverflow('last')"
        @keydown.esc="handleOverflowEscape"
      >
        <span class="home-type-chips__chip-label">{{ $t('home.typeMore') }}</span>
        <AppIcon name="chevron-down" decorative size="15" class="home-type-chips__chip-icon" />
      </button>

      <div
        v-if="overflowOpen"
        :id="overflowMenuId"
        ref="overflowMenuRef"
        class="home-type-chips__overflow-menu"
        :class="{ 'home-type-chips__overflow-menu--above': menuAbove }"
        :style="{ maxBlockSize: menuHeight }"
        role="menu"
        :aria-label="$t('home.typeNavLabel')"
        data-testid="home-type-chips-overflow-menu"
        @keydown="handleOverflowNavigation"
        @keydown.esc="handleOverflowEscape"
      >
        <button
          v-for="chip in overflowChips"
          :key="chip.id"
          type="button"
          role="menuitemradio"
          tabindex="-1"
          class="home-type-chips__overflow-item"
          :class="{ 'home-type-chips__overflow-item--active': isSelected(chip.id) }"
          :aria-checked="isSelected(chip.id)"
          :data-chip-id="chip.id"
          @click="selectChip(chip)"
        >
          <AppIcon :name="chip.iconKey" decorative size="15" class="home-type-chips__overflow-item-icon" />
          <span>{{ $t(chip.labelKey) }}</span>
        </button>
      </div>
    </div>

    <div class="home-type-chips__measure-clip" aria-hidden="true" inert>
      <div ref="measureRef" class="home-type-chips__scroll home-type-chips__measure">
        <button
          v-for="chip in mainChips"
          :key="chip.id"
          type="button"
          tabindex="-1"
          class="home-type-chips__chip"
          :class="{ 'home-type-chips__chip--active': isSelected(chip.id) }"
        >
          <AppIcon :name="chip.iconKey" decorative size="15" class="home-type-chips__chip-icon" />
          <span class="home-type-chips__chip-label">{{ $t(chip.labelKey) }}</span>
        </button>
      </div>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import {
  HOME_TYPE_CHIPS,
  HOME_TYPE_OVERFLOW_ID,
  findHomeTypeChip,
} from '../../config/homeTypeChips'
import type { HomeTypeChip } from '../../config/homeTypeChips'

const { t } = useI18n()

// 纯展示 + 局部选择状态上抛：本组件不发起任何查询、不改 URL、不写资源页筛选状态。
// 局部过滤（update:selectedId）与规范搜索路由（searchRequest）都由 HomeView 消费。
const props = defineProps<{
  selectedId: string
}>()

const emit = defineEmits<{
  'update:selectedId': [id: string]
  'searchRequest': [types: readonly string[]]
}>()

const overflowControlRef = ref<HTMLElement | null>(null)
const overflowTriggerRef = ref<HTMLButtonElement | null>(null)
const overflowMenuRef = ref<HTMLDivElement | null>(null)
const overflowMenuId = useId()
const overflowOpen = ref(false)
const railRef = ref<HTMLElement | null>(null)
const measureRef = ref<HTMLElement | null>(null)
const menuAbove = ref(false)
const menuHeight = ref<string>()
let observer: ResizeObserver | undefined

/** 主行胶囊：非 overflowOnly 且排除 overflow 控制项（含 all 起点与 mixedPackage 聚焦态） */
const mainChips = computed<readonly HomeTypeChip[]>(() =>
  HOME_TYPE_CHIPS.filter((chip) => !chip.overflowOnly && chip.id !== HOME_TYPE_OVERFLOW_ID),
)
const visibleCount = ref(mainChips.value.length)
const visibleChips = computed(() => mainChips.value.slice(0, visibleCount.value))
const overflowChips = computed(() => HOME_TYPE_CHIPS.filter((chip) =>
  chip.id !== HOME_TYPE_OVERFLOW_ID && !visibleChips.value.includes(chip),
))

function fitChips(): void {
  const rail = railRef.value
  const measure = measureRef.value
  if (!rail || !measure) return
  const width = rail.getBoundingClientRect().width
  const bounds = measure.getBoundingClientRect()
  if (width <= 0 || bounds.width <= 0) return
  const rtl = getComputedStyle(measure).direction === 'rtl'
  let count = 0
  for (const probe of measure.children) {
    const rect = probe.getBoundingClientRect()
    const occupied = rtl ? bounds.right - rect.left : rect.right - bounds.left
    if (occupied > width) break
    count++
  }
  if (count === visibleCount.value) return

  const focused = document.activeElement
  const id = focused instanceof HTMLElement ? focused.dataset.chipId : undefined
  const inRail = rail.contains(focused)
  const inMenu = overflowMenuRef.value?.contains(focused)
  visibleCount.value = count
  if (id && inRail && !visibleChips.value.some((chip) => chip.id === id)) {
    overflowTriggerRef.value?.focus({ preventScroll: true })
  }
  if (id && inMenu && visibleChips.value.some((chip) => chip.id === id)) {
    closeOverflow()
  }
}

function fitMenu(): void {
  const trigger = overflowTriggerRef.value
  const menu = overflowMenuRef.value
  const control = overflowControlRef.value
  if (!overflowOpen.value || !trigger || !menu || !control) return
  const anchor = trigger.getBoundingClientRect()
  const gap = parseFloat(getComputedStyle(control).rowGap) || 0
  let visibleTop = 0
  let visibleBottom = window.innerHeight
  // The workspace can clip the menu above its scrollport even when that space is in the window.
  for (let ancestor = control.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const { overflowY } = getComputedStyle(ancestor)
    if (!['auto', 'scroll', 'hidden', 'clip', 'overlay'].includes(overflowY)) continue
    const top = ancestor.getBoundingClientRect().top + ancestor.clientTop
    visibleTop = Math.max(visibleTop, top)
    visibleBottom = Math.min(visibleBottom, top + ancestor.clientHeight)
  }
  const above = Math.max(0, anchor.top - visibleTop - gap - 8)
  const below = Math.max(0, visibleBottom - anchor.bottom - gap - 8)
  const border = menu.offsetHeight - menu.clientHeight
  menuAbove.value = menu.scrollHeight + border > below && above > below
  menuHeight.value = `${Math.floor(menuAbove.value ? above : below)}px`
}

function isSelected(id: string): boolean {
  return props.selectedId === id
}

/** 当前选中项（不存在时视为 all 起点语义的 null）。 */
const selectedChip = computed<HomeTypeChip | null>(() =>
  findHomeTypeChip(props.selectedId),
)

const selectedTypeLabel = computed(() => {
  const chip = selectedChip.value
  return t(chip?.localFilterAllowed ? chip.labelKey : 'home.typeAll')
})

/** 当前选择是否藏在“更多”菜单内。 */
const hiddenSelectionActive = computed<boolean>(() => {
  return overflowChips.value.some((chip) => isSelected(chip.id))
})

/** 可访问名：当前选择在菜单内时带上选中类型名，帮助辅助技术用户定位。 */
const overflowTriggerLabel = computed<string>(() => {
  if (hiddenSelectionActive.value) {
    return `${t('home.typeMore')}, ${t('home.typeCurrent', { type: selectedTypeLabel.value })}`
  }
  return t('home.typeMore')
})

/** 进入全库搜索：只对真实类型（kind=resourceTypes 且 searchRouteAllowed）显示。 */
const searchableSelection = computed<boolean>(() => {
  const chip = selectedChip.value
  return chip !== null && chip.kind === 'resourceTypes' && chip.searchRouteAllowed
})

/**
 * 选择胶囊（首页局部过滤）。
 * - overflow 触发按钮绝不成为过滤值（kind=overflow 直接忽略，不 emit）。
 * - mixedPackage 只成为聚焦状态（localFilterAllowed=true），不写 query、不伪造类型。
 * - 选择溢出项后关闭菜单并把焦点还给触发按钮。
 */
function selectChip(chip: HomeTypeChip): void {
  if (chip.kind === 'overflow' || chip.id === HOME_TYPE_OVERFLOW_ID) {
    return
  }
  emit('update:selectedId', chip.id)
  if (overflowOpen.value && overflowChips.value.includes(chip)) {
    closeOverflow()
  }
}

/**
 * 进入全库搜索：把选中类型的规范身份数组交给 HomeView；
 * HomeView 只经 buildSearchLocation 构造规范搜索路由（禁止手写路由/query）。
 */
function requestSearch(): void {
  const chip = selectedChip.value
  if (chip === null) return
  emit('searchRequest', chip.resourceTypes)
}

function toggleOverflow(): void {
  if (overflowOpen.value) {
    closeOverflow()
  } else {
    void openOverflow('current')
  }
}

function overflowItems(): HTMLButtonElement[] {
  return Array.from(overflowMenuRef.value?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
}

async function openOverflow(position: 'first' | 'last' | 'current'): Promise<void> {
  overflowOpen.value = true
  await nextTick()
  if (!overflowOpen.value) return
  fitMenu()
  await nextTick()
  if (!overflowOpen.value) return
  const items = overflowItems()
  if (position === 'last') {
    items[items.length - 1]?.focus()
    return
  }
  const selected = position === 'current'
    ? items.find((item) => item.dataset.chipId === props.selectedId)
    : undefined
  const item = selected ?? items[0]
  item?.focus()
}

function closeOverflow(): void {
  overflowOpen.value = false
  overflowTriggerRef.value?.focus()
}

function handleOverflowEscape(event: KeyboardEvent): void {
  if (!overflowOpen.value) return
  event.preventDefault()
  event.stopPropagation()
  closeOverflow()
}

function handleOverflowNavigation(event: KeyboardEvent): void {
  const items = overflowItems()
  const current = items.findIndex((item) => item === document.activeElement)
  if (current === -1) return
  let next: number
  switch (event.key) {
    case 'Home':
      next = 0
      break
    case 'End':
      next = items.length - 1
      break
    case 'ArrowDown':
      next = (current + 1) % items.length
      break
    case 'ArrowUp':
      next = (current - 1 + items.length) % items.length
      break
    default:
      return
  }
  event.preventDefault()
  items[next]?.focus()
}

function closeOutsideOverflow(target: EventTarget | null): void {
  if (overflowOpen.value && target instanceof Node && !overflowControlRef.value?.contains(target)) {
    overflowOpen.value = false
  }
}

function handleOverflowFocusOut(event: FocusEvent): void {
  closeOutsideOverflow(event.relatedTarget)
}

function onDocumentPointerDown(event: PointerEvent): void {
  closeOutsideOverflow(event.target)
}

watch(() => props.selectedId, fitChips, { flush: 'post' })
watch(visibleCount, fitMenu, { flush: 'post' })

onMounted(() => {
  fitChips()
  if (typeof ResizeObserver !== 'undefined' && railRef.value && measureRef.value) {
    observer = new ResizeObserver(() => {
      fitChips()
      fitMenu()
    })
    observer.observe(railRef.value)
    observer.observe(measureRef.value)
    for (const chip of measureRef.value.children) observer.observe(chip)
  }
  window.addEventListener('resize', fitMenu)
  window.addEventListener('scroll', fitMenu, true)
  document.addEventListener('pointerdown', onDocumentPointerDown)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', fitMenu)
  window.removeEventListener('scroll', fitMenu, true)
  document.removeEventListener('pointerdown', onDocumentPointerDown)
})
</script>

<style scoped>
.home-type-chips {
  position: relative;
  z-index: 5;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-sm);
  min-width: 0;
  margin-top: var(--spacing-md);
  padding-top: var(--spacing-xs);
  border-top: 1px solid var(--workspace-glass-border, var(--border-color));
}

.home-type-chips__summary {
  grid-column: 1 / -1;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--spacing-sm);
  min-width: 0;
  min-height: 38px;
}

.home-type-chips__scope {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--spacing-sm);
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

.home-type-chips__current {
  color: var(--text-secondary);
  font-weight: var(--font-weight-regular);
}

.home-type-chips__scroll {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--spacing-sm);
  overflow: clip;
  min-width: 0;
  padding-block: 2px;
}

.home-type-chips__measure-clip {
  position: absolute;
  inset: 0;
  visibility: hidden;
  overflow: clip;
}

.home-type-chips__measure {
  inline-size: max-content;
}

.home-type-chips__chip {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  flex-shrink: 0;
  min-height: 36px;
  padding: var(--spacing-xs) var(--spacing-md);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-compact);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-tight);
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
  white-space: nowrap;
}

.home-type-chips__chip:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.home-type-chips__chip:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.home-type-chips__chip--active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
}

.home-type-chips__chip-icon {
  flex-shrink: 0;
}

.home-type-chips__chip-label {
  overflow-wrap: normal;
}

.home-type-chips__overflow {
  position: relative;
  row-gap: var(--spacing-xs);
  flex-shrink: 0;
  display: grid;
}

.home-type-chips__overflow-trigger.home-type-chips__chip {
  font-weight: var(--font-weight-regular);
}

/* 隐藏选择指示：当前选择在“更多”菜单内时触发按钮呈现选中态（菜单项 aria-checked=true） */
.home-type-chips__overflow-trigger--open,
.home-type-chips__overflow-trigger:focus-visible {
  border-color: var(--color-primary);
}

.home-type-chips__overflow-trigger--open {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.home-type-chips__overflow-menu {
  position: absolute;
  top: calc(100% + var(--spacing-xs));
  inset-inline-end: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  box-sizing: border-box;
  min-width: 168px;
  max-inline-size: min(22rem, calc(100vw - 16px));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--spacing-sm);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
}

.home-type-chips__overflow-menu--above {
  top: auto;
  bottom: calc(100% + var(--spacing-xs));
}

.home-type-chips__overflow-item {
  flex: 0 0 auto;
  word-break: break-word;
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-height: 44px;
  padding: var(--spacing-sm) var(--spacing-md);
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-compact);
  font-weight: var(--font-weight-regular);
  text-align: left;
  cursor: pointer;
}

.home-type-chips__overflow-item:hover {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.home-type-chips__overflow-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.home-type-chips__overflow-item--active {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: var(--font-weight-semibold);
}

.home-type-chips__overflow-item-icon {
  flex-shrink: 0;
}

.home-type-chips__search {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-height: 38px;
  padding: var(--spacing-xs);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  text-align: start;
  cursor: pointer;
}

.home-type-chips__search:hover {
  background: var(--color-primary-soft);
}

.home-type-chips__search:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
