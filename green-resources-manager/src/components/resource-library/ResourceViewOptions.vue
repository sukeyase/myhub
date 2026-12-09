<template>
  <div class="resource-view-options">
    <div class="resource-view-options__capsule" role="group" :aria-label="t('common.resourceView.label')">
      <button
        v-for="mode in resourceViewModes"
        :key="mode"
        type="button"
        :data-testid="'resource-view-' + mode"
        :aria-pressed="modelValue === mode"
        @click="$emit('update:modelValue', mode)"
      >{{ t('common.resourceView.' + mode) }}</button>
    </div>
    <div v-if="coverFit && modelValue === 'masonry'" class="resource-view-options__capsule" role="group" :aria-label="t('common.mediaCoverFit.label')">
      <button
        v-for="fit in coverFits"
        :key="fit"
        type="button"
        :aria-pressed="coverFit === fit"
        @click="$emit('update:coverFit', fit)"
      >{{ t('common.mediaCoverFit.' + fit) }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { resourceViewModes, type ResourceViewMode } from '../../composables/useResourceViewPreference'

import i18n from '../../locales'

const t = i18n.global.t
const coverFits = ['cover', 'contain'] as const
type CoverFit = typeof coverFits[number]

defineProps<{ modelValue: ResourceViewMode | null; coverFit?: CoverFit }>()
defineEmits<{ 'update:modelValue': [mode: ResourceViewMode]; 'update:coverFit': [fit: CoverFit] }>()
</script>

<style scoped>
.resource-view-options {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.resource-view-options__capsule {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-secondary);
}

.resource-view-options__capsule button {
  border: 0;
  border-radius: 999px;
  min-height: 28px;
  padding: 2px 10px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
}

.resource-view-options__capsule button[aria-pressed='true'] {
  background: var(--accent-color);
  color: var(--action-accent-fg, #fff);
}

.resource-view-options__capsule button:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}
</style>
