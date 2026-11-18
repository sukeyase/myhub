<template>
  <section
    class="resource-library-availability"
    data-testid="resource-library-availability"
    role="status"
    :data-status="probing ? 'probing' : status"
  >
    <HomeAvailabilityBadge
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
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import HomeAvailabilityBadge from '../home/HomeAvailabilityBadge.vue'
import i18n from '../../locales'
import type { ResourceAvailabilityStatus } from '../../types/resourceAvailability'

defineProps<{
  status: ResourceAvailabilityStatus
  probing: boolean
  driveHint: string | null
  canRedetect: boolean
  displayMessage: string | null
}>()

const emit = defineEmits<{
  redetect: []
}>()

const redetectLabel = computed<string>(() => String(i18n.global.t('home.availabilityRedetect')))
</script>

<style scoped>
.resource-library-availability {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm, 8px);
  min-width: 0;
  margin-bottom: var(--spacing-sm, 8px);
}

.resource-library-availability__redetect {
  flex-shrink: 0;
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
