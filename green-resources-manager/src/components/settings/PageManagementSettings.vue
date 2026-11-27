<template>
  <div class="page-management-settings">
    <section class="page-management__section" aria-labelledby="page-management-title">
      <header class="page-management__header">
        <div class="page-management__heading">
          <h3 id="page-management-title" class="page-management__title">页面管理</h3>
          <p class="page-management__description">
            管理侧边栏显示的页面，可以排序或隐藏不需要的页面。
          </p>
        </div>

        <button
          class="page-management__directory"
          type="button"
          aria-label="打开配置目录"
          title="打开配置目录"
          @click="openConfigDirectory"
          :disabled="exitFrozen"
        >
          <AppIcon name="folder" decorative size="16" />
          <span>打开配置目录</span>
        </button>
      </header>

      <div class="pages-list page-management__list" :class="{ 'is-dragging': isDragging }">
        <p v-if="previewPages.length === 0" class="page-management__empty" role="status">
          暂无可管理的页面
        </p>
        <div
          v-for="(page, index) in previewPages"
          :key="page.id"
          class="page-item page-management__item"
          :class="{
            'is-hidden': page.isHidden,
            'page-management__item--hidden': page.isHidden,
            dragging: draggingId === page.id,
            'page-management__item--dragging': draggingId === page.id
          }"
          @dragover.prevent="onDragOver($event, index)"
          @drop.prevent="onDrop($event, index)"
        >
          <div
            class="page-drag-handle page-management__drag-handle"
            :draggable="!exitFrozen"
            title="拖拽排序"
            @dragstart.stop="onDragStart($event, index)"
            @dragend.stop="onDragEnd"
          >
            ⋮⋮
          </div>
          <div class="page-icon page-management__icon">
            <AppIcon :name="resolveIconKey(page.icon)" decorative size="20" />
          </div>
          <div class="page-info page-management__info">
            <div class="page-name page-management__name" :title="page.name">
              <span class="page-management__label">{{ page.name }}</span>
              <span v-if="page.isDefault" class="page-management__badge page-management__badge--system">
                系统
              </span>
              <span v-if="page.isHidden" class="page-management__badge page-management__badge--hidden">
                已隐藏
              </span>
            </div>
            <div class="page-type page-management__type">{{ getTypeName(page.type) }}</div>
          </div>

          <div class="page-actions page-management__actions">
            <button
              class="page-management__action"
              type="button"
              aria-label="上移页面"
              title="上移页面"
              @click="moveUp(getActualIndex(page.id))"
              :disabled="exitFrozen || getActualIndex(page.id) === 0"
            >
              <AppIcon name="chevron-up" decorative size="16" />
            </button>
            <button
              class="page-management__action"
              type="button"
              aria-label="下移页面"
              title="下移页面"
              @click="moveDown(getActualIndex(page.id))"
              :disabled="exitFrozen || getActualIndex(page.id) === pages.length - 1"
            >
              <AppIcon name="chevron-down" decorative size="16" />
            </button>
            <button
              class="page-management__action"
              type="button"
              :aria-label="page.isHidden ? '显示页面' : '隐藏页面'"
              :title="page.isHidden ? '显示页面' : '隐藏页面'"
              @click="toggleVisibility(page)"
              :disabled="exitFrozen"
            >
              <AppIcon name="eye" decorative size="16" />
            </button>
            <button
              class="page-management__action"
              type="button"
              aria-label="编辑页面"
              title="编辑页面"
              @click="editPage(page)"
              :disabled="exitFrozen"
            >
              <AppIcon name="edit" decorative size="16" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <PageConfigEditor
      ref="editorRef"
      :visible="showEditor"
      :page-id="editingPageId"
      @close="handleEditorClose"
      @save="handleEditorSave"
    />
  </div>
</template>

<script lang="ts">
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import pageConfigManager from '../../utils/PageConfigManager'
import alertService from '../../utils/AlertService.ts'
import { PageConfig } from '../../types/page'
import PageConfigEditor from '../PageConfigEditor.vue'

