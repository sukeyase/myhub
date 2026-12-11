<script setup lang="ts">
import { defineAsyncComponent, onScopeDispose, watch } from 'vue'
import { onRendererEvent } from '../../services/rendererEventBus'
import { useDossierDisguise } from '../dossier/useDossierDisguise'
import { unifiedCoverStudioRequest as request } from '../../composables/useUnifiedCoverStudio'

const UnifiedCoverStudioModal = defineAsyncComponent(() => import('./UnifiedCoverStudioModal.vue'))

const disguised = useDossierDisguise()
let requestKey = 0
onScopeDispose(onRendererEvent('grm:user-profile-saved', () => {
  if (request.value?.target.targetKind.startsWith('creator_')) request.value = null
}))
watch(request, () => { requestKey += 1 }, { flush: 'sync' })
watch(disguised, value => { if (value) request.value = null }, { flush: 'sync' })
</script>

<template>
  <UnifiedCoverStudioModal v-if="request && !disguised" :key="requestKey" :request="request" @close="request = null" />
</template>
