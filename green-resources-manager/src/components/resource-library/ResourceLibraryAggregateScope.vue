<template>
  <div class="resource-library-aggregate-scope">
    <AdaptiveWorkspaceShell
      class="generic-resource-workspace resource-library-aggregate-scope__workspace"
      :left-open="leftPanelVisible"
      :right-open="rightPanelVisible"
      :left-label="t('views.resourceLibraryAggregate.leftPanelLabel')"
      :right-label="t('views.resourceLibraryAggregate.rightPanelLabel')"
      :overlay-close-rail="true"
      :resizable="true"
      :left-width-rem="leftWidthRem"
      :right-width-rem="rightWidthRem"
      :left-width-min-rem="leftWidthMinRem"
      :right-width-min-rem="rightWidthMinRem"
      :left-width-max-rem="leftWidthMaxRem"
      :right-width-max-rem="rightWidthMaxRem"
      :layout-pressure="layoutPressure"
      :persistence-error="persistenceError ? t('views.resourceLibraryAggregate.panelPersistenceError') : ''"
      :persistence-retry-label="t('views.resourceLibraryAggregate.retry')"
      @update:left-open="handleLeftPanelUpdate"
      @update:right-open="handleRightPanelUpdate"
      @viewport-mode="setViewportMode"
      @update:host-width="setHostWidth"
      @resize-start="beginResize"
      @update:left-width-rem="updateLeftWidth"
      @update:right-width-rem="updateRightWidth"
      @commit:left-width-rem="commitLeftWidth"
      @commit:right-width-rem="commitRightWidth"
      @cancel:left-width-rem="cancelLeftResize"
      @cancel:right-width-rem="cancelRightResize"
      @retry:persistence="retryPersistence"
    >
      <template #header>
        <div class="resource-library-aggregate-scope__header">
          <div class="resource-library-scope__heading">
            <h1 class="resource-library-scope__title">{{ t('views.resource-library.name') }}</h1>
            <p class="resource-library-scope__subtitle">{{ t('views.resourceLibraryAggregate.subtitle') }}</p>
          </div>
          <button
            type="button"
            class="resource-library-scope__text-button resource-library-aggregate-scope__category-center"
            @click="workspaceStartRouteNavigation.push({ name: 'category-center' })"
          >
            {{ t('views.category-center.name') }}
          </button>
          <div class="resource-library-scope__summary" aria-live="polite">
            <span>{{ t('views.resourceLibraryAggregate.matchedCount', { count: controller.totalCount.value }) }}</span>
            <span class="resource-library-scope__loaded-count">
              {{ t('views.resourceLibraryAggregate.loadedCount', { count: controller.loadedCount.value }) }}
            </span>
          </div>
        </div>
      </template>

      <template #left>
        <div
          class="resource-library-scope__filters"
          role="group"
          :aria-label="t('views.resourceLibraryAggregate.filtersTitle')"
        >
          <section
            class="resource-library-scope__filter-section"
            :aria-label="t('views.resourceLibraryAggregate.typeTitle')"
          >
            <h2 class="resource-library-scope__section-title">
              {{ t('views.resourceLibraryAggregate.typeTitle') }}
            </h2>
            <div class="resource-library-scope__choices" role="group" :aria-label="t('views.resourceLibraryAggregate.filterByType')">
              <button
                type="button"
                class="resource-library-scope__choice"
                :class="{ 'resource-library-scope__choice--selected': controller.selectedType.value === null }"
                :aria-pressed="controller.selectedType.value === null"
                data-testid="resource-library-type-all"
                @click="controller.setTypeFilter(null)"
              >
                <span>{{ t('views.resourceLibraryAggregate.allTypes') }}</span>
                <span class="resource-library-scope__facet-count">{{ controller.loadedCount.value }}</span>
              </button>
              <button
                v-for="facet in typeFacetOptions"
                :key="facet.resourceType"
                type="button"
                class="resource-library-scope__choice"
                :class="{ 'resource-library-scope__choice--selected': controller.selectedType.value === facet.resourceType }"
                :aria-pressed="controller.selectedType.value === facet.resourceType"
                :data-testid="`resource-library-type-${facet.resourceType}`"
                @click="controller.setTypeFilter(facet.resourceType)"
              >
                <span>{{ facet.label }}</span>
                <span class="resource-library-scope__facet-count">{{ facet.count }}</span>
              </button>
            </div>
            <p v-if="status === 'ready' && typeFacetOptions.length === 0" class="resource-library-scope__muted">
              {{ t('views.resourceLibraryAggregate.emptyTypeFacets') }}
            </p>
          </section>

          <section
            class="resource-library-scope__filter-section"
            :aria-label="t('views.resourceLibraryAggregate.tagsTitle')"
          >
            <div class="resource-library-scope__section-heading">
              <h2 class="resource-library-scope__section-title">
                {{ t('views.resourceLibraryAggregate.tagsTitle') }}
              </h2>
              <button
                v-if="controller.selectedTags.value.length > 0"
                type="button"
                class="resource-library-scope__text-button"
                data-testid="resource-library-clear-tags"
                @click="controller.setTagFilters([])"
              >
                {{ t('views.resourceLibraryAggregate.clearTags') }}
              </button>
            </div>
            <div v-if="controller.tagFacets.value.length > 0" class="resource-library-scope__tag-list">
              <button
                v-for="facet in controller.tagFacets.value"
                :key="facet.tagCanonical"
                type="button"
                class="resource-library-scope__tag"
                :class="{ 'resource-library-scope__tag--selected': controller.selectedTags.value.includes(facet.tagCanonical) }"
                :aria-pressed="controller.selectedTags.value.includes(facet.tagCanonical)"
                :aria-label="t('views.resourceLibraryAggregate.filterByTag', { tag: facet.tagDisplay })"
                data-testid="resource-library-tag-filter"
                @click="toggleTagFilter(facet.tagDisplay)"
              >
                <span>{{ facet.tagDisplay }}</span>
                <span class="resource-library-scope__facet-count">{{ facet.count }}</span>
              </button>
            </div>
            <p v-else-if="status === 'ready'" class="resource-library-scope__muted">
              {{ t('views.resourceLibraryAggregate.emptyTagFacets') }}
            </p>
          </section>

          <button
            v-if="hasActiveFilters"
            type="button"
            class="resource-library-scope__clear-button"
            data-testid="resource-library-clear-filters"
            @click="controller.clearFilters()"
          >
            {{ t('views.resourceLibraryAggregate.clearFilters') }}
          </button>
        </div>
      </template>

      <template #main>
        <section class="resource-library-scope__main" :aria-label="t('views.resourceLibraryAggregate.collectionLabel')">
          <div class="resource-library-scope__toolbar">
            <div class="resource-library-scope__search">
              <div class="resource-library-scope__control resource-library-scope__search-label">
                <label :for="searchInputId">
                  {{ t('views.resourceLibraryAggregate.searchLabel') }}
                </label>
                <AppSearchField
                  ref="searchField"
                  class="resource-library-scope__search-field"
                  :model-value="controller.searchQuery.value"
                  :input-id="searchInputId"
                  :placeholder="t('views.resourceLibraryAggregate.searchPlaceholder')"
                  :ariaLabel="t('views.resourceLibraryAggregate.searchLabel')"
                  :clear-label="t('views.resourceLibraryAggregate.clearSearch')"
                  type="search"
                  :show-clear="false"
                  input-test-id="resource-library-search"
                  @input="handleSearchInput"
                  @keydown.esc="handleSearchEscape"
                />
              </div>
              <button
                v-if="controller.searchQuery.value.length > 0"
                type="button"
                class="resource-library-scope__text-button"
                data-testid="resource-library-clear-search"
                @click="clearSearch"
              >
                {{ t('views.resourceLibraryAggregate.clearSearch') }}
              </button>
            </div>
            <div class="resource-library-scope__controls" role="group" :aria-label="t('views.resourceLibraryAggregate.collectionControls')">
              <label class="resource-library-scope__control">
                <span>{{ t('views.resourceLibraryAggregate.sortLabel') }}</span>
                <select :value="sortSelection" data-testid="resource-library-sort" @change="handleSortChange">
                  <option value="name:asc">{{ t('views.resourceLibraryAggregate.sortNameAscending') }}</option>
                  <option value="name:desc">{{ t('views.resourceLibraryAggregate.sortNameDescending') }}</option>
                  <option value="resourceType:asc">{{ t('views.resourceLibraryAggregate.sortTypeAscending') }}</option>
                  <option value="resourceType:desc">{{ t('views.resourceLibraryAggregate.sortTypeDescending') }}</option>
                </select>
              </label>
              <label class="resource-library-scope__control resource-library-scope__page-size-control">
                <span>{{ t('views.resourceLibraryAggregate.pageSizeLabel') }}</span>
                <select :value="controller.pageSize.value" data-testid="resource-library-page-size" @change="handlePageSizeChange">
                  <option v-for="size in pageSizeOptions" :key="size" :value="size">{{ size }}</option>
                </select>
              </label>
            </div>
          </div>

          <div
            v-if="status === 'ready' && controller.pageFailures.value.length > 0"
            class="resource-library-scope__partial-warning"
            role="status"
          >
            <p>{{ t('views.resourceLibraryAggregate.partialFailures', { count: controller.pageFailures.value.length }) }}</p>
            <button type="button" class="resource-library-scope__retry-button" @click="controller.load()">
              {{ t('views.resourceLibraryAggregate.retry') }}
            </button>
          </div>

          <ResourceCollectionGrid
            class="resource-library-scope__collection"
            :items="controller.paginatedItems.value"
            :item-key="itemKey"
            :state="gridState"
            view-mode="grid"
            :grid-template-columns="gridTemplateColumns"
            gap="16px"
            padding="8px"
            :empty-title="emptyStateTitle"
            :empty-description="emptyStateDescription"
            :loading-title="t('views.resourceLibraryAggregate.loadingTitle')"
            :loading-description="t('views.resourceLibraryAggregate.loadingDescription')"
            :error-title="t('views.resourceLibraryAggregate.errorTitle')"
            :error-description="controller.error.value ?? t('views.resourceLibraryAggregate.errorDescription')"
            :retry-label="t('views.resourceLibraryAggregate.retry')"
            :aria-label="t('views.resourceLibraryAggregate.collectionLabel')"
            @retry="controller.load()"
          >
            <template #item="{ item }">
              <div class="resource-library-scope__card-actions"
                @contextmenu.capture="showReferenceMenu($event, item)" @keydown="handleCardMenuKey">
                <MediaCard
                  :item="reactive(item.resource)"
                  :type="mediaCardTypeForAggregateItem(item)"
                  :scale="100"
                  aggregate-read-only
                  :aggregate-type-label="resourceTypeDisplayName(item.resourceType)"
                  :is-detail-selected="selectedKey === itemKey(item)"
                  class="resource-library-scope__card"
                  :data-resource-id="item.resourceId"
                  :data-resource-type="item.resourceType"
                  @click="selectItem(item)"
                  @masonry-menu="showReferenceMenu($event, item)"
                  @tag-click="toggleTagFilter"
                />
              </div>
            </template>
            <template #empty>
              <div class="resource-library-scope__empty">
                <h2>{{ emptyStateTitle }}</h2>
                <p>{{ emptyStateDescription }}</p>
                <button
                  v-if="hasActiveFilters"
                  type="button"
                  class="resource-library-scope__clear-button"
                  data-testid="resource-library-empty-clear-filters"
                  @click="controller.clearFilters()"
                >
                  {{ t('views.resourceLibraryAggregate.clearFilters') }}
                </button>
              </div>
            </template>
            <template #error="{ retry }">
              <div class="resource-library-scope__error" role="alert">
                <h2>{{ t('views.resourceLibraryAggregate.errorTitle') }}</h2>
                <p>{{ controller.error.value ?? t('views.resourceLibraryAggregate.errorDescription') }}</p>
                <button type="button" class="resource-library-scope__retry-button" @click="retry">
                  {{ t('views.resourceLibraryAggregate.retry') }}
                </button>
              </div>
            </template>
          </ResourceCollectionGrid>

          <nav
            v-if="status === 'ready'"
            class="resource-library-aggregate-scope__pagination"
            :aria-label="t('views.resourceLibraryAggregate.paginationLabel')"
            data-testid="resource-library-pagination"
          >
            <button
              type="button"
              class="resource-library-scope__pager"
              :disabled="hasPrev"
              data-testid="resource-library-previous-page"
              @click="goPrev"
            >
              {{ t('views.resourceLibraryAggregate.previousPage') }}
            </button>
            <span class="resource-library-scope__pager-status">
              {{ t('views.resourceLibraryAggregate.pageStatus', { page: controller.page.value, pages: maxPage }) }}
            </span>
            <button
              type="button"
              class="resource-library-scope__pager"
              :disabled="hasNext"
              data-testid="resource-library-next-page"
              @click="goNext"
            >
              {{ t('views.resourceLibraryAggregate.nextPage') }}
            </button>
          </nav>
        </section>
      </template>

      <template #right>
        <ResourceLibraryAggregateDetailProjection
          :item="disguised ? null : selectedItem"
          :type-label="selectedTypeLabel"
          :page-label="selectedPageLabel"
          :labels="detailLabels"
          :cover-target="selectedCoverTarget"
          @tag-click="handleDetailTagClick"
        >
          <template #cover-action>
            <AppIconButton v-if="selectedActions.cover" icon="camera" variant="glass" size="sm" :label="selectedActions.cover.label"
              class="resource-library-scope__cover-action" @click="runSelectedAction('change-cover')" />
          </template>
          <template #favorite-action>
            <AppIconButton v-if="selectedActions.favorite" :icon="selectedActions.favorite.icon"
              :label="selectedActions.favorite.label" :active="selectedItem !== null && isResourceFavorited(reactive(selectedItem.resource))"
              :disabled="selectedItem !== null && favorite.pending.has(itemKey(selectedItem))"
              @click="runSelectedAction('favorite')" />
          </template>
          <template #actions>
            <div v-if="selectedActions.open || selectedActions.detail" class="resource-library-scope__detail-actions">
              <AppButton v-if="selectedActions.open" type="primary" size="sm"
                :icon="selectedActions.open.icon" @click="runSelectedAction('open')">{{ selectedActions.open.label }}</AppButton>
              <AppButton v-if="selectedActions.detail" variant="soft" size="sm"
                :icon="selectedActions.detail.icon" @click="runSelectedAction('openDetail')">{{ t('categories.detail.openSource') }}</AppButton>
            </div>
          </template>
        </ResourceLibraryAggregateDetailProjection>
      </template>
    </AdaptiveWorkspaceShell>
    <FunContextMenu :visible="menuVisible" :position="menuPosition" :menu-items="menuItems"
      :focus-trigger="menuTrigger" @dismiss="dismissMenu" @item-click="consumeReferenceMenu" />
  </div>
