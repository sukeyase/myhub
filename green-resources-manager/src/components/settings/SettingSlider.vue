<template>
  <div class="setting-item">
    <label class="setting-label" :for="inputId">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
    </label>
    <div class="setting-control">
      <fun-slider
        :input-id="inputId"
        :model-value="modelValue"
        :min="min"
        :max="max"
        :step="step"
        :unit="unit"
        :format="format"
        @update:model-value="$emit('update:modelValue', $event)"
      />
    </div>
  </div>
</template>

<script lang="ts">
let nextSettingSliderControlId = 0

export default {
  name: 'SettingSlider',
  data() {
    return {
      inputId: 'setting-slider-control-' + ++nextSettingSliderControlId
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
      type: Number,
      required: true
    },
    min: {
      type: Number,
      default: 0
    },
    max: {
      type: Number,
      default: 100
    },
    step: {
      type: Number,
      default: 1
    },
    unit: {
      type: String,
      default: ''
    },
    format: {
      type: Function,
      default: null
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

@media (prefers-reduced-motion: reduce) {
  .setting-item,
  .setting-title,
  .setting-desc {
    transition: none;
  }
}
</style>

