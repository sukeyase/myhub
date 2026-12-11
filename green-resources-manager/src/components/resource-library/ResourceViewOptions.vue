<template>
  <div class="resource-view-options">
    <AppSegmentedControl
      v-if="coverFit && modelValue === 'masonry'"
      :model-value="coverFit"
      :options="fitOptions"
      :aria-label="t('common.mediaCoverFit.label')"
      size="sm"
      pressed
      @update:model-value="emit('update:coverFit', $event)"
    />
    <AppSegmentedControl
      :model-value="modelValue"
      :options="modeOptions"
      :aria-label="t('common.resourceView.label')"
      size="sm"
      pressed
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppSegmentedControl from '../common/AppSegmentedControl.vue'
import { resourceViewModes, type ResourceViewMode } from '../../composables/useResourceViewPreference'

import i18n from '../../locales'

const t = i18n.global.t
const coverFits = ['cover', 'contain'] as const
type CoverFit = typeof coverFits[number]

defineProps<{ modelValue: ResourceViewMode | null; coverFit?: CoverFit }>()
const emit = defineEmits<{ 'update:modelValue': [mode: ResourceViewMode]; 'update:coverFit': [fit: CoverFit] }>()
const modeOptions = computed(() => resourceViewModes.map(value => ({
  value,
  label: t('common.resourceView.' + value),
  testId: 'resource-view-' + value,
})))
const fitOptions = computed(() => coverFits.map(value => ({
  value,
  label: t('common.mediaCoverFit.' + value),
})))
</script>

<style scoped>
.resource-view-options {
  display: inline-flex;
  flex-wrap: nowrap;
  gap: var(--page-toolbar-gap, 8px);
  align-items: center;
}
</style>