</template>

<script lang="ts">
import type { Router } from 'vue-router'
import type { ResourceLibraryBrowseState } from '../../composables/useResourceLibraryAggregate'

// A router owns one library session; no resource data or disk persistence is retained.
const browseSessions = new WeakMap<Router, ResourceLibraryBrowseState & { selectedKey: string | null }>()
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { navigateToFacet } from '../../utils/facetRoute'
import { useRouter } from 'vue-router'
import { useWorkspaceStartRouteNavigation } from '../../composables/useWorkspaceStartNavigation'
import AdaptiveWorkspaceShell from '../ui-shell/AdaptiveWorkspaceShell.vue'
import ResourceCollectionGrid from '../library-shell/ResourceCollectionGrid.vue'
import MediaCard from '../MediaCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useResourceReferenceMenu, type ResourceReferenceMenuAction, type ResourceReferenceMenuItem } from '../../composables/useResourceReferenceMenu'
import { canOpenDossierStudio, dossierEntity, openDossierStudio, studioMenuAction } from '../dossier/dossierStudio'
import AppSearchField from '../common/AppSearchField.vue'
import ResourceLibraryAggregateDetailProjection from './ResourceLibraryAggregateDetailProjection.vue'
import { pageConfigLoader } from '../../configs/pages/PageConfigLoader'
import { HOME_TYPE_CHIPS } from '../../config/homeTypeChips'
import {
  aggregateItemName,
  TRUSTED_AGGREGATE_PAGE_IDS,
  useResourceLibraryAggregate,
  type ResourceLibraryAggregateItem,
  type ResourceLibraryPageConfigSource,
  type ResourceLibraryPageDataApi,
} from '../../composables/useResourceLibraryAggregate'
import { useWorkspacePanels } from '../../composables/useWorkspacePanels'
import { mediaCardTypeForResource } from '../../utils/resourceTypeRegistry'
import { canonicalizeTag } from '../../utils/tagCanonical'
import { normalizeResourceType } from '../../utils/resourceReference'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { useDossierDisguise } from '../dossier/useDossierDisguise'
import { isFavoritableResourceType, isResourceFavorited } from '../../utils/favoriteStatus'
import { useResourceCardFavorite } from '../../composables/useResourceCardFavorite'
import { onFavoriteChanged } from '../../services/favoriteService'
import { canOpenCoverStudio, resourceCoverTarget } from '../../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../../composables/useUnifiedCoverStudio'
import { buildResourceDeepLink, buildResourceLaunchLink, openFolderHit, showInFolderForHit } from '../../utils/searchResultActions'
import type { ResourceSearchHit } from '../../types/search'
import notify from '../../utils/NotificationService'
import AppButton from '../common/AppButton.vue'
import AppIconButton from '../common/AppIconButton.vue'

