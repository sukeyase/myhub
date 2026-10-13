/**
 * Folder Cover Cache — Image validation, path security, staging operations.
 *
 * Provides:
 *  - Two-layer image validation (magic bytes + nativeImage decode)
 *  - Data URL parsing and validation
 *  - Path safety (isPathWithin, symlink/junction rejection)
 *  - Staging directory creation and re-verification
 *  - StageRecord lifecycle (in-memory Map)
 *  - Staging file write/finalize/clean operations
 */

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')

// nativeImage may be unavailable in test environments (vitest doesn't run in Electron)
let nativeImage = null
try {
  nativeImage = require('electron').nativeImage
} catch {
  // Tests can inject a mock via __setNativeImage
}

// ============================================================================
// Constants
// ============================================================================

const MAX_COVER_FILE_SIZE = 10485760 // 10 MB
const MAX_COVER_DIMENSION = 8192
const MAX_DECODED_DATAURL = 5242880 // 5 MB

const ALLOWED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp',
])

const ALLOWED_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp',
])

const COVER_FIELDS = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath']

/**
 * @typedef {{
 *   ext: string
 *   mime: string
 *   magic: Buffer
 *   magicOffset: number
 *   secondMagic?: Buffer
 *   secondMagicOffset?: number
 * }} ImageFormat
 */

/** @type {ImageFormat[]} */
const IMAGE_FORMATS = [
  {
    ext: '.jpg',
    mime: 'image/jpeg',
    magic: Buffer.from([0xFF, 0xD8, 0xFF]),
    magicOffset: 0,
  },
  {
    ext: '.jpeg',
    mime: 'image/jpeg',
    magic: Buffer.from([0xFF, 0xD8, 0xFF]),
    magicOffset: 0,
  },
  {
    ext: '.png',
    mime: 'image/png',
    magic: Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    magicOffset: 0,
  },
  {
    ext: '.gif',
    mime: 'image/gif',
    magic: Buffer.from([0x47, 0x49, 0x46, 0x38]),
    magicOffset: 0,
  },
  {
    ext: '.bmp',
    mime: 'image/bmp',
    magic: Buffer.from([0x42, 0x4D]),
    magicOffset: 0,
  },
  {
    ext: '.webp',
    mime: 'image/webp',
    magic: Buffer.from([0x52, 0x49, 0x46, 0x46]), // RIFF
    magicOffset: 0,
    secondMagic: Buffer.from([0x57, 0x45, 0x42, 0x50]), // WEBP
    secondMagicOffset: 8,
  },
]

// ============================================================================
// Image format detection
// ============================================================================

/**
 * Detect image format from buffer magic bytes.
 * @param {Buffer} buffer
 * @returns {ImageFormat|null}
 */
function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null

  for (const fmt of IMAGE_FORMATS) {
    if (buffer.length < fmt.magicOffset + fmt.magic.length) continue

    let matched = true
    for (let i = 0; i < fmt.magic.length; i++) {
      if (buffer[fmt.magicOffset + i] !== fmt.magic[i]) {
        matched = false
        break
      }
    }
    if (!matched) continue

    // Check secondMagic if present (WebP)
    if (fmt.secondMagic) {
      if (buffer.length < fmt.secondMagicOffset + fmt.secondMagic.length) continue
      let secondMatched = true
      for (let i = 0; i < fmt.secondMagic.length; i++) {
        if (buffer[fmt.secondMagicOffset + i] !== fmt.secondMagic[i]) {
          secondMatched = false
          break
        }
      }
      if (!secondMatched) continue
    }

    return fmt
  }

  return null
}

// ============================================================================
// Layer 1: Extension + file size + magic signature validation
// ============================================================================

/**
 * Validate image file at path: extension whitelist, size, existence, magic check.
 * @param {string} filePath
 * @returns {{ ok: true, buffer: Buffer, format: ImageFormat }}
 *          | {{ ok: false, code: string, message: string }}
 */
