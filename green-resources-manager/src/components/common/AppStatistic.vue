<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  value: number | string
  label?: string
  icon?: string
  suffix?: string
  loading?: boolean
  thousandSeparator?: boolean
}>(), {
  thousandSeparator: true,
})

const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const valueText = computed(() => {
  if (props.loading) return '...'

  const value = props.value
  const text = String(value)
  // The statistics page also supplies formatted durations and storage quantities.
  if (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim())) {
    return text
  }

  const number = Number(value)
  return props.thousandSeparator ? formatter.format(number) : String(number)
})
</script>

<template>
  <div class="fun-statistic" :aria-busy="loading || undefined">
    <span v-if="icon" class="fun-statistic__icon">
      <AppIcon :name="icon" decorative size="32" />
    </span>
    <div class="fun-statistic__content">
      <div class="fun-statistic__value">
        <span>{{ valueText }}</span>
        <span v-if="suffix" class="fun-statistic__suffix">{{ suffix }}</span>
      </div>
      <div v-if="label" class="fun-statistic__label">{{ label }}</div>
    </div>
  </div>
</template>

<style scoped>
.fun-statistic {
  display: flex;
  flex: 1;
  align-items: center;
  min-inline-size: 0;
  gap: var(--spacing-lg);
}

.fun-statistic__icon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  min-inline-size: 2.5rem;
  color: var(--color-primary);
  font-size: 2rem;
}

.fun-statistic__content {
  flex: 1;
  min-inline-size: 0;
}

.fun-statistic__value {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--spacing-xs);
  margin-block-end: var(--spacing-xs);
  color: var(--text-primary);
  font-size: 1.8rem;
  font-weight: var(--font-weight-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.fun-statistic__suffix {
  color: var(--text-secondary);
  font-size: 16px;
  font-weight: var(--font-weight-regular);
}

.fun-statistic__label {
  color: var(--text-secondary);
  font-size: 0.9rem;
  font-weight: var(--font-weight-medium);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
</style>