type ExitResult = { ok: true } | { ok: false; code: string }

interface PageConfigEditorExitApi {
  prepareExit(id: string): Promise<ExitResult>
  commitExit(id: string): Promise<ExitResult>
  abortExit(id: string): ExitResult
}

interface EditorOwner {
  child: object
  pageId: string
  visible: boolean
}

interface ExitCapableEditorOwner extends EditorOwner {
  child: PageConfigEditorExitApi
}

type ExitPhase = 'preparing' | 'ready' | 'committing'

interface ExitAttempt {
  id: string
  owner: ExitCapableEditorOwner
  phase: ExitPhase
  cancelled: boolean
  preparePromise: Promise<ExitResult>
  commitPromise: Promise<ExitResult> | null
}

const TYPE_NAME_MAP: Record<string, string> = {
  Game: '游戏',
  Software: '软件',
  Image: '图片',
  SingleImage: '单图',
  Video: '电影',
  Anime: '番剧',
  Novel: '小说',
  Audio: '音频',
  Website: '网站',
  Other: '其它'
}

const successResult = (): ExitResult => ({ ok: true })
const failureResult = (code: string): ExitResult => ({ ok: false, code })

const isExitResult = (value: unknown): value is ExitResult => {
  if (typeof value !== 'object' || value === null || !('ok' in value)) return false
  if (value.ok === true) return true
  return value.ok === false && 'code' in value && typeof value.code === 'string'
}

const normalizeExitResult = (value: unknown): ExitResult | null => {
  if (!isExitResult(value)) return null
  return value.ok === true ? successResult() : failureResult(value.code)
}

const isExitApi = (value: unknown): value is PageConfigEditorExitApi => {
  if (typeof value !== 'object' || value === null) return false
  return (
    'prepareExit' in value && typeof value.prepareExit === 'function' &&
    'commitExit' in value && typeof value.commitExit === 'function' &&
    'abortExit' in value && typeof value.abortExit === 'function'
  )
}

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> => {
  return (
    typeof value === 'object' && value !== null &&
    'then' in value && typeof value.then === 'function'
  )
}

const isValidExitId = (id: unknown): id is string => {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id
}