function validateImageFileLayer1(filePath) {
  // Check extension
  const ext = path.extname(filePath).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { ok: false, code: 'UNSUPPORTED_FORMAT', message: '不支持的图片格式' }
  }

  // Check existence
  if (!fs.existsSync(filePath)) {
    return { ok: false, code: 'FILE_NOT_FOUND', message: '图片文件不存在' }
  }

  // Check file size before reading
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return { ok: false, code: 'ACCESS_DENIED', message: '无法访问图片文件' }
  }
  if (stat.size > MAX_COVER_FILE_SIZE) {
    return { ok: false, code: 'FILE_TOO_LARGE', message: '图片文件过大（最大 10MB）' }
  }
  if (stat.size === 0) {
    return { ok: false, code: 'EMPTY_FILE', message: '图片文件为空' }
  }

  // Read file
  let buffer
  try {
    buffer = fs.readFileSync(filePath)
  } catch {
    return { ok: false, code: 'READ_FAILED', message: '无法读取图片文件' }
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, code: 'EMPTY_FILE', message: '图片文件为空' }
  }

  // Detect format via magic bytes
  const format = detectImageFormat(buffer)
  if (!format) {
    return { ok: false, code: 'INVALID_IMAGE', message: '无法识别的图片格式' }
  }

  // Extension vs signature consistency
  // .jpg and .jpeg are interchangeable
  if (ext === '.jpg' || ext === '.jpeg') {
    if (format.ext !== '.jpg' && format.ext !== '.jpeg') {
      return { ok: false, code: 'EXTENSION_MISMATCH', message: '文件扩展名与内容不匹配' }
    }
  } else if (ext !== format.ext) {
    return { ok: false, code: 'EXTENSION_MISMATCH', message: '文件扩展名与内容不匹配' }
  }

  return { ok: true, buffer, format }
}

// ============================================================================
// Layer 2: nativeImage decode + dimension validation
// ============================================================================

/**
 * Validate image buffer using Electron nativeImage.
 * @param {Buffer} buffer
 * @param {string} ext - file extension (for format hint)
 * @returns {{ ok: true, image: Electron.NativeImage, size: { width: number, height: number } }}
 *          | {{ ok: false, code: string, message: string }}
 */
function validateImageLayer2(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, code: 'INVALID_IMAGE', message: '图片数据为空' }
  }

  // nativeImage may be unavailable in test environments
  if (!nativeImage) {
    return { ok: false, code: 'DECODE_UNAVAILABLE', message: '图片解码不可用' }
  }

  let image
  try {
    image = nativeImage.createFromBuffer(buffer)
  } catch {
    return { ok: false, code: 'DECODE_FAILED', message: '图片解码失败' }
  }

  if (image.isEmpty()) {
    return { ok: false, code: 'INVALID_IMAGE', message: '图片数据无效' }
  }

  const size = image.getSize()
  if (!size || size.width <= 0 || size.height <= 0) {
    return { ok: false, code: 'INVALID_IMAGE', message: '图片尺寸无效' }
  }
  if (size.width > MAX_COVER_DIMENSION || size.height > MAX_COVER_DIMENSION) {
    return { ok: false, code: 'IMAGE_TOO_LARGE', message: `图片尺寸超出限制（最大 ${MAX_COVER_DIMENSION}px）` }
  }

  return { ok: true, image, size }
}

// ============================================================================
// Combined read + validate
// ============================================================================

/**
 * Read and validate image file (lstat symlink check + layer1 + layer2).
 * @param {string} filePath
 * @returns {{ ok: true, buffer: Buffer, ext: string, size: { width: number, height: number } }}
 *          | {{ ok: false, code: string, message: string }}
 */
function readAndValidateImageFile(filePath) {
  // lstat to reject symlinks
  let lst
  try {
    lst = fs.lstatSync(filePath)
  } catch {
    return { ok: false, code: 'FILE_NOT_FOUND', message: '文件不存在' }
  }
  if (lst.isSymbolicLink()) {
    return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
  }
  if (!lst.isFile()) {
    return { ok: false, code: 'NOT_A_FILE', message: '路径不是文件' }
  }

  // Layer 1
  const l1 = validateImageFileLayer1(filePath)
  if (!l1.ok) return l1

  // Layer 2
  const l2 = validateImageLayer2(l1.buffer, l1.format.ext)
  if (!l2.ok) return l2

  return {
    ok: true,
    buffer: l1.buffer,
    ext: l1.format.ext,
    size: l2.size,
  }
}

