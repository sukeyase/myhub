import { onBeforeUnmount, ref } from 'vue'

type ExitResult = { ok: true } | { ok: false; code: string }
const failure = (code: string): ExitResult => ({ ok: false, code })
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.trim() === id && id.length <= 128

/** Images/Novels own verification commands; SettingsView owns the final snapshot/write. */
export function useMediaSettingsExit() {
  const exitLocked = ref(false)
  let alive = true
  let failed = false
  let failureRevision = 0
  const pending = new Set<Promise<boolean>>()
  const retired = new Set<string>()
  let committedId: string | null = null
  let active: {
    id: string
    ready: boolean
    promise: Promise<ExitResult>
    cancel(result: ExitResult): void
  } | null = null

  function acceptsSettingsInput() { return alive && !exitLocked.value }

  function runSettingsTest(command: () => Promise<boolean>): Promise<boolean> {
    if (!acceptsSettingsInput()) return Promise.resolve(false)
    const revision = failureRevision
    // Register before executing, so synchronous callbacks cannot bypass the barrier.
    let finish!: (ok: boolean) => void
    const accepted = new Promise<boolean>(resolve => { finish = resolve })
    const operation = accepted.then(ok => {
      if (!ok) { failed = true; failureRevision += 1 }
      else if (failureRevision === revision) failed = false
      return ok
    })
    pending.add(operation)
    void operation.then(() => pending.delete(operation))
    try { Promise.resolve(command()).then(finish, () => finish(false)) }
    catch { finish(false) }
    return operation
  }

  function prepareExit(id: string): Promise<ExitResult> {
    if (!validId(id)) return Promise.resolve(failure('INVALID_EXIT_ATTEMPT'))
    if (!alive) return Promise.resolve(failure('EXIT_OWNER_ENDED'))
    if (active) return active.id === id ? active.promise : Promise.resolve(failure('EXIT_ATTEMPT_BUSY'))
    if (retired.has(id)) return Promise.resolve(failure('STALE_EXIT_ATTEMPT'))
    exitLocked.value = true
    let cancel!: (result: ExitResult) => void
    const cancelled = new Promise<ExitResult>(resolve => { cancel = resolve })
    const attempt = { id, ready: false, promise: Promise.resolve<ExitResult>({ ok: true }), cancel }
    active = attempt
    const operation = Promise.all([...pending]).then((): ExitResult => {
      if (!alive) return failure('EXIT_OWNER_ENDED')
      if (active !== attempt) return failure('STALE_EXIT_ATTEMPT')
      if (failed) return failure('SETTINGS_TEST_FAILED')
      attempt.ready = true
      return { ok: true }
    })
    attempt.promise = Promise.race([operation, cancelled])
    return attempt.promise
  }

  async function commitExit(id: string): Promise<ExitResult> {
    if (!validId(id)) return failure('INVALID_EXIT_ATTEMPT')
    if (committedId === id) return { ok: true }
    if (!alive) return failure('EXIT_OWNER_ENDED')
    if (!active) return failure(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (active.id !== id) return failure('EXIT_ATTEMPT_BUSY')
    if (!active.ready) return failure('EXIT_NOT_PREPARED')
    committedId = id
    active = null
    alive = false
    return { ok: true }
  }

  function abortExit(id: string): ExitResult {
    if (!validId(id)) return failure('INVALID_EXIT_ATTEMPT')
    if (!alive) return failure('EXIT_OWNER_ENDED')
    if (!active) return failure(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (active.id !== id) return failure('EXIT_ATTEMPT_BUSY')
    active.cancel(failure('STALE_EXIT_ATTEMPT'))
    retired.add(id)
    active = null
    exitLocked.value = false
    // Accepted commands and their failures remain owned across abort/retry.
    return { ok: true }
  }

  onBeforeUnmount(() => {
    alive = false
    exitLocked.value = true
    committedId = null
    active?.cancel(failure('EXIT_OWNER_ENDED'))
    active = null
  })

  return { exitLocked, acceptsSettingsInput, runSettingsTest,
    isSettingsOwnerAlive: () => alive, prepareExit, commitExit, abortExit }
}
