<template>
  <ResourceContextPanel
    class="resource-library-aggregate-detail"
    :title="labels.title"
    :aria-label="labels.title"
  >
    <div
      v-if="item === null"
      class="resource-library-aggregate-detail__empty"
      data-testid="aggregate-detail-empty"
      role="status"
    >
      <h3 class="resource-library-aggregate-detail__empty-title">{{ labels.emptyTitle }}</h3>
      <p class="resource-library-aggregate-detail__empty-description">{{ labels.emptyDescription }}</p>
    </div>

    <article v-else class="resource-library-aggregate-detail__body" data-testid="aggregate-detail-item">
      <div v-if="imageSource" class="resource-library-aggregate-detail__cover">
        <img :key="imageKey" :src="imageSource" :style="{ objectPosition: coverObjectPosition(coverOverride) }"
          alt="" @error="handleCoverError" />
        <slot name="cover-action" />
      </div>
      <header class="resource-library-aggregate-detail__summary">
        <div class="resource-library-aggregate-detail__title-row">
          <h3 class="resource-library-aggregate-detail__name" data-testid="resource-name">
            {{ displayName }}
          </h3>
          <slot name="favorite-action" />
        </div>

        <dl v-if="typeLabel.length > 0 || pageLabel.length > 0" class="resource-library-aggregate-detail__metadata">
          <div v-if="typeLabel.length > 0" class="resource-library-aggregate-detail__metadata-row" data-testid="resource-type-label">
            <dt>{{ labels.type }}</dt>
            <dd>{{ typeLabel }}</dd>
          </div>
          <div v-if="pageLabel.length > 0" class="resource-library-aggregate-detail__metadata-row" data-testid="resource-page-label">
            <dt>{{ labels.page }}</dt>
            <dd>{{ pageLabel }}</dd>
          </div>
        </dl>
      </header>

      <slot name="actions" />

      <section
        class="resource-library-aggregate-detail__section"
        :aria-label="labels.description"
      >
        <h4 class="resource-library-aggregate-detail__section-title">
          {{ labels.description }}
        </h4>
        <p class="resource-library-aggregate-detail__description" data-testid="resource-description">
          {{ descriptionText }}
        </p>
      </section>

      <section
        class="resource-library-aggregate-detail__section"
        :aria-label="labels.tags"
      >
        <h4 class="resource-library-aggregate-detail__section-title">
          <AppIcon name="tag" :size="16" decorative />
          <span>{{ labels.tags }}</span>
        </h4>

        <p v-if="tags.length === 0" class="resource-library-aggregate-detail__empty-field" data-testid="resource-no-tags">
          {{ labels.noTags }}
        </p>
        <ul v-else class="resource-library-aggregate-detail__tags" :aria-label="labels.tags">
          <li v-for="tag in tags" :key="tag.tagCanonical">
            <button
              type="button"
              class="resource-library-aggregate-detail__tag"
              data-testid="resource-tag"
              :aria-label="tagButtonLabel(tag.tagDisplay)"
              @click.stop="emitTagClick(tag.tagDisplay)"
              @keydown="handleTagKeydown($event, tag.tagDisplay)"
              @keyup="handleTagKeyup($event, tag.tagDisplay)"
            >
              {{ tag.tagDisplay }}
            </button>
          </li>
        </ul>
      </section>
    </article>
  </ResourceContextPanel>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import ResourceContextPanel from '../library-shell/ResourceContextPanel.vue'
import {
  aggregateItemName,
  type ResourceLibraryAggregateItem,
} from '../../composables/useResourceLibraryAggregate'
import { coverObjectPosition, resourceCoverTarget, useCoverOverride } from '../../composables/useCoverOverride'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'
import { resolveCover } from '../../utils/themeRuntime'
import { applyCoverFallback } from '../../utils/coverFallback'
import { processTagsList } from '../../utils/tagCanonical'

