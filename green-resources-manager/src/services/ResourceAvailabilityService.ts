/**
 * ResourceAvailabilityService
 *
 * 纯业务服务：调用主进程 resolve-resource-path IPC 并返回结构化结果。
 * 不包含 UI 逻辑。
 */
import type { StorageBinding, ResolveResult } from '../types/storageBinding'

export async function resolveResourceAvailability(
  storageBinding: StorageBinding | null | undefined,
  originalPath?: string,
  isWebsite?: boolean,
  useFreshSnapshot?: boolean
): Promise<ResolveResult> {
  if (!window.electronAPI?.resolveResourcePath) {
    return {
      success: false,
      error: { code: 'UNSUPPORTED', message: 'Electron API 不可用' }
    }
  }

  const detachedBinding =
    // StorageBinding contains scalar fields; detach Vue Proxy before contextBridge/IPC cloning.
    storageBinding == null ? null : { ...storageBinding }
  const path = originalPath ?? undefined
  const website = isWebsite ?? false
  if (useFreshSnapshot === true) {
    return window.electronAPI.resolveResourcePath(detachedBinding, path, website, true)
  }
  return window.electronAPI.resolveResourcePath(detachedBinding, path, website)
}
