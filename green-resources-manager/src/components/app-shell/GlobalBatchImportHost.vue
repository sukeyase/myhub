<template>
  <!-- 第21阶段 Round 3：唯一全局批量导入目标分类选择覆盖层（coordinator 驱动，单实例） -->
  <!-- Round 23A-17：宿主迁入 GlobalBatchImportHost.vue，App.vue 只保留挂载与薄层入口转发。 -->
  <div
    v-if="coordinator.state.visible && coordinator.state.phase === 'selecting-target'"
    class="batch-import-overlay"
    @mousedown="coordinator.close()"
  >
    <div
      ref="batchImportTargetDialog"
      class="batch-import-content"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-label="t('nav.batchImport')"
      :aria-describedby="'batch-import-step-context'"
      @mousedown.stop
    >
      <div class="batch-import__header">
        <div class="batch-import__step-badge" aria-hidden="true">
          <span class="batch-import__step-badge-index">1</span>
        </div>
        <h3 class="batch-import__title">{{ t('nav.batchImport') }}</h3>
        <button class="batch-import__close-btn" @click="coordinator.close()" :aria-label="t('common.close')"><AppIcon name="close" decorative size="16" /></button>
      </div>
      <BatchImportWorkflowSteps v-if="!streamlined" :active-step="1" />
      <div v-if="streamlined" class="batch-import__body">
        <div class="global-batch-import__modes" role="group" :aria-label="t('common.batchImport.importMode')">
          <button type="button" class="global-batch-import__smart-button" :aria-pressed="effectiveMode === 'smart'" @click="setMode('smart')">
            {{ t('common.batchImport.autoClassifyLabel') }}
            <small>{{ t('common.batchImport.recommendedMode') }}</small>
          </button>
          <button type="button" class="global-batch-import__smart-button" :aria-pressed="effectiveMode !== 'smart'"
            :disabled="!modeChoices.length" @click="selectFixedMode">
            {{ t('common.batchImport.fixedCategory') }}
          </button>
        </div>
        <label v-if="effectiveMode !== 'smart'" class="global-batch-import__mode">
          {{ t('common.batchImport.selectTargetPage') }}
          <select :value="effectiveMode" @change="setMode(($event.target as HTMLSelectElement).value)">
            <optgroup :label="t('common.batchImport.fixedCategory')">
              <option v-for="choice in modeChoices" :key="choice.id" :value="choice.id">{{ choice.name }}</option>
            </optgroup>
          </select>
        </label>
        <div
          class="global-batch-import__drop-zone global-batch-import__drop-zone--large"
          role="region"
          :aria-label="t('common.batchImport.autoClassifyDropHint')"
          @dragenter="onExternalFileDragOver"
          @dragover="onExternalFileDragOver"
          @drop="onExternalFileDrop"
        >
          <AppIcon name="folder" decorative size="26" />
          <span id="batch-import-step-context">{{ t('common.batchImport.autoClassifyDropHint') }}</span>
          <div class="global-batch-import__smart-actions">
            <button type="button" class="global-batch-import__smart-button global-batch-import__choose-folder" @click="openSource('folder')">
              <AppIcon name="folder" decorative size="16" />{{ t('common.batchImport.chooseImportFolder') }}
            </button>
            <button type="button" class="global-batch-import__smart-button global-batch-import__choose-files" @click="openSource('files')">
              <AppIcon name="file" decorative size="16" />{{ t('common.batchImport.chooseImportFiles') }}
            </button>
          </div>
        </div>
        <p v-if="dropError" class="global-batch-import__drop-error" role="alert">{{ dropError }}</p>
        <div v-if="!disguised && recentSources.length" class="global-batch-import__recent">
          <h4>{{ t('common.batchImport.recentFolders') }}</h4>
          <div class="global-batch-import__recent-chips">
            <button v-for="source in recentSources" :key="source.id" type="button" class="global-batch-import__smart-button"
              :title="source.label" @click="openSource('recent', undefined, source.id)">
              <AppIcon name="folder" decorative size="16" /><span>{{ source.label }}</span>
            </button>
          </div>
        </div>
      </div>
      <div v-else class="batch-import__body">
        <div class="batch-import__step-context" id="batch-import-step-context">
          <span class="batch-import__step-context-label">{{ t('common.batchImport.selectTargetPage') }}</span>
        </div>
        <div class="global-batch-import__smart-actions">
          <button type="button" class="global-batch-import__smart-button" @click="openSmartImport('files')">
            <AppIcon name="file" decorative size="16" />
            <span>{{ t('common.batchImport.autoClassifyFiles') }}</span>
          </button>
          <button type="button" class="global-batch-import__smart-button" @click="openSmartImport('folder')">
            <AppIcon name="folder" decorative size="16" />
            <span>{{ t('common.batchImport.autoClassifyFolder') }}</span>
          </button>
        </div>
        <div
          class="global-batch-import__drop-zone"
          role="region"
          :aria-label="t('common.batchImport.autoClassifyDropHint')"
          @dragenter="onExternalFileDragOver"
          @dragover="onExternalFileDragOver"
          @drop="onExternalFileDrop"
        >
          <AppIcon name="file" decorative size="16" />
          <span>{{ t('common.batchImport.autoClassifyDropHint') }}</span>
        </div>
        <p v-if="dropError" class="global-batch-import__drop-error" role="alert">{{ dropError }}</p>
        <div class="global-batch-import__source-switch" role="group" :aria-label="t('common.batchImport.sourceChoice')">
          <button
            type="button"
            :class="{ 'is-active': targetSource === 'folder' }"
            :aria-pressed="targetSource === 'folder'"
            @click="targetSource = 'folder'"
          >{{ t('common.batchImport.chooseFolder') }}</button>
          <button
            type="button"
            :class="{ 'is-active': targetSource === 'files' }"
            :aria-pressed="targetSource === 'files'"
            @click="targetSource = 'files'"
          >{{ t('common.batchImport.chooseFiles') }}</button>
        </div>
        <div class="target-page-list">
          <div
            v-for="page in coordinator.state.availablePages"
            :key="page.id"
            class="target-page-item"
            role="button"
            tabindex="0"
            @click="onTargetPageClick(page)"
            @keydown.enter.self="onTargetPageClick(page)"
            @keydown.space.self.prevent="onTargetPageClick(page)"
          >
            <span class="target-page-icon"><AppIcon :name="page.icon" decorative size="18" /></span>
            <span class="target-page-name">{{ page.name }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
  <!-- 所有入口共用同一个 BatchImportDialog（扫描/候选/导入/摘要阶段） -->
  <!-- 批量导入仍是独立、居中的覆盖层流程，不能塞入右侧详情栏，也不能变成普通页面。 -->
  <BatchImportDialog
    v-if="coordinator.state.phase !== 'idle' && coordinator.state.phase !== 'selecting-target'"
    ref="sharedBatchImportDialog"
    :visible="coordinator.state.visible"
    :candidates="coordinator.state.candidates"
    :root-path="coordinator.state.rootPath"
    :loading="coordinator.state.loading"
    :show-summary="coordinator.state.showSummary"
    :summary="coordinator.state.summary"
    :target-folder-context="coordinator.state.targetFolderContext"
    :mg-page-id="coordinator.state.mgPageId"
    :target-name="currentTargetName"
    :streamlined="streamlined"
    :scan-discovered="coordinator.state.scanDiscovered"
    :result-creator-names="resultCreatorCategories.map(category => category.displayName)"
    :result-creator-linking="coordinator.state.resultCreatorLinking"
    :result-creator-status="creatorLinkStatus"
    @link-result-creator="linkResultCreator"
    @continue-import="continueImport"
    @view-import-result="viewImportResult"
    @close="coordinator.close()"
    @confirm="onSharedBatchImportConfirm"
  />
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchImportDialog from '../BatchImportDialog.vue'
import BatchImportWorkflowSteps from '../batch-import/BatchImportWorkflowSteps.vue'
import AppIcon from '../common/AppIcon.vue'
import { useBatchImportCoordinator } from '../../composables/useBatchImportCoordinator'
import { decorateResourcePages } from '../../composables/useCategoryRegistryOverlay'
import type { CategoryRecord } from '../../types/category'
import type { PageConfig } from '../../types/page'
import type { ImportCandidate } from '../../types/batch-import'
import { activateFocusTrap, isolateBackground, getFocusableElements } from '../../utils/modalFocus'
import type { RouteLocationRaw } from 'vue-router'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { onRendererEvent } from '../../services/rendererEventBus'
import { buildResourceDeepLink } from '../../utils/searchResultActions'
import { batchImportResourceTypeLabel } from '../../utils/batchImportDisplay'

interface Props {
  /** 真实页面配置（App.vue 的 this.pages），宿主据此构造目标页 */
  pages: PageConfig[]
  streamlined?: boolean
  restartImport?: () => void
  navigateResult?: (location: RouteLocationRaw) => Promise<void>
  /** 分类注册表 overlay（null=未加载/失败，回退 pageConfig 原样） */
  registryCategories: CategoryRecord[] | null
  /** 目标页选择后的导航回调（薄层转发，不复制第二套导航分发） */
  navigateTo: (id: string) => void | Promise<void>
}

const props = withDefaults(defineProps<Props>(), {
  registryCategories: null,
})

const emit = defineEmits<{
  // 预留：宿主不主动上抛业务判断；仅在需要时扩展。
}>()

const { t } = useI18n()

// 唯一状态机：直接复用 useBatchImportCoordinator 单例，不创建第二套状态机。
const coordinator = useBatchImportCoordinator()
const targetSource = ref<'folder' | 'files'>('folder')
const dropError = ref('')

// 目标页构造：复用 useCategoryRegistryOverlay 的纯函数装饰，与 App 侧栏资源子菜单同源，
// 禁止在宿主内复制一份漂移的 resourcePages 逻辑。
const resourcePages = computed(() =>
  decorateResourcePages(props.pages.filter((p) => !p.isHidden), props.registryCategories).map((page) => {
    const currentName = currentPageName(page.id)
    if (currentName) return { ...page, name: currentName }
    const pageConfig = props.pages.find((item) => item.id === page.id)
    return { ...page, name: pageConfig ? batchImportResourceTypeLabel(pageConfig.type, t) : '—' }
  }),
)

function currentPageName(pageId: string): string {
  const registryName = props.registryCategories?.find(
    (category) => category.kind === 'system' && category.id === pageId,
  )?.displayName
  if (typeof registryName === 'string' && registryName.trim()) return registryName
  const pageName = props.pages.find((page) => page.id === pageId)?.name
  return typeof pageName === 'string' && pageName.trim() ? pageName : ''
}

const currentTargetName = computed(() => {
  const targetPageId = coordinator.state.targetPageId
  if (!targetPageId) return props.registryCategories?.find(category => category.id === coordinator.state.defaultCategoryIds[0])?.displayName || ''
  const currentName = currentPageName(targetPageId)
  if (currentName) return currentName
  const page = props.pages.find((item) => item.id === targetPageId)
  if (page) return batchImportResourceTypeLabel(page.type, t)
  const context = coordinator.getRegisteredContext(coordinator.state.mgPageId || targetPageId)
  return context ? batchImportResourceTypeLabel(context.resourceType, t) : '—'
})

// ---- 与 App.vue 原逻辑一致的目标页构造 ----
function buildBatchImportTargetPages(): Array<{ id: string; name: string; icon: string; resourceTypes: string[] }> {
  const configById = new Map<string, PageConfig>()
  for (const pc of props.pages) {
    if (!pc.isHidden) configById.set(pc.id, pc)
  }
  return resourcePages.value
    .filter((p) => configById.has(p.id))
    .map((p) => {
      const pc = configById.get(p.id)
      return {
        id: pc!.id,
        name: p.name,
        icon: p.icon,
        resourceTypes: [pc!.type],
      }
    })
}

type RecentSource = { id: string; label: string }
type ImportPreferencesApi = {
  importListRecentSources?: () => Promise<RecentSource[]>
  importGetPreferredMode?: () => Promise<string | null>
  importSetPreferredMode?: (mode: string) => Promise<unknown>
}

const disguised = ref(isDisguiseModeEnabled())
const recentSources = ref<RecentSource[]>([])
const preferredMode = ref('smart')
const lastFixedMode = ref('')
const modeChoices = computed(() => [
  ...coordinator.state.availablePages,
  ...(props.registryCategories ?? []).filter(category => category.kind === 'custom' && !category.isHidden)
    .map(category => ({ id: category.id, name: category.displayName, resourceTypes: [] as string[] })),
])
const effectiveMode = computed(() => modeChoices.value.some(choice => choice.id === preferredMode.value)
  ? preferredMode.value : 'smart')
let historyGeneration = 0
let preferenceGeneration = 0

function importPreferences(): ImportPreferencesApi | undefined {
  return window.electronAPI as ImportPreferencesApi | undefined
}

function refreshRecentSources() {
  const generation = ++historyGeneration
  recentSources.value = []
  if (disguised.value || isDisguiseModeEnabled()) return
  void importPreferences()?.importListRecentSources?.().then(sources => {
    if (generation !== historyGeneration || disguised.value || isDisguiseModeEnabled() ||
        coordinator.state.phase !== 'selecting-target') return
    recentSources.value = sources.slice(0, 5)
  }).catch(() => {})
}

function setMode(mode: string) {
  if (mode !== 'smart' && !modeChoices.value.some(choice => choice.id === mode)) return
  if (mode === preferredMode.value) return
  if (mode !== 'smart') lastFixedMode.value = mode
  else if (effectiveMode.value !== 'smart') lastFixedMode.value = effectiveMode.value
  preferenceGeneration += 1
  preferredMode.value = mode
  void importPreferences()?.importSetPreferredMode?.(mode).catch(() => {})
}

function selectFixedMode() {
  if (effectiveMode.value !== 'smart') return
  const remembered = modeChoices.value.find(choice => choice.id === lastFixedMode.value)
  const category = remembered || modeChoices.value[0]
  if (category) setMode(category.id)
}

function openSource(source: 'files' | 'folder' | 'drop' | 'recent', paths?: string[], recentRootId?: string) {
  if (source === 'recent' && (disguised.value || isDisguiseModeEnabled())) return
  if (coordinator.state.phase !== 'selecting-target') return
  dropError.value = ''
  const choice = modeChoices.value.find(item => item.id === effectiveMode.value)
  const resourceType = choice?.resourceTypes[0]
  const custom = choice && !resourceType ? props.registryCategories?.find(item => item.id === choice.id && item.kind === 'custom') : undefined
  void coordinator.openSmartImport({
    source, paths, recentRootId, fromGlobalChooser: true,
    ...(choice && resourceType ? { fixedTarget: { pageId: choice.id, resourceType } } : {}),
    ...(custom ? { categoryId: custom.id, allowedResourceTypes: custom.allowedResourceTypes } : {}),
  })
}

function isImportIdle() {
  return coordinator.state.phase === 'idle'
}

const normalizeCreatorName = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase()
const resultCreatorCategories = computed(() => {
  const names = new Set(coordinator.state.resultCreatorNames.map(normalizeCreatorName))
  return (props.registryCategories ?? []).filter(category =>
    category.kind === 'custom' && !category.isHidden && names.has(normalizeCreatorName(category.displayName)),
  )
})
const creatorLinkStatus = computed(() => {
  const status = coordinator.state.resultCreatorStatus
  return status ? t(status === 'success' ? 'common.batchImport.categoryLinkSucceeded' : 'common.batchImport.categoryLinkFailed', { count: coordinator.state.categoryLinkResult?.addedCount || 0 }) : ''
})
function linkResultCreator(name: string) {
  if (disguised.value || isDisguiseModeEnabled()) return
  const category = resultCreatorCategories.value.find(item => item.displayName === name)
  const creator = coordinator.state.resultCreatorNames.find(item => normalizeCreatorName(item) === normalizeCreatorName(name))
  if (category && creator) void coordinator.linkResultCreatorCategory(category.id, creator)
}

function continueImport() {
  if (coordinator.state.phase !== 'summary' && !coordinator.state.scanError) return
  if (props.restartImport) {
    props.restartImport()
    return
  }
  coordinator.close()
  if (isImportIdle()) openBatchImport()
}

async function viewImportResult() {
  if (disguised.value || isDisguiseModeEnabled() || !props.navigateResult) return
  const summary = coordinator.state.summary
  const groupId = summary?.groupIds?.[0]
  const item = summary?.items.find(row => row.status === 'success' && row.pageId && row.resourceType && row.resourceId)
  const location = groupId ? { name: 'collections', query: { groupId } }
    : item?.pageId && item.resourceType && item.resourceId
      ? buildResourceDeepLink({ pageId: item.pageId, resourceType: item.resourceType, resourceId: item.resourceId })
      : null
  if (!location) return
  const navigation = props.navigateResult(location)
  coordinator.close()
  await navigation
}

let stopDisguiseListener: (() => void) | undefined

/** 侧边栏/首页入口与 Collections 快捷入口复用唯一 coordinator。 */
function openBatchImport(entry: 'targets' | 'smart-folder' = 'targets'): void {
  if (entry === 'smart-folder' && !props.streamlined) {
    openSmartImport('folder')
    return
  }
  targetSource.value = 'folder'
  const generation = ++preferenceGeneration
  void coordinator.openFromGlobal(buildBatchImportTargetPages()).then(opened => {
    if (!opened || !props.streamlined) return
    refreshRecentSources()
    void importPreferences()?.importGetPreferredMode?.().then(mode => {
      if (generation === preferenceGeneration && coordinator.state.phase === 'selecting-target') preferredMode.value = mode || 'smart'
    }).catch(() => {})
  })
}

function openSmartImport(source: 'files' | 'folder'): void {
  dropError.value = ''
  void coordinator.openSmartImport({ source })
}

function isExternalFileDrag(event: DragEvent): boolean {
  const transfer = event.dataTransfer
  return Boolean(transfer && (
    transfer.files?.length > 0 || Array.from(transfer.types || []).includes('Files')
  ))
}

function onExternalFileDragOver(event: DragEvent): void {
  if (!isExternalFileDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onExternalFileDrop(event: DragEvent): void {
  const transfer = event.dataTransfer
  if (!transfer || transfer.files.length === 0) return
  event.preventDefault()
  event.stopPropagation()
  const api = window.electronAPI
  if (!api || typeof api.getPathForFile !== 'function') {
    dropError.value = t('common.batchImport.autoClassifyDropUnavailable')
    return
  }
  const paths: string[] = []
  for (const file of Array.from(transfer.files)) {
    try {
      const nativePath = api.getPathForFile(file)
      if (typeof nativePath === 'string' && nativePath.trim()) paths.push(nativePath)
    } catch { /* Ignore individual files without a native selection path. */ }
  }
  if (paths.length === 0) {
    dropError.value = t('common.batchImport.autoClassifyDropUnavailable')
    return
  }
  dropError.value = ''
  if (props.streamlined) void openSource('drop', paths)
  else void coordinator.openSmartImport({ source: 'drop', paths })
}

// ---- 目标页选择与实际导入确认的衔接 ----
function onTargetPageClick(page: { id: string; name: string; resourceTypes: string[] }) {
  void coordinator.onTargetPageSelected({
    pageId: page.id,
    navigateTo: (id: string) => props.navigateTo(id),
    source: targetSource.value,
  })
}

function onSharedBatchImportConfirm(selectedCandidates: ImportCandidate[], commonTags: string[], categoryIds: string[]) {
  void coordinator.confirm(selectedCandidates, commonTags, categoryIds)
}

// ---- 焦点治理 / phase watcher / ESC（唯一所有权在宿主） ----
const batchImportTargetDialog = ref<HTMLElement | null>(null)
const sharedBatchImportDialog = ref<InstanceType<typeof BatchImportDialog> | null>(null)
const batchImportPrevFocus = ref<HTMLElement | null>(null)
const batchImportModalCleanup = ref<(() => void) | null>(null)
const batchImportActiveModal = ref<HTMLElement | null>(null)
let batchImportFocusOperationId: number | null = null
let batchImportFocusEpoch = 0
let batchImportEscHandler: ((event: KeyboardEvent) => void) | null = null
let phaseWatcherStop: (() => void) | null = null

function isolateBatchImportBackground(modalElement: HTMLElement): () => void {
  const appRoot = document.getElementById('app')
  if (!appRoot || !appRoot.contains(modalElement)) return () => {}

  const teardowns: Array<() => void> = []
  let ancestor = modalElement.parentElement
  while (ancestor) {
    teardowns.push(isolateBackground({ modalElement, root: ancestor }))
    if (ancestor === appRoot) break
    ancestor = ancestor.parentElement
  }

  return () => {
    for (let index = teardowns.length - 1; index >= 0; index -= 1) {
      teardowns[index]()
    }
  }
}

function setupBatchImportModal(el: HTMLElement): () => void {
  const teardownTrap = activateFocusTrap({ container: el, initialFocus: el })
  const teardownIsolation = isolateBatchImportBackground(el)
  let done = false
  return () => {
    if (done) return
    done = true
    teardownTrap()
    teardownIsolation()
  }
}

function teardownBatchImportScope() {
  if (batchImportModalCleanup.value) {
    batchImportModalCleanup.value()
    batchImportModalCleanup.value = null
  }
  batchImportActiveModal.value = null
}

function restoreBatchImportFocusSession() {
  batchImportFocusEpoch += 1
  const hadSession = batchImportFocusOperationId !== null
  teardownBatchImportScope()
  batchImportFocusOperationId = null
  const previous = batchImportPrevFocus.value
  batchImportPrevFocus.value = null
  if (!hadSession) return
  if (previous && previous.isConnected) {
    try { previous.focus(); return } catch { /* 忽略 */ }
  }
  const main = document.querySelector<HTMLElement>('main.grm-desktop-frame__main')
  if (main && main.isConnected) {
    try {
      const first = getFocusableElements(main)[0]
      if (first) first.focus()
      else main.focus()
    } catch { /* 忽略 */ }
  }
}

function getCurrentBatchImportModal(): HTMLElement | null {
  if (coordinator.state.phase === 'selecting-target') return batchImportTargetDialog.value
  return sharedBatchImportDialog.value?.dialogContainer ?? null
}

function isNestedDialogEvent(event: KeyboardEvent, outerDialog: HTMLElement | null): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const nearestDialog = target.closest<HTMLElement>('dialog, [role="dialog"], [role="alertdialog"]')
  return !!nearestDialog && nearestDialog !== outerDialog
}

// Host 是整个导入会话唯一的 focus/isolation owner；换容器只移交 scope，不恢复 opener。
phaseWatcherStop = watch(
  // 容器可能晚于同步 phase 变化挂载；把实际模板 ref 纳入同一 watcher，
  // ref 就绪时由唯一 owner 重评估，不依赖额外轮询或第二套焦点治理。
  () => [
    coordinator.state.phase,
    coordinator.state.visible,
    coordinator.state.operationId,
    batchImportTargetDialog.value,
    sharedBatchImportDialog.value?.dialogContainer ?? null,
  ] as const,
  ([phase, visible, operationId]) => {
    if (phase === 'idle' || !visible) {
      restoreBatchImportFocusSession()
      return
    }

    if (batchImportFocusOperationId !== operationId) {
      teardownBatchImportScope()
      batchImportPrevFocus.value = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      batchImportFocusOperationId = operationId
    }

    const epoch = ++batchImportFocusEpoch
    void nextTick(() => {
      const current = coordinator.state
      if (
        epoch !== batchImportFocusEpoch
        || current.phase === 'idle'
        || !current.visible
        || current.operationId !== operationId
        || batchImportFocusOperationId !== operationId
      ) return

      const modal = getCurrentBatchImportModal()
      if (!modal || !modal.isConnected || batchImportActiveModal.value === modal) return

      teardownBatchImportScope()
      batchImportActiveModal.value = modal
      batchImportModalCleanup.value = setupBatchImportModal(modal)
    })
  },
  { immediate: true, flush: 'sync' },
)

onMounted(() => {
  stopDisguiseListener = onRendererEvent('disguise-mode-changed', ({ enabled }) => {
    disguised.value = enabled
    if (coordinator.state.phase === 'selecting-target') refreshRecentSources()
    else recentSources.value = []
  })
  // ESC 治理：document 级监听只对 selecting-target 阶段生效，关闭后焦点恢复由 phase watcher 统一处理。
  batchImportEscHandler = (event: KeyboardEvent) => {
    if (
      event.key === 'Escape'
      && !event.defaultPrevented
      && coordinator.state.phase === 'selecting-target'
      && !isNestedDialogEvent(event, batchImportTargetDialog.value)
    ) {
      coordinator.close()
    }
  }
  document.addEventListener('keydown', batchImportEscHandler)
})

onBeforeUnmount(() => {
  stopDisguiseListener?.()
  historyGeneration += 1
  preferenceGeneration += 1
  if (batchImportEscHandler) {
    document.removeEventListener('keydown', batchImportEscHandler)
    batchImportEscHandler = null
  }
  if (phaseWatcherStop) {
    phaseWatcherStop()
    phaseWatcherStop = null
  }
  restoreBatchImportFocusSession()
  coordinator.close()
})

defineExpose({
  openBatchImport,
})
</script>

<style scoped>
.global-batch-import__smart-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--spacing-sm, 8px);
  margin-bottom: var(--spacing-md, 12px);
}
.global-batch-import__smart-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 40px;
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 38%, var(--border-color));
  border-radius: var(--radius-md, 8px);
  background: color-mix(in srgb, var(--color-primary) 7%, var(--bg-tertiary));
  color: var(--text-primary);
  cursor: pointer;
}
.global-batch-import__smart-button:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, var(--bg-tertiary));
}
.global-batch-import__drop-zone {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm, 8px);
  min-height: 42px;
  margin: 0 0 var(--spacing-md, 12px);
  padding: 7px 10px;
  border: 1px dashed color-mix(in srgb, var(--color-primary) 45%, var(--border-color));
  border-radius: var(--radius-md, 8px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 13px);
}
.global-batch-import__drop-error {
  margin: calc(var(--spacing-sm, 8px) * -1) 0 var(--spacing-md, 12px);
  color: var(--status-danger, #b91c1c);
  font-size: var(--font-size-sm, 13px);
}
.global-batch-import__source-switch {
  display: flex;
  gap: 6px;
  margin-bottom: var(--spacing-md, 12px);
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
  background: var(--bg-tertiary);
}
.global-batch-import__source-switch button {
  flex: 1 1 0;
  min-height: 34px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 5px);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.global-batch-import__source-switch button.is-active {
  color: var(--text-primary);
  border-color: var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-sm, 0 1px 2px rgba(0, 0, 0, .08));
}
.global-batch-import__drop-zone--large {
  flex-direction: column;
  gap: 16px;
  min-height: 180px;
  padding: 20px;
}
.global-batch-import__drop-zone--large .global-batch-import__smart-actions,
.global-batch-import__modes,
.global-batch-import__recent-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 8px);
}
.global-batch-import__drop-zone--large .global-batch-import__smart-actions { justify-content: center; margin: 0; }
.global-batch-import__choose-folder, .global-batch-import__choose-files,
.global-batch-import__modes button, .global-batch-import__recent button { min-height: 44px; }
.global-batch-import__choose-folder {
  padding-inline: 20px;
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 24%, var(--bg-card));
  font-weight: 650;
}
.global-batch-import__choose-folder:hover { background: color-mix(in srgb, var(--color-primary) 32%, var(--bg-card)); }
.global-batch-import__choose-files { border-color: var(--border-color); background: var(--bg-card); }
.global-batch-import__modes { margin-block-end: var(--spacing-md, 12px); }
.global-batch-import__modes button, .global-batch-import__recent button { border-radius: var(--radius-pill, 999px); }
.global-batch-import__modes button[aria-pressed='true'] {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 17%, var(--bg-card));
  font-weight: 650;
}
.global-batch-import__modes small { color: var(--text-secondary); font-weight: 400; }
.global-batch-import__modes button:disabled { opacity: .55; cursor: default; }
.global-batch-import__mode {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm, 8px);
  margin-block-end: var(--spacing-md, 12px);
}
.global-batch-import__mode select {
  flex: 1;
  min-width: 0;
  padding: 8px;
  min-height: 44px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
  color: var(--text-primary);
  background: var(--bg-card);
}
.global-batch-import__recent {
  margin-top: 16px;
  display: grid;
  gap: 6px;
}
.global-batch-import__recent h4 { margin: 0; }
.global-batch-import__recent button { justify-content: start; min-width: 0; max-width: min(100%, 18rem); }
.global-batch-import__recent button span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