interface AggregateDetailLabels {
  title: string
  type: string
  page: string
  tags: string
  description: string
  emptyTitle: string
  emptyDescription: string
  noTags: string
  noDescription: string
  untitled: string
  tagAction: string
}

const props = defineProps<{ api?: ResourceLibraryPageDataApi; pageConfigSource?: ResourceLibraryPageConfigSource }>()
const { t, te } = useI18n()
const router = useRouter()
const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
const browseSession = browseSessions.get(router)
let pendingSelectedKey = browseSession?.selectedKey ?? null

const {
  leftOpen: leftPanelOpen,
  rightOpen: rightPanelOpen,
  leftWidthRem,
  rightWidthRem,
  leftWidthMinRem,
  rightWidthMinRem,
  leftWidthMaxRem,
  rightWidthMaxRem,
  viewportMode,
  layoutPressure,
  persistenceError,
  setViewportMode,
  setHostWidth,
  setLeftOpen,
  setRightOpen,
  requestPanelOpen,
  releasePanelRequest,
  beginResize,
  updateWidth,
  commitWidth,
  cancelResize,
  retryPersistence,
  prepareExit,
  abortExit,
} = useWorkspacePanels({
  leftOpen: true,
  rightOpen: false,
  surfaceKey: 'resource-library:aggregate',
  rememberExplicitChoice: true,
})
defineExpose({ getPageExitOwners: () => [{ prepareExit, abortExit }] })
const selectedKey = ref<string | null>(null)
const activeOverlaySide = ref<'left' | 'right' | null>(null)
const bothPanelsOverlay = computed(() =>
  (viewportMode.value === 'compact' || layoutPressure.value) &&
  (viewportMode.value !== 'desktop' || layoutPressure.value),
)
const visibleOverlaySide = computed(() => {
  if (!bothPanelsOverlay.value) return null
  if (activeOverlaySide.value === 'left' && leftPanelOpen.value) return 'left'
  if (activeOverlaySide.value === 'right' && rightPanelOpen.value) return 'right'
  // When both saved-open panels enter overlay mode without a session choice, show details first.
  if (leftPanelOpen.value && rightPanelOpen.value) return 'right'
  if (rightPanelOpen.value) return 'right'
  if (leftPanelOpen.value) return 'left'
  return null
})
const leftPanelVisible = computed(() => bothPanelsOverlay.value
  ? visibleOverlaySide.value === 'left'
  : leftPanelOpen.value)
