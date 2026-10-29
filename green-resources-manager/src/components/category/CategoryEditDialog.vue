<template>
  <div
    v-if="visible"
    class="category-dialog-overlay"
    @keydown.esc.stop="requestClose"
    @keydown.tab="trapFocus"
  >
    <div
      ref="dialogEl"
      class="category-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @click.stop
    >
      <div class="category-dialog-header">
        <h3 :id="titleId">{{ isCreate ? t('categories.edit.createTitle') : t('categories.edit.editTitle') }}</h3>
        <button class="category-dialog-close" :aria-label="t('common.close')" @click="requestClose"><AppIcon name="close" decorative size="16" /></button>
      </div>

      <div class="category-dialog-body">
        <!-- 并发冲突提示（保留输入，version 已刷新，可直接重试） -->
        <div v-if="conflictNotice" class="category-dialog-notice">{{ t('categories.edit.conflictNotice') }}</div>
        <!-- 收窄冲突提示 -->
        <div v-if="typeConflictNotice" class="category-dialog-notice category-dialog-notice-error">
          {{ t('categories.edit.typeConflictNotice') }}
        </div>
        <div v-if="serverError" class="category-dialog-notice category-dialog-notice-error">{{ serverError }}</div>

        <label class="category-field">
          <span class="category-field-label">{{ t('categories.edit.nameLabel') }} *</span>
          <input
            ref="nameInput"
            v-model="form.displayName"
            type="text"
            class="category-field-input"
            :placeholder="t('categories.edit.namePlaceholder')"
            :aria-invalid="!!nameError"
          >
          <span v-if="nameError" class="category-field-error" role="alert">{{ nameError }}</span>
          <span v-else-if="nameTakenError" class="category-field-error" role="alert">{{ t('categories.errors.CATEGORY_NAME_TAKEN') }}</span>
        </label>

        <div class="category-field category-field-icon-region">
          <span class="category-field-label">{{ t('categories.edit.iconLabel') }}</span>
          <CategoryIconPicker v-model="form.icon" :disabled="submitting" />
          <span v-if="iconError" class="category-field-error" role="alert">{{ iconError }}</span>
        </div>

        <div class="category-field">
          <span class="category-field-label">{{ t('categories.edit.colorLabel') }}</span>
          <div class="category-color-row">
            <button
              v-for="preset in COLOR_PRESETS"
              :key="preset"
              type="button"
              class="category-color-swatch"
              :class="{ active: form.color === preset }"
              :style="{ background: preset }"
              :aria-label="preset"
              :aria-pressed="form.color === preset"
              @click="form.color = preset"
            />
            <button
              type="button"
              class="category-color-none"
              :class="{ active: form.color === '' }"
              :aria-pressed="form.color === ''"
              @click="form.color = ''"
            >{{ t('categories.edit.colorNone') }}</button>
            <input
              v-model="form.color"
              type="text"
              class="category-field-input category-color-input"
              placeholder="#RRGGBB"
              :aria-label="t('categories.edit.colorLabel')"
            >
          </div>
          <span v-if="colorError" class="category-field-error" role="alert">{{ colorError }}</span>
        </div>

        <label class="category-field">
          <span class="category-field-label">{{ t('categories.edit.descriptionLabel') }}</span>
          <textarea
            v-model="form.description"
            class="category-field-input category-field-textarea"
            rows="3"
            :placeholder="t('categories.edit.descriptionPlaceholder')"
          />
          <span v-if="descriptionError" class="category-field-error" role="alert">{{ descriptionError }}</span>
        </label>

        <!-- 批 5｜父级选择：仅提示用途；system 禁用；快捷创建（lockParentToRoot）隐藏 -->
        <div v-if="!lockParentToRoot" class="category-field" data-testid="category-edit-parent-field">
          <span class="category-field-label">{{ t('categories.edit.parentLabel') }}</span>
          <p v-if="isSystem" class="category-field-hint">{{ t('categories.edit.parentSystemLocked') }}</p>
          <ParentSelector
            v-model="form.parentId"
            :categories="categories"
            :category-id="isCreate ? null : category?.id ?? null"
            :disabled="isSystem || submitting"
            :aria-label="t('categories.edit.parentLabel')"
          />
          <span v-if="parentError" class="category-field-error" role="alert" data-testid="parent-error">{{ parentError }}</span>
        </div>

        <fieldset class="category-field category-types-field">
          <legend class="category-field-label">{{ t('categories.edit.typesLabel') }}</legend>
          <p v-if="isSystem" class="category-field-hint">{{ t('categories.edit.typesSystemReadonly') }}</p>
          <p v-else class="category-field-hint">{{ t('categories.edit.typesUnlimitedHint') }}</p>
          <div class="category-types-grid">
            <label
              v-for="identity in ALL_IDENTITIES"
              :key="identity"
              class="category-type-option"
            >
              <input
                type="checkbox"
                :value="identity"
                v-model="form.allowedResourceTypes"
                :disabled="isSystem"
              >
              <span>{{ t('categories.types.' + identity) }}</span>
            </label>
          </div>
        </fieldset>
      </div>

      <div class="category-dialog-footer">
        <button class="category-btn" @click="requestClose">{{ t('categories.edit.cancel') }}</button>
        <button
          class="category-btn category-btn-primary"
          :disabled="!canSubmit || submitting"
          @click="submit"
        >{{ t('categories.edit.save') }}</button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, reactive, computed, watch, nextTick, onBeforeUnmount, type PropType } from 'vue'
