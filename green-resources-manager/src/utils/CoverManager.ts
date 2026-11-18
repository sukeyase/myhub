/**
 * CoverManager - 封面图片管理工具
 * 统一处理封面图片的保存和解析
 */
import saveManager from './SaveManager.ts'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { ResourceField } from '@resources/base/ResourceField.ts'
import { localCoverUrl } from './localCoverUrl'

/**
 * 封面字段列表，所有可能包含封面路径的字段
 */
const COVER_FIELDS = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'] as const

/**
 * 资源类型到保存目录的映射
 */
const RESOURCE_TYPE_TO_DIR_MAP: Record<string, string> = {
  Game: 'games',
  Software: 'software',
  Image: 'images',
  Manga: 'images',
  SingleImage: 'singleImage',
  Video: 'videos',
  Anime: 'videos',
  Novel: 'novels',
  Website: 'websites',
  Audio: 'audios',
  Other: 'other'
}

function getResourceTypeDir(resourceType: string): string {
  return RESOURCE_TYPE_TO_DIR_MAP[resourceType] || 'other'
}

type CoverField = typeof COVER_FIELDS[number]
type CoverPatch = Partial<Record<CoverField, ResourceField<string> | { value: string } | string>>
type CoverWriteResult = { success: boolean; coverPath?: string }
type CoverPathResult = { success: boolean; fullPath?: string }

function coverSourceKind(source: string): 'local' | 'relative' | 'embedded' | 'url' | 'unsupported' {
  if (!source.trim() || source.includes('\0')) return 'unsupported'
  if (/^data:/i.test(source)) return 'embedded'
  if (/^(?:https?:\/\/|archive:\/\/|file:)/i.test(source)) return 'url'
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(source)) return 'local'
  if (/^[a-z][\w+.-]*:/i.test(source)) return 'unsupported'
  return 'relative'
}

function extractCoverFromResource(resource: object) {
  for (const field of COVER_FIELDS) {
    if (!(field in resource)) continue
    const original = (resource as Record<string, unknown>)[field]
    const source = BaseResources.extractPrimitiveValue(original)
    if (typeof source === 'string' && source.trim()) return { field, original, source }
  }
  return null
}

function copyCoverField(original: unknown, coverPath: string): CoverPatch[CoverField] {
  if (original instanceof ResourceField) {
    const field = new ResourceField<string>({
      defaultValue: original.defaultValue,
      saveable: original.saveable,
      editType: original.editType ?? undefined,
    })
    field.value = coverPath
    return field
  }
  if (original && typeof original === 'object' && 'value' in original) {
    return { ...original, value: coverPath }
  }
  return coverPath
}

/** Return only the persisted cover field. The caller owns committing it to the current resource. */
export async function processCoverForResource(
  resource: object,
  resourceType: string,
  resourceId: string,
): Promise<CoverPatch | null> {
  const api = window.electronAPI
  const cover = api ? extractCoverFromResource(resource) : null
  if (!cover) return null

  const kind = coverSourceKind(cover.source)
  const save = kind === 'local' ? api.saveCoverToFolder : kind === 'embedded' ? api.saveCoverFromDataUrl : null
  if (typeof save !== 'function') return null

  try {
    const result: CoverWriteResult = await save(
      cover.source, saveManager.dataDirectory, getResourceTypeDir(resourceType), resourceId,
    )
    if (!result?.success || !result.coverPath) return null
    return { [cover.field]: copyCoverField(cover.original, result.coverPath) }
  } catch {
    // The original source remains displayable when copying the cover fails.
    return null
  }
}

/** Resolve portable paths against the selected profile before local file IPC. */
export async function resolveCoverPath(coverPath: string): Promise<string> {
  if (coverSourceKind(coverPath) !== 'relative') return coverPath
  try {
    const result: CoverPathResult | undefined = await window.electronAPI?.getCoverFullPath?.(
      coverPath, saveManager.dataDirectory,
    )
    if (result?.success && result.fullPath) return result.fullPath
  } catch {
    // Keep the original relative source if the profile resolver is not available.
  }
  return coverPath
}

/** Provide a browser-ready source for direct image consumers such as folder cards. */
export async function getCoverUrl(coverPath: string): Promise<string> {
  if (typeof coverPath !== 'string') return ''
  const path = await resolveCoverPath(coverPath)
  const kind = coverSourceKind(path)
  if (kind === 'unsupported') return ''
  return kind === 'local' ? localCoverUrl(path) : path
}

// ---- Phase 9: Folder Cover Management ----

interface FolderOpState {
  generation: number
  committed?: {
    operationId: string
    stagingToken: string
  }
}

const folderOps = new Map<string, FolderOpState>()
let globalGeneration = 0

