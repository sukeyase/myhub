<template>
  <div v-if="visible" class="page-config-editor" @click.self="handleClose">
    <div class="page-config-editor__dialog">
      <header class="page-config-editor__header">
        <h2 class="page-config-editor__title">编辑页面</h2>
        <button
          type="button"
          class="page-config-editor__icon-button"
          data-action="page-config-close"
          :disabled="isExitLocked"
          @click="handleClose"
          :aria-label="$t('common.close')"
        >
          <AppIcon name="close" decorative size="16" />
        </button>
      </header>

      <div class="page-config-editor__body">
        <div class="page-config-editor__groups">
          <section class="page-config-editor__group" aria-labelledby="page-config-basic-heading">
            <h3 id="page-config-basic-heading" class="page-config-editor__group-title">基础设置</h3>
            <div class="page-config-editor__fields">
              <div class="page-config-editor__field">
                <label for="page-config-name">页面名称</label>
                <fun-input
                  id="page-config-name"
                  type="text"
                  :model-value="editingPage.name"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.name = $event)"
                  placeholder="例如：我的收藏"
                />
              </div>
              <fieldset class="page-config-editor__field page-config-editor__icon-field">
                <legend>图标</legend>
                <CategoryIconPicker
                  :model-value="editingPage.icon"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.icon = $event)"
                />
              </fieldset>
              <div class="page-config-editor__field">
                <label for="page-config-description">页面描述</label>
                <fun-input
                  id="page-config-description"
                  type="text"
                  :model-value="editingPage.description"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.description = $event)"
                  placeholder="例如：管理我喜欢的资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-default-page-size">默认每页显示数量</label>
                <fun-input
                  id="page-config-default-page-size"
                  type="number"
                  :model-value="editingPage.defaultPageSize"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.defaultPageSize = toNumberModelValue($event))"
                  placeholder="例如：12"
                />
              </div>
            </div>
          </section>

          <section class="page-config-editor__group" aria-labelledby="page-config-layout-heading">
            <h3 id="page-config-layout-heading" class="page-config-editor__group-title">布局设置</h3>
            <div class="page-config-editor__fields">
              <div class="page-config-editor__field">
                <label for="page-config-min-width">最小卡片宽度</label>
                <fun-input
                  id="page-config-min-width"
                  type="number"
                  :model-value="editingPage.displayLayoutConfig.minWidth"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.displayLayoutConfig.minWidth = toNumberModelValue($event))"
                  placeholder="例如：150"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-max-width">最大卡片宽度</label>
                <fun-input
                  id="page-config-max-width"
                  type="number"
                  :model-value="editingPage.displayLayoutConfig.maxWidth"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.displayLayoutConfig.maxWidth = toNumberModelValue($event))"
                  placeholder="例如：400"
                />
              </div>
            </div>
          </section>

          <section class="page-config-editor__group" aria-labelledby="page-config-empty-state-heading">
            <h3 id="page-config-empty-state-heading" class="page-config-editor__group-title">空状态设置</h3>
            <div class="page-config-editor__fields">
              <fieldset class="page-config-editor__field page-config-editor__icon-field">
                <legend>空状态图标</legend>
                <CategoryIconPicker
                  :model-value="editingPage.emptyStateConfig.icon"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.emptyStateConfig.icon = $event)"
                />
              </fieldset>
              <div class="page-config-editor__field">
                <label for="page-config-empty-title">空状态标题</label>
                <fun-input
                  id="page-config-empty-title"
                  type="text"
                  :model-value="editingPage.emptyStateConfig.title"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.emptyStateConfig.title = $event)"
                  placeholder="例如：你的资源库是空的"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-empty-description">空状态描述</label>
                <fun-input
                  id="page-config-empty-description"
                  type="text"
                  :model-value="editingPage.emptyStateConfig.description"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.emptyStateConfig.description = $event)"
                  placeholder="例如：点击按钮来添加你的第一个资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-empty-button-text">空状态按钮文字</label>
                <fun-input
                  id="page-config-empty-button-text"
                  type="text"
                  :model-value="editingPage.emptyStateConfig.buttonText"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.emptyStateConfig.buttonText = $event)"
                  placeholder="例如：添加第一个资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-empty-button-action">空状态按钮动作</label>
                <fun-input
                  id="page-config-empty-button-action"
                  type="text"
                  :model-value="editingPage.emptyStateConfig.buttonAction"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.emptyStateConfig.buttonAction = $event)"
                  placeholder="例如：showAddDialog"
                />
              </div>
            </div>
          </section>

          <section class="page-config-editor__group" aria-labelledby="page-config-dialog-heading">
            <h3 id="page-config-dialog-heading" class="page-config-editor__group-title">对话框设置</h3>
            <div class="page-config-editor__fields">
              <div class="page-config-editor__field">
                <label for="page-config-add-title">添加对话框标题</label>
                <fun-input
                  id="page-config-add-title"
                  type="text"
                  :model-value="editingPage.dialogConfig.addTitle"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.dialogConfig.addTitle = $event)"
                  placeholder="例如：添加资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-edit-title">编辑对话框标题</label>
                <fun-input
                  id="page-config-edit-title"
                  type="text"
                  :model-value="editingPage.dialogConfig.editTitle"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.dialogConfig.editTitle = $event)"
                  placeholder="例如：编辑资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-add-button-text">添加对话框按钮文字</label>
                <fun-input
                  id="page-config-add-button-text"
                  type="text"
                  :model-value="editingPage.dialogConfig.addButtonText"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.dialogConfig.addButtonText = $event)"
                  placeholder="例如：添加资源"
                />
              </div>
              <div class="page-config-editor__field">
                <label for="page-config-edit-button-text">编辑对话框按钮文字</label>
                <fun-input
                  id="page-config-edit-button-text"
                  type="text"
                  :model-value="editingPage.dialogConfig.editButtonText"
                  :disabled="isExitLocked"
                  @update:model-value="canAcceptCommand() && (editingPage.dialogConfig.editButtonText = $event)"
                  placeholder="例如：保存修改"
                />
              </div>
            </div>
          </section>

          <section class="page-config-editor__group page-config-editor__group--sort" aria-labelledby="page-config-sort-heading">
            <div class="page-config-editor__sort-heading">
              <h3 id="page-config-sort-heading" class="page-config-editor__group-title">排序选项</h3>
              <button
                type="button"
                class="page-config-editor__button page-config-editor__button--secondary"
                data-action="page-config-sort-add"
                :disabled="isExitLocked"
                @click="addSortOption"
              >
                <AppIcon name="plus" decorative size="16" />
                <span>添加排序选项</span>
              </button>
            </div>
            <div class="page-config-editor__sort-list">
              <div
                v-for="(sortOption, index) in editingPage.sortOptions"
                :key="sortOption.id"
                class="page-config-editor__sort-option"
              >
                <div class="page-config-editor__sort-option-header">
                  <span class="page-config-editor__sort-index">{{ index + 1 }}</span>
                  <button
                    type="button"
                    class="page-config-editor__icon-button page-config-editor__icon-button--danger"
                    data-action="page-config-sort-remove"
                    title="删除排序选项"
                    :aria-label="'删除排序选项 ' + (index + 1)"
                    :disabled="isExitLocked"
                    @click="removeSortOption(index)"
                  >
                    <AppIcon name="trash" decorative size="16" />
                  </button>
                </div>
                <div class="page-config-editor__sort-fields">
                  <div class="page-config-editor__field">
                    <label :for="'page-config-sort-label-' + sortOption.id">显示标签</label>
                    <fun-input
                      :id="'page-config-sort-label-' + sortOption.id"
                      type="text"
                      :model-value="sortOption.label"
                      :disabled="isExitLocked"
                      @update:model-value="canAcceptCommand() && (sortOption.label = $event)"
                      placeholder="例如：按名称排序"
                    />
                  </div>
                  <div class="page-config-editor__field">
                    <label :for="'page-config-sort-field-' + sortOption.id">排序字段</label>
                    <fun-input
                      :id="'page-config-sort-field-' + sortOption.id"
                      type="text"
                      :model-value="sortOption.field"
                      :disabled="isExitLocked"
                      @update:model-value="canAcceptCommand() && (sortOption.field = $event)"
                      placeholder="例如：name"
                    />
                  </div>
                  <div class="page-config-editor__field">
                    <label :for="'page-config-sort-order-' + sortOption.id">排序顺序</label>
                    <fun-select
                      :id="'page-config-sort-order-' + sortOption.id"
                      :model-value="sortOption.order"
                      :disabled="isExitLocked"
                      @update:model-value="canAcceptCommand() && (sortOption.order = String($event))"
                      :options="[
                        { value: 'asc', label: '升序' },
                        { value: 'desc', label: '降序' }
                      ]"
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <footer class="page-config-editor__footer">
        <button
          type="button"
          class="page-config-editor__button page-config-editor__button--secondary"
          data-action="page-config-cancel"
          :disabled="isExitLocked"
          @click="handleClose"
        >
          取消
        </button>
        <button
          type="button"
          class="page-config-editor__button page-config-editor__button--primary"
          data-action="page-config-save"
          :disabled="isSaving || isExitLocked"
          :aria-busy="isSaving ? 'true' : 'false'"
          @click="handleSave"
        >
          保存
        </button>
      </footer>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './common/AppIcon.vue'
