const path = require('node:path')
const AdmZip = require('adm-zip')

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

function readArchiveEntryBuffer(requestUrl) {
  const entry = parseArchiveRequestUrl(requestUrl)
  if (!entry) return Buffer.alloc(0)
  const archive = new AdmZip(entry.archivePath)
  const file = archive.getEntry(entry.entryName)
  return file ? file.getData() : Buffer.alloc(0)
}

module.exports = { parseArchiveRequestUrl, readArchiveEntryBuffer }
