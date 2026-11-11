<template>
  <div class="workspace-start-page" :data-theme-pack="themeId">
    <div class="workspace-start-page__inner">
      <header class="workspace-start-page__header">
        <div class="workspace-start-page__intro">
          <h1 class="workspace-start-page__title">{{ labels.title }}</h1>
          <p class="workspace-start-page__subtitle">{{ labels.subtitle }}</p>
        </div>

        <div class="workspace-start-page__shortcuts" role="group" :aria-label="labels.shortcutsGroup">
          <button class="workspace-start-page__shortcut" type="button" @click="emit('open-favorites')">
            <AppIcon name="favorites" :size="20" decorative />
            <span>{{ labels.openFavorites }}</span>
          </button>
          <button class="workspace-start-page__shortcut" type="button" @click="emit('open-library')">
            <AppIcon name="database" :size="20" decorative />
            <span>{{ labels.openLibrary }}</span>
          </button>
        </div>
      </header>

      <div class="workspace-start-page__search" role="search">
        <AppSearchField
          class="workspace-start-page__search-field"
          :model-value="searchQuery"
          input-class="workspace-start-page__search-input"
          type="search"
          :placeholder="labels.searchPlaceholder"
          :aria-label="labels.searchInput"
          :clear-label="clearSearchLabel"
          :show-clear="false"
          @input="updateSearchQuery"
          @keydown.enter.prevent="submitSearch"
        />
        <button class="workspace-start-page__search-submit" type="button" @click="submitSearch">
          {{ labels.searchButton }}
        </button>
      </div>

      <section class="workspace-start-page__category-section" :aria-label="labels.categoriesGroup">
        <h2 class="workspace-start-page__section-title">{{ labels.categoriesHeading }}</h2>
        <ul class="workspace-start-page__category-grid">
          <li v-for="category in categoryOptions" :key="category.id">
            <button
              class="workspace-start-page__category"
              :class="{ 'is-selected': category.id === selectedCategoryId }"
              type="button"
              :aria-pressed="category.id === selectedCategoryId"
              @click="selectCategory(category.id)"
            >
              <AdaptiveThemeIcon
                :name="category.icon"
                :theme-id="themeId"
                :size="28"
                :aria-label="category.label"
                decorative
              />
              <span class="workspace-start-page__category-label">{{ category.label }}</span>
            </button>
          </li>
        </ul>
      </section>

      <section class="workspace-start-page__tag-panel" :aria-label="labels.tagsGroup">
        <div class="workspace-start-page__tag-content">
          <h2 class="workspace-start-page__section-title">{{ labels.tagsHeading }}</h2>

          <div v-if="selectedCategory" class="workspace-start-page__tag-options">
            <button
              class="workspace-start-page__tag"
              :class="{ 'is-selected': selectedTagCanonical === null }"
              type="button"
              :aria-pressed="selectedTagCanonical === null"
              @click="selectTag(null)"
            >
              {{ labels.allTags }}
            </button>
            <button
              v-for="facet in visibleFacets"
              :key="facet.tagCanonical"
              class="workspace-start-page__tag"
              :class="{ 'is-selected': facet.tagCanonical === selectedTagCanonical }"
              type="button"
              :aria-pressed="facet.tagCanonical === selectedTagCanonical"
              @click="selectTag(facet.tagCanonical)"
            >
              <span class="workspace-start-page__tag-label">{{ facet.tagDisplay }}</span>
              <span class="workspace-start-page__tag-count">{{ facet.count }}</span>
            </button>
          </div>

          <p v-if="!selectedCategory" class="workspace-start-page__tag-state" role="status">
            {{ labels.chooseCategory }}
          </p>
          <p v-else-if="hasTagError" class="workspace-start-page__tag-state is-error" role="alert">
            {{ labels.tagsError }}
          </p>
          <p v-else-if="isTagLoading" class="workspace-start-page__tag-state" role="status">
            {{ labels.tagsLoading }}
          </p>
          <p v-else-if="!matchingTagContext" class="workspace-start-page__tag-state" role="status">
            {{ labels.tagsNotReady }}
          </p>
          <p v-else-if="visibleFacets.length === 0" class="workspace-start-page__tag-state" role="status">
            {{ labels.tagsEmpty }}
          </p>
          <p
            v-if="selectedCategory && selectedTagCanonical !== null && !selectedFacet"
            class="workspace-start-page__tag-state is-selection-unavailable"
            role="status"
          >
            {{ labels.selectedTagUnavailable }}
          </p>

          <p class="workspace-start-page__tag-note">{{ labels.tagsScopeNote }}</p>
          <button
            v-if="hasTagError && selectedCategory"
            class="workspace-start-page__retry"
            type="button"
            :disabled="isTagLoading"
            @click="retryTags"
          >
            <AppIcon name="refresh" :size="16" decorative />
            <span>{{ labels.retryTags }}</span>
          </button>
        </div>

        <button
          class="workspace-start-page__enter"
          type="button"
          :disabled="!canEnterCategory"
          @click="enterCategory"
        >
          <span>{{ enterCategoryLabel }}</span>
          <AppIcon name="chevron-right" :size="18" decorative />
        </button>
      </section>

      <footer class="workspace-start-page__footer">
        <button class="workspace-start-page__add" type="button" @click="emit('add-resources')">
          <AppIcon name="import" :size="20" decorative />
          <span>{{ labels.addResources }}</span>
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import AppSearchField from '../common/AppSearchField.vue'
import AdaptiveThemeIcon from '../theme-icons/AdaptiveThemeIcon.vue'
import i18n from '../../locales'
import { sanitizeTag } from '../../utils/searchQueryRoute'
import type { SidebarCategoryTagContext } from '../app-shell/types'

