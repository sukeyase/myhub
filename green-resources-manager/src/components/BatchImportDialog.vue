<template>
  <div
    v-if="internalVisible"
    class="batch-import-overlay"
    @mousedown="handleOverlayMouseDown"
  >
    <div
      ref="dialogContainer"
      class="batch-import-content"
      :class="{ 'batch-import-content--workbench': isWorkbenchView }"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-labelledby="dialogTitleId"
      @mousedown.stop
    >
      <!-- Header -->
      <div class="batch-import__header">
        <div v-if="!streamlined" class="batch-import__step-badge" aria-hidden="true">
          <span class="batch-import__step-badge-index">{{ stepNumber }}</span>
        </div>
        <h3 :id="dialogTitleId" class="batch-import__title">{{ t('common.batchImport.title') }}</h3>
        <AppIconButton class="batch-import__close-btn" icon="close" :label="t('common.close')" :disabled="closeBlocked" @click="handleCancel" />
      </div>

      <BatchImportWorkflowSteps
        v-if="!streamlined && workflowProgressStep > 0"
        :active-step="workflowProgressStep"
        :complete="workflowProgressComplete"
      />

      <!-- Body -->
      <div class="batch-import__body">
        <div v-if="isCoordDriven && coordinator.state.importError" class="batch-import__operation-error" role="alert">
          {{ importErrorMessage }}
        </div>
        <div
          v-if="showNavigatingToTarget"
          class="batch-import__loading"
          role="status"
          aria-live="polite"
          tabindex="0"
          :aria-label="t('common.batchImport.openingTarget')"
        >
          <div class="batch-import__spinner"></div>
          <p>{{ t('common.batchImport.openingTarget') }}</p>
        </div>
        <!-- 扫描步骤：目标分类 + 扫描类型 + 不确定进度（不伪造百分比） -->
        <BatchImportScanStep
          v-else-if="showScanning"
          :target-name="targetName"
          :root-path="emptyRootPath"
          :found-count="streamlined ? scanDiscovered : foundCount"
          :counts-by-type="streamlined ? coordinator.state.scanCountsByType : undefined"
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

        <!-- 真实结果摘要（T1 BatchImportSummary + T2 groupCommit） -->
        <BatchImportResultSummary
          v-else-if="showSummary"
          :summary="listSummary!"
          :group-commit="listGroupCommit"
          :localize-reason="localizedReason"
          :streamlined="streamlined"
        />

        <!-- 候选 / 冲突 / 分组（coordinator 或 props 回退） -->
        <div v-else-if="showCandidatesView" class="batch-import__workbench-grid"
          :class="{ 'batch-import__workbench-grid--streamlined': streamlined }">
          <section class="batch-import__workbench-panel batch-import__workbench-panel--candidates">
            <div class="batch-import__workbench-panel-heading">
              <h4>{{ t('common.batchImport.sourceCandidates') }}</h4>
              <span class="batch-import__workbench-source" :title="displayRootPath">{{ displayRootPath }}</span>
            </div>
            <div class="batch-import__info-bar">
              <span class="batch-import__count-found">{{ t('common.batchImport.foundCount', { count: listCandidates.length }) }}</span>
              <span class="batch-import__count-selected">{{ t('common.batchImport.selectedCount', { count: selectedCount }) }}</span>
            </div>
            <label v-if="streamlined" class="batch-import__group-label">
              <input v-model="onlyNew" type="checkbox" @change="applyNewOnly">
              {{ t('common.batchImport.onlyNew') }}
            </label>
            <div class="batch-import__candidate-list" @keydown="handleCandidateKeydown">
              <BatchImportConflictList
                :candidates="shownCandidates"
                :descriptor="candidateTargetDescriptor"
                :planned-resource-type="plannedCandidateResourceType"
                :selected-set="selectedSet"
                :conflict-statuses="candidateConflictStatuses"
                :search-text="searchText"
                :group-by-folder="groupByFolder"
                :warnings="listWarnings"
                :preview-enabled="candidatePreviewEnabled"
                :preview-revision="coordinator.state.operationId"
                :can-select="streamlined ? canSelectCandidate : undefined"
                @toggle="toggleCandidate"
                @toggle-all="toggleSelectAll"
                @update:search-text="searchText = $event"
                @update:group-by-folder="groupByFolder = $event"
              />
            </div>
          </section>

          <section class="batch-import__workbench-panel batch-import__workbench-panel--conflicts">
            <div class="batch-import__workbench-panel-heading">
              <h4>{{ t('common.batchImport.conflictsGrouping') }}</h4>
            </div>
            <dl class="batch-import__workbench-conflict-counts">
              <div>
                <dt>{{ t('common.batchImport.labelDuplicate') }}</dt>
                <dd>{{ candidateConflictStats.duplicate }}</dd>
              </div>
              <div>
                <dt>{{ t('common.batchImport.labelSkipped') }}</dt>
                <dd>{{ candidateConflictStats.skipped }}</dd>
              </div>
              <div>
                <dt>{{ t('common.warning') }}</dt>
                <dd>{{ listWarnings.length }}</dd>
              </div>
            </dl>
            <BatchImportGroupingStep
              :disabled="blocking"
              :streamlined="streamlined"
              :creator-suggestions="suggestions.creator"
              @close="handleCancel"
            />
          </section>

          <aside class="batch-import__workbench-panel batch-import__workbench-panel--summary" :aria-label="t('common.batchImport.importSummary')">
            <div class="batch-import__workbench-panel-heading">
              <h4>{{ t('common.batchImport.importSummary') }}</h4>
            </div>
            <div class="batch-import__workbench-target">
              <span>{{ t('common.batchImport.targetCategory') }}</span>
              <strong>{{ targetName }}</strong>
              <span class="batch-import__workbench-target-type">{{ sourceTypeLabel }}</span>
            </div>
            <dl class="batch-import__workbench-summary-counts">
              <div>
                <dt>{{ t('common.batchImport.labelSelected') }}</dt>
                <dd>{{ selectedCount }}</dd>
              </div>
              <div>
                <dt>{{ t('common.batchImport.labelImportable') }}</dt>
                <dd>{{ confirmStats.importable }}</dd>
              </div>
              <div>
                <dt>{{ t('common.batchImport.labelDuplicate') }}</dt>
                <dd>{{ streamlined ? candidateConflictStats.duplicate : confirmStats.duplicate }}</dd>
              </div>
              <div>
                <dt>{{ t('common.batchImport.labelSkipped') }}</dt>
                <dd>{{ streamlined ? candidateConflictStats.skipped : confirmStats.skipped }}</dd>
              </div>
            </dl>
            <BatchImportMetadataStep
              v-if="streamlined"
              :candidates="[]"
              :tags="commonTags"
              :category-ids="selectedCategoryIds"
              :resource-types="selectedResourceTypes"
              :target-name="targetName"
              :root-path="displayRootPath"
              :compact="true"
              :suggestions="suggestions"
              @update:tags="commonTags = $event"
              @update:category-ids="selectedCategoryIds = $event"
            />
            <div v-if="streamlined && mixedPackagePreviewRows.length" class="batch-import__workbench-packages">
              <label v-for="pkg in mixedPackagePreviewRows" v-show="pkg.creatorName" :key="pkg.packageId" class="batch-import__group-label">
                <input type="checkbox" :checked="pkg.createOrLinkCategory" :disabled="Array.from(pkg.creatorName.trim()).length > 50"
                  @change="coordinator.updateMixedPackagePlan(pkg.packageId, { createOrLinkCategory: ($event.target as HTMLInputElement).checked })">
                {{ t('common.batchImport.linkCreatorCategory', { name: pkg.creatorName }) }}
              </label>
            </div>
            <div v-if="mixedPackagePreviewRows.length" class="batch-import__workbench-packages">
              <strong>{{ t('common.batchImport.smartPackages') }}</strong>
              <span>{{ mixedPackagePreviewSummary }}</span>
              <div v-for="pkg in mixedPackagePreviewRows" :key="pkg.packageId" class="batch-import__workbench-package">
                  <span>{{ pkg.displayName === undefined ? pkg.title : (pkg.displayName || t('common.batchImport.smartPackagesDisplayNameRequired')) }}</span>
                  <small>{{ t('common.batchImport.smartPackagesResourceMetadata', { title: pkg.title, creator: pkg.creatorName || '—' }) }}</small>
                <small>
                  {{ t('common.batchImport.smartPackagesStill', { count: pkg.still }) }} ·
                  {{ t('common.batchImport.smartPackagesGif', { count: pkg.gif }) }} ·
                  {{ t('common.batchImport.smartPackagesVideo', { count: pkg.video }) }}
                  <template v-if="pkg.staticPlan"> · {{ t(`common.batchImport.smartPackages${pkg.staticPlan === 'album' ? 'Album' : 'Singles'}`) }}</template>
                </small>
                <small v-if="pkg.createOrLinkCategory">{{ t('common.batchImport.smartPackagesCreatorCategory') }}</small>
              </div>
            </div>
            <div v-if="!mixedPackagePreviewRows.length" class="batch-import__workbench-draft">
              <strong>{{ t('common.batchImport.groupDraft') }}</strong>
              <span>{{ t('common.batchImport.groupDraftGroups', { count: groupSuggestionCount }) }}</span>
              <span>{{ t('common.batchImport.groupDraftMembers', { count: groupSuggestionMemberCount }) }}</span>
              <span>{{ t('common.batchImport.groupConfirmSummary', { groups: confirmedGroupCount, members: confirmedMemberCount }) }}</span>
            </div>
          </aside>
        </div>

        <!-- 元数据与公共标签编辑（第4步）：只读展示选中候选 + 可保存的公共标签 -->
        <BatchImportMetadataStep
          v-else-if="showMetadataView && hasSelected"
          :candidates="getSelectedCandidates()"
          :descriptor="candidateTargetDescriptor"
          :planned-resource-type="plannedCandidateResourceType"
          :tags="commonTags"
          :category-ids="selectedCategoryIds"
          :resource-types="selectedResourceTypes"
          :target-name="targetName"
          :root-path="displayRootPath"
          @update:tags="commonTags = $event"
          @update:category-ids="selectedCategoryIds = $event"
        />

        <!-- 最终确认（第5步）：只读复核，进入此页前零写库 -->
        <BatchImportConfirmStep
          v-else-if="showConfirmView && hasSelected"
          :target-name="targetName"
          :source-type="sourceTypeLabel"
          :selected-count="selectedCount"
          :importable="confirmStats.importable"
          :duplicate="confirmStats.duplicate"
          :skipped="confirmStats.skipped"
          :conflict="confirmStats.conflict"
          :final-tags="finalTags"
          :group-count="confirmedGroupCount"
          :member-count="confirmedMemberCount"
          :package-preview="mixedPackagePreviewRows"
          :package-preview-summary="mixedPackagePreviewSummary"
          :root-path="displayRootPath"
        />

        <!-- 回退空态（兼容直接挂载 props 的测试） -->
        <div v-else-if="showFallbackEmpty" class="batch-import__empty">
          {{ t('common.batchImport.noCandidates') }}
        </div>
        <div v-if="streamlined && showSummary && resultCreatorNames.length" class="batch-import__result-creator-actions">
          <AppButton
            v-for="name in resultCreatorNames"
            :key="name"
            class="batch-import__button"
            type="primary"
            variant="solid"
            :disabled="resultCreatorLinking"
            @click="emit('link-result-creator', name)"
          >
            {{ t('common.batchImport.linkCreatorCategory', { name }) }}
          </AppButton>
          <span v-if="resultCreatorStatus" role="status">{{ resultCreatorStatus }}</span>
        </div>
      </div>

      <!-- Footer -->
      <div class="batch-import__footer" :class="{ 'batch-import__footer--streamlined': streamlined }">
        <span v-if="streamlined && showCandidatesView && !hasSelected" class="batch-import__footer-message" role="status">
          {{ t('common.batchImport.noneSelected') }}
        </span>
        <template v-if="streamlined && showSummary">
          <AppButton class="batch-import__button" @click="emit('continue-import')">
            {{ t('common.batchImport.continueImport') }}
          </AppButton>
          <AppButton class="batch-import__button" @click="copyResult">
            {{ t('common.batchImport.copySummary') }}
          </AppButton>
          <span v-if="copyStatus" role="status">{{ copyStatus }}</span>
          <AppButton v-if="canViewResult" class="batch-import__button batch-import__button--confirm" variant="solid" type="primary" @click="emit('view-import-result')">
            {{ t('common.batchImport.viewImported') }}
          </AppButton>
        </template>
        <AppButton
          v-if="showBackButton"
          class="batch-import__button batch-import__button--back" variant="soft"
          @click="handleBack"
          :disabled="blocking"
        >
          {{ backLabel }}
        </AppButton>
        <AppButton
          class="batch-import__button batch-import__button--cancel" variant="soft"
          @click="handleCancel"
          :disabled="closeBlocked"
        >
          {{ cancelLabel }}
        </AppButton>
        <template v-if="inCandidateFlow && pendingReviewCount">
          <span v-if="reviewConfirmed" role="status">{{ t('common.batchImport.sourceReviewConfirmed') }}</span>
          <AppButton
            v-else
            data-action="confirm-general-content"
            variant="soft"
            :disabled="blocking || groupScanBlocking || !isCoordDriven"
            @click="confirmReviewedSelection"
          >
            {{ t('common.batchImport.confirmGeneralContent', { count: pendingReviewCount }) }}
          </AppButton>
          <AppButton
            data-action="skip-pending-content"
            variant="soft"
            :disabled="blocking || groupScanBlocking"
            @click="skipPendingSelection"
          >
            {{ t('common.batchImport.skipPendingContent') }}
          </AppButton>
        </template>
        <AppButton
          v-if="showPrimaryButton"
          class="batch-import__button batch-import__button--confirm" variant="solid" type="primary"
          @click="handlePrimaryAction"
          :disabled="primaryDisabled"
        >
          {{ primaryLabel }}
        </AppButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIconButton from './common/AppIconButton.vue'
