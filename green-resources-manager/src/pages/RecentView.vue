<template>
  <div class="recent-view">
    <div class="recent-content">
      <AppPageHeader layout="page"
        :title="$t('recent.title')"
        :description="$t('recent.description')"
        icon="recent"
        :scene-readable="true"
      />
      <div class="resources-container">
        <AppStateBlock v-if="loading" state="loading" :description="$t('app.loading')" />
        <AppStateBlock v-else-if="error" state="error" :title="$t('home.recentLoadFailed')"
          :action-label="$t('home.recentRetry')" @action="retry" />
        <div v-else-if="entries.length > 0" class="resources-grid">
          <button v-for="entry in entries" :key="entry.key" type="button" class="resource-card"
            :data-entry-key="entry.key" @click="handleResourceClick(entry)"
            @contextmenu.prevent.stop="showReferenceMenu($event, entry)">
            <span class="resource-thumbnail">
              <ResolvedCoverImage :source="entry.cover" :owner-key="entry.key" :override-target="{ targetKind: 'resource', targetType: entry.canonicalType, targetId: entry.resourceId }" image-class="resource-thumbnail__image">
                <template #fallback><AppIcon :name="entry.iconKey" decorative size="24" /></template>
              </ResolvedCoverImage>
            </span>
            <span class="resource-info">
              <span class="resource-title">{{ entry.name }}</span>
              <span class="resource-category">{{ typeFormatLabel(entry) }}</span>
              <span class="resource-status">{{ relativeLabel(entry) }}</span>
            </span>
          </button>
        </div>
        <AppStateBlock v-else state="empty" :title="$t('recent.noRecent')" illustration-semantic="library" />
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

<script setup lang="ts">
import { onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppIcon from '../components/common/AppIcon.vue'
import ResolvedCoverImage from '../components/common/ResolvedCoverImage.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { useHomeRecentEntries, formatHomeRecentRelativeTime, type HomeRecentEntry } from '../composables/useHomeRecentEntries'
import { createResourceReference } from '../utils/resourceReference'
import { isKnownCategoryIdShape } from '../utils/categoryRoute'
import { buildResourceDeepLink } from '../utils/searchResultActions'
import {
  useResourceReferenceMenu,
  type ResourceReferenceMenuAction,
  type ResourceReferenceMenuItem,
} from '../composables/useResourceReferenceMenu'
import { canOpenCoverStudio, resourceCoverTarget } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { canOpenDossierStudio, dossierEntity, openDossierEntity, studioMenuAction } from '../components/dossier/dossierStudio'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'

const { t } = useI18n()
const router = useRouter()
// Share Home's authoritative activity hydration, ten-page fallback and disposal guards.
const { entries, loading, error, load, retry } = useHomeRecentEntries({ limit: 50 })
const referenceMenu = useResourceReferenceMenu<HomeRecentEntry>()
watch(entries, () => referenceMenu.invalidate(), { flush: 'sync' })

function validRecentReference(entry: HomeRecentEntry) {
  const reference = createResourceReference(entry.resourceId, entry.canonicalType, entry.pageId)
  if (!reference) return null
  if (
    !reference.resourceId.trim() ||
    reference.resourceId !== entry.resourceId ||
    reference.resourceType !== entry.canonicalType ||
    reference.pageId !== entry.pageId
  ) return null
  if (!isKnownCategoryIdShape(reference.pageId)) return null
  return reference
}

function exactCoverTarget(reference: NonNullable<ReturnType<typeof validRecentReference>>) {
  const target = resourceCoverTarget(reference.resourceType, reference.resourceId)
  return target?.targetId === reference.resourceId ? target : null
}

function showReferenceMenu(event: MouseEvent, entry: HomeRecentEntry): void {
  const reference = validRecentReference(entry)
  if (!reference) {
    referenceMenu.invalidate()
    return
  }
  const entriesAtOpen = entries.value
  const actions: ResourceReferenceMenuAction[] = [
    { key: 'openDetail', icon: 'eye', label: String(t('search.actions.openDetail')) },
  ]
  if (canOpenDossierStudio() && dossierEntity(reference.resourceType, reference.resourceId)) {
    actions.push(studioMenuAction())
  }
  if (canOpenCoverStudio() && exactCoverTarget(reference)) {
    actions.push({ key: 'change-cover', icon: 'manga', label: t('recent.changeCover') })
  }
  referenceMenu.open(event, entry, actions, () => {
    const currentReference = validRecentReference(entry)
    return entries.value === entriesAtOpen &&
      entries.value.includes(entry) &&
      currentReference !== null &&
      currentReference.resourceId === reference.resourceId &&
      currentReference.resourceType === reference.resourceType &&
      currentReference.pageId === reference.pageId
  })
}

function handleReferenceMenuItemClick(item: ResourceReferenceMenuItem): void {
  const consumed = referenceMenu.consume(item)
  if (!consumed) return
  const reference = validRecentReference(consumed.target)
  if (!reference) return
  if (consumed.key === 'openDetail') {
    handleResourceClick(consumed.target)
  } else if (consumed.key === 'dossier') {
    openDossierEntity(reference.resourceType, reference.resourceId)
  } else if (consumed.key === 'change-cover' && canOpenCoverStudio()) {
    const cover = exactCoverTarget(reference)
    if (cover) openUnifiedCoverStudio(cover)
  }
}

function typeFormatLabel(entry: HomeRecentEntry): string {
  const label = t(entry.typeLabelKey || 'home.typeOther')
  return entry.format ? `${label} · ${entry.format}` : label
}
function relativeLabel(entry: HomeRecentEntry): string {
  return formatHomeRecentRelativeTime(entry.occurredAt, new Date(), (key, named) => t(key, named ?? {}))
}
function handleResourceClick(entry: HomeRecentEntry): void {
  const reference = validRecentReference(entry)
  if (!reference || !isKnownCategoryIdShape(reference.pageId)) return
  // Detail-only navigation: the destination owns hydration and unavailable/deleted handling.
  // Never append action=open or launch/play resources from a history selection.
  router.push(buildResourceDeepLink(reference)).catch((cause: unknown) => {
    if (cause instanceof Error && cause.name !== 'NavigationDuplicated') console.error('Recent navigation failed:', cause)
  })
}
onMounted(load)

const resourceMenuVisible = referenceMenu.visible
const resourceMenuPosition = referenceMenu.position
const resourceMenuItems = referenceMenu.menuItems
</script>

<style scoped>

.resource-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--spacing-sm);
  inline-size: 100%;
  max-inline-size: 26rem;
  min-inline-size: 0;
  padding: var(--spacing-sm);
  text-align: start;
  font: inherit;
  color: var(--text-primary);
  background: var(--bg-card);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  cursor: pointer;
}
.resource-card:hover {
  outline: 1px solid var(--color-primary);
  outline-offset: -1px;
}
.resource-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.resource-thumbnail {
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 3rem;
  block-size: 3rem;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--bg-secondary);
  color: var(--text-secondary);
}
.resource-thumbnail :deep(.resource-thumbnail__image) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 18%;
}
.resource-info, .resource-title, .resource-category, .resource-status { display: block; }
.resource-title, .resource-category, .resource-status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.resource-title { font-weight: 600; }
.resource-category { color: var(--text-secondary); }
.resource-status { color: var(--text-tertiary); }

