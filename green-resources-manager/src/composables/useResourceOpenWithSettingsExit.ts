import { onBeforeUnmount, type Ref } from 'vue'

export type ResourceOpenWithSettingsExitResult =
  | { ok: true }
  | { ok: false; code: string }

export type ResourceOpenWithSettingsExitOwner = {
  prepareExit(attemptId: string): Promise<unknown>
  commitExit(attemptId: string): Promise<unknown>
  abortExit(attemptId: string): unknown
}

type Attempt = {
  id: string
  owners: ResourceOpenWithSettingsExitOwner[]
  phase: 'preparing' | 'ready' | 'failed' | 'committing' | 'committed' | 'aborted' | 'ended'
  preparePromise: Promise<ResourceOpenWithSettingsExitResult>
  commitPromise: Promise<ResourceOpenWithSettingsExitResult> | null
  committedCount: number
}

const failure = (code: string): ResourceOpenWithSettingsExitResult => ({ ok: false, code })

function validAttemptId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.trim() === id && id.length <= 128
}

function normalizeResult(value: unknown): ResourceOpenWithSettingsExitResult | null {
  if (typeof value !== 'object' || value === null) return null
  try {
    const result = value as Record<string, unknown>
    const keys = Object.keys(result)
    if (result.ok === true && keys.length === 1 && keys[0] === 'ok') return { ok: true }
    if (result.ok === false && typeof result.code === 'string' && result.code.length > 0
        && keys.length === 2 && keys.includes('ok') && keys.includes('code')) {
      return { ok: false, code: result.code }
    }
  } catch {
    return null
  }
  return null
}

function isExitOwner(value: unknown): value is ResourceOpenWithSettingsExitOwner {
  if (typeof value !== 'object' || value === null) return false
  const owner = value as Record<string, unknown>
  return typeof owner.prepareExit === 'function'
    && typeof owner.commitExit === 'function'
    && typeof owner.abortExit === 'function'
}

async function invokeAsync(
  owner: ResourceOpenWithSettingsExitOwner,
  method: 'prepareExit' | 'commitExit',
  id: string,
): Promise<ResourceOpenWithSettingsExitResult> {
  try {
    return normalizeResult(await owner[method](id)) ?? failure('EXIT_OPERATION_FAILED')
  } catch {
    return failure('EXIT_OPERATION_FAILED')
  }
}

function invokeAbort(owner: ResourceOpenWithSettingsExitOwner, id: string): ResourceOpenWithSettingsExitResult {
  try {
    return normalizeResult(owner.abortExit(id)) ?? failure('EXIT_OPERATION_FAILED')
  } catch {
    return failure('EXIT_OPERATION_FAILED')
  }
}

/**
 * Combines the existing page owner with the shared open-with editor owner.
 * It coordinates only prepare/commit/abort and never writes settings itself.
 */
export function useResourceOpenWithSettingsExit(
  pageOwner: ResourceOpenWithSettingsExitOwner,
  moduleOwnerRef: Ref<unknown>,
) {
  let alive = true
  let attempt: Attempt | null = null
  const retired = new Set<string>()
  const committed = new Set<string>()

  function prepareExit(id: string): Promise<ResourceOpenWithSettingsExitResult> {
    if (!validAttemptId(id)) return Promise.resolve(failure('INVALID_EXIT_ATTEMPT'))
    if (!alive) return Promise.resolve(failure('EXIT_OWNER_ENDED'))
    if (committed.has(id)) return Promise.resolve({ ok: true })
    if (attempt) {
      return attempt.id === id ? attempt.preparePromise : Promise.resolve(failure('EXIT_ATTEMPT_BUSY'))
    }
    if (retired.has(id)) return Promise.resolve(failure('STALE_EXIT_ATTEMPT'))

    const moduleOwner = moduleOwnerRef.value
    if (!isExitOwner(pageOwner) || !isExitOwner(moduleOwner)) {
      return Promise.resolve(failure('EXIT_OWNER_UNAVAILABLE'))
    }

    const active: Attempt = {
      id,
      owners: [pageOwner, moduleOwner],
      phase: 'preparing',
      preparePromise: Promise.resolve(failure('EXIT_OPERATION_FAILED')),
      commitPromise: null,
      committedCount: 0,
    }
    attempt = active
    active.preparePromise = Promise.all(active.owners.map(owner => invokeAsync(owner, 'prepareExit', id)))
      .then((results): ResourceOpenWithSettingsExitResult => {
        if (!alive) return failure('EXIT_OWNER_ENDED')
        if (attempt !== active) return failure('STALE_EXIT_ATTEMPT')
        const failed = results.find(result => !result.ok)
        active.phase = failed ? 'failed' : 'ready'
        return failed ?? { ok: true }
      })
      .catch(() => {
        if (!alive) return failure('EXIT_OWNER_ENDED')
        if (attempt !== active) return failure('STALE_EXIT_ATTEMPT')
        active.phase = 'failed'
        return failure('EXIT_OPERATION_FAILED')
      })
    return active.preparePromise
  }

  function abortExit(id: string): ResourceOpenWithSettingsExitResult {
    if (!validAttemptId(id)) return failure('INVALID_EXIT_ATTEMPT')
    if (!alive) return failure('EXIT_OWNER_ENDED')
    if (!attempt) return failure(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
    if (attempt.id !== id) return failure('EXIT_ATTEMPT_BUSY')
    if (attempt.phase === 'committed' || attempt.phase === 'ended') return failure('EXIT_NOT_PREPARED')

    const results = attempt.owners.map(owner => invokeAbort(owner, id))
    const failed = results.find(result => !result.ok)
    if (failed) return failed
    attempt.phase = 'aborted'
    retired.add(id)
    attempt = null
    return { ok: true }
  }

  function commitExit(id: string): Promise<ResourceOpenWithSettingsExitResult> {
    if (!validAttemptId(id)) return Promise.resolve(failure('INVALID_EXIT_ATTEMPT'))
    if (committed.has(id)) return Promise.resolve({ ok: true })
    if (!alive) return Promise.resolve(failure('EXIT_OWNER_ENDED'))
    if (!attempt) return Promise.resolve(failure(retired.has(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED'))
    if (attempt.id !== id) return Promise.resolve(failure('EXIT_ATTEMPT_BUSY'))
    if (attempt.commitPromise) return attempt.commitPromise
    if (attempt.phase !== 'ready') return Promise.resolve(failure('EXIT_NOT_PREPARED'))

    const active = attempt
    active.phase = 'committing'
    active.commitPromise = (async () => {
      for (const owner of active.owners) {
        if (!alive) return failure('EXIT_OWNER_ENDED')
        const result = await invokeAsync(owner, 'commitExit', id)
        if (!alive) return failure('EXIT_OWNER_ENDED')
        if (attempt !== active) return failure('STALE_EXIT_ATTEMPT')
        if (!result.ok) {
          if (active.committedCount > 0) {
            active.phase = 'ended'
            alive = false
            attempt = null
          } else {
            active.phase = 'ready'
            active.commitPromise = null
          }
          return result
        }
        active.committedCount += 1
      }

      active.phase = 'committed'
      committed.add(id)
      retired.add(id)
      attempt = null
      alive = false
      return { ok: true }
    })()
    return active.commitPromise
  }

  onBeforeUnmount(() => {
    alive = false
    if (attempt && attempt.phase !== 'committed') attempt.phase = 'ended'
    attempt = null
  })

  return { prepareExit, commitExit, abortExit }
}
