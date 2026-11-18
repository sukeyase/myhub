<template>
  <nav class="home-type-chips" :aria-label="$t('home.typeNavLabel')" data-testid="home-type-chips" ref="rootEl">
    <!--
      第23阶段 23A-03｜首页资源类型导航（单行胶囊 + 更多溢出菜单）

      契约（含 ACCEPT-049 修复）：
      - 类型映射只来自 src/config/homeTypeChips.ts（单一事实来源），本组件零硬编码规范身份。
      - 单行布局 = 胶囊滚动区（只含非 overflowOnly 主行胶囊）+ 更多控制区 + 全库搜索，三者同级。
      - 全部 overflowOnly 胶囊只出现在“更多”菜单，任何宽度都不进主行；
        胶囊滚动区 flex-wrap: nowrap + 需要时横向滚动，绝不换行。
      - 更多控制区与滚动区是兄弟关系，绝不在 overflow-x:auto 滚动节点内部，
        因此“更多”菜单浮层不被滚动祖先裁切，四项全部可点击。
      - “更多”只是界面溢出控制：不成为过滤值、不写 resourceTypes、不改 URL、不参与类型比较。
      - “混合包”只表达资源组/资源包聚焦状态：不写搜索 query、不伪造 resourceType。
      - 打开/关闭菜单绝不改变当前选择；选择溢出项是显式动作（更新选择并关闭菜单）。
      - 键盘：胶囊为原生 button（Tab 可达，Enter/Space 激活）；触发按钮 aria-haspopup/aria-expanded；
        菜单项 role="menuitem"；Escape / 外部点击关闭菜单并（Escape 时）把焦点还给触发按钮。
    -->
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

    <!-- 更多控制区：与胶囊滚动区是兄弟关系，绝不在可横向滚动节点的后代中 -->
    <div class="home-type-chips__overflow" data-testid="home-type-chips-overflow">
        <button
          ref="overflowTriggerRef"
          type="button"
          class="home-type-chips__chip home-type-chips__overflow-trigger"
          :class="{
            'home-type-chips__chip--active': hiddenSelectionActive,
            'home-type-chips__overflow-trigger--open': overflowOpen,
          }"
          :aria-haspopup="'menu'"
          :aria-expanded="overflowOpen ? 'true' : 'false'"
          :aria-label="overflowTriggerLabel"
          data-chip-id="overflow"
          @click="toggleOverflow"
          @keydown.esc="closeOverflow"
        >
          <AppIcon name="chevron-down" decorative size="15" class="home-type-chips__chip-icon" />
          <span class="home-type-chips__chip-label">{{ $t('home.typeMore') }}</span>
        </button>

        <div
          v-if="overflowOpen"
          ref="overflowMenuRef"
          class="home-type-chips__overflow-menu"
          role="menu"
          :aria-label="$t('home.typeMore')"
          data-testid="home-type-chips-overflow-menu"
          @keydown.esc="closeOverflow"
        >
          <button
            v-for="chip in overflowChips"
            :key="chip.id"
            type="button"
            role="menuitem"
            class="home-type-chips__overflow-item"
            :class="{ 'home-type-chips__overflow-item--active': isSelected(chip.id) }"
            :aria-checked="isSelected(chip.id) ? 'true' : 'false'"
            :data-chip-id="chip.id"
            @click="selectChip(chip)"
          >
            <AppIcon :name="chip.iconKey" decorative size="15" class="home-type-chips__overflow-item-icon" />
            <span>{{ $t(chip.labelKey) }}</span>
          </button>
        </div>
      </div>

      <!-- 进入全库搜索（只对真实类型选择出现；只经 buildSearchLocation 构造规范搜索路由）。
           与滚动区/更多控制区同级，保证 900px 下“更多”按钮无需横向滚动即可访问。 -->
      <button
        v-if="searchableSelection"
        type="button"
        class="home-type-chips__search"
        data-testid="home-type-chips-search"
        @click="requestSearch"
      >
        <AppIcon name="search" decorative size="14" />
        <span>{{ $t('home.typeSearchInLibrary') }}</span>
      </button>
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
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

