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
  background: rgba(0, 0, 0, 0.45);
}
.category-dialog {
  width: min(460px, 92vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  background: var(--card-bg, #ffffff);
  color: var(--text-color, #1f2937);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
}
.category-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.25);
}
.category-dialog-header h3 { margin: 0; font-size: 16px; }
.category-dialog-close { border: none; background: transparent; color: inherit; cursor: pointer; padding: 4px 8px; }
.category-dialog-body { padding: 14px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.category-dialog-notice {
  padding: 8px 12px;
  border-radius: 6px;
  background: rgba(251, 191, 36, 0.15);
  font-size: 12px;
}
.category-dialog-notice-error { background: rgba(239, 68, 68, 0.12); }
.category-picker-create { align-self: flex-start; }
.category-picker-create-hint { margin: 0; font-size: 12px; opacity: 0.7; }
.category-picker-state { padding: 18px 0; text-align: center; opacity: 0.75; font-size: 13px; }
.category-picker-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.category-picker-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.category-picker-option:hover { background: rgba(128, 128, 128, 0.12); }
.category-picker-option.disabled { opacity: 0.55; cursor: not-allowed; }
.category-picker-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-picker-badge {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.18);
}
.category-picker-reason { margin: 0 0 0 30px; font-size: 11px; color: #b45309; }
.category-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid rgba(128, 128, 128, 0.25);
}
.category-btn {
  padding: 6px 16px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.category-btn-primary {
  background: var(--primary-color, #3b82f6);
  border-color: var(--primary-color, #3b82f6);
  color: var(--action-primary-fg);
}
.category-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
