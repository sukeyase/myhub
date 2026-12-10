<script setup lang="ts">
import { defineAsyncComponent, watch } from 'vue'
import { useDossierDisguise } from '../dossier/useDossierDisguise'
import { unifiedCoverStudioRequest as request } from '../../composables/useUnifiedCoverStudio'

const UnifiedCoverStudioModal = defineAsyncComponent(() => import('./UnifiedCoverStudioModal.vue'))

const disguised = useDossierDisguise()
let requestKey = 0
watch(request, () => { requestKey += 1 }, { flush: 'sync' })
watch(disguised, value => { if (value) request.value = null }, { flush: 'sync' })
</script>

<template>
  <UnifiedCoverStudioModal v-if="request && !disguised" :key="requestKey" :request="request" @close="request = null" />
</template>
