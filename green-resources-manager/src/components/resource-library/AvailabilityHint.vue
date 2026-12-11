<template>
  <span
    v-if="showBadge || canRedetect"
    class="resource-library-availability"
    data-testid="resource-library-availability"
    :data-status="showBadge ? (probing ? 'probing' : status) : undefined"
  >
    <HomeAvailabilityBadge
      v-if="showBadge"
      compact
      :status="status"
      :probing="probing"
      :drive-hint="driveHint"
      :display-message="displayMessage"
    />
    <button
      v-if="canRedetect"
      type="button"
      class="resource-library-availability__redetect"
      data-testid="resource-library-availability-redetect"
      @click="emit('redetect')"
    >{{ redetectLabel }}</button>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import HomeAvailabilityBadge from '../home/HomeAvailabilityBadge.vue'
import i18n from '../../locales'
import type { ResourceAvailabilityStatus } from '../../types/resourceAvailability'

const props = defineProps<{
  status: ResourceAvailabilityStatus
  probing: boolean
  driveHint: string | null
  canRedetect: boolean
  displayMessage: string | null
}>()

const emit = defineEmits<{
  redetect: []
}>()

const showBadge = computed(() => props.probing || (props.status !== 'available' && props.status !== 'unknown'))

const redetectLabel = computed<string>(() => String(i18n.global.t('home.availabilityRedetect')))
</script>

<style scoped>
.resource-library-availability {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm, 8px);
  min-width: 0;
  max-width: 100%;
}

.resource-library-availability :deep(.home-availability-badge) {
  max-width: 100%;
  padding: 3px 7px;
  border: 1px solid currentColor;
  border-radius: var(--radius-sm, 6px);
  font-size: var(--font-size-xs, 12px);
}

.resource-library-availability :deep(.home-availability-badge__label) {
  min-width: 0;
  flex-shrink: 1;
  overflow-wrap: anywhere;
}

.resource-library-availability__redetect {
  max-width: 100%;
  overflow-wrap: anywhere;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  border-radius: var(--radius-sm, 6px);
  padding: 3px 8px;
  color: var(--text-link, #6e9ef8);
  background: transparent;
  cursor: pointer;
  font-size: var(--font-size-sm, 12px);
}

.resource-library-availability__redetect:hover,
.resource-library-availability__redetect:focus-visible {
  border-color: var(--accent-500, #6e9ef8);
}
</style>
