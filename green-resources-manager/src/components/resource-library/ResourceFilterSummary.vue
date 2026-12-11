<template>
  <section
    ref="summaryRoot"
    class="resource-filter-summary"
    :class="{
      'resource-filter-summary--tag-options': showTagOptions,
      'resource-filter-summary--idle': conditions.length === 0,
      'resource-filter-summary--compact': showCompactEmpty,
    }"
    :data-scope-key="scopeKey"
    :aria-labelledby="summaryTitleId"
  >
    <div class="resource-filter-summary__heading">
      <h2 :id="summaryTitleId" tabindex="-1">{{ t('search.conditionBar.selectedTitle') }}</h2>
      <button
        v-if="hasOtherActiveFilters"
        type="button"
        class="resource-filter-summary__clear-tags resource-filter-summary__reset"
        data-testid="filter-summary-reset-active"
        @click="resetActiveFilters($event)"
      >
        <AppIcon name="refresh" decorative :size="14" />
        {{ t('views.resourceLibraryAggregate.resetActiveFilters') }}
      </button>
      <button
        v-if="tagFilter && hasActiveConditions(tagFilter)"
        type="button"
        class="resource-filter-summary__clear-tags"
        data-testid="filter-summary-clear-tags"
        @click="clearFilter(tagFilter.key, $event)"
      >
        {{ t('views.resourceLibraryAggregate.clearTags') }}
      </button>
    </div>

    <div class="resource-filter-summary__conditions" aria-live="polite">
      <span v-if="conditions.length === 0 && !showTagOptions" class="resource-filter-summary__empty">
        —
      </span>
      <div
        v-for="condition in conditions"
        :key="condition.filterKey + ':' + condition.mode + ':' + condition.index + ':' + condition.rawName"
        class="resource-filter-summary__condition"
        :class="'resource-filter-summary__condition--' + condition.mode"
      >
        <span class="resource-filter-summary__condition-label">
          <span class="resource-filter-summary__kind">{{ condition.groupTitle }}</span>
          <span class="resource-filter-summary__mode">
            {{ condition.mode === 'include' ? t('search.facet.includeLabel') : t('search.facet.excludeLabel') }}
          </span>
          <span class="resource-filter-summary__name">{{ condition.displayName }}</span>
        </span>
        <button
          type="button"
          class="resource-filter-summary__remove"
          :data-testid="'filter-summary-remove-' + condition.filterKey + '-' + condition.mode + '-' + condition.index"
          :aria-label="removeLabel(condition)"
          :title="removeLabel(condition)"
          @click="removeCondition(condition, $event)"
        >
          <AppIcon name="close" decorative :size="16" />
        </button>
      </div>
    </div>

    <p
      v-if="showCompactEmpty"
      class="resource-filter-summary__tag-status resource-filter-summary__tag-empty"
      role="status"
      tabindex="-1"
      data-testid="resource-filter-summary-tags-empty"
    >
      {{ t('views.resourceLibraryAggregate.emptyTagFacets') }}
    </p>
    <section
      v-else-if="showTagOptions"
      class="resource-filter-summary__tag-options"
      :aria-busy="isLoading ? 'true' : undefined"
      :aria-label="t('views.resourceLibraryAggregate.tagsTitle')"
    >
      <h3 v-if="collapsibleTagOptions">
        <AppButton
          type="secondary"
          size="sm"
          variant="soft"
          block
          class="resource-filter-summary__tag-toggle"
          data-testid="resource-filter-summary-tags-toggle"
          :aria-expanded="tagOptionsExpanded"
          :aria-controls="tagOptionsRegionId"
          @click="toggleTagOptions"
        >
          <span class="resource-filter-summary__tag-toggle-label">
            {{ t('views.resourceLibraryAggregate.tagsTitle') }}
          </span>
          <span class="resource-filter-summary__tag-toggle-count">{{ tagItems.length }}</span>
          <span
            v-if="!tagOptionsExpanded && isLoading"
            class="resource-filter-summary__tag-toggle-status"
          >
            {{ t('search.facet.loading') }}
          </span>
          <span
            v-else-if="!tagOptionsExpanded && tagItems.length === 0"
            class="resource-filter-summary__tag-toggle-status"
          >
            {{ t('views.resourceLibraryAggregate.emptyTagFacets') }}
          </span>
          <AppIcon
            class="resource-filter-summary__tag-toggle-icon"
            :name="tagOptionsExpanded ? 'chevron-down' : 'chevron-right'"
            decorative
            :size="16"
          />
        </AppButton>
      </h3>
      <h3 v-else>{{ t('views.resourceLibraryAggregate.tagsTitle') }}</h3>
      <div
        class="resource-filter-summary__tag-content"
        data-testid="resource-filter-summary-tag-region"
        :id="collapsibleTagOptions ? tagOptionsRegionId : undefined"
        :role="collapsibleTagOptions ? 'group' : undefined"
        :aria-label="collapsibleTagOptions ? t('views.resourceLibraryAggregate.tagsTitle') : undefined"
        v-show="!collapsibleTagOptions || tagOptionsExpanded"
      >
        <p
          v-if="isLoading"
          class="resource-filter-summary__tag-status"
          role="status"
          data-testid="resource-filter-summary-tags-loading"
        >
          {{ t('search.facet.loading') }}
        </p>
        <p
          v-else-if="tagItems.length === 0"
          class="resource-filter-summary__tag-status"
          role="status"
          data-testid="resource-filter-summary-tags-empty"
        >
          {{ t('views.resourceLibraryAggregate.emptyTagFacets') }}
        </p>
        <div
          v-else
          class="resource-filter-summary__tag-candidates"
          role="list"
          data-testid="resource-filter-summary-tag-candidates"
        >
          <div
            v-for="(item, index) in tagItems"
            :key="item.name"
            class="resource-filter-summary__tag-option"
            role="listitem"
            :data-testid="'tag-option-' + index"
          >
            <button
              type="button"
              class="resource-filter-summary__tag-include"
              :class="{
                'resource-filter-summary__tag-include--active': isTagSelected(item.name),
              }"
              :aria-pressed="isTagSelected(item.name)"
              :aria-label="tagActionLabel('include', item.name)"
              :title="tagActionLabel('include', item.name)"
              :data-testid="'tag-option-include-' + index"
              @click="selectTag(item.name)"
            >
              <AppIcon
                :name="isTagSelected(item.name) ? 'check' : 'tag'"
                decorative
                :size="16"
              />
              <span class="resource-filter-summary__tag-include-label">
                {{ t('search.facet.includeLabel') }}
              </span>
              <span class="resource-filter-summary__tag-name">
                {{ presentation.displayName(item.name) }}
              </span>
              <span class="resource-filter-summary__tag-count">{{ item.count }}</span>
            </button>
            <button
              type="button"
              class="resource-filter-summary__tag-exclude"
              :class="{ 'resource-filter-summary__tag-exclude--active': isTagExcluded(item.name) }"
              :aria-pressed="isTagExcluded(item.name)"
              :aria-label="tagActionLabel('exclude', item.name)"
              :title="tagActionLabel('exclude', item.name)"
              :data-testid="'tag-option-exclude-' + index"
              @click="excludeTag(item.name)"
            >
              <AppIcon :name="isTagExcluded(item.name) ? 'check-circle' : 'x-circle'" decorative :size="16" />
              <span>{{ t('search.facet.excludeLabel') }}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppIcon from '../common/AppIcon.vue'