interface WorkspaceCategoryOption {
  readonly id: string
  readonly label: string
  readonly icon: string
}

interface WorkspaceStartPageLabels {
  readonly title: string
  readonly subtitle: string
  readonly shortcutsGroup: string
  readonly openFavorites: string
  readonly openLibrary: string
  readonly searchInput: string
  readonly searchPlaceholder: string
  readonly searchButton: string
  readonly categoriesGroup: string
  readonly categoriesHeading: string
  readonly tagsGroup: string
  readonly tagsHeading: string
  readonly chooseCategory: string
  readonly tagsNotReady: string
  readonly tagsLoading: string
  readonly tagsError: string
  readonly tagsEmpty: string
  readonly selectedTagUnavailable: string
  readonly tagsScopeNote: string
  readonly retryTags: string
  readonly allTags: string
  readonly enterCategory: (categoryLabel: string | null) => string
  readonly addResources: string
}

interface VisibleTagFacet {
  readonly tagCanonical: string
  readonly tagDisplay: string
  readonly count: number
}

interface CategoryTagSelection {
  readonly categoryId: string
  readonly tagCanonical: string | null
}

const props = defineProps<{
  categories: readonly WorkspaceCategoryOption[]
  selectedCategoryId: string | null
  tagContext: SidebarCategoryTagContext | null
  selectedTagCanonical: string | null
  searchQuery: string
  themeId: string
  labels: WorkspaceStartPageLabels
}>()

const emit = defineEmits<{
  'select-category': [categoryId: string]
  'select-tag': [selection: CategoryTagSelection]
  'update:searchQuery': [searchQuery: string]
  search: [searchQuery: string]
  'enter-category': [selection: CategoryTagSelection]
  'retry-tags': [categoryId: string]
  'open-favorites': []
  'open-library': []
  'add-resources': []
}>()

const clearSearchLabel = computed(() => i18n.global.t('search.clearSearch'))

const categoryOptions = computed<readonly WorkspaceCategoryOption[]>(() => {
  const seen = new Set<string>()
  const options: WorkspaceCategoryOption[] = []
  for (const category of props.categories) {
    if (
      typeof category.id !== 'string' ||
      category.id.trim().length === 0 ||
      typeof category.label !== 'string' ||
      category.label.trim().length === 0 ||
      seen.has(category.id)
    ) {
      continue
    }
    seen.add(category.id)
    options.push(category)
  }
  return options
})