import i18n from '../../locales'
import AppIcon from '../common/AppIcon.vue'
import ParentSelector from './center/ParentSelector.vue'
import CategoryIconPicker from './CategoryIconPicker.vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import categoryIconKeys from '../../../shared/category-icon-keys.json'
import confirmService from '../../utils/ConfirmService'
import type { CategoryRecord } from '../../types/category'

const ALL_IDENTITIES = [
  'games', 'software', 'manga', 'singleImage', 'video', 'videoFolder',
  'novel', 'website', 'audio', 'audioFolder', 'other',
]

const COLOR_PRESETS = ['#e05252', '#e0a052', '#52a852', '#5285e0', '#8a52e0', '#e052b8']

const NAME_MAX = 50
const ICON_MAX = 16
// Packaged allowlist shared with persistence; only exact registry IDs bypass the legacy text limit.
const CATEGORY_ICON_IDS = new Set(categoryIconKeys.flatMap((key) => [key, `icon:${key}`]))
const DESCRIPTION_MAX = 500
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/
const COLOR_RE = /^#[0-9a-fA-F]{6}$/

/** 层级三码：服务端拒绝时在父级字段内联呈现（批 5），不落入通用 serverError。 */
const HIERARCHY_ERROR_CODES: ReadonlySet<string> = new Set([
  'CATEGORY_INVALID_PARENT',
  'CATEGORY_PARENT_CYCLE',
  'CATEGORY_PARENT_DEPTH_EXCEEDED',
])

interface SessionOperation {
  sessionId: number
}

let dialogSeq = 0

