const { readFile } = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const mimeTypes = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.wma': 'audio/x-ms-wma',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
}

function normalizePath(value) {
  return value ? path.normalize(value) : ''
}

function getFileUrl(filePath) {
  if (typeof filePath !== 'string' || !filePath) return ''
  try {
    return pathToFileURL(filePath).href
  } catch {
    return ''
  }
}

async function readFileAsDataUrl(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null

  try {
    const content = await readFile(filePath)
    const mime = mimeTypes[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
    return 'data:' + mime + ';base64,' + content.toString('base64')
  } catch {
    return null
  }
}

module.exports = {
  normalizePath,
  joinPath: path.join,
  getAppRootPath: () => process.cwd(),
  getFileUrl,
  readFileAsDataUrl,
}
