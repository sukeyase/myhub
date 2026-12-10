<template>
  <div class="setting-item">
    <label class="setting-label" :for="selectId" :id="`${selectId}-label`">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
    </label>
    <div class="setting-control">
      <FunSelect
        ref="selectControl"
        :id="selectId"
        :aria-labelledby="`${selectId}-label`"
        :model-value="modelValue"
        :options="options"
        @update:model-value="$emit('update:modelValue', $event)"
        class="setting-select"
      />
    </div>
  </div>
</template>

<script lang="ts">
import FunSelect from '../../fun-ui/data-input/Select/FunSelect.vue'

let nextSettingSelectId = 0

export interface SelectOption {
  value: string | number
  label: string
}

export default {
  name: 'SettingSelect',
  components: { FunSelect },
  setup() {
    const selectId = `setting-select-${++nextSettingSelectId}`
    return { selectId }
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
      type: [String, Number],
      required: true
    },
    options: {
      type: Array as () => SelectOption[],
      required: true
    }
  },
  emits: ['update:modelValue'],
  updated() {
    const selectControl = this.$refs.selectControl as unknown as {
      getSelectElement: () => HTMLSelectElement | null
    } | undefined
    const nativeSelect = selectControl?.getSelectElement()
    const expectedValue = String(this.modelValue)

    if (nativeSelect && nativeSelect.value !== expectedValue) {
      nativeSelect.value = expectedValue
    }
  }
}
</script>

<style scoped>
.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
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
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  font-size: var(--font-size-base);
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
  gap: var(--spacing-sm);
  min-width: 0;
}
</style>

