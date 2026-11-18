<template>
  <div
    v-if="visible"
    class="category-dialog-overlay"
    @keydown.esc.stop="close"
    @keydown.tab="trapFocus"
  >
    <div
      ref="dialogEl"
      class="category-dialog category-picker-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @click.stop
    >
      <div class="category-dialog-header">
        <h3 :id="titleId">{{ title }}</h3>
        <button class="category-dialog-close" :aria-label="t('common.close')" @click="close"><AppIcon name="close" decorative size="16" /></button>
      </div>

      <div class="category-dialog-body">
        <div v-if="tooMany" class="category-dialog-notice category-dialog-notice-error">
          {{ t('categories.picker.tooMany', { max: 500 }) }}
        </div>
        <div v-if="skippedCount > 0" class="category-dialog-notice">
          {{ t('categories.picker.skippedInvalid', { count: skippedCount }) }}
        </div>
        <div v-if="serverError" class="category-dialog-notice category-dialog-notice-error">{{ serverError }}</div>

        <button class="category-btn category-picker-create" @click="showCreateDialog = true">
          ＋ {{ t('categories.picker.create') }}
        </button>
        <!-- 批 5：快捷创建保持根级；完整父级选择引导前往分类中心 -->
        <p class="category-picker-create-hint" data-testid="picker-create-root-hint">
          {{ t('categories.picker.createRootHint') }}
        </p>

        <div v-if="loading" class="category-picker-state">{{ t('categories.center.loading') }}</div>
        <div v-else-if="customCategories.length === 0" class="category-picker-state">
          {{ t('categories.picker.empty') }}
        </div>
        <ul v-else class="category-picker-list">
          <li v-for="cat in customCategories" :key="cat.id" class="category-picker-row">
            <label class="category-picker-option" :class="{ disabled: isIncompatible(cat) }">
              <input
                type="checkbox"
                :value="cat.id"
                v-model="checkedIds"
                :disabled="isIncompatible(cat)"
              >
              <span class="category-picker-icon" aria-hidden="true"><AppIcon :name="resolveIconKey(cat.icon || '')" decorative size="18" /></span>
              <span class="category-picker-name">{{ cat.displayName }}</span>
              <span v-if="cat.isHidden" class="category-picker-badge">{{ t('categories.card.hiddenBadge') }}</span>
              <span
                v-if="cat.allowedResourceTypes.length > 0"
                class="category-picker-badge category-picker-types"
              >{{ t('categories.picker.allowedTypesBadge', { types: typesLabel(cat) }) }}</span>
            </label>
            <p v-if="isIncompatible(cat)" class="category-picker-reason">{{ t('categories.picker.notAllowedHint') }}</p>
          </li>
        </ul>
      </div>

      <div class="category-dialog-footer">
        <button class="category-btn" @click="close">{{ t('categories.picker.cancel') }}</button>
        <button
          class="category-btn category-btn-primary"
          :disabled="!canApply || submitting"
          @click="apply"
        >{{ t('categories.picker.apply') }}</button>
      </div>
    </div>

    <!-- 内嵌新建分类（快捷创建：锁定根级、显式 parentId:null；创建成功后自动勾选） -->
    <CategoryEditDialog
      :visible="showCreateDialog"
      mode="create"
      :category="null"
      :categories="categories"
      lock-parent-to-root
      @close="showCreateDialog = false"
      @saved="handleCreated"
      @conflict="handleEmbeddedConflict"
    />
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, watch, nextTick, onBeforeUnmount, type PropType } from 'vue'
import i18n from '../../locales'
import CategoryEditDialog from './CategoryEditDialog.vue'
import AppIcon from '../common/AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import { RAW_TYPE_TO_CATEGORY_IDENTITY } from '../../utils/categoryMemberRef'
import type { CategoryMembersApplyInput, CategoryRecord, CategoryMemberRef } from '../../types/category'

const MEMBERS_MAX = 500
let dialogSeq = 0

