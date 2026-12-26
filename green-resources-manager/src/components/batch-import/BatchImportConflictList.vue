<template>
  <!-- 顶层扫描告警（权限/读取/符号链接等，来自真实扫描） -->
  <div v-if="props.warnings && props.warnings.length > 0" class="batch-import__warnings">
    <div v-for="(w, idx) in props.warnings" :key="'warn-' + idx" class="batch-import__warning-item">
      <span class="batch-import__warning-icon"></span>
      <span class="batch-import__warning-text">{{ w.message }}</span>
      <span v-if="safeWarningPath(w.path)" class="batch-import__warning-path">{{ safeWarningPath(w.path) }}</span>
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
        :disabled="selectableCount === 0"
        @change="emit('toggle-all')"
        class="batch-import__checkbox"
      />
      <span class="batch-import__select-all-text">{{ t('common.selectAll') }}</span>
    </label>
    <span v-if="isIndeterminate" class="batch-import__partial">({{ selectedCount }}/{{ selectableCount }})</span>
  </div>

  <!-- 候选列表 -->
  <div ref="candidateList" class="batch-import__file-list">
    <div v-for="group in visibleGroups" :key="group.folder" class="batch-import__group">
      <div v-if="groupByFolder" class="batch-import__group-header">
        <span class="batch-import__group-name"><span class="batch-import__path-icon batch-import__path-icon--open"></span> {{ safeRelativeDisplay(group.folder) || t('common.batchImport.allFiles') }}</span>
        <span class="batch-import__group-count">{{ group.total }}</span>
      </div>
      <label
        v-for="candidate in group.items"
        :key="candidate.absolutePath"
        class="batch-import__file-item"
        :class="{ 'batch-import__file-item--selected': isSelected(candidate) }"
      >
        <input type="checkbox" :checked="isSelected(candidate)" :disabled="canSelect && !canSelect(candidate)" @change="emit('toggle', candidate)" class="batch-import__checkbox" />
        <span class="batch-import__candidate-preview" aria-hidden="true">
          <MediaCardCover
            v-if="candidate.contentRating !== 'unknown'"
            :resource-path="previewPath(candidate)"
            :resource-type="previewType(candidate)"
            :preview-revision="previewRevision"
            :auto-preview-enabled="shouldPreview(candidate)"
            :default-cover="true"
            :cover-icon="candidate.kind === 'folder' ? 'folder' : 'file'"
          >
            <template #default>
              <span class="batch-import__candidate-format">
                <AppIcon :name="candidate.kind === 'folder' ? 'folder' : 'file'" decorative size="20" />
                <span>{{ formatBadge(candidate) }}</span>
              </span>
            </template>
          </MediaCardCover>
          <span v-else class="batch-import__candidate-format">
            <AppIcon :name="candidate.kind === 'folder' ? 'folder' : 'file'" decorative size="20" />
            <span>{{ formatBadge(candidate) }}</span>
          </span>
        </span>
        <span class="batch-import__candidate-copy">
          <span class="batch-import__candidate-heading">
            <span class="batch-import__filename" :title="safeCandidateName(candidate)">{{ safeCandidateName(candidate) }}</span>
            <span class="batch-import__resource-type">{{ candidateTypeLabel(candidate) }}</span>
          </span>
          <span class="batch-import__candidate-details">
            <span
              v-if="safeRelativeDisplay(candidate.relativePath, candidate.name)"
              class="batch-import__file-relpath"
              :title="safeRelativeDisplay(candidate.relativePath, candidate.name)"
            >{{ safeRelativeDisplay(candidate.relativePath, candidate.name) }}</span>
            <span v-if="candidate.contentRating === 'unknown'" class="batch-import__noise-label">{{ t('common.batchImport.pendingSourceReview') }}</span>
            <span v-else-if="candidate.isNoiseCandidate" class="batch-import__noise-label">{{ t('common.batchImport.noiseCandidate') }}</span>
            <span
              v-else-if="conflictStatuses?.get(candidate.absolutePath) === 'importable' && !candidate.warning"
              class="batch-import__ready-label"
            >{{ t('common.batchImport.labelImportable') }}</span>
            <BatchImportConflictBadge
              :candidate="candidate"
              :descriptor="descriptor"
              :conflict-code="conflictStatuses?.get(candidate.absolutePath)"
            />
          </span>
        </span>
      </label>
    </div>
  </div>

  <nav v-if="pageCount > 1" class="batch-import__pagination" :aria-label="t('common.batchImport.candidatePagination')">
    <button type="button" :aria-disabled="page === 0" @click="goToPage(page - 1)">
      {{ t('common.batchImport.previousCandidatePage') }}
    </button>
    <span aria-live="polite" aria-atomic="true">
      {{ t('common.batchImport.candidatePageRange', { start: pageStart + 1, end: pageEnd, total: filteredCandidates.length }) }}
    </span>
    <button type="button" :aria-disabled="page === pageCount - 1" @click="goToPage(page + 1)">
      {{ t('common.batchImport.nextCandidatePage') }}
    </button>
  </nav>

  <div v-if="filteredCandidates.length === 0" class="batch-import__empty">
    {{ t('common.batchImport.noCandidates') }}
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchImportConflictBadge from './BatchImportConflictBadge.vue'
import MediaCardCover from '../media-card/MediaCardCover.vue'
import AppIcon from '../common/AppIcon.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { canonicalSmartImportIdentity, type ImportConflictCode } from '../../services/BatchImportService'
import type { ResourceClassDescriptor } from '../../services/BatchImportService'
import type { ImportCandidate, ImportWarning } from '../../types/batch-import'
import { batchImportCandidateTypeLabel, batchImportResourceTypeLabel } from '../../utils/batchImportDisplay'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

