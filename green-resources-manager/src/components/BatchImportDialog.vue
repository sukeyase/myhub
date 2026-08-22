<template>
  <div
    v-if="internalVisible"
    class="batch-import-overlay"
    @mousedown="handleOverlayMouseDown"
  >
    <div class="batch-import-content" @mousedown.stop>
      <!-- Header -->
      <div class="batch-import__header">
        <div class="batch-import__icon">
          <span class="batch-import__icon-arrow"></span>
        </div>
        <h3 class="batch-import__title">{{ t('common.batchImport.title') }}</h3>
        <button class="batch-import__close-btn" @click="handleCancel" :title="t('common.close')" :disabled="loading"><span class="batch-import__x-icon"></span></button>
      </div>

      <!-- Body -->
      <div class="batch-import__body">
        <!-- Loading / Scanning state -->
        <div v-if="loading" class="batch-import__loading">
          <div class="batch-import__spinner"></div>
          <p>{{ t('common.batchImport.importing') }}</p>
        </div>

        <!-- Result Summary (shown after import complete) -->
        <div v-else-if="showSummary && summary" class="batch-import__summary">
          <div class="batch-import__summary-icon batch-import__summary-icon--ok"></div>
          <h4>{{ t('common.batchImport.importComplete') }}</h4>
          <div class="batch-import__summary-grid">
            <div class="batch-import__summary-item success">
              <span class="batch-import__summary-count">{{ summary.succeeded }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelSucceeded') }}</span>
            </div>
            <div class="batch-import__summary-item duplicate">
              <span class="batch-import__summary-count">{{ summary.duplicate }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelDuplicate') }}</span>
            </div>
            <div class="batch-import__summary-item skipped">
              <span class="batch-import__summary-count">{{ summary.skipped }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelSkipped') }}</span>
            </div>
            <div class="batch-import__summary-item failed">
              <span class="batch-import__summary-count">{{ summary.failed }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelFailed') }}</span>
            </div>
          </div>
          <p class="batch-import__summary-total">
            {{ t('common.batchImport.importResult', { succeeded: summary.succeeded, duplicate: summary.duplicate, skipped: summary.skipped, failed: summary.failed }) }}
          </p>
          <div v-if="failedItems.length > 0" class="batch-import__failed-list">
            <p class="batch-import__failed-title">{{ t('common.batchImport.failedDetails') }}</p>
            <ul>
              <li v-for="(item, idx) in failedItems" :key="'fail-' + idx">
                {{ item.absolutePath }} — {{ localizedReason(item.reason) }}
              </li>
            </ul>
          </div>
        </div>

        <!-- Empty state -->
        <div v-else-if="candidates.length === 0" class="batch-import__empty">
          {{ t('common.batchImport.noCandidates') }}
        </div>

        <!-- Candidate selection -->
        <div v-else class="batch-import__candidates">
          <!-- Info bar: root path, counts -->
          <div class="batch-import__info-bar">
            <div class="batch-import__root-path" :title="rootPath">
              <span class="batch-import__path-icon"></span> {{ rootPath }}
            </div>
            <div class="batch-import__counts">
              <span class="batch-import__count-found">{{ t('common.batchImport.foundCount', { count: candidates.length }) }}</span>
              <span class="batch-import__count-sep">|</span>
              <span class="batch-import__count-selected">{{ t('common.batchImport.selectedCount', { count: selectedCount }) }}</span>
            </div>
          </div>

          <!-- Search bar -->
          <div class="batch-import__search-bar">
            <input
              v-model="searchText"
              type="text"
              class="batch-import__search-input"
              :placeholder="t('common.batchImport.searchPlaceholder')"
            />
          </div>

          <!-- Phase 16: Recognize & Group toggle -->
          <div class="batch-import__group-toggle">
            <label class="batch-import__group-label">
              <input type="checkbox" v-model="recognizeAndGroup" @change="recognizeAndGroup ? startMgScan() : resetMgScan()" />
              <span>{{ t('mediaGroups.recognizeAndGroup') }}</span>
            </label>
          </div>

          <!-- Group toggle -->
          <div class="batch-import__group-toggle">
            <label class="batch-import__group-label">
              <input type="checkbox" v-model="groupByFolder" :disabled="recognizeAndGroup" />
              <span>{{ t('common.batchImport.groupByFolder') }}</span>
            </label>
          </div>

          <!-- Phase 16: CandidateGroupPanel when recognizeAndGroup is active -->
          <div v-if="recognizeAndGroup && mgCandidateGroups.length > 0" class="batch-import__mg-panel">
            <div v-if="mgScanError" class="batch-import__mg-error">{{ mgScanError }}</div>
            <CandidateGroupPanel
              :groups="mgCandidateGroups"
              :selectedMap="mgSelectedMap"
              :overriddenRoles="mgOverriddenRoles"
              @toggle-member="handleMgToggleMember"
              @change-role="handleMgChangeRole"
            />
            <div class="batch-import__mg-footer">
              <button class="batch-import__mg-btn" @click="resetMgScan" :disabled="mgScanLoading">{{ t('common.cancel') }}</button>
              <button class="batch-import__mg-btn batch-import__mg-btn-confirm" @click="handleMgConfirm" :disabled="mgScanLoading">{{ t('mediaGroups.confirmCandidates') }}</button>
            </div>
          </div>

          <!-- Select all -->
          <div v-if="!recognizeAndGroup" class="batch-import__select-all-row">
            <label class="batch-import__select-all">
              <input
                type="checkbox"
                :checked="isAllSelected"
                :indeterminate="isIndeterminate"
                @change="toggleSelectAll"
                class="batch-import__checkbox"
              />
              <span class="batch-import__select-all-text">{{ t('selectAll') }}</span>
            </label>
            <span v-if="isIndeterminate" class="batch-import__partial">({{ selectedCount }}/{{ candidates.length }})</span>
          </div>

          <!-- Candidate list -->
          <div class="batch-import__file-list">
            <!-- Grouped mode -->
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
                  <input
                    type="checkbox"
                    :checked="isSelected(candidate)"
                    @change="() => toggleCandidate(candidate)"
                    class="batch-import__checkbox"
                  />
                  <span class="batch-import__file-icon" :class="candidate.kind === 'folder' ? 'batch-import__file-icon--folder' : 'batch-import__file-icon--file'"></span>
                  <span class="batch-import__filename">{{ candidate.name }}</span>
                  <span v-if="candidate.warning" class="batch-import__warning" :title="candidate.warning.message">!</span>
                </label>
              </div>
            </template>

            <!-- Flat mode -->
            <template v-else>
              <label
                v-for="candidate in filteredCandidates"
                :key="candidate.absolutePath"
                class="batch-import__file-item"
                :class="{ 'batch-import__file-item--selected': isSelected(candidate) }"
              >
                <input
                  type="checkbox"
                  :checked="isSelected(candidate)"
                  @change="() => toggleCandidate(candidate)"
                  class="batch-import__checkbox"
                />
                <span class="batch-import__file-icon" :class="candidate.kind === 'folder' ? 'batch-import__file-icon--folder' : 'batch-import__file-icon--file'"></span>
                <span class="batch-import__filename">{{ candidate.name }}</span>
                <span class="batch-import__file-relpath">{{ candidate.relativePath !== candidate.name ? candidate.relativePath : '' }}</span>
                <span v-if="candidate.warning" class="batch-import__warning" :title="candidate.warning.message">!</span>
              </label>
            </template>
          </div>

          <!-- Common tags input -->
          <div class="batch-import__tags-section">
            <label class="batch-import__tags-label">{{ t('common.batchImport.commonTags') }}</label>
            <div class="batch-import__tags-input-wrap">
              <span v-for="tag in commonTags" :key="tag" class="batch-import__tag-chip">
                {{ tag }}
                <button class="batch-import__tag-remove" @click="removeTag(tag)" :title="t('common.batchImport.removeTag')"><span class="batch-import__x-icon"></span></button>
              </span>
              <input
                ref="tagInputRef"
                v-model="tagInputValue"
                type="text"
                class="batch-import__tag-input"
                :placeholder="t('common.batchImport.commonTagsPlaceholder')"
                @keydown.enter.prevent="addTag"
                @keydown.backspace="handleTagBackspace"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="batch-import__footer">
        <fun-button
          class="batch-import__button batch-import__button--cancel"
          @click="handleCancel"
          :disabled="loading"
        >
          {{ showSummary ? t('common.close') : t('common.cancel') }}
        </fun-button>
        <fun-button
          v-if="!showSummary"
          class="batch-import__button batch-import__button--confirm"
          @click="handleConfirm"
          :disabled="selectedCount === 0 || loading"
        >
          {{ loading ? t('common.batchImport.importing') : t('common.batchImport.confirmImport', { count: selectedCount }) }}
        </fun-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import CandidateGroupPanel from './CandidateGroupPanel.vue'
import type { ImportCandidate, BatchImportSummary } from '../types/batch-import'
import type { GroupCandidateData } from '../types/MediaGroup'

// ============================================================================
// i18n (Issue 2 fix: use useI18n in script setup)
// ============================================================================

const { t } = useI18n()

// ============================================================================
// Props / Emits
// ============================================================================

interface Props {
  visible?: boolean
  candidates?: ImportCandidate[]
  rootPath?: string
  loading?: boolean
  showSummary?: boolean
  summary?: BatchImportSummary | null
  targetFolderContext?: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  /** Phase 16: pageId for media group scan */
  mgPageId?: string
}

const props = withDefaults(defineProps<Props>(), {
  visible: false,
  candidates: () => [],
  rootPath: '',
  loading: false,
  showSummary: false,
  summary: null,
  mgPageId: 'videos',
})

const emit = defineEmits<{
  close: []
  confirm: [selectedCandidates: ImportCandidate[], commonTags: string[]]
}>()

// ============================================================================
// Internal state
// ============================================================================

const internalVisible = ref(false)
const selectedSet = ref<Set<string>>(new Set())
const searchText = ref('')
const groupByFolder = ref(false)
const commonTags = ref<string[]>([])
const tagInputValue = ref('')
const tagInputRef = ref<HTMLInputElement | null>(null)

// Phase 16: 识别并分组
const recognizeAndGroup = ref(false)
const mgScanLoading = ref(false)
const mgConfirming = ref(false)
const mgScanError = ref('')
const mgScanSessionId = ref<string | null>(null)
const mgCandidateGroups = ref<GroupCandidateData[]>([])
const mgSelectedMap = ref<Record<string, boolean>>({})
const mgOverriddenRoles = ref<Record<string, string>>({})

function getApi() { return (window as any).electronAPI }

function mgKey(gid: string, cid: string) { return `${gid}::${cid}` }

function handleMgToggleMember(gid: string, cid: string, checked: boolean) {
  mgSelectedMap.value = { ...mgSelectedMap.value, [mgKey(gid, cid)]: checked }
}
function handleMgChangeRole(gid: string, cid: string, role: string) {
  mgOverriddenRoles.value = { ...mgOverriddenRoles.value, [mgKey(gid, cid)]: role }
}

async function startMgScan() {
  const api = getApi()
  if (!api) return
  mgScanLoading.value = true; mgScanError.value = ''
  try {
    const root = await api.mediaGroupSelectScanRoot()
    if (!root || !root.success) { mgScanError.value = root?.error || '未选择目录'; mgScanLoading.value = false; return }
    const scan = await api.mediaGroupStartScan({ pageId: props.mgPageId, rootToken: root.rootToken })
    if (scan && scan.ok) {
      mgScanSessionId.value = scan.data.scanSessionId
      mgCandidateGroups.value = scan.data.groups || []
      // Initialize default selections from scan
      const sel: Record<string, boolean> = {}
      for (const g of mgCandidateGroups.value) {
        for (const m of g.members) {
          const k = mgKey(g.groupCandidateId, m.candidateId)
          // High confidence + not ambiguous + not alreadyGrouped → selected
          sel[k] = !m.alreadyGrouped && !m.ambiguous && m.roleConfidence >= 0.50
        }
      }
      mgSelectedMap.value = sel
    } else {
      mgScanError.value = scan?.message || scan?.code || '扫描失败'
    }
  } catch (e: any) { mgScanError.value = e?.message || '扫描失败' }
  finally { mgScanLoading.value = false }
}

async function handleMgConfirm() {
  const api = getApi()
  if (!api || !mgScanSessionId.value || mgConfirming.value) return
  mgConfirming.value = true
  try {
  const confirmed: any[] = []
  for (const g of mgCandidateGroups.value) {
    const members = g.members
      .filter(m => mgSelectedMap.value[mgKey(g.groupCandidateId, m.candidateId)])
      .map(m => ({
        candidateId: m.candidateId,
        selected: true,
        overriddenRole: mgOverriddenRoles.value[mgKey(g.groupCandidateId, m.candidateId)] || undefined,
      }))
    if (members.length >= 2) confirmed.push({ groupCandidateId: g.groupCandidateId, members })
  }
  if (!confirmed.length) return
  try {
    const r = await api.mediaGroupConfirmCandidates({
      scanSessionId: mgScanSessionId.value, confirmed, commonTags: commonTags.value.length ? commonTags.value : undefined,
      sourceOpId: crypto.randomUUID(),
    })
    if (r && r.ok) {
      mgScanSessionId.value = null; mgCandidateGroups.value = []; mgSelectedMap.value = {}; mgOverriddenRoles.value = {}
      emit('close')
    } else { mgScanError.value = r?.message || r?.code || '确认失败' }
  } catch (e: any) { mgScanError.value = e?.message || '确认失败' }
  } finally { mgConfirming.value = false }
}

function resetMgScan() {
  mgScanSessionId.value = null; mgCandidateGroups.value = []
  mgSelectedMap.value = {}; mgOverriddenRoles.value = {}; mgScanError.value = ''
}

// ============================================================================
// Computed
// ============================================================================

const selectedCount = computed(() => selectedSet.value.size)

const isAllSelected = computed(() => {
  return props.candidates.length > 0 && selectedSet.value.size === props.candidates.length
})

const isIndeterminate = computed(() => {
  return selectedSet.value.size > 0 && selectedSet.value.size < props.candidates.length
})

const filteredCandidates = computed(() => {
  if (!searchText.value.trim()) return props.candidates
  const query = searchText.value.trim().toLowerCase()
  return props.candidates.filter(
    (c) =>
      c.name.toLowerCase().includes(query) ||
      c.relativePath.toLowerCase().includes(query) ||
      c.extension.toLowerCase().includes(query),
  )
})

const failedItems = computed(() =>
  props.summary ? props.summary.items.filter((i) => i.status === 'failed') : [],
)

const groupedCandidates = computed(() => {
  const filtered = filteredCandidates.value
  const groups = new Map<string, ImportCandidate[]>()
  for (const candidate of filtered) {
    const dir = getCandidateDir(candidate)
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir)!.push(candidate)
  }
  const sorted = Array.from(groups.entries()).sort((a, b) =>
    a[0].localeCompare(b[0], undefined, { numeric: true }),
  )
  return sorted.map(([folder, items]) => ({
    folder: folder || t('common.batchImport.allFiles'),
    items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  }))
})

// ============================================================================
// Methods
// ============================================================================

/** 将 BatchImportService 的内部 reason 码翻译为本地化文案。不直接泄露原始异常文本。 */
function localizedReason(reason: string): string {
  if (!reason) return t('common.batchImport.reasonUnknown')
  // 稳定错误码直接映射
  if (reason === 'duplicateInDB') return t('common.batchImport.reasonDuplicateInDB')
  if (reason === 'duplicateInBatch') return t('common.batchImport.reasonDuplicateInBatch')
  if (reason === 'typeMismatch') return t('common.batchImport.reasonTypeMismatch')
  // createResourceFailed:xxx / saveFailed:xxx → 显示稳定文案 + 脱敏原因
  if (reason.startsWith('createResourceFailed:')) {
    console.warn('[BatchImportDialog] createResourceFailed:', reason)
    return t('common.batchImport.reasonCreateFailed')
  }
  if (reason.startsWith('saveFailed:')) {
    console.warn('[BatchImportDialog] saveFailed:', reason)
    return t('common.batchImport.reasonSaveFailed')
  }
  // 兜底未知原因
  console.warn('[BatchImportDialog] unknown reason code:', reason)
  return t('common.batchImport.reasonUnknown')
}

function getCandidateDir(candidate: ImportCandidate): string {
  const relDir = candidate.relativePath
  if (!relDir || relDir === '.' || relDir === candidate.name) return ''
  const lastSep = Math.max(relDir.lastIndexOf('/'), relDir.lastIndexOf('\\'))
  if (lastSep > 0) return relDir.substring(0, lastSep)
  return ''
}

function isSelected(candidate: ImportCandidate): boolean {
  return selectedSet.value.has(candidate.absolutePath)
}

function toggleCandidate(candidate: ImportCandidate) {
  const key = candidate.absolutePath
  if (selectedSet.value.has(key)) {
    selectedSet.value.delete(key)
  } else {
    selectedSet.value.add(key)
  }
  selectedSet.value = new Set(selectedSet.value)
}

function toggleSelectAll() {
  if (isAllSelected.value) {
    selectedSet.value = new Set()
  } else {
    selectedSet.value = new Set(props.candidates.map((c) => c.absolutePath))
  }
}

function addTag() {
  const value = tagInputValue.value.trim()
  if (value === '') return
  if (commonTags.value.includes(value)) {
    tagInputValue.value = ''
    return
  }
  commonTags.value = [...commonTags.value, value]
  tagInputValue.value = ''
}

function removeTag(tag: string) {
  commonTags.value = commonTags.value.filter((t2) => t2 !== tag)
}

function handleTagBackspace() {
  if (tagInputValue.value === '' && commonTags.value.length > 0) {
    commonTags.value = commonTags.value.slice(0, -1)
  }
}

function getSelectedCandidates(): ImportCandidate[] {
  return props.candidates.filter((c) => selectedSet.value.has(c.absolutePath))
}

// ============================================================================
// Dialog lifecycle
// ============================================================================

function handleCancel() {
  if (props.loading) return  // v5: loading/importing 期间禁止关闭
  internalVisible.value = false
  emit('close')
  document.removeEventListener('keydown', handleKeydown)
}

function handleConfirm() {
  if (!internalVisible.value) return
  const selected = getSelectedCandidates()
  if (selected.length === 0) return
  // v11: 只提交用户填写的 commonTags；文件夹标签合并由 coordinator.confirm()
  // 基于操作级私有快照（op.targetContext）统一完成，不依赖可变的 state.targetFolderContext。
  emit('confirm', selected, [...commonTags.value])
}

function handleOverlayMouseDown(event: MouseEvent) {
  if (event.target === event.currentTarget) {
    handleCancel()
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    handleCancel()
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'a') {
    event.preventDefault()
    selectedSet.value = new Set(props.candidates.map((c) => c.absolutePath))
  }
}

// Issue 4 fix: full state reset on open
function resetDialogState() {
  selectedSet.value = new Set(props.candidates.map((c) => c.absolutePath))
  searchText.value = ''
  groupByFolder.value = false
  commonTags.value = []
  tagInputValue.value = ''
}

watch(
  () => props.visible,
  (newVal: boolean) => {
    if (newVal) {
      internalVisible.value = true
      resetDialogState()
      document.addEventListener('keydown', handleKeydown)
      nextTick(() => {
        tagInputRef.value?.focus()
      })
    } else {
      internalVisible.value = false
      document.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
})

defineExpose({
  resetState: resetDialogState,
  // Expose for test: enable grouping
  _enableGroupByFolder: () => { groupByFolder.value = true },
})
</script>

<style scoped lang="scss">
.batch-import__icon {
  font-size: var(--font-size-2xl);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--bg-tertiary);

  span { display: block; }
}

// v6: CSS 替代 Emoji
.batch-import__icon-arrow {
  width: 0; height: 0;
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
  border-top: 10px solid var(--color-primary, #2563EB);
  position: relative;
  &::before {
    content: ''; position: absolute; top: -16px; left: -12px;
    width: 24px; height: 12px;
    border: 2px solid var(--color-primary, #2563EB);
    border-top: none; border-radius: 0 0 4px 4px;
  }
}

.batch-import__summary-icon--ok {
  width: 32px; height: 32px; border-radius: 50%;
  background: var(--status-success, #22c55e);
  position: relative;
  &::after {
    content: ''; position: absolute; top: 7px; left: 11px;
    width: 8px; height: 14px;
    border: solid #fff; border-width: 0 2px 2px 0;
    transform: rotate(45deg);
  }
}

.batch-import__path-icon {
  display: inline-block; width: 14px; height: 12px;
  border: 2px solid currentColor; border-radius: 2px 2px 0 0;
  vertical-align: middle; margin-right: 3px; opacity: 0.6;
  &--open { border-radius: 2px; }
}

.batch-import__file-icon--folder {
  display: inline-block; width: 14px; height: 12px;
  border: 2px solid currentColor; border-radius: 2px; opacity: 0.6;
}
.batch-import__file-icon--file {
  display: inline-block; width: 10px; height: 13px;
  border: 2px solid currentColor; border-radius: 1px 3px 3px 1px; opacity: 0.6;
}

.batch-import__loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-3xl);
  gap: var(--spacing-md);
  color: var(--text-secondary);
}

.batch-import__spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--border-color);
  border-top-color: var(--accent-color);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.batch-import__summary {
  text-align: center;
  padding: var(--spacing-xl) 0;
}

.batch-import__summary-icon {
  font-size: 3rem;
  margin-bottom: var(--spacing-md);
}

.batch-import__summary h4 {
  margin: 0 0 var(--spacing-lg) 0;
  font-size: var(--font-size-lg);
  font-weight: 600;
  color: var(--text-primary);
}

.batch-import__summary-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-lg);
}

.batch-import__summary-item {
  background: var(--bg-tertiary);
  border-radius: var(--radius-md);
  padding: var(--spacing-md);
  text-align: center;

  &.success .batch-import__summary-count { color: #22c55e; }
  &.duplicate .batch-import__summary-count { color: #f59e0b; }
  &.skipped .batch-import__summary-count { color: var(--text-secondary); }
  &.failed .batch-import__summary-count { color: #ef4444; }
}

.batch-import__summary-count {
  display: block;
  font-size: var(--font-size-2xl);
  font-weight: 700;
}

.batch-import__summary-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.batch-import__summary-total {
  color: var(--text-secondary);
  margin: var(--spacing-md) 0 0;
}

.batch-import__failed-list {
  text-align: left;
  margin-top: var(--spacing-md);
  padding: var(--spacing-md);
  background: rgba(239, 68, 68, 0.08);
  border-radius: var(--radius-md);
  max-height: 150px;
  overflow-y: auto;

  .batch-import__failed-title {
    font-weight: 600;
    color: #ef4444;
    margin: 0 0 var(--spacing-sm) 0;
    font-size: var(--font-size-sm);
  }

  ul {
    margin: 0;
    padding-left: var(--spacing-xl);
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
  }
}

.batch-import__empty {
  text-align: center;
  color: var(--text-secondary);
  padding: var(--spacing-3xl);
}

.batch-import__candidates {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.batch-import__info-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-md);
  font-size: var(--font-size-sm);
}

.batch-import__root-path {
  color: var(--text-secondary);
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import__counts {
  display: flex;
  gap: var(--spacing-sm);
  align-items: center;
  flex-shrink: 0;
  font-weight: 500;
}

.batch-import__count-found {
  color: var(--text-primary);
}

.batch-import__count-sep {
  color: var(--border-color);
}

.batch-import__count-selected {
  color: var(--accent-color);
}

.batch-import__search-bar {
  margin: 0;
}

.batch-import__search-input {
  width: 100%;
  box-sizing: border-box;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: var(--font-size-base);
  outline: none;
  transition: border-color var(--transition-fast);

  &:focus {
    border-color: var(--accent-color);
  }

  &::placeholder {
    color: var(--text-placeholder, var(--text-secondary));
  }
}

.batch-import__group-toggle {
  font-size: var(--font-size-sm);
}

.batch-import__group-label {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm);
  cursor: pointer;
  color: var(--text-secondary);

  input {
    cursor: pointer;
  }
}

.batch-import__select-all-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.batch-import__select-all {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--transition-fast);

  &:hover {
    background: var(--bg-tertiary);
  }
}

.batch-import__select-all-text {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: 500;
}

.batch-import__partial {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.batch-import__file-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  max-height: 300px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: var(--spacing-xs);
}

.batch-import__group {
  margin-bottom: var(--spacing-sm);
}

.batch-import__group-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--spacing-xs) var(--spacing-md);
  background: var(--bg-tertiary);
  border-radius: var(--radius-sm);
  font-size: var(--font-size-sm);
  position: sticky;
  top: 0;
  z-index: 1;
}

