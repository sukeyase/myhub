import type { ApplicationExitOwner } from './useApplicationExit'

/** Track accepted page writes without hiding a rejected operation behind its queue tail. */
export function createPendingWriteExitOwner(
  retryFailedWrite?: () => Promise<unknown>,
  hasUnresolvedFailure?: () => boolean,
) {
  let writeFailed = false
  let failureRevision = 0
  const pending = new Set<Promise<boolean>>()
  let active: { id: string; promise: Promise<{ ok: boolean; code?: string }> } | null = null
  const retired = new Set<string>()
  const owner: ApplicationExitOwner = {
    prepareExit(id) {
      if (retired.has(id)) return Promise.resolve({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      if (active) return active.id === id ? active.promise : Promise.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      const attempt = { id, promise: Promise.resolve({ ok: true }) as Promise<{ ok: boolean; code?: string }> }
      active = attempt
      const retryNeeded = writeFailed
      attempt.promise = Promise.all([...pending]).then(async results => {
        if (active !== attempt) return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        if (!results.every(Boolean) || hasUnresolvedFailure?.()) return { ok: false, code: 'PAGE_SAVE_FAILED' }
        if (retryNeeded && retryFailedWrite) {
          const revision = failureRevision
          try {
            await track(Promise.resolve().then(retryFailedWrite))
            if (failureRevision === revision) writeFailed = false
          } catch { return { ok: false, code: 'PAGE_SAVE_FAILED' } }
        }
        if (active !== attempt) return { ok: false, code: 'EXIT_PREPARE_CANCELLED' }
        return writeFailed || hasUnresolvedFailure?.() ? { ok: false, code: 'PAGE_SAVE_FAILED' } : { ok: true }
      })
      return attempt.promise
    },
    abortExit(id) {
      if (active?.id !== id) return { ok: false, code: 'STALE_EXIT_ATTEMPT' }
      retired.add(id)
      active = null
      return { ok: true }
    },
  }
  function track<T>(operation: Promise<T>): Promise<T> {
    const settled = operation.then(() => true, () => { writeFailed = true; failureRevision += 1; return false })
    pending.add(settled)
    void settled.then(() => pending.delete(settled))
    return operation
  }
  return { owner, track, isPreparing: () => active !== null }
}
