import { ref } from 'vue'
import i18n from '../locales'

export interface ApplicationExitOwner {
  prepareExit(id: string): unknown
  abortExit(id: string): unknown
}
export interface AppExitRequest { attemptId: string; phase: 'prepare' | 'abort'; code?: string; purpose?: 'restore' }
export interface AppExitResponse { attemptId: string; phase: 'prepare'; ok: boolean; code?: string }

export function isExitOwner(value: unknown): value is ApplicationExitOwner {
  return !!value && typeof value === 'object'
    && 'prepareExit' in value && typeof value.prepareExit === 'function'
    && 'abortExit' in value && typeof value.abortExit === 'function'
}

/** Route wrappers forward their actual mounted owners, never copies of their state. */
export function getPageExitOwners(page: unknown): ApplicationExitOwner[] {
  if (!page || typeof page !== 'object') return []
  if ('getPageExitOwners' in page && typeof page.getPageExitOwners === 'function') {
    const owners: unknown = page.getPageExitOwners()
    if (!Array.isArray(owners) || !owners.every(isExitOwner)) throw new Error('EXIT_OWNER_UNAVAILABLE')
    return owners
  }
  return isExitOwner(page) ? [page] : []
}

function resultCode(result: unknown): string | null {
  if (result && typeof result === 'object') {
    if ('ok' in result && result.ok === true) return null
    if ('status' in result && result.status === 'ready') return null
    if ('code' in result && typeof result.code === 'string') return result.code
  }
  return 'EXIT_SAVE_FAILED'
}

/** Preparation is reversible. Terminal child commits deliberately belong to teardown. */
export function useApplicationExit(options: {
  getOwners(): ApplicationExitOwner[]
  flush(): Promise<boolean>
  flushAudio?(): Promise<boolean | 'failed'>
  respond(response: AppExitResponse): Promise<unknown>
}) {
  const phase = ref<'idle' | 'saving' | 'finishing' | 'failed'>('idle')
  const error = ref('')
  const purpose = ref<'quit' | 'restore'>('quit')
  const recoveryRequired = ref(false)
  const canSkipAudio = ref(false)
  let skipAudioOnNextRequest = false
  let active: { id: string; owners: ApplicationExitOwner[] } | null = null
  const retired = new Set<string>()

  function release() {
    const attempt = active
    active = null
    if (!attempt) return
    retired.add(attempt.id)
    for (const owner of attempt.owners) {
      try { owner.abortExit(attempt.id) } catch { /* Continue releasing other barriers. */ }
    }
  }

  async function respond(response: AppExitResponse) {
    const acknowledgement = await options.respond(response)
    if (acknowledgement && typeof acknowledgement === 'object'
      && 'ok' in acknowledgement && acknowledgement.ok === true) return
    throw new Error('EXIT_RESPONSE_REJECTED')
  }

  async function request(message: AppExitRequest) {
    const id = message?.attemptId
    if (typeof id !== 'string' || !id || id.length > 128 || id.trim() !== id) return
    if (message.phase === 'abort') {
      if (active?.id !== id) return
      release()
      phase.value = 'failed'
      recoveryRequired.value = message.code === 'EXIT_RESTORE_RECOVERY_REQUIRED'
      error.value = recoveryRequired.value
        ? i18n.global.t('settings.databaseSnapshot.restoreRecoveryRequired')
        : message.code?.startsWith('EXIT_RESTORE')
        ? i18n.global.t('settings.databaseSnapshot.restoreRequestFailed')
        : message.code?.startsWith('EXIT_SERVICE') || message.code === 'EXIT_RESUME_FAILED'
        ? '退出服务未能正常停止。API 或自动快照可能已暂停；请重试退出后重新启动应用'
        : '退出未完成，请重试或继续使用'
      return
    }
    if (message.phase !== 'prepare' || active || retired.has(id)) return
    const attempt = { id, owners: [] as ApplicationExitOwner[] }
    active = attempt
    const skipAudio = skipAudioOnNextRequest && message.purpose !== 'restore'
    skipAudioOnNextRequest = false
    canSkipAudio.value = false
    phase.value = 'saving'
    purpose.value = message.purpose === 'restore' ? 'restore' : 'quit'
    error.value = ''
    try {
      attempt.owners = [...new Set(options.getOwners())]
      // Start every barrier before awaiting any one write; no sequential admission gap.
      const results = await Promise.all(attempt.owners.map(async owner => {
        try { return await owner.prepareExit(id) } catch { return { ok: false, code: 'EXIT_SAVE_FAILED' } }
      }))
      if (active !== attempt) return
      const failure = results.map(resultCode).find(code => code !== null)
      if (failure) throw new Error(failure)
      if (!(await options.flush())) throw new Error('EXIT_SAVE_FAILED')
      if (active !== attempt) return
      if (options.flushAudio && !skipAudio) {
        let audioResult: boolean | 'failed'
        try { audioResult = await options.flushAudio() } catch { audioResult = 'failed' }
        if (active !== attempt) return
        if (audioResult !== true) {
          canSkipAudio.value = purpose.value === 'quit'
          throw new Error(audioResult === false ? 'EXIT_AUDIO_CHECKPOINT_TIMEOUT' : 'EXIT_AUDIO_CHECKPOINT_FAILED')
        }
      }
      phase.value = 'finishing'
      await respond({ attemptId: id, phase: 'prepare', ok: true })
    } catch (cause) {
      if (active !== attempt) return
      const code = cause instanceof Error ? cause.message : 'EXIT_SAVE_FAILED'
      release()
      phase.value = 'failed'
      error.value = code === 'IMPORT_IN_PROGRESS'
        ? '批量导入尚未结束。请返回完成或关闭导入面板，再重试退出'
        : code === 'EXIT_AUDIO_CHECKPOINT_TIMEOUT'
        ? '等待音频播放进度保存超时。请重试或返回应用'
        : code === 'EXIT_AUDIO_CHECKPOINT_FAILED'
        ? '音频播放进度保存失败。请重试或返回应用'
        : `保存未完成（${code}）。请重试，或返回检查后再退出`
      try { await options.respond({ attemptId: id, phase: 'prepare', ok: false, code }) } catch { /* Window stays open. */ }
    }
  }

  function cancel() {
    if (phase.value === 'finishing' || recoveryRequired.value) return
    const id = active?.id
    release()
    phase.value = 'idle'
    canSkipAudio.value = false
    skipAudioOnNextRequest = false
    error.value = ''
    if (id) void options.respond({ attemptId: id, phase: 'prepare', ok: false, code: 'EXIT_CANCELLED' }).catch(() => undefined)
  }

  function armAudioSkip() {
    if (!canSkipAudio.value || phase.value !== 'failed' || purpose.value !== 'quit') return false
    skipAudioOnNextRequest = true
    return true
  }

  return { phase, error, purpose, recoveryRequired, canSkipAudio, armAudioSkip, request, cancel, dispose: release }
}