const rootEl = ref<HTMLElement | null>(null)
const overflowTriggerRef = ref<HTMLButtonElement | null>(null)
const overflowMenuRef = ref<HTMLDivElement | null>(null)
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

/** 当前选择是否藏在“更多”菜单内（触发按钮显示选中态小圆点，菜单项 aria-checked=true）。 */
const hiddenSelectionActive = computed<boolean>(() => {
  const chip = selectedChip.value
  return chip !== null && chip.overflowOnly
})

/** 可访问名：当前选择在菜单内时带上选中类型名，帮助辅助技术用户定位。 */
const overflowTriggerLabel = computed<string>(() => {
  const chip = selectedChip.value
  if (chip !== null && chip.overflowOnly) {
    return `${t('home.typeMore')}（${t(chip.labelKey)}）`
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
    overflowOpen.value = false
    overflowTriggerRef.value?.focus()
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

async function toggleOverflow(): Promise<void> {
  overflowOpen.value = !overflowOpen.value
  await nextTick()
  if (overflowOpen.value) {
    // 打开后聚焦第一个菜单项（键盘与鼠标统一路径）
    const first = overflowMenuRef.value?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    first?.focus()
  } else {
    overflowTriggerRef.value?.focus()
  }
}

function closeOverflow(): void {
  if (!overflowOpen.value) return
  overflowOpen.value = false
  overflowTriggerRef.value?.focus()
}

/** 点击组件外部时关闭菜单（不改变当前选择）。 */
function onDocumentPointerDown(event: PointerEvent): void {
  if (!overflowOpen.value) return
  const target = event.target
  if (!(target instanceof Node)) return
  const root = rootEl.value
  if (!root) return
  if (!root.contains(target)) {
    overflowOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
})
</script>

<style scoped>
/* 首页类型导航：单行、紧凑、轻量（D 首页文字规格 §7.3/§23.3）。
   全部使用语义令牌，无硬编码颜色；不复制页头、不重构整页布局。

   结构（ACCEPT-049 修复）：
   - 外层 .home-type-chips 是单行 flex 容器，position: relative + z-index 建立堆叠上下文，
     使“更多”菜单浮层不被首页后续内容（推荐区等）覆盖；本身不设置任何裁切纵向浮层的 overflow。
   - .home-type-chips__scroll 只包裹主要类型胶囊：overflow-x: auto + flex-wrap: nowrap，
     空间不足时只在该区域内横向滚动，绝不换行。
   - .home-type-chips__overflow（更多控制区）与滚动区是兄弟关系，绝不在可横向滚动节点内部，
     因此菜单（绝对定位，top 在触发器下方）不会被滚动祖先裁切。 */
.home-type-chips {
  position: relative;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-lg);
  min-width: 0;
  /* 注意：本容器不得设置任何会裁切纵向浮层的溢出属性（auto / hidden / scroll） */
}

/* 胶囊滚动区：只负责主类型胶囊；可横向滚动；单行不换行 */
.home-type-chips__scroll {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--spacing-sm);
  overflow-x: auto;
  scrollbar-width: thin;
  flex: 1;
  min-width: 0;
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
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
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
  outline-offset: 2px;
}

/* 当前项：明确但不过度高亮的选中态（淡蓝底 + 主色文字 + 主色边框） */
.home-type-chips__chip--active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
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
  right: 0;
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
  font-size: var(--font-size-sm);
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

/* 进入全库搜索：次级辅助动作，视觉上弱于类型胶囊 */
.home-type-chips__search {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  flex-shrink: 0;
  margin-left: var(--spacing-xs);
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  cursor: pointer;
  white-space: nowrap;
  transition:
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.home-type-chips__search:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.home-type-chips__search:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
