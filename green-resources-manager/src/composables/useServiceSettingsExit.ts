import { onBeforeUnmount, ref } from 'vue'

type Result = { ok: true } | { ok: false; code: string }
const fail = (code: string): Result => ({ ok: false, code })
const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id

/** Pet/Updates drain accepted native commands; optional service errors are already reported by the panel. */
export function useServiceSettingsExit(cleanup: () => void = () => {}) {
  const exitLocked = ref(false)
  let alive = true
  let committed: string | null = null
  const retired = new Set<string>()
  const pending = new Set<Promise<unknown>>()
  let active: { id: string; ready: boolean; promise: Promise<Result>; cancel(result: Result): void } | null = null
  const acceptsServiceInput = () => alive && !exitLocked.value
  function runServiceOperation(command: () => Promise<void>): Promise<void> {
    if (!acceptsServiceInput()) return Promise.resolve()
    const operation = Promise.resolve().then(command)
    pending.add(operation)
    void operation.then(() => pending.delete(operation), () => pending.delete(operation))
    return operation
  }
  function prepareExit(id: string): Promise<Result> {
    if (!valid(id)) return Promise.resolve(fail('INVALID_EXIT_ATTEMPT'))
    if (!alive) return Promise.resolve(fail('EXIT_OWNER_ENDED'))
    if (active) return active.id === id ? active.promise : Promise.resolve(fail('EXIT_ATTEMPT_BUSY'))
    if (retired.has(id)) return Promise.resolve(fail('STALE_EXIT_ATTEMPT'))
    exitLocked.value = true
    let cancel!: (result: Result) => void
    const cancelled = new Promise<Result>(resolve => { cancel = resolve })
    const attempt = { id, ready: false, cancel, promise: Promise.resolve<Result>({ ok: true }) }
    active = attempt
    attempt.promise = Promise.race([Promise.allSettled([...pending]).then((): Result => {
      if (!alive) return fail('EXIT_OWNER_ENDED')
      if (active !== attempt) return fail('STALE_EXIT_ATTEMPT')
      attempt.ready = true
      return { ok: true }
    }), cancelled])
    return attempt.promise
  }
  function abortExit(id: string): Result {
    if (!valid(id)) return fail('INVALID_EXIT_ATTEMPT')
    if (!alive) return fail('EXIT_OWNER_ENDED')
    if (!active) return fail(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (active.id !== id) return fail('EXIT_ATTEMPT_BUSY')
    active.cancel(fail('STALE_EXIT_ATTEMPT'))
    retired.add(id)
    active = null
    exitLocked.value = false
    return { ok: true }
  }
  async function commitExit(id: string): Promise<Result> {
    if (!valid(id)) return fail('INVALID_EXIT_ATTEMPT')
    if (committed === id) return { ok: true }
    if (!alive) return fail('EXIT_OWNER_ENDED')
    if (!active) return fail(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (active.id !== id) return fail('EXIT_ATTEMPT_BUSY')
    if (!active.ready) return fail('EXIT_NOT_PREPARED')
    committed = id
    alive = false
    active = null
    cleanup()
    return { ok: true }
  }
  onBeforeUnmount(() => {
    alive = false
    exitLocked.value = true
    committed = null
    active?.cancel(fail('EXIT_OWNER_ENDED'))
    active = null
    cleanup()
  })
  return { exitLocked, acceptsServiceInput, runServiceOperation, isServiceOwnerAlive: () => alive,
    prepareExit, abortExit, commitExit }
}