function nextGeneration(folderId: string): number {
  const gen = ++globalGeneration
  const current = folderOps.get(folderId)
  folderOps.set(folderId, { generation: gen, committed: current?.committed })
  return gen
}

export async function cacheFolderCover(params: {
  folderId: string
  coverMode: 'child-resource' | 'custom'
  coverResourceId?: string
  sourcePath?: string
}): Promise<{
  ok: boolean
  stagingToken?: string; stagingExt?: string
  stagingSize?: { width: number; height: number }
  code?: string; message?: string
}> {
  if (!window.electronAPI?.folderCoverStage) {
    return { ok: false, code: 'NOT_AVAILABLE', message: '环境不可用' }
  }
  const opId = `${Date.now().toString(36)}_${globalGeneration}_${Math.random().toString(16).slice(2, 8)}`
  const previous = folderOps.get(params.folderId)
  const requestGeneration = nextGeneration(params.folderId)

  const result = await window.electronAPI.folderCoverStage({
    folderId: params.folderId,
    coverMode: params.coverMode,
    coverResourceId: params.coverResourceId,
    sourcePath: params.sourcePath,
    operationId: opId,
  })

  const current = folderOps.get(params.folderId)
  if (!current || current.generation !== requestGeneration) {
    if (result.ok && result.stagingToken) {
      try {
        await window.electronAPI.folderCoverDiscard({
          folderId: params.folderId,
          stagingToken: result.stagingToken,
          expectedOperationId: opId,
        })
      } catch { /* ignore */ }
    }
    return { ok: false, code: 'OPERATION_EXPIRED', message: '操作已过期' }
  }

  if (!result.ok) return result

  folderOps.set(params.folderId, {
    generation: requestGeneration,
    committed: { operationId: opId, stagingToken: result.stagingToken },
  })

  return result
}

export async function finalizeFolderCover(params: {
  folderId: string
  coverMode: 'child-resource' | 'custom'
  coverResourceId?: string
}): Promise<{
  ok: boolean; cachedCoverPath?: string; code?: string; message?: string
}> {
  if (!window.electronAPI?.folderCoverFinalize) {
    return { ok: false, code: 'NOT_AVAILABLE', message: '环境不可用' }
  }
  const current = folderOps.get(params.folderId)
  if (!current?.committed?.stagingToken) {
    return { ok: false, code: 'NO_STAGING', message: '没有暂存的封面' }
  }
  const sourceOpId = crypto.randomUUID()
  return await window.electronAPI.folderCoverFinalize({
    folderId: params.folderId,
    stagingToken: current.committed.stagingToken,
    expectedOperationId: current.committed.operationId,
    sourceOpId,
  })
}

export async function discardStaging(folderId: string): Promise<void> {
  if (!window.electronAPI?.folderCoverDiscard) return
  const captured = folderOps.get(folderId)
  if (!captured?.committed?.stagingToken) return
  try {
    await window.electronAPI.folderCoverDiscard({
      folderId,
      stagingToken: captured.committed.stagingToken,
      expectedOperationId: captured.committed.operationId,
    })
  } catch { /* ignore */ }
  const current = folderOps.get(folderId)
  if (current?.committed?.stagingToken === captured.committed.stagingToken) {
    folderOps.delete(folderId)
  }
}

export async function clearFolderCover(folderId: string): Promise<{ ok: boolean; code?: string; message?: string }> {
  if (!window.electronAPI?.folderCoverClear) {
    return { ok: false, code: 'NOT_AVAILABLE', message: '环境不可用' }
  }
  const sourceOpId = crypto.randomUUID()
  return await window.electronAPI.folderCoverClear({ folderId, sourceOpId })
}

export async function getFolderCoverUrl(folder: {
  cachedCoverPath?: string
}): Promise<string | null> {
  if (folder.cachedCoverPath) {
    try {
      return await getCoverUrl(folder.cachedCoverPath)
    } catch { /* fall through */ }
  }
  return null
}

export function invalidateCoverOperations(folderId: string): void {
  const current = folderOps.get(folderId)
  if (current) {
    folderOps.set(folderId, {
      generation: current.generation + 1,
      committed: current.committed,
    })
  }
}

export async function getStagingPreviewDataUrl(
  folderId: string,
  stagingToken: string,
): Promise<string | null> {
  if (!window.electronAPI?.folderCoverStagingPreview) return null
  const result = await window.electronAPI.folderCoverStagingPreview({ folderId, stagingToken })
  if (result.ok && result.dataUrl) return result.dataUrl
  return null
}

export default {
  processCoverForResource,
  getCoverUrl,
  resolveCoverPath,
  cacheFolderCover,
  finalizeFolderCover,
  discardStaging,
  clearFolderCover,
  getFolderCoverUrl,
  invalidateCoverOperations,
  getStagingPreviewDataUrl,
}
