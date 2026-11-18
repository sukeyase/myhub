<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ text?: string; closable?: boolean }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <span class="fun-tag">
    <span class="fun-tag__text"><slot>{{ text }}</slot></span>
    <button
      v-if="closable"
      class="fun-tag__close"
      type="button"
      :aria-label="text ? '删除标签 ' + text : '删除标签'"
      @click.stop="emit('close')"
    >
      <AppIcon name="close" decorative size="12" />
    </button>
  </span>
</template>

<style scoped lang="scss">
.fun-tag {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  max-width: 100%;
  padding: var(--spacing-xs) var(--spacing-md);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.fun-tag:hover {
  background: var(--bg-input-hover);
}

.fun-tag__text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.fun-tag__close {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.fun-tag__close:hover {
  background: var(--bg-tertiary);
}

.fun-tag__close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}
</style>
