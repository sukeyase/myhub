<template>
  <!--
    Round 23C 批 8｜「移动到其他父级…」对话框（仅自定义分类菜单入口）。

    契约（设计 v4 §7 行 8、§15 批 8；任务书二.1）：
    - 复用批 5 ParentSelector（同一 eligibleParentsOf 候选计算能力，不复制近似算法）；
      候选排除自身、全部后代、system 分类、会使整棵子树超过最大深度 3 的目标，以及损坏目标。
    - 支持移动到根级（parentId=null，用“根分类（无父级）”选项表达）。
    - UI 候选过滤只是提前提示；提交一律走既有 updateCategory({ categoryId,
      expectedVersion, updates:{ parentId } })，repository 仍是最终安全门禁。
    - 确认后 emit('move', { parentId })；父级页面经会话队列提交。
    - 关闭/ESC/外部点击走既有对话框半透明遮罩语义；焦点陷阱与关闭后焦点恢复。
  -->
  <div
    v-if="visible"
    class="category-dialog-overlay"
    @keydown.esc.stop="close"
    @keydown.tab="trapFocus"
    @click="close"
  >
    <div
      ref="dialogEl"
      class="category-dialog category-move-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @click.stop
    >
      <div class="category-dialog-header">
        <h3 :id="titleId">{{ t('categories.moveParent.title', { name: titleName }) }}</h3>
        <button class="category-dialog-close" :aria-label="t('common.close')" @click="close"><AppIcon name="close" decorative size="16" /></button>
      </div>

      <div class="category-dialog-body">
        <p class="category-move-hint">{{ t('categories.moveParent.hint') }}</p>
        <ParentSelector
          v-model="targetParentId"
          :categories="categories"
          :category-id="categoryId"
          :aria-label="t('categories.edit.parentLabel')"
          testid="move-parent-selector"
        />
        <div v-if="serverError" class="category-dialog-notice category-dialog-notice-error">{{ serverError }}</div>
      </div>

      <div class="category-dialog-footer">
        <button class="category-btn" data-testid="move-parent-cancel" @click="close">{{ t('categories.moveParent.cancel') }}</button>
        <button
          class="category-btn category-btn-primary"
          data-testid="move-parent-confirm"
          :disabled="submitting"
          @click="confirmMove"
        >{{ t('categories.moveParent.confirm') }}</button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, watch, nextTick, type PropType } from 'vue'
import i18n from '../../../locales'
import AppIcon from '../../common/AppIcon.vue'
import ParentSelector from './ParentSelector.vue'
import type { CategoryRecord } from '../../../types/category'

let dialogSeq = 0

export default defineComponent({
  name: 'CategoryMoveParentDialog',
  components: { AppIcon, ParentSelector },
  props: {
    visible: { type: Boolean, default: false },
    category: { type: Object as PropType<CategoryRecord | null>, default: null },
    /** 候选父级来源（已加载分类列表；ParentSelector 经 eligibleParentsOf 计算）。 */
    categories: { type: Array as PropType<CategoryRecord[]>, required: true },
  },
  emits: ['close', 'move'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const titleId = 'category-move-dialog-title-' + (++dialogSeq)
    const dialogEl = ref<HTMLElement | null>(null)
    const targetParentId = ref<string | null>(null)
    const submitting = ref(false)
    const serverError = ref('')
    let previousFocus: HTMLElement | null = null

    const categoryId = computed(() => (props.category ? props.category.id : null))
    const titleName = computed(() => (props.category ? props.category.displayName : ''))

    watch(() => props.visible, (v) => {
      if (v) {
        previousFocus = document.activeElement as HTMLElement | null
        targetParentId.value = props.category ? props.category.parentId : null
        serverError.value = ''
        submitting.value = false
        nextTick(() => {
          const sel = dialogEl.value?.querySelector<HTMLElement>('select')
          sel?.focus()
        })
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
      const focusables = root.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled])')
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

    function confirmMove(): void {
      if (submitting.value || !props.category) return
      const currentParent = props.category.parentId
      if (targetParentId.value === currentParent) {
        // 与当前父级相同：无变更，零写 IPC。
        close()
        return
      }
      submitting.value = true
      serverError.value = ''
      emit('move', { categoryId: props.category.id, parentId: targetParentId.value })
      close()
      submitting.value = false
    }

    return { t, titleId, dialogEl, targetParentId, categoryId, titleName, serverError, submitting, close, trapFocus, confirmMove }
  },
})
</script>

<style scoped>
.category-move-dialog { width: min(440px, 92vw); }
.category-move-hint { margin: 0; font-size: 13px; opacity: 0.8; }
.category-dialog-notice-error { padding: 8px 12px; border-radius: 6px; background: rgba(239, 68, 68, 0.12); font-size: 12px; }
.category-btn-primary { background: var(--color-primary, #3b82f6); border-color: var(--color-primary, #3b82f6); color: var(--text-inverse, #fff); }

/* 对话框壳层基础样式（与既有 Category 对话框同体系；本组件 scoped 生效）。 */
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
.category-btn:disabled { opacity: 0.5; cursor: not-allowed; }

</style>