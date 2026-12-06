<template>
  <!-- 顶层扫描告警（权限/读取/符号链接等，来自真实扫描） -->
  <div v-if="props.warnings && props.warnings.length > 0" class="batch-import__warnings">
    <div v-for="(w, idx) in props.warnings" :key="'warn-' + idx" class="batch-import__warning-item">
      <span class="batch-import__warning-icon"></span>
      <span class="batch-import__warning-text">{{ w.message }}</span>
      <span v-if="w.path" class="batch-import__warning-path">{{ w.path }}</span>
    </div>
  </div>

  <!-- 搜索栏 -->
  <div class="batch-import__search-bar">
    <input
      :value="searchText"
      type="text"
      class="batch-import__search-input"
      :placeholder="t('common.batchImport.searchPlaceholder')"
      @input="onSearchInput"
    />
  </div>

  <!-- 按文件夹分组开关 -->
  <div class="batch-import__group-toggle">
    <label class="batch-import__group-label">
      <input type="checkbox" :checked="groupByFolder" @change="onGroupByFolderChange" />
      <span>{{ t('common.batchImport.groupByFolder') }}</span>
    </label>
  </div>

  <!-- 全选 -->
  <div class="batch-import__select-all-row">
    <label class="batch-import__select-all">
      <input
        type="checkbox"
        :checked="isAllSelected"
        :indeterminate="isIndeterminate"
        @change="emit('toggle-all')"
        class="batch-import__checkbox"
      />
      <span class="batch-import__select-all-text">{{ t('common.selectAll') }}</span>
    </label>
    <span v-if="isIndeterminate" class="batch-import__partial">({{ selectedCount }}/{{ candidates.length }})</span>
  </div>

  <!-- 候选列表 -->
  <div class="batch-import__file-list">
    <template v-if="groupByFolder">
      <div v-for="group in groupedCandidates" :key="group.folder" class="batch-import__group">
        <div class="batch-import__group-header">
          <span class="batch-import__group-name"><span class="batch-import__path-icon batch-import__path-icon--open"></span> {{ group.folder }}</span>
          <span class="batch-import__group-count">{{ group.items.length }}</span>
        </div>
        <label
          v-for="candidate in group.items"
          :key="candidate.absolutePath"
          class="batch-import__file-item"
          :class="{ 'batch-import__file-item--selected': isSelected(candidate) }"
        >
          <input type="checkbox" :checked="isSelected(candidate)" @change="emit('toggle', candidate)" class="batch-import__checkbox" />
          <span class="batch-import__file-icon" :class="candidate.kind === 'folder' ? 'batch-import__file-icon--folder' : 'batch-import__file-icon--file'"></span>
          <span class="batch-import__filename">{{ candidate.name }}</span>
          <span class="batch-import__file-relpath">{{ candidate.relativePath !== candidate.name ? candidate.relativePath : '' }}</span>
          <span class="batch-import__resource-type">{{ candidateTypeLabel(candidate) }}</span>
          <span v-if="candidate.isNoiseCandidate" class="batch-import__noise-label">{{ t('common.batchImport.noiseCandidate') }}</span>
          <BatchImportConflictBadge :candidate="candidate" :descriptor="descriptor" />
        </label>
      </div>
    </template>

    <template v-else>
      <label
        v-for="candidate in filteredCandidates"
        :key="candidate.absolutePath"
        class="batch-import__file-item"
        :class="{ 'batch-import__file-item--selected': isSelected(candidate) }"
      >
        <input type="checkbox" :checked="isSelected(candidate)" @change="emit('toggle', candidate)" class="batch-import__checkbox" />
        <span class="batch-import__file-icon" :class="candidate.kind === 'folder' ? 'batch-import__file-icon--folder' : 'batch-import__file-icon--file'"></span>
        <span class="batch-import__filename">{{ candidate.name }}</span>
        <span class="batch-import__file-relpath">{{ candidate.relativePath !== candidate.name ? candidate.relativePath : '' }}</span>
          <span class="batch-import__resource-type">{{ candidateTypeLabel(candidate) }}</span>
          <span v-if="candidate.isNoiseCandidate" class="batch-import__noise-label">{{ t('common.batchImport.noiseCandidate') }}</span>
        <BatchImportConflictBadge :candidate="candidate" :descriptor="descriptor" />
      </label>
    </template>
  </div>

  <!-- 无候选空态 -->
  <div v-if="candidates.length === 0" class="batch-import__empty">
    {{ t('common.batchImport.noCandidates') }}
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchImportConflictBadge from './BatchImportConflictBadge.vue'
import type { ResourceClassDescriptor } from '../../services/BatchImportService'
import type { ImportCandidate, ImportWarning } from '../../types/batch-import'
import { batchImportCandidateTypeLabel, batchImportResourceTypeLabel } from '../../utils/batchImportDisplay'