import AppButton from './common/AppButton.vue'
import BatchImportScanStep from './batch-import/BatchImportScanStep.vue'
import BatchImportConflictList from './batch-import/BatchImportConflictList.vue'
import BatchImportGroupingStep from './batch-import/BatchImportGroupingStep.vue'
import BatchImportMetadataStep from './batch-import/BatchImportMetadataStep.vue'
import BatchImportConfirmStep from './batch-import/BatchImportConfirmStep.vue'
import BatchImportResultSummary from './batch-import/BatchImportResultSummary.vue'
import BatchImportWorkflowSteps from './batch-import/BatchImportWorkflowSteps.vue'
import {
  canonicalSmartImportIdentity, normalizeTags, preflightImportConflicts, normalizePathForComparison,
  type ImportConflictInfo, type ImportConflictCode, type ResourceClassDescriptor,
} from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { useBatchImportCoordinator, type CoordinatorPhase } from '../composables/useBatchImportCoordinator'
import type { ImportCandidate, BatchImportSummary, ImportWarning, GroupCommitResult } from '../types/batch-import'
import { batchImportResourceTypeLabel } from '../utils/batchImportDisplay'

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
  /** Host's current registry/page projection; omitted only for props-only compatibility mounts. */
  targetName?: string
  streamlined?: boolean
  scanDiscovered?: number
  resultCreatorNames?: string[]
  resultCreatorLinking?: boolean
  resultCreatorStatus?: string
}