import i18n from '../../locales'
import type { ResourceFilterPresentation } from './resourceFilterPresentation'

interface ResourceFilterItem {
  name: string
  count: number
}

interface ResourceFilterGroup {
  key: string
  title: string
  items: ResourceFilterItem[]
  selected: string[] | null
  excluded: string[] | null
}

interface FilterEventPayload {
  filterKey: string
  itemName: string
}

type ConditionMode = 'include' | 'exclude'
interface SummaryCondition {
  filterKey: string
  groupTitle: string
  mode: ConditionMode
  index: number
  rawName: string
  displayName: string
}

const props = withDefaults(defineProps<{
  filters: ResourceFilterGroup[]
  scopeKey: string
  presentation: ResourceFilterPresentation
  showTagOptions?: boolean
  collapsibleTagOptions?: boolean
  isLoading?: boolean
}>(), {
  showTagOptions: false,
  collapsibleTagOptions: false,
  isLoading: false,
})

const emit = defineEmits<{
  (event: 'filter-select', payload: FilterEventPayload): void
  (event: 'filter-exclude', payload: FilterEventPayload): void
  (event: 'filter-clear', filterKey: string): void
}>()

const t = (key: string, values?: Record<string, string | number>): string => String(i18n.global.t(key, values))
const tagOptionsExpanded = ref(false)
const summaryRoot = ref<HTMLElement | null>(null)
const summaryId = getCurrentInstance()?.uid ?? 0
const summaryTitleId = `resource-filter-summary-title-${summaryId}`
const tagOptionsRegionId = `resource-filter-summary-tag-region-${summaryId}`
const tagFilter = computed(() => props.filters.find((filter) => filter.key === 'tags'))
const tagItems = computed<ResourceFilterItem[]>(() => (
  Array.isArray(tagFilter.value?.items) ? tagFilter.value.items : []
))

