<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: string
  placeholder?: string
  readonly?: boolean
  disabled?: boolean
  rows?: number
  textareaStyle?: Record<string, string | number>
  maxLength?: number
  autofocus?: boolean
  spellcheck?: boolean
  error?: boolean
}>(), {
  rows: 3,
  spellcheck: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  input: [event: Event]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

const field = ref<HTMLTextAreaElement | null>(null)

function focus() {
  field.value?.focus()
}

function onInput(event: Event) {
  emit('update:modelValue', (event.currentTarget as HTMLTextAreaElement).value)
  emit('input', event)
}

onMounted(() => { if (props.autofocus) focus() })
watch(() => props.autofocus, enabled => { if (enabled) focus() }, { flush: 'post' })

defineExpose({
  focus,
  blur: () => field.value?.blur(),
  select: () => field.value?.select(),
  getTextareaElement: () => field.value,
})
</script>

<template>
  <textarea
    ref="field"
    class="fun-textarea"
    :class="{
      'fun-textarea--readonly': readonly,
      'fun-textarea--disabled': disabled,
      'fun-textarea--error': error,
    }"
    :value="modelValue"
    :placeholder="placeholder"
    :readonly="readonly"
    :disabled="disabled"
    :rows="rows"
    :maxlength="maxLength"
    :autofocus="autofocus"
    :spellcheck="spellcheck"
    :aria-invalid="error || undefined"
    :style="textareaStyle"
    @input="onInput"
    @focus="emit('focus', $event)"
    @blur="emit('blur', $event)"
  />
</template>

<style scoped>
.fun-textarea {
  --textarea-focus: var(--color-primary);
  box-sizing: border-box;
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 5rem;
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  resize: vertical;
}

.fun-textarea::placeholder {
  color: var(--text-tertiary);
}

.fun-textarea:focus {
  border-color: var(--textarea-focus);
}

.fun-textarea:focus-visible {
  outline: 2px solid var(--textarea-focus);
  outline-offset: -2px;
}

.fun-textarea--readonly,
.fun-textarea--disabled {
  background: var(--bg-input-hover);
  color: var(--text-secondary);
}

.fun-textarea--disabled {
  cursor: not-allowed;
}

.fun-textarea--error {
  --textarea-focus: var(--status-error);
  border-color: var(--status-error);
  background: color-mix(in srgb, var(--status-error) 10%, var(--bg-input));
}
</style>
