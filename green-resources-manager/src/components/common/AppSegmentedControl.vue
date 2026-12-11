<script setup lang="ts" generic="Value extends string | number">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  modelValue: Value | null
  options: readonly {
    value: Value
    label: string
    icon?: string
    count?: number | string
    disabled?: boolean
    ariaLabel?: string
    testId?: string
  }[]
  size?: 'sm' | 'md'
  ariaLabel?: string
  pill?: boolean
  pressed?: boolean
  currentPage?: boolean
}>(), { size: 'sm' })

const emit = defineEmits<{ 'update:modelValue': [value: Value] }>()
const group = ref<HTMLElement | null>(null)
const enabled = computed(() => props.options.filter(option => !option.disabled))
const tabStop = computed(() => enabled.value.find(option => option.value === props.modelValue) ?? enabled.value[0])

function move(event: KeyboardEvent, current: Value) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!direction || !group.value || !enabled.value.length) return

  event.preventDefault()
  event.stopPropagation()
  const step = getComputedStyle(group.value).direction === 'rtl' ? -direction : direction
  const index = enabled.value.findIndex(option => option.value === current)
  const next = enabled.value[(index + step + enabled.value.length) % enabled.value.length]
  group.value.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')[
    enabled.value.indexOf(next)
  ]?.focus()
  emit('update:modelValue', next.value)
}
</script>

<template>
  <div
    ref="group"
    class="app-segmented"
    :class="[`app-segmented--${size}`, { 'app-segmented--pill': pill }]"
    :role="pressed ? 'group' : 'radiogroup'"
    :aria-label="ariaLabel"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      class="app-segmented__option"
      :role="pressed ? undefined : 'radio'"
      :aria-checked="pressed ? undefined : modelValue === option.value"
      :aria-pressed="pressed ? modelValue === option.value : undefined"
      :aria-current="currentPage && modelValue === option.value ? 'page' : undefined"
      :aria-label="option.ariaLabel"
      :data-active="modelValue === option.value"
      :data-testid="option.testId"
      :tabindex="tabStop === option ? 0 : -1"
      :disabled="option.disabled"
      @click="!option.disabled && emit('update:modelValue', option.value)"
      @keydown="move($event, option.value)"
    >
      <AppIcon v-if="option.icon" :name="option.icon" decorative size="14" />
      <span>{{ option.label }}</span>
      <span v-if="option.count !== undefined" class="app-segmented__count">{{ option.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.app-segmented {
  --segment-height: 26px;
  display: inline-flex;
  box-sizing: border-box;
  gap: 2px;
  max-inline-size: 100%;
  min-inline-size: 0;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 3px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--text-primary) 5.5%, transparent);
}
.app-segmented--sm {
  --segment-height: 26px;
  height: 32px;
  border-radius: 8px;
}
.app-segmented--md { --segment-height: 30px; }
.app-segmented--pill { border-radius: 999px; }
.app-segmented__option {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-inline-size: var(--segment-height);
  min-block-size: var(--segment-height);
  white-space: nowrap;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: color-mix(in srgb, var(--text-secondary) 68%, var(--text-primary));
  font: inherit;
  font-size: var(--font-size-sm, 12px);
  line-height: 1.2;
  cursor: pointer;
  transition: background var(--duration-ui-press) var(--ease-ui-press),
    color var(--duration-ui-press) var(--ease-ui-press);
}
.app-segmented--sm .app-segmented__option {
  border-radius: 6px;
  font-size: var(--font-size-compact, 13px);
}
.app-segmented--pill .app-segmented__option { border-radius: 999px; }
.app-segmented__option:hover:not(:disabled) { color: var(--text-primary); }
.app-segmented__option[data-active='true'] {
  background: var(--bg-card);
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgb(0 0 0 / .10), 0 0 0 1px rgb(0 0 0 / .04);
  font-weight: 600;
}
.app-segmented__option:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.app-segmented__option:disabled { opacity: .5; cursor: not-allowed; }
.app-segmented__option:disabled:not([data-active='true']) {
  color: color-mix(in srgb, var(--text-secondary) 84%, var(--text-primary));
}
.app-segmented__count { font-variant-numeric: tabular-nums; }
@media (pointer: coarse) {
  .app-segmented { --segment-height: 44px; padding-block: 0; }
  .app-segmented--sm { height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .app-segmented__option { transition: none; }
}
</style>