interface ResourceLibraryAggregateDetailLabels {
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

const props = withDefaults(defineProps<{
  item: ResourceLibraryAggregateItem | null
  coverTarget?: ReturnType<typeof resourceCoverTarget>
  typeLabel?: string | null
  pageLabel?: string | null
  labels: ResourceLibraryAggregateDetailLabels
}>(), {
  typeLabel: '',
  pageLabel: '',
})

const emit = defineEmits<{
  (event: 'tag-click', tagDisplay: string): void
}>()

const typeLabel = computed(() => cleanLabel(props.typeLabel))
const pageLabel = computed(() => {
  const label = cleanLabel(props.pageLabel)
  return label.length > 0 && label !== typeLabel.value ? label : ''
})

const displayName = computed(() => {
  if (props.item === null) return ''
  const name = aggregateItemName(props.item)
  return name.trim().length > 0 ? name : props.labels.untitled
})

const coverPath = computed(() => {
  const item = props.item
  if (!item) return ''
  const resource = item.resource as unknown as Record<string, { value?: unknown } | undefined>
  for (const key of ['coverPath', 'image', 'cover', 'thumbnail', 'favicon']) {
    const value = resource[key]?.value
    if (typeof value === 'string' && value.trim()) return value
  }
  return item.resourceType === 'singleImage' && !item.resource.storageBinding.value
    ? item.resource.resourcePath.value : ''
})
const resolvedCover = useResolvedCoverSource(coverPath, { ownerKey: () => props.item })
const coverOverride = useCoverOverride(() => props.coverTarget ?? null)
const themeCover = computed(() => props.item ? resolveCover(props.item.resourceType) : '')
const imageSource = computed(() => coverOverride.value?.coverUrl || resolvedCover.url.value || themeCover.value)
const imageKey = computed(() => JSON.stringify([props.item?.resourceId, props.item?.resourceType,
  resolvedCover.revision.value, imageSource.value]))
function handleCoverError(event: Event): void {
  if (event.target instanceof HTMLImageElement) {
    applyCoverFallback(event.target, { themeCoverPath: themeCover.value })
  }
}

const descriptionText = computed(() => {
  const value = props.item?.resource.description.value
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : props.labels.noDescription
})

const tags = computed(() => {
  const entries = processTagsList(props.item?.resource.tags.value).entries
  const seen = new Set<string>()
  return entries.filter((entry) => {
    if (seen.has(entry.tagCanonical)) return false
    seen.add(entry.tagCanonical)
    return true
  })
})

function cleanLabel(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function tagButtonLabel(tagDisplay: string): string {
  const action = props.labels.tagAction.trim()
  return action.length > 0 ? `${action} ${tagDisplay}` : tagDisplay
}

function emitTagClick(tagDisplay: string): void {
  emit('tag-click', tagDisplay)
}

function handleTagKeydown(event: KeyboardEvent, tagDisplay: string): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Enter') emitTagClick(tagDisplay)
}

function handleTagKeyup(event: KeyboardEvent, tagDisplay: string): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.stopPropagation()
  if (event.key === ' ') {
    event.preventDefault()
    emitTagClick(tagDisplay)
  }
}
</script>

<style scoped>
.resource-library-aggregate-detail__cover {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--bg-card);
}

.resource-library-aggregate-detail__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.resource-library-aggregate-detail__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.resource-library-aggregate-detail {
  min-width: 0;
  text-align: start;
}

.resource-library-aggregate-detail__empty {
  display: grid;
  justify-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  padding-block: var(--spacing-lg);
  text-align: center;
}

.resource-library-aggregate-detail__empty-title,
.resource-library-aggregate-detail__empty-description,
.resource-library-aggregate-detail__name,
.resource-library-aggregate-detail__section-title,
.resource-library-aggregate-detail__description,
.resource-library-aggregate-detail__empty-field {
  margin: 0;
}

.resource-library-aggregate-detail__empty-title {
  color: var(--text-primary);
  font-size: var(--font-size-md);
  line-height: var(--line-height-tight);
  overflow-wrap: anywhere;
}

.resource-library-aggregate-detail__empty-description,
.resource-library-aggregate-detail__empty-field {
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.resource-library-aggregate-detail__body {
  display: grid;
  gap: var(--spacing-lg);
  min-width: 0;
}

.resource-library-aggregate-detail__summary {
  display: grid;
  gap: var(--spacing-sm);
  min-width: 0;
}

.resource-library-aggregate-detail__name {
  color: var(--text-primary);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold, 600);
  line-height: var(--line-height-tight);
  overflow-wrap: anywhere;
}

.resource-library-aggregate-detail__metadata {
  display: grid;
  gap: var(--spacing-xs);
  min-width: 0;
  margin: 0;
  padding-block-start: var(--spacing-sm);
  border-block-start: 1px solid var(--border-color);
}

.resource-library-aggregate-detail__metadata-row {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: baseline;
  gap: var(--spacing-sm);
  min-width: 0;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}

.resource-library-aggregate-detail__metadata-row dt {
  color: var(--text-secondary);
}

.resource-library-aggregate-detail__metadata-row dd {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.resource-library-aggregate-detail__section {
  display: grid;
  gap: var(--spacing-sm);
  min-width: 0;
  padding-block-start: var(--spacing-md);
  border-block-start: 1px solid var(--border-color);
}

.resource-library-aggregate-detail__section-title {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium, 500);
  line-height: var(--line-height-base);
}

.resource-library-aggregate-detail__section-title :deep(.app-icon) {
  flex: 0 0 auto;
}

.resource-library-aggregate-detail__description {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-relaxed, 1.6);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.resource-library-aggregate-detail__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.resource-library-aggregate-detail__tags li {
  min-width: 0;
  max-width: 100%;
}

.resource-library-aggregate-detail__tag {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  min-width: 0;
  min-height: max(2.75rem, 44px);
  max-width: 100%;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  background: var(--bg-secondary);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.resource-library-aggregate-detail__tag:hover {
  background: var(--bg-input-hover);
}

.resource-library-aggregate-detail__tag:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
