<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ scale?: number }>(), { scale: 80 })
const emit = defineEmits<{
  'update:scale': [value: number]
  'scale-changed': [value: number]
}>()

const percentage = computed(() => `${Math.round(props.scale)}%`)

function previewScale(event: Event) {
  emit('update:scale', (event.currentTarget as HTMLInputElement).valueAsNumber)
}

function commitScale(event: Event) {
  emit('scale-changed', (event.currentTarget as HTMLInputElement).valueAsNumber)
}
</script>

<template>
  <label class="layout-control">
    <span class="scale-label" aria-hidden="true">{{ percentage }}</span>
    <input
      class="scale-slider"
      type="range"
      min="15"
      max="150"
      :value="scale"
      aria-label="Card size"
      :aria-valuetext="percentage"
      @input="previewScale"
      @change="commitScale"
    />
  </label>
</template>

<style scoped>
.layout-control {
  --layout-control-block-size: 2.25rem;
  display: inline-flex;
  align-items: center;
  min-inline-size: 0;
  max-inline-size: 100%;
  min-block-size: var(--layout-control-block-size);
  gap: var(--spacing-sm);
  margin-inline-end: var(--spacing-md);
}

.scale-label {
  flex: none;
  min-inline-size: 3em;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  text-align: end;
}

.scale-slider {
  flex: 0 1 6.25rem;
  inline-size: 6.25rem;
  min-inline-size: 0;
  min-block-size: var(--layout-control-block-size);
  margin: 0;
  border-radius: var(--radius-sm);
  accent-color: var(--color-primary);
  cursor: pointer;
}

.scale-slider:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

@media (pointer: coarse) {
  .layout-control {
    --layout-control-block-size: 2.75rem;
  }
}
</style>