import CategoryIconPicker from './category/CategoryIconPicker.vue'
import alertService from '../utils/AlertService.ts'
import { pageConfigLoader } from '../configs/pages/PageConfigLoader'

interface DisplayLayoutConfig {
  minWidth: number | string
  maxWidth: number | string
}

interface EmptyStateConfig {
  icon: string
  title: string
  description: string
  buttonText: string
  buttonAction: string
}

interface DialogConfig {
  addTitle: string
  editTitle: string
  addButtonText: string
  editButtonText: string
  enableEngineAutoDetect?: boolean
  enableScreenshotCover?: boolean
}

interface SortOption {
  id: string
  label: string
  field: string
  order: string
}

interface EditingPage {
  name: string
  icon: string
  description: string
  defaultPageSize: number | string
  displayLayoutConfig: DisplayLayoutConfig
  emptyStateConfig: EmptyStateConfig
  dialogConfig: DialogConfig
  sortOptions: SortOption[]
}

type ExitResult = { ok: true } | { ok: false; code: string }
type ExitAttemptPhase = 'preparing' | 'ready' | 'committing'

interface PageIdentity {
  pageId: string
  visible: boolean
  version: number
}

interface ExitAttempt {
  id: string
  identity: PageIdentity
  phase: ExitAttemptPhase
  preparePromise: Promise<ExitResult>
  commitPromise?: Promise<ExitResult>
}