const props = withDefaults(defineProps<Props>(), {
  visible: false,
  candidates: () => [],
  rootPath: '',
  loading: false,
  showSummary: false,
  summary: null,
  mgPageId: 'videos',
  scanDiscovered: 0,
  resultCreatorNames: () => [],
})

const emit = defineEmits<{
  close: []
  'continue-import': []
  'view-import-result': []
  'link-result-creator': [creatorName: string]
  confirm: [selectedCandidates: ImportCandidate[], commonTags: string[], categoryIds: string[]]
}>()

const { t } = useI18n()

// ============================================================================
// 单一状态机：直接读取 useBatchImportCoordinator 单例（与宿主同源），
// 只读其 reactive state，不维护第二套 state machine，也不建立 window 全局旁路。
// ============================================================================

const coordinator = useBatchImportCoordinator()
const dialogTitleId = 'batch-import-dialog-title'
const dialogContainer = ref<HTMLElement | null>(null)

const isCoordDriven = computed(() => coordinator.state.phase !== 'idle')

const activePhase = computed<CoordinatorPhase>(() => (coordinator.state.phase as CoordinatorPhase) || 'idle')

/** 23B-03 子步骤：候选选择 → 元数据/Tag 编辑 → 最终确认（均为流程内只读视图，确认前零写库）。 */
type LocalStep = 'candidates' | 'metadata' | 'confirm'

// 协调器路径与 props 回退路径统一取数
const listLoading = computed(() => (isCoordDriven.value ? coordinator.state.loading : props.loading))
const listCandidates = computed(() => (isCoordDriven.value ? coordinator.state.candidates : props.candidates))
const listRootPath = computed(() => (isCoordDriven.value ? coordinator.state.rootPath : props.rootPath))
function safeSourceLabel(value: string): string {
  const cleaned = String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  const leaf = cleaned.split(/[\\/]+/).filter(Boolean).pop() || ''
  return leaf && leaf !== '.' && leaf !== '..'
    ? leaf.slice(0, 120)
    : t('common.batchImport.multipleSources')
}
const displayRootPath = computed(() => safeSourceLabel(listRootPath.value))
const listSummary = computed<BatchImportSummary | null>(() => (isCoordDriven.value ? coordinator.state.summary : props.summary))
const listGroupCommit = computed<GroupCommitResult | null>(() => (isCoordDriven.value ? coordinator.state.groupCommit : null))
const listMgPageId = computed(() => (isCoordDriven.value ? coordinator.state.mgPageId || coordinator.state.targetPageId : props.mgPageId))
const listWarnings = computed<ImportWarning[]>(() => (isCoordDriven.value ? coordinator.state.warnings : (props.warnings || [])))

// props 回退（直接挂载测试）：协调器 idle 时按 props 推导
const showFallbackLoading = computed(() => !isCoordDriven.value && props.loading)
const showFallbackSummary = computed(() => !isCoordDriven.value && props.showSummary && !!props.summary)

// 视图状态
const showNavigatingToTarget = computed(() => activePhase.value === 'navigating-to-target')
const showScanning = computed(() => activePhase.value === 'scanning')
const showScanError = computed(
  () => activePhase.value === 'selecting-candidates' && !!coordinator.state.scanError && coordinator.state.candidates.length === 0,
)
const showImporting = computed(() => activePhase.value === 'importing')
const showSummary = computed(() => activePhase.value === 'summary' || showFallbackSummary.value)

// 进入“候选/元数据/确认”流程的条件（coordinator 或 props 回退）
const inCandidateFlow = computed(() => (activePhase.value === 'selecting-candidates' && !showScanError.value) || showFallbackCandidates.value)
const showCandidatesView = computed(() => inCandidateFlow.value && localStep.value === 'candidates')
const showMetadataView = computed(() => inCandidateFlow.value && localStep.value === 'metadata')
const showConfirmView = computed(() => inCandidateFlow.value && localStep.value === 'confirm')
const hasSelected = computed(() => selectedCount.value > 0)

const showFallbackCandidates = computed(
  () => !isCoordDriven.value && !showFallbackLoading.value && !showFallbackSummary.value && props.candidates.length > 0,
)
const showFallbackEmpty = computed(
  () => !isCoordDriven.value && !showFallbackLoading.value && !showFallbackSummary.value && props.candidates.length === 0,
)

const isWorkbenchView = computed(() =>
  showCandidatesView.value
  || showScanError.value
  || showMetadataView.value
  || showConfirmView.value
  || showImporting.value
  || showSummary.value,
)

const workflowProgressStep = computed(() => {
  if (showSummary.value) return 5
  if (showConfirmView.value || activePhase.value === 'importing') return 5
  if (showMetadataView.value) return 4
  if (showCandidatesView.value || showScanError.value) return 3
  if (
    showScanning.value
    || activePhase.value === 'navigating-to-target'
    || showFallbackLoading.value
  ) return 2
  if (showFallbackCandidates.value) return 3
  return 0
})

const workflowProgressComplete = computed(() => showSummary.value)

