<template>
  <AppIcon name="software" decorative size="16" />
</template>

<script setup lang="ts">
import AppIcon from './AppIcon.vue'

// Existing option records can carry a legacy logo filename.
defineProps<{ icon?: string | null }>()
</script>
