<template>
  <!--
    第23阶段 23A-07｜首页“我的收藏”主面板（中等层级毛玻璃面板）

    契约：
    - 数据只复用 useFavorites()（load / subscribe / dispose 三件套），不重造收藏状态、
      广播监听或缓存。挂载后 subscribe + load；卸载时 dispose() 恰好一次。
    - 只呈现收藏的叶子资源；不假设收藏链返回文件夹/媒体组/资源包收藏。
    - 跨窗口同步沿用 useFavorites 语义：false → 按 (规范身份,id) 精确移除；
      true → 300ms 防抖重载；重载失败保留当前列表并置 reloadFailed（非阻断提示）。
    - 类型胶囊只做客户端过滤（纯内存），不发起查询、不改 URL；空结果给区域级
      空状态并暴露 clear-filter 清除动作。
    - 收藏切换由 HomeResourceCard 按钮和本组件的右键菜单共同走 favoriteService.toggleFavorite；
      本组件不直接访问收藏 IPC，也不持有第二份收藏列表。
    - 空 / 加载 / 错误 / 重试语义与资源页共享（AppStateBlock）。
    - 全部样式沿用既有设计令牌与玻璃层规范；不新增主题专属资产。
  -->
  <section
    class="home-favorite-grid"
    :aria-label="$t('home.favorites')"
    data-testid="home-favorite-grid"
    data-reading-surface="module"
  >
    <h2 class="home-favorite-grid__title"><span class="home-scene-readable-text">{{ $t('home.favorites') }}</span></h2>

    <!-- 广播重载失败：非阻断提示，保留现有列表（可真实重试） -->
    <div
      v-if="reloadFailed && !loading && !loadError"
      class="home-favorite-grid__notice"
      role="status"
    >
      <span class="home-favorite-grid__notice-text">{{ $t('home.favoritesReloadFailed') }}</span>
      <button
        type="button"
        class="home-favorite-grid__notice-retry"
        @click="retry"
      >{{ $t('home.retry') }}</button>
    </div>

    <AppStateBlock
      v-if="loading"
      state="loading"
      :title="$t('home.favoritesLoading')"
    />
    <AppStateBlock
      v-else-if="isFavoritesError"
      state="error"
      :title="$t('home.favoritesLoadFailed')"
      :action-label="$t('home.retry')"
      @action="retry"
    />
    <AppStateBlock
      v-else-if="rawItems.length === 0"
      class="home-favorite-grid__empty"
      state="empty"
      :title="$t('home.noFavorites')"
      :description="$t('home.noFavoritesHint')"
      illustration-semantic="favorites"
    />
    <AppStateBlock
      v-else-if="hasTypeFilter && visibleEntries.length === 0"
      class="home-favorite-grid__empty"
      state="empty"
      :title="$t('home.typeEmptyFiltered')"
      :action-label="$t('home.typeClearFilter')"
      illustration-semantic="filter"
      @action="emit('clear-filter')"
    />
    <div
      v-else
      class="home-favorite-grid__items"
      role="list"
      :aria-label="$t('home.favorites')"
      data-testid="home-favorite-items"
    >
      <HomeResourceCard
        v-for="entry in visibleEntries"
        :key="entry.key"
        class="home-favorite-grid__item"
        :entry="entry"
        :selected="entry.key === selectedKey"
        @select="emit('select', $event)"
        @more="handleMore"
        @contextmenu="handleContextMenu"
      />
    </div>
    <FunContextMenu
      :visible="resourceMenuVisible"
      :position="resourceMenuPosition"
      :menu-items="resourceMenuItems"
      @item-click="handleReferenceMenuItemClick"
    />
  </section>
</template>

<script lang="ts">
export type { HomeFavoriteEntry, HomeFavoriteResource } from '../../types/homeFavoriteEntry'
</script>

<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, watch } from 'vue'
import type { Router } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppStateBlock from '../common/AppStateBlock.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import HomeResourceCard from './HomeResourceCard.vue'
import { useFavorites } from '../../composables/useFavorites'
import type { HydratedFavorite } from '../../composables/useFavorites'
import {
  useResourceReferenceMenu,
  type ResourceReferenceMenuAction,
  type ResourceReferenceMenuItem,
} from '../../composables/useResourceReferenceMenu'
import { createResourceReference, normalizeResourceType } from '../../utils/resourceReference'
import { isKnownCategoryIdShape } from '../../utils/categoryRoute'
import { isFavoritableResourceType, isResourceFavorited } from '../../utils/favoriteStatus'
import { toggleFavorite } from '../../services/favoriteService'
import { buildResourceDeepLink } from '../../utils/searchResultActions'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import { HOME_TYPE_CHIPS, HOME_TYPE_ALL_ID, findHomeTypeChip } from '../../config/homeTypeChips'
import type { IconKey } from '../../utils/iconRegistry'
import type { HomeFavoriteEntry, HomeFavoriteResource, MaybeField } from '../../types/homeFavoriteEntry'