export default defineComponent({
  name: 'CategoryPickerDialog',
  components: { CategoryEditDialog, AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    /** 'single' | 'batchAdd' | 'batchRemove' */
    mode: { type: String, default: 'single' },
    members: { type: Array as PropType<CategoryMemberRef[]>, default: () => [] },
    /** 构造引用时被剔除的无效项数 */
    skippedCount: { type: Number, default: 0 },
  },
  emits: ['close', 'applied'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const titleId = `category-picker-dialog-title-${++dialogSeq}`
    const dialogEl = ref<HTMLElement | null>(null)
    const categories = ref<CategoryRecord[]>([])
    const checkedIds = ref<string[]>([])
    const initialIds = ref<string[]>([])
    const loading = ref(false)
    const submitting = ref(false)
    const serverError = ref('')
    const showCreateDialog = ref(false)
    let previousFocus: HTMLElement | null = null

    interface ApplyOperation {
      presentationId: number
      operationId: number
    }

    let presentationSequence = 0
    let activePresentationId = 0
    let activePresentationIdentity: string | null = null
    let presentationActive = false
    let operationSequence = 0
    let activeApplyOperation: ApplyOperation | null = null
    let disposed = false

    const customCategories = computed(() =>
      categories.value
        .filter((c) => c.kind === 'custom')
        .sort((a, b) => a.sortOrder - b.sortOrder)
    )

    const tooMany = computed(() => props.members.length > MEMBERS_MAX)

    const title = computed(() => {
      if (props.mode === 'batchAdd') return t('categories.picker.titleBatchAdd', { count: props.members.length })
      if (props.mode === 'batchRemove') return t('categories.picker.titleBatchRemove', { count: props.members.length })
      return t('categories.picker.titleSingle')
    })

    /** 本次成员的规范身份集合（前端展示层预估；服务端仍复验） */
    const memberIdentities = computed(() => {
      const set = new Set<string>()
      for (const m of props.members) {
        const identity = RAW_TYPE_TO_CATEGORY_IDENTITY[m.resourceType]
        if (identity) set.add(identity)
        else return null // 未知类型 → 判断不可靠，全部放行到服务端
      }
      return set
    })

    /** 明显不兼容（仅 add 语义下禁用；remove 不受限） */
    function isIncompatible(cat: CategoryRecord): boolean {
      if (props.mode === 'batchRemove') return false
      if (cat.allowedResourceTypes.length === 0) return false
      const identities = memberIdentities.value
      if (!identities) return false // 判断不可靠 → 放行，让服务端裁决
      for (const identity of identities) {
        if (!cat.allowedResourceTypes.includes(identity)) return true
      }
      return false
    }

    function typesLabel(cat: CategoryRecord): string {
      return cat.allowedResourceTypes
        .map((identity) => {
          const key = `categories.types.${identity}`
          const translated = t(key)
          return translated === key ? identity : translated
        })
        .join(' / ')
    }

    const diff = computed(() => {
      if (props.mode === 'batchAdd') {
        return { addCategoryIds: [...checkedIds.value], removeCategoryIds: [] as string[] }
      }
      if (props.mode === 'batchRemove') {
        return { addCategoryIds: [] as string[], removeCategoryIds: [...checkedIds.value] }
      }
      const initial = new Set(initialIds.value)
      const checked = new Set(checkedIds.value)
      return {
        addCategoryIds: [...checked].filter((id) => !initial.has(id)),
        removeCategoryIds: [...initial].filter((id) => !checked.has(id)),
      }
    })

    const canApply = computed(() => {
      if (tooMany.value || props.members.length === 0) return false
      const d = diff.value
      return d.addCategoryIds.length + d.removeCategoryIds.length > 0
    })

    // 修复轮：operation token —— 关闭/重开/卸载后，旧一轮的晚到异步结果一律丢弃，
    // 不覆盖新一轮打开状态；同一轮内也不会重复发起加载
    let loadToken = 0

    /**
     * 用规范资源类型与 ID 构建会话身份；调用方重建数组或调整同一批成员顺序时，不重启会话。
     */
    function presentationIdentity(): string {
      const members = props.members
        .map(({ resourceType, resourceId }) => {
          const rawType = resourceType.trim()
          const typeIdentity = Object.prototype.hasOwnProperty.call(RAW_TYPE_TO_CATEGORY_IDENTITY, rawType)
            ? RAW_TYPE_TO_CATEGORY_IDENTITY[rawType] ?? rawType
            : rawType
          return [typeIdentity, resourceId.trim()] as const
        })
        .sort(([typeA, idA], [typeB, idB]) => {
          if (typeA !== typeB) return typeA < typeB ? -1 : 1
          if (idA !== idB) return idA < idB ? -1 : 1
          return 0
        })
      return JSON.stringify([props.mode, members])
    }

    function isCurrentPresentation(presentationId: number): boolean {
      return !disposed && presentationActive && props.visible && activePresentationId === presentationId
    }

    function isCurrentApply(operation: ApplyOperation): boolean {
      return isCurrentPresentation(operation.presentationId) &&
        activeApplyOperation?.operationId === operation.operationId
    }

    function invalidatePresentation(): void {
      presentationSequence += 1
      activePresentationId = presentationSequence
      activePresentationIdentity = null
      presentationActive = false
      activeApplyOperation = null
      submitting.value = false
    }

    function beginPresentation(identity: string, captureFocus: boolean): void {
      if (captureFocus) previousFocus = document.activeElement as HTMLElement | null

      const presentationId = ++presentationSequence
      activePresentationId = presentationId
      activePresentationIdentity = identity
      presentationActive = true
      activeApplyOperation = null
      submitting.value = false
      categories.value = []
      checkedIds.value = []
      initialIds.value = []
      serverError.value = ''
      showCreateDialog.value = false
      loadCategories()

      nextTick(() => {
        if (!isCurrentPresentation(presentationId)) return
        const first = dialogEl.value?.querySelector<HTMLElement>('button, input')
        first?.focus()
      })
    }

    async function loadCategories(): Promise<void> {
      const token = ++loadToken
      loading.value = true
      serverError.value = ''
      try {
        const apiObj = (window as any).electronAPI
        const result = await apiObj.categoryList()
        if (token !== loadToken) return // 晚到结果丢弃
        if (result && result.ok && result.data) {
          categories.value = result.data.categories
        }
        if (props.mode === 'single' && props.members.length === 1) {
          const owned = await apiObj.categoriesForResource({
            resourceType: props.members[0].resourceType,
            resourceId: props.members[0].resourceId,
          })
          if (token !== loadToken) return // 晚到结果丢弃
          if (owned && owned.ok && owned.data) {
            initialIds.value = [...owned.data.categoryIds]
            checkedIds.value = [...owned.data.categoryIds]
          }
        }
      } catch (_) {
        if (token === loadToken) serverError.value = errorText('DATABASE_ERROR')
      } finally {
        if (token === loadToken) loading.value = false
      }
    }

    // 可见会话按模式和成员身份隔离；相同成员的新数组不重启加载或作废当前操作。
    watch(
      () => [props.visible, presentationIdentity()] as const,
      ([visible, identity]) => {
        if (disposed) return
        if (!visible) {
          if (!presentationActive) return
          loadToken++ // 作废上一 presentation 正在进行的分类或成员加载
          invalidatePresentation()
          const focusTarget = previousFocus
          previousFocus = null
          if (focusTarget) {
            try { focusTarget.focus() } catch (_) { /* 忽略 */ }
          }
          return
        }

        if (!presentationActive || activePresentationIdentity !== identity) {
          beginPresentation(identity, !presentationActive)
        }
      },
      { immediate: true, flush: 'sync' },
    )

    onBeforeUnmount(() => {
      disposed = true
      loadToken++ // 卸载后丢弃一切晚到结果
      invalidatePresentation()
    })

    function close(): void {
      emit('close')
    }

    function trapFocus(event: KeyboardEvent): void {
      const root = dialogEl.value
      if (!root || showCreateDialog.value) return
      const focusables = root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled])'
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

    /** 修复轮：内嵌编辑对话框冲突 → 重载本对话框分类列表（不留过期列表） */
    function handleEmbeddedConflict(): void {
      loadCategories()
    }

    function handleCreated(category: CategoryRecord): void {
      showCreateDialog.value = false
      categories.value = [...categories.value, category]
      if (!checkedIds.value.includes(category.id)) {
        checkedIds.value = [...checkedIds.value, category.id]
      }
    }

    /**
     * 一次 categoryMembersApply 原子提交（v3 §4.2）——
     * 禁止循环调用 categoryMembersAdd/Remove；失败保持勾选供重试。
     */
    async function apply(): Promise<void> {
      if (!presentationActive || disposed || !props.visible || !canApply.value || submitting.value) return

      const currentDiff = diff.value
      const input: CategoryMembersApplyInput = {
        members: props.members.map(({ resourceType, resourceId }) => ({ resourceType, resourceId })),
        addCategoryIds: [...currentDiff.addCategoryIds],
        removeCategoryIds: [...currentDiff.removeCategoryIds],
      }
      const operation: ApplyOperation = {
        presentationId: activePresentationId,
        operationId: ++operationSequence,
      }
      activeApplyOperation = operation
      submitting.value = true
      serverError.value = ''
      try {
        const result = await (window as any).electronAPI.categoryMembersApply(input)
        if (!isCurrentApply(operation)) return
        if (result && result.ok) {
          emit('applied', result.data)
          await nextTick()
          if (!isCurrentApply(operation)) return
          emit('close')
          return
        }
        serverError.value = errorText(result && result.code)
      } catch (_) {
        if (!isCurrentApply(operation)) return
        serverError.value = errorText('DATABASE_ERROR')
      } finally {
        if (isCurrentApply(operation)) {
          activeApplyOperation = null
          submitting.value = false
        }
      }
    }

    return {
      t,
      resolveIconKey,
      titleId, dialogEl,
      categories, customCategories, checkedIds, loading, submitting, serverError,
      showCreateDialog, tooMany, title,
      isIncompatible, typesLabel, canApply,
      close, trapFocus, apply, handleCreated, handleEmbeddedConflict,
      // 测试可见
      diff, loadCategories,
    }
  },
})
</script>