export default defineComponent({
  name: 'PageManagementSettings',
  components: { PageConfigEditor, AppIcon },
  emits: ['pages-updated'],
  setup(_, { emit, expose }) {
    const pages = ref<PageConfig[]>([])
    const isDragging = ref(false)
    const draggedIndex = ref<number | null>(null)
    const dragTargetIndex = ref<number | null>(null)
    const draggingId = ref<string | null>(null)
    const showEditor = ref(false)
    const editingPageId = ref<string>('')
    const editorRef = ref<PageConfigEditorExitApi | null>(null)
    const activeExitAttempt = shallowRef<ExitAttempt | null>(null)
    const ended = ref(false)
    const exitFrozen = computed(() => ended.value || activeExitAttempt.value !== null)
    const pendingOrderWrites = new Set<Promise<ExitResult>>()
    const pendingEditorReloads = new Set<Promise<ExitResult>>()
    const retiredExitIds = new Set<string>()
    let alive = true
    let orderFailureVersion = 0
    let orderSaveFailed = false
    let editorReloadFailureVersion = 0
    let editorReloadFailed = false

    const canAdmitCommands = () => alive && !ended.value && activeExitAttempt.value === null

    const captureEditorOwner = (): EditorOwner | null => {
      const child: unknown = editorRef.value
      if (typeof child !== 'object' || child === null) return null
      return {
        child,
        pageId: editingPageId.value,
        visible: showEditor.value
      }
    }

    const captureExitCapableEditorOwner = (): ExitCapableEditorOwner | null => {
      const owner = captureEditorOwner()
      if (!owner || !isExitApi(owner.child)) return null
      return { ...owner, child: owner.child }
    }

    const isCurrentEditorOwner = (owner: EditorOwner) => {
      return (
        alive &&
        editorRef.value === owner.child &&
        editingPageId.value === owner.pageId &&
        showEditor.value === owner.visible
      )
    }

    const loadPages = async (owner?: EditorOwner): Promise<boolean> => {
      if (!alive || ended.value || (owner && !isCurrentEditorOwner(owner))) return false
      try {
        const loadedPages = await pageConfigManager.getPages()
        if (!alive || ended.value || (owner && !isCurrentEditorOwner(owner))) return false
        pages.value = loadedPages
        return true
      } catch (error) {
        console.error('加载页面失败:', error)
        return false
      }
    }

    onMounted(() => {
      void loadPages()
    })

    const getTypeName = (type: string) => TYPE_NAME_MAP[type] || type

    const previewPages = computed(() => {
      if (draggedIndex.value === null) {
        return pages.value
      }
      const clone = [...pages.value]
      const [draggedItem] = clone.splice(draggedIndex.value, 1)
      const targetIndex = Math.max(0, Math.min(clone.length, dragTargetIndex.value ?? clone.length))
      clone.splice(targetIndex, 0, draggedItem)
      return clone
    })

    const getActualIndex = (pageId: string) => pages.value.findIndex(p => p.id === pageId)

    const trackPending = (
      pending: Set<Promise<ExitResult>>,
      operation: Promise<ExitResult>
    ): Promise<ExitResult> => {
      pending.add(operation)
      void operation.then(
        () => pending.delete(operation),
        () => pending.delete(operation)
      )
      return operation
    }

    const persistOrder = (newPages: PageConfig[]): Promise<ExitResult> => {
      if (!canAdmitCommands()) return Promise.resolve(failureResult('EXIT_ATTEMPT_BUSY'))
      pages.value = newPages
      const failureVersionAtStart = orderFailureVersion
      const operation = (async (): Promise<ExitResult> => {
        try {
          const saved = await pageConfigManager.savePageOrder(newPages)
          if (saved !== true) throw new Error('保存失败')
          if (orderFailureVersion === failureVersionAtStart) orderSaveFailed = false
          if (alive && !ended.value) emit('pages-updated')
          return successResult()
        } catch (error) {
          orderFailureVersion += 1
          orderSaveFailed = true
          console.error('排序失败:', error)
          await loadPages()
          return failureResult('SAVE_FAILED')
        }
      })()
      return trackPending(pendingOrderWrites, operation)
    }

    const moveUp = async (index: number) => {
      if (!canAdmitCommands() || index <= 0) return
      const newPages = [...pages.value]
      const [item] = newPages.splice(index, 1)
      newPages.splice(index - 1, 0, item)
      await persistOrder(newPages)
    }

    const moveDown = async (index: number) => {
      if (!canAdmitCommands() || index >= pages.value.length - 1) return
      const newPages = [...pages.value]
      const [item] = newPages.splice(index, 1)
      newPages.splice(index + 1, 0, item)
      await persistOrder(newPages)
    }

    const toggleVisibility = async (page: PageConfig) => {
      if (!canAdmitCommands()) return
      try {
        const newPages = pages.value.map(p =>
          p.id === page.id ? { ...p, isHidden: !p.isHidden } : p
        )
        await persistOrder(newPages)
      } catch (error) {
        console.error('更新状态失败:', error)
      }
    }

    const openConfigDirectory = async () => {
      if (!canAdmitCommands()) return
      try {
        if (window.electronAPI?.openFolder) {
          await window.electronAPI.openFolder('configs/pages')
        } else if (alive && !ended.value) {
          await alertService.warning('无法打开配置目录，请手动导航到 configs/pages 文件夹', '提示')
        }
      } catch (error) {
        if (!alive || ended.value) return
        console.error('打开配置目录失败:', error)
        await alertService.error('打开配置目录失败', '错误')
      }
    }

    const editPage = (page: PageConfig) => {
      if (!canAdmitCommands()) return
      editingPageId.value = page.id
      showEditor.value = true
    }

    const handleEditorClose = () => {
      if (!canAdmitCommands()) return
      showEditor.value = false
      editingPageId.value = ''
    }

    const handleEditorSave = (): Promise<ExitResult> => {
      if (!alive || ended.value) return Promise.resolve(failureResult('CANCELLED'))
      const activeAttempt = activeExitAttempt.value
      if (activeAttempt && activeAttempt.phase !== 'preparing') {
        return Promise.resolve(failureResult('CANCELLED'))
      }
      if (activeAttempt && !isCurrentEditorOwner(activeAttempt.owner)) {
        cancelForOwnerChange(activeAttempt)
        return Promise.resolve(failureResult('CANCELLED'))
      }
      const owner = captureEditorOwner()
      if (!owner) return Promise.resolve(failureResult('EXIT_CHILD_UNAVAILABLE'))

      const failureVersionAtStart = editorReloadFailureVersion
      const operation = (async (): Promise<ExitResult> => {
        try {
          await pageConfigManager.reloadAsync()
          if (!isCurrentEditorOwner(owner) || ended.value) return failureResult('CANCELLED')
          const loaded = await loadPages(owner)
          if (!isCurrentEditorOwner(owner) || ended.value) return failureResult('CANCELLED')
          if (!loaded) throw new Error('重新加载页面失败')
          if (editorReloadFailureVersion === failureVersionAtStart) editorReloadFailed = false
          if (alive && !ended.value) emit('pages-updated')
          return successResult()
        } catch (error) {
          if (!isCurrentEditorOwner(owner) || ended.value) return failureResult('CANCELLED')
          editorReloadFailureVersion += 1
          editorReloadFailed = true
          console.error('页面配置重载失败:', error)
          return failureResult('SAVE_FAILED')
        }
      })()
      return trackPending(pendingEditorReloads, operation)
    }

    const resetDragState = () => {
      draggedIndex.value = null
      dragTargetIndex.value = null
      draggingId.value = null
      isDragging.value = false
    }

    const onDragStart = (event: DragEvent, index: number) => {
      if (!canAdmitCommands()) return
      draggedIndex.value = index
      dragTargetIndex.value = index
      draggingId.value = pages.value[index]?.id ?? null
      isDragging.value = true
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.dropEffect = 'move'
        event.dataTransfer.setDragImage(new Image(), 0, 0)
      }
    }

    const onDragEnd = () => {
      resetDragState()
    }

    const onDragOver = (_event: DragEvent, index: number) => {
      if (!canAdmitCommands() || draggedIndex.value === null) return
      dragTargetIndex.value = index
    }

    const onDrop = async (_event: DragEvent, index: number) => {
      if (!canAdmitCommands()) return
      if (draggedIndex.value === null) {
        resetDragState()
        return
      }
      const newPages = [...pages.value]
      const [item] = newPages.splice(draggedIndex.value, 1)
      newPages.splice(index, 0, item)
      await persistOrder(newPages)
      resetDragState()
    }

    const abortOriginalChild = (attempt: ExitAttempt): ExitResult => {
      try {
        const result: unknown = attempt.owner.child.abortExit(attempt.id)
        return normalizeExitResult(result) ?? failureResult('EXIT_CHILD_FAILED')
      } catch {
        return failureResult('EXIT_CHILD_FAILED')
      }
    }

    const retireActiveAttempt = (attempt: ExitAttempt, abortChild: boolean) => {
      if (activeExitAttempt.value !== attempt) return
      attempt.cancelled = true
      retiredExitIds.add(attempt.id)
      if (abortChild && attempt.phase !== 'committing') abortOriginalChild(attempt)
      activeExitAttempt.value = null
    }

    const cancelForOwnerChange = (attempt: ExitAttempt) => {
      retireActiveAttempt(attempt, true)
    }

    const isCurrentAttempt = (attempt: ExitAttempt) => {
      if (
        !alive || ended.value || attempt.cancelled || activeExitAttempt.value !== attempt
      ) return false
      if (!isCurrentEditorOwner(attempt.owner)) {
        cancelForOwnerChange(attempt)
        return false
      }
      return true
    }

    const settleParentWork = async (attempt: ExitAttempt): Promise<ExitResult> => {
      let observedFailure = false
      while (pendingOrderWrites.size > 0 || pendingEditorReloads.size > 0) {
        const batch = [...pendingOrderWrites, ...pendingEditorReloads]
        const results = await Promise.all(batch)
        for (const operation of batch) {
          pendingOrderWrites.delete(operation)
          pendingEditorReloads.delete(operation)
        }
        if (results.some(result => !result.ok)) observedFailure = true
      }
      if (!isCurrentAttempt(attempt)) return failureResult('CANCELLED')
      if (observedFailure || orderSaveFailed || editorReloadFailed) {
        return failureResult('SAVE_FAILED')
      }
      return successResult()
    }

    const runPrepare = async (attempt: ExitAttempt): Promise<ExitResult> => {
      let childResult: ExitResult
      try {
        const childPromise: unknown = attempt.owner.child.prepareExit(attempt.id)
        if (!isPromiseLike(childPromise)) {
          childResult = failureResult('EXIT_CHILD_FAILED')
        } else {
          childResult = normalizeExitResult(await childPromise) ?? failureResult('EXIT_CHILD_FAILED')
        }
      } catch {
        childResult = failureResult('EXIT_CHILD_FAILED')
      }

      const parentResult = await settleParentWork(attempt)
      if (attempt.cancelled || activeExitAttempt.value !== attempt || !alive || ended.value) {
        return failureResult('CANCELLED')
      }
      if (!isCurrentEditorOwner(attempt.owner)) {
        cancelForOwnerChange(attempt)
        return failureResult('CANCELLED')
      }
      if (!childResult.ok) {
        retireActiveAttempt(attempt, true)
        return childResult
      }
      if (!parentResult.ok) {
        retireActiveAttempt(attempt, true)
        return parentResult
      }
      attempt.phase = 'ready'
      return successResult()
    }

    const prepareExit = (id: string): Promise<ExitResult> => {
      if (!isValidExitId(id)) return Promise.resolve(failureResult('INVALID_EXIT_ATTEMPT'))
      if (retiredExitIds.has(id)) return Promise.resolve(failureResult('STALE_EXIT_ATTEMPT'))
      if (ended.value) return Promise.resolve(failureResult('EXIT_PAGE_MANAGEMENT_ENDED'))
      const current = activeExitAttempt.value
      if (current) {
        return current.id === id
          ? current.preparePromise
          : Promise.resolve(failureResult('EXIT_ATTEMPT_BUSY'))
      }
      const owner = captureExitCapableEditorOwner()
      if (!owner) return Promise.resolve(failureResult('EXIT_CHILD_UNAVAILABLE'))

      let resolvePrepare!: (result: ExitResult) => void
      const preparePromise = new Promise<ExitResult>(resolve => {
        resolvePrepare = resolve
      })
      const attempt: ExitAttempt = {
        id,
        owner,
        phase: 'preparing',
        cancelled: false,
        preparePromise,
        commitPromise: null
      }
      activeExitAttempt.value = attempt
      void runPrepare(attempt).then(
        resolvePrepare,
        () => resolvePrepare(failureResult('EXIT_CHILD_FAILED'))
      )
      return preparePromise
    }

    const runCommit = async (attempt: ExitAttempt): Promise<ExitResult> => {
      let childResult: ExitResult | null = null
      try {
        const childPromise: unknown = attempt.owner.child.commitExit(attempt.id)
        if (isPromiseLike(childPromise)) {
          childResult = normalizeExitResult(await childPromise)
        }
      } catch {
        childResult = null
      }

      if (!isCurrentAttempt(attempt)) return failureResult('CANCELLED')
      if (!childResult || !childResult.ok) {
        const failure = childResult ?? failureResult('EXIT_CHILD_FAILED')
        attempt.phase = 'ready'
        attempt.commitPromise = null
        retireActiveAttempt(attempt, true)
        return failure
      }
      if (!isCurrentEditorOwner(attempt.owner)) {
        cancelForOwnerChange(attempt)
        return failureResult('CANCELLED')
      }

      retiredExitIds.add(attempt.id)
      activeExitAttempt.value = null
      ended.value = true
      return successResult()
    }

    const commitExit = (id: string): Promise<ExitResult> => {
      if (!isValidExitId(id)) return Promise.resolve(failureResult('INVALID_EXIT_ATTEMPT'))
      if (retiredExitIds.has(id)) return Promise.resolve(failureResult('STALE_EXIT_ATTEMPT'))
      if (ended.value) return Promise.resolve(failureResult('EXIT_PAGE_MANAGEMENT_ENDED'))
      const attempt = activeExitAttempt.value
      if (!attempt) return Promise.resolve(failureResult('EXIT_NOT_PREPARED'))
      if (attempt.id !== id) return Promise.resolve(failureResult('EXIT_ATTEMPT_BUSY'))
      if (attempt.phase === 'committing') {
        return attempt.commitPromise ?? Promise.resolve(failureResult('EXIT_COMMIT_IN_PROGRESS'))
      }
      if (attempt.phase !== 'ready') return Promise.resolve(failureResult('EXIT_NOT_PREPARED'))
      if (!isCurrentEditorOwner(attempt.owner)) {
        cancelForOwnerChange(attempt)
        return Promise.resolve(failureResult('CANCELLED'))
      }

      let resolveCommit!: (result: ExitResult) => void
      const commitPromise = new Promise<ExitResult>(resolve => {
        resolveCommit = resolve
      })
      attempt.phase = 'committing'
      attempt.commitPromise = commitPromise
      void runCommit(attempt).then(
        resolveCommit,
        () => resolveCommit(failureResult('EXIT_CHILD_FAILED'))
      )
      return commitPromise
    }

    const abortExit = (id: string): ExitResult => {
      if (!isValidExitId(id)) return failureResult('INVALID_EXIT_ATTEMPT')
      if (retiredExitIds.has(id)) return failureResult('STALE_EXIT_ATTEMPT')
      if (ended.value) return failureResult('EXIT_PAGE_MANAGEMENT_ENDED')
      const attempt = activeExitAttempt.value
      if (!attempt) return failureResult('EXIT_NOT_PREPARED')
      if (attempt.id !== id) return failureResult('EXIT_ATTEMPT_BUSY')
      if (attempt.phase === 'committing') return failureResult('EXIT_COMMIT_IN_PROGRESS')

      attempt.cancelled = true
      retiredExitIds.add(attempt.id)
      const childResult = abortOriginalChild(attempt)
      activeExitAttempt.value = null
      return childResult
    }

    watch(
      [showEditor, editingPageId, editorRef],
      () => {
        const attempt = activeExitAttempt.value
        if (attempt && !isCurrentEditorOwner(attempt.owner)) cancelForOwnerChange(attempt)
      },
      { flush: 'sync' }
    )

    onBeforeUnmount(() => {
      alive = false
      const attempt = activeExitAttempt.value
      if (attempt) retireActiveAttempt(attempt, true)
    })

    expose({ prepareExit, commitExit, abortExit })

    return {
      pages,
      getTypeName,
      previewPages,
      onDragStart,
      onDragOver,
      onDrop,
      onDragEnd,
      moveUp,
      moveDown,
      draggingId,
      getActualIndex,
      isDragging,
      toggleVisibility,
      openConfigDirectory,
      showEditor,
      editingPageId,
      editPage,
      handleEditorClose,
      handleEditorSave,
      editorRef,
      exitFrozen,
      prepareExit,
      commitExit,
      abortExit,
      resolveIconKey
    }
  }
})
</script>

