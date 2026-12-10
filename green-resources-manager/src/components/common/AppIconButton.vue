<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  icon: string
  label: string
  variant?: 'ghost' | 'soft' | 'outline' | 'solid' | 'glass'
  size?: 'sm' | 'md'
  shape?: 'rounded' | 'circle'
  active?: boolean
  disabled?: boolean
  danger?: boolean
}>(), { variant: 'ghost', size: 'md', active: undefined })

const button = ref<HTMLButtonElement | null>(null)
const emit = defineEmits<{ click: [event: MouseEvent] }>()

function click(event: MouseEvent) {
  if (!props.disabled) emit('click', event)
}

defineExpose({ focus: () => button.value?.focus() })
</script>

<template>
  <button
    ref="button"
    type="button"
    class="app-icon-button"
    :class="[`app-icon-button--${variant}`, `app-icon-button--${size}`, {
      'app-icon-button--circle': shape === 'circle' || (!shape && variant === 'glass'),
      'app-icon-button--danger': danger,
    }]"
    :aria-label="label"
    :title="label"
    :aria-pressed="active"
    :disabled="disabled"
    @click="click"
  >
    <AppIcon :name="icon" decorative :size="size === 'sm' ? 14 : 16" />
  </button>
</template>

<style scoped>
.app-icon-button {
  --icon-button-size: 36px;
  --icon-button-accent: var(--color-primary);
  box-sizing: border-box;
  display: inline-grid;
  place-items: center;
  flex: none;
  inline-size: var(--icon-button-size);
  block-size: var(--icon-button-size);
  padding: 0;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--icon-button-bg, transparent);
  color: var(--icon-button-fg, var(--text-secondary));
  box-shadow: var(--icon-button-shadow, none);
  cursor: pointer;
  transition: background var(--duration-ui-press) var(--ease-ui-press),
    transform var(--duration-ui-press) var(--ease-ui-press),
    color var(--duration-ui-press) var(--ease-ui-press);
}
.app-icon-button--sm { --icon-button-size: 30px; border-radius: 8px; }
.app-icon-button--circle { border-radius: 50%; }
.app-icon-button--danger {
  --icon-button-accent: var(--status-error);
  --icon-button-fg: color-mix(in srgb, var(--status-error) 88%, var(--text-primary));
}
.app-icon-button--soft { --icon-button-bg: color-mix(in srgb, currentColor 8%, transparent); }
.app-icon-button--outline { border-color: var(--btn-hairline); --icon-button-shadow: var(--btn-shadow-secondary); }
.app-icon-button--solid {
  --icon-button-bg: var(--icon-button-accent);
  --icon-button-fg: var(--action-primary-fg);
  --icon-button-shadow: var(--btn-shadow-primary);
}
.app-icon-button--solid.app-icon-button--danger {
  --icon-button-accent: #b91c1c;
  --icon-button-fg: white;
}
.app-icon-button--glass {
  --icon-button-bg: rgb(15 23 42 / .66);
  --icon-button-fg: white;
  backdrop-filter: blur(8px);
}
.app-icon-button:hover:enabled { background: color-mix(in srgb, var(--icon-button-bg, transparent), currentColor 12%); }
.app-icon-button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--icon-button-bg, var(--bg-card)), var(--icon-button-accent) 22%);
  border-color: var(--icon-button-accent);
}
.app-icon-button--solid[aria-pressed='true'] { border-color: currentColor; }
.app-icon-button:active:enabled { transform: scale(.95); }
.app-icon-button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.app-icon-button:disabled { opacity: .5; cursor: not-allowed; }
@media (pointer: coarse) {
  .app-icon-button { --icon-button-size: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .app-icon-button { transition: none; }
  .app-icon-button:active:enabled { transform: none; }
}
</style>
