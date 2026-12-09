import type { StorageBinding } from './storageBinding'
import type { ResourceOpenWithChoice } from './resourceOpenWith'

export interface VideoPlaybackOpenOptions {
  /** The per-resource override; null means inherit the current global default. */
  resourceChoice?: ResourceOpenWithChoice | null
  /** A one-time choice. It is never written to a resource or settings. */
  temporaryChoice?: ResourceOpenWithChoice | null
  /** Bound to the source resource/episode owner by GenericResourceView. */
  isCurrent?: () => boolean
  /** The surrounding temporary-choice dialog owns failure copy while this is true. */
  silentErrors?: boolean
}

export type VideoPlaybackResult =
  | { ok: true; disposition: 'internal' }
  | { ok: true; disposition: 'external'; mode: 'system' | 'program' }
  | { ok: false; code: string }

/**
 * 旧视频播放 composable 接收的普通视频对象（legacy plain-object model）。
 * 与 VideoManager.ts 运行时返回字段一致，不含 ResourceField。
 */
export interface Video {
  id: string
  name: string
  filePath: string
  storageBinding?: StorageBinding | null
  openWith?: ResourceOpenWithChoice | null
  fileExists?: boolean
  description?: string
  tags?: string[]
  actors?: string[]
  series?: string
  director?: string
  genre?: string
  year?: string
  duration?: number
  thumbnail?: string
  watchProgress?: number
  watchCount?: number
  lastWatched?: string | null
  firstWatched?: string | null
  addedDate?: string
  rating?: number
  notes?: string
}

/**
 * 仅含 name/filePath 的最小视频引用（GenericResourceView 文件夹视频播放载荷）。
 */
export interface VideoPathRef {
  episodeScope?: { kind: 'anime'; id: string }
  episodeRoot?: string
  name: string
  filePath: string
  id?: string
  storageBinding?: StorageBinding | null
  openWith?: ResourceOpenWithChoice | null
}

/**
 * 视频文件夹（legacy plain-object model）。
 * 与 FolderManager.ts 运行时返回字段一致，不含 ResourceField。
 */
export interface VideoFolder {
  id: string
  name: string
  folderPath: string
  resourcePath?: string
  resourceType?: string
  description?: string
  series?: string
  tags?: string[]
  actors?: string[]
  voiceActors?: string[]
  productionTeam?: string[]
  thumbnail?: string
  visitedSessions?: string[]
  folderVideos?: FolderVideo[]
}

/**
 * 文件夹内单个视频条目（useVideoFolder.getFolderVideos 扫描生成）。
 */
export interface FolderVideo {
  name: string
  path: string
  size: number
  thumbnail: string | null
  isGeneratingThumbnail: boolean
}