function activeNames(names: string[] | null): string[] {
  return Array.isArray(names) ? names : []
}

function hasActiveConditions(filter: ResourceFilterGroup): boolean {
  return activeNames(filter.selected).length > 0 || activeNames(filter.excluded).length > 0
}

const hasOtherActiveFilters = computed(() => props.filters.some(
  (filter) => filter.key !== 'tags' && hasActiveConditions(filter),
))

const conditions = computed<SummaryCondition[]>(() => props.filters.flatMap((filter) => {
  const groupTitle = filter.key === 'tags'
    ? t('views.resourceLibraryAggregate.tagsTitle')
    : filter.title
  return [
    ...activeNames(filter.selected).map((rawName, index) => ({
      filterKey: filter.key,
      groupTitle,
      mode: 'include' as const,
      index,
      rawName,
      displayName: props.presentation.displayName(rawName),
    })),
    ...activeNames(filter.excluded).map((rawName, index) => ({
      filterKey: filter.key,
      groupTitle,
      mode: 'exclude' as const,
      index,
      rawName,
      displayName: props.presentation.displayName(rawName),
    })),
  ]
}))

const showCompactEmpty = computed(() => (
  props.showTagOptions && props.collapsibleTagOptions && !props.isLoading &&
  tagItems.value.length === 0 && conditions.value.length === 0
))

function removeLabel(condition: SummaryCondition): string {
  const action = condition.mode === 'include'
    ? t('search.conditionBar.removeTag', { tag: condition.displayName })
    : t('search.conditionBar.removeExcludeTag', { tag: condition.displayName })
  return `${condition.groupTitle}: ${action}`
}

function updateWithFocus(event: MouseEvent, action: () => void): void {
  const root = summaryRoot.value
  const trigger = event.currentTarget
  const scopeKey = props.scopeKey
  const restoreFocus = trigger instanceof HTMLElement && document.activeElement === trigger
  const previousIndex = root && trigger instanceof HTMLElement
    ? Array.from(root.querySelectorAll('.resource-filter-summary__remove')).indexOf(trigger)
    : -1
  action()
  if (!restoreFocus) return
  void nextTick(() => {
    if (!root?.isConnected || props.scopeKey !== scopeKey || trigger.isConnected) return
    // A parent may navigate or move focus while handling the filter event.
    if (document.activeElement !== document.body && document.activeElement !== null) return
    const remaining = root.querySelectorAll<HTMLButtonElement>('.resource-filter-summary__remove')
    const nextCondition = remaining[Math.min(Math.max(previousIndex, 0), remaining.length - 1)]
    const nextControl = nextCondition ?? root.querySelector<HTMLElement>(
      '.resource-filter-summary__tag-toggle, .resource-filter-summary__tag-include, .resource-filter-summary__tag-empty',
    ) ?? root.querySelector<HTMLElement>('h2')
    nextControl?.focus()
  })
}

function clearFilter(filterKey: string, event: MouseEvent): void {
  updateWithFocus(event, () => emit('filter-clear', filterKey))
}

function resetActiveFilters(event: MouseEvent): void {
  // Snapshot the active groups before the existing synchronous dispatch updates props.
  const keys = [...new Set(props.filters.filter(hasActiveConditions).map((filter) => filter.key))]
  updateWithFocus(event, () => keys.forEach((key) => emit('filter-clear', key)))
}

function removeCondition(condition: SummaryCondition, event: MouseEvent): void {
  const payload = { filterKey: condition.filterKey, itemName: condition.rawName }
  updateWithFocus(event, () => {
    if (condition.mode === 'include') emit('filter-select', payload)
    else emit('filter-exclude', payload)
  })
}

function isTagSelected(rawName: string): boolean {
  return activeNames(tagFilter.value?.selected ?? null).includes(rawName)
}