const PREVIEWABLE_VISUAL_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.heic', '.tif', '.tiff',
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm',
])
const CANDIDATES_PER_PAGE = 24

const props = defineProps<{
  descriptor?: ResourceClassDescriptor
  plannedResourceType?: (candidate: ImportCandidate) => string | undefined
  candidates: ImportCandidate[]
  selectedSet: Set<string>
  conflictStatuses?: ReadonlyMap<string, ImportConflictCode>
  searchText: string
  groupByFolder: boolean
  warnings?: ImportWarning[]
  previewEnabled?: boolean
  previewRevision?: string | number
  canSelect?: (candidate: ImportCandidate) => boolean
}>()

const emit = defineEmits<{
  toggle: [candidate: ImportCandidate]
  'toggle-all': []
  'update:searchText': [value: string]
  'update:groupByFolder': [value: boolean]
}>()

const { t } = useI18n()
const disguiseModeEnabled = ref(isDisguiseModeEnabled())
const candidateList = ref<HTMLElement | null>(null)
const page = ref(0)

function syncDisguiseMode(): void {
  disguiseModeEnabled.value = isDisguiseModeEnabled()
}

onMounted(() => window.addEventListener('disguise-mode-changed', syncDisguiseMode))
onBeforeUnmount(() => window.removeEventListener('disguise-mode-changed', syncDisguiseMode))

const selectedCount = computed(() => props.selectedSet.size)

const selectableCount = computed(() => props.canSelect ? props.candidates.filter(props.canSelect).length : props.candidates.length)
const isAllSelected = computed(() => selectableCount.value > 0 && props.selectedSet.size === selectableCount.value)

const isIndeterminate = computed(() => props.selectedSet.size > 0 && props.selectedSet.size < selectableCount.value)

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
    folder,
    items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  }))
})

const pageCount = computed(() => Math.max(1, Math.ceil(filteredCandidates.value.length / CANDIDATES_PER_PAGE)))
const pageStart = computed(() => page.value * CANDIDATES_PER_PAGE)
const pageEnd = computed(() => Math.min(pageStart.value + CANDIDATES_PER_PAGE, filteredCandidates.value.length))

const visibleGroups = computed(() => {
  const groups = props.groupByFolder
    ? groupedCandidates.value
    : [{ folder: 'all-candidates', items: filteredCandidates.value }]
  let offset = 0
  const visible: { folder: string; items: ImportCandidate[]; total: number }[] = []
  for (const { folder, items } of groups) {
    const start = Math.max(0, pageStart.value - offset)
    const end = Math.min(items.length, pageEnd.value - offset)
    if (start < end) visible.push({ folder, items: items.slice(start, end), total: items.length })
    offset += items.length
    if (offset >= pageEnd.value) break
  }
  return visible
})

function goToPage(index: number) {
  page.value = Math.min(Math.max(0, index), pageCount.value - 1)
}

const paginationContext = [() => props.searchText, () => props.groupByFolder, () => props.previewRevision] as const
watch(paginationContext, () => goToPage(0))
watch(pageCount, () => goToPage(page.value))
watch([page, ...paginationContext], () => {
  if (candidateList.value) candidateList.value.scrollTop = 0
}, { flush: 'post' })

function isSelected(candidate: ImportCandidate): boolean {
  return props.selectedSet.has(candidate.absolutePath)
}

