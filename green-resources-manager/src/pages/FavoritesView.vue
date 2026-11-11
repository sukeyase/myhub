<template>
  <div class="favorites-view">
    <div class="favorites-reading-surface" data-reading-surface="module">
      <!-- Round 4B：统一共享页头（名称/搜索/清空筛选入 actions 插槽） -->
      <AppPageHeader
        :title="$t('views.favorites.name')"
        :description="$t('views.favorites.description')"
        icon="favorites"
      >
        <template #actions>
          <div class="favorites-header-actions">
            <AppSearchField
              v-model="nameQuery"
              class="favorites-search-field"
              type="text"
              input-class="favorites-search"
              :placeholder="$t('common.favorites.searchPlaceholder')"
              :aria-label="$t('common.favorites.searchPlaceholder')"
              :clear-label="$t('search.clearSearch')"
              :show-clear="false"
            />
            <button
              v-if="hasActiveFilters"
              class="favorites-clear-btn"
              @click="clearFilters"
            >{{ $t('common.favorites.clearFilters') }}</button>
          </div>
        </template>
      </AppPageHeader>

      <div class="favorites-filters" v-if="typeOptions.length > 0 || tagOptions.length > 0">
        <div class="filter-row filter-row--types" v-if="typeOptions.length > 0">
          <span class="filter-label">{{ $t('common.favorites.typeFilterLabel') }}</span>
          <div class="favorites-type-options">
            <AppChip
              v-for="opt in typeOptions"
              :key="opt.type"
              class="favorites-type-chip"
              as="button"
              :active="selectedTypes.includes(opt.type)"
              @click="toggleType(opt.type)"
            >
              <span class="favorites-type-content">
                <AppIcon :name="opt.type" :size="18" decorative class="favorites-type-icon" />
                <span class="favorites-type-name">{{ opt.label }}</span>
                <span class="favorites-type-count">{{ opt.count }}</span>
              </span>
            </AppChip>
          </div>
        </div>
        <div class="filter-row filter-row--tags" v-if="tagOptions.length > 0">
          <details class="favorites-tag-disclosure" open>
            <summary class="favorites-tag-summary">
              <span class="filter-label">{{ $t('common.favorites.tagFilterLabel') }}</span>
              <span class="favorites-tag-option-count">{{ tagOptions.length }}</span>
              <AppIcon name="chevron-down" :size="16" decorative class="favorites-tag-chevron" />
            </summary>
            <div class="favorites-tag-options">
              <AppChip
                v-for="opt in tagOptions"
                :key="opt.tag"
                class="favorites-tag-chip"
                as="button"
                :active="selectedTags.includes(opt.tag)"
                @click="toggleTag(opt.tag)"
              >
                <span class="favorites-tag-content">
                  <span class="favorites-tag-name">{{ opt.tag }}</span>
                  <span class="favorites-tag-count">{{ opt.count }}</span>
                </span>
              </AppChip>
            </div>
          </details>
        </div>
      </div>

      <div
        v-if="selectedTags.length > 0"
        class="favorites-selected-tags"
      >
        <span class="favorites-selected-tags-label">
          {{ $t('common.favorites.selectedTagLabel') }}
        </span>
        <div class="favorites-selected-tags-list">
          <AppChip
            v-for="tag in selectedTags"
            :key="tag"
            class="favorites-selected-tag"
            as="button"
            :aria-label="$t('common.favorites.removeTag', { tag })"
            @click="toggleTag(tag)"
          >
            <span class="favorites-selected-tag-content">
              <span class="favorites-selected-tag-name">{{ tag }}</span>
              <AppIcon
                name="close"
                :size="14"
                decorative
                class="favorites-selected-tag-remove-icon"
              />
            </span>
          </AppChip>
        </div>
      </div>

      <!-- 非阻断提示条 -->
      <div v-if="noticeText" class="favorites-notice">{{ noticeText }}</div>
      <div v-if="reloadFailed" class="favorites-notice favorites-notice-error">
        {{ $t('common.favorites.reloadFailed') }}
        <button class="favorites-retry-inline" @click="retry">{{ $t('common.favorites.retry') }}</button>
      </div>

      <p
        v-if="!loading && !loadError"
        class="favorites-result-summary"
        role="status"
        aria-live="polite"
      >
        {{ $t('common.favorites.resultSummary', { count: filtered.length, loaded: rawItems.length }) }}
      </p>

      <!-- 加载状态（AppStateBlock） -->
      <AppStateBlock v-if="loading" state="loading" :description="$t('common.favorites.loading')" />

      <!-- 数据库失败状态（AppStateBlock） -->
      <AppStateBlock
        v-else-if="loadError"
        state="error"
        :title="$t('common.favorites.loadErrorTitle')"
        icon="warning"
        :action-label="$t('common.favorites.retry')"
        @action="retry"
      />

      <!-- 空状态：区分"无任何收藏"与"筛选无结果" -->
      <AppStateBlock
        v-else-if="rawItems.length === 0"
        state="empty"
        :title="$t('common.favorites.empty')"
        :description="$t('common.favorites.emptyHint')"
        icon="star-outline"
        illustration-semantic="favorites"
      />
      <AppStateBlock
        v-else-if="filtered.length === 0"
        state="empty"
        :title="$t('common.favorites.filteredEmpty')"
        icon="search"
        illustration-semantic="filter"
        :action-label="$t('common.favorites.clearFilters')"
        @action="clearFilters"
      />

      <!-- 收藏网格：复用统一 MediaCard -->
      <div v-else class="favorites-grid">
        <MediaCard
          v-for="fav in pagedItems"
          :key="fav.canonicalType + '::' + fav.reference.resourceId"
          :item="fav.resource"
          :type="cardTypeFor(fav)"
          :is-electron-environment="true"
          @click="openResource(fav)"
          @contextmenu.prevent="showCardMenu($event, fav)"
        />
      </div>

      <!-- 分页 -->
      <div v-if="totalPages > 1" class="favorites-pagination">
        <button :disabled="currentPage <= 1" @click="currentPage--">‹</button>
        <span>{{ currentPage }} / {{ totalPages }}</span>
        <button :disabled="currentPage >= totalPages" @click="currentPage++">›</button>
      </div>
    </div>

    <FunContextMenu
      :visible="resourceMenuVisible"
      :position="resourceMenuPosition"
      :menu-items="resourceMenuItems"
      @item-click="handleReferenceMenuItemClick"
    />
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import MediaCard from '../components/MediaCard.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import AppChip from '../components/common/AppChip.vue'
import { useFavorites, type HydratedFavorite } from '../composables/useFavorites'
import {
  useResourceReferenceMenu,
  type ResourceReferenceMenuAction,
  type ResourceReferenceMenuItem,
} from '../composables/useResourceReferenceMenu'
import { mediaCardTypeForResource } from '../utils/resourceTypeRegistry'
import { toggleFavorite } from '../services/favoriteService'
import { createResourceReference, normalizeResourceType } from '../utils/resourceReference'
import type { ResourceReference } from '../types/resourceReference'
import { isFavoritableResourceType, isResourceFavorited } from '../utils/favoriteStatus'
import { isKnownCategoryIdShape } from '../utils/categoryRoute'
import { buildResourceDeepLink } from '../utils/searchResultActions'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'

