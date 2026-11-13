<script setup lang="ts">
defineProps<{
  inputId?: string
  modelValue: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [checked: boolean] }>()

function update(event: Event) {
  emit('update:modelValue', (event.currentTarget as HTMLInputElement).checked)
}
</script>

<template>
  <label class="fun-switch">
    <input
      :id="inputId"
      type="checkbox"
      :checked="modelValue"
      :disabled="disabled"
      @change="update"
    />
    <span class="fun-switch__slider" aria-hidden="true" />
  </label>
</template>

<style scoped>
.fun-switch {
  position: relative;
  display: inline-block;
  width: 3.125rem;
  min-height: var(--control-min-block-size, 2.75rem);
  vertical-align: middle;
}

.fun-switch input {
  position: absolute;
  z-index: 1;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.fun-switch input:disabled {
  cursor: not-allowed;
}

.fun-switch__slider {
  position: absolute;
  top: 50%;
  right: 0;
  bottom: auto;
  left: 0;
  height: 1.5rem;
  transform: translateY(-50%);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-pill);
  box-sizing: border-box;
  background-color: var(--bg-tertiary);
  pointer-events: none;
  transition: background-color 0.2s ease, opacity 0.2s ease;
}

.fun-switch__slider:before {
  content: '';
  position: absolute;
  top: 50%;
  left: 0.1875rem;
  width: 1.125rem;
  height: 1.125rem;
  transform: translateY(-50%);
  border-radius: 50%;
  background-color: var(--bg-card);
  box-shadow: 0 0 0 1px var(--border-color-input);
  transition: transform 0.2s ease, background-color 0.2s ease;
}

input:focus-visible + .fun-switch__slider {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

input:checked + .fun-switch__slider {
  background-color: var(--accent-color);
  border-color: transparent;
}

input:checked + .fun-switch__slider:before {
  background-color: var(--action-accent-fg, white);
  box-shadow: none;
  transform: translate(1.625rem, -50%);
}

input:disabled + .fun-switch__slider {
  opacity: 0.5;
}

@media (prefers-reduced-motion: reduce) {
  .fun-switch__slider,
  .fun-switch__slider:before {
    transition: none;
  }
}
</style>