function candidateTypeLabel(candidate: ImportCandidate): string {
  const targetType = props.plannedResourceType?.(candidate) || props.descriptor?.resourceTypeValue
  if (targetType) return batchImportResourceTypeLabel(targetType, t)
  const classified = candidate.classifiedResourceType
  if (classified) return batchImportResourceTypeLabel(classified, t)
  return batchImportCandidateTypeLabel(candidate, t)
}

function safeCandidateName(candidate: ImportCandidate): string {
  const raw = typeof candidate.name === 'string' ? candidate.name : ''
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  const leaf = cleaned.split(/[\\/]+/).filter(Boolean).pop() || ''
  return leaf.slice(0, 180) || t('common.batchImport.fileType')
}

function safeRelativeDisplay(value: unknown, name?: string): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw === name || raw === '.' || /[\u0000-\u001f\u007f]/.test(raw)) return ''
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(raw)) return ''
  const segments = raw.split(/[\\/]+/).filter((segment) => segment && segment !== '.')
  if (segments.length === 0 || segments.includes('..')) return ''
  return segments.join(' / ').slice(0, 240)
}

function safeWarningPath(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return ''
  const segments = raw.split(/[\\/]+/).filter((segment) => segment && segment !== '.')
  if (segments.length === 0 || segments.includes('..')) return ''
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(raw)) return segments[segments.length - 1] || ''
  return segments.join(' / ').slice(0, 180)
}

function formatBadge(candidate: ImportCandidate): string {
  const extension = typeof candidate.extension === 'string'
    ? candidate.extension.replace(/[^a-z0-9.+_-]/gi, '').replace(/^\./, '').slice(0, 10)
    : ''
  if (candidate.kind === 'folder') return 'FOLDER'
  return extension ? extension.toUpperCase() : 'FILE'
}

function previewType(candidate: ImportCandidate): string {
  const raw = props.descriptor?.resourceTypeValue || candidate.classifiedResourceType || candidate.suggestedResourceType || ''
  const identity = canonicalSmartImportIdentity(raw)
  if (!identity) return ''
  const descriptor = Object.values(PRODUCTION_RESOURCE_CLASS_MAP).find((entry) =>
    canonicalSmartImportIdentity(entry.resourceTypeValue) === identity,
  )
  return descriptor?.resourceTypeValue || ''
}

function hasSafeLocalCandidatePath(candidate: ImportCandidate): boolean {
  const path = typeof candidate.absolutePath === 'string' ? candidate.absolutePath : ''
  if (!path || /[\u0000-\u001f\u007f]/.test(path) || /^(?:\\\\|\/\/)/.test(path)) return false
  const localAbsolute = /^[a-z]:[\\/](?![\\/])/i.test(path) || (path.startsWith('/') && !path.startsWith('//'))
  const relative = typeof candidate.relativePath === 'string' ? candidate.relativePath : ''
  const safeRelative = relative.length > 0
    && !/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(relative)
    && !relative.split(/[\\/]+/).includes('..')
  return localAbsolute && safeRelative
}

function shouldPreview(candidate: ImportCandidate): boolean {
  const conflict = props.conflictStatuses?.get(candidate.absolutePath)
  const extension = typeof candidate.extension === 'string' ? candidate.extension.trim().toLowerCase() : ''
  return Boolean(
    props.previewEnabled
    && candidate.contentRating !== 'unknown'
    && !disguiseModeEnabled.value
    && candidate.kind === 'file'
    && PREVIEWABLE_VISUAL_EXTENSIONS.has(extension)
    && !candidate.warning
    && !candidate.duplicateInDB
    && (!conflict || conflict === 'importable')
    && previewType(candidate)
    && hasSafeLocalCandidatePath(candidate),
  )
}

function previewPath(candidate: ImportCandidate): string {
  return shouldPreview(candidate) ? candidate.absolutePath : ''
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
.batch-import__pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-xs, 4px);
  margin-block-start: var(--spacing-sm, 8px);
  font-size: var(--font-size-xs, 12px);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.batch-import__pagination button {
  min-block-size: 30px;
  padding-inline: var(--spacing-sm, 8px);
  border: 1px solid var(--action-secondary-border, var(--border-color));
  border-radius: var(--radius-sm, 5px);
  background: var(--action-secondary-bg, var(--bg-secondary));
  color: var(--action-secondary-fg, var(--text-primary));
}
.batch-import__pagination button[aria-disabled='true'] { opacity: 0.55; }
@media (pointer: coarse) {
  .batch-import__pagination button { min-block-size: 44px; }
}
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
.batch-import__noise-label,
.batch-import__ready-label {
  flex: 0 0 auto;
  color: var(--text-tertiary, var(--text-secondary));
  font-size: var(--font-size-xs, 12px);
  white-space: nowrap;
}
</style>
