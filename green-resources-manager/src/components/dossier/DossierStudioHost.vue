<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import DossierStudioModal from './DossierStudioModal.vue'
import { dossierStudioRequest } from './dossierStudio'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

const props = defineProps<{ captureNavigation?: () => (dossierId: string) => Promise<void> }>()
const router = useRouter()
let requestKey = 0
let navigate: ((id: string) => Promise<void>) | undefined
watch(dossierStudioRequest, request => {
  if (!request) {
    navigate = undefined
    return
  }
  requestKey += 1
  const origin = router.currentRoute.value
  navigate = props.captureNavigation ? props.captureNavigation() : async id => {
    if (router.currentRoute.value === origin) {
      await router.push({ name: 'dossier-detail', params: { dossierId: id } })
    }
  }
}, { flush: 'sync', immediate: true })
function close() { dossierStudioRequest.value = null }
function closeInDisguise() { if (isDisguiseModeEnabled()) close() }
function saved(id: string) {
  const request = dossierStudioRequest.value
  const push = navigate
  close()
  if (!request || isDisguiseModeEnabled()) return
  if (request.onSaved) request.onSaved(id)
  else void push?.(id)
}
onMounted(() => {
  closeInDisguise()
  window.addEventListener('disguise-mode-changed', closeInDisguise)
  window.addEventListener('storage', closeInDisguise)
})
onBeforeUnmount(() => {
  window.removeEventListener('disguise-mode-changed', closeInDisguise)
  window.removeEventListener('storage', closeInDisguise)
  close()
})
</script>

<template>
  <DossierStudioModal v-if="dossierStudioRequest" :key="requestKey" :request="dossierStudioRequest" @close="close" @saved="saved" />
</template>
