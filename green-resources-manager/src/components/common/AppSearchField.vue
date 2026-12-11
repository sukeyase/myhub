<template>
  <div
    class="app-search-field"
    :class="{
      'app-search-field--sm': props.size === 'sm',
      'app-search-field--disabled': props.disabled,
      'app-search-field--readonly': props.readonly,
    }"
  >
    <span class="app-search-field__leading-icon" :class="props.leadingIconClass" aria-hidden="true">
      <AppIcon name="search" decorative :size="16" />
    </span>

    <input
      ref="inputRef"
      v-model="modelValue"
      class="app-search-field__input"
      :class="props.inputClass"
      :id="props.inputId"
      :data-testid="props.inputTestId"
      :type="props.type"
      :maxlength="props.maxLength"
      :autocomplete="props.autocomplete"
      :placeholder="props.placeholder"
      :aria-label="props.ariaLabel"
      :disabled="props.disabled"
      :readonly="props.readonly"
      @input="forwardInput"
      @keydown="forwardKeydown"
      @keyup="forwardKeyup"
      @focus="forwardFocus"
      @blur="forwardBlur"
      @compositionstart="forwardCompositionStart"
      @compositionend="forwardCompositionEnd"
    />

    <button
      v-if="showClearButton"
      class="app-search-field__clear"
      :class="props.clearButtonClass"
      type="button"
      :aria-label="props.clearLabel"
      :title="props.clearLabel"
      :disabled="props.disabled || props.readonly"
      :data-testid="props.clearButtonTestId"
      @click="forwardClear"
    >
      <AppIcon name="close" decorative :size="16" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'

interface Props {
  modelValue: string
  size?: 'sm' | 'md'
  placeholder?: string
  ariaLabel: string
  clearLabel: string
  inputId?: string
  type?: 'text' | 'search'
  disabled?: boolean
  readonly?: boolean
  showClear?: boolean
  inputClass?: string
  clearButtonClass?: string
  leadingIconClass?: string
  autocomplete?: string
  inputTestId?: string
  clearButtonTestId?: string
  maxLength?: number
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  placeholder: '',
  type: 'text',
  disabled: false,
  readonly: false,
  showClear: true,
  inputClass: '',
  clearButtonClass: '',
  leadingIconClass: '',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  input: [event: Event]
  keydown: [event: KeyboardEvent]
  keyup: [event: KeyboardEvent]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  compositionstart: [event: CompositionEvent]
  compositionend: [event: CompositionEvent]
  clear: [event: MouseEvent]
}>()

const modelValue = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
})

const showClearButton = computed(() => props.showClear && props.modelValue.length > 0)
const inputRef = ref<HTMLInputElement | null>(null)

function forwardInput(event: Event): void {
  emit('input', event)
}

function forwardKeydown(event: KeyboardEvent): void {
  emit('keydown', event)
}

function forwardKeyup(event: KeyboardEvent): void {
  emit('keyup', event)
}

function forwardFocus(event: FocusEvent): void {
  emit('focus', event)
}

function forwardBlur(event: FocusEvent): void {
  emit('blur', event)
}

function forwardCompositionStart(event: CompositionEvent): void {
  emit('compositionstart', event)
}

function forwardCompositionEnd(event: CompositionEvent): void {
  emit('compositionend', event)
}

function forwardClear(event: MouseEvent): void {
  if (props.disabled || props.readonly) return
  emit('clear', event)
}

function getInputElement(): HTMLInputElement | null {
  return inputRef.value
}

function focus(): void {
  inputRef.value?.focus()
}

defineExpose({ getInputElement, focus })
</script>

<style scoped lang="scss">
.app-search-field {
  --app-search-field-control-size: var(--control-min-block-size);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-width: 0;
  width: 100%;
  min-height: var(--app-search-field-control-size);
  gap: var(--spacing-xs);
  padding: 0 var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-lg);
  background: var(--bg-input);
  color: var(--text-primary);
}

.app-search-field:focus-within:not(.app-search-field--disabled) {
  border-color: var(--color-primary);
  /* The flat-shadow theme suppresses decorative shadows globally. */
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent) !important;
}

.app-search-field--sm {
  --app-search-field-control-size: 32px;
  height: var(--app-search-field-control-size);
  border-radius: 8px;
}

.app-search-field--sm .app-search-field__input {
  padding-block: 0;
  font-size: var(--font-size-compact, 13px);
}

@media (pointer: coarse) {
  .app-search-field--sm { --app-search-field-control-size: 44px; }
}

.app-search-field--disabled {
  background: var(--bg-input-hover);
  cursor: not-allowed;
}

.app-search-field--readonly {
  background: var(--bg-input-hover);
}

.app-search-field__leading-icon {
  display: inline-grid;
  flex: 0 0 1rem;
  place-items: center;
  width: 1rem;
  height: 1rem;
  color: var(--text-tertiary);
  line-height: 0;
}

.app-search-field__input {
  box-sizing: border-box;
  flex: 1 1 0%;
  min-width: 0;
  min-height: calc(var(--app-search-field-control-size) - 2px);
  padding: var(--control-padding-block) var(--spacing-xs);
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--control-line-height);
  text-align: start;
}

.app-search-field__input::placeholder {
  color: var(--text-tertiary);
  opacity: 1;
}

.app-search-field__input:focus {
  outline: none;
}

.app-search-field__input:disabled {
  color: var(--text-disabled);
  cursor: not-allowed;
}

.app-search-field--readonly .app-search-field__input {
  color: var(--text-secondary);
}

.app-search-field__input[type='search']::-webkit-search-cancel-button,
.app-search-field__input[type='search']::-webkit-search-decoration {
  appearance: none;
}

.app-search-field__clear {
  box-sizing: border-box;
  display: grid;
  flex: 0 0 var(--app-search-field-control-size);
  place-items: center;
  width: var(--app-search-field-control-size);
  height: var(--app-search-field-control-size);
  min-width: 0;
  margin-block: -1px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  font-size: var(--font-size-base);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
}

.app-search-field__clear:hover:not(:disabled),
.app-search-field__clear:active:not(:disabled) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.app-search-field__clear:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

@media (forced-colors: active) {
  .app-search-field:focus-within {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }

  .app-search-field__clear:focus-visible {
    outline-color: ButtonText;
  }
}

.app-search-field__clear:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

</style>