const rightPanelVisible = computed(() => bothPanelsOverlay.value
  ? visibleOverlaySide.value === 'right'
  : rightPanelOpen.value)

const resolvedApi = props.api ?? (typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : undefined)
const controller = useResourceLibraryAggregate({
  api: resolvedApi,
  isElectronEnvironment: resolvedApi !== undefined,
  pageConfigSource: props.pageConfigSource,
  initialBrowseState: browseSession,
})

const disguised = useDossierDisguise()

let disposeNameChange: (() => void) | undefined
let disposeFavoriteChange: (() => void) | undefined
onMounted(() => {
  disposeNameChange = window.electronAPI?.onResourceNameChanged?.(controller.applyCommittedPatch)
  disposeFavoriteChange = onFavoriteChanged(controller.applyCommittedPatch)
  void controller.load()
})

onBeforeUnmount(() => {
  disposeNameChange?.()
  disposeFavoriteChange?.()
  if (router) browseSessions.set(router, {
    selectedType: controller.selectedType.value,
    selectedTags: [...controller.selectedTags.value],
    searchQuery: controller.searchQuery.value,
    sort: { ...controller.sort.value },
    page: controller.page.value,
    pageSize: controller.pageSize.value,
    selectedKey: pendingSelectedKey ?? selectedKey.value,
  })
  controller.dispose()
})

// Wait for fresh data and pagination reconciliation before resolving the saved identity.
watch(controller.status, (nextStatus) => {
  if (nextStatus !== 'ready' || pendingSelectedKey === null) return
  const item = controller.paginatedItems.value.find((candidate) => itemKey(candidate) === pendingSelectedKey)
  pendingSelectedKey = null
  if (item !== undefined) selectItem(item)
}, { flush: 'post' })

function itemKey(item: ResourceLibraryAggregateItem): string {
  return `${item.resourceType}::${item.resourceId}`
}

const selectedItem = computed(() => {
  const key = selectedKey.value
  if (key === null) return null
  return controller.paginatedItems.value.find((item) => itemKey(item) === key) ?? null
})

watch(selectedItem, (item, previous) => {
  if (previous !== null && item === null) releasePanelRequest('right')
}, { flush: 'sync' })

watch(controller.paginatedItems, (items) => {
  const key = selectedKey.value
  if (key !== null && !items.some((item) => itemKey(item) === key)) selectedKey.value = null
}, { flush: 'sync' })

watch(controller.page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) selectedKey.value = null
}, { flush: 'sync' })

