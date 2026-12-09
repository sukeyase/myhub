import { ref, type Ref } from 'vue'
import disguiseManager from '../../utils/DisguiseManager'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

export const RESOURCE_FILTER_HIDDEN_LABEL = '•••'

export interface ResourceFilterPresentation {
  revision: Ref<number>
  getDisguiseMode(): boolean
  displayName(rawName: unknown): string
  setScopeKey(scopeKey: string): void
  setDisguiseMode(enabled: boolean): void
  dispose(): void
}

export interface ResourceFilterPresentationDependencies {
  getDisguiseTag?: (rawName: string) => Promise<unknown>
  isDisguiseModeEnabled?: () => boolean
  initialScopeKey?: string
}

export function createResourceFilterPresentation(
  dependencies: ResourceFilterPresentationDependencies = {},
): ResourceFilterPresentation {
  const getDisguiseTag = dependencies.getDisguiseTag
    ?? ((rawName: string) => disguiseManager.getDisguiseTag(rawName))
  const readDisguiseMode = dependencies.isDisguiseModeEnabled
    ?? (() => isDisguiseModeEnabled())
  const revision = ref(0)
  const displayNames = new Map<string, string>()
  const pendingNames = new Set<string>()
  const failedNames = new Set<string>()
  let scopeKey = dependencies.initialScopeKey ?? ''
  let generation = 0
  let disposed = false
  let disguiseEnabled = readModeSafely()

  function readModeSafely(): boolean {
    try {
      return Boolean(readDisguiseMode())
    } catch {
      return true
    }
  }

  function isCurrentRequest(requestScope: string, requestGeneration: number): boolean {
    return !disposed
      && disguiseEnabled
      && scopeKey === requestScope
      && generation === requestGeneration
  }

  function finishFailure(rawName: string, requestScope: string, requestGeneration: number): void {
    if (!isCurrentRequest(requestScope, requestGeneration)) return
    pendingNames.delete(rawName)
    failedNames.add(rawName)
    revision.value += 1
  }

  function loadDisplayName(rawName: string, requestScope: string, requestGeneration: number): void {
    pendingNames.add(rawName)
    let request: Promise<unknown>
    try {
      request = Promise.resolve(getDisguiseTag(rawName))
    } catch {
      finishFailure(rawName, requestScope, requestGeneration)
      return
    }
    void request.then((value) => {
      if (!isCurrentRequest(requestScope, requestGeneration)) return
      pendingNames.delete(rawName)
      const displayName = typeof value === 'string' ? value.trim() : ''
      if (displayName.length > 0 && displayName !== rawName) {
        displayNames.set(rawName, displayName)
      } else {
        failedNames.add(rawName)
      }
      revision.value += 1
    }, () => finishFailure(rawName, requestScope, requestGeneration))
  }

  function displayName(rawValue: unknown): string {
    // Reading the ref makes all consumers refresh when a pending disguise resolves.
    void revision.value
    if (disposed) return RESOURCE_FILTER_HIDDEN_LABEL
    const rawName = typeof rawValue === 'string' ? rawValue : String(rawValue ?? '')
    if (!disguiseEnabled) return rawName
    if (rawName.length === 0) return RESOURCE_FILTER_HIDDEN_LABEL
    const cached = displayNames.get(rawName)
    if (cached !== undefined) return cached
    if (!pendingNames.has(rawName) && !failedNames.has(rawName)) {
      loadDisplayName(rawName, scopeKey, generation)
    }
    return RESOURCE_FILTER_HIDDEN_LABEL
  }

  function resetScopeState(): void {
    generation += 1
    displayNames.clear()
    pendingNames.clear()
    failedNames.clear()
    revision.value += 1
  }

  return {
    revision,
    getDisguiseMode(): boolean {
      void revision.value
      return disguiseEnabled
    },
    displayName,
    setScopeKey(nextScopeKey: string): void {
      const normalized = typeof nextScopeKey === 'string' ? nextScopeKey : ''
      if (scopeKey === normalized) return
      scopeKey = normalized
      resetScopeState()
    },
    setDisguiseMode(enabled: boolean): void {
      const nextEnabled = Boolean(enabled)
      if (disguiseEnabled === nextEnabled) return
      disguiseEnabled = nextEnabled
      resetScopeState()
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      generation += 1
      displayNames.clear()
      pendingNames.clear()
      failedNames.clear()
    },
  }
}
