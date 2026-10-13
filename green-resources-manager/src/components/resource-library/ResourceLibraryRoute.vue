<template>
  <div class="resource-library-route">
    <ResourceLibraryAggregateScope ref="scope" />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { getPageExitOwners as collectPageExitOwners } from '../../composables/useApplicationExit'
const scope = ref<unknown>(null)
defineExpose({ getPageExitOwners: () => collectPageExitOwners(scope.value) })
import ResourceLibraryAggregateScope from './ResourceLibraryAggregateScope.vue'
</script>

<style scoped>
.resource-library-route {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
</style>