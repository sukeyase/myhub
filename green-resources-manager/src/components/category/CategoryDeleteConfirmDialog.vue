<template>
  <div
    v-if="visible"
    class="category-dialog-overlay"
    @keydown.esc.stop="close"
    @keydown.tab="trapFocus"
    @click="close"
  >
    <div
      ref="dialogEl"
      class="category-dialog category-delete-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @click.stop
    >
      <div class="category-dialog-header">
        <h3 :id="titleId">{{ t('categories.delete.title') }}</h3>
        <button class="category-dialog-close" :aria-label="t('common.close')" @click="close"><AppIcon name="close" decorative size="16" /></button>
      </div>

      <div class="category-dialog-body">
        <p class="category-delete-body">
          <template v-if="memberCount === null">
            {{ t('categories.delete.bodyUnknown', { name: category?.displayName || '' }) }}
          </template>
          <template v-else>
            {{ t('categories.delete.body', { name: category?.displayName || '', count: memberCount }) }}
          </template>
        </p>
        <p class="category-delete-children">
          <template v-if="childrenCount === null">{{ t('categories.delete.childrenUnknown') }}</template>
          <template v-else-if="childrenCount === 0">{{ t('categories.delete.childrenZero') }}</template>
          <template v-else>{{ t('categories.delete.childrenPromote', { count: childrenCount }) }}</template>
        </p>
        <p class="category-delete-note"><strong>{{ t('categories.delete.note') }}</strong></p>
        <div v-if="serverError" class="category-dialog-notice category-dialog-notice-error">{{ serverError }}</div>

        <label class="category-delete-ack">
          <input ref="ackInput" v-model="acknowledged" type="checkbox">
          <span>{{ t('categories.delete.acknowledge') }}</span>
        </label>
      </div>

      <div class="category-dialog-footer">
        <button class="category-btn" @click="close">{{ t('categories.delete.cancel') }}</button>
        <button
          class="category-btn category-btn-danger"
          :disabled="!acknowledged || submitting"
          @click="confirmDelete"
        >{{ t('categories.delete.confirm') }}</button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, watch, nextTick, onBeforeUnmount, type PropType } from 'vue'
import i18n from '../../locales'
import AppIcon from '../common/AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import type { CategoryRecord, CategoryDeleteResult } from '../../types/category'

let dialogSeq = 0

/** 运行时值 → 可索引对象守卫（不依赖 unknown as X；用类型谓词收窄，与 useCategoryMoveSession 同款）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 有限、非负整数（类别删除回执三字段的共同契约）。 */
function isFiniteNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0
}

/**
 * ACCEPT-126 阻断一｜成功回执运行时守卫。
 * result.data 必须是非数组对象，且 removedMembers / removedPending / promotedChildren
 * 全部存在并均为有限、非负整数；任一畸形（缺失 / null / 数组 / 字符串 / 布尔 / 对象 /
 * 负数 / 小数 / NaN / Infinity）一律判为不合法，绝不把缺失的 promotedChildren 伪装成 0。
 */
function isCategoryDeleteResult(value: unknown): value is CategoryDeleteResult {
  if (!isRecord(value)) return false
  return (
    isFiniteNonNegativeInt(value['removedMembers']) &&
    isFiniteNonNegativeInt(value['removedPending']) &&
    isFiniteNonNegativeInt(value['promotedChildren'])
  )
}

