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
  padding: 15px 0;
  border-bottom: 1px solid var(--bg-tertiary);
  transition: border-color 0.3s ease;
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-label {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.setting-title {
  font-weight: 600;
  color: var(--text-primary);
  font-size: 1rem;
  transition: color 0.3s ease;
}

.setting-desc {
  color: var(--text-secondary);
  font-size: 0.9rem;
  transition: color 0.3s ease;
}

.setting-control {
  display: flex;
  align-items: center;
  gap: 10px;
}

.setting-input {
  padding: 8px 12px;
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 0.9rem;
  min-width: 200px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.setting-input:focus {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-color: var(--color-primary);
}

.setting-input:read-only {
  cursor: default;
  background: var(--bg-tertiary);
}
</style>

