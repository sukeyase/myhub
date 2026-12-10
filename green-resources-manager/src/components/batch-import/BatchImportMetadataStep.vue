<template>
  <div class="batch-import-metadata">
    <!-- 步骤上下文 -->
    <div v-if="!compact" class="batch-import__step-context">
      <span class="batch-import__step-context-label">{{ t('common.batchImport.stepMetadata') }}</span>
      <span v-if="targetName" class="batch-import-metadata__target">{{ targetName }}</span>
    </div>

    <p v-if="!compact" class="batch-import-metadata__hint" role="note">{{ t('common.batchImport.metadataHint') }}</p>

    <!-- 选中候选只读清单 -->
    <div v-if="!compact" class="batch-import-metadata__section">
      <p class="batch-import-metadata__section-title">
        {{ t('common.batchImport.metadataName') }}
        <span class="batch-import-metadata__count">{{ t('common.batchImport.selectedCount', { count: candidates.length }) }}</span>
      </p>
      <ul class="batch-import-metadata__list">
        <li v-for="candidate in candidates" :key="candidate.absolutePath" class="batch-import-metadata__item">
          <span class="batch-import__file-icon" :class="candidate.kind === 'folder' ? 'batch-import__file-icon--folder' : 'batch-import__file-icon--file'" aria-hidden="true"></span>
          <span class="batch-import-metadata__name">{{ safeDisplayName(candidate) }}</span>
          <span class="batch-import-metadata__type">{{ typeLabel(candidate) }}</span>
          <span class="batch-import-metadata__path">{{ safeDisplayPath(candidate) }}</span>
          <BatchImportConflictBadge :candidate="candidate" :descriptor="descriptor" />
        </li>
      </ul>
    </div>

    <!-- 公共标签编辑 -->
    <div class="batch-import-metadata__section">
      <p class="batch-import-metadata__section-title">{{ t('common.batchImport.commonTags') }}</p>
      <div class="batch-import__tags-input-wrap">
        <span v-for="tag in tags" :key="tag" class="batch-import__tag-chip">
          {{ tag }}
          <button class="batch-import__tag-remove" @click="removeTag(tag)" :title="t('common.batchImport.removeTag')"><span class="batch-import__x-icon"></span></button>
        </span>
        <input
          ref="tagInputRef"
          v-model="tagInputValue"
          type="text"
          class="batch-import__tag-input"
          :placeholder="t('common.batchImport.commonTagsPlaceholder')"
          :aria-label="t('common.batchImport.commonTags')"
          @keydown.enter.prevent="addTag"
          @keydown.backspace="handleTagBackspace"
        />
      </div>
      <template v-if="compact">
        <div v-for="dimension in suggestionDimensions" :key="dimension" class="batch-import-metadata__suggestions">
          <template v-if="unusedSuggestions(dimension).length">
            <span>{{ t(`categories.discovery.${suggestionLabels[dimension]}`) }}</span>
            <button v-for="name in unusedSuggestions(dimension)" :key="name"
              type="button" @click="addSuggestedTag(suggestionTag(dimension, name))">{{ name }}</button>
          </template>
        </div>
      </template>
    </div>

    <CompatibleCustomCategorySelector
      :model-value="categoryIds"
      :resource-types="resourceTypes"
      @update:model-value="emit('update:categoryIds', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchImportConflictBadge from './BatchImportConflictBadge.vue'
import CompatibleCustomCategorySelector from '../category/CompatibleCustomCategorySelector.vue'
import type { ResourceClassDescriptor } from '../../services/BatchImportService'
import type { ImportCandidate } from '../../types/batch-import'
import { batchImportCandidateTypeLabel, batchImportResourceTypeLabel } from '../../utils/batchImportDisplay'