export default defineComponent({
  name: 'PageConfigEditor',
  components: { AppIcon, CategoryIconPicker },
  props: {
    visible: {
      type: Boolean,
      default: false
    },
    pageId: {
      type: String,
      default: ''
    }
  },
  emits: ['close', 'save'],
  setup(props, { emit }) {
    const isSaving = ref(false)
    const isExitLocked = ref(false)
    const editingPage = ref<EditingPage>({
      name: '',
      icon: '',
      description: '',
      defaultPageSize: 12,
      displayLayoutConfig: {
        minWidth: 150,
        maxWidth: 400
      },
      emptyStateConfig: {
        icon: '',
        title: '',
        description: '',
        buttonText: '',
        buttonAction: ''
      },
      dialogConfig: {
        addTitle: '',
        editTitle: '',
        addButtonText: '',
        editButtonText: ''
      },
      sortOptions: []
    })

    const originalConfig = ref<any>(null)
    const currentFileName = ref<string>('')
    let componentAlive = true
    let editorEnded = false
    let pageIdentityVersion = 0
    let activeExitAttempt: ExitAttempt | null = null
    const retiredExitAttemptIds = new Set<string>()
    const pendingSaveResults = new Set<Promise<ExitResult>>()
    const saveFailuresByPageId = new Set<string>()
    let loadedPageId: string | null = null
    let loadedPageIdentityVersion = -1

    const createExitSuccess = (): ExitResult => ({ ok: true })
    const createExitFailure = (code: string): ExitResult => ({ ok: false, code })
    const isValidExitAttemptId = (id: unknown): id is string => (
      typeof id === 'string' && id.length > 0 && id.trim() === id && id.length <= 128
    )
    const capturePageIdentity = (): PageIdentity => ({
      pageId: props.pageId,
      visible: props.visible,
      version: pageIdentityVersion
    })
    const isPageIdentityCurrent = (identity: PageIdentity): boolean => (
      identity.version === pageIdentityVersion &&
      props.pageId === identity.pageId &&
      props.visible === identity.visible
    )
    const canAcceptCommand = (): boolean => (
      componentAlive && !editorEnded && activeExitAttempt === null
    )
    const isCurrentExitAttempt = (attempt: ExitAttempt): boolean => (
      componentAlive &&
      !editorEnded &&
      activeExitAttempt === attempt &&
      isPageIdentityCurrent(attempt.identity)
    )
    const retireExitAttempt = (attempt: ExitAttempt, keepCommandsLocked = false): void => {
      if (activeExitAttempt !== attempt) return
      retiredExitAttemptIds.add(attempt.id)
      activeExitAttempt = null
      isExitLocked.value = keepCommandsLocked || editorEnded || !componentAlive
    }
    const toNumberModelValue = (value: string | number): number | string => {
      const parsedValue = Number.parseFloat(String(value))
      return Number.isNaN(parsedValue) ? value : parsedValue
    }

    const showLoadError = async (identity: PageIdentity, message: string): Promise<void> => {
      if (!componentAlive || editorEnded || !isPageIdentityCurrent(identity)) return
      try {
        await alertService.error(message, '错误')
      } catch (error) {
        console.error('显示加载错误提示失败:', error)
      }
    }

    const loadPageConfig = async (pageId: string) => {
      const identity = capturePageIdentity()
      if (!componentAlive || editorEnded || identity.pageId !== pageId) return

      loadedPageId = null
      loadedPageIdentityVersion = -1

      try {
        const fileName = pageConfigLoader.getFileNameByPageId(pageId)
        if (!fileName) {
          await showLoadError(identity, '找不到配置文件名')
          return
        }
        if (!componentAlive || editorEnded || !isPageIdentityCurrent(identity)) return
        currentFileName.value = fileName

        const configResult = await window.electronAPI?.readJsonFile(`configs/pages/${fileName}`)
        if (!componentAlive || editorEnded || !isPageIdentityCurrent(identity)) return
        if (configResult?.success && configResult.data) {
          const config = JSON.parse(JSON.stringify(configResult.data))
          originalConfig.value = config
          editingPage.value = {
            name: config.name || '',
            icon: config.icon || '',
            description: config.description || '',
            defaultPageSize: config.defaultPageSize || 12,
            displayLayoutConfig: config.displayLayoutConfig || {
              minWidth: 150,
              maxWidth: 400
            },
            emptyStateConfig: config.emptyStateConfig || {
              icon: config.icon || '',
              title: '',
              description: '',
              buttonText: '',
              buttonAction: ''
            },
            dialogConfig: config.dialogConfig || {
              addTitle: '',
              editTitle: '',
              addButtonText: '',
              editButtonText: ''
            },
            sortOptions: config.sortOptions || []
          }
          loadedPageId = pageId
          loadedPageIdentityVersion = identity.version
        }
      } catch (error) {
        if (!componentAlive || editorEnded || !isPageIdentityCurrent(identity)) return
        console.error('加载配置失败:', error)
        await showLoadError(identity, '加载配置失败')
      }
    }

    const handleClose = () => {
      if (!canAcceptCommand()) return
      emit('close')
    }

    const handleSave = async () => {
      if (!canAcceptCommand() || isSaving.value) return
      isSaving.value = true

      const identity = capturePageIdentity()
      const pageId = identity.pageId
      const fileName = currentFileName.value
      const hasCurrentConfig = Boolean(
        fileName &&
        originalConfig.value &&
        loadedPageId === pageId &&
        loadedPageIdentityVersion === identity.version
      )
      let errorMessage = '保存配置失败'
      let resolveSaveResult: (result: ExitResult) => void = () => {}
      const saveResultPromise = new Promise<ExitResult>((resolve) => {
        resolveSaveResult = resolve
      })
      pendingSaveResults.add(saveResultPromise)
      void saveResultPromise.then(
        () => pendingSaveResults.delete(saveResultPromise),
        () => pendingSaveResults.delete(saveResultPromise)
      )

      if (!hasCurrentConfig) {
        errorMessage = '保存失败，缺少配置信息'
        saveFailuresByPageId.add(pageId)
        resolveSaveResult(createExitFailure('SAVE_FAILED'))
      } else {
        try {
          const updatedConfig: Record<string, unknown> = JSON.parse(JSON.stringify({
            ...originalConfig.value,
            name: editingPage.value.name,
            icon: editingPage.value.icon,
            description: editingPage.value.description,
            defaultPageSize: editingPage.value.defaultPageSize,
            displayLayoutConfig: editingPage.value.displayLayoutConfig,
            emptyStateConfig: editingPage.value.emptyStateConfig,
            dialogConfig: {
              ...originalConfig.value.dialogConfig,
              ...editingPage.value.dialogConfig
            },
            sortOptions: editingPage.value.sortOptions
          }))

          const persistenceOperation = (async (): Promise<ExitResult> => {
            try {
              const writeResult = await window.electronAPI?.writeJsonFile(
                `configs/pages/${fileName}`,
                updatedConfig
              )
              if (!writeResult?.success) {
                saveFailuresByPageId.add(pageId)
                return createExitFailure('SAVE_FAILED')
              }
              if (!componentAlive || editorEnded) {
                return createExitFailure('CANCELLED')
              }

              (pageConfigLoader as any).readyPromise = (pageConfigLoader as any).loadConfigs()
              await (pageConfigLoader as any).readyPromise
              if (!componentAlive || editorEnded) {
                return createExitFailure('CANCELLED')
              }

              emit('save')
              saveFailuresByPageId.delete(pageId)
              return createExitSuccess()
            } catch (error) {
              if (componentAlive && !editorEnded) {
                console.error('保存配置失败:', error)
              }
              saveFailuresByPageId.add(pageId)
              return createExitFailure('SAVE_FAILED')
            }
          })()
          void persistenceOperation.then(
            resolveSaveResult,
            (error: unknown) => {
              if (componentAlive && !editorEnded) {
                console.error('保存配置失败:', error)
              }
              saveFailuresByPageId.add(pageId)
              resolveSaveResult(createExitFailure('SAVE_FAILED'))
            }
          )
        } catch (error) {
          if (componentAlive && !editorEnded) {
            console.error('保存配置失败:', error)
          }
          saveFailuresByPageId.add(pageId)
          resolveSaveResult(createExitFailure('SAVE_FAILED'))
        }
      }

      try {
        const result = await saveResultPromise
        if (!componentAlive || editorEnded) return
        if (result.ok === false) {
          if (result.code === 'SAVE_FAILED') {
            try {
              await alertService.error(errorMessage, '错误')
            } catch (error) {
              console.error('显示保存错误提示失败:', error)
            }
          }
          return
        }

        try {
          await alertService.success('保存成功', '提示')
        } catch (error) {
          console.error('显示保存成功提示失败:', error)
        }
      } finally {
        if (componentAlive) isSaving.value = false
      }
    }

    const prepareExit = (id: string): Promise<ExitResult> => {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve(createExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (retiredExitAttemptIds.has(id)) {
        return Promise.resolve(createExitFailure('STALE_EXIT_ATTEMPT'))
      }
      if (!componentAlive || editorEnded) {
        return Promise.resolve(createExitFailure('EXIT_PAGE_CONFIG_EDITOR_ENDED'))
      }
      if (activeExitAttempt) {
        return activeExitAttempt.id === id
          ? activeExitAttempt.preparePromise
          : Promise.resolve(createExitFailure('EXIT_ATTEMPT_BUSY'))
      }

      const attempt: ExitAttempt = {
        id,
        identity: capturePageIdentity(),
        phase: 'preparing',
        preparePromise: Promise.resolve(createExitFailure('CANCELLED'))
      }
      activeExitAttempt = attempt
      isExitLocked.value = true
      const acceptedSaveResults = Array.from(pendingSaveResults)

      attempt.preparePromise = (async (): Promise<ExitResult> => {
        const saveResults = await Promise.all(acceptedSaveResults)
        if (!isCurrentExitAttempt(attempt)) {
          if (activeExitAttempt === attempt) retireExitAttempt(attempt)
          return createExitFailure('CANCELLED')
        }
        if (saveResults.some((result) => !result.ok) || saveFailuresByPageId.size > 0) {
          retireExitAttempt(attempt)
          return createExitFailure('SAVE_FAILED')
        }
        attempt.phase = 'ready'
        return createExitSuccess()
      })()

      return attempt.preparePromise
    }

    const commitExit = (id: string): Promise<ExitResult> => {
      if (!isValidExitAttemptId(id)) {
        return Promise.resolve(createExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (retiredExitAttemptIds.has(id)) {
        return Promise.resolve(createExitFailure('STALE_EXIT_ATTEMPT'))
      }
      if (!componentAlive || editorEnded) {
        return Promise.resolve(createExitFailure('EXIT_PAGE_CONFIG_EDITOR_ENDED'))
      }
      if (!activeExitAttempt) {
        return Promise.resolve(createExitFailure('EXIT_NOT_PREPARED'))
      }
      if (activeExitAttempt.id !== id) {
        return Promise.resolve(createExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (activeExitAttempt.phase === 'committing') {
        return activeExitAttempt.commitPromise ?? Promise.resolve(createExitFailure('EXIT_COMMIT_IN_PROGRESS'))
      }
      if (activeExitAttempt.phase !== 'ready') {
        return Promise.resolve(createExitFailure('EXIT_NOT_PREPARED'))
      }
      if (!isPageIdentityCurrent(activeExitAttempt.identity)) {
        retireExitAttempt(activeExitAttempt)
        return Promise.resolve(createExitFailure('CANCELLED'))
      }

      const attempt = activeExitAttempt
      attempt.phase = 'committing'
      attempt.commitPromise = Promise.resolve().then(() => {
        if (!isCurrentExitAttempt(attempt)) {
          if (activeExitAttempt === attempt) retireExitAttempt(attempt)
          return createExitFailure('CANCELLED')
        }
        editorEnded = true
        retiredExitAttemptIds.add(attempt.id)
        activeExitAttempt = null
        isExitLocked.value = true
        return createExitSuccess()
      })
      return attempt.commitPromise
    }

    const abortExit = (id: string): ExitResult => {
      if (!isValidExitAttemptId(id)) {
        return createExitFailure('INVALID_EXIT_ATTEMPT')
      }
      if (retiredExitAttemptIds.has(id)) {
        return createExitFailure('STALE_EXIT_ATTEMPT')
      }
      if (!componentAlive || editorEnded) {
        return createExitFailure('EXIT_PAGE_CONFIG_EDITOR_ENDED')
      }
      if (!activeExitAttempt) {
        return createExitFailure('EXIT_NOT_PREPARED')
      }
      if (activeExitAttempt.id !== id) {
        return createExitFailure('EXIT_ATTEMPT_BUSY')
      }
      if (activeExitAttempt.phase === 'committing') {
        return createExitFailure('EXIT_COMMIT_IN_PROGRESS')
      }

      retireExitAttempt(activeExitAttempt)
      return createExitSuccess()
    }

    watch(
      () => [props.visible, props.pageId] as const,
      () => {
        pageIdentityVersion += 1
        if (activeExitAttempt && !isPageIdentityCurrent(activeExitAttempt.identity)) {
          retireExitAttempt(activeExitAttempt)
        }
      },
      { flush: 'sync' }
    )

    watch(() => props.visible, async (newVal) => {
      if (newVal && props.pageId) {
        await loadPageConfig(props.pageId)
      }
    })

    const addSortOption = () => {
      if (!canAcceptCommand()) return
      const newSortOption: SortOption = {
        id: `custom-sort-${Date.now()}`,
        label: '新排序',
        field: 'name',
        order: 'asc'
      }
      editingPage.value.sortOptions.push(newSortOption)
    }

    const removeSortOption = (index: number) => {
      if (!canAcceptCommand()) return
      editingPage.value.sortOptions.splice(index, 1)
    }

    watch(() => props.pageId, async (newVal) => {
      if (props.visible && newVal) {
        await loadPageConfig(newVal)
      }
    })

    onBeforeUnmount(() => {
      componentAlive = false
      if (activeExitAttempt) retireExitAttempt(activeExitAttempt, true)
      isExitLocked.value = true
    })

    return {
      editingPage,
      isSaving,
      isExitLocked,
      canAcceptCommand,
      toNumberModelValue,
      handleClose,
      handleSave,
      addSortOption,
      removeSortOption,
      prepareExit,
      commitExit,
      abortExit
    }
  }
})
</script>

<style scoped>
.page-config-editor {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.52);
}

.page-config-editor__dialog {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(100%, 64rem);
  height: min(880px, calc(100vh - 32px));
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  background: var(--bg-secondary);
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
  font-family: var(--font-family-base);
  container: page-config-editor / inline-size;
}

.page-config-editor__header,
.page-config-editor__footer {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-lg) var(--spacing-2xl);
  background: var(--bg-secondary);
}

.page-config-editor__header {
  justify-content: space-between;
  border-bottom: 1px solid var(--border-color);
}

.page-config-editor__title {
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-xl);
  font-weight: 700;
  line-height: 1.3;
}

.page-config-editor__body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: var(--spacing-2xl);
}

.page-config-editor__groups {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spacing-lg);
  min-width: 0;
}

