<template>
  <fieldset class="character-theme-picker" :disabled="disabled">
    <legend class="character-theme-picker__legend">{{ title }}</legend>
    <div class="character-theme-picker__choices">
      <label v-for="theme in themes" :key="theme" class="character-theme-picker__option">
        <input
          type="radio"
          :name="groupName"
          :value="theme"
          :checked="modelValue === theme"
          :aria-labelledby="`${groupName}-${theme}-name`"
          :aria-describedby="`${groupName}-${theme}-description`"
          @change="$emit('update:modelValue', theme)"
        />
        <span class="character-theme-picker__card">
          <span class="character-theme-picker__scenes" aria-hidden="true">
            <span v-for="scheme in schemes" :key="scheme" class="character-theme-picker__scene">
              <CharacterThemeScene :theme="theme" :scheme="scheme" variant="preview" />
            </span>
          </span>
          <span :id="`${groupName}-${theme}-name`" class="character-theme-picker__name">{{ $t(`settings.theme.${theme}`) }}</span>
          <span :id="`${groupName}-${theme}-description`" class="character-theme-picker__description">{{ $t(`settings.theme.${theme}Description`) }}</span>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import CharacterThemeScene from '../home/CharacterThemeScene.vue'

defineProps<{ modelValue: string; title: string; disabled: boolean }>()
defineEmits<{ 'update:modelValue': [theme: 'a' | 'b' | 'd'] }>()
const groupName = `character-theme-${useId()}`
const themes = ['a', 'b', 'd'] as const
const schemes = ['light', 'dark'] as const
</script>

<style scoped>
.character-theme-picker {
  margin: 0;
  min-inline-size: 0;
  padding: 0;
  border: 0;
  container-type: inline-size;
}

.character-theme-picker__legend {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.character-theme-picker__choices,
.character-theme-picker__scenes {
  display: grid;
  gap: 0.65rem;
}

.character-theme-picker__choices {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.character-theme-picker__scenes {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
}

.character-theme-picker__scene {
  display: block;
  position: relative;
  min-width: 0;
  aspect-ratio: 1.32;
  overflow: hidden;
}

.character-theme-picker__scene :deep(.character-theme-scene) {
  position: absolute;
  inset: 0;
  min-height: 0;
}

.character-theme-picker__option {
  position: relative;
  min-width: 0;
  cursor: pointer;
}

.character-theme-picker__option input {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  opacity: 0;
}

.character-theme-picker__card {
  display: block;
  box-sizing: border-box;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: var(--text-primary);
}

.character-theme-picker__option input:checked + .character-theme-picker__card {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.character-theme-picker__option input:focus-visible + .character-theme-picker__card {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

.character-theme-picker__option input:disabled + .character-theme-picker__card {
  opacity: 0.65;
  cursor: default;
}

.character-theme-picker__name {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.55rem 0.65rem 0.12rem;
  font-weight: var(--font-weight-medium);
}

.character-theme-picker__description {
  display: block;
  padding: 0 0.65rem 0.55rem;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  overflow-wrap: anywhere;
}

.character-theme-picker__name::before {
  content: '';
  flex: 0 0 0.8em;
  block-size: 0.8em;
  border-radius: 50%;
  border: 1px solid currentColor;
}

input:checked + .character-theme-picker__card .character-theme-picker__name::before {
  background: var(--color-primary);
  box-shadow: inset 0 0 0 2px var(--bg-card);
}

@container (max-width: 525px) {
  .character-theme-picker__choices {
    grid-template-columns: minmax(0, 1fr);
  }

  .character-theme-picker__scene {
    aspect-ratio: 1.8;
    max-block-size: 8rem;
  }
}
</style>
