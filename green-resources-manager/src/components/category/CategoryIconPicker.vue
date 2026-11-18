<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import i18n from '../../locales'
import { ICON_KEYS, resolveIconKey, type IconKey } from '../../utils/iconRegistry'

const PICKER_ICON_KEYS = [
  'game', 'software', 'manga', 'single-image',
  'video', 'anime', 'novel', 'website',
  'audio', 'other', 'folder', 'tag',
  'bookmark', 'archive', 'palette', 'star-outline',
] as const satisfies readonly IconKey[]

type PickerIconKey = (typeof PICKER_ICON_KEYS)[number]

const props = withDefaults(defineProps<{
  modelValue: string
  disabled?: boolean
}>(), {
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const t = i18n.global.t as (key: string) => string

const currentIconKey = computed<IconKey>(() => {
  const resolved = resolveIconKey(props.modelValue)
  // resolveIconKey is the trusted display boundary for ordinary inputs. Confirm
  // its result is an own registry key before passing it to AppIcon so prototype
  // property names can never escape as an icon definition.
  return ICON_KEYS.includes(resolved) ? resolved : 'placeholder'
})

const selectedKey = computed<PickerIconKey | null>(() => (
  PICKER_ICON_KEYS.find((key) => key === currentIconKey.value) ?? null
))

const hasUnknownValue = computed(() => (
  props.modelValue.trim().length > 0 && currentIconKey.value === 'placeholder'
))

function selectIcon(key: PickerIconKey): void {
  emit('update:modelValue', key)
}

function updateCustomValue(event: Event): void {
  const input = event.currentTarget as HTMLInputElement | null
  if (input) emit('update:modelValue', input.value)
}
</script>

<template>
  <div class="category-icon-picker">
    <div class="category-icon-picker__current">
      <span class="category-icon-picker__current-label">{{ t('categories.iconPicker.current') }}</span>
      <span class="category-icon-picker__preview" aria-hidden="true">
        <AppIcon :name="currentIconKey" :size="20" decorative />
      </span>
      <span v-if="hasUnknownValue" class="category-icon-picker__unknown">
        {{ t('categories.iconPicker.unknownCurrent') }}
      </span>
    </div>

    <span class="category-icon-picker__choices-title">{{ t('categories.iconPicker.title') }}</span>

    <div
      class="category-icon-picker__choices"
      role="group"
      :aria-label="t('categories.iconPicker.title')"
    >
      <button
        v-for="key in PICKER_ICON_KEYS"
        :key="key"
        type="button"
        class="category-icon-picker__choice"
        :class="{ 'category-icon-picker__choice--selected': selectedKey === key }"
        :aria-pressed="selectedKey === key"
        :disabled="disabled"
        @click="selectIcon(key)"
      >
        <AppIcon :name="key" :size="20" decorative />
        <span class="category-icon-picker__choice-label">
          {{ t(`categories.iconPicker.choices.${key}`) }}
        </span>
        <span class="category-icon-picker__choice-check" :class="{ visible: selectedKey === key }" aria-hidden="true">
          <AppIcon name="check" :size="12" decorative />
        </span>
      </button>
    </div>

    <button
      type="button"
      class="category-icon-picker__none"
      :class="{ 'category-icon-picker__none--selected': modelValue === '' }"
      :aria-pressed="modelValue === ''"
      :disabled="disabled"
      @click="emit('update:modelValue', '')"
    >
      <span class="category-icon-picker__none-check" :class="{ visible: modelValue === '' }" aria-hidden="true">
        <AppIcon name="check" :size="12" decorative />
      </span>
      <span>{{ t('categories.iconPicker.none') }}</span>
    </button>

    <details class="category-icon-picker__custom" open>
      <summary>{{ t('categories.iconPicker.customValue') }}</summary>
      <input
        class="category-field-input category-field-icon"
        type="text"
        :value="modelValue"
        :placeholder="t('categories.edit.iconPlaceholder')"
        :aria-label="t('categories.iconPicker.customValue')"
        :disabled="disabled"
        @input="updateCustomValue"
      >
    </details>
  </div>
</template>

<style scoped>
.category-icon-picker {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
  color: var(--text-primary);
}

.category-icon-picker__current {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
  min-height: 44px;
}

.category-icon-picker__current-label,
.category-icon-picker__unknown {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.category-icon-picker__preview {
  display: inline-flex;
  flex: 0 0 2rem;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-input-hover);
}

.category-icon-picker__unknown {
  overflow-wrap: anywhere;
}

.category-icon-picker__choices-title {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}

.category-icon-picker__choices {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--spacing-sm);
  min-width: 0;
}

.category-icon-picker__choice {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  text-align: center;
  cursor: pointer;
}

.category-icon-picker__choice:hover:not(:disabled),
.category-icon-picker__none:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--bg-input-hover);
}

.category-icon-picker__choice:focus-visible,
.category-icon-picker__none:focus-visible,
.category-icon-picker__custom summary:focus-visible,
.category-field-icon:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.category-icon-picker__choice--selected,
.category-icon-picker__none--selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.category-icon-picker__choice-label {
  max-width: 100%;
  color: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.category-icon-picker__choice-check,
.category-icon-picker__none-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  visibility: hidden;
  color: var(--color-primary);
}

.category-icon-picker__choice-check.visible,
.category-icon-picker__none-check.visible {
  visibility: visible;
}

.category-icon-picker__none {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: var(--spacing-sm);
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.category-icon-picker__custom {
  padding-top: var(--spacing-xs);
  border-top: 1px solid var(--border-color);
}

.category-icon-picker__custom summary {
  display: flex;
  align-items: center;
  min-height: 44px;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.category-field-icon {
  box-sizing: border-box;
  width: min(100%, 7.5rem);
  max-width: 120px;
  min-height: 2.5rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}

.category-field-icon:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.category-icon-picker__choice:disabled,
.category-icon-picker__none:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 420px) {
  .category-icon-picker__choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
