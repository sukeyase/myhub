<script setup lang="ts">
defineProps<{
  value?: string | number | object
  label?: string
  optionId?: string
  active?: boolean
  selected?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ pick: [] }>()
</script>

<template>
  <li
    :id="optionId"
    class="option-item"
    :class="{ 'is-selected': selected, 'is-active': active }"
    role="option"
    :aria-selected="selected"
    :aria-disabled="disabled || undefined"
    @mousedown.prevent
    @click="!disabled && emit('pick')"
  >
    <slot>{{ label }}</slot>
  </li>
</template>

<style scoped>
.option-item {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-height: 40px;
  padding: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  border-radius: var(--radius-sm, 4px);
  color: var(--text-primary);
  cursor: pointer;
  overflow-wrap: anywhere;
  list-style: none;
}

.option-item[aria-disabled="true"] {
  color: var(--text-tertiary);
  cursor: not-allowed;
}

.option-item.is-selected {
  color: var(--color-primary);
  font-weight: var(--font-weight-semibold);
}

.option-item.is-selected,
.option-item.is-active,
.option-item:hover:not([aria-disabled="true"]) {
  background: var(--color-primary-soft);
}

.option-item.is-active {
  outline: 1px solid var(--color-primary);
  outline-offset: -1px;
}
</style>