const selectedCategory = computed(() =>
  categoryOptions.value.find((category) => category.id === props.selectedCategoryId) ?? null,
)
const enterCategoryLabel = computed(() => props.labels.enterCategory(selectedCategory.value?.label ?? null))

const matchingTagContext = computed(() => {
  const category = selectedCategory.value
  const context = props.tagContext
  return category && context?.categoryId === category.id ? context : null
})

const hasTagError = computed(() => Boolean(matchingTagContext.value?.error.trim()))
const isTagLoading = computed(() => matchingTagContext.value?.loading === true)

const visibleFacets = computed<readonly VisibleTagFacet[]>(() => {
  const context = matchingTagContext.value
  if (!context || context.loading || context.error.trim().length > 0) return []

  const seen = new Set<string>()
  const facets: VisibleTagFacet[] = []
  for (const facet of context.facets) {
    if (
      typeof facet.tagCanonical !== 'string' ||
      facet.tagCanonical.trim().length === 0 ||
      !Number.isSafeInteger(facet.count) ||
      facet.count <= 0 ||
      seen.has(facet.tagCanonical)
    ) {
      continue
    }

    const tagDisplay = sanitizeTag(facet.tagDisplay)
    if (tagDisplay === null || tagDisplay.length === 0) continue

    seen.add(facet.tagCanonical)
    facets.push({ tagCanonical: facet.tagCanonical, tagDisplay, count: facet.count })
  }
  return facets
})

const selectedFacet = computed(() => {
  if (props.selectedTagCanonical === null) return null
  return visibleFacets.value.find((facet) => facet.tagCanonical === props.selectedTagCanonical) ?? null
})

const canEnterCategory = computed(() =>
  selectedCategory.value !== null &&
  (props.selectedTagCanonical === null || selectedFacet.value !== null),
)

function selectCategory(categoryId: string): void {
  if (categoryOptions.value.some((category) => category.id === categoryId)) {
    emit('select-category', categoryId)
  }
}

function selectTag(tagCanonical: string | null): void {
  const category = selectedCategory.value
  if (!category) return
  if (tagCanonical !== null && !visibleFacets.value.some((facet) => facet.tagCanonical === tagCanonical)) return
  emit('select-tag', { categoryId: category.id, tagCanonical })
}

function updateSearchQuery(event: Event): void {
  const input = event.currentTarget as HTMLInputElement | null
  if (input) emit('update:searchQuery', input.value)
}

function submitSearch(): void {
  const searchQuery = props.searchQuery.trim()
  if (searchQuery.length > 0) emit('search', searchQuery)
}

function enterCategory(): void {
  const category = selectedCategory.value
  if (!category || !canEnterCategory.value) return
  emit('enter-category', {
    categoryId: category.id,
    tagCanonical: props.selectedTagCanonical,
  })
}

function retryTags(): void {
  const category = selectedCategory.value
  if (!category || !hasTagError.value || isTagLoading.value) return
  emit('retry-tags', category.id)
}
</script>

<style scoped>
.workspace-start-page {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  color: var(--text-primary);
  font-family: var(--font-family-base);
}

.workspace-start-page *,
.workspace-start-page *::before,
.workspace-start-page *::after {
  box-sizing: border-box;
}

.workspace-start-page__inner {
  width: min(100%, 70rem);
  min-width: 0;
  margin-inline: auto;
  padding: var(--spacing-2xl) var(--spacing-3xl) var(--spacing-3xl);
}

.workspace-start-page__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  min-width: 0;
  gap: var(--spacing-xl);
  margin-block-end: var(--spacing-2xl);
}

.workspace-start-page__intro {
  min-width: 0;
}

.workspace-start-page__title {
  margin: 0;
  color: var(--text-primary);
  font-size: 1.875rem;
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--letter-spacing-title);
  line-height: var(--line-height-tight);
  overflow-wrap: anywhere;
}

