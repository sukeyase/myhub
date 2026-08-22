<template>
  <div v-if="facets.length > 0" class="search-facet-panel">
    <h4 class="sfp-title">{{ $t('search.facet.title') }}</h4>
    <div class="sfp-list">
      <div v-for="facet in facets" :key="facet.tagCanonical" class="sfp-item" :data-facet-tag="facet.tagCanonical">
        <span class="sfp-tag">#{{ facet.tagDisplay }}</span>
        <div class="sfp-actions">
          <button
            class="sfp-btn sfp-btn-include"
            type="button"
            :data-facet-count="String(facet.includeCount)"
            :data-facet-action="'include'"
            @click="$emit('facet-include', facet)"
            :title="$t('search.facet.includeHint', { tag: facet.tagDisplay, count: facet.includeCount })"
            :aria-label="$t('search.facet.includeHint', { tag: facet.tagDisplay, count: facet.includeCount })"
          >
            <span class="sfp-btn-label">{{ $t('search.facet.includeLabel') }}</span>
            <span class="sfp-count">{{ facet.includeCount }}</span>
          </button>
          <button
            class="sfp-btn sfp-btn-any"
            type="button"
            :data-facet-count="String(facet.anyCount)"
            :data-facet-action="'any'"
            @click="$emit('facet-any', facet)"
            :title="$t('search.facet.anyHint', { tag: facet.tagDisplay, count: facet.anyCount })"
            :aria-label="$t('search.facet.anyHint', { tag: facet.tagDisplay, count: facet.anyCount })"
          >
            <span class="sfp-btn-label">{{ $t('search.facet.anyLabel') }}</span>
            <span class="sfp-count">{{ facet.anyCount }}</span>
          </button>
          <button
            class="sfp-btn sfp-btn-exclude"
            type="button"
            :data-facet-count="String(facet.excludeCount)"
            :data-facet-action="'exclude'"
            @click="$emit('facet-exclude', facet)"
            :title="$t('search.facet.excludeHint', { tag: facet.tagDisplay, count: facet.excludeCount })"
            :aria-label="$t('search.facet.excludeHint', { tag: facet.tagDisplay, count: facet.excludeCount })"
          >
            <span class="sfp-btn-label">{{ $t('search.facet.excludeLabel') }}</span>
            <span class="sfp-count">{{ facet.excludeCount }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import type { SearchFacet } from '../types/search'

export default defineComponent({
  name: 'SearchFacetPanel',
  props: {
    facets: { type: Array as PropType<SearchFacet[]>, default: () => [] },
  },
  emits: ['facet-include', 'facet-any', 'facet-exclude'],
})
</script>

<style scoped>
.search-facet-panel {
  padding: 12px 14px;
  border: 1px solid var(--border-color, #E2E8F0);
  border-radius: 10px;
  background: var(--bg-secondary, #FFF);
}
.sfp-title {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #0F172A);
}
.sfp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sfp-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  transition: all 0.15s var(--ease-out, ease-out);
}
.sfp-item:hover {
  background: rgba(37, 99, 235, 0.04);
  border-color: rgba(37, 99, 235, 0.2);
}
.sfp-tag {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary, #2563EB);
}
.sfp-actions {
  display: flex;
  gap: 4px;
}
.sfp-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid var(--border-color, #E2E8F0);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  font-size: 11px;
  color: var(--text-secondary, #475569);
  transition: all 0.15s var(--ease-out, ease-out);
}
.sfp-btn:hover { border-color: var(--color-primary, #2563EB); color: var(--text-primary, #0F172A); }
.sfp-btn:focus-visible { outline: 2px solid var(--color-primary, #2563EB); outline-offset: 1px; }
.sfp-btn-label { line-height: 1; }
.sfp-count {
  font-size: 10px;
  color: var(--text-hint, #94A3B8);
  background: rgba(148, 163, 184, 0.15);
  border-radius: 7px;
  padding: 0 5px;
}
.sfp-btn-exclude:hover { border-color: rgba(220, 38, 38, 0.5); color: #dc2626; }
</style>
