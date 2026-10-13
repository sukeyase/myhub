<template>
  <div class="resource-library-route">
    <ResourceLibraryAggregateScope />
  </div>
</template>

<script setup lang="ts">
import ResourceLibraryAggregateScope from './ResourceLibraryAggregateScope.vue'
</script>

<style scoped>
.resource-library-route {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
</style>