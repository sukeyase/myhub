<template>
  <div class="setting-item">
    <label class="setting-label" :for="inputId">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
    </label>
    <div class="setting-control">
      <input 
        :id="inputId"
        type="color" 
        :value="modelValue"
        @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)"
        class="color-input"
      >
    </div>
  </div>
</template>

<script lang="ts">
let nextSettingColorControlId = 0

export default {
  name: 'SettingColorPicker',
  data() {
    return {
      inputId: `setting-color-control-${++nextSettingColorControlId}`
    }
  },
  props: {
    title: {
      type: String,
      required: true
    },
    description: {
      type: String,
      default: ''
    },
    modelValue: {
      type: String,
      required: true
    }
  },
  emits: ['update:modelValue']
}
</script>

<style scoped>
.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  padding-block: var(--spacing-lg);
  padding-inline: 0;
  border-bottom: 1px solid var(--bg-tertiary);
  transition: border-color 0.3s ease;
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-label {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.setting-title {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  transition: color 0.3s ease;
}

.setting-desc {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  transition: color 0.3s ease;
}

.setting-control {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--spacing-sm);
}

.color-input {
  box-sizing: border-box;
  inline-size: var(--control-min-block-size);
  block-size: var(--control-min-block-size);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  cursor: pointer;
  background: var(--bg-input);
  transition:
    color var(--duration-fast, 120ms) ease,
    background-color var(--duration-fast, 120ms) ease,
    border-color var(--duration-fast, 120ms) ease;
}

.color-input:focus {
  border-color: var(--color-primary);
}

.color-input:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-color: var(--color-primary);
}

@media (prefers-reduced-motion: reduce) {
  .setting-item,
  .setting-title,
  .setting-desc,
  .color-input {
    transition: none;
  }
}
</style>

