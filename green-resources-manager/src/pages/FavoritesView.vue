<template>
  <div class="favorites-view">
    <div class="favorites-reading-surface" data-reading-surface="module">
      <!-- Round 4B：统一共享页头（名称/搜索/清空筛选入 actions 插槽） -->
      <AppPageHeader layout="page"
        :title="$t('views.favorites.name')"
        :description="$t('views.favorites.description')"
        icon="favorites"
      >
        <template #actions>
          <div class="favorites-header-actions">
            <ResourceViewOptions v-model="viewMode" v-model:cover-fit="coverFit" />
            <AppButton v-if="creatorFilter" type="secondary" size="sm" variant="soft" class="creator-filter" @click="creatorFilter = null">
              {{ $t('common.resourceView.clearCreator', { name: creatorFilter.name }) }}
            </AppButton>
            <AppSearchField size="sm"
              v-model="nameQuery"
              class="favorites-search-field"
              type="text"
              input-class="favorites-search"
              :placeholder="$t('common.favorites.searchPlaceholder')"
              :ariaLabel="$t('common.favorites.searchPlaceholder')"
              :clear-label="$t('search.clearSearch')"
              :show-clear="false"
            />
            <AppButton
              v-if="hasActiveFilters"
              type="secondary"
              size="sm"
              variant="soft"
              class="favorites-clear-btn"
              @click="clearFilters"
            >{{ $t('common.favorites.clearFilters') }}</AppButton>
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
                <AppIcon :name="opt.type === 'videoFolder' ? 'anime' : opt.type" :size="18" decorative class="favorites-type-icon" />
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
        <AppButton type="danger" size="sm" variant="soft" class="favorites-retry-inline" @click="retry">
          {{ $t('common.favorites.retry') }}
        </AppButton>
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
      <div v-else-if="loadError" class="favorites-load-error">
        <AppStateBlock state="error" :title="$t('common.favorites.loadErrorTitle')" icon="warning" />
        <AppButton type="danger" size="sm" variant="soft" class="app-state-block__action" @click="retry">
          {{ $t('common.favorites.retry') }}
        </AppButton>
      </div>

      <!-- 空状态：区分"无任何收藏"与"筛选无结果" -->
      <CharacterEmptyScene
        v-else-if="rawItems.length === 0 || filtered.length === 0"
        variant="favorites"
      >
        <AppStateBlock
          v-if="rawItems.length === 0"
          state="empty"
          :title="$t('common.favorites.empty')"
          :description="$t('common.favorites.emptyHint')"
          icon="star-outline"
          illustration-semantic="favorites"
          :action-label="$t('views.home.name')"
          @action="openHome"
        />
        <AppStateBlock
          v-else
          state="empty"
          :title="$t('common.favorites.filteredEmpty')"
          icon="search"
          illustration-semantic="filter"
          :action-label="$t('common.favorites.clearFilters')"
          @action="clearFilters"
        />
      </CharacterEmptyScene>

      <!-- 收藏网格：复用统一 MediaCard -->
      <ResourceLibraryCollection
        v-else
        :class="{ 'favorites-grid': viewMode === 'grid' }"
        :items="pagedItems"
        :item-key="coverIdentity"
        :view-mode="viewMode"
        :custom-layout-style="legacyGridStyle"
        :single-column-on-mobile="false"
      >
        <template #item="{ item: fav, viewMode: itemViewMode }">
          <MediaCard
            :aggregate-read-only="itemViewMode !== 'grid'"
            :resource-library-presentation="itemViewMode === 'list'"
            :masonry="itemViewMode === 'masonry'"
            :masonry-cover-fit="coverFit"
            :data-library-cover-fit="itemViewMode !== 'list' ? coverFit : undefined"
            :cover-identity="coverIdentity(fav)"
            :masonry-favorite="canFavoriteCard(fav)"
            :favorite-pending="cardFavorite.pending.has(coverIdentity(fav))"
            :masonry-menu-label="$t('common.resourceView.menu')"
            @creator-click="handleCreatorClick"
            @favorite-toggle="toggleCardFavorite(fav)"
            @masonry-menu="showCardMenu($event, fav)"
            :item="fav.resource"
            :type="cardTypeFor(fav)"
            :is-electron-environment="true"
            :is-selected="selectedFavorite === fav"
            :is-detail-selected="itemViewMode !== 'grid' && selectedFavorite === fav"
            role="button"
            tabindex="0"
            data-quicklook-selectable="true"
            :aria-current="selectedFavorite === fav ? 'true' : undefined"
            :data-quicklook-key="`${fav.reference.pageId}::${fav.canonicalType}::${fav.reference.resourceId}`"
            @click="selectFavorite(fav)"
            @dblclick.stop="handleFavoriteDoubleClick($event, fav)"
            @keydown.capture="handleFavoriteKeydown($event, fav)"
            @contextmenu.prevent="showCardMenu($event, fav)"
          />
        </template>
      </ResourceLibraryCollection>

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
import { defineComponent, ref, shallowRef, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import MediaCard from '../components/MediaCard.vue'
import ResourceLibraryCollection from '../components/resource-library/ResourceLibraryCollection.vue'
import ResourceViewOptions from '../components/resource-library/ResourceViewOptions.vue'
import { useResourceViewPreference } from '../composables/useResourceViewPreference'
import { useResourceCardFavorite } from '../composables/useResourceCardFavorite'
import { canOpenCoverStudio, resourceCoverTarget } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { canOpenDossierStudio, openDossierEntity, studioMenuAction } from '../components/dossier/dossierStudio'
import { navigateToEditorialFacet } from '../utils/facetRoute'
import { matchesEditorialCreator, type EditorialCreatorSelection } from '../components/media-card/editorialCredit'
import AppButton from '../components/common/AppButton.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import CharacterEmptyScene from '../components/home/CharacterEmptyScene.vue'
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
import { useQuickLookContext } from '../composables/useQuickLookContext'
import { hasBlockingShortcutOverlay, isNestedQuickLookInteractiveTarget } from '../utils/quickLookShortcutGuards'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useRoute, useRouter } from 'vue-router'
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
  components: { MediaCard, ResourceLibraryCollection, ResourceViewOptions, AppButton, AppIcon, AppSearchField, AppPageHeader, AppStateBlock, CharacterEmptyScene, AppChip, FunContextMenu },
  setup() {
    const router = useRouter()
    const route = useRoute()
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
    const { t } = useI18n()
    const fav = useFavorites()
    const referenceMenu = useResourceReferenceMenu<HydratedFavorite>()
    const quickLook = useQuickLookContext()

    const viewMode = useResourceViewPreference('favorites', 'masonry')
    const coverFit = ref<'cover' | 'contain'>('cover')
    const creatorFilter = ref<EditorialCreatorSelection | null>(null)
    function handleCreatorClick(selection: EditorialCreatorSelection) {
      if (!navigateToEditorialFacet(router, selection, workspaceStartRouteNavigation)) creatorFilter.value = selection
    }
    const cardFavorite = useResourceCardFavorite()
    const coverIdentity = (item: HydratedFavorite) => JSON.stringify(['favorites', item.reference.pageId, item.canonicalType, item.reference.resourceId])
    const canFavoriteCard = (item: HydratedFavorite) => validFavoriteReference(item) !== null
    function toggleCardFavorite(item: HydratedFavorite) {
      if (!canFavoriteCard(item) || !pagedItems.value.includes(item)) return
      return cardFavorite.toggle(coverIdentity(item), item.resource)
    }
    const legacyGridStyle = computed(() => ({
      gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
      gap: '14px',
      padding: '0',
    }))
    const currentPage = ref(1)
    watch(creatorFilter, () => { currentPage.value = 1 })
    const selectedFavorite = shallowRef<HydratedFavorite | null>(null)
    const filtered = computed(() => {
      const selection = creatorFilter.value
      return selection ? fav.filtered.value.filter(item => matchesEditorialCreator(item.resource, selection)) : fav.filtered.value
    })
    const totalPages = computed(() =>
      Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE))
    )
    const pagedItems = computed(() => {
      const start = (currentPage.value - 1) * PAGE_SIZE
      return filtered.value.slice(start, start + PAGE_SIZE)
    })
    watch(
      [currentPage, pagedItems, fav.rawItems, fav.nameQuery, fav.selectedTypes, fav.selectedTags],
      () => referenceMenu.invalidate(),
      { flush: 'sync' },
    )
    watch(filtered, () => {
      if (currentPage.value > totalPages.value) currentPage.value = 1
      const selected = selectedFavorite.value
      if (selected && !filtered.value.includes(selected)) {
        selectedFavorite.value = filtered.value.find(item => coverIdentity(item) === coverIdentity(selected)) ?? null
      }
    })

    const hasActiveFilters = computed(() =>
      creatorFilter.value !== null ||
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

    function openFavoriteResource(item: HydratedFavorite): Promise<boolean> {
      const ref_ = validFavoriteReference(item)
      if (!ref_) return Promise.resolve(false)
      const detail = buildResourceDeepLink(ref_)
      if (typeof detail !== 'object' || detail === null || !('query' in detail)) return Promise.resolve(false)
      return workspaceStartRouteNavigation.push({
        ...detail,
        query: { ...detail.query, action: 'open' },
      })
    }

    function selectFavorite(item: HydratedFavorite): void {
      if (!validFavoriteReference(item)) return
      const index = filtered.value.indexOf(item)
      if (index >= 0) currentPage.value = Math.floor(index / PAGE_SIZE) + 1
      selectedFavorite.value = item
    }

    function handleFavoriteDoubleClick(event: MouseEvent, item: HydratedFavorite): void {
      if (!isNestedQuickLookInteractiveTarget(event.target, event.currentTarget)) openResource(item)
    }

    function handleFavoriteKeydown(event: KeyboardEvent, item: HydratedFavorite): void {
      if (hasBlockingShortcutOverlay(false)) return
      const target = event.target
      if (isNestedQuickLookInteractiveTarget(target, event.currentTarget)) return
      if (target instanceof Element) {
        if (target.closest('input, select, textarea, [contenteditable="true"], audio, video')) return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        selectFavorite(item)
        openResource(item)
      } else if (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') {
        event.preventDefault()
        event.stopPropagation()
        selectFavorite(item)
        quickLook.openSelected()
      }
    }

    const unregisterQuickLook = quickLook.register<HydratedFavorite>({
      scope: 'favorites',
      getOrderedItems: () => filtered.value,
      getSelectedItem: () => selectedFavorite.value,
      getKey: item => {
        const reference = validFavoriteReference(item)
        return reference ? `${reference.pageId}::${reference.resourceType}::${reference.resourceId}` : null
      },
      getResource: item => item.resource,
      getResourceType: item => item.canonicalType,
      getTitle: item => String(favoriteResourceField(item.resource?.name) ?? ''),
      getSubtitle: item => item.canonicalType,
      selectItem: selectFavorite,
      openItem: item => openFavoriteResource(item),
      isActive: () => route.name === 'favorites',
    })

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
      if (canOpenCoverStudio()) actions.push({ key: 'change-cover', icon: 'manga', label: '更换封面' })
      if (canOpenDossierStudio()) actions.push(studioMenuAction())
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
      const reference = validFavoriteReference(target)
      if (!reference) return
      if (consumed.key === 'change-cover') {
        const cover = resourceCoverTarget(reference.resourceType, reference.resourceId)
        if (cover) openUnifiedCoverStudio(cover)
      } else if (consumed.key === 'dossier') {
        openDossierEntity(reference.resourceType, reference.resourceId)
      } else if (consumed.key === 'openDetail') {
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
      unregisterQuickLook()
      fav.dispose()
    })

    function retry(): void {
      fav.load()
    }

    return {
      openHome: () => workspaceStartRouteNavigation.push({ name: 'home' }),
      // useFavorites 状态
      rawItems: fav.rawItems,
      filtered,
      loading: fav.loading,
      loadError: fav.loadError,
      reloadFailed: fav.reloadFailed,
      truncated: fav.truncated,
      nameQuery: fav.nameQuery,
      selectedTypes: fav.selectedTypes,
      selectedTags: fav.selectedTags,
      typeOptions: fav.typeOptions,
      tagOptions: fav.tagOptions,
      clearFilters: () => {
        creatorFilter.value = null
        fav.clearFilters()
      },
      viewMode, coverFit, creatorFilter, handleCreatorClick, coverIdentity, canFavoriteCard, cardFavorite, toggleCardFavorite, legacyGridStyle,
      // 本组件
      currentPage, totalPages, pagedItems,
      selectedFavorite,
      hasActiveFilters, noticeText,
      toggleType, toggleTag, cardTypeFor, openResource, selectFavorite, handleFavoriteDoubleClick, handleFavoriteKeydown, retry,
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
  padding-inline: var(--page-gutter-x);
  padding-block-end: var(--spacing-lg);
  box-sizing: border-box;
}