function isTagExcluded(rawName: string): boolean {
  return activeNames(tagFilter.value?.excluded ?? null).includes(rawName)
}

function tagActionLabel(mode: ConditionMode, rawName: string): string {
  const action = mode === 'include'
    ? t('search.facet.includeLabel')
    : t('search.facet.excludeLabel')
  return `${action} ${props.presentation.displayName(rawName)}`
}

function selectTag(rawName: string): void {
  const filter = tagFilter.value
  if (!filter) return
  emit('filter-select', { filterKey: filter.key, itemName: rawName })
}

function excludeTag(rawName: string): void {
  const filter = tagFilter.value
  if (!filter) return
  emit('filter-exclude', { filterKey: filter.key, itemName: rawName })
}

function toggleTagOptions(): void {
  tagOptionsExpanded.value = !tagOptionsExpanded.value
}
</script>

<style scoped>
.resource-filter-summary {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  border-block-end: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-primary);
}

.resource-filter-summary.resource-filter-summary--idle.resource-filter-summary--compact {
  flex: 0 1 auto;
  width: fit-content;
  max-width: 100%;
}

.resource-filter-summary--compact .resource-filter-summary__conditions {
  display: none;
}

.resource-filter-summary__heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  min-width: 0;
  gap: var(--spacing-sm);
}

.resource-filter-summary__heading h2 {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25;
}

.resource-filter-summary__clear-tags,
.resource-filter-summary__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2rem;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
}

.resource-filter-summary__clear-tags {
  min-width: 2rem;
  max-width: 100%;
  box-sizing: border-box;
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-sm);
  font-size: var(--font-size-xs);
  overflow-wrap: anywhere;
}

.resource-filter-summary__reset {
  border-color: var(--border-color);
  font-weight: var(--font-weight-semibold);
}

.resource-filter-summary__reset > :first-child {
  flex: 0 0 auto;
}

.resource-filter-summary__clear-tags:hover,
.resource-filter-summary__remove:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.resource-filter-summary__conditions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: start;
  min-width: 0;
  gap: var(--spacing-xs);
  max-block-size: min(8rem, 25vh);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-secondary) 45%, transparent) transparent;
}

.resource-filter-summary__tag-options {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--spacing-xs);
  container: resource-tags / inline-size;
}

.resource-filter-summary__tag-options h3 {
  min-width: 0;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25;
}

.resource-filter-summary__tag-content {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--spacing-xs);
}

.resource-filter-summary__tag-toggle {
  height: auto;
  min-height: var(--tag-toggle-height, var(--button-height));
  padding-block: var(--spacing-xs);
  text-align: start;
  white-space: normal;
}

.resource-filter-summary__tag-toggle :deep(.fun-button__content) {
  width: 100%;
  flex-wrap: wrap;
}

@media (pointer: coarse) {
  .resource-filter-summary__tag-toggle {
    --tag-toggle-height: 44px;
  }
}

.resource-filter-summary__tag-toggle-label {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: 1.35;
}

.resource-filter-summary__tag-toggle-count {
  flex: 0 0 auto;
  padding-inline: var(--spacing-xs);
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  line-height: 1.4;
  white-space: nowrap;
}

.resource-filter-summary__tag-toggle-status {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  line-height: 1.35;
}

.resource-filter-summary__tag-toggle-icon {
  flex: 0 0 auto;
  margin-inline-start: auto;
}

.resource-filter-summary__tag-status {
  margin: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.resource-filter-summary__tag-empty {
  color: var(--text-secondary);
}

.resource-filter-summary__tag-candidates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  align-content: start;
  min-width: 0;
  max-width: 100%;
  max-height: 11rem;
  box-sizing: border-box;
  gap: var(--spacing-sm);
  overflow-x: hidden;
  overflow-y: auto;
  padding: 0.375rem;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-secondary) 45%, transparent) transparent;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}

.resource-filter-summary__tag-candidates::-webkit-scrollbar {
  width: 0.5rem;
}

.resource-filter-summary__tag-candidates::-webkit-scrollbar-track {
  background: transparent;
}

.resource-filter-summary__tag-candidates::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--text-secondary) 45%, transparent);
  background-clip: padding-box;
}

