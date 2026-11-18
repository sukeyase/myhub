/** Encode filesystem and entry names separately so #, ? and % stay filename data. */
export function createArchiveEntryUrl(archivePath: string, entryName: string): string {
  const windowsDrive = /^[A-Za-z]:[\\/]/.test(archivePath)
  const normalized = windowsDrive || archivePath.startsWith('\\\\') ? archivePath.replace(/\\/g, '/') : archivePath
  const encodedPath = normalized.split('/').map((part, index) =>
    windowsDrive && index === 0 ? part : encodeURIComponent(part),
  ).join('/')
  return `archive://${encodedPath.startsWith('/') ? '' : '/'}${encodedPath}#${encodeURIComponent(entryName)}`
}
