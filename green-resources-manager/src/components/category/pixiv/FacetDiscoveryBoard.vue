<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { creatorArtworkTarget } from '../../../composables/useCreatorAppearance'
import { canOpenCoverStudio } from '../../../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../../../composables/useUnifiedCoverStudio'
import { useDossierDisguise } from '../../dossier/useDossierDisguise'
import { openFacetResource } from '../../../utils/facetResourceActions'
import i18n from '../../../locales'
import type { FacetRef, FacetResourceItem, FacetSummaryItem } from '../../../types/facets'
import AppButton from '../../common/AppButton.vue'
import AppIconButton from '../../common/AppIconButton.vue'
import AppSelect from '../../common/AppSelect.vue'
import FacetDiscoveryArtwork from './FacetDiscoveryArtwork.vue'
import { kindByDimension, type DiscoveryDimension } from './facetDimensions'

const props = defineProps<{
  dimension: DiscoveryDimension
  items: FacetSummaryItem[]
  busy: boolean
}>()
const emit = defineEmits<{
  open: [item: FacetRef & { display?: string }]
  include: [item: FacetSummaryItem]
  exclude: [item: FacetSummaryItem]
  pin: [item: FacetSummaryItem]
  reclassify: [item: FacetSummaryItem, kind: FacetRef['dimension']]
}>()
const router = useRouter()
const disguised = useDossierDisguise()
const showCreatorArtworkActions = computed(() => !disguised.value && canOpenCoverStudio())
const creatorArtworkActions = computed(() => [
  { kind: 'creator_avatar' as const, label: t('editCreatorAvatar') },
  { kind: 'creator_cover' as const, label: t('editCreatorCover') },
])
function editCreatorArtwork(item: FacetSummaryItem, action: typeof creatorArtworkActions.value[number]) {
  const target = creatorArtworkTarget(action.kind, item.canonical)
  if (target) openUnifiedCoverStudio(target, { label: item.display + ' · ' + action.label })
}
const t = (key: string, params: Record<string, number> = {}) => i18n.global.t('categories.discovery.' + key, params)
const sections = computed(() => {
  const pinned = props.items.filter(item => item.pinned)
  const remaining = props.items.filter(item => !item.pinned)
  if (props.dimension === 'tags') return [{ label: 'tags', items: props.items }]
  return [
    { label: 'pinned', items: pinned },
    { label: props.dimension, items: remaining },
  ].filter(section => section.items.length)
})
const tagShortcuts = computed(() => [
  { label: 'pinned', items: props.items.filter(item => item.pinned).slice(0, 6) },
  { label: 'trending', items: props.items.filter(item => !item.pinned).slice(0, 6) },
].filter(group => group.items.length))
const reclassificationKinds = Object.entries(kindByDimension).filter(([, kind]) => kind !== 'tag')
const reclassificationOptions = computed(() => [
  { value: '', label: t('reclassify'), disabled: true },
  ...reclassificationKinds.map(([label, value]) => ({ value, label: t(label) })),
])

function reclassify(item: FacetSummaryItem, value: string) {
  const nextKind = reclassificationKinds.find(([, kind]) => kind === value)?.[1]
  if (nextKind) emit('reclassify', item, nextKind)
}

function openSample(sample: FacetResourceItem) {
  void openFacetResource(router, sample)
}
</script>