const menu = useResourceReferenceMenu<ResourceLibraryAggregateItem>()
const { visible: menuVisible, position: menuPosition, menuItems } = menu
const menuTrigger = shallowRef<HTMLElement | null>(null)
const favorite = useResourceCardFavorite()

function dismissMenu(restoreFocus: boolean): void {
  menu.close({ restoreFocus })
}

watch(menuVisible, (visible) => {
  if (!visible) menuTrigger.value = null
}, { flush: 'sync' })

watch([controller.status, controller.paginatedItems, selectedItem, disguised, () => router?.currentRoute.value.fullPath],
  () => menu.invalidate(), { flush: 'sync' })

function isActionTargetCurrent(item: ResourceLibraryAggregateItem): boolean {
  return !disguised.value && !isDisguiseModeEnabled() &&
    controller.status.value === 'ready' && controller.paginatedItems.value.includes(item) &&
    TRUSTED_AGGREGATE_PAGE_IDS.includes(item.pageId) &&
    item.resource.id.value === item.resourceId &&
    normalizeResourceType(item.resource.resourceType.value) === item.resourceType
}

function coverTarget(item: ResourceLibraryAggregateItem) {
  const target = resourceCoverTarget(item.resourceType, item.resourceId)
  return target?.targetId === item.resourceId ? target : null
}

