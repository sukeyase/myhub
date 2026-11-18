<script setup lang="ts">
import { onMounted, onUpdated, ref } from 'vue'

type Choice = { value: string | number; label: string; disabled?: boolean }

const props = withDefaults(defineProps<{
  modelValue: string | number
  options?: Choice[]
  placeholder?: string
  disabled?: boolean
  selectStyle?: Record<string, string | number>
  error?: boolean
}>(), { options: () => [] })

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string, event: Event]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

const field = ref<HTMLSelectElement | null>(null)

function syncSelection() {
  const select = field.value
  const value = String(props.modelValue ?? '')
  if (select && select.value !== value) select.value = value
}

function changeSelection(event: Event) {
  const value = (event.currentTarget as HTMLSelectElement).value
  emit('update:modelValue', value)
  emit('change', value, event)
}

onMounted(syncSelection)
onUpdated(syncSelection)

defineExpose({
  focus: () => field.value?.focus(),
  blur: () => field.value?.blur(),
  getSelectElement: () => field.value,
})
</script>

<template>
  <select
    ref="field"
    class="fun-select"
    :class="{ 'fun-select--disabled': disabled, 'fun-select--error': error }"
    :style="selectStyle"
    :value="modelValue"
    :disabled="disabled"
    :aria-invalid="error || undefined"
    @change="changeSelection"
    @focus="emit('focus', $event)"
    @blur="emit('blur', $event)"
  >
    <option v-if="placeholder" value="" disabled>{{ placeholder }}</option>
    <option v-for="option in options" :key="option.value" :value="option.value" :disabled="option.disabled">
      {{ option.label }}
    </option>
  </select>
</template>

<style scoped lang="scss">
.fun-select {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: var(--control-min-block-size, 2.75rem);
  padding-block: var(--control-padding-block, var(--spacing-sm, 8px));
  padding-inline: var(--control-padding-inline, var(--spacing-md, 12px));
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md, 6px);
  background-color: var(--bg-input);
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--control-font-size, var(--font-size-base, 0.875rem));
  font-weight: var(--font-weight-regular, 400);
  line-height: var(--control-line-height, var(--line-height-base, 1.5));
  appearance: auto;
  cursor: pointer;
  transition-property: color, background-color, border-color;
  transition-duration: var(--duration-fast, 120ms);
  transition-timing-function: var(--ease-out, ease-out);
}

.fun-select:hover:not(:disabled):not(.fun-select--error) {
  border-color: var(--border-color-strong);
}

.fun-select:focus-visible {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.fun-select--disabled {
  background-color: var(--bg-input-hover);
  color: var(--text-secondary);
  cursor: not-allowed;
}

.fun-select--error {
  border-color: var(--status-error);
  background-color: color-mix(in srgb, var(--status-error) 10%, var(--bg-input));
}

.fun-select--error:focus-visible {
  border-color: var(--status-error);
  outline-color: var(--status-error);
}

.fun-select option {
  background-color: var(--bg-popover, var(--bg-card));
  color: var(--text-primary);
}

.fun-select option:disabled {
  color: var(--text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .fun-select { transition-duration: 0s; }
}
</style>
