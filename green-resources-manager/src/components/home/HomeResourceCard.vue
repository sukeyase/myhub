<template>
  <!--
    第23阶段 23A-07｜首页收藏普通资源卡

    契约：
    - 本卡只消费 HomeFavoriteEntry（由 HomeFavoriteGrid 从 useFavorites 真实水合推导），
      不直接调用任何 Electron API；启动/播放/打开/保存/写活动一律不在此发生。
    - 卡主体单击只发出 select（选择契约），右侧详情栏接线留待 23A-10 之后。
    - 收藏按钮与更多按钮是独立真实按钮，@click.stop 阻止冒泡，绝不触发卡主体选择；
      更多按钮把原 click MouseEvent 作为 entry 之后的第二个事件参数传给父级定位菜单。
    - 收藏切换只经 favoriteService.toggleFavorite(resource)：服务在 IPC 确认后才写回
      已提交状态（commit-after-success）；本卡在请求进行中展示 pending，
      不预先把未确认状态画出来；失败时保持真实已提交状态（toast 由服务统一发出）。
    - 长名称最多显示两行并按名称规则截断，完整名称保留在 title 属性中；类型·格式从真实资源字段推导，不伪造 PC/1080P/EPUB/JPG。
    - 封面缺失或加载失败回退到受信类型占位图标。
    - 选中态只由父级传入的 selected 决定（稳定浅蓝描边，不放大）。
    - 全部样式使用既有设计令牌与玻璃层规范，不新增主题专属资产。
  -->
  <div
    class="home-resource-card"
    :class="{ 'home-resource-card--selected': selected }"
    :data-entry-key="entry.key"
    data-testid="home-resource-card"
    @contextmenu.prevent.stop="emit('contextmenu', entry, $event)"
  >
    <button
      type="button"
      class="home-resource-card__select"
      :aria-label="selectLabel"
      @click="handleSelect"
    >
      <span class="home-resource-card__cover">
        <img
          v-if="coverOf()"
          :src="coverOf()"
          alt=""
          class="home-resource-card__cover-img"
          @error="markCoverBroken"
        />
        <AppIcon
          v-else
          :name="entry.iconKey"
          decorative
          size="40"
          class="home-resource-card__cover-fallback"
        />
      </span>
      <span class="home-resource-card__info">
        <span class="home-resource-card__name" :title="entry.name">{{ entry.name }}</span>
        <span class="home-resource-card__meta">{{ typeFormatLabel }}</span>
      </span>
    </button>

    <div class="home-resource-card__actions">
      <button
        type="button"
        class="home-resource-card__action home-resource-card__favorite"
        :class="{ 'home-resource-card__favorite--on': favState }"
        :disabled="pending"
        :aria-busy="pending ? 'true' : 'false'"
        :aria-pressed="favState ? 'true' : 'false'"
        :aria-label="favoriteLabel"
        :title="favoriteLabel"
        @click.stop="handleFavorite"
      >
        <AppIcon :name="favoriteIcon" :decorative="pending" size="18" class="home-resource-card__action-icon" />
      </button>
      <button
        type="button"
        class="home-resource-card__action home-resource-card__more"
        :aria-label="$t('home.favoriteMore')"
        :title="$t('home.favoriteMore')"
        @click.stop="emit('more', entry, $event)"
      >
        <AppIcon name="chevron-down" decorative size="18" class="home-resource-card__action-icon" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import { isResourceFavorited } from '../../utils/favoriteStatus'
import { toggleFavorite } from '../../services/favoriteService'
import type { HomeFavoriteEntry } from '../../types/homeFavoriteEntry'

const props = defineProps<{
  entry: HomeFavoriteEntry
  selected: boolean
}>()

const emit = defineEmits<{
  select: [entry: HomeFavoriteEntry]
  more: [entry: HomeFavoriteEntry, event: MouseEvent]
  contextmenu: [entry: HomeFavoriteEntry, event: MouseEvent]
}>()

const { t } = useI18n()

/** 封面加载失败项：切换为受信类型占位图标（不伪造图片）。 */
const brokenCover = ref(false)

/** 当前显示的收藏状态（只读资源真实值；仅在服务确认后更新，不提前伪造）。 */
const favState = ref(isResourceFavorited(props.entry.resource))

/** 收藏切换在途标记：禁用按钮 + aria-busy；只在发起它的请求真正 settle 后结束。 */
const pending = ref(false)

/** 在途请求令牌（防御性门禁）：只有发起该请求的作用域能结束它的 pending。 */
let requestToken = 0

/** 只同步当前资源实例的权威收藏显示；不清除仍在途请求的 pending（pending 由对应请求 settle 结束）。 */
function syncFavStateFromCurrent(): void {
  favState.value = isResourceFavorited(props.entry.resource)
}

