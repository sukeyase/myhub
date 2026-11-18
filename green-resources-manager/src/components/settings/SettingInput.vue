<template>
  <div class="setting-item">
    <label class="setting-label" :for="inputId">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
    </label>
    <div class="setting-control">
      <input 
        :id="inputId"
        :type="type"
        :value="modelValue"
        @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)"
        @blur="$emit('blur', $event)"
        :placeholder="placeholder"
        :readonly="readonly"
        class="setting-input"
        :style="inputStyle"
      >
    </div>
  </div>
</template>

<script lang="ts">
let nextSettingInputControlId = 0

export default {
  name: 'SettingInput',
  data() {
    return {
      inputId: `setting-input-control-${++nextSettingInputControlId}`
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
    },
    type: {
      type: String,
      default: 'text'
    },
    placeholder: {
      type: String,
      default: ''
    },
    readonly: {
      type: Boolean,
      default: false
    },
    inputStyle: {
      type: Object,
      default: () => ({})
    }
  },
  emits: ['update:modelValue', 'blur']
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

.setting-input {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  min-block-size: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  transition:
    color var(--duration-fast, 120ms) ease,
    background-color var(--duration-fast, 120ms) ease,
    border-color var(--duration-fast, 120ms) ease;
}

.setting-input:focus {
  border-color: var(--color-primary);
}

.setting-input:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-color: var(--color-primary);
}

.setting-input:read-only {
  cursor: default;
  background: var(--bg-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .setting-item,
  .setting-title,
  .setting-desc,
  .setting-input {
    transition: none;
  }
}
</style>