const props = defineProps<{
  descriptor?: ResourceClassDescriptor
  candidates: ImportCandidate[]
  selectedSet: Set<string>
  searchText: string
  groupByFolder: boolean
  warnings?: ImportWarning[]
}>()

const emit = defineEmits<{
  toggle: [candidate: ImportCandidate]
  'toggle-all': []
  'update:searchText': [value: string]
  'update:groupByFolder': [value: boolean]
}>()

const { t } = useI18n()

const selectedCount = computed(() => props.selectedSet.size)

const isAllSelected = computed(() => props.candidates.length > 0 && props.selectedSet.size === props.candidates.length)

const isIndeterminate = computed(() => props.selectedSet.size > 0 && props.selectedSet.size < props.candidates.length)

const filteredCandidates = computed(() => {
  if (!props.searchText.trim()) return props.candidates
  const query = props.searchText.trim().toLowerCase()
  return props.candidates.filter(
    (c) =>
      c.name.toLowerCase().includes(query) ||
      c.relativePath.toLowerCase().includes(query) ||
      c.extension.toLowerCase().includes(query),
  )
})

const groupedCandidates = computed(() => {
  const filtered = filteredCandidates.value
  const groups = new Map<string, ImportCandidate[]>()
  for (const candidate of filtered) {
    const dir = getCandidateDir(candidate)
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir)!.push(candidate)
  }
  const sorted = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  return sorted.map(([folder, items]) => ({
    folder: folder || t('common.batchImport.allFiles'),
    items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  }))
})

function isSelected(candidate: ImportCandidate): boolean {
  return props.selectedSet.has(candidate.absolutePath)
}

function candidateTypeLabel(candidate: ImportCandidate): string {
  const classified = candidate.classifiedResourceType
  if (classified) return batchImportResourceTypeLabel(classified, t)
  return batchImportCandidateTypeLabel(candidate, t)
}

function getCandidateDir(candidate: ImportCandidate): string {
  const relDir = candidate.relativePath
  if (!relDir || relDir === '.' || relDir === candidate.name) return ''
  const lastSep = Math.max(relDir.lastIndexOf('/'), relDir.lastIndexOf('\\'))
  if (lastSep > 0) return relDir.substring(0, lastSep)
  return ''
}

function onSearchInput(e: Event) {
  emit('update:searchText', (e.target as HTMLInputElement).value)
}

function onGroupByFolderChange(e: Event) {
  emit('update:groupByFolder', (e.target as HTMLInputElement).checked)
}
</script>

<style scoped lang="scss">
// 仅筛选/列表相关样式；结构样式复用既有共享 batch-import 全局类。
.batch-import__search-bar { margin: 0; }
.batch-import__group-toggle, .batch-import__select-all-row { font-size: var(--font-size-sm); }
.batch-import__resource-type {
  flex: 0 0 auto;
  max-width: 108px;
  padding: 2px 7px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--border-color));
  border-radius: var(--radius-sm, 5px);
  color: var(--text-primary);
  background: color-mix(in srgb, var(--color-primary) 7%, var(--bg-tertiary));
  font-size: var(--font-size-xs, 12px);
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.batch-import__noise-label {
  flex: 0 0 auto;
  color: var(--text-tertiary, var(--text-secondary));
  font-size: var(--font-size-xs, 12px);
  white-space: nowrap;
}
</style>