function actionsFor(item: ResourceLibraryAggregateItem) {
  if (!isActionTargetCurrent(item)) return {}
  const resource = item.resource as unknown as Record<string, { value?: unknown } | undefined>
  const availability = resource.availability?.value
  const localPath = item.resource.resourcePath.value
  const hasLocalPath = typeof localPath === 'string' && localPath.trim().length > 0
  const website = item.resourceType === 'website'
  const unavailable = !website && (availability === 'missing' ||
    (resource.fileExists?.value === false && !item.resource.storageBinding.value))
  const bridge = typeof window === 'undefined' ? undefined : window.electronAPI
  const canLocate = router?.hasRoute(item.pageId)
  const favorited = isResourceFavorited(reactive(item.resource))
  const routeOpen = canLocate && !unavailable && hasLocalPath && Boolean(bridge)
  const primary = ({
    manga: ['book', 'read'], novel: ['book', 'read'], video: ['play', 'play'], audio: ['play', 'play'],
    website: ['website', 'visit'], games: ['play', 'launch'], software: ['play', 'launch'],
  } as Record<string, [string, string]>)[item.resourceType] ?? ['folder-open', 'open']

  return {
    open: routeOpen ? { key: 'open', icon: primary[0], label: t('common.resourceCard.actions.' + primary[1]) } : undefined,
    detail: canLocate ? { key: 'openDetail', icon: 'eye', label: t('search.actions.openDetail') } : undefined,
    folder: !website && !unavailable && hasLocalPath && typeof bridge?.openFileFolder === 'function'
      ? { key: 'showInFolder', icon: 'folder-open', label: t('search.actions.showInFolder') } : undefined,
    cover: canOpenCoverStudio() && coverTarget(item)
      ? { key: 'change-cover', icon: 'camera', label: t('recent.changeCover') } : undefined,
    favorite: typeof bridge?.favoriteSet === 'function' && isFavoritableResourceType(item.resourceType)
      ? { key: 'favorite', icon: favorited ? 'star-filled' : 'star-outline',
        label: t(favorited ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff') } : undefined,
    dossier: canOpenDossierStudio() && dossierEntity(item.resourceType, item.resourceId) ? studioMenuAction() : undefined,
  } satisfies Record<string, ResourceReferenceMenuAction | undefined>
}

const selectedActions = computed(() => selectedItem.value ? actionsFor(selectedItem.value) : {})
const selectedCoverTarget = computed(() => selectedItem.value && !disguised.value ? coverTarget(selectedItem.value) : null)

function handleCardMenuKey(event: KeyboardEvent): void {
  if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-myhub-media-card]')) return
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  event.stopPropagation()
  event.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
}

function showReferenceMenu(event: MouseEvent, item: ResourceLibraryAggregateItem): void {
  event.preventDefault()
  const capture = workspaceStartRouteNavigation.capture()
  const isCurrent = () => isActionTargetCurrent(item) &&
    workspaceStartRouteNavigation.isCurrent(capture)
  const actions = Object.values(actionsFor(item)).filter((action): action is ResourceReferenceMenuAction =>
    action !== undefined && (action.key !== 'favorite' || !favorite.pending.has(itemKey(item))))
  if (!menu.open(event, item, actions, isCurrent)) return
  menuTrigger.value = event.target instanceof Element
    ? event.target.closest<HTMLElement>('button:not(:disabled), [data-myhub-media-card]')
    : null
}

function consumeReferenceMenu(action: ResourceReferenceMenuItem): void {
  const consumed = menu.consume(action)
  if (consumed) runResourceAction(consumed.key, consumed.target)
}

function runSelectedAction(key: string): void {
  if (selectedItem.value) runResourceAction(key, selectedItem.value)
}

function runResourceAction(key: string, item: ResourceLibraryAggregateItem): void {
  if (!Object.values(actionsFor(item)).some(action => action?.key === key)) return
  if (!workspaceStartRouteNavigation.isCurrent(workspaceStartRouteNavigation.capture())) return
  if (key === 'openDetail') {
    void workspaceStartRouteNavigation.push(buildResourceDeepLink(item))
  } else if (key === 'change-cover') {
    const target = coverTarget(item)
    if (target) openUnifiedCoverStudio(target)
  } else if (key === 'favorite') {
    void favorite.toggle(itemKey(item), reactive(item.resource))
  } else if (key === 'dossier') {
    const entity = dossierEntity(item.resourceType, item.resourceId)
    if (entity) openDossierStudio({ entities: [entity] })
  } else if (key === 'open' || key === 'showInFolder') {
    const hit: ResourceSearchHit = {
      kind: 'resource', resourceType: item.resourceType, resourceId: item.resourceId, pageId: item.pageId,
      reference: { resourceType: item.resourceType, resourceId: item.resourceId, pageId: item.pageId },
      id: item.resourceId, name: aggregateItemName(item), tags: [], availability: 'unknown',
      resourcePayload: { resourcePath: item.resource.resourcePath.value, storageBinding: item.resource.storageBinding.value },
    }
    if (key === 'showInFolder') void showInFolderForHit(hit, notify, window.electronAPI)
    else if (item.resourceType === 'audioFolder') void openFolderHit(hit, notify)
    else void workspaceStartRouteNavigation.push(buildResourceLaunchLink(hit))
  }
}

function selectItem(item: ResourceLibraryAggregateItem): void {
  selectedKey.value = itemKey(item)
  requestPanelOpen('right')
  if (rightPanelOpen.value && bothPanelsOverlay.value) activeOverlaySide.value = 'right'
}

function handleLeftPanelUpdate(open: boolean): void {
  if (open && bothPanelsOverlay.value) activeOverlaySide.value = 'left'
  setLeftOpen(open)
}

function handleRightPanelUpdate(open: boolean): void {
  if (open && bothPanelsOverlay.value) activeOverlaySide.value = 'right'
  setRightOpen(open)
}

function updateLeftWidth(widthRem: number): void {
  updateWidth('left', widthRem)
}

function updateRightWidth(widthRem: number): void {
  updateWidth('right', widthRem)
}

function commitLeftWidth(widthRem: number): void {
  commitWidth('left', widthRem)
}

function commitRightWidth(widthRem: number): void {
  commitWidth('right', widthRem)
}

function cancelLeftResize(): void {
  cancelResize('left')
}

function cancelRightResize(): void {
  cancelResize('right')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pageConfigsForDisplay(): readonly unknown[] {
  if (props.pageConfigSource !== undefined) {
    try {
      const configs = props.pageConfigSource.getPageConfigs()
      return Array.isArray(configs) ? configs : []
    } catch {
      return []
    }
  }
  return pageConfigLoader.getAllPageConfigs().map((meta) => meta.config)
}

function resourceTypeDisplayName(resourceType: string): string {
  const canonicalType = normalizeResourceType(resourceType)
  if (canonicalType.length === 0) return ''
  const chip = HOME_TYPE_CHIPS.find((candidate) =>
    candidate.kind === 'resourceTypes' && candidate.resourceTypes.includes(canonicalType),
  )
  if (chip === undefined || !te(chip.labelKey)) return ''
  return t(chip.labelKey).trim()
}

function mediaCardTypeForAggregateItem(item: ResourceLibraryAggregateItem): string {
  const rawResourceType = item.resource.resourceType?.value
  if (typeof rawResourceType !== 'string' || rawResourceType.trim().length === 0) return 'other'
  return mediaCardTypeForResource(rawResourceType)
}

function isInternalPageName(name: string): boolean {
  return TRUSTED_AGGREGATE_PAGE_IDS.includes(name) || normalizeResourceType(name).length > 0
}

function pageDisplayName(item: ResourceLibraryAggregateItem): string {
  if (!TRUSTED_AGGREGATE_PAGE_IDS.includes(item.pageId)) return ''
  const config = pageConfigsForDisplay().find((candidate) =>
    isRecord(candidate) && candidate.id === item.pageId,
  )
  if (!isRecord(config) || !Array.isArray(config.resourceTypes)) return ''
  const canonicalType = normalizeResourceType(item.resourceType)
  const supportsItem = config.resourceTypes.some((resourceType) =>
    typeof resourceType === 'string' && normalizeResourceType(resourceType) === canonicalType,
  )
  if (!supportsItem) return ''
  const name = typeof config.name === 'string' ? config.name.trim() : ''
  if (name.length === 0 || name === item.pageId || isInternalPageName(name)) return ''
  return name
}

const selectedTypeLabel = computed(() => selectedItem.value === null
  ? ''
  : resourceTypeDisplayName(selectedItem.value.resourceType))
const selectedPageLabel = computed(() => selectedItem.value === null
  ? ''
  : pageDisplayName(selectedItem.value))

const detailLabels = computed<AggregateDetailLabels>(() => ({
  title: t('views.resourceLibraryAggregate.detail.title'),
  type: t('views.resourceLibraryAggregate.detail.type'),
  page: t('views.resourceLibraryAggregate.detail.page'),
  tags: t('views.resourceLibraryAggregate.detail.tags'),
  description: t('views.resourceLibraryAggregate.detail.description'),
  emptyTitle: t('views.resourceLibraryAggregate.detail.emptyTitle'),
  emptyDescription: t('views.resourceLibraryAggregate.detail.emptyDescription'),
  noTags: t('views.resourceLibraryAggregate.detail.noTags'),
  noDescription: t('views.resourceLibraryAggregate.detail.noDescription'),
  untitled: t('views.resourceLibraryAggregate.detail.untitled'),
  tagAction: t('views.resourceLibraryAggregate.detail.tagAction'),
}))

const typeFacetOptions = computed(() => controller.typeFacets.value.flatMap((facet) => {
  const label = resourceTypeDisplayName(facet.resourceType)
  return label.length === 0 ? [] : [{ ...facet, label }]
}))
const searchInputId = useId()
const searchField = ref<{ focus(): void } | null>(null)

function handleSearchInput(event: Event): void {
  if (event.target instanceof HTMLInputElement) controller.setSearchQuery(event.target.value)
}

function clearSearch(): void {
  controller.setSearchQuery('')
  searchField.value?.focus()
}

function handleSearchEscape(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229 || controller.searchQuery.value.length === 0) return
  event.preventDefault()
  event.stopPropagation()
  clearSearch()
}

const status = computed(() => controller.status.value)
const hasActiveFilters = computed(() =>
  controller.selectedType.value !== null || controller.selectedTags.value.length > 0 || controller.searchQuery.value.trim().length > 0,
)
const gridState = computed(() => {
  if (status.value === 'idle' || status.value === 'loading') return 'loading'
  if (status.value === 'error') return 'error'
  return controller.paginatedItems.value.length === 0 ? 'empty' : 'ready'
})
const emptyStateTitle = computed(() => hasActiveFilters.value
  ? t('views.resourceLibraryAggregate.noMatchesTitle')
  : t('views.resourceLibraryAggregate.emptyTitle'))
const emptyStateDescription = computed(() => hasActiveFilters.value
  ? t('views.resourceLibraryAggregate.noMatchesDescription')
  : t('views.resourceLibraryAggregate.emptyDescription'))
const gridTemplateColumns = 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))'
const pageSizeOptions = [12, 24, 48]
const sortSelection = computed(() => `${controller.sort.value.key}:${controller.sort.value.order}`)