const candidatePreviewEnabled = computed(() =>
  isCoordDriven.value
  && coordinator.state.visible
  && activePhase.value === 'selecting-candidates'
  && typeof coordinator.state.sourceToken === 'string'
  && coordinator.state.sourceToken.length > 0,
)

// The historical header badge and the visible stepper share this single phase projection.
const stepNumber = computed(() => workflowProgressStep.value)

const scanErrorMessage = computed(() => coordinator.state.scanError || '')
const importErrorMessage = computed(() => {
  const keyByCode: Record<string, string> = {
    PACKAGE_TITLE_REQUIRED: 'common.batchImport.smartPackagesTitleRequired',
    PACKAGE_TITLE_TOO_LONG: 'common.batchImport.smartPackagesTitleTooLong',
    PACKAGE_DISPLAY_NAME_REQUIRED: 'common.batchImport.smartPackagesDisplayNameRequired',
    PACKAGE_DISPLAY_NAME_TOO_LONG: 'common.batchImport.smartPackagesDisplayNameTooLong',
    PACKAGE_CREATOR_TOO_LONG: 'common.batchImport.smartPackagesCreatorTooLong',
    PACKAGE_CATEGORY_TOO_LONG: 'common.batchImport.smartPackagesCategoryTooLong',
  }
  const key = keyByCode[coordinator.state.importError]
  return key ? t(key) : coordinator.state.importError
})
const foundCount = computed(() => listCandidates.value.length)
const emptyRootPath = '' // 扫描中 coordinator 未暴露选中路径，不伪造
const blocking = computed(() => listLoading.value || retrying.value)
const closeBlocked = computed(() => blocking.value && !(props.streamlined && showScanning.value))
const groupScanBlocking = computed(() => coordinator.state.groupingEnabled && coordinator.state.groupingScanPending)

// ============================================================================
// Internal state（候选选择 / 搜索 / 分组 / 公共标签 / 子步骤）
// ============================================================================

const internalVisible = ref(false)
const localStep = ref<LocalStep>('candidates')
const selectedSet = ref<Set<string>>(new Set())
const onlyNew = ref(true)
const searchText = ref('')
const groupByFolder = ref(false)
const commonTags = ref<string[]>([])
const copyStatus = ref('')
const tagInputRef = ref<HTMLInputElement | null>(null)

// 扫描重试守卫：防止快速重复点击并发启动第二次扫描
const retrying = ref(false)

// ============================================================================
// Computed
// ============================================================================

const selectedCount = computed(() => selectedSet.value.size)
const selectedCategoryIds = ref<string[]>([])
let localStepFocusEpoch = 0
let initializedReadyOperationId: number | null = null

const failedItems = computed(() =>
  listSummary.value ? listSummary.value.items.filter((i) => i.status === 'failed') : [],
)

/** 注册的目标页上下文（提供 existingItems / resourceType，用于只读 preflight 与元数据展示）。 */
const registeredCtx = computed(() =>
  coordinator.getRegisteredContext(coordinator.state.mgPageId || coordinator.state.targetPageId),
)

const targetResourceType = computed(() => {
  if (registeredCtx.value?.resourceType) return registeredCtx.value.resourceType
  return coordinator.state.availablePages.find((page) => page.id === coordinator.state.targetPageId)?.resourceTypes[0] || ''
})

const localizedTargetType = computed(() => targetResourceType.value
  ? batchImportResourceTypeLabel(targetResourceType.value, t)
  : coordinator.state.smartMode ? t('common.batchImport.autoClassifyLabel') : '—')

const targetName = computed(() => {
  if (coordinator.state.smartMode &&
      (!props.streamlined || (!coordinator.state.targetPageId && !props.targetName?.trim()))) {
    return t('common.batchImport.autoClassifyLabel')
  }
  if (props.targetName !== undefined) {
    return props.targetName.trim() ? props.targetName : localizedTargetType.value
  }
  const cachedName = coordinator.state.availablePages
    .find((page) => page.id === coordinator.state.targetPageId)?.name
  return cachedName?.trim() ? cachedName : localizedTargetType.value
})

const sourceTypeLabel = computed(() => localizedTargetType.value)

/** Selected page policy is shared by candidate badges and preflight counts. */
const targetDescriptor = computed(() => {
  const rt = registeredCtx.value?.resourceType || targetResourceType.value
  return PRODUCTION_RESOURCE_CLASS_MAP[rt] || PRODUCTION_RESOURCE_CLASS_MAP[rt.charAt(0).toUpperCase() + rt.slice(1)]
})

const hasFixedTarget = computed(() => Boolean(coordinator.state.targetPageId || registeredCtx.value))
const presentationAllowedResourceTypes = computed<readonly string[] | null>(() =>
  coordinator.getPresentationAllowedResourceTypes(),
)

/** Still files count as Manga only while every approved album still is selected. */
const enabledAlbumStillSets = computed(() => {
  const state = coordinator.state
  const manifest = state.mixedPackageManifest
  const allowedTypes = presentationAllowedResourceTypes.value
  const albumAllowed = allowedTypes === null || allowedTypes.length === 0 || allowedTypes.includes('manga')
  if (!isCoordDriven.value || hasFixedTarget.value || !albumAllowed || !state.mixedPackagingAvailable || !state.mixedPackagingEnabled || !manifest) return []
  const packages = new Map(manifest.packages.map(pkg => [pkg.packageId, pkg]))
  return state.mixedPackagePlans.flatMap(plan => {
    const pkg = packages.get(plan.packageId)
    return plan.enabled && plan.staticMode === 'album' && pkg?.albumEligible && pkg.members.still.length
      ? [pkg.members.still] : []
  })
})
const enabledAlbumStillIds = computed(() => new Set(enabledAlbumStillSets.value.flat()))
const selectedAlbumStillIds = computed<ReadonlySet<string>>(() => {
  const manifest = coordinator.state.mixedPackageManifest
  const ids = new Set<string>()
  if (!manifest) return ids
  const candidateById = new Map(manifest.candidates.map(entry => [entry.candidateId, entry.candidate]))
  for (const memberIds of enabledAlbumStillSets.value) {
    const complete = memberIds.every(candidateId => {
      const candidate = candidateById.get(candidateId)
      return Boolean(candidate && selectedSet.value.has(candidate.absolutePath))
    })
    if (complete) for (const candidateId of memberIds) ids.add(candidateId)
  }
  return ids
})

function effectiveAutoCandidateIdentity(candidate: ImportCandidate): string | null {
  if (candidate.candidateId && selectedAlbumStillIds.value.has(candidate.candidateId)) return 'manga'
  return canonicalSmartImportIdentity(candidate.classifiedResourceType || candidate.suggestedResourceType)
}

