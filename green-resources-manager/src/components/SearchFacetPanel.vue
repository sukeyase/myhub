<template>
  <section
    v-if="searched || loading || facets.length > 0"
    class="search-facet-panel"
    aria-live="polite"
    :aria-label="title || $t('search.facet.title')"
  >
    <h3 class="sfp-title">
      <span>{{ title || $t('search.facet.title') }}</span>
      <span v-if="!title" class="sfp-kind">{{ $t('search.conditionBar.tags') }}</span>
    </h3>
    <p v-if="loading" class="sfp-status" data-facet-state="loading" role="status">
      {{ $t('search.facet.loading') }}
    </p>
    <div v-else-if="hasError" class="sfp-status sfp-status--error" data-facet-state="error" role="alert">
      <span>{{ $t('search.facet.error') }}</span>
      <button class="sfp-retry" type="button" @click="$emit('retry')">
        {{ $t('search.errors.retry') }}
      </button>
    </div>
    <p v-else-if="searched && total === 0" class="sfp-status" data-facet-state="no-results" role="status">
      {{ $t('search.facet.noResults') }}
    </p>
    <p v-else-if="searched && facets.length === 0" class="sfp-status" data-facet-state="no-tags" role="status">
      {{ $t('search.facet.noTags') }}
    </p>
    <div v-else-if="facets.length > 0" class="sfp-list">
      <div
        v-for="facet in facets"
        :key="facet.tagCanonical"
        class="sfp-item"
        :data-facet-tag="facet.tagCanonical"
      >
        <button
          class="sfp-btn sfp-btn-include"
          type="button"
          :data-facet-count="String(facet.includeCount)"
          data-facet-action="include"
          @click="$emit('facet-include', facet)"
          :title="$t('search.facet.includeHint', { tag: facet.tagDisplay, count: facet.includeCount })"
          :aria-label="$t('search.facet.includeHint', { tag: facet.tagDisplay, count: facet.includeCount })"
        >
          <span class="sfp-tag">#{{ facet.tagDisplay }}</span>
          <span class="sfp-count">{{ facet.includeCount }}</span>
        </button>
        <div class="sfp-actions" role="group" :aria-label="$t('search.facet.actionsFor', { tag: facet.tagDisplay })">
          <button
            class="sfp-btn sfp-btn-exclude"
            type="button"
            :data-facet-count="String(facet.excludeCount)"
            data-facet-action="exclude"
            @click="$emit('facet-exclude', facet)"
            :title="$t('search.facet.excludeHint', { tag: facet.tagDisplay, count: facet.excludeCount })"
            :aria-label="$t('search.facet.excludeHint', { tag: facet.tagDisplay, count: facet.excludeCount })"
          >
            <span class="sfp-btn-label" aria-hidden="true">−</span>
            <span class="sfp-count">{{ facet.excludeCount }}</span>
          </button>
          <button
            class="sfp-btn sfp-btn-any"
            type="button"
            :data-facet-count="String(facet.anyCount)"
            data-facet-action="any"
            @click="$emit('facet-any', facet)"
            :title="$t('search.facet.anyHint', { tag: facet.tagDisplay, count: facet.anyCount })"
            :aria-label="$t('search.facet.anyHint', { tag: facet.tagDisplay, count: facet.anyCount })"
          >
            <span class="sfp-btn-label" aria-hidden="true">+</span>
            <span class="sfp-count">{{ facet.anyCount }}</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import type { SearchFacet } from '../types/search'

export default defineComponent({
  name: 'SearchFacetPanel',
  props: {
    facets: { type: Array as PropType<SearchFacet[]>, default: () => [] },
    title: { type: String, default: '' },
    searched: { type: Boolean, default: false },
    loading: { type: Boolean, default: false },
    hasError: { type: Boolean, default: false },
    total: { type: Number, default: -1 },
  },
  emits: ['facet-include', 'facet-any', 'facet-exclude', 'retry'],
})
</script>

<style scoped>
.search-facet-panel {
  position: relative;
  display: grid;
  gap: var(--spacing-sm);
  min-width: 0;
  padding-block-start: var(--spacing-sm);
  border-top: 1px solid var(--border-color);
}
.sfp-title {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}
.sfp-kind {
  padding: 2px var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-full);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-regular);
}
.sfp-status { margin: 0; color: var(--text-secondary); font-size: var(--font-size-sm); line-height: 1.5; }
.sfp-status--error { display: grid; gap: var(--spacing-xs); color: var(--color-error); }
.sfp-retry {
  justify-self: start;
  min-height: 44px;
  padding-inline: var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
}
.sfp-retry:hover { border-color: var(--color-primary); background: var(--bg-input-hover); }
.sfp-retry:focus-visible { outline: 3px solid var(--color-primary); outline-offset: 2px; }
.sfp-list { display: grid; gap: 0; }
.sfp-item {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  min-width: 0;
  border-bottom: 1px solid var(--border-color);
}
.sfp-tag {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sfp-actions {
  display: flex;
  transition: opacity var(--duration-fast) var(--ease-out);
}
.sfp-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
  min-width: 0;
  min-height: 44px;
  padding-inline: var(--spacing-xs);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
}
.sfp-btn-include { justify-content: space-between; text-align: start; }
.sfp-btn-include .sfp-count {
  padding: 2px var(--spacing-xs);
  border-radius: var(--radius-full);
  background: var(--color-primary-soft);
}
.sfp-actions .sfp-btn { min-width: 44px; }
.sfp-btn:hover { background: var(--bg-input-hover); color: var(--text-primary); }
.sfp-btn:focus-visible { outline: 3px solid var(--color-primary); outline-offset: -3px; }
.sfp-btn-label,
.sfp-count { min-width: 0; max-width: 100%; overflow-wrap: anywhere; text-align: center; }
.sfp-btn-label { flex-shrink: 0; line-height: 1.2; }
.sfp-count { flex-shrink: 0; color: var(--text-secondary); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; line-height: 1.2; }
.sfp-btn-exclude:hover { color: var(--color-error); }

@media (hover: hover) and (pointer: fine) {
  .sfp-item { min-height: 30px; }
  .sfp-btn { min-height: 0; }
  .sfp-actions .sfp-btn { min-width: 26px; }

  .sfp-item:not(:is(:hover, :focus-within)) .sfp-actions {
    opacity: 0;
    pointer-events: none;
  }
  .sfp-item:not(:is(:hover, :focus-within)) .sfp-btn-include::after {
    position: absolute;
    inset: 0;
    content: '';
  }
}

@media (any-pointer: coarse) {
  .sfp-btn { min-height: 44px; }
  .sfp-actions .sfp-btn { min-width: 44px; }
  .sfp-item:not(:is(:hover, :focus-within)) .sfp-actions {
    opacity: 1;
    pointer-events: auto;
  }
  .sfp-item:not(:is(:hover, :focus-within)) .sfp-btn-include::after { content: none; }
}

:global([data-theme='b'] .search-facet-panel .sfp-item) { border-bottom-style: dashed; }

:global([data-theme='d'] .search-facet-panel .sfp-title::after) {
  width: 14px;
  height: 5px;
  margin-inline-start: var(--spacing-xs);
  border-radius: 90% 10% 90% 10%;
  background: var(--color-accent);
  box-shadow: 6px 2px 0 -1px var(--color-primary-soft);
  content: '';
  opacity: 0.72;
  transform: rotate(-24deg);
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .sfp-actions { transition: none; }
}
</style>