const props = defineProps<{
  /** 首页局部类型过滤 id（homeTypeSelection；HOME_TYPE_ALL_ID 为全部） */
  typeFilterId: string
  /** 当前选中卡身份键（只驱动描边；右栏接线在 23A-10 之后） */
  selectedKey: string
}>()

const emit = defineEmits<{
  select: [entry: HomeFavoriteEntry]
  more: [entry: HomeFavoriteEntry, event: MouseEvent]
  'clear-filter': []
}>()

const { t } = useI18n()
const router = getCurrentInstance()?.appContext.config.globalProperties.$router as Router | undefined
const referenceMenu = useResourceReferenceMenu<HomeFavoriteEntry>()

// 收藏数据唯一来源：useFavorites（load / subscribe / dispose）。本组件只消费，不改实现。
const fav = useFavorites()
const rawItems = fav.rawItems
const loading = fav.loading
const loadError = fav.loadError
const reloadFailed = fav.reloadFailed

/** 封面候选字段（按序取第一个非空真实值；singleImage 资源文件本身即封面）。 */
const COVER_FIELDS: readonly string[] = [
  'coverPath', 'cover', 'thumbnail', 'coverImage', 'image', 'favicon', 'icon',
]

function readString(value: MaybeField<string> | undefined): string {
  const raw = BaseResources.extractPrimitiveValue(value)
  return typeof raw === 'string' ? raw : ''
}

function deriveCover(resource: HomeFavoriteResource, canonicalType: string): string {
  for (const field of COVER_FIELDS) {
    const fieldValue = resource[field as keyof HomeFavoriteResource]
    const value = readString(fieldValue as MaybeField<string> | undefined)
    if (value) return value
  }
  if (canonicalType === 'singleImage') {
    return readString(resource.resourcePath)
  }
  return ''
}