<style scoped>
.category-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 3050;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-overlay);
}
.category-picker-dialog {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: min(460px, 92vw);
  max-height: 80vh;
  max-height: min(80vh, calc(100dvh - var(--spacing-lg) - var(--spacing-lg)));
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
.category-picker-dialog .category-dialog-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  padding: var(--spacing-md) var(--spacing-lg);
  border-bottom: 1px solid var(--surface-border-color, var(--border-color));
  color: var(--text-primary);
}
.category-picker-dialog .category-dialog-header h3 {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-dialog-close {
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
.category-picker-dialog .category-dialog-close:hover {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}
.category-picker-dialog .category-dialog-close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-picker-dialog .category-dialog-body {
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
.category-picker-dialog .category-dialog-notice {
  min-width: 0;
  padding: var(--spacing-sm) var(--spacing-md);
  border-inline-start: 3px solid var(--status-warning);
  border-radius: var(--radius-md);
  background: var(--status-warning-soft);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-dialog-notice-error {
  border-inline-start-color: var(--status-error);
  background: var(--status-error-soft);
  color: var(--text-primary);
}
.category-picker-dialog .category-picker-create {
  align-self: flex-start;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-create-hint {
  min-width: 0;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-state {
  min-width: 0;
  padding: var(--spacing-md) 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.category-picker-dialog .category-picker-row {
  min-width: 0;
}
.category-picker-dialog .category-picker-option {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-sm);
  min-width: 0;
  min-height: var(--control-min-block-size);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-lg);
  color: var(--text-primary);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-picker-dialog .category-picker-option > input {
  flex: 0 0 auto;
  accent-color: var(--color-primary);
}
.category-picker-dialog .category-picker-option > input:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-picker-dialog .category-picker-option > .category-picker-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
}
.category-picker-dialog .category-picker-name {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--text-primary);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-badge {
  flex: 0 1 auto;
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  padding: 1px var(--spacing-sm);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-pill);
  background: var(--action-secondary-bg);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-reason {
  min-width: 0;
  margin-block: 0;
  margin-inline-start: calc(30px + var(--spacing-sm));
  padding-inline-start: var(--spacing-xs);
  border-inline-start: 2px solid var(--status-warning);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}
.category-picker-dialog .category-picker-option.disabled {
  color: var(--text-secondary);
  cursor: not-allowed;
  opacity: 1;
}
.category-picker-dialog .category-picker-option.disabled .category-picker-name {
  color: var(--text-secondary);
}
.category-picker-dialog .category-picker-option:has(> input:checked) {
  border-color: var(--color-primary);
  background: var(--action-secondary-bg);
  color: var(--text-primary);
}
.category-picker-dialog .category-picker-option.disabled:has(> input:checked) {
  color: var(--text-secondary);
}
.category-picker-dialog .category-picker-option:hover:not(.disabled) {
  background: var(--action-secondary-hover);
}
.category-picker-dialog .category-picker-option:has(> input:checked):hover:not(.disabled) {
  border-color: var(--color-primary);
}
.category-picker-dialog .category-dialog-footer {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--spacing-sm);
  padding: var(--spacing-md) var(--spacing-lg);
  border-top: 1px solid var(--surface-border-color, var(--border-color));
}
.category-picker-dialog .category-btn {
  box-sizing: border-box;
  max-width: 100%;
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
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out);
}
.category-picker-dialog .category-btn:hover:not(:disabled) {
  border-color: var(--action-secondary-border);
  background: var(--action-secondary-hover);
}
.category-picker-dialog .category-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-picker-dialog .category-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--action-primary-fg);
}
.category-picker-dialog .category-btn-primary:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}
.category-picker-dialog .category-btn-primary:active:not(:disabled) {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
}
.category-picker-dialog .category-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