<template>
  <div v-if="dimension === 'tags'" class="facet-shortcuts">
    <div v-for="group in tagShortcuts" :key="group.label" class="facet-shortcuts__group" role="group" :aria-label="t(group.label)">
      <span aria-hidden="true">{{ t(group.label) }}</span>
      <button v-for="item in group.items" :key="item.canonical" type="button" @click="emit('open', item)">
        #{{ item.display }}
      </button>
    </div>
  </div>
  <section v-for="group in sections" :key="group.label" class="facet-section">
    <h2><span class="facet-section-label">{{ t(group.label) }}</span></h2>
    <div class="facet-board" :class="'facet-board--' + dimension" :data-testid="'facet-board-' + dimension">
      <article v-for="item in group.items" :key="item.dimension + ':' + item.canonical" class="facet-tile">
        <div class="facet-overview">
          <button type="button" class="facet-identity" data-testid="facet-tile-open" @click="emit('open', item)">
            <FacetDiscoveryArtwork
              :sample="dimension === 'creators' ? undefined : item.sampleResources[0]"
              :custom-cover-path="dimension === 'creators' ? undefined : item.customCoverPath"
              :creator-canonical="dimension === 'creators' ? item.canonical : undefined"
              :initial="dimension === 'creators' ? Array.from(item.display.trim())[0] : undefined"
              class="facet-main-artwork"
            />
            <span class="facet-identity__text">
              <strong>{{ dimension === 'tags' ? '#' : '' }}{{ item.display }}</strong>
              <span class="facet-count">{{ t('works', { count: item.resourceCount }) }}</span>
            </span>
          </button>
          <template v-if="dimension === 'creators'">
            <ul v-if="Object.keys(item.countsByType).length" class="facet-type-counts">
              <li v-for="(count, resourceType) in item.countsByType" :key="resourceType">
                {{ i18n.global.t(resourceType === 'mediaGroup' ? 'search.kinds.mediaGroup' : 'categories.types.' + resourceType) }} <strong>{{ count }}</strong>
              </li>
            </ul>
            <AppButton variant="ghost" size="sm" class="facet-view-all" @click="emit('open', item)">{{ t('viewAll') }}</AppButton>
          </template>
        </div>

        <div v-if="dimension === 'creators' && item.sampleResources.length" class="facet-samples">
          <button
            v-for="sample in item.sampleResources.slice(0, 4)"
            :key="sample.entityKind + ':' + sample.resourceType + ':' + sample.id"
            type="button"
            class="facet-sample"
            :aria-label="sample.name"
            @click="openSample(sample)"
          >
            <FacetDiscoveryArtwork :sample="sample" />
            <span>{{ sample.name }}</span>
          </button>
        </div>

        <div v-if="(dimension === 'characters' || dimension === 'series') && item.related.length" class="facet-related" :aria-label="t('related')">
          <button
            v-for="related in item.related.filter(entry => dimension !== 'series' || entry.dimension === 'character').slice(0, 5)"
            :key="related.dimension + ':' + related.canonical"
            type="button"
            @click="emit('open', related)"
          >{{ related.display }}</button>
        </div>

        <div class="facet-actions">
          <AppIconButton icon="plus" size="sm" variant="soft" :label="t('include') + ' ' + item.display" @click="emit('include', item)" />
          <AppIconButton icon="minus" size="sm" variant="soft" :label="t('exclude') + ' ' + item.display" @click="emit('exclude', item)" />
          <AppButton variant="soft" size="sm" :disabled="busy" :aria-pressed="item.pinned" @click="emit('pin', item)">
            {{ t(item.pinned ? 'unpin' : 'pin') }}
          </AppButton>
          <template v-if="item.dimension === 'creator' && showCreatorArtworkActions">
            <AppButton
              v-for="action in creatorArtworkActions"
              :key="action.kind"
              variant="soft"
              size="sm"
              :aria-label="action.label + ' ' + item.display"
              @click="editCreatorArtwork(item, action)"
            >{{ action.label }}</AppButton>
          </template>
          <AppSelect
            v-if="item.dimension === 'tag'"
            model-value=""
            :options="reclassificationOptions"
            :aria-label="t('reclassify') + ' ' + item.display"
            :disabled="busy"
            size="sm"
            @update:model-value="reclassify(item, $event)"
          />
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.facet-shortcuts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm) var(--spacing-lg);
  margin-block-end: var(--spacing-md);
}
.facet-shortcuts__group { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs); }
.facet-shortcuts__group span { color: var(--text-secondary); margin-inline-end: var(--spacing-xs); }
.facet-shortcuts button {
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--text-primary);
  font: inherit;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.facet-shortcuts button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.facet-section + .facet-section { margin-block-start: var(--spacing-xl); }
