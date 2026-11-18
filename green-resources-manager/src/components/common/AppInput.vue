<template>
  <input
    ref="field"
    class="fun-input"
    :class="{
      'fun-input--readonly': readonly,
      'fun-input--disabled': disabled,
      'fun-input--error': error
    }"
    :style="inputStyle"
    :type="type"
    :value="modelValue"
    :placeholder="placeholder"
    :readonly="readonly"
    :disabled="disabled"
    :maxlength="maxLength"
    :autofocus="autofocus"
    :autocomplete="autocomplete"
    :spellcheck="spellcheck"
    :aria-invalid="error || undefined"
    @input="onInput"
    @keydown="onKeyDown"
    @keyup="emit('keyup', $event)"
    @keypress="emit('keypress', $event)"
    @focus="emit('focus', $event)"
    @blur="emit('blur', $event)"
    @paste="emit('paste', $event)"
    @copy="emit('copy', $event)"
    @cut="emit('cut', $event)"
  />
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: string | number
  type?: 'text' | 'password' | 'email' | 'number' | 'tel' | 'url' | 'search'
  placeholder?: string
  readonly?: boolean
  disabled?: boolean
  inputStyle?: Record<string, string | number>
  maxLength?: number
  autofocus?: boolean
  autocomplete?: string
  spellcheck?: boolean
  error?: boolean
}>(), {
  type: 'text',
  placeholder: '',
  autocomplete: 'off',
  spellcheck: false
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  keydown: [event: KeyboardEvent]
  keyup: [event: KeyboardEvent]
  keypress: [event: KeyboardEvent]
  copy: [event: ClipboardEvent]
  cut: [event: ClipboardEvent]
  paste: [event: ClipboardEvent]
  enter: [event: KeyboardEvent]
  escape: [event: KeyboardEvent]
  comma: [event: KeyboardEvent]
  tab: [event: KeyboardEvent]
  'arrow-up': [event: KeyboardEvent]
  'arrow-down': [event: KeyboardEvent]
  'arrow-left': [event: KeyboardEvent]
  'arrow-right': [event: KeyboardEvent]
  'ctrl-a': [event: KeyboardEvent]
  'ctrl-c': [event: KeyboardEvent]
  'ctrl-v': [event: KeyboardEvent]
  'ctrl-x': [event: KeyboardEvent]
  'ctrl-y': [event: KeyboardEvent]
  'ctrl-z': [event: KeyboardEvent]
  clear: []
}>()

const field = ref<HTMLInputElement | null>(null)

type InputShortcut = 'enter' | 'escape' | 'comma' | 'tab'
  | 'arrow-up' | 'arrow-down' | 'arrow-left' | 'arrow-right'
type ModifierShortcut = 'ctrl-a' | 'ctrl-c' | 'ctrl-v' | 'ctrl-x' | 'ctrl-y' | 'ctrl-z'

const keyEvents = new Map<string, InputShortcut>([
  ['Enter', 'enter'],
  ['Escape', 'escape'],
  [',', 'comma'],
  ['Comma', 'comma'],
  ['Tab', 'tab'],
  ['ArrowUp', 'arrow-up'],
  ['ArrowDown', 'arrow-down'],
  ['ArrowLeft', 'arrow-left'],
  ['ArrowRight', 'arrow-right']
])

const modifierEvents = new Map<string, ModifierShortcut>([
  ['a', 'ctrl-a'],
  ['c', 'ctrl-c'],
  ['v', 'ctrl-v'],
  ['x', 'ctrl-x'],
  ['y', 'ctrl-y'],
  ['z', 'ctrl-z']
])

function onInput(event: Event) {
  emit('update:modelValue', (event.currentTarget as HTMLInputElement).value)
}

function onKeyDown(event: KeyboardEvent) {
  emit('keydown', event)

  const keyEvent = keyEvents.get(event.key)
  if (keyEvent) emit(keyEvent, event)

  if (event.ctrlKey && (event.key === 'Backspace' || event.key === 'Delete')) {
    const input = event.currentTarget as HTMLInputElement
    if (input.selectionStart === 0 && input.selectionEnd === input.value.length) {
      event.preventDefault()
      emit('clear')
      emit('update:modelValue', '')
    }
  }

  if (event.ctrlKey || event.metaKey) {
    const shortcut = modifierEvents.get(event.key.toLowerCase())
    if (shortcut) emit(shortcut, event)
  }
}

function focus() {
  field.value?.focus()
}

function applyAutofocus(enabled: boolean) {
  if (enabled) focus()
}

onMounted(() => applyAutofocus(props.autofocus))
watch(() => props.autofocus, applyAutofocus, { flush: 'post' })

defineExpose({
  focus,
  blur: () => field.value?.blur(),
  select: () => field.value?.select(),
  setSelectionRange: (start: number, end: number) => field.value?.setSelectionRange(start, end),
  getInputElement: () => field.value
})
</script>

<style scoped lang="scss">
.fun-input {
  --app-input-focus: var(--color-primary);

  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: var(--control-min-block-size, 2.75rem);
  padding-block: var(--control-padding-block, var(--spacing-sm, 8px));
  padding-inline: var(--control-padding-inline, var(--spacing-md, 12px));
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--control-font-size, var(--font-size-base, 0.875rem));
  font-weight: 400;
  line-height: var(--control-line-height, var(--line-height-base, 1.5));
  transition:
    background-color var(--duration-fast, 120ms) ease,
    border-color var(--duration-fast, 120ms) ease,
    color var(--duration-fast, 120ms) ease;
}

.fun-input::placeholder {
  color: var(--text-tertiary);
  opacity: 1;
}

.fun-input:hover:not(:disabled):not(:read-only):not(.fun-input--error) {
  background: var(--bg-input-hover);
}

.fun-input:focus {
  border-color: var(--app-input-focus);
  outline: none;
}

.fun-input:focus-visible {
  outline: 2px solid var(--app-input-focus);
  outline-offset: -2px;
}

.fun-input--readonly,
.fun-input--disabled {
  background: var(--bg-input-hover);
  color: var(--text-secondary);
}

.fun-input--readonly {
  cursor: default;
}

.fun-input--disabled {
  border-color: var(--border-color);
  cursor: not-allowed;
}

.fun-input--error {
  --app-input-focus: var(--status-error);

  border-color: var(--status-error);
  background: color-mix(in srgb, var(--status-error) 10%, var(--bg-input));
}

.fun-input[type='number']::-webkit-inner-spin-button,
.fun-input[type='number']::-webkit-outer-spin-button {
  opacity: 1;
  cursor: pointer;
}

.fun-input[type='search']::-webkit-search-cancel-button {
  cursor: pointer;
}

@media (prefers-reduced-motion: reduce) {
  .fun-input {
    transition: none;
  }
}
</style>