.workspace-start-page__subtitle {
  margin: var(--spacing-xs) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.workspace-start-page__shortcuts {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--spacing-sm);
  padding-block-start: var(--spacing-xs);
}

.workspace-start-page__shortcut,
.workspace-start-page__search-submit,
.workspace-start-page__category,
.workspace-start-page__tag,
.workspace-start-page__retry,
.workspace-start-page__enter,
.workspace-start-page__add {
  font: inherit;
  cursor: pointer;
}

.workspace-start-page__shortcut {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  min-height: 2.5rem;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}

.workspace-start-page__shortcut:hover {
  border-color: var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  color: var(--text-primary);
}

.workspace-start-page__search {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--spacing-md);
  margin-block-end: var(--spacing-2xl);
}

.workspace-start-page__search-field {
  flex: 1 1 0%;
  min-width: 0;
}

.workspace-start-page__search-submit,
.workspace-start-page__enter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  min-height: 2.5rem;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-lg);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: var(--text-inverse);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  transition: background-color var(--duration-fast) ease, border-color var(--duration-fast) ease;
}

.workspace-start-page__search-submit:hover,
.workspace-start-page__enter:not(:disabled):hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.workspace-start-page__section-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--letter-spacing-title);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.workspace-start-page__category-section {
  min-width: 0;
  margin-block-end: var(--spacing-xl);
}

.workspace-start-page__category-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: var(--spacing-sm);
  margin: var(--spacing-sm) 0 0;
  padding: 0;
  list-style: none;
}

.workspace-start-page__category-grid > li {
  min-width: 0;
  margin: 0;
  padding: 0;
}

.workspace-start-page__category {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  min-height: 5.5rem;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  color: var(--text-primary);
  text-align: center;
  line-height: var(--line-height-base);
  transition: border-color var(--duration-fast) ease, background-color var(--duration-fast) ease;
}

.workspace-start-page__category:hover {
  border-color: var(--border-color-strong);
  background: color-mix(in srgb, var(--bg-card) 92%, var(--color-primary-soft));
}

.workspace-start-page__category.is-selected {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--bg-card) 78%, var(--color-primary-soft));
  color: var(--color-primary-active);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-primary) 42%, transparent);
}

.workspace-start-page__category-label {
  min-width: 0;
  max-width: 100%;
  font-size: var(--font-size-base);
  overflow-wrap: anywhere;
}

.workspace-start-page__tag-panel {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  min-width: 0;
  gap: var(--spacing-xl);
  margin-block-end: var(--spacing-lg);
  padding: var(--spacing-lg);
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  background: color-mix(in srgb, var(--bg-card) 90%, transparent);
  box-shadow: var(--shadow-xs);
}

.workspace-start-page__tag-content {
  min-width: 0;
  flex: 1 1 auto;
}

.workspace-start-page__tag-options {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: var(--spacing-xs);
  min-width: 0;
  margin-block-start: var(--spacing-sm);
}

.workspace-start-page__tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.75rem;
  min-height: 2rem;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  text-align: start;
}

.workspace-start-page__tag:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--bg-card) 82%, var(--color-primary-soft));
}

.workspace-start-page__tag.is-selected {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--text-inverse);
}

.workspace-start-page__tag-label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.workspace-start-page__tag-count {
  flex: 0 0 auto;
  padding-inline-start: var(--spacing-xs);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
}

.workspace-start-page__tag-state,
.workspace-start-page__tag-note {
  margin: var(--spacing-sm) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.workspace-start-page__tag-state.is-error {
  color: var(--status-error);
}

.workspace-start-page__tag-state.is-selection-unavailable {
  color: var(--text-primary);
}

.workspace-start-page__retry {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  gap: var(--spacing-xs);
  margin-block-start: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.workspace-start-page__retry:not(:disabled):hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.workspace-start-page__enter:disabled {
  border-color: var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 82%, var(--border-color));
  color: var(--text-secondary);
  cursor: not-allowed;
}

.workspace-start-page__footer {
  min-width: 0;
}

.workspace-start-page__add {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  min-height: 3.25rem;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-lg);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
  transition: border-color var(--duration-fast) ease, background-color var(--duration-fast) ease;
}

