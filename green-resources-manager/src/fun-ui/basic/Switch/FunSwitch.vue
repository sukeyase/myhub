<template>
  <label class="fun-switch">
    <input 
      :id="inputId"
      type="checkbox" 
      :checked="modelValue"
      :disabled="disabled"
      @change="handleChange"
    >
    <span class="fun-switch__slider"></span>
  </label>
</template>

<script setup lang="ts">
interface Props {
  /** Optional native input identity for an external label. */
  inputId?: string
  /** 开关状态 */
  modelValue: boolean
  /** 是否禁用 */
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

function handleChange(event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  emit('update:modelValue', checked)
}
</script>

<style scoped lang="scss">
.fun-switch {
  position: relative;
  display: inline-block;
  width: 3.125rem;
  min-height: var(--control-min-block-size, 2.75rem);
}

.fun-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.fun-switch__slider {
  position: absolute;
  cursor: pointer;
  top: 50%;
  left: 0;
  right: 0;
  bottom: auto;
  height: 1.5rem;
  transform: translateY(-50%);
  background-color: var(--bg-tertiary);
  transition: background-color 0.2s ease, opacity 0.2s ease;
  border-radius: 1.5rem;
  
  &:before {
    position: absolute;
    content: "";
    height: 1.125rem;
    width: 1.125rem;
    left: 0.1875rem;
    top: 50%;
    transform: translateY(-50%);
    background-color: white;
    transition: transform 0.2s ease, background-color 0.2s ease;
    border-radius: 50%;
  }
}

input:focus-visible + .fun-switch__slider {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

input:checked + .fun-switch__slider {
  background-color: var(--accent-color);
}

input:checked + .fun-switch__slider:before {
  background-color: var(--action-accent-fg, white);
  transform: translate(1.625rem, -50%);
}

input:disabled + .fun-switch__slider {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .fun-switch__slider,
  .fun-switch__slider:before {
    transition: none;
  }
}
</style>
