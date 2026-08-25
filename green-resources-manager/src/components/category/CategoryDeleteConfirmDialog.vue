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
import { defineComponent, ref, watch, nextTick, type PropType } from 'vue'
import i18n from '../../locales'
import AppIcon from '../common/AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'
import type { CategoryRecord } from '../../types/category'

let dialogSeq = 0

export default defineComponent({
  name: 'CategoryDeleteConfirmDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    category: { type: Object as PropType<CategoryRecord | null>, default: null },
    // Round 23C 返工（ACCEPT-110 P1-2）：memberCount 可表达 null（未知）。null 显示未知文案/占位，绝不显示为 0。
    memberCount: { type: Number as PropType<number | null>, default: null },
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

    // 修复轮：immediate —— 首次可见与重新打开都重置 acknowledged/serverError 并执行焦点逻辑
    watch(() => props.visible, (v) => {
      if (v) {
        previousFocus = document.activeElement as HTMLElement | null
        acknowledged.value = false
        serverError.value = ''
        nextTick(() => { ackInput.value?.focus() })
      } else if (previousFocus) {
        try { previousFocus.focus() } catch (_) { /* 忽略 */ }
        previousFocus = null
      }
    }, { immediate: true })

    function close(): void {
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
      if (!acknowledged.value || submitting.value || !props.category) return
      submitting.value = true
      serverError.value = ''
      try {
        const result = await (window as any).electronAPI.categoryDelete({
          categoryId: props.category.id,
          expectedVersion: props.category.version,
        })
        if (result && result.ok) {
          emit('confirmed', result.data)
          emit('close')
          return
        }
        if (result && result.code === 'VERSION_CONFLICT') {
          // v3 §3.4：关闭确认框；emit('conflict') 由父级整表刷新 + 冲突 toast 后重新发起
          emit('conflict')
          emit('close')
          return
        }
        serverError.value = errorText(result && result.code)
      } catch (_) {
        serverError.value = errorText('DATABASE_ERROR')
      } finally {
        submitting.value = false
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