// ============================================================================
// Data URL validation
// ============================================================================

/**
 * Validate and decode a data: URL.
 * @param {string} dataUrl
 * @returns {{ ok: true, buffer: Buffer, ext: string, size: { width: number, height: number } }}
 *          | {{ ok: false, code: string, message: string }}
 */
function decodeAndValidateDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'data URL 无效' }
  }

  // Parse data URL
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/)
  if (!match) {
    return { ok: false, code: 'INVALID_DATA_URL', message: 'data URL 格式无效' }
  }

  const mime = match[1].toLowerCase()
  const b64 = match[2]

  // MIME whitelist
  if (!ALLOWED_MIMES.has(mime)) {
    return { ok: false, code: 'UNSUPPORTED_FORMAT', message: '不支持的图片 MIME 类型' }
  }

  // Strict base64 regex
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    return { ok: false, code: 'INVALID_BASE64', message: 'Base64 编码无效' }
  }

  // Decode
  let buffer
  try {
    buffer = Buffer.from(b64, 'base64')
  } catch {
    return { ok: false, code: 'DECODE_FAILED', message: 'Base64 解码失败' }
  }

  // Max decoded size
  if (buffer.length > MAX_DECODED_DATAURL) {
    return { ok: false, code: 'FILE_TOO_LARGE', message: '图片数据过大（最大 5MB）' }
  }
  if (buffer.length === 0) {
    return { ok: false, code: 'INVALID_IMAGE', message: '图片数据为空' }
  }

  // Detect format from magic bytes
  const format = detectImageFormat(buffer)
  if (!format) {
    return { ok: false, code: 'INVALID_IMAGE', message: '无法识别的图片格式' }
  }

  // MIME vs signature consistency
  if (mime !== format.mime) {
    // Allow jpeg MIME for both .jpg and .jpeg formats
    if (mime === 'image/jpeg' && (format.ext === '.jpg' || format.ext === '.jpeg')) {
      // ok
    } else {
      return { ok: false, code: 'MIME_MISMATCH', message: 'MIME 类型与内容不匹配' }
    }
  }

  // Validate with nativeImage
  const l2 = validateImageLayer2(buffer, format.ext)
  if (!l2.ok) return l2

  return { ok: true, buffer, ext: format.ext, size: l2.size }
}

// ============================================================================
// Cover path protocol classification
// ============================================================================

/**
 * @param {string} coverPath
 * @returns {'absolute'|'relative'|'dataurl'|'http'|'archive'|'fileuri'|'unknown'}
 */