<style scoped>
.page-management-settings {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  container-type: inline-size;
  color: var(--text-primary);
}

.page-management-settings *,
.page-management-settings *::before,
.page-management-settings *::after {
  box-sizing: border-box;
}

.page-management__section {
  width: 100%;
  min-width: 0;
}

.page-management__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--spacing-md) var(--spacing-lg);
  margin-bottom: var(--spacing-lg);
  padding-bottom: var(--spacing-md);
  border-bottom: 1px solid var(--border-color);
}

.page-management__heading {
  min-width: 0;
}

.page-management__title {
  margin: 0;
  color: var(--text-primary);
  font-size: 1.25rem;
  font-weight: 650;
  line-height: 1.3;
}

.page-management__description {
  max-width: 64ch;
  margin: var(--spacing-xs) 0 0;
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
}

.page-management__directory {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  min-height: 44px;
  padding: 0 var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.35;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background-color 140ms ease;
}

.page-management__directory:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.page-management__directory:focus-visible,
.page-management__action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.pages-list.page-management__list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  width: 100%;
  min-width: 0;
}

.page-management__empty {
  margin: 0;
  padding: var(--spacing-xl) var(--spacing-lg);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
  text-align: center;
}

.page-item.page-management__item {
  display: grid;
  grid-template-columns: 44px 20px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--spacing-sm) var(--spacing-md);
  width: 100%;
  min-width: 0;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  transition: border-color 140ms ease, background-color 140ms ease;
}

