<script setup lang="ts">
import { nextTick, ref } from 'vue'
import AppInput from './AppInput.vue'
import AppTag from './AppTag.vue'

defineOptions({ name: 'FunTagInput' })

const props = withDefaults(defineProps<{
  modelValue?: string[]
  placeholder?: string
  disabled?: boolean
  maxTags?: number
  autofocus?: boolean
  allowDuplicate?: boolean
  inputStyle?: Record<string, string | number>
}>(), {
  modelValue: () => [],
  placeholder: '输入标签后按回车或逗号添加',
  inputStyle: () => ({}),
})

const emit = defineEmits<{
  'update:modelValue': [tags: string[]]
  add: [tag: string]
  remove: [tag: string, index: number]
  change: [tags: string[]]
  blur: [event: FocusEvent]
}>()

const draft = ref('')
const inputRef = ref<InstanceType<typeof AppInput> | null>(null)

function add(event?: KeyboardEvent) {
  if (event?.isComposing || props.disabled) return
  event?.preventDefault()
  const tag = draft.value.trim()
  if (!tag) return
  draft.value = ''
  if (props.maxTags && props.modelValue.length >= props.maxTags) return
  if (!props.allowDuplicate && props.modelValue.includes(tag)) return

  const tags = [...props.modelValue, tag]
  emit('update:modelValue', tags)
  emit('add', tag)
  emit('change', tags)
}

function remove(index: number) {
  if (props.disabled) return
  const tag = props.modelValue[index]
  if (tag === undefined) return
  const tags = props.modelValue.filter((_, currentIndex) => currentIndex !== index)
  emit('update:modelValue', tags)
  emit('remove', tag, index)
  emit('change', tags)
}

function blur(event: FocusEvent) {
  emit('blur', event)
  add()
}

async function setInputValue(value: string) {
  draft.value = value
  await nextTick()
}

defineExpose({ setInputValue, inputRef })
</script>

<template>
  <div class="fun-tag-input">
    <div v-if="modelValue.length" class="fun-tag-input__display">
      <AppTag
        v-for="(tag, index) in modelValue"
        :key="index"
        :text="tag"
        :closable="!disabled"
        @close="remove(index)"
      />
    </div>
    <AppInput
      v-if="!disabled && (!maxTags || modelValue.length < maxTags)"
      ref="inputRef"
      v-model="draft"
      class="fun-tag-input__field"
      :placeholder="placeholder"
      :aria-label="placeholder || '标签'"
      :autofocus="autofocus"
      :input-style="inputStyle"
      @enter="add"
      @comma="add"
      @blur="blur"
    />
    <div v-if="maxTags && modelValue.length >= maxTags" class="fun-tag-input__max-hint">
      <span class="fun-tag-input__max-text">已达到最大标签数 ({{ maxTags }})</span>
    </div>
  </div>
</template>

<style scoped>
.fun-tag-input {
  min-width: 0;
  min-height: var(--control-min-block-size);
  padding: var(--spacing-xs) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
}

.fun-tag-input:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.fun-tag-input__display {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}

.fun-tag-input :deep(.fun-tag-input__field) {
  padding-inline: 0;
  border: 0;
  background: transparent;
  outline: none;
}

.fun-tag-input__max-hint {
  padding-block: var(--spacing-xs);
}

.fun-tag-input__max-text {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
</style>
