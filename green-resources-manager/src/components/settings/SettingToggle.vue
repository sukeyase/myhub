<template>
  <div class="setting-item">
    <label class="setting-label" :for="inputId">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
    </label>
    <div class="setting-control">
      <fun-switch
        :input-id="inputId"
        :model-value="modelValue"
        :disabled="disabled"
        @update:model-value="$emit('update:modelValue', $event)"
      />
    </div>
  </div>
</template>

<script lang="ts">
let nextSettingToggleControlId = 0

export default {
  name: 'SettingToggle',
  data() {
    return {
      inputId: 'setting-toggle-control-' + ++nextSettingToggleControlId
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
      type: Boolean,
      required: true
    },
    disabled: {
      type: Boolean,
      default: false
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
  padding: var(--spacing-lg) 0;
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
  min-width: 0;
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

</style>

