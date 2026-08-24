<template>
  <div
    v-if="internalVisible"
    class="batch-import-overlay"
    @mousedown="handleOverlayMouseDown"
  >
    <div class="batch-import-content" @mousedown.stop>
      <!-- Header -->
      <div class="batch-import__header">
        <div class="batch-import__step-badge" aria-hidden="true">
          <span class="batch-import__step-badge-index">{{ stepNumber }}</span>
        </div>
        <h3 class="batch-import__title">{{ t('common.batchImport.title') }}</h3>
        <button class="batch-import__close-btn" @click="handleCancel" :title="t('common.close')" :disabled="blocking">
          <span class="batch-import__x-icon"></span>
        </button>
      </div>

      <!-- Body -->
      <div class="batch-import__body">
        <!-- 扫描步骤：目标分类 + 扫描类型 + 不确定进度（不伪造百分比） -->
        <BatchImportScanStep
          v-if="showScanning"
          :target-name="targetName"
          :root-path="emptyRootPath"
          :found-count="foundCount"
          :scan-error="''"
          :retrying="false"
          @close="handleCancel"
        />

        <!-- 扫描失败：可重试状态 -->
        <BatchImportScanStep
          v-else-if="showScanError"
          :target-name="targetName"
          :root-path="emptyRootPath"
          :found-count="foundCount"
          :scan-error="scanErrorMessage"
          :retrying="retrying"
          @retry="handleRetryScan"
          @close="handleCancel"
        />

        <!-- 导入中 -->
        <div v-else-if="showImporting" class="batch-import__loading">
          <div class="batch-import__spinner"></div>
          <p>{{ t('common.batchImport.importing') }}</p>
        </div>

        <!-- 导入结果摘要（既有语义，23B-03 才重做） -->
        <div v-else-if="showSummary" class="batch-import__summary">
          <div class="batch-import__summary-icon batch-import__summary-icon--ok"></div>
          <h4>{{ t('common.batchImport.importComplete') }}</h4>
          <div class="batch-import__summary-grid">
            <div class="batch-import__summary-item success">
              <span class="batch-import__summary-count">{{ listSummary?.succeeded }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelSucceeded') }}</span>
            </div>
            <div class="batch-import__summary-item duplicate">
              <span class="batch-import__summary-count">{{ listSummary?.duplicate }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelDuplicate') }}</span>
            </div>
            <div class="batch-import__summary-item skipped">
              <span class="batch-import__summary-count">{{ listSummary?.skipped }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelSkipped') }}</span>
            </div>
            <div class="batch-import__summary-item failed">
              <span class="batch-import__summary-count">{{ listSummary?.failed }}</span>
              <span class="batch-import__summary-label">{{ t('common.batchImport.labelFailed') }}</span>
            </div>
          </div>
          <p class="batch-import__summary-total">
            {{ t('common.batchImport.importResult', { succeeded: listSummary?.succeeded ?? 0, duplicate: listSummary?.duplicate ?? 0, skipped: listSummary?.skipped ?? 0, failed: listSummary?.failed ?? 0 }) }}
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

        <!-- 候选 / 冲突 / 分组（coordinator 或 props 回退） -->
        <template v-else-if="showCandidates || showFallbackCandidates">
          <!-- Info bar: root path, counts -->
          <div class="batch-import__info-bar">
            <div class="batch-import__root-path" :title="listRootPath">
              <span class="batch-import__path-icon"></span> {{ listRootPath }}
            </div>
            <div class="batch-import__counts">
              <span class="batch-import__count-found">{{ t('common.batchImport.foundCount', { count: listCandidates.length }) }}</span>
              <span class="batch-import__count-sep">|</span>
              <span class="batch-import__count-selected">{{ t('common.batchImport.selectedCount', { count: selectedCount }) }}</span>
            </div>
          </div>

          <!-- 分组建议（来自真实媒体组候选扫描；开关关闭时保持普通候选列表） -->
          <BatchImportGroupingStep
            :disabled="blocking"
            @close="handleCancel"
          />

          <!-- 冲突解释 + 普通候选列表 -->
          <BatchImportConflictList
            :candidates="listCandidates"
            :selected-set="selectedSet"
            :search-text="searchText"
            :group-by-folder="groupByFolder"
            :warnings="listWarnings"
            @toggle="toggleCandidate"
            @toggle-all="toggleSelectAll"
            @update:search-text="searchText = $event"
            @update:group-by-folder="groupByFolder = $event"
          />

          <!-- 公共标签输入（既有语义，23B-03 才重做） -->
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
        </template>

        <!-- 回退空态（兼容直接挂载 props 的测试） -->
        <div v-else-if="showFallbackEmpty" class="batch-import__empty">
          {{ t('common.batchImport.noCandidates') }}
        </div>
      </div>

      <!-- Footer -->
      <div class="batch-import__footer">
        <fun-button
          class="batch-import__button batch-import__button--cancel"
          @click="handleCancel"
          :disabled="blocking"
        >
          {{ cancelLabel }}
        </fun-button>
        <fun-button
          v-if="showConfirmButton"
          class="batch-import__button batch-import__button--confirm"
          @click="handleConfirm"
          :disabled="selectedCount === 0 || blocking"
        >
          {{ confirmLabel }}
        </fun-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import BatchImportScanStep from './batch-import/BatchImportScanStep.vue'
import BatchImportConflictList from './batch-import/BatchImportConflictList.vue'
import BatchImportGroupingStep from './batch-import/BatchImportGroupingStep.vue'
import { useBatchImportCoordinator, type CoordinatorPhase } from '../composables/useBatchImportCoordinator'
import type { ImportCandidate, BatchImportSummary, ImportWarning } from '../types/batch-import'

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
  /** 23B-02: 顶层扫描告警（权限/读取/符号链接等） */
  warnings?: ImportWarning[]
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

const { t } = useI18n()

// ============================================================================
// 单一状态机：直接读取 useBatchImportCoordinator 单例（与宿主同源），
// 只读其 reactive state，不维护第二套 state machine，也不建立 window 全局旁路。
// ============================================================================

const coordinator = useBatchImportCoordinator()

const isCoordDriven = computed(() => coordinator.state.phase !== 'idle')

const activePhase = computed<CoordinatorPhase>(() => (coordinator.state.phase as CoordinatorPhase) || 'idle')

// 协调器路径与 props 回退路径统一取数
const listLoading = computed(() => (isCoordDriven.value ? coordinator.state.loading : props.loading))
const listCandidates = computed(() => (isCoordDriven.value ? coordinator.state.candidates : props.candidates))
const listRootPath = computed(() => (isCoordDriven.value ? coordinator.state.rootPath : props.rootPath))
const listSummary = computed<BatchImportSummary | null>(() => (isCoordDriven.value ? coordinator.state.summary : props.summary))
const listMgPageId = computed(() => (isCoordDriven.value ? coordinator.state.mgPageId || coordinator.state.targetPageId : props.mgPageId))
const listWarnings = computed<ImportWarning[]>(() => (isCoordDriven.value ? coordinator.state.warnings : (props.warnings || [])))

// props 回退（直接挂载测试）：协调器 idle 时按 props 推导
const showFallbackLoading = computed(() => !isCoordDriven.value && props.loading)
const showFallbackSummary = computed(() => !isCoordDriven.value && props.showSummary && !!props.summary)

// 视图状态
const showScanning = computed(() => activePhase.value === 'scanning')
const showScanError = computed(
  () => activePhase.value === 'selecting-candidates' && !!coordinator.state.scanError && coordinator.state.candidates.length === 0,
)
const showImporting = computed(() => activePhase.value === 'importing')
const showSummary = computed(() => activePhase.value === 'summary' || showFallbackSummary.value)
const showCandidates = computed(() => activePhase.value === 'selecting-candidates' && !showScanError.value)
const showFallbackCandidates = computed(
  () => !isCoordDriven.value && !showFallbackLoading.value && !showFallbackSummary.value && props.candidates.length > 0,
)
const showFallbackEmpty = computed(
  () => !isCoordDriven.value && !showFallbackLoading.value && !showFallbackSummary.value && props.candidates.length === 0,
)

// 步骤编号：目标分类(1，宿主) → 扫描(2) → 冲突与分组(3) → 导入(4) → 结果(5)
const stepNumber = computed(() => {
  if (activePhase.value === 'scanning') return 2
  if (activePhase.value === 'selecting-candidates') return 3
  if (activePhase.value === 'importing') return 4
  if (activePhase.value === 'summary') return 5
  return 0
})

// 目标分类名称：优先 availablePages 的名称；资源页入口无 availablePages 时回退真实 pageId
const targetName = computed(() => {
  const pid = coordinator.state.targetPageId
  if (!pid) return ''
  const page = coordinator.state.availablePages.find((p) => p.id === pid)
  return page?.name || pid
})

const scanErrorMessage = computed(() => coordinator.state.scanError || '')
const foundCount = computed(() => listCandidates.value.length)
const emptyRootPath = '' // 扫描中 coordinator 未暴露选中路径，不伪造
const blocking = computed(() => listLoading.value || retrying.value)

// ============================================================================
// Internal state（候选选择 / 搜索 / 分组 / 公共标签）
// ============================================================================

const internalVisible = ref(false)
const selectedSet = ref<Set<string>>(new Set())
const searchText = ref('')
const groupByFolder = ref(false)
const commonTags = ref<string[]>([])
const tagInputValue = ref('')
const tagInputRef = ref<HTMLInputElement | null>(null)

// 扫描重试守卫：防止快速重复点击并发启动第二次扫描
const retrying = ref(false)

// ============================================================================
// Computed
// ============================================================================

const selectedCount = computed(() => selectedSet.value.size)

const failedItems = computed(() =>
  listSummary.value ? listSummary.value.items.filter((i) => i.status === 'failed') : [],
)

// ============================================================================
// Methods
// ============================================================================

/** 将 BatchImportService 的内部 reason 码翻译为本地化文案。不直接泄露原始异常文本。 */
function localizedReason(reason: string): string {
  if (!reason) return t('common.batchImport.reasonUnknown')
  if (reason === 'duplicateInDB') return t('common.batchImport.reasonDuplicateInDB')
  if (reason === 'duplicateInBatch') return t('common.batchImport.reasonDuplicateInBatch')
  if (reason === 'typeMismatch') return t('common.batchImport.reasonTypeMismatch')
  if (reason.startsWith('createResourceFailed:')) {
    console.warn('[BatchImportDialog] createResourceFailed:', reason)
    return t('common.batchImport.reasonCreateFailed')
  }
  if (reason.startsWith('saveFailed:')) {
    console.warn('[BatchImportDialog] saveFailed:', reason)
    return t('common.batchImport.reasonSaveFailed')
  }
  console.warn('[BatchImportDialog] unknown reason code:', reason)
  return t('common.batchImport.reasonUnknown')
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
  if (selectedSet.value.size === listCandidates.value.length && listCandidates.value.length > 0) {
    selectedSet.value = new Set()
  } else {
    selectedSet.value = new Set(listCandidates.value.map((c) => c.absolutePath))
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
  return listCandidates.value.filter((c) => selectedSet.value.has(c.absolutePath))
}

// ============================================================================
// Dialog lifecycle
// ============================================================================

function handleCancel() {
  if (blocking.value) return // loading / importing / retrying 期间禁止关闭
  internalVisible.value = false
  emit('close')
  document.removeEventListener('keydown', handleKeydown)
}

function handleConfirm() {
  if (!internalVisible.value) return
  const selected = getSelectedCandidates()
  if (selected.length === 0) return
  emit('confirm', selected, [...commonTags.value])
}

/** 扫描失败重试：先释放旧 source（等待 importSourceRelease），成功后再重新 openForResourcePage。
 *  复用真实扫描入口，不复制扫描实现、不生成假候选；旧 source 的子 draft 由主进程级联撤销。
 *  释放失败不静默创建新 source，显示稳定、脱敏的可重试错误。
 *  快速重复点击由 retrying 守卫阻断，不并发启动第二次扫描或第二次释放。 */
async function handleRetryScan() {
  if (retrying.value) return
  retrying.value = true
  try {
    const pid = coordinator.state.mgPageId || coordinator.state.targetPageId
    const ctx = coordinator.getRegisteredContext(pid)
    if (!ctx) return
    // 先释放旧 source，避免旧源释放与新源创建之间的竞态
    const rel = await coordinator.releaseSource()
    if (!rel.ok) {
      coordinator.state.scanError = rel.message || '释放旧导入来源失败，请重试'
      return
    }
    await coordinator.openForResourcePage(ctx)
  } finally {
    retrying.value = false
  }
}

const cancelLabel = computed(() => (showSummary.value ? t('common.close') : t('common.cancel')))
const showConfirmButton = computed(() => showCandidates.value || showFallbackCandidates.value)
const confirmLabel = computed(() =>
  blocking.value ? t('common.batchImport.importing') : t('common.batchImport.confirmImport', { count: selectedCount.value }),
)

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
    selectedSet.value = new Set(listCandidates.value.map((c) => c.absolutePath))
  }
}

// Issue 4 fix: full state reset on open
function resetDialogState() {
  selectedSet.value = new Set(listCandidates.value.map((c) => c.absolutePath))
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

.batch-import__count-found { color: var(--text-primary); }
.batch-import__count-sep { color: var(--border-color); }
.batch-import__count-selected { color: var(--accent-color); }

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
  &:focus-within { border-color: var(--accent-color); }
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
  &:hover { opacity: 1; }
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
  &::placeholder { color: var(--text-placeholder, var(--text-secondary)); }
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