/** 格式：从真实 resourcePath 末段扩展名派生（无扩展名返回空串，不伪造 PC/1080P/EPUB/JPG）。 */
function deriveFormat(resource: HomeFavoriteResource): string {
  const resourcePath = readString(resource.resourcePath)
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 规范身份 → 胶囊映射（唯一事实来源 homeTypeChips.ts）；防御用真实规范串与 other 图标。 */
function chipMetaFor(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

function buildEntry(item: HydratedFavorite): HomeFavoriteEntry {
  const resource: HomeFavoriteResource = item.resource
  const meta = chipMetaFor(item.canonicalType)
  const key = item.reference.pageId + '::' + item.canonicalType + '::' + item.reference.resourceId
  return {
    key,
    resourceId: item.reference.resourceId,
    canonicalType: item.canonicalType,
    pageId: item.reference.pageId,
    name: readString(resource.name),
    cover: deriveCover(resource, item.canonicalType),
    format: deriveFormat(resource),
    typeLabelKey: meta.labelKey,
    iconKey: meta.iconKey,
    resource,
  }
}

/** 全部收藏条目（真实水合）。 */
const entries = computed<HomeFavoriteEntry[]>(() => rawItems.value.map(buildEntry))

/** 类型胶囊客户端过滤后的可见集合（纯内存；不发起查询、不改 URL）。 */
const visibleEntries = computed<HomeFavoriteEntry[]>(() => {
  const chip = findHomeTypeChip(props.typeFilterId)
  if (!chip || chip.id === HOME_TYPE_ALL_ID) return entries.value
  if (chip.kind !== 'resourceTypes' || chip.resourceTypes.length === 0) return []
  return entries.value.filter((entry) => chip.resourceTypes.includes(entry.canonicalType))
})
watch([visibleEntries, () => props.typeFilterId], () => referenceMenu.invalidate(), { flush: 'sync' })

function validEntryReference(entry: HomeFavoriteEntry) {
  const rawId = readString(entry.resource.id)
  const rawType = readString(entry.resource.resourceType)
  const reference = createResourceReference(entry.resourceId, entry.canonicalType, entry.pageId)
  if (!reference || !reference.resourceId.trim() || !isKnownCategoryIdShape(reference.pageId)) return null
  if (!isFavoritableResourceType(rawType)) return null
  if (
    rawId !== reference.resourceId ||
    reference.resourceType !== entry.canonicalType ||
    normalizeResourceType(rawType) !== reference.resourceType ||
    reference.pageId !== entry.pageId
  ) return null
  return reference
}

function openReferenceMenu(event: MouseEvent, entry: HomeFavoriteEntry): void {
  const reference = validEntryReference(entry)
  if (!reference) {
    referenceMenu.invalidate()
    return
  }
  const entriesAtOpen = visibleEntries.value
  const filterAtOpen = props.typeFilterId
  const resourceAtOpen = entry.resource
  const keyAtOpen = entry.key
  const isFavorite = isResourceFavorited(entry.resource)
  const actions: ResourceReferenceMenuAction[] = [
    { key: 'openDetail', icon: 'eye', label: String(t('search.actions.openDetail')) },
    {
      key: 'toggleFavorite',
      icon: isFavorite ? 'star-filled' : 'star-outline',
      label: String(t(isFavorite ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff')),
    },
  ]
  referenceMenu.open(event, entry, actions, () => {
    const currentReference = validEntryReference(entry)
    return props.typeFilterId === filterAtOpen &&
      visibleEntries.value === entriesAtOpen &&
      visibleEntries.value.includes(entry) &&
      entry.key === keyAtOpen &&
      entry.resource === resourceAtOpen &&
      currentReference !== null &&
      currentReference.resourceId === reference.resourceId &&
      currentReference.resourceType === reference.resourceType &&
      currentReference.pageId === reference.pageId
  })
}

function handleMore(entry: HomeFavoriteEntry, event: MouseEvent): void {
  openReferenceMenu(event, entry)
  emit('more', entry, event)
}

function handleContextMenu(entry: HomeFavoriteEntry, event: MouseEvent): void {
  openReferenceMenu(event, entry)
}

async function handleReferenceMenuItemClick(item: ResourceReferenceMenuItem): Promise<void> {
  const consumed = referenceMenu.consume(item)
  if (!consumed) return
  const entry = consumed.target
  const reference = validEntryReference(entry)
  if (!reference) return
  if (consumed.key === 'openDetail') {
    if (!router) return
    router.push(buildResourceDeepLink(reference)).catch(() => { /* 忽略导航冗余错误 */ })
  } else if (consumed.key === 'toggleFavorite') {
    try {
      await toggleFavorite(entry.resource)
      // useFavorites remains the only list owner; its existing favorite broadcast updates this grid.
    } catch (_) {
      // favoriteService owns the single failure toast and leaves committed state unchanged.
    }
  }
}

/** 是否存在局部类型过滤（决定过滤命中 0 条时的区域级空状态与清除动作）。 */
const hasTypeFilter = computed<boolean>(() => {
  const chip = findHomeTypeChip(props.typeFilterId)
  return chip !== null && chip.id !== HOME_TYPE_ALL_ID
})

/**
 * 收藏能力缺失（useFavorites 的 API_NOT_AVAILABLE 防御路径，仅测试/异常环境可达）
 * 不是用户数据加载失败，不应误报为错误块；此处回落到空状态。真实 DB 失败才呈现错误态。
 */
const isFavoritesError = computed<boolean>(() => Boolean(loadError.value) && loadError.value !== 'API_NOT_AVAILABLE')

const resourceMenuVisible = referenceMenu.visible
const resourceMenuPosition = referenceMenu.position
const resourceMenuItems = referenceMenu.menuItems

/** 真实重试：重新调用 useFavorites.load（AppStateBlock 重试按钮与广播失败提示共用）。 */
function retry(): void {
  fav.load()
}

onMounted(() => {
  fav.subscribe()
  fav.load()
})

onBeforeUnmount(() => {
  // 恰好一次：清理广播订阅 + 防抖计时器 + 存活标记，阻止卸载后晚到结果回写。
  fav.dispose()
})
</script>

<style scoped>
/* Empty collections should not displace populated sections below the fold. */
.home-favorite-grid__empty {
  padding: var(--spacing-sm) var(--spacing-md);
}
.home-favorite-grid__empty :deep(.app-state-block__illustration) {
  width: 48px;
  max-height: 48px;
  object-fit: contain;
}
.home-favorite-grid__empty :deep(.app-state-block__title) {
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}

/* “我的收藏”主面板：中等层级毛玻璃面板；沿用既有 home 分区面板规范（令牌 + 玻璃层）。 */
.home-favorite-grid {
  margin-bottom: var(--spacing-3xl);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  padding: var(--spacing-lg);
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-favorite-grid__title {
  margin: 0 0 var(--spacing-lg) 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  color: var(--text-primary);
}

/* 非阻断同步提示条：保留列表 + 可重试 */
.home-favorite-grid__notice {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--radius-md);
  background: var(--status-warning-soft);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.home-favorite-grid__notice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-favorite-grid__notice-retry {
  flex: 0 0 auto;
  min-height: 44px;
  font-size: var(--font-size-compact);
  line-height: var(--line-height-base);
  padding: 2px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.home-favorite-grid__notice-retry:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-favorite-grid__notice-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 普通收藏卡网格：由实际主区宽度决定列数，单卡限制在 170～220px，避免 800px 窗口被拉成整页宽。 */
.home-favorite-grid__items {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 165px), 1fr));
  justify-content: start;
  gap: var(--spacing-md);
  min-width: 0;
}

/* 窄窗口只收紧面板内距；卡片仍按内容轴上限排列，不强制整宽。 */
@media (max-width: 800px) {
  .home-favorite-grid {
    padding: var(--spacing-lg);
  }
}
</style>
