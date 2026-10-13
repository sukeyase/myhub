/**
 * ResourceFolder type definitions and serialization utilities.
 *
 * Phase 8 classification folder support.
 * Phase 9 folder cover selection and tag sync.
 * Folders are stored in the independent resource_folders table,
 * never mixed with regular resource records.
 */

import type { StorageBinding } from './storageBinding'

// ============================================================================
// FOLDER_METADATA_WHITELIST — fields allowed in folder metadata
// ============================================================================

export const FOLDER_METADATA_WHITELIST = new Set([
  // Game
  'developers', 'publisher', 'engine', 'nickname',
  'nameZh', 'nameEn', 'nameJa',
  // Software
  'developer',
  // Manga / SingleImage
  'author',
  // Novel
  'genre', 'publishYear',
  // 第 20 阶段：书籍元数据（书系文件夹可编辑；不增加 seriesInfo）
  'translator', 'publishDate', 'isbn', 'language', 'volume',
  // Video / VideoFolder
  'series', 'actors', 'voiceActors', 'productionTeam',
  // Audio / AudioFolder
  'artist',
  // Other
  'category',
])

// ============================================================================
// ResourceFolder interface
// ============================================================================

export interface ResourceFolderData {
  id: string
  pageId: string
  resourceType: string
  isFolder?: true
  name: string
  description: string
  tags: string[]
  metadata: Record<string, unknown>
  physicalFolderPath?: string
  storageBinding?: StorageBinding | null
  defaultOpenMode: 'expand' | 'window'
  parentFolderId: string | null
  createdAt: string
  updatedAt: string
  timestamp?: string
  version?: string
  // Phase 9: folder cover
  coverMode?: 'child-resource' | 'custom'
  coverResourceId?: string
  cachedCoverPath?: string
}

// ============================================================================
// Valid open modes
// ============================================================================

export const VALID_OPEN_MODES = new Set(['expand', 'window'] as const)

export function sanitizeDefaultOpenMode(value: unknown): 'expand' | 'window' {
  if (typeof value === 'string' && VALID_OPEN_MODES.has(value as 'expand' | 'window')) {
    return value as 'expand' | 'window'
  }
  return 'expand'
}

// ============================================================================
// Parent folder ID sanitization
// ============================================================================

export function sanitizeParentFolderId(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && value.length > 0) return value
  return null
}

// ============================================================================
// Phase 9: Cover field sanitization
// ============================================================================

const VALID_COVER_MODES = new Set(['child-resource', 'custom'])

export function sanitizeCoverMode(value: unknown): 'child-resource' | 'custom' | undefined {
  if (typeof value === 'string' && VALID_COVER_MODES.has(value as 'child-resource' | 'custom')) {
    return value as 'child-resource' | 'custom'
  }
  return undefined
}

export function sanitizeCoverResourceId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 128) return undefined
  if (/[<>"'\\;]/.test(trimmed)) return undefined
  return trimmed
}

export function sanitizeCachedCoverPath(value: unknown, folderId: string | undefined): string | undefined {
  // folderId 缺失或非法 → 立即返回 undefined
  if (!folderId || typeof folderId !== 'string' || folderId.trim().length === 0) {
    return undefined
  }
  if (typeof value !== 'string') return undefined
  if (value.trim().length === 0) return undefined
  if (value.includes('..')) return undefined
  if (value.includes('\\')) return undefined
  if (value.length > 512) return undefined

  const expectedPrefix = `cover/folders/${folderId}/`
  if (!value.startsWith(expectedPrefix)) return undefined
  const remainder = value.slice(expectedPrefix.length)
  if (!/^[a-zA-Z0-9_\-\.]+$/.test(remainder)) return undefined
  if (remainder.length === 0 || remainder.length > 255) return undefined

  return value
}

// ============================================================================
// Metadata serialization
// ============================================================================

/**
 * Filter an object to only include keys in the whitelist.
 */
export function filterMetadata(raw: Record<string, unknown> | undefined | null): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {}
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(raw)) {
    if (FOLDER_METADATA_WHITELIST.has(key)) {
      const value = raw[key]
      if (value !== undefined && value !== null && value !== '') {
        result[key] = value
      }
    }
  }
  return result
}

