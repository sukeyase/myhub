<template>
  <div v-if="phase !== 'idle'" class="application-exit-backdrop" @keydown.esc.prevent="cancel" @keydown.tab="trapFocus">
    <section class="application-exit-dialog" role="alertdialog" aria-modal="true" aria-labelledby="application-exit-title" tabindex="-1" ref="dialog">
      <h2 id="application-exit-title">{{ phase === 'failed' ? (purpose === 'restore' ? t('settings.databaseSnapshot.restoreExitFailed') : '暂时无法退出') : (purpose === 'restore' ? t('settings.databaseSnapshot.restorePreparing') : '正在安全退出') }}</h2>
      <p role="status">{{ phase === 'failed' ? (recoveryRequired ? t('settings.databaseSnapshot.restoreRecoveryRequired') : error) : phase === 'saving' ? '正在保存更改，请稍候…' : purpose === 'restore' ? t('settings.databaseSnapshot.restorePending') : '保存完成，正在退出…' }}</p>
      <div class="application-exit-actions">
        <button v-if="phase === 'failed' && !recoveryRequired" type="button" :disabled="cancelPending" @click="retry(false)">{{ purpose === 'restore' ? t('settings.databaseSnapshot.restoreRetry') : '重试退出' }}</button>
        <button v-if="phase === 'failed' && canSkipAudio && !recoveryRequired" type="button" :disabled="cancelPending" @click="retry(true)">继续退出，可能丢失最新音频进度</button>
        <button v-if="phase !== 'finishing' && !recoveryRequired" type="button" :disabled="cancelPending" @click="cancel">{{ phase === 'failed' ? '返回应用' : purpose === 'restore' ? t('settings.databaseSnapshot.restoreCancel') : '取消退出' }}</button>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import i18n from '../../locales'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useApplicationExit, type ApplicationExitOwner } from '../../composables/useApplicationExit'
const props = defineProps<{ getOwners: () => ApplicationExitOwner[]; flush: () => Promise<boolean>; flushAudio?: () => Promise<boolean | 'failed'> }>()
const emit = defineEmits<{ blocked: [value: boolean] }>()
const t = (key: string) => i18n.global.t(key)
const cancelPending = ref(false)
const dialog = ref<HTMLElement | null>(null)
let restoreFocus: HTMLElement | null = null
let unsubscribe: (() => void) | undefined
const { phase, error, purpose, recoveryRequired, canSkipAudio, armAudioSkip, request, cancel: cancelLocal, dispose } = useApplicationExit({
  getOwners: () => props.getOwners(),
  flush: () => props.flush(),
  flushAudio: async () => (await props.flushAudio?.()) ?? true,
  respond: response => {
    if (!window.electronAPI?.respondAppExit) return Promise.reject(new Error('EXIT_BRIDGE_UNAVAILABLE'))
    return window.electronAPI.respondAppExit(response)
  },
})
watch(phase, async value => {
  emit('blocked', value !== 'idle')
  if (value === 'idle') { const target = restoreFocus; restoreFocus = null; await nextTick(); target?.focus(); return }
  if (!restoreFocus) restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  dialog.value?.focus()
}, { flush: 'sync' })
function trapFocus(event: KeyboardEvent) {
  const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>('button:not([disabled])')
  if (!buttons?.length) { event.preventDefault(); dialog.value?.focus(); return }
  const first = buttons[0]
  const last = buttons[buttons.length - 1]
  const focused = document.activeElement
  if (event.shiftKey && (focused === first || focused === dialog.value)) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && (focused === last || focused === dialog.value)) { event.preventDefault(); first.focus() }
}
async function cancel() {
  if (phase.value === 'finishing' || recoveryRequired.value || cancelPending.value) return
  cancelPending.value = true
  try {
    if (typeof window.electronAPI?.cancelAppExit === 'function') {
      const result = await window.electronAPI.cancelAppExit()
      if (result?.ok !== true) {
        recoveryRequired.value = result?.code === 'EXIT_RESTORE_RECOVERY_REQUIRED'
        error.value = recoveryRequired.value ? '恢复请求未能安全撤销。请保持应用打开并检查测试配置目录' : '无法确认取消。请等待当前操作完成'
        phase.value = result?.code === 'EXIT_FINISHING' ? 'finishing' : 'failed'
        return
      }
    } else if (purpose.value === 'restore') throw new Error('EXIT_BRIDGE_UNAVAILABLE')
    cancelLocal()
  } catch { phase.value = 'failed'; error.value = '无法确认取消，请重试；恢复请求尚未确认撤销' }
  finally { cancelPending.value = false }
}
async function retry(skipAudio: boolean) {
  if (cancelPending.value || recoveryRequired.value) return
  if (skipAudio) {
    if (!armAudioSkip()) return
  } else {
    cancelLocal()
  }
  cancelPending.value = true
  try {
    if (typeof window.electronAPI?.requestAppExit !== 'function') throw new Error('EXIT_BRIDGE_UNAVAILABLE')
    const result = await window.electronAPI.requestAppExit()
    if (result?.ok !== true) throw new Error('EXIT_RETRY_REJECTED')
  }
  catch {
    cancelLocal()
    phase.value = 'failed'
    error.value = '无法重新发起退出，请使用应用菜单重试'
  }
  finally { cancelPending.value = false }
}
onMounted(() => { unsubscribe = window.electronAPI?.onAppExitRequest?.(message => { void request(message) }) })
onBeforeUnmount(() => { unsubscribe?.(); dispose(); emit('blocked', false) })
</script>
<style scoped>
.application-exit-backdrop { position: fixed; inset: 0; z-index: 2147483647; background: #0008; display: grid; place-items: center; padding: 24px; }
.application-exit-dialog { width: min(440px, 100%); padding: 28px; border-radius: 16px; background: var(--bg-card, #20252d); color: var(--text-primary, #f5f5f5); box-shadow: 0 24px 80px #0005; }
.application-exit-dialog h2 { margin: 0 0 12px; font-size: 20px; }
.application-exit-dialog p { line-height: 1.6; }
.application-exit-actions { display: flex; gap: 12px; justify-content: flex-end; margin-top: 24px; }
.application-exit-actions button { padding: 9px 16px; border-radius: 8px; cursor: pointer; }
</style>
