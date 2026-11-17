<script setup lang="ts">
import { computed, useId } from 'vue'
import AppButton from './common/AppButton.vue'
import AppInput from './common/AppInput.vue'
import AppTag from './common/AppTag.vue'
import AppTextarea from './common/AppTextarea.vue'

const props = withDefaults(defineProps<{
  modelValue?: string | number | string[]
  label?: string
  type?: 'text' | 'textarea' | 'file' | 'tags'
  placeholder?: string
  rows?: number
  readonly?: boolean
  disabled?: boolean
  tagInput?: string
}>(), {
  modelValue: '',
  type: 'text',
  rows: 3,
})
const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:tagInput': [value: string]
  addTag: []
  removeTag: [index: number]
  browse: []
  blur: [event: FocusEvent]
}>()
const fieldId = useId()
const textValue = computed(() => Array.isArray(props.modelValue) ? '' : String(props.modelValue))
const tags = computed(() => Array.isArray(props.modelValue) ? props.modelValue : [])

function addTag(event: KeyboardEvent) {
  if (event.isComposing || props.disabled || props.readonly) return
  event.preventDefault()
  emit('addTag')
}
</script>

<template>
  <div class="form-group">
    <label v-if="label" :for="fieldId">{{ label }}</label>

    <AppTextarea
      v-if="type === 'textarea'"
      :id="fieldId"
      class="form-input"
      :model-value="textValue"
      :placeholder="placeholder"
      :rows="rows"
      :disabled="disabled"
      :readonly="readonly"
      @update:model-value="emit('update:modelValue', $event)"
      @blur="emit('blur', $event)"
    />

    <div v-else-if="type === 'file'" class="file-input-group">
      <AppInput
        :id="fieldId"
        class="form-input"
        :model-value="textValue"
        :placeholder="placeholder"
        :disabled="disabled"
        readonly
      />
      <AppButton class="btn-browse" type="secondary" :disabled="disabled || readonly" @click="emit('browse')">
        {{ $t('settings.saveData.browse') }}
      </AppButton>
    </div>

    <template v-else-if="type === 'tags'">
      <div v-if="tags.length" class="tags-display">
        <AppTag
          v-for="(tag, index) in tags"
          :key="index"
          :text="tag"
          :closable="!disabled && !readonly"
          @close="emit('removeTag', index)"
        />
      </div>
      <AppInput
        :id="fieldId"
        class="tag-input"
        :model-value="tagInput ?? ''"
        :placeholder="placeholder || '输入标签后按回车或逗号添加'"
        :disabled="disabled"
        :readonly="readonly"
        @update:model-value="emit('update:tagInput', $event)"
        @enter="addTag"
        @comma="addTag"
      />
    </template>

    <AppInput
      v-else
      :id="fieldId"
      class="form-input"
      :model-value="textValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      @update:model-value="emit('update:modelValue', $event)"
      @blur="emit('blur', $event)"
    />
  </div>
</template>

<style scoped>
.tags-display {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  margin-block-end: var(--spacing-xs);
}
</style>