// ============================================================================
// Full serialization / deserialization
// ============================================================================

export function serializeFolder(folder: ResourceFolderData): Record<string, unknown> {
  return {
    name: folder.name || '',
    description: folder.description || '',
    tags: Array.isArray(folder.tags) ? [...folder.tags] : [],
    metadata: filterMetadata(folder.metadata),
    physicalFolderPath: folder.physicalFolderPath || undefined,
    storageBinding: folder.storageBinding ?? null,
    defaultOpenMode: sanitizeDefaultOpenMode(folder.defaultOpenMode),
    parentFolderId: sanitizeParentFolderId(folder.parentFolderId),
    createdAt: folder.createdAt || new Date().toISOString(),
    updatedAt: folder.updatedAt || new Date().toISOString(),
    // Phase 9: cover fields
    coverMode: folder.coverMode || undefined,
    coverResourceId: folder.coverResourceId || undefined,
    cachedCoverPath: folder.cachedCoverPath || undefined,
  }
}

export function deserializeFolder(raw: Record<string, unknown>): ResourceFolderData {
  const now = new Date().toISOString()
  return {
    id: (raw.id as string) || '',
    pageId: (raw.pageId as string) || '',
    resourceType: (raw.resourceType as string) || '',
    name: (raw.name as string) || '',
    description: (raw.description as string) || '',
    tags: Array.isArray(raw.tags) ? [...(raw.tags as string[])] : [],
    metadata: filterMetadata(raw.metadata as Record<string, unknown> | undefined),
    physicalFolderPath: (raw.physicalFolderPath as string) || undefined,
    storageBinding: (raw.storageBinding as StorageBinding) ?? null,
    defaultOpenMode: sanitizeDefaultOpenMode(raw.defaultOpenMode),
    parentFolderId: sanitizeParentFolderId(raw.parentFolderId),
    createdAt: (raw.createdAt as string) || now,
    updatedAt: (raw.updatedAt as string) || now,
    timestamp: raw.timestamp as string | undefined,
    version: raw.version as string | undefined,
    // Phase 9: cover fields with full validation
    coverMode: sanitizeCoverMode(raw.coverMode),
    coverResourceId: sanitizeCoverResourceId(raw.coverResourceId),
    cachedCoverPath: sanitizeCachedCoverPath(raw.cachedCoverPath, raw.id as string | undefined),
  }
}

// ============================================================================
// Folder create input
// ============================================================================

export interface FolderCreateInput {
  pageId: string
  resourceType: string
  folder: {
    name: string
    description?: string
    tags?: string[]
    metadata?: Record<string, unknown>
    physicalFolderPath?: string
    storageBinding?: StorageBinding | null
    defaultOpenMode?: 'expand' | 'window'
    parentFolderId?: string | null
  }
}

// ============================================================================
// Folder update input (immutable field protection)
// Phase 9: coverMode, coverResourceId, cachedCoverPath can ONLY be modified
//          by finalizeFolderCover / clearFolderCover transactions.
//          They are NOT writable through ordinary folderUpdate.
// ============================================================================

export interface FolderUpdateInput {
  name?: string
  description?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  physicalFolderPath?: string
  storageBinding?: StorageBinding | null
  defaultOpenMode?: 'expand' | 'window'
}

export const UPDATABLE_FOLDER_FIELDS = new Set([
  'name', 'description', 'tags', 'metadata',
  'physicalFolderPath', 'storageBinding', 'defaultOpenMode',
])

// ============================================================================
// Phase 11: FolderWindowScope — passed to GenericResourceView in folder-window mode
// ============================================================================

export interface FolderWindowScope {
  readonly folderId: string
  readonly pageId: string
}
