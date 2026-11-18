/**
 * Phase 15 Round B3: descendant scan state machine for FolderPicker safety.
 *
 * Extracted from GenericResourceView's scan watcher so it can be tested
 * independently and reused. The composable manages:
 *  - BFS traversal of folder descendants via folderTreeChildren API
 *  - Operation ID gating (late scans can't overwrite newer operations)
 *  - Disposal on component unmount
 *  - fail-closed on API error or missing API
 */
import { ref, type Ref } from 'vue'
import i18n from '../locales'

export interface DescendantScanState {
  disabledFolderIds: Ref<string[]>
  scanning: Ref<boolean>
  error: Ref<string | null>
}

export interface DescendantScanDeps {
  /** Returns the current electronAPI (may be undefined in tests). */
  getApi: () => any
  /** Returns the current pageId for descendant queries. */
  getPageId: () => string
}

export function useDescendantScan(deps: DescendantScanDeps): DescendantScanState & {
  /** Begin a scan from rootFolderId. Returns immediately; state updates asynchronously. */
  startScan: (rootFolderId: string) => void
  /** Abort current scan and reset state (called when picker closes). */
  reset: () => void
  /** Dispose the scan engine (called on component unmount). */
  dispose: () => void
} {
  const disabledFolderIds = ref<string[]>([])
  const scanning = ref(false)
  const error = ref<string | null>(null)
  let scanOpId = 0
  let disposed = false

  function isCurrent(id: number): boolean {
    return !disposed && scanOpId === id
  }

  async function runScan(rootFolderId: string, opId: number) {
    const api = deps.getApi()
    const disabled: string[] = [rootFolderId]

    if (!api?.folderTreeChildren) {
      if (isCurrent(opId)) {
        error.value = i18n.global.t('common.folders.tree.descendantScanUnavailable')
        disabledFolderIds.value = [rootFolderId]
        scanning.value = false
      }
      return
    }

    const queue = [rootFolderId]
    const seen = new Set([rootFolderId])
    let apiFailed = false

    while (queue.length > 0) {
      if (!isCurrent(opId)) return // abandoned by newer operation or dispose
      const current = queue.shift()!
      try {
        const r = await api.folderTreeChildren({ pageId: deps.getPageId(), parentFolderId: current })
        if (!isCurrent(opId)) return
        if (r.ok && r.data) {
          for (const child of r.data) {
            if (!seen.has(child.id)) {
              seen.add(child.id)
              disabled.push(child.id)
              queue.push(child.id)
            }
          }
        } else {
          apiFailed = true
          break
        }
      } catch {
        apiFailed = true
        break
      }
    }

    if (!isCurrent(opId)) return
    if (apiFailed) {
      error.value = i18n.global.t('common.folders.tree.descendantScanIncomplete')
      disabledFolderIds.value = [rootFolderId] // at least disable self
    } else {
      disabledFolderIds.value = disabled
    }
    scanning.value = false
  }

  function startScan(rootFolderId: string) {
    scanning.value = true
    error.value = null
    const opId = ++scanOpId
    runScan(rootFolderId, opId)
  }

  function reset() {
    disabledFolderIds.value = []
    scanning.value = false
    error.value = null
    scanOpId++ // invalidate in-flight scans
  }

  function dispose() {
    disposed = true
    scanOpId++ // invalidate all in-flight scans
  }

  return {
    disabledFolderIds,
    scanning,
    error,
    startScan,
    reset,
    dispose,
  }
}