.page-config-editor__group {
  min-width: 0;
  padding: var(--spacing-lg);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-tertiary);
}

.page-config-editor__group-title {
  margin: 0 0 var(--spacing-md);
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: 700;
  line-height: 1.4;
}

.page-config-editor__fields,
.page-config-editor__sort-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spacing-lg);
  min-width: 0;
}

.page-config-editor__field {
  display: grid;
  align-content: start;
  gap: var(--spacing-xs);
  min-width: 0;
}

.page-config-editor__field > label,
.page-config-editor__icon-field > legend {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.4;
}

.page-config-editor__icon-field {
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
}

.page-config-editor__field :deep(.fun-input),
.page-config-editor__field :deep(.fun-select) {
  min-width: 0;
  min-height: 44px;
  font-family: inherit;
}

.page-config-editor__sort-heading,
.page-config-editor__sort-option-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md);
  min-width: 0;
}

.page-config-editor__sort-heading {
  flex-wrap: wrap;
  margin-bottom: var(--spacing-md);
}

.page-config-editor__sort-heading .page-config-editor__group-title {
  margin: 0;
}

.page-config-editor__sort-list {
  display: grid;
  gap: var(--spacing-md);
  min-width: 0;
}

.page-config-editor__sort-option {
  min-width: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-secondary);
}