.facet-section h2 { margin: 0 0 var(--spacing-sm); font-size: var(--font-size-lg); }
.facet-board { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); gap: var(--spacing-md); }
.facet-board--characters { grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr)); }
.facet-board--series { grid-template-columns: repeat(auto-fill, minmax(min(100%, 25rem), 1fr)); }
.facet-board--creators { grid-template-columns: minmax(0, 1fr); }
.facet-tile {
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
}
.facet-identity { display: block; width: 100%; padding: 0; position: relative; isolation: isolate; text-align: start; }
.facet-main-artwork { inline-size: 100%; aspect-ratio: 16 / 10; }
.facet-identity__text { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--spacing-xs); padding: var(--spacing-sm); overflow-wrap: anywhere; }
.facet-board--tags .facet-identity__text, .facet-board--series .facet-identity__text {
  position: absolute;
  inset: auto 0 0;
  color: white;
  background: linear-gradient(transparent, rgb(0 0 0 / 88%) 68%);
  padding: 1.75rem var(--spacing-md) var(--spacing-sm);
}
.facet-board--series .facet-main-artwork { aspect-ratio: 3 / 1; }
.facet-board--series .facet-tile:nth-child(even) .facet-main-artwork {
  background-color: color-mix(in srgb, var(--color-primary-soft) 55%, var(--bg-card));
}
.facet-board--series .facet-related button { border-radius: var(--radius-pill); }
.facet-board--tags .facet-identity strong { font-size: 0.9375rem; font-weight: 600; }
.facet-section-label {
  display: inline-flex;
  align-items: center;
  min-height: 1.75rem;
  padding-inline: var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}
.facet-board--characters .facet-main-artwork { aspect-ratio: 3 / 4; }
.facet-board--characters .facet-main-artwork :deep(img) { object-position: center 18%; }
.facet-board--creators .facet-tile {
  display: grid;
  grid-template-columns: minmax(220px, 260px) minmax(0, 1fr);
  align-items: start;
}
.facet-board--creators .facet-actions { grid-column: 1 / -1; }
.facet-board--creators .facet-overview { padding: var(--spacing-sm); }
.facet-board--creators .facet-identity {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
}
.facet-board--creators .facet-main-artwork {
  inline-size: 56px;
  flex: 0 0 56px;
  aspect-ratio: 1;
  border-radius: 50%;
}
.facet-board--creators .facet-identity__text { justify-content: start; }
.facet-board--creators .facet-identity__text strong { font-size: 16px; font-weight: 600; }
.facet-type-counts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs) var(--spacing-sm);
  padding: 0 var(--spacing-sm);
  margin: var(--spacing-xs) 0 var(--spacing-sm);
  list-style: none;
  color: var(--text-secondary);
}
.facet-board .facet-view-all {
  margin-inline: var(--spacing-sm);
}
.facet-samples {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
}
.facet-sample { min-width: 0; text-align: start; }
.facet-sample .facet-artwork { aspect-ratio: 3 / 4; border-radius: var(--radius-md); }
.facet-sample span:last-child { display: block; margin-block-start: var(--spacing-xs); overflow-wrap: anywhere; }
.facet-related, .facet-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm);
}
.facet-actions { margin-block-start: auto; }
.facet-actions :deep(.fun-select) { inline-size: auto; max-inline-size: 100%; }
.facet-board button:not(.fun-button, .app-icon-button, .fun-select) {
  font: inherit;
  color: var(--text-primary);
  background: transparent;
  border: 0;
}
.facet-board button:not(.fun-button, .app-icon-button, .fun-select) { cursor: pointer; }
.facet-board button:not(.fun-button, .app-icon-button, .fun-select):hover:not(:disabled) { background: var(--color-primary-soft); }
.facet-board button:not(.fun-button, .app-icon-button, .fun-select):focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.facet-related button {
  min-block-size: 2rem;
  max-inline-size: 100%;
  padding-inline: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
}
@media (max-width: 52rem) {
  .facet-board--creators .facet-tile { grid-template-columns: minmax(0, 1fr); }
}
</style>
