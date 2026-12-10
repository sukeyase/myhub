<template>
  <section class="facet-results" :aria-label="t('categories.discovery.results')">
    <div v-if="!disguiseMode" class="facet-results__toolbar">
      <span aria-live="polite">{{ t('categories.discovery.works', { count: total }) }}</span>
      <div class="facet-results__types" role="group" :aria-label="t('search.filters.resourceClasses')">
        <AppChip as="button" data-testid="facet-result-type-all" :active="resourceType === ''" @click="emit('update:resourceType', '')">
          {{ t('views.resourceLibraryAggregate.allTypes') }}
        </AppChip>
        <AppChip v-for="type in resourceTypes" :key="type" as="button" :data-testid="'facet-result-type-' + type"
          :active="resourceType === type" @click="emit('update:resourceType', type)">
          {{ typeLabel(type) }}
        </AppChip>
      </div>
      <label>
        {{ t('categories.discovery.sort') }}
        <select :value="sort" @change="changeSort">
          <option value="updated">{{ t('search.sort.updatedAt') }}</option>
          <option value="added">{{ t('search.sort.recentlyAdded') }}</option>
          <option value="name">{{ t('categories.discovery.alphabetical') }}</option>
        </select>
      </label>
    </div>
    <AppStateBlock v-if="disguiseMode" state="empty" :title="t('search.noResults')" />
    <AppStateBlock v-else-if="loading" state="loading" />
    <AppStateBlock v-else-if="error" state="error" :title="t('categories.discovery.error')"
      :action-label="t('categories.discovery.retry')" @action="emit('retry')" />
    <AppStateBlock v-else-if="!visibleItems.length" state="empty" :title="t('search.noResults')" />
    <ResourceMasonryFeed v-else :items="visibleItems" :item-key="itemKey">
      <template #item="{ item }">
        <MediaCard
          :item="item"
          :type="cardType(item)"
          :aggregate-type-label="typeLabel(item.resourceType)"
          :cover-identity="itemKey(item)"
          :masonry-favorite="canFavorite(item)"
          :favorite-pending="favorite.pending.has(itemKey(item))"
          :masonry-menu-label="t('common.resourceCard.actions.more', { name: item.name })"
          :is-detail-selected="selectedKey === itemKey(item)"
          is-electron-environment aggregate-read-only masonry
          tabindex="0"
          role="group"
          data-quicklook-selectable="true"
          :data-quicklook-key="itemKey(item)"
          :aria-current="selectedKey === itemKey(item) ? 'true' : undefined"
          :aria-label="item.name"
          @focus="selectedKey = itemKey(item)"
          @click="openItem(item, 'detail')"
          @keydown.capture="handleKey($event, item)"
          @contextmenu.capture="showMenu($event, item)"
          @masonry-menu="showMenu($event, item)"
          @favorite-toggle="toggleFavorite(item)"
          @creator-click="navigateToEditorialFacet(router, $event, navigation)"
        />
      </template>
    </ResourceMasonryFeed>
    <nav v-if="!disguiseMode && !loading && !error && (page > 1 || total > pageSize)"
      :aria-label="t('categories.discovery.results')" class="facet-results__pager">
      <button type="button" :disabled="page <= 1" @click="emit('update:page', page - 1)">{{ t('categories.discovery.previous') }}</button>
      <span>{{ page }}</span>
      <button type="button" :disabled="page * pageSize >= total" @click="emit('update:page', page + 1)">{{ t('categories.discovery.next') }}</button>
    </nav>
    <FunContextMenu :visible="menuVisible" :position="menuPosition" :menu-items="menuItems" @item-click="consumeMenu" />
  </section>
</template>

<script setup lang="ts">
import { useWorkspaceStartRouteNavigation } from '../../../composables/useWorkspaceStartNavigation'
import { computed, reactive, ref, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import type { FacetResourceItem, FacetResourceType } from '../../../types/facets'
import AppChip from '../../common/AppChip.vue'
import AppStateBlock from '../../common/AppStateBlock.vue'
import MediaCard from '../../MediaCard.vue'
import ResourceMasonryFeed from '../../library-shell/ResourceMasonryFeed.vue'
import FunContextMenu from '../../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { useResourceReferenceMenu, type ResourceReferenceMenuItem } from '../../../composables/useResourceReferenceMenu'
import { useResourceCardFavorite } from '../../../composables/useResourceCardFavorite'
import { useQuickLookContext } from '../../../composables/useQuickLookContext'
import { hasBlockingShortcutOverlay, isNestedQuickLookInteractiveTarget } from '../../../utils/quickLookShortcutGuards'
import { isFavoritableResourceType } from '../../../utils/favoriteStatus'
import { mediaCardTypeForResource } from '../../../utils/resourceTypeRegistry'
import { canOpenDossierStudio, openDossierEntity, studioMenuAction } from '../../dossier/dossierStudio'
import { navigateToEditorialFacet } from '../../../utils/facetRoute'
import { facetResourceReference, openFacetResource, type FacetGalleryItem } from '../../../utils/facetResourceActions'
import notify from '../../../utils/NotificationService'

type Sort = 'name' | 'updated' | 'added'
const props = defineProps<{
  items: FacetGalleryItem[]
  loading: boolean
  error: boolean
  page: number
  pageSize: number
  total: number
  resourceType: FacetResourceType | ''
  sort: Sort
  disguiseMode: boolean
}>()
const emit = defineEmits<{
  'update:page': [number]
  'update:resourceType': [FacetResourceType | '']
  'update:sort': [Sort]
  retry: []
}>()
const resourceTypes: FacetResourceType[] = ['manga', 'singleImage', 'video', 'games', 'novel', 'audio', 'software', 'website', 'audioFolder', 'videoFolder', 'mediaGroup', 'other']
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const navigation = useWorkspaceStartRouteNavigation(router)
const selectedKey = ref('')
const favorite = useResourceCardFavorite()
const quickLook = useQuickLookContext()
const menu = useResourceReferenceMenu<FacetResourceItem>()
const { visible: menuVisible, position: menuPosition, menuItems } = menu
const active = computed(() => route.name === 'category-center' && !props.disguiseMode && !props.loading && !props.error)
const visibleItems = computed(() => active.value
  ? props.items.filter((item): item is FacetResourceItem => item.masked !== true).map(item => reactive({ ...item, id: item.resourceId }))
  : [])
const itemKey = (item: FacetResourceItem) => JSON.stringify([item.entityKind, item.resourceType, item.resourceId, item.pageId])
const cardType = (item: FacetResourceItem) => item.entityKind === 'folder' ? 'folder' : mediaCardTypeForResource(item.resourceType)
const canFavorite = (item: FacetResourceItem) => Boolean(facetResourceReference(item)) && isFavoritableResourceType(item.resourceType)
const typeLabel = (type: FacetResourceType) => type === 'mediaGroup' ? t('search.kinds.mediaGroup') : t('categories.types.' + type)
const isCurrent = (item: FacetResourceItem) => visibleItems.value.includes(item)

function changeSort(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'updated' || value === 'added' || value === 'name') emit('update:sort', value)
}