.page-item.page-management__item:hover {
  border-color: color-mix(in srgb, var(--color-primary) 48%, var(--border-color));
}

.page-management__item--hidden {
  border-style: dashed;
  background: color-mix(in srgb, var(--bg-card) 86%, var(--bg-page));
}

.page-management__item--dragging {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.page-management__list.is-dragging .page-management__item {
  transition: none;
}

.page-drag-handle.page-management__drag-handle {
  display: grid;
  place-items: center;
  width: 44px;
  min-width: 44px;
  height: 44px;
  margin-block: calc(0px - var(--spacing-xs));
  margin-inline: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-size: 1rem;
  line-height: 1;
  cursor: grab;
  user-select: none;
}

.page-drag-handle.page-management__drag-handle:hover {
  border-color: var(--border-color);
  background: var(--bg-page);
}

.page-drag-handle.page-management__drag-handle:active {
  cursor: grabbing;
}

.page-icon.page-management__icon {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin: 0;
  color: var(--color-primary);
}

.page-info.page-management__info {
  min-width: 0;
}

.page-name.page-management__name {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--spacing-xs) var(--spacing-sm);
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.page-management__label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.page-management__badge {
  flex: 0 0 auto;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
}

.page-management__badge--system {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.page-management__badge--hidden {
  border: 1px solid var(--border-color);
  background: var(--bg-page);
  color: var(--text-secondary);
}

.page-type.page-management__type {
  margin-top: var(--spacing-xs);
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.4;
}

.page-actions.page-management__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--spacing-xs);
}

.page-management__action {
  display: grid;
  place-items: center;
  flex: 0 0 44px;
  width: 44px;
  min-width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background-color 140ms ease;
}

.page-management__action:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--color-primary) 36%, var(--border-color));
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.page-management__action:disabled {
  color: var(--text-secondary);
  opacity: 0.42;
  cursor: not-allowed;
}

@media (max-width: 40rem) {
  .page-management__header {
    align-items: flex-start;
  }

  .page-item.page-management__item {
    grid-template-columns: 44px 20px minmax(0, 1fr);
    align-items: start;
  }

  .page-actions.page-management__actions {
    grid-column: 1 / -1;
    grid-row: 2;
    flex-wrap: wrap;
    justify-content: flex-end;
    max-width: 100%;
  }
}

@container (max-width: 46rem) {
  .page-management__header {
    align-items: flex-start;
  }

  .page-item.page-management__item {
    grid-template-columns: 44px 20px minmax(0, 1fr);
    align-items: start;
  }

  .page-actions.page-management__actions {
    grid-column: 1 / -1;
    grid-row: 2;
    flex-wrap: wrap;
    justify-content: flex-end;
    max-width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .page-management__directory,
  .page-management__action,
  .page-management__item {
    transition: none;
  }
}
</style>
