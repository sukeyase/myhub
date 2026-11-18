import type { FolderVideo, VideoFolder } from '../../types/video'

const VIDEO_EXTENSION = /\.(?:mp4|avi|mkv|mov|wmv|flv|webm|m4v|3gp|ogv)$/i
const WINDOWS_DRIVE_PATH = /^[a-z]:[/\\]/i

function entryPath(entry: unknown): string {
  if (typeof entry === 'string') return entry
  if (entry && typeof entry === 'object' && 'path' in entry && typeof entry.path === 'string') return entry.path
  return ''
}

function episodePath(directory: string, entry: string): string {
  const windowsEntry = WINDOWS_DRIVE_PATH.test(entry) || entry.startsWith('\\\\')
  if (windowsEntry) return entry.replace(/\\/g, '/')
  if (entry.startsWith('/')) return entry

  const windowsDirectory = WINDOWS_DRIVE_PATH.test(directory) || directory.startsWith('\\\\') || directory.startsWith('//')
  const base = windowsDirectory ? directory.replace(/\\/g, '/') : directory
  const name = windowsDirectory ? entry.replace(/\\/g, '/') : entry
  return (base.endsWith('/') ? base : base + '/') + name
}

export function useVideoFolder(_pageId?: string) {
  async function getFolderVideos(folder: VideoFolder, refresh = false): Promise<FolderVideo[]> {
    if (!folder?.folderPath) return []

    const saved = Array.isArray(folder.folderVideos)
      ? folder.folderVideos.map(video => ({ ...video, isGeneratingThumbnail: false }))
      : []
    if (!refresh && saved.length) return saved

    const windows = WINDOWS_DRIVE_PATH.test(folder.folderPath) || folder.folderPath.startsWith('\\\\') || folder.folderPath.startsWith('//')
    const key = (path: string) => windows ? path.replace(/\\/g, '/').toLowerCase() : path
    const byPath = new Map(saved.map(episode => [key(episode.path), episode]))

    try {
      const listing = await window.electronAPI?.listFiles?.(folder.folderPath)
      if (!listing?.success || !Array.isArray(listing.files)) return saved

      const videos: FolderVideo[] = []
      for (const entry of listing.files) {
        const candidate = entryPath(entry)
        if (!VIDEO_EXTENSION.test(candidate)) continue

        const path = episodePath(folder.folderPath, candidate)
        const previous = byPath.get(key(path))
        const filename = path.slice(path.lastIndexOf('/') + 1)
        const extension = filename.lastIndexOf('.')
        videos.push({
          name: extension > 0 ? filename.slice(0, extension) : filename,
          path,
          size: previous?.size ?? 0,
          thumbnail: previous?.thumbnail ?? null,
          isGeneratingThumbnail: false,
        })
      }
      return videos
    } catch {
      return saved
    }
  }

  return { getFolderVideos }
}
