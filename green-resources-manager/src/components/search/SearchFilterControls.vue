<template>
  <section class="search-filter-controls" aria-labelledby="search-filter-title">
    <fieldset class="filter-group">
      <legend id="search-filter-title">{{ t('search.filters.resourceClasses') }}</legend>
      <div class="filter-class-grid">
        <button
          v-for="option in resourceClassOptions"
          :key="option.key"
          class="filter-class-button"
          :class="{
            'is-selected': selectionState(option) === 'selected',
            'is-partial': selectionState(option) === 'partial',
          }"
          type="button"
          :data-resource-class="option.key"
          :data-selection-state="selectionState(option)"
          :aria-pressed="selectionState(option) === 'partial' ? 'mixed' : selectionState(option) === 'selected'"
          @click="toggleResourceClass(option)"
        >
          <AppIcon :name="option.key" decorative size="18" class="filter-class-icon" />
          <span class="filter-class-label">{{ classLabel(option.key) }}</span>
        </button>
      </div>
    </fieldset>

    <slot name="tags" />

    <section class="filter-more" :aria-label="t('search.filters.more')">
      <button
        class="filter-more-toggle"
        type="button"
        data-more-filters-toggle
        :aria-expanded="moreFiltersOpen"
        :aria-controls="moreFiltersOpen ? 'search-more-filters' : undefined"
        @click="moreFiltersOpen = !moreFiltersOpen"
      >
        <span>{{ t('search.filters.more') }}</span>
        <span
          class="filter-active-count"
          :aria-label="t('search.filters.activeFilters', { count: activeFilterCount })"
        >{{ activeFilterCount }}</span>
        <span class="filter-more-chevron" :class="{ 'is-open': moreFiltersOpen }" aria-hidden="true" />
      </button>

      <div v-if="moreFiltersOpen" id="search-more-filters" class="filter-more-content" data-more-filters-content>
        <fieldset class="filter-group">
          <legend>{{ t(customCategoryScope ? 'search.filters.customCategories' : 'search.filters.categories') }}</legend>
          <p v-if="categoriesLoading" class="filter-muted" role="status">{{ t('search.filters.loading') }}</p>
          <div v-if="categoriesError" class="filter-error" role="alert">
            <span>{{ t('search.filters.loadError') }}</span>
            <button class="filter-retry" type="button" :disabled="categoriesLoading" @click="emit('retry')">
              {{ t('search.errors.retry') }}
            </button>
          </div>
          <div v-if="visibleCategories.length > 0" class="filter-category-list">
            <label v-for="category in visibleCategories" :key="category.id" class="filter-option">
              <input
                type="checkbox"
                :data-category-id="category.id"
                :checked="hasCategory(category.id)"
                @change="toggleCategory(category.id)"
              >
              <span>{{ category.displayName || t('search.filters.unknownCategory') }}</span>
            </label>
          </div>
          <p v-if="!categoriesLoading && !categoriesError && visibleCategories.length === 0" class="filter-muted">
            {{ t(customCategoryScope ? 'search.filters.customNoCategories' : 'search.filters.noCategories') }}
          </p>
        </fieldset>

        <fieldset class="filter-group filter-refine">
          <legend>{{ t('search.filters.refine') }}</legend>
          <label class="filter-option">
            <input
              type="checkbox"
              data-filter="favorite"
              :checked="conditions.favorite"
              @change="emit('change', { favorite: !conditions.favorite })"
            >
            <span>{{ t('search.filters.favorite') }}</span>
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.availability') }}</span>
            <select data-filter="availability" :value="conditions.availability" @change="changeValue($event, 'availability')">
              <option v-for="option in availabilityOptions" :key="option" :value="option">
                {{ t(`search.availability.${option === 'drive-offline' ? 'driveOffline' : option}`) }}
              </option>
            </select>
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.sort') }}</span>
            <select data-filter="sort" :value="conditions.sort" @change="changeValue($event, 'sort')">
              <option v-for="option in sortOptions" :key="option" :value="option">
                {{ t(`search.sort.${option}`) }}
              </option>
            </select>
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.createdFrom') }}</span>
            <input data-filter="createdAtFrom" type="date" :value="conditions.createdAtFrom" @change="changeValue($event, 'createdAtFrom')">
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.createdTo') }}</span>
            <input data-filter="createdAtTo" type="date" :value="conditions.createdAtTo" @change="changeValue($event, 'createdAtTo')">
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.updatedFrom') }}</span>
            <input data-filter="updatedAtFrom" type="date" :value="conditions.updatedAtFrom" @change="changeValue($event, 'updatedAtFrom')">
          </label>
          <label class="filter-field">
            <span>{{ t('search.filters.updatedTo') }}</span>
            <input data-filter="updatedAtTo" type="date" :value="conditions.updatedAtTo" @change="changeValue($event, 'updatedAtTo')">
          </label>
        </fieldset>
      </div>
    </section>
  </section>
