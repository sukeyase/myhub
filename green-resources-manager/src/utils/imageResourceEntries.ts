import { createArchiveEntryUrl } from './archiveUrl'

interface ImageListResult {
  success: boolean
  files?: string[]
}

interface ImageListApi {
  listImageFiles?: (path: string) => Promise<ImageListResult>
  listImageFilesInArchive?: (path: string) => Promise<ImageListResult>
}

interface ImageResourceEntries {
  archive: boolean
  entries: string[]
}

export async function readImageResourceEntries(
  api: ImageListApi,
  path: string,
): Promise<ImageResourceEntries | null> {
  // The archive bridge supports ZIP and CBZ. Older bridges can only list directories.
  const archive = /\.(?:cbz|zip)$/i.test(path) && Boolean(api.listImageFilesInArchive)
  const result = archive ? await api.listImageFilesInArchive?.(path) : await api.listImageFiles?.(path)
  if (!result) return null
  return { archive, entries: result.success && Array.isArray(result.files) ? result.files : [] }
}

export function resolveImageResourceEntry(path: string, entry: string, archive: boolean): string {
  return archive ? createArchiveEntryUrl(path, entry) : entry
}

export function chooseImageResourceCover(path: string, listing: ImageResourceEntries): string | undefined {
  const { archive, entries } = listing
  const entry = entries.find(file => /cover|front|thumb/i.test(file.split(/[\\/]/).pop() ?? '')) ?? entries[0]
  return entry === undefined ? undefined : resolveImageResourceEntry(path, entry, archive)
}
