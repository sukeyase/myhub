<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { openFacetResource } from '../../../utils/facetResourceActions'
import i18n from '../../../locales'
import type { FacetRef, FacetResourceItem, FacetSummaryItem } from '../../../types/facets'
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
const options = Object.entries(kindByDimension)

function reclassify(item: FacetSummaryItem, event: Event) {
  const select = event.target as HTMLSelectElement
  const nextKind = options.find(([, kind]) => kind === select.value)?.[1]
  select.value = ''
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
              :custom-cover-path="item.customCoverPath"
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
            <button type="button" class="facet-view-all" @click="emit('open', item)">{{ t('viewAll') }}</button>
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
          <button type="button" :aria-label="t('include') + ' ' + item.display" @click="emit('include', item)">
            <span aria-hidden="true">+</span>
          </button>
          <button type="button" :aria-label="t('exclude') + ' ' + item.display" @click="emit('exclude', item)">
            <span aria-hidden="true">−</span>
          </button>
          <button type="button" :disabled="busy" :aria-pressed="item.pinned" @click="emit('pin', item)">
            {{ t(item.pinned ? 'unpin' : 'pin') }}
          </button>
          <select v-if="item.dimension === 'tag'" value="" :aria-label="t('reclassify') + ' ' + item.display" :disabled="busy" @change="reclassify(item, $event)">
            <option value="" disabled>{{ t('reclassify') }}</option>
            <option v-for="[label, value] in options.filter(([, value]) => item.dimension !== value)" :key="value" :value="value">
              {{ t(label) }}
            </option>
          </select>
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
  min-height: 2.5rem;
  color: var(--color-primary);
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
.facet-board :is(button, select) {
  font: inherit;
  color: var(--text-primary);
  background: transparent;
  border: 0;
}
.facet-board button { cursor: pointer; }
.facet-board button:hover:not(:disabled) { background: var(--color-primary-soft); }
.facet-board :is(button, select):focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.facet-related button, .facet-actions :is(button, select) {
  min-block-size: 2rem;
  max-inline-size: 100%;
  padding-inline: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
}
.facet-actions select, .facet-actions option {
  background-color: var(--bg-input, var(--bg-card));
  color: var(--text-primary);
}
:global([data-color-scheme="dark"] .facet-actions select) { color-scheme: dark; }
@media (max-width: 52rem) {
  .facet-board--creators .facet-tile { grid-template-columns: minmax(0, 1fr); }
}
</style>
