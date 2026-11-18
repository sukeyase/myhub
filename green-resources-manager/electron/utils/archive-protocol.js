const fs = require('node:fs/promises')
const path = require('node:path')
const AdmZip = require('adm-zip')

const MAX_CACHED_BYTES = 48 * 1024 * 1024
const MAX_ARCHIVES = 2
const cachedArchives = new Map()
const pendingArchives = new Map()

function archiveIdentity(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

async function openArchive(archivePath) {
  const stat = await fs.stat(archivePath, { bigint: true })
  const identity = archiveIdentity(stat)
  const cached = cachedArchives.get(archivePath)
  if (cached?.identity === identity) {
    cachedArchives.delete(archivePath)
    cachedArchives.set(archivePath, cached)
    return cached.archive
  }
  cachedArchives.delete(archivePath)

  const pending = pendingArchives.get(archivePath)
  if (pending?.identity === identity) return pending.result

  const result = (async () => {
    const file = await fs.open(archivePath)
    try {
      if (archiveIdentity(await file.stat({ bigint: true })) !== identity) {
        throw new Error('压缩包已变化，请重新打开')
      }
      const bytes = await file.readFile()
      if (archiveIdentity(await file.stat({ bigint: true })) !== identity) {
        throw new Error('压缩包已变化，请重新打开')
      }

      const archive = new AdmZip(bytes)
      if (bytes.length <= MAX_CACHED_BYTES && pendingArchives.get(archivePath)?.result === result) {
        cachedArchives.set(archivePath, { identity, archive, bytes: bytes.length })
        let total = Array.from(cachedArchives.values()).reduce((sum, current) => sum + current.bytes, 0)
        for (const [key, value] of cachedArchives) {
          if (total <= MAX_CACHED_BYTES && cachedArchives.size <= MAX_ARCHIVES) break
          total -= value.bytes
          cachedArchives.delete(key)
        }
      }
      return archive
    } finally {
      await file.close()
    }
  })()
  pendingArchives.set(archivePath, { identity, result })
  try {
    return await result
  } finally {
    if (pendingArchives.get(archivePath)?.result === result) pendingArchives.delete(archivePath)
  }
}

function parseArchiveRequestUrl(requestUrl, platform = process.platform) {
  const url = new URL(requestUrl)
  if (url.protocol !== 'archive:' || url.host || !url.hash) return null
  let archivePath = decodeURIComponent(url.pathname)
  const entryName = decodeURIComponent(url.hash.slice(1))
  const nativePath = platform === 'win32' ? path.win32 : path.posix
  if (platform === 'win32' && /^\/[A-Za-z]:/.test(archivePath)) archivePath = archivePath.slice(1)
  archivePath = nativePath.normalize(archivePath)
  if (!nativePath.isAbsolute(archivePath) || !entryName) return null
  return { archivePath, entryName }
}

async function readArchiveEntryBuffer(requestUrl) {
  const entry = parseArchiveRequestUrl(requestUrl)
  if (!entry) return Buffer.alloc(0)
  const archive = await openArchive(entry.archivePath)
  const file = archive.getEntry(entry.entryName)
  return file ? file.getData() : Buffer.alloc(0)
}

module.exports = { parseArchiveRequestUrl, readArchiveEntryBuffer, openArchive }
