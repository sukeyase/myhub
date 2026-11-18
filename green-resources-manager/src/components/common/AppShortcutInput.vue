<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import AppIcon from './AppIcon.vue'

defineOptions({ name: 'FunShortcutInput' })
const props = withDefaults(defineProps<{ modelValue?: string; defaultShortcut: string; commitOnFinish?: boolean }>(), {
  modelValue: '',
})
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const editing = ref(false)
const draft = ref('')
const field = ref<HTMLInputElement | null>(null)
const keyParts = computed(() => props.modelValue.split('+').map(part => part.trim()))

async function edit() {
  draft.value = props.modelValue
  editing.value = true
  await nextTick()
  field.value?.focus()
}

function update(value: string) {
  if (props.commitOnFinish) draft.value = value
  else emit('update:modelValue', value)
}

function finish() {
  if (props.commitOnFinish) {
    if (editing.value || !props.modelValue.trim()) emit('update:modelValue', draft.value.trim() || props.defaultShortcut)
  } else if (!props.modelValue.trim()) {
    emit('update:modelValue', props.defaultShortcut)
  }
  editing.value = false
}
</script>

<template>
  <div class="fun-shortcut-input">
    <div v-if="modelValue.trim() && !editing" class="shortcut-display">
      <template v-for="(key, index) in keyParts" :key="index">
        <kbd v-if="index" class="kbd-separator" aria-hidden="true">+</kbd>
        <kbd class="kbd">{{ key }}</kbd>
      </template>
      <button type="button" class="btn-edit-shortcut" aria-label="编辑快捷键" title="编辑快捷键" @click="edit">
        <AppIcon name="edit" decorative size="16" />
      </button>
    </div>
    <input
      v-else
      ref="field"
      type="text"
      class="setting-input"
      :value="commitOnFinish ? draft : modelValue"
      :placeholder="defaultShortcut"
      aria-label="快捷键"
      @input="update(($event.currentTarget as HTMLInputElement).value)"
      @blur="finish"
      @keydown.enter.prevent="finish"
    />
  </div>
</template>

<style scoped>
.fun-shortcut-input,
.shortcut-display {
  display: flex;
  align-items: center;
  min-width: 0;
}

.shortcut-display {
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}

.kbd {
  min-width: 1.5rem;
  padding: var(--spacing-2xs, 2px) var(--spacing-xs);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
  text-align: center;
}

.kbd-separator {
  color: var(--text-secondary);
  font: inherit;
}

.btn-edit-shortcut {
  display: inline-grid;
  place-items: center;
  min-width: var(--control-min-block-size);
  min-height: var(--control-min-block-size);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.btn-edit-shortcut:hover {
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}

.setting-input {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}

.setting-input:focus-visible,
.btn-edit-shortcut:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}
</style>