function handleDetailTagClick(tag: string) {
  if (!navigateToFacet(router, 'tag', tag, workspaceStartRouteNavigation)) toggleTagFilter(tag)
}

function toggleTagFilter(rawTag: string): void {
  const tag = canonicalizeTag(rawTag)
  if (tag === null || !controller.tagFacets.value.some((facet) => facet.tagCanonical === tag.tagCanonical)) return
  const current = controller.selectedTags.value
  const next = current.includes(tag.tagCanonical)
    ? current.filter((selected) => selected !== tag.tagCanonical)
    : [...current, tag.tagCanonical]
  controller.setTagFilters(next)
}

function handleSortChange(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  const [key, order] = event.target.value.split(':')
  if ((key === 'name' || key === 'resourceType') && (order === 'asc' || order === 'desc')) {
    controller.setSort({ key, order })
  }
}

function handlePageSizeChange(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  const size = Number(event.target.value)
  if (pageSizeOptions.includes(size)) controller.setPageSize(size)
}

const maxPage = computed(() => Math.max(1, Math.ceil(controller.totalCount.value / controller.pageSize.value)))
const hasPrev = computed(() => controller.page.value <= 1)
const hasNext = computed(() => controller.page.value >= maxPage.value)

function goPrev(): void {
  controller.setPage(controller.page.value - 1)
}

function goNext(): void {
  controller.setPage(controller.page.value + 1)
}
</script>

<style scoped>
.resource-library-aggregate-scope {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.resource-library-aggregate-scope__workspace {
  height: 100%;
  min-height: 0;
}

.resource-library-aggregate-scope :deep(.adaptive-workspace-shell__main) {
  overflow: hidden;
}

.resource-library-aggregate-scope__header,
.resource-library-scope__summary,
.resource-library-scope__section-heading,
.resource-library-scope__toolbar,
.resource-library-scope__toolbar-summary,
.resource-library-scope__controls,
.resource-library-scope__control,
.resource-library-aggregate-scope__pagination,
.resource-library-scope__partial-warning {
  display: flex;
  align-items: center;
}

.resource-library-aggregate-scope__header {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--spacing-lg);
  min-width: 0;
  padding: var(--spacing-sm) 0;
}

.resource-library-scope__heading {
  flex: 1 1 12rem;
  min-width: 0;
}

.resource-library-scope__title {
  margin: 0;
  font-size: var(--font-size-2xl, 1.5rem);
  font-weight: var(--font-weight-bold, 700);
  color: var(--text-primary);
  line-height: var(--line-height-tight, 1.25);
  letter-spacing: var(--letter-spacing-title);
  overflow-wrap: anywhere;
}

.resource-library-scope__subtitle,
.resource-library-scope__help,
.resource-library-scope__muted {
  margin: var(--spacing-xs, 0.25rem) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-normal, 1.5);
  overflow-wrap: anywhere;
}

.resource-library-scope__summary {
  flex: 0 1 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--spacing-xs) var(--spacing-md);
  min-width: 0;
  max-width: 100%;
  color: var(--text-primary);
  font-size: var(--font-size-sm, 0.75rem);
  font-variant-numeric: tabular-nums;
}

.resource-library-scope__summary > span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.resource-library-scope__loaded-count {
  color: var(--text-secondary);
}

.resource-library-scope__filters {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  min-width: 0;
}

.resource-library-scope__filter-section {
  min-width: 0;
}

.resource-library-scope__filter-section + .resource-library-scope__filter-section {
  padding-block-start: var(--spacing-sm);
  border-block-start: 1px solid var(--border-color);
}

.resource-library-scope__section-heading {
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.resource-library-scope__section-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md, 1rem);
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.35;
}

.resource-library-scope__choices {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs, 0.25rem);
  margin-block-start: var(--spacing-sm);
}

.resource-library-scope__choice,
.resource-library-scope__tag {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-width: 0;
  min-height: max(2.75rem, 44px);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.resource-library-scope__choice:hover {
  border-color: var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 72%, transparent);
}

.resource-library-scope__tag:hover {
  border-color: var(--border-color);
  background: var(--bg-input-hover);
}

.resource-library-scope__choice:focus-visible,
.resource-library-scope__tag:focus-visible,
.resource-library-scope__text-button:focus-visible,
.resource-library-scope__clear-button:focus-visible,
.resource-library-scope__retry-button:focus-visible,
.resource-library-scope__pager:focus-visible,
.resource-library-scope__control select:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-scope__facet-count {
  flex: 0 0 auto;
  min-width: 1.5rem;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.75rem);
  font-variant-numeric: tabular-nums;
  text-align: end;
}

