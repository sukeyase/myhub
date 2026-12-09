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

    <!-- “更多”位于滚动区外，菜单展开时可覆盖下方分区。 -->
    <div class="home-type-chips__scroll" data-testid="home-type-chips-scroll">
      <button
        v-for="chip in mainChips"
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
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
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

/** 主行胶囊：非 overflowOnly 且排除 overflow 控制项（含 all 起点与 mixedPackage 聚焦态） */
const mainChips = computed<readonly HomeTypeChip[]>(() =>
  HOME_TYPE_CHIPS.filter((chip) => !chip.overflowOnly && chip.id !== HOME_TYPE_OVERFLOW_ID),
)
/** 溢出菜单胶囊：全部 overflowOnly 项 */
const overflowChips = computed<readonly HomeTypeChip[]>(() =>
  HOME_TYPE_CHIPS.filter((chip) => chip.overflowOnly),
)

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
  const chip = selectedChip.value
  return chip !== null && chip.overflowOnly
})

/** 可访问名：当前选择在菜单内时带上选中类型名，帮助辅助技术用户定位。 */
const overflowTriggerLabel = computed<string>(() => {
  const chip = selectedChip.value
  if (chip !== null && chip.overflowOnly) {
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
  if (overflowOpen.value && chip.overflowOnly) {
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

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
})
</script>

<style scoped>
/* Only the chip rail scrolls, so the menu can expand over the next section. */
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

/* 胶囊滚动区：只负责主类型胶囊；可横向滚动；单行不换行 */
.home-type-chips__scroll {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--spacing-sm);
  overflow-x: auto;
  scrollbar-width: thin;
  min-width: 0;
  padding-block: 2px;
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

/* 更多控制区：与滚动区兄弟关系；菜单相对本区绝对定位（在触发器下方展开）。
   本区不得设置任何会裁切纵向浮层的溢出属性（auto / hidden / scroll）。 */
.home-type-chips__overflow {
  position: relative;
  flex-shrink: 0;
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
  min-width: 168px;
  padding: var(--spacing-sm);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
}

.home-type-chips__overflow-item {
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
