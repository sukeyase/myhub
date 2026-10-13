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
      <div class="batch-import__body">
        <div class="batch-import__step-context" id="batch-import-step-context">
          <span class="batch-import__step-context-label">{{ t('common.batchImport.selectTargetPage') }}</span>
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
    @close="coordinator.close()"
    @confirm="onSharedBatchImportConfirm"
  />
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import BatchImportDialog from '../BatchImportDialog.vue'
import AppIcon from '../common/AppIcon.vue'
import { useBatchImportCoordinator } from '../../composables/useBatchImportCoordinator'
import { decorateResourcePages } from '../../composables/useCategoryRegistryOverlay'
import type { CategoryRecord } from '../../types/category'
import type { PageConfig } from '../../types/page'
import type { ImportCandidate } from '../../types/batch-import'
import { activateFocusTrap, isolateBackground, getFocusableElements } from '../../utils/modalFocus'

interface Props {
  /** 真实页面配置（App.vue 的 this.pages），宿主据此构造目标页 */
  pages: PageConfig[]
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

// 目标页构造：复用 useCategoryRegistryOverlay 的纯函数装饰，与 App 侧栏资源子菜单同源，
// 禁止在宿主内复制一份漂移的 resourcePages 逻辑。
const resourcePages = computed(() =>
  decorateResourcePages(props.pages.filter((p) => !p.isHidden), props.registryCategories),
)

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

/** 侧边栏/首页入口 → 宿主公开方法：构造目标页并打开 coordinator 目标选择 */
function openBatchImport(): void {
  void coordinator.openFromGlobal(buildBatchImportTargetPages())
}

// ---- 目标页选择与实际导入确认的衔接 ----
function onTargetPageClick(page: { id: string; name: string; resourceTypes: string[] }) {
  void coordinator.onTargetPageSelected({
    pageId: page.id,
    navigateTo: (id: string) => props.navigateTo(id),
  })
}

function onSharedBatchImportConfirm(selectedCandidates: ImportCandidate[], commonTags: string[]) {
  void coordinator.confirm(selectedCandidates, commonTags)
}

// ---- 焦点治理 / phase watcher / ESC（唯一所有权在宿主） ----
const batchImportTargetDialog = ref<HTMLElement | null>(null)
const batchImportPrevFocus = ref<HTMLElement | null>(null)
const batchImportModalCleanup = ref<(() => void) | null>(null)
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

function teardownBatchImportModal() {
  if (batchImportModalCleanup.value) {
    batchImportModalCleanup.value()
    batchImportModalCleanup.value = null
  }
  const previous = batchImportPrevFocus.value
  batchImportPrevFocus.value = null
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

// phase watcher：所有关闭路径（ESC / 遮罩 / 关闭按钮 / 选择目标后的阶段切换）统一清理与焦点恢复。
phaseWatcherStop = watch(
  () => coordinator.state.phase,
  (phase: string, prev: string) => {
    if (phase === 'selecting-target' && prev !== 'selecting-target') {
      batchImportPrevFocus.value = document.activeElement as HTMLElement | null
      nextTick(() => {
        const el = batchImportTargetDialog.value
        const st = coordinator.state
        // 旧异步 nextTick 结果不得污染新状态：必须仍处于 selecting-target 且可见
        if (!el || !st.visible || st.phase !== 'selecting-target') return
        // 快速 打开→关闭→再次打开：先停用可能残留的旧焦点循环/背景隔离
        if (batchImportModalCleanup.value) {
          batchImportModalCleanup.value()
          batchImportModalCleanup.value = null
        }
        batchImportModalCleanup.value = setupBatchImportModal(el)
      })
    } else if (prev === 'selecting-target' && phase !== 'selecting-target') {
      teardownBatchImportModal()
    }
  },
  { immediate: true },
)

onMounted(() => {
  // ESC 治理：document 级监听只对 selecting-target 阶段生效，关闭后焦点恢复由 phase watcher 统一处理。
  batchImportEscHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && coordinator.state.phase === 'selecting-target') {
      coordinator.close()
    }
  }
  document.addEventListener('keydown', batchImportEscHandler)
})

onBeforeUnmount(() => {
  if (batchImportEscHandler) {
    document.removeEventListener('keydown', batchImportEscHandler)
    batchImportEscHandler = null
  }
  if (phaseWatcherStop) {
    phaseWatcherStop()
    phaseWatcherStop = null
  }
  teardownBatchImportModal()
  coordinator.close()
})

defineExpose({
  openBatchImport,
})
</script>
