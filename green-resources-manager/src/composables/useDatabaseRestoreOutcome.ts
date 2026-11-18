import type { DatabaseRestoreOutcome, DatabaseRestoreOutcomeCommands } from '../types/databaseSnapshot'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function isOutcome(value: unknown): value is DatabaseRestoreOutcome {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const result = value as Record<string, unknown>
  return Object.keys(result).length === 4
    && Object.keys(result).every((key) => ['initiatingRequestId', 'requestId', 'outcome', 'scope'].includes(key))
    && typeof result.initiatingRequestId === 'string' && UUID.test(result.initiatingRequestId)
    && typeof result.requestId === 'string' && UUID.test(result.requestId)
    && result.scope === 'database-only'
    && (result.outcome === 'restored' || result.outcome === 'rolled-back')
}

/** Start only after the main window's notification host is initialized. */
export function subscribeDatabaseRestoreOutcome(
  api: DatabaseRestoreOutcomeCommands | undefined,
  notify: (outcome: DatabaseRestoreOutcome) => number | string | null | undefined,
): () => void {
  if (typeof api?.databaseRestoreGetOutcome !== 'function'
    || typeof api.databaseRestoreAcknowledgeOutcome !== 'function'
    || typeof api.onDatabaseRestoreOutcomeReady !== 'function') return () => {}

  let active = true
  let subscribed = false
  let running = false
  let dirty = false
  const displayed = new Set<string>()
  const acknowledged = new Set<string>()

  async function query() {
    running = true
    try {
      do {
        dirty = false
        try {
          const response = await api.databaseRestoreGetOutcome()
          if (!active || response?.ok !== true || !isOutcome(response.result)) continue
          const result = response.result
          const identity = { initiatingRequestId: result.initiatingRequestId, requestId: result.requestId }
          const key = JSON.stringify([identity.initiatingRequestId, identity.requestId])
          if (!displayed.has(key)) {
            const notificationId = notify(result)
            if (notificationId == null) continue
            displayed.add(key)
          }
          if (!active || acknowledged.has(key)) continue
          const acknowledgment = await api.databaseRestoreAcknowledgeOutcome(identity)
          if (active && acknowledgment?.ok === true) acknowledged.add(key)
        } catch {
          // Leave the backend record retryable. A later ready event retries without
          // redisplaying in this host; a crash before ack may display it next boot.
        }
      } while (active && dirty)
    } finally {
      running = false
    }
  }

  function requestQuery() {
    if (!active) return
    dirty = true
    if (subscribed && !running) void query()
  }

  let unsubscribe: (() => void) | undefined
  try {
    // Subscribe before querying; events during an in-flight query cause one rerun.
    unsubscribe = api.onDatabaseRestoreOutcomeReady(requestQuery)
    if (typeof unsubscribe !== 'function') {
      active = false
      return () => {}
    }
    subscribed = true
    requestQuery()
  } catch {
    active = false
  }

  return () => {
    if (!active) return
    active = false
    try { unsubscribe?.() } catch { /* Startup feedback must not block teardown. */ }
  }
}
