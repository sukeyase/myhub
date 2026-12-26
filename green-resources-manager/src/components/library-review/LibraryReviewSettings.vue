<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AppButton from '../common/AppButton.vue'
import LibrarySourceRules from './LibrarySourceRules.vue'
import { type LibraryReviewState } from '../../composables/useLibraryReview'

const supported = typeof window.electronAPI?.libraryReviewStatus === 'function'
const state = ref<LibraryReviewState>('loading')
const busy = ref(false)
const error = ref(false)
const scheduled = ref(false)
const entryBusy = ref(false)
const entryUnavailable = ref(false)
const api: (typeof window.electronAPI & { privateLibraryOpen?: () => Promise<{ ok: boolean }> }) = window.electronAPI
const hasPrivateEntry = typeof api?.privateLibraryOpen === 'function'

async function openPrivateLibrary() {
  if (entryBusy.value) return
  entryBusy.value = true
  entryUnavailable.value = false
  try {
    entryUnavailable.value = (await api?.privateLibraryOpen?.())?.ok !== true
  } catch {
    entryUnavailable.value = true
  } finally {
    entryBusy.value = false
  }
}

async function restart() {
  busy.value = true
  error.value = false
  try {
    const result = await window.electronAPI?.libraryReviewAction?.('schedule')
    if (result?.ok) scheduled.value = result.scheduled === true
    else error.value = true
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  if (!supported) return
  try {
    const result = await window.electronAPI?.libraryReviewStatus?.()
    if (result?.ok) {
      state.value = result.state
      scheduled.value = result.scheduled === true
    }
  } catch {
    error.value = true
  }
})
</script>

<template>
  <section v-if="supported" class="library-review-settings">
    <h2>资料库预检</h2>
    <p v-if="state === 'skipped'" role="status">旧库审核已跳过，内容尚未隔离。</p>
    <p v-else>复查旧记录与来源目录。预检期间会暂停普通资料库和手机连接。</p>
    <AppButton :loading="busy" :disabled="scheduled" @click="restart">下次启动时重新检查</AppButton>
    <p v-if="scheduled" role="status">已安排在下次启动时打开预检。现在可以继续当前操作，完成后正常退出。</p>
    <p v-if="error" role="alert">无法开始资料库预检。</p>
    <LibrarySourceRules />
    <AppButton v-if="hasPrivateEntry" :loading="entryBusy" @click="openPrivateLibrary">打开私密资料库</AppButton>
    <p v-if="entryUnavailable" role="status">暂时无法打开。</p>
  </section>
</template>

<style scoped>
.library-review-settings { padding: 1rem; display: grid; gap: .65rem; color: var(--text-primary); }
.library-review-settings h2, .library-review-settings p { margin: 0; }
.library-review-settings > .fun-button { justify-self: start; }
</style>