export default defineComponent({
  name: 'CategoryEditDialog',
  components: { AppIcon, ParentSelector, CategoryIconPicker },
  props: {
    visible: { type: Boolean, default: false },
    /** 'create' | 'edit' */
    mode: { type: String, default: 'create' },
    category: { type: Object as PropType<CategoryRecord | null>, default: null },
    /** 父级候选来源（renderer 已加载权威列表投影；本组件零 IPC）。 */
    categories: { type: Array as PropType<CategoryRecord[]>, default: () => [] },
    /**
     * 快捷创建锁定根级（CategoryPickerDialog 内嵌新建专用）：
     * 隐藏父级控件，提交恒为显式 parentId: null；完整父级选择走分类中心。
     */
    lockParentToRoot: { type: Boolean, default: false },
  },
  emits: ['close', 'saved', 'conflict'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const titleId = `category-edit-dialog-title-${++dialogSeq}`
    const dialogEl = ref<HTMLElement | null>(null)
    const nameInput = ref<HTMLInputElement | null>(null)

    const form = reactive({
      displayName: '',
      icon: '',
      color: '',
      description: '',
      allowedResourceTypes: [] as string[],
      /** 选中的父分类 id；null = 根级（提交恒为显式 null，绝不误传 undefined）。 */
      parentId: null as string | null,
    })
    const expectedVersion = ref(1)
    const submitting = ref(false)
    const serverError = ref('')
    const nameTakenError = ref(false)
    const conflictNotice = ref(false)
    const typeConflictNotice = ref(false)
    /** 层级三码内联错误（CATEGORY_INVALID_PARENT / PARENT_CYCLE / PARENT_DEPTH_EXCEEDED）。 */
    const parentError = ref('')
    let previousFocus: HTMLElement | null = null
    let presentationSessionId = 0
    let presentationActive = false
    let disposed = false
    let lastMode: string | undefined
    let lastCategoryId: string | null | undefined
    let activeSubmitOperation: SessionOperation | null = null
    let activeCloseOperation: SessionOperation | null = null

    const isCreate = computed(() => props.mode === 'create')
    const isSystem = computed(() => !!props.category && props.category.kind === 'system')

    const cp = (s: string) => Array.from(s).length

    const nameError = computed(() => {
      const value = form.displayName.normalize('NFC').trim()
      if (value.length === 0) return t('categories.edit.nameRequired')
      if (cp(value) > NAME_MAX) return t('categories.edit.nameTooLong', { max: NAME_MAX })
      if (CONTROL_CHAR_RE.test(value)) return t('categories.edit.nameControlChars')
      return ''
    })
    const iconError = computed(() => {
      const value = form.icon.normalize('NFC').trim()
      if (cp(value) > ICON_MAX && !CATEGORY_ICON_IDS.has(value)) return t('categories.edit.iconTooLong', { max: ICON_MAX })
      if (CONTROL_CHAR_RE.test(value)) return t('categories.edit.nameControlChars')
      return ''
    })
    const colorError = computed(() => {
      const value = form.color.trim()
      if (value !== '' && !COLOR_RE.test(value)) return t('categories.edit.colorInvalid')
      return ''
    })
    const descriptionError = computed(() => {
      const value = form.description.normalize('NFC').trim()
      if (cp(value) > DESCRIPTION_MAX) return t('categories.edit.descriptionTooLong', { max: DESCRIPTION_MAX })
      if (CONTROL_CHAR_RE.test(value)) return t('categories.edit.nameControlChars')
      return ''
    })

    const canSubmit = computed(() =>
      !nameError.value && !iconError.value && !colorError.value && !descriptionError.value
    )

    const isDirty = computed(() => {
      if (isCreate.value) {
        return form.displayName !== '' || form.icon !== '' || form.color !== '' ||
          form.description !== '' || form.allowedResourceTypes.length > 0 ||
          form.parentId !== null
      }
      const c = props.category
      if (!c) return false
      return form.displayName !== c.displayName || form.icon !== c.icon ||
        form.color !== c.color || form.description !== c.description ||
        form.parentId !== (c.parentId ?? null) ||
        JSON.stringify([...form.allowedResourceTypes].sort()) !== JSON.stringify([...c.allowedResourceTypes].sort())
    })

    function resetForm(): void {
      serverError.value = ''
      nameTakenError.value = false
      conflictNotice.value = false
      typeConflictNotice.value = false
      parentError.value = ''
      if (props.category) {
        form.displayName = props.category.displayName
        form.icon = props.category.icon
        form.color = props.category.color
        form.description = props.category.description
        form.allowedResourceTypes = [...props.category.allowedResourceTypes]
        // 回显既有合法父级；system 恒为 null（控件禁用，提交不携带 parentId）。
        form.parentId = props.category.parentId ?? null
        expectedVersion.value = props.category.version
      } else {
        form.displayName = ''
        form.icon = ''
        form.color = ''
        form.description = ''
        form.allowedResourceTypes = []
        form.parentId = null // 新建默认根级（快捷创建也锁定此值）
        expectedVersion.value = 1
      }
    }

    function isCurrentPresentation(sessionId: number): boolean {
      return !disposed && presentationActive && props.visible && presentationSessionId === sessionId
    }

    function invalidatePresentation(): void {
      presentationSessionId += 1
      presentationActive = false
      activeSubmitOperation = null
      activeCloseOperation = null
      submitting.value = false
    }

    function beginPresentation(captureFocus: boolean): void {
      if (captureFocus) previousFocus = document.activeElement as HTMLElement | null
      presentationSessionId += 1
      presentationActive = true
      activeSubmitOperation = null
      activeCloseOperation = null
      submitting.value = false
      resetForm()

      const sessionId = presentationSessionId
      nextTick(() => {
        if (!isCurrentPresentation(sessionId)) return
        nameInput.value?.focus()
      })
    }

    // sync observes false→true even when both prop writes happen in one render tick.
    // The tracked identity is mode + stable category id; a same-id version refresh
    // stays in the current presentation and preserves an in-progress edit.
    watch(
      () => [props.visible, props.mode, props.category?.id ?? null] as const,
      ([visible, mode, categoryId]) => {
        const modeChanged = lastMode !== mode
        const categoryChanged = lastCategoryId !== categoryId
        lastMode = mode
        lastCategoryId = categoryId

        const wasActive = presentationActive
        if (!visible) {
          if (wasActive) {
            invalidatePresentation()
            const focusTarget = previousFocus
            previousFocus = null
            if (focusTarget) {
              try { focusTarget.focus() } catch (_) { /* 忽略 */ }
            }
          }
          return
        }

        if (!wasActive || modeChanged || categoryChanged) {
          beginPresentation(!wasActive)
        }
      },
      { immediate: true, flush: 'sync' },
    )

    onBeforeUnmount(() => {
      disposed = true
      invalidatePresentation()
    })

    /**
     * 批 5：放弃脏编辑确认改走 ConfirmService 应用内模态（GlobalDialogHost 注入）。
     * - 无改动直接关闭；有改动先确认；
     * - 取消 → 保持打开、零写 IPC；
     * - 进行中不叠加第二个确认框；卸载后晚到的确认结果不执行陈旧动作。
     */
    async function requestClose(): Promise<void> {
      if (!presentationActive || !props.visible || disposed) return
      if (!isDirty.value) {
        emit('close')
        return
      }
      if (activeCloseOperation) return

      const operation: SessionOperation = { sessionId: presentationSessionId }
      activeCloseOperation = operation
      const isCurrentOperation = () =>
        isCurrentPresentation(operation.sessionId) && activeCloseOperation === operation

      try {
        const confirmed = await confirmService.confirm(
          t('categories.edit.discardConfirm'),
          t('categories.edit.discardTitle'),
          false,
        )
        if (!isCurrentOperation()) return
        if (!confirmed) return
        emit('close')
      } catch (error) {
        if (!isCurrentOperation()) return
        throw error
      } finally {
        if (isCurrentOperation()) activeCloseOperation = null
      }
    }

    /** 焦点循环限制在对话框内 */
    function trapFocus(event: KeyboardEvent): void {
      const root = dialogEl.value
      if (!root) return
      const focusables = root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    function errorText(code: string | undefined): string {
      const key = `categories.errors.${code || ''}`
      const translated = code ? t(key) : ''
      if (!code || translated === key) return t('categories.errors.fallback')
      return translated
    }

    async function submit(): Promise<void> {
      if (!presentationActive || !props.visible || disposed) return
      if (!canSubmit.value || submitting.value) return

      const isCreateAtSubmit = props.mode === 'create'
      const categoryAtSubmit = props.category
      const categoryIdAtSubmit = categoryAtSubmit?.id ?? null
      if (!isCreateAtSubmit && categoryIdAtSubmit === null) return
      const expectedVersionAtSubmit = expectedVersion.value
      const isSystemAtSubmit = categoryAtSubmit?.kind === 'system'
      const submittedValues = {
        displayName: form.displayName,
        icon: form.icon,
        color: form.color.trim(),
        description: form.description,
        allowedResourceTypes: Array.isArray(form.allowedResourceTypes) ? [...form.allowedResourceTypes] : [],
        parentId: form.parentId ?? null,
      }
      const operation: SessionOperation = { sessionId: presentationSessionId }
      activeSubmitOperation = operation
      const isCurrentOperation = () =>
        isCurrentPresentation(operation.sessionId) && activeSubmitOperation === operation

      submitting.value = true
      serverError.value = ''
      nameTakenError.value = false
      typeConflictNotice.value = false
      parentError.value = ''
      const apiObj = (window as any).electronAPI
      try {
        let result: any
        if (isCreateAtSubmit) {
          // Fix1：allowedResourceTypes 必须是 IPC 可结构化克隆的普通数组。
          // 直接传 Vue reactive 代理数组会让 ipcRenderer.invoke 抛
          // “An object could not be cloned” → 被 catch 折叠成 DATABASE_ERROR。
          // 批 5：parentId 显式携带（null=根级），绝不误传 undefined。
          result = await apiObj.categoryCreate({
            displayName: submittedValues.displayName,
            icon: submittedValues.icon,
            color: submittedValues.color,
            description: submittedValues.description,
            allowedResourceTypes: submittedValues.allowedResourceTypes,
            parentId: submittedValues.parentId,
          })
        } else {
          if (categoryIdAtSubmit === null) return
          const updates: any = {
            displayName: submittedValues.displayName,
            icon: submittedValues.icon,
            color: submittedValues.color,
            description: submittedValues.description,
          }
          if (!isSystemAtSubmit) {
            updates.allowedResourceTypes = submittedValues.allowedResourceTypes
            // 批 5：自定义分类显式提交父级（null=移到根；system 协议不变、不携带该字段）。
            updates.parentId = submittedValues.parentId
          }
          result = await apiObj.categoryUpdate({
            categoryId: categoryIdAtSubmit,
            expectedVersion: expectedVersionAtSubmit,
            updates,
          })
        }
        if (!isCurrentOperation()) return

        if (result && result.ok) {
          emit('saved', result.data.category)
          if (!isCurrentOperation()) return
          emit('close')
          return
        }
        const code = result && result.code
        if (code === 'CATEGORY_NAME_TAKEN') {
          nameTakenError.value = true
        } else if (code === 'VERSION_CONFLICT' && !isCreateAtSubmit) {
          // v3 §3.4：不关闭、保留输入，仅刷新 expectedVersion 并提示可重试；
          // 同时 emit('conflict') 通知父级整表重载（categoryList + counts）+ 冲突 toast
          conflictNotice.value = true
          if (categoryIdAtSubmit === null) return
          try {
            const fresh = await apiObj.categoryGet({ categoryId: categoryIdAtSubmit })
            if (!isCurrentOperation()) return
            if (fresh && fresh.ok && fresh.data) expectedVersion.value = fresh.data.category.version
          } catch (_) {
            if (!isCurrentOperation()) return
            /* 保持旧 version，重试仍会冲突并再次刷新 */
          }
          if (!isCurrentOperation()) return
          emit('conflict')
        } else if (code === 'CATEGORY_MEMBERS_TYPE_CONFLICT') {
          typeConflictNotice.value = true
        } else if (typeof code === 'string' && HIERARCHY_ERROR_CODES.has(code)) {
          // 批 5：层级三码内联呈现——对话框保持打开、输入与父级选择保留、submitting 复位。
          parentError.value = errorText(code)
        } else {
          serverError.value = errorText(code)
        }
      } catch (_) {
        if (!isCurrentOperation()) return
        // 内部诊断只记录固定标签与脱敏结果，绝不输出异常原文/堆栈/路径/用户输入
        console.warn('[CategoryEditDialog] submit 失败，已脱敏为 DATABASE_ERROR')
        serverError.value = errorText('DATABASE_ERROR')
      } finally {
        if (isCurrentOperation()) {
          activeSubmitOperation = null
          submitting.value = false
        }
      }
    }

    return {
      t,
      titleId, dialogEl, nameInput,
      form, submitting, serverError, nameTakenError, conflictNotice, typeConflictNotice,
      parentError,
      isCreate, isSystem,
      nameError, iconError, colorError, descriptionError, canSubmit,
      requestClose, trapFocus, submit,
      ALL_IDENTITIES, COLOR_PRESETS,
    }
  },
})
</script>

<style scoped>
.category-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-overlay);
}
.category-dialog {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: min(520px, 92vw);
  max-height: 86vh;
  max-height: min(86vh, calc(100dvh - var(--spacing-lg) - var(--spacing-lg)));
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-popover));
  background-image: var(--surface-sheet-highlight, none);
  color: var(--text-primary);
  box-shadow: var(--surface-sheet-shadow, var(--shadow-lg));
  backdrop-filter: var(--surface-sheet-filter, none);
  -webkit-backdrop-filter: var(--surface-sheet-filter, none);
}
.category-dialog-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  padding: var(--spacing-md) var(--spacing-lg);
  border-bottom: 1px solid var(--surface-border-color, var(--border-color));
  color: var(--text-primary);
}
.category-dialog-header h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}
.category-dialog-close {
  display: inline-flex;
  flex: 0 0 44px;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-dialog-close:hover {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}
.category-dialog-close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-dialog-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--spacing-md);
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: var(--spacing-md) var(--spacing-lg);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.category-dialog-notice {
  padding: var(--spacing-sm) var(--spacing-md);
  border-inline-start: 3px solid var(--status-warning);
  border-radius: var(--radius-md);
  background: var(--status-warning-soft);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}