function plannedCandidateResourceType(candidate: ImportCandidate): string | undefined {
  if (!isCoordDriven.value || !coordinator.state.smartMode || hasFixedTarget.value) return
  if (!candidate.candidateId || !selectedAlbumStillIds.value.has(candidate.candidateId)) return
  return effectiveAutoCandidateIdentity(candidate) ?? undefined
}

function allowedInCurrentAutoTarget(candidate: ImportCandidate): boolean {
  const allowedTypes = presentationAllowedResourceTypes.value
  if (allowedTypes === null || allowedTypes.length === 0) return true
  const identity = effectiveAutoCandidateIdentity(candidate)
  return Boolean(identity && allowedTypes.includes(identity))
}

const selectedResourceTypes = computed(() => {
  const targetIdentity = canonicalSmartImportIdentity(registeredCtx.value?.resourceType || targetResourceType.value)
  if (targetIdentity && (Boolean(coordinator.state.targetPageId) || Boolean(registeredCtx.value))) return [targetIdentity]
  const identities = getSelectedCandidates()
    .map(candidate => coordinator.state.smartMode
      ? effectiveAutoCandidateIdentity(candidate)
      : canonicalSmartImportIdentity(candidate.classifiedResourceType || candidate.suggestedResourceType))
    .filter((identity): identity is string => Boolean(identity))
  return Array.from(new Set(identities))
})

// The coordinator projects the active operation's explicit target descriptor;
// auto-classify rows use their scanner-approved class instead.
const candidateTargetDescriptor = computed(() =>
  isCoordDriven.value && hasFixedTarget.value ? targetDescriptor.value : undefined,
)

/** 最终确认的公共标签展示：走真实 normalizeTags（trim/空项过滤/稳定去重）。 */
const finalTags = computed(() => normalizeTags(commonTags.value))

interface MixedPackagePreviewRow {
  packageId: string
  displayName?: string
  title: string
  creatorName: string
  still: number
  gif: number
  video: number
  memberCount: number
  resourceCount: number
  staticPlan: 'album' | 'singles' | null
  createOrLinkCategory: boolean
}

/** Selected members and effective album folding for the active smart-package plans. */
const mixedPackagePreviewRows = computed<MixedPackagePreviewRow[]>(() => {
  const state = coordinator.state
  const manifest = state.mixedPackageManifest
  if (!isCoordDriven.value || !state.mixedPackagingAvailable || !state.mixedPackagingEnabled || !manifest) return []
  const candidateById = new Map(manifest.candidates.map(entry => [entry.candidateId, entry.candidate]))
  return state.mixedPackagePlans.flatMap(plan => {
    if (!plan.enabled) return []
    const pkg = manifest.packages.find(item => item.packageId === plan.packageId)
    if (!pkg) return []
    const selectedCount = (ids: string[]) => ids.reduce((count, candidateId) => {
      const candidate = candidateById.get(candidateId)
      return count + (candidate && selectedSet.value.has(candidate.absolutePath) && allowedInCurrentAutoTarget(candidate) ? 1 : 0)
    }, 0)
    const still = selectedCount(pkg.members.still)
    const gif = selectedCount(pkg.members.gif)
    const video = selectedCount(pkg.members.video)
    const memberCount = still + gif + video
    if (memberCount === 0) return []
    const albumIsComplete = plan.staticMode === 'album' && pkg.albumEligible && still > 0 && still === pkg.members.still.length &&
      pkg.members.still.every(candidateId => selectedAlbumStillIds.value.has(candidateId))
    const staticPlan = still > 0 ? (albumIsComplete ? 'album' as const : 'singles' as const) : null
    return [{
      packageId: plan.packageId,
      displayName: plan.displayName === undefined ? undefined : String(plan.displayName).trim(),
      title: plan.title.trim(),
      creatorName: plan.creatorName.trim(),
      still,
      gif,
      video,
      memberCount,
      resourceCount: (albumIsComplete ? 1 : still) + gif + video,
      staticPlan,
      createOrLinkCategory: Boolean(plan.createOrLinkCategory && plan.creatorName.trim()),
    }]
  })
})
const mixedPackagePreviewSummary = computed(() => t('common.batchImport.smartPackagesPreviewSummary', {
  packages: mixedPackagePreviewRows.value.length,
  members: mixedPackagePreviewRows.value.reduce((sum, pkg) => sum + pkg.memberCount, 0),
  resources: mixedPackagePreviewRows.value.reduce((sum, pkg) => sum + pkg.resourceCount, 0),
}))

/** 用户确认的分组数量与成员数量（来自协调器 draftConfirm）。 */
const confirmedGroupCount = computed(() => coordinator.state.draftConfirm.length)
const confirmedMemberCount = computed(() => coordinator.state.draftConfirm.reduce((sum, g) => sum + (g.members?.length || 0), 0))
const groupSuggestionCount = computed(() => coordinator.state.groupDraft?.groups?.length || 0)
const groupSuggestionMemberCount = computed(() =>
  (coordinator.state.groupDraft?.groups || []).reduce((sum, group) => sum + (group.members?.length || 0), 0),
)

/** Row badges use the existing read-only preflight and candidate snapshot. */
const candidateConflictStatuses = computed<ReadonlyMap<string, ImportConflictCode>>(() => {
  const candidates = listCandidates.value
  const statusByPath = new Map<string, ImportConflictCode>()
  if (!isCoordDriven.value || candidates.length === 0) return statusByPath

  const smartMode = coordinator.state.smartMode
  const fixedTarget = hasFixedTarget.value
  const allowedTypes = presentationAllowedResourceTypes.value
  const allowedSet = allowedTypes === null ? null : new Set(allowedTypes)
  const candidatesByIdentity = new Map<string, { descriptor: ResourceClassDescriptor; candidates: ImportCandidate[] }>()

  for (const candidate of candidates) {
    let identity: string | null
    let descriptor: ResourceClassDescriptor | undefined
    if (smartMode && !fixedTarget) {
      identity = effectiveAutoCandidateIdentity(candidate)
      const key = identity && Object.keys(PRODUCTION_RESOURCE_CLASS_MAP).find((pageType) =>
        canonicalSmartImportIdentity(PRODUCTION_RESOURCE_CLASS_MAP[pageType]?.resourceTypeValue) === identity,
      )
      descriptor = key ? PRODUCTION_RESOURCE_CLASS_MAP[key] : undefined
    } else {
      descriptor = targetDescriptor.value
      identity = canonicalSmartImportIdentity(descriptor?.resourceTypeValue)
    }

    if ((smartMode && allowedSet === null) || !identity || !descriptor) {
      statusByPath.set(candidate.absolutePath, 'unresolved')
      continue
    }
    if (smartMode && allowedSet !== null && allowedSet.size > 0 && !allowedSet.has(identity)) {
      statusByPath.set(candidate.absolutePath, 'type_mismatch')
      continue
    }
    // These files are admitted as one folder-backed Manga resource only when
    // the selected album is complete and the active category permits Manga.
    // Direct image files are not valid Manga preflight inputs by themselves.
    if (smartMode && candidate.candidateId && selectedAlbumStillIds.value.has(candidate.candidateId)) {
      statusByPath.set(candidate.absolutePath, 'importable')
      continue
    }

    const group = candidatesByIdentity.get(identity) || { descriptor, candidates: [] }
    group.candidates.push(candidate)
    candidatesByIdentity.set(identity, group)
  }

  const context = fixedTarget ? registeredCtx.value : null
  const getExisting = context ? () => context.existingItems.value : undefined
  for (const group of candidatesByIdentity.values()) {
    for (const conflict of preflightImportConflicts(group.candidates, group.descriptor, getExisting)) {
      statusByPath.set(conflict.absolutePath, conflict.code)
    }
  }
  for (const candidate of candidates) {
    if (!candidate.duplicateInDB) continue
    if (props.streamlined || smartMode || statusByPath.get(candidate.absolutePath) === 'importable') {
      statusByPath.set(candidate.absolutePath, 'duplicateInDB')
    }
  }
  return statusByPath
})

