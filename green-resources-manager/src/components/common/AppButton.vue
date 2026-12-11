<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

type ButtonTone = 'default' | 'primary' | 'secondary' | 'tertiary' | 'info' | 'success' | 'warning' | 'danger'
type ButtonVariant = 'solid' | 'soft' | 'outline' | 'ghost'

const props = withDefaults(defineProps<{
  type?: ButtonTone
  nativeType?: 'button' | 'submit' | 'reset'
  icon?: string
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  variant?: ButtonVariant
  pill?: boolean
  loading?: boolean
  block?: boolean
}>(), {
  type: 'default',
  nativeType: 'button',
  size: 'md',
})

const variant = computed<ButtonVariant>(() => {
  if (props.variant) return props.variant
  if (props.type === 'primary') return 'solid'
  if (props.type === 'tertiary') return 'ghost'
  return 'soft'
})

const emit = defineEmits<{ click: [event: MouseEvent] }>()

function handleClick(event: MouseEvent) {
  if (props.disabled || props.loading) {
    event.preventDefault()
    return
  }
  emit('click', event)
}
</script>

<template>
  <button
    class="fun-button"
    :class="[
      `fun-button--${type}`, `fun-button--${size}`, `fun-button--${variant}`,
      {
        'fun-button--with-icon': icon && $slots.default,
        'fun-button--icon-only': icon && !$slots.default,
        'fun-button--pill': pill,
        'fun-button--loading': loading,
        'fun-button--block': block,
      },
    ]"
    :type="nativeType"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    @click="handleClick"
  >
    <span class="fun-button__content">
      <span v-if="icon" class="fun-button__icon">
        <AppIcon :name="resolveIconKey(icon)" decorative />
      </span>
      <slot />
    </span>
    <span v-if="loading" class="fun-button__spinner" aria-hidden="true" />
  </button>
</template>

<style scoped lang="scss">
.fun-button {
  --button-height: 36px;
  --button-padding: 14px;
  --button-radius: 9px;
  --button-font-size: var(--font-size-base, 14px);
  --button-solid: var(--color-primary);
  --button-solid-hover: var(--color-primary-hover);
  --button-solid-active: var(--color-primary-active);
  --button-solid-ink: var(--action-primary-fg);
  --button-tint: var(--text-primary);
  --button-ink: var(--text-primary);

  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 0;
  height: var(--button-height);
  padding: 0 var(--button-padding);
  border: 1px solid transparent;
  border-radius: var(--button-radius);
  font-family: inherit;
  font-size: var(--button-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  white-space: nowrap;
  background: transparent;
  color: var(--button-ink);
  cursor: pointer;
  touch-action: manipulation;
  transition-property: background-color, color, border-color, box-shadow, opacity, transform;
  transition-duration: var(--duration-ui-press);
  transition-timing-function: var(--ease-ui-press);

  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &__content {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  &__icon {
    display: inline-flex;
    flex: none;
    line-height: 0;
  }

  &__spinner {
    position: absolute;
    inset: 0;
    margin: auto;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: app-button-spin 700ms linear infinite;
  }

  &--sm {
    --button-height: 32px;
    --button-padding: 12px;
    --button-radius: 8px;
    --button-font-size: var(--font-size-compact, 13px);
  }

  &--lg {
    --button-height: 42px;
    --button-padding: 18px;
    --button-radius: 10px;
  }

  &--with-icon:not(&--sm) {
    padding-inline-start: calc(var(--button-padding) - 2px);
  }

  &--icon-only {
    min-width: var(--button-height);
    padding: 0;
    aspect-ratio: 1;
  }

  &--pill {
    border-radius: 999px;
  }

  &--block {
    width: 100%;
    aspect-ratio: auto;
  }

  &--loading {
    cursor: progress;

    // Hide the content visually while retaining its layout and accessible name.
    .fun-button__content {
      opacity: 0;
    }
  }

  &--solid {
    background: var(--button-solid);
    color: var(--button-solid-ink);
    box-shadow: var(--btn-shadow-primary);

    &:hover:not(:disabled) {
      background: var(--button-solid-hover);
    }

    &:active:not(:disabled) {
      background: var(--button-solid-active);
    }
  }

  &--soft {
    background: color-mix(in srgb, var(--button-tint) 6%, transparent);

    &:hover:not(:disabled) {
      background: color-mix(in srgb, var(--button-tint) 10%, transparent);
    }
  }

  &--outline,
  &--ghost {
    &:hover:not(:disabled) {
      background: color-mix(in srgb, var(--button-tint) 6%, transparent);
    }
  }

  &--outline {
    border-color: var(--btn-hairline);
    box-shadow: var(--btn-shadow-secondary);
  }

  &--tertiary {
    --button-ink: var(--text-secondary);
  }

  &--info {
    --button-tint: var(--status-info);
  }

  &--success {
    --button-tint: var(--status-success);
  }

  &--warning {
    --button-tint: var(--status-warning);
  }

  &--danger {
    --button-tint: var(--status-error);
    --button-ink: color-mix(in srgb, var(--status-error) 88%, var(--text-primary));
    --button-solid: #b91c1c;
    --button-solid-hover: #a51a1a;
    --button-solid-active: #991b1b;
    --button-solid-ink: #fff;

    &.fun-button--soft {
      background: color-mix(in srgb, var(--button-tint) 3%, transparent);

      &:hover:not(:disabled),
      &:active:not(:disabled) {
        background: color-mix(in srgb, var(--button-tint) 4%, transparent);
      }
    }
  }

  &--info,
  &--success,
  &--warning {
    &.fun-button--soft {
      background: color-mix(in srgb, var(--button-tint) 13%, transparent);

      &:hover:not(:disabled) {
        background: color-mix(in srgb, var(--button-tint) 20%, transparent);
      }
    }
  }
}

@keyframes app-button-spin {
  to { transform: rotate(360deg); }
}

@media (pointer: coarse) {
  .fun-button {
    min-height: 44px;
  }

  .fun-button--sm {
    --button-height: 44px;
  }

  .fun-button--icon-only {
    min-width: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fun-button {
    transition: none;

    &:active:not(:disabled) {
      transform: none;
    }
  }

  .fun-button__spinner {
    animation: none;
  }
}
</style>