.batch-import__group-name {
  color: var(--text-primary);
  font-weight: 500;
}

.batch-import__group-count {
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}

.batch-import__file-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-xs) var(--spacing-md);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--transition-fast);

  &:hover {
    background: var(--bg-tertiary);
  }

  &--selected {
    background: rgba(37, 99, 235, 0.06);
  }
}

.batch-import__checkbox {
  width: 16px;
  height: 16px;
  cursor: pointer;
  flex-shrink: 0;
}

.batch-import__file-icon {
  flex-shrink: 0;
  font-size: var(--font-size-base);
}

.batch-import__filename {
  flex: 1;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import__file-relpath {
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  flex-shrink: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 200px;
}

.batch-import__warning {
  flex-shrink: 0;
  font-size: var(--font-size-sm);
  cursor: help;
}

.batch-import__tags-section {
  margin-top: var(--spacing-sm);
}

.batch-import__tags-label {
  display: block;
  font-size: var(--font-size-sm);
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: var(--spacing-xs);
}

.batch-import__tags-input-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-primary);
  min-height: 36px;
  align-items: center;

  &:focus-within {
    border-color: var(--accent-color);
  }
}

.batch-import__tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  background: var(--accent-color);
  color: white;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-xs);
}

.batch-import__tag-remove {
  background: transparent;
  border: none;
  color: white;
  cursor: pointer;
  font-size: 10px;
  padding: 0;
  line-height: 1;
  opacity: 0.8;

  &:hover {
    opacity: 1;
  }
}

.batch-import__tag-input {
  flex: 1;
  min-width: 120px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  padding: 2px 0;

  &::placeholder {
    color: var(--text-placeholder, var(--text-secondary));
  }
}

.batch-import__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-md);
  padding: var(--spacing-lg) var(--spacing-2xl);
  border-top: 1px solid var(--border-color);
  flex-shrink: 0;
}

.batch-import__button {
  min-width: 80px;

  &--cancel {
    background: var(--bg-tertiary);
    color: var(--text-primary);
    border: 1px solid var(--border-color);

    &:hover:not(:disabled) {
      background: var(--bg-secondary);
      border-color: var(--accent-color);
    }
  }

  &--confirm {
    background: var(--accent-color);
    color: white;

    &:hover:not(:disabled) {
      background: var(--accent-hover);
      transform: translateY(-1px);
      box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }
}
</style>