</template>

<script lang="ts">
import { computed, defineComponent, ref, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import type { CategoryRecord } from '../../types/category'
import type { SearchAvailability, SearchConditions, SearchSort } from '../../types/search'

type SearchResourceClassOption = { key: string; resourceTypes: readonly string[] }
type SearchFilterChangeKey =
  | 'availability'
  | 'sort'
  | 'createdAtFrom'
  | 'createdAtTo'
  | 'updatedAtFrom'
  | 'updatedAtTo'

const AVAILABILITY_OPTIONS: readonly SearchAvailability[] = ['any', 'available', 'missing', 'drive-offline', 'unknown']
const SORT_OPTIONS: readonly SearchSort[] = ['relevance', 'recentlyAdded', 'updatedAt', 'name', 'favorite']

export default defineComponent({
  name: 'SearchFilterControls',
  components: { AppIcon },
  props: {
    conditions: { type: Object as PropType<SearchConditions>, required: true },
    categories: { type: Array as PropType<readonly CategoryRecord[]>, default: () => [] },
    categoriesLoading: { type: Boolean, default: false },
    categoriesError: { type: String, default: '' },
    resourceClassOptions: { type: Array as PropType<readonly SearchResourceClassOption[]>, required: true },
    customCategoryScope: { type: Boolean, default: false },
  },
  emits: ['change', 'retry'],
  setup(props, { emit }) {
    const { t } = useI18n()
    const moreFiltersOpen = ref(false)
    const visibleCategories = computed(() =>
      props.customCategoryScope
        ? props.categories.filter((category) => category.kind === 'custom' && !category.isHidden)
        : props.categories
    )
    const activeFilterCount = computed(() => {
      const conditions = props.conditions
      return [
        conditions.categoryIds.length > 0,
        conditions.favorite,
        conditions.availability !== 'any',
        conditions.sort !== 'relevance',
        !!(conditions.createdAtFrom || conditions.createdAtTo || conditions.updatedAtFrom || conditions.updatedAtTo),
      ].filter(Boolean).length
    })

    function hasCategory(id: string): boolean {
      return props.conditions.categoryIds.includes(id)
    }

    function toggleCategory(id: string): void {
      const categoryIds = hasCategory(id)
        ? props.conditions.categoryIds.filter((value) => value !== id)
        : [...props.conditions.categoryIds, id]
      emit('change', { categoryIds })
    }

    function selectionState(option: SearchResourceClassOption): 'none' | 'partial' | 'selected' {
      const selectedCount = option.resourceTypes.filter((type) => props.conditions.resourceTypes.includes(type)).length
      if (selectedCount === 0) return 'none'
      return selectedCount === option.resourceTypes.length ? 'selected' : 'partial'
    }

    function toggleResourceClass(option: SearchResourceClassOption): void {
      const selected = option.resourceTypes.some((type) => props.conditions.resourceTypes.includes(type))
      const group = new Set(option.resourceTypes)
      const resourceTypes = props.conditions.resourceTypes.filter((type) => !group.has(type))
      if (!selected) {
        for (const type of option.resourceTypes) {
          if (!resourceTypes.includes(type)) resourceTypes.push(type)
        }
      }
      emit('change', { resourceTypes })
    }

    function changeValue(event: Event, key: SearchFilterChangeKey): void {
      const target = event.target as HTMLSelectElement | HTMLInputElement
      emit('change', { [key]: target.value } as Partial<SearchConditions>)
    }

    function classLabel(key: string): string {
      return t(`search.classes.${key}`)
    }

    return {
      t,
      emit,
      moreFiltersOpen,
      activeFilterCount,
      visibleCategories,
      availabilityOptions: AVAILABILITY_OPTIONS,
      sortOptions: SORT_OPTIONS,
      hasCategory,
      toggleCategory,
      selectionState,
      toggleResourceClass,
      changeValue,
      classLabel,
    }
  },
})
</script>

<style scoped>
.search-filter-controls {
  display: grid;
  gap: var(--spacing-md);
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.filter-group {
  display: grid;
  gap: var(--spacing-xs);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.filter-group legend {
  display: flex;
  align-items: center;
  min-width: 0;
  margin-bottom: var(--spacing-xs);
  padding: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}
.filter-class-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--spacing-xs);
}
.filter-class-button {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-sm);
  padding-inline-start: calc(var(--spacing-md) + var(--spacing-xs));
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-base);
  line-height: 1.25;
  text-align: start;
  transition: border-color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), color var(--duration-fast) var(--ease-out);
}
.filter-class-icon {
  flex: 0 0 auto;
  width: 1.125rem;
  height: 1.125rem;
}
.filter-class-label { min-width: 0; overflow-wrap: anywhere; }
.filter-class-button:hover { border-color: var(--color-primary); background: var(--bg-input-hover); color: var(--text-primary); }
.filter-class-button:focus-visible, .filter-more-toggle:focus-visible, .filter-retry:focus-visible {
  outline: 3px solid var(--color-primary);
  outline-offset: 2px;
}
.filter-class-button.is-selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
}
.filter-class-button.is-selected::before {
  position: absolute;
  top: calc(50% - 7px);
  inset-inline-start: 4px;
  width: 3px;
  height: 14px;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  content: '';
}
.filter-class-button.is-partial {
  border-style: dashed;
  border-color: var(--color-primary);
  background: var(--bg-input-hover);
  color: var(--text-primary);
}
.filter-class-button.is-partial::before {
  position: absolute;
  top: calc(50% - 1px);
  inset-inline-start: var(--spacing-xs);
  width: 10px;
  height: 2px;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  content: '';
}
.filter-more { min-width: 0; border-top: 1px solid var(--border-color); }
.filter-more-toggle {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  width: 100%;
  min-height: 44px;
  padding: var(--spacing-xs) 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
  text-align: start;
}
.filter-more-toggle[aria-expanded='true'] { color: var(--color-primary); }
.filter-active-count {
  display: inline-grid;
  place-items: center;
  min-width: 1.5rem;
  min-height: 1.5rem;
  margin-inline-start: auto;
  padding: 0 var(--spacing-xs);
  border-radius: var(--radius-full);
  background: var(--bg-input-hover);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
}
.filter-more-chevron {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg);
  transition: transform var(--duration-fast) var(--ease-out);
}
.filter-more-chevron.is-open { transform: rotate(225deg); }
.filter-more-content { display: grid; gap: var(--spacing-md); padding-block: var(--spacing-sm) var(--spacing-xs); }
.filter-category-list { display: grid; gap: 2px; }
.filter-option {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  min-height: 44px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.35;
  cursor: pointer;
}
.filter-option span { min-width: 0; overflow-wrap: anywhere; }
.filter-option input { flex: 0 0 auto; accent-color: var(--color-primary); }
.filter-refine { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-sm) var(--spacing-xs); }
.filter-refine legend { grid-column: 1 / -1; }
.filter-refine > .filter-option { grid-column: 1 / -1; }
.filter-field { display: grid; gap: 4px; min-width: 0; color: var(--text-secondary); font-size: var(--font-size-xs); }
.filter-field select, .filter-field input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding-inline: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-sm);
}
.filter-option input:focus-visible, .filter-field select:focus-visible, .filter-field input:focus-visible {
  outline: 3px solid var(--color-primary);
  outline-offset: 2px;
}
.filter-muted, .filter-error { margin: 0; color: var(--text-tertiary); font-size: var(--font-size-sm); line-height: 1.45; }
.filter-error { display: grid; gap: var(--spacing-xs); color: var(--color-error); }
.filter-muted, .filter-error > span { overflow-wrap: anywhere; }
.filter-retry {
  justify-self: start;
  min-height: 44px;
  padding-inline: var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
}
.filter-retry:hover:not(:disabled) { border-color: var(--color-primary); background: var(--bg-input-hover); }
.filter-retry:disabled { opacity: 0.6; cursor: not-allowed; }

:global([data-theme='a'] .search-filter-controls .filter-class-button) { border-radius: var(--radius-sm); }

:global([data-theme='b'] .search-filter-controls .filter-class-button) { border-radius: var(--radius-lg); }

:global([data-theme='d'] .search-filter-controls > .filter-group:first-child > legend::after) {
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
  .filter-class-button, .filter-more-chevron { transition: none; }
}
</style>