function classifyCoverProtocol(coverPath) {
  if (typeof coverPath !== 'string' || coverPath.trim().length === 0) return 'unknown'

  const trimmed = coverPath.trim()

  if (trimmed.startsWith('data:')) return 'dataurl'
  if (/^https?:\/\//i.test(trimmed)) return 'http'
  if (trimmed.startsWith('file://')) return 'fileuri'
  if (trimmed.startsWith('archive:')) return 'archive'

  if (path.isAbsolute(trimmed)) return 'absolute'
  return 'relative'
}

// ============================================================================
// Path safety utilities
// ============================================================================

/**
 * Check if candidate path is within root directory.
 * @param {string} candidate
 * @param {string} root
 * @returns {boolean}
 */
function isPathWithin(candidate, root) {
  const resolvedCandidate = path.resolve(candidate)
  const resolvedRoot = path.resolve(root)
  return resolvedCandidate === resolvedRoot ||
         resolvedCandidate.startsWith(resolvedRoot + path.sep)
}

/**
 * Verify directory is not a symbolic link and resolves within expected boundary.
 * @param {string} dirPath
 * @param {string} expectedBoundary
 * @returns {{ ok: true, realPath?: string }}
 *          | {{ ok: false, code: string, message: string }}
 */
function verifyDirectoryNotLinked(dirPath, expectedBoundary) {
  if (!fs.existsSync(dirPath)) return { ok: true }

  let lst
  try {
    lst = fs.lstatSync(dirPath)
  } catch {
    return { ok: false, code: 'ACCESS_DENIED', message: '无法访问目标目录' }
  }

  if (lst.isSymbolicLink()) {
    return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
  }

  let real
  try {
    real = fs.realpathSync(dirPath)
  } catch {
    return { ok: false, code: 'REALPATH_FAILED', message: '无法解析目录路径' }
  }

  if (!isPathWithin(real, expectedBoundary)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径解析后逃逸目录边界' }
  }

  return { ok: true, realPath: real }
}

/**
 * Verify file is not a symbolic link.
 * @param {string} filePath
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
function verifyFileNotLinked(filePath) {
  try {
    const lst = fs.lstatSync(filePath)
    if (lst.isSymbolicLink()) {
      return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
    }
    return { ok: true }
  } catch {
    // File may not exist — that's ok, not a symlink concern
    return { ok: true }
  }
}

// ============================================================================
// Cover directory path resolution and verification
// ============================================================================

/**
 * Build and verify the folder cover directory chain.
 * Creates the directory if needed, then verifies via lstat+realpath.
 *
 * @param {string} saveDataDir
 * @param {string} folderId
 * @returns {{ saveDataRoot: string, foldersRoot: string, folderDir: string }}
 */
function buildAndVerifyFolderCoverPaths(saveDataDir, folderId) {
  // Resolve saveDataRoot
  const saveDataRoot = path.resolve(saveDataDir)
  if (!fs.existsSync(saveDataRoot)) {
    throw Object.assign(new Error('SaveData 目录不存在'), { code: 'SAVEDATA_NOT_FOUND' })
  }

  // Verify saveDataRoot itself
  const rootCheck = verifyDirectoryNotLinked(saveDataRoot, saveDataRoot)
  if (!rootCheck.ok) {
    throw Object.assign(new Error(rootCheck.message), { code: rootCheck.code })
  }

  // Resolve cover root
  const coverDir = path.resolve(saveDataRoot, 'cover')
  if (!fs.existsSync(coverDir)) {
    fs.mkdirSync(coverDir, { recursive: true })
  }

  // Verify coverDir is within saveDataRoot
  if (!isPathWithin(coverDir, saveDataRoot)) {
    throw Object.assign(new Error('封面目录路径无效'), { code: 'PATH_TRAVERSAL' })
  }

  const coverCheck = verifyDirectoryNotLinked(coverDir, saveDataRoot)
  if (!coverCheck.ok) {
    throw Object.assign(new Error(coverCheck.message), { code: coverCheck.code })
  }

  // Resolve folders root
  const foldersRoot = path.resolve(coverDir, 'folders')
  if (!fs.existsSync(foldersRoot)) {
    fs.mkdirSync(foldersRoot, { recursive: true })
  }

  // Verify foldersRoot is within coverDir
  if (!isPathWithin(foldersRoot, coverDir)) {
    throw Object.assign(new Error('封面子目录路径无效'), { code: 'PATH_TRAVERSAL' })
  }

  const foldersCheck = verifyDirectoryNotLinked(foldersRoot, coverDir)
  if (!foldersCheck.ok) {
    throw Object.assign(new Error(foldersCheck.message), { code: foldersCheck.code })
  }

  // Resolve folder-specific directory
  const folderDir = path.resolve(foldersRoot, folderId)
  if (!isPathWithin(folderDir, foldersRoot)) {
    throw Object.assign(new Error('文件夹封面目录路径无效'), { code: 'PATH_TRAVERSAL' })
  }

  if (!fs.existsSync(folderDir)) {
    fs.mkdirSync(folderDir, { recursive: true })
  }

  // Post-creation lstat + realpath verification
  const folderLst = verifyDirectoryNotLinked(folderDir, foldersRoot)
  if (!folderLst.ok) {
    throw Object.assign(new Error(folderLst.message), { code: folderLst.code })
  }

  return { saveDataRoot, foldersRoot, folderDir }
}

// ============================================================================
// Staging token and filename generation
// ============================================================================

/**
 * Generate opaque staging token using crypto.randomUUID.
 * @returns {string}
 */
function generateStagingToken() {
  return crypto.randomUUID()
}

/**
 * Generate staging filename from extension.
 * @param {string} ext - e.g. '.jpg'
 * @returns {string}
 */
function generateStagingFileName(ext) {
  const safe = crypto.randomUUID().replace(/-/g, '')
  return `.staging_${safe}${ext}`
}

// ============================================================================
// StageRecord management (in-memory, not persisted)
// ============================================================================

/**
 * @typedef {{
 *   folderId: string
 *   operationId: string
 *   stagingToken: string
 *   stagingFileName: string
 *   absoluteStagingPath: string
 *   coverMode: 'child-resource' | 'custom'
 *   coverResourceId?: string
 *   createdAt: number
 * }} StageRecord
 */

/** @type {Map<string, StageRecord>} */
const activeStages = new Map()

/**
 * Get active StageRecord for folderId.
 * @param {string} folderId
 * @returns {StageRecord|null}
 */
function getActiveStage(folderId) {
  return activeStages.get(folderId) || null
}

/**
 * Set active StageRecord, returning previous one if any.
 * @param {string} folderId
 * @param {StageRecord} record
 * @returns {StageRecord|null}
 */
function setActiveStage(folderId, record) {
  const previousRecord = activeStages.get(folderId) || null
  activeStages.set(folderId, record)
  return previousRecord
}

/**
 * Compare-and-delete: only deletes if stagingToken AND operationId match exactly.
 * @param {string} folderId
 * @param {StageRecord} capturedRecord
 * @returns {boolean}
 */
function casDeleteActiveStage(folderId, capturedRecord) {
  const current = activeStages.get(folderId)
  if (!current) return false
  if (current.stagingToken !== capturedRecord.stagingToken) return false
  if (current.operationId !== capturedRecord.operationId) return false
  activeStages.delete(folderId)
  return true
}

// ============================================================================
// Staging file operations
// ============================================================================

/**
 * Write a staging file with tmp+fsync+rename atomic pattern.
 * @param {string} saveDataDir
 * @param {string} folderId
 * @param {string} stagingFileName
 * @param {Buffer} buffer
 * @returns {{ ok: true, stagingPath: string }}
 *          | {{ ok: false, code: string, message: string }}
 */
function writeStagingFile(saveDataDir, folderId, stagingFileName, buffer) {
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_ERROR', message: err.message || '目录创建失败' }
  }

  const stagingPath = path.join(folderDir, stagingFileName)
  if (!isPathWithin(stagingPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
  }

  const tempPath = stagingPath + '.tmp'
  if (!isPathWithin(tempPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
  }

  // Write to temp, fsync, rename
  let fd
  try {
    fd = fs.openSync(tempPath, 'w')
    fs.writeSync(fd, buffer, 0, buffer.length)
    fs.fsyncSync(fd)
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }

  if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
    try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
    return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
  }

  try {
    fs.renameSync(tempPath, stagingPath)
  } catch {
    try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
    return { ok: false, code: 'RENAME_FAILED', message: '写入失败' }
  }

  return { ok: true, stagingPath }
}

/**
 * Verify staging file exists at expected path.
 * @param {string} saveDataDir
 * @param {string} folderId
 * @param {string} stagingFileName
 * @returns {{ ok: true, stagingPath: string }}
 *          | {{ ok: false, code: string, message: string }}
 */
function verifyStagingFile(saveDataDir, folderId, stagingFileName) {
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_ERROR', message: err.message || '目录验证失败' }
  }

  const stagingPath = path.join(folderDir, stagingFileName)
  if (!isPathWithin(stagingPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
  }

  if (!fs.existsSync(stagingPath)) {
    return { ok: false, code: 'FILE_NOT_FOUND', message: '暂存文件不存在' }
  }

  return { ok: true, stagingPath }
}

/**
 * Finalize staging file: rename to versioned final name.
 * @param {string} saveDataDir
 * @param {string} folderId
 * @param {string} stagingFileName
 * @returns {{ ok: true, finalPath: string, finalName: string }}
 *          | {{ ok: false, code: string, message: string }}
 */
function finalizeStagingFile(saveDataDir, folderId, stagingFileName) {
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_ERROR', message: err.message || '目录验证失败' }
  }

  const stagingPath = path.join(folderDir, stagingFileName)
  if (!isPathWithin(stagingPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
  }

  const ts = formatTimestamp()
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  const ext = path.extname(stagingFileName)
  const finalName = `${ts}_${rand}${ext}`
  const finalPath = path.join(folderDir, finalName)
  if (!isPathWithin(finalPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
  }

  try {
    fs.renameSync(stagingPath, finalPath)
  } catch {
    return { ok: false, code: 'RENAME_FAILED', message: '写入失败' }
  }

  if (!fs.existsSync(finalPath)) {
    return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
  }

  return { ok: true, finalPath, finalName }
}

// ============================================================================
// Staging / cover file cleanup
// ============================================================================

/**
 * Clean old (non-staging, non-keep) cover files in the folder directory.
 * @param {string} saveDataDir
 * @param {string} folderId
 * @param {string|null} keepFileName
 */
function cleanOldFolderCovers(saveDataDir, folderId, keepFileName) {
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch {
    return // directory not available, skip
  }

  let entries
  try {
    entries = fs.readdirSync(folderDir)
  } catch {
    return
  }

  for (const entry of entries) {
    // Skip staging files
    if (entry.startsWith('.staging_')) continue
    // Skip the keep file
    if (keepFileName && entry === keepFileName) continue

    const fullPath = path.join(folderDir, entry)
    if (!isPathWithin(fullPath, folderDir)) continue

    const ver = verifyFileNotLinked(fullPath)
    if (!ver.ok) continue

    try { fs.unlinkSync(fullPath) } catch { /* ignore */ }
  }
}

/**
 * Full cleanup of a folder cover directory (all files).
 * @param {string} saveDataDir
 * @param {string} folderId
 * @param {string|null} keepFileName
 */
function cleanFolderCoverDirectory(saveDataDir, folderId, keepFileName) {
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch {
    return // directory not available, skip
  }

  let entries
  try {
    entries = fs.readdirSync(folderDir)
  } catch {
    return
  }

  for (const entry of entries) {
    if (keepFileName && entry === keepFileName) continue

    const fullPath = path.join(folderDir, entry)
    if (!isPathWithin(fullPath, folderDir)) continue

    const ver = verifyFileNotLinked(fullPath)
    if (!ver.ok) continue

    try { fs.unlinkSync(fullPath) } catch { /* ignore */ }
  }
}

// ============================================================================
// Utility helpers
// ============================================================================

/**
 * Format current time as yyyymmddHHMMss.
 * @returns {string}
 */
function formatTimestamp() {
  const now = new Date()
  const yyyy = String(now.getFullYear())
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const HH = String(now.getHours()).padStart(2, '0')
  const MM = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')
  return `${yyyy}${mm}${dd}${HH}${MM}${ss}`
}

/**
 * Extract the first non-empty cover field from a child resource's jsonData.
 * Checks COVER_FIELDS in order.
 * @param {object} childResource
 * @returns {string|undefined}
 */
function extractCoverFieldFromJsonData(childResource) {
  if (!childResource || typeof childResource !== 'object') return undefined

  for (const field of COVER_FIELDS) {
    const value = childResource[field]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
  }

  return undefined
}

// ============================================================================
// Exports
// ============================================================================

module.exports = {
  // Constants
  IMAGE_FORMATS,
  MAX_COVER_FILE_SIZE,
  MAX_COVER_DIMENSION,
  MAX_DECODED_DATAURL,
  ALLOWED_EXTENSIONS,
  ALLOWED_MIMES,
  COVER_FIELDS,

  // Image validation
  detectImageFormat,
  validateImageFileLayer1,
  validateImageLayer2,
  readAndValidateImageFile,
  decodeAndValidateDataUrl,

  // Protocol classification
  classifyCoverProtocol,

  // Path safety
  isPathWithin,
  verifyDirectoryNotLinked,
  verifyFileNotLinked,
  buildAndVerifyFolderCoverPaths,

  // Staging token / filename
  generateStagingToken,
  generateStagingFileName,

  // StageRecord management
  getActiveStage,
  setActiveStage,
  casDeleteActiveStage,

  // Test injection
  __setNativeImage: (mock) => { nativeImage = mock },

  // File operations
  writeStagingFile,
  verifyStagingFile,
  finalizeStagingFile,
  cleanOldFolderCovers,
  cleanFolderCoverDirectory,

  // Utilities
  formatTimestamp,
  extractCoverFieldFromJsonData,
}