.category-dialog-notice-error {
  border-inline-start-color: var(--status-error);
  background: var(--status-error-soft);
  color: var(--text-primary);
}
.category-field {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
  border: none;
  padding: 0;
  margin: 0;
}
.category-field-label {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}
.category-field-input {
  box-sizing: border-box;
  width: 100%;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-field-input::placeholder {
  color: var(--text-tertiary);
  opacity: 1;
}
.category-field-input:focus-visible {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}
.category-field-icon-region {
  gap: var(--spacing-sm);
}
.category-dialog-body :deep(.parent-selector__control) {
  box-sizing: border-box;
  width: 100%;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-dialog-body :deep(.parent-selector__control:focus-visible) {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}
.category-dialog-body :deep(.parent-selector__control:disabled) {
  color: var(--text-disabled);
  cursor: not-allowed;
}
.category-dialog-body :deep(.parent-selector > .category-field-hint) {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  opacity: 1;
}
.category-field-icon-region :deep(.category-icon-picker) {
  min-width: 0;
  color: var(--text-primary);
}
.category-field-icon-region :deep(.category-icon-picker__current) {
  min-width: 0;
  min-height: 44px;
}
.category-field-icon-region :deep(.category-icon-picker__current-label),
.category-field-icon-region :deep(.category-icon-picker__unknown),
.category-field-icon-region :deep(.category-icon-picker__choices-title) {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}
.category-field-icon-region :deep(.category-icon-picker__preview) {
  border-color: var(--border-color-input);
  background: var(--bg-input);
}
.category-field-icon-region :deep(.category-icon-picker__choices) {
  box-sizing: border-box;
  min-width: 0;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-lg);
  background: var(--bg-input);
}
.category-field-icon-region :deep(.category-icon-picker__choice) {
  position: relative;
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-xs);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: center;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-field-icon-region :deep(.category-icon-picker__choice-label) {
  max-width: 100%;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.category-field-icon-region :deep(.category-icon-picker__choice-check) {
  position: absolute;
  inset-block-start: var(--spacing-xs);
  inset-inline-end: var(--spacing-xs);
  color: var(--color-primary);
}
.category-field-icon-region :deep(.category-icon-picker__choice:hover:not(:disabled)),
.category-field-icon-region :deep(.category-icon-picker__none:hover:not(:disabled)) {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
}
.category-field-icon-region :deep(.category-icon-picker__choice--selected),
.category-field-icon-region :deep(.category-icon-picker__none--selected) {
  border-color: var(--color-primary);
  background: var(--action-secondary-bg);
  color: var(--text-primary);
}
.category-field-icon-region :deep(.category-icon-picker__choice--selected:hover:not(:disabled)),
.category-field-icon-region :deep(.category-icon-picker__none--selected:hover:not(:disabled)) {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}
.category-field-icon-region :deep(.category-icon-picker__choice:focus-visible),
.category-field-icon-region :deep(.category-icon-picker__none:focus-visible),
.category-field-icon-region :deep(.category-icon-picker__custom summary:focus-visible),
.category-field-icon-region :deep(.category-field-icon:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-field-icon-region :deep(.category-icon-picker__choice-check),
.category-field-icon-region :deep(.category-icon-picker__none-check) {
  color: var(--color-primary);
}
.category-field-icon-region :deep(.category-icon-picker__none) {
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-field-icon-region :deep(.category-icon-picker__none:hover:not(:disabled)) {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
}
.category-field-icon-region :deep(.category-icon-picker__none--selected) {
  border-color: var(--color-primary);
  background: var(--action-secondary-bg);
  color: var(--text-primary);
}
.category-field-icon-region :deep(.category-icon-picker__none--selected:hover:not(:disabled)) {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}
.category-field-icon-region :deep(.category-icon-picker__custom) {
  padding-top: var(--spacing-xs);
  border-top: 1px solid var(--border-color);
}
.category-field-icon-region :deep(.category-icon-picker__custom summary) {
  min-height: var(--control-min-block-size);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}
.category-field-icon-region :deep(.category-field-icon) {
  box-sizing: border-box;
  width: 100%;
  max-width: none;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-field-icon-region :deep(.category-field-icon:disabled),
.category-field-icon-region :deep(.category-icon-picker__choice:disabled),
.category-field-icon-region :deep(.category-icon-picker__none:disabled) {
  color: var(--text-disabled);
  cursor: not-allowed;
  opacity: 0.6;
}
.category-field-textarea {
  resize: vertical;
}
.category-field-error {
  display: block;
  padding-inline-start: var(--spacing-xs);
  border-inline-start: 2px solid var(--status-error);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}
.category-field-hint {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  opacity: 1;
}
.category-color-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}
.category-color-swatch {
  box-sizing: border-box;
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border: 2px solid var(--border-color);
  border-radius: 50%;
  cursor: pointer;
}
.category-color-swatch.active {
  border-color: var(--color-primary);
}
.category-color-swatch:focus-visible,
.category-color-none:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-color-none {
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-md);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  font-family: var(--font-family-base);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-color-none:hover {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
}
.category-color-none.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}
.category-color-input {
  max-width: 110px;
}
.category-types-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: var(--spacing-xs) var(--spacing-md);
  min-width: 0;
}
.category-type-option {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  min-height: var(--control-min-block-size);
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.category-type-option input {
  accent-color: var(--color-primary);
}
.category-type-option input:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-type-option input:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.category-dialog-footer {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--spacing-sm);
  padding: var(--spacing-md) var(--spacing-lg);
  border-top: 1px solid var(--surface-border-color, var(--border-color));
}
.category-btn {
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-md);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  font-family: var(--font-family-base);
  font-size: var(--control-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-btn:hover:not(:disabled) {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
}
.category-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--action-primary-fg);
}
.category-btn-primary:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}
.category-btn-primary:active:not(:disabled) {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
}
.category-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