.recent-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.recent-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding-inline: var(--page-gutter-x);
  padding-block-end: var(--spacing-lg);
  overflow-y: auto;
  overflow-x: hidden;
  background: transparent;
  --recent-card-min: 16rem;
  --recent-grid-gap: var(--spacing-md);
}

.resources-container {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
}

.resources-grid {
  display: grid;
  width: 100%;
  min-width: 0;
  /* Empty tracks keep a short history aligned with the same card columns as a full one. */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--recent-card-min), max(11rem, calc((100% - var(--recent-grid-gap)) / 2))), 1fr));
  gap: var(--recent-grid-gap);
}

.resources-grid :deep(.resource-title) {
  font-size: var(--font-size-card-title, 0.9375rem);
  line-height: var(--line-height-base, 1.5);
}

.resources-grid :deep(.resource-category),
.resources-grid :deep(.resource-status) {
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-base, 1.5);
}

.resources-container :deep(.app-state-block) {
  min-height: clamp(16rem, 38vh, 28rem);
}

.resources-container :deep(.app-state-block__icon) {
  width: clamp(32px, 2.8vw, 40px);
  height: clamp(32px, 2.8vw, 40px);
}

.resources-container :deep(.app-state-block__illustration) {
  width: clamp(96px, 8vw, 120px);
}

:global([data-theme="a"]:not([data-surface-material="frosted"]) .recent-view .resources-grid .resource-card) {
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: var(--radius-lg);
}

:global([data-theme="b"]:not([data-surface-material="frosted"]) .recent-view .resources-grid .resource-card) {
  background: linear-gradient(
    160deg,
    var(--bg-card) 0%,
    color-mix(in srgb, var(--bg-page) 34%, var(--bg-card)) 100%
  );
  border: 1px solid color-mix(in srgb, var(--color-accent) 20%, var(--border-color));
  border-radius: var(--radius-xl);
}

:global([data-theme="d"]:not([data-surface-material="frosted"]) .recent-view .resources-grid .resource-card) {
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--bg-card) 92%, var(--color-primary-soft)),
    var(--bg-card)
  );
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--border-color));
  border-radius: var(--radius-md) var(--radius-xl) var(--radius-md) var(--radius-xl);
}

@media (max-width: 768px) {
  .recent-content {
    --recent-card-min: 14rem;
    --recent-grid-gap: var(--spacing-sm);
  }

  .resources-container :deep(.app-state-block) {
    min-height: clamp(14rem, 38vh, 24rem);
  }
}

@media (min-width: 769px) and (max-width: 850px) {
  .recent-content {
    --recent-card-min: 14rem;
    --recent-grid-gap: var(--spacing-md);
  }

  .resources-container :deep(.app-state-block__icon) {
    width: 32px;
    height: 32px;
  }

  .resources-container :deep(.app-state-block__illustration) {
    width: 96px;
  }
}

@media (min-width: 851px) and (max-width: 1100px) {
  .recent-content {
    --recent-card-min: 15rem;
  }

  .resources-container :deep(.app-state-block__icon) {
    width: 36px;
    height: 36px;
  }

  .resources-container :deep(.app-state-block__illustration) {
    width: 104px;
  }
}
</style>

