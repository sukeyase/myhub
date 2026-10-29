<template>
  <div class="fun-slider">
    <input 
      :id="inputId"
      type="range" 
      :value="modelValue"
      @input="handleInput"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      class="fun-slider__input"
    >
    <span v-if="showValue" class="fun-slider__value">{{ formatValue(modelValue) }}</span>
  </div>
</template>

<script setup lang="ts">
interface Props {
  /** Optional native input identity for an external label. */
  inputId?: string
  /** 滑块值 */
  modelValue: number
  /** 最小值 */
  min?: number
  /** 最大值 */
  max?: number
  /** 步长 */
  step?: number
  /** 是否禁用 */
  disabled?: boolean
  /** 是否显示值 */
  showValue?: boolean
  /** 单位 */
  unit?: string
  /** 自定义格式化函数 */
  format?: (value: number) => string
}

const props = withDefaults(defineProps<Props>(), {
  min: 0,
  max: 100,
  step: 1,
  disabled: false,
  showValue: true,
  unit: '',
  format: undefined
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

function handleInput(event: Event) {
  const value = parseFloat((event.target as HTMLInputElement).value)
  emit('update:modelValue', value)
}

function formatValue(value: number): string {
  if (value === undefined || value === null || isNaN(value)) {
    const defaultValue = props.min || 0
    return props.unit ? `${defaultValue} ${props.unit}` : String(defaultValue)
  }
  if (props.format) {
    return props.format(value)
  }
  return props.unit ? `${value} ${props.unit}` : String(value)
}
</script>

<style scoped lang="scss">
/* Keep decorative accent colors; use the existing primary only for A/B/D controls. */
:global(:is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .fun-slider) {
  --fun-slider-control-color: var(--color-primary);
  --fun-slider-control-hover: var(--color-primary-hover);
}

.fun-slider {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  gap: var(--spacing-sm);
}

.fun-slider__input {
  box-sizing: border-box;
  width: 9.375rem;
  max-width: 100%;
  min-width: 0;
  block-size: var(--control-min-block-size);
  min-block-size: var(--control-min-block-size);
  flex: 0 1 9.375rem;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  outline: none;
  -webkit-appearance: none;
  appearance: none;

  &::-webkit-slider-runnable-track {
    width: 100%;
    height: 0.375rem;
    border-radius: 999px;
    background: var(--bg-tertiary);
    cursor: pointer;
  }

  &::-moz-range-track {
    width: 100%;
    height: 0.375rem;
    border-radius: 999px;
    background: var(--bg-tertiary);
    cursor: pointer;
  }

  &::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: var(--fun-slider-control-color, var(--accent-color));
    cursor: pointer;
    margin-top: -0.375rem;
    transition: transform 160ms ease-out, background-color 160ms ease-out;
  }

  &::-moz-range-thumb {
    box-sizing: border-box;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: var(--fun-slider-control-color, var(--accent-color));
    cursor: pointer;
    border: none;
    transition: transform 160ms ease-out, background-color 160ms ease-out;
  }

  &:focus-visible {
    outline: 2px solid var(--fun-slider-control-color, var(--accent-color));
    outline-offset: 0.25rem;
  }

  &:not(:disabled)::-webkit-slider-thumb:hover {
    background: var(--fun-slider-control-hover, var(--accent-hover));
    transform: scale(1.1);
  }

  &:not(:disabled)::-moz-range-thumb:hover {
    background: var(--fun-slider-control-hover, var(--accent-hover));
    transform: scale(1.1);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;

    &::-webkit-slider-runnable-track {
      cursor: not-allowed;
    }

    &::-moz-range-track {
      cursor: not-allowed;
    }

    &::-webkit-slider-thumb {
      cursor: not-allowed;
    }

    &::-moz-range-thumb {
      cursor: not-allowed;
    }
  }
}

.fun-slider__value {
  flex: 0 1 3.125rem;
  min-width: min(3.125rem, 100%);
  max-width: 100%;
  color: var(--text-secondary);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  font-variant-numeric: tabular-nums;
  text-align: right;
  overflow-wrap: anywhere;
}

@media (prefers-reduced-motion: reduce) {
  .fun-slider__input {
    &::-webkit-slider-thumb {
      transition: none;
    }

    &::-moz-range-thumb {
      transition: none;
    }

    &:not(:disabled)::-webkit-slider-thumb:hover {
      transform: none;
    }

    &:not(:disabled)::-moz-range-thumb:hover {
      transform: none;
    }
  }
}
</style>