/** The conflict panel describes the entire scanner result, including deselected duplicates. */
const candidateConflictStats = computed(() => {
  let duplicate = 0
  let skipped = 0
  for (const candidate of listCandidates.value) {
    const status = candidateConflictStatuses.value.get(candidate.absolutePath)
    if (status === 'duplicateInDB' || status === 'duplicateInBatch') duplicate += 1
    else if (status === 'type_mismatch' || status === 'unresolved') skipped += 1
  }
  return { duplicate, skipped }
})

const shownCandidates = computed(() => props.streamlined && onlyNew.value
  ? listCandidates.value.filter(canSelectCandidate)
  : listCandidates.value)
const streamlinedSelection = computed(() => getSelectedCandidates().filter(candidate =>
  !isCoordDriven.value || (!isDuplicateCandidate(candidate) && !candidate.warning && !candidate.isNoiseCandidate
    && candidateConflictStatuses.value.get(candidate.absolutePath) === 'importable'),
))

/** 最终确认的只读 preflight 统计（可导入/重复/跳过/冲突），不写库。 */
const confirmStats = computed(() => {
  const selected = getSelectedCandidates()
  if (coordinator.state.smartMode) {
    let importable = 0
    let duplicate = 0
    let skipped = 0
    let conflict = 0
    const seen = new Set<string>()
    for (const candidate of selected) {
      const key = normalizePathForComparison(candidate.absolutePath)
      if (candidate.warning) conflict += 1
      if (seen.has(key)) { duplicate += 1; continue }
      seen.add(key)
      const status = candidateConflictStatuses.value.get(candidate.absolutePath)
      if (status === 'duplicateInDB' || status === 'duplicateInBatch') { duplicate += 1; continue }
      if (status === 'importable') importable += candidate.warning ? 0 : 1
      else skipped += 1
    }
    return { importable, duplicate, skipped, conflict }
  }
  const ctx = registeredCtx.value
  const desc = targetDescriptor.value
  const getExisting = ctx ? (() => ctx.existingItems.value) : undefined
  let conflicts: ImportConflictInfo[] = []
  try {
    conflicts = preflightImportConflicts(selected, desc, getExisting)
  } catch {
    conflicts = []
  }
  const warningSet = new Set<string>()
  for (const c of selected) {
    if (c && c.warning) warningSet.add(normalizePathForComparison(c.absolutePath))
  }
  let importable = 0
  let duplicate = 0
  let skipped = 0
  for (const c of conflicts) {
    const np = normalizePathForComparison(c.absolutePath)
    if (c.code === 'importable') {
      if (!warningSet.has(np)) importable += 1
    } else if (c.code === 'duplicateInDB' || c.code === 'duplicateInBatch') {
      duplicate += 1
    } else if (c.code === 'type_mismatch' || c.code === 'unresolved') {
      skipped += 1
    }
  }
  return { importable, duplicate, skipped, conflict: warningSet.size }
})

// 底部操作
const showBackButton = computed(() => showMetadataView.value || showConfirmView.value)
const showPrimaryButton = computed(() => showCandidatesView.value || showMetadataView.value || showConfirmView.value)
const backLabel = computed(() => (showConfirmView.value || showMetadataView.value ? t('common.batchImport.backToEdit') : t('common.batchImport.back')))
const primaryLabel = computed(() => {
  if (props.streamlined && showCandidatesView.value) return t('common.batchImport.commitItems', streamlinedSelection.value.length)
  if (showCandidatesView.value) return t('common.batchImport.nextEditMetadata')
  if (showMetadataView.value) return t('common.batchImport.nextConfirmImport')
  if (showConfirmView.value) return t('common.batchImport.confirmImport', { count: selectedCount.value })
  return ''
})
const canViewResult = computed(() => Boolean(
  listSummary.value?.groupIds?.length
  || listSummary.value?.items.some(item => item.status === 'success' && item.pageId && item.resourceType && item.resourceId),
))

async function copyResult() {
  const summary = listSummary.value
  if (!summary) return
  const { succeeded, duplicate, skipped, failed } = summary
  const lines = [t('common.batchImport.summaryOutcome', { succeeded, duplicate, skipped, failed })]
  const group = listGroupCommit.value
  if (group?.ok) lines.push(t('common.batchImport.t2GroupCreated', { count: group.data.createdGroupIds.length }))
  else if (group) lines.push(t('common.batchImport.t2FailedTitle'))
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    if (listSummary.value === summary) copyStatus.value = t('common.batchImport.summaryCopied')
  } catch {
    if (listSummary.value === summary) copyStatus.value = t('common.batchImport.summaryCopyFailed')
  }
}

const suggestions = computed(() => {
  const names = { creator: new Set<string>(), character: new Set<string>(), tag: new Set<string>() }
  if (props.streamlined && showCandidatesView.value) {
    for (const candidate of shownCandidates.value) {
      if (candidate.contentRating === 'unknown') continue
      const relative = candidate.relativePath
      if (/^(?:[a-z]:|[/\\])/iu.test(relative) || /[\u0000-\u001f\u007f]/u.test(relative)) continue
      const segments = relative.split(/[/\\]+/).filter(segment => segment && segment !== '.')
      if (segments.includes('..')) continue
      const leaf = segments.pop() || candidate.name
      if (!leaf || /^(?:[a-z]:)/iu.test(leaf) || /[/\\\u0000-\u001f\u007f]/u.test(leaf)) continue
      const workName = candidate.extension && leaf.toLowerCase().endsWith(candidate.extension.toLowerCase())
        ? leaf.slice(0, -candidate.extension.length) : leaf
      const parent = segments[segments.length - 1]
      if (parent) addSuggestion(names.tag, parent)
      for (const name of [workName, ...(parent ? [parent] : [])]) {
        const creator = /^\s*[\[【]\s*([^\]】]+)[\]】]\s*.+$/u.exec(name)
        const character = /^\s*(.{1,80}?)\s+[-—–]\s+.+$/u.exec(name)
        if (creator) addSuggestion(names.creator, creator[1])
        else if (character) addSuggestion(names.character, character[1])
      }
    }
    for (const pkg of coordinator.state.mixedPackageManifest?.packages || []) {
      if (pkg.contentRating !== 'unknown') addSuggestion(names.creator, pkg.suggestedCreator)
    }
  }
  return { creator: [...names.creator], character: [...names.character], tag: [...names.tag] }
})