const props = withDefaults(defineProps<{
  descriptor?: ResourceClassDescriptor
  plannedResourceType?: (candidate: ImportCandidate) => string | undefined
  candidates: ImportCandidate[]
  tags: string[]
  categoryIds?: string[]
  resourceTypes?: string[]
  targetName: string
  rootPath: string
  compact?: boolean
  suggestions?: { tag: string[]; character: string[]; creator: string[] }
}>(), {
  categoryIds: () => [],
  resourceTypes: () => [],
})

const emit = defineEmits<{
  'update:tags': [value: string[]]
  'update:categoryIds': [value: string[]]
}>()

const { t } = useI18n()
const tagInputRef = ref<HTMLInputElement | null>(null)
const tagInputValue = ref('')
const suggestionDimensions = ['creator', 'character', 'tag'] as const
type SuggestionDimension = (typeof suggestionDimensions)[number]
const suggestionLabels = { creator: 'creators', character: 'characters', tag: 'tags' }

function suggestionTag(dimension: SuggestionDimension, value: string): string {
  return dimension === 'tag' ? value : `${dimension}:${value}`
}

function unusedSuggestions(dimension: SuggestionDimension): string[] {
  return props.suggestions?.[dimension].filter(name => !props.tags.includes(suggestionTag(dimension, name))) || []
}

function addSuggestedTag(value: string) {
  if (!props.tags.includes(value)) emit('update:tags', [...props.tags, value])
}

function addTag() {
  const value = tagInputValue.value.trim()
  if (value === '') return
  if (props.tags.includes(value)) {
    tagInputValue.value = ''
    return
  }
  emit('update:tags', [...props.tags, value])
  tagInputValue.value = ''
}

function removeTag(tag: string) {
  emit('update:tags', props.tags.filter((t2) => t2 !== tag))
}

function handleTagBackspace() {
  if (tagInputValue.value === '' && props.tags.length > 0) {
    emit('update:tags', props.tags.slice(0, -1))
  }
}

function typeLabel(candidate: ImportCandidate): string {
  const classified = props.plannedResourceType?.(candidate) || candidate.classifiedResourceType
  if (classified) return batchImportResourceTypeLabel(classified, t)
  return batchImportCandidateTypeLabel(candidate, t)
}

function safeDisplayPath(candidate: ImportCandidate): string {
  const raw = typeof candidate.relativePath === 'string' ? candidate.relativePath.trim() : ''
  if (!raw || raw === candidate.name || raw === '.' || /[\u0000-\u001f\u007f]/.test(raw)) return ''
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(raw)) return ''
  const segments = raw.split(/[\\/]+/).filter((segment) => segment && segment !== '.')
  if (segments.length === 0 || segments.includes('..')) return ''
  return segments.join(' / ').slice(0, 240)
}

function safeDisplayName(candidate: ImportCandidate): string {
  const raw = typeof candidate.name === 'string' ? candidate.name : ''
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  const leaf = cleaned.split(/[\\/]+/).filter(Boolean).pop() || ''
  return leaf.slice(0, 180)
}
</script>

<style scoped lang="scss">
.batch-import-metadata__suggestions:not(:empty) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-xs, 4px);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}

.batch-import-metadata__suggestions button {
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 2px var(--spacing-xs, 4px);
  background: var(--bg-secondary);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.batch-import-metadata {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg, 16px);
}

.batch-import-metadata__target {
  margin-left: auto;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import-metadata__hint {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.batch-import-metadata__section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
}

.batch-import-metadata__section-title {
  margin: 0;
  font-weight: 600;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.batch-import-metadata__count {
  font-weight: 500;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-metadata__list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
}

.batch-import-metadata__item {
  display: flex;
  align-items: center;
  gap: var(--spacing-md, 12px);
  padding: var(--spacing-xs, 4px) var(--spacing-md, 12px);
  min-width: 0;
  border-bottom: 1px solid var(--border-color);
  &:last-child { border-bottom: none; }
}

.batch-import-metadata__name {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}

.batch-import-metadata__type {
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  flex-shrink: 0;
  max-width: 90px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import-metadata__path {
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  flex-shrink: 0;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