// 资源被广播重载替换为新实例时，重读当前实例的已提交收藏状态（不干扰在途请求的 pending）。
watch(
  () => props.entry.resource,
  () => syncFavStateFromCurrent(),
)

watch(
  () => props.entry.key,
  () => {
    brokenCover.value = false
    syncFavStateFromCurrent()
  },
)

watch(
  () => props.entry.cover,
  () => {
    brokenCover.value = false
  },
)

const favoriteIcon = computed<'star-filled' | 'star-outline'>(() =>
  favState.value ? 'star-filled' : 'star-outline',
)

/** 收藏按钮可访问名：按点击后的动作语义（当前已收藏→取消，否则→收藏）。 */
const favoriteLabel = computed<string>(() =>
  favState.value ? t('home.favoriteToggleOn') : t('home.favoriteToggleOff'),
)

/** “类型 · 格式”：格式为空时只显示类型（不伪造格式、不显示 undefined/null）。 */
const typeFormatLabel = computed<string>(() => {
  const label = entryLabel()
  return props.entry.format ? label + ' · ' + props.entry.format : label
})

function entryLabel(): string {
  return props.entry.typeLabelKey ? t(props.entry.typeLabelKey) : props.entry.canonicalType
}

/** 卡主体可访问名：名称 + 类型·格式。 */
const selectLabel = computed<string>(() => {
  const label = entryLabel()
  const meta = props.entry.format ? label + ' · ' + props.entry.format : label
  return props.entry.name + '，' + meta
})

function coverOf(): string {
  if (brokenCover.value) return ''
  return props.entry.cover || ''
}

function markCoverBroken(): void {
  brokenCover.value = true
}

function handleSelect(): void {
  emit('select', props.entry)
}

/**
 * 收藏切换：只经 favoriteService；pending 期间禁用，避免同一操作被重复触发。
 * - 请求开始捕获本次操作的资源实例引用（资源版本），作为判断过期结果的门禁。
 * - settle 时若当前 resource 实例仍等于发起时的实例（未替换），保持 commit-after-success：
 *   成功后以服务确认的 outcome 更新显示；失败保持原已提交状态（toast 由服务统一发出）。
 * - settle 时若当前 resource 实例已被同身份广播重载替换，绝不把旧 outcome 写到新实例状态：
 *   成功与失败均改为读取当前 resource 实例的已提交状态为准（不得覆盖/回滚新实例）。
 * - pending 只在发起它的请求真正 settle 后结束，不受资源实例替换影响。
 */
async function handleFavorite(): Promise<void> {
  if (pending.value) return
  const resource = props.entry.resource
  pending.value = true
  const token = ++requestToken
  try {
    const outcome = await toggleFavorite(resource)
    favState.value = props.entry.resource === resource
      ? outcome.isFavorite
      : isResourceFavorited(props.entry.resource)
  } catch {
    if (props.entry.resource !== resource) {
      favState.value = isResourceFavorited(props.entry.resource)
    }
  } finally {
    if (token === requestToken) {
      pending.value = false
    }
  }
}
</script>

<style scoped>
/* 普通收藏卡：中等层级；只用既有令牌；hover 仅轻微上浮 + 边框/阴影增强；不放大。 */
.home-resource-card {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition:
    transform var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.home-resource-card:hover {
  transform: translateY(-1px);
  border-color: var(--color-primary);
  box-shadow: var(--shadow-sm);
}

.home-resource-card:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 选中卡：轻量浅蓝描边（不放大、不高饱和）。 */
.home-resource-card--selected {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-sm);
}

.home-resource-card__select {
  position: relative;
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
}

.home-resource-card__cover {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 11;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: var(--bg-card);
  border-bottom: 1px solid var(--border-color);
}

/* 16:10 横向封面；object-fit: cover 保持主体中心；圆角由容器裁切。 */
.home-resource-card__cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-resource-card__cover-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.home-resource-card__info {
  flex: 1 1 auto;
  min-height: 66px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--bg-card);
}

.home-resource-card__name {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
  overflow-wrap: anywhere;
  max-width: 100%;
}

.home-resource-card__meta {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.home-resource-card__actions {
  position: relative;
  justify-content: flex-end;
  padding: 0 var(--spacing-sm) var(--spacing-xs);
  display: flex;
  gap: var(--spacing-xs);
}

.home-resource-card__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out);
}

.home-resource-card__action:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-resource-card__action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-resource-card__action:disabled {
  opacity: 0.55;
  cursor: default;
}

.home-resource-card__favorite--on {
  color: var(--color-primary);
}

.home-resource-card__action-icon {
  flex-shrink: 0;
}

@media (prefers-reduced-motion: reduce) {
  .home-resource-card,
  .home-resource-card__select,
  .home-resource-card:hover {
    transition: none;
    transform: none;
  }
}
</style>
