import { onBeforeUnmount, ref } from 'vue'

type ExitResult = { ok: true } | { ok: false; code: string }
const failure = (code: string): ExitResult => ({ ok: false, code })
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.trim().length > 0 && id.length <= 128

/** Only for inert or synchronous parent-emitting panels. No draft or async work is owned here. */
export function useBasicSettingsExit() {
  const exitLocked = ref(false)
  let alive = true
  let active: { id: string; preparation: Promise<ExitResult> } | null = null
  let committedId: string | null = null
  const retired = new Set<string>()

  function prepareExit(id: string): Promise<ExitResult> {
    if (!validId(id)) return Promise.resolve(failure('INVALID_EXIT_ATTEMPT'))
    if (!alive) return Promise.resolve(failure('EXIT_OWNER_ENDED'))
    if (active) return active.id === id ? active.preparation : Promise.resolve(failure('EXIT_ATTEMPT_BUSY'))
    if (retired.has(id)) return Promise.resolve(failure('STALE_EXIT_ATTEMPT'))
    exitLocked.value = true
    active = { id, preparation: Promise.resolve({ ok: true }) }
    return active.preparation
  }

  async function commitExit(id: string): Promise<ExitResult> {
    if (!validId(id)) return failure('INVALID_EXIT_ATTEMPT')
    if (committedId === id) return { ok: true }
    if (!alive) return failure('EXIT_OWNER_ENDED')
    if (!active) return failure(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (active.id !== id) return failure('EXIT_ATTEMPT_BUSY')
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
    retired.add(id)
    active = null
    exitLocked.value = false
    return { ok: true }
  }

  onBeforeUnmount(() => {
    alive = false
    committedId = null
    active = null
    exitLocked.value = true
  })

  return { exitLocked, prepareExit, commitExit, abortExit,
    acceptsSettingsInput: () => alive && !exitLocked.value }
}