.resource-filter-summary__tag-option {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(4.5rem, max-content);
  align-items: stretch;
  min-width: 0;
  min-height: max(2.75rem, 44px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
}

.resource-filter-summary__tag-include,
.resource-filter-summary__tag-exclude {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: max(2.75rem, 44px);
  gap: var(--spacing-xs);
  padding: var(--spacing-xs);
  border: 0;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
}

.resource-filter-summary__tag-include {
  display: grid;
  grid-template-columns: 1rem minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  align-content: center;
  justify-items: start;
  column-gap: var(--spacing-xs);
  row-gap: 0.125rem;
  min-width: 0;
  border-start-start-radius: var(--radius-md);
  border-end-start-radius: var(--radius-md);
  text-align: start;
}

.resource-filter-summary__tag-include > :first-child {
  grid-column: 1;
  grid-row: 1 / span 2;
}

.resource-filter-summary__tag-include:hover,
.resource-filter-summary__tag-include--active {
  background: var(--color-primary-soft);
}

.resource-filter-summary__tag-include--active .resource-filter-summary__tag-name,
.resource-filter-summary__tag-exclude--active {
  font-weight: var(--font-weight-semibold);
}

.resource-filter-summary__tag-include--active > :first-child {
  color: var(--color-primary);
}

.resource-filter-summary__tag-include-label {
  grid-column: 2;
  grid-row: 2;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.25;
}

.resource-filter-summary__tag-name {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  color: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.25;
}

.resource-filter-summary__tag-count {
  grid-column: 3;
  grid-row: 1 / span 2;
  justify-self: start;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.resource-filter-summary__tag-exclude {
  min-width: 4.5rem;
  border-inline-start: 1px solid var(--border-color);
  border-start-end-radius: var(--radius-md);
  border-end-end-radius: var(--radius-md);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.resource-filter-summary__tag-exclude > :first-child {
  flex: 0 0 auto;
}

.resource-filter-summary__tag-exclude:hover,
.resource-filter-summary__tag-exclude--active {
  background: var(--status-error-soft, color-mix(in srgb, var(--danger-color) 10%, transparent));
}

.resource-filter-summary__tag-exclude--active > :first-child {
  color: var(--danger-color);
}

@container resource-tags (max-width: 13rem) {
  .resource-filter-summary__tag-option {
    grid-template-columns: minmax(0, 1fr);
  }

  .resource-filter-summary__tag-include {
    border-radius: var(--radius-md) var(--radius-md) 0 0;
  }

  .resource-filter-summary__tag-exclude {
    border-inline-start: 0;
    border-block-start: 1px solid var(--border-color);
    border-radius: 0 0 var(--radius-md) var(--radius-md);
  }
}

.resource-filter-summary__empty {
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.resource-filter-summary__condition {
  display: inline-grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  min-width: 0;
  min-height: 2rem;
  max-width: 100%;
  box-sizing: border-box;
  gap: 0.25rem;
  padding-inline-start: var(--spacing-sm);
  border: 1px solid color-mix(in srgb, var(--color-primary) 32%, var(--border-color));
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-primary-soft) 72%, transparent);
  color: var(--text-primary);
  font-size: var(--font-size-xs);
}

.resource-filter-summary__condition--exclude {
  border-color: color-mix(in srgb, var(--danger-color) 42%, var(--border-color));
  background: var(--status-error-soft, color-mix(in srgb, var(--danger-color) 10%, transparent));
}

.resource-filter-summary__condition-label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.resource-filter-summary__kind,
.resource-filter-summary__mode {
  color: var(--text-secondary);
  margin-inline-end: 0.25rem;
}

.resource-filter-summary__name {
  font-weight: var(--font-weight-medium);
}

.resource-filter-summary__mode {
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
}

.resource-filter-summary__remove {
  width: 2rem;
  padding: 0;
  border-radius: var(--radius-pill);
  color: inherit;
}

.resource-filter-summary__heading h2:focus-visible,
.resource-filter-summary__clear-tags:focus-visible,
.resource-filter-summary__tag-toggle:focus-visible,
.resource-filter-summary__remove:focus-visible,
.resource-filter-summary__tag-include:focus-visible,
.resource-filter-summary__tag-exclude:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.resource-filter-summary--tag-options .resource-filter-summary__clear-tags {
  min-width: max(2.75rem, 44px);
  min-height: max(2.75rem, 44px);
}

.resource-filter-summary--tag-options .resource-filter-summary__remove {
  width: max(2.75rem, 44px);
  min-height: max(2.75rem, 44px);
}

@media (max-width: 50rem) {
  .resource-filter-summary {
    padding-inline: var(--spacing-sm);
  }
}
</style>