export default defineComponent({
  name: 'CategoryDeleteConfirmDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    category: { type: Object as PropType<CategoryRecord | null>, default: null },
    // Round 23C 返工（ACCEPT-110 P1-2）：memberCount 可表达 null（未知）。null 显示未知文案/占位，绝不显示为 0。
    memberCount: { type: Number as PropType<number | null>, default: null },
    // Round 23C 批 9｜直接子分类数量（null=未知）。只统计 parentId 等于被删分类 id 的直接子分类，
    // 绝不统计全部后代；与 memberCount（资源成员数量）独立展示，不互相覆盖，也不混淆。
    childrenCount: { type: Number as PropType<number | null>, default: null },
  },
  emits: ['close', 'confirmed', 'conflict'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const titleId = `category-delete-dialog-title-${++dialogSeq}`
    const dialogEl = ref<HTMLElement | null>(null)
    const ackInput = ref<HTMLInputElement | null>(null)
    const acknowledged = ref(false)
    const submitting = ref(false)
    const serverError = ref('')
    let previousFocus: HTMLElement | null = null
    let hasVisiblePresentation = false
    let visibleCategoryId: string | undefined
    let presentationSession = 0
    let operationSequence = 0
    let currentOperationId: number | null = null

    function isCurrentPresentation(sessionId: number): boolean {
      return props.visible && hasVisiblePresentation && presentationSession === sessionId
    }

    function isCurrentOperation(sessionId: number, operationId: number): boolean {
      return isCurrentPresentation(sessionId) && currentOperationId === operationId
    }

    function beginPresentationSession(): void {
      presentationSession += 1
      currentOperationId = null
      acknowledged.value = false
      submitting.value = false
      serverError.value = ''
      const sessionId = presentationSession
      nextTick(() => {
        if (isCurrentPresentation(sessionId)) ackInput.value?.focus()
      })
    }

    function invalidatePresentationSession(): void {
      presentationSession += 1
      currentOperationId = null
      submitting.value = false
    }

    function finishPresentationSession(sessionId: number): boolean {
      if (!hasVisiblePresentation || presentationSession !== sessionId) return false
      invalidatePresentationSession()
      hasVisiblePresentation = false
      const focusTarget = previousFocus
      previousFocus = null
      if (focusTarget) {
        try { focusTarget.focus() } catch (_) { /* 忽略 */ }
      }
      return true
    }

    // Sync flush invalidates an old presentation even across a same-tick hide/reopen.
    // A version refresh for the same category id remains within the current session.
    watch(
      [() => props.visible, () => props.category?.id],
      ([visible, categoryId]) => {
        if (!visible) {
          if (hasVisiblePresentation) finishPresentationSession(presentationSession)
          visibleCategoryId = categoryId
          return
        }

        if (!hasVisiblePresentation) {
          previousFocus = document.activeElement as HTMLElement | null
        }
        if (!hasVisiblePresentation || visibleCategoryId !== categoryId) {
          beginPresentationSession()
          hasVisiblePresentation = true
          visibleCategoryId = categoryId
        }
      },
      { immediate: true, flush: 'sync' },
    )

    onBeforeUnmount(() => {
      presentationSession += 1
      currentOperationId = null
      hasVisiblePresentation = false
      previousFocus = null
    })

    function close(): void {
      finishPresentationSession(presentationSession)
      emit('close')
    }

    function trapFocus(event: KeyboardEvent): void {
      const root = dialogEl.value
      if (!root) return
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

    /**
     * 仅调用 categoryDelete（删除分类只解除关系）；
     * 绝不调用任何资源删除 / 文件删除 API（T-V3 全 spy 断言）。
     * VERSION_CONFLICT：成员数/版本已变 → 关闭确认框（v3 §3.4），由父级刷新后重新发起。
     */
    async function confirmDelete(): Promise<void> {
      const category = props.category
      if (!props.visible || !hasVisiblePresentation || !acknowledged.value || submitting.value || !category) return
      // Round 23C 批 9｜fail-closed：系统分类永不可删除。页面已无入口（权限矩阵），
      // 此处为双保险——系统分类即使被伪造 props 传入也绝不调用删除 API。
      if (category.kind === 'system') {
        serverError.value = errorText('SYSTEM_CATEGORY_UNDELETABLE')
        return
      }
      const sessionId = presentationSession
      const operationId = ++operationSequence
      const categoryId = category.id
      const expectedVersion = category.version
      currentOperationId = operationId
      submitting.value = true
      serverError.value = ''
      try {
        // 使用既有 window.electronAPI 类型（不引入 any）；能力缺失时视为 DATABASE_ERROR。
        const result = await window.electronAPI?.categoryDelete({
          categoryId,
          expectedVersion,
        })
        if (!isCurrentOperation(sessionId, operationId)) return
        if (result && result.ok) {
          // ACCEPT-126 阻断一｜成功入口 fail-closed：必须通过完整 CategoryDeleteResult 运行时守卫。
          // 畸形 ok:true 一律按 DATABASE_ERROR 处理：保留对话框、显示稳定错误、
          // 不 emit confirmed / close / conflict，不显示成功 toast，不触发后续刷新或重复删除。
          if (isCategoryDeleteResult(result.data)) {
            emit('confirmed', result.data)
            if (finishPresentationSession(sessionId)) emit('close')
            return
          }
          serverError.value = errorText('DATABASE_ERROR')
          return
        }
        if (result && result.code === 'VERSION_CONFLICT') {
          // v3 §3.4：关闭确认框；emit('conflict') 由父级整表刷新 + 冲突 toast 后重新发起
          emit('conflict')
          if (finishPresentationSession(sessionId)) emit('close')
          return
        }
        serverError.value = errorText(result && result.code)
      } catch (_) {
        if (isCurrentOperation(sessionId, operationId)) {
          serverError.value = errorText('DATABASE_ERROR')
        }
      } finally {
        if (isCurrentOperation(sessionId, operationId)) {
          currentOperationId = null
          submitting.value = false
        }
      }
    }

    return { t, resolveIconKey, titleId, dialogEl, ackInput, acknowledged, submitting, serverError, close, trapFocus, confirmDelete }
  },
})
</script>

<style scoped>
.category-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 3100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}
.category-dialog {
  width: min(440px, 92vw);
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
.category-dialog-body { padding: 14px 18px; display: flex; flex-direction: column; gap: 10px; }
.category-delete-body { margin: 0; font-size: 14px; }
.category-delete-children { margin: 0; font-size: 13px; color: var(--text-secondary, #4b5563); }
.category-delete-note { margin: 0; font-size: 13px; }
.category-delete-ack { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; }
.category-dialog-notice-error {
  padding: 8px 12px;
  border-radius: 6px;
  background: rgba(239, 68, 68, 0.12);
  font-size: 12px;
}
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
.category-btn-danger {
  background: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
}
.category-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