function toggleFavorite(item: FacetResourceItem) {
  if (canFavorite(item) && isCurrent(item)) void favorite.toggle(itemKey(item), item)
}

function openItem(item: FacetResourceItem, action: 'detail' | 'open' | 'system') {
  if (!isCurrent(item)) return false
  return openFacetResource(router, item, action, notify)
}

function handleKey(event: KeyboardEvent, item: FacetResourceItem) {
  if (menuVisible.value || hasBlockingShortcutOverlay() || isNestedQuickLookInteractiveTarget(event.target, event.currentTarget)) return
  const space = event.key === ' ' || event.code === 'Space' || event.key === 'Spacebar'
  if (!space && event.key !== 'Enter') return
  event.preventDefault()
  event.stopPropagation()
  selectedKey.value = itemKey(item)
  if (space) quickLook.openSelected()
  else void openItem(item, 'detail')
}

const unregisterQuickLook = quickLook.register<FacetResourceItem>({
  scope: 'category',
  getOrderedItems: () => visibleItems.value,
  getSelectedItem: () => visibleItems.value.find(item => itemKey(item) === selectedKey.value),
  getKey: itemKey,
  getResource: item => item,
  getResourceType: item => item.resourceType,
  getTitle: item => item.name,
  getSubtitle: item => typeLabel(item.resourceType),
  selectItem: item => { selectedKey.value = itemKey(item) },
  openItem: (item, mode) => openItem(item, mode === 'system' ? 'system' : 'open'),
  isActive: () => active.value,
})
onBeforeUnmount(unregisterQuickLook)
watch([visibleItems, () => route.fullPath], () => {
  menu.invalidate()
  if (quickLook.currentItem.value?.scope === 'category' && quickLook.currentItem.value.key === selectedKey.value) quickLook.close()
  selectedKey.value = ''
}, { flush: 'sync' })

function showMenu(event: MouseEvent, item: FacetResourceItem) {
  event.preventDefault()
  const actions = [{ key: 'detail', icon: 'eye', label: t('search.actions.openDetail') }]
  if (facetResourceReference(item)) {
    actions.push({ key: 'open', icon: 'play', label: t('search.actions.open') })
    if (typeof window.electronAPI?.openExternal === 'function' && (item.resourcePath || item.storageBinding)) {
      actions.push({ key: 'system', icon: 'folder-open', label: t('app.quickLook.openSystem') })
    }
  }
  if (canFavorite(item) && !favorite.pending.has(itemKey(item))) {
    actions.push({
      key: 'favorite', icon: item.isFavorite ? 'star-filled' : 'star-outline',
      label: t(item.isFavorite ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff'),
    })
  }
  if (canOpenDossierStudio()) actions.push(studioMenuAction())
  menu.open(event, item, actions, () => isCurrent(item))
}

function consumeMenu(item: ResourceReferenceMenuItem) {
  const action = menu.consume(item)
  if (!action) return
  if (action.key === 'dossier') openDossierEntity(action.target.resourceType, action.target.resourceId)
  else if (action.key === 'favorite') toggleFavorite(action.target)
  else if (action.key === 'open' || action.key === 'detail' || action.key === 'system') void openItem(action.target, action.key)
}
</script>

<style scoped>
.facet-results__toolbar, .facet-results__pager {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md, 12px);
  margin-block: var(--spacing-md, 12px);
}

.facet-results__types {
  display: flex;
  flex: 1 1 32rem;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 8px);
}

.facet-results__toolbar label {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm, 8px);
}

.facet-results__toolbar select,
.facet-results__toolbar option {
  color: var(--text-primary);
  background-color: var(--bg-input, var(--bg-card));
}
.facet-results__toolbar select {
  font: inherit;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md);
}
.facet-results__toolbar select:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
:global([data-color-scheme="dark"] .facet-results__toolbar select) { color-scheme: dark; }

.facet-results__pager {
  justify-content: center;
}
</style>
