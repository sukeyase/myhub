<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

type ButtonTone = 'default' | 'primary' | 'secondary' | 'tertiary' | 'info' | 'success' | 'warning' | 'danger'

const props = withDefaults(defineProps<{
  type?: ButtonTone
  nativeType?: 'button' | 'submit' | 'reset'
  icon?: string
  disabled?: boolean
}>(), {
  type: 'default',
  nativeType: 'button'
})

const emit = defineEmits<{ click: [event: MouseEvent] }>()

function handleClick(event: MouseEvent) {
  if (props.disabled) return
  emit('click', event)
}
</script>

<template>
  <button
    class="fun-button"
    :class="[`fun-button--${type}`, { 'fun-button--icon-only': icon && !$slots.default }]"
    :type="nativeType"
    :disabled="disabled"
    @click="handleClick"
  >
    <span v-if="icon" class="fun-button__icon">
      <AppIcon :name="resolveIconKey(icon)" decorative />
    </span>
    <slot />
  </button>
</template>

<style scoped lang="scss">
.fun-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  box-sizing: border-box;
  min-width: 0;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  font-family: inherit;
  font-size: var(--control-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  white-space: nowrap;
  background: var(--action-secondary-bg);
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color var(--transition-base, 0.3s ease),
    color var(--transition-base, 0.3s ease),
    border-color var(--transition-base, 0.3s ease),
    opacity var(--transition-base, 0.3s ease);

  &:hover:not(:disabled) {
    background: var(--action-secondary-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &__icon {
    display: inline-flex;
    flex: none;
  }

  &--icon-only {
    min-width: var(--control-min-block-size);
    padding: 0;
    aspect-ratio: 1;
  }

  &--primary {
    background: var(--color-primary);
    color: var(--action-primary-fg);
    border-color: transparent;

    &:hover:not(:disabled) {
      background: var(--color-primary-hover);
    }

    &:active:not(:disabled) {
      background: var(--color-primary-active);
    }
  }

  &--secondary {
    background: var(--action-secondary-bg);
    color: var(--action-secondary-fg);
    border-color: var(--action-secondary-border);

    &:hover:not(:disabled) {
      background: var(--action-secondary-hover);
      border-color: var(--color-primary);
    }
  }

  &--tertiary {
    background: transparent;
    color: var(--text-secondary);
    border-color: transparent;

    &:hover:not(:disabled) {
      background: var(--action-secondary-bg);
      color: var(--text-primary);
    }
  }

  &--info {
    --app-button-status: var(--status-info);
  }

  &--success {
    --app-button-status: var(--status-success);
  }

  &--warning {
    --app-button-status: var(--status-warning);
  }

  &--danger {
    --app-button-status: var(--status-error);
  }

  &--info,
  &--success,
  &--warning,
  &--danger {
    background: color-mix(in srgb, var(--app-button-status) 14%, var(--bg-card));
    border-color: color-mix(in srgb, var(--app-button-status) 60%, var(--border-color));

    &:hover:not(:disabled) {
      background: color-mix(in srgb, var(--app-button-status) 24%, var(--bg-card));
      border-color: var(--app-button-status);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .fun-button {
    transition: none;
  }
}
</style>
