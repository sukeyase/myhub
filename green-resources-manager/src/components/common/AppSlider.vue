<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  inputId?: string
  modelValue: number
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  showValue?: boolean
  unit?: string
  format?: (value: number) => string
}>(), {
  min: 0,
  max: 100,
  step: 1,
  showValue: true,
  unit: '',
})

const emit = defineEmits<{ 'update:modelValue': [value: number] }>()

const displayValue = computed(() => {
  const value = props.modelValue
  const hasValue = value != null && !Number.isNaN(value)
  if (hasValue && props.format) return props.format(value)
  const number = hasValue ? value : props.min || 0
  return props.unit ? number + ' ' + props.unit : String(number)
})

function onInput(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  emit('update:modelValue', input.valueAsNumber)
}
</script>

<template>
  <div class="fun-slider">
    <input
      :id="inputId"
      class="fun-slider__input"
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :aria-valuetext="showValue ? displayValue : undefined"
      @input="onInput"
    />
    <span v-if="showValue" class="fun-slider__value">{{ displayValue }}</span>
  </div>
</template>

<style scoped lang="scss">
$native-range-selectors: (
  ('::-webkit-slider-runnable-track', '::-webkit-slider-thumb'),
  ('::-moz-range-track', '::-moz-range-thumb')
);

:global(:is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .fun-slider) {
  --fun-slider-control-color: var(--color-primary);
  --fun-slider-control-hover: var(--color-primary-hover);
}

.fun-slider {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
}

.fun-slider__input {
  flex: 0 1 9.375rem;
  box-sizing: border-box;
  width: 9.375rem;
  min-width: 0;
  max-width: 100%;
  block-size: var(--control-min-block-size);
  min-block-size: var(--control-min-block-size);
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  outline: none;
  -webkit-appearance: none;
  appearance: none;

  &:focus-visible {
    outline: 2px solid var(--fun-slider-control-color, var(--accent-color));
    outline-offset: 0.25rem;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  // Browsers discard a combined selector rule when one pseudo-element is unknown.
  @each $track, $thumb in $native-range-selectors {
    &#{$track} {
      width: 100%;
      height: 0.375rem;
      border-radius: 999px;
      background: var(--bg-tertiary);
      cursor: pointer;
    }

    &#{$thumb} {
      box-sizing: border-box;
      width: 1.125rem;
      height: 1.125rem;
      border-radius: 50%;
      background: var(--fun-slider-control-color, var(--accent-color));
      cursor: pointer;
      transition: transform 160ms ease-out, background-color 160ms ease-out;

      @if $thumb == '::-webkit-slider-thumb' {
        -webkit-appearance: none;
        appearance: none;
        margin-top: -0.375rem;
      } @else {
        border: none;
      }
    }

    &:not(:disabled)#{$thumb}:hover {
      background: var(--fun-slider-control-hover, var(--accent-hover));
      transform: scale(1.1);
    }

    &:disabled#{$track} {
      cursor: not-allowed;
    }

    &:disabled#{$thumb} {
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
    @each $track, $thumb in $native-range-selectors {
      &#{$thumb} {
        transition: none;
      }

      &:not(:disabled)#{$thumb}:hover {
        transform: none;
      }
    }
  }
}
</style>