.resource-library-scope__tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  margin-block-start: var(--spacing-sm);
}

.resource-library-scope__tag {
  justify-content: flex-start;
  min-height: max(2.75rem, 44px);
  max-width: 100%;
  border-color: var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
}

.resource-library-scope__tag > span:first-child {
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}

.resource-library-scope__tag .resource-library-scope__facet-count {
  padding-inline-start: var(--spacing-xs);
}

.resource-library-scope__choice.resource-library-scope__choice--selected,
.resource-library-scope__tag.resource-library-scope__tag--selected,
.resource-library-scope__choice.resource-library-scope__choice--selected:hover,
.resource-library-scope__tag.resource-library-scope__tag--selected:hover,
.resource-library-scope__choice.resource-library-scope__choice--selected:active,
.resource-library-scope__tag.resource-library-scope__tag--selected:active {
  border-color: color-mix(in srgb, var(--color-primary) 45%, var(--border-color));
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.resource-library-scope__text-button {
  min-height: 2.75rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 0;
  border-radius: var(--radius-md);
  color: var(--color-primary);
  background: transparent;
  font: inherit;
  cursor: pointer;
}

.resource-library-aggregate-scope__category-center {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  min-height: max(2.75rem, 44px);
  white-space: normal;
  overflow-wrap: anywhere;
}

.resource-library-scope__clear-button,
.resource-library-scope__retry-button {
  min-height: max(2.75rem, 44px);
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: var(--bg-card);
  font: inherit;
  cursor: pointer;
}

.resource-library-scope__clear-button {
  align-self: flex-start;
}

.resource-library-scope__clear-button:hover,
.resource-library-scope__retry-button:hover {
  border-color: var(--border-color-strong);
  background: var(--bg-input-hover);
}

.resource-library-scope__main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.resource-library-scope__toolbar {
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--spacing-sm) var(--spacing-lg);
  padding: var(--spacing-xs) var(--spacing-sm) var(--spacing-md);
  border-block-end: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
}

.resource-library-scope__toolbar-summary {
  flex-wrap: wrap;
  gap: var(--spacing-xs) var(--spacing-md);
  color: var(--text-primary);
  font-size: var(--font-size-sm, 0.75rem);
  font-variant-numeric: tabular-nums;
}

.resource-library-scope__controls {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}

.resource-library-scope__control {
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  color: var(--text-secondary);
  font-size: var(--font-size-base, 0.875rem);
  line-height: var(--line-height-base, 1.5);
}

.resource-library-scope__control select {
  min-width: 7rem;
  min-height: max(2.5rem, 40px);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: var(--bg-card);
  font: inherit;
}

.resource-library-scope__search {
  display: flex;
  flex: 1 1 18rem;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  max-width: 100%;
}

.resource-library-scope__search-label {
  flex: 1 1 auto;
  min-width: 0;
}

.resource-library-scope__search-field {
  flex: 1 1 10rem;
  width: 100%;
  min-width: 0;
}

.resource-library-scope__page-size-control select {
  min-width: 4.5rem;
}

.resource-library-scope__partial-warning {
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--spacing-sm);
  margin: var(--spacing-sm) var(--spacing-sm) 0;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
}

.resource-library-scope__partial-warning p,
.resource-library-scope__error p,
.resource-library-scope__empty p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-normal, 1.5);
  overflow-wrap: anywhere;
}

.resource-library-scope__collection {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.resource-library-scope__collection :deep(.resource-collection__items) {
  align-content: start;
}

.resource-library-scope__collection :deep(.resource-collection__item) {
  min-width: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.resource-library-scope__card-actions {
  display: contents;
}

.resource-library-scope__card {
  min-width: 0;
  border-radius: var(--radius-lg);
}

.resource-library-scope__card.media-card--aggregate-readonly-detail-selected {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-scope__detail-actions {
  display: grid;
  gap: var(--spacing-sm);
}

.resource-library-scope__cover-action {
  position: absolute;
  inset-inline-end: var(--spacing-sm);
  inset-block-end: var(--spacing-sm);
}

.resource-library-scope__empty,
.resource-library-scope__error {
  display: flex;
  min-height: 12rem;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-md);
  padding: var(--spacing-2xl);
  text-align: center;
}

.resource-library-scope__error h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md, 1rem);
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.35;
}

.resource-library-scope__empty h2 {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-card-title, 0.9375rem);
  font-weight: var(--font-weight-medium, 500);
  line-height: 1.35;
}

.resource-library-aggregate-scope__pagination {
  flex: 0 0 auto;
  justify-content: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-height: max(2.75rem, 44px);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-block-start: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  background: color-mix(in srgb, var(--bg-card) 38%, transparent);
}

.resource-library-scope__pager {
  min-width: max(2.75rem, 44px);
  min-height: max(2.75rem, 44px);
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: var(--bg-card);
  font: inherit;
  cursor: pointer;
}

.resource-library-scope__pager:disabled {
  color: var(--text-secondary);
  cursor: not-allowed;
  opacity: 1;
}

.resource-library-scope__pager-status {
  min-width: 6rem;
  max-width: 100%;
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 0.75rem);
  text-align: center;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

@media (max-width: 800px) {
  .resource-library-aggregate-scope__header {
    align-items: flex-start;
    gap: var(--spacing-sm);
  }

  .resource-library-scope__summary {
    align-items: center;
    justify-content: flex-start;
    gap: var(--spacing-xs) var(--spacing-md);
    text-align: start;
  }

  .resource-library-scope__toolbar {
    align-items: flex-start;
    flex-direction: column;
  }

  .resource-library-scope__search {
    flex-basis: auto;
    width: 100%;
  }

  .resource-library-scope__controls {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>