.favorites-reading-surface {
  padding-inline: var(--spacing-lg);
  padding-block-end: var(--spacing-md);
  box-sizing: border-box;
  min-width: 0;
}

:root[data-theme="b"][data-color-scheme="light"] .favorites-reading-surface,
:root[data-theme="b"][data-color-scheme="dark"] .favorites-reading-surface {
  border-width: 0;
  outline: 1px solid var(--border-color);
  outline-offset: -1px;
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
  justify-content: flex-start;
  gap: var(--page-toolbar-gap);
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

.favorites-load-error {
  display: grid;
  justify-items: center;
  gap: var(--spacing-md);
  padding-block: var(--spacing-2xl);
}

.favorites-load-error :deep(.app-state-block) {
  padding-block: 0;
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
.favorites-tag-chip,
.favorites-selected-tag {
  min-height: 32px;
  max-width: 100%;
  text-align: left;
  white-space: normal;
}

.favorites-filters .app-chip,
.favorites-selected-tags .app-chip {
  border-color: transparent;
  font-size: var(--font-size-compact, 13px);
}

.favorites-filters .app-chip:hover:not(:disabled),
.favorites-selected-tags .app-chip:hover:not(:disabled) {
  border-color: transparent;
  background: var(--color-primary-soft);
}

.favorites-filters .app-chip--active,
.favorites-selected-tags .app-chip {
  background: var(--color-primary-soft);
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
  min-height: 32px;
  box-sizing: border-box;
  padding-block: var(--spacing-xs);
  color: var(--text-primary);
  cursor: pointer;
  list-style: none;
}

@media (pointer: coarse) {
  .favorites-type-chip,
  .favorites-tag-chip,
  .favorites-selected-tag,
  .favorites-tag-summary {
    min-height: 44px;
  }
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