.page-config-editor__sort-option-header {
  margin-bottom: var(--spacing-sm);
}

.page-config-editor__sort-index {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: 700;
}

.page-config-editor__button,
.page-config-editor__icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.page-config-editor__button {
  gap: var(--spacing-sm);
  padding: 0 var(--spacing-lg);
}

.page-config-editor__icon-button {
  flex: 0 0 auto;
  padding: 0;
  color: var(--text-secondary);
}

.page-config-editor__button--secondary:hover,
.page-config-editor__icon-button:hover {
  border-color: var(--color-accent);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.page-config-editor__button--primary {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
  color: var(--bg-card);
}

.page-config-editor__button--primary:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.page-config-editor__button--primary:disabled {
  border-color: var(--border-color);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: not-allowed;
}

.page-config-editor__icon-button--danger:hover {
  border-color: var(--status-error);
  background: var(--status-error-soft);
  color: var(--status-error);
}

.page-config-editor__button:focus-visible,
.page-config-editor__icon-button:focus-visible {
  outline: 3px solid var(--color-accent);
  outline-offset: 2px;
}

.page-config-editor__footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border-color);
}

@container page-config-editor (min-width: 56rem) {
  .page-config-editor__groups {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .page-config-editor__group--sort {
    grid-column: 1 / -1;
  }

  .page-config-editor__sort-fields {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .page-config-editor__button,
  .page-config-editor__icon-button {
    transition: none;
  }
}
</style>