const PAGE_SIZE = 40

function favoriteResourceField(value: unknown): unknown {
  if (value && typeof value === 'object' && 'value' in value) return (value as { value: unknown }).value
  return value
}

function validFavoriteReference(item: HydratedFavorite): ResourceReference | null {
  const source = item?.reference
  const resource = item?.resource
  if (!source || !resource) return null
  const reference = createResourceReference(source.resourceId, item.canonicalType, source.pageId)
  const rawId = favoriteResourceField(resource.id)
  const rawType = favoriteResourceField(resource.resourceType)
  if (!reference || !reference.resourceId.trim() || !isKnownCategoryIdShape(reference.pageId)) return null
  if (typeof rawId !== 'string' || typeof rawType !== 'string') return null
  if (!isFavoritableResourceType(rawType)) return null
  if (reference.resourceType !== item.canonicalType || normalizeResourceType(rawType) !== reference.resourceType) return null
  if (
    reference.resourceId !== source.resourceId ||
    reference.resourceId !== rawId ||
    reference.resourceType !== source.resourceType ||
    reference.pageId !== source.pageId
  ) return null
  return reference
}

export default defineComponent({
  name: 'FavoritesView',
  components: { MediaCard, AppIcon, AppSearchField, AppPageHeader, AppStateBlock, AppChip, FunContextMenu },
  setup() {
    const router = useRouter()
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
    const { t } = useI18n()
    const fav = useFavorites()
    const referenceMenu = useResourceReferenceMenu<HydratedFavorite>()

    const currentPage = ref(1)
    const totalPages = computed(() =>
      Math.max(1, Math.ceil(fav.filtered.value.length / PAGE_SIZE))
    )
    const pagedItems = computed(() => {
      const start = (currentPage.value - 1) * PAGE_SIZE
      return fav.filtered.value.slice(start, start + PAGE_SIZE)
    })
    watch(
      [currentPage, pagedItems, fav.rawItems, fav.nameQuery, fav.selectedTypes, fav.selectedTags],
      () => referenceMenu.invalidate(),
      { flush: 'sync' },
    )
    watch(fav.filtered, () => {
      if (currentPage.value > totalPages.value) currentPage.value = 1
    })

    const hasActiveFilters = computed(() =>
      fav.nameQuery.value.trim() !== '' ||
      fav.selectedTypes.value.length > 0 ||
      fav.selectedTags.value.length > 0
    )

    const noticeText = computed(() => {
      const parts: string[] = []
      if (fav.truncated.value) {
        parts.push(t('common.favorites.noticeTruncated', { total: fav.total.value }))
      }
      const skipped = fav.skippedOrphans.value + fav.skippedInvalidRows.value
      if (skipped > 0) {
        parts.push(t('common.favorites.noticeSkipped', { count: skipped }))
      }
      if (fav.skippedPageIds.value.length > 0) {
        parts.push(t('common.favorites.noticeSkippedPages', { count: fav.skippedPageIds.value.length }))
      }
      return parts.join(' · ')
    })

    function toggleType(type: string): void {
      const arr = fav.selectedTypes.value
      fav.selectedTypes.value = arr.includes(type)
        ? arr.filter((x: string) => x !== type)
        : [...arr, type]
    }

    function toggleTag(tag: string): void {
      const arr = fav.selectedTags.value
      fav.selectedTags.value = arr.includes(tag)
        ? arr.filter((x: string) => x !== tag)
        : [...arr, tag]
    }

    function cardTypeFor(item: HydratedFavorite): string {
      return mediaCardTypeForResource(item.canonicalType)
    }

    /** 点击卡片 → ResourceReference 深链跳转，由目标页 GRV 统一打开详情（守卫零旁路） */
    function openResource(item: HydratedFavorite): void {
      const ref_ = validFavoriteReference(item)
      if (!ref_) return
      void workspaceStartRouteNavigation.push(buildResourceDeepLink(ref_))
    }

    function showCardMenu(event: MouseEvent, item: HydratedFavorite): void {
      const reference = validFavoriteReference(item)
      if (!reference) {
        referenceMenu.invalidate()
        return
      }
      const visibleAtOpen = pagedItems.value
      const pageAtOpen = currentPage.value
      const referenceAtOpen = item.reference
      const resourceAtOpen = item.resource
      const actions: ResourceReferenceMenuAction[] = [
        { key: 'openDetail', icon: 'eye', label: String(t('search.actions.openDetail')) },
        {
          key: 'toggleFavorite',
          icon: isResourceFavorited(item.resource) ? 'star-filled' : 'star-outline',
          label: String(t(isResourceFavorited(item.resource) ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff')),
        },
      ]
      referenceMenu.open(event, item, actions, () => {
        const currentReference = validFavoriteReference(item)
        return currentPage.value === pageAtOpen &&
          pagedItems.value === visibleAtOpen &&
          pagedItems.value.includes(item) &&
          item.reference === referenceAtOpen &&
          item.resource === resourceAtOpen &&
          currentReference !== null &&
          currentReference.resourceId === reference.resourceId &&
          currentReference.resourceType === reference.resourceType &&
          currentReference.pageId === reference.pageId
      })
    }

    async function handleReferenceMenuItemClick(item: ResourceReferenceMenuItem): Promise<void> {
      const consumed = referenceMenu.consume(item)
      if (!consumed) return
      const target = consumed.target
      if (!validFavoriteReference(target)) return
      if (consumed.key === 'openDetail') {
        openResource(target)
      } else if (consumed.key === 'toggleFavorite') {
        try {
          await toggleFavorite(target.resource)
          // 列表变化只由 favoriteService 广播交给 useFavorites 处理。
        } catch (_) {
          // favoriteService 已显示唯一失败提示；不预先改状态或列表。
        }
      }
    }

    onMounted(() => {
      fav.subscribe()
      fav.load()
    })

    onBeforeUnmount(() => {
      fav.dispose()
    })

    function retry(): void {
      fav.load()
    }

    return {
      // useFavorites 状态
      rawItems: fav.rawItems,
      filtered: fav.filtered,
      loading: fav.loading,
      loadError: fav.loadError,
      reloadFailed: fav.reloadFailed,
      truncated: fav.truncated,
      nameQuery: fav.nameQuery,
      selectedTypes: fav.selectedTypes,
      selectedTags: fav.selectedTags,
      typeOptions: fav.typeOptions,
      tagOptions: fav.tagOptions,
      clearFilters: fav.clearFilters,
      // 本组件
      currentPage, totalPages, pagedItems,
      hasActiveFilters, noticeText,
      toggleType, toggleTag, cardTypeFor, openResource, retry,
      referenceMenu,
      resourceMenuVisible: referenceMenu.visible,
      resourceMenuPosition: referenceMenu.position,
      resourceMenuItems: referenceMenu.menuItems,
      showCardMenu, handleReferenceMenuItemClick,
    }
  },
})
</script>

<style scoped>
.favorites-view {
  height: 100%;
  overflow-y: auto;
  padding: var(--spacing-lg) var(--spacing-xl);
  box-sizing: border-box;
}

.favorites-reading-surface {
  box-sizing: border-box;
  min-width: 0;
}

:root[data-theme="b"][data-color-scheme="light"] .favorites-view,
:root[data-theme="b"][data-color-scheme="dark"] .favorites-view {
  padding: var(--spacing-lg);
}

:root[data-theme="b"][data-color-scheme="light"] .favorites-reading-surface,
:root[data-theme="b"][data-color-scheme="dark"] .favorites-reading-surface {
  padding: var(--spacing-lg);
  border-radius: var(--radius-lg);
}

.favorites-view :deep(.app-page-header__actions) {
  flex: 1 1 100%;
  min-width: 0;
  justify-content: center;
  flex-wrap: wrap;
}

.favorites-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-inline: auto;
}

.favorites-search-field {
  flex: 1 1 22rem;
  min-width: 0;
  max-width: 100%;
}

.favorites-clear-btn,
.favorites-retry-inline {
  padding: 4px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.favorites-clear-btn {
  min-height: 2.75rem;
}

.favorites-filters {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
  margin-bottom: var(--spacing-lg);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.filter-label {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
}

.filter-row--types {
  align-items: center;
}

.favorites-type-options {
  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.favorites-type-chip,
.favorites-tag-chip {
  min-height: 2.75rem;
  max-width: 100%;
  text-align: left;
  white-space: normal;
}

.favorites-type-content,
.favorites-tag-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
}

.favorites-type-icon {
  flex: 0 0 1.125rem;
  width: 1.125rem;
  height: 1.125rem;
}

.favorites-type-name,
.favorites-tag-name {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.favorites-type-count,
.favorites-tag-count,
.favorites-tag-option-count {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

.favorites-tag-disclosure {
  flex: 1 1 100%;
  min-width: 0;
  border-top: 1px solid var(--border-color);
}

.favorites-tag-summary {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-height: 2.75rem;
  padding-block: var(--spacing-xs);
  color: var(--text-primary);
  cursor: pointer;
  list-style: none;
}

.favorites-tag-summary::-webkit-details-marker {
  display: none;
}

.favorites-tag-summary:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

.favorites-tag-chevron {
  flex: 0 0 auto;
  margin-inline-start: auto;
}

.favorites-tag-disclosure:not([open]) .favorites-tag-chevron {
  transform: rotate(-90deg);
}

.favorites-tag-options {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--spacing-sm);
  min-width: 0;
  padding-block: var(--spacing-sm) var(--spacing-md);
}

.favorites-selected-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  margin-bottom: var(--spacing-md);
}

.favorites-selected-tags-label {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.favorites-selected-tags-list {
  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.favorites-selected-tag {
  min-height: 2.75rem;
  max-width: 100%;
  text-align: left;
  white-space: normal;
}

.favorites-selected-tag-content {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  max-width: 100%;
}

.favorites-selected-tag-name {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.favorites-selected-tag-remove-icon {
  flex: 0 0 0.875rem;
  width: 0.875rem;
  height: 0.875rem;
  color: var(--text-secondary);
}

.favorites-notice {
  padding: 6px 12px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: rgba(251, 191, 36, 0.12);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.favorites-notice-error {
  background: rgba(239, 68, 68, 0.12);
}

.favorites-result-summary {
  margin: 0 0 var(--spacing-md);
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: 1.5;
}

.favorites-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 14px;
}

.favorites-pagination {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 16px 0;
}

.favorites-pagination button {
  padding: 2px 12px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.favorites-pagination button:disabled {
  opacity: 0.4;
  cursor: default;
}

</style>