function addSuggestion(values: Set<string>, raw: string) {
  const value = raw.trim().normalize('NFC')
  if (value && !/[/\\\u0000-\u001f\u007f]/u.test(value) && Array.from(value).length <= 80 && values.size < 8) {
    values.add(value)
  }
}
const reviewConfirmed = ref(false)
const selectionForCommit = () => props.streamlined ? streamlinedSelection.value : getSelectedCandidates()
const pendingReviewCount = computed(() => {
  const selection = selectionForCommit()
  return isCoordDriven.value
    ? coordinator.reviewSelection(selection).count
    : selection.filter(candidate => candidate.contentRating === 'unknown').length
})

function invalidateSourceReview() {
  reviewConfirmed.value = false
  coordinator.revokeSourceReview()
}

watch([
  selectedSet, listCandidates, () => coordinator.state.operationId, () => coordinator.state.sourceToken,
  () => coordinator.state.draftConfirm, () => coordinator.state.groupDraft,
  () => JSON.stringify(coordinator.state.mixedPackagePlans.map(plan => [plan.packageId, plan.enabled, plan.staticMode])),
  () => coordinator.state.mixedPackagingEnabled, selectedCategoryIds,
], invalidateSourceReview, { flush: 'sync' })

function confirmReviewedSelection() {
  if (blocking.value || groupScanBlocking.value || !internalVisible.value || !isCoordDriven.value) return
  reviewConfirmed.value = coordinator.confirmGeneralSourceSelection(selectionForCommit())
}

function skipPendingSelection() {
  const pending = new Set(listCandidates.value.filter(candidate => candidate.contentRating === 'unknown').map(candidate => candidate.absolutePath))
  selectedSet.value = new Set([...selectedSet.value].filter(candidatePath => !pending.has(candidatePath)))
  if (coordinator.reviewSelection([]).pendingDraftIds.length) coordinator.setGroupingEnabled(false)
  invalidateSourceReview()
}

const primaryDisabled = computed(() => {
  if (blocking.value || groupScanBlocking.value) return true
  if ((props.streamlined && showCandidatesView.value || showConfirmView.value) && pendingReviewCount.value && !reviewConfirmed.value) return true
  if (props.streamlined && showCandidatesView.value) return streamlinedSelection.value.length === 0
  if (showCandidatesView.value || showConfirmView.value) return selectedCount.value === 0
  return false
})
const cancelLabel = computed(() => (showSummary.value ? t('common.close') : t('common.cancel')))

// ============================================================================
// Methods
// ============================================================================

/** 将 BatchImportService 的内部 reason 码翻译为本地化文案。不直接泄露原始异常文本。 */
function localizedReason(reason: string): string {
  if (!reason) return t('common.batchImport.reasonUnknown')
  if (reason === 'duplicateInDB') return t('common.batchImport.reasonDuplicateInDB')
  if (reason === 'duplicateInBatch') return t('common.batchImport.reasonDuplicateInBatch')
  if (reason === 'sourceReviewRequired') return t('common.batchImport.pendingSourceReview')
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
  if (!canSelectCandidate(candidate)) return
  const key = candidate.absolutePath
  if (selectedSet.value.has(key)) {
    selectedSet.value.delete(key)
  } else {
    selectedSet.value.add(key)
  }
  selectedSet.value = new Set(selectedSet.value)
}

function toggleSelectAll() {
  const selectable = listCandidates.value.filter(candidate => canSelectCandidate(candidate) && candidate.contentRating !== 'unknown')
  const independentlySelected = getSelectedCandidates().filter(candidate => candidate.contentRating === 'unknown').map(candidate => candidate.absolutePath)
  if (selectable.length > 0 && selectable.every(candidate => selectedSet.value.has(candidate.absolutePath))) {
    selectedSet.value = new Set(independentlySelected)
  } else {
    selectedSet.value = new Set([...independentlySelected, ...selectable.map(candidate => candidate.absolutePath)])
  }
}

watch(
  () => listCandidates.value,
  (next, previous) => {
    if (!internalVisible.value || !isCoordDriven.value || coordinator.state.phase !== 'selecting-candidates') return
    const previousPaths = new Set((previous || []).map(candidate => candidate.absolutePath))
    const nextPaths = new Set(next.map(candidate => candidate.absolutePath))
    const selection = new Set([...selectedSet.value].filter(path => nextPaths.has(path)))
    for (const candidate of next) {
      if (!previousPaths.has(candidate.absolutePath) && isDefaultCandidateSelected(candidate, new Set())) {
        selection.add(candidate.absolutePath)
      }
    }
    selectedSet.value = selection
  },
  { flush: 'sync' },
)

function focusDialogContainer(operationId = coordinator.state.operationId) {
  const focusEpoch = ++localStepFocusEpoch
  const container = dialogContainer.value
  void nextTick(() => {
    if (
      focusEpoch !== localStepFocusEpoch
      || operationId !== coordinator.state.operationId
      || !internalVisible.value
      || !container
      || container !== dialogContainer.value
      || !container.isConnected
    ) return
    container.focus()
  })
}

function moveToLocalStep(step: LocalStep) {
  localStep.value = step
  focusDialogContainer()
}

function getSelectedCandidates(): ImportCandidate[] {
  return listCandidates.value.filter((c) => selectedSet.value.has(c.absolutePath))
}

/** 子步骤前进：候选 → 元数据 → 确认；只有“确认导入”才真正走 coordinator.confirm。 */
function handlePrimaryAction() {
  if (blocking.value || groupScanBlocking.value) return
  if (props.streamlined && showCandidatesView.value) { handleConfirm(); return }
  if (showCandidatesView.value) { moveToLocalStep('metadata'); return }
  if (showMetadataView.value) { moveToLocalStep('confirm'); return }
  if (showConfirmView.value) { handleConfirm() }
}

/** 子步骤返回：确认 → 元数据 → 候选。返回不丢失用户编辑。 */
function handleBack() {
  if (blocking.value) return
  if (showConfirmView.value) { moveToLocalStep('metadata'); return }
  if (showMetadataView.value) { moveToLocalStep('candidates'); return }
}

// ============================================================================
// Dialog lifecycle
// ============================================================================

function handleCancel() {
  if (closeBlocked.value) return
  invalidateSourceReview()
  localStepFocusEpoch += 1
  internalVisible.value = false
  emit('close')
  document.removeEventListener('keydown', handleKeydown)
}