.workspace-start-page__add:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--bg-card) 86%, var(--color-primary-soft));
}

.workspace-start-page button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.workspace-start-page[data-theme-pack='a'] .workspace-start-page__category,
.workspace-start-page[data-theme-pack='a'] .workspace-start-page__tag-panel,
.workspace-start-page[data-theme-pack='a'] .workspace-start-page__tag,
.workspace-start-page[data-theme-pack='a'] .workspace-start-page__add {
  backdrop-filter: blur(0.25rem) saturate(108%);
  -webkit-backdrop-filter: blur(0.25rem) saturate(108%);
  border-color: var(--theme-surface-edge, var(--border-color));
}

.workspace-start-page[data-theme-pack='b'] .workspace-start-page__category,
.workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag-panel,
.workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag,
.workspace-start-page[data-theme-pack='b'] .workspace-start-page__add {
  background-image: repeating-linear-gradient(
    0deg,
    color-mix(in srgb, var(--color-accent) 2.4%, transparent) 0 1px,
    transparent 1px 7px
  );
  border-color: color-mix(in srgb, var(--border-color) 72%, var(--color-accent));
}

:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] {
  --workspace-start-page-card-surface: color-mix(in srgb, var(--bg-input) 48%, transparent);
  --workspace-start-page-panel-surface: color-mix(in srgb, var(--bg-input) 68%, transparent);
  --workspace-start-page-selected-surface: color-mix(in srgb, var(--color-primary) 20%, transparent);
}

:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__category,
:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag,
:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__add {
  background-color: var(--workspace-start-page-card-surface);
}

:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag-panel {
  background-color: var(--workspace-start-page-panel-surface);
}

:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__category:hover:not(.is-selected),
:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag:hover:not(.is-selected),
:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__add:hover {
  background-color: var(--color-primary-soft);
}

:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__category.is-selected,
:root[data-theme='b'][data-color-scheme='light'][data-surface-material='frosted'] .workspace-start-page[data-theme-pack='b'] .workspace-start-page__tag.is-selected {
  border-color: var(--color-primary);
  background-color: var(--workspace-start-page-selected-surface);
  color: var(--color-primary-active);
}

.workspace-start-page[data-theme-pack='d'] .workspace-start-page__tag-panel {
  border-top-color: color-mix(in srgb, var(--color-primary) 48%, var(--color-accent));
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--color-accent) 22%, transparent), var(--shadow-xs);
}

@media (max-width: 1050px) {
  .workspace-start-page__category-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .workspace-start-page__inner {
    padding: var(--spacing-xl) var(--spacing-lg) var(--spacing-2xl);
  }

  .workspace-start-page__header {
    flex-direction: column;
    gap: var(--spacing-sm);
  }

  .workspace-start-page__shortcuts {
    padding-block-start: 0;
  }

  .workspace-start-page__category-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .workspace-start-page__tag-panel {
    align-items: stretch;
    flex-direction: column;
    gap: var(--spacing-lg);
  }

  .workspace-start-page__enter {
    align-self: flex-start;
  }
}

@media (max-width: 460px) {
  .workspace-start-page__inner {
    padding-inline: var(--spacing-md);
  }

  .workspace-start-page__title {
    font-size: 1.625rem;
  }

  .workspace-start-page__category-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .workspace-start-page__search {
    flex-wrap: wrap;
  }

  .workspace-start-page__search-field {
    flex-basis: 100%;
    width: 100%;
  }

  .workspace-start-page__search-submit {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace-start-page *,
  .workspace-start-page *::before,
  .workspace-start-page *::after {
    scroll-behavior: auto;
    transition-duration: 0.01ms;
  }
}
</style>
