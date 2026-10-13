/// <reference types="vite/client" />
import type { ActionExecutionResult } from './ResourceActionHandlers'

/** DEV-only, opt-in observation. Never changes an action or exposes runtime paths. */
export function reportResourceActionForAcceptance(
  identity: { resourceId: unknown; resourceType: unknown; name: unknown },
  result: ActionExecutionResult,
): void {
  if (!import.meta.env.DEV || typeof document === 'undefined') return
  try {
    const token = document.documentElement.getAttribute('data-grm-action-observer-token')
    if (!token || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return
    if (typeof identity.resourceId !== 'string' || !identity.resourceId ||
        typeof identity.resourceType !== 'string' || !identity.resourceType ||
        typeof identity.name !== 'string') return
    const projectedResult = result.ok
      ? Object.freeze({ ok: true, action: result.action })
      : Object.freeze({ ok: false, code: result.code })
    document.dispatchEvent(new CustomEvent('grm:resource-action-complete', {
      detail: Object.freeze({ token, resourceId: identity.resourceId, resourceType: identity.resourceType, name: identity.name, result: projectedResult }),
    }))
  } catch {
    // An absent/broken diagnostic observer must not affect the production action.
  }
}
