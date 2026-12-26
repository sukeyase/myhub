<script setup lang="ts">
import { ref } from 'vue'
import AppButton from '../common/AppButton.vue'
import ApplicationExitGuard from '../app/ApplicationExitGuard.vue'
import LibraryReviewScreen from './LibraryReviewScreen.vue'
import type { LibraryReviewState } from '../../composables/useLibraryReview'

defineProps<{ state: LibraryReviewState }>()
const exitBlocked = ref(false)
const getExitOwners = () => []
const flushExit = async () => true

function close() {
  void window.electronAPI?.closeWindow?.()
}
</script>

<template>
  <div :inert="exitBlocked || undefined" class="library-review-startup">
    <header>
      <AppButton size="sm" @click="close">关闭窗口</AppButton>
    </header>
    <LibraryReviewScreen v-if="state === 'pending' || state === 'active'" :state="state" />
    <p v-else role="alert">资料库检查暂不可用，请关闭窗口后重试。</p>
  </div>
  <ApplicationExitGuard :get-owners="getExitOwners" :flush="flushExit" @blocked="exitBlocked = $event" />
</template>

<style scoped>
.library-review-startup { height: 100vh; overflow: auto; }
header { display: flex; justify-content: flex-end; padding: .6rem; -webkit-app-region: drag; }
header button { -webkit-app-region: no-drag; }
</style>
