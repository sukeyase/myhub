<script setup lang="ts">
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  modelValue: boolean
  title?: string
  contentClass?: string
  maxWidth?: string
  closeLabel?: string
  closeDisabled?: boolean
}>(), {
  title: '',
  contentClass: '',
  closeLabel: '关闭',
  closeDisabled: false,
})

const emit = defineEmits<{ 'update:modelValue': [visible: boolean] }>()

function dismiss() {
  if (!props.closeDisabled) emit('update:modelValue', false)
}
</script>

<template>
  <div v-if="modelValue" class="fun-modal__overlay" @mousedown.self="dismiss">
    <div
      class="fun-modal__content"
      :class="contentClass"
      :style="{ maxWidth }"
      @mousedown.stop
    >
      <div class="fun-modal__header">
        <h3 class="fun-modal__title">{{ title }}</h3>
        <button
          type="button"
          class="fun-modal__close"
          :aria-label="closeLabel"
          :disabled="closeDisabled"
          @click="dismiss"
        >
          <AppIcon name="close" decorative size="14" />
        </button>
      </div>
      <div class="fun-modal__body"><slot /></div>
      <div v-if="$slots.footer" class="fun-modal__footer"><slot name="footer" /></div>
    </div>
  </div>
</template>

<style scoped>
.fun-modal__overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  background: var(--bg-overlay);
}

.fun-modal__content {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 90%;
  min-width: 0;
  max-width: 37.5rem;
  max-height: 85vh;
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
  backdrop-filter: var(--surface-sheet-filter, none);
}

.fun-modal__header,
.fun-modal__footer {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-lg);
}

.fun-modal__header {
  justify-content: space-between;
  border-bottom: 1px solid var(--surface-border-color, var(--border-color));
}

.fun-modal__title {
  min-width: 0;
  margin: 0;
  color: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.fun-modal__close {
  display: inline-grid;
  flex: none;
  place-items: center;
  inline-size: var(--control-min-block-size);
  block-size: var(--control-min-block-size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.fun-modal__close:hover:not(:disabled) {
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}

.fun-modal__close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.fun-modal__close:disabled {
  opacity: 0.55;
  cursor: default;
}

.fun-modal__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: var(--spacing-lg);
  overscroll-behavior: contain;
}

.fun-modal__footer {
  flex-wrap: wrap;
  justify-content: flex-end;
  border-top: 1px solid var(--surface-border-color, var(--border-color));
}
</style>