function handleConfirm() {
  if (!internalVisible.value) return
  if (blocking.value) return
  if (localStep.value !== 'confirm' && !(props.streamlined && showCandidatesView.value)) return
  const selected = props.streamlined ? streamlinedSelection.value : getSelectedCandidates()
  if (selected.length === 0) return
  if (pendingReviewCount.value && !reviewConfirmed.value) return
  emit('confirm', selected, [...commonTags.value], [...selectedCategoryIds.value])
  reviewConfirmed.value = false
  focusDialogContainer()
}

/** 扫描失败重试：先释放旧 source（等待 importSourceRelease），成功后再重新 openForResourcePage。 */
async function handleRetryScan() {
  if (props.streamlined && isCoordDriven.value) {
    emit('continue-import')
    return
  }
  if (retrying.value) return
  retrying.value = true
  try {
    if (coordinator.state.smartMode) {
      await coordinator.retrySmartImport()
      return
    }
    const pid = coordinator.state.mgPageId || coordinator.state.targetPageId
    const ctx = coordinator.getRegisteredContext(pid)
    if (!ctx) return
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

function handleOverlayMouseDown(event: MouseEvent) {
  if (event.target === event.currentTarget) {
    handleCancel()
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const target = event.target
  if (target instanceof Element) {
    const nearestDialog = target.closest<HTMLElement>('dialog, [role="dialog"], [role="alertdialog"]')
    if (nearestDialog && nearestDialog !== dialogContainer.value) return
  }
  handleCancel()
}

/** Select candidates only from their own list; editing shortcuts retain browser behavior. */
function handleCandidateKeydown(event: KeyboardEvent) {
  if (!internalVisible.value || !showCandidatesView.value || blocking.value || event.defaultPrevented) return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (target.closest('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return
  const nearestDialog = target.closest<HTMLElement>('dialog, [role="dialog"], [role="alertdialog"]')
  if (nearestDialog && nearestDialog !== dialogContainer.value) return
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    const independentlySelected = getSelectedCandidates().filter(candidate => candidate.contentRating === 'unknown')
    const selectable = listCandidates.value.filter(candidate => canSelectCandidate(candidate) && candidate.contentRating !== 'unknown')
    selectedSet.value = new Set([...independentlySelected, ...selectable].map(candidate => candidate.absolutePath))
  }
}

// Issue 4 fix: full state reset on open
function resetDialogState() {
  localStepFocusEpoch += 1
  onlyNew.value = true
  copyStatus.value = ''
  const duplicatePaths = new Set<string>()
  if (!coordinator.state.smartMode && targetDescriptor.value) {
    const conflicts = preflightImportConflicts(
      listCandidates.value,
      targetDescriptor.value,
      registeredCtx.value ? () => registeredCtx.value!.existingItems.value : undefined,
    )
    for (const conflict of conflicts) {
      if (conflict.code === 'duplicateInDB') duplicatePaths.add(conflict.absolutePath)
    }
  }
  selectedSet.value = new Set(listCandidates.value
    .filter((candidate) => isDefaultCandidateSelected(candidate, duplicatePaths))
    .map((candidate) => candidate.absolutePath))
  searchText.value = ''
  groupByFolder.value = false
  commonTags.value = []
  selectedCategoryIds.value = [...coordinator.state.defaultCategoryIds]
  localStep.value = 'candidates'
}

function isDefaultCandidateSelected(candidate: ImportCandidate, duplicatePaths: Set<string>): boolean {
  const extended = candidate as ImportCandidate & { isNoiseCandidate?: boolean; duplicateInDB?: boolean }
  if (candidate.contentRating === 'unknown' || extended.isNoiseCandidate || extended.duplicateInDB) return false
  if (props.streamlined) return canSelectCandidate(candidate)
  if (coordinator.state.smartMode) return true // Smart scan annotates cross-table duplicates.
  return !duplicatePaths.has(candidate.absolutePath)
}

function canSelectCandidate(candidate: ImportCandidate): boolean {
  if (!props.streamlined || !isCoordDriven.value) return true
  return !isDuplicateCandidate(candidate) && !candidate.warning && !candidate.isNoiseCandidate &&
    (candidateConflictStatuses.value.get(candidate.absolutePath) === 'importable'
      || Boolean(candidate.candidateId && enabledAlbumStillIds.value.has(candidate.candidateId)))
}

function isDuplicateCandidate(candidate: ImportCandidate): boolean {
  const code = candidateConflictStatuses.value.get(candidate.absolutePath)
  return Boolean(candidate.duplicateInDB || code === 'duplicateInDB' || code === 'duplicateInBatch')
}

function applyNewOnly() {
  if (!onlyNew.value) return
  selectedSet.value = new Set(getSelectedCandidates().filter(canSelectCandidate).map(candidate => candidate.absolutePath))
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
      localStepFocusEpoch += 1
      internalVisible.value = false
      invalidateSourceReview()
      document.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true },
)

// The host mounts this dialog while a scan is still running. Initialize the
// selection once when that operation publishes its first ready candidate set.
// The operation guard keeps manual choices through grouping and list refreshes.
watch(
  () => ({
    visible: props.visible,
    operationId: coordinator.state.operationId,
    phase: coordinator.state.phase,
    loading: coordinator.state.loading,
    scanError: coordinator.state.scanError,
    candidates: listCandidates.value,
  }),
  (current) => {
    if (!current.visible || !isCoordDriven.value || current.phase !== 'selecting-candidates' ||
        current.loading || current.scanError || current.candidates.length === 0 ||
        initializedReadyOperationId === current.operationId) return
    initializedReadyOperationId = current.operationId
    resetDialogState()
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  invalidateSourceReview()
  localStepFocusEpoch += 1
  document.removeEventListener('keydown', handleKeydown)
})

defineExpose({
  dialogContainer,
  resetState: resetDialogState,
  _enableGroupByFolder: () => { groupByFolder.value = true },
  goMetadata: () => { localStep.value = 'metadata' },
  goConfirm: () => { localStep.value = 'confirm' },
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

.batch-import__workbench-packages {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs, 4px);
  padding: var(--spacing-sm, 8px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}

.batch-import__workbench-packages > strong {
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.batch-import__workbench-package {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.batch-import__workbench-package > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.batch-import__workbench-package > small {
  color: var(--text-secondary);
  line-height: 1.4;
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
  color: var(--action-accent-fg);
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
}

.batch-import__operation-error {
  margin-bottom: var(--spacing-sm, 8px);
  padding: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  color: var(--status-danger, #b91c1c);
  background: color-mix(in srgb, var(--status-danger, #ef4444) 8%, var(--bg-tertiary));
  border: 1px solid color-mix(in srgb, var(--status-danger, #ef4444) 28%, var(--border-color));
  border-radius: var(--radius-md, 8px);
  font-size: var(--font-size-sm, 13px);
}
</style>
