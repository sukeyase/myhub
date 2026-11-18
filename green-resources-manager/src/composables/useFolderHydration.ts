/**
 * useFolderHydration — 文件夹水合（Phase 19 Round 2，设计报告 v11 §8.1）
 *
 * 契约：
 * - 不接收 opId（由调用方通过 deepLinkOpId 管理生命周期）；
 * - 纯 IPC + 身份校验：folderGet → 校验 id/pageId 匹配；
 * - 失败返回脱敏 code（FOLDER_NOT_FOUND / IDENTITY_MISMATCH），不含路径/SQL/原始 message。
 */
export interface FolderHydrationResult {
  ok: boolean
  folder?: Record<string, unknown>
  code?: string
}

export async function hydrateFolder(
  hit: { folderId: string; pageId: string },
): Promise<FolderHydrationResult> {
  const result = await window.electronAPI.folderGet({ folderId: hit.folderId })
  if (!result.ok || !result.data) {
    return { ok: false, code: result.code || 'FOLDER_NOT_FOUND' }
  }
  const folder = result.data
  if (folder.id !== hit.folderId || folder.pageId !== hit.pageId) {
    return { ok: false, code: 'IDENTITY_MISMATCH' }
  }
  return { ok: true, folder }
}
